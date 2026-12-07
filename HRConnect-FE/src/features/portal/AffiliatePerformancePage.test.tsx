import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { AffiliatePerformancePage } from './AffiliatePerformancePage';
import { affiliateApi } from '@/services/api/mf02/affiliateApi';

vi.mock('@/services/api/mf02/affiliateApi', () => ({
  affiliateApi: {
    performance: vi.fn(),
    leaderboard: vi.fn(),
  },
}));

const mockPerformance = {
  affiliateId: 'aff-01',
  displayName: 'Hoàng Minh',
  affiliateType: 'STANDARD',
  status: 'ACTIVE',
  periodStart: '2026-10-01',
  periodEnd: '2026-10-31',
  totalSubmissions: 15,
  totalShortlisted: 8,
  totalInterviews: 5,
  totalPlacements: 2,
  submissionToHireRate: 0.133,
  qualityRating: 85,
  ratingLabel: 'Tốt',
  calculatedAt: '2026-10-19T08:00:00Z',
  history: [
    {
      affiliatePerformanceId: 'perf-h-1',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
      totalSubmissions: 10,
      totalShortlisted: 4,
      totalInterviews: 3,
      totalPlacements: 1,
      submissionToHireRate: 0.1,
      qualityRating: 80,
      ratingLabel: 'Tốt',
      calculationVersion: '1.0',
      calculatedAt: '2026-10-01T00:00:00Z',
    },
  ],
};

const renderComponent = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <App>
          <AffiliatePerformancePage />
        </App>
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('AffiliatePerformancePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders performance statistics, quality rating, and period history', async () => {
    vi.mocked(affiliateApi.performance).mockResolvedValueOnce(mockPerformance as any);

    renderComponent();

    expect(await screen.findByRole('heading', { name: 'Hiệu suất' })).toBeInTheDocument();
    expect((await screen.findAllByText('Tốt')).length).toBeGreaterThan(0);
    expect(screen.getByText('85')).toBeInTheDocument();
    expect(screen.getByText('13%')).toBeInTheDocument();
    expect(screen.getByText('Đã giới thiệu')).toBeInTheDocument();
    expect(screen.getByText('Đi làm', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Tháng 09/2026')).toBeInTheDocument();
  });

  it('switches to Bảng xếp hạng tab and renders top podium + ranking list', async () => {
    vi.mocked(affiliateApi.performance).mockResolvedValueOnce(mockPerformance as any);
    vi.mocked(affiliateApi.leaderboard).mockResolvedValueOnce({
      period: 'MONTH',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      totalRankedAffiliates: 3,
      currentUserEntry: {
        rank: 2,
        affiliateId: 'aff-01',
        displayName: 'Hoàng Minh',
        tierCode: 'SILVER',
        tierLabel: 'Bạc',
        tierBonusPercent: 2,
        qualityRating: 3.6,
        ratingLabel: 'GOOD',
        totalSubmissions: 14,
        totalPlacements: 5,
        submissionToHireRate: 0.36,
        isCurrentUser: true,
      },
      items: [
        {
          rank: 1,
          affiliateId: 'aff-02',
          displayName: 'Nguyễn Thảo Vy',
          tierCode: 'GOLD',
          tierLabel: 'Vàng',
          tierBonusPercent: 5,
          qualityRating: 4.8,
          ratingLabel: 'EXCELLENT',
          totalSubmissions: 20,
          totalPlacements: 11,
          submissionToHireRate: 0.55,
          isCurrentUser: false,
        },
        {
          rank: 2,
          affiliateId: 'aff-01',
          displayName: 'Hoàng Minh',
          tierCode: 'SILVER',
          tierLabel: 'Bạc',
          tierBonusPercent: 2,
          qualityRating: 3.6,
          ratingLabel: 'GOOD',
          totalSubmissions: 14,
          totalPlacements: 5,
          submissionToHireRate: 0.36,
          isCurrentUser: true,
        },
        {
          rank: 3,
          affiliateId: 'aff-03',
          displayName: 'Trần Gia Bảo',
          tierCode: 'BRONZE',
          tierLabel: 'Đồng',
          tierBonusPercent: 0,
          qualityRating: 2.5,
          ratingLabel: 'AVERAGE',
          totalSubmissions: 8,
          totalPlacements: 2,
          submissionToHireRate: 0.25,
          isCurrentUser: false,
        },
      ],
    });

    renderComponent();

    const tab = await screen.findByText('Bảng xếp hạng');
    fireEvent.click(tab);

    expect(await screen.findByText('Bảng xếp hạng đối tác tuyển dụng')).toBeInTheDocument();
    expect(await screen.findByText(/Vị trí hiện tại của bạn: Hạng #2 \/ 3/)).toBeInTheDocument();
    expect(screen.getAllByText('Nguyễn Thảo Vy').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Hạng Vàng/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Bạn').length).toBeGreaterThan(0);
  });

  it('renders dynamic tierPolicy values from API and empty state when leaderboard has no data', async () => {
    vi.mocked(affiliateApi.performance).mockResolvedValueOnce({
      ...mockPerformance,
      tierCode: 'GOLD',
      tierLabel: 'Vàng',
      tierBonusPercent: 8,
      tierPolicy: {
        silverBonusPercent: 3,
        goldBonusPercent: 8,
        goodMinScore: 3.2,
        excellentMinScore: 4.3,
        cvHighScoreThreshold: 90,
        cvHighBonusPercent: 4,
        maxTotalBonusPercent: 20,
        minSubmissions: 6,
      },
    } as any);
    vi.mocked(affiliateApi.leaderboard).mockResolvedValueOnce({
      period: 'MONTH',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      totalRankedAffiliates: 0,
      currentUserEntry: null,
      items: [],
    });

    renderComponent();

    expect((await screen.findAllByText(/\+8%/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/90\/100 điểm/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Bảng xếp hạng'));
    expect(await screen.findByText('Chưa có dữ liệu xếp hạng cho kỳ này.')).toBeInTheDocument();
  });
});
