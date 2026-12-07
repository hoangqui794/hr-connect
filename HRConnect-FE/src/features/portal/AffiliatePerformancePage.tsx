/**
 * @file AffiliatePerformancePage.tsx
 * @description Affiliate "Hiệu suất" (mockup 03/11): quality rating and referral funnel for a chosen
 * period, plus a table of earlier periods.
 */
import React, { useMemo, useState } from 'react';
import { Alert, Button, Input, Segmented, Select, Skeleton } from 'antd';
import { BarChartOutlined, SearchOutlined, TrophyFilled } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import { affiliateApi } from '@/services/api/mf02/affiliateApi';
import { getApiErrorMessage } from '@/services/apiClient';
import { matchesSearch } from '@/utils/searchMatch';
import { AffiliateLeaderboardSection } from '@/features/finance-mf05/AffiliateLeaderboardSection';
import { AffiliateTierLadderSection, TierIcon, getTierTheme } from '@/features/finance-mf05/AffiliateTierInfo';

const fmtDate = (value?: string | null) => (value ? dayjs(value).format('DD/MM/YYYY') : '—');
const periodLabel = (start?: string | null, end?: string | null) => {
  if (!start || !end) return 'Tháng hiện tại';
  const s = dayjs(start);
  const e = dayjs(end);
  if (!s.isValid() || !e.isValid()) return `${fmtDate(start)} – ${fmtDate(end)}`;
  if (s.year() <= 1901 || e.year() <= 1901) return 'Toàn thời gian';
  if (s.year() === e.year() && s.month() === e.month() && s.date() === 1 && e.date() === e.daysInMonth()) {
    return `Tháng ${s.format('MM/YYYY')}`;
  }
  if (
    s.year() === e.year() &&
    s.date() === 1 &&
    s.month() % 3 === 0 &&
    e.month() === s.month() + 2 &&
    e.date() === e.daysInMonth()
  ) {
    return `Quý ${Math.floor(s.month() / 3) + 1}/${s.year()}`;
  }
  if (s.year() === e.year() && s.month() === 0 && s.date() === 1 && e.month() === 11 && e.date() === 31) {
    return `Năm ${s.year()}`;
  }
  return `${fmtDate(start)} – ${fmtDate(end)}`;
};
const qualityLabel = (value?: string | null) => {
  const labels: Record<string, string> = {
    EXCELLENT: 'Xuất sắc',
    GOOD: 'Tốt',
    AVERAGE: 'Đạt yêu cầu',
    LOW: 'Cần cải thiện',
    NEW: 'Mới tham gia',
    FAIR: 'Cần cải thiện',
    POOR: 'Chưa đạt',
  };
  return value ? labels[value.toUpperCase()] ?? value : 'Chưa đủ dữ liệu đánh giá';
};

const formatQualityRating = (rating?: number | null): { score: string; scale: string } => {
  if (rating == null) return { score: '—', scale: '/ 5.0' };
  if (rating <= 5) return { score: rating.toFixed(1), scale: '/ 5.0' };
  return { score: String(Math.round(rating)), scale: '/ 100' };
};

const CURRENT = 'current';
type PerformanceTab = 'overview' | 'leaderboard';

