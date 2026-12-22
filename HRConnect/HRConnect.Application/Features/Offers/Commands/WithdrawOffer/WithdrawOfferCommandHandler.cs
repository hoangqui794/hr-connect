using System;
using System.Threading;
using System.Threading.Tasks;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Features.Candidates.Common;
using HRConnect.Application.Features.Recruitment.Common;
using HRConnect.Domain.Constants;
using HRConnect.Domain.Entities;
using MediatR;
using Microsoft.Extensions.Logging;

namespace HRConnect.Application.Features.Offers.Commands.WithdrawOffer;

public class WithdrawOfferCommandHandler : IRequestHandler<WithdrawOfferCommand, WithdrawOfferResponse>
{
    private readonly IOfferRepository _offerRepository;
    private readonly IApplicationRepository _applicationRepository;
    private readonly ICompanyUserRepository _companyUserRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<WithdrawOfferCommandHandler> _logger;
    private readonly IAuditLogService _auditLogService;
    private readonly INotificationRepository? _notificationRepository;
    private readonly ICandidateRecruitmentDeliveryService? _candidateDeliveryService;

    public WithdrawOfferCommandHandler(
        IOfferRepository offerRepository,
        IApplicationRepository applicationRepository,
        ICompanyUserRepository companyUserRepository,
        IUnitOfWork unitOfWork,
        ILogger<WithdrawOfferCommandHandler> logger,
        IAuditLogService auditLogService,
        INotificationRepository? notificationRepository = null,
        ICandidateRecruitmentDeliveryService? candidateDeliveryService = null)
    {
        _offerRepository = offerRepository;
        _applicationRepository = applicationRepository;
        _companyUserRepository = companyUserRepository;
        _unitOfWork = unitOfWork;
        _logger = logger;
        _auditLogService = auditLogService;
        _notificationRepository = notificationRepository;
        _candidateDeliveryService = candidateDeliveryService;
    }

    public async Task<WithdrawOfferResponse> Handle(WithdrawOfferCommand request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            throw new BadRequestException("Vui lòng cung cấp lý do thu hồi offer.");
        }

        var offer = await _offerRepository.GetByIdWithApplicationAsync(request.OfferId, cancellationToken);
        if (offer == null)
        {
            _logger.LogWarning("Không tìm thấy lời mời nhận việc {OfferId}.", request.OfferId);
            throw new NotFoundException("Không tìm thấy lời mời nhận việc.");
        }

        Mf04ConcurrencyGuard.EnsureMatches(request.ConcurrencyToken, offer.ConcurrencyToken, "offer");

        if (offer.Status == OfferStates.Accepted)
        {
            _logger.LogWarning("Offer {OfferId} đã được chấp nhận, không thể thu hồi.", offer.OfferId);
            throw new BadRequestException("Không thể thu hồi offer đã được ứng viên chấp nhận.");
        }

        if (offer.Status is not (OfferStates.Draft or OfferStates.Sent))
        {
            _logger.LogWarning("Offer {OfferId} đang ở trạng thái {Status}, không thể thu hồi.",
                offer.OfferId, offer.Status);
            throw new BadRequestException($"Không thể thu hồi offer đang ở trạng thái {offer.Status}.");
        }

        if (request.IsClientCompanyUser)
        {
            var companyUser = await _companyUserRepository.GetByUserIdAsync(request.CurrentUserId, cancellationToken);
            if (!HRConnect.Application.Features.Recruitment.Common.CompanyMembershipPolicy.IsActive(companyUser))
            {
                _logger.LogWarning("Tài khoản {UserId} không thuộc doanh nghiệp nào.", request.CurrentUserId);
                throw new ForbiddenException("Tài khoản không thuộc doanh nghiệp nào.");
            }

            if (offer.Application?.Job?.CompanyId != companyUser.CompanyId)
            {
                _logger.LogWarning("User {UserId} thuộc công ty {CompanyId} cố thu hồi offer cho job của công ty {JobCompanyId}.",
                    request.CurrentUserId, companyUser.CompanyId, offer.Application?.Job?.CompanyId);
                throw new ForbiddenException("Bạn không có quyền thu hồi offer của doanh nghiệp khác.");
            }
        }
        else
        {
            _logger.LogWarning("User {UserId} không có quyền thu hồi offer.", request.CurrentUserId);
            throw new ForbiddenException("Bạn không có quyền thu hồi offer.");
        }

