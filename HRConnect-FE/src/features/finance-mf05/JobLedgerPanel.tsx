import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Empty, Pagination, Skeleton, Tag, Tooltip } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, DownloadOutlined, EyeOutlined, WalletOutlined } from '@ant-design/icons';
import { a11yItemRender } from '@/components/common/paginationA11y';
import { financeApi } from '@/services/api/financeApi';
import { getApiErrorMessage } from '@/services/apiClient';
import type { JobLedgerItem, JobLedgerSummary } from '@/types/api/finance';
import { date, money } from './financeLabels';
import { exportJobLedgerDetailToExcel, exportJobLedgersToExcel } from './jobLedgerExcelExport';

const PAGE_SIZE = 20;

const SERVICE_FILTER_OPTIONS: { value: string; label: string }[] = [
  { value: 'all', label: 'Tất cả dịch vụ' },
  { value: 'HEADHUNT_COD', label: 'Tuyển qua Affiliate' },
  { value: 'CV_SOURCING', label: 'CV Sourcing' },
  { value: 'CV_APPLICATION', label: 'Đăng tin' },
];

const SERVICE_TAG: Record<string, { short: string; label: string; color: string }> = {
  HEADHUNT_COD: { short: 'HH', label: 'Tuyển qua Affiliate', color: 'gold' },
  CV_SOURCING: { short: 'SS', label: 'CV Sourcing', color: 'purple' },
  CV_APPLICATION: { short: 'AP', label: 'Đăng tin', color: 'blue' },
};

const PENDING_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Chờ thanh toán',
  DUE: 'Sắp đến hạn',
  OVERDUE: 'Quá hạn',
  IN_WARRANTY: 'Đang bảo hành',
  EARNED: 'Đủ điều kiện, chờ duyệt',
  PAYABLE: 'Đã duyệt, chờ chi',
  ON_HOLD: 'Tạm giữ',
};

const signedMoney = (amount: number, currency: string) =>
  `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${money(Math.abs(amount), currency)}`;

