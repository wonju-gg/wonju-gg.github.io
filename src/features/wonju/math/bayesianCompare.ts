// Zero-dependency exact special functions & Bayesian comparison engine
import { hashSeed } from '../hashUtils';

const LANCZOS_G = 7;
const LANCZOS_P = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

export function lgamma(z: number): number {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  let x = LANCZOS_P[0];
  const zm1 = z - 1;
  for (let i = 1; i < LANCZOS_P.length; i++) x += LANCZOS_P[i] / (zm1 + i);
  const t = zm1 + LANCZOS_G + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

export function lbeta(a: number, b: number): number {
  return lgamma(a) + lgamma(b) - lgamma(a + b);
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200;
  const EPS = 3e-12;
  const FPMIN = 1e-30;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularized incomplete beta I_x(a, b) */
export function betainc(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** Jeffreys scale label for log(BF_10) */
export function bayesFactorLabel(logBF10: number): { label: string; tone: 'strong' | 'moderate' | 'weak' } {
  const bf = Math.exp(Math.min(30, Math.max(-30, logBF10)));
  if (bf >= 10) return { label: '근거 강함', tone: 'strong' };
  if (bf >= 3) return { label: '근거 보통', tone: 'moderate' };
  return { label: '표본 부족 / 차이 미미', tone: 'weak' };
}

export function logBayesFactorBetaBinomial(
  xA: number, nA: number, xB: number, nB: number, a0: number, b0: number,
): number {
  if (nA === 0 && nB === 0) return 0;
  return (
    lbeta(a0 + xA, b0 + nA - xA) +
    lbeta(a0 + xB, b0 + nB - xB) -
    lbeta(a0, b0) -
    lbeta(a0 + xA + xB, b0 + nA + nB - xA - xB)
  );
}

/** Exact log Bayes Factor for two Gamma-Poisson rates under shared Gamma(a0, b0) prior */
export function logBayesFactorGammaPoisson(
  yA: number, eA: number, yB: number, eB: number, a0: number, b0: number,
): number {
  if (eA <= 0 && eB <= 0) return 0;
  const logMarg = (y: number, e: number) =>
    a0 * Math.log(b0) - lgamma(a0) + lgamma(a0 + y) - (a0 + y) * Math.log(b0 + e);
  return logMarg(yA, eA) + logMarg(yB, eB) - logMarg(yA + yB, eA + eB);
}

/** Beta-Binomial P(pA > pB + rope), P(|pA - pB| <= rope), P(pB > pA + rope) via Simpson grid */
export function compareBetaWithRope(
  aA: number, bA: number,
  aB: number, bB: number,
  rope = 0.015,
  grid = 240,
  bfInputs?: { xA: number; nA: number; xB: number; nB: number; a0: number; b0: number },
): { pAWin: number; pTie: number; pBWin: number; logBF10: number; bfLabel: string; bfTone: 'strong' | 'moderate' | 'weak' } {
  const lbA = lbeta(aA, bA);
  let pAWin = 0, pBWin = 0;
  const h = 1 / grid;
  for (let i = 0; i <= grid; i++) {
    const x = Math.min(1 - 1e-9, Math.max(1e-9, i * h));
    const w = i === 0 || i === grid ? 1 : i % 2 === 1 ? 4 : 2;
    const pdfA = Math.exp((aA - 1) * Math.log(x) + (bA - 1) * Math.log(1 - x) - lbA);
    pAWin += w * pdfA * betainc(x - rope, aB, bB);
    pBWin += w * pdfA * (1 - betainc(x + rope, aB, bB));
  }
  pAWin = Math.min(1, Math.max(0, (pAWin * h) / 3));
  pBWin = Math.min(1, Math.max(0, (pBWin * h) / 3));
  const pTie = Math.max(0, 1 - pAWin - pBWin);

  const logBF10 = bfInputs
    ? logBayesFactorBetaBinomial(bfInputs.xA, bfInputs.nA, bfInputs.xB, bfInputs.nB, bfInputs.a0, bfInputs.b0)
    : 0;
  const { label, tone } = bayesFactorLabel(logBF10);
  return { pAWin, pTie, pBWin, logBF10, bfLabel: label, bfTone: tone };
}

/** Regularized lower incomplete gamma P(a, x) = γ(a, x) / Γ(a) to ~1e-12 precision */
export function gammaincP(a: number, x: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(x) || a <= 0 || x <= 0) return 0;
  const ITMAX = 300;
  const EPS = 3e-12;
  const FPMIN = 1e-30;
  const gln = lgamma(a);
  if (x < a + 1) {
    // Series representation
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 1; n <= ITMAX; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * EPS) break;
    }
    const v = sum * Math.exp(-x + a * Math.log(x) - gln);
    return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
  }
  // Continued fraction representation for Q(a, x) = 1 - P(a, x)
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / Math.max(Math.abs(b), FPMIN);
  let h = d;
  for (let i = 1; i <= ITMAX; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  const q = Math.exp(-x + a * Math.log(x) - gln) * h;
  const p = 1 - (Number.isFinite(q) ? q : 0);
  return Math.min(1, Math.max(0, p));
}

/** Exact quantile (inverse CDF) of Gamma(shape=a, rate=b) for q in (0, 1) */
export function gammaQuantile(q: number, a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return 0;
  if (q <= 0) return 0;
  if (q >= 1) return Infinity;
  const mean = a / b;
  const sd = Math.sqrt(a) / b;
  let lo = 0;
  let hi = Math.max(mean + 4 * sd, 1 / b, 1e-3);
  while (gammaincP(a, b * hi) < q && hi < 1e9) {
    hi *= 2;
  }
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (gammaincP(a, b * mid) < q) lo = mid;
    else hi = mid;
    if (hi - lo <= 1e-10 * Math.max(1, hi)) break;
  }
  return 0.5 * (lo + hi);
}

