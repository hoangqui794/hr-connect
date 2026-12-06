using FluentAssertions;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Common.Settings;
using HRConnect.Application.Features.Finance.Common;
using HRConnect.Application.Features.Placements.Commands.ReconcilePlacement;
using HRConnect.Application.Features.Placements.Commands.ResolveFlaggedReconciliation;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using Moq;
using Xunit;

namespace HRConnect.UnitTests.Features.Placements;

public sealed class PlacementReconciliationCommandTests
{
    private readonly Mock<IPlacementReconciliationRepository> _repository = new();
    private readonly Mock<IApplicationRepository> _applications = new();
    private readonly Mock<INotificationRepository> _notifications = new();
    private readonly Mock<IAuditLogService> _audit = new();
    private readonly Mock<IUnitOfWork> _unitOfWork = new();
    private readonly Mock<IWarrantyProgressService> _warrantyProgress = new();
    private readonly Mock<IAdminBusinessSettings> _settings = new();
    private readonly Mock<IAppNotifier> _notifier = new();

    private ReconcilePlacementCommandHandler ReconcileHandler() => new(
        _repository.Object, _notifications.Object, _audit.Object, _unitOfWork.Object,
        _warrantyProgress.Object, _settings.Object, _notifier.Object);

    private ResolveFlaggedReconciliationCommandHandler ResolveHandler() => new(
        _repository.Object, _applications.Object, _audit.Object, _unitOfWork.Object,
        _warrantyProgress.Object, _settings.Object);

