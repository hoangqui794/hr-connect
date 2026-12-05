/**
 * @file ClientOverviewPage.tsx
 * @description Client Company Executive Overview — High-craft Enterprise Command Center.
 * Features:
 *  - Executive Studio Hero with ambient gradient & live hiring health pulse
 *  - Action Priority Center (Interactive cards for pending CVs, interviews, offers, and drafts)
 *  - 4 Executive KPI Cards with layered shadows and micro-metrics
 *  - Full Interactive Hiring Funnel with multi-tone gradient progression
 *  - Upcoming Interviews Schedule with calendar date-badge cards
 *  - Active Job Campaigns Showcase with visual application progress bars
 */
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton, Tooltip } from 'antd';
import {
  ArrowRightOutlined,
  CalendarOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  DollarCircleOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  InboxOutlined,
  PlusOutlined,
  RocketOutlined,
  RollbackOutlined,
  SafetyCertificateOutlined,
  SolutionOutlined,
  TeamOutlined,
  ThunderboltFilled,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import relativeTimePlugin from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/vi';
import { pipelineApi, screeningApi } from '@/services/api/hrApi';
import { financeApi } from '@/services/api/financeApi';
import { money } from '@/features/finance-mf05/financeLabels';
import { useMyJobs } from '@/features/jobs-mf01/useJobQueries';
import { useAuthStore } from '@/stores/authStore';
import { UserRole } from '@/types/roles';
import { JOB_STATUS, SERVICE_TYPE_LABEL, formatSalary, isDeadlineExpired, isDeadlineExpiringSoon, isUnpublishedAwaitingPayment } from '@/features/jobs-mf01/jobDisplay';
import type { ServiceTypeCode } from '@/types/api/jobs';

dayjs.extend(relativeTimePlugin);
dayjs.locale('vi');

const FONT = "font-['Be_Vietnam_Pro',system-ui,sans-serif]";

const FUNNEL = [
  { code: 'SUBMITTED', label: 'Mới nộp', color: 'from-sky-400 to-sky-500', bg: 'bg-slate-100 text-slate-700' },
  { code: 'SCREENING', label: 'Đang xem', color: 'from-sky-500 to-blue-500', bg: 'bg-slate-100 text-slate-700' },
  { code: 'SHORTLISTED', label: 'Đã chọn', color: 'from-blue-500 to-blue-600', bg: 'bg-slate-100 text-slate-700' },
  { code: 'INTERVIEW', label: 'Phỏng vấn', color: 'from-blue-600 to-indigo-600', bg: 'bg-slate-100 text-slate-700' },
  { code: 'OFFER_PENDING', label: 'Chờ offer', color: 'from-indigo-500 to-teal-500', bg: 'bg-slate-100 text-slate-700' },
  { code: 'OFFER_ACCEPTED', label: 'Nhận offer', color: 'from-teal-500 to-emerald-500', bg: 'bg-slate-100 text-slate-700' },
  { code: 'PLACED', label: 'Đã đi làm', color: 'from-emerald-500 to-emerald-600', bg: 'bg-emerald-50 text-emerald-700' },
] as const;

const INTERVIEW_TYPE_LABEL: Record<string, string> = { ONLINE: 'Trực tuyến', OFFLINE: 'Trực tiếp', PHONE: 'Điện thoại' };

/**
 * "Trực tuyến · link" or "Trực tiếp · địa điểm"; null when the interview has none of these.
 * A meeting link belongs to an online interview only; other types show their location.
 */
const interviewPlace = (iv: { interviewType: string | null; location: string | null; meetingLink: string | null }): string | null => {
  const type = iv.interviewType ? INTERVIEW_TYPE_LABEL[iv.interviewType] ?? iv.interviewType : null;
  const where = iv.interviewType === 'ONLINE' ? iv.meetingLink ?? iv.location : iv.location;
  const parts = [type, where].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
};

/** One money/commitment figure, styled like the KPI tiles above it. */
const CommitmentTile: React.FC<{
  title: string;
  icon: React.ReactNode;
  value: string;
  note: string;
  link: string;
  loading?: boolean;
  danger?: boolean;
  onClick: () => void;
}> = ({ title, icon, value, note, link, loading, danger, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-solid border-slate-200/90 bg-white p-5 text-left shadow-[0_2px_10px_rgba(15,23,42,0.02)] transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0284C7]"
  >
    <span className="flex w-full items-center justify-between">
      <span className="text-xs font-bold uppercase tracking-wider text-slate-500">{title}</span>
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-700 text-lg transition-transform group-hover:scale-105">
        {icon}
      </span>
    </span>
    <span className="my-3 block">
      <span className="text-2xl font-black tracking-tight text-slate-900 tabular-nums">
        {loading ? '…' : value}
      </span>
    </span>
    <span className="flex w-full items-center justify-between gap-2 border-0 border-t border-solid border-slate-100 pt-3 text-xs">
      <span className={danger ? 'font-semibold text-rose-700' : 'text-slate-500'}>{note}</span>
      <span className="shrink-0 font-semibold text-[#0284C7]">{link}</span>
    </span>
  </button>
);

export const ClientOverviewPage: React.FC = () => {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const canLoadClientJobs = useAuthStore(
    (s) => Boolean(s.hasAnyRole?.([UserRole.CLIENT])) && Boolean(s.hasPermission?.('job.view_own'))
  );
  const canViewCompanyApplications = useAuthStore(
    (s) =>
      Boolean(s.hasAnyRole?.([UserRole.ADMIN])) ||
      (Boolean(s.hasAnyRole?.([UserRole.CLIENT])) && Boolean(s.hasPermission?.('application.view_company'))) ||
      (Boolean(s.hasAnyRole?.([UserRole.INTERNAL_HR])) && Boolean(s.hasPermission?.('application.view')))
  );
  const canViewCompanyInterviews = useAuthStore(
    (s) =>
      Boolean(s.hasAnyRole?.([UserRole.ADMIN])) ||
      (Boolean(s.hasAnyRole?.([UserRole.CLIENT])) && Boolean(s.hasPermission?.('interview.view_company'))) ||
      (Boolean(s.hasAnyRole?.([UserRole.INTERNAL_HR])) && Boolean(s.hasPermission?.('application.view')))
  );
  const jobs = useMyJobs(undefined, canLoadClientJobs);

  // Funnel: one request grouped by status (C-07) instead of one per stage.
  const stageCounts = useQuery({
    queryKey: ['client-overview', 'stages'],
    queryFn: () => screeningApi.counts('status', {}, FUNNEL.map((f) => f.code)),
    enabled: canViewCompanyApplications,
  });
  const stagesLoading = stageCounts.isLoading;

  const list = jobs.data ?? [];
  const activeJobs = list.filter((j) => j.status === 'ACTIVE');

  const expiringUnpublishedJobs = React.useMemo(() => {
    const rows = jobs.data ?? [];
    return rows
      .filter((j) => isUnpublishedAwaitingPayment(j) && isDeadlineExpiringSoon(j.applicationDeadline, 1))
      .sort((a, b) => {
        const da = new Date(a.applicationDeadline ?? a.updatedAt).getTime();
        const db = new Date(b.applicationDeadline ?? b.updatedAt).getTime();
        return da - db;
      });
  }, [jobs.data]);

  const expiredNoticeJobs = React.useMemo(() => {
    const rows = jobs.data ?? [];
    const now = Date.now();
    const since = now - 30 * 24 * 60 * 60 * 1000;
    return rows
      .filter((j) => {
        const displayExp = j.expiresAt
          ? new Date(j.expiresAt).getTime() <= now && new Date(j.expiresAt).getTime() >= since
          : j.status === 'CLOSED' &&
            Boolean(j.statusReason?.toLowerCase().includes('hết hạn')) &&
            new Date(j.updatedAt).getTime() >= since;
        const deadlineExp =
          j.status !== 'CLOSED' &&
          j.status !== 'REJECTED' &&
          isDeadlineExpired(j.applicationDeadline);
        return displayExp || deadlineExp;
      })
      .sort((a, b) => {
        const da = new Date(a.expiresAt ?? a.applicationDeadline ?? a.updatedAt).getTime();
        const db = new Date(b.expiresAt ?? b.applicationDeadline ?? b.updatedAt).getTime();
        return db - da;
      });
  }, [jobs.data]);
  const draftCount = list.filter((j) => j.status === 'DRAFT').length;
  const rejectedCount = list.filter((j) => j.status === 'REJECTED').length;
  const needFix = draftCount + rejectedCount;
  const pendingReview = list.filter((j) => j.status === 'PENDING_REVIEW').length;
  const pendingAgreements = list.filter((j) => j.status === 'PENDING_AGREEMENT').length;

  const shownJobIds = activeJobs.slice(0, 6).map((j) => j.jobId);
  const jobCounts = useQuery({
    queryKey: ['client-overview', 'job-applications', shownJobIds.join(',')],
    queryFn: () => screeningApi.counts('job', {}, shownJobIds),
    enabled: canViewCompanyApplications && shownJobIds.length > 0,
  });
  const perJob = shownJobIds.map((id) => ({ data: jobCounts.data?.[id] ?? 0, isLoading: jobCounts.isLoading }));

  // "Sắp tới" = SCHEDULED and not in the past (a past SCHEDULED interview only lacks its result).
  // BE filters from now and sorts nearest first; an interview without a date is left out.
  const interviews = useQuery({
    queryKey: ['client-overview', 'interviews'],
    queryFn: async () =>
      (
        await pipelineApi.interviews({
          status: 'SCHEDULED',
          fromDate: new Date().toISOString(),
          sortDirection: 'ASC',
          page: 1,
          pageSize: 4,
        })
      ).items.filter((iv) => iv.scheduledAt),
    enabled: canViewCompanyInterviews,
  });

  const canLoadClientSummary = useAuthStore(
    (s) => Boolean(s.hasAnyRole?.([UserRole.CLIENT])) && Boolean(s.hasPermission?.('placement.confirm'))
  );

  const commitments = useQuery({
    queryKey: ['client-overview', 'commitments'],
    queryFn: () => financeApi.clientDashboardSummary(),
    enabled: canLoadClientSummary,
  });
  const c = commitments.data;

  const n = (code: (typeof FUNNEL)[number]['code']) => stageCounts.data?.[code] ?? 0;
  const totalCandidates = FUNNEL.reduce((acc, f) => acc + n(f.code), 0);
  const funnelMax = Math.max(1, ...FUNNEL.map((f) => n(f.code)));
  // Full display name: the last word alone turned "Demo Client" into "Client" (C-11).
  const firstName = (user?.name || '').trim() || 'Quý đối tác';

  const pendingCVCount = n('SUBMITTED') + n('SCREENING');
  const shortlistedCount = n('SHORTLISTED');
  const interviewCount = n('INTERVIEW');
  const offerCount = n('OFFER_PENDING') + n('OFFER_ACCEPTED');
  const passedScreeningCount = shortlistedCount + interviewCount + offerCount + n('PLACED');

  return (
    <div className={`${FONT} space-y-7 max-w-full animate-[admin-page-in_220ms_cubic-bezier(0.2,0.8,0.2,1)_both]`}>
      {/* ── 1. Executive Studio Hero Banner — Light SaaS Shell ───────── */}
      <section className="relative overflow-hidden rounded-2xl border border-[#DCE3EC] bg-gradient-to-br from-white via-white to-[#EEF6FB]/75 p-6 shadow-[0_1px_2px_rgba(8,37,60,0.04),0_12px_28px_-12px_rgba(8,37,60,0.08)] sm:p-7">
        <div className="relative z-10 flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="min-w-0 max-w-2xl flex-1">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#DCE3EC] bg-[#F4F7FA] px-3 py-1 text-xs font-semibold text-slate-600">
              <span className="h-2 w-2 rounded-full bg-teal-600" />
              <span>{dayjs().format('dddd, DD/MM/YYYY')}</span>
              <span className="text-slate-300">·</span>
              <span className="text-[#0369A1]">Cổng quản trị tuyển dụng</span>
            </div>

            <h1 className="m-0 mt-3 text-2xl font-extrabold leading-snug tracking-tight text-slate-900 sm:text-[26px]">
              Chào {firstName}, chúc một ngày tuyển dụng hiệu quả!
            </h1>

            <p className="m-0 mt-2 text-sm leading-relaxed text-slate-600">
              {jobs.isLoading || stagesLoading ? (
                'Đang đồng bộ nhịp thở dữ liệu tuyển dụng…'
              ) : (
                <>
                  Doanh nghiệp đang vận hành <b className="font-bold text-slate-900">{activeJobs.length} tin tuyển dụng</b> đang mở
                  {pendingReview > 0 ? `, ${pendingReview} tin đang chờ duyệt` : ''}. Có{' '}
                  <b className="font-bold text-[#0369A1]">{pendingCVCount} ứng viên mới</b> sẵn sàng để bạn đánh giá.
                </>
              )}
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => navigate('/client/jobs/create')}
                className="!h-10.5 !rounded-xl !border-0 !bg-[#0369A1] hover:!bg-[#075985] !px-5 text-sm font-semibold !text-white shadow-[0_1px_2px_rgba(3,105,161,0.3)] transition-colors active:scale-[0.98]"
              >
                Đăng tin tuyển dụng mới
              </Button>
              <Button
                onClick={() => navigate('/client/candidates')}
                className="!h-10.5 !rounded-xl !border !border-[#DCE3EC] !bg-white hover:!border-[#0369A1]/40 hover:!bg-[#EEF6FB] !px-4.5 text-sm font-semibold !text-slate-700 transition-colors active:scale-[0.98]"
              >
                Xem tất cả hồ sơ ({totalCandidates})
              </Button>
            </div>
          </div>

          {/* Mini Health Pulse Card */}
          <div className="flex shrink-0 flex-col gap-3 rounded-2xl border border-[#DCE3EC] bg-white p-4.5 shadow-[0_1px_2px_rgba(8,37,60,0.04)] lg:w-72">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <span className="flex items-center gap-1.5">
                <ThunderboltFilled className="text-[#0369A1]" /> Nhịp độ tuyển dụng
              </span>
              <span className="rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-700">
                {stageCounts.dataUpdatedAt ? `Cập nhật ${dayjs(stageCounts.dataUpdatedAt).format('HH:mm')}` : '—'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2.5 py-1 text-center">
              <div className="rounded-xl border border-[#DCE3EC] bg-[#F4F7FA] p-2.5">
                <div className="text-xl font-black text-slate-900 tabular-nums">{activeJobs.length}</div>
                <div className="text-[11px] font-medium text-slate-600">Tin mở</div>
              </div>
              <div className="rounded-xl border border-[#DCE3EC] bg-[#F4F7FA] p-2.5">
                <div className={`text-xl font-black tabular-nums ${pendingCVCount > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                  {pendingCVCount}
                </div>
                <div className="text-[11px] font-medium text-slate-600">CV chờ duyệt</div>
              </div>
              <div className="rounded-xl border border-[#DCE3EC] bg-[#F4F7FA] p-2.5">
                <div className="text-xl font-black text-[#0369A1] tabular-nums">{interviewCount}</div>
                <div className="text-[11px] font-medium text-slate-600">Phỏng vấn</div>
              </div>
            </div>

            <div className="text-xs leading-tight text-slate-500">
              {totalCandidates > 0
                ? `${passedScreeningCount}/${totalCandidates} hồ sơ đã qua vòng sàng lọc`
                : 'Chưa có hồ sơ để đánh giá'}
            </div>
          </div>
        </div>
      </section>

      {/* ── 1a. Thông báo tin chưa phát hành sắp hết hạn trước 1 ngày (Mẫu thẻ lịch hẹn / Meeting) ── */}
      {expiringUnpublishedJobs.length > 0 && (
        <section
          aria-label="Thông báo tin chưa phát hành sắp hết hạn"
          className="rounded-3xl border border-amber-200/80 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="m-0 text-base font-bold text-slate-900">
                Tin chờ phát hành sắp hết hạn nhận hồ sơ
              </h2>
              <span className="inline-flex h-5 items-center rounded-full bg-amber-50 px-2.5 text-[11px] font-bold text-amber-700 border border-amber-200/70">
                {expiringUnpublishedJobs.length} tin sắp hết hạn
              </span>
            </div>
            <Button
              type="link"
              className="!px-0 text-xs font-bold text-[#0284C7] hover:text-[#0369A1]"
              onClick={() => navigate('/client/jobs?status=PENDING_PAYMENT')}
            >
              Xem tin chờ thanh toán <ArrowRightOutlined className="text-xs" />
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {expiringUnpublishedJobs.slice(0, 6).map((job) => {
              const expDate = job.applicationDeadline;
              const isSourcing = job.serviceTypeCode === 'CV_SOURCING';
              const isToday = expDate ? dayjs(expDate).isSame(dayjs(), 'day') : false;
              const serviceLabel = job.serviceTypeCode
                ? SERVICE_TYPE_LABEL[job.serviceTypeCode as ServiceTypeCode]?.label
                : null;

              return (
                <div
                  key={job.jobId}
                  onClick={() => navigate(`/client/jobs?highlight=${job.jobId}&openPayment=true`)}
                  className="group flex cursor-pointer items-center gap-3.5 rounded-2xl border border-amber-200/70 bg-amber-50/40 p-3.5 transition-all hover:border-amber-300 hover:bg-amber-50/70 hover:shadow-2xs"
                >
                  {/* Date badge (giống mẫu thông báo cuộc meeting) */}
                  <div className="flex w-12 shrink-0 flex-col items-center rounded-xl border border-amber-200 bg-white py-1.5 shadow-2xs">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                      {expDate ? dayjs(expDate).format('MMM') : '—'}
                    </span>
                    <span className="text-lg font-black leading-tight text-slate-900">
                      {expDate ? dayjs(expDate).format('DD') : '—'}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-bold text-slate-900 group-hover:text-[#0284C7] transition-colors">
                        {job.title || 'Vị trí chưa đặt tên'}
                      </span>
                      <span className="shrink-0 rounded bg-amber-100/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 border border-amber-300/60">
                        {isSourcing ? 'Chờ đặt cọc' : 'Chờ phí gói'}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-600">
                      <span className="flex items-center gap-1 font-semibold text-amber-800 shrink-0">
                        <ClockCircleOutlined className="text-amber-600" />
                        {expDate ? dayjs(expDate).format('DD/MM/YYYY') : '—'}
                      </span>
                      <span>·</span>
                      <span className="truncate font-medium text-amber-700">
                        {isToday ? 'Hết hạn hôm nay' : 'Còn 1 ngày'}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-slate-500">
                      {serviceLabel ?? 'Tin tuyển dụng'} · Nhấn để {isSourcing ? 'đặt cọc ngay' : 'thanh toán ngay'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ── 1b. Thông báo tin tuyển dụng hết hạn (Mẫu thẻ lịch hẹn / Meeting) ── */}
      {expiredNoticeJobs.length > 0 && (
        <section
          aria-label="Thông báo tin tuyển dụng hết hạn"
          className="rounded-3xl border border-slate-200/90 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="m-0 text-base font-bold text-slate-900">
                Thông báo tin tuyển dụng hết hạn
              </h2>
              <span className="inline-flex h-5 items-center rounded-full bg-amber-50 px-2.5 text-[11px] font-bold text-amber-700 border border-amber-200/70">
                {expiredNoticeJobs.length} tin cần chú ý
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <Button
                size="small"
                type="primary"
                icon={<PlusOutlined />}
                className="!bg-[#0284C7] hover:!bg-[#0369A1] font-semibold !rounded-lg !border-0 text-white !h-8 px-3 text-xs"
                onClick={() => navigate('/client/jobs/create')}
              >
                Đăng tin mới
              </Button>
              <Button
                type="link"
                className="!px-0 text-xs font-bold text-[#0284C7] hover:text-[#0369A1]"
                onClick={() => navigate('/client/jobs')}
              >
                Xem tất cả <ArrowRightOutlined className="text-xs" />
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {expiredNoticeJobs.slice(0, 6).map((job) => {
              const isDisplayExp =
                (job.expiresAt && new Date(job.expiresAt).getTime() <= Date.now()) ||
                (job.status === 'CLOSED' && Boolean(job.statusReason?.toLowerCase().includes('hết hạn')));
              const expDate = isDisplayExp
                ? (job.expiresAt ?? job.updatedAt)
                : (job.applicationDeadline ?? job.expiresAt ?? job.updatedAt);
              const serviceLabel = job.serviceTypeCode
                ? SERVICE_TYPE_LABEL[job.serviceTypeCode as ServiceTypeCode]?.label
                : null;
              const statusLabel = JOB_STATUS[job.status]?.label ?? job.status;

              return (
                <div
                  key={job.jobId}
                  onClick={() => navigate(`/client/jobs?highlight=${job.jobId}&openDetail=true`)}
                  className="group flex cursor-pointer items-center gap-3.5 rounded-2xl border border-slate-100 bg-slate-50/80 p-3.5 transition-all hover:border-slate-200 hover:bg-slate-50 hover:shadow-2xs"
                >
                  {/* Date badge (giống mẫu thông báo cuộc meeting) */}
                  <div className="flex w-12 shrink-0 flex-col items-center rounded-xl border border-slate-200 bg-white py-1.5 shadow-2xs">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600">
                      {expDate ? dayjs(expDate).format('MMM') : '—'}
                    </span>
                    <span className="text-lg font-black leading-tight text-slate-900">
                      {expDate ? dayjs(expDate).format('DD') : '—'}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-bold text-slate-900 group-hover:text-[#0284C7] transition-colors">
                        {job.title || 'Vị trí chưa đặt tên'}
                      </span>
                      <span className="shrink-0 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 border border-rose-200/60">
                        {isDisplayExp ? 'Hết hạn hiển thị' : 'Quá hạn nộp'}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                      <span className="flex items-center gap-1 font-medium text-slate-700 shrink-0">
                        <ClockCircleOutlined className="text-rose-500" />
                        {expDate ? dayjs(expDate).format('DD/MM/YYYY') : '—'}
                      </span>
                      <span>·</span>
                      <span className="truncate">{serviceLabel ?? 'Tin tuyển dụng'}</span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-slate-500">
                      {statusLabel} · {job.location || 'Toàn quốc'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ── 2. Action Priority Center (Trung tâm xử lý khẩn cấp) ──────── */}
      <section aria-labelledby="action-center-title">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 id="action-center-title" className="m-0 text-base font-bold text-slate-900">
              Trung tâm xử lý khẩn cấp
            </h2>
            <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 border border-rose-200/60">
              Cần hành động
            </span>
          </div>
          <span className="text-xs text-slate-500">Ưu tiên xử lý để đảm bảo tốc độ tuyển dụng</span>
        </div>

        {jobs.isLoading || stagesLoading ? (
          <Skeleton active paragraph={{ rows: 2 }} />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {/* Action Card 1: Review CVs */}
            <div
              onClick={() => navigate('/client/candidates?stage=review')}
              className={`group flex cursor-pointer flex-col justify-between rounded-2xl border bg-white p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-sky-300 ${
                pendingCVCount > 0 ? 'border-slate-200/90 shadow-xs' : 'border-slate-200/60 opacity-85'
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-[#0284C7] text-base font-bold transition-transform group-hover:scale-105">
                    <InboxOutlined />
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums border ${
                      pendingCVCount > 0
                        ? 'bg-sky-50 text-[#0284C7] border-sky-100 font-bold'
                        : 'bg-slate-50 text-slate-500 border-slate-100'
                    }`}
                  >
                    {pendingCVCount} hồ sơ
                  </span>
                </div>
                <h3 className="m-0 mt-3.5 text-[15px] font-bold text-slate-900 group-hover:text-[#0284C7] transition-colors leading-snug">
                  Duyệt hồ sơ mới
                </h3>
                <p className="m-0 mt-1.5 text-xs text-slate-500 leading-relaxed">
                  Ứng viên vừa nộp hoặc do sourcing chuyển sang, cần xem và chọn lọc.
                </p>
              </div>
              <div className="mt-4 flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-3 text-xs font-semibold text-[#0284C7]">
                <span>Xem danh sách</span>
                <ArrowRightOutlined className="transition-transform group-hover:translate-x-1" />
              </div>
            </div>

            {/* Action Card 2: Schedule Interviews */}
            <div
              onClick={() => navigate('/client/candidates?stage=shortlisted')}
              className={`group flex cursor-pointer flex-col justify-between rounded-2xl border bg-white p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-sky-300 ${
                shortlistedCount > 0 ? 'border-slate-200/90 shadow-xs' : 'border-slate-200/60 opacity-85'
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-[#0284C7] text-base font-bold transition-transform group-hover:scale-105">
                    <CalendarOutlined />
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums border ${
                      shortlistedCount > 0
                        ? 'bg-sky-50 text-[#0284C7] border-sky-100 font-bold'
                        : 'bg-slate-50 text-slate-500 border-slate-100'
                    }`}
                  >
                    {shortlistedCount} ứng viên
                  </span>
                </div>
                <h3 className="m-0 mt-3.5 text-[15px] font-bold text-slate-900 group-hover:text-[#0284C7] transition-colors leading-snug">
                  Lên lịch phỏng vấn
                </h3>
                <p className="m-0 mt-1.5 text-xs text-slate-500 leading-relaxed">
                  Các ứng viên đã chọn (Shortlisted) đang chờ bạn xếp lịch gặp mặt.
                </p>
              </div>
              <div className="mt-4 flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-3 text-xs font-semibold text-[#0284C7]">
                <span>Lên lịch ngay</span>
                <ArrowRightOutlined className="transition-transform group-hover:translate-x-1" />
              </div>
            </div>

            {/* Action Card 3: Offer & Result */}
            <div
              onClick={() => navigate('/client/candidates?stage=offer')}
              className={`group flex cursor-pointer flex-col justify-between rounded-2xl border bg-white p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-sky-300 ${
                offerCount > 0 ? 'border-slate-200/90 shadow-xs' : 'border-slate-200/60 opacity-85'
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-[#0284C7] text-base font-bold transition-transform group-hover:scale-105">
                    <SolutionOutlined />
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums border ${
                      offerCount > 0
                        ? 'bg-sky-50 text-[#0284C7] border-sky-100 font-bold'
                        : 'bg-slate-50 text-slate-500 border-slate-100'
                    }`}
                  >
                    {offerCount} mục
                  </span>
                </div>
                <h3 className="m-0 mt-3.5 text-[15px] font-bold text-slate-900 group-hover:text-[#0284C7] transition-colors leading-snug">
                  Offer & ngày đi làm
                </h3>
                <p className="m-0 mt-1.5 text-xs text-slate-500 leading-relaxed">
                  {n('OFFER_PENDING')} offer chờ ứng viên trả lời · {n('OFFER_ACCEPTED')} ứng viên đã nhận offer cần bạn xác nhận ngày đi làm.
                </p>
              </div>
              <div className="mt-4 flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-3 text-xs font-semibold text-[#0284C7]">
                <span>Xem offer</span>
                <ArrowRightOutlined className="transition-transform group-hover:translate-x-1" />
              </div>
            </div>

            {/* Action Card 4: Agreements or Fixes */}
            <div
              onClick={() =>
                pendingAgreements > 0
                  ? navigate('/client/agreements')
                  : rejectedCount > 0
                  ? navigate('/client/jobs?status=REJECTED')
                  : draftCount > 0
                  ? navigate('/client/jobs?status=DRAFT')
                  : navigate('/client/jobs')
              }
              className={`group flex cursor-pointer flex-col justify-between rounded-2xl border bg-white p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-sky-300 ${
                pendingAgreements > 0 || needFix > 0 ? 'border-slate-200/90 shadow-xs' : 'border-slate-200/60 opacity-85'
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-[#0284C7] text-base font-bold transition-transform group-hover:scale-105">
                    <FileTextOutlined />
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums border ${
                      pendingAgreements > 0 || needFix > 0
                        ? 'bg-sky-50 text-[#0284C7] border-sky-100 font-bold'
                        : 'bg-slate-50 text-slate-500 border-slate-100'
                    }`}
                  >
                    {pendingAgreements + needFix} tin
                  </span>
                </div>
                <h3 className="m-0 mt-3.5 text-[15px] font-bold text-slate-900 group-hover:text-[#0284C7] transition-colors leading-snug">
                  {pendingAgreements > 0 ? 'Ký thỏa thuận dịch vụ' : 'Tin nháp & hoàn thiện'}
                </h3>
                <p className="m-0 mt-1.5 text-xs text-slate-500 leading-relaxed">
                  {pendingAgreements > 0
                    ? 'Có hợp đồng cần bạn kiểm tra và ký kết để mở tin tuyển dụng.'
                    : needFix > 0
                    ? `${rejectedCount} tin bị từ chối cần sửa · ${draftCount} tin nháp chưa gửi duyệt.`
                    : 'Các tin nháp hoặc tin bị yêu cầu sửa đổi cần gửi lại duyệt.'}
                </p>
              </div>
              <div className="mt-4 flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-3 text-xs font-semibold text-[#0284C7]">
                <span>Xử lý ngay</span>
                <ArrowRightOutlined className="transition-transform group-hover:translate-x-1" />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ── 3. Executive KPI Tiles ────────────────────────────────────── */}
      <section aria-labelledby="kpi-title" className="space-y-3">
        <h2 id="kpi-title" className="sr-only">
          Chỉ số hiệu suất chính
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {/* KPI 1 */}
          <div
            onClick={() => navigate('/client/jobs?status=ACTIVE')}
            className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.02)] transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Tin đang tuyển</span>
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-700 text-lg transition-transform group-hover:scale-105">
                <RocketOutlined />
              </span>
            </div>
            <div className="my-3">
              <span className="text-3xl font-black tracking-tight text-slate-900 tabular-nums">
                {jobs.isLoading ? <Skeleton.Input active size="small" /> : activeJobs.length}
              </span>
            </div>
            <div className="flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-3 text-xs text-slate-500">
              <span>{list.length} tin tổng cộng</span>
              <span className="font-semibold text-[#0284C7]">Quản lý →</span>
            </div>
          </div>

          {/* KPI 2 */}
          <div
            onClick={() => navigate('/client/candidates?stage=review')}
            className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.02)] transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Hồ sơ mới chờ xem</span>
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-700 text-lg transition-transform group-hover:scale-105">
                <InboxOutlined />
              </span>
            </div>
            <div className="my-3">
              <span className="text-3xl font-black tracking-tight text-slate-900 tabular-nums">
                {stagesLoading ? <Skeleton.Input active size="small" /> : pendingCVCount}
              </span>
            </div>
            <div className="flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-3 text-xs text-slate-500">
              <span>{n('SUBMITTED')} mới nộp hoàn toàn</span>
              <span className="font-semibold text-[#0284C7]">Xem ngay →</span>
            </div>
          </div>

          {/* KPI 3 */}
          <div
            onClick={() => navigate('/client/candidates?status=INTERVIEW')}
            className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.02)] transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Đang phỏng vấn</span>
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-700 text-lg transition-transform group-hover:scale-105">
                <CalendarOutlined />
              </span>
            </div>
            <div className="my-3">
              <span className="text-3xl font-black tracking-tight text-slate-900 tabular-nums">
                {stagesLoading ? <Skeleton.Input active size="small" /> : n('INTERVIEW')}
              </span>
            </div>
            <div className="flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-3 text-xs text-slate-500">
              <span>Lịch hẹn & chờ kết quả</span>
              <span className="font-semibold text-[#0284C7]">Chi tiết →</span>
            </div>
          </div>

          {/* KPI 4 */}
          <div
            onClick={() => navigate('/client/warranty')}
            className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.02)] transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Tuyển thành công</span>
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 text-lg transition-transform group-hover:scale-105">
                <CheckCircleFilled />
              </span>
            </div>
            <div className="my-3">
              <span className="text-3xl font-black tracking-tight text-emerald-700 tabular-nums">
                {stagesLoading ? <Skeleton.Input active size="small" /> : n('PLACED')}
              </span>
            </div>
            <div className="flex items-center justify-between border-0 border-t border-solid border-slate-100 pt-3 text-xs text-slate-500">
              <span>Ứng viên đã onboard</span>
              <span className="font-semibold text-emerald-700">Bảo hành →</span>
            </div>
          </div>
        </div>
      </section>

      {/* ── 3b. Money & commitments (GET /client/dashboard/summary) ──── */}
      <section aria-labelledby="commitments-title" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="commitments-title" className="m-0 text-base font-bold text-slate-900">
            Tiền & cam kết
          </h2>
          <span className="text-xs text-slate-500">Số liệu của doanh nghiệp bạn, cập nhật khi mở trang</span>
        </div>
        {commitments.isError ? (
          <div className="rounded-2xl border border-slate-200/90 bg-white p-4 text-sm text-slate-500">
            Chưa tải được số liệu tiền và cam kết. Vui lòng tải lại trang.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <CommitmentTile
              title="Phí cần thanh toán"
              icon={<DollarCircleOutlined />}
              loading={commitments.isLoading}
              value={c ? money(c.pendingFeesAmount, c.currencyCode) : '—'}
              note={
                !c
                  ? '—'
                  : c.pendingFeesCount === 0
                  ? 'Không có khoản phí chờ thanh toán'
                  : c.overdueFeesCount > 0
                  ? `${c.overdueFeesCount} khoản quá hạn · ${money(c.overdueFeesAmount, c.currencyCode)}`
                  : c.nextFeeDueDate
                  ? `${c.pendingFeesCount} khoản · hạn gần nhất ${dayjs(c.nextFeeDueDate).format('DD/MM/YYYY')}`
                  : `${c.pendingFeesCount} khoản`
              }
              danger={Boolean(c && c.overdueFeesCount > 0)}
              link="Công nợ →"
              onClick={() => navigate('/client/billing')}
            />
            <CommitmentTile
              title="HR Connect hoàn cho bạn"
              icon={<RollbackOutlined />}
              loading={commitments.isLoading}
              value={c ? money(c.refundsOwedAmount, c.currencyCode) : '—'}
              note={!c ? '—' : c.refundsOwedCount === 0 ? 'Không có khoản hoàn đang chờ' : `${c.refundsOwedCount} khoản đang chờ chuyển`}
              link="Công nợ →"
              onClick={() => navigate('/client/billing')}
            />
            <CommitmentTile
              title="CV Sourcing chờ phản hồi"
              icon={<FileTextOutlined />}
              loading={commitments.isLoading}
              value={c ? String(c.sourcingPendingReviewCount) : '—'}
              note={
                !c
                  ? '—'
                  : c.sourcingNearestReviewDueAt
                  ? `Hạn phản hồi gần nhất ${dayjs(c.sourcingNearestReviewDueAt).format('DD/MM HH:mm')}`
                  : 'Không có CV chờ phản hồi'
              }
              danger={Boolean(c?.sourcingNearestReviewDueAt && dayjs(c.sourcingNearestReviewDueAt).diff(dayjs(), 'hour') < 24)}
              link="Xem CV →"
              onClick={() => navigate('/client/candidates?service=CV_SOURCING')}
            />
            <CommitmentTile
              title="Bảo hành & suất thay thế"
              icon={<SafetyCertificateOutlined />}
              loading={commitments.isLoading}
              value={c ? String(c.warrantiesEndingSoonCount) : '—'}
              note={
                c
                  ? `bảo hành kết thúc trong ${c.warrantyWithinDays} ngày · ${c.openReplacementSlotsCount} suất thay thế đang mở`
                  : '—'
              }
              link="Bảo hành →"
              onClick={() => navigate('/client/warranty')}
            />
          </div>
        )}
      </section>

      {/* ── 4. Funnel & Upcoming Interviews ──────────────────────────── */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Phễu ứng viên (7 cols) */}
        <section className="rounded-3xl border border-slate-200/90 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)] lg:col-span-7">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="m-0 text-base font-bold text-slate-900">Phân bổ hồ sơ theo giai đoạn</h2>
                <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-[#0284C7] border border-sky-100">
                  Toàn bộ chiến dịch
                </span>
              </div>
              <p className="m-0 mt-1 text-xs text-slate-500">
                Phân bổ {totalCandidates} hồ sơ qua các giai đoạn từ tiếp nhận đến tiếp nhận việc làm.
              </p>
            </div>
            <Button
              type="link"
              className="!px-0 text-xs font-bold text-[#0284C7] hover:text-[#0369A1]"
              onClick={() => navigate('/client/candidates')}
            >
              Mở bảng giai đoạn <ArrowRightOutlined className="text-xs" />
            </Button>
          </div>

          {stagesLoading ? (
            <Skeleton active paragraph={{ rows: 7 }} />
          ) : (
            <div className="space-y-3" aria-label="Biểu đồ phễu ứng viên">
              {FUNNEL.map((f, i) => {
                const value = n(f.code);
                const widthPercent = value === 0 ? 0 : Math.max(8, Math.round((value / funnelMax) * 100));
                const sharePercent = totalCandidates > 0 ? Math.round((value / totalCandidates) * 100) : 0;

                return (
                  <button
                    key={f.code}
                    type="button"
                    onClick={() => navigate(`/client/candidates?status=${f.code}`)}
                    className="group relative flex w-full cursor-pointer items-center justify-between rounded-xl border border-transparent p-2 text-left transition-all hover:border-slate-200 hover:bg-slate-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/30"
                  >
                    <div className="flex w-32 shrink-0 items-center gap-2">
                      <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-bold ${f.bg}`}>
                        {f.label}
                      </span>
                    </div>

                    <div className="mx-3 flex-1">
                      <div className="h-3 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r ${f.color} transition-all duration-500`}
                          style={{ width: `${widthPercent}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex w-24 shrink-0 items-center justify-end gap-2 text-right">
                      <span className="text-xs text-slate-400 font-medium">{sharePercent}%</span>
                      <span className="text-sm font-bold tabular-nums text-slate-900 group-hover:text-[#0284C7]">
                        {value}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Lịch phỏng vấn sắp tới (5 cols) */}
        <section className="rounded-3xl border border-slate-200/90 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)] lg:col-span-5">
          <div className="mb-5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="m-0 text-base font-bold text-slate-900">Lịch phỏng vấn sắp tới</h2>
              <span className="inline-flex h-5 items-center rounded-full bg-purple-50 px-2 text-[11px] font-bold text-purple-700">
                {interviews.data?.length ?? 0} buổi
              </span>
            </div>
            <Button
              type="link"
              className="!px-0 text-xs font-bold text-[#0284C7] hover:text-[#0369A1]"
              onClick={() => navigate('/client/interviews-offers')}
            >
              Lịch đầy đủ <ArrowRightOutlined className="text-xs" />
            </Button>
          </div>

          {interviews.isLoading ? (
            <Skeleton active paragraph={{ rows: 4 }} />
          ) : (interviews.data ?? []).length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-slate-400 shadow-sm text-xl mb-3">
                <CalendarOutlined />
              </div>
              <p className="m-0 text-sm font-semibold text-slate-800">Chưa có lịch phỏng vấn nào sắp diễn ra</p>
              <p className="m-0 mt-1 max-w-xs text-xs text-slate-500">
                Hãy duyệt hồ sơ ở trạng thái “Đã chọn” và tiến hành lên lịch phỏng vấn đầu tiên.
              </p>
              <Button
                size="small"
                type="primary"
                className="mt-4 !bg-[#0284C7] hover:!bg-[#0369A1] font-semibold !rounded-lg !border-0 text-white"
                onClick={() => navigate('/client/candidates?stage=shortlisted')}
              >
                Chọn ứng viên phỏng vấn
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {interviews.data!.map((iv) => (
                <div
                  key={iv.interviewId}
                  onClick={() => navigate(`/client/interviews-offers?tab=interviews&interview=${iv.interviewId}`)}
                  className="group flex cursor-pointer items-center gap-3.5 rounded-2xl border border-slate-100 bg-slate-50/80 p-3.5 transition-all hover:border-slate-200 hover:bg-slate-50 hover:shadow-2xs"
                >
                  {/* Date badge */}
                  <div className="flex w-12 shrink-0 flex-col items-center rounded-xl border border-slate-200 bg-white py-1.5 shadow-2xs">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7]">
                      {iv.scheduledAt ? dayjs(iv.scheduledAt).format('MMM') : '—'}
                    </span>
                    <span className="text-lg font-black leading-tight text-slate-900">
                      {iv.scheduledAt ? dayjs(iv.scheduledAt).format('DD') : '—'}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-bold text-slate-900 group-hover:text-[#0284C7] transition-colors">
                        {iv.candidateName}
                      </span>
                      <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-bold text-[#0284C7]">
                        Vòng {iv.interviewRound}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                      <span className="flex items-center gap-1 font-medium text-slate-700">
                        <ClockCircleOutlined className="text-[#0284C7]" />
                        {iv.scheduledAt ? dayjs(iv.scheduledAt).format('HH:mm') : ''}
                      </span>
                      <span>·</span>
                      <span className="truncate">{iv.jobTitle}</span>
                    </div>
                    {interviewPlace(iv) && (
                      <div className="mt-0.5 truncate text-xs text-slate-500" title={interviewPlace(iv) ?? undefined}>
                        {interviewPlace(iv)}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* ── 5. Active Jobs Showcase ──────────────────────────────────── */}
      <section aria-labelledby="active-jobs-title" className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 id="active-jobs-title" className="m-0 text-base font-bold text-slate-900">
                Chiến dịch tuyển dụng đang mở
              </h2>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                {activeJobs.length} vị trí
              </span>
            </div>
            <p className="m-0 mt-0.5 text-xs text-slate-500">
              Các vị trí đang trực tiếp tiếp nhận hồ sơ và triển khai sourcing từ đối tác
            </p>
          </div>
          <Button
            type="link"
            className="!px-0 text-xs font-bold text-[#0284C7] hover:text-[#0369A1]"
            onClick={() => navigate('/client/jobs')}
          >
            Tất cả chiến dịch ({list.length}) <ArrowRightOutlined className="text-xs" />
          </Button>
        </div>

        {jobs.isLoading ? (
          <Skeleton active paragraph={{ rows: 3 }} />
        ) : activeJobs.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-10 text-center shadow-2xs">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 text-2xl text-[#0284C7] mb-3">
              <RocketOutlined />
            </div>
            <h3 className="m-0 text-base font-bold text-slate-900">Chưa có vị trí tuyển dụng nào đang mở</h3>
            <p className="m-0 mt-1.5 text-xs text-slate-500 max-w-sm mx-auto">
              Đăng tin tuyển dụng mới để tiếp cận mạng lưới ứng viên chất lượng cao cùng dịch vụ tuyển dụng theo kết quả chuyên sâu.
            </p>
            <Button
              type="primary"
              className="mt-4 !h-10 !rounded-xl !border-0 !bg-[#0369A1] hover:!bg-[#075985] px-5 font-bold text-white shadow-sm shadow-sky-500/20 transition-all active:scale-[0.98]"
              icon={<PlusOutlined />}
              onClick={() => navigate('/client/jobs/create')}
            >
              Tạo vị trí tuyển dụng đầu tiên
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {activeJobs.slice(0, 6).map((job, i) => {
              const count = perJob[i]?.data ?? 0;
              const serviceInfo = job.serviceTypeCode ? SERVICE_TYPE_LABEL[job.serviceTypeCode as ServiceTypeCode] : null;

              return (
                <div
                  key={job.jobId}
                  onClick={() => navigate(`/client/candidates?job=${job.jobId}`)}
                  className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] transition-all duration-200 hover:-translate-y-1 hover:border-slate-300 hover:shadow-md"
                >
                  <div>
                    {/* Top tags */}
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      {serviceInfo ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 border border-slate-200/80">
                          {serviceInfo.label}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-md bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-500 border border-slate-200/80">
                          Tiêu chuẩn
                        </span>
                      )}
                      <span className="text-[11px] text-slate-400 font-medium">
                        Cần {job.quantity || 1} nhân sự
                      </span>
                    </div>

                    {/* Job Title */}
                    <h3 className="line-clamp-2 text-base font-bold leading-snug text-slate-900 group-hover:text-[#0284C7] transition-colors m-0">
                      {job.title || 'Vị trí chưa đặt tên'}
                    </h3>

                    {/* Salary & Location */}
                    <div className="mt-2.5 space-y-1.5">
                      <div>
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700 border border-emerald-200/70">
                          <DollarCircleOutlined className="text-emerald-600 text-xs" />
                          <span>{formatSalary(job)}</span>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-slate-500">
                        <EnvironmentOutlined className="text-slate-400" />
                        <span className="truncate">{job.location || 'Toàn quốc / Chưa rõ'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Progress bar and counter */}
                  <div className="mt-4 border-0 border-t border-solid border-slate-100 pt-3">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="flex items-center gap-1.5 font-medium text-slate-700">
                        <TeamOutlined className="text-[#0284C7]" />
                        <b className="tabular-nums font-bold text-slate-900">
                          {perJob[i]?.isLoading ? '…' : count}
                        </b>{' '}
                        hồ sơ đã nhận
                      </span>
                      <span className="text-[11px] font-semibold text-[#0284C7] group-hover:underline">
                        Xem hồ sơ →
                      </span>
                    </div>
                    {/* Only a job with a real application cap has a meaningful progress bar. */}
                    {job.maxApplications ? (
                      <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-[#0284C7] transition-all duration-300"
                          style={{ width: `${Math.min(100, Math.round((count / job.maxApplications) * 100))}%` }}
                        />
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

export default ClientOverviewPage;
