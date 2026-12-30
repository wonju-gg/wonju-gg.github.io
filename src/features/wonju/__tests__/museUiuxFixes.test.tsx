import { createRef } from 'react';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppHeader } from '../components/Chrome';
import { searchPlayers } from '../searchSuggestions';
import type { SearchChipItem } from '../searchSuggestions';

// 2026-12-30 — 뮤즈 UI/UX 4건 회귀 가드
//   ① 팀명 검색에 타 팀 선수 섞임 (최신 시즌 소속팀만 매칭 · 이중등록 유지 · 선수명 검색 유지)
//   ② 프로필 스크롤 (선수·타자/투수 변경 시 맨 위, 탭 전환은 탭바 위치 유지 — 1차 재배치)
//   ③ 인기 칩 오른쪽 잘림 (끝 페이드 + 끝 여백 스페이서)
//   ④ 1:1 비교 후보 드롭다운 Esc 닫기 (PlayerSearchSelect)

const makePlayer = (id: string, name: string, type: 'BATTER' | 'PITCHER', seasons: any[], extra: any = {}) => ({
  id,
  name,
  type,
  seasons,
  ...extra
});

describe('① 팀명 검색 — 최신 시즌 소속팀만 매칭 (타 팀 선수 섞임 수정)', () => {
  const players = [
    // 현재 WOLVES (2026) + 영서 라인업 이중등록
    makePlayer('p1', '원영식', 'BATTER', [
      { year: '2026', team: 'WOLVES' },
      { year: '2026', team: '라인업(LINE-UP)' },
      { year: '2024', team: '야마하' }
    ]),
    // 예전에 WOLVES 였지만 최신(2026)은 다른 팀 — 검색에 섞이면 안 된다
    makePlayer('p2', '김두산', 'BATTER', [
      { year: '2026', team: '명성S 야구단' },
      { year: '2022', team: 'WOLVES' }
    ], { _teams: ['WOLVES', '명성S 야구단', '씨스포빌'] }),
    // 디렉터리 선수(로드 안 됨): 최신 시즌 WOLVES, 과거 소속팀은 _teams 에만 있음
    makePlayer('p3', '이재호', 'BATTER', [{ year: '2025', team: 'WOLVES' }], {
      _directory: true,
      _teams: ['WOLVES', '원주다저스']
    }),
    // 디렉터리 선수: 최신은 원주다저스 — 과거 WOLVES 이력이 있어도 WOLVES 검색에 나오면 안 된다
    makePlayer('p4', '이성진', 'BATTER', [{ year: '2024', team: '원주다저스' }], {
      _directory: true,
      _teams: ['WOLVES', '원주다저스']
    }),
    // 투수도 같은 규칙
    makePlayer('p5', '김형석', 'PITCHER', [{ year: '2026', team: 'WOLVES' }]),
    // 이름에 팀명이 들어가는 선수는 이름 검색으로 그대로 매칭
    makePlayer('p6', 'WOLVES팬', 'BATTER', [{ year: '2026', team: '명성S 야구단' }])
  ];

  it('WOLVES 검색 — 최신 시즌 WOLVES 선수만(과거 소속팀·타 팀 선수 제외)', () => {
    const ids = searchPlayers(players, 'WOLVES').map((p) => p.id);
    expect(ids).toContain('p1');
    expect(ids).toContain('p3');
    expect(ids).toContain('p5');
    expect(ids).toContain('p6'); // 이름 일치
    expect(ids).not.toContain('p2'); // 예전 WOLVES → 지금 명성S
    expect(ids).not.toContain('p4'); // 과거 WOLVES 이력만 있는 디렉터리 선수
  });

  it('이중등록(최신 시즌 두 팀) 선수는 두 팀 이름 어느 쪽으로도 검색된다', () => {
    expect(searchPlayers(players, '라인업').map((p) => p.id)).toContain('p1');
    expect(searchPlayers(players, 'wolves').map((p) => p.id)).toContain('p1');
  });

  it('과거 소속팀(_teams 히스토리)으로는 검색되지 않는다', () => {
    const ids = searchPlayers(players, '원주다저스').map((p) => p.id);
    expect(ids).not.toContain('p3'); // 최신은 WOLVES, 원주다저스는 과거
    expect(ids).toContain('p4'); // 최신이 원주다저스
  });

  it('선수명·ID 검색은 기존처럼 전체 기간 유지 · 이름 매칭이 팀 매칭보다 먼저', () => {
    expect(searchPlayers(players, '원영식').map((p) => p.id)).toEqual(['p1']);
    expect(searchPlayers(players, 'p2').map((p) => p.id)).toEqual(['p2']);
    const mixed = searchPlayers(
      [
        makePlayer('t1', '다른선수', 'BATTER', [{ year: '2026', team: '김철수팀' }]),
        makePlayer('n1', '김철수', 'BATTER', [{ year: '2026', team: '명성S 야구단' }])
      ],
      '김철수'
    );
    expect(mixed.map((p) => p.id)).toEqual(['n1', 't1']);
    expect(searchPlayers(players, '   ')).toEqual([]);
  });

  it('useWonjuPage — 직접 필터(_teams·전체 시즌 매칭) 대신 searchPlayers 사용', () => {
    const hook = readFileSync('src/features/wonju/useWonjuPage.ts', 'utf8');
    expect(hook).toContain('searchPlayers(allPlayers, deferredSearchQuery)');
    expect(hook).not.toContain('p._teams.some');
  });
});

