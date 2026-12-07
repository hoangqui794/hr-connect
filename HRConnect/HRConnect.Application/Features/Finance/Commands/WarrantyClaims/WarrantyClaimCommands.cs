using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Finance.Common;
using HRConnect.Application.Features.Finance.ReplacementSlots;
using HRConnect.Application.Features.Recruitment.Common;
using HRConnect.Application.Features.Reports.Common;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using MediatR;

namespace HRConnect.Application.Features.Finance.Commands.WarrantyClaims;

/// <param name="Replacement">Set when a confirmed resignation opened a replacement slot; null otherwise.</param>
public sealed record WarrantyClaimResponse(
    Guid PlacementId, string WarrantyStatus, string PlacementStatus, IReadOnlyList<CommissionStatusDto> Commissions,
    ReplacementSummaryDto? Replacement = null);

public sealed record CommissionStatusDto(Guid CommissionId, string Status);

/// <summary>Client reports that the placed candidate left before the warranty ended.</summary>
public sealed record ReportResignationCommand(
    Guid PlacementId, DateOnly LastWorkingDate, string Reason, Guid CurrentUserId) : IRequest<WarrantyClaimResponse>;

/// <summary>Internal HR verifies a reported resignation: confirm voids the warranty, reject restores it.</summary>
public sealed record ResolveResignationCommand(
    Guid PlacementId, bool Confirmed, string? Note, Guid CurrentUserId) : IRequest<WarrantyClaimResponse>;

public sealed class ReportResignationCommandHandler : IRequestHandler<ReportResignationCommand, WarrantyClaimResponse>
{
    private readonly IFinanceRepository _financeRepository;
    private readonly ICompanyUserRepository _companyUserRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IAuditLogService _auditLogService;
    private readonly IAppNotifier? _notifier;

    public ReportResignationCommandHandler(
        IFinanceRepository financeRepository, ICompanyUserRepository companyUserRepository,
        IUnitOfWork unitOfWork, IAuditLogService auditLogService, IAppNotifier? notifier = null)
    {
        _financeRepository = financeRepository;
        _companyUserRepository = companyUserRepository;
        _unitOfWork = unitOfWork;
        _auditLogService = auditLogService;
        _notifier = notifier;
    }

    public async Task<WarrantyClaimResponse> Handle(ReportResignationCommand request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length > 2000)
        {
            throw new BadRequestException("Lý do nghỉ việc là bắt buộc và tối đa 2000 ký tự.");
        }

        var companyUser = await _companyUserRepository.GetByUserIdAsync(request.CurrentUserId, cancellationToken);
        if (!CompanyMembershipPolicy.IsActive(companyUser))
        {
            throw new ForbiddenException("Tài khoản không thuộc doanh nghiệp nào.");
        }

        var placement = await _financeRepository.GetPlacementForFinanceAsync(request.PlacementId, cancellationToken)
            ?? throw new NotFoundException("Không tìm thấy thông tin nhận việc (Placement).");
        if (placement.Application.Job.CompanyId != companyUser.CompanyId)
        {
            // Same answer as a missing placement: do not reveal other companies' placements.
            throw new NotFoundException("Không tìm thấy thông tin nhận việc (Placement).");
        }

        var warranty = placement.Warranty
            ?? throw new BadRequestException("Placement này không có bảo hành (chỉ áp dụng cho HEADHUNT_COD).");
        if (warranty.Status != WarrantyStates.Active)
        {
            throw new ConflictException($"Chỉ báo nghỉ khi bảo hành đang ACTIVE. Trạng thái hiện tại: {warranty.Status}.");
        }

        if (request.LastWorkingDate < warranty.StartDate || (warranty.EndDate is DateOnly end && request.LastWorkingDate >= end))
        {
            throw new BadRequestException(
                $"Ngày làm việc cuối phải nằm trong thời hạn bảo hành ({warranty.StartDate:yyyy-MM-dd} đến trước {warranty.EndDate:yyyy-MM-dd}).");
        }