/**
 * 실측 투수 과분산 계수 (2008~2026 · 2010 제외 · pitcher_seasons ≥10이닝 N≈1,986):
 *  · 자책점(ER) 총 분산비(리그·시즌 평균 대비) φ≈8.45 — 선수 간 실제 실력 차이 포함
 *  · 같은 투수 시즌 간 잔차 분산비(선수 평균 제거, N=1,767) φ≈3.03 → 순수 '운·경기 변동'
 *  · WHIP(H+BB/이닝) 잔차 분산비 φ≈2.35
 * 비교 모델은 선수 간 차이를 이중 계상하지 않도록 잔차 기준 + 보수적 감쇠값을 쓴다.
 */
export const PITCHER_ER_OVERDISPERSION_PHI = 3.5;
export const PITCHER_WHIP_OVERDISPERSION_PHI = 2.35;

/** Gamma-Poisson ROPE comparison (lowerIsBetter=true for ERA7/WHIP: A wins when lambdaA < lambdaB - rope)
 *  phi > 1 은 Negative-Binomial/quasi-Poisson 과분산 보정: Gamma 사후분포의 분산만 φ배로 키우고
 *  평균은 유지한다 — Gamma(a, b) → Gamma(a/φ, b/φ). BF는 포아송 대비 증거력을 1/φ로 감쇠한다. */
