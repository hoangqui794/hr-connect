using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Features.Interviews.Commands.RecordInterviewResult;
using HRConnect.Domain.Entities;
using Microsoft.Extensions.Logging;
using Moq;
using Xunit;

namespace HRConnect.UnitTests.Features.Interviews;

public class RecordInterviewResultCommandHandlerTests
{
    private readonly Mock<IInterviewRepository> _interviewRepositoryMock = new();
    private readonly Mock<IApplicationRepository> _applicationRepositoryMock = new();
    private readonly Mock<ICompanyUserRepository> _companyUserRepositoryMock = new();
    private readonly Mock<IUnitOfWork> _unitOfWorkMock = new();
    private readonly Mock<ILogger<RecordInterviewResultCommandHandler>> _loggerMock = new();
    private readonly Mock<IAuditLogService> _auditLogServiceMock = new();

    private RecordInterviewResultCommandHandler CreateHandler() =>
        new(
            _interviewRepositoryMock.Object,
            _applicationRepositoryMock.Object,
            _companyUserRepositoryMock.Object,
            _unitOfWorkMock.Object,
            _loggerMock.Object,
            _auditLogServiceMock.Object);

    [Theory]
    [InlineData("")]
    [InlineData("UNKNOWN_RESULT")]
    public async Task Handle_WhenResultIsInvalid_ShouldThrowBadRequestException(string result)
    {
        // Arrange
        var command = new RecordInterviewResultCommand(
            InterviewId: Guid.NewGuid(),
            Result: result,
            Feedback: null,
            IsFinalRound: false,
            NextAction: null,
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid(),
            IsInternalHrOrAdmin: true
        );

        // Act
        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<BadRequestException>();
    }

