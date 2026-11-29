using FluentAssertions;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Features.Auth.Commands.RegisterClient;
using HRConnect.Domain.Entities;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;

namespace HRConnect.UnitTests.Features.Auth.RegisterClient;

public class RegisterClientCommandHandlerTests
{
    private readonly Mock<IUserRepository> _userRepositoryMock;
    private readonly Mock<IUserEmailIdentityRepository> _userEmailIdentityRepositoryMock;
    private readonly Mock<ICompanyRepository> _companyRepositoryMock;
    private readonly Mock<ICompanyUserRepository> _companyUserRepositoryMock;
    private readonly Mock<ICompanyVerificationRequestRepository> _companyVerificationRequestRepositoryMock;
    private readonly Mock<IUserTokenRepository> _userTokenRepositoryMock;
    private readonly Mock<IEmailOutboxRepository> _emailOutboxRepositoryMock;
    private readonly Mock<IAuditLogService> _auditLogServiceMock;
    private readonly Mock<IUnitOfWork> _unitOfWorkMock;
    private readonly Mock<IPasswordHasher> _passwordHasherMock;
    private readonly Mock<IOtpService> _otpServiceMock;
    private readonly Mock<IPhoneNormalizer> _phoneNormalizerMock;
    private readonly Mock<IEmailNormalizer> _emailNormalizerMock;
    private readonly Mock<IEmailService> _emailServiceMock;
    private readonly Mock<ILogger<RegisterClientCommandHandler>> _loggerMock;
    private readonly IOptions<AuthenticationSettings> _authOptions;

    private readonly RegisterClientCommandHandler _handler;

    public RegisterClientCommandHandlerTests()
    {
        _userRepositoryMock = new Mock<IUserRepository>();
        _userEmailIdentityRepositoryMock = new Mock<IUserEmailIdentityRepository>();
        _companyRepositoryMock = new Mock<ICompanyRepository>();
        _companyUserRepositoryMock = new Mock<ICompanyUserRepository>();
        _companyVerificationRequestRepositoryMock = new Mock<ICompanyVerificationRequestRepository>();
        _userTokenRepositoryMock = new Mock<IUserTokenRepository>();
        _emailOutboxRepositoryMock = new Mock<IEmailOutboxRepository>();
        _auditLogServiceMock = new Mock<IAuditLogService>();
        _unitOfWorkMock = new Mock<IUnitOfWork>();
        _passwordHasherMock = new Mock<IPasswordHasher>();
        _otpServiceMock = new Mock<IOtpService>();
        _phoneNormalizerMock = new Mock<IPhoneNormalizer>();
        _emailNormalizerMock = new Mock<IEmailNormalizer>();
        _emailServiceMock = new Mock<IEmailService>();
        _loggerMock = new Mock<ILogger<RegisterClientCommandHandler>>();

        _authOptions = Options.Create(new AuthenticationSettings
        {
            Otp = new OtpSettings
            {
                Length = 6,
                ExpirationMinutes = 15
            }
        });

        _handler = new RegisterClientCommandHandler(
            _userRepositoryMock.Object,
            _userEmailIdentityRepositoryMock.Object,
            _companyRepositoryMock.Object,
            _companyUserRepositoryMock.Object,
            _companyVerificationRequestRepositoryMock.Object,
            _userTokenRepositoryMock.Object,
            _emailOutboxRepositoryMock.Object,
            _auditLogServiceMock.Object,
            _unitOfWorkMock.Object,
            _passwordHasherMock.Object,
            _otpServiceMock.Object,
            _phoneNormalizerMock.Object,
            _emailNormalizerMock.Object,
            _emailServiceMock.Object,
            _authOptions,
            _loggerMock.Object);
    }

