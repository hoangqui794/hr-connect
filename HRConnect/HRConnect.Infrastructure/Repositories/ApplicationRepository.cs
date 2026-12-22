using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Infrastructure.Persistence;
using HRConnect.Application.Features.Recruitment.Common;
using HRConnect.Application.Features.Candidates.Common;
using HRConnect.Domain.Constants;
using Microsoft.EntityFrameworkCore;
using JobApplication = HRConnect.Domain.Entities.Application;

namespace HRConnect.Infrastructure.Repositories;

public class ApplicationRepository : IApplicationRepository
{
    private readonly ApplicationDbContext _context;

    public ApplicationRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<JobApplication?> GetByCandidateAndJobAsync(Guid candidateId, Guid jobId, CancellationToken cancellationToken = default)
    {
        return await _context.Applications
            .Include(a => a.Attribution)
            .Include(a => a.Submission)
            .FirstOrDefaultAsync(a => (a.CandidateId == candidateId || a.Candidate.MergedIntoCandidateId == candidateId) && a.JobId == jobId, cancellationToken);
    }

    public async Task<JobApplication?> GetByIdAsync(Guid applicationId, CancellationToken cancellationToken = default)
    {
        return await _context.Applications
            .Include(a => a.SourcingDeliveries)
            .Include(a => a.Job)
                .ThenInclude(j => j.Company)
            .Include(a => a.Job)
                .ThenInclude(j => j.ServiceType)
            .Include(a => a.Job)
                .ThenInclude(j => j.JobRequirements)
            .Include(a => a.Job)
                .ThenInclude(j => j.JobSkills)
                    .ThenInclude(js => js.Skill)
            .Include(a => a.ReplacementSlot)
            .Include(a => a.Candidate)
                .ThenInclude(c => c.MergedIntoCandidate)
            .Include(a => a.Interviews)
                .ThenInclude(i => i.InterviewStatusHistories)
            .Include(a => a.Offers)
            .Include(a => a.Attribution)
                .ThenInclude(attribution => attribution!.Affiliate)
            .Include(a => a.Submission)
            .Include(a => a.ApplicationStatusHistories)
            .FirstOrDefaultAsync(a => a.ApplicationId == applicationId, cancellationToken);
    }

    public async Task<JobApplication?> GetByIdWithDetailsAsync(Guid applicationId, CancellationToken cancellationToken = default)
    {
        return await _context.Applications
            .AsNoTracking()
            .Include(a => a.Job)
                .ThenInclude(j => j.Company)
            .Include(a => a.Candidate)
                .ThenInclude(c => c.MergedIntoCandidate)
            .Include(a => a.Submission)
                .ThenInclude(s => s!.CandidateCv)
            .Include(a => a.AiMatchResults)
            .Include(a => a.Offers)
            .Include(a => a.Placement)
            .FirstOrDefaultAsync(a => a.ApplicationId == applicationId, cancellationToken);
    }

    public async Task<(IReadOnlyList<JobApplication> Items, int TotalCount)> GetCandidateApplicationsAsync(
        Guid candidateId,
        string? status,
        Guid? jobId,
        DateTime? fromDate,
        DateTime? toDate,
        int page,
        int pageSize,
        CancellationToken cancellationToken = default) =>
        await GetCandidateApplicationsFilteredAsync(
            candidateId, status, jobId, fromDate, toDate, null, null, page, pageSize, cancellationToken);

