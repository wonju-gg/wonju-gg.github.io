import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Medal, X } from 'lucide-react';
import { useDialogA11y } from './Shared';
import {
  CATEGORY_LABEL,
  TIER_CHIP_CLASS,
  TIER_FILTERS,
  TIER_LABEL,
  TIER_SOLID_CLASS,
  TIER_TEXT_CLASS,
  buildGoldGloveBadge,
  decodePlayerBadges,
  formatTopPct,
  type BadgeTier,
  type PlayerBadge,
  type PlayerBadgesRawData,
} from '../badges';
import type { GoldGloveData } from '../goldGlove';
import { getGoldGlove, getPlayerBadges } from '../dataClient';

type TierFilter = 'all' | BadgeTier;

const TIER_CARD_CLASS: Record<BadgeTier, string> = {
  legend: 'border-amber-400/35 bg-amber-400/[0.05]',
  rare: 'border-violet-400/30 bg-violet-500/[0.05]',
  common: 'border-line/70 bg-canvas/70',
};

const TIER_DOT_CLASS: Record<BadgeTier, string> = {
  legend: 'bg-amber-300',
  rare: 'bg-violet-300',
  common: 'bg-emerald-300',
};

/**
 * 요약 화면 한 줄 배지 바의 칩 노출 규칙:
 *  · 모바일(<640px): 대표 2개 + `+N`
 *  · sm(≥640px): 3개 + `+N`
 *  · lg(≥1024px): 4개 + `+N`
 * 한 줄 고정(flex-nowrap + overflow-hidden)이라 배지 수와 무관하게 높이가 늘지 않는다.
 */
function chipVisibilityClass(index: number): string {
  if (index < 2) return 'inline-flex';
  if (index === 2) return 'hidden sm:inline-flex';
  if (index === 3) return 'hidden lg:inline-flex';
  return 'hidden';
}

function BadgeChip({
  badge,
  className,
  onClick,
}: {
  badge: PlayerBadge;
  className: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${badge.label} · ${badge.valueText}`}
      aria-label={`${badge.label} 배지 — 전체 배지 보기`}
      className={`${className} items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-extrabold whitespace-nowrap shrink-0 min-w-0 max-w-[132px] sm:max-w-[160px] transition hover:brightness-110 ${TIER_CHIP_CLASS[badge.tier]}`}
    >
      <span aria-hidden="true" className="text-[12px] leading-none shrink-0">
        {badge.emoji}
      </span>
      <span className="truncate">{badge.label}</span>
    </button>
  );
}

function BadgeCard({ badge, totalPlayers }: { badge: PlayerBadge; totalPlayers: number }) {
  return (
    <article
      key={badge.id}
      className={`rounded-xl border p-3 min-w-0 flex flex-col gap-1.5 ${TIER_CARD_CLASS[badge.tier]}`}
    >
      <div className="flex items-start gap-2 min-w-0">
        <span
          aria-hidden="true"
          className={`w-9 h-9 rounded-lg border flex items-center justify-center text-lg leading-none shrink-0 ${TIER_SOLID_CLASS[badge.tier]}`}
        >
          {badge.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <h3 className="text-sm font-black text-white leading-tight break-keep">{badge.label}</h3>
            <span
              className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-md border whitespace-nowrap ${TIER_CHIP_CLASS[badge.tier]}`}
            >
              {TIER_LABEL[badge.tier]}
            </span>
            <span className="text-[10px] text-ink-3 whitespace-nowrap">{CATEGORY_LABEL[badge.cat]}</span>
          </div>
          <p className={`mt-1 text-xs font-black font-mono tabular-nums leading-snug break-words ${TIER_TEXT_CLASS[badge.tier]}`}>
            {badge.valueText}
          </p>
        </div>
      </div>
      <p className="text-[11px] text-ink-2 leading-relaxed break-keep">{badge.desc}</p>
      <div className="mt-auto flex items-center justify-between gap-2 pt-1.5 border-t border-line/50 text-[10px] text-ink-3">
        {totalPlayers > 0 ? (
          <>
            <span className="whitespace-nowrap">
              전체 {totalPlayers.toLocaleString()}명 중{' '}
              <span className="text-slate-200 font-bold">{badge.count.toLocaleString()}명</span>
            </span>
            <span className="font-mono font-bold text-slate-300 whitespace-nowrap">{formatTopPct(badge.topPct)}</span>
          </>
        ) : (
          <span className="whitespace-nowrap">
            획득 <span className="text-slate-200 font-bold">{badge.count.toLocaleString()}명</span>
          </span>
        )}
      </div>
    </article>
  );
}