export const AffiliatePerformancePage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<PerformanceTab>('overview');
  const performance = useQuery({ queryKey: ['affiliate-performance'], queryFn: () => affiliateApi.performance() });
  const [periodId, setPeriodId] = useState(CURRENT);
  const [historySearch, setHistorySearch] = useState('');
  const data = performance.data;
  const history = useMemo(() => data?.history ?? [], [data?.history]);
  const filteredHistory = useMemo(() => {
    if (!historySearch.trim()) return history;
    return history.filter((h) =>
      matchesSearch(
        historySearch,
        periodLabel(h.periodStart, h.periodEnd),
        qualityLabel(h.ratingLabel),
        h.ratingLabel,
        Math.round(h.qualityRating)
      )
    );
  }, [history, historySearch]);
  const period = history.find((h) => h.affiliatePerformanceId === periodId) ?? data;
  const top = Math.max(1, period?.totalSubmissions ?? 0);
  const funnel = [
    { label: 'Đã giới thiệu', n: period?.totalSubmissions ?? 0 },
    { label: 'Được chọn', n: period?.totalShortlisted ?? 0 },
    { label: 'Phỏng vấn', n: period?.totalInterviews ?? 0 },
    { label: 'Đi làm', n: period?.totalPlacements ?? 0 },
  ];

  return (
    <div className="flex flex-col gap-5">
      <h1 className="sr-only">Hiệu suất</h1>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          aria-label="Chế độ xem hiệu suất"
          value={activeTab}
          onChange={(val) => setActiveTab(val as PerformanceTab)}
          options={[
            { label: 'Hiệu suất của tôi', value: 'overview', icon: <BarChartOutlined /> },
            { label: 'Bảng xếp hạng', value: 'leaderboard', icon: <TrophyFilled className="text-amber-500" /> },
          ]}
        />
      </div>

      {activeTab === 'leaderboard' ? (
        <AffiliateLeaderboardSection />
      ) : (
        <>
          {performance.isError && (
            <Alert type="error" showIcon message="Không tải được hiệu suất" description={getApiErrorMessage(performance.error)} action={<Button onClick={() => performance.refetch()}>Thử lại</Button>} />
          )}

      {data && history.length > 0 && (
        <Select
          aria-label="Kỳ"
          className="w-[320px] max-w-full"
          value={periodId}
          onChange={setPeriodId}
          options={[
            { value: CURRENT, label: `Hiện tại: ${periodLabel(data.periodStart, data.periodEnd)}` },
            ...history.map((h) => ({ value: h.affiliatePerformanceId, label: periodLabel(h.periodStart, h.periodEnd) })),
          ]}
        />
      )}

      <div className="flex flex-wrap items-stretch gap-5">
        {(() => {
          const derivedTier =
            periodId === CURRENT && data?.tierCode
              ? data.tierCode
              : period?.ratingLabel?.toUpperCase() === 'EXCELLENT'
                ? 'GOLD'
                : period?.ratingLabel?.toUpperCase() === 'GOOD'
                  ? 'SILVER'
                  : 'BRONZE';
          const tierTheme = getTierTheme(derivedTier, data?.tierPolicy);
          const formatted = formatQualityRating(period?.qualityRating);
          const ratingPercent =
            period?.qualityRating == null
              ? 0
              : period.qualityRating <= 5
                ? Math.min(100, Math.max(0, (period.qualityRating / 5) * 100))
                : Math.min(100, Math.max(0, period.qualityRating));
          return (
            <section
              aria-labelledby="aff-rating"
              className={`min-w-0 flex-[1_1_300px] rounded-xl border border-solid p-5 ${tierTheme.cardClass}`}
            >
              <div className={tierTheme.glowClass} aria-hidden />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <h2 id="aff-rating" className={`m-0 text-[15px] font-bold ${tierTheme.titleClass}`}>
                  Đánh giá chất lượng
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${tierTheme.badgeClass}`}
                >
                  <TierIcon tierCode={derivedTier} />
                  <span>
                    {tierTheme.label} · {tierTheme.bonusText}
                  </span>
                </span>
              </div>
              {performance.isLoading ? (
                <Skeleton active paragraph={{ rows: 2 }} />
              ) : (
                <div className="relative z-10">
                  <div className="mt-3 flex flex-wrap items-baseline gap-2.5">
                    <span className={`text-4xl font-extrabold tabular-nums ${tierTheme.scoreTextClass}`}>
                      {formatted.score}
                    </span>
                    <span className={tierTheme.scaleTextClass}>{formatted.scale}</span>
                    <span className={`rounded-md px-2.5 py-0.5 text-xs font-semibold ${tierTheme.statusPillClass}`}>
                      {qualityLabel(period?.ratingLabel)}
                    </span>
                  </div>
                  <div className={`mt-3 h-2 w-full overflow-hidden rounded-full ${tierTheme.progressTrackClass}`}>
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${tierTheme.progressFillClass}`}
                      style={{ width: `${Math.round(ratingPercent)}%` }}
                    />
                  </div>
                  <p className={`m-0 mt-3 text-[13px] leading-relaxed ${tierTheme.subtitleClass}`}>
                    Điểm được tổng hợp từ kết quả xử lý thực tế của các hồ sơ bạn giới thiệu.
                  </p>
                </div>
              )}
            </section>
          );
        })()}

        <section aria-labelledby="aff-funnel" className="min-w-0 flex-[2_1_480px] rounded-xl border border-solid border-slate-200/80 bg-white p-5 shadow-sm">
          <h2 id="aff-funnel" className="m-0 mb-3.5 text-[15px] font-bold text-gray-900">Từ giới thiệu đến đi làm</h2>
          {performance.isLoading ? <Skeleton active paragraph={{ rows: 3 }} /> : (
            <>
              <div className="flex flex-col gap-2.5">
                {funnel.map((f) => (
                  <div key={f.label} className="flex items-center gap-3">
                    <span className="w-[100px] shrink-0 text-[13px] text-gray-700">{f.label}</span>
                    <span className="h-6 min-w-0 flex-1 overflow-hidden rounded bg-slate-100"><span className="block h-full bg-[#0369A1]" style={{ width: `${Math.round((f.n / top) * 100)}%` }} /></span>
                    <b className="w-9 text-right tabular-nums">{f.n}</b>
                  </div>
                ))}
              </div>
              <p className="m-0 mt-3.5 text-[13px] text-gray-600">Tỉ lệ giới thiệu → đi làm: <b className="text-[#0369A1]">{Math.round((period?.submissionToHireRate ?? 0) * 100)}%</b></p>
            </>
          )}
        </section>
      </div>

      <section aria-labelledby="aff-tier-ladder" className="rounded-xl border border-solid border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <h2 id="aff-tier-ladder" className="m-0 text-[15px] font-bold text-gray-900">
            Hạng cộng tác viên &amp; Thưởng hồ sơ chất lượng
          </h2>
          {data?.nextTierRequirementHint && (
            <span className="text-xs font-medium text-sky-700">{data.nextTierRequirementHint}</span>
          )}
        </div>
        <AffiliateTierLadderSection performance={data} />
      </section>

      <section aria-labelledby="aff-history" className="rounded-xl border border-solid border-slate-200/80 bg-white shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-0 border-b border-solid border-slate-100 px-4 py-3.5">
          <h2 id="aff-history" className="m-0 text-[15px] font-bold text-gray-900">Lịch sử theo tháng / kỳ</h2>
          <Input
            allowClear
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Tìm theo tháng, quý, mức đánh giá..."
            aria-label="Tìm kiếm các kỳ trước"
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            className="w-full sm:w-[270px]"
          />
        </div>
        {performance.isLoading ? (
          <div className="p-4"><Skeleton active paragraph={{ rows: 2 }} /></div>
        ) : history.length === 0 ? (
          <p className="m-0 px-4 py-8 text-center text-sm text-gray-600">Chưa có dữ liệu của kỳ trước.</p>
        ) : filteredHistory.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-gray-600">
            <div>Không tìm thấy kỳ phù hợp.</div>
            <Button className="mt-3" onClick={() => setHistorySearch('')}>Xóa từ khóa tìm kiếm</Button>
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="px-4 py-2.5 font-medium">Thời gian</th>
                  <th className="px-4 py-2.5 text-right font-medium">Giới thiệu</th>
                  <th className="px-4 py-2.5 text-right font-medium">Được chọn</th>
                  <th className="px-4 py-2.5 text-right font-medium">Phỏng vấn</th>
                  <th className="px-4 py-2.5 text-right font-medium">Đi làm</th>
                  <th className="px-4 py-2.5 font-medium">Đánh giá</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistory.map((h) => (
                  <tr key={h.affiliatePerformanceId} className="border-0 border-t border-solid border-slate-100">
                    <td
                      className="px-4 py-3 font-semibold text-gray-900"
                      title={`${fmtDate(h.periodStart)} – ${fmtDate(h.periodEnd)}`}
                    >
                      {periodLabel(h.periodStart, h.periodEnd)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{h.totalSubmissions}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{h.totalShortlisted}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{h.totalInterviews}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{h.totalPlacements}</td>
                    <td className="px-4 py-3 text-[13px]">{formatQualityRating(h.qualityRating).score} · {qualityLabel(h.ratingLabel)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
        </>
      )}
    </div>
  );
};

export default AffiliatePerformancePage;
