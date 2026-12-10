using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using MediatR;

namespace HRConnect.Application.Features.Finance.Queries;

public sealed record JobFinanceLedgerRawData(
    IReadOnlyList<Job> Jobs,
    IReadOnlyList<ServiceFee> ServiceFees,
    IReadOnlyList<JobPostingFee> PostingFees,
    IReadOnlyList<Commission> Commissions,
    IReadOnlyList<Payout> Payouts);

public sealed record JobLedgerSummaryDto(
    string CurrencyCode,
    decimal TotalCollected,
    decimal TotalAffiliatePaid,
    decimal TotalClientRefunded,
    decimal NetPlatformBalance,
    decimal PendingCollect,
    decimal PendingAffiliatePayout,
    decimal PendingClientRefund,
    int JobCount);

public sealed record JobLedgerItemDto(
    Guid JobId,
    string JobTitle,
    string CompanyName,
    string ServiceTypeCode,
    string JobStatus,
    string CurrencyCode,
    decimal CollectedAmount,
    decimal AffiliatePaidAmount,
    decimal ClientRefundedAmount,
    decimal NetPlatformBalance,
    decimal PendingCollectAmount,
    decimal PendingAffiliatePayoutAmount,
    decimal PendingClientRefundAmount,
    int TransactionCount,
    DateTime? LastActivityAt);

public sealed record JobLedgerListResponse(
    IReadOnlyList<JobLedgerItemDto> Items,
    int TotalCount,
    int Page,
    int PageSize,
    IReadOnlyList<JobLedgerSummaryDto> Summaries);

public sealed record JobLedgerTransactionDto(
    Guid EntryId,
    DateTime OccurredAt,
    string Direction,
    string Category,
    string Label,
    string CounterpartyName,
    string CounterpartyRole,
    string? Channel,
    string? Reference,
    decimal Amount,
    decimal SignedAmount,
    string CurrencyCode,
    decimal RunningBalance,
    string Status);

public sealed record JobLedgerPendingItemDto(
    Guid EntryId,
    string Direction,
    string Category,
    string Label,
    string CounterpartyName,
    decimal Amount,
    string CurrencyCode,
    string Status,
    DateOnly? DueDate);

public sealed record JobLedgerDetailDto(
    JobLedgerItemDto Job,
    IReadOnlyList<JobLedgerTransactionDto> Transactions,
    IReadOnlyList<JobLedgerPendingItemDto> PendingItems);

public sealed record GetJobFinanceLedgersQuery(
    string? ServiceTypeCode = null,
    string? Search = null,
    int Page = 1,
    int PageSize = 20) : IRequest<JobLedgerListResponse>;

public sealed record GetJobFinanceLedgerDetailQuery(Guid JobId) : IRequest<JobLedgerDetailDto>;

