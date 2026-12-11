import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, App as AntApp, Button, Input, Skeleton, Table, Tooltip } from 'antd';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import type { ColumnsType } from 'antd/es/table';
import {
  ArrowLeftOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  CompressOutlined,
  ExpandOutlined,
  ExportOutlined,
  FilePdfOutlined,
  FileTextOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  MailOutlined,
  PhoneOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  StopOutlined,
  TeamOutlined,
  ThunderboltFilled,
  TrophyOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { adminIdentityClaimApi } from '@/services/api/mf02/adminIdentityClaimApi';
import { getApiError, getApiErrorMessage } from '@/services/apiClient';
import { useAuthStore } from '@/stores/authStore';
import type {
  AdminCandidateDuplicateDecision,
  AdminCandidateDuplicateDetail,
  AdminCandidateDuplicateParty,
  AdminCandidateDuplicateSubmission,
  AdminIdentityClaimCvDownloadUrl,
} from '@/types/api/mf02';
import {
  DUPLICATE_STATUS_META,
  RISK_META,
  formatPartyContact,
  orderDuplicateParties,
} from './AdminDuplicateCasesPanel';
import { formatDateTime, StatusBadge } from './adminTheme';
import { initialsOf, Surface, type Tone } from './ui';

const MIN_REASON_LENGTH = 10;

const RESOLUTION_LABELS: Record<string, string> = {
  MERGE: 'Đã hợp nhất về hồ sơ gốc',
  MERGED: 'Đã hợp nhất về hồ sơ gốc',
  DISMISS: 'Đã xác nhận không phải trùng',
  DISMISSED: 'Đã xác nhận không phải trùng',
  NEED_MORE_EVIDENCE: 'Yêu cầu bổ sung bằng chứng',
};

const SUBMISSION_STATUS_LABELS: Record<string, { label: string; tone: Tone }> = {
  PENDING_CONSENT: { label: 'Chờ xác nhận', tone: 'warning' },
  PENDING_IDENTITY_REVIEW: { label: 'Tạm giữ đối chiếu', tone: 'warning' },
  SUBMITTED: { label: 'Đã nộp', tone: 'info' },
  ACCEPTED: { label: 'Đã chấp nhận', tone: 'success' },
  CONSENTED: { label: 'Đã xác nhận', tone: 'success' },
  REJECTED_CONSENT: { label: 'Ứng viên từ chối', tone: 'neutral' },
  REPORTED_UNAUTHORIZED: { label: 'Báo cáo trái phép', tone: 'danger' },
  EXPIRED: { label: 'Hết hạn', tone: 'neutral' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
  BLOCKED_DUPLICATE: { label: 'Đã bị chặn trùng', tone: 'danger' },
  BLOCKED_CLIENT_OWNED: { label: 'Thuộc kho DN', tone: 'warning' },
  CLOSED_DUPLICATE: { label: 'Đóng do trùng', tone: 'neutral' },
};

const SOURCE_LABELS: Record<string, string> = {
  AFFILIATE: 'Affiliate giới thiệu',
  CANDIDATE: 'Ứng viên tự nộp',
  DIRECT: 'Ứng viên tự nộp',
};

const CONSENT_STATUS_LABELS: Record<string, string> = {
  CONFIRMED: 'Đã đồng ý',
  PENDING: 'Chờ xác nhận',
  REJECTED: 'Từ chối',
  REPORTED_UNAUTHORIZED: 'Báo cáo trái phép',
  EXPIRED: 'Hết hạn',
};

const ATTRIBUTION_LABELS: Record<string, string> = {
  ACTIVE: 'Đang giữ quyền',
  SUPERSEDED: 'Đã thay thế',
  VOIDED: 'Đã hủy',
  REVOKED: 'Đã thu hồi',
};

const COMMISSION_LABELS: Record<string, string> = {
  PENDING: 'Chờ duyệt HH',
  EARNED: 'Đã ghi nhận HH',
  PAID: 'Đã chi trả HH',
  VOIDED: 'Đã hủy HH',
  CANCELLED: 'Đã hủy HH',
};

const SIGNAL_LABELS: Record<string, string> = {
  VERIFIED_EMAIL_OWNERSHIP: 'Đã xác minh quyền sở hữu email qua OTP',
  EXACT_CV_AND_NORMALIZED_NAME: 'Trùng khớp 100% file CV và Họ tên',
  CV_CONTENT_SHA256_AND_NAME_MATCH: 'Trùng nội dung file CV (SHA-256) và Họ tên',
  CV_CONTENT_SHA256_MATCH: 'Trùng nội dung file CV (SHA-256)',
  NORMALIZED_PHONE_MATCH: 'Trùng số điện thoại chuẩn hóa',
  NORMALIZED_EMAIL_MATCH: 'Trùng email chuẩn hóa',
  CANDIDATE_IDENTITY_CLAIM: 'Yêu cầu gộp hồ sơ từ ứng viên',
};

const RECOMMENDATION_REASON_LABELS: Record<string, string> = {
  VERIFIED_ACCOUNT_OWNER: 'Ưu tiên giữ hồ sơ đã có tài khoản đăng nhập xác thực.',
  MORE_VALID_BUSINESS_HISTORY: 'Ưu tiên giữ hồ sơ đã có đơn ứng tuyển hoặc xác nhận hợp lệ nhiều hơn.',
  EARLIEST_CANDIDATE_RECORD: 'Ưu tiên giữ hồ sơ được tạo sớm nhất trên hệ thống.',
  DETERMINISTIC_CANDIDATE_ID_TIE_BREAK: 'Chọn hồ sơ gốc theo thứ tự định danh chuẩn hóa.',
};

const QUICK_REASON_PRESETS = [
  {
    label: 'Trùng CV & họ tên',
    reason: 'Đã đối chiếu trùng 100% file CV và họ tên, xác nhận cùng ứng viên nên hợp nhất về hồ sơ gốc.',
  },
  {
    label: 'Khác ứng viên',
    reason: 'Đã đối chiếu thông tin liên hệ và lịch sử nộp, xác nhận hai ứng viên khác nhau.',
  },
  {
    label: 'Cần thêm bằng chứng',
    reason: 'Chưa đủ cơ sở kết luận trùng hồ sơ, cần bổ sung thêm bằng chứng đối chiếu.',
  },
] as const;

type DiffState = 'match' | 'diff' | 'missing';

const LEDGER_DIFF_STYLE: Record<DiffState, { label: string; className: string }> = {
  match: {
    label: 'Khớp',
    className: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]',
  },
  diff: {
    label: 'Khác',
    className: 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]',
  },
  missing: {
    label: 'Thiếu',
    className: 'border-[#E2E8F0] bg-[#F1F5F9] text-[#334155]',
  },
};

const NAME_DIFF_LABELS: Record<DiffState, string> = {
  match: 'Trùng họ tên',
  diff: 'Khác họ tên',
  missing: 'Thiếu họ tên',
};

const formatSignalEvidence = (reasonCode: string, rawEvidence: string): string | null => {
  const trimmed = rawEvidence?.trim();
  if (!trimmed) return null;

  if (reasonCode === 'VERIFIED_EMAIL_OWNERSHIP') {
    return 'Ứng viên đã xác thực thành công mã OTP gửi tới email cần khôi phục.';
  }

  if (
    trimmed.toLowerCase().includes('exact-binary-sha256') ||
    trimmed.toLowerCase().includes('normalized-hmac-sha256')
  ) {
    return 'Hai file CV giống hệt nhau từng byte (SHA-256) và trùng họ tên đã chuẩn hóa.';
  }

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed.proof === 'email-otp' && parsed.ownership === 'verified') {
        return 'Ứng viên đã xác thực thành công mã OTP qua email.';
      }
      const readableEntries = Object.entries(parsed)
        .filter(([, value]) => value !== null && value !== undefined && value !== '')
        .map(([key, value]) => `${key}: ${String(value)}`);
      return readableEntries.length > 0 ? readableEntries.join(' · ') : null;
    } catch {
      return trimmed;
    }
  }

  if (trimmed.toLowerCase().includes('sha256=')) {
    return 'Hệ thống đối chiếu trùng khớp dấu vân tay SHA-256 của file CV và Họ tên chuẩn hóa.';
  }

  return trimmed;
};

