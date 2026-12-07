using System.Text.Json;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Settings;
using HRConnect.Domain.Entities;

namespace HRConnect.Application.Features.Finance.Common;

public sealed record AffiliateTierInfo(string TierCode, string TierLabel);

public sealed record CommissionBonusBreakdown(
    decimal BaseCommissionAmount,
    string AffiliateTierCode,
    string AffiliateTierLabel,
    decimal TierBonusPercent,
    decimal TierBonusAmount,
    decimal? CvMatchScore,
    string? CvMatchTier,
    decimal CvQualityBonusPercent,
    decimal CvQualityBonusAmount,
    decimal TotalBonusPercent,
    decimal FinalCommissionAmount);

public interface IAffiliateCommissionBonusService
{
    Task<CommissionBonusBreakdown> CalculateAsync(
        Guid affiliateId,
        Guid applicationId,
        decimal baseCommission,
        decimal? maxCapAmount = null,
        CancellationToken cancellationToken = default);
}

public sealed class AffiliateCommissionBonusService : IAffiliateCommissionBonusService
{
    public const string TierBronze = "BRONZE";
    public const string TierSilver = "SILVER";
    public const string TierGold = "GOLD";

    private readonly IFinanceRepository _financeRepository;
    private readonly IAdminBusinessSettings _settings;

    public AffiliateCommissionBonusService(
        IFinanceRepository financeRepository,
        IAdminBusinessSettings settings)
    {
        _financeRepository = financeRepository;
        _settings = settings;
    }

    public static AffiliateTierInfo ResolveTier(string? ratingLabel) =>
        ratingLabel?.Trim().ToUpperInvariant() switch
        {
            "EXCELLENT" => new AffiliateTierInfo(TierGold, "Vàng"),
            "GOOD" => new AffiliateTierInfo(TierSilver, "Bạc"),
            _ => new AffiliateTierInfo(TierBronze, "Đồng"),
        };

    /// <summary>
    /// Resolves the effective monthly rating label used for both commission bonus calculation
    /// and the current-month tier displayed on Affiliate Portal:
    /// strictly checks exact monthly snapshots (ignoring QUARTER/YEAR and snapshots older than 1 month),
    /// preferring the current UTC month when ranked (non-NEW), otherwise falling back to the previous month.
    /// </summary>
    public static string? SelectEffectiveMonthlyRatingLabel(
        IEnumerable<AffiliatePerformance> snapshots,
        DateOnly today)
    {
        var (currStart, currEnd, prevStart, prevEnd) = GetCurrentAndPreviousMonthBounds(today);

        var currentMonth = snapshots
            .Where(s => s.PeriodStart == currStart && s.PeriodEnd == currEnd)
            .OrderByDescending(s => s.CalculatedAt)
            .FirstOrDefault();
        if (IsRankedLabel(currentMonth?.RatingLabel))
        {
            return currentMonth!.RatingLabel;
        }

        var previousMonth = snapshots
            .Where(s => s.PeriodStart == prevStart && s.PeriodEnd == prevEnd)
            .OrderByDescending(s => s.CalculatedAt)
            .FirstOrDefault();
        if (IsRankedLabel(previousMonth?.RatingLabel))
        {
            return previousMonth!.RatingLabel;
        }

        return null;
    }

    public static (DateOnly CurrStart, DateOnly CurrEnd, DateOnly PrevStart, DateOnly PrevEnd) GetCurrentAndPreviousMonthBounds(DateOnly today)
    {
        var currStart = new DateOnly(today.Year, today.Month, 1);
        var currEnd = new DateOnly(today.Year, today.Month, DateTime.DaysInMonth(today.Year, today.Month));
        var prevDate = currStart.AddMonths(-1);
        var prevStart = new DateOnly(prevDate.Year, prevDate.Month, 1);
        var prevEnd = new DateOnly(prevDate.Year, prevDate.Month, DateTime.DaysInMonth(prevDate.Year, prevDate.Month));
        return (currStart, currEnd, prevStart, prevEnd);
    }

    private static bool IsRankedLabel(string? label) =>
        !string.IsNullOrWhiteSpace(label)
        && !string.Equals(label.Trim(), "NEW", StringComparison.OrdinalIgnoreCase);

