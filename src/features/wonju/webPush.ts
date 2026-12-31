// ============================================================================
// WONJU.GG — Web Push(경기 알림) 프런트 헬퍼
//   · 로그인 없음 · 개인정보 0 — 브라우저가 발급한 푸시 구독(endpoint · p256dh · auth)과
//     선택한 팀 ID 배열(team_ids = 알림 ON · all_team_ids = ★ 내 팀 전체 ON+OFF),
//     그리고 ★ 내 팀 로스터에서 고른 내 이름 라벨(player_labels: 팀 ID → `#17 원영식`)만
//     Supabase push_subscriptions 테이블에 저장한다.
//   · player_labels 는 관리자 텔레그램(notify-push-sub) `WOLVES(ON) > #17 원영식` 표시 전용 — 푸시 발송에는 쓰지 않는다.
//   · VAPID 공개키는 빌드 환경변수 VITE_VAPID_PUBLIC_KEY 에서 읽는다(비밀키는 절대 프런트에 없음).
//   · 키 미설정 · 미지원 브라우저 · iOS 홈 화면 미설치 환경에서는 에러 없이 안내 문구만 돌려준다.
//   · Service Worker(/sw.js)는 push · notificationclick 이벤트만 처리한다(캐시 가로채기 없음).
// ============================================================================

import { useEffect, useState } from 'react';
import { detectStandalone, isIOSDevice } from './installApp';
import { MY_TEAMS_KEY, type StorageLike } from './myTeams';

export const PUSH_ENABLED_KEY = 'wgg_push_enabled_v1';
export const PUSH_SW_PATH = '/sw.js';
export const PUSH_EVENT = 'wgg:push-changed';
export const PUSH_TABLE = 'push_subscriptions';
export const PUSH_RPC_UPSERT = 'push_sub_upsert';
export const PUSH_RPC_DELETE = 'push_sub_delete';

export type PushPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';
export type PushNoticeKind = 'ready' | 'enabled' | 'unsupported' | 'ios-install' | 'not-configured' | 'denied';
export type PushFailReason = 'unsupported' | 'ios-install' | 'not-configured' | 'denied' | 'subscribe-failed' | 'save-failed';

export const PUSH_NOTICE: Record<PushNoticeKind, string> = {
  ready: '매주 화·금 09:00 · 구장/시간/1·3루 안내',
  enabled: '선택한 팀 경기 알림이 켜져 있어요 (매주 화·금 09:00 · 일정 안내)',
  unsupported: '이 브라우저에서는 알림을 지원하지 않아요',
  'ios-install': '홈 화면에 추가 후 알림을 켤 수 있어요',
  'not-configured': '알림 서버 연결 준비 중 · 곧 오픈',
  denied: '알림 권한이 꺼져 있어요. 브라우저 설정에서 알림을 허용해 주세요'
};

export interface PushEnvSnapshot {
  supported: boolean;
  permission: PushPermissionState;
  iosNeedsInstall: boolean;
  vapidKey: string;
  enabledFlag: boolean;
  supabaseReady: boolean;
}

export interface PushSetupState {
  supported: boolean;
  configured: boolean;
  permission: PushPermissionState;
  iosNeedsInstall: boolean;
  /** 실제로 알림이 켜져 있는 상태(로컬 플래그 + 권한 허용 + 서버 설정 완료) */
  enabled: boolean;
  /** 지금 스위치를 켤 수 있는 상태인지 */
  canEnable: boolean;
  noticeKind: PushNoticeKind;
  notice: string;
}

/** 매주 화·금 09:00 발송(cron '0 0 * * 2,5') — 다가오는 주말(토 영서·일 북원) 내 팀 경기 '일정 안내'만(결과 알림 없음) */
export const PUSH_SEND_WEEKDAYS = [2, 5] as const; // 화요일 · 금요일
export const PUSH_SEND_TIME = '09:00';
export const PUSH_SCHEDULE_LABEL = '매주 화·금 09:00 · 구장/시간/1·3루 안내';

