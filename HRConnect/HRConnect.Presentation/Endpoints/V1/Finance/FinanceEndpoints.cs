using System.Security.Claims;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Features.Finance.Commands.Settlement;
using HRConnect.Application.Features.Finance.Commands.WarrantyClaims;
using HRConnect.Application.Features.Finance.Queries;
using HRConnect.Application.Features.Finance.ReplacementSlots;
using HRConnect.Presentation.Authorization;
using MediatR;
using Microsoft.AspNetCore.Mvc;

namespace HRConnect.Presentation.Endpoints.V1.Finance;

/// <summary>
/// MF-05: service fees, warranty claims, commissions and payouts.
/// HEADHUNT_COD: commission is earned in full when the candidate has worked through the warranty,
/// and is approved for payment only after the Client has paid the service fee.
/// CV_SOURCING: deposit on approval, one commission per accepted CV, settlement by counted CVs.
/// </summary>
public static class FinanceEndpoints
{
    private const string PlacementConfirm = "placement.confirm";
    private const string WarrantyManage = "warranty.manage";
    private const string CommissionView = "commission.view";
    private const string CommissionViewOwn = "commission.view_own";
    private const string CommissionManage = "commission.manage";
    private const string PayoutView = "payout.view";
    private const string PayoutViewOwn = "payout.view_own";
    private const string PayoutManage = "payout.manage";

    public sealed record ReportResignationRequest(DateOnly LastWorkingDate, string Reason);
    public sealed record ResolveResignationRequest(bool Confirmed, string? Note);
    public sealed record RecordServiceFeePaymentRequest(DateTime PaidAt, string PaymentReference);
    public sealed record ReasonRequest(string Reason);
    public sealed record AdjustCommissionRequest(decimal NewAmount, string Reason);
    public sealed record CancelReplacementSlotRequest(string Reason, Guid ConcurrencyToken);
    public sealed record RecordPayoutRequest(bool Succeeded, DateTime PayoutDate, string? Method, string? TransactionReference, string? EvidenceUrl);

    public static IEndpointRouteBuilder MapFinanceEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/v1").WithTags("MF-05 Finance").RequireAuthorization();

        group.MapPost("/placements/{placementId:guid}/resignation", (
                Guid placementId, [FromBody] ReportResignationRequest body, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [PlacementConfirm], userId => sender.Send(
                new ReportResignationCommand(placementId, body.LastWorkingDate, body.Reason, userId), ct)))
            .WithName("ReportPlacementResignation")
            .WithSummary("Client báo ứng viên nghỉ việc trong thời hạn bảo hành")
            .WithDescription("Bảo hành chuyển CLAIMED, hoa hồng PENDING tạm giữ (ON_HOLD) chờ Internal HR xác minh. Chỉ Client sở hữu Job (placement.confirm).");

        group.MapPost("/placements/{placementId:guid}/resignation/resolve", (
                Guid placementId, [FromBody] ResolveResignationRequest body, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [WarrantyManage], userId => sender.Send(
                new ResolveResignationCommand(placementId, body.Confirmed, body.Note, userId), ct)))
            .WithName("ResolvePlacementResignation")
            .WithSummary("Internal HR xác minh báo nghỉ việc")
            .WithDescription("Xác nhận: bảo hành VOIDED, hoa hồng CANCELLED, phí giữ nguyên và mở suất thay thế (OPEN nếu phí đã trả, WAITING_PAYMENT nếu chưa; response.replacement). Người nghỉ là người thay thế thì không mở suất (replacement = null). Bác bỏ (cần ghi chú): bảo hành ACTIVE, hoa hồng IN_WARRANTY. Quyền warranty.manage.");

        group.MapGet("/jobs/{jobId:guid}/replacement-slots", (
                Guid jobId, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [WarrantyManage, CommissionManage, CommissionView, PlacementConfirm], userId =>
            {
                var platform = Has(user, WarrantyManage) || Has(user, CommissionManage) || Has(user, CommissionView);
                return sender.Send(new GetJobReplacementSlotsQuery(jobId, platform ? null : userId), ct);
            }))
            .WithName("GetJobReplacementSlots")
            .WithSummary("Danh sách suất tuyển thay thế của job")
            .WithDescription("Internal HR / Admin xem mọi job; Client (placement.confirm) chỉ xem job của doanh nghiệp mình. Trạng thái: WAITING_PAYMENT, OPEN, FILLED, CANCELLED, EXPIRED.");