public sealed class JobFinanceLedgerQueryHandlers :
    IRequestHandler<GetJobFinanceLedgersQuery, JobLedgerListResponse>,
    IRequestHandler<GetJobFinanceLedgerDetailQuery, JobLedgerDetailDto>
{
    private readonly IFinanceRepository _financeRepository;

    public JobFinanceLedgerQueryHandlers(IFinanceRepository financeRepository)
    {
        _financeRepository = financeRepository;
    }

    public async Task<JobLedgerListResponse> Handle(GetJobFinanceLedgersQuery request, CancellationToken cancellationToken)
    {
        var page = Math.Max(1, request.Page);
        var pageSize = Math.Clamp(request.PageSize, 1, 100);
        var serviceTypeCode = string.IsNullOrWhiteSpace(request.ServiceTypeCode)
            ? null
            : request.ServiceTypeCode.Trim().ToUpperInvariant();
        var search = string.IsNullOrWhiteSpace(request.Search) ? null : request.Search.Trim();

        var raw = await _financeRepository.GetJobFinanceLedgerDataAsync(null, serviceTypeCode, cancellationToken);
        var buckets = BuildBuckets(raw);

        var items = raw.Jobs
            .Select(job =>
            {
                buckets.TryGetValue(job.JobId, out var bucket);
                return ToItemDto(job, bucket);
            })
            .Where(item => HasAnyFinancialRecord(item, buckets.GetValueOrDefault(item.JobId)))
            .Where(item => search == null
                || item.JobTitle.Contains(search, StringComparison.OrdinalIgnoreCase)
                || item.CompanyName.Contains(search, StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(item => item.LastActivityAt ?? DateTime.MinValue)
            .ThenByDescending(item => item.NetPlatformBalance)
            .ToList();

        var summaries = items
            .GroupBy(item => item.CurrencyCode, StringComparer.OrdinalIgnoreCase)
            .Select(group => new JobLedgerSummaryDto(
                group.Key,
                group.Sum(x => x.CollectedAmount),
                group.Sum(x => x.AffiliatePaidAmount),
                group.Sum(x => x.ClientRefundedAmount),
                group.Sum(x => x.NetPlatformBalance),
                group.Sum(x => x.PendingCollectAmount),
                group.Sum(x => x.PendingAffiliatePayoutAmount),
                group.Sum(x => x.PendingClientRefundAmount),
                group.Count()))
            .OrderBy(s => string.Equals(s.CurrencyCode, "VND", StringComparison.OrdinalIgnoreCase) ? 0 : 1)
            .ThenBy(s => s.CurrencyCode, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var totalCount = items.Count;
        var paged = items.Skip((page - 1) * pageSize).Take(pageSize).ToList();
        return new JobLedgerListResponse(paged, totalCount, page, pageSize, summaries);
    }

    public async Task<JobLedgerDetailDto> Handle(GetJobFinanceLedgerDetailQuery request, CancellationToken cancellationToken)
    {
        var raw = await _financeRepository.GetJobFinanceLedgerDataAsync(request.JobId, null, cancellationToken);
        var job = raw.Jobs.FirstOrDefault(j => j.JobId == request.JobId)
            ?? throw new NotFoundException("Không tìm thấy tin tuyển dụng.");

        var buckets = BuildBuckets(raw);
        buckets.TryGetValue(job.JobId, out var bucket);
        var itemDto = ToItemDto(job, bucket);

        var transactions = new List<RawLedgerTransaction>();
        var pendingItems = new List<JobLedgerPendingItemDto>();
        var companyName = job.Company?.CompanyName ?? "Doanh nghiệp";
        var jobCurrency = NormalizeCurrency(job.CurrencyCode);

        if (bucket != null)
        {
            foreach (var fee in bucket.ServiceFees)
            {
                var currency = NormalizeCurrency(fee.CurrencyCode ?? jobCurrency);
                var isRefund = ServiceFeeKinds.OwedToClient.Contains(fee.Kind);
                var candidateName = fee.Placement?.Application?.Candidate?.FullName;
                var label = ServiceFeeLabel(fee.Kind, candidateName);

                if (fee.Status == ServiceFeeStates.Paid)
                {
                    var occurredAt = fee.PaidAt ?? fee.UpdatedAt;
                    var direction = isRefund ? "OUT_REFUND" : "IN";
                    var signed = isRefund ? -fee.Amount : fee.Amount;
                    transactions.Add(new RawLedgerTransaction(
                        fee.ServiceFeeId,
                        occurredAt,
                        direction,
                        fee.Kind,
                        label,
                        companyName,
                        "Client",
                        DetectChannel(fee.PaymentReference),
                        fee.PaymentReference,
                        fee.Amount,
                        signed,
                        currency,
                        fee.Status));
                }
                else if (fee.Status is ServiceFeeStates.Pending or ServiceFeeStates.Due or ServiceFeeStates.Overdue)
                {
                    pendingItems.Add(new JobLedgerPendingItemDto(
                        fee.ServiceFeeId,
                        isRefund ? "OUT_REFUND" : "IN",
                        fee.Kind,
                        label,
                        companyName,
                        fee.Amount,
                        currency,
                        fee.Status,
                        fee.DueDate));
                }
            }

            foreach (var pf in bucket.PostingFees.Where(x => x.Amount > 0))
            {
                var currency = NormalizeCurrency(pf.CurrencyCode ?? jobCurrency);
                var packageName = pf.Package?.Name ?? "Đăng tin trả phí";
                var label = $"Phí đăng tin ({packageName})";

                if (string.Equals(pf.Status, "PAID", StringComparison.OrdinalIgnoreCase))
                {
                    transactions.Add(new RawLedgerTransaction(
                        pf.PostingFeeId,
                        pf.PaidAt ?? pf.UpdatedAt,
                        "IN",
                        "POSTING_FEE",
                        label,
                        companyName,
                        "Client",
                        DetectChannel(pf.PaymentReference),
                        pf.PaymentReference,
                        pf.Amount,
                        pf.Amount,
                        currency,
                        pf.Status));
                }
                else if (string.Equals(pf.Status, "PENDING", StringComparison.OrdinalIgnoreCase))
                {
                    pendingItems.Add(new JobLedgerPendingItemDto(
                        pf.PostingFeeId,
                        "IN",
                        "POSTING_FEE",
                        label,
                        companyName,
                        pf.Amount,
                        currency,
                        pf.Status,
                        null));
                }
            }

            foreach (var payout in bucket.Payouts.Where(p => p.Status == PayoutStates.Completed))
            {
                var affName = ResolveAffiliateName(payout.Commission);
                var candidateName = ResolveCandidateName(payout.Commission);
                var label = string.IsNullOrWhiteSpace(candidateName)
                    ? "Chi hoa hồng Affiliate"
                    : $"Chi hoa hồng · {candidateName}";
                var currency = NormalizeCurrency(
                    payout.Commission?.Placement?.ServiceFee?.CurrencyCode ?? jobCurrency);
                var occurredAt = payout.PayoutDate ?? payout.UpdatedAt;

                transactions.Add(new RawLedgerTransaction(
                    payout.PayoutId,
                    occurredAt,
                    "OUT_AFFILIATE",
                    "PAYOUT",
                    label,
                    affName,
                    "Affiliate",
                    string.IsNullOrWhiteSpace(payout.Method) ? "Chuyển khoản" : payout.Method,
                    payout.TransactionReference,
                    payout.Amount,
                    -payout.Amount,
                    currency,
                    payout.Status));
            }

            foreach (var comm in bucket.Commissions.Where(c =>
                c.Status is CommissionStates.InWarranty or CommissionStates.Earned
                    or CommissionStates.Payable or CommissionStates.OnHold))
            {
                var affName = ResolveAffiliateName(comm);
                var candidateName = ResolveCandidateName(comm);
                var label = string.IsNullOrWhiteSpace(candidateName)
                    ? "Hoa hồng Affiliate"
                    : $"Hoa hồng · {candidateName}";
                var currency = NormalizeCurrency(
                    comm.Placement?.ServiceFee?.CurrencyCode ?? jobCurrency);

                pendingItems.Add(new JobLedgerPendingItemDto(
                    comm.CommissionId,
                    "OUT_AFFILIATE",
                    "COMMISSION",
                    label,
                    affName,
                    comm.Amount,
                    currency,
                    comm.Status,
                    null));
            }
        }

        decimal running = 0m;
        var orderedTransactions = transactions
            .OrderBy(t => t.OccurredAt)
            .ThenBy(t => t.Direction == "IN" ? 0 : 1)
            .ThenBy(t => t.EntryId)
            .Select(t =>
            {
                running += t.SignedAmount;
                return new JobLedgerTransactionDto(
                    t.EntryId,
                    t.OccurredAt,
                    t.Direction,
                    t.Category,
                    t.Label,
                    t.CounterpartyName,
                    t.CounterpartyRole,
                    t.Channel,
                    t.Reference,
                    t.Amount,
                    t.SignedAmount,
                    t.CurrencyCode,
                    running,
                    t.Status);
            })
            .ToList();

        return new JobLedgerDetailDto(itemDto, orderedTransactions, pendingItems);
    }

    private static Dictionary<Guid, JobBucket> BuildBuckets(JobFinanceLedgerRawData raw)
    {
        var map = new Dictionary<Guid, JobBucket>();
        JobBucket GetOrAdd(Guid jobId)
        {
            if (!map.TryGetValue(jobId, out var bucket))
            {
                bucket = new JobBucket();
                map[jobId] = bucket;
            }
            return bucket;
        }

        foreach (var fee in raw.ServiceFees)
        {
            var jobId = fee.JobId ?? fee.Placement?.Application?.JobId;
            if (jobId.HasValue) GetOrAdd(jobId.Value).ServiceFees.Add(fee);
        }

        foreach (var pf in raw.PostingFees)
        {
            GetOrAdd(pf.JobId).PostingFees.Add(pf);
        }

        foreach (var comm in raw.Commissions)
        {
            var jobId = comm.Placement?.Application?.JobId ?? comm.SourcingDelivery?.JobId;
            if (jobId.HasValue) GetOrAdd(jobId.Value).Commissions.Add(comm);
        }

        foreach (var payout in raw.Payouts)
        {
            var jobId = payout.Commission?.Placement?.Application?.JobId
                ?? payout.Commission?.SourcingDelivery?.JobId;
            if (jobId.HasValue) GetOrAdd(jobId.Value).Payouts.Add(payout);
        }

        return map;
    }

    private static JobLedgerItemDto ToItemDto(Job job, JobBucket? bucket)
    {
        decimal collected = 0m;
        decimal affiliatePaid = 0m;
        decimal clientRefunded = 0m;
        decimal pendingCollect = 0m;
        decimal pendingAffiliate = 0m;
        decimal pendingRefund = 0m;
        int txCount = 0;
        DateTime? lastActivity = null;
        string? detectedCurrency = null;

        void Touch(DateTime? dt)
        {
            if (dt.HasValue && (!lastActivity.HasValue || dt.Value > lastActivity.Value))
                lastActivity = dt.Value;
        }

        if (bucket != null)
        {
            foreach (var fee in bucket.ServiceFees)
            {
                detectedCurrency ??= fee.CurrencyCode;
                var isRefund = ServiceFeeKinds.OwedToClient.Contains(fee.Kind);
                if (fee.Status == ServiceFeeStates.Paid)
                {
                    txCount++;
                    Touch(fee.PaidAt ?? fee.UpdatedAt);
                    if (isRefund) clientRefunded += fee.Amount;
                    else collected += fee.Amount;
                }
                else if (fee.Status is ServiceFeeStates.Pending or ServiceFeeStates.Due or ServiceFeeStates.Overdue)
                {
                    Touch(fee.UpdatedAt);
                    if (isRefund) pendingRefund += fee.Amount;
                    else pendingCollect += fee.Amount;
                }
            }

            foreach (var pf in bucket.PostingFees.Where(x => x.Amount > 0))
            {
                detectedCurrency ??= pf.CurrencyCode;
                if (string.Equals(pf.Status, "PAID", StringComparison.OrdinalIgnoreCase))
                {
                    txCount++;
                    Touch(pf.PaidAt ?? pf.UpdatedAt);
                    collected += pf.Amount;
                }
                else if (string.Equals(pf.Status, "PENDING", StringComparison.OrdinalIgnoreCase))
                {
                    Touch(pf.UpdatedAt);
                    pendingCollect += pf.Amount;
                }
            }

            foreach (var payout in bucket.Payouts.Where(p => p.Status == PayoutStates.Completed))
            {
                txCount++;
                Touch(payout.PayoutDate ?? payout.UpdatedAt);
                affiliatePaid += payout.Amount;
            }

            foreach (var comm in bucket.Commissions.Where(c =>
                c.Status is CommissionStates.InWarranty or CommissionStates.Earned
                    or CommissionStates.Payable or CommissionStates.OnHold))
            {
                Touch(comm.UpdatedAt);
                pendingAffiliate += comm.Amount;
            }
        }

        var currency = NormalizeCurrency(detectedCurrency ?? job.CurrencyCode);
        var net = collected - affiliatePaid - clientRefunded;

        return new JobLedgerItemDto(
            job.JobId,
            job.Title,
            job.Company?.CompanyName ?? "Doanh nghiệp",
            job.ServiceType?.Code ?? job.ServiceTypeId.ToString(),
            job.Status,
            currency,
            collected,
            affiliatePaid,
            clientRefunded,
            net,
            pendingCollect,
            pendingAffiliate,
            pendingRefund,
            txCount,
            lastActivity);
    }

    private static bool HasAnyFinancialRecord(JobLedgerItemDto item, JobBucket? bucket) =>
        bucket != null && (
            bucket.ServiceFees.Count > 0
            || bucket.PostingFees.Any(p => p.Amount > 0)
            || bucket.Commissions.Count > 0
            || bucket.Payouts.Count > 0
            || item.TransactionCount > 0);

    private static string NormalizeCurrency(string? code) =>
        string.IsNullOrWhiteSpace(code) ? "VND" : code.Trim().ToUpperInvariant();

    private static string DetectChannel(string? reference) =>
        !string.IsNullOrWhiteSpace(reference) && reference.StartsWith("VNPAY-", StringComparison.OrdinalIgnoreCase)
            ? "VNPay"
            : "Chuyển khoản";

    private static string ResolveAffiliateName(Commission? commission) =>
        commission?.Attribution?.Affiliate?.DisplayName
        ?? commission?.Attribution?.Affiliate?.User?.DisplayName
        ?? commission?.Attribution?.Affiliate?.User?.Email
        ?? "Affiliate";

    private static string? ResolveCandidateName(Commission? commission) =>
        commission?.Placement?.Application?.Candidate?.FullName
        ?? commission?.SourcingDelivery?.Application?.Candidate?.FullName;

    private static string ServiceFeeLabel(string kind, string? candidateName)
    {
        var baseLabel = kind switch
        {
            ServiceFeeKinds.Placement => "Phí tuyển dụng (Tuyển qua Affiliate)",
            ServiceFeeKinds.Deposit => "Cọc CV Sourcing",
            ServiceFeeKinds.Settlement => "Quyết toán CV Sourcing",
            ServiceFeeKinds.Credit => "Hoàn cọc dư CV Sourcing",
            ServiceFeeKinds.ReplacementRefund => "Hoàn phí suất thay thế",
            _ => "Phí dịch vụ",
        };
        return string.IsNullOrWhiteSpace(candidateName) ? baseLabel : $"{baseLabel} · {candidateName}";
    }

    private sealed class JobBucket
    {
        public List<ServiceFee> ServiceFees { get; } = new();
        public List<JobPostingFee> PostingFees { get; } = new();
        public List<Commission> Commissions { get; } = new();
        public List<Payout> Payouts { get; } = new();
    }

    private sealed record RawLedgerTransaction(
        Guid EntryId,
        DateTime OccurredAt,
        string Direction,
        string Category,
        string Label,
        string CounterpartyName,
        string CounterpartyRole,
        string? Channel,
        string? Reference,
        decimal Amount,
        decimal SignedAmount,
        string CurrencyCode,
        string Status);
}
