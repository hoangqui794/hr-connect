import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Modal } from 'antd';
import {
  CheckCircleFilled,
  CrownFilled,
  InfoCircleOutlined,
  StarFilled,
  TrophyOutlined,
} from '@ant-design/icons';
import type { AffiliatePerformance, AffiliateTierPolicy } from '@/types/api/mf02/affiliate';

export const DEFAULT_TIER_POLICY: AffiliateTierPolicy = {
  silverBonusPercent: 2,
  goldBonusPercent: 5,
  goodMinScore: 3.0,
  excellentMinScore: 4.0,
  cvHighScoreThreshold: 85,
  cvHighBonusPercent: 2,
  maxTotalBonusPercent: 15,
  minSubmissions: 5,
};

export const resolveTierPolicy = (policy?: AffiliateTierPolicy | null): AffiliateTierPolicy => ({
  silverBonusPercent: policy?.silverBonusPercent ?? DEFAULT_TIER_POLICY.silverBonusPercent,
  goldBonusPercent: policy?.goldBonusPercent ?? DEFAULT_TIER_POLICY.goldBonusPercent,
  goodMinScore: policy?.goodMinScore ?? DEFAULT_TIER_POLICY.goodMinScore,
  excellentMinScore: policy?.excellentMinScore ?? DEFAULT_TIER_POLICY.excellentMinScore,
  cvHighScoreThreshold: policy?.cvHighScoreThreshold ?? DEFAULT_TIER_POLICY.cvHighScoreThreshold,
  cvHighBonusPercent: policy?.cvHighBonusPercent ?? DEFAULT_TIER_POLICY.cvHighBonusPercent,
  maxTotalBonusPercent: policy?.maxTotalBonusPercent ?? DEFAULT_TIER_POLICY.maxTotalBonusPercent,
  minSubmissions: policy?.minSubmissions ?? DEFAULT_TIER_POLICY.minSubmissions,
});

export interface TierTheme {
  code: 'BRONZE' | 'SILVER' | 'GOLD';
  label: string;
  bonusText: string;
  cardClass: string;
  glowClass: string;
  medallionClass: string;
  badgeClass: string;
  titleClass: string;
  subtitleClass: string;
  scorePillClass: string;
  scoreTextClass: string;
  scaleTextClass: string;
  progressTrackClass: string;
  progressFillClass: string;
  buttonClass: string;
  linkClass: string;
  statusPillClass: string;
  isDark: boolean;
}

