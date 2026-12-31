// ============================================================================
// ★ 내 팀 — 팀별 알림 ON/OFF(독립 제어) 로컬 상태 · Web Push 동기화 플랜
//   · localStorage 키(wgg_my_teams_notify_v1)에 { [팀키]: boolean } 맵을 저장한다.
//   · 팀키 = 정규화 팀명(normalizeTeamKey) — club_id 가 나중에 채워져도 같은 키로 유지된다.
//   · 기존 사용자 승계: 저장값이 없는 팀은 전체 푸시 플래그(wgg_push_enabled_v1)가
//     켜져 있을 때만 기본 ON → 기존 구독자는 구독하던 팀 그대로 알림 ON.
//   · push_subscriptions.team_ids 에는 알림 ON 인 팀 ID(club_id 우선 · 없으면 팀명)만 넘긴다.
//       · 2팀 모두 ON → team_id 2개를 그대로 넘겨 send_web_push.py 가 1건으로 묶어 발송
//       · 모두 OFF   → 구독 해제(unsubscribePush) 흐름
//   · push_subscriptions.all_team_ids 에는 ★ 내 팀 전체(ON+OFF · 최대 2팀)를 함께 넘긴다 —
//       관리자 텔레그램(notify-push-sub)에 ON/OFF 등록 팀을 모두 표시하기 위해서(푸시 발송 대상은 team_ids 뿐).
//   · push_subscriptions.player_labels 에는 로스터에서 고른 내 이름(팀 ID → `#17 원영식`)을 넘긴다 —
//       관리자 텔레그램 `WOLVES(ON) > #17 원영식, 라인업(OFF) > 미선택` 표시 전용(고르지 않은 팀은 키 생략).
//   · send_web_push.py 수정 0 — 발송은 기존 team_ids 구조를 그대로 쓴다.
//   · 저장소가 막힌 환경에서도 예외 없이 기본값으로 안전 동작한다.
// ============================================================================

import { useEffect, useState } from 'react';
import { normalizeTeamKey } from './schedule';
import { MY_TEAMS_KEY, type MyTeam, type StorageLike } from './myTeams';
import { PUSH_ENABLED_KEY, isPushEnabledLocally, type PushPlayerLabels } from './webPush';
import { formatMyTeamPlayerChip, myTeamPlayerKey, type MyTeamPlayerMap } from './myTeamPlayer';

export const MY_TEAM_NOTIFY_KEY = 'wgg_my_teams_notify_v1';
export const MY_TEAM_NOTIFY_EVENT = 'wgg:my-teams-notify-changed';

export type TeamNotifyMap = Record<string, boolean>;

function getDefaultStorage(): StorageLike {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 알림 맵 키 — 정규화 팀명 우선(없으면 club_id). 팀에 club_id 가 나중에 채워져도 같은 키. */
export function teamNotifyKey(team: { clubId?: string; name?: string }): string {
  const norm = normalizeTeamKey(String(team?.name ?? ''));
  if (norm) return norm;
  return String(team?.clubId ?? '').trim();
}

/** push_subscriptions.team_ids 로 넘기는 팀 ID — 기존 규칙 그대로(club_id 우선 · 없으면 팀명). */
export function teamAlertId(team: { clubId?: string; name?: string }): string {
  const cid = String(team?.clubId ?? '').trim();
  return cid || String(team?.name ?? '').trim();
}

/** 저장된 팀별 알림 맵(잘못된 JSON · 비객체 · 비boolean 값은 버린다 · 저장소 차단 시 {}) */
export function getStoredNotifyMap(storage: StorageLike = getDefaultStorage()): TeamNotifyMap {
  if (!storage) return {};
  let raw: string | null = null;
  try {
    raw = storage.getItem(MY_TEAM_NOTIFY_KEY);
  } catch {
    return {};
  }
  if (raw === null) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: TeamNotifyMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const key = String(k || '').trim();
      if (key && typeof v === 'boolean') out[key] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function notifyChanged(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(MY_TEAM_NOTIFY_EVENT));
  } catch {
    // 아주 오래된 브라우저 — 조용히 무시
  }
}

