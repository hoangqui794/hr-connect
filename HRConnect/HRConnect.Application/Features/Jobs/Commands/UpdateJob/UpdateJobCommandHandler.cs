using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Domain.Entities;
using MediatR;

namespace HRConnect.Application.Features.Jobs.Commands.UpdateJob;

public sealed class UpdateJobCommandHandler : IRequestHandler<UpdateJobCommand, JobActionResponse>
{
    private readonly IJobRepository _jobs; private readonly ICompanyUserRepository _members; private readonly IUnitOfWork _uow;
    public UpdateJobCommandHandler(IJobRepository jobs, ICompanyUserRepository members, IUnitOfWork uow) => (_jobs, _members, _uow) = (jobs, members, uow);

    public async Task<JobActionResponse> Handle(UpdateJobCommand request, CancellationToken ct)
    {
        var job = await JobHandlerGuards.GetOwnedJobAsync(_jobs, _members, request.JobId, request.UserId, ct);
        JobTransitions.RequireCurrentToken(job, request.ConcurrencyToken);
        JobHandlerGuards.RequireStatus(job, JobStatuses.Draft, JobStatuses.Rejected);

        var isChangingServiceType = job.ServiceTypeId != request.ServiceTypeId;
        if (isChangingServiceType)
        {
            if (!string.Equals(job.Status, JobStatuses.Draft, StringComparison.OrdinalIgnoreCase))
            {
                throw new ConflictException(
                    "Chỉ được thay đổi loại dịch vụ khi Job đang ở trạng thái DRAFT.");
            }

            if (await _jobs.HasSubmissionsOrApplicationsAsync(job.JobId, ct))
            {
                throw new ConflictException(
                    "Không thể thay đổi loại dịch vụ vì Job đã có hồ sơ ứng tuyển hoặc lượt giới thiệu.");
            }
        }

        var serviceTypeCode = await _jobs.GetActiveServiceTypeCodeAsync(request.ServiceTypeId, ct);
        if (serviceTypeCode == null)
            throw new BadRequestException("Loại dịch vụ không tồn tại hoặc đã ngừng hoạt động.");
        var skillIds = request.Skills.Select(x => x.SkillId).Distinct().ToList();
        if (skillIds.Count > 0 && !await _jobs.AreSkillsActiveAsync(skillIds, ct))
            throw new BadRequestException("Một hoặc nhiều kỹ năng không tồn tại hoặc đã ngừng hoạt động.");
        var now = DateTime.UtcNow;
        job.ServiceTypeId = request.ServiceTypeId; job.Title = request.Title?.Trim() ?? string.Empty;
        job.Description = Normalize(request.Description); job.Benefits = Normalize(request.Benefits); job.Location = Normalize(request.Location); job.WorkingTime = Normalize(request.WorkingTime);
        job.EmploymentType = Normalize(request.EmploymentType)?.ToUpperInvariant();
        job.SalaryMin = request.SalaryMin; job.SalaryMax = request.SalaryMax;
        job.SalaryNegotiable = request.SalaryNegotiable; job.SalaryNote = Normalize(request.SalaryNote);
        job.MinExperienceYears = request.MinExperienceYears; job.MaxExperienceYears = request.MaxExperienceYears;
        job.CurrencyCode = request.CurrencyCode.Trim().ToUpperInvariant(); job.Quantity = request.Quantity;
        // The flat fields are the documented fallback for clients that still send them instead of ProposedTerms;
        // this is the one place allowed to read them.
#pragma warning disable CS0618
        var proposed = CommercialTermsHelper.ResolveProposedTerms(
            serviceTypeCode,
            request.ProposedTerms,
            request.FeeMultiplier,
            request.WarrantyDays,
            request.PaymentDueDays,
            request.SourcingPricePerCv);
#pragma warning restore CS0618

        job.SourcingTarget = request.SourcingTarget;
        job.ProposedFeeMultiplier = proposed.FeeMultiplier;
        job.ProposedWarrantyDays = proposed.WarrantyDays;
        job.ProposedPaymentDueDays = proposed.PaymentDueDays;
        job.ProposedPricePerCv = proposed.PricePerCv;
        job.ProposedFeeNote = proposed.Note;
        var existingFee = await _jobs.GetPostingFeeByJobIdAsync(job.JobId, ct)
            ?? job.JobPostingFees?.OrderByDescending(x => x.CreatedAt).FirstOrDefault();

        if (!string.Equals(serviceTypeCode, ServiceTypeCodes.CvApplication, StringComparison.OrdinalIgnoreCase))
        {
            job.PostingPackageId = null;
            job.PostingPackage = null;
            job.MaxApplications = null;
            if (existingFee != null &&
                (existingFee.Status == JobPostingFeeStatuses.Pending ||
                 string.Equals(existingFee.PaymentReference, "FREE_TIER", StringComparison.OrdinalIgnoreCase)))
            {
                existingFee.Status = JobPostingFeeStatuses.Cancelled;
                existingFee.PaidAt = null;
                existingFee.PaymentReference = null;
                existingFee.UpdatedAt = now;
            }
        }
        else if (job.PostingPackageId != request.PostingPackageId)
        {
            job.PostingPackageId = request.PostingPackageId;
            JobPostingPackage? pkg = null;
            if (request.PostingPackageId.HasValue)
            {
                pkg = await _jobs.GetPostingPackageByIdAsync(request.PostingPackageId.Value, ct);
                if (pkg == null || !pkg.IsActive)
                {
                    throw new BadRequestException("Gói đăng tin này đã ngừng bán. Vui lòng chọn gói đăng tin khác.", "JOB_POSTING_PACKAGE_INACTIVE");
                }
                job.PostingPackage = pkg;
                job.MaxApplications = pkg?.MaxApplications;
            }
            else
            {
                job.PostingPackage = null;
                job.MaxApplications = null;
            }

            if (existingFee != null &&
                (existingFee.Status == JobPostingFeeStatuses.Pending ||
                 existingFee.Status == JobPostingFeeStatuses.Cancelled ||
                 string.Equals(existingFee.PaymentReference, "FREE_TIER", StringComparison.OrdinalIgnoreCase)))
            {
                if (pkg != null && string.Equals(pkg.Code, JobPostingPackageCodes.Standard, StringComparison.OrdinalIgnoreCase))
                {
                    existingFee.PackageId = pkg.PackageId;
                    existingFee.Package = pkg;
                    existingFee.Amount = pkg.Price > 0 ? pkg.Price : 1500000m;
                    existingFee.Status = JobPostingFeeStatuses.Pending;
                    existingFee.PaidAt = null;
                    existingFee.PaymentReference = null;
                    existingFee.RecordedBy = null;
                    existingFee.ActivatedAt = null;
                    existingFee.ExpiresAt = null;
                    existingFee.UpdatedAt = now;
                }
                else
                {
                    if (pkg != null)
                    {
                        existingFee.PackageId = pkg.PackageId;
                        existingFee.Package = pkg;
                    }
                    existingFee.Amount = 0m;
                    existingFee.Status = JobPostingFeeStatuses.Cancelled;
                    existingFee.PaidAt = null;
                    existingFee.PaymentReference = null;
                    existingFee.RecordedBy = null;
                    existingFee.ActivatedAt = null;
                    existingFee.ExpiresAt = null;
                    existingFee.UpdatedAt = now;
                }
            }
        }
        job.ApplicationDeadline = JobDates.ToUtc(request.ApplicationDeadline);
        job.UpdatedAt = now; job.ConcurrencyToken = Guid.NewGuid(); job.StatusReason = null;
        var existingRequirements = job.JobRequirements.OrderBy(item => item.CreatedAt).ToList();
        for (var index = 0; index < request.Requirements.Count; index++)
        {
            var item = request.Requirements[index];
            if (index < existingRequirements.Count)
            {
                var existing = existingRequirements[index];
                existing.RequirementType = item.RequirementType.Trim().ToUpperInvariant();
                existing.Category = Normalize(item.Category);
                existing.Content = item.Content.Trim();
                existing.Weight = item.Weight;
                existing.UpdatedAt = now;
                continue;
            }

            // RequirementId is left unset on purpose: the key is database-generated, and a
            // preset key on a child added to a tracked Job makes EF issue UPDATE instead of
            // INSERT, which fails with a concurrency conflict.
            job.JobRequirements.Add(new JobRequirement
            {
                JobId = job.JobId,
                RequirementType = item.RequirementType.Trim().ToUpperInvariant(),
                Category = Normalize(item.Category),
                Content = item.Content.Trim(),
                Weight = item.Weight,
                CreatedAt = now,
                UpdatedAt = now
            });
        }

        foreach (var removedRequirement in existingRequirements.Skip(request.Requirements.Count))
            job.JobRequirements.Remove(removedRequirement);
        var requestedSkills = request.Skills.ToDictionary(item => item.SkillId);
        var removedSkills = job.JobSkills
            .Where(existing => !requestedSkills.ContainsKey(existing.SkillId))
            .ToList();
        foreach (var removedSkill in removedSkills)
            job.JobSkills.Remove(removedSkill);

        foreach (var item in request.Skills)
        {
            var existingSkill = job.JobSkills.FirstOrDefault(existing => existing.SkillId == item.SkillId);
            if (existingSkill != null)
            {
                existingSkill.IsMandatory = item.IsMandatory;
                existingSkill.Weight = item.Weight;
                continue;
            }

            job.JobSkills.Add(new JobSkill
            {
                JobId = job.JobId,
                SkillId = item.SkillId,
                IsMandatory = item.IsMandatory,
                Weight = item.Weight
            });
        }
        await _uow.SaveChangesAsync(ct);
        return new(true, "Cập nhật công việc thành công.", JobDto.From(job));
    }
    private static string? Normalize(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
