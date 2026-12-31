import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { groupBatterSeasons, groupPitcherSeasons, resolvePlayerId } from '../domain';
import {
  buildSeasonPercentilePool,
  computeGrowthReport,
  formatGrowthDelta,
  growthMetricsForRecord,
  percentileRank
} from '../growthReport';
import { decodeWrappedPlayer } from '../wrapped2026';
import { ProfileGrowthCard } from '../components/profile/ProfileGrowthCard';

// ── V3 E-06 시즌 간 성장 리포트(백분위 Δ) 회귀 가드 ──────────────────────────
//   ① 백분위 알고리즘이 wrapped_2026 공식 백분위(percentile_rank)와 같다 — 2026 교차 검증
//   ② 원영식 2025 → 2026 실제 Δ (북원리그 규정 충족자 107명 → 122명)
//   ③ 직전 시즌 없음 → 빈 상태 1줄 · ALL → 숨김 · 규정 미달 → '참고용' 배지
//   ④ 카드 렌더: 지표별 전→후 백분위·Δ(%p ↑/↓)·2겹 막대·중앙선 50·모집단 1줄 · 예측 문구 0 · 새 hex 0
//   ⑤ 요약 탭 순서: 백분위 → 성장 리포트 → 시즌 추이 → 최근 5경기 → 스플릿(접힘) → 칭호·통산

const read = (rel: string) => readFileSync(rel, 'utf8');
const readJson = (rel: string) => JSON.parse(read(rel));

const season2025 = readJson('public/data/web/seasons/2025.json');
const season2026 = readJson('public/data/web/seasons/2026.json');
const wrapped2026 = readJson('public/data/games/wrapped_2026.json');
const realBatters = groupBatterSeasons([...season2025.b, ...season2026.b]);
const realPitchers = groupPitcherSeasons([...season2025.p, ...season2026.p]);

/** 테스트용 합성 시즌 레코드 (타자) — 실제 calculate 함수가 읽는 필드만 채운다 */
function batRecord(over: Record<string, unknown> = {}) {
  return {
    year: '2026',
    league: '북원리그',
    leagueGroupCode: '37',
    team: '테스트팀',
    g: 10,
    pa: 30,
    ab: 25,
    h: 8,
    d2: 2,
    d3: 0,
    hr: 1,
    rbi: 5,
    r: 5,
    bb: 4,
    hbp: 0,
    so: 6,
    sb: 1,
    cs: 0,
    sf: 0,
    ibb: 0,
    requiredPa: 28,
    officialQualified: true,
    ...over
  };
}

function pitRecord(over: Record<string, unknown> = {}) {
  return {
    year: '2026',
    league: '북원리그',
    leagueGroupCode: '37',
    team: '테스트팀',
    g: 6,
    w: 2,
    l: 1,
    sv: 0,
    hld: 0,
    outs: 60,
    h: 18,
    hr: 1,
    r: 10,
    er: 8,
    bb: 6,
    ibb: 0,
    hbp: 1,
    so: 15,
    bf: 90,
    ab: 80,
    np: 300,
    wp: 1,
    sh: 0,
    sf: 1,
    requiredOuts: 45,
    officialQualified: true,
    era_eligible: true,
    ...over
  };
}