export const getTierTheme = (
  tierCode?: string | null,
  tierPolicy?: AffiliateTierPolicy | null
): TierTheme => {
  const policy = resolveTierPolicy(tierPolicy);
  switch (tierCode?.toUpperCase()) {
    case 'GOLD':
      return {
        code: 'GOLD',
        label: 'Hạng Vàng',
        bonusText: `+${policy.goldBonusPercent}%`,
        cardClass:
          'relative overflow-hidden border-amber-400/60 bg-gradient-to-br from-[#1B1610] via-[#2A2013] to-[#422E12] shadow-md',
        glowClass:
          'pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-amber-400/20 blur-2xl',
        medallionClass:
          'bg-gradient-to-br from-yellow-200 via-amber-400 to-amber-600 text-amber-950 shadow-[0_0_16px_rgba(251,191,36,0.45)]',
        badgeClass:
          'border border-amber-300/60 bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-400 text-amber-950 shadow-sm',
        titleClass: 'text-amber-50',
        subtitleClass: 'text-amber-200/80',
        scorePillClass: 'border border-amber-300/30 bg-white/10 text-amber-100',
        scoreTextClass: 'text-amber-300',
        scaleTextClass: 'text-amber-200/70',
        progressTrackClass: 'bg-white/10',
        progressFillClass: 'bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-200',
        buttonClass: '!border-amber-300/50 !bg-white/10 !text-amber-50 hover:!bg-white/20',
        linkClass: 'text-amber-200 hover:bg-white/10 hover:text-amber-100',
        statusPillClass: 'border border-amber-300/40 bg-amber-400/20 text-amber-100',
        isDark: true,
      };
    case 'SILVER':
      return {
        code: 'SILVER',
        label: 'Hạng Bạc',
        bonusText: `+${policy.silverBonusPercent}%`,
        cardClass:
          'relative overflow-hidden border-sky-300/50 bg-gradient-to-br from-[#162133] via-[#1E2F47] to-[#1D3B5E] shadow-md',
        glowClass:
          'pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-sky-300/20 blur-2xl',
        medallionClass:
          'bg-gradient-to-br from-white via-sky-200 to-slate-400 text-slate-900 shadow-[0_0_14px_rgba(125,211,252,0.4)]',
        badgeClass:
          'border border-sky-200/70 bg-gradient-to-r from-slate-100 via-sky-100 to-slate-200 text-slate-900 shadow-sm',
        titleClass: 'text-white',
        subtitleClass: 'text-sky-200/85',
        scorePillClass: 'border border-sky-200/25 bg-white/10 text-sky-100',
        scoreTextClass: 'text-sky-200',
        scaleTextClass: 'text-sky-200/70',
        progressTrackClass: 'bg-white/10',
        progressFillClass: 'bg-gradient-to-r from-sky-300 via-cyan-200 to-white',
        buttonClass: '!border-sky-200/40 !bg-white/10 !text-white hover:!bg-white/20',
        linkClass: 'text-sky-200 hover:bg-white/10 hover:text-white',
        statusPillClass: 'border border-sky-300/40 bg-sky-400/20 text-sky-100',
        isDark: true,
      };
    default:
      return {
        code: 'BRONZE',
        label: 'Hạng Đồng',
        bonusText: '+0%',
        cardClass:
          'relative overflow-hidden border-amber-300/70 bg-gradient-to-br from-amber-50/90 via-white to-orange-50/60 shadow-sm',
        glowClass: 'pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-amber-200/30 blur-xl',
        medallionClass: 'bg-gradient-to-br from-amber-200 to-orange-300 text-amber-950',
        badgeClass: 'border border-amber-300 bg-amber-100 text-amber-900',
        titleClass: 'text-slate-900',
        subtitleClass: 'text-slate-600',
        scorePillClass: 'border border-slate-200 bg-white text-slate-700',
        scoreTextClass: 'text-[#0369A1]',
        scaleTextClass: 'text-slate-500',
        progressTrackClass: 'bg-slate-100',
        progressFillClass: 'bg-gradient-to-r from-amber-500 to-orange-400',
        buttonClass: '',
        linkClass: 'text-sky-700 hover:bg-sky-100/60',
        statusPillClass: 'border border-emerald-200/60 bg-emerald-50 text-emerald-800',
        isDark: false,
      };
  }
};

export const TierIcon: React.FC<{ tierCode?: string | null; className?: string }> = ({
  tierCode,
  className = '',
}) => {
  switch (tierCode?.toUpperCase()) {
    case 'GOLD':
      return <CrownFilled className={className} />;
    case 'SILVER':
      return <StarFilled className={className} />;
    default:
      return <TrophyOutlined className={className} />;
  }
};

