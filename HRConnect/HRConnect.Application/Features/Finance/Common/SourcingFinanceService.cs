using System.Text.Json;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Application.Features.Recruitment.Sourcing;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using Microsoft.Extensions.Logging;

namespace HRConnect.Application.Features.Finance.Common;

/// <summary>
/// MF-05 money for CV_SOURCING (QUY-TAC-PHI section 2, docs/MF05 section E8):
/// a DEPOSIT when the job is approved, one commission per counted CV, and a SETTLEMENT
/// (or CREDIT when the deposit was larger) once the target is reached or the job closes.
/// Every method adds to the caller's unit of work and is safe to call again.
/// </summary>
public interface ISourcingFinanceService
{
    /// <summary>
    /// Creates the job's DEPOSIT fee when it has none. Returns null when no deposit is due.
    /// <paramref name="serviceTypeCode"/> is used when <c>job.ServiceType</c> is not loaded.
    /// </summary>
    Task<ServiceFee?> EnsureDepositAsync(
        Job job, Guid? actorUserId, CancellationToken cancellationToken = default, string? serviceTypeCode = null);

    /// <summary>
    /// Called when a delivery becomes ACCEPTED or AUTO_ACCEPTED: the affiliate earns the per-CV commission,
    /// and the job is settled when the counted CVs reach the sourcing target.
    /// </summary>
    Task OnDeliveryCountedAsync(SourcingDelivery delivery, Guid? actorUserId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Bills counted CVs × price per CV minus the deposit. Returns the existing closing fee when the job
    /// was already settled.
    /// </summary>
    Task<ServiceFee> SettleAsync(Job job, Guid? actorUserId, CancellationToken cancellationToken = default);

    /// <summary>
    /// CVs whose count can still change: DELIVERED and waiting for the Client, or REJECTED with reason OTHER
    /// and waiting for Internal HR. A closed job is only settled once this is zero, the same gate as manual settlement.
    /// </summary>
    Task<int> CountUndecidedDeliveriesAsync(Guid jobId, CancellationToken cancellationToken = default);
}

public static class FinanceCurrency
{
    public const string DefaultCurrency = "VND";

    public static string Normalize(string? currencyCode) =>
        string.IsNullOrWhiteSpace(currencyCode) ? DefaultCurrency : currencyCode.Trim().ToUpperInvariant();

    public static string Of(Commission commission) =>
        Normalize(commission.Placement?.GetEffectiveServiceFee()?.CurrencyCode
            ?? commission.Placement?.Application?.Job?.CurrencyCode
            ?? commission.SourcingDelivery?.Job?.CurrencyCode);

    public static string FormatMoney(decimal amount, string? currencyCode)
    {
        var code = Normalize(currencyCode);
        return string.Equals(code, DefaultCurrency, StringComparison.OrdinalIgnoreCase)
            ? $"{amount:N0} đ"
            : $"{amount:N0} {code}";
    }
}

public sealed class SourcingFinanceService : ISourcingFinanceService
{
    public const string SourcingDepositCancelledAction = "SOURCING_DEPOSIT_CANCELLED";

    private const string DefaultCurrency = "VND";
    private static readonly JsonSerializerOptions SnapshotJson = new(JsonSerializerDefaults.Web);

    private readonly IFinanceRepository _financeRepository;
    private readonly ISourcingDeliveryRepository _deliveries;
    private readonly IAuditLogService _auditLogService;
    private readonly IAdminBusinessSettings _settings;
    private readonly ILogger<SourcingFinanceService> _logger;
    private readonly IAppNotifier? _notifier;
    private readonly IAffiliateCommissionBonusService? _bonusService;

    public SourcingFinanceService(
        IFinanceRepository financeRepository,
        ISourcingDeliveryRepository deliveries,
        IAuditLogService auditLogService,
        IAdminBusinessSettings settings,
        ILogger<SourcingFinanceService> logger,
        IAppNotifier? notifier = null,
        IAffiliateCommissionBonusService? bonusService = null)
    {
        _financeRepository = financeRepository;
        _deliveries = deliveries;
        _auditLogService = auditLogService;
        _settings = settings;
        _logger = logger;
        _notifier = notifier;
        _bonusService = bonusService;
    }

