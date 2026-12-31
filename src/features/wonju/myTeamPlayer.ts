// ============================================================================
// ★ 내 팀 — 팀별 '나(내 선수)' 선택 로컬 상태 · 저장소 헬퍼
//   · localStorage 키(wgg_my_team_players_v1)에 { [팀키]: MyTeamPlayer } 맵을 저장한다.
//   · 팀키 = 정규화 팀명(normalizeTeamKey) 우선, 없으면 club_id — 알림 맵(myTeamNotify)과 같은 규칙.
//   · 로그인 없음 · DB 변경 0 — 공개 로스터에서 고른 이름·등번호·공개 player_id 만 이 기기에 남긴다.
//   · 저장소가 막힌 환경(시크릿 모드 등)에서도 예외 없이 빈 맵으로 안전 동작한다.
//   · 선택이 바뀌면 커스텀 이벤트(wgg:my-team-players-changed)로 모든 탭/컴포넌트를 실시간 동기화한다.
// ============================================================================

import { useEffect, useState } from 'react';
import { normalizeTeamKey } from './schedule';
import { sameTeam, type MyTeam, type MyTeamLeague, type StorageLike } from './myTeams';
import type { RosterPlayer, RosterTeam } from './adminLineup';

export const MY_TEAM_PLAYERS_KEY = 'wgg_my_team_players_v1';
export const MY_TEAM_PLAYERS_EVENT = 'wgg:my-team-players-changed';

export interface MyTeamPlayer {
  /** 게임원 공개 player_id (프로필 직행용 · 모르면 생략) */
  playerId?: string;
  /** 로스터에 표시된 선수 이름 */
  name: string;
  /** 등번호(숫자 문자열 · 없으면 생략) */
  backNumber?: string;
  /** 선택 당시의 팀명 (정규화 저장 시 팀의 표준 이름으로 갱신) */
  teamName: string;
  /** 리그 표기 (북원 | 영서 | '') */
  league: MyTeamLeague;
}

export type MyTeamPlayerMap = Record<string, MyTeamPlayer>;

function getDefaultStorage(): StorageLike {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function cleanText(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
    .trim();
}

function normalizeLeague(value: unknown): MyTeamLeague {
  const s = String(value ?? '').trim();
  if (s.includes('영서')) return '영서';
  if (s.includes('북원')) return '북원';
  return '';
}

/** 팀별 내 선수 맵의 키 — 정규화 팀명 우선(없으면 club_id) · 알림 맵과 동일 규칙 */
export function myTeamPlayerKey(team: { clubId?: string; name?: string }): string {
  const norm = normalizeTeamKey(String(team?.name ?? ''));
  if (norm) return norm;
  return String(team?.clubId ?? '').trim();
}

/** 저장된 원문(객체) 하나를 MyTeamPlayer 로 정규화 — 이름이 없으면 null */
export function normalizeMyTeamPlayer(raw: unknown): MyTeamPlayer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = cleanText(r.name, 40);
  if (!name) return null;
  const out: MyTeamPlayer = {
    name,
    teamName: cleanText(r.teamName ?? r.team_name, 60),
    league: normalizeLeague(r.league)
  };
  const pid = cleanText(r.playerId ?? r.player_id, 64);
  if (pid) out.playerId = pid;
  const bn = cleanText(r.backNumber ?? r.back_number, 3);
  if (/^\d{1,3}$/.test(bn) && Number(bn) > 0) out.backNumber = bn;
  return out;
}

function notifyMyTeamPlayersChanged(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(MY_TEAM_PLAYERS_EVENT));
  } catch {
    // CustomEvent 를 만들 수 없는 환경에서는 조용히 무시
  }
}

/** 저장된 팀별 내 선수 맵(잘못된 JSON · 비객체 값은 버린다 · 저장소 차단 시 {}) */
export function getMyTeamPlayerMap(storage: StorageLike = getDefaultStorage()): MyTeamPlayerMap {
  if (!storage) return {};
  let raw: string | null = null;
  try {
    raw = storage.getItem(MY_TEAM_PLAYERS_KEY);
  } catch {
    return {};
  }
  if (raw === null) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: MyTeamPlayerMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const key = String(k || '').trim();
      if (!key) continue;
      const player = normalizeMyTeamPlayer(v);
      if (player) out[key] = player;
    }
    return out;
  } catch {
    return {};
  }
}