/** 팀별 알림 맵 저장(전체 교체) — 저장 후 커스텀 이벤트로 모든 화면을 동기화한다. */
export function setTeamNotifyMap(
  map: TeamNotifyMap,
  storage: StorageLike = getDefaultStorage()
): TeamNotifyMap {
  const clean: TeamNotifyMap = {};
  for (const [k, v] of Object.entries(map || {})) {
    const key = String(k || '').trim();
    if (key && typeof v === 'boolean') clean[key] = v;
  }
  try {
    if (storage) storage.setItem(MY_TEAM_NOTIFY_KEY, JSON.stringify(clean));
  } catch {
    // 시크릿 모드 · 저장소 차단 — 이번 세션 메모리 상태만 유지
  }
  notifyChanged();
  return clean;
}

/**
 * 팀 알림 유효 상태(순수).
 * · 저장 맵에 이 팀 키가 있으면 그 값을 따른다(명시 OFF 포함).
 * · 없으면 pushEnabledFallback — 전체 푸시가 켜져 있던 기존 사용자만 기본 ON 승계.
 */
export function resolveTeamNotifyOn(
  team: { clubId?: string; name?: string },
  map: TeamNotifyMap,
  pushEnabledFallback: boolean = false
): boolean {
  const key = teamNotifyKey(team);
  if (key && Object.prototype.hasOwnProperty.call(map || {}, key)) return map[key] === true;
  return pushEnabledFallback;
}

/** 선택된 팀 전체의 유효 알림 맵(키 → boolean) — 저장값이 없으면 pushEnabledFallback 승계 */
export function buildEffectiveNotifyMap(
  teams: MyTeam[],
  stored: TeamNotifyMap,
  pushEnabledFallback: boolean = false
): TeamNotifyMap {
  const out: TeamNotifyMap = {};
  for (const t of teams || []) {
    const key = teamNotifyKey(t);
    if (!key) continue;
    out[key] = resolveTeamNotifyOn(t, stored || {}, pushEnabledFallback);
  }
  return out;
}

/**
 * 알림 ON 인 팀의 team_id 배열(push_subscriptions.team_ids 로 전달 · 최대 2 · 중복 제거).
 * @param map 유효 알림 맵(모든 팀 키가 채워진 맵) 또는 저장 맵
 * @param pushEnabledFallback 맵에 키가 없을 때 기본값(기본 false — 호출부가 명시 맵을 넘긴다)
 */
export function getAlertTeamIds(
  teams: MyTeam[],
  map: TeamNotifyMap,
  pushEnabledFallback: boolean = false
): string[] {
  const ids: string[] = [];
  for (const t of teams || []) {
    if (!resolveTeamNotifyOn(t, map || {}, pushEnabledFallback)) continue;
    const id = teamAlertId(t);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, 2);
}

/**
 * ★ 내 팀 전체(ON+OFF)의 team_id 배열(push_subscriptions.all_team_ids 로 전달 · 최대 2 · 중복 제거).
 * 알림 ON/OFF 와 무관하게 현재 등록된 팀 전부 — 푸시 발송에는 쓰이지 않는다(관리자 텔레그램 표시용).
 */
export function getAllTeamIds(teams: MyTeam[]): string[] {
  const ids: string[] = [];
  for (const t of teams || []) {
    const id = teamAlertId(t);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, 2);
}

/**
 * ★ 내 팀 로스터에서 고른 `내 이름`을 관리자 텔레그램용 라벨 맵으로 변환(순수).
 *   · key = team_ids 와 같은 규칙(teamAlertId — club_id 우선 · 없으면 팀명) · value = `#17 원영식`(등번호 없으면 이름만)
 *   · 알림 ON/OFF 와 무관하게 등록된 팀 전부 — 텔레그램엔 `WOLVES(ON) > #17 원영식`, `라인업(OFF) > 미선택` 처럼 보인다
 *   · 이름을 고르지 않은 팀은 키를 생략한다(= 텔레그램 `미선택`)
 */
export function getPlayerLabels(teams: MyTeam[], playerMap?: MyTeamPlayerMap): PushPlayerLabels {
  const out: PushPlayerLabels = {};
  if (!playerMap) return out;
  for (const t of teams || []) {
    const id = teamAlertId(t);
    if (!id || Object.prototype.hasOwnProperty.call(out, id)) continue;
    const picked = playerMap[myTeamPlayerKey(t)];
    const label = formatMyTeamPlayerChip(picked);
    if (label) out[id] = label;
  }
  return out;
}

