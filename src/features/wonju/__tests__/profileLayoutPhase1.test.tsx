import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProfileHeroCard } from '../components/profile/ProfileHeroCard';
import { AchievementsHeroRow } from '../components/badgeV21Ui';
import type { HeroBadgeChip } from '../badgesV2';
import { ProfileTabBar } from '../components/profile/ProfileTabBar';
import { ProfileToolbar } from '../components/profile/ProfileToolbar';
import { profileTabBarStickyTop, resolveProfileScroll } from '../components/profile/profileScroll';

// 2026-12-31 — 프로필 고도화 1차 회귀 가드
//   ① 스크롤: 선수·타자/투수 전환만 맨 위, 탭 전환은 탭바가 붙어 있을 때만 탭바 상단 정렬
//   ② 히어로: `[내 카드 저장]` 제거 · 단일 액션 버튼 · `···` 더보기 · OPS 한 줄(줄꺾임 0) · 기존 칩 색감 유지
//   ③ 탭바: 탭 + 조회 기간 한 줄
//   ④ 시트 하단 패딩 (마지막 옵션이 하단 내비에 가리지 않게)

describe('① 프로필 스크롤 규칙 (resolveProfileScroll)', () => {
  const base = {
    prevIdentity: 'p1:BATTER',
    prevTab: 'summary',
    identity: 'p1:BATTER',
    tab: 'scout',
    tabBarRectTop: 0,
    stickyTop: 0
  };

  it('다른 선수로 이동하면 맨 위(top)로 리셋', () => {
    expect(resolveProfileScroll({ ...base, identity: 'p2:BATTER' })).toEqual({ kind: 'top' });
  });

  it('타자/투수 전환도 맨 위로 리셋', () => {
    expect(resolveProfileScroll({ ...base, identity: 'p1:PITCHER' })).toEqual({ kind: 'top' });
  });

  it('같은 선수·같은 타입에서 탭만 바뀌고 탭바가 붙어 있으면 탭바 상단에 맞춘다', () => {
    expect(resolveProfileScroll({ ...base })).toEqual({ kind: 'align', delta: 0 });
    expect(resolveProfileScroll({ ...base, stickyTop: 51, tabBarRectTop: 51.4 })).toEqual({ kind: 'align', delta: 0 });
  });

  it('탭바가 아직 화면 아래(본래 자리)에 있으면 현재 스크롤을 유지한다 (top 0 금지)', () => {
    expect(resolveProfileScroll({ ...base, tabBarRectTop: 420 })).toBeNull();
    expect(resolveProfileScroll({ ...base, stickyTop: 51, tabBarRectTop: 51 + 8 })).toBeNull();
  });

  it('탭이 그대로면 아무 일도 하지 않는다 · 탭바가 없으면 유지', () => {
    expect(resolveProfileScroll({ ...base, tab: 'summary' })).toBeNull();
    expect(resolveProfileScroll({ ...base, tabBarRectTop: null })).toBeNull();
  });

  it('sticky top 은 모바일 0 · sm(640px) 이상 51px', () => {
    expect(profileTabBarStickyTop(360)).toBe(0);
    expect(profileTabBarStickyTop(390)).toBe(0);
    expect(profileTabBarStickyTop(639)).toBe(0);
    expect(profileTabBarStickyTop(640)).toBe(51);
    expect(profileTabBarStickyTop(1280)).toBe(51);
  });

  it('ProfileView — 탭바 아래로 섹션이 잘리지 않도록 scroll-margin-top 을 둔다', () => {
    const src = readFileSync('src/features/wonju/components/ProfileView.tsx', 'utf8');
    expect(src).toContain('[&>*]:scroll-mt-[72px] sm:[&>*]:scroll-mt-[124px]');
    expect(src).not.toContain('profileScrollKeyRef');
  });
});