    public async Task<ServiceFee?> EnsureDepositAsync(
        Job job, Guid? actorUserId, CancellationToken cancellationToken = default, string? serviceTypeCode = null)
    {
        var isSourcing = IsSourcing(job)
            || string.Equals(serviceTypeCode, ServiceTypeCodes.CvSourcing, StringComparison.OrdinalIgnoreCase);
        if (!isSourcing || job.AgreedAt == null)
        {
            return null;
        }

        var fees = await _financeRepository.GetJobServiceFeesForUpdateAsync(job.JobId, cancellationToken);
        var existing = fees.FirstOrDefault(fee => fee.Kind == ServiceFeeKinds.Deposit);
        if (existing != null)
        {
            return existing;
        }

        // The agreed numbers live on the job (MF-01 approval); a job without them cannot be billed.
        var depositPercent = job.DepositPercent ?? 0m;
        if (depositPercent <= 0m || job.SourcingTarget is not > 0 || job.SourcingPricePerCv is not > 0m)
        {
            return null;
        }

        var package = job.SourcingTarget.Value * job.SourcingPricePerCv.Value;
        var multiplier = depositPercent / 100m;
        var now = DateTime.UtcNow;
        var fee = new ServiceFee
        {
            ServiceFeeId = Guid.NewGuid(),
            JobId = job.JobId,
            Kind = ServiceFeeKinds.Deposit,
            CompanyId = job.CompanyId,
            BaseSalary = package,
            FeeMultiplier = multiplier,
            Amount = Round(package * multiplier),
            CurrencyCode = FinanceCurrency.Normalize(job.CurrencyCode),
            DueDate = Today(now).AddDays(await PaymentDueDaysAsync(job, cancellationToken)),
            Status = ServiceFeeStates.Pending,
            CreatedAt = now,
            UpdatedAt = now,
        };
        await _financeRepository.AddServiceFeeAsync(fee, cancellationToken);

        await _auditLogService.AddAsync(new AuditEntry
        {
            Action = AuditActions.SourcingDepositCreated,
            EntityType = "SERVICE_FEE",
            EntityId = fee.ServiceFeeId,
            ActorUserId = actorUserId,
            NewValues = new
            {
                jobId = job.JobId,
                sourcingTarget = job.SourcingTarget,
                pricePerCv = job.SourcingPricePerCv,
                depositPercent,
                fee.Amount,
                fee.DueDate
            }
        }, cancellationToken);

        _logger.LogInformation("MF-05: job {JobId} deposit {Amount} created.", job.JobId, fee.Amount);
        return fee;
    }

    public async Task OnDeliveryCountedAsync(SourcingDelivery delivery, Guid? actorUserId, CancellationToken cancellationToken = default)
    {
        if (!SourcingDeliveryStates.Counted.Contains(delivery.Status))
        {
            return;
        }

        var job = delivery.Job ?? await _financeRepository.GetJobForFinanceAsync(delivery.JobId, cancellationToken)
            ?? throw new NotFoundException("Không tìm thấy công việc của CV đã giao.");
        if (!IsSourcing(job) || job.SourcingPricePerCv is not > 0m)
        {
            return;
        }

        await EarnCommissionAsync(job, delivery, actorUserId, cancellationToken);

        // Tracked deliveries carry the status just set by the caller, so this delivery is counted.
        var deliveries = await _deliveries.GetByJobAsync(job.JobId, cancellationToken);
        var counted = deliveries.Count(d => SourcingDeliveryStates.Counted.Contains(d.Status));
        if (job.SourcingTarget is > 0 && counted >= job.SourcingTarget.Value)
        {
            await SettleAsync(job, actorUserId, cancellationToken);
        }
    }

