using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Finance.Common;
using HRConnect.Application.Features.Reports.Common;
using HRConnect.Domain.Entities;
using MediatR;
using Microsoft.Extensions.Logging;

namespace HRConnect.Application.Features.Affiliates.Queries.GetAffiliatePerformance;

public class GetAffiliatePerformanceQueryHandler : IRequestHandler<GetAffiliatePerformanceQuery, AffiliatePerformanceResponse>
{
    private readonly IAffiliateProfileRepository _affiliateProfileRepository;
    private readonly IAffiliatePerformanceRepository _performanceRepository;
    private readonly IAffiliatePerformanceCalculationService _calculationService;
    private readonly ILogger<GetAffiliatePerformanceQueryHandler> _logger;
    private readonly IAdminBusinessSettings? _settings;

    public GetAffiliatePerformanceQueryHandler(
        IAffiliateProfileRepository affiliateProfileRepository,
        IAffiliatePerformanceRepository performanceRepository,
        IAffiliatePerformanceCalculationService calculationService,
        ILogger<GetAffiliatePerformanceQueryHandler> logger,
        IAdminBusinessSettings? settings = null)
    {
        _affiliateProfileRepository = affiliateProfileRepository;
        _performanceRepository = performanceRepository;
        _calculationService = calculationService;
        _logger = logger;
        _settings = settings;
    }

