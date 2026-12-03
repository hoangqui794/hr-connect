/**
 * @file AffiliatePages.tsx
 * @description MF-02 branch B for the Affiliate: overview (profile + performance), refer a candidate
 * (new candidate with a PDF, or one from the library with an existing CV), submission history with
 * consent status and resend, candidate library and attributions. Screens follow the 03/11 mockup.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import {
  Alert,
  App as AntApp,
  Button,
  Drawer,
  Form,
  Input,
  Modal,
  Pagination,
  Result,
  Segmented,
  Select,
  Skeleton,
  Table,
  Tooltip,
  Upload,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  EyeOutlined,
  FilePdfOutlined,
  InboxOutlined,
  MailOutlined,
  SearchOutlined,
  SendOutlined,
  UserAddOutlined,
  ArrowLeftOutlined,
  BankOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CalendarOutlined,
  EnvironmentOutlined,
  RightOutlined,
  TeamOutlined,
  TrophyOutlined,
  CloseCircleOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  FileDoneOutlined,
  IdcardOutlined,
  SafetyCertificateOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { UploadCloud, Building2, MapPin, DollarSign, ExternalLink, Briefcase, AlertTriangle } from 'lucide-react';
import dayjs from 'dayjs';
import relativeTimePlugin from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/vi';
import { affiliateApi } from '@/services/api/mf02Api';
import { jobsApi } from '@/services/api/jobsApi';
import { financeApi } from '@/services/api/financeApi';
import { matchesSearch } from '@/utils/searchMatch';
import { CommissionEstimateCard, commissionEstimateApi, formatEstimate } from './CommissionEstimateCard';
import { getApiError, getApiErrorMessage } from '@/services/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { UserRole } from '@/types/roles';
import type { AffiliateAttribution, AffiliateSubmission } from '@/types/api/mf02';
import { Initials, StatusDot, Surface } from '@/features/admin-console/ui';
import { ATTRIBUTION_STATUS, MAX_CV_MB, cvFileError, fileSize, submissionStatus } from './mf02Labels';
import { useOpenSignedUrl } from './CandidatePages';
import { salaryText, jobHref } from '@/features/landing/components/SiteParts';
import { AffiliatePageHeader, AffiliateSectionHeading, StatusChip, AffiliateStatCard } from './affiliate/AffiliateUi';
import { replacementCountdownText } from '@/features/finance-mf05/financeLabels';
import { isValidVietnamPhoneNumber, VIETNAM_PHONE_VALIDATION_MESSAGE } from '@/constants/phoneValidation';

dayjs.extend(relativeTimePlugin);
dayjs.locale('vi');

const keys = {
  profile: ['aff-profile'] as const,
  performance: ['aff-performance'] as const,
  submissions: ['aff-submissions'] as const,
  library: ['aff-library'] as const,
};

const vnd = (v: number) => `${v.toLocaleString('vi-VN', { maximumFractionDigits: 0 })} đ`;

const SERVICE_LABEL: Record<string, string> = {
  HEADHUNT_COD: 'Tuyển qua Affiliate',
  CV_SOURCING: 'Mua CV',
  CV_APPLICATION: 'Đăng tin',
};
const serviceLabel = (code?: string | null) => (code ? SERVICE_LABEL[code] ?? code : '—');

const EMPLOYMENT_LABEL: Record<string, string> = {
  FULL_TIME: 'Toàn thời gian',
  PART_TIME: 'Bán thời gian',
  CONTRACT: 'Hợp đồng',
  INTERNSHIP: 'Thực tập',
  FREELANCE: 'Freelance',
};

const WORK_MODE_LABEL: Record<string, string> = {
  ONSITE: 'Tại văn phòng',
  HYBRID: 'Linh hoạt (Hybrid)',
  REMOTE: 'Làm việc từ xa',
};

const experienceLabel = (min?: number | null, max?: number | null): string | null => {
  if (min != null && max != null && max > min) return `${min}–${max} năm KN`;
  if (min != null && min > 0) return `Từ ${min} năm KN`;
  if (max != null && max > 0) return `Đến ${max} năm KN`;
  if (min === 0) return 'Không yêu cầu KN';
  return null;
};

const fmt = (v?: string | null) => (v ? dayjs(v).format('HH:mm DD/MM/YYYY') : '—');

// ─── Overview ───────────────────────────────────────────────────────────────

/** What the dashboard shows instead of the numbers while the account is not active. */
const ACCOUNT_STATES: Record<string, { label: string; mark: string; icon: string; title: string; body: string; cta: string; ctaHref: string }> = {
  PENDING: {
    label: 'Chờ duyệt',
    mark: '…',
    icon: 'bg-amber-50 text-amber-800 border border-amber-200/60',
    title: 'Hồ sơ đang chờ Admin duyệt',
    body: 'Trong lúc chờ, bạn có thể xem việc làm, cập nhật hồ sơ và tài khoản ngân hàng. Chức năng giới thiệu ứng viên mở sau khi hồ sơ được duyệt.',
    cta: 'Cập nhật hồ sơ',
    ctaHref: '/affiliate/profile',
  },
  REJECTED: {
    label: 'Chưa được duyệt',
    mark: '!',
    icon: 'bg-rose-50 text-rose-800 border border-rose-200/60',
    title: 'Hồ sơ Affiliate chưa được duyệt',
    body: 'Bạn có thể bổ sung thông tin hồ sơ rồi liên hệ HR Connect để được xem lại.',
    cta: 'Cập nhật hồ sơ',
    ctaHref: '/affiliate/profile',
  },
  SUSPENDED: {
    label: 'Bị khóa',
    mark: '×',
    icon: 'bg-slate-100 text-slate-700 border border-slate-200/60',
    title: 'Tài khoản Affiliate đang bị khóa',
    body: 'Bạn chưa giới thiệu được ứng viên mới. Hoa hồng chưa đủ điều kiện được tạm giữ; khoản đã đủ điều kiện vẫn được chi trả.',
    cta: 'Xem hoa hồng',
    ctaHref: '/affiliate/commissions',
  },
};

