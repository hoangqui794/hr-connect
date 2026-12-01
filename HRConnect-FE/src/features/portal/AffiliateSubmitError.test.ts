import { describe, expect, it } from 'vitest';
import { classifyAffiliateSubmitError } from './AffiliatePages';

const makeAxiosConflict = (
  message: string,
  errorCode?: string,
  details?: Record<string, unknown>
) => ({
  isAxiosError: true,
  response: {
    status: 409,
    data: {
      success: false,
      message,
      ...(errorCode ? { errorCode } : {}),
      ...(details ? { details } : {}),
    },
  },
});

describe('classifyAffiliateSubmitError', () => {
  it('classifies CANDIDATE_OWNED_BY_CLIENT as client_owned', () => {
    const result = classifyAffiliateSubmitError(
      makeAxiosConflict(
        'Candidate đang trong thời hạn được doanh nghiệp này ưu tiên xử lý.',
        'CANDIDATE_OWNED_BY_CLIENT'
      )
    );
    expect(result).toEqual({
      kind: 'client_owned',
      message: 'Candidate đang trong thời hạn được doanh nghiệp này ưu tiên xử lý.',
    });
  });

  it('classifies message-only client ownership notice as client_owned', () => {
    const result = classifyAffiliateSubmitError(
      makeAxiosConflict('Candidate đang trong thời hạn được doanh nghiệp này ưu tiên xử lý.')
    );
    expect(result.kind).toBe('client_owned');
  });

  it('classifies CANDIDATE_ALREADY_SUBMITTED as already_submitted', () => {
    const result = classifyAffiliateSubmitError(
      makeAxiosConflict(
        'Ứng viên đã được nộp vào công việc này trước đó.',
        'CANDIDATE_ALREADY_SUBMITTED'
      )
    );
    expect(result).toEqual({
      kind: 'already_submitted',
      message: 'Ứng viên đã được nộp vào công việc này trước đó.',
    });
  });

  it('classifies email and phone mismatch as identity_mismatch', () => {
    const result = classifyAffiliateSubmitError(
      makeAxiosConflict('Email và số điện thoại không khớp với cùng một hồ sơ Candidate.')
    );
    expect(result).toEqual({
      kind: 'identity_mismatch',
      message: 'Email và số điện thoại không khớp với cùng một hồ sơ Candidate.',
    });
  });

  it('keeps unrelated candidate account status errors as generic', () => {
    const result = classifyAffiliateSubmitError(
      makeAxiosConflict('Tài khoản Candidate đang bị khóa.', 'CANDIDATE_ACCOUNT_NOT_ACTIVE')
    );
    expect(result).toEqual({
      kind: 'generic',
      message: 'Tài khoản Candidate đang bị khóa.',
    });
  });

  it('classifies own PENDING_CONSENT resubmission as own_already_submitted with submissionId', () => {
    const result = classifyAffiliateSubmitError(
      makeAxiosConflict(
        'Bạn đã giới thiệu ứng viên này vào vị trí này và đang chờ ứng viên xác nhận.',
        'CANDIDATE_ALREADY_SUBMITTED',
        {
          isOwnSubmission: true,
          existingSubmissionId: 'sub-123',
          existingSubmissionStatus: 'PENDING_CONSENT',
        }
      )
    );
    expect(result).toEqual({
      kind: 'own_already_submitted',
      message: 'Bạn đã giới thiệu ứng viên này vào vị trí này và đang chờ ứng viên xác nhận.',
      existingSubmissionId: 'sub-123',
      existingSubmissionStatus: 'PENDING_CONSENT',
    });
  });

  it('classifies own ACCEPTED resubmission as own_already_submitted', () => {
    const result = classifyAffiliateSubmitError(
      makeAxiosConflict(
        'Bạn đã giới thiệu ứng viên này vào vị trí này trước đó.',
        'CANDIDATE_ALREADY_SUBMITTED',
        {
          isOwnSubmission: true,
          existingSubmissionId: 'sub-456',
          existingSubmissionStatus: 'ACCEPTED',
        }
      )
    );
    expect(result).toEqual({
      kind: 'own_already_submitted',
      message: 'Bạn đã giới thiệu ứng viên này vào vị trí này trước đó.',
      existingSubmissionId: 'sub-456',
      existingSubmissionStatus: 'ACCEPTED',
    });
  });

  it('classifies own 30-day client ownership conflict as own_client_owned', () => {
    const result = classifyAffiliateSubmitError(
      makeAxiosConflict(
        'Bạn đã giới thiệu ứng viên này cho doanh nghiệp này trong vòng 30 ngày qua nên tạm thời không thể nộp vào vị trí khác của cùng doanh nghiệp.',
        'CANDIDATE_OWNED_BY_CLIENT',
        {
          isOwnSubmission: true,
          existingSubmissionId: 'sub-789',
          ownershipDays: 30,
        }
      )
    );
    expect(result).toEqual({
      kind: 'own_client_owned',
      message:
        'Bạn đã giới thiệu ứng viên này cho doanh nghiệp này trong vòng 30 ngày qua nên tạm thời không thể nộp vào vị trí khác của cùng doanh nghiệp.',
      existingSubmissionId: 'sub-789',
      ownershipDays: 30,
    });
  });
});