export interface AlertSummary {
  count: number;
  ids: string[];
  label: string;
}

/**
 * 모달·홈에 보여 줄 한 줄 요약(순수).
 *   · 0팀  `알림 꺼짐`
 *   · 1팀  `알림 1팀: WOLVES`
 *   · 2팀  `알림 2팀: 북원·영서 1건으로 묶어 발송`
 */
export function describeAlertSummary(teams: MyTeam[], map: TeamNotifyMap): AlertSummary {
  const onTeams = (teams || []).filter((t) => resolveTeamNotifyOn(t, map || {}, false));
  const count = onTeams.length;
  const ids = onTeams.map(teamAlertId).filter(Boolean);
  let label: string;
  if (count === 0) {
    label = '알림 꺼짐';
  } else if (count === 1) {
    label = `알림 1팀: ${onTeams[0].name}`;
  } else {
    const leagues = new Set(onTeams.map((t) => t.league));
    if (leagues.has('북원') && leagues.has('영서')) {
      label = '알림 2팀: 북원·영서 1건으로 묶어 발송';
    } else {
      label = `알림 2팀: ${onTeams.map((t) => t.name).join(' · ')} 1건으로 묶어 발송`;
    }
  }
  return { count, ids, label };
}

// ── 저장(모달 · 홈 원탭 토글) → Web Push 동기화 플랜 ─────────────────────────

export type PushSyncAction = 'unsubscribe' | 'update' | 'subscribe' | 'none';

export interface PushSyncPlan {
  action: PushSyncAction;
  /** subscribe/update 시 push_subscriptions.team_ids 로 넘길 팀 ID(알림 ON 만 — 푸시 발송 대상) */
  teamIds: string[];
  /** subscribe/update 시 push_subscriptions.all_team_ids 로 넘길 ★ 내 팀 전체(ON+OFF) · 구독 해제/none 이면 생략 */
  allTeamIds?: string[];
  /** subscribe/update 시 push_subscriptions.player_labels 로 넘길 팀 ID → 내 이름 라벨(없으면 생략) */
  playerLabels?: PushPlayerLabels;
  /** 저장할 팀별 알림 맵(켤 수 없는 환경에서 ON 요청이 있으면 모두 OFF 로 정리) */
  notifyMap: TeamNotifyMap;
}

function allOffMap(map: TeamNotifyMap): TeamNotifyMap {
  const out: TeamNotifyMap = {};
  for (const key of Object.keys(map || {})) out[key] = false;
  return out;
}

/**
 * 팀별 notify 상태 + 현재 푸시 상태 → 해야 할 동기화 동작(순수).
 *   · 알림 ON 팀 있음 + 구독 중 → update(team_ids 만 교체)
 *   · 알림 ON 팀 있음 + 미구독 → subscribe(새 구독)
 *   · 모두 OFF + 구독 중 → unsubscribe(기존 안전 해제 흐름)
 *   · 모두 OFF + 미구독 → none(맵만 저장)
 *   · 켤 수 없는 환경(canEnable=false)에서 ON 요청 → 저장 맵을 모두 OFF 로 정리하고 none
 */
export function planPushSync(
  teams: MyTeam[],
  notifyMap: TeamNotifyMap,
  pushState: { enabled: boolean; canEnable: boolean },
  playerMap?: MyTeamPlayerMap
): PushSyncPlan {
  let map = { ...(notifyMap || {}) };
  let ids = getAlertTeamIds(teams, map, false);
  if (ids.length > 0 && !pushState.canEnable) {
    map = allOffMap(map);
    ids = [];
  }
  if (ids.length === 0) {
    return {
      action: pushState.enabled ? 'unsubscribe' : 'none',
      teamIds: [],
      notifyMap: map
    };
  }
  const playerLabels = getPlayerLabels(teams, playerMap);
  return {
    action: pushState.enabled ? 'update' : 'subscribe',
    teamIds: ids,
    // ON+OFF 전체 등록 팀 — 관리자 텔레그램(notify-push-sub)이 ON/OFF 를 함께 표시한다
    allTeamIds: getAllTeamIds(teams),
    // 팀 ID → 내 이름 라벨(고른 팀만) — 텔레그램 `WOLVES(ON) > #17 원영식`, 고르지 않으면 `미선택`
    playerLabels: Object.keys(playerLabels).length > 0 ? playerLabels : undefined,
    notifyMap: map
  };
}