const SummaryStrip: React.FC<{ summaries: JobLedgerSummary[] }> = ({ summaries }) => {
  if (summaries.length === 0) return null;
  return (
    <div className="space-y-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
      {summaries.map((s) => (
        <div key={s.currencyCode} className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2">
            <div className="text-[11.5px] font-medium text-slate-500">Tổng thu từ Client ({s.currencyCode})</div>
            <div className="mt-1 font-mono text-base font-bold text-emerald-700 tabular-nums">
              +{money(s.totalCollected, s.currencyCode)}
            </div>
            {s.pendingCollect > 0 && (
              <div className="mt-0.5 text-[11px] text-slate-500">
                Chờ thu: {money(s.pendingCollect, s.currencyCode)}
              </div>
            )}
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2">
            <div className="text-[11.5px] font-medium text-slate-500">Đã chi hoa hồng Affiliate</div>
            <div className="mt-1 font-mono text-base font-bold text-slate-800 tabular-nums">
              −{money(s.totalAffiliatePaid, s.currencyCode)}
            </div>
            {s.pendingAffiliatePayout > 0 && (
              <div className="mt-0.5 text-[11px] text-slate-500">
                Chờ chi / bảo hành: {money(s.pendingAffiliatePayout, s.currencyCode)}
              </div>
            )}
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2">
            <div className="text-[11.5px] font-medium text-slate-500">Đã hoàn tiền Client</div>
            <div className="mt-1 font-mono text-base font-bold text-amber-700 tabular-nums">
              −{money(s.totalClientRefunded, s.currencyCode)}
            </div>
            {s.pendingClientRefund > 0 && (
              <div className="mt-0.5 text-[11px] text-slate-500">
                Chờ hoàn: {money(s.pendingClientRefund, s.currencyCode)}
              </div>
            )}
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2">
            <div className="flex items-center justify-between text-[11.5px] font-semibold text-emerald-900">
              <span>Nền tảng còn lại (Net)</span>
              <WalletOutlined />
            </div>
            <div
              className={`mt-1 font-mono text-lg font-extrabold tabular-nums ${
                s.netPlatformBalance >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {signedMoney(s.netPlatformBalance, s.currencyCode)}
            </div>
            <div className="mt-0.5 text-[11px] text-emerald-800/80">
              Trên {s.jobCount} tin có giao dịch
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

export const JobLedgerPanel: React.FC<{ searchText: string }> = ({ searchText }) => {
  const { message } = App.useApp();
  const [serviceTypeCode, setServiceTypeCode] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [selectedJob, setSelectedJob] = useState<JobLedgerItem | null>(null);
  const [exportingList, setExportingList] = useState(false);
  const [exportingDetail, setExportingDetail] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [searchText, serviceTypeCode]);

  const listQuery = useQuery({
    queryKey: ['mf05-job-ledgers', serviceTypeCode, searchText.trim(), page],
    queryFn: () =>
      financeApi.jobLedgers({
        serviceTypeCode: serviceTypeCode === 'all' ? undefined : serviceTypeCode,
        search: searchText.trim() || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
  });

  const detailQuery = useQuery({
    queryKey: ['mf05-job-ledgers', 'detail', selectedJob?.jobId],
    queryFn: () => financeApi.jobLedgerDetail(selectedJob!.jobId),
    enabled: Boolean(selectedJob?.jobId),
  });

  const items = listQuery.data?.items ?? [];
  const totalCount = listQuery.data?.totalCount ?? 0;
  const summaries = listQuery.data?.summaries ?? [];

  const handleExportList = async () => {
    setExportingList(true);
    try {
      const exportPageSize = 100;
      const filterService = serviceTypeCode === 'all' ? undefined : serviceTypeCode;
      const search = searchText.trim() || undefined;
      const first = await financeApi.jobLedgers({
        serviceTypeCode: filterService,
        search,
        page: 1,
        pageSize: exportPageSize,
      });
      const allItems = [...first.items];
      const totalPages = Math.ceil(first.totalCount / exportPageSize);
      for (let p = 2; p <= totalPages; p += 1) {
        const next = await financeApi.jobLedgers({
          serviceTypeCode: filterService,
          search,
          page: p,
          pageSize: exportPageSize,
        });
        allItems.push(...next.items);
      }
      const filterLabel =
        SERVICE_FILTER_OPTIONS.find((o) => o.value === serviceTypeCode)?.label ?? 'Tất cả dịch vụ';
      await exportJobLedgersToExcel(allItems, first.summaries, search ? `${filterLabel} · "${search}"` : filterLabel);
      message.success(`Đã xuất báo cáo Excel (${allItems.length} tin)`);
    } catch (error) {
      message.error(getApiErrorMessage(error));
    } finally {
      setExportingList(false);
    }
  };

  const handleExportDetail = async () => {
    if (!detailQuery.data) return;
    setExportingDetail(true);
    try {
      await exportJobLedgerDetailToExcel(detailQuery.data);
      message.success('Đã xuất chi tiết dòng tiền ra Excel');
    } catch (error) {
      message.error(getApiErrorMessage(error));
    } finally {
      setExportingDetail(false);
    }
  };

  return (
    <div id="finance-panel-jobLedgers" role="tabpanel" aria-labelledby="finance-tab-jobLedgers">
      <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 bg-white px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {SERVICE_FILTER_OPTIONS.map((opt) => {
            const active = serviceTypeCode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setServiceTypeCode(opt.value)}
                className={`cursor-pointer rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-slate-500 xl:inline">
            Thu từ Client − Chi Affiliate − Hoàn Client = Tiền nền tảng còn lại
          </span>
          <Button
            size="small"
            icon={<DownloadOutlined />}
            loading={exportingList}
            disabled={listQuery.isLoading || totalCount === 0}
            onClick={handleExportList}
          >
            Xuất Excel
          </Button>
        </div>
      </div>

      <SummaryStrip summaries={summaries} />

      {listQuery.isError && (
        <div className="p-4">
          <Alert type="error" showIcon message={getApiErrorMessage(listQuery.error)} />
        </div>
      )}

      {listQuery.isLoading ? (
        <div className="p-5">
          <Skeleton active paragraph={{ rows: 5 }} />
        </div>
      ) : items.length === 0 ? (
        <div className="py-12">
          <Empty description="Chưa có tin tuyển dụng nào phát sinh dòng tiền phù hợp" />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3">Tin tuyển dụng & Doanh nghiệp</th>
                  <th className="px-3 py-3">Dịch vụ</th>
                  <th className="px-3 py-3 text-right">Tổng thu (+)</th>
                  <th className="px-3 py-3 text-right">Chi Affiliate (−)</th>
                  <th className="px-3 py-3 text-right">Hoàn Client (−)</th>
                  <th className="px-3 py-3 text-right">Nền tảng còn lại</th>
                  <th className="px-4 py-3 text-right">Chi tiết</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {items.map((row) => {
                  const svc = SERVICE_TAG[row.serviceTypeCode] ?? {
                    short: row.serviceTypeCode,
                    label: row.serviceTypeCode,
                    color: 'default',
                  };
                  const hasPending =
                    row.pendingCollectAmount > 0 ||
                    row.pendingAffiliatePayoutAmount > 0 ||
                    row.pendingClientRefundAmount > 0;
                  return (
                    <tr
                      key={row.jobId}
                      onClick={() => setSelectedJob(row)}
                      className="cursor-pointer transition-colors hover:bg-slate-50/80"
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{row.jobTitle}</div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {row.companyName} · {row.transactionCount} giao dịch đã chốt
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <Tag color={svc.color} className="m-0">
                          {svc.label}
                        </Tag>
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-medium text-emerald-700 tabular-nums whitespace-nowrap">
                        +{money(row.collectedAmount, row.currencyCode)}
                        {row.pendingCollectAmount > 0 && (
                          <div className="text-[11px] font-sans text-slate-400">
                            Chờ thu: {money(row.pendingCollectAmount, row.currencyCode)}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-medium text-slate-700 tabular-nums whitespace-nowrap">
                        −{money(row.affiliatePaidAmount, row.currencyCode)}
                        {row.pendingAffiliatePayoutAmount > 0 && (
                          <div className="text-[11px] font-sans text-slate-400">
                            Chờ chi: {money(row.pendingAffiliatePayoutAmount, row.currencyCode)}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-medium text-amber-700 tabular-nums whitespace-nowrap">
                        {row.clientRefundedAmount > 0 ? `−${money(row.clientRefundedAmount, row.currencyCode)}` : '0 đ'}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <span
                          className={`font-mono text-sm font-bold tabular-nums ${
                            row.netPlatformBalance >= 0 ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {signedMoney(row.netPlatformBalance, row.currencyCode)}
                        </span>
                        {hasPending && (
                          <div className="text-[11px] text-amber-600">Còn khoản chờ xử lý</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <Tooltip title="Xem chuỗi giao dịch Thu → Chi">
                          <Button
                            size="small"
                            type="text"
                            icon={<EyeOutlined />}
                            aria-label={`Xem dòng tiền job ${row.jobTitle}`}
                            onClick={() => setSelectedJob(row)}
                          >
                            Dòng tiền
                          </Button>
                        </Tooltip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalCount > PAGE_SIZE && (
            <div className="flex justify-end border-t border-slate-100 bg-white px-4 py-3">
              <Pagination
                current={page}
                pageSize={PAGE_SIZE}
                total={totalCount}
                showSizeChanger={false}
                itemRender={a11yItemRender}
                onChange={(next) => setPage(next)}
              />
            </div>
          )}
        </>
      )}

      <Drawer
        open={Boolean(selectedJob)}
        onClose={() => setSelectedJob(null)}
        width={680}
        extra={
          <Button
            size="small"
            icon={<DownloadOutlined />}
            loading={exportingDetail}
            disabled={!detailQuery.data}
            onClick={handleExportDetail}
          >
            Xuất Excel
          </Button>
        }
        title={
          selectedJob ? (
            <div>
              <div className="text-base font-bold text-slate-900">{selectedJob.jobTitle}</div>
              <div className="text-xs font-normal text-slate-500">{selectedJob.companyName}</div>
            </div>
          ) : null
        }
      >
        {detailQuery.isLoading ? (
          <Skeleton active paragraph={{ rows: 6 }} />
        ) : detailQuery.isError ? (
          <Alert type="error" showIcon message={getApiErrorMessage(detailQuery.error)} />
        ) : detailQuery.data ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">Tổng thu</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-emerald-700">
                  +{money(detailQuery.data.job.collectedAmount, detailQuery.data.job.currencyCode)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">Chi Affiliate</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-slate-800">
                  −{money(detailQuery.data.job.affiliatePaidAmount, detailQuery.data.job.currencyCode)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">Hoàn Client</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-amber-700">
                  −{money(detailQuery.data.job.clientRefundedAmount, detailQuery.data.job.currencyCode)}
                </div>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
                <div className="text-[11px] font-medium text-emerald-900">Nền tảng còn lại</div>
                <div
                  className={`mt-0.5 font-mono text-sm font-extrabold ${
                    detailQuery.data.job.netPlatformBalance >= 0 ? 'text-emerald-700' : 'text-rose-600'
                  }`}
                >
                  {signedMoney(detailQuery.data.job.netPlatformBalance, detailQuery.data.job.currencyCode)}
                </div>
              </div>
            </div>

            <div>
              <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Chuỗi giao dịch Thu → Chi ({detailQuery.data.transactions.length})
              </h4>
              {detailQuery.data.transactions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                  Chưa có giao dịch thực thu / thực chi nào được ghi nhận.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {detailQuery.data.transactions.map((tx) => {
                    const isIn = tx.direction === 'IN';
                    return (
                      <div key={tx.entryId} className="flex items-start justify-between gap-3 px-3.5 py-3">
                        <div className="flex items-start gap-2.5">
                          <span
                            className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                              isIn ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                            }`}
                          >
                            {isIn ? <ArrowDownOutlined /> : <ArrowUpOutlined />}
                          </span>
                          <div>
                            <div className="text-[13px] font-semibold text-slate-900">{tx.label}</div>
                            <div className="mt-0.5 text-xs text-slate-500">
                              {tx.counterpartyRole}: <span className="font-medium text-slate-700">{tx.counterpartyName}</span>
                              {' · '}
                              {date(tx.occurredAt)}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              {tx.channel && <Tag className="m-0 text-[11px]">{tx.channel}</Tag>}
                              {tx.reference && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                                  {tx.reference}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`font-mono text-[13px] font-bold tabular-nums ${
                              isIn ? 'text-emerald-700' : 'text-rose-600'
                            }`}
                          >
                            {signedMoney(tx.signedAmount, tx.currencyCode)}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                            Còn: {signedMoney(tx.runningBalance, tx.currencyCode)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {detailQuery.data.pendingItems.length > 0 && (
              <div>
                <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Khoản đang chờ thu / chờ chi ({detailQuery.data.pendingItems.length})
                </h4>
                <div className="divide-y divide-slate-100 rounded-xl border border-amber-200/80 bg-amber-50/40">
                  {detailQuery.data.pendingItems.map((p) => (
                    <div key={p.entryId} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                      <div>
                        <div className="font-semibold text-slate-800">{p.label}</div>
                        <div className="text-slate-500">
                          {p.counterpartyName}
                          {p.dueDate ? ` · Hạn ${date(p.dueDate)}` : ''}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono font-semibold text-slate-800">
                          {p.direction === 'IN' ? '+' : '−'}
                          {money(p.amount, p.currencyCode)}
                        </div>
                        <div className="text-[11px] text-amber-700">
                          {PENDING_STATUS_LABEL[p.status] ?? p.status}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
};
