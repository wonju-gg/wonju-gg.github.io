import { createRef } from 'react';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppHeader } from '../components/Chrome';
import type { SearchChipItem } from '../searchSuggestions';

// 2026-12-29 — 실기기(S24) 캡처로 발견된 검색 드롭다운 버그 2종 회귀 가드
//   P0: header-sky-block 의 `isolate`(z-auto)에 갇혀 드롭다운(z-[85])이 ★ 내 팀 카드·하단 내비(z-40) 뒤로 파묻힘
//   P1: 모바일(<640px) 드롭다운이 검색창 기둥 폭(약 180~200px)으로 좁아 1줄 1칩 + 하단 내비 뒤로 잘림

const CHROME = readFileSync('src/features/wonju/components/Chrome.tsx', 'utf8');

const baseProps = {
  activeView: 'leaderboard' as const,
  onChangeView: () => {},
  lastUpdated: null,
  onOpenGlossary: () => {},
  onOpenTierGuide: () => {},
  onSearchQueryChange: () => {},
  onSearchOpenChange: () => {},
  searchRef: createRef<HTMLDivElement>(),
  onOpenPlayer: () => {}
};

const chips: SearchChipItem[] = [{ id: 'p1', name: '정인익', type: 'BATTER', team: '라인업(LINE-UP)', tag: '라인업(LINE-UP)' }];