/**
 * 더그아웃 기준(확정) — 홈팀(말공) = 1루 · 원정팀(초공) = 3루.
 * 일정 카드 · 알림 문구 · 발송 템플릿이 모두 이 기준을 따른다.
 */
export const DUGOUT_LABEL = {
  home: '1루(홈)',
  away: '3루(원정)'
} as const;

export function dugoutLabel(side: 'home' | 'away'): string {
  return DUGOUT_LABEL[side];
}

const NOTICE_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** '2027-03-13' → '3월 13일 (토)' */
export function formatNoticeDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const utc = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${Number(m[2])}월 ${Number(m[3])}일 (${NOTICE_WEEKDAYS[utc.getUTCDay()]})`;
}

function formatNoticeStadium(stadium: string): string {
  return stadium.replace(/^태장(\d)구장$/, '태장 $1구장');
}

export interface ScheduleNoticeGame {
  id?: string;
  date: string;
  time: string;
  stadium: string;
  home: string;
  away: string;
  league?: '북원' | '영서' | string;
}

/**
 * 내 팀 경기 일정 알림 문구(순수 함수) — 결과 알림 없음 · 일정 안내만.
 * 예) title `⚾ 이번 주말 WOLVES 경기 일정` · body `3월 13일 (토) 09:00 · 태장 2구장 · 1루(홈) vs 노블레스`
 */
export function buildScheduleNotification(
  game: ScheduleNoticeGame,
  teamName: string
): { title: string; body: string; url: string; tag: string } {
  const team = String(teamName || '').trim();
  const home = String(game.home || '').trim();
  const away = String(game.away || '').trim();
  const isHome = team === home;
  const opponent = isHome ? away : home;
  const side: 'home' | 'away' = isHome ? 'home' : 'away';
  const body = `${formatNoticeDate(game.date)} ${game.time} · ${formatNoticeStadium(game.stadium)} · ${dugoutLabel(side)} vs ${opponent}`;
  return {
    title: `⚾ 이번 주말 ${team} 경기 일정`,
    body,
    url: `${getSiteBase()}?view=schedule`,
    tag: `wonju-gg-schedule-${game.id || game.date}-${team}`
  };
}

function getSiteBase(): string {
  return 'https://wonju-gg.github.io/';
}

export interface PushActionResult {
  ok: boolean;
  reason?: PushFailReason;
  notice: string;
  saved?: boolean;
  endpoint?: string;
}

export interface EnsurePushSubscriptionResult {
  ok: boolean;
  reason?: PushFailReason;
  notice: string;
  subscription?: PushSubscription;
}

function getDefaultStorage(): StorageLike {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// ── 환경 감지 ────────────────────────────────────────────────────────────────

export function isPushSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  );
}

export function getPushPermission(): PushPermissionState {
  if (!isPushSupported()) return 'unsupported';
  try {
    const p = Notification.permission;
    if (p === 'granted' || p === 'denied') return p;
    return 'default';
  } catch {
    return 'unsupported';
  }
}

export function getVapidPublicKey(): string {
  return String(import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim();
}

/** iOS 인데 홈 화면에 추가(PWA standalone)로 열린 상태가 아니면 Web Push 를 켤 수 없다. */
export function isIOSPushNeedsInstall(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const platform = (navigator as Navigator & { platform?: string }).platform || '';
  const touch = navigator.maxTouchPoints || 0;
  if (!isIOSDevice(ua, platform, touch)) return false;
  return !detectStandalone(typeof window !== 'undefined' ? window : undefined);
}

export function isPushEnabledLocally(storage: StorageLike = getDefaultStorage()): boolean {
  try {
    return storage?.getItem(PUSH_ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

function getSupabaseRestConfig(): { url: string; anonKey: string } | null {
  const url = String(import.meta.env.VITE_SUPABASE_URL ?? '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
  return url && anonKey ? { url, anonKey } : null;
}

export function detectPushEnv(): PushEnvSnapshot {
  return {
    supported: isPushSupported(),
    permission: getPushPermission(),
    iosNeedsInstall: isIOSPushNeedsInstall(),
    vapidKey: getVapidPublicKey(),
    enabledFlag: isPushEnabledLocally(),
    supabaseReady: getSupabaseRestConfig() !== null
  };
}

/** 환경 스냅샷 → 화면에 보여 줄 안내·가능 여부를 결정한다(순수 함수 · 테스트용). */
export function resolvePushSetup(env: PushEnvSnapshot): PushSetupState {
  const configured = Boolean(env.vapidKey && env.supabaseReady);
  const enabled =
    env.enabledFlag && env.permission === 'granted' && configured && !env.iosNeedsInstall;
  let noticeKind: PushNoticeKind;
  if (env.iosNeedsInstall) {
    noticeKind = 'ios-install';
  } else if (!env.supported) {
    noticeKind = 'unsupported';
  } else if (!configured) {
    noticeKind = 'not-configured';
  } else if (env.permission === 'denied') {
    noticeKind = 'denied';
  } else if (enabled) {
    noticeKind = 'enabled';
  } else {
    noticeKind = 'ready';
  }
  const canEnable =
    env.supported &&
    !env.iosNeedsInstall &&
    configured &&
    env.permission !== 'denied';
  return {
    supported: env.supported,
    configured,
    permission: env.permission,
    iosNeedsInstall: env.iosNeedsInstall,
    enabled,
    canEnable,
    noticeKind,
    notice: PUSH_NOTICE[noticeKind]
  };
}

export function getPushSetupState(override: Partial<PushEnvSnapshot> = {}): PushSetupState {
  return resolvePushSetup({ ...detectPushEnv(), ...override });
}

// ── VAPID 공개키 변환 ────────────────────────────────────────────────────────

/** base64url VAPID 공개키 → Uint8Array (applicationServerKey) */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

// ── 로컬 플래그 · 이벤트 ─────────────────────────────────────────────────────

function writeFlag(on: boolean, storage: StorageLike = getDefaultStorage()): void {
  try {
    if (!storage) return;
    if (on) storage.setItem(PUSH_ENABLED_KEY, '1');
    else storage.removeItem?.(PUSH_ENABLED_KEY);
  } catch {
    // 저장소 차단 환경 — 이번 세션은 구독 자체로 동작
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(PUSH_EVENT));
    } catch {
      // ignore
    }
  }
}

// ── Supabase 저장(anon 키 · RLS 로 insert/update/delete 만 허용) ──────────────

/** 선수 라벨 맵 — key = 팀 ID(clubId 문자열) · value = `#17 원영식` (등번호 없으면 `원영식`) */
export type PushPlayerLabels = Record<string, string>;