describe('① 백분위 알고리즘 — build_wrapped_2026.py percentile_rank 와 동일', () => {
  it('동점 평균 순위 · 0~99 스케일 · 표본 2명 미만은 null', () => {
    expect(percentileRank([1], 1)).toBeNull();
    expect(percentileRank([1, 2], 1)).toBe(0);
    expect(percentileRank([1, 2], 2)).toBe(99);
    expect(percentileRank([1, 2, 3, 4, 5], 3)).toBe(50);
    expect(percentileRank([10, 20, 30], 30)).toBe(99);
    // 동점 2명(값 0.5 가 풀의 최하위) → rank_avg 1.5 → 100 * 0.5 / 3 = 16.67 → 17
    expect(percentileRank([0.5, 0.5, 0.9, 1.2], 0.5)).toBe(17);
  });

  it('짝수 반올림(round half to even) — 파이썬 round() 와 같은 값 (12.5 → 12)', () => {
    // 동점 2명: rank_avg = 1.5 → 100 * 0.5 / 4 = 12.5 → 12 (짝수)
    expect(percentileRank([10, 10, 20, 30, 40], 10)).toBe(12);
    // rank_avg = 4.5 → 100 * 3.5 / 5 = 70
    expect(percentileRank([10, 10, 20, 30, 30, 40], 30)).toBe(70);
  });

  it('Δ 표기: +8%p ↑ / −5%p ↓ / 0 은 –', () => {
    expect(formatGrowthDelta(8)).toBe('+8%p ↑');
    expect(formatGrowthDelta(-5)).toBe('−5%p ↓');
    expect(formatGrowthDelta(0)).toBe('–');
  });
});

