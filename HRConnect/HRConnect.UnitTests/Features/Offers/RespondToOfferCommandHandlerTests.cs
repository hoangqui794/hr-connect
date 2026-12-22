using System;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using HRConnect.Application.Common;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Features.Offers.Commands.RespondToOffer;
using HRConnect.Application.Features.Offers.Common;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using Microsoft.Extensions.Logging;
using Moq;
using Xunit;

namespace HRConnect.UnitTests.Features.Offers;

public class RespondToOfferCommandHandlerTests
{
    private readonly Mock<IOfferRepository> _offerRepositoryMock = new();
    private readonly Mock<IApplicationRepository> _applicationRepositoryMock = new();
    private readonly Mock<IUnitOfWork> _unitOfWorkMock = new();
    private readonly Mock<ILogger<RespondToOfferCommandHandler>> _loggerMock = new();
    private readonly Mock<IAuditLogService> _auditLogServiceMock = new();
    private readonly Mock<IPlacementRepository> _placementRepositoryMock = new();

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    private RespondToOfferCommandHandler CreateHandler(TimeProvider? timeProvider = null) =>
        new(
            _offerRepositoryMock.Object,
            _applicationRepositoryMock.Object,
            _unitOfWorkMock.Object,
            _loggerMock.Object,
            _auditLogServiceMock.Object,
            timeProvider: timeProvider);

    private RespondToOfferCommandHandler CreatePolicyHandler() =>
        new(
            _offerRepositoryMock.Object,
            _applicationRepositoryMock.Object,
            _unitOfWorkMock.Object,
            _loggerMock.Object,
            _auditLogServiceMock.Object,
            placementRepository: _placementRepositoryMock.Object);

    [Fact]
    public async Task Handle_WhenResponseIsEmpty_ShouldThrowBadRequestException()
    {
        var command = new RespondToOfferCommand(
            OfferId: Guid.NewGuid(),
            Response: "",
            DeclineReason: null,
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid());

        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*Phản hồi không được để trống*");
    }

    [Fact]
    public async Task Handle_WhenResponseIsInvalid_ShouldThrowBadRequestException()
    {
        var command = new RespondToOfferCommand(
            OfferId: Guid.NewGuid(),
            Response: "MAYBE",
            DeclineReason: null,
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid());

        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*Phải là ACCEPTED hoặc DECLINED*");
    }

    [Fact]
    public async Task Handle_WhenDeclinedWithoutReason_ShouldThrowBadRequestException()
    {
        var command = new RespondToOfferCommand(
            OfferId: Guid.NewGuid(),
            Response: "DECLINED",
            DeclineReason: "   ",
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid());

        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*Vui lòng cung cấp lý do từ chối offer*");
    }

    [Fact]
    public async Task Handle_WhenOfferNotFound_ShouldThrowNotFoundException()
    {
        var offerId = Guid.NewGuid();
        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(offerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Offer?)null);

