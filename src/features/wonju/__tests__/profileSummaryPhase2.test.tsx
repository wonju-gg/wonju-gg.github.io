import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SavantPercentileCard } from '../components/SavantPercentileCard';
import { ProfileCareerSummary, ProfileCareerTrend, buildTrendSlots, trendAxis } from '../components/profile/ProfileCareerTrend';
import { ProfileStatBars } from '../components/profile/ProfileStatBars';
import { DivergingRow } from '../components/PlayerSplitsCards';
import { filterGymStatusByRole } from '../gymLeaders';
import { batterLeagueAvgOps, buildBatterBaselines, pitcherLeagueAvgEra, buildPitcherBaselines } from '../domain';
import type { WrappedPlayerEntry } from '../wrapped2026';

// ── 2026-12-31 프로필 고도화 2차(요약 탭 재배치) 회귀 가드 ────────────────────
//   ① 요약 탭 순서: 백분위 → 시즌별 추이 → 최근 5경기 → 스플릿 → 칭호·통산(접힘)
//   ② 백분위 통합: 0~100 고정 · 50 중앙선 · 백분위 + 실제값 병기 · 공식 지표/능력치 종합은 펼침
//   ③ 시즌 추이: 막대 0부터 · y축 눈금 · 달력 연도 연속(미출전) · 리그 평균 점선 · 미출전 라벨 비겹침
//   ④ 스플릿: 전체 기록 기준선 발산형(양수 틸/에메랄드 우측 · 음수 로즈 좌측) · 표본 적으면 흐리게
//   ⑤ 칭호 배지 바 · 통산 요약: 요약 탭 맨 아래 접힌 한 줄
//   ⑥ 투수 프로필 순위 배너: 투수 부문 타이틀만 노출 (타격 타이틀 제외)

const read = (rel: string) => readFileSync(rel, 'utf8');

function wrappedEntry(over: Partial<WrappedPlayerEntry> = {}): WrappedPlayerEntry {
  const base = {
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
    stats: { g: 8, pa: 30, ab: 23, h: 14, d2: 3, d3: 0, hr: 3, rbi: 13, r: 9, bb: 5, hbp: 0, so: 2, sb: 1, avg: 0.609, obp: 0.679, slg: 1.13, ops: 1.809, iso: 0.52, eye: 0.8, speed: 0.5, ifh: 0 },
    official: [
      { key: 'ops', label: 'OPS', higherIsBetter: true, valueText: '1.600', pct: 96 },
      { key: 'avg', label: '타율', higherIsBetter: true, valueText: '.609', pct: 97 }
    ],
    officialPct: [96, 97],
    tools: [
      { key: 'contact', label: '컨택', metric: '타율', desc: '설명', pct: 97, raw: '타율 .609', rawShort: '타율 .609' },
      { key: 'power', label: '파워', metric: 'ISO', desc: '설명', pct: 99, raw: 'ISO .376', rawShort: 'ISO .376' },
      { key: 'speed', label: '주루', metric: '도루', desc: '설명', pct: 29, raw: '도루 1', rawShort: '도루 1 · 내야안타 0' }
    ],
    defense: { g: 8, e: 1, rate: 0.95 },
    wrapped: {}
  };
  return { ...base, ...over } as unknown as WrappedPlayerEntry;
}

const trendRows = [
  { year: '2026', computed: { ops: 1.917, pa: 30, era: 7.19, outs: 76, ipDisplay: '25.1' }, leagueAvg: 0.81 },
  { year: '2025', computed: { ops: 1.399, pa: 28, era: 3.5, outs: 60, ipDisplay: '20.0' }, leagueAvg: 0.78 },
  { year: '2021', computed: { ops: 2.125, pa: 16, era: 10.51, outs: 16, ipDisplay: '5.1' }, leagueAvg: 0.75 },
  { year: '2020', computed: { ops: 1.685, pa: 19, era: 8.0, outs: 30, ipDisplay: '10.0' }, leagueAvg: 0.74 }
];

const profileData = {
  uniqueYears: ['2026', '2025', '2021', '2020'],
  trendRows,
  careerStats: {
    g: 12, pa: 93, avg: 0.609, ops: 1.6, hr: 3, rbi: 13, sb: 1, bbk: 2.5, h: 14, d2: 3, d3: 0, bb: 5, hbp: 0, so: 2,
    ipDisplay: '25.1', eraSafe: 4.5, whipSafe: 1.5, w: 2, l: 1, sv: 0, fip: 4.2, hld: 0, k7: 6.5
  }
};