    public async Task<AffiliatePerformanceResponse> Handle(
        GetAffiliatePerformanceQuery request,
        CancellationToken cancellationToken)
    {
        var profile = await _affiliateProfileRepository.GetByUserIdAsync(request.UserId, cancellationToken);
        if (profile == null)
        {
            _logger.LogWarning("Không tìm thấy thông tin đối tác tuyển dụng cho UserId {UserId}", request.UserId);
            throw new NotFoundException("Không tìm thấy thông tin đối tác tuyển dụng tương ứng với tài khoản này.");
        }

        var today = HRConnect.Application.Common.VietnamTime.Today();
        var (periodStart, periodEnd) = ResolvePeriod(request.Period, today);

        // 1. Lấy snapshot cho kỳ được yêu cầu
        var currentPerformance = await _performanceRepository.GetByPeriodAsync(
            profile.AffiliateId,
            periodStart,
            periodEnd,
            cancellationToken);

        // Nếu chưa có snapshot kỳ hiện tại, tự động tính và lưu lại
        if (currentPerformance == null)
        {
            currentPerformance = await _calculationService.CalculateAndUpsertAsync(
                profile.AffiliateId,
                periodStart,
                periodEnd,
                cancellationToken);
        }

        // 2. Lấy lịch sử các kỳ trước
        var historyList = await _performanceRepository.GetHistoryAsync(
            profile.AffiliateId,
            limit: 12,
            cancellationToken);

        var historyItems = historyList
            .Select(h => new AffiliatePerformanceHistoryItem
            {
                AffiliatePerformanceId = h.AffiliatePerformanceId,
                PeriodStart = h.PeriodStart,
                PeriodEnd = h.PeriodEnd,
                TotalSubmissions = h.TotalSubmissions,
                TotalShortlisted = h.TotalShortlisted,
                TotalInterviews = h.TotalInterviews,
                TotalPlacements = h.TotalPlacements,
                SubmissionToHireRate = h.SubmissionToHireRate,
                QualityRating = h.QualityRating,
                RatingLabel = h.RatingLabel,
                CalculationVersion = h.CalculationVersion,
                CalculatedAt = h.CalculatedAt
            })
            .ToList();

        var ratingLabel = currentPerformance?.RatingLabel ?? AffiliateRatingCalculator.LabelNew;
        var isMonthlyPeriod = string.IsNullOrWhiteSpace(request.Period)
            || string.Equals(request.Period.Trim(), "MONTH", StringComparison.OrdinalIgnoreCase);

        string? effectiveTierRatingLabel = ratingLabel;
        if (isMonthlyPeriod)
        {
            var monthlyCandidates = historyList.ToList();
            if (currentPerformance != null && !monthlyCandidates.Any(h => h.AffiliatePerformanceId == currentPerformance.AffiliatePerformanceId))
            {
                monthlyCandidates.Add(currentPerformance);
            }
            effectiveTierRatingLabel = AffiliateCommissionBonusService.SelectEffectiveMonthlyRatingLabel(monthlyCandidates, today)
                ?? ratingLabel;
        }

        var tier = AffiliateCommissionBonusService.ResolveTier(effectiveTierRatingLabel);
        var silverBonus = _settings == null
            ? 2m
            : Math.Max(0m, await _settings.GetDecimalAsync(BusinessSettingKeys.AffiliateTierSilverBonusPercent, cancellationToken));
        var goldBonus = _settings == null
            ? 5m
            : Math.Max(0m, await _settings.GetDecimalAsync(BusinessSettingKeys.AffiliateTierGoldBonusPercent, cancellationToken));
        var goodMin = _settings == null ? 3.0m : await _settings.GetDecimalAsync(BusinessSettingKeys.AffiliateRatingGoodMin, cancellationToken);
        var excellentMin = _settings == null ? 4.0m : await _settings.GetDecimalAsync(BusinessSettingKeys.AffiliateRatingExcellentMin, cancellationToken);
        var cvHighScoreThreshold = _settings == null
            ? 85m
            : await _settings.GetDecimalAsync(BusinessSettingKeys.CvQualityHighScoreThreshold, cancellationToken);
        var cvHighBonusPercent = _settings == null
            ? 2m
            : Math.Max(0m, await _settings.GetDecimalAsync(BusinessSettingKeys.CvQualityHighBonusPercent, cancellationToken));
        var maxTotalBonusPercent = _settings == null
            ? 15m
            : Math.Max(0m, await _settings.GetDecimalAsync(BusinessSettingKeys.CommissionMaxTotalBonusPercent, cancellationToken));
        var minSubmissions = _settings == null
            ? 5
            : Math.Max(1, await _settings.GetIntAsync(BusinessSettingKeys.AffiliateRatingMinSubmissions, cancellationToken));

        var tierBonusPercent = tier.TierCode switch
        {
            AffiliateCommissionBonusService.TierGold => goldBonus,
            AffiliateCommissionBonusService.TierSilver => silverBonus,
            _ => 0m,
        };
        var (nextTierLabel, nextTierHint) = tier.TierCode switch
        {
            AffiliateCommissionBonusService.TierBronze => ("Bạc", $"Đạt đánh giá Tốt (≥ {goodMin:0.0} điểm) để nhận thêm +{silverBonus:0.##}% hoa hồng"),
            AffiliateCommissionBonusService.TierSilver => ("Vàng", $"Đạt đánh giá Xuất sắc (≥ {excellentMin:0.0} điểm) để nhận thêm +{goldBonus:0.##}% hoa hồng"),
            _ => ((string?)null, "Bạn đang ở hạng cao nhất"),
        };

        return new AffiliatePerformanceResponse
        {
            Success = true,
            Message = "Lấy thống kê hiệu suất đối tác tuyển dụng thành công.",
            Data = new AffiliatePerformanceData
            {
                AffiliateId = profile.AffiliateId,
                DisplayName = profile.DisplayName,
                AffiliateType = profile.AffiliateType,
                Status = profile.Status,
                PeriodStart = currentPerformance?.PeriodStart ?? periodStart,
                PeriodEnd = currentPerformance?.PeriodEnd ?? periodEnd,
                TotalSubmissions = currentPerformance?.TotalSubmissions ?? 0,
                TotalShortlisted = currentPerformance?.TotalShortlisted ?? 0,
                TotalInterviews = currentPerformance?.TotalInterviews ?? 0,
                TotalPlacements = currentPerformance?.TotalPlacements ?? 0,
                SubmissionToHireRate = currentPerformance?.SubmissionToHireRate,
                QualityRating = currentPerformance?.QualityRating,
                RatingLabel = ratingLabel,
                TierCode = tier.TierCode,
                TierLabel = tier.TierLabel,
                TierBonusPercent = tierBonusPercent,
                NextTierLabel = nextTierLabel,
                NextTierRequirementHint = nextTierHint,
                TierPolicy = new AffiliateTierPolicyDto
                {
                    SilverBonusPercent = silverBonus,
                    GoldBonusPercent = goldBonus,
                    GoodMinScore = goodMin,
                    ExcellentMinScore = excellentMin,
                    CvHighScoreThreshold = cvHighScoreThreshold,
                    CvHighBonusPercent = cvHighBonusPercent,
                    MaxTotalBonusPercent = maxTotalBonusPercent,
                    MinSubmissions = minSubmissions,
                },
                CalculationVersion = currentPerformance?.CalculationVersion ?? AffiliatePerformanceCalculationService.CurrentCalculationVersion,
                CalculatedAt = currentPerformance?.CalculatedAt,
                History = historyItems
            }
        };
    }

    private static (DateOnly Start, DateOnly End) ResolvePeriod(string? period, DateOnly today)
    {
        var normalized = period?.Trim().ToUpperInvariant() ?? "MONTH";
        return normalized switch
        {
            "QUARTER" => CalculateQuarterPeriod(today),
            "YEAR" => (new DateOnly(today.Year, 1, 1), new DateOnly(today.Year, 12, 31)),
            _ => (new DateOnly(today.Year, today.Month, 1), new DateOnly(today.Year, today.Month, DateTime.DaysInMonth(today.Year, today.Month)))
        };
    }

    private static (DateOnly Start, DateOnly End) CalculateQuarterPeriod(DateOnly today)
    {
        int quarter = (today.Month - 1) / 3 + 1;
        int quarterStartMonth = (quarter - 1) * 3 + 1;
        var start = new DateOnly(today.Year, quarterStartMonth, 1);
        int quarterEndMonth = quarterStartMonth + 2;
        var end = new DateOnly(today.Year, quarterEndMonth, DateTime.DaysInMonth(today.Year, quarterEndMonth));
        return (start, end);
    }
}
