using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Application.Features.Reports.Common;
using HRConnect.Application.Features.SubmissionConsents.Common;
using HRConnect.Domain.Constants;
using MediatR;
using Microsoft.Extensions.Logging;
using JobApplication = HRConnect.Domain.Entities.Application;

namespace HRConnect.Application.Features.SubmissionConsents.RespondSubmissionConsent;

public sealed class RespondSubmissionConsentCommandHandler : IRequestHandler<RespondSubmissionConsentCommand, RespondSubmissionConsentResponse>
{
    private readonly ISubmissionConsentRepository _consentRepository;
    private readonly ISubmissionRepository _submissionRepository;
    private readonly IApplicationRepository _applicationRepository;
    private readonly IAffiliateProfileRepository _affiliateRepository;
    private readonly IAttributionRepository _attributionRepository;
    private readonly IFinanceRepository _financeRepository;
    private readonly ICandidateCvRepository _cvRepository;
    private readonly INotificationRepository _notificationRepository;
    private readonly IMf03ScoringTrigger _scoringTrigger;
    private readonly IAuditLogService _audit;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<RespondSubmissionConsentCommandHandler> _logger;
    private readonly ICandidateCompanyTransactionLock _candidateCompanyLock;
    private readonly IAdminBusinessSettings _businessSettings;
    private readonly ICandidateDuplicateRepository _candidateDuplicateRepository;
    private readonly IAppNotifier? _notifier;
    private readonly IJobRepository? _jobRepository;
    private readonly IAffiliatePerformanceCalculationService? _performanceCalculationService;

    public RespondSubmissionConsentCommandHandler(
        ISubmissionConsentRepository consentRepository,
        ISubmissionRepository submissionRepository,
        IApplicationRepository applicationRepository,
        IAffiliateProfileRepository affiliateRepository,
        IAttributionRepository attributionRepository,
        IFinanceRepository financeRepository,
        ICandidateCvRepository cvRepository,
        INotificationRepository notificationRepository,
        IMf03ScoringTrigger scoringTrigger,
        IAuditLogService audit,
        IUnitOfWork unitOfWork,
        ILogger<RespondSubmissionConsentCommandHandler> logger,
        ICandidateCompanyTransactionLock candidateCompanyLock,
        IAdminBusinessSettings businessSettings,
        ICandidateDuplicateRepository candidateDuplicateRepository,
        IAppNotifier? notifier = null,
        IJobRepository? jobRepository = null,
        IAffiliatePerformanceCalculationService? performanceCalculationService = null)
    {
        _consentRepository = consentRepository;
        _submissionRepository = submissionRepository;
        _applicationRepository = applicationRepository;
        _affiliateRepository = affiliateRepository;
        _attributionRepository = attributionRepository;
        _financeRepository = financeRepository;
        _cvRepository = cvRepository;
        _notificationRepository = notificationRepository;
        _scoringTrigger = scoringTrigger;
        _audit = audit;
        _unitOfWork = unitOfWork;
        _logger = logger;
        _candidateCompanyLock = candidateCompanyLock;
        _businessSettings = businessSettings;
        _candidateDuplicateRepository = candidateDuplicateRepository;
        _notifier = notifier;
        _jobRepository = jobRepository;
        _performanceCalculationService = performanceCalculationService;
    }

