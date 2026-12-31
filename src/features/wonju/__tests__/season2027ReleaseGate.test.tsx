import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { SEASON_2027_RELEASE_AT_MS, isSeason2027Released } from '../releaseGate';
import { resolveInitialView } from '../useWonjuPage';
import { AppHeader } from '../components/Chrome';
import ScheduleHomeCard from '../components/ScheduleHomeCard';
import MonthlyMvpCard from '../components/MonthlyMvpCard';
import type { SearchChipItem } from '../searchSuggestions';

// ── 2027 시즌 자동 오픈 게이트 (2027-03-02 00:00:00 KST) ─────────────────────
//   숨김 대상: `2027 시즌 경기일정`(헤더 일정 버튼·홈 카드·내 팀 다음 경기) · `월간 MVP`
//   유지 대상: 운영진 · 오더지 · 2027 시즌 AI 예상 성적표 (게이트 미적용)

const BEFORE_OPEN = '2027-03-01T23:59:59+09:00';
const AT_OPEN = '2027-03-02T00:00:00+09:00';
const NOW_BEFORE = '2026-12-31T12:00:00+09:00';

function setNow(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('releaseGate — 경계 시각(KST +09:00 절대 시각)', () => {
  it('오픈 시각 상수 = 2027-03-02 00:00:00+09:00', () => {
    expect(SEASON_2027_RELEASE_AT_MS).toBe(Date.parse('2027-03-02T00:00:00+09:00'));
  });

  it('오픈 1초 전(2027-03-01 23:59:59 KST)은 false', () => {
    expect(isSeason2027Released(Date.parse(BEFORE_OPEN))).toBe(false);
    expect(isSeason2027Released(new Date(BEFORE_OPEN))).toBe(false);
    expect(isSeason2027Released(SEASON_2027_RELEASE_AT_MS - 1)).toBe(false);
  });

  it('오픈 정각(2027-03-02 00:00:00 KST)부터 true', () => {
    expect(isSeason2027Released(Date.parse(AT_OPEN))).toBe(true);
    expect(isSeason2027Released(new Date(AT_OPEN))).toBe(true);
    expect(isSeason2027Released(SEASON_2027_RELEASE_AT_MS)).toBe(true);
  });

  it('UTC 표기로 줘도 KST 절대 시각으로 판정한다 (현지 타임존 무관)', () => {
    expect(isSeason2027Released(Date.parse('2027-03-01T14:59:59.999Z'))).toBe(false); // = 23:59:59.999 KST
    expect(isSeason2027Released(Date.parse('2027-03-01T15:00:00.000Z'))).toBe(true); // = 2027-03-02 00:00 KST
  });

  it('현재(2026-12-31)는 false — 아직 노출 전', () => {
    expect(isSeason2027Released(Date.parse(NOW_BEFORE))).toBe(false);
  });
});

describe('resolveInitialView — ?view=schedule 직접 접근 폴백', () => {
  it('오픈 전에는 schedule → leaderboard 로 조용히 폴백, 다른 뷰는 그대로', () => {
    const before = Date.parse(BEFORE_OPEN);
    expect(resolveInitialView('schedule', before)).toBe('leaderboard');
    expect(resolveInitialView('records', before)).toBe('records');
    expect(resolveInitialView('profile', before)).toBe('profile');
    expect(resolveInitialView('compare', before)).toBe('compare');
    expect(resolveInitialView('team', before)).toBe('team');
    expect(resolveInitialView('goldglove', before)).toBe('goldglove');
    expect(resolveInitialView(null, before)).toBe('leaderboard');
    expect(resolveInitialView('bogus', before)).toBe('leaderboard');
  });

  it('오픈 정각부터는 schedule 직접 접근 허용', () => {
    expect(resolveInitialView('schedule', Date.parse(AT_OPEN))).toBe('schedule');
    expect(resolveInitialView('schedule', Date.parse(BEFORE_OPEN))).toBe('leaderboard');
  });
});

describe('UI 렌더 — 오픈 전 0건 · 오픈 후 정상 렌더', () => {
  const chips: SearchChipItem[] = [];
  const headerProps = {
    activeView: 'leaderboard' as const,
    onChangeView: () => {},
    lastUpdated: null,
    onOpenGlossary: () => {},
    onOpenTierGuide: () => {},
    searchQuery: '',
    onSearchQueryChange: () => {},
    searchOpen: false,
    onSearchOpenChange: () => {},
    searchRef: createRef<HTMLDivElement>(),
    searchResults: [],
    onOpenPlayer: () => {},
    featuredSearchChips: chips
  };

  it('오픈 전(2026-12-31) 헤더 — 일정 버튼(모바일·데스크톱) 0건, 다른 메뉴는 그대로', () => {
    setNow(NOW_BEFORE);
    const html = renderToStaticMarkup(<AppHeader {...headerProps} />);
    expect(html).not.toContain('header-schedule-button');
    expect(html).not.toContain('일정');
    // 티어 기준·용어 등 기존 헤더 요소는 유지
    expect(html).toContain('티어 기준');
    expect(html).toContain('용어');
  });

  it('오픈 후(2027-03-02 00:00 KST) 헤더 — 일정 버튼 2곳 정상 렌더', () => {
    setNow(AT_OPEN);
    const html = renderToStaticMarkup(<AppHeader {...headerProps} />);
    expect(html).toContain('id="header-schedule-button"');
    expect(html).toContain('id="header-schedule-button-desktop"');
    expect(html).toContain('일정');
  });

  it('오픈 전(2027-03-01 23:59:59 KST)에도 홈 일정 카드·월간 MVP 는 null → 0건', () => {
    setNow(BEFORE_OPEN);
    expect(renderToStaticMarkup(<ScheduleHomeCard onOpenSchedule={() => {}} />)).toBe('');
    expect(renderToStaticMarkup(<MonthlyMvpCard openPlayerProfile={() => {}} basisDate={null} />)).toBe('');
  });

  it('오픈 후(2027-03-02 00:00 KST) 홈 일정 카드·월간 MVP 정상 렌더', () => {
    setNow(AT_OPEN);
    const card = renderToStaticMarkup(<ScheduleHomeCard onOpenSchedule={() => {}} />);
    expect(card).toContain('data-testid="schedule-home-card"');
    expect(card).toContain('2027 시즌 경기일정');
    const mvp = renderToStaticMarkup(<MonthlyMvpCard openPlayerProfile={() => {}} basisDate={null} />);
    expect(mvp).toContain('data-testid="monthly-mvp-card"');
    expect(mvp).toContain('월간 MVP');
  });
});

describe('게이트 적용 범위 — 소스 가드', () => {
  const read = (rel: string) => readFileSync(rel, 'utf8');

  it('2027 경기일정 진입점 3곳(헤더·홈 카드·내 팀 다음 경기)이 releaseGate 를 쓴다', () => {
    const chrome = read('src/features/wonju/components/Chrome.tsx');
    expect(chrome).toContain("import { isSeason2027Released } from '../releaseGate';");
    expect(chrome.match(/scheduleReleased && \(/g) || []).toHaveLength(2);
    const home = read('src/features/wonju/components/LeaderboardView.tsx');
    expect(home).toContain('isSeason2027Released()');
    expect(home).toContain('ScheduleHomeCard');
    expect(home).toContain('MonthlyMvpCard');
    const myTeams = read('src/features/wonju/components/MyTeamsHomeSection.tsx');
    expect(myTeams).toContain('isSeason2027Released()');
    expect(myTeams).toContain('season2027Released && (');
  });

  it('useWonjuPage — schedule 뷰 진입(초기 URL·탭 전환·콜백)이 게이트로 막힌다', () => {
    const hook = read('src/features/wonju/useWonjuPage.ts');
    expect(hook).toContain("import { isSeason2027Released } from './releaseGate';");
    expect(hook).toContain('resolveInitialView(rawView)');
    expect(hook).toContain("rawActiveView === 'schedule' && !isSeason2027Released()");
    expect(hook).toContain("if (nextView === 'schedule' && !isSeason2027Released())");
    expect(hook).toContain('if (!isSeason2027Released()) return;');
  });

  it('월간 MVP 노출 진입점은 MonthlyMvpCard 하나뿐이고, 카드 자체가 게이트된다', () => {
    const card = read('src/features/wonju/components/MonthlyMvpCard.tsx');
    expect(card).toContain("import { isSeason2027Released } from '../releaseGate';");
    expect(card).toContain('if (!isSeason2027Released()) return null;');
    // src 전체에서 MonthlyMvpCard 를 렌더하는 파일은 LeaderboardView 뿐
    expect(read('src/features/wonju/components/LeaderboardView.tsx')).toContain('<MonthlyMvpCard');
  });

  it('오더지·운영진(데이터 로더)은 이 게이트로 막지 않는다 — 운영진 기능 유지', () => {
    const officer = read('src/features/wonju/components/OfficerLineupModal.tsx');
    const admin = read('src/features/wonju/components/AdminLineupTestTab.tsx');
    expect(officer).not.toContain('releaseGate');
    expect(admin).not.toContain('releaseGate');
    expect(officer).toContain('getScheduleUpcoming');
    expect(admin).toContain('getScheduleUpcoming');
  });
});
