import { describe, expect, it } from 'vitest';
import {
  PITCHER_SCORE_THRESHOLDS,
  TIER_LIST,
  TIER_META,
  W_SCORE_THRESHOLDS,
  buildBatterBaselines,
  buildPitcherBaselines,
  compareWithTieBreakers,
  computeArchetype,
  computeBatterComposite,
  computeBatterStats,
  computeBatterTier,
  computePitcherComposite,
  computePitcherStats,
  computePitcherTier,
  computePkmnStatBars,
  formatInnings,
  formatRate,
  getDexBarColor,
  getDexValueColor,
  groupBatterSeasons,
  groupPitcherSeasons,
  isBatterQualified,
  isPitcherQualified,
  leagueFamily,
  matchesLeagueFilter,
  rankLeagueTop4Batters,
  rankLeagueTop4Pitchers,
  resolvePlayerId
} from '../domain';

// ── 골든 샘플 기록 ───────────────────────────────────────────────────────────
// 타자: 5경기 · 14타석 · 10타수 4안타(2루타 1 · 홈런 1) · 볼넷 2 · 몸맞공 1 · 삼진 2 · 희생플라이 1
const BATTER_RECORD = {
  g: 5,
  pa: 14,
  ab: 10,
  h: 4,
  d2: 1,
  d3: 0,
  hr: 1,
  rbi: 3,
  r: 2,
  bb: 2,
  hbp: 1,
  so: 2,
  sb: 1,
  cs: 0,
  sf: 1,
  ibb: 0,
  year: '2026',
  league: '북원리그',
  leagueGroupCode: '37'
};

// 투수: 2경기 · 21아웃(7이닝) · 피안타 6 · 홈런 1 · 실점 3 · 자책 2 · 볼넷 3 · 몸맞공 1 · 삼진 7 · 타자 30 · 타수 25 · 투구수 90
const PITCHER_RECORD = {
  g: 2,
  w: 1,
  l: 0,
  sv: 0,
  hld: 0,
  outs: 21,
  h: 6,
  hr: 1,
  r: 3,
  er: 2,
  bb: 3,
  hbp: 1,
  so: 7,
  bf: 30,
  ab: 25,
  np: 90,
  wp: 1,
  sf: 1,
  ibb: 0,
  year: '2026',
  league: '북원리그',
  leagueGroupCode: '37',
  era_eligible: true
};

describe('domain — 포맷 · 리그 유틸', () => {
  it('formatInnings — 아웃 수를 이닝.아웃 수로 표기', () => {
    expect([0, 1, 2, 3, 20, 21, 154].map(formatInnings)).toEqual([
      '0.0',
      '0.1',
      '0.2',
      '1.0',
      '6.2',
      '7.0',
      '51.1'
    ]);
  });

  it('formatRate — 소수점 앞 0 제거(.615), 비유한값은 .000', () => {
    expect(formatRate(0)).toBe('.000');
    expect(formatRate(0.615)).toBe('.615');
    expect(formatRate(1.917)).toBe('1.917');
    expect(formatRate(0.5)).toBe('.500');
    expect(formatRate(Number.NaN)).toBe('.000');
    expect(formatRate(Number.POSITIVE_INFINITY)).toBe('.000');
  });

  it('leagueFamily — 북원/영서 계열 묶음, 그 외는 자기 이름, 빈 값은 기타', () => {
    expect(leagueFamily('북원리그')).toBe('북원');
    expect(leagueFamily('원주시 북원 클래식')).toBe('북원');
    expect(leagueFamily('영서리그')).toBe('영서');
    expect(leagueFamily('원주시 야구연합회 (2011 토요리그)')).toBe('원주시 야구연합회 (2011 토요리그)');
    expect(leagueFamily('')).toBe('기타');
  });

  it('matchesLeagueFilter — 전체 리그는 통과, 리그 코드/이름 불일치는 제외', () => {
    expect(matchesLeagueFilter({ league: '북원리그', leagueGroupCode: '37' }, '전체 리그')).toBe(true);
    expect(matchesLeagueFilter({ league: '북원리그', leagueGroupCode: '37' }, '북원리그')).toBe(true);
    expect(matchesLeagueFilter({ league: '영서리그', leagueGroupCode: '38' }, '북원리그')).toBe(false);
    expect(matchesLeagueFilter({ league: '영서리그', leagueGroupCode: '38' }, '영서리그')).toBe(true);
    expect(matchesLeagueFilter({ league: '알 수 없는 리그' }, '북원리그')).toBe(false);
  });

  it('resolvePlayerId — 별칭은 대표 선수 ID 로 합치고 모르는 ID 는 그대로 둔다', () => {
    expect(resolvePlayerId('1C47ADA12A2F35409ABEF57C15600A8E')).toBe('1J97J8D48FTG000000NHA87');
    expect(resolvePlayerId('UNKNOWN-ID')).toBe('UNKNOWN-ID');
  });
});

