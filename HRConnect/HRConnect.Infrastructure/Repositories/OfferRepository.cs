using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using HRConnect.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace HRConnect.Infrastructure.Repositories;

public class OfferRepository : IOfferRepository
{
    private readonly ApplicationDbContext _context;

    public OfferRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<(IReadOnlyList<Offer> Items, int TotalCount)> GetOffersAsync(
        Guid? companyId,
        Guid? candidateUserId,
        Guid? jobId,
        Guid? applicationId,
        Guid? candidateId,
        string? status,
        string? keyword,
        bool hideDraftForCandidate,
        int page,
        int pageSize,
        CancellationToken cancellationToken = default)
    {
        var query = _context.Offers.AsNoTracking();

        if (companyId.HasValue && companyId.Value != Guid.Empty)
        {
            query = query.Where(o => o.Application.Job.CompanyId == companyId.Value);
        }

        if (candidateUserId.HasValue && candidateUserId.Value != Guid.Empty)
        {
            query = query.Where(o =>
                o.Application.Candidate.UserId == candidateUserId.Value ||
                (o.Application.Candidate.MergedIntoCandidate != null &&
                 o.Application.Candidate.MergedIntoCandidate.UserId == candidateUserId.Value));
        }

        if (jobId.HasValue && jobId.Value != Guid.Empty)
        {
            query = query.Where(o => o.Application.JobId == jobId.Value);
        }

        if (applicationId.HasValue && applicationId.Value != Guid.Empty)
        {
            query = query.Where(o => o.ApplicationId == applicationId.Value);
        }

        if (candidateId.HasValue && candidateId.Value != Guid.Empty)
        {
            query = query.Where(o =>
                o.Application.CandidateId == candidateId.Value ||
                o.Application.Candidate.MergedIntoCandidateId == candidateId.Value);
        }

        if (hideDraftForCandidate)
        {
            query = query.Where(o => o.Status != "DRAFT" && o.Status != "PENDING_APPROVAL" && o.Status != "REJECTED");
        }

        if (!string.IsNullOrWhiteSpace(status))
        {
            var normalizedStatus = status.Trim().ToUpperInvariant();
            query = query.Where(o => o.Status == normalizedStatus);
        }

        if (!string.IsNullOrWhiteSpace(keyword))
        {
            var pattern = $"%{keyword.Trim()}%";
            query = query.Where(o =>
                EF.Functions.ILike(o.Application.Job.Title, pattern) ||
                EF.Functions.ILike(o.Application.Submission != null
                    ? o.Application.Submission.SubmittedFullName
                    : o.Application.Candidate.FullName, pattern));
        }

        var totalCount = await query.CountAsync(cancellationToken);

        var items = await query
            .Include(o => o.Application)
                .ThenInclude(a => a.Job)
                    .ThenInclude(j => j.Company)
            .Include(o => o.Application)
                .ThenInclude(a => a.Job)
                    .ThenInclude(j => j.ServiceType)
            .Include(o => o.Application)
                .ThenInclude(a => a.Candidate)
                    .ThenInclude(c => c.User)
            .Include(o => o.Application)
                .ThenInclude(a => a.Candidate)
                    .ThenInclude(c => c.MergedIntoCandidate)
            .Include(o => o.Application)
                .ThenInclude(a => a.Submission)
            .Include(o => o.CreatedByNavigation)
            .OrderByDescending(o => o.CreatedAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .AsSplitQuery()
            .ToListAsync(cancellationToken);

        return (items, totalCount);
    }

    public async Task<Offer?> GetByIdAsync(Guid offerId, CancellationToken cancellationToken = default)
    {
        return await _context.Offers
            .FirstOrDefaultAsync(o => o.OfferId == offerId, cancellationToken);
    }

    public async Task<Offer?> GetByIdWithDetailsAsync(Guid offerId, CancellationToken cancellationToken = default)
    {
        return await _context.Offers
            .AsNoTracking()
            .Include(o => o.Application)
                .ThenInclude(a => a.Job)
                    .ThenInclude(j => j.Company)
            .Include(o => o.Application)
                .ThenInclude(a => a.Job)
                    .ThenInclude(j => j.ServiceType)
            .Include(o => o.Application)
                .ThenInclude(a => a.Candidate)
                    .ThenInclude(c => c.User)
            .Include(o => o.Application)
                .ThenInclude(a => a.Candidate)
                    .ThenInclude(c => c.MergedIntoCandidate)
            .Include(o => o.Application)
                .ThenInclude(a => a.Submission)
            .Include(o => o.CreatedByNavigation)
            .Include(o => o.OfferApprovals)
                .ThenInclude(oa => oa.User)
            .Include(o => o.Placements)
            .AsSplitQuery()
            .FirstOrDefaultAsync(o => o.OfferId == offerId, cancellationToken);
    }

    public async Task<IReadOnlyList<Offer>> GetByApplicationIdAsync(Guid applicationId, CancellationToken cancellationToken = default)
    {
        return await _context.Offers
            .Where(o => o.ApplicationId == applicationId)
            .OrderByDescending(o => o.OfferVersion)
            .ToListAsync(cancellationToken);
    }

    public async Task<Offer?> GetByIdWithApplicationAsync(Guid offerId, CancellationToken cancellationToken = default)
    {
        return await _context.Offers
            .Include(o => o.Application)
                .ThenInclude(a => a.Job)
                    .ThenInclude(j => j.Company)
            .Include(o => o.Application)
                .ThenInclude(a => a.Job)
                    .ThenInclude(j => j.ServiceType)
            .Include(o => o.Application)
                .ThenInclude(a => a.Candidate)
                    .ThenInclude(c => c.User)
            .Include(o => o.Application)
                .ThenInclude(a => a.Candidate)
                    .ThenInclude(c => c.MergedIntoCandidate)
            .FirstOrDefaultAsync(o => o.OfferId == offerId, cancellationToken);
    }

    public async Task<IReadOnlyList<Offer>> GetCandidateOffersForAcceptanceAsync(
        Guid candidateId,
        Guid excludeOfferId,
        CancellationToken cancellationToken = default)
    {
        return await _context.Offers
            .Include(o => o.Application)
                .ThenInclude(a => a.Job)
                    .ThenInclude(j => j.Company)
            .Include(o => o.Application)
                .ThenInclude(a => a.Candidate)
                    .ThenInclude(c => c.MergedIntoCandidate)
            .Include(o => o.Application)
                .ThenInclude(a => a.Placement)
            .Where(o =>
                (o.Application.CandidateId == candidateId ||
                 o.Application.Candidate.MergedIntoCandidateId == candidateId) &&
                o.OfferId != excludeOfferId &&
                o.Application.Job.EmploymentType == EmploymentTypes.FullTime &&
                (o.Status == OfferStates.Sent || o.Status == OfferStates.Accepted))
            .OrderByDescending(o => o.UpdatedAt)
            .AsSplitQuery()
            .ToListAsync(cancellationToken);
    }

    public async Task AddAsync(Offer offer, CancellationToken cancellationToken = default)
    {
        await _context.Offers.AddAsync(offer, cancellationToken);
    }

    public void Update(Offer offer)
    {
        var entry = _context.Entry(offer);
        if (entry.State == EntityState.Detached)
        {
            _context.Offers.Update(offer);
        }
    }
}