        group.MapGet("/replacement-slots", (
                ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct,
                [FromQuery] Guid? jobId, [FromQuery] string? status, [FromQuery] int page = 1, [FromQuery] int pageSize = 20) =>
            Execute(user, [WarrantyManage, CommissionManage, CommissionView, PlacementConfirm], userId =>
            {
                var platform = Has(user, WarrantyManage) || Has(user, CommissionManage) || Has(user, CommissionView);
                return sender.Send(new GetReplacementSlotsQuery(platform ? null : userId, jobId, status, page, pageSize), ct);
            }))
            .WithName("GetReplacementSlots")
            .WithSummary("Danh sách suất tuyển thay thế (có phân trang)")
            .WithDescription("Internal HR / Admin xem mọi doanh nghiệp; Client (placement.confirm) chỉ xem suất thay thế của job thuộc doanh nghiệp mình. Lọc theo jobId và status (WAITING_PAYMENT, OPEN, FILLED, CANCELLED, EXPIRED). Mỗi suất có jobTitle và companyName. Sắp xếp: OPEN, WAITING_PAYMENT, FILLED, EXPIRED, CANCELLED, mới nhất trước. pageSize tối đa 100.");

        group.MapGet("/client/dashboard/summary", (
                ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct, [FromQuery] int warrantyWithinDays = 7) =>
            Execute(user, [PlacementConfirm], userId => sender.Send(new GetClientDashboardSummaryQuery(userId, warrantyWithinDays), ct)))
            .WithName("GetClientDashboardSummary")
            .WithSummary("Tiền và cam kết của doanh nghiệp (trang Tổng quan Client)")
            .WithDescription("Chỉ Client (placement.confirm, thành viên ACTIVE) xem của doanh nghiệp mình: tổng phí chưa trả (PLACEMENT, DEPOSIT, SETTLEMENT) và phần quá hạn, hạn phí gần nhất, khoản hoàn/credit HR Connect đang nợ doanh nghiệp, số CV Sourcing chờ phản hồi và hạn phản hồi gần nhất, số bảo hành ACTIVE kết thúc trong warrantyWithinDays ngày (mặc định 7, tối đa 90), số suất thay thế OPEN hoặc WAITING_PAYMENT.");

        group.MapGet("/client/replacement-slots", (
                ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct,
                [FromQuery] Guid? jobId, [FromQuery] string? status, [FromQuery] int page = 1, [FromQuery] int pageSize = 20) =>
            Execute(user, [PlacementConfirm], userId =>
                sender.Send(new GetReplacementSlotsQuery(userId, jobId, status, page, pageSize), ct)))
            .WithName("GetClientReplacementSlots")
            .WithSummary("Danh sách suất tuyển thay thế của doanh nghiệp Client (có phân trang)")
            .WithDescription("Chỉ Client (placement.confirm, thành viên ACTIVE) xem suất thay thế của doanh nghiệp mình. Lọc theo jobId và status; trả về JobTitle, CompanyName và thông tin khoản hoàn phí liên kết.");

        group.MapPost("/client/replacement-slots/{replacementSlotId:guid}/cancel-request", (
                Guid replacementSlotId, [FromBody] CancelReplacementSlotRequest body, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [PlacementConfirm], userId => sender.Send(
                new RequestCancelReplacementSlotCommand(replacementSlotId, body.Reason, body.ConcurrencyToken, userId), ct)))
            .WithName("RequestCancelReplacementSlot")
            .WithSummary("Client gửi yêu cầu hủy suất tuyển thay thế")
            .WithDescription("Chỉ Client (placement.confirm, thành viên ACTIVE) sở hữu job gửi yêu cầu hủy cho suất WAITING_PAYMENT hoặc OPEN. Không tự chuyển CANCELLED và không sinh hoàn phí; thông báo tới Internal HR để xác nhận.");

