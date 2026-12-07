using System;
using System.Threading;
using System.Threading.Tasks;
using HRConnect.Domain.Entities;

namespace HRConnect.Application.Features.Reports.Common;

public interface IAffiliatePerformanceCalculationService
{
    Task<AffiliatePerformance> CalculateAndUpsertAsync(
        Guid affiliateId,
        DateOnly periodStart,
        DateOnly periodEnd,
        CancellationToken cancellationToken = default);

    Task<int> RecalculateAllActiveAffiliatesAsync(
        DateOnly periodStart,
        DateOnly periodEnd,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Safely recalculates current MONTH, QUARTER, and YEAR snapshots for a single affiliate
    /// right after a committed recruitment/finance event (Consent, Shortlist, Placement, Warranty Voided).
    /// Never throws to callers.
    /// </summary>
    Task RecalculateCurrentPeriodsSafeAsync(
        Guid affiliateId,
        CancellationToken cancellationToken = default)
        => Task.CompletedTask;
}