    public async Task<int> CountUndecidedDeliveriesAsync(Guid jobId, CancellationToken cancellationToken = default)
    {
        var deliveries = await _deliveries.GetByJobAsync(jobId, cancellationToken);
        var pendingClient = deliveries.Count(d => d.Status == SourcingDeliveryStates.Delivered);
        var rejectedOther = deliveries.Where(SourcingDeliveryRules.RequiresHrRejectionReview).ToList();
        if (rejectedOther.Count == 0)
        {
            return pendingClient;
        }

        var reviews = await SourcingDeliveryRules.LoadRejectionReviewsAsync(_deliveries, rejectedOther, cancellationToken);
        return pendingClient + rejectedOther.Count(d => SourcingDeliveryRules.IsPendingHrRejectionReview(d, reviews));
    }

    public async Task<ServiceFee> SettleAsync(Job job, Guid? actorUserId, CancellationToken cancellationToken = default)
    {
        if (!IsSourcing(job))
        {
            throw new ConflictException("Chỉ job CV_SOURCING mới quyết toán theo số CV.", "JOB_NOT_SOURCING");
        }

        if (job.SourcingPricePerCv is not > 0m)
        {
            throw new ConflictException("Job chưa có giá mỗi CV đã chốt nên chưa quyết toán được.", "SOURCING_TERMS_MISSING");
        }

        var fees = await _financeRepository.GetJobServiceFeesForUpdateAsync(job.JobId, cancellationToken);
        var closing = fees.FirstOrDefault(fee => ServiceFeeKinds.Closing.Contains(fee.Kind));
        if (closing != null)
        {
            return closing;
        }

        var deliveries = await _deliveries.GetByJobAsync(job.JobId, cancellationToken);
        var counted = deliveries.Count(d => SourcingDeliveryStates.Counted.Contains(d.Status));
        var total = counted * job.SourcingPricePerCv.Value;

        var now = DateTime.UtcNow;
        foreach (var unpaidDeposit in fees.Where(fee =>
                     fee.Kind == ServiceFeeKinds.Deposit
                     && fee.Status != ServiceFeeStates.Paid
                     && fee.Status != ServiceFeeStates.Cancelled))
        {
            var oldStatus = unpaidDeposit.Status;
            unpaidDeposit.Status = ServiceFeeStates.Cancelled;
            unpaidDeposit.UpdatedAt = now;

            await _auditLogService.AddAsync(new AuditEntry
            {
                Action = SourcingDepositCancelledAction,
                EntityType = "SERVICE_FEE",
                EntityId = unpaidDeposit.ServiceFeeId,
                ActorUserId = actorUserId,
                OldValues = new { status = oldStatus },
                NewValues = new
                {
                    status = unpaidDeposit.Status,
                    jobId = job.JobId,
                    reason = "UNPAID_AT_SETTLEMENT"
                }
            }, cancellationToken);
        }

        var deposit = fees.Where(fee => fee.Kind == ServiceFeeKinds.Deposit && fee.Status == ServiceFeeStates.Paid)
            .Sum(fee => fee.Amount);
        var balance = Round(total - deposit);

        var fee = new ServiceFee
        {
            ServiceFeeId = Guid.NewGuid(),
            JobId = job.JobId,
            // Under-delivery: the unused part of the deposit is refunded or deducted next time.
            Kind = balance < 0 ? ServiceFeeKinds.Credit : ServiceFeeKinds.Settlement,
            CompanyId = job.CompanyId,
            BaseSalary = total,
            FeeMultiplier = 1m,
            Amount = Math.Abs(balance),
            CurrencyCode = FinanceCurrency.Normalize(job.CurrencyCode),
            DueDate = Today(now).AddDays(await PaymentDueDaysAsync(job, cancellationToken)),
            Status = ServiceFeeStates.Pending,
            CreatedAt = now,
            UpdatedAt = now,
        };

        if (fee.Amount == 0m)
        {
            // The deposit covered every counted CV exactly: nothing more to collect or refund.
            fee.Status = ServiceFeeStates.Paid;
            fee.PaidAt = now;
            fee.PaymentReference = "DEPOSIT_COVERED";
        }

        await _financeRepository.AddServiceFeeAsync(fee, cancellationToken);
        await _auditLogService.AddAsync(new AuditEntry
        {
            Action = AuditActions.SourcingSettlementCreated,
            EntityType = "SERVICE_FEE",
            EntityId = fee.ServiceFeeId,
            ActorUserId = actorUserId,
            NewValues = new
            {
                jobId = job.JobId,
                fee.Kind,
                countedCvs = counted,
                pricePerCv = job.SourcingPricePerCv,
                total,
                deposit,
                fee.Amount,
                fee.Status
            }
        }, cancellationToken);

        if (_notifier != null && fee.Kind is ServiceFeeKinds.Settlement or ServiceFeeKinds.Credit)
        {
            var formattedAmount = FinanceCurrency.FormatMoney(fee.Amount, fee.CurrencyCode);
            var notice = fee.Kind == ServiceFeeKinds.Credit
                ? new AppNotice(
                    "SERVICE_FEE",
                    "Có khoản hoàn tiền quyết toán CV Sourcing",
                    $"Tin \"{job.Title}\" đã quyết toán ({counted} CV): HR Connect sẽ hoàn lại {formattedAmount} tiền cọc dư cho doanh nghiệp.",
                    "SERVICE_FEE",
                    fee.ServiceFeeId,
                    "/client/billing")
                : fee.Status == ServiceFeeStates.Paid
                    ? new AppNotice(
                        "SERVICE_FEE",
                        "Quyết toán CV Sourcing hoàn tất",
                        $"Tin \"{job.Title}\" đã quyết toán xong ({counted} CV); tiền cọc đã chi trả đủ chi phí phát sinh.",
                        "SERVICE_FEE",
                        fee.ServiceFeeId,
                        "/client/billing")
                    : new AppNotice(
                        "SERVICE_FEE",
                        "Phí quyết toán CV Sourcing cần thanh toán",
                        $"Tin \"{job.Title}\" đã quyết toán ({counted} CV). Số tiền cần thanh toán thêm là {formattedAmount} (hạn {fee.DueDate:dd/MM/yyyy}).",
                        "SERVICE_FEE",
                        fee.ServiceFeeId,
                        "/client/billing");
            await _notifier.NotifyCompanyAsync(fee.CompanyId, notice, cancellationToken);
        }

        _logger.LogInformation(
            "MF-05: job {JobId} settled: {Counted} CV, total {Total}, deposit {Deposit}, {Kind} {Amount}.",
            job.JobId, counted, total, deposit, fee.Kind, fee.Amount);
        return fee;
    }

