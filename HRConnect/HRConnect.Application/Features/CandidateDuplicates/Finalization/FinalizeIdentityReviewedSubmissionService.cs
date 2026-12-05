using System.Text.Json;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Application.Features.SubmissionConsents.Common;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using JobApplication = HRConnect.Domain.Entities.Application;

namespace HRConnect.Application.Features.CandidateDuplicates.Finalization;

public sealed record IdentityReviewFinalizationResult(
    Guid SubmissionId,
    string Status,
    Guid? ApplicationId = null,
    string? ReasonCode = null,
    string AiStatus = "NOT_QUEUED");

public interface IFinalizeIdentityReviewedSubmissionService
{
    Task<IdentityReviewFinalizationResult> FinalizeAsync(
        Submission submission,
        Guid actorUserId,
        Guid duplicateCaseId,
        DateTime now,
        CancellationToken cancellationToken = default);
}

public sealed class FinalizeIdentityReviewedSubmissionService : IFinalizeIdentityReviewedSubmissionService
{
    private readonly ISubmissionRepository _submissions;
    private readonly IApplicationRepository _applications;
    private readonly IAffiliateProfileRepository _affiliates;
    private readonly IAttributionRepository _attributions;
    private readonly IFinanceRepository _finance;
    private readonly INotificationRepository _notifications;
    private readonly IMf03ScoringTrigger _scoring;
    private readonly IAuditLogService _audit;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ICandidateCompanyTransactionLock _candidateCompanyLock;
    private readonly IAdminBusinessSettings _businessSettings;
    private readonly IJobRepository? _jobs;
    private readonly IAppNotifier? _notifier;

    public FinalizeIdentityReviewedSubmissionService(
        ISubmissionRepository submissions,
        IApplicationRepository applications,
        IAffiliateProfileRepository affiliates,
        IAttributionRepository attributions,
        IFinanceRepository finance,
        INotificationRepository notifications,
        IMf03ScoringTrigger scoring,
        IAuditLogService audit,
        IUnitOfWork unitOfWork,
        ICandidateCompanyTransactionLock candidateCompanyLock,
        IAdminBusinessSettings businessSettings,
        IJobRepository? jobs = null,
        IAppNotifier? notifier = null)
    {
        _submissions = submissions;
        _applications = applications;
        _affiliates = affiliates;
        _attributions = attributions;
        _finance = finance;
        _notifications = notifications;
        _scoring = scoring;
        _audit = audit;
        _unitOfWork = unitOfWork;
        _candidateCompanyLock = candidateCompanyLock;
        _businessSettings = businessSettings;
        _jobs = jobs;
        _notifier = notifier;
    }