const heroProps = (over: Partial<Parameters<typeof ProfileHeroCard>[0]> = {}) => {
  const batterStats = {
    pa: 30, avg: 0.609, obp: 0.615, slg: 0.985, ops: 1.917, hr: 3, rbi: 17, tb: 32, bbk: 2.5, h: 14,
    hrOtf: 3, hrG: 0, hrUnclassified: 0, g: 8, bb: 3, sb: 1
  };
  const pitcherStats = {
    eraSafe: 3.21, whipSafe: 1.1, ipDisplay: '18.2', w: 2, l: 1, sv: 0, so: 15, fip: 3.4, k9Safe: 7.1,
    outs: 56, g: 4, bb9: 2.1, k9: 7.1
  };
  const isPitcher = over.selectedPlayer?.type === 'PITCHER';
  return {
    selectedPlayer: {
      id: 'p1', name: '원영식', type: 'BATTER', backNumber: 17,
      seasons: [{ year: '2026', team: 'WOLVES', league: '북원리그', leagueGroupCode: '37' }]
    },
    profileData: {
      tier: 'S+', tierScore: 92, scout2080: 80, reliability: 70,
      uniqueTeams: ['WOLVES', '야마하'], uniqueYears: ['2025', '2026'],
      activeStats: isPitcher ? pitcherStats : batterStats
    },
    tierBasisLabel: '2026 북원 공식',
    profileBasisLabel: '2026 북원+영서 합산',
    boxMeta: { mainPos: '유격수 (41선발)', subPos: '중견수(12)', mainSlot: '주 3번타자', mvpCount: 1, isTwoWay: false },
    traitsMap: { players: { p1: { hand: '우투좌타' } } },
    achievements: (
      <AchievementsHeroRow
        top3={
          [
            { kind: 'token', id: 'hr_otf_1', tokenId: 'hr_otf_1', label: '통산 장외홈런 4개+', tier: '전설', section: 'bat' },
            { kind: 'token', id: 'po_hr_0', tokenId: 'po_hr_0', label: '가을 통산 홈런 1홈런+', tier: '전설', section: 'post' },
            { kind: 'authority', id: 'gg', label: '골든글러브 6회', detail: '골든글러브 통산 6회 수상(GG 다관왕)' }
          ] as HeroBadgeChip[]
        }
        total={8}
        onOpen={() => {}}
      />
    ),
    gymStatus: {
      crowns: [],
      challenges: [
        { gymId: 'g1', leagueName: '북원', title: '장외홈런왕', statKey: 'hrOtf', gapDisplay: '1개차', dangerLevel: 'close', displayValue: '3개' }
      ]
    },
    gymScopeNote: '',
    periodRecord: null,
    openTeamView: () => {},
    eraBasis: 7,
    rankInfo: {
      role: 'BATTER', season: '2026', leagueFilter: '북원리그', rank: 2, total: 122, value: 1.917,
      ahead: { rank: 1, value: 1.933, diff: 0.016, name: '이현우' }, behind: null,
      topPercent: 1.6, wScorePool: { season: '2026', league: '북원리그', total: 122, rank: 2 }
    },
    skyBackdrop: false,
    tierChange: null,
    moreOpen: false,
    onToggleMore: () => {},
    ...over
  } as Parameters<typeof ProfileHeroCard>[0];
};

