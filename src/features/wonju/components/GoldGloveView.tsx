import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Calculator,
  ChevronDown,
  ChevronUp,
  History,
  Info,
  LayoutGrid,
  Map as MapIcon,
  Medal
} from 'lucide-react';
import { formatRate } from '../domain';
import {
  GG_LEAGUE_TABS,
  GG_POSITIONS,
  POSITION_META,
  POSITION_WEIGHT_ROWS,
  buildCareerWins,
  buildSeasonTeamSummary,
  isPitcherPosition,
  leagueSeasonYears,
  playerTypeForPosition,
  type CareerWin,
  type GoldGloveCandidate,
  type GoldGloveData,
  type GoldGloveLeagueId
} from '../goldGlove';
import GoldGloveField from './GoldGloveField';
import { getGoldGlove } from '../dataClient';
import { HelpTip, MethodologyDetails, TeamBadge } from './Shared';

import { GoldGloveSkeleton } from './Skeleton';
type Props = {
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
};

// ── 공통 조각 ─────────────────────────────────────────────────────────────────
function PosBadge({ pos, compact = false }: { pos: string; compact?: boolean }) {
  const meta = POSITION_META[pos];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md bg-amber-300/15 border border-amber-300/35 text-amber-200 font-black leading-none whitespace-nowrap ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
      }`}
      title={`${pos} ${meta?.full || ''}`}
    >
      <span className="font-mono">{meta?.label || pos}</span>
      {!compact && <span className="font-bold text-[10px] text-amber-100/80">{meta?.full}</span>}
    </span>
  );
}

function WinBadge({
  win,
  leagueName,
  isCurrentWinner
}: {
  win?: CareerWin;
  leagueName: string;
  isCurrentWinner: boolean;
}) {
  if (!win || win.count <= 0) return null;
  const isFirst = win.count === 1 && isCurrentWinner;
  return (
    <span
      title={`${leagueName} 기준 통산 ${win.count}회 수상`}
      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-extrabold leading-none whitespace-nowrap border ${
        isFirst
          ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
          : 'bg-amber-400/15 border-amber-400/40 text-amber-200'
      }`}
    >
      {isFirst ? '첫 수상' : `🥇 ${win.count}회 수상`}
    </span>
  );
}

