using FluentAssertions;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Affiliates.Commands.SubmitCandidate;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Application.Features.SubmissionConsents.Common;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using Xunit;
using JobApplication = HRConnect.Domain.Entities.Application;

namespace HRConnect.UnitTests.Features.Affiliates;

public class SubmitCandidateCommandHandlerTests
{
    private readonly Mock<IAffiliateProfileRepository> _affiliateProfileRepositoryMock;
    private readonly Mock<ICandidateRepository> _candidateRepositoryMock;
    private readonly Mock<IUserEmailIdentityRepository> _emailIdentityRepositoryMock;
    private readonly Mock<IUserRepository> _userRepositoryMock;
    private readonly Mock<IJobRepository> _jobRepositoryMock;
    private readonly Mock<ICandidateCvRepository> _candidateCvRepositoryMock;
    private readonly Mock<ICvStorageService> _cvStorageServiceMock;
    private readonly Mock<ISubmissionRepository> _submissionRepositoryMock;
    private readonly Mock<IApplicationRepository> _applicationRepositoryMock;
    private readonly Mock<IFinanceRepository> _financeRepositoryMock;
    private readonly Mock<IAttributionRepository> _attributionRepositoryMock;
    private readonly Mock<ISubmissionConsentRepository> _consentRepositoryMock;
    private readonly Mock<INotificationRepository> _notificationRepositoryMock;
    private readonly Mock<IEmailOutboxRepository> _emailOutboxRepositoryMock;
    private readonly Mock<IEmailService> _emailServiceMock;
    private readonly Mock<IEmailNormalizer> _emailNormalizerMock;
    private readonly Mock<IPhoneNormalizer> _phoneNormalizerMock;
    private readonly Mock<IMf03ScoringTrigger> _scoringTriggerMock;
    private readonly Mock<IUnitOfWork> _unitOfWorkMock;
    private readonly Mock<IAuditLogService> _auditLogServiceMock;
    private readonly Mock<ILogger<SubmitCandidateCommandHandler>> _loggerMock;
    private readonly Mock<IAdminBusinessSettings> _businessSettingsMock;
    private readonly Mock<ICandidateIdentityEvidenceProtector> _identityEvidenceProtectorMock;
    private readonly Mock<ICandidateDuplicateRepository> _candidateDuplicateRepositoryMock;
    private readonly Mock<IAppNotifier> _notifierMock;
    private readonly SubmitCandidateCommandHandler _handler;

