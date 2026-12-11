using HRConnect.Application.Features.Recruitment.Common;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using HRConnect.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace HRConnect.Infrastructure.Repositories;

public class FinanceRepository : IFinanceRepository
{
    private const string ActiveAttribution = "ACTIVE";
    private const string ServiceTypeCvSourcing = "CV_SOURCING";
    private const string ClosedJob = "CLOSED";
    private const string SuspendedUser = "SUSPENDED";
    private const string ActiveUser = "ACTIVE";

    private readonly ApplicationDbContext _context;

    public FinanceRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public Task<CommissionRule?> GetActiveCommissionRuleAsync(Guid serviceTypeId, DateTime at, CancellationToken cancellationToken = default) =>
        _context.CommissionRules.AsNoTracking()
            .Where(rule => rule.ServiceTypeId == serviceTypeId && rule.IsActive
                && rule.MilestoneType == CommissionMilestoneCodes.WarrantyPassed
                && (rule.EffectiveFrom == null || rule.EffectiveFrom <= at)
                && (rule.EffectiveTo == null || rule.EffectiveTo > at))
            // The most recently effective rule wins when several overlap.
            .OrderByDescending(rule => rule.EffectiveFrom)
            .ThenByDescending(rule => rule.CreatedAt)
            .FirstOrDefaultAsync(cancellationToken);

    public Task<Attribution?> GetActiveAttributionAsync(Guid applicationId, CancellationToken cancellationToken = default) =>
        _context.Attributions.AsNoTracking()
            .FirstOrDefaultAsync(a => a.ApplicationId == applicationId && a.Status == ActiveAttribution, cancellationToken);

    public async Task AddWarrantyAsync(Warranty warranty, CancellationToken cancellationToken = default) =>
        await _context.Warranties.AddAsync(warranty, cancellationToken);

    public async Task AddServiceFeeAsync(ServiceFee serviceFee, CancellationToken cancellationToken = default) =>
        await _context.ServiceFees.AddAsync(serviceFee, cancellationToken);

    public async Task AddCommissionAsync(Commission commission, CancellationToken cancellationToken = default) =>
        await _context.Commissions.AddAsync(commission, cancellationToken);

    public async Task AddCommissionAdjustmentAsync(CommissionAdjustment adjustment, CancellationToken cancellationToken = default) =>
        await _context.CommissionAdjustments.AddAsync(adjustment, cancellationToken);

    public async Task AddPayoutAsync(Payout payout, CancellationToken cancellationToken = default) =>
        await _context.Payouts.AddAsync(payout, cancellationToken);

    public async Task AddReplacementSlotAsync(ReplacementSlot slot, CancellationToken cancellationToken = default) =>
        await _context.ReplacementSlots.AddAsync(slot, cancellationToken);

    public Task<ReplacementSlot?> GetEarliestOpenReplacementSlotForJobAsync(
        Guid jobId,
        DateTime now,
        CancellationToken cancellationToken = default) =>
        _context.ReplacementSlots.AsNoTracking()
            .Where(s => s.JobId == jobId &&
                        s.Status == ReplacementSlotStates.Open &&
                        s.OpenedAt != null &&
                        s.ExpiresAt != null &&
                        s.ExpiresAt > now)
            .OrderBy(s => s.OpenedAt)
            .ThenBy(s => s.CreatedAt)
            .ThenBy(s => s.ReplacementSlotId)
            .FirstOrDefaultAsync(cancellationToken);

    public Task<ReplacementSlot?> GetReplacementSlotByServiceFeeForUpdateAsync(Guid serviceFeeId, CancellationToken cancellationToken = default) =>
        _context.ReplacementSlots.Include(s => s.Job)
            .FirstOrDefaultAsync(s => s.ServiceFeeId == serviceFeeId, cancellationToken);

    public Task<ReplacementSlot?> GetReplacementSlotForUpdateAsync(Guid replacementSlotId, CancellationToken cancellationToken = default) =>
        _context.ReplacementSlots
            .Include(s => s.Job).ThenInclude(j => j.Company)
            .Include(s => s.ServiceFee)
            .FirstOrDefaultAsync(s => s.ReplacementSlotId == replacementSlotId, cancellationToken);

    public Task<bool> HasReplacementCandidateReachedClientAsync(Guid replacementSlotId, CancellationToken cancellationToken = default) =>
        _context.Applications.AsNoTracking()
            .Where(a => a.ReplacementSlotId == replacementSlotId)
            .Where(ClientVisibilityPolicy.IsVisibleToClientExpression)
            .AnyAsync(cancellationToken);

    public Task<ReplacementSlot?> GetReplacementSlotForConsentForUpdateAsync(
        Guid replacementSlotId,
        CancellationToken cancellationToken = default)
        => GetReplacementSlotWithLockAsync(replacementSlotId, cancellationToken);

    public Task<ReplacementSlot?> GetReplacementSlotForPlacementForUpdateAsync(
        Guid replacementSlotId,
        CancellationToken cancellationToken = default)
        => GetReplacementSlotWithLockAsync(replacementSlotId, cancellationToken);

