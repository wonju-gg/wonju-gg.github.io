import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildDefenseLeak,
  buildEloRanking,
  buildLeagueMetricStats,
  buildMountUsage,
  buildOpponentScouting,
  buildPositionErrorChips,
  buildRegulationNearMap,
  buildRunsPerGame,
  buildTeamEdgeReport,
  buildTeamMetricsFromRow,
  buildTeamMetricsFromSummary,
  buildTeamRecord,
  buildTeamSeasonStrip,
  buildTop3Dependency,
  formatKbb,
  formatRegulationBatterChip,
  formatRegulationPitcherChip,
  formatTeamRecord,
  formatWinPct,
  isQualifiedPitcher,
  isSmallSampleBatter,
  isSmallSamplePitcher,
  MIN_BATTER_SAMPLE_PA,
  MIN_PITCHER_SAMPLE_OUTS,
  pickRepresentativeBatter,
  pickRepresentativePitcher,
  sortBatterRoster,
  sortPitcherRoster
} from '../teamAnalysis';
import { formatInnings, formatRate } from '../domain';
import { normalizeEmblemManifest, resolveEmblemSrc } from '../schedule';

const TEAM_VIEW = readFileSync('src/features/wonju/components/TeamView.tsx', 'utf8');
const TEAM_FILTER_BAR = readFileSync('src/features/wonju/components/TeamFilterBar.tsx', 'utf8');

describe('teamAnalysis — 시즌 성적(승-패-무·승률)', () => {
  it('공식 수비 행이 있으면 승·패·승률을 쓰고 무승부 = 팀 경기 수 − 승 − 패', () => {
    const rec = buildTeamRecord({
      officialDefense: { stats: { w: 11, l: 4, win_pct: 0.733 } },
      teamGames: 16,
      fallbackPower: { w: 12, l: 4, t: 0 }
    });
    expect(rec).toEqual({ w: 11, l: 4, t: 1, winPct: 0.733, games: 16 });
  });

  it('무승부가 음수로 계산되면 0으로 보정한다', () => {
    const rec = buildTeamRecord({
      officialDefense: { stats: { w: 12, l: 4, win_pct: 0.75 } },
      teamGames: 14
    });
    expect(rec?.t).toBe(0);
  });

  it('공식 행이 없으면 teamPower(w·l·t)로 폴백하고 승률을 계산한다', () => {
    const rec = buildTeamRecord({ fallbackPower: { w: 12, l: 2, t: 0 } });
    expect(rec).toEqual({ w: 12, l: 2, t: 0, winPct: 12 / 14, games: 14 });
  });

  it('자료가 없으면 null — 표시는 —', () => {
    expect(buildTeamRecord({})).toBeNull();
    expect(buildTeamRecord({ officialDefense: { stats: {} }, fallbackPower: {} })).toBeNull();
    expect(formatTeamRecord(null)).toBe('—');
    expect(formatWinPct(null)).toBe('—');
  });

  it('문구 포맷', () => {
    expect(formatTeamRecord({ w: 12, l: 2, t: 0, winPct: 0.857, games: 14 })).toBe('12승 2패 0무');
    expect(formatWinPct(0.857)).toBe('.857');
    expect(formatWinPct(1)).toBe('1.000');
  });
});

describe('teamAnalysis — 리그 내 Elo 순위', () => {
  const peers = [
    { team: '명성 야구단', elo: 1839.7 },
    { team: 'WOLVES', elo: 1809.8 },
    { team: '노블레스', elo: 1706.8 },
    { team: 'elo 없음', elo: null }
  ];

  it('같은 리그 팀들 중 자기보다 높은 elo 개수 + 1', () => {
    expect(buildEloRanking({ team: 'WOLVES', peers })).toEqual({ rank: 2, total: 3, elo: 1809.8 });
    expect(buildEloRanking({ team: '노블레스', peers })?.rank).toBe(3);
  });

  it('elo 가 null 인 팀은 순위 모수에서 제외 · 자기 elo 가 없으면 null', () => {
    expect(buildEloRanking({ team: 'elo 없음', peers })).toBeNull();
    expect(buildEloRanking({ team: '없는 팀', peers })).toBeNull();
  });

  it('동률 elo 는 같은 순위(경쟁 순위)', () => {
    const r = buildEloRanking({
      team: 'B',
      peers: [
        { team: 'A', elo: 1700 },
        { team: 'B', elo: 1700 },
        { team: 'C', elo: 1600 }
      ]
    });
    expect(r?.rank).toBe(1);
  });
});

describe('teamAnalysis — 경기당 득점/실점 · 요약 스트립', () => {
  it('득점·실점을 경기 수로 나눈다', () => {
    const r = buildRunsPerGame({ runsFor: 160, runsAgainst: 75, games: 14 });
    expect(r?.rsPerG).toBeCloseTo(11.4286, 3);
    expect(r?.raPerG).toBeCloseTo(5.3571, 3);
    expect(r?.games).toBe(14);
    expect(buildRunsPerGame({ runsFor: 10, runsAgainst: 10, games: 0 })).toBeNull();
  });

  it('단일 시즌 스트립 — 4칸 모두 채운다', () => {
    const summary = {
      teamGames: 14,
      teamBatting: { r: 160, h: 170, rbi: 134 },
      teamPitching: { r: 75 },
      batterRoster: [],
      pitcherRoster: []
    };
    const strip = buildTeamSeasonStrip({
      year: '2026',
      team: 'WOLVES',
      summary,
      officialDefense: { stats: { w: 12, l: 2, win_pct: 0.857 }, games_total: 16, games_forfeit: 2 },
      divisionPeers: [
        { team: '명성 야구단', elo: 1839.7 },
        { team: 'WOLVES', elo: 1809.8 }
      ],
      form5: 'WWWLW'
    });
    expect(strip.record).toMatchObject({ w: 12, l: 2, t: 0 });
    expect(strip.elo).toEqual({ rank: 2, total: 2, elo: 1809.8 });
    expect(strip.form5).toBe('WWWLW');
    expect(strip.runs?.games).toBe(14);
    expect(strip.runs?.rsPerG).toBeCloseTo(11.4286, 3);
  });

  it('통산(ALL)은 스트립 값을 비운다(— 표시)', () => {
    const strip = buildTeamSeasonStrip({
      year: 'ALL',
      team: 'WOLVES',
      summary: { teamGames: 14, teamBatting: { r: 160 }, teamPitching: { r: 75 } },
      officialDefense: { stats: { w: 12, l: 2 } },
      divisionPeers: [{ team: 'WOLVES', elo: 1809.8 }],
      form5: 'WWWWW'
    });
    expect(strip).toEqual({ record: null, elo: null, form5: '', runs: null });
  });

  it('공식 행·팀 경기 수가 없어도 fallbackPower 와 공식 경기 수로 계산한다', () => {
    const strip = buildTeamSeasonStrip({
      year: '2026',
      team: 'WOLVES',
      summary: { teamGames: null, teamBatting: { r: 160 }, teamPitching: { r: 75 } },
      officialDefense: { stats: { w: 12, l: 2 }, games_total: 16, games_forfeit: 2 },
      fallbackPower: { w: 12, l: 2, t: 0 },
      divisionPeers: []
    });
    expect(strip.record).toMatchObject({ w: 12, l: 2 });
    expect(strip.runs?.games).toBe(14);
    expect(strip.elo).toBeNull();
  });
});

