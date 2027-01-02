import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProfileHeroCard } from '../components/profile/ProfileHeroCard';
import { AchievementsHeroRow } from '../components/badgeV21Ui';
import type { HeroBadgeChip } from '../badgesV2';
import { resolveProfileScroll } from '../components/profile/profileScroll';

// 2026-12-31 — 뮤즈 443px 모바일 리뷰 5가지 + 데스크톱 1920×959 4가지 폴리시 회귀 가드
const read = (p: string) => readFileSync(p, 'utf8');

describe('① 첫 화면(모바일) 히어로 슬림화 + 탭바 노출', () => {
  const src = read('src/features/wonju/components/profile/ProfileHeroCard.tsx');
  it('정체성 우측은 [티어 배지 + 더보기] 한 줄, 아래 [점수 + 척도] 한 줄로 압축한다', () => {
    expect(src).toContain('text-[28px] sm:text-[32px]');
    expect(src).toMatch(/flex items-center gap-1\.5[\s\S]{0,400}profile-toolbar-more-toggle/);
    expect(src).toContain('flex items-baseline justify-end gap-1 tabular-nums');
  });
  it('카운팅 그리드·스탯 타일·순위 바·보조 줄의 모바일 상하 여백을 슬림하게 유지한다', () => {
    expect(src).toContain('px-1 py-1 text-center');
    expect(src).toContain('mt-1 text-[16px] sm:text-xl');
    expect(src).toContain('mt-2.5 border-t border-line/70 pt-2.5');
    expect(src).toContain('mt-1 h-1.5 w-full rounded-full');
    expect(src).toContain('mt-1 text-[11.5px] sm:text-[13px]');
  });
  it('ProfileView 컨테이너 간격과 탭바 높이가 첫 화면에 맞게 슬림하다', () => {
    const view = read('src/features/wonju/components/ProfileView.tsx');
    expect(view).toContain('space-y-2 sm:space-y-5 [&>*]:scroll-mt-[72px]');
    const bar = read('src/features/wonju/components/profile/ProfileTabBar.tsx');
    expect(bar).toContain('px-1.5 py-1 sm:px-3 sm:py-2');
    expect(bar).toContain('h-8 sm:h-10');
  });
});

describe('② 기록 탭 표 — OPS 열 잘림 · sticky 헤더', () => {
  const src = read('src/features/wonju/components/profile/ProfileSeasonTable.tsx');
  it('sticky 헤더는 슬림 탭바(50px) 바로 아래에 붙고 불투명 배경 + 그림자로 분리한다', () => {
    expect(src).toContain('sticky top-[52px] sm:top-[119px] z-30 overflow-hidden bg-card-2 border-b border-line shadow-');
  });
  it('우측 스크롤 페이드(헤더·본문)와 끝까지 밀면 사라지는 상태를 둔다', () => {
    expect(src).toContain('data-testid="season-table-fade"');
    expect(src).toContain('data-testid="season-table-head-fade"');
    expect(src).toContain('setCanScrollRight(el.scrollWidth - el.clientWidth - x > 1)');
  });
  it('핵심 열 너비 합이 360px 컨테이너(334)에서 OPS 열까지 들어오고, 443px(417)에서는 타점까지 들어온다', () => {
    // 타자: 시즌 56 + 팀 98 + 경기 34 + 타석 34 + 타율 44 + OPS 50 = 316 ≤ 334 (+ 홈런 62 + 타점 36 = 414 ≤ 417)
    const nums = [...src.matchAll(/key: '(year|team|g|pa|avg|ops|hr|rbi)',[\s\S]{0,120}?width: (\d+)/g)].map((m) => [m[1], Number(m[2])]);
    const w = Object.fromEntries(nums);
    const toOps = w.year + w.team + w.g + w.pa + w.avg + w.ops;
    expect(toOps).toBeLessThanOrEqual(334);
    expect(toOps + w.hr + w.rbi).toBeLessThanOrEqual(417);
  });
});