    public async Task<(IReadOnlyList<JobApplication> Items, int TotalCount)> GetCandidateApplicationsFilteredAsync(
        Guid candidateId,
        string? status,
        Guid? jobId,
        DateTime? fromDate,
        DateTime? toDate,
        string? search,
        string? submissionSource,
        int page,
        int pageSize,
        CancellationToken cancellationToken = default)
    {
        var query = _context.Applications
            .AsNoTracking()
            .Where(a => a.CandidateId == candidateId || a.Candidate.MergedIntoCandidateId == candidateId);

        if (!string.IsNullOrWhiteSpace(status))
        {
            var displayGroup = status.Trim().ToUpperInvariant();
            var internalStatuses = CandidateApplicationDisplayStatusMapper
                .GetInternalStatuses(displayGroup)
                .ToArray();
            query = query.Where(a => internalStatuses.Contains(a.Status));
            if (displayGroup == "OFFER")
            {
                query = query.Where(a => a.Offers.Any(offer => offer.Status == OfferStates.Sent));
            }
            else if (displayGroup == "IN_REVIEW")
            {
                query = query.Where(a =>
                    a.Status != ApplicationStates.OfferPending ||
                    !a.Offers.Any(offer => offer.Status == OfferStates.Sent));
            }
            else if (displayGroup == "HIRED")
            {
                query = query.Where(a => a.Placement == null || a.Placement.Status != PlacementStates.LeftDuringWarranty);
            }
            else if (displayGroup == "ENDED")
            {
                query = query.Where(a => a.Status == ApplicationStates.Closed ||
                    (a.Placement != null && a.Placement.Status == PlacementStates.LeftDuringWarranty));
            }
        }

        if (jobId.HasValue && jobId.Value != Guid.Empty)
        {
            query = query.Where(a => a.JobId == jobId.Value);
        }

        if (fromDate.HasValue)
        {
            query = query.Where(a => a.AppliedAt >= fromDate.Value);
        }

        if (toDate.HasValue)
        {
            query = query.Where(a => a.AppliedAt <= toDate.Value);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var pattern = $"%{search.Trim()}%";
            query = query.Where(a => EF.Functions.ILike(a.Job.Title, pattern) ||
                                     EF.Functions.ILike(a.Job.Company.CompanyName, pattern));
        }

        if (!string.IsNullOrWhiteSpace(submissionSource))
        {
            query = query.Where(a => a.Submission != null && a.Submission.Source == submissionSource);
        }

        var totalCount = await query.CountAsync(cancellationToken);

        var items = await query
            .Include(a => a.Job)
                .ThenInclude(j => j.Company)
            .Include(a => a.Job)
                .ThenInclude(j => j.ServiceType)
            .Include(a => a.Submission)
                .ThenInclude(s => s!.CandidateCv)
            .Include(a => a.AiMatchResults)
            .Include(a => a.Offers)
            .Include(a => a.Placement)
            .OrderByDescending(a => a.AppliedAt)
            .ThenByDescending(a => a.ApplicationId)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(cancellationToken);

        return (items, totalCount);
    }

    public async Task<(IReadOnlyList<JobApplication> Items, int TotalCount)> GetRecruitmentApplicationsAsync(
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
        string? serviceTypeCode = null)
    {
        var query = FilterRecruitmentApplications(companyId, jobId, status, candidateName, fromDate, toDate, serviceTypeCode);

        var totalCount = await query.CountAsync(cancellationToken);

        var scoreDescending = !string.Equals(sortDirection?.Trim(), "ASC", StringComparison.OrdinalIgnoreCase);
        var orderedQuery = string.Equals(sortBy?.Trim(), "AI_MATCH_SCORE", StringComparison.OrdinalIgnoreCase)
            ? scoreDescending
                ? query.OrderByDescending(a => a.AiMatchResults
                    .OrderByDescending(result => result.AttemptNo)
                    .Select(result => result.MatchScore)
                    .FirstOrDefault())
                    .ThenByDescending(a => a.AppliedAt)
                : query.OrderBy(a => a.AiMatchResults
                    .OrderByDescending(result => result.AttemptNo)
                    .Select(result => result.MatchScore)
                    .FirstOrDefault())
                    .ThenByDescending(a => a.AppliedAt)
            : query.OrderByDescending(a => a.AppliedAt);

        var items = await orderedQuery
            .Include(a => a.Job)
                .ThenInclude(j => j.Company)
            .Include(a => a.Job)
                .ThenInclude(j => j.ServiceType)
            .Include(a => a.ReplacementSlot)
            .Include(a => a.Candidate)
                .ThenInclude(c => c.MergedIntoCandidate)
            .Include(a => a.Interviews)
            .Include(a => a.Offers)
            .Include(a => a.AiMatchResults)
            .Include(a => a.Submission)
                .ThenInclude(s => s!.CandidateCv)
            .Include(a => a.SourcingDeliveries)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .AsSplitQuery()
            .ToListAsync(cancellationToken);

        return (items, totalCount);
    }