    private (AppUser User, CompanyVerificationRequest Request, Company Company) SetupRejectedCompany(RegisterClientCommand command)
    {
        var user = new AppUser { UserId = Guid.NewGuid(), Email = command.Email, PasswordHash = "hash", Status = "PENDING", EmailVerifiedAt = DateTime.UtcNow };
        var company = new Company { CompanyId = Guid.NewGuid(), CompanyName = "Old name", TaxCode = "0100000001", VerificationStatus = "REJECTED" };
        var request = new CompanyVerificationRequest
        {
            CompanyVerificationRequestId = Guid.NewGuid(), CompanyId = company.CompanyId, SubmittedBy = user.UserId,
            Status = "REJECTED", ReviewNote = "Sai mã số thuế", SubmittedPayload = "{}", ReviewedAt = DateTime.UtcNow
        };
        _emailNormalizerMock.Setup(x => x.Normalize(command.Email)).Returns(command.Email);
        _userRepositoryMock.Setup(x => x.ExistsByEmailAsync(command.Email, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        _userRepositoryMock.Setup(x => x.GetByEmailAsync(command.Email, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        _companyVerificationRequestRepositoryMock.Setup(x => x.GetByUserIdAsync(user.UserId, It.IsAny<CancellationToken>())).ReturnsAsync(request);
        _companyRepositoryMock.Setup(x => x.GetByIdAsync(company.CompanyId, It.IsAny<CancellationToken>())).ReturnsAsync(company);
        return (user, request, company);
    }

    [Fact]
    public async Task Handle_WhenCompanyWasRejected_AndPasswordMatches_ResubmitsForReview()
    {
        var command = new RegisterClientCommand("rejected@example.com", "Password@123", "Tran Thi B", "0912345678", "New name", "0100000002");
        var (_, request, company) = SetupRejectedCompany(command);
        _passwordHasherMock.Setup(x => x.Verify("Password@123", "hash")).Returns(true);

        var result = await _handler.Handle(command, CancellationToken.None);

        result.Data!.Status.Should().Be("PENDING_ADMIN_APPROVAL");
        request.Status.Should().Be("UNDER_REVIEW");
        request.ReviewedAt.Should().BeNull();
        company.VerificationStatus.Should().Be("UNDER_REVIEW");
        company.CompanyName.Should().Be("New name");
        company.TaxCode.Should().Be("0100000002");
        _unitOfWorkMock.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_WhenCompanyWasRejected_AndPasswordDiffers_IsRefused()
    {
        var command = new RegisterClientCommand("rejected2@example.com", "Wrong@123", "Tran Thi B", "0912345678", "New name");
        var (_, request, _) = SetupRejectedCompany(command);
        _passwordHasherMock.Setup(x => x.Verify("Wrong@123", "hash")).Returns(false);

        var act = async () => await _handler.Handle(command, CancellationToken.None);

        (await act.Should().ThrowAsync<ConflictException>()).Which.ErrorCode.Should().Be("COMPANY_RESUBMIT_PASSWORD_MISMATCH");
        request.Status.Should().Be("REJECTED");
    }

    [Fact]
    public async Task Handle_ShouldThrowConflictException_WhenEmailAlreadyExists()
    {
        var command = new RegisterClientCommand(
            Email: "client@example.com",
            Password: "Password@123",
            FullName: "Tran Thi B",
            Phone: "0912345678",
            CompanyName: "ABC Technology"
        );

        _emailNormalizerMock.Setup(x => x.Normalize(command.Email)).Returns("client@example.com");
        _userRepositoryMock.Setup(x => x.ExistsByEmailAsync("client@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var act = async () => await _handler.Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<ConflictException>()
            .WithMessage("*Email này đã được sử dụng*");
    }

    [Fact]
    public async Task Handle_ShouldRejectRegistration_WhenEmailBelongsToAnotherActiveIdentity()
    {
        var command = new RegisterClientCommand(
            "alias@example.com", "Password@123", "Tran Thi Client", "0912345678", "ABC Technology");
        _emailNormalizerMock.Setup(x => x.Normalize(command.Email)).Returns("alias@example.com");
        _userRepositoryMock
            .Setup(x => x.ExistsByEmailAsync("alias@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);
        _userEmailIdentityRepositoryMock
            .Setup(x => x.GetActiveByNormalizedEmailAsync("alias@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserEmailIdentity
            {
                Email = "alias@example.com",
                NormalizedEmail = "alias@example.com",
                User = new AppUser { Email = "primary@example.com" }
            });

        var action = () => _handler.Handle(command, CancellationToken.None);

        var exception = await action.Should().ThrowAsync<ConflictException>();
        exception.Which.ErrorCode.Should().Be("EMAIL_ALREADY_LINKED_AS_ALIAS");
        exception.Which.Message.Should().Contain("p***y@example.com");
        _userRepositoryMock.Verify(
            x => x.AddAsync(It.IsAny<AppUser>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(
            x => x.BeginTransactionAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_WhenEmailIsPendingVerification_ReturnsRecoverableConflictWithoutSending()
    {
        const string email = "pending-client@example.com";
        var command = new RegisterClientCommand(
            email, "Password@123", "Pending Client", "0912345678", "Pending Company");
        _emailNormalizerMock.Setup(x => x.Normalize(email)).Returns(email);
        _userRepositoryMock.Setup(x => x.ExistsByEmailAsync(email, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        _userRepositoryMock.Setup(x => x.GetByEmailAsync(email, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AppUser
            {
                UserId = Guid.NewGuid(), Email = email, PasswordHash = "hash", Status = "PENDING"
            });

        var action = () => _handler.Handle(command, CancellationToken.None);

        var exception = await action.Should().ThrowAsync<ConflictException>();
        exception.Which.ErrorCode.Should().Be("EMAIL_PENDING_VERIFICATION");
        _emailServiceMock.Verify(service => service.SendEmailAsync(
            It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Handle_ShouldThrowConflictException_WhenTaxCodeAlreadyExists()
    {
        var command = new RegisterClientCommand(
            Email: "newclient@example.com",
            Password: "Password@123",
            FullName: "Tran Thi B",
            Phone: "0912345678",
            CompanyName: "ABC Technology",
            TaxCode: "0123456789"
        );

        _emailNormalizerMock.Setup(x => x.Normalize(command.Email)).Returns("newclient@example.com");
        _userRepositoryMock.Setup(x => x.ExistsByEmailAsync("newclient@example.com", It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);
        _companyRepositoryMock.Setup(x => x.ExistsByTaxCodeAsync("0123456789", It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var act = async () => await _handler.Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<ConflictException>()
            .WithMessage("*Mã số thuế này đã được đăng ký*");
    }

    [Fact]
    public async Task Handle_ShouldSuccessfullyRegisterClientCompany_WithoutGrantingRole()
    {
        var command = new RegisterClientCommand(
            Email: "hr@abctech.vn",
            Password: "Password@123",
            FullName: "Tran Thi B",
            Phone: "0912345678",
            CompanyName: "ABC Technology",
            TaxCode: "0123456789"
        );

        _emailNormalizerMock.Setup(x => x.Normalize(command.Email)).Returns("hr@abctech.vn");
        _phoneNormalizerMock.Setup(x => x.Normalize(command.Phone)).Returns("+84912345678");
        _userRepositoryMock.Setup(x => x.ExistsByEmailAsync("hr@abctech.vn", It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);
        _companyRepositoryMock.Setup(x => x.ExistsByTaxCodeAsync("0123456789", It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);
        _passwordHasherMock.Setup(x => x.Hash(command.Password)).Returns("hashed_password_client");
        _otpServiceMock.Setup(x => x.GenerateNumericOtp(6)).Returns("998877");
        _otpServiceMock.Setup(x => x.HashOtp("998877")).Returns("hashed_otp_client");
        _emailServiceMock.Setup(x => x.SendEmailAsync(
                command.Email,
                It.IsAny<string>(),
                It.Is<string>(body => body.Contains("998877")),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(EmailResult.Success("message-id"));

        AppUser? capturedUser = null;
        _userRepositoryMock.Setup(x => x.AddAsync(It.IsAny<AppUser>(), It.IsAny<CancellationToken>()))
            .Callback<AppUser, CancellationToken>((u, ct) => capturedUser = u)
            .Returns(Task.CompletedTask);

        Company? capturedCompany = null;
        _companyRepositoryMock.Setup(x => x.AddAsync(It.IsAny<Company>(), It.IsAny<CancellationToken>()))
            .Callback<Company, CancellationToken>((c, ct) => capturedCompany = c)
            .Returns(Task.CompletedTask);

        CompanyUser? capturedCompanyUser = null;
        _companyUserRepositoryMock.Setup(x => x.AddAsync(It.IsAny<CompanyUser>(), It.IsAny<CancellationToken>()))
            .Callback<CompanyUser, CancellationToken>((cu, ct) => capturedCompanyUser = cu)
            .Returns(Task.CompletedTask);

        CompanyVerificationRequest? capturedReq = null;
        _companyVerificationRequestRepositoryMock.Setup(x => x.AddAsync(It.IsAny<CompanyVerificationRequest>(), It.IsAny<CancellationToken>()))
            .Callback<CompanyVerificationRequest, CancellationToken>((r, ct) => capturedReq = r)
            .Returns(Task.CompletedTask);

        EmailOutbox? capturedOutbox = null;
        _emailOutboxRepositoryMock.Setup(x => x.AddAsync(It.IsAny<EmailOutbox>(), It.IsAny<CancellationToken>()))
            .Callback<EmailOutbox, CancellationToken>((outbox, _) => capturedOutbox = outbox)
            .Returns(Task.CompletedTask);

        var response = await _handler.Handle(command, CancellationToken.None);

        response.Should().NotBeNull();
        response.Success.Should().BeTrue();
        response.Data!.Status.Should().Be("PENDING_EMAIL_VERIFICATION");
        response.Data.Email.Should().Be("hr@abctech.vn");

        capturedUser.Should().NotBeNull();
        capturedUser!.Status.Should().Be("PENDING");
        capturedUser.EmailVerifiedAt.Should().BeNull();
        _userEmailIdentityRepositoryMock.Verify(x => x.AddAsync(
            It.Is<UserEmailIdentity>(identity =>
                identity.UserId == capturedUser.UserId &&
                identity.NormalizedEmail == "hr@abctech.vn" &&
                identity.Kind == "PRIMARY" &&
                identity.Status == "PENDING"),
            It.IsAny<CancellationToken>()), Times.Once);

        capturedCompany.Should().NotBeNull();
        capturedCompany!.CompanyName.Should().Be("ABC Technology");
        capturedCompany.VerificationStatus.Should().Be("PENDING");

        capturedCompanyUser.Should().NotBeNull();
        capturedCompanyUser!.CompanyId.Should().Be(capturedCompany.CompanyId);
        capturedCompanyUser.UserId.Should().Be(capturedUser.UserId);
        capturedCompanyUser.IsPrimaryContact.Should().BeTrue();
        capturedCompanyUser.Status.Should().Be("ACTIVE");

        capturedReq.Should().NotBeNull();
        capturedReq!.CompanyId.Should().Be(capturedCompany.CompanyId);
        capturedReq.SubmittedBy.Should().Be(capturedUser.UserId);
        capturedReq.Status.Should().Be("PENDING");

        capturedOutbox.Should().NotBeNull();
        capturedOutbox!.Status.Should().Be("SENT");
        capturedOutbox.SentAt.Should().NotBeNull();
        capturedOutbox.Payload.Should().NotContain("998877");

        _unitOfWorkMock.Verify(x => x.BeginTransactionAsync(It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(x => x.CommitTransactionAsync(It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
        _emailServiceMock.VerifyAll();
    }

    [Fact]
    public async Task Handle_ShouldKeepRegistrationRecoverable_WhenEmailProviderFails()
    {
        var command = new RegisterClientCommand(
            "client-mail-failure@example.com", "Password@123", "Client Mail Failure", null, "Mail Failure Co");
        _emailNormalizerMock.Setup(x => x.Normalize(command.Email)).Returns(command.Email);
        _userRepositoryMock.Setup(x => x.ExistsByEmailAsync(command.Email, It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);
        _passwordHasherMock.Setup(x => x.Hash(command.Password)).Returns("password-hash");
        _otpServiceMock.Setup(x => x.GenerateNumericOtp(6)).Returns("123456");
        _otpServiceMock.Setup(x => x.HashOtp("123456")).Returns("otp-hash");
        _emailServiceMock.Setup(x => x.SendEmailAsync(
                command.Email, It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(EmailResult.Failure("provider unavailable"));

        EmailOutbox? outbox = null;
        _emailOutboxRepositoryMock.Setup(x => x.AddAsync(It.IsAny<EmailOutbox>(), It.IsAny<CancellationToken>()))
            .Callback<EmailOutbox, CancellationToken>((value, _) => outbox = value);

        var response = await _handler.Handle(command, CancellationToken.None);

        response.Success.Should().BeTrue();
        response.Data!.Status.Should().Be("PENDING_EMAIL_VERIFICATION");
        outbox!.Status.Should().Be("FAILED");
        outbox.RetryCount.Should().Be(1);
        outbox.LastError.Should().Be("provider unavailable");
        _unitOfWorkMock.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }
}
