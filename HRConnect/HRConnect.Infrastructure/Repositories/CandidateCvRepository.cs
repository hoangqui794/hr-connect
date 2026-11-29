using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Domain.Entities;
using HRConnect.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace HRConnect.Infrastructure.Repositories;

public class CandidateCvRepository : ICandidateCvRepository
{
    private readonly ApplicationDbContext _context;

    public CandidateCvRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<CandidateCv?> GetByIdAsync(Guid cvId, CancellationToken cancellationToken = default)
    {
        var tracked = _context.CandidateCvs.Local.FirstOrDefault(cv => cv.CvId == cvId);
        if (tracked != null) return tracked;

        return await _context.CandidateCvs
            .FirstOrDefaultAsync(c => c.CvId == cvId, cancellationToken);
    }

    public async Task<CandidateCv?> GetByCandidateIdAndCvIdAsync(Guid candidateId, Guid cvId, CancellationToken cancellationToken = default)
    {
        return await _context.CandidateCvs
            .FirstOrDefaultAsync(c => (c.CandidateId == candidateId || c.Candidate.MergedIntoCandidateId == candidateId) && c.CvId == cvId, cancellationToken);
    }

    public async Task<CandidateCv?> GetPrimaryByCandidateIdAsync(Guid candidateId, CancellationToken cancellationToken = default)
    {
        return await _context.CandidateCvs
            .FirstOrDefaultAsync(c => (c.CandidateId == candidateId || c.Candidate.MergedIntoCandidateId == candidateId) && c.IsPrimary && c.Status == "ACTIVE", cancellationToken);
    }

    public async Task<List<CandidateCv>> GetByCandidateIdAsync(Guid candidateId, CancellationToken cancellationToken = default)
    {
        return await _context.CandidateCvs
            .AsNoTracking()
            .Where(c => (c.CandidateId == candidateId || c.Candidate.MergedIntoCandidateId == candidateId) &&
                        c.Status == "ACTIVE" &&
                        c.CreationMethod != "AFFILIATE_UPLOAD")
            .OrderByDescending(c => c.IsPrimary)
            .ThenByDescending(c => c.CreatedAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<CandidateCvUsageRecord>> GetPersonalCvUsageAsync(
        Guid candidateId,
        CancellationToken cancellationToken = default)
    {
        return await _context.CandidateCvs
            .AsNoTracking()
            .Where(cv => (cv.CandidateId == candidateId || cv.Candidate.MergedIntoCandidateId == candidateId) &&
                         cv.Status == "ACTIVE" &&
                         cv.CreationMethod != "AFFILIATE_UPLOAD")
            .OrderByDescending(cv => cv.IsPrimary)
            .ThenByDescending(cv => cv.CreatedAt)
            .Select(cv => new CandidateCvUsageRecord(
                cv,
                cv.Submissions.Count,
                cv.Submissions.SelectMany(submission => submission.Applications).Count(),
                cv.Submissions.SelectMany(submission => submission.Applications).Count(app =>
                    app.Status != "CLOSED" && app.Status != "WITHDRAWN" && app.Status != "REJECTED")))
            .ToListAsync(cancellationToken);
    }

    public Task<CandidateCv?> GetAdoptedBySourceCvIdAsync(
        Guid candidateId,
        Guid sourceCvId,
        CancellationToken cancellationToken = default)
    {
        return _context.CandidateCvs.FirstOrDefaultAsync(
            cv => (cv.CandidateId == candidateId || cv.Candidate.MergedIntoCandidateId == candidateId) &&
                  cv.AdoptedFromCvId == sourceCvId &&
                  cv.Status != "DELETED",
            cancellationToken);
    }

    public async Task AddAsync(CandidateCv candidateCv, CancellationToken cancellationToken = default)
    {
        await _context.CandidateCvs.AddAsync(candidateCv, cancellationToken);
    }

    public void Update(CandidateCv candidateCv)
    {
        _context.CandidateCvs.Update(candidateCv);
    }

    public void Delete(CandidateCv candidateCv)
    {
        // Job suggestions are derived from the CV (FK fk_candidate_job_match_cv_owner); drop them with it,
        // otherwise deleting a primary CV after the job-match worker ran fails with HTTP 500.
        var matches = _context.CandidateJobMatches
            .Where(m => m.CandidateId == candidateCv.CandidateId && m.CvId == candidateCv.CvId)
            .ToList();
        _context.CandidateJobMatches.RemoveRange(matches);
        _context.CandidateCvs.Remove(candidateCv);
    }

    public async Task<bool> IsCvInUseAsync(Guid cvId, CancellationToken cancellationToken = default)
    {
        return await _context.Submissions
            .AnyAsync(s => s.CvId == cvId, cancellationToken);
    }
}
