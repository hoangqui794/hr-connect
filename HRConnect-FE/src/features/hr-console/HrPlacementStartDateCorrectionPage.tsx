/**
 * @file HrPlacementStartDateCorrectionPage.tsx
 * @description MF-04 Internal HR screen for correcting an accidentally recorded
 * actual start date. This is intentionally a narrow operational page: it does
 * not review commissions, service fees, warranty cases or payouts (MF-05).
 */
import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App as AntApp, Button, DatePicker, Drawer, Form, Input, Skeleton, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ArrowRightOutlined, CalendarOutlined, EditOutlined, EyeOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { getApiErrorMessage } from '@/services/apiClient';
import { placementCorrectionApi } from '@/services/api/hrApi';
import type { PlacementCorrectionDetail, PlacementItem } from '@/types/api/hr';
import { FilterPills, PageHero, PersonCell, StatusDot, Surface } from '@/features/admin-console/ui';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { PLACEMENT_STATUS, pick } from './hrLabels';

const PAGE_SIZE = 10;
const DATE_FORMAT = 'YYYY-MM-DD';
const date = (value?: string | null) => (value ? dayjs(value).format('DD/MM/YYYY') : '—');

const JobCell: React.FC<{ placement: PlacementItem }> = ({ placement }) => (
  <div className="min-w-0">
    <div className="truncate font-medium text-slate-900">{placement.job.title}</div>
    <div className="truncate text-[12.5px] text-slate-600">{placement.job.companyName}</div>
  </div>
);

const DetailRows: React.FC<{ detail: PlacementCorrectionDetail; correctionWindowText: string }> = ({
  detail,
  correctionWindowText,
}) => (
  <dl className="m-0 divide-y divide-slate-100 text-sm">
    {[
      ['Ứng viên', detail.candidate.fullName],
      ['Email', detail.candidate.email],
      ['Số điện thoại', detail.candidate.phone ?? '—'],
      ['Công việc', detail.job.title],
      ['Doanh nghiệp', detail.job.companyName],
      ['Vị trí', detail.position ?? '—'],
      ['Phòng ban', detail.department ?? '—'],
      ['Ngày đi làm thực tế', date(detail.actualStartDate)],
      ...(detail.offer?.startDate ? [['Ngày dự kiến (Offer)', date(detail.offer.startDate)]] : []),
      ...(detail.warranty?.endDate ? [['Hạn bảo hành hiện tại', date(detail.warranty.endDate)]] : []),
      ['Xác nhận lúc', date(detail.confirmedAt)],
      ['Thời hạn sửa ngày', correctionWindowText],
      ['Người xác nhận', detail.confirmedByName ?? '—'],
    ].map(([label, value]) => (
      <div key={label} className="grid grid-cols-[150px_1fr] gap-4 py-2.5 first:pt-0">
        <dt className="text-slate-600">{label}</dt>
        <dd className="m-0 break-words text-right font-medium text-slate-900">{value}</dd>
      </div>
    ))}
  </dl>
);

