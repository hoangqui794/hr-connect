/**
 * @file ClientCandidatesPage.tsx
 * @description Client Company applications (GET /recruitment/applications, scoped by the backend:
 * CV_APPLICATION jobs plus HEADHUNT_COD / CV_SOURCING applications Internal HR has shortlisted).
 * Redesign: modern Studio header, high-craft stage pipeline strip, AI score with tier indicator,
 * actionable next-step button, unified filter toolbar with view toggle (Table / Kanban Board).
 * Follows Vercel Web Interface Guidelines and Anthropic Frontend Design principles.
 */
import React, { useState } from 'react';
import { a11yItemRender } from '@/components/common/paginationA11y';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { MATCH_TIER_STYLE, matchTierOf } from '@/features/screening/matchTierStyle';
import { AiScore } from '@/features/screening/AiScore';
export { AiScore } from '@/features/screening/AiScore';
import { Alert, Button, Input, Select, Skeleton, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  AppstoreOutlined,
  ArrowRightOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  ClearOutlined,
  DownOutlined,
  FileTextOutlined,
  LockOutlined,
  ReloadOutlined,
  RightOutlined,
  SearchOutlined,
  ThunderboltOutlined,
  UnorderedListOutlined,
  UserOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import relativeTimePlugin from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/vi';
import { screeningApi } from '@/services/api/hrApi';
import { getApiErrorMessage } from '@/services/apiClient';
import type { RecruitmentApplicationItem } from '@/types/api/hr';
import { useMyJobs } from '@/features/jobs-mf01/useJobQueries';
import { Initials, Surface } from '@/features/admin-console/ui';
import { STAGE_GROUP_ORDER, STAGE_GROUPS, stageMetaOf, type HiringStageKey } from './candidateStageMeta';
import { ApplicationWorkbench } from '@/features/recruitment/ApplicationWorkbench';
import { applicationStatusOf, INTERVIEW_RESULT, INTERVIEW_STATUS, OFFER_STATUS, reasonLabel, SERVICE_TYPE } from '@/features/hr-console/hrLabels';
import { money } from '@/features/finance-mf05/financeLabels';
import { SERVICE_TYPE_LABEL } from '@/features/jobs-mf01/jobDisplay';
import { useNow } from '@/features/recruitment/interviewTiming';
import type { ServiceTypeCode } from '@/types/api/jobs';

const PAGE_SIZE = 10;
const FONT = "font-['Be_Vietnam_Pro',system-ui,sans-serif]";

dayjs.extend(relativeTimePlugin);
dayjs.locale('vi');

/** The stage strip: each cell groups the application statuses a Client thinks of as one step. */
const GROUPS = [
  { key: 'all', label: 'Tất cả', statuses: [] as string[] },
  { key: 'review', label: 'Cần xem', statuses: ['SUBMITTED', 'SCREENING'] },
  { key: 'shortlisted', label: 'Đã chọn', statuses: ['SHORTLISTED'] },
  { key: 'interview', label: 'Phỏng vấn', statuses: ['INTERVIEW', 'BACKUP'] },
  { key: 'offer', label: 'Offer', statuses: ['OFFER_PENDING', 'OFFER_ACCEPTED'] },
  { key: 'placed', label: 'Đã đi làm', statuses: ['PLACED'] },
  {
    key: 'closed',
    label: 'Dừng tuyển',
    statuses: [
      'REJECTED',
      'BACKUP_NOT_SELECTED',
      'INTERVIEW_FAILED',
      'OFFER_DECLINED',
      'NOT_STARTED',
      'WITHDRAWN',
      'RESIGNED',
      'CLOSED',
    ],
  },
] as const;
type GroupKey = (typeof GROUPS)[number]['key'];

/** Cells that ask the Client to act; they are tinted when not empty. */
const ACTION_GROUPS: GroupKey[] = ['review', 'shortlisted', 'offer'];
const ACTION_STATUSES_PARAM = GROUPS.filter((g) => ACTION_GROUPS.includes(g.key))
  .flatMap((g) => g.statuses)
  .join(',');
const ALL_GROUP_STATUSES = GROUPS.flatMap((g) => g.statuses);
const GROUPED_STAGE_LIMIT = 5;
const DEFAULT_EXPANDED_STAGES: HiringStageKey[] = ['review', 'shortlisted', 'interview', 'offer'];

const statusParam = (key: GroupKey) => {
  const g = GROUPS.find((x) => x.key === key)!;
  return g.statuses.length ? g.statuses.join(',') : undefined;
};

const SERVICES = [
  { value: 'all', label: 'Tất cả dịch vụ' },
  { value: 'CV_APPLICATION', label: SERVICE_TYPE.CV_APPLICATION },
  { value: 'HEADHUNT_COD', label: SERVICE_TYPE.HEADHUNT_COD },
  { value: 'CV_SOURCING', label: SERVICE_TYPE.CV_SOURCING },
];

/** Board columns: the active hiring stages, left to right. Closed ones stay in the list view. */
const BOARD: { code: string; label: string; dot: string }[] = [
  { code: 'SUBMITTED', label: 'Mới nộp', dot: 'bg-orange-500' },
  { code: 'SCREENING', label: 'Đang xem', dot: 'bg-sky-500' },
  { code: 'SHORTLISTED', label: 'Đã chọn', dot: 'bg-blue-600' },
  { code: 'INTERVIEW', label: 'Phỏng vấn', dot: 'bg-violet-600' },
  { code: 'OFFER_PENDING', label: 'Chờ offer', dot: 'bg-amber-500' },
  { code: 'OFFER_ACCEPTED', label: 'Nhận offer', dot: 'bg-teal-600' },
  { code: 'PLACED', label: 'Đã đi làm', dot: 'bg-emerald-600' },
];
const BOARD_LIMIT = 20;



/** The one thing the Client is expected to do next, if anything. */
export const nextStepOf = (
  r: Pick<
    RecruitmentApplicationItem,
    'status' | 'serviceTypeCode' | 'sourcingDeliveryStatus' | 'latestOfferStatus' | 'latestInterviewStatus' | 'latestInterviewScheduledAt' | 'contactOwner'
  >,
  now: Dayjs = dayjs()
): { label: string; urgent: boolean } | null => {
  const status = r.status.toUpperCase();
  const isHrManaged = r.contactOwner === 'InternalHr';
  if (r.serviceTypeCode === 'CV_SOURCING') {
    const sourcing = r.sourcingDeliveryStatus?.toUpperCase();
    if (sourcing === 'DELIVERED' && status === 'SHORTLISTED') return { label: 'Phản hồi CV', urgent: true };
    if ((sourcing === 'REJECTED' || sourcing === 'REPLACED') && status === 'SHORTLISTED') return null;
  }
  switch (status) {
    case 'SUBMITTED':
    case 'SCREENING':
      // ScreeningPolicy: Client only screens CV_APPLICATION; HEADHUNT_COD (InternalHr) is screened by HR Connect first.
      return isHrManaged ? { label: 'Chờ HR Connect', urgent: false } : { label: 'Xem và chọn', urgent: true };
    case 'SHORTLISTED':
      // Client schedules interviews across all services (including HEADHUNT_COD once shortlisted).
      return { label: 'Lên lịch phỏng vấn', urgent: true };
    case 'INTERVIEW': {
      const ivStatus = r.latestInterviewStatus?.toUpperCase();
      if (ivStatus === 'COMPLETED' || ivStatus === 'CANCELLED' || ivStatus === 'NO_SHOW') {
        return { label: 'Lên lịch phỏng vấn', urgent: true };
      }
      if (ivStatus === 'SCHEDULED' && r.latestInterviewScheduledAt && dayjs(r.latestInterviewScheduledAt).isAfter(now)) {
        return { label: 'Chờ phỏng vấn', urgent: false };
      }
      return { label: 'Ghi kết quả phỏng vấn', urgent: ivStatus === 'SCHEDULED' };
    }
    case 'BACKUP':
      return { label: 'Quyết định dự phòng', urgent: false };
    case 'OFFER_PENDING':
      if (r.latestOfferStatus?.toUpperCase() === 'SENT') return { label: 'Chờ ứng viên', urgent: false };
      return { label: 'Gửi offer', urgent: true };
    case 'OFFER_ACCEPTED':
      return { label: 'Xác nhận đi làm', urgent: true };
    default:
      return null;
  }
};

export const ClientCandidatesPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const exactStatus = searchParams.get('status')?.toUpperCase() || undefined;
  const group: GroupKey = (GROUPS.find((g) => g.key === searchParams.get('stage'))?.key ??
    (exactStatus ? GROUPS.find((g) => (g.statuses as readonly string[]).includes(exactStatus))?.key : undefined) ??
    'all') as GroupKey;
  const jobId = searchParams.get('job') ?? undefined;
  const service = searchParams.get('service') ?? undefined;
  const q = searchParams.get('q') ?? '';
  const page = Number(searchParams.get('page')) || 1;
  const urlOpenId = searchParams.get('open') ?? undefined;
  const view: 'board' | 'list' = searchParams.get('view') === 'board' ? 'board' : 'list';
  const jobs = useMyJobs();
  const now = useNow(10_000);

  // Local state for modal workbench so opening drawer doesn't reload page or displace behind screen
  const [activeAppId, setActiveAppId] = useState<string | undefined>(urlOpenId);
  // On the "Tất cả" tab, default to a flat list ordered by latest update; Client can toggle "Gom theo giai đoạn" on demand.
  const [groupByStage, setGroupByStage] = useState(false);
  const [expandedStages, setExpandedStages] = useState<HiringStageKey[]>(DEFAULT_EXPANDED_STAGES);
  const [onlyUrgent, setOnlyUrgent] = useState(false);

  const toggleStageExpanded = (key: HiringStageKey) => {
    setExpandedStages((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  // Sync urlOpenId if it arrives from outside navigation
  React.useEffect(() => {
    setActiveAppId((prev) => (prev !== urlOpenId ? urlOpenId : prev));
  }, [urlOpenId]);

  const setParams = (changes: Record<string, string | undefined>, replace = false) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(changes).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    if (!('page' in changes) && !('open' in changes)) next.delete('page');
    setSearchParams(next, { replace });
  };
  const setParam = (key: string, value?: string) => setParams({ [key]: value }, key === 'open');

  const handleOpenCandidate = (appId: string) => {
    setActiveAppId(appId);
    setParam('open', appId);
  };

  const handleCloseCandidate = () => {
    setActiveAppId(undefined);
    setParam('open', undefined);
  };

  const scope = { jobId, serviceTypeCode: service };

  // Group counts from one request grouped by status (C-07), summed per group; "Tất cả" is every status.
  const statusCounts = useQuery({
    queryKey: ['client-candidates', 'status-counts', jobId ?? '', service ?? ''],
    queryFn: () => screeningApi.counts('status', scope, ALL_GROUP_STATUSES),
  });
  const counts = GROUPS.map((g) => {
    const byStatus = statusCounts.data;
    const data = !byStatus
      ? undefined
      : g.statuses.length
        ? g.statuses.reduce((sum, s) => sum + (byStatus[s] ?? 0), 0)
        : Object.values(byStatus).reduce((sum, v) => sum + v, 0);
    return { data, isLoading: statusCounts.isLoading };
  });

  const jobOptions = (jobs.data ?? [])
    .filter((j) => ['ACTIVE', 'PAUSED', 'CLOSED'].includes(j.status) && (!service || j.serviceTypeCode === service))
    .sort((a, b) => (a.status === 'ACTIVE' ? 0 : 1) - (b.status === 'ACTIVE' ? 0 : 1) || b.updatedAt.localeCompare(a.updatedAt));
  const selectedJob = (jobs.data ?? []).find((j) => j.jobId === jobId);

  const boardQueries = useQueries({
    queries: BOARD.map((b) => ({
      queryKey: ['client-candidates', 'board', b.code, jobId ?? '', service ?? '', q],
      queryFn: () => screeningApi.list({ ...scope, status: b.code, candidateName: q || undefined, page: 1, pageSize: BOARD_LIMIT }),
      enabled: view === 'board',
    })),
  });

  const countByGroupKey = Object.fromEntries(GROUPS.map((g, i) => [g.key, counts[i].data])) as Record<GroupKey, number | undefined>;
  const totalActionCount = ACTION_GROUPS.reduce((sum, key) => sum + (countByGroupKey[key] ?? 0), 0);
  const isGroupedAllView = view === 'list' && group === 'all' && !exactStatus && groupByStage;

  const stageGroupQueries = useQueries({
    queries: STAGE_GROUP_ORDER.map((stageKey) => {
      const stageCount = countByGroupKey[stageKey];
      const matchesUrgent = !onlyUrgent || ACTION_GROUPS.includes(stageKey);
      const isExpanded = expandedStages.includes(stageKey);
      return {
        queryKey: ['client-candidates', 'stage-group', stageKey, jobId ?? '', service ?? '', q],
        queryFn: () =>
          screeningApi.list({
            ...scope,
            status: statusParam(stageKey),
            candidateName: q || undefined,
            page: 1,
            pageSize: GROUPED_STAGE_LIMIT,
          }),
        enabled: isGroupedAllView && isExpanded && matchesUrgent && (stageCount === undefined || stageCount > 0),
      };
    }),
  });

  const effectiveListStatus =
    exactStatus ?? (group === 'all' && onlyUrgent ? ACTION_STATUSES_PARAM : statusParam(group));

  const list = useQuery({
    queryKey: ['client-candidates', 'list', effectiveListStatus ?? 'all', jobId ?? '', service ?? '', q, page],
    queryFn: () =>
      screeningApi.list({
        ...scope,
        status: effectiveListStatus,
        candidateName: q || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
    placeholderData: (prev) => prev,
    enabled: view === 'list' && !isGroupedAllView,
  });

  /** One short line on the latest offer, else the latest interview; appends planned start date when offer is accepted. */
  const progressOf = (a: RecruitmentApplicationItem): string | null => {
    const startSuffix =
      a.status.toUpperCase() === 'OFFER_ACCEPTED' && a.plannedStartDate && dayjs(a.plannedStartDate).isValid()
        ? `Nhận việc ${dayjs(a.plannedStartDate).format('DD/MM/YYYY')}`
        : null;
    if (a.latestOfferStatus) {
      const label = OFFER_STATUS[a.latestOfferStatus]?.label ?? a.latestOfferStatus;
      return `Offer: ${label}${a.latestOfferSalary != null ? ` · ${money(a.latestOfferSalary)}` : ''}${startSuffix ? ` · ${startSuffix}` : ''}`;
    }
    if (a.latestInterviewScheduledAt && dayjs(a.latestInterviewScheduledAt).isValid()) {
      const outcome = a.latestInterviewResult
        ? INTERVIEW_RESULT[a.latestInterviewResult] ?? a.latestInterviewResult
        : a.latestInterviewStatus
          ? INTERVIEW_STATUS[a.latestInterviewStatus]?.label ?? a.latestInterviewStatus
          : null;
      return `PV vòng ${a.latestInterviewRound ?? 1} · ${dayjs(a.latestInterviewScheduledAt).format('DD/MM HH:mm')}${outcome ? ` · ${outcome}` : ''}`;
    }
    return startSuffix;
  };

  const deadlineMetaOf = (
    rawDate: string | null | undefined,
    prefix: string,
    overdueText: string
  ): { text: string; tone: 'danger' | 'warning' | 'neutral' } | null => {
    if (!rawDate) return null;
    const dt = dayjs(rawDate);
    if (!dt.isValid()) return null;
    const diffDays = dt.startOf('day').diff(dayjs().startOf('day'), 'day');
    if (diffDays < 0) return { text: overdueText, tone: 'danger' };
    if (diffDays === 0) return { text: `${prefix}: hết hạn hôm nay`, tone: 'warning' };
    if (diffDays <= 2) return { text: `${prefix}: ${dt.format('DD/MM/YYYY')} (còn ${diffDays} ngày)`, tone: 'warning' };
    return { text: `${prefix}: ${dt.format('DD/MM/YYYY')}`, tone: 'neutral' };
  };

  const closedReasonOf = (r: RecruitmentApplicationItem): string | null => {
    const st = r.status.toUpperCase();
    if (
      st !== 'REJECTED' &&
      st !== 'INTERVIEW_FAILED' &&
      st !== 'OFFER_DECLINED' &&
      st !== 'NOT_STARTED' &&
      st !== 'WITHDRAWN' &&
      st !== 'RESIGNED' &&
      st !== 'LEFT_DURING_WARRANTY'
    ) {
      return null;
    }
    const codeLabel = r.statusReasonCode ? reasonLabel(r.statusReasonCode) : null;
    const rawReason = r.statusReason?.trim() || null;
    if (codeLabel && rawReason && codeLabel.toLowerCase() !== rawReason.toLowerCase()) {
      return `${codeLabel}: ${rawReason}`;
    }
    return rawReason || codeLabel || null;
  };

  const sourceLabelOf = (source?: string | null): string | null => {
    const code = source?.trim().toUpperCase();
    if (!code) return null;
    if (code === 'CANDIDATE') return 'Ứng tuyển trực tiếp';
    if (code === 'AFFILIATE') return 'Từ HR Connect · CTV';
    if (code === 'INTERNAL_HR') return 'Từ HR Connect';
    return source!.trim();
  };

  const columns: ColumnsType<RecruitmentApplicationItem> = [
    {
      title: 'Ứng viên',
      key: 'c',
      width: 280,
      render: (_, r) => (
        <div className="flex items-start gap-3 py-1">
          <Initials name={r.candidateName} size={38} />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="truncate text-[14px] font-bold text-slate-900 hover:text-[#0284C7] transition-colors">
              {r.candidateName}
            </div>
            {r.isContactMasked && !r.candidateEmail ? (
              <Tooltip title="Thông tin liên hệ được HR Connect bảo mật và sẽ mở sau khi ứng viên chính thức đi làm.">
                <div className="inline-flex max-w-full items-center gap-1 text-[12px] font-medium text-slate-600">
                  <LockOutlined className="shrink-0 text-[11px] text-amber-700" aria-hidden />
                  <span className="truncate">HR Connect bảo mật liên hệ</span>
                </div>
              </Tooltip>
            ) : (
              <div className="truncate text-[12px] text-slate-500">{r.candidateEmail || 'Chưa có email'}</div>
            )}
            <div className="text-[11px] text-slate-400">cập nhật {dayjs(r.updatedAt ?? r.appliedAt).fromNow()}</div>
          </div>
        </div>
      ),
    },
    {
      title: 'Tin tuyển dụng',
      key: 'j',
      width: 270,
      render: (_, r) => {
        const s = r.serviceTypeCode ? SERVICE_TYPE_LABEL[r.serviceTypeCode as ServiceTypeCode] : null;
        const color = r.serviceTypeCode === 'HEADHUNT_COD' ? 'blue' : r.serviceTypeCode === 'CV_SOURCING' ? 'purple' : 'cyan';
        const srcLabel = sourceLabelOf(r.source);
        return (
          <div className="max-w-[270px] space-y-1.5 py-1">
            <div className="truncate font-semibold text-slate-900 text-[13.5px]" title={r.jobTitle}>
              {r.jobTitle}
            </div>
            {(s || r.isReplacement || srcLabel) && (
              <div className="flex flex-wrap items-center gap-1">
                {s && (
                  <Tag color={color} className="m-0 text-[11px] font-medium border-0 px-2 py-0.5 rounded">
                    {s.label}
                  </Tag>
                )}
                {r.isReplacement && (
                  <Tag color="gold" className="m-0 text-[11px] font-semibold px-2 py-0.5 rounded">
                    Suất thay thế
                  </Tag>
                )}
                {srcLabel && (
                  <span className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600">
                    {srcLabel}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: 'Điểm AI',
      key: 'ai',
      width: 170,
      render: (_, r) => (
        <div className="py-1">
          <AiScore score={r.aiMatchScore} tier={r.aiMatchTier} status={r.aiStatus} />
        </div>
      ),
    },
    {
      title: 'Giai đoạn',
      dataIndex: 'status',
      width: 255,
      render: (v: string, r) => {
        const st = applicationStatusOf(v, r.serviceTypeCode, r.sourcingDeliveryStatus);
        const progress = progressOf(r);
        const reason = closedReasonOf(r);
        const meta = stageMetaOf(v);
        const offerExpiry =
          r.latestOfferStatus?.toUpperCase() === 'SENT'
            ? deadlineMetaOf(r.latestOfferExpiryDate, 'Hạn offer', 'Offer đã quá hạn phản hồi')
            : null;
        const sourcingDue =
          r.serviceTypeCode === 'CV_SOURCING' && r.sourcingDeliveryStatus?.toUpperCase() === 'DELIVERED'
            ? deadlineMetaOf(r.sourcingReviewDueAt, 'Hạn phản hồi CV', 'Đã quá hạn phản hồi CV')
            : null;
        const activeDeadline = offerExpiry ?? sourcingDue;
        return (
          <div className="py-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border border-solid px-2 py-0.5 text-[11.5px] font-bold shadow-2xs ${meta.badgeClass}`}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.barColor }} />
                {meta.stageLabel}
              </span>
            </div>

            {meta.step > 0 && (
              <div
                className="flex items-center gap-1"
                aria-label={`Tiến độ bước ${meta.step} trên ${meta.total}`}
                title={`Tiến độ: Bước ${meta.step}/${meta.total}`}
              >
                {Array.from({ length: meta.total }).map((_, idx) => (
                  <span
                    key={idx}
                    className="h-1.5 w-3.5 rounded-[2px] transition-colors"
                    style={{
                      backgroundColor: idx < meta.step ? meta.barColor : '#e2e8f0',
                    }}
                  />
                ))}
                <span className="ml-1 text-[10.5px] font-semibold tabular-nums text-slate-400">
                  {meta.step}/{meta.total}
                </span>
              </div>
            )}

            {progress ? (
              <div className="text-[12px] font-medium text-slate-600">{progress}</div>
            ) : (
              st.label !== meta.shortLabel && (
                <div className="text-[11.5px] text-slate-500">{st.label}</div>
              )
            )}
            {activeDeadline && (
              <div
                className={`text-[11px] font-semibold ${
                  activeDeadline.tone === 'danger'
                    ? 'text-rose-700'
                    : activeDeadline.tone === 'warning'
                      ? 'text-amber-700'
                      : 'text-slate-600'
                }`}
              >
                {activeDeadline.text}
              </div>
            )}
            {reason && (
              <Tooltip title={reason}>
                <div className="line-clamp-2 text-[11px] text-rose-700/90 font-medium">
                  Lý do: {reason}
                </div>
              </Tooltip>
            )}
          </div>
        );
      },
    },
    {
      title: 'Việc tiếp theo',
      key: 'next',
      width: 170,
      render: (_, r) => {
        const step = nextStepOf(r, now);
        if (!step) {
          return (
            <div className="flex h-8 w-[130px] items-center justify-center text-slate-300">
              <span>—</span>
            </div>
          );
        }
        return (
          <Button
            size="middle"
            type={step.urgent ? 'primary' : 'default'}
            ghost={step.urgent}
            className={`min-w-[135px] px-3 whitespace-nowrap !h-8 text-xs font-semibold rounded-lg shadow-2xs transition-all ${
              step.urgent
                ? '!border-[#0284C7] !text-[#0284C7] hover:!bg-[#0284C7] hover:!text-white'
                : '!border-slate-200 text-slate-700 hover:!border-slate-300 hover:bg-slate-50'
            }`}
            onClick={(e) => {
              e.stopPropagation();
              handleOpenCandidate(r.applicationId);
            }}
          >
            {step.label}
          </Button>
        );
      },
    },
  ];

  const filtered = Boolean(jobId || service || q || exactStatus || group !== 'all' || onlyUrgent);

  const handleResetFilters = () => {
    setOnlyUrgent(false);
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const visibleAccordionStages = STAGE_GROUP_ORDER.filter((key) => {
    if (onlyUrgent && !ACTION_GROUPS.includes(key)) return false;
    const c = countByGroupKey[key];
    return c === undefined ? true : c > 0;
  });

  const anyFetching = isGroupedAllView
    ? stageGroupQueries.some((sq) => sq.isFetching) || statusCounts.isFetching
    : view === 'board'
      ? boardQueries.some((bq) => bq.isFetching)
      : list.isFetching;

  const headerTotalCount =
    group === 'all' && onlyUrgent
      ? totalActionCount
      : isGroupedAllView
        ? (countByGroupKey.all ?? 0)
        : (list.data?.total ?? 0);

  return (
    <div className={`${FONT} space-y-6 max-w-full animate-[admin-page-in_220ms_cubic-bezier(0.2,0.8,0.2,1)_both]`}>
      {/* ── 1. Compact header: the top bar already shows the page title ── */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between pb-1">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="sr-only">
              Hồ sơ ứng viên
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold border shadow-2xs ${
                view === 'list' && group === 'all' && onlyUrgent
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : 'bg-sky-50 text-[#0284C7] border-sky-200/80'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full animate-pulse ${
                  view === 'list' && group === 'all' && onlyUrgent ? 'bg-amber-500' : 'bg-[#0284C7]'
                }`}
              />
              {view === 'board'
                ? 'Bảng giai đoạn'
                : group === 'all' && onlyUrgent
                  ? `${headerTotalCount} hồ sơ cần xử lý`
                  : `${headerTotalCount} hồ sơ`}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <Button
            icon={<ReloadOutlined className={anyFetching ? 'animate-spin' : ''} />}
            aria-label="Tải lại danh sách"
            className="!h-10 !rounded-xl border-slate-200 hover:!border-slate-300 font-semibold text-slate-700 bg-white shadow-2xs hover:shadow-xs transition-all"
            onClick={() => {
              statusCounts.refetch();
              if (view === 'board') boardQueries.forEach((b) => b.refetch());
              else if (isGroupedAllView) stageGroupQueries.forEach((sq) => sq.refetch());
              else list.refetch();
            }}
          >
            Tải lại
          </Button>
        </div>
      </div>

      <Surface className="rounded-2xl border border-solid border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.03)] bg-white overflow-hidden">
        <div className="space-y-4 px-5 pb-4 pt-5">
          {/* ── 2. Unified Filter Toolbar ── */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-wrap items-center gap-2.5">
              <Select
                size="large"
                showSearch
                allowClear
                className="w-full sm:w-[280px]"
                placeholder="Tất cả tin tuyển dụng"
                aria-label="Chọn tin tuyển dụng"
                loading={jobs.isLoading}
                value={jobId}
                onChange={(v) => setParam('job', v)}
                optionFilterProp="label"
                options={jobOptions.map((j) => ({
                  value: j.jobId,
                  label: `${j.title || 'Vị trí chưa đặt tên'}${j.status !== 'ACTIVE' ? ' (đã dừng)' : ''}`,
                }))}
              />
              <Select
                size="large"
                className="w-full sm:w-[180px]"
                aria-label="Lọc theo dịch vụ"
                value={service ?? 'all'}
                onChange={(v) =>
                  setParams({
                    service: v === 'all' ? undefined : v,
                    job: selectedJob && v !== 'all' && selectedJob.serviceTypeCode !== v ? undefined : jobId,
                  })
                }
                options={SERVICES}
              />
              <div key={q} className="w-full sm:w-[240px] sm:flex-1">
                <Input
                  size="large"
                  allowClear
                  defaultValue={q}
                  prefix={<SearchOutlined className="text-slate-400" />}
                  placeholder="Tìm tên hoặc email ứng viên"
                  onPressEnter={(e) => setParam('q', (e.target as HTMLInputElement).value.trim() || undefined)}
                  onChange={(e) => !e.target.value && q && setParam('q', undefined)}
                  aria-label="Tìm theo tên ứng viên"
                  className="!rounded-xl w-full"
                />
              </div>

              {filtered && (
                <Button
                  icon={<ClearOutlined />}
                  onClick={handleResetFilters}
                  className="!h-10 !rounded-xl border-dashed border-slate-300 text-slate-600 hover:!border-rose-400 hover:!text-rose-600 font-medium"
                >
                  Xóa bộ lọc
                </Button>
              )}
            </div>

            {/* View Mode Switch */}
            <div className="flex items-center justify-end shrink-0">
              <div
                role="radiogroup"
                aria-label="Kiểu hiển thị"
                className="inline-flex h-10 items-center rounded-xl bg-slate-100/90 p-1 border border-slate-200/60"
              >
              {(
                [
                  ['list', <UnorderedListOutlined key="l" />, 'Danh sách'],
                  ['board', <AppstoreOutlined key="b" />, 'Bảng giai đoạn'],
                ] as const
              ).map(([v, icon, label]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={view === v}
                  onClick={() => setParams({ view: v === 'board' ? 'board' : undefined }, true)}
                  className={`flex h-8 cursor-pointer items-center gap-2 rounded-lg border-0 px-3.5 text-[13px] font-medium transition-all ${
                    view === v
                      ? 'bg-white text-[#0284C7] shadow-2xs font-bold'
                      : 'bg-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {icon}
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

          {selectedJob?.serviceTypeCode === 'CV_SOURCING' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-solid border-teal-200 bg-teal-50/70 p-3.5">
              <div className="text-xs text-teal-950">
                <span className="block text-sm font-bold text-teal-900">Vị trí này thuộc dịch vụ CV Sourcing</span>
                <span>Hồ sơ được HR Connect sàng lọc và bàn giao; bạn phản hồi từng CV trong thời hạn xem xét.</span>
              </div>
              <Button
                size="small"
                className="font-medium !rounded-md"
                onClick={() => navigate(`/client/jobs/${selectedJob.jobId}/sourcing`)}
              >
                Xem tiến độ và phản hồi CV
              </Button>
            </div>
          )}

          {/* ── 3. Stage Pipeline Strip: Interactive Process Cards ── */}
          {view === 'list' && (
            <div
              role="radiogroup"
              aria-label="Lọc theo giai đoạn"
              className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7 rounded-2xl bg-slate-50/80 p-1.5 border border-slate-200/80"
            >
              {GROUPS.map((g, i) => {
                const n = counts[i].data;
                const selected = group === g.key;
                const needsAction = ACTION_GROUPS.includes(g.key) && (n ?? 0) > 0;
                const isPlaced = g.key === 'placed';
                const isClosed = g.key === 'closed';
                const cell = (
                  <button
                    key={g.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setParams({ stage: g.key === 'all' ? undefined : g.key, status: undefined })}
                    className={`group relative cursor-pointer rounded-xl border p-3 text-left transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0284C7] ${
                      selected
                        ? isPlaced
                          ? 'border-emerald-600 bg-emerald-50/40 shadow-sm ring-2 ring-emerald-600/20'
                          : isClosed
                            ? 'border-slate-400 bg-white shadow-sm ring-2 ring-slate-300/40'
                            : 'border-[#0284C7] bg-white shadow-sm ring-2 ring-[#0284C7]/20'
                        : needsAction
                          ? 'border-amber-300/80 bg-gradient-to-b from-amber-50/60 to-amber-50/20 hover:bg-white hover:border-slate-300'
                          : isClosed
                            ? 'border-dashed border-slate-200/90 bg-slate-100/50 hover:bg-white hover:border-slate-300'
                            : 'border-transparent bg-transparent hover:bg-white hover:border-slate-200 hover:shadow-2xs'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`text-xs ${
                          selected
                            ? isPlaced
                              ? 'font-bold text-emerald-700'
                              : isClosed
                                ? 'font-bold text-slate-700'
                                : 'font-bold text-[#0284C7]'
                            : isClosed
                              ? 'font-medium text-slate-500'
                              : 'font-medium text-slate-600'
                        }`}
                      >
                        {g.label}
                      </span>
                      {needsAction && (
                        <span className="flex h-2.5 w-2.5 items-center justify-center" aria-label="cần xử lý">
                          <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                        </span>
                      )}
                    </div>
                    <div
                      className={`mt-1.5 text-2xl font-black tabular-nums tracking-tight ${
                        selected
                          ? isPlaced
                            ? 'text-emerald-700'
                            : isClosed
                              ? 'text-slate-700'
                              : 'text-[#0284C7]'
                          : isClosed
                            ? 'text-slate-500'
                            : 'text-slate-900'
                      }`}
                    >
                      {counts[i].isLoading ? '–' : n ?? 0}
                    </div>
                  </button>
                );
                return isClosed ? (
                  <Tooltip key={g.key} title="Hồ sơ bị loại, không đạt phỏng vấn, từ chối offer, rút đơn hoặc đã nghỉ việc">
                    {cell}
                  </Tooltip>
                ) : (
                  cell
                );
              })}
            </div>
          )}

          {/* ── 3b. Sub-toolbar on "Tất cả" tab: stage grouping & server-side action filter ── */}
          {view === 'list' && group === 'all' && !exactStatus && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-solid px-3.5 py-2 transition-colors ${
                onlyUrgent
                  ? 'border-amber-300 bg-amber-50/70'
                  : 'border-slate-200/80 bg-slate-50/70'
              }`}
            >
              <span className={`text-xs font-medium ${onlyUrgent ? 'text-amber-900' : 'text-slate-600'}`}>
                {onlyUrgent
                  ? `Đang lọc ${totalActionCount} hồ sơ cần xử lý (Cần xem · Đã chọn · Offer) — đã ẩn Phỏng vấn, Đã đi làm và Dừng tuyển`
                  : groupByStage
                    ? 'Đang gom hồ sơ theo đủ 5 giai đoạn tuyển dụng (bấm vào từng thanh giai đoạn để đóng/mở)'
                    : 'Đang hiển thị danh sách phẳng theo thời gian cập nhật mới nhất'}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="small"
                  aria-pressed={groupByStage}
                  onClick={() => setGroupByStage((prev) => !prev)}
                  className={`!h-8 !rounded-lg text-xs font-semibold ${
                    groupByStage
                      ? '!border-[#0284C7] !bg-sky-50 !text-[#0284C7]'
                      : '!border-slate-200 !bg-white !text-slate-600'
                  }`}
                >
                  Gom theo giai đoạn
                </Button>
                <Button
                  size="small"
                  icon={<ThunderboltOutlined />}
                  aria-pressed={onlyUrgent}
                  onClick={() => {
                    setOnlyUrgent((prev) => !prev);
                    if (page !== 1) setParam('page', undefined);
                  }}
                  className={`!h-8 !rounded-lg text-xs font-semibold ${
                    onlyUrgent
                      ? '!border-amber-500 !bg-amber-500 !text-white hover:!bg-amber-600'
                      : '!border-slate-200 !bg-white !text-slate-700 hover:!border-amber-400 hover:!text-amber-700'
                  }`}
                >
                  Cần xử lý ({totalActionCount})
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* ── 4. Main Content: Board or Table ── */}
        {view === 'board' ? (
          <div className="overflow-x-auto px-5 pb-5" role="region" aria-label="Bảng ứng viên theo giai đoạn" tabIndex={0}>
            <div className="flex min-w-max gap-3.5 pt-1">
              {BOARD.map((b, i) => {
                const qy = boardQueries[i];
                const items = qy.data?.items ?? [];
                return (
                  <section
                    key={b.code}
                    aria-label={b.label}
                    className="flex w-[260px] shrink-0 flex-col rounded-2xl bg-slate-50/90 border border-slate-200/80 p-3"
                  >
                    <header className="mb-2.5 flex items-center justify-between px-1">
                      <span className="flex items-center gap-2 text-[13px] font-bold text-slate-800">
                        <span className={`h-2.5 w-2.5 rounded-full ${b.dot} shadow-2xs`} aria-hidden />
                        {b.label}
                      </span>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-bold tabular-nums text-slate-700 shadow-2xs border border-slate-200/60">
                        {qy.data?.total ?? 0}
                      </span>
                    </header>
                    {qy.isLoading ? (
                      <Skeleton active paragraph={{ rows: 2 }} title={false} className="px-1.5" />
                    ) : items.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-xs text-slate-400">
                        Chưa có ứng viên
                      </div>
                    ) : (
                      <ul className="m-0 list-none space-y-2.5 p-0">
                        {items.map((a) => (
                          <li key={a.applicationId}>
                            <button
                              type="button"
                              onClick={() => handleOpenCandidate(a.applicationId)}
                              className="client-soft-card group flex w-full cursor-pointer flex-col gap-2 rounded-xl border border-slate-200/90 bg-white p-3.5 text-left shadow-2xs transition-all duration-200 hover:border-[#0284C7]/50 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0284C7]"
                            >
                              <span className="flex items-center gap-2.5">
                                <Initials name={a.candidateName} size={32} />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-[13.5px] font-bold text-slate-900 group-hover:text-[#0284C7] transition-colors">
                                    {a.candidateName}
                                  </span>
                                  <span className="block truncate text-xs text-slate-500">{a.jobTitle}</span>
                                  {progressOf(a) && (
                                    <span className="mt-0.5 block truncate text-xs font-medium text-slate-600" title={progressOf(a) ?? undefined}>
                                      {progressOf(a)}
                                    </span>
                                  )}
                                </span>
                              </span>
                              <span className="flex items-center justify-between pt-1 border-t border-slate-100">
                                <Tooltip title="Điểm phù hợp do AI chấm">
                                  <span>
                                    <AiScore score={a.aiMatchScore} tier={a.aiMatchTier} status={a.aiStatus} compact />
                                  </span>
                                </Tooltip>
                                <span className="text-[11px] text-slate-400">{dayjs(a.updatedAt ?? a.appliedAt).fromNow()}</span>
                              </span>
                            </button>
                          </li>
                        ))}
                        {(qy.data?.total ?? 0) > items.length && (
                          <li>
                            <button
                              type="button"
                              onClick={() =>
                                setParams(
                                  {
                                    view: undefined,
                                    stage: GROUPS.find((g) => (g.statuses as readonly string[]).includes(b.code))?.key,
                                  },
                                  false
                                )
                              }
                              className="w-full cursor-pointer rounded-xl border border-slate-200/60 bg-white py-2 text-xs font-semibold text-[#0284C7] hover:bg-sky-50/50 shadow-2xs transition-all"
                            >
                              Xem tất cả {qy.data?.total}
                            </button>
                          </li>
                        )}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        ) : isGroupedAllView ? (
          visibleAccordionStages.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-[13.5px]">
              {onlyUrgent
                ? 'Không có hồ sơ nào đang cần bạn xử lý.'
                : !filtered
                  ? 'Chưa có hồ sơ nào. Hồ sơ sẽ xuất hiện khi ứng viên nộp vào tin của bạn.'
                  : 'Không có hồ sơ phù hợp bộ lọc.'}
            </div>
          ) : (
            <div className="space-y-3.5 px-5 pb-5">
              {visibleAccordionStages.map((stageKey) => {
                const stageIdx = STAGE_GROUP_ORDER.indexOf(stageKey);
                const qy = stageGroupQueries[stageIdx];
                const meta = STAGE_GROUPS[stageKey];
                const isExpanded = expandedStages.includes(stageKey);
                const rawStageItems = qy.data?.items ?? [];
                const stageItems = rawStageItems.filter(
                  (a) => stageMetaOf(a.status).key === stageKey && (!onlyUrgent || nextStepOf(a, now)?.urgent === true)
                );
                const stageTotal = onlyUrgent
                  ? stageItems.length
                  : q
                    ? (qy.data?.total ?? stageItems.length)
                    : (countByGroupKey[stageKey] ?? qy.data?.total ?? 0);
                if ((q || onlyUrgent) && isExpanded && !qy.isLoading && stageItems.length === 0) return null;

                return (
                  <section
                    key={stageKey}
                    aria-label={meta.groupHeading}
                    className="overflow-hidden rounded-xl border border-solid border-slate-200/90 bg-white shadow-2xs"
                  >
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 ${meta.groupHeaderClass} ${
                        isExpanded ? 'border-0 border-b border-solid' : ''
                      }`}
                    >
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => toggleStageExpanded(stageKey)}
                        className="flex flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-inherit"
                      >
                        {isExpanded ? (
                          <DownOutlined className="text-[11px] opacity-70" />
                        ) : (
                          <RightOutlined className="text-[11px] opacity-70" />
                        )}
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: meta.barColor }} />
                        <span className="text-[13px] font-bold">{meta.groupHeading}</span>
                        <span className="rounded-full border border-slate-200/70 bg-white/90 px-2 py-0.5 text-[11px] font-bold tabular-nums text-slate-700">
                          {stageTotal} hồ sơ
                        </span>
                        {!isExpanded && (
                          <span className="text-[11px] font-normal opacity-70">(bấm để mở)</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOnlyUrgent(false);
                          setParams({ stage: stageKey, status: undefined });
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-xs font-semibold text-[#0284C7] hover:underline"
                      >
                        <span>Xem tất cả {stageTotal}</span>
                        <ArrowRightOutlined className="text-[10px]" />
                      </button>
                    </div>

                    {isExpanded && (
                      qy.isError ? (
                        <div className="p-4">
                          <Alert type="error" showIcon message="Không tải được nhóm hồ sơ này" description={getApiErrorMessage(qy.error)} />
                        </div>
                      ) : qy.isLoading ? (
                        <div className="p-4">
                          <Skeleton active paragraph={{ rows: 2 }} title={false} />
                        </div>
                      ) : stageItems.length === 0 ? (
                        <div className="py-6 text-center text-xs text-slate-400">
                          Không có hồ sơ phù hợp trong giai đoạn này.
                        </div>
                      ) : (
                        <>
                          <Table<RecruitmentApplicationItem>
                            className="admin-soft-table"
                            scroll={{ x: 'max-content' }}
                            rowKey="applicationId"
                            columns={columns}
                            dataSource={stageItems}
                            loading={qy.isFetching}
                            pagination={false}
                            onRow={(r) => ({
                              onClick: () => handleOpenCandidate(r.applicationId),
                              onKeyDown: (e) => e.key === 'Enter' && handleOpenCandidate(r.applicationId),
                              tabIndex: 0,
                              className: 'cursor-pointer hover:bg-sky-50/40 transition-colors',
                            })}
                          />
                          {stageTotal > stageItems.length && (
                            <div className="flex items-center justify-between border-0 border-t border-solid border-slate-100 bg-slate-50/50 px-4 py-2 text-xs text-slate-500">
                              <span>
                                Đang hiển thị {stageItems.length}/{stageTotal} hồ sơ mới nhất
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setOnlyUrgent(false);
                                  setParams({ stage: stageKey, status: undefined });
                                }}
                                className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-semibold text-[#0284C7] hover:underline"
                              >
                                <span>Xem tất cả {stageTotal} hồ sơ trong giai đoạn này</span>
                                <ArrowRightOutlined className="text-[10px]" />
                              </button>
                            </div>
                          )}
                        </>
                      )
                    )}
                  </section>
                );
              })}
            </div>
          )
        ) : list.isError ? (
          <div className="p-5">
            <Alert type="error" showIcon message="Không tải được hồ sơ" description={getApiErrorMessage(list.error)} />
          </div>
        ) : (
          <Table<RecruitmentApplicationItem>
            className="admin-soft-table"
            scroll={{ x: 'max-content' }}
            rowKey="applicationId"
            columns={columns}
            dataSource={(list.data?.items ?? []).filter((a) => !onlyUrgent || nextStepOf(a, now)?.urgent === true)}
            loading={list.isFetching}
            onRow={(r) => ({
              onClick: () => handleOpenCandidate(r.applicationId),
              onKeyDown: (e) => e.key === 'Enter' && handleOpenCandidate(r.applicationId),
              tabIndex: 0,
              className: 'cursor-pointer hover:bg-sky-50/40 transition-colors',
            })}
            pagination={{
              itemRender: a11yItemRender,
              current: page,
              pageSize: PAGE_SIZE,
              total: list.data?.total ?? 0,
              showSizeChanger: false,
              hideOnSinglePage: true,
              onChange: (p) => setParam('page', String(p)),
            }}
            locale={{
              emptyText: (
                <div className="py-12 text-center text-slate-500 text-[13.5px]">
                  {onlyUrgent
                    ? 'Không có hồ sơ nào đang cần bạn xử lý.'
                    : !filtered
                      ? 'Chưa có hồ sơ nào. Hồ sơ sẽ xuất hiện khi ứng viên nộp vào tin của bạn.'
                      : 'Không có hồ sơ phù hợp bộ lọc.'}
                </div>
              ),
            }}
          />
        )}
      </Surface>

      {/* ── 5. Application Workbench Drawer ── */}
      <ApplicationWorkbench applicationId={activeAppId} audience="client" onClose={handleCloseCandidate} />
    </div>
  );
};

export default ClientCandidatesPage;