    private async Task EarnCommissionAsync(Job job, SourcingDelivery delivery, Guid? actorUserId, CancellationToken cancellationToken)
    {
        if (await _financeRepository.HasSourcingCommissionAsync(delivery.DeliveryId, cancellationToken))
        {
            return;
        }

        var attribution = await _financeRepository.GetActiveAttributionAsync(delivery.ApplicationId, cancellationToken);
        if (attribution == null)
        {
            _logger.LogWarning(
                "MF-05: CV {DeliveryId} được tính nhưng không có attribution ACTIVE; không tạo hoa hồng.", delivery.DeliveryId);
            return;
        }

        // Fund = fee × share; per CV = fund ÷ sourcing target = price per CV × share.
        var sharePercent = await _settings.GetDecimalAsync(BusinessSettingKeys.CvSourcingAffiliateSharePercent, cancellationToken);
        var pricePerCv = job.SourcingPricePerCv!.Value;
        var baseAmount = Round(pricePerCv * sharePercent / 100m);
        var bonus = _bonusService == null
            ? null
            : await _bonusService.CalculateAsync(
                attribution.AffiliateId,
                delivery.ApplicationId,
                baseAmount,
                pricePerCv,
                cancellationToken);
        var amount = bonus?.FinalCommissionAmount ?? baseAmount;
        var now = DateTime.UtcNow;
        var commission = new Commission
        {
            CommissionId = Guid.NewGuid(),
            AttributionId = attribution.AttributionId,
            SourcingDeliveryId = delivery.DeliveryId,
            MilestoneType = CommissionMilestoneCodes.CvAccepted,
            BaseAmount = pricePerCv,
            Amount = amount,
            Status = CommissionStates.Earned,
            RuleSnapshot = JsonSerializer.Serialize(new
            {
                source = "system_setting",
                key = BusinessSettingKeys.CvSourcingAffiliateSharePercent,
                sharePercent
            }, SnapshotJson),
            CalculationSnapshot = JsonSerializer.Serialize(new
            {
                jobId = job.JobId,
                deliveryId = delivery.DeliveryId,
                deliveryStatus = delivery.Status,
                pricePerCv,
                sharePercent,
                sourcingTarget = job.SourcingTarget,
                baseCommissionAmount = baseAmount,
                affiliateTierCode = bonus?.AffiliateTierCode,
                affiliateTierLabel = bonus?.AffiliateTierLabel,
                tierBonusPercent = bonus?.TierBonusPercent ?? 0m,
                tierBonusAmount = bonus?.TierBonusAmount ?? 0m,
                cvMatchScore = bonus?.CvMatchScore,
                cvMatchTier = bonus?.CvMatchTier,
                cvQualityBonusPercent = bonus?.CvQualityBonusPercent ?? 0m,
                cvQualityBonusAmount = bonus?.CvQualityBonusAmount ?? 0m,
                totalBonusPercent = bonus?.TotalBonusPercent ?? 0m,
                finalCommissionAmount = amount,
                amount
            }, SnapshotJson),
            CalculatedAt = now,
            CreatedAt = now,
            UpdatedAt = now,
        };
        await _financeRepository.AddCommissionAsync(commission, cancellationToken);

        await _auditLogService.AddAsync(new AuditEntry
        {
            Action = AuditActions.CommissionEarned,
            EntityType = "COMMISSION",
            EntityId = commission.CommissionId,
            ActorUserId = actorUserId,
            NewValues = new { commission.Status, commission.Amount, deliveryId = delivery.DeliveryId, jobId = job.JobId }
        }, cancellationToken);

        if (_notifier != null
            && await _financeRepository.GetAffiliateUserIdAsync(attribution.AttributionId, cancellationToken) is Guid affiliateUserId
            && affiliateUserId != Guid.Empty)
        {
            var formatted = FinanceCurrency.FormatMoney(commission.Amount, job.CurrencyCode);
            await _notifier.NotifyUsersAsync([affiliateUserId], new AppNotice(
                "COMMISSION",
                "Hoa hồng đủ điều kiện chi trả",
                $"CV bạn giới thiệu cho vị trí \"{job.Title}\" đã được ghi nhận hợp lệ. Khoản hoa hồng {formatted} đã chuyển sang trạng thái đủ điều kiện nhận.",
                "COMMISSION",
                commission.CommissionId,
                "/affiliate/commissions"), cancellationToken);
        }
    }

    private async Task<int> PaymentDueDaysAsync(Job job, CancellationToken cancellationToken) =>
        job.PaymentDueDays is > 0
            ? job.PaymentDueDays.Value
            : await _settings.GetIntAsync(BusinessSettingKeys.CvSourcingPaymentDueDays, cancellationToken);

    private static bool IsSourcing(Job job) =>
        string.Equals(job.ServiceType?.Code, ServiceTypeCodes.CvSourcing, StringComparison.OrdinalIgnoreCase);

    private static DateOnly Today(DateTime utcNow) => DateOnly.FromDateTime(utcNow);

    private static decimal Round(decimal value) => decimal.Round(value, 2, MidpointRounding.AwayFromZero);
}
