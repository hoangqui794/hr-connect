using JobApplication = HRConnect.Domain.Entities.Application;

namespace HRConnect.Application.Common.Interfaces.Repositories;

public interface IApplicationRepository
{
    Task<JobApplication?> GetByCandidateAndJobAsync(Guid candidateId, Guid jobId, CancellationToken cancellationToken = default);

    Task<JobApplication?> GetByIdAsync(Guid applicationId, CancellationToken cancellationToken = default);

    Task<JobApplication?> GetByIdWithDetailsAsync(Guid applicationId, CancellationToken cancellationToken = default);

    Task<(IReadOnlyList<JobApplication> Items, int TotalCount)> GetCandidateApplicationsAsync(
        Guid candidateId,
        string? status,
        Guid? jobId,
        DateTime? fromDate,
        DateTime? toDate,
        int page,
        int pageSize,
        CancellationToken cancellationToken = default);

    Task<(IReadOnlyList<JobApplication> Items, int TotalCount)> GetCandidateApplicationsFilteredAsync(
        Guid candidateId, string? status, Guid? jobId, DateTime? fromDate, DateTime? toDate,
        string? search, string? submissionSource, int page, int pageSize,
        CancellationToken cancellationToken = default);

    Task<(IReadOnlyList<JobApplication> Items, int TotalCount)> GetRecruitmentApplicationsAsync(
        Guid? companyId,
        Guid? jobId,
        string? status,
        string? candidateName,
        DateTime? fromDate,
        DateTime? toDate,
        int page,
        int pageSize,
        CancellationToken cancellationToken = default,
        string? sortBy = null,
        string? sortDirection = null,
        string? serviceTypeCode = null);

    /// <summary>Application counts under the same filter as <see cref="GetRecruitmentApplicationsAsync"/>, grouped by job or status.</summary>
    Task<IReadOnlyDictionary<string, int>> CountRecruitmentApplicationsAsync(
        Guid? companyId,
        Guid? jobId,
        string? status,
        string? candidateName,
        string? serviceTypeCode,
        RecruitmentCountGroup groupBy,
        CancellationToken cancellationToken = default);

    Task<JobApplication?> GetRecruitmentApplicationDetailAsync(Guid applicationId, CancellationToken cancellationToken = default);

    Task<JobApplication?> GetApplicationTimelineDataAsync(Guid applicationId, CancellationToken cancellationToken = default);

    Task<bool> ExistsAsync(Guid candidateId, Guid jobId, CancellationToken cancellationToken = default);

    Task<bool> ExistsForCandidateAndCompanySinceAsync(
        Guid candidateId,
        Guid companyId,
        DateTime sinceUtc,
        CancellationToken cancellationToken = default);

    Task<Guid?> GetLatestSubmissionIdForAffiliateAndCompanySinceAsync(
        Guid candidateId,
        Guid companyId,
        Guid affiliateUserId,
        DateTime sinceUtc,
        CancellationToken cancellationToken = default);

    Task AddAsync(JobApplication application, CancellationToken cancellationToken = default);

    void Update(JobApplication application);
}
