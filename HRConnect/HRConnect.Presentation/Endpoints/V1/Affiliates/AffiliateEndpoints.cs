using System.Security.Claims;
using FluentValidation;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Features.Affiliates.Commands.UpdateAffiliateBankAccount;
using HRConnect.Application.Features.Affiliates.Commands.UpdateAffiliateProfile;
using HRConnect.Application.Features.Affiliates.Queries.GetAffiliateBankAccount;
using HRConnect.Application.Features.Affiliates.Queries.GetAffiliateLeaderboard;
using HRConnect.Application.Features.Affiliates.Queries.GetAffiliatePerformance;
using HRConnect.Application.Features.Affiliates.Queries.GetAffiliateProfile;
using HRConnect.Application.Features.Affiliates.Queries.GetAffiliateReferralProgress;
using MediatR;
using Microsoft.AspNetCore.Mvc;
using HRConnect.Presentation.Authorization;

namespace HRConnect.Presentation.Endpoints.V1.Affiliates;

public static class AffiliateEndpoints
{
    public static IEndpointRouteBuilder MapAffiliateEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/v1/affiliates/profile")
                       .WithTags("Affiliate Profile")
                       .RequireAuthorization();

        // 1. GET /api/v1/affiliates/profile/me - Xem hồ sơ đối tác tuyển dụng
        group.MapGet("/me", async (
            ClaimsPrincipal user,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null)
            {
                return Results.Unauthorized();
            }

            try
            {
                var result = await sender.Send(new GetAffiliateProfileQuery(userId.Value), cancellationToken);
                return Results.Ok(result);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
            catch (Exception ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: 500);
            }
        })
        .WithName("GetAffiliateProfile")
        .WithSummary("Xem thông tin hồ sơ đối tác tuyển dụng hiện tại")
        .WithDescription("Lấy toàn bộ thông tin chi tiết hồ sơ đối tác tuyển dụng (Affiliate) của người dùng đang đăng nhập dựa trên JWT Bearer Token.")
        .Produces<AffiliateProfileResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status404NotFound)
        .Produces(StatusCodes.Status500InternalServerError);

        // 2. PUT /api/v1/affiliates/profile/me - Cập nhật hồ sơ đối tác tuyển dụng
        group.MapPut("/me", async (
            ClaimsPrincipal user,
            [FromBody] UpdateAffiliateProfileCommand command,
            [FromServices] ISender sender,
            [FromServices] IValidator<UpdateAffiliateProfileCommand> validator,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null)
            {
                return Results.Unauthorized();
            }

            command.UserId = userId.Value;

            var validationResult = await validator.ValidateAsync(command, cancellationToken);
            if (!validationResult.IsValid)
            {
                return Results.BadRequest(new
                {
                    success = false,
                    message = "Dữ liệu cập nhật hồ sơ không hợp lệ.",
                    errors = validationResult.Errors
                        .GroupBy(e => e.PropertyName)
                        .ToDictionary(g => g.Key, g => g.Select(e => e.ErrorMessage).ToArray())
                });
            }

            try
            {
                var result = await sender.Send(command, cancellationToken);
                return Results.Ok(result);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
            catch (BadRequestException ex)
            {
                return Results.BadRequest(new { success = false, message = ex.Message });
            }
            catch (Exception ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: 500);
            }
        })
        .WithName("UpdateAffiliateProfile")
        .WithSummary("Cập nhật thông tin hồ sơ đối tác tuyển dụng")
        .WithDescription("Cập nhật thông tin hồ sơ cá nhân hoặc doanh nghiệp của đối tác tuyển dụng (tên hiển thị, người liên hệ, số điện thoại, địa chỉ, mã số thuế). Tự động đồng bộ tên và số điện thoại sang tài khoản người dùng.")
        .Produces<UpdateAffiliateProfileResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status400BadRequest)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status404NotFound)
        .Produces(StatusCodes.Status500InternalServerError);

        // 3. GET /api/v1/affiliates/profile/me/performance - Xem thống kê hiệu suất tuyển dụng
        group.MapGet("/me/performance", async (
            [FromQuery] string? period,
            ClaimsPrincipal user,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            if (!PermissionAuthorization.HasPermission(user, "affiliate.performance.view_own"))
            {
                return Results.Forbid();
            }

            var userId = GetUserIdFromClaims(user);
            if (userId == null)
            {
                return Results.Unauthorized();
            }

            try
            {
                var result = await sender.Send(new GetAffiliatePerformanceQuery(userId.Value, period), cancellationToken);
                return Results.Ok(result);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
            catch (Exception ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: 500);
            }
        })
        .WithName("GetAffiliatePerformance")
        .WithSummary("Xem thống kê hiệu suất tuyển dụng của đối tác (kỳ hiện tại và lịch sử)")
        .WithDescription("Quyền affiliate.performance.view_own. Lấy các chỉ số thống kê hiệu suất tuyển dụng theo kỳ (MONTH, QUARTER, YEAR) của đối tác tuyển dụng kèm lịch sử.")
        .Produces<AffiliatePerformanceResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status403Forbidden)
        .Produces(StatusCodes.Status404NotFound)
        .Produces(StatusCodes.Status500InternalServerError);

        // 3b. GET /api/v1/affiliates/profile/leaderboard - Bảng xếp hạng đối tác tuyển dụng
        group.MapGet("/leaderboard", async (
            [FromQuery] string? period,
            [FromQuery] int? limit,
            ClaimsPrincipal user,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            if (!PermissionAuthorization.HasPermission(user, "affiliate.performance.view_own")
                && !PermissionAuthorization.HasPermission(user, "report.view"))
            {
                return Results.Forbid();
            }

            var userId = GetUserIdFromClaims(user);
            if (userId == null)
            {
                return Results.Unauthorized();
            }

            try
            {
                var result = await sender.Send(
                    new GetAffiliateLeaderboardQuery(userId.Value, period, limit ?? 20),
                    cancellationToken);
                return Results.Ok(result);
            }
            catch (Exception ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: 500);
            }
        })
        .WithName("GetAffiliateLeaderboard")
        .WithSummary("Xem bảng xếp hạng đối tác tuyển dụng theo hạng và hiệu suất")
        .WithDescription("Quyền affiliate.performance.view_own hoặc report.view. Trả về bảng xếp hạng đối tác tuyển dụng theo kỳ (MONTH, QUARTER, YEAR) kèm vị trí của người dùng hiện tại.")
        .Produces<AffiliateLeaderboardResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status403Forbidden)
        .Produces(StatusCodes.Status500InternalServerError);

        // 4. GET /api/v1/affiliates/profile/me/bank-account - Xem thông tin tài khoản ngân hàng nhận hoa hồng
        group.MapGet("/me/bank-account", async (
            ClaimsPrincipal user,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null)
            {
                return Results.Unauthorized();
            }

            try
            {
                var result = await sender.Send(new GetAffiliateBankAccountQuery(userId.Value), cancellationToken);
                return Results.Ok(result);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
            catch (Exception ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: 500);
            }
        })
        .WithName("GetAffiliateBankAccount")
        .WithSummary("Xem thông tin tài khoản ngân hàng nhận hoa hồng")
        .WithDescription("Lấy thông tin tài khoản ngân hàng thụ hưởng nhận tiền hoa hồng của đối tác tuyển dụng (tên ngân hàng, số tài khoản, tên chủ tài khoản, chi nhánh, trạng thái cấu hình).")
        .Produces<AffiliateBankAccountResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status404NotFound)
        .Produces(StatusCodes.Status500InternalServerError);

        // 5. PUT /api/v1/affiliates/profile/me/bank-account - Cập nhật thông tin tài khoản ngân hàng nhận hoa hồng
        group.MapPut("/me/bank-account", async (
            ClaimsPrincipal user,
            [FromBody] UpdateAffiliateBankAccountCommand command,
            [FromServices] ISender sender,
            [FromServices] IValidator<UpdateAffiliateBankAccountCommand> validator,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null)
            {
                return Results.Unauthorized();
            }

            command.UserId = userId.Value;

            var validationResult = await validator.ValidateAsync(command, cancellationToken);
            if (!validationResult.IsValid)
            {
                return Results.BadRequest(new
                {
                    success = false,
                    message = "Dữ liệu tài khoản ngân hàng không hợp lệ.",
                    errors = validationResult.Errors
                        .GroupBy(e => e.PropertyName)
                        .ToDictionary(g => g.Key, g => g.Select(e => e.ErrorMessage).ToArray())
                });
            }

            try
            {
                var result = await sender.Send(command, cancellationToken);
                return Results.Ok(result);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
            catch (Exception ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: 500);
            }
        })
        .WithName("UpdateAffiliateBankAccount")
        .WithSummary("Cập nhật thông tin tài khoản ngân hàng nhận hoa hồng")
        .WithDescription("Cập nhật hoặc thiết lập mới thông tin tài khoản ngân hàng thụ hưởng (ngân hàng, số tài khoản, tên chủ tài khoản, chi nhánh) để nhận tiền giải ngân hoa hồng từ Admin.")
        .Produces<UpdateAffiliateBankAccountResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status400BadRequest)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status404NotFound)
        .Produces(StatusCodes.Status500InternalServerError);

        var candidateLibraryGroup = app.MapGroup("/api/v1/affiliates/candidates")
            .WithTags("Affiliate Candidate Library")
            .RequireAuthorization();

        candidateLibraryGroup.MapGet("/", async (
            ClaimsPrincipal user,
            [FromQuery] string? search,
            [FromQuery] int? page,
            [FromQuery] int? pageSize,
            [FromQuery] string? sortBy,
            [FromQuery] string? sortDirection,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null) return Results.Unauthorized();
            if (!PermissionAuthorization.HasPermission(user, "candidate_library.view_own"))
                return PermissionAuthorization.Forbidden("candidate_library.view_own");

            try
            {
                var result = await sender.Send(
                    new HRConnect.Application.Features.Affiliates.Queries.GetAffiliateCandidateLibrary.GetAffiliateCandidateLibraryQuery(
                        userId.Value,
                        search,
                        page ?? 1,
                        pageSize ?? 20,
                        sortBy ?? "lastSubmittedAt",
                        sortDirection ?? "desc"),
                    cancellationToken);
                return Results.Ok(result);
            }
            catch (ForbiddenException ex)
            {
                return Results.Json(new { success = false, message = ex.Message }, statusCode: StatusCodes.Status403Forbidden);
            }
            catch (BadRequestException ex)
            {
                return Results.BadRequest(new { success = false, message = ex.Message });
            }
        })
        .WithName("GetAffiliateCandidateLibrary")
        .WithSummary("Lấy kho Candidate/CV của Affiliate")
        .WithDescription("Yêu cầu permission candidate_library.view_own. Chỉ trả Candidate có CV ACTIVE do chính Affiliate tải và đã từng được Candidate xác nhận trong một Submission ACCEPTED.")
        .Produces<HRConnect.Application.Features.Affiliates.Queries.GetAffiliateCandidateLibrary.GetAffiliateCandidateLibraryResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status400BadRequest)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status403Forbidden);

        candidateLibraryGroup.MapGet("/{candidateId:guid}", async (
            Guid candidateId,
            ClaimsPrincipal user,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null) return Results.Unauthorized();
            if (!PermissionAuthorization.HasPermission(user, "candidate_library.view_own"))
                return PermissionAuthorization.Forbidden("candidate_library.view_own");

            try
            {
                var result = await sender.Send(
                    new HRConnect.Application.Features.Affiliates.Queries.GetAffiliateCandidateLibraryDetail.GetAffiliateCandidateLibraryDetailQuery(
                        userId.Value, candidateId),
                    cancellationToken);
                return Results.Ok(result);
            }
            catch (ForbiddenException ex)
            {
                return Results.Json(new { success = false, message = ex.Message }, statusCode: StatusCodes.Status403Forbidden);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
        })
        .WithName("GetAffiliateCandidateLibraryDetail")
        .WithSummary("Xem Candidate và các CV trong kho của Affiliate")
        .WithDescription("Yêu cầu permission candidate_library.view_own. Chỉ trả CV ACTIVE do chính Affiliate tải và đã được Candidate xác nhận. Không trả URL lưu trữ hoặc signed URL trong response này.")
        .Produces<HRConnect.Application.Features.Affiliates.Queries.GetAffiliateCandidateLibraryDetail.GetAffiliateCandidateLibraryDetailResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status403Forbidden)
        .Produces(StatusCodes.Status404NotFound);

        candidateLibraryGroup.MapGet("/{candidateId:guid}/cvs/{cvId:guid}/download-url", async (
            Guid candidateId,
            Guid cvId,
            ClaimsPrincipal user,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null) return Results.Unauthorized();
            if (!PermissionAuthorization.HasPermission(user, "candidate_library.download_cv"))
                return PermissionAuthorization.Forbidden("candidate_library.download_cv");

            try
            {
                var result = await sender.Send(
                    new HRConnect.Application.Features.Affiliates.Queries.GetAffiliateCandidateCvDownloadUrl.GetAffiliateCandidateCvDownloadUrlQuery(
                        userId.Value, candidateId, cvId),
                    cancellationToken);
                return Results.Ok(result);
            }
            catch (ForbiddenException ex)
            {
                return Results.Json(new { success = false, message = ex.Message }, statusCode: StatusCodes.Status403Forbidden);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
        })
        .WithName("GetAffiliateCandidateCvDownloadUrl")
        .WithSummary("Lấy link xem CV trong kho của Affiliate")
        .WithDescription("Yêu cầu permission candidate_library.download_cv. CV phải ACTIVE, thuộc Candidate đã chọn, do chính Affiliate tải và đã được Candidate xác nhận. Signed URL có thời hạn cố định 5 phút.")
        .Produces<HRConnect.Application.Features.Affiliates.Queries.GetAffiliateCandidateCvDownloadUrl.GetAffiliateCandidateCvDownloadUrlResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status403Forbidden)
        .Produces(StatusCodes.Status404NotFound);

        var submissionsGroup = app.MapGroup("/api/v1/affiliates/submissions")
                                  .WithTags("Affiliate Submissions")
                                  .RequireAuthorization();

        var referralsGroup = app.MapGroup("/api/v1/affiliates/referrals")
            .WithTags("Affiliate Referral Progress")
            .RequireAuthorization();

        // This intentionally exposes only a coarse status; detailed recruitment records stay private.
        referralsGroup.MapGet("/", async (
            ClaimsPrincipal user,
            [FromQuery] Guid? jobId,
            [FromQuery] int? page,
            [FromQuery] int? pageSize,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null) return Results.Unauthorized();
            if (!PermissionAuthorization.HasPermission(user, "referral.progress.view_own"))
                return PermissionAuthorization.Forbidden("referral.progress.view_own");

            try
            {
                var result = await sender.Send(new GetAffiliateReferralProgressQuery(
                    userId.Value, jobId, page ?? 1, pageSize ?? 20), cancellationToken);
                return Results.Ok(result);
            }
            catch (ForbiddenException ex)
            {
                return Results.Json(new { success = false, message = ex.Message }, statusCode: StatusCodes.Status403Forbidden);
            }
            catch (Exception ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: StatusCodes.Status500InternalServerError);
            }
        })
        .WithName("GetAffiliateReferralProgress")
        .WithSummary("Xem tiến độ tuyển dụng tổng quát của referral do Affiliate giới thiệu")
        .WithDescription("Không trả lịch phỏng vấn, meeting link, feedback, offer, lương hoặc tài liệu nội bộ.")
        .Produces<AffiliateReferralProgressResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status403Forbidden)
        .Produces(StatusCodes.Status500InternalServerError);

        // POST /api/v1/affiliates/submissions/{submissionId}/consent/resend
        submissionsGroup.MapPost("/{submissionId:guid}/consent/resend", async (
            Guid submissionId,
            ClaimsPrincipal user,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null) return Results.Unauthorized();
            if (!PermissionAuthorization.HasPermission(user, "submission.consent.resend_own"))
                return PermissionAuthorization.Forbidden("submission.consent.resend_own");

            try
            {
                var result = await sender.Send(
                    new HRConnect.Application.Features.Affiliates.Commands.ResendSubmissionConsent.ResendSubmissionConsentCommand(
                        submissionId, userId.Value), cancellationToken);
                return Results.Ok(result);
            }
            catch (ForbiddenException ex)
            {
                return Results.Json(new { success = false, message = ex.Message }, statusCode: StatusCodes.Status403Forbidden);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
            catch (ConflictException ex)
            {
                return Results.Conflict(new { success = false, message = ex.Message, errorCode = ex.ErrorCode });
            }
        })
        .WithName("ResendSubmissionConsent")
        .WithSummary("Gửi lại yêu cầu Candidate xác nhận hồ sơ")
        .WithDescription("Yêu cầu permission submission.consent.resend_own và chỉ áp dụng cho Submission của chính Affiliate đang ở PENDING_CONSENT. API có cooldown, giới hạn số lần gửi, vô hiệu hóa liên kết cũ và chống hai yêu cầu gửi lại chạy đồng thời. Xung đột đồng thời trả 409 với errorCode CONCURRENT_UPDATE.")
        .RequireRateLimiting("submission-consent")
        .Produces<HRConnect.Application.Features.Affiliates.Commands.ResendSubmissionConsent.ResendSubmissionConsentResponse>()
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status403Forbidden)
        .Produces(StatusCodes.Status404NotFound)
        .Produces(StatusCodes.Status409Conflict)
        .Produces(StatusCodes.Status429TooManyRequests);

        // ==============================================================================
        // Affiliate Submissions Endpoints
        // ==============================================================================
        // GET /api/v1/affiliates/submissions - Lấy lịch sử nộp ứng viên của Affiliate
        submissionsGroup.MapGet("/", async (
            ClaimsPrincipal user,
            [FromQuery] string? status,
            [FromQuery] Guid? jobId,
            [FromQuery] Guid? candidateId,
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? page,
            [FromQuery] int? pageSize,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null)
            {
                return Results.Unauthorized();
            }

            if (!PermissionAuthorization.HasPermission(user, "submission.view_own"))
            {
                return PermissionAuthorization.Forbidden("submission.view_own");
            }

            try
            {
                var query = new HRConnect.Application.Features.Affiliates.Queries.GetAffiliateSubmissions.GetAffiliateSubmissionsQuery(
                    userId.Value,
                    status,
                    jobId,
                    candidateId,
                    fromDate,
                    toDate,
                    page ?? 1,
                    pageSize ?? 20);

                var result = await sender.Send(query, cancellationToken);
                return Results.Ok(result);
            }
            catch (ForbiddenException ex)
            {
                return Results.Json(new { success = false, message = ex.Message }, statusCode: StatusCodes.Status403Forbidden);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
            catch (Exception ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: 500);
            }
        })
        .WithName("GetAffiliateSubmissions")
        .WithSummary("Lấy lịch sử nộp ứng viên của Affiliate")
        .WithDescription("Yêu cầu permission submission.view_own. Lấy lịch sử các lượt nộp và thông tin consent, gồm PENDING_CONSENT, ACCEPTED, CONSENT_REJECTED, CONSENT_EXPIRED, BLOCKED_DUPLICATE và JOB_UNAVAILABLE.")
        .Produces<HRConnect.Application.Features.Affiliates.Queries.GetAffiliateSubmissions.AffiliateSubmissionsResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status403Forbidden)
        .Produces(StatusCodes.Status404NotFound)
        .Produces(StatusCodes.Status500InternalServerError);

        // GET /api/v1/affiliates/submissions/{submissionId} - Lấy chi tiết lượt nộp ứng viên của Affiliate
        submissionsGroup.MapGet("/{submissionId:guid}", async (
            Guid submissionId,
            ClaimsPrincipal user,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null)
            {
                return Results.Unauthorized();
            }

            if (!PermissionAuthorization.HasPermission(user, "submission.view_own"))
            {
                return PermissionAuthorization.Forbidden("submission.view_own");
            }

            try
            {
                var query = new HRConnect.Application.Features.Affiliates.Queries.GetAffiliateSubmissionDetail.GetAffiliateSubmissionDetailQuery(
                    submissionId,
                    userId.Value);

                var result = await sender.Send(query, cancellationToken);
                return Results.Ok(result);
            }
            catch (ForbiddenException ex)
            {
                return Results.Json(new { success = false, message = ex.Message }, statusCode: StatusCodes.Status403Forbidden);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
            catch (Exception ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: 500);
            }
        })
        .WithName("GetAffiliateSubmissionDetail")
        .WithSummary("Lấy chi tiết lượt nộp ứng viên của Affiliate")
        .WithDescription("Yêu cầu permission submission.view_own. Xem Candidate, Job, CV, Application/Attribution nếu đã được tạo, trạng thái consent, thời điểm gửi, hạn phản hồi và thời điểm Candidate phản hồi.")
        .Produces<HRConnect.Application.Features.Affiliates.Queries.GetAffiliateSubmissionDetail.AffiliateSubmissionDetailResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status403Forbidden)
        .Produces(StatusCodes.Status404NotFound)
        .Produces(StatusCodes.Status500InternalServerError);

        // ==============================================================================
        // Affiliate Attributions Endpoints
        // ==============================================================================
        var attributionsGroup = app.MapGroup("/api/v1/affiliates/attributions")
                                   .WithTags("Affiliate Attributions")
                                   .RequireAuthorization();

        // GET /api/v1/affiliates/attributions - Lấy lịch sử Attribution của Affiliate
        attributionsGroup.MapGet("/", async (
            ClaimsPrincipal user,
            [FromQuery] Guid? jobId,
            [FromQuery] Guid? candidateId,
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate,
            [FromQuery] int? page,
            [FromQuery] int? pageSize,
            [FromServices] ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = GetUserIdFromClaims(user);
            if (userId == null)
            {
                return Results.Unauthorized();
            }

            if (!PermissionAuthorization.HasPermission(user, "attribution.view_own"))
            {
                return PermissionAuthorization.Forbidden("attribution.view_own");
            }

            try
            {
                var query = new HRConnect.Application.Features.Affiliates.Queries.GetAffiliateAttributions.GetAffiliateAttributionsQuery(
                    userId.Value,
                    jobId,
                    candidateId,
                    fromDate,
                    toDate,
                    page ?? 1,
                    pageSize ?? 20);

                var result = await sender.Send(query, cancellationToken);
                return Results.Ok(result);
            }
            catch (ForbiddenException ex)
            {
                return Results.Json(new { success = false, message = ex.Message }, statusCode: StatusCodes.Status403Forbidden);
            }
            catch (NotFoundException ex)
            {
                return Results.NotFound(new { success = false, message = ex.Message });
            }
            catch (Exception ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: 500);
            }
        })
        .WithName("GetAffiliateAttributions")
        .WithSummary("Lấy lịch sử Attribution của Affiliate")
        .WithDescription("Yêu cầu permission attribution.view_own. Lấy danh sách các bản ghi Attribution (ghi nhận nguồn giới thiệu thành công) của Affiliate đang đăng nhập, kèm thông tin công việc, ứng viên và thời điểm ghi nhận.")
        .Produces<HRConnect.Application.Features.Affiliates.Queries.GetAffiliateAttributions.AffiliateAttributionsResponse>(StatusCodes.Status200OK)
        .Produces(StatusCodes.Status401Unauthorized)
        .Produces(StatusCodes.Status403Forbidden)
        .Produces(StatusCodes.Status404NotFound)
        .Produces(StatusCodes.Status500InternalServerError);

        return app;
    }

    private static Guid? GetUserIdFromClaims(ClaimsPrincipal user)
    {
        var idClaim = user.FindFirst(ClaimTypes.NameIdentifier)?.Value
                      ?? user.FindFirst("sub")?.Value;

        if (Guid.TryParse(idClaim, out var userId))
        {
            return userId;
        }

        return null;
    }
}