    [Fact]
    public async Task Confirm_pending_record_marks_it_confirmed_and_commits_once()
    {
        var item = Pending();
        _repository.Setup(r => r.GetByApplicationIdAsync(item.ApplicationId, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item);

        var result = await ReconcileHandler().Handle(new ReconcilePlacementCommand(
            item.ApplicationId, "CONFIRM", "CANDIDATE", null, item.ConcurrencyToken, Guid.NewGuid()), default);

        result.Status.Should().Be(PlacementReconciliationStates.Confirmed);
        item.ContactChannel.Should().Be(PlacementReconciliationContactChannels.Candidate);
        item.ReviewedAt.Should().NotBeNull();
        _unitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
        _audit.Verify(a => a.AddAsync(
            It.Is<AuditEntry>(entry => entry.Action == AuditActions.PlacementReconciled),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Flag_without_note_is_rejected_without_commit()
    {
        var item = Pending();
        _repository.Setup(r => r.GetByApplicationIdAsync(item.ApplicationId, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item);

        var act = () => ReconcileHandler().Handle(new ReconcilePlacementCommand(
            item.ApplicationId, "FLAG", "BOTH", " ", item.ConcurrencyToken, Guid.NewGuid()), default);

        var error = await act.Should().ThrowAsync<BadRequestException>();
        error.Which.ErrorCode.Should().Be(PlacementReconciliationErrorCodes.NoteRequired);
        _unitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Flag_not_started_notifies_admin_and_attributed_affiliate()
    {
        var item = Pending(PlacementReconciliationOutcomes.NotStarted);
        var adminId = Guid.NewGuid();
        var affiliateId = Guid.NewGuid();
        _repository.Setup(r => r.GetByApplicationIdAsync(item.ApplicationId, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item);
        _repository.Setup(r => r.GetActivePlatformAdminUserIdsAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { adminId });
        _repository.Setup(r => r.GetAttributedAffiliateUserIdAsync(item.ApplicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(affiliateId);

        await ReconcileHandler().Handle(new ReconcilePlacementCommand(
            item.ApplicationId, "FLAG", "BOTH", "Ứng viên xác nhận đã đi làm.", item.ConcurrencyToken, Guid.NewGuid()), default);

        item.Status.Should().Be(PlacementReconciliationStates.Flagged);
        _notifications.Verify(n => n.AddAsync(
            It.Is<Notification>(x => x.UserId == adminId && x.RelatedEntityId == item.ReconciliationId),
            It.IsAny<CancellationToken>()), Times.Once);
        _notifications.Verify(n => n.AddAsync(
            It.Is<Notification>(x => x.UserId == affiliateId && x.RelatedEntityId == item.ReconciliationId),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Reprocessing_a_confirmed_record_returns_stable_conflict()
    {
        var item = Pending();
        item.Status = PlacementReconciliationStates.Confirmed;
        _repository.Setup(r => r.GetByApplicationIdAsync(item.ApplicationId, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item);

        var act = () => ReconcileHandler().Handle(new ReconcilePlacementCommand(
            item.ApplicationId, "CONFIRM", "CANDIDATE", null, item.ConcurrencyToken, Guid.NewGuid()), default);

        var error = await act.Should().ThrowAsync<ConflictException>();
        error.Which.ErrorCode.Should().Be(PlacementReconciliationErrorCodes.NotPending);
    }

    [Fact]
    public async Task Reconcile_with_stale_token_is_rejected_without_changes()
    {
        var item = Pending();
        _repository.Setup(r => r.GetByApplicationIdAsync(item.ApplicationId, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item);

        var act = () => ReconcileHandler().Handle(new ReconcilePlacementCommand(
            item.ApplicationId, "CONFIRM", "CANDIDATE", null, Guid.NewGuid(), Guid.NewGuid()), default);

        await act.Should().ThrowAsync<ConflictException>();
        item.Status.Should().Be(PlacementReconciliationStates.Pending);
        _unitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Admin_resolution_preserves_flag_note_and_stores_resolution_separately()
    {
        var item = Pending();
        item.Status = PlacementReconciliationStates.Flagged;
        item.Note = "Ứng viên nói đã đi làm nhưng Client khai ngược lại.";
        item.ReviewedAt = DateTime.UtcNow.AddHours(-1);
        _repository.Setup(r => r.GetByApplicationIdAsync(item.ApplicationId, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item);
        _applications.Setup(r => r.GetByIdAsync(item.ApplicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item.Application);

        await ResolveHandler().Handle(new ResolveFlaggedReconciliationCommand(
            item.ApplicationId, PlacementReconciliationResolutionActions.ConfirmReportedOutcome,
            "Đã đối chiếu biên bản nhận việc.", item.ConcurrencyToken, Guid.NewGuid()), default);

        item.Status.Should().Be(PlacementReconciliationStates.Confirmed);
        item.Note.Should().Contain("Ứng viên nói đã đi làm");
        item.ResolutionNote.Should().Be("Đã đối chiếu biên bản nhận việc.");
        item.ResolutionAction.Should().Be(PlacementReconciliationResolutionActions.ConfirmReportedOutcome);
        _audit.Verify(a => a.AddAsync(
            It.Is<AuditEntry>(entry => entry.Action == AuditActions.PlacementReconciliationResolved),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Admin_can_reopen_incorrect_not_started_claim_for_client_confirmation()
    {
        var item = Pending(PlacementReconciliationOutcomes.NotStarted);
        item.Status = PlacementReconciliationStates.Flagged;
        item.Note = "Ứng viên xác nhận đã đi làm.";
        item.ReviewedAt = DateTime.UtcNow.AddHours(-1);
        item.Application.Status = ApplicationStates.NotStarted;
        _repository.Setup(r => r.GetByApplicationIdAsync(item.ApplicationId, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item);
        _applications.Setup(r => r.GetByIdAsync(item.ApplicationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item.Application);

        var result = await ResolveHandler().Handle(new ResolveFlaggedReconciliationCommand(
            item.ApplicationId, PlacementReconciliationResolutionActions.ReopenForClientConfirmation,
            "Đã kiểm tra hợp đồng và ngày bắt đầu.", item.ConcurrencyToken, Guid.NewGuid()), default);

        result.ApplicationStatus.Should().Be(ApplicationStates.OfferAccepted);
        item.Application.Status.Should().Be(ApplicationStates.OfferAccepted);
        item.Application.ApplicationStatusHistories.Should().ContainSingle(history =>
            history.OldStatus == ApplicationStates.NotStarted && history.NewStatus == ApplicationStates.OfferAccepted);
        item.ResolutionAction.Should().Be(PlacementReconciliationResolutionActions.ReopenForClientConfirmation);
        _warrantyProgress.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task Confirm_pending_record_with_payable_service_fee_notifies_company_before_commit()
    {
        var item = Pending();
        var fee = AttachServiceFee(item, ServiceFeeStates.Pending, DateOnly.FromDateTime(DateTime.UtcNow.AddDays(20)));
        var events = new List<string>();
        AppNotice? capturedNotice = null;

        _repository.Setup(r => r.GetByApplicationIdAsync(item.ApplicationId, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item);
        _notifier.Setup(n => n.NotifyCompanyAsync(fee.CompanyId, It.IsAny<AppNotice>(), It.IsAny<CancellationToken>()))
            .Callback<Guid, AppNotice, CancellationToken>((_, notice, _) =>
            {
                events.Add("notify");
                capturedNotice = notice;
            })
            .Returns(Task.CompletedTask);
        _unitOfWork.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .Callback<CancellationToken>(_ => events.Add("save"))
            .ReturnsAsync(1);

        var result = await ReconcileHandler().Handle(new ReconcilePlacementCommand(
            item.ApplicationId, "CONFIRM", "CANDIDATE", null, item.ConcurrencyToken, Guid.NewGuid()), default);

        result.Status.Should().Be(PlacementReconciliationStates.Confirmed);
        events.Should().ContainInOrder("notify", "save");
        _notifier.Verify(n => n.NotifyCompanyAsync(fee.CompanyId, It.IsAny<AppNotice>(), It.IsAny<CancellationToken>()), Times.Once);
        capturedNotice.Should().NotBeNull();
        capturedNotice!.NotificationType.Should().Be("SERVICE_FEE");
        capturedNotice.RelatedEntityType.Should().Be("SERVICE_FEE");
        capturedNotice.RelatedEntityId.Should().Be(fee.ServiceFeeId);
        capturedNotice.RouteHint.Should().Be("/client/billing");
        capturedNotice.Message.Should().Contain(item.Application.Candidate.FullName);
        capturedNotice.Message.Should().Contain(item.Application.Job.Title);
    }

    [Fact]
    public async Task Flag_pending_record_does_not_notify_company_fee_ready()
    {
        var item = Pending();
        AttachServiceFee(item, ServiceFeeStates.Pending, DateOnly.FromDateTime(DateTime.UtcNow.AddDays(20)));
        _repository.Setup(r => r.GetByApplicationIdAsync(item.ApplicationId, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item);
        _repository.Setup(r => r.GetActivePlatformAdminUserIdsAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<Guid>());

        await ReconcileHandler().Handle(new ReconcilePlacementCommand(
            item.ApplicationId, "FLAG", "BOTH", "Ứng viên báo chưa nhận việc.", item.ConcurrencyToken, Guid.NewGuid()), default);

        _notifier.Verify(n => n.NotifyCompanyAsync(It.IsAny<Guid>(), It.IsAny<AppNotice>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Theory]
    [InlineData(ServiceFeeStates.Paid)]
    [InlineData(ServiceFeeStates.Cancelled)]
    public async Task Confirm_with_paid_or_cancelled_service_fee_does_not_notify_company(string feeStatus)
    {
        var item = Pending();
        AttachServiceFee(item, feeStatus, DateOnly.FromDateTime(DateTime.UtcNow.AddDays(20)));
        _repository.Setup(r => r.GetByApplicationIdAsync(item.ApplicationId, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync(item);

        await ReconcileHandler().Handle(new ReconcilePlacementCommand(
            item.ApplicationId, "CONFIRM", "CANDIDATE", null, item.ConcurrencyToken, Guid.NewGuid()), default);

        _notifier.Verify(n => n.NotifyCompanyAsync(It.IsAny<Guid>(), It.IsAny<AppNotice>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    private static ServiceFee AttachServiceFee(PlacementReconciliation item, string status, DateOnly dueDate)
    {
        var fee = new ServiceFee
        {
            ServiceFeeId = Guid.NewGuid(),
            JobId = item.Application.Job.JobId,
            CompanyId = item.Application.Job.Company.CompanyId,
            Kind = ServiceFeeKinds.Placement,
            Amount = 30_000_000m,
            CurrencyCode = "VND",
            Status = status,
            DueDate = dueDate,
        };
        item.Placement = new Placement
        {
            PlacementId = Guid.NewGuid(),
            ApplicationId = item.ApplicationId,
            Application = item.Application,
            ServiceFee = fee,
        };
        return fee;
    }

    private static PlacementReconciliation Pending(string outcome = PlacementReconciliationOutcomes.Started)
    {
        var company = new Company { CompanyId = Guid.NewGuid(), CompanyName = "ABC" };
        var job = new Job { JobId = Guid.NewGuid(), Company = company, Title = "Backend Developer" };
        var candidate = new Candidate { CandidateId = Guid.NewGuid(), FullName = "Nguyễn Văn An" };
        var application = new HRConnect.Domain.Entities.Application
        {
            ApplicationId = Guid.NewGuid(), Job = job, Candidate = candidate,
            Status = outcome == PlacementReconciliationOutcomes.NotStarted ? ApplicationStates.NotStarted : ApplicationStates.Placed,
        };
        return new PlacementReconciliation
        {
            ReconciliationId = Guid.NewGuid(),
            ApplicationId = application.ApplicationId,
            Application = application,
            ClaimedOutcome = outcome,
            Status = PlacementReconciliationStates.Pending,
            ConcurrencyToken = Guid.NewGuid(),
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow,
        };
    }
}