describe('② 프로필 스크롤 — 선수/타입 전환만 맨 위, 탭 전환은 탭바 위치 유지', () => {
  const profile = () => readFileSync('src/features/wonju/components/ProfileView.tsx', 'utf8');

  it('선수·타자/투수 전환 시에만 window.scrollTo(top 0), 탭 전환은 resolveProfileScroll 로만 이동', () => {
    const src = profile();
    expect(src).toContain("const profileIdentityKeyRef = useRef(`${selectedPlayer?.id ?? ''}:${profileType}`);");
    expect(src).toContain('const profileTabKeyRef = useRef(profileTab);');
    expect(src).not.toContain('profileScrollKeyRef');
    expect(src).toContain('resolveProfileScroll({');
    expect(src).toContain("if (action.kind === 'top') {");
    expect(src).toContain("window.scrollTo({ top: 0, behavior: 'smooth' });");
    expect(src).toContain('}, [selectedPlayer?.id, profileType, profileTab]);');
  });
});

describe('③ 인기 칩 오른쪽 잘림 — 끝 페이드 + 끝 여백 스페이서', () => {
  const CHROME = readFileSync('src/features/wonju/components/Chrome.tsx', 'utf8');
  const chips: SearchChipItem[] = [
    { id: 'p1', name: '원영식', type: 'BATTER', team: 'WOLVES', tag: 'WOLVES' },
    { id: 'p2', name: '이현우', type: 'BATTER', team: 'WOLVES', tag: 'WOLVES' }
  ];
  const baseProps = {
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

  it('칩 스트립에 오른쪽 28px 페이드 마스크와 28px(w-7) 끝 스페이서가 있다', () => {
    const html = renderToStaticMarkup(<AppHeader {...baseProps} />);
    expect(html).toContain('data-testid="featured-search-chips"');
    expect(html).toContain('linear-gradient(to right, #000 0, #000 calc(100% - 28px), transparent 100%)');
    expect(html).toContain('data-testid="featured-search-chips-end"');
    expect(html).toContain('shrink-0 w-7 h-1');
    // 페이드 28px ↔ 스페이서 28px 동일 폭
    expect(CHROME).toContain("const FEATURED_CHIPS_EDGE_FADE_PX = 28;");
    expect(CHROME).toContain('FEATURED_CHIPS_EDGE_FADE_PX');
  });
});

describe('④ 1:1 비교 후보 드롭다운 Esc 닫기', () => {
  it('PlayerSearchSelect 에 문서 keydown Escape → setOpen(false) 핸들러(open 일 때만 등록)', () => {
    const shared = readFileSync('src/features/wonju/components/Shared.tsx', 'utf8');
    const start = shared.indexOf('export function PlayerSearchSelect');
    const end = shared.indexOf('export function TierGuideModal', start);
    const select = shared.slice(start, end);
    expect(select).toContain("if (e.key !== 'Escape') return;");
    expect(select).toContain('e.preventDefault();');
    expect(select).toContain('setOpen(false);');
    expect(select).toContain("document.addEventListener('keydown', onKeyDown);");
    expect(select).toContain("return () => document.removeEventListener('keydown', onKeyDown);");
    expect(select).toContain('}, [open]);');
    // CompareView 선수 A/B 후보 입력이 PlayerSearchSelect 를 쓴다
    const compare = readFileSync('src/features/wonju/components/CompareView.tsx', 'utf8');
    expect(compare).toContain('<PlayerSearchSelect');
  });
});
