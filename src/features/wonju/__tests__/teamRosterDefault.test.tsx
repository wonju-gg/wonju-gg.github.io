import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { findMyTeamDirectoryEntry, resolveDefaultTeam } from '../teamDefault';
import { TeamSelectGuide } from '../components/TeamSelectGuide';

// ── 2027-01-02 · 팀 전력 → 로스터 기본 팀 선택 UX ────────────────────────────
//   예전: 아무 선택이 없으면 디렉터리 정렬 첫 팀(`노블레스`)이 자동으로 열렸다.
//   이제: ① 직접 고른 팀(URL ?team= 포함) → ② ★ 내 팀 → ③ 내 팀 리그 1회 전환 → ④ 선택 안내 UI

const DIR_NORTH = [
  { team: '노블레스', league: '북원리그', players: 20 },
  { team: 'WOLVES', league: '북원리그', players: 22 },
  { team: '원주스타즈', league: '북원리그', players: 18 }
];
const DIR_WEST = [
  { team: '원주다저스', league: '영서리그', players: 16 },
  { team: '영서팬더스', league: '영서리그', players: 15 }
];
const WOLVES = { clubId: '3085', name: 'WOLVES', league: '북원' as const };
const WEST_TEAM = { clubId: '9001', name: '원주다저스', league: '영서' as const };

const base = {
  directory: DIR_NORTH,
  selectedTeam: '',
  myTeams: [] as (typeof WOLVES | typeof WEST_TEAM)[],
  yearReady: true,
  yearLeagues: { north: true, west: true },
  leagueTouched: false,
  currentLeague: '북원리그' as const,
  lastAutoSwitchKey: '',
  selectedTeamLeague: null as '북원리그' | '영서리그' | null
};

describe('① ★ 내 팀이 있으면 팀 전력 → 로스터에 내 팀이 바로 뜬다', () => {
  it('아무 선택이 없어도 내 팀(WOLVES)이 현재 목록에 있으면 activeTeam=WOLVES (my-team)', () => {
    const r = resolveDefaultTeam({ ...base, myTeams: [WOLVES] });
    expect(r.activeTeam).toBe('WOLVES');
    expect(r.source).toBe('my-team');
    expect(r.switchLeagueTo).toBeNull();
  });

  it('내 팀이 영서에 있고 현재 리그가 영서면 그 팀이 바로 뜬다', () => {
    const r = resolveDefaultTeam({
      ...base,
      directory: DIR_WEST,
      myTeams: [WOLVES, WEST_TEAM],
      currentLeague: '영서리그'
    });
    expect(r.activeTeam).toBe('원주다저스');
    expect(r.source).toBe('my-team');
  });

  it('내 팀이 영서에 있는데 기본 리그(북원)로 들어오면 영서로 딱 한 번 자동 전환한다', () => {
    const r = resolveDefaultTeam({ ...base, myTeams: [WEST_TEAM] });
    expect(r.activeTeam).toBe('');
    expect(r.switchLeagueTo).toBe('영서리그');
    expect(r.switchKey).toBe('my:원주다저스|영서리그');
  });

  it('같은 자동 전환을 이미 시도했으면 다시 요청하지 않는다 (무한 왕복 방지)', () => {
    const r = resolveDefaultTeam({
      ...base,
      myTeams: [WEST_TEAM],
      lastAutoSwitchKey: 'my:원주다저스|영서리그'
    });
    expect(r.switchLeagueTo).toBeNull();
    expect(r.activeTeam).toBe('');
  });

  it('그 해에 내 팀 리그 데이터가 없으면 자동 전환하지 않는다', () => {
    const r = resolveDefaultTeam({
      ...base,
      yearLeagues: { north: true, west: false },
      myTeams: [WEST_TEAM]
    });
    expect(r.switchLeagueTo).toBeNull();
    expect(r.activeTeam).toBe('');
  });
});

describe('② 내 팀이 없으면 임의의 첫 팀(노블레스)을 자동 선택하지 않고 선택 안내로 간다', () => {
  it('내 팀·명시 선택 모두 없으면 activeTeam="" (source none) — 노블레스 자동 선택 0', () => {
    const r = resolveDefaultTeam({ ...base, directory: DIR_NORTH });
    expect(r.activeTeam).toBe('');
    expect(r.source).toBe('none');
    expect(r.switchLeagueTo).toBeNull();
  });

  it('내 팀이 그 해 목록에 없는 팀이어도 노블레스 같은 임의 팀으로 대체하지 않는다', () => {
    const oldTeam = { clubId: '', name: '없어진팀', league: '북원' as const };
    const r = resolveDefaultTeam({ ...base, myTeams: [oldTeam] });
    expect(r.activeTeam).toBe('');
    expect(r.switchLeagueTo).toBeNull();
  });

  it('내 팀이 없고 사용자가 리그를 직접 영서로 바꾸면 — 영서 팀 목록으로 선택 안내 (노블레스 없음)', () => {
    const r = resolveDefaultTeam({
      ...base,
      directory: DIR_WEST,
      leagueTouched: true,
      currentLeague: '영서리그'
    });
    expect(r.activeTeam).toBe('');
    expect(r.switchLeagueTo).toBeNull();
  });
});

