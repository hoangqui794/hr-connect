import React, { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Drawer, Input, Select, Skeleton, Table, Tag, message } from 'antd';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import type { ColumnsType } from 'antd/es/table';
import { EyeOutlined, SearchOutlined } from '@ant-design/icons';
import { adminIdentityClaimApi } from '@/services/api/mf02/adminIdentityClaimApi';
import { getApiErrorMessage } from '@/services/apiClient';
import { useAuthStore } from '@/stores/authStore';
import type {
  AdminCandidateDuplicateDecision,
  AdminCandidateDuplicateDetail,
  AdminCandidateDuplicateListItem,
  AdminCandidateDuplicateParty,
  AdminCandidateDuplicateRiskLevel,
  AdminCandidateDuplicateStatus,
  AdminCandidateDuplicateSubmission,
} from '@/types/api/mf02';
import { formatDateTime } from './adminTheme';
import { PersonCell, StatusDot, type Tone } from './ui';

const PAGE_SIZE = 20;
const MIN_REASON_LENGTH = 10;

const DUPLICATE_STATUS_META: Record<string, { label: string; tone: Tone }> = {
  OPEN: { label: 'Chờ xử lý', tone: 'warning' },
  UNDER_REVIEW: { label: 'Đang rà soát', tone: 'info' },
  AWAITING_CANDIDATE: { label: 'Chờ ứng viên', tone: 'info' },
  BLOCKED_FINANCE: { label: 'Chặn do tài chính', tone: 'danger' },
  MERGED: { label: 'Đã hợp nhất', tone: 'success' },
  DISMISSED: { label: 'Không phải trùng', tone: 'neutral' },
};

const RISK_META: Record<string, { label: string; tone: Tone }> = {
  HIGH: { label: 'Rủi ro cao', tone: 'danger' },
  REVIEW: { label: 'Cần rà soát', tone: 'warning' },
};

const RESOLUTION_LABELS: Record<string, string> = {
  MERGE: 'Đã hợp nhất về hồ sơ gốc',
  MERGED: 'Đã hợp nhất về hồ sơ gốc',
  DISMISS: 'Đã xác nhận không phải trùng',
  DISMISSED: 'Đã xác nhận không phải trùng',
  NEED_MORE_EVIDENCE: 'Yêu cầu bổ sung bằng chứng',
};

