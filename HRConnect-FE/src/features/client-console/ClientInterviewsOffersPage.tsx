/**
 * @file ClientInterviewsOffersPage.tsx
 * @description Client Company Interviews, Offers and Placements Management Hub.
 * Adheres to Anthropic Frontend Design and Vercel Web Interface Guidelines:
 *  - Executive Studio Header with hiring pace indicators
 *  - 3 High-craft Segmented Process Stage Cards (Interviews -> Offers -> Placements)
 *  - Smart Search & Filter Toolbar (Keyword, Job Filter, Status Filter)
 *  - Ergonomic Data Tables with visual date badges, compensation pills, and primary CTAs
 *  - Seamless integration with ClientInterviewDetailDrawer and ApplicationWorkbench
 */
import React, { useEffect, useMemo, useState } from 'react';
import { a11yItemRender } from '@/components/common/paginationA11y';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Input, Select, Skeleton, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CalendarOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  DollarOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  HistoryOutlined,
  ReloadOutlined,
  RocketOutlined,
  SearchOutlined,
  SolutionOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import relativeTimePlugin from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/vi';
import { pipelineApi } from '@/services/api/hrApi';
import { getApiErrorMessage } from '@/services/apiClient';
import type { InterviewItem, OfferItem, PlacementItem } from '@/types/api/hr';
import { PersonCell, StatusDot, Surface } from '@/features/admin-console/ui';
import { useMyJobs } from '@/features/jobs-mf01/useJobQueries';
import { INTERVIEW_RESULT, INTERVIEW_STATUS, OFFER_STATUS, PLACEMENT_STATUS, pick } from '@/features/hr-console/hrLabels';
import { labelOf, SERVICE_FEE_STATUS, WARRANTY_STATUS } from '@/features/finance-mf05/financeLabels';
import { SERVICE_TYPE_LABEL } from '@/features/jobs-mf01/jobDisplay';
import type { ServiceTypeCode } from '@/types/api/jobs';
import type { ServiceFeeStatus, WarrantyStatus } from '@/types/api/finance';
import { ApplicationWorkbench } from '@/features/recruitment/ApplicationWorkbench';
import { isInterviewInProgress, isInterviewOverdue, useNow } from '@/features/recruitment/interviewTiming';
import { ClientInterviewDetailDrawer } from '@/features/client-console/ClientInterviewDetailDrawer';
import { ReportResignationModal } from './components/ReportResignationModal';

dayjs.extend(relativeTimePlugin);
dayjs.locale('vi');

const FONT = "font-['Be_Vietnam_Pro',system-ui,sans-serif]";
const PAGE_SIZE = 10;

type TabKey = 'interviews' | 'offers' | 'placements';
const TABS: TabKey[] = ['interviews', 'offers', 'placements'];
type InterviewDateRange = 'all' | 'today' | 'next7days';
type InterviewSortOption = 'DEFAULT' | 'ASC' | 'DESC';

const money = (v: number | null, currency = 'VND') =>
  v == null ? '—' : `${new Intl.NumberFormat('vi-VN').format(v)} ${currency === 'VND' ? '₫' : currency}`;

const INTERVIEW_TYPE_LABEL: Record<string, string> = {
  ONLINE: 'Trực tuyến',
  OFFLINE: 'Trực tiếp',
  PHONE: 'Điện thoại',
};

const SALARY_BASIS_LABEL: Record<string, string> = {
  GROSS: 'Trước thuế (Gross)',
  NET: 'Thực nhận (Net)',
};

const safeWebLink = (url?: string | null): string | undefined => {
  if (!url?.trim()) return undefined;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
};

const offerActionMeta = (status: string): { label: string; primary: boolean } => {
  switch (status.toUpperCase()) {
    case 'DRAFT':
      return { label: 'Xem & gửi Offer', primary: true };
    case 'SENT':
      return { label: 'Xem Offer', primary: false };
    default:
      return { label: 'Xem chi tiết', primary: false };
  }
};

const offerExpiryMeta = (
  r: Pick<OfferItem, 'status' | 'expiryDate' | 'canRespond'>
): { label: string; tone: 'danger' | 'warning' } | null => {
  if (r.status.toUpperCase() !== 'SENT' || !r.expiryDate) return null;
  const diffDays = dayjs(r.expiryDate).startOf('day').diff(dayjs().startOf('day'), 'day');
  if (r.canRespond === false || (r.canRespond === undefined && diffDays < 0)) {
    return { label: 'Đã quá hạn phản hồi', tone: 'danger' };
  }
  if (diffDays <= 0) return { label: 'Hết hạn hôm nay', tone: 'warning' };
  if (diffDays <= 2) return { label: `Còn ${diffDays} ngày`, tone: 'warning' };
  return null;
};

