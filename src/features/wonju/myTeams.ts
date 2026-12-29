// ============================================================================
// ★ 내 팀 — 복수 선택(북원 + 영서 이중 등록 지원) 로컬 상태 · 저장소 헬퍼
//   · localStorage 키(wgg_my_teams_v1)에 선택한 팀 배열(JSON)을 저장한다.
//   · 로그인 없음 · 개인정보 0 — club_id(없으면 정규화 팀명) 기준으로 매칭한다.
//   · 저장소가 막힌 환경(시크릿 모드 등)에서도 예외 없이 빈 목록으로 안전 동작한다.
//   · 선택이 바뀌면 커스텀 이벤트(wgg:my-teams-changed)로 모든 탭/컴포넌트를 실시간 동기화한다.
// ============================================================================

import { useEffect, useState } from 'react';
import {
  compareGames,
  normalizeTeamKey,
  resolveEmblemSrc,
  todayKstIso,
  type EmblemManifest,
  type ScheduleGame
} from './schedule';

export const MY_TEAMS_KEY = 'wgg_my_teams_v1';
export const MY_TEAMS_EVENT = 'wgg:my-teams-changed';
/** 예전 일정 화면의 단일 '내 팀' 키 — 아직 새 키에 저장한 적 없는 사용자만 읽기 전용으로 이어받는다. */
export const LEGACY_MY_TEAM_KEY = 'wonju-gg-schedule-my-team';
/** 리그(북원 | 영서)마다 최대 1팀 — 총 최대 2팀(북원 1 + 영서 1) */
export const MY_TEAMS_MAX = 2;
export const MY_TEAMS_PER_LEAGUE_MAX = 1;

export type MyTeamLeague = '북원' | '영서' | '';

export interface MyTeam {
  /** 게임원 club_id (예: 3085). 모르면 빈 문자열 */
  clubId: string;
  /** 화면에 보여 주는 팀명 (예: WOLVES) */
  name: string;
  /** 리그 표기 (북원 | 영서 | 알 수 없음) */
  league: MyTeamLeague;
  /** 게임원 공식 로고 경로 (예: /emblems/3085.webp) — 선택 시점의 스냅샷 */
  src?: string;
}

export type StorageLike =
  | {
      getItem(key: string): string | null;
      setItem(key: string, value: string): void;
      removeItem?(key: string): void;
    }
  | null
  | undefined;

