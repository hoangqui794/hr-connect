import writeXlsxFile, { type CellObject, type Row } from 'write-excel-file/browser';
import dayjs from 'dayjs';
import type { JobLedgerDetail, JobLedgerItem, JobLedgerSummary } from '@/types/api/finance';

const SERVICE_LABEL: Record<string, string> = {
  HEADHUNT_COD: 'Tuyển qua Affiliate',
  CV_SOURCING: 'CV Sourcing',
  CV_APPLICATION: 'Đăng tin',
};

const DIRECTION_LABEL: Record<string, string> = {
  IN: 'Thu vào',
  OUT_AFFILIATE: 'Chi Affiliate',
  OUT_REFUND: 'Hoàn Client',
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

const headerCell = (value: string, align: 'left' | 'right' | 'center' = 'left'): CellObject => ({
  value,
  fontWeight: 'bold',
  backgroundColor: '#EEF2F7',
  textColor: '#0F172A',
  align,
});

const textCell = (value: string | number | null | undefined, align: 'left' | 'right' | 'center' = 'left'): CellObject => ({
  type: String,
  value: value == null || value === '' ? '—' : String(value),
  align,
});

const numCell = (value: number, bold = false, textColor?: string): CellObject => ({
  type: Number,
  value,
  format: '#,##0',
  align: 'right',
  fontWeight: bold ? 'bold' : undefined,
  textColor,
});

const slugify = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'job';

export async function exportJobLedgersToExcel(
  items: JobLedgerItem[],
  summaries: JobLedgerSummary[],
  filterLabel: string
): Promise<void> {
  const stamp = dayjs().format('YYYYMMDD-HHmm');

  const summaryRows: Row[] = [
    [{ value: 'BÁO CÁO DÒNG TIỀN NỀN TẢNG THEO TỪNG JOB (MF-05)', fontWeight: 'bold', fontSize: 13 }],
    [{ value: `Ngày xuất: ${dayjs().format('DD/MM/YYYY HH:mm')} · Bộ lọc: ${filterLabel}`, textColor: '#475569' }],
    [],
    [
      headerCell('Tiền tệ'),
      headerCell('Số tin', 'right'),
      headerCell('Tổng thu (+)', 'right'),
      headerCell('Chi Affiliate (-)', 'right'),
      headerCell('Hoàn Client (-)', 'right'),
      headerCell('Nền tảng còn lại (Net)', 'right'),
      headerCell('Chờ thu', 'right'),
      headerCell('Chờ chi Affiliate', 'right'),
      headerCell('Chờ hoàn Client', 'right'),
    ],
    ...summaries.map((s): Row => [
      textCell(s.currencyCode),
      { type: Number, value: s.jobCount, format: '#,##0', align: 'right' },
      numCell(s.totalCollected, false, '#047857'),
      numCell(-s.totalAffiliatePaid),
      numCell(-s.totalClientRefunded, false, '#B45309'),
      numCell(s.netPlatformBalance, true, s.netPlatformBalance >= 0 ? '#047857' : '#BE123C'),
      numCell(s.pendingCollect),
      numCell(s.pendingAffiliatePayout),
      numCell(s.pendingClientRefund),
    ]),
  ];

  const jobRows: Row[] = [
    [
      headerCell('STT', 'center'),
      headerCell('Tin tuyển dụng'),
      headerCell('Doanh nghiệp'),
      headerCell('Dịch vụ'),
      headerCell('Tiền tệ', 'center'),
      headerCell('Tổng thu (+)', 'right'),
      headerCell('Chi Affiliate (-)', 'right'),
      headerCell('Hoàn Client (-)', 'right'),
      headerCell('Nền tảng còn lại (Net)', 'right'),
      headerCell('Chờ thu', 'right'),
      headerCell('Chờ chi', 'right'),
      headerCell('Chờ hoàn', 'right'),
      headerCell('Số GD đã chốt', 'right'),
      headerCell('Hoạt động gần nhất', 'center'),
    ],
    ...items.map((item, idx): Row => [
      { type: Number, value: idx + 1, align: 'center' },
      textCell(item.jobTitle),
      textCell(item.companyName),
      textCell(SERVICE_LABEL[item.serviceTypeCode] ?? item.serviceTypeCode),
      textCell(item.currencyCode, 'center'),
      numCell(item.collectedAmount, false, '#047857'),
      numCell(-item.affiliatePaidAmount),
      numCell(-item.clientRefundedAmount, false, item.clientRefundedAmount > 0 ? '#B45309' : undefined),
      numCell(item.netPlatformBalance, true, item.netPlatformBalance >= 0 ? '#047857' : '#BE123C'),
      numCell(item.pendingCollectAmount),
      numCell(item.pendingAffiliatePayoutAmount),
      numCell(item.pendingClientRefundAmount),
      { type: Number, value: item.transactionCount, format: '#,##0', align: 'right' },
      textCell(item.lastActivityAt ? dayjs(item.lastActivityAt).format('DD/MM/YYYY') : '—', 'center'),
    ]),
  ];

  await writeXlsxFile([
    {
      sheet: 'Tong hop',
      data: summaryRows,
      columns: [
        { width: 12 },
        { width: 10 },
        { width: 18 },
        { width: 18 },
        { width: 18 },
        { width: 22 },
        { width: 16 },
        { width: 18 },
        { width: 18 },
      ],
    },
    {
      sheet: 'Dong tien theo Job',
      data: jobRows,
      columns: [
        { width: 6 },
        { width: 34 },
        { width: 28 },
        { width: 16 },
        { width: 10 },
        { width: 18 },
        { width: 18 },
        { width: 18 },
        { width: 22 },
        { width: 16 },
        { width: 16 },
        { width: 16 },
        { width: 14 },
        { width: 18 },
      ],
    },
  ]).toFile(`bao-cao-dong-tien-theo-job-${stamp}.xlsx`);
}

export async function exportJobLedgerDetailToExcel(detail: JobLedgerDetail): Promise<void> {
  const stamp = dayjs().format('YYYYMMDD-HHmm');
  const { job, transactions, pendingItems } = detail;

  const txRows: Row[] = [
    [{ value: `CHI TIẾT DÒNG TIỀN JOB: ${job.jobTitle}`, fontWeight: 'bold', fontSize: 13 }],
    [{ value: `Doanh nghiệp: ${job.companyName} · Dịch vụ: ${SERVICE_LABEL[job.serviceTypeCode] ?? job.serviceTypeCode}`, textColor: '#475569' }],
    [
      { value: 'Tổng thu (+):', fontWeight: 'bold' },
      numCell(job.collectedAmount, true, '#047857'),
      { value: 'Chi Affiliate (-):', fontWeight: 'bold' },
      numCell(-job.affiliatePaidAmount, true),
      { value: 'Hoàn Client (-):', fontWeight: 'bold' },
      numCell(-job.clientRefundedAmount, true, '#B45309'),
      { value: 'Nền tảng còn lại:', fontWeight: 'bold' },
      numCell(job.netPlatformBalance, true, job.netPlatformBalance >= 0 ? '#047857' : '#BE123C'),
    ],
    [],
    [
      headerCell('STT', 'center'),
      headerCell('Ngày giao dịch', 'center'),
      headerCell('Chiều'),
      headerCell('Khoản mục'),
      headerCell('Đối tác'),
      headerCell('Vai trò'),
      headerCell('Kênh'),
      headerCell('Mã giao dịch'),
      headerCell('Số tiền (+/-)', 'right'),
      headerCell('Số dư lũy kế', 'right'),
      headerCell('Tiền tệ', 'center'),
    ],
    ...transactions.map((tx, idx): Row => [
      { type: Number, value: idx + 1, align: 'center' },
      textCell(dayjs(tx.occurredAt).format('DD/MM/YYYY HH:mm'), 'center'),
      textCell(DIRECTION_LABEL[tx.direction] ?? tx.direction),
      textCell(tx.label),
      textCell(tx.counterpartyName),
      textCell(tx.counterpartyRole),
      textCell(tx.channel),
      textCell(tx.reference),
      numCell(tx.signedAmount, true, tx.signedAmount >= 0 ? '#047857' : '#BE123C'),
      numCell(tx.runningBalance, true),
      textCell(tx.currencyCode, 'center'),
    ]),
  ];

  const sheets = [
    {
      sheet: 'Thu chi chi tiet',
      data: txRows,
      columns: [
        { width: 6 },
        { width: 18 },
        { width: 14 },
        { width: 32 },
        { width: 26 },
        { width: 12 },
        { width: 15 },
        { width: 22 },
        { width: 18 },
        { width: 18 },
        { width: 10 },
      ],
    },
  ];

  if (pendingItems.length > 0) {
    const pendingRows: Row[] = [
      [
        headerCell('STT', 'center'),
        headerCell('Chiều'),
        headerCell('Khoản mục'),
        headerCell('Đối tác'),
        headerCell('Số tiền', 'right'),
        headerCell('Tiền tệ', 'center'),
        headerCell('Trạng thái'),
        headerCell('Hạn', 'center'),
      ],
      ...pendingItems.map((p, idx): Row => [
        { type: Number, value: idx + 1, align: 'center' },
        textCell(DIRECTION_LABEL[p.direction] ?? p.direction),
        textCell(p.label),
        textCell(p.counterpartyName),
        numCell(p.amount),
        textCell(p.currencyCode, 'center'),
        textCell(PENDING_STATUS_LABEL[p.status] ?? p.status),
        textCell(p.dueDate ? dayjs(p.dueDate).format('DD/MM/YYYY') : '—', 'center'),
      ]),
    ];

    sheets.push({
      sheet: 'Cho xu ly',
      data: pendingRows,
      columns: [
        { width: 6 },
        { width: 14 },
        { width: 32 },
        { width: 26 },
        { width: 18 },
        { width: 10 },
        { width: 24 },
        { width: 14 },
      ],
    });
  }

  await writeXlsxFile(sheets).toFile(`dong-tien-${slugify(job.jobTitle)}-${stamp}.xlsx`);
}