    public SubmitCandidateCommandHandlerTests()
    {
        _affiliateProfileRepositoryMock = new Mock<IAffiliateProfileRepository>();
        _candidateRepositoryMock = new Mock<ICandidateRepository>();
        _emailIdentityRepositoryMock = new Mock<IUserEmailIdentityRepository>();
        _userRepositoryMock = new Mock<IUserRepository>();
        _jobRepositoryMock = new Mock<IJobRepository>();
        _candidateCvRepositoryMock = new Mock<ICandidateCvRepository>();
        _cvStorageServiceMock = new Mock<ICvStorageService>();
        _submissionRepositoryMock = new Mock<ISubmissionRepository>();
        _applicationRepositoryMock = new Mock<IApplicationRepository>();
        _financeRepositoryMock = new Mock<IFinanceRepository>();
        _attributionRepositoryMock = new Mock<IAttributionRepository>();
        _consentRepositoryMock = new Mock<ISubmissionConsentRepository>();
        _notificationRepositoryMock = new Mock<INotificationRepository>();
        _emailOutboxRepositoryMock = new Mock<IEmailOutboxRepository>();
        _emailServiceMock = new Mock<IEmailService>();
        _emailNormalizerMock = new Mock<IEmailNormalizer>();
        _phoneNormalizerMock = new Mock<IPhoneNormalizer>();
        _scoringTriggerMock = new Mock<IMf03ScoringTrigger>();
        _unitOfWorkMock = new Mock<IUnitOfWork>();
        _auditLogServiceMock = new Mock<IAuditLogService>();
        _loggerMock = new Mock<ILogger<SubmitCandidateCommandHandler>>();
        _businessSettingsMock = new Mock<IAdminBusinessSettings>();
        _identityEvidenceProtectorMock = new Mock<ICandidateIdentityEvidenceProtector>();
        _candidateDuplicateRepositoryMock = new Mock<ICandidateDuplicateRepository>();
        _notifierMock = new Mock<IAppNotifier>();

        _emailNormalizerMock.Setup(n => n.Normalize(It.IsAny<string>()))
            .Returns<string>(s => s?.Trim().ToLowerInvariant() ?? string.Empty);
        _phoneNormalizerMock.Setup(n => n.Normalize(It.IsAny<string?>()))
            .Returns<string?>(s => s?.Trim().Replace(" ", "").Replace("-", ""));
        _emailServiceMock.Setup(s => s.SendEmailAsync(
                It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(EmailResult.Success("test-message"));
        _businessSettingsMock.Setup(s => s.GetIntAsync(
                BusinessSettingKeys.Mf02ClientOwnershipDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(30);
        _identityEvidenceProtectorMock.Setup(service => service.Protect(
                It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<string?>()))
            .Returns(new CandidateIdentityEvidence(false, null, null, null, null));

        _handler = new SubmitCandidateCommandHandler(
            _affiliateProfileRepositoryMock.Object,
            _candidateRepositoryMock.Object,
            _emailIdentityRepositoryMock.Object,
            _userRepositoryMock.Object,
            _jobRepositoryMock.Object,
            _candidateCvRepositoryMock.Object,
            _cvStorageServiceMock.Object,
            _submissionRepositoryMock.Object,
            _applicationRepositoryMock.Object,
            _financeRepositoryMock.Object,
            _consentRepositoryMock.Object,
            _notificationRepositoryMock.Object,
            _emailOutboxRepositoryMock.Object,
            _emailServiceMock.Object,
            _emailNormalizerMock.Object,
            _phoneNormalizerMock.Object,
            _unitOfWorkMock.Object,
            _auditLogServiceMock.Object,
            Options.Create(new SubmissionConsentSettings()),
            _loggerMock.Object,
            Mock.Of<ISubmissionConsentExpiryService>(),
            _businessSettingsMock.Object,
            _identityEvidenceProtectorMock.Object,
            _candidateDuplicateRepositoryMock.Object,
            _notifierMock.Object);
    }

    [Fact]
    public async Task Handle_WhenAffiliateProfileNotFound_ThrowsForbiddenException()
    {
        // Arrange
        var userId = Guid.NewGuid();
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((AffiliateProfile?)null);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = Guid.NewGuid(),
            FullName = "Nguyen Van A",
            Email = "candidate@example.com"
        };

        // Act & Assert
        var act = async () => await _handler.Handle(command, CancellationToken.None);
        await act.Should().ThrowAsync<ForbiddenException>()
            .WithMessage("Không tìm thấy hồ sơ Affiliate của bạn.");
    }

    [Fact]
    public async Task Handle_WhenAffiliateNotActiveOrVerified_ThrowsForbiddenException()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "PENDING" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = Guid.NewGuid(),
            FullName = "Nguyen Van A",
            Email = "candidate@example.com"
        };

        // Act & Assert
        var act = async () => await _handler.Handle(command, CancellationToken.None);
        await act.Should().ThrowAsync<ForbiddenException>()
            .WithMessage("Hồ sơ Affiliate chưa được kích hoạt hoặc phê duyệt.");
    }

    [Fact]
    public async Task Handle_WhenJobNotFound_ThrowsNotFoundException()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Job?)null);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Nguyen Van A",
            Email = "candidate@example.com"
        };

        // Act & Assert
        var act = async () => await _handler.Handle(command, CancellationToken.None);
        await act.Should().ThrowAsync<NotFoundException>()
            .WithMessage("Không tìm thấy công việc.");
    }

    [Fact]
    public async Task Handle_WhenJobNotActive_ThrowsBadRequestException()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Draft };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Nguyen Van A",
            Email = "candidate@example.com"
        };

        // Act & Assert
        var act = async () => await _handler.Handle(command, CancellationToken.None);
        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("Công việc hiện không ở trạng thái nhận hồ sơ ứng viên.");
    }

    [Fact]
    public async Task Handle_WhenRoleNotAllowedToSubmit_ThrowsForbiddenExceptionWithErrorCode()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Nguyen Van A",
            Email = "candidate@example.com",
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act & Assert
        var act = async () => await _handler.Handle(command, CancellationToken.None);
        var exception = await act.Should().ThrowAsync<ForbiddenException>();
        exception.Which.ErrorCode.Should().Be("SERVICE_TYPE_SUBMISSION_NOT_ALLOWED");
        exception.Which.Message.Should().Be("Your role is not allowed to submit candidates for this service type.");
    }

    [Fact]
    public async Task Handle_WhenCallerHasNoAffiliateRole_RejectsBeforeServiceTypeCheck()
    {
        var userId = Guid.NewGuid();
        var job = new Job
        {
            JobId = Guid.NewGuid(), Status = JobStatuses.Active,
            ServiceTypeId = Guid.NewGuid()
        };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            JobId = job.JobId, UserId = userId, FullName = "Candidate",
            RoleCodes = ["CANDIDATE"]
        }, default);

        var exception = await action.Should().ThrowAsync<ForbiddenException>();
        exception.Which.ErrorCode.Should().Be("JOB_NOT_ACCEPTING_AFFILIATE");
        _jobRepositoryMock.Verify(r => r.CanAnyRoleSubmitJobAsync(
            It.IsAny<Guid>(), It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenEmailAndPhoneBelongToDifferentCandidates_ThrowsConflictException()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var candidate1 = new Candidate { CandidateId = Guid.NewGuid(), Email = "a@example.com" };
        var candidate2 = new Candidate { CandidateId = Guid.NewGuid(), Phone = "0912345678" };

        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("a@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(candidate1);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedPhoneAsync("0912345678", It.IsAny<CancellationToken>()))
            .ReturnsAsync(candidate2);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Nguyen Van A",
            Email = "a@example.com",
            Phone = "0912345678",
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act & Assert
        var act = async () => await _handler.Handle(command, CancellationToken.None);
        await act.Should().ThrowAsync<ConflictException>()
            .WithMessage("Email và số điện thoại này thuộc về hai ứng viên khác nhau trong hệ thống.");
    }

    [Fact]
    public async Task Handle_WhenPhoneMatchesExistingCandidateButEmailDoesNot_ThrowsConflictException()
    {
        var userId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId });
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("attacker@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync((Candidate?)null);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedPhoneAsync("0912345678", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate
            {
                CandidateId = Guid.NewGuid(),
                Email = "owner@example.com",
                NormalizedEmail = "owner@example.com",
                Phone = "0912345678",
                NormalizedPhone = "0912345678",
                Status = "ACTIVE"
            });

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "attacker@example.com",
            Phone = "0912345678",
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        await action.Should().ThrowAsync<ConflictException>()
            .WithMessage("*email không khớp*");
        _submissionRepositoryMock.Verify(r => r.AddAsync(It.IsAny<Submission>(), It.IsAny<CancellationToken>()), Times.Never);
        _emailServiceMock.Verify(s => s.SendEmailAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Theory]
    [InlineData("ARCHIVED", false)]
    [InlineData("ACTIVE", true)]
    public async Task Handle_WhenResolvedCandidateIsNotEligible_ThrowsConflictException(string status, bool merged)
    {
        var userId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId });
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("candidate@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate
            {
                CandidateId = Guid.NewGuid(),
                Email = "candidate@example.com",
                NormalizedEmail = "candidate@example.com",
                Status = status,
                MergedIntoCandidateId = merged ? Guid.NewGuid() : null
            });

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "candidate@example.com",
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        await action.Should().ThrowAsync<ConflictException>()
            .WithMessage("*không thể nhận lượt nộp mới*");
        _submissionRepositoryMock.Verify(r => r.AddAsync(It.IsAny<Submission>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenCandidateNotFound_CreatesCandidateWithNullUserId_AndProceeds()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliateId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = affiliateId, UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Candidate?)null);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedPhoneAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Candidate?)null);

        Candidate? createdCandidate = null;
        _candidateRepositoryMock.Setup(r => r.AddAsync(It.IsAny<Candidate>(), It.IsAny<CancellationToken>()))
            .Callback<Candidate, CancellationToken>((c, ct) => createdCandidate = c)
            .Returns(Task.CompletedTask);

        var cvId = Guid.NewGuid();
        var stream = new MemoryStream(new byte[] { 1, 2, 3 });
        _cvStorageServiceMock.Setup(s => s.UploadAffiliateCvPdfAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadCvResult { CvId = cvId, CandidateId = Guid.NewGuid(), ObjectKey = "candidates/x/cvs/y.pdf", FileName = "cv.pdf", FileSizeBytes = 3, MimeType = "application/pdf" });
        _candidateCvRepositoryMock.Setup(r => r.GetByIdAsync(cvId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CandidateCv { CvId = cvId, Status = "ACTIVE" });

        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(It.IsAny<Guid>(), jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(It.IsAny<Guid>(), jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "New Candidate",
            Email = "new@example.com",
            Phone = "0987654321",
            FileStream = stream,
            FileName = "cv.pdf",
            FileSizeBytes = 3,
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act
        var result = await _handler.Handle(command, CancellationToken.None);

        // Assert
        result.Success.Should().BeTrue();
        createdCandidate.Should().NotBeNull();
        createdCandidate!.UserId.Should().BeNull(); // Candidate record created without app_user login account
        createdCandidate.FullName.Should().Be("New Candidate");
        result.Data!.CandidateId.Should().Be(createdCandidate.CandidateId);
        result.Data.AttributionId.Should().BeNull();
        result.Data.ApplicationId.Should().BeNull();
        result.Data.Status.Should().Be("PENDING_CONSENT");
        result.Data.AffiliateId.Should().Be(affiliateId);
        _candidateCvRepositoryMock.Verify(r => r.Update(It.IsAny<CandidateCv>()), Times.Never);
        _candidateDuplicateRepositoryMock.Verify(repository => repository.AddSnapshotAsync(
            It.Is<SubmissionIdentitySnapshot>(snapshot =>
                snapshot.SubmissionId == result.Data.SubmissionId &&
                snapshot.CvContentSha256 == null &&
                snapshot.AssertedContactSource == "AFFILIATE" &&
                snapshot.VerificationLevel == "ASSERTED"),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_DifferentContactWithExactCvAndName_CreatesReviewCaseWithoutHoldingConsent()
    {
        var userId = Guid.NewGuid();
        var affiliateId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var matchedCandidateId = Guid.NewGuid();
        var duplicateCaseId = Guid.NewGuid();
        const string contentHash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

        _affiliateProfileRepositoryMock.Setup(repository => repository.GetByUserIdAsync(
                userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = affiliateId, UserId = userId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(repository => repository.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job { JobId = jobId, Title = "Backend", Status = JobStatuses.Active, ServiceTypeId = serviceTypeId });
        _jobRepositoryMock.Setup(repository => repository.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(repository => repository.GetByNormalizedEmailAsync(
                "new-contact@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync((Candidate?)null);
        _candidateRepositoryMock.Setup(repository => repository.GetByNormalizedPhoneAsync(
                "0900000002", It.IsAny<CancellationToken>()))
            .ReturnsAsync((Candidate?)null);
        _cvStorageServiceMock.Setup(service => service.UploadAffiliateCvPdfAsync(
                It.IsAny<Guid>(), userId, It.IsAny<Stream>(), "cv.pdf", 3, null,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadCvResult
            {
                CvId = Guid.NewGuid(),
                ObjectKey = "candidate/new/cv.pdf",
                FileName = "cv.pdf",
                ContentSha256 = contentHash,
                FingerprintVersion = "binary-sha256-v1"
            });
        _identityEvidenceProtectorMock.Setup(service => service.Protect(
                "Nguyen Van A", "new-contact@example.com", "0900000002"))
            .Returns(new CandidateIdentityEvidence(
                true, "name-hmac", "email-hmac", "phone-hmac", "2026-10"));
        _candidateDuplicateRepositoryMock.Setup(repository => repository.FindStrongCvNameMatchAsync(
                It.IsAny<Guid>(), jobId, "name-hmac", contentHash, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CandidateDuplicateMatch(matchedCandidateId, Guid.NewGuid(), true));
        _candidateDuplicateRepositoryMock.Setup(repository => repository.GetOrCreateStrongMatchCaseAsync(
                It.IsAny<Guid>(), matchedCandidateId, It.IsAny<Guid>(), jobId, "2026-10",
                It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CandidateDuplicateCaseUpsertResult(
                new CandidateDuplicateCase { DuplicateCaseId = duplicateCaseId },
                true));

        var response = await _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Nguyen Van A",
            Email = "new-contact@example.com",
            Phone = "0900000002",
            FileStream = new MemoryStream([1, 2, 3]),
            FileName = "cv.pdf",
            FileSizeBytes = 3,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        response.Success.Should().BeTrue();
        response.Data!.Status.Should().Be("PENDING_CONSENT");
        _candidateDuplicateRepositoryMock.Verify(repository => repository.AddSnapshotAsync(
            It.Is<SubmissionIdentitySnapshot>(snapshot =>
                snapshot.NormalizedNameHash == "name-hmac" &&
                snapshot.EmailHmac == "email-hmac" &&
                snapshot.PhoneHmac == "phone-hmac" &&
                snapshot.CvContentSha256 == contentHash &&
                snapshot.HmacKeyVersion == "2026-10"),
            It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(unit => unit.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Exactly(2));
        _candidateDuplicateRepositoryMock.Verify(repository => repository.GetOrCreateStrongMatchCaseAsync(
            It.IsAny<Guid>(), matchedCandidateId, response.Data.SubmissionId, jobId, "2026-10",
            It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Once);
        _notifierMock.Verify(notifier => notifier.NotifyRoleAsync(
            "PLATFORM_ADMIN",
            It.Is<AppNotice>(notice =>
                notice.RelatedEntityType == "CANDIDATE_DUPLICATE_CASE" &&
                notice.RelatedEntityId == duplicateCaseId &&
                notice.RouteHint == "/admin/candidate-identity-claims"),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_WhenCandidateFoundByEmail_ReusesExistingCandidate()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliateId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = affiliateId, UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var existingCandidate = new Candidate { CandidateId = Guid.NewGuid(), FullName = "Existing", Email = "exist@example.com", Status = "ACTIVE" };
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("exist@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(existingCandidate);

        var cvId = Guid.NewGuid();
        var stream = new MemoryStream(new byte[] { 1, 2, 3 });
        _cvStorageServiceMock.Setup(s => s.UploadAffiliateCvPdfAsync(existingCandidate.CandidateId, It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadCvResult { CvId = cvId, CandidateId = existingCandidate.CandidateId, ObjectKey = "path", FileName = "cv.pdf", FileSizeBytes = 3, MimeType = "application/pdf" });

        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(existingCandidate.CandidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(existingCandidate.CandidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Existing",
            Email = "exist@example.com",
            FileStream = stream,
            FileName = "cv.pdf",
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act
        var result = await _handler.Handle(command, CancellationToken.None);

        // Assert
        result.Success.Should().BeTrue();
        result.Data!.CandidateId.Should().Be(existingCandidate.CandidateId);
        _candidateRepositoryMock.Verify(r => r.AddAsync(It.IsAny<Candidate>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_VerifiedAlias_UsesAccountCandidateAndTrustedPrimaryEmail()
    {
        var affiliateUserId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var canonicalCandidate = new Candidate
        {
            CandidateId = Guid.NewGuid(),
            UserId = candidateUserId,
            FullName = "Canonical Candidate",
            Email = "old@example.com",
            NormalizedEmail = "old@example.com",
            Status = "ACTIVE"
        };
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        _affiliateProfileRepositoryMock.Setup(x => x.GetByUserIdAsync(
                affiliateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile
            {
                AffiliateId = Guid.NewGuid(),
                UserId = affiliateUserId,
                Status = "ACTIVE"
            });
        _jobRepositoryMock.Setup(x => x.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                Title = "Backend Developer",
                Status = JobStatuses.Active,
                ServiceTypeId = serviceTypeId
            });
        _jobRepositoryMock.Setup(x => x.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(x => x.GetByNormalizedEmailAsync(
                "old@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync((Candidate?)null);
        _emailIdentityRepositoryMock.Setup(x => x.GetActiveByNormalizedEmailAsync(
                "old@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserEmailIdentity
            {
                EmailIdentityId = Guid.NewGuid(),
                UserId = candidateUserId,
                Email = "old@example.com",
                NormalizedEmail = "old@example.com",
                Kind = "ALIAS",
                Status = "VERIFIED",
                User = new AppUser { UserId = candidateUserId, Email = "primary@example.com", Status = "ACTIVE" }
            });
        _candidateRepositoryMock.Setup(x => x.GetByUserIdAsync(
                candidateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(canonicalCandidate);
        _userRepositoryMock.Setup(x => x.GetByIdAsync(candidateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AppUser { UserId = candidateUserId, Email = "primary@example.com", Status = "ACTIVE" });
        _emailIdentityRepositoryMock.Setup(x => x.GetPrimaryByUserIdAsync(
                candidateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserEmailIdentity
            {
                EmailIdentityId = Guid.NewGuid(),
                UserId = candidateUserId,
                Email = "primary@example.com",
                NormalizedEmail = "primary@example.com",
                Kind = "PRIMARY",
                Status = "VERIFIED"
            });
        _submissionRepositoryMock.Setup(x => x.GetAcceptedSubmissionAsync(
                canonicalCandidate.CandidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(x => x.GetByCandidateAndJobAsync(
                canonicalCandidate.CandidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);
        _cvStorageServiceMock.Setup(x => x.UploadAffiliateCvPdfAsync(
                canonicalCandidate.CandidateId, affiliateUserId, It.IsAny<Stream>(), "cv.pdf", 3,
                null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadCvResult
            {
                CvId = Guid.NewGuid(),
                CandidateId = canonicalCandidate.CandidateId,
                ObjectKey = "canonical/cv.pdf",
                FileName = "cv.pdf",
                FileSizeBytes = 3,
                MimeType = "application/pdf"
            });

        var response = await _handler.Handle(new SubmitCandidateCommand
        {
            UserId = affiliateUserId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "old@example.com",
            FileStream = new MemoryStream([1, 2, 3]),
            FileName = "cv.pdf",
            FileSizeBytes = 3,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        response.Data!.CandidateId.Should().Be(canonicalCandidate.CandidateId);
        _emailServiceMock.Verify(x => x.SendEmailAsync(
            "primary@example.com", It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Once);
        _candidateRepositoryMock.Verify(x => x.AddAsync(
            It.IsAny<Candidate>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_VerifiedAliasConflictsWithUnmergedEmailCandidate_ThrowsConflict()
    {
        var affiliateUserId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        _affiliateProfileRepositoryMock.Setup(x => x.GetByUserIdAsync(
                affiliateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = affiliateUserId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(x => x.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                Status = JobStatuses.Active,
                ServiceTypeId = serviceTypeId
            });
        _jobRepositoryMock.Setup(x => x.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(x => x.GetByNormalizedEmailAsync(
                "old@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate { CandidateId = Guid.NewGuid(), Status = "ACTIVE" });
        _emailIdentityRepositoryMock.Setup(x => x.GetActiveByNormalizedEmailAsync(
                "old@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserEmailIdentity
            {
                UserId = candidateUserId,
                Email = "old@example.com",
                NormalizedEmail = "old@example.com",
                Status = "VERIFIED",
                Kind = "ALIAS",
                User = new AppUser { UserId = candidateUserId, Status = "ACTIVE" }
            });
        _candidateRepositoryMock.Setup(x => x.GetByUserIdAsync(
                candidateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate
            {
                CandidateId = Guid.NewGuid(),
                UserId = candidateUserId,
                Status = "ACTIVE"
            });

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = affiliateUserId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "old@example.com",
            FileStream = new MemoryStream([1, 2, 3]),
            FileName = "cv.pdf",
            FileSizeBytes = 3,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        var error = await action.Should().ThrowAsync<ConflictException>();
        error.Which.ErrorCode.Should().Be("CANDIDATE_IDENTITY_MERGE_PENDING");
        _cvStorageServiceMock.Verify(x => x.UploadAffiliateCvPdfAsync(
            It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(),
            It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_VerifiedAliasAndPhonePointToDifferentCandidates_ThrowsConflict()
    {
        var affiliateUserId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var canonical = new Candidate { CandidateId = Guid.NewGuid(), UserId = candidateUserId, Status = "ACTIVE" };
        var phoneCandidate = new Candidate { CandidateId = Guid.NewGuid(), Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(x => x.GetByUserIdAsync(
                affiliateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = affiliateUserId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(x => x.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                Status = JobStatuses.Active,
                ServiceTypeId = serviceTypeId
            });
        _jobRepositoryMock.Setup(x => x.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _emailIdentityRepositoryMock.Setup(x => x.GetActiveByNormalizedEmailAsync(
                "old@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserEmailIdentity
            {
                UserId = candidateUserId,
                Email = "old@example.com",
                NormalizedEmail = "old@example.com",
                Status = "VERIFIED",
                Kind = "ALIAS",
                User = new AppUser { UserId = candidateUserId, Status = "ACTIVE" }
            });
        _candidateRepositoryMock.Setup(x => x.GetByUserIdAsync(
                candidateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(canonical);
        _candidateRepositoryMock.Setup(x => x.GetByNormalizedPhoneAsync(
                "0900000000", It.IsAny<CancellationToken>()))
            .ReturnsAsync(phoneCandidate);

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = affiliateUserId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "old@example.com",
            Phone = "0900000000",
            FileStream = new MemoryStream([1, 2, 3]),
            FileName = "cv.pdf",
            FileSizeBytes = 3,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        await action.Should().ThrowAsync<ConflictException>()
            .WithMessage("*hai ứng viên khác nhau*");
        _cvStorageServiceMock.Verify(x => x.UploadAffiliateCvPdfAsync(
            It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(),
            It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_CandidateAccountWithoutVerifiedPrimaryEmail_ThrowsConflictBeforeUpload()
    {
        var affiliateUserId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var candidate = new Candidate
        {
            CandidateId = Guid.NewGuid(),
            UserId = candidateUserId,
            Email = "candidate@example.com",
            NormalizedEmail = "candidate@example.com",
            Status = "ACTIVE"
        };
        _affiliateProfileRepositoryMock.Setup(x => x.GetByUserIdAsync(
                affiliateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = affiliateUserId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(x => x.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                Status = JobStatuses.Active,
                ServiceTypeId = serviceTypeId
            });
        _jobRepositoryMock.Setup(x => x.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(x => x.GetByNormalizedEmailAsync(
                "candidate@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(candidate);
        _userRepositoryMock.Setup(x => x.GetByIdAsync(candidateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AppUser { UserId = candidateUserId, Email = "candidate@example.com", Status = "ACTIVE" });

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = affiliateUserId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "candidate@example.com",
            FileStream = new MemoryStream([1, 2, 3]),
            FileName = "cv.pdf",
            FileSizeBytes = 3,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        var error = await action.Should().ThrowAsync<ConflictException>();
        error.Which.ErrorCode.Should().Be("CANDIDATE_PRIMARY_EMAIL_NOT_VERIFIED");
        _cvStorageServiceMock.Verify(x => x.UploadAffiliateCvPdfAsync(
            It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(),
            It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenNewCandidateTransactionFails_RollsBackAndRemovesUploadedObject()
    {
        var userId = Guid.NewGuid();
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" });
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId });
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync(
                "rollback@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync((Candidate?)null);
        _candidateRepositoryMock.Setup(r => r.AddAsync(It.IsAny<Candidate>(), It.IsAny<CancellationToken>()))
            .Returns(Task.CompletedTask);
        const string objectKey = "candidates/new/cvs/rollback.pdf";
        _cvStorageServiceMock.Setup(service => service.UploadAffiliateCvPdfAsync(
                It.IsAny<Guid>(), userId, It.IsAny<Stream>(), "cv.pdf", 3, null,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadCvResult
            {
                CvId = Guid.NewGuid(),
                ObjectKey = objectKey,
                FileName = "cv.pdf"
            });
        _unitOfWorkMock.Setup(unit => unit.CommitTransactionAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("database unavailable"));

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Rollback Candidate",
            Email = "rollback@example.com",
            FileStream = new MemoryStream(new byte[] { 1, 2, 3 }),
            FileName = "cv.pdf",
            FileSizeBytes = 3,
            RoleCodes = ["AFFILIATE"]
        }, CancellationToken.None);

        await action.Should().ThrowAsync<InvalidOperationException>();
        _unitOfWorkMock.Verify(unit => unit.RollbackTransactionAsync(
            It.IsAny<CancellationToken>()), Times.Once);
        _cvStorageServiceMock.Verify(service => service.CompensateUploadAsync(
            objectKey, It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(unit => unit.SaveChangesAsync(
            It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenCandidateFoundByPhone_ReusesExistingCandidate()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var existingCandidate = new Candidate { CandidateId = Guid.NewGuid(), FullName = "ByPhone", Email = "byphone@example.com", Phone = "0912345678", Status = "ACTIVE" };
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedPhoneAsync("0912345678", It.IsAny<CancellationToken>()))
            .ReturnsAsync(existingCandidate);

        var cvId = Guid.NewGuid();
        var stream = new MemoryStream(new byte[] { 1, 2, 3 });
        _cvStorageServiceMock.Setup(s => s.UploadAffiliateCvPdfAsync(existingCandidate.CandidateId, It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadCvResult { CvId = cvId, CandidateId = existingCandidate.CandidateId, ObjectKey = "path", FileName = "cv.pdf", FileSizeBytes = 3, MimeType = "application/pdf" });

        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(existingCandidate.CandidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(existingCandidate.CandidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "ByPhone",
            Phone = "0912345678",
            FileStream = stream,
            FileName = "cv.pdf",
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act
        var result = await _handler.Handle(command, CancellationToken.None);

        // Assert
        result.Success.Should().BeTrue();
        result.Data!.CandidateId.Should().Be(existingCandidate.CandidateId);
    }

    [Fact]
    public async Task Handle_WhenDuplicateSubmissionFound_RecordsBlockedDuplicate_DoesNotCreateAppOrAttribution_ThrowsConflict()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var candidateId = Guid.NewGuid();
        var existingCandidate = new Candidate { CandidateId = candidateId, FullName = "Dup", Email = "dup@example.com", Status = "ACTIVE" };
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("dup@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(existingCandidate);

        var previousSubmissionId = Guid.NewGuid();
        var acceptedSubmission = new Submission
        {
            SubmissionId = previousSubmissionId,
            CandidateId = candidateId,
            CvId = Guid.NewGuid(),
            JobId = jobId,
            Status = "ACCEPTED"
        };
        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(acceptedSubmission);

        Submission? blockedSubmission = null;
        _submissionRepositoryMock.Setup(r => r.AddAsync(It.IsAny<Submission>(), It.IsAny<CancellationToken>()))
            .Callback<Submission, CancellationToken>((s, ct) => blockedSubmission = s)
            .Returns(Task.CompletedTask);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Dup",
            Email = "dup@example.com",
            FileStream = new MemoryStream(new byte[] { 1, 2, 3 }),
            FileName = "duplicate.pdf",
            FileSizeBytes = 3,
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act & Assert
        var act = async () => await _handler.Handle(command, CancellationToken.None);
        var conflict = await act.Should().ThrowAsync<ConflictException>();
        conflict.WithMessage("Ứng viên này đã được nộp vào công việc này trước đó.");
        conflict.Which.ErrorCode.Should().Be("CANDIDATE_ALREADY_SUBMITTED");
        conflict.Which.Details.Should().BeNull();

        blockedSubmission.Should().NotBeNull();
        blockedSubmission!.Status.Should().Be("BLOCKED_DUPLICATE");
        blockedSubmission.DuplicateOfSubmissionId.Should().Be(previousSubmissionId);

        _applicationRepositoryMock.Verify(r => r.AddAsync(It.IsAny<JobApplication>(), It.IsAny<CancellationToken>()), Times.Never);
        _attributionRepositoryMock.Verify(r => r.AddAsync(It.IsAny<Attribution>(), It.IsAny<CancellationToken>()), Times.Never);
        _scoringTriggerMock.Verify(t => t.TriggerScoringAsync(It.IsAny<Mf03TriggerPayload>(), It.IsAny<CancellationToken>()), Times.Never);
        _cvStorageServiceMock.Verify(service => service.UploadAffiliateCvPdfAsync(
            It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(),
            It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenSubmissionIsAwaitingConsent_ReturnsStableConflictWithoutAffiliateIdentity()
    {
        var userId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var candidateId = Guid.NewGuid();
        var expiresAt = DateTime.UtcNow.AddHours(12);

        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                Status = JobStatuses.Active,
                ServiceTypeId = serviceTypeId
            });
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync(
                "pending@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate
            {
                CandidateId = candidateId,
                FullName = "Pending Candidate",
                Email = "pending@example.com",
                Status = "ACTIVE"
            });
        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);
        _submissionRepositoryMock.Setup(r => r.GetPendingConsentSubmissionAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Submission
            {
                SubmissionId = Guid.NewGuid(),
                CandidateId = candidateId,
                JobId = jobId,
                CvId = Guid.NewGuid(),
                SubmittedBy = Guid.NewGuid(),
                Source = "AFFILIATE",
                Status = "PENDING_CONSENT",
                Consent = new SubmissionConsent
                {
                    ConsentId = Guid.NewGuid(),
                    SubmissionId = Guid.NewGuid(),
                    RecipientEmail = "pending@example.com",
                    TokenHash = "hash",
                    Status = "PENDING",
                    ExpiresAt = expiresAt
                }
            });

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Pending Candidate",
            Email = "pending@example.com",
            FileStream = new MemoryStream([1, 2, 3]),
            FileName = "pending.pdf",
            FileSizeBytes = 3,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        var conflict = await action.Should().ThrowAsync<ConflictException>();
        conflict.Which.ErrorCode.Should().Be("CANDIDATE_ALREADY_SUBMITTED");
        conflict.Which.Details.Should().ContainKey("existingSubmissionStatus")
            .WhoseValue.Should().Be("PENDING_CONSENT");
        conflict.Which.Details.Should().ContainKey("consentExpiresAt")
            .WhoseValue.Should().Be(expiresAt);
        conflict.Which.Details.Should().NotContainKey("submittedBy");
        conflict.Which.Details.Should().NotContainKey("affiliateId");
        _cvStorageServiceMock.Verify(service => service.UploadAffiliateCvPdfAsync(
            It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(),
            It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenCandidateIsOwnedByClientForHeadhunt_BlocksBeforeCvUpload()
    {
        var affiliateUserId = Guid.NewGuid();
        var candidateId = Guid.NewGuid();
        var companyId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();

        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(
                affiliateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile
            {
                AffiliateId = Guid.NewGuid(),
                UserId = affiliateUserId,
                Status = "ACTIVE"
            });
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                CompanyId = companyId,
                ServiceTypeId = serviceTypeId,
                ServiceType = new ServiceType
                {
                    ServiceTypeId = serviceTypeId,
                    Code = "HEADHUNT_COD",
                    Name = "Headhunt"
                },
                Status = JobStatuses.Active
            });
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync(
                "owned@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate
            {
                CandidateId = candidateId,
                FullName = "Owned Candidate",
                Email = "owned@example.com",
                Status = "ACTIVE"
            });
        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);
        _applicationRepositoryMock.Setup(r => r.ExistsForCandidateAndCompanySinceAsync(
                candidateId,
                companyId,
                It.Is<DateTime>(since => since >= DateTime.UtcNow.AddDays(-30).AddMinutes(-1)),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = affiliateUserId,
            JobId = jobId,
            FullName = "Owned Candidate",
            Email = "owned@example.com",
            FileStream = new MemoryStream([1, 2, 3]),
            FileName = "owned.pdf",
            FileSizeBytes = 3,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        var conflict = await action.Should().ThrowAsync<ConflictException>();
        conflict.Which.ErrorCode.Should().Be("CANDIDATE_OWNED_BY_CLIENT");
        conflict.Which.Details.Should().ContainKey("ownershipDays").WhoseValue.Should().Be(30);
        _cvStorageServiceMock.Verify(service => service.UploadAffiliateCvPdfAsync(
            It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(),
            It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
        _submissionRepositoryMock.Verify(repository => repository.AddAsync(
            It.IsAny<Submission>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenSameAffiliateResubmitsAcceptedCandidate_ReturnsOwnSubmissionConflictWithoutDuplicateRecord()
    {
        var userId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var candidateId = Guid.NewGuid();
        var previousSubmissionId = Guid.NewGuid();

        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                Status = JobStatuses.Active,
                ServiceTypeId = serviceTypeId
            });
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("own@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate
            {
                CandidateId = candidateId,
                FullName = "Own Candidate",
                Email = "own@example.com",
                Status = "ACTIVE"
            });
        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Submission
            {
                SubmissionId = previousSubmissionId,
                CandidateId = candidateId,
                CvId = Guid.NewGuid(),
                JobId = jobId,
                SubmittedBy = userId,
                Status = "ACCEPTED"
            });

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Own Candidate",
            Email = "own@example.com",
            FileStream = new MemoryStream([1, 2, 3]),
            FileName = "own.pdf",
            FileSizeBytes = 3,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        var conflict = await action.Should().ThrowAsync<ConflictException>();
        conflict.WithMessage("Bạn đã giới thiệu ứng viên này vào vị trí này trước đó.");
        conflict.Which.ErrorCode.Should().Be("CANDIDATE_ALREADY_SUBMITTED");
        conflict.Which.Details.Should().ContainKey("isOwnSubmission").WhoseValue.Should().Be(true);
        conflict.Which.Details.Should().ContainKey("existingSubmissionId").WhoseValue.Should().Be(previousSubmissionId);
        conflict.Which.Details.Should().ContainKey("existingSubmissionStatus").WhoseValue.Should().Be("ACCEPTED");
        conflict.Which.Details.Should().NotContainKey("submittedBy");
        conflict.Which.Details.Should().NotContainKey("affiliateId");

        _submissionRepositoryMock.Verify(r => r.AddAsync(It.IsAny<Submission>(), It.IsAny<CancellationToken>()), Times.Never);
        _cvStorageServiceMock.Verify(service => service.UploadAffiliateCvPdfAsync(
            It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(),
            It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenSameAffiliateResubmitsPendingConsent_ReturnsOwnSubmissionConflictWithSubmissionId()
    {
        var userId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var candidateId = Guid.NewGuid();
        var pendingSubmissionId = Guid.NewGuid();
        var expiresAt = DateTime.UtcNow.AddHours(18);

        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                Status = JobStatuses.Active,
                ServiceTypeId = serviceTypeId
            });
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("own-pending@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate
            {
                CandidateId = candidateId,
                FullName = "Own Pending",
                Email = "own-pending@example.com",
                Status = "ACTIVE"
            });
        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);
        _submissionRepositoryMock.Setup(r => r.GetPendingConsentSubmissionAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Submission
            {
                SubmissionId = pendingSubmissionId,
                CandidateId = candidateId,
                JobId = jobId,
                CvId = Guid.NewGuid(),
                SubmittedBy = userId,
                Source = "AFFILIATE",
                Status = "PENDING_CONSENT",
                Consent = new SubmissionConsent
                {
                    ConsentId = Guid.NewGuid(),
                    SubmissionId = pendingSubmissionId,
                    RecipientEmail = "own-pending@example.com",
                    TokenHash = "hash",
                    Status = "PENDING",
                    ExpiresAt = expiresAt
                }
            });

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Own Pending",
            Email = "own-pending@example.com",
            FileStream = new MemoryStream([1, 2, 3]),
            FileName = "own-pending.pdf",
            FileSizeBytes = 3,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        var conflict = await action.Should().ThrowAsync<ConflictException>();
        conflict.WithMessage("Bạn đã giới thiệu ứng viên này vào vị trí này và đang chờ ứng viên xác nhận.");
        conflict.Which.ErrorCode.Should().Be("CANDIDATE_ALREADY_SUBMITTED");
        conflict.Which.Details.Should().ContainKey("isOwnSubmission").WhoseValue.Should().Be(true);
        conflict.Which.Details.Should().ContainKey("existingSubmissionId").WhoseValue.Should().Be(pendingSubmissionId);
        conflict.Which.Details.Should().ContainKey("existingSubmissionStatus").WhoseValue.Should().Be("PENDING_CONSENT");
        conflict.Which.Details.Should().ContainKey("consentExpiresAt").WhoseValue.Should().Be(expiresAt);
    }

    [Fact]
    public async Task Handle_WhenSameAffiliateSubmitsCandidateOwnedByClient_ReturnsOwnClientOwnedConflict()
    {
        var affiliateUserId = Guid.NewGuid();
        var candidateId = Guid.NewGuid();
        var companyId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var ownSubmissionId = Guid.NewGuid();

        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(affiliateUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = affiliateUserId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                CompanyId = companyId,
                ServiceTypeId = serviceTypeId,
                ServiceType = new ServiceType
                {
                    ServiceTypeId = serviceTypeId,
                    Code = "HEADHUNT_COD",
                    Name = "Headhunt"
                },
                Status = JobStatuses.Active
            });
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("own-client@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate
            {
                CandidateId = candidateId,
                FullName = "Own Client Candidate",
                Email = "own-client@example.com",
                Status = "ACTIVE"
            });
        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(
                candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);
        _applicationRepositoryMock.Setup(r => r.ExistsForCandidateAndCompanySinceAsync(
                candidateId,
                companyId,
                It.Is<DateTime>(since => since >= DateTime.UtcNow.AddDays(-30).AddMinutes(-1)),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _applicationRepositoryMock.Setup(r => r.GetLatestSubmissionIdForAffiliateAndCompanySinceAsync(
                candidateId,
                companyId,
                affiliateUserId,
                It.Is<DateTime>(since => since >= DateTime.UtcNow.AddDays(-30).AddMinutes(-1)),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(ownSubmissionId);

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = affiliateUserId,
            JobId = jobId,
            FullName = "Own Client Candidate",
            Email = "own-client@example.com",
            FileStream = new MemoryStream([1, 2, 3]),
            FileName = "own-client.pdf",
            FileSizeBytes = 3,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        var conflict = await action.Should().ThrowAsync<ConflictException>();
        conflict.WithMessage("Bạn đã giới thiệu ứng viên này cho doanh nghiệp này trong vòng 30 ngày qua*");
        conflict.Which.ErrorCode.Should().Be("CANDIDATE_OWNED_BY_CLIENT");
        conflict.Which.Details.Should().ContainKey("ownershipDays").WhoseValue.Should().Be(30);
        conflict.Which.Details.Should().ContainKey("isOwnSubmission").WhoseValue.Should().Be(true);
        conflict.Which.Details.Should().ContainKey("existingSubmissionId").WhoseValue.Should().Be(ownSubmissionId);
        _submissionRepositoryMock.Verify(repository => repository.AddAsync(
            It.IsAny<Submission>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenCandidateIsNew_RejectsExistingCvId()
    {
        var userId = Guid.NewGuid();
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" });
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId });
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync(
                "new@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync((Candidate?)null);

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "New Candidate",
            Email = "new@example.com",
            CvId = Guid.NewGuid(),
            RoleCodes = ["AFFILIATE"]
        }, CancellationToken.None);

        await action.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*ứng viên chưa tồn tại*");
        _candidateRepositoryMock.Verify(r => r.AddAsync(
            It.IsAny<Candidate>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(r => r.BeginTransactionAsync(
            It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenValidAffiliateSubmission_CreatesAcceptedSubmission_App_Attribution_TriggersMf03()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliateId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = affiliateId, UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var candidateId = Guid.NewGuid();
        var existingCandidate = new Candidate { CandidateId = candidateId, FullName = "Valid Candidate", Email = "valid@example.com", Status = "ACTIVE" };
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("valid@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(existingCandidate);

        var cvId = Guid.NewGuid();
        var cv = new CandidateCv { CvId = cvId, CandidateId = candidateId, Status = "ACTIVE", SourceFileUrl = "path.pdf", CreationMethod = "AFFILIATE_UPLOAD", UploadedByUserId = userId, AffiliateReuseStatus = "ALLOWED" };
        _candidateCvRepositoryMock.Setup(r => r.GetByIdAsync(cvId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(cv);

        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);

        Submission? createdSubmission = null;
        _submissionRepositoryMock.Setup(r => r.AddAsync(It.IsAny<Submission>(), It.IsAny<CancellationToken>()))
            .Callback<Submission, CancellationToken>((s, ct) => createdSubmission = s)
            .Returns(Task.CompletedTask);

        JobApplication? createdApplication = null;
        _applicationRepositoryMock.Setup(r => r.AddAsync(It.IsAny<JobApplication>(), It.IsAny<CancellationToken>()))
            .Callback<JobApplication, CancellationToken>((a, ct) => createdApplication = a)
            .Returns(Task.CompletedTask);

        Attribution? createdAttribution = null;
        _attributionRepositoryMock.Setup(r => r.AddAsync(It.IsAny<Attribution>(), It.IsAny<CancellationToken>()))
            .Callback<Attribution, CancellationToken>((attr, ct) => createdAttribution = attr)
            .Returns(Task.CompletedTask);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Valid Candidate",
            Email = "valid@example.com",
            CvId = cvId,
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act
        var response = await _handler.Handle(command, CancellationToken.None);

        // Assert
        response.Success.Should().BeTrue();
        response.Data.Should().NotBeNull();
        response.Data!.Status.Should().Be("PENDING_CONSENT");
        response.Data.AiStatus.Should().Be("NOT_QUEUED");
        response.Data.IsReplacement.Should().BeFalse();
        response.Data.ReplacementSlotId.Should().BeNull();
        response.Data.ReplacementForPlacementId.Should().BeNull();

        createdSubmission.Should().NotBeNull();
        createdSubmission!.Status.Should().Be("PENDING_CONSENT");
        createdSubmission.Source.Should().Be("AFFILIATE");
        createdSubmission.SubmittedBy.Should().Be(userId);

        createdApplication.Should().BeNull();
        createdAttribution.Should().BeNull();

        _unitOfWorkMock.Verify(u => u.CommitTransactionAsync(It.IsAny<CancellationToken>()), Times.Once);
        _scoringTriggerMock.Verify(t => t.TriggerScoringAsync(
            It.IsAny<Mf03TriggerPayload>(), It.IsAny<CancellationToken>()), Times.Never);
        _auditLogServiceMock.Verify(a => a.AddAsync(
            It.Is<AuditEntry>(entry => entry.Action == AuditActions.AffiliateSubmissionCreated && entry.EntityId == createdSubmission.SubmissionId),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Handle_WhenHeadhuntJobIsSubmitted_ReturnsAvailableReplacementContext(bool hasOpenSlot)
    {
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var serviceTypeId = Guid.NewGuid();
        var job = new Job
        {
            JobId = Guid.NewGuid(),
            Status = JobStatuses.Active,
            ServiceTypeId = serviceTypeId,
            ServiceType = new ServiceType
            {
                ServiceTypeId = serviceTypeId,
                Code = ServiceTypeCodes.HeadhuntCod,
                Name = "Headhunt COD"
            }
        };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var candidate = new Candidate
        {
            CandidateId = Guid.NewGuid(),
            FullName = "Replacement Candidate",
            Email = "replacement@example.com",
            NormalizedEmail = "replacement@example.com",
            Status = "ACTIVE"
        };
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync(
                candidate.NormalizedEmail, It.IsAny<CancellationToken>()))
            .ReturnsAsync(candidate);
        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(
                candidate.CandidateId, job.JobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(
                candidate.CandidateId, job.JobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);

        var cv = new CandidateCv
        {
            CvId = Guid.NewGuid(),
            CandidateId = candidate.CandidateId,
            Status = "ACTIVE",
            SourceFileUrl = "replacement.pdf",
            CreationMethod = "AFFILIATE_UPLOAD",
            UploadedByUserId = userId,
            AffiliateReuseStatus = "ALLOWED"
        };
        _candidateCvRepositoryMock.Setup(r => r.GetByIdAsync(cv.CvId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(cv);

        var slot = new ReplacementSlot
        {
            ReplacementSlotId = Guid.NewGuid(),
            JobId = job.JobId,
            OriginalPlacementId = Guid.NewGuid(),
            Status = ReplacementSlotStates.Open,
            OpenedAt = DateTime.UtcNow.AddDays(-1),
            ExpiresAt = DateTime.UtcNow.AddDays(29)
        };
        _financeRepositoryMock.Setup(r => r.GetEarliestOpenReplacementSlotForJobAsync(
                job.JobId, It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(hasOpenSlot ? slot : null);

        Submission? createdSubmission = null;
        _submissionRepositoryMock.Setup(r => r.AddAsync(It.IsAny<Submission>(), It.IsAny<CancellationToken>()))
            .Callback<Submission, CancellationToken>((value, _) => createdSubmission = value)
            .Returns(Task.CompletedTask);

        var response = await _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = job.JobId,
            FullName = candidate.FullName,
            Email = candidate.Email,
            CvId = cv.CvId,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        createdSubmission.Should().NotBeNull();
        createdSubmission!.ReplacementSlotId.Should().Be(hasOpenSlot ? slot.ReplacementSlotId : null);
        response.Data!.IsReplacement.Should().Be(hasOpenSlot);
        response.Data.ReplacementSlotId.Should().Be(hasOpenSlot ? slot.ReplacementSlotId : null);
        response.Data.ReplacementForPlacementId.Should().Be(hasOpenSlot ? slot.OriginalPlacementId : null);
        _financeRepositoryMock.Verify(r => r.GetEarliestOpenReplacementSlotForJobAsync(
            job.JobId, It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_WhenConcurrentRaceViolatesUniqueConstraint_RollsBack_DeletesUploadedCv_AndThrowsConflict()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliateId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = affiliateId, UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var candidateId = Guid.NewGuid();
        var candidate = new Candidate { CandidateId = candidateId, FullName = "Racing Candidate", Email = "race@example.com", Status = "ACTIVE" };
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("race@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(candidate);

        // Initial duplicate query returns null for both (both requests think they are first)
        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);

        var cvId = Guid.NewGuid();
        var stream = new MemoryStream(new byte[] { 1, 2, 3 });
        _cvStorageServiceMock.Setup(s => s.UploadAffiliateCvPdfAsync(candidateId, userId, stream, "cv.pdf", 3, null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadCvResult
            {
                CvId = cvId,
                CandidateId = candidateId,
                ObjectKey = "candidates/race/cvs/cv.pdf",
                FileName = "cv.pdf"
            });

        // Database throws 23505 unique constraint violation on commit
        _unitOfWorkMock.Setup(u => u.CommitTransactionAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("duplicate key value violates unique constraint \"uq_submission_one_accepted\" 23505"));

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Racing Candidate",
            Email = "race@example.com",
            FileStream = stream,
            FileName = "cv.pdf",
            FileSizeBytes = 3,
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act
        Func<Task> act = async () => await _handler.Handle(command, CancellationToken.None);

        // Assert
        var conflict = await act.Should().ThrowAsync<ConflictException>();
        conflict.WithMessage("*đã được nộp vào công việc này trước đó*");
        conflict.Which.ErrorCode.Should().Be("CANDIDATE_ALREADY_SUBMITTED");

        _unitOfWorkMock.Verify(u => u.RollbackTransactionAsync(It.IsAny<CancellationToken>()), Times.Once);
        _cvStorageServiceMock.Verify(s => s.CompensateUploadAsync(
            "candidates/race/cvs/cv.pdf", It.IsAny<CancellationToken>()), Times.Once);
        _scoringTriggerMock.Verify(t => t.TriggerScoringAsync(It.IsAny<Mf03TriggerPayload>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenSubmissionAwaitsConsent_DoesNotInvokeScoring()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliateId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = affiliateId, UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var candidateId = Guid.NewGuid();
        var candidate = new Candidate { CandidateId = candidateId, FullName = "Candidate", Email = "c@example.com", Status = "ACTIVE" };
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("c@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(candidate);

        var cvId = Guid.NewGuid();
        var cv = new CandidateCv { CvId = cvId, CandidateId = candidateId, Status = "ACTIVE", SourceFileUrl = "path.pdf", CreationMethod = "AFFILIATE_UPLOAD", UploadedByUserId = userId, AffiliateReuseStatus = "ALLOWED" };
        _candidateCvRepositoryMock.Setup(r => r.GetByIdAsync(cvId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(cv);

        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);

        // MF-03 downstream service fails
        _scoringTriggerMock.Setup(t => t.TriggerScoringAsync(It.IsAny<Mf03TriggerPayload>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("MF-03 AI service unavailable"));

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "c@example.com",
            CvId = cvId,
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act
        Func<Task> act = async () => await _handler.Handle(command, CancellationToken.None);

        await act.Should().NotThrowAsync();
        _unitOfWorkMock.Verify(u => u.CommitTransactionAsync(It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(u => u.RollbackTransactionAsync(It.IsAny<CancellationToken>()), Times.Never);
        _scoringTriggerMock.Verify(t => t.TriggerScoringAsync(It.IsAny<Mf03TriggerPayload>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenAffiliateBSubmitsCandidateAlreadySubmittedByAffiliateA_BlockedDuplicate_CannotStealAttribution()
    {
        // Arrange
        var affiliateAId = Guid.NewGuid();
        var affiliateBUserId = Guid.NewGuid();
        var affiliateBId = Guid.NewGuid();
        var affiliateB = new AffiliateProfile { AffiliateId = affiliateBId, UserId = affiliateBUserId, Status = "ACTIVE" };

        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(affiliateBUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliateB);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var candidateId = Guid.NewGuid();
        var candidate = new Candidate { CandidateId = candidateId, FullName = "Contested Candidate", Email = "contested@example.com", Status = "ACTIVE" };
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("contested@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(candidate);

        var cvId = Guid.NewGuid();
        var cv = new CandidateCv { CvId = cvId, CandidateId = candidateId, Status = "ACTIVE", SourceFileUrl = "path.pdf", CreationMethod = "AFFILIATE_UPLOAD", UploadedByUserId = affiliateBUserId, AffiliateReuseStatus = "ALLOWED" };
        _candidateCvRepositoryMock.Setup(r => r.GetByIdAsync(cvId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(cv);

        // Previous winning submission by Affiliate A
        var winningSubmissionId = Guid.NewGuid();
        var acceptedSubmissionA = new Submission
        {
            SubmissionId = winningSubmissionId,
            CandidateId = candidateId,
            JobId = jobId,
            SubmittedBy = Guid.NewGuid(),
            Source = "AFFILIATE",
            Status = "ACCEPTED"
        };
        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(acceptedSubmissionA);

        var existingApp = new JobApplication
        {
            ApplicationId = Guid.NewGuid(),
            JobId = jobId,
            CandidateId = candidateId,
            AcceptedSubmissionId = winningSubmissionId
        };
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(candidateId, jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(existingApp);

        var command = new SubmitCandidateCommand
        {
            UserId = affiliateBUserId,
            JobId = jobId,
            FullName = "Contested Candidate",
            Email = "contested@example.com",
            CvId = cvId,
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act
        Func<Task> act = async () => await _handler.Handle(command, CancellationToken.None);

        // Assert - Duplicate blocked!
        await act.Should().ThrowAsync<ConflictException>()
            .WithMessage("*đã được nộp vào công việc này trước đó*");

        // Affiliate B cannot steal attribution or create application
        _applicationRepositoryMock.Verify(a => a.AddAsync(It.IsAny<JobApplication>(), It.IsAny<CancellationToken>()), Times.Never);
        _attributionRepositoryMock.Verify(a => a.AddAsync(It.IsAny<Attribution>(), It.IsAny<CancellationToken>()), Times.Never);
        _scoringTriggerMock.Verify(t => t.TriggerScoringAsync(It.IsAny<Mf03TriggerPayload>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenSameCandidateSubmittedToDifferentJob_AllowedAndCreatesSecondApplication()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var job2Id = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job2 = new Job { JobId = job2Id, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(job2Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job2);

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var candidateId = Guid.NewGuid();
        var candidate = new Candidate { CandidateId = candidateId, FullName = "Candidate", Email = "c@example.com", Status = "ACTIVE" };
        _candidateRepositoryMock.Setup(r => r.GetByNormalizedEmailAsync("c@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(candidate);

        var cvId = Guid.NewGuid();
        var cv = new CandidateCv { CvId = cvId, CandidateId = candidateId, Status = "ACTIVE", SourceFileUrl = "path.pdf", CreationMethod = "AFFILIATE_UPLOAD", UploadedByUserId = userId, AffiliateReuseStatus = "ALLOWED" };
        _candidateCvRepositoryMock.Setup(r => r.GetByIdAsync(cvId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(cv);

        // For Job 2, candidate has NOT been submitted yet
        _submissionRepositoryMock.Setup(r => r.GetAcceptedSubmissionAsync(candidateId, job2Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Submission?)null);
        _applicationRepositoryMock.Setup(r => r.GetByCandidateAndJobAsync(candidateId, job2Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync((JobApplication?)null);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = job2Id,
            FullName = "Candidate",
            Email = "c@example.com",
            CvId = cvId,
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act
        var response = await _handler.Handle(command, CancellationToken.None);

        // Assert - Allowed for different Job!
        response.Success.Should().BeTrue();
        response.Data!.JobId.Should().Be(job2Id);
        response.Data.Status.Should().Be("PENDING_CONSENT");
        _applicationRepositoryMock.Verify(a => a.AddAsync(It.IsAny<JobApplication>(), It.IsAny<CancellationToken>()), Times.Never);
        _attributionRepositoryMock.Verify(a => a.AddAsync(It.IsAny<Attribution>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenServiceTypeDenied_DoesNotUploadOrPersistCv_DoesNotTriggerMf03()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        // Disallowed
        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);

        var stream = new MemoryStream(new byte[] { 1, 2, 3 });
        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "c@example.com",
            FileStream = stream,
            FileName = "cv.pdf",
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act
        Func<Task> act = async () => await _handler.Handle(command, CancellationToken.None);

        // Assert
        var ex = await act.Should().ThrowAsync<ForbiddenException>();
        ex.Which.ErrorCode.Should().Be("SERVICE_TYPE_SUBMISSION_NOT_ALLOWED");

        // Verify NO CV upload, NO DB persistence, NO MF-03
        _cvStorageServiceMock.Verify(s => s.UploadAffiliateCvPdfAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<long>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
        _submissionRepositoryMock.Verify(s => s.AddAsync(It.IsAny<Submission>(), It.IsAny<CancellationToken>()), Times.Never);
        _applicationRepositoryMock.Verify(a => a.AddAsync(It.IsAny<JobApplication>(), It.IsAny<CancellationToken>()), Times.Never);
        _attributionRepositoryMock.Verify(a => a.AddAsync(It.IsAny<Attribution>(), It.IsAny<CancellationToken>()), Times.Never);
        _scoringTriggerMock.Verify(t => t.TriggerScoringAsync(It.IsAny<Mf03TriggerPayload>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenJobClosed_ThrowsBadRequestException()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Closed };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "c@example.com",
            RoleCodes = new[] { "AFFILIATE" }
        };

        // Act
        Func<Task> act = async () => await _handler.Handle(command, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("Công việc hiện không ở trạng thái nhận hồ sơ ứng viên.");
    }

    [Fact]
    public async Task Handle_WhenMultiRoleUserOnlyHasCandidateServicePermission_RejectsAffiliateSubmission()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var affiliate = new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" };
        _affiliateProfileRepositoryMock.Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliate);

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        var job = new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId };
        _jobRepositoryMock.Setup(r => r.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        var multiRoles = new[] { "CANDIDATE", "AFFILIATE", "INTERNAL_HR" };

        _jobRepositoryMock.Setup(r => r.CanAnyRoleSubmitJobAsync(
                serviceTypeId,
                It.Is<IReadOnlyCollection<string>>(roles => roles.Count == 1 && roles.Contains(JobAccessPolicy.AffiliateRole)),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "c@example.com",
            RoleCodes = multiRoles
        };

        // Act
        var action = () => _handler.Handle(command, CancellationToken.None);

        // Assert
        var exception = await action.Should().ThrowAsync<ForbiddenException>();
        exception.Which.ErrorCode.Should().Be("SERVICE_TYPE_SUBMISSION_NOT_ALLOWED");
        _candidateRepositoryMock.Verify(r => r.GetByNormalizedEmailAsync(
            It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Theory]
    [InlineData("FILE_UPLOAD")]
    [InlineData("AFFILIATE_UPLOAD")]
    public async Task Handle_WhenCvIsPrivateOrOwnedByAnotherAffiliate_ThrowsForbidden(string creationMethod)
    {
        var userId = Guid.NewGuid();
        _affiliateProfileRepositoryMock
            .Setup(repository => repository.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile
            {
                AffiliateId = Guid.NewGuid(),
                UserId = userId,
                Status = "ACTIVE"
            });

        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        _jobRepositoryMock
            .Setup(repository => repository.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job { JobId = jobId, Status = JobStatuses.Active, ServiceTypeId = serviceTypeId });
        _jobRepositoryMock
            .Setup(repository => repository.CanAnyRoleSubmitJobAsync(
                serviceTypeId,
                It.IsAny<IReadOnlyCollection<string>>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var candidateId = Guid.NewGuid();
        _candidateRepositoryMock
            .Setup(repository => repository.GetByNormalizedEmailAsync("owner@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate { CandidateId = candidateId, Email = "owner@example.com", Status = "ACTIVE" });

        var cvId = Guid.NewGuid();
        _candidateCvRepositoryMock
            .Setup(repository => repository.GetByIdAsync(cvId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CandidateCv
            {
                CvId = cvId,
                CandidateId = candidateId,
                CreationMethod = creationMethod,
                UploadedByUserId = creationMethod == "AFFILIATE_UPLOAD" ? Guid.NewGuid() : null,
                Status = "ACTIVE",
                SourceFileUrl = "private.pdf"
            });

        var command = new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "CV Owner",
            Email = "owner@example.com",
            CvId = cvId,
            RoleCodes = ["AFFILIATE"]
        };

        var action = () => _handler.Handle(command, CancellationToken.None);

        await action.Should().ThrowAsync<ForbiddenException>()
            .WithMessage("*không được sử dụng CV riêng*");
        _submissionRepositoryMock.Verify(
            repository => repository.AddAsync(It.IsAny<Submission>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task Handle_WhenReusingCandidateFromLibrary_UsesPersistedIdentityAndCv()
    {
        var userId = Guid.NewGuid();
        var candidateId = Guid.NewGuid();
        var cvId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        _affiliateProfileRepositoryMock.Setup(repository => repository.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(repository => repository.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                ServiceTypeId = serviceTypeId,
                Status = JobStatuses.Active
            });
        _jobRepositoryMock.Setup(repository => repository.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _submissionRepositoryMock.Setup(repository => repository.GetAffiliateCandidateCvAccessAsync(
                userId, candidateId, cvId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateCandidateCvAccessRecord(candidateId, cvId, "library.pdf"));
        _candidateRepositoryMock.Setup(repository => repository.GetByIdAsync(candidateId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate
            {
                CandidateId = candidateId,
                FullName = "Persisted Candidate",
                Email = "persisted@example.com",
                NormalizedEmail = "persisted@example.com",
                Status = "ACTIVE"
            });

        Submission? createdSubmission = null;
        _submissionRepositoryMock.Setup(repository => repository.AddAsync(It.IsAny<Submission>(), It.IsAny<CancellationToken>()))
            .Callback<Submission, CancellationToken>((submission, _) => createdSubmission = submission)
            .Returns(Task.CompletedTask);

        var result = await _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            CandidateId = candidateId,
            CvId = cvId,
            FullName = "Tampered Name",
            Email = "tampered@example.com",
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        result.Data!.CandidateId.Should().Be(candidateId);
        result.Data.CvId.Should().Be(cvId);
        createdSubmission.Should().NotBeNull();
        createdSubmission!.CandidateId.Should().Be(candidateId);
        createdSubmission.CvId.Should().Be(cvId);
        _emailServiceMock.Verify(service => service.SendEmailAsync(
            "persisted@example.com", It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Once);
        _candidateCvRepositoryMock.Verify(repository => repository.GetByIdAsync(
            It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
        _cvStorageServiceMock.Verify(service => service.UploadAffiliateCvPdfAsync(
            It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<long>(),
            It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Theory]
    [InlineData("NOT_GRANTED")]
    [InlineData("REVOKED")]
    public async Task Handle_WhenDirectCvIdReuseIsNotAllowed_ThrowsForbiddenBeforeTransaction(
        string reuseStatus)
    {
        var userId = Guid.NewGuid();
        var candidateId = Guid.NewGuid();
        var cvId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        _affiliateProfileRepositoryMock.Setup(repository => repository.GetByUserIdAsync(
                userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile
            {
                AffiliateId = Guid.NewGuid(),
                UserId = userId,
                Status = "ACTIVE"
            });
        _jobRepositoryMock.Setup(repository => repository.GetByIdAsync(
                jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                ServiceTypeId = serviceTypeId,
                Status = JobStatuses.Active
            });
        _jobRepositoryMock.Setup(repository => repository.CanAnyRoleSubmitJobAsync(
                serviceTypeId,
                It.IsAny<IReadOnlyCollection<string>>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _candidateRepositoryMock.Setup(repository => repository.GetByNormalizedEmailAsync(
                "candidate@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Candidate
            {
                CandidateId = candidateId,
                Email = "candidate@example.com",
                Status = "ACTIVE"
            });
        _candidateCvRepositoryMock.Setup(repository => repository.GetByIdAsync(
                cvId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CandidateCv
            {
                CvId = cvId,
                CandidateId = candidateId,
                CreationMethod = "AFFILIATE_UPLOAD",
                UploadedByUserId = userId,
                AffiliateReuseStatus = reuseStatus,
                Status = "ACTIVE",
                SourceFileUrl = "private.pdf"
            });

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            FullName = "Candidate",
            Email = "candidate@example.com",
            CvId = cvId,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        var exception = await action.Should().ThrowAsync<ForbiddenException>();
        exception.Which.ErrorCode.Should().Be("CV_REUSE_NOT_ALLOWED");
        _unitOfWorkMock.Verify(unit => unit.BeginTransactionAsync(
            It.IsAny<CancellationToken>()), Times.Never);
        _submissionRepositoryMock.Verify(repository => repository.AddAsync(
            It.IsAny<Submission>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenCandidateCvIsNotInAffiliateLibrary_ThrowsNotFound()
    {
        var userId = Guid.NewGuid();
        var candidateId = Guid.NewGuid();
        var cvId = Guid.NewGuid();
        var jobId = Guid.NewGuid();
        var serviceTypeId = Guid.NewGuid();
        _affiliateProfileRepositoryMock.Setup(repository => repository.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AffiliateProfile { AffiliateId = Guid.NewGuid(), UserId = userId, Status = "ACTIVE" });
        _jobRepositoryMock.Setup(repository => repository.GetByIdAsync(jobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Job
            {
                JobId = jobId,
                ServiceTypeId = serviceTypeId,
                Status = JobStatuses.Active
            });
        _jobRepositoryMock.Setup(repository => repository.CanAnyRoleSubmitJobAsync(
                serviceTypeId, It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _submissionRepositoryMock.Setup(repository => repository.GetAffiliateCandidateCvAccessAsync(
                userId, candidateId, cvId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((AffiliateCandidateCvAccessRecord?)null);

        var action = () => _handler.Handle(new SubmitCandidateCommand
        {
            UserId = userId,
            JobId = jobId,
            CandidateId = candidateId,
            CvId = cvId,
            RoleCodes = [JobAccessPolicy.AffiliateRole]
        }, CancellationToken.None);

        await action.Should().ThrowAsync<NotFoundException>();
        _submissionRepositoryMock.Verify(repository => repository.AddAsync(
            It.IsAny<Submission>(), It.IsAny<CancellationToken>()), Times.Never);
    }
}
