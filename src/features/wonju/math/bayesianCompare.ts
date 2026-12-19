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

/** Beta-Binomial P(pA > pB + rope), P(|pA - pB| <= rope), P(pB > pA + rope) via Simpson grid */
export function compareBetaWithRope(
  aA: number, bA: number,
  aB: number, bB: number,
  rope = 0.015,
  grid = 240,
): { pAWin: number; pTie: number; pBWin: number; logBF10: number; bfLabel: string } {
  const lbA = lbeta(aA, bA);
  let pAWin = 0, pBWin = 0;
  const h = 1 / grid;
  for (let i = 0; i <= grid; i++) {
    const x = Math.min(1 - 1e-9, Math.max(1e-9, i * h));
    const w = i === 0 || i === grid ? 1 : i % 2 === 1 ? 4 : 2;
    const pdfA = Math.exp((aA - 1) * Math.log(x) + (bA - 1) * Math.log(1 - x) - lbA);
    // P(pB < x - rope) and P(pB > x + rope)
    pAWin += w * pdfA * betainc(x - rope, aB, bB);
    pBWin += w * pdfA * (1 - betainc(x + rope, aB, bB));
  }
  pAWin = Math.min(1, Math.max(0, (pAWin * h) / 3));
  pBWin = Math.min(1, Math.max(0, (pBWin * h) / 3));
  const pTie = Math.max(0, 1 - pAWin - pBWin);

  // Two-sample Beta-Binomial Bayes Factor requires prior (a0, b0) passed separately if exact;
  // callers needing exact H0/H1 evidence call logBayesFactorBetaBinomial().
  return { pAWin, pTie, pBWin, logBF10: 0, bfLabel: '표본 기반 비교' };
}

export function logBayesFactorBetaBinomial(
  xA: number, nA: number, xB: number, nB: number, a0: number, b0: number,
): number {
  return (
    lbeta(a0 + xA, b0 + nA - xA) +
    lbeta(a0 + xB, b0 + nB - xB) -
    lbeta(a0, b0) -
    lbeta(a0 + xA + xB, b0 + nA + nB - xA - xB)
  );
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