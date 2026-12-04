using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Application.Features.SubmissionConsents.Common;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using MediatR;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using JobApplication = HRConnect.Domain.Entities.Application;

namespace HRConnect.Application.Features.Affiliates.Commands.SubmitCandidate;

public class SubmitCandidateCommandHandler : IRequestHandler<SubmitCandidateCommand, SubmitCandidateResponse>
{
    private readonly IAffiliateProfileRepository _affiliateProfileRepository;
    private readonly ICandidateRepository _candidateRepository;
    private readonly IUserEmailIdentityRepository _emailIdentityRepository;
    private readonly IUserRepository _userRepository;
    private readonly IJobRepository _jobRepository;
    private readonly ICandidateCvRepository _candidateCvRepository;
    private readonly ICvStorageService _cvStorageService;
    private readonly ISubmissionRepository _submissionRepository;
    private readonly IApplicationRepository _applicationRepository;
    private readonly IFinanceRepository _financeRepository;
    private readonly ISubmissionConsentRepository _consentRepository;
    private readonly INotificationRepository _notificationRepository;
    private readonly IEmailOutboxRepository _emailOutboxRepository;
    private readonly IEmailService _emailService;
    private readonly IEmailNormalizer _emailNormalizer;
    private readonly IPhoneNormalizer _phoneNormalizer;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IAuditLogService _auditLogService;
    private readonly SubmissionConsentSettings _consentSettings;
    private readonly ILogger<SubmitCandidateCommandHandler> _logger;
    private readonly ISubmissionConsentExpiryService _expiryService;
    private readonly IAdminBusinessSettings _businessSettings;
    private readonly ICandidateIdentityEvidenceProtector _identityEvidenceProtector;
    private readonly ICandidateDuplicateRepository _candidateDuplicateRepository;
    private readonly IAppNotifier? _notifier;

    public SubmitCandidateCommandHandler(
        IAffiliateProfileRepository affiliateProfileRepository,
        ICandidateRepository candidateRepository,
        IUserEmailIdentityRepository emailIdentityRepository,
        IUserRepository userRepository,
        IJobRepository jobRepository,
        ICandidateCvRepository candidateCvRepository,
        ICvStorageService cvStorageService,
        ISubmissionRepository submissionRepository,
        IApplicationRepository applicationRepository,
        IFinanceRepository financeRepository,
        ISubmissionConsentRepository consentRepository,
        INotificationRepository notificationRepository,
        IEmailOutboxRepository emailOutboxRepository,
        IEmailService emailService,
        IEmailNormalizer emailNormalizer,
        IPhoneNormalizer phoneNormalizer,
        IUnitOfWork unitOfWork,
        IAuditLogService auditLogService,
        IOptions<SubmissionConsentSettings> consentSettings,
        ILogger<SubmitCandidateCommandHandler> logger,
        ISubmissionConsentExpiryService expiryService,
        IAdminBusinessSettings businessSettings,
        ICandidateIdentityEvidenceProtector identityEvidenceProtector,
        ICandidateDuplicateRepository candidateDuplicateRepository,
        IAppNotifier? notifier = null)
    {
        _affiliateProfileRepository = affiliateProfileRepository;
        _candidateRepository = candidateRepository;
        _emailIdentityRepository = emailIdentityRepository;
        _userRepository = userRepository;
        _jobRepository = jobRepository;
        _candidateCvRepository = candidateCvRepository;
        _cvStorageService = cvStorageService;
        _submissionRepository = submissionRepository;
        _applicationRepository = applicationRepository;
        _financeRepository = financeRepository;
        _consentRepository = consentRepository;
        _notificationRepository = notificationRepository;
        _emailOutboxRepository = emailOutboxRepository;
        _emailService = emailService;
        _emailNormalizer = emailNormalizer;
        _phoneNormalizer = phoneNormalizer;
        _unitOfWork = unitOfWork;
        _auditLogService = auditLogService;
        _consentSettings = consentSettings.Value;
        _logger = logger;
        _expiryService = expiryService;
        _businessSettings = businessSettings;
        _identityEvidenceProtector = identityEvidenceProtector;
        _candidateDuplicateRepository = candidateDuplicateRepository;
        _notifier = notifier;
    }