describe('teamAnalysis — 리그 평균 대비 강점·약점(z-score)', () => {
  const rows = [
    // 같은 리그 4팀: ERA 평균 8.00 · sd ≈ 1.0 이 되도록 구성
    { team: 'A', teamOps: 0.95, teamObp: 0.4, teamSlg: 0.55, teamIso: 0.15, teamBbRate: 0.12, teamKRate: 0.1, teamRpg: 10, teamEra: 7.0, teamWhip: 1.8, teamFip: 7.0, teamKbb: 1.4, teamK7: 5.0, teamBb7: 3.5, teamRapg: 7.0, teamGames: 14 },
    { team: 'B', teamOps: 0.95, teamObp: 0.4, teamSlg: 0.55, teamIso: 0.15, teamBbRate: 0.12, teamKRate: 0.1, teamRpg: 10, teamEra: 7.0, teamWhip: 1.8, teamFip: 7.0, teamKbb: 1.4, teamK7: 5.0, teamBb7: 3.5, teamRapg: 7.0, teamGames: 14 },
    { team: 'C', teamOps: 0.95, teamObp: 0.4, teamSlg: 0.55, teamIso: 0.15, teamBbRate: 0.12, teamKRate: 0.1, teamRpg: 10, teamEra: 10.0, teamWhip: 1.8, teamFip: 7.0, teamKbb: 1.4, teamK7: 5.0, teamBb7: 3.5, teamRapg: 7.0, teamGames: 14 }
  ];

  it('행에서 지표를 뽑고 평균·표준편차를 구한다', () => {
    expect(buildTeamMetricsFromRow(rows[0]).era).toBe(7);
    const stats = buildLeagueMetricStats(rows);
    expect(stats.era?.mean).toBeCloseTo(8, 6);
    expect(stats.era?.sd).toBeCloseTo(Math.sqrt(2), 6);
    // 표준편차가 0(부동소수 오차 수준)인 지표는 표준화에서 건너뛴다
    expect(stats.ops?.sd ?? 0).toBeLessThan(1e-9);
  });

  it('낮을수록 좋은 ERA 는 낮은 값이 강점, 높은 OPS·삼진율은 약점으로 고른다', () => {
    const stats = {
      era: { mean: 8.1, sd: 1.0 },
      ops: { mean: 0.9, sd: 0.05 },
      kRate: { mean: 0.124, sd: 0.02 }
    };
    const report = buildTeamEdgeReport({ era: 5.87, ops: 0.824, kRate: 0.162 }, stats);
    expect(report.weapon?.key).toBe('era');
    expect(report.weapon?.title).toBe('마운드 ERA 우위');
    expect(report.weapon?.valueText).toBe('5.87');
    expect(report.weapon?.avgText).toBe('8.10');
    expect(report.weapon?.gapText).toBe('−2.23');
    expect(report.weapon?.detail).toBe('팀 ERA 5.87 · 리그 평균 8.10 대비 −2.23');
    expect(report.strengths.map((e) => e.key)).toEqual(['era']);
    expect(report.weaknesses.map((e) => e.key).sort()).toEqual(['kRate', 'ops']);
    const opsEdge = report.all.find((e) => e.key === 'ops');
    expect(opsEdge?.valueText).toBe('.824');
    expect(opsEdge?.gapText).toBe('−0.076');
    const kEdge = report.all.find((e) => e.key === 'kRate');
    expect(kEdge?.title).toBe('삼진 과다');
    expect(kEdge?.valueText).toBe('16.2%');
    expect(kEdge?.gapText).toBe('+3.8%p');
    expect(report.weakness?.detail).toBe('팀 삼진율 16.2% · 리그 평균 12.4% 대비 +3.8%p');
  });

  it('강점·약점 임계(0.35σ)를 안 넘는 지표는 목록에서 빠지고 weapon 만 최고 지표로 폴백한다 — weakness 는 null', () => {
    const stats = {
      era: { mean: 8.0, sd: 10.0 },
      ops: { mean: 0.9, sd: 10.0 }
    };
    const report = buildTeamEdgeReport({ era: 8.5, ops: 0.85 }, stats);
    expect(report.strengths).toEqual([]);
    expect(report.weaknesses).toEqual([]);
    expect(report.weapon?.key).toBe('ops');
    // 평균 미만 지표가 없으면 약점은 없다 — 강점 팀의 상대 최하 지표를 '약점'이라 부르지 않는다
    expect(report.weakness).toBeNull();
    expect(report.all.length).toBe(2);
  });

  it('모든 지표가 리그 평균 이상인 팀(노블레스형)은 weaknesses 빈 배열 · weakness === null', () => {
    const stats = {
      ops: { mean: 0.80, sd: 0.05 },
      kRate: { mean: 0.158, sd: 0.02 },
      era: { mean: 9.0, sd: 1.5 }
    };
    // OPS 1.162(높음 좋음) · 삼진율 14.8%(낮음 좋음) · ERA 8.42(낮음 좋음) — 모둠 평균보다 좋은 쪽
    const report = buildTeamEdgeReport({ ops: 1.162, kRate: 0.148, era: 8.42 }, stats);
    expect(report.weaknesses).toEqual([]);
    expect(report.weakness).toBeNull();
    expect(report.strengths.length).toBeGreaterThan(0);
  });

  it('평균을 밑도는 지표가 있으면 그중 가장 나쁜 지표가 weakness', () => {
    const stats = { era: { mean: 9.0, sd: 1.5 }, ops: { mean: 0.8, sd: 0.05 } };
    const report = buildTeamEdgeReport({ era: 14.0, ops: 0.82 }, stats);
    expect(report.weakness?.key).toBe('era');
  });

  it('비교할 지표가 없으면 모두 null/빈 배열', () => {
    const report = buildTeamEdgeReport({}, {});
    expect(report.weapon).toBeNull();
    expect(report.weakness).toBeNull();
    expect(report.strengths).toEqual([]);
    expect(report.weaknesses).toEqual([]);
    expect(report.all).toEqual([]);
  });

  it('summary 에서 지표를 뽑는다 — 경기당 득점·실점 · K/BB · 7이닝당 볼넷 포함', () => {
    const m = buildTeamMetricsFromSummary({
      teamGames: 14,
      teamBatting: { ops: 1.0, obp: 0.45, slg: 0.55, isop: 0.1, pa: 400, bb: 50, so: 60, r: 140 },
      teamPitching: { eraSafe: 6.0, whipSafe: 1.6, fip: 6.2, kbbSafe: 1.5, k7: 5.0, outs: 210, bb: 40, r: 80 }
    });
    expect(m.rpg).toBe(10);
    expect(m.rapg).toBeCloseTo(80 / 14, 6);
    expect(m.bb7).toBe(4);
    expect(m.kbb).toBe(1.5);
    expect(m.bbRate).toBe(50 / 400);
  });
});