export const AffiliateHomePage: React.FC = () => {
  const navigate = useNavigate();
  const [opportunitySearch, setOpportunitySearch] = useState('');
  const isAffiliate = useAuthStore((s) => s.hasAnyRole([UserRole.AFFILIATE]));
  const canViewOwnSubmissions = useAuthStore(
    (s) => s.hasAnyRole([UserRole.AFFILIATE]) && s.hasPermission('submission.view_own')
  );
  const canViewOwnCommissions = useAuthStore(
    (s) => s.hasAnyRole([UserRole.AFFILIATE]) && s.hasPermission('commission.view_own')
  );
  const canViewJobs = useAuthStore((s) => s.hasPermission('job.view'));
  const profile = useQuery({
    queryKey: keys.profile,
    queryFn: () => affiliateApi.profile(),
    enabled: isAffiliate,
  });
  const perf = useQuery({
    queryKey: keys.performance,
    queryFn: () => affiliateApi.performance(),
    enabled: isAffiliate,
  });
  const pending = useQuery({
    queryKey: [...keys.submissions, 'count', 'PENDING_CONSENT'],
    queryFn: async () => (await affiliateApi.submissions({ status: 'PENDING_CONSENT', page: 1, pageSize: 1 })).totalCount,
    enabled: canViewOwnSubmissions,
  });
  const recent = useQuery({
    queryKey: [...keys.submissions, 'recent'],
    queryFn: async () => (await affiliateApi.submissions({ page: 1, pageSize: 5 })).items,
    enabled: canViewOwnSubmissions,
  });
  // One page of up to 100 (the API maximum) is enough for the money totals on this page.
  const commissions = useQuery({
    queryKey: ['mf05-my-commissions'],
    queryFn: () => financeApi.commissions({ page: 1, pageSize: 100 }),
    enabled: canViewOwnCommissions,
  });
  const opportunities = useQuery({
    queryKey: ['aff-jobs', 'dashboard'],
    queryFn: async () => (await jobsApi.search({ page: 1, pageSize: 5 })).items,
    enabled: canViewJobs,
  });
  const estimates = useQueries({
    queries: (opportunities.data ?? []).map((job) => ({
      queryKey: ['affiliate-commission-estimate', job.jobId],
      queryFn: () => commissionEstimateApi.get(job.jobId),
      enabled: isAffiliate,
      staleTime: 5 * 60_000,
    })),
  });
  const verified = profile.data?.status === 'ACTIVE' || Boolean(profile.data?.verifiedAt);
  const p = perf.data;
  const accountState = profile.data ? ACCOUNT_STATES[profile.data.status] : undefined;
  const items = useMemo(() => commissions.data?.items ?? [], [commissions.data?.items]);
  const openReplacements = useMemo(() => {
    const seen = new Set<string>();
    return items.filter((c) => {
      if (
        c.status !== 'CANCELLED' ||
        c.warrantyStatus !== 'VOIDED' ||
        c.replacementSlotStatus !== 'OPEN' ||
        !c.jobId
      ) {
        return false;
      }
      const key = c.replacementSlotId ?? c.jobId;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [items]);
  const sum = (statuses: string[]) => items.filter((c) => statuses.includes(c.status)).reduce((t, c) => t + c.amount, 0);
  const loading = (q: { isLoading: boolean }, v: React.ReactNode) => (q.isLoading ? <Skeleton.Input active size="small" /> : v);

  const kpis = [
    { label: 'Lượt giới thiệu', value: loading(perf, p?.totalSubmissions ?? 0), note: pending.data ? `${pending.data} đang chờ ứng viên xác nhận` : 'Tổng hồ sơ bạn đã gửi', money: false },
    { label: 'Ứng viên đi làm', value: loading(perf, p?.totalPlacements ?? 0), note: `Tỉ lệ giới thiệu → đi làm ${Math.round((p?.submissionToHireRate ?? 0) * 100)}%`, money: false },
    { label: 'Hoa hồng đang chờ', value: loading(commissions, vnd(sum(['IN_WARRANTY', 'EARNED', 'PAYABLE']))), note: 'Trong bảo hành, đủ điều kiện hoặc chờ chi', money: true },
    { label: 'Đã nhận', value: loading(commissions, vnd(sum(['PAID']))), note: 'Tổng hoa hồng đã chi', money: true, paid: true },
  ];

  const stages = [
    { label: 'Chờ xác nhận', n: pending.data ?? 0 },
    { label: 'Được chọn', n: p?.totalShortlisted ?? 0 },
    { label: 'Phỏng vấn', n: p?.totalInterviews ?? 0 },
    { label: 'Đi làm', n: p?.totalPlacements ?? 0 },
  ];

  const todos = (recent.data ?? []).slice(0, 4);

  if (profile.data && accountState) {
    const account = profile.data;
    return (
      <section className="mx-auto mt-6 max-w-[560px] rounded-lg border border-solid border-gray-200 bg-white p-8 text-center">
        <span aria-hidden className={`inline-flex h-14 w-14 items-center justify-center rounded-full text-2xl font-bold ${accountState.icon}`}>{accountState.mark}</span>
        <h1 className="m-0 mb-2 mt-4 text-[22px] font-bold text-gray-900">{accountState.title}</h1>
        <p className="mx-auto m-0 max-w-[440px] leading-relaxed text-gray-600">{accountState.body}</p>
        <dl className="m-0 mt-5 space-y-2 border-0 border-t border-solid border-slate-100 pt-4 text-left text-[13px]">
          <div className="flex justify-between gap-3"><dt className="text-gray-500">Tài khoản</dt><dd className="m-0 break-all">{account.email}</dd></div>
          {account.createdAt && <div className="flex justify-between gap-3"><dt className="text-gray-500">Gửi đăng ký</dt><dd className="m-0 tabular-nums">{fmt(account.createdAt)}</dd></div>}
          <div className="flex justify-between gap-3"><dt className="text-gray-500">Trạng thái</dt><dd className="m-0 font-semibold">{accountState.label}</dd></div>
        </dl>
        <div className="mt-5 flex flex-wrap justify-center gap-2.5">
          <Button type="primary" size="large" className="!bg-[#0369A1] !border-0 text-white font-semibold shadow-md shadow-sky-500/20" onClick={() => navigate(accountState.ctaHref)}>{accountState.cta}</Button>
          <Button size="large" onClick={() => navigate('/affiliate/jobs')}>Xem việc làm</Button>
        </div>
      </section>
    );
  }

  return (
    <div className="affiliate-dashboard space-y-5">
      <AffiliatePageHeader
        title="Tổng quan"
        description="Chào mừng bạn trở lại! Cùng tạo thêm nhiều cơ hội việc làm chất lượng nhé."
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {kpis.map((k) => (
          <section key={k.label} className="rounded-xl border border-solid border-slate-200/80 bg-white p-4 shadow-sm">
            <div className="text-[13px] text-slate-600">{k.label}</div>
            <div className={`mt-1 text-lg font-bold tabular-nums sm:text-2xl ${k.paid ? 'text-emerald-700' : k.money ? 'text-emerald-600 font-extrabold' : 'text-slate-900'}`}>{k.value}</div>
            <div className="mt-0.5 text-xs text-slate-500">{k.note}</div>
          </section>
        ))}
      </div>

      {openReplacements.length > 0 && (
        <section
          aria-labelledby="aff-replacements"
          className="rounded-xl border border-solid border-amber-300 bg-amber-50/90 p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
                <AlertTriangle className="h-4 w-4" aria-hidden />
              </span>
              <div>
                <h2 id="aff-replacements" className="m-0 text-[15px] font-bold text-amber-950">
                  Cần giới thiệu ứng viên thay thế ({openReplacements.length} vị trí)
                </h2>
                <p className="m-0 mt-0.5 text-xs text-amber-900/90">
                  Ứng viên trước đó đã nghỉ trong thời gian bảo hành và suất thay thế đang mở. Hãy giới thiệu ứng viên mới trước hạn nhé.
                </p>
              </div>
            </div>
            <Button
              type="link"
              className="!h-auto !px-0 !text-xs !font-semibold !text-[#C2410C]"
              onClick={() => navigate('/affiliate/commissions?tab=cancelled')}
            >
              Xem tại Hoa hồng
            </Button>
          </div>

          <ul className="m-0 mt-3 list-none space-y-2 p-0">
            {openReplacements.map((c) => {
              const countdown = replacementCountdownText(c.replacementExpiresAt);
              const expiryLabel =
                c.replacementExpiresAt && countdown
                  ? `${countdown} · hạn ${dayjs(c.replacementExpiresAt).format('DD/MM/YYYY')}`
                  : 'Suất thay thế đang mở';
              return (
                <li
                  key={c.replacementSlotId ?? c.commissionId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-solid border-amber-200/90 bg-white px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{c.jobTitle ?? 'Vị trí cần tuyển thay thế'}</div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      Ứng viên nghỉ bảo hành: <strong className="font-medium text-slate-800">{c.candidateName ?? '—'}</strong> ·{' '}
                      <span className="font-medium text-amber-800">{expiryLabel}</span>
                    </div>
                  </div>
                  <Button
                    type="primary"
                    disabled={!verified}
                    className="!min-h-[36px] !rounded-lg !border-0 !bg-[#C2410C] !px-3.5 !text-xs !font-semibold !text-white hover:!bg-[#9A3412] disabled:!opacity-50"
                    onClick={() => navigate(`/affiliate/submit-candidate?job=${c.jobId}`)}
                  >
                    Giới thiệu thay thế
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <section aria-labelledby="aff-todo" className="rounded-lg border border-solid border-gray-200 bg-white">
          <div className="flex items-baseline justify-between border-0 border-b border-solid border-slate-100 px-4 py-3.5">
            <h2 id="aff-todo" className="m-0 text-[15px] font-bold text-gray-900">Lượt giới thiệu gần đây</h2>
            <Button type="link" className="!h-auto !px-0 !text-[13px] !font-semibold" onClick={() => navigate('/affiliate/submissions')}>Xem tất cả</Button>
          </div>
          {recent.isLoading ? (
            <div className="p-4"><Skeleton active paragraph={{ rows: 3 }} /></div>
          ) : todos.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <div className="font-semibold text-gray-900">Bạn chưa giới thiệu ứng viên nào</div>
              <p className="m-0 mt-1 text-sm text-gray-600">Chọn một job đang mở và gửi ứng viên phù hợp.</p>
              <Button className="affiliate-cta mt-3" type="primary" onClick={() => navigate('/affiliate/jobs')}>Xem việc làm</Button>
            </div>
          ) : (
            <ul className="m-0 list-none p-0">
              {todos.map((s) => {
                const st = submissionStatus(s.status);
                return (
                  <li key={s.submissionId} className="flex items-center gap-3 border-0 border-b border-solid border-slate-100 px-4 py-3 last:border-b-0">
                    <StatusDot tone={st.tone}><span className="sr-only">{st.label}</span></StatusDot>
                    <button
                      type="button"
                      className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left"
                      onClick={() => navigate(`/affiliate/submissions/${s.submissionId}`)}
                    >
                      <span className="block truncate font-semibold text-gray-900">{s.candidateName}</span>
                      <span className="block truncate text-[13px] text-gray-600">{s.jobTitle}</span>
                    </button>
                    <span className="shrink-0 text-right">
                      <span className="block text-[13px] text-gray-800">{st.label}</span>
                      <span className="block text-xs text-gray-500">{dayjs(s.submittedAt).fromNow()}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="aff-pipe" className="rounded-lg border border-solid border-gray-200 bg-white">
          <div className="flex items-baseline justify-between border-0 border-b border-solid border-slate-100 px-4 py-3.5">
            <h2 id="aff-pipe" className="m-0 text-[15px] font-bold text-gray-900">Ứng viên bạn giới thiệu đang ở đâu</h2>
            <Button type="link" className="!h-auto !px-0 !text-[13px] !font-semibold" onClick={() => navigate('/affiliate/performance')}>Hiệu suất</Button>
          </div>
          <div className="grid grid-cols-4 gap-2 p-4 text-center">
            {stages.map((s) => (
              <div key={s.label} className="rounded-lg bg-slate-50 border border-slate-100 px-1 py-3">
                <div className="text-xl font-bold tabular-nums text-[#0369A1]">{perf.isLoading ? '…' : s.n}</div>
                <div className="text-xs text-slate-600">{s.label}</div>
              </div>
            ))}
          </div>
          {pending.data ? (
            <div className="mx-4 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-solid border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5">
              <span className="text-[13px] text-amber-900 font-medium">{pending.data} lượt đang chờ ứng viên xác nhận qua email.</span>
              <Button size="small" className="!border-amber-300 !text-amber-900 hover:!bg-amber-100" onClick={() => navigate('/affiliate/submissions?status=PENDING_CONSENT')}>Nhắc xác nhận</Button>
            </div>
          ) : null}
        </section>
      </div>

      <section aria-labelledby="aff-jobs" className="rounded-lg border border-solid border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-0 border-b border-solid border-slate-100 px-4 py-3.5">
          <h2 id="aff-jobs" className="m-0 text-[15px] font-bold text-gray-900">Việc làm mới mở cho Affiliate</h2>
          <div className="flex flex-wrap items-center gap-3">
            <Input
              allowClear
              prefix={<SearchOutlined className="text-slate-400" />}
              placeholder="Tìm vị trí, doanh nghiệp, địa điểm..."
              aria-label="Tìm kiếm việc làm mới mở"
              value={opportunitySearch}
              onChange={(e) => setOpportunitySearch(e.target.value)}
              className="w-full sm:w-[260px]"
            />
            <Button type="link" className="!h-auto !px-0 !text-[13px] !font-semibold" onClick={() => navigate('/affiliate/jobs')}>Xem tất cả</Button>
          </div>
        </div>
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse">
            <thead>
              <tr className="text-left text-xs text-gray-500">
                <th className="px-4 py-2.5 font-medium">Vị trí</th>
                <th className="px-4 py-2.5 font-medium">Dịch vụ</th>
                <th className="px-4 py-2.5 font-medium">Hoa hồng ước tính</th>
                <th className="px-4 py-2.5 font-medium">Hạn nhận hồ sơ</th>
                <th className="px-4 py-2.5"><span className="sr-only">Thao tác</span></th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const allRows = (opportunities.data ?? []).map((job, i) => ({ job, estimateQuery: estimates[i] }));
                const hasFilter = opportunitySearch.trim().length > 0;
                const filteredRows = hasFilter
                  ? allRows.filter(({ job }) =>
                      matchesSearch(opportunitySearch, job.title, job.companyName, job.location, serviceLabel(job.serviceTypeCode))
                    )
                  : allRows;
                if (opportunities.isLoading) {
                  return <tr><td colSpan={5} className="px-4 py-4"><Skeleton active paragraph={{ rows: 2 }} /></td></tr>;
                }
                if (filteredRows.length === 0) {
                  return (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-sm text-gray-600">
                        {hasFilter ? (
                          <div>
                            <div>Không tìm thấy việc làm phù hợp.</div>
                            <Button className="mt-2.5" size="small" onClick={() => setOpportunitySearch('')}>Xóa từ khóa tìm kiếm</Button>
                          </div>
                        ) : (
                          'Chưa có việc làm nào mở cho Affiliate.'
                        )}
                      </td>
                    </tr>
                  );
                }
                return filteredRows.map(({ job, estimateQuery }) => {
                  const est = estimateQuery?.data;
                  return (
                    <tr key={job.jobId} className="border-0 border-t border-solid border-slate-100">
                      <td className="px-4 py-3">
                        <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-gray-900 hover:text-sky-800" onClick={() => navigate(`/affiliate/jobs/${job.jobId}`)}>{job.title}</button>
                        <div className="text-[13px] text-gray-600">{job.companyName || 'Doanh nghiệp tuyển dụng'}{job.location ? ` · ${job.location}` : ''}</div>
                      </td>
                      <td className="px-4 py-3 text-[13px]">{serviceLabel(job.serviceTypeCode)}</td>
                      <td className="px-4 py-3 font-extrabold tabular-nums text-[#059669]">
                        {estimateQuery?.isLoading ? <Skeleton.Input active size="small" /> : (est && formatEstimate(est)) || '—'}
                      </td>
                      <td className="px-4 py-3 text-[13px] text-gray-600">{job.applicationDeadline ? dayjs(job.applicationDeadline).format('DD/MM/YYYY') : '—'}</td>
                      <td className="px-4 py-3 text-right">
                        <Button type="primary" disabled={!verified} className="!bg-[#0369A1] hover:bg-[#075985] !border-0 text-white font-semibold shadow-sm shadow-sky-500/20" onClick={() => navigate(`/affiliate/submit-candidate?job=${job.jobId}`)}>Giới thiệu</Button>
                      </td>
                    </tr>
                  );
                });
              })()}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

// ─── Refer a candidate ──────────────────────────────────────────────────────

type SubmitForm = { jobId: string; mode: 'new' | 'library'; fullName?: string; email?: string; phone?: string; candidateId?: string; cvId?: string; note?: string };

export type AffiliateSubmitErrorKind =
  | 'own_already_submitted'
  | 'own_client_owned'
  | 'client_owned'
  | 'already_submitted'
  | 'identity_mismatch'
  | 'generic';

export interface ClassifiedAffiliateSubmitError {
  kind: AffiliateSubmitErrorKind;
  message: string;
  existingSubmissionId?: string;
  existingSubmissionStatus?: string;
  ownershipDays?: number;
}

/** Classifies Affiliate submission errors by backend errorCode/message/details so self-duplicates never show a dispute CTA. */
export const classifyAffiliateSubmitError = (error: unknown): ClassifiedAffiliateSubmitError => {
  const apiErr = getApiError(error);
  const code = apiErr.code?.toUpperCase() ?? '';
  const message = apiErr.message;
  const details = (error as { response?: { data?: { details?: Record<string, unknown> } } })?.response?.data?.details;

  const isOwnSubmission = details?.isOwnSubmission === true;
  const existingSubmissionId =
    typeof details?.existingSubmissionId === 'string' && details.existingSubmissionId.trim()
      ? details.existingSubmissionId.trim()
      : undefined;
  const existingSubmissionStatus =
    typeof details?.existingSubmissionStatus === 'string' ? details.existingSubmissionStatus : undefined;
  const ownershipDays =
    typeof details?.ownershipDays === 'number' && Number.isFinite(details.ownershipDays)
      ? details.ownershipDays
      : undefined;

  if (
    code === 'CANDIDATE_OWNED_BY_CLIENT' ||
    message.includes('thời hạn được doanh nghiệp này ưu tiên') ||
    message.includes('giới thiệu ứng viên này cho doanh nghiệp này')
  ) {
    if (isOwnSubmission || message.includes('Bạn đã giới thiệu ứng viên này cho doanh nghiệp này')) {
      return {
        kind: 'own_client_owned',
        message,
        ...(existingSubmissionId ? { existingSubmissionId } : {}),
        ...(ownershipDays != null ? { ownershipDays } : {}),
      };
    }

    return {
      kind: 'client_owned',
      message,
      ...(ownershipDays != null ? { ownershipDays } : {}),
    };
  }

  if (
    code === 'CANDIDATE_ALREADY_SUBMITTED' ||
    message.includes('đã được nộp vào công việc này') ||
    message.includes('đang chờ xác nhận cho công việc này') ||
    message.includes('Bạn đã giới thiệu ứng viên này vào vị trí này')
  ) {
    if (isOwnSubmission || message.includes('Bạn đã giới thiệu ứng viên này vào vị trí này')) {
      return {
        kind: 'own_already_submitted',
        message,
        ...(existingSubmissionId ? { existingSubmissionId } : {}),
        ...(existingSubmissionStatus ? { existingSubmissionStatus } : {}),
      };
    }

    return { kind: 'already_submitted', message };
  }

  if (
    message.includes('không khớp') ||
    message.includes('thuộc về hai ứng viên') ||
    message.includes('đã thuộc một Candidate khác') ||
    message.includes('đã tồn tại') ||
    message.includes('đã có trong hệ thống') ||
    message.includes('trùng khớp')
  ) {
    return { kind: 'identity_mismatch', message };
  }

  return { kind: 'generic', message };
};

export const AffiliateSubmitPage: React.FC = () => {
  const { message } = AntApp.useApp();
  const errorBannerRef = React.useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [form] = Form.useForm<SubmitForm>();
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [presetCvRejected, setPresetCvRejected] = useState(false);
  const [librarySearch, setLibrarySearch] = useState('');
  const [jobSearch, setJobSearch] = useState('');
  const [changingJob, setChangingJob] = useState(false);
  const [previewJobId, setPreviewJobId] = useState<string | null>(null);
  const mode = Form.useWatch('mode', form) ?? 'new';
  const candidateId = Form.useWatch('candidateId', form);
  const jobId = Form.useWatch('jobId', form);

  const jobs = useQuery({ queryKey: ['aff-jobs'], queryFn: () => jobsApi.search({ page: 1, pageSize: 100 }) });
  const selectedJobDetail = useQuery({
    queryKey: ['aff-job-detail', jobId],
    queryFn: () => jobsApi.getById(jobId!),
    enabled: Boolean(jobId),
    staleTime: 60_000,
  });
  const previewJobDetail = useQuery({
    queryKey: ['aff-job-detail', previewJobId],
    queryFn: () => jobsApi.getById(previewJobId!),
    enabled: Boolean(previewJobId),
    staleTime: 60_000,
  });
  const library = useQuery({
    queryKey: [...keys.library, 'picker', librarySearch],
    queryFn: () => affiliateApi.library({ search: librarySearch || undefined, page: 1, pageSize: 20 }),
    enabled: mode === 'library',
  });
  const libraryDetail = useQuery({
    queryKey: [...keys.library, 'detail', candidateId],
    queryFn: () => affiliateApi.libraryDetail(candidateId!),
    enabled: mode === 'library' && Boolean(candidateId),
  });

  useEffect(() => {
    const presetJob = searchParams.get('job');
    const presetCandidate = searchParams.get('candidate');
    const presetCv = searchParams.get('cv');
    form.setFieldsValue({
      mode: presetCandidate ? 'library' : 'new',
      ...(presetJob ? { jobId: presetJob } : {}),
      ...(presetCandidate ? { candidateId: presetCandidate } : {}),
      ...(presetCv ? { cvId: presetCv } : {}),
    });
    if (presetJob) {
      setChangingJob(false);
    }
  }, [searchParams, form]);

  useEffect(() => {
    const presetCv = searchParams.get('cv');
    if (!presetCv || !libraryDetail.data) return;
    const selectedCv = libraryDetail.data.cvs.find((cv) => cv.cvId === presetCv && cv.status === 'ACTIVE');
    if (selectedCv) form.setFieldValue('cvId', presetCv);
    else {
      form.setFieldValue('cvId', undefined);
      setPresetCvRejected(true);
    }
  }, [searchParams, libraryDetail.data, form]);

  const selectedJob = useMemo(() => jobs.data?.items.find((j) => j.jobId === jobId), [jobs.data, jobId]);
  const fullJob = selectedJobDetail.data ?? selectedJob;
  const drawerJob = useMemo(
    () => previewJobDetail.data ?? jobs.data?.items.find((j) => j.jobId === previewJobId),
    [previewJobDetail.data, jobs.data, previewJobId]
  );
  const visibleJobs = useMemo(() => {
    const query = jobSearch.trim();
    return (jobs.data?.items ?? []).filter(
      (job) => !query || matchesSearch(query, job.title, job.companyName, job.location)
    );
  }, [jobs.data, jobSearch]);
  const showJobPicker = !selectedJob || changingJob;
  const handleSelectJob = (nextJobId: string) => {
    if (submit.isPending) return;
    form.setFieldValue('jobId', nextJobId);
    setChangingJob(false);
    setJobSearch('');
  };

  // A preset job the affiliate cannot refer into (service-type rules) is not in the list: say so.
  const [presetRejected, setPresetRejected] = useState(false);
  useEffect(() => {
    if (jobs.data && jobId && !jobs.data.items.some((j) => j.jobId === jobId)) {
      setPresetRejected(true);
      form.setFieldValue('jobId', undefined);
    }
  }, [jobs.data, jobId, form]);

  const submit = useMutation({
    mutationFn: (v: SubmitForm) =>
      affiliateApi.submit(
        v.jobId,
        v.mode === 'library'
          ? { candidateId: v.candidateId!, cvId: v.cvId!, note: v.note?.trim() || undefined }
          : { fullName: v.fullName!.trim(), email: v.email!.trim(), phone: v.phone?.trim() || undefined, file: file!, note: v.note?.trim() || undefined }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.submissions });
      queryClient.invalidateQueries({ queryKey: keys.library });
    },
    onError: (err) => {
      message.error(getApiErrorMessage(err));
      window.requestAnimationFrame(() => {
        errorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    },
  });

  const submittedId = submit.isSuccess ? submit.data.data.submissionId : undefined;
  const initialStatus = submit.isSuccess ? submit.data.data.status : undefined;

  const liveSubmission = useQuery({
    queryKey: [...keys.submissions, 'detail', submittedId],
    queryFn: () => affiliateApi.submissionDetail(submittedId!),
    enabled: Boolean(submittedId),
    refetchInterval: (query) => {
      const st = query.state.data?.status ?? initialStatus;
      return st && WAITING_STATUSES.includes(st) ? 2500 : false;
    },
  });

  const liveStatus = liveSubmission.data?.status ?? initialStatus;

  useEffect(() => {
    if (!submittedId || !liveStatus || WAITING_STATUSES.includes(liveStatus)) return;
    void queryClient.invalidateQueries({ queryKey: keys.submissions });
    void queryClient.invalidateQueries({ queryKey: ['aff-attributions'] });
    void queryClient.invalidateQueries({ queryKey: ['aff-referrals'] });
  }, [submittedId, liveStatus, queryClient]);

  if (submit.isSuccess) {
    const d = submit.data.data;
    const live = liveSubmission.data;
    const status = live?.status ?? d.status;
    const resetToAnother = () => {
      submit.reset();
      setFile(null);
      form.resetFields(['fullName', 'email', 'phone', 'candidateId', 'cvId', 'note']);
    };

    if (status === 'ACCEPTED') {
      return (
        <Surface className="mx-auto max-w-2xl p-6">
          <Result
            status="success"
            icon={<CheckCircleOutlined className="!text-emerald-600" />}
            title="Ứng viên đã đồng ý xác nhận!"
            subTitle={
              live
                ? `Hồ sơ của ${live.candidateName} cho vị trí "${live.jobTitle}" đã được chuyển vào quy trình tuyển dụng và kích hoạt quyền ghi nhận của bạn.`
                : 'Hồ sơ đã được chuyển vào quy trình tuyển dụng và quyền ghi nhận của bạn đã được kích hoạt.'
            }
            extra={[
              <Button key="detail" type="primary" onClick={() => navigate(`/affiliate/submissions/${d.submissionId}`)}>
                Xem chi tiết lượt giới thiệu
              </Button>,
              <Button key="list" onClick={() => navigate('/affiliate/submissions')}>
                Danh sách giới thiệu
              </Button>,
              <Button key="again" onClick={resetToAnother}>
                Giới thiệu người khác
              </Button>,
            ]}
          />
          {live && (
            <div className="mt-2 grid grid-cols-1 gap-2 rounded-xl border border-solid border-emerald-200 bg-emerald-50/50 p-4 text-xs sm:grid-cols-3">
              <div>
                <div className="text-slate-500">Ứng viên</div>
                <div className="mt-0.5 font-semibold text-slate-900">{live.candidateName}</div>
              </div>
              <div>
                <div className="text-slate-500">Vị trí</div>
                <div className="mt-0.5 font-semibold text-slate-900">{live.jobTitle}</div>
              </div>
              <div>
                <div className="text-slate-500">Xác nhận lúc</div>
                <div className="mt-0.5 font-semibold tabular-nums text-slate-900">{fmt(live.consentRespondedAt ?? live.updatedAt)}</div>
              </div>
            </div>
          )}
        </Surface>
      );
    }

    if (status === 'CONSENT_REJECTED' || status === 'CONSENT_EXPIRED' || status === 'BLOCKED_DUPLICATE') {
      const rejected = status === 'CONSENT_REJECTED';
      const expired = status === 'CONSENT_EXPIRED';
      return (
        <Surface className="mx-auto max-w-2xl p-6">
          <Result
            status="warning"
            icon={rejected ? <CloseCircleOutlined className="!text-rose-600" /> : <ClockCircleOutlined className="!text-amber-600" />}
            title={
              rejected
                ? 'Ứng viên đã từ chối xác nhận'
                : expired
                  ? 'Yêu cầu xác nhận đã hết hạn'
                  : 'Lượt giới thiệu bị chặn do trùng lặp'
            }
            subTitle={live?.reason || 'Hồ sơ này không thể tiếp tục quy trình ứng tuyển.'}
            extra={[
              <Button key="list" type="primary" onClick={() => navigate('/affiliate/submissions')}>
                Xem lượt giới thiệu
              </Button>,
              <Button key="again" onClick={resetToAnother}>
                Giới thiệu người khác
              </Button>,
            ]}
          />
        </Surface>
      );
    }

    return (
      <Surface className="mx-auto max-w-2xl p-6">
        <Result
          status="success"
          icon={<MailOutlined className="!text-[color:var(--console-accent)]" />}
          title={
            status === 'PENDING_IDENTITY_REVIEW'
              ? 'Đang chờ Admin xác minh định danh ứng viên'
              : d.emailDeliveryStatus === 'FAILED'
                ? 'Đã lưu hồ sơ, cần gửi lại email xác nhận'
                : 'Đã gửi yêu cầu xác nhận cho ứng viên'
          }
          subTitle={
            status === 'PENDING_IDENTITY_REVIEW'
              ? 'Ứng viên đã phản hồi nhưng phát hiện trùng khớp định danh cần Admin kiểm tra trước khi chuyển tiếp.'
              : `Lượt giới thiệu đang chờ ứng viên xác nhận${d.consentExpiresAt ? ` đến ${fmt(d.consentExpiresAt)}` : ''}. Quy trình ứng tuyển và quyền ghi nhận của bạn sẽ bắt đầu sau khi ứng viên đồng ý.`
          }
          extra={[
            <Button key="list" type="primary" onClick={() => navigate('/affiliate/submissions')}>
              Xem lượt giới thiệu
            </Button>,
            <Button key="again" onClick={resetToAnother}>
              Giới thiệu người khác
            </Button>,
          ]}
        />
        <div className="mb-3 flex justify-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-solid border-sky-200 bg-sky-50 px-3 py-1 text-xs font-medium text-sky-800">
            <span className="h-2 w-2 animate-pulse rounded-full bg-sky-500" />
            Đang theo dõi phản hồi từ ứng viên theo thời gian thực…
          </span>
        </div>
        {d.emailDeliveryStatus === 'FAILED' && (
          <Alert
            type="warning"
            showIcon
            message="Hồ sơ đã được lưu nhưng email chưa gửi được"
            description="Không nộp lại hồ sơ. Vào Lượt giới thiệu để gửi lại yêu cầu xác nhận."
            action={<Button onClick={() => navigate('/affiliate/submissions?status=PENDING_CONSENT')}>Gửi lại email</Button>}
          />
        )}
      </Surface>
    );
  }

  return (
    <div className="affiliate-submit-page">
      <AffiliatePageHeader
        title="Giới thiệu ứng viên"
        description="Chọn việc làm, nhập thông tin ứng viên rồi gửi. Ứng viên luôn được yêu cầu xác nhận qua email."
      />
      <Form<SubmitForm>
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={{ mode: 'new' }}
        onFinish={(v) => {
          if (v.mode === 'new' && !file) {
            setFileError('Đính kèm CV dạng PDF của ứng viên.');
            return;
          }
          submit.mutate(v);
        }}
        disabled={submit.isPending}
      >
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <div ref={errorBannerRef}>
            {submit.isError && (() => {
              const classified = classifyAffiliateSubmitError(submit.error);
              if (classified.kind === 'generic') {
                return (
                  <Alert
                    type="error"
                    showIcon
                    closable
                    onClose={() => submit.reset()}
                    message="Chưa gửi được hồ sơ"
                    description={classified.message}
                    className="rounded-xl border-rose-200 bg-rose-50/90 text-xs"
                  />
                );
              }

              const bannerConfig: Record<
                Exclude<AffiliateSubmitErrorKind, 'generic'>,
                {
                  tone: 'sky' | 'amber' | 'rose';
                  icon: React.ReactNode;
                  title: string;
                  tips: string[];
                }
              > = {
                own_already_submitted: {
                  tone: 'sky',
                  icon: <InfoCircleOutlined className="text-lg" />,
                  title: 'Bạn đã giới thiệu ứng viên này vào vị trí này rồi',
                  tips:
                    classified.existingSubmissionStatus === 'PENDING_CONSENT'
                      ? [
                          'Lượt giới thiệu trước đó của bạn hiện đang chờ ứng viên xác nhận qua email — không cần nộp lại.',
                          'Mở chi tiết lượt giới thiệu để kiểm tra thời hạn xác nhận hoặc gửi lại email nếu ứng viên chưa nhận được.',
                        ]
                      : [
                          'Ứng viên này đã có lượt giới thiệu trước đó do chính bạn gửi vào vị trí này.',
                          'Mở chi tiết lượt giới thiệu để theo dõi tiến độ sàng lọc và phỏng vấn.',
                        ],
                },
                own_client_owned: {
                  tone: 'amber',
                  icon: <ClockCircleOutlined className="text-lg" />,
                  title: 'Bạn đã giới thiệu ứng viên này cho doanh nghiệp này trước đó',
                  tips: [
                    `Bạn đã nộp ứng viên này cho cùng doanh nghiệp trong vòng ${classified.ownershipDays ?? 30} ngày qua, nên tạm thời không thể nộp thêm vào vị trí khác của cùng doanh nghiệp.`,
                    'Bạn có thể theo dõi lượt giới thiệu hiện có, hoặc chọn việc làm của doanh nghiệp khác cho ứng viên này.',
                  ],
                },
                client_owned: {
                  tone: 'amber',
                  icon: <ClockCircleOutlined className="text-lg" />,
                  title: 'Ứng viên đang trong thời hạn ưu tiên của doanh nghiệp',
                  tips: [
                    'Doanh nghiệp này đã nhận hồ sơ của ứng viên trong thời hạn ưu tiên xử lý (mặc định 30 ngày), nên tạm thời không thể giới thiệu lại vào các vị trí khác của cùng doanh nghiệp.',
                    'Bạn vẫn có thể giới thiệu ứng viên này sang việc làm của doanh nghiệp khác, hoặc đợi hết thời hạn ưu tiên.',
                  ],
                },
                already_submitted: {
                  tone: 'rose',
                  icon: <ExclamationCircleOutlined className="text-lg" />,
                  title: 'Ứng viên đã được giới thiệu vào vị trí này',
                  tips: [
                    'Mỗi ứng viên chỉ có một lượt giới thiệu hợp lệ cho cùng một tin tuyển dụng nhằm bảo vệ quyền ghi nhận nguồn đầu tiên.',
                    'Nếu bạn là người giới thiệu hợp lệ đầu tiên và có bằng chứng đồng ý từ ứng viên, hãy gửi yêu cầu tại mục Khiếu nại.',
                  ],
                },
                identity_mismatch: {
                  tone: 'rose',
                  icon: <ExclamationCircleOutlined className="text-lg" />,
                  title: 'Email và số điện thoại không khớp hồ sơ ứng viên',
                  tips: [
                    'Nếu bạn đã từng lưu hồ sơ ứng viên này trước đây, hãy chuyển sang chế độ “Chọn từ kho của tôi” để gửi nhanh chóng.',
                    'Mỗi ứng viên được định danh duy nhất bởi Email và Số điện thoại. Vui lòng kiểm tra lại để đảm bảo hai thông tin thuộc về cùng một người.',
                  ],
                },
              };

              const toneStyles: Record<
                'sky' | 'amber' | 'rose',
                {
                  container: string;
                  iconBox: string;
                  title: string;
                  message: string;
                  tipsBox: string;
                }
              > = {
                sky: {
                  container: 'border-sky-200 bg-sky-50/90',
                  iconBox: 'border-sky-200 bg-sky-100 text-sky-700',
                  title: 'text-sky-950',
                  message: 'text-sky-900',
                  tipsBox: 'border-sky-200/80',
                },
                amber: {
                  container: 'border-amber-200 bg-amber-50/90',
                  iconBox: 'border-amber-200 bg-amber-100 text-amber-700',
                  title: 'text-amber-950',
                  message: 'text-amber-900',
                  tipsBox: 'border-amber-200/80',
                },
                rose: {
                  container: 'border-rose-200 bg-rose-50/90',
                  iconBox: 'border-rose-200 bg-rose-100 text-rose-600',
                  title: 'text-rose-900',
                  message: 'text-rose-800',
                  tipsBox: 'border-rose-200/80',
                },
              };

              const config = bannerConfig[classified.kind];
              const styles = toneStyles[config.tone];
              const ownSubmissionHref = classified.existingSubmissionId
                ? `/affiliate/submissions/${classified.existingSubmissionId}`
                : '/affiliate/submissions';

              return (
                <div
                  role="alert"
                  className={`rounded-xl border p-4 shadow-sm ${styles.container}`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${styles.iconBox}`}
                    >
                      {config.icon}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4
                        className={`m-0 text-sm font-bold leading-tight ${styles.title}`}
                      >
                        {config.title}
                      </h4>
                      <p
                        className={`mt-1 mb-2.5 text-xs leading-relaxed font-medium ${styles.message}`}
                      >
                        {classified.message}
                      </p>
                      <div
                        className={`rounded-lg bg-white/95 border p-3 text-xs text-slate-700 space-y-1.5 ${styles.tipsBox}`}
                      >
                        <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <InfoCircleOutlined className="text-sky-600 text-sm" />
                          Gợi ý xử lý dành cho Cộng tác viên:
                        </div>
                        <ul className="m-0 list-disc pl-4 text-slate-600 space-y-1">
                          {config.tips.map((tip) => (
                            <li key={tip}>{tip}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {classified.kind === 'own_already_submitted' && (
                          <Button
                            type="primary"
                            size="small"
                            className="!h-8 !rounded-lg !bg-sky-600 hover:!bg-sky-700 !border-0 text-white font-semibold text-xs shadow-sm"
                            onClick={() => navigate(ownSubmissionHref)}
                          >
                            Xem lượt giới thiệu này
                          </Button>
                        )}
                        {classified.kind === 'own_client_owned' && (
                          <>
                            <Button
                              type="primary"
                              size="small"
                              className="!h-8 !rounded-lg !bg-amber-600 hover:!bg-amber-700 !border-0 text-white font-semibold text-xs shadow-sm"
                              onClick={() => navigate(ownSubmissionHref)}
                            >
                              Xem lượt giới thiệu trước đó
                            </Button>
                            <Button
                              size="small"
                              className="!h-8 !rounded-lg border-slate-300 text-slate-700 hover:bg-white text-xs"
                              onClick={() => navigate('/affiliate/jobs')}
                            >
                              Chọn việc làm khác
                            </Button>
                          </>
                        )}
                        {classified.kind === 'client_owned' && (
                          <Button
                            type="primary"
                            size="small"
                            className="!h-8 !rounded-lg !bg-amber-600 hover:!bg-amber-700 !border-0 text-white font-semibold text-xs shadow-sm"
                            onClick={() => navigate('/affiliate/jobs')}
                          >
                            Chọn việc làm khác
                          </Button>
                        )}
                        {classified.kind === 'already_submitted' && (
                          <>
                            <Button
                              type="primary"
                              size="small"
                              className="!h-8 !rounded-lg !bg-rose-600 hover:!bg-rose-700 !border-0 text-white font-semibold text-xs shadow-sm"
                              onClick={() => navigate('/affiliate/submissions')}
                            >
                              Xem lượt giới thiệu
                            </Button>
                            <Button
                              size="small"
                              className="!h-8 !rounded-lg border-slate-300 text-slate-700 hover:bg-white text-xs"
                              onClick={() => navigate('/affiliate/disputes')}
                            >
                              Gửi khiếu nại
                            </Button>
                          </>
                        )}
                        {classified.kind === 'identity_mismatch' && mode === 'new' && (
                          <Button
                            type="primary"
                            size="small"
                            className="!h-8 !rounded-lg !bg-rose-600 hover:!bg-rose-700 !border-0 text-white font-semibold text-xs shadow-sm"
                            onClick={() => {
                              form.setFieldValue('mode', 'library');
                              submit.reset();
                            }}
                          >
                            Chuyển sang "Chọn từ kho"
                          </Button>
                        )}
                        <Button
                          size="small"
                          className="!h-8 !rounded-lg border-slate-300 text-slate-700 hover:bg-white text-xs"
                          onClick={() => submit.reset()}
                        >
                          Đóng
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
            </div>
            {presetRejected && (
              <Alert
                type="warning"
                showIcon
                closable
                onClose={() => setPresetRejected(false)}
                message="Việc làm này không nhận hồ sơ từ Affiliate"
                description="Vị trí này chỉ nhận ứng viên tự ứng tuyển. Vui lòng chọn một cơ hội khác trong danh sách."
              />
            )}
            {presetCvRejected && (
              <Alert
                type="warning"
                showIcon
                closable
                onClose={() => setPresetCvRejected(false)}
                message="CV đã chọn hiện không thể sử dụng"
                description="Vui lòng chọn một CV đang hoạt động khác trong kho ứng viên."
              />
            )}

            <Surface className="p-6">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="m-0 text-base font-semibold text-slate-900">1. Việc làm</h2>
                  <p className="mb-0 mt-1 text-[13px] text-slate-600">
                    {showJobPicker
                      ? 'Chọn vị trí tuyển dụng phù hợp nhất với kinh nghiệm của ứng viên.'
                      : 'Kiểm tra nhanh yêu cầu vị trí trước khi điền thông tin ứng viên bên dưới.'}
                  </p>
                </div>
                {selectedJob && (
                  <Button
                    size="small"
                    onClick={() => {
                      setChangingJob((prev) => !prev);
                      setJobSearch('');
                    }}
                    className="!rounded-lg"
                  >
                    {changingJob ? 'Quay lại vị trí đã chọn' : 'Đổi vị trí'}
                  </Button>
                )}
              </div>

              <Form.Item name="jobId" rules={[{ required: true, message: 'Chọn vị trí tuyển dụng.' }]} className="mb-0">
                <Input type="hidden" />
              </Form.Item>

              {showJobPicker ? (
                <div>
                  <Input
                    size="large"
                    allowClear
                    prefix={<SearchOutlined />}
                    value={jobSearch}
                    onChange={(event) => setJobSearch(event.target.value)}
                    placeholder="Nhập tên vị trí, kỹ năng hoặc doanh nghiệp"
                    aria-label="Tìm vị trí tuyển dụng"
                    className="mb-3"
                  />
                  {!jobs.isLoading && (
                    <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
                      <span>
                        {jobSearch.trim()
                          ? `Tìm thấy ${visibleJobs.length} vị trí phù hợp`
                          : `${visibleJobs.length} vị trí đang mở cho Affiliate`}
                      </span>
                      <span>Bấm biểu tượng mắt để xem nhanh JD</span>
                    </div>
                  )}
                  <div className="max-h-[340px] space-y-2 overflow-y-auto pr-1" role="radiogroup" aria-label="Danh sách vị trí tuyển dụng">
                    {visibleJobs.map((job) => {
                      const isSelected = job.jobId === jobId;
                      return (
                        <div
                          key={job.jobId}
                          role="radio"
                          aria-checked={isSelected}
                          tabIndex={0}
                          onClick={() => handleSelectJob(job.jobId)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleSelectJob(job.jobId);
                            }
                          }}
                          className={`group flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-solid px-4 py-3 transition-all duration-150 ${
                            isSelected
                              ? 'border-sky-500 bg-sky-50/70 ring-1 ring-sky-500/20'
                              : 'border-slate-200 bg-white hover:border-sky-300 hover:bg-slate-50/70'
                          }`}
                        >
                          <div className="flex min-w-0 flex-1 items-start gap-3">
                            <span
                              className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                                isSelected ? 'border-sky-600 bg-sky-600' : 'border-slate-300 bg-white group-hover:border-sky-400'
                              }`}
                              aria-hidden
                            >
                              {isSelected && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-slate-900">{job.title}</span>
                                <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                  {salaryText(job)}
                                </span>
                              </div>
                              <div className="mt-1 truncate text-xs text-slate-500">
                                {job.companyName || 'Doanh nghiệp tuyển dụng'} · {job.location || 'Toàn quốc'}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="hidden rounded-md bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-700 sm:inline-flex">
                              {serviceLabel(job.serviceTypeCode)}
                            </span>
                            <Tooltip title="Xem nhanh chi tiết JD">
                              <Button
                                size="small"
                                type="text"
                                icon={<EyeOutlined />}
                                aria-label={`Xem chi tiết JD ${job.title}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPreviewJobId(job.jobId);
                                }}
                                className="!flex !h-8 !w-8 !items-center !justify-center !rounded-lg text-slate-500 hover:!bg-sky-100/70 hover:!text-sky-700"
                              />
                            </Tooltip>
                          </div>
                        </div>
                      );
                    })}
                    {jobs.isLoading && <Skeleton active paragraph={{ rows: 3 }} />}
                    {!jobs.isLoading && visibleJobs.length === 0 && (
                      <div className="affiliate-job-empty">Không tìm thấy vị trí phù hợp.</div>
                    )}
                  </div>
                </div>
              ) : fullJob ? (
                <div className="rounded-xl border border-solid border-sky-200 bg-gradient-to-br from-sky-50/50 to-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200/80">
                          <CheckCircleOutlined /> Đã chọn
                        </span>
                        <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">
                          {serviceLabel(fullJob.serviceTypeCode)}
                        </span>
                        <span className="rounded-full border border-emerald-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                          {salaryText(fullJob)}
                        </span>
                      </div>
                      <h3 className="m-0 mt-2 text-[15px] font-bold leading-snug text-slate-900">{fullJob.title}</h3>
                      <div className="mt-1 text-xs text-slate-600">
                        {fullJob.companyName || 'Doanh nghiệp tuyển dụng'} · {fullJob.location || 'Toàn quốc'}
                      </div>
                    </div>
                    <Button
                      size="small"
                      icon={<EyeOutlined />}
                      onClick={() => setPreviewJobId(fullJob.jobId)}
                      className="!rounded-lg border-sky-200 bg-white text-sky-700 hover:!border-sky-400 hover:!text-sky-800"
                    >
                      Xem đầy đủ JD
                    </Button>
                  </div>

                  {selectedJobDetail.isLoading ? (
                    <Skeleton active paragraph={{ rows: 2 }} title={false} className="mt-3" />
                  ) : (
                    <div className="mt-3.5 space-y-3 border-t border-sky-100 pt-3">
                      <div className="flex flex-wrap gap-1.5 text-xs">
                        {experienceLabel(fullJob.minExperienceYears, fullJob.maxExperienceYears) && (
                          <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700">
                            {experienceLabel(fullJob.minExperienceYears, fullJob.maxExperienceYears)}
                          </span>
                        )}
                        {fullJob.employmentType && (
                          <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700">
                            {EMPLOYMENT_LABEL[fullJob.employmentType] ?? fullJob.employmentType}
                          </span>
                        )}
                        {fullJob.workMode && (
                          <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700">
                            {WORK_MODE_LABEL[fullJob.workMode] ?? fullJob.workMode}
                          </span>
                        )}
                        {fullJob.quantity > 0 && (
                          <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700">
                            Tuyển {fullJob.quantity} người
                          </span>
                        )}
                        {(fullJob.applicationDeadline || fullJob.expiresAt) && (
                          <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700">
                            Hạn nộp: {dayjs(fullJob.applicationDeadline || fullJob.expiresAt).format('DD/MM/YYYY')}
                          </span>
                        )}
                      </div>

                      {fullJob.skills && fullJob.skills.length > 0 && (
                        <div>
                          <div className="mb-1.5 text-xs font-semibold text-slate-700">Kỹ năng yêu cầu</div>
                          <div className="flex flex-wrap gap-1.5">
                            {fullJob.skills.slice(0, 10).map((skill) => (
                              <span
                                key={skill.skillId}
                                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                                  skill.isMandatory
                                    ? 'border border-sky-200 bg-sky-100/80 text-sky-900'
                                    : 'border border-slate-200 bg-white text-slate-600'
                                }`}
                              >
                                {skill.skillName || 'Kỹ năng'}
                                {skill.isMandatory ? ' *' : ''}
                              </span>
                            ))}
                            {fullJob.skills.length > 10 && (
                              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs text-slate-500">
                                +{fullJob.skills.length - 10} kỹ năng khác
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {fullJob.requirements && fullJob.requirements.length > 0 ? (
                        <div>
                          <div className="mb-1 text-xs font-semibold text-slate-700">Tiêu chí ứng viên</div>
                          <ul className="m-0 space-y-1 pl-4 text-xs leading-relaxed text-slate-700">
                            {[
                              ...fullJob.requirements.filter((r) => r.requirementType === 'MUST_HAVE'),
                              ...fullJob.requirements.filter((r) => r.requirementType !== 'MUST_HAVE'),
                            ]
                              .slice(0, 4)
                              .map((req) => (
                                <li key={req.requirementId}>
                                  {req.requirementType === 'MUST_HAVE' && (
                                    <span className="mr-1 font-semibold text-sky-800">[Bắt buộc]</span>
                                  )}
                                  {req.content}
                                </li>
                              ))}
                          </ul>
                          {fullJob.requirements.length > 4 && (
                            <button
                              type="button"
                              onClick={() => setPreviewJobId(fullJob.jobId)}
                              className="mt-1.5 cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-sky-700 hover:underline"
                            >
                              Xem thêm {fullJob.requirements.length - 4} yêu cầu &amp; mô tả công việc →
                            </button>
                          )}
                        </div>
                      ) : fullJob.description ? (
                        <div>
                          <div className="mb-1 text-xs font-semibold text-slate-700">Mô tả công việc</div>
                          <p className="m-0 line-clamp-3 whitespace-pre-line text-xs leading-relaxed text-slate-600">
                            {fullJob.description}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : null}
            </Surface>

            <Surface className="p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="m-0 text-base font-semibold text-slate-900">2. Ứng viên</h2>
                  <p className="mb-0 mt-1 text-[13px] text-slate-600">Thêm người mới hoặc chọn hồ sơ đã có trong kho của bạn.</p>
                </div>
                <Form.Item name="mode" noStyle>
                  <Segmented
                    options={[
                      { value: 'new', label: 'Ứng viên mới' },
                      { value: 'library', label: 'Chọn từ kho của tôi' },
                    ]}
                  />
                </Form.Item>
              </div>

              {mode === 'new' ? (
                <>
                  <Form.Item name="fullName" label="Họ và tên" rules={[{ required: true, whitespace: true, message: 'Nhập họ tên ứng viên.' }, { max: 180, message: 'Tối đa 180 ký tự.' }]}>
                    <Input size="large" />
                  </Form.Item>
                  <div className="grid gap-x-4 sm:grid-cols-2">
                    <Form.Item
                      name="email"
                      label="Email của ứng viên"
                      extra="Hệ thống gửi đường dẫn xác nhận tới email này."
                      rules={[{ required: true, message: 'Nhập email ứng viên.' }, { type: 'email', message: 'Email không hợp lệ.' }]}
                    >
                      <Input size="large" />
                    </Form.Item>
                    <Form.Item
                      name="phone"
                      label="Số điện thoại của ứng viên"
                      extra="Dùng số di động Việt Nam 10 chữ số, ví dụ 0912345678."
                      rules={[
                        {
                          validator: (_, value) =>
                            !value || isValidVietnamPhoneNumber(value)
                              ? Promise.resolve()
                              : Promise.reject(new Error(VIETNAM_PHONE_VALIDATION_MESSAGE)),
                        },
                      ]}
                    >
                      <Input size="large" />
                    </Form.Item>
                  </div>
                  <div className="mb-1 text-sm font-semibold text-slate-700">CV ứng viên (PDF)</div>
                  <Upload.Dragger
                    accept="application/pdf,.pdf"
                    multiple={false}
                    showUploadList={false}
                    beforeUpload={(f) => {
                      const e = cvFileError(f);
                      setFileError(e);
                      if (!e) setFile(f);
                      return false;
                    }}
                  >
                    {file ? (
                      <div className="py-2 text-center">
                        <FilePdfOutlined className="text-2xl text-red-600 mb-1" aria-hidden />
                        <div className="text-sm font-semibold text-slate-800">{file.name}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {fileSize(file.size)} · <span className="text-sky-700 font-medium hover:underline">Bấm để đổi file</span>
                        </div>
                      </div>
                    ) : (
                      <div className="py-4 text-center">
                        <div className="flex justify-center mb-2">
                          <span className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-sky-50 text-sky-700 border border-solid border-sky-100">
                            <UploadCloud className="w-5 h-5 text-sky-700" />
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-slate-800 mb-1">Kéo thả CV vào đây hoặc bấm để chọn file</p>
                        <p className="text-xs text-slate-500 m-0">Chỉ nhận PDF, dung lượng tối đa {MAX_CV_MB}MB.</p>
                      </div>
                    )}
                  </Upload.Dragger>
                  {fileError && <div className="mt-1 text-[13px] text-red-700" role="alert">{fileError}</div>}
                </>
              ) : (
                <>
                  <Form.Item name="candidateId" label="Ứng viên trong kho" rules={[{ required: true, message: 'Chọn ứng viên.' }]}>
                    <Select
                      size="large"
                      showSearch
                      filterOption={false}
                      onSearch={setLibrarySearch}
                      loading={library.isFetching}
                      placeholder="Tìm theo tên, email hoặc số điện thoại"
                      notFoundContent={library.isFetching ? 'Đang tìm...' : 'Kho chưa có ứng viên phù hợp. Chọn “Ứng viên mới” để thêm hồ sơ.'}
                      options={(library.data?.items ?? []).map((c) => ({ value: c.candidateId, label: `${c.fullName}${c.email ? ` · ${c.email}` : ''}` }))}
                      onChange={() => form.setFieldValue('cvId', undefined)}
                    />
                  </Form.Item>
                  {candidateId && (
                    <Form.Item name="cvId" label="CV gửi kèm" rules={[{ required: true, message: 'Chọn một CV.' }]} className="mb-0">
                      {libraryDetail.isLoading ? (
                        <Skeleton active paragraph={{ rows: 2 }} />
                      ) : (
                        <Select
                          size="large"
                          placeholder="Chọn CV"
                          options={(libraryDetail.data?.cvs ?? []).map((cv) => ({
                            value: cv.cvId,
                            label: `${cv.title || cv.fileName}${cv.status !== 'ACTIVE' ? ' · Không thể sử dụng' : ''}`,
                            disabled: cv.status !== 'ACTIVE',
                          }))}
                        />
                      )}
                    </Form.Item>
                  )}
                </>
              )}
            </Surface>

            <Surface className="p-6">
              <h2 className="m-0 mb-1 text-base font-semibold text-slate-900">
                3. Ghi chú cho HR <span className="font-normal text-slate-500">(không bắt buộc)</span>
              </h2>
              <p className="mb-4 mt-0 text-[13px] text-slate-600">Nêu ngắn gọn điểm mạnh giúp doanh nghiệp hiểu ứng viên nhanh hơn.</p>
              <Form.Item name="note" className="mb-0" rules={[{ max: 2000, message: 'Tối đa 2000 ký tự.' }]}>
                <Input.TextArea rows={3} showCount maxLength={2000} placeholder="Ví dụ: 3 năm kinh nghiệm Java, có thể nhận việc sau 30 ngày, mong muốn làm việc tại Hà Nội…" />
              </Form.Item>
            </Surface>
          </div>

          <aside className="min-w-0 space-y-4 xl:sticky xl:top-24 xl:self-start">
            <Surface className="p-5">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Vị trí đã chọn</span>
                {selectedJob && (
                  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    selectedJob.serviceTypeCode === 'HEADHUNT_COD'
                      ? 'bg-purple-50 text-purple-700 border border-purple-200'
                      : selectedJob.serviceTypeCode === 'CV_SOURCING'
                      ? 'bg-blue-50 text-blue-700 border border-blue-200'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}>
                    {serviceLabel(selectedJob.serviceTypeCode)}
                  </span>
                )}
              </div>

              {selectedJob ? (
                <div className="mt-3 space-y-2.5">
                  <h3 className="m-0 text-base font-bold text-slate-900 leading-snug">
                    {selectedJob.title}
                  </h3>
                  <div className="space-y-1.5 text-[13px] text-slate-600">
                    <div className="flex items-center gap-2">
                      <Building2 className="h-4 w-4 shrink-0 text-slate-400" />
                      <span className="truncate font-medium text-slate-800">{selectedJob.companyName || 'Doanh nghiệp tuyển dụng'}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <MapPin className="h-4 w-4 shrink-0 text-slate-400" />
                      <span className="truncate text-slate-600">{selectedJob.location || 'Toàn quốc'}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <DollarSign className="h-4 w-4 shrink-0 text-emerald-600" />
                      <span className="font-semibold text-emerald-700">{salaryText(selectedJob)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <Button
                      size="small"
                      icon={<EyeOutlined />}
                      onClick={() => setPreviewJobId(selectedJob.jobId)}
                      className="!rounded-lg border-sky-200 text-sky-700 hover:!border-sky-400 hover:!text-sky-800"
                    >
                      Xem đầy đủ JD
                    </Button>
                    <a
                      href={jobHref(selectedJob.jobId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-sky-700 hover:underline"
                    >
                      <span>Mở trang tin</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              ) : (
                <div className="py-6 text-center text-sm text-slate-400">
                  <Briefcase className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                  Chưa chọn vị trí tuyển dụng. Vui lòng chọn ở danh sách bên trái.
                </div>
              )}

              <div className="mt-5 border-t border-slate-100 pt-4 text-xs font-bold uppercase tracking-wider text-slate-500">
                Quy trình sau khi gửi
              </div>
              <ol className="m-0 mt-2 space-y-1.5 pl-4 text-[13px] leading-relaxed text-slate-600">
                <li>Ứng viên nhận email và tự đồng ý cho bạn gửi hồ sơ.</li>
                <li>Đồng ý xong, hồ sơ được AI chấm điểm và chuyển cho HR.</li>
                <li>Bạn được ghi nhận là nguồn nếu đây là lượt hợp lệ đầu tiên.</li>
                <li>Hệ thống cảnh báo nếu ứng viên đã có hồ sơ ở vị trí này.</li>
              </ol>
            </Surface>
            {selectedJob && <CommissionEstimateCard jobId={selectedJob.jobId} />}
            {submit.isError && (
              <Alert
                type="error"
                showIcon
                message="Không thể gửi giới thiệu"
                description={getApiErrorMessage(submit.error)}
              />
            )}
            <Button
              type="primary"
              size="large"
              block
              htmlType="submit"
              icon={<SendOutlined />}
              loading={submit.isPending}
              disabled={!selectedJob}
              className="affiliate-cta"
            >
              Gửi giới thiệu
            </Button>
          </aside>
        </div>
      </Form>

      <Drawer
        open={Boolean(previewJobId)}
        onClose={() => setPreviewJobId(null)}
        width={640}
        title={
          <div className="pr-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-sky-700">Chi tiết vị trí tuyển dụng</div>
            <div className="mt-0.5 text-base font-bold text-slate-900">{drawerJob?.title}</div>
          </div>
        }
        footer={
          <div className="flex items-center justify-between gap-3">
            {drawerJob && (
              <a
                href={jobHref(drawerJob.jobId)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 hover:underline"
              >
                <span>Mở trang tin tuyển dụng</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <div className="flex items-center gap-2">
              {drawerJob && drawerJob.jobId !== jobId && (
                <Button
                  type="primary"
                  onClick={() => {
                    handleSelectJob(drawerJob.jobId);
                    setPreviewJobId(null);
                  }}
                >
                  Chọn vị trí này
                </Button>
              )}
              <Button
                type={drawerJob && drawerJob.jobId !== jobId ? 'default' : 'primary'}
                onClick={() => setPreviewJobId(null)}
              >
                {drawerJob && drawerJob.jobId !== jobId ? 'Đóng' : 'Đóng & tiếp tục giới thiệu'}
              </Button>
            </div>
          </div>
        }
      >
        {previewJobDetail.isLoading ? (
          <Skeleton active paragraph={{ rows: 8 }} />
        ) : drawerJob ? (
          <div className="space-y-5 text-sm text-slate-700">
            <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 shrink-0 text-slate-400" />
                <span className="font-semibold text-slate-900">{drawerJob.companyName || 'Doanh nghiệp tuyển dụng'}</span>
              </div>
              <div className="flex items-center gap-2">
                <DollarSign className="h-4 w-4 shrink-0 text-emerald-600" />
                <span className="font-semibold text-emerald-700">{salaryText(drawerJob)}</span>
              </div>
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 shrink-0 text-slate-400" />
                <span>{drawerJob.location || 'Toàn quốc'}</span>
              </div>
              <div className="flex items-center gap-2">
                <Briefcase className="h-4 w-4 shrink-0 text-slate-400" />
                <span>
                  {[
                    experienceLabel(drawerJob.minExperienceYears, drawerJob.maxExperienceYears),
                    drawerJob.employmentType ? EMPLOYMENT_LABEL[drawerJob.employmentType] ?? drawerJob.employmentType : null,
                    drawerJob.workMode ? WORK_MODE_LABEL[drawerJob.workMode] ?? drawerJob.workMode : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || serviceLabel(drawerJob.serviceTypeCode)}
                </span>
              </div>
              {drawerJob.workingTime && (
                <div className="text-xs text-slate-600 sm:col-span-2">
                  <span className="font-semibold text-slate-800">Thời gian làm việc:</span> {drawerJob.workingTime}
                </div>
              )}
              {(drawerJob.applicationDeadline || drawerJob.expiresAt) && (
                <div className="text-xs text-slate-600 sm:col-span-2">
                  <span className="font-semibold text-slate-800">Hạn nhận hồ sơ:</span>{' '}
                  {dayjs(drawerJob.applicationDeadline || drawerJob.expiresAt).format('DD/MM/YYYY')}
                </div>
              )}
            </div>

            {drawerJob.skills && drawerJob.skills.length > 0 && (
              <div>
                <h4 className="m-0 mb-2 text-sm font-bold text-slate-900">Kỹ năng yêu cầu</h4>
                <div className="flex flex-wrap gap-1.5">
                  {drawerJob.skills.map((skill) => (
                    <span
                      key={skill.skillId}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                        skill.isMandatory
                          ? 'border border-sky-200 bg-sky-50 text-sky-900'
                          : 'border border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {skill.skillName || 'Kỹ năng'}
                      {skill.isMandatory ? ' (Bắt buộc)' : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {drawerJob.requirements && drawerJob.requirements.length > 0 && (
              <div className="space-y-3">
                {drawerJob.requirements.some((r) => r.requirementType === 'MUST_HAVE') && (
                  <div>
                    <h4 className="m-0 mb-2 text-sm font-bold text-slate-900">Yêu cầu bắt buộc</h4>
                    <ul className="m-0 space-y-1.5 pl-5 leading-relaxed text-slate-700">
                      {drawerJob.requirements
                        .filter((r) => r.requirementType === 'MUST_HAVE')
                        .map((req) => (
                          <li key={req.requirementId}>{req.content}</li>
                        ))}
                    </ul>
                  </div>
                )}
                {drawerJob.requirements.some((r) => r.requirementType !== 'MUST_HAVE') && (
                  <div>
                    <h4 className="m-0 mb-2 text-sm font-bold text-slate-900">Điểm cộng / Ưu tiên</h4>
                    <ul className="m-0 space-y-1.5 pl-5 leading-relaxed text-slate-600">
                      {drawerJob.requirements
                        .filter((r) => r.requirementType !== 'MUST_HAVE')
                        .map((req) => (
                          <li key={req.requirementId}>{req.content}</li>
                        ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {drawerJob.description && (
              <div>
                <h4 className="m-0 mb-2 text-sm font-bold text-slate-900">Mô tả công việc</h4>
                <div className="whitespace-pre-line leading-relaxed text-slate-700">{drawerJob.description}</div>
              </div>
            )}

            {drawerJob.benefits && (
              <div>
                <h4 className="m-0 mb-2 text-sm font-bold text-slate-900">Quyền lợi &amp; chế độ</h4>
                <div className="whitespace-pre-line leading-relaxed text-slate-700">{drawerJob.benefits}</div>
              </div>
            )}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
};

// ─── Submissions ────────────────────────────────────────────────────────────

/** N13: GET /affiliates/referrals progressStatus codes in Vietnamese. */
const REFERRAL_PROGRESS: Record<string, string> = {
  WAITING_CONSENT: 'Chờ ứng viên xác nhận',
  SUBMITTED: 'Đã nộp',
  CV_REVIEW: 'HR đang sàng lọc',
  SHORTLISTED: 'Đã được chọn',
  INTERVIEW: 'Phỏng vấn',
  OFFER: 'Offer',
  BACKUP: 'Dự phòng',
  PLACED: 'Đã đi làm',
  LEFT_REPORTED: 'Báo nghỉ, chờ xác minh',
  LEFT_IN_WARRANTY: 'Nghỉ trong bảo hành',
  SOURCING_REJECTED: 'Client từ chối CV',
  CLOSED: 'Đã kết thúc',
};

const submissionToneClass = (tone: string) => `is-${tone}`;

const submissionStatusIcon = (tone: string) => {
  if (tone === 'success') return <CheckCircleOutlined />;
  if (tone === 'warning') return <ClockCircleOutlined />;
  if (tone === 'danger') return <CloseCircleOutlined />;
  if (tone === 'info') return <ExclamationCircleOutlined />;
  return <InboxOutlined />;
};

const PROGRESS_STEPS = ['Chờ xác nhận', 'Đã xác nhận', 'Phỏng vấn', 'Offer', 'Đi làm'];
const PROGRESS_STEP_INDEX: Record<string, number> = {
  WAITING_CONSENT: 0,
  SUBMITTED: 1,
  CV_REVIEW: 1,
  SHORTLISTED: 1,
  BACKUP: 1,
  INTERVIEW: 2,
  OFFER: 3,
  PLACED: 4,
  LEFT_REPORTED: 4,
  LEFT_IN_WARRANTY: 4,
};

type ReferralGroup = 'all' | 'PENDING_CONSENT' | 'processing' | 'placed' | 'stopped';

const REFERRAL_GROUPS: { key: ReferralGroup; label: string }[] = [
  { key: 'all', label: 'Tất cả' },
  { key: 'PENDING_CONSENT', label: 'Chờ xác nhận' },
  { key: 'processing', label: 'Đang xử lý' },
  { key: 'placed', label: 'Đã đi làm' },
  { key: 'stopped', label: 'Đã dừng' },
];

const WAITING_STATUSES = ['RECEIVED', 'PENDING_CONSENT', 'PENDING_IDENTITY_REVIEW'];

const referralGroupOf = (status: string, code?: string): Exclude<ReferralGroup, 'all'> => {
  if (WAITING_STATUSES.includes(status)) return 'PENDING_CONSENT';
  if (status !== 'ACCEPTED' || code === 'CLOSED' || code === 'LEFT_IN_WARRANTY' || code === 'SOURCING_REJECTED') return 'stopped';
  if (code === 'LEFT_REPORTED') return 'placed';
  return code === 'PLACED' ? 'placed' : 'processing';
};

const PROGRESS_HINT: Record<string, string> = {
  SUBMITTED: 'Ứng viên đã đồng ý. Hồ sơ đã được nộp vào job.',
  CV_REVIEW: 'Ứng viên đã đồng ý. HR đang xem hồ sơ.',
  SHORTLISTED: 'Hồ sơ đã được chọn và chuyển cho doanh nghiệp.',
  SOURCING_REJECTED: 'Doanh nghiệp đã từ chối CV này nên lượt giới thiệu không được tính hoa hồng.',
  BACKUP: 'Hồ sơ đang ở danh sách dự phòng.',
  INTERVIEW: 'Doanh nghiệp đang phỏng vấn ứng viên.',
  OFFER: 'Doanh nghiệp đang chuẩn bị đề nghị nhận việc.',
  PLACED: 'Ứng viên đã đi làm. Hoa hồng hiện ở mục Hoa hồng và chi trả.',
  LEFT_REPORTED: 'Doanh nghiệp báo ứng viên đã nghỉ. Hoa hồng tạm giữ trong lúc HR Connect xác minh.',
  LEFT_IN_WARRANTY: 'Ứng viên nghỉ trong thời gian bảo hành nên hoa hồng của lượt này đã bị hủy.',
};

/** The list API filters by one status and the page groups several; fetch remaining pages in small sequential batches to avoid request bursts. */
const readAllPages = async <T,>(read: (page: number) => Promise<{ items: T[]; totalPages: number }>): Promise<T[]> => {
  const first = await read(1);
  const items = [...first.items];
  const maxPages = Math.min(first.totalPages, 20);
  for (let start = 2; start <= maxPages; start += 3) {
    const batch = Array.from({ length: Math.min(3, maxPages - start + 1) }, (_, idx) => read(start + idx));
    const pages = await Promise.all(batch);
    pages.forEach((p) => items.push(...p.items));
  }
  return items;
};

const REFERRALS_PER_PAGE = 10;

export const AffiliateSubmissionsPage: React.FC = () => {
  const { message } = AntApp.useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canResend = useAuthStore((state) => state.hasPermission('submission.consent.resend_own'));
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string>();
  const [highlightedSubmissionId, setHighlightedSubmissionId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const statusParam = searchParams.get('status') as ReferralGroup | null;
  const group: ReferralGroup = REFERRAL_GROUPS.some((g) => g.key === statusParam) ? statusParam! : 'all';
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  // Set by links from a job or a candidate; shown with a way to clear it.
  const jobId = searchParams.get('jobId') || undefined;
  const candidateId = searchParams.get('candidateId') || undefined;

  const list = useQuery({
    queryKey: [...keys.submissions, 'list', jobId, candidateId],
    queryFn: () => readAllPages((p) => affiliateApi.submissions({ jobId, candidateId, page: p, pageSize: 100 })),
  });
  // Hiring progress of accepted referrals, keyed by submission.
  const progress = useQuery({
    queryKey: [...keys.submissions, 'progress'],
    queryFn: () => readAllPages((p) => affiliateApi.referrals({ page: p, pageSize: 100 })),
  });
  const codeOf = (id: string) => progress.data?.find((p) => p.submissionId === id)?.progressStatus;

  const resend = useMutation({
    mutationFn: (submissionId: string) => affiliateApi.resendConsent(submissionId),
    onSuccess: async (result) => {
      if (result.emailDeliveryStatus === 'FAILED') message.warning(result.message);
      else message.success(result.message);
      await queryClient.invalidateQueries({ queryKey: keys.submissions });
    },
    onError: (error) => message.error(getApiErrorMessage(error, 'Chưa gửi lại được email xác nhận.')),
  });

  const all = (list.data ?? []).map((r) => {
    const code = r.status === 'ACCEPTED' ? codeOf(r.submissionId) : undefined;
    const rowGroup = referralGroupOf(r.status, code);
    const st = submissionStatus(r.status);
    const tone =
      code === 'LEFT_IN_WARRANTY' || code === 'SOURCING_REJECTED' ? 'danger'
      : code === 'LEFT_REPORTED' ? 'warning'
      : rowGroup === 'PENDING_CONSENT' ? 'warning'
      : rowGroup === 'placed' ? 'success'
      : rowGroup === 'processing' ? 'info'
      : r.status.startsWith('BLOCKED') ? 'danger'
      : 'neutral';
    return {
      ...r,
      code,
      rowGroup,
      tone,
      label: code ? REFERRAL_PROGRESS[code] ?? st.label : st.label,
      hint: (code && PROGRESS_HINT[code]) || st.hint,
    };
  });
  const byGroup = group === 'all' ? all : all.filter((r) => r.rowGroup === group);
  const hasSearch = searchText.trim().length > 0;
  const shown = hasSearch
    ? byGroup.filter((r) => matchesSearch(searchText, r.candidateName, r.jobTitle))
    : byGroup;
  const pageItems = shown.slice((page - 1) * REFERRALS_PER_PAGE, page * REFERRALS_PER_PAGE);
  const selected = pageItems.find((r) => r.submissionId === selectedId) ?? pageItems[0];
  const selectedStep = selected
    ? selected.rowGroup === 'PENDING_CONSENT' ? 0 : selected.code ? PROGRESS_STEP_INDEX[selected.code] : undefined
    : undefined;
  const resent = resend.data && resend.variables === selected?.submissionId ? resend.data : undefined;

  const update = (updates: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(updates).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key)));
    if (!('page' in updates)) next.delete('page');
    setSearchParams(next);
  };

  const highlightParam = searchParams.get('highlight');
  const queryParam = searchParams.get('q');
  useEffect(() => {
    if ((!highlightParam && !queryParam) || list.isLoading || !list.data) return;
    let matched = highlightParam
      ? list.data.find((r) => r.submissionId.toLowerCase() === highlightParam.toLowerCase())
      : undefined;
    if (!matched && queryParam) {
      matched = list.data.find((r) => matchesSearch(queryParam, r.candidateName, r.jobTitle));
    }

    const next = new URLSearchParams(searchParams);
    next.delete('highlight');
    next.delete('q');

    if (matched) {
      setSearchText('');
      setSelectedId(matched.submissionId);
      const targetIdx = list.data.findIndex((r) => r.submissionId === matched.submissionId);
      if (group !== 'all') {
        next.delete('status');
      }
      if (targetIdx >= 0) {
        const targetPage = Math.floor(targetIdx / REFERRALS_PER_PAGE) + 1;
        if (targetPage > 1) next.set('page', String(targetPage));
        else next.delete('page');
      }
      setHighlightedSubmissionId(null);
      window.requestAnimationFrame(() => {
        setHighlightedSubmissionId(matched.submissionId);
        window.requestAnimationFrame(() => {
          const el = document.querySelector<HTMLElement>(`tr[data-submission-id="${matched.submissionId}"]`);
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        });
      });
    } else if (queryParam) {
      setSearchText(queryParam);
    }

    setSearchParams(next, { replace: true });
  }, [highlightParam, queryParam, list.isLoading, list.data, group, searchParams, setSearchParams]);

  return (
    <div className="affiliate-submissions-page">
      <h1 className="sr-only">Lượt giới thiệu</h1>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Lọc theo trạng thái" className="inline-flex flex-wrap items-center gap-1 rounded-2xl bg-slate-200/70 p-1">
          {REFERRAL_GROUPS.map((g) => {
            const active = g.key === group;
            const count = g.key === 'all' ? all.length : all.filter((r) => r.rowGroup === g.key).length;
            return (
              <button
                key={g.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => update({ status: g.key === 'all' ? undefined : g.key })}
                className={`relative h-8 cursor-pointer rounded-xl border-0 bg-transparent px-3.5 text-[13px] transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0284C7] ${
                  active
                    ? 'font-semibold text-slate-900'
                    : 'font-medium text-slate-600 hover:text-slate-900'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="affiliate-submission-filter-pill"
                    transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                    className="absolute inset-0 rounded-xl bg-white shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                    aria-hidden
                  />
                )}
                <span className="relative z-10">{g.label} · {list.isLoading ? '…' : count}</span>
              </button>
            );
          })}
          {(jobId || candidateId) && (
            <Button className="!h-9 rounded-full border-slate-200 text-slate-600 hover:border-slate-300" onClick={() => update({ jobId: undefined, candidateId: undefined })}>
              Bỏ lọc theo {jobId ? 'việc làm' : 'ứng viên'}
            </Button>
          )}
        </div>
        <Input
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="Tìm theo tên ứng viên, việc làm..."
          aria-label="Tìm kiếm lượt giới thiệu"
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            if (page !== 1) update({ page: undefined });
          }}
          className="!h-10 w-full sm:w-[300px]"
        />
      </div>

      {list.isError ? (
        <Alert type="error" showIcon message="Không tải được lượt giới thiệu" description={getApiErrorMessage(list.error)} action={<Button onClick={() => list.refetch()}>Thử lại</Button>} />
      ) : (
        <div className="flex flex-wrap items-start gap-5">
          <section className="min-w-0 flex-[999_1_520px] rounded-xl border border-solid border-slate-200/80 bg-white shadow-sm">
            {list.isLoading ? (
              <div className="p-5"><Skeleton active paragraph={{ rows: 5 }} /></div>
            ) : pageItems.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <div className="font-semibold text-gray-900">
                  {all.length === 0
                    ? 'Bạn chưa giới thiệu ứng viên nào'
                    : hasSearch
                      ? 'Không tìm thấy lượt giới thiệu phù hợp'
                      : 'Không có lượt nào ở mục này'}
                </div>
                {hasSearch && (
                  <div className="mt-3">
                    <Button onClick={() => setSearchText('')}>Xóa từ khóa tìm kiếm</Button>
                  </div>
                )}
                {all.length === 0 && (
                  <>
                    <p className="m-0 mb-3 mt-1 text-sm text-gray-600">Chọn một job đang mở và gửi ứng viên phù hợp.</p>
                    <Button type="primary" className="affiliate-cta" onClick={() => navigate('/affiliate/jobs')}>Xem việc làm</Button>
                  </>
                )}
              </div>
            ) : (
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[600px] border-collapse">
                  <thead>
                    <tr className="border-0 border-b border-solid border-slate-100 bg-slate-50/60 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">Ứng viên</th>
                      <th className="px-4 py-3">Việc làm</th>
                      <th className="px-4 py-3">Trạng thái</th>
                      <th className="px-4 py-3">Ngày gửi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageItems.map((r) => (
                      <tr
                        key={r.submissionId}
                        data-submission-id={r.submissionId}
                        tabIndex={0}
                        aria-selected={r.submissionId === selected?.submissionId}
                        onClick={() => setSelectedId(r.submissionId)}
                        onKeyDown={(e) => e.key === 'Enter' && setSelectedId(r.submissionId)}
                        className={`cursor-pointer border-0 border-t border-solid border-slate-100 transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0284C7] ${
                          highlightedSubmissionId === r.submissionId
                            ? 'affiliate-row-highlight font-semibold'
                            : r.submissionId === selected?.submissionId
                            ? 'bg-sky-50/80 font-medium'
                            : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2.5">
                            <Initials name={r.candidateName} size={32} />
                            <span className="font-semibold text-gray-900">{r.candidateName}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-[13px] text-gray-800">{r.jobTitle}</td>
                        <td className="px-4 py-3.5"><StatusChip tone={r.tone}>{r.label}</StatusChip></td>
                        <td className="px-4 py-3.5 text-[13px] tabular-nums text-gray-600">{dayjs(r.submittedAt).format('DD/MM/YYYY')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {shown.length > REFERRALS_PER_PAGE && (
              <div className="flex justify-end border-0 border-t border-solid border-slate-100 p-3">
                <Pagination current={page} pageSize={REFERRALS_PER_PAGE} total={shown.length} showSizeChanger={false} onChange={(p) => update({ page: String(p) })} />
              </div>
            )}
          </section>

          {selected && (
            <aside aria-label="Chi tiết lượt giới thiệu" className="min-w-0 flex-[1_1_330px] rounded-xl border border-solid border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="flex items-start gap-3">
                <Initials name={selected.candidateName} size={42} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-base font-bold text-gray-900">{selected.candidateName}</div>
                  <div className="mt-0.5 text-[13px] leading-snug text-gray-600">{selected.jobTitle}</div>
                  <div className="mt-2"><StatusChip tone={selected.tone}>{selected.label}</StatusChip></div>
                </div>
              </div>
              <p className="m-0 mt-3 rounded-lg bg-slate-50 px-3 py-2.5 text-[13px] leading-relaxed text-gray-700">
                {selected.status === 'BLOCKED_DUPLICATE' && selected.reason ? selected.reason : selected.hint}
                {selected.rowGroup === 'PENDING_CONSENT' && selected.consentExpiresAt && ` Hết hạn ${dayjs(selected.consentExpiresAt).fromNow()}.`}
              </p>
              <dl className="m-0 mt-3.5 grid grid-cols-2 gap-2.5 border-0 border-y border-solid border-slate-100 py-3 text-xs">
                <div>
                  <dt className="text-slate-500">Ngày gửi</dt>
                  <dd className="m-0 mt-0.5 font-semibold text-slate-800 tabular-nums">{dayjs(selected.submittedAt).format('DD/MM/YYYY')}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Ghi nhận nguồn</dt>
                  <dd className={`m-0 mt-0.5 font-semibold ${selected.attributionId ? 'text-emerald-700' : 'text-slate-600'}`}>
                    {selected.attributionId ? 'Đã ghi nhận' : 'Chưa ghi nhận'}
                  </dd>
                </div>
              </dl>
              <h3 className="m-0 mb-2 mt-3.5 text-[13px] font-bold text-gray-700">Tiến độ</h3>
              <ol className="m-0 flex list-none flex-col gap-2.5 p-0">
                {selectedStep === undefined ? (
                  <>
                    <li className="flex items-start gap-2.5">
                      <span aria-hidden className="mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full bg-[#0284C7]" />
                      <span><span className="block font-medium text-gray-800">Đã gửi giới thiệu</span><span className="block text-xs text-gray-500">{dayjs(selected.submittedAt).format('DD/MM/YYYY')}</span></span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span aria-hidden className="mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full bg-red-600" />
                      <span><span className="block font-medium text-red-800">{selected.label}</span><span className="block text-xs text-gray-500">Kết thúc</span></span>
                    </li>
                  </>
                ) : (
                  PROGRESS_STEPS.map((label, i) => (
                    <li key={label} className="flex items-start gap-2.5" aria-current={i === selectedStep ? 'step' : undefined}>
                      <span aria-hidden className={`mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full ${i <= selectedStep ? 'bg-[#0284C7]' : 'bg-slate-200'}`} />
                      <span>
                        <span className={`block font-medium ${i <= selectedStep ? 'text-gray-800' : 'text-gray-400'}`}>{label}</span>
                        {i <= selectedStep && <span className="block text-xs text-gray-500">{i === selectedStep ? 'Hiện tại' : 'Xong'}</span>}
                      </span>
                    </li>
                  ))
                )}
              </ol>

              {selected.status === 'PENDING_CONSENT' && canResend && (
                <div className="mt-4 border-0 border-t border-solid border-slate-100 pt-3.5">
                  <Button
                    block
                    size="large"
                    icon={<MailOutlined aria-hidden />}
                    loading={resend.isPending}
                    className="!border-[#0284C7] !text-[#0284C7] hover:!bg-sky-50 font-semibold"
                    onClick={() => resend.mutate(selected.submissionId)}
                  >
                    Gửi lại email xác nhận
                  </Button>
                  <p className="m-0 mt-1.5 text-xs text-gray-500">
                    {resent ? `Đã gửi ${resent.emailSendCount} lần. Hạn mới ${fmt(resent.expiresAt)}.` : 'Liên kết xác nhận cũ sẽ bị vô hiệu hóa.'}
                  </p>
                </div>
              )}
              {selected.status === 'BLOCKED_DUPLICATE' && (
                <Button block size="large" className="mt-4" onClick={() => navigate(`/affiliate/disputes?submissionId=${selected.submissionId}`)}>Gửi khiếu nại</Button>
              )}
              {selected.code === 'LEFT_IN_WARRANTY' && (
                // The job is reopened for a free replacement; a new referral to it fills the slot automatically.
                <div className="mt-4 rounded-xl border border-solid border-amber-200/80 bg-amber-50/70 p-3.5">
                  <p className="m-0 text-[13px] leading-relaxed text-slate-700">
                    Doanh nghiệp đang tuyển người thay miễn phí cho vị trí này. Bạn có thể giới thiệu ứng viên mới.
                  </p>
                  <Button
                    type="primary"
                    block
                    className="affiliate-cta mt-2.5 !h-11 font-semibold"
                    onClick={() => navigate(`/affiliate/submit-candidate?job=${selected.jobId}`)}
                  >
                    Giới thiệu ứng viên thay thế
                  </Button>
                </div>
              )}
              {selected.status === 'CONSENT_EXPIRED' && (
                <Button
                  type="primary"
                  block
                  size="large"
                  className="affiliate-cta mt-4 font-semibold"
                  onClick={() => navigate(`/affiliate/submit-candidate?job=${selected.jobId}&candidate=${selected.candidateId}`)}
                >
                  Giới thiệu lại
                </Button>
              )}
              <Button
                block
                size="large"
                className="mt-2.5 font-semibold text-[#0284C7] border-sky-200 hover:!border-[#0284C7] hover:!text-[#0369A1]"
                onClick={() => navigate(`/affiliate/submissions/${selected.submissionId}`)}
              >
                Xem đầy đủ
              </Button>
            </aside>
          )}
        </div>
      )}
    </div>
  );
};

export const AffiliateSubmissionDetailPage: React.FC = () => {
  const { message } = AntApp.useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canResend = useAuthStore((state) => state.hasPermission('submission.consent.resend_own'));
  const { submissionId = '' } = useParams();
  const [retryUntil, setRetryUntil] = useState<number | null>(null);
  const [retryRemaining, setRetryRemaining] = useState(0);
  const [resentInThisView, setResentInThisView] = useState(false);
  const detail = useQuery({
    queryKey: [...keys.submissions, 'detail', submissionId],
    queryFn: () => affiliateApi.submissionDetail(submissionId),
    enabled: Boolean(submissionId),
  });

  useEffect(() => {
    if (!retryUntil) return;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((retryUntil - Date.now()) / 1000));
      setRetryRemaining(remaining);
      if (remaining === 0) setRetryUntil(null);
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [retryUntil]);

  const resend = useMutation({
    mutationFn: () => affiliateApi.resendConsent(submissionId),
    onSuccess: async (result) => {
      setResentInThisView(true);
      if (result.emailDeliveryStatus === 'FAILED') message.warning(result.message);
      else message.success(result.message);
      await queryClient.invalidateQueries({ queryKey: keys.submissions });
    },
    onError: async (error) => {
      const apiError = getApiError(error, 'Chưa gửi lại được yêu cầu xác nhận.');
      const serverTimestamp = apiError.message.match(
        /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/
      )?.[0];
      const retryAt = apiError.retryAfterSeconds
        ? Date.now() + apiError.retryAfterSeconds * 1000
        : serverTimestamp
          ? Date.parse(serverTimestamp)
          : undefined;
      if (retryAt && retryAt > Date.now()) setRetryUntil(retryAt);
      message.error(apiError.message);
      if (apiError.status === 409) await queryClient.invalidateQueries({ queryKey: keys.submissions });
    },
  });

  if (detail.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (detail.isError || !detail.data) {
    return (
      <Surface className="p-6">
        <Alert
          type="error"
          showIcon
          message="Không tải được chi tiết lượt giới thiệu"
          description={getApiErrorMessage(detail.error)}
          action={<Button onClick={() => navigate('/affiliate/submissions')}>Về danh sách</Button>}
        />
      </Surface>
    );
  }

  const submission = detail.data;
  const status = submissionStatus(submission.status);
  const reasonIsActionable = ['CONSENT_REJECTED', 'BLOCKED_DUPLICATE', 'BLOCKED_CLIENT_OWNED', 'REJECTED_INVALID', 'JOB_UNAVAILABLE', 'CANCELLED'].includes(submission.status);
  const consentResolved = !['RECEIVED', 'PENDING_CONSENT', 'PENDING_IDENTITY_REVIEW'].includes(submission.status);
  const detailMilestones = [
    { label: 'Đã gửi yêu cầu', caption: fmt(submission.submittedAt), complete: true },
    {
      label: consentResolved ? 'Đã có phản hồi' : 'Chờ ứng viên phản hồi',
      caption: submission.consentRespondedAt ? fmt(submission.consentRespondedAt) : `Hạn ${fmt(submission.consentExpiresAt)}`,
      complete: consentResolved,
      current: !consentResolved,
    },
    {
      label: submission.applicationId
        ? 'Đã tạo hồ sơ ứng tuyển'
        : reasonIsActionable
          ? 'Không tạo hồ sơ ứng tuyển'
          : 'Chưa tạo hồ sơ ứng tuyển',
      caption: submission.attributionId
        ? 'Quyền giới thiệu đã được ghi nhận'
        : reasonIsActionable
          ? status.label
          : 'Thực hiện sau khi ứng viên đồng ý',
      complete: Boolean(submission.applicationId && submission.attributionId),
      current: consentResolved && !submission.applicationId && !reasonIsActionable,
    },
  ];
  const sentAt = submission.consentEmailSentAt ?? submission.consentRequestedAt ?? submission.submittedAt;
  const consentWindow =
    submission.status === 'PENDING_CONSENT' && submission.consentExpiresAt
      ? (() => {
          const start = dayjs(sentAt).valueOf();
          const end = dayjs(submission.consentExpiresAt).valueOf();
          const used = end > start ? Math.min(100, Math.max(0, ((Date.now() - start) / (end - start)) * 100)) : 100;
          return { used: Math.round(used), left: dayjs(submission.consentExpiresAt).fromNow(true) };
        })()
      : null;

  return (
    <div className="affiliate-submission-detail">
      <button
        type="button"
        className="mb-3 inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-sm font-medium text-[#0284C7] hover:text-[#0369A1]"
        onClick={() => navigate('/affiliate/submissions')}
      >
        <ArrowLeftOutlined aria-hidden /> Lượt giới thiệu
      </button>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border border-solid border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="flex items-start gap-3.5">
              <Initials name={submission.candidateName} size={46} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="m-0 text-xl font-bold text-gray-900">{submission.candidateName}</h1>
                  <StatusChip tone={status.tone}>{status.label}</StatusChip>
                </div>
                <div className="mt-1 text-sm text-gray-600">
                  {submission.jobTitle}
                  {submission.companyName ? ` · ${submission.companyName}` : ''}
                </div>
              </div>
            </div>
            <p className="m-0 mt-3.5 rounded-lg bg-slate-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-slate-700">
              {status.hint}
            </p>
            <dl className="m-0 mt-4 grid grid-cols-1 sm:grid-cols-3 gap-x-5 gap-y-3.5 border-0 border-t border-solid border-slate-100 pt-4 text-[13px]">
              <div><dt className="text-xs font-medium text-slate-500">Email</dt><dd className="m-0 mt-0.5 break-all font-medium text-slate-900">{submission.candidateEmail || 'Chưa cung cấp'}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">Số điện thoại</dt><dd className="m-0 mt-0.5 font-medium text-slate-900 tabular-nums">{submission.candidatePhone || 'Chưa cung cấp'}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">Gửi lúc</dt><dd className="m-0 mt-0.5 font-medium text-slate-900 tabular-nums">{fmt(submission.submittedAt)}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">CV</dt><dd className="m-0 mt-0.5 truncate font-medium text-slate-900" title={submission.cvTitle || submission.cvFileName || ''}>{submission.cvTitle || submission.cvFileName || 'Chưa có tên CV'}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">Hồ sơ ứng tuyển</dt><dd className={`m-0 mt-0.5 font-semibold ${submission.applicationId ? 'text-emerald-700' : 'text-slate-500'}`}>{submission.applicationId ? 'Đã được tạo' : 'Chưa được tạo'}</dd></div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Ghi nhận nguồn</dt>
                <dd className={`m-0 mt-0.5 font-semibold ${submission.attributionId ? 'text-emerald-700' : reasonIsActionable ? 'text-red-700' : 'text-slate-500'}`}>
                  {submission.attributionId
                    ? 'Đã ghi nhận cho bạn'
                    : reasonIsActionable
                      ? 'Không được ghi nhận'
                      : 'Có sau khi ứng viên đồng ý'}
                </dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="aff-consent" className="rounded-xl border border-solid border-slate-200/80 bg-white p-5 shadow-sm">
            <h2 id="aff-consent" className="m-0 mb-3 text-[15px] font-bold text-gray-900">Xác nhận của ứng viên</h2>
            {consentWindow && (
              <div className="mb-4 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-700">
                    <ClockCircleOutlined className="text-[#0284C7]" />
                    <span>Thời hạn xác nhận</span>
                  </span>
                  <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-700 border border-amber-200/70">
                    Còn {consentWindow.left}
                  </span>
                </div>
                <div
                  className="my-2.5 h-2 overflow-hidden rounded-full bg-slate-200/80"
                  role="progressbar"
                  aria-label="Thời gian đã qua của lời mời"
                  aria-valuenow={consentWindow.used}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-full bg-[#0284C7] transition-all duration-300"
                    style={{ width: `${Math.max(3, consentWindow.used)}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 text-slate-500">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#0284C7]" />
                    <span>Gửi email: <b className="font-medium text-slate-700">{fmt(sentAt)}</b></span>
                  </span>
                  <span className="flex items-center gap-1.5 text-slate-500">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    <span>Hết hạn: <b className="font-semibold text-amber-700">{fmt(submission.consentExpiresAt)}</b></span>
                  </span>
                </div>
              </div>
            )}
            {!consentWindow && <dl className="m-0 grid grid-cols-3 gap-x-5 gap-y-2 text-[13px] max-sm:grid-cols-1">
              <div><dt className="text-gray-500">Đã gửi email</dt><dd className="m-0 tabular-nums">{fmt(submission.consentEmailSentAt)}</dd></div>
              <div><dt className="text-gray-500">Hạn xác nhận</dt><dd className="m-0 tabular-nums">{fmt(submission.consentExpiresAt)}</dd></div>
              <div><dt className="text-gray-500">Thời gian phản hồi</dt><dd className="m-0 tabular-nums">{fmt(submission.consentRespondedAt)}</dd></div>
            </dl>}
            {submission.status === 'BLOCKED_DUPLICATE' ? (
              <Alert
                className="mt-4"
                type="warning"
                showIcon
                message="Lý do bị chặn do trùng"
                description={
                  submission.reason ||
                  'Hệ thống xác định ứng viên đã có hồ sơ hợp lệ trước đó trong tin tuyển dụng này. Vì lý do bảo mật, thông tin hồ sơ gốc và Affiliate giới thiệu trước không được hiển thị.'
                }
              />
            ) : (
              submission.reason && reasonIsActionable && <Alert className="mt-4" type="info" showIcon message="Lý do cần lưu ý" description={submission.reason} />
            )}
            {submission.status === 'PENDING_CONSENT' && (
              <Alert
                className="mt-4"
                type="warning"
                showIcon
                message="Đang chờ ứng viên xác nhận"
                description="Hồ sơ ứng tuyển và quyền ghi nhận của bạn chỉ được tạo sau khi ứng viên xác nhận cho phép giới thiệu vào vị trí này."
              />
            )}
            {resend.data && (
              <Alert
                className="mt-4"
                type={resend.data.emailDeliveryStatus === 'FAILED' ? 'warning' : 'success'}
                showIcon
                message={resend.data.message}
                description={`Hạn xác nhận mới: ${fmt(resend.data.expiresAt)} · Đã gửi ${resend.data.emailSendCount} lần.`}
              />
            )}
            {submission.status === 'PENDING_CONSENT' && canResend && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button
                  icon={<MailOutlined />}
                  loading={resend.isPending}
                  disabled={resentInThisView || retryRemaining > 0}
                  onClick={() => resend.mutate()}
                  className="!border-[#0284C7] !text-[#0284C7] hover:!bg-sky-50 font-semibold"
                >
                  {retryRemaining > 0
                    ? `Thử lại sau ${retryRemaining} giây`
                    : resentInThisView
                      ? 'Đã gửi lại yêu cầu'
                      : 'Gửi lại yêu cầu xác nhận'}
                </Button>
                <span className="text-xs text-gray-500">Liên kết xác nhận cũ sẽ bị vô hiệu hóa.</span>
              </div>
            )}
          </section>

          <section aria-labelledby="aff-history" className="rounded-xl border border-solid border-slate-200/80 bg-white p-5 shadow-sm">
            <h2 id="aff-history" className="m-0 mb-3.5 text-[15px] font-bold text-gray-900">Tiến trình</h2>
            <ol className="m-0 ml-1.5 list-none space-y-4 border-0 border-l-2 border-solid border-slate-200 p-0">
              {detailMilestones.map((m) => (
                <li key={m.label} className="relative pl-5">
                  <span
                    aria-hidden
                    className={`absolute -left-[6px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-white ${m.complete ? 'bg-[#0284C7]' : m.current ? 'bg-amber-500' : 'bg-slate-300'}`}
                  />
                  <span className={`block font-semibold ${m.complete || m.current ? 'text-gray-900' : 'text-gray-400'}`}>{m.label}</span>
                  <span className="mt-0.5 block text-xs text-gray-500">{m.caption}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-24 xl:self-start">
          {submission.jobId && <CommissionEstimateCard jobId={submission.jobId} />}
          {submission.status === 'BLOCKED_DUPLICATE' && (
            <section className="rounded-xl border border-solid border-red-200 bg-red-50/80 p-4">
              <h2 className="m-0 mb-1.5 text-sm font-bold text-red-800">Lượt này bị chặn vì trùng</h2>
              <p className="m-0 mb-3 text-[13px] leading-relaxed text-red-900">Bạn không thấy thông tin của Affiliate kia. Nếu bạn giới thiệu trước, hãy gửi khiếu nại kèm bằng chứng.</p>
              <Button danger block size="large" onClick={() => navigate(`/affiliate/disputes?submissionId=${submission.submissionId}`)}>Gửi khiếu nại</Button>
            </section>
          )}
          <div className="space-y-2.5">
            {submission.status === 'CONSENT_EXPIRED' && submission.jobId && (
              <Button
                type="primary"
                block
                size="large"
                className="affiliate-cta font-semibold"
                onClick={() => navigate(`/affiliate/submit-candidate?job=${submission.jobId}&candidate=${submission.candidateId}`)}
              >
                Giới thiệu lại
              </Button>
            )}
            {submission.candidateId && (
              <Button
                block
                size="large"
                className="font-medium"
                onClick={() => navigate(`/affiliate/candidates/${submission.candidateId}`)}
              >
                Xem hồ sơ ứng viên
              </Button>
            )}
            <Button
              block
              size="large"
              className="font-medium"
              onClick={() => navigate(`/affiliate/jobs/${submission.jobId}`)}
            >
              Xem việc làm
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
};

// ─── Candidate library ──────────────────────────────────────────────────────

export const AffiliateCandidatesPage: React.FC = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: [...keys.library, 'list', search, page],
    queryFn: () => affiliateApi.library({ search: search || undefined, page, pageSize: 10 }),
    placeholderData: (prev) => prev,
  });

  return (
    <div className="affiliate-candidates-page">
      <AffiliatePageHeader
        title="Kho ứng viên"
        description="Ứng viên từng đồng ý qua lời giới thiệu của bạn. Dùng lại CV cho job mới."
      />
      <form
        role="search"
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setSearch(draft.trim());
        }}
      >
        <Input
          aria-label="Tìm ứng viên"
          allowClear
          prefix={<SearchOutlined aria-hidden />}
          placeholder="Tên, email hoặc số điện thoại"
          value={draft}
          className="!h-10 min-w-[240px] flex-[2_1_280px]"
          onChange={(e) => {
            setDraft(e.target.value);
            if (!e.target.value) setSearch('');
          }}
        />
        <Button type="primary" htmlType="submit" className="!bg-[#0369A1] !border-0 text-white font-semibold shadow-sm shadow-sky-500/20 hover:opacity-95 !h-10 px-5">Tìm</Button>
      </form>
      <p className="m-0 mb-3 mt-4 text-sm text-slate-600">{list.isLoading ? 'Đang tải…' : `${list.data?.total ?? 0} ứng viên · CV lưu theo từng lượt giới thiệu`}</p>
      {list.isError ? (
        <Alert type="error" showIcon message="Không tải được kho ứng viên" description={getApiErrorMessage(list.error)} action={<Button onClick={() => list.refetch()}>Thử lại</Button>} />
      ) : list.isLoading ? (
        <div className="rounded-xl border border-solid border-slate-200/80 bg-white p-4 shadow-sm space-y-3">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} active avatar paragraph={{ rows: 1 }} />)}
        </div>
      ) : (list.data?.items ?? []).length === 0 ? (
        <div className="rounded-xl border border-solid border-slate-200/80 bg-white px-4 py-12 text-center shadow-sm">
          <div className="font-semibold text-gray-900">{search ? 'Không tìm thấy ứng viên' : 'Kho ứng viên đang trống'}</div>
          <p className="m-0 mt-1 text-sm text-gray-600">Ứng viên đồng ý qua lời giới thiệu của bạn sẽ được lưu ở đây.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-solid border-slate-200/80 bg-white shadow-sm">
          <div className="hidden md:grid md:grid-cols-[minmax(0,2fr)_minmax(170px,1fr)_140px_200px] items-center gap-4 border-0 border-b border-solid border-slate-200/80 bg-slate-50/70 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>Ứng viên</span>
            <span>CV &amp; Lịch sử</span>
            <span>Gần nhất</span>
            <span className="text-right">Thao tác</span>
          </div>
          <div className="divide-y divide-slate-100">
            {(list.data?.items ?? []).map((c) => (
              <div
                key={c.candidateId}
                className="grid grid-cols-1 md:grid-cols-[minmax(0,2fr)_minmax(170px,1fr)_140px_200px] items-center gap-3 md:gap-4 px-5 py-3.5 transition-colors hover:bg-slate-50/70"
              >
                <button
                  type="button"
                  className="flex min-w-0 cursor-pointer items-center gap-3 border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-sky-600 rounded-lg"
                  onClick={() => navigate(`/affiliate/candidates/${c.candidateId}`)}
                >
                  <Initials name={c.fullName} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-slate-900 hover:text-[#0369A1]">{c.fullName}</span>
                    <span className="block truncate text-[13px] text-slate-500">
                      {[c.email, c.phone].filter(Boolean).join(' · ') || 'Chưa có thông tin liên hệ'}
                    </span>
                  </span>
                </button>

                <div className="flex flex-wrap items-center gap-2 text-[13px] tabular-nums">
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      c.activeCvCount > 0
                        ? 'bg-sky-50 text-sky-800 border border-sky-200/70'
                        : 'bg-slate-100 text-slate-600 border border-slate-200/70'
                    }`}
                  >
                    {c.activeCvCount > 0 ? `${c.activeCvCount} CV` : 'Chưa có CV'}
                  </span>
                  <span className="text-slate-600">{c.acceptedSubmissionCount} lượt</span>
                </div>

                <div className="text-[13px] text-slate-500 tabular-nums">
                  {c.lastSubmittedAt ? dayjs(c.lastSubmittedAt).fromNow() : '—'}
                </div>

                <div className="flex items-center justify-start md:justify-end gap-2">
                  <Button
                    size="middle"
                    onClick={() => navigate(`/affiliate/candidates/${c.candidateId}`)}
                  >
                    Xem hồ sơ
                  </Button>
                  <Button
                    size="middle"
                    type="primary"
                    className="!bg-[#0369A1] !border-0 text-white font-semibold shadow-sm shadow-sky-500/20 hover:opacity-95"
                    onClick={() => navigate(`/affiliate/submit-candidate?candidate=${c.candidateId}`)}
                  >
                    Giới thiệu
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {(list.data?.total ?? 0) > 10 && (
        <div className="mt-4 flex justify-end">
          <Pagination current={page} pageSize={10} total={list.data?.total ?? 0} showSizeChanger={false} onChange={setPage} />
        </div>
      )}
      <p className="m-0 mt-4 rounded-xl border border-solid border-sky-200/80 bg-sky-50/70 px-4 py-3 text-[13px] text-sky-950 font-medium leading-relaxed">Mỗi lần giới thiệu vào job mới, ứng viên vẫn nhận email và phải đồng ý lại cho job đó.</p>

    </div>
  );
};

export const AffiliateCandidateDetailPage: React.FC = () => {
  const navigate = useNavigate();
  const openSigned = useOpenSignedUrl();
  const { candidateId = '' } = useParams();
  const detail = useQuery({
    queryKey: [...keys.library, 'detail', candidateId],
    queryFn: () => affiliateApi.libraryDetail(candidateId),
    enabled: Boolean(candidateId),
  });
  const referrals = useQuery({
    queryKey: [...keys.submissions, 'candidate', candidateId],
    queryFn: () => affiliateApi.submissions({ candidateId, page: 1, pageSize: 20 }),
    enabled: Boolean(candidateId),
  });
  const c = detail.data;

  return (
    <div>
      <button
        type="button"
        className="mb-3 inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-sm font-medium text-[#0284C7] hover:text-[#0369A1]"
        onClick={() => navigate('/affiliate/candidates')}
      >
        <ArrowLeftOutlined aria-hidden /> Kho ứng viên
      </button>
      {detail.isError ? (
        <Alert type="error" showIcon message="Không tải được hồ sơ ứng viên" description={getApiErrorMessage(detail.error)} />
      ) : detail.isLoading || !c ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : (
        <div className="space-y-4">
          <section className="flex flex-wrap items-center gap-4 rounded-xl border border-solid border-slate-200/80 bg-white p-5 shadow-sm">
            <Initials name={c.fullName} size={64} />
            <div className="min-w-0 flex-[1_1_260px]">
              <h1 className="m-0 text-xl font-bold text-gray-900">{c.fullName}</h1>
              <div className="text-[13px] text-gray-600">{[c.email, c.phone].filter(Boolean).join(' · ') || 'Chưa có thông tin liên hệ'}</div>
              <div className="mt-0.5 text-[13px] text-gray-500">{c.hasAccount ? 'Đã có tài khoản HR Connect' : 'Chưa có tài khoản HR Connect'}</div>
            </div>
            <Button type="primary" size="large" className="affiliate-cta" onClick={() => navigate(`/affiliate/submit-candidate?candidate=${c.candidateId}`)}>
              Giới thiệu vào job khác
            </Button>
          </section>

          <section aria-labelledby="aff-cand-cvs" className="rounded-xl border border-solid border-slate-200/80 bg-white shadow-sm overflow-hidden">
            <h2 id="aff-cand-cvs" className="m-0 border-0 border-b border-solid border-slate-100 bg-slate-50/60 px-4 py-3.5 text-[15px] font-bold text-gray-900">CV đã lưu ({c.cvs.length})</h2>
            {c.cvs.length === 0 && <p className="m-0 px-4 py-6 text-center text-sm text-gray-600">Ứng viên chưa có CV.</p>}
            <ul className="m-0 list-none p-0">
              {c.cvs.map((cv) => (
                <li key={cv.cvId} className="flex flex-wrap items-center gap-3 border-0 border-b border-solid border-slate-100 px-4 py-3.5 last:border-b-0 hover:bg-slate-50/60 transition-colors">
                  <span aria-hidden className="flex h-11 w-9 shrink-0 items-center justify-center rounded border border-solid border-rose-200 bg-rose-50 text-[10px] font-bold text-rose-700">PDF</span>
                  <div className="min-w-0 flex-[1_1_220px]">
                    <div className="truncate font-semibold text-gray-900">{cv.title || cv.fileName}</div>
                    <div className="text-xs text-gray-500">{cv.status === 'ACTIVE' ? 'Sẵn sàng sử dụng' : 'Không thể sử dụng'} · đã dùng {cv.acceptedSubmissionCount} lần · tải lên {dayjs(cv.createdAt).format('DD/MM/YYYY')}</div>
                  </div>
                  <Button icon={<EyeOutlined />} onClick={() => openSigned(() => affiliateApi.libraryCvUrl(c.candidateId, cv.cvId))}>Xem CV</Button>
                  {cv.status === 'ACTIVE' && (
                    <Button className="!bg-sky-50 !border-sky-200/80 !text-[#0284C7] font-semibold hover:!bg-sky-100" onClick={() => navigate(`/affiliate/submit-candidate?candidate=${c.candidateId}&cv=${cv.cvId}`)}>Dùng CV này</Button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="aff-cand-refs" className="rounded-xl border border-solid border-slate-200/80 bg-white shadow-sm overflow-hidden">
            <h2 id="aff-cand-refs" className="m-0 border-0 border-b border-solid border-slate-100 bg-slate-50/60 px-4 py-3.5 text-[15px] font-bold text-gray-900">Các lần bạn giới thiệu</h2>
            {referrals.isLoading ? (
              <div className="p-4"><Skeleton active paragraph={{ rows: 2 }} /></div>
            ) : (referrals.data?.items ?? []).length === 0 ? (
              <p className="m-0 px-4 py-6 text-center text-sm text-gray-600">Chưa có lượt giới thiệu nào.</p>
            ) : (
              <ul className="m-0 list-none p-0">
                {(referrals.data?.items ?? []).map((r) => {
                  const st = submissionStatus(r.status);
                  return (
                    <li key={r.submissionId} className="flex flex-wrap items-center gap-3 border-0 border-b border-solid border-slate-100 px-4 py-3.5 last:border-b-0 hover:bg-slate-50/60 transition-colors">
                      <button type="button" className="min-w-0 flex-[1_1_220px] cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-gray-900 hover:text-[#0284C7] transition-colors" onClick={() => navigate(`/affiliate/submissions/${r.submissionId}`)}>{r.jobTitle}</button>
                      <StatusChip tone={st.tone}>{st.label}</StatusChip>
                      <span className="text-[13px] tabular-nums text-gray-600">{dayjs(r.submittedAt).format('DD/MM/YYYY')}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

// ─── Attributions ───────────────────────────────────────────────────────────

export const AffiliateAttributionsPage: React.FC = () => {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [selectedAttribution, setSelectedAttribution] = useState<AffiliateAttribution | null>(null);
  const list = useQuery({
    queryKey: ['aff-attributions', 'all'],
    queryFn: () => readAllPages((p) => affiliateApi.attributions({ page: p, pageSize: 100 })),
    placeholderData: (prev) => prev,
  });
  const allAttributions = useMemo(() => list.data ?? [], [list.data]);
  const statusOptions = useMemo(() => {
    const keys = Array.from(new Set(allAttributions.map((a) => a.status)));
    return [
      { value: 'ALL', label: 'Tất cả trạng thái' },
      ...keys.map((k) => ({ value: k, label: ATTRIBUTION_STATUS[k]?.label ?? k })),
    ];
  }, [allAttributions]);
  const filteredAttributions = useMemo(() => {
    return allAttributions.filter((a) => {
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      return matchesSearch(
        searchText,
        a.candidateName,
        a.jobTitle,
        a.attributionId,
        a.applicationId
      );
    });
  }, [allAttributions, searchText, statusFilter]);
  const hasFilter = searchText.trim().length > 0 || statusFilter !== 'ALL';
  const attributionRuleLabel = (rule: string) => {
    const labels: Record<string, string> = {
      FIRST_TOUCH: 'Ghi nhận lượt giới thiệu đầu tiên',
      FIRST_ACCEPTED: 'Hồ sơ hợp lệ đầu tiên',
      FIRST_ACCEPTED_SUBMISSION: 'Hồ sơ được ứng viên đồng ý đầu tiên',
      CANDIDATE_CONSENT_THEN_FIRST_ACCEPTED: 'Ứng viên đồng ý và hồ sơ hợp lệ đầu tiên',
      EARLIEST_CANDIDATE_CONFIRMED_VALID_SUBMISSION: 'Xác nhận hợp lệ sớm nhất của ứng viên',
      DISPUTE_RESOLUTION: 'Kết quả giải quyết khiếu nại',
    };
    return labels[rule] ?? 'Theo quy tắc ghi nhận của hệ thống';
  };
  const columns: ColumnsType<AffiliateAttribution> = [
    { title: 'Ứng viên', dataIndex: 'candidateName', render: (v: string) => <span className="font-semibold text-gray-900">{v}</span> },
    { title: 'Việc làm', dataIndex: 'jobTitle', ellipsis: true, render: (v: string) => <Tooltip title={v}><span className="text-[13px]">{v}</span></Tooltip> },
    { title: 'Quy tắc', dataIndex: 'attributionRule', render: (v: string) => <span className="text-[13px] text-gray-600">{attributionRuleLabel(v)}</span> },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      width: 150,
      render: (v: string) => {
        const st = ATTRIBUTION_STATUS[v] ?? { label: v, tone: 'neutral' as const };
        return <StatusChip tone={st.tone}>{st.label}</StatusChip>;
      },
    },
    { title: 'Ghi nhận lúc', dataIndex: 'establishedAt', width: 150, render: (v: string) => <span className="text-[13px] tabular-nums text-gray-600">{fmt(v)}</span> },
    {
      title: <span className="sr-only">Thao tác</span>,
      key: 'a',
      width: 90,
      render: (_, r) => (
        <button
          type="button"
          className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-[#0284C7] hover:text-[#0369A1]"
          onClick={() => setSelectedAttribution(r)}
        >
          Chi tiết
        </button>
      ),
    },
  ];
  return (
    <div className="affiliate-attributions-page">
      <AffiliatePageHeader
        title="Ghi nhận nguồn"
        description="Ứng viên đã xác nhận bạn là người giới thiệu."
        actions={<Button size="large" icon={<TrophyOutlined />} className="!border-emerald-300 !bg-emerald-50 !text-emerald-700 hover:!bg-emerald-100 font-semibold" onClick={() => navigate('/affiliate/commissions')}>Xem hoa hồng</Button>}
      />
      <p className="m-0 mb-3.5 rounded-xl border border-solid border-sky-200/80 bg-sky-50/70 px-4 py-3 text-[13px] leading-relaxed text-sky-950 font-medium">
        Ghi nhận nguồn là bằng chứng bạn là người giới thiệu ứng viên vào job. Chỉ lượt hợp lệ đầu tiên được ghi nhận, và hoa hồng tính theo ghi nhận này. Hiện có <strong>{allAttributions.length}</strong> ghi nhận.
      </p>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <Input
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="Tìm theo tên ứng viên, việc làm, mã ghi nhận..."
          aria-label="Tìm kiếm ghi nhận nguồn"
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            setPage(1);
          }}
          className="w-full sm:w-[320px]"
        />
        <Select
          aria-label="Lọc trạng thái ghi nhận"
          value={statusFilter}
          onChange={(val) => {
            setStatusFilter(val);
            setPage(1);
          }}
          options={statusOptions}
          className="w-full sm:w-[200px]"
        />
      </div>
      <Surface>
        <Table<AffiliateAttribution>
          className="admin-soft-table affiliate-attribution-table w-full table-auto"
          rowKey="attributionId"
          columns={columns}
          dataSource={filteredAttributions}
          loading={list.isFetching}
          scroll={{ x: 760 }}
          pagination={{ current: page, pageSize: 10, total: filteredAttributions.length, showSizeChanger: false, hideOnSinglePage: true, onChange: setPage }}
          locale={{
            emptyText: hasFilter ? (
              <div className="py-10 text-slate-600">
                <div>Không tìm thấy ghi nhận nguồn phù hợp.</div>
                <Button className="mt-3" onClick={() => { setSearchText(''); setStatusFilter('ALL'); setPage(1); }}>
                  Đặt lại bộ lọc
                </Button>
              </div>
            ) : (
              <div className="py-10 text-slate-600">Chưa có ghi nhận nào. Ghi nhận được tạo sau khi ứng viên đồng ý.</div>
            ),
          }}
        />
      </Surface>

      {/* Modal chi tiết Ghi nhận nguồn */}
      <Modal
        open={Boolean(selectedAttribution)}
        onCancel={() => setSelectedAttribution(null)}
        footer={null}
        centered
        width={560}
        title={
          <div className="flex items-center gap-2 text-base font-bold text-slate-900">
            <SafetyCertificateOutlined className="text-[#0284C7]" />
            <span>Chi tiết ghi nhận nguồn ứng viên</span>
          </div>
        }
      >
        {selectedAttribution && (
          <div className="pt-2">
            {/* Thẻ ứng viên và vị trí */}
            <div className="rounded-xl border border-solid border-slate-200/80 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="text-base font-bold text-slate-900">{selectedAttribution.candidateName}</div>
                <StatusChip tone={(ATTRIBUTION_STATUS[selectedAttribution.status] ?? { tone: 'neutral' as const }).tone}>
                  {(ATTRIBUTION_STATUS[selectedAttribution.status] ?? { label: selectedAttribution.status }).label}
                </StatusChip>
              </div>
              <div className="mt-1 text-[13.5px] font-medium text-slate-700">
                Vị trí tuyển dụng: <span className="font-semibold text-slate-900">{selectedAttribution.jobTitle}</span>
              </div>
            </div>

            {/* Thông tin pháp lý & bảo hộ nguồn */}
            <dl className="mt-4 grid grid-cols-1 gap-y-3 rounded-xl border border-solid border-slate-100 bg-white p-4 text-[13px] sm:grid-cols-2 gap-x-4">
              <div>
                <dt className="text-slate-500">Mã ghi nhận nguồn</dt>
                <dd className="m-0 mt-0.5 font-mono text-xs font-semibold text-slate-800 break-all">{selectedAttribution.attributionId}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Mã đơn ứng tuyển</dt>
                <dd className="m-0 mt-0.5 font-mono text-xs font-semibold text-slate-800 break-all">{selectedAttribution.applicationId || 'Đang đồng bộ'}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-slate-500">Cơ chế xác lập quyền giới thiệu</dt>
                <dd className="m-0 mt-0.5 font-semibold text-slate-800">{attributionRuleLabel(selectedAttribution.attributionRule)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Thời điểm xác lập</dt>
                <dd className="m-0 mt-0.5 font-semibold text-slate-800 tabular-nums">{fmt(selectedAttribution.establishedAt)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Thời hạn bảo hộ nguồn</dt>
                <dd className="m-0 mt-0.5 font-semibold text-emerald-700">90 ngày độc quyền cho CTV</dd>
              </div>
            </dl>

            <div className="mt-4 rounded-xl border border-solid border-sky-100 bg-sky-50/70 p-3.5 text-xs text-sky-900 leading-relaxed">
              <strong>Lưu ý bảo vệ quyền lợi:</strong> Khi nguồn đã được ghi nhận thành công, mọi khoản hoa hồng phát sinh từ lượt tuyển dụng này (khi ứng viên hoàn tất phỏng vấn, nhận việc và qua thời gian bảo hành) sẽ được tự động kết chuyển vào sổ cái hoa hồng của bạn.
            </div>

            {/* Các nút điều hướng nhanh */}
            <div className="mt-5 flex flex-wrap gap-2.5">
              <Button
                type="primary"
                className="affiliate-cta !h-10 flex-1 font-semibold"
                onClick={() => {
                  navigate(`/affiliate/submissions?candidateId=${selectedAttribution.candidateId}`);
                  setSelectedAttribution(null);
                }}
              >
                Xem tiến độ tuyển dụng
              </Button>
              <Button
                className="!h-10 flex-1 font-semibold border-slate-200 hover:border-[#0284C7] hover:text-[#0284C7]"
                onClick={() => {
                  navigate(`/affiliate/jobs/${selectedAttribution.jobId}`);
                  setSelectedAttribution(null);
                }}
              >
                Xem tin việc làm
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
