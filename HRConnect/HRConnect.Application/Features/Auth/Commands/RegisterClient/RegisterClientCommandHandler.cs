using System.Text.Json;
using HRConnect.Application.Common.Exceptions;
using HRConnect.Application.Common.Interfaces;
using HRConnect.Application.Common.Interfaces.Repositories;
using HRConnect.Application.Common.Models;
using HRConnect.Application.Common.Utilities;
using HRConnect.Domain.Entities;
using MediatR;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace HRConnect.Application.Features.Auth.Commands.RegisterClient;

public class RegisterClientCommandHandler : IRequestHandler<RegisterClientCommand, RegisterClientResponse>
{
    private readonly IUserRepository _userRepository;
    private readonly IUserEmailIdentityRepository _userEmailIdentityRepository;
    private readonly ICompanyRepository _companyRepository;
    private readonly ICompanyUserRepository _companyUserRepository;
    private readonly ICompanyVerificationRequestRepository _companyVerificationRequestRepository;
    private readonly IUserTokenRepository _userTokenRepository;
    private readonly IEmailOutboxRepository _emailOutboxRepository;
    private readonly IAuditLogService _auditLogService;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IPasswordHasher _passwordHasher;
    private readonly IOtpService _otpService;
    private readonly IPhoneNormalizer _phoneNormalizer;
    private readonly IEmailNormalizer _emailNormalizer;
    private readonly IEmailService _emailService;
    private readonly AuthenticationSettings _authSettings;
    private readonly ILogger<RegisterClientCommandHandler> _logger;

    public RegisterClientCommandHandler(
        IUserRepository userRepository,
        IUserEmailIdentityRepository userEmailIdentityRepository,
        ICompanyRepository companyRepository,
        ICompanyUserRepository companyUserRepository,
        ICompanyVerificationRequestRepository companyVerificationRequestRepository,
        IUserTokenRepository userTokenRepository,
        IEmailOutboxRepository emailOutboxRepository,
        IAuditLogService auditLogService,
        IUnitOfWork unitOfWork,
        IPasswordHasher passwordHasher,
        IOtpService otpService,
        IPhoneNormalizer phoneNormalizer,
        IEmailNormalizer emailNormalizer,
        IEmailService emailService,
        IOptions<AuthenticationSettings> authOptions,
        ILogger<RegisterClientCommandHandler> logger)
    {
        _userRepository = userRepository;
        _userEmailIdentityRepository = userEmailIdentityRepository;
        _companyRepository = companyRepository;
        _companyUserRepository = companyUserRepository;
        _companyVerificationRequestRepository = companyVerificationRequestRepository;
        _userTokenRepository = userTokenRepository;
        _emailOutboxRepository = emailOutboxRepository;
        _auditLogService = auditLogService;
        _unitOfWork = unitOfWork;
        _passwordHasher = passwordHasher;
        _otpService = otpService;
        _phoneNormalizer = phoneNormalizer;
        _emailNormalizer = emailNormalizer;
        _emailService = emailService;
        _authSettings = authOptions.Value;
        _logger = logger;
    }