describe('teamAnalysis — 타선 상위 3인 의존도', () => {
  const player = (id: string, h: number, rbi: number, pa: number) => ({
    player: { id, name: `선수${id}` },
    stats: { h, rbi, pa }
  });

  it('안타 상위 3명의 안타·타점 점유율을 계산한다', () => {
    const dep = buildTop3Dependency({
      teamBatting: { h: 100, rbi: 80 },
      batterRoster: [player('1', 20, 18, 50), player('2', 15, 12, 40), player('3', 10, 10, 35), player('4', 5, 5, 20)]
    });
    expect(dep?.top.map((p) => p.id)).toEqual(['1', '2', '3']);
    expect(dep?.hitsShare).toBeCloseTo(45 / 100, 6);
    expect(dep?.rbiShare).toBeCloseTo(40 / 80, 6);
    expect(dep?.tag).toBe('상위 3인 의존형');
  });

  it('점유율 구간별 태그 — 33% 이하 분산형 / 중간 보통', () => {
    const low = buildTop3Dependency({
      teamBatting: { h: 100, rbi: 80 },
      batterRoster: [player('1', 14, 10, 50), player('2', 10, 10, 40), player('3', 9, 8, 35), player('4', 2, 2, 20)]
    });
    expect(low?.tag).toBe('분산형');
    const mid = buildTop3Dependency({
      teamBatting: { h: 100, rbi: 80 },
      batterRoster: [player('1', 15, 10, 50), player('2', 11, 10, 40), player('3', 10, 8, 35), player('4', 2, 2, 20)]
    });
    expect(mid?.tag).toBe('보통');
  });

  it('로스터가 비면 null · 안타 0 이면 점유율 null', () => {
    expect(buildTop3Dependency({ batterRoster: [] })).toBeNull();
    const z = buildTop3Dependency({
      teamBatting: { h: 0, rbi: 0 },
      batterRoster: [player('1', 0, 0, 5)]
    });
    expect(z?.hitsShare).toBeNull();
    expect(z?.rbiShare).toBeNull();
  });
});

describe('teamAnalysis — 수비 누수(RA − ERA)', () => {
  it('7이닝 환산 RA − ERA = 비자책 실점의 7이닝 환산', () => {
    const leak = buildDefenseLeak({ teamPitching: { outs: 236, r: 75, er: 66 } });
    expect(leak?.ra7).toBeCloseTo((75 * 21) / 236, 6);
    expect(leak?.era).toBeCloseTo((66 * 21) / 236, 6);
    expect(leak?.leak).toBeCloseTo(9 * 21 / 236, 6);
    expect(leak?.unearned).toBe(9);
    expect(leak?.level).toBe('mid');
  });

  it('1.0 이상 high · 0.35 이하 low · 자료 없으면 null', () => {
    expect(buildDefenseLeak({ teamPitching: { outs: 210, r: 100, er: 70 } })?.level).toBe('high');
    expect(buildDefenseLeak({ teamPitching: { outs: 210, r: 70, er: 70 } })?.level).toBe('low');
    expect(buildDefenseLeak({ teamPitching: { outs: 0, r: 10, er: 5 } })).toBeNull();
    expect(buildDefenseLeak({ teamPitching: { outs: 21, r: 5, er: 10 } })).toBeNull();
  });
});

describe('teamAnalysis — 마운드 상위 3인 이닝 점유율 · 팀 K/BB', () => {
  it('outs 정수 합산 기준 상위 3명 점유율', () => {
    const usage = buildMountUsage({
      teamPitching: { outs: 70, so: 78, bb: 51 },
      pitcherRoster: [
        { stats: { outs: 30 } },
        { stats: { outs: 20 } },
        { stats: { outs: 10 } },
        { stats: { outs: 10 } }
      ]
    });
    expect(usage.top3Outs).toBe(60);
    expect(usage.top3Share).toBeCloseTo(60 / 70, 6);
    expect(usage.kbbText).toBe('1.53');
  });

  it('볼넷 0 이면 ∞, 둘 다 0 이면 —', () => {
    expect(formatKbb(10, 0)).toBe('∞');
    expect(formatKbb(0, 0)).toBe('—');
    expect(formatKbb(10, 4)).toBe('2.50');
    expect(buildMountUsage({ teamPitching: { outs: 0, so: 0, bb: 0 }, pitcherRoster: [] }).top3Share).toBeNull();
    expect(buildMountUsage({ teamPitching: { outs: 15, so: 0, bb: 0 }, pitcherRoster: [] }).kbbText).toBe('—');
  });
});