    private Task<ReplacementSlot?> GetReplacementSlotWithLockAsync(
        Guid replacementSlotId,
        CancellationToken cancellationToken)
    {
        if (IsNpgsql())
        {
            return _context.ReplacementSlots
                .FromSqlInterpolated($"SELECT * FROM public.replacement_slot WHERE replacement_slot_id = {replacementSlotId} FOR UPDATE")
                .AsTracking()
                .SingleOrDefaultAsync(cancellationToken);
        }

        // Unit tests use EF InMemory, which does not support relational row locks.
        return _context.ReplacementSlots
            .FirstOrDefaultAsync(s => s.ReplacementSlotId == replacementSlotId, cancellationToken);
    }

    private bool IsNpgsql() =>
        string.Equals(_context.Database.ProviderName, "Npgsql.EntityFrameworkCore.PostgreSQL", StringComparison.Ordinal);

    public async Task<IReadOnlyList<Guid>> GetPaidWaitingReplacementSlotIdsAsync(int take, CancellationToken cancellationToken = default) =>
        await _context.ReplacementSlots.AsNoTracking()
            .Where(s => s.Status == ReplacementSlotStates.WaitingPayment && s.ServiceFee.Status == ServiceFeeStates.Paid)
            .OrderBy(s => s.CreatedAt)
            .Take(take)
            .Select(s => s.ReplacementSlotId)
            .ToListAsync(cancellationToken);