    public async Task<IdentityReviewFinalizationResult> FinalizeAsync(
        Submission submission,
        Guid actorUserId,
        Guid duplicateCaseId,
        DateTime now,
        CancellationToken cancellationToken = default)
    {
        var existingApplication = await _applications.GetByCandidateAndJobAsync(
            submission.CandidateId, submission.JobId, cancellationToken);
        if (submission.Status == "ACCEPTED" && existingApplication?.AcceptedSubmissionId == submission.SubmissionId)
        {
            return new IdentityReviewFinalizationResult(
                submission.SubmissionId,
                "ALREADY_FINALIZED",
                existingApplication.ApplicationId,
                AiStatus: "PENDING");
        }

        if (submission.Status != "PENDING_IDENTITY_REVIEW" ||
            submission.Consent is not { Status: "CONFIRMED", RespondedAt: not null })
        {
            return new IdentityReviewFinalizationResult(
                submission.SubmissionId, "SKIPPED", ReasonCode: "SUBMISSION_NOT_READY");
        }

        if (submission.Job.Status != JobStatuses.Active ||
            (submission.Job.ApplicationDeadline.HasValue && submission.Job.ApplicationDeadline.Value <= now))
            return await BlockAsync(submission, "CANCELLED", "JOB_NOT_ACTIVE", now, cancellationToken);

        if (submission.Job.MaxApplications is > 0 && _jobs != null)
        {
            var acceptedCount = await _jobs.CountAcceptedApplicationsByJobIdAsync(submission.JobId, cancellationToken);
            if (acceptedCount >= submission.Job.MaxApplications.Value)
                return await BlockAsync(submission, "CANCELLED", "JOB_QUOTA_REACHED", now, cancellationToken);
        }

        var affiliate = await _affiliates.GetByUserIdWithDetailsAsync(
            submission.SubmittedBy, cancellationToken);
        if (!SubmissionAcceptancePolicy.IsAffiliateEligible(affiliate))
            return await BlockAsync(submission, "CANCELLED", "AFFILIATE_NOT_ELIGIBLE", now, cancellationToken);

        if (submission.ReplacementSlotId.HasValue)
        {
            var replacementSlot = await _finance.GetReplacementSlotForConsentForUpdateAsync(
                submission.ReplacementSlotId.Value, cancellationToken);
            if (replacementSlot == null ||
                replacementSlot.JobId != submission.JobId ||
                !string.Equals(replacementSlot.Status, ReplacementSlotStates.Open, StringComparison.Ordinal) ||
                !replacementSlot.ExpiresAt.HasValue ||
                replacementSlot.ExpiresAt.Value <= now)
            {
                return await BlockAsync(submission, "CANCELLED", ReplacementSlotErrorCodes.Unavailable, now, cancellationToken);
            }
        }

        await _candidateCompanyLock.AcquireAsync(
            submission.CandidateId, submission.Job.CompanyId, cancellationToken);

        if (SubmissionAcceptancePolicy.EnforcesClientOwnership(submission.Job.ServiceType?.Code))
        {
            var ownershipDays = await _businessSettings.GetIntAsync(
                BusinessSettingKeys.Mf02ClientOwnershipDays, cancellationToken);
            var isOwnedByClient = await _applications.ExistsForCandidateAndCompanySinceAsync(
                submission.CandidateId,
                submission.Job.CompanyId,
                now.AddDays(-ownershipDays),
                cancellationToken);
            if (isOwnedByClient)
                return await BlockAsync(submission, "BLOCKED_CLIENT_OWNED", "CANDIDATE_OWNED_BY_CLIENT", now, cancellationToken);
        }

        var accepted = await _submissions.GetAcceptedSubmissionAsync(
            submission.CandidateId, submission.JobId, cancellationToken);
        existingApplication ??= await _applications.GetByCandidateAndJobAsync(
            submission.CandidateId, submission.JobId, cancellationToken);
        if (accepted != null || existingApplication != null)
        {
            submission.DuplicateOfSubmissionId = accepted?.SubmissionId ?? existingApplication?.AcceptedSubmissionId;
            return await BlockAsync(submission, "BLOCKED_DUPLICATE", "CANDIDATE_ALREADY_SUBMITTED", now, cancellationToken);
        }

        submission.Status = "ACCEPTED";
        submission.UpdatedAt = now;
        _submissions.Update(submission);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        var application = new JobApplication
        {
            ApplicationId = Guid.NewGuid(),
            JobId = submission.JobId,
            CandidateId = submission.CandidateId,
            AcceptedSubmissionId = submission.SubmissionId,
            ReplacementSlotId = submission.ReplacementSlotId,
            Status = "SUBMITTED",
            CurrentStage = "SUBMITTED",
            AppliedAt = now,
            UpdatedAt = now
        };
        await _applications.AddAsync(application, cancellationToken);
        await _attributions.AddAsync(new Attribution
        {
            AttributionId = Guid.NewGuid(),
            ApplicationId = application.ApplicationId,
            AffiliateId = affiliate!.AffiliateId,
            WinningSubmissionId = submission.SubmissionId,
            AttributionRule = "EARLIEST_CANDIDATE_CONFIRMED_VALID_SUBMISSION",
            Status = "ACTIVE",
            EstablishedAt = now,
            UpdatedAt = now
        }, cancellationToken);
        await _scoring.TriggerScoringAsync(new Mf03TriggerPayload(
            application.ApplicationId,
            submission.CvId,
            submission.JobId,
            submission.SubmittedBy), cancellationToken);

        await _audit.AddAsync(new AuditEntry
        {
            Action = AuditActions.SubmissionIdentityReviewFinalized,
            EntityType = "SUBMISSION",
            EntityId = submission.SubmissionId,
            ActorUserId = actorUserId,
            CorrelationId = duplicateCaseId,
            OldValues = new { status = "PENDING_IDENTITY_REVIEW" },
            NewValues = new
            {
                status = "ACCEPTED",
                application.ApplicationId,
                attributionRule = "EARLIEST_CANDIDATE_CONFIRMED_VALID_SUBMISSION",
                aiStatus = "PENDING"
            }
        }, cancellationToken);

        var jobTitle = submission.Job?.Title ?? "vị trí tuyển dụng";
        if (submission.Candidate.UserId.HasValue)
        {
            await NotifyUserAsync(
                submission.Candidate.UserId.Value,
                "Hồ sơ đã được tiếp nhận",
                $"Hồ sơ của bạn cho vị trí {jobTitle} đã hoàn tất đối chiếu và được tiếp nhận.",
                "APPLICATION",
                application.ApplicationId,
                $"/candidate/applications/{application.ApplicationId}",
                now,
                cancellationToken);
        }

        if (submission.SubmittedBy != Guid.Empty)
        {
            await NotifyUserAsync(
                submission.SubmittedBy,
                "Ứng viên đã hoàn tất đối chiếu",
                $"Hồ sơ giới thiệu cho vị trí {jobTitle} đã được tiếp nhận.",
                "SUBMISSION",
                submission.SubmissionId,
                $"/affiliate/submissions/{submission.SubmissionId}",
                now,
                cancellationToken);
        }

        return new IdentityReviewFinalizationResult(
            submission.SubmissionId,
            "ACCEPTED",
            application.ApplicationId,
            AiStatus: "PENDING");
    }