describe('teamAnalysis — 로스터 정렬', () => {
  const b = (id: string, tier: string, score: number, pa: number, ops: number) => ({
    player: { id },
    tier,
    tierScore: score,
    stats: { pa, ops, h: 0 }
  });
  const p = (id: string, tier: string, score: number, outs: number, era: number | null, qualified: boolean | null) => ({
    player: { id },
    tier,
    tierScore: score,
    stats: { outs, eraSafe: era, officialQualified: qualified }
  });

  it('타자 — 티어순 / 타석순 / OPS순, 원본은 유지', () => {
    const roster = [b('low', 'UNRANKED', 10, 30, 0.5), b('s', 'S', 88, 20, 1.2), b('a', 'A+', 75, 45, 0.9)];
    const before = roster.map((r) => r.player.id);
    expect(sortBatterRoster(roster, 'tier').map((r) => r.player.id)).toEqual(['s', 'a', 'low']);
    expect(sortBatterRoster(roster, 'pa').map((r) => r.player.id)).toEqual(['a', 'low', 's']);
    expect(sortBatterRoster(roster, 'ops').map((r) => r.player.id)).toEqual(['s', 'a', 'low']);
    expect(roster.map((r) => r.player.id)).toEqual(before);
  });

  it('투수 ERA순 — 3.0이닝 초과 표본을 ERA 순으로, 소표본 1~3이닝(3.0이닝 포함) ERA 0.00 은 맨 뒤로', () => {
    const roster = [
      p('small', 'UNRANKED', 20, 3, 0, false),
      p('ace', 'S', 80, 76, 2.5, true),
      p('second', 'A', 70, 80, 3.0, true),
      p('relief', 'UNRANKED', 30, 40, 1.5, false)
    ];
    expect(sortPitcherRoster(roster, 'era').map((r) => r.player.id)).toEqual(['relief', 'ace', 'second', 'small']);
    expect(sortPitcherRoster(roster, 'ip').map((r) => r.player.id)).toEqual(['second', 'ace', 'relief', 'small']);
    expect(sortPitcherRoster(roster, 'tier').map((r) => r.player.id)).toEqual(['ace', 'second', 'relief', 'small']);
  });

  it('ERA순 — 규정 투수가 한 명도 없는 팀(전원 미달)에서도 소표본 0.00 이 1위로 뜨지 않는다', () => {
    const roster = [
      p('threeOuts', 'UNRANKED', 10, 3, 0, false),
      p('threeInnings', 'UNRANKED', 10, 9, 0, false),
      p('sevenIp', 'UNRANKED', 30, 63, 7.18, false),
      p('fiveIp', 'UNRANKED', 30, 60, 3.89, false),
      p('sixIp', 'UNRANKED', 30, 60, 3.5, false)
    ];
    const order = sortPitcherRoster(roster, 'era').map((r) => r.player.id);
    expect(order[0]).toBe('sixIp');
    // 3.0이닝(9 outs) 포함 소표본은 뒤로 — 3.0이닝 0.00 ERA 가 1위로 뜨지 않는다
    expect(order.slice(0, 3)).toEqual(['sixIp', 'fiveIp', 'sevenIp']);
    expect(order.slice(3).sort()).toEqual(['threeInnings', 'threeOuts']);
    expect(order[order.length - 1]).toBe('threeOuts');
  });

  it('투수 동률 ERA 는 outs 내림차순을 2차 기준으로 쓴다', () => {
    const roster = [p('short', 'A', 70, 60, 2.0, true), p('long', 'A', 70, 80, 2.0, true)];
    expect(sortPitcherRoster(roster, 'era').map((r) => r.player.id)).toEqual(['long', 'short']);
  });

  it('동등급·미달(티어 정렬)에서는 outs 내림차순을 2차 기준으로 써 소표본 ERA 0.00 이 위로 뜨지 않는다', () => {
    const roster = [p('smallZero', 'UNRANKED', 25, 3, 0, false), p('longer', 'UNRANKED', 25, 60, 4.0, false)];
    expect(sortPitcherRoster(roster, 'tier').map((r) => r.player.id)).toEqual(['longer', 'smallZero']);
  });

  it('티어순 소표본 가드 — 0.1이닝(1아웃) ERA 210 투수는 점수가 높아도 3.0이닝(9아웃) 이상 투수 뒤로', () => {
    // 태풍 2026 실제 상황: 지영학 1아웃은 신뢰도 보정으로 W-Score 가 ~50 근처로 수렴해
    // 규정 미달 동료(안해균 29아웃·ERA 13.04 등)보다 점수가 높게 나온다.
    const roster = [
      p('jiyoung', 'UNRANKED', 49, 1, 210.0, false),
      p('anhae', 'UNRANKED', 44, 29, 13.04, false),
      p('namtaek', 'UNRANKED', 38, 27, 20.22, false),
      p('leejong', 'UNRANKED', 30, 9, 21.0, false),
      p('jungeon', 'UNRANKED', 20, 3, 35.0, false)
    ];
    const order = sortPitcherRoster(roster, 'tier').map((r) => r.player.id);
    expect(order[0]).toBe('anhae');
    expect(order.slice(0, 3)).toEqual(['anhae', 'namtaek', 'leejong']);
    // 9아웃 미만 소표본(3·1아웃)은 맨 뒤 — 그 안에서는 아웃 많은 순이라 1아웃 지영학이 맨 아래
    expect(order.slice(3)).toEqual(['jungeon', 'jiyoung']);
  });

  it('티어순 소표본 가드 — 타자 10타석 미만은 점수가 높아도 뒤로', () => {
    const roster = [
      b('smallHot', 'UNRANKED', 52, 4, 1.5),
      b('enough', 'UNRANKED', 41, 30, 0.7),
      b('enough2', 'UNRANKED', 35, 22, 0.62)
    ];
    const order = sortBatterRoster(roster, 'tier').map((r) => r.player.id);
    expect(order).toEqual(['enough', 'enough2', 'smallHot']);
  });

  it('대표 선정 — 소표본은 후순위, 규정자가 있으면 규정자 우선', () => {
    const pitchers = [
      p('jiyoung', 'UNRANKED', 49, 1, 210.0, false),
      p('anhae', 'UNRANKED', 44, 29, 13.04, false)
    ];
    expect(pickRepresentativePitcher(pitchers)?.player.id).toBe('anhae');
    // 규정 투수가 있으면 소표본이 먼저 와도 규정 투수를 고른다
    const withAce = [p('jiyoung', 'UNRANKED', 49, 1, 210.0, false), p('ace', 'S', 80, 76, 2.5, true)];
    expect(pickRepresentativePitcher(withAce)?.player.id).toBe('ace');
    // 모두 소표본이면 그중에서라도 등판 투수를 고른다(0아웃 제외)
    expect(pickRepresentativePitcher([p('zero', 'UNRANKED', 50, 0, null, false), p('jiyoung', 'UNRANKED', 49, 1, 210.0, false)])?.player.id).toBe('jiyoung');
    expect(pickRepresentativePitcher([])).toBeNull();

    const batters = [b('smallHot', 'UNRANKED', 52, 4, 1.5), b('enough', 'UNRANKED', 41, 30, 0.7)];
    expect(pickRepresentativeBatter(batters)?.player.id).toBe('enough');
    expect(pickRepresentativeBatter([b('ace', 'S+', 92, 44, 1.1), b('smallHot', 'UNRANKED', 52, 4, 1.5)])?.player.id).toBe('ace');
    expect(pickRepresentativeBatter([])).toBeNull();
  });

  it('소표본 기준 — 투수 9아웃(3.0이닝) 미만 · 타자 10타석 미만', () => {
    expect(MIN_PITCHER_SAMPLE_OUTS).toBe(9);
    expect(MIN_BATTER_SAMPLE_PA).toBe(10);
    expect(isSmallSamplePitcher({ stats: { outs: 8 } })).toBe(true);
    expect(isSmallSamplePitcher({ stats: { outs: 9 } })).toBe(false);
    expect(isSmallSampleBatter({ stats: { pa: 9 } })).toBe(true);
    expect(isSmallSampleBatter({ stats: { pa: 10 } })).toBe(false);
  });

  it('표기 통일 — OPS 는 .764·1.162, 이닝은 야구식 58.1', () => {
    expect(formatRate(0.764)).toBe('.764');
    expect(formatRate(1.162)).toBe('1.162');
    expect(formatInnings(175)).toBe('58.1');
    expect(formatInnings(3)).toBe('1.0');
  });

  it('isQualifiedPitcher — 공식 플래그 우선, 없으면 requiredOuts(또는 팀 경기 × 6아웃)', () => {
    expect(isQualifiedPitcher({ stats: { officialQualified: true, outs: 1 } })).toBe(true);
    expect(isQualifiedPitcher({ stats: { officialQualified: false, outs: 999 } })).toBe(false);
    expect(isQualifiedPitcher({ stats: { officialQualified: null, outs: 84, requiredOuts: 84 } })).toBe(true);
    expect(isQualifiedPitcher({ stats: { officialQualified: null, outs: 83, requiredOuts: 84 } })).toBe(false);
    expect(isQualifiedPitcher({ stats: { officialQualified: null, outs: 84 } }, 14)).toBe(true);
  });
});