/** 텔레그램에 보낼 내 이름 라벨 최대 길이 · 팀 수(리그당 1팀) */
export const PUSH_PLAYER_LABEL_MAX_LEN = 40;
export const PUSH_PLAYER_LABEL_MAX_TEAMS = 2;

export interface PushUpsertPayload {
  p_endpoint: string;
  p_p256dh: string;
  p_auth: string;
  /** 알림 ON 팀 ID만 (푸시 발송 대상 — OFF 팀에 푸시 절대 안 감!) */
  p_team_ids: string[];
  /** ★ 내 팀 전체(ON+OFF) 팀 ID — 관리자 텔레그램(notify-push-sub) 표시용 · 최대 2개 · 중복 제거 */
  p_all_team_ids: string[];
  /** 팀 ID → 내 이름 라벨(예: `{ "3085": "#17 원영식" }`) — 관리자 텔레그램 `WOLVES(ON) > #17 원영식` 표시용 · 최대 2팀 · 40자 */
  p_player_labels: PushPlayerLabels;
}

/** 팀 ID 배열 정리 — 앞뒤 공백 제거 · 빈 값 버림 · 중복 제거 · 최대 2개(리그당 1팀) */
export function normalizePushTeamIds(teamIds: string[] | null | undefined): string[] {
  return [
    ...new Set(
      (teamIds || [])
        .map((t) => String(t || '').trim())
        .filter(Boolean)
    )
  ].slice(0, 2);
}

