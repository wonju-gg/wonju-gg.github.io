import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowLeftRight, Camera, Sparkles } from 'lucide-react';
import {
  PITCHER_ER_OVERDISPERSION_PHI,
  PITCHER_WHIP_OVERDISPERSION_PHI,
  compareBatterDirichletWithRope,
  compareBetaWithRope,
  compareGammaWithRope,
  comparePitcherFipWithRope,
  gammaQuantile,
  jsDistance,
  oddsRatioMatchup,
  sampleBetaCurve,
  sampleGammaCurve,
  simulateBayesianCrossMatchup,
} from '../math/bayesianCompare';
import {
  buildBatterOutcomeProbs,
  buildPitcherOutcomeProbs,
  loadMathForecasts,
  loadMathPriors,
  resolveStratumKey,
  type MathForecastsData,
  type MathPriorsData,
} from '../math/mathData';
import { computeBatterStats, computePitcherStats, formatRate } from '../domain';
import type { GeneratedShareCard } from '../shareCard';
import { ShareCardPreviewModal } from './ShareCardPreviewModal';
import { HelpTip, MethodologyDetails } from './Shared';

const DEFAULT_WOBA_WEIGHTS = { BB_HBP: 0.72, '1B': 0.89, '2B': 1.27, '3B': 1.62, HR: 2.1 };

function pickSeasonForPeriod(seasons: any[] | undefined, period: string) {
  if (!seasons || seasons.length === 0) return null;
  if (period !== 'ALL') {
    const found = seasons.find((s) => String(s.year) === period);
    if (found) return found;
  }
  return seasons[0];
}

function buildBatterDirichletAlpha(stats: any, dirAlpha?: number[]): number[] {
  const alpha = dirAlpha && dirAlpha.length === 7 ? dirAlpha : [14, 3.5, 0.7, 1.5, 9, 11, 20];
  const s1 = Math.max(0, (stats.h || 0) - (stats.d2 || 0) - (stats.d3 || 0) - (stats.hr || 0));
  const bipOut = Math.max(0, (stats.ab || 0) - (stats.h || 0) - (stats.so || 0) + (stats.sf || 0));
  const raw = [s1, stats.d2 || 0, stats.d3 || 0, stats.hr || 0, (stats.bb || 0) + (stats.hbp || 0), stats.so || 0, bipOut];
  return raw.map((v, i) => Math.max(0.05, v + alpha[i]));
}

function buildPitcherDirichletAlpha5(stats: any, pitcherAlpha?: number[]): number[] {
  const pAlpha = pitcherAlpha && pitcherAlpha.length === 5 ? pitcherAlpha : [16, 1.5, 11, 11, 20];
  const nonHrH = Math.max(0, (stats.h || 0) - (stats.hr || 0));
  const bipOut = Math.max(0, (stats.outs || 0) - (stats.so || 0));
  const raw5 = [nonHrH, stats.hr || 0, (stats.bb || 0) + (stats.hbp || 0), stats.so || 0, bipOut];
  return raw5.map((v, i) => Math.max(0.05, v + pAlpha[i]));
}

interface SameRolePanelProps {
  compareType: 'BATTER' | 'PITCHER';
  playerA: any;
  playerB: any;
  statsA: any;
  statsB: any;
  period: string;
  eraBasis?: number;
  mlInsights?: any;
  onOpenPlayer?: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}