const SUBMISSION_STATUS_LABELS: Record<string, { label: string; color: string }> = {
  PENDING_CONSENT: { label: 'Chờ xác nhận', color: 'gold' },
  PENDING_IDENTITY_REVIEW: { label: 'Tạm giữ đối chiếu', color: 'orange' },
  SUBMITTED: { label: 'Đã nộp', color: 'blue' },
  ACCEPTED: { label: 'Đã chấp nhận', color: 'green' },
  CONSENTED: { label: 'Đã xác nhận', color: 'green' },
  REJECTED_CONSENT: { label: 'Ứng viên từ chối', color: 'default' },
  REPORTED_UNAUTHORIZED: { label: 'Báo cáo trái phép', color: 'red' },
  EXPIRED: { label: 'Hết hạn', color: 'default' },
  CANCELLED: { label: 'Đã hủy', color: 'default' },
  BLOCKED_DUPLICATE: { label: 'Đã bị chặn trùng', color: 'red' },
  BLOCKED_CLIENT_OWNED: { label: 'Thuộc kho DN', color: 'volcano' },
  CLOSED_DUPLICATE: { label: 'Đóng do trùng', color: 'default' },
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

const statusOptions = [
  { value: '', label: 'Tất cả trạng thái' },
  ...Object.entries(DUPLICATE_STATUS_META).map(([value, meta]) => ({ value, label: meta.label })),
];

const riskOptions = [
  { value: '', label: 'Mọi mức rủi ro' },
  { value: 'HIGH', label: 'Rủi ro cao' },
  { value: 'REVIEW', label: 'Cần rà soát' },
];

const formatPartyContact = (party: AdminCandidateDuplicateParty): string => {
  const parts = [party.maskedEmail, party.maskedPhone].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Chưa có thông tin liên hệ';
};

/** Orders the two profiles consistently: canonical/verified/earlier profile first. */
const orderDuplicateParties = (
  candidateA: AdminCandidateDuplicateParty,
  candidateB: AdminCandidateDuplicateParty,
  canonicalCandidateId?: string | null
): { primary: AdminCandidateDuplicateParty; secondary: AdminCandidateDuplicateParty } => {
  if (canonicalCandidateId === candidateB.candidateId) {
    return { primary: candidateB, secondary: candidateA };
  }
  if (canonicalCandidateId === candidateA.candidateId) {
    return { primary: candidateA, secondary: candidateB };
  }
  if (candidateA.hasAccount !== candidateB.hasAccount) {
    return candidateA.hasAccount
      ? { primary: candidateA, secondary: candidateB }
      : { primary: candidateB, secondary: candidateA };
  }
  const timeA = Date.parse(candidateA.createdAt);
  const timeB = Date.parse(candidateB.createdAt);
  if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
    return timeA < timeB
      ? { primary: candidateA, secondary: candidateB }
      : { primary: candidateB, secondary: candidateA };
  }
  return { primary: candidateA, secondary: candidateB };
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

interface AdminDuplicateCasesPanelProps {
  status?: AdminCandidateDuplicateStatus;
  riskLevel?: AdminCandidateDuplicateRiskLevel;
  search?: string;
  page: number;
  onParamChange: (key: string, value?: string) => void;
  refreshSignal: number;
}

export const AdminDuplicateCasesPanel: React.FC<AdminDuplicateCasesPanelProps> = ({
  status,
  riskLevel,
  search,
  page,
  onParamChange,
  refreshSignal,
}) => {
  const queryClient = useQueryClient();
  const canView = useAuthStore((state) => state.hasPermission('candidate_duplicate.view'));
  const canResolve = useAuthStore((state) => state.hasPermission('candidate_duplicate.resolve'));

  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [openingCvCandidateId, setOpeningCvCandidateId] = useState<string | null>(null);

  const params = useMemo(
    () => ({ status: status || undefined, riskLevel: riskLevel || undefined, search, page, pageSize: PAGE_SIZE }),
    [status, riskLevel, search, page]
  );

  const list = useQuery({
    queryKey: ['admin-candidate-duplicate-cases', params, refreshSignal],
    queryFn: () => adminIdentityClaimApi.listDuplicateCases(params),
    enabled: canView,
    placeholderData: (previous) => previous,
  });

  const detail = useQuery({
    queryKey: ['admin-candidate-duplicate-case-detail', selectedCaseId],
    queryFn: () => adminIdentityClaimApi.getDuplicateCase(selectedCaseId!),
    enabled: Boolean(selectedCaseId) && canView,
  });

  const isCaseClosed = detail.data?.status === 'MERGED' || detail.data?.status === 'DISMISSED';

  const preview = useQuery({
    queryKey: ['admin-candidate-duplicate-case-preview', selectedCaseId, detail.data?.concurrencyToken],
    queryFn: () => adminIdentityClaimApi.previewMerge(selectedCaseId!),
    enabled: Boolean(selectedCaseId) && Boolean(detail.data) && !isCaseClosed && canResolve,
    retry: false,
  });

  const resolveMutation = useMutation({
    mutationFn: async (decision: AdminCandidateDuplicateDecision) => {
      if (!selectedCaseId || !detail.data) throw new Error('Thiếu thông tin hồ sơ đối chiếu.');
      const trimmedReason = reason.trim();
      const concurrencyToken = preview.data?.concurrencyToken ?? detail.data.concurrencyToken;
      return adminIdentityClaimApi.resolveDuplicateCase(selectedCaseId, {
        decision,
        reason: trimmedReason,
        concurrencyToken,
        idempotencyKey: `admin-duplicate-${decision.toLowerCase()}:${selectedCaseId}:${concurrencyToken}`,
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
        queryClient.invalidateQueries({ queryKey: ['admin-candidate-duplicate-case-detail', selectedCaseId] }),
        queryClient.invalidateQueries({ queryKey: ['admin-candidate-duplicate-case-preview', selectedCaseId] }),
      ]);
    },
    onError: (err) => {
      message.error(getApiErrorMessage(err));
    },
  });

  const openCase = (caseId: string) => {
    setSelectedCaseId(caseId);
    setReason('');
    setReasonError(null);
    setOpeningCvCandidateId(null);
  };

  const closeDrawer = () => {
    setSelectedCaseId(null);
    setReason('');
    setReasonError(null);
    setOpeningCvCandidateId(null);
  };

  const handleReasonChange = (value: string) => {
    setReason(value);
    if (reasonError) setReasonError(null);
  };

  const handleViewCv = async (party: AdminCandidateDuplicateParty) => {
    if (!selectedCaseId) return;
    const previewWindow = window.open('', '_blank');
    if (previewWindow) previewWindow.opener = null;
    setOpeningCvCandidateId(party.candidateId);
    try {
      const result = await adminIdentityClaimApi.getDuplicateCaseCvDownloadUrl(
        selectedCaseId,
        party.candidateId
      );
      if (previewWindow) {
        previewWindow.location.href = result.downloadUrl;
      } else {
        window.open(result.downloadUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      previewWindow?.close();
      message.error(getApiErrorMessage(err, 'Không mở được CV của hồ sơ này.'));
    } finally {
      setOpeningCvCandidateId(null);
    }
  };

  const columns: ColumnsType<AdminCandidateDuplicateListItem> = [
    {
      title: 'Hồ sơ gốc / tạo trước',
      key: 'candidateA',
      render: (_, item) => {
        const { primary } = orderDuplicateParties(item.candidateA, item.candidateB);
        return <PersonCell name={primary.fullName} secondary={formatPartyContact(primary)} />;
      },
    },
    {
      title: 'Hồ sơ nghi trùng',
      key: 'candidateB',
      render: (_, item) => {
        const { secondary } = orderDuplicateParties(item.candidateA, item.candidateB);
        return <PersonCell name={secondary.fullName} secondary={formatPartyContact(secondary)} />;
      },
    },
    {
      title: 'Tin tuyển dụng',
      key: 'job',
      render: (_, item) =>
        item.jobTitle ? (
          <div>
            <div className="font-medium text-slate-800">{item.jobTitle}</div>
            {item.companyName && <div className="text-xs text-slate-500">{item.companyName}</div>}
          </div>
        ) : (
          <span className="text-slate-500">Liên hồ sơ</span>
        ),
    },
    {
      title: 'Mức rủi ro',
      dataIndex: 'riskLevel',
      width: 130,
      render: (value: string) => (
        <StatusDot tone={RISK_META[value]?.tone ?? 'neutral'}>{RISK_META[value]?.label ?? value}</StatusDot>
      ),
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      width: 160,
      render: (value: string) => (
        <StatusDot tone={DUPLICATE_STATUS_META[value]?.tone ?? 'neutral'}>
          {DUPLICATE_STATUS_META[value]?.label ?? value}
        </StatusDot>
      ),
    },
    {
      title: 'Phát hiện lúc',
      dataIndex: 'createdAt',
      width: 165,
      render: (value: string) => <span className="tabular-nums">{formatDateTime(value)}</span>,
    },
  ];

  if (!canView) {
    return <Alert type="error" showIcon message="Bạn không có quyền xem danh sách hồ sơ nghi trùng." />;
  }

  const data = list.data;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 px-5 pb-3 pt-5">
        <Select
          size="large"
          value={status ?? ''}
          options={statusOptions}
          className="w-52"
          onChange={(value) => onParamChange('dupStatus', value || undefined)}
          aria-label="Lọc trạng thái hồ sơ nghi trùng"
        />
        <Select
          size="large"
          value={riskLevel ?? ''}
          options={riskOptions}
          className="w-44"
          onChange={(value) => onParamChange('risk', value || undefined)}
          aria-label="Lọc mức rủi ro"
        />
        <Input
          allowClear
          size="large"
          defaultValue={search}
          prefix={<SearchOutlined className="text-slate-500" aria-hidden />}
          placeholder="Tên ứng viên, job... nhấn Enter"
          className="max-w-xs"
          maxLength={200}
          onPressEnter={(event) => onParamChange('dupQ', event.currentTarget.value.trim() || undefined)}
          onChange={(event) => !event.target.value && search && onParamChange('dupQ', undefined)}
          aria-label="Tìm hồ sơ nghi trùng"
        />
        {data && (
          <span className="ml-auto text-sm text-slate-600 tabular-nums">{data.totalCount} hồ sơ nghi trùng</span>
        )}
      </div>

      {list.isError ? (
        <div className="p-5">
          <Alert
            type="error"
            showIcon
            message="Không tải được danh sách hồ sơ nghi trùng"
            description={getApiErrorMessage(list.error)}
          />
        </div>
      ) : (
        <Table<AdminCandidateDuplicateListItem>
          className="admin-soft-table w-full table-auto"
          rowKey="duplicateCaseId"
          loading={list.isLoading}
          columns={columns}
          dataSource={data?.items ?? []}
          locale={{
            emptyText: 'Không có hồ sơ nghi trùng nào phù hợp bộ lọc.',
          }}
          onRow={(item) => {
            const { primary, secondary } = orderDuplicateParties(item.candidateA, item.candidateB);
            return {
              onClick: () => openCase(item.duplicateCaseId),
              onKeyDown: (event) => {
                if (event.key === 'Enter') openCase(item.duplicateCaseId);
              },
              tabIndex: 0,
              className: 'cursor-pointer',
              'aria-label': `Mở hồ sơ nghi trùng giữa ${primary.fullName} và ${secondary.fullName}`,
            };
          }}
          pagination={{
            current: data?.page ?? page,
            pageSize: PAGE_SIZE,
            total: data?.totalCount ?? 0,
            showSizeChanger: false,
            hideOnSinglePage: true,
            onChange: (nextPage) => onParamChange('dupPage', String(nextPage)),
          }}
        />
      )}

      <Drawer
        title="Chi tiết hồ sơ nghi trùng"
        open={Boolean(selectedCaseId)}
        onClose={closeDrawer}
        width={820}
        styles={{ body: { overscrollBehavior: 'contain' } }}
        destroyOnClose
      >
        {detail.isLoading ? (
          <Skeleton active paragraph={{ rows: 8 }} />
        ) : detail.isError ? (
          <Alert
            type="error"
            showIcon
            message="Không tải được chi tiết hồ sơ nghi trùng"
            description={getApiErrorMessage(detail.error)}
          />
        ) : detail.data ? (
          <DuplicateCaseDrawerContent
            key={detail.data.duplicateCaseId}
            detail={detail.data}
            preview={preview.data}
            previewLoading={preview.isLoading}
            previewError={preview.isError ? getApiErrorMessage(preview.error) : null}
            canResolve={canResolve}
            isCaseClosed={isCaseClosed}
            reason={reason}
            reasonError={reasonError}
            openingCvCandidateId={openingCvCandidateId}
            submitting={resolveMutation.isPending}
            onReasonChange={handleReasonChange}
            onReasonError={setReasonError}
            onViewCv={handleViewCv}
            onResolve={(decision) => resolveMutation.mutate(decision)}
          />
        ) : null}
      </Drawer>
    </>
  );
};

interface DuplicateCaseDrawerContentProps {
  detail: AdminCandidateDuplicateDetail;
  preview?: {
    recommendedCanonicalCandidateId: string;
    sourceCandidateId: string;
    recommendationReason: string;
    canMerge: boolean;
    collisions: Array<{ jobId: string; jobTitle: string; resolutionRule: string }>;
    financeBlockers: Array<{ payoutId: string; payoutStatus: string; reasonCode: string }>;
  };
  previewLoading: boolean;
  previewError: string | null;
  canResolve: boolean;
  isCaseClosed: boolean;
  reason: string;
  reasonError: string | null;
  openingCvCandidateId: string | null;
  submitting: boolean;
  onReasonChange: (value: string) => void;
  onReasonError: (error: string | null) => void;
  onViewCv: (party: AdminCandidateDuplicateParty) => void;
  onResolve: (decision: AdminCandidateDuplicateDecision) => void;
}

const DuplicateCaseDrawerContent: React.FC<DuplicateCaseDrawerContentProps> = ({
  detail,
  preview,
  previewLoading,
  previewError,
  canResolve,
  isCaseClosed,
  reason,
  reasonError,
  openingCvCandidateId,
  submitting,
  onReasonChange,
  onReasonError,
  onViewCv,
  onResolve,
}) => {
  const [showAutoBlocked, setShowAutoBlocked] = useState(false);
  const reasonInputRef = useRef<TextAreaRef>(null);
  const canonicalId = detail.canonicalCandidateId ?? preview?.recommendedCanonicalCandidateId ?? null;
  const { primary, secondary } = orderDuplicateParties(detail.candidateA, detail.candidateB, canonicalId);
  const isMerged = detail.status === 'MERGED';
  const isDismissed = detail.status === 'DISMISSED';

  const sortedSubmissions = useMemo(
    () =>
      [...detail.submissions].sort((a, b) => {
        const timeA = Date.parse(a.submittedAt);
        const timeB = Date.parse(b.submittedAt);
        if (Number.isNaN(timeA) || Number.isNaN(timeB)) return 0;
        return timeA - timeB;
      }),
    [detail.submissions]
  );

  const { primarySubmissions, autoBlockedSubmissions } = useMemo(() => {
    const primaryList: AdminCandidateDuplicateSubmission[] = [];
    const blockedList: AdminCandidateDuplicateSubmission[] = [];
    for (const sub of sortedSubmissions) {
      const isPostMergeSecondaryBlock =
        isMerged && sub.candidateId === secondary.candidateId && sub.status === 'BLOCKED_DUPLICATE';
      if (sub.status === 'BLOCKED_DUPLICATE' && !isPostMergeSecondaryBlock) {
        blockedList.push(sub);
      } else {
        primaryList.push(sub);
      }
    }
    return { primarySubmissions: primaryList, autoBlockedSubmissions: blockedList };
  }, [sortedSubmissions, isMerged, secondary.candidateId]);

  const handleDecisionClick = (decision: AdminCandidateDuplicateDecision) => {
    if (reason.trim().length < MIN_REASON_LENGTH) {
      onReasonError(`Vui lòng nhập lý do xử lý tối thiểu ${MIN_REASON_LENGTH} ký tự trước khi xác nhận.`);
      reasonInputRef.current?.focus();
      return;
    }
    onReasonError(null);
    onResolve(decision);
  };

  const renderPartyCard = (party: AdminCandidateDuplicateParty, variant: 'primary' | 'secondary') => {
    const isPrimary = variant === 'primary';
    const cardTone = isPrimary
      ? !isDismissed
        ? 'border-emerald-300 bg-emerald-50/50'
        : 'border-slate-200 bg-slate-50/70'
      : !isCaseClosed
        ? 'border-amber-200 bg-amber-50/40'
        : 'border-slate-200 bg-slate-50/70';

    const roleTag = isPrimary ? (
      isMerged ? (
        <Tag color="green">Hồ sơ gốc (đã giữ lại)</Tag>
      ) : isDismissed ? (
        <Tag>Hồ sơ tạo trước</Tag>
      ) : (
        <Tag color="green">Hồ sơ gốc đề xuất (giữ lại)</Tag>
      )
    ) : isMerged ? (
      <Tag>Đã gộp vào hồ sơ gốc</Tag>
    ) : isDismissed ? (
      <Tag>Hồ sơ đối chiếu</Tag>
    ) : (
      <Tag color="gold">Hồ sơ nghi trùng (sẽ gộp)</Tag>
    );

    return (
      <div className={`rounded-lg border p-4 ${cardTone}`}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          {roleTag}
          {party.hasAccount ? <Tag color="blue">Đã có tài khoản</Tag> : <Tag>Chưa có tài khoản</Tag>}
        </div>
        <div className="text-base font-semibold text-slate-900">{party.fullName}</div>
        <dl className="mt-2 mb-0 space-y-1 text-sm text-slate-600">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-slate-500">Email</dt>
            <dd className="m-0 font-medium text-slate-800">{party.maskedEmail ?? '—'}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-slate-500">SĐT</dt>
            <dd className="m-0 font-medium text-slate-800 tabular-nums">{party.maskedPhone ?? '—'}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-slate-500">Tạo lúc</dt>
            <dd className="m-0 text-slate-700 tabular-nums">{formatDateTime(party.createdAt)}</dd>
          </div>
        </dl>
        <div className="mt-3 flex items-center justify-end border-t border-slate-200/70 pt-2.5">
          <Button
            size="small"
            icon={<EyeOutlined />}
            loading={openingCvCandidateId === party.candidateId}
            onClick={() => onViewCv(party)}
            aria-label={`Xem CV của ${party.fullName} (${party.maskedEmail ?? party.maskedPhone ?? (isPrimary ? 'Hồ sơ gốc' : 'Hồ sơ nghi trùng')})`}
          >
            Xem CV
          </Button>
        </div>
      </div>
    );
  };

  const submissionColumns: ColumnsType<AdminCandidateDuplicateSubmission> = [
    {
      title: 'Thuộc hồ sơ',
      key: 'party',
      width: 155,
      render: (_, sub) => {
        const isPrimary = sub.candidateId === primary.candidateId;
        const party = isPrimary ? primary : secondary;
        const badgeLabel = isPrimary
          ? isDismissed
            ? 'Hồ sơ tạo trước'
            : 'Hồ sơ gốc'
          : isMerged
            ? 'Hồ sơ đã gộp'
            : isDismissed
              ? 'Hồ sơ đối chiếu'
              : 'Hồ sơ nghi trùng';
        const badgeColor = isPrimary ? (isDismissed ? 'default' : 'green') : isMerged || isDismissed ? 'default' : 'gold';
        return (
          <div>
            <Tag color={badgeColor} className="mr-0">
              {badgeLabel}
            </Tag>
            <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
              {party.maskedEmail ?? party.maskedPhone ?? party.fullName}
            </div>
          </div>
        );
      },
    },
    {
      title: 'Nguồn & thời gian',
      key: 'source',
      width: 150,
      render: (_, sub) => (
        <div>
          <div className="text-sm text-slate-800">{SOURCE_LABELS[sub.source] ?? sub.source}</div>
          <div className="text-xs text-slate-500 tabular-nums">{formatDateTime(sub.submittedAt)}</div>
        </div>
      ),
    },
    {
      title: 'Trạng thái đơn',
      dataIndex: 'status',
      width: 155,
      render: (value: string) => {
        const meta = SUBMISSION_STATUS_LABELS[value];
        return (
          <div>
            <Tag color={meta?.color ?? 'default'}>{meta?.label ?? value}</Tag>
            {value === 'BLOCKED_DUPLICATE' && (
              <div className="mt-0.5 text-[11px] text-slate-500">Đóng trùng sau hợp nhất</div>
            )}
          </div>
        );
      },
    },
    {
      title: 'Xác nhận ứng viên',
      key: 'consent',
      width: 145,
      render: (_, sub) =>
        sub.consentStatus ? (
          <div>
            <div className="text-sm text-slate-800">
              {CONSENT_STATUS_LABELS[sub.consentStatus] ?? sub.consentStatus}
            </div>
            {sub.consentRespondedAt && (
              <div className="text-xs text-slate-500 tabular-nums">{formatDateTime(sub.consentRespondedAt)}</div>
            )}
          </div>
        ) : (
          <span className="text-slate-400">Không yêu cầu</span>
        ),
    },
    {
      title: 'Quyền hoa hồng',
      key: 'attribution',
      render: (_, sub) => {
        const attrLabel = sub.attributionStatus
          ? ATTRIBUTION_LABELS[sub.attributionStatus] ?? sub.attributionStatus
          : 'Chưa ghi nhận';
        const commLabels = sub.commissionStatuses.map((status) => COMMISSION_LABELS[status] ?? status);
        return (
          <div className="space-y-0.5 text-xs">
            <div className="font-medium text-slate-800">{attrLabel}</div>
            {commLabels.length > 0 && <div className="text-slate-500">{commLabels.join(' · ')}</div>}
          </div>
        );
      },
    },
  ];

  const autoBlockedColumns: ColumnsType<AdminCandidateDuplicateSubmission> = [
    {
      title: 'Trùng với hồ sơ',
      key: 'matchedParty',
      width: 175,
      render: (_, sub) => {
        const isPrimary = sub.candidateId === primary.candidateId;
        const party = isPrimary ? primary : secondary;
        return (
          <div>
            <Tag className="mr-0">{isPrimary ? 'Trùng với Hồ sơ gốc' : 'Trùng với Hồ sơ nghi trùng'}</Tag>
            <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
              {party.maskedEmail ?? party.maskedPhone ?? party.fullName}
            </div>
          </div>
        );
      },
    },
    {
      title: 'Nguồn & thời gian',
      key: 'source',
      width: 155,
      render: (_, sub) => (
        <div>
          <div className="text-sm text-slate-800">{SOURCE_LABELS[sub.source] ?? sub.source}</div>
          <div className="text-xs text-slate-500 tabular-nums">{formatDateTime(sub.submittedAt)}</div>
        </div>
      ),
    },
    {
      title: 'Trạng thái',
      key: 'status',
      width: 165,
      render: () => (
        <div>
          <Tag color="red">Lượt nộp bị chặn</Tag>
          <div className="mt-0.5 text-[11px] text-slate-500">Trùng Email/SĐT lúc nộp</div>
        </div>
      ),
    },
    {
      title: 'Quyền hoa hồng',
      key: 'attribution',
      render: () => <span className="text-xs text-slate-500">Không ghi nhận</span>,
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <StatusDot tone={DUPLICATE_STATUS_META[detail.status]?.tone ?? 'neutral'}>
          {DUPLICATE_STATUS_META[detail.status]?.label ?? detail.status}
        </StatusDot>
        <StatusDot tone={RISK_META[detail.riskLevel]?.tone ?? 'neutral'}>
          {RISK_META[detail.riskLevel]?.label ?? detail.riskLevel}
        </StatusDot>
        {detail.job && (
          <span className="text-sm text-slate-600">
            Vị trí: <strong className="text-slate-900">{detail.job.title}</strong> ({detail.job.companyName})
          </span>
        )}
      </div>

      {detail.resolution && (
        <Alert
          type={isMerged ? 'success' : 'info'}
          showIcon
          message={RESOLUTION_LABELS[detail.resolution] ?? `Kết quả xử lý: ${detail.resolution}`}
          description={detail.resolutionReason ? `Lý do: ${detail.resolutionReason}` : undefined}
        />
      )}

      <div>
        <h4 className="mb-2 text-sm font-semibold text-slate-900">So sánh 2 hồ sơ</h4>
        {isDismissed ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {renderPartyCard(primary, 'primary')}
            {renderPartyCard(secondary, 'secondary')}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto_1fr] md:items-stretch">
            {renderPartyCard(primary, 'primary')}
            <div
              aria-hidden="true"
              className="flex items-center justify-center gap-1.5 text-xs font-medium text-slate-500 md:flex-col md:px-1"
            >
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-sm text-slate-600">
                ←
              </span>
              <span>Gộp về gốc</span>
            </div>
            {renderPartyCard(secondary, 'secondary')}
          </div>
        )}
      </div>

      <div>
        <h4 className="mb-2 text-sm font-semibold text-slate-900">Tín hiệu phát hiện trùng ({detail.signals.length})</h4>
        <div className="space-y-2">
          {detail.signals.map((signal, index) => {
            const readableEvidence = formatSignalEvidence(signal.reasonCode, signal.evidence);
            return (
              <div key={`${signal.reasonCode}-${index}`} className="rounded-lg border border-slate-200 p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-900">
                    {SIGNAL_LABELS[signal.reasonCode] ?? signal.reasonCode}
                  </span>
                  <Tag color={signal.score >= 0.9 ? 'red' : 'orange'} className="tabular-nums">
                    Độ tin cậy: {Math.round(signal.score * 100)}%
                  </Tag>
                </div>
                {readableEvidence && <div className="mt-1 text-xs text-slate-600">{readableEvidence}</div>}
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <h4 className="mb-1 text-sm font-semibold text-slate-900">
          Lịch sử lượt nộp liên quan ({primarySubmissions.length})
        </h4>
        <p className="mb-2 text-xs leading-relaxed text-slate-600">
          Sắp xếp từ sớm nhất đến mới nhất để xác định lượt được giữ quyền hoa hồng.
        </p>
        {primarySubmissions.length === 0 && autoBlockedSubmissions.length === 0 ? (
          <div className="text-sm text-slate-500">Chưa có lượt nộp nào gắn với cặp hồ sơ này.</div>
        ) : (
          <>
            {primarySubmissions.length > 0 && (
              <Table<AdminCandidateDuplicateSubmission>
                size="small"
                rowKey="submissionId"
                columns={submissionColumns}
                dataSource={primarySubmissions}
                pagination={false}
                scroll={{ x: 680 }}
                rowClassName={(sub) =>
                  sub.status === 'BLOCKED_DUPLICATE' || sub.status === 'CANCELLED' || sub.status === 'EXPIRED'
                    ? 'opacity-70 bg-slate-50/60'
                    : ''
                }
                className="rounded-lg border border-slate-200"
              />
            )}
            {autoBlockedSubmissions.length > 0 && (
              <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70">
                <button
                  type="button"
                  aria-expanded={showAutoBlocked}
                  onClick={() => setShowAutoBlocked((open) => !open)}
                  className="flex min-h-[38px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3.5 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600"
                >
                  <span>
                    {showAutoBlocked ? 'Ẩn' : 'Xem'} {autoBlockedSubmissions.length} lượt nộp trùng khác đã bị hệ thống
                    chặn tự động
                  </span>
                  <span aria-hidden="true" className="text-slate-500">
                    {showAutoBlocked ? '▾' : '▸'}
                  </span>
                </button>
                {showAutoBlocked && (
                  <div className="border-t border-slate-200 bg-white p-2.5">
                    <Table<AdminCandidateDuplicateSubmission>
                      size="small"
                      rowKey="submissionId"
                      columns={autoBlockedColumns}
                      dataSource={autoBlockedSubmissions}
                      pagination={false}
                      scroll={{ x: 600 }}
                    />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {!isCaseClosed && canResolve && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <h4 className="text-sm font-semibold text-slate-900">Xem trước hợp nhất &amp; Quyết định</h4>

          {previewLoading ? (
            <Skeleton active paragraph={{ rows: 2 }} />
          ) : previewError ? (
            <Alert type="warning" showIcon message="Chưa tải được bản xem trước hợp nhất" description={previewError} />
          ) : preview ? (
            <div className="space-y-2 text-sm">
              <div className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 bg-white p-3 sm:grid-cols-2">
                <div>
                  <span className="font-medium text-emerald-700">Giữ lại:</span>{' '}
                  <span className="font-semibold text-slate-900">{primary.fullName}</span>
                  <div className="text-xs text-slate-500 tabular-nums">{formatPartyContact(primary)}</div>
                </div>
                <div>
                  <span className="font-medium text-amber-700">Gộp &amp; đóng:</span>{' '}
                  <span className="font-semibold text-slate-900">{secondary.fullName}</span>
                  <div className="text-xs text-slate-500 tabular-nums">{formatPartyContact(secondary)}</div>
                </div>
              </div>
              <div className="text-slate-700">
                <strong>Đề xuất:</strong>{' '}
                {RECOMMENDATION_REASON_LABELS[preview.recommendationReason] ?? preview.recommendationReason}
              </div>
              {preview.collisions.length > 0 && (
                <Alert
                  type="info"
                  showIcon
                  message={`Phát hiện ${preview.collisions.length} lượt nộp trùng vào cùng công việc`}
                  description="Khi hợp nhất, hệ thống giữ lại đơn của Affiliate được ứng viên xác nhận sớm nhất và tự động chặn trùng các đơn nộp sau."
                />
              )}
              {preview.financeBlockers.length > 0 && (
                <Alert
                  type="error"
                  showIcon
                  message="Bị chặn hợp nhất do đã có chi trả hoa hồng hoàn tất"
                  description={preview.financeBlockers.map((b) => `${b.reasonCode} (${b.payoutStatus})`).join(', ')}
                />
              )}
            </div>
          ) : null}

          <div>
            <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Mẫu ghi chú nhanh">
              <span className="mr-1 text-xs text-slate-500">Chọn nhanh:</span>
              {QUICK_REASON_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onReasonChange(preset.reason)}
                  className="min-h-[32px] cursor-pointer rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <label htmlFor="duplicate-resolve-reason" className="mb-1 block text-xs font-medium text-slate-700">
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
              onChange={(event) => onReasonChange(event.target.value)}
              placeholder="Ví dụ: Đã đối chiếu file CV SHA-256 và thông tin ứng viên, xác nhận cùng một người và hợp nhất về hồ sơ gốc..."
            />
            {reasonError && (
              <div id="duplicate-resolve-reason-error" role="alert" className="mt-1 text-xs font-medium text-red-600">
                {reasonError}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="primary"
              loading={submitting}
              disabled={submitting || Boolean(preview && !preview.canMerge)}
              onClick={() => handleDecisionClick('MERGE')}
            >
              Hợp nhất về hồ sơ gốc
            </Button>
            <Button loading={submitting} disabled={submitting} onClick={() => handleDecisionClick('DISMISS')}>
              Không phải trùng
            </Button>
            <Button
              loading={submitting}
              disabled={submitting}
              onClick={() => handleDecisionClick('NEED_MORE_EVIDENCE')}
            >
              Cần thêm bằng chứng
            </Button>
          </div>
          <p className="mb-0 text-xs text-slate-500">
            Hợp nhất sẽ gộp mềm về Hồ sơ gốc (giữ lại toàn bộ lịch sử đối soát), giữ quyền hoa hồng cho lượt được ứng
            viên xác nhận sớm nhất và chặn trùng các lượt nộp sau vào cùng công việc.
          </p>
        </div>
      )}
    </div>
  );
};
