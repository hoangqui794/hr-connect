using FluentAssertions;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Features.Finance.Queries;
using HRConnect.Application.Features.Jobs.Common;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using Moq;
using Xunit;

namespace HRConnect.UnitTests.Features.Finance;

public sealed class JobFinanceLedgerTests
{
    private readonly Mock<IFinanceRepository> _financeRepository = new();

    private JobFinanceLedgerQueryHandlers Handler() => new(_financeRepository.Object);

    [Fact]
    public async Task Headhunt_job_computes_net_balance_and_chronological_running_balance()
    {
        var company = new Company { CompanyId = Guid.NewGuid(), CompanyName = "TechCorp" };
        var job = MakeJob(company, "Senior Backend", ServiceTypeCodes.HeadhuntCod);
        var candidate = new Candidate { CandidateId = Guid.NewGuid(), FullName = "Nguyễn Văn An" };
        var app = new HRConnect.Domain.Entities.Application { ApplicationId = Guid.NewGuid(), JobId = job.JobId, Job = job, Candidate = candidate };
        var placement = new Placement { PlacementId = Guid.NewGuid(), ApplicationId = app.ApplicationId, Application = app };

        var feePaidAt = new DateTime(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc);
        var fee = new ServiceFee
        {
            ServiceFeeId = Guid.NewGuid(),
            PlacementId = placement.PlacementId,
            Placement = placement,
            CompanyId = company.CompanyId,
            Kind = ServiceFeeKinds.Placement,
            Amount = 30_000_000m,
            CurrencyCode = "VND",
            Status = ServiceFeeStates.Paid,
            PaidAt = feePaidAt,
            PaymentReference = "VNPAY-123456",
            UpdatedAt = feePaidAt,
        };
        placement.ServiceFee = fee;

        var commission = MakeCommission("Affiliate A", candidate, placement, null, 13_500_000m, CommissionStates.Paid);
        var payoutPaidAt = new DateTime(2026, 12, 5, 10, 0, 0, DateTimeKind.Utc);
        var payout = new Payout
        {
            PayoutId = Guid.NewGuid(),
            CommissionId = commission.CommissionId,
            Commission = commission,
            Amount = 13_500_000m,
            Status = PayoutStates.Completed,
            PayoutDate = payoutPaidAt,
            Method = "Chuyển khoản",
            TransactionReference = "VCB-999",
            UpdatedAt = payoutPaidAt,
        };

        var raw = new JobFinanceLedgerRawData(
            new[] { job },
            new[] { fee },
            Array.Empty<JobPostingFee>(),
            new[] { commission },
            new[] { payout });

        _financeRepository
            .Setup(r => r.GetJobFinanceLedgerDataAsync(It.IsAny<Guid?>(), null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(raw);

        var list = await Handler().Handle(new GetJobFinanceLedgersQuery(), default);
        list.Items.Should().ContainSingle();
        var item = list.Items[0];
        item.CollectedAmount.Should().Be(30_000_000m);
        item.AffiliatePaidAmount.Should().Be(13_500_000m);
        item.ClientRefundedAmount.Should().Be(0m);
        item.NetPlatformBalance.Should().Be(16_500_000m);

        list.Summaries.Should().ContainSingle(s => s.CurrencyCode == "VND" && s.NetPlatformBalance == 16_500_000m);

        var detail = await Handler().Handle(new GetJobFinanceLedgerDetailQuery(job.JobId), default);
        detail.Transactions.Should().HaveCount(2);
        detail.Transactions[0].Direction.Should().Be("IN");
        detail.Transactions[0].Channel.Should().Be("VNPay");
        detail.Transactions[0].RunningBalance.Should().Be(30_000_000m);
        detail.Transactions[1].Direction.Should().Be("OUT_AFFILIATE");
        detail.Transactions[1].CounterpartyName.Should().Be("Affiliate A");
        detail.Transactions[1].RunningBalance.Should().Be(16_500_000m);
    }

    [Fact]
    public async Task CvSourcing_job_with_two_affiliates_computes_net_balance_across_deposit_settlement_and_payouts()
    {
        var company = new Company { CompanyId = Guid.NewGuid(), CompanyName = "Client2" };
        var job = MakeJob(company, "Sales Executive", ServiceTypeCodes.CvSourcing);

        var t1 = new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc);
        var t2 = new DateTime(2026, 12, 2, 8, 0, 0, DateTimeKind.Utc);
        var t3 = new DateTime(2026, 12, 3, 8, 0, 0, DateTimeKind.Utc);
        var t4 = new DateTime(2026, 12, 4, 8, 0, 0, DateTimeKind.Utc);

        var deposit = new ServiceFee
        {
            ServiceFeeId = Guid.NewGuid(), JobId = job.JobId, CompanyId = company.CompanyId,
            Kind = ServiceFeeKinds.Deposit, Amount = 600_000m, CurrencyCode = "VND",
            Status = ServiceFeeStates.Paid, PaidAt = t1, PaymentReference = "VNPAY-DEP", UpdatedAt = t1,
        };
        var settlement = new ServiceFee
        {
            ServiceFeeId = Guid.NewGuid(), JobId = job.JobId, CompanyId = company.CompanyId,
            Kind = ServiceFeeKinds.Settlement, Amount = 600_000m, CurrencyCode = "VND",
            Status = ServiceFeeStates.Paid, PaidAt = t2, PaymentReference = "VNPAY-SET", UpdatedAt = t2,
        };

        var d1 = new SourcingDelivery { DeliveryId = Guid.NewGuid(), JobId = job.JobId, Application = new HRConnect.Domain.Entities.Application { Candidate = new Candidate { FullName = "CV 1" } } };
        var d2 = new SourcingDelivery { DeliveryId = Guid.NewGuid(), JobId = job.JobId, Application = new HRConnect.Domain.Entities.Application { Candidate = new Candidate { FullName = "CV 2" } } };

        var commA = MakeCommission("Affiliate A", null, null, d1, 360_000m, CommissionStates.Paid);
        var commB = MakeCommission("Affiliate B", null, null, d2, 360_000m, CommissionStates.Paid);

        var payoutA = new Payout { PayoutId = Guid.NewGuid(), CommissionId = commA.CommissionId, Commission = commA, Amount = 360_000m, Status = PayoutStates.Completed, PayoutDate = t3, TransactionReference = "VCB-A", UpdatedAt = t3 };
        var payoutB = new Payout { PayoutId = Guid.NewGuid(), CommissionId = commB.CommissionId, Commission = commB, Amount = 360_000m, Status = PayoutStates.Completed, PayoutDate = t4, TransactionReference = "VCB-B", UpdatedAt = t4 };

        var raw = new JobFinanceLedgerRawData(
            new[] { job },
            new[] { deposit, settlement },
            Array.Empty<JobPostingFee>(),
            new[] { commA, commB },
            new[] { payoutA, payoutB });

        _financeRepository
            .Setup(r => r.GetJobFinanceLedgerDataAsync(It.IsAny<Guid?>(), null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(raw);

        var detail = await Handler().Handle(new GetJobFinanceLedgerDetailQuery(job.JobId), default);
        detail.Job.CollectedAmount.Should().Be(1_200_000m);
        detail.Job.AffiliatePaidAmount.Should().Be(720_000m);
        detail.Job.NetPlatformBalance.Should().Be(480_000m);
        detail.Transactions.Select(t => t.RunningBalance).Should().Equal(600_000m, 1_200_000m, 840_000m, 480_000m);
    }

    [Fact]
    public async Task Refund_and_posting_fee_jobs_are_included_and_pending_items_do_not_change_net_balance()
    {
        var company = new Company { CompanyId = Guid.NewGuid(), CompanyName = "BetaCo" };
        var sourcingJob = MakeJob(company, "QA Engineer", ServiceTypeCodes.CvSourcing);
        var postingJob = MakeJob(company, "Frontend Dev", ServiceTypeCodes.CvApplication);

        var t1 = new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc);
        var t2 = new DateTime(2026, 12, 2, 8, 0, 0, DateTimeKind.Utc);

        var deposit = new ServiceFee
        {
            ServiceFeeId = Guid.NewGuid(), JobId = sourcingJob.JobId, CompanyId = company.CompanyId,
            Kind = ServiceFeeKinds.Deposit, Amount = 1_000_000m, CurrencyCode = "VND",
            Status = ServiceFeeStates.Paid, PaidAt = t1, UpdatedAt = t1,
        };
        var creditPaid = new ServiceFee
        {
            ServiceFeeId = Guid.NewGuid(), JobId = sourcingJob.JobId, CompanyId = company.CompanyId,
            Kind = ServiceFeeKinds.Credit, Amount = 400_000m, CurrencyCode = "VND",
            Status = ServiceFeeStates.Paid, PaidAt = t2, UpdatedAt = t2,
        };
        var pendingFee = new ServiceFee
        {
            ServiceFeeId = Guid.NewGuid(), JobId = sourcingJob.JobId, CompanyId = company.CompanyId,
            Kind = ServiceFeeKinds.Settlement, Amount = 500_000m, CurrencyCode = "VND",
            Status = ServiceFeeStates.Pending, DueDate = new DateOnly(2026, 12, 20), UpdatedAt = t2,
        };

        var d1 = new SourcingDelivery { DeliveryId = Guid.NewGuid(), JobId = sourcingJob.JobId };
        var earnedComm = MakeCommission("Affiliate C", null, null, d1, 300_000m, CommissionStates.Earned);

        var postingFee = new JobPostingFee
        {
            PostingFeeId = Guid.NewGuid(), JobId = postingJob.JobId, CompanyId = company.CompanyId,
            Amount = 500_000m, CurrencyCode = "VND", Status = "PAID", PaidAt = t1, PaymentReference = "VNPAY-PF", UpdatedAt = t1,
            Package = new JobPostingPackage { PackageId = Guid.NewGuid(), Name = "Gói Pro" },
        };

        var raw = new JobFinanceLedgerRawData(
            new[] { sourcingJob, postingJob },
            new[] { deposit, creditPaid, pendingFee },
            new[] { postingFee },
            new[] { earnedComm },
            Array.Empty<Payout>());

        _financeRepository
            .Setup(r => r.GetJobFinanceLedgerDataAsync(It.IsAny<Guid?>(), null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(raw);

        var list = await Handler().Handle(new GetJobFinanceLedgersQuery(), default);
        list.Items.Should().HaveCount(2);

        var ss = list.Items.Single(i => i.JobId == sourcingJob.JobId);
        ss.CollectedAmount.Should().Be(1_000_000m);
        ss.ClientRefundedAmount.Should().Be(400_000m);
        ss.NetPlatformBalance.Should().Be(600_000m);
        ss.PendingCollectAmount.Should().Be(500_000m);
        ss.PendingAffiliatePayoutAmount.Should().Be(300_000m);

        var ap = list.Items.Single(i => i.JobId == postingJob.JobId);
        ap.CollectedAmount.Should().Be(500_000m);
        ap.NetPlatformBalance.Should().Be(500_000m);
    }

    [Fact]
    public async Task Detail_query_throws_not_found_when_job_missing()
    {
        _financeRepository
            .Setup(r => r.GetJobFinanceLedgerDataAsync(It.IsAny<Guid?>(), null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new JobFinanceLedgerRawData(
                Array.Empty<Job>(), Array.Empty<ServiceFee>(), Array.Empty<JobPostingFee>(),
                Array.Empty<Commission>(), Array.Empty<Payout>()));

        var act = () => Handler().Handle(new GetJobFinanceLedgerDetailQuery(Guid.NewGuid()), default);
        await act.Should().ThrowAsync<NotFoundException>();
    }

    private static Job MakeJob(Company company, string title, string serviceTypeCode) => new()
    {
        JobId = Guid.NewGuid(),
        CompanyId = company.CompanyId,
        Company = company,
        Title = title,
        Status = JobStatuses.Active,
        CurrencyCode = "VND",
        ServiceTypeId = Guid.NewGuid(),
        ServiceType = new ServiceType { ServiceTypeId = Guid.NewGuid(), Code = serviceTypeCode, Name = serviceTypeCode },
    };

    private static Commission MakeCommission(
        string affiliateName,
        Candidate? candidate,
        Placement? placement,
        SourcingDelivery? delivery,
        decimal amount,
        string status) => new()
        {
            CommissionId = Guid.NewGuid(),
            PlacementId = placement?.PlacementId,
            Placement = placement,
            SourcingDeliveryId = delivery?.DeliveryId,
            SourcingDelivery = delivery,
            Amount = amount,
            Status = status,
            AttributionId = Guid.NewGuid(),
            Attribution = new Attribution
            {
                AttributionId = Guid.NewGuid(),
                Affiliate = new AffiliateProfile
                {
                    AffiliateId = Guid.NewGuid(),
                    DisplayName = affiliateName,
                    User = new AppUser { UserId = Guid.NewGuid(), DisplayName = affiliateName, Email = "aff@example.com" },
                },
            },
            UpdatedAt = DateTime.UtcNow,
        };
}