export function PlayerBadgesBar({
  playerId,
  playerName,
  collapsible = false,
}: {
  playerId: string;
  playerName?: string;
  /** 요약 탭 맨 아래 '접힌 한 줄' 변형 — 탭하면 배지 칩이 펼쳐진다 (정보 삭제 없음) */
  collapsible?: boolean;
}) {
  const [raw, setRaw] = useState<PlayerBadgesRawData | null>(null);
  const [ggData, setGgData] = useState<GoldGloveData | null>(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<TierFilter>('all');
  const panelRef = useRef<HTMLDivElement>(null);

  useDialogA11y(open, () => setOpen(false), panelRef);

  // 프로필 진입 시 lazy 로드 (모듈 캐시로 1회만 fetch)
  useEffect(() => {
    let alive = true;
    getPlayerBadges().then((d) => {
      if (alive && d) setRaw(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  // 골든글러브 수상 배지 합성을 위해 gold_glove.json 을 지연 로드 (loadGoldGlove 캐시 재사용)
  useEffect(() => {
    let alive = true;
    getGoldGlove()
      .then((d) => {
        if (alive) setGgData(d);
      })
      .catch(() => {
        // 골든글러브 데이터를 못 불러와도 기존 칭호 배지는 그대로 노출
      });
    return () => {
      alive = false;
    };
  }, []);

  // 다른 선수로 이동하면 모달/필터 초기화
  useEffect(() => {
    setOpen(false);
    setFilter('all');
  }, [playerId]);

  const totalPlayers = raw?.meta.totalPlayers ?? 0;
  const badges = useMemo(() => {
    const base = decodePlayerBadges(raw, playerId);
    const ggBadge = buildGoldGloveBadge(ggData, playerId, totalPlayers);
    // 전설 등급 골든글러브 배지를 맨 앞에 합성 (기존 배지가 0개여도 배지 바 노출)
    return ggBadge ? [ggBadge, ...base] : base;
  }, [raw, playerId, ggData, totalPlayers]);

  const tierCounts = useMemo(
    () => ({
      legend: badges.filter((b) => b.tier === 'legend').length,
      rare: badges.filter((b) => b.tier === 'rare').length,
      common: badges.filter((b) => b.tier === 'common').length,
    }),
    [badges],
  );

  const filtered = useMemo(
    () => (filter === 'all' ? badges : badges.filter((b) => b.tier === filter)),
    [badges, filter],
  );

  if (badges.length === 0) return null;

  const openModal = () => {
    setFilter('all');
    setOpen(true);
  };

  const filterOptions: { key: TierFilter; label: string; count: number }[] = [
    { key: 'all', label: '전체', count: badges.length },
    ...TIER_FILTERS.map((t) => ({ key: t as TierFilter, label: TIER_LABEL[t], count: tierCounts[t] })),
  ];

  const chipRow = (
    <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2 overflow-hidden">
          <span className="inline-flex items-center gap-1 text-[11px] font-black text-amber-200 shrink-0 whitespace-nowrap">
            <Medal className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span className="sm:hidden">칭호</span>
            <span className="hidden sm:inline">칭호·업적</span>
          </span>
          <span className="hidden md:inline-flex items-center text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md bg-canvas border border-line text-ink-2 shrink-0 tabular-nums whitespace-nowrap">
            {badges.length}개
          </span>

          {badges.map((b, idx) => (
            <BadgeChip
              key={b.id}
              badge={b}
              className={chipVisibilityClass(idx)}
              onClick={openModal}
            />
          ))}

          {badges.length > 2 && (
            <button
              type="button"
              onClick={openModal}
              aria-label={`나머지 배지 ${badges.length - 2}개 더 보기`}
              className="sm:hidden inline-flex items-center px-2 py-1 rounded-lg bg-canvas border border-line hover:border-amber-400/50 hover:text-amber-200 text-[11px] font-bold text-ink-2 whitespace-nowrap shrink-0 transition-colors tabular-nums"
            >
              +{badges.length - 2}
            </button>
          )}
          {badges.length > 3 && (
            <button
              type="button"
              onClick={openModal}
              aria-label={`나머지 배지 ${badges.length - 3}개 더 보기`}
              className="hidden sm:inline-flex lg:hidden items-center px-2 py-1 rounded-lg bg-canvas border border-line hover:border-amber-400/50 hover:text-amber-200 text-[11px] font-bold text-ink-2 whitespace-nowrap shrink-0 transition-colors tabular-nums"
            >
              +{badges.length - 3}
            </button>
          )}
          {badges.length > 4 && (
            <button
              type="button"
              onClick={openModal}
              aria-label={`나머지 배지 ${badges.length - 4}개 더 보기`}
              className="hidden lg:inline-flex items-center px-2 py-1 rounded-lg bg-canvas border border-line hover:border-amber-400/50 hover:text-amber-200 text-[11px] font-bold text-ink-2 whitespace-nowrap shrink-0 transition-colors tabular-nums"
            >
              +{badges.length - 4}
            </button>
          )}

          <button
            type="button"
            onClick={openModal}
            className="hidden md:inline-flex items-center gap-0.5 ml-auto pl-1 text-[11px] font-bold text-ink-2 hover:text-white whitespace-nowrap shrink-0 transition-colors"
          >
            전체 {badges.length}개
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
  );

  const badgeModal = (
    <>
      {open && (
        <div
          role="presentation"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-5 wgg-fade-in"
        >
          <div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={`${playerName ? `${playerName} ` : ''}칭호·업적 배지`}
            onClick={(e) => e.stopPropagation()}
            className="bg-card border-t sm:border border-line rounded-t-2xl sm:rounded-2xl w-full sm:max-w-xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden outline-none sm:my-auto safe-bottom-padded wgg-pop-in"
          >
            {/* 헤더 */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-line/70 bg-card shrink-0">
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-1.5">
                  <Medal className="w-4 h-4 text-amber-300 shrink-0" />
                  칭호·업적 배지
                </h2>
                <p className="mt-0.5 text-[11px] text-ink-3 truncate">
                  {playerName ? <span className="text-slate-200 font-bold">{playerName}</span> : null}
                  {playerName ? ' · ' : ''}총 {badges.length}개
                  {totalPlayers > 0 ? ` · 전체 ${totalPlayers.toLocaleString()}명 기준` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="닫기"
                className="p-1.5 rounded-lg bg-canvas border border-line hover:bg-white/[0.08] text-ink-2 hover:text-white transition-colors shrink-0 active:scale-[0.98] motion-reduce:active:scale-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 티어 필터 칩 (희귀도 순 정렬 기본) */}
            <div className="px-4 py-2.5 border-b border-line/60 bg-card shrink-0">
              <div
                role="group"
                aria-label="배지 등급 필터"
                className="flex flex-nowrap items-center gap-1.5 overflow-x-auto"
              >
                {filterOptions.map((opt) => {
                  const active = filter === opt.key;
                  const disabled = opt.key !== 'all' && opt.count === 0;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      aria-pressed={active}
                      disabled={disabled}
                      onClick={() => setFilter(opt.key)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-white/[0.14] border-white/45 text-white'
                          : 'bg-canvas border-line text-ink-2 hover:text-white'
                      } ${disabled ? 'opacity-35 cursor-not-allowed' : ''}`}
                    >
                      {opt.key !== 'all' && (
                        <span
                          aria-hidden="true"
                          className={`w-1.5 h-1.5 rounded-full ${TIER_DOT_CLASS[opt.key as BadgeTier]}`}
                        />
                      )}
                      {opt.label}
                      <span className="font-mono tabular-nums opacity-70">{opt.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 본문: 모바일 1열 / sm+ 2열, 내부 스크롤 */}
            <div className="flex-1 min-h-0 max-h-[75vh] overflow-y-auto overscroll-contain px-4 py-3 space-y-2">
              {filtered.length === 0 ? (
                <p className="py-8 text-center text-xs text-ink-3">해당 등급의 배지가 없습니다.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filtered.map((b) => (
                    <BadgeCard key={b.id} badge={b} totalPlayers={totalPlayers} />
                  ))}
                </div>
              )}
              <p className="text-[10px] text-ink-3 leading-relaxed pt-1">
                ※ 2008~2026 공식 시즌·박스스코어 기준(몰수 경기 제외).
                {totalPlayers > 0
                  ? ` 희귀도는 전체 ${totalPlayers.toLocaleString()}명 중 획득 인원 비율입니다.`
                  : ''}
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (collapsible) {
    const preview = badges
      .slice(0, 3)
      .map((b) => `${b.emoji} ${b.label}`)
      .join(' · ');
    return (
      <>
        <details
          className="group bg-card rounded-xl border border-line/80"
          data-testid="profile-badges-details"
          aria-label="칭호·업적 배지"
        >
          <summary className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-5 py-2.5 sm:py-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-1 text-[11px] font-black text-amber-200 shrink-0 whitespace-nowrap">
              <Medal className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              칭호·업적
            </span>
            <span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded-md bg-canvas border border-line text-ink-2 shrink-0 tabular-nums whitespace-nowrap">
              {badges.length}개
            </span>
            <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink-2">{preview}</span>
            <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-ink-2 whitespace-nowrap shrink-0">
              <span className="hidden sm:inline">펼쳐 보기</span>
              <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
            </span>
          </summary>
          <div className="px-3 sm:px-5 pb-2.5 sm:pb-3">{chipRow}</div>
        </details>
        {badgeModal}
      </>
    );
  }

  return (
    <>
      {/* 요약 탭 — 대표 배지 최대 2개(모바일)/3개(sm)/4개(lg) + +N, 항상 한 줄 */}
      <section
        aria-label="칭호·업적 배지"
        className="bg-card rounded-xl border border-line/80 px-3 sm:px-5 py-2.5 sm:py-3"
      >
        {chipRow}
      </section>
      {badgeModal}
    </>
  );
}
