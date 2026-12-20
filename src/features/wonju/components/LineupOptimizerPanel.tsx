import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Play, RotateCcw, Sparkles, Swords, Users } from 'lucide-react';
import {
  buildBatterOutcomeProbs,
  loadMathForecasts,
  loadMathGraph,
  loadMathPriors,
  resolveStratumKey,
  type MathForecastsData,
  type MathGraphData,
  type MathPriorsData,
} from '../math/mathData';
import { formatRate, matchesLeagueFilter } from '../domain';
import { TierBadge } from './Shared';

interface LineupResult {
  baselineRuns: number;
  bestRuns: number;
  gainRuns: number;
  bestOrder: number[];
  history: number[];
}

export function LineupOptimizerPanel({
  summary,
  teamBoard,
  allTeamBoard,
  batters = [],
  pitchers = [],
  activeYear,
  leagueFilter = '전체 리그',
  eraBasis,
  onOpenPlayer,
}: {
  summary: any;
  teamBoard: any[];
  allTeamBoard?: any[];
  batters?: any[];
  pitchers?: any[];
  activeYear: string;
  leagueFilter?: string;
  eraBasis: number;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}) {
  const [priors, setPriors] = useState<MathPriorsData | null>(null);
  const [graph, setGraph] = useState<MathGraphData | null>(null);
  const [forecasts, setForecasts] = useState<MathForecastsData | null>(null);
  const [slotCount, setSlotCount] = useState<9 | 10>(9);
  const [lineupIds, setLineupIds] = useState<string[]>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<LineupResult | null>(null);
  const [oppLeague, setOppLeague] = useState<string>(leagueFilter);
  const [opponentTeam, setOpponentTeam] = useState('');
  const workerRef = useRef<Worker | null>(null);

  useEffect(() => {
    let alive = true;
    loadMathPriors().then((d) => alive && d && setPriors(d));
    loadMathGraph().then((d) => alive && d && setGraph(d));
    loadMathForecasts().then((d) => alive && d && setForecasts(d));
    return () => {
      alive = false;
      workerRef.current?.terminate();
    };
  }, []);

  useEffect(() => {
    if (leagueFilter !== '전체 리그') {
      setOppLeague(leagueFilter);
    } else if (summary?.league?.includes('북원')) {
      setOppLeague('북원리그');
    } else if (summary?.league?.includes('영서')) {
      setOppLeague('영서리그');
    } else {
      setOppLeague('전체 리그');
    }
  }, [leagueFilter, summary?.league, summary?.team]);

  const playerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of batters) map.set(p.id, p.name);
    for (const p of pitchers) if (!map.has(p.id)) map.set(p.id, p.name);
    return map;
  }, [batters, pitchers]);

  // Initialize 9 or 10 batter lineup from team's top batters by PA/OPS
  const roster = summary?.batterRoster || [];
  useEffect(() => {
    const sorted = [...roster].sort((a: any, b: any) => b.stats.pa - a.stats.pa || b.stats.ops - a.stats.ops);
    const count = Math.min(slotCount, sorted.length);
    setLineupIds(sorted.slice(0, count).map((r: any) => r.player.id));
    setResult(null);
  }, [summary?.team, activeYear, slotCount, roster.length]);

  const boardPool = allTeamBoard && allTeamBoard.length > 0 ? allTeamBoard : teamBoard;
  const oppCandidates = useMemo(
    () =>
      boardPool.filter(
        (t) =>
          t.team !== summary?.team &&
          (oppLeague === '전체 리그' || matchesLeagueFilter({ league: t.league, leagueGroupCode: t.leagueGroupCode }, oppLeague))
      ),
    [boardPool, oppLeague, summary?.team]
  );

  useEffect(() => {
    if (!opponentTeam || !oppCandidates.some((t) => t.team === opponentTeam)) {
      setOpponentTeam(oppCandidates[0]?.team || '');
    }
  }, [oppCandidates, opponentTeam]);

  const rosterMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const r of roster) m.set(r.player.id, r);
    return m;
  }, [roster]);

  const lineupRows = useMemo(
    () => lineupIds.map((id) => rosterMap.get(id)).filter(Boolean),
    [lineupIds, rosterMap],
  );

  const stratumKey = useMemo(
    () =>
      resolveStratumKey(priors, {
        year: activeYear === 'ALL' ? priors?.meta.latestYear : activeYear,
        league: summary?.league,
        leagueGroupCode: summary?.leagueGroupCode,
      }),
    [activeYear, priors, summary?.league, summary?.leagueGroupCode],
  );

  const markovInfo = priors?.markov?.[stratumKey];
  const dirAlpha = priors?.batterPriors?.[stratumKey]?.dirAlpha;

  const moveSlot = (from: number, to: number) => {
    if (to < 0 || to >= lineupIds.length || from === to) return;
    const next = [...lineupIds];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setLineupIds(next);
    setResult(null);
  };

  const replaceSlot = (idx: number, newId: string) => {
    if (!newId) return;
    const next = [...lineupIds];
    const existingIdx = next.indexOf(newId);
    if (existingIdx >= 0 && existingIdx !== idx) {
      next[existingIdx] = next[idx];
    }
    next[idx] = newId;
    setLineupIds(next);
    setResult(null);
  };

  const runOptimizer = () => {
    if (lineupRows.length < 3) return;
    workerRef.current?.terminate();
    setRunning(true);
    setResult(null);

    const adv = markovInfo?.adv ?? 0.42;
    const pRoe = markovInfo?.pRoe ?? 0.06;
    const sbLg = markovInfo?.sbWp ?? 0.28;
    const csPrior = 0.0121;

    const probs = lineupRows.map((r: any) => {
      const baseP = buildBatterOutcomeProbs(r.stats, dirAlpha);
      const fc = forecasts?.ops?.forecasts?.[r.player.id];
      if (!fc || (r.stats.pa || 0) >= 35 || r.stats.ops <= 0) return baseP;
      // Small-sample Kalman outlook blend: gently shift hit vs out weight
      const opsRatio = Math.max(0.85, Math.min(1.15, fc.mu / Math.max(0.5, r.stats.ops)));
      const wBlend = 0.25 * (1 - (r.stats.pa || 0) / 35);
      const mult = 1 + wBlend * (opsRatio - 1);
      const adj = [
        baseP[0] * mult,
        baseP[1] * mult,
        baseP[2] * mult,
        baseP[3] * mult,
        baseP[4],
        baseP[5],
        Math.max(0.05, baseP[6]),
      ];
      const s = adj.reduce((a, b) => a + b, 0) || 1;
      return adj.map((v) => v / s);
    });

    const sbRates = lineupRows.map((r: any) => {
      const onb = Math.max(0, (r.stats.h || 0) - (r.stats.hr || 0) + (r.stats.bb || 0) + (r.stats.hbp || 0));
      return Math.min(0.65, ((r.stats.sb || 0) + sbLg * 25) / (onb + 25));
    });
    const csRates = lineupRows.map((r: any) => {
      const onb = Math.max(0, (r.stats.h || 0) - (r.stats.hr || 0) + (r.stats.bb || 0) + (r.stats.hbp || 0));
      return Math.min(0.12, ((r.stats.cs || 0) + csPrior * 25) / (onb + 25));
    });
    const obps = lineupRows.map((r: any) => r.stats.obp || 0);
    const opss = lineupRows.map((r: any) => r.stats.ops || 0);

    const worker = new Worker(new URL('../math/markovLineupWorker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = (ev: MessageEvent<LineupResult>) => {
      setResult(ev.data);
      setRunning(false);
      worker.terminate();
      workerRef.current = null;
    };
    worker.onerror = () => {
      setRunning(false);
      worker.terminate();
      workerRef.current = null;
    };
    worker.postMessage({ probs, adv, pRoe, sbWp: sbLg, sbRates, csRates, obps, opss });
  };

  const applyBestOrder = () => {
    if (!result) return;
    const reordered = result.bestOrder.map((idx) => lineupIds[idx]).filter(Boolean);
    if (reordered.length === lineupIds.length) {
      setLineupIds(reordered);
    }
  };

  // Team continuity & opponent summary
  const teamContinuity = useMemo(() => {
    if (!graph || !summary?.team) return null;
    const entry = Object.values(graph.continuity).find((c) => c.team === summary.team);
    return entry || null;
  }, [graph, summary?.team]);

  const myBoardRow = useMemo(() => boardPool.find((t) => t.team === summary?.team) || null, [boardPool, summary?.team]);
  const oppBoardRow = useMemo(() => oppCandidates.find((t) => t.team === opponentTeam) || null, [oppCandidates, opponentTeam]);

  // SVG convergence curve helper
  const history = result?.history || [];
  const histMin = history.length ? Math.min(...history) - 0.02 : 0;
  const histMax = history.length ? Math.max(...history) + 0.02 : 1;

  return (
    <div className="space-y-5">
      {/* 1. 7이닝 마르코프 타순 최적화기 */}
      <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 pb-3">
          <div>
            <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              7이닝 순환 마르코프 타순 최적화 ({summary?.team})
            </h2>
            <p className="text-[11px] text-ink-3 mt-0.5">
              개인별 Empirical Bayes 도루·주루 확률과 Kalman 예측치를 반영해 Multi-start 2-opt로 기대 득점을 탐색합니다.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-canvas p-1 rounded-lg">
              {([9, 10] as const).map((n) => (
                <button
                  key={n}
                  onClick={() => setSlotCount(n)}
                  className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap ${
                    slotCount === n ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {n}인 타순
                </button>
              ))}
            </div>

            <button
              onClick={runOptimizer}
              disabled={running || lineupRows.length < 3}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-coral hover:brightness-110 disabled:opacity-50 text-xs font-extrabold text-white whitespace-nowrap transition"
            >
              <Play className="w-3.5 h-3.5" />
              {running ? '최적 타순 탐색 중...' : '최적 타순 탐색'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* 좌측: 드래그·드롭 타순 목록 */}
          <div className="lg:col-span-7 space-y-1.5">
            {lineupRows.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-3">타자 로스터 기록이 부족합니다.</p>
            ) : (
              lineupRows.map((row: any, idx: number) => {
                const isBestMoved = result && result.bestOrder[idx] !== idx;
                return (
                  <div
                    key={`${row.player.id}-${idx}`}
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragIdx !== null) moveSlot(dragIdx, idx);
                      setDragIdx(null);
                    }}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border transition-colors ${
                      dragIdx === idx
                        ? 'bg-brand/15 border-brand'
                        : 'bg-canvas/85 border-line/70 hover:border-line'
                    }`}
                  >
                    <GripVertical className="w-4 h-4 text-ink-3 shrink-0 cursor-grab hidden sm:block" />
                    <span className="w-6 h-6 rounded-md bg-card-2 text-xs font-black text-amber-300 flex items-center justify-center shrink-0 tabular-nums">
                      {idx + 1}
                    </span>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <select
                          value={row.player.id}
                          onChange={(e) => replaceSlot(idx, e.target.value)}
                          aria-label={`${idx + 1}번 타자 선택`}
                          className="bg-transparent text-xs sm:text-sm font-bold text-white outline-none cursor-pointer truncate max-w-[130px] sm:max-w-[180px]"
                        >
                          {roster.map((cand: any) => (
                            <option key={cand.player.id} value={cand.player.id} className="bg-card text-white">
                              {cand.player.name} (OPS {cand.stats.ops.toFixed(3)})
                            </option>
                          ))}
                        </select>
                        <TierBadge tier={row.tier} size="sm" />
                      </div>
                      <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                        타율 {formatRate(row.stats.avg)} · 출루 {formatRate(row.stats.obp)} · 장타 {formatRate(row.stats.slg)} · {row.stats.pa}타석 · {row.stats.sb}도루
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => moveSlot(idx, idx - 1)}
                        disabled={idx === 0}
                        aria-label="위로 이동"
                        className="p-1 rounded bg-card-2 text-ink-2 hover:text-white disabled:opacity-30"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveSlot(idx, idx + 1)}
                        disabled={idx === lineupRows.length - 1}
                        aria-label="아래로 이동"
                        className="p-1 rounded bg-card-2 text-ink-2 hover:text-white disabled:opacity-30"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {isBestMoved && <span className="hidden" />}
                  </div>
                );
              })
            )}
          </div>

          {/* 우측: 수렴 곡선 + 기대 득점 + 원주 7이닝 wOBA 가중치 */}
          <div className="lg:col-span-5 space-y-3">
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold text-white">7이닝 기대 득점 (Markov)</h3>
                {result && (
                  <button
                    onClick={applyBestOrder}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[11px] font-bold text-emerald-300"
                  >
                    <RotateCcw className="w-3 h-3" />
                    최적 타순 반영
                  </button>
                )}
              </div>

              {result ? (
                <>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-card-2 rounded-lg p-2.5">
                      <p className="text-[11px] text-ink-3">현재 타순</p>
                      <p className="text-base font-black font-mono text-slate-200 tabular-nums">
                        {result.baselineRuns.toFixed(2)}점
                      </p>
                    </div>
                    <div className="bg-card-2 rounded-lg p-2.5">
                      <p className="text-[11px] text-ink-3">탐색 최적</p>
                      <p className="text-base font-black font-mono text-amber-300 tabular-nums">
                        {result.bestRuns.toFixed(2)}점
                      </p>
                    </div>
                    <div className="bg-card-2 rounded-lg p-2.5">
                      <p className="text-[11px] text-ink-3">기대 상승</p>
                      <p className="text-base font-black font-mono text-emerald-300 tabular-nums">
                        +{Math.max(0, result.gainRuns).toFixed(2)}
                      </p>
                    </div>
                  </div>

                  {/* 수렴 곡선 SVG */}
                  {history.length >= 2 && (
                    <div className="space-y-1">
                      <p className="text-[11px] text-ink-3">Multi-start 2-opt 최적화 수렴 곡선</p>
                      <svg viewBox="0 0 280 76" className="w-full h-20 bg-card rounded-lg border border-line/50">
                        <polyline
                          fill="none"
                          stroke="#fbbf24"
                          strokeWidth="2"
                          points={history
                            .map((v, i) => {
                              const x = 10 + (i / Math.max(1, history.length - 1)) * 260;
                              const y = 66 - ((v - histMin) / Math.max(1e-4, histMax - histMin)) * 54;
                              return `${x.toFixed(1)},${y.toFixed(1)}`;
                            })
                            .join(' ')}
                        />
                      </svg>
                    </div>
                  )}

                  {/* 추천 순서 미리보기 */}
                  <div className="space-y-1">
                    <p className="text-[11px] text-ink-3">추천 타순 미리보기</p>
                    <div className="flex flex-wrap gap-1">
                      {result.bestOrder.map((origIdx, pos) => {
                        const p = lineupRows[origIdx];
                        return p ? (
                          <span
                            key={`${p.player.id}-${pos}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-card-2 text-[11px] text-slate-200"
                          >
                            <span className="text-amber-300 font-bold">{pos + 1}</span>
                            <span>{p.player.name}</span>
                          </span>
                        ) : null;
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-ink-3 py-3">
                  상단의 <strong className="text-slate-200">최적 타순 탐색</strong>을 누르면 24상태 7이닝 순환 마르코프 체인으로 기대 득점을 계산합니다.
                </p>
              )}

              <p className="text-[11px] text-ink-3 leading-relaxed border-t border-line/50 pt-2">
                참고: 야구 통계학상 타순 재배치 효과는 보통 경기당 0.1~0.3점 내외의 소폭 차이입니다. 과장 없이 참고치로 활용하세요.
              </p>
            </div>

            {/* 원주 자체 7이닝 wOBA 가중치 */}
            {markovInfo && (
              <div className="bg-canvas/85 border border-line/70 rounded-xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h3 className="text-xs font-extrabold text-white">원주 자체 7이닝 Markov wOBA 가중치</h3>
                  <span className="text-[11px] font-mono text-brand-soft">
                    실측 {markovInfo.actualR7}점 ≈ 보정 {markovInfo.calibratedR7}점
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5 text-center">
                  {([
                    ['볼넷·사구', markovInfo.wobaWeights.BB_HBP],
                    ['단타', markovInfo.wobaWeights['1B']],
                    ['2루타', markovInfo.wobaWeights['2B']],
                    ['3루타', markovInfo.wobaWeights['3B']],
                    ['홈런', markovInfo.wobaWeights.HR],
                  ] as const).map(([lbl, val]) => (
                    <div key={lbl} className="bg-card-2 rounded-lg py-2 px-1">
                      <p className="text-[11px] text-ink-3 whitespace-nowrap">{lbl}</p>
                      <p className="text-xs font-mono font-black text-white tabular-nums mt-0.5">{val.toFixed(2)}</p>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-ink-3">
                  사회인 실책출루({(markovInfo.pRoe * 100).toFixed(1)}%) · 도루/폭투 진루({((markovInfo.sbWp || 0) * 100).toFixed(1)}%) 보정 기준
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2. 팀 vs 팀 전력 비교 & 구단 로스터 연속성(왕조 그래프) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 bg-card border border-line/80 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Swords className="w-4 h-4 text-brand-soft" />
              팀 vs 팀 맞대결 비교
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex bg-canvas p-0.5 rounded-lg">
                {([
                  ['북원리그', '북원'],
                  ['영서리그', '영서'],
                  ['전체 리그', '전체']
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setOppLeague(val)}
                    className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors ${
                      oppLeague === val ? 'bg-brand text-white' : 'text-ink-3 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <select
                value={opponentTeam}
                onChange={(e) => setOpponentTeam(e.target.value)}
                aria-label="상대 팀 선택"
                className="h-8 rounded-lg bg-canvas px-2.5 text-xs font-bold text-white border border-line outline-none max-w-[170px]"
              >
                {oppCandidates.map((t) => (
                  <option key={t.team} value={t.team} className="bg-card">
                    vs {t.team}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {myBoardRow && oppBoardRow ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs font-extrabold border-b border-line/60 pb-2">
                <span className="text-brand-soft truncate max-w-[44%]">{myBoardRow.team}</span>
                <span className="text-ink-3">VS</span>
                <span className="text-rose-400 truncate max-w-[44%] text-right">{oppBoardRow.team}</span>
              </div>
              {[
                { label: '팀 타율', a: myBoardRow.teamAvg, b: oppBoardRow.teamAvg, fmt: formatRate, lower: false },
                { label: '팀 OPS', a: myBoardRow.teamOps, b: oppBoardRow.teamOps, fmt: (v: number) => v.toFixed(3), lower: false },
                {
                  label: `팀 ERA(${eraBasis}회)`,
                  a: myBoardRow.teamEra ?? 99,
                  b: oppBoardRow.teamEra ?? 99,
                  fmt: (v: number) => (v >= 90 ? '—' : v.toFixed(2)),
                  lower: true,
                },
                { label: 'S+·S 보유', a: myBoardRow.highTierCount, b: oppBoardRow.highTierCount, fmt: (v: number) => `${v}명`, lower: false },
              ].map((m) => {
                const aWin = m.lower ? m.a < m.b : m.a > m.b;
                const bWin = m.lower ? m.b < m.a : m.b > m.a;
                return (
                  <div key={m.label} className="grid grid-cols-3 items-center text-xs bg-canvas/70 rounded-lg px-3 py-2">
                    <span className={`font-mono font-black tabular-nums ${aWin ? 'text-brand-soft' : 'text-ink-3'}`}>
                      {m.fmt(m.a)}
                    </span>
                    <span className="text-center text-[11px] text-ink-2 font-semibold">{m.label}</span>
                    <span className={`font-mono font-black text-right tabular-nums ${bWin ? 'text-rose-400' : 'text-ink-3'}`}>
                      {m.fmt(m.b)}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-ink-3 py-6 text-center">비교할 상대 팀을 선택해 주세요.</p>
          )}
        </div>

        {/* 구단 연속성(Jaccard) & 원클럽 레전드 */}
        <div className="lg:col-span-6 bg-card border border-line/80 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Users className="w-4 h-4 text-emerald-400" />
              구단 로스터 연속성 (Jaccard 왕조 지수)
            </h3>
            <span className="text-[11px] text-ink-3">이분 그래프 분석</span>
          </div>

          {teamContinuity && teamContinuity.series.length > 0 ? (
            <div className="space-y-2">
              <p className="text-[11px] text-ink-2">
                <strong className="text-white">{teamContinuity.team}</strong> 직전 시즌 대비 로스터 유지율 (최근 {Math.min(6, teamContinuity.series.length)}시즌)
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {teamContinuity.series.slice(-6).map(([yr, jacc, cnt]) => (
                  <div key={yr} className="bg-canvas/85 border border-line/60 rounded-lg p-2 text-center">
                    <p className="text-[11px] text-ink-3">{yr}년</p>
                    <p className="text-xs font-mono font-black text-emerald-300 tabular-nums">{Math.round(jacc * 100)}%</p>
                    <p className="text-[11px] text-ink-3">{cnt}명</p>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-ink-3">해당 팀의 연속 시즌 기록이 2년 미만입니다.</p>
          )}

          {graph && graph.oneClubTop.length > 0 && (
            <div className="pt-2 border-t border-line/60 space-y-1.5">
              <p className="text-[11px] font-bold text-slate-300">원주 리그 대표 원클럽맨 (단일 구단 최다 시즌)</p>
              <div className="flex flex-wrap gap-1.5">
                {graph.oneClubTop.slice(0, 6).map((oc) => (
                  <button
                    key={oc.id}
                    onClick={() => onOpenPlayer(oc.id, 'BATTER')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-card-2 hover:bg-white/[0.08] text-[11px] text-slate-200 transition-colors"
                  >
                    <span className="font-bold text-white">{playerNameMap.get(oc.id) || oc.id.slice(0, 6)}</span>
                    <span className="font-bold text-amber-300">{oc.seasons}시즌</span>
                    <span className="text-ink-2 truncate max-w-[100px]">{oc.team || oc.club}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