describe('teamAnalysis — 규정 임박 미니 배지', () => {
  const summary = (teamGames: number | null) => ({
    teamGames,
    batterRoster: [
      { player: { id: 'b1' }, stats: { pa: 25, requiredPa: 28, officialQualified: false } },
      { player: { id: 'b2' }, stats: { pa: 22, requiredPa: 28, officialQualified: false } },
      { player: { id: 'b3' }, stats: { pa: 28, requiredPa: 28, officialQualified: true } },
      { player: { id: 'b4' }, stats: { pa: 26 } }
    ],
    pitcherRoster: [
      { player: { id: 'p1' }, stats: { outs: 76, requiredOuts: 84, officialQualified: false } },
      { player: { id: 'p2' }, stats: { outs: 75, requiredOuts: 84, officialQualified: false } },
      { player: { id: 'p3' }, stats: { outs: 74, requiredOuts: 84, officialQualified: false } },
      { player: { id: 'p4' }, stats: { outs: 84, requiredOuts: 84, officialQualified: true } },
      { player: { id: 'p5' }, stats: { outs: 78 } }
    ]
  });

  it('타자 3타석 이내 · 투수 3.0이닝(9 outs) 이내만 잡는다', () => {
    const near = buildRegulationNearMap(summary(14), '2026');
    // b4: requiredPa 없음 → teamGames × 2 = 28, 26 → 2타석 남음
    expect(near.batter).toEqual({ b1: 3, b4: 2 });
    // p2: 9 outs 남음 = 정확히 3.0이닝 경계 → 포함 · p3: 10 outs → 제외
    // p5: requiredOuts 없음 → teamGames × 6 = 84, 78 → 6 outs 남음
    expect(near.pitcher).toEqual({ p1: 8, p2: 9, p5: 6 });
    expect(near.pitcher.p3).toBeUndefined();
  });

  it('통산(ALL)·teamGames 없음·규정 충족 선수는 배지를 달지 않는다', () => {
    expect(buildRegulationNearMap(summary(14), 'ALL')).toEqual({ batter: {}, pitcher: {} });
    expect(buildRegulationNearMap(summary(null), '2026')).toEqual({ batter: {}, pitcher: {} });
  });

  it('칩 문구', () => {
    expect(formatRegulationBatterChip(3)).toBe('규정 -3타석');
    expect(formatRegulationPitcherChip(8)).toBe('규정 -2.2이닝');
    expect(formatRegulationPitcherChip(9)).toBe('규정 -3.0이닝');
  });
});

describe('teamAnalysis — 포지션별 실책 9개 칩 강약', () => {
  it('0 은 zero(약하게) · 팀 내 최다(동률 포함)는 max(강조)', () => {
    const chips = buildPositionErrorChips({ 투실: 1, 포실: 0, '2실': 4, '3실': 4, 유실: 2 });
    expect(chips.find((c) => c.pos === '포실')?.state).toBe('zero');
    expect(chips.find((c) => c.pos === '2실')?.state).toBe('max');
    expect(chips.find((c) => c.pos === '3실')?.state).toBe('max');
    expect(chips.find((c) => c.pos === '유실')?.state).toBe('normal');
    expect(chips.find((c) => c.pos === '투실')?.state).toBe('normal');
    expect(buildPositionErrorChips(undefined)).toEqual([]);
  });
});

describe('teamAnalysis — TeamView 소스 가드', () => {
  it('흐름 — 시즌 요약 스트립 → 팀 타이틀 → 스카우팅 → 2열 대칭 요약 → 진단 → 로스터 → 비교표(하단)', () => {
    const strip = TEAM_VIEW.indexOf('data-testid="team-season-strip"');
    const titles = TEAM_VIEW.indexOf('data-testid="team-title-strip"');
    const scouting = TEAM_VIEW.indexOf('data-testid="team-scouting-card"');
    const cards = TEAM_VIEW.indexOf('{/* 팀 헤더 & 2열 대칭 요약');
    const diagnosis = TEAM_VIEW.indexOf('data-testid="team-diagnosis-section"');
    const roster = TEAM_VIEW.indexOf('{/* 타자 / 투수 로스터');
    const table = TEAM_VIEW.indexOf('{/* 북원 · 영서 팀 순위 비교표 */}');
    const filterBar = TEAM_VIEW.indexOf('<TeamFilterBar');
    expect(filterBar).toBeGreaterThan(0);
    expect(strip).toBeGreaterThan(filterBar);
    expect(titles).toBeGreaterThan(strip);
    expect(scouting).toBeGreaterThan(titles);
    expect(cards).toBeGreaterThan(scouting);
    expect(diagnosis).toBeGreaterThan(cards);
    expect(roster).toBeGreaterThan(diagnosis);
    expect(table).toBeGreaterThan(roster);
    expect(TEAM_VIEW).toContain('팀을 누르면 상세 전력이 열려요.');
    expect(TEAM_VIEW).not.toContain('위 전력');
    expect(TEAM_VIEW).toContain('detailRef.current?.scrollIntoView');
  });

  it('전체 비교 1탭 점프 버튼 — 상단 시즌 요약 스트립에서 하단 비교표(team-power-compare)로 부드럽게 이동', () => {
    const jump = TEAM_VIEW.indexOf('data-testid="team-power-jump-compare"');
    const strip = TEAM_VIEW.indexOf('data-testid="team-season-strip"');
    const scouting = TEAM_VIEW.indexOf('data-testid="team-scouting-card"');
    const table = TEAM_VIEW.indexOf('{/* 북원 · 영서 팀 순위 비교표 */}');
    expect(jump).toBeGreaterThan(strip);
    expect(jump).toBeLessThan(scouting);
    expect(jump).toBeLessThan(table);
    expect(TEAM_VIEW).toContain('전체 비교 ↓');
    expect(TEAM_VIEW).toContain('const compareRef = useRef<HTMLElement | null>(null);');
    expect(TEAM_VIEW).toContain("compareRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })");
    expect(TEAM_VIEW).toContain('ref={compareRef}');
    expect(TEAM_VIEW).toContain('data-testid="team-power-compare"');
    expect(TEAM_VIEW).toContain('scroll-mt-4 sm:scroll-mt-16');
  });

  it('360px(S24) 비교표 S+·S 잘림 교정 — 모바일 헤더 ? 3개 숨김 + 제목 옆 ? 1개 통합', () => {
    const hiddenTips = TEAM_VIEW.match(/<span className="hidden sm:inline-flex">\s*<HelpTip/g)?.length || 0;
    expect(hiddenTips).toBeGreaterThanOrEqual(3);
    expect(TEAM_VIEW).toContain('label="팀 전력 비교표 지표 설명"');
  });

  it('현역 전력분석 요소가 모두 렌더된다', () => {
    for (const id of [
      'data-testid="team-top3-dependency"',
      'data-testid="team-defense-leak"',
      'data-testid="team-mound-usage"',
      'data-testid="team-diagnosis-report"',
      'data-testid="team-position-error-chips"',
      'data-testid="regulation-near-batter"',
      'data-testid="regulation-near-pitcher"',
      'data-testid={`batter-sort-${key}`}',
      'data-testid={`pitcher-sort-${key}`}',
      'data-testid={`team-sort-${key}`}'
    ]) {
      expect(TEAM_VIEW).toContain(id);
    }
    expect(TEAM_VIEW).toContain("['pa', '타석순']");
    expect(TEAM_VIEW).toContain("['era', 'ERA순']");
  });

  it('중복·교과서 조언·괄호 부연 설명이 제거됐다', () => {
    expect(TEAM_VIEW).not.toContain('초구 스트라이크');
    expect(TEAM_VIEW).not.toContain('9개 포지션');
    expect(TEAM_VIEW).not.toContain('간판 타자');
    expect(TEAM_VIEW).not.toContain('팀 에이스');
    expect(TEAM_VIEW).not.toContain('data-team-award-titles');
    expect(TEAM_VIEW).not.toContain('team-strengths-accordion');
    expect(TEAM_VIEW).not.toContain('team-remedies-accordion');
    expect(TEAM_VIEW).not.toContain('북원(2부)과 영서(3부)를 구분해');
  });

  it('모바일 디테일 교정 — nowrap 단위 · 2단 티어 헤더 · 비교표 4×1 1줄 정렬 버튼 · 페이드 힌트 유지', () => {
    expect(TEAM_VIEW).toContain('data-testid="team-attack-baseline"');
    expect(TEAM_VIEW).toContain('grid grid-cols-4 gap-1 sm:gap-0.5');
    expect(TEAM_VIEW).toContain('data-testid="team-table-scroll-hint"');
    // pb-32 가드(홈)와 무관하게 TeamView 변경 아님을 확인하는 대신, 기존 고정 힌트 클래스 유지
    expect(TEAM_VIEW).toContain('pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-card');
  });

  it('비교표 정렬·리그 버튼 1줄 세그먼트 — 짧은 라벨(Elo/OPS/ERA/S+·S) + aria-label 전체 설명 + 북원·영서 이중 괄호 제거', () => {
    for (const [key, label, ariaLabel] of [
      ['elo', 'Elo', 'Elo 파워 순 정렬'],
      ['ops', 'OPS', '팀 OPS 순 정렬'],
      ['era', 'ERA', '팀 ERA 순 정렬'],
      ['highTier', 'S+·S', 'S+·S 보유 순 정렬']
    ]) {
      expect(TEAM_VIEW).toContain(`['${key}', '${label}', '${ariaLabel}']`);
    }
    expect(TEAM_VIEW).toContain('aria-label={ariaLabel}');
    expect(TEAM_VIEW).toContain('min-h-[38px] h-10 px-1 sm:px-3 inline-flex items-center justify-center rounded-lg text-xs font-extrabold whitespace-nowrap');
    // 리그 탭: 2열 grid 1줄 · 북원 (2부) (N) 이중 괄호 제거 · 전체 이름은 aria-label 로 유지
    expect(TEAM_VIEW).toContain('grid grid-cols-2 gap-0.5 w-full sm:inline-flex sm:w-auto');
    expect(TEAM_VIEW).toContain("['북원리그', '북원', '북원리그 2부', divisionBoards['북원리그'].length]");
    expect(TEAM_VIEW).toContain("['영서리그', '영서', '영서리그 3부', divisionBoards['영서리그'].length]");
    expect(TEAM_VIEW).toContain('aria-label={`${fullName} ${count}팀`}');
    expect(TEAM_VIEW).toContain('{label} <span className="font-mono opacity-80">({count})</span>');
    // 예전 라벨·2×2 그리드 제거 확인
    expect(TEAM_VIEW).not.toContain('Elo 파워 순\'');
    expect(TEAM_VIEW).not.toContain('S+·S 보유 순\'');
    expect(TEAM_VIEW).not.toContain('grid-cols-2 sm:flex sm:flex-wrap');
  });

  it('풀 리포트 — 진단 섹션 제목이 팀 진단 리포트다', () => {
    expect(TEAM_VIEW).toContain('<span className="text-sm font-extrabold text-white whitespace-nowrap">팀 진단 리포트</span>');
    const check = readFileSync('scripts/quick_ui_check.mjs', 'utf8');
    expect(check).toContain("document.body.innerText.includes('팀 진단 리포트')");
  });
});

