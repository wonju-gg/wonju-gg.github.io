// Lazy cached loaders and math helpers for public/data/math/*.json

export interface MarkovStratum {
  adv: number;
  pRoe: number;
  sbWp?: number;
  actualR7: number;
  calibratedR7: number;
  wobaWeights: {
    scale: number;
    BB_HBP: number;
    '1B': number;
    '2B': number;
    '3B': number;
    HR: number;
  };
}

export interface MathPriorsData {
  meta: { generatedAt: string; latestYear: number; outcomes: string[] };
  batterPriors: Record<
    string,
    { dirAlpha: number[]; pi: number[]; avgBeta: [number, number]; obpBeta: [number, number]; nPlayers: number }
  >;
  pitcherPriors: Record<string, { dirAlpha: number[]; er7Gamma: [number, number]; nPlayers: number }>;
  markov: Record<string, MarkovStratum>;
  translation: {
    batterOpsLmm: {
      refStratum: string;
      intercept: number;
      tenureSlope: number;
      tenureQuad: number;
      strataEffects: Record<string, number>;
      bridgePlayerCount: number;
      obsCount: number;
    };
    quantileGrid: number[];
    batterOpsQuantiles: Record<string, number[]>;
  };
  validation?: Record<string, any>;
}

export interface ManifoldPlayer {
  id: string;
  xy: [number, number];
  q: number;
  g: number[];
  nn: [string, number][];
}

export interface ManifoldBlock {
  projection: string;
  lwShrinkage: number;
  gmmK: number;
  qualityStd: number;
  clusterCentersZ: number[][];
  players: ManifoldPlayer[];
}

export interface MathManifoldData {
  batter: ManifoldBlock;
  pitcher?: ManifoldBlock;
}

export interface MathForecastsData {
  ops: {
    selectedModel?: 'kalman' | 'marcel';
    params: { q: number; sigmaObs: number };
    cv: Record<string, { n: number; wMAE: number; wRMSE: number; wCRPS: number; cov90: number }>;
    forecasts: Record<string, { mu: number; sd: number; trend: number[][] }>;
  };
  mipFdr: Record<string, number>;
  mipPassed?: Record<string, { year: number; prevYear: number; prev: number; curr: number; delta: number; z: number; q: number }>;
  dtwLegends?: Record<string, [string, number, string][]>;
}

export interface MathGraphData {
  continuity: Record<string, { team: string; series: [number, number, number][] }>;
  edges: { from: string; fromTeam?: string; to: string; toTeam?: string; count: number }[];
  oneClubTop: { id: string; seasons: number; club: string; team?: string }[];
}

const cache: {
  priors?: Promise<MathPriorsData | null>;
  manifold?: Promise<MathManifoldData | null>;
  forecasts?: Promise<MathForecastsData | null>;
  graph?: Promise<MathGraphData | null>;
} = {};