describe('① 요약 탭 순서 재배치 (ProfileView)', () => {
  const src = read('src/features/wonju/components/ProfileView.tsx');
  const summaryStart = src.indexOf("{profileTab === 'summary' && (");
  const summaryBlock = src.slice(summaryStart, src.indexOf("{profileTab === 'scout' && (", summaryStart));

  it('요약 탭 순서: 백분위 → 시즌별 추이 → 최근 5경기 → 스플릿 → 통산 요약(접힘) — 옛 배지 바는 요약 탭에서 제거', () => {
    const order = [
      '<SavantPercentileCard',
      '<ProfileCareerTrend',
      '<ProfileRecentFormCard',
      '<ProfileSplitsBlock',
      '<ProfileCareerSummary'
    ].map((tag) => summaryBlock.indexOf(tag));
    order.forEach((idx) => expect(idx).toBeGreaterThan(-1));
    const sorted = [...order].sort((a, b) => a - b);
    expect(order).toEqual(sorted);
  });

  it('능력치 종합(ProfileStatBars)은 백분위 카드가 없을 때만 폴백으로 선다', () => {
    expect(summaryBlock).toContain("{!(wrappedEntry && shouldShowSavantCard(profilePeriod, wrappedEntry.season)) && (");
    expect(summaryBlock).toContain('<ProfileStatBars');
  });

  it('배지 V2.1 Phase 2 — 요약 탭 옛 배지 바 제거 · 히어로 슬롯(ProfileAchievements)으로 일원화 · 통산 요약은 접힌 한 줄', () => {
    expect(summaryBlock).not.toContain('PlayerBadgesBar');
    expect(src).not.toContain('PlayerBadgesBar');
    expect(src).toContain('<ProfileAchievements playerId={selectedPlayer.id} playerName={selectedPlayer.name} />');
    expect(existsSync('src/features/wonju/components/PlayerBadgesBar.tsx')).toBe(false);
    expect(summaryBlock).not.toContain('<ProfileCareerTrend selectedPlayer={selectedPlayer} profileData={profileData} eraBasis={eraBasis} basisDate={basisDate} />\n\n                    <ProfileSplitsBlock');
  });
});