describe('domain — 타자 기록 계산 (골든)', () => {
  const stats = computeBatterStats([BATTER_RECORD]);

  it('타율 · 출루율 · 장타율 · OPS · IsoP · BABIP · BB/K', () => {
    expect(stats.avg).toBeCloseTo(0.4, 12); // 4/10
    expect(stats.obp).toBeCloseTo(0.5, 12); // (4+2+1)/(10+2+1+1) = 7/14
    expect(stats.slg).toBeCloseTo(0.8, 12); // 장타 8 / 10
    expect(stats.ops).toBeCloseTo(1.3, 12);
    expect(stats.isop).toBeCloseTo(0.4, 12);
    expect(stats.babip).toBeCloseTo(0.375, 12); // (4-1)/(10-2-1+1) = 3/8
    expect(stats.bbk).toBeCloseTo(1, 12);
    expect(stats.tb).toBe(8);
  });

  it('wOBA(추정) — 가중치 0.69/0.72/0.89/1.27/1.62/2.1 분자 7.25 / 분모 14', () => {
    expect(stats.woba).toBeCloseTo(0.5178571428571429, 12);
    expect(stats.wrcPlus).toBeNull();
    expect(stats.adjWoba).toBeNull();
  });

  it('홈런 분류 — 분류 자료가 없으면 hrOtf/hrG 0 · hrUnclassified = 총홈런', () => {
    expect(stats.hrOtf).toBe(0);
    expect(stats.hrG).toBe(0);
    expect(stats.hrUnclassified).toBe(1);

    const split = computeBatterStats([
      { ab: 2, h: 1, hr: 1, hrOtf: 1, hrG: 0 },
      { ab: 2, h: 1, hr: 1 }
    ]);
    expect(split.hrOtf).toBe(1);
    expect(split.hrG).toBe(0);
    expect(split.hrUnclassified).toBe(1);
  });

  it('빈 기록 경계 — 비율 지표 0 · null 로 안전', () => {
    const empty = computeBatterStats([]);
    expect(empty.avg).toBe(0);
    expect(empty.ops).toBe(0);
    expect(empty.woba).toBeNull();
    expect(empty.isop).toBeNull();
    expect(empty.babip).toBeNull();
    expect(empty.hrOtf).toBeNull();
    expect(empty.hrG).toBeNull();
  });

  it('규정타석 — 공식 requiredPa 가 있으면 공식 규정 충족을 우선한다', () => {
    const official = computeBatterStats([
      { g: 1, pa: 20, ab: 15, h: 5, requiredPa: 20, officialQualified: false },
      { g: 1, pa: 15, ab: 12, h: 4, requiredPa: 20, officialQualified: false }
    ]);
    expect(official.requiredPa).toBe(20);
    expect(official.officialQualified).toBe(true); // 합산 35 >= 20

    const notOfficial = computeBatterStats([{ g: 1, pa: 19, ab: 15, h: 5, requiredPa: 20, officialQualified: false }]);
    expect(notOfficial.officialQualified).toBe(false);
    expect(notOfficial.requiredPa).toBe(20);
  });

  it('연도·리그 기준선을 넣으면 wRC+ 와 연도·리그 보정 wOBA(adjWoba) 를 계산한다', () => {
    const baselines = buildBatterBaselines([
      {
        id: 'A',
        seasons: [{ year: '2026', league: '북원리그', pa: 20, ab: 16, h: 5, d2: 1, d3: 0, hr: 1, bb: 2, hbp: 0, so: 3, sf: 1, ibb: 0, r: 3 }]
      },
      {
        id: 'B',
        seasons: [{ year: '2026', league: '북원리그', pa: 20, ab: 18, h: 3, d2: 0, d3: 0, hr: 0, bb: 1, hbp: 1, so: 5, sf: 0, ibb: 0, r: 1 }]
      }
    ]);
    const base = baselines.get('2026|북원');
    expect(base).toBeDefined();
    expect(base!.lgWoba).toBeCloseTo(0.2948717948717949, 12);
    expect(base!.lgRunsPerPa).toBeCloseTo(0.1, 12);
    expect(base!.pa).toBe(40);

    const withBaselines = computeBatterStats([BATTER_RECORD], baselines);
    expect(withBaselines.wrcPlus).toBeCloseTo(299.5718864468865, 9);
    expect(withBaselines.adjWoba).toBeCloseTo(0.662445347985348, 12);
  });
});

