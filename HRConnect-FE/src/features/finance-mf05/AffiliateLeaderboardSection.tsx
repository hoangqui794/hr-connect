import React, { useMemo, useState } from 'react';
import { Alert, Button, Input, Segmented, Skeleton } from 'antd';
import { CrownFilled, SearchOutlined, TrophyFilled } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import { affiliateApi } from '@/services/api/mf02/affiliateApi';
import { getApiErrorMessage } from '@/services/apiClient';
import { matchesSearch } from '@/utils/searchMatch';
import type { AffiliateLeaderboardEntry } from '@/types/api/mf02/affiliate';
import { TierIcon, getTierTheme } from './AffiliateTierInfo';

type PeriodOption = 'MONTH' | 'QUARTER' | 'YEAR';

const formatPeriodBadge = (period: string, start?: string, end?: string) => {
  if (!start || !end) return 'Tháng hiện tại';
  const s = dayjs(start);
  const e = dayjs(end);
  if (!s.isValid() || !e.isValid()) return `${start} – ${end}`;
  if (period === 'YEAR') return `Năm ${s.year()}`;
  if (period === 'QUARTER') return `Quý ${Math.floor(s.month() / 3) + 1}/${s.year()}`;
  return `Tháng ${s.format('MM/YYYY')}`;
};

const getInitials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Đ';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const formatScore = (rating?: number | null) => {
  if (rating == null) return '—';
  return rating <= 5 ? rating.toFixed(1) : String(Math.round(rating));
};

const formatRate = (rate?: number | null) => {
  if (rate == null) return '—';
  const pct = rate <= 1 ? rate * 100 : rate;
  return `${Math.round(pct)}%`;
};

const qualityText = (label?: string | null) => {
  const map: Record<string, string> = {
    EXCELLENT: 'Xuất sắc',
    GOOD: 'Tốt',
    AVERAGE: 'Đạt yêu cầu',
    LOW: 'Cần cải thiện',
    NEW: 'Mới tham gia',
  };
  return label ? map[label.toUpperCase()] ?? label : 'Mới tham gia';
};

