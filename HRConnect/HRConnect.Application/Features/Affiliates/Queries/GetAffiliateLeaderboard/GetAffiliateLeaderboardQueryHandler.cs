using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Finance.Common;
using HRConnect.Application.Features.Reports.Common;
using MediatR;

namespace HRConnect.Application.Features.Affiliates.Queries.GetAffiliateLeaderboard;

public class GetAffiliateLeaderboardQueryHandler
    : IRequestHandler<GetAffiliateLeaderboardQuery, AffiliateLeaderboardResponse>
{
    private readonly IAffiliatePerformanceRepository _performanceRepository;
    private readonly IAdminBusinessSettings? _settings;

    public GetAffiliateLeaderboardQueryHandler(
        IAffiliatePerformanceRepository performanceRepository,
        IAdminBusinessSettings? settings = null)
    {
        _performanceRepository = performanceRepository;
        _settings = settings;
    }

    public async Task<AffiliateLeaderboardResponse> Handle(
        GetAffiliateLeaderboardQuery request,
        CancellationToken cancellationToken)
    {
        var today = HRConnect.Application.Common.VietnamTime.Today();
        var (normalizedPeriod, periodStart, periodEnd) = ResolvePeriod(request.Period, today);
        var limit = Math.Clamp(request.Limit, 1, 50);

        var silverBonus = _settings == null
            ? 2m
            : Math.Max(0m, await _settings.GetDecimalAsync(BusinessSettingKeys.AffiliateTierSilverBonusPercent, cancellationToken));
        var goldBonus = _settings == null
            ? 5m
            : Math.Max(0m, await _settings.GetDecimalAsync(BusinessSettingKeys.AffiliateTierGoldBonusPercent, cancellationToken));

        var rawEntries = await _performanceRepository.GetLeaderboardSnapshotsAsync(
            periodStart,
            periodEnd,
            cancellationToken);

        var ranked = rawEntries
            .Select(item =>
            {
                var ratingLabel = item.Snapshot?.RatingLabel ?? AffiliateRatingCalculator.LabelNew;
                var tier = AffiliateCommissionBonusService.ResolveTier(ratingLabel);
                var bonusPercent = tier.TierCode switch
                {
                    AffiliateCommissionBonusService.TierGold => goldBonus,
                    AffiliateCommissionBonusService.TierSilver => silverBonus,
                    _ => 0m,
                };
                var tierPriority = tier.TierCode switch
                {
                    AffiliateCommissionBonusService.TierGold => 3,
                    AffiliateCommissionBonusService.TierSilver => 2,
                    _ => 1,
                };
                var displayName = string.IsNullOrWhiteSpace(item.Profile.DisplayName)
                    ? "Đối tác tuyển dụng"
                    : item.Profile.DisplayName.Trim();

                return new
                {
                    TierPriority = tierPriority,
                    Dto = new AffiliateLeaderboardEntryDto
                    {
                        AffiliateId = item.Profile.AffiliateId,
                        DisplayName = displayName,
                        TierCode = tier.TierCode,
                        TierLabel = tier.TierLabel,
                        TierBonusPercent = bonusPercent,
                        QualityRating = item.Snapshot?.QualityRating,
                        RatingLabel = ratingLabel,
                        TotalSubmissions = item.Snapshot?.TotalSubmissions ?? 0,
                        TotalPlacements = item.Snapshot?.TotalPlacements ?? 0,
                        SubmissionToHireRate = item.Snapshot?.SubmissionToHireRate,
                        IsCurrentUser = item.Profile.UserId == request.CurrentUserId,
                    }
                };
            })
            .OrderByDescending(x => x.TierPriority)
            .ThenByDescending(x => x.Dto.QualityRating ?? -1m)
            .ThenByDescending(x => x.Dto.TotalPlacements)
            .ThenByDescending(x => x.Dto.SubmissionToHireRate ?? -1m)
            .ThenByDescending(x => x.Dto.TotalSubmissions)
            .ThenBy(x => x.Dto.DisplayName, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var orderedDtos = new List<AffiliateLeaderboardEntryDto>(ranked.Count);
        for (int i = 0; i < ranked.Count; i++)
        {
            var dto = ranked[i].Dto;
            dto.Rank = i + 1;
            orderedDtos.Add(dto);
        }

        var currentUserEntry = orderedDtos.FirstOrDefault(x => x.IsCurrentUser);

        return new AffiliateLeaderboardResponse
        {
            Success = true,
            Message = "Lấy bảng xếp hạng đối tác tuyển dụng thành công.",
            Data = new AffiliateLeaderboardData
            {
                Period = normalizedPeriod,
                PeriodStart = periodStart,
                PeriodEnd = periodEnd,
                TotalRankedAffiliates = orderedDtos.Count,
                CurrentUserEntry = currentUserEntry,
                Items = orderedDtos.Take(limit).ToList(),
            }
        };
    }

    private static (string Period, DateOnly Start, DateOnly End) ResolvePeriod(string? period, DateOnly today)
    {
        var normalized = period?.Trim().ToUpperInvariant();
        return normalized switch
        {
            "QUARTER" => ("QUARTER", CalculateQuarterStart(today), CalculateQuarterEnd(today)),
            "YEAR" => ("YEAR", new DateOnly(today.Year, 1, 1), new DateOnly(today.Year, 12, 31)),
            _ => ("MONTH", new DateOnly(today.Year, today.Month, 1), new DateOnly(today.Year, today.Month, DateTime.DaysInMonth(today.Year, today.Month)))
        };
    }

    private static DateOnly CalculateQuarterStart(DateOnly today)
    {
        int quarterStartMonth = ((today.Month - 1) / 3) * 3 + 1;
        return new DateOnly(today.Year, quarterStartMonth, 1);
    }

    private static DateOnly CalculateQuarterEnd(DateOnly today)
    {
        int quarterEndMonth = ((today.Month - 1) / 3) * 3 + 3;
        return new DateOnly(today.Year, quarterEndMonth, DateTime.DaysInMonth(today.Year, quarterEndMonth));
    }
}