export const ClientInterviewsOffersPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const now = useNow(10_000);

  const defaultStatusForTab = (t: TabKey) => (t === 'interviews' ? 'SCHEDULED' : 'all');

  const [tab, setTab] = useState<TabKey>(() => {
    const initial = searchParams.get('tab');
    return initial && (TABS as string[]).includes(initial) ? (initial as TabKey) : 'interviews';
  });

  const page = Number(searchParams.get('page')) || 1;
  const [openId, setOpenId] = useState<string | null>(() => searchParams.get('open'));
  const [openInterviewId, setOpenInterviewId] = useState<string | null>(() => searchParams.get('interview'));

  const [statusFilter, setStatusFilter] = useState<string>(() => {
    return searchParams.get('status') || defaultStatusForTab(tab);
  });

  // Đồng bộ từ URL vào State nếu người dùng điều hướng back/forward hoặc đổi link
  useEffect(() => {
    const urlTab = searchParams.get('tab');
    if (urlTab && (TABS as string[]).includes(urlTab)) {
      setTab((prev) => (prev !== urlTab ? (urlTab as TabKey) : prev));
    }
    const urlStatus = searchParams.get('status');
    if (urlStatus) {
      setStatusFilter((prev) => (prev !== urlStatus ? urlStatus : prev));
    }
  }, [searchParams]);

  const handleSetOpenInterviewId = (id: string | null) => {
    setOpenInterviewId(id);
  };

  const setOpen = (id?: string) => {
    setOpenId(id || null);
  };

  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [debouncedKeyword, setDebouncedKeyword] = useState<string>('');
  const [resigningPlacement, setResigningPlacement] = useState<PlacementItem | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string>('all');
  const [interviewDateRange, setInterviewDateRange] = useState<InterviewDateRange>('all');
  const [interviewSort, setInterviewSort] = useState<InterviewSortOption>('DEFAULT');

  const { data: myJobs = [], isLoading: loadingJobs } = useMyJobs();

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedKeyword(searchKeyword.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [searchKeyword]);

  // Queries for counts
  const interviewScheduledCountQ = useQuery({
    queryKey: ['client-pipeline', 'count', 'interviews', 'SCHEDULED'],
    queryFn: async () => (await pipelineApi.interviews({ status: 'SCHEDULED', page: 1, pageSize: 1 })).total,
  });
  const interviewAllCountQ = useQuery({
    queryKey: ['client-pipeline', 'count', 'interviews', 'all'],
    queryFn: async () => (await pipelineApi.interviews({ page: 1, pageSize: 1 })).total,
  });
  const offerCountQ = useQuery({
    queryKey: ['client-pipeline', 'count', 'offers'],
    queryFn: async () => (await pipelineApi.offers({ page: 1, pageSize: 1 })).total,
  });
  const placementCountQ = useQuery({
    queryKey: ['client-pipeline', 'count', 'placements'],
    queryFn: async () => (await pipelineApi.placements({ page: 1, pageSize: 1 })).total,
  });

  // Query for current tab data
  const listQ = useQuery({
    queryKey: [
      'client-pipeline',
      tab,
      page,
      statusFilter === 'all' ? undefined : statusFilter,
      selectedJobId,
      debouncedKeyword,
      tab === 'interviews' ? interviewDateRange : undefined,
      tab === 'interviews' ? interviewSort : undefined,
    ],
    queryFn: async () => {
      const st = statusFilter === 'all' ? undefined : statusFilter;
      const jobId = selectedJobId === 'all' ? undefined : selectedJobId;
      if (tab === 'interviews') {
        const fromDate =
          interviewDateRange === 'today' || interviewDateRange === 'next7days'
            ? dayjs().startOf('day').toISOString()
            : undefined;
        const toDate =
          interviewDateRange === 'today'
            ? dayjs().endOf('day').toISOString()
            : interviewDateRange === 'next7days'
            ? dayjs().add(7, 'day').endOf('day').toISOString()
            : undefined;
        const sortDirection = interviewSort === 'DEFAULT' ? undefined : interviewSort;
        return await pipelineApi.interviews({
          page,
          pageSize: PAGE_SIZE,
          status: st,
          jobId,
          keyword: debouncedKeyword || undefined,
          fromDate,
          toDate,
          sortDirection,
        });
      }
      if (tab === 'offers') {
        return await pipelineApi.offers({ page, pageSize: PAGE_SIZE, status: st, jobId, keyword: debouncedKeyword || undefined });
      }
      return await pipelineApi.placements({ page, pageSize: PAGE_SIZE, status: st, jobId, keyword: debouncedKeyword || undefined });
    },
  });

  const switchTab = (nextTab: TabKey) => {
    setTab(nextTab);
    const defStatus = defaultStatusForTab(nextTab);
    setStatusFilter(defStatus);
    setOpenId(null);
    setOpenInterviewId(null);
    const next = new URLSearchParams(searchParams);
    next.set('tab', nextTab);
    next.set('status', defStatus);
    next.delete('page');
    next.delete('open');
    next.delete('interview');
    setSearchParams(next, { replace: true });
  };

  const handleStatusChange = (nextStatus: string) => {
    setStatusFilter(nextStatus);
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    next.set('status', nextStatus);
    next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const setPage = (p: number) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    next.set('page', String(p));
    setSearchParams(next);
  };

  const handleJobChange = (jobId: string) => {
    setSelectedJobId(jobId);
    const next = new URLSearchParams(searchParams);
    next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const handleDateRangeChange = (nextRange: InterviewDateRange) => {
    setInterviewDateRange(nextRange);
    const next = new URLSearchParams(searchParams);
    next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const handleSortChange = (nextSort: InterviewSortOption) => {
    setInterviewSort(nextSort);
    const next = new URLSearchParams(searchParams);
    next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const handleKeywordChange = (value: string) => {
    setSearchKeyword(value);
    if (page !== 1) {
      const next = new URLSearchParams(searchParams);
      next.delete('page');
      setSearchParams(next, { replace: true });
    }
  };

  const listItems = (listQ.data?.items ?? []) as Array<InterviewItem | OfferItem | PlacementItem>;

  // ── Columns Definitions ──────────────────────────────────────────
  const interviewColumns: ColumnsType<InterviewItem> = useMemo(
    () => [
      {
        title: 'Ứng viên',
        key: 'c',
        width: 260,
        render: (_, r) => (
          <div className="flex items-center gap-3 py-1">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sm font-bold text-[#0284C7] border border-sky-100">
              {r.candidateName ? r.candidateName.charAt(0).toUpperCase() : <UserOutlined />}
            </div>
            <div className="min-w-0">
              <div className="truncate font-bold text-slate-900 text-[13.5px] leading-tight">
                {r.candidateName}
              </div>
              <div className="truncate text-xs text-slate-500 mt-0.5">{r.candidateEmail || '—'}</div>
            </div>
          </div>
        ),
      },
      {
        title: 'Vị trí tuyển dụng',
        key: 'j',
        width: 260,
        render: (_, r) => {
          const typeLabel = r.interviewType ? INTERVIEW_TYPE_LABEL[r.interviewType] ?? r.interviewType : null;
          const meetingUrl = r.interviewType === 'ONLINE' ? safeWebLink(r.meetingLink) : undefined;
          const summaryParts = [typeLabel, r.durationMinutes ? `${r.durationMinutes} phút` : null].filter(Boolean);
          return (
            <div className="py-1 space-y-1">
              <span className="line-clamp-2 font-semibold text-slate-800 text-[13px] leading-snug">
                {r.jobTitle}
              </span>
              {(summaryParts.length > 0 || (r.interviewType === 'OFFLINE' && r.location) || meetingUrl) && (
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-600">
                  {summaryParts.length > 0 && <span>{summaryParts.join(' · ')}</span>}
                  {r.interviewType === 'OFFLINE' && r.location && (
                    <span className="truncate max-w-[160px]" title={r.location}>
                      · <EnvironmentOutlined aria-hidden /> {r.location}
                    </span>
                  )}
                  {meetingUrl && (
                    <a
                      href={meetingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="font-semibold text-[#0284C7] hover:underline"
                    >
                      · Link họp
                    </a>
                  )}
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: 'Vòng phỏng vấn',
        dataIndex: 'interviewRound',
        width: 120,
        align: 'center',
        render: (v) => (
          <span className="inline-flex items-center rounded-lg bg-sky-50 px-2.5 py-1 text-xs font-bold text-[#0284C7] border border-sky-100">
            Vòng {v}
          </span>
        ),
      },
      {
        title: 'Thời gian hẹn',
        dataIndex: 'scheduledAt',
        width: 170,
        align: 'center',
        render: (v) => {
          if (!v) return <span className="text-slate-400 text-xs">—</span>;
          const dt = dayjs(v);
          const isToday = dt.isSame(dayjs(), 'day');
          return (
            <div className="inline-flex items-center gap-2.5 py-0.5">
              <div className="flex flex-col items-center rounded-lg border border-slate-200 bg-white px-2 py-1 shadow-2xs">
                <span className="text-[10px] font-bold text-[#0284C7] uppercase">{dt.format('MMM')}</span>
                <span className="text-sm font-black leading-none text-slate-900">{dt.format('DD')}</span>
              </div>
              <div className="text-left">
                <div className="flex items-center gap-1 text-xs font-bold text-slate-900">
                  <ClockCircleOutlined className="text-[#0284C7]" />
                  <span>{dt.format('HH:mm')}</span>
                </div>
                {isToday && (
                  <span className="inline-block rounded bg-amber-50 px-1.5 py-0.2 text-[10px] font-bold text-amber-700 border border-amber-200">
                    Hôm nay
                  </span>
                )}
              </div>
            </div>
          );
        },
      },
      {
        title: 'Trạng thái & Kết quả',
        key: 's',
        width: 220,
        render: (_, r) => {
          const st = pick(INTERVIEW_STATUS, r.status);
          const res = r.result ? INTERVIEW_RESULT[r.result] ?? r.result : null;
          const isScheduled = r.status === 'SCHEDULED';
          const inProgress = isInterviewInProgress(r, now);
          const isOverdue = isInterviewOverdue(r, now);
          const confirmed = r.candidateAttendanceStatus === 'CONFIRMED';
          return (
            <div className="py-1 space-y-1">
              <StatusDot tone={st.tone}>{st.label}</StatusDot>
              {inProgress && (
                <div className="pl-3.5 text-[11px] font-semibold text-sky-700">
                  Đang trong giờ hẹn · Có thể ghi kết quả
                </div>
              )}
              {isOverdue && (
                <div className="pl-3.5 text-[11px] font-semibold text-amber-800">
                  Quá giờ · Chờ ghi kết quả
                </div>
              )}
              {isScheduled && (
                <div className="pl-3.5">
                  <Tag color={confirmed ? 'success' : 'warning'} className="!m-0 text-[11px] font-medium">
                    {confirmed ? 'Đã xác nhận tham gia' : 'Chưa xác nhận'}
                  </Tag>
                </div>
              )}
              {(r.status === 'CANCELLED' || r.status === 'SCHEDULED') && r.lastStatusReason?.trim() && (
                <Tooltip title={r.lastStatusReason.trim()}>
                  <div className="pl-3.5 text-[11px] font-medium text-slate-600 line-clamp-2">
                    Lý do: {r.lastStatusReason.trim()}
                  </div>
                </Tooltip>
              )}
              {res && (
                <div className="text-xs pl-3.5 flex items-center gap-1.5">
                  <span className="text-slate-500 font-medium">Kết quả:</span>
                  <span
                    className={`inline-flex items-center px-1.5 py-0.2 rounded text-[11px] font-bold border ${
                      r.result === 'PASS'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : r.result === 'FAIL'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}
                  >
                    {res}
                  </span>
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: 'Thao tác',
        key: 'actions',
        width: 140,
        align: 'right',
        render: (_, r) => (
          <Button
            type="primary"
            size="small"
            className="!h-8 !rounded-lg !border-0 !bg-[#0369A1] hover:!bg-[#075985] text-white font-bold text-xs shadow-2xs transition-all active:scale-[0.98]"
            onClick={(e) => {
              e.stopPropagation();
              handleSetOpenInterviewId(r.interviewId);
            }}
          >
            Chi tiết & Đánh giá
          </Button>
        ),
      },
    ],
    [now]
  );

  const offerColumns: ColumnsType<OfferItem> = useMemo(
    () => [
      {
        title: 'Ứng viên',
        key: 'c',
        width: 260,
        render: (_, r) => (
          <div className="flex items-center gap-3 py-1">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-purple-50 text-sm font-bold text-purple-700 border border-purple-100">
              {r.candidateName ? r.candidateName.charAt(0).toUpperCase() : <UserOutlined />}
            </div>
            <div className="min-w-0">
              <div className="truncate font-bold text-slate-900 text-[13.5px] leading-tight">
                {r.candidateName}
              </div>
              <div className="truncate text-xs text-slate-500 mt-0.5">{r.candidateEmail || '—'}</div>
            </div>
          </div>
        ),
      },
      {
        title: 'Vị trí tuyển dụng',
        key: 'j',
        width: 240,
        render: (_, r) => (
          <div className="py-1 space-y-1">
            <span className="line-clamp-2 font-semibold text-slate-800 text-[13px] leading-snug">
              {r.jobTitle}
            </span>
            {r.offerVersion != null && r.offerVersion > 1 && (
              <div className="text-[11px] font-medium text-sky-700">Đã điều chỉnh điều khoản</div>
            )}
          </div>
        ),
      },
      {
        title: 'Lương đề nghị',
        key: 'sal',
        width: 230,
        render: (_, r) => {
          const basisLabel = r.salaryBasis ? SALARY_BASIS_LABEL[r.salaryBasis] ?? r.salaryBasis : null;
          return (
            <div className="py-1 space-y-0.5">
              <div className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800 border border-emerald-100">
                <DollarOutlined />
                <span>{money(r.salary, r.currencyCode)}</span>
              </div>
              {basisLabel && (
                <div className="text-[11px] text-slate-600 font-medium pl-1">
                  {basisLabel} ({r.salaryPeriod === 'ANNUAL' ? 'Năm' : 'Tháng'})
                </div>
              )}
              {r.startDate && (
                <div className="text-[11px] text-slate-600 pl-1">
                  Nhận việc {dayjs(r.startDate).format('DD/MM/YYYY')}
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: 'Hạn phản hồi',
        dataIndex: 'expiryDate',
        width: 155,
        align: 'center',
        render: (v, r) => {
          const expiryMeta = offerExpiryMeta(r);
          return (
            <div className="py-1 space-y-0.5">
              <span className="block text-xs font-semibold tabular-nums text-slate-700">
                {v ? dayjs(v).format('DD/MM/YYYY') : '—'}
              </span>
              {expiryMeta && (
                <span
                  className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                    expiryMeta.tone === 'danger'
                      ? 'bg-rose-50 text-rose-700 border border-rose-200/80'
                      : 'bg-amber-50 text-amber-800 border border-amber-200/80'
                  }`}
                >
                  {expiryMeta.label}
                </span>
              )}
            </div>
          );
        },
      },
      {
        title: 'Trạng thái Offer',
        key: 's',
        width: 220,
        render: (_, r) => {
          const st = pick(OFFER_STATUS, r.status);
          const timestampLine = r.respondedAt
            ? `Phản hồi ${dayjs(r.respondedAt).format('DD/MM/YYYY')}`
            : r.sentAt && r.status === 'SENT'
              ? `Gửi ${dayjs(r.sentAt).format('DD/MM/YYYY')}`
              : null;
          return (
            <div className="py-1 space-y-1">
              <StatusDot tone={st.tone}>{st.label}</StatusDot>
              {timestampLine && (
                <div className="pl-3.5 text-[11px] text-slate-500">{timestampLine}</div>
              )}
              {r.status === 'DECLINED' && r.declineReason && (
                <Tooltip title={r.declineReason}>
                  <div className="ml-3.5 line-clamp-2 rounded border border-rose-200/80 bg-rose-50/80 px-2 py-0.5 text-[11px] text-rose-700">
                    {r.declineReason}
                  </div>
                </Tooltip>
              )}
            </div>
          );
        },
      },
      {
        title: 'Thao tác',
        key: 'actions',
        width: 150,
        align: 'right',
        render: (_, r) => {
          const action = offerActionMeta(r.status);
          return (
            <Button
              type={action.primary ? 'primary' : 'default'}
              size="small"
              className={
                action.primary
                  ? '!h-8 !rounded-lg !border-0 !bg-[#0369A1] hover:!bg-[#075985] text-white font-bold text-xs shadow-2xs transition-all active:scale-[0.98]'
                  : '!h-8 !rounded-lg !border-slate-300 text-slate-700 hover:!border-[#0284C7] hover:!text-[#0284C7] font-semibold text-xs transition-all active:scale-[0.98]'
              }
              onClick={(e) => {
                e.stopPropagation();
                setOpen(r.applicationId);
              }}
            >
              {action.label}
            </Button>
          );
        },
      },
    ],
    []
  );

  const placementColumns: ColumnsType<PlacementItem> = useMemo(
    () => [
      {
        title: 'Ứng viên',
        key: 'c',
        width: 260,
        render: (_, r) => (
          <div className="flex items-center gap-3 py-1">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-sm font-bold text-emerald-700 border border-emerald-100">
              {r.candidate?.fullName ? r.candidate.fullName.charAt(0).toUpperCase() : <UserOutlined />}
            </div>
            <div className="min-w-0">
              <div className="truncate font-bold text-slate-900 text-[13.5px] leading-tight">
                {r.candidate?.fullName}
              </div>
              <div className="truncate text-xs text-slate-500 mt-0.5">{r.candidate?.email || '—'}</div>
            </div>
          </div>
        ),
      },
      {
        title: 'Vị trí tuyển dụng',
        key: 'j',
        width: 250,
        render: (_, r) => {
          const svc = r.serviceTypeCode ? SERVICE_TYPE_LABEL[r.serviceTypeCode as ServiceTypeCode] : null;
          return (
            <div className="py-1 space-y-1">
              <span className="line-clamp-2 font-semibold text-slate-800 text-[13px] leading-snug">
                {r.job?.title}
              </span>
              {(svc || r.isReplacement) && (
                <div className="flex flex-wrap items-center gap-1">
                  {svc && (
                    <Tag color={r.serviceTypeCode === 'HEADHUNT_COD' ? 'blue' : 'cyan'} className="!m-0 text-[10.5px] font-medium border-0 px-1.5 py-0.2 rounded">
                      {svc.label}
                    </Tag>
                  )}
                  {r.isReplacement && (
                    <Tag color="gold" className="!m-0 text-[10.5px] font-semibold px-1.5 py-0.2 rounded">
                      Thay thế
                    </Tag>
                  )}
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: 'Chức danh tiếp nhận',
        dataIndex: 'position',
        width: 170,
        render: (v) => <span className="text-xs font-semibold text-slate-800">{v || '—'}</span>,
      },
      {
        title: 'Ngày đi làm thực tế',
        dataIndex: 'actualStartDate',
        width: 160,
        align: 'center',
        render: (v) => (
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1 text-xs font-bold tabular-nums text-slate-800 border border-slate-200">
            <CalendarOutlined className="text-emerald-600" />
            {v && dayjs(v).isValid() ? dayjs(v).format('DD/MM/YYYY') : '—'}
          </span>
        ),
      },
      {
        title: 'Trạng thái',
        key: 's',
        width: 250,
        render: (_, r) => {
          const st = pick(PLACEMENT_STATUS, r.status);
          const warrantyMeta = r.warrantyStatus
            ? labelOf(WARRANTY_STATUS, r.warrantyStatus as WarrantyStatus)
            : null;
          const warrantyEndDt = r.warrantyEndDate && dayjs(r.warrantyEndDate).isValid()
            ? dayjs(r.warrantyEndDate)
            : null;
          const warrantyDaysLeft = warrantyEndDt
            ? warrantyEndDt.startOf('day').diff(dayjs().startOf('day'), 'day')
            : null;
          const feeMeta = r.serviceFeeStatus
            ? labelOf(SERVICE_FEE_STATUS, r.serviceFeeStatus as ServiceFeeStatus)
            : null;
          const formattedEndDate = r.endDate && dayjs(r.endDate).isValid()
            ? `Nghỉ ${dayjs(r.endDate).format('DD/MM/YYYY')}`
            : null;
          const resignationMeta =
            formattedEndDate || r.resignationReason ? (
              <div className="text-[11px] text-slate-600 line-clamp-2" title={r.resignationReason ?? undefined}>
                {[formattedEndDate, r.resignationReason]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            ) : null;
          const warrantyAndFeeInfo = (
            <>
              {(warrantyMeta || warrantyEndDt) && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                  {warrantyMeta && <StatusDot tone={warrantyMeta.tone}>{warrantyMeta.label}</StatusDot>}
                  {warrantyEndDt && (
                    <span className="tabular-nums text-slate-500">
                      Hết BH {warrantyEndDt.format('DD/MM/YYYY')}
                      {r.warrantyStatus === 'ACTIVE' && warrantyDaysLeft != null && warrantyDaysLeft >= 0
                        ? ` (${warrantyDaysLeft === 0 ? 'hôm nay' : `còn ${warrantyDaysLeft} ngày`})`
                        : ''}
                    </span>
                  )}
                </div>
              )}
              {feeMeta && (
                <div className="text-[11px] text-slate-600">
                  Phí dịch vụ: <span className="font-semibold text-slate-800">{feeMeta.label}</span>
                </div>
              )}
            </>
          );
          if (r.status === 'RESIGNED') {
            return (
              <div className="py-1 space-y-1">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 border border-slate-200/80">
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
                  Đã nghỉ việc
                </span>
                {resignationMeta}
                {warrantyAndFeeInfo}
              </div>
            );
          }
          return (
            <div className="py-1 space-y-1">
              <StatusDot tone={st.tone}>{st.label}</StatusDot>
              {resignationMeta}
              {warrantyAndFeeInfo}
            </div>
          );
        },
      },
      {
        title: 'Thao tác',
        key: 'actions',
        width: 310,
        align: 'right',
        render: (_, r) => (
          <div className="flex flex-wrap items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
            {r.status === 'STARTED' &&
              (!r.warrantyStatus || r.warrantyStatus === 'ACTIVE') &&
              (!r.serviceTypeCode || r.serviceTypeCode === 'HEADHUNT_COD') && (
              <Button
                size="small"
                className="!h-8 !rounded-lg !border-slate-300 text-slate-700 hover:!border-rose-300 hover:!text-rose-600 hover:!bg-rose-50 font-semibold text-xs transition-all active:scale-[0.98]"
                onClick={() => setResigningPlacement(r)}
              >
                Báo nghỉ việc
              </Button>
            )}
            <Link
              to={`/client/placements/${r.placementId}`}
              onClick={(e) => e.stopPropagation()}
              className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:border-[#0284C7] hover:text-[#0284C7] transition-colors"
            >
              Chi tiết bảo hành
            </Link>
            <Button
              type="primary"
              size="small"
              className="!h-8 !rounded-lg !border-0 !bg-[#0369A1] hover:!bg-[#075985] text-white font-bold text-xs shadow-2xs transition-all active:scale-[0.98]"
              onClick={() => setOpen(r.applicationId)}
            >
              Hồ sơ Onboard
            </Button>
          </div>
        ),
      },
    ],
    []
  );

  return (
    <div className={`${FONT} space-y-6 max-w-full animate-[admin-page-in_220ms_cubic-bezier(0.2,0.8,0.2,1)_both]`}>
      {/* ── 1. Compact header: the top bar already shows the page title ── */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between pb-1">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="sr-only">
              Điều hành phỏng vấn & đề nghị việc làm
            </h1>
            <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-bold text-[#0284C7] border border-sky-100">
              Quy trình tuyển dụng
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            icon={<ReloadOutlined />}
            aria-label="Tải lại danh sách"
            loading={listQ.isFetching}
            className="!h-10 !rounded-xl border-slate-200 hover:!border-slate-300 font-semibold text-slate-700"
            onClick={() => {
              listQ.refetch();
              interviewScheduledCountQ.refetch();
              interviewAllCountQ.refetch();
              offerCountQ.refetch();
              placementCountQ.refetch();
            }}
          >
            Làm mới
          </Button>
          <Button
            type="primary"
            icon={<TeamOutlined />}
            className="!h-10 !rounded-xl !border-0 !bg-[#0369A1] hover:!bg-[#075985] font-bold text-white shadow-sm shadow-sky-500/20 transition-all active:scale-[0.98] !px-4"
            onClick={() => navigate('/client/candidates')}
          >
            Xem hồ sơ ứng viên
          </Button>
        </div>
      </div>

      {/* ── 2. Three Segmented Stage Cards ── */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {/* Stage Card 1: Interviews */}
        <button
          type="button"
          onClick={() => switchTab('interviews')}
          className={`group flex cursor-pointer flex-col justify-between rounded-xl border px-4 py-3 text-left transition-all duration-200 hover:-translate-y-0.5 ${
            tab === 'interviews'
              ? 'border-[#0284C7] bg-white shadow-md ring-2 ring-[#0284C7]/15'
              : 'border-slate-200/90 bg-white hover:border-slate-300 hover:shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-base ${
                tab === 'interviews' ? 'bg-[#0369A1] text-white shadow-xs' : 'bg-sky-50 text-sky-700'
              }`}
            >
              <CalendarOutlined />
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                tab === 'interviews' ? 'bg-sky-50 text-[#0284C7]' : 'bg-slate-100 text-slate-600'
              }`}
            >
              Giai đoạn 1
            </span>
          </div>
          <div className="my-1.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Lịch đã lên hẹn</div>
            <div className="text-2xl font-extrabold tracking-tight text-slate-900 tabular-nums">
              {interviewScheduledCountQ.isLoading ? (
                <Skeleton.Input active size="small" />
              ) : (
                interviewScheduledCountQ.data ?? 0
              )}
            </div>
          </div>
          <div className="flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-2 text-xs text-slate-500">
            <span>
              {interviewScheduledCountQ.data ?? 0} lịch sắp tới · {interviewAllCountQ.data ?? 0} tất cả
            </span>
            <span className={`font-bold ${tab === 'interviews' ? 'text-[#0284C7]' : 'text-slate-400'}`}>
              {tab === 'interviews' ? 'Đang xem' : 'Mở tab →'}
            </span>
          </div>
        </button>

        {/* Stage Card 2: Offers */}
        <button
          type="button"
          onClick={() => switchTab('offers')}
          className={`group flex cursor-pointer flex-col justify-between rounded-xl border px-4 py-3 text-left transition-all duration-200 hover:-translate-y-0.5 ${
            tab === 'offers'
              ? 'border-purple-600 bg-white shadow-md ring-2 ring-purple-600/15'
              : 'border-slate-200/90 bg-white hover:border-slate-300 hover:shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-base ${
                tab === 'offers' ? 'bg-purple-600 text-white shadow-xs' : 'bg-purple-50 text-purple-700'
              }`}
            >
              <SolutionOutlined />
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                tab === 'offers' ? 'bg-purple-50 text-purple-700' : 'bg-slate-100 text-slate-600'
              }`}
            >
              Giai đoạn 2
            </span>
          </div>
          <div className="my-1.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Thư mời nhận việc</div>
            <div className="text-2xl font-extrabold tracking-tight text-slate-900 tabular-nums">
              {offerCountQ.isLoading ? <Skeleton.Input active size="small" /> : offerCountQ.data ?? 0}
            </div>
          </div>
          <div className="flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-2 text-xs text-slate-500">
            <span>Phát hành & Chờ phản hồi</span>
            <span className={`font-bold ${tab === 'offers' ? 'text-purple-600' : 'text-slate-400'}`}>
              {tab === 'offers' ? 'Đang xem' : 'Mở tab →'}
            </span>
          </div>
        </button>

        {/* Stage Card 3: Placements */}
        <button
          type="button"
          onClick={() => switchTab('placements')}
          className={`group flex cursor-pointer flex-col justify-between rounded-xl border px-4 py-3 text-left transition-all duration-200 hover:-translate-y-0.5 ${
            tab === 'placements'
              ? 'border-emerald-600 bg-white shadow-md ring-2 ring-emerald-600/15'
              : 'border-slate-200/90 bg-white hover:border-slate-300 hover:shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-base ${
                tab === 'placements' ? 'bg-emerald-600 text-white shadow-xs' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              <RocketOutlined />
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                tab === 'placements' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
              }`}
            >
              Giai đoạn 3
            </span>
          </div>
          <div className="my-1.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Ứng viên đã đi làm</div>
            <div className="text-2xl font-extrabold tracking-tight text-slate-900 tabular-nums">
              {placementCountQ.isLoading ? <Skeleton.Input active size="small" /> : placementCountQ.data ?? 0}
            </div>
          </div>
          <div className="flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-2 text-xs text-slate-500">
            <span>Nhận việc & Bảo hành</span>
            <span className={`font-bold ${tab === 'placements' ? 'text-emerald-600' : 'text-slate-400'}`}>
              {tab === 'placements' ? 'Đang xem' : 'Mở tab →'}
            </span>
          </div>
        </button>
      </div>

      {/* ── 3. Main Data Surface with Filters ── */}
      <Surface className="rounded-3xl border border-slate-200/90 bg-white shadow-xs overflow-hidden">
        {/* Filter Toolbar Top Row: Search + Job */}
        <div className="p-5 pb-3 border-b border-slate-100 flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[240px]">
            <Input
              size="large"
              placeholder="Tìm theo tên ứng viên hoặc vị trí..."
              aria-label="Tìm theo tên ứng viên hoặc vị trí"
              prefix={<SearchOutlined className="text-slate-400" />}
              allowClear
              value={searchKeyword}
              onChange={(e) => handleKeywordChange(e.target.value)}
              className="!rounded-xl"
            />
          </div>

          <Select
            size="large"
            value={selectedJobId}
            onChange={handleJobChange}
            loading={loadingJobs}
            className="w-full sm:w-72 font-medium"
            options={[
              { value: 'all', label: 'Tất cả vị trí tuyển dụng' },
              ...myJobs.map((j) => ({
                value: j.jobId,
                label: j.title || 'Vị trí chưa đặt tên',
              })),
            ]}
          />

          {tab === 'interviews' && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Lọc theo ngày phỏng vấn">
              {(
                [
                  { value: 'all', label: 'Mọi ngày phỏng vấn' },
                  { value: 'today', label: 'Lịch hôm nay' },
                  { value: 'next7days', label: '7 ngày tới' },
                ] as const
              ).map((opt) => {
                const active = interviewDateRange === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleDateRangeChange(opt.value)}
                    className={`min-h-[38px] cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition-all border ${
                      active
                        ? 'bg-sky-50 text-[#0284C7] border-sky-300 font-bold shadow-2xs'
                        : 'bg-white text-slate-600 border-slate-200/90 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={interviewSort === 'ASC'}
                onClick={() => handleSortChange(interviewSort === 'ASC' ? 'DESC' : 'ASC')}
                className={`min-h-[38px] cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition-all border ${
                  interviewSort !== 'DEFAULT'
                    ? 'bg-sky-50 text-[#0284C7] border-sky-300 font-bold shadow-2xs'
                    : 'bg-white text-slate-600 border-slate-200/90 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {interviewSort === 'DESC' ? 'Giờ hẹn: Xa nhất trước' : 'Giờ hẹn: Gần nhất trước'}
              </button>
            </div>
          )}
        </div>

        {/* Filter Toolbar Bottom Row: Quick Status Pills */}
        <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Lọc theo trạng thái">
            <span className="text-xs font-bold text-slate-500 mr-1.5 uppercase tracking-wider">Trạng thái:</span>
            {tab === 'interviews' &&
              (
                [
                  { value: 'all', label: 'Tất cả', desc: 'Xem toàn bộ lịch sử' },
                  { value: 'SCHEDULED', label: 'Đã lên lịch', desc: 'Chỉ các lịch sắp tới' },
                  { value: 'COMPLETED', label: 'Đã phỏng vấn', desc: 'Các buổi đã hoàn thành' },
                  { value: 'NO_SHOW', label: 'Vắng mặt', desc: 'Ứng viên không tham gia' },
                  { value: 'CANCELLED', label: 'Đã hủy', desc: 'Lịch phỏng vấn bị hủy' },
                ] as const
              ).map((opt) => {
                const isActive = statusFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    onClick={() => handleStatusChange(opt.value)}
                    title={opt.desc}
                    className={`min-h-[36px] cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all border ${
                      isActive
                        ? 'bg-sky-50 text-[#0284C7] border-sky-300 font-bold shadow-2xs ring-1 ring-sky-300/40'
                        : 'bg-white text-slate-600 border-slate-200/90 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}

            {tab === 'offers' &&
              (
                [
                  { value: 'all', label: 'Tất cả' },
                  { value: 'SENT', label: 'Đã gửi' },
                  { value: 'ACCEPTED', label: 'Đã nhận' },
                  { value: 'EXPIRED', label: 'Hết hạn' },
                  { value: 'DECLINED', label: 'Từ chối' },
                  { value: 'WITHDRAWN', label: 'Đã thu hồi' },
                  { value: 'DRAFT', label: 'Bản nháp' },
                ] as const
              ).map((opt) => {
                const isActive = statusFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    onClick={() => handleStatusChange(opt.value)}
                    className={`min-h-[36px] cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all border ${
                      isActive
                        ? 'bg-purple-50 text-purple-700 border-purple-300 font-bold shadow-2xs ring-1 ring-purple-300/40'
                        : 'bg-white text-slate-600 border-slate-200/90 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}

            {tab === 'placements' &&
              (
                [
                  { value: 'all', label: 'Tất cả' },
                  { value: 'STARTED', label: 'Đã đi làm' },
                  { value: 'LEFT_DURING_WARRANTY', label: 'Nghỉ trong bảo hành' },
                  { value: 'RESIGNED', label: 'Đã nghỉ việc' },
                ] as const
              ).map((opt) => {
                const isActive = statusFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    onClick={() => handleStatusChange(opt.value)}
                    className={`min-h-[36px] cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all border ${
                      isActive
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300 font-bold shadow-2xs ring-1 ring-emerald-300/40'
                        : 'bg-white text-slate-600 border-slate-200/90 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
          </div>

          <span className="text-xs font-medium text-slate-500 tabular-nums">
            Tìm thấy <b>{listQ.data?.total ?? 0}</b> kết quả
          </span>
        </div>

        {/* Content Table */}
        {listQ.isError ? (
          <div className="p-6">
            <Alert
              type="error"
              showIcon
              message="Không tải được dữ liệu danh sách"
              description={getApiErrorMessage(listQ.error)}
              action={<Button onClick={() => listQ.refetch()}>Thử lại</Button>}
            />
          </div>
        ) : listItems.length === 0 ? (
          <div className="py-14 text-center">
            <Empty
              description={
                <div className="space-y-1">
                  <span className="block text-sm font-bold text-slate-700">
                    {searchKeyword.trim() || selectedJobId !== 'all' || statusFilter !== 'all'
                      ? 'Không tìm thấy kết quả phù hợp với bộ lọc'
                      : tab === 'interviews'
                      ? 'Chưa có buổi phỏng vấn nào'
                      : tab === 'offers'
                      ? 'Chưa có thư mời nhận việc nào'
                      : 'Chưa có nhân sự nào tiếp nhận công việc'}
                  </span>
                  <span className="text-xs text-slate-500">
                    {tab === 'interviews'
                      ? 'Hãy vào "Hồ sơ ứng viên", chọn ứng viên tiềm năng và bấm Lên lịch phỏng vấn.'
                      : tab === 'offers'
                      ? 'Offer sẽ được phát hành sau khi ứng viên đạt phỏng vấn vòng cuối.'
                      : 'Thông tin onboard sẽ cập nhật sau khi ứng viên xác nhận đi làm.'}
                  </span>
                </div>
              }
            >
              {tab === 'interviews' && (
                <Button
                  type="primary"
                  className="mt-2 !bg-[#0369A1] hover:!bg-[#075985] !border-0 text-white font-semibold !rounded-xl shadow-sm"
                  onClick={() => navigate('/client/candidates?stage=shortlisted')}
                >
                  Chọn ứng viên phỏng vấn
                </Button>
              )}
            </Empty>
          </div>
        ) : tab === 'interviews' ? (
          <Table<InterviewItem>
            className="admin-soft-table"
            rowKey="interviewId"
            columns={interviewColumns}
            dataSource={listItems as InterviewItem[]}
            loading={listQ.isFetching}
            scroll={{ x: 'max-content' }}
            pagination={{ itemRender: a11yItemRender,
              current: page,
              pageSize: PAGE_SIZE,
              total: listQ.data?.total ?? listItems.length,
              onChange: setPage,
              showSizeChanger: false,
            }}
            onRow={(r) => ({
              onClick: () => handleSetOpenInterviewId(r.interviewId),
              className: 'cursor-pointer hover:bg-slate-50/80 transition-colors',
            })}
          />
        ) : tab === 'offers' ? (
          <Table<OfferItem>
            className="admin-soft-table"
            rowKey="offerId"
            columns={offerColumns}
            dataSource={listItems as OfferItem[]}
            loading={listQ.isFetching}
            scroll={{ x: 'max-content' }}
            pagination={{ itemRender: a11yItemRender,
              current: page,
              pageSize: PAGE_SIZE,
              total: listQ.data?.total ?? listItems.length,
              onChange: setPage,
              showSizeChanger: false,
            }}
            onRow={(r) => ({
              onClick: () => setOpen(r.applicationId),
              className: 'cursor-pointer hover:bg-slate-50/80 transition-colors',
            })}
          />
        ) : (
          <Table<PlacementItem>
            className="admin-soft-table"
            rowKey="placementId"
            columns={placementColumns}
            dataSource={listItems as PlacementItem[]}
            loading={listQ.isFetching}
            scroll={{ x: 'max-content' }}
            pagination={{ itemRender: a11yItemRender,
              current: page,
              pageSize: PAGE_SIZE,
              total: listQ.data?.total ?? listItems.length,
              onChange: setPage,
              showSizeChanger: false,
            }}
            onRow={(r) => ({
              onClick: () => setOpen(r.applicationId),
              className: 'cursor-pointer hover:bg-slate-50/80 transition-colors',
            })}
          />
        )}
      </Surface>

      {/* ── Drawers ── */}
      <ApplicationWorkbench applicationId={openId ?? undefined} audience="client" onClose={() => setOpen(undefined)} />

      <ClientInterviewDetailDrawer
        interviewId={openInterviewId}
        onClose={() => handleSetOpenInterviewId(null)}
        onOpenApplication={(appId) => {
          handleSetOpenInterviewId(null);
          setOpen(appId);
        }}
      />

      <ReportResignationModal
        open={Boolean(resigningPlacement)}
        onClose={() => setResigningPlacement(null)}
        placement={resigningPlacement}
        onSuccess={() => {
          listQ.refetch();
          placementCountQ.refetch();
        }}
      />
    </div>
  );
};

export default ClientInterviewsOffersPage;

