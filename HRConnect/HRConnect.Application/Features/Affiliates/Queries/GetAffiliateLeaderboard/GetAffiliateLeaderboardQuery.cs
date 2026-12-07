using System;
using MediatR;

namespace HRConnect.Application.Features.Affiliates.Queries.GetAffiliateLeaderboard;

public record GetAffiliateLeaderboardQuery(
    Guid CurrentUserId,
    string? Period = "MONTH",
    int Limit = 20) : IRequest<AffiliateLeaderboardResponse>;
