using HRConnect.Domain.Entities;

namespace HRConnect.Application.Features.Candidates.Common;

public static class CandidateOwnershipPolicy
{
    public static Guid? ResolveEffectiveUserId(Candidate? candidate) =>
        candidate?.UserId ?? candidate?.MergedIntoCandidate?.UserId;

    public static Guid ResolveCanonicalCandidateId(Candidate candidate) =>
        candidate.MergedIntoCandidateId ?? candidate.CandidateId;

    public static bool IsOwnedByUser(Candidate? candidate, Guid userId) =>
        userId != Guid.Empty && ResolveEffectiveUserId(candidate) == userId;
}