        group.MapPost("/internal/replacement-slots/{replacementSlotId:guid}/cancel", (
                Guid replacementSlotId, [FromBody] CancelReplacementSlotRequest body, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [WarrantyManage], userId => sender.Send(
                new CancelReplacementSlotCommand(replacementSlotId, body.Reason, body.ConcurrencyToken, userId), ct)))
            .WithName("CancelReplacementSlot")
            .WithSummary("Internal HR hủy suất tuyển thay thế")
            .WithDescription("Chỉ hủy suất WAITING_PAYMENT hoặc OPEN, cần lý do và concurrencyToken. Không hoàn phí. Lỗi 409: REPLACEMENT_SLOT_NOT_CANCELLABLE, REPLACEMENT_SLOT_CONCURRENCY_CONFLICT. Quyền warranty.manage.");

        group.MapGet("/warranties", (
                ClaimsPrincipal user, [FromServices] ISender sender, [FromQuery] string? status, CancellationToken ct, [FromQuery] int page = 1, [FromQuery] int pageSize = 20) =>
            Execute(user, [WarrantyManage, CommissionManage, CommissionView, PlacementConfirm], userId =>
            {
                var platform = Has(user, WarrantyManage) || Has(user, CommissionManage) || Has(user, CommissionView);
                return sender.Send(new GetWarrantiesQuery(platform ? null : userId, status, page, pageSize), ct);
            }))
            .WithName("GetWarranties")
            .WithSummary("Danh sách bảo hành HEADHUNT_COD")
            .WithDescription("Internal HR / Admin xem tất cả (báo nghỉ CLAIMED lên đầu); Client (placement.confirm) chỉ xem của doanh nghiệp mình và không nhận commissionStatus/commissionAmount (hoa hồng Affiliate). Trạng thái: ACTIVE, CLAIMED, PASSED, VOIDED.");

        group.MapGet("/service-fees", (
                ClaimsPrincipal user, [FromServices] ISender sender, [FromQuery] string? status, CancellationToken ct,
                [FromQuery] Guid? jobId, [FromQuery] string? kind, [FromQuery] int page = 1, [FromQuery] int pageSize = 20) =>
            Execute(user, [CommissionManage, CommissionView, PlacementConfirm], userId =>
            {
                // Platform roles see every fee; a Client sees only its own company's fees.
                var platform = Has(user, CommissionManage) || Has(user, CommissionView);
                return sender.Send(new GetServiceFeesQuery(platform ? null : userId, status, page, pageSize, jobId, kind), ct);
            }))
            .WithName("GetServiceFees")
            .WithSummary("Danh sách công nợ phí dịch vụ")
            .WithDescription("Admin/Internal HR xem tất cả; Client (placement.confirm) chỉ xem công nợ của doanh nghiệp mình. Lọc theo status (PENDING, DUE, PAID, OVERDUE, CANCELLED), jobId và kind: PLACEMENT (HEADHUNT_COD), DEPOSIT, SETTLEMENT, CREDIT (CV_SOURCING; CREDIT là khoản trả lại Client).");

        group.MapGet("/service-fees/summary", (
                ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct,
                [FromQuery] Guid? jobId, [FromQuery] Guid? companyId) =>
            Execute(user, [CommissionManage, CommissionView, PlacementConfirm], userId =>
            {
                var platform = Has(user, CommissionManage) || Has(user, CommissionView);
                return sender.Send(new GetServiceFeesSummaryQuery(platform ? null : userId, platform ? companyId : null, jobId), ct);
            }))
            .WithName("GetServiceFeesSummary")
            .WithSummary("Tổng hợp KPI công nợ phí dịch vụ (không giới hạn phân trang)")
            .WithDescription("Trả tổng số tiền và số lượng khoản chưa thanh toán, quá hạn, đã thanh toán và hoàn phí HR Connect cần trả Client trên toàn bộ dữ liệu theo quyền (Client xem doanh nghiệp mình; Admin/Internal HR xem toàn hệ thống hoặc lọc theo companyId/jobId).");

