/**
 * @file ApplicationWorkbench.tsx
 * @description Shared application drawer for Internal HR and Client Company users.
 * It reads GET /recruitment/applications/{id} and renders exactly the actions the backend lists in
 * `allowedActions`, so each role only sees what it may do:
 *   Internal HR  → START_SCREENING (automatic), SHORTLIST, REJECT
 *   Client       → the above for CV_APPLICATION, plus MARK_BACKUP, interview scheduling and results,
 *                  backup decisions, offers, planned start date, confirm start of work, not started.
 * Every write sends the latest concurrencyToken and refreshes the caches afterwards.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntApp,
  Button,
  Checkbox,
  DatePicker,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Skeleton,
  Tag,
  Tooltip,
} from 'antd';
import { CheckCircleOutlined, CheckOutlined, CloseOutlined, EditOutlined, ExperimentOutlined, FileOutlined, HeartFilled, HistoryOutlined, InfoCircleOutlined, LoadingOutlined, LockOutlined, SendOutlined, VideoCameraOutlined, WarningOutlined } from '@ant-design/icons';
import { MATCH_TIER_STYLE, matchTierOf } from '@/features/screening/matchTierStyle';
import dayjs, { type Dayjs } from 'dayjs';
import { clientActionsApi, interviewHistoryApi, screeningApi, type ConfirmStartWorkInput } from '@/services/api/hrApi';
import { sourcingApi } from '@/services/api/sourcingApi';
import {
  SOURCING_REJECT_REASONS,
  SOURCING_STATUS_CONFIG,
  getRejectReasonLabel,
  getSourcingReviewDeadlineInfo,
} from '@/features/sourcing/sourcingUtils';
import { getApiError, getApiErrorMessage } from '@/services/apiClient';
import { deliveryFeedback, type CandidateDeliveryActionResult } from './candidateDeliveryFeedback';
import type { RecruitmentApplicationDetail } from '@/types/api/hr';
import { Initials, StatusDot } from '@/features/admin-console/ui';
import { CurrencyCodeSelect, currencyCodeRules } from '@/components/common/CurrencyCodeSelect';
import { hasInterviewStarted, isInterviewInProgress, isInterviewOverdue, useInterviewNow } from './interviewTiming';
import {
  INTERVIEW_RESULT,
  INTERVIEW_STATUS,
  OFFER_STATUS,
  REJECTION_REASONS,
  SERVICE_TYPE,
  aiFailureLabel,
  mergeAiEvidence,
  parseHighlights,
  parseRequirementResults,
  pick,
  reasonLabel,
  applicationStatusOf,
} from '@/features/hr-console/hrLabels';

export type WorkbenchAudience = 'hr' | 'client';

const FONT = "font-['Be_Vietnam_Pro',system-ui,sans-serif]";

const fmt = (v?: string | null, f = 'HH:mm DD/MM/YYYY') => (v ? dayjs(v).format(f) : '—');
const money = (v: number | null, c: string) => (v == null ? '—' : `${new Intl.NumberFormat('vi-VN').format(v)} ${c === 'VND' ? '₫' : c}`);
const formatOfferSalary = (amount: number | null | undefined, currency: string = 'VND') => {
  if (amount == null) return '—';
  return `${new Intl.NumberFormat('vi-VN').format(amount)} ${currency === 'VND' ? 'VNĐ' : currency}`;
};
const REQUIRED = [{ required: true, whitespace: true, message: 'Vui lòng nhập lý do.' }];

export const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex justify-between gap-4 border-0 border-t border-solid border-slate-100 py-2.5 text-sm first:border-t-0">
    <span className="shrink-0 text-slate-600">{label}</span>
    <span className="min-w-0 text-right font-medium text-slate-900">{children}</span>
  </div>
);

export const Panel: React.FC<{ title?: string; children: React.ReactNode; extra?: React.ReactNode }> = ({ title, children, extra }) => (
  <section className="rounded-2xl border border-solid border-slate-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
    {title && (
      <div className="mb-3.5 flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <h3 className="m-0 text-sm font-bold text-slate-900 tracking-tight">{title}</h3>
        {extra}
      </div>
    )}
    {children}
  </section>
);

type ModalKind =
  | 'reject'
  | 'schedule'
  | 'editInterview'
  | 'reschedule'
  | 'cancel'
  | 'result'
  | 'noshow'
  | 'rejectBackup'
  | 'offer'
  | 'withdraw'
  | 'plannedStart'
  | 'startWork'
  | 'notStarted'
  | 'clientRejectSourcing';

const MODAL_TITLE: Record<ModalKind, string> = {
  reject: 'Loại hồ sơ',
  schedule: 'Lên lịch phỏng vấn',
  editInterview: 'Chỉnh sửa thông tin lịch',
  reschedule: 'Dời lịch phỏng vấn',
  cancel: 'Hủy lịch phỏng vấn',
  result: 'Ghi kết quả phỏng vấn',
  noshow: 'Ghi nhận ứng viên vắng mặt',
  rejectBackup: 'Loại ứng viên dự phòng',
  offer: 'Offer cho ứng viên',
  withdraw: 'Thu hồi offer',
  plannedStart: 'Dời ngày nhận việc',
  startWork: 'Xác nhận ứng viên đã đi làm',
  notStarted: 'Ứng viên không nhận việc',
  clientRejectSourcing: 'Từ chối CV (CV Sourcing)',
};

const DANGER_MODALS: ModalKind[] = ['reject', 'cancel', 'noshow', 'rejectBackup', 'withdraw', 'notStarted', 'clientRejectSourcing'];
const INTERVIEW_TYPES = [
  { value: 'OFFLINE', label: 'Trực tiếp' },
  { value: 'ONLINE', label: 'Trực tuyến' },
];
const INTERVIEW_TYPE_LABEL: Record<string, string> = {
  ONLINE: 'Trực tuyến',
  OFFLINE: 'Trực tiếp',
  PHONE: 'Điện thoại',
};
const localizeTimelineText = (text?: string | null): string =>
  (text ?? '')
    .replace(/^(Cập nhật phỏng vấn Vòng \d+:\s*)(SCHEDULED|COMPLETED|CANCELLED|NO_SHOW)\b/, (_, prefix, code) =>
      `${prefix}${INTERVIEW_STATUS[code]?.label ?? code}`
    )
    .replace(/^(Kết quả phỏng vấn Vòng \d+:\s*)(PASS|FAIL|BACKUP)\b/, (_, prefix, code) =>
      `${prefix}${INTERVIEW_RESULT[code] ?? code}`
    )
    .replace(/^(Ghi nhận kết quả:\s*)(PASS|FAIL|BACKUP)\b/, (_, prefix, code) =>
      `${prefix}${INTERVIEW_RESULT[code] ?? code}`
    )
    .replace(/(Hình thức:\s*)(ONLINE|OFFLINE|PHONE)\b/, (_, prefix, code) =>
      `${prefix}${INTERVIEW_TYPE_LABEL[code] ?? code}`
    );
const notPast = (d: Dayjs) => d.isBefore(dayjs().startOf('day'));
const SALARY_BASIS_OPTIONS = [
  { value: 'GROSS', label: 'Gross' },
  { value: 'NET', label: 'Net' },
];
const SALARY_PERIOD_OPTIONS = [
  { value: 'MONTHLY', label: 'Theo tháng' },
  { value: 'ANNUAL', label: 'Theo năm' },
];
const NOT_STARTED_REASONS = [
  { value: 'CANDIDATE_NO_SHOW', label: 'Ứng viên không đến vào ngày hẹn' },
  { value: 'CANDIDATE_UNREACHABLE', label: 'Không liên hệ được ứng viên' },
  { value: 'CANDIDATE_ACCEPTED_OTHER_JOB', label: 'Ứng viên nhận công việc khác' },
  { value: 'CANDIDATE_PERSONAL_REASON', label: 'Lý do cá nhân / gia đình' },
  { value: 'EMPLOYER_CANCELLED', label: 'Doanh nghiệp dừng tiếp nhận' },
  { value: 'CANDIDATE_OTHER', label: 'Lý do khác' },
];

type StartWorkAttempt = { applicationId: string; input: ConfirmStartWorkInput };

export const invalidateRecruitment = async (
  qc: ReturnType<typeof useQueryClient>,
  applicationId?: string
) => {
  const promises: Promise<unknown>[] = [
    qc.invalidateQueries({
      predicate: (q) => {
        const k = String(q.queryKey[0] ?? '');
        return k.startsWith('hr-') || k.startsWith('client-');
      },
    }),
  ];
  if (applicationId) {
    promises.push(
      qc.invalidateQueries({ queryKey: ['hr-application', applicationId], refetchType: 'all' }),
      qc.invalidateQueries({ queryKey: ['hr-application-timeline', applicationId], refetchType: 'all' })
    );
  }
  await Promise.all(promises);
};

export const ApplicationWorkbench: React.FC<{
  applicationId?: string;
  audience: WorkbenchAudience;
  onClose: () => void;
}> = ({ applicationId, audience, onClose }) => {
  const { message, modal } = AntApp.useApp();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<ModalKind | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [historyInterviewId, setHistoryInterviewId] = useState<string | null>(null);
  const [offerHistoryOpen, setOfferHistoryOpen] = useState(false);
  const [form] = Form.useForm();
  const selectedInterviewType = Form.useWatch('interviewType', form);
  const watchedActualStartDate = Form.useWatch('actualStartDate', form);
  const startedFor = useRef<string>();
  const pendingStartWork = useRef<StartWorkAttempt>();

  const detail = useQuery({
    queryKey: ['hr-application', applicationId],
    queryFn: () => screeningApi.get(applicationId!),
    enabled: Boolean(applicationId),
  });

  const interviewHistory = useQuery({
    queryKey: ['interview-history', historyInterviewId],
    queryFn: () => interviewHistoryApi.get(historyInterviewId!),
    enabled: Boolean(historyInterviewId),
  });
  const timeline = useQuery({
    queryKey: ['hr-application-timeline', applicationId],
    queryFn: () => screeningApi.timeline(applicationId!),
    enabled: Boolean(applicationId),
  });

  const d = detail.data;
  const actions = d?.allowedActions ?? [];
  const has = (a: string) => actions.includes(a);
  const interview = (d?.interviews ?? []).filter((i) => i.status === 'SCHEDULED').sort((a, b) => (b.scheduledAt ?? '').localeCompare(a.scheduledAt ?? ''))[0];
  const now = useInterviewNow(interview);
  const interviewStarted = hasInterviewStarted(interview, now);
  const interviewOverdue = isInterviewOverdue(interview, now);
  const refetchDetail = detail.refetch;
  const prevInterviewStartedRef = useRef<{ interviewId?: string; started: boolean }>({
    interviewId: undefined,
    started: false,
  });
  useEffect(() => {
    const id = interview?.interviewId;
    const prev = prevInterviewStartedRef.current;
    if (id && prev.interviewId === id && !prev.started && interviewStarted) {
      void refetchDetail();
    }
    prevInterviewStartedRef.current = { interviewId: id, started: interviewStarted };
  }, [interview?.interviewId, interviewStarted, refetchDetail]);
  const effectiveInterviewType = open === 'reschedule' ? interview?.interviewType : selectedInterviewType;
  const sortedOffers = d ? [...(d.offers ?? [])].sort((a, b) => b.offerVersion - a.offerVersion) : [];
  const offer = sortedOffers[0];
  const previousOffers = sortedOffers.slice(1);
  const acceptedOffer = d?.offers?.find((o) => o.status === 'ACCEPTED') ?? offer;
  const actualStartDiffersFromPlan = Boolean(
    d?.plannedStartDate &&
      watchedActualStartDate &&
      !dayjs(watchedActualStartDate).isSame(dayjs(d.plannedStartDate), 'day')
  );
  const plannedStartChangeCount = (timeline.data ?? []).filter((event) => event.eventType === 'PLANNED_START_DATE_CHANGED').length;
  const agreedOfferStartDate = acceptedOffer?.startDate ? dayjs(acceptedOffer.startDate).startOf('day') : null;
  const latestPlannedStartDate = agreedOfferStartDate?.isValid() ? agreedOfferStartDate.add(60, 'day') : null;
  const plannedStartLimitReached = plannedStartChangeCount >= 3;

  // MF-03: opening an application starts screening (idempotent on the backend).
  const start = useMutation({
    mutationFn: (x: RecruitmentApplicationDetail) => screeningApi.startScreening(x.jobId, x.applicationId),
    onSuccess: async (res) => {
      if (res.changed) {
        await invalidateRecruitment(queryClient, applicationId);
        if (applicationId) {
          await Promise.all([detail.refetch(), timeline.refetch()]);
        }
      }
    },
  });
  useEffect(() => {
    if (d && d.allowedActions.includes('START_SCREENING') && startedFor.current !== d.applicationId) {
      startedFor.current = d.applicationId;
      start.mutate(d);
    }
  }, [d, start]);

  const isCvSourcing = d?.serviceTypeCode === 'CV_SOURCING';

  const sourcingDeliveries = useQuery({
    queryKey: ['sourcing-deliveries', d?.jobId],
    queryFn: () => sourcingApi.getDeliveries(d!.jobId),
    enabled: Boolean(d?.jobId && isCvSourcing),
  });

  const sourcingDelivery = sourcingDeliveries.data?.items.find((item) => item.applicationId === d?.applicationId);
  // The Client's review window comes from the job (sourcing summary); omit the number when it is not loaded.
  const reviewDays = sourcingDeliveries.data?.summary?.reviewDays;
  const reviewWindow = reviewDays ? ` trong ${reviewDays} ngày` : '';

  const refreshApplication = async () => {
    await invalidateRecruitment(queryClient, applicationId);
    if (applicationId) {
      await Promise.all([detail.refetch(), timeline.refetch()]);
    }
  };

  // Deliver CV to Client (Internal HR)
  const deliverMutation = useMutation({
    mutationFn: () => sourcingApi.deliverCvs(d!.jobId, [d!.applicationId]),
    onSuccess: async () => {
      message.success(`Đã giao CV cho khách hàng thành công. Doanh nghiệp sẽ phản hồi${reviewWindow}.`);
      await invalidateRecruitment(queryClient, applicationId);
      queryClient.invalidateQueries({ queryKey: ['sourcing-deliveries', d?.jobId] });
      if (applicationId) {
        await Promise.all([detail.refetch(), timeline.refetch()]);
      }
    },
    onError: (err) => {
      message.error(getApiErrorMessage(err, 'Không thể giao CV cho khách hàng.'));
    },
  });

  // Client accept/reject decision mutation
  const clientDecisionMutation = useMutation({
    mutationFn: (variables: { decision: 'ACCEPTED' | 'REJECTED'; reasonCode?: string; note?: string }) =>
      sourcingApi.decideDelivery(d!.jobId, sourcingDelivery!.deliveryId, variables),
    onSuccess: async (_res, vars) => {
      message.success(vars.decision === 'ACCEPTED' ? 'Đã chấp nhận CV thành công.' : 'Đã từ chối CV với lý do hợp lệ.');
      setOpen(null);
      // N23: show the new status at once instead of waiting for a page reload.
      queryClient.setQueryData<typeof sourcingDeliveries.data>(['sourcing-deliveries', d?.jobId], (old) =>
        old
          ? { ...old, items: old.items.map((item) => (item.deliveryId === sourcingDelivery?.deliveryId ? { ...item, status: vars.decision } : item)) }
          : old
      );
      await invalidateRecruitment(queryClient, applicationId);
      queryClient.invalidateQueries({ queryKey: ['sourcing-deliveries', d?.jobId] });
      await Promise.all([sourcingDeliveries.refetch(), detail.refetch(), timeline.refetch()]);
    },
    onError: (err) => {
      message.error(getApiErrorMessage(err, 'Không thể thực hiện phản hồi cho CV này.'));
    },
  });

  /** Runs one write; closes the modal and refreshes everything on success. */
  const run = useMutation({
    mutationFn: async (job: () => Promise<{ message?: string } | unknown>) => job(),
    onSuccess: async (res, _vars) => {
      pendingStartWork.current = undefined;
      message.success(deliveryFeedback(res as CandidateDeliveryActionResult | undefined, 'Đã cập nhật hồ sơ.'));
      setOpen(null);
      form.resetFields();
      await invalidateRecruitment(queryClient, applicationId);
      if (applicationId) {
        await Promise.all([detail.refetch(), timeline.refetch()]);
      }
    },
    onError: async (err) => {
      const attempt = pendingStartWork.current;
      pendingStartWork.current = undefined;
      const error = getApiError(err, 'Không thực hiện được thao tác.');
      if (attempt && error.code === 'REPLACEMENT_SLOT_ALREADY_FILLED') {
        modal.confirm({
          title: 'Suất thay thế không còn',
          content: 'Suất thay thế không còn. Nếu vẫn nhận ứng viên này thì sẽ tính phí như tuyển mới.',
          okText: 'Nhận như tuyển mới',
          cancelText: 'Hủy',
          onOk: async () => {
            try {
              const res = await clientActionsApi.confirmStartWork(attempt.applicationId, {
                ...attempt.input,
                acceptAsNewHire: true,
              });
              const msg = (res as { message?: string } | undefined)?.message;
              message.success(msg || 'Đã nhận ứng viên như một tuyển dụng mới.');
              setOpen(null);
              form.resetFields();
            } catch (retryError) {
              message.error(getApiErrorMessage(retryError, 'Không thể nhận ứng viên như tuyển mới.'));
            } finally {
              await invalidateRecruitment(queryClient, applicationId);
              if (applicationId) {
                await Promise.all([detail.refetch(), timeline.refetch()]);
              }
            }
          },
        });
      } else {
        message.error(error.message);
      }
      await invalidateRecruitment(queryClient, applicationId); // a 409 means someone else changed it
      if (applicationId) {
        await Promise.all([detail.refetch(), timeline.refetch()]);
      }
    },
  });
  const token = d?.concurrencyToken ?? '';

  /**
   * CV_SOURCING (Internal HR): shortlist, then hand the CV over. The shortlist commits on its own
   * (new concurrency token), so a failed hand-over (e.g. 409 consent / target reached) is a warning, not a failure.
   */
  const shortlistAndDeliver = useMutation({
    mutationFn: async ({ jobId, appId, reason }: { jobId: string; appId: string; reason?: string }) => {
      await screeningApi.updateStatus(jobId, appId, {
        targetStatus: 'SHORTLISTED',
        concurrencyToken: token,
        ...(reason ? { reason } : {}),
      });
      await refreshApplication();
      try {
        await sourcingApi.deliverCvs(jobId, [appId]);
        return { deliveryError: null as string | null };
      } catch (err) {
        return { deliveryError: getApiErrorMessage(err, 'Không thể giao CV cho khách hàng.') };
      }
    },
    onSuccess: async ({ deliveryError }) => {
      if (deliveryError) {
        message.warning(`Đã chuyển hồ sơ sang danh sách Đạt, nhưng chưa bàn giao được cho Doanh nghiệp: ${deliveryError}`, 6);
      } else {
        message.success(`Đã chọn và giao CV cho khách hàng thành công. Doanh nghiệp sẽ phản hồi${reviewWindow}.`);
        await refreshApplication();
      }
    },
    onError: async (err) => {
      message.error(getApiError(err, 'Không thực hiện được thao tác.').message);
      await refreshApplication(); // a 409 means someone else changed it
    },
    onSettled: async (_res, _err, vars) => {
      await queryClient.invalidateQueries({ queryKey: ['sourcing-deliveries', vars.jobId] });
    },
  });
  const isUpdating =
    run.isPending || start.isPending || deliverMutation.isPending || clientDecisionMutation.isPending || shortlistAndDeliver.isPending;
  const isRefetching = detail.isFetching || timeline.isFetching;
  const busy = isUpdating || isRefetching || Boolean(pendingAction);

  const retry = useMutation({
    mutationFn: () => screeningApi.retryAiScoring(applicationId!),
    onSuccess: async (res) => {
      message.success(res.message || 'Đã gửi yêu cầu AI chấm lại.');
      await invalidateRecruitment(queryClient, applicationId);
      if (applicationId) {
        await Promise.all([detail.refetch(), timeline.refetch()]);
      }
    },
    onError: (err) => message.error(getApiErrorMessage(err, 'Không gửi được yêu cầu chấm lại.')),
  });

  // Open the tab synchronously (popup blockers allow it), then point it at the signed link.
  const viewCv = useMutation({
    mutationFn: () => screeningApi.cvDownloadUrl(applicationId!),
  });
  const viewMaskedCv = useMutation({ mutationFn: () => screeningApi.maskedCv(applicationId!) });
  const openMaskedCv = () => {
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    viewMaskedCv.mutate(undefined, {
      onSuccess: (blob) => {
        const url = URL.createObjectURL(blob);
        if (tab) tab.location.href = url;
        else window.location.href = url;
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      onError: async (err) => {
        tab?.close();
        // Errors come back as a Blob because of responseType: 'blob'.
        const data = (err as { response?: { data?: unknown } })?.response?.data;
        const text = data instanceof Blob ? await data.text().catch(() => '') : '';
        const parsed = (() => { try { return JSON.parse(text) as { message?: string }; } catch { return null; } })();
        message.error(parsed?.message ?? getApiErrorMessage(err, 'Không mở được CV.'));
      },
    });
  };
  const openCv = () => {
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    viewCv.mutate(undefined, {
      onSuccess: (link) => {
        if (tab) tab.location.href = link.downloadUrl;
        else window.location.href = link.downloadUrl;
      },
      onError: (err) => {
        tab?.close();
        message.error(getApiErrorMessage(err, 'Không mở được CV.'));
      },
    });
  };

  const openModal = (kind: ModalKind) => {
    form.resetFields();
    if (kind === 'offer' && has('UPDATE_OFFER') && offer) {
      form.setFieldsValue({
        salary: offer.salary ?? undefined,
        currencyCode: offer.currencyCode || 'VND',
        salaryBasis: offer.salaryBasis ?? 'GROSS',
        salaryPeriod: offer.salaryPeriod ?? 'MONTHLY',
        startDate: offer.startDate ? dayjs(offer.startDate) : undefined,
        expiryDate: offer.expiryDate ? dayjs(offer.expiryDate) : undefined,
        offerDocumentUrl: offer.offerDocumentUrl ?? undefined,
      });
    } else if (kind === 'offer')
      form.setFieldsValue({
        currencyCode: 'VND',
        salaryBasis: 'GROSS',
        salaryPeriod: 'MONTHLY',
        startDate: dayjs(),
        expiryDate: dayjs(),
      });
    if (kind === 'schedule') form.setFieldsValue({ durationMinutes: 60, interviewType: 'OFFLINE' });
    if (kind === 'reject' && d?.status === 'INTERVIEW') {
      const latestRound = [...(d.interviews ?? [])].sort((a, b) => b.interviewRound - a.interviewRound)[0];
      if (latestRound?.status === 'NO_SHOW') {
        form.setFieldsValue({ reasonCode: 'CANDIDATE_UNREACHABLE' });
      }
    }
    if (kind === 'editInterview' && interview)
      form.setFieldsValue({
        durationMinutes: interview.durationMinutes ?? 60,
        interviewType: interview.interviewType ?? undefined,
        location: interview.location ?? undefined,
        meetingLink: interview.meetingLink ?? undefined,
      });
    if (kind === 'reschedule' && interview)
      form.setFieldsValue({ durationMinutes: interview.durationMinutes ?? 60, location: interview.location ?? undefined, meetingLink: interview.meetingLink ?? undefined });
    if (kind === 'plannedStart') form.setFieldsValue({ plannedStartDate: d?.plannedStartDate ? dayjs(d.plannedStartDate) : undefined });
    if (kind === 'startWork') {
      const today = dayjs().startOf('day');
      const plannedStart = d?.plannedStartDate ? dayjs(d.plannedStartDate).startOf('day') : null;
      const acceptedAt = acceptedOffer?.respondedAt ? dayjs(acceptedOffer.respondedAt).startOf('day') : null;
      const canUsePlannedStart = Boolean(
        plannedStart !== null &&
          plannedStart.isValid() &&
          !plannedStart.isAfter(today, 'day') &&
          (!acceptedAt || !acceptedAt.isValid() || !plannedStart.isBefore(acceptedAt, 'day'))
      );
      form.setFieldsValue({
        actualStartDate: canUsePlannedStart ? plannedStart : today,
        position: d?.jobTitle,
        note: undefined,
      });
    }
    setOpen(kind);
  };

  const screen = (target: 'SHORTLISTED' | 'BACKUP', extra?: { reason?: string }) =>
    run.mutate(() => screeningApi.updateStatus(d!.jobId, d!.applicationId, { targetStatus: target, concurrencyToken: token, ...extra }));

  const confirmShortlist = () => {
    let hrNote = '';
    modal.confirm({
      title:
        audience !== 'hr'
          ? 'Chọn ứng viên này để phỏng vấn?'
          : isCvSourcing
            ? 'Chọn và giao CV này cho Client?'
            : 'Chọn hồ sơ này gửi Client?',
      content: (
        <div className="space-y-3">
          <p className="m-0">
            {audience !== 'hr'
              ? `${d?.candidateFullName} sẽ chuyển sang bước phỏng vấn.`
              : isCvSourcing
                ? `Hồ sơ của ${d?.candidateFullName} sẽ được chọn và bàn giao ngay cho Doanh nghiệp. Doanh nghiệp sẽ chấp nhận hoặc từ chối CV${reviewWindow}.`
                : `Client sẽ thấy hồ sơ của ${d?.candidateFullName} (đã che liên hệ) và có thể lên lịch phỏng vấn.`}
          </p>
          {audience === 'hr' && (
            <div>
              <label htmlFor="hr-shortlist-reason" className="mb-1 block text-xs font-medium text-slate-700">
                Nhận xét của HR (tùy chọn)
              </label>
              <Input.TextArea
                id="hr-shortlist-reason"
                rows={3}
                maxLength={500}
                showCount
                placeholder="Ví dụ: Ứng viên có kinh nghiệm thực tế phù hợp với vị trí dù điểm AI thấp..."
                onChange={(e) => {
                  hrNote = e.target.value;
                }}
              />
            </div>
          )}
        </div>
      ),
      okText: audience !== 'hr' ? 'Chọn ứng viên' : isCvSourcing ? 'Chọn & giao Client' : 'Chọn gửi Client',
      cancelText: 'Hủy',
      okButtonProps: { loading: run.isPending || shortlistAndDeliver.isPending || pendingAction === 'short' },
      onOk: async () => {
        const trimmedReason = hrNote.trim() || undefined;
        setPendingAction('short');
        try {
          if (audience === 'hr' && isCvSourcing) {
            await shortlistAndDeliver.mutateAsync({ jobId: d!.jobId, appId: d!.applicationId, reason: trimmedReason });
          } else {
            await run.mutateAsync(() =>
              screeningApi.updateStatus(d!.jobId, d!.applicationId, {
                targetStatus: 'SHORTLISTED',
                concurrencyToken: token,
                ...(trimmedReason ? { reason: trimmedReason } : {}),
              })
            );
          }
        } catch {
          // Error toast and cache refresh are already handled by shortlistAndDeliver.onError / run.onError.
        } finally {
          setPendingAction(null);
        }
      },
    });
  };

  const confirmSendOffer = () =>
    modal.confirm({
      icon: (
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600 -mt-0.5">
          <SendOutlined className="text-base" />
        </span>
      ),
      title: 'Xác nhận gửi thư mời nhận việc (Offer)',
      width: 520,
      centered: true,
      content: (
        <div className="mt-3 space-y-3.5 text-[13.5px]">
          <p className="m-0 text-sm text-slate-600 leading-relaxed">
            Vui lòng kiểm tra lại thông tin trước khi gửi thư mời chính thức đến ứng viên{' '}
            <strong className="font-semibold text-slate-900">{d?.candidateFullName || 'ứng viên'}</strong>:
          </p>
          <div className="rounded-xl border border-solid border-slate-200/80 bg-slate-50 p-4 space-y-2.5">
            <div className="flex justify-between items-center gap-3">
              <span className="text-slate-500 font-normal">Ứng viên:</span>
              <span className="font-semibold text-slate-900 text-right">{d?.candidateFullName || '—'}</span>
            </div>
            <div className="flex justify-between items-center gap-3">
              <span className="text-slate-500 font-normal">Vị trí tuyển dụng:</span>
              <span className="font-semibold text-slate-900 text-right">{d?.jobTitle || '—'}</span>
            </div>
            <div className="flex justify-between items-center gap-3">
              <span className="text-slate-500 font-normal">Mức lương đề xuất:</span>
              <span className="font-bold text-blue-600 text-right">
                {formatOfferSalary(offer?.salary ?? null, offer?.currencyCode ?? 'VND')}
                {offer?.salaryBasis ? ` (${offer.salaryBasis})` : ''}
              </span>
            </div>
            {offer?.startDate && (
              <div className="flex justify-between items-center gap-3">
                <span className="text-slate-500 font-normal">Ngày nhận việc dự kiến:</span>
                <span className="font-semibold text-slate-800 text-right">{fmt(offer.startDate, 'DD/MM/YYYY')}</span>
              </div>
            )}
            {offer?.expiryDate && (
              <div className="flex justify-between items-center gap-3">
                <span className="text-slate-500 font-normal">Hạn phản hồi:</span>
                <span className="font-semibold text-slate-800 text-right">{fmt(offer.expiryDate, 'DD/MM/YYYY')}</span>
              </div>
            )}
          </div>
          <div className="flex items-start gap-1.5 text-xs text-slate-500 leading-relaxed">
            <InfoCircleOutlined className="text-slate-400 mt-0.5 shrink-0 text-xs" />
            <span>Lưu ý: Sau khi gửi, thông tin Offer sẽ được gửi trực tiếp cho ứng viên và không thể chỉnh sửa (chỉ có thể thu hồi).</span>
          </div>
        </div>
      ),
      okText: 'Xác nhận & Gửi Offer',
      cancelText: 'Quay lại chỉnh sửa',
      okButtonProps: {
        loading: run.isPending || pendingAction === 'send',
        className: 'bg-blue-600 hover:bg-blue-700 text-white font-medium border-transparent shadow-xs',
      },
      cancelButtonProps: {
        className: 'border-slate-200 text-slate-700 hover:text-slate-900 hover:border-slate-300 font-medium',
      },
      onOk: async () => {
        setPendingAction('send');
        try {
          await run.mutateAsync(() => clientActionsApi.sendOffer(offer!.offerId, offer!.concurrencyToken));
        } finally {
          setPendingAction(null);
        }
      },
    });

  const confirmBackup = () =>
    modal.confirm({
      title: 'Đưa hồ sơ vào danh sách dự phòng?',
      content: 'Ứng viên được giữ lại và có thể được chọn sau nếu cần.',
      okText: 'Đưa vào dự phòng',
      cancelText: 'Hủy',
      okButtonProps: { loading: run.isPending || pendingAction === 'backup' },
      onOk: async () => {
        setPendingAction('backup');
        try {
          await run.mutateAsync(() => screeningApi.updateStatus(d!.jobId, d!.applicationId, { targetStatus: 'BACKUP', concurrencyToken: token }));
        } finally {
          setPendingAction(null);
        }
      },
    });

  const submitModal = async (v: Record<string, any>) => {
    if (!d || !open) return;
    const day = (x?: Dayjs) => (x ? x.format('YYYY-MM-DD') : undefined);
    const trim = (x?: string) => x?.trim() || undefined;
    // Keep this business rule explicit as a second line of defence. Ant Design's
    // conditional modal fields can briefly submit before their rules settle when
    // the result is changed immediately before confirmation.
    if (open === 'result' && !trim(v.feedback)) {
      form.setFields([{ name: 'feedback', errors: ['Nhập nhận xét phỏng vấn.'] }]);
      return;
    }
    if (
      open === 'startWork' &&
      d.plannedStartDate &&
      v.actualStartDate &&
      !dayjs(v.actualStartDate).isSame(dayjs(d.plannedStartDate), 'day') &&
      !trim(v.note)
    ) {
      form.setFields([{ name: 'note', errors: ['Nhập lý do ngày thực tế khác ngày dự kiến.'] }]);
      return;
    }
    setPendingAction(open);
    try {
      switch (open) {
        case 'reject':
          return await run.mutateAsync(() => screeningApi.updateStatus(d.jobId, d.applicationId, { targetStatus: 'REJECTED', reasonCode: v.reasonCode, reason: trim(v.reason), concurrencyToken: token }));
        case 'schedule':
          return await run.mutateAsync(() =>
            clientActionsApi.scheduleInterview(d.applicationId, {
              scheduledAt: (v.scheduledAt as Dayjs).toISOString(),
              durationMinutes: v.durationMinutes,
              interviewType: v.interviewType,
              location: trim(v.location),
              meetingLink: trim(v.meetingLink),
              applicationConcurrencyToken: token,
            })
          );
        case 'editInterview':
          return await run.mutateAsync(() =>
            clientActionsApi.updateInterview(interview!.interviewId, {
              durationMinutes: v.durationMinutes,
              interviewType: v.interviewType,
              location: trim(v.location),
              meetingLink: trim(v.meetingLink),
              concurrencyToken: interview!.concurrencyToken,
            })
          );
        case 'reschedule':
          return await run.mutateAsync(() =>
            clientActionsApi.rescheduleInterview(interview!.interviewId, {
              newScheduledAt: (v.newScheduledAt as Dayjs).toISOString(),
              reason: v.reason.trim(),
              durationMinutes: v.durationMinutes,
              location: trim(v.location),
              meetingLink: trim(v.meetingLink),
              concurrencyToken: interview!.concurrencyToken,
            })
          );
        case 'cancel':
          return await run.mutateAsync(() => clientActionsApi.cancelInterview(interview!.interviewId, { reason: v.reason.trim(), concurrencyToken: interview!.concurrencyToken }));
        case 'noshow':
          return await run.mutateAsync(() => clientActionsApi.recordNoShow(interview!.interviewId, { reason: v.reason.trim(), concurrencyToken: interview!.concurrencyToken }));
        case 'result':
          return await run.mutateAsync(() =>
            clientActionsApi.recordResult(interview!.interviewId, {
              result: v.result,
              feedback: trim(v.feedback),
              nextAction: v.result === 'PASS' ? v.nextAction || undefined : undefined,
              concurrencyToken: interview!.concurrencyToken,
            })
          );
        case 'rejectBackup':
          return await run.mutateAsync(() => clientActionsApi.decideBackup(d.applicationId, { decision: 'REJECT', reason: trim(v.reason), concurrencyToken: token }));
        case 'offer':
          return await run.mutateAsync(() =>
            has('UPDATE_OFFER') && offer
              ? clientActionsApi.updateOffer(offer.offerId, {
                  salary: v.salary,
                  currencyCode: v.currencyCode,
                  salaryBasis: v.salaryBasis,
                  salaryPeriod: v.salaryPeriod,
                  startDate: day(v.startDate),
                  expiryDate: day(v.expiryDate),
                  // An empty value deliberately clears an existing document link.
                  offerDocumentUrl: trim(v.offerDocumentUrl) ?? '',
                  concurrencyToken: offer.concurrencyToken,
                })
              : clientActionsApi.createOffer(d.applicationId, {
                  salary: v.salary,
                  currencyCode: v.currencyCode,
                  salaryBasis: v.salaryBasis,
                  salaryPeriod: v.salaryPeriod,
                  startDate: day(v.startDate),
                  expiryDate: day(v.expiryDate),
                  offerDocumentUrl: trim(v.offerDocumentUrl),
                  concurrencyToken: token,
                })
          );
        case 'withdraw':
          return await run.mutateAsync(() => clientActionsApi.withdrawOffer(offer!.offerId, { reason: v.reason.trim(), concurrencyToken: offer!.concurrencyToken }));
        case 'plannedStart':
          return await run.mutateAsync(() => clientActionsApi.setPlannedStart(d.applicationId, { plannedStartDate: day(v.plannedStartDate)!, reason: v.reason.trim(), concurrencyToken: token }));
        case 'startWork': {
          const input: ConfirmStartWorkInput = {
            offerId: acceptedOffer!.offerId,
            actualStartDate: day(v.actualStartDate)!,
            position: trim(v.position),
            department: trim(v.department),
            confirmationNote: trim(v.note),
            concurrencyToken: token,
          };
          pendingStartWork.current = { applicationId: d.applicationId, input };
          return await run.mutateAsync(() => clientActionsApi.confirmStartWork(d.applicationId, input));
        }
        case 'notStarted':
          return await run.mutateAsync(() => clientActionsApi.markNotStarted(d.applicationId, { reason: trim(v.reason) ?? '', reasonCode: v.reasonCode, concurrencyToken: token }));
        case 'clientRejectSourcing':
          return await clientDecisionMutation.mutateAsync({
            decision: 'REJECTED',
            reasonCode: v.reasonCode,
            note: trim(v.note),
          });
      }
    } finally {
      setPendingAction(null);
    }
  };

  const st = d ? applicationStatusOf(d.status, d.serviceTypeCode, sourcingDelivery?.status) : null;
  // FE-M04 & BE-M04: highlights alone can be empty while matching reasons, mustHaveResult or shouldHaveResult explain the score.
  const reqMust = parseRequirementResults(d?.aiMatch?.mustHaveResult);
  const reqShould = parseRequirementResults(d?.aiMatch?.shouldHaveResult);
  const matchedFromReqs = [...reqMust, ...reqShould]
    .filter((r) => r.matched || r.matchStatus === 'MATCHED')
    .map((r) => r.requirement)
    .filter((r): r is string => Boolean(r));
  const missingFromReqs = reqMust
    .filter((r) => !r.matched && (r.matchStatus === 'MISSING' || r.matchStatus === 'NOT_FOUND'))
    .map((r) => r.requirement)
    .filter((r): r is string => Boolean(r));

  const highlights = mergeAiEvidence(
    parseHighlights(d?.aiMatch?.candidateHighlight),
    [...(d?.aiMatch?.matchingReasons ?? []), ...matchedFromReqs]
  );
  const missingRequirements = Array.from(
    new Set([...(d?.aiMatch?.missingRequirements ?? []), ...missingFromReqs])
  );

  // Footer buttons: secondary/danger on the left, the main step on the right.
  const footer: React.ReactNode[] = [];
  const btn = (
    key: string,
    label: string,
    onClick: () => void,
    o: { type?: 'primary'; danger?: boolean; icon?: React.ReactNode; loading?: boolean } = {}
  ) =>
    footer.push(
      <Button
        key={key}
        size="large"
        type={o.type}
        danger={o.danger}
        icon={o.icon}
        disabled={busy}
        loading={o.loading ?? (pendingAction === key || (busy && !pendingAction && o.type === 'primary'))}
        onClick={onClick}
        className={`!h-10 !rounded-xl font-semibold transition-all ${
          o.type === 'primary' && !o.danger
            ? '!bg-[#0C4A6E] hover:!bg-[#075985] !border-[#0C4A6E] text-white shadow-2xs'
            : o.danger
            ? 'shadow-2xs'
            : 'border-slate-200 text-slate-700 hover:!border-slate-300'
        }`}
      >
        {label}
      </Button>
    );
  if (has('MARK_BACKUP')) btn('backup', 'Đưa vào dự phòng', confirmBackup);
  if (has('REJECT')) btn('reject', 'Loại hồ sơ', () => openModal('reject'), { danger: true, icon: <CloseOutlined /> });
  if (has('REJECT_BACKUP')) btn('rejb', 'Loại dự phòng', () => openModal('rejectBackup'), { danger: true });
  if (has('CANCEL_INTERVIEW') && !interviewStarted) btn('cancel', 'Hủy lịch', () => openModal('cancel'), { danger: true });
  if (has('RECORD_NO_SHOW') && interviewStarted) btn('noshow', 'Vắng mặt', () => openModal('noshow'), { danger: true });
  if (has('UPDATE_INTERVIEW') && !interviewOverdue) btn('editInterview', 'Sửa thông tin lịch', () => openModal('editInterview'), { icon: <EditOutlined /> });
  if (has('RESCHEDULE_INTERVIEW')) btn('resched', 'Dời lịch', () => openModal('reschedule'));
  if (has('WITHDRAW_OFFER')) btn('withdraw', 'Thu hồi offer', () => openModal('withdraw'), { danger: true });
  if (has('MARK_NOT_STARTED')) btn('nostart', 'Không nhận việc', () => openModal('notStarted'), { danger: true });
  if (has('CONFIRM_PLANNED_START_DATE')) btn('planned', 'Dời ngày nhận việc', () => openModal('plannedStart'));
  if (has('UPDATE_OFFER')) btn('upd', 'Sửa offer', () => openModal('offer'));
  if (has('SELECT_BACKUP'))
    btn(
      'selb',
      'Chọn ứng viên dự phòng',
      async () => {
        setPendingAction('selb');
        try {
          await run.mutateAsync(() => clientActionsApi.decideBackup(d!.applicationId, { decision: 'SELECT', concurrencyToken: token }));
        } finally {
          setPendingAction(null);
        }
      },
      { type: 'primary' }
    );
  if (has('SHORTLIST'))
    btn('short', audience === 'hr' ? 'Chọn gửi Client' : 'Chọn ứng viên', confirmShortlist, { type: 'primary', icon: <CheckOutlined /> });
  if (has('SCHEDULE_INTERVIEW')) btn('sched', 'Lên lịch phỏng vấn', () => openModal('schedule'), { type: 'primary' });
  if (has('RECORD_INTERVIEW_RESULT')) btn('result', 'Ghi kết quả', () => openModal('result'), { type: 'primary' });
  if (has('CREATE_OFFER')) btn('offer', 'Tạo offer', () => openModal('offer'), { type: 'primary' });
  if (has('SEND_OFFER')) btn('send', 'Gửi offer', confirmSendOffer, { type: 'primary' });
  if (has('CONFIRM_PLACEMENT')) btn('place', 'Xác nhận đã đi làm', () => openModal('startWork'), { type: 'primary' });

  // MF-03: CV_SOURCING delivery actions
  if (isCvSourcing) {
    if (audience === 'hr') {
      if (sourcingDelivery) {
        const scfg = SOURCING_STATUS_CONFIG[sourcingDelivery.status];
        footer.push(
          <Tag
            key="sourcingStatus"
            icon={<CheckOutlined />}
            color={scfg?.tagColor ?? 'default'}
            className="!inline-flex !items-center !gap-1 !px-3 !py-1 !text-sm !rounded-lg !m-0"
          >
            CV Sourcing: {scfg?.label || sourcingDelivery.status}
          </Tag>
        );
      } else if (d?.status === 'SHORTLISTED') {
        btn(
          'deliverCv',
          'Giao CV cho khách hàng',
          () => {
            modal.confirm({
              title: 'Giao CV cho khách hàng?',
              content: `Bàn giao hồ sơ của ${d.candidateFullName} cho Doanh nghiệp. Doanh nghiệp sẽ xem xét và phản hồi${reviewWindow}.`,
              okText: 'Giao CV cho khách hàng',
              cancelText: 'Hủy',
              okButtonProps: { loading: deliverMutation.isPending },
              onOk: () => deliverMutation.mutateAsync(),
            });
          },
          { type: 'primary', icon: <SendOutlined /> }
        );
      }
    } else if (audience === 'client' && sourcingDelivery && sourcingDelivery.status === 'DELIVERED') {
      const deadline = getSourcingReviewDeadlineInfo(sourcingDelivery);
      if (!deadline.isExpired) {
        btn(
          'clientRejectCv',
          'Từ chối CV',
          () => openModal('clientRejectSourcing'),
          { danger: true, icon: <CloseOutlined /> }
        );
        btn(
          'clientAcceptCv',
          'Chấp nhận CV',
          () => {
            modal.confirm({
              title: 'Xác nhận chấp nhận CV?',
              content: `Xác nhận hồ sơ của ${d?.candidateFullName} phù hợp với yêu cầu tuyển dụng.`,
              okText: 'Chấp nhận CV',
              cancelText: 'Hủy',
              okButtonProps: { loading: clientDecisionMutation.isPending },
              onOk: () => clientDecisionMutation.mutateAsync({ decision: 'ACCEPTED' }),
            });
          },
          { type: 'primary', icon: <CheckOutlined /> }
        );
      }
    }
  }

  const watchedResult = Form.useWatch('result', form);
  const watchedSalary = Form.useWatch('salary', form) as number | undefined;
  const watchedSalaryBasis = Form.useWatch('salaryBasis', form) as 'GROSS' | 'NET' | undefined;
  const watchedSalaryPeriod = Form.useWatch('salaryPeriod', form) as 'MONTHLY' | 'ANNUAL' | undefined;
  const watchedCurrencyCode = Form.useWatch('currencyCode', form) as string | undefined;
  const isHeadhuntCod = d?.serviceTypeCode === 'HEADHUNT_COD';
  const monthlyGrossPreview =
    typeof watchedSalary === 'number' && watchedSalary >= 0 && watchedSalaryBasis === 'GROSS'
      ? watchedSalaryPeriod === 'ANNUAL'
        ? watchedSalary / 12
        : watchedSalary
      : null;

  return (
    <Drawer
      open={Boolean(applicationId)}
      // N7: a fixed width plus a viewport cap keeps the panel on screen at ~800px and on phones.
      width={780}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2">
          <span className="font-bold text-slate-900">Hồ sơ ứng tuyển</span>
        </div>
      }
      destroyOnHidden
      rootClassName={FONT}
      styles={{
        wrapper: { maxWidth: '100vw' },
        header: { borderBottom: '1px solid rgba(226, 232, 240, 0.8)', padding: '16px 24px' },
        body: { background: '#F8FAFC', padding: 'clamp(14px, 3vw, 24px)' },
        footer: { borderTop: '1px solid rgba(226, 232, 240, 0.8)', padding: '12px 24px', background: '#FFFFFF' },
      }}
      footer={footer.length ? <div className="flex flex-wrap justify-end gap-2.5 py-1">{footer}</div> : null}
    >
      {detail.isLoading ? (
        <Skeleton active avatar paragraph={{ rows: 10 }} />
      ) : detail.isError || !d ? (
        <Alert type="error" showIcon message={getApiErrorMessage(detail.error, 'Không tải được hồ sơ.')} />
      ) : (
        <div className="space-y-4">
          <Panel>
            <div className="flex items-start gap-4">
              <Initials name={d.candidateFullName} size={56} />
              <div className="min-w-0 flex-1">
                <div className="text-lg font-bold text-slate-900">{d.candidateFullName}</div>
                <div className="truncate text-sm text-slate-600">
                  {d.jobTitle} · {d.companyName}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {st && <StatusDot tone={st.tone}>{st.label}</StatusDot>}
                  {d.serviceTypeCode && (
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{(audience === 'client' ? SERVICE_TYPE[d.serviceTypeCode]?.split(' · ').pop() : SERVICE_TYPE[d.serviceTypeCode]) ?? d.serviceTypeCode}</span>
                  )}
                  {d.isReplacement && (
                    <span className="rounded-md bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-900">Người thay thế – không tính phí mới</span>
                  )}
                </div>
              </div>
            </div>
            {audience === 'hr' ? (
              <div className="mt-4 rounded-xl bg-sky-50 px-4 py-3 text-[13px] text-sky-950">
                {d.contactOwner === 'InternalHr'
                  ? 'Internal HR là bên liên hệ ứng viên cho job này. Client chỉ thấy thông tin liên hệ khi ứng viên đã đi làm.'
                  : 'Sau khi bạn chọn, HR của Client sẽ tự liên hệ ứng viên.'}
              </div>
            ) : d.isContactMasked ? (
              <div className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-[13px] text-amber-950">
                Thông tin liên hệ được ẩn: HR Connect liên hệ ứng viên thay bạn cho dịch vụ này, và sẽ hiển thị sau khi ứng viên đi làm.
              </div>
            ) : null}
            {d.status === 'SHORTLISTED' && d.statusReason && (
              <div className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-[13px] text-emerald-950">
                <b>Nhận xét của HR:</b> {d.statusReason}
              </div>
            )}
            {d.status === 'REJECTED' && (
              <div className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-[13px] text-red-900">
                <b>Lý do loại:</b> {reasonLabel(d.statusReasonCode) ?? '—'}
                {d.statusReason ? ` — ${d.statusReason}` : ''}
              </div>
            )}
          </Panel>

          {/* Sourcing Delivery Info (MF-03) */}
          {isCvSourcing && (
            <Panel title="Dịch vụ CV Sourcing">
              {sourcingDeliveries.data?.summary?.sourcingTarget ? (
                <div className="mb-2.5 flex items-center justify-between rounded-lg bg-sky-50/80 border border-sky-200/70 px-3 py-1.5 text-xs">
                  <span className="text-slate-600 font-medium">Tiến độ đã nhận của tin</span>
                  <span className="font-semibold text-sky-700 tabular-nums">
                    {sourcingDeliveries.data.summary.counted}/{sourcingDeliveries.data.summary.sourcingTarget} CV
                  </span>
                </div>
              ) : null}
              {sourcingDelivery ? (
                <div className="space-y-2 text-sm">
                  <Row label="Trạng thái bàn giao">
                    <Tag color={SOURCING_STATUS_CONFIG[sourcingDelivery.status]?.tagColor} className="m-0 font-medium">
                      {SOURCING_STATUS_CONFIG[sourcingDelivery.status]?.label || sourcingDelivery.status}
                    </Tag>
                  </Row>
                  <Row label="Bàn giao lúc">{fmt(sourcingDelivery.deliveredAt)}</Row>
                  <Row label="Thời hạn phản hồi">
                    <span>
                      {fmt(sourcingDelivery.reviewDueAt)}
                      {sourcingDelivery.status === 'DELIVERED' && (
                        <span className="ml-2 font-semibold text-amber-700">
                          ({getSourcingReviewDeadlineInfo(sourcingDelivery).countdownText})
                        </span>
                      )}
                    </span>
                  </Row>
                  {sourcingDelivery.rejectReasonCode && (
                    <Row label="Lý do từ chối">
                      <span className="text-red-700 font-medium">
                        {getRejectReasonLabel(sourcingDelivery.rejectReasonCode)}
                      </span>
                      {sourcingDelivery.rejectNote && (
                        <div className="text-xs text-slate-500 italic mt-0.5">"{sourcingDelivery.rejectNote}"</div>
                      )}
                    </Row>
                  )}
                  {sourcingDelivery.decidedAt && (
                    <Row label="Thời điểm phản hồi">{fmt(sourcingDelivery.decidedAt)}</Row>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                  <span className="text-slate-600">
                    {d.status === 'SHORTLISTED'
                      ? 'Hồ sơ đã đạt sàng lọc và sẵn sàng bàn giao cho Doanh nghiệp.'
                      : 'Hồ sơ chưa bàn giao cho Doanh nghiệp.'}
                  </span>
                  {audience === 'hr' && d.status === 'SHORTLISTED' && (
                    <Button
                      type="primary"
                      size="small"
                      icon={<SendOutlined />}
                      loading={deliverMutation.isPending}
                      onClick={() => {
                        modal.confirm({
                          title: 'Giao CV cho khách hàng?',
                          content: `Bàn giao hồ sơ của ${d.candidateFullName} cho Doanh nghiệp. Doanh nghiệp sẽ chấp nhận hoặc từ chối CV${reviewWindow}.`,
                          okText: 'Giao CV cho khách hàng',
                          cancelText: 'Hủy',
                          okButtonProps: { loading: deliverMutation.isPending },
                          onOk: () => deliverMutation.mutateAsync(),
                        });
                      }}
                    >
                      Giao CV ngay
                    </Button>
                  )}
                </div>
              )}
            </Panel>
          )}

          {/* Interview / offer / placement progress (MF-04) */}
          {(d.interviews.length > 0 || d.offers.length > 0 || d.placement) && (
            <Panel title="Tiến độ tuyển dụng">
              <div className="space-y-3 text-sm">
                {d.interviews.map((i) => {
                  const s = pick(INTERVIEW_STATUS, i.status);
                  const inProgress = isInterviewInProgress(i, now);
                  const overdue = isInterviewOverdue(i, now);
                  return (
                    <div key={i.interviewId} className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 transition-all hover:border-slate-300">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">Phỏng vấn vòng {i.interviewRound}</span>
                        {overdue ? (
                          <StatusDot tone="warning">Quá giờ · Chờ cập nhật</StatusDot>
                        ) : inProgress ? (
                          <StatusDot tone="info">Đang trong giờ hẹn</StatusDot>
                        ) : (
                          <StatusDot tone={s.tone}>{s.label}</StatusDot>
                        )}
                      </div>
                      {overdue && (
                        <Alert
                          className="mt-3"
                          type="warning"
                          showIcon
                          message="Buổi phỏng vấn đã quá giờ"
                          description="Hãy ghi kết quả, đánh dấu vắng mặt hoặc dời sang lịch mới."
                        />
                      )}
                      <div className="mt-1 text-[13px] text-slate-600">
                        {fmt(i.scheduledAt)} · {i.durationMinutes ?? '—'} phút · {i.interviewType ? INTERVIEW_TYPE_LABEL[i.interviewType] ?? i.interviewType : '—'}
                        {i.location ? ` · ${i.location}` : ''}
                      </div>
                      {i.meetingLink && (
                        <div className="mt-2 flex items-center gap-1.5 text-[13px]">
                          <span className="inline-flex items-center gap-1 font-medium text-slate-500 shrink-0">
                            <VideoCameraOutlined className="text-blue-600 text-xs" /> Link phòng họp:
                          </span>
                          <a
                            href={i.meetingLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="truncate font-medium text-sky-700 hover:text-sky-900 hover:underline"
                          >
                            {i.meetingLink}
                          </a>
                        </div>
                      )}

                      {(i.result || i.feedback) && (
                        <div className="mt-3 rounded-lg border border-slate-200/80 bg-slate-50 p-3 text-xs space-y-2">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-600">Kết quả:</span>
                              {i.result ? (
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-full font-bold text-xs border ${
                                    i.result === 'PASS'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : i.result === 'FAIL'
                                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                                      : 'bg-amber-50 text-amber-700 border-amber-200'
                                  }`}
                                >
                                  {INTERVIEW_RESULT[i.result] ?? i.result}
                                </span>
                              ) : (
                                <span className="text-slate-400 font-medium">Chưa có kết quả</span>
                              )}
                            </div>
                            <div className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 bg-white px-2 py-0.5 rounded border border-slate-200 shadow-2xs">
                              <LockOutlined className="text-[10px] text-slate-400" />
                              <span>Ghi chú nội bộ (Chỉ Doanh nghiệp &amp; HR xem)</span>
                            </div>
                          </div>
                          {i.feedback && (
                            <div className="pt-2 border-0 border-t border-solid border-slate-200/70 text-[13px] text-slate-700 leading-relaxed">
                              <span className="font-semibold text-slate-900">Ghi chú / Nhận xét:</span> {i.feedback}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="mt-2.5 flex justify-end">
                        <Button size="small" icon={<HistoryOutlined />} onClick={() => setHistoryInterviewId(i.interviewId)} className="!rounded-lg text-slate-600 font-medium border-slate-200">
                          Lịch sử
                        </Button>
                      </div>
                    </div>
                  );
                })}
                {offer && (() => {
                  const s = pick(OFFER_STATUS, offer.status);
                  const showConvertedGross =
                    offer.monthlyGrossSalary != null &&
                    (offer.salaryBasis !== 'GROSS' || offer.salaryPeriod !== 'MONTHLY');
                  return (
                    <div key={offer.offerId} className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 transition-all hover:border-slate-300">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">
                          Thư mời nhận việc · {money(offer.salary, offer.currencyCode)}
                        </span>
                        <StatusDot tone={s.tone}>{s.label}</StatusDot>
                      </div>
                      <div className="mt-1 text-[13px] text-slate-600">
                        Bắt đầu {fmt(offer.startDate, 'DD/MM/YYYY')} · hạn phản hồi {fmt(offer.expiryDate, 'DD/MM/YYYY')}
                      </div>
                      {(offer.salaryBasis || offer.salaryPeriod) && (
                        <div className="mt-1 text-[13px] text-slate-600">
                          {offer.salaryBasis === 'GROSS' ? 'Lương Gross' : offer.salaryBasis === 'NET' ? 'Lương Net' : '—'}
                          {' · '}
                          {offer.salaryPeriod === 'ANNUAL' ? 'Theo năm' : offer.salaryPeriod === 'MONTHLY' ? 'Theo tháng' : '—'}
                          {showConvertedGross ? ` · Gross tháng quy đổi ${money(offer.monthlyGrossSalary, offer.currencyCode)}` : ''}
                        </div>
                      )}
                      {offer.declineReason && (
                        <div className="mt-1.5 text-[13px] text-red-800 font-medium">Lý do từ chối: {offer.declineReason}</div>
                      )}
                      {previousOffers.length > 0 && (
                        <div className="mt-2.5 flex justify-end">
                          <Button
                            size="small"
                            icon={<HistoryOutlined />}
                            onClick={() => setOfferHistoryOpen(true)}
                            className="!rounded-lg text-slate-600 font-medium border-slate-200"
                          >
                            Lịch sử điều chỉnh ({previousOffers.length})
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })()}
                {d.plannedStartDate && <Row label="Ngày dự kiến nhận việc">{fmt(d.plannedStartDate, 'DD/MM/YYYY')}</Row>}
                {d.status === 'OFFER_ACCEPTED' && d.plannedStartDate && dayjs(d.plannedStartDate).isBefore(dayjs(), 'day') && (
                  <Alert
                    className="mt-3"
                    type="error"
                    showIcon
                    message={`Quá ngày nhận việc ${dayjs().startOf('day').diff(dayjs(d.plannedStartDate).startOf('day'), 'day')} ngày – cần cập nhật`}
                    description="Hãy xác nhận đi làm, dời ngày hoặc ghi nhận không bắt đầu làm việc."
                  />
                )}
                {d.placement && (
                  <div
                    className={`rounded-xl border p-4 font-medium ${
                      d.placement.status === 'RESIGNED' || d.placement.status === 'LEFT_DURING_WARRANTY'
                        ? 'border-slate-300 bg-slate-100 text-slate-800'
                        : 'border-emerald-200/80 bg-emerald-50/70 text-emerald-950'
                    }`}
                  >
                    {d.placement.status === 'RESIGNED' || d.placement.status === 'LEFT_DURING_WARRANTY'
                      ? `${d.placement.status === 'LEFT_DURING_WARRANTY' ? 'Nghỉ trong bảo hành' : 'Đã nghỉ việc'}${d.placement.endDate ? ` từ ${fmt(d.placement.endDate, 'DD/MM/YYYY')}` : ''}`
                      : `Đã đi làm từ ${fmt(d.placement.actualStartDate, 'DD/MM/YYYY')}`}
                    {d.placement.position ? ` · ${d.placement.position}` : ''}
                    {d.placement.department ? ` · ${d.placement.department}` : ''}
                    {d.placement.isReplacement ? ' · Người thay thế, không tính phí mới' : ''}
                    {d.placement.resignationReason ? ` · Lý do: ${d.placement.resignationReason}` : ''}
                  </div>
                )}
              </div>
            </Panel>
          )}

          <Panel
            title="Đánh giá của AI"
            extra={
              audience === 'hr' && (() => {
                const aiSt = (d?.aiMatch?.status || '').toUpperCase();
                const isPending = aiSt === 'PENDING' || aiSt === 'PROCESSING';
                return (
                  <Tooltip
                    title={
                      isPending
                        ? 'AI đang chấm điểm hồ sơ này...'
                        : 'Gửi lại hồ sơ cho AI chấm điểm, ví dụ khi lần chấm trước lỗi hoặc job vừa sửa yêu cầu.'
                    }
                  >
                    <Button
                      size="small"
                      icon={<ExperimentOutlined />}
                      loading={retry.isPending || isPending}
                      disabled={isPending}
                      onClick={() => retry.mutate()}
                    >
                      {isPending ? 'Đang chấm điểm…' : 'Yêu cầu chấm lại'}
                    </Button>
                  </Tooltip>
                );
              })()
            }
          >
            {(() => {
              if (!d.aiMatch) {
                return <p className="m-0 text-sm text-slate-600">Hồ sơ chưa được AI chấm điểm.</p>;
              }
              const aiStatus = (d.aiMatch.status || '').toUpperCase();
              if (aiStatus === 'PENDING' || aiStatus === 'PROCESSING') {
                return (
                  <div className="flex items-center gap-3 rounded-xl bg-sky-50 px-5 py-4 text-sky-950">
                    <LoadingOutlined className="text-lg text-sky-600" />
                    <div>
                      <div className="font-semibold text-sky-900">AI đang chấm điểm…</div>
                      <div className="mt-0.5 text-xs text-sky-700">
                        Hệ thống đang xử lý và đánh giá độ phù hợp của CV với yêu cầu công việc.
                      </div>
                    </div>
                  </div>
                );
              }
              if (aiStatus === 'FAILED') {
                const failureReason = aiFailureLabel(d.aiMatch.failureCode);
                return (
                  <div className="rounded-xl border border-solid border-amber-200 bg-amber-50/70 p-4 text-amber-950">
                    <div className="flex items-start gap-3">
                      <WarningOutlined className="mt-0.5 text-base text-amber-600" />
                      <div className="flex-1 text-sm">
                        <div className="font-semibold text-amber-900">
                          AI chưa chấm được hồ sơ này, vui lòng xem CV trực tiếp
                        </div>
                        <div className="mt-1 text-xs text-amber-800">
                          {failureReason ?? 'Quá trình chấm điểm tự động không thành công hoặc không trích xuất được thông tin CV.'}
                        </div>
                        {audience === 'hr' && (d.aiMatch.failureCode || d.aiMatch.errorMessage) && (
                          <dl className="m-0 mt-2 space-y-0.5 text-xs text-amber-900">
                            {d.aiMatch.failureCode && (
                              <div className="flex flex-wrap gap-1">
                                <dt className="font-medium">Mã lỗi:</dt>
                                <dd className="m-0 font-mono">{d.aiMatch.failureCode}</dd>
                              </div>
                            )}
                            {d.aiMatch.errorMessage && (
                              <div className="flex flex-wrap gap-1">
                                <dt className="font-medium">Chi tiết:</dt>
                                <dd className="m-0 break-words">{d.aiMatch.errorMessage}</dd>
                              </div>
                            )}
                          </dl>
                        )}
                      </div>
                    </div>
                  </div>
                );
              }
              const code = matchTierOf(d.aiMatch.matchScore, d.aiMatch.matchTier);
              const t = code ? MATCH_TIER_STYLE[code] : null;
              const tierSurface: Record<NonNullable<typeof code>, string> = {
                HIGH: 'border-rose-200/80 bg-rose-50/45',
                MEDIUM_HIGH: 'border-teal-200/80 bg-teal-50/45',
                MEDIUM: 'border-lime-200/80 bg-lime-50/45',
                LOW: 'border-slate-200 bg-slate-50/80',
              };
              return (
                <div className="flex flex-col gap-5 sm:flex-row">
                  <div
                    className={`flex shrink-0 flex-col items-center justify-center rounded-2xl border px-6 py-5 shadow-2xs ${
                      code ? tierSurface[code] : 'border-[#DCE3EC] bg-[#F4F7FA]'
                    }`}
                  >
                    <span className={`text-[38px] font-black leading-none tabular-nums ${t ? t.text : 'text-[#08253C]'}`}>
                      {d.aiMatch.matchScore != null ? Math.round(d.aiMatch.matchScore) : '—'}
                    </span>
                    <span className="mt-1.5 text-xs font-medium text-slate-500">điểm phù hợp / 100</span>
                    {t && (
                      <span className={`mt-2 inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-bold ${t.badge}`}>
                        {t.heart && <HeartFilled aria-hidden="true" />}
                        {t.label}
                      </span>
                    )}
                    {d.aiMatch.requiresManualReview && (
                      <span className="mt-2 inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 border border-amber-200/80">
                        Cần xem tay
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-3.5 text-sm">
                    {highlights.length > 0 && (
                      <div>
                        <div className="mb-1.5 font-bold text-slate-900 flex items-center gap-1.5">
                          <CheckCircleOutlined className="text-emerald-600" />
                          <span>Điểm khớp</span>
                        </div>
                        <ul className="m-0 space-y-1.5 pl-0 list-none text-slate-700">
                          {highlights.slice(0, 6).map((h) => (
                            <li key={h} className="flex items-start gap-2">
                              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                              <span className="leading-snug">{h}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {missingRequirements.length > 0 && (
                      <div>
                        <div className="mb-1.5 font-bold text-slate-900 flex items-center gap-1.5">
                          <WarningOutlined className="text-amber-600" />
                          <span>Còn thiếu</span>
                        </div>
                        <ul className="m-0 space-y-1.5 pl-0 list-none text-slate-700">
                          {missingRequirements.map((h) => (
                            <li key={h} className="flex items-start gap-2">
                              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                              <span className="leading-snug">{h}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {d.aiMatch.warnings.length > 0 && (
                      <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-[13px] text-amber-900">
                        {d.aiMatch.warnings.join(' · ')}
                      </div>
                    )}
                    {highlights.length === 0 && missingRequirements.length === 0 && (
                      <p className="m-0 text-slate-500">AI chưa trả về giải thích chi tiết.</p>
                    )}
                  </div>
                </div>
              );
            })()}
          </Panel>

          <Panel title="Thông tin ứng viên">
            <Row label="Email">{d.candidateEmail ?? '—'}</Row>
            <Row label="Điện thoại">{d.candidatePhone ?? '—'}</Row>
            <Row label="Địa chỉ">{d.currentAddress ?? '—'}</Row>
            <Row label="Kinh nghiệm">{d.yearsOfExperience != null ? `${d.yearsOfExperience} năm` : '—'}</Row>
            <Row label="Học vấn">{d.highestEducation ?? '—'}</Row>
            <Row label="CV">
              {!d.cv ? (
                '—'
              ) : audience === 'client' && d.isContactMasked ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="small"
                    icon={<FileOutlined />}
                    loading={viewMaskedCv.isPending}
                    onClick={openMaskedCv}
                    aria-label="Xem CV đã che thông tin liên hệ"
                  >
                    Xem CV (đã che liên hệ)
                  </Button>
                  <span className="inline-flex items-center gap-1.5 text-xs font-normal text-slate-600">
                    <LockOutlined aria-hidden /> CV gốc hiển thị sau khi ứng viên đi làm
                  </span>
                </div>
              ) : (
                <Button
                  size="small"
                  icon={<FileOutlined />}
                  loading={viewCv.isPending}
                  onClick={openCv}
                  aria-label={`Xem CV ${d.cv.fileName ?? ''}`}
                >
                  Xem CV
                </Button>
              )}
            </Row>
            <Row label="Nộp lúc">{fmt(d.appliedAt)}</Row>
          </Panel>

          <Panel title="Lịch sử hồ sơ">
            {timeline.isLoading ? (
              <Skeleton active paragraph={{ rows: 3 }} />
            ) : (timeline.data ?? []).length === 0 ? (
              <p className="m-0 text-sm text-slate-600">Chưa có sự kiện.</p>
            ) : (
              <ol className="m-0 list-none space-y-0 p-0">
                {timeline.data!.map((e, i) => (
                  <li key={`${e.eventType}-${e.timestamp}-${i}`} className="relative flex gap-3 pb-4 last:pb-0">
                    <span className="relative flex w-3 justify-center" aria-hidden>
                      <span className="mt-1.5 h-2.5 w-2.5 rounded-full bg-[color:var(--console-accent)]" />
                      {i < timeline.data!.length - 1 && <span className="absolute top-4 h-full w-px bg-slate-200" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-900">{localizeTimelineText(e.title)}</div>
                      {e.description && <div className="text-[13px] text-slate-600">{localizeTimelineText(e.description)}</div>}
                      {e.reasonCode && <div className="text-[13px] text-red-800">Lý do: {reasonLabel(e.reasonCode)}</div>}
                      <div className="mt-0.5 text-xs text-slate-500">
                        {fmt(e.timestamp)}
                        {e.actorName ? ` · ${e.actorName}` : ''}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
      )}

      <Modal
        open={open !== null}
        title={open ? (open === 'offer' && has('UPDATE_OFFER') ? 'Sửa offer' : MODAL_TITLE[open]) : ''}
        okText={open === 'startWork' ? 'Xác nhận' : open === 'schedule' ? 'Lên lịch' : open === 'offer' ? 'Lưu offer' : 'Xác nhận'}
        okButtonProps={{
          danger: open ? DANGER_MODALS.includes(open) : false,
          loading: run.isPending || Boolean(pendingAction),
          disabled: open === 'plannedStart' && plannedStartLimitReached,
        }}
        cancelButtonProps={{ disabled: busy }}
        closable={!busy}
        maskClosable={!busy}
        onCancel={() => !busy && setOpen(null)}
        onOk={() => {
          if (open === 'result' && !form.getFieldValue('feedback')?.trim()) {
            form.setFields([{ name: 'feedback', errors: ['Nhập nhận xét phỏng vấn.'] }]);
            return;
          }
          if (open === 'startWork' && actualStartDiffersFromPlan && !form.getFieldValue('note')?.trim()) {
            form.setFields([{ name: 'note', errors: ['Nhập lý do ngày thực tế khác ngày dự kiến.'] }]);
            return;
          }
          form.submit();
        }}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" requiredMark={false} onFinish={submitModal}>
          {open === 'reject' && (
            <>
              <p className="mt-0 text-sm text-slate-600">Chọn lý do để các bên liên quan hiểu vì sao hồ sơ không được chọn.</p>
              <Form.Item name="reasonCode" label="Lý do" rules={[{ required: true, message: 'Chọn một lý do.' }]}>
                <Select options={REJECTION_REASONS} placeholder="Chọn lý do loại" />
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.reasonCode !== b.reasonCode}>
                {({ getFieldValue }) => (
                  <Form.Item
                    name="reason"
                    label={getFieldValue('reasonCode') === 'OTHER' ? 'Ghi chú (bắt buộc)' : 'Ghi chú (không bắt buộc)'}
                    rules={[{ required: getFieldValue('reasonCode') === 'OTHER', whitespace: true, message: 'Lý do khác cần ghi chú.' }, { max: 2000, message: 'Tối đa 2000 ký tự.' }]}
                  >
                    <Input.TextArea rows={3} showCount maxLength={2000} />
                  </Form.Item>
                )}
              </Form.Item>
            </>
          )}

          {open === 'clientRejectSourcing' && (
            <>
              <p className="mt-0 text-sm text-slate-600">
                Chọn lý do từ chối hồ sơ ứng viên theo quy định dịch vụ CV Sourcing.
              </p>
              <Form.Item
                name="reasonCode"
                label="Lý do từ chối"
                rules={[{ required: true, message: 'Vui lòng chọn một lý do từ chối.' }]}
              >
                <Select
                  options={SOURCING_REJECT_REASONS.map((r) => ({ value: r.value, label: r.label }))}
                  placeholder="Chọn lý do từ chối"
                />
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.reasonCode !== b.reasonCode}>
                {({ getFieldValue }) => (
                  <Form.Item
                    name="note"
                    label={getFieldValue('reasonCode') === 'OTHER' ? 'Ghi chú (bắt buộc)' : 'Ghi chú (không bắt buộc)'}
                    rules={[
                      {
                        required: getFieldValue('reasonCode') === 'OTHER',
                        whitespace: true,
                        message: 'Lý do khác cần ghi chú cụ thể để HR Connect xác minh.',
                      },
                      { max: 2000, message: 'Tối đa 2000 ký tự.' },
                    ]}
                  >
                    <Input.TextArea rows={3} showCount maxLength={2000} placeholder="Nhập ghi chú chi tiết..." />
                  </Form.Item>
                )}
              </Form.Item>
            </>
          )}

          {(open === 'schedule' || open === 'reschedule') && (
            <>
              <Form.Item
                name={open === 'schedule' ? 'scheduledAt' : 'newScheduledAt'}
                label="Thời gian"
                rules={[
                  { required: true, message: 'Chọn thời gian phỏng vấn.' },
                  { validator: (_, v: Dayjs | undefined) => (!v || v.isAfter(dayjs()) ? Promise.resolve() : Promise.reject(new Error('Thời gian phải ở tương lai.'))) },
                ]}
              >
                <DatePicker showTime={{ format: 'HH:mm', minuteStep: 5 }} format="HH:mm DD/MM/YYYY" disabledDate={notPast} className="w-full" />
              </Form.Item>
            </>
          )}

          {(open === 'schedule' || open === 'reschedule' || open === 'editInterview') && (
            <>
              <div className="grid gap-x-4 sm:grid-cols-2">
                <Form.Item name="durationMinutes" label="Thời lượng (phút)" rules={[{ type: 'number', min: 1, max: 480, message: 'Từ 1 đến 480 phút.' }]}>
                  <InputNumber min={1} max={480} className="w-full" />
                </Form.Item>
                {(open === 'schedule' || open === 'editInterview') && (
                  <Form.Item name="interviewType" label="Hình thức">
                    <Select options={INTERVIEW_TYPES} />
                  </Form.Item>
                )}
              </div>
              <Form.Item
                name="location"
                label="Địa điểm"
                rules={[
                  { max: 255, message: 'Tối đa 255 ký tự.' },
                  ...(effectiveInterviewType === 'OFFLINE'
                    ? [{ required: true, whitespace: true, message: 'Phỏng vấn trực tiếp cần có địa điểm.' }]
                    : []),
                ]}
              >
                <Input placeholder="Văn phòng, phòng họp…" />
              </Form.Item>
              <Form.Item
                name="meetingLink"
                label="Link phòng họp trực tuyến"
                rules={[
                  { type: 'url', message: 'Link không hợp lệ.' },
                  ...(effectiveInterviewType === 'ONLINE'
                    ? [{ required: true, whitespace: true, message: 'Phỏng vấn trực tuyến cần có link phòng họp.' }]
                    : []),
                ]}
              >
                <Input placeholder="https://meet.google.com/…" />
              </Form.Item>
              {open === 'reschedule' && (
                <Form.Item name="reason" label="Lý do dời lịch" rules={REQUIRED}>
                  <Input.TextArea rows={2} maxLength={1000} />
                </Form.Item>
              )}
            </>
          )}

          {(open === 'cancel' || open === 'noshow' || open === 'withdraw') && (
            <Form.Item
              name="reason"
              label={open === 'cancel' ? 'Lý do hủy lịch' : open === 'noshow' ? 'Ghi chú vắng mặt' : open === 'withdraw' ? 'Lý do thu hồi offer' : 'Lý do không nhận việc'}
              rules={REQUIRED}
            >
              <Input.TextArea rows={3} maxLength={1000} showCount />
            </Form.Item>
          )}

          {open === 'notStarted' && (
            <>
              <Form.Item name="reasonCode" label="Lý do" rules={[{ required: true, message: 'Chọn lý do.' }]}>
                <Select
                  placeholder="Chọn lý do"
                  options={NOT_STARTED_REASONS.map((item) => ({
                    ...item,
                    disabled: item.value === 'CANDIDATE_NO_SHOW' && (!d?.plannedStartDate || dayjs().isBefore(dayjs(d.plannedStartDate), 'day')),
                  }))}
                />
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.reasonCode !== b.reasonCode}>
                {({ getFieldValue }) => {
                  const code = getFieldValue('reasonCode');
                  const required = code === 'CANDIDATE_OTHER' || code === 'EMPLOYER_CANCELLED';
                  return (
                    <Form.Item name="reason" label={required ? 'Ghi chú (bắt buộc)' : 'Ghi chú (không bắt buộc)'} rules={[{ required, whitespace: required, message: 'Vui lòng ghi chú lý do.' }, { max: 1000, message: 'Tối đa 1000 ký tự.' }]}>
                      <Input.TextArea rows={3} maxLength={1000} showCount />
                    </Form.Item>
                  );
                }}
              </Form.Item>
            </>
          )}

          {open === 'rejectBackup' && (
            <Form.Item name="reason" label="Ghi chú (không bắt buộc)">
              <Input.TextArea rows={3} maxLength={1000} showCount />
            </Form.Item>
          )}

          {open === 'result' && (
            <>
              <Form.Item name="result" label="Kết quả" rules={[{ required: true, message: 'Chọn kết quả.' }]}>
                <Radio.Group>
                  <Radio.Button value="PASS">Đạt</Radio.Button>
                  <Radio.Button value="FAIL">Không đạt</Radio.Button>
                  <Radio.Button value="BACKUP">Dự phòng</Radio.Button>
                </Radio.Group>
              </Form.Item>
              {watchedResult === 'PASS' && (
                <Form.Item name="nextAction" label="Bước tiếp theo" initialValue="MAKE_OFFER">
                  <Radio.Group>
                    <Radio value="MAKE_OFFER">Chuyển sang tạo offer</Radio>
                    <Radio value="">Phỏng vấn thêm vòng nữa</Radio>
                  </Radio.Group>
                </Form.Item>
              )}
              {watchedResult === 'FAIL' && (
                <p className="-mt-2 text-sm text-red-700">
                  Kết quả “Không đạt” sẽ kết thúc quy trình tuyển dụng của hồ sơ này.
                </p>
              )}
              <Form.Item
                name="feedback"
                label="Nhận xét / Đánh giá chi tiết"
                rules={[
                  { required: true, whitespace: true, message: 'Nhập nhận xét phỏng vấn.' },
                  { max: 2000, message: 'Nhận xét không được vượt quá 2.000 ký tự.' },
                ]}
              >
                <Input.TextArea rows={3} maxLength={2000} showCount />
              </Form.Item>
            </>
          )}

          {open === 'offer' && (
            <>
              <p className="mt-0 text-sm text-slate-600">
                Nhập mức lương và các mốc thời gian để gửi thư mời nhận việc (Offer) tới ứng viên <b>{d?.candidateFullName}</b>.
              </p>

              {/* Mức lương chính - Luôn theo tháng */}
              <div className="mb-4">
                <div className="grid gap-x-4 sm:grid-cols-[1fr_110px]">
                  <Form.Item
                    name="salary"
                    label={isHeadhuntCod ? 'Mức lương Gross mỗi tháng' : 'Mức lương mỗi tháng'}
                    extra={isHeadhuntCod ? 'Lương trước thuế mỗi tháng theo quy định tin tuyển dụng.' : 'Mặc định chi trả theo tháng.'}
                    rules={[{ required: true, message: 'Nhập mức lương.' }, { type: 'number', min: 0, message: 'Không được âm.' }]}
                  >
                    <InputNumber
                      min={0}
                      className="w-full"
                      placeholder="VD: 25.000.000"
                      formatter={(v) => `${v ?? ''}`.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}
                      parser={(v) => Number(String(v).replace(/\./g, '')) as 0}
                    />
                  </Form.Item>
                  <Form.Item name="currencyCode" label="Tiền tệ" rules={currencyCodeRules}>
                    <CurrencyCodeSelect />
                  </Form.Item>
                </div>
              </div>

              {/* Luôn ngầm định kỳ lương là MONTHLY cho tất cả dịch vụ */}
              <Form.Item name="salaryPeriod" hidden initialValue="MONTHLY">
                <Input />
              </Form.Item>

              {/* Chọn Gross / Net: Headhunt cố định Gross; AP và SS cho chọn với card trực quan */}
              {isHeadhuntCod ? (
                <Form.Item name="salaryBasis" hidden initialValue="GROSS">
                  <Input />
                </Form.Item>
              ) : (
                <div className="mb-4">
                  <Form.Item
                    name="salaryBasis"
                    label="Hình thức nhận lương"
                    rules={[{ required: true, message: 'Chọn Gross hoặc Net.' }]}
                  >
                    <Radio.Group className="w-full grid grid-cols-2 gap-3">
                      <div
                        onClick={() => form.setFieldValue('salaryBasis', 'GROSS')}
                        className={`cursor-pointer rounded-xl p-3 border transition-all flex items-start gap-2.5 ${
                          watchedSalaryBasis === 'GROSS'
                            ? 'border-2 border-[#0284C7] bg-[#F0F9FF] shadow-2xs'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <Radio value="GROSS" className="mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className={`text-[13.5px] leading-tight ${watchedSalaryBasis === 'GROSS' ? 'font-bold text-[#0C4A6E]' : 'font-semibold text-slate-900'}`}>Lương Gross</div>
                          <div className={`text-[12px] mt-0.5 leading-snug ${watchedSalaryBasis === 'GROSS' ? 'text-[#0369A1]' : 'text-slate-500'}`}>Trước thuế & các khoản bảo hiểm</div>
                        </div>
                      </div>
                      <div
                        onClick={() => form.setFieldValue('salaryBasis', 'NET')}
                        className={`cursor-pointer rounded-xl p-3 border transition-all flex items-start gap-2.5 ${
                          watchedSalaryBasis === 'NET'
                            ? 'border-2 border-[#0284C7] bg-[#F0F9FF] shadow-2xs'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <Radio value="NET" className="mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className={`text-[13.5px] leading-tight ${watchedSalaryBasis === 'NET' ? 'font-bold text-[#0C4A6E]' : 'font-semibold text-slate-900'}`}>Lương Net</div>
                          <div className={`text-[12px] mt-0.5 leading-snug ${watchedSalaryBasis === 'NET' ? 'text-[#0369A1]' : 'text-slate-500'}`}>Thực nhận về tay mỗi tháng</div>
                        </div>
                      </div>
                    </Radio.Group>
                  </Form.Item>
                </div>
              )}

              <div className="grid gap-x-4 sm:grid-cols-2">
                <Form.Item
                  name="startDate"
                  label="Ngày bắt đầu làm việc"
                  dependencies={['expiryDate']}
                  rules={[
                    { required: true, message: 'Chọn ngày bắt đầu.' },
                    ({ getFieldValue }) => ({
                      validator: (_, v: Dayjs | undefined) => {
                        const e = getFieldValue('expiryDate') as Dayjs | undefined;
                        return !v || !e || !v.isBefore(e, 'day') ? Promise.resolve() : Promise.reject(new Error('Không được trước hạn phản hồi.'));
                      },
                    }),
                  ]}
                >
                  <DatePicker format="DD/MM/YYYY" disabledDate={notPast} className="w-full" placeholder="Chọn ngày đi làm" />
                </Form.Item>
                <Form.Item
                  name="expiryDate"
                  label="Hạn phản hồi Offer"
                  extra="Hạn cuối để ứng viên đồng ý hoặc từ chối."
                  rules={[{ required: true, message: 'Chọn hạn phản hồi Offer.' }]}
                >
                  <DatePicker format="DD/MM/YYYY" disabledDate={notPast} className="w-full" placeholder="Chọn ngày hết hạn" />
                </Form.Item>
              </div>

              <Form.Item
                name="offerDocumentUrl"
                label="Đính kèm link thư mời / hợp đồng (không bắt buộc)"
                rules={[
                  { type: 'url', message: 'Link tài liệu không hợp lệ.' },
                  { max: 2048, message: 'Link tối đa 2048 ký tự.' },
                ]}
              >
                <Input placeholder="https://..." />
              </Form.Item>
            </>
          )}

          {open === 'plannedStart' && (
            <>
              <Alert
                className="mb-4"
                type={plannedStartLimitReached ? 'error' : 'info'}
                showIcon
                message={`Đã dời ${plannedStartChangeCount}/3 lần`}
                description={
                  plannedStartLimitReached
                    ? 'Đã đạt giới hạn dời ngày. Vui lòng xác nhận đi làm hoặc báo không nhận việc.'
                    : latestPlannedStartDate
                      ? `Ngày mới không được muộn hơn ${latestPlannedStartDate.format('DD/MM/YYYY')} (60 ngày từ ngày trong offer).`
                      : 'Ngày mới không được muộn quá 60 ngày so với ngày đã thỏa thuận trong offer.'
                }
              />
              <Form.Item name="plannedStartDate" label="Ngày nhận việc mới" rules={[{ required: true, message: 'Chọn ngày.' }]}>
                <DatePicker
                  format="DD/MM/YYYY"
                  disabled={plannedStartLimitReached}
                  disabledDate={(date) => notPast(date) || Boolean(latestPlannedStartDate && date.isAfter(latestPlannedStartDate, 'day'))}
                  className="w-full"
                />
              </Form.Item>
              <Form.Item name="reason" label="Lý do dời ngày" rules={REQUIRED}>
                <Input.TextArea rows={2} maxLength={1000} disabled={plannedStartLimitReached} />
              </Form.Item>
            </>
          )}

          {open === 'startWork' && (
            <>
              {d?.isReplacement && (
                <Alert
                  className="mb-4"
                  type="success"
                  showIcon
                  message="Người thay thế – không tính phí mới"
                  description="Nếu suất thay thế còn hiệu lực, xác nhận này sẽ dùng suất đó và khởi động lại thời hạn bảo hành."
                />
              )}
              <div className="mb-4 grid gap-3 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-2">
                <div>
                  <div className="text-slate-500">Ứng viên chấp nhận Offer</div>
                  <div className="font-medium text-slate-900">{fmt(acceptedOffer?.respondedAt, 'DD/MM/YYYY HH:mm')}</div>
                </div>
                <div>
                  <div className="text-slate-500">Ngày nhận việc dự kiến</div>
                  <div className="font-medium text-slate-900">{fmt(d?.plannedStartDate, 'DD/MM/YYYY')}</div>
                </div>
              </div>
              <Form.Item name="actualStartDate" label="Ngày thực tế đi làm" rules={[{ required: true, message: 'Chọn ngày.' }]}>
                <DatePicker
                  format="DD/MM/YYYY"
                  disabledDate={(x) =>
                    x.isAfter(dayjs(), 'day') ||
                    (offer?.respondedAt ? x.isBefore(dayjs(offer.respondedAt), 'day') : false)
                  }
                  className="w-full"
                />
              </Form.Item>
              <Alert
                className="mb-4"
                type={actualStartDiffersFromPlan ? 'warning' : 'info'}
                showIcon
                message={
                  actualStartDiffersFromPlan
                    ? 'Ngày thực tế khác ngày dự kiến — cần ghi rõ lý do.'
                    : 'Bảo hành và hạn thanh toán sẽ được tính từ ngày thực tế đi làm.'
                }
              />
              <div className="grid gap-x-4 sm:grid-cols-2">
                <Form.Item name="position" label="Vị trí" rules={[{ max: 150, message: 'Tối đa 150 ký tự.' }]}>
                  <Input />
                </Form.Item>
                <Form.Item name="department" label="Phòng ban" rules={[{ max: 150, message: 'Tối đa 150 ký tự.' }]}>
                  <Input />
                </Form.Item>
              </div>
              <Form.Item
                name="note"
                label={actualStartDiffersFromPlan ? 'Lý do ngày thực tế khác ngày dự kiến' : 'Ghi chú (không bắt buộc)'}
                dependencies={['actualStartDate']}
                rules={[
                  {
                    validator: (_, value) => {
                      const actualStartDate = form.getFieldValue('actualStartDate');
                      const differsFromPlan = Boolean(
                        d?.plannedStartDate &&
                          actualStartDate &&
                          !dayjs(actualStartDate).isSame(dayjs(d.plannedStartDate), 'day')
                      );
                      return differsFromPlan && !String(value ?? '').trim()
                        ? Promise.reject(new Error('Nhập lý do ngày thực tế khác ngày dự kiến.'))
                        : Promise.resolve();
                    },
                  },
                ]}
              >
                <Input.TextArea rows={2} maxLength={1000} />
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>

      <Drawer
        open={Boolean(historyInterviewId)}
        title="Lịch sử phỏng vấn"
        width="min(520px, 100vw)"
        onClose={() => setHistoryInterviewId(null)}
        destroyOnHidden
      >
        {interviewHistory.isLoading ? (
          <Skeleton active paragraph={{ rows: 5 }} />
        ) : interviewHistory.isError ? (
          <Alert type="error" showIcon message={getApiErrorMessage(interviewHistory.error, 'Không tải được lịch sử phỏng vấn.')} />
        ) : (interviewHistory.data ?? []).length === 0 ? (
          <p className="m-0 text-sm text-slate-600">Chưa có lịch sử cập nhật.</p>
        ) : (
          <ol className="m-0 list-none space-y-4 p-0">
            {interviewHistory.data!.map((item) => (
              <li key={item.historyId} className="border-0 border-l-2 border-solid border-blue-300 pl-4 text-sm">
                <div className="font-medium text-slate-900">
                  {item.oldStatus
                    ? `${pick(INTERVIEW_STATUS, item.oldStatus).label} → ${pick(INTERVIEW_STATUS, item.newStatus).label}`
                    : pick(INTERVIEW_STATUS, item.newStatus).label}
                </div>
                {(item.oldScheduledAt || item.newScheduledAt) && (
                  <div className="mt-1 text-slate-600">
                    {item.oldScheduledAt && `Cũ: ${fmt(item.oldScheduledAt)}`}
                    {item.oldScheduledAt && item.newScheduledAt && ' · '}
                    {item.newScheduledAt && `Mới: ${fmt(item.newScheduledAt)}`}
                  </div>
                )}
                {item.reason && <div className="mt-1 text-slate-600">Lý do: {item.reason}</div>}
                <div className="mt-1 text-xs text-slate-500">
                  {fmt(item.changedAt)}{item.changedByName ? ` · ${item.changedByName}` : ''}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Drawer>
      <Drawer
        open={offerHistoryOpen}
        title="Lịch sử điều chỉnh thư mời nhận việc"
        width="min(520px, 100vw)"
        onClose={() => setOfferHistoryOpen(false)}
        destroyOnHidden
      >
        <div className="space-y-3">
          {previousOffers.map((o) => {
            const s = pick(OFFER_STATUS, o.status);
            return (
              <div key={o.offerId} className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">Đề nghị trước đó · {money(o.salary, o.currencyCode)}</span>
                  <StatusDot tone={s.tone}>{s.label}</StatusDot>
                </div>
                <div className="mt-1 text-xs text-slate-600">
                  Bắt đầu {fmt(o.startDate, 'DD/MM/YYYY')} · hạn phản hồi {fmt(o.expiryDate, 'DD/MM/YYYY')}
                </div>
                {o.declineReason && <div className="mt-1 text-xs font-medium text-red-800">Lý do từ chối: {o.declineReason}</div>}
              </div>
            );
          })}
        </div>
      </Drawer>
    </Drawer>
  );
};

export default ApplicationWorkbench;
