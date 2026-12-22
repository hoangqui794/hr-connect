using System;
using System.Threading;
using System.Threading.Tasks;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Features.Candidates.Common;
using HRConnect.Application.Features.Recruitment.Common;
using HRConnect.Domain.Entities;
using HRConnect.Domain.Constants;
using MediatR;
using Microsoft.Extensions.Logging;

namespace HRConnect.Application.Features.Interviews.Commands.RecordInterviewResult;

public class RecordInterviewResultCommandHandler : IRequestHandler<RecordInterviewResultCommand, RecordInterviewResultResponse>
{
    private readonly IInterviewRepository _interviewRepository;
    private readonly IApplicationRepository _applicationRepository;
    private readonly ICompanyUserRepository _companyUserRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<RecordInterviewResultCommandHandler> _logger;
    private readonly IAuditLogService _auditLogService;
    private readonly IAppNotifier? _notifier;

    public RecordInterviewResultCommandHandler(
        IInterviewRepository interviewRepository,
        IApplicationRepository applicationRepository,
        ICompanyUserRepository companyUserRepository,
        IUnitOfWork unitOfWork,
        ILogger<RecordInterviewResultCommandHandler> logger,
        IAuditLogService auditLogService,
        IAppNotifier? notifier = null)
    {
        _notifier = notifier;
        _interviewRepository = interviewRepository;
        _applicationRepository = applicationRepository;
        _companyUserRepository = companyUserRepository;
        _unitOfWork = unitOfWork;
        _logger = logger;
        _auditLogService = auditLogService;
    }