        group.MapPost("/jobs/{jobId:guid}/sourcing-settlement", (
                Guid jobId, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [CommissionManage, WarrantyManage], userId => sender.Send(new SettleSourcingJobCommand(jobId, userId), ct)))
            .WithName("SettleSourcingJob")
            .WithSummary("Quyết toán job CV Sourcing")
            .WithDescription("Số CV được tính (ACCEPTED, AUTO_ACCEPTED) × giá mỗi CV − tiền cọc. Dương: phiếu SETTLEMENT; âm (giao thiếu): phiếu CREDIT trả lại Client; bằng 0: SETTLEMENT đã PAID. Hệ thống tự quyết toán khi đủ số CV hoặc job CLOSED; endpoint này để quyết toán sớm. Gọi lại trả về phiếu đã có. Quyền commission.manage hoặc warranty.manage.");

        group.MapPost("/admin/service-fees/{serviceFeeId:guid}/record-payment", (
                Guid serviceFeeId, [FromBody] RecordServiceFeePaymentRequest body, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [CommissionManage], userId => sender.Send(
                new RecordServiceFeePaymentCommand(serviceFeeId, body.PaidAt, body.PaymentReference, userId), ct)))
            .WithName("RecordServiceFeePayment")
            .WithSummary("Admin ghi nhận Client đã thanh toán phí dịch vụ")
            .WithDescription("Chuyển công nợ PENDING/OVERDUE sang PAID kèm ngày và mã tham chiếu chuyển khoản. Quyền commission.manage.");

        group.MapGet("/commissions", (
                ClaimsPrincipal user, [FromServices] ISender sender, [FromQuery] string? status, CancellationToken ct, [FromQuery] int page = 1, [FromQuery] int pageSize = 20) =>
            Execute(user, [CommissionManage, CommissionView, CommissionViewOwn], userId =>
            {
                var platform = Has(user, CommissionManage) || Has(user, CommissionView);
                return sender.Send(new GetCommissionsQuery(platform ? null : userId, status, page, pageSize,
                    // Bank details are only needed (and shown) to whoever records payouts.
                    IncludeBankDetails: Has(user, PayoutManage)), ct);
            }))
            .WithName("GetCommissions")
            .WithSummary("Danh sách hoa hồng Affiliate")
            .WithDescription("Admin/Internal HR xem tất cả; Affiliate (commission.view_own) chỉ xem hoa hồng của mình, baseAmount (phí dịch vụ hoặc giá mỗi CV của Client) luôn null. Trạng thái: PENDING, EARNED, PAYABLE, PAID, ON_HOLD, CANCELLED.");

        group.MapPost("/admin/commissions/{commissionId:guid}/approve", (
                Guid commissionId, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [CommissionManage], userId => sender.Send(new ApproveCommissionCommand(commissionId, userId), ct)))
            .WithName("ApproveCommission")
            .WithSummary("Admin duyệt hoa hồng để chi trả")
            .WithDescription("EARNED → PAYABLE. Từ chối (409 SERVICE_FEE_NOT_PAID) khi Client chưa thanh toán phí dịch vụ. CV_SOURCING còn cần job đã quyết toán (409 SOURCING_NOT_SETTLED) và hết thời hạn tranh chấp (409 SOURCING_DISPUTE_WINDOW_OPEN). Quyền commission.manage.");

        group.MapPost("/admin/commissions/{commissionId:guid}/cancel", (
                Guid commissionId, [FromBody] ReasonRequest body, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [CommissionManage], userId => sender.Send(new CancelCommissionCommand(commissionId, body.Reason, userId), ct)))
            .WithName("CancelCommission")
            .WithSummary("Admin hủy hoa hồng (bắt buộc lý do)");

        group.MapPost("/admin/commissions/{commissionId:guid}/adjust", (
                Guid commissionId, [FromBody] AdjustCommissionRequest body, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [CommissionManage], userId => sender.Send(new AdjustCommissionCommand(commissionId, body.NewAmount, body.Reason, userId), ct)))
            .WithName("AdjustCommission")
            .WithSummary("Admin điều chỉnh số tiền hoa hồng trước khi chi")
            .WithDescription("Lưu số cũ, số mới, lý do và người điều chỉnh vào commission_adjustment.");