    public async Task<RegisterClientResponse> Handle(RegisterClientCommand request, CancellationToken cancellationToken)
    {
        // 1. Chuẩn hóa email và số điện thoại
        var normalizedEmail = _emailNormalizer.Normalize(request.Email);
        var normalizedPhone = _phoneNormalizer.Normalize(request.Phone);

        if (string.IsNullOrWhiteSpace(normalizedEmail))
        {
            throw new BadRequestException("Email không hợp lệ.");
        }

        // 2. Kiểm tra nếu app_user đã tồn tại theo normalized email (case-insensitive)
        var userExists = await _userRepository.ExistsByEmailAsync(normalizedEmail, cancellationToken);
        if (userExists)
        {
            var existingUser = await _userRepository.GetByEmailAsync(normalizedEmail, cancellationToken);
            if (existingUser != null &&
                existingUser.EmailVerifiedAt == null &&
                string.Equals(existingUser.Status, "PENDING", StringComparison.OrdinalIgnoreCase))
            {
                throw new ConflictException(
                    "Email đang chờ xác thực. Vui lòng quay lại màn hình nhập OTP và bấm gửi lại mã nếu mã cũ đã hết hạn.",
                    "EMAIL_PENDING_VERIFICATION");
            }

            // A company whose verification was rejected resubmits by registering again with the same e-mail and
            // the same password (proof that the caller owns the verified account).
            if (existingUser != null && existingUser.EmailVerifiedAt != null)
            {
                var rejected = await _companyVerificationRequestRepository.GetByUserIdAsync(existingUser.UserId, cancellationToken);
                if (rejected != null && string.Equals(rejected.Status, "REJECTED", StringComparison.OrdinalIgnoreCase))
                {
                    return await ResubmitRejectedCompanyAsync(existingUser, rejected, request, cancellationToken);
                }
            }

            _logger.LogWarning("Đăng ký Client thất bại: Email {Email} đã tồn tại trong hệ thống.", normalizedEmail);
            throw new ConflictException(
                "Email này đã được sử dụng để đăng ký tài khoản. Bạn vui lòng sử dụng tính năng Đăng nhập hoặc Quên mật khẩu.",
                "EMAIL_ALREADY_REGISTERED");
        }

        var activeIdentity = await _userEmailIdentityRepository.GetActiveByNormalizedEmailAsync(normalizedEmail, cancellationToken);
        if (activeIdentity != null)
        {
            _logger.LogWarning("Đăng ký Client thất bại: Email đã thuộc một danh tính tài khoản đang hoạt động.");
            var maskedPrimary = EmailMasker.Mask(activeIdentity.User?.Email);
            var details = new Dictionary<string, object?>
            {
                ["MaskedPrimaryEmail"] = maskedPrimary,
                ["CanSplit"] = true
            };

            throw new ConflictException(
                $"Email này hiện đang được liên kết làm email phụ của tài khoản {maskedPrimary}. Bạn có thể đăng nhập bằng email này với mật khẩu của bạn, hoặc tách ra để tạo tài khoản riêng.",
                "EMAIL_ALREADY_LINKED_AS_ALIAS",
                details);
        }

        // 3. Nếu có mã số thuế, kiểm tra trùng TaxCode trong hệ thống doanh nghiệp
        if (!string.IsNullOrWhiteSpace(request.TaxCode))
        {
            var taxCodeExists = await _companyRepository.ExistsByTaxCodeAsync(request.TaxCode.Trim(), cancellationToken);
            if (taxCodeExists)
            {
                _logger.LogWarning("Đăng ký Client thất bại: Mã số thuế {TaxCode} đã tồn tại trong hệ thống.", request.TaxCode);
                throw new ConflictException("Mã số thuế này đã được đăng ký bởi một doanh nghiệp khác.");
            }
        }

        // 4. Bắt đầu Database Transaction nguyên tử
        await _unitOfWork.BeginTransactionAsync(cancellationToken);

        try
        {
            var now = DateTime.UtcNow;

            // 5. Tạo mới AppUser (status = PENDING, email_verified_at = null)
            // QUY TẮC: KHÔNG gán vai trò CLIENT_COMPANY_USER tại thời điểm đăng ký
            var newUser = new AppUser
            {
                UserId = Guid.NewGuid(),
                Email = request.Email.Trim(),
                PasswordHash = _passwordHasher.Hash(request.Password),
                DisplayName = request.FullName.Trim(),
                Phone = request.Phone?.Trim(),
                NormalizedPhone = normalizedPhone,
                Status = "PENDING",
                EmailVerifiedAt = null,
                CreatedAt = now,
                UpdatedAt = now
            };

            await _userRepository.AddAsync(newUser, cancellationToken);
            await _userEmailIdentityRepository.AddAsync(new UserEmailIdentity
            {
                EmailIdentityId = Guid.NewGuid(),
                UserId = newUser.UserId,
                Email = newUser.Email,
                NormalizedEmail = normalizedEmail,
                Kind = "PRIMARY",
                Status = "PENDING",
                VerificationSource = "REGISTRATION",
                CreatedAt = now,
                UpdatedAt = now,
                ConcurrencyToken = Guid.NewGuid()
            }, cancellationToken);

            // 6. Tạo mới bản ghi Company (status = PENDING)
            var newCompany = new Company
            {
                CompanyId = Guid.NewGuid(),
                CompanyName = request.CompanyName.Trim(),
                TaxCode = request.TaxCode?.Trim(),
                VerificationStatus = "PENDING",
                CreatedAt = now,
                UpdatedAt = now
            };

            await _companyRepository.AddAsync(newCompany, cancellationToken);

            // 7. Tạo quan hệ CompanyUser (status = ACTIVE)
            var newCompanyUser = new CompanyUser
            {
                CompanyUserId = Guid.NewGuid(),
                CompanyId = newCompany.CompanyId,
                UserId = newUser.UserId,
                RoleInCompany = "Primary Contact",
                IsPrimaryContact = true,
                Status = "ACTIVE",
                CreatedAt = now,
                UpdatedAt = now
            };

            await _companyUserRepository.AddAsync(newCompanyUser, cancellationToken);

            // 8. Tạo yêu cầu xác thực doanh nghiệp (company_verification_request)
            var verificationRequest = new CompanyVerificationRequest
            {
                CompanyVerificationRequestId = Guid.NewGuid(),
                CompanyId = newCompany.CompanyId,
                SubmittedBy = newUser.UserId,
                Status = "PENDING",
                SubmittedPayload = "{}",
                SubmittedAt = now
            };

            await _companyVerificationRequestRepository.AddAsync(verificationRequest, cancellationToken);

            // 9. Sinh mã OTP bảo mật và băm mã trước khi lưu
            var otpLength = _authSettings.Otp?.Length > 0 ? _authSettings.Otp.Length : 6;
            var expirationMinutes = _authSettings.Otp?.ExpirationMinutes > 0 ? _authSettings.Otp.ExpirationMinutes : 15;

            var rawOtp = _otpService.GenerateNumericOtp(otpLength);
            var otpHash = _otpService.HashOtp(rawOtp);

            // 10. Tạo bản ghi UserToken (loại EMAIL_OTP, lưu hash, không lưu raw OTP)
            var userToken = new UserToken
            {
                TokenId = Guid.NewGuid(),
                UserId = newUser.UserId,
                TokenType = "EMAIL_OTP",
                TokenHash = otpHash,
                ExpiresAt = now.AddMinutes(expirationMinutes),
                UsedAt = null,
                AttemptCount = 0,
                CreatedAt = now
            };

            await _userTokenRepository.AddAsync(userToken, cancellationToken);

            // 11. Tạo bản ghi email_outbox
            var outboxPayload = JsonSerializer.Serialize(new
            {
                template = "CLIENT_REGISTRATION_OTP",
                userId = newUser.UserId,
                companyId = newCompany.CompanyId,
                expiresInMinutes = expirationMinutes
            });

            var emailOutbox = new EmailOutbox
            {
                EmailOutboxId = Guid.NewGuid(),
                UserId = newUser.UserId,
                RecipientEmail = newUser.Email,
                TemplateCode = "CLIENT_REGISTRATION_OTP",
                Subject = "Mã xác thực email đăng ký doanh nghiệp HRConnect",
                Payload = outboxPayload,
                Status = "PENDING",
                RetryCount = 0,
                CreatedAt = now
            };

            await _emailOutboxRepository.AddAsync(emailOutbox, cancellationToken);

            await _auditLogService.AddAsync(new AuditEntry
            {
                Action = AuditActions.ClientRegistered,
                EntityType = "COMPANY_VERIFICATION_REQUEST",
                EntityId = verificationRequest.CompanyVerificationRequestId,
                NewValues = new { userId = newUser.UserId, companyId = newCompany.CompanyId, status = "PENDING", accountType = "CLIENT" },
                Source = AuditSources.Api
            }, cancellationToken);

            // 12. Commit Transaction
            await _unitOfWork.CommitTransactionAsync(cancellationToken);

            _logger.LogInformation("Đăng ký thành công tài khoản Client UserId {UserId}, Công ty {CompanyId}. Trạng thái: PENDING.",
                newUser.UserId, newCompany.CompanyId);

            // 13. Chờ nhà cung cấp email phản hồi để không làm mất tác vụ khi request kết thúc.
            // Raw OTP chỉ tồn tại trong bộ nhớ và không được ghi vào log/outbox.
            try
            {
                var email = HRConnect.Application.Common.Email.HrConnectEmailTemplates.RegistrationOtp(
                    request.FullName, rawOtp, expirationMinutes, "Doanh nghiệp tuyển dụng", true);
                var emailResult = await _emailService.SendEmailAsync(
                    newUser.Email, email.Subject, email.HtmlBody, CancellationToken.None);

                if (emailResult.IsSuccess)
                {
                    emailOutbox.Status = "SENT";
                    emailOutbox.SentAt = DateTime.UtcNow;
                }
                else
                {
                    emailOutbox.Status = "FAILED";
                    emailOutbox.RetryCount += 1;
                    emailOutbox.LastError = emailResult.ErrorMessage;
                    _logger.LogError("Lỗi gửi email xác thực OTP Client cho UserId {UserId}: {Error}",
                        newUser.UserId, emailResult.ErrorMessage);
                }

                await _unitOfWork.SaveChangesAsync(CancellationToken.None);
            }
            catch (Exception ex)
            {
                emailOutbox.Status = "FAILED";
                emailOutbox.RetryCount += 1;
                emailOutbox.LastError = ex.Message;
                try
                {
                    await _unitOfWork.SaveChangesAsync(CancellationToken.None);
                }
                catch (Exception saveException)
                {
                    _logger.LogError(saveException,
                        "Không thể cập nhật trạng thái email_outbox {OutboxId}", emailOutbox.EmailOutboxId);
                }

                _logger.LogError(ex, "Lỗi gửi email xác thực OTP Client cho UserId {UserId}", newUser.UserId);
            }

            // 14. Trả về kết quả HTTP 201 Created
            return new RegisterClientResponse
            {
                Success = true,
                Message = "Đăng ký thành công. Vui lòng kiểm tra email để xác thực tài khoản.",
                Data = new RegisterClientData
                {
                    UserId = newUser.UserId,
                    Email = newUser.Email,
                    Status = "PENDING_EMAIL_VERIFICATION"
                }
            };
        }
        catch
        {
            await _unitOfWork.RollbackTransactionAsync(cancellationToken);
            throw;
        }
    }

