import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { JobLedgerPanel } from './JobLedgerPanel';
import { financeApi } from '@/services/api/financeApi';
import { exportJobLedgerDetailToExcel, exportJobLedgersToExcel } from './jobLedgerExcelExport';

vi.mock('./jobLedgerExcelExport', () => ({
  exportJobLedgersToExcel: vi.fn().mockResolvedValue(undefined),
  exportJobLedgerDetailToExcel: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/services/api/financeApi', async () => {
  const actual = await vi.importActual<typeof import('@/services/api/financeApi')>('@/services/api/financeApi');
  return {
    ...actual,
    financeApi: {
      ...actual.financeApi,
      jobLedgers: vi.fn(),
      jobLedgerDetail: vi.fn(),
    },
  };
});

const renderPanel = (searchText = '') => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <App>
      <QueryClientProvider client={qc}>
        <JobLedgerPanel searchText={searchText} />
      </QueryClientProvider>
    </App>
  );
};

describe('JobLedgerPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders platform net summary and per-job cashflow drawer with running balance', async () => {
    const jobId = '11111111-1111-1111-1111-111111111111';
    vi.mocked(financeApi.jobLedgers).mockResolvedValue({
      items: [
        {
          jobId,
          jobTitle: 'Sales Executive B2B',
          companyName: 'Client2 Co',
          serviceTypeCode: 'CV_SOURCING',
          jobStatus: 'ACTIVE',
          currencyCode: 'VND',
          collectedAmount: 1_200_000,
          affiliatePaidAmount: 720_000,
          clientRefundedAmount: 0,
          netPlatformBalance: 480_000,
          pendingCollectAmount: 0,
          pendingAffiliatePayoutAmount: 0,
          pendingClientRefundAmount: 0,
          transactionCount: 4,
          lastActivityAt: '2026-12-06T10:00:00Z',
        },
      ],
      totalCount: 1,
      page: 1,
      pageSize: 20,
      summaries: [
        {
          currencyCode: 'VND',
          totalCollected: 1_200_000,
          totalAffiliatePaid: 720_000,
          totalClientRefunded: 0,
          netPlatformBalance: 480_000,
          pendingCollect: 0,
          pendingAffiliatePayout: 0,
          pendingClientRefund: 0,
          jobCount: 1,
        },
      ],
    });

    vi.mocked(financeApi.jobLedgerDetail).mockResolvedValue({
      job: {
        jobId,
        jobTitle: 'Sales Executive B2B',
        companyName: 'Client2 Co',
        serviceTypeCode: 'CV_SOURCING',
        jobStatus: 'ACTIVE',
        currencyCode: 'VND',
        collectedAmount: 1_200_000,
        affiliatePaidAmount: 720_000,
        clientRefundedAmount: 0,
        netPlatformBalance: 480_000,
        pendingCollectAmount: 0,
        pendingAffiliatePayoutAmount: 0,
        pendingClientRefundAmount: 0,
        transactionCount: 4,
        lastActivityAt: '2026-12-06T10:00:00Z',
      },
      transactions: [
        {
          entryId: 'tx-1',
          occurredAt: '2026-12-01T08:00:00Z',
          direction: 'IN',
          category: 'DEPOSIT',
          label: 'Cọc CV Sourcing',
          counterpartyName: 'Client2 Co',
          counterpartyRole: 'Client',
          channel: 'VNPay',
          reference: 'VNPAY-DEP',
          amount: 600_000,
          signedAmount: 600_000,
          currencyCode: 'VND',
          runningBalance: 600_000,
          status: 'PAID',
        },
        {
          entryId: 'tx-2',
          occurredAt: '2026-12-03T08:00:00Z',
          direction: 'OUT_AFFILIATE',
          category: 'PAYOUT',
          label: 'Chi hoa hồng · CV 1',
          counterpartyName: 'Affiliate A',
          counterpartyRole: 'Affiliate',
          channel: 'Chuyển khoản',
          reference: 'VCB-A',
          amount: 360_000,
          signedAmount: -360_000,
          currencyCode: 'VND',
          runningBalance: 240_000,
          status: 'COMPLETED',
        },
      ],
      pendingItems: [],
    });

    renderPanel();

    expect(await screen.findByText('Sales Executive B2B')).toBeInTheDocument();
    expect(screen.getAllByText(/\+480\.000 đ/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Xem dòng tiền job Sales Executive B2B' }));

    await waitFor(() => {
      expect(financeApi.jobLedgerDetail).toHaveBeenCalledWith(jobId);
    });
    expect(await screen.findByText('Cọc CV Sourcing')).toBeInTheDocument();
    expect(screen.getByText('VNPAY-DEP')).toBeInTheDocument();
    expect(screen.getByText('Chi hoa hồng · CV 1')).toBeInTheDocument();
    expect(screen.getByText('VCB-A')).toBeInTheDocument();

    const exportButtons = screen.getAllByRole('button', { name: /Xuất Excel/i });
    fireEvent.click(exportButtons[0]);
    await waitFor(() => {
      expect(exportJobLedgersToExcel).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(exportButtons[1]);
    await waitFor(() => {
      expect(exportJobLedgerDetailToExcel).toHaveBeenCalledTimes(1);
    });
  });
});