    public async Task LockAndRefreshServiceFeeAsync(ServiceFee fee, CancellationToken cancellationToken = default)
    {
        if (IsNpgsql())
        {
            await _context.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT 1 FROM public.service_fee WHERE service_fee_id = {fee.ServiceFeeId} FOR UPDATE", cancellationToken);
        }

        // EF keeps the values it loaded earlier; read what is committed now (after the lock).
        await _context.Entry(fee).ReloadAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<Guid>> GetExpiredReplacementSlotIdsAsync(DateTime now, int take, CancellationToken cancellationToken = default) =>
        await _context.ReplacementSlots.AsNoTracking()
            .Where(s => s.Status == ReplacementSlotStates.Open && s.ExpiresAt != null && s.ExpiresAt <= now)
            .OrderBy(s => s.ExpiresAt)
            .Take(take)
            .Select(s => s.ReplacementSlotId)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<ReplacementSlot>> GetReplacementSlotsByJobAsync(Guid jobId, CancellationToken cancellationToken = default) =>
        await _context.ReplacementSlots.AsNoTracking()
            .Include(s => s.OriginalPlacement).ThenInclude(p => p.Application).ThenInclude(a => a.Candidate)
            .Include(s => s.FilledByPlacement!).ThenInclude(p => p.Application).ThenInclude(a => a.Candidate)
            .Include(s => s.Job).ThenInclude(j => j.Company)
            .Include(s => s.ServiceFee)
            .Where(s => s.JobId == jobId)
            .OrderByDescending(s => s.CreatedAt)
            .ToListAsync(cancellationToken);

    public async Task<(IReadOnlyList<ReplacementSlot> Items, int TotalCount)> GetReplacementSlotsAsync(
        Guid? companyId, Guid? jobId, string? status, int page, int pageSize, CancellationToken cancellationToken = default)
    {
        var query = _context.ReplacementSlots.AsNoTracking();
        if (companyId.HasValue)
        {
            query = query.Where(s => s.Job.CompanyId == companyId.Value);
        }

        if (jobId.HasValue)
        {
            query = query.Where(s => s.JobId == jobId.Value);
        }

        if (status != null)
        {
            query = query.Where(s => s.Status == status);
        }

        var total = await query.CountAsync(cancellationToken);
        var items = await query
            .Include(s => s.OriginalPlacement).ThenInclude(p => p.Application).ThenInclude(a => a.Candidate)
            .Include(s => s.FilledByPlacement!).ThenInclude(p => p.Application).ThenInclude(a => a.Candidate)
            .Include(s => s.Job).ThenInclude(j => j.Company)
            .Include(s => s.ServiceFee)
            .OrderBy(s => s.Status == ReplacementSlotStates.Open ? 0
                : s.Status == ReplacementSlotStates.WaitingPayment ? 1
                : s.Status == ReplacementSlotStates.Filled ? 2
                : s.Status == ReplacementSlotStates.Expired ? 3
                : 4)
            .ThenByDescending(s => s.CreatedAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .AsSplitQuery()
            .ToListAsync(cancellationToken);
        return (items, total);
    }

    public async Task<HRConnect.Application.Features.Finance.Queries.ClientDashboardSnapshot> GetClientDashboardSnapshotAsync(
        Guid companyId, DateOnly today, DateOnly warrantyUntil, CancellationToken cancellationToken = default)
    {
        string[] unpaid = [ServiceFeeStates.Pending, ServiceFeeStates.Due, ServiceFeeStates.Overdue];
        string[] owedByClient = [ServiceFeeKinds.Placement, ServiceFeeKinds.Deposit, ServiceFeeKinds.Settlement];
        string[] owedToClient = [ServiceFeeKinds.Credit, ServiceFeeKinds.ReplacementRefund];

        var fees = await _context.ServiceFees.AsNoTracking()
            .Where(f => f.CompanyId == companyId && unpaid.Contains(f.Status))
            .Select(f => new { f.Kind, f.Amount, f.Status, f.DueDate, f.CurrencyCode })
            .ToListAsync(cancellationToken);

        var reviewDueAts = await _context.SourcingDeliveries.AsNoTracking()
            .Where(d => d.Job.CompanyId == companyId && d.Status == SourcingDeliveryStates.Delivered)
            .Select(d => d.ReviewDueAt)
            .ToListAsync(cancellationToken);

        var warrantiesEndingSoon = await _context.Warranties.AsNoTracking()
            .CountAsync(w => w.Placement.Application.Job.CompanyId == companyId
                             && w.Status == WarrantyStates.Active
                             && w.EndDate != null && w.EndDate >= today && w.EndDate <= warrantyUntil, cancellationToken);

        var openSlots = await _context.ReplacementSlots.AsNoTracking()
            .CountAsync(s => s.Job.CompanyId == companyId
                             && (s.Status == ReplacementSlotStates.Open || s.Status == ReplacementSlotStates.WaitingPayment), cancellationToken);

        return new HRConnect.Application.Features.Finance.Queries.ClientDashboardSnapshot(
            fees.Where(f => owedByClient.Contains(f.Kind)).Select(f => new HRConnect.Application.Features.Finance.Queries.ClientDashboardFee(f.Amount, f.Status, f.DueDate, f.CurrencyCode)).ToList(),
            fees.Where(f => owedToClient.Contains(f.Kind)).Select(f => new HRConnect.Application.Features.Finance.Queries.ClientDashboardFee(f.Amount, f.Status, f.DueDate, f.CurrencyCode)).ToList(),
            reviewDueAts,
            warrantiesEndingSoon,
            openSlots);
    }

    public Task<Guid?> GetJobCompanyIdAsync(Guid jobId, CancellationToken cancellationToken = default) =>
        _context.Jobs.AsNoTracking().Where(j => j.JobId == jobId).Select(j => (Guid?)j.CompanyId).FirstOrDefaultAsync(cancellationToken);

    public Task<Placement?> GetPlacementForFinanceAsync(Guid placementId, CancellationToken cancellationToken = default) =>
        _context.Placements
            .Include(p => p.Application).ThenInclude(a => a.Job)
            .Include(p => p.Application).ThenInclude(a => a.Candidate)
            .Include(p => p.Offer)
            .Include(p => p.Warranty)
            .Include(p => p.ServiceFee)
            .Include(p => p.Commissions)
            .FirstOrDefaultAsync(p => p.PlacementId == placementId, cancellationToken);

    public async Task<IReadOnlyList<ReplacementSlot>> GetExpiredReplacementSlotsForJobsAsync(
        IReadOnlyCollection<Guid> jobIds, CancellationToken cancellationToken = default)
    {
        if (jobIds.Count == 0)
        {
            return Array.Empty<ReplacementSlot>();
        }

        return await _context.ReplacementSlots.AsNoTracking()
            .Include(slot => slot.ServiceFee)
            .Include(slot => slot.OriginalPlacement).ThenInclude(placement => placement.Application).ThenInclude(application => application.Candidate)
            .Where(slot => jobIds.Contains(slot.JobId) && slot.Status == ReplacementSlotStates.Expired)
            .ToListAsync(cancellationToken);
    }

    public async Task<Guid?> GetAffiliateUserIdAsync(Guid attributionId, CancellationToken cancellationToken = default) =>
        await _context.Attributions.AsNoTracking()
            .Where(a => a.AttributionId == attributionId)
            .Select(a => (Guid?)a.Affiliate.UserId)
            .FirstOrDefaultAsync(cancellationToken);

    public async Task<bool> IsAffiliateSuspendedAsync(Guid attributionId, CancellationToken cancellationToken = default) =>
        await _context.Attributions.AsNoTracking()
            .Where(a => a.AttributionId == attributionId)
            .AnyAsync(a => a.Affiliate != null &&
                           (a.Affiliate.Status == SuspendedUser ||
                            (a.Affiliate.User != null && a.Affiliate.User.Status == SuspendedUser)),
                cancellationToken);

    public async Task<IReadOnlyList<ReplacementSlot>> GetReplacementSlotsByOriginalPlacementIdsAsync(
        IReadOnlyCollection<Guid> originalPlacementIds,
        CancellationToken cancellationToken = default)
    {
        if (originalPlacementIds.Count == 0)
        {
            return Array.Empty<ReplacementSlot>();
        }

        return await _context.ReplacementSlots.AsNoTracking()
            .Where(slot => originalPlacementIds.Contains(slot.OriginalPlacementId))
            .OrderByDescending(slot => slot.CreatedAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<Guid>> GetAffiliateUserIdsByPlacementAsync(
        Guid placementId,
        CancellationToken cancellationToken = default) =>
        await _context.Commissions.AsNoTracking()
            .Where(c => c.PlacementId == placementId)
            .Select(c => c.Attribution.Affiliate.UserId)
            .Distinct()
            .ToListAsync(cancellationToken);

    public Task<ServiceFee?> GetServiceFeeForUpdateAsync(Guid serviceFeeId, CancellationToken cancellationToken = default) =>
        BuildServiceFeeForUpdateQuery(serviceFeeId).FirstOrDefaultAsync(cancellationToken);

    internal IQueryable<ServiceFee> BuildServiceFeeForUpdateQuery(Guid serviceFeeId)
    {
        var query = IsNpgsql()
            ? _context.ServiceFees
                .FromSqlInterpolated($"SELECT * FROM public.service_fee WHERE service_fee_id = {serviceFeeId} FOR UPDATE")
                .AsTracking()
            : _context.ServiceFees.Where(fee => fee.ServiceFeeId == serviceFeeId);

        return query
            .Include(fee => fee.Company)
            .Include(fee => fee.Placement!).ThenInclude(placement => placement.Reconciliation);
    }

    public Task<Commission?> GetCommissionForUpdateAsync(Guid commissionId, CancellationToken cancellationToken = default) =>
        BuildCommissionForUpdateQuery(commissionId).FirstOrDefaultAsync(cancellationToken);

    internal IQueryable<Commission> BuildCommissionForUpdateQuery(Guid commissionId)
    {
        var query = IsNpgsql()
            ? _context.Commissions
                .FromSqlInterpolated($"SELECT * FROM public.commission WHERE commission_id = {commissionId} FOR UPDATE")
                .AsTracking()
            : _context.Commissions.Where(c => c.CommissionId == commissionId);

        return query
            .Include(c => c.Placement!).ThenInclude(p => p.ServiceFee)
            .Include(c => c.Placement!).ThenInclude(p => p.ReplacementSlot!).ThenInclude(s => s.ServiceFee)
            .Include(c => c.SourcingDelivery!).ThenInclude(d => d.Job)
            .Include(c => c.Payouts);
    }

    public Task<Job?> GetJobForFinanceAsync(Guid jobId, CancellationToken cancellationToken = default) =>
        _context.Jobs
            .Include(j => j.ServiceType)
            .FirstOrDefaultAsync(j => j.JobId == jobId, cancellationToken);

    public async Task<IReadOnlyList<ServiceFee>> GetJobServiceFeesForUpdateAsync(Guid jobId, CancellationToken cancellationToken = default) =>
        await _context.ServiceFees
            .Where(fee => fee.JobId == jobId)
            .OrderBy(fee => fee.CreatedAt)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<ServiceFee>> GetJobServiceFeesAsync(IReadOnlyCollection<Guid> jobIds, CancellationToken cancellationToken = default) =>
        jobIds.Count == 0
            ? Array.Empty<ServiceFee>()
            : await _context.ServiceFees.AsNoTracking()
                .Where(fee => fee.JobId.HasValue && jobIds.Contains(fee.JobId.Value))
                .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<Guid>> GetSourcingJobIdsAwaitingDepositAsync(int take, CancellationToken cancellationToken = default) =>
        await _context.Jobs.AsNoTracking()
            .Where(j => j.ServiceType.Code == ServiceTypeCvSourcing
                        && j.AgreedAt != null
                        && j.DepositPercent > 0
                        && !_context.ServiceFees.Any(fee => fee.JobId == j.JobId && fee.Kind == ServiceFeeKinds.Deposit))
            .OrderBy(j => j.AgreedAt)
            .Take(take)
            .Select(j => j.JobId)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<Guid>> GetClosedSourcingJobIdsAwaitingSettlementAsync(int take, CancellationToken cancellationToken = default) =>
        await _context.Jobs.AsNoTracking()
            .Where(j => j.ServiceType.Code == ServiceTypeCvSourcing
                        && j.Status == ClosedJob
                        && j.AgreedAt != null
                        && (_context.ServiceFees.Any(fee => fee.JobId == j.JobId && fee.Kind == ServiceFeeKinds.Deposit)
                            || _context.SourcingDeliveries.Any(d => d.JobId == j.JobId
                                && (d.Status == SourcingDeliveryStates.Accepted || d.Status == SourcingDeliveryStates.AutoAccepted)))
                        // CVs still waiting for the Client or for Internal HR (OTHER rejection not yet reviewed) hold the
                        // settlement back; skip those jobs here so they do not fill the batch. The worker re-checks the same gate.
                        && !_context.SourcingDeliveries.Any(d => d.JobId == j.JobId
                            && (d.Status == SourcingDeliveryStates.Delivered
                                || (d.Status == SourcingDeliveryStates.Rejected
                                    && d.RejectReasonCode == SourcingRejectReasons.Other
                                    && !_context.AuditLogs.Any(log => log.EntityType == "SOURCING_DELIVERY"
                                        && log.Action == "SOURCING_REJECTION_REVIEWED"
                                        && log.EntityId == d.DeliveryId))))
                        && !_context.ServiceFees.Any(fee => fee.JobId == j.JobId
                            && (fee.Kind == ServiceFeeKinds.Settlement || fee.Kind == ServiceFeeKinds.Credit)))
            .OrderBy(j => j.UpdatedAt)
            .Take(take)
            .Select(j => j.JobId)
            .ToListAsync(cancellationToken);

    public Task<bool> HasSourcingCommissionAsync(Guid deliveryId, CancellationToken cancellationToken = default) =>
        _context.Commissions.AnyAsync(c => c.SourcingDeliveryId == deliveryId, cancellationToken);

    public async Task<bool> HasActiveDisputeAsync(
        Guid commissionId,
        Guid attributionId,
        CancellationToken cancellationToken = default)
    {
        if (await _context.Disputes.AnyAsync(d =>
                DisputeStates.Active.Contains(d.Status) &&
                (d.CommissionId == commissionId || d.AttributionId == attributionId), cancellationToken))
        {
            return true;
        }

        return await _context.CandidateDuplicateCases.AnyAsync(duplicateCase =>
            (duplicateCase.Status == "OPEN" ||
             duplicateCase.Status == "AWAITING_CANDIDATE" ||
             duplicateCase.Status == "UNDER_REVIEW" ||
             duplicateCase.Status == "BLOCKED_FINANCE") &&
            _context.Attributions.Any(attribution =>
                attribution.AttributionId == attributionId &&
                (attribution.Application.CandidateId == duplicateCase.CandidateAId ||
                 attribution.Application.CandidateId == duplicateCase.CandidateBId) &&
                (duplicateCase.JobId == null || duplicateCase.JobId == attribution.Application.JobId)),
            cancellationToken);
    }

    public async Task<IReadOnlyList<Commission>> GetCommissionsOfSuspendedAffiliatesAsync(int take, CancellationToken cancellationToken = default) =>
        await _context.Commissions
            .Where(c => (c.Status == CommissionStates.Pending || c.Status == CommissionStates.InWarranty)
                        && c.Attribution.Affiliate.User.Status == SuspendedUser)
            .OrderBy(c => c.CreatedAt)
            .Take(take)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<Commission>> GetHeldCommissionsOfReactivatedAffiliatesAsync(int take, CancellationToken cancellationToken = default) =>
        await _context.Commissions
            .Include(c => c.Placement!).ThenInclude(p => p.Warranty)
            .Where(c => c.Status == CommissionStates.OnHold
                        && c.Attribution.Affiliate.User.Status == ActiveUser
                        && c.Placement != null
                        && c.Placement.Warranty != null
                        && (c.Placement.Warranty.Status == WarrantyStates.Active || c.Placement.Warranty.Status == WarrantyStates.Passed))
            .OrderBy(c => c.UpdatedAt)
            .Take(take)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<Guid>> GetPlacementIdsWithWarrantyEndingAsync(DateOnly onOrBefore, int take, CancellationToken cancellationToken = default) =>
        await _context.Warranties.AsNoTracking()
            .Where(w => w.Status == WarrantyStates.Active && w.EndDate != null && w.EndDate <= onOrBefore)
            .OrderBy(w => w.EndDate)
            .Take(take)
            .Select(w => w.PlacementId)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<Guid>> GetServiceFeeIdsDueSoonAsync(DateOnly today, DateOnly dueOnOrBefore, int take, CancellationToken cancellationToken = default) =>
        await _context.ServiceFees.AsNoTracking()
            .Where(fee => fee.Status == ServiceFeeStates.Pending && fee.DueDate >= today && fee.DueDate <= dueOnOrBefore
                && !ServiceFeeKinds.OwedToClient.Contains(fee.Kind))
            .OrderBy(fee => fee.DueDate)
            .Take(take)
            .Select(fee => fee.ServiceFeeId)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<Guid>> GetActiveCompanyUserIdsAsync(Guid companyId, CancellationToken cancellationToken = default) =>
        await _context.CompanyUsers.AsNoTracking()
            .Where(cu => cu.CompanyId == companyId && cu.Status == "ACTIVE")
            .Select(cu => cu.UserId)
            .Distinct()
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<Guid>> GetOverdueServiceFeeIdsAsync(DateOnly dueBefore, int take, CancellationToken cancellationToken = default) =>
        await _context.ServiceFees.AsNoTracking()
            .Where(fee => (fee.Status == ServiceFeeStates.Pending || fee.Status == ServiceFeeStates.Due) && fee.DueDate < dueBefore
                && !ServiceFeeKinds.OwedToClient.Contains(fee.Kind))
            .OrderBy(fee => fee.DueDate)
            .Take(take)
            .Select(fee => fee.ServiceFeeId)
            .ToListAsync(cancellationToken);

    public async Task<(IReadOnlyList<ServiceFee> Items, int TotalCount)> GetServiceFeesAsync(
        Guid? companyId, string? status, int page, int pageSize, CancellationToken cancellationToken = default,
        Guid? jobId = null, string? kind = null)
    {
        var query = _context.ServiceFees.AsNoTracking();
        if (companyId.HasValue)
        {
            query = query.Where(fee => fee.CompanyId == companyId.Value);
        }

        if (status != null)
        {
            query = query.Where(fee => fee.Status == status);
        }

        if (jobId.HasValue)
        {
            query = query.Where(fee => fee.JobId == jobId.Value
                || (fee.Placement != null && fee.Placement.Application.JobId == jobId.Value));
        }

        if (kind != null)
        {
            query = query.Where(fee => fee.Kind == kind);
        }

        var total = await query.CountAsync(cancellationToken);
        var items = await query
            .Include(fee => fee.Company)
            .Include(fee => fee.Job!).ThenInclude(j => j.ServiceType)
            .Include(fee => fee.Placement!).ThenInclude(p => p.Application).ThenInclude(a => a.Job).ThenInclude(j => j.ServiceType)
            .Include(fee => fee.Placement!).ThenInclude(p => p.Application).ThenInclude(a => a.Candidate)
            .Include(fee => fee.Placement!).ThenInclude(p => p.Reconciliation)
            // Newest activity first: a fee paid today sorts above one raised last week.
            .OrderByDescending(fee => fee.PaidAt ?? fee.CreatedAt)
            .ThenByDescending(fee => fee.CreatedAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .AsSplitQuery()
            .ToListAsync(cancellationToken);
        return (items, total);
    }

    public async Task<IReadOnlyList<HRConnect.Application.Features.Finance.Queries.ServiceFeeSummaryBucket>> GetServiceFeeSummaryBucketsAsync(
        Guid? companyId, Guid? jobId = null, CancellationToken cancellationToken = default)
    {
        var query = _context.ServiceFees.AsNoTracking();
        if (companyId.HasValue)
        {
            query = query.Where(fee => fee.CompanyId == companyId.Value);
        }

        if (jobId.HasValue)
        {
            query = query.Where(fee => fee.JobId == jobId.Value
                || (fee.Placement != null && fee.Placement.Application.JobId == jobId.Value));
        }

        var rows = await query
            .GroupBy(fee => new { fee.Kind, fee.Status, fee.CurrencyCode })
            .Select(g => new
            {
                g.Key.Kind,
                g.Key.Status,
                g.Key.CurrencyCode,
                Count = g.Count(),
                Amount = g.Sum(fee => fee.Amount),
            })
            .ToListAsync(cancellationToken);

        return rows
            .Select(r => new HRConnect.Application.Features.Finance.Queries.ServiceFeeSummaryBucket(
                r.Kind,
                r.Status,
                r.CurrencyCode,
                r.Count,
                r.Amount))
            .ToList();
    }

    public async Task<(IReadOnlyList<Commission> Items, int TotalCount)> GetCommissionsAsync(
        Guid? affiliateUserId, string? status, int page, int pageSize, CancellationToken cancellationToken = default)
    {
        var query = _context.Commissions.AsNoTracking();
        if (affiliateUserId.HasValue)
        {
            query = query.Where(c => c.Attribution.Affiliate.UserId == affiliateUserId.Value);
        }

        if (status != null)
        {
            query = query.Where(c => c.Status == status);
        }

        var total = await query.CountAsync(cancellationToken);
        var items = await query
            .Include(c => c.Attribution).ThenInclude(a => a.Affiliate).ThenInclude(a => a.User)
            .Include(c => c.Placement!).ThenInclude(p => p.Application).ThenInclude(a => a.Job)
            .Include(c => c.Placement!).ThenInclude(p => p.Application).ThenInclude(a => a.Candidate)
            .Include(c => c.Placement!).ThenInclude(p => p.Warranty)
            .Include(c => c.Placement!).ThenInclude(p => p.ServiceFee)
            .Include(c => c.Placement!).ThenInclude(p => p.ReplacementSlot!).ThenInclude(s => s.ServiceFee)
            .Include(c => c.SourcingDelivery!).ThenInclude(d => d.Job)
            .Include(c => c.SourcingDelivery!).ThenInclude(d => d.Application).ThenInclude(a => a.Candidate)
            .OrderByDescending(c => c.CreatedAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(cancellationToken);
        return (items, total);
    }

    public async Task<(IReadOnlyList<Warranty> Items, int TotalCount)> GetWarrantiesAsync(
        Guid? companyId, string? status, int page, int pageSize, CancellationToken cancellationToken = default)
    {
        var query = _context.Warranties.AsNoTracking();
        if (companyId.HasValue)
        {
            query = query.Where(w => w.Placement.Application.Job.CompanyId == companyId.Value);
        }

        if (status != null)
        {
            query = query.Where(w => w.Status == status);
        }

        var total = await query.CountAsync(cancellationToken);
        var items = await query
            .Include(w => w.Placement).ThenInclude(p => p.Application).ThenInclude(a => a.Job).ThenInclude(j => j.Company)
            .Include(w => w.Placement).ThenInclude(p => p.Application).ThenInclude(a => a.Candidate)
            .Include(w => w.Placement).ThenInclude(p => p.ServiceFee)
            .Include(w => w.Placement).ThenInclude(p => p.ReplacementSlot!).ThenInclude(s => s.ServiceFee)
            .Include(w => w.Placement).ThenInclude(p => p.Commissions)
            // Claims waiting for verification first, then the nearest end dates.
            .OrderBy(w => w.Status == "CLAIMED" ? 0 : 1)
            .ThenBy(w => w.EndDate)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .AsSplitQuery()
            .ToListAsync(cancellationToken);
        return (items, total);
    }

    public async Task<IReadOnlyList<AuditLog>> GetWarrantyClaimAuditLogsAsync(
        IReadOnlyCollection<Guid> warrantyIds, CancellationToken cancellationToken = default)
    {
        if (warrantyIds.Count == 0)
        {
            return Array.Empty<AuditLog>();
        }

        return await _context.AuditLogs.AsNoTracking()
            .Where(log => log.EntityType == "WARRANTY"
                && log.EntityId.HasValue
                && warrantyIds.Contains(log.EntityId.Value)
                && (log.Action == AuditActions.WarrantyClaimReported || log.Action == AuditActions.WarrantyClaimResolved))
            .OrderByDescending(log => log.CreatedAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<(IReadOnlyList<Payout> Items, int TotalCount)> GetPayoutsAsync(
        Guid? affiliateUserId, int page, int pageSize, CancellationToken cancellationToken = default)
    {
        var query = _context.Payouts.AsNoTracking();
        if (affiliateUserId.HasValue)
        {
            query = query.Where(p => p.Commission.Attribution.Affiliate.UserId == affiliateUserId.Value);
        }

        var total = await query.CountAsync(cancellationToken);
        var items = await query
            .Include(p => p.Commission).ThenInclude(c => c.Attribution).ThenInclude(a => a.Affiliate).ThenInclude(a => a!.User)
            .Include(p => p.Commission).ThenInclude(c => c.Placement!).ThenInclude(pl => pl.Application).ThenInclude(a => a.Candidate)
            .Include(p => p.Commission).ThenInclude(c => c.Placement!).ThenInclude(pl => pl.Application).ThenInclude(a => a.Job)
            .Include(p => p.Commission).ThenInclude(c => c.SourcingDelivery!).ThenInclude(d => d.Job)
            .Include(p => p.Commission).ThenInclude(c => c.SourcingDelivery!).ThenInclude(d => d.Application).ThenInclude(a => a.Candidate)
            .AsSplitQuery()
            // Newest transfer first, by the date the money actually left.
            .OrderByDescending(p => p.PayoutDate ?? p.CreatedAt)
            .ThenByDescending(p => p.CreatedAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(cancellationToken);
        return (items, total);
    }

    public async Task<HRConnect.Application.Features.Finance.Queries.JobFinanceLedgerRawData> GetJobFinanceLedgerDataAsync(
        Guid? jobId = null, string? serviceTypeCode = null, CancellationToken cancellationToken = default)
    {
        var jobsQuery = _context.Jobs.AsNoTracking()
            .Include(j => j.Company)
            .Include(j => j.ServiceType)
            .AsQueryable();

        if (jobId.HasValue)
        {
            jobsQuery = jobsQuery.Where(j => j.JobId == jobId.Value);
        }

        if (!string.IsNullOrWhiteSpace(serviceTypeCode))
        {
            var code = serviceTypeCode.Trim().ToUpperInvariant();
            jobsQuery = jobsQuery.Where(j => j.ServiceType.Code == code);
        }

        var jobs = await jobsQuery.ToListAsync(cancellationToken);
        if (jobs.Count == 0)
        {
            return new HRConnect.Application.Features.Finance.Queries.JobFinanceLedgerRawData(
                Array.Empty<Job>(), Array.Empty<ServiceFee>(), Array.Empty<JobPostingFee>(),
                Array.Empty<Commission>(), Array.Empty<Payout>());
        }

        var allowedJobIds = jobs.Select(j => j.JobId).ToHashSet();

        var serviceFeesQuery = _context.ServiceFees.AsNoTracking()
            .Include(f => f.Company)
            .Include(f => f.Placement!).ThenInclude(p => p.Application).ThenInclude(a => a.Candidate)
            .AsQueryable();

        var postingFeesQuery = _context.JobPostingFees.AsNoTracking()
            .Include(pf => pf.Company)
            .Include(pf => pf.Package)
            .AsQueryable();

        var commissionsQuery = _context.Commissions.AsNoTracking()
            .Include(c => c.Attribution).ThenInclude(a => a.Affiliate).ThenInclude(a => a.User)
            .Include(c => c.Placement!).ThenInclude(p => p.Application).ThenInclude(a => a.Candidate)
            .Include(c => c.Placement!).ThenInclude(p => p.ServiceFee)
            .Include(c => c.SourcingDelivery!).ThenInclude(d => d.Application).ThenInclude(a => a.Candidate)
            .AsQueryable();

        var payoutsQuery = _context.Payouts.AsNoTracking()
            .Include(p => p.Commission).ThenInclude(c => c.Attribution).ThenInclude(a => a.Affiliate).ThenInclude(a => a.User)
            .Include(p => p.Commission).ThenInclude(c => c.Placement!).ThenInclude(pl => pl.Application).ThenInclude(a => a.Candidate)
            .Include(p => p.Commission).ThenInclude(c => c.Placement!).ThenInclude(pl => pl.ServiceFee)
            .Include(p => p.Commission).ThenInclude(c => c.SourcingDelivery!).ThenInclude(d => d.Application).ThenInclude(a => a.Candidate)
            .AsSplitQuery()
            .AsQueryable();

        if (jobId.HasValue)
        {
            var targetId = jobId.Value;
            serviceFeesQuery = serviceFeesQuery.Where(f =>
                f.JobId == targetId || (f.Placement != null && f.Placement.Application.JobId == targetId));
            postingFeesQuery = postingFeesQuery.Where(pf => pf.JobId == targetId);
            commissionsQuery = commissionsQuery.Where(c =>
                (c.Placement != null && c.Placement.Application.JobId == targetId)
                || (c.SourcingDelivery != null && c.SourcingDelivery.JobId == targetId));
            payoutsQuery = payoutsQuery.Where(p =>
                (p.Commission.Placement != null && p.Commission.Placement.Application.JobId == targetId)
                || (p.Commission.SourcingDelivery != null && p.Commission.SourcingDelivery.JobId == targetId));
        }
        else if (!string.IsNullOrWhiteSpace(serviceTypeCode))
        {
            serviceFeesQuery = serviceFeesQuery.Where(f =>
                (f.JobId.HasValue && allowedJobIds.Contains(f.JobId.Value))
                || (f.Placement != null && allowedJobIds.Contains(f.Placement.Application.JobId)));
            postingFeesQuery = postingFeesQuery.Where(pf => allowedJobIds.Contains(pf.JobId));
            commissionsQuery = commissionsQuery.Where(c =>
                (c.Placement != null && allowedJobIds.Contains(c.Placement.Application.JobId))
                || (c.SourcingDelivery != null && allowedJobIds.Contains(c.SourcingDelivery.JobId)));
            payoutsQuery = payoutsQuery.Where(p =>
                (p.Commission.Placement != null && allowedJobIds.Contains(p.Commission.Placement.Application.JobId))
                || (p.Commission.SourcingDelivery != null && allowedJobIds.Contains(p.Commission.SourcingDelivery.JobId)));
        }

        var serviceFees = await serviceFeesQuery.ToListAsync(cancellationToken);
        var postingFees = await postingFeesQuery.ToListAsync(cancellationToken);
        var commissions = await commissionsQuery.ToListAsync(cancellationToken);
        var payouts = await payoutsQuery.ToListAsync(cancellationToken);

        return new HRConnect.Application.Features.Finance.Queries.JobFinanceLedgerRawData(
            jobs, serviceFees, postingFees, commissions, payouts);
    }

    public async Task<string?> GetLatestAffiliateRatingLabelAsync(Guid affiliateId, CancellationToken cancellationToken = default)
    {
        var today = HRConnect.Application.Common.VietnamTime.Today();
        var (currStart, currEnd, prevStart, prevEnd) =
            HRConnect.Application.Features.Finance.Common.AffiliateCommissionBonusService.GetCurrentAndPreviousMonthBounds(today);

        var recentMonthlySnapshots = await _context.AffiliatePerformances.AsNoTracking()
            .Where(p => p.AffiliateId == affiliateId
                        && ((p.PeriodStart == currStart && p.PeriodEnd == currEnd)
                            || (p.PeriodStart == prevStart && p.PeriodEnd == prevEnd)))
            .ToListAsync(cancellationToken);

        return HRConnect.Application.Features.Finance.Common.AffiliateCommissionBonusService
            .SelectEffectiveMonthlyRatingLabel(recentMonthlySnapshots, today);
    }

    public async Task<(decimal? MatchScore, string? MatchTier)?> GetLatestCompletedAiMatchAsync(
        Guid applicationId, CancellationToken cancellationToken = default)
    {
        var row = await _context.AiMatchResults.AsNoTracking()
            .Where(m => m.ApplicationId == applicationId && m.Status == "COMPLETED")
            .OrderByDescending(m => m.CompletedAt ?? m.RequestedAt)
            .ThenByDescending(m => m.AttemptNo)
            .Select(m => new { m.MatchScore, m.MatchTier })
            .FirstOrDefaultAsync(cancellationToken);

        return row == null ? null : (row.MatchScore, row.MatchTier);
    }
}