describe('② 2026 백분위 = wrapped_2026 공식 백분위 교차 검증', () => {
  it('2026 타자(규정 충족) 4개 지표 백분위가 wrapped_2026.json 공식 백분위와 일치(반올림 ±1 이내)', () => {
    const pools: Record<string, ReturnType<typeof buildSeasonPercentilePool>> = {
      '37': buildSeasonPercentilePool('BATTER', 2026, 'code:37', realBatters),
      '38': buildSeasonPercentilePool('BATTER', 2026, 'code:38', realBatters)
    };
    expect(pools['37'].length).toBe(122);
    expect(pools['38'].length).toBe(100);

    let checked = 0;
    let exact = 0;
    let maxDiff = 0;
    for (const player of realBatters) {
      const rec = player.seasons.find(
        (s: any) => String(s.year) === '2026' && s.officialQualified === true
      );
      if (!rec) continue;
      const entry = decodeWrappedPlayer(wrapped2026, resolvePlayerId(player.id), 'BATTER');
      if (!entry || entry.season !== 2026) continue;
      // wrapped 엔트리는 그 선수의 주 소속 레코드로 만든다 — 다른 리그 레코드는 건너뛴다
      if (String(entry.leagueCode) !== String(rec.leagueGroupCode)) continue;
      const official = entry.official.filter((m) => m.pct != null && ['avg', 'obp', 'slg', 'ops'].includes(m.key));
      if (official.length === 0) continue;
      const pool = pools[String(rec.leagueGroupCode)];
      const my = growthMetricsForRecord('BATTER', rec);
      for (const m of official) {
        const vals = pool
          .map((v) => v[m.key])
          .filter((v): v is number => v != null && Number.isFinite(v));
        const pct = percentileRank(vals, my[m.key] as number);
        if (pct == null) continue;
        checked += 1;
        const diff = Math.abs(pct - (m.pct as number));
        if (diff === 0) exact += 1;
        if (diff > maxDiff) maxDiff = diff;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(180);
    expect(exact / checked).toBeGreaterThanOrEqual(0.95);
    expect(maxDiff).toBeLessThanOrEqual(1);
  });

  it('2026 원영식 4개 지표 백분위는 wrapped 공식 백분위(타율 97 · 출루율 98 · 장타율 99 · OPS 99)와 같다', () => {
    const won = realBatters.find((p: any) => p.name === '원영식');
    expect(won).toBeTruthy();
    const report = computeGrowthReport({
      role: 'BATTER',
      season: '2026',
      playerSeasons: won.seasons,
      allPlayers: realBatters
    });
    expect(report.status).toBe('ready');
    if (report.status !== 'ready') return;
    const byKey = Object.fromEntries(report.metrics.map((m) => [m.key, m]));
    const entry = decodeWrappedPlayer(wrapped2026, resolvePlayerId(won.id), 'BATTER')!;
    const officialPct = (key: string) => entry.official.find((m) => m.key === key)!.pct;
    expect(byKey.avg.afterPct).toBe(officialPct('avg'));
    expect(byKey.obp.afterPct).toBe(officialPct('obp'));
    expect(byKey.slg.afterPct).toBe(officialPct('slg'));
    expect(byKey.ops.afterPct).toBe(officialPct('ops'));
  });
});

describe('③ 원영식 2025 → 2026 성장 리포트 (실데이터)', () => {
  const won = realBatters.find((p: any) => p.name === '원영식');
  const report = computeGrowthReport({
    role: 'BATTER',
    season: '2026',
    playerSeasons: won.seasons,
    allPlayers: realBatters
  });

  it('같은 리그(북원리그) 규정 충족자 풀 107명 → 122명 · 규정 충족', () => {
    expect(report.status).toBe('ready');
    if (report.status !== 'ready') return;
    expect(report.previous.year).toBe(2025);
    expect(report.current.year).toBe(2026);
    expect(report.previous.league).toBe('북원리그');
    expect(report.current.league).toBe('북원리그');
    expect(report.previous.poolSize).toBe(107);
    expect(report.current.poolSize).toBe(122);
    expect(report.previous.qualified).toBe(true);
    expect(report.current.qualified).toBe(true);
    expect(report.smallSample).toBe(false);
    expect(report.previous.sampleText).toBe('9경기 28타석');
    expect(report.current.sampleText).toBe('8경기 30타석');
  });

  it('타자 6지표 전→후 백분위와 Δ(%p) — OPS 91→99(+8) · 장타율 88→99(+11) · 볼넷율 48→68(+20)', () => {
    expect(report.status).toBe('ready');
    if (report.status !== 'ready') return;
    expect(report.metrics.map((m) => m.key)).toEqual(['ops', 'avg', 'obp', 'slg', 'kpct', 'bbpct']);
    const byKey = Object.fromEntries(report.metrics.map((m) => [m.key, m]));
    expect([byKey.ops.beforePct, byKey.ops.afterPct, byKey.ops.delta]).toEqual([91, 99, 8]);
    expect([byKey.avg.beforePct, byKey.avg.afterPct, byKey.avg.delta]).toEqual([96, 97, 1]);
    expect([byKey.obp.beforePct, byKey.obp.afterPct, byKey.obp.delta]).toEqual([92, 98, 6]);
    expect([byKey.slg.beforePct, byKey.slg.afterPct, byKey.slg.delta]).toEqual([88, 99, 11]);
    expect([byKey.kpct.beforePct, byKey.kpct.afterPct, byKey.kpct.delta]).toEqual([80, 81, 1]);
    expect([byKey.bbpct.beforePct, byKey.bbpct.afterPct, byKey.bbpct.delta]).toEqual([48, 68, 20]);
    // 실제 기록 값 표기 (2025 OPS 1.399 → 2026 OPS 1.917)
    expect(byKey.ops.beforeValueText).toBe('1.399');
    expect(byKey.ops.afterValueText).toBe('1.917');
    expect(byKey.kpct.beforeValueText).toMatch(/%$/);
  });

  it('해당 연도의 직전 시즌(2025) 기록이 없는 신입은 no-prev — 빈 상태 1줄 문구', () => {
    const rookie = realBatters.find(
      (p: any) => p.seasons.some((s: any) => String(s.year) === '2026' && s.pa >= 15) && !p.seasons.some((s: any) => String(s.year) === '2025')
    );
    expect(rookie).toBeTruthy();
    const r = computeGrowthReport({
      role: 'BATTER',
      season: '2026',
      playerSeasons: rookie.seasons,
      allPlayers: realBatters
    });
    expect(r.status).toBe('no-prev');
    const html = renderToStaticMarkup(
      <ProfileGrowthCard role="BATTER" season="2026" playerSeasons={rookie.seasons} allPlayers={realBatters} />
    );
    expect(html).toContain('data-state="empty"');
    expect(html).toContain('직전 시즌 기록이 없어 성장 비교는 다음 시즌부터 보여요');
  });

  it('시즌 합산(ALL)은 카드를 숨긴다', () => {
    expect(
      computeGrowthReport({ role: 'BATTER', season: 'ALL', playerSeasons: won.seasons, allPlayers: realBatters }).status
    ).toBe('hidden');
    const html = renderToStaticMarkup(
      <ProfileGrowthCard role="BATTER" season="ALL" playerSeasons={won.seasons} allPlayers={realBatters} />
    );
    expect(html).toBe('');
  });
});

describe('④ 투수 · 소표본 · 같은 리그 우선 규칙 (합성 데이터)', () => {
  // 풀: 2025·2026 각 3명 규정 충족자 (투수) — 두 시즌 풀을 같게 둔다
  //   ERA 4.20 / 5.25 / 7.35 · WHIP 1.20 / 1.50 / 1.65 · K% 20.0 / 13.3 / 10.0% · BB% 6.7 / 10.0 / 13.3%
  const poolers = [
    { id: 'p1', seasons: [
      pitRecord({ year: '2025', er: 12, outs: 60, h: 18, bb: 6, so: 18, bf: 90 }),
      pitRecord({ year: '2026', er: 12, outs: 60, h: 18, bb: 6, so: 18, bf: 90 })
    ] },
    { id: 'p2', seasons: [
      pitRecord({ year: '2025', er: 15, outs: 60, h: 21, bb: 9, so: 12, bf: 90 }),
      pitRecord({ year: '2026', er: 15, outs: 60, h: 21, bb: 9, so: 12, bf: 90 })
    ] },
    { id: 'p3', seasons: [
      pitRecord({ year: '2025', er: 21, outs: 60, h: 21, bb: 12, so: 9, bf: 90 }),
      pitRecord({ year: '2026', er: 21, outs: 60, h: 21, bb: 12, so: 9, bf: 90 })
    ] }
  ];
  // 대상: 2025 에는 4개 지표 모두 풀 최상위(ERA 2.10 · WHIP 1.05 · K% 26.7 · BB% 3.3%)
  //       → 2026 에는 4개 지표 모두 풀 최하위(ERA 12.60 · WHIP 1.80 · K% 6.7 · BB% 16.7%)
  const target = {
    id: 'me',
    seasons: [
      pitRecord({ year: '2026', g: 6, er: 36, outs: 60, h: 24, bb: 15, so: 6, bf: 90 }),
      pitRecord({ year: '2025', g: 6, er: 6, outs: 60, h: 15, bb: 3, so: 24, bf: 90 })
    ]
  };
  const all = [...poolers, target];

  it('투수 4지표(ERA · WHIP · 탈삼진율 · 볼넷율) — 낮을수록 좋은 ERA·WHIP·볼넷율은 부호를 뒤집어 백분위를 매긴다', () => {
    const r = computeGrowthReport({ role: 'PITCHER', season: '2026', playerSeasons: target.seasons, allPlayers: all });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.metrics.map((m) => m.key)).toEqual(['era', 'whip', 'kpct', 'bbpct']);
    expect(r.previous.poolSize).toBe(4);
    expect(r.current.poolSize).toBe(4);
    const byKey = Object.fromEntries(r.metrics.map((m) => [m.key, m]));
    // 최상위(2025) = 99 → 최하위(2026) = 0
    for (const key of ['era', 'whip', 'kpct', 'bbpct']) {
      expect([byKey[key].beforePct, byKey[key].afterPct, byKey[key].delta]).toEqual([99, 0, -99]);
    }
    expect(byKey.era.beforeValueText).toBe('2.10');
    expect(byKey.era.afterValueText).toBe('12.60');
    expect(byKey.kpct.beforeValueText).toBe('26.7%');
    expect(byKey.bbpct.afterValueText).toBe('16.7%');
  });

  it('규정 미달 시즌이 있으면 smallSample — 숫자는 그대로, 카드에 표본 적음 · 참고용 배지', () => {
    const short = {
      id: 'short',
      seasons: [
        pitRecord({ year: '2026', er: 9, outs: 60, bf: 90 }),
        pitRecord({ year: '2025', er: 3, outs: 60, bf: 90, requiredOuts: 90, officialQualified: false })
      ]
    };
    const withShort = [...poolers, short];
    const r = computeGrowthReport({ role: 'PITCHER', season: '2026', playerSeasons: short.seasons, allPlayers: withShort });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.smallSample).toBe(true);
    expect(r.previous.qualified).toBe(false);
    expect(r.previous.qualifiedText).toBe('규정 미달 (60/90아웃)');
    const html = renderToStaticMarkup(
      <ProfileGrowthCard role="PITCHER" season="2026" playerSeasons={short.seasons} allPlayers={withShort} />
    );
    expect(html).toContain('data-testid="growth-small-sample"');
    expect(html).toContain('표본 적음 · 참고용');
    expect(html).toContain('data-testid="growth-sample-note"');
    expect(html).toContain('data-testid="growth-row"');
    // 참고용이면 델타 칩은 회색 톤(방향 색을 쓰지 않는다)
    expect(html).not.toContain('text-emerald-300');
  });

  it('직전 시즌에 같은 리그 기록이 있으면 다른 리그 주 소속보다 같은 리그를 먼저 고른다', () => {
    const twoLeague = {
      id: 'two',
      seasons: [
        // 2026 주 소속 = 북원(37)
        batRecord({ year: '2026', league: '북원리그', leagueGroupCode: '37', g: 12, pa: 40 }),
        // 2025 영서(38) 에 더 많은 경기, 북원(35) 에도 기록
        batRecord({ year: '2025', league: '영서리그', leagueGroupCode: '38', g: 15, pa: 50, team: '영서팀' }),
        batRecord({ year: '2025', league: '북원리그', leagueGroupCode: '35', g: 5, pa: 16, team: '북원팀' })
      ]
    };
    const pool: any[] = [twoLeague];
    // 풀 후보 4명 더 (2025 북원 35 · 2026 북원 37)
    for (let i = 0; i < 4; i += 1) {
      pool.push({
        id: `x${i}`,
        seasons: [
          batRecord({ year: '2025', league: '북원리그', leagueGroupCode: '35', pa: 30 + i * 4, ab: 25, h: 6 + i }),
          batRecord({ year: '2026', league: '북원리그', leagueGroupCode: '37', pa: 30 + i * 4, ab: 25, h: 6 + i })
        ]
      });
    }
    const r = computeGrowthReport({ role: 'BATTER', season: '2026', playerSeasons: twoLeague.seasons, allPlayers: pool });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.previous.league).toBe('북원리그');
    expect(r.previous.team).toBe('북원팀');
    expect(r.previous.sampleText).toBe('5경기 16타석');
    expect(r.previous.qualified).toBe(true);
    expect(r.previous.poolSize).toBe(5);
  });
});