async function fetchMathJson<T>(fileName: string): Promise<T | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/math/${fileName}`);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function loadMathPriors(): Promise<MathPriorsData | null> {
  if (!cache.priors) cache.priors = fetchMathJson<MathPriorsData>('math_priors.json');
  return cache.priors;
}

export function loadMathManifold(): Promise<MathManifoldData | null> {
  if (!cache.manifold) cache.manifold = fetchMathJson<MathManifoldData>('math_manifold.json');
  return cache.manifold;
}

export function loadMathForecasts(): Promise<MathForecastsData | null> {
  if (!cache.forecasts) cache.forecasts = fetchMathJson<MathForecastsData>('math_forecasts.json');
  return cache.forecasts;
}

export function loadMathGraph(): Promise<MathGraphData | null> {
  if (!cache.graph) cache.graph = fetchMathJson<MathGraphData>('math_graph.json');
  return cache.graph;
}

/** Resolve best stratum key (e.g. "2026|37") from season & league metadata */
export function resolveStratumKey(
  priors: MathPriorsData | null,
  season?: { year?: string | number; leagueGroupCode?: string; league?: string } | null,
): string {
  if (!priors) return '2026|37';
  const keys = Object.keys(priors.batterPriors).sort();
  if (keys.length === 0) return '2026|37';
  const yr = season?.year ? String(season.year) : String(priors.meta.latestYear);
  const code = season?.leagueGroupCode ? String(season.leagueGroupCode) : '';
  if (code && priors.batterPriors[`${yr}|${code}`]) return `${yr}|${code}`;
  // Fallback: match latest year + division family (37=북원, 38=영서)
  const isBukwon = (season?.league || '').includes('북원');
  const isYeongseo = (season?.league || '').includes('영서');
  const latestYr = String(priors.meta.latestYear);
  if (isBukwon && priors.batterPriors[`${latestYr}|37`]) return `${latestYr}|37`;
  if (isYeongseo && priors.batterPriors[`${latestYr}|38`]) return `${latestYr}|38`;
  const sameYear = keys.filter((k) => k.startsWith(`${yr}|`));
  if (sameYear.length > 0) return sameYear[0];
  return keys[keys.length - 1];
}

/** Empirical-Bayes shrunk 7-outcome batter PA probabilities: [1B, 2B, 3B, HR, BB_HBP, SO, OUT] */
export function buildBatterOutcomeProbs(
  stats: { ab: number; h: number; d2: number; d3: number; hr: number; bb: number; hbp: number; so: number; sf?: number },
  dirAlpha?: number[],
): number[] {
  const alpha = dirAlpha && dirAlpha.length === 7 ? dirAlpha : [14, 3.5, 0.7, 1.5, 9, 11, 20];
  const s1 = Math.max(0, stats.h - stats.d2 - stats.d3 - stats.hr);
  const bipOut = Math.max(0, stats.ab - stats.h - stats.so + (stats.sf || 0));
  const raw = [s1, stats.d2, stats.d3, stats.hr, stats.bb + stats.hbp, stats.so, bipOut];
  const post = raw.map((v, i) => v + alpha[i]);
  const sum = post.reduce((acc, v) => acc + v, 0) || 1;
  return post.map((v) => v / sum);
}

/** Empirical-Bayes shrunk 7-outcome pitcher PA probabilities projected onto batter 7-outcome basis */
export function buildPitcherOutcomeProbs(
  stats: { outs: number; h: number; hr: number; bb: number; hbp: number; so: number },
  pitcherAlpha?: number[],
  leagueBatterPi?: number[],
): number[] {
  const pAlpha = pitcherAlpha && pitcherAlpha.length === 5 ? pitcherAlpha : [16, 1.5, 11, 11, 20];
  const lgPi = leagueBatterPi && leagueBatterPi.length === 7 ? leagueBatterPi : [0.22, 0.06, 0.01, 0.025, 0.15, 0.18, 0.355];
  const nonHrH = Math.max(0, stats.h - stats.hr);
  const bipOut = Math.max(0, stats.outs - stats.so);
  const raw5 = [nonHrH, stats.hr, stats.bb + stats.hbp, stats.so, bipOut];
  const post5 = raw5.map((v, i) => v + pAlpha[i]);
  const sum5 = post5.reduce((acc, v) => acc + v, 0) || 1;
  const p5 = post5.map((v) => v / sum5);
  // Split non-HR hits into 1B / 2B / 3B using league proportions
  const lgNonHr = Math.max(1e-6, lgPi[0] + lgPi[1] + lgPi[2]);
  return [
    p5[0] * (lgPi[0] / lgNonHr),
    p5[0] * (lgPi[1] / lgNonHr),
    p5[0] * (lgPi[2] / lgNonHr),
    p5[1],
    p5[2],
    p5[3],
    p5[4],
  ];
}

/** Compute human-readable labels for GMM cluster centers (batter or pitcher) */
export function labelGmmClusters(centersZ: number[][], type: 'BATTER' | 'PITCHER'): { name: string; color: string; barCls: string }[] {
  const palette = [
    { color: '#f43f5e', barCls: 'bg-rose-500' },
    { color: '#5383e8', barCls: 'bg-brand' },
    { color: '#10b981', barCls: 'bg-emerald-500' },
    { color: '#f59e0b', barCls: 'bg-amber-400' },
    { color: '#a855f7', barCls: 'bg-purple-500' },
    { color: '#06b6d4', barCls: 'bg-cyan-400' },
  ];

  if (type === 'BATTER') {
    // Dims: [hit_p, isop, pbb, pso, sb_g]
    return centersZ.map((c, idx) => {
      const [hit, iso, bb, so, sb] = c;
      let name = `유형 ${idx + 1}`;
      if (iso >= 0.45 && hit >= 0.45) name = '강타·장타형';
      else if (sb >= 0.35 && bb >= 0.1) name = '준족·출루형';
      else if (bb >= 0.35) name = '선구안·눈야구형';
      else if (iso >= 0.35) name = '거포·파워형';
      else if (so >= 0.35 && hit < -0.2) name = '성장·도전형';
      else if (hit >= 0.25) name = '정교·컨택형';
      else name = '밸런스·교타형';
      return { name, ...palette[idx % palette.length] };
    });
  }

  // Pitcher dims: [-era7, -whip, k9, -bb9, ip_g]
  return centersZ.map((c, idx) => {
    const [eraInv, whipInv, k9, bbInv, ipg] = c;
    let name = `유형 ${idx + 1}`;
    if (eraInv >= 0.45 && bbInv >= 0.4) name = '에이스·제구형';
    else if (k9 >= 0.45) name = '파워·탈삼진형';
    else if (ipg >= 0.4) name = '이닝이터·선발형';
    else if (whipInv < -0.35) name = '육성·불펜형';
    else name = '밸런스·투수형';
    return { name, ...palette[idx % palette.length] };
  });
}