        var oldOfferStatus = offer.Status;
        var now = DateTime.UtcNow;
        var trimmedReason = request.Reason.Trim();

        offer.Status = OfferStates.Withdrawn;
        offer.DeclineReason = trimmedReason;
        offer.UpdatedAt = now;
        offer.ConcurrencyToken = Guid.NewGuid();

        var application = offer.Application;
        var oldApplicationStatus = application?.Status;
        if (application != null)
        {
            var oldStatus = application.Status;
            application.Status = "OFFER_PENDING";
            application.StatusReason = $"Thu hồi offer phiên bản {offer.OfferVersion}. Lý do: {trimmedReason}";
            application.UpdatedAt = now;
            application.ConcurrencyToken = Guid.NewGuid();

            application.ApplicationStatusHistories.Add(new ApplicationStatusHistory
            {
                ApplicationStatusHistoryId = Guid.NewGuid(),
                ApplicationId = application.ApplicationId,
                OldStatus = oldStatus,
                NewStatus = "OFFER_PENDING",
                ChangedBy = request.CurrentUserId,
                ChangedAt = now,
                Reason = $"Thu hồi offer phiên bản {offer.OfferVersion}: {trimmedReason}"
            });

            _applicationRepository.Update(application);
        }

        _offerRepository.Update(offer);
        await _auditLogService.AddAsync(new AuditEntry
        {
            Action = AuditActions.OfferWithdrawn,
            EntityType = "OFFER",
            EntityId = offer.OfferId,
            ActorUserId = request.CurrentUserId,
            OldValues = new { status = oldOfferStatus },
            NewValues = new
            {
                applicationId = offer.ApplicationId,
                offerVersion = offer.OfferVersion,
                status = offer.Status,
                hasReason = true
            }
        }, cancellationToken);
        if (application != null && oldApplicationStatus != application.Status)
        {
            await _auditLogService.AddAsync(new AuditEntry
            {
                Action = AuditActions.ApplicationStatusChanged,
                EntityType = "APPLICATION",
                EntityId = application.ApplicationId,
                ActorUserId = request.CurrentUserId,
                OldValues = new { status = oldApplicationStatus },
                NewValues = new { status = application.Status, sourceAction = AuditActions.OfferWithdrawn }
            }, cancellationToken);
        }

        CandidateRecruitmentDeliveryOutcome? deliveryOutcome = null;
        if (_candidateDeliveryService != null)
        {
            deliveryOutcome = await _candidateDeliveryService.DeliverOfferAsync(
                offer,
                OfferCandidateDeliveryEvent.Withdrawn,
                trimmedReason,
                now,
                cancellationToken: cancellationToken);
        }
        else if (_notificationRepository != null && CandidateOwnershipPolicy.ResolveEffectiveUserId(offer.Application?.Candidate) is { } candidateUserId)
        {
            var companyName = offer.Application?.Job?.Company?.CompanyName;
            var jobTitle = offer.Application?.Job?.Title;
            await _notificationRepository.AddAsync(new Notification
            {
                NotificationId = Guid.NewGuid(),
                UserId = candidateUserId,
                NotificationType = "OFFER",
                Title = "Lời mời nhận việc đã bị thu hồi",
                Message = string.IsNullOrWhiteSpace(companyName)
                    ? $"Lời mời nhận việc cho vị trí {jobTitle} đã bị thu hồi."
                    : $"Lời mời nhận việc từ {companyName} cho vị trí {jobTitle} đã bị thu hồi.",
                RelatedEntityType = "OFFER",
                RelatedEntityId = offer.OfferId,
                Metadata = System.Text.Json.JsonSerializer.Serialize(new
                {
                    applicationId = offer.ApplicationId,
                    offerId = offer.OfferId,
                    offerVersion = offer.OfferVersion,
                    reason = trimmedReason
                }),
                IsRead = false,
                CreatedAt = now
            }, cancellationToken);
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        _logger.LogInformation("Đã thu hồi thành công offer {OfferId} phiên bản {Version}.",
            offer.OfferId, offer.OfferVersion);

        return new WithdrawOfferResponse(
            offer.OfferId,
            offer.ApplicationId,
            offer.OfferVersion,
            offer.Status,
            trimmedReason,
            application?.Status ?? "OFFER_PENDING",
            offer.ConcurrencyToken,
            offer.UpdatedAt,
            deliveryOutcome is null ? null : deliveryOutcome.Channel.ToApiValue()
        );
    }
}