        var now = DateTime.UtcNow;
        warranty.Status = WarrantyStates.Claimed;
        warranty.ResultNote = $"Client báo nghỉ, ngày làm việc cuối {request.LastWorkingDate:yyyy-MM-dd}: {request.Reason.Trim()}";
        warranty.UpdatedBy = request.CurrentUserId;
        warranty.UpdatedAt = now;
        // Hold the commission while Internal HR verifies the resignation (PENDING kept for rows created before IN_WARRANTY).
        var heldNow = placement.Commissions.Where(c => c.Status is CommissionStates.InWarranty or CommissionStates.Pending).ToList();
        foreach (var commission in heldNow)
        {
            commission.Status = CommissionStates.OnHold;
            commission.UpdatedAt = now;
        }

        await _auditLogService.AddAsync(new AuditEntry
        {
            Action = AuditActions.WarrantyClaimReported,
            EntityType = "WARRANTY",
            EntityId = warranty.WarrantyId,
            ActorUserId = request.CurrentUserId,
            OldValues = new { status = WarrantyStates.Active },
            NewValues = new { status = warranty.Status, lastWorkingDate = request.LastWorkingDate, reason = request.Reason.Trim() },
        }, cancellationToken);
        if (_notifier != null)
        {
            // Internal HR must verify the resignation before the warranty is voided.
            await _notifier.NotifyRoleAsync("INTERNAL_HR", new AppNotice(
                "WARRANTY",
                "Doanh nghiệp báo ứng viên nghỉ việc",
                $"Vị trí \"{placement.Application.Job.Title}\": ứng viên nghỉ ngày {request.LastWorkingDate:dd/MM/yyyy}. Vui lòng xác minh trong mục Bảo hành.",
                "WARRANTY", warranty.WarrantyId, "/hr/warranty-tracking"), cancellationToken);

            // The Affiliate who referred the candidate sees the hold right away instead of finding it later.
            await AffiliateCommissionNotice.SendAsync(_financeRepository, _notifier, heldNow, new AppNotice(
                "COMMISSION",
                "Hoa hồng đang tạm giữ",
                $"Doanh nghiệp báo ứng viên bạn giới thiệu cho vị trí \"{placement.Application.Job.Title}\" đã nghỉ ngày {request.LastWorkingDate:dd/MM/yyyy}. " +
                "Hoa hồng tạm giữ trong lúc HR Connect xác minh.",
                "WARRANTY", warranty.WarrantyId, "/affiliate/commissions"), cancellationToken);
        }
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return WarrantyClaimMapping.ToResponse(placement);
    }
}

public sealed class ResolveResignationCommandHandler : IRequestHandler<ResolveResignationCommand, WarrantyClaimResponse>
{
    private readonly IFinanceRepository _financeRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IAuditLogService _auditLogService;
    private readonly IAdminBusinessSettings _settings;
    private readonly INotificationRepository? _notificationRepository;
    private readonly IAppNotifier? _notifier;
    private readonly IAffiliatePerformanceCalculationService? _performanceCalculationService;

    public ResolveResignationCommandHandler(
        IFinanceRepository financeRepository, IUnitOfWork unitOfWork, IAuditLogService auditLogService,
        IAdminBusinessSettings settings, INotificationRepository? notificationRepository = null, IAppNotifier? notifier = null,
        IAffiliatePerformanceCalculationService? performanceCalculationService = null)
    {
        _financeRepository = financeRepository;
        _unitOfWork = unitOfWork;
        _auditLogService = auditLogService;
        _settings = settings;
        _notificationRepository = notificationRepository;
        _notifier = notifier;
        _performanceCalculationService = performanceCalculationService;
    }

    public async Task<WarrantyClaimResponse> Handle(ResolveResignationCommand request, CancellationToken cancellationToken)
    {
        if (!request.Confirmed && string.IsNullOrWhiteSpace(request.Note))
        {
            throw new BadRequestException("Bác bỏ báo nghỉ cần ghi chú lý do.");
        }

        // One transaction, so the service-fee row lock below is held until the replacement slot is saved.
        await _unitOfWork.BeginTransactionAsync(cancellationToken);
        WarrantyClaimResponse response;
        Guid? voidedAffiliateId = null;
        try
        {
            (response, voidedAffiliateId) = await ResolveAsync(request, cancellationToken);
            await _unitOfWork.CommitTransactionAsync(cancellationToken);
        }
        catch
        {
            await _unitOfWork.RollbackTransactionAsync(cancellationToken);
            throw;
        }

        if (request.Confirmed && voidedAffiliateId.HasValue && _performanceCalculationService != null)
        {
            await _performanceCalculationService.RecalculateCurrentPeriodsSafeAsync(voidedAffiliateId.Value, cancellationToken);
        }

        return response;
    }