export interface PushSyncDeps {
  /** teamIds = 알림 ON 만(푸시 발송) · allTeamIds = ★ 내 팀 전체(ON+OFF · 관리자 텔레그램 표시용) · playerLabels = 팀 ID → 내 이름 라벨 */
  subscribe(
    teamIds: string[],
    allTeamIds?: string[],
    playerLabels?: PushPlayerLabels
  ): Promise<{ ok: boolean; notice?: string }>;
  update(teamIds: string[], allTeamIds?: string[], playerLabels?: PushPlayerLabels): Promise<boolean>;
  unsubscribe(): Promise<boolean>;
  writeMap(map: TeamNotifyMap): void;
}

export interface PushSyncResult {
  ok: boolean;
  notice?: string;
}

/**
 * 동기화 플랜 실행. 성공했을 때만 팀별 알림 맵을 저장한다(실패 시 저장값 유지 → 화면이 실제 구독 상태와 어긋나지 않음).
 */
export async function applyPushSync(plan: PushSyncPlan, deps: PushSyncDeps): Promise<PushSyncResult> {
  if (plan.action === 'none') {
    deps.writeMap(plan.notifyMap);
    return { ok: true };
  }
  if (plan.action === 'unsubscribe') {
    const ok = await deps.unsubscribe();
    deps.writeMap(plan.notifyMap);
    return { ok };
  }
  // allTeamIds(ON+OFF 전체)는 있을 때만 두 번째 인자로 넘긴다(구 호출부 · 테스트 호환)
  const allTeamIds =
    plan.allTeamIds && plan.allTeamIds.length > 0 ? plan.allTeamIds : undefined;
  // playerLabels(내 이름 라벨)도 있을 때만 세 번째 인자로 넘긴다 — 없으면 기존과 똑같은 2인자 호출
  const playerLabels =
    plan.playerLabels && Object.keys(plan.playerLabels).length > 0 ? plan.playerLabels : undefined;
  const runUpdate = () =>
    playerLabels
      ? deps.update(plan.teamIds, allTeamIds, playerLabels)
      : allTeamIds
        ? deps.update(plan.teamIds, allTeamIds)
        : deps.update(plan.teamIds);
  const runSubscribe = () =>
    playerLabels
      ? deps.subscribe(plan.teamIds, allTeamIds, playerLabels)
      : allTeamIds
        ? deps.subscribe(plan.teamIds, allTeamIds)
        : deps.subscribe(plan.teamIds);
  if (plan.action === 'update') {
    const ok = await runUpdate();
    if (ok) {
      deps.writeMap(plan.notifyMap);
      return { ok: true };
    }
    const res = await runSubscribe();
    if (res.ok) {
      deps.writeMap(plan.notifyMap);
      return { ok: true, notice: res.notice };
    }
    return { ok: false, notice: res.notice };
  }
  const res = await runSubscribe();
  if (res.ok) {
    deps.writeMap(plan.notifyMap);
    return { ok: true, notice: res.notice };
  }
  return { ok: false, notice: res.notice };
}

// ── React 훅 ─────────────────────────────────────────────────────────────────

/** 저장된 팀별 알림 맵 구독 — 토글·다른 탭 저장 시 즉시 다시 읽는다. */
export function useTeamNotifyMap(): TeamNotifyMap {
  const [map, setMap] = useState<TeamNotifyMap>(() => getStoredNotifyMap());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setMap(getStoredNotifyMap());
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === MY_TEAM_NOTIFY_KEY || e.key === PUSH_ENABLED_KEY || e.key === MY_TEAMS_KEY) {
        sync();
      }
    };
    window.addEventListener(MY_TEAM_NOTIFY_EVENT, sync);
    window.addEventListener('storage', onStorage);
    sync();
    return () => {
      window.removeEventListener(MY_TEAM_NOTIFY_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return map;
}

/** 전체 푸시 플래그(기존 사용자 승계용 기본값) — 로컬 플래그가 켜져 있는지 */
export function isPushFlagOn(storage: StorageLike = getDefaultStorage()): boolean {
  return isPushEnabledLocally(storage);
}