describe('domain — 투수 기록 계산 (골든)', () => {
  const stats = computePitcherStats([PITCHER_RECORD]);

  it('7이닝 기준 평균자책 · WHIP · K/9 · BB/9 · BB/K · 승률', () => {
    expect(stats.ipDisplay).toBe('7.0');
    expect(stats.era).toBeCloseTo(2, 12); // 2자책 × 7 × 3 / 21
    expect(stats.whip).toBeCloseTo(1.2857142857142858, 12); // (6+3)×3/21
    expect(stats.k9).toBeCloseTo(9, 12); // 7×27/21
    expect(stats.bb9).toBeCloseTo(3.857142857142857, 12);
    expect(stats.kbb).toBeCloseTo(2.3333333333333335, 12);
    expect(stats.k7).toBeCloseTo(7, 12);
    expect(stats.winPct).toBeCloseTo(1, 12);
  });

  it('세부 지표 — K%−BB% · 피안타율 · 피출루율 · 피BABIP · 비자책 비율 · 투구수', () => {
    expect(stats.kPctMinusBbPct).toBeCloseTo(13.333333333333334, 12); // (7-3)/30×100
    expect(stats.baa).toBeCloseTo(0.24, 12); // 6/25
    expect(stats.oba).toBeCloseTo(0.3333333333333333, 12); // (6+3+1)/(25+3+1+1)
    expect(stats.babipAgainst).toBeCloseTo(0.2777777777777778, 12); // (6-1)/(25-7-1+1)
    expect(stats.unearnedRatio).toBeCloseTo(0.3333333333333333, 12); // (3-2)/3
    expect(stats.pPerIp).toBeCloseTo(12.857142857142858, 12); // 90×3/21
    expect(stats.pPerBf).toBeCloseTo(3, 12); // 90/30
    expect(stats.wpPerBasis).toBeCloseTo(1, 12); // 1×7×3/21
  });

  it('9이닝 기준(eraBasis=9)으로 바꾸면 평균자책만 9이닝 환산으로 바뀐다', () => {
    const era9 = computePitcherStats([PITCHER_RECORD], 9);
    expect(era9.era).toBeCloseTo(2.5714285714285716, 12); // 2 × 9 × 3 / 21
    expect(era9.whip).toBeCloseTo(1.2857142857142858, 12);
    expect(era9.k9).toBeCloseTo(9, 12);
  });

  it('빈 기록 경계 — era/whip/k9 0 · safe 필드 null', () => {
    const empty = computePitcherStats([]);
    expect(empty.era).toBe(0);
    expect(empty.whip).toBe(0);
    expect(empty.k9).toBe(0);
    expect(empty.eraSafe).toBeNull();
    expect(empty.whipSafe).toBeNull();
    expect(empty.k7).toBeNull();
    expect(empty.fip).toBeNull();
    expect(empty.eraMinus).toBeNull();
  });

  it('기준선이 있으면 FIP7 · ERA−(ERA 대비) 계산', () => {
    const baselines = buildPitcherBaselines([
      {
        id: 'P1',
        seasons: [{ year: '2026', league: '북원리그', leagueGroupCode: '37', outs: 21, er: 3, hr: 1, bb: 2, ibb: 0, hbp: 1, so: 6, officialQualified: true }]
      },
      {
        id: 'P2',
        seasons: [{ year: '2026', league: '북원리그', leagueGroupCode: '37', outs: 21, er: 5, hr: 2, bb: 4, ibb: 0, hbp: 0, so: 3, officialQualified: true }]
      }
    ]);
    const base = baselines.get('2026|37');
    expect(base).toBeDefined();
    expect(base!.avgEra7).toBeCloseTo(4, 12);
    expect(base!.cFip7).toBeCloseTo(1.6666666666666665, 12);

    const withBaselines = computePitcherStats([PITCHER_RECORD], 7, baselines);
    expect(withBaselines.eraMinus).toBeCloseTo(50, 12);
    expect(withBaselines.fip).toBeCloseTo(2.8888888888888893, 12);
  });

  it('규정이닝 필드 — requiredOuts 와 officialQualified / eraEligible 를 보존한다', () => {
    const s = computePitcherStats([
      { outs: 21, er: 2, r: 3, requiredOuts: 21, officialQualified: false, era_eligible: true }
    ]);
    expect(s.requiredOuts).toBe(21);
    expect(s.officialQualified).toBe(true); // 21아웃 >= 21
    expect(s.eraEligible).toBe(true);
  });
});