    /// <summary>
    /// The one filter behind the recruitment list and its counts, so a count never includes an
    /// application the same caller could not see in the list (Client visibility, MF-03).
    /// </summary>
    private IQueryable<JobApplication> FilterRecruitmentApplications(
        Guid? companyId,
        Guid? jobId,
        string? status,
        string? candidateName,
        DateTime? fromDate,
        DateTime? toDate,
        string? serviceTypeCode)
    {
        var query = _context.Applications.AsNoTracking();

        if (companyId.HasValue && companyId.Value != Guid.Empty)
        {
            // Company-scoped listing is the Client view: hide platform-screened applications
            // until Internal HR shortlists them (MF-03).
            query = query
                .Where(a => a.Job.CompanyId == companyId.Value)
                .Where(ClientVisibilityPolicy.IsVisibleToClientExpression);
        }

        if (jobId.HasValue && jobId.Value != Guid.Empty)
        {
            query = query.Where(a => a.JobId == jobId.Value);
        }

        if (!string.IsNullOrWhiteSpace(status))
        {
            // One status, or several separated by commas (the Client stage strip groups e.g. BACKUP,REJECTED).
            var statuses = status.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(s => s.ToUpperInvariant())
                .Distinct()
                .ToList();
            query = statuses.Count == 1
                ? query.Where(a => a.Status == statuses[0])
                : query.Where(a => statuses.Contains(a.Status));
        }

        if (!string.IsNullOrWhiteSpace(serviceTypeCode))
        {
            // One code, or several separated by commas (the Internal HR screening queue asks for
            // HEADHUNT_COD,CV_SOURCING because CV_APPLICATION is screened by the Client).
            var codes = serviceTypeCode.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(s => s.ToUpperInvariant())
                .Distinct()
                .ToList();
            query = codes.Count == 1
                ? query.Where(a => a.Job.ServiceType != null && a.Job.ServiceType.Code == codes[0])
                : query.Where(a => a.Job.ServiceType != null && codes.Contains(a.Job.ServiceType.Code));
        }

        if (!string.IsNullOrWhiteSpace(candidateName))
        {
            var pattern = $"%{candidateName.Trim()}%";
            query = query.Where(a => EF.Functions.ILike(a.Candidate.FullName, pattern)
                || (a.Candidate.Email != null && EF.Functions.ILike(a.Candidate.Email, pattern)));
        }

        if (fromDate.HasValue)
        {
            query = query.Where(a => a.AppliedAt >= fromDate.Value);
        }

        if (toDate.HasValue)
        {
            query = query.Where(a => a.AppliedAt <= toDate.Value);
        }

        return query;
    }

    public async Task<IReadOnlyDictionary<string, int>> CountRecruitmentApplicationsAsync(
        Guid? companyId,
        Guid? jobId,
        string? status,
        string? candidateName,
        string? serviceTypeCode,
        RecruitmentCountGroup groupBy,
        CancellationToken cancellationToken = default)
    {
        var query = FilterRecruitmentApplications(companyId, jobId, status, candidateName, null, null, serviceTypeCode);

        var rows = groupBy == RecruitmentCountGroup.Job
            ? await query.GroupBy(a => a.JobId)
                .Select(g => new { Key = g.Key.ToString(), Count = g.Count() })
                .ToListAsync(cancellationToken)
            : await query.GroupBy(a => a.Status)
                .Select(g => new { Key = g.Key, Count = g.Count() })
                .ToListAsync(cancellationToken);

        return rows.ToDictionary(r => r.Key, r => r.Count);
    }

    public async Task<JobApplication?> GetRecruitmentApplicationDetailAsync(Guid applicationId, CancellationToken cancellationToken = default)
    {
        return await _context.Applications
            .AsNoTracking()
            .Include(a => a.SourcingDeliveries)
            .Include(a => a.Job)
                .ThenInclude(j => j.Company)
                    .ThenInclude(c => c!.CompanyUser)
                        .ThenInclude(cu => cu!.User)
            .Include(a => a.Job)
                .ThenInclude(j => j.ServiceType)
            .Include(a => a.Job)
                .ThenInclude(j => j.JobRequirements)
            .Include(a => a.Job)
                .ThenInclude(j => j.JobSkills)
                    .ThenInclude(js => js.Skill)
            .Include(a => a.Candidate)
                .ThenInclude(c => c.MergedIntoCandidate)
            .Include(a => a.Submission)
                .ThenInclude(s => s!.CandidateCv)
            .Include(a => a.AiMatchResults)
            .Include(a => a.ApplicationStatusHistories)
            .Include(a => a.Interviews)
                .ThenInclude(i => i.InterviewParticipants)
            .Include(a => a.Interviews)
                .ThenInclude(i => i.CreatedByNavigation)
            .Include(a => a.Interviews)
                .ThenInclude(i => i.RecordedByNavigation)
            .Include(a => a.Offers)
                .ThenInclude(o => o.CreatedByNavigation)
            .Include(a => a.Placement)
                .ThenInclude(p => p!.ConfirmedByNavigation)
            .Include(a => a.Placement)
                .ThenInclude(p => p!.ReplacementSlot)
            .AsSplitQuery()
            .FirstOrDefaultAsync(a => a.ApplicationId == applicationId, cancellationToken);
    }