export function BayesianSameRolePanel({
  compareType,
  playerA,
  playerB,
  statsA,
  statsB,
  period,
  eraBasis = 7,
  mlInsights,
  onOpenPlayer,
}: SameRolePanelProps) {
  const [priors, setPriors] = useState<MathPriorsData | null>(null);
  const [forecasts, setForecasts] = useState<MathForecastsData | null>(null);
  const [batterMetric, setBatterMetric] = useState<'obp' | 'avg' | 'woba' | 'ops'>('obp');
  const [pitcherMetric, setPitcherMetric] = useState<'era' | 'fip' | 'whip'>('era');
  const [applyL4, setApplyL4] = useState(false);
  const [previewCard, setPreviewCard] = useState<GeneratedShareCard | null>(null);

  useEffect(() => {
    let alive = true;
    loadMathPriors().then((d) => {
      if (alive && d) setPriors(d);
    });
    loadMathForecasts().then((d) => {
      if (alive && d) setForecasts(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  const analysis = useMemo(() => {
    const sA = pickSeasonForPeriod(playerA?.seasons, period);
    const sB = pickSeasonForPeriod(playerB?.seasons, period);
    const skA = resolveStratumKey(priors, sA ? { ...sA, year: period === 'ALL' ? sA.year : period } : null);
    const skB = resolveStratumKey(priors, sB ? { ...sB, year: period === 'ALL' ? sB.year : period } : null);
    const lmmEff = priors?.translation?.batterOpsLmm?.strataEffects || {};
    const effA = lmmEff[skA] ?? 0;
    const effB = lmmEff[skB] ?? 0;
    const divA = skA.endsWith('|37') ? '37' : skA.endsWith('|38') ? '38' : '';
    const divB = skB.endsWith('|37') ? '37' : skB.endsWith('|38') ? '38' : '';
    const diffStrata = skA !== skB && (Math.abs(effA - effB) > 0.005 || (Boolean(divA) && Boolean(divB) && divA !== divB));

    if (compareType === 'BATTER') {
      const priorA = priors?.batterPriors?.[skA];
      const priorB = priors?.batterPriors?.[skB];
      const probsA = buildBatterOutcomeProbs(statsA, priorA?.dirAlpha);
      const probsB = buildBatterOutcomeProbs(statsB, priorB?.dirAlpha);
      const jsd = jsDistance(probsA, probsB);
      const jsdPct = Math.min(100, Math.round((jsd / Math.sqrt(Math.LN2)) * 100));

      const obpN_A = Math.max(0, (statsA.ab || 0) + (statsA.bb || 0) + (statsA.hbp || 0) + (statsA.sf || 0));
      const obpX_A = Math.max(0, (statsA.h || 0) + (statsA.bb || 0) + (statsA.hbp || 0));
      const obpN_B = Math.max(0, (statsB.ab || 0) + (statsB.bb || 0) + (statsB.hbp || 0) + (statsB.sf || 0));
      const obpX_B = Math.max(0, (statsB.h || 0) + (statsB.bb || 0) + (statsB.hbp || 0));

      if (batterMetric === 'woba' || batterMetric === 'ops') {
        const wobaW = priors?.markov?.[skA]?.wobaWeights || priors?.markov?.[skB]?.wobaWeights || DEFAULT_WOBA_WEIGHTS;
        const alphaA = buildBatterDirichletAlpha(statsA, priorA?.dirAlpha);
        const alphaB = buildBatterDirichletAlpha(statsB, priorB?.dirAlpha);
        const rope = batterMetric === 'woba' ? 0.015 : 0.03;
        const scale = batterMetric === 'ops' ? 1.0 : 0.43;
        const sim = compareBatterDirichletWithRope({
          alphaA,
          alphaB,
          metric: batterMetric,
          wobaWeights: wobaW,
          rope,
          shiftA: applyL4 ? -effA * scale : 0,
          shiftB: applyL4 ? -effB * scale : 0,
          seedKey: `${playerA.id}:${playerB.id}:${period}:${batterMetric}:${applyL4 ? 1 : 0}`,
        });

        const [a0Obp, b0Obp] = priorA?.obpBeta || [18, 24];
        const bfRes = compareBetaWithRope(a0Obp + obpX_A, b0Obp + Math.max(0, obpN_A - obpX_A), a0Obp + obpX_B, b0Obp + Math.max(0, obpN_B - obpX_B), 0.02, 120, {
          xA: obpX_A,
          nA: obpN_A,
          xB: obpX_B,
          nB: obpN_B,
          a0: a0Obp,
          b0: b0Obp,
        });

        return {
          mode: 'BATTER' as const,
          modelLabel: 'Dirichlet-Multinomial (Monte Carlo 2,500회)',
          label: batterMetric === 'woba' ? '원주 7이닝 wOBA' : '출루+장타 (OPS)',
          ropeLabel: `±${rope.toFixed(3)}`,
          diffStrata,
          effDelta: effA - effB,
          cmp: {
            pAWin: sim.pAWin,
            pTie: sim.pTie,
            pBWin: sim.pBWin,
            logBF10: bfRes.logBF10,
            bfLabel: bfRes.bfLabel,
            bfTone: bfRes.bfTone,
          },
          meanA: sim.meanA,
          meanB: sim.meanB,
          ci90A: sim.ci90A,
          ci90B: sim.ci90B,
          nA: statsA.pa || obpN_A,
          nB: statsB.pa || obpN_B,
          unit: '타석',
          minX: sim.minX,
          maxX: sim.maxX,
          curveA: sim.curveA,
          curveB: sim.curveB,
          formatVal: (v: number) => (batterMetric === 'ops' ? v.toFixed(3) : formatRate(v)),
          jsd,
          jsdPct,
        };
      }

      const [a0, b0] = batterMetric === 'obp'
        ? (priorA?.obpBeta || [18, 24])
        : (priorA?.avgBeta || [15, 32]);
      const [a0B, b0B] = batterMetric === 'obp'
        ? (priorB?.obpBeta || [18, 24])
        : (priorB?.avgBeta || [15, 32]);

      const nA = batterMetric === 'obp' ? obpN_A : Math.max(0, statsA.ab || 0);
      const rawXA = batterMetric === 'obp' ? obpX_A : Math.max(0, statsA.h || 0);
      const nB = batterMetric === 'obp' ? obpN_B : Math.max(0, statsB.ab || 0);
      const rawXB = batterMetric === 'obp' ? obpX_B : Math.max(0, statsB.h || 0);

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

      return {
        mode: 'BATTER' as const,
        modelLabel: 'Beta-Binomial 사후분포',
        label: batterMetric === 'obp' ? '출루율 (OBP)' : '타율 (AVG)',
        ropeLabel: `±${rope.toFixed(3)}`,
        diffStrata,
        effDelta: effA - effB,
        cmp,
        meanA,
        meanB,
        ci90A: [Math.max(0, meanA - 1.645 * sdA), Math.min(1, meanA + 1.645 * sdA)] as [number, number],
        ci90B: [Math.max(0, meanB - 1.645 * sdB), Math.min(1, meanB + 1.645 * sdB)] as [number, number],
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
      };
    }

    // Pitcher Gamma-Poisson (ERA7 / FIP7 / WHIP)
    const pPriorA = priors?.pitcherPriors?.[skA];
    const pPriorB = priors?.pitcherPriors?.[skB];
    const eraRatio = mlInsights?.divisionConversion?.pitcher?.eraRatioBukwonOverYeongseo ?? 1.041;
    const multA = applyL4 && divA === '38' ? eraRatio : 1;
    const multB = applyL4 && divB === '38' ? eraRatio : 1;

    const lgPiA = priors?.batterPriors?.[skA]?.pi;
    const lgPiB = priors?.batterPriors?.[skB]?.pi || lgPiA;
    const probsA = buildPitcherOutcomeProbs(statsA, pPriorA?.dirAlpha, lgPiA);
    const probsB = buildPitcherOutcomeProbs(statsB, pPriorB?.dirAlpha, lgPiB);
    const jsd = jsDistance(probsA, probsB);
    const jsdPct = Math.min(100, Math.round((jsd / Math.sqrt(Math.LN2)) * 100));

    if (pitcherMetric === 'whip') {
      const a0 = 14.0;
      const b0 = 8.0;
      const eA = Math.max(0, (statsA.outs || 0) / 3.0);
      const eB = Math.max(0, (statsB.outs || 0) / 3.0);
      const rawYA = Math.max(0, (statsA.h || 0) + (statsA.bb || 0));
      const rawYB = Math.max(0, (statsB.h || 0) + (statsB.bb || 0));
      const yA = rawYA * Math.sqrt(multA);
      const yB = rawYB * Math.sqrt(multB);
      const postAA = a0 + yA;
      const postBA = b0 + eA;
      const postAB = a0 + yB;
      const postBB = b0 + eB;
      const rope = 0.15;
      const phi = PITCHER_WHIP_OVERDISPERSION_PHI;
      const cmp = compareGammaWithRope(postAA, postBA, postAB, postBB, rope, true, { yA, eA, yB, eB, a0, b0 }, phi);
      const meanA = postAA / postBA;
      const sdA = Math.sqrt(postAA) / postBA * Math.sqrt(phi);
      const meanB = postAB / postBB;
      const sdB = Math.sqrt(postAB) / postBB * Math.sqrt(phi);
      const minX = Math.max(0.2, Math.min(meanA - 3.2 * sdA, meanB - 3.2 * sdB));
      const maxX = Math.min(6, Math.max(meanA + 3.4 * sdA, meanB + 3.4 * sdB, 2.5));
      return {
        mode: 'PITCHER' as const,
        modelLabel: `Gamma-Poisson 사후분포 (수비·운 분리 WHIP · 과분산 φ=${phi} 보정)`,
        label: '이닝당 출루허용 (WHIP)',
        ropeLabel: `±${rope.toFixed(2)}`,
        diffStrata,
        effDelta: 0,
        cmp,
        meanA,
        meanB,
        ci90A: [gammaQuantile(0.05, postAA / phi, postBA / phi), gammaQuantile(0.95, postAA / phi, postBA / phi)] as [number, number],
        ci90B: [gammaQuantile(0.05, postAB / phi, postBB / phi), gammaQuantile(0.95, postAB / phi, postBB / phi)] as [number, number],
        nA: Math.round(((statsA.outs || 0) / 3) * 10) / 10,
        nB: Math.round(((statsB.outs || 0) / 3) * 10) / 10,
        unit: '이닝',
        minX,
        maxX,
        curveA: sampleGammaCurve(postAA / phi, postBA / phi, minX, maxX, 90),
        curveB: sampleGammaCurve(postAB / phi, postBB / phi, minX, maxX, 90),
        formatVal: (v: number) => v.toFixed(2),
        jsd,
        jsdPct,
      };
    }

    const [a0, b0] = pPriorA?.er7Gamma || [5.2, 0.85];
    const [a0B, b0B] = pPriorB?.er7Gamma || [5.2, 0.85];
    const eA = Math.max(0, (statsA.outs || 0) / 21.0);
    const eB = Math.max(0, (statsB.outs || 0) / 21.0);
    const ipA = Math.max(0, (statsA.outs || 0) / 3.0);
    const ipB = Math.max(0, (statsB.outs || 0) / 3.0);

    const basisScale = Math.max(1, eraBasis) / 7;

    if (pitcherMetric === 'fip') {
      const hrA = Math.max(0, statsA.hr || 0);
      const bbA = Math.max(0, (statsA.bb || 0) - (statsA.ibb || 0) + (statsA.hbp || 0));
      const soA = Math.max(0, statsA.so || 0);
      const hrB = Math.max(0, statsB.hr || 0);
      const bbB = Math.max(0, (statsB.bb || 0) - (statsB.ibb || 0) + (statsB.hbp || 0));
      const soB = Math.max(0, statsB.so || 0);

      const core7A = ipA > 0 ? ((13 * hrA + 3 * bbA - 2 * soA) / ipA) * (7 / 9) : 0;
      const core7B = ipB > 0 ? ((13 * hrB + 3 * bbB - 2 * soB) / ipB) * (7 / 9) : 0;
      const cFip7A = statsA.fip != null && ipA > 0 ? (statsA.fip * 7) / Math.max(1, eraBasis) - core7A : 7.84;
      const cFip7B = statsB.fip != null && ipB > 0 ? (statsB.fip * 7) / Math.max(1, eraBasis) - core7B : 7.84;

      const dAlpha = pPriorA?.dirAlpha;
      const outsMass = dAlpha && dAlpha.length === 5 ? Math.max(1e-3, dAlpha[3] + dAlpha[4]) : 0;
      const fipPriors = outsMass > 0 && dAlpha
        ? {
            hrRate: (3 * dAlpha[1]) / outsMass,
            bbRate: (3 * dAlpha[2]) / outsMass,
            soRate: (3 * dAlpha[3]) / outsMass,
            priorIp: 7,
          }
        : { hrRate: 0.09, bbRate: 0.65, soRate: 0.80, priorIp: 7 };

      const rope = 0.5;
      const sim = comparePitcherFipWithRope({
        hrA,
        bbA,
        soA,
        ipA,
        cFip7A,
        hrB,
        bbB,
        soB,
        ipB,
        cFip7B,
        priors: fipPriors,
        multA,
        multB,
        rope,
        seedKey: `fip|${playerA.id}|${playerB.id}|${period}|${applyL4 ? 'L4' : 'raw'}`,
      });

      return {
        mode: 'PITCHER' as const,
        modelLabel: `3-성분 독립 Gamma-Poisson FIP(${eraBasis}이닝)`,
        label: `수비무관 평균자책점 FIP (${eraBasis}이닝)`,
        ropeLabel: `±${(rope * basisScale).toFixed(2)}`,
        diffStrata,
        effDelta: 0,
        cmp: {
          pAWin: sim.pAWin,
          pTie: sim.pTie,
          pBWin: sim.pBWin,
          logBF10: sim.logBF10,
          bfLabel: sim.bfLabel,
          bfTone: sim.bfTone,
        },
        meanA: sim.meanA * basisScale,
        meanB: sim.meanB * basisScale,
        ci90A: [sim.ci90A[0] * basisScale, sim.ci90A[1] * basisScale] as [number, number],
        ci90B: [sim.ci90B[0] * basisScale, sim.ci90B[1] * basisScale] as [number, number],
        nA: Math.round(ipA * 10) / 10,
        nB: Math.round(ipB * 10) / 10,
        unit: '이닝',
        minX: sim.minX * basisScale,
        maxX: sim.maxX * basisScale,
        curveA: sim.curveA.map((p) => ({ x: p.x * basisScale, y: p.y / basisScale })),
        curveB: sim.curveB.map((p) => ({ x: p.x * basisScale, y: p.y / basisScale })),
        formatVal: (v: number) => v.toFixed(2),
        jsd,
        jsdPct,
      };
    }

    const rawY_A = Math.max(0, statsA.er || 0);
    const rawY_B = Math.max(0, statsB.er || 0);

    const yA = rawY_A * multA;
    const yB = rawY_B * multB;
    const postAA = a0 + yA;
    const postBA = b0 + eA;
    const postAB = (applyL4 ? a0 : a0B) + yB;
    const postBB = (applyL4 ? b0 : b0B) + eB;

    const rope = 0.5;
    const phi = PITCHER_ER_OVERDISPERSION_PHI;
    const cmp = compareGammaWithRope(postAA, postBA, postAB, postBB, rope, true, {
      yA,
      eA,
      yB,
      eB,
      a0,
      b0,
    }, phi);
    const meanA = postAA / postBA;
    const sdA = Math.sqrt(postAA) / postBA * Math.sqrt(phi);
    const meanB = postAB / postBB;
    const sdB = Math.sqrt(postAB) / postBB * Math.sqrt(phi);
    const minX = Math.max(0, Math.min(meanA - 3.2 * sdA, meanB - 3.2 * sdB));
    const maxX = Math.min(25, Math.max(meanA + 3.5 * sdA, meanB + 3.5 * sdB, 8));
    const curveA = sampleGammaCurve(postAA / phi, postBA / phi, minX, maxX, 90);
    const curveB = sampleGammaCurve(postAB / phi, postBB / phi, minX, maxX, 90);

    return {
      mode: 'PITCHER' as const,
      modelLabel: `Gamma-Poisson 사후분포 (ERA · 과분산 φ=${phi} 보정)`,
      label: `평균자책점 ERA (${eraBasis}이닝)`,
      ropeLabel: `±${(rope * basisScale).toFixed(2)}`,
      diffStrata,
      effDelta: 0,
      cmp,
      meanA: meanA * basisScale,
      meanB: meanB * basisScale,
      ci90A: [
        gammaQuantile(0.05, postAA / phi, postBA / phi) * basisScale,
        gammaQuantile(0.95, postAA / phi, postBA / phi) * basisScale,
      ] as [number, number],
      ci90B: [
        gammaQuantile(0.05, postAB / phi, postBB / phi) * basisScale,
        gammaQuantile(0.95, postAB / phi, postBB / phi) * basisScale,
      ] as [number, number],
      nA: Math.round(((statsA.outs || 0) / 3) * 10) / 10,
      nB: Math.round(((statsB.outs || 0) / 3) * 10) / 10,
      unit: '이닝',
      minX: minX * basisScale,
      maxX: maxX * basisScale,
      curveA: curveA.map((p) => ({ x: p.x * basisScale, y: p.y / basisScale })),
      curveB: curveB.map((p) => ({ x: p.x * basisScale, y: p.y / basisScale })),
      formatVal: (v: number) => v.toFixed(2),
      jsd,
      jsdPct,
    };
  }, [applyL4, batterMetric, compareType, eraBasis, mlInsights, period, pitcherMetric, playerA, playerB, priors, statsA, statsB]);

  const mlContext = useMemo(() => {
    if (compareType === 'BATTER') {
      const fcA = forecasts?.ops?.forecasts?.[playerA?.id];
      const fcB = forecasts?.ops?.forecasts?.[playerB?.id];
      const xA = mlInsights?.batterExpected?.[playerA?.id];
      const xB = mlInsights?.batterExpected?.[playerB?.id];
      return { fcA, fcB, xA, xB, model: forecasts?.ops?.selectedModel || 'kalman' };
    }
    const pXA = mlInsights?.pitcherExpected?.[playerA?.id];
    const pXB = mlInsights?.pitcherExpected?.[playerB?.id];
    return { pXA, pXB };
  }, [compareType, forecasts, mlInsights, playerA?.id, playerB?.id]);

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
  // 판정 요약의 '근거 1줄' — BF 단계(근거 강함 / 보통 / 미미)를 쉬운 말로 한 줄 설명
  const bfSentence =
    analysis.cmp.bfTone === 'strong'
      ? '차이가 우연일 가능성이 낮아요'
      : analysis.cmp.bfTone === 'moderate'
      ? '차이가 있을 가능성이 더 커요'
      : '표본이 적어 우연일 수 있어요';

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => analysis.minX + t * (analysis.maxX - analysis.minX));

  return (
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-6 space-y-3 sm:space-y-5">
      {/* Header — 제목만 (지표 선택·BF·결투 카드 컨트롤은 판정 요약 아래로 이동) */}
      <div className="flex items-center gap-2 min-w-0 border-b border-line/70 pb-2 sm:pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-white/[0.05] border border-line flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-gold-soft" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-black text-white inline-flex items-center gap-1.5">
              예상 성적 & 승리 확률 비교
              <HelpTip
                text="관측된 기록으로 '누가 더 나을 확률'을 계산하고, 과거 기록 추세로 다음 시즌 예상 성적을 계산합니다. 두 선수의 실력 차이가 우연인지 함께 판정합니다."
                label="예상 성적·승리 확률 비교 설명"
                align="left"
              />
            </h2>
            <p className="text-[11px] text-ink-3">확률 기반 비교 · 동급 허용 범위 {analysis.ropeLabel}</p>
          </div>
        </div>
      </div>

      {/* ① 판정 요약 — 차트 바로 위. 모바일(390)·PC(1440) 첫 화면에 '누구 우세 XX%'가 즉시 보이게 최상단에 배치 */}
      <div
        data-testid="compare-verdict"
        className="rounded-xl sm:border sm:border-line/70 sm:bg-canvas/70 sm:px-4 sm:py-3 space-y-1.5 sm:space-y-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
          <span className="text-brand-soft">
            {onOpenPlayer ? (
              <button
                type="button"
                onClick={() => onOpenPlayer(playerA.id, compareType)}
                title={`${playerA.name} 선수 도감 보기`}
                className="cursor-pointer hover:underline"
              >
                {playerA.name}
              </button>
            ) : (
              playerA.name
            )}{' '}
            우세 <span className="font-mono text-sm font-black">{pAPct}%</span>
          </span>
          <span className="text-ink-2">
            사실상 동급 <span className="font-mono text-slate-200">{pTiePct}%</span>
          </span>
          <span className="text-rose-400">
            {onOpenPlayer ? (
              <button
                type="button"
                onClick={() => onOpenPlayer(playerB.id, compareType)}
                title={`${playerB.name} 선수 도감 보기`}
                className="cursor-pointer hover:underline"
              >
                {playerB.name}
              </button>
            ) : (
              playerB.name
            )}{' '}
            우세 <span className="font-mono text-sm font-black">{pBPct}%</span>
          </span>
        </div>

        <div className="h-3.5 sm:h-4 w-full rounded-full overflow-hidden flex bg-canvas border border-line/70">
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
        <p data-testid="compare-verdict-basis" className="text-[11px] text-ink-2 leading-snug">
          근거: {bfSentence} · {analysis.label} 기준
        </p>
      </div>

      {/* 지표 선택 · L4 환산 · BF · 결투 카드 — 판정 요약 바로 아래, 차트 위 */}
      <div className="flex flex-wrap items-center gap-2">
        {compareType === 'BATTER' ? (
          <div className="inline-flex bg-canvas p-1 rounded-lg">
            {([
              ['obp', '출루율'],
              ['avg', '타율'],
              ['woba', 'wOBA'],
              ['ops', 'OPS'],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setBatterMetric(k)}
                className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                  batterMetric === k ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        ) : (
          <div className="inline-flex bg-canvas p-1 rounded-lg">
            {([
              ['era', 'ERA(7이닝)'],
              ['fip', 'FIP(7이닝)'],
              ['whip', 'WHIP'],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setPitcherMetric(k)}
                className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                  pitcherMetric === k ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        )}

        {analysis.diffStrata && (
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
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold border whitespace-nowrap ${bfToneCls}`}
        >
          BF: {analysis.cmp.bfLabel}
          <HelpTip
            text="베이즈 팩터(BF)는 두 선수의 차이가 우연이 아니라는 증거의 강도입니다. 10 이상 '근거 강함', 3 이상 '근거 보통', 그 미만 '표본 부족/차이 미미'로 해석합니다."
            label="베이즈 팩터 설명"
            align="right"
          />
        </span>

        <button
          type="button"
          onClick={async () => {
            const { renderDuelShareCard } = await import('../shareCard');
            const sA = pickSeasonForPeriod(playerA?.seasons, period);
            const sB = pickSeasonForPeriod(playerB?.seasons, period);
            const subMetrics =
              compareType === 'BATTER'
                ? [
                    {
                      label: '타율 (AVG)',
                      a: formatRate(statsA.avg),
                      b: formatRate(statsB.avg),
                      winner: (statsA.avg > statsB.avg ? 'A' : statsB.avg > statsA.avg ? 'B' : 'TIE') as 'A' | 'B' | 'TIE',
                    },
                    {
                      label: '출루율 (OBP)',
                      a: formatRate(statsA.obp),
                      b: formatRate(statsB.obp),
                      winner: (statsA.obp > statsB.obp ? 'A' : statsB.obp > statsA.obp ? 'B' : 'TIE') as 'A' | 'B' | 'TIE',
                    },
                    {
                      label: '장타율 (SLG)',
                      a: formatRate(statsA.slg),
                      b: formatRate(statsB.slg),
                      winner: (statsA.slg > statsB.slg ? 'A' : statsB.slg > statsA.slg ? 'B' : 'TIE') as 'A' | 'B' | 'TIE',
                    },
                    {
                      label: 'OPS',
                      a: statsA.ops.toFixed(3),
                      b: statsB.ops.toFixed(3),
                      winner: (statsA.ops > statsB.ops ? 'A' : statsB.ops > statsA.ops ? 'B' : 'TIE') as 'A' | 'B' | 'TIE',
                    },
                  ]
                : [
                    {
                      label: `ERA (${eraBasis}이닝)`,
                      a: statsA.eraSafe != null ? statsA.eraSafe.toFixed(2) : '—',
                      b: statsB.eraSafe != null ? statsB.eraSafe.toFixed(2) : '—',
                      winner:
                        statsA.eraSafe != null && statsB.eraSafe != null
                          ? statsA.eraSafe < statsB.eraSafe
                            ? ('A' as const)
                            : statsB.eraSafe < statsA.eraSafe
                              ? ('B' as const)
                              : ('TIE' as const)
                          : ('TIE' as const),
                    },
                    {
                      label: 'WHIP',
                      a: statsA.whipSafe != null ? statsA.whipSafe.toFixed(2) : '—',
                      b: statsB.whipSafe != null ? statsB.whipSafe.toFixed(2) : '—',
                      winner:
                        statsA.whipSafe != null && statsB.whipSafe != null
                          ? statsA.whipSafe < statsB.whipSafe
                            ? ('A' as const)
                            : statsB.whipSafe < statsA.whipSafe
                              ? ('B' as const)
                              : ('TIE' as const)
                          : ('TIE' as const),
                    },
                    {
                      label: '9이닝 탈삼진',
                      a: statsA.k9Safe != null ? statsA.k9Safe.toFixed(1) : '—',
                      b: statsB.k9Safe != null ? statsB.k9Safe.toFixed(1) : '—',
                      winner:
                        statsA.k9Safe != null && statsB.k9Safe != null
                          ? statsA.k9Safe > statsB.k9Safe
                            ? ('A' as const)
                            : statsB.k9Safe > statsA.k9Safe
                              ? ('B' as const)
                              : ('TIE' as const)
                          : ('TIE' as const),
                    },
                    {
                      label: 'FIP (참고)',
                      a: statsA.fip != null ? statsA.fip.toFixed(2) : '—',
                      b: statsB.fip != null ? statsB.fip.toFixed(2) : '—',
                      winner:
                        statsA.fip != null && statsB.fip != null
                          ? statsA.fip < statsB.fip
                            ? ('A' as const)
                            : statsB.fip < statsA.fip
                              ? ('B' as const)
                              : ('TIE' as const)
                          : ('TIE' as const),
                    },
                  ];

            const card = renderDuelShareCard({
              mode: 'SAME_ROLE',
              role: compareType,
              periodLabel: period === 'ALL' ? '원주 리그 통산' : `${period} 시즌`,
              metricLabel: analysis.label,
              nameA: playerA.name,
              teamA: sA?.team || '소속 미상',
              leagueA: sA?.league || '원주 리그',
              tierA: '',
              valA: analysis.formatVal(analysis.meanA),
              sampleA: `${analysis.nA}${analysis.unit}`,
              nameB: playerB.name,
              teamB: sB?.team || '소속 미상',
              leagueB: sB?.league || '원주 리그',
              tierB: '',
              valB: analysis.formatVal(analysis.meanB),
              sampleB: `${analysis.nB}${analysis.unit}`,
              pAGtB: analysis.cmp.pAWin,
              pRope: analysis.cmp.pTie,
              pBGtA: analysis.cmp.pBWin,
              bfLabel: `BF: ${analysis.cmp.bfLabel}`,
              subMetrics,
            });
            if (card) setPreviewCard(card);
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-[11px] font-bold text-amber-200 whitespace-nowrap transition-colors"
        >
          <Camera className="w-3 h-3 text-amber-300" />
          결투 카드
        </button>
      </div>

      {/* ② 중앙 분포 겹침 그래프 (SVG Area) */}
      <div data-testid="compare-dist-chart" className="bg-canvas/80 border border-line/70 rounded-xl p-3 sm:p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-2">
          <span className="font-bold text-slate-200">
            예상 성적 분포 — {analysis.label}
            {compareType === 'PITCHER' && ' (낮을수록 우수)'}
          </span>
          <div className="flex flex-wrap items-center gap-3 font-mono">
            <span className="inline-flex items-center gap-1.5 text-brand-soft">
              <span className="w-2.5 h-2.5 rounded-full bg-brand inline-block" />
              {onOpenPlayer ? (
                <button
                  type="button"
                  onClick={() => onOpenPlayer(playerA.id, compareType)}
                  title={`${playerA.name} 선수 도감 보기`}
                  className="cursor-pointer font-bold hover:underline"
                >
                  {playerA.name}
                </button>
              ) : (
                playerA.name
              )}{' '}
              {analysis.formatVal(analysis.meanA)} [{analysis.formatVal(analysis.ci90A[0])}~{analysis.formatVal(analysis.ci90A[1])}] ({analysis.nA}{analysis.unit})
            </span>
            <span className="inline-flex items-center gap-1.5 text-rose-400">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />
              {onOpenPlayer ? (
                <button
                  type="button"
                  onClick={() => onOpenPlayer(playerB.id, compareType)}
                  title={`${playerB.name} 선수 도감 보기`}
                  className="cursor-pointer font-bold hover:underline"
                >
                  {playerB.name}
                </button>
              ) : (
                playerB.name
              )}{' '}
              {analysis.formatVal(analysis.meanB)} [{analysis.formatVal(analysis.ci90B[0])}~{analysis.formatVal(analysis.ci90B[1])}] ({analysis.nB}{analysis.unit})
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

          <line
            x1={padX}
            y1={padTop + plotH}
            x2={svgW - padX}
            y2={padTop + plotH}
            stroke="#3b3b48"
            strokeWidth="1"
          />

          <path d={toAreaPath(analysis.curveA)} fill="url(#bayesianFillA)" />
          <path d={toAreaPath(analysis.curveB)} fill="url(#bayesianFillB)" />

          <path d={toStrokePath(analysis.curveA)} fill="none" stroke="#8ab0ff" strokeWidth="2.2" />
          <path d={toStrokePath(analysis.curveB)} fill="none" stroke="#fb7185" strokeWidth="2.2" />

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

          {ticks.map((t, idx) => (
            <text
              key={idx}
              x={mapX(t)}
              y={svgH - 6}
              textAnchor="middle"
              fill="#9e9eb1"
              fontSize="11"
              fontFamily="ui-monospace, monospace"
            >
              {analysis.formatVal(t)}
            </text>
          ))}
        </svg>

        <p className="text-[11px] text-ink-3">
          대괄호 `[하한~상한]`은 90% 예상 범위입니다. 표본({analysis.unit})이 적으면 곡선이 넓게 퍼지고, 많을수록 뾰족하게 모입니다.
        </p>
      </div>

      {/* ML 기대 성적 & Kalman 추세 참고 */}
      {compareType === 'BATTER' && (mlContext.fcA || mlContext.fcB || mlContext.xA || mlContext.xB) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {[
            { id: playerA.id, name: playerA.name, fc: mlContext.fcA, x: mlContext.xA, cls: 'border-brand/35 text-brand-soft' },
            { id: playerB.id, name: playerB.name, fc: mlContext.fcB, x: mlContext.xB, cls: 'border-rose-500/35 text-rose-400' },
          ].map((item, idx) => (
            <div key={idx} className={`bg-canvas/70 border rounded-xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2 text-[11px] ${item.cls}`}>
              <span className="font-bold inline-flex items-center gap-1 min-w-0">
                {onOpenPlayer ? (
                  <button
                    type="button"
                    onClick={() => onOpenPlayer(item.id, compareType)}
                    title={`${item.name} 선수 도감 보기`}
                    className="cursor-pointer hover:underline whitespace-nowrap"
                  >
                    {item.name}
                  </button>
                ) : (
                  item.name
                )}{' '}
                <span className="whitespace-nowrap">ML 전망</span>
                <HelpTip
                  text="ML(머신러닝) 모델이 과거 추세와 나이·표본 수를 반영해 다음 시즌 성적을 예상한 값입니다. 괄호(±)는 예상 범위이고, xOPS·xAVG는 운을 걷어낸 기대 OPS·기대 타율입니다."
                  label="ML 전망 설명"
                  align="left"
                />
              </span>
              <div className="flex flex-wrap items-center justify-start sm:justify-end gap-x-2 gap-y-0.5 font-mono text-slate-200">
                {item.fc && (
                  <span>
                    다음 시즌 예상 OPS <strong>{item.fc.mu.toFixed(3)}</strong> (±{(1.645 * item.fc.sd).toFixed(3)})
                  </span>
                )}
                {item.x && (
                  <span className="text-amber-300">
                    기대 OPS {item.x.ops.toFixed(3)} · 기대 타율 {formatRate(item.x.avg)}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {compareType === 'PITCHER' && (mlContext.pXA || mlContext.pXB) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {[
            { id: playerA.id, name: playerA.name, px: mlContext.pXA, cls: 'border-brand/35 text-brand-soft' },
            { id: playerB.id, name: playerB.name, px: mlContext.pXB, cls: 'border-rose-500/35 text-rose-400' },
          ].map((item, idx) => (
            <div key={idx} className={`bg-canvas/70 border rounded-xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2 text-[11px] ${item.cls}`}>
              <span className="font-bold inline-flex items-center gap-1 min-w-0">
                {onOpenPlayer ? (
                  <button
                    type="button"
                    onClick={() => onOpenPlayer(item.id, compareType)}
                    title={`${item.name} 선수 도감 보기`}
                    className="cursor-pointer hover:underline whitespace-nowrap"
                  >
                    {item.name}
                  </button>
                ) : (
                  item.name
                )}{' '}
                <span className="whitespace-nowrap">ML 기대 ERA</span>
                <HelpTip
                  text="ML(머신러닝) 모델이 과거 추세를 바탕으로 다음 시즌 7이닝 기준 평균자책(ERA)을 예상한 값입니다. 낮을수록 좋습니다."
                  label="ML 기대 ERA 설명"
                  align="left"
                />
              </span>
              <span className="font-mono text-amber-300 font-bold">
                {item.px ? `기대 ERA(7이닝) ${item.px.era7.toFixed(2)}` : '데이터 없음'}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* ③ 하단 JSD 분포 차이 (타자=타석 결과 7분류 / 투수=허용한 타석 결과 7분류) */}
      <div className="bg-canvas/70 border border-line/60 rounded-xl p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-200 inline-flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            {compareType === 'PITCHER'
              ? '투구 유형 분포 차이 (상대 타자에게 허용한 결과 7분류)'
              : '플레이 스타일 분포 차이 (타석 결과 7분류 차이)'}
            <HelpTip
              text="두 선수의 타석·투구 결과 분포가 얼마나 다른지 0~100%로 나타낸 값입니다. 클수록 플레이 스타일이 다릅니다."
              label="플레이 스타일 분포 차이 설명"
              align="left"
            />
          </span>
          <span className="font-mono font-bold text-cyan-300">
            스타일 차이 {analysis.jsdPct}%
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-card-2 overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-amber-400 transition-all duration-500"
            style={{ width: `${Math.max(4, analysis.jsdPct)}%` }}
          />
        </div>
        <div className="flex justify-between text-[11px] text-ink-3">
          <span>{compareType === 'PITCHER' ? '0% (거의 동일한 투구 패턴)' : '0% (거의 동일한 타석 패턴)'}</span>
          <span>100% (완전히 다른 분포)</span>
        </div>
      </div>

      <MethodologyDetails>
        <p>
          • 사후분포 모형: {analysis.modelLabel} · 동급 허용 범위(ROPE) {analysis.ropeLabel} — 두 선수의 차이가 이 범위 안이면
          '사실상 동급'으로 봅니다.
        </p>
        {compareType === 'PITCHER' && pitcherMetric !== 'fip' && (
          <p>
            • 과분산 보정: 실제 자책점·WHIP는 포아송 분산보다 커서(같은 투수 시즌 간 잔차 분산비 ER φ≈3.0~3.5 · WHIP φ≈2.35)
            사후분포 분산을 φ배로 키우고 베이즈 팩터는 1/φ로 감쇠해 확률을 보수적으로 봅니다 — 자책점 φ={PITCHER_ER_OVERDISPERSION_PHI} · WHIP φ={PITCHER_WHIP_OVERDISPERSION_PHI}.
          </p>
        )}
        <p>
          • 베이즈 팩터(BF): log(BF₁₀) = {analysis.cmp.logBF10.toFixed(2)} (Jeffreys 척도). 10 이상 '근거 강함',
          3 이상 '근거 보통', 그 미만은 '차이 미미·표본 부족'으로 해석합니다. BF는 두 선수의 차이가 우연이 아니라는 증거의 강도입니다.
        </p>
        <p>
          • JSD(젠슨-섀넌 거리): 두 선수의 결과 분포 차이를 0~100%로 환산한 값입니다.
          현재 JSD {analysis.jsd.toFixed(3)} · 스타일 차이 {analysis.jsdPct}%.
        </p>
        <p>
          • 90% 예상 범위와 다음 시즌 예상 성적은 {mlContext.model === 'marcel' ? 'Marcel' : 'Kalman'} 추세 모형을 사용합니다.
        </p>
      </MethodologyDetails>
      <ShareCardPreviewModal card={previewCard} onClose={() => setPreviewCard(null)} />
    </section>
  );
}

// ============================================================================
// 타자 vs 투수 크로스 매치업 (Tango Odds-Ratio + Dirichlet 90% 신용구간)
// ============================================================================
interface CrossMatchupPanelProps {
  batter: any;
  pitcher: any;
  period: string;
  mlInsights?: any;
  onOpenPlayer?: (id: string, type?: 'BATTER' | 'PITCHER') => void;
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

export function CrossMatchupPanel({ batter, pitcher, period, mlInsights, onOpenPlayer }: CrossMatchupPanelProps) {
  const [priors, setPriors] = useState<MathPriorsData | null>(null);
  const [forecasts, setForecasts] = useState<MathForecastsData | null>(null);
  const [applyL4, setApplyL4] = useState(true);
  const [previewCard, setPreviewCard] = useState<GeneratedShareCard | null>(null);

  useEffect(() => {
    let alive = true;
    loadMathPriors().then((d) => {
      if (alive && d) setPriors(d);
    });
    loadMathForecasts().then((d) => {
      if (alive && d) setForecasts(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  const sim = useMemo(() => {
    const bSeasons = period === 'ALL' ? batter.seasons : batter.seasons.filter((s: any) => String(s.year) === period);
    const pSeasons = period === 'ALL' ? pitcher.seasons : pitcher.seasons.filter((s: any) => String(s.year) === period);
    const bFallback = period !== 'ALL' && bSeasons.length === 0;
    const pFallback = period !== 'ALL' && pSeasons.length === 0;

    const bStats = computeBatterStats(bSeasons.length > 0 ? bSeasons : batter.seasons);
    const pStats = computePitcherStats(pSeasons.length > 0 ? pSeasons : pitcher.seasons);

    const sB = pickSeasonForPeriod(batter.seasons, bFallback ? 'ALL' : period);
    const sP = pickSeasonForPeriod(pitcher.seasons, pFallback ? 'ALL' : period);
    const skB = resolveStratumKey(priors, sB);
    const skP = resolveStratumKey(priors, sP);
    const bPrior = priors?.batterPriors?.[skB];
    const pPrior = priors?.pitcherPriors?.[skP];
    const lgPi = bPrior?.pi || [0.22, 0.055, 0.012, 0.025, 0.148, 0.175, 0.365];

    let bProbs = buildBatterOutcomeProbs(bStats, bPrior?.dirAlpha);
    const pProbs = buildPitcherOutcomeProbs(pStats, pPrior?.dirAlpha, lgPi);

    const lmmEff = priors?.translation?.batterOpsLmm?.strataEffects || {};
    const deltaEff = (lmmEff[skP] ?? 0) - (lmmEff[skB] ?? 0);
    const diffStrata = skB !== skP && Math.abs(deltaEff) > 0.005;
    const shift = applyL4 && diffStrata ? Math.max(-0.08, Math.min(0.08, deltaEff * 0.25)) : 0;

    if (Math.abs(shift) > 1e-4) {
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

    const bAlpha = buildBatterDirichletAlpha(bStats, bPrior?.dirAlpha);
    const pAlpha5 = buildPitcherDirichletAlpha5(pStats, pPrior?.dirAlpha);
    const mc = simulateBayesianCrossMatchup({
      batterAlpha: bAlpha,
      pitcherAlpha5: pAlpha5,
      leagueProbs: lgPi,
      l4OnBaseShift: shift,
      seedKey: `${batter.id}:${pitcher.id}:${period}:${applyL4 ? 1 : 0}`,
    });

    return {
      matchup,
      bFallback,
      pFallback,
      diffStrata,
      deltaEff,
      bPa: bStats.pa || 0,
      pIp: Math.round(((pStats.outs || 0) / 3) * 10) / 10,
      mc,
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

  const bForecast = forecasts?.ops?.forecasts?.[batter?.id];
  const bExpected = mlInsights?.batterExpected?.[batter?.id];
  const pExpected = mlInsights?.pitcherExpected?.[pitcher?.id];

  const onBasePct = Math.round(sim.proj100.obp * 100);
  const outPct = Math.max(0, 100 - onBasePct);

  // SVG Donut wheel geometry
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  let accFrac = 0;

  return (
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-400/35 flex items-center justify-center shrink-0">
            <ArrowLeftRight className="w-4 h-4 text-amber-300" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-black text-white">
              가상 투타 맞대결 —{' '}
              {onOpenPlayer ? (
                <button
                  type="button"
                  onClick={() => onOpenPlayer(batter.id, 'BATTER')}
                  title={`${batter.name} 선수 도감 보기`}
                  className="cursor-pointer hover:text-amber-200 hover:underline"
                >
                  {batter.name}
                </button>
              ) : (
                batter.name
              )}{' '}
              vs{' '}
              {onOpenPlayer ? (
                <button
                  type="button"
                  onClick={() => onOpenPlayer(pitcher.id, 'PITCHER')}
                  title={`${pitcher.name} 선수 도감 보기`}
                  className="cursor-pointer hover:text-amber-200 hover:underline"
                >
                  {pitcher.name}
                </button>
              ) : (
                pitcher.name
              )}
            </h2>
            <p className="text-[11px] text-ink-3">
              가상 맞대결 시뮬레이션 · 타자 {sim.bPa}타석 vs 투수 {sim.pIp}이닝 (표본 불확실성 반영)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

          <button
            type="button"
            onClick={async () => {
              const { renderDuelShareCard } = await import('../shareCard');
              const sB = pickSeasonForPeriod(batter?.seasons, sim.bFallback ? 'ALL' : period);
              const sP = pickSeasonForPeriod(pitcher?.seasons, sim.pFallback ? 'ALL' : period);
              const card = renderDuelShareCard({
                mode: 'CROSS',
                periodLabel: period === 'ALL' ? '원주 리그 통산' : `${period} 시즌`,
                batterName: batter.name,
                batterTeam: sB?.team || '소속 미상',
                batterLeague: sB?.league || '원주 리그',
                batterSample: `${sim.bPa}타석`,
                pitcherName: pitcher.name,
                pitcherTeam: sP?.team || '소속 미상',
                pitcherLeague: sP?.league || '원주 리그',
                pitcherSample: `${sim.pIp}이닝`,
                onBasePct,
                outPct,
                projAvg: formatRate(sim.proj100.avg),
                projObp: formatRate(sim.proj100.obp),
                projSlg: formatRate(sim.proj100.slg),
                projOps: sim.proj100.ops.toFixed(3),
                hrPct: `${(sim.matchup[3] * 100).toFixed(1)}%`,
                bbPct: `${(sim.matchup[4] * 100).toFixed(1)}%`,
                soPct: `${(sim.matchup[5] * 100).toFixed(1)}%`,
              });
              if (card) setPreviewCard(card);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-[11px] font-bold text-amber-200 whitespace-nowrap transition-colors"
          >
            <Camera className="w-3 h-3 text-amber-300" />
            결투 카드
          </button>
        </div>
      </div>

      {(sim.bFallback || sim.pFallback) && (
        <div className="bg-amber-500/10 border border-amber-400/30 rounded-lg px-3 py-2 text-[11px] text-amber-200">
          선택한 {period} 시즌 기록이 없는 선수(
          {sim.bFallback ? (onOpenPlayer ? (
            <button
              type="button"
              onClick={() => onOpenPlayer(batter.id, 'BATTER')}
              className="cursor-pointer font-bold hover:underline"
            >
              {batter.name}
            </button>
          ) : batter.name) : ''}
          {sim.bFallback && sim.pFallback ? ', ' : ''}
          {sim.pFallback ? (onOpenPlayer ? (
            <button
              type="button"
              onClick={() => onOpenPlayer(pitcher.id, 'PITCHER')}
              className="cursor-pointer font-bold hover:underline"
            >
              {pitcher.name}
            </button>
          ) : pitcher.name) : ''}
          )는 <strong>원주 리그 통산</strong> 기록으로 자동 대체되었습니다.
        </div>
      )}

      {/* 타자 출루 vs 투수 아웃 승률 바 */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[11.5px] sm:text-xs font-bold leading-snug">
          <span className="text-brand-soft min-w-0">
            {onOpenPlayer ? (
              <button
                type="button"
                onClick={() => onOpenPlayer(batter.id, 'BATTER')}
                title={`${batter.name} 선수 도감 보기`}
                className="cursor-pointer hover:underline"
              >
                {batter.name}
              </button>
            ) : (
              batter.name
            )}{' '}
            출루<span className="hidden sm:inline">(안타+볼넷·사구)</span> <span className="font-mono text-sm font-black tabular-nums">{onBasePct}%</span>
          </span>
          <span className="text-rose-400 min-w-0 ml-auto text-right">
            {onOpenPlayer ? (
              <button
                type="button"
                onClick={() => onOpenPlayer(pitcher.id, 'PITCHER')}
                title={`${pitcher.name} 선수 도감 보기`}
                className="cursor-pointer hover:underline"
              >
                {pitcher.name}
              </button>
            ) : (
              pitcher.name
            )}{' '}
            아웃<span className="hidden sm:inline"> 처리(삼진+범타)</span> <span className="font-mono text-sm font-black tabular-nums">{outPct}%</span>
          </span>
        </div>
        <div className="h-3.5 w-full rounded-full overflow-hidden flex bg-canvas border border-line/70">
          <div className="h-full bg-gradient-to-r from-brand to-emerald-400 transition-all duration-500" style={{ width: `${onBasePct}%` }} />
          <div className="h-full bg-gradient-to-r from-rose-500 to-amber-500 transition-all duration-500" style={{ width: `${outPct}%` }} />
        </div>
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

        {/* 100타석 예상 스탯 + 90% 신용구간 */}
        <div className="md:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-extrabold text-ink-2">100타석 맞대결 기대 성적 (90% 신뢰구간)</h3>
            <span className="text-[11px] text-ink-3">표본 불확실성 반영</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-3">
              <p className="text-[11px] text-ink-3">예상 타율</p>
              <p className="text-lg font-black font-mono text-white tabular-nums">{formatRate(sim.proj100.avg)}</p>
              <p className="text-[10px] font-mono text-ink-3 tabular-nums">
                [{formatRate(sim.mc.avgCi90[0])}~{formatRate(sim.mc.avgCi90[1])}]
              </p>
            </div>
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-3">
              <p className="text-[11px] text-ink-3">예상 출루율</p>
              <p className="text-lg font-black font-mono text-emerald-300 tabular-nums">{formatRate(sim.proj100.obp)}</p>
              <p className="text-[10px] font-mono text-ink-3 tabular-nums">
                [{formatRate(sim.mc.obpCi90[0])}~{formatRate(sim.mc.obpCi90[1])}]
              </p>
            </div>
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-3">
              <p className="text-[11px] text-ink-3">예상 장타율</p>
              <p className="text-lg font-black font-mono text-sky-300 tabular-nums">{formatRate(sim.proj100.slg)}</p>
              <p className="text-[10px] font-mono text-ink-3 tabular-nums">
                [{formatRate(sim.mc.slgCi90[0])}~{formatRate(sim.mc.slgCi90[1])}]
              </p>
            </div>
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-3">
              <p className="text-[11px] text-ink-3">예상 OPS</p>
              <p className="text-lg font-black font-mono text-amber-300 tabular-nums">{sim.proj100.ops.toFixed(3)}</p>
              <p className="text-[10px] font-mono text-ink-3 tabular-nums">
                [{sim.mc.opsCi90[0].toFixed(3)}~{sim.mc.opsCi90[1].toFixed(3)}]
              </p>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5 sm:gap-2 text-center">
            <div className="bg-card-2 rounded-lg px-1.5 py-2 sm:p-2.5 min-w-0">
              <p className="text-[10.5px] sm:text-[11px] text-ink-3 whitespace-nowrap">안타</p>
              <p className="text-sm font-black font-mono text-white tabular-nums">{sim.proj100.hits.toFixed(1)}</p>
            </div>
            <div className="bg-card-2 rounded-lg px-1.5 py-2 sm:p-2.5 min-w-0">
              <p className="text-[10.5px] sm:text-[11px] text-ink-3 whitespace-nowrap">홈런</p>
              <p className="text-sm font-black font-mono text-rose-300 tabular-nums">{sim.proj100.hr.toFixed(1)}</p>
            </div>
            <div className="bg-card-2 rounded-lg px-1.5 py-2 sm:p-2.5 min-w-0">
              <p className="text-[10.5px] sm:text-[11px] text-ink-3 whitespace-nowrap">볼넷·사구</p>
              <p className="text-sm font-black font-mono text-emerald-300 tabular-nums">{sim.proj100.bb.toFixed(1)}</p>
            </div>
            <div className="bg-card-2 rounded-lg px-1.5 py-2 sm:p-2.5 min-w-0">
              <p className="text-[10.5px] sm:text-[11px] text-ink-3 whitespace-nowrap">삼진</p>
              <p className="text-sm font-black font-mono text-amber-300 tabular-nums">{sim.proj100.so.toFixed(1)}</p>
            </div>
          </div>

          {(bForecast || bExpected || pExpected) && (
            <div className="flex flex-wrap gap-2 text-[11px] font-mono">
              {bForecast && (
                <span className="px-2.5 py-1 rounded-lg bg-brand/10 border border-brand/30 text-brand-soft">
                  타자 다음 시즌 예상 OPS {bForecast.mu.toFixed(3)}
                </span>
              )}
              {bExpected && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-400/30 text-amber-200">
                  예상 OPS {bExpected.ops.toFixed(3)}
                </span>
              )}
              {pExpected && (
                <span className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-400/30 text-rose-300">
                  투수 기대 ERA(7이닝) {pExpected.era7.toFixed(2)}
                </span>
              )}
            </div>
          )}

          <p className="text-[11px] text-ink-3 leading-relaxed">
            투수가 리그 평균일 때 타자의 원래 확률을 최대한 유지하는 방식으로 계산하며, 표본이 적은 선수는 소속 리그 평균 쪽으로
            보정되어 90% 예상 범위가 넓게 표시됩니다.
          </p>
          <MethodologyDetails>
            <p>
              • 타자·투수의 결과 확률은 Dirichlet 사후분포로 추정하고, Tango Odds-Ratio로 맞대결 확률을 결합합니다.
            </p>
            <p>
              • 표본 불확실성을 반영한 Monte Carlo 2,000회 시뮬레이션으로 100타석 기대 성적과 90% 신뢰구간을 산출합니다.
            </p>
            <p>• 다음 시즌 예상 OPS는 Kalman 추세 모형 기반 참고치입니다.</p>
          </MethodologyDetails>
        </div>
      </div>
      <ShareCardPreviewModal card={previewCard} onClose={() => setPreviewCard(null)} />
    </section>
  );
}