    public async Task<RecordInterviewResultResponse> Handle(RecordInterviewResultCommand request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Result))
        {
            throw new BadRequestException("Kết quả phỏng vấn là bắt buộc.");
        }

        var normalizedResult = request.Result.Trim().ToUpperInvariant();
        if (normalizedResult is not (InterviewResults.Pass or InterviewResults.Fail or InterviewResults.Backup))
        {
            throw new BadRequestException("Kết quả phỏng vấn không hợp lệ. Giá trị cho phép: PASS, FAIL, BACKUP.");
        }

        var normalizedNextAction = Mf04InputPolicy.NormalizeInterviewNextAction(normalizedResult, request.NextAction);
        var normalizedFeedback = Mf04InputPolicy.NormalizeRequiredText(
            request.Feedback,
            Mf04InputPolicy.InterviewFeedbackMaxLength,
            "Nhận xét phỏng vấn");

        var interview = await _interviewRepository.GetByIdForUpdateAsync(request.InterviewId, cancellationToken);
        if (interview == null)
        {
            _logger.LogWarning("Không tìm thấy lịch phỏng vấn {InterviewId}.", request.InterviewId);
            throw new NotFoundException("Không tìm thấy lịch phỏng vấn.");
        }

        if (interview.Status is InterviewStates.Cancelled or InterviewStates.NoShow)
        {
            throw new BadRequestException("Không thể ghi nhận kết quả cho buổi phỏng vấn đã bị hủy hoặc ghi nhận vắng mặt.");
        }

        if (interview.Status == InterviewStates.Completed)
        {
            throw new BadRequestException("Buổi phỏng vấn này đã được ghi nhận kết quả trước đó.");
        }

        Mf04ConcurrencyGuard.EnsureMatches(request.ConcurrencyToken, interview.ConcurrencyToken, "phỏng vấn");

        if (interview.Status != InterviewStates.Scheduled)
        {
            throw new BadRequestException($"Chỉ có thể ghi nhận kết quả cho lịch ở trạng thái {InterviewStates.Scheduled}.");
        }

        if (interview.ScheduledAt.HasValue && interview.ScheduledAt.Value > DateTime.UtcNow)
        {
            throw new BadRequestException("Không thể ghi nhận kết quả trước thời gian phỏng vấn.");
        }

        if (request.IsClientCompanyUser)
        {
            var companyUser = await _companyUserRepository.GetByUserIdAsync(request.CurrentUserId, cancellationToken);
            if (!HRConnect.Application.Features.Recruitment.Common.CompanyMembershipPolicy.IsActive(companyUser))
            {
                _logger.LogWarning("Tài khoản {UserId} không thuộc doanh nghiệp nào.", request.CurrentUserId);
                throw new ForbiddenException("Tài khoản không thuộc doanh nghiệp nào.");
            }

            if (interview.Application?.Job?.CompanyId != companyUser.CompanyId)
            {
                _logger.LogWarning("User {UserId} thuộc công ty {CompanyId} cố ghi nhận kết quả Interview của công ty {JobCompanyId}.",
                    request.CurrentUserId, companyUser.CompanyId, interview.Application?.Job?.CompanyId);
                throw new ForbiddenException("Bạn không có quyền ghi nhận kết quả phỏng vấn của doanh nghiệp khác.");
            }
        }
        else
        {
            _logger.LogWarning("User {UserId} không có quyền ghi nhận kết quả phỏng vấn.", request.CurrentUserId);
            throw new ForbiddenException("Bạn không có quyền ghi nhận kết quả phỏng vấn.");
        }

        var now = DateTime.UtcNow;
        var oldStatus = interview.Status;

        interview.Result = normalizedResult;
        interview.Feedback = normalizedFeedback;
        interview.Status = InterviewStates.Completed;
        interview.RecordedBy = request.CurrentUserId;
        interview.RecordedAt = now;

        var newConcurrencyToken = Guid.NewGuid();
        interview.ConcurrencyToken = newConcurrencyToken;
        interview.UpdatedAt = now;

        var reasonText = $"Ghi nhận kết quả: {normalizedResult}. Nhận xét: {normalizedFeedback}";

        interview.InterviewStatusHistories.Add(new InterviewStatusHistory
        {
            InterviewStatusHistoryId = Guid.NewGuid(),
            InterviewId = interview.InterviewId,
            OldStatus = oldStatus,
            NewStatus = InterviewStates.Completed,
            OldScheduledAt = interview.ScheduledAt,
            NewScheduledAt = interview.ScheduledAt,
            ChangedBy = request.CurrentUserId,
            ChangedAt = now,
            Reason = reasonText
        });

        var oldApplicationStatus = interview.Application?.Status;
        if (interview.Application != null)
        {
            string? targetApplicationStatus = null;

            if (normalizedResult == InterviewResults.Fail)
            {
                // A failed interview is a terminal hiring decision for this application.
                // Continuing to another round is represented by PASS; keeping a candidate
                // for later consideration is represented by BACKUP.
                targetApplicationStatus = ApplicationStates.InterviewFailed;
            }
            else if (normalizedResult == InterviewResults.Pass)
            {
                if (request.IsFinalRound || normalizedNextAction == "MAKE_OFFER")
                {
                    targetApplicationStatus = ApplicationStates.OfferPending;
                }
            }
            else if (normalizedResult == InterviewResults.Backup)
            {
                targetApplicationStatus = ApplicationStates.Backup;
            }

            if (targetApplicationStatus != null)
            {
                interview.Application.Status = targetApplicationStatus;
                interview.Application.UpdatedAt = now;
                interview.Application.ConcurrencyToken = Guid.NewGuid();
                interview.Application.ApplicationStatusHistories.Add(new ApplicationStatusHistory
                {
                    ApplicationStatusHistoryId = Guid.NewGuid(),
                    ApplicationId = interview.Application.ApplicationId,
                    OldStatus = oldApplicationStatus,
                    NewStatus = targetApplicationStatus,
                    ChangedBy = request.CurrentUserId,
                    ChangedAt = now,
                    Reason = reasonText
                });
                _applicationRepository.Update(interview.Application);
            }
        }

        _interviewRepository.Update(interview);
        await _auditLogService.AddAsync(new AuditEntry
        {
            Action = AuditActions.InterviewResultRecorded,
            EntityType = "INTERVIEW",
            EntityId = interview.InterviewId,
            ActorUserId = request.CurrentUserId,
            OldValues = new { status = oldStatus, result = (string?)null },
            NewValues = new
            {
                applicationId = interview.ApplicationId,
                status = interview.Status,
                result = interview.Result,
                feedback = normalizedFeedback,
                isFinalRound = request.IsFinalRound,
                nextAction = normalizedNextAction
            }
        }, cancellationToken);
        if (oldApplicationStatus != null && oldApplicationStatus != interview.Application?.Status)
        {
            await _auditLogService.AddAsync(new AuditEntry
            {
                Action = AuditActions.ApplicationStatusChanged,
                EntityType = "APPLICATION",
                EntityId = interview.ApplicationId,
                ActorUserId = request.CurrentUserId,
                OldValues = new { status = oldApplicationStatus },
                NewValues = new { status = interview.Application!.Status, sourceAction = AuditActions.InterviewResultRecorded }
            }, cancellationToken);
        }
        if (_notifier != null && CandidateOwnershipPolicy.ResolveEffectiveUserId(interview.Application?.Candidate) is { } candidateUserId)
        {
            await _notifier.NotifyUsersAsync([candidateUserId], new AppNotice(
                "INTERVIEW", "Đã có kết quả phỏng vấn",
                $"Doanh nghiệp đã cập nhật kết quả buổi phỏng vấn vòng {interview.InterviewRound} cho vị trí \"{interview.Application.Job?.Title}\".",
                "INTERVIEW", interview.InterviewId, $"/candidate/applications/{interview.ApplicationId}"), cancellationToken);
        }
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return new RecordInterviewResultResponse
        {
            Success = true,
            Message = "Ghi nhận kết quả phỏng vấn thành công.",
            Data = new RecordInterviewResultData
            {
                InterviewId = interview.InterviewId,
                ApplicationId = interview.ApplicationId,
                InterviewRound = interview.InterviewRound,
                Status = InterviewStates.Completed,
                Result = normalizedResult,
                Feedback = normalizedFeedback,
                ApplicationStatus = interview.Application?.Status,
                RecordedBy = request.CurrentUserId,
                RecordedAt = now,
                ConcurrencyToken = newConcurrencyToken
            }
        };
    }
}
