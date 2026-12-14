/**
 * @file HrScreeningPage.tsx
 * @description MF-03 screening for Internal HR (HEADHUNT_COD and CV_SOURCING jobs; the backend
 * scopes the list). Opening an application calls start-screening, which moves SUBMITTED to
 * SCREENING. Actions follow the detail's allowedActions: shortlist (send to Client), reject with
 * a reason code, and — when the backend offers it — backup. Filters live in the URL.
 */
import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Input, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { HR_SCREENED_SERVICE_TYPES, screeningApi } from '@/services/api/hrApi';
import { getApiErrorMessage } from '@/services/apiClient';
import type { RecruitmentApplicationItem } from '@/types/api/hr';
import { FilterPills, PageHero, PersonCell, StatusDot, Surface } from '@/features/admin-console/ui';
import { ApplicationWorkbench } from '@/features/recruitment/ApplicationWorkbench';
import { AiScore } from '@/features/screening/AiScore';
import { applicationStatusOf } from './hrLabels';

const STATUS_FILTERS = ['SUBMITTED', 'SCREENING', 'SHORTLISTED', 'REJECTED', 'all'] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];
const FILTER_LABEL: Record<StatusFilter, string> = {
  SUBMITTED: 'Mới nộp',
  SCREENING: 'Đang sàng lọc',
  SHORTLISTED: 'Đã chọn',
  REJECTED: 'Đã loại',
  all: 'Tất cả',
};

const ALL_STATUS_KEYS = ['SUBMITTED', 'SCREENING', 'SHORTLISTED', 'REJECTED'] as const;

const formatDateTime = (v?: string | null) => (v ? dayjs(v).format('HH:mm DD/MM/YYYY') : '—');

// ─── Page ────────────────────────────────────────────────────────────────────

