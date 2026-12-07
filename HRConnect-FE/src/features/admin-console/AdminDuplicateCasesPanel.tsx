import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Alert, Input, Select, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { SearchOutlined } from '@ant-design/icons';
import { adminIdentityClaimApi } from '@/services/api/mf02/adminIdentityClaimApi';
import { getApiErrorMessage } from '@/services/apiClient';
import { useAuthStore } from '@/stores/authStore';
import type {
  AdminCandidateDuplicateListItem,
  AdminCandidateDuplicateParty,
  AdminCandidateDuplicateRiskLevel,
  AdminCandidateDuplicateStatus,
} from '@/types/api/mf02';
import { formatDateTime } from './adminTheme';
import { PersonCell, StatusDot, type Tone } from './ui';

const PAGE_SIZE = 20;

export const DUPLICATE_STATUS_META: Record<string, { label: string; tone: Tone }> = {
  OPEN: { label: 'Chờ xử lý', tone: 'warning' },
  UNDER_REVIEW: { label: 'Đang rà soát', tone: 'info' },
  AWAITING_CANDIDATE: { label: 'Chờ ứng viên', tone: 'info' },
  BLOCKED_FINANCE: { label: 'Chặn do tài chính', tone: 'danger' },
  MERGED: { label: 'Đã hợp nhất', tone: 'success' },
  DISMISSED: { label: 'Không phải trùng', tone: 'neutral' },
};

export const RISK_META: Record<string, { label: string; tone: Tone }> = {
  HIGH: { label: 'Rủi ro cao', tone: 'danger' },
  REVIEW: { label: 'Cần rà soát', tone: 'warning' },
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

export const formatPartyContact = (party: AdminCandidateDuplicateParty): string => {
  const parts = [party.maskedEmail, party.maskedPhone].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Chưa có thông tin liên hệ';
};

/** Orders the two profiles consistently: canonical/verified/earlier profile first. */
export const orderDuplicateParties = (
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
  const navigate = useNavigate();
  const canView = useAuthStore((state) => state.hasPermission('candidate_duplicate.view'));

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

  const openCase = (caseId: string) => {
    navigate(`/admin/candidate-identity-claims/duplicates/${caseId}`);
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
    </>
  );
};