/**
 * 내 이름 라벨 맵 정리(순수) — 텔레그램 한 줄 표시용 문자열 방어.
 *   · 객체가 아니면 빈 맵 · 키(팀 ID)는 앞뒤 공백 제거 · teamIds(보통 p_all_team_ids)를 주면 그 팀 키만 남긴다
 *   · 값은 제어문자/개행 → 공백 · 연속 공백 1칸 · 앞뒤 공백 제거 · 최대 40자 · 빈 값 버림
 *   · 최대 2팀(PUSH_PLAYER_LABEL_MAX_TEAMS)까지만
 */
export function normalizePlayerLabels(
  labels: PushPlayerLabels | null | undefined,
  teamIds?: string[] | null
): PushPlayerLabels {
  const out: PushPlayerLabels = {};
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) return out;
  const allow = teamIds ? new Set(normalizePushTeamIds(teamIds)) : null;
  for (const [rawKey, rawVal] of Object.entries(labels)) {
    if (Object.keys(out).length >= PUSH_PLAYER_LABEL_MAX_TEAMS) break;
    const key = String(rawKey ?? '').trim();
    if (!key || Object.prototype.hasOwnProperty.call(out, key)) continue;
    if (allow && !allow.has(key)) continue;
    if (typeof rawVal !== 'string' && typeof rawVal !== 'number') continue;
    const value = String(rawVal ?? '')
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, PUSH_PLAYER_LABEL_MAX_LEN)
      .trim();
    if (!value) continue;
    out[key] = value;
  }
  return out;
}

/**
 * push_sub_upsert 요청 본문(순수).
 *   · `p_team_ids`     = 알림 ON 팀만(푸시 발송용 — send_web_push.py 가 읽는 컬럼)
 *   · `p_all_team_ids` = ★ 내 팀 전체(ON+OFF) — 관리자 텔레그램(notify-push-sub) 표시용
 *   · `p_player_labels` = 팀 ID → 내 이름 라벨(`#17 원영식`) — 관리자 텔레그램 `WOLVES(ON) > #17 원영식` 표시용
 *   · `allTeamIds` 를 안 넘기면(구 호출부) ON 팀을 그대로 전체로 본다 · ON 팀은 항상 all 에 포함된다.
 *   · `playerLabels` 는 등록 팀(p_all_team_ids) 키만 남긴다 — 팀만 고르고 이름 미선택이면 `{}` (텔레그램엔 `미선택`).
 */
export function buildPushUpsertPayload(
  sub: PushSubscription,
  teamIds: string[],
  allTeamIds?: string[],
  playerLabels?: PushPlayerLabels
): PushUpsertPayload {
  let json: { endpoint?: string; keys?: Record<string, string> } = {};
  try {
    json = (sub.toJSON ? sub.toJSON() : {}) as { endpoint?: string; keys?: Record<string, string> };
  } catch {
    json = {};
  }
  const endpoint = json.endpoint || sub.endpoint || '';
  const p_team_ids = normalizePushTeamIds(teamIds);
  // ON 팀이 먼저 · 전체(ON+OFF) 팀을 합쳐 중복 제거 · 최대 2개 (ON 팀은 어떤 경우에도 all 에 들어간다)
  const p_all_team_ids = normalizePushTeamIds([...p_team_ids, ...(allTeamIds || [])]);
  const p_player_labels = normalizePlayerLabels(playerLabels, p_all_team_ids);
  return {
    p_endpoint: endpoint,
    p_p256dh: json.keys?.p256dh ?? '',
    p_auth: json.keys?.auth ?? '',
    p_team_ids,
    p_all_team_ids,
    p_player_labels
  };
}