export function compareGammaWithRope(
  aA: number, bA: number,
  aB: number, bB: number,
  rope = 0.5,
  lowerIsBetter = true,
  bfInputs?: { yA: number; eA: number; yB: number; eB: number; a0: number; b0: number },
  phi = 1.0,
): { pAWin: number; pTie: number; pBWin: number; logBF10: number; bfLabel: string; bfTone: 'strong' | 'moderate' | 'weak' } {
  const phiEff = Number.isFinite(phi) && phi > 0 ? phi : 1.0;
  const aAe = aA / phiEff, bAe = bA / phiEff, aBe = aB / phiEff, bBe = bB / phiEff;
  const meanA = aAe / Math.max(bAe, 1e-6);
  const sdA = Math.sqrt(aAe) / Math.max(bAe, 1e-6);
  const maxX = Math.max(gammaQuantile(0.999999, aAe, bAe), meanA + 8 * sdA, 15);

  // Exact CDF of B via regularized incomplete gamma (accurate even when aBe < 1)
  const cdfB = (x: number) => (x <= 0 ? 0 : gammaincP(aBe, bBe * x));

  // Power substitution x = u^p with p*aAe >= 2 removes the x^(a-1) integrable singularity at 0+
  // when aAe < 1 (e.g. low-IP strata with phi=3.5), keeping Simpson integration C^1-smooth.
  const p = aAe < 1.5 ? Math.max(2, Math.ceil(2 / Math.max(aAe, 0.05))) : 1;
  const maxU = Math.pow(maxX, 1 / p);
  const grid = 240;
  const h = maxU / grid;
  const logNormA = aAe * Math.log(bAe) - lgamma(aAe) + Math.log(p);
  const expPow = p * aAe - 1;

  let pAGt = 0, pBGt = 0;
  for (let i = 0; i <= grid; i++) {
    const u = i * h;
    if (u <= 0) continue;
    const x = p === 1 ? u : Math.pow(u, p);
    const w = i === grid ? 1 : i % 2 === 1 ? 4 : 2;
    const densityU = Math.exp(logNormA + expPow * Math.log(u) - bAe * x);
    if (!Number.isFinite(densityU) || densityU <= 0) continue;
    pAGt += w * densityU * cdfB(x - rope);
    pBGt += w * densityU * (1 - cdfB(x + rope));
  }
  pAGt = Math.min(1, Math.max(0, (pAGt * h) / 3));
  pBGt = Math.min(1, Math.max(0, (pBGt * h) / 3));
  const pAWin = lowerIsBetter ? pBGt : pAGt;
  const pBWin = lowerIsBetter ? pAGt : pBGt;
  const pTie = Math.max(0, 1 - pAWin - pBWin);

  const logBF10 = bfInputs
    ? logBayesFactorGammaPoisson(bfInputs.yA, bfInputs.eA, bfInputs.yB, bfInputs.eB, bfInputs.a0, bfInputs.b0) / phiEff
    : 0;
  const { label, tone } = bayesFactorLabel(logBF10);
  return { pAWin, pTie, pBWin, logBF10, bfLabel: label, bfTone: tone };
}

/** Sample Beta(a, b) density curve points over [minX, maxX] for SVG Area rendering */
export function sampleBetaCurve(a: number, b: number, minX: number, maxX: number, steps = 80): { x: number; y: number }[] {
  const lb = lbeta(a, b);
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const x = minX + ((maxX - minX) * i) / steps;
    const xc = Math.min(1 - 1e-7, Math.max(1e-7, x));
    const y = Math.exp((a - 1) * Math.log(xc) + (b - 1) * Math.log(1 - xc) - lb);
    pts.push({ x, y: Number.isFinite(y) ? y : 0 });
  }
  return pts;
}

/** Sample Gamma(shape=a, rate=b) density curve points over [minX, maxX] for SVG Area rendering */
export function sampleGammaCurve(a: number, b: number, minX: number, maxX: number, steps = 80): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  const c = a * Math.log(b) - lgamma(a);
  for (let i = 0; i <= steps; i++) {
    const x = minX + ((maxX - minX) * i) / steps;
    const y = x <= 1e-6 ? 0 : Math.exp(c + (a - 1) * Math.log(x) - b * x);
    pts.push({ x, y: Number.isFinite(y) ? y : 0 });
  }
  return pts;
}

/** Tango (2007) Multi-Outcome Odds Ratio Matchup */
export function oddsRatioMatchup(batterProbs: number[], pitcherProbs: number[], leagueProbs: number[]): number[] {
  const odds = (p: number) => {
    const c = Math.min(1 - 1e-6, Math.max(1e-6, p));
    return c / (1 - c);
  };
  const raw = batterProbs.map((pb, k) => {
    const o = (odds(pb) * odds(pitcherProbs[k])) / odds(leagueProbs[k]);
    return o / (1 + o);
  });
  const sum = raw.reduce((acc, v) => acc + v, 0);
  return raw.map((v) => v / Math.max(sum, 1e-12));
}

/** Symmetric Jensen-Shannon Distance in [0, sqrt(ln 2)] */
export function jsDistance(p: number[], q: number[]): number {
  let kl1 = 0, kl2 = 0;
  for (let i = 0; i < p.length; i++) {
    const pi = Math.max(p[i], 1e-12);
    const qi = Math.max(q[i], 1e-12);
    const mi = 0.5 * (pi + qi);
    kl1 += pi * Math.log(pi / mi);
    kl2 += qi * Math.log(qi / mi);
  }
  return Math.sqrt(Math.max(0, 0.5 * (kl1 + kl2)));
}