describe('teamAnalysis — 팀 전력 v2 (다이어트·2열 대칭·진단 접기·모바일 로스터 탭)', () => {
  it('팀 티어 분포 섹션과 전용 dead code(rosterMeta)가 완전히 삭제됐다', () => {
    expect(TEAM_VIEW).not.toContain('팀 티어 분포');
    expect(TEAM_VIEW).not.toContain('data-testid="team-tier-meta"');
    expect(TEAM_VIEW).not.toContain('rosterMeta');
    expect(TEAM_VIEW).not.toContain('tierDistribution');
    // TIER_LIST 는 이 섹션 전용이었다 — import 와 사용처 모두 제거
    expect(TEAM_VIEW).not.toContain('TIER_LIST');
  });

  it('공격력 | 팀 마운드 2열 대칭 — lg:grid-cols-3 → lg:grid-cols-2, 모바일 패딩 슬림화', () => {
    expect(TEAM_VIEW).toContain('data-testid="team-power-duo"');
    expect(TEAM_VIEW).toContain('grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch');
    expect(TEAM_VIEW).not.toContain('grid grid-cols-1 lg:grid-cols-3 gap-4');
    // 두 카드 모두 모바일 p-3 · 통계 박스 p-2 sm:p-2.5
    expect(TEAM_VIEW.match(/bg-card rounded-2xl p-3 sm:p-5 space-y-2\.5 sm:space-y-3 min-w-0/g)?.length).toBe(2);
    expect(TEAM_VIEW.match(/bg-card-2 rounded-lg p-2 sm:p-2\.5/g)?.length).toBe(6);
  });

  it('팀 진단 리포트 — 기본 접힘 상태 · 헤더 1줄 요약(공식 공격 N위 · 수비 N위 / 상세 지표 보기) · 탭 시 펼침', () => {
    expect(TEAM_VIEW).toContain("const [diagnosisOpen, setDiagnosisOpen] = useState(false);");
    expect(TEAM_VIEW).toContain('data-testid="team-diagnosis-toggle"');
    expect(TEAM_VIEW).toContain('aria-expanded={diagnosisOpen}');
    expect(TEAM_VIEW).toContain('aria-controls="team-diagnosis-body"');
    expect(TEAM_VIEW).toContain('onClick={() => setDiagnosisOpen((v) => !v)}');
    expect(TEAM_VIEW).toContain('import { ChevronDown,');
    expect(TEAM_VIEW).toContain("diagnosisOpen ? 'rotate-180' : ''");
    expect(TEAM_VIEW).toContain('`공식 공격 ${officialOff.rank}위`');
    expect(TEAM_VIEW).toContain('`수비 ${officialDef.rank}위`');
    expect(TEAM_VIEW).toContain("'상세 지표 보기'");
    expect(TEAM_VIEW).toContain('data-testid="team-diagnosis-summary"');
    expect(TEAM_VIEW).toContain('{diagnosisOpen && (');
    expect(TEAM_VIEW).toContain('data-testid="team-diagnosis-body"');
    // 상세 리포트(강점·보완 · 공식 순위 · 수비 안정도 · 타선 분산도 · 스페셜리스트)는 펼침 안에 그대로 유지
    expect(TEAM_VIEW).toContain('data-testid="team-diagnosis-report"');
    expect(TEAM_VIEW).toContain('testId="team-defense-accordion"');
    expect(TEAM_VIEW).toContain('testId="team-reliance-accordion"');
    expect(TEAM_VIEW).toContain('testId="team-specialists-accordion"');
    // 진단 토글 버튼 뒤에 본문 조건부 렌더, 본문 안에 리포트가 있어야 한다
    const toggle = TEAM_VIEW.indexOf('data-testid="team-diagnosis-toggle"');
    const open = TEAM_VIEW.indexOf('{diagnosisOpen && (', toggle);
    const body = TEAM_VIEW.indexOf('data-testid="team-diagnosis-body"', open);
    const report = TEAM_VIEW.indexOf('data-testid="team-diagnosis-report"', body);
    expect(toggle).toBeGreaterThan(0);
    expect(open).toBeGreaterThan(toggle);
    expect(body).toBeGreaterThan(open);
    expect(report).toBeGreaterThan(body);
  });

  it('모바일 로스터 [타자 N명 | 투수 M명] 1카드 탭 전환 · 데스크톱 lg 이상은 좌우 2열 유지', () => {
    expect(TEAM_VIEW).toContain("const [rosterTab, setRosterTab] = useState<'batter' | 'pitcher'>('batter');");
    expect(TEAM_VIEW).toContain('data-testid="team-roster-section"');
    expect(TEAM_VIEW).toContain('data-testid="roster-tab-batter"');
    expect(TEAM_VIEW).toContain('data-testid="roster-tab-pitcher"');
    expect(TEAM_VIEW).toContain('role="tablist"');
    expect(TEAM_VIEW).toContain('aria-selected={rosterTab === \'batter\'}');
    expect(TEAM_VIEW).toContain('aria-selected={rosterTab === \'pitcher\'}');
    expect(TEAM_VIEW).toContain('lg:hidden grid grid-cols-2 gap-1');
    // 모바일: 선택한 탭만 표시 / 데스크톱: hidden lg:block 으로 둘 다 좌우 2열
    expect(TEAM_VIEW).toContain("rosterTab === 'batter' ? '' : 'hidden lg:block'");
    expect(TEAM_VIEW).toContain("rosterTab === 'pitcher' ? '' : 'hidden lg:block'");
    expect(TEAM_VIEW).toContain('grid grid-cols-1 lg:grid-cols-2 gap-4 items-start');
    expect(TEAM_VIEW).toContain('타자 <strong className="font-mono tabular-nums">{summary.batterRoster.length}명</strong>');
    expect(TEAM_VIEW).toContain('투수 <strong className="font-mono tabular-nums">{summary.pitcherRoster.length}명</strong>');
    // 기존 정렬 토글·더보기·표본 부족 가드 유지
    expect(TEAM_VIEW).toContain('data-testid={`batter-sort-${key}`}');
    expect(TEAM_VIEW).toContain('data-testid={`pitcher-sort-${key}`}');
    expect(TEAM_VIEW).toContain('data-testid="team-batter-roster-more"');
    expect(TEAM_VIEW).toContain('data-testid="team-pitcher-roster-more"');
    expect(TEAM_VIEW).toContain('MIN_PITCHER_SAMPLE_OUTS');
    expect(TEAM_VIEW).toContain('isSmallSamplePitcher(r)');
  });

  it('팀·연도 변경 시 진단 접기·로스터 탭을 기본값으로 초기화한다', () => {
    const reset = TEAM_VIEW.indexOf('setShowAllBatters(false);');
    expect(reset).toBeGreaterThan(0);
    const block = TEAM_VIEW.slice(reset, TEAM_VIEW.indexOf('}, [activeTeam, activeYear]);', reset));
    expect(block).toContain('setDiagnosisOpen(false);');
    expect(block).toContain("setRosterTab('batter');");
  });

  it('기존 유지 항목 — 팀 로고 헤더 · 전체 비교 ↓ · 비교표 · ★ 고정 · 권한 신청 · 3줄 스카우팅', () => {
    expect(TEAM_VIEW).toContain('<TeamEmblem name={summary.team} manifest={emblemManifest} size={36} />');
    expect(TEAM_VIEW).toContain('data-testid="team-power-jump-compare"');
    expect(TEAM_VIEW).toContain('전체 비교 ↓');
    expect(TEAM_VIEW).toContain('data-testid="team-power-compare"');
    expect(TEAM_VIEW).toContain('data-testid="team-view-officer-apply"');
    expect(TEAM_VIEW).toContain('data-testid="team-scouting-card"');
    expect(TEAM_VIEW).toContain('pinnedTeam={pinnedTeam}');
  });
});

