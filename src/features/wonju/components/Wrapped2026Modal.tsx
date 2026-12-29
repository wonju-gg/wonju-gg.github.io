import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Gift,
  MapPin,
  Sunrise,
  Sunset,
  Swords,
  Trophy,
  X,
} from 'lucide-react';
import { useDialogA11y } from './Shared';
import {
  savantBarGradient,
  savantColor,
  savantInkColor,
  topPercentText,
  wrappedHeadline,
  type WrappedPlayerEntry,
  type WrappedTimeSplitBat,
  type WrappedTimeSplitPit,
} from '../wrapped2026';

const PAGE_COUNT = 4;

function fmtAvg(avg: number): string {
  return avg.toFixed(3).replace(/^0\./, '.');
}

function fmtOps(ops: number): string {
  return ops.toFixed(3);
}

/** 결과 배지: 패배는 빨강 대신 차분한 회색으로 낮춰 '인생 경기'의 활약이 묻히지 않게 한다. */
function resultBadgeClass(result: string): string {
  if (result.includes('패')) return 'bg-slate-700/55 border-slate-600/60 text-slate-300';
  if (result.includes('승')) return 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300';
  return 'bg-white/10 border-white/10 text-slate-300';
}

function BatSplitBox({
  label,
  icon,
  split,
  active,
  emoji,
}: {
  label: string;
  icon: React.ReactNode;
  split: WrappedTimeSplitBat;
  active: boolean;
  emoji: string;
}) {
  const hasGames = split.g > 0;
  return (
    <div
      className={`rounded-xl border p-3 transition-colors ${
        active ? 'bg-amber-400/10 border-amber-400/50' : 'bg-canvas/70 border-line/70'
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-extrabold text-slate-200 inline-flex items-center gap-1">
          {icon}
          {label}
        </span>
        <span className="text-sm">{emoji}</span>
      </div>
      {hasGames ? (
        <>
          <p className="mt-2 text-xl font-black font-mono text-white tabular-nums leading-none">
            {fmtAvg(split.avg)}
          </p>
          <p className="mt-1 text-[11px] text-ink-2 font-mono tabular-nums">
            {split.g}경기 · OPS {fmtOps(split.ops)}
          </p>
        </>
      ) : (
        <p className="mt-3 text-xs text-ink-3">출전 기록 없음</p>
      )}
    </div>
  );
}

function PitSplitBox({
  label,
  icon,
  split,
  active,
}: {
  label: string;
  icon: React.ReactNode;
  split: WrappedTimeSplitPit;
  active: boolean;
}) {
  const hasGames = split.g > 0 && split.era7 != null;
  return (
    <div
      className={`rounded-xl border p-3 transition-colors ${
        active ? 'bg-amber-400/10 border-amber-400/50' : 'bg-canvas/70 border-line/70'
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-extrabold text-slate-200 inline-flex items-center gap-1">
          {icon}
          {label}
        </span>
      </div>
      {hasGames ? (
        <>
          <p className="mt-2 text-xl font-black font-mono text-white tabular-nums leading-none">
            {split.era7!.toFixed(2)}
          </p>
          <p className="mt-1 text-[11px] text-ink-2 font-mono tabular-nums">
            ERA · {split.g}경기 · {split.ipDisplay}이닝
          </p>
        </>
      ) : (
        <p className="mt-3 text-xs text-ink-3">등판 기록 없음</p>
      )}
    </div>
  );
}

export function Wrapped2026Modal({
  open,
  onClose,
  entry,
}: {
  open: boolean;
  onClose: () => void;
  entry: WrappedPlayerEntry;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const touchX = useRef<number | null>(null);

  useDialogA11y(open, onClose, panelRef);

  useEffect(() => {
    if (open) {
      setPage(0);
      setStatus(null);
    }
  }, [open, entry.playerId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPage((p) => Math.min(PAGE_COUNT - 1, p + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPage((p) => Math.max(0, p - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const isBatter = entry.kind === 'BATTER';
  const headline = wrappedHeadline(entry);
  const backNumText = entry.backNumber != null ? ` #${entry.backNumber}` : '';

  // 유니온 타입에서 타자/투수별 Wrapped 데이터를 타입 안전하게 꺼낸다
  const batterEntry = entry.kind === 'BATTER' ? entry : null;
  const pitcherEntry = entry.kind === 'PITCHER' ? entry : null;
  const timeTag = entry.wrapped.timeSplit.tag;
  const highlights = entry.wrapped.highlights;
  const boxGames = entry.wrapped.boxGames;

  const coverChips = batterEntry
    ? [
        { label: 'OPS', value: batterEntry.stats.ops.toFixed(3), tone: 'text-amber-300' },
        { label: '타율', value: batterEntry.stats.avg.toFixed(3), tone: 'text-white' },
        { label: '홈런', value: String(batterEntry.stats.hr), tone: 'text-emerald-300' },
        { label: '타점', value: String(batterEntry.stats.rbi), tone: 'text-sky-300' },
      ]
    : pitcherEntry
    ? [
        { label: 'ERA(7)', value: pitcherEntry.stats.era7.toFixed(2), tone: 'text-brand-soft' },
        { label: 'WHIP', value: pitcherEntry.stats.whip.toFixed(2), tone: 'text-white' },
        { label: '탈삼진', value: String(pitcherEntry.stats.so), tone: 'text-amber-300' },
        { label: '이닝', value: pitcherEntry.stats.ipDisplay, tone: 'text-emerald-300' },
      ]
    : [];

  // 인생 경기
  const bestGame = entry.wrapped.bestGame;
  const bestGameExtra = batterEntry
    ? (() => {
        const bg = batterEntry.wrapped.bestGame;
        if (!bg) return '';
        const parts = [`${bg.r}득점`];
        if (bg.bb > 0) parts.push(`${bg.bb}볼넷`);
        if (bg.sb > 0) parts.push(`${bg.sb}도루`);
        return parts.join(' · ');
      })()
    : (() => {
        const bg = pitcherEntry?.wrapped.bestGame;
        return bg ? `${bg.ipDisplay}이닝 ${bg.so}K ${bg.er}자책` : '';
      })();

  // 최애 구장
  const bestStadium = entry.wrapped.bestStadium;
  const bestStadiumDetail = batterEntry
    ? (() => {
        const bs = batterEntry.wrapped.bestStadium;
        return bs ? `${bs.g}경기 · ${bs.ab}타수 ${bs.h}안타` : '';
      })()
    : (() => {
        const bs = pitcherEntry?.wrapped.bestStadium;
        return bs ? `${bs.g}경기 · ${bs.outs}아웃` : '';
      })();
  const bestStadiumChips: string[] = batterEntry
    ? (() => {
        const bs = batterEntry.wrapped.bestStadium;
        return bs ? [`AVG ${bs.avg.toFixed(3)}`, `OPS ${bs.ops.toFixed(3)}`] : [];
      })()
    : (() => {
        const bs = pitcherEntry?.wrapped.bestStadium;
        return bs ? [`ERA ${bs.era7 != null ? bs.era7.toFixed(2) : '—'}`] : [];
      })();

  // 강했던 상대팀
  const favoriteOpponent = entry.wrapped.favoriteOpponent;
  const favoriteDetail = batterEntry
    ? (() => {
        const fv = batterEntry.wrapped.favoriteOpponent;
        return fv ? `${fv.g}경기 · ${fv.pa}타석` : '';
      })()
    : (() => {
        const fv = pitcherEntry?.wrapped.favoriteOpponent;
        return fv ? `${fv.g}경기 · ${fv.outs}아웃` : '';
      })();
  const favoriteChips: string[] = batterEntry
    ? (() => {
        const fv = batterEntry.wrapped.favoriteOpponent;
        return fv ? [`AVG ${fv.avg.toFixed(3)}`, `OPS ${fv.ops.toFixed(3)}`] : [];
      })()
    : (() => {
        const fv = pitcherEntry?.wrapped.favoriteOpponent;
        return fv ? [`ERA ${fv.era7 != null ? fv.era7.toFixed(2) : '—'}`] : [];
      })();

  const handleSavePng = async () => {
    try {
      setStatus(null);
      const { renderWrapped2026ShareCard, triggerCardFileDownload } = await import('../shareCard');
      const chips = coverChips.map((c) => ({ label: c.label, value: c.value }));
      const blocks: { title: string; line1: string; line2: string; result?: string | null }[] = [];
      if (bestGame) {
        blocks.push({
          title: '인생 경기',
          line1: `${bestGame.date} vs ${bestGame.opponent} · ${bestGame.stadium}`,
          line2: bestGame.line,
          result: bestGame.result,
        });
      }
      if (bestStadium) {
        blocks.push({
          title: '최애 구장',
          line1: bestStadium.stadium,
          line2: [bestStadiumDetail, ...bestStadiumChips].filter(Boolean).join(' · '),
        });
      }
      if (favoriteOpponent) {
        blocks.push({
          title: '강했던 상대팀',
          line1: favoriteOpponent.opponent,
          line2: [favoriteDetail, ...favoriteChips].filter(Boolean).join(' · '),
        });
      }
      const card = renderWrapped2026ShareCard({
        name: entry.name,
        backNumber: entry.backNumber,
        type: entry.kind,
        team: entry.team,
        league: entry.league,
        seasonLabel: '2026 시즌',
        scopeLabel: '2026 시즌 (정규리그 기준)',
        headline: headline || '2026 시즌 결산',
        chips,
        blocks,
        timeSplitTag: timeTag,
        tools: entry.tools.map((t) => ({ label: t.label, pct: t.pct, raw: t.rawShort })),
        highlights,
      });
      if (card) {
        triggerCardFileDownload(card);
        setStatus('PNG 카드를 저장했습니다.');
      } else {
        setStatus('이 브라우저에서는 PNG 저장을 지원하지 않습니다.');
      }
    } catch {
      setStatus('PNG 저장 중 문제가 발생했습니다.');
    }
  };

  const onTouchStart = (e: React.TouchEvent) => {
    touchX.current = e.touches[0]?.clientX ?? null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchX.current == null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchX.current;
    const dx = endX - touchX.current;
    touchX.current = null;
    if (Math.abs(dx) < 42) return;
    if (dx < 0) setPage((p) => Math.min(PAGE_COUNT - 1, p + 1));
    else setPage((p) => Math.max(0, p - 1));
  };

  return (
    <div
      role="presentation"
      onClick={onClose}
      className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-5 overflow-y-auto overscroll-contain wgg-fade-in"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`${entry.name} 2026 Wrapped 결산`}
        onClick={(e) => e.stopPropagation()}
        className="bg-card border-t sm:border border-line rounded-t-2xl sm:rounded-2xl max-w-md w-full p-0 shadow-2xl sm:my-auto max-h-[94vh] flex flex-col overflow-hidden outline-none wgg-pop-in"
      >
        {/* 상단 바 */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-line/70 bg-card">
          <div className="flex items-center gap-1.5 min-w-0">
            <Gift className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="text-[11px] font-black tracking-wider text-amber-200 whitespace-nowrap">
              2026 WRAPPED
            </span>
          </div>
          <div className="flex-1 flex items-center justify-center gap-1.5" aria-label={`${page + 1} / ${PAGE_COUNT}`}>
            {Array.from({ length: PAGE_COUNT }).map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`${i + 1}장 보기`}
                aria-current={page === i ? 'step' : undefined}
                onClick={() => setPage(i)}
                className={`h-1.5 rounded-full transition-all ${
                  page === i ? 'w-5 bg-amber-300' : 'w-1.5 bg-line hover:bg-slate-500'
                }`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="p-1.5 rounded-lg bg-canvas hover:bg-white/[0.08] text-ink-2 hover:text-white transition-colors shrink-0 active:scale-[0.98] motion-reduce:active:scale-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 스토리 카드 (스와이프) */}
        <div
          className="flex-1 overflow-y-auto overscroll-contain"
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          {page === 0 && (
            <div className="relative min-h-[420px] sm:min-h-[440px] p-5 flex flex-col justify-between bg-gradient-to-br from-[#0b1220] via-[#111c33] to-[#2a1220]">
              <div
                className="pointer-events-none absolute inset-0 opacity-40"
                style={{
                  background:
                    'radial-gradient(ellipse at 85% 15%, rgba(248,113,113,0.35), transparent 55%), radial-gradient(ellipse at 10% 90%, rgba(56,189,248,0.28), transparent 55%)',
                }}
              />
              <div className="relative">
                <p className="text-[11px] font-black tracking-[0.22em] text-amber-300/95">
                  2026 WONJU.GG WRAPPED
                </p>
                <p className="mt-1 text-[11px] text-slate-400">원주시 사회인야구 2026 시즌 결산</p>
              </div>

              <div className="relative py-4">
                <p className="text-[11px] font-bold text-sky-300 mb-1">
                  {entry.league} · {entry.team}
                </p>
                <h2 className="text-4xl sm:text-[42px] font-black text-white tracking-tight leading-none">
                  {entry.name}
                  <span className="text-2xl sm:text-3xl text-slate-300 font-extrabold">{backNumText}</span>
                </h2>
                <div className="mt-4 inline-flex flex-wrap items-center gap-2">
                  {headline ? (
                    <span className="px-3 py-1.5 rounded-full bg-amber-400/20 border border-amber-300/60 text-amber-100 text-xs sm:text-sm font-black">
                      {headline}
                    </span>
                  ) : (
                    <span className="px-3 py-1.5 rounded-full bg-white/10 border border-white/20 text-slate-200 text-xs sm:text-sm font-black">
                      2026 시즌 결산
                    </span>
                  )}
                  <span className="px-3 py-1.5 rounded-full bg-white/10 border border-white/15 text-slate-200 text-xs font-bold">
                    {isBatter ? '타자' : '투수'} · {entry.stats.g}경기
                  </span>
                </div>
              </div>

              <div className="relative grid grid-cols-4 gap-2">
                {coverChips.map((c) => (
                  <div key={c.label} className="rounded-xl bg-black/30 border border-white/10 px-2 py-2 text-center">
                    <p className="text-[10px] text-slate-400 font-semibold">{c.label}</p>
                    <p className={`text-sm sm:text-base font-black font-mono tabular-nums ${c.tone}`}>{c.value}</p>
                  </div>
                ))}
              </div>

              <p className="relative mt-3 text-[11px] text-slate-400">
                기록 범위 · 2026 시즌 (정규리그 기준 · 몰수·기권 제외) · 옆으로 넘겨 4장 보기
              </p>
            </div>
          )}

          {page === 1 && (
            <div className="min-h-[420px] sm:min-h-[440px] p-5 space-y-4 bg-gradient-to-br from-[#141221] via-[#17182a] to-[#1e1b2e]">
              <div>
                <p className="text-[11px] font-black tracking-widest text-amber-300/90">2026 WRAPPED · 2/4</p>
                <h3 className="mt-0.5 text-lg font-black text-white flex items-center gap-1.5">
                  <Trophy className="w-4 h-4 text-amber-400" /> 인생 경기
                </h3>
                {bestGame ? (
                  <div className="mt-2 rounded-xl bg-canvas/75 border border-amber-400/30 p-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-2">
                      <span className="font-mono font-bold text-amber-200">{bestGame.date}</span>
                      <span>vs {bestGame.opponent}</span>
                      <span className="inline-flex items-center gap-0.5 text-ink-3">
                        <MapPin className="w-3 h-3" />
                        {bestGame.stadium}
                      </span>
                      {bestGame.result && (
                        <span
                          className={`px-1.5 py-0.5 rounded border font-bold ${resultBadgeClass(bestGame.result)}`}
                        >
                          {bestGame.result}
                        </span>
                      )}
                    </div>
                    <p className="text-xl font-black text-white leading-snug">{bestGame.line}</p>
                    <p className="text-[11px] text-ink-2 font-mono tabular-nums">{bestGameExtra}</p>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-ink-3 rounded-xl bg-canvas/70 border border-line/70 p-3">
                    박스스코어에 기록된 2026 경기가 아직 없습니다.
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-lg font-black text-white flex items-center gap-1.5">
                    <Sunrise className="w-4 h-4 text-amber-300" />
                    {isBatter ? '아침형 vs 오후형' : '아침형 vs 오후형 (ERA)'}
                  </h3>
                  <span className="px-2.5 py-1 rounded-full bg-brand/20 border border-brand/50 text-brand-soft text-[11px] font-black whitespace-nowrap">
                    {timeTag}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2.5">
                  {batterEntry && batterEntry.wrapped.timeSplit && (
                    <>
                      <BatSplitBox
                        label="아침 (09시)"
                        icon={<Sunrise className="w-3 h-3 text-amber-300" />}
                        split={batterEntry.wrapped.timeSplit.am}
                        active={timeTag === '아침형'}
                        emoji="🌅"
                      />
                      <BatSplitBox
                        label="낮·오후 (11시~)"
                        icon={<Sunset className="w-3 h-3 text-orange-300" />}
                        split={batterEntry.wrapped.timeSplit.pm}
                        active={timeTag === '오후형'}
                        emoji="☀️"
                      />
                    </>
                  )}
                  {pitcherEntry && pitcherEntry.wrapped.timeSplit && (
                    <>
                      <PitSplitBox
                        label="아침 (09시)"
                        icon={<Sunrise className="w-3 h-3 text-amber-300" />}
                        split={pitcherEntry.wrapped.timeSplit.am}
                        active={timeTag === '아침형'}
                      />
                      <PitSplitBox
                        label="낮·오후 (11시~)"
                        icon={<Sunset className="w-3 h-3 text-orange-300" />}
                        split={pitcherEntry.wrapped.timeSplit.pm}
                        active={timeTag === '오후형'}
                      />
                    </>
                  )}
                </div>
                <p className="mt-2 text-[11px] text-ink-3 leading-relaxed">
                  {timeTag === '전천후'
                    ? '아침과 오후 모두 꾸준한 편 — 시간대를 가리지 않는 전천후 유형!'
                    : timeTag === '아침형'
                    ? '아침 경기에서 성적이 더 좋은 아침형 선수!'
                    : '낮·오후 경기에서 성적이 더 좋은 오후형 선수!'}
                </p>
              </div>
            </div>
          )}

          {page === 2 && (
            <div className="min-h-[420px] sm:min-h-[440px] p-5 space-y-4 bg-gradient-to-br from-[#0f1a18] via-[#121c24] to-[#141626]">
              <div>
                <p className="text-[11px] font-black tracking-widest text-emerald-300/90">2026 WRAPPED · 3/4</p>
                <h3 className="mt-0.5 text-lg font-black text-white flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-emerald-400" /> 최애 구장
                </h3>
                {bestStadium ? (
                  <div className="mt-2 rounded-xl bg-canvas/75 border border-emerald-400/30 p-3.5">
                    <p className="text-xl font-black text-white">{bestStadium.stadium}</p>
                    <p className="mt-0.5 text-[11px] text-ink-2 font-mono tabular-nums">{bestStadiumDetail}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {bestStadiumChips.map((chip, i) => (
                        <span
                          key={chip}
                          className={`px-2 py-1 rounded-lg text-xs font-black font-mono tabular-nums ${
                            i === 0
                              ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-200'
                              : 'bg-amber-400/15 border border-amber-400/35 text-amber-200'
                          }`}
                        >
                          {chip}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-ink-3 rounded-xl bg-canvas/70 border border-line/70 p-3">
                    3경기 이상 출전한 구장이 아직 없어 최애 구장을 뽑지 못했습니다.
                  </p>
                )}
              </div>

              {favoriteOpponent && (
                <div>
                  <h3 className="text-lg font-black text-white flex items-center gap-1.5">
                    <Swords className="w-4 h-4 text-rose-400" /> 강했던 상대팀
                  </h3>
                  <div className="mt-2 rounded-xl bg-canvas/75 border border-rose-400/30 p-3.5">
                    <p className="text-xl font-black text-white">vs {favoriteOpponent.opponent}</p>
                    <p className="mt-0.5 text-[11px] text-ink-2 font-mono tabular-nums">{favoriteDetail}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {favoriteChips.map((chip, i) => (
                        <span
                          key={chip}
                          className={`px-2 py-1 rounded-lg text-xs font-black font-mono tabular-nums ${
                            i === 0
                              ? 'bg-rose-500/15 border border-rose-400/35 text-rose-200'
                              : 'bg-amber-400/15 border border-amber-400/35 text-amber-200'
                          }`}
                        >
                          {chip}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {page === 3 && (
            <div className="min-h-[420px] sm:min-h-[440px] p-5 space-y-3.5 bg-gradient-to-br from-[#101522] via-[#151a2e] to-[#22131c]">
              <div>
                <p className="text-[11px] font-black tracking-widest text-sky-300/90">2026 WRAPPED · 4/4</p>
                <h3 className="mt-0.5 text-lg font-black text-white">
                  Savant {isBatter ? '5툴' : '4툴'} 요약
                </h3>
                <p className="text-[11px] text-ink-3 mt-0.5">
                  2026 {entry.league} · 같은 리그 상대 순위 (0~99, 높을수록 우수)
                </p>
              </div>

              <div className="space-y-2">
                {entry.tools.map((t) => {
                  const color = t.pct != null ? savantColor(t.pct) : '#475569';
                  return (
                    <div key={t.key} className="flex items-center gap-2 sm:gap-2.5">
                      <div className="w-[92px] sm:w-24 shrink-0 min-w-0">
                        <p className="text-xs font-extrabold text-white leading-tight">{t.label}</p>
                        <p className="text-[10px] text-ink-3 font-mono leading-tight whitespace-normal break-words [overflow-wrap:anywhere]">
                          {t.rawShort}
                        </p>
                      </div>
                      <div className="flex-1 h-2.5 rounded-full bg-black/40 border border-white/10 overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: t.pct != null ? `${Math.max(2, t.pct)}%` : '0%',
                            background: t.pct != null ? savantBarGradient(t.pct) : 'transparent',
                          }}
                        />
                      </div>
                      <span
                        className="w-9 h-9 rounded-full inline-flex items-center justify-center text-xs font-black tabular-nums shrink-0 border border-white/20"
                        style={{
                          backgroundColor: t.pct != null ? color : 'rgba(71,85,105,0.35)',
                          color: t.pct != null ? savantInkColor(t.pct) : '#f8fafc',
                        }}
                        title={t.pct != null ? `백분위 ${t.pct} · ${topPercentText(t.pct)}` : '표본 부족'}
                      >
                        {t.pct != null ? t.pct : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>

              {highlights.length > 0 && (
                <div className="pt-1">
                  <p className="text-[11px] font-bold text-amber-200/90 mb-1.5">2026 칭호</p>
                  <div className="flex flex-wrap gap-1.5">
                    {highlights.map((h) => (
                      <span
                        key={h}
                        className="px-2.5 py-1 rounded-full bg-amber-400/15 border border-amber-300/45 text-amber-100 text-xs font-black"
                      >
                        {h}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-[11px] text-ink-3 leading-relaxed">
                ※ 공식 시즌 지표는 규정 충족자, Savant 툴 백분위는 최소{' '}
                {isBatter ? '15타석' : '10아웃'} 이상 표본 기준{isBatter ? ' · 수비안정성은 선발 수비 3경기 이상' : ''}.
                {' '}박스스코어 반영 {boxGames}경기.
              </p>

              {status && (
                <p className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-1.5">
                  {status}
                </p>
              )}
            </div>
          )}
        </div>

        {/* 하단 내비게이션 */}
        <div className="border-t border-line/70 bg-card px-4 py-3 flex items-center gap-2 safe-bottom-padded">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0}
            className="inline-flex items-center justify-center gap-1 px-3 py-2.5 rounded-xl bg-canvas border border-line text-xs font-bold text-slate-200 disabled:opacity-35 disabled:cursor-not-allowed hover:bg-white/[0.05] transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            이전
          </button>

          <span className="flex-1 text-center text-[11px] font-mono text-ink-3 tabular-nums">
            {page + 1} / {PAGE_COUNT}
          </span>

          {page < PAGE_COUNT - 1 ? (
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(PAGE_COUNT - 1, p + 1))}
              className="inline-flex items-center justify-center gap-1 px-4 py-2.5 rounded-xl bg-amber-400 hover:brightness-110 text-canvas text-xs font-black transition"
            >
              다음
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSavePng}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-card-2 hover:bg-white/[0.08] border border-line text-xs font-bold text-slate-200 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                PNG 저장
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center gap-1 px-4 py-2.5 rounded-xl bg-brand hover:brightness-110 text-white text-xs font-black transition"
              >
                <Check className="w-4 h-4" />
                닫기
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
