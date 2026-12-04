using System.Security.Claims;
using FluentValidation;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Features.SubmissionConsents.GetSubmissionConsent;
using HRConnect.Application.Features.SubmissionConsents.RespondSubmissionConsent;
using HRConnect.Application.Features.SubmissionConsents.ReportUnauthorizedSubmissionConsent;
using HRConnect.Application.Features.Candidates.Queries.GetCandidateSubmissionConsents;
using HRConnect.Presentation.Authorization;
using MediatR;
using Microsoft.AspNetCore.Mvc;

namespace HRConnect.Presentation.Endpoints.V1.SubmissionConsents;

public static class SubmissionConsentEndpoints
{
    public static IEndpointRouteBuilder MapSubmissionConsentEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/submission-consent", (HttpContext context) =>
        {
            context.Response.Headers["Cache-Control"] = "no-store";
            context.Response.Headers["Referrer-Policy"] = "no-referrer";
            context.Response.Headers["Content-Security-Policy"] =
                "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; " +
                "connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
            return Results.Content(SubmissionConsentPage.Html, "text/html; charset=utf-8");
        })
        .AllowAnonymous()
        .ExcludeFromDescription();

        var group = app.MapGroup("/api/v1/submission-consents")
            .WithTags("Submission Consents")
            .AllowAnonymous()
            .RequireRateLimiting("submission-consent-public");

        group.MapPost("/review", async (
            ConsentTokenRequest request,
            ClaimsPrincipal user,
            ISender sender,
            CancellationToken cancellationToken) =>
            await Run(() => sender.Send(
                new GetSubmissionConsentQuery(request.Token, null, UserId(user)), cancellationToken)))
            .WithName("ReviewSubmissionConsent")
            .WithSummary("Candidate xem yêu cầu xác nhận hồ sơ")
            .WithDescription("Dùng token một lần từ email (gửi trong request body để tránh xuất hiện trong access log) cho cả Candidate chưa có và đã có tài khoản. Candidate đã đăng nhập cũng có thể dùng API có Bearer tại nhóm Candidate Submission Consents. CV được trả bằng URL tạm thời 5 phút.")
            .Produces<SubmissionConsentReviewResponse>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status403Forbidden)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status429TooManyRequests);

        group.MapPost("/respond", async (
            ConsentDecisionRequest request,
            ClaimsPrincipal user,
            HttpContext httpContext,
            ISender sender,
            IValidator<RespondSubmissionConsentCommand> validator,
            CancellationToken cancellationToken) =>
        {
            var command = new RespondSubmissionConsentCommand
            {
                Token = request.Token,
                Decision = request.Decision,
                AllowFutureReuse = request.AllowFutureReuse,
                RequesterUserId = UserId(user),
                IpAddress = httpContext.Connection.RemoteIpAddress?.ToString(),
                UserAgent = httpContext.Request.Headers.UserAgent.ToString()
            };
            var validation = await validator.ValidateAsync(command, cancellationToken);
            if (!validation.IsValid) return Results.ValidationProblem(validation.ToDictionary());
            return await Run(() => sender.Send(command, cancellationToken));
        })
            .WithName("RespondSubmissionConsent")
            .WithSummary("Candidate đồng ý hoặc từ chối hồ sơ do Affiliate nộp")
            .WithDescription("Xác nhận hoặc từ chối bằng token một lần từ email (áp dụng cho cả Candidate chưa có và đã có tài khoản). Token từ email và decision CONFIRM hoặc DECLINE là bắt buộc. Khi CONFIRM, allowFutureReuse là lựa chọn cho phép đúng Affiliate đã tải CV tạo yêu cầu consent mới cho Job khác; mỗi Job vẫn cần Candidate đồng ý riêng. Candidate đã đăng nhập cũng có thể dùng API có Bearer tại nhóm Candidate Submission Consents.")
            .Produces<RespondSubmissionConsentResponse>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status403Forbidden)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status409Conflict)
            .Produces(StatusCodes.Status429TooManyRequests);

        group.MapPost("/report-unauthorized", async (
            ReportUnauthorizedConsentRequest request,
            ClaimsPrincipal user,
            HttpContext httpContext,
            ISender sender,
            CancellationToken cancellationToken) =>
            await Run(() => sender.Send(
                new ReportUnauthorizedSubmissionConsentCommand(
                    request.Token,
                    request.SubmissionId,
                    UserId(user),
                    request.Reason,
                    httpContext.Connection.RemoteIpAddress?.ToString(),
                    httpContext.Request.Headers.UserAgent.ToString()),
                cancellationToken)))
            .WithName("ReportUnauthorizedSubmissionConsent")
            .WithSummary("Báo cáo yêu cầu xác nhận hồ sơ trái phép ('Không phải bạn? Báo cho HR Connect')")
            .WithDescription("Ghi nhận báo cáo từ người nhận email xác nhận, tự động đóng/từ chối yêu cầu đang chờ và thu hồi quyền tái sử dụng CV của Affiliate.")
            .Produces<ReportUnauthorizedSubmissionConsentResponse>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status403Forbidden)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status429TooManyRequests);

        var candidateGroup = app.MapGroup("/api/v1/candidates/me/submission-consents")
            .WithTags("Candidate Submission Consents")
            .RequireAuthorization()
            .RequireRateLimiting("submission-consent");

        candidateGroup.MapGet("", async (
            string? status,
            int? page,
            int? pageSize,
            ClaimsPrincipal user,
            ISender sender,
            CancellationToken cancellationToken) =>
        {
            if (!PermissionAuthorization.HasPermission(user, "application.view_own"))
                return PermissionAuthorization.Forbidden("application.view_own");
            var userId = UserId(user);
            if (!userId.HasValue) return Results.Unauthorized();
            return await Run(() => sender.Send(new GetCandidateSubmissionConsentsQuery(
                userId.Value, status, page ?? 1, pageSize ?? 20), cancellationToken));
        })
            .WithName("GetCandidateSubmissionConsents")
            .WithSummary("Candidate xem danh sách yêu cầu xác nhận hồ sơ")
            .WithDescription("Yêu cầu permission application.view_own. Mặc định trả các yêu cầu PENDING; hỗ trợ lịch sử CONFIRMED, DECLINED, EXPIRED và CANCELLED. API đọc không tự đổi trạng thái hết hạn.")
            .Produces<CandidateSubmissionConsentsResponse>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status403Forbidden)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status409Conflict)
            .Produces(StatusCodes.Status429TooManyRequests);

        candidateGroup.MapGet("/{submissionId:guid}", async (
            Guid submissionId,
            ClaimsPrincipal user,
            ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = UserId(user);
            if (!userId.HasValue) return Results.Unauthorized();
            return await Run(() => sender.Send(
                new GetSubmissionConsentQuery(null, submissionId, userId), cancellationToken));
        })
            .WithName("ReviewAuthenticatedCandidateSubmissionConsent")
            .WithSummary("Candidate đã đăng nhập xem yêu cầu xác nhận")
            .WithDescription("Dùng Bearer token qua nút Authorize và submissionId từ notification/lịch sử. Không cần token email. Chỉ Candidate sở hữu hồ sơ mới được xem; CV được trả bằng URL tạm thời 5 phút.")
            .Produces<SubmissionConsentReviewResponse>()
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status403Forbidden)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status429TooManyRequests);

        candidateGroup.MapPost("/{submissionId:guid}/respond", async (
            Guid submissionId,
            CandidateConsentDecisionRequest request,
            ClaimsPrincipal user,
            HttpContext httpContext,
            ISender sender,
            IValidator<RespondSubmissionConsentCommand> validator,
            CancellationToken cancellationToken) =>
        {
            var userId = UserId(user);
            if (!userId.HasValue) return Results.Unauthorized();
            var command = new RespondSubmissionConsentCommand
            {
                SubmissionId = submissionId,
                Decision = request.Decision,
                AllowFutureReuse = request.AllowFutureReuse,
                RequesterUserId = userId,
                IpAddress = httpContext.Connection.RemoteIpAddress?.ToString(),
                UserAgent = httpContext.Request.Headers.UserAgent.ToString()
            };
            var validation = await validator.ValidateAsync(command, cancellationToken);
            if (!validation.IsValid) return Results.ValidationProblem(validation.ToDictionary());
            return await Run(() => sender.Send(command, cancellationToken));
        })
            .WithName("RespondAuthenticatedCandidateSubmissionConsent")
            .WithSummary("Candidate đã đăng nhập đồng ý hoặc từ chối hồ sơ")
            .WithDescription("Dùng Bearer token qua nút Authorize và submissionId; không cần token email. Khi CONFIRM, allowFutureReuse là lựa chọn cho phép đúng Affiliate đã tải CV tạo yêu cầu consent mới cho Job khác; mỗi Job vẫn cần Candidate đồng ý riêng. Application, Attribution và hàng đợi MF03 được tạo trong cùng transaction.")
            .Produces<RespondSubmissionConsentResponse>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status403Forbidden)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status409Conflict)
            .Produces(StatusCodes.Status429TooManyRequests);

        candidateGroup.MapPost("/{submissionId:guid}/report-unauthorized", async (
            Guid submissionId,
            [FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)] CandidateReportUnauthorizedConsentRequest? request,
            ClaimsPrincipal user,
            HttpContext httpContext,
            ISender sender,
            CancellationToken cancellationToken) =>
        {
            var userId = UserId(user);
            if (!userId.HasValue) return Results.Unauthorized();
            return await Run(() => sender.Send(
                new ReportUnauthorizedSubmissionConsentCommand(
                    null,
                    submissionId,
                    userId,
                    request?.Reason,
                    httpContext.Connection.RemoteIpAddress?.ToString(),
                    httpContext.Request.Headers.UserAgent.ToString()),
                cancellationToken));
        })
            .WithName("ReportAuthenticatedUnauthorizedSubmissionConsent")
            .WithSummary("Candidate đã đăng nhập báo cáo yêu cầu xác nhận hồ sơ trái phép")
            .Produces<ReportUnauthorizedSubmissionConsentResponse>()
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status403Forbidden)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status429TooManyRequests);

        return app;
    }

    private static Guid? UserId(ClaimsPrincipal user) =>
        user.Identity?.IsAuthenticated == true &&
        Guid.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier) ?? user.FindFirstValue("sub"), out var id)
            ? id
            : null;

    private static async Task<IResult> Run<T>(Func<Task<T>> action)
    {
        try { return Results.Ok(await action()); }
        catch (NotFoundException ex) { return Results.NotFound(new { success = false, message = ex.Message }); }
        catch (ForbiddenException ex) { return Results.Json(new { success = false, message = ex.Message }, statusCode: 403); }
        catch (ConflictException ex)
        {
            return Results.Conflict(new
            {
                success = false,
                errorCode = ex.ErrorCode,
                message = ex.Message,
                data = ex.Details
            });
        }
        catch (BadRequestException ex) { return Results.BadRequest(new { success = false, message = ex.Message }); }
    }

    public sealed record ConsentTokenRequest(string Token);
    public sealed record ConsentDecisionRequest(string Token, string Decision, bool? AllowFutureReuse);
    public sealed record CandidateConsentDecisionRequest(string Decision, bool? AllowFutureReuse);
    public sealed record ReportUnauthorizedConsentRequest(string? Token = null, Guid? SubmissionId = null, string? Reason = null);
    public sealed record CandidateReportUnauthorizedConsentRequest(string? Reason = null);
}