/**
 * 구 SQL 만 있는 환경 판별 — 새 선택 인자(p_player_labels · p_all_team_ids)를 함께 보내면
 * PostgREST 가 PGRST202(함수 오버로드 없음 · 보통 404)를 돌려준다.
 * 이때만 인자를 하나씩 줄여 6인자 → 5인자(p_all_team_ids 포함) → 4인자 레거시로 안전 폴백한다.
 */
export function isMissingUpsertOverload(status: number, bodyText: string): boolean {
  if (status === 404) return true;
  return /PGRST202/.test(String(bodyText || ''));
}

async function postUpsertRpc(
  cfg: { url: string; anonKey: string },
  payload: Record<string, unknown>
): Promise<Response> {
  return fetch(`${cfg.url}/rest/v1/rpc/${PUSH_RPC_UPSERT}`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${cfg.anonKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload),
    cache: 'no-store'
  });
}

/**
 * 구독 저장(익명 upsert) — 테이블에 대한 SELECT 권한 없이도 안전하게 동작하도록
 * Supabase SECURITY DEFINER RPC(push_sub_upsert)를 호출한다. (docs/web-push-supabase-setup.md)
 *   · 1차: 6인자(p_player_labels 포함)
 *   · PGRST202/404(구 SQL) → 2차: p_player_labels 만 뺀 5인자(p_all_team_ids 포함)
 *   · 다시 PGRST202/404      → 3차: p_all_team_ids 도 뺀 4인자 레거시
 *   · 그 밖의 오류(500 등)는 재시도 없이 실패로 끝낸다.
 */
async function saveSubscription(
  sub: PushSubscription,
  teamIds: string[],
  allTeamIds?: string[],
  playerLabels?: PushPlayerLabels
): Promise<boolean> {
  const cfg = getSupabaseRestConfig();
  if (!cfg) return false;
  try {
    const payload = buildPushUpsertPayload(sub, teamIds, allTeamIds, playerLabels);
    if (!payload.p_endpoint || !payload.p_p256dh || !payload.p_auth) return false;
    const { p_player_labels: _omitLabels, ...fiveArgs } = payload;
    const { p_all_team_ids: _omitAll, ...fourArgs } = fiveArgs;
    const attempts: Array<Record<string, unknown>> = [
      payload as unknown as Record<string, unknown>,
      fiveArgs as unknown as Record<string, unknown>,
      fourArgs as unknown as Record<string, unknown>
    ];
    for (let i = 0; i < attempts.length; i += 1) {
      const res = await postUpsertRpc(cfg, attempts[i]);
      if (res.ok) return true;
      let bodyText = '';
      try {
        bodyText = await res.text();
      } catch {
        bodyText = '';
      }
      // 함수 오버로드 없음(PGRST202/404)일 때만 인자를 줄여 다음 시도로 넘어간다
      if (!isMissingUpsertOverload(res.status, bodyText)) return false;
    }
    return false;
  } catch {
    return false;
  }
}

async function deleteSubscription(endpoint: string): Promise<void> {
  const cfg = getSupabaseRestConfig();
  if (!cfg || !endpoint) return;
  try {
    await fetch(`${cfg.url}/rest/v1/rpc/${PUSH_RPC_DELETE}`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ p_endpoint: endpoint }),
      cache: 'no-store'
    });
  } catch {
    // 서버 삭제 실패는 조용히 무시(브라우저 구독 해제는 그대로 진행)
  }
}

// ── 공개 API ─────────────────────────────────────────────────────────────────

/**
 * 브라우저 Web Push 구독(권한 요청 → /sw.js 등록 → PushManager.subscribe)만 보장하는 공용 흐름.
 * · push_subscriptions 테이블 · 로컬 알림 플래그에는 쓰지 않는다 — 팀 알림(`subscribeTeamPush`)과
 *   운영진 권한 신청 결과 알림(`OfficerApplyModal`)이 같은 권한·SW·VAPID 흐름을 재사용한다.
 * · 미지원 · iOS 홈 화면 미추가 · VAPID 미설정 · 권한 거부는 예외 없이 안내 결과로 반환한다.
 */