function getDefaultStorage(): StorageLike {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function normalizeLeague(value: unknown): MyTeamLeague {
  const s = String(value ?? '').trim();
  if (s.includes('영서')) return '영서';
  if (s.includes('북원')) return '북원';
  return '';
}

export function normalizeMyTeam(raw: unknown): MyTeam | null {
  if (typeof raw === 'string') {
    const name = raw.trim();
    return name ? { clubId: '', name, league: '' } : null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = String(r.name ?? r.team ?? '').trim();
  const clubId = String(r.clubId ?? r.club_id ?? r.club ?? '').trim();
  if (!name && !clubId) return null;
  const src = typeof r.src === 'string' && r.src.trim() ? r.src.trim() : undefined;
  const team: MyTeam = {
    clubId,
    name: name || clubId,
    league: normalizeLeague(r.league ?? r.leagueLabel ?? r.league_norm ?? r.div)
  };
  if (src) team.src = src;
  return team;
}

/** 두 팀이 같은 팀인지 — 양쪽 club_id가 있으면 club_id, 아니면 정규화 팀명으로 비교 */
export function sameTeam(
  a: { clubId?: string; name?: string },
  b: { clubId?: string; name?: string }
): boolean {
  const ac = String(a.clubId ?? '').trim();
  const bc = String(b.clubId ?? '').trim();
  if (ac && bc) return ac === bc;
  const an = normalizeTeamKey(a.name ?? '');
  const bn = normalizeTeamKey(b.name ?? '');
  return Boolean(an && bn && an === bn);
}

/**
 * 내 팀 목록 정규화 — 리그별 최대 1팀(북원 1 + 영서 1 = 총 최대 2팀).
 * · 같은 팀 중복은 버린다.
 * · 같은 리그에 2팀 이상이 들어 있으면 먼저 들어온 1팀만 남긴다(뒤의 선택이 자연스럽게 교체).
 */
export function normalizeMyTeams(raw: unknown): MyTeam[] {
  const arr = Array.isArray(raw) ? raw : [];
  const out: MyTeam[] = [];
  for (const item of arr) {
    const team = normalizeMyTeam(item);
    if (!team) continue;
    if (out.some((t) => sameTeam(t, team))) continue;
    if (team.league) {
      if (out.some((t) => t.league === team.league)) continue;
    } else if (out.some((t) => !t.league)) {
      continue;
    }
    out.push(team);
    if (out.length >= MY_TEAMS_MAX) break;
  }
  return out;
}

/**
 * 선택 목록에 팀 하나를 '선택'한 결과(순수 함수 · 리그당 1팀 규칙).
 * · 이미 선택된 팀을 다시 눌러도 그대로 유지한다(실수로 해제되지 않게 — 해제는 명시적 삭제 버튼으로만).
 * · 같은 리그의 다른 팀을 누르면 그 리그의 기존 팀을 새 팀으로 교체.
 * · 다른 리그 팀은 그대로 유지(북원 1 + 영서 1 = 2팀 동시 가능).
 */
export function pickMyTeamInList(current: MyTeam[], team: MyTeam): MyTeam[] {
  const next = normalizeMyTeam(team);
  if (!next) return normalizeMyTeams(current);
  const cur = normalizeMyTeams(current);
  if (isMyTeam(cur, next)) return cur;
  if (next.league) {
    // 같은 리그 기존 팀과 같은 자리에서 교체(표시 순서 유지) · 리그를 알 수 없는 옛 항목도 새 선택으로 정리
    const idx = cur.findIndex((t) => t.league === next.league || !t.league);
    if (idx >= 0) {
      const replaced = cur.slice();
      replaced.splice(idx, 1, next);
      return normalizeMyTeams(replaced);
    }
  }
  return normalizeMyTeams([...cur, next]);
}

/** 선택 목록에서 팀 하나를 제거한 결과(순수 함수) — 모달 하단 '삭제' 버튼 전용. */
export function removeMyTeamFromList(current: MyTeam[], team: MyTeam): MyTeam[] {
  const target = normalizeMyTeam(team);
  if (!target) return normalizeMyTeams(current);
  return normalizeMyTeams(current.filter((t) => !sameTeam(t, target)));
}

/**
 * 선택 목록에 팀 하나를 토글한 결과(순수 함수 · 리그당 1팀 규칙).
 * · 이미 선택된 팀을 다시 누르면 해제.
 * · 같은 리그의 다른 팀을 누르면 그 리그의 기존 팀을 새 팀으로 교체.
 * · 다른 리그 팀은 그대로 유지(북원 1 + 영서 1 = 2팀 동시 가능).
 */
export function toggleMyTeamInList(current: MyTeam[], team: MyTeam): MyTeam[] {
  const next = normalizeMyTeam(team);
  if (!next) return normalizeMyTeams(current);
  if (isMyTeam(current, next)) {
    return current.filter((t) => !sameTeam(t, next));
  }
  return pickMyTeamInList(current, next);
}

/** 선택 목록의 리그별 인원 수 (화면의 `선택됨 N팀 (북원 1 · 영서 1)` 표시용) */
export function countMyTeamsByLeague(teams: MyTeam[]): { total: number; bukwon: number; yeongseo: number } {
  let bukwon = 0;
  let yeongseo = 0;
  for (const t of teams) {
    if (t.league === '북원') bukwon += 1;
    else if (t.league === '영서') yeongseo += 1;
  }
  return { total: teams.length, bukwon, yeongseo };
}

function notifyMyTeamsChanged(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(MY_TEAMS_EVENT));
  } catch {
    // CustomEvent 를 만들 수 없는 환경(아주 오래된 브라우저)에서는 조용히 무시
  }
}

/**
 * 저장된 내 팀 목록.
 * · 새 키(wgg_my_teams_v1)가 있으면 그 내용만 사용한다(빈 배열도 '명시적으로 0팀').
 * · 새 키가 아예 없을 때만 옛 단일 '내 팀' 키를 1팀으로 이어받는다.
 * · 저장소 접근이 막히면 [] (예외 0).
 */
export function getMyTeams(storage: StorageLike = getDefaultStorage()): MyTeam[] {
  if (!storage) return [];
  let raw: string | null = null;
  try {
    raw = storage.getItem(MY_TEAMS_KEY);
  } catch {
    return [];
  }
  if (raw !== null) {
    try {
      return normalizeMyTeams(JSON.parse(raw));
    } catch {
      return [];
    }
  }
  try {
    const legacy = (storage.getItem(LEGACY_MY_TEAM_KEY) || '').trim();
    if (legacy) return [{ clubId: '', name: legacy, league: '' }];
  } catch {
    // ignore
  }
  return [];
}