    public async Task<RespondSubmissionConsentResponse> Handle(RespondSubmissionConsentCommand request, CancellationToken cancellationToken)
    {
        var decision = request.Decision.Trim().ToUpperInvariant();
        var consent = await ResolveConsentAsync(request, cancellationToken);

        if (consent.Status != "PENDING")
        {
            if ((consent.Status == "CONFIRMED" && decision == "CONFIRM") ||
                (consent.Status == "DECLINED" && decision == "DECLINE"))
                return await ExistingResponseAsync(consent, cancellationToken);

            throw new ConflictException($"Yêu cầu xác nhận đã kết thúc với trạng thái {consent.Status}.");
        }

        var ownerActorUserId = ResolveOwnerActorUserId(consent, request.RequesterUserId);
        var now = DateTime.UtcNow;
        if (consent.ExpiresAt <= now)
        {
            await SetTerminalWithoutApplicationAsync(consent, "EXPIRED", "CONSENT_EXPIRED", request, ownerActorUserId, now, cancellationToken);
            throw new BadRequestException("Yêu cầu xác nhận đã hết hạn. Affiliate cần tạo lượt nộp mới.");
        }

        if (decision == "DECLINE")
        {
            await SetTerminalWithoutApplicationAsync(consent, "DECLINED", "CONSENT_REJECTED", request, ownerActorUserId, now, cancellationToken);
            return new RespondSubmissionConsentResponse
            {
                Message = "Bạn đã từ chối cho phép sử dụng hồ sơ cho công việc này.",
                SubmissionId = consent.SubmissionId,
                SubmissionStatus = "CONSENT_REJECTED"
            };
        }

        if (consent.Submission.Job.Status != JobStatuses.Active ||
            (consent.Submission.Job.ApplicationDeadline.HasValue && consent.Submission.Job.ApplicationDeadline.Value <= now))
        {
            await SetTerminalWithoutApplicationAsync(consent, "CANCELLED", "CANCELLED", request, ownerActorUserId, now, cancellationToken);
            throw new ConflictException("Công việc hiện không còn nhận hồ sơ.");
        }

        if (consent.Submission.Job.MaxApplications is > 0 && _jobRepository != null)
        {
            var acceptedCount = await _jobRepository.CountAcceptedApplicationsByJobIdAsync(consent.Submission.JobId, cancellationToken);
            if (acceptedCount >= consent.Submission.Job.MaxApplications.Value)
            {
                await SetTerminalWithoutApplicationAsync(consent, "CANCELLED", "CANCELLED", request, ownerActorUserId, now, cancellationToken);
                throw new ConflictException("Tin tuyển dụng đã nhận đủ số lượng hồ sơ tối đa theo gói đăng tin.");
            }
        }

        var candidate = consent.Submission.Candidate;
        if (!string.Equals(candidate.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
            candidate.MergedIntoCandidateId.HasValue)
        {
            await SetTerminalWithoutApplicationAsync(consent, "CANCELLED", "CANCELLED", request, ownerActorUserId, now, cancellationToken);
            throw new ConflictException("Hồ sơ Candidate đã bị khóa, lưu trữ hoặc hợp nhất nên không thể xác nhận lượt nộp này.");
        }

        var existingSubmission = await _submissionRepository.GetAcceptedSubmissionAsync(
            consent.Submission.CandidateId, consent.Submission.JobId, cancellationToken);
        var existingApplication = await _applicationRepository.GetByCandidateAndJobAsync(
            consent.Submission.CandidateId, consent.Submission.JobId, cancellationToken);
        if (existingSubmission != null || existingApplication != null)
        {
            consent.Submission.DuplicateOfSubmissionId = existingSubmission?.SubmissionId;
            await SetTerminalWithoutApplicationAsync(consent, "CANCELLED", "BLOCKED_DUPLICATE", request, ownerActorUserId, now, cancellationToken);
            throw new ConflictException(
                "Candidate đã có hồ sơ được tiếp nhận cho công việc này.",
                "CANDIDATE_ALREADY_SUBMITTED");
        }

        var affiliate = await _affiliateRepository.GetByUserIdWithDetailsAsync(consent.Submission.SubmittedBy, cancellationToken);
        if (!SubmissionAcceptancePolicy.IsAffiliateEligible(affiliate))
        {
            await SetTerminalWithoutApplicationAsync(consent, "CANCELLED", "CANCELLED", request, ownerActorUserId, now, cancellationToken);
            throw new ConflictException("Affiliate đã bị khóa, chưa được phê duyệt hoặc không còn hoạt động nên lượt nộp không thể tiếp tục.");
        }

        JobApplication application;
        var transactionCompleted = false;
        var enforcesClientOwnership = SubmissionAcceptancePolicy.EnforcesClientOwnership(
            consent.Submission.Job.ServiceType?.Code);
        var ownershipDays = enforcesClientOwnership
            ? await _businessSettings.GetIntAsync(BusinessSettingKeys.Mf02ClientOwnershipDays, cancellationToken)
            : 0;
        try
        {
            await _unitOfWork.BeginTransactionAsync(cancellationToken);

            var identityReviewCase = await _candidateDuplicateRepository
                .GetActiveSameJobCaseForSubmissionAsync(consent.SubmissionId, cancellationToken);
            if (identityReviewCase != null)
            {
                await ApplyConfirmedConsentAndCvReuseAsync(consent, request, ownerActorUserId, now, cancellationToken);
                consent.Submission.Status = "PENDING_IDENTITY_REVIEW";
                consent.Submission.UpdatedAt = now;

                await _audit.AddAsync(new AuditEntry
                {
                    Action = AuditActions.SubmissionIdentityReviewHeld,
                    EntityType = "SUBMISSION",
                    EntityId = consent.SubmissionId,
                    ActorUserId = ownerActorUserId,
                    CorrelationId = identityReviewCase.DuplicateCaseId,
                    OldValues = new { status = "PENDING_CONSENT" },
                    NewValues = new
                    {
                        status = "PENDING_IDENTITY_REVIEW",
                        duplicateCaseId = identityReviewCase.DuplicateCaseId,
                        aiStatus = "NOT_QUEUED"
                    }
                }, cancellationToken);
                await AddAffiliateResultNotificationAsync(consent, "IDENTITY_REVIEW", now, cancellationToken);
                await _unitOfWork.CommitTransactionAsync(cancellationToken);
                transactionCompleted = true;

                return new RespondSubmissionConsentResponse
                {
                    Message = "Đã xác nhận. Hồ sơ đang được đối chiếu danh tính trước khi chuyển sang bước tuyển dụng tiếp theo.",
                    SubmissionId = consent.SubmissionId,
                    SubmissionStatus = "PENDING_IDENTITY_REVIEW",
                    AiStatus = "NOT_QUEUED",
                    AffiliateReuseStatus = consent.Submission.CandidateCv.AffiliateReuseStatus,
                    ReuseConcurrencyToken = consent.Submission.CandidateCv.AffiliateReuseConcurrencyToken,
                    RequiresIdentityReview = true,
                    DuplicateCaseId = identityReviewCase.DuplicateCaseId
                };
            }

            if (consent.Submission.ReplacementSlotId.HasValue)
            {
                var replacementSlot = await _financeRepository.GetReplacementSlotForConsentForUpdateAsync(
                    consent.Submission.ReplacementSlotId.Value,
                    cancellationToken);
                var replacementSlotIsAvailable = replacementSlot != null &&
                    replacementSlot.JobId == consent.Submission.JobId &&
                    string.Equals(replacementSlot.Status, ReplacementSlotStates.Open, StringComparison.Ordinal) &&
                    replacementSlot.ExpiresAt.HasValue &&
                    replacementSlot.ExpiresAt.Value > now;

                if (!replacementSlotIsAvailable)
                {
                    await SetTerminalWithoutApplicationAsync(
                        consent,
                        "CANCELLED",
                        "CANCELLED",
                        request,
                        ownerActorUserId,
                        now,
                        cancellationToken,
                        ReplacementSlotErrorCodes.Unavailable);
                    await _unitOfWork.CommitTransactionAsync(cancellationToken);
                    transactionCompleted = true;
                    throw new ConflictException(
                        "Suất tuyển thay thế không còn khả dụng. Affiliate cần tạo lượt nộp mới nếu công việc vẫn nhận hồ sơ.",
                        ReplacementSlotErrorCodes.Unavailable,
                        new Dictionary<string, object?>
                        {
                            ["replacementSlotId"] = consent.Submission.ReplacementSlotId
                        });
                }
            }

            await _candidateCompanyLock.AcquireAsync(
                consent.Submission.CandidateId,
                consent.Submission.Job.CompanyId,
                cancellationToken);

            existingSubmission = await _submissionRepository.GetAcceptedSubmissionAsync(
                consent.Submission.CandidateId, consent.Submission.JobId, cancellationToken);
            existingApplication = await _applicationRepository.GetByCandidateAndJobAsync(
                consent.Submission.CandidateId, consent.Submission.JobId, cancellationToken);
            if (existingSubmission != null || existingApplication != null)
            {
                consent.Submission.DuplicateOfSubmissionId = existingSubmission?.SubmissionId;
                await SetTerminalWithoutApplicationAsync(
                    consent, "CANCELLED", "BLOCKED_DUPLICATE", request, ownerActorUserId, now, cancellationToken);
                await _unitOfWork.CommitTransactionAsync(cancellationToken);
                transactionCompleted = true;
                throw new ConflictException(
                    "Candidate đã có hồ sơ được tiếp nhận cho công việc này.",
                    "CANDIDATE_ALREADY_SUBMITTED");
            }

            if (enforcesClientOwnership)
            {
                var isOwnedByClient = await _applicationRepository.ExistsForCandidateAndCompanySinceAsync(
                    consent.Submission.CandidateId,
                    consent.Submission.Job.CompanyId,
                    now.AddDays(-ownershipDays),
                    cancellationToken);
                if (isOwnedByClient)
                {
                    await SetTerminalWithoutApplicationAsync(
                        consent, "CANCELLED", "BLOCKED_CLIENT_OWNED", request, ownerActorUserId, now, cancellationToken);
                    await _unitOfWork.CommitTransactionAsync(cancellationToken);
                    transactionCompleted = true;
                    throw new ConflictException(
                        "Candidate đang trong thời hạn được doanh nghiệp này ưu tiên xử lý.",
                        "CANDIDATE_OWNED_BY_CLIENT",
                        new Dictionary<string, object?> { ["ownershipDays"] = ownershipDays });
                }
            }

            await ApplyConfirmedConsentAndCvReuseAsync(consent, request, ownerActorUserId, now, cancellationToken);
            consent.Submission.Status = "ACCEPTED";
            consent.Submission.UpdatedAt = now;

            // Persist the accepted submission first inside the same transaction.
            // PostgreSQL validates accepted_submission_id when the application row is
            // inserted, so it must be able to observe the ACCEPTED status at that point.
            await _unitOfWork.SaveChangesAsync(cancellationToken);

            application = new JobApplication
            {
                ApplicationId = Guid.NewGuid(),
                JobId = consent.Submission.JobId,
                CandidateId = consent.Submission.CandidateId,
                AcceptedSubmissionId = consent.SubmissionId,
                ReplacementSlotId = consent.Submission.ReplacementSlotId,
                Status = "SUBMITTED",
                CurrentStage = "SUBMITTED",
                AppliedAt = now,
                UpdatedAt = now
            };
            await _applicationRepository.AddAsync(application, cancellationToken);

            await _attributionRepository.AddAsync(new HRConnect.Domain.Entities.Attribution
            {
                AttributionId = Guid.NewGuid(),
                ApplicationId = application.ApplicationId,
                AffiliateId = affiliate!.AffiliateId,
                WinningSubmissionId = consent.SubmissionId,
                AttributionRule = "CANDIDATE_CONSENT_THEN_FIRST_ACCEPTED",
                Status = "ACTIVE",
                EstablishedAt = now,
                UpdatedAt = now
            }, cancellationToken);

            await _scoringTrigger.TriggerScoringAsync(new Mf03TriggerPayload(
                application.ApplicationId,
                consent.Submission.CvId,
                consent.Submission.JobId,
                consent.Submission.SubmittedBy), cancellationToken);

            await _audit.AddAsync(new AuditEntry
            {
                Action = AuditActions.SubmissionConsentConfirmed,
                EntityType = "SUBMISSION",
                EntityId = consent.SubmissionId,
                ActorUserId = ownerActorUserId,
                OldValues = new { status = "PENDING_CONSENT" },
                NewValues = new
                {
                    status = "ACCEPTED",
                    application.ApplicationId,
                    application.ReplacementSlotId,
                    aiStatus = "PENDING"
                }
            }, cancellationToken);

            if (consent.Submission.Candidate.UserId.HasValue)
            {
                await _notificationRepository.AddAsync(new HRConnect.Domain.Entities.Notification
                {
                    NotificationId = Guid.NewGuid(),
                    UserId = consent.Submission.Candidate.UserId.Value,
                    NotificationType = "SUBMISSION",
                    Title = "Hồ sơ ứng tuyển đã được xác nhận",
                    Message = $"Hồ sơ của bạn cho vị trí {consent.Submission.Job.Title} đã được tiếp nhận.",
                    RelatedEntityType = "APPLICATION",
                    RelatedEntityId = application.ApplicationId,
                    Metadata = "{}",
                    IsRead = false,
                    CreatedAt = now
                }, cancellationToken);
            }

            await AddAffiliateResultNotificationAsync(consent, "CONFIRMED", now, cancellationToken);

            if (_notifier != null)
            {
                var candidateName = consent.Submission.Candidate?.FullName ?? "Ứng viên";
                await _notifier.NotifyRoleAsync(
                    "INTERNAL_HR",
                    new AppNotice(
                        "APPLICATION_STATUS",
                        "Có hồ sơ ứng viên mới cần sàng lọc",
                        $"{candidateName} đã xác nhận hồ sơ giới thiệu cho vị trí \"{consent.Submission.Job.Title}\". Vui lòng kiểm tra và sàng lọc.",
                        "APPLICATION",
                        application.ApplicationId,
                        $"/hr/screening?status=SUBMITTED&open={application.ApplicationId}"),
                    cancellationToken);
            }

            await _unitOfWork.CommitTransactionAsync(cancellationToken);
            transactionCompleted = true;
        }
        catch (Exception ex) when (IsUniqueViolation(ex))
        {
            if (!transactionCompleted)
            {
                await _unitOfWork.RollbackTransactionAsync(cancellationToken);
            }
            await MarkRaceAsDuplicateAsync(consent.SubmissionId, request, cancellationToken);
            throw new ConflictException(
                "Candidate đã có hồ sơ được tiếp nhận cho công việc này.",
                "CANDIDATE_ALREADY_SUBMITTED");
        }
        catch
        {
            if (!transactionCompleted)
            {
                await _unitOfWork.RollbackTransactionAsync(cancellationToken);
            }
            throw;
        }

        if (_performanceCalculationService != null && affiliate != null)
        {
            await _performanceCalculationService.RecalculateCurrentPeriodsSafeAsync(affiliate.AffiliateId, cancellationToken);
        }

        return new RespondSubmissionConsentResponse
        {
            Message = "Xác nhận thành công. Hồ sơ đã được tiếp nhận và chuyển sang MF03 để chấm điểm.",
            SubmissionId = consent.SubmissionId,
            SubmissionStatus = "ACCEPTED",
            ApplicationId = application.ApplicationId,
            AiStatus = "PENDING",
            AffiliateReuseStatus = consent.Submission.CandidateCv.AffiliateReuseStatus,
            ReuseConcurrencyToken = consent.Submission.CandidateCv.AffiliateReuseConcurrencyToken
        };
    }

    private async Task ApplyConfirmedConsentAndCvReuseAsync(
        HRConnect.Domain.Entities.SubmissionConsent consent,
        RespondSubmissionConsentCommand request,
        Guid? ownerActorUserId,
        DateTime now,
        CancellationToken cancellationToken)
    {
        consent.Status = "CONFIRMED";
        consent.RespondedAt = now;
        consent.ResponseIp = Limit(request.IpAddress, 64);
        consent.ResponseUserAgent = Limit(request.UserAgent, 512);
        consent.UpdatedAt = now;
        consent.ConcurrencyToken = Guid.NewGuid();

        var candidateCv = consent.Submission.CandidateCv;
        if (candidateCv.Status == "PENDING_CONSENT")
        {
            candidateCv.Status = "ACTIVE";
            candidateCv.UpdatedAt = now;
        }

        if (request.AllowFutureReuse.HasValue &&
            string.Equals(candidateCv.CreationMethod, "AFFILIATE_UPLOAD", StringComparison.Ordinal))
        {
            var previousReuseStatus = candidateCv.AffiliateReuseStatus ?? "NOT_GRANTED";
            var nextReuseStatus = request.AllowFutureReuse.Value
                ? "ALLOWED"
                : previousReuseStatus == "ALLOWED" ? "REVOKED" : "NOT_GRANTED";

            if (!string.Equals(previousReuseStatus, nextReuseStatus, StringComparison.Ordinal))
            {
                candidateCv.AffiliateReuseStatus = nextReuseStatus;
                candidateCv.AffiliateReuseChangedAt = now;
                candidateCv.AffiliateReuseChangedByUserId = ownerActorUserId;
                candidateCv.AffiliateReuseConcurrencyToken = Guid.NewGuid();
                candidateCv.UpdatedAt = now;
                await _audit.AddAsync(new AuditEntry
                {
                    Action = nextReuseStatus == "ALLOWED"
                        ? AuditActions.AffiliateCvReuseGranted
                        : AuditActions.AffiliateCvReuseRevoked,
                    EntityType = "CANDIDATE_CV",
                    EntityId = candidateCv.CvId,
                    ActorUserId = ownerActorUserId,
                    CorrelationId = consent.ConsentId,
                    OldValues = new { affiliateReuseStatus = previousReuseStatus },
                    NewValues = new
                    {
                        affiliateReuseStatus = nextReuseStatus,
                        consent.SubmissionId,
                        consent.Submission.JobId,
                        consent.Submission.CandidateId,
                        affiliateUserId = consent.Submission.SubmittedBy,
                        accessMethod = ownerActorUserId.HasValue ? "CANDIDATE_ACCOUNT" : "EMAIL_LINK"
                    }
                }, cancellationToken);
            }
        }

        _cvRepository.Update(candidateCv);
    }

    private async Task SetTerminalWithoutApplicationAsync(
        HRConnect.Domain.Entities.SubmissionConsent consent,
        string consentStatus,
        string submissionStatus,
        RespondSubmissionConsentCommand request,
        Guid? ownerActorUserId,
        DateTime now,
        CancellationToken cancellationToken,
        string? reasonCode = null)
    {
        consent.Status = consentStatus;
        consent.RespondedAt = now;
        consent.ResponseIp = Limit(request.IpAddress, 64);
        consent.ResponseUserAgent = Limit(request.UserAgent, 512);
        consent.UpdatedAt = now;
        consent.ConcurrencyToken = Guid.NewGuid();
        consent.Submission.Status = submissionStatus;
        if (submissionStatus == "BLOCKED_DUPLICATE")
        {
            consent.Submission.Note = "Ứng viên đã có hồ sơ được tiếp nhận cho công việc này trước đó.";
        }
        else if (submissionStatus == "BLOCKED_CLIENT_OWNED")
        {
            consent.Submission.Note = "Ứng viên đang thuộc quyền sở hữu của doanh nghiệp trong thời hạn quy định.";
        }
        consent.Submission.UpdatedAt = now;
        if (consent.Submission.CandidateCv.Status == "PENDING_CONSENT")
        {
            consent.Submission.CandidateCv.Status = "ARCHIVED";
            consent.Submission.CandidateCv.UpdatedAt = now;
        }
        await _audit.AddAsync(new AuditEntry
        {
            Action = consentStatus == "DECLINED" ? AuditActions.SubmissionConsentDeclined : AuditActions.SubmissionConsentClosed,
            EntityType = "SUBMISSION",
            EntityId = consent.SubmissionId,
            ActorUserId = ownerActorUserId,
            NewValues = new
            {
                consentStatus,
                submissionStatus,
                reasonCode,
                consent.Submission.ReplacementSlotId
            }
        }, cancellationToken);
        if (consentStatus is "DECLINED" or "EXPIRED" ||
            submissionStatus == "BLOCKED_CLIENT_OWNED" ||
            reasonCode == ReplacementSlotErrorCodes.Unavailable)
        {
            await AddAffiliateResultNotificationAsync(
                consent,
                reasonCode == ReplacementSlotErrorCodes.Unavailable
                    ? ReplacementSlotErrorCodes.Unavailable
                    : submissionStatus == "BLOCKED_CLIENT_OWNED" ? "BLOCKED_CLIENT_OWNED" : consentStatus,
                now,
                cancellationToken);
        }
        await _unitOfWork.SaveChangesAsync(cancellationToken);
    }

    private async Task AddAffiliateResultNotificationAsync(
        HRConnect.Domain.Entities.SubmissionConsent consent,
        string status,
        DateTime now,
        CancellationToken cancellationToken)
    {
        var submission = consent.Submission;
        var exists = await _notificationRepository.ExistsAsync(
            submission.SubmittedBy,
            SubmissionConsentNotificationFactory.NotificationType,
            "SUBMISSION",
            submission.SubmissionId,
            cancellationToken);
        if (!exists)
        {
            await _notificationRepository.AddAsync(
                SubmissionConsentNotificationFactory.CreateAffiliateResult(submission, status, now),
                cancellationToken);
        }
    }

    private async Task<HRConnect.Domain.Entities.SubmissionConsent> ResolveConsentAsync(
        RespondSubmissionConsentCommand request,
        CancellationToken cancellationToken)
    {
        if (request.SubmissionId.HasValue)
        {
            if (!request.RequesterUserId.HasValue)
                throw new ForbiddenException("Vui lòng đăng nhập tài khoản Candidate để xác nhận hồ sơ.");

            var consent = await _consentRepository.GetBySubmissionIdAsync(request.SubmissionId.Value, cancellationToken)
                ?? throw new NotFoundException("Không tìm thấy yêu cầu xác nhận hồ sơ.");
            if (consent.Submission.Candidate.UserId != request.RequesterUserId)
                throw new ForbiddenException("Bạn không có quyền xác nhận hồ sơ của Candidate khác.");
            return consent;
        }

        if (string.IsNullOrWhiteSpace(request.Token))
            throw new BadRequestException("Liên kết xác nhận không hợp lệ.");

        var tokenConsent = await _consentRepository.GetByTokenHashAsync(
            SubmissionConsentToken.Hash(request.Token), cancellationToken)
            ?? throw new NotFoundException("Không tìm thấy yêu cầu xác nhận hoặc liên kết không hợp lệ.");
        return tokenConsent;
    }

    private async Task MarkRaceAsDuplicateAsync(Guid submissionId, RespondSubmissionConsentCommand request, CancellationToken cancellationToken)
    {
        var current = await _consentRepository.GetBySubmissionIdAsync(submissionId, cancellationToken);
        if (current == null || current.Status != "PENDING") return;
        var winner = await _submissionRepository.GetAcceptedSubmissionAsync(
            current.Submission.CandidateId, current.Submission.JobId, cancellationToken);
        current.Submission.DuplicateOfSubmissionId = winner?.SubmissionId;
        var ownerActorUserId = ResolveOwnerActorUserId(current, request.RequesterUserId);
        await SetTerminalWithoutApplicationAsync(current, "CANCELLED", "BLOCKED_DUPLICATE", request, ownerActorUserId, DateTime.UtcNow, cancellationToken);
    }

    private static Guid? ResolveOwnerActorUserId(HRConnect.Domain.Entities.SubmissionConsent consent, Guid? requesterUserId) =>
        requesterUserId.HasValue && requesterUserId == consent.Submission.Candidate.UserId
            ? requesterUserId
            : null;

    private async Task<RespondSubmissionConsentResponse> ExistingResponseAsync(
        HRConnect.Domain.Entities.SubmissionConsent consent,
        CancellationToken cancellationToken)
    {
        var requiresIdentityReview = consent.Submission.Status == "PENDING_IDENTITY_REVIEW";
        var duplicateCase = requiresIdentityReview
            ? await _candidateDuplicateRepository.GetActiveSameJobCaseForSubmissionAsync(
                consent.SubmissionId,
                cancellationToken)
            : null;

        return new RespondSubmissionConsentResponse
        {
            Message = consent.Status == "CONFIRMED" ? "Yêu cầu đã được xác nhận trước đó." : "Yêu cầu đã được từ chối trước đó.",
            SubmissionId = consent.SubmissionId,
            SubmissionStatus = consent.Submission.Status,
            ApplicationId = consent.Submission.Applications.FirstOrDefault()?.ApplicationId,
            AiStatus = consent.Submission.Status == "ACCEPTED" ? "PENDING" : "NOT_QUEUED",
            AffiliateReuseStatus = consent.Submission.CandidateCv.AffiliateReuseStatus,
            ReuseConcurrencyToken = consent.Submission.CandidateCv.AffiliateReuseConcurrencyToken,
            RequiresIdentityReview = requiresIdentityReview,
            DuplicateCaseId = duplicateCase?.DuplicateCaseId
        };
    }

    private static string? Limit(string? value, int max) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Length <= max ? value : value[..max];

    private static bool IsUniqueViolation(Exception exception)
    {
        for (var current = exception; current != null; current = current.InnerException)
        {
            if (current.Message.Contains("23505", StringComparison.OrdinalIgnoreCase) ||
                current.Message.Contains("unique constraint", StringComparison.OrdinalIgnoreCase) ||
                current.Message.Contains("duplicate key", StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }
}