describe('② 히어로 — 카드 저장 제거 · 라이벌 비교 버튼 제거 · `···` 더보기 · OPS 한 줄', () => {
  it('타자 히어로: `[내 카드 저장]` 미노출 · 라이벌/비교 버튼 0건 · 더보기 토글 · 순위 배너 · 업적 칩', () => {
    const html = renderToStaticMarkup(<ProfileHeroCard {...heroProps()} />);
    expect(html).not.toContain('내 카드 저장');
    expect(html).not.toContain('라이벌 비교');
    expect(html).not.toContain('profile-rival-button');
    expect(html).not.toContain('profile-compare-button');
    expect(html).not.toContain('1:1 비교하기');
    expect(html).toContain('data-testid="profile-toolbar-more-toggle"');
    expect(html).toContain('data-testid="profile-rank-banner"');
    expect(html).toContain('장외홈런왕 2위');
    // 배지 V2.1 히어로 업적 줄 — 대표 Top 3 칩 + `전체 N개` 트리거(44px 터치 타깃) · 옛 무지개 칩 색감 폐기
    expect(html).toContain('data-testid="profile-achievements"');
    expect(html).toContain('data-testid="profile-achievements-top3"');
    expect(html).toContain('data-testid="profile-achievements-open"');
    expect(html).toContain('전체 8개');
    expect(html).toContain('통산 장외홈런 4개+');
    expect(html).toContain('가을 통산 홈런 1홈런+');
    expect(html).toContain('골든글러브 6회');
    expect(html).toContain('v21-badge-legend');
    expect(html).toContain('v21-badge-authority');
    expect(html).not.toContain('profile-achievement-strip');
    expect(html).not.toContain('bg-rose-500/15');
    expect(html).not.toContain('bg-cyan-500/15');
    // OPS 값 한 줄 고정 + v4 핵심 3타일 · 카운팅 그리드
    expect(html).toContain('data-testid="profile-hero-ops"');
    expect(html).toContain('data-testid="profile-tile-primary"');
    expect(html).toContain('grid-cols-4');
    expect(html).toContain('whitespace-nowrap');
    expect(html).toContain('1.917');
    // 사회인야구 눈높이 순서 — 타율·OPS·홈런·타점·도루
    expect(html).toContain('타율');
    expect(html).toContain('홈런');
    expect(html).toContain('도루');
    expect(html.indexOf('>OPS')).toBeLessThan(html.indexOf('타율'));
    // 범위 표기는 맨 위 1줄만 · 범위 줄 오른쪽에 현재 순위
    expect(html.match(/집계 범위/g)?.length ?? 0).toBeLessThanOrEqual(1);
    expect(html).toContain('data-testid="profile-rank-pos"');
    expect(html).toContain('>타자 2위<');
    expect(html).toContain('data-testid="profile-rank-progress"');
    expect(html).toContain('1위 1.933까지 0.016');
  });

  it('rankInfo 가 없으면 순위 표기·프로그레스 바를 숨긴다 (통산·규정 미달)', () => {
    const html = renderToStaticMarkup(<ProfileHeroCard {...heroProps({ rankInfo: null })} />);
    expect(html).not.toContain('profile-rank-pos');
    expect(html).not.toContain('profile-rank-progress');
    expect(html).not.toContain('profile-compare-button');
    expect(html).not.toContain('profile-rival-button');
  });

  it('투수 히어로: ERA 한 줄 크게 · WHIP·이닝 · 투수 순위(ERA 기준) · 4열×2행 카운팅', () => {
    const html = renderToStaticMarkup(
      <ProfileHeroCard
        {...heroProps({
          selectedPlayer: { ...heroProps().selectedPlayer, type: 'PITCHER' },
          rankInfo: {
            role: 'PITCHER', season: '2026', leagueFilter: '북원리그', rank: 3, total: 60, value: 3.21,
            ahead: { rank: 2, value: 3.05, diff: 0.16, name: '김투수' }, behind: null,
            topPercent: 5, wScorePool: { season: '2026', league: '북원리그', total: 60, rank: 3 }
          }
        })}
      />
    );
    expect(html).toContain('data-testid="profile-hero-era"');
    expect(html).toContain('data-testid="profile-tile-primary"');
    expect(html).toContain('3.21');
    expect(html).toContain('(7이닝)');
    expect(html).toContain('WHIP');
    expect(html).toContain('1.1');
    expect(html).toContain('18.2');
    expect(html).toContain('세이브');
    expect(html).toContain('탈삼진');
    expect(html).toContain('>15<');
    expect(html).not.toContain('내 카드 저장');
    expect(html).toContain('>투수 3위<');
    expect(html).toContain('2위 3.05까지 0.16');
    // 투수 카운팅 그리드 — 4열×2행 (승·패·세이브·탈삼진 / 피안타·피홈런·볼넷·홀드)
    expect(html).toContain('data-testid="profile-count-승"');
    expect(html).toContain('data-testid="profile-count-홀드"');
  });

  it('더보기 메뉴가 열리면 moreMenu 내용이 히어로 안에 렌더된다', () => {
    const menu = (
      <ProfileToolbar
        allPlayers={[]}
        selectedPlayer={{ id: 'p1', name: '원영식', type: 'BATTER' }}
        profileType="BATTER"
        setProfileType={() => {}}
        hasBatterProfile
        hasPitcherProfile={false}
        hasWrapped={false}
        copied={false}
        onCopy={() => {}}
        onOpenWrapped={() => {}}
        setActiveView={() => {}}
        setSelectedPlayerId={() => {}}
        openCompareWithPlayer={() => {}}
        otherTeams={['야마하']}
        openTeamView={() => {}}
      />
    );
    const html = renderToStaticMarkup(<ProfileHeroCard {...heroProps({ moreOpen: true, moreMenu: menu })} />);
    expect(html).toContain('data-testid="profile-toolbar-more"');
    expect(html).toContain('이전 1팀');
    expect(html).not.toContain('내 카드 저장');
  });

  it('ProfileToolbar · ProfileView 소스에 카드 저장 버튼이 남아 있지 않다', () => {
    const toolbar = readFileSync('src/features/wonju/components/profile/ProfileToolbar.tsx', 'utf8');
    const hero = readFileSync('src/features/wonju/components/profile/ProfileHeroCard.tsx', 'utf8');
    const view = readFileSync('src/features/wonju/components/ProfileView.tsx', 'utf8');
    expect(toolbar).not.toContain('내 카드 저장');
    expect(toolbar).not.toContain('renderProfileShareCard');
    expect(hero).not.toContain('내 카드 저장');
    expect(view).not.toContain('ShareCardPreviewModal');
    expect(view).not.toContain('setPreviewCard');
  });
});