    public async Task<SubmitCandidateResponse> Handle(SubmitCandidateCommand request, CancellationToken cancellationToken)
    {
        // 1. Xác thực hồ sơ Affiliate
        var affiliate = await _affiliateProfileRepository.GetByUserIdAsync(request.UserId, cancellationToken);
        if (affiliate == null)
        {
            _logger.LogWarning("Không tìm thấy hồ sơ Affiliate cho UserId: {UserId}", request.UserId);
            throw new ForbiddenException("Không tìm thấy hồ sơ Affiliate của bạn.");
        }

        if (!string.Equals(affiliate.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(affiliate.Status, "VERIFIED", StringComparison.OrdinalIgnoreCase))
        {
            _logger.LogWarning("Hồ sơ Affiliate {AffiliateId} ở trạng thái {Status}, không được nộp ứng viên.",
                affiliate.AffiliateId, affiliate.Status);
            throw new ForbiddenException("Hồ sơ Affiliate chưa được kích hoạt hoặc phê duyệt.");
        }

        // 2. Kiểm tra tồn tại và trạng thái Job
        var job = await _jobRepository.GetByIdAsync(request.JobId, cancellationToken);
        if (job == null)
        {
            _logger.LogWarning("Không tìm thấy JobId {JobId}", request.JobId);
            throw new NotFoundException("Không tìm thấy công việc.");
        }

        if (job.Status != JobStatuses.Active)
        {
            _logger.LogWarning("JobId {JobId} có trạng thái {Status}, không nhận hồ sơ.", job.JobId, job.Status);
            throw new BadRequestException("Công việc hiện không ở trạng thái nhận hồ sơ ứng viên.");
        }

        if (job.ApplicationDeadline.HasValue && job.ApplicationDeadline.Value <= DateTime.UtcNow)
        {
            _logger.LogWarning("JobId {JobId} đã quá hạn nộp hồ sơ ({Deadline}).", job.JobId, job.ApplicationDeadline);
            throw new BadRequestException("Công việc đã hết hạn nhận hồ sơ ứng viên.");
        }

        if (job.MaxApplications.HasValue && job.MaxApplications.Value > 0)
        {
            var acceptedCount = await _jobRepository.CountAcceptedApplicationsByJobIdAsync(job.JobId, cancellationToken);
            if (acceptedCount >= job.MaxApplications.Value)
            {
                _logger.LogWarning("JobId {JobId} đã đạt giới hạn tối đa hồ sơ ({Quota}).", job.JobId, job.MaxApplications.Value);
                throw new BadRequestException("Tin tuyển dụng đã nhận đủ số lượng hồ sơ tối đa theo gói đăng tin.");
            }
        }

        // 3. Phân quyền can_submit dựa trên Service Type và Roles
        if (!JobAccessPolicy.CanAffiliateSubmit(job, request.RoleCodes))
        {
            throw new ForbiddenException("Công việc hiện không nhận hồ sơ từ Affiliate.", "JOB_NOT_ACCEPTING_AFFILIATE");
        }

        // Check the permission of the actor used by this operation only. A multi-role
        // account must not borrow another role's service-type permission.
        var canSubmit = await _jobRepository.CanAnyRoleSubmitJobAsync(
            job.ServiceTypeId, [JobAccessPolicy.AffiliateRole], cancellationToken);
        if (!canSubmit)
        {
            _logger.LogWarning("Vai trò của Affiliate {UserId} ({Roles}) không được phép nộp hồ sơ vào ServiceTypeId {ServiceTypeId}",
                request.UserId, string.Join(",", request.RoleCodes), job.ServiceTypeId);
            throw new ForbiddenException("Your role is not allowed to submit candidates for this service type.", "SERVICE_TYPE_SUBMISSION_NOT_ALLOWED");
        }

        // 4. Nhận diện / Tạo mới ứng viên (Candidate Identification)
        var hasUploadedFile = request.FileStream != null &&
                              request.FileStream != Stream.Null &&
                              !string.IsNullOrWhiteSpace(request.FileName);
        var isLibraryReuse = request.CandidateId.HasValue && request.CandidateId.Value != Guid.Empty;
        Candidate? candidate;
        AffiliateCandidateCvAccessRecord? libraryCv = null;
        string? normalizedEmail;
        string? normalizedPhone;

        if (isLibraryReuse)
        {
            if (hasUploadedFile || !request.CvId.HasValue || request.CvId.Value == Guid.Empty)
                throw new BadRequestException("Khi sử dụng Candidate từ kho, phải chọn đúng một cvId và không tải tệp CV mới.");

            libraryCv = await _submissionRepository.GetAffiliateCandidateCvAccessAsync(
                request.UserId, request.CandidateId!.Value, request.CvId.Value, cancellationToken);
            if (libraryCv == null)
                throw new NotFoundException("Không tìm thấy Candidate/CV trong kho của Affiliate.");

            candidate = await _candidateRepository.GetByIdAsync(request.CandidateId.Value, cancellationToken);
            if (candidate == null || candidate.Status != "ACTIVE" || candidate.MergedIntoCandidateId.HasValue)
                throw new NotFoundException("Không tìm thấy Candidate/CV trong kho của Affiliate.");

            normalizedEmail = candidate.NormalizedEmail;
            normalizedPhone = candidate.NormalizedPhone;
        }
        else
        {
            normalizedEmail = !string.IsNullOrWhiteSpace(request.Email)
                ? _emailNormalizer.Normalize(request.Email)
                : null;
            normalizedPhone = !string.IsNullOrWhiteSpace(request.Phone)
                ? _phoneNormalizer.Normalize(request.Phone)
                : null;

            Candidate? candidateByEmail = null;
            if (!string.IsNullOrWhiteSpace(normalizedEmail))
                candidateByEmail = await _candidateRepository.GetByNormalizedEmailAsync(normalizedEmail, cancellationToken);

            Candidate? candidateByVerifiedIdentity = null;
            if (!string.IsNullOrWhiteSpace(normalizedEmail))
            {
                var emailIdentity = await _emailIdentityRepository.GetActiveByNormalizedEmailAsync(
                    normalizedEmail, cancellationToken);
                if (emailIdentity != null &&
                    string.Equals(emailIdentity.Status, "VERIFIED", StringComparison.OrdinalIgnoreCase))
                {
                    if (!string.Equals(emailIdentity.User.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
                    {
                        throw new ConflictException(
                            "Tài khoản Candidate sở hữu email này hiện không hoạt động.",
                            "CANDIDATE_ACCOUNT_NOT_ACTIVE");
                    }

                    candidateByVerifiedIdentity = await _candidateRepository.GetByUserIdAsync(
                        emailIdentity.UserId, cancellationToken);
                    if (candidateByVerifiedIdentity == null ||
                        !string.Equals(candidateByVerifiedIdentity.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
                        candidateByVerifiedIdentity.MergedIntoCandidateId.HasValue)
                    {
                        throw new ConflictException(
                            "Email đã được xác minh nhưng hồ sơ Candidate liên kết không còn hợp lệ.",
                            "VERIFIED_IDENTITY_CANDIDATE_NOT_ELIGIBLE");
                    }
                }
            }

            Candidate? candidateByPhone = null;
            if (!string.IsNullOrWhiteSpace(normalizedPhone))
                candidateByPhone = await _candidateRepository.GetByNormalizedPhoneAsync(normalizedPhone, cancellationToken);

            if (candidateByVerifiedIdentity != null && candidateByEmail != null &&
                candidateByVerifiedIdentity.CandidateId != candidateByEmail.CandidateId)
            {
                throw new ConflictException(
                    "Email này đang liên quan đến hai hồ sơ Candidate chưa được hợp nhất. Vui lòng chờ Ban quản trị xử lý trước khi nộp hồ sơ mới.",
                    "CANDIDATE_IDENTITY_MERGE_PENDING");
            }

            var candidateResolvedByEmail = candidateByVerifiedIdentity ?? candidateByEmail;
            if (candidateResolvedByEmail != null && candidateByPhone != null &&
                candidateResolvedByEmail.CandidateId != candidateByPhone.CandidateId)
            {
                _logger.LogWarning("Xung đột danh tính ứng viên giữa CandidateId {EmailCandId} và CandidateId {PhoneCandId}",
                    candidateResolvedByEmail.CandidateId, candidateByPhone.CandidateId);
                throw new ConflictException("Email và số điện thoại này thuộc về hai ứng viên khác nhau trong hệ thống.");
            }

            candidate = candidateResolvedByEmail ?? candidateByPhone;
            if (candidate != null)
            {
                if (!string.Equals(candidate.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
                    candidate.MergedIntoCandidateId.HasValue)
                {
                    throw new ConflictException("Hồ sơ Candidate đã bị khóa, lưu trữ hoặc hợp nhất và không thể nhận lượt nộp mới.");
                }

                // Email is the consent identity. Never attach a phone-matched Candidate
                // to an email that is not already owned by that Candidate.
                if (candidateResolvedByEmail == null && !string.IsNullOrWhiteSpace(normalizedEmail))
                {
                    throw new ConflictException("Số điện thoại đã thuộc một Candidate khác hoặc email không khớp với hồ sơ Candidate hiện có.");
                }

                if (!string.IsNullOrWhiteSpace(normalizedPhone) &&
                    !string.IsNullOrWhiteSpace(candidate.NormalizedPhone) &&
                    !string.Equals(normalizedPhone, candidate.NormalizedPhone, StringComparison.Ordinal))
                {
                    throw new ConflictException("Email và số điện thoại không khớp với cùng một hồ sơ Candidate.");
                }
            }
        }

        var now = DateTime.UtcNow;
        string? recipientEmail;
        if (candidate?.UserId.HasValue == true)
        {
            var candidateUser = await _userRepository.GetByIdAsync(candidate.UserId.Value, cancellationToken);
            var primaryIdentity = await _emailIdentityRepository.GetPrimaryByUserIdAsync(
                candidate.UserId.Value, cancellationToken);
            if (candidateUser == null ||
                !string.Equals(candidateUser.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
                primaryIdentity == null ||
                !string.Equals(primaryIdentity.Kind, "PRIMARY", StringComparison.OrdinalIgnoreCase) ||
                !string.Equals(primaryIdentity.Status, "VERIFIED", StringComparison.OrdinalIgnoreCase) ||
                !string.Equals(primaryIdentity.NormalizedEmail,
                    _emailNormalizer.Normalize(candidateUser.Email), StringComparison.Ordinal) ||
                !string.Equals(primaryIdentity.NormalizedEmail,
                    _emailNormalizer.Normalize(primaryIdentity.Email), StringComparison.Ordinal))
            {
                throw new ConflictException(
                    "Tài khoản Candidate chưa có email chính đã xác minh để nhận yêu cầu xác nhận.",
                    "CANDIDATE_PRIMARY_EMAIL_NOT_VERIFIED");
            }

            recipientEmail = primaryIdentity.Email.Trim();
        }
        else
        {
            recipientEmail = !isLibraryReuse && !string.IsNullOrWhiteSpace(request.Email)
                ? request.Email.Trim()
                : candidate?.Email?.Trim();
        }
        if (string.IsNullOrWhiteSpace(recipientEmail))
        {
            throw new BadRequestException("Candidate phải có email để nhận và xác nhận yêu cầu nộp hồ sơ.");
        }

        // Chặn trùng trước khi upload để không tạo tệp R2 rồi mới xóa bồi hoàn.
        if (candidate != null)
        {
            var existingSubmission = await _submissionRepository.GetAcceptedSubmissionAsync(
                candidate.CandidateId, job.JobId, cancellationToken);
            var existingApplication = await _applicationRepository.GetByCandidateAndJobAsync(
                candidate.CandidateId, job.JobId, cancellationToken);

            if (existingSubmission != null || existingApplication != null)
            {
                var ownExistingSubmission =
                    existingSubmission?.SubmittedBy == request.UserId
                        ? existingSubmission
                        : existingApplication?.Submission?.SubmittedBy == request.UserId
                            ? existingApplication.Submission
                            : null;

                if (ownExistingSubmission != null)
                {
                    throw OwnCandidateAlreadySubmittedConflict(
                        ownExistingSubmission.SubmissionId,
                        ownExistingSubmission.Status);
                }

                await RecordDuplicateAttemptAsync(
                    candidate,
                    job.JobId,
                    request.UserId,
                    request.Note,
                    existingSubmission,
                    existingApplication,
                    now,
                    cancellationToken);

                throw CandidateAlreadySubmittedConflict();
            }

            var pendingSubmission = await _submissionRepository.GetPendingConsentSubmissionAsync(
                candidate.CandidateId, job.JobId, cancellationToken);
            if (pendingSubmission?.Consent is { } pendingConsent)
            {
                if (pendingConsent.Status == "PENDING" && pendingConsent.ExpiresAt > now)
                {
                    if (pendingSubmission.SubmittedBy == request.UserId)
                    {
                        throw OwnCandidateAlreadySubmittedConflict(
                            pendingSubmission.SubmissionId,
                            pendingSubmission.Status,
                            pendingConsent.ExpiresAt);
                    }

                    throw CandidateAlreadySubmittedConflict(
                        pendingSubmission.Status,
                        pendingConsent.ExpiresAt);
                }

                await _expiryService.ExpireAsync(
                    pendingConsent,
                    now,
                    request.UserId,
                    "AFFILIATE_RESUBMISSION",
                    cancellationToken);
            }

            if (IsClientOwnershipService(job.ServiceType?.Code))
            {
                var ownershipDays = await _businessSettings.GetIntAsync(
                    BusinessSettingKeys.Mf02ClientOwnershipDays,
                    cancellationToken);
                var sinceUtc = now.AddDays(-ownershipDays);
                var isOwnedByClient = await _applicationRepository.ExistsForCandidateAndCompanySinceAsync(
                    candidate.CandidateId,
                    job.CompanyId,
                    sinceUtc,
                    cancellationToken);
                if (isOwnedByClient)
                {
                    var ownCompanySubmissionId = await _applicationRepository.GetLatestSubmissionIdForAffiliateAndCompanySinceAsync(
                        candidate.CandidateId,
                        job.CompanyId,
                        request.UserId,
                        sinceUtc,
                        cancellationToken);

                    if (ownCompanySubmissionId.HasValue)
                    {
                        throw new ConflictException(
                            $"Bạn đã giới thiệu ứng viên này cho doanh nghiệp này trong vòng {ownershipDays} ngày qua nên tạm thời không thể nộp vào vị trí khác của cùng doanh nghiệp.",
                            "CANDIDATE_OWNED_BY_CLIENT",
                            new Dictionary<string, object?>
                            {
                                ["ownershipDays"] = ownershipDays,
                                ["isOwnSubmission"] = true,
                                ["existingSubmissionId"] = ownCompanySubmissionId.Value
                            });
                    }

                    throw new ConflictException(
                        "Candidate đang trong thời hạn được doanh nghiệp này ưu tiên xử lý.",
                        "CANDIDATE_OWNED_BY_CLIENT",
                        new Dictionary<string, object?> { ["ownershipDays"] = ownershipDays });
                }
            }
        }

        // CV đã lưu chỉ hợp lệ khi danh tính Candidate đã tồn tại và CV do chính Affiliate này tải.
        Guid? selectedCvId = null;
        CandidateCv? selectedCvRecord = null;
        if (isLibraryReuse)
        {
            selectedCvId = libraryCv!.CvId;
        }
        else if (!hasUploadedFile && request.CvId.HasValue && request.CvId.Value != Guid.Empty)
        {
            if (candidate == null)
            {
                throw new BadRequestException("Không thể dùng cvId cho ứng viên chưa tồn tại; vui lòng tải lên tệp PDF mới.");
            }

            selectedCvRecord = await _candidateCvRepository.GetByIdAsync(request.CvId.Value, cancellationToken);
            if (selectedCvRecord == null || selectedCvRecord.CandidateId != candidate.CandidateId)
            {
                throw new BadRequestException("CV được chọn không hợp lệ cho ứng viên này.");
            }
            if (!string.Equals(selectedCvRecord.CreationMethod, "AFFILIATE_UPLOAD", StringComparison.Ordinal) ||
                selectedCvRecord.UploadedByUserId != request.UserId)
            {
                throw new ForbiddenException("Affiliate không được sử dụng CV riêng của ứng viên hoặc CV do Affiliate khác tải lên.");
            }
            if (!string.Equals(selectedCvRecord.AffiliateReuseStatus, "ALLOWED", StringComparison.Ordinal))
            {
                throw new ForbiddenException(
                    "Candidate chưa cho phép Affiliate tái sử dụng CV này cho lần nộp mới.",
                    "CV_REUSE_NOT_ALLOWED");
            }
            if (selectedCvRecord.Status != "ACTIVE" || string.IsNullOrWhiteSpace(selectedCvRecord.SourceFileUrl))
            {
                throw new BadRequestException("CV được chọn hiện không khả dụng.");
            }
            selectedCvId = selectedCvRecord.CvId;
        }
        else if (!hasUploadedFile)
        {
            throw new BadRequestException("Vui lòng đính kèm tệp CV định dạng PDF cho ứng viên.");
        }

        // Stage Candidate/CV and consent atomically. Application, attribution and
        // MF03 work are created only after candidate confirmation.
        Submission submission;
        SubmissionConsent consent;
        EmailOutbox emailOutbox;
        ReplacementSlot? replacementSlot = null;
        string? uploadedObjectKey = null;
        Guid cvId = Guid.Empty;
        string? cvContentSha256 = null;
        string? cvFingerprintVersion = null;
        Guid? duplicateCaseId = null;
        var rawToken = CreateOpaqueToken();
        var tokenHash = HashToken(rawToken);
        var expirationHours = Math.Clamp(
            await SubmissionConsentSettings.ReadAsync(_businessSettings, BusinessSettingKeys.ConsentExpirationHours, _consentSettings.ExpirationHours, cancellationToken),
            1, 168);
        var expiresAt = now.AddHours(expirationHours);

        try
        {
            if (candidate == null)
            {
                candidate = new Candidate
                {
                    CandidateId = Guid.NewGuid(),
                    UserId = null,
                    FullName = request.FullName.Trim(),
                    Email = request.Email?.Trim(),
                    Phone = request.Phone?.Trim(),
                    NormalizedEmail = normalizedEmail,
                    NormalizedPhone = normalizedPhone,
                    ProfileVisibility = "PRIVATE",
                    Status = "ACTIVE",
                    CreatedAt = now,
                    UpdatedAt = now
                };
                await _candidateRepository.AddAsync(candidate, cancellationToken);
            }

            if (hasUploadedFile)
            {
                var uploadResult = await _cvStorageService.UploadAffiliateCvPdfAsync(
                    candidate.CandidateId,
                    request.UserId,
                    request.FileStream!,
                    request.FileName!,
                    request.FileSizeBytes ?? request.FileStream!.Length,
                    cancellationToken: cancellationToken);
                cvId = uploadResult.CvId;
                uploadedObjectKey = uploadResult.ObjectKey;
                cvContentSha256 = uploadResult.ContentSha256;
                cvFingerprintVersion = uploadResult.FingerprintVersion;
            }
            else
            {
                cvId = selectedCvId!.Value;
                if (isLibraryReuse)
                {
                    cvContentSha256 = libraryCv!.ContentSha256;
                    cvFingerprintVersion = libraryCv.FingerprintVersion;
                }
                else
                {
                    cvContentSha256 = selectedCvRecord?.ContentSha256;
                    cvFingerprintVersion = selectedCvRecord?.FingerprintVersion;
                }
            }

            await _unitOfWork.BeginTransactionAsync(cancellationToken);

            if (string.Equals(job.ServiceType?.Code, ServiceTypeCodes.HeadhuntCod, StringComparison.OrdinalIgnoreCase))
            {
                replacementSlot = await _financeRepository.GetEarliestOpenReplacementSlotForJobAsync(
                    job.JobId,
                    now,
                    cancellationToken);
            }

            var submittedFullName = string.IsNullOrWhiteSpace(request.FullName)
                ? candidate.FullName
                : request.FullName.Trim();
            var submittedPhone = string.IsNullOrWhiteSpace(request.Phone)
                ? candidate.Phone
                : request.Phone.Trim();
            var normalizedSubmittedPhone = normalizedPhone ?? candidate.NormalizedPhone;

            submission = new Submission
            {
                SubmissionId = Guid.NewGuid(),
                CandidateId = candidate.CandidateId,
                CvId = cvId,
                JobId = job.JobId,
                SubmittedBy = request.UserId,
                Source = "AFFILIATE",
                Status = "PENDING_CONSENT",
                ReplacementSlotId = replacementSlot?.ReplacementSlotId,
                Note = request.Note?.Trim(),
                SubmittedFullName = submittedFullName,
                SubmittedPhone = submittedPhone,
                NormalizedSubmittedPhone = normalizedSubmittedPhone,
                SubmittedAt = now,
                UpdatedAt = now
            };
            await _submissionRepository.AddAsync(submission, cancellationToken);

            var assertedName = string.IsNullOrWhiteSpace(request.FullName)
                ? candidate.FullName
                : request.FullName;
            var identityEvidence = _identityEvidenceProtector.Protect(
                assertedName,
                normalizedEmail,
                normalizedPhone);
            var identitySnapshot = new SubmissionIdentitySnapshot
            {
                SubmissionId = submission.SubmissionId,
                NormalizedNameHash = identityEvidence.NormalizedNameHash,
                EmailHmac = identityEvidence.EmailHmac,
                PhoneHmac = identityEvidence.PhoneHmac,
                HmacKeyVersion = identityEvidence.KeyVersion,
                CvContentSha256 = string.IsNullOrWhiteSpace(cvContentSha256) ? null : cvContentSha256,
                FingerprintVersion = string.IsNullOrWhiteSpace(cvFingerprintVersion) ? null : cvFingerprintVersion,
                AssertedContactSource = "AFFILIATE",
                VerificationLevel = candidate.UserId.HasValue ? "EMAIL_VERIFIED" : "ASSERTED",
                CapturedAt = now
            };
            await _candidateDuplicateRepository.AddSnapshotAsync(identitySnapshot, cancellationToken);

            CandidateDuplicateMatch? duplicateMatch = null;
            if (identityEvidence.IsEnabled &&
                !string.IsNullOrWhiteSpace(identityEvidence.NormalizedNameHash) &&
                !string.IsNullOrWhiteSpace(cvContentSha256))
            {
                duplicateMatch = await _candidateDuplicateRepository.FindStrongCvNameMatchAsync(
                    candidate.CandidateId,
                    job.JobId,
                    identityEvidence.NormalizedNameHash,
                    cvContentSha256,
                    cancellationToken);
            }

            if (duplicateMatch != null)
            {
                // Flush the Candidate/CV/Submission/Snapshot inside the current transaction so the
                // repository can use PostgreSQL ON CONFLICT for an idempotent case upsert.
                await _unitOfWork.SaveChangesAsync(cancellationToken);
                var duplicateCaseResult = await _candidateDuplicateRepository.GetOrCreateStrongMatchCaseAsync(
                    candidate.CandidateId,
                    duplicateMatch.CandidateId,
                    submission.SubmissionId,
                    duplicateMatch.HasSameJobHistory ? job.JobId : null,
                    identityEvidence.KeyVersion!,
                    now,
                    cancellationToken);
                duplicateCaseId = duplicateCaseResult.DuplicateCase.DuplicateCaseId;
                if (duplicateCaseResult.Created && _notifier != null)
                {
                    await _notifier.NotifyRoleAsync(
                        "PLATFORM_ADMIN",
                        new AppNotice(
                            "SYSTEM",
                            "Phát hiện hồ sơ Candidate nghi trùng",
                            $"Hệ thống phát hiện hồ sơ nghi trùng khi Affiliate giới thiệu ứng viên vào vị trí {job.Title}.",
                            "CANDIDATE_DUPLICATE_CASE",
                            duplicateCaseResult.DuplicateCase.DuplicateCaseId,
                            "/admin/candidate-identity-claims"),
                        cancellationToken);
                }
            }

            consent = new SubmissionConsent
            {
                ConsentId = Guid.NewGuid(),
                SubmissionId = submission.SubmissionId,
                RecipientEmail = recipientEmail,
                TokenHash = tokenHash,
                Status = "PENDING",
                RequestedAt = now,
                ExpiresAt = expiresAt,
                EmailSendCount = 0,
                CreatedAt = now,
                UpdatedAt = now
            };
            await _consentRepository.AddAsync(consent, cancellationToken);

            emailOutbox = new EmailOutbox
            {
                EmailOutboxId = Guid.NewGuid(),
                UserId = candidate.UserId,
                RecipientEmail = consent.RecipientEmail,
                TemplateCode = "AFFILIATE_SUBMISSION_CONSENT",
                Subject = $"Xác nhận hồ sơ ứng tuyển: {job.Title}",
                Payload = JsonSerializer.Serialize(new
                {
                    consent.ConsentId,
                    submission.SubmissionId,
                    candidate.CandidateId,
                    job.JobId,
                    expiresAt
                }),
                Status = "PENDING",
                RetryCount = 0,
                CreatedAt = now
            };
            await _emailOutboxRepository.AddAsync(emailOutbox, cancellationToken);

            if (candidate.UserId.HasValue)
            {
                await _notificationRepository.AddAsync(new Notification
                {
                    NotificationId = Guid.NewGuid(),
                    UserId = candidate.UserId.Value,
                    NotificationType = "SUBMISSION",
                    Title = "Yêu cầu xác nhận hồ sơ ứng tuyển",
                    Message = $"Một Cộng tác viên (Affiliate) đã giới thiệu bạn vào vị trí {job.Title}. Vui lòng kiểm tra và xác nhận.",
                    RelatedEntityType = "SUBMISSION",
                    RelatedEntityId = submission.SubmissionId,
                    Metadata = JsonSerializer.Serialize(new { job.JobId, consent.ConsentId, expiresAt }),
                    IsRead = false,
                    CreatedAt = now
                }, cancellationToken);

                if (_notifier != null)
                {
                    await _notifier.NotifyUsersAsync(
                        [candidate.UserId.Value],
                        new AppNotice(
                            "SUBMISSION",
                            "Yêu cầu xác nhận hồ sơ ứng tuyển",
                            $"Một Cộng tác viên (Affiliate) đã giới thiệu bạn vào vị trí {job.Title}. Vui lòng kiểm tra và xác nhận.",
                            "SUBMISSION",
                            submission.SubmissionId,
                            $"/candidate/consents/{submission.SubmissionId}"),
                        cancellationToken);
                }
            }

            await _auditLogService.AddAsync(new AuditEntry
            {
                Action = AuditActions.AffiliateSubmissionCreated,
                EntityType = "SUBMISSION",
                EntityId = submission.SubmissionId,
                ActorUserId = request.UserId,
                NewValues = new
                {
                    submission.SubmissionId,
                    candidate.CandidateId,
                    affiliate.AffiliateId,
                    job.JobId,
                    cvId,
                    source = "AFFILIATE",
                    status = "PENDING_CONSENT",
                    replacementSlotId = replacementSlot?.ReplacementSlotId,
                    replacementForPlacementId = replacementSlot?.OriginalPlacementId,
                    consentExpiresAt = expiresAt,
                    duplicateCaseId,
                    aiStatus = "NOT_QUEUED"
                }
            }, cancellationToken);

            await _unitOfWork.CommitTransactionAsync(cancellationToken);
        }
        catch (Exception ex) when (IsDuplicateConstraintViolation(ex))
        {
            _logger.LogWarning(ex, "Phát hiện nộp trùng lặp do tranh chấp đồng thời (concurrency race): CandidateId={CandidateId}, JobId={JobId}",
                candidate?.CandidateId, job.JobId);

            await _unitOfWork.RollbackTransactionAsync(cancellationToken);
            await CompensateUploadAsync(uploadedObjectKey, "tranh chấp đồng thời");

            var persistedCandidate = await ResolvePersistedCandidateAsync(
                normalizedEmail, normalizedPhone, CancellationToken.None) ?? candidate;
            if (persistedCandidate != null)
            {
                try
                {
                    var winningSub = await _submissionRepository.GetAcceptedSubmissionAsync(
                        persistedCandidate.CandidateId, job.JobId, CancellationToken.None);
                    var winningApp = await _applicationRepository.GetByCandidateAndJobAsync(
                        persistedCandidate.CandidateId, job.JobId, CancellationToken.None);
                    await RecordDuplicateAttemptAsync(
                        persistedCandidate,
                        job.JobId,
                        request.UserId,
                        "Nộp trùng lặp trong phiên đồng thời.",
                        winningSub,
                        winningApp,
                        DateTime.UtcNow,
                        CancellationToken.None);
                }
                catch (Exception recEx)
                {
                    _logger.LogWarning(recEx, "Không thể ghi nhận BLOCKED_DUPLICATE sau khi tranh chấp đồng thời.");
                }
            }

            throw CandidateAlreadySubmittedConflict();
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Lỗi khi lưu trữ hồ sơ nộp Affiliate vào database");
            await _unitOfWork.RollbackTransactionAsync(cancellationToken);
            await CompensateUploadAsync(uploadedObjectKey, "transaction thất bại");

            throw;
        }

        var deliveryStatus = "SENT";
        try
        {
            var baseConfirmationUrl = _consentSettings.ConfirmationUrlBase.TrimEnd('/');
            var confirmationUrl = $"{baseConfirmationUrl}#token={Uri.EscapeDataString(rawToken)}";
            var accountConfirmationUrl = candidate.UserId.HasValue
                ? $"{baseConfirmationUrl}#submissionId={submission.SubmissionId}"
                : null;
            var email = HRConnect.Application.Common.Email.HrConnectEmailTemplates.SubmissionConsent(
                candidate.FullName, job.Title, job.Company?.CompanyName ?? "doanh nghiệp tuyển dụng",
                confirmationUrl, expiresAt, candidate.UserId.HasValue, isReminder: false,
                accountConfirmationUrl: accountConfirmationUrl);
            emailOutbox.Subject = email.Subject;
            var result = await _emailService.SendEmailAsync(
                consent.RecipientEmail, email.Subject, email.HtmlBody, CancellationToken.None);

            consent.EmailSendCount = 1;
            consent.UpdatedAt = DateTime.UtcNow;
            if (result.IsSuccess)
            {
                consent.EmailSentAt = DateTime.UtcNow;
                emailOutbox.Status = "SENT";
                emailOutbox.SentAt = consent.EmailSentAt;
            }
            else
            {
                deliveryStatus = "FAILED";
                consent.LastEmailError = result.ErrorMessage;
                emailOutbox.Status = "FAILED";
                emailOutbox.RetryCount = 1;
                emailOutbox.LastError = result.ErrorMessage;
            }
            await _unitOfWork.SaveChangesAsync(CancellationToken.None);
        }
        catch (Exception emailException)
        {
            deliveryStatus = "FAILED";
            consent.EmailSendCount = 1;
            consent.LastEmailError = emailException.Message;
            consent.UpdatedAt = DateTime.UtcNow;
            emailOutbox.Status = "FAILED";
            emailOutbox.RetryCount = 1;
            emailOutbox.LastError = emailException.Message;
            try { await _unitOfWork.SaveChangesAsync(CancellationToken.None); }
            catch (Exception saveException) { _logger.LogError(saveException, "Không thể lưu trạng thái gửi consent email."); }
            _logger.LogError(emailException, "Không thể gửi yêu cầu consent cho SubmissionId={SubmissionId}", submission.SubmissionId);
        }

        _logger.LogInformation("Affiliate {AffiliateId} tạo Submission {SubmissionId} chờ Candidate xác nhận cho JobId={JobId}",
            affiliate.AffiliateId, submission.SubmissionId, job.JobId);

        // 8. Kích hoạt MF-03 bất đồng bộ (không chờ AI scoring hoàn tất)
        return new SubmitCandidateResponse
        {
            Success = true,
            Message = deliveryStatus == "SENT"
                ? "Đã tiếp nhận hồ sơ và gửi yêu cầu xác nhận đến Candidate."
                : "Đã lưu hồ sơ chờ xác nhận nhưng chưa gửi được email. Affiliate có thể yêu cầu gửi lại.",
            Data = new SubmitCandidateData
            {
                SubmissionId = submission.SubmissionId,
                AffiliateId = affiliate.AffiliateId,
                CandidateId = candidate.CandidateId,
                JobId = job.JobId,
                CvId = cvId,
                Status = "PENDING_CONSENT",
                AiStatus = "NOT_QUEUED",
                ConsentExpiresAt = expiresAt,
                EmailDeliveryStatus = deliveryStatus,
                SubmittedAt = submission.SubmittedAt,
                IsReplacement = replacementSlot != null,
                ReplacementForPlacementId = replacementSlot?.OriginalPlacementId,
                ReplacementSlotId = replacementSlot?.ReplacementSlotId
            }
        };
    }

    private static string CreateOpaqueToken()
    {
        return Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }

    private static string HashToken(string token) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();

    private static ConflictException CandidateAlreadySubmittedConflict(
        string? existingSubmissionStatus = null,
        DateTime? consentExpiresAt = null)
    {
        const string message = "Ứng viên này đã được nộp vào công việc này trước đó.";
        const string errorCode = "CANDIDATE_ALREADY_SUBMITTED";

        if (string.IsNullOrWhiteSpace(existingSubmissionStatus) || !consentExpiresAt.HasValue)
            return new ConflictException(message, errorCode);

        return new ConflictException(
            message,
            errorCode,
            new Dictionary<string, object?>
            {
                ["existingSubmissionStatus"] = existingSubmissionStatus,
                ["consentExpiresAt"] = consentExpiresAt.Value
            });
    }

    private static ConflictException OwnCandidateAlreadySubmittedConflict(
        Guid existingSubmissionId,
        string existingSubmissionStatus,
        DateTime? consentExpiresAt = null)
    {
        var isPendingConsent = string.Equals(existingSubmissionStatus, "PENDING_CONSENT", StringComparison.OrdinalIgnoreCase);
        var message = isPendingConsent
            ? "Bạn đã giới thiệu ứng viên này vào vị trí này và đang chờ ứng viên xác nhận."
            : "Bạn đã giới thiệu ứng viên này vào vị trí này trước đó.";

        var details = new Dictionary<string, object?>
        {
            ["isOwnSubmission"] = true,
            ["existingSubmissionId"] = existingSubmissionId,
            ["existingSubmissionStatus"] = existingSubmissionStatus
        };
        if (consentExpiresAt.HasValue)
        {
            details["consentExpiresAt"] = consentExpiresAt.Value;
        }

        return new ConflictException(message, "CANDIDATE_ALREADY_SUBMITTED", details);
    }

    private static bool IsClientOwnershipService(string? serviceTypeCode) =>
        string.Equals(serviceTypeCode, "HEADHUNT_COD", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(serviceTypeCode, "CV_SOURCING", StringComparison.OrdinalIgnoreCase);

    private static bool IsDuplicateConstraintViolation(Exception ex)
    {
        var current = ex;
        while (current != null)
        {
            var message = current.Message;
            if (message.Contains("23505", StringComparison.OrdinalIgnoreCase) ||
                message.Contains("uq_submission_one_accepted", StringComparison.OrdinalIgnoreCase) ||
                message.Contains("application_candidate_id_job_id_key", StringComparison.OrdinalIgnoreCase) ||
                message.Contains("duplicate key", StringComparison.OrdinalIgnoreCase) ||
                message.Contains("unique constraint", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            current = current.InnerException;
        }
        return false;
    }

    private Task AddDuplicateAuditAsync(Submission submission, Guid actorUserId, CancellationToken cancellationToken)
    {
        return _auditLogService.AddAsync(new AuditEntry
        {
            Action = AuditActions.SubmissionDuplicateBlocked,
            EntityType = "SUBMISSION",
            EntityId = submission.SubmissionId,
            ActorUserId = actorUserId,
            NewValues = new
            {
                submission.CandidateId,
                submission.JobId,
                submission.DuplicateOfSubmissionId,
                submission.Source,
                submission.Status
            }
        }, cancellationToken);
    }

    private async Task RecordDuplicateAttemptAsync(
        Candidate candidate,
        Guid jobId,
        Guid actorUserId,
        string? note,
        Submission? existingSubmission,
        JobApplication? existingApplication,
        DateTime occurredAt,
        CancellationToken cancellationToken)
    {
        _logger.LogWarning(
            "Affiliate UserId {UserId} nộp trùng CandidateId={CandidateId}, JobId={JobId}.",
            actorUserId, candidate.CandidateId, jobId);

        if (existingSubmission != null)
        {
            var blockedSubmission = new Submission
            {
                SubmissionId = Guid.NewGuid(),
                CandidateId = candidate.CandidateId,
                CvId = existingSubmission.CvId,
                JobId = jobId,
                SubmittedBy = actorUserId,
                Source = "AFFILIATE",
                Status = "BLOCKED_DUPLICATE",
                DuplicateOfSubmissionId = existingSubmission.SubmissionId,
                Note = !string.IsNullOrWhiteSpace(note)
                    ? note.Trim()
                    : "Ứng viên đã được nộp vào công việc này trước đó.",
                SubmittedFullName = candidate.FullName,
                SubmittedPhone = candidate.Phone,
                NormalizedSubmittedPhone = candidate.NormalizedPhone,
                SubmittedAt = occurredAt,
                UpdatedAt = occurredAt
            };

            await _submissionRepository.AddAsync(blockedSubmission, cancellationToken);
            await AddDuplicateAuditAsync(blockedSubmission, actorUserId, cancellationToken);
        }
        else
        {
            await _auditLogService.AddAsync(new AuditEntry
            {
                Action = AuditActions.SubmissionDuplicateBlocked,
                EntityType = "APPLICATION",
                EntityId = existingApplication?.ApplicationId,
                ActorUserId = actorUserId,
                NewValues = new
                {
                    candidate.CandidateId,
                    jobId,
                    existingApplicationId = existingApplication?.ApplicationId,
                    source = "AFFILIATE",
                    status = "BLOCKED_DUPLICATE"
                }
            }, cancellationToken);
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);
    }

    private async Task<Candidate?> ResolvePersistedCandidateAsync(
        string? normalizedEmail,
        string? normalizedPhone,
        CancellationToken cancellationToken)
    {
        if (!string.IsNullOrWhiteSpace(normalizedEmail))
        {
            var byEmail = await _candidateRepository.GetByNormalizedEmailAsync(normalizedEmail, cancellationToken);
            if (byEmail != null) return byEmail;
        }

        return string.IsNullOrWhiteSpace(normalizedPhone)
            ? null
            : await _candidateRepository.GetByNormalizedPhoneAsync(normalizedPhone, cancellationToken);
    }

    private async Task CompensateUploadAsync(string? objectKey, string reason)
    {
        if (string.IsNullOrWhiteSpace(objectKey)) return;

        try
        {
            await _cvStorageService.CompensateUploadAsync(objectKey, CancellationToken.None);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Không thể bồi hoàn tệp CV R2 {ObjectKey} sau {Reason}", objectKey, reason);
        }
    }
}