    private async Task<(WarrantyClaimResponse Response, Guid? AffiliateId)> ResolveAsync(ResolveResignationCommand request, CancellationToken cancellationToken)
    {
        var placement = await _financeRepository.GetPlacementForFinanceAsync(request.PlacementId, cancellationToken)
            ?? throw new NotFoundException("Không tìm thấy thông tin nhận việc (Placement).");
        var warranty = placement.Warranty
            ?? throw new BadRequestException("Placement này không có bảo hành.");
        if (warranty.Status != WarrantyStates.Claimed)
        {
            throw new ConflictException($"Không có báo nghỉ nào đang chờ xác minh. Trạng thái bảo hành: {warranty.Status}.");
        }

        var now = DateTime.UtcNow;
        var note = request.Note?.Trim();
        var held = placement.Commissions.Where(c => c.Status == CommissionStates.OnHold).ToList();
        ReplacementSlot? replacement = null;
        if (request.Confirmed)
        {
            if (placement.ServiceFee != null)
            {
                // Waits for a payment being recorded right now, then sees whether the fee is PAID, so the slot is not
                // left WAITING_PAYMENT after the payment command has already looked for it.
                await _financeRepository.LockAndRefreshServiceFeeAsync(placement.ServiceFee, cancellationToken);
            }

            warranty.Status = WarrantyStates.Voided;
            placement.Status = PlacementStates.LeftDuringWarranty;
            placement.UpdatedAt = now;
            foreach (var commission in held)
            {
                commission.Status = CommissionStates.Cancelled;
                commission.UpdatedAt = now;
            }

            // The fee is kept (no refund); the Client gets one free replacement instead.
            replacement = await OpenReplacementSlotAsync(placement, request.CurrentUserId, now, cancellationToken);
        }
        else
        {
            // The worker passes the warranty on its next run if the end date is already behind us.
            warranty.Status = WarrantyStates.Active;
            foreach (var commission in held)
            {
                // Claim rejected: back inside the warranty window, so the worker can earn it when the window ends.
                commission.Status = CommissionStates.InWarranty;
                commission.UpdatedAt = now;
            }
        }

        warranty.ResultNote = $"{warranty.ResultNote} | Internal HR {(request.Confirmed ? "xác nhận" : "bác bỏ")}: {note}".Trim();
        warranty.UpdatedBy = request.CurrentUserId;
        warranty.UpdatedAt = now;

        await _auditLogService.AddAsync(new AuditEntry
        {
            Action = AuditActions.WarrantyClaimResolved,
            EntityType = "WARRANTY",
            EntityId = warranty.WarrantyId,
            ActorUserId = request.CurrentUserId,
            OldValues = new { status = WarrantyStates.Claimed },
            NewValues = new { status = warranty.Status, confirmed = request.Confirmed, note, commissions = held.Select(c => new { c.CommissionId, c.Status }) },
        }, cancellationToken);

        var jobTitle = placement.Application.Job.Title;
        if (request.Confirmed && _notifier != null)
        {
            var candidateUserId = placement.Application?.Candidate?.UserId;
            if (candidateUserId.HasValue && candidateUserId.Value != Guid.Empty)
            {
                await _notifier.NotifyUsersAsync([candidateUserId.Value], new AppNotice(
                    "APPLICATION_STATUS",
                    "Hồ sơ nhận việc đã kết thúc",
                    $"Hồ sơ nhận việc tại vị trí \"{jobTitle}\" đã kết thúc ngày {placement.UpdatedAt:dd/MM/yyyy}.",
                    "PLACEMENT",
                    placement.PlacementId,
                    "/candidate/applications"), cancellationToken);
            }
        }

        if (request.Confirmed)
        {
            var cancelledMessage = replacement?.Status switch
            {
                ReplacementSlotStates.Open =>
                    $"HR Connect xác nhận ứng viên bạn giới thiệu cho vị trí \"{jobTitle}\" đã nghỉ trong thời gian bảo hành, nên hoa hồng của lượt này bị hủy. Vị trí \"{jobTitle}\" đã mở lại suất tuyển người thay thế (hạn tới {replacement.ExpiresAt:dd/MM/yyyy}).",
                ReplacementSlotStates.WaitingPayment =>
                    $"HR Connect xác nhận ứng viên bạn giới thiệu cho vị trí \"{jobTitle}\" đã nghỉ trong thời gian bảo hành, nên hoa hồng của lượt này bị hủy. Suất tuyển người thay thế sẽ mở ngay sau khi doanh nghiệp hoàn tất thanh toán phí dịch vụ.",
                _ =>
                    $"HR Connect xác nhận ứng viên bạn giới thiệu cho vị trí \"{jobTitle}\" đã nghỉ trong thời gian bảo hành, nên hoa hồng của lượt này bị hủy.",
            };
            await AffiliateCommissionNotice.SendAsync(_financeRepository, _notifier, held, new AppNotice(
                "COMMISSION",
                "Hoa hồng đã bị hủy",
                cancelledMessage,
                "WARRANTY", warranty.WarrantyId, "/affiliate/commissions"), cancellationToken);

            if (replacement?.Status == ReplacementSlotStates.Open)
            {
                await ReplacementSlotLifecycle.NotifyAffiliateOpenAsync(
                    replacement, placement.Application?.Job, extended: false, _financeRepository, _notifier, cancellationToken);
            }
            else if (placement.Application?.Job?.CompanyId is Guid confirmCompanyId)
            {
                var clientMessage = replacement?.Status == ReplacementSlotStates.WaitingPayment
                    ? $"HR Connect đã xác nhận ứng viên vị trí \"{jobTitle}\" nghỉ trong thời gian bảo hành. Suất tuyển người thay thế miễn phí sẽ mở ngay sau khi doanh nghiệp hoàn tất thanh toán phí dịch vụ."
                    : $"HR Connect đã xác nhận ứng viên vị trí \"{jobTitle}\" nghỉ trong thời gian bảo hành; bảo hành đã đóng theo thỏa thuận.";
                await CompanyFinanceNotice.SendAsync(
                    _financeRepository,
                    _notifier,
                    _notificationRepository,
                    confirmCompanyId,
                    new AppNotice(
                        "WARRANTY",
                        "Đã xác nhận ứng viên nghỉ việc",
                        clientMessage,
                        "WARRANTY",
                        warranty.WarrantyId,
                        "/client/warranty"),
                    now,
                    cancellationToken);
            }
        }
        else
        {
            await AffiliateCommissionNotice.SendAsync(_financeRepository, _notifier, held, new AppNotice(
                "COMMISSION",
                "Hoa hồng tiếp tục được bảo hành",
                $"HR Connect xác nhận ứng viên bạn giới thiệu cho vị trí \"{jobTitle}\" vẫn đi làm. Hoa hồng trở lại trạng thái trong bảo hành.",
                "WARRANTY", warranty.WarrantyId, "/affiliate/commissions"), cancellationToken);

            if (placement.Application?.Job?.CompanyId is Guid rejectCompanyId)
            {
                var rejectReason = string.IsNullOrWhiteSpace(note) ? string.Empty : $" Lý do: {note}";
                await CompanyFinanceNotice.SendAsync(
                    _financeRepository,
                    _notifier,
                    _notificationRepository,
                    rejectCompanyId,
                    new AppNotice(
                        "WARRANTY",
                        "Báo nghỉ việc không được xác nhận",
                        $"HR Connect đã xác minh ứng viên vị trí \"{jobTitle}\" vẫn đang làm việc; bảo hành tiếp tục có hiệu lực.{rejectReason}",
                        "WARRANTY",
                        warranty.WarrantyId,
                        "/client/warranty"),
                    now,
                    cancellationToken);
            }
        }
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        var affiliateId = held.FirstOrDefault()?.Attribution?.AffiliateId
            ?? placement.Application?.Attribution?.AffiliateId
            ?? (request.Confirmed && placement.ApplicationId != Guid.Empty
                ? (await _financeRepository.GetActiveAttributionAsync(placement.ApplicationId, cancellationToken))?.AffiliateId
                : null);

        var claimResponse = WarrantyClaimMapping.ToResponse(placement) with
        {
            Replacement = replacement == null ? null : ReplacementSlotMapping.ToSummary(replacement),
        };
        return (claimResponse, affiliateId);
    }