describe('⑤ ProfileGrowthCard 렌더 — 2겹 막대 · 중앙선 · 모집단 1줄 · 금지 문구 0', () => {
  const won = realBatters.find((p: any) => p.name === '원영식');
  const html = renderToStaticMarkup(
    <ProfileGrowthCard role="BATTER" season="2026" playerSeasons={won.seasons} allPlayers={realBatters} />
  );

  it('헤더: 성장 리포트 · 2025 → 2026 · 같은 리그 규정 충족자 107명 → 122명 기준', () => {
    expect(html).toContain('data-testid="profile-growth-card"');
    expect(html).toContain('성장 리포트');
    expect(html).toContain('2025 → 2026');
    expect(html).toContain('2025·2026 북원리그 규정 충족자 107명 → 122명 기준');
    expect(html).toContain('백분위 0~99(높을수록 우수)');
  });

  it('행 6개 — 지표별 전→후 백분위 · Δ(+8%p ↑ 등) · 2겹 막대 · 중앙선(50) · aria-label', () => {
    expect((html.match(/data-testid="growth-row"/g) ?? []).length).toBe(6);
    expect(html).toContain('data-metric="ops"');
    expect((html.match(/data-testid="growth-bar-before"/g) ?? []).length).toBe(6);
    expect((html.match(/data-testid="growth-bar-after"/g) ?? []).length).toBe(6);
    expect((html.match(/data-testid="growth-center-line"/g) ?? []).length).toBe(6);
    expect(html).toContain('+8%p ↑');
    expect(html).toContain('+11%p ↑');
    expect(html).toContain('+20%p ↑');
    expect(html).toContain('aria-label="OPS: 2025년 백분위 91에서 2026년 99로 8 상승"');
    // 막대 폭 = 백분위 (전 91% · 후 99%)
    expect(html).toContain('width:91%');
    expect(html).toContain('width:99%');
    // 실제 기록 병기
    expect(html).toContain('1.399 → 1.917');
    // 범례 1줄
    expect(html).toContain('위 가는 막대 = 2025');
    expect(html).toContain('아래 골드 막대 = 2026');
  });

  it('확률·예측 문구 0건 · 새 컴포넌트에 hex 색 0건 · W-Score/티어 계산 미사용', () => {
    const comp = read('src/features/wonju/components/profile/ProfileGrowthCard.tsx');
    const logic = read('src/features/wonju/growthReport.ts');
    // 주석까지 포함해 금지 문구 0건 (설명 주석에도 "예측·추정 없음" 같은 말을 쓰지 않는다)
    for (const src of [comp, logic]) {
      expect(src).not.toMatch(/확률|예측|예상|전망/);
    }
    expect(comp).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(logic).not.toContain('tierScore');
    expect(logic).not.toContain('W-Score');
  });
});

