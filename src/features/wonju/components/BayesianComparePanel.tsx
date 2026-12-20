import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowLeftRight, Sparkles } from 'lucide-react';
import {
  compareBetaWithRope,
  compareGammaWithRope,
  jsDistance,
  oddsRatioMatchup,
  sampleBetaCurve,
  sampleGammaCurve,
} from '../math/bayesianCompare';
import {
  buildBatterOutcomeProbs,
  buildPitcherOutcomeProbs,
  loadMathPriors,
  resolveStratumKey,
  type MathPriorsData,
} from '../math/mathData';
import { computeBatterStats, computePitcherStats, formatRate } from '../domain';

interface SameRolePanelProps {
  compareType: 'BATTER' | 'PITCHER';
  playerA: any;
  playerB: any;
  statsA: any;
  statsB: any;
  period: string;
}

export function BayesianSameRolePanel({
  compareType,
  playerA,
  playerB,
  statsA,
  statsB,
  period,
}: SameRolePanelProps) {
  const [priors, setPriors] = useState<MathPriorsData | null>(null);
  const [batterMetric, setBatterMetric] = useState<'obp' | 'avg'>('obp');
  const [applyL4, setApplyL4] = useState(false);

  useEffect(() => {
    let alive = true;
    loadMathPriors().then((d) => {
      if (alive && d) setPriors(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  const analysis = useMemo(() => {
    const sA = playerA?.seasons?.[0];
    const sB = playerB?.seasons?.[0];
    const skA = resolveStratumKey(priors, sA ? { ...sA, year: period === 'ALL' ? sA.year : period } : null);
    const skB = resolveStratumKey(priors, sB ? { ...sB, year: period === 'ALL' ? sB.year : period } : null);
    const lmmEff = priors?.translation?.batterOpsLmm?.strataEffects || {};
    const effA = lmmEff[skA] ?? 0;
    const effB = lmmEff[skB] ?? 0;
    const diffStrata = skA !== skB && Math.abs(effA - effB) > 0.005;

    if (compareType === 'BATTER') {
      const priorA = priors?.batterPriors?.[skA];
      const priorB = priors?.batterPriors?.[skB];
      const [a0, b0] = batterMetric === 'obp'
        ? (priorA?.obpBeta || [18, 24])
        : (priorA?.avgBeta || [15, 32]);
      const [a0B, b0B] = batterMetric === 'obp'
        ? (priorB?.obpBeta || [18, 24])
        : (priorB?.avgBeta || [15, 32]);

      const nA = batterMetric === 'obp'
        ? Math.max(0, statsA.ab + statsA.bb + statsA.hbp + (statsA.sf || 0))
        : Math.max(0, statsA.ab);
      const rawXA = batterMetric === 'obp'
        ? Math.max(0, statsA.h + statsA.bb + statsA.hbp)
        : Math.max(0, statsA.h);

      const nB = batterMetric === 'obp'
        ? Math.max(0, statsB.ab + statsB.bb + statsB.hbp + (statsB.sf || 0))
        : Math.max(0, statsB.ab);
      const rawXB = batterMetric === 'obp'
        ? Math.max(0, statsB.h + statsB.bb + statsB.hbp)
        : Math.max(0, statsB.h);

      // Optional L4 stratum translation (project onto ref stratum using ~0.42 OPS->OBP/AVG scaling)
      const scaleFactor = batterMetric === 'obp' ? 0.42 : 0.36;
      const adjRateA = applyL4 && nA > 0 ? Math.min(0.95, Math.max(0.02, rawXA / nA - effA * scaleFactor)) : (nA > 0 ? rawXA / nA : 0);
      const adjRateB = applyL4 && nB > 0 ? Math.min(0.95, Math.max(0.02, rawXB / nB - effB * scaleFactor)) : (nB > 0 ? rawXB / nB : 0);
      const xA = applyL4 ? adjRateA * nA : rawXA;
      const xB = applyL4 ? adjRateB * nB : rawXB;

      const postAA = a0 + xA;
      const postBA = b0 + Math.max(0, nA - xA);
      const postAB = (applyL4 ? a0 : a0B) + xB;
      const postBB = (applyL4 ? b0 : b0B) + Math.max(0, nB - xB);

      const rope = batterMetric === 'obp' ? 0.02 : 0.015;
      const cmp = compareBetaWithRope(postAA, postBA, postAB, postBB, rope, 240, {
        xA,
        nA,
        xB,
        nB,
        a0,
        b0,
      });

      const meanA = postAA / (postAA + postBA);
      const sdA = Math.sqrt((postAA * postBA) / ((postAA + postBA) ** 2 * (postAA + postBA + 1)));
      const meanB = postAB / (postAB + postBB);
      const sdB = Math.sqrt((postAB * postBB) / ((postAB + postBB) ** 2 * (postAB + postBB + 1)));
      const minX = Math.max(0.02, Math.min(meanA - 3.6 * sdA, meanB - 3.6 * sdB));
      const maxX = Math.min(0.98, Math.max(meanA + 3.6 * sdA, meanB + 3.6 * sdB));

      const curveA = sampleBetaCurve(postAA, postBA, minX, maxX, 90);
      const curveB = sampleBetaCurve(postAB, postBB, minX, maxX, 90);

      const probsA = buildBatterOutcomeProbs(statsA, priorA?.dirAlpha);
      const probsB = buildBatterOutcomeProbs(statsB, priorB?.dirAlpha);
      const jsd = jsDistance(probsA, probsB);
      const jsdPct = Math.min(100, Math.round((jsd / Math.sqrt(Math.LN2)) * 100));

      return {
        mode: 'BATTER' as const,
        label: batterMetric === 'obp' ? '출루율 (OBP)' : '타율 (AVG)',
        ropeLabel: `±${rope.toFixed(3)}`,
        diffStrata,
        effDelta: effA - effB,
        cmp,
        meanA,
        meanB,
        nA,
        nB,
        unit: batterMetric === 'obp' ? '타석' : '타수',
        minX,
        maxX,
        curveA,
        curveB,
        formatVal: (v: number) => formatRate(v),
        jsd,
        jsdPct,
        probsA,
        probsB,
      };
    }

    // Pitcher Gamma-Poisson (7-inning ERA)
    const pPriorA = priors?.pitcherPriors?.[skA];
    const pPriorB = priors?.pitcherPriors?.[skB];
    const [a0, b0] = pPriorA?.er7Gamma || [5.2, 0.85];
    const [a0B, b0B] = pPriorB?.er7Gamma || [5.2, 0.85];
    const eA = Math.max(0, statsA.outs / 21.0);
    const eB = Math.max(0, statsB.outs / 21.0);
    const yA = Math.max(0, statsA.er);
    const yB = Math.max(0, statsB.er);
    const postAA = a0 + yA;
    const postBA = b0 + eA;
    const postAB = a0B + yB;
    const postBB = b0B + eB;

    const rope = 0.5;
    const cmp = compareGammaWithRope(postAA, postBA, postAB, postBB, rope, true, {
      yA,
      eA,
      yB,
      eB,
      a0,
      b0,
    });
    const meanA = postAA / postBA;
    const sdA = Math.sqrt(postAA) / postBA;
    const meanB = postAB / postBB;
    const sdB = Math.sqrt(postAB) / postBB;
    const minX = Math.max(0, Math.min(meanA - 3.2 * sdA, meanB - 3.2 * sdB));
    const maxX = Math.min(25, Math.max(meanA + 3.5 * sdA, meanB + 3.5 * sdB, 8));
    const curveA = sampleGammaCurve(postAA, postBA, minX, maxX, 90);
    const curveB = sampleGammaCurve(postAB, postBB, minX, maxX, 90);

    const lgPi = priors?.batterPriors?.[skA]?.pi;
    const probsA = buildPitcherOutcomeProbs(statsA, pPriorA?.dirAlpha, lgPi);
    const probsB = buildPitcherOutcomeProbs(statsB, pPriorB?.dirAlpha, lgPi);
    const jsd = jsDistance(probsA, probsB);
    const jsdPct = Math.min(100, Math.round((jsd / Math.sqrt(Math.LN2)) * 100));

    return {
      mode: 'PITCHER' as const,
      label: '평균자책점 (7이닝 기준)',
      ropeLabel: `±${rope.toFixed(2)}`,
      diffStrata: false,
      effDelta: 0,
      cmp,
      meanA,
      meanB,
      nA: Math.round((statsA.outs / 3) * 10) / 10,
      nB: Math.round((statsB.outs / 3) * 10) / 10,
      unit: '이닝',
      minX,
      maxX,
      curveA,
      curveB,
      formatVal: (v: number) => v.toFixed(2),
      jsd,
      jsdPct,
      probsA,
      probsB,
    };
  }, [applyL4, batterMetric, compareType, period, playerA, playerB, priors, statsA, statsB]);

  // Build SVG paths for overlapping density curves
  const svgW = 560;
  const svgH = 160;
  const padX = 24;
  const padTop = 14;
  const padBot = 24;
  const plotW = svgW - padX * 2;
  const plotH = svgH - padTop - padBot;

  const maxY = Math.max(
    1e-6,
    ...analysis.curveA.map((p) => p.y),
    ...analysis.curveB.map((p) => p.y),
  );
  const mapX = (x: number) => padX + ((x - analysis.minX) / Math.max(1e-6, analysis.maxX - analysis.minX)) * plotW;
  const mapY = (y: number) => padTop + plotH - (y / maxY) * plotH;

  const toAreaPath = (pts: { x: number; y: number }[]) => {
    if (pts.length === 0) return '';
    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${mapX(p.x).toFixed(1)},${mapY(p.y).toFixed(1)}`).join(' ');
    const baseY = (padTop + plotH).toFixed(1);
    return `${line} L${mapX(pts[pts.length - 1].x).toFixed(1)},${baseY} L${mapX(pts[0].x).toFixed(1)},${baseY} Z`;
  };
  const toStrokePath = (pts: { x: number; y: number }[]) =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${mapX(p.x).toFixed(1)},${mapY(p.y).toFixed(1)}`).join(' ');

  const pAPct = Math.round(analysis.cmp.pAWin * 100);
  const pBPct = Math.round(analysis.cmp.pBWin * 100);
  const pTiePct = Math.max(0, 100 - pAPct - pBPct);

  const bfToneCls =
    analysis.cmp.bfTone === 'strong'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
      : analysis.cmp.bfTone === 'moderate'
      ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
      : 'bg-slate-700/60 text-slate-300 border-line';

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => analysis.minX + t * (analysis.maxX - analysis.minX));

  return (
    <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-6 space-y-5">
      {/* Header + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line/70 pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-brand/15 border border-brand/35 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-brand-soft" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-black text-white">베이지안 확률 판정 & 분포 비교</h2>
            <p className="text-[11px] text-ink-3">
              {compareType === 'BATTER' ? 'Beta-Binomial' : 'Gamma-Poisson'} 사후분포 · ROPE {analysis.ropeLabel}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {compareType === 'BATTER' && (
            <div className="inline-flex bg-canvas p-1 rounded-lg">
              {([
                ['obp', '출루율'],
                ['avg', '타율'],
              ] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  onClick={() => setBatterMetric(k)}
                  className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                    batterMetric === k ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}

          {compareType === 'BATTER' && analysis.diffStrata && (
            <label className="inline-flex items-center gap-1.5 bg-canvas px-2.5 py-1.5 rounded-lg cursor-pointer select-none border border-line/70">
              <input
                type="checkbox"
                checked={applyL4}
                onChange={(e) => setApplyL4(e.target.checked)}
                className="accent-brand w-3.5 h-3.5"
              />
              <span className="text-[11px] font-bold text-slate-200 whitespace-nowrap">타 리그 L4 환산</span>
            </label>
          )}

          <span
            title={`log(BF₁₀) = ${analysis.cmp.logBF10.toFixed(2)} (Jeffreys 척도)`}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold border whitespace-nowrap ${bfToneCls}`}
          >
            BF: {analysis.cmp.bfLabel}
          </span>
        </div>
      </div>

      {/* ① 상단 판정 바: ROPE 3색 막대 */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
          <span className="text-brand-soft">
            {playerA.name} 우세 <span className="font-mono text-sm font-black">{pAPct}%</span>
          </span>
          <span className="text-ink-2">
            사실상 동급(ROPE) <span className="font-mono text-slate-200">{pTiePct}%</span>
          </span>
          <span className="text-rose-400">
            {playerB.name} 우세 <span className="font-mono text-sm font-black">{pBPct}%</span>
          </span>
        </div>

        <div className="h-4 w-full rounded-full overflow-hidden flex bg-canvas border border-line/70">
          {pAPct > 0 && (
            <div
              className="h-full bg-gradient-to-r from-brand to-sky-400 transition-all duration-500"
              style={{ width: `${pAPct}%` }}
            />
          )}
          {pTiePct > 0 && (
            <div
              className="h-full bg-slate-600/80 transition-all duration-500"
              style={{ width: `${pTiePct}%` }}
            />
          )}
          {pBPct > 0 && (
            <div
              className="h-full bg-gradient-to-r from-rose-400 to-rose-600 transition-all duration-500"
              style={{ width: `${pBPct}%` }}
            />
          )}
        </div>
      </div>

      {/* ② 중앙 분포 겹침 그래프 (SVG Area) */}
      <div className="bg-canvas/80 border border-line/70 rounded-xl p-3 sm:p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-2">
          <span className="font-bold text-slate-200">
            사후 확률 밀도 곡선 — {analysis.label}
            {compareType === 'PITCHER' && ' (낮을수록 우수)'}
          </span>
          <div className="flex flex-wrap items-center gap-3 font-mono">
            <span className="inline-flex items-center gap-1.5 text-brand-soft">
              <span className="w-2.5 h-2.5 rounded-full bg-brand inline-block" />
              {playerA.name} {analysis.formatVal(analysis.meanA)} ({analysis.nA}{analysis.unit})
            </span>
            <span className="inline-flex items-center gap-1.5 text-rose-400">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />
              {playerB.name} {analysis.formatVal(analysis.meanB)} ({analysis.nB}{analysis.unit})
            </span>
          </div>
        </div>

        <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-36 sm:h-44 overflow-visible">
          <defs>
            <linearGradient id="bayesianFillA" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#5383e8" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#5383e8" stopOpacity="0.04" />
            </linearGradient>
            <linearGradient id="bayesianFillB" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.04" />
            </linearGradient>
          </defs>

          {/* Baseline */}
          <line
            x1={padX}
            y1={padTop + plotH}
            x2={svgW - padX}
            y2={padTop + plotH}
            stroke="#3b3b48"
            strokeWidth="1"
          />

          {/* Areas */}
          <path d={toAreaPath(analysis.curveA)} fill="url(#bayesianFillA)" />
          <path d={toAreaPath(analysis.curveB)} fill="url(#bayesianFillB)" />

          {/* Strokes */}
          <path d={toStrokePath(analysis.curveA)} fill="none" stroke="#8ab0ff" strokeWidth="2.2" />
          <path d={toStrokePath(analysis.curveB)} fill="none" stroke="#fb7185" strokeWidth="2.2" />

          {/* Mean markers */}
          <line
            x1={mapX(analysis.meanA)}
            y1={padTop}
            x2={mapX(analysis.meanA)}
            y2={padTop + plotH}
            stroke="#8ab0ff"
            strokeWidth="1.2"
            strokeDasharray="3 3"
          />
          <line
            x1={mapX(analysis.meanB)}
            y1={padTop}
            x2={mapX(analysis.meanB)}
            y2={padTop + plotH}
            stroke="#fb7185"
            strokeWidth="1.2"
            strokeDasharray="3 3"
          />

          {/* X-axis ticks */}
          {ticks.map((t, idx) => (
            <text
              key={idx}
              x={mapX(t)}
              y={svgH - 6}
              textAnchor="middle"
              fill="#9e9eb1"
              fontSize="10"
              fontFamily="ui-monospace, monospace"
            >
              {analysis.formatVal(t)}
            </text>
          ))}
        </svg>

        <p className="text-[11px] text-ink-3">
          표본({analysis.unit})이 적으면 곡선이 넓게 퍼져 불확실성이 크고, 많을수록 뾰족하게 모입니다.
        </p>
      </div>

      {/* ③ 하단 JSD 플레이 분포 거리 */}
      <div className="bg-canvas/70 border border-line/60 rounded-xl p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-200 inline-flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            JSD 플레이 분포 거리 (타석 결과 7분포 차이)
          </span>
          <span className="font-mono font-bold text-cyan-300">
            JSD {analysis.jsd.toFixed(3)} · 스타일 차이 {analysis.jsdPct}%
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-card-2 overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-amber-400 transition-all duration-500"
            style={{ width: `${Math.max(4, analysis.jsdPct)}%` }}
          />
        </div>
        <div className="flex justify-between text-[11px] text-ink-3">
          <span>0% (거의 동일한 타석 패턴)</span>
          <span>100% (완전히 다른 플레이 분포)</span>
        </div>
      </div>
    </section>
  );
}

// ============================================================================
// 타자 vs 투수 크로스 매치업 (Tango Odds-Ratio 1타석 휠 + 100타석 예상 스탯)
// ============================================================================
interface CrossMatchupPanelProps {
  batter: any;
  pitcher: any;
  period: string;
}

const WHEEL_META = [
  { key: '1B', label: '단타', color: '#38bdf8' },
  { key: '2B', label: '2루타', color: '#818cf8' },
  { key: '3B', label: '3루타', color: '#c084fc' },
  { key: 'HR', label: '홈런', color: '#f43f5e' },
  { key: 'BB_HBP', label: '볼넷·사구', color: '#34d399' },
  { key: 'SO', label: '삼진', color: '#f59e0b' },
  { key: 'OUT', label: '범타 아웃', color: '#64748b' },
];

export function CrossMatchupPanel({ batter, pitcher, period }: CrossMatchupPanelProps) {
  const [priors, setPriors] = useState<MathPriorsData | null>(null);
  const [applyL4, setApplyL4] = useState(true);

  useEffect(() => {
    let alive = true;
    loadMathPriors().then((d) => {
      if (alive && d) setPriors(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  const sim = useMemo(() => {
    const bSeasons = period === 'ALL' ? batter.seasons : batter.seasons.filter((s: any) => String(s.year) === period);
    const pSeasons = period === 'ALL' ? pitcher.seasons : pitcher.seasons.filter((s: any) => String(s.year) === period);
    const bStats = computeBatterStats(bSeasons.length > 0 ? bSeasons : batter.seasons);
    const pStats = computePitcherStats(pSeasons.length > 0 ? pSeasons : pitcher.seasons);

    const skB = resolveStratumKey(priors, batter.seasons[0]);
    const skP = resolveStratumKey(priors, pitcher.seasons[0]);
    const bPrior = priors?.batterPriors?.[skB];
    const pPrior = priors?.pitcherPriors?.[skP];
    const lgPi = bPrior?.pi || [0.22, 0.055, 0.012, 0.025, 0.148, 0.175, 0.365];

    let bProbs = buildBatterOutcomeProbs(bStats, bPrior?.dirAlpha);
    const pProbs = buildPitcherOutcomeProbs(pStats, pPrior?.dirAlpha, lgPi);

    // Optional L4 cross-division translation: shift batter hit/BB vs out odds if batter & pitcher differ in stratum
    const lmmEff = priors?.translation?.batterOpsLmm?.strataEffects || {};
    const deltaEff = (lmmEff[skP] ?? 0) - (lmmEff[skB] ?? 0);
    const diffStrata = skB !== skP && Math.abs(deltaEff) > 0.005;
    if (applyL4 && diffStrata) {
      // Shift hit+walk mass gently by deltaEff * 0.25 (e.g. -0.07 OPS -> ~ -1.8% on-base)
      const shift = Math.max(-0.08, Math.min(0.08, deltaEff * 0.25));
      const onBase = bProbs[0] + bProbs[1] + bProbs[2] + bProbs[3] + bProbs[4];
      const outs = bProbs[5] + bProbs[6];
      const targetOB = Math.min(0.75, Math.max(0.12, onBase + shift));
      const scaleOB = targetOB / Math.max(onBase, 1e-6);
      const scaleOut = (1 - targetOB) / Math.max(outs, 1e-6);
      bProbs = [
        bProbs[0] * scaleOB,
        bProbs[1] * scaleOB,
        bProbs[2] * scaleOB,
        bProbs[3] * scaleOB,
        bProbs[4] * scaleOB,
        bProbs[5] * scaleOut,
        bProbs[6] * scaleOut,
      ];
    }

    const matchup = oddsRatioMatchup(bProbs, pProbs, lgPi);
    const [p1b, p2b, p3b, phr, pbb, pso] = matchup;
    const hitP = p1b + p2b + p3b + phr;
    const obp = hitP + pbb;
    const abFrac = Math.max(0.1, 1 - pbb);
    const avg = hitP / abFrac;
    const slg = (p1b + 2 * p2b + 3 * p3b + 4 * phr) / abFrac;
    const ops = obp + slg;
    const jsd = jsDistance(bProbs, pProbs);

    return {
      matchup,
      bProbs,
      pProbs,
      diffStrata,
      deltaEff,
      proj100: {
        avg,
        obp,
        slg,
        ops,
        hits: hitP * 100,
        hr: phr * 100,
        bb: pbb * 100,
        so: pso * 100,
      },
      jsd,
    };
  }, [applyL4, batter, period, pitcher, priors]);

  // SVG Donut wheel geometry
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  let accFrac = 0;

  return (
    <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-400/35 flex items-center justify-center shrink-0">
            <ArrowLeftRight className="w-4 h-4 text-amber-300" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-black text-white">
              가상 투타 맞대결 — {batter.name} vs {pitcher.name}
            </h2>
            <p className="text-[11px] text-ink-3">Tango (2007) Odds-Ratio 기반 1타석 결과 확률 & 100타석 시뮬레이션</p>
          </div>
        </div>

        {sim.diffStrata && (
          <label className="inline-flex items-center gap-1.5 bg-canvas px-2.5 py-1.5 rounded-lg cursor-pointer select-none border border-line/70">
            <input
              type="checkbox"
              checked={applyL4}
              onChange={(e) => setApplyL4(e.target.checked)}
              className="accent-brand w-3.5 h-3.5"
            />
            <span className="text-[11px] font-bold text-slate-200 whitespace-nowrap">
              타 리그 L4 환산 ({sim.deltaEff >= 0 ? '+' : ''}{sim.deltaEff.toFixed(3)} OPS)
            </span>
          </label>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
        {/* 1타석 결과 휠 */}
        <div className="md:col-span-5 flex flex-col items-center">
          <div className="relative w-44 h-44 flex items-center justify-center">
            <svg viewBox="0 0 150 150" className="w-44 h-44 -rotate-90">
              {sim.matchup.map((prob, idx) => {
                const segLen = prob * circumference;
                const dashOffset = -accFrac * circumference;
                accFrac += prob;
                return (
                  <circle
                    key={WHEEL_META[idx].key}
                    cx="75"
                    cy="75"
                    r={radius}
                    fill="none"
                    stroke={WHEEL_META[idx].color}
                    strokeWidth="20"
                    strokeDasharray={`${segLen} ${circumference}`}
                    strokeDashoffset={dashOffset}
                  />
                );
              })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
              <span className="text-[11px] text-ink-3 font-semibold">출루 확률</span>
              <span className="text-xl font-black font-mono text-white tabular-nums">
                {(sim.proj100.obp * 100).toFixed(1)}%
              </span>
              <span className="text-[11px] font-mono text-amber-300 font-bold">
                OPS {sim.proj100.ops.toFixed(3)}
              </span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] w-full max-w-[260px]">
            {WHEEL_META.map((item, idx) => (
              <div key={item.key} className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: item.color }} />
                  {item.label}
                </span>
                <span className="font-mono font-bold text-white tabular-nums">
                  {(sim.matchup[idx] * 100).toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 100타석 예상 스탯 */}
        <div className="md:col-span-7 space-y-3">
          <h3 className="text-xs font-extrabold text-ink-2">100타석 맞대결 기대 성적 (타자 기준)</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-3">
              <p className="text-[11px] text-ink-3">예상 타율</p>
              <p className="text-lg font-black font-mono text-white tabular-nums">{formatRate(sim.proj100.avg)}</p>
            </div>
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-3">
              <p className="text-[11px] text-ink-3">예상 출루율</p>
              <p className="text-lg font-black font-mono text-emerald-300 tabular-nums">{formatRate(sim.proj100.obp)}</p>
            </div>
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-3">
              <p className="text-[11px] text-ink-3">예상 장타율</p>
              <p className="text-lg font-black font-mono text-sky-300 tabular-nums">{formatRate(sim.proj100.slg)}</p>
            </div>
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-3">
              <p className="text-[11px] text-ink-3">예상 OPS</p>
              <p className="text-lg font-black font-mono text-amber-300 tabular-nums">{sim.proj100.ops.toFixed(3)}</p>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="bg-card-2 rounded-lg p-2.5">
              <p className="text-[11px] text-ink-3">안타</p>
              <p className="text-sm font-black font-mono text-white tabular-nums">{sim.proj100.hits.toFixed(1)}</p>
            </div>
            <div className="bg-card-2 rounded-lg p-2.5">
              <p className="text-[11px] text-ink-3">홈런</p>
              <p className="text-sm font-black font-mono text-rose-300 tabular-nums">{sim.proj100.hr.toFixed(1)}</p>
            </div>
            <div className="bg-card-2 rounded-lg p-2.5">
              <p className="text-[11px] text-ink-3">볼넷·사구</p>
              <p className="text-sm font-black font-mono text-emerald-300 tabular-nums">{sim.proj100.bb.toFixed(1)}</p>
            </div>
            <div className="bg-card-2 rounded-lg p-2.5">
              <p className="text-[11px] text-ink-3">삼진</p>
              <p className="text-sm font-black font-mono text-amber-300 tabular-nums">{sim.proj100.so.toFixed(1)}</p>
            </div>
          </div>

          <p className="text-[11px] text-ink-3 leading-relaxed">
            투수가 리그 평균일 때 타자의 원래 확률을 정확히 보존하는 Odds-Ratio 공식을 적용했습니다.
            표본이 적은 선수는 소속 리그 사전분포(Dirichlet-Multinomial)로 자동 수축됩니다.
          </p>
        </div>
      </div>
    </section>
  );
}