    public async Task<CommissionBonusBreakdown> CalculateAsync(
        Guid affiliateId,
        Guid applicationId,
        decimal baseCommission,
        decimal? maxCapAmount = null,
        CancellationToken cancellationToken = default)
    {
        var ratingLabel = await _financeRepository.GetLatestAffiliateRatingLabelAsync(affiliateId, cancellationToken);
        var tier = ResolveTier(ratingLabel);
        var aiMatch = await _financeRepository.GetLatestCompletedAiMatchAsync(applicationId, cancellationToken);

        var silverBonus = Math.Max(0m, await _settings.GetDecimalAsync(BusinessSettingKeys.AffiliateTierSilverBonusPercent, cancellationToken));
        var goldBonus = Math.Max(0m, await _settings.GetDecimalAsync(BusinessSettingKeys.AffiliateTierGoldBonusPercent, cancellationToken));
        var cvThreshold = await _settings.GetDecimalAsync(BusinessSettingKeys.CvQualityHighScoreThreshold, cancellationToken);
        var cvHighBonus = Math.Max(0m, await _settings.GetDecimalAsync(BusinessSettingKeys.CvQualityHighBonusPercent, cancellationToken));
        var maxTotalBonusPercent = Math.Max(0m, await _settings.GetDecimalAsync(BusinessSettingKeys.CommissionMaxTotalBonusPercent, cancellationToken));

        var tierBonusPercent = tier.TierCode switch
        {
            TierGold => goldBonus,
            TierSilver => silverBonus,
            _ => 0m,
        };

        var isHighQualityCv = aiMatch.HasValue && (
            aiMatch.Value.MatchScore is decimal score
                ? score >= cvThreshold
                : string.Equals(aiMatch.Value.MatchTier, "HIGH", StringComparison.OrdinalIgnoreCase));

        var cvQualityBonusPercent = isHighQualityCv ? cvHighBonus : 0m;

        var rawTierBonus = Round(baseCommission * tierBonusPercent / 100m);
        var rawCvBonus = Round(baseCommission * cvQualityBonusPercent / 100m);
        var maxBonusByPercent = Round(baseCommission * maxTotalBonusPercent / 100m);

        var effectiveTierBonus = Math.Min(rawTierBonus, maxBonusByPercent);
        var remainingBonusRoom = Math.Max(0m, maxBonusByPercent - effectiveTierBonus);
        var effectiveCvBonus = Math.Min(rawCvBonus, remainingBonusRoom);

        var finalAmount = baseCommission + effectiveTierBonus + effectiveCvBonus;
        if (maxCapAmount.HasValue && finalAmount > maxCapAmount.Value)
        {
            var cappedTotalBonus = Math.Max(0m, maxCapAmount.Value - baseCommission);
            effectiveTierBonus = Math.Min(effectiveTierBonus, cappedTotalBonus);
            effectiveCvBonus = Math.Min(effectiveCvBonus, Math.Max(0m, cappedTotalBonus - effectiveTierBonus));
            finalAmount = baseCommission + effectiveTierBonus + effectiveCvBonus;
        }

        var effectiveTierPercent = baseCommission > 0m && effectiveTierBonus != rawTierBonus
            ? RoundPercent(effectiveTierBonus * 100m / baseCommission)
            : tierBonusPercent;
        var effectiveCvPercent = baseCommission > 0m && effectiveCvBonus != rawCvBonus
            ? RoundPercent(effectiveCvBonus * 100m / baseCommission)
            : cvQualityBonusPercent;
        var totalBonusPercent = baseCommission > 0m
            ? RoundPercent((finalAmount - baseCommission) * 100m / baseCommission)
            : 0m;

        return new CommissionBonusBreakdown(
            baseCommission,
            tier.TierCode,
            tier.TierLabel,
            effectiveTierPercent,
            effectiveTierBonus,
            aiMatch?.MatchScore,
            aiMatch?.MatchTier,
            effectiveCvPercent,
            effectiveCvBonus,
            totalBonusPercent,
            finalAmount);
    }

    public static CommissionBonusBreakdown? TryParseSnapshot(string? calculationSnapshot)
    {
        if (string.IsNullOrWhiteSpace(calculationSnapshot))
        {
            return null;
        }

        try
        {
            using var doc = JsonDocument.Parse(calculationSnapshot);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object
                || !root.TryGetProperty("affiliateTierCode", out var tierCodeEl)
                || tierCodeEl.ValueKind != JsonValueKind.String
                || !root.TryGetProperty("baseCommissionAmount", out var baseEl)
                || baseEl.ValueKind != JsonValueKind.Number)
            {
                return null;
            }

            var tierCode = tierCodeEl.GetString() ?? TierBronze;
            var tierLabel = root.TryGetProperty("affiliateTierLabel", out var tierLabelEl) && tierLabelEl.ValueKind == JsonValueKind.String
                ? tierLabelEl.GetString() ?? ResolveTier(null).TierLabel
                : ResolveTier(tierCode == TierGold ? "EXCELLENT" : tierCode == TierSilver ? "GOOD" : null).TierLabel;

            var baseAmount = baseEl.GetDecimal();
            var tierBonusPercent = ReadDecimal(root, "tierBonusPercent") ?? 0m;
            var tierBonusAmount = ReadDecimal(root, "tierBonusAmount") ?? 0m;
            var cvMatchScore = ReadDecimal(root, "cvMatchScore");
            var cvMatchTier = root.TryGetProperty("cvMatchTier", out var cvTierEl) && cvTierEl.ValueKind == JsonValueKind.String
                ? cvTierEl.GetString()
                : null;
            var cvQualityBonusPercent = ReadDecimal(root, "cvQualityBonusPercent") ?? 0m;
            var cvQualityBonusAmount = ReadDecimal(root, "cvQualityBonusAmount") ?? 0m;
            var totalBonusPercent = ReadDecimal(root, "totalBonusPercent") ?? (tierBonusPercent + cvQualityBonusPercent);
            var finalAmount = ReadDecimal(root, "finalCommissionAmount") ?? (baseAmount + tierBonusAmount + cvQualityBonusAmount);

            return new CommissionBonusBreakdown(
                baseAmount,
                tierCode,
                tierLabel,
                tierBonusPercent,
                tierBonusAmount,
                cvMatchScore,
                cvMatchTier,
                cvQualityBonusPercent,
                cvQualityBonusAmount,
                totalBonusPercent,
                finalAmount);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static decimal? ReadDecimal(JsonElement root, string property)
    {
        if (!root.TryGetProperty(property, out var el) || el.ValueKind != JsonValueKind.Number)
        {
            return null;
        }

        return el.GetDecimal();
    }

    private static decimal Round(decimal value) => decimal.Round(value, 2, MidpointRounding.AwayFromZero);

    private static decimal RoundPercent(decimal value) => decimal.Round(value, 2, MidpointRounding.AwayFromZero);
}