describe('검색 드롭다운 가림·모바일 풀폭 (2026-12-29)', () => {
  it('header-sky-block 이 본문 카드·하단 내비보다 위(z-[60]) · 모달(z-[90])보다 아래에 놓인다', () => {
    expect(CHROME).toContain("className={showSky ? 'relative z-[60] isolate sky-header-text-shadow' : undefined}");
    // isolate 는 유지하되 z-auto 로 두지 않는다
    expect(CHROME).not.toContain("'relative isolate sky-header-text-shadow'");
    // 하단 내비(z-40)·드롭다운(z-85)·모달(z-90) 사이의 기대 순서
    expect(CHROME).toContain('sm:hidden fixed left-3 right-3 z-40 rounded-2xl');
    expect(CHROME).toContain('z-[85]');
    expect(CHROME).toContain('z-[90]');
  });

  it('검색 영역은 모바일에서 static(sm:relative) — 드롭다운이 행 컨테이너 기준 풀폭으로 펼쳐진다', () => {
    expect(CHROME).toContain(
      'className="z-[80] flex-1 max-w-[520px] sm:relative sm:max-w-[680px] sm:mx-auto xl:absolute xl:left-1/2'
    );
    // 검색 아이콘·지우기 X·.GG 배지는 안쪽 relative 래퍼를 기준으로 그대로
    const searchBlockStart = CHROME.indexOf('ref={searchRef}');
    const searchBlockEnd = CHROME.indexOf('header-my-teams-button', searchBlockStart);
    const block = CHROME.slice(searchBlockStart, searchBlockEnd);
    expect(block).toContain('<div className="relative">');
    expect(block).toContain('absolute left-3.5 sm:left-4 top-1/2 -translate-y-1/2 pointer-events-none');
  });

  it('빈 검색어 패널 — 모바일 풀폭(top-full) + 내부 스크롤 + sm+ 는 기존 검색창 폭', () => {
    expect(CHROME).toContain('data-testid="search-dropdown-empty"');
    expect(CHROME).toContain(
      'absolute left-0 right-0 top-full mt-2 sm:top-auto bg-card-2 border border-line rounded-xl shadow-2xl z-[85] divide-y divide-line/60 max-h-[calc(100dvh-230px)] overflow-y-auto overscroll-contain sm:max-h-none sm:overflow-hidden'
    );
  });

  it('검색 결과 패널 — 모바일 풀폭(top-full) + 내부 스크롤 + sm+ 는 기존 검색창 폭', () => {
    expect(CHROME).toContain('data-testid="search-dropdown-results"');
    expect(CHROME).toContain(
      'absolute left-0 right-0 top-full mt-2 sm:top-auto bg-card-2 border border-line rounded-xl shadow-2xl z-[85] max-h-[calc(100dvh-230px)] overflow-y-auto overscroll-contain sm:max-h-none sm:overflow-hidden'
    );
    // 두 패널 모두 모바일 전용 스크롤 클래스를 갖는다(className 안에서만)
    expect(CHROME.match(/className="[^"]*max-h-\[calc\(100dvh-230px\)\] overflow-y-auto overscroll-contain[^"]*"/g)?.length).toBe(2);
  });

  it('빈 검색어 드롭다운 SSR 렌더 — 후보(내 팀·최근 검색·주목 선수)가 있으면 data-testid 패널이 뜬다', () => {
    const html = renderToStaticMarkup(
      <AppHeader
        {...baseProps}
        searchQuery=""
        searchOpen
        searchResults={[]}
        pinnedTeam="WOLVES"
        featuredSearchChips={chips}
        onOpenTeam={() => {}}
      />
    );
    expect(html).toContain('data-testid="search-dropdown-empty"');
    expect(html).toContain('top-full');
    expect(html).toContain('sm:top-auto');
    expect(html).toContain('max-h-[calc(100dvh-230px)]');
    expect(html).not.toContain('data-testid="search-dropdown-results"');
  });

  it('검색 결과 드롭다운 SSR 렌더 — 결과 패널도 같은 모바일 풀폭·스크롤 클래스를 쓴다', () => {
    const html = renderToStaticMarkup(
      <AppHeader
        {...baseProps}
        searchQuery="이현우"
        searchOpen
        searchResults={[
          { id: 'p1', name: '이현우', type: 'BATTER', backNumber: 7, seasons: [{ year: 2026, team: 'WOLVES' }] }
        ]}
        relatedSearchChips={chips}
      />
    );
    expect(html).toContain('data-testid="search-dropdown-results"');
    expect(html).toContain('top-full');
    expect(html).toContain('sm:top-auto');
    expect(html).toContain('overflow-y-auto overscroll-contain');
    expect(html).not.toContain('data-testid="search-dropdown-empty"');
  });

  it('빈 검색어 드롭다운 — 최근 본 팀은 제외하고 고정 내 팀만 `내 팀` 섹션으로 보여 준다', () => {
    const html = renderToStaticMarkup(
      <AppHeader
        {...baseProps}
        searchQuery=""
        searchOpen
        searchResults={[]}
        pinnedTeam="WOLVES"
        recentTeams={['WOLVES', '라인입(LINE-UP)']}
        onOpenTeam={() => {}}
      />
    );
    expect(html).toContain('data-testid="search-dropdown-empty"');
    expect(html).toContain('내 팀');
    expect(html).not.toContain('최근 본 팀');
    expect(html).toContain('WOLVES');
    expect(html).not.toContain('라인입(LINE-UP)');
  });

  it('빈 검색어 드롭다운 — 고정 내 팀이 없고 최근 본 팀만 있으면 패널을 띄우지 않는다', () => {
    const html = renderToStaticMarkup(
      <AppHeader
        {...baseProps}
        searchQuery=""
        searchOpen
        searchResults={[]}
        recentTeams={['라인입(LINE-UP)']}
        onOpenTeam={() => {}}
      />
    );
    expect(html).not.toContain('search-dropdown-empty');
    expect(html).not.toContain('라인입(LINE-UP)');
  });

  it('Chrome.tsx 소스 — 최근 본 팀 렌더가 남아 있지 않다', () => {
    expect(CHROME).not.toContain('최근 본 팀');
    expect(CHROME).not.toContain('recentTeams.length');
    expect(CHROME).not.toContain('header-team-');
  });

  it('검색이 닫혀 있으면 두 드롭다운 모두 렌더되지 않는다', () => {
    const html = renderToStaticMarkup(
      <AppHeader
        {...baseProps}
        searchQuery=""
        searchOpen={false}
        searchResults={[]}
        pinnedTeam="WOLVES"
        featuredSearchChips={chips}
        onOpenTeam={() => {}}
      />
    );
    expect(html).not.toContain('search-dropdown-empty');
    expect(html).not.toContain('search-dropdown-results');
  });
});