const PodiumCard: React.FC<{ entry: AffiliateLeaderboardEntry; position: 1 | 2 | 3 }> = ({
  entry,
  position,
}) => {
  const theme = getTierTheme(entry.tierCode);
  const rankBadge =
    position === 1
      ? 'bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-500 text-amber-950 shadow-[0_0_16px_rgba(251,191,36,0.5)]'
      : position === 2
        ? 'bg-gradient-to-r from-slate-100 via-sky-100 to-slate-300 text-slate-900 shadow-sm'
        : 'bg-gradient-to-r from-amber-200 to-orange-300 text-amber-950 shadow-sm';

  return (
    <div
      className={`rounded-2xl border p-4 transition-all ${theme.cardClass} ${
        position === 1
          ? 'ring-2 ring-amber-400/60 md:-mt-3 md:pb-6'
          : 'md:mt-2'
      }`}
    >
      <div className={theme.glowClass} aria-hidden="true" />
      <div className="relative flex flex-col items-center text-center">
        <div className="mb-3 flex w-full items-center justify-between">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-extrabold ${rankBadge}`}
          >
            {position === 1 && <CrownFilled />}
            Top {entry.rank}
          </span>
          {entry.isCurrentUser && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                theme.isDark
                  ? 'border border-white/25 bg-white/15 text-white'
                  : 'border border-sky-300 bg-sky-100 text-sky-900'
              }`}
            >
              Bạn
            </span>
          )}
        </div>

        <div
          className={`mb-2.5 flex items-center justify-center rounded-full font-extrabold ${
            position === 1 ? 'h-14 w-14 text-lg' : 'h-12 w-12 text-base'
          } ${theme.medallionClass}`}
        >
          {getInitials(entry.displayName)}
        </div>

        <div className={`text-[15px] font-bold ${theme.titleClass}`}>
          {entry.displayName}
        </div>

        <div className="mt-1.5 flex items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${theme.badgeClass}`}
          >
            <TierIcon tierCode={entry.tierCode} />
            {theme.label}
            {entry.tierBonusPercent > 0 ? ` +${entry.tierBonusPercent}%` : ''}
          </span>
        </div>

        <div
          className={`mt-4 grid w-full grid-cols-3 gap-2 rounded-xl border p-2.5 ${
            theme.isDark
              ? 'border-white/15 bg-white/5'
              : 'border-slate-200/80 bg-white/80'
          }`}
        >
          <div>
            <div className={`text-[11px] ${theme.subtitleClass}`}>Điểm</div>
            <div className={`text-sm font-extrabold tabular-nums ${theme.scoreTextClass}`}>
              {formatScore(entry.qualityRating)}
            </div>
          </div>
          <div>
            <div className={`text-[11px] ${theme.subtitleClass}`}>Đi làm</div>
            <div className={`text-sm font-extrabold tabular-nums ${theme.titleClass}`}>
              {entry.totalPlacements}
            </div>
          </div>
          <div>
            <div className={`text-[11px] ${theme.subtitleClass}`}>Tỷ lệ</div>
            <div className={`text-sm font-extrabold tabular-nums ${theme.titleClass}`}>
              {formatRate(entry.submissionToHireRate)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const AffiliateLeaderboardSection: React.FC = () => {
  const [period, setPeriod] = useState<PeriodOption>('MONTH');
  const [search, setSearch] = useState('');

  const query = useQuery({
    queryKey: ['affiliate-leaderboard', period],
    queryFn: () => affiliateApi.leaderboard({ period, limit: 30 }),
  });

  const data = query.data;
  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const top3 = useMemo(() => items.slice(0, 3), [items]);
  const podiumOrder = useMemo(() => {
    if (top3.length === 3) {
      return [
        { entry: top3[1], position: 2 as const, orderClass: 'order-2 md:order-1' },
        { entry: top3[0], position: 1 as const, orderClass: 'order-1 md:order-2' },
        { entry: top3[2], position: 3 as const, orderClass: 'order-3 md:order-3' },
      ];
    }
    return top3.map((entry, idx) => ({
      entry,
      position: (idx + 1) as 1 | 2 | 3,
      orderClass: '',
    }));
  }, [top3]);

  const filteredItems = useMemo(() => {
    if (!search.trim()) return items;
    return items.filter((item) => {
      const tierLabel = getTierTheme(item.tierCode).label;
      return matchesSearch(search, item.displayName, tierLabel, item.tierLabel, qualityText(item.ratingLabel));
    });
  }, [items, search]);

  const currentUser = data?.currentUserEntry;
  const currentUserTheme = getTierTheme(currentUser?.tierCode);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-solid border-slate-200/80 bg-white px-4 py-3.5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <TrophyFilled className="text-lg" />
          </div>
          <div>
            <h2 className="m-0 text-base font-bold text-slate-900">
              Bảng xếp hạng đối tác tuyển dụng
            </h2>
            <p className="m-0 text-xs text-slate-500">
              {data
                ? `${formatPeriodBadge(data.period, data.periodStart, data.periodEnd)} · ${data.totalRankedAffiliates} đối tác đang hoạt động`
                : 'Xếp hạng dựa trên hạng thưởng, điểm chất lượng và số ứng viên đi làm'}
            </p>
          </div>
        </div>
        <Segmented
          aria-label="Chọn kỳ xếp hạng"
          value={period}
          onChange={(val) => setPeriod(val as PeriodOption)}
          options={[
            { label: 'Tháng này', value: 'MONTH' },
            { label: 'Quý này', value: 'QUARTER' },
            { label: 'Năm nay', value: 'YEAR' },
          ]}
        />
      </div>

      {query.isError && (
        <Alert
          type="error"
          showIcon
          message="Không tải được bảng xếp hạng"
          description={getApiErrorMessage(query.error)}
          action={<Button onClick={() => query.refetch()}>Thử lại</Button>}
        />
      )}

      {query.isLoading ? (
        <div className="rounded-xl border border-solid border-slate-200/80 bg-white p-5">
          <Skeleton active paragraph={{ rows: 5 }} />
        </div>
      ) : query.isError ? null : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-solid border-slate-200/80 bg-white px-6 py-12 text-center shadow-sm">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <TrophyFilled className="text-xl" />
          </div>
          <div className="text-sm font-semibold text-slate-800">
            Chưa có dữ liệu xếp hạng cho kỳ này.
          </div>
          <p className="m-0 max-w-md text-xs text-slate-500">
            Bảng xếp hạng sẽ hiển thị khi hệ thống tổng hợp xong điểm chất lượng của các đối tác trong kỳ đã chọn.
          </p>
        </div>
      ) : (
        <>
          {currentUser && (
            <div
              className={`rounded-xl border px-4 py-3 ${currentUserTheme.cardClass}`}
            >
              <div className={currentUserTheme.glowClass} aria-hidden="true" />
              <div className="relative flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className={`inline-flex h-9 min-w-[36px] items-center justify-center rounded-lg px-2 text-sm font-extrabold ${currentUserTheme.medallionClass}`}
                  >
                    #{currentUser.rank}
                  </span>
                  <div>
                    <div className={`text-sm font-bold ${currentUserTheme.titleClass}`}>
                      Vị trí hiện tại của bạn: Hạng #{currentUser.rank} / {data?.totalRankedAffiliates ?? items.length}
                    </div>
                    <div className={`text-xs ${currentUserTheme.subtitleClass}`}>
                      {currentUserTheme.label}
                      {currentUser.tierBonusPercent > 0 ? ` (+${currentUser.tierBonusPercent}% thưởng hoa hồng)` : ''} · Điểm {formatScore(currentUser.qualityRating)}{currentUser.qualityRating != null ? ' / 5.0' : ''} · {currentUser.totalPlacements} ứng viên đi làm
                    </div>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold ${currentUserTheme.badgeClass}`}
                >
                  <TierIcon tierCode={currentUser.tierCode} />
                  {currentUserTheme.label}
                </span>
              </div>
            </div>
          )}

          {podiumOrder.length > 0 && (
            <section aria-label="Top 3 đối tác xuất sắc">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:items-end">
                {podiumOrder.map((item) => (
                  <div key={item.entry.affiliateId} className={item.orderClass}>
                    <PodiumCard entry={item.entry} position={item.position} />
                  </div>
                ))}
              </div>
            </section>
          )}

          <section
            aria-labelledby="aff-leaderboard-table"
            className="overflow-hidden rounded-xl border border-solid border-slate-200/80 bg-white shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-0 border-b border-solid border-slate-100 px-4 py-3.5">
              <h3 id="aff-leaderboard-table" className="m-0 text-[15px] font-bold text-slate-900">
                Danh sách xếp hạng chi tiết
              </h3>
              <Input
                allowClear
                prefix={<SearchOutlined className="text-slate-400" />}
                placeholder="Tìm theo tên đối tác hoặc hạng..."
                aria-label="Tìm đối tác trên bảng xếp hạng"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full sm:w-[270px]"
              />
            </div>

            {filteredItems.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-slate-500">
                {items.length === 0
                  ? 'Chưa có dữ liệu xếp hạng trong kỳ này.'
                  : 'Không tìm thấy đối tác phù hợp với từ khóa.'}
              </div>
            ) : (
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse">
                  <thead>
                    <tr className="bg-slate-50/70 text-left text-xs text-slate-500">
                      <th className="px-4 py-2.5 font-medium">Hạng</th>
                      <th className="px-4 py-2.5 font-medium">Đối tác</th>
                      <th className="px-4 py-2.5 font-medium">Hạng thưởng</th>
                      <th className="px-4 py-2.5 text-right font-medium">Điểm chất lượng</th>
                      <th className="px-4 py-2.5 text-right font-medium">Đi làm</th>
                      <th className="px-4 py-2.5 text-right font-medium">Giới thiệu</th>
                      <th className="px-4 py-2.5 text-right font-medium">Tỷ lệ thành công</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.map((entry) => {
                      const theme = getTierTheme(entry.tierCode);
                      return (
                        <tr
                          key={entry.affiliateId}
                          className={`border-0 border-t border-solid border-slate-100 transition-colors ${
                            entry.isCurrentUser ? 'bg-sky-50/70' : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <td className="px-4 py-3 font-extrabold tabular-nums text-slate-800">
                            {entry.rank <= 3 ? (
                              <span
                                className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-extrabold ${
                                  entry.rank === 1
                                    ? 'bg-amber-400 text-amber-950'
                                    : entry.rank === 2
                                      ? 'bg-slate-200 text-slate-800'
                                      : 'bg-orange-200 text-amber-950'
                                }`}
                              >
                                {entry.rank}
                              </span>
                            ) : (
                              `#${entry.rank}`
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${theme.medallionClass}`}
                              >
                                {getInitials(entry.displayName)}
                              </span>
                              <div>
                                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                                  <span>{entry.displayName}</span>
                                  {entry.isCurrentUser && (
                                    <span className="rounded-full bg-sky-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                      Bạn
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {qualityText(entry.ratingLabel)}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${theme.badgeClass}`}
                            >
                              <TierIcon tierCode={entry.tierCode} />
                              {theme.label}
                              {entry.tierBonusPercent > 0 ? ` +${entry.tierBonusPercent}%` : ''}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900">
                            {formatScore(entry.qualityRating)}
                            {entry.qualityRating != null && (
                              <span className="text-xs font-normal text-slate-400"> / 5.0</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-800">
                            {entry.totalPlacements}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-slate-600">
                            {entry.totalSubmissions}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums text-emerald-700">
                            {formatRate(entry.submissionToHireRate)}
                          </td>
                        </tr>
                      );
                    })}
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
