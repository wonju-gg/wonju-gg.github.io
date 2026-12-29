import { describe, expect, it } from 'vitest';
import {
  PITCHER_ER_OVERDISPERSION_PHI,
  PITCHER_WHIP_OVERDISPERSION_PHI,
  compareGammaWithRope,
  comparePitcherFipWithRope,
  gammaQuantile,
  gammaincP,
  oddsRatioMatchup,
} from '../math/bayesianCompare';

describe('투수 비교 과분산 보정 (φ) — 3단계 수학 정확도 패치', () => {
  // 2026-12-29 통계 재검증 예시: 40이닝 자책 35점 vs 55점 (2026|37 사전 er7Gamma [3.938, 0.464])
  const a0 = 3.938;
  const b0 = 0.464;
  const e = (40 * 3) / 21; // 7이닝 노출 단위
  const postA = a0 + 35;
  const postB = b0 + e;
  const postA2 = a0 + 55;
  const postB2 = b0 + e;
  const bfInputs = { yA: 35, eA: e, yB: 55, eB: e, a0, b0 };

  it('상수 기본값은 실측 근거의 보수적 감쇠값이다 (ER φ=3.5 · WHIP φ=2.35)', () => {
    expect(PITCHER_ER_OVERDISPERSION_PHI).toBe(3.5);
    expect(PITCHER_WHIP_OVERDISPERSION_PHI).toBe(2.35);
  });

  it('40이닝 ER 35 vs 55: 포아송 98% → φ=3.5 약 86%로 정직하게 낮아진다', () => {
    const p1 = compareGammaWithRope(postA, postB, postA2, postB2, 0, true, bfInputs, 1.0);
    const p35 = compareGammaWithRope(
      postA,
      postB,
      postA2,
      postB2,
      0,
      true,
      bfInputs,
      PITCHER_ER_OVERDISPERSION_PHI,
    );
    expect(p1.pAWin).toBeCloseTo(0.9792, 3);
    expect(p35.pAWin).toBeGreaterThan(0.84);
    expect(p35.pAWin).toBeLessThan(0.89);
    expect(p35.pAWin).toBeLessThan(p1.pAWin);
    // BF 증거력도 1/φ 로 감쇠
    expect(p35.logBF10).toBeCloseTo(p1.logBF10 / PITCHER_ER_OVERDISPERSION_PHI, 8);
    // 동급 범위(ROPE 0.5)에서도 φ 보정 후 확률이 낮아진다
    const r1 = compareGammaWithRope(postA, postB, postA2, postB2, 0.5, true, bfInputs, 1.0);
    const r35 = compareGammaWithRope(postA, postB, postA2, postB2, 0.5, true, bfInputs, 3.5);
    expect(r35.pAWin).toBeLessThan(r1.pAWin);
  });

  it('소표본 a/φ < 1 특이점(2008|1 층 a0=3.038, φ=3.5)에서도 pTie 유실 없이 정확히 적분한다', () => {
    // MC 20만회 참값: pAWin ≈ 0.8104, pTie ≈ 0.0323, pBWin ≈ 0.1573
    const res = compareGammaWithRope(3.038, 0.6, 8.038, 0.6, 0.5, true, undefined, 3.5);
    expect(res.pAWin).toBeCloseTo(0.8104, 2);
    expect(res.pTie).toBeCloseTo(0.0323, 2);
    expect(res.pBWin).toBeCloseTo(0.1573, 2);
    expect(res.pAWin + res.pTie + res.pBWin).toBeCloseTo(1, 6);
  });

  it('잘못된 φ(NaN, 0, 음수)는 안전하게 포아송(φ=1)으로 폴백한다', () => {
    const base = compareGammaWithRope(postA, postB, postA2, postB2, 0.5, true, bfInputs, 1.0);
    for (const bad of [NaN, 0, -2, Infinity]) {
      const r = compareGammaWithRope(postA, postB, postA2, postB2, 0.5, true, bfInputs, bad);
      expect(r.pAWin).toBeCloseTo(base.pAWin, 10);
      expect(r.pTie).toBeCloseTo(base.pTie, 10);
      expect(r.logBF10).toBeCloseTo(base.logBF10, 10);
    }
  });

  it('gammaincP · gammaQuantile 은 a < 1 포함 전 구간에서 역함수 정확도를 유지한다', () => {
    for (const [a, b] of [[0.868, 0.171], [2.5, 0.5], [12.0, 2.0]]) {
      for (const q of [0.05, 0.5, 0.95]) {
        const x = gammaQuantile(q, a, b);
        expect(x).toBeGreaterThan(0);
        expect(gammaincP(a, b * x)).toBeCloseTo(q, 6);
      }
    }
  });

  it('φ>1 이면 확인한 차이의 확률은 줄고 양쪽 확률이 0.5 쪽으로 완화된다', () => {
    const tight = compareGammaWithRope(20, 4, 16, 4, 0.5, true, undefined, 1.0);
    const wide = compareGammaWithRope(20, 4, 16, 4, 0.5, true, undefined, 3.5);
    // 더 넓어진 분포 → A·B 승률 차이가 줄어 덜 확신
    expect(Math.abs(wide.pAWin - wide.pBWin)).toBeLessThan(Math.abs(tight.pAWin - tight.pBWin));
    expect(Math.abs(wide.pAWin - 0.5)).toBeLessThan(Math.abs(tight.pAWin - 0.5));
    expect(wide.pAWin + wide.pTie + wide.pBWin).toBeCloseTo(1, 6);
  });

  it('comparePitcherFipWithRope phi=2 는 FIP 확률을 0.5 쪽으로 완화한다', () => {
    const base = {
      hrA: 4,
      bbA: 12,
      soA: 30,
      ipA: 40,
      cFip7A: 7.84,
      hrB: 1,
      bbB: 6,
      soB: 20,
      ipB: 40,
      cFip7B: 7.84,
      priors: { hrRate: 0.09, bbRate: 0.65, soRate: 0.8, priorIp: 7 },
      rope: 0,
      seedKey: 'phi-test',
      nSamples: 4000,
    };
    const s1 = comparePitcherFipWithRope({ ...base, phi: 1 });
    const s2 = comparePitcherFipWithRope({ ...base, phi: 2 });
    // A 가 B 보다 FIP 가 나쁜 케이스 → 과분산 보정 시 A 승률이 0.5 쪽으로 올라온다(덜 확신)
    expect(Math.abs(s2.pAWin - 0.5)).toBeLessThan(Math.abs(s1.pAWin - 0.5));
    expect(s2.logBF10).toBeCloseTo(s1.logBF10 / 2, 8);
    expect(s1.pAWin + s1.pTie + s1.pBWin).toBeCloseTo(1, 6);
  });

  it('oddsRatioMatchup — 투수가 리그 평균이면 타자 확률 유지, 리그 평균끼리는 리그 확률', () => {
    const lg = [0.22, 0.06, 0.01, 0.03, 0.14, 0.17, 0.37];
    const bat = [0.26, 0.08, 0.02, 0.05, 0.16, 0.12, 0.31];
    const pit = [0.19, 0.05, 0.015, 0.04, 0.16, 0.24, 0.305];
    const neutral = oddsRatioMatchup(bat, lg, lg);
    neutral.forEach((v, i) => expect(v).toBeCloseTo(bat[i], 9));
    const ll = oddsRatioMatchup(lg, lg, lg);
    ll.forEach((v, i) => expect(v).toBeCloseTo(lg[i], 9));
    const mix = oddsRatioMatchup(bat, pit, lg);
    expect(mix.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(Math.max(...mix.map((v, i) => Math.abs(v - bat[i])))).toBeGreaterThan(0.01);
  });
});