describe('teamAnalysis — 팀 로고(TeamEmblem) 선택 바·시즌 요약 헤더 직관화', () => {
  it('TeamView — 팀 선택 바에 엠블럼 매니페스트를 내려주고 시즌 요약 헤더에 TeamEmblem 36px + 팀명 + 리그 부제', () => {
    expect(TEAM_VIEW).toContain("import { getEmblemManifest, getTeamH2H, getTeamLineage } from '../dataClient';");
    expect(TEAM_VIEW).toContain("import { TeamEmblem } from './ScheduleGameCard';");
    expect(TEAM_VIEW).toContain('const [emblemManifest, setEmblemManifest] = useState<EmblemManifest | null>(null);');
    expect(TEAM_VIEW).toContain('getEmblemManifest()');
    expect(TEAM_VIEW).toContain('emblemManifest={emblemManifest}');
    expect(TEAM_VIEW).toContain('data-testid="team-summary-header"');
    expect(TEAM_VIEW).toContain('<TeamEmblem name={summary.team} manifest={emblemManifest} size={36} />');
    expect(TEAM_VIEW).toContain('data-testid="team-summary-name"');
    expect(TEAM_VIEW).toContain('font-black text-white leading-tight truncate');
    expect(TEAM_VIEW).toContain('{summary.team}');
    expect(TEAM_VIEW).toContain('{divisionKey} · 시즌 요약');
    // 헤더 안에서 TeamEmblem → 팀명 → 부제 → 전체 비교 버튼 순서
    const header = TEAM_VIEW.indexOf('data-testid="team-summary-header"');
    const emblem = TEAM_VIEW.indexOf('<TeamEmblem name={summary.team} manifest={emblemManifest} size={36} />');
    const sub = TEAM_VIEW.indexOf('{divisionKey} · 시즌 요약');
    const jump = TEAM_VIEW.indexOf('data-testid="team-power-jump-compare"');
    expect(header).toBeGreaterThan(0);
    expect(emblem).toBeGreaterThan(header);
    expect(sub).toBeGreaterThan(emblem);
    expect(jump).toBeGreaterThan(sub);
    // 기존 전체 비교 버튼·1탭 점프 유지
    expect(TEAM_VIEW).toContain('전체 비교 ↓');
    expect(TEAM_VIEW).toContain("compareRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })");
  });

  it('TeamFilterBar — 드롭다운 트리거(24px)·옵션 줄(22px)에 해당 팀 TeamEmblem 표시, 매니페스트 없으면 이니셜 폴백', () => {
    expect(TEAM_FILTER_BAR).toContain("import { TeamEmblem } from './ScheduleGameCard';");
    expect(TEAM_FILTER_BAR).toContain('emblemManifest?: EmblemManifest | null;');
    expect(TEAM_FILTER_BAR).toContain('data-testid="team-select-trigger"');
    expect(TEAM_FILTER_BAR).toContain('<TeamEmblem name={activeName} manifest={emblemManifest ?? null} size={24} />');
    expect(TEAM_FILTER_BAR).toContain('data-testid="team-select-option"');
    expect(TEAM_FILTER_BAR).toContain('<TeamEmblem name={d.team} manifest={emblemManifest ?? null} size={22} />');
    expect(TEAM_FILTER_BAR).toContain('emblemManifest={emblemManifest} />');
    // 옵션 줄: 로고 → 팀명 → 체크 → 리그 배지 → 인원
    const opt = TEAM_FILTER_BAR.indexOf('data-testid="team-select-option"');
    const em = TEAM_FILTER_BAR.indexOf('<TeamEmblem name={d.team}');
    const name = TEAM_FILTER_BAR.indexOf('{d.team}</span>', opt);
    const check = TEAM_FILTER_BAR.indexOf('{selected && <Check', opt);
    expect(em).toBeGreaterThan(opt);
    expect(name).toBeGreaterThan(em);
    expect(check).toBeGreaterThan(name);
  });

  it('실제 엠블럼 매니페스트(public/emblems/manifest.json)로 원주크레인스·레드베릴(RedBeryl) 로고를 찾는다', () => {
    const raw = JSON.parse(readFileSync('public/emblems/manifest.json', 'utf8'));
    const manifest = normalizeEmblemManifest(raw);
    expect(manifest).not.toBeNull();
    expect(resolveEmblemSrc(manifest, '원주크레인스')).toMatch(/^\/emblems\/\d+\.webp$/);
    expect(resolveEmblemSrc(manifest, '레드베릴(RedBeryl)')).toMatch(/^\/emblems\/\d+\.webp$/);
    expect(resolveEmblemSrc(manifest, '평창쉬리야구단')).toMatch(/^\/emblems\/\d+\.webp$/);
    expect(resolveEmblemSrc(null, '원주크레인스')).toBeNull();
  });
});