// ============================================================================
// Deterministic Dirichlet Posterior Simulation (wOBA / OPS / Cross Matchup)
// ============================================================================

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Marsaglia & Tsang (2000) exact Gamma(shape, scale=1) sampler */
export function sampleGamma1(shape: number, rand: () => number): number {
  if (shape <= 0) return 0;
  if (shape < 1) {
    const u = Math.max(1e-12, rand());
    return sampleGamma1(shape + 1, rand) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const u1 = Math.max(1e-12, rand());
    const u2 = rand();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const v = Math.pow(1 + c * z, 3);
    if (v <= 0) continue;
    const u = rand();
    if (u < 1 - 0.0331 * z * z * z * z) return d * v;
    if (Math.log(Math.max(1e-12, u)) < 0.5 * z * z + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function sampleDirichlet(alpha: number[], rand: () => number): number[] {
  const out = new Array<number>(alpha.length);
  let sum = 0;
  for (let i = 0; i < alpha.length; i++) {
    const g = sampleGamma1(Math.max(1e-3, alpha[i]), rand);
    out[i] = g;
    sum += g;
  }
  const inv = 1 / Math.max(sum, 1e-12);
  for (let i = 0; i < out.length; i++) out[i] *= inv;
  return out;
}

export function outcomeProbsToMetrics(
  p: number[],
  wobaWeights: { BB_HBP: number; '1B': number; '2B': number; '3B': number; HR: number },
): { avg: number; obp: number; slg: number; ops: number; woba: number } {
  const [p1b, p2b, p3b, phr, pbb] = p;
  const hitP = p1b + p2b + p3b + phr;
  const obp = hitP + pbb;
  const abFrac = Math.max(0.08, 1 - pbb);
  const avg = hitP / abFrac;
  const slg = (p1b + 2 * p2b + 3 * p3b + 4 * phr) / abFrac;
  const ops = obp + slg;
  const woba =
    wobaWeights['1B'] * p1b +
    wobaWeights['2B'] * p2b +
    wobaWeights['3B'] * p3b +
    wobaWeights.HR * phr +
    wobaWeights.BB_HBP * pbb;
  return { avg, obp, slg, ops, woba };
}

function buildKdeCurve(
  samples: Float64Array,
  minX: number,
  maxX: number,
  sd: number,
  steps = 90,
): { x: number; y: number }[] {
  const n = samples.length;
  const bw = Math.max(0.004, 1.06 * Math.max(sd, 0.005) * Math.pow(n, -0.2));
  const invNorm = 1 / (n * bw * Math.sqrt(2 * Math.PI));
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const x = minX + ((maxX - minX) * i) / steps;
    let acc = 0;
    for (let j = 0; j < n; j++) {
      const z = (x - samples[j]) / bw;
      if (z > -4 && z < 4) acc += Math.exp(-0.5 * z * z);
    }
    pts.push({ x, y: acc * invNorm });
  }
  return pts;
}

const MAX_BAYES_CACHE = 48;
function setBoundedCache<T>(cache: Map<string, T>, key: string, value: T): T {
  if (cache.size >= MAX_BAYES_CACHE) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, value);
  return value;
}

const BATTER_DIRICHLET_CACHE = new Map<string, ReturnType<typeof compareBatterDirichletWithRope>>();
const CROSS_MATCHUP_CACHE = new Map<string, ReturnType<typeof simulateBayesianCrossMatchup>>();
const PITCHER_FIP_CACHE = new Map<string, ReturnType<typeof comparePitcherFipWithRope>>();

export function compareBatterDirichletWithRope(params: {
  alphaA: number[];
  alphaB: number[];
  metric: 'woba' | 'ops';
  wobaWeights: { BB_HBP: number; '1B': number; '2B': number; '3B': number; HR: number };
  rope: number;
  shiftA?: number;
  shiftB?: number;
  seedKey: string;
  nSamples?: number;
}): {
  pAWin: number;
  pTie: number;
  pBWin: number;
  meanA: number;
  meanB: number;
  sdA: number;
  sdB: number;
  ci90A: [number, number];
  ci90B: [number, number];
  minX: number;
  maxX: number;
  curveA: { x: number; y: number }[];
  curveB: { x: number; y: number }[];
} {
  const {
    alphaA,
    alphaB,
    metric,
    wobaWeights,
    rope,
    shiftA = 0,
    shiftB = 0,
    seedKey,
    nSamples = 2500,
  } = params;
  const cacheKey = JSON.stringify([alphaA, alphaB, metric, wobaWeights, rope, shiftA, shiftB, seedKey, nSamples]);
  const cached = BATTER_DIRICHLET_CACHE.get(cacheKey);
  if (cached) return cached;

  const rand = mulberry32(hashSeed(seedKey));
  const valsA = new Float64Array(nSamples);
  const valsB = new Float64Array(nSamples);
  let winsA = 0;
  let winsB = 0;
  let sumA = 0;
  let sumB = 0;

  for (let i = 0; i < nSamples; i++) {
    const pA = sampleDirichlet(alphaA, rand);
    const pB = sampleDirichlet(alphaB, rand);
    const mA = outcomeProbsToMetrics(pA, wobaWeights);
    const mB = outcomeProbsToMetrics(pB, wobaWeights);
    const vA = Math.max(0.05, mA[metric] + shiftA);
    const vB = Math.max(0.05, mB[metric] + shiftB);
    valsA[i] = vA;
    valsB[i] = vB;
    sumA += vA;
    sumB += vB;
    if (vA > vB + rope) winsA++;
    else if (vB > vA + rope) winsB++;
  }

  const meanA = sumA / nSamples;
  const meanB = sumB / nSamples;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < nSamples; i++) {
    varA += (valsA[i] - meanA) ** 2;
    varB += (valsB[i] - meanB) ** 2;
  }
  const sdA = Math.sqrt(varA / nSamples);
  const sdB = Math.sqrt(varB / nSamples);

  const sortedA = Float64Array.from(valsA).sort();
  const sortedB = Float64Array.from(valsB).sort();
  const q = (arr: Float64Array, p: number) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(p * (arr.length - 1))))];
  const ci90A: [number, number] = [q(sortedA, 0.05), q(sortedA, 0.95)];
  const ci90B: [number, number] = [q(sortedB, 0.05), q(sortedB, 0.95)];

  const minX = Math.max(0.05, Math.min(meanA - 3.4 * sdA, meanB - 3.4 * sdB));
  const maxX = Math.min(metric === 'ops' ? 2.2 : 1.0, Math.max(meanA + 3.4 * sdA, meanB + 3.4 * sdB));

  const curveA = buildKdeCurve(valsA, minX, maxX, sdA, 90);
  const curveB = buildKdeCurve(valsB, minX, maxX, sdB, 90);

  const pAWin = winsA / nSamples;
  const pBWin = winsB / nSamples;
  const pTie = Math.max(0, 1 - pAWin - pBWin);

  return setBoundedCache(BATTER_DIRICHLET_CACHE, cacheKey, {
    pAWin,
    pTie,
    pBWin,
    meanA,
    meanB,
    sdA,
    sdB,
    ci90A,
    ci90B,
    minX,
    maxX,
    curveA,
    curveB,
  });
}