const buildTiers = (policy: AffiliateTierPolicy) => [
  {
    code: 'BRONZE' as const,
    name: 'Hạng Đồng',
    bonus: '+0%',
    requirement: `Mặc định khi mới tham gia (< ${policy.minSubmissions} hồ sơ giới thiệu hoặc điểm dưới ${policy.goodMinScore.toFixed(1)})`,
    benefit: 'Nhận mức hoa hồng tiêu chuẩn theo từng tin tuyển dụng.',
  },
  {
    code: 'SILVER' as const,
    name: 'Hạng Bạc',
    bonus: `+${policy.silverBonusPercent}%`,
    requirement: `Đạt từ ${policy.goodMinScore.toFixed(1)} / 5.0 điểm trở lên (tối thiểu ${policy.minSubmissions} hồ sơ trong kỳ)`,
    benefit: `Cộng thêm +${policy.silverBonusPercent}% trên hoa hồng tiêu chuẩn cho mỗi hồ sơ thành công.`,
  },
  {
    code: 'GOLD' as const,
    name: 'Hạng Vàng',
    bonus: `+${policy.goldBonusPercent}%`,
    requirement: `Đạt từ ${policy.excellentMinScore.toFixed(1)} / 5.0 điểm trở lên (tối thiểu ${policy.minSubmissions} hồ sơ trong kỳ)`,
    benefit: `Cộng thêm +${policy.goldBonusPercent}% trên hoa hồng tiêu chuẩn cho mỗi hồ sơ thành công.`,
  },
];