describe('③ 순위 배지 낱개 분리 + 업적 배지 접힘/펼침', () => {
  const props: Parameters<typeof ProfileHeroCard>[0] = {
    selectedPlayer: { id: 'p1', name: '원영식', type: 'BATTER', backNumber: 17, seasons: [{ year: '2026', team: 'WOLVES', league: '북원리그', leagueGroupCode: '37' }] },
    profileData: {
      tier: 'S+', tierScore: 92.1, reliability: 70,
      uniqueTeams: ['WOLVES'], uniqueYears: ['2026'],
      activeStats: { pa: 30, avg: 0.609, obp: 0.615, slg: 0.985, ops: 1.917, hr: 3, rbi: 17, tb: 32, bbk: 2.5, h: 14, hrOtf: 3, hrG: 0, hrUnclassified: 0, g: 8, bb: 3, sb: 1 }
    },
    tierBasisLabel: '2026 북원 공식',
    profileBasisLabel: '2026 북원+영산 합산',
    boxMeta: null, traitsMap: null,
    achievements: (
      <AchievementsHeroRow
        top3={
          [
            { kind: 'token', id: 'hr_otf_1', tokenId: 'hr_otf_1', label: '통산 장외홈런 4개+', tier: '전설', section: 'bat' },
            { kind: 'token', id: 'po_hr_0', tokenId: 'po_hr_0', label: '가을 통산 홈런 1홈런+', tier: '전설', section: 'post' },
            { kind: 'token', id: 's_otf_0', tokenId: 's_otf_0', label: '시즌 장외홈런 2개+', tier: '전설', section: 'season' }
          ] as HeroBadgeChip[]
        }
        total={6}
        onOpen={() => {}}
      />
    ),
    gymStatus: {
      crowns: [{ gymId: 'g1', leagueName: '북원', title: 'OPS왕', isTie: false, historyLine: '' } as any],
      challenges: [
        { gymId: 'g2', leagueName: '북원', title: '장외홈런왕', gapDisplay: '1개차' } as any,
        { gymId: 'g3', leagueName: '북원', title: 'OPS왕', gapDisplay: '0.016차' } as any
      ]
    },
    openTeamView: () => {}, eraBasis: 7,
    skyBackdrop: true, moreOpen: false, onToggleMore: () => {}
  };

  it('순위 배지는 항목마다 독립 pill 이고 gap-1.5 로 떨어진다', () => {
    const html = renderToStaticMarkup(<ProfileHeroCard {...props} />);
    expect(html).toContain('data-testid="profile-challenge-badge"');
    expect(html).toContain('data-testid="profile-crown-badge"');
    expect(html).toMatch(/profile-rank-banner[\s\S]{0,300}flex flex-wrap items-center gap-1\.5/);
    expect(html).toMatch(/profile-challenge-badge[^>]*class="[^"]*rounded-full/);
  });

  it('배지 V2.1 히어로 업적 줄 — 대표 Top 3 칩(줄바꿈 허용) + `전체 N개` 44px 트리거 · 옛 접힘 토글/무지개 칩 제거', () => {
    const html = renderToStaticMarkup(<ProfileHeroCard {...props} />);
    // 44px 터치 타깃(h-11) + 시각 pill(h-6)
    expect(html).toContain('data-testid="profile-achievements-open"');
    expect(html).toContain('h-11 min-w-11');
    expect(html).toContain('profile-achievements-open-pill');
    expect(html).toContain('전체 6개');
    expect((html.match(/data-testid="profile-achievements-chip"/g) || []).length).toBe(3);
    expect((html.match(/v21-badge-legend/g) || []).length).toBe(3);
    // 360px 줄바꿈 허용(flex-wrap) · truncate 금지 · 옛 가로 스크롤/페이드 마스크 제거
    expect(html).toMatch(/profile-achievements-top3[^>]*class="[^"]*flex flex-wrap/);
    expect(html).toContain('통산 장외홈런 4개+');
    expect(html).toContain('★');
    expect(html).toContain('전설');
    expect(html).not.toContain('profile-achievement-toggle');
    expect(html).not.toContain('profile-achievement-strip');
    expect(html).not.toContain('mask-image');
    expect(html).not.toContain('overflow-x-auto');
  });
});