export function simulateBayesianCrossMatchup(params: {
  batterAlpha: number[];
  pitcherAlpha5: number[];
  leagueProbs: number[];
  l4OnBaseShift?: number;
  seedKey: string;
  nSamples?: number;
}): {
  avgCi90: [number, number];
  obpCi90: [number, number];
  slgCi90: [number, number];
  opsCi90: [number, number];
  batterEdgeProb: number;
} {
  const { batterAlpha, pitcherAlpha5, leagueProbs, l4OnBaseShift = 0, seedKey, nSamples = 2000 } = params;
  const cacheKey = JSON.stringify([batterAlpha, pitcherAlpha5, leagueProbs, l4OnBaseShift, seedKey, nSamples]);
  const cached = CROSS_MATCHUP_CACHE.get(cacheKey);
  if (cached) return cached;

  const rand = mulberry32(hashSeed(seedKey));
  const lgNonHr = Math.max(1e-6, leagueProbs[0] + leagueProbs[1] + leagueProbs[2]);
  const r1 = leagueProbs[0] / lgNonHr;
  const r2 = leagueProbs[1] / lgNonHr;
  const r3 = leagueProbs[2] / lgNonHr;

  const avgs = new Float64Array(nSamples);
  const obps = new Float64Array(nSamples);
  const slgs = new Float64Array(nSamples);
  const opss = new Float64Array(nSamples);
  let obTotal = 0;

  for (let i = 0; i < nSamples; i++) {
    let bP = sampleDirichlet(batterAlpha, rand);
    if (Math.abs(l4OnBaseShift) > 1e-4) {
      const onBase = bP[0] + bP[1] + bP[2] + bP[3] + bP[4];
      const outs = bP[5] + bP[6];
      const targetOB = Math.min(0.75, Math.max(0.12, onBase + l4OnBaseShift));
      const scaleOB = targetOB / Math.max(onBase, 1e-6);
      const scaleOut = (1 - targetOB) / Math.max(outs, 1e-6);
      bP = [bP[0] * scaleOB, bP[1] * scaleOB, bP[2] * scaleOB, bP[3] * scaleOB, bP[4] * scaleOB, bP[5] * scaleOut, bP[6] * scaleOut];
    }
    const p5 = sampleDirichlet(pitcherAlpha5, rand);
    const pP = [p5[0] * r1, p5[0] * r2, p5[0] * r3, p5[1], p5[2], p5[3], p5[4]];
    const m = oddsRatioMatchup(bP, pP, leagueProbs);
    const [p1b, p2b, p3b, phr, pbb] = m;
    const hitP = p1b + p2b + p3b + phr;
    const obp = hitP + pbb;
    const abFrac = Math.max(0.1, 1 - pbb);
    const avg = hitP / abFrac;
    const slg = (p1b + 2 * p2b + 3 * p3b + 4 * phr) / abFrac;
    avgs[i] = avg;
    obps[i] = obp;
    slgs[i] = slg;
    opss[i] = obp + slg;
    obTotal += obp;
  }

  avgs.sort();
  obps.sort();
  slgs.sort();
  opss.sort();
  const q = (arr: Float64Array, p: number): number =>
    arr[Math.min(arr.length - 1, Math.max(0, Math.floor(p * (arr.length - 1))))];

  return setBoundedCache(CROSS_MATCHUP_CACHE, cacheKey, {
    avgCi90: [q(avgs, 0.05), q(avgs, 0.95)],
    obpCi90: [q(obps, 0.05), q(obps, 0.95)],
    slgCi90: [q(slgs, 0.05), q(slgs, 0.95)],
    opsCi90: [q(opss, 0.05), q(opss, 0.95)],
    batterEdgeProb: obTotal / nSamples,
  });
}

