using System;
using System.Collections.Generic;

namespace HRConnect.Application.Features.Affiliates.Queries.GetAffiliatePerformance;

public class AffiliatePerformanceResponse
{
    public bool Success { get; set; } = true;
    public string Message { get; set; } = "Lấy thống kê hiệu suất đối tác tuyển dụng thành công.";
    public AffiliatePerformanceData? Data { get; set; }
}

public class AffiliatePerformanceData
{
    public Guid AffiliateId { get; set; }
    public string? DisplayName { get; set; }
    public string AffiliateType { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;
    public DateOnly? PeriodStart { get; set; }
    public DateOnly? PeriodEnd { get; set; }
    public int TotalSubmissions { get; set; }
    public int TotalShortlisted { get; set; }
    public int TotalInterviews { get; set; }
    public int TotalPlacements { get; set; }
    public decimal? SubmissionToHireRate { get; set; }
    public decimal? QualityRating { get; set; }
    public string? RatingLabel { get; set; }
    public string? TierCode { get; set; }
    public string? TierLabel { get; set; }
    public decimal TierBonusPercent { get; set; }
    public string? NextTierLabel { get; set; }
    public string? NextTierRequirementHint { get; set; }
    public AffiliateTierPolicyDto? TierPolicy { get; set; }
    public string? CalculationVersion { get; set; }
    public DateTime? CalculatedAt { get; set; }

    /// <summary>
    /// Lịch sử hiệu suất các kỳ trước
    /// </summary>
    public List<AffiliatePerformanceHistoryItem> History { get; set; } = new();
}

public class AffiliateTierPolicyDto
{
    public decimal SilverBonusPercent { get; set; } = 2m;
    public decimal GoldBonusPercent { get; set; } = 5m;
    public decimal GoodMinScore { get; set; } = 3.0m;
    public decimal ExcellentMinScore { get; set; } = 4.0m;
    public decimal CvHighScoreThreshold { get; set; } = 85m;
    public decimal CvHighBonusPercent { get; set; } = 2m;
    public decimal MaxTotalBonusPercent { get; set; } = 15m;
    public int MinSubmissions { get; set; } = 5;
}

public class AffiliatePerformanceHistoryItem
{
    public Guid AffiliatePerformanceId { get; set; }
    public DateOnly PeriodStart { get; set; }
    public DateOnly PeriodEnd { get; set; }
    public int TotalSubmissions { get; set; }
    public int TotalShortlisted { get; set; }
    public int TotalInterviews { get; set; }
    public int TotalPlacements { get; set; }
    public decimal? SubmissionToHireRate { get; set; }
    public decimal? QualityRating { get; set; }
    public string? RatingLabel { get; set; }
    public string? TierCode { get; set; }
    public string? TierLabel { get; set; }
    public decimal TierBonusPercent { get; set; }
    public string? NextTierLabel { get; set; }
    public string? NextTierRequirementHint { get; set; }
    public string? CalculationVersion { get; set; }
    public DateTime CalculatedAt { get; set; }
}