export const AffiliateTierLadderSection: React.FC<{ performance?: AffiliatePerformance | null }> = ({
  performance,
}) => {
  const currentCode = (performance?.tierCode ?? 'BRONZE').toUpperCase();
  const policy = resolveTierPolicy(performance?.tierPolicy);
  const tiers = buildTiers(policy);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {tiers.map((tier) => {
          const isCurrent = currentCode === tier.code;
          const theme = getTierTheme(tier.code, policy);
          return (
            <div
              key={tier.code}
              className={`flex flex-col justify-between rounded-xl border border-solid p-4 transition-all ${
                isCurrent
                  ? `${theme.cardClass} ring-2 ring-amber-400/50`
                  : tier.code === 'GOLD'
                    ? 'border-amber-200 bg-gradient-to-br from-amber-50/60 to-white'
                    : tier.code === 'SILVER'
                      ? 'border-sky-200 bg-gradient-to-br from-sky-50/50 to-white'
                      : 'border-slate-200 bg-white'
              }`}
            >
              {isCurrent && <div className={theme.glowClass} aria-hidden />}
              <div className="relative z-10">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-xs font-bold ${theme.badgeClass}`}
                  >
                    <TierIcon tierCode={tier.code} />
                    <span>{tier.name}</span>
                  </span>
                  <span
                    className={`font-mono text-base font-extrabold ${
                      isCurrent && theme.isDark ? theme.scoreTextClass : 'text-emerald-700'
                    }`}
                  >
                    {tier.bonus}
                  </span>
                </div>
                <div
                  className={`mt-3 text-xs font-semibold ${
                    isCurrent && theme.isDark ? theme.titleClass : 'text-slate-800'
                  }`}
                >
                  {tier.requirement}
                </div>
                <p
                  className={`m-0 mt-1 text-xs leading-relaxed ${
                    isCurrent && theme.isDark ? theme.subtitleClass : 'text-slate-600'
                  }`}
                >
                  {tier.benefit}
                </p>
              </div>
              {isCurrent && (
                <div
                  className={`relative z-10 mt-3 flex items-center gap-1.5 text-[11.5px] font-semibold ${
                    theme.isDark ? theme.scoreTextClass : 'text-sky-700'
                  }`}
                >
                  <CheckCircleFilled />
                  <span>Hạng hiện tại của bạn</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-solid border-slate-200 bg-slate-50/80 p-3.5">
          <div className="text-xs font-bold text-slate-900">Cách tính điểm lên hạng</div>
          <p className="m-0 mt-1 text-xs leading-relaxed text-slate-600">
            Điểm chất lượng (thang 5.0) được tính dựa trên <b>tỷ lệ ứng viên đi làm thực tế (70%)</b> và{' '}
            <b>tỷ lệ hồ sơ được chọn qua vòng lọc (30%)</b>. Bạn cần giới thiệu tối thiểu{' '}
            <b>{policy.minSubmissions} hồ sơ</b> trong kỳ để bắt đầu xét lên hạng Bạc hoặc Vàng.
          </p>
        </div>
        <div className="rounded-xl border border-solid border-emerald-200 bg-emerald-50/50 p-3.5">
          <div className="text-xs font-bold text-emerald-900">
            Thưởng thêm cho hồ sơ chất lượng cao (+{policy.cvHighBonusPercent}%)
          </div>
          <p className="m-0 mt-1 text-xs leading-relaxed text-emerald-900/80">
            Hồ sơ có độ phù hợp rất cao với yêu cầu công việc (từ <b>{policy.cvHighScoreThreshold}/100 điểm</b> trở lên)
            sẽ được cộng thêm <b>+{policy.cvHighBonusPercent}%</b> trên hoa hồng tiêu chuẩn khi ứng viên hoàn tất thời
            gian bảo hành (gói Tuyển dụng theo kết quả) hoặc được doanh nghiệp chấp nhận (gói Tìm hồ sơ phù hợp). Tổng
            mức thưởng tối đa {policy.maxTotalBonusPercent}%; nếu ứng viên nghỉ trong thời gian bảo hành, khoản hoa hồng
            và phần thưởng sẽ bị hủy.
          </p>
        </div>
      </div>
    </div>
  );
};

export const AffiliateTierBanner: React.FC<{
  performance: AffiliatePerformance;
  showPerformanceLink?: boolean;
}> = ({ performance, showPerformanceLink = true }) => {
  const [policyOpen, setPolicyOpen] = useState(false);
  const policy = resolveTierPolicy(performance.tierPolicy);
  const theme = getTierTheme(performance.tierCode, policy);
  const bonus = performance.tierBonusPercent ?? 0;

  return (
    <>
      <section
        aria-label="Hạng Affiliate"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-solid px-4 py-3.5 ${theme.cardClass}`}
      >
        <div className={theme.glowClass} aria-hidden />
        <div className="relative z-10 flex flex-wrap items-center gap-3.5">
          <span
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${theme.medallionClass}`}
          >
            <TierIcon tierCode={performance.tierCode} className="text-lg" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-xs font-bold ${theme.badgeClass}`}
              >
                <span>
                  Hạng {performance.tierLabel ?? 'Đồng'}
                  {bonus > 0 ? ` (+${bonus}%)` : ''}
                </span>
              </span>
              <span className={`text-[13px] font-semibold ${theme.titleClass}`}>
                {bonus > 0
                  ? `Đang cộng thêm +${bonus}% trên hoa hồng tiêu chuẩn.`
                  : 'Đang hưởng mức hoa hồng tiêu chuẩn theo từng tin tuyển dụng.'}
              </span>
              {typeof performance.qualityRating === 'number' ? (
                <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${theme.scorePillClass}`}>
                  Điểm kỳ này: <b>{performance.qualityRating.toFixed(1)}/5.0</b> · {performance.totalSubmissions} hồ sơ
                </span>
              ) : (
                <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${theme.scorePillClass}`}>
                  Tiến độ xét hạng: <b>{performance.totalSubmissions}/{policy.minSubmissions}</b> hồ sơ trong kỳ
                </span>
              )}
            </div>
            {performance.nextTierRequirementHint && (
              <div className={`mt-1 text-xs ${theme.subtitleClass}`}>{performance.nextTierRequirementHint}</div>
            )}
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-2">
          <Button
            size="small"
            icon={<InfoCircleOutlined />}
            className={theme.buttonClass}
            onClick={() => setPolicyOpen(true)}
          >
            Xem quyền lợi &amp; cách lên hạng
          </Button>
          {showPerformanceLink && (
            <Link
              to="/affiliate/performance"
              className={`inline-flex items-center rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${theme.linkClass}`}
            >
              Xem hiệu suất →
            </Link>
          )}
        </div>
      </section>

      <Modal
        open={policyOpen}
        onCancel={() => setPolicyOpen(false)}
        footer={null}
        width={800}
        title="Quyền lợi phân hạng & Thưởng hồ sơ chất lượng"
      >
        <AffiliateTierLadderSection performance={performance} />
      </Modal>
    </>
  );
};
