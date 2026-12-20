import { useEffect, useMemo, useState } from 'react';
import { Award, Compass, Sparkles, TrendingUp } from 'lucide-react';
import {
  loadGameMlInsights,
  loadMathForecasts,
  type GameMlInsightsData,
  type MathForecastsData,
} from '../math/mathData';
import { formatRate } from '../domain';

interface ProfileMathLabCardProps {
  playerId: string;
  playerType: 'BATTER' | 'PITCHER';
  batters: any[];
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}

export function ProfileMathLabCard({
  playerId,
  playerType,
  batters,
  onOpenPlayer,
}: ProfileMathLabCardProps) {
  const [forecasts, setForecasts] = useState<MathForecastsData | null>(null);
  const [gameMl, setGameMl] = useState<GameMlInsightsData | null>(null);

  useEffect(() => {
    let alive = true;
    loadMathForecasts().then((d) => alive && d && setForecasts(d));
    loadGameMlInsights().then((d) => alive && d && setGameMl(d));
    return () => {
      alive = false;
    };
  }, []);

  const batterLookup = useMemo(() => {
    const m = new Map<string, any>();
    for (const b of batters) m.set(b.id, b);
    return m;
  }, [batters]);

  const fc = playerType === 'BATTER' ? forecasts?.ops?.forecasts?.[playerId] : null;
  const mip = playerType === 'BATTER' ? forecasts?.mipPassed?.[playerId] : null;
  const dtwList = playerType === 'BATTER' ? forecasts?.dtwLegends?.[playerId] : null;
  const batterQ = playerType === 'BATTER' ? gameMl?.batterQuality?.[playerId] : null;
  const pitcherL = playerType === 'PITCHER' ? gameMl?.pitcherLoad?.[playerId] : null;

  if (!fc && !mip && !batterQ && !pitcherL && (!dtwList || dtwList.length === 0)) {
    return null;
  }

  // Kalman 5-season band + next season forecast points
  const trendPts = fc?.trend || [];
  const nextYear = trendPts.length > 0 ? trendPts[trendPts.length - 1][0] + 1 : 2027;
  const allBandPts = fc
    ? [
        ...trendPts.map((t) => ({
          year: t[0],
          mu: t[1],
          sd: t[2],
          raw: t.length >= 4 ? t[3] : null,
          isNext: false,
        })),
        { year: nextYear, mu: fc.mu, sd: fc.sd, raw: null, isNext: true },
      ]
    : [];

  // SVG coordinates for Kalman band
  const svgW = 460;
  const svgH = 155;
  const padL = 38;
  const padR = 18;
  const padT = 16;
  const padB = 24;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const valsForScale = allBandPts.flatMap((p) => [
    p.mu - 1.645 * p.sd,
    p.mu + 1.645 * p.sd,
    ...(p.raw != null ? [p.raw] : []),
  ]);
  const minVal = valsForScale.length ? Math.max(0.2, Math.min(...valsForScale) - 0.06) : 0.5;
  const maxVal = valsForScale.length ? Math.min(2.2, Math.max(...valsForScale) + 0.06) : 1.3;

  const mapX = (i: number) =>
    allBandPts.length <= 1 ? padL + plotW / 2 : padL + (i / (allBandPts.length - 1)) * plotW;
  const mapY = (v: number) => padT + plotH - ((v - minVal) / Math.max(0.05, maxVal - minVal)) * plotH;

  const bandPolygon =
    allBandPts.length >= 2
      ? [
          ...allBandPts.map((p, i) => `${mapX(i).toFixed(1)},${mapY(p.mu + 1.645 * p.sd).toFixed(1)}`),
          ...[...allBandPts]
            .reverse()
            .map((p, idx) => {
              const i = allBandPts.length - 1 - idx;
              return `${mapX(i).toFixed(1)},${mapY(p.mu - 1.645 * p.sd).toFixed(1)}`;
            }),
        ].join(' ')
      : '';

  const selectedModel = forecasts?.ops?.selectedModel || 'kalman';
  const cov90 = forecasts?.ops?.cv?.[selectedModel]?.cov90;

  return (
    <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-brand/15 border border-brand/35 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-brand-soft" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-black text-white">Math Lab 고급 스카우팅 분석</h2>
            <p className="text-[11px] text-ink-3">Kalman 기량 추세 · 타구질 xwOBA · 통계 검증 MIP · 투구부하 · DTW 레전드</p>
          </div>
        </div>

        {/* BH-FDR q < 0.10 통과 시에만 노출되는 통계 검증 급성장(MIP) 배지 */}
        {mip && (
          <span
            title={`전년(${mip.prevYear}) 대비 +${mip.delta.toFixed(3)} OPS (z=${mip.z}, BH-FDR q=${mip.q})`}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-amber-500/20 to-rose-500/20 border border-amber-400/50 text-xs font-black text-amber-200 whitespace-nowrap"
          >
            <Award className="w-3.5 h-3.5 text-amber-300" />
            통계 검증 급성장 MIP ({mip.year} · Δ+{mip.delta.toFixed(3)} · q={mip.q})
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 1. Kalman Smoothed 5시즌 기량 추세 밴드 (90% 구간) */}
        {fc && allBandPts.length >= 2 && (
          <div className="lg:col-span-7 bg-canvas/80 border border-line/70 rounded-xl p-3.5 sm:p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-extrabold text-white inline-flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-cyan-400" />
                Kalman 기량 추세 & 90% 신뢰 밴드 (리그 보정 OPS)
              </span>
              <span className="text-[11px] font-mono text-cyan-300">
                {nextYear} 예측 {fc.mu.toFixed(3)} (±{(1.645 * fc.sd).toFixed(3)}) · {selectedModel.toUpperCase()}
                {cov90 != null && ` · CV cov90 ${(cov90 * 100).toFixed(1)}%`}
              </span>
            </div>

            <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-36 sm:h-44 overflow-visible">
              {/* Y-axis ticks */}
              {[0, 0.5, 1].map((t) => {
                const v = minVal + t * (maxVal - minVal);
                const y = mapY(v);
                return (
                  <g key={t}>
                    <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#2e2e3a" strokeDasharray="2 3" />
                    <text x={padL - 6} y={y + 3} textAnchor="end" fill="#9e9eb1" fontSize="9.5" fontFamily="ui-monospace, monospace">
                      {v.toFixed(2)}
                    </text>
                  </g>
                );
              })}

              {/* 90% credible band polygon */}
              {bandPolygon && <polygon points={bandPolygon} fill="rgba(56, 189, 248, 0.16)" />}

              {/* Kalman smoothed trend line */}
              <polyline
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.4"
                points={allBandPts
                  .map((p, i) => `${mapX(i).toFixed(1)},${mapY(p.mu).toFixed(1)}`)
                  .join(' ')}
              />

              {/* Points + labels */}
              {allBandPts.map((p, i) => {
                const cx = mapX(i);
                const cy = mapY(p.mu);
                return (
                  <g key={p.year}>
                    {p.raw != null && (
                      <circle cx={cx} cy={mapY(p.raw)} r="3.2" fill="#f59e0b" opacity="0.85">
                        <title>{`${p.year} 실제 보정 OPS: ${p.raw.toFixed(3)}`}</title>
                      </circle>
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={p.isNext ? 4.8 : 3.8}
                      fill={p.isNext ? '#fbbf24' : '#38bdf8'}
                      stroke="#131418"
                      strokeWidth="1.5"
                    >
                      <title>{`${p.year} 추정 기량: ${p.mu.toFixed(3)}`}</title>
                    </circle>
                    <text x={cx} y={svgH - 6} textAnchor="middle" fill={p.isNext ? '#fbbf24' : '#9e9eb1'} fontSize="10" fontWeight={p.isNext ? 'bold' : 'normal'}>
                      {p.isNext ? `${String(p.year).slice(2)}예측` : `${String(p.year).slice(2)}년`}
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-3">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-400 inline-block" /> Kalman 잠재 기량
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" /> 시즌 관측치 / 다음 시즌 예측
              </span>
              <span>음영: 90% 신뢰 구간</span>
            </div>
          </div>
        )}

        {/* 2. DTW 닮은 성장 곡선 레전드 */}
        <div className={`${fc && allBandPts.length >= 2 ? 'lg:col-span-5' : 'lg:col-span-12'} space-y-3`}>
          {dtwList && dtwList.length > 0 && (
            <div className="bg-canvas/80 border border-line/70 rounded-xl p-3.5 space-y-2">
              <h3 className="text-xs font-extrabold text-white flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-emerald-400" />
                DTW 닮은 성장 곡선 레전드 TOP 3
              </h3>
              <div className="space-y-1.5">
                {dtwList.map(([lid, dist, span]) => {
                  const target = batterLookup.get(lid);
                  return (
                    <button
                      key={lid}
                      onClick={() => onOpenPlayer(lid, 'BATTER')}
                      className="w-full px-3 py-2 rounded-lg bg-card-2 hover:bg-white/[0.06] flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-white">{target?.name || lid.slice(0, 8)}</span>
                        <span className="ml-1.5 text-[11px] text-ink-3">{span}</span>
                        {target?.seasons?.[0]?.team && (
                          <p className="text-[11px] text-ink-2 truncate">{target.seasons[0].team}</p>
                        )}
                      </div>
                      <span className="text-[11px] font-mono font-bold text-emerald-300 shrink-0 tabular-nums">
                        거리 {dist.toFixed(3)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {batterQ && (
            <div className="bg-canvas/80 border border-line/70 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold text-white">박스스코어 타구질 · 기대 성적</h3>
                <div className="flex flex-wrap items-center gap-2">
                  {batterQ.luckGap != null && (
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                        batterQ.luckGap <= -0.025
                          ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                          : batterQ.luckGap >= 0.025
                            ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                            : 'bg-card-2 border-line text-ink-2'
                      }`}
                    >
                      {batterQ.luckGap <= -0.025
                        ? `타구질 대비 불운 (${batterQ.luckGap.toFixed(3)}) · 반등 기대`
                        : batterQ.luckGap >= 0.025
                          ? `정타 대비 고효율 (+${batterQ.luckGap.toFixed(3)}) · 행운 동반`
                          : `실력·결과 일치 (${batterQ.luckGap >= 0 ? '+' : ''}${batterQ.luckGap.toFixed(3)})`}
                    </span>
                  )}
                  <span className="text-[11px] font-mono text-ink-3">{batterQ.boxPa}타석 기준</span>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">기대 xwOBA</p>
                  <p className="text-sm font-black font-mono text-amber-300 tabular-nums">{formatRate(batterQ.xwoba)}</p>
                  <p className="text-[11px] font-mono text-ink-3">실제 {formatRate(batterQ.woba)}</p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">기대 xBA</p>
                  <p className="text-sm font-black font-mono text-white tabular-nums">{formatRate(batterQ.xba)}</p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">외야 타구율</p>
                  <p className="text-sm font-black font-mono text-sky-300 tabular-nums">{batterQ.ofPct}%</p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">최근 5G OPS</p>
                  <p className="text-sm font-black font-mono text-emerald-300 tabular-nums">
                    {batterQ.ewma5Ops != null ? batterQ.ewma5Ops.toFixed(3) : '—'}
                  </p>
                </div>
              </div>
              {gameMl?.conformalOps?.beatsBaseline && gameMl.conformalOps.forecasts?.[playerId] && (() => {
                const cf = gameMl.conformalOps!.forecasts[playerId];
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-card-2/80 border border-emerald-500/25 rounded-lg px-3 py-2 text-[11px]">
                    <span className="font-bold text-emerald-300">
                      다변량 GBDT + Conformal 다음 시즌 OPS 예측
                    </span>
                    <span className="font-mono text-white font-bold tabular-nums">
                      예상 {cf.mu.toFixed(3)}{' '}
                      <span className="text-ink-3 font-normal">
                        (90% 구간 {cf.lo90.toFixed(3)} ~ {cf.hi90.toFixed(3)})
                      </span>
                    </span>
                  </div>
                );
              })()}
            </div>
          )}

          {pitcherL && (
            <div className="bg-canvas/80 border border-line/70 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold text-white">박스스코어 투구 부하 · 경기 지배력</h3>
                <span className="text-[11px] font-mono text-ink-3">{pitcherL.g}경기 등판 기준</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">평균 투구수</p>
                  <p className="text-sm font-black font-mono text-white tabular-nums">{pitcherL.avgNp}구</p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">최다 투구수</p>
                  <p className="text-sm font-black font-mono text-amber-300 tabular-nums">{pitcherL.maxNp}구</p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">평균 게임스코어</p>
                  <p className="text-sm font-black font-mono text-brand-soft tabular-nums">{pitcherL.avgGsc}점</p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">단축휴식 등판</p>
                  <p className="text-sm font-black font-mono text-rose-300 tabular-nums">{pitcherL.shortRestPct}%</p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