export async function ensurePushSubscription(
  vapidPublicKey: string = getVapidPublicKey()
): Promise<EnsurePushSubscriptionResult> {
  const env = detectPushEnv();
  const setup = resolvePushSetup({ ...env, vapidKey: vapidPublicKey });
  if (setup.iosNeedsInstall) {
    return { ok: false, reason: 'ios-install', notice: PUSH_NOTICE['ios-install'] };
  }
  if (!setup.supported) {
    return { ok: false, reason: 'unsupported', notice: PUSH_NOTICE.unsupported };
  }
  if (!vapidPublicKey) {
    return { ok: false, reason: 'not-configured', notice: PUSH_NOTICE['not-configured'] };
  }
  if (setup.permission === 'denied') {
    return { ok: false, reason: 'denied', notice: PUSH_NOTICE.denied };
  }
  let permission: PushPermissionState = setup.permission;
  if (permission !== 'granted') {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = 'denied';
    }
  }
  if (permission !== 'granted') {
    return { ok: false, reason: 'denied', notice: PUSH_NOTICE.denied };
  }
  try {
    const registration = await navigator.serviceWorker.register(PUSH_SW_PATH, { scope: '/' });
    await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource
      });
    }
    return { ok: true, notice: PUSH_NOTICE.enabled, subscription };
  } catch {
    return {
      ok: false,
      reason: 'subscribe-failed',
      notice: '알림을 켜지 못했어요. 잠시 후 다시 시도해 주세요'
    };
  }
}

/**
 * 선택한 팀(들)에 대해 Web Push 구독을 만들거나 갱신한다.
 * · teamIds = 알림 ON 팀(푸시 발송) · allTeamIds = ★ 내 팀 전체(ON+OFF) · playerLabels = 팀 ID → `#17 원영식`
 * · 미지원 · iOS 미설치 · VAPID/Supabase 미설정 · 권한 거부는 예외 없이 안내 결과로 반환한다.
 */
export async function subscribeTeamPush(
  teamIds: string[],
  allTeamIds?: string[],
  playerLabels?: PushPlayerLabels,
  vapidPublicKey: string = getVapidPublicKey()
): Promise<PushActionResult> {
  const env = detectPushEnv();
  const setup = resolvePushSetup({ ...env, vapidKey: vapidPublicKey });
  if (setup.iosNeedsInstall) {
    return { ok: false, reason: 'ios-install', notice: PUSH_NOTICE['ios-install'] };
  }
  if (!setup.supported) {
    return { ok: false, reason: 'unsupported', notice: PUSH_NOTICE.unsupported };
  }
  if (!vapidPublicKey || !env.supabaseReady) {
    return { ok: false, reason: 'not-configured', notice: PUSH_NOTICE['not-configured'] };
  }
  const ensured = await ensurePushSubscription(vapidPublicKey);
  if (!ensured.ok || !ensured.subscription) {
    return { ok: false, reason: ensured.reason, notice: ensured.notice };
  }
  try {
    const saved = await saveSubscription(ensured.subscription, teamIds, allTeamIds, playerLabels);
    if (!saved) {
      return {
        ok: false,
        saved: false,
        reason: 'save-failed',
        endpoint: ensured.subscription.endpoint,
        notice: '알림 서버 저장에 실패했어요. 잠시 후 다시 시도해 주세요'
      };
    }
    writeFlag(true);
    return {
      ok: true,
      saved: true,
      endpoint: ensured.subscription.endpoint,
      notice: PUSH_NOTICE.enabled
    };
  } catch {
    return {
      ok: false,
      reason: 'subscribe-failed',
      notice: '알림을 켜지 못했어요. 잠시 후 다시 시도해 주세요'
    };
  }
}

