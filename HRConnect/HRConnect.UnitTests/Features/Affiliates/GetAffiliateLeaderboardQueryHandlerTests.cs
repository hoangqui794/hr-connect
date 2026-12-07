using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Affiliates.Queries.GetAffiliateLeaderboard;
using HRConnect.Domain.Entities;
using Moq;
using Xunit;

namespace HRConnect.UnitTests.Features.Affiliates;

public class GetAffiliateLeaderboardQueryHandlerTests
{
    private readonly Mock<IAffiliatePerformanceRepository> _repoMock = new();
    private readonly Mock<IAdminBusinessSettings> _settingsMock = new();

    public GetAffiliateLeaderboardQueryHandlerTests()
    {
        _settingsMock.Setup(s => s.GetDecimalAsync(BusinessSettingKeys.AffiliateTierSilverBonusPercent, It.IsAny<CancellationToken>()))
            .ReturnsAsync(2m);
        _settingsMock.Setup(s => s.GetDecimalAsync(BusinessSettingKeys.AffiliateTierGoldBonusPercent, It.IsAny<CancellationToken>()))
            .ReturnsAsync(5m);
    }

    [Fact]
    public async Task Handle_OrdersByTierQualityAndPlacements_AndMarksCurrentUser()
    {
        var currentUserId = Guid.NewGuid();
        var goldTop = CreateEntry(Guid.NewGuid(), "Nguyễn Hoàng Anh", "EXCELLENT", 4.8m, 10, 18, 0.56m);
        var goldSecond = CreateEntry(Guid.NewGuid(), "Trần Minh Thư", "EXCELLENT", 4.5m, 7, 15, 0.47m);
        var silver = CreateEntry(currentUserId, "Lê Quang Huy", "GOOD", 3.6m, 5, 14, 0.36m);
        var bronze = CreateEntry(Guid.NewGuid(), "Phạm Bảo Ngọc", "AVERAGE", 2.4m, 2, 10, 0.20m);

        _repoMock.Setup(r => r.GetLeaderboardSnapshotsAsync(It.IsAny<DateOnly>(), It.IsAny<DateOnly>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<(AffiliateProfile, AffiliatePerformance?)> { bronze, silver, goldSecond, goldTop });

        var handler = new GetAffiliateLeaderboardQueryHandler(_repoMock.Object, _settingsMock.Object);

        var response = await handler.Handle(new GetAffiliateLeaderboardQuery(currentUserId, "MONTH", 20), CancellationToken.None);

        response.Success.Should().BeTrue();
        response.Data.Should().NotBeNull();
        response.Data!.TotalRankedAffiliates.Should().Be(4);
        response.Data.Items.Should().HaveCount(4);

        response.Data.Items[0].Rank.Should().Be(1);
        response.Data.Items[0].DisplayName.Should().Be("Nguyễn Hoàng Anh");
        response.Data.Items[0].TierCode.Should().Be("GOLD");
        response.Data.Items[0].TierBonusPercent.Should().Be(5m);
        response.Data.Items[0].IsCurrentUser.Should().BeFalse();

        response.Data.Items[1].Rank.Should().Be(2);
        response.Data.Items[1].DisplayName.Should().Be("Trần Minh Thư");
        response.Data.Items[1].TierCode.Should().Be("GOLD");

        response.Data.Items[2].Rank.Should().Be(3);
        response.Data.Items[2].DisplayName.Should().Be("Lê Quang Huy");
        response.Data.Items[2].TierCode.Should().Be("SILVER");
        response.Data.Items[2].TierBonusPercent.Should().Be(2m);
        response.Data.Items[2].IsCurrentUser.Should().BeTrue();

        response.Data.Items[3].Rank.Should().Be(4);
        response.Data.Items[3].TierCode.Should().Be("BRONZE");
        response.Data.Items[3].TierBonusPercent.Should().Be(0m);

        response.Data.CurrentUserEntry.Should().NotBeNull();
        response.Data.CurrentUserEntry!.Rank.Should().Be(3);
        response.Data.CurrentUserEntry.IsCurrentUser.Should().BeTrue();
    }

    [Fact]
    public async Task Handle_WhenCurrentUserOutsideLimit_StillPopulatesCurrentUserEntry()
    {
        var currentUserId = Guid.NewGuid();
        var entries = new List<(AffiliateProfile, AffiliatePerformance?)>
        {
            CreateEntry(Guid.NewGuid(), "Top 1", "EXCELLENT", 4.9m, 12, 20, 0.6m),
            CreateEntry(Guid.NewGuid(), "Top 2", "EXCELLENT", 4.4m, 8, 16, 0.5m),
            CreateEntry(currentUserId, "Current User", "NEW", null, 0, 1, 0m),
        };

        _repoMock.Setup(r => r.GetLeaderboardSnapshotsAsync(It.IsAny<DateOnly>(), It.IsAny<DateOnly>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(entries);

        var handler = new GetAffiliateLeaderboardQueryHandler(_repoMock.Object, _settingsMock.Object);

        var response = await handler.Handle(new GetAffiliateLeaderboardQuery(currentUserId, "QUARTER", 2), CancellationToken.None);

        response.Data!.Period.Should().Be("QUARTER");
        response.Data.TotalRankedAffiliates.Should().Be(3);
        response.Data.Items.Should().HaveCount(2);
        response.Data.CurrentUserEntry.Should().NotBeNull();
        response.Data.CurrentUserEntry!.Rank.Should().Be(3);
        response.Data.CurrentUserEntry.DisplayName.Should().Be("Current User");
        response.Data.CurrentUserEntry.TierCode.Should().Be("BRONZE");
    }

    [Fact]
    public async Task Handle_WhenNoSnapshotsExistForRequestedPeriod_ReturnsEmptyLeaderboard()
    {
        _repoMock.Setup(r => r.GetLeaderboardSnapshotsAsync(It.IsAny<DateOnly>(), It.IsAny<DateOnly>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<(AffiliateProfile, AffiliatePerformance?)>());

        var handler = new GetAffiliateLeaderboardQueryHandler(_repoMock.Object, _settingsMock.Object);

        var response = await handler.Handle(new GetAffiliateLeaderboardQuery(Guid.NewGuid(), "YEAR", 20), CancellationToken.None);

        response.Success.Should().BeTrue();
        response.Data!.Period.Should().Be("YEAR");
        response.Data.TotalRankedAffiliates.Should().Be(0);
        response.Data.Items.Should().BeEmpty();
        response.Data.CurrentUserEntry.Should().BeNull();
    }

    private static (AffiliateProfile, AffiliatePerformance?) CreateEntry(
        Guid userId,
        string displayName,
        string ratingLabel,
        decimal? qualityRating,
        int placements,
        int submissions,
        decimal? hireRate)
    {
        var affiliateId = Guid.NewGuid();
        var profile = new AffiliateProfile
        {
            AffiliateId = affiliateId,
            UserId = userId,
            DisplayName = displayName,
            Status = "ACTIVE"
        };
        var snapshot = new AffiliatePerformance
        {
            AffiliatePerformanceId = Guid.NewGuid(),
            AffiliateId = affiliateId,
            QualityRating = qualityRating,
            RatingLabel = ratingLabel,
            TotalPlacements = placements,
            TotalSubmissions = submissions,
            SubmissionToHireRate = hireRate
        };
        return (profile, snapshot);
    }
}
