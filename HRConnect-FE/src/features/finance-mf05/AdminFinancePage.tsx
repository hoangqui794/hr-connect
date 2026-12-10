/**
 * Admin › Tài chính MF-05 (HEADHUNT_COD, CV_SOURCING, CV_APPLICATION).
 * Top: "việc cần làm" tiles (fees to collect / overdue, commissions to approve / to pay) that jump to the filtered list.
 * Commissions: approve (only after the Client paid the service fee), record payouts, adjust, cancel.
 * Service fees: newest activity first, with the payment date, how it was paid (VNPay or transfer) and its reference;
 * record a transfer by hand. Posting fees: record CV_APPLICATION posting fees (N4). Payouts: who was paid, newest first.
 */
import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { Alert, App, Button, DatePicker, Drawer, Dropdown, Form, Input, InputNumber, Modal, Pagination, Radio, Select, Spin, Tag, Tooltip } from 'antd';
import { CaretDownOutlined, CaretUpOutlined, DeleteOutlined, EditOutlined, EyeOutlined, MoreOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { financeApi } from '@/services/api/financeApi';
import { placementReconciliationApi } from '@/services/api/hrApi';
import { getApiErrorMessage } from '@/services/apiClient';
import type { Commission, CommissionStatus, Payout, ServiceFee, ServiceFeeStatus } from '@/types/api/finance';
import { PageHero, StatTile, StatusDot } from '@/features/admin-console/ui';
import { a11yItemRender } from '@/components/common/paginationA11y';
import { matchesSearch } from '@/utils/searchMatch';
import { PostingFeePaymentsPanel } from './PostingFeePaymentsPanel';
import { JobLedgerPanel } from './JobLedgerPanel';
import { COMMISSION_STATUS, PAYOUT_STATUS, SERVICE_FEE_KIND, SERVICE_FEE_STATUS, date, labelOf, money, OWED_FEE_STATUS, isOwedToClient } from './financeLabels';

const byDateDesc = (a?: string | null, b?: string | null) => (b ? Date.parse(b) : 0) - (a ? Date.parse(a) : 0);

/** Whole days from today to the due date (negative once it has passed). */
const daysUntil = (due: string) => dayjs(due).startOf('day').diff(dayjs().startOf('day'), 'day');

/** VNPay payments are recorded with a "VNPAY-<transaction no>" reference; anything else was a transfer Admin recorded. */
const PaidVia: React.FC<{ reference?: string | null }> = ({ reference }) =>
  reference?.startsWith('VNPAY-') ? (
    <Tag color="blue" className="m-0">VNPay</Tag>
  ) : (
    <Tag className="m-0">Chuyển khoản</Tag>
  );

const SECTIONS: { value: Tab; label: string }[] = [
  { value: 'commissions', label: 'Hoa hồng' },
  { value: 'fees', label: 'Công nợ phí' },
  { value: 'postingFees', label: 'Phí đăng tin' },
  { value: 'payouts', label: 'Lịch sử chi' },
  { value: 'jobLedgers', label: 'Dòng tiền theo Job' },
];

// Ordered by what Admin acts on first.
const COMMISSION_FILTERS: CommissionStatus[] = ['EARNED', 'PAYABLE', 'PENDING', 'IN_WARRANTY', 'ON_HOLD', 'PAID', 'CANCELLED'];
const FEE_FILTERS: ServiceFeeStatus[] = ['PENDING', 'DUE', 'OVERDUE', 'PAID'];

const KIND_SERVICE: Record<string, { short: string; label: string; color: string }> = {
  PLACEMENT: { short: 'HH', label: 'Tuyển qua Affiliate — Phí tuyển dụng theo kết quả', color: 'gold' },
  DEPOSIT: { short: 'SS', label: 'CV Sourcing — Cung cấp hồ sơ', color: 'purple' },
  SETTLEMENT: { short: 'SS', label: 'CV Sourcing — Cung cấp hồ sơ', color: 'purple' },
  CREDIT: { short: 'SS', label: 'CV Sourcing — Hoàn cọc', color: 'purple' },
  REPLACEMENT_REFUND: { short: 'HH', label: 'Tuyển qua Affiliate — Hoàn phí thay thế', color: 'gold' },
};

const RECONCILIATION_STATUS: Record<string, { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }> = {
  PENDING: { label: 'Đang chờ đối soát', tone: 'warning' },
  CONFIRMED: { label: 'Đã xác nhận đối soát', tone: 'success' },
  FLAGGED: { label: 'Có sai lệch — cần xử lý', tone: 'danger' },
};

/** Number of rows for one status, from a one-row page (the API returns the total). */
const useCount = (key: string, fetch: () => Promise<{ totalCount: number }>) =>
  useQuery({ queryKey: ['mf05-count', key], queryFn: async () => (await fetch()).totalCount, staleTime: 30_000 });

type Tab = 'commissions' | 'fees' | 'postingFees' | 'payouts' | 'jobLedgers';
type Dialog =
  | { kind: 'payout'; commission: Commission }
  | { kind: 'adjust'; commission: Commission }
  | { kind: 'cancel'; commission: Commission }
  | { kind: 'fee'; fee: ServiceFee }
  | null;
type DetailItem =
  | { kind: 'commission'; item: Commission }
  | { kind: 'fee'; item: ServiceFee }
  | { kind: 'payout'; item: Payout }
  | null;

const PAGE_SIZE = 20;

export const AdminFinancePage: React.FC = () => {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('commissions');
  const [commissionStatus, setCommissionStatus] = useState<CommissionStatus | 'all'>('all');
  const [feeStatus, setFeeStatus] = useState<ServiceFeeStatus | 'all'>('all');
  const [feeDirection, setFeeDirection] = useState<'all' | 'collect' | 'refund'>('all');
  const [searchText, setSearchText] = useState('');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [pendingDeepLink, setPendingDeepLink] = useState<{
    tab: Tab | null;
    status: string | null;
    highlight: string | null;
    q: string | null;
  } | null>(null);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [detail, setDetail] = useState<DetailItem>(null);
  const [form] = Form.useForm();

  const toggleSort = (key: string) => {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, dir: 'desc' };
      if (prev.dir === 'desc') return { key, dir: 'asc' };
      return null;
    });
  };

  const commissions = useQuery({
    queryKey: ['mf05-commissions', commissionStatus, page],
    queryFn: () => financeApi.commissions({ status: commissionStatus, page, pageSize: PAGE_SIZE }),
    enabled: tab === 'commissions',
  });
  const fees = useQuery({
    queryKey: ['mf05-fees', feeStatus, page],
    queryFn: () => financeApi.serviceFees({ status: feeStatus, page, pageSize: PAGE_SIZE }),
    enabled: tab === 'fees',
  });
  const payouts = useQuery({
    queryKey: ['mf05-payouts', page],
    queryFn: () => financeApi.payouts({ page, pageSize: PAGE_SIZE }),
    enabled: tab === 'payouts',
  });
  const flaggedReconciliations = useQuery({
    queryKey: ['placement-reconciliations', 'admin', 'FLAGGED', 1],
    queryFn: () => placementReconciliationApi.list({ status: 'FLAGGED', page: 1, pageSize: 1 }, true),
  });
  const feesToCollect = useCount('fees-PENDING', () => financeApi.serviceFees({ status: 'PENDING', page: 1, pageSize: 1 }));
  // PENDING also holds money owed back to the Client, which is not a fee to collect.
  const creditsPending = useCount('fees-PENDING-CREDIT', () => financeApi.serviceFees({ status: 'PENDING', kind: 'CREDIT', page: 1, pageSize: 1 }));
  const refundsPending = useCount('fees-PENDING-REFUND', () => financeApi.serviceFees({ status: 'PENDING', kind: 'REPLACEMENT_REFUND', page: 1, pageSize: 1 }));
  const owedPending = (creditsPending.data ?? 0) + (refundsPending.data ?? 0);
  const feesOverdue = useCount('fees-OVERDUE', () => financeApi.serviceFees({ status: 'OVERDUE', page: 1, pageSize: 1 }));
  const toApprove = useCount('commissions-EARNED', () => financeApi.commissions({ status: 'EARNED', page: 1, pageSize: 1 }));
  const toPay = useCount('commissions-PAYABLE', () => financeApi.commissions({ status: 'PAYABLE', page: 1, pageSize: 1 }));

  const openFees = (status: ServiceFeeStatus) => { setTab('fees'); setFeeStatus(status); setFeeDirection('all'); setPage(1); };
  const openCommissions = (status: CommissionStatus) => { setTab('commissions'); setCommissionStatus(status); setPage(1); };

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const statusParam = searchParams.get('status')?.toUpperCase() ?? null;
    const highlightParam = searchParams.get('highlight');
    const queryParam = searchParams.get('q');

    if (!tabParam && !statusParam && !highlightParam && !queryParam) return;

    const validTab: Tab | null =
      tabParam === 'commissions' || tabParam === 'fees' || tabParam === 'postingFees' || tabParam === 'payouts' || tabParam === 'jobLedgers'
        ? tabParam
        : null;

    if (validTab) {
      setTab(validTab);
      setPage(1);
    }

    let resolvedStatus: string | null = null;
    if (validTab === 'commissions') {
      const nextStatus: CommissionStatus | 'all' =
        statusParam && COMMISSION_FILTERS.includes(statusParam as CommissionStatus)
          ? (statusParam as CommissionStatus)
          : 'all';
      setCommissionStatus(nextStatus);
      resolvedStatus = nextStatus;
    } else if (validTab === 'fees') {
      const nextStatus: ServiceFeeStatus | 'all' =
        statusParam && FEE_FILTERS.includes(statusParam as ServiceFeeStatus)
          ? (statusParam as ServiceFeeStatus)
          : 'all';
      setFeeStatus(nextStatus);
      resolvedStatus = nextStatus;
    }

    if (highlightParam || queryParam) {
      setPendingDeepLink({
        tab: validTab,
        status: resolvedStatus,
        highlight: highlightParam,
        q: queryParam,
      });
    } else {
      setHighlightedId(null);
      setSearchText('');
      setPendingDeepLink(null);
    }

    const next = new URLSearchParams(searchParams);
    next.delete('tab');
    next.delete('status');
    next.delete('highlight');
    next.delete('q');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (!pendingDeepLink) return;
    if (pendingDeepLink.tab && tab !== pendingDeepLink.tab) return;
    if (tab === 'commissions' && pendingDeepLink.status && commissionStatus !== pendingDeepLink.status) return;
    if (tab === 'fees' && pendingDeepLink.status && feeStatus !== pendingDeepLink.status) return;
    if (tab === 'commissions' && commissions.isLoading) return;
    if (tab === 'fees' && fees.isLoading) return;
    if (tab === 'payouts' && payouts.isLoading) return;

    let matchedId: string | null = null;
    if (pendingDeepLink.highlight) {
      const target = pendingDeepLink.highlight.toLowerCase();
      if (tab === 'commissions') {
        matchedId = (commissions.data?.items ?? []).find((c) => c.commissionId.toLowerCase() === target)?.commissionId ?? null;
      } else if (tab === 'fees') {
        matchedId = (fees.data?.items ?? []).find((f) => f.serviceFeeId.toLowerCase() === target)?.serviceFeeId ?? null;
      } else if (tab === 'payouts') {
        matchedId = (payouts.data?.items ?? []).find((p) => p.payoutId.toLowerCase() === target)?.payoutId ?? null;
      }
    }

    if (matchedId) {
      setSearchText('');
      setHighlightedId(null);
      window.requestAnimationFrame(() => {
        setHighlightedId(matchedId);
        window.requestAnimationFrame(() => {
          const el = document.querySelector<HTMLElement>(`tr[data-row-id="${matchedId}"]`);
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        });
      });
    } else if (pendingDeepLink.q) {
      setHighlightedId(null);
      setSearchText(pendingDeepLink.q);
      window.requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>('.admin-surface');
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    }

    setPendingDeepLink(null);
  }, [
    pendingDeepLink,
    tab,
    commissionStatus,
    feeStatus,
    commissions.isLoading,
    commissions.data?.items,
    fees.isLoading,
    fees.data?.items,
    payouts.isLoading,
    payouts.data?.items,
  ]);

  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('mf05-') });
  const action = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => {
      message.success('Đã lưu thay đổi.');
      setDialog(null);
      form.resetFields();
      refresh();
    },
    onError: (error) => message.error(getApiErrorMessage(error)),
  });

  const approve = (c: Commission) =>
    modal.confirm({
      title: 'Duyệt chi hoa hồng?',
      content: `${c.affiliateName ?? 'Affiliate'} — ${money(c.amount)}. Xác nhận đủ điều kiện để chuyển sang bước Ghi nhận chi trả.`,
      okText: 'Duyệt chi',
      cancelText: 'Hủy',
      onOk: () => action.mutateAsync(() => financeApi.approveCommission(c.commissionId)),
    });

  useEffect(() => {
    if (!dialog) return;
    if (dialog.kind === 'payout') {
      form.setFieldsValue({
        result: 'success',
        payoutDate: dayjs(),
        method: 'Chuyển khoản ngân hàng',
        transactionReference: undefined,
      });
    } else if (dialog.kind === 'adjust') {
      form.setFieldsValue({ newAmount: dialog.commission.amount, reason: undefined });
    } else if (dialog.kind === 'cancel') {
      form.resetFields();
    } else {
      form.setFieldsValue({ paidAt: dayjs(), paymentReference: undefined });
    }
  }, [dialog, form]);

  const submitDialog = async () => {
    let v: Record<string, unknown>;
    try {
      v = await form.validateFields();
    } catch {
      return;
    }
    if (!dialog) return;
    if (dialog.kind === 'payout') {
      action.mutate(() =>
        financeApi.recordPayout(dialog.commission.commissionId, {
          succeeded: v.result === 'success',
          payoutDate: (v.payoutDate as Dayjs).toISOString(),
          method: v.method as string | undefined,
          transactionReference: v.transactionReference as string | undefined,
        })
      );
    } else if (dialog.kind === 'adjust') {
      action.mutate(() => financeApi.adjustCommission(dialog.commission.commissionId, v.newAmount as number, v.reason as string));
    } else if (dialog.kind === 'cancel') {
      action.mutate(() => financeApi.cancelCommission(dialog.commission.commissionId, v.reason as string));
    } else {
      action.mutate(() =>
        financeApi.recordFeePayment(dialog.fee.serviceFeeId, {
          paidAt: (v.paidAt as Dayjs).toISOString(),
          paymentReference: v.paymentReference as string,
        })
      );
    }
  };

  type SimpleCol<T> = {
    key: string;
    title: React.ReactNode;
    align?: 'left' | 'right' | 'center';
    sortBy?: (a: T, b: T) => number;
    width?: string;
    render: (row: T) => React.ReactNode;
  };

  const renderDataTable = <T,>(
    cols: SimpleCol<T>[],
    rows: T[] | undefined,
    getKey: (row: T) => string | number,
    loading: boolean,
    emptyText: string,
    onRowClick?: (row: T) => void,
  ) => {
    const raw = rows ?? [];
    const activeSortCol = sort ? cols.find((c) => c.key === sort.key && c.sortBy) : undefined;
    const sorted = activeSortCol?.sortBy
      ? [...raw].sort((a, b) => (sort?.dir === 'asc' ? activeSortCol.sortBy!(a, b) : activeSortCol.sortBy!(b, a)))
      : raw;
    const isClientFiltered = Boolean(searchText.trim()) || (tab === 'fees' && feeDirection !== 'all');
    const total = isClientFiltered ? sorted.length : (active?.data?.totalCount ?? 0);
    // Fixed layout: every column keeps its width, the column without one takes the rest (at least 200px).
    // Below that width the table scrolls horizontally instead of squeezing columns together.
    const minWidth = cols.reduce((sum, c) => sum + (c.width ? parseInt(c.width, 10) : 200), 0);
    const cellAlign = (align?: 'left' | 'right' | 'center') =>
      align === 'right' ? 'text-right pr-4' : align === 'center' ? 'text-center' : 'text-left';

    return (
      <Spin spinning={loading}>
        {!loading && sorted.length === 0 ? (
          <div className="px-6 py-14 text-center text-sm text-slate-500">
            <div>{searchText.trim() ? 'Không tìm thấy kết quả phù hợp trên trang này.' : emptyText}</div>
            {searchText.trim() && (
              <Button className="mt-3" onClick={() => setSearchText('')}>Xóa từ khóa tìm kiếm</Button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full table-fixed border-collapse text-left text-[13px]" style={{ minWidth }}>
              {/* Same look as the admin-soft-table antd tables (Quy tắc hoa hồng...): white header with a
                  bottom rule, a light rule between rows, none after the last row. */}
              <thead className="bg-white">
                <tr>
                  {cols.map((col) => {
                    const alignCls = cellAlign(col.align);
                    const isSorted = sort?.key === col.key;
                    const ariaSort = col.sortBy
                      ? isSorted
                        ? sort?.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                      : undefined;
                    return (
                      <th
                        key={col.key}
                        aria-sort={ariaSort}
                        style={col.width ? { width: col.width } : undefined}
                        className={`border-0 border-b border-solid border-black/[0.08] bg-[#F9FAFC] px-3.5 py-3 text-[12px] font-medium tracking-[0.01em] text-[#4B5565] whitespace-nowrap ${alignCls}`}
                      >
                        {col.sortBy ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(col.key)}
                            className={`flex w-full items-center gap-1 hover:text-[#111827] transition-colors cursor-pointer bg-transparent border-0 p-0 ${
                              col.align === 'right'
                                ? 'justify-end'
                                : col.align === 'center'
                                  ? 'justify-center'
                                  : 'justify-start'
                            }`}
                          >
                            <span>{col.title}</span>
                            <span className="inline-flex flex-col leading-none" aria-hidden>
                              <CaretUpOutlined className={`text-[9px] -mb-0.5 ${isSorted && sort?.dir === 'asc' ? 'text-blue-600' : 'text-slate-300'}`} />
                              <CaretDownOutlined className={`text-[9px] ${isSorted && sort?.dir === 'desc' ? 'text-blue-600' : 'text-slate-300'}`} />
                            </span>
                          </button>
                        ) : (
                          col.title
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody key={`${tab}-${commissionStatus}-${feeStatus}-${feeDirection}-${page}`} className="bg-white">
                {sorted.map((row, idx) => {
                  const rowKey = String(getKey(row));
                  const isHighlighted = highlightedId !== null && highlightedId.toLowerCase() === rowKey.toLowerCase();
                  return (
                  <motion.tr
                    key={rowKey}
                    data-row-id={rowKey}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.24, delay: Math.min(idx, 10) * 0.025, ease: [0.22, 1, 0.36, 1] }}
                    tabIndex={onRowClick ? 0 : undefined}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onRowClick(row);
                            }
                          }
                        : undefined
                    }
                    className={`group transition-colors duration-150 [&:last-child>td]:border-b-0 ${
                      isHighlighted
                        ? 'admin-row-highlight font-semibold'
                        : 'hover:bg-slate-50/90'
                    } ${onRowClick ? 'cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-500' : ''}`}
                  >
                    {cols.map((col) => {
                      const alignCls = cellAlign(col.align);
                      return (
                        <td key={col.key} className={`border-0 border-b border-solid border-slate-100 px-3.5 py-3 align-middle text-slate-700 break-words ${alignCls}`}>
                          {col.render(row)}
                        </td>
                      );
                    })}
                  </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 && (
          <div className="flex items-center justify-end border-t border-slate-100 bg-white px-4 py-3">
            <Pagination
              current={page}
              pageSize={PAGE_SIZE}
              total={total}
              onChange={setPage}
              showSizeChanger={false}
              itemRender={a11yItemRender}
              size="small"
            />
          </div>
        )}
      </Spin>
    );
  };

  const commissionColumns: SimpleCol<Commission>[] = [
    {
      key: 'who',
      title: 'Ứng viên / Vị trí / Affiliate',
      render: (c) => {
        const isSourcing = Boolean(c.sourcingDeliveryId && !c.placementId);
        return (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-semibold text-slate-900">{c.candidateName ?? '—'}</span>
              <Tag color={isSourcing ? 'cyan' : 'blue'} className="m-0 text-[11px] leading-4 px-1.5 py-0">
                {isSourcing ? 'CV Sourcing' : 'Tuyển qua Affiliate'}
              </Tag>
            </div>
            <Tooltip title={[c.jobTitle, c.affiliateName].filter(Boolean).join(' · ') || undefined}>
              <div className="text-xs text-slate-500 line-clamp-1 mt-0.5">
                {c.jobTitle ?? '—'}
                {c.affiliateName ? <span className="text-slate-500"> · {c.affiliateName}</span> : null}
              </div>
            </Tooltip>
          </div>
        );
      },
    },
    {
      key: 'amount',
      title: 'Hoa hồng',
      align: 'right',
      width: '145px',
      sortBy: (a, b) => a.amount - b.amount,
      render: (c) => {
        const isSourcing = Boolean(c.sourcingDeliveryId && !c.placementId);
        return (
          <div className="text-right whitespace-nowrap">
            <div className="font-mono font-semibold text-slate-900 tabular-nums">{money(c.amount)}</div>
            <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
              {isSourcing && !c.warrantyEndDate ? 'Không áp dụng' : `Bảo hành: ${date(c.warrantyEndDate)}`}
            </div>
          </div>
        );
      },
    },
    {
      key: 'status',
      title: 'Trạng thái & Phí Client',
      width: '215px',
      render: (c) => {
        let s = labelOf(COMMISSION_STATUS, c.status);
        if (c.status === 'EARNED') {
          s = c.serviceFeeStatus === 'PAID'
            ? { label: 'Đủ điều kiện · Chờ duyệt', tone: 'info', hint: 'Client đã thanh toán phí dịch vụ, chờ Admin duyệt chi' }
            : { label: 'Đã đạt · Chờ Client thanh toán', tone: 'warning', hint: 'Ứng viên đã hết bảo hành, chờ Client thanh toán phí dịch vụ' };
        }
        const feeBadge = !c.serviceFeeStatus
          ? { tone: 'neutral' as const, label: 'Chưa phát sinh phí' }
          : labelOf(SERVICE_FEE_STATUS, c.serviceFeeStatus);
        return (
          <div className="space-y-1">
            <Tooltip title={s.hint}>
              <span><StatusDot tone={s.tone}>{s.label}</StatusDot></span>
            </Tooltip>
            <div className="text-[11.5px] text-slate-500">
              Phí Client: <span className="font-medium text-slate-700">{feeBadge.label}</span>
            </div>
          </div>
        );
      },
    },
    {
      key: 'actions',
      title: 'Thao tác',
      align: 'right',
      width: '170px',
      render: (c) => {
        const canModify = !['PAID', 'CANCELLED'].includes(c.status);
        const hasPrimary = c.status === 'EARNED' || c.status === 'PAYABLE';
        if (!hasPrimary && !canModify) {
          return (
            <div className="flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                aria-label={`Xem chi tiết hoa hồng ${c.candidateName ?? c.commissionId}`}
                onClick={() => setDetail({ kind: 'commission', item: c })}
                className="inline-flex items-center rounded-md border-0 bg-transparent px-2 py-1 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                Chi tiết
              </button>
            </div>
          );
        }
        return (
          <div
            className="flex items-center justify-end gap-1.5 whitespace-nowrap"
            onClick={(e) => e.stopPropagation()}
          >
            {c.status === 'EARNED' && (
              <Tooltip title={c.serviceFeeStatus !== 'PAID' ? 'Cần ghi nhận doanh nghiệp thanh toán phí dịch vụ trước khi duyệt chi' : 'Duyệt cho phép chi trả hoa hồng này'}>
                <span className="inline-block">
                  <Button
                    size="small"
                    type="primary"
                    className={`!h-8 !px-3 !text-xs !font-medium !rounded-md !shadow-none active:scale-[0.985] ${
                      c.serviceFeeStatus !== 'PAID'
                        ? '!border-transparent !bg-slate-100 !text-slate-500 hover:!bg-slate-100'
                        : ''
                    }`}
                    disabled={c.serviceFeeStatus !== 'PAID'}
                    onClick={() => approve(c)}
                  >
                    Duyệt chi
                  </Button>
                </span>
              </Tooltip>
            )}
            {c.status === 'PAYABLE' && (
              <Button
                size="small"
                type="primary"
                className="!h-8 !px-3 !text-xs !font-medium !rounded-md !shadow-none active:scale-[0.985]"
                onClick={() => setDialog({ kind: 'payout', commission: c })}
              >
                Ghi nhận chi
              </Button>
            )}
            {canModify && (
              <Dropdown
                trigger={['click']}
                placement="bottomRight"
                menu={{
                  items: [
                    {
                      key: 'detail',
                      icon: <EyeOutlined />,
                      label: 'Xem chi tiết',
                      onClick: () => setDetail({ kind: 'commission', item: c }),
                    },
                    ...(c.status === 'EARNED' && c.serviceFeeStatus !== 'PAID'
                      ? [
                          {
                            key: 'view-fees',
                            icon: <EyeOutlined />,
                            label: 'Xem công nợ phí',
                            onClick: () => {
                              setTab('fees');
                              setFeeStatus('all');
                              setFeeDirection('all');
                              setPage(1);
                              setSearchText(c.candidateName ?? c.jobTitle ?? '');
                            },
                          },
                        ]
                      : []),
                    {
                      key: 'adjust',
                      icon: <EditOutlined />,
                      label: 'Điều chỉnh số tiền',
                      onClick: () => setDialog({ kind: 'adjust', commission: c }),
                    },
                    {
                      key: 'cancel',
                      icon: <DeleteOutlined />,
                      label: 'Hủy hoa hồng',
                      danger: true,
                      onClick: () => setDialog({ kind: 'cancel', commission: c }),
                    },
                  ],
                }}
              >
                <Button
                  type="text"
                  size="small"
                  icon={<MoreOutlined />}
                  aria-label={`Thao tác khác: ${c.candidateName ?? c.commissionId}`}
                  className="!h-8 !w-8 !rounded-md text-slate-500 hover:!text-slate-900 hover:!bg-slate-100"
                />
              </Dropdown>
            )}
          </div>
        );
      },
    },
  ];

  const feeColumns: SimpleCol<ServiceFee>[] = [
    {
      key: 'item',
      title: 'Khoản phí',
      render: (f) => {
        const kind = f.kind ?? 'PLACEMENT';
        const svc = KIND_SERVICE[kind];
        return (
          <div className="flex items-start gap-2.5 min-w-0">
            <Tooltip title={svc.label}>
              <Tag color={svc.color} tabIndex={0} className="m-0 mt-0.5 font-semibold shrink-0">{svc.short}</Tag>
            </Tooltip>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-semibold text-slate-900">{f.companyName ?? '—'}</span>
                <span className="inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                  {labelOf(SERVICE_FEE_KIND, kind).label}
                </span>
              </div>
              <Tooltip title={[f.jobTitle, kind === 'PLACEMENT' ? f.candidateName : null].filter(Boolean).join(' · ') || undefined}>
                <div className="mt-0.5 text-xs text-slate-500 line-clamp-1">
                  {f.jobTitle ?? '—'}
                  {kind === 'PLACEMENT' && f.candidateName ? <span className="text-slate-700"> · {f.candidateName}</span> : null}
                </div>
              </Tooltip>
              {f.sourcingTarget && f.sourcingTarget > 0 ? (
                <div className="mt-1 inline-flex items-center rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 tabular-nums">
                  Đã nhận: {f.sourcingCounted ?? 0}/{f.sourcingTarget} CV
                </div>
              ) : null}
            </div>
          </div>
        );
      },
    },
    {
      key: 'amount',
      title: 'Số tiền',
      align: 'right',
      width: '140px',
      sortBy: (a, b) => a.amount - b.amount,
      render: (f) => (
        <div className="text-right whitespace-nowrap">
          <div className="font-mono font-semibold text-slate-900 tabular-nums">{money(f.amount, f.currencyCode)}</div>
          {isOwedToClient(f.kind) && <div className="text-[11px] text-amber-700 mt-0.5">Hoàn cho doanh nghiệp</div>}
        </div>
      ),
    },
    {
      key: 'status',
      title: 'Trạng thái / Thanh toán',
      width: '240px',
      sortBy: (a, b) => byDateDesc(b.paidAt ?? b.dueDate, a.paidAt ?? a.dueDate),
      render: (f) => {
        const s = (isOwedToClient(f.kind) && OWED_FEE_STATUS[f.status]) || labelOf(SERVICE_FEE_STATUS, f.status);
        const open = f.status === 'PENDING' || f.status === 'DUE' || f.status === 'OVERDUE';
        const days = f.dueDate ? daysUntil(f.dueDate) : null;
        return (
          <div className="space-y-1">
            <StatusDot tone={s.tone}>{s.label}</StatusDot>
            {f.paidAt ? (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                <span className="font-medium tabular-nums text-slate-700">{date(f.paidAt)}</span>
                <PaidVia reference={f.paymentReference} />
                {f.paymentReference && <span className="font-mono text-[11px] text-slate-500">{f.paymentReference}</span>}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-xs text-slate-500 tabular-nums">
                <span>Hạn: {date(f.dueDate)}</span>
                {open && days !== null && (
                  <span className={`font-medium ${days < 0 ? 'text-red-600' : days <= 3 ? 'text-amber-700' : 'text-slate-500'}`}>
                    ({days < 0 ? `Quá hạn ${-days} ngày` : days === 0 ? 'Hôm nay' : `Còn ${days} ngày`})
                  </span>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      title: 'Thao tác',
      align: 'right',
      width: '195px',
      render: (f) => {
        const canRecord = f.status === 'PENDING' || f.status === 'DUE' || f.status === 'OVERDUE';
        const waitingForReconciliation = Boolean(f.reconciliationStatus && f.reconciliationStatus !== 'CONFIRMED');
        return (
          <div
            className="flex items-center justify-end gap-1.5 whitespace-nowrap"
            onClick={(e) => e.stopPropagation()}
          >
            {canRecord ? (
              <>
                <Tooltip title={waitingForReconciliation ? 'Chờ nhân sự nội bộ hoàn tất đối soát nhận việc' : undefined}>
                  <span>
                    <Button
                      size="small"
                      type="primary"
                      className={`!h-8 !px-3 !text-xs !font-medium !rounded-md !shadow-none whitespace-nowrap active:scale-[0.985] ${
                        waitingForReconciliation
                          ? '!border-transparent !bg-slate-100 !text-slate-500 hover:!bg-slate-100'
                          : ''
                      }`}
                      disabled={waitingForReconciliation}
                      onClick={() => setDialog({ kind: 'fee', fee: f })}
                    >
                      {waitingForReconciliation ? 'Chờ đối soát' : isOwedToClient(f.kind) ? 'Ghi nhận đã hoàn' : 'Ghi nhận đã thu'}
                    </Button>
                  </span>
                </Tooltip>
                <Tooltip title="Xem chi tiết">
                  <Button
                    type="text"
                    size="small"
                    icon={<EyeOutlined />}
                    aria-label={`Xem chi tiết khoản phí ${f.companyName ?? f.serviceFeeId}`}
                    onClick={() => setDetail({ kind: 'fee', item: f })}
                    className="!h-8 !w-8 !rounded-md text-slate-500 hover:!text-slate-900 hover:!bg-slate-100"
                  />
                </Tooltip>
              </>
            ) : (
              <button
                type="button"
                aria-label={`Xem chi tiết khoản phí ${f.companyName ?? f.serviceFeeId}`}
                onClick={() => setDetail({ kind: 'fee', item: f })}
                className="inline-flex h-8 items-center rounded-md border-0 bg-transparent px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                Chi tiết
              </button>
            )}
          </div>
        );
      },
    },
  ];

  const payoutColumns: SimpleCol<Payout>[] = [
    {
      key: 'who',
      title: 'Affiliate / Ứng viên',
      render: (p) => (
        <div className="min-w-0">
          <div className="font-semibold text-slate-900">{p.affiliateName ?? '—'}</div>
          <div className="text-xs text-slate-500 line-clamp-1 mt-0.5">
            {[p.candidateName, p.jobTitle].filter(Boolean).join(' · ') || '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'amount',
      title: 'Số tiền',
      align: 'right',
      width: '140px',
      sortBy: (a, b) => a.amount - b.amount,
      render: (p) => <span className="font-mono font-semibold text-slate-900 tabular-nums">{money(p.amount)}</span>,
    },
    {
      key: 'method',
      title: 'Thanh toán',
      width: '215px',
      sortBy: (a, b) => byDateDesc(b.payoutDate ?? b.createdAt, a.payoutDate ?? a.createdAt),
      render: (p) => (
        <div>
          <div className="flex items-center gap-1.5 text-slate-800">
            <span className="font-medium">{p.method ?? '—'}</span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600 tabular-nums">
              Lần {p.attemptNo}
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 tabular-nums">
            <span>{date(p.payoutDate ?? p.createdAt)}</span>
            {p.transactionReference && <span className="font-mono text-[11px]">· {p.transactionReference}</span>}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      title: 'Kết quả',
      width: '165px',
      render: (p) => {
        const s = labelOf(PAYOUT_STATUS, p.status);
        return <StatusDot tone={s.tone}>{s.label}</StatusDot>;
      },
    },
    {
      key: 'actions',
      title: 'Thao tác',
      align: 'right',
      width: '100px',
      render: (p) => (
        <div className="flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            aria-label={`Xem chi tiết lần chi ${p.affiliateName ?? p.payoutId}`}
            onClick={() => setDetail({ kind: 'payout', item: p })}
            className="inline-flex h-8 items-center rounded-md border-0 bg-transparent px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            Chi tiết
          </button>
        </div>
      ),
    },
  ];

  const active = tab === 'commissions' ? commissions : tab === 'fees' ? fees : tab === 'payouts' ? payouts : null;

  return (
    <div className="admin-stagger space-y-3">
      <PageHero
        eyebrow="Phí dịch vụ và hoa hồng"
        title="Tài chính"
        description="Quản lý thu phí Client, duyệt & chi hoa hồng Affiliate và đối soát dòng tiền theo từng Job."
        actions={<Button icon={<ReloadOutlined />} onClick={refresh}>Làm mới</Button>}
      />

      {/* Shown only when there is something to fix: an always-on "0 hồ sơ" banner is noise. */}
      {(flaggedReconciliations.data?.totalCount ?? 0) > 0 && (
        <Alert
          className="!py-2 !px-3.5"
          type="warning"
          showIcon
          message={
            <span className="text-[13px]">
              <strong className="font-semibold">Đối soát cần xử lý</strong>:{' '}
              {flaggedReconciliations.data!.totalCount} hồ sơ có thông tin nhận việc không khớp; phí của các hồ sơ này chưa thu được.
            </span>
          }
          action={
            <Button size="small" onClick={() => navigate('/admin/placement-reconciliations')}>
              Mở danh sách đối soát
            </Button>
          }
        />
      )}

      {tab !== 'jobLedgers' && (
        <section aria-label="Việc cần làm" className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <StatTile
            label="Phí chờ thu"
            value={feesToCollect.data === undefined ? '—' : Math.max(0, feesToCollect.data - owedPending)}
            hint={owedPending > 0 ? `Client chưa thanh toán · ${owedPending} khoản cần hoàn cho Client` : 'Client chưa thanh toán'}
            tone="warning"
            active={tab === 'fees' && feeStatus === 'PENDING'}
            onClick={() => openFees('PENDING')}
          />
          <StatTile
            label="Phí quá hạn"
            value={feesOverdue.data ?? '—'}
            hint="Cần nhắc Client"
            tone="danger"
            active={tab === 'fees' && feeStatus === 'OVERDUE'}
            onClick={() => openFees('OVERDUE')}
          />
          <StatTile
            label="Hoa hồng chờ duyệt"
            value={toApprove.data ?? '—'}
            hint="Đã qua bảo hành"
            tone="info"
            active={tab === 'commissions' && commissionStatus === 'EARNED'}
            onClick={() => openCommissions('EARNED')}
          />
          <StatTile
            label="Hoa hồng chờ chi"
            value={toPay.data ?? '—'}
            hint="Đã duyệt, chờ chuyển khoản"
            tone="success"
            active={tab === 'commissions' && commissionStatus === 'PAYABLE'}
            onClick={() => openCommissions('PAYABLE')}
          />
        </section>
      )}

      {active?.isError && <Alert className="mb-4" type="error" showIcon message={getApiErrorMessage(active.error)} />}
      <section className="admin-surface overflow-hidden">
        {/* Toolbar: segmented pill tabs on the left, contextual status filter on the right. */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white px-4 py-3.5">
          <div
            role="tablist"
            aria-label="Mục tài chính"
            className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-200/70 p-1"
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              const idx = SECTIONS.findIndex((item) => item.value === tab);
              const nextIdx = e.key === 'ArrowRight'
                ? (idx + 1) % SECTIONS.length
                : (idx - 1 + SECTIONS.length) % SECTIONS.length;
              setTab(SECTIONS[nextIdx].value);
              setPage(1);
              setSearchText('');
            }}
          >
            {SECTIONS.map((s) => {
              const selected = tab === s.value;
              return (
                <button
                  key={s.value}
                  id={`finance-tab-${s.value}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`finance-panel-${s.value}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => { setTab(s.value); setPage(1); setSearchText(''); }}
                  className={`relative cursor-pointer rounded-lg border-0 bg-transparent px-3.5 py-1.5 text-[13.5px] transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--console-accent)] ${
                    selected
                      ? 'font-semibold text-[#111827]'
                      : 'font-medium text-[#4B5565] hover:text-[#111827]'
                  }`}
                >
                  {selected && (
                    <motion.span
                      layoutId="finance-tab-pill"
                      transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                      className="absolute inset-0 rounded-lg bg-white shadow-[0_1px_2px_rgba(17,24,39,0.06)]"
                      aria-hidden
                    />
                  )}
                  <span className="relative z-10">{s.label}</span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Input
              allowClear
              prefix={<SearchOutlined className="text-slate-500" />}
              placeholder={
                tab === 'commissions'
                  ? 'Tìm ứng viên, vị trí, Affiliate...'
                  : tab === 'fees'
                    ? 'Tìm doanh nghiệp, vị trí, ứng viên, mã tham chiếu...'
                    : tab === 'postingFees'
                      ? 'Tìm tin tuyển dụng, doanh nghiệp, gói...'
                      : tab === 'jobLedgers'
                        ? 'Tìm tên tin tuyển dụng, doanh nghiệp...'
                        : 'Tìm Affiliate, ứng viên, vị trí, mã giao dịch...'
              }
              aria-label="Tìm kiếm tài chính"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className="w-full sm:w-[290px]"
            />
            {(tab === 'commissions' || tab === 'fees') && (
              <>
                {tab === 'fees' && (
                  <label className="flex items-center gap-2 text-[13px] font-medium text-slate-600">
                    <span>Loại khoản</span>
                    <Select<'all' | 'collect' | 'refund'>
                      aria-label="Loại khoản phí"
                      className="w-40"
                      value={feeDirection}
                      onChange={(v) => setFeeDirection(v)}
                      options={[
                        { value: 'all', label: 'Tất cả' },
                        { value: 'collect', label: 'Thu phí' },
                        { value: 'refund', label: owedPending > 0 ? `Hoàn tiền (${owedPending})` : 'Hoàn tiền' },
                      ]}
                    />
                  </label>
                )}
                <label className="flex items-center gap-2 text-[13px] font-medium text-slate-600">
                  <span>Trạng thái</span>
                  {tab === 'commissions' ? (
                    <Select<CommissionStatus | 'all'>
                      aria-label="Trạng thái hoa hồng"
                      className="w-56"
                      value={commissionStatus}
                      onChange={(v) => { setCommissionStatus(v); setPage(1); }}
                      options={[{ value: 'all', label: 'Tất cả' }, ...COMMISSION_FILTERS.map((s) => ({ value: s, label: COMMISSION_STATUS[s].label }))]}
                    />
                  ) : (
                    <Select<ServiceFeeStatus | 'all'>
                      aria-label="Trạng thái phí"
                      className="w-48"
                      value={feeStatus}
                      onChange={(v) => { setFeeStatus(v); setPage(1); }}
                      options={[{ value: 'all', label: 'Tất cả' }, ...FEE_FILTERS.map((s) => ({ value: s, label: SERVICE_FEE_STATUS[s].label }))]}
                    />
                  )}
                </label>
              </>
            )}
          </div>
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={tab}
            id={`finance-panel-${tab}`}
            role="tabpanel"
            aria-labelledby={`finance-tab-${tab}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            {tab === 'commissions' && renderDataTable(
              commissionColumns,
              (commissions.data?.items ?? []).filter((c) =>
                matchesSearch(searchText, c.candidateName, c.jobTitle, c.affiliateName)
              ),
              (c) => c.commissionId,
              commissions.isFetching,
              'Chưa có hoa hồng nào.',
              (c) => setDetail({ kind: 'commission', item: c })
            )}
            {tab === 'fees' && renderDataTable(
              feeColumns,
              (fees.data?.items ?? []).filter((f) => {
                if (feeDirection === 'collect' && isOwedToClient(f.kind)) return false;
                if (feeDirection === 'refund' && !isOwedToClient(f.kind)) return false;
                return matchesSearch(searchText, f.companyName, f.jobTitle, f.candidateName, f.paymentReference);
              }),
              (f) => f.serviceFeeId,
              fees.isFetching,
              'Chưa có công nợ phí nào.',
              (f) => setDetail({ kind: 'fee', item: f })
            )}
            {tab === 'postingFees' && (
              <PostingFeePaymentsPanel
                enabled={tab === 'postingFees'}
                searchText={searchText}
                onClearSearch={() => setSearchText('')}
              />
            )}
            {tab === 'payouts' && renderDataTable(
              payoutColumns,
              (payouts.data?.items ?? []).filter((p) =>
                matchesSearch(searchText, p.affiliateName, p.candidateName, p.jobTitle, p.transactionReference)
              ),
              (p) => p.payoutId,
              payouts.isFetching,
              'Chưa có lần chi nào.',
              (p) => setDetail({ kind: 'payout', item: p })
            )}
            {tab === 'jobLedgers' && <JobLedgerPanel searchText={searchText} />}
          </motion.div>
        </AnimatePresence>
      </section>

      <Drawer
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        width="min(520px, 100vw)"
        title={
          detail?.kind === 'commission' ? 'Chi tiết hoa hồng'
            : detail?.kind === 'fee' ? 'Chi tiết công nợ phí'
              : detail?.kind === 'payout' ? 'Chi tiết lần chi trả'
                : ''
        }
        styles={{ body: { background: '#F5F7FA', padding: '16px 20px' } }}
      >
        {detail?.kind === 'commission' && (() => {
          const c = detail.item;
          const isSourcing = Boolean(c.sourcingDeliveryId && !c.placementId);
          const s = labelOf(COMMISSION_STATUS, c.status);
          const feeLabel = !c.serviceFeeStatus ? 'Chưa phát sinh phí' : labelOf(SERVICE_FEE_STATUS, c.serviceFeeStatus).label;
          return (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200/80 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-500">Số tiền hoa hồng</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">{money(c.amount)}</div>
                  </div>
                  <StatusDot tone={s.tone}>{s.label}</StatusDot>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Tag color={isSourcing ? 'cyan' : 'blue'} className="m-0">{isSourcing ? 'CV Sourcing' : 'Tuyển qua Affiliate'}</Tag>
                  <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                    Phí Client: {feeLabel}
                  </span>
                </div>
              </div>

              {c.bonusBreakdown && (
                <div className="rounded-xl border border-slate-200/80 bg-white p-4">
                  <h4 className="mb-3 text-xs font-semibold text-slate-500">Chi tiết thưởng hoa hồng</h4>
                  <dl className="grid grid-cols-[1fr_auto] gap-y-2 gap-x-3 text-[13px]">
                    <dt className="text-slate-600">Hoa hồng cơ bản</dt>
                    <dd className="m-0 font-mono font-medium text-slate-900 tabular-nums">
                      {money(c.bonusBreakdown.baseCommissionAmount)}
                    </dd>
                    <dt className="text-slate-600">
                      Thưởng hạng {c.bonusBreakdown.affiliateTierLabel} (+{c.bonusBreakdown.tierBonusPercent}%)
                    </dt>
                    <dd className="m-0 font-mono font-medium text-emerald-700 tabular-nums">
                      +{money(c.bonusBreakdown.tierBonusAmount)}
                    </dd>
                    <dt className="text-slate-600">
                      Thưởng chất lượng CV
                      {c.bonusBreakdown.cvMatchScore != null ? ` (AI ${c.bonusBreakdown.cvMatchScore}đ)` : ''}
                      {` (+${c.bonusBreakdown.cvQualityBonusPercent}%)`}
                    </dt>
                    <dd className="m-0 font-mono font-medium text-emerald-700 tabular-nums">
                      +{money(c.bonusBreakdown.cvQualityBonusAmount)}
                    </dd>
                    {c.bonusBreakdown.isAdjusted && (
                      <>
                        <dt className="border-t border-slate-100 pt-2 text-slate-600">Theo cách tính ban đầu</dt>
                        <dd className="m-0 border-t border-slate-100 pt-2 font-mono font-medium text-slate-900 tabular-nums">
                          {money(c.bonusBreakdown.originalCommissionAmount)}
                        </dd>
                        <dt className="text-slate-600">Điều chỉnh bởi Admin</dt>
                        <dd
                          className={`m-0 font-mono font-medium tabular-nums ${
                            c.amount >= c.bonusBreakdown.originalCommissionAmount ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {c.amount >= c.bonusBreakdown.originalCommissionAmount ? '+' : '−'}
                          {money(Math.abs(c.amount - c.bonusBreakdown.originalCommissionAmount))}
                        </dd>
                      </>
                    )}
                    <dt className="border-t border-slate-100 pt-2 font-semibold text-slate-900">Tổng hoa hồng</dt>
                    <dd className="m-0 border-t border-slate-100 pt-2 font-mono font-bold text-slate-900 tabular-nums">
                      {money(c.amount)}
                    </dd>
                  </dl>
                </div>
              )}

              <div className="rounded-xl border border-slate-200/80 bg-white p-4">
                <h4 className="mb-3 text-xs font-semibold text-slate-500">Thông tin hồ sơ</h4>
                <dl className="grid grid-cols-[120px_1fr] gap-y-2.5 gap-x-3 text-[13px]">
                  <dt className="text-slate-500">Ứng viên</dt>
                  <dd className="m-0 font-semibold text-slate-900">{c.candidateName ?? '—'}</dd>
                  <dt className="text-slate-500">Vị trí tuyển</dt>
                  <dd className="m-0 text-slate-800">{c.jobTitle ?? '—'}</dd>
                  <dt className="text-slate-500">Affiliate</dt>
                  <dd className="m-0 font-medium text-slate-900">{c.affiliateName ?? '—'}</dd>
                  <dt className="text-slate-500">Hết bảo hành</dt>
                  <dd className="m-0 tabular-nums text-slate-800">{isSourcing && !c.warrantyEndDate ? 'Không áp dụng' : date(c.warrantyEndDate)}</dd>
                  <dt className="text-slate-500">Ngày duyệt</dt>
                  <dd className="m-0 tabular-nums text-slate-800">{date(c.approvedAt)}</dd>
                  <dt className="text-slate-500">Ngày tạo</dt>
                  <dd className="m-0 tabular-nums text-slate-800">{date(c.createdAt)}</dd>
                  <dt className="text-slate-500">Mã hoa hồng</dt>
                  <dd className="m-0 font-mono text-xs text-slate-600 break-all">{c.commissionId}</dd>
                </dl>
              </div>

              {c.affiliateBank?.bankAccountNumber && (
                <div className="rounded-xl border border-slate-200/80 bg-white p-4">
                  <h4 className="mb-3 text-xs font-semibold text-slate-500">Tài khoản nhận tiền</h4>
                  <dl className="grid grid-cols-[120px_1fr] gap-y-2 gap-x-3 text-[13px]">
                    <dt className="text-slate-500">Ngân hàng</dt>
                    <dd className="m-0 font-medium text-slate-900">{c.affiliateBank.bankName}{c.affiliateBank.bankBranch ? ` — ${c.affiliateBank.bankBranch}` : ''}</dd>
                    <dt className="text-slate-500">Số tài khoản</dt>
                    <dd className="m-0 font-mono font-semibold text-slate-900 tabular-nums">{c.affiliateBank.bankAccountNumber}</dd>
                    <dt className="text-slate-500">Chủ tài khoản</dt>
                    <dd className="m-0 font-medium text-slate-900">{c.affiliateBank.bankAccountHolder}</dd>
                  </dl>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                {c.status === 'EARNED' && (
                  <Button
                    type="primary"
                    disabled={c.serviceFeeStatus !== 'PAID'}
                    onClick={() => { setDetail(null); approve(c); }}
                  >
                    Duyệt chi
                  </Button>
                )}
                {c.status === 'PAYABLE' && (
                  <Button
                    type="primary"
                    onClick={() => {
                      setDetail(null);
                      setDialog({ kind: 'payout', commission: c });
                    }}
                  >
                    Ghi nhận chi
                  </Button>
                )}
                {!['PAID', 'CANCELLED'].includes(c.status) && (
                  <>
                    <Button onClick={() => { setDetail(null); setDialog({ kind: 'adjust', commission: c }); }}>
                      Điều chỉnh số tiền
                    </Button>
                    <Button danger onClick={() => { setDetail(null); setDialog({ kind: 'cancel', commission: c }); }}>
                      Hủy hoa hồng
                    </Button>
                  </>
                )}
              </div>
            </div>
          );
        })()}

        {detail?.kind === 'fee' && (() => {
          const f = detail.item;
          const kind = f.kind ?? 'PLACEMENT';
          const s = (isOwedToClient(f.kind) && OWED_FEE_STATUS[f.status]) || labelOf(SERVICE_FEE_STATUS, f.status);
          const canRecord = f.status === 'PENDING' || f.status === 'DUE' || f.status === 'OVERDUE';
          const waitingForReconciliation = Boolean(f.reconciliationStatus && f.reconciliationStatus !== 'CONFIRMED');
          return (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200/80 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-500">{labelOf(SERVICE_FEE_KIND, kind).label}</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">{money(f.amount, f.currencyCode)}</div>
                    {kind === 'PLACEMENT' && (
                      <div className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                        Công thức: {money(f.baseSalary, f.currencyCode)} × {f.feeMultiplier}
                      </div>
                    )}
                  </div>
                  <StatusDot tone={s.tone}>{s.label}</StatusDot>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-white p-4">
                <h4 className="mb-3 text-xs font-semibold text-slate-500">Chi tiết công nợ</h4>
                <dl className="grid grid-cols-[120px_1fr] gap-y-2.5 gap-x-3 text-[13px]">
                  <dt className="text-slate-500">Doanh nghiệp</dt>
                  <dd className="m-0 font-semibold text-slate-900">{f.companyName ?? '—'}</dd>
                  <dt className="text-slate-500">Tin tuyển dụng</dt>
                  <dd className="m-0 text-slate-800">{f.jobTitle ?? '—'}</dd>
                  {f.candidateName && (
                    <>
                      <dt className="text-slate-500">Ứng viên</dt>
                      <dd className="m-0 font-medium text-slate-900">{f.candidateName}</dd>
                    </>
                  )}
                  <dt className="text-slate-500">Hạn thanh toán</dt>
                  <dd className="m-0 tabular-nums text-slate-800">{date(f.dueDate)}</dd>
                  <dt className="text-slate-500">Thanh toán</dt>
                  <dd className="m-0">
                    {f.paidAt ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium tabular-nums text-slate-900">{date(f.paidAt)}</span>
                        <PaidVia reference={f.paymentReference} />
                        {f.paymentReference && <span className="font-mono text-xs text-slate-600">{f.paymentReference}</span>}
                      </div>
                    ) : (
                      <span className="text-slate-500">{isOwedToClient(f.kind) ? 'Chưa hoàn tiền' : 'Chưa thanh toán'}</span>
                    )}
                  </dd>
                  {f.reconciliationStatus && (() => {
                    const rec = RECONCILIATION_STATUS[f.reconciliationStatus] ?? {
                      label: f.reconciliationStatus,
                      tone: 'neutral' as const,
                    };
                    return (
                      <>
                        <dt className="text-slate-500">Đối soát</dt>
                        <dd className="m-0">
                          <StatusDot tone={rec.tone}>{rec.label}</StatusDot>
                        </dd>
                      </>
                    );
                  })()}
                  <dt className="text-slate-500">Mã khoản phí</dt>
                  <dd className="m-0 font-mono text-xs text-slate-600 break-all">{f.serviceFeeId}</dd>
                </dl>
              </div>

              {canRecord && (
                <div className="pt-1">
                  <Button
                    type="primary"
                    disabled={waitingForReconciliation}
                    onClick={() => { setDetail(null); setDialog({ kind: 'fee', fee: f }); }}
                  >
                    {waitingForReconciliation ? 'Chờ đối soát' : isOwedToClient(f.kind) ? 'Ghi nhận đã hoàn' : 'Ghi nhận đã thu'}
                  </Button>
                </div>
              )}
            </div>
          );
        })()}

        {detail?.kind === 'payout' && (() => {
          const p = detail.item;
          const s = labelOf(PAYOUT_STATUS, p.status);
          return (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200/80 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-500">Số tiền đã chi</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">{money(p.amount)}</div>
                  </div>
                  <StatusDot tone={s.tone}>{s.label}</StatusDot>
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white p-4">
                <h4 className="mb-3 text-xs font-semibold text-slate-500">Thông tin giao dịch</h4>
                <dl className="grid grid-cols-[120px_1fr] gap-y-2.5 gap-x-3 text-[13px]">
                  <dt className="text-slate-500">Affiliate</dt>
                  <dd className="m-0 font-semibold text-slate-900">{p.affiliateName ?? '—'}</dd>
                  <dt className="text-slate-500">Ứng viên</dt>
                  <dd className="m-0 text-slate-800">{p.candidateName ?? '—'}</dd>
                  <dt className="text-slate-500">Vị trí tuyển</dt>
                  <dd className="m-0 text-slate-800">{p.jobTitle ?? '—'}</dd>
                  <dt className="text-slate-500">Phương thức</dt>
                  <dd className="m-0 text-slate-800">{p.method ?? '—'}</dd>
                  <dt className="text-slate-500">Mã giao dịch</dt>
                  <dd className="m-0 font-mono text-xs text-slate-700 break-all">{p.transactionReference ?? '—'}</dd>
                  <dt className="text-slate-500">Lần chi</dt>
                  <dd className="m-0 tabular-nums text-slate-800">Lần {p.attemptNo}</dd>
                  <dt className="text-slate-500">Ngày chi</dt>
                  <dd className="m-0 tabular-nums text-slate-800">{date(p.payoutDate ?? p.createdAt)}</dd>
                  <dt className="text-slate-500">Mã lần chi</dt>
                  <dd className="m-0 font-mono text-xs text-slate-600 break-all">{p.payoutId}</dd>
                </dl>
              </div>
            </div>
          );
        })()}
      </Drawer>

      <Modal
        open={Boolean(dialog)}
        title={
          dialog?.kind === 'payout' ? 'Ghi nhận chi hoa hồng'
            : dialog?.kind === 'adjust' ? 'Điều chỉnh số tiền hoa hồng'
              : dialog?.kind === 'cancel' ? 'Hủy hoa hồng'
                : dialog?.kind === 'fee' && isOwedToClient(dialog.fee.kind) ? 'Ghi nhận đã hoàn tiền cho doanh nghiệp' : 'Ghi nhận doanh nghiệp đã thanh toán phí'
        }
        okText="Xác nhận"
        cancelText="Đóng"
        okButtonProps={{ danger: dialog?.kind === 'cancel' }}
        confirmLoading={action.isPending}
        onOk={submitDialog}
        onCancel={() => { setDialog(null); form.resetFields(); }}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false}>
          {dialog?.kind === 'payout' && (
            <>
              <Alert className="mb-4" type="info" showIcon message={`Số tiền chi: ${money(dialog.commission.amount)} cho ${dialog.commission.affiliateName ?? 'Affiliate'}. Việc chuyển khoản thực hiện ngoài hệ thống.`} />
              {dialog.commission.affiliateBank?.bankAccountNumber ? (
                <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg bg-slate-50 p-3 text-[13.5px]">
                  <dt className="text-slate-500">Ngân hàng</dt>
                  <dd className="m-0 font-medium">{dialog.commission.affiliateBank.bankName}{dialog.commission.affiliateBank.bankBranch ? ` — ${dialog.commission.affiliateBank.bankBranch}` : ''}</dd>
                  <dt className="text-slate-500">Số tài khoản</dt>
                  <dd className="m-0 font-semibold tabular-nums">{dialog.commission.affiliateBank.bankAccountNumber}</dd>
                  <dt className="text-slate-500">Chủ tài khoản</dt>
                  <dd className="m-0 font-medium">{dialog.commission.affiliateBank.bankAccountHolder}</dd>
                </dl>
              ) : (
                <Alert className="mb-4" type="warning" showIcon message="Affiliate chưa khai báo tài khoản nhận tiền. Liên hệ Affiliate trước khi chuyển khoản." />
              )}
              <Form.Item name="result" label="Trạng thái chuyển khoản" rules={[{ required: true }]}>
                <Radio.Group>
                  <Radio value="success">Đã chuyển thành công</Radio>
                  <Radio value="failed">Chuyển thất bại (giữ lại để chi sau)</Radio>
                </Radio.Group>
              </Form.Item>
              <Form.Item name="payoutDate" label="Ngày chi" rules={[{ required: true, message: 'Chọn ngày chi.' }]}>
                <DatePicker className="w-full" format="DD/MM/YYYY" disabledDate={(d) => d.isAfter(dayjs(), 'day')} />
              </Form.Item>
              <Form.Item name="method" label="Phương thức">
                <Input placeholder="Chuyển khoản ngân hàng" maxLength={50} />
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.result !== b.result}>
                {({ getFieldValue }) => (
                  <Form.Item
                    name="transactionReference"
                    label="Mã giao dịch"
                    rules={[{ required: getFieldValue('result') === 'success', whitespace: true, message: 'Lần chi thành công cần mã giao dịch.' }]}
                  >
                    <Input placeholder="VD: FT26283XXXX" maxLength={200} />
                  </Form.Item>
                )}
              </Form.Item>
            </>
          )}
          {dialog?.kind === 'adjust' && (
            <>
              <Form.Item name="newAmount" label="Số tiền mới (VND)" rules={[{ required: true, message: 'Nhập số tiền.' }]}>
                <InputNumber<number>
                  className="w-full"
                  min={0}
                  step={100000}
                  formatter={(v) =>
                    v === undefined || v === null || `${v}` === ''
                      ? ''
                      : `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
                  }
                  parser={(v) => {
                    const digits = (v ?? '').replace(/[^\d]/g, '');
                    return digits ? Number(digits) : 0;
                  }}
                />
              </Form.Item>
              <Form.Item name="reason" label="Lý do" rules={[{ required: true, whitespace: true, message: 'Nhập lý do.' }, { max: 1000 }]}>
                <Input.TextArea rows={3} placeholder="Số cũ và số mới được lưu kèm lý do và người điều chỉnh." />
              </Form.Item>
            </>
          )}
          {dialog?.kind === 'cancel' && (
            <Form.Item name="reason" label="Lý do hủy" rules={[{ required: true, whitespace: true, message: 'Nhập lý do.' }, { max: 1000 }]}>
              <Input.TextArea rows={3} />
            </Form.Item>
          )}
          {dialog?.kind === 'fee' && (
            <>
              <Alert className="mb-4" type="info" showIcon message={`${dialog.fee.companyName ?? 'Doanh nghiệp'} — ${money(dialog.fee.amount, dialog.fee.currencyCode)}. Đối chiếu sao kê trước khi ghi nhận.`} />
              <Form.Item name="paidAt" label={isOwedToClient(dialog.fee.kind) ? 'Ngày chuyển tiền cho doanh nghiệp' : 'Ngày doanh nghiệp thanh toán'} rules={[{ required: true, message: 'Chọn ngày.' }]}>
                <DatePicker className="w-full" format="DD/MM/YYYY" disabledDate={(d) => d.isAfter(dayjs(), 'day')} />
              </Form.Item>
              <Form.Item name="paymentReference" label="Mã tham chiếu chuyển khoản" rules={[{ required: true, whitespace: true, message: 'Nhập mã tham chiếu.' }, { max: 200 }]}>
                <Input placeholder="VD: VCB-20261015-001" />
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>
    </div>
  );
};

export default AdminFinancePage;
