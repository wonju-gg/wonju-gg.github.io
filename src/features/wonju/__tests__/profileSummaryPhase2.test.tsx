import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SavantPercentileCard } from '../components/SavantPercentileCard';
import { buildTrendSlots, ProfileCareerSummary, ProfileCareerTrend } from '../components/profile/ProfileCareerTrend';
import { BatterSplitsSection } from '../components/PlayerSplitsCards';
import { batterLeagueAvgOps, buildBatterBaselines } from '../domain';
import type { WrappedPlayerEntry } from '../wrapped2026';

// ── 프로필 재배치 2차 (요약 탭) 회귀 가드 ────────────────────────────────
//   백분위 통합(공식·능력치 펼침 흡수) · 추이 0 기준 축/미출전/리그 평균 ·
//   스플릿 발산형 · 요약 순서

const read = (rel: string) => readFileSync(rel, 'utf8');

function wrappedEntry(): WrappedPlayerEntry {
  return {
    kind: 'BATTER',
    playerId: 'p-test',
    name: '원영식',
    backNumber: 17,
    team: 'WOLVES',
    league: '북원리그',
    leagueCode: '37',
    season: 2026,
    qualified: true,
    smallSample: false,
    stats: { g: 13, pa: 49, ab: 32, h: 17, d2: 2, d3: 0, hr: 3, rbi: 17, r: 12, bb: 8, hbp: 1, so: 4, sb: 2, avg: 0.531, obp: 0.615, slg: 1.0, ops: 1.615, iso: 0.469, eye: 0.8, speed: 0.5, ifh: 0 },
    official: [{ key: 'ops', label: 'OPS', higherIsBetter: true, valueText: '1.917', pct: 98 }],
    officialPct: [98],
    tools: [{ key: 'contact', label: '컨택', metric: '타율', desc: '설명', pct: 97, raw: '타율 .609', rawShort: '타율 .609' }],
    defense: { g: 13, e: 1, rate: 0.95 },
    wrapped: {}
  } as unknown as WrappedPlayerEntry;
}

describe('백분위 통합 카드', () => {
  it('50 중앙선·백분위+실제값·공식 지표와 능력치는 펼침(details) 안에 있다', () => {
    const html = renderToStaticMarkup(
      <SavantPercentileCard
        entry={wrappedEntry()}
        statBars={{ bars: [{ code: 'CON', label: '컨택 (타율)', value: 99 }], totalPower: 590, basisLabel: '2026 북원+영서 합산' }}
      />
    );
    expect(html).toContain('세로선 = 리그 중앙값(50)');
    expect(html).toContain('97');
    expect(html).toContain('타율 .609');
    expect(html).toContain('data-testid="savant-official-details"');
    expect(html).toContain('능력치 종합 분석 (2026 북원+영서 합산)');
    expect(html).toContain('종합 스탯');
    // 색 통일: 하늘/민트 계열 없음
    expect(html).not.toMatch(/sky-|emerald|cyan|violet|rose/);
  });
});

