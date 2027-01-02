// ============================================================================
// 팀 전력 → 로스터 기본 팀 선택 규칙 (2027-01-02)
//
//   예전에는 아무 선택이 없으면 디렉터리 정렬 첫 팀(노블레스)이 자동으로 열렸다.
//   이제는 아래 우선순위로만 팀을 고른다 — 임의의 팀을 절대 자동 선택하지 않는다.
//
//   ① URL ?team= · 드롭다운에서 직접 고른 팀 — 현재 연도·리그 목록에 있으면 그대로 유지
//   ② ★ 내 팀 — 현재 연도·리그 목록에 있는 첫 내 팀을 바로 노출
//   ③ 내 팀(또는 URL 로 명시한 팀)이 다른 리그 소속이면, 사용자가 리그를 직접 바꾼 게
//      아닐 때만 그 리그로 딱 한 번 전환 (그 해 데이터가 있을 때만)
//   ④ 아무것도 없으면 activeTeam='' — 화면은 팀 선택 안내 UI 를 보여준다
//
//   같은 자동 전환은 switchKey 로 한 번만 시도한다(데이터에 없는 내 팀 때문에
//   북원↔영서 를 왕복하는 무한 루프 방지).
// ============================================================================
import { sameTeam, type MyTeam } from './myTeams';

export type TeamLeagueFilter = '전체 리그' | '북원리그' | '영서리그';

export interface TeamDirectoryEntry {
  team: string;
  league: string;
  players: number;
}

export type MyTeamLike = Pick<MyTeam, 'name' | 'clubId' | 'league'>;

export type TeamDefaultSource = 'selected' | 'my-team' | 'none';

export interface TeamDefaultResult {
  /** 화면에 표시할 팀. '' 이면 아직 고른 팀이 없다는 뜻 → 선택 안내 UI */
  activeTeam: string;
  source: TeamDefaultSource;
  /** 자동으로 바꿔야 할 리그 필터 (없으면 null) */
  switchLeagueTo: '북원리그' | '영서리그' | null;
  /** 자동 전환 1회 제한용 키 */
  switchKey: string;
}

export interface TeamDefaultInput {
  directory: TeamDirectoryEntry[];
  /** URL ?team= · 사용자가 직접 고른 팀 (또는 내 팀에서 승계된 값) */
  selectedTeam: string;
  myTeams: MyTeamLike[];
  yearReady: boolean;
  yearLeagues: { north: boolean; west: boolean };
  /** 사용자가 리그 토글·?league= 로 리그를 직접 정했는지 */
  leagueTouched: boolean;
  /** 지금 보고 있는 리그 필터 (전체 리그면 null) */
  currentLeague: '북원리그' | '영서리그' | null;
  /** 이미 시도한 자동 전환 키 */
  lastAutoSwitchKey?: string;
  /** selectedTeam 이 현재 리그가 아닌 다른 리그 소속일 때 그 리그 (전체 디렉터리 기준) */
  selectedTeamLeague?: '북원리그' | '영서리그' | null;
}

const NONE: TeamDefaultResult = { activeTeam: '', source: 'none', switchLeagueTo: null, switchKey: '' };

/** 디렉터리에서 팀 이름(정확 일치 → 정규화 이름 일치)으로 항목을 찾는다 */
export function findDirectoryEntry(
  directory: TeamDirectoryEntry[],
  teamName: string
): TeamDirectoryEntry | null {
  if (!teamName) return null;
  const exact = directory.find((d) => d.team === teamName);
  if (exact) return exact;
  return directory.find((d) => sameTeam({ name: d.team }, { name: teamName })) || null;
}

/** ★ 내 팀 중 현재 디렉터리(연도·리그)에 실제로 있는 첫 팀 */
export function findMyTeamDirectoryEntry(
  myTeams: MyTeamLike[],
  directory: TeamDirectoryEntry[]
): TeamDirectoryEntry | null {
  for (const t of myTeams) {
    const hit = findDirectoryEntry(directory, t.name);
    if (hit) return hit;
  }
  return null;
}

function leagueAvailable(
  league: '북원리그' | '영서리그',
  yearLeagues: { north: boolean; west: boolean }
): boolean {
  return league === '북원리그' ? yearLeagues.north : yearLeagues.west;
}

export function resolveDefaultTeam(input: TeamDefaultInput): TeamDefaultResult {
  const {
    directory,
    selectedTeam,
    myTeams,
    yearReady,
    yearLeagues,
    leagueTouched,
    currentLeague,
    lastAutoSwitchKey = '',
    selectedTeamLeague = null
  } = input;

  if (directory.length === 0) return NONE;

  // ① 직접 고른 팀(URL ?team= 포함)이 현재 목록에 있으면 그대로 유지
  const selectedHit = findDirectoryEntry(directory, selectedTeam);
  if (selectedHit) {
    return { activeTeam: selectedHit.team, source: 'selected', switchLeagueTo: null, switchKey: '' };
  }

  // ② ★ 내 팀 중 현재 목록에 있는 첫 팀을 바로 노출
  const myHit = findMyTeamDirectoryEntry(myTeams, directory);
  if (myHit) {
    return { activeTeam: myHit.team, source: 'my-team', switchLeagueTo: null, switchKey: '' };
  }

  // ③ 다른 리그로 한 번 전환 — 사용자가 리그를 직접 고르지 않았을 때만
  if (!leagueTouched && yearReady) {
    const candidates: { league: '북원리그' | '영서리그'; key: string }[] = [];
    if (selectedTeam && selectedTeamLeague) {
      candidates.push({ league: selectedTeamLeague, key: `team:${selectedTeam}|${selectedTeamLeague}` });
    }
    for (const t of myTeams) {
      if (t.league === '북원') candidates.push({ league: '북원리그', key: `my:${t.name}|북원리그` });
      else if (t.league === '영서') candidates.push({ league: '영서리그', key: `my:${t.name}|영서리그` });
    }
    for (const c of candidates) {
      if (c.league === currentLeague) continue;
      if (!leagueAvailable(c.league, yearLeagues)) continue;
      if (lastAutoSwitchKey === c.key) continue;
      return { activeTeam: '', source: 'none', switchLeagueTo: c.league, switchKey: c.key };
    }
  }

  // ④ 선택할 팀이 아직 없음 → 임의 기본 팀 없이 선택 안내 UI
  return NONE;
}