    /// <summary>
    /// S1 of docs/main-flows.md (MF-05, suất thay thế): one slot per fee, OPEN when the fee is paid,
    /// otherwise WAITING_PAYMENT until it is. Returns null (and audits why) when no slot is allowed.
    /// </summary>
    private async Task<ReplacementSlot?> OpenReplacementSlotAsync(Placement placement, Guid actorUserId, DateTime now, CancellationToken cancellationToken)
    {
        var fee = placement.ServiceFee;
        var refusal = placement.ReplacementSlotId != null
            ? "Ứng viên đã nghỉ là người thay thế; mỗi khoản phí chỉ được thay thế miễn phí 1 lần nên bảo hành coi như đã hoàn thành."
            : fee == null ? "Placement không có phí dịch vụ nên không có suất thay thế."
            : fee.Status == ServiceFeeStates.Cancelled ? "Phí dịch vụ đã bị hủy nên không có suất thay thế."
            : null;
        if (refusal == null && await _financeRepository.GetReplacementSlotByServiceFeeForUpdateAsync(fee!.ServiceFeeId, cancellationToken) != null)
        {
            refusal = "Khoản phí này đã được dùng cho một suất thay thế.";
        }

        if (refusal != null)
        {
            await _auditLogService.AddAsync(new AuditEntry
            {
                Action = AuditActions.ReplacementNotAllowed,
                EntityType = "PLACEMENT",
                EntityId = placement.PlacementId,
                ActorUserId = actorUserId,
                NewValues = new { code = ReplacementSlotErrorCodes.NotAllowed, reason = refusal },
            }, cancellationToken);
            return null;
        }

        var slot = new ReplacementSlot
        {
            ReplacementSlotId = Guid.NewGuid(),
            JobId = placement.Application.JobId,
            OriginalPlacementId = placement.PlacementId,
            ServiceFeeId = fee!.ServiceFeeId,
            Status = ReplacementSlotStates.WaitingPayment,
            FillWindowDays = await _settings.GetIntAsync(BusinessSettingKeys.ReplacementFillWindowDays, cancellationToken),
            CreatedBy = actorUserId,
            CreatedAt = now,
            UpdatedAt = now,
        };
        await _financeRepository.AddReplacementSlotAsync(slot, cancellationToken);
        if (fee.Status == ServiceFeeStates.Paid)
        {
            await ReplacementSlotLifecycle.OpenAsync(
                slot, placement.Application.Job, now, actorUserId, _financeRepository, _notificationRepository, cancellationToken);
        }

        await _auditLogService.AddAsync(new AuditEntry
        {
            Action = AuditActions.ReplacementSlotOpened,
            EntityType = "REPLACEMENT_SLOT",
            EntityId = slot.ReplacementSlotId,
            ActorUserId = actorUserId,
            NewValues = new { slot.Status, slot.JobId, slot.OriginalPlacementId, slot.ServiceFeeId, slot.FillWindowDays, slot.ExpiresAt },
        }, cancellationToken);
        return slot;
    }
}

/// <summary>Sends one notice to each Affiliate whose commission a resignation changed (held, cancelled or restored).</summary>
internal static class AffiliateCommissionNotice
{
    public static async Task SendAsync(
        IFinanceRepository financeRepository, IAppNotifier? notifier, IEnumerable<Commission> commissions, AppNotice notice,
        CancellationToken cancellationToken)
    {
        if (notifier == null)
        {
            return;
        }

        var userIds = new HashSet<Guid>();
        foreach (var attributionId in commissions.Select(c => c.AttributionId).Distinct())
        {
            if (await financeRepository.GetAffiliateUserIdAsync(attributionId, cancellationToken) is Guid userId)
            {
                userIds.Add(userId);
            }
        }

        if (userIds.Count > 0)
        {
            await notifier.NotifyUsersAsync(userIds, notice, cancellationToken);
        }
    }
}

internal static class WarrantyClaimMapping
{
    public static WarrantyClaimResponse ToResponse(Domain.Entities.Placement placement) => new(
        placement.PlacementId,
        placement.Warranty!.Status,
        placement.Status,
        placement.Commissions.Select(c => new CommissionStatusDto(c.CommissionId, c.Status)).ToList());
}
