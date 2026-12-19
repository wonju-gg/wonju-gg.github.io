// Zero-dependency exact special functions & Bayesian comparison engine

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

/** Exact closed-form P(lambda_A > lambda_B) for Gamma(shape, rate) */
export function probGammaGreater(aA: number, bA: number, aB: number, bB: number): number {
  return betainc(bB / (bA + bB), aB, aA);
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

/** Gamma-Poisson ROPE comparison (lowerIsBetter=true for ERA7/WHIP: A wins when lambdaA < lambdaB - rope) */
export function compareGammaWithRope(
  aA: number, bA: number,
  aB: number, bB: number,
  rope = 0.5,
  lowerIsBetter = true,
  bfInputs?: { yA: number; eA: number; yB: number; eB: number; a0: number; b0: number },
): { pAWin: number; pTie: number; pBWin: number; logBF10: number; bfLabel: string; bfTone: 'strong' | 'moderate' | 'weak' } {
  // Numerical integration on [0, maxX] via Simpson grid
  const meanA = aA / Math.max(bA, 1e-6);
  const sdA = Math.sqrt(aA) / Math.max(bA, 1e-6);
  const meanB = aB / Math.max(bB, 1e-6);
  const sdB = Math.sqrt(aB) / Math.max(bB, 1e-6);
  const maxX = Math.max(meanA + 6 * sdA, meanB + 6 * sdB, 15);
  const grid = 240;
  const h = maxX / grid;

  const gammaPdf = (x: number, a: number, b: number) => {
    if (x <= 0) return 0;
    return Math.exp(a * Math.log(b) - lgamma(a) + (a - 1) * Math.log(x) - b * x);
  };

  // Build CDF of B on the grid via trapezoidal integration
  const pdfB = new Float64Array(grid + 1);
  const cdfB = new Float64Array(grid + 1);
  for (let i = 0; i <= grid; i++) {
    pdfB[i] = gammaPdf(i * h, aB, bB);
    if (i > 0) cdfB[i] = cdfB[i - 1] + 0.5 * h * (pdfB[i - 1] + pdfB[i]);
  }
  const normB = Math.max(cdfB[grid], 1e-12);
  const lookupCdfB = (x: number) => {
    if (x <= 0) return 0;
    if (x >= maxX) return 1;
    const f = x / h;
    const i0 = Math.floor(f);
    const t = f - i0;
    const v = cdfB[i0] + t * (cdfB[Math.min(grid, i0 + 1)] - cdfB[i0]);
    return Math.min(1, Math.max(0, v / normB));
  };

  let pAGt = 0, pBGt = 0;
  for (let i = 0; i <= grid; i++) {
    const x = i * h;
    const w = i === 0 || i === grid ? 1 : i % 2 === 1 ? 4 : 2;
    const pa = gammaPdf(x, aA, bA);
    pAGt += w * pa * lookupCdfB(x - rope);
    pBGt += w * pa * (1 - lookupCdfB(x + rope));
  }
  pAGt = Math.min(1, Math.max(0, (pAGt * h) / 3));
  pBGt = Math.min(1, Math.max(0, (pBGt * h) / 3));
  const pAWin = lowerIsBetter ? pBGt : pAGt;
  const pBWin = lowerIsBetter ? pAGt : pBGt;
  const pTie = Math.max(0, 1 - pAWin - pBWin);

  const logBF10 = bfInputs
    ? logBayesFactorGammaPoisson(bfInputs.yA, bfInputs.eA, bfInputs.yB, bfInputs.eB, bfInputs.a0, bfInputs.b0)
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