/** 내 팀 목록 저장 — 정규화 후 localStorage 기록 · 커스텀 이벤트로 동기화. 저장이 막혀도 예외 없음. */
export function setMyTeams(teams: MyTeam[], storage: StorageLike = getDefaultStorage()): MyTeam[] {
  const next = normalizeMyTeams(teams);
  try {
    if (storage) storage.setItem(MY_TEAMS_KEY, JSON.stringify(next));
  } catch {
    // 시크릿 모드 · 저장소 차단 환경에서는 이번 세션 메모리 상태만 유지
  }
  notifyMyTeamsChanged();
  return next;
}

/**
 * 팀 하나를 선택/해제(토글)하고 바뀐 목록을 돌려준다.
 * · 리그당 1팀 — 같은 리그의 다른 팀을 고르면 기존 팀이 새 팀으로 교체된다.
 * · 북원 1팀 + 영서 1팀은 함께 유지된다(최대 2팀).
 */
export function toggleMyTeam(
  team: MyTeam,
  storage: StorageLike = getDefaultStorage()
): MyTeam[] {
  const current = getMyTeams(storage);
  return setMyTeams(toggleMyTeamInList(current, team), storage);
}

export function isMyTeam(
  teams: MyTeam[],
  target: { clubId?: string; name?: string }
): boolean {
  if (!teams.length) return false;
  return teams.some((t) => sameTeam(t, target));
}

/** 일정 경기가 내 팀(들)의 경기인지 */
export function isMyTeamGame(
  game: Pick<ScheduleGame, 'home' | 'away' | 'homeClubId' | 'awayClubId'>,
  teams: MyTeam[]
): boolean {
  if (!teams.length) return false;
  return teams.some(
    (t) =>
      sameTeam(t, { clubId: game.homeClubId ?? '', name: game.home }) ||
      sameTeam(t, { clubId: game.awayClubId ?? '', name: game.away })
  );
}

/** 내 팀(들) 각각의 다음 예정 경기 — 오늘(KST) 이후 · 예정 상태만 */
export function pickNextGameForTeam(
  games: ScheduleGame[],
  team: MyTeam,
  today: string = todayKstIso()
): ScheduleGame | null {
  const mine = games
    .filter((g) => g.status === 'scheduled' && g.date >= today && isMyTeamGame(g, [team]))
    .sort(compareGames);
  return mine[0] ?? null;
}

/**
 * 내 팀 여러 팀(최대 2팀 · 북원 1 + 영서 1) 중 가장 빠른 다음 예정 경기 하나.
 * · 홈 일정 진입 카드 요약용 — 날짜·시간이 같으면 먼저 선택한 팀을 쓴다.
 * · 모든 팀에 예정 경기가 없으면 null.
 */
export function pickNextGameForMyTeams(
  games: ScheduleGame[],
  teams: MyTeam[],
  today: string = todayKstIso()
): { team: MyTeam; game: ScheduleGame } | null {
  let best: { team: MyTeam; game: ScheduleGame } | null = null;
  for (const team of teams.slice(0, MY_TEAMS_MAX)) {
    const game = pickNextGameForTeam(games, team, today);
    if (!game) continue;
    if (!best || compareGames(game, best.game) < 0) best = { team, game };
  }
  return best;
}

// ── ★ 내 팀 선택 목록(실제 데이터 기반) ─────────────────────────────────────

export interface TeamChoice {
  clubId: string;
  name: string;
  league: '북원' | '영서';
  src: string | null;
  /** 공식 공격 순위(최신 시즌) — 없으면 0 */
  rank: number;
}

/**
 * 선택 모달의 팀 목록을 만든다.
 * 원천: team_rankings_official.json 의 최신 시즌 공식 팀 랭킹(북원/영서 32팀 · club_id 포함)
 *       + public/emblems/manifest.json 의 게임원 공식 로고 매핑.
 * 공식 랭킹을 못 불러오면 로고 매니페스트의 팀 목록으로 폴백한다.
 */
export function buildTeamChoices(officialRanks: unknown, manifest: EmblemManifest | null): TeamChoice[] {
  const out: TeamChoice[] = [];
  const seen = new Set<string>();
  const rows = (officialRanks as { offense?: unknown } | null)?.offense;
  if (Array.isArray(rows) && rows.length > 0) {
    let latest = 0;
    for (const r of rows as any[]) {
      const s = Number(r?.season);
      if (Number.isFinite(s) && s > latest) latest = s;
    }
    for (const r of rows as any[]) {
      if (Number(r?.season) !== latest) continue;
      const league = normalizeLeague(r?.league_norm ?? r?.league_label);
      if (league !== '북원' && league !== '영서') continue;
      const clubId = String(r?.club_id ?? '').trim();
      const name = String(r?.team ?? '').trim();
      if (!name) continue;
      const key = clubId || normalizeTeamKey(name);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        clubId,
        name,
        league,
        src: resolveEmblemSrc(manifest, name, clubId || undefined),
        rank: Number(r?.rank) || 0
      });
    }
  }
  if (out.length === 0 && manifest) {
    for (const c of Object.values(manifest.clubs)) {
      const name = c.names[0] || c.name || c.clubId;
      const key = c.clubId || normalizeTeamKey(name);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ clubId: c.clubId, name, league: '북원', src: c.src, rank: 0 });
    }
  }
  out.sort((a, b) => {
    if (a.league !== b.league) return a.league === '북원' ? -1 : 1;
    return (a.rank || 999) - (b.rank || 999) || a.name.localeCompare(b.name, 'ko');
  });
  return out;
}