    private async Task<IdentityReviewFinalizationResult> BlockAsync(
        Submission submission,
        string status,
        string reasonCode,
        DateTime now,
        CancellationToken cancellationToken)
    {
        submission.Status = status;
        if (status == "BLOCKED_DUPLICATE")
        {
            submission.Note = "Ứng viên đã có hồ sơ được tiếp nhận cho công việc này trước đó.";
        }
        else if (status == "BLOCKED_CLIENT_OWNED")
        {
            submission.Note = "Ứng viên đang thuộc quyền sở hữu của doanh nghiệp trong thời hạn quy định.";
        }
        submission.UpdatedAt = now;
        _submissions.Update(submission);

        if (submission.SubmittedBy != Guid.Empty &&
            string.Equals(submission.Source, "AFFILIATE", StringComparison.OrdinalIgnoreCase))
        {
            var jobTitle = submission.Job?.Title ?? "vị trí tuyển dụng";
            var (title, message) = status switch
            {
                "BLOCKED_DUPLICATE" => (
                    "Hồ sơ giới thiệu bị chặn trùng",
                    $"Hồ sơ giới thiệu cho vị trí {jobTitle} không thể tiếp nhận vì ứng viên đã có hồ sơ trước đó."),
                "BLOCKED_CLIENT_OWNED" => (
                    "Hồ sơ bị chặn do quyền sở hữu doanh nghiệp",
                    $"Hồ sơ giới thiệu cho vị trí {jobTitle} không thể tiếp nhận vì ứng viên đang trong thời hạn ưu tiên của doanh nghiệp."),
                _ => (
                    "Hồ sơ giới thiệu đã bị hủy",
                    $"Hồ sơ giới thiệu cho vị trí {jobTitle} không thể tiếp tục sau khi hoàn tất đối chiếu danh tính.")
            };

            await NotifyUserAsync(
                submission.SubmittedBy,
                title,
                message,
                "SUBMISSION",
                submission.SubmissionId,
                $"/affiliate/submissions/{submission.SubmissionId}",
                now,
                cancellationToken);
        }

        return new IdentityReviewFinalizationResult(
            submission.SubmissionId, status, ReasonCode: reasonCode);
    }

    private Task NotifyUserAsync(
        Guid userId,
        string title,
        string message,
        string relatedEntityType,
        Guid relatedEntityId,
        string routeHint,
        DateTime now,
        CancellationToken cancellationToken)
    {
        if (_notifier != null)
        {
            return _notifier.NotifyUsersAsync(
                [userId],
                new AppNotice("ACCOUNT", title, message, relatedEntityType, relatedEntityId, routeHint),
                cancellationToken);
        }

        return AddNotificationAsync(
            userId,
            title,
            message,
            relatedEntityType,
            relatedEntityId,
            routeHint,
            now,
            cancellationToken);
    }

    private async Task AddNotificationAsync(
        Guid userId,
        string title,
        string message,
        string relatedEntityType,
        Guid relatedEntityId,
        string routeHint,
        DateTime now,
        CancellationToken cancellationToken) =>
        await _notifications.AddAsync(new Notification
        {
            NotificationId = Guid.NewGuid(),
            UserId = userId,
            // Candidate identity events are account-level notifications. Keep this
            // value aligned with ck_notification_type in the production schema.
            NotificationType = "ACCOUNT",
            Title = title,
            Message = message,
            RelatedEntityType = relatedEntityType,
            RelatedEntityId = relatedEntityId,
            Metadata = JsonSerializer.Serialize(new { routeHint, entityId = relatedEntityId }),
            IsRead = false,
            CreatedAt = now
        }, cancellationToken);
}