const normalizeComparable = (value: string | null | undefined): string =>
  (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

const compareStrings = (left: string | null | undefined, right: string | null | undefined): DiffState => {
  const normLeft = normalizeComparable(left);
  const normRight = normalizeComparable(right);
  if (!normLeft || !normRight) return 'missing';
  return normLeft === normRight ? 'match' : 'diff';
};

const resolveCreatedAtLabels = (
  leftIso: string,
  rightIso: string
): { leftLabel: 'Tạo sớm hơn' | 'Cùng lúc' | null; rightLabel: 'Tạo sớm hơn' | 'Cùng lúc' | null } => {
  const leftTime = Date.parse(leftIso);
  const rightTime = Date.parse(rightIso);
  if (Number.isNaN(leftTime) || Number.isNaN(rightTime)) return { leftLabel: null, rightLabel: null };
  if (leftTime === rightTime) return { leftLabel: 'Cùng lúc', rightLabel: 'Cùng lúc' };
  return leftTime < rightTime
    ? { leftLabel: 'Tạo sớm hơn', rightLabel: null }
    : { leftLabel: null, rightLabel: 'Tạo sớm hơn' };
};

const isPdfAttachment = (cv: AdminIdentityClaimCvDownloadUrl): boolean => {
  const mime = (cv.mimeType ?? '').toLowerCase();
  const name = (cv.fileName ?? '').toLowerCase();
  return mime === 'application/pdf' || mime.includes('pdf') || name.endsWith('.pdf');
};

/** Hides browser PDF sidebar thumbnails & top toolbar and fits page width cleanly without altering presigned signature. */
const buildInlinePdfUrl = (url: string): string => {
  const baseUrl = url.split('#')[0];
  return `${baseUrl}#toolbar=0&navpanes=0&scrollbar=1&view=FitH`;
};

const LedgerPill: React.FC<{ className: string; children: React.ReactNode }> = ({ className, children }) => (
  <span
    className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap ${className}`}
  >
    {children}
  </span>
);

interface ProfileCompareCardProps {
  variant: 'primary' | 'secondary';
  party: AdminCandidateDuplicateParty;
  roleLabel: string;
  isCaseClosed: boolean;
  showDiffIndicators?: boolean;
  nameState: DiffState;
  emailState: DiffState;
  phoneState: DiffState;
  accountState: DiffState;
  createdAtLabel: 'Tạo sớm hơn' | 'Cùng lúc' | null;
}

const getPartyTheme = (isPrimary: boolean, isCaseClosed: boolean) =>
  isPrimary
    ? {
        cardShell: 'admin-surface overflow-hidden',
        headerBg: 'bg-[#F5F8FF] border-b border-[#DBEAFE]',
        paneShell: 'admin-surface flex flex-col overflow-hidden',
        paneHeaderBg: 'border-b border-[#DBEAFE] bg-[#F5F8FF]',
        avatar: 'bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]',
        rolePill: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]',
      }
    : isCaseClosed
      ? {
          cardShell: 'admin-surface overflow-hidden',
          headerBg: 'bg-[#F9FAFC] border-b border-black/[0.08]',
          paneShell: 'admin-surface flex flex-col overflow-hidden',
          paneHeaderBg: 'border-b border-black/[0.08] bg-[#F9FAFC]',
          avatar: 'bg-[#ECEFF4] text-[#334155] ring-1 ring-inset ring-[#D8DEE9]',
          rolePill: 'border-[#E2E8F0] bg-[#F1F5F9] text-[#334155]',
        }
      : {
          cardShell: 'admin-surface overflow-hidden',
          headerBg: 'bg-[#FFFDF7] border-b border-[#FDE68A]/80',
          paneShell: 'admin-surface flex flex-col overflow-hidden',
          paneHeaderBg: 'border-b border-[#FDE68A]/80 bg-[#FFFDF7]',
          avatar: 'bg-[#FFFBEB] text-[#92400E] ring-1 ring-inset ring-[#FDE68A]',
          rolePill: 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]',
        };

const ProfileCompareCard: React.FC<ProfileCompareCardProps> = ({
  variant,
  party,
  roleLabel,
  isCaseClosed,
  showDiffIndicators = false,
  nameState,
  emailState,
  phoneState,
  accountState,
  createdAtLabel,
}) => {
  const isPrimary = variant === 'primary';
  const theme = getPartyTheme(isPrimary, isCaseClosed);

  const ledgerRows: Array<{
    key: string;
    label: string;
    value: string;
    icon: React.ReactNode;
    tabular?: boolean;
    diffState?: DiffState;
    timingLabel?: 'Tạo sớm hơn' | 'Cùng lúc' | null;
  }> = [
    {
      key: 'email',
      label: 'Email',
      value: party.maskedEmail ?? '—',
      icon: <MailOutlined aria-hidden="true" />,
      diffState: showDiffIndicators ? emailState : undefined,
    },
    {
      key: 'phone',
      label: 'Số điện thoại',
      value: party.maskedPhone ?? '—',
      icon: <PhoneOutlined aria-hidden="true" />,
      tabular: true,
      diffState: showDiffIndicators ? phoneState : undefined,
    },
    {
      key: 'account',
      label: 'Tài khoản',
      value: party.hasAccount ? 'Đã có tài khoản' : 'Chưa có tài khoản',
      icon: <UserOutlined aria-hidden="true" />,
      diffState: showDiffIndicators ? accountState : undefined,
    },
    {
      key: 'createdAt',
      label: 'Thời điểm tạo',
      value: formatDateTime(party.createdAt),
      icon: <ClockCircleOutlined aria-hidden="true" />,
      tabular: true,
      timingLabel: createdAtLabel,
    },
  ];

  return (
    <div
      data-testid={`party-header-${variant}`}
      className={theme.cardShell}
    >
      <div className={`px-5 py-4 ${theme.headerBg}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <LedgerPill className={theme.rolePill}>{roleLabel}</LedgerPill>
          {showDiffIndicators && (
            <LedgerPill className={LEDGER_DIFF_STYLE[nameState].className}>
              {NAME_DIFF_LABELS[nameState]}
            </LedgerPill>
          )}
        </div>

        <div className="mt-3 flex items-center gap-3">
          <span
            aria-hidden="true"
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${theme.avatar}`}
          >
            {initialsOf(party.fullName)}
          </span>
          <div
            className="min-w-0 truncate text-base font-semibold text-[#111827]"
            title={party.fullName}
          >
            {party.fullName}
          </div>
        </div>
      </div>

      <dl className="m-0 divide-y divide-black/[0.06] bg-white px-5">
        {ledgerRows.map((row) => {
          const isDiffHighlight = row.diffState === 'diff';
          return (
            <div
              key={row.key}
              className={`-mx-5 flex items-center justify-between gap-3 px-5 py-3 ${
                isDiffHighlight ? 'bg-[#FFFDF7]' : ''
              }`}
            >
              <dt className="flex shrink-0 items-center gap-2.5 text-xs font-medium text-[#4B5565]">
                <span className="inline-flex w-4 shrink-0 items-center justify-center text-sm text-[#5B6476]">
                  {row.icon}
                </span>
                <span>{row.label}</span>
              </dt>
              <dd className="m-0 flex min-w-0 items-center justify-end gap-2">
                <span
                  className={`truncate text-sm font-semibold text-[#111827] ${
                    row.tabular ? 'tabular-nums' : ''
                  }`}
                  title={row.value}
                >
                  {row.value}
                </span>
                {row.diffState && (
                  <LedgerPill className={LEDGER_DIFF_STYLE[row.diffState].className}>
                    {LEDGER_DIFF_STYLE[row.diffState].label}
                  </LedgerPill>
                )}
                {row.timingLabel && (
                  <LedgerPill
                    className={
                      row.timingLabel === 'Tạo sớm hơn'
                        ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#E2E8F0] bg-[#F1F5F9] text-[#334155]'
                    }
                  >
                    {row.timingLabel}
                  </LedgerPill>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
};

interface CvComparisonPaneProps {
  side: 'primary' | 'secondary';
  badgeLabel: string;
  shortBadgeLabel: string;
  party: AdminCandidateDuplicateParty;
  cvQuery: UseQueryResult<AdminIdentityClaimCvDownloadUrl, unknown>;
  isExpanded: boolean;
  onToggleExpand: () => void;
  viewerClassName: string;
  paneClassName?: string;
  isCaseClosed: boolean;
}

const PANE_ACTION_BTN_CLASS =
  'inline-flex h-8 touch-manipulation cursor-pointer items-center gap-1.5 rounded-lg border border-[#D8DEE9] bg-white px-3 text-xs font-medium text-[#374151] no-underline transition-colors duration-150 ease-out hover:border-[#B8C2D4] hover:bg-[#F5F7FA] hover:text-[#111827] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-60';

const PANE_ICON_BTN_CLASS =
  'inline-flex h-8 w-8 touch-manipulation cursor-pointer items-center justify-center rounded-lg border border-[#D8DEE9] bg-white text-xs text-[#374151] transition-colors duration-150 ease-out hover:border-[#B8C2D4] hover:bg-[#F5F7FA] hover:text-[#111827] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-60';

const CvComparisonPane: React.FC<CvComparisonPaneProps> = ({
  side,
  badgeLabel,
  shortBadgeLabel,
  party,
  cvQuery,
  isExpanded,
  onToggleExpand,
  viewerClassName,
  paneClassName = '',
  isCaseClosed,
}) => {
  const isPrimary = side === 'primary';
  const theme = getPartyTheme(isPrimary, isCaseClosed);
  const cv = cvQuery.data;
  const pdf = cv ? isPdfAttachment(cv) : false;

  return (
    <div
      data-testid={`cv-pane-${side}`}
      className={`${theme.paneShell} ${paneClassName}`}
    >
      <div className={`flex items-center justify-between gap-2 px-4 py-2.5 ${theme.paneHeaderBg}`}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${theme.rolePill}`}
          >
            {shortBadgeLabel}
          </span>
          <span className="truncate text-sm font-semibold text-[#111827]" title={party.fullName}>
            {party.fullName}
          </span>
          {cv?.fileName && (
            <span className="hidden truncate text-xs text-[#4B5565] sm:inline" title={cv.fileName}>
              · {cv.fileName}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Tooltip title={isExpanded ? 'Về 2 cột' : 'Phóng rộng'}>
            <button
              type="button"
              aria-label={isExpanded ? 'Về 2 cột' : 'Phóng rộng'}
              aria-pressed={isExpanded}
              onClick={onToggleExpand}
              className={PANE_ICON_BTN_CLASS}
            >
              {isExpanded ? <CompressOutlined aria-hidden="true" /> : <ExpandOutlined aria-hidden="true" />}
            </button>
          </Tooltip>
          <Tooltip title="Tải lại CV">
            <button
              type="button"
              disabled={cvQuery.isFetching}
              onClick={() => cvQuery.refetch()}
              aria-label={`Tải lại CV ${badgeLabel}`}
              className={PANE_ICON_BTN_CLASS}
            >
              <ReloadOutlined aria-hidden="true" spin={cvQuery.isFetching} />
            </button>
          </Tooltip>
          {cv?.downloadUrl && (
            <a
              href={cv.downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Mở tab mới CV của ${party.fullName} (${badgeLabel})`}
              className={PANE_ACTION_BTN_CLASS}
            >
              <ExportOutlined aria-hidden="true" />
              <span>Mở tab mới</span>
            </a>
          )}
        </div>
      </div>

      <div className={`relative w-full overscroll-contain bg-[#ECEFF4] ${viewerClassName}`}>
        {cvQuery.isLoading ? (
          <div className="flex h-full flex-col justify-center bg-white p-6">
            <Skeleton active paragraph={{ rows: 10 }} />
          </div>
        ) : cvQuery.isError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 bg-white p-6 text-center">
            <FilePdfOutlined className="text-3xl text-[#5B6476]" aria-hidden="true" />
            <div className="max-w-md space-y-1">
              <div className="text-sm font-semibold text-[#111827]">Không thể hiển thị CV của {party.fullName}</div>
              <p className="m-0 text-xs text-[#4B5565]">
                {getApiErrorMessage(cvQuery.error, 'Hồ sơ này chưa có tệp CV hoặc liên kết xem tạm thời đã hết hạn.')}
              </p>
            </div>
            <Button size="small" icon={<ReloadOutlined />} onClick={() => cvQuery.refetch()}>
              Thử tải lại
            </Button>
          </div>
        ) : cv ? (
          pdf ? (
            <iframe
              title={`CV của ${party.fullName} (${badgeLabel})`}
              src={buildInlinePdfUrl(cv.downloadUrl)}
              className="h-full w-full border-0 bg-[#ECEFF4]"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 bg-white p-6 text-center">
              <FileTextOutlined className="text-3xl text-[#2563EB]" aria-hidden="true" />
              <div className="max-w-md space-y-1">
                <div className="text-sm font-semibold text-[#111827]">{cv.fileName}</div>
                <p className="m-0 text-xs leading-relaxed text-[#4B5565]">
                  Định dạng tệp ({cv.mimeType || 'văn bản'}) không hỗ trợ xem trực tiếp trong khung trình duyệt. Vui lòng mở hoặc tải tệp về để đối chiếu.
                </p>
              </div>
              <a
                href={cv.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white no-underline transition-colors hover:bg-[#1D4ED8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <ExportOutlined aria-hidden="true" />
                Mở / Tải tệp CV
              </a>
            </div>
          )
        ) : null}
      </div>
    </div>
  );
};

interface SubmissionColumnProps {
  title: string;
  party: AdminCandidateDuplicateParty;
  submissions: Array<AdminCandidateDuplicateSubmission & { orderIndex: number }>;
  variant: 'primary' | 'secondary';
  isMerged: boolean;
  isCaseClosed: boolean;
}

const CONSENT_DOT_CLASS: Record<string, string> = {
  CONFIRMED: 'bg-[#059669]',
  PENDING: 'bg-[#D97706]',
  REJECTED: 'bg-[#DC2626]',
  REPORTED_UNAUTHORIZED: 'bg-[#DC2626]',
  EXPIRED: 'bg-[#94A3B8]',
};

const SubmissionColumn: React.FC<SubmissionColumnProps> = ({
  title,
  party,
  submissions,
  variant,
  isMerged,
  isCaseClosed,
}) => {
  const isPrimary = variant === 'primary';
  const theme = getPartyTheme(isPrimary, isCaseClosed);

  return (
    <div className={theme.cardShell}>
      <div className={`flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 ${theme.headerBg}`}>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#111827]">
            {title} ({submissions.length})
          </div>
          <div className="mt-0.5 truncate text-xs text-[#4B5565] tabular-nums">
            {party.fullName} · {formatPartyContact(party)}
          </div>
        </div>
        <span className="shrink-0 text-xs font-medium text-[#4B5565] tabular-nums">
          {submissions.length} lượt nộp
        </span>
      </div>

      <div className="p-4">
        {submissions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#D8DEE9] bg-[#F9FAFC] px-4 py-6 text-center text-xs text-[#4B5565]">
            Không có lượt nộp chính nào gắn với hồ sơ này.
          </div>
        ) : (
          <ul className="m-0 list-none space-y-3 p-0">
            {submissions.map((sub) => {
              const statusMeta = SUBMISSION_STATUS_LABELS[sub.status];
              const isDimmed =
                sub.status === 'BLOCKED_DUPLICATE' || sub.status === 'CANCELLED' || sub.status === 'EXPIRED';
              const attrLabel = sub.attributionStatus
                ? ATTRIBUTION_LABELS[sub.attributionStatus] ?? sub.attributionStatus
                : 'Chưa ghi nhận';
              const commLabels = sub.commissionStatuses.map((s) => COMMISSION_LABELS[s] ?? s);
              const isActiveAttribution = sub.attributionStatus === 'ACTIVE';
              const isAffiliateSource = sub.source === 'AFFILIATE';

              const cardTone = isActiveAttribution
                ? 'border-[#A7F3D0] border-l-[3px] border-l-[#059669] bg-[#F7FDF9]'
                : isDimmed
                  ? 'border-[#E2E6EE] border-l-[3px] border-l-[#DC2626] bg-[#F9FAFC]'
                  : 'border-black/[0.08] border-l-[3px] border-l-[#2563EB] bg-white';

              const rankTone = isActiveAttribution
                ? 'bg-[#047857] text-white'
                : isDimmed
                  ? 'bg-[#ECEFF4] text-[#374151]'
                  : 'bg-[#2563EB] text-white';

              const consentDot = sub.consentStatus ? CONSENT_DOT_CLASS[sub.consentStatus] ?? 'bg-[#94A3B8]' : '';

              return (
                <li
                  key={sub.submissionId}
                  className={`rounded-lg border border-solid p-3.5 text-xs ${cardTone}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex h-5 min-w-[28px] items-center justify-center rounded-md px-1.5 font-semibold tabular-nums ${rankTone}`}
                      >
                        #{sub.orderIndex}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#111827]">
                        {isAffiliateSource ? (
                          <TeamOutlined className="text-[#2563EB]" aria-hidden="true" />
                        ) : (
                          <UserOutlined className="text-[#4B5565]" aria-hidden="true" />
                        )}
                        <span>{SOURCE_LABELS[sub.source] ?? sub.source}</span>
                      </span>
                      {sub.status === 'BLOCKED_DUPLICATE' && isMerged && !isPrimary && (
                        <span className="inline-flex items-center rounded-md border border-[#FECACA] bg-[#FEF2F2] px-1.5 py-0.5 text-[11px] font-medium text-[#991B1B]">
                          Đóng trùng sau hợp nhất
                        </span>
                      )}
                    </div>
                    <StatusBadge tone={statusMeta?.tone ?? 'neutral'}>
                      {statusMeta?.label ?? sub.status}
                    </StatusBadge>
                  </div>

                  <dl className="mt-3 mb-0 grid grid-cols-1 gap-3 rounded-lg border border-solid border-black/[0.06] bg-[#F9FAFC] px-3.5 py-2.5 sm:grid-cols-3">
                    <div>
                      <dt className="text-[11px] font-medium text-[#4B5565]">Thời gian nộp</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[#111827] tabular-nums">
                        {formatDateTime(sub.submittedAt)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-[#4B5565]">Xác nhận ứng viên</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[#111827]">
                        {sub.consentStatus ? (
                          <>
                            <span className="inline-flex items-center gap-1.5">
                              <span className={`h-1.5 w-1.5 rounded-full ${consentDot}`} aria-hidden="true" />
                              <span>{CONSENT_STATUS_LABELS[sub.consentStatus] ?? sub.consentStatus}</span>
                            </span>
                            {sub.consentRespondedAt && (
                              <span className="block text-[11px] font-normal text-[#5B6476] tabular-nums">
                                {formatDateTime(sub.consentRespondedAt)}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="font-normal text-[#5B6476]">Không yêu cầu</span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-[#4B5565]">Quyền hoa hồng</dt>
                      <dd
                        className={`m-0 mt-0.5 font-semibold ${
                          isActiveAttribution ? 'text-[#065F46]' : 'text-[#4B5565]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1">
                          {isActiveAttribution && <TrophyOutlined aria-hidden="true" />}
                          <span>{attrLabel}</span>
                        </span>
                        {commLabels.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {commLabels.map((label, idx) => (
                              <span
                                key={`${label}-${idx}`}
                                className="inline-flex items-center rounded border border-[#E2E6EE] bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#374151]"
                              >
                                {label}
                              </span>
                            ))}
                          </div>
                        )}
                      </dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};

export const AdminDuplicateCaseDetailPage: React.FC = () => {
  const { caseId = '' } = useParams<{ caseId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { message } = AntApp.useApp();

  const canView = useAuthStore((state) => state.hasPermission('candidate_duplicate.view'));
  const canResolve = useAuthStore((state) => state.hasPermission('candidate_duplicate.resolve'));

  const [isFullscreenCv, setIsFullscreenCv] = useState(false);
  const [expandedSide, setExpandedSide] = useState<'primary' | 'secondary' | null>(null);
  const [showAutoBlocked, setShowAutoBlocked] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const reasonInputRef = useRef<TextAreaRef>(null);

  React.useEffect(() => {
    if (!isFullscreenCv) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsFullscreenCv(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreenCv]);

  const backToList = () => navigate('/admin/candidate-identity-claims?tab=duplicates');

  const detail = useQuery({
    queryKey: ['admin-candidate-duplicate-case-detail', caseId],
    queryFn: () => adminIdentityClaimApi.getDuplicateCase(caseId),
    enabled: canView && Boolean(caseId),
  });

  const isCaseClosed = detail.data?.status === 'MERGED' || detail.data?.status === 'DISMISSED';

  const preview = useQuery({
    queryKey: ['admin-candidate-duplicate-case-preview', caseId, detail.data?.concurrencyToken],
    queryFn: () => adminIdentityClaimApi.previewMerge(caseId),
    enabled: Boolean(caseId) && Boolean(detail.data) && !isCaseClosed && canResolve,
    retry: false,
  });

  const parties = useMemo(() => {
    if (!detail.data) return null;
    const canonicalId = detail.data.canonicalCandidateId ?? preview.data?.recommendedCanonicalCandidateId ?? null;
    return orderDuplicateParties(detail.data.candidateA, detail.data.candidateB, canonicalId);
  }, [detail.data, preview.data?.recommendedCanonicalCandidateId]);

  const primary = parties?.primary;
  const secondary = parties?.secondary;

  const primaryCv = useQuery({
    queryKey: ['admin-candidate-duplicate-case-cv', caseId, primary?.candidateId],
    queryFn: () => adminIdentityClaimApi.getDuplicateCaseCvDownloadUrl(caseId, primary!.candidateId),
    enabled: canView && Boolean(caseId) && Boolean(primary?.candidateId),
    staleTime: 4 * 60 * 1000,
    retry: false,
  });

  const secondaryCv = useQuery({
    queryKey: ['admin-candidate-duplicate-case-cv', caseId, secondary?.candidateId],
    queryFn: () => adminIdentityClaimApi.getDuplicateCaseCvDownloadUrl(caseId, secondary!.candidateId),
    enabled: canView && Boolean(caseId) && Boolean(secondary?.candidateId),
    staleTime: 4 * 60 * 1000,
    retry: false,
  });

  React.useEffect(() => {
    if (detail.isError && getApiError(detail.error).status === 404) {
      message.warning('Hồ sơ nghi trùng không còn tồn tại.');
      navigate('/admin/candidate-identity-claims?tab=duplicates', { replace: true });
    }
  }, [detail.error, detail.isError, message, navigate]);

  const resolveMutation = useMutation({
    mutationFn: async (decision: AdminCandidateDuplicateDecision) => {
      if (!caseId || !detail.data) throw new Error('Thiếu thông tin hồ sơ đối chiếu.');
      const trimmedReason = reason.trim();
      const concurrencyToken = preview.data?.concurrencyToken ?? detail.data.concurrencyToken;
      return adminIdentityClaimApi.resolveDuplicateCase(caseId, {
        decision,
        reason: trimmedReason,
        concurrencyToken,
        idempotencyKey: `admin-duplicate-${decision.toLowerCase()}:${caseId}:${concurrencyToken}`,
      });
    },
    onSuccess: async (result, decision) => {
      const finalizedCount = result.finalizationResults?.length ?? 0;
      const actionLabel =
        decision === 'MERGE'
          ? 'Đã hợp nhất hồ sơ ứng viên.'
          : decision === 'DISMISS'
            ? 'Đã xác nhận 2 hồ sơ không phải trùng.'
            : 'Đã chuyển sang trạng thái cần thêm bằng chứng.';
      message.success(
        finalizedCount > 0
          ? `${actionLabel} Đã tự động xử lý ${finalizedCount} lượt nộp đang tạm giữ.`
          : actionLabel
      );
      setReason('');
      setReasonError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-candidate-duplicate-cases'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-candidate-duplicate-case-detail', caseId] }),
        queryClient.invalidateQueries({ queryKey: ['admin-candidate-duplicate-case-preview', caseId] }),
      ]);
    },
    onError: (err) => {
      message.error(getApiErrorMessage(err));
    },
  });

  const sortedSubmissions = useMemo(() => {
    if (!detail.data) return [];
    return [...detail.data.submissions].sort((a, b) => {
      const timeA = Date.parse(a.submittedAt);
      const timeB = Date.parse(b.submittedAt);
      if (Number.isNaN(timeA) || Number.isNaN(timeB)) return 0;
      return timeA - timeB;
    });
  }, [detail.data]);

  const { primaryLeftSubmissions, primaryRightSubmissions, autoBlockedSubmissions } = useMemo(() => {
    const left: Array<AdminCandidateDuplicateSubmission & { orderIndex: number }> = [];
    const right: Array<AdminCandidateDuplicateSubmission & { orderIndex: number }> = [];
    const blocked: AdminCandidateDuplicateSubmission[] = [];
    if (!detail.data || !primary || !secondary) {
      return { primaryLeftSubmissions: left, primaryRightSubmissions: right, autoBlockedSubmissions: blocked };
    }
    const merged = detail.data.status === 'MERGED';
    let orderCounter = 0;

    for (const sub of sortedSubmissions) {
      const isPostMergeSecondaryBlock =
        merged && sub.candidateId === secondary.candidateId && sub.status === 'BLOCKED_DUPLICATE';
      if (sub.status === 'BLOCKED_DUPLICATE' && !isPostMergeSecondaryBlock) {
        blocked.push(sub);
      } else {
        orderCounter += 1;
        const indexed = { ...sub, orderIndex: orderCounter };
        if (sub.candidateId === primary.candidateId) left.push(indexed);
        else right.push(indexed);
      }
    }

    return {
      primaryLeftSubmissions: left,
      primaryRightSubmissions: right,
      autoBlockedSubmissions: blocked,
    };
  }, [detail.data, primary, secondary, sortedSubmissions]);

  if (!canView) {
    return <Alert type="error" showIcon message="Bạn không có quyền xem chi tiết hồ sơ nghi trùng." />;
  }

  if (detail.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton.Input active size="large" style={{ width: 280 }} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Surface padded>
            <Skeleton active paragraph={{ rows: 8 }} />
          </Surface>
          <Surface padded>
            <Skeleton active paragraph={{ rows: 8 }} />
          </Surface>
        </div>
      </div>
    );
  }

  if (detail.isError || !detail.data || !primary || !secondary) {
    return (
      <div className="space-y-4">
        <Button icon={<ArrowLeftOutlined />} onClick={backToList}>
          Quay lại danh sách
        </Button>
        <Alert
          type="error"
          showIcon
          message="Không tải được chi tiết hồ sơ nghi trùng"
          description={getApiErrorMessage(detail.error)}
        />
      </div>
    );
  }

  const currentDetail: AdminCandidateDuplicateDetail = detail.data;
  const isMerged = currentDetail.status === 'MERGED';
  const isDismissed = currentDetail.status === 'DISMISSED';

  const handleReasonChange = (value: string) => {
    setReason(value);
    if (reasonError) setReasonError(null);
  };

  const handleDecisionClick = (decision: AdminCandidateDuplicateDecision) => {
    if (reason.trim().length < MIN_REASON_LENGTH) {
      setReasonError(`Vui lòng nhập lý do xử lý tối thiểu ${MIN_REASON_LENGTH} ký tự trước khi xác nhận.`);
      reasonInputRef.current?.focus();
      return;
    }
    setReasonError(null);
    resolveMutation.mutate(decision);
  };

  const handleJumpToDecision = () => {
    const scrollAndFocus = () => {
      const panel = document.getElementById('duplicate-decision-panel');
      if (panel && typeof panel.scrollIntoView === 'function') {
        panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      reasonInputRef.current?.focus();
    };

    if (isFullscreenCv) {
      setIsFullscreenCv(false);
      requestAnimationFrame(() => requestAnimationFrame(scrollAndFocus));
    } else {
      scrollAndFocus();
    }
  };

  const isFetchingAnyCv = primaryCv.isFetching || secondaryCv.isFetching;

  const handleRefreshBothCvs = () => {
    primaryCv.refetch();
    secondaryCv.refetch();
  };

  const handleRefreshAll = () => {
    detail.refetch();
    handleRefreshBothCvs();
    if (!isCaseClosed && canResolve) preview.refetch();
  };

  const primaryRoleLabel = isMerged
    ? 'Hồ sơ gốc (đã giữ lại)'
    : isDismissed
      ? 'Hồ sơ tạo trước'
      : 'Hồ sơ gốc đề xuất (giữ lại)';
  const secondaryRoleLabel = isMerged
    ? 'Đã gộp vào hồ sơ gốc'
    : isDismissed
      ? 'Hồ sơ đối chiếu'
      : 'Hồ sơ nghi trùng (sẽ gộp)';

  const nameState = compareStrings(primary.fullName, secondary.fullName);
  const emailState = compareStrings(primary.maskedEmail, secondary.maskedEmail);
  const phoneState = compareStrings(primary.maskedPhone, secondary.maskedPhone);
  const accountState: DiffState = primary.hasAccount === secondary.hasAccount ? 'match' : 'diff';
  const { leftLabel: primaryCreatedLabel, rightLabel: secondaryCreatedLabel } = resolveCreatedAtLabels(
    primary.createdAt,
    secondary.createdAt
  );

  const autoBlockedColumns: ColumnsType<AdminCandidateDuplicateSubmission> = [
    {
      title: 'Trùng với hồ sơ',
      key: 'matchedParty',
      width: 210,
      render: (_, sub) => {
        const isMatchedPrimary = sub.candidateId === primary.candidateId;
        const matchedParty = isMatchedPrimary ? primary : secondary;
        return (
          <div>
            <StatusBadge tone={isMatchedPrimary ? 'info' : 'neutral'}>
              {isMatchedPrimary ? 'Trùng với Hồ sơ gốc' : 'Trùng với Hồ sơ nghi trùng'}
            </StatusBadge>
            <div className="mt-1 text-xs text-[#4B5565] tabular-nums">
              {matchedParty.maskedEmail ?? matchedParty.maskedPhone ?? matchedParty.fullName}
            </div>
          </div>
        );
      },
    },
    {
      title: 'Nguồn & thời gian',
      key: 'source',
      width: 200,
      render: (_, sub) => (
        <div>
          <div className="text-sm text-[#111827]">{SOURCE_LABELS[sub.source] ?? sub.source}</div>
          <div className="text-xs text-[#4B5565] tabular-nums">{formatDateTime(sub.submittedAt)}</div>
        </div>
      ),
    },
    {
      title: 'Trạng thái',
      key: 'status',
      width: 210,
      render: () => (
        <div>
          <StatusBadge tone="danger">Lượt nộp bị chặn</StatusBadge>
          <div className="mt-1 text-[11px] text-[#4B5565]">Trùng Email/SĐT lúc nộp</div>
        </div>
      ),
    },
    {
      title: 'Quyền hoa hồng',
      key: 'attribution',
      render: () => <span className="text-xs text-[#4B5565]">Không ghi nhận</span>,
    },
  ];

  const totalPrimarySubmissions = primaryLeftSubmissions.length + primaryRightSubmissions.length;

  const renderCvGrid = (fullscreen: boolean) => (
    <div
      className={
        fullscreen
          ? `grid min-h-0 flex-1 grid-cols-1 gap-2 p-2 ${expandedSide ? '' : 'lg:grid-cols-2'}`
          : `grid grid-cols-1 gap-3.5 ${expandedSide ? '' : 'lg:grid-cols-2'}`
      }
    >
      {(!expandedSide || expandedSide === 'primary') && (
        <CvComparisonPane
          side="primary"
          badgeLabel="CV Hồ sơ gốc"
          shortBadgeLabel="Hồ sơ gốc"
          party={primary}
          cvQuery={primaryCv}
          isExpanded={expandedSide === 'primary'}
          onToggleExpand={() => setExpandedSide((cur) => (cur === 'primary' ? null : 'primary'))}
          viewerClassName={fullscreen ? 'min-h-0 flex-1' : 'h-[80vh] min-h-[680px]'}
          paneClassName={fullscreen ? 'h-full min-h-0' : ''}
          isCaseClosed={isCaseClosed}
        />
      )}

      {(!expandedSide || expandedSide === 'secondary') && (
        <CvComparisonPane
          side="secondary"
          badgeLabel="CV Hồ sơ nghi trùng"
          shortBadgeLabel="Hồ sơ nghi trùng"
          party={secondary}
          cvQuery={secondaryCv}
          isExpanded={expandedSide === 'secondary'}
          onToggleExpand={() => setExpandedSide((cur) => (cur === 'secondary' ? null : 'secondary'))}
          viewerClassName={fullscreen ? 'min-h-0 flex-1' : 'h-[80vh] min-h-[680px]'}
          paneClassName={fullscreen ? 'h-full min-h-0' : ''}
          isCaseClosed={isCaseClosed}
        />
      )}
    </div>
  );

  const statusMeta = DUPLICATE_STATUS_META[currentDetail.status] ?? { label: currentDetail.status, tone: 'neutral' as const };
  const riskMeta = RISK_META[currentDetail.riskLevel] ?? { label: currentDetail.riskLevel, tone: 'neutral' as const };
  const topSignalScore = currentDetail.signals.reduce((max, s) => Math.max(max, s.score), 0);

  return (
    <div className="space-y-6">
      {/* ── Header điều hướng & ngữ cảnh hồ sơ ──────────────────────────────── */}
      <header className="admin-surface px-6 py-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={backToList}
              className="inline-flex h-9 touch-manipulation cursor-pointer items-center gap-1.5 rounded-lg border border-[#D8DEE9] bg-white px-3 text-xs font-medium text-[#374151] transition-colors duration-150 ease-out hover:border-[#B8C2D4] hover:bg-[#F5F7FA] hover:text-[#111827] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
            >
              <ArrowLeftOutlined aria-hidden="true" />
              <span>Quay lại danh sách</span>
            </button>
            <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
            <StatusBadge tone={riskMeta.tone}>{riskMeta.label}</StatusBadge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isCaseClosed && canResolve && (
              <Button type="primary" onClick={handleJumpToDecision}>
                Đi tới quyết định
              </Button>
            )}
            <button
              type="button"
              disabled={detail.isFetching || primaryCv.isFetching || secondaryCv.isFetching}
              onClick={handleRefreshAll}
              className="inline-flex h-9 touch-manipulation cursor-pointer items-center gap-1.5 rounded-lg border border-[#D8DEE9] bg-white px-3 text-xs font-medium text-[#374151] transition-colors duration-150 ease-out hover:border-[#B8C2D4] hover:bg-[#F5F7FA] hover:text-[#111827] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <ReloadOutlined
                aria-hidden="true"
                spin={detail.isFetching || primaryCv.isFetching || secondaryCv.isFetching}
              />
              <span>Tải lại</span>
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h1 className="m-0 text-xl font-semibold text-[#111827]">
            Đối chiếu hồ sơ nghi trùng
          </h1>
          {currentDetail.job ? (
            <span className="max-w-[65ch] text-sm text-[#4B5565]">
              Vị trí: <strong className="font-semibold text-[#111827]">{currentDetail.job.title}</strong> · {currentDetail.job.companyName}
            </span>
          ) : (
            <span className="text-sm text-[#4B5565]">Đối soát liên hồ sơ</span>
          )}
        </div>
      </header>

      {/* ── Khối Kết quả xử lý & Tín hiệu phát hiện trùng ─────────────────── */}
      {(currentDetail.resolution || currentDetail.signals.length > 0) && (
        <div
          className={
            currentDetail.resolution && currentDetail.signals.length > 0
              ? 'grid grid-cols-1 gap-4 lg:grid-cols-2'
              : 'grid grid-cols-1'
          }
        >
          {currentDetail.resolution && (
            <div
              className={`admin-surface flex items-start gap-3.5 border-l-[3px] px-5 py-4 ${
                isMerged
                  ? 'border-l-[#059669] bg-[#F7FDF9]'
                  : 'border-l-[#2563EB] bg-[#F5F8FF]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm ${
                  isMerged
                    ? 'bg-[#ECFDF5] text-[#065F46] ring-1 ring-[#A7F3D0]'
                    : 'bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-[#BFDBFE]'
                }`}
              >
                {isMerged ? <CheckCircleFilled /> : <SafetyCertificateOutlined />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-[#111827]">
                    {RESOLUTION_LABELS[currentDetail.resolution] ?? `Kết quả xử lý: ${currentDetail.resolution}`}
                  </span>
                  <StatusBadge tone={isMerged ? 'success' : 'info'}>
                    {isMerged ? 'Hoàn tất' : 'Đã chốt'}
                  </StatusBadge>
                </div>
                {currentDetail.resolutionReason && (
                  <p className="m-0 mt-1.5 max-w-[65ch] text-xs leading-relaxed text-[#4B5565]">
                    Lý do: {currentDetail.resolutionReason}
                  </p>
                )}
              </div>
            </div>
          )}

          {currentDetail.signals.length > 0 && (
            <div
              className={`admin-surface border-l-[3px] px-5 py-4 ${
                topSignalScore >= 0.9
                  ? 'border-l-[#DC2626]'
                  : 'border-l-[#D97706]'
              }`}
            >
              <div className="text-xs font-semibold text-[#4B5565]">
                Tín hiệu phát hiện trùng ({currentDetail.signals.length})
              </div>
              <div className="mt-3 space-y-3">
                {currentDetail.signals.map((signal, index) => {
                  const readableEvidence = formatSignalEvidence(signal.reasonCode, signal.evidence);
                  const pct = Math.min(100, Math.max(0, Math.round(signal.score * 100)));
                  const isHighConfidence = signal.score >= 0.9;
                  return (
                    <div key={`${signal.reasonCode}-${index}`} className="space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span
                            aria-hidden="true"
                            className={`mt-0.5 inline-flex w-4 shrink-0 items-center justify-center text-sm ${
                              isHighConfidence ? 'text-[#DC2626]' : 'text-[#D97706]'
                            }`}
                          >
                            {isHighConfidence ? <ThunderboltFilled /> : <SafetyCertificateOutlined />}
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#111827]">
                              {SIGNAL_LABELS[signal.reasonCode] ?? signal.reasonCode}
                            </div>
                            {readableEvidence && (
                              <p className="m-0 mt-0.5 max-w-[65ch] text-xs leading-relaxed text-[#4B5565]">
                                {readableEvidence}
                              </p>
                            )}
                          </div>
                        </div>
                        <span
                          className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums ${
                            isHighConfidence
                              ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                              : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                          }`}
                        >
                          Độ tin cậy: {pct}%
                        </span>
                      </div>
                      <div
                        aria-hidden="true"
                        className={`h-1.5 w-full overflow-hidden rounded-full ${
                          isHighConfidence ? 'bg-[#FEE2E2]' : 'bg-[#FEF3C7]'
                        }`}
                      >
                        <div
                          className={`h-full rounded-full ${isHighConfidence ? 'bg-[#DC2626]' : 'bg-[#D97706]'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Tầng 1: 2 Thẻ hồ sơ đối xứng 50/50 ─────────────────────────────── */}
      <section aria-labelledby="duplicate-profile-compare-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="duplicate-profile-compare-heading" className="m-0 text-sm font-semibold text-[#111827]">
            So sánh thông tin 2 hồ sơ đối xứng
          </h2>
          {!isDismissed && (
            <span className="text-xs font-medium text-[#1D4ED8]">
              Giữ hồ sơ gốc bên trái · Gộp hồ sơ bên phải
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ProfileCompareCard
            variant="primary"
            party={primary}
            roleLabel={primaryRoleLabel}
            isCaseClosed={isCaseClosed}
            showDiffIndicators={false}
            nameState={nameState}
            emailState={emailState}
            phoneState={phoneState}
            accountState={accountState}
            createdAtLabel={primaryCreatedLabel}
          />
          <ProfileCompareCard
            variant="secondary"
            party={secondary}
            roleLabel={secondaryRoleLabel}
            isCaseClosed={isCaseClosed}
            showDiffIndicators
            nameState={nameState}
            emailState={emailState}
            phoneState={phoneState}
            accountState={accountState}
            createdAtLabel={secondaryCreatedLabel}
          />
        </div>
      </section>

      {/* ── Tầng 2: Xem 2 CV song song trực tiếp 50/50 ────────────────────── */}
      <section aria-labelledby="duplicate-cv-compare-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="duplicate-cv-compare-heading" className="m-0 text-sm font-semibold text-[#111827]">
            So sánh CV song song trực tiếp
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <span className="max-w-[65ch] text-xs text-[#4B5565]">
              Liên kết xem CV có hiệu lực 5 phút; dùng nút Tải lại nếu hết hạn
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isFetchingAnyCv}
                onClick={handleRefreshBothCvs}
                className={PANE_ACTION_BTN_CLASS}
              >
                <ReloadOutlined aria-hidden="true" spin={isFetchingAnyCv} />
                <span>Tải lại 2 CV</span>
              </button>
              <Button
                type="primary"
                icon={<FullscreenOutlined aria-hidden="true" />}
                aria-pressed={isFullscreenCv}
                onClick={() => setIsFullscreenCv(true)}
              >
                Toàn màn hình 2 CV
              </Button>
            </div>
          </div>
        </div>

        {!isFullscreenCv && renderCvGrid(false)}
      </section>

      {/* ── Tầng 3: Lịch sử lượt nộp đặt song song theo 2 hồ sơ ─────────── */}
      <section aria-labelledby="duplicate-submissions-heading" className="space-y-3">
          <div>
            <h2 id="duplicate-submissions-heading" className="m-0 text-sm font-semibold text-[#111827]">
              Lịch sử lượt nộp liên quan ({totalPrimarySubmissions})
            </h2>
            <p className="mb-0 mt-1 max-w-[65ch] text-xs text-[#4B5565]">
              Đánh số thứ tự (#1, #2...) từ sớm nhất đến mới nhất để xác định lượt được giữ quyền hoa hồng.
            </p>
          </div>

          {totalPrimarySubmissions === 0 && autoBlockedSubmissions.length === 0 ? (
            <Surface padded>
              <div className="text-sm text-[#4B5565]">Chưa có lượt nộp nào gắn với cặp hồ sơ này</div>
            </Surface>
          ) : (
            <div className="space-y-3">
              {totalPrimarySubmissions > 0 && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <SubmissionColumn
                    title={isDismissed ? 'Hồ sơ tạo trước' : 'Hồ sơ gốc'}
                    party={primary}
                    submissions={primaryLeftSubmissions}
                    variant="primary"
                    isMerged={isMerged}
                    isCaseClosed={isCaseClosed}
                  />
                  <SubmissionColumn
                    title={isMerged ? 'Hồ sơ đã gộp' : isDismissed ? 'Hồ sơ đối chiếu' : 'Hồ sơ nghi trùng'}
                    party={secondary}
                    submissions={primaryRightSubmissions}
                    variant="secondary"
                    isMerged={isMerged}
                    isCaseClosed={isCaseClosed}
                  />
                </div>
              )}

              {autoBlockedSubmissions.length > 0 && (
                <div className="admin-surface overflow-hidden border-l-[3px] border-l-[#DC2626]">
                  <button
                    type="button"
                    aria-expanded={showAutoBlocked}
                    onClick={() => setShowAutoBlocked((open) => !open)}
                    className="flex min-h-[44px] w-full touch-manipulation cursor-pointer items-center justify-between gap-3 border-0 bg-white px-4 py-2.5 text-left text-xs font-semibold text-[#111827] transition-colors duration-150 ease-out hover:bg-[#F9FAFC] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#2563EB]"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <StopOutlined aria-hidden="true" className="text-sm text-[#DC2626]" />
                      <span>
                        {showAutoBlocked ? 'Ẩn' : 'Xem'} {autoBlockedSubmissions.length} lượt nộp trùng khác đã bị hệ thống chặn tự động
                      </span>
                    </span>
                    <span aria-hidden="true" className="text-[#4B5565]">
                      {showAutoBlocked ? '▾' : '▸'}
                    </span>
                  </button>
                  {showAutoBlocked && (
                    <div className="border-t border-black/[0.08] p-4">
                      <Table<AdminCandidateDuplicateSubmission>
                        className="admin-soft-table"
                        size="small"
                        rowKey="submissionId"
                        columns={autoBlockedColumns}
                        dataSource={autoBlockedSubmissions}
                        pagination={false}
                        scroll={{ x: 640 }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
      </section>

      {/* ── Tầng 4: Xem trước hợp nhất & Quyết định ──────────────────────── */}
      {!isCaseClosed && canResolve && (
        <section id="duplicate-decision-panel" aria-labelledby="duplicate-decision-heading">
          <Surface padded>
            <h2 id="duplicate-decision-heading" className="mb-4 mt-0 text-base font-semibold text-[#111827]">
              Xem trước hợp nhất &amp; Quyết định
            </h2>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Cột trái: Bản xem trước tác động */}
              <div className="space-y-3 lg:col-span-5">
                {preview.isLoading ? (
                  <Skeleton active paragraph={{ rows: 4 }} />
                ) : preview.isError ? (
                  <Alert
                    type="warning"
                    showIcon
                    message="Chưa tải được bản xem trước hợp nhất"
                    description={getApiErrorMessage(preview.error)}
                  />
                ) : preview.data ? (
                  <div className="space-y-3 text-sm">
                    <div className="grid grid-cols-1 gap-3 rounded-lg border border-black/[0.08] bg-[#F9FAFC] p-4 sm:grid-cols-2">
                      <div>
                        <span className="text-xs font-semibold text-[#1D4ED8]">Giữ lại (Hồ sơ gốc)</span>
                        <div className="mt-0.5 font-semibold text-[#111827]">{primary.fullName}</div>
                        <div className="text-xs text-[#4B5565] tabular-nums">{formatPartyContact(primary)}</div>
                      </div>
                      <div>
                        <span className="text-xs font-semibold text-[#92400E]">Gộp &amp; đóng</span>
                        <div className="mt-0.5 font-semibold text-[#111827]">{secondary.fullName}</div>
                        <div className="text-xs text-[#4B5565] tabular-nums">{formatPartyContact(secondary)}</div>
                      </div>
                    </div>

                    <div className="max-w-[65ch] rounded-lg border border-[#DBEAFE] bg-[#F5F8FF] p-3.5 text-[#374151]">
                      <strong className="font-semibold text-[#111827]">Đề xuất:</strong>{' '}
                      {RECOMMENDATION_REASON_LABELS[preview.data.recommendationReason] ?? preview.data.recommendationReason}
                    </div>

                    {preview.data.collisions.length > 0 && (
                      <Alert
                        type="info"
                        showIcon
                        message={`Phát hiện ${preview.data.collisions.length} lượt nộp trùng vào cùng công việc`}
                        description="Khi hợp nhất, hệ thống giữ lại đơn của Affiliate được ứng viên xác nhận sớm nhất và tự động chặn trùng các đơn nộp sau."
                      />
                    )}

                    {preview.data.financeBlockers.length > 0 && (
                      <Alert
                        type="error"
                        showIcon
                        message="Bị chặn hợp nhất do đã có chi trả hoa hồng hoàn tất"
                        description={preview.data.financeBlockers
                          .map((b) => `${b.reasonCode} (${b.payoutStatus})`)
                          .join(', ')}
                      />
                    )}
                  </div>
                ) : null}
              </div>

              {/* Cột phải: Form nhập lý do & 3 nút chốt */}
              <div className="space-y-3 lg:col-span-7">
                <div>
                  <div className="mb-2 flex flex-wrap items-center gap-2" role="group" aria-label="Mẫu ghi chú nhanh">
                    <span className="text-xs text-[#4B5565]">Chọn nhanh:</span>
                    {QUICK_REASON_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => handleReasonChange(preset.reason)}
                        className="min-h-[32px] touch-manipulation cursor-pointer rounded-lg border border-[#D8DEE9] bg-white px-3 py-1 text-xs font-medium text-[#374151] transition-colors duration-150 ease-out hover:border-[#2563EB]/40 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <label htmlFor="duplicate-resolve-reason" className="mb-1.5 block text-xs font-semibold text-[#374151]">
                    Lý do xử lý (bắt buộc tối thiểu {MIN_REASON_LENGTH} ký tự)
                  </label>
                  <Input.TextArea
                    ref={reasonInputRef}
                    id="duplicate-resolve-reason"
                    rows={3}
                    maxLength={1000}
                    showCount
                    status={reasonError ? 'error' : undefined}
                    aria-invalid={Boolean(reasonError)}
                    aria-describedby={reasonError ? 'duplicate-resolve-reason-error' : undefined}
                    value={reason}
                    onChange={(event) => handleReasonChange(event.target.value)}
                    placeholder="Ví dụ: Đã đối chiếu song song 2 CV và thông tin ứng viên, xác nhận cùng một người và hợp nhất về hồ sơ gốc"
                  />
                  {reasonError && (
                    <div id="duplicate-resolve-reason-error" role="alert" className="mt-1 text-xs font-medium text-[#DC2626]">
                      {reasonError}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="primary"
                    loading={resolveMutation.isPending}
                    disabled={resolveMutation.isPending || Boolean(preview.data && !preview.data.canMerge)}
                    onClick={() => handleDecisionClick('MERGE')}
                  >
                    Hợp nhất về hồ sơ gốc
                  </Button>
                  <Button
                    loading={resolveMutation.isPending}
                    disabled={resolveMutation.isPending}
                    onClick={() => handleDecisionClick('DISMISS')}
                  >
                    Không phải trùng
                  </Button>
                  <Button
                    loading={resolveMutation.isPending}
                    disabled={resolveMutation.isPending}
                    onClick={() => handleDecisionClick('NEED_MORE_EVIDENCE')}
                  >
                    Cần thêm bằng chứng
                  </Button>
                </div>

                <p className="mb-0 max-w-[65ch] text-xs leading-relaxed text-[#4B5565]">
                  Hợp nhất sẽ gộp mềm về Hồ sơ gốc (giữ lại toàn bộ lịch sử đối soát), giữ quyền hoa hồng cho lượt được ứng viên xác nhận sớm nhất và chặn trùng các lượt nộp sau vào cùng công việc.
                </p>
              </div>
            </div>
          </Surface>
        </section>
      )}

      {/* ── Portal Toàn màn hình 2 CV (che kín sidebar & header Admin) ───── */}
      {isFullscreenCv &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="So sánh 2 CV toàn màn hình"
            data-testid="cv-fullscreen-overlay"
            className="fixed inset-0 z-[1000] flex flex-col bg-[#ECEFF4]"
          >
            <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-black/[0.08] bg-white px-4">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsFullscreenCv(false)}
                  className={PANE_ACTION_BTN_CLASS}
                >
                  <FullscreenExitOutlined aria-hidden="true" />
                  <span>Thoát toàn màn hình</span>
                </button>
                <span className="truncate text-sm font-semibold text-[#111827]">
                  So sánh 2 CV song song · {primary.fullName} vs {secondary.fullName}
                </span>
                {currentDetail.job && (
                  <span className="hidden truncate text-xs text-[#4B5565] lg:inline">
                    ({currentDetail.job.title})
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {!isCaseClosed && canResolve && (
                  <Button size="small" type="primary" onClick={handleJumpToDecision}>
                    Đi tới quyết định
                  </Button>
                )}
                <button
                  type="button"
                  disabled={isFetchingAnyCv}
                  onClick={handleRefreshBothCvs}
                  className={PANE_ACTION_BTN_CLASS}
                >
                  <ReloadOutlined aria-hidden="true" spin={isFetchingAnyCv} />
                  <span>Tải lại 2 CV</span>
                </button>
              </div>
            </div>

            {renderCvGrid(true)}
          </div>,
          document.body
        )}
    </div>
  );
};

export default AdminDuplicateCaseDetailPage;