export function toMyTeam(choice: TeamChoice): MyTeam {
  const team: MyTeam = { clubId: choice.clubId, name: choice.name, league: choice.league };
  if (choice.src) team.src = choice.src;
  return team;
}

// ── 홈 요약 카드용 팀 시즌 지표 ──────────────────────────────────────────────

export interface TeamSeasonStat {
  season: number;
  league: MyTeamLeague;
  /** 그 리그 총 팀 수 */
  leagueTeamCount: number;
  offenseRank: number | null;
  defenseRank: number | null;
  wins: number | null;
  losses: number | null;
  winPct: number | null;
  gamesTotal: number | null;
  teamOps: number | null;
  teamAvg: number | null;
  teamEra: number | null;
  teamWhip: number | null;
}

function findOfficialRow(rows: unknown, team: { clubId?: string; name?: string }, season: number): any | null {
  if (!Array.isArray(rows)) return null;
  return (
    (rows as any[]).find(
      (r) =>
        Number(r?.season) === season &&
        sameTeam(team, { clubId: String(r?.club_id ?? ''), name: String(r?.team ?? '') })
    ) || null
  );
}

/** 공식 팀 랭킹(team_rankings_official.json)에서 내 팀의 최신 시즌 순위·전적·핵심 지표를 뽑는다. */
export function pickTeamSeasonStats(
  officialRanks: unknown,
  team: { clubId?: string; name?: string; league?: string }
): TeamSeasonStat | null {
  const rankData = officialRanks as { offense?: unknown; defense?: unknown } | null;
  const off: any[] = Array.isArray(rankData?.offense) ? (rankData!.offense as any[]) : [];
  const def: any[] = Array.isArray(rankData?.defense) ? (rankData!.defense as any[]) : [];
  let season = 0;
  for (const r of [...off, ...def]) {
    if (
      sameTeam(team, { clubId: String(r?.club_id ?? ''), name: String(r?.team ?? '') }) &&
      Number(r?.season) > season
    ) {
      season = Number(r.season);
    }
  }
  if (!season) return null;
  const offRow = findOfficialRow(off, team, season);
  const defRow = findOfficialRow(def, team, season);
  const league = normalizeLeague(offRow?.league_norm ?? defRow?.league_norm ?? team.league);
  const sameLeague = (r: any) => !league || normalizeLeague(r?.league_norm ?? r?.league_label) === league;
  const leagueTeamCount =
    off.filter((r) => Number(r?.season) === season && sameLeague(r)).length ||
    def.filter((r) => Number(r?.season) === season && sameLeague(r)).length;

  const num = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const os = offRow?.stats || {};
  const ds = defRow?.stats || {};
  return {
    season,
    league,
    leagueTeamCount,
    offenseRank: num(offRow?.rank),
    defenseRank: num(defRow?.rank),
    wins: num(ds.w),
    losses: num(ds.l),
    winPct: num(ds.win_pct),
    gamesTotal: num(offRow?.games_total ?? defRow?.games_total),
    teamOps: num(os.ops),
    teamAvg: num(os.avg),
    teamEra: num(ds.era),
    teamWhip: num(ds.whip)
  };
}

// ── React 훅 ─────────────────────────────────────────────────────────────────

/** 내 팀 목록 구독 — 다른 컴포넌트/탭에서 저장하면 커스텀 이벤트로 즉시 다시 읽는다. */
export function useMyTeams(): MyTeam[] {
  const [teams, setTeams] = useState<MyTeam[]>(() => getMyTeams());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setTeams(getMyTeams());
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === MY_TEAMS_KEY || e.key === LEGACY_MY_TEAM_KEY) sync();
    };
    window.addEventListener(MY_TEAMS_EVENT, sync);
    window.addEventListener('storage', onStorage);
    sync();
    return () => {
      window.removeEventListener(MY_TEAMS_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return teams;
}
