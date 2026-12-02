using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Finance.Common;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Application.Features.Jobs.ServiceAgreements;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using Moq;
using Xunit;

namespace HRConnect.UnitTests.Features.Jobs;

public class ServiceAgreementFlowTests
{
    private readonly Mock<IJobRepository> _jobs = new();
    private readonly Mock<IServiceAgreementRepository> _agreements = new();
    private readonly Mock<ICompanyUserRepository> _companyUsers = new();
    private readonly Mock<IUserRepository> _users = new();
    private readonly Mock<IAgreementPdfRenderer> _pdfRenderer = new();
    private readonly Mock<IFileStorageService> _storage = new();
    private readonly Mock<INotificationRepository> _notifications = new();
    private readonly Mock<IAuditLogService> _audit = new();
    private readonly Mock<IUnitOfWork> _uow = new();

    public ServiceAgreementFlowTests()
    {
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
        _pdfRenderer.Setup(x => x.RenderAgreementPdf(It.IsAny<ServiceAgreement>(), It.IsAny<Job>(), It.IsAny<Company>(), It.IsAny<bool>()))
            .Returns(new byte[] { 1, 2, 3, 4 });
        _storage.Setup(x => x.UploadAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync("agreements/doc.pdf");
    }

    private (Job job, Company company, AppUser clientUser, CompanyUser clientMember) CreateTestJob(string serviceTypeCode)
    {
        var companyId = Guid.NewGuid();
        var company = new Company
        {
            CompanyId = companyId,
            CompanyName = "FPT Software",
            TaxCode = "0101248141",
            Address = "Khu CNC Hoa Lac, Ha Noi"
        };

        var clientUserId = Guid.NewGuid();
        var clientUser = new AppUser
        {
            UserId = clientUserId,
            Email = "ceo@fpt-software.com",
            DisplayName = "Nguyen Van CEO"
        };

        var clientMember = new CompanyUser
        {
            CompanyId = companyId,
            UserId = clientUserId,
            IsPrimaryContact = true,
            RoleInCompany = "CEO",
            Status = "ACTIVE",
            Company = company,
            User = clientUser
        };

        var jobId = Guid.NewGuid();
        var job = new Job
        {
            JobId = jobId,
            CompanyId = companyId,
            Company = company,
            CreatedBy = clientUserId,
            Title = "Senior Fullstack Engineer",
            Status = JobStatuses.PendingReview,
            ConcurrencyToken = Guid.NewGuid(),
            ProposedFeeMultiplier = 1.8m,
            ProposedWarrantyDays = 60,
            ProposedPaymentDueDays = 15,
            ProposedPricePerCv = 500_000m,
            SourcingTarget = 10,
            ReviewDays = 7,
            Quantity = 2
        };

        return (job, company, clientUser, clientMember);
    }

    [Fact]
    public async Task CreateProposal_Headhunt_ShouldCreateAgreementV1_AndChangeJobStatusToPendingAgreement()
    {
        // Arrange
        var (job, company, clientUser, clientMember) = CreateTestJob("HEADHUNT_COD");
        var internalHrId = Guid.NewGuid();

        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _jobs.Setup(x => x.GetActiveServiceTypeCodeAsync(job.ServiceTypeId, It.IsAny<CancellationToken>())).ReturnsAsync("HEADHUNT_COD");
        _agreements.Setup(x => x.GetHistoryByJobIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(new List<ServiceAgreement>());

        ServiceAgreement? addedAgreement = null;
        _agreements.Setup(x => x.AddAsync(It.IsAny<ServiceAgreement>(), It.IsAny<CancellationToken>()))
            .Callback<ServiceAgreement, CancellationToken>((sa, _) => addedAgreement = sa)
            .Returns(Task.CompletedTask);

        var handler = new CreateServiceAgreementProposalCommandHandler(
            _jobs.Object, _agreements.Object, _pdfRenderer.Object, _storage.Object, _notifications.Object, _audit.Object, _uow.Object);

        var command = new CreateServiceAgreementProposalCommand
        {
            JobId = job.JobId,
            UserId = internalHrId,
            ConcurrencyToken = job.ConcurrencyToken,
            FeeMultiplier = 2.0m,
            WarrantyDays = 90,
            PaymentDueDays = 20,
            AgreementNote = "Thỏa thuận VIP"
        };

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.Should().NotBeNull();
        result.Version.Should().Be(1);
        result.Status.Should().Be(ServiceAgreementStatuses.SentToClient);
        result.FeeMultiplier.Should().Be(2.0m);
        result.WarrantyDays.Should().Be(90);
        result.PaymentDueDays.Should().Be(20);
        result.VerificationCode.Should().StartWith("HRC-");

        job.Status.Should().Be(JobStatuses.PendingAgreement);
        job.CurrentServiceAgreementId.Should().Be(result.ServiceAgreementId);
        job.JobStatusHistories.Should().ContainSingle(h => h.NewStatus == JobStatuses.PendingAgreement && h.ReasonCode == JobReasonCodes.AgreementProposed);
        _agreements.Verify(x => x.AddAsync(It.IsAny<ServiceAgreement>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task RespondToProposal_RequestChanges_ShouldUpdateStatusToChangeRequested()
    {
        // Arrange
        var (job, company, clientUser, clientMember) = CreateTestJob("HEADHUNT_COD");
        var agreementId = Guid.NewGuid();
        var agreement = new ServiceAgreement
        {
            ServiceAgreementId = agreementId,
            JobId = job.JobId,
            CompanyId = company.CompanyId,
            Version = 1,
            Status = ServiceAgreementStatuses.SentToClient,
            IsCurrent = true,
            ConcurrencyToken = Guid.NewGuid(),
            CompanyNameSnapshot = company.CompanyName,
            CreatedByUserId = Guid.NewGuid()
        };

        _agreements.Setup(x => x.GetByIdForUpdateAsync(agreementId, It.IsAny<CancellationToken>())).ReturnsAsync(agreement);
        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _companyUsers.Setup(x => x.GetByUserIdAsync(clientUser.UserId, It.IsAny<CancellationToken>())).ReturnsAsync(clientMember);

        var handler = new RespondToServiceAgreementCommandHandler(
            _agreements.Object, _jobs.Object, _companyUsers.Object, _notifications.Object, _audit.Object, _uow.Object);

        var command = new RespondToServiceAgreementCommand
        {
            JobId = job.JobId,
            AgreementId = agreementId,
            UserId = clientUser.UserId,
            ConcurrencyToken = agreement.ConcurrencyToken,
            Action = ServiceAgreementResponseActions.RequestChanges,
            ChangeRequestReason = "Đề nghị giảm hệ số phí từ 2.0 xuống 1.5 tháng"
        };

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.Status.Should().Be(ServiceAgreementStatuses.ChangeRequested);
        result.ChangeRequestReason.Should().Be("Đề nghị giảm hệ số phí từ 2.0 xuống 1.5 tháng");
        job.JobStatusHistories.Should().Contain(h => h.ReasonCode == JobReasonCodes.AgreementChangesRequested);
    }

    [Fact]
    public async Task RespondToProposal_Accept_ShouldUpdateStatusToAccepted()
    {
        // Arrange
        var (job, company, clientUser, clientMember) = CreateTestJob("HEADHUNT_COD");
        var agreementId = Guid.NewGuid();
        var agreement = new ServiceAgreement
        {
            ServiceAgreementId = agreementId,
            JobId = job.JobId,
            CompanyId = company.CompanyId,
            Version = 1,
            Status = ServiceAgreementStatuses.SentToClient,
            IsCurrent = true,
            ConcurrencyToken = Guid.NewGuid(),
            CompanyNameSnapshot = company.CompanyName,
            CreatedByUserId = Guid.NewGuid()
        };

        _agreements.Setup(x => x.GetByIdForUpdateAsync(agreementId, It.IsAny<CancellationToken>())).ReturnsAsync(agreement);
        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _companyUsers.Setup(x => x.GetByUserIdAsync(clientUser.UserId, It.IsAny<CancellationToken>())).ReturnsAsync(clientMember);

        var handler = new RespondToServiceAgreementCommandHandler(
            _agreements.Object, _jobs.Object, _companyUsers.Object, _notifications.Object, _audit.Object, _uow.Object);

        var command = new RespondToServiceAgreementCommand
        {
            JobId = job.JobId,
            AgreementId = agreementId,
            UserId = clientUser.UserId,
            ConcurrencyToken = agreement.ConcurrencyToken,
            Action = ServiceAgreementResponseActions.Accept
        };

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.Status.Should().Be(ServiceAgreementStatuses.Accepted);
        result.RespondedAt.Should().NotBeNull();
    }

    [Fact]
    public async Task VoidAgreement_WhenSigned_ShouldFailWithConflict()
    {
        // Arrange
        var (job, company, clientUser, clientMember) = CreateTestJob("HEADHUNT_COD");
        var agreementId = Guid.NewGuid();
        var agreement = new ServiceAgreement
        {
            ServiceAgreementId = agreementId,
            JobId = job.JobId,
            CompanyId = company.CompanyId,
            Version = 1,
            Status = ServiceAgreementStatuses.Signed, // already signed
            IsCurrent = true,
            ConcurrencyToken = Guid.NewGuid()
        };

        _agreements.Setup(x => x.GetByIdForUpdateAsync(agreementId, It.IsAny<CancellationToken>())).ReturnsAsync(agreement);

        var handler = new VoidServiceAgreementCommandHandler(
            _agreements.Object, _audit.Object, _uow.Object);

        var command = new VoidServiceAgreementCommand
        {
            JobId = job.JobId,
            AgreementId = agreementId,
            UserId = Guid.NewGuid(),
            VoidReason = "Hủy thỏa thuận"
        };

        // Act
        var act = () => handler.Handle(command, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<ConflictException>().WithMessage("*không thể hủy bỏ*");
    }

    [Fact]
    public async Task PrivateAgreementQueries_ShouldRejectNonMemberClient_AndAllowOwnerOrBackoffice()
    {
        var (job, company, ownerUser, ownerMember) = CreateTestJob("HEADHUNT_COD");
        var outsiderUserId = Guid.NewGuid();
        var outsiderMember = new CompanyUser
        {
            CompanyId = Guid.NewGuid(),
            UserId = outsiderUserId,
            Status = "ACTIVE"
        };
        var agreementId = Guid.NewGuid();
        var agreement = new ServiceAgreement
        {
            ServiceAgreementId = agreementId,
            JobId = job.JobId,
            CompanyId = company.CompanyId,
            Version = 1,
            Status = ServiceAgreementStatuses.SentToClient,
            IsCurrent = true,
            ServiceTypeCode = "HEADHUNT_COD",
            CompanyNameSnapshot = company.CompanyName
        };

        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _agreements.Setup(x => x.GetCurrentByJobIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(agreement);
        _agreements.Setup(x => x.GetHistoryByJobIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(new List<ServiceAgreement> { agreement });
        _agreements.Setup(x => x.GetByIdForUpdateAsync(agreementId, It.IsAny<CancellationToken>())).ReturnsAsync(agreement);
        _companyUsers.Setup(x => x.GetByUserIdAsync(outsiderUserId, It.IsAny<CancellationToken>())).ReturnsAsync(outsiderMember);
        _companyUsers.Setup(x => x.GetByUserIdAsync(ownerUser.UserId, It.IsAny<CancellationToken>())).ReturnsAsync(ownerMember);
        _storage.Setup(x => x.GetPresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync("https://files.example/agreement.pdf");

        var currentHandler = new GetServiceAgreementQueryHandler(_agreements.Object, _jobs.Object, _companyUsers.Object);
        var historyHandler = new GetServiceAgreementHistoryQueryHandler(_agreements.Object, _jobs.Object, _companyUsers.Object);
        var downloadHandler = new GetServiceAgreementDownloadUrlQueryHandler(
            _agreements.Object, _jobs.Object, _companyUsers.Object, _storage.Object, _pdfRenderer.Object, _uow.Object);

        await FluentActions.Awaiting(() => currentHandler.Handle(new GetServiceAgreementQuery(job.JobId, null, outsiderUserId, false), CancellationToken.None))
            .Should().ThrowAsync<ForbiddenException>();
        await FluentActions.Awaiting(() => historyHandler.Handle(new GetServiceAgreementHistoryQuery(job.JobId, outsiderUserId, false), CancellationToken.None))
            .Should().ThrowAsync<ForbiddenException>();
        await FluentActions.Awaiting(() => downloadHandler.Handle(new GetServiceAgreementDownloadUrlQuery(job.JobId, agreementId, null, outsiderUserId, false), CancellationToken.None))
            .Should().ThrowAsync<ForbiddenException>();
        _pdfRenderer.Verify(x => x.RenderAgreementPdf(It.IsAny<ServiceAgreement>(), It.IsAny<Job>(), It.IsAny<Company>(), It.IsAny<bool>()), Times.Never);

        // Owner & backoffice succeed
        (await currentHandler.Handle(new GetServiceAgreementQuery(job.JobId, null, ownerUser.UserId, false), CancellationToken.None)).ServiceAgreementId.Should().Be(agreementId);
        (await historyHandler.Handle(new GetServiceAgreementHistoryQuery(job.JobId, outsiderUserId, true), CancellationToken.None)).Should().HaveCount(1);
        (await downloadHandler.Handle(new GetServiceAgreementDownloadUrlQuery(job.JobId, agreementId, null, ownerUser.UserId, false), CancellationToken.None)).DownloadUrl.Should().NotBeNullOrEmpty();
    }

    [Fact]
    public async Task CreateProposal_CvSourcing_WithDefaultValues_ShouldPersistResolvedTerms()
    {
        // Arrange
        var (job, _, _, _) = CreateTestJob("CV_SOURCING");
        job.ProposedPricePerCv = null;
        job.ProposedPaymentDueDays = null;
        job.SourcingTarget = null;
        job.ReviewDays = null;
        job.DepositPercent = null;

        var internalHrId = Guid.NewGuid();

        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _jobs.Setup(x => x.GetActiveServiceTypeCodeAsync(job.ServiceTypeId, It.IsAny<CancellationToken>())).ReturnsAsync("CV_SOURCING");
        _agreements.Setup(x => x.GetHistoryByJobIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(new List<ServiceAgreement>());

        var adminSettings = new Mock<IAdminBusinessSettings>();
        adminSettings.Setup(x => x.GetDecimalAsync(BusinessSettingKeys.CvSourcingPricePerCv, It.IsAny<CancellationToken>()))
            .ReturnsAsync(600_000m);
        adminSettings.Setup(x => x.GetIntAsync(BusinessSettingKeys.CvSourcingReviewDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(7);
        adminSettings.Setup(x => x.GetIntAsync(BusinessSettingKeys.CvSourcingPaymentDueDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(20);
        adminSettings.Setup(x => x.GetDecimalAsync(BusinessSettingKeys.CvSourcingDepositPercent, It.IsAny<CancellationToken>()))
            .ReturnsAsync(50m);

        ServiceAgreement? addedAgreement = null;
        _agreements.Setup(x => x.AddAsync(It.IsAny<ServiceAgreement>(), It.IsAny<CancellationToken>()))
            .Callback<ServiceAgreement, CancellationToken>((sa, _) => addedAgreement = sa)
            .Returns(Task.CompletedTask);

        var createHandler = new CreateServiceAgreementProposalCommandHandler(
            _jobs.Object, _agreements.Object, _pdfRenderer.Object, _storage.Object, _notifications.Object, _audit.Object, _uow.Object, adminSettings.Object);

        // Act - create proposal with all terms null (default values)
        var proposalResult = await createHandler.Handle(new CreateServiceAgreementProposalCommand
        {
            JobId = job.JobId,
            UserId = internalHrId,
            ConcurrencyToken = job.ConcurrencyToken
        }, CancellationToken.None);

        // Assert - proposal has resolved non-null values
        proposalResult.PricePerQualifiedCv.Should().Be(600_000m);
        proposalResult.SourcingTarget.Should().Be(10);
        proposalResult.ReviewDays.Should().Be(7);
        proposalResult.PaymentDueDays.Should().Be(20);
        proposalResult.DepositPercent.Should().Be(50m);

        addedAgreement.Should().NotBeNull();
        addedAgreement!.PricePerQualifiedCv.Should().Be(600_000m);
        addedAgreement.SourcingTarget.Should().Be(10);
        addedAgreement.ReviewDays.Should().Be(7);
        addedAgreement.PaymentDueDays.Should().Be(20);
    }

    [Fact]
    public async Task CreateProposal_HeadhuntCod_WithDefaultValues_ShouldPersistResolvedTerms()
    {
        // Arrange
        var (job, company, clientUser, clientMember) = CreateTestJob("HEADHUNT_COD");
        job.ProposedFeeMultiplier = null;
        job.ProposedWarrantyDays = null;
        job.ProposedPaymentDueDays = null;

        var internalHrId = Guid.NewGuid();

        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _jobs.Setup(x => x.GetActiveServiceTypeCodeAsync(job.ServiceTypeId, It.IsAny<CancellationToken>())).ReturnsAsync("HEADHUNT_COD");
        _agreements.Setup(x => x.GetHistoryByJobIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(new List<ServiceAgreement>());

        var adminSettings = new Mock<IAdminBusinessSettings>();
        adminSettings.Setup(x => x.GetDecimalAsync(BusinessSettingKeys.HeadhuntFeeMultiplier, It.IsAny<CancellationToken>()))
            .ReturnsAsync(1.5m);
        adminSettings.Setup(x => x.GetIntAsync(BusinessSettingKeys.HeadhuntWarrantyDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(30);
        adminSettings.Setup(x => x.GetIntAsync(BusinessSettingKeys.HeadhuntPaymentDueDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(20);

        ServiceAgreement? addedAgreement = null;
        _agreements.Setup(x => x.AddAsync(It.IsAny<ServiceAgreement>(), It.IsAny<CancellationToken>()))
            .Callback<ServiceAgreement, CancellationToken>((sa, _) => addedAgreement = sa)
            .Returns(Task.CompletedTask);

        var createHandler = new CreateServiceAgreementProposalCommandHandler(
            _jobs.Object, _agreements.Object, _pdfRenderer.Object, _storage.Object, _notifications.Object, _audit.Object, _uow.Object, adminSettings.Object);

        // Act - create proposal with all terms null
        var proposalResult = await createHandler.Handle(new CreateServiceAgreementProposalCommand
        {
            JobId = job.JobId,
            UserId = internalHrId,
            ConcurrencyToken = job.ConcurrencyToken
        }, CancellationToken.None);

        // Assert - proposal has resolved non-null values
        proposalResult.FeeMultiplier.Should().Be(1.5m);
        proposalResult.WarrantyDays.Should().Be(30);
        proposalResult.PaymentDueDays.Should().Be(20);

        addedAgreement.Should().NotBeNull();
        addedAgreement!.FeeMultiplier.Should().Be(1.5m);
        addedAgreement.WarrantyDays.Should().Be(30);
        addedAgreement.PaymentDueDays.Should().Be(20);
    }

    [Fact]
    public async Task UploadSigned_FirstTimeAndReuploadBeforeHrConfirm_ShouldUploadAndUpdateSha256Hash()
    {
        var (job, company, clientUser, clientMember) = CreateTestJob("HEADHUNT_COD");
        var agreement = new ServiceAgreement
        {
            ServiceAgreementId = Guid.NewGuid(),
            JobId = job.JobId,
            CompanyId = company.CompanyId,
            CompanyNameSnapshot = company.CompanyName,
            Version = 1,
            IsCurrent = true,
            Status = ServiceAgreementStatuses.SentToClient,
            CreatedByUserId = Guid.NewGuid(),
            ConcurrencyToken = Guid.NewGuid(),
        };

        _agreements.Setup(x => x.GetByIdForUpdateAsync(agreement.ServiceAgreementId, It.IsAny<CancellationToken>())).ReturnsAsync(agreement);
        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _companyUsers.Setup(x => x.GetByUserIdAsync(clientUser.UserId, It.IsAny<CancellationToken>())).ReturnsAsync(clientMember);
        _users.Setup(x => x.GetByIdAsync(clientUser.UserId, It.IsAny<CancellationToken>())).ReturnsAsync(clientUser);

        var uploadedBytes = new List<byte[]>();
        _storage.Setup(x => x.UploadAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .Callback<Stream, string, string, CancellationToken>((s, _, _, _) =>
            {
                using var copy = new MemoryStream();
                s.CopyTo(copy);
                uploadedBytes.Add(copy.ToArray());
            })
            .ReturnsAsync("agreements/signed.pdf");

        var handler = new UploadSignedServiceAgreementCommandHandler(
            _agreements.Object, _jobs.Object, _companyUsers.Object, _users.Object,
            _storage.Object, _notifications.Object, _audit.Object, _uow.Object);

        var firstBytes = new byte[] { 10, 20, 30, 40 };
        var expectedFirstHash = Convert.ToHexString(SHA256.HashData(firstBytes)).ToLowerInvariant();
        await using (var firstStream = new MemoryStream(firstBytes))
        {
            var firstResult = await handler.Handle(new UploadSignedServiceAgreementCommand
            {
                JobId = job.JobId,
                AgreementId = agreement.ServiceAgreementId,
                UserId = clientUser.UserId,
                FileStream = firstStream,
                FileName = "signed-v1.pdf",
                ContentType = "application/pdf",
                FileLength = firstBytes.Length,
            }, CancellationToken.None);

            firstResult.DocumentSha256Hash.Should().Be(expectedFirstHash);
            agreement.DocumentSha256Hash.Should().Be(expectedFirstHash);
        }

        // Re-upload before HR confirms (agreement status is still SENT_TO_CLIENT, not SIGNED)
        var secondBytes = new byte[] { 50, 60, 70, 80, 90 };
        var expectedSecondHash = Convert.ToHexString(SHA256.HashData(secondBytes)).ToLowerInvariant();
        await using (var secondStream = new MemoryStream(secondBytes))
        {
            var secondResult = await handler.Handle(new UploadSignedServiceAgreementCommand
            {
                JobId = job.JobId,
                AgreementId = agreement.ServiceAgreementId,
                UserId = clientUser.UserId,
                FileStream = secondStream,
                FileName = "signed-v2.pdf",
                ContentType = "application/pdf",
                FileLength = secondBytes.Length,
            }, CancellationToken.None);

            secondResult.DocumentSha256Hash.Should().Be(expectedSecondHash);
            secondResult.DocumentSha256Hash.Should().NotBe(expectedFirstHash);
            agreement.DocumentSha256Hash.Should().Be(expectedSecondHash);
        }

        uploadedBytes.Should().HaveCount(2);
        uploadedBytes[0].Should().Equal(firstBytes);
        uploadedBytes[1].Should().Equal(secondBytes);
    }

    [Theory]
    [InlineData(ServiceAgreementStatuses.Signed, "AGREEMENT_ALREADY_SIGNED")]
    [InlineData(ServiceAgreementStatuses.ChangeRequested, "AGREEMENT_CHANGE_REQUESTED")]
    public async Task UploadSigned_WhenSignedOrChangeRequested_ShouldThrowConflict(string status, string expectedErrorCode)
    {
        var (job, company, clientUser, _) = CreateTestJob("HEADHUNT_COD");
        var agreement = new ServiceAgreement
        {
            ServiceAgreementId = Guid.NewGuid(),
            JobId = job.JobId,
            CompanyId = company.CompanyId,
            Version = 1,
            IsCurrent = true,
            Status = status,
            DocumentSha256Hash = "existing-hash",
        };

        _agreements.Setup(x => x.GetByIdForUpdateAsync(agreement.ServiceAgreementId, It.IsAny<CancellationToken>())).ReturnsAsync(agreement);
        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);

        var handler = new UploadSignedServiceAgreementCommandHandler(
            _agreements.Object, _jobs.Object, _companyUsers.Object, _users.Object,
            _storage.Object, _notifications.Object, _audit.Object, _uow.Object);

        await using var stream = new MemoryStream(new byte[] { 1, 2, 3, 4 });
        var act = () => handler.Handle(new UploadSignedServiceAgreementCommand
        {
            JobId = job.JobId,
            AgreementId = agreement.ServiceAgreementId,
            UserId = clientUser.UserId,
            FileStream = stream,
            FileName = "signed.pdf",
            ContentType = "application/pdf",
            FileLength = 4,
        }, CancellationToken.None);

        var ex = await act.Should().ThrowAsync<ConflictException>();
        ex.Which.ErrorCode.Should().Be(expectedErrorCode);
        agreement.DocumentSha256Hash.Should().Be("existing-hash");
        _storage.Verify(x => x.UploadAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task VoidAgreement_WhenUnsigned_ShouldClearJobCurrentAgreementNotifyClientAndHideVoidFromJobDto()
    {
        var (job, company, clientUser, _) = CreateTestJob("HEADHUNT_COD");
        job.CurrencyCode = "VND";
        var initialJobToken = job.ConcurrencyToken;
        var agreement = new ServiceAgreement
        {
            ServiceAgreementId = Guid.NewGuid(),
            JobId = job.JobId,
            CompanyId = company.CompanyId,
            Version = 1,
            Status = ServiceAgreementStatuses.SentToClient,
            IsCurrent = true,
            ConcurrencyToken = Guid.NewGuid(),
            Job = job,
        };
        job.CurrentServiceAgreementId = agreement.ServiceAgreementId;
        job.CurrentServiceAgreement = agreement;
        job.ServiceAgreements = new List<ServiceAgreement> { agreement };

        _agreements.Setup(x => x.GetByIdForUpdateAsync(agreement.ServiceAgreementId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(agreement);
        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(job);

        var reviewerId = Guid.NewGuid();
        var handler = new VoidServiceAgreementCommandHandler(
            _agreements.Object, _audit.Object, _uow.Object, _jobs.Object, _notifications.Object);

        var dto = await handler.Handle(new VoidServiceAgreementCommand
        {
            JobId = job.JobId,
            AgreementId = agreement.ServiceAgreementId,
            UserId = reviewerId,
            VoidReason = "Điều chỉnh lại gói dịch vụ",
        }, CancellationToken.None);

        dto.Status.Should().Be(ServiceAgreementStatuses.Void);
        agreement.Status.Should().Be(ServiceAgreementStatuses.Void);
        agreement.IsCurrent.Should().BeFalse();
        agreement.VoidReason.Should().Be("Điều chỉnh lại gói dịch vụ");
        agreement.VoidedByUserId.Should().Be(reviewerId);
        job.CurrentServiceAgreementId.Should().BeNull();
        job.CurrentServiceAgreement.Should().BeNull();
        job.ConcurrencyToken.Should().NotBe(initialJobToken);

        JobDto.From(job).AgreementStatus.Should().BeNull();
        JobListItemDto.From(job).AgreementStatus.Should().BeNull();

        _notifications.Verify(x => x.AddAsync(It.Is<Notification>(n =>
            n.NotificationType == "JOB" &&
            n.UserId == clientUser.UserId &&
            n.RelatedEntityType == "JOB" &&
            n.RelatedEntityId == job.JobId &&
            n.Message.Contains("Điều chỉnh lại gói dịch vụ") &&
            n.Metadata != null &&
            System.Text.Json.JsonDocument.Parse(n.Metadata, default).RootElement.GetProperty("actionRoute").GetString() == $"/client/jobs?highlight={job.JobId}&openDetail=true"),
            It.IsAny<CancellationToken>()), Times.Once);
        _uow.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task CreateProposal_CvSourcing_WithExplicitDepositPercent_ShouldUpdateJobAndCalculateDepositWithNewPercent()
    {
        var (job, company, clientUser, clientMember) = CreateTestJob(ServiceTypeCodes.CvSourcing);
        job.DepositPercent = 50m;
        job.ServiceType = new ServiceType { ServiceTypeId = job.ServiceTypeId, Code = ServiceTypeCodes.CvSourcing };

        var internalHrId = Guid.NewGuid();
        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _jobs.Setup(x => x.GetActiveServiceTypeCodeAsync(job.ServiceTypeId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(ServiceTypeCodes.CvSourcing);
        _agreements.Setup(x => x.GetHistoryByJobIdAsync(job.JobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<ServiceAgreement>());

        var adminSettings = new Mock<IAdminBusinessSettings>();
        adminSettings.Setup(x => x.GetDecimalAsync(BusinessSettingKeys.CvSourcingPricePerCv, It.IsAny<CancellationToken>()))
            .ReturnsAsync(600_000m);
        adminSettings.Setup(x => x.GetIntAsync(BusinessSettingKeys.CvSourcingReviewDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(7);
        adminSettings.Setup(x => x.GetIntAsync(BusinessSettingKeys.CvSourcingPaymentDueDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(20);
        adminSettings.Setup(x => x.GetDecimalAsync(BusinessSettingKeys.CvSourcingDepositPercent, It.IsAny<CancellationToken>()))
            .ReturnsAsync(50m);

        ServiceAgreement? addedAgreement = null;
        _agreements.Setup(x => x.AddAsync(It.IsAny<ServiceAgreement>(), It.IsAny<CancellationToken>()))
            .Callback<ServiceAgreement, CancellationToken>((sa, _) => addedAgreement = sa)
            .Returns(Task.CompletedTask);

        var createHandler = new CreateServiceAgreementProposalCommandHandler(
            _jobs.Object, _agreements.Object, _pdfRenderer.Object, _storage.Object,
            _notifications.Object, _audit.Object, _uow.Object, adminSettings.Object);

        var proposalResult = await createHandler.Handle(new CreateServiceAgreementProposalCommand
        {
            JobId = job.JobId,
            UserId = internalHrId,
            ConcurrencyToken = job.ConcurrencyToken,
            SourcingTarget = 10,
            PricePerQualifiedCv = 600_000m,
            ReviewDays = 7,
            PaymentDueDays = 20,
            DepositPercent = 35m
        }, CancellationToken.None);

        job.DepositPercent.Should().Be(35m);
        proposalResult.DepositPercent.Should().Be(35m);
        addedAgreement.Should().NotBeNull();

        job.SourcingTarget = addedAgreement!.SourcingTarget;
        job.SourcingPricePerCv = addedAgreement.PricePerQualifiedCv;
        job.AgreedAt = DateTime.UtcNow;

        var financeRepo = new Mock<IFinanceRepository>();
        financeRepo.Setup(x => x.GetJobServiceFeesForUpdateAsync(job.JobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<ServiceFee>());
        ServiceFee? createdDeposit = null;
        financeRepo.Setup(x => x.AddServiceFeeAsync(It.IsAny<ServiceFee>(), It.IsAny<CancellationToken>()))
            .Callback<ServiceFee, CancellationToken>((fee, _) => createdDeposit = fee)
            .Returns(Task.CompletedTask);

        var sourcingFinance = new SourcingFinanceService(
            financeRepo.Object,
            Mock.Of<ISourcingDeliveryRepository>(),
            _audit.Object,
            adminSettings.Object,
            Mock.Of<Microsoft.Extensions.Logging.ILogger<SourcingFinanceService>>());

        await sourcingFinance.EnsureDepositAsync(job, clientUser.UserId, CancellationToken.None, ServiceTypeCodes.CvSourcing);

        createdDeposit.Should().NotBeNull();
        createdDeposit!.Kind.Should().Be(ServiceFeeKinds.Deposit);
        createdDeposit.Amount.Should().Be(2_100_000m); // 10 * 600,000 * 35%
        createdDeposit.FeeMultiplier.Should().Be(0.35m);
    }

    [Fact]
    public async Task CreateProposal_CvSourcing_WithOutOfRangeDepositPercent_ShouldThrowBadRequest()
    {
        var (job, _, _, _) = CreateTestJob(ServiceTypeCodes.CvSourcing);
        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _jobs.Setup(x => x.GetActiveServiceTypeCodeAsync(job.ServiceTypeId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(ServiceTypeCodes.CvSourcing);

        var depositBounds = BusinessSettingKeys.Get(BusinessSettingKeys.CvSourcingDepositPercent);
        var invalidPercent = depositBounds.Max + 10m;

        var adminSettings = new Mock<IAdminBusinessSettings>();
        adminSettings.Setup(x => x.GetDecimalAsync(BusinessSettingKeys.CvSourcingPricePerCv, It.IsAny<CancellationToken>()))
            .ReturnsAsync(600_000m);
        adminSettings.Setup(x => x.GetIntAsync(BusinessSettingKeys.CvSourcingReviewDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(7);
        adminSettings.Setup(x => x.GetIntAsync(BusinessSettingKeys.CvSourcingPaymentDueDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(20);

        var createHandler = new CreateServiceAgreementProposalCommandHandler(
            _jobs.Object, _agreements.Object, _pdfRenderer.Object, _storage.Object,
            _notifications.Object, _audit.Object, _uow.Object, adminSettings.Object);

        var act = () => createHandler.Handle(new CreateServiceAgreementProposalCommand
        {
            JobId = job.JobId,
            UserId = Guid.NewGuid(),
            ConcurrencyToken = job.ConcurrencyToken,
            SourcingTarget = 10,
            PricePerQualifiedCv = 600_000m,
            ReviewDays = 7,
            PaymentDueDays = 20,
            DepositPercent = invalidPercent
        }, CancellationToken.None);

        var ex = await act.Should().ThrowAsync<BadRequestException>();
        ex.Which.ErrorCode.Should().Be("TERM_OUT_OF_RANGE");
    }

    [Fact]
    public async Task CreateProposal_CvSourcing_MissingAdminSettingsAndNoDepositPercent_ShouldThrowConflict()
    {
        var (job, _, _, _) = CreateTestJob(ServiceTypeCodes.CvSourcing);
        job.DepositPercent = null;
        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _jobs.Setup(x => x.GetActiveServiceTypeCodeAsync(job.ServiceTypeId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(ServiceTypeCodes.CvSourcing);

        var createHandler = new CreateServiceAgreementProposalCommandHandler(
            _jobs.Object, _agreements.Object, _pdfRenderer.Object, _storage.Object,
            _notifications.Object, _audit.Object, _uow.Object, adminSettings: null);

        var act = () => createHandler.Handle(new CreateServiceAgreementProposalCommand
        {
            JobId = job.JobId,
            UserId = Guid.NewGuid(),
            ConcurrencyToken = job.ConcurrencyToken,
            SourcingTarget = 10,
            PricePerQualifiedCv = 600_000m,
            ReviewDays = 7,
            PaymentDueDays = 20,
            DepositPercent = null
        }, CancellationToken.None);

        var ex = await act.Should().ThrowAsync<ConflictException>();
        ex.Which.ErrorCode.Should().Be("SOURCING_DEPOSIT_TERMS_MISSING");
    }

    [Fact]
    public async Task CreateProposal_ResendV2WhilePendingAgreement_ShouldRecordJobStatusHistoryWithVersion()
    {
        var (job, _, _, _) = CreateTestJob(ServiceTypeCodes.HeadhuntCod);
        job.Status = JobStatuses.PendingAgreement;
        var existingV1 = new ServiceAgreement
        {
            ServiceAgreementId = Guid.NewGuid(),
            JobId = job.JobId,
            CompanyId = job.CompanyId,
            Version = 1,
            IsCurrent = true,
            Status = ServiceAgreementStatuses.ChangeRequested,
            ConcurrencyToken = Guid.NewGuid(),
        };

        var hrUserId = Guid.NewGuid();
        _jobs.Setup(x => x.GetByIdAsync(job.JobId, It.IsAny<CancellationToken>())).ReturnsAsync(job);
        _jobs.Setup(x => x.GetActiveServiceTypeCodeAsync(job.ServiceTypeId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(ServiceTypeCodes.HeadhuntCod);
        _agreements.Setup(x => x.GetHistoryByJobIdAsync(job.JobId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<ServiceAgreement> { existingV1 });

        var adminSettings = new Mock<IAdminBusinessSettings>();
        adminSettings.Setup(x => x.GetDecimalAsync(BusinessSettingKeys.HeadhuntFeeMultiplier, It.IsAny<CancellationToken>()))
            .ReturnsAsync(1.5m);
        adminSettings.Setup(x => x.GetIntAsync(BusinessSettingKeys.HeadhuntWarrantyDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(30);
        adminSettings.Setup(x => x.GetIntAsync(BusinessSettingKeys.HeadhuntPaymentDueDays, It.IsAny<CancellationToken>()))
            .ReturnsAsync(20);

        var handler = new CreateServiceAgreementProposalCommandHandler(
            _jobs.Object, _agreements.Object, _pdfRenderer.Object, _storage.Object,
            _notifications.Object, _audit.Object, _uow.Object, adminSettings.Object);

        var result = await handler.Handle(new CreateServiceAgreementProposalCommand
        {
            JobId = job.JobId,
            UserId = hrUserId,
            ConcurrencyToken = job.ConcurrencyToken,
            FeeMultiplier = 1.8m,
            WarrantyDays = 45,
            PaymentDueDays = 25,
        }, CancellationToken.None);

        result.Version.Should().Be(2);
        existingV1.IsCurrent.Should().BeFalse();
        job.Status.Should().Be(JobStatuses.PendingAgreement);
        job.JobStatusHistories.Should().ContainSingle(h =>
            h.OldStatus == JobStatuses.PendingAgreement &&
            h.NewStatus == JobStatuses.PendingAgreement &&
            h.ChangedBy == hrUserId &&
            h.ReasonCode == JobReasonCodes.AgreementProposed &&
            h.ReasonText != null &&
            h.ReasonText.Contains("v2"));
    }
}
