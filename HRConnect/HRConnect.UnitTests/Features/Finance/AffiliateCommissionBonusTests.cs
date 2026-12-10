using FluentAssertions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Finance.Common;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace HRConnect.UnitTests.Features.Finance;

public sealed class AffiliateCommissionBonusTests
{
    private readonly Mock<IFinanceRepository> _finance = new();
    private readonly Mock<ISourcingDeliveryRepository> _deliveries = new();
    private readonly Mock<IAuditLogService> _audit = new();
    private readonly Mock<IAdminBusinessSettings> _settings = new();

    public AffiliateCommissionBonusTests()
    {
        _settings.Setup(s => s.GetDecimalAsync(BusinessSettingKeys.AffiliateTierSilverBonusPercent, It.IsAny<CancellationToken>()))
            .ReturnsAsync(2m);
        _settings.Setup(s => s.GetDecimalAsync(BusinessSettingKeys.AffiliateTierGoldBonusPercent, It.IsAny<CancellationToken>()))
            .ReturnsAsync(5m);
        _settings.Setup(s => s.GetDecimalAsync(BusinessSettingKeys.CvQualityHighScoreThreshold, It.IsAny<CancellationToken>()))
            .ReturnsAsync(85m);
        _settings.Setup(s => s.GetDecimalAsync(BusinessSettingKeys.CvQualityHighBonusPercent, It.IsAny<CancellationToken>()))
            .ReturnsAsync(2m);
        _settings.Setup(s => s.GetDecimalAsync(BusinessSettingKeys.CommissionMaxTotalBonusPercent, It.IsAny<CancellationToken>()))
            .ReturnsAsync(15m);
        _settings.Setup(s => s.GetDecimalAsync(BusinessSettingKeys.CvSourcingAffiliateSharePercent, It.IsAny<CancellationToken>()))
            .ReturnsAsync(60m);
        _settings.Setup(s => s.GetIntAsync(BusinessSettingKeys.HeadhuntWarrantyDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(30);
        _settings.Setup(s => s.GetDecimalAsync(BusinessSettingKeys.HeadhuntFeeMultiplier, It.IsAny<CancellationToken>()))
            .ReturnsAsync(1.5m);
        _settings.Setup(s => s.GetIntAsync(BusinessSettingKeys.HeadhuntPaymentDueDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(20);
    }

    private AffiliateCommissionBonusService CreateService() => new(_finance.Object, _settings.Object);

    [Theory]
    [InlineData(null, "BRONZE", "Đồng", 0, 10_000_000)]
    [InlineData("NEW", "BRONZE", "Đồng", 0, 10_000_000)]
    [InlineData("AVERAGE", "BRONZE", "Đồng", 0, 10_000_000)]
    [InlineData("GOOD", "SILVER", "Bạc", 2, 10_200_000)]
    [InlineData("EXCELLENT", "GOLD", "Vàng", 5, 10_500_000)]
    public async Task Tier_bonus_resolves_from_latest_rating_label(
        string? ratingLabel, string expectedTierCode, string expectedTierLabel, decimal expectedPercent, decimal expectedFinal)
    {
        var affiliateId = Guid.NewGuid();
        var applicationId = Guid.NewGuid();
        _finance.Setup(f => f.GetLatestAffiliateRatingLabelAsync(affiliateId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(ratingLabel);
        _finance.Setup(f => f.GetLatestCompletedAiMatchAsync(applicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(((decimal?, string?)?)null);

        var result = await CreateService().CalculateAsync(affiliateId, applicationId, 10_000_000m);

        result.AffiliateTierCode.Should().Be(expectedTierCode);
        result.AffiliateTierLabel.Should().Be(expectedTierLabel);
        result.TierBonusPercent.Should().Be(expectedPercent);
        result.CvQualityBonusPercent.Should().Be(0m);
        result.FinalCommissionAmount.Should().Be(expectedFinal);
    }

    [Fact]
    public async Task Gold_affiliate_with_high_quality_cv_earns_combined_7_percent_bonus()
    {
        var affiliateId = Guid.NewGuid();
        var applicationId = Guid.NewGuid();
        _finance.Setup(f => f.GetLatestAffiliateRatingLabelAsync(affiliateId, It.IsAny<CancellationToken>()))
            .ReturnsAsync("EXCELLENT");
        _finance.Setup(f => f.GetLatestCompletedAiMatchAsync(applicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((89.5m, "HIGH"));

        var result = await CreateService().CalculateAsync(affiliateId, applicationId, 13_500_000m, 30_000_000m);

        result.TierBonusPercent.Should().Be(5m);
        result.TierBonusAmount.Should().Be(675_000m);
        result.CvQualityBonusPercent.Should().Be(2m);
        result.CvQualityBonusAmount.Should().Be(270_000m);
        result.TotalBonusPercent.Should().Be(7m);
        result.FinalCommissionAmount.Should().Be(14_445_000m);
    }

    [Fact]
    public async Task Medium_ai_score_below_threshold_gets_zero_cv_bonus()
    {
        var affiliateId = Guid.NewGuid();
        var applicationId = Guid.NewGuid();
        _finance.Setup(f => f.GetLatestAffiliateRatingLabelAsync(affiliateId, It.IsAny<CancellationToken>()))
            .ReturnsAsync("AVERAGE");
        _finance.Setup(f => f.GetLatestCompletedAiMatchAsync(applicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((78m, "MEDIUM"));

        var result = await CreateService().CalculateAsync(affiliateId, applicationId, 1_000_000m);

        result.CvQualityBonusPercent.Should().Be(0m);
        result.CvQualityBonusAmount.Should().Be(0m);
        result.FinalCommissionAmount.Should().Be(1_000_000m);
    }

    [Fact]
    public async Task Bonus_is_capped_by_max_total_percent_and_max_cap_amount()
    {
        var affiliateId = Guid.NewGuid();
        var applicationId = Guid.NewGuid();
        _settings.Setup(s => s.GetDecimalAsync(BusinessSettingKeys.CommissionMaxTotalBonusPercent, It.IsAny<CancellationToken>()))
            .ReturnsAsync(6m);
        _finance.Setup(f => f.GetLatestAffiliateRatingLabelAsync(affiliateId, It.IsAny<CancellationToken>()))
            .ReturnsAsync("EXCELLENT");
        _finance.Setup(f => f.GetLatestCompletedAiMatchAsync(applicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((92m, "HIGH"));

        // 5% + 2% = 7% -> capped at 6% (60,000)
        var cappedByPercent = await CreateService().CalculateAsync(affiliateId, applicationId, 1_000_000m);
        cappedByPercent.TotalBonusPercent.Should().Be(6m);
        cappedByPercent.FinalCommissionAmount.Should().Be(1_060_000m);

        // Also capped by client fee ceiling (1,030,000)
        var cappedByFee = await CreateService().CalculateAsync(affiliateId, applicationId, 1_000_000m, 1_030_000m);
        cappedByFee.FinalCommissionAmount.Should().Be(1_030_000m);
    }

    [Fact]
    public async Task Placement_and_sourcing_services_persist_bonus_breakdown_in_snapshot()
    {
        var affiliateId = Guid.NewGuid();
        var appId = Guid.NewGuid();
        _finance.Setup(f => f.GetLatestAffiliateRatingLabelAsync(affiliateId, It.IsAny<CancellationToken>()))
            .ReturnsAsync("GOOD");
        _finance.Setup(f => f.GetLatestCompletedAiMatchAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((88m, "HIGH"));
        _finance.Setup(f => f.GetActiveAttributionAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Attribution { AttributionId = Guid.NewGuid(), AffiliateId = affiliateId });
        _finance.Setup(f => f.GetActiveCommissionRuleAsync(It.IsAny<Guid>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CommissionRule { CommissionRuleId = Guid.NewGuid(), Name = "HH 45%", RateType = "PERCENT", RateValue = 45m });

        var addedCommissions = new List<Commission>();
        _finance.Setup(f => f.AddCommissionAsync(It.IsAny<Commission>(), It.IsAny<CancellationToken>()))
            .Callback<Commission, CancellationToken>((c, _) => addedCommissions.Add(c))
            .Returns(Task.CompletedTask);

        var bonusService = CreateService();
        var placementService = new PlacementFinanceService(_finance.Object, _audit.Object, _settings.Object, NullLogger<PlacementFinanceService>.Instance, bonusService);

        var placement = new Placement { PlacementId = Guid.NewGuid(), ActualStartDate = new DateOnly(2026, 12, 1) };
        var offer = new Offer { Salary = 20_000_000m, SalaryBasis = "GROSS", SalaryPeriod = "MONTHLY", CurrencyCode = "VND" };
        var result = await placementService.InitializeAsync(
            placement,
            new JobApplicationContext(appId, Guid.NewGuid(), Guid.NewGuid(), ServiceTypeCodes.HeadhuntCod, offer),
            Guid.NewGuid());

        // Fee = 30M, base = 13.5M, Silver +2% (270k) + CV High +2% (270k) = 14,040,000
        result.CommissionAmount.Should().Be(14_040_000m);
        addedCommissions.Should().ContainSingle();
        var parsedHh = AffiliateCommissionBonusService.TryParseSnapshot(addedCommissions[0].CalculationSnapshot);
        parsedHh.Should().NotBeNull();
        parsedHh!.AffiliateTierCode.Should().Be("SILVER");
        parsedHh.CvQualityBonusPercent.Should().Be(2m);

        // CV Sourcing test
        var sourcingService = new SourcingFinanceService(_finance.Object, _deliveries.Object, _audit.Object, _settings.Object, NullLogger<SourcingFinanceService>.Instance, bonusService: bonusService);
        var job = new Job
        {
            JobId = Guid.NewGuid(),
            CompanyId = Guid.NewGuid(),
            SourcingPricePerCv = 600_000m,
            SourcingTarget = 5,
            CurrencyCode = "VND",
            ServiceType = new ServiceType { Code = ServiceTypeCodes.CvSourcing },
        };
        var delivery = new SourcingDelivery { DeliveryId = Guid.NewGuid(), JobId = job.JobId, Job = job, ApplicationId = appId, Status = SourcingDeliveryStates.Accepted };
        _deliveries.Setup(d => d.GetByJobAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(new[] { delivery });

        await sourcingService.OnDeliveryCountedAsync(delivery, Guid.NewGuid());
        // Base = 360,000, Silver +2% (7,200) + CV High +2% (7,200) = 374,400
        addedCommissions.Should().HaveCount(2);
        addedCommissions[1].Amount.Should().Be(374_400m);
        var parsedSs = AffiliateCommissionBonusService.TryParseSnapshot(addedCommissions[1].CalculationSnapshot);
        parsedSs.Should().NotBeNull();
        parsedSs!.BaseCommissionAmount.Should().Be(360_000m);
        parsedSs.FinalCommissionAmount.Should().Be(374_400m);
    }

    [Fact]
    public async Task High_match_tier_with_score_below_admin_threshold_does_not_earn_cv_bonus()
    {
        var affiliateId = Guid.NewGuid();
        var applicationId = Guid.NewGuid();
        _finance.Setup(f => f.GetLatestAffiliateRatingLabelAsync(affiliateId, It.IsAny<CancellationToken>()))
            .ReturnsAsync("AVERAGE");
        _finance.Setup(f => f.GetLatestCompletedAiMatchAsync(applicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((82m, "HIGH"));

        var result = await CreateService().CalculateAsync(affiliateId, applicationId, 1_000_000m);

        result.CvQualityBonusPercent.Should().Be(0m);
        result.CvQualityBonusAmount.Should().Be(0m);
        result.FinalCommissionAmount.Should().Be(1_000_000m);
    }

    [Fact]
    public async Task Null_match_score_falls_back_to_high_match_tier_for_cv_bonus()
    {
        var affiliateId = Guid.NewGuid();
        var applicationId = Guid.NewGuid();
        _finance.Setup(f => f.GetLatestAffiliateRatingLabelAsync(affiliateId, It.IsAny<CancellationToken>()))
            .ReturnsAsync("AVERAGE");
        _finance.Setup(f => f.GetLatestCompletedAiMatchAsync(applicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((null, "HIGH"));

        var result = await CreateService().CalculateAsync(affiliateId, applicationId, 1_000_000m);

        result.CvQualityBonusPercent.Should().Be(2m);
        result.CvQualityBonusAmount.Should().Be(20_000m);
        result.FinalCommissionAmount.Should().Be(1_020_000m);
    }

    [Fact]
    public void SelectEffectiveMonthlyRatingLabel_IgnoresYearAndStaleSnapshots_AndFallsBackOneMonthWhenCurrentIsNew()
    {
        var today = new DateOnly(2026, 10, 5);
        var affiliateId = Guid.NewGuid();

        // 1. YEAR snapshot with PeriodEnd=2026-12-31 must NOT override current month GOOD
        var withYearOverride = new[]
        {
            new AffiliatePerformance
            {
                AffiliateId = affiliateId,
                PeriodStart = new DateOnly(2026, 1, 1),
                PeriodEnd = new DateOnly(2026, 12, 31),
                RatingLabel = "EXCELLENT",
                CalculatedAt = DateTime.UtcNow,
            },
            new AffiliatePerformance
            {
                AffiliateId = affiliateId,
                PeriodStart = new DateOnly(2026, 10, 1),
                PeriodEnd = new DateOnly(2026, 10, 31),
                RatingLabel = "GOOD",
                CalculatedAt = DateTime.UtcNow,
            },
        };
        AffiliateCommissionBonusService.SelectEffectiveMonthlyRatingLabel(withYearOverride, today)
            .Should().Be("GOOD");

        // 2. Current month NEW falls back to previous month (Sep 2026) EXCELLENT
        var startOfMonth = new[]
        {
            new AffiliatePerformance
            {
                AffiliateId = affiliateId,
                PeriodStart = new DateOnly(2026, 10, 1),
                PeriodEnd = new DateOnly(2026, 10, 31),
                RatingLabel = "NEW",
                CalculatedAt = DateTime.UtcNow,
            },
            new AffiliatePerformance
            {
                AffiliateId = affiliateId,
                PeriodStart = new DateOnly(2026, 9, 1),
                PeriodEnd = new DateOnly(2026, 9, 30),
                RatingLabel = "EXCELLENT",
                CalculatedAt = DateTime.UtcNow,
            },
        };
        AffiliateCommissionBonusService.SelectEffectiveMonthlyRatingLabel(startOfMonth, today)
            .Should().Be("EXCELLENT");

        // 3. Stale snapshot > 2 months old (Jul 2026) does NOT keep GOLD forever
        var staleOnly = new[]
        {
            new AffiliatePerformance
            {
                AffiliateId = affiliateId,
                PeriodStart = new DateOnly(2026, 7, 1),
                PeriodEnd = new DateOnly(2026, 7, 31),
                RatingLabel = "EXCELLENT",
                CalculatedAt = DateTime.UtcNow,
            },
        };
        AffiliateCommissionBonusService.SelectEffectiveMonthlyRatingLabel(staleOnly, today)
            .Should().BeNull();
    }

    [Fact]
    public void Tier_month_follows_the_Vietnam_date_at_the_month_boundary()
    {
        // 20:00 UTC on 31/12 is already 03:00 on 01/01 in Vietnam (UTC+7).
        var today = HRConnect.Application.Common.VietnamTime.Today(new DateTime(2026, 12, 31, 20, 0, 0, DateTimeKind.Utc));
        today.Should().Be(new DateOnly(2027, 1, 1));

        var (currStart, currEnd, prevStart, prevEnd) = AffiliateCommissionBonusService.GetCurrentAndPreviousMonthBounds(today);
        currStart.Should().Be(new DateOnly(2027, 1, 1));
        currEnd.Should().Be(new DateOnly(2027, 1, 31));
        prevStart.Should().Be(new DateOnly(2026, 12, 1));
        prevEnd.Should().Be(new DateOnly(2026, 12, 31));
    }
}