        var command = new RespondToOfferCommand(
            OfferId: offerId,
            Response: "ACCEPTED",
            DeclineReason: null,
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid());

        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<NotFoundException>()
            .WithMessage("*Không tìm thấy lời mời nhận việc*");
    }

    [Fact]
    public async Task Handle_WhenUserIsNotCandidateOwner_ShouldThrowForbiddenException()
    {
        var offerId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var currentUserId = Guid.NewGuid(); // Different user

        var offer = new Offer
        {
            OfferId = offerId,
            Status = "SENT",
            Application = new HRConnect.Domain.Entities.Application
            {
                Candidate = new Candidate { UserId = candidateUserId }
            }
        };

        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(offerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(offer);

        var command = new RespondToOfferCommand(
            OfferId: offerId,
            Response: "ACCEPTED",
            DeclineReason: null,
            ConcurrencyToken: null,
            CurrentUserId: currentUserId);

        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<ForbiddenException>()
            .WithMessage("*Chỉ ứng viên sở hữu lời mời nhận việc này mới có quyền phản hồi*");
    }

    [Fact]
    public async Task Handle_WhenConcurrencyTokenMismatch_ShouldThrowConflictException()
    {
        var offerId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();

        var offer = new Offer
        {
            OfferId = offerId,
            Status = "SENT",
            ConcurrencyToken = Guid.NewGuid(),
            Application = new HRConnect.Domain.Entities.Application
            {
                Candidate = new Candidate { UserId = candidateUserId }
            }
        };

        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(offerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(offer);

        var command = new RespondToOfferCommand(
            OfferId: offerId,
            Response: "ACCEPTED",
            DeclineReason: null,
            ConcurrencyToken: Guid.NewGuid(), // Mismatched
            CurrentUserId: candidateUserId);

        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<ConflictException>()
            .WithMessage("*Dữ liệu offer đã bị thay đổi bởi người khác*");
    }

    [Fact]
    public async Task Handle_WhenOfferStatusIsNotSent_ShouldThrowBadRequestException()
    {
        var offerId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();

        var offer = new Offer
        {
            OfferId = offerId,
            Status = "DRAFT", // Not SENT
            Application = new HRConnect.Domain.Entities.Application
            {
                Candidate = new Candidate { UserId = candidateUserId }
            }
        };

        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(offerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(offer);

        var command = new RespondToOfferCommand(
            OfferId: offerId,
            Response: "ACCEPTED",
            DeclineReason: null,
            ConcurrencyToken: offer.ConcurrencyToken,
            CurrentUserId: candidateUserId);

        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*Chỉ có thể phản hồi khi offer đang ở trạng thái SENT*");
    }

    [Fact]
    public async Task Handle_WhenOfferIsExpired_ShouldThrowBadRequestException()
    {
        var offerId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var yesterday = VietnamTime.Today().AddDays(-1);

        var offer = new Offer
        {
            OfferId = offerId,
            Status = "SENT",
            ExpiryDate = yesterday,
            Application = new HRConnect.Domain.Entities.Application
            {
                Candidate = new Candidate { UserId = candidateUserId }
            }
        };

        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(offerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(offer);

        var command = new RespondToOfferCommand(
            OfferId: offerId,
            Response: "ACCEPTED",
            DeclineReason: null,
            ConcurrencyToken: offer.ConcurrencyToken,
            CurrentUserId: candidateUserId);

        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*Lời mời nhận việc đã hết hạn phản hồi*");
    }

    [Fact]
    public async Task Handle_WhenAccepted_ShouldSetStatusToAccepted_AndTransitionApplicationStatus()
    {
        var offerId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var startDate = VietnamTime.Today().AddDays(14);

        var app = new HRConnect.Domain.Entities.Application
        {
            ApplicationId = Guid.NewGuid(),
            Status = "OFFER_PENDING",
            Candidate = new Candidate { UserId = candidateUserId }
        };

        var offer = new Offer
        {
            OfferId = offerId,
            ApplicationId = app.ApplicationId,
            OfferVersion = 1,
            Status = "SENT",
            StartDate = startDate,
            ConcurrencyToken = Guid.NewGuid(),
            Application = app
        };

        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(offerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(offer);

        _unitOfWorkMock
            .Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(1);

        var command = new RespondToOfferCommand(
            OfferId: offerId,
            Response: "ACCEPTED",
            DeclineReason: null,
            ConcurrencyToken: offer.ConcurrencyToken,
            CurrentUserId: candidateUserId);

        var result = await CreateHandler().Handle(command, CancellationToken.None);

        result.Should().NotBeNull();
        result.Status.Should().Be("ACCEPTED");
        result.ApplicationStatus.Should().Be("OFFER_ACCEPTED");
        result.PlannedStartDate.Should().Be(startDate);

        offer.Status.Should().Be("ACCEPTED");
        offer.RespondedAt.Should().NotBeNull();
        app.Status.Should().Be("OFFER_ACCEPTED");
        app.PlannedStartDate.Should().Be(startDate);
        app.ApplicationStatusHistories.Should().ContainSingle(h => h.NewStatus == "OFFER_ACCEPTED");

        _offerRepositoryMock.Verify(r => r.Update(offer), Times.Once);
        _applicationRepositoryMock.Verify(r => r.Update(app), Times.Once);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_WhenDeclinedWithCandidateLock_UsesTrackedOfferInsteadOfNoTrackingRead()
    {
        // Production wiring has a candidate lock: the first read is no-tracking (GetByIdWithDetailsAsync).
        // Declining must work on a tracked offer, otherwise the new status-history row is saved as an UPDATE (HTTP 409).
        var offerId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        Offer Build() => new()
        {
            OfferId = offerId,
            ApplicationId = Guid.NewGuid(),
            OfferVersion = 1,
            Status = "SENT",
            ConcurrencyToken = Guid.Parse("11111111-1111-1111-1111-111111111111"),
            Application = new HRConnect.Domain.Entities.Application
            {
                ApplicationId = Guid.NewGuid(),
                Status = "OFFER_PENDING",
                Candidate = new Candidate { UserId = candidateUserId }
            }
        };
        var untracked = Build();
        var tracked = Build();
        _offerRepositoryMock.Setup(r => r.GetByIdWithDetailsAsync(offerId, It.IsAny<CancellationToken>())).ReturnsAsync(untracked);
        _offerRepositoryMock.Setup(r => r.GetByIdWithApplicationAsync(offerId, It.IsAny<CancellationToken>())).ReturnsAsync(tracked);
        _unitOfWorkMock.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
        var handler = new RespondToOfferCommandHandler(
            _offerRepositoryMock.Object,
            _applicationRepositoryMock.Object,
            _unitOfWorkMock.Object,
            _loggerMock.Object,
            _auditLogServiceMock.Object,
            candidateLock: new Mock<ICandidateTransactionLock>().Object);

        var result = await handler.Handle(new RespondToOfferCommand(
            OfferId: offerId,
            Response: "DECLINED",
            DeclineReason: "Đã nhận việc khác",
            ConcurrencyToken: tracked.ConcurrencyToken,
            CurrentUserId: candidateUserId), CancellationToken.None);

        result.ApplicationStatus.Should().Be("OFFER_DECLINED");
        tracked.Status.Should().Be("DECLINED");
        tracked.Application!.ApplicationStatusHistories.Should().ContainSingle(h => h.NewStatus == "OFFER_DECLINED");
        untracked.Status.Should().Be("SENT");
        _offerRepositoryMock.Verify(r => r.Update(tracked), Times.Once);
    }

    [Fact]
    public async Task Handle_WhenDeclined_ShouldSetStatusToDeclined_WithReason_AndTransitionApplicationStatus()
    {
        var offerId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();

        var app = new HRConnect.Domain.Entities.Application
        {
            ApplicationId = Guid.NewGuid(),
            Status = "OFFER_PENDING",
            Candidate = new Candidate { UserId = candidateUserId }
        };

        var offer = new Offer
        {
            OfferId = offerId,
            ApplicationId = app.ApplicationId,
            OfferVersion = 1,
            Status = "SENT",
            ConcurrencyToken = Guid.NewGuid(),
            Application = app
        };

        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(offerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(offer);

        _unitOfWorkMock
            .Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(1);

        var command = new RespondToOfferCommand(
            OfferId: offerId,
            Response: "DECLINED",
            DeclineReason: "Mức lương chưa phù hợp với kỳ vọng",
            ConcurrencyToken: offer.ConcurrencyToken,
            CurrentUserId: candidateUserId);

        var result = await CreateHandler().Handle(command, CancellationToken.None);

        result.Should().NotBeNull();
        result.Status.Should().Be("DECLINED");
        result.DeclineReason.Should().Be("Mức lương chưa phù hợp với kỳ vọng");
        result.ApplicationStatus.Should().Be("OFFER_DECLINED");

        offer.Status.Should().Be("DECLINED");
        offer.DeclineReason.Should().Be("Mức lương chưa phù hợp với kỳ vọng");
        offer.RespondedAt.Should().NotBeNull();
        app.Status.Should().Be("OFFER_DECLINED");
        app.ApplicationStatusHistories.Should().ContainSingle(h => h.NewStatus == "OFFER_DECLINED");

        _offerRepositoryMock.Verify(r => r.Update(offer), Times.Once);
        _applicationRepositoryMock.Verify(r => r.Update(app), Times.Once);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_WhenAnotherFullTimeOfferWasAccepted_WithoutReplaceAction_ShouldConflict()
    {
        var candidateId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var target = CreateOffer(candidateId, candidateUserId, EmploymentTypes.FullTime, OfferStates.Sent);
        var accepted = CreateOffer(candidateId, candidateUserId, EmploymentTypes.FullTime, OfferStates.Accepted);

        SetupTarget(target);
        _offerRepositoryMock
            .Setup(r => r.GetCandidateOffersForAcceptanceAsync(candidateId, target.OfferId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { accepted });

        var command = new RespondToOfferCommand(
            target.OfferId,
            OfferStates.Accepted,
            null,
            target.ConcurrencyToken,
            candidateUserId,
            OfferAcceptanceActions.KeepOtherPendingOffers);

        var act = () => CreatePolicyHandler().Handle(command, CancellationToken.None);

        var exception = await act.Should().ThrowAsync<ConflictException>();
        exception.Which.ErrorCode.Should().Be(OfferAcceptanceErrorCodes.AcceptedFullTimeOfferExists);
        target.Status.Should().Be(OfferStates.Sent);
    }

    [Fact]
    public async Task Handle_WhenCandidateExplicitlyReplacesAcceptedFullTimeOffer_ShouldWithdrawOldFlow()
    {
        var candidateId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var target = CreateOffer(candidateId, candidateUserId, EmploymentTypes.FullTime, OfferStates.Sent);
        var accepted = CreateOffer(candidateId, candidateUserId, EmploymentTypes.FullTime, OfferStates.Accepted);
        var originalRespondedAt = DateTime.UtcNow.AddDays(-2);
        accepted.RespondedAt = originalRespondedAt;

        SetupTarget(target);
        _offerRepositoryMock
            .Setup(r => r.GetCandidateOffersForAcceptanceAsync(candidateId, target.OfferId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { accepted });

        var command = new RespondToOfferCommand(
            target.OfferId,
            OfferStates.Accepted,
            null,
            target.ConcurrencyToken,
            candidateUserId,
            OfferAcceptanceActions.ReplaceAcceptedFullTimeOffer);

        var result = await CreatePolicyHandler().Handle(command, CancellationToken.None);

        result.Status.Should().Be(OfferStates.Accepted);
        target.Application.Status.Should().Be(ApplicationStates.OfferAccepted);
        accepted.Status.Should().Be(OfferStates.Withdrawn);
        accepted.RespondedAt.Should().Be(originalRespondedAt);
        accepted.Application.Status.Should().Be(ApplicationStates.Withdrawn);
        accepted.Application.ApplicationStatusHistories.Should()
            .ContainSingle(history => history.NewStatus == ApplicationStates.Withdrawn);
        _offerRepositoryMock.Verify(repository => repository.Update(accepted), Times.Once);
    }

    [Fact]
    public async Task Handle_WhenCandidateChoosesWithdrawPendingFullTimeOffers_ShouldLeaveNonFullTimeOfferUntouched()
    {
        var candidateId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var target = CreateOffer(candidateId, candidateUserId, EmploymentTypes.FullTime, OfferStates.Sent);
        var pendingFullTime = CreateOffer(candidateId, candidateUserId, EmploymentTypes.FullTime, OfferStates.Sent);
        var pendingPartTime = CreateOffer(candidateId, candidateUserId, "PART_TIME", OfferStates.Sent);

        SetupTarget(target);
        _offerRepositoryMock
            .Setup(r => r.GetCandidateOffersForAcceptanceAsync(candidateId, target.OfferId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { pendingFullTime, pendingPartTime });

        var command = new RespondToOfferCommand(
            target.OfferId,
            OfferStates.Accepted,
            null,
            target.ConcurrencyToken,
            candidateUserId,
            OfferAcceptanceActions.WithdrawOtherPendingFullTimeOffers);

        await CreatePolicyHandler().Handle(command, CancellationToken.None);

        pendingFullTime.Status.Should().Be(OfferStates.Withdrawn);
        pendingFullTime.Application.Status.Should().Be(ApplicationStates.Withdrawn);
        pendingPartTime.Status.Should().Be(OfferStates.Sent);
        pendingPartTime.Application.Status.Should().Be(ApplicationStates.OfferPending);
    }

    [Fact]
    public async Task Handle_WhenCandidateAlreadyHasActiveFullTimePlacement_ShouldBlockAcceptance()
    {
        var candidateId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var target = CreateOffer(candidateId, candidateUserId, EmploymentTypes.FullTime, OfferStates.Sent);
        var activePlacement = new Placement
        {
            PlacementId = Guid.NewGuid(),
            ApplicationId = Guid.NewGuid(),
            Status = PlacementStates.Started,
            Application = new HRConnect.Domain.Entities.Application
            {
                Job = new Job { Title = "Existing role", EmploymentType = EmploymentTypes.FullTime }
            }
        };

        SetupTarget(target);
        _placementRepositoryMock
            .Setup(r => r.GetActiveFullTimeForCandidateAsync(candidateId, target.ApplicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(activePlacement);

        var command = new RespondToOfferCommand(
            target.OfferId,
            OfferStates.Accepted,
            null,
            target.ConcurrencyToken,
            candidateUserId,
            OfferAcceptanceActions.KeepOtherPendingOffers);

        var act = () => CreatePolicyHandler().Handle(command, CancellationToken.None);

        var exception = await act.Should().ThrowAsync<ConflictException>();
        exception.Which.ErrorCode.Should().Be(OfferAcceptanceErrorCodes.ActiveFullTimePlacementExists);
    }

    [Fact]
    public async Task Handle_WhenCandidateConfirmsTransitionFromActivePlacement_AcceptsOfferSuccessfully()
    {
        var candidateId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var target = CreateOffer(candidateId, candidateUserId, EmploymentTypes.FullTime, OfferStates.Sent);
        var activePlacement = new Placement
        {
            PlacementId = Guid.NewGuid(),
            ApplicationId = Guid.NewGuid(),
            Status = PlacementStates.Started,
            Application = new HRConnect.Domain.Entities.Application
            {
                Job = new Job { Title = "Existing role", EmploymentType = EmploymentTypes.FullTime }
            }
        };

        SetupTarget(target);
        _placementRepositoryMock
            .Setup(r => r.GetActiveFullTimeForCandidateAsync(candidateId, target.ApplicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(activePlacement);

        var command = new RespondToOfferCommand(
            target.OfferId,
            OfferStates.Accepted,
            null,
            target.ConcurrencyToken,
            candidateUserId,
            OfferAcceptanceActions.TransitionFromActivePlacement);

        var result = await CreatePolicyHandler().Handle(command, CancellationToken.None);

        result.Status.Should().Be(OfferStates.Accepted);
        target.Status.Should().Be(OfferStates.Accepted);
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task Handle_WhenTransitioningFromActivePlacement_ShouldNeverWithdrawPlacedApplication(
        bool applicationIsPlaced,
        bool hasPlacementNavigation)
    {
        var candidateId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var target = CreateOffer(candidateId, candidateUserId, EmploymentTypes.FullTime, OfferStates.Sent);
        var placedOffer = CreateOffer(candidateId, candidateUserId, EmploymentTypes.FullTime, OfferStates.Accepted);
        placedOffer.Application.Status = applicationIsPlaced
            ? ApplicationStates.Placed
            : ApplicationStates.OfferAccepted;

        var activePlacement = new Placement
        {
            PlacementId = Guid.NewGuid(),
            ApplicationId = placedOffer.ApplicationId,
            OfferId = placedOffer.OfferId,
            ActualStartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)),
            Status = PlacementStates.Started,
            Application = placedOffer.Application,
            Offer = placedOffer
        };
        if (hasPlacementNavigation)
        {
            placedOffer.Application.Placement = activePlacement;
        }

        SetupTarget(target);
        _placementRepositoryMock
            .Setup(r => r.GetActiveFullTimeForCandidateAsync(candidateId, target.ApplicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(activePlacement);
        _offerRepositoryMock
            .Setup(r => r.GetCandidateOffersForAcceptanceAsync(candidateId, target.OfferId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { placedOffer });

        var command = new RespondToOfferCommand(
            target.OfferId,
            OfferStates.Accepted,
            null,
            target.ConcurrencyToken,
            candidateUserId,
            OfferAcceptanceActions.TransitionFromActivePlacement);

        var result = await CreatePolicyHandler().Handle(command, CancellationToken.None);

        result.Status.Should().Be(OfferStates.Accepted);
        target.Application.Status.Should().Be(ApplicationStates.OfferAccepted);
        placedOffer.Status.Should().Be(OfferStates.Accepted);
        placedOffer.Application.Status.Should().Be(
            applicationIsPlaced ? ApplicationStates.Placed : ApplicationStates.OfferAccepted);
        placedOffer.Application.ApplicationStatusHistories.Should().BeEmpty();
        _offerRepositoryMock.Verify(repository => repository.Update(placedOffer), Times.Never);
        _applicationRepositoryMock.Verify(repository => repository.Update(placedOffer.Application), Times.Never);
    }

    private void SetupTarget(Offer target)
    {
        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(target.OfferId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(target);
        _unitOfWorkMock
            .Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(1);
    }

    private static Offer CreateOffer(
        Guid candidateId,
        Guid candidateUserId,
        string employmentType,
        string status)
    {
        var application = new HRConnect.Domain.Entities.Application
        {
            ApplicationId = Guid.NewGuid(),
            CandidateId = candidateId,
            Status = status == OfferStates.Accepted
                ? ApplicationStates.OfferAccepted
                : ApplicationStates.OfferPending,
            Candidate = new Candidate
            {
                CandidateId = candidateId,
                UserId = candidateUserId,
                FullName = "Candidate"
            },
            Job = new Job
            {
                JobId = Guid.NewGuid(),
                Title = "Software Engineer",
                EmploymentType = employmentType,
                Company = new Company { CompanyId = Guid.NewGuid(), CompanyName = "Company" }
            }
        };

        return new Offer
        {
            OfferId = Guid.NewGuid(),
            ApplicationId = application.ApplicationId,
            OfferVersion = 1,
            Status = status,
            ConcurrencyToken = Guid.NewGuid(),
            Application = application
        };
    }

    [Fact]
    public async Task Handle_AtEarlyMorningVietnamTime_WhenExpiryDateIsUtcTodayButYesterdayInVietnam_ShouldRejectAsExpired()
    {
        var earlyMorningVn = new FixedTimeProvider(new DateTimeOffset(2026, 11, 13, 20, 34, 0, TimeSpan.Zero));
        var candidateUserId = Guid.NewGuid();
        var offer = CreateOffer(Guid.NewGuid(), candidateUserId, "FULL_TIME", OfferStates.Sent);
        offer.ExpiryDate = new DateOnly(2026, 11, 13);

        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(offer.OfferId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(offer);

        var command = new RespondToOfferCommand(
            OfferId: offer.OfferId,
            Response: OfferStates.Accepted,
            DeclineReason: null,
            ConcurrencyToken: offer.ConcurrencyToken,
            CurrentUserId: candidateUserId);

        var act = () => CreateHandler(earlyMorningVn).Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*Lời mời nhận việc đã hết hạn phản hồi*");
    }

    [Fact]
    public async Task Handle_WhenCanonicalUserRespondsToMergedCandidateOffer_ShouldSucceed()
    {
        var canonicalCandidateId = Guid.NewGuid();
        var canonicalUserId = Guid.NewGuid();
        var offer = CreateOffer(Guid.NewGuid(), Guid.Empty, "FULL_TIME", OfferStates.Sent);
        offer.Application!.Candidate = new Candidate
        {
            CandidateId = offer.Application.CandidateId,
            UserId = null,
            Status = "ARCHIVED",
            MergedIntoCandidateId = canonicalCandidateId,
            MergedIntoCandidate = new Candidate { CandidateId = canonicalCandidateId, UserId = canonicalUserId, Status = "ACTIVE" },
            FullName = "Nguyễn Văn A"
        };

        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(offer.OfferId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(offer);
        _offerRepositoryMock
            .Setup(r => r.GetCandidateOffersForAcceptanceAsync(canonicalCandidateId, offer.OfferId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<Offer>());

        var command = new RespondToOfferCommand(
            OfferId: offer.OfferId,
            Response: OfferStates.Accepted,
            DeclineReason: null,
            ConcurrencyToken: offer.ConcurrencyToken,
            CurrentUserId: canonicalUserId);

        var result = await CreateHandler().Handle(command, CancellationToken.None);

        result.Status.Should().Be(OfferStates.Accepted);
        _offerRepositoryMock.Verify(
            r => r.GetCandidateOffersForAcceptanceAsync(canonicalCandidateId, offer.OfferId, It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task Handle_WhenUnrelatedUserRespondsToMergedCandidateOffer_ShouldThrowForbiddenException()
    {
        var canonicalCandidateId = Guid.NewGuid();
        var offer = CreateOffer(Guid.NewGuid(), Guid.Empty, "FULL_TIME", OfferStates.Sent);
        offer.Application!.Candidate = new Candidate
        {
            CandidateId = offer.Application.CandidateId,
            UserId = null,
            Status = "ARCHIVED",
            MergedIntoCandidateId = canonicalCandidateId,
            MergedIntoCandidate = new Candidate { CandidateId = canonicalCandidateId, UserId = Guid.NewGuid(), Status = "ACTIVE" },
            FullName = "Nguyễn Văn A"
        };

        _offerRepositoryMock
            .Setup(r => r.GetByIdWithApplicationAsync(offer.OfferId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(offer);

        var command = new RespondToOfferCommand(
            OfferId: offer.OfferId,
            Response: OfferStates.Accepted,
            DeclineReason: null,
            ConcurrencyToken: offer.ConcurrencyToken,
            CurrentUserId: Guid.NewGuid());

        var act = () => CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<ForbiddenException>();
    }
}
