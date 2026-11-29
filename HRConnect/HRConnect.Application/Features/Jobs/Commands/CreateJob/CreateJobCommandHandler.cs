using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Domain.Entities;
using MediatR;
using Microsoft.Extensions.Logging;

namespace HRConnect.Application.Features.Jobs.Commands.CreateJob;

public class CreateJobCommandHandler : IRequestHandler<CreateJobCommand, CreateJobResponse>
{
    private readonly ICompanyUserRepository _companyUserRepository;
    private readonly IJobRepository _jobRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<CreateJobCommandHandler> _logger;

    public CreateJobCommandHandler(
        ICompanyUserRepository companyUserRepository,
        IJobRepository jobRepository,
        IUnitOfWork unitOfWork,
        ILogger<CreateJobCommandHandler> logger)
    {
        _companyUserRepository = companyUserRepository;
        _jobRepository = jobRepository;
        _unitOfWork = unitOfWork;
        _logger = logger;
    }

    public async Task<CreateJobResponse> Handle(CreateJobCommand request, CancellationToken cancellationToken)
    {
        var companyUser = await _companyUserRepository.GetByUserIdAsync(request.UserId, cancellationToken);

        if (companyUser == null)
        {
            throw new ForbiddenException("Tài khoản không thuộc doanh nghiệp nào nên không thể tạo công việc.");
        }

        if (!string.Equals(companyUser.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Tài khoản doanh nghiệp hiện không hoạt động.");
        }

        if (companyUser.Company == null ||
            !string.Equals(companyUser.Company.VerificationStatus, "VERIFIED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Doanh nghiệp phải được xác thực trước khi tạo công việc.");
        }

        var serviceTypeCode = await _jobRepository.GetActiveServiceTypeCodeAsync(
            request.ServiceTypeId, cancellationToken);
        if (serviceTypeCode == null)
        {
            throw new BadRequestException("Loại dịch vụ không tồn tại hoặc đã ngừng hoạt động.");
        }

        var skillIds = request.Skills.Select(x => x.SkillId).Distinct().ToList();
        if (skillIds.Count > 0 && !await _jobRepository.AreSkillsActiveAsync(skillIds, cancellationToken))
        {
            throw new BadRequestException("Một hoặc nhiều kỹ năng không tồn tại hoặc đã ngừng hoạt động.");
        }

        var now = DateTime.UtcNow;
        var jobId = Guid.NewGuid();
        int? maxApplications = null;
        if (request.PostingPackageId.HasValue)
        {
            var package = await _jobRepository.GetPostingPackageByIdAsync(request.PostingPackageId.Value, cancellationToken);
            if (package == null || !package.IsActive)
            {
                // A package switched off by Admin is hidden on the form; the API must refuse it too.
                throw new BadRequestException("Gói đăng tin này đã ngừng bán. Vui lòng chọn gói đăng tin khác.", "JOB_POSTING_PACKAGE_INACTIVE");
            }
            maxApplications = package.MaxApplications;
        }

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

        var job = new Job
        {
            JobId = jobId,
            CompanyId = companyUser.CompanyId,
            ServiceTypeId = request.ServiceTypeId,
            CreatedBy = request.UserId,
            Title = request.Title?.Trim() ?? string.Empty,
            Description = NormalizeOptional(request.Description),
            Benefits = NormalizeOptional(request.Benefits),
            Location = NormalizeOptional(request.Location),
            WorkingTime = NormalizeOptional(request.WorkingTime),
            EmploymentType = NormalizeOptional(request.EmploymentType)?.ToUpperInvariant(),
            SalaryMin = request.SalaryMin,
            SalaryMax = request.SalaryMax,
            SalaryNegotiable = request.SalaryNegotiable,
            SalaryNote = NormalizeOptional(request.SalaryNote),
            MinExperienceYears = request.MinExperienceYears,
            MaxExperienceYears = request.MaxExperienceYears,
            CurrencyCode = request.CurrencyCode.Trim().ToUpperInvariant(),
            Quantity = request.Quantity,
            Status = JobStatuses.Draft,
            PostedAt = null,
            ClosedAt = null,
            CreatedAt = now,
            UpdatedAt = now,
            ConcurrencyToken = Guid.NewGuid(),
            StatusReason = null,
            StatusReasonCode = JobReasonCodes.DraftCreated,
            StatusChangedAt = now,
            SourcingTarget = request.SourcingTarget,
            SourcingPricePerCv = null,
            FeeMultiplier = null,
            WarrantyDays = null,
            PaymentDueDays = null,
            ProposedFeeMultiplier = proposed.FeeMultiplier,
            ProposedWarrantyDays = proposed.WarrantyDays,
            ProposedPaymentDueDays = proposed.PaymentDueDays,
            ProposedPricePerCv = proposed.PricePerCv,
            ProposedFeeNote = proposed.Note,
            PostingPackageId = request.PostingPackageId,
            MaxApplications = maxApplications,
            ApplicationDeadline = JobDates.ToUtc(request.ApplicationDeadline)
        };

        foreach (var requirement in request.Requirements)
        {
            job.JobRequirements.Add(new JobRequirement
            {
                RequirementId = Guid.NewGuid(),
                JobId = jobId,
                RequirementType = requirement.RequirementType.Trim().ToUpperInvariant(),
                Category = NormalizeOptional(requirement.Category),
                Content = requirement.Content.Trim(),
                Weight = requirement.Weight,
                CreatedAt = now,
                UpdatedAt = now
            });
        }


        foreach (var skill in request.Skills)
        {
            job.JobSkills.Add(new JobSkill
            {
                JobId = jobId,
                SkillId = skill.SkillId,
                IsMandatory = skill.IsMandatory,
                Weight = skill.Weight
            });
        }

        job.JobStatusHistories.Add(new JobStatusHistory
        {
            JobStatusHistoryId = Guid.NewGuid(),
            JobId = jobId,
            OldStatus = null,
            NewStatus = JobStatuses.Draft,
            ChangedBy = request.UserId,
            ReasonCode = JobReasonCodes.DraftCreated,
            ReasonText = null,
            ChangedAt = now
        });

        if (request.PostingPackageId.HasValue)
        {
            var package = await _jobRepository.GetPostingPackageByIdAsync(request.PostingPackageId.Value, cancellationToken);
            if (package != null && string.Equals(package.Code, JobPostingPackageCodes.Standard, StringComparison.OrdinalIgnoreCase))
            {
                job.JobPostingFees.Add(new JobPostingFee
                {
                    PostingFeeId = Guid.NewGuid(),
                    JobId = jobId,
                    PackageId = package.PackageId,
                    CompanyId = companyUser.CompanyId,
                    Amount = package.Price > 0 ? package.Price : 1500000m,
                    CurrencyCode = "VND",
                    Status = JobPostingFeeStatuses.Pending,
                    CreatedAt = now,
                    UpdatedAt = now
                });
            }
        }

        // Template usage is statistics only: an unknown or hidden template never blocks creating the job.
        if (request.TemplateId.HasValue &&
            await _jobRepository.TryUseTemplateAsync(request.TemplateId.Value, cancellationToken))
        {
            job.TemplateId = request.TemplateId;
        }

        await _jobRepository.AddAsync(job, cancellationToken);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        _logger.LogInformation(
            "Job draft {JobId} created by UserId {UserId} for CompanyId {CompanyId}.",
            job.JobId,
            request.UserId,
            companyUser.CompanyId);

        return new CreateJobResponse
        {
            Data = new CreateJobData
            {
                JobId = job.JobId,
                CompanyId = job.CompanyId,
                ServiceTypeId = job.ServiceTypeId,
                Title = job.Title,
                Benefits = job.Benefits,
                WorkingTime = job.WorkingTime,
                SalaryNegotiable = job.SalaryNegotiable,
                SalaryNote = job.SalaryNote,
                MinExperienceYears = job.MinExperienceYears,
                MaxExperienceYears = job.MaxExperienceYears,
                Status = job.Status,
                RequirementCount = job.JobRequirements.Count,
                SkillCount = job.JobSkills.Count,
                CreatedAt = job.CreatedAt,
                ConcurrencyToken = job.ConcurrencyToken
            }
        };
    }

    private static string? NormalizeOptional(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
