using FluentAssertions;
using FluentValidation.TestHelper;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Features.CandidateDuplicates.Resolve;
using HRConnect.Application.Features.CandidateDuplicates.Finalization;
using HRConnect.Domain.Entities;
using Moq;

namespace HRConnect.UnitTests.Features.CandidateDuplicates;

public sealed class ResolveCandidateDuplicateCaseCommandHandlerTests
{
    private readonly Mock<ICandidateDuplicateRepository> _duplicates = new();
    private readonly Mock<ICandidateRepository> _candidates = new();
    private readonly Mock<ISubmissionRepository> _submissions = new();
    private readonly Mock<IApplicationRepository> _applications = new();
    private readonly Mock<IAttributionRepository> _attributions = new();
    private readonly Mock<INotificationRepository> _notifications = new();
    private readonly Mock<IAuditLogService> _audit = new();
    private readonly Mock<IUnitOfWork> _unitOfWork = new();
    private readonly Mock<IFinalizeIdentityReviewedSubmissionService> _finalizer = new();

    [Fact]
    public async Task Merge_SelectsEarliestConfirmedWinnerAndArchivesSource()
    {
        var fixture = CreateFixture();
        fixture.CandidateB.UserId = Guid.NewGuid();
        var early = CreateHeldSubmission(fixture.CandidateA, fixture.Job, DateTime.UtcNow.AddMinutes(-5));
        var late = CreateHeldSubmission(fixture.CandidateB, fixture.Job, DateTime.UtcNow.AddMinutes(-1));
        var lateApplication = CreateApplication(late);
        var lateAttribution = CreateAttribution(lateApplication, late);
        lateApplication.Attribution = lateAttribution;
        late.Applications.Add(lateApplication);
        late.Attribution = lateAttribution;
        SetupLocks(fixture, [early, late], [lateApplication]);
        SetupAcceptedFinalization(early);

        var response = await CreateHandler().Handle(CreateCommand(fixture), CancellationToken.None);

        response.Status.Should().Be("MERGED");
        response.CanonicalCandidateId.Should().Be(fixture.CandidateB.CandidateId);
        response.SourceCandidateId.Should().Be(fixture.CandidateA.CandidateId);
        response.PendingFinalizationSubmissionIds.Should().BeEmpty();
        response.FinalizationResults.Should().ContainSingle(result =>
            result.SubmissionId == early.SubmissionId && result.Status == "ACCEPTED");
        fixture.CandidateA.Status.Should().Be("ARCHIVED");
        fixture.CandidateA.MergedIntoCandidateId.Should().Be(fixture.CandidateB.CandidateId);
        late.Status.Should().Be("BLOCKED_DUPLICATE");
        late.DuplicateOfSubmissionId.Should().Be(early.SubmissionId);
        late.Note.Should().Be("Hồ sơ ứng viên trùng danh tính và đã được quản trị viên hợp nhất về hồ sơ đã nộp trước đó.");
        late.Note.Should().NotContain(CreateCommand(fixture).Reason);
        lateApplication.Status.Should().Be("CLOSED");
        lateAttribution.Status.Should().Be("SUPERSEDED");
        _notifications.Verify(x => x.AddAsync(It.Is<Notification>(notification =>
            notification.NotificationType == "ACCOUNT" &&
            notification.RelatedEntityType == "CANDIDATE_DUPLICATE_CASE"),
            It.IsAny<CancellationToken>()), Times.Once);
        _notifications.Verify(x => x.AddAsync(It.Is<Notification>(notification =>
            notification.UserId == late.SubmittedBy &&
            notification.NotificationType == "ACCOUNT" &&
            notification.RelatedEntityType == "SUBMISSION" &&
            notification.RelatedEntityId == late.SubmissionId &&
            notification.Metadata.Contains($"/affiliate/submissions/{late.SubmissionId}")),
            It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWork.Verify(x => x.CommitTransactionAsync(It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWork.Verify(x => x.RollbackTransactionAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Merge_WhenCompletedPayoutExists_PersistsFinanceBlockAndDoesNotMutateCandidates()
    {
        var fixture = CreateFixture();
        var held = CreateHeldSubmission(fixture.CandidateA, fixture.Job, DateTime.UtcNow.AddMinutes(-1));
        var application = CreateApplication(held);
        var attribution = CreateAttribution(application, held);
        var commission = new Commission
        {
            CommissionId = Guid.NewGuid(),
            AttributionId = attribution.AttributionId,
            Status = "PAYABLE",
            RuleSnapshot = "{}",
            CalculationSnapshot = "{}"
        };
        commission.Payouts.Add(new Payout
        {
            PayoutId = Guid.NewGuid(),
            CommissionId = commission.CommissionId,
            Status = "COMPLETED"
        });
        attribution.Commissions.Add(commission);
        application.Attribution = attribution;
        SetupLocks(fixture, [held], [application]);

        var action = () => CreateHandler().Handle(CreateCommand(fixture), CancellationToken.None);

        var exception = await action.Should().ThrowAsync<ConflictException>();
        exception.Which.ErrorCode.Should().Be("CANDIDATE_MERGE_PAID_COMMISSION");
        fixture.DuplicateCase.Status.Should().Be("BLOCKED_FINANCE");
        fixture.CandidateA.Status.Should().Be("ACTIVE");
        fixture.CandidateB.Status.Should().Be("ACTIVE");
        _unitOfWork.Verify(x => x.CommitTransactionAsync(It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWork.Verify(x => x.RollbackTransactionAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Merge_WhenEarliestConfirmedSubmissionIsInvalid_FinalizesNextValidSubmission()
    {
        var fixture = CreateFixture();
        var early = CreateHeldSubmission(fixture.CandidateA, fixture.Job, DateTime.UtcNow.AddMinutes(-5));
        var late = CreateHeldSubmission(fixture.CandidateB, fixture.Job, DateTime.UtcNow.AddMinutes(-1));
        SetupLocks(fixture, [early, late], Array.Empty<HRConnect.Domain.Entities.Application>());
        _finalizer.Setup(x => x.FinalizeAsync(
                early,
                It.IsAny<Guid>(),
                It.IsAny<Guid>(),
                It.IsAny<DateTime>(),
                It.IsAny<CancellationToken>()))
            .Callback(() => early.Status = "CANCELLED")
            .ReturnsAsync(new IdentityReviewFinalizationResult(
                early.SubmissionId,
                "CANCELLED",
                ReasonCode: "AFFILIATE_NOT_ELIGIBLE"));
        SetupAcceptedFinalization(late);

        var response = await CreateHandler().Handle(CreateCommand(fixture), CancellationToken.None);

        response.FinalizationResults.Should().SatisfyRespectively(
            first =>
            {
                first.SubmissionId.Should().Be(early.SubmissionId);
                first.Status.Should().Be("CANCELLED");
            },
            second =>
            {
                second.SubmissionId.Should().Be(late.SubmissionId);
                second.Status.Should().Be("ACCEPTED");
            });
        late.Status.Should().Be("ACCEPTED");
        response.PendingFinalizationSubmissionIds.Should().BeEmpty();
    }

    [Fact]
    public async Task Resolve_WhenConcurrencyTokenIsStale_RollsBackWithoutMutation()
    {
        var fixture = CreateFixture();
        _duplicates.Setup(x => x.GetByIdForUpdateAsync(
                fixture.DuplicateCase.DuplicateCaseId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(fixture.DuplicateCase);
        var command = CreateCommand(fixture) with { ConcurrencyToken = Guid.NewGuid() };

        var action = () => CreateHandler().Handle(command, CancellationToken.None);

        var exception = await action.Should().ThrowAsync<ConflictException>();
        exception.Which.ErrorCode.Should().Be("STALE_DUPLICATE_CASE");
        _unitOfWork.Verify(x => x.RollbackTransactionAsync(It.IsAny<CancellationToken>()), Times.Once);
        _candidates.Verify(x => x.Update(It.IsAny<Candidate>()), Times.Never);
    }

    [Fact]
    public async Task Resolve_WithSameIdempotencyKey_ReturnsReplayWithoutApplyingAgain()
    {
        var fixture = CreateFixture();
        fixture.DuplicateCase.Status = "MERGED";
        fixture.DuplicateCase.Resolution = "MERGED";
        fixture.DuplicateCase.CanonicalCandidateId = fixture.CandidateA.CandidateId;
        fixture.DuplicateCase.ResolutionIdempotencyKey = "resolve-1";
        _duplicates.Setup(x => x.GetByIdForUpdateAsync(
                fixture.DuplicateCase.DuplicateCaseId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(fixture.DuplicateCase);

        var response = await CreateHandler().Handle(CreateCommand(fixture), CancellationToken.None);

        response.IdempotentReplay.Should().BeTrue();
        response.Status.Should().Be("MERGED");
        _candidates.Verify(x => x.Update(It.IsAny<Candidate>()), Times.Never);
        _unitOfWork.Verify(x => x.CommitTransactionAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Dismiss_ReturnsAllHeldSubmissionsForFinalization()
    {
        var fixture = CreateFixture();
        var heldA = CreateHeldSubmission(fixture.CandidateA, fixture.Job, DateTime.UtcNow.AddMinutes(-2));
        var heldB = CreateHeldSubmission(fixture.CandidateB, fixture.Job, DateTime.UtcNow.AddMinutes(-1));
        _duplicates.Setup(x => x.GetByIdForUpdateAsync(
                fixture.DuplicateCase.DuplicateCaseId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(fixture.DuplicateCase);
        _duplicates.Setup(x => x.GetRelatedSubmissionsForUpdateAsync(
                fixture.CandidateA.CandidateId,
                fixture.CandidateB.CandidateId,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync([heldA, heldB]);
        SetupAcceptedFinalization(heldA);
        SetupAcceptedFinalization(heldB);

        var response = await CreateHandler().Handle(
            CreateCommand(fixture) with { Decision = "DISMISS" }, CancellationToken.None);

        response.Status.Should().Be("DISMISSED");
        response.Resolution.Should().Be("NOT_DUPLICATE");
        response.PendingFinalizationSubmissionIds.Should().BeEmpty();
        response.FinalizationResults.Should().HaveCount(2);
    }

    [Fact]
    public void Validator_RejectsUnsupportedDecisionAndIncompleteSafetyFields()
    {
        var validator = new ResolveCandidateDuplicateCaseCommandValidator();
        var command = new ResolveCandidateDuplicateCaseCommand(
            Guid.Empty, Guid.Empty, "AUTO_MERGE", "short", Guid.Empty, "");

        var result = validator.TestValidate(command);

        result.ShouldHaveValidationErrorFor(x => x.DuplicateCaseId);
        result.ShouldHaveValidationErrorFor(x => x.AdminUserId);
        result.ShouldHaveValidationErrorFor(x => x.Decision);
        result.ShouldHaveValidationErrorFor(x => x.Reason);
        result.ShouldHaveValidationErrorFor(x => x.ConcurrencyToken);
        result.ShouldHaveValidationErrorFor(x => x.IdempotencyKey);
    }

    private ResolveCandidateDuplicateCaseCommandHandler CreateHandler() => new(
        _duplicates.Object,
        _candidates.Object,
        _submissions.Object,
        _applications.Object,
        _attributions.Object,
        _notifications.Object,
        _audit.Object,
        _unitOfWork.Object,
        _finalizer.Object);

    private void SetupAcceptedFinalization(Submission submission) =>
        _finalizer.Setup(x => x.FinalizeAsync(
                submission,
                It.IsAny<Guid>(),
                It.IsAny<Guid>(),
                It.IsAny<DateTime>(),
                It.IsAny<CancellationToken>()))
            .Callback(() => submission.Status = "ACCEPTED")
            .ReturnsAsync(new IdentityReviewFinalizationResult(
                submission.SubmissionId,
                "ACCEPTED",
                Guid.NewGuid(),
                AiStatus: "PENDING"));

    private void SetupLocks(
        Fixture fixture,
        IReadOnlyList<Submission> submissions,
        IReadOnlyList<HRConnect.Domain.Entities.Application> applications)
    {
        _duplicates.Setup(x => x.GetByIdForUpdateAsync(
                fixture.DuplicateCase.DuplicateCaseId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(fixture.DuplicateCase);
        _duplicates.Setup(x => x.GetCandidatesForUpdateAsync(
                fixture.CandidateA.CandidateId,
                fixture.CandidateB.CandidateId,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync([fixture.CandidateA, fixture.CandidateB]);
        _duplicates.Setup(x => x.GetRelatedSubmissionsForUpdateAsync(
                fixture.CandidateA.CandidateId,
                fixture.CandidateB.CandidateId,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(submissions);
        _duplicates.Setup(x => x.GetCandidateApplicationsForUpdateAsync(
                fixture.CandidateA.CandidateId,
                fixture.CandidateB.CandidateId,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(applications);
    }

    private static ResolveCandidateDuplicateCaseCommand CreateCommand(Fixture fixture) => new(
        fixture.DuplicateCase.DuplicateCaseId,
        Guid.NewGuid(),
        "MERGE",
        "Đã đối chiếu đủ bằng chứng danh tính.",
        fixture.DuplicateCase.ConcurrencyToken,
        "resolve-1");

    private static Submission CreateHeldSubmission(Candidate candidate, Job job, DateTime respondedAt)
    {
        var submission = new Submission
        {
            SubmissionId = Guid.NewGuid(),
            CandidateId = candidate.CandidateId,
            Candidate = candidate,
            JobId = job.JobId,
            Job = job,
            CvId = Guid.NewGuid(),
            SubmittedBy = Guid.NewGuid(),
            Source = "AFFILIATE",
            Status = "PENDING_IDENTITY_REVIEW",
            SubmittedAt = respondedAt.AddMinutes(-10),
            UpdatedAt = respondedAt
        };
        submission.Consent = new SubmissionConsent
        {
            SubmissionId = submission.SubmissionId,
            Submission = submission,
            Status = "CONFIRMED",
            RespondedAt = respondedAt
        };
        return submission;
    }

    [Fact]
    public async Task Merge_WhenAcceptedWinnerExists_BlocksPendingConsentDuplicateAndCancelsConsent()
    {
        var fixture = CreateFixture();
        var accepted = CreateHeldSubmission(fixture.CandidateA, fixture.Job, DateTime.UtcNow.AddMinutes(-5));
        accepted.Status = "ACCEPTED";
        var acceptedApplication = CreateApplication(accepted);
        accepted.Applications.Add(acceptedApplication);

        var pendingConsent = CreateHeldSubmission(fixture.CandidateB, fixture.Job, DateTime.UtcNow.AddMinutes(-1));
        pendingConsent.Status = "PENDING_CONSENT";
        pendingConsent.Consent!.Status = "PENDING";
        pendingConsent.Consent.RespondedAt = null;

        SetupLocks(fixture, [accepted, pendingConsent], [acceptedApplication]);

        var response = await CreateHandler().Handle(CreateCommand(fixture), CancellationToken.None);

        response.Status.Should().Be("MERGED");
        pendingConsent.Status.Should().Be("BLOCKED_DUPLICATE");
        pendingConsent.DuplicateOfSubmissionId.Should().Be(accepted.SubmissionId);
        pendingConsent.Note.Should().Be("Hồ sơ ứng viên trùng danh tính và đã được quản trị viên hợp nhất về hồ sơ đã nộp trước đó.");
        pendingConsent.Consent!.Status.Should().Be("CANCELLED");
        pendingConsent.Consent.RespondedAt.Should().NotBeNull();
        _unitOfWork.Verify(x => x.CommitTransactionAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Merge_WhenNoConfirmedSubmissionExists_MovesPendingConsentFromSourceToCanonical()
    {
        var fixture = CreateFixture();
        fixture.CandidateA.UserId = Guid.NewGuid();
        var pendingFromSource = CreateHeldSubmission(fixture.CandidateB, fixture.Job, DateTime.UtcNow.AddMinutes(-1));
        pendingFromSource.Status = "PENDING_CONSENT";
        pendingFromSource.Consent!.Status = "PENDING";
        pendingFromSource.Consent.RespondedAt = null;

        SetupLocks(fixture, [pendingFromSource], Array.Empty<HRConnect.Domain.Entities.Application>());

        var response = await CreateHandler().Handle(CreateCommand(fixture), CancellationToken.None);

        response.Status.Should().Be("MERGED");
        response.CanonicalCandidateId.Should().Be(fixture.CandidateA.CandidateId);
        pendingFromSource.Status.Should().Be("PENDING_CONSENT");
        pendingFromSource.CandidateId.Should().Be(fixture.CandidateA.CandidateId);
        pendingFromSource.Consent!.Status.Should().Be("PENDING");
        _notifications.Verify(x => x.AddAsync(It.Is<Notification>(notification =>
            notification.UserId == pendingFromSource.SubmittedBy &&
            notification.NotificationType == "ACCOUNT" &&
            notification.RelatedEntityType == "SUBMISSION" &&
            notification.RelatedEntityId == pendingFromSource.SubmissionId),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Dismiss_WhenAffiliateSubmissionIsPendingConsent_NotifiesAffiliateForRealtimeRefresh()
    {
        var fixture = CreateFixture();
        var pending = CreateHeldSubmission(fixture.CandidateB, fixture.Job, DateTime.UtcNow.AddMinutes(-1));
        pending.Status = "PENDING_CONSENT";
        pending.Consent!.Status = "PENDING";
        pending.Consent.RespondedAt = null;
        fixture.DuplicateCase.SubmissionId = pending.SubmissionId;
        _duplicates.Setup(x => x.GetByIdForUpdateAsync(
                fixture.DuplicateCase.DuplicateCaseId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(fixture.DuplicateCase);
        _duplicates.Setup(x => x.GetRelatedSubmissionsForUpdateAsync(
                fixture.CandidateA.CandidateId,
                fixture.CandidateB.CandidateId,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync([pending]);

        var response = await CreateHandler().Handle(
            CreateCommand(fixture) with { Decision = "DISMISS" }, CancellationToken.None);

        response.Status.Should().Be("DISMISSED");
        response.Resolution.Should().Be("NOT_DUPLICATE");
        _notifications.Verify(x => x.AddAsync(It.Is<Notification>(notification =>
            notification.UserId == pending.SubmittedBy &&
            notification.NotificationType == "ACCOUNT" &&
            notification.RelatedEntityType == "SUBMISSION" &&
            notification.RelatedEntityId == pending.SubmissionId &&
            notification.Metadata.Contains($"/affiliate/submissions/{pending.SubmissionId}")),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    private static HRConnect.Domain.Entities.Application CreateApplication(Submission submission) => new()
    {
        ApplicationId = Guid.NewGuid(),
        CandidateId = submission.CandidateId,
        JobId = submission.JobId,
        AcceptedSubmissionId = submission.SubmissionId,
        Status = "SUBMITTED",
        CurrentStage = "SUBMITTED",
        AppliedAt = submission.SubmittedAt,
        UpdatedAt = submission.SubmittedAt
    };

    private static Attribution CreateAttribution(
        HRConnect.Domain.Entities.Application application,
        Submission submission) => new()
    {
        AttributionId = Guid.NewGuid(),
        ApplicationId = application.ApplicationId,
        AffiliateId = Guid.NewGuid(),
        WinningSubmissionId = submission.SubmissionId,
        WinningSubmission = submission,
        AttributionRule = "CANDIDATE_CONSENT_THEN_FIRST_ACCEPTED",
        Status = "ACTIVE",
        EstablishedAt = submission.SubmittedAt,
        UpdatedAt = submission.SubmittedAt
    };

    private static Fixture CreateFixture()
    {
        var company = new Company { CompanyId = Guid.NewGuid(), CompanyName = "Example Co" };
        var job = new Job
        {
            JobId = Guid.NewGuid(),
            CompanyId = company.CompanyId,
            Company = company,
            Title = "Backend Developer",
            Status = "ACTIVE"
        };
        var first = new Candidate
        {
            CandidateId = Guid.NewGuid(),
            FullName = "Candidate A",
            Status = "ACTIVE",
            ProfileVisibility = "PRIVATE",
            CreatedAt = DateTime.UtcNow.AddDays(-2)
        };
        var second = new Candidate
        {
            CandidateId = Guid.NewGuid(),
            FullName = "Candidate B",
            Status = "ACTIVE",
            ProfileVisibility = "PRIVATE",
            CreatedAt = DateTime.UtcNow.AddDays(-1)
        };
        var ordered = string.CompareOrdinal(first.CandidateId.ToString("N"), second.CandidateId.ToString("N")) <= 0
            ? (first, second)
            : (second, first);
        var duplicateCase = new CandidateDuplicateCase
        {
            DuplicateCaseId = Guid.NewGuid(),
            CandidateAId = ordered.Item1.CandidateId,
            CandidateA = ordered.Item1,
            CandidateBId = ordered.Item2.CandidateId,
            CandidateB = ordered.Item2,
            JobId = job.JobId,
            Job = job,
            RiskLevel = "HIGH",
            Status = "AWAITING_CANDIDATE",
            ConcurrencyToken = Guid.NewGuid(),
            IdempotencyKey = Guid.NewGuid().ToString("N"),
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        return new Fixture(ordered.Item1, ordered.Item2, job, duplicateCase);
    }

    private sealed record Fixture(
        Candidate CandidateA,
        Candidate CandidateB,
        Job Job,
        CandidateDuplicateCase DuplicateCase);
}