describe('시즌별 추이 슬롯', () => {
  it('미출전 해는 빈 구간 슬롯으로 끊고 여러 해는 압축한다', () => {
    const rows = [
      { year: '2026', computed: { ops: 2.125, pa: 49 }, leagueAvg: 0.85 },
      { year: '2025', computed: { ops: 1.684, pa: 58 }, leagueAvg: 0.84 },
      { year: '2021', computed: { ops: 1.512, pa: 55 }, leagueAvg: 0.82 },
      { year: '2020', computed: { ops: 1.4, pa: 47 }, leagueAvg: 0.81 }
    ];
    const slots = buildTrendSlots(rows, true);
    expect(slots.map((s) => s.kind)).toEqual(['season', 'season', 'gap', 'season', 'season']);
    expect(slots[2]).toEqual({ kind: 'gap', label: '22–24년' });
  });

  it('차트에 y축 눈금·미출전·리그 평균 점선 라벨·타석 수가 있다', () => {
    const profileData = {
      uniqueYears: ['2026', '2025', '2021'],
      careerStats: { ops: 1.49, avg: 0.529, hr: 9, g: 78, pa: 300, rbi: 80, sb: 10, bbk: 1.2, h: 120, d2: 20, d3: 2, bb: 40, hbp: 5, so: 33 },
      trendRows: [
        { year: '2026', computed: { ops: 2.125, pa: 49 }, leagueAvg: 0.85 },
        { year: '2025', computed: { ops: 1.684, pa: 58 }, leagueAvg: 0.84 },
        { year: '2021', computed: { ops: 1.512, pa: 55 }, leagueAvg: 0.82 }
      ]
    };
    const html = renderToStaticMarkup(
      <ProfileCareerTrend selectedPlayer={{ type: 'BATTER' }} profileData={profileData} eraBasis={7} />
    );
    expect(html).toContain('시즌별 OPS 추이');
    expect(html).toContain('미출전');
    expect(html).toContain('점선 = 시즌·리그 평균 OPS (최근 2026년 0.850)');
    expect(html).toContain('막대는 0부터 시작');
    expect(html).toContain('>49<');
    const summary = renderToStaticMarkup(
      <ProfileCareerSummary selectedPlayer={{ type: 'BATTER' }} profileData={profileData} eraBasis={7} />
    );
    expect(summary).toContain('data-testid="profile-career-summary"');
    expect(summary).toContain('원주 리그 통산');
  });
});

describe('리그 평균 OPS 기준선', () => {
  it('연도·리그 합산 OBP+SLG로 계산한다', () => {
    const batters = [
      { seasons: [{ year: '2026', league: '북원리그', pa: 100, ab: 90, h: 30, d2: 5, d3: 0, hr: 2, bb: 8, hbp: 2, sf: 0, r: 15, ibb: 0 }] }
    ];
    const baselines = buildBatterBaselines(batters);
    const avg = batterLeagueAvgOps(batters[0].seasons, baselines);
    // OBP (30+8+2)/100=.400, SLG (23+10+8)/90=.456 → .856
    expect(avg).toBeCloseTo(0.4 + 41 / 90, 10);
  });
});

describe('스플릿 발산형 막대', () => {
  it('전체 OPS 기준선과 실제값·타석을 함께 표시하고 표본 적은 구간은 흐리다', () => {
    const splits = {
      stadiums: {
        태장1: { G: 6, PA: 24, AB: 20, H: 12, AVG: 0.6, OBP: 0.65, SLG: 1.1, OPS: 1.75 },
        태장2: { G: 2, PA: 6, AB: 5, H: 1, AVG: 0.2, OBP: 0.33, SLG: 0.2, OPS: 0.53 }
      }
    } as any;
    const html = renderToStaticMarkup(<BatterSplitsSection splits={splits} baselineOps={1.49} />);
    expect(html).toContain('기준선 = 전체 OPS 1.490');
    expect(html).toContain('OPS 1.750');
    expect(html).toContain('24타석');
    expect(html).toContain('opacity:0.45');
    expect(html).not.toMatch(/emerald|sky-|cyan|violet|rose/);
  });
});

describe('요약 탭 순서 (ProfileView 소스)', () => {
  it('백분위 → 추이 → 최근 5경기 → 스플릿 → 칭호·통산 순서다', () => {
    const src = read('src/features/wonju/components/ProfileView.tsx');
    const summary = src.slice(src.indexOf("profileTab === 'summary'"), src.indexOf("profileTab === 'scout'"));
    const order = ['SavantPercentileCard', 'ProfileCareerTrend', 'ProfileRecentFormCard', 'ProfileSplitsBlock', 'PlayerBadgesBar', 'ProfileCareerSummary'];
    const positions = order.map((name) => summary.indexOf(`<${name}`));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });
});