    public async Task<JobApplication?> GetApplicationTimelineDataAsync(Guid applicationId, CancellationToken cancellationToken = default)
    {
        return await _context.Applications
            .AsNoTracking()
            .Include(a => a.SourcingDeliveries)
            .Include(a => a.Job)
                .ThenInclude(j => j.Company)
            .Include(a => a.Job)
                .ThenInclude(j => j.ServiceType)
            .Include(a => a.Candidate)
                .ThenInclude(c => c.MergedIntoCandidate)
            .Include(a => a.ApplicationStatusHistories)
                .ThenInclude(h => h.ChangedByNavigation)
            .Include(a => a.Interviews)
                .ThenInclude(i => i.InterviewStatusHistories)
                    .ThenInclude(h => h.ChangedByNavigation)
            .Include(a => a.Interviews)
                .ThenInclude(i => i.CreatedByNavigation)
            .Include(a => a.Interviews)
                .ThenInclude(i => i.RecordedByNavigation)
            .Include(a => a.Offers)
                .ThenInclude(o => o.CreatedByNavigation)
            .Include(a => a.Placement)
                .ThenInclude(p => p!.ConfirmedByNavigation)
            .Include(a => a.Submission)
                .ThenInclude(s => s!.Consent)
            .Include(a => a.Submission)
                .ThenInclude(s => s!.SubmittedByNavigation)
                    .ThenInclude(u => u.AffiliateProfile)
            .AsSplitQuery()
            .FirstOrDefaultAsync(a => a.ApplicationId == applicationId, cancellationToken);
    }

    public async Task<bool> ExistsAsync(Guid candidateId, Guid jobId, CancellationToken cancellationToken = default)
    {
        return await _context.Applications
            .AnyAsync(a => (a.CandidateId == candidateId || a.Candidate.MergedIntoCandidateId == candidateId) && a.JobId == jobId, cancellationToken);
    }

    public Task<bool> ExistsForCandidateAndCompanySinceAsync(
        Guid candidateId,
        Guid companyId,
        DateTime sinceUtc,
        CancellationToken cancellationToken = default)
    {
        return _context.Applications
            .AsNoTracking()
            .AnyAsync(application =>
                    (application.CandidateId == candidateId || application.Candidate.MergedIntoCandidateId == candidateId) &&
                    application.Job.CompanyId == companyId &&
                    application.AppliedAt >= sinceUtc,
                cancellationToken);
    }

    public Task<Guid?> GetLatestSubmissionIdForAffiliateAndCompanySinceAsync(
        Guid candidateId,
        Guid companyId,
        Guid affiliateUserId,
        DateTime sinceUtc,
        CancellationToken cancellationToken = default)
    {
        return _context.Applications
            .AsNoTracking()
            .Where(application =>
                (application.CandidateId == candidateId || application.Candidate.MergedIntoCandidateId == candidateId) &&
                application.Job.CompanyId == companyId &&
                application.AppliedAt >= sinceUtc &&
                application.Submission != null &&
                application.Submission.SubmittedBy == affiliateUserId)
            .OrderByDescending(application => application.AppliedAt)
            .Select(application => (Guid?)application.Submission!.SubmissionId)
            .FirstOrDefaultAsync(cancellationToken);
    }

    public async Task AddAsync(JobApplication application, CancellationToken cancellationToken = default)
    {
        await _context.Applications.AddAsync(application, cancellationToken);
    }

    public void Update(JobApplication application)
    {
        var entry = _context.Entry(application);
        if (entry.State == EntityState.Detached)
        {
            _context.Applications.Update(application);
        }
        else
        {
            foreach (var history in application.ApplicationStatusHistories)
            {
                var hEntry = _context.Entry(history);
                if (hEntry.State == EntityState.Detached)
                {
                    hEntry.State = EntityState.Added;
                }
            }
        }
    }
}