function ScoreGauge({
  label,
  pct,
  value,
  tone,
  muted = false
}: {
  label: string;
  pct: number;
  value: number;
  tone: 'gold' | 'teal';
  muted?: boolean;
}) {
  const width = muted ? 0 : Math.max(0, Math.min(100, value));
  const bar =
    tone === 'gold'
      ? 'bg-gradient-to-r from-amber-600 via-amber-400 to-amber-100'
      : 'bg-gradient-to-r from-emerald-600 via-teal-400 to-cyan-200';
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-extrabold text-slate-200 truncate">
          {label} <span className="text-slate-400 font-bold">({pct}%)</span>
        </span>
        <span className="font-mono font-black text-white tabular-nums text-sm">{muted ? '—' : value.toFixed(1)}</span>
      </div>
      <div className="mt-1 h-2.5 rounded-full bg-black/50 border border-white/5 overflow-hidden">
        <div className={`h-full rounded-full ${bar}`} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

function StatBox({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-lg bg-slate-950/55 border border-slate-700/50 px-2 py-1.5 min-w-0">
      <div className="text-[11px] font-bold tracking-wider text-slate-400 leading-none">{label}</div>
      <div
        className={`mt-1 font-mono font-black text-sm sm:text-base tabular-nums leading-none truncate ${
          accent ? 'text-amber-100' : 'text-white'
        }`}
      >
        {value}
      </div>
    </div>
  );
}

function statLineFor(pos: string, c: GoldGloveCandidate): string {
  if (isPitcherPosition(pos)) {
    return `ERA ${(c.era ?? 0).toFixed(2)} · W ${c.w ?? 0} · SO ${c.so ?? 0} · IP ${c.ip ?? '0.0'} · K−BB ${(c.kbb ?? 0).toFixed(1)}%`;
  }
  return `AVG ${formatRate(c.avg ?? 0)} · OPS ${(c.ops ?? 0).toFixed(3)} · HR ${c.hr ?? 0} · RBI ${c.rbi ?? 0} · PA ${c.pa ?? 0}`;
}

// ── 본 뷰 ─────────────────────────────────────────────────────────────────────
export default function GoldGloveView({ onOpenPlayer }: Props) {
  const [data, setData] = useState<GoldGloveData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leagueId, setLeagueId] = useState<GoldGloveLeagueId>('bukwon');
  const [season, setSeason] = useState<string>('2026');
  const [mode, setMode] = useState<'season' | 'history'>('season');
  const [view, setView] = useState<'ground' | 'table'>('ground');
  const [selectedPos, setSelectedPos] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [openYear, setOpenYear] = useState<string | null>('2026');
  const [showAllLeaders, setShowAllLeaders] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const showcaseRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    getGoldGlove()
      .then((d) => {
        if (!alive) return;
        setData(d);
        const latest = d.meta.seasons[0] || '2026';
        setSeason(latest);
        setOpenYear(latest);
      })
      .catch((e) => {
        if (alive) setError(e?.message || '골든글러브 데이터를 불러오지 못했습니다.');
      });
    return () => {
      alive = false;
    };
  }, [reloadNonce]);

  const league = data?.leagues[leagueId] || null;
  const meta = data?.meta || null;

  const career = useMemo(() => (league ? buildCareerWins(league) : null), [league]);

  const historyYears = useMemo(() => {
    if (!league) return [];
    return leagueSeasonYears(league).map((year) => {
      const s = league.seasons[year];
      return { year, season: s, summary: buildSeasonTeamSummary(s) };
    });
  }, [league]);

  const years = meta?.seasons || [];
  const seasonData = league?.seasons[season] || null;
  const seasonSummary = seasonData ? buildSeasonTeamSummary(seasonData) : null;
  const leagueYears = league ? leagueSeasonYears(league) : [];
  const firstLeagueYear = leagueYears[leagueYears.length - 1] || '';
  const leaders = career?.leaders || [];
  const visibleLeaders = showAllLeaders ? leaders.slice(0, 10) : leaders.slice(0, 5);
  const careerById = career?.byId || {};

  // 해당 시즌 10개 포지션 수상자 중 최고 GG-Score (시즌 최고점 · MVP)
  const mvpPos = useMemo(() => {
    if (!seasonData) return null;
    let best: { pos: string; gg: number } | null = null;
    for (const pos of GG_POSITIONS) {
      const w = seasonData.pos[pos]?.[0];
      if (!w) continue;
      if (!best || w.gg > best.gg) best = { pos, gg: w.gg };
    }
    return best?.pos ?? null;
  }, [seasonData]);

  // 진입·리그·시즌·모드 전환 시 선택 포지션 초기화 (기본 미선택)
  useEffect(() => {
    setSelectedPos(null);
  }, [leagueId, season, mode]);

  useEffect(() => {
    if (selectedPos && showcaseRef.current) {
      const id = window.requestAnimationFrame(() => {
        showcaseRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      return () => window.cancelAnimationFrame(id);
    }
  }, [selectedPos]);

  const weights = meta?.weights || {};
  const rules = meta?.rules;
  const params = meta?.params;
  const selKey = `${leagueId}:${season}`;
  const selParams = params
    ? {
        kOff: params.off.kOff[selKey],
        tau: params.off.tau[selKey],
        cPooled: params.off.cPooled,
        rPerE: params.def.rPerE[leagueId]?.pooled,
        kPos: params.def.kPos,
        kEra: params.pit.kEra,
        kFip: params.pit.kFip,
        kKbb: params.pit.kKbb
      }
    : null;

  const leagueTab = GG_LEAGUE_TABS.find((t) => t.id === leagueId) || GG_LEAGUE_TABS[0];
  const leagueName = league?.name || leagueTab.name;
  const division = league?.division || leagueTab.division;

  const heroTitle =
    mode === 'history' ? (
      <>
        <span className="text-amber-200">역대</span> {leagueName} <span className="text-amber-50">골든글러브</span>
      </>
    ) : (
      <>
        <span className="text-amber-300">{season}</span> {leagueName} <span className="text-amber-50">골든글러브</span>
      </>
    );

  const selectedWinner = selectedPos && seasonData ? seasonData.pos[selectedPos]?.[0] || null : null;

  return (
    <>
      {/* ── 시상식 헤더 (나이트 스타디움 · 샴페인 골드) ─────────────────────── */}
      <section className="relative overflow-hidden border-b border-amber-300/20">
        <div className="absolute inset-0 bg-[radial-gradient(115%_95%_at_50%_-20%,rgba(251,191,36,0.22),rgba(6,12,16,0)_56%),linear-gradient(180deg,#0b1420_0%,#0a0f14_58%,#0a0f0d_100%)]" />
        <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[720px] max-w-[130%] h-64 rounded-full bg-amber-300/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/2 -translate-x-1/2 w-[520px] max-w-[120%] h-48 rounded-full bg-emerald-500/10 blur-3xl" />

        <div className="relative max-w-[1240px] mx-auto px-4 pt-3 pb-3 sm:pt-8 sm:pb-9">
          <p className="text-[10px] sm:text-[11px] font-black tracking-[0.26em] text-amber-300/90">
            WONJU.GG · GOLDEN GLOVE AWARDS
          </p>
          <h1 className="mt-1 text-[20px] leading-tight sm:mt-1.5 sm:text-4xl font-black tracking-tight text-white">
            {heroTitle}
          </h1>
          <p className="mt-1 text-[11px] sm:mt-2 sm:text-sm text-slate-300/90 max-w-2xl leading-snug sm:leading-relaxed">
            협회 공식 규정 기반 · 포지션별 시즌 최우수 선수
          </p>
          <div className="mt-3 hidden sm:flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center h-6 px-2 rounded-md bg-amber-300/15 border border-amber-300/35 text-[11px] font-bold text-amber-100">
              🏆 {leagueName} {division}
            </span>
          </div>
        </div>
      </section>

      <main className="flex-1 max-w-[1240px] w-full mx-auto px-3 py-3 sm:px-4 sm:py-6 space-y-3 sm:space-y-4">
        {!data && !error && <GoldGloveSkeleton label="골든글러브 데이터를 불러오는 중..." />}
        {error && (
          <div
            role="alert"
            className="bg-slate-900/70 border border-rose-400/30 rounded-xl p-8 text-center space-y-3"
          >
            <p className="text-sm text-rose-300">골든글러브 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p>
            <button
              type="button"
              data-testid="gg-retry"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex items-center justify-center h-9 px-4 rounded-lg bg-gradient-to-b from-amber-200 to-amber-400 hover:brightness-110 text-slate-950 text-xs font-extrabold transition-all"
            >
              다시 시도
            </button>
          </div>
        )}

        {data && league && meta && (
          <>
            {/* 1) 리그 탭 + 보기 전환 (컴팩트) */}
            <section className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
              <div className="grid grid-cols-2 gap-1.5 bg-slate-950/80 p-1 rounded-xl w-full sm:w-[350px] shrink-0 border border-amber-300/25">
                {GG_LEAGUE_TABS.map((tab) => {
                  const active = leagueId === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-testid={`gg-league-${tab.id}`}
                      aria-pressed={active}
                      onClick={() => setLeagueId(tab.id)}
                      className={`h-9 rounded-lg inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-extrabold transition-all whitespace-nowrap ${
                        active
                          ? 'bg-gradient-to-b from-amber-200 via-amber-300 to-amber-400 text-slate-950 shadow-[0_0_18px_rgba(251,191,36,0.3)]'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <span className="text-sm leading-none">{tab.emoji}</span>
                      <span>{tab.name}</span>
                      <span className={`text-[10px] font-mono font-bold ${active ? 'text-slate-800/80' : 'text-slate-400'}`}>
                        {tab.division}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-1.5 bg-slate-950/80 p-1 rounded-xl w-full sm:w-[330px] shrink-0 sm:ml-auto border border-slate-700/60">
                <button
                  type="button"
                  data-testid="gg-mode-season"
                  aria-pressed={mode === 'season'}
                  onClick={() => setMode('season')}
                  className={`h-8 rounded-lg text-xs sm:text-[13px] font-extrabold transition-colors whitespace-nowrap ${
                    mode === 'season'
                      ? 'bg-slate-700 text-amber-100 ring-1 ring-amber-300/35'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  시즌별 수상자
                </button>
                <button
                  type="button"
                  data-testid="gg-mode-history"
                  aria-pressed={mode === 'history'}
                  onClick={() => setMode('history')}
                  className={`h-8 rounded-lg text-xs sm:text-[13px] font-extrabold transition-colors whitespace-nowrap ${
                    mode === 'history'
                      ? 'bg-slate-700 text-amber-100 ring-1 ring-amber-300/35'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  연도별 수상 기록
                </button>
              </div>
            </section>

            {/* 2) 시즌별 수상자 — 시즌 연도 + 그라운드/표 토글 (컴팩트 1줄) */}
            {mode === 'season' && (
              <>
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1">
                    {years.map((y) => {
                      const hasData = Boolean(league.seasons[y]);
                      const active = season === y;
                      return (
                        <button
                          key={y}
                          type="button"
                          data-testid={`gg-season-${y}`}
                          onClick={() => setSeason(y)}
                          title={hasData ? `${y}시즌 ${league.name}` : `${y}시즌 ${league.name} 기록 없음`}
                          className={`shrink-0 h-8 px-2.5 rounded-lg text-xs font-mono font-bold tabular-nums transition-colors ${
                            active
                              ? 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 shadow'
                              : hasData
                              ? 'bg-slate-900/80 text-slate-300 border border-slate-700/60 hover:text-white hover:border-amber-300/40'
                              : 'bg-slate-900/40 text-slate-600 border border-slate-800/60'
                          }`}
                        >
                          {y}
                        </button>
                      );
                    })}
                  </div>
                  <div className="inline-flex bg-slate-950/80 border border-slate-700/60 rounded-lg p-0.5 shrink-0">
                    <button
                      type="button"
                      data-testid="gg-view-ground"
                      aria-pressed={view === 'ground'}
                      onClick={() => setView('ground')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors ${
                        view === 'ground'
                          ? 'bg-amber-300 text-slate-950 shadow-[0_0_12px_rgba(251,191,36,0.28)]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <MapIcon className="w-3 h-3" />
                      그라운드
                    </button>
                    <button
                      type="button"
                      data-testid="gg-view-table"
                      aria-pressed={view === 'table'}
                      onClick={() => setView('table')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors ${
                        view === 'table'
                          ? 'bg-amber-300 text-slate-950 shadow-[0_0_12px_rgba(251,191,36,0.28)]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <LayoutGrid className="w-3 h-3" />
                      포지션 표
                    </button>
                  </div>
                </div>

                {seasonData && seasonSummary ? (
                  <>
                    <h2 className="sr-only">
                      {season} {league.name} 포지션별 골든글러브 수상자
                    </h2>

                    {/* 그라운드 뷰: 9개 수비 포지션 + DH 수상자 1명씩 */}
                    {view === 'ground' && (
                      <GoldGloveField
                        seasonData={seasonData}
                        careerById={careerById}
                        selectedPos={selectedPos}
                        mvpPos={mvpPos}
                        onSelectPos={(pos) => setSelectedPos((prev) => (prev === pos ? null : pos))}
                        onOpenPlayer={onOpenPlayer}
                      />
                    )}

                    {/* 포지션 표 뷰: 10명 수상자 깔끔 리스트 */}
                    {view === 'table' && (
                      <ul
                        data-testid="gg-winner-list"
                        className="rounded-2xl border border-amber-300/25 bg-slate-950/70 divide-y divide-white/5 overflow-hidden"
                      >
                        {GG_POSITIONS.map((pos) => {
                          const w = seasonData.pos[pos]?.[0];
                          const metaPos = POSITION_META[pos];
                          const isSelected = selectedPos === pos;
                          if (!w) {
                            return (
                              <li
                                key={pos}
                                data-testid={`gg-winner-row-${pos}`}
                                className="px-3 py-2.5 flex items-center gap-2.5 text-[11px] text-slate-400"
                              >
                                <PosBadge pos={pos} />
                                <span>자격 충족자 없음 — 협회 규정타석·규정이닝을 채운 선수가 없습니다.</span>
                              </li>
                            );
                          }
                          const win = careerById[w.id];
                          const isMvp = mvpPos === pos;
                          const multiChamp = (win?.count || 1) >= 3;
                          return (
                            <li key={pos} data-testid={`gg-winner-row-${pos}`}>
                              <div
                                role="button"
                                tabIndex={0}
                                aria-pressed={isSelected}
                                aria-label={`${metaPos?.full || pos} 수상자 ${w.n} 상세 보기`}
                                onClick={() => setSelectedPos(isSelected ? null : pos)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setSelectedPos(isSelected ? null : pos);
                                  }
                                }}
                                className={`cursor-pointer px-3 py-2.5 flex items-center gap-2.5 transition-colors ${
                                  isSelected
                                    ? 'bg-amber-300/[0.09] shadow-[inset_2px_0_0_0_rgba(252,211,77,0.9)]'
                                    : multiChamp
                                    ? 'bg-amber-300/[0.03] hover:bg-white/[0.04] shadow-[inset_2px_0_0_0_rgba(252,211,77,0.35)]'
                                    : 'hover:bg-white/[0.04]'
                                }`}
                              >
                                <PosBadge pos={pos} />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <button
                                      type="button"
                                      data-testid={`gg-winner-player-${pos}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onOpenPlayer(w.id, playerTypeForPosition(pos));
                                      }}
                                      className="text-sm font-black text-white hover:text-amber-200 transition-colors inline-flex items-center gap-0.5 min-w-0 max-w-full cursor-pointer"
                                      title={`${w.n} 선수 도감 보기`}
                                    >
                                      <span className="truncate">{w.n}</span>
                                      <ArrowUpRight className="w-3 h-3 shrink-0 text-slate-400" />
                                    </button>
                                    {isMvp && (
                                      <span
                                        title="시즌 최고 GG-Score"
                                        className="inline-flex items-center px-1.5 py-0.5 rounded bg-gradient-to-r from-amber-200 to-amber-400 text-slate-950 text-[11px] font-black leading-none whitespace-nowrap"
                                      >
                                        👑 시즌 최고점
                                      </span>
                                    )}
                                    <WinBadge win={win} leagueName={league.name} isCurrentWinner />
                                    {multiChamp && (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-300/10 border border-amber-300/30 text-amber-200/90 text-[11px] font-bold leading-none whitespace-nowrap">
                                        명예 다관왕
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-1 flex items-center gap-1.5 flex-wrap min-w-0">
                                    <TeamBadge team={w.t} />
                                    <span className="text-[10.5px] font-mono text-slate-300 tabular-nums">
                                      {statLineFor(pos, w)}
                                    </span>
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="font-mono text-lg sm:text-xl font-black text-amber-100 tabular-nums leading-none">
                                    {w.gg.toFixed(1)}
                                  </div>
                                  <div className="text-[11px] font-bold text-slate-400 leading-none mt-0.5">GG-SCORE</div>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {/* 선택 포지션 수상자 단일 쇼케이스 카드 (TOP3·2위·3위 없음) */}
                    {selectedPos && selectedWinner && (() => {
                      const w = selectedWinner;
                      const isP = isPitcherPosition(selectedPos);
                      const isDh = selectedPos === 'DH';
                      const wOffPct = Math.round((weights[selectedPos]?.off ?? 0) * 100);
                      const wDefPct = Math.round((weights[selectedPos]?.def ?? 0) * 100);
                      const win = careerById[w.id];
                      const isMvp = mvpPos === selectedPos;
                      const multiChamp = (win?.count || 1) >= 3;
                      return (
                        <section
                          ref={showcaseRef}
                          id="gg-showcase"
                          data-testid="gg-showcase"
                          className="relative overflow-hidden rounded-2xl border border-amber-300/35 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-950 p-3 sm:p-5 space-y-3 shadow-[0_10px_40px_rgba(0,0,0,0.45)] scroll-mt-2"
                        >
                          <div className="pointer-events-none absolute inset-x-0 -top-24 h-48 bg-[radial-gradient(60%_100%_at_50%_100%,rgba(251,191,36,0.18),rgba(0,0,0,0))]" />

                          <div className="relative flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-[10px] font-black tracking-[0.22em] text-amber-300/90">
                                POSITION AWARD · {season} {league.name}
                              </p>
                              <h2 className="mt-0.5 text-base sm:text-xl font-black text-white truncate">
                                <span className="text-amber-300">{POSITION_META[selectedPos]?.full}</span>{' '}
                                <span className="text-amber-50">골든글러브 수상자</span>
                              </h2>
                            </div>
                            <button
                              type="button"
                              onClick={() => setSelectedPos(null)}
                              className="shrink-0 h-7 px-2.5 rounded-lg bg-slate-800 border border-slate-600/60 text-[11px] font-bold text-slate-300 hover:text-white transition-colors"
                            >
                              닫기 ×
                            </button>
                          </div>

                          <div className="relative grid grid-cols-1 md:grid-cols-[1.15fr_1fr] gap-3 md:gap-5">
                            {/* 좌: 수상자 정보 */}
                            <div className="rounded-xl border border-amber-300/35 bg-gradient-to-br from-amber-200/[0.08] via-slate-900/40 to-slate-950/60 p-3 sm:p-4 space-y-2.5 min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <PosBadge pos={selectedPos} />
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-300/15 border border-amber-300/40 text-amber-200 text-[10px] font-extrabold leading-none whitespace-nowrap">
                                  🥇 수상
                                </span>
                                {isMvp && (
                                  <span
                                    data-testid="gg-showcase-mvp"
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-gradient-to-r from-amber-200 to-amber-400 text-slate-950 text-[10px] font-black leading-none whitespace-nowrap shadow-[0_0_14px_rgba(251,191,36,0.35)]"
                                  >
                                    👑 시즌 최고점
                                  </span>
                                )}
                                {multiChamp && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-amber-300/10 border border-amber-300/35 text-amber-200/90 text-[10px] font-bold leading-none whitespace-nowrap">
                                    명예 다관왕
                                  </span>
                                )}
                                <WinBadge win={win} leagueName={league.name} isCurrentWinner />
                              </div>

                              <div className="min-w-0">
                                <button
                                  type="button"
                                  data-testid="gg-showcase-name"
                                  onClick={() => onOpenPlayer(w.id, playerTypeForPosition(selectedPos))}
                                  className="text-2xl sm:text-4xl font-black text-white hover:text-amber-200 transition-colors inline-flex items-center gap-1 min-w-0 max-w-full cursor-pointer"
                                  title={`${w.n} 선수 도감 보기`}
                                >
                                  <span className="truncate">{w.n}</span>
                                  <ArrowUpRight className="w-4 h-4 sm:w-5 sm:h-5 shrink-0 text-slate-400" />
                                </button>
                                <div className="mt-1.5">
                                  <TeamBadge team={w.t} />
                                </div>
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                                {isP ? (
                                  <>
                                    <StatBox label="ERA (7이닝)" value={(w.era ?? 0).toFixed(2)} accent />
                                    <StatBox label="승리" value={String(w.w ?? 0)} />
                                    <StatBox label="탈삼진" value={String(w.so ?? 0)} />
                                    <StatBox label="이닝" value={w.ip ?? '0.0'} />
                                  </>
                                ) : (
                                  <>
                                    <StatBox label="타율" value={formatRate(w.avg ?? 0)} accent />
                                    <StatBox label="OPS" value={(w.ops ?? 0).toFixed(3)} accent />
                                    <StatBox label="홈런" value={String(w.hr ?? 0)} />
                                    <StatBox label="타점" value={String(w.rbi ?? 0)} />
                                  </>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-400 tabular-nums">
                                {isP ? (
                                  <>
                                    <span>FIP {(w.fip ?? 0).toFixed(2)}</span>
                                    <span>K−BB% {(w.kbb ?? 0).toFixed(1)}%</span>
                                    <span>등판 {w.g ?? 0}경기</span>
                                  </>
                                ) : (
                                  <>
                                    <span>타석 {w.pa ?? 0}</span>
                                    <span>경기 {w.g ?? 0}</span>
                                    <span>도루 {w.sb ?? 0}</span>
                                  </>
                                )}
                                <span>포지션 선발 {w.st}경기</span>
                                <span>추정 실책 {w.e}</span>
                                <span>타구 기회 {w.ch}</span>
                              </div>
                            </div>

                            {/* 우: 큰 GG-Score + 공격/수비 게이지 + 도감 버튼 */}
                            <div className="rounded-xl border border-slate-700/60 bg-slate-950/60 p-3 sm:p-4 flex flex-col gap-3 min-w-0">
                              <div className="flex items-end justify-between gap-2">
                                <div>
                                  <div className="text-[10px] font-black tracking-[0.22em] text-amber-300/80">GG-SCORE</div>
                                  <div
                                    data-testid="gg-showcase-score"
                                    className="font-mono font-black leading-none tabular-nums text-4xl sm:text-6xl text-transparent bg-clip-text bg-gradient-to-b from-amber-50 via-amber-200 to-amber-400"
                                  >
                                    {w.gg.toFixed(1)}
                                  </div>
                                </div>
                                <span className="text-[10px] text-slate-400 text-right leading-snug shrink-0">
                                  0~100 스케일
                                  <br />50 = 규정 후보 평균
                                </span>
                              </div>

                              <div className="space-y-2.5">
                                <ScoreGauge
                                  label={isP ? '투구' : '공격'}
                                  pct={wOffPct}
                                  value={w.off}
                                  tone="gold"
                                />
                                <ScoreGauge
                                  label={isDh ? '수비 — DH는 공격 100%' : '수비'}
                                  pct={wDefPct}
                                  value={w.def}
                                  tone="teal"
                                  muted={isDh}
                                />
                              </div>

                              <button
                                type="button"
                                data-testid="gg-showcase-profile"
                                onClick={() => onOpenPlayer(w.id, playerTypeForPosition(selectedPos))}
                                className="mt-auto inline-flex items-center justify-center gap-1 h-10 rounded-lg bg-gradient-to-b from-amber-200 to-amber-400 hover:brightness-110 text-slate-950 text-xs sm:text-sm font-extrabold transition-all whitespace-nowrap shadow-[0_0_18px_rgba(251,191,36,0.22)]"
                              >
                                선수 도감 보기 →
                              </button>
                            </div>
                          </div>

                          {/* 2위 · 3위 경쟁 후보 — 포지션을 탭해 쇼케이스가 열렸을 때만 수상자 카드 바로 아래 표시 */}
                          {(() => {
                            const runnersUp = (seasonData.pos[selectedPos] || []).slice(1, 3);
                            if (runnersUp.length === 0) return null;
                            const rankMeta = [
                              { label: '2위', emoji: '🥈', cls: 'bg-slate-300/10 border-slate-300/40 text-slate-200' },
                              { label: '3위', emoji: '🥉', cls: 'bg-amber-600/10 border-amber-500/40 text-amber-200' }
                            ];
                            return (
                              <div
                                data-testid="gg-runners-up"
                                className="relative rounded-xl border border-slate-700/60 bg-slate-950/55 overflow-hidden"
                              >
                                <div className="px-3 py-1.5 border-b border-white/5 text-[10px] font-black tracking-[0.18em] text-slate-400">
                                  2위 · 3위 경쟁 후보
                                </div>
                                <ul className="divide-y divide-white/5">
                                  {runnersUp.map((c, i) => (
                                    <li
                                      key={c.id}
                                      data-testid={`gg-runner-${i + 2}`}
                                      className="flex items-center gap-2 px-3 py-2 min-w-0"
                                    >
                                      <span
                                        className={`shrink-0 inline-flex items-center justify-center h-6 px-1.5 rounded-md border text-[11px] font-black leading-none whitespace-nowrap ${rankMeta[i].cls}`}
                                      >
                                        {rankMeta[i].emoji} {rankMeta[i].label}
                                      </span>
                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <button
                                            type="button"
                                            onClick={() => onOpenPlayer(c.id, playerTypeForPosition(selectedPos))}
                                            className="text-xs sm:text-sm font-black text-white hover:text-amber-200 transition-colors inline-flex items-center gap-0.5 min-w-0 cursor-pointer"
                                            title={`${c.n} 선수 도감 보기`}
                                          >
                                            <span className="truncate">{c.n}</span>
                                            <ArrowUpRight className="w-3 h-3 shrink-0 text-slate-400" />
                                          </button>
                                          <TeamBadge team={c.t} />
                                        </div>
                                        <div className="mt-0.5 text-[10px] font-mono text-slate-400 tabular-nums truncate">
                                          {statLineFor(selectedPos, c)}
                                        </div>
                                      </div>
                                      <span className="shrink-0 font-mono text-sm sm:text-base font-black text-amber-100 tabular-nums">
                                        {c.gg.toFixed(1)}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            );
                          })()}

                          <p className="relative text-[10.5px] text-slate-400 leading-relaxed">
                            공격(투구)·수비 점수는 각각 0~100 (50 = 해당 포지션 규정 충족 후보 평균). 수비 EDRS 는 박스스코어
                            실책출루(ROE)를 그 경기 선발 수비수에게 귀속한 추정치라 대수비 교체 시 오차가 생길 수 있습니다.
                          </p>
                        </section>
                      );
                    })()}

                    {/* 그라운드 아래 — 시즌 요약 · GG-Score/EDRS 안내 · 채점 기준 (접이식 1개) */}
                    <section className="bg-slate-900/70 rounded-xl border border-amber-300/20 overflow-hidden">
                      <button
                        type="button"
                        data-testid="gg-guide-toggle"
                        aria-expanded={guideOpen}
                        onClick={() => setGuideOpen((v) => !v)}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-white/[0.02] transition-colors"
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-white min-w-0">
                          <Calculator className="w-4 h-4 text-amber-300 shrink-0" />
                          <span className="truncate">{season} 시즌 요약 · 채점 기준 한눈에 보기</span>
                          <span className="hidden md:inline text-[11px] font-normal text-slate-400 truncate">
                            협회 규정 · 포지션별 공·수 가중치 · Empirical Bayes + EDRS
                          </span>
                        </span>
                        {guideOpen ? (
                          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                      </button>

                      {guideOpen && (
                        <div data-testid="gg-guide-panel" className="px-3 pb-3 pt-3 border-t border-slate-700/50 space-y-2.5">
                          {/* 시즌 요약 */}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">
                        <span className="text-sm font-black text-white">
                          {season} {league.name}{' '}
                          <span className="text-[11px] font-extrabold text-amber-300">{league.division}</span>
                        </span>
                        <span>
                          정식경기 <b className="text-amber-100 tabular-nums">{seasonData.games}</b>
                        </span>
                        <span>
                          참가팀 <b className="text-amber-100 tabular-nums">{seasonData.teams}</b>
                        </span>
                        <span>
                          규정타석 <b className="text-amber-100 tabular-nums">{seasonData.qualifiedBatters}</b>명
                        </span>
                        <span>
                          규정이닝 <b className="text-amber-100 tabular-nums">{seasonData.qualifiedPitchers}</b>명
                        </span>
                        <span>
                          수상 팀 <b className="text-amber-100 tabular-nums">{seasonSummary.teamCounts.length}</b>개 · 수상{' '}
                          <b className="text-amber-100 tabular-nums">{seasonSummary.awardPositions}</b>개 포지션
                        </span>
                        {seasonSummary.topTeam && (
                          <span>
                            최다 배출{' '}
                            <b className="text-amber-200">
                              {seasonSummary.topTeam.team} ({seasonSummary.topTeam.count}명)
                            </b>
                          </span>
                        )}
                        {seasonData.divisions.length > 1 && <span>세부 리그: {seasonData.divisions.join(' · ')}</span>}
                          </div>

                          {/* GG-Score · EDRS 한줄 용어 안내 */}
                          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-400 leading-snug">
                <span className="inline-flex items-center gap-1 font-bold text-amber-200/90">
                  GG-Score
                  <HelpTip
                    text="GG-Score(골든글러브 점수)는 공격(투수는 투구) 점수와 수비 점수를 포지션별 가중치로 합친 0~100점 종합 점수입니다. 높을수록 좋습니다."
                    label="GG-Score 설명"
                    align="left"
                  />
                  <span className="font-normal text-slate-400">= 골든글러브 종합 점수(공격·수비 100점 만점)</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="font-bold text-slate-300">EDRS</span>
                  <HelpTip
                    text="EDRS(기대실점 방지)는 그 선수의 수비 덕분에 팀이 아낀 기대 실점입니다. 실책률과 타구 기회를 포지션 평균과 비교하며 높을수록 수비가 좋습니다."
                    label="EDRS 수비 지표 설명"
                    align="left"
                  />
                  <span>= 수비 기대실점 방지</span>
                </span>
                          </p>

                          {/* 범례 상세 — 화면엔 1줄 요약만, 설명은 여기 접이식 패널에 수납 */}
                          <div
                            data-testid="gg-legend-detail"
                            className="rounded-lg bg-slate-950/50 border border-slate-700/50 px-3 py-2 space-y-1 text-[11px] text-slate-400 leading-snug"
                          >
                            <div className="text-[11px] font-extrabold text-slate-200">화면 표시 읽는 법</div>
                            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 list-disc pl-4">
                              <li>
                                <b className="text-amber-200">GG</b> = 골든글러브 종합 점수(공격·수비 100점 만점)
                                <HelpTip
                                  text="GG-Score(골든글러브 점수)는 공격(투수는 투구) 점수와 수비 점수(EDRS)를 포지션별 가중치로 합친 0~100점 종합 점수입니다. 높을수록 좋습니다."
                                  label="GG-Score 설명"
                                  align="left"
                                />
                              </li>
                              <li><b className="text-amber-200">👑 최고점</b> = 시즌 10포지션 최고 GG-Score</li>
                              <li><b className="text-amber-200">🥇 N회</b> = 해당 리그 통산 N회 수상</li>
                              <li><b className="text-emerald-300">NEW</b> = 첫 수상</li>
                              <li>앰버 광택 테두리 = 명예 다관왕(3회 이상)</li>
                              <li>
                                수상자 칩을 누르면 아래에 상세 카드가 열려요 · 그라운드·표에서 포지션을 탭하면 수상자 상세 성적을
                                볼 수 있어요
                              </li>
                            </ul>
                          </div>

                          <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
                            <div className="rounded-lg bg-slate-950/60 border border-slate-700/50 p-3 space-y-1.5 min-w-0">
                              <h3 className="text-xs font-extrabold text-amber-200">
                                ① 원주시야구소프트볼협회 {(rules?.revision || '').replace(/-/g, '.')} 개정 규정
                              </h3>
                              <ul className="text-[11px] leading-relaxed text-slate-300 space-y-1 list-disc pl-4">
                                <li>
                                  <b className="text-slate-100">규정타석</b> = 해당 시즌 팀 정식경기 수 ×{' '}
                                  {rules?.qualifiedMultiplier ?? 2} (2026시즌 예: 14경기 팀 → 28타석)
                                </li>
                                <li>
                                  <b className="text-slate-100">규정이닝</b> = 팀 정식경기 수 ×{' '}
                                  {rules?.qualifiedMultiplier ?? 2}이닝 AND 등판 ≥ 팀 경기 수의{' '}
                                  {rules?.eraMinAppearanceRatio ?? 0.5}(버림) · 제10조 4항 ③
                                </li>
                                <li>
                                  <b className="text-slate-100">리그 경기만 산정</b>: 2010시즌·몰수/0행 경기 제외, 북원리그·영서리그 각
                                  리그 내 경기만
                                </li>
                                <li>
                                  <b className="text-slate-100">주 포지션 1개만 인정</b>: 해당 포지션 선발 출전 최다(동률이면 GG-Score
                                  높은 곳) · 최소 3회(DH 2회) 선발
                                </li>
                                <li>
                                  <b className="text-slate-100">GG-Score 동률</b>: 타자 타석→타수→경기, 투수 아웃→승→탈삼진 순
                                </li>
                              </ul>
                            </div>

                            <div className="rounded-lg bg-slate-950/60 border border-slate-700/50 p-3 space-y-1.5 min-w-0">
                              <h3 className="text-xs font-extrabold text-amber-200">② 포지션별 공·수 비중</h3>
                              <div className="rounded-md overflow-hidden border border-slate-700/50">
                                <div className="grid grid-cols-[1fr_58px_58px] bg-black/30 text-[10px] font-bold text-slate-400 px-2 py-1">
                                  <span>포지션</span>
                                  <span className="text-right">공격(투구)</span>
                                  <span className="text-right">수비</span>
                                </div>
                                {POSITION_WEIGHT_ROWS.map((row) => {
                                  const wFromData =
                                    row.key === 'OF1B'
                                      ? weights['1B'] || { off: row.off / 100, def: row.def / 100 }
                                      : row.key === 'INFC'
                                      ? weights['SS'] || { off: row.off / 100, def: row.def / 100 }
                                      : weights[row.key] || { off: row.off / 100, def: row.def / 100 };
                                  const offPct = Math.round(wFromData.off * 100);
                                  const defPct = Math.round(wFromData.def * 100);
                                  return (
                                    <div
                                      key={row.key}
                                      className="grid grid-cols-[1fr_58px_58px] px-2 py-1 text-[11px] border-t border-slate-700/40"
                                    >
                                      <span className="font-bold text-slate-100 truncate">{row.label}</span>
                                      <span className="text-right font-mono font-bold text-amber-200 tabular-nums">{offPct}%</span>
                                      <span className="text-right font-mono font-bold text-emerald-300 tabular-nums">{defPct}%</span>
                                    </div>
                                  );
                                })}
                              </div>
                              <p className="text-[11px] leading-relaxed text-slate-300">
                                지명타자는 방망이 100%, 1루·외야는 공격 70 : 수비 30, 포수·내야는 수비 비중을 높여 60 : 40, 투수는 투구
                                85 : 수비 안정성 15 비중으로 합산해요.
                              </p>
                            </div>

                            <div className="rounded-lg bg-slate-950/60 border border-slate-700/50 p-3 space-y-1.5 min-w-0">
                              <h3 className="text-xs font-extrabold text-amber-200">③ 점수 계산 — Empirical Bayes + EDRS</h3>
                              <ul className="text-[11px] leading-relaxed text-slate-300 space-y-1 list-disc pl-4">
                                <li>
                                  <b className="text-slate-100">공격</b>: 시즌·리그 평균 대비 OPS(출루율·장타율 비율)를{' '}
                                  <b className="text-slate-100">EB 수축</b>으로 보정 — 타석이 적은 소표본은 리그 평균 쪽으로 당겨
                                  과대평가를 막고, 실제 뛴 타석만큼의 누적 가치도 함께 반영해요.
                                </li>
                                <li>
                                  <b className="text-slate-100">수비</b>: 박스스코어 실책출루(ROE)를 그 경기 선발 수비수에게 귀속해 포지션별
                                  추정 실책률을 Gamma-Poisson EB 로 수축하고, 실책 1개당 실점(R_per_E)을 곱한{' '}
                                  <b className="text-slate-100">EDRS(기대실점 방지)</b>로 환산해요.
                                </li>
                                <li>
                                  <b className="text-slate-100">투수</b>: ERA(7이닝)·FIP·K−BB% 를 각각 EB 수축해 표준화한 값 + 이닝 소화
                                  기여(아웃 수)를 합산해요.
                                </li>
                                <li>
                                  모든 점수는 <b className="text-slate-100">0~100</b> (50 = 해당 포지션 규정 충족 후보 평균),{' '}
                                  <b className="text-slate-100">GG-Score = 공격(투구) 점수 × 가중치 + 수비 점수 × 가중치</b>예요.
                                </li>
                              </ul>
                            </div>
                          </div>
                        </div>
                      )}
                    </section>
                  </>
                ) : (
                  /* 해당 리그에 이 시즌 기록이 없는 경우 */
                  <section
                    data-testid="gg-empty-season"
                    className="bg-slate-900/70 rounded-xl border border-slate-700/60 p-8 text-center space-y-1.5"
                  >
                    <p className="text-sm font-extrabold text-white">
                      {season}시즌 {league.name} 골든글러브 기록이 없습니다
                    </p>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {league.name}는 {firstLeagueYear}시즌부터 공식 시즌표가 확인됩니다.{' '}
                      {season === '2011' ? '2011시즌은 북원리그와 별도로 ‘토요리그’가 운영되어 영서리그 기록이 없습니다. ' : ''}
                      다른 시즌을 선택하거나 위에서 다른 리그 탭을 눌러 주세요.
                    </p>
                  </section>
                )}
              </>
            )}

            {/* 3) 연도별 수상 기록 */}
            {mode === 'history' && (
              <div className="space-y-4">
                {/* 역대 최다 수상 */}
                <section className="relative overflow-hidden bg-slate-900/70 rounded-2xl border border-amber-300/25 p-3 sm:p-4 space-y-2.5">
                  <div className="pointer-events-none absolute inset-x-0 -top-24 h-40 bg-[radial-gradient(55%_100%_at_50%_100%,rgba(251,191,36,0.12),rgba(0,0,0,0))]" />
                  <div className="relative flex items-center justify-between gap-2 flex-wrap">
                    <h2 className="text-sm sm:text-base font-extrabold text-white inline-flex items-center gap-1.5">
                      <Medal className="w-4 h-4 text-amber-300 shrink-0" />
                      {league.name} 역대 최다 수상 선수
                      <span className="text-[11px] font-semibold text-slate-400">({league.division} · 리그 기준 통산)</span>
                    </h2>
                    <span className="text-[11px] text-slate-400">
                      {Object.keys(careerById).length}명 수상 · 총 {leaders.reduce((s, l) => s + l.count, 0)}회
                    </span>
                  </div>

                  {leaders.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">수상 기록이 없습니다.</p>
                  ) : (
                    <ol className="relative space-y-1.5" data-testid="gg-leaders-list">
                      {visibleLeaders.map((l, i) => {
                        const firstPos = l.titles[0]?.pos || 'DH';
                        const multiChamp = l.count >= 3;
                        return (
                          <li
                            key={l.id}
                            data-testid={`gg-leader-${i + 1}`}
                            className={`rounded-xl border p-2.5 space-y-1.5 ${
                              i === 0
                                ? 'border-amber-300/50 bg-gradient-to-r from-amber-300/[0.10] to-slate-950/40'
                                : multiChamp
                                ? 'border-amber-300/30 bg-amber-300/[0.03]'
                                : 'border-slate-700/60 bg-slate-950/40'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={`inline-flex w-6 h-6 items-center justify-center rounded-md text-[12px] font-black shrink-0 ${
                                    i === 0
                                      ? 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950'
                                      : i < 3
                                      ? 'bg-amber-300/15 text-amber-200 border border-amber-300/35'
                                      : 'bg-slate-800 text-slate-300 border border-slate-700/60'
                                  }`}
                                >
                                  {i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onOpenPlayer(l.id, playerTypeForPosition(firstPos))}
                                  className="text-sm font-black text-white hover:text-amber-200 transition-colors inline-flex items-center gap-0.5 min-w-0 cursor-pointer"
                                  title={`${l.name} 선수 도감 보기`}
                                >
                                  <span className="truncate">{l.name}</span>
                                  <ArrowUpRight className="w-3 h-3 shrink-0 text-slate-400" />
                                </button>
                                <TeamBadge team={l.team} />
                              </div>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-300/15 border border-amber-300/40 text-[11px] font-extrabold text-amber-100 whitespace-nowrap shrink-0">
                                🥇 {l.count}회 수상
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {l.titles.map((t) => (
                                <span
                                  key={`${t.year}-${t.pos}`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900/80 border border-slate-700/60 text-[10px] font-mono text-slate-300 leading-none"
                                >
                                  <span className="text-slate-100 font-bold tabular-nums">{t.year}</span>
                                  <span className="text-amber-200 font-bold">{POSITION_META[t.pos]?.label || t.pos}</span>
                                  <span className="text-slate-400">{POSITION_META[t.pos]?.full || ''}</span>
                                </span>
                              ))}
                              {multiChamp && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-300/10 border border-amber-300/30 text-[10px] font-bold text-amber-200/90 leading-none">
                                  명예 다관왕
                                </span>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  )}

                  {leaders.length > 5 && (
                    <button
                      type="button"
                      onClick={() => setShowAllLeaders((v) => !v)}
                      className="relative w-full h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-[11px] font-bold text-slate-300 hover:text-white transition-colors"
                    >
                      {showAllLeaders ? '접기' : `더 보기 (TOP ${Math.min(10, leaders.length)})`}
                    </button>
                  )}
                </section>

                {/* 연도별 수상자 아카이브 */}
                <section className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h2 className="text-sm sm:text-base font-extrabold text-white inline-flex items-center gap-1.5">
                      <History className="w-4 h-4 text-amber-300 shrink-0" />
                      연도별 골든글러브 수상자
                      <span className="text-[11px] font-semibold text-slate-400">({league.name})</span>
                    </h2>
                    <span className="text-[11px] text-slate-400">
                      선수명을 누르면 선수 도감으로 이동 · 수상 횟수는 {league.name} 기준 통산
                    </span>
                  </div>

                  <div className="space-y-2">
                    {historyYears.map(({ year, season: s }) => {
                      const open = openYear === year;
                      // 연도별 최고 GG-Score (👑)
                      let yearMvp: { pos: string; gg: number } | null = null;
                      for (const pos of GG_POSITIONS) {
                        const w = s.pos[pos]?.[0];
                        if (!w) continue;
                        if (!yearMvp || w.gg > yearMvp.gg) yearMvp = { pos, gg: w.gg };
                      }
                      const yearSummary = buildSeasonTeamSummary(s);
                      return (
                        <div
                          key={year}
                          className="bg-slate-900/70 rounded-xl border border-slate-700/60 overflow-hidden"
                        >
                          <button
                            type="button"
                            data-testid={`gg-history-row-${year}`}
                            aria-expanded={open}
                            onClick={() => setOpenYear(open ? null : year)}
                            className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-white/[0.03] transition-colors"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-black text-amber-100 font-mono tabular-nums shrink-0">
                                {year}
                              </span>
                              <span className="text-[11px] text-slate-400 leading-snug break-keep">
                                {yearSummary.awardPositions}개 포지션
                                {yearSummary.topTeam
                                  ? ` · 최다 배출 ${yearSummary.topTeam.team} (${yearSummary.topTeam.count}명)`
                                  : ''}
                              </span>
                            </span>
                            {open ? (
                              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                          </button>

                          {open && (
                            <div className="px-2.5 pb-2.5 pt-0.5 border-t border-slate-700/50">
                              <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5">
                                {GG_POSITIONS.map((pos) => {
                                  const w = s.pos[pos]?.[0];
                                  if (!w) {
                                    return (
                                      <div
                                        key={pos}
                                        className="rounded-lg border border-dashed border-slate-700/60 p-2 text-[10.5px] text-slate-400 flex items-center"
                                      >
                                        {POSITION_META[pos]?.label} · 자격 충족자 없음
                                      </div>
                                    );
                                  }
                                  const win = careerById[w.id];
                                  const isMvp = yearMvp?.pos === pos;
                                  const multiChamp = (win?.count || 1) >= 3;
                                  return (
                                    <div
                                      key={pos}
                                      data-testid={`gg-history-${year}-${pos}`}
                                      className={`rounded-lg border p-2 min-w-0 ${
                                        isMvp
                                          ? 'border-amber-300/55 bg-amber-300/[0.06]'
                                          : multiChamp
                                          ? 'border-amber-300/30 bg-amber-300/[0.03]'
                                          : 'border-slate-700/60 bg-slate-950/50'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <PosBadge pos={pos} compact />
                                        <span className="font-mono text-[11px] font-black text-amber-100 tabular-nums whitespace-nowrap">
                                          {isMvp && <span title="연도 최고 GG-Score">👑 </span>}
                                          {w.gg.toFixed(1)}
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => onOpenPlayer(w.id, playerTypeForPosition(pos))}
                                        className="mt-1 block w-full text-left text-[12px] font-black text-white hover:text-amber-200 transition-colors truncate cursor-pointer"
                                        title={`${w.n} 선수 도감 보기`}
                                      >
                                        {w.n}
                                      </button>
                                      <div className="text-[10px] text-slate-400 truncate" title={w.t}>
                                        {w.t}
                                      </div>
                                      <div className="mt-1 flex items-center gap-1 min-w-0">
                                        <WinBadge win={win} leagueName={league.name} isCurrentWinner />
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    {league.name}는 {firstLeagueYear}시즌부터 공식 기록이 있습니다. 2010시즌은 공식 시즌표가 없어 제외했고,
                    2011시즌 별도 운영된 ‘토요리그’는 북원·영서 어느 리그에도 속하지 않아 두 리그 산정에서 제외했습니다.
                  </p>
                </section>
              </div>
            )}

            {/* 4) 상세 방법론 (<details>) */}
            <MethodologyDetails
              summary="GG-Score 산정 방법론 자세히 (수리통계 공식 · 파라미터 · 한계)"
              className="bg-slate-900/70 border-amber-300/20"
            >
              <div className="space-y-2.5">
                <div className="rounded-lg bg-amber-400/[0.07] border border-amber-400/30 px-3 py-2 text-amber-100 font-semibold leading-relaxed">
                  원주시야구소프트볼협회 {(rules?.revision || '').replace(/-/g, '.')} 개정 규정 적용: 규정타석·규정이닝 =
                  정식경기×{rules?.qualifiedMultiplier ?? 2}, 투수 등판 ≥ {rules?.eraMinAppearanceRatio ?? 0.5}, 리그 경기만 산정
                </div>

                <div>
                  <h3 className="font-extrabold text-slate-100">1) 자격 요건 — 협회 공식 규정 + 포지션 기준</h3>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>
                      규정타석 = 해당 시즌 팀 정식경기 수 × {rules?.qualifiedMultiplier ?? 2} (시즌 공식 시즌표의
                      qualification.required_pa).
                    </li>
                    <li>
                      규정이닝 = 팀 정식경기 수 × {rules?.qualifiedMultiplier ?? 2}이닝(=아웃{' '}
                      {6 * (rules?.qualifiedMultiplier ?? 2)}개) AND 등판 ≥ 팀 경기 수 ×{' '}
                      {rules?.eraMinAppearanceRatio ?? 0.5} (소수점 버림) — 제10조 4항 ③.
                    </li>
                    <li>
                      산정 범위: {league.name}({league.division}) 리그 내 정식 경기만. 2010시즌(공식 시즌표 없음)과 몰수·0행
                      경기(한 팀만 행이 있거나 타석 0인 경기)는 제외.
                    </li>
                    <li>
                      포지션 자격: 선수-시즌-리그당 대표 포지션 1개만 인정합니다. 박스스코어 선발 출전이 가장 많은 포지션(투수는
                      game_pit 선발 등판), 최다 출전이 동률이면 GG-Score 가 높은 포지션을 택합니다. 해당 포지션 최소 선발 출전
                      3회(DH 2회).
                    </li>
                    <li>규정 충족자가 0명인 포지션은 억지로 채우지 않고 “자격 충족자 없음”으로 표시합니다.</li>
                  </ul>
                </div>

                <div>
                  <h3 className="font-extrabold text-slate-100">2) 공격(Off) — Empirical Bayes 수축 OPS z-score + 누적 기여</h3>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>
                      리그 보정 OPS 지수: X = OBP/OBP_리그 + SLG/SLG_리그 (리그 평균 = 2.0). 리그 기준선은 시즌 × 리그(부) 공식
                      시즌표 전체 합산 OBP·SLG 이며, 이중 등록 선수는 타석 가중 평균을 사용합니다.
                    </li>
                    <li>
                      Normal–Normal EB: d = X − 2 ~ N(0, τ² + c/PA). 분산 성분 c 는 시즌 고정효과 풀링 회귀, τ² 는 시즌·리그별
                      적률 추정. 수축가중 λ = PA/(PA + K), x̂ = 2 + λ·d, z_rate = λ·d/τ.
                    </li>
                    <li>
                      누적 기여: cum = (x̂ − 2) × PA → 시즌 규정타석 후보 표준화 z_cum. z_off = 0.65·z_rate + 0.35·z_cum, Off =
                      50 + 50·tanh({params?.off.scale ?? 0.6}·z_off).
                    </li>
                    {selParams && (
                      <li className="text-slate-400">
                        적용 파라미터({selKey}): c_pooled = {selParams.cPooled}, K_off = {selParams.kOff}, τ = {selParams.tau}
                      </li>
                    )}
                  </ul>
                </div>

                <div>
                  <h3 className="font-extrabold text-slate-100">3) 수비(Def) — Gamma-Poisson EB 추정 실책률 + EDRS(기대실점 방지)</h3>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>
                      2008~2026 전체 박스스코어 타석 이벤트(pas)에서 실책출루(ROE)의 수비 위치(pa[3])를 그 경기 상대팀{' '}
                      <b className="text-slate-200">선발 수비수</b>에게 귀속하고, 모든 인플레이 타구를 수비 기회(chances)로
                      집계합니다. (build_lineup_defense.py 엔진 재사용·전 시즌 확장)
                    </li>
                    <li>
                      포지션별 실책률 λ̂ = (e + K_pos·μ_pos)/(g + K_pos): Gamma-Poisson marginal MLE 사전 경기수 K_pos ∈ [
                      {params?.def.kPosMin ?? 10}, {params?.def.kPosMax ?? 80}] 안정화. μ_pos = 시즌·리그별 선발경기당 평균 추정
                      실책.
                    </li>
                    <li>
                      EDRS = −(λ̂ − μ_pos) × R_per_E × (타구 기회 / 리그 평균 기회). R_per_E 는 팀-경기 OLS(연도 고정효과)로
                      추정한 “상대 실책 1개당 추가 실점”이며, {league.name} pooled 값은 {selParams?.rPerE ?? '—'} 입니다.
                    </li>
                    <li>
                      포지션 후보군 표준화: z_def = (EDRS − 후보 평균)/SD, Def = 50 + 50·tanh({params?.def.scale ?? 0.55}·z_def).
                      DH 는 수비를 산정하지 않고 공격 100% 로만 평가합니다.
                    </li>
                    <li className="text-slate-400">
                      K_pos:{' '}
                      {Object.entries(params?.def.kPos || {})
                        .map(([k, v]) => `${k} ${v}`)
                        .join(' · ')}
                    </li>
                  </ul>
                </div>

                <div>
                  <h3 className="font-extrabold text-slate-100">4) 투수(P) — EB 수축 ERA·FIP·K−BB% + 이닝 기여 + 수비 안정성</h3>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>
                      ERA(7이닝 기준, 21·ER/아웃)와 FIP(13·HR + 3·(BB−IBB+HBP) − 2·SO)/(IP)·7/9 + 리그 ERA7 보정 상수)를 각각
                      EB 수축: λ = n/(n + K_m), n = 아웃 수(ERA·FIP) 또는 타자 수(K−BB%). K−BB% = (SO−BB)/BF×100.
                    </li>
                    <li>
                      수축된 ERA·FIP·K−BB% 와 이닝(outs)을 해당 시즌·리그 규정 투수 후보군에서 표준화해 z_pitch = 0.35·zERA +
                      0.30·zFIP + 0.15·zK−BB + 0.20·z아웃, Pitch = 50 + 50·tanh({params?.pit.scale ?? 0.6}·z_pitch).
                    </li>
                    <li>GG-Score(P) = 0.85·Pitch + 0.15·Def_P (Def_P 는 투구 위치 P 의 EDRS 표준화 점수 · 수비 안정성).</li>
                    <li className="text-slate-400">
                      적용 파라미터: K_ERA = {params?.pit.kEra}, K_FIP = {params?.pit.kFip}, K_KBB(타자 기준) = {params?.pit.kKbb}
                    </li>
                  </ul>
                </div>

                <div>
                  <h3 className="font-extrabold text-slate-100">5) 포지션별 공·수 가중치 (GG-Score)</h3>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {POSITION_WEIGHT_ROWS.map((row) => {
                      const wFromData =
                        row.key === 'OF1B' ? weights['1B'] : row.key === 'INFC' ? weights['SS'] : weights[row.key];
                      const offPct = Math.round((wFromData?.off ?? row.off / 100) * 100);
                      const defPct = Math.round((wFromData?.def ?? row.def / 100) * 100);
                      return (
                        <li key={row.key}>
                          {row.label}: 공격(투구) <b className="text-slate-200">{offPct}%</b> : 수비{' '}
                          <b className="text-slate-200">{defPct}%</b>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div>
                  <h3 className="font-extrabold text-slate-100">6) 동률 타이브레이커 (config/league-rules.json tieBreakers)</h3>
                  <p>
                    GG-Score 표시값(소수 첫째 자리) 동률 시 타자는 타석(많은 순) → 타수 → 경기 수, 투수는 아웃(많은 순) → 승 →
                    탈삼진 → 이름 순으로 정렬합니다. (협회 tieBreakers: avg pa_desc·ab_desc·g_desc / era outs_desc·w_desc·so_desc)
                  </p>
                </div>

                <div>
                  <h3 className="font-extrabold text-slate-100">7) 한계 · 각주</h3>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>
                      수비 실책은 실제 개인 방어 기록이 아니라 박스스코어 ROE 이벤트의 수비 위치를 <b>그 경기 선발 수비수</b>에게
                      귀속한 추정치입니다. 대수비로 교체된 선수·포지션 이동은 반영되지 않아 해당 교체 상황에서 오차(귀속 불일치)가
                      생길 수 있습니다.
                    </li>
                    <li>
                      타구 기회(chances)는 해당 포지션 방향으로 향한 인플레이 타구 수(zone)를 선발 수비수 기준으로 센 값입니다.
                    </li>
                    <li>{rules?.proExclusionNote}</li>
                    <li>{rules?.otherLeagueNote}</li>
                    <li>
                      2010시즌은 공식 시즌표(타격·투구)가 없어 제외했고, 몰수·0행 경기는 타석 0/한 팀만 기록된 경기를 자동
                      제외했습니다.
                    </li>
                    <li>
                      골든글러브는 협회 공식 시상 요강에 없는 자체 수리통계 지표이며, GG-Score·EDRS 는 협회 공식 기록·수상 기준이
                      아닙니다.
                    </li>
                  </ul>
                </div>
              </div>
            </MethodologyDetails>

            <p className="text-[10.5px] text-slate-400 flex items-start gap-1.5 leading-snug">
              <Info className="w-3.5 h-3.5 shrink-0 mt-[1px]" />
              WONJU.GG 자체 산정치 · 협회 공식 시상 기준 아님
            </p>
          </>
        )}
      </main>
    </>
  );
}
