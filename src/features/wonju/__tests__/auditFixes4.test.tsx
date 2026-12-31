import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ScheduleHomeCard, { buildScheduleHomeSummary } from '../components/ScheduleHomeCard';
import { SavantPercentileCard } from '../components/SavantPercentileCard';
import { SCHEDULE_SEASON, normalizeScheduleData, type ScheduleUpcomingData } from '../schedule';
import { shouldShowSavantCard, type WrappedPlayerEntry } from '../wrapped2026';

// ── 2026-12-30 감사 알짜 4종 中 코드 회귀 가드 ─────────────────────────────
//   1) 경기일정 "2027" 리터럴 동적화 (SCHEDULE_SEASON · 로드된 JSON season)
//   2) SavantPercentileCard "2026" 고정 제거 + ProfileView 실제 시즌 일치 게이트

const read = (rel: string) => readFileSync(rel, 'utf8');

/** 주석 줄을 제거한 소스 — 하드코딩 리터럴 잔존 검사용 (URL 의 // 는 줄 끝 주석만 제거) */
function stripCommentLines(src: string): string {
  return src
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('{/*'));
    })
    .join('\n');
}

function emptySchedule(season: number): ScheduleUpcomingData {
  return {
    season,
    updatedAt: null,
    sourceUrl: 'https://www.gameone.kr/league/?lig_idx=146',
    games: []
  };
}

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
    stats: { g: 8, pa: 28, ab: 23, h: 14, d2: 3, d3: 0, hr: 3, rbi: 13, r: 9, bb: 5, hbp: 0, so: 2, sb: 1, avg: 0.609, obp: 0.679, slg: 1.13, ops: 1.809, iso: 0.52, eye: 0.8, speed: 0.5, ifh: 0 },
    official: [
      { key: 'ops', label: 'OPS', higherIsBetter: true, valueText: '1.600', pct: 96 },
      { key: 'avg', label: '타율', higherIsBetter: true, valueText: '.609', pct: 97 }
    ],
    officialPct: [96, 97],
    tools: [
      { key: 'contact', label: '컨택', metric: '타율', desc: '설명', pct: 97, raw: '타율 .609', rawShort: '.609' }
    ],
    defense: { g: 8, e: 1, rate: 0.95 },
    wrapped: {}
  };
  return { ...base, ...over } as unknown as WrappedPlayerEntry;
}

