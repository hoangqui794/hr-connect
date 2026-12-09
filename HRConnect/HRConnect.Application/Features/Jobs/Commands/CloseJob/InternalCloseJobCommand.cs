using System;
using System.Linq;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Domain.Constants;
using MediatR;

namespace HRConnect.Application.Features.Jobs.Commands.CloseJob;

public sealed class InternalCloseJobCommand : IRequest<JobActionResponse>
{
    [JsonIgnore]
    public Guid JobId { get; set; }

    [JsonIgnore]
    public Guid UserId { get; set; }

    public Guid ConcurrencyToken { get; set; }

    public string ReasonCode { get; set; } = string.Empty;

    public string ReasonText { get; set; } = string.Empty;
}

public sealed class InternalCloseJobCommandValidator : AbstractValidator<InternalCloseJobCommand>
{
    public InternalCloseJobCommandValidator()
    {
        RuleFor(x => x.ReasonCode)
            .Must(code => JobReasonCodes.CloseCodes.Contains(code.Trim().ToUpperInvariant()))
            .WithMessage("ReasonCode không hợp lệ cho thao tác đóng Job.");

        RuleFor(x => x.ReasonText)
            .NotEmpty()
            .MaximumLength(2000);
    }
}

public sealed class InternalCloseJobCommandHandler : IRequestHandler<InternalCloseJobCommand, JobActionResponse>
{
    private readonly IJobRepository _jobs;
    private readonly IUnitOfWork _uow;
    private readonly IServiceAgreementRepository? _agreements;
    private readonly IAuditLogService? _audit;
    private readonly IAppNotifier? _notifier;

    public InternalCloseJobCommandHandler(
        IJobRepository jobs,
        IUnitOfWork uow,
        IServiceAgreementRepository? agreements = null,
        IAuditLogService? audit = null,
        IAppNotifier? notifier = null)
    {
        _jobs = jobs;
        _uow = uow;
        _agreements = agreements;
        _audit = audit;
        _notifier = notifier;
    }

    public async Task<JobActionResponse> Handle(InternalCloseJobCommand request, CancellationToken ct)
    {
        var job = await JobHandlerGuards.GetJobAsync(_jobs, request.JobId, ct);
        JobHandlerGuards.RequireStatus(job, JobStatuses.PendingAgreement);
        JobTransitions.RequireCurrentToken(job, request.ConcurrencyToken);

        var reasonCode = request.ReasonCode.Trim().ToUpperInvariant();
        var reasonText = request.ReasonText.Trim();
        var oldStatus = job.Status;
        var now = DateTime.UtcNow;

        var currentAgreement = (job.CurrentServiceAgreement is { Status: not ServiceAgreementStatuses.Void } cur && cur.IsCurrent ? cur : null)
            ?? job.ServiceAgreements?.FirstOrDefault(a => a.IsCurrent && a.Status != ServiceAgreementStatuses.Void)
            ?? (_agreements != null ? await _agreements.GetCurrentByJobIdAsync(job.JobId, ct) : null);

        if (currentAgreement != null)
        {
            var hasSignedCopy = string.Equals(currentAgreement.Status, ServiceAgreementStatuses.Signed, StringComparison.OrdinalIgnoreCase)
                || !string.IsNullOrWhiteSpace(currentAgreement.SignedDocumentStorageKey);

            if (hasSignedCopy)
            {
                throw new ConflictException(
                    "Không thể đóng tin tuyển dụng khi thỏa thuận dịch vụ đã được ký kết hoặc đã tải lên bản ký.",
                    "AGREEMENT_ALREADY_SIGNED");
            }

            var oldAgreementStatus = currentAgreement.Status;
            currentAgreement.Status = ServiceAgreementStatuses.Void;
            currentAgreement.IsCurrent = false;
            currentAgreement.VoidedAt = now;
            currentAgreement.VoidedByUserId = request.UserId;
            currentAgreement.VoidReason = $"HR Connect đóng tin do không đạt thỏa thuận: {reasonText}";
            currentAgreement.ConcurrencyToken = Guid.NewGuid();

            if (_audit != null)
            {
                await _audit.AddAsync(new AuditEntry
                {
                    Action = "SERVICE_AGREEMENT_VOIDED",
                    EntityType = "ServiceAgreement",
                    EntityId = currentAgreement.ServiceAgreementId,
                    ActorUserId = request.UserId,
                    OldValues = new { Status = oldAgreementStatus, IsCurrent = true },
                    NewValues = new
                    {
                        Status = currentAgreement.Status,
                        IsCurrent = currentAgreement.IsCurrent,
                        Reason = currentAgreement.VoidReason,
                        JobId = job.JobId
                    }
                }, ct);
            }
        }

        job.CurrentServiceAgreementId = null;
        job.CurrentServiceAgreement = null;

        JobTransitions.ChangeStatus(job, JobStatuses.Closed, request.UserId, reasonCode, reasonText);
        await _jobs.AddStatusHistoryAsync(job.JobStatusHistories.Last(), ct);
        job.ClosedAt = now;

        if (_notifier != null)
        {
            await _notifier.NotifyCompanyAsync(job.CompanyId, new AppNotice(
                "JOB",
                "Tin tuyển dụng đã được đóng do không đạt thỏa thuận",
                $"HR Connect đã đóng tin \"{job.Title}\" do không đạt được thỏa thuận dịch vụ. Lý do: {reasonText}",
                "JOB",
                job.JobId,
                $"/client/jobs?highlight={job.JobId}&openDetail=true"
            ), ct);
        }

        if (_audit != null)
        {
            await _audit.AddAsync(new AuditEntry
            {
                Action = AuditActions.JobClosed,
                EntityType = "JOB",
                EntityId = job.JobId,
                ActorType = AuditActorTypes.User,
                ActorUserId = request.UserId,
                OldValues = new { status = oldStatus },
                NewValues = new { status = JobStatuses.Closed, reasonCode, reasonText }
            }, ct);
        }

        await _uow.SaveChangesAsync(ct);
        return new(true, "Đóng tin tuyển dụng thành công.", JobDto.From(job));
    }
}