describe('③ 직접 고른 팀(URL ?team= 포함)은 최우선으로 유지된다', () => {
  it('selectedTeam=노블레스 이고 내 팀 WOLVES 가 있어도 직접 고른 노블레스가 유지된다', () => {
    const r = resolveDefaultTeam({ ...base, selectedTeam: '노블레스', myTeams: [WOLVES] });
    expect(r.activeTeam).toBe('노블레스');
    expect(r.source).toBe('selected');
  });

  it('드롭다운에서 다른 팀(원주스타즈)을 고르면 그 팀이 그대로 표시된다', () => {
    const r = resolveDefaultTeam({ ...base, selectedTeam: '원주스타즈', myTeams: [WOLVES] });
    expect(r.activeTeam).toBe('원주스타즈');
    expect(r.source).toBe('selected');
  });

  it('URL ?team= 으로 영서 팀이 명시되면(현재 북원 필터) 영서로 한 번 전환한다', () => {
    const r = resolveDefaultTeam({
      ...base,
      selectedTeam: '원주다저스',
      selectedTeamLeague: '영서리그'
    });
    expect(r.switchLeagueTo).toBe('영서리그');
    expect(r.switchKey).toBe('team:원주다저스|영서리그');
  });

  it('학연 전환(리그 토글)으로 고른 팀이 목록 밖이 되면 — 내 팀이 있으면 내 팀, 없으면 선택 안내', () => {
    // 영서로 직접 전환(leagueTouched)했고 고른 팀은 북원 소속 → 목록 밖
    const none = resolveDefaultTeam({
      ...base,
      directory: DIR_WEST,
      selectedTeam: '노블레스',
      leagueTouched: true,
      currentLeague: '영서리그'
    });
    expect(none.activeTeam).toBe('');
    expect(none.switchLeagueTo).toBeNull();

    const withWestMyTeam = resolveDefaultTeam({
      ...base,
      directory: DIR_WEST,
      selectedTeam: '노블레스',
      myTeams: [WOLVES, WEST_TEAM],
      leagueTouched: true,
      currentLeague: '영서리그'
    });
    expect(withWestMyTeam.activeTeam).toBe('원주다저스');
    expect(withWestMyTeam.source).toBe('my-team');
  });

  it('디렉터리가 비어 있으면(로딩 전) 아무것도 고르지 않는다', () => {
    const r = resolveDefaultTeam({ ...base, directory: [], myTeams: [WOLVES] });
    expect(r.activeTeam).toBe('');
  });

  it('findMyTeamDirectoryEntry — 같은 리그 내 팀만 정확히 찾는다', () => {
    expect(findMyTeamDirectoryEntry([WOLVES], DIR_NORTH)?.team).toBe('WOLVES');
    expect(findMyTeamDirectoryEntry([WOLVES], DIR_WEST)).toBeNull();
  });
});

describe('④ 팀 선택 안내 UI (TeamSelectGuide) — 임의 선택 없이 팀을 바로 고를 수 있다', () => {
  const render = (props: Partial<Parameters<typeof TeamSelectGuide>[0]> = {}) =>
    renderToStaticMarkup(
      <TeamSelectGuide
        directory={DIR_NORTH}
        activeYear="2026"
        leagueFilter="북원리그"
        emblemManifest={null}
        onSelectTeam={() => {}}
        {...props}
      />
    );

  it('안내 카드와 모든 팀 버튼(디렉터리 3팀)을 렌더하고, 미리 선택된 팀은 없다', () => {
    const html = render();
    expect(html).toContain('data-testid="team-select-empty"');
    expect(html.match(/data-testid="team-select-empty-option"/g)?.length).toBe(3);
    expect(html).toContain('노블레스');
    expect(html).toContain('WOLVES');
    expect(html).toContain('원주스타즈');
    expect(html).toContain('어느 팀의 로스터를 볼까요?');
    // 미리 선택된 팀(aria-pressed/aria-selected/data-selected) 없음
    expect(html).not.toMatch(/aria-pressed="true"|aria-selected="true"|data-selected="true"/);
  });

  it('★ 내 팀 선택 버튼은 onOpenMyTeams 가 있을 때만 보인다', () => {
    expect(render()).not.toContain('team-select-empty-myteam');
    const withButton = render({ onOpenMyTeams: () => {} });
    expect(withButton).toContain('data-testid="team-select-empty-myteam"');
    expect(withButton).toContain('★ 내 팀');
  });

  it('360px 2열 · 데스크톱 4열 그리드와 다크·골드 톤 클래스를 유지한다', () => {
    const html = render();
    expect(html).toContain('grid-cols-2 sm:grid-cols-3 lg:grid-cols-4');
    expect(html).toContain('bg-card');
    expect(html).toContain('border-gold/40');
  });

  it('소스 가드 — TeamView 는 더 이상 directory[0] 를 기본 팀으로 쓰지 않는다', () => {
    const view = readFileSync('src/features/wonju/components/TeamView.tsx', 'utf8');
    expect(view).not.toContain('directory[0]?.team');
    expect(view).toContain('resolveDefaultTeam');
    expect(view).toContain('<TeamSelectGuide');
    expect(view).toContain('onOpenMyTeams');
  });

  it('소스 가드 — TeamFilterBar 콤보박스는 고른 팀이 없으면 「팀 선택」만 보여 준다(첫 팀 미리 표시 금지)', () => {
    const bar = readFileSync('src/features/wonju/components/TeamFilterBar.tsx', 'utf8');
    expect(bar).not.toContain('directory[0]?.team');
    expect(bar).toContain("'팀 선택'");
  });

  it('소스 가드 — useWonjuPage 는 내 팀이 없을 때 빈 값을 유지한다 (노블레스 등 임의 팀 미주입)', () => {
    const hook = readFileSync('src/features/wonju/useWonjuPage.ts', 'utf8');
    expect(hook).not.toContain("'노블레스'");
    expect(hook).toContain('getMyTeams()[0]?.name');
  });
});