describe('⑥ 요약 탭 순서 · 스플릿 접힘 1:1 교환 (ProfileView 소스 가드)', () => {
  const src = read('src/features/wonju/components/ProfileView.tsx');
  const summaryStart = src.indexOf("{profileTab === 'summary' && (");
  const summaryBlock = src.slice(summaryStart, src.indexOf("{profileTab === 'scout' && (", summaryStart));

  it('요약 탭: 백분위 → 성장 리포트 → 시즌 추이 → 최근 5경기 → 스플릿(접힘) → 칭호 → 통산', () => {
    const order = [
      '<SavantPercentileCard',
      '<ProfileGrowthCard',
      '<ProfileCareerTrend',
      '<ProfileRecentFormCard',
      '<ProfileSplitsBlock',
      '<PlayerBadgesBar',
      '<ProfileCareerSummary'
    ].map((tag) => summaryBlock.indexOf(tag));
    order.forEach((idx) => expect(idx).toBeGreaterThan(-1));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('성장 리포트는 이미 들고 있는 시즌 레코드만 넘긴다 — 새 fetch/loader 호출 0', () => {
    expect(summaryBlock).toContain('playerSeasons={selectedPlayer.seasons || []}');
    expect(summaryBlock).toContain("allPlayers={selectedPlayer.type === 'PITCHER' ? pitchers : batters}");
    const comp = read('src/features/wonju/components/profile/ProfileGrowthCard.tsx');
    expect(comp).not.toContain('fetch(');
    expect(comp).not.toContain('loadGameBoxscores');
    expect(comp).not.toContain('getWrapped2026');
  });

  it('스플릿(ProfileSplitsBlock)은 AccordionSection(sm) 접힘 기본 — 펼치면 기존 섹션 그대로', () => {
    const block = read('src/features/wonju/components/profile/ProfileSplitsBlock.tsx');
    expect(block).toContain('<AccordionSection');
    expect(block).toContain('size="sm"');
    expect(block).not.toContain('defaultOpen');
    expect(block.indexOf('<BatterSplitsSection')).toBeGreaterThan(block.indexOf('<AccordionSection'));
    expect(block.indexOf('<PitcherSplitsSection')).toBeGreaterThan(block.indexOf('<AccordionSection'));
  });
});