/** 한 팀의 내 선수(없으면 null) */
export function getMyTeamPlayer(
  team: { clubId?: string; name?: string },
  storage: StorageLike = getDefaultStorage()
): MyTeamPlayer | null {
  const key = myTeamPlayerKey(team);
  if (!key) return null;
  return getMyTeamPlayerMap(storage)[key] ?? null;
}

/** 맵 전체 저장(전체 교체) — 저장 후 커스텀 이벤트로 모든 화면을 동기화한다 */
export function setMyTeamPlayerMap(
  map: MyTeamPlayerMap,
  storage: StorageLike = getDefaultStorage()
): MyTeamPlayerMap {
  const clean: MyTeamPlayerMap = {};
  for (const [k, v] of Object.entries(map || {})) {
    const key = String(k || '').trim();
    if (!key) continue;
    const player = normalizeMyTeamPlayer(v);
    if (player) clean[key] = player;
  }
  try {
    if (storage) storage.setItem(MY_TEAM_PLAYERS_KEY, JSON.stringify(clean));
  } catch {
    // 시크릿 모드 · 저장소 차단 — 이번 세션 메모리 상태만 유지
  }
  notifyMyTeamPlayersChanged();
  return clean;
}

/**
 * `★ 내 팀` 저장 시 함께 반영 — 현재 선택된 팀들의 내 선수만 남기고 팀에서 빠진 항목은 지운다.
 * · teamName · league 는 팀의 표준 값으로 맞춘다.
 */
export function saveMyTeamPlayersForTeams(
  teams: MyTeam[],
  draft: MyTeamPlayerMap,
  storage: StorageLike = getDefaultStorage()
): MyTeamPlayerMap {
  const next: MyTeamPlayerMap = {};
  for (const team of teams || []) {
    const key = myTeamPlayerKey(team);
    if (!key) continue;
    const player = normalizeMyTeamPlayer(draft?.[key]);
    if (!player) continue;
    next[key] = {
      ...player,
      teamName: team.name || player.teamName,
      league: team.league || player.league
    };
  }
  return setMyTeamPlayerMap(next, storage);
}

/** 로스터 선수 1명 → 저장용 내 선수 (팀 표준 이름 · 리그로 채운다) */
export function toMyTeamPlayer(team: MyTeam, player: RosterPlayer): MyTeamPlayer {
  const out: MyTeamPlayer = {
    name: cleanText(player.name, 40),
    teamName: team.name,
    league: team.league
  };
  const pid = cleanText(player.playerId, 64);
  if (pid) out.playerId = pid;
  const bn = cleanText(player.backNumber, 3);
  if (/^\d{1,3}$/.test(bn) && Number(bn) > 0) out.backNumber = bn;
  return out;
}

/** 화면용 짧은 라벨 — `#17 원영식` (등번호 없으면 이름만) */
export function formatMyTeamPlayerChip(player: { backNumber?: string; name: string } | null | undefined): string {
  if (!player || !player.name) return '';
  return player.backNumber ? `#${player.backNumber} ${player.name}` : player.name;
}

/** ★ 내 팀으로 고른 팀의 실제 로스터 찾기 — 정규화 팀명(sameTeam) 일치 */
export function findRosterForTeam(
  rosters: RosterTeam[] | null | undefined,
  team: { clubId?: string; name?: string }
): RosterTeam | null {
  if (!Array.isArray(rosters)) return null;
  return rosters.find((r) => r && sameTeam({ name: r.name }, team)) ?? null;
}

// ── React 훅 ─────────────────────────────────────────────────────────────────

/** 저장된 팀별 내 선수 맵 구독 — 다른 컴포넌트/탭에서 저장하면 즉시 다시 읽는다 */
export function useMyTeamPlayers(): MyTeamPlayerMap {
  const [map, setMap] = useState<MyTeamPlayerMap>(() => getMyTeamPlayerMap());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setMap(getMyTeamPlayerMap());
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === MY_TEAM_PLAYERS_KEY) sync();
    };
    window.addEventListener(MY_TEAM_PLAYERS_EVENT, sync);
    window.addEventListener('storage', onStorage);
    sync();
    return () => {
      window.removeEventListener(MY_TEAM_PLAYERS_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return map;
}