describe('② 백분위 통합 카드 (SavantPercentileCard)', () => {
  it('0~100 고정 스케일 · 50 중앙선 · 백분위 + 실제값 병기', () => {
    const html = renderToStaticMarkup(<SavantPercentileCard entry={wrappedEntry()} />);
    expect(html).toContain('data-testid="savant-tool-rows"');
    expect(html).toContain('data-testid="pct-center-line"');
    expect(html).toContain('left-1/2');
    expect(html).toContain('중앙값 50');
    // `97 · 타율 .609` 형태
    expect(html).toMatch(/97<\/span><span class="[^"]*"> · <\/span><span[^>]*>타율 \.609/);
    expect(html).toContain('모집단: 2026 북원 공식+박스스코어');
  });

  it('공식 지표 백분위·능력치 종합은 같은 카드 안 펼침(기본 닫힘)으로 흡수', () => {
    const html = renderToStaticMarkup(
      <SavantPercentileCard
        entry={wrappedEntry()}
        statBars={{ bars: [{ code: '컨택', label: '컨택 타율', value: 92 }], totalPower: 480, basisLabel: '2026 북원+영서 합산' }}
      />
    );
    const detailsIdx = html.indexOf('data-testid="savant-official-details"');
    expect(detailsIdx).toBeGreaterThan(-1);
    // <details ...> 기본 닫힘(open 속성 없음)
    const detailsTag = html.slice(html.lastIndexOf('<details', detailsIdx), html.indexOf('>', detailsIdx) + 1);
    expect(detailsTag).not.toContain('open');
    expect(html).toContain('2026 북원 공식 시즌 지표');
    expect(html.indexOf('data-testid="savant-stat-bars"')).toBeGreaterThan(detailsIdx);
    expect(html).toContain('능력치 종합 분석');
    expect(html).toContain('종합 스탯');
    // 펼침 안의 능력치 막대도 50 중앙선을 쓴다
    expect(html.slice(detailsIdx).match(/left-1\/2/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
    // 접힘 밖(5툴 본문)에도 툴 줄마다 50 중앙선
    expect(html.slice(0, detailsIdx).match(/data-testid="pct-center-line"/g)?.length ?? 0).toBe(3);
  });

  it('폴백 ProfileStatBars 도 범위 한 줄 + 50 중앙선을 둔다', () => {
    const html = renderToStaticMarkup(
      <ProfileStatBars
        profileData={{ totalPower: 480, statBars: [{ code: '컨택', label: '컨택 타율', value: 92 }] }}
        profileBasisLabel="2025 북원 공식"
        type="BATTER"
      />
    );
    expect(html).toContain('2025 북원 공식 기준 · 리그 기준 0~100점 · 세로선 = 중앙값(50)');
    expect(html).toContain('data-testid="pct-center-line"');
  });
});

describe('③ 시즌별 추이 — 0 기준선 · 달력 연도 연속 축 · 미출전 비겹침', () => {
  it('buildTrendSlots — 출전 없는 해(2022~2024)는 미출전 슬롯 하나로 압축된다', () => {
    const slots = buildTrendSlots(trendRows, true);
    expect(slots.map((s) => (s.kind === 'gap' ? `gap:${s.label}` : s.year))).toEqual([
      '2020',
      '2021',
      'gap:22–24년',
      '2025',
      '2026'
    ]);
  });

  it('trendAxis — 0부터 시작하고 실제 최대값 기준 눈금(0.6 단위)', () => {
    const { yMax, ticks } = trendAxis(2.125, true);
    expect(ticks[0]).toBe(0);
    expect(yMax).toBeCloseTo(2.4, 5);
    expect(ticks).toEqual([0, 0.6, 1.2, 1.8, 2.4]);
    const era = trendAxis(10.51, false);
    expect(era.ticks[0]).toBe(0);
    expect(era.yMax).toBeGreaterThanOrEqual(10.51);
  });

  it('막대 높이는 0 기준 비례 — 값이 다르면 높이도 다르다(예전처럼 최소 12%로 잘리지 않는다)', () => {
    const html = renderToStaticMarkup(
      <ProfileCareerTrend selectedPlayer={{ type: 'BATTER' }} profileData={profileData} eraBasis={7} />
    );
    const heights = [...html.matchAll(/data-testid="trend-bar-fill" class="[^"]*" style="height:([\d.]+)%"/g)].map((m) => Number(m[1]));
    expect(heights.length).toBe(4);
    expect(new Set(heights).size).toBe(4);
    // 가장 큰 값(2.125 / yMax 2.4)이 가장 높은 막대 — 연도 오름차순(2020, 2021, 2025, 2026)
    const maxIdx = heights.indexOf(Math.max(...heights));
    expect(maxIdx).toBe(1);
    const src = read('src/features/wonju/components/profile/ProfileCareerTrend.tsx');
    expect(src).not.toContain('Math.max(12');
    expect(src).toContain('trend-y-tick');
    expect(src).toContain('trend-league-line');
  });

  it('`미출전` 라벨은 차트 아래(연도 라벨 행) pill 로 띄워 리그 평균 점선과 겹치지 않는다', () => {
    const html = renderToStaticMarkup(
      <ProfileCareerTrend selectedPlayer={{ type: 'BATTER' }} profileData={profileData} eraBasis={7} />
    );
    expect(html).toContain('data-testid="trend-gap-label"');
    expect(html).toContain('미출전');
    // 미출전 텍스트는 plot 컨테이너(trend-plot)가 끝난 뒤에만 나온다
    const plotStart = html.indexOf('data-testid="trend-plot"');
    const plotEnd = html.indexOf('data-testid="trend-gap-label"');
    expect(plotStart).toBeGreaterThan(-1);
    expect(plotEnd).toBeGreaterThan(plotStart);
    expect(html.slice(plotStart, plotEnd)).not.toContain('미출전');
    expect(html).toContain('리그 평균 OPS');
    expect(html).toContain('타석');
  });

  it('투수 추이 — 평균자책(ERA)과 소화 이닝 표기', () => {
    const html = renderToStaticMarkup(
      <ProfileCareerTrend selectedPlayer={{ type: 'PITCHER' }} profileData={profileData} eraBasis={7} />
    );
    expect(html).toContain('시즌별 평균자책 (7이닝) 추이');
    expect(html).toContain('25.1이닝');
    expect(html).toContain('낮을수록 우수');
  });

  it('시즌별 리그 평균 점선 기준선 — 타자 OPS / 투수 ERA7 가 타석·아웃 가중 평균으로 계산된다', () => {
    const baselines = buildBatterBaselines([
      { seasons: [{ year: '2026', league: '북원리그', ab: 10, h: 3, d2: 1, hr: 0, bb: 2, hbp: 0, sf: 0, pa: 12, r: 2 }] }
    ]);
    const ops = batterLeagueAvgOps([{ year: '2026', league: '북원리그', pa: 30 }], baselines);
    expect(ops).not.toBeNull();
    expect(ops!).toBeCloseTo((3 + 2) / 12 + 4 / 10, 5); // OBP (3+2)/12 + SLG (2+2)/10
    const pBaselines = buildPitcherBaselines([
      { seasons: [{ year: '2026', league: '북원리그', leagueGroupCode: '37', outs: 21, er: 3, hr: 0, bb: 1, ibb: 0, hbp: 0, so: 5, officialQualified: true }] }
    ]);
    const era = pitcherLeagueAvgEra([{ year: '2026', league: '북원리그', leagueGroupCode: '37', outs: 21 }], pBaselines, 7);
    expect(era).toBeCloseTo(3, 5);
  });
});

describe('④ 스플릿 발산형 막대 (DivergingRow)', () => {
  it('기준보다 높으면(양수) 오른쪽 틸/에메랄드, 낮으면(음수) 왼쪽 로즈', () => {
    const good = renderToStaticMarkup(
      <DivergingRow label="태장1" value={1.0} baseline={0.8} maxDiff={0.3} sample={30} sampleText="30타석" valueText="OPS 1.000" />
    );
    expect(good).toContain('left:50%');
    expect(good).toContain('from-teal-500 to-emerald-400');
    expect(good).toContain('기준 +0.200');
    expect(good).toContain('30타석');
    expect(good).toContain('OPS 1.000');

    const bad = renderToStaticMarkup(
      <DivergingRow label="태장2" value={0.6} baseline={0.8} maxDiff={0.3} sample={30} sampleText="30타석" valueText="OPS .600" />
    );
    expect(bad).toContain('right:50%');
    expect(bad).toContain('from-rose-600 to-rose-400');
    expect(bad).toContain('기준 −0.200');
  });

  it('투수 ERA(낮을수록 우수)는 기준보다 낮으면 오른쪽(좋음)으로 간다', () => {
    const html = renderToStaticMarkup(
      <DivergingRow label="태장1" value={2.0} baseline={4.0} maxDiff={2} lowerBetter diffDigits={2} sample={21} sampleText="7.0이닝" valueText="ERA 2.00" />
    );
    expect(html).toContain('left:50%');
    expect(html).toContain('from-teal-500 to-emerald-400');
    expect(html).toContain('7.0이닝');
  });

  it('표본 적은 구간은 투명도를 낮춘다', () => {
    const small = renderToStaticMarkup(
      <DivergingRow label="태장3" value={1.0} baseline={0.8} maxDiff={0.3} sample={5} sampleText="5타석" valueText="OPS 1.000" />
    );
    const enough = renderToStaticMarkup(
      <DivergingRow label="태장3" value={1.0} baseline={0.8} maxDiff={0.3} sample={40} sampleText="40타석" valueText="OPS 1.000" />
    );
    expect(small).toContain('opacity:0.55');
    expect(enough).not.toContain('opacity:0.55');
  });

  it('카드 제목 아래 범위 한 줄(기준선·표본)을 고정하고, 스카우팅 탭 중복(구장·시간대 타일)은 제거', () => {
    const splits = read('src/features/wonju/components/PlayerSplitsCards.tsx');
    expect(splits).toContain('scope={`${baselineNote(\'OPS\', baseline)} · 구장별 출전 표본`}');
    expect(splits).toContain('기준선 = 전체');
    const math = read('src/features/wonju/components/ProfileMathLabCard.tsx');
    expect(math).not.toContain('잘 맞는 구장 · 시간대');
  });
});

describe('⑤ 칭호·통산 접힘 한 줄', () => {
  it('옛 PlayerBadgesBar(요약 탭 배지 바) 파일은 제거됐다 — 배지 V2.1 히어로 + 시트로 대체', () => {
    expect(existsSync('src/features/wonju/components/PlayerBadgesBar.tsx')).toBe(false);
    expect(existsSync('src/features/wonju/components/ProfileAchievements.tsx')).toBe(true);
    expect(existsSync('src/features/wonju/components/profile/ProfileAchievementsSheet.tsx')).toBe(true);
  });

  it('ProfileCareerSummary — 접힌 한 줄(기본 닫힘)이고, 펼치면 기존 통산 타일이 그대로 있다', () => {
    const html = renderToStaticMarkup(
      <ProfileCareerSummary selectedPlayer={{ type: 'BATTER' }} profileData={profileData} eraBasis={7} basisDate="2026-12-30" />
    );
    const detailsIdx = html.indexOf('data-testid="profile-career-summary"');
    const tag = html.slice(html.lastIndexOf('<details', detailsIdx), html.indexOf('>', detailsIdx) + 1);
    expect(tag).not.toContain('open');
    expect(html).toContain('원주 리그 통산');
    expect(html).toContain('타율 .609 · OPS 1.600 · 홈런 3');
    // 정보 삭제 금지 — 펼침 안에 기존 통산 타일 8개
    expect(html).toContain('경기');
    expect(html).toContain('볼삼비');
    expect(html).toContain('안타 14');
  });
});

describe('⑥ 투수 프로필 순위 배너 — 투수 부문 타이틀만', () => {
  const status = {
    crowns: [
      { gymId: 'yeongseo-sb', leagueName: '영서', title: '도루왕', statKey: 'sb', icon: '', isTie: true, historyLine: '', defended: false, streak: 1, displayValue: '5' },
      { gymId: 'yeongseo-era7', leagueName: '영서', title: '방어율왕', statKey: 'era7', icon: '', isTie: false, historyLine: '', defended: false, streak: 1, displayValue: '3.21' }
    ],
    challenges: [
      { gymId: 'yeongseo-avg', leagueName: '영서', title: '타율왕', statKey: 'avg', gapDisplay: '.007차', dangerLevel: 'tight' as const, displayValue: '.400' },
      { gymId: 'bukwon-so', leagueName: '북원', title: '탈삼진왕', statKey: 'so', gapDisplay: '2개차', dangerLevel: 'close' as const, displayValue: '24' },
      { gymId: 'bukwon-w', leagueName: '북원', title: '다승왕', statKey: 'w', gapDisplay: '1승차', dangerLevel: 'close' as const, displayValue: '3' }
    ]
  };

  it('투수 — 타격 타이틀(도루왕·타율왕)은 빠지고 투수 부문(방어율왕·탈삼진왕·다승왕)만 남는다', () => {
    const p = filterGymStatusByRole(status, 'PITCHER');
    expect(p.crowns.map((c) => c.title)).toEqual(['방어율왕']);
    expect(p.challenges.map((c) => c.title)).toEqual(['탈삼진왕', '다승왕']);
  });

  it('타자 — 투수 부문 타이틀은 빠지고 타격 부문만 남는다 (hrOtf 별칭도 허용)', () => {
    const b = filterGymStatusByRole(
      {
        crowns: status.crowns,
        challenges: [
          ...status.challenges,
          { gymId: 'x', leagueName: '북원', title: '장외홈런왕', statKey: 'hrOtf', gapDisplay: '1개차', dangerLevel: 'close', displayValue: '3' }
        ]
      },
      'BATTER'
    );
    expect(b.crowns.map((c) => c.title)).toEqual(['도루왕']);
    expect(b.challenges.map((c) => c.title)).toEqual(['타율왕', '장외홈런왕']);
  });

  it('ProfileView — gymStatusForPeriod 에서 포지션 부문만 걸러 히어로에 넘긴다', () => {
    const src = read('src/features/wonju/components/ProfileView.tsx');
    expect(src).toContain('filterGymStatusByRole(gymStatus, role)');
    expect(src).toContain("const role = selectedPlayer?.type === 'PITCHER' ? 'PITCHER' : 'BATTER';");
  });
});
