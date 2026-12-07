using System.Globalization;

namespace HRConnect.Application.Common.Settings;

public enum BusinessSettingType
{
    Integer,
    Decimal,
}

/// <summary>A configurable business number: its default comes from the business-model documents.</summary>
public sealed record BusinessSettingDefinition(
    string Key,
    string Group,
    string Label,
    string Description,
    BusinessSettingType Type,
    decimal DefaultValue,
    decimal Min,
    decimal Max,
    string Unit,
    string Source);

/// <summary>
/// Every configurable MF-03/MF-05 number. Defaults follow HRConnect/docs; Platform Admin can override
/// them at runtime (stored in system_setting). Adding a number = adding one entry here.
/// </summary>
public static class BusinessSettingKeys
{
    public const string Mf02ClientOwnershipDays = "mf02.client_ownership_days";
    public const string HeadhuntFeeMultiplier = "mf05.headhunt.fee_multiplier";
    public const string HeadhuntWarrantyDays = "mf05.headhunt.warranty_days";
    public const string HeadhuntPaymentDueDays = "mf05.headhunt.payment_due_days";
    public const string CvSourcingAffiliateSharePercent = "mf05.cv_sourcing.affiliate_share_percent";
    public const string CvSourcingReviewDays = "mf05.cv_sourcing.review_days";
    public const string CvSourcingPricePerCv = "mf05.cv_sourcing.price_per_cv";
    public const string CvSourcingDepositPercent = "mf05.cv_sourcing.deposit_percent";
    public const string CvSourcingPaymentDueDays = "mf05.cv_sourcing.payment_due_days";
    public const string FeeDueReminderDays = "mf05.fee.due_reminder_days";
    public const string ReplacementFillWindowDays = "mf05.replacement.fill_window_days";
    public const string ReplacementExtensionDays = "mf05.replacement.extension_days";
    public const string ReplacementRefundPercent = "mf05.replacement.refund_percent";
    public const string PlacementStartDateCorrectionDays = "mf05.placement.start_date_correction_days";
    public const string CvApplicationFreeActiveLimit = "mf01.cv_application.free_active_limit";
    public const string CvApplicationFreeCooldownMonths = "mf01.cv_application.free_cooldown_months";
    public const string JobTemplatePageSizeDefault = "mf01.job_template.page_size_default";
    public const string JobTemplatePageSizeMax = "mf01.job_template.page_size_max";
    public const string AffiliateRatingWeightHire = "affiliate.rating.weight_hire";
    public const string AffiliateRatingWeightShortlist = "affiliate.rating.weight_shortlist";
    public const string AffiliateRatingHireRateTarget = "affiliate.rating.hire_rate_target";
    public const string AffiliateRatingMinSubmissions = "affiliate.rating.min_submissions";
    public const string AffiliateRatingExcellentMin = "affiliate.rating.excellent_min";
    public const string AffiliateRatingGoodMin = "affiliate.rating.good_min";
    public const string AffiliateRatingAverageMin = "affiliate.rating.average_min";
    public const string AffiliateTierSilverBonusPercent = "affiliate.tier.silver_bonus_percent";
    public const string AffiliateTierGoldBonusPercent = "affiliate.tier.gold_bonus_percent";
    public const string CvQualityHighScoreThreshold = "affiliate.cv_quality.high_score_threshold";
    public const string CvQualityHighBonusPercent = "affiliate.cv_quality.high_bonus_percent";
    public const string CommissionMaxTotalBonusPercent = "affiliate.commission.max_total_bonus_percent";
    public const string DisputeWindowDays = "dispute.window_days";
    public const string ContactRateLimitPerHour = "contact.rate_limit_per_hour";
    public const string ConsentExpirationHours = "consent.expiration_hours";
    public const string ConsentResendCooldownMinutes = "consent.resend_cooldown_minutes";
    public const string ConsentMaxEmailSends = "consent.max_email_sends";
    public const string JobMatchMinScore = "job_match.min_score";
    public const string JobMatchMaxNotificationsPerDay = "job_match.max_notifications_per_day";
    public const string JobMatchExpiryDays = "job_match.expiry_days";
    public const string AiScoringMustHaveWeight = "mf03.ai_scoring.must_have_weight";
    public const string AiScoringShouldHaveWeight = "mf03.ai_scoring.should_have_weight";
    public const string AiScoringSemanticWeight = "mf03.ai_scoring.semantic_weight";
    public const string AiScoringLlmFitWeight = "mf03.ai_scoring.llm_fit_weight";
    public const string AiScoringKnockoutCapScore = "mf03.ai_scoring.knockout_cap_score";