describe('domain — 티어 · 등급 경계값 (골든)', () => {
  it('티어 목록과 점수 컷오프 계약', () => {
    expect(TIER_LIST).toEqual(['S+', 'S', 'A+', 'A', 'B+', 'B', 'C']);
    expect(W_SCORE_THRESHOLDS).toEqual({ 'S+': 90, S: 82.7, 'A+': 71.8, A: 60.1, 'B+': 47.4, B: 34.1 });
    expect(PITCHER_SCORE_THRESHOLDS).toEqual({ 'S+': 79, S: 72.7, 'A+': 66.5, A: 59.3, 'B+': 51.8, B: 40.6 });
    expect(Object.keys(TIER_META)).toEqual(['S+', 'S', 'A+', 'A', 'B+', 'B', 'C', 'UNRANKED']);
    expect(TIER_META.UNRANKED.badge).toBe('규정 미달');
  });

  describe('규정타석 · 규정이닝 경계', () => {
    it('타자 — 통산 300타석, 시즌 30타석, 공식 officialQualified 우선', () => {
      expect(isBatterQualified({ pa: 300 }, true)).toBe(true);
      expect(isBatterQualified({ pa: 299 }, true)).toBe(false);
      expect(isBatterQualified({ pa: 30 }, false)).toBe(true);
      expect(isBatterQualified({ pa: 29 }, false)).toBe(false);
      expect(isBatterQualified({ officialQualified: true, pa: 1 }, false)).toBe(true);
      expect(isBatterQualified({ officialQualified: false, pa: 100 }, false)).toBe(false);
      expect(isBatterQualified({ officialQualified: null, pa: 30 }, false)).toBe(true);
      expect(isBatterQualified({ officialQualified: null, pa: 29 }, false)).toBe(false);
    });

    it('투수 — 통산 60이닝(180아웃), 시즌 45아웃 + eraEligible, 공식 officialQualified 우선', () => {
      expect(isPitcherQualified({ outs: 180 }, true)).toBe(true);
      expect(isPitcherQualified({ outs: 179 }, true)).toBe(false);
      expect(isPitcherQualified({ outs: 45, eraEligible: true }, false)).toBe(true);
      expect(isPitcherQualified({ outs: 45 }, false)).toBe(true);
      expect(isPitcherQualified({ outs: 45, eraEligible: false }, false)).toBe(false);
      expect(isPitcherQualified({ outs: 44, eraEligible: true }, false)).toBe(false);
      expect(isPitcherQualified({ officialQualified: true, eraEligible: false, outs: 100 }, false)).toBe(false);
      expect(isPitcherQualified({ officialQualified: true, eraEligible: true, outs: 1 }, false)).toBe(true);
      expect(isPitcherQualified({ officialQualified: null, outs: 45, eraEligible: false }, false)).toBe(false);
    });

    it('규정 미달은 점수와 관계없이 UNRANKED', () => {
      expect(computeBatterTier({ pa: 29 }, false, 99)).toBe('UNRANKED');
      expect(computePitcherTier({ outs: 44, eraEligible: true }, false, 7, 99)).toBe('UNRANKED');
    });
  });

  describe('타자 티어 경계 — 컷오프 이상은 상위 등급', () => {
    const tier = (score: number) => computeBatterTier({ pa: 100 }, false, score);

    it('S+ 90.0 · S 82.7 · A+ 71.8 · A 60.1 · B+ 47.4 · B 34.1 · C 미만', () => {
      expect(tier(90)).toBe('S+');
      expect(tier(89.99)).toBe('S');
      expect(tier(82.7)).toBe('S');
      expect(tier(71.8)).toBe('A+');
      expect(tier(60.1)).toBe('A');
      expect(tier(47.4)).toBe('B+');
      expect(tier(34.1)).toBe('B');
      expect(tier(34.09)).toBe('C');
    });
  });

  describe('투수 티어 경계 — 컷오프 이상은 상위 등급', () => {
    const tier = (score: number) => computePitcherTier({ outs: 100, eraEligible: true }, false, 7, score);

    it('S+ 79.0 · S 72.7 · A+ 66.5 · A 59.3 · B+ 51.8 · B 40.6 · C 미만', () => {
      expect(tier(79)).toBe('S+');
      expect(tier(78.99)).toBe('S');
      expect(tier(72.7)).toBe('S');
      expect(tier(66.5)).toBe('A+');
      expect(tier(59.3)).toBe('A');
      expect(tier(51.8)).toBe('B+');
      expect(tier(40.6)).toBe('B');
      expect(tier(40.59)).toBe('C');
    });
  });
});

