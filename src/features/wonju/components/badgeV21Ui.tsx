/**
 * 배지 V2.1 공용 표현 컴포넌트 (히어로 대표 Top 3 칩 · 등급 칩 · 시트 내부에서 함께 사용)
 * · 등급 칩: 접두 기호(◆ ★ ▲ ●) + 등급 라벨 병기 · 최소 12px(text-caption) + tabular-nums
 * · 색상은 style.css `.v21-badge-*` 토큰(골드 채움/골드 아웃라인/스틸 미스트/웜화이트 중립)만 사용
 */
import { Award, ChevronDown } from 'lucide-react';
import { TIER_CLASS_V21, TIER_PREFIX_V21, type HeroBadgeChip, type TierV21 } from '../badgesV2';

export function TierBadgeV21({ tier, className = '' }: { tier: TierV21; className?: string }) {
  const prefix = TIER_PREFIX_V21[tier] || '';
  const cls = TIER_CLASS_V21[tier] || 'challenge';
  return (
    <span
      data-testid="v21-tier-badge"
      data-tier={tier}
      className={`v21-badge v21-badge-${cls} shrink-0 ${className}`}
    >
      <span aria-hidden="true">{prefix}</span>
      <span className="font-black">{tier}</span>
    </span>
  );
}

/** 히어로 대표 Top 3 칩 하나 — 권위(명전·TC·GG 다관왕)는 골드 권위 칩, 토큰은 등급 칩 */
export function HeroBadgeChipView({ badge }: { badge: HeroBadgeChip }) {
  if (badge.kind === 'authority') {
    return (
      <span
        data-testid="profile-achievements-chip"
        data-kind="authority"
        data-authority={badge.id}
        title={badge.detail}
        className="v21-badge v21-badge-authority"
      >
        <span className="min-w-0">{badge.label}</span>
      </span>
    );
  }
  const cls = TIER_CLASS_V21[badge.tier] || 'challenge';
  const prefix = TIER_PREFIX_V21[badge.tier] || '';
  return (
    <span
      data-testid="profile-achievements-chip"
      data-kind="token"
      data-tier={badge.tier}
      data-token-id={badge.tokenId}
      title={`${badge.tier} · ${badge.label}`}
      className={`v21-badge v21-badge-${cls}`}
    >
      <span aria-hidden="true">{prefix}</span>
      <span className="font-black shrink-0">{badge.tier}</span>
      <span className="min-w-0">{badge.label}</span>
    </span>
  );
}

/**
 * 프로필 히어로 업적 줄 — [대표 Top 3 칩] + `전체 N개 ▾` 트리거 버튼(최소 44px 터치 타깃)
 * · 360px에서 칩은 줄바꿈 허용(truncate 금지) · 44px 히트박스는 유지하되 시각 높이는 슬림하게
 */
export function AchievementsHeroRow({
  top3,
  total,
  onOpen
}: {
  top3: HeroBadgeChip[];
  total: number;
  onOpen: () => void;
}) {
  const openLabel = total > 0 ? `전체 ${total}개` : '칭호 보기';
  return (
    <div data-testid="profile-achievements" className="mt-2">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-caption font-bold text-ink-3 whitespace-nowrap">
          <Award className="w-3.5 h-3.5 text-gold-soft" aria-hidden="true" /> 대표 업적
        </p>
        <button
          type="button"
          data-testid="profile-achievements-open"
          onClick={onOpen}
          aria-haspopup="dialog"
          aria-label={total > 0 ? `업적 전체 ${total}개 보기` : '칭호·업적 보기'}
          className="inline-flex items-center justify-center -my-2.5 h-11 min-w-11 px-1 rounded-xl text-caption font-bold text-ink-2 hover:text-white whitespace-nowrap tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60"
        >
          {/* 시각 크기(h-6)는 유지하고 터치 히트박스만 44px(h-11) — 겹침 영역은 비상호작용(칩·여백) */}
          <span
            data-testid="profile-achievements-open-pill"
            className="inline-flex h-6 items-center gap-0.5 px-2 rounded-full bg-card-2/80 border border-line whitespace-nowrap"
          >
            {openLabel}
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>
      </div>
      <div data-testid="profile-achievements-top3" className="mt-0.5 flex flex-wrap items-center gap-1.5">
        {top3.map((b) => (
          <HeroBadgeChipView key={b.kind === 'authority' ? `a-${b.id}` : `t-${b.id}`} badge={b} />
        ))}
      </div>
    </div>
  );
}
