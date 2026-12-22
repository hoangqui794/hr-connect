using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Features.Recruitment.Queries.GetRecruitmentApplicationTimeline;
using HRConnect.Domain.Entities;
using Microsoft.Extensions.Logging;
using Moq;
using Xunit;

namespace HRConnect.UnitTests.Features.Recruitment;

public class GetRecruitmentApplicationTimelineQueryHandlerTests
{
    private readonly Mock<IApplicationRepository> _applicationRepositoryMock = new();
    private readonly Mock<ICompanyUserRepository> _companyUserRepositoryMock = new();
    private readonly Mock<ILogger<GetRecruitmentApplicationTimelineQueryHandler>> _loggerMock = new();

    private GetRecruitmentApplicationTimelineQueryHandler CreateHandler() =>
        new(_applicationRepositoryMock.Object, _companyUserRepositoryMock.Object, _loggerMock.Object);

    [Fact]
    public async Task Handle_WhenApplicationNotFound_ShouldThrowNotFoundException()
    {
        // Arrange
        var appId = Guid.NewGuid();
        _applicationRepositoryMock
            .Setup(r => r.GetApplicationTimelineDataAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Domain.Entities.Application?)null);

        var query = new GetRecruitmentApplicationTimelineQuery(
            ApplicationId: appId,
            UserId: Guid.NewGuid(),
            IsClientCompanyUser: false,
            IsInternalHrOrAdmin: true
        );

        // Act
        var act = () => CreateHandler().Handle(query, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<NotFoundException>()
            .WithMessage("Không tìm thấy thông tin hồ sơ ứng tuyển.");
    }