export const HrScreeningPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const status = (STATUS_FILTERS as readonly string[]).includes(searchParams.get('status') ?? '')
    ? (searchParams.get('status') as StatusFilter)
    : 'SUBMITTED';
  const q = searchParams.get('q') ?? '';
  const page = Number(searchParams.get('page')) || 1;
  const openId = searchParams.get('open') ?? undefined;

  const setParam = (key: string, value?: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page' && key !== 'open') next.delete('page');
    setSearchParams(next, { replace: key === 'open' });
  };

  const countsQuery = useQuery({
    queryKey: ['hr-screening', 'counts'],
    queryFn: () =>
      screeningApi.counts(
        'status',
        { serviceTypeCode: HR_SCREENED_SERVICE_TYPES },
        ALL_STATUS_KEYS
      ),
  });

  const counts: Record<StatusFilter, number | undefined> = {
    SUBMITTED: countsQuery.data?.SUBMITTED,
    SCREENING: countsQuery.data?.SCREENING,
    SHORTLISTED: countsQuery.data?.SHORTLISTED,
    REJECTED: countsQuery.data?.REJECTED,
    all: countsQuery.data ? Object.values(countsQuery.data).reduce((a, b) => a + b, 0) : undefined,
  };

  const list = useQuery({
    queryKey: ['hr-screening', 'list', status, q, page],
    queryFn: () => screeningApi.list({
        status: status === 'all' ? undefined : status,
        serviceTypeCode: HR_SCREENED_SERVICE_TYPES,
        candidateName: q || undefined,
        page,
        pageSize: 10,
      }),
    placeholderData: (prev) => prev,
  });

  // N22: "Chọn gửi Client" and "Giao CV" stay two steps for CV_SOURCING; remind HR of CVs chosen but not delivered.
  const undelivered = useQuery({
    queryKey: ['hr-screening', 'sourcing-undelivered'],
    queryFn: async () =>
      (await screeningApi.list({ status: 'SHORTLISTED', serviceTypeCode: 'CV_SOURCING', page: 1, pageSize: 100 })).items.filter(
        (item) => item.serviceTypeCode === 'CV_SOURCING' && !item.sourcingDeliveryStatus
      ),
  });
  const undeliveredItems = undelivered.data ?? [];

  const columns: ColumnsType<RecruitmentApplicationItem> = [
    {
      title: 'Ứng viên',
      key: 'candidate',
      render: (_, r) => <PersonCell name={r.candidateName} secondary={r.candidateEmail} />,
    },
    {
      title: 'Tin tuyển dụng',
      key: 'job',
      render: (_, r) => (
        <div className="min-w-0">
          <div className="truncate font-medium text-slate-900">{r.jobTitle}</div>
          <div className="truncate text-[12.5px] text-slate-600">{r.companyName}</div>
        </div>
      ),
    },
    {
      title: 'Điểm AI',
      key: 'ai',
      width: 170,
      render: (_, r) => <AiScore score={r.aiMatchScore} tier={r.aiMatchTier} status={r.aiStatus} />,
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      width: 190,
      render: (v: string, r) => {
        const st = applicationStatusOf(v, r.serviceTypeCode, r.sourcingDeliveryStatus);
        return <StatusDot tone={st.tone}>{st.label}</StatusDot>;
      },
    },
    { title: 'Nộp lúc', dataIndex: 'appliedAt', width: 150, render: (v: string) => <span className="tabular-nums">{formatDateTime(v)}</span> },
  ];

  return (
    <div>
      <PageHero
        eyebrow="Vận hành"
        title="Sàng lọc hồ sơ"
        description="Hồ sơ ứng tuyển vào tin Tuyển qua Affiliate và Tìm hồ sơ phù hợp. Mở hồ sơ để bắt đầu sàng lọc, rồi chọn gửi Client hoặc loại kèm lý do."
        actions={
          <Button icon={<ReloadOutlined />} size="large" onClick={() => list.refetch()}>
            Tải lại
          </Button>
        }
      />

      {undeliveredItems.length > 0 && (
        <Alert
          className="mb-4"
          type="warning"
          showIcon
          message={`${undeliveredItems.length} hồ sơ CV Sourcing đã chọn nhưng chưa giao cho Client`}
          description="Client chỉ thấy và chấp nhận CV sau khi bạn bấm “Giao CV cho khách hàng” trong hồ sơ. CV chưa giao không được tính vào số CV đã bàn giao."
          action={
            <Button size="small" onClick={() => setParam('open', undeliveredItems[0].applicationId)}>
              Mở hồ sơ đầu tiên
            </Button>
          }
        />
      )}

      <Surface>
        <div key={searchParams.get('q') ?? ''} className="flex flex-wrap items-center gap-3 px-5 pb-3 pt-5">
          <FilterPills
            label="Lọc theo trạng thái"
            value={status}
            onChange={(v) => setParam('status', v)}
            options={STATUS_FILTERS.map((s) => ({ value: s, label: FILTER_LABEL[s], count: counts[s] }))}
          />
          <Input
            size="large"
            allowClear
            defaultValue={q}
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Tìm theo tên ứng viên, nhấn Enter"
            className="max-w-xs"
            onPressEnter={(e) => setParam('q', (e.target as HTMLInputElement).value.trim() || undefined)}
            onChange={(e) => !e.target.value && q && setParam('q', undefined)}
            aria-label="Tìm theo tên ứng viên"
          />
        </div>
        {list.isError ? (
          <div className="p-5">
            <Alert type="error" showIcon message="Không tải được hồ sơ" description={getApiErrorMessage(list.error)} />
          </div>
        ) : (
          <Table<RecruitmentApplicationItem>
            className="admin-soft-table"
            scroll={{ x: 'max-content' }}
            rowKey="applicationId"
            columns={columns}
            dataSource={list.data?.items ?? []}
            loading={list.isFetching}
            onRow={(r) => ({
              onClick: () => setParam('open', r.applicationId),
              onKeyDown: (e) => e.key === 'Enter' && setParam('open', r.applicationId),
              tabIndex: 0,
              className: 'cursor-pointer',
            })}
            pagination={{
              current: page,
              pageSize: 10,
              total: list.data?.total ?? 0,
              showSizeChanger: false,
              onChange: (p) => setParam('page', String(p)),
            }}
            locale={{
              emptyText: (
                <div className="py-10 text-slate-600">
                  {status === 'SUBMITTED' ? 'Không có hồ sơ mới. Mọi hồ sơ đã được mở sàng lọc.' : 'Không có hồ sơ phù hợp bộ lọc.'}
                </div>
              ),
            }}
          />
        )}
      </Surface>

      <ApplicationWorkbench applicationId={openId} audience="hr" onClose={() => setParam('open', undefined)} />
    </div>
  );
};

export default HrScreeningPage;