describe('domain — 종합 점수 · 도구 점수 (골든)', () => {
  const batterStats = computeBatterStats([BATTER_RECORD]);
  const pitcherStats = computePitcherStats([PITCHER_RECORD]);

  it('타자 EB-wOBA 종합 점수 — 시즌(수축 K=25) 과 통산(수축 K=60) 골든', () => {
    const season = computeBatterComposite(batterStats, false);
    expect(season.score).toBe(57);
    expect(season.scout2080).toBe(56);
    expect(season.reliability).toBe(36); // round(14/(14+25)×100)
    expect(season.ebWoba).toBeCloseTo(0.4830448717948718, 12);
    expect(season.tools.sWoba).toBeCloseTo(54.048498919051326, 9);
    expect(season.tools.sOps).toBeCloseTo(61.830131445904954, 9);
    expect(season.tools.sIso).toBeCloseTo(77.54523996852872, 9);

    const career = computeBatterComposite(batterStats, true);
    expect(career.score).toBe(54.5);
    expect(career.scout2080).toBe(54);
    expect(career.reliability).toBe(19); // round(14/(14+60)×100)
    expect(career.ebWoba).toBeCloseTo(0.46636486486486484, 12);
  });

  it('타자 종합 점수를 실제로 계산해 티어를 매긴다 (precomputedScore 없이)', () => {
    expect(computeBatterTier({ ...batterStats, pa: 100 }, false)).toBe('A'); // 65.3점 → A
    expect(computeBatterTier({ ...batterStats, pa: 100, officialQualified: false }, false)).toBe('UNRANKED');
    expect(computeBatterTier({ ...batterStats, pa: 14, officialQualified: true }, false)).toBe('B+'); // 57점 → B+
  });

  it('투수 정석 공식 종합 점수 (FIP7 45% · ERA7 30% · WHIP 15% · 이닝 10%) 골든', () => {
    const season = computePitcherComposite(pitcherStats, false, 7);
    expect(season.score).toBe(53.4);
    expect(season.scout2080).toBe(53);
    expect(season.reliability).toBe(37); // round(21/(21+36)×100)
    expect(season.tools.sFip).toBeCloseTo(36.79312376383453, 9);
    expect(season.tools.sEra).toBeCloseTo(75.71058199481479, 9);
    expect(season.tools.sWhip).toBeCloseTo(74.73337268791815, 9);
    expect(season.tools.sStam).toBeCloseTo(48.196207332490516, 9);

    const career = computePitcherComposite(pitcherStats, true, 7);
    expect(career.score).toBe(53.9);
    expect(career.reliability).toBe(19); // round(21/(21+90)×100)

    const era9 = computePitcherComposite(pitcherStats, false, 9);
    expect(era9.score).toBe(53.8);
    expect(era9.tools.sEra).toBeCloseTo(77.69725144281868, 9);
  });

  it('투수 종합 점수를 실제로 계산해 티어를 매긴다', () => {
    expect(computePitcherTier({ ...pitcherStats, outs: 100, eraEligible: true }, false)).toBe('A+'); // 68.2점 → A+
    expect(computePitcherTier({ ...pitcherStats, outs: 100, eraEligible: false }, false)).toBe('UNRANKED');
    expect(computePitcherComposite({ ...pitcherStats, outs: 100 }, false, 7).score).toBe(68.2);
  });
});