        group.MapPost("/admin/commissions/{commissionId:guid}/payouts", (
                Guid commissionId, [FromBody] RecordPayoutRequest body, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [PayoutManage], userId => sender.Send(new RecordPayoutCommand(
                commissionId, body.Succeeded, body.PayoutDate, body.Method, body.TransactionReference, body.EvidenceUrl, userId), ct)))
            .WithName("RecordPayout")
            .WithSummary("Admin ghi nhận chi hoa hồng (chuyển khoản ngoài hệ thống)")
            .WithDescription("Chỉ cho hoa hồng PAYABLE. Thành công: payout COMPLETED, hoa hồng PAID. Thất bại: payout FAILED, hoa hồng giữ PAYABLE để chi lại. Quyền payout.manage.");

        group.MapGet("/payouts", (
                ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct, [FromQuery] int page = 1, [FromQuery] int pageSize = 20) =>
            Execute(user, [PayoutManage, PayoutView, PayoutViewOwn], userId =>
            {
                var platform = Has(user, PayoutManage) || Has(user, PayoutView);
                return sender.Send(new GetPayoutsQuery(platform ? null : userId, page, pageSize), ct);
            }))
            .WithName("GetPayouts")
            .WithSummary("Lịch sử payout")
            .WithDescription("Admin/Internal HR xem tất cả; Affiliate (payout.view_own) chỉ xem payout của mình.");

        group.MapGet("/finance/job-ledgers", (
                ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct,
                [FromQuery] string? serviceTypeCode, [FromQuery] string? search,
                [FromQuery] int page = 1, [FromQuery] int pageSize = 20) =>
            Execute(user, [CommissionManage, CommissionView], _ =>
                sender.Send(new GetJobFinanceLedgersQuery(serviceTypeCode, search, page, pageSize), ct)))
            .WithName("GetJobFinanceLedgers")
            .WithSummary("Tổng hợp dòng tiền Thu - Chi và số dư cuối cùng của nền tảng theo từng Job")
            .WithDescription("Tổng hợp toàn bộ phí đã thu (Headhunt, CV Sourcing, phí đăng tin), hoa hồng đã chi và hoàn tiền cho Client theo từng Job để tính số tiền cuối cùng nền tảng còn lại.");

        group.MapGet("/finance/job-ledgers/{jobId:guid}", (
                Guid jobId, ClaimsPrincipal user, [FromServices] ISender sender, CancellationToken ct) =>
            Execute(user, [CommissionManage, CommissionView], _ =>
                sender.Send(new GetJobFinanceLedgerDetailQuery(jobId), ct)))
            .WithName("GetJobFinanceLedgerDetail")
            .WithSummary("Chi tiết chuỗi giao dịch Thu - Chi theo thời gian của một Job");

        return app;
    }

    private static bool Has(ClaimsPrincipal user, string permission) =>
        user.IsInRole("PLATFORM_ADMIN") && permission is CommissionManage or PayoutManage
        || PermissionAuthorization.HasPermission(user, permission);

    /// <summary>Checks that the caller has any of the permissions, then maps domain exceptions to HTTP results.</summary>
    private static async Task<IResult> Execute<T>(ClaimsPrincipal user, string[] anyOf, Func<Guid, Task<T>> action)
    {
        var idClaim = user.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? user.FindFirst("sub")?.Value;
        if (!Guid.TryParse(idClaim, out var userId))
        {
            return Results.Unauthorized();
        }

        if (!anyOf.Any(permission => Has(user, permission)))
        {
            return PermissionAuthorization.Forbidden(string.Join(" | ", anyOf));
        }

        try
        {
            return Results.Ok(new { success = true, data = await action(userId) });
        }
        catch (NotFoundException ex)
        {
            return Results.NotFound(new { success = false, message = ex.Message });
        }
        catch (ForbiddenException ex)
        {
            return Results.Json(new { success = false, message = ex.Message }, statusCode: StatusCodes.Status403Forbidden);
        }
        catch (ConflictException ex)
        {
            return Results.Conflict(new { success = false, code = ex.ErrorCode, message = ex.Message });
        }
        catch (BadRequestException ex)
        {
            return Results.BadRequest(new { success = false, message = ex.Message });
        }
    }
}