/** 브라우저 푸시 구독 해제 + 서버 행 삭제 · 로컬 플래그 끄기 */
export async function unsubscribePush(): Promise<boolean> {
  writeFlag(false);
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return true;
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) {
      const endpoint = subscription.endpoint;
      await deleteSubscription(endpoint);
      await subscription.unsubscribe();
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 이미 구독돼 있으면 team_ids(알림 ON) · all_team_ids(★ 내 팀 전체 ON+OFF) · player_labels(내 이름 라벨) 를
 * 새로 저장한다(구독이 없으면 false).
 * allTeamIds / playerLabels 를 안 넘기면(구 호출부) 기존과 똑같이 동작한다.
 */
export async function updatePushTeams(
  teamIds: string[],
  allTeamIds?: string[],
  playerLabels?: PushPlayerLabels
): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return false;
    return await saveSubscription(subscription, teamIds, allTeamIds, playerLabels);
  } catch {
    return false;
  }
}

/** 푸시 상태 구독 훅 — 토글/구독 변경 이벤트가 오면 다시 계산한다. */
export function usePushSetupState(): [PushSetupState, () => void] {
  const [state, setState] = useState<PushSetupState>(() => getPushSetupState());
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setState(getPushSetupState());
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === PUSH_ENABLED_KEY || e.key === MY_TEAMS_KEY) sync();
    };
    window.addEventListener(PUSH_EVENT, sync);
    window.addEventListener('storage', onStorage);
    sync();
    return () => {
      window.removeEventListener(PUSH_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return [state, () => setState(getPushSetupState())];
}

/** 안드로이드(갤럭시 등) 브라우저/웹앱 여부 — iOS·데스크톱·SSR에서는 false */
export function isAndroidDevice(userAgent?: string): boolean {
  const ua =
    userAgent !== undefined
      ? String(userAgent)
      : typeof navigator !== 'undefined'
        ? String(navigator.userAgent ?? '')
        : '';
  return /android/i.test(ua);
}

/**
 * 갤럭시·안드로이드 "팝업으로 표시" 3초 켜기 도우미 —
 * 서버를 거치지 않고 현재 기기 Service Worker로 즉시 테스트 알림 1통을 띄운다.
 * 사용자가 방금 뜬 알림을 1초 꾹 누르면 정확히 해당 채널의 설정 화면으로 직행할 수 있다.
 */
export async function sendLocalTestPushNotification(): Promise<{ ok: boolean; message: string }> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { ok: false, message: '이 기기에서는 테스트 알림을 보낼 수 없어요.' };
  }
  if (!isPushSupported()) {
    return { ok: false, message: PUSH_NOTICE.unsupported };
  }
  let permission = getPushPermission();
  if (permission === 'denied') {
    return { ok: false, message: PUSH_NOTICE.denied };
  }
  if (permission !== 'granted') {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = 'denied';
    }
  }
  if (permission !== 'granted') {
    return { ok: false, message: PUSH_NOTICE.denied };
  }
  try {
    let reg =
      (await navigator.serviceWorker.getRegistration('/')) ??
      (await navigator.serviceWorker.getRegistration());
    if (!reg) {
      reg = await navigator.serviceWorker.register(PUSH_SW_PATH, { scope: '/' });
    }
    const readyReg = (await navigator.serviceWorker.ready) || reg;
    const notifOpts: NotificationOptions & {
      renotify?: boolean;
      vibrate?: number[];
      timestamp?: number;
    } = {
      body: '이 알림을 1초 꾹 누르고 → [설정] → [팝업으로 표시]를 켜 주세요!',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: 'wgg-popup-test',
      renotify: true,
      silent: false,
      vibrate: [200, 100, 200],
      timestamp: Date.now(),
      data: { url: '/' }
    };
    await readyReg.showNotification('⚾ WONJU.GG 알림 테스트', notifOpts);
    return {
      ok: true,
      message: '테스트 알림을 보냈어요! 위 상단바의 알림을 1초 꾹 눌러 설정해 보세요.'
    };
  } catch {
    return { ok: false, message: '테스트 알림을 띄우지 못했어요. 잠시 후 다시 시도해 주세요.' };
  }
}