describe('③ 탭바 + 조회 기간 한 줄', () => {
  const props = {
    profileTab: 'summary' as const,
    setProfileTab: () => {},
    profilePeriod: '2026',
    setProfilePeriod: () => {},
    profileData: { uniqueYears: ['2026', '2025'] },
    selectedPlayer: { type: 'BATTER' },
    eraBasis: 7,
    setEraBasis: () => {}
  };

  it('탭(요약·스카우팅·시즌 기록)과 기간 선택(2026년)이 한 줄 바 안에 있다', () => {
    const html = renderToStaticMarkup(<ProfileTabBar {...props} />);
    expect(html).toContain('data-testid="profile-tab-bar"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('>요약<');
    expect(html).toContain('>스카우팅<');
    // 모바일은 '기록'(좁은 폭), sm 이상은 '시즌 기록' — 같은 탭 버튼 안에서 토글
    expect(html).toContain('<span class="hidden sm:inline">시즌 </span>기록');
    expect(html).toContain('2026년');
    expect(html).toContain('aria-label="조회 기간 선택"');
  });

  it('소스에 세로 쌓임(flex-col / flex-wrap)이 없다 · 바 안쪽 가로 스크롤만 허용', () => {
    const src = readFileSync('src/features/wonju/components/profile/ProfileTabBar.tsx', 'utf8');
    expect(src).not.toContain('flex-col');
    expect(src).not.toContain('flex-wrap');
    expect(src).toContain('overflow-x-auto');
    expect(src).toContain('sticky top-0 sm:top-[51px]');
  });
});

describe('④ 조회 기간 바텀시트 하단 패딩', () => {
  it('CustomSelectSheet 목록에 하단 고정 내비만큼 pb 를 둔다', () => {
    const src = readFileSync('src/features/wonju/components/CustomSelectSheet.tsx', 'utf8');
    expect(src).toContain('pb-[calc(6rem+env(safe-area-inset-bottom,0px))]');
  });
});