describe('1) 경기일정 "2027" 리터럴 동적화', () => {
  it('SCHEDULE_SEASON 은 현재 2027 이고, 로드된 JSON season 이 우선한다', () => {
    expect(SCHEDULE_SEASON).toBe(2027);
    expect(normalizeScheduleData({ season: 2028, games: [] })?.season).toBe(2028);
    expect(normalizeScheduleData({ games: [] })?.season).toBe(SCHEDULE_SEASON);
  });

  it('홈 일정 카드 요약 — 데이터 시즌(2027·2028)을 그대로 쓰고, 데이터 없을 때만 SCHEDULE_SEASON 폴백', () => {
    expect(buildScheduleHomeSummary(null, [], '2027-03-01')).toBe('2027 시즌 경기일정 공지 대기 중');
    expect(buildScheduleHomeSummary(emptySchedule(2027), [], '2027-03-01')).toBe('2027 시즌 경기일정 공지 대기 중');
    expect(buildScheduleHomeSummary(emptySchedule(2028), [], '2028-03-01')).toBe('2028 시즌 경기일정 공지 대기 중');
  });

  it('홈 일정 카드 SSR — 2027 시즌 텍스트·aria-label 유지 (오픈 후 2027-03-02 KST 시각 고정)', () => {
    // 2027-03-02 00:00 KST 오픈 게이트: 카드 자체가 오픈 후에만 렌더된다 → 시각을 오픈 직후로 고정
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-02T00:00:00+09:00'));
    try {
      const html = renderToStaticMarkup(<ScheduleHomeCard onOpenSchedule={() => undefined} />);
      expect(html).toContain('aria-label="2027 시즌 경기일정 화면 열기"');
      expect(html).toContain('>2027 시즌 경기일정</span>');
      expect(html).toContain('data-testid="schedule-home-card"');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ScheduleView — 하드코딩 "2027 시즌" 제거, data.season 우선 + SCHEDULE_SEASON 폴백', () => {
    const src = read('src/features/wonju/components/ScheduleView.tsx');
    const code = stripCommentLines(src);
    expect(code).not.toMatch(/2027 시즌/);
    expect(code).toContain('const season = data?.season ?? SCHEDULE_SEASON;');
    expect(code).toContain('{season} 시즌 경기일정');
    expect(code).toContain('<Pill tone="brand">{season} 시즌</Pill>');
    expect(code).toContain('{season} 시즌 경기일정을 불러오는 중...');
    expect(code).toContain('{season} 시즌 경기일정 대기 중');
    expect(code).toContain('SCHEDULE_SEASON,');
  });

  it('Chrome.tsx — 일정 버튼 aria-label 2곳 모두 SCHEDULE_SEASON 템플릿', () => {
    const src = read('src/features/wonju/components/Chrome.tsx');
    expect(src).not.toContain('aria-label="2027 시즌 경기일정 보기"');
    expect(src.match(/aria-label=\{`\$\{SCHEDULE_SEASON\} 시즌 경기일정 보기`\}/g) || []).toHaveLength(2);
    expect(src).toContain("import { SCHEDULE_SEASON } from '../schedule';");
  });

  it('useWonjuPage.ts — 일정 화면 document.title 이 SCHEDULE_SEASON 템플릿', () => {
    const src = read('src/features/wonju/useWonjuPage.ts');
    expect(src).not.toContain("title = '2027 시즌 경기일정 · WONJU.GG';");
    expect(src).toContain('title = `${SCHEDULE_SEASON} 시즌 경기일정 · WONJU.GG`;');
    expect(src).toContain("import { SCHEDULE_SEASON } from './schedule';");
  });

  it('MyTeamsHomeSection.tsx — "개막 대기" 문구가 일정 season(폴백 SCHEDULE_SEASON) 사용', () => {
    const src = read('src/features/wonju/components/MyTeamsHomeSection.tsx');
    expect(src).not.toContain("'2027 개막 대기'");
    expect(src).toContain('`${scheduleSeason} 개막 대기`');
    expect(src).toContain('useState<number>(SCHEDULE_SEASON)');
    expect(src).toContain('if (d?.season) setScheduleSeason(d.season);');
  });
});

describe('2) SavantPercentileCard 시즌 동적화 + ProfileView 게이트', () => {
  it('shouldShowSavantCard — 조회 기간이 실제 wrapped 데이터 시즌과 일치할 때만 true', () => {
    expect(shouldShowSavantCard('2026', 2026)).toBe(true);
    expect(shouldShowSavantCard('2027', 2026)).toBe(false); // 2027 시즌 화면에 2026 Savant 카드 미노출
    expect(shouldShowSavantCard('ALL', 2026)).toBe(false);
    expect(shouldShowSavantCard('', 2026)).toBe(false);
    expect(shouldShowSavantCard('2026', null)).toBe(false);
    expect(shouldShowSavantCard('2026', undefined)).toBe(false);
    expect(shouldShowSavantCard('2028', 2028)).toBe(true);
  });

  it('2026 시즌 카드 — 기존과 동일한 문구(2026 Savant 백분위 · 2026 북원 공식)', () => {
    const html = renderToStaticMarkup(<SavantPercentileCard entry={wrappedEntry({ season: 2026 })} />);
    expect(html).toContain('2026 Savant 백분위');
    expect(html).toContain('2026 북원 공식');
    expect(html).toContain('2026 북원 공식 시즌 지표');
    expect(html).toContain('2026 공식 시즌 + 박스스코어');
    expect(html).toContain('모집단: 2026 북원 공식+박스스코어');
    expect(html).not.toContain('2027');
  });

  it('2027 시즌 데이터가 들어오면 카드 문구도 2027 로 바뀌고 "2026" 이 남지 않는다', () => {
    const html = renderToStaticMarkup(
      <SavantPercentileCard entry={wrappedEntry({ season: 2027, qualified: false } as Partial<WrappedPlayerEntry>)} />
    );
    expect(html).toContain('2027 Savant 백분위');
    expect(html).toContain('2027 북원 공식 시즌 지표');
    expect(html).toContain('2027 공식 시즌 + 박스스코어');
    expect(html).toContain('모집단: 2027 북원 공식+박스스코어');
    expect(html).toContain('※ 2027시즌 북원리그 규정');
    expect(html).not.toContain('2026');
  });

  it('SavantPercentileCard.tsx — "2026" 하드코딩 제거, entry.season 사용', () => {
    const src = read('src/features/wonju/components/SavantPercentileCard.tsx');
    const code = stripCommentLines(src).replace("from '../wrapped2026';", '');
    expect(code).not.toContain('2026');
    expect(code).toContain('const season = entry.season;');
    expect(code).toContain('${entry.season}시즌 표본 중'); // 툴팁 문구도 시즌 동적
  });

  it('ProfileView.tsx — Savant 카드 게이트가 실제 데이터 시즌 일치 조건으로 교체됨', () => {
    const src = read('src/features/wonju/components/ProfileView.tsx');
    expect(src).not.toContain('profilePeriod === (latestSeason || FALLBACK_LATEST_SEASON) && <SavantPercentileCard');
    expect(src).toContain('shouldShowSavantCard(profilePeriod, wrappedEntry.season) && (');
    expect(src).toContain("import { decodeWrappedPlayer, shouldShowSavantCard } from '../wrapped2026';");
  });
});