    public static readonly string[] AiScoringWeightKeys =
    [
        AiScoringMustHaveWeight,
        AiScoringShouldHaveWeight,
        AiScoringSemanticWeight,
        AiScoringLlmFitWeight,
    ];

    public static readonly IReadOnlyList<BusinessSettingDefinition> All =
    [
        new(Mf02ClientOwnershipDays, "MF02", "Thời hạn doanh nghiệp sở hữu Candidate",
            "Số ngày một doanh nghiệp được ưu tiên xử lý Candidate sau khi đã nhận hồ sơ qua HEADHUNT_COD hoặc CV_SOURCING. Trong thời hạn này Affiliate khác không thể giới thiệu lại Candidate cho cùng doanh nghiệp.",
            BusinessSettingType.Integer, 30m, 1m, 365m, "ngày", "Quy tắc phí, quyền sở hữu Candidate 30 ngày"),
        new(HeadhuntFeeMultiplier, "HEADHUNT_COD", "Hệ số phí dịch vụ",
            "Phí dịch vụ thành công = lương gross tháng trong offer × hệ số này (mặc định 1,5 tháng lương gross; Internal HR chốt lại theo từng job khi duyệt), tính khi ứng viên bắt đầu đi làm.",
            BusinessSettingType.Decimal, 1.5m, 0.1m, 10m, "× lương", "QUY-TAC-PHI-VA-HOA-HONG-3-DICH-VU.md, mục 5 (đã chốt 1,5)"),
        new(HeadhuntWarrantyDays, "HEADHUNT_COD", "Số ngày bảo hành",
            "Thời hạn bảo hành thay thế ứng viên (mặc định 30 ngày hoặc theo thỏa thuận hợp đồng riêng).",
            BusinessSettingType.Integer, 30m, 1m, 365m, "ngày", "HEADHUNT_COD model, bảo hành 30 ngày"),
        new(HeadhuntPaymentDueDays, "HEADHUNT_COD", "Hạn thanh toán phí",
            "Số ngày Client phải trả phí, tính từ ngày ứng viên đi làm; quá hạn thì công nợ chuyển OVERDUE.",
            BusinessSettingType.Integer, 20m, 1m, 120m, "ngày", "HEADHUNT_COD model, mục 8"),
        new(CvSourcingAffiliateSharePercent, "CV_SOURCING", "Tỷ lệ quỹ hoa hồng Affiliate",
            "Quỹ hoa hồng = phí dịch vụ CV_SOURCING × tỷ lệ này, chia theo số CV được tính quota.",
            BusinessSettingType.Decimal, 60m, 0m, 100m, "%", "CV_SOURCING model, mục 5 (BR-CVS-09)"),
        new(CvSourcingReviewDays, "CV_SOURCING", "Thời hạn Client xem xét CV",
            "Số ngày Client được chấp nhận hoặc từ chối một CV đã giao; hết hạn mà không phản hồi thì CV được tính là đã chấp nhận.",
            BusinessSettingType.Integer, 7m, 1m, 30m, "ngày", "Quy tắc phí, mục 2"),
        new(CvSourcingPricePerCv, "CV_SOURCING", "Đơn giá mặc định cho mỗi CV đạt yêu cầu",
            "Đơn giá đề xuất/mặc định khi tạo job CV Sourcing (mặc định 600.000 VNĐ/CV).",
            BusinessSettingType.Decimal, 600000m, 1000m, 100000000m, "VNĐ/CV", "Quy tắc phí, mục 2"),
        new(CvSourcingDepositPercent, "CV_SOURCING", "Tỷ lệ đặt cọc CV Sourcing",
            "Tỷ lệ đặt cọc gói CV_SOURCING khi duyệt job (mặc định 50%).",
            BusinessSettingType.Decimal, 50m, 0m, 100m, "%", "Quy tắc phí, mục 2"),
        new(CvSourcingPaymentDueDays, "CV_SOURCING", "Hạn thanh toán phí CV Sourcing",
            "Số ngày Client phải hoàn tất thanh toán phần phí còn lại của gói CV Sourcing.",
            BusinessSettingType.Integer, 20m, 1m, 120m, "ngày", "Quy tắc phí, mục 2"),
        new(CvApplicationFreeActiveLimit, "CV_APPLICATION", "Số tin miễn phí mở đồng thời",
            "Số lượng tin tuyển dụng gói Miễn Phí (FREE) tối đa được phép mở cùng lúc cho một doanh nghiệp.",
            BusinessSettingType.Integer, 1m, 1m, 10m, "tin", "Quy tắc gói đăng tin"),
        new(CvApplicationFreeCooldownMonths, "CV_APPLICATION", "Chu kỳ đăng tin miễn phí",
            "Khoảng thời gian giãn cách tối thiểu giữa hai lần đăng tin miễn phí của một doanh nghiệp.",
            BusinessSettingType.Integer, 2m, 0m, 24m, "tháng", "Quy tắc gói đăng tin"),
        new(FeeDueReminderDays, "SERVICE_FEE", "Số ngày nhắc trước hạn thanh toán",
            "Phí dịch vụ còn bằng hoặc ít hơn số ngày này tới hạn thì chuyển sang DUE (Sắp đến hạn) và nhắc Client.",
            BusinessSettingType.Integer, 5m, 1m, 30m, "ngày", "QUY-TAC-PHI-VA-HOA-HONG-3-DICH-VU.md, mục 1.1"),
        new(ContactRateLimitPerHour, "CONTACT", "Số yêu cầu liên hệ tối đa mỗi giờ",
            "Số lần một địa chỉ IP được gửi form liên hệ công khai trong 1 giờ; vượt quá thì trả 429.",
            BusinessSettingType.Integer, 5m, 1m, 100m, "lần", "main-flows.md, form liên hệ"),
        new(ConsentExpirationHours, "MF02", "Thời hạn ứng viên xác nhận lượt giới thiệu",
            "Số giờ ứng viên có để đồng ý hoặc từ chối lượt Affiliate giới thiệu; quá hạn thì lượt nộp hết hạn. Áp dụng cho lượt gửi mới và lượt gửi lại.",
            BusinessSettingType.Integer, 48m, 1m, 168m, "giờ", "main-flows.md, MF-02 nhánh B, SF-03"),
        new(ConsentResendCooldownMinutes, "MF02", "Thời gian chờ giữa hai lần gửi lại email xác nhận",
            "Affiliate phải chờ ngần này phút mới được gửi lại email xác nhận cho ứng viên.",
            BusinessSettingType.Integer, 2m, 1m, 60m, "phút", "main-flows.md, MF-02 nhánh B, SF-03"),
        new(ConsentMaxEmailSends, "MF02", "Số lần gửi email xác nhận tối đa",
            "Tổng số email xác nhận (kể cả lần đầu) được gửi cho một lượt giới thiệu.",
            BusinessSettingType.Integer, 5m, 1m, 10m, "lần", "main-flows.md, MF-02 nhánh B, SF-03"),
        new(JobMatchMinScore, "JOB_MATCH", "Điểm tối thiểu để gợi ý việc",
            "Điểm tương đồng CV↔JD (0-100) từ mức này trở lên mới hiện trong mục Việc phù hợp và được gửi thông báo cho ứng viên.",
            BusinessSettingType.Decimal, 70m, 0m, 100m, "điểm", "main-flows.md, gợi ý việc làm"),
        new(JobMatchMaxNotificationsPerDay, "JOB_MATCH", "Số thông báo việc phù hợp tối đa mỗi ngày",
            "Mỗi ứng viên nhận tối đa ngần này thông báo việc phù hợp trong một ngày; gợi ý vẫn hiện trong danh sách. 0 là tắt thông báo.",
            BusinessSettingType.Integer, 3m, 0m, 20m, "thông báo", "main-flows.md, gợi ý việc làm"),
        new(JobMatchExpiryDays, "JOB_MATCH", "Thời hạn hiển thị gợi ý việc",
            "Số ngày một gợi ý việc còn hiện cho ứng viên kể từ lúc được chấm.",
            BusinessSettingType.Integer, 14m, 1m, 90m, "ngày", "main-flows.md, gợi ý việc làm"),
        new(DisputeWindowDays, "DISPUTE", "Thời hạn khiếu nại trùng ứng viên",
            "Số ngày Affiliate được khiếu nại kể từ lúc lượt nộp bị chặn trùng, hoặc từ lúc ứng viên đi làm (khiếu nại attribution). Bằng thời hạn bảo hành để khiếu nại kịp trước khi hoa hồng được duyệt chi.",
            BusinessSettingType.Integer, 30m, 1m, 180m, "ngày", "main-flows.md, SF-04"),
        new(ReplacementFillWindowDays, "HEADHUNT_COD", "Hạn tìm người thay thế",
            "Số ngày kể từ khi suất thay thế được mở (Client đã trả phí). Quá hạn mà chưa có người đi làm thì suất được gia hạn một lần trước khi hết hạn.",
            BusinessSettingType.Integer, 30m, 1m, 180m, "ngày", "main-flows.md, MF-05 suất thay thế"),
        new(ReplacementExtensionDays, "HEADHUNT_COD", "Số ngày gia hạn suất thay thế",
            "Hết hạn tìm người mà chưa có người đi làm thì hệ thống tự gia hạn suất một lần với số ngày này. Đặt 0 để không gia hạn.",
            BusinessSettingType.Integer, 30m, 0m, 180m, "ngày", "main-flows.md, MF-05 suất thay thế"),
        new(ReplacementRefundPercent, "HEADHUNT_COD", "Tỷ lệ hoàn phí khi hết hạn thay thế",
            "Phần trăm phí dịch vụ hoàn cho Client khi suất thay thế hết hạn (sau khi đã gia hạn) mà chưa có hồ sơ nào được chuyển cho Client. Đặt 0 để không hoàn.",
            BusinessSettingType.Decimal, 30m, 0m, 100m, "%", "main-flows.md, MF-05 suất thay thế"),
        new(PlacementStartDateCorrectionDays, "HEADHUNT_COD", "Hạn sửa ngày đi làm thực tế",
            "Số ngày kể từ lúc Client xác nhận nhận việc mà Internal HR còn được sửa ngày đi làm thực tế (và chỉ khi phí dịch vụ chưa thanh toán). Ngày bảo hành và hạn phí dời theo.",
            BusinessSettingType.Integer, 7m, 1m, 60m, "ngày", "main-flows.md, MF-04 sửa ngày đi làm"),
        new(JobTemplatePageSizeDefault, "JOB_TEMPLATE", "Số mẫu JD mỗi trang (mặc định)",
            "Số mẫu JD hiển thị mỗi trang khi Client tìm mẫu ở bước 2 của form tạo job.",
            BusinessSettingType.Integer, 8m, 1m, 50m, "mẫu", "main-flows.md, MF-01 thư viện mẫu JD"),
        new(JobTemplatePageSizeMax, "JOB_TEMPLATE", "Số mẫu JD tối đa mỗi trang",
            "Giới hạn trên cho tham số pageSize khi tìm mẫu JD.",
            BusinessSettingType.Integer, 20m, 1m, 100m, "mẫu", "main-flows.md, MF-01 thư viện mẫu JD"),
        new(AffiliateRatingWeightHire, "AFFILIATE_RATING", "Trọng số tỷ lệ tuyển được",
            "Trọng số của tỷ lệ tuyển được trong công thức tính QualityRating của Affiliate (mặc định 0.7).",
            BusinessSettingType.Decimal, 0.7m, 0m, 1m, "trọng số", "main-flows.md, MF-05 đánh giá Affiliate"),
        new(AffiliateRatingWeightShortlist, "AFFILIATE_RATING", "Trọng số tỷ lệ qua sàng lọc",
            "Trọng số của tỷ lệ CV qua sàng lọc trong công thức tính QualityRating của Affiliate (mặc định 0.3).",
            BusinessSettingType.Decimal, 0.3m, 0m, 1m, "trọng số", "main-flows.md, MF-05 đánh giá Affiliate"),
        new(AffiliateRatingHireRateTarget, "AFFILIATE_RATING", "Mục tiêu tỷ lệ tuyển được",
            "Mục tiêu tỷ lệ tuyển được để đạt điểm tối đa phần tuyển dụng (mặc định 0.20 = 20%).",
            BusinessSettingType.Decimal, 0.20m, 0.01m, 1m, "tỷ lệ", "main-flows.md, MF-05 đánh giá Affiliate"),
        new(AffiliateRatingMinSubmissions, "AFFILIATE_RATING", "Số lượt nộp tối thiểu để xếp hạng",
            "Số lượt nộp tối thiểu trong kỳ để được đánh giá xếp hạng và tính QualityRating (dưới ngưỡng này được gắn nhãn NEW).",
            BusinessSettingType.Integer, 5m, 1m, 100m, "lượt", "main-flows.md, MF-05 đánh giá Affiliate"),
        new(AffiliateRatingExcellentMin, "AFFILIATE_RATING", "Ngưỡng đánh giá Xuất sắc (EXCELLENT)",
            "Điểm QualityRating tối thiểu để đạt xếp loại EXCELLENT (mặc định 4.0).",
            BusinessSettingType.Decimal, 4.0m, 0m, 5m, "điểm", "main-flows.md, MF-05 đánh giá Affiliate"),
        new(AffiliateRatingGoodMin, "AFFILIATE_RATING", "Ngưỡng đánh giá Tốt (GOOD)",
            "Điểm QualityRating tối thiểu để đạt xếp loại GOOD (mặc định 3.0).",
            BusinessSettingType.Decimal, 3.0m, 0m, 5m, "điểm", "main-flows.md, MF-05 đánh giá Affiliate"),
        new(AffiliateRatingAverageMin, "AFFILIATE_RATING", "Ngưỡng đánh giá Trung bình (AVERAGE)",
            "Điểm QualityRating tối thiểu để đạt xếp loại AVERAGE (mặc định 2.0). Dưới ngưỡng này là LOW.",
            BusinessSettingType.Decimal, 2.0m, 0m, 5m, "điểm", "main-flows.md, MF-05 đánh giá Affiliate"),
        new(AffiliateTierSilverBonusPercent, "AFFILIATE_RATING", "Thưởng hoa hồng hạng Bạc (%)",
            "Phần trăm cộng thêm trên hoa hồng gốc cho Affiliate đạt hạng Bạc (xếp loại Tốt / GOOD).",
            BusinessSettingType.Decimal, 2m, 0m, 20m, "%", "main-flows.md, MF-05 phân hạng Affiliate"),
        new(AffiliateTierGoldBonusPercent, "AFFILIATE_RATING", "Thưởng hoa hồng hạng Vàng (%)",
            "Phần trăm cộng thêm trên hoa hồng gốc cho Affiliate đạt hạng Vàng (xếp loại Xuất sắc / EXCELLENT).",
            BusinessSettingType.Decimal, 5m, 0m, 30m, "%", "main-flows.md, MF-05 phân hạng Affiliate"),
        new(CvQualityHighScoreThreshold, "AFFILIATE_RATING", "Ngưỡng điểm AI Match chất lượng CV cao",
            "Điểm AI Match tối thiểu (hoặc mức HIGH) để hồ sơ được tính thưởng chất lượng CV khi tuyển dụng thành công.",
            BusinessSettingType.Decimal, 85m, 50m, 100m, "điểm", "main-flows.md, MF-05 thưởng chất lượng CV"),
        new(CvQualityHighBonusPercent, "AFFILIATE_RATING", "Thưởng chất lượng CV đạt chuẩn cao (%)",
            "Phần trăm cộng thêm trên hoa hồng gốc khi hồ sơ có độ phù hợp AI cao và đã được con người xác nhận kết quả.",
            BusinessSettingType.Decimal, 2m, 0m, 15m, "%", "main-flows.md, MF-05 thưởng chất lượng CV"),
        new(CommissionMaxTotalBonusPercent, "AFFILIATE_RATING", "Trần tổng thưởng hoa hồng tối đa (%)",
            "Giới hạn tối đa tổng phần trăm cộng thêm (Hạng Affiliate + Chất lượng CV) trên hoa hồng gốc để bảo vệ biên lợi nhuận.",
            BusinessSettingType.Decimal, 15m, 0m, 50m, "%", "main-flows.md, MF-05 bảo vệ biên lợi nhuận"),
        new(AiScoringMustHaveWeight, "AI_SCORING", "Trọng số tiêu chí bắt buộc MUST_HAVE (%)",
            "Tỷ trọng của mức độ đáp ứng các tiêu chí bắt buộc (MUST_HAVE) trong công thức chấm điểm CV–JD. Tổng 4 trọng số phải bằng 100%.",
            BusinessSettingType.Decimal, 50m, 0m, 100m, "%", "ai-service-v2/app/scoring.py"),
        new(AiScoringShouldHaveWeight, "AI_SCORING", "Trọng số tiêu chí ưu tiên SHOULD_HAVE (%)",
            "Tỷ trọng của mức độ đáp ứng các tiêu chí ưu tiên (SHOULD_HAVE) trong công thức chấm điểm CV–JD. Tổng 4 trọng số phải bằng 100%.",
            BusinessSettingType.Decimal, 20m, 0m, 100m, "%", "ai-service-v2/app/scoring.py"),
        new(AiScoringSemanticWeight, "AI_SCORING", "Trọng số tương đồng ngữ nghĩa Semantic (%)",
            "Tỷ trọng của độ tương đồng ngữ nghĩa Sentence-BERT giữa CV và JD. Tổng 4 trọng số phải bằng 100%.",
            BusinessSettingType.Decimal, 15m, 0m, 100m, "%", "ai-service-v2/app/scoring.py"),
        new(AiScoringLlmFitWeight, "AI_SCORING", "Trọng số mức phù hợp tổng thể LLM Fit (%)",
            "Tỷ trọng của đánh giá mức phù hợp tổng thể từ LLM. Tổng 4 trọng số phải bằng 100%.",
            BusinessSettingType.Decimal, 15m, 0m, 100m, "%", "ai-service-v2/app/scoring.py"),
        new(AiScoringKnockoutCapScore, "AI_SCORING", "Trần điểm Knockout khi thiếu tiêu chí bắt buộc (điểm)",
            "Điểm tối đa của hồ sơ nếu thiếu ít nhất một tiêu chí bắt buộc (MUST_HAVE = NOT_FOUND).",
            BusinessSettingType.Decimal, 59m, 0m, 100m, "điểm", "ai-service-v2/app/scoring.py"),
    ];

    public static BusinessSettingDefinition Get(string key) =>
        All.FirstOrDefault(d => d.Key == key) ?? throw new KeyNotFoundException($"Unknown business setting '{key}'.");

    public static string Format(decimal value) => value.ToString(CultureInfo.InvariantCulture);

    public static bool TryParse(BusinessSettingDefinition definition, string? raw, out decimal value)
    {
        value = 0;
        if (!decimal.TryParse(raw, NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed))
        {
            return false;
        }

        if (definition.Type == BusinessSettingType.Integer && parsed != decimal.Truncate(parsed))
        {
            return false;
        }

        if (parsed < definition.Min || parsed > definition.Max)
        {
            return false;
        }

        value = parsed;
        return true;
    }
}

/// <summary>Reads configurable business numbers: the Admin override if present, otherwise the documented default.</summary>
public interface IAdminBusinessSettings
{
    Task<decimal> GetDecimalAsync(string key, CancellationToken cancellationToken = default);

    Task<int> GetIntAsync(string key, CancellationToken cancellationToken = default);
}