describe('domain — 아키타입 · 능력치 바 · 정렬 유틸', () => {
  it('타자 아키타입 경계 — 표본 15타석, 장타 0.22, 주루 0.45/경기', () => {
    expect(computeArchetype('BATTER', { pa: 14, slg: 0.8, avg: 0.4 }).label).toBe('신예·표본중');
    expect(computeArchetype('BATTER', { pa: 15, slg: 0.8, avg: 0.4, hr: 1, g: 5, sb: 2, bb: 2, bbk: 1 }).label).toBe('장타 거포');
    expect(computeArchetype('BATTER', { pa: 20, slg: 0.45, avg: 0.25, hr: 0, g: 10, sb: 5, bb: 1, bbk: 0.5 }).label).toBe('준족 주자');
    expect(computeArchetype('BATTER', { pa: 20, slg: 0.45, avg: 0.25, hr: 0, g: 10, sb: 0, bb: 4, bbk: 2 }).label).toBe('눈야구 장인');
    expect(computeArchetype('BATTER', { pa: 20, slg: 0.45, avg: 0.37, hr: 0, g: 10, sb: 0, bb: 1, bbk: 0.5 }).label).toBe('정교한 교타자');
    expect(computeArchetype('BATTER', { pa: 20, slg: 0.45, avg: 0.25, hr: 0, g: 10, sb: 0, bb: 1, bbk: 0.5 }).label).toBe('올라운더');
  });

  it('투수 아키타입 경계 — 9아웃 미만 신예, 세이브/승리, K/9 8.5, BB/9 3.0, 10아웃/경기', () => {
    expect(computeArchetype('PITCHER', { outs: 8, sv: 0, w: 2, k9: 5, bb9: 4, g: 2 }).label).toBe('신예·표본중');
    expect(computeArchetype('PITCHER', { outs: 9, sv: 3, w: 3, k9: 5, bb9: 4, g: 2 }).label).toBe('철벽 마무리');
    expect(computeArchetype('PITCHER', { outs: 9, sv: 0, w: 2, k9: 9, bb9: 4, g: 2 }).label).toBe('탈삼진형');
    expect(computeArchetype('PITCHER', { outs: 9, sv: 0, w: 2, k9: 5, bb9: 3, g: 2 }).label).toBe('제구 장인');
    expect(computeArchetype('PITCHER', { outs: 20, sv: 0, w: 2, k9: 5, bb9: 4, g: 2 }).label).toBe('이닝이터');
    expect(computeArchetype('PITCHER', { outs: 9, sv: 0, w: 2, k9: 5, bb9: 4, g: 2 }).label).toBe('밸런스 투수');
  });

  it('computePkmnStatBars — 타자 6개 능력치(최대 99 · 합산 최대 594) 골든', () => {
    const bars = computePkmnStatBars({ type: 'BATTER' }, computeBatterStats([BATTER_RECORD]));
    expect(bars.map((b) => b.code)).toEqual(['컨택', '장타', '출루', '선구', '해결', '주루']);
    expect(bars.map((b) => b.value)).toEqual([83, 99, 89, 72, 51, 36]);
    expect(bars.every((b) => b.value >= 10 && b.value <= 99)).toBe(true);
    expect(bars.reduce((sum, b) => sum + b.value, 0)).toBeLessThanOrEqual(594);
  });

  it('computePkmnStatBars — 투수 6개 능력치 골든 (평균자책 라벨은 이닝 기준)', () => {
    const bars = computePkmnStatBars({ type: 'PITCHER' }, computePitcherStats([PITCHER_RECORD]));
    expect(bars.map((b) => b.code)).toEqual(['구위', '제구', '억제', '안정', '체력', '기여']);
    expect(bars.map((b) => b.value)).toEqual([72, 64, 74, 53, 71, 90]);
    expect(bars[2].label).toBe('평균자책 (7이닝)');
  });

  it('능력치 색상 경계 — 90 / 78 / 64 / 50 / 35', () => {
    expect([95, 90, 78, 64, 50, 35, 34].map(getDexBarColor)).toEqual([
      'from-cyan-400 to-sky-400 shadow-cyan-400/30',
      'from-cyan-400 to-sky-400 shadow-cyan-400/30',
      'from-emerald-400 to-teal-400 shadow-emerald-400/25',
      'from-lime-400 to-emerald-400 shadow-lime-400/20',
      'from-amber-400 to-yellow-400',
      'from-orange-500 to-amber-500',
      'from-rose-500 to-red-500'
    ]);
    expect([95, 90, 78, 64, 50, 35, 34].map(getDexValueColor)).toEqual([
      'text-cyan-300',
      'text-cyan-300',
      'text-emerald-300',
      'text-lime-300',
      'text-amber-300',
      'text-orange-300',
      'text-rose-400'
    ]);
  });

  it('compareWithTieBreakers — 티어·점수 동률이면 OPS 높은 쪽이 앞 (양수 = A 가 뒤)', () => {
    const rowA = { player: { id: 'a', name: '가' }, stats: { ops: 1.0, pa: 50 }, tier: 'S', tierScore: 80 };
    const rowB = { player: { id: 'b', name: '나' }, stats: { ops: 1.2, pa: 40 }, tier: 'S', tierScore: 80 };
    expect(compareWithTieBreakers(rowA, rowB, 'tier', 'desc')).toBeCloseTo(0.2, 12);
    expect(compareWithTieBreakers(rowB, rowA, 'tier', 'desc')).toBeCloseTo(-0.2, 12);
    expect(compareWithTieBreakers({ ...rowB, tierScore: 81 }, rowA, 'tier', 'desc')).toBeLessThan(0);
  });

  it('rankLeagueTop4 — 점수 내림차순 · 동점이면 OPS(타자)/ERA(투수) 기준으로 4명만', () => {
    const batters = rankLeagueTop4Batters([
      { name: 'a', stats: { ops: 1.0, pa: 50, adjWoba: 0.4 }, tierScore: 50 },
      { name: 'b', stats: { ops: 1.2, pa: 40, adjWoba: 0.6 }, tierScore: 80 },
      { name: 'c', stats: { ops: 0.9, pa: 30, adjWoba: 0.5 }, tierScore: 80 },
      { name: 'd', stats: { ops: 0.8, pa: 30, adjWoba: 0.3 }, tierScore: 40 },
      { name: 'e', stats: { ops: 1.5, pa: 30, adjWoba: 0.7 }, tierScore: 90 }
    ]);
    expect(batters.map((b) => b.name)).toEqual(['e', 'b', 'c', 'a']);
    expect(batters.map((b) => b.score100)).toEqual([90, 80, 80, 50]);

    const pitchers = rankLeagueTop4Pitchers([
      { name: 'a', stats: { era: 3, outs: 30 }, tierScore: 50 },
      { name: 'b', stats: { era: 2, outs: 20 }, tierScore: 80 },
      { name: 'c', stats: { era: 4, outs: 40 }, tierScore: 80 }
    ]);
    expect(pitchers.map((p) => p.name)).toEqual(['b', 'c', 'a']);
  });
});