    [Fact]
    public async Task Handle_WhenClientCompanyUserFromDifferentCompany_ShouldThrowForbiddenException()
    {
        // Arrange
        var appId = Guid.NewGuid();
        var companyA = Guid.NewGuid();
        var companyB = Guid.NewGuid();
        var userId = Guid.NewGuid();

        var app = CreateSampleApplication(appId, companyA, "SUBMITTED");
        _applicationRepositoryMock
            .Setup(r => r.GetApplicationTimelineDataAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(app);

        _companyUserRepositoryMock
            .Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CompanyUser { UserId = userId, CompanyId = companyB, Status = "ACTIVE" });

        var query = new GetRecruitmentApplicationTimelineQuery(
            ApplicationId: appId,
            UserId: userId,
            IsClientCompanyUser: true,
            IsInternalHrOrAdmin: false
        );

        // Act
        var act = () => CreateHandler().Handle(query, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<ForbiddenException>()
            .WithMessage("Bạn không có quyền truy cập hồ sơ ứng tuyển của công ty khác.");
    }

    [Fact]
    public async Task Handle_WhenClientCompanyUserFromSameCompany_ShouldReturnTimelineInAscendingOrder()
    {
        // Arrange
        var appId = Guid.NewGuid();
        var companyA = Guid.NewGuid();
        var userId = Guid.NewGuid();

        var app = CreateSampleApplication(appId, companyA, "INTERVIEW");
        var baseTime = DateTime.UtcNow.AddDays(-10);
        app.AppliedAt = baseTime;

        // 1. Status history
        app.ApplicationStatusHistories.Add(new ApplicationStatusHistory
        {
            ApplicationStatusHistoryId = Guid.NewGuid(),
            OldStatus = "SUBMITTED",
            NewStatus = "SHORTLISTED",
            ChangedAt = baseTime.AddDays(1),
            Reason = "CV phù hợp yêu cầu"
        });

        // 2. Interview scheduled & result
        app.Interviews.Add(new Interview
        {
            InterviewId = Guid.NewGuid(),
            InterviewRound = 1,
            InterviewType = "ONLINE",
            ScheduledAt = baseTime.AddDays(3),
            Status = "COMPLETED",
            Result = "PASS",
            Feedback = "Ứng viên trả lời rất tốt",
            CreatedAt = baseTime.AddDays(2),
            RecordedAt = baseTime.AddDays(3).AddHours(1)
        });

        // 3. Offer created and sent
        app.Offers.Add(new Offer
        {
            OfferId = Guid.NewGuid(),
            OfferVersion = 1,
            Salary = 35000000m,
            CurrencyCode = "VND",
            Status = "SENT",
            CreatedAt = baseTime.AddDays(4),
            SentAt = baseTime.AddDays(4).AddHours(2)
        });

        _applicationRepositoryMock
            .Setup(r => r.GetApplicationTimelineDataAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(app);

        _companyUserRepositoryMock
            .Setup(r => r.GetByUserIdAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CompanyUser { UserId = userId, CompanyId = companyA, Status = "ACTIVE" });

        var query = new GetRecruitmentApplicationTimelineQuery(
            ApplicationId: appId,
            UserId: userId,
            IsClientCompanyUser: true,
            IsInternalHrOrAdmin: false,
            Ascending: true
        );

        // Act
        var result = await CreateHandler().Handle(query, CancellationToken.None);

        // Assert
        result.Success.Should().BeTrue();
        result.Data.ApplicationId.Should().Be(appId);
        result.Data.Events.Should().HaveCount(6); // Applied + StatusChanged + InterviewScheduled + InterviewResult + OfferCreated + OfferSent

        // Check ascending order
        for (int i = 0; i < result.Data.Events.Count - 1; i++)
        {
            result.Data.Events[i].Timestamp.Should().BeOnOrBefore(result.Data.Events[i + 1].Timestamp);
        }

        result.Data.Events.First().EventType.Should().Be("APPLICATION_APPLIED");
        result.Data.Events.Last().EventType.Should().Be("OFFER_SENT");
    }

    [Fact]
    public async Task Handle_WhenDescending_ShouldOrderEventsDescending()
    {
        // Arrange
        var appId = Guid.NewGuid();
        var companyA = Guid.NewGuid();
        var app = CreateSampleApplication(appId, companyA, "SUBMITTED");
        app.AppliedAt = DateTime.UtcNow.AddDays(-5);
        app.ApplicationStatusHistories.Add(new ApplicationStatusHistory
        {
            ApplicationStatusHistoryId = Guid.NewGuid(),
            OldStatus = "SUBMITTED",
            NewStatus = "SHORTLISTED",
            ChangedAt = DateTime.UtcNow.AddDays(-2)
        });

        _applicationRepositoryMock
            .Setup(r => r.GetApplicationTimelineDataAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(app);

        var query = new GetRecruitmentApplicationTimelineQuery(
            ApplicationId: appId,
            UserId: Guid.NewGuid(),
            IsClientCompanyUser: false,
            IsInternalHrOrAdmin: true,
            Ascending: false
        );

        // Act
        var result = await CreateHandler().Handle(query, CancellationToken.None);

        // Assert
        result.Success.Should().BeTrue();
        result.Data.Events.First().EventType.Should().Be("APPLICATION_STATUS_CHANGED");
        result.Data.Events.Last().EventType.Should().Be("APPLICATION_APPLIED");
    }

    [Fact]
    public async Task Handle_WhenCandidateOfferWasWithdrawn_ShouldNotDescribeItAsCandidateDeclined()
    {
        var appId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var app = CreateSampleApplication(appId, Guid.NewGuid(), "OFFER_PENDING");
        app.Candidate!.UserId = candidateUserId;
        app.Offers.Add(new Offer
        {
            OfferId = Guid.NewGuid(),
            OfferVersion = 1,
            Status = "WITHDRAWN",
            SentAt = DateTime.UtcNow.AddDays(-2),
            RespondedAt = DateTime.UtcNow.AddDays(-1),
            DeclineReason = "Internal withdrawal note",
            CreatedAt = DateTime.UtcNow.AddDays(-3)
        });

        _applicationRepositoryMock
            .Setup(r => r.GetApplicationTimelineDataAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(app);

        var result = await CreateHandler().Handle(
            new GetRecruitmentApplicationTimelineQuery(
                ApplicationId: appId,
                UserId: candidateUserId,
                IsCandidate: true),
            CancellationToken.None);

        result.Data.Events.Should().NotContain(e => e.EventType == "OFFER_DECLINED");
        result.Data.Events.Should().NotContain(e => e.Description != null && e.Description.Contains("Internal withdrawal note"));
    }

    [Fact]
    public async Task Handle_WhenUserHasNeitherRole_ShouldThrowForbiddenException()
    {
        // Arrange
        var appId = Guid.NewGuid();
        var app = CreateSampleApplication(appId, Guid.NewGuid(), "SUBMITTED");

        _applicationRepositoryMock
            .Setup(r => r.GetApplicationTimelineDataAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(app);

        var query = new GetRecruitmentApplicationTimelineQuery(
            ApplicationId: appId,
            UserId: Guid.NewGuid(),
            IsClientCompanyUser: false,
            IsInternalHrOrAdmin: false
        );

        // Act
        var act = () => CreateHandler().Handle(query, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<ForbiddenException>()
            .WithMessage("Bạn không có quyền xem dòng thời gian hồ sơ tuyển dụng.");
    }

    [Fact]
    public async Task Handle_WhenUserIsCandidateOwner_ShouldMaskActorsAndOmitInternalFeedbackAndDraftOffers()
    {
        // Arrange
        var appId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var app = CreateSampleApplication(appId, Guid.NewGuid(), "INTERVIEW");
        app.Candidate.UserId = candidateUserId;

        // Add internal actor history
        app.ApplicationStatusHistories.Add(new ApplicationStatusHistory
        {
            ApplicationStatusHistoryId = Guid.NewGuid(),
            ApplicationId = appId,
            OldStatus = "SCREENING",
            NewStatus = "INTERVIEW",
            ChangedAt = DateTime.UtcNow.AddDays(-2),
            ChangedBy = Guid.NewGuid(),
            ChangedByNavigation = new AppUser { DisplayName = "Internal HR Staff" }
        });
        app.ApplicationStatusHistories.Add(new ApplicationStatusHistory
        {
            ApplicationStatusHistoryId = Guid.NewGuid(),
            ApplicationId = appId,
            OldStatus = "SUBMITTED",
            NewStatus = "SHORTLISTED",
            ChangedAt = DateTime.UtcNow.AddDays(-4),
            Reason = "Internal AI score: 87/100",
            ChangedBy = Guid.NewGuid()
        });

        // Add Interview with feedback
        app.Interviews.Add(new Interview
        {
            InterviewId = Guid.NewGuid(),
            ApplicationId = appId,
            InterviewRound = 1,
            InterviewType = "TECHNICAL",
            ScheduledAt = DateTime.UtcNow.AddDays(-1),
            Status = "COMPLETED",
            Result = "PASS",
            Feedback = "Detailed internal evaluation scores 9/10",
            CreatedAt = DateTime.UtcNow.AddDays(-3)
        });

        // Add DRAFT offer (should be omitted for candidate)
        app.Offers.Add(new Offer
        {
            OfferId = Guid.NewGuid(),
            ApplicationId = appId,
            OfferVersion = 1,
            Status = "DRAFT",
            Salary = 30000000,
            CreatedAt = DateTime.UtcNow.AddHours(-5)
        });

        _applicationRepositoryMock
            .Setup(r => r.GetApplicationTimelineDataAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(app);

        var query = new GetRecruitmentApplicationTimelineQuery(
            ApplicationId: appId,
            UserId: candidateUserId,
            IsClientCompanyUser: false,
            IsInternalHrOrAdmin: false,
            IsCandidate: true
        );

        // Act
        var result = await CreateHandler().Handle(query, CancellationToken.None);

        // Assert
        result.Success.Should().BeTrue();
        result.Data.Events.Should().NotBeEmpty();

        // Internal staff events for candidate must have ActorUserId and ActorName stripped
        var statusChangedEvent = result.Data.Events.First(e => e.EventType == "APPLICATION_STATUS_CHANGED");
        statusChangedEvent.ActorUserId.Should().BeNull();
        statusChangedEvent.ActorName.Should().BeNull();

        result.Data.CurrentStatus.Should().Be("INTERVIEW");
        result.Data.Events.Select(e => e.Title).Should().Contain("Bạn đã được chọn vào vòng phỏng vấn");
        result.Data.Events.Select(e => e.Description).Should().Contain("Nhà tuyển dụng đã chọn hồ sơ của bạn để tiếp tục quy trình.");
        result.Data.Events.SelectMany(e => new[] { e.Title, e.Description ?? string.Empty })
            .Should().NotContain(text =>
                text.Contains("SCREENING", StringComparison.Ordinal) ||
                text.Contains("SHORTLISTED", StringComparison.Ordinal) ||
                text.Contains("SUBMITTED", StringComparison.Ordinal) ||
                text.Contains("Internal AI score", StringComparison.Ordinal));

        var interviewScheduledEvent = result.Data.Events.First(e => e.EventType == "INTERVIEW_SCHEDULED");
        interviewScheduledEvent.ActorUserId.Should().BeNull();
        interviewScheduledEvent.ActorName.Should().BeNull();

        // Draft offer event must NOT be in timeline
        result.Data.Events.Should().NotContain(e => e.EventType == "OFFER_CREATED");

        // Interview event description must NOT contain internal feedback
        var interviewEvent = result.Data.Events.FirstOrDefault(e => e.EventType == "INTERVIEW_CONDUCTED");
        if (interviewEvent != null)
        {
            interviewEvent.Description.Should().NotContain("Detailed internal evaluation");
        }
    }

    [Fact]
    public async Task Handle_WhenCandidateDoesNotOwnApplication_ShouldThrowForbiddenException()
    {
        // Arrange
        var appId = Guid.NewGuid();
        var candidateUserId = Guid.NewGuid();
        var callerCandidateUserId = Guid.NewGuid();
        var app = CreateSampleApplication(appId, Guid.NewGuid(), "INTERVIEW");
        app.Candidate.UserId = candidateUserId;

        _applicationRepositoryMock
            .Setup(r => r.GetApplicationTimelineDataAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(app);

        var query = new GetRecruitmentApplicationTimelineQuery(
            ApplicationId: appId,
            UserId: callerCandidateUserId,
            IsClientCompanyUser: false,
            IsInternalHrOrAdmin: false,
            IsCandidate: true
        );

        // Act
        var act = () => CreateHandler().Handle(query, CancellationToken.None);

        // Assert
        await act.Should().ThrowAsync<ForbiddenException>()
            .WithMessage("Bạn không có quyền xem dòng thời gian hồ sơ tuyển dụng này.");
    }

    [Fact]
    public async Task Handle_WhenCandidateIsMergedIntoCanonicalAccount_ShouldAllowCanonicalUserAndProjectEffectiveActorUserId()
    {
        var appId = Guid.NewGuid();
        var canonicalCandidateId = Guid.NewGuid();
        var canonicalUserId = Guid.NewGuid();
        var app = CreateSampleApplication(appId, Guid.NewGuid(), "SUBMITTED");
        app.Candidate.UserId = null;
        app.Candidate.Status = "ARCHIVED";
        app.Candidate.MergedIntoCandidateId = canonicalCandidateId;
        app.Candidate.MergedIntoCandidate = new Candidate
        {
            CandidateId = canonicalCandidateId,
            UserId = canonicalUserId,
            Status = "ACTIVE"
        };

        _applicationRepositoryMock
            .Setup(r => r.GetApplicationTimelineDataAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(app);

        var query = new GetRecruitmentApplicationTimelineQuery(
            ApplicationId: appId,
            UserId: canonicalUserId,
            IsClientCompanyUser: false,
            IsInternalHrOrAdmin: false,
            IsCandidate: true
        );

        var result = await CreateHandler().Handle(query, CancellationToken.None);

        result.Data.Events.Should().NotBeEmpty();
        result.Data.Events.First(e => e.EventType == "APPLICATION_APPLIED").ActorUserId.Should().Be(canonicalUserId);
    }

    [Fact]
    public async Task Handle_WhenCandidateIsMergedAndCallerIsUnrelatedUser_ShouldThrowForbiddenException()
    {
        var appId = Guid.NewGuid();
        var canonicalCandidateId = Guid.NewGuid();
        var app = CreateSampleApplication(appId, Guid.NewGuid(), "SUBMITTED");
        app.Candidate.UserId = null;
        app.Candidate.Status = "ARCHIVED";
        app.Candidate.MergedIntoCandidateId = canonicalCandidateId;
        app.Candidate.MergedIntoCandidate = new Candidate
        {
            CandidateId = canonicalCandidateId,
            UserId = Guid.NewGuid(),
            Status = "ACTIVE"
        };

        _applicationRepositoryMock
            .Setup(r => r.GetApplicationTimelineDataAsync(appId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(app);

        var query = new GetRecruitmentApplicationTimelineQuery(
            ApplicationId: appId,
            UserId: Guid.NewGuid(),
            IsClientCompanyUser: false,
            IsInternalHrOrAdmin: false,
            IsCandidate: true
        );

        var act = () => CreateHandler().Handle(query, CancellationToken.None);

        await act.Should().ThrowAsync<ForbiddenException>()
            .WithMessage("Bạn không có quyền xem dòng thời gian hồ sơ tuyển dụng này.");
    }

    private static Domain.Entities.Application CreateSampleApplication(Guid applicationId, Guid companyId, string status)
    {
        var company = new Company { CompanyId = companyId, CompanyName = "Tech Corp" };
        var job = new Job { JobId = Guid.NewGuid(), Title = "Solution Architect", CompanyId = companyId, Company = company };
        var candidate = new Candidate
        {
            CandidateId = Guid.NewGuid(),
            FullName = "Le Van C",
            Email = "vanc@example.com"
        };

        return new Domain.Entities.Application
        {
            ApplicationId = applicationId,
            JobId = job.JobId,
            Job = job,
            CandidateId = candidate.CandidateId,
            Candidate = candidate,
            Status = status,
            AppliedAt = DateTime.UtcNow.AddDays(-10),
            UpdatedAt = DateTime.UtcNow.AddDays(-1),
            ConcurrencyToken = Guid.NewGuid()
        };
    }
}
