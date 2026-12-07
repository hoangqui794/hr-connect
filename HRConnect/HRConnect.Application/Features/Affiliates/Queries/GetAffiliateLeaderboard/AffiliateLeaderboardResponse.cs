using System;
using System.Collections.Generic;

namespace HRConnect.Application.Features.Affiliates.Queries.GetAffiliateLeaderboard;

public class AffiliateLeaderboardResponse
{
    public bool Success { get; set; }
    public string Message { get; set; } = string.Empty;
    public AffiliateLeaderboardData? Data { get; set; }
}

public class AffiliateLeaderboardData
{
    public string Period { get; set; } = "MONTH";
    public DateOnly PeriodStart { get; set; }
    public DateOnly PeriodEnd { get; set; }
    public int TotalRankedAffiliates { get; set; }
    public AffiliateLeaderboardEntryDto? CurrentUserEntry { get; set; }
    public List<AffiliateLeaderboardEntryDto> Items { get; set; } = new();
}

public class AffiliateLeaderboardEntryDto
{
    public int Rank { get; set; }
    public Guid AffiliateId { get; set; }
    public string DisplayName { get; set; } = string.Empty;
    public string TierCode { get; set; } = "BRONZE";
    public string TierLabel { get; set; } = "Đồng";
    public decimal TierBonusPercent { get; set; }
    public decimal? QualityRating { get; set; }
    public string RatingLabel { get; set; } = "NEW";
    public int TotalSubmissions { get; set; }
    public int TotalPlacements { get; set; }
    public decimal? SubmissionToHireRate { get; set; }
    public bool IsCurrentUser { get; set; }
}