describe('domain — 선수 묶음 · 기록 변환', () => {
  it('groupBatterSeasons — 선수별 합치고 최신 연도 우선 정렬 · 0번은 null · 별칭 병합', () => {
    const grouped = groupBatterSeasons([
      {
        player_id: 'P1',
        season: 2026,
        name: '홍길동',
        team: '팀A',
        league_name: '북원리그',
        league_group_code: '37',
        back_number: 0,
        g: 3,
        pa: 10,
        ab: 8,
        h: 3,
        hr: 1,
        qualification: { required_pa: 20, qualified: false }
      },
      {
        player_id: 'P1',
        season: 2025,
        name: '홍길동',
        team: '팀B',
        league_name: '북원리그',
        league_group_code: '37',
        back_number: 17,
        g: 5,
        pa: 20,
        ab: 16,
        h: 6,
        qualification: { required_pa: 18, qualified: true }
      },
      { player_id: 'P2', season: 2026, name: '김철수', team: '팀A', back_number: 5, g: 1, pa: 1, ab: 1, h: 0 }
    ]);

    expect(grouped.map((p) => p.id)).toEqual(['P1', 'P2']);
    expect(grouped[0].backNumber).toBe(17); // 0번은 미입력 플레이스홀더 → 최신 유효 등번호
    expect(grouped[0].seasons.map((s: any) => s.year)).toEqual(['2026', '2025']);
    expect(grouped[0].seasons[0].backNumber).toBeNull();
    expect(grouped[0].seasons[0].officialQualified).toBe(false);
    expect(grouped[0].seasons[1].officialQualified).toBe(true);

    // 별칭 ID 는 대표 ID 로 합쳐진다
    const merged = groupBatterSeasons([
      { player_id: '1C47ADA12A2F35409ABEF57C15600A8E', season: 2024, name: '별칭선수', g: 1, pa: 4, ab: 4, h: 1 },
      { player_id: '1J97J8D48FTG000000NHA87', season: 2025, name: '대표선수', g: 1, pa: 4, ab: 4, h: 2 }
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe('1J97J8D48FTG000000NHA87');
    expect(merged[0].seasons.map((s: any) => s.year)).toEqual(['2025', '2024']);
  });

  it('groupPitcherSeasons — 투수 기록 변환 · era_eligible 병합 · np 0 → null', () => {
    const grouped = groupPitcherSeasons([
      {
        player_id: 'Q1',
        season: 2026,
        name: '박투수',
        team: '팀A',
        back_number: 10,
        g: 2,
        w: 1,
        l: 0,
        outs: 21,
        h: 6,
        hr: 1,
        r: 3,
        er: 2,
        bb: 3,
        hbp: 1,
        so: 7,
        bf: 30,
        ab: 25,
        np: 0,
        wp: 1,
        sf: 1,
        ibb: 0,
        era_eligible: true,
        qualification: { required_outs: 21, qualified: true }
      },
      {
        player_id: 'Q1',
        season: 2025,
        name: '박투수',
        team: '팀B',
        back_number: null,
        g: 1,
        w: 0,
        l: 1,
        outs: 12,
        h: 4,
        hr: 0,
        r: 2,
        er: 1,
        bb: 2,
        hbp: 0,
        so: 2,
        bf: 18,
        ab: 16,
        np: 45,
        sf: null,
        ibb: null,
        era_eligible: false,
        qualification: { required_outs: 18, qualified: false }
      }
    ]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0].type).toBe('PITCHER');
    expect(grouped[0].backNumber).toBe(10);
    expect(grouped[0].era_eligible).toBe(true); // 시즌 중 하나라도 true 면 true
    expect(grouped[0].seasons.map((s: any) => s.year)).toEqual(['2026', '2025']);
    expect(grouped[0].seasons[0].np).toBeNull(); // 아웃이 있는데 np 0 → 미수집 null
    expect(grouped[0].seasons[1].np).toBe(45);
    expect(grouped[0].seasons[0].ab).toBe(25);
    expect(grouped[0].seasons[1].ibb).toBeNull();
    expect(grouped[0].seasons[0].requiredOuts).toBe(21);
    expect(grouped[0].seasons[0].officialQualified).toBe(true);
  });
});