/** 3-component independent Gamma-Poisson Monte Carlo comparison for Pitcher FIP7 (HR, BB+HBP, SO) */
export function comparePitcherFipWithRope(params: {
  hrA: number;
  bbA: number;
  soA: number;
  ipA: number;
  cFip7A: number;
  hrB: number;
  bbB: number;
  soB: number;
  ipB: number;
  cFip7B: number;
  priors: {
    hrRate: number;
    bbRate: number;
    soRate: number;
    priorIp?: number;
  };
  multA?: number;
  multB?: number;
  rope?: number;
  /** Negative-Binomial 과분산 보정(1.0 = 순수 Poisson-Gamma). 기본 1.0 — HR/SO 실측 잔차 분산비 ≈1.0 */
  phi?: number;
  seedKey: string;
  nSamples?: number;
}): {
  pAWin: number;
  pTie: number;
  pBWin: number;
  logBF10: number;
  bfLabel: string;
  bfTone: 'strong' | 'moderate' | 'weak';
  meanA: number;
  meanB: number;
  sdA: number;
  sdB: number;
  ci90A: [number, number];
  ci90B: [number, number];
  minX: number;
  maxX: number;
  curveA: { x: number; y: number }[];
  curveB: { x: number; y: number }[];
} {
  const {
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
    priors,
    multA = 1,
    multB = 1,
    rope = 0.5,
    phi = 1.0,
    seedKey,
    nSamples = 2500,
  } = params;
  const phiEff = Number.isFinite(phi) && phi > 0 ? phi : 1.0;

  const cacheKey = JSON.stringify([
    hrA, bbA, soA, ipA, cFip7A, hrB, bbB, soB, ipB, cFip7B, priors, multA, multB, rope, phi, seedKey, nSamples,
  ]);
  const cached = PITCHER_FIP_CACHE.get(cacheKey);
  if (cached) return cached;

  const priorIp = priors.priorIp ?? 7;
  const a0Hr = Math.max(0.4, priors.hrRate * priorIp);
  const a0Bb = Math.max(1.0, priors.bbRate * priorIp);
  const a0So = Math.max(1.0, priors.soRate * priorIp);

  const rand = mulberry32(hashSeed(seedKey));
  const valsA = new Float64Array(nSamples);
  const valsB = new Float64Array(nSamples);
  let winsA = 0;
  let winsB = 0;
  let sumA = 0;
  let sumB = 0;

  for (let i = 0; i < nSamples; i++) {
    // posterior variance × phi (mean preserved): Gamma((a0+y)/φ, rate=(priorIp+ip)/φ)
    const lamHrA = sampleGamma1((a0Hr + hrA) / phiEff, rand) / ((priorIp + ipA) / phiEff);
    const lamBbA = sampleGamma1((a0Bb + bbA) / phiEff, rand) / ((priorIp + ipA) / phiEff);
    const lamSoA = sampleGamma1((a0So + soA) / phiEff, rand) / ((priorIp + ipA) / phiEff);
    const fipA = Math.max(0, ((13 * lamHrA + 3 * lamBbA - 2 * lamSoA) * (7 / 9) + cFip7A) * multA);

    const lamHrB = sampleGamma1((a0Hr + hrB) / phiEff, rand) / ((priorIp + ipB) / phiEff);
    const lamBbB = sampleGamma1((a0Bb + bbB) / phiEff, rand) / ((priorIp + ipB) / phiEff);
    const lamSoB = sampleGamma1((a0So + soB) / phiEff, rand) / ((priorIp + ipB) / phiEff);
    const fipB = Math.max(0, ((13 * lamHrB + 3 * lamBbB - 2 * lamSoB) * (7 / 9) + cFip7B) * multB);

    valsA[i] = fipA;
    valsB[i] = fipB;
    sumA += fipA;
    sumB += fipB;
    // Lower FIP is better
    if (fipA + rope < fipB) winsA++;
    else if (fipB + rope < fipA) winsB++;
  }

  const meanA = sumA / nSamples;
  const meanB = sumB / nSamples;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < nSamples; i++) {
    varA += (valsA[i] - meanA) ** 2;
    varB += (valsB[i] - meanB) ** 2;
  }
  const sdA = Math.sqrt(varA / nSamples);
  const sdB = Math.sqrt(varB / nSamples);

  const sortedA = Float64Array.from(valsA).sort();
  const sortedB = Float64Array.from(valsB).sort();
  const q = (arr: Float64Array, p: number) =>
    arr[Math.min(arr.length - 1, Math.max(0, Math.floor(p * (arr.length - 1))))];
  const ci90A: [number, number] = [q(sortedA, 0.05), q(sortedA, 0.95)];
  const ci90B: [number, number] = [q(sortedB, 0.05), q(sortedB, 0.95)];

  const minX = Math.max(0, Math.min(meanA - 3.2 * sdA, meanB - 3.2 * sdB));
  const maxX = Math.min(25, Math.max(meanA + 3.5 * sdA, meanB + 3.5 * sdB, 8));
  const curveA = buildKdeCurve(valsA, minX, maxX, Math.max(sdA, 0.25), 90);
  const curveB = buildKdeCurve(valsB, minX, maxX, Math.max(sdB, 0.25), 90);

  const logBF10 =
    (
      logBayesFactorGammaPoisson(hrA, ipA, hrB, ipB, a0Hr, priorIp) +
      logBayesFactorGammaPoisson(bbA, ipA, bbB, ipB, a0Bb, priorIp) +
      logBayesFactorGammaPoisson(soA, ipA, soB, ipB, a0So, priorIp)
    ) / phiEff;
  const { label, tone } = bayesFactorLabel(logBF10);

  const pAWin = winsA / nSamples;
  const pBWin = winsB / nSamples;
  const pTie = Math.max(0, 1 - pAWin - pBWin);

  return setBoundedCache(PITCHER_FIP_CACHE, cacheKey, {
    pAWin,
    pTie,
    pBWin,
    logBF10,
    bfLabel: label,
    bfTone: tone,
    meanA,
    meanB,
    sdA,
    sdB,
    ci90A,
    ci90B,
    minX,
    maxX,
    curveA,
    curveB,
  });
}