    private async Task<RegisterClientResponse> ResubmitRejectedCompanyAsync(
        AppUser user, CompanyVerificationRequest rejected, RegisterClientCommand request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(user.PasswordHash) || !_passwordHasher.Verify(request.Password, user.PasswordHash))
        {
            throw new ConflictException(
                "Email này đã đăng ký và hồ sơ doanh nghiệp đã bị từ chối. Nhập đúng mật khẩu của tài khoản để gửi lại hồ sơ.",
                "COMPANY_RESUBMIT_PASSWORD_MISMATCH");
        }

        var company = await _companyRepository.GetByIdAsync(rejected.CompanyId, cancellationToken)
            ?? throw new NotFoundException("Không tìm thấy doanh nghiệp của hồ sơ bị từ chối.");
        var taxCode = request.TaxCode?.Trim();
        if (!string.IsNullOrWhiteSpace(taxCode) &&
            await _companyRepository.ExistsByTaxCodeAsync(taxCode, company.CompanyId, cancellationToken))
        {
            throw new ConflictException("Mã số thuế này đã được đăng ký bởi một doanh nghiệp khác.");
        }

        var now = DateTime.UtcNow;
        var oldValues = new { company.CompanyName, company.TaxCode, rejected.Status, rejected.ReviewNote };
        company.CompanyName = request.CompanyName.Trim();
        company.TaxCode = taxCode;
        company.VerificationStatus = "UNDER_REVIEW";
        company.UpdatedAt = now;
        _companyRepository.Update(company);

        rejected.Status = "UNDER_REVIEW";
        rejected.SubmittedAt = now;
        rejected.ReviewedBy = null;
        rejected.ReviewedAt = null;
        _companyVerificationRequestRepository.Update(rejected);

        await _auditLogService.AddAsync(new AuditEntry
        {
            Action = AuditActions.ClientRegistrationResubmitted,
            EntityType = "COMPANY_VERIFICATION_REQUEST",
            EntityId = rejected.CompanyVerificationRequestId,
            ActorUserId = user.UserId,
            OldValues = oldValues,
            NewValues = new { company.CompanyName, company.TaxCode, rejected.Status }
        }, cancellationToken);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        _logger.LogInformation("Client {UserId} resubmitted rejected company {CompanyId} for verification.", user.UserId, company.CompanyId);
        return new RegisterClientResponse
        {
            Success = true,
            Message = "Đã gửi lại hồ sơ doanh nghiệp. Ban quản trị sẽ xét duyệt lại; bạn sẽ nhận email khi có kết quả.",
            Data = new RegisterClientData { UserId = user.UserId, Email = user.Email, Status = "PENDING_ADMIN_APPROVAL" }
        };
    }
}