/** Internal HR / Platform Admin only. Backend repeats every permission and correction rule. */
export const HrPlacementStartDateCorrectionPage: React.FC = () => {
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'STARTED' | 'LEFT_DURING_WARRANTY'>('ALL');
  const [searchText, setSearchText] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [highlightedPlacementId, setHighlightedPlacementId] = useState<string | null>(null);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [form] = Form.useForm<{ actualStartDate: Dayjs; reason: string }>();
  const queryClient = useQueryClient();
  const { message } = AntApp.useApp();

  const trimmedKeyword = useDebouncedValue(searchText.trim(), 300);
  useEffect(() => {
    setPage(1);
  }, [statusFilter, trimmedKeyword]);

  const highlightParam = searchParams.get('highlight');
  useEffect(() => {
    if (!highlightParam) return;
    setSelectedId(highlightParam);
    setHighlightedPlacementId(null);
    window.requestAnimationFrame(() => {
      setHighlightedPlacementId(highlightParam);
      window.requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`tr[data-placement-id="${highlightParam}"]`);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    });
    const next = new URLSearchParams(searchParams);
    next.delete('highlight');
    setSearchParams(next, { replace: true });
  }, [highlightParam, searchParams, setSearchParams]);

  const placements = useQuery({
    queryKey: ['mf04-placement-correction', statusFilter, trimmedKeyword, page],
    queryFn: () =>
      placementCorrectionApi.list({
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        keyword: trimmedKeyword || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
    placeholderData: (previous) => previous,
  });
  const detail = useQuery({
    queryKey: ['mf04-placement-correction', selectedId],
    queryFn: () => placementCorrectionApi.get(selectedId!),
    enabled: selectedId !== null,
  });
  // The window length is a business setting; the backend sends the resulting deadline and enforces it again on save.
  const correctionDeadline = detail.data?.startDateCorrectionDeadline ? dayjs(detail.data.startDateCorrectionDeadline) : null;
  const correctionWindowExpired = correctionDeadline ? dayjs().isAfter(correctionDeadline) : false;
  const remainingWindowDays = correctionDeadline ? Math.max(0, correctionDeadline.diff(dayjs(), 'day')) : null;
  const correctionWindowText = !correctionDeadline
    ? '—'
    : correctionWindowExpired
      ? `Đã hết hạn (${correctionDeadline.format('DD/MM/YYYY')})`
      : remainingWindowDays === 0
        ? `Còn dưới 1 ngày (hạn ${correctionDeadline.format('DD/MM/YYYY')})`
        : `Còn ${remainingWindowDays} ngày (hạn ${correctionDeadline.format('DD/MM/YYYY')})`;
  const serviceFeePaid = detail.data?.financial?.serviceFeeStatus?.toUpperCase() === 'PAID';
  const correctionDisabled = correctionWindowExpired || serviceFeePaid;
  const disabledReason = serviceFeePaid
    ? 'Phí dịch vụ của đợt nhận việc này đã được thanh toán nên không thể chỉnh sửa ngày đi làm.'
    : correctionWindowExpired
      ? `Đã quá hạn sửa ngày đi làm${correctionDeadline ? ` (hạn ${correctionDeadline.format('DD/MM/YYYY')})` : ''}.`
      : undefined;

  const correction = useMutation({
    mutationFn: ({ placementId, actualStartDate, reason }: { placementId: string; actualStartDate: string; reason: string }) =>
      placementCorrectionApi.correctStartDate(placementId, { actualStartDate, reason }),
    onSuccess: async (response) => {
      message.success(response.message ?? 'Đã cập nhật ngày đi làm thực tế.');
      setCorrectionOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['mf04-placement-correction'] }),
        queryClient.invalidateQueries({ queryKey: ['hr-pipeline'] }),
        queryClient.invalidateQueries({ queryKey: ['placement-reconciliations'] }),
        queryClient.invalidateQueries({ queryKey: ['hr-nav-counts'] }),
        queryClient.invalidateQueries({ queryKey: ['mf05-warranties'] }),
        queryClient.invalidateQueries({ queryKey: ['mf05-fees'] }),
        queryClient.invalidateQueries({ queryKey: ['mf05-client-fees'] }),
        queryClient.invalidateQueries({ queryKey: ['placements'] }),
      ]);
    },
  });

  const openCorrection = () => {
    if (!detail.data) return;
    form.setFieldsValue({ actualStartDate: dayjs(detail.data.actualStartDate), reason: '' });
    setCorrectionOpen(true);
  };

  const columns: ColumnsType<PlacementItem> = [
    { title: 'Ứng viên', key: 'candidate', render: (_, row) => <PersonCell name={row.candidate.fullName} secondary={row.candidate.email} /> },
    { title: 'Tin tuyển dụng', key: 'job', render: (_, row) => <JobCell placement={row} /> },
    { title: 'Vị trí', dataIndex: 'position', width: 150, render: (value) => value ?? '—' },
    { title: 'Ngày đi làm', dataIndex: 'actualStartDate', width: 140, render: (value) => <span className="tabular-nums">{date(value)}</span> },
    {
      title: 'Trạng thái',
      key: 'status',
      width: 150,
      render: (_, row) => {
        const status = pick(PLACEMENT_STATUS, row.status);
        return <StatusDot tone={status.tone}>{status.label}</StatusDot>;
      },
    },
    {
      title: '',
      key: 'actions',
      width: 110,
      render: (_, row) => (
        <Button size="small" icon={<EyeOutlined />} onClick={() => setSelectedId(row.placementId)}>
          Xem
        </Button>
      ),
    },
  ];

  const submitCorrection = async () => {
    const values = await form.validateFields();
    if (!detail.data) return;
    correction.mutate({
      placementId: detail.data.placementId,
      actualStartDate: values.actualStartDate.format(DATE_FORMAT),
      reason: values.reason.trim(),
    });
  };

  const hasFilters = trimmedKeyword.length > 0 || statusFilter !== 'ALL';
  const visiblePlacements = placements.data?.items ?? [];

  return (
    <div>
      <PageHero
        eyebrow="Internal HR"
        title="Sửa ngày đi làm thực tế"
        description="Dùng khi doanh nghiệp nhập nhầm ngày bắt đầu làm việc. Hệ thống tự kiểm tra thời hạn sửa, ngày hợp lệ và tình trạng thu phí trước khi cập nhật."
      />
      <Alert
        className="mb-5"
        type="info"
        showIcon
        message="Chỉ điều chỉnh ngày đi làm"
        description="Màn hình này không thực hiện đối soát hoa hồng, chi trả, bảo hành hay phí dịch vụ. Hệ thống sẽ không cho phép chỉnh sửa nếu hồ sơ nhận việc đã hoàn tất thu phí."
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <FilterPills
          label="Lọc trạng thái nhận việc"
          value={statusFilter}
          onChange={(value) => setStatusFilter(value as 'ALL' | 'STARTED' | 'LEFT_DURING_WARRANTY')}
          options={[
            { value: 'ALL', label: 'Tất cả' },
            { value: 'STARTED', label: 'Đã đi làm' },
            { value: 'LEFT_DURING_WARRANTY', label: 'Nghỉ trong bảo hành' },
          ]}
        />
        <Input
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="Tìm theo tên ứng viên hoặc vị trí tuyển dụng..."
          aria-label="Tìm kiếm danh sách nhận việc"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          className="w-full sm:w-[340px]"
        />
      </div>
      <Surface>
        {placements.isError ? (
          <div className="p-5">
            <Alert type="error" showIcon message="Không tải được danh sách nhận việc" description={getApiErrorMessage(placements.error)} />
          </div>
        ) : (
          <Table<PlacementItem>
            className="admin-soft-table"
            rowKey="placementId"
            columns={columns}
            dataSource={visiblePlacements}
            loading={placements.isFetching}
            rowClassName={(r) =>
              highlightedPlacementId && r.placementId.toLowerCase() === highlightedPlacementId.toLowerCase()
                ? 'admin-row-highlight font-semibold'
                : ''
            }
            onRow={(r) => ({ 'data-placement-id': r.placementId } as React.HTMLAttributes<HTMLElement>)}
            scroll={{ x: 'max-content' }}
            pagination={{
              current: page,
              pageSize: PAGE_SIZE,
              total: placements.data?.total ?? 0,
              showSizeChanger: false,
              onChange: setPage,
            }}
            locale={{
              emptyText: hasFilters ? (
                <div className="py-10 text-slate-600">
                  <div>Không tìm thấy hồ sơ nhận việc phù hợp với bộ lọc hiện tại.</div>
                  <Button
                    className="mt-3"
                    onClick={() => {
                      setSearchText('');
                      setStatusFilter('ALL');
                    }}
                  >
                    Xóa bộ lọc
                  </Button>
                </div>
              ) : (
                <div className="py-10 text-slate-600">Chưa có ứng viên nào đã được xác nhận đi làm.</div>
              ),
            }}
          />
        )}
      </Surface>

      <Drawer
        title="Chi tiết nhận việc"
        width={560}
        open={selectedId !== null}
        onClose={() => {
          setSelectedId(null);
          setCorrectionOpen(false);
        }}
        extra={
          detail.data ? (
            <Button
              type="primary"
              icon={<EditOutlined />}
              onClick={openCorrection}
              disabled={correctionDisabled}
              title={disabledReason}
            >
              Sửa ngày đi làm
            </Button>
          ) : null
        }
      >
        {detail.isLoading ? (
          <Skeleton active paragraph={{ rows: 10 }} />
        ) : detail.isError ? (
          <Alert type="error" showIcon message="Không tải được chi tiết nhận việc" description={getApiErrorMessage(detail.error)} />
        ) : detail.data ? (
          <>
            {serviceFeePaid && (
              <Alert
                className="mb-4"
                type="warning"
                showIcon
                message="Không thể sửa ngày đi làm (đã thu phí)"
                description="Phí dịch vụ của đợt nhận việc này đã được thanh toán, hệ thống đã khóa chỉnh sửa ngày đi làm."
              />
            )}
            {!serviceFeePaid && correctionWindowExpired && (
              <Alert
                className="mb-4"
                type="warning"
                showIcon
                message="Đã hết thời hạn chỉnh sửa"
                description={`Ngày đi làm chỉ được sửa trong thời hạn cho phép kể từ lúc doanh nghiệp xác nhận${correctionDeadline ? ` (hạn ${correctionDeadline.format('DD/MM/YYYY')})` : ''}.`}
              />
            )}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <StatusDot tone={pick(PLACEMENT_STATUS, detail.data.status).tone}>{pick(PLACEMENT_STATUS, detail.data.status).label}</StatusDot>
                {detail.data.isReplacement && <Tag color="gold">Ứng viên thay thế</Tag>}
              </div>
              <Button
                size="small"
                icon={<ArrowRightOutlined />}
                onClick={() => navigate(`/hr/placement-reconciliations?highlight=${detail.data!.placementId}`)}
              >
                Mở đối soát nhận việc
              </Button>
            </div>
            <DetailRows detail={detail.data} correctionWindowText={correctionWindowText} />
            {detail.data.confirmationNote && (
              <div className="mt-5 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                <div className="mb-1 font-medium text-slate-900">Ghi chú khi xác nhận</div>
                {detail.data.confirmationNote}
              </div>
            )}
          </>
        ) : null}
      </Drawer>

      <Drawer
        title="Sửa ngày đi làm thực tế"
        width={480}
        open={correctionOpen}
        onClose={() => setCorrectionOpen(false)}
        extra={
          <Button type="primary" loading={correction.isPending} icon={<CalendarOutlined />} onClick={submitCorrection}>
            Lưu ngày mới
          </Button>
        }
      >
        <Alert
          className="mb-5"
          type="warning"
          showIcon
          message="Lưu ý khi điều chỉnh ngày đi làm"
          description="Chỉ dùng khi doanh nghiệp nhập nhầm ngày bắt đầu làm việc. Ngày đi làm mới không được ở tương lai, phải sau thời điểm nhận offer, chỉ sửa được trong thời hạn cho phép kể từ khi xác nhận và khi hồ sơ chưa chốt thu phí."
        />
        {correction.isError && <Alert className="mb-5" type="error" showIcon message={getApiErrorMessage(correction.error)} />}
        <Form form={form} layout="vertical" requiredMark="optional">
          <Form.Item name="actualStartDate" label="Ngày đi làm thực tế" rules={[{ required: true, message: 'Chọn ngày đi làm thực tế.' }]}>
            <DatePicker
              className="w-full"
              format="DD/MM/YYYY"
              disabledDate={(current) => current.isAfter(dayjs(), 'day')}
            />
          </Form.Item>
          <Form.Item
            name="reason"
            label="Lý do chỉnh sửa"
            rules={[
              { required: true, whitespace: true, message: 'Nhập lý do chỉnh sửa.' },
              { max: 1000, message: 'Tối đa 1000 ký tự.' },
            ]}
          >
            <Input.TextArea rows={5} maxLength={1000} showCount placeholder="Ví dụ: Doanh nghiệp nhập nhầm ngày ứng viên bắt đầu làm việc." />
          </Form.Item>
        </Form>
      </Drawer>
    </div>
  );
};

export default HrPlacementStartDateCorrectionPage;
