using FluentAssertions;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Features.Affiliates.Commands.ResendSubmissionConsent;
using HRConnect.Application.Features.SubmissionConsents.Common;
using HRConnect.Domain.Entities;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using Xunit;

namespace HRConnect.UnitTests.Features.Affiliates;

public sealed class ResendSubmissionConsentCommandHandlerTests
{
    [Fact]
    public async Task Handle_OwnPendingSubmission_RotatesTokenAndSendsEmail()
    {
        var ownerId = Guid.NewGuid();
        var consent = CreateConsent(ownerId);
        var oldHash = consent.TokenHash;
        var oldConcurrencyToken = consent.ConcurrencyToken;
        var repository = new Mock<ISubmissionConsentRepository>();
        repository.Setup(x => x.GetBySubmissionIdAsync(consent.SubmissionId, It.IsAny<CancellationToken>())).ReturnsAsync(consent);
        var email = new Mock<IEmailService>();
        string? emailHtml = null;
        email.Setup(x => x.SendEmailAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .Callback<string, string, string, CancellationToken>((_, _, html, _) => emailHtml = html)
            .ReturnsAsync(EmailResult.Success("message-id"));
        var unitOfWork = new Mock<IUnitOfWork>();

        var handler = new ResendSubmissionConsentCommandHandler(
            repository.Object, Mock.Of<IEmailOutboxRepository>(), email.Object,
            Mock.Of<IAuditLogService>(), unitOfWork.Object,
            Options.Create(new SubmissionConsentSettings { ResendCooldownMinutes = 2, MaxEmailSends = 5 }),
            Mock.Of<ILogger<ResendSubmissionConsentCommandHandler>>(),
            Mock.Of<ISubmissionConsentExpiryService>());

        var result = await handler.Handle(new ResendSubmissionConsentCommand(consent.SubmissionId, ownerId), CancellationToken.None);

        result.EmailDeliveryStatus.Should().Be("SENT");
        consent.TokenHash.Should().NotBe(oldHash);
        consent.ConcurrencyToken.Should().NotBe(oldConcurrencyToken);
        consent.EmailSendCount.Should().Be(2);
        emailHtml.Should().Contain("#token=").And.NotContain("#submissionId=");
        email.Verify(x => x.SendEmailAsync(consent.RecipientEmail, It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_CandidateWithAccount_SendsDirectTokenLinkAndOptionalAccountLoginLink()
    {
        var ownerId = Guid.NewGuid();
        var consent = CreateConsent(ownerId, candidateHasAccount: true);
        var repository = new Mock<ISubmissionConsentRepository>();
        repository.Setup(x => x.GetBySubmissionIdAsync(consent.SubmissionId, It.IsAny<CancellationToken>())).ReturnsAsync(consent);
        var email = new Mock<IEmailService>();
        string? emailHtml = null;
        email.Setup(x => x.SendEmailAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .Callback<string, string, string, CancellationToken>((_, _, html, _) => emailHtml = html)
            .ReturnsAsync(EmailResult.Success("message-id"));

        var handler = new ResendSubmissionConsentCommandHandler(
            repository.Object, Mock.Of<IEmailOutboxRepository>(), email.Object,
            Mock.Of<IAuditLogService>(), Mock.Of<IUnitOfWork>(),
            Options.Create(new SubmissionConsentSettings { ResendCooldownMinutes = 2, MaxEmailSends = 5 }),
            Mock.Of<ILogger<ResendSubmissionConsentCommandHandler>>(),
            Mock.Of<ISubmissionConsentExpiryService>());

        await handler.Handle(new ResendSubmissionConsentCommand(consent.SubmissionId, ownerId), CancellationToken.None);

        emailHtml.Should().Contain("#token=")
            .And.Contain($"#submissionId={consent.SubmissionId}")
            .And.Contain("đăng nhập để xác nhận");
    }

    [Fact]
    public async Task Handle_AdminSettingOverridesAppSettings_ForMaxSends()
    {
        var ownerId = Guid.NewGuid();
        var consent = CreateConsent(ownerId);
        var repository = new Mock<ISubmissionConsentRepository>();
        repository.Setup(x => x.GetBySubmissionIdAsync(consent.SubmissionId, It.IsAny<CancellationToken>())).ReturnsAsync(consent);
        var settings = new Mock<HRConnect.Application.Common.Settings.IAdminBusinessSettings>();
        settings.Setup(s => s.GetIntAsync(HRConnect.Application.Common.Settings.BusinessSettingKeys.ConsentMaxEmailSends, It.IsAny<CancellationToken>()))
            .ReturnsAsync(consent.EmailSendCount);
        var handler = new ResendSubmissionConsentCommandHandler(
            repository.Object, Mock.Of<IEmailOutboxRepository>(), Mock.Of<IEmailService>(),
            Mock.Of<IAuditLogService>(), Mock.Of<IUnitOfWork>(),
            Options.Create(new SubmissionConsentSettings { ResendCooldownMinutes = 2, MaxEmailSends = 5 }),
            Mock.Of<ILogger<ResendSubmissionConsentCommandHandler>>(),
            Mock.Of<ISubmissionConsentExpiryService>(), settings.Object);

        var action = () => handler.Handle(new ResendSubmissionConsentCommand(consent.SubmissionId, ownerId), CancellationToken.None);

        await action.Should().ThrowAsync<ConflictException>();
    }

    [Fact]
    public async Task Handle_DifferentAffiliate_IsForbidden()
    {
        var consent = CreateConsent(Guid.NewGuid());
        var repository = new Mock<ISubmissionConsentRepository>();
        repository.Setup(x => x.GetBySubmissionIdAsync(consent.SubmissionId, It.IsAny<CancellationToken>())).ReturnsAsync(consent);
        var handler = new ResendSubmissionConsentCommandHandler(
            repository.Object, Mock.Of<IEmailOutboxRepository>(), Mock.Of<IEmailService>(),
            Mock.Of<IAuditLogService>(), Mock.Of<IUnitOfWork>(), Options.Create(new SubmissionConsentSettings()),
            Mock.Of<ILogger<ResendSubmissionConsentCommandHandler>>(),
            Mock.Of<ISubmissionConsentExpiryService>());

        var action = () => handler.Handle(new ResendSubmissionConsentCommand(consent.SubmissionId, Guid.NewGuid()), CancellationToken.None);
        await action.Should().ThrowAsync<ForbiddenException>();
    }

    [Fact]
    public async Task Handle_ExpiredConsent_UsesSharedExpiryFlowAndReturnsConflict()
    {
        var ownerId = Guid.NewGuid();
        var consent = CreateConsent(ownerId);
        consent.ExpiresAt = DateTime.UtcNow.AddMinutes(-1);
        var repository = new Mock<ISubmissionConsentRepository>();
        repository.Setup(x => x.GetBySubmissionIdAsync(consent.SubmissionId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(consent);
        var expiryService = new Mock<ISubmissionConsentExpiryService>();
        expiryService.Setup(service => service.ExpireAsync(
                consent, It.IsAny<DateTime>(), ownerId, "CONSENT_RESEND", It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        var handler = new ResendSubmissionConsentCommandHandler(
            repository.Object, Mock.Of<IEmailOutboxRepository>(), Mock.Of<IEmailService>(),
            Mock.Of<IAuditLogService>(), Mock.Of<IUnitOfWork>(), Options.Create(new SubmissionConsentSettings()),
            Mock.Of<ILogger<ResendSubmissionConsentCommandHandler>>(), expiryService.Object);

        var action = () => handler.Handle(
            new ResendSubmissionConsentCommand(consent.SubmissionId, ownerId), CancellationToken.None);

        await action.Should().ThrowAsync<ConflictException>();
        expiryService.Verify(service => service.ExpireAsync(
            consent, It.IsAny<DateTime>(), ownerId, "CONSENT_RESEND", It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_ConcurrentUpdate_DoesNotSendSecondEmail()
    {
        var ownerId = Guid.NewGuid();
        var consent = CreateConsent(ownerId);
        var repository = new Mock<ISubmissionConsentRepository>();
        repository.Setup(x => x.GetBySubmissionIdAsync(consent.SubmissionId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(consent);
        var email = new Mock<IEmailService>();
        var unitOfWork = new Mock<IUnitOfWork>();
        unitOfWork.Setup(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new ConflictException(
                "Dữ liệu vừa được xử lý bởi một yêu cầu khác.",
                "CONCURRENT_UPDATE"));
        var handler = new ResendSubmissionConsentCommandHandler(
            repository.Object, Mock.Of<IEmailOutboxRepository>(), email.Object,
            Mock.Of<IAuditLogService>(), unitOfWork.Object,
            Options.Create(new SubmissionConsentSettings { ResendCooldownMinutes = 2, MaxEmailSends = 5 }),
            Mock.Of<ILogger<ResendSubmissionConsentCommandHandler>>(),
            Mock.Of<ISubmissionConsentExpiryService>());

        var action = () => handler.Handle(
            new ResendSubmissionConsentCommand(consent.SubmissionId, ownerId),
            CancellationToken.None);

        var exception = await action.Should().ThrowAsync<ConflictException>();
        exception.Which.ErrorCode.Should().Be("CONCURRENT_UPDATE");
        email.Verify(x => x.SendEmailAsync(
            It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task Handle_WithinCooldown_TellsVietnamTimeToRetry()
    {
        // UI-02 (test 20/10): the wait message shows Vietnam time (UTC+7), not a raw UTC timestamp.
        var ownerId = Guid.NewGuid();
        var consent = CreateConsent(ownerId);
        consent.EmailSentAt = DateTime.UtcNow.AddSeconds(-10);
        var expected = consent.EmailSentAt.Value.AddMinutes(2).AddHours(7).ToString("HH:mm:ss dd/MM/yyyy");
        var repository = new Mock<ISubmissionConsentRepository>();
        repository.Setup(x => x.GetBySubmissionIdAsync(consent.SubmissionId, It.IsAny<CancellationToken>())).ReturnsAsync(consent);
        var email = new Mock<IEmailService>();

        var handler = new ResendSubmissionConsentCommandHandler(
            repository.Object, Mock.Of<IEmailOutboxRepository>(), email.Object,
            Mock.Of<IAuditLogService>(), Mock.Of<IUnitOfWork>(),
            Options.Create(new SubmissionConsentSettings { ResendCooldownMinutes = 2, MaxEmailSends = 5 }),
            Mock.Of<ILogger<ResendSubmissionConsentCommandHandler>>(),
            Mock.Of<ISubmissionConsentExpiryService>());

        var action = () => handler.Handle(new ResendSubmissionConsentCommand(consent.SubmissionId, ownerId), CancellationToken.None);

        (await action.Should().ThrowAsync<ConflictException>())
            .Which.Message.Should().Contain(expected).And.Contain("(giờ Việt Nam)");
        email.Verify(x => x.SendEmailAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    private static SubmissionConsent CreateConsent(Guid ownerId, bool candidateHasAccount = false)
    {
        var candidate = new Candidate
        {
            CandidateId = Guid.NewGuid(),
            UserId = candidateHasAccount ? Guid.NewGuid() : null,
            FullName = "Candidate",
            Email = "candidate@example.com"
        };
        var job = new Job { JobId = Guid.NewGuid(), Title = "Developer", Company = new Company { CompanyName = "Company" } };
        var submission = new Submission
        {
            SubmissionId = Guid.NewGuid(), CandidateId = candidate.CandidateId, Candidate = candidate,
            JobId = job.JobId, Job = job, SubmittedBy = ownerId, Source = "AFFILIATE", Status = "PENDING_CONSENT"
        };
        return new SubmissionConsent
        {
            ConsentId = Guid.NewGuid(), SubmissionId = submission.SubmissionId, Submission = submission,
            RecipientEmail = candidate.Email, TokenHash = "old-hash", Status = "PENDING",
            RequestedAt = DateTime.UtcNow.AddMinutes(-10), ExpiresAt = DateTime.UtcNow.AddHours(24),
            EmailSendCount = 1, EmailSentAt = DateTime.UtcNow.AddMinutes(-10), UpdatedAt = DateTime.UtcNow.AddMinutes(-10)
        };
    }
}