describe('④ 스카우팅 타일 제목 높이 통일 · 큰 숫자 베이스라인 정렬', () => {
  it('예상 성적 4타일은 제목 min-h-[2.8em] + flex-col 로 숫자 줄이 수평 정렬된다', () => {
    const src = read('src/features/wonju/components/ProfileMathLabCard.tsx');
    expect(src).toContain('data-testid="mathlab-expected-tiles"');
    expect(src.match(/min-h-\[2\.8em\]/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect(src).toContain('예상 OPS (안정 예측 범위)');
    expect(src).toContain('items-stretch');
  });
});

describe('⑤ 검색 드롭다운 가로 넘침 방지 (헤더 + PlayerSearchSelect)', () => {
  it('헤더 검색 결과 행: 왼쪽 블록 flex-1 min-w-0 · 요약 텍스트 줄바꿈 허용 · 타입 배지 shrink-0', () => {
    const chrome = read('src/features/wonju/components/Chrome.tsx');
    expect(chrome).toContain('data-testid="search-result-row"');
    expect(chrome).toMatch(/search-result-row[\s\S]{0,400}min-w-0 flex-1/);
    expect(chrome).toMatch(/latestSummary && \([\s\S]{0,200}min-w-0 max-w-full break-words/);
  });
  it('PlayerSearchSelect 결과 행도 min-w-0 flex-1 + 요약 줄바꿈 허용', () => {
    const shared = read('src/features/wonju/components/Shared.tsx');
    expect(shared).toContain('data-testid="player-search-row"');
    expect(shared).toMatch(/player-search-row[\s\S]{0,500}min-w-0 flex-1/);
  });
});

describe('⑥ 데스크톱(1920×959) — 탭 전환 스크롤 · 배경 클리핑 · 스탯 중앙 정렬', () => {
  const base = {
    prevIdentity: 'p1:BATTER', prevTab: 'summary', identity: 'p1:BATTER', tab: 'scout',
    tabBarRectTop: 51, stickyTop: 51
  };
  it('탭바가 sticky 로 붙어 있으면 새 탭 내용 상단이 바 바로 아래에 오도록 toTabTop 을 돌려준다', () => {
    const action = resolveProfileScroll({ ...base, contentDocTop: 900, barHeight: 68, gap: 20 });
    expect(action).toEqual({ kind: 'toTabTop', top: 900 - 51 - 68 - 20 });
  });
  it('탭바가 아직 본래 자리면 스크롤을 건드리지 않는다 · 내용 좌표가 없으면 기존 align 폴백', () => {
    expect(resolveProfileScroll({ ...base, tabBarRectTop: 420, contentDocTop: 900, barHeight: 68, gap: 20 })).toBeNull();
    expect(resolveProfileScroll({ ...base })).toEqual({ kind: 'align', delta: 0 });
  });
  it('ProfileView — 탭 전환은 behavior: instant 로 이동 · 배경은 프레임 안쪽 rounded/overflow-hidden 클리핑', () => {
    const view = read('src/features/wonju/components/ProfileView.tsx');
    expect(view).toContain("behavior: 'instant' as ScrollBehavior");
    expect(view).toContain('data-testid="profile-sky-backdrop"');
    expect(view).toMatch(/profile-sky-backdrop"[\s\S]{0,120}absolute inset-x-0 top-0 -z-10 overflow-hidden rounded-2xl/);
    expect(view).not.toContain('-mx-3 sm:-mx-4');
  });
  it('카운팅 그리드 라벨·숫자 <p> 에 text-center 를 명시한다 (타자·투수 공통)', () => {
    const src = read('src/features/wonju/components/profile/ProfileHeroCard.tsx');
    expect(src.match(/whitespace-nowrap text-center">\{label\}<\/p>/g)?.length ?? 0).toBe(2);
    expect(src.match(/whitespace-nowrap text-center">/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    const savant = read('src/features/wonju/components/SavantPercentileCard.tsx');
    expect(savant).toContain('w-full text-center font-black font-mono');
  });
});