    [Theory]
    [InlineData("PASS", "REJECT")]
    [InlineData("FAIL", "MAKE_OFFER")]
    [InlineData("BACKUP", "MAKE_OFFER")]
    public async Task Handle_WhenNextActionDoesNotMatchResult_ShouldThrowBadRequestException(
        string result,
        string nextAction)
    {
        var command = new RecordInterviewResultCommand(
            InterviewId: Guid.NewGuid(),
            Result: result,
            Feedback: null,
            IsFinalRound: false,
            NextAction: nextAction,
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid(),
            IsClientCompanyUser: true);

        Func<Task> act = () => CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*không phù hợp với kết quả phỏng vấn*");
        _interviewRepositoryMock.Verify(
            repository => repository.GetByIdForUpdateAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public async Task Handle_WhenFeedbackIsMissing_ShouldRejectBeforeLoadingInterview(string? feedback)
    {
        var command = new RecordInterviewResultCommand(
            InterviewId: Guid.NewGuid(),
            Result: "PASS",
            Feedback: feedback,
            IsFinalRound: false,
            NextAction: null,
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid(),
            IsClientCompanyUser: true);

        var act = () => CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*Nhận xét phỏng vấn là bắt buộc*");
        _interviewRepositoryMock.Verify(
            repository => repository.GetByIdForUpdateAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()),
            Times.Never);
        _unitOfWorkMock.Verify(
            unitOfWork => unitOfWork.SaveChangesAsync(It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task Handle_WhenFeedbackExceedsLimit_ShouldRejectBeforeLoadingInterview()
    {
        var command = new RecordInterviewResultCommand(
            InterviewId: Guid.NewGuid(),
            Result: "PASS",
            Feedback: new string('a', 2001),
            IsFinalRound: false,
            NextAction: null,
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid(),
            IsClientCompanyUser: true);

        var act = () => CreateHandler().Handle(command, CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*không được vượt quá 2000 ký tự*");
        _interviewRepositoryMock.Verify(
            repository => repository.GetByIdForUpdateAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task Handle_WhenInterviewNotFound_ShouldThrowNotFoundException()
    {
        // Arrange
        var interviewId = Guid.NewGuid();
        _interviewRepositoryMock
            .Setup(r => r.GetByIdForUpdateAsync(interviewId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Interview?)null);

        var command = new RecordInterviewResultCommand(
            InterviewId: interviewId,
            Result: "PASS",
            Feedback: "Great candidate",
            IsFinalRound: true,
            NextAction: "MAKE_OFFER",
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid(),
            IsInternalHrOrAdmin: true
        );

        // Act
        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<NotFoundException>()
            .WithMessage("*Không tìm thấy lịch phỏng vấn*");
    }

    [Fact]
    public async Task Handle_WhenInterviewCancelled_ShouldThrowBadRequestException()
    {
        // Arrange
        var interviewId = Guid.NewGuid();
        var interview = new Interview
        {
            InterviewId = interviewId,
            Status = "CANCELLED"
        };

        _interviewRepositoryMock
            .Setup(r => r.GetByIdForUpdateAsync(interviewId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(interview);

        var command = new RecordInterviewResultCommand(
            InterviewId: interviewId,
            Result: "PASS",
            Feedback: "Nhận xét hợp lệ",
            IsFinalRound: false,
            NextAction: null,
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid(),
            IsInternalHrOrAdmin: true
        );

        // Act
        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*đã bị hủy*");
    }

    [Fact]
    public async Task Handle_WhenInterviewAlreadyCompleted_ShouldThrowBadRequestException()
    {
        // Arrange
        var interviewId = Guid.NewGuid();
        var interview = new Interview
        {
            InterviewId = interviewId,
            Status = "COMPLETED"
        };

        _interviewRepositoryMock
            .Setup(r => r.GetByIdForUpdateAsync(interviewId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(interview);

        var command = new RecordInterviewResultCommand(
            InterviewId: interviewId,
            Result: "PASS",
            Feedback: "Nhận xét hợp lệ",
            IsFinalRound: false,
            NextAction: null,
            ConcurrencyToken: null,
            CurrentUserId: Guid.NewGuid(),
            IsInternalHrOrAdmin: true
        );

        // Act
        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<BadRequestException>()
            .WithMessage("*đã được ghi nhận kết quả trước đó*");
    }

    [Fact]
    public async Task Handle_WhenConcurrencyTokenMismatch_ShouldThrowConflictException()
    {
        // Arrange
        var interviewId = Guid.NewGuid();
        var currentToken = Guid.NewGuid();
        var sentToken = Guid.NewGuid();

        var interview = new Interview
        {
            InterviewId = interviewId,
            Status = "SCHEDULED",
            ConcurrencyToken = currentToken
        };

        _interviewRepositoryMock
            .Setup(r => r.GetByIdForUpdateAsync(interviewId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(interview);

        var command = new RecordInterviewResultCommand(
            InterviewId: interviewId,
            Result: "PASS",
            Feedback: "Nhận xét hợp lệ",
            IsFinalRound: false,
            NextAction: null,
            ConcurrencyToken: sentToken,
            CurrentUserId: Guid.NewGuid(),
            IsInternalHrOrAdmin: true
        );

        // Act
        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<ConflictException>()
            .WithMessage("*Dữ liệu phỏng vấn đã bị thay đổi*");
    }

    [Fact]
    public async Task Handle_WhenUserIsClientCompanyUser_AndDifferentCompany_ShouldThrowForbiddenException()
    {
        // Arrange
        var interviewId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var userCompanyId = Guid.NewGuid();
        var jobCompanyId = Guid.NewGuid();

        var interview = new Interview
        {
            InterviewId = interviewId,
            Status = "SCHEDULED",
            Application = new HRConnect.Domain.Entities.Application
            {
                Job = new Job { CompanyId = jobCompanyId }
            }
        };

        _interviewRepositoryMock
            .Setup(r => r.GetByIdForUpdateAsync(interviewId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(interview);

        _companyUserRepositoryMock
            .Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CompanyUser { UserId = userId, CompanyId = userCompanyId, Status = "ACTIVE" });

        var command = new RecordInterviewResultCommand(
            InterviewId: interviewId,
            Result: "PASS",
            Feedback: "Nhận xét hợp lệ",
            IsFinalRound: false,
            NextAction: null,
            ConcurrencyToken: interview.ConcurrencyToken,
            CurrentUserId: userId,
            IsClientCompanyUser: true
        );

        // Act
        Func<Task> act = async () => await CreateHandler().Handle(command, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<ForbiddenException>()
            .WithMessage("*doanh nghiệp khác*");
    }

    [Fact]
    public async Task Handle_WhenUserIsClientCompanyUser_AndSameCompany_PassedFinalRound_ShouldCompleteAndSetOfferPending()
    {
        // Arrange
        var interviewId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var companyId = Guid.NewGuid();
        var oldToken = Guid.NewGuid();

        var application = new HRConnect.Domain.Entities.Application
        {
            ApplicationId = Guid.NewGuid(),
            Status = "INTERVIEW",
            Job = new Job { CompanyId = companyId }
        };

        var interview = new Interview
        {
            InterviewId = interviewId,
            ApplicationId = application.ApplicationId,
            Status = "SCHEDULED",
            ConcurrencyToken = oldToken,
            Application = application,
            InterviewStatusHistories = new List<InterviewStatusHistory>()
        };

        _interviewRepositoryMock
            .Setup(r => r.GetByIdForUpdateAsync(interviewId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(interview);

        _companyUserRepositoryMock
            .Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CompanyUser { UserId = userId, CompanyId = companyId, Status = "ACTIVE" });

        _unitOfWorkMock
            .Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(1);

        var command = new RecordInterviewResultCommand(
            InterviewId: interviewId,
            Result: "PASS",
            Feedback: "  Xuất sắc, tư duy tốt.  ",
            IsFinalRound: true,
            NextAction: "MAKE_OFFER",
            ConcurrencyToken: oldToken,
            CurrentUserId: userId,
            IsClientCompanyUser: true
        );

        // Act
        var result = await CreateHandler().Handle(command, CancellationToken.None);

        // Assert
        result.Should().NotBeNull();
        result.Success.Should().BeTrue();
        result.Data.Status.Should().Be("COMPLETED");
        result.Data.Result.Should().Be("PASS");
        result.Data.Feedback.Should().Be("Xuất sắc, tư duy tốt.");
        result.Data.ApplicationStatus.Should().Be("OFFER_PENDING");

        interview.Status.Should().Be("COMPLETED");
        interview.Result.Should().Be("PASS");
        interview.RecordedBy.Should().Be(userId);
        interview.RecordedAt.Should().NotBeNull();
        interview.InterviewStatusHistories.Should().HaveCount(1);
        var history = interview.InterviewStatusHistories.First();
        history.OldStatus.Should().Be("SCHEDULED");
        history.NewStatus.Should().Be("COMPLETED");

        application.Status.Should().Be("OFFER_PENDING");
        _applicationRepositoryMock.Verify(r => r.Update(application), Times.Once);
        _interviewRepositoryMock.Verify(r => r.Update(interview), Times.Once);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_WhenInterviewScheduledInFuture_ShouldAllowRecordingResult()
    {
        var interviewId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var companyId = Guid.NewGuid();
        var oldToken = Guid.NewGuid();

        var application = new HRConnect.Domain.Entities.Application
        {
            ApplicationId = Guid.NewGuid(),
            Status = "INTERVIEW",
            Job = new Job { CompanyId = companyId }
        };

        var interview = new Interview
        {
            InterviewId = interviewId,
            ApplicationId = application.ApplicationId,
            Status = "SCHEDULED",
            ScheduledAt = DateTime.UtcNow.AddHours(2),
            ConcurrencyToken = oldToken,
            Application = application,
            InterviewStatusHistories = new List<InterviewStatusHistory>()
        };

        _interviewRepositoryMock
            .Setup(r => r.GetByIdForUpdateAsync(interviewId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(interview);

        _companyUserRepositoryMock
            .Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CompanyUser { UserId = userId, CompanyId = companyId, Status = "ACTIVE" });

        _unitOfWorkMock
            .Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(1);

        var command = new RecordInterviewResultCommand(
            InterviewId: interviewId,
            Result: "PASS",
            Feedback: "Đạt phỏng vấn.",
            IsFinalRound: true,
            NextAction: "MAKE_OFFER",
            ConcurrencyToken: oldToken,
            CurrentUserId: userId,
            IsClientCompanyUser: true
        );

        var result = await CreateHandler().Handle(command, CancellationToken.None);

        result.Success.Should().BeTrue();
        result.Data.Result.Should().Be("PASS");
        result.Data.ApplicationStatus.Should().Be("OFFER_PENDING");
        interview.Status.Should().Be("COMPLETED");
        application.Status.Should().Be("OFFER_PENDING");
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_WhenClientCompanyUser_FailedFinalRound_ShouldCompleteAndSetInterviewFailed()
    {
        // Arrange
        var interviewId = Guid.NewGuid();
        var clientUserId = Guid.NewGuid();
        var companyId = Guid.NewGuid();

        var application = new HRConnect.Domain.Entities.Application
        {
            ApplicationId = Guid.NewGuid(),
            Status = "INTERVIEW",
            Job = new Job { CompanyId = companyId }
        };

        var interview = new Interview
        {
            InterviewId = interviewId,
            ApplicationId = application.ApplicationId,
            Status = "SCHEDULED",
            Application = application,
            InterviewStatusHistories = new List<InterviewStatusHistory>()
        };

        _interviewRepositoryMock
            .Setup(r => r.GetByIdForUpdateAsync(interviewId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(interview);

        _companyUserRepositoryMock
            .Setup(r => r.GetByUserIdAsync(clientUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CompanyUser { UserId = clientUserId, CompanyId = companyId, Status = "ACTIVE" });

        _unitOfWorkMock
            .Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(1);

        var command = new RecordInterviewResultCommand(
            InterviewId: interviewId,
            Result: "FAIL",
            Feedback: "Không đạt yêu cầu chuyên môn",
            IsFinalRound: true,
            NextAction: "REJECT",
            ConcurrencyToken: interview.ConcurrencyToken,
            CurrentUserId: clientUserId,
            IsClientCompanyUser: true
        );

        // Act
        var result = await CreateHandler().Handle(command, CancellationToken.None);

        // Assert
        result.Should().NotBeNull();
        result.Success.Should().BeTrue();
        result.Data.Status.Should().Be("COMPLETED");
        result.Data.Result.Should().Be("FAIL");
        result.Data.ApplicationStatus.Should().Be("INTERVIEW_FAILED");

        application.Status.Should().Be("INTERVIEW_FAILED");
        _applicationRepositoryMock.Verify(r => r.Update(application), Times.Once);
    }

    [Fact]
    public async Task Handle_WhenClientCompanyUser_FailsNonFinalRoundWithoutNextAction_ShouldSetInterviewFailed()
    {
        var interviewId = Guid.NewGuid();
        var clientUserId = Guid.NewGuid();
        var companyId = Guid.NewGuid();
        var application = new HRConnect.Domain.Entities.Application
        {
            ApplicationId = Guid.NewGuid(),
            Status = "INTERVIEW",
            Job = new Job { CompanyId = companyId }
        };
        var interview = new Interview
        {
            InterviewId = interviewId,
            ApplicationId = application.ApplicationId,
            Status = "SCHEDULED",
            Application = application,
            InterviewStatusHistories = new List<InterviewStatusHistory>()
        };

        _interviewRepositoryMock
            .Setup(r => r.GetByIdForUpdateAsync(interviewId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(interview);
        _companyUserRepositoryMock
            .Setup(r => r.GetByUserIdAsync(clientUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CompanyUser { UserId = clientUserId, CompanyId = companyId, Status = "ACTIVE" });
        _unitOfWorkMock
            .Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(1);

        var result = await CreateHandler().Handle(new RecordInterviewResultCommand(
            InterviewId: interviewId,
            Result: "FAIL",
            Feedback: "Không đạt ở vòng chuyên môn",
            IsFinalRound: false,
            NextAction: null,
            ConcurrencyToken: interview.ConcurrencyToken,
            CurrentUserId: clientUserId,
            IsClientCompanyUser: true), CancellationToken.None);

        result.Data.ApplicationStatus.Should().Be("INTERVIEW_FAILED");
        application.Status.Should().Be("INTERVIEW_FAILED");
        application.ApplicationStatusHistories.Should().ContainSingle(history =>
            history.OldStatus == "INTERVIEW" && history.NewStatus == "INTERVIEW_FAILED");
        _applicationRepositoryMock.Verify(r => r.Update(application), Times.Once);
    }
}