describe('teamAnalysis — 매치업 프리뷰 상대 팀 분석(buildOpponentScouting)', () => {
  it('상대 강점은 z ≥ 0.35 지표 + 조심할 점 팁, 약점은 z ≤ −0.35 지표 + 공략 팁으로 묶는다', () => {
    const edge = buildTeamEdgeReport(
      { era: 5.87, ops: 0.824, kRate: 0.162 },
      { era: { mean: 8.1, sd: 1.0 }, ops: { mean: 0.9, sd: 0.05 }, kRate: { mean: 0.124, sd: 0.02 } }
    );
    const s = buildOpponentScouting({ edge });
    expect(s.metricCount).toBe(3);
    expect(s.strengths.map((p) => p.key)).toEqual(['era']);
    expect(s.strengths[0]).toMatchObject({
      title: '마운드 ERA 우위',
      detail: '팀 ERA 5.87 · 리그 평균 8.10 대비 −2.23',
      note: '마운드 ERA가 좋은 팀 — 초구 공략과 적극적인 주루로 투수 교체를 앞당기기'
    });
    expect(s.weaknesses.map((p) => p.key)).toEqual(['kRate', 'ops']);
    expect(s.weaknesses[0]).toMatchObject({
      title: '삼진 과다',
      detail: '팀 삼진율 16.2% · 리그 평균 12.4% 대비 +3.8%p',
      note: '삼진이 많은 타선 — 2스트라이크에서 떨어지는 유인구로 승부'
    });
    expect(s.weaknesses[1].title).toBe('팀 OPS 열세');
  });

  it('수비 누수(high)·타선 상위 3인 의존형은 약점 자리가 남을 때만 실데이터 근거로 덧붙인다', () => {
    const edge = buildTeamEdgeReport(
      { ops: 0.824 },
      { ops: { mean: 0.9, sd: 0.05 } }
    );
    const leak = { ra7: 7.5, era: 6.2, leak: 1.3, unearned: 9, level: 'high' as const };
    const top3 = {
      top: [
        { id: 'b1', name: '강타자', h: 30, rbi: 25 },
        { id: 'b2', name: '둘째', h: 25, rbi: 20 },
        { id: 'b3', name: '셋째', h: 20, rbi: 18 }
      ],
      teamHits: 180,
      teamRbi: 120,
      hitsShare: 0.42,
      rbiShare: 0.5,
      tag: '상위 3인 의존형' as const
    };
    const both = buildOpponentScouting({ edge, defenseLeak: leak, top3 });
    expect(both.weaknesses.map((p) => p.key)).toEqual(['ops', 'defenseLeak', 'top3Dependency']);
    expect(both.weaknesses[1]).toMatchObject({
      title: '수비 누수 큼',
      detail: '7이닝 환산 실점 7.50 vs 팀 ERA 6.20 · 비자책 실점 9점'
    });
    expect(both.weaknesses[2]).toMatchObject({
      title: '상위 3인 의존형',
      detail: '상위 3인(강타자·둘째·셋째)이 팀 안타 180개 중 42% 차지'
    });
    // limit(기본 3)을 넘는 항목은 붙이지 않는다
    const full = buildOpponentScouting({
      edge: buildTeamEdgeReport(
        { ops: 0.8, slg: 0.4, obp: 0.3, kRate: 0.2, bbRate: 0.05 },
        { ops: { mean: 0.9, sd: 0.05 }, slg: { mean: 0.55, sd: 0.05 }, obp: { mean: 0.4, sd: 0.03 }, kRate: { mean: 0.12, sd: 0.02 }, bbRate: { mean: 0.12, sd: 0.02 } }
      ),
      defenseLeak: leak,
      top3
    });
    expect(full.weaknesses.length).toBe(3);
    expect(full.weaknesses.every((p) => p.key !== 'defenseLeak' && p.key !== 'top3Dependency')).toBe(true);
  });

  it('수비 누수가 mid/low 이거나 의존형이 아니면 덧붙이지 않는다 · 지표 없으면 빈 목록', () => {
    const s = buildOpponentScouting({
      edge: buildTeamEdgeReport({}, {}),
      defenseLeak: { ra7: 6.5, era: 6.2, leak: 0.3, unearned: 2, level: 'low' },
      top3: { top: [], teamHits: 100, teamRbi: 60, hitsShare: 0.3, rbiShare: 0.3, tag: '분산형' }
    });
    expect(s).toEqual({ strengths: [], weaknesses: [], metricCount: 0 });
    expect(buildOpponentScouting({ edge: null })).toEqual({ strengths: [], weaknesses: [], metricCount: 0 });
  });
});
