// ============================================================================
// 팀 운영진 오더지 · 팀원 영구 등록 · 개인화 발송 — Supabase 실연동 모듈
//   · 새 npm 패키지 0 — officerAuth.ts 와 동일하게 VITE_SUPABASE_URL + fetch 사용.
//   · 승인된 감독·총무·단장 동일 권한(RLS: is_approved_team_officer).
//   · 팀원은 카카오 로그인 후 초대 토큰으로 영구 등록(UNIQUE(team_id, player_id)).
//   · 비로그인 방문자에게는 네트워크 요청 0.
// ============================================================================

import { useEffect, useRef, useState } from 'react';
import {
  LINEUP_POSITIONS,
  LINEUP_POSITION_LABELS,
  LINEUP_SPOT_COUNT,
  formatLineupDateTime,
  type LineupPosition,
  type LineupSide,
  type RosterPlayer
} from './adminLineup';
import { sameTeam } from './myTeams';
import {
  OFFICER_SESSION_EVENT,
  buildKakaoLoginUrl,
  ensureFreshKakaoSession,
  loadKakaoSession,
  readCurrentPushSubscription,
  type KakaoSession
} from './officerAuth';
import { PUSH_EVENT } from './webPush';
import { reportClientIssue } from './analytics';

export type MemberPushSubscription = Record<string, unknown>;

// ── 상수 ────────────────────────────────────────────────────────────────────

export const TEAM_MEMBER_EVENT = 'wgg:team-member-changed';
export const PENDING_JOIN_TOKEN_KEY = 'wgg_pending_join_token_v1';
export const LINEUP_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TEAM_LINEUP_MESSAGES = {
  invalidToken: '만료되었거나 잘못된 초대 링크예요. 감독님께 새 링크를 요청해 주세요.',
  playerAlreadyTaken: '이미 다른 팀원이 등록한 선수예요. 본인이라면 감독님께 연결 해제를 요청해 주세요.',
  memberLimit: '팀 등록 인원 상한에 도달했어요.',
  loginRequired: '카카오 로그인을 먼저 해 주세요.',
  loginExpired: '카카오 로그인이 만료됐어요. 다시 로그인해 주세요.',
  forbidden: '이 팀의 승인된 운영진만 사용할 수 있어요.',
  network: '인터넷 연결을 확인하고 다시 시도해 주세요.',
  saveError: '저장하지 못했어요. 잠시 후 다시 시도해 주세요.',
  sendError: '발송하지 못했어요. 잠시 후 다시 시도해 주세요.'
} as const;

// ── 타입 ────────────────────────────────────────────────────────────────────

export type TeamLineupApiOptions = {
  baseUrl?: string;
  anonKey?: string;
  fetchImpl?: typeof fetch;
};

export type TeamInvitePreview = {
  valid: boolean;
  teamId: string;
  teamName: string;
};

export type TeamMemberRecord = {
  id: string;
  teamId: string;
  teamName: string;
  userId: string;
  playerId: string | null;
  playerName: string;
  backNumber: string | null;
  hasPush: boolean;
  joinedAt: string;
};

export type TeamInviteDetails = {
  valid: boolean;
  teamId: string;
  teamName: string;
  takenPlayerIds: string[];
  myMembership: TeamMemberRecord | null;
};

export type TeamInviteInfo = {
  teamId: string;
  teamName: string;
  inviteToken: string;
  rotatedAt: string;
};

export type TeamLineupSlot = {
  playerId: string | null;
  name: string;
  backNumber: string | null;
  position: LineupPosition | '';
};

export type TeamLineupRecord = {
  id: string;
  teamId: string;
  teamName: string;
  gameId: string | null;
  gameDate: string;
  gameTime: string;
  field: string;
  side: LineupSide | '';
  opponent: string;
  pitcherId: string | null;
  pitcherName: string;
  slots: TeamLineupSlot[];
  revised: boolean;
  status: 'draft' | 'sent';
  sentAt: string | null;
  updatedAt: string;
};

export type TeamLineupInput = {
  id?: string | null;
  teamId: string;
  teamName: string;
  gameId?: string | null;
  gameDate: string;
  gameTime: string;
  field: string;
  side: LineupSide | '';
  opponent: string;
  pitcherId?: string | null;
  pitcherName: string;
  slots: TeamLineupSlot[];
  revised?: boolean;
};

export type LineupSendOutcome = {
  ok: boolean;
  status: number;
  lineupId?: string;
  totalMembers?: number;
  pushReady?: number;
  sent?: number;
  failed?: number;
  cleaned?: number;
  waitSeconds?: number;
  message: string;
};

export type MemberLineupRole =
  | { kind: 'starter'; order: number; position: LineupPosition | '' }
  | { kind: 'pitcher' }
  | { kind: 'bench' };

// ── 환경 · 공통 헬퍼 ────────────────────────────────────────────────────────

function readEnv(key: 'VITE_SUPABASE_URL' | 'VITE_SUPABASE_ANON_KEY'): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return String(env?.[key] ?? '').trim();
  } catch {
    return '';
  }
}

function resolveBaseUrl(override?: string): string {
  const raw = String(override ?? readEnv('VITE_SUPABASE_URL')).trim();
  return raw.replace(/\/+$/, '');
}

function resolveAnonKey(override?: string): string {
  return String(override ?? readEnv('VITE_SUPABASE_ANON_KEY')).trim();
}

function resolveFetch(override?: typeof fetch): typeof fetch {
  return override ?? fetch;
}

export function dispatchTeamMemberChanged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(TEAM_MEMBER_EVENT));
  } catch {
    // ignore
  }
}

export function parseLineupParam(search: string | null | undefined): string | null {
  let raw = String(search ?? '').trim();
  if (!raw) return null;
  const qIdx = raw.indexOf('?');
  if (qIdx >= 0) raw = raw.slice(qIdx + 1);
  const hIdx = raw.indexOf('#');
  if (hIdx >= 0) raw = raw.slice(0, hIdx);
  if (!raw) return null;
  try {
    const val = (new URLSearchParams(raw).get('lineup') ?? '').trim();
    return LINEUP_UUID_PATTERN.test(val) ? val : null;
  } catch {
    return null;
  }
}

export function savePendingJoinToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = String(token ?? '').trim().toUpperCase();
    if (clean) window.sessionStorage.setItem(PENDING_JOIN_TOKEN_KEY, clean);
  } catch {
    // ignore
  }
}

export function peekPendingJoinToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = String(window.sessionStorage.getItem(PENDING_JOIN_TOKEN_KEY) ?? '').trim().toUpperCase();
    return val || null;
  } catch {
    return null;
  }
}

export function clearPendingJoinToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(PENDING_JOIN_TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function buildJoinKakaoLoginUrl(origin: string, token: string): string {
  const cleanOrigin = String(origin ?? '').replace(/\/+$/, '');
  const cleanToken = String(token ?? '').trim().toUpperCase();
  const redirectTo = cleanToken
    ? `${cleanOrigin}/?join=${encodeURIComponent(cleanToken)}`
    : `${cleanOrigin}/`;
  return buildKakaoLoginUrl({ origin: cleanOrigin, redirectTo });
}

// ── 순수 오더지 도우미 (현장 출석순 · 개인 매칭 · 단톡방 공유문) ──────────────

export function createEmptyTeamLineupSlots(): TeamLineupSlot[] {
  return Array.from({ length: LINEUP_SPOT_COUNT }, () => ({
    playerId: null,
    name: '',
    backNumber: null,
    position: ''
  }));
}

function isLineupPos(value: unknown): value is LineupPosition {
  return typeof value === 'string' && (LINEUP_POSITIONS as readonly string[]).includes(value);
}

export function normalizeTeamLineupSlots(raw: unknown): TeamLineupSlot[] {
  const arr = Array.isArray(raw) ? raw : [];
  return Array.from({ length: LINEUP_SPOT_COUNT }, (_, i) => {
    const s = arr[i];
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      return { playerId: null, name: '', backNumber: null, position: '' };
    }
    const r = s as Record<string, unknown>;
    const pid = String(r.player_id ?? r.playerId ?? '').trim();
    const back = String(r.back_number ?? r.backNumber ?? '').trim();
    return {
      playerId: pid || null,
      name: String(r.name ?? '').trim().slice(0, 30),
      backNumber: /^\d{1,3}$/.test(back) ? back : null,
      position: isLineupPos(r.position) ? r.position : ''
    };
  });
}

function sameRosterSlot(slot: TeamLineupSlot, player: Pick<RosterPlayer, 'playerId' | 'name'>): boolean {
  const sp = (slot.playerId ?? '').trim();
  const pp = (player.playerId ?? '').trim();
  if (sp && pp) return sp === pp;
  return Boolean(slot.name.trim()) && slot.name.trim() === player.name.trim();
}

/**
 * 현장 도착순(선착순) 원탭 채우기 —
 *   · 이미 타순에 들어있는 선수를 다시 탭하면 제거하고 뒷 타순을 앞으로 당긴다.
 *   · 없는 선수를 탭하면 비어있는 첫 번째 타순(1~9번)에 자동 배치한다.
 *   · 9명이 이미 꽉 찼으면 변경 없이 그대로 반환.
 */
export function applyAttendanceTap(
  slots: readonly TeamLineupSlot[],
  player: Pick<RosterPlayer, 'playerId' | 'name' | 'backNumber'>
): TeamLineupSlot[] {
  const next = slots.map((s) => ({ ...s }));
  const existingIdx = next.findIndex((s) => sameRosterSlot(s, player));
  if (existingIdx >= 0) {
    // 제거 후 뒤 타순 당겨 빈칸을 맨 뒤로
    const compacted = next.filter((_, i) => i !== existingIdx);
    while (compacted.length < LINEUP_SPOT_COUNT) {
      compacted.push({ playerId: null, name: '', backNumber: null, position: '' });
    }
    return compacted.slice(0, LINEUP_SPOT_COUNT);
  }
  const emptyIdx = next.findIndex((s) => !s.name.trim());
  if (emptyIdx < 0) return next;
  next[emptyIdx] = {
    playerId: player.playerId ? String(player.playerId).trim() : null,
    name: player.name.trim().slice(0, 30),
    backNumber: player.backNumber ?? null,
    position: next[emptyIdx].position || ''
  };
  return next;
}

/** 팀원 개인 기준 내 자리 계산 — player_id 우선, 신입(player_id 없음)만 이름 폴백 */
export function findMemberLineupRole(
  lineup: Pick<TeamLineupRecord, 'slots' | 'pitcherId' | 'pitcherName'>,
  member: Pick<TeamMemberRecord, 'playerId' | 'playerName'>
): MemberLineupRole {
  const mPid = (member.playerId ?? '').trim();
  const mName = (member.playerName ?? '').trim();

  let idx = -1;
  if (mPid) {
    idx = lineup.slots.findIndex((s) => (s.playerId ?? '').trim() === mPid);
  }
  if (idx < 0 && mName) {
    idx = lineup.slots.findIndex((s) => {
      const sPid = (s.playerId ?? '').trim();
      if (mPid && sPid && mPid !== sPid) return false;
      return s.name.trim() === mName;
    });
  }
  if (idx >= 0) {
    return { kind: 'starter', order: idx + 1, position: lineup.slots[idx].position };
  }

  const pPid = (lineup.pitcherId ?? '').trim();
  const pName = (lineup.pitcherName ?? '').trim();
  const isPitcher =
    (Boolean(mPid) && Boolean(pPid) && mPid === pPid) ||
    (Boolean(mName) && Boolean(pName) && (!mPid || !pPid) && mName === pName);

  if (isPitcher) return { kind: 'pitcher' };
  return { kind: 'bench' };
}

/** 카톡 단톡방 1탭 공유용 깔끔한 오더지 텍스트 */
export function formatTeamLineupShareText(
  lineup: Pick<
    TeamLineupRecord,
    'teamName' | 'gameDate' | 'gameTime' | 'field' | 'side' | 'opponent' | 'pitcherName' | 'slots' | 'revised'
  >
): string {
  const head = `${lineup.revised ? '[수정] ' : ''}⚾ ${lineup.teamName} 선발 오더지`;
  const when = formatLineupDateTime(lineup.gameDate, lineup.gameTime);
  const metaParts = [when, lineup.field || '구장 미정', lineup.side || ''].filter(Boolean);
  const vsLine = lineup.opponent ? `상대: ${lineup.opponent}` : '';
  const slotLines = lineup.slots.map((s, i) => {
    const num = s.backNumber ? ` #${s.backNumber}` : '';
    const pos = s.position ? `${s.position} · ` : '';
    if (!s.name) return `${i + 1}번 · 미정`;
    return `${i + 1}번 ${pos}${s.name}${num}`;
  });
  return [
    head,
    metaParts.join(' · '),
    ...(vsLine ? [vsLine] : []),
    '',
    `선발 P · ${lineup.pitcherName || '미정'}`,
    ...slotLines
  ].join('\n');
}

export function describeMemberRoleLabel(role: MemberLineupRole): string {
  if (role.kind === 'starter') {
    const pos = role.position ? LINEUP_POSITION_LABELS[role.position] : '포지션 미정';
    return `${role.order}번 타자 · ${pos}`;
  }
  if (role.kind === 'pitcher') return '선발 투수(P)';
  return '대기 명단';
}

export type SelectableLineupPlayer = RosterPlayer & {
  /** 공식 로스터에 없어 초대 링크에서 직접 이름 입력으로 가입한 신입 팀원 */
  isRookieMember?: boolean;
};

/**
 * 공식 로스터 + 팀 초대 링크로 가입한 신입 팀원(로스터 미등재)을 합쳐 오더지 선택 목록 생성.
 * · 공식 선수는 playerId 우선 유지 · 중복 이름/ID는 제외하고 신입만 뒤에 붙인다.
 */
export function mergeRosterWithMembers(
  rosterPlayers: readonly RosterPlayer[],
  members: readonly Pick<TeamMemberRecord, 'playerId' | 'playerName' | 'backNumber'>[]
): SelectableLineupPlayer[] {
  const base: SelectableLineupPlayer[] = rosterPlayers.map((p) => ({ ...p }));
  const seenIds = new Set(
    base.map((p) => (p.playerId ?? '').trim()).filter(Boolean)
  );
  const seenNames = new Set(
    base.map((p) => p.name.replace(/\s+/g, '').toLowerCase()).filter(Boolean)
  );

  for (const m of members) {
    const pid = (m.playerId ?? '').trim();
    const cleanName = m.playerName.trim();
    const nameKey = cleanName.replace(/\s+/g, '').toLowerCase();
    if (!cleanName) continue;
    if (pid && seenIds.has(pid)) continue;
    if (!pid && seenNames.has(nameKey)) continue;
    if (pid) seenIds.add(pid);
    seenNames.add(nameKey);
    base.push({
      playerId: pid || undefined,
      name: cleanName,
      backNumber: m.backNumber ?? null,
      pitcher: false,
      isRookieMember: !pid
    });
  }
  return base;
}

// ── 정규화 ──────────────────────────────────────────────────────────────────

function normalizeMemberRow(raw: unknown): TeamMemberRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id ?? '').trim();
  const teamId = String(r.team_id ?? r.teamId ?? '').trim();
  const teamName = String(r.team_name ?? r.teamName ?? '').trim();
  const playerName = String(r.player_name ?? r.playerName ?? '').trim();
  if (!id || !teamId || !playerName) return null;
  const pid = String(r.player_id ?? r.playerId ?? '').trim();
  const back = String(r.back_number ?? r.backNumber ?? '').trim();
  const hasPush =
    typeof r.has_push === 'boolean'
      ? r.has_push
      : Boolean(r.push_subscription && typeof r.push_subscription === 'object');
  return {
    id,
    teamId,
    teamName,
    userId: String(r.user_id ?? r.userId ?? '').trim(),
    playerId: pid || null,
    playerName,
    backNumber: /^\d{1,3}$/.test(back) ? back : null,
    hasPush,
    joinedAt: String(r.joined_at ?? r.joinedAt ?? '').trim()
  };
}

function normalizeLineupRow(raw: unknown): TeamLineupRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id ?? '').trim();
  const teamId = String(r.team_id ?? '').trim();
  if (!id || !teamId) return null;
  const rawSide = String(r.side ?? '').trim();
  const side: LineupSide | '' = rawSide === '1루(홈)' || rawSide === '3루(원정)' ? rawSide : '';
  return {
    id,
    teamId,
    teamName: String(r.team_name ?? '').trim(),
    gameId: String(r.game_id ?? '').trim() || null,
    gameDate: String(r.game_date ?? '').trim(),
    gameTime: String(r.game_time ?? '').trim() || '10:00',
    field: String(r.field ?? '').trim() || '태장 2구장',
    side,
    opponent: String(r.opponent ?? '').trim(),
    pitcherId: String(r.pitcher_id ?? '').trim() || null,
    pitcherName: String(r.pitcher_name ?? '').trim(),
    slots: normalizeTeamLineupSlots(r.slots),
    revised: r.revised === true,
    status: r.status === 'sent' ? 'sent' : 'draft',
    sentAt: String(r.sent_at ?? '').trim() || null,
    updatedAt: String(r.updated_at ?? '').trim()
  };
}

// ── REST / RPC 호출 ─────────────────────────────────────────────────────────

function authHeaders(anon: string, accessToken?: string): Record<string, string> {
  return {
    apikey: anon,
    Authorization: `Bearer ${accessToken || anon}`,
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };
}

/** 로그인 전 초대 링크 미리보기 (팀명만 반환) */
export async function fetchInvitePreview(
  token: string,
  options: TeamLineupApiOptions = {}
): Promise<TeamInvitePreview> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon) return { valid: false, teamId: '', teamName: '' };
  try {
    const res = await resolveFetch(options.fetchImpl)(
      `${base}/rest/v1/rpc/resolve_team_invite_preview`,
      {
        method: 'POST',
        headers: authHeaders(anon),
        body: JSON.stringify({ p_token: String(token ?? '').trim().toUpperCase() })
      }
    );
    if (!res.ok) return { valid: false, teamId: '', teamName: '' };
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || data.valid !== true) return { valid: false, teamId: '', teamName: '' };
    return {
      valid: true,
      teamId: String(data.team_id ?? '').trim(),
      teamName: String(data.team_name ?? '').trim()
    };
  } catch {
    return { valid: false, teamId: '', teamName: '' };
  }
}

/** 로그인 후 초대 상세 조회 (선점된 player_id 목록 + 내 기존 등록 정보) */
export async function fetchInviteDetails(
  session: KakaoSession,
  token: string,
  options: TeamLineupApiOptions = {}
): Promise<{ ok: true; details: TeamInviteDetails } | { ok: false; status: number; message: string }> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon) return { ok: false, status: 0, message: TEAM_LINEUP_MESSAGES.network };
  try {
    const res = await resolveFetch(options.fetchImpl)(
      `${base}/rest/v1/rpc/resolve_team_invite_details`,
      {
        method: 'POST',
        headers: authHeaders(anon, session.accessToken),
        body: JSON.stringify({ p_token: String(token ?? '').trim().toUpperCase() })
      }
    );
    if (res.status === 401) {
      return { ok: false, status: 401, message: TEAM_LINEUP_MESSAGES.loginExpired };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, message: TEAM_LINEUP_MESSAGES.invalidToken };
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || data.valid !== true) {
      return {
        ok: true,
        details: { valid: false, teamId: '', teamName: '', takenPlayerIds: [], myMembership: null }
      };
    }
    const taken = Array.isArray(data.taken_player_ids)
      ? data.taken_player_ids.map((x) => String(x ?? '').trim()).filter(Boolean)
      : [];
    return {
      ok: true,
      details: {
        valid: true,
        teamId: String(data.team_id ?? '').trim(),
        teamName: String(data.team_name ?? '').trim(),
        takenPlayerIds: taken,
        myMembership: normalizeMemberRow(data.my_membership)
      }
    };
  } catch {
    return { ok: false, status: 0, message: TEAM_LINEUP_MESSAGES.network };
  }
}

/** 초대 토큰으로 팀원 영구 등록 (동명이인 player_id 분리 + 선점 차단) */
export async function joinTeamByInvite(
  session: KakaoSession,
  input: {
    token: string;
    playerId?: string | null;
    playerName: string;
    backNumber?: string | null;
    pushSubscription?: MemberPushSubscription | null;
  },
  options: TeamLineupApiOptions = {}
): Promise<{ ok: true; member: TeamMemberRecord } | { ok: false; code: string; message: string }> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon) {
    return { ok: false, code: 'network', message: TEAM_LINEUP_MESSAGES.network };
  }
  try {
    const res = await resolveFetch(options.fetchImpl)(`${base}/rest/v1/rpc/join_team_by_invite`, {
      method: 'POST',
      headers: authHeaders(anon, session.accessToken),
      body: JSON.stringify({
        p_token: String(input.token ?? '').trim().toUpperCase(),
        p_player_id: input.playerId ? String(input.playerId).trim() : null,
        p_player_name: String(input.playerName ?? '').trim().slice(0, 30),
        p_back_number: input.backNumber ? String(input.backNumber).trim() : null,
        p_push_subscription: input.pushSubscription ?? null
      })
    });
    const data = await res.json().catch(() => null);
    if (res.ok) {
      const member = normalizeMemberRow(data);
      if (member) {
        dispatchTeamMemberChanged();
        return { ok: true, member };
      }
    }
    const errMsg =
      data && typeof data === 'object' ? String((data as Record<string, unknown>).message ?? '') : '';
    if (res.status === 401) {
      return { ok: false, code: 'unauthorized', message: TEAM_LINEUP_MESSAGES.loginExpired };
    }
    if (errMsg.includes('PLAYER_ALREADY_TAKEN') || errMsg.includes('23505')) {
      return { ok: false, code: 'taken', message: TEAM_LINEUP_MESSAGES.playerAlreadyTaken };
    }
    if (errMsg.includes('INVALID_TOKEN')) {
      return { ok: false, code: 'invalid_token', message: TEAM_LINEUP_MESSAGES.invalidToken };
    }
    if (errMsg.includes('TEAM_MEMBER_LIMIT_REACHED')) {
      return { ok: false, code: 'limit', message: TEAM_LINEUP_MESSAGES.memberLimit };
    }
    return { ok: false, code: 'error', message: TEAM_LINEUP_MESSAGES.saveError };
  } catch {
    return { ok: false, code: 'network', message: TEAM_LINEUP_MESSAGES.network };
  }
}

/** 내 팀원 레코드에 Web Push 구독 연결/해제 */
export async function updateMyMemberPush(
  session: KakaoSession,
  teamId: string,
  pushSubscription: MemberPushSubscription | null,
  options: TeamLineupApiOptions = {}
): Promise<boolean> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon || !teamId) return false;
  try {
    const res = await resolveFetch(options.fetchImpl)(`${base}/rest/v1/rpc/update_my_member_push`, {
      method: 'POST',
      headers: authHeaders(anon, session.accessToken),
      body: JSON.stringify({
        p_team_id: teamId,
        p_push_subscription: pushSubscription
      })
    });
    if (res.ok) dispatchTeamMemberChanged();
    return res.ok;
  } catch {
    return false;
  }
}

/** 내 등록 팀원 목록 조회 (보안 RPC 우선 — push_subscription 원문 미노출, 미배포 환경 404 폴백) */
export async function fetchMyTeamMemberships(
  session: KakaoSession,
  options: TeamLineupApiOptions = {}
): Promise<TeamMemberRecord[]> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon || !session.userId) return [];
  const fetchImpl = resolveFetch(options.fetchImpl);
  try {
    const rpcRes = await fetchImpl(`${base}/rest/v1/rpc/list_my_team_memberships`, {
      method: 'POST',
      headers: authHeaders(anon, session.accessToken),
      body: '{}'
    });
    if (rpcRes.ok) {
      const data = await rpcRes.json().catch(() => null);
      if (Array.isArray(data)) {
        return data.map(normalizeMemberRow).filter((x): x is TeamMemberRecord => Boolean(x));
      }
    }
    if (rpcRes.status !== 404) return [];
    const url = `${base}/rest/v1/team_members?select=id,team_id,team_name,user_id,player_id,player_name,back_number,push_subscription,joined_at&user_id=eq.${encodeURIComponent(
      session.userId
    )}&order=joined_at.desc`;
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: authHeaders(anon, session.accessToken)
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data)) return [];
    return data.map(normalizeMemberRow).filter((x): x is TeamMemberRecord => Boolean(x));
  } catch {
    return [];
  }
}

/** 운영진용 — 우리 팀 등록 팀원 전체 조회 (보안 RPC 우선 — push_subscription 원문 미노출, 미배포 404 폴백) */
export async function fetchTeamMembers(
  session: KakaoSession,
  teamId: string,
  options: TeamLineupApiOptions = {}
): Promise<TeamMemberRecord[]> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon || !teamId) return [];
  const fetchImpl = resolveFetch(options.fetchImpl);
  try {
    const rpcRes = await fetchImpl(`${base}/rest/v1/rpc/list_team_members`, {
      method: 'POST',
      headers: authHeaders(anon, session.accessToken),
      body: JSON.stringify({ p_team_id: teamId })
    });
    if (rpcRes.ok) {
      const data = await rpcRes.json().catch(() => null);
      if (Array.isArray(data)) {
        return data.map(normalizeMemberRow).filter((x): x is TeamMemberRecord => Boolean(x));
      }
    }
    if (rpcRes.status !== 404) return [];
    const url = `${base}/rest/v1/team_members?select=id,team_id,team_name,user_id,player_id,player_name,back_number,push_subscription,joined_at&team_id=eq.${encodeURIComponent(
      teamId
    )}&order=joined_at.asc`;
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: authHeaders(anon, session.accessToken)
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data)) return [];
    return data.map(normalizeMemberRow).filter((x): x is TeamMemberRecord => Boolean(x));
  } catch {
    return [];
  }
}

/** 운영진용 팀원 연결 해제 (또는 본인 탈퇴) */
export async function removeTeamMember(
  session: KakaoSession,
  memberId: string,
  options: TeamLineupApiOptions = {}
): Promise<boolean> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon || !memberId) return false;
  try {
    const res = await resolveFetch(options.fetchImpl)(
      `${base}/rest/v1/team_members?id=eq.${encodeURIComponent(memberId)}`,
      {
        method: 'DELETE',
        headers: { ...authHeaders(anon, session.accessToken), Prefer: 'return=minimal' }
      }
    );
    if (res.ok) dispatchTeamMemberChanged();
    return res.ok;
  } catch {
    return false;
  }
}

/** 운영진용 — 팀 초대 토큰 조회(없으면 자동 생성) */
export async function getOrCreateTeamInvite(
  session: KakaoSession,
  teamId: string,
  teamName: string,
  options: TeamLineupApiOptions = {}
): Promise<TeamInviteInfo | null> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon || !teamId) return null;
  try {
    const res = await resolveFetch(options.fetchImpl)(
      `${base}/rest/v1/rpc/get_or_create_team_invite`,
      {
        method: 'POST',
        headers: authHeaders(anon, session.accessToken),
        body: JSON.stringify({ p_team_id: teamId, p_team_name: teamName })
      }
    );
    if (!res.ok) return null;
    const d = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const inviteToken = String(d?.invite_token ?? '').trim().toUpperCase();
    if (!inviteToken) return null;
    return {
      teamId: String(d?.team_id ?? teamId),
      teamName: String(d?.team_name ?? teamName),
      inviteToken,
      rotatedAt: String(d?.rotated_at ?? '')
    };
  } catch {
    return null;
  }
}

/** 운영진용 — 팀 초대 토큰 재발급(기존 링크 즉시 폐기) */
export async function rotateTeamInvite(
  session: KakaoSession,
  teamId: string,
  teamName: string,
  options: TeamLineupApiOptions = {}
): Promise<TeamInviteInfo | null> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon || !teamId) return null;
  try {
    const res = await resolveFetch(options.fetchImpl)(`${base}/rest/v1/rpc/rotate_team_invite`, {
      method: 'POST',
      headers: authHeaders(anon, session.accessToken),
      body: JSON.stringify({ p_team_id: teamId, p_team_name: teamName })
    });
    if (!res.ok) return null;
    const d = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const inviteToken = String(d?.invite_token ?? '').trim().toUpperCase();
    if (!inviteToken) return null;
    return {
      teamId: String(d?.team_id ?? teamId),
      teamName: String(d?.team_name ?? teamName),
      inviteToken,
      rotatedAt: String(d?.rotated_at ?? '')
    };
  } catch {
    return null;
  }
}

/** 운영진용 — 해당 팀의 최근 오더지 1건 불러오기 */
export async function fetchLatestTeamLineup(
  session: KakaoSession,
  teamId: string,
  options: TeamLineupApiOptions = {}
): Promise<TeamLineupRecord | null> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon || !teamId) return null;
  try {
    const url = `${base}/rest/v1/team_lineups?select=*&team_id=eq.${encodeURIComponent(
      teamId
    )}&order=updated_at.desc&limit=1`;
    const res = await resolveFetch(options.fetchImpl)(url, {
      method: 'GET',
      headers: authHeaders(anon, session.accessToken)
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data) || data.length === 0) return null;
    return normalizeLineupRow(data[0]);
  } catch {
    return null;
  }
}

/** 팀원용 — 내가 볼 수 있는 최근 발송 오더지 목록(RLS가 우리 팀 sent만 반환) */
export async function fetchMyRecentSentLineups(
  session: KakaoSession,
  options: TeamLineupApiOptions = {}
): Promise<TeamLineupRecord[]> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon) return [];
  try {
    const url = `${base}/rest/v1/team_lineups?select=*&status=eq.sent&order=sent_at.desc&limit=10`;
    const res = await resolveFetch(options.fetchImpl)(url, {
      method: 'GET',
      headers: authHeaders(anon, session.accessToken)
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data)) return [];
    return data.map(normalizeLineupRow).filter((x): x is TeamLineupRecord => Boolean(x));
  } catch {
    return [];
  }
}

/** 푸시 클릭(?lineup={id}) — 단건 오더지 조회 */
export async function fetchLineupById(
  session: KakaoSession,
  lineupId: string,
  options: TeamLineupApiOptions = {}
): Promise<TeamLineupRecord | null> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon || !LINEUP_UUID_PATTERN.test(lineupId)) return null;
  try {
    const url = `${base}/rest/v1/team_lineups?select=*&id=eq.${encodeURIComponent(lineupId)}&limit=1`;
    const res = await resolveFetch(options.fetchImpl)(url, {
      method: 'GET',
      headers: authHeaders(anon, session.accessToken)
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data) || data.length === 0) return null;
    return normalizeLineupRow(data[0]);
  } catch {
    return null;
  }
}

/** 운영진용 — 오더지 DB 저장 (기존 id 있으면 PATCH, 없으면 POST) */
export async function saveTeamLineupDraft(
  session: KakaoSession,
  input: TeamLineupInput,
  options: TeamLineupApiOptions = {}
): Promise<{ ok: true; lineup: TeamLineupRecord } | { ok: false; message: string }> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon) return { ok: false, message: TEAM_LINEUP_MESSAGES.network };

  const slotsPayload = normalizeTeamLineupSlots(input.slots).map((s, i) => ({
    order: i + 1,
    player_id: s.playerId,
    name: s.name,
    back_number: s.backNumber,
    position: s.position
  }));

  const body = {
    team_id: input.teamId,
    team_name: input.teamName,
    game_id: input.gameId || null,
    game_date: input.gameDate,
    game_time: input.gameTime || '10:00',
    field: input.field || '태장 2구장',
    side: input.side || '1루(홈)',
    opponent: input.opponent || '',
    pitcher_id: input.pitcherId || null,
    pitcher_name: input.pitcherName || '',
    slots: slotsPayload,
    revised: input.revised === true,
    updated_by: session.userId,
    updated_at: new Date().toISOString()
  };

  try {
    const isUpdate = Boolean(input.id && LINEUP_UUID_PATTERN.test(input.id));
    const url = isUpdate
      ? `${base}/rest/v1/team_lineups?id=eq.${encodeURIComponent(input.id!)}`
      : `${base}/rest/v1/team_lineups`;
    const res = await resolveFetch(options.fetchImpl)(url, {
      method: isUpdate ? 'PATCH' : 'POST',
      headers: { ...authHeaders(anon, session.accessToken), Prefer: 'return=representation' },
      body: JSON.stringify(isUpdate ? body : { ...body, status: 'draft' })
    });
    if (res.status === 401) return { ok: false, message: TEAM_LINEUP_MESSAGES.loginExpired };
    if (res.status === 403) return { ok: false, message: TEAM_LINEUP_MESSAGES.forbidden };
    if (!res.ok) return { ok: false, message: TEAM_LINEUP_MESSAGES.saveError };
    const data = await res.json().catch(() => null);
    const row = Array.isArray(data) ? data[0] : data;
    const lineup = normalizeLineupRow(row);
    if (!lineup) return { ok: false, message: TEAM_LINEUP_MESSAGES.saveError };
    return { ok: true, lineup };
  } catch {
    return { ok: false, message: TEAM_LINEUP_MESSAGES.network };
  }
}

/** 운영진용 — Edge Function `send-lineup-push` 호출로 팀원 개인화 Web Push 즉시발송 */
export async function sendTeamLineupPush(
  session: KakaoSession,
  lineupId: string,
  revised: boolean = false,
  options: TeamLineupApiOptions = {}
): Promise<LineupSendOutcome> {
  const base = resolveBaseUrl(options.baseUrl);
  const anon = resolveAnonKey(options.anonKey);
  if (!base || !anon) {
    return { ok: false, status: 0, message: TEAM_LINEUP_MESSAGES.network };
  }
  try {
    const res = await resolveFetch(options.fetchImpl)(`${base}/functions/v1/send-lineup-push`, {
      method: 'POST',
      headers: authHeaders(anon, session.accessToken),
      body: JSON.stringify({ lineup_id: lineupId, revised })
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok && data?.ok === true) {
      const totalMembers = Number(data.total_members ?? 0);
      const pushReady = Number(data.push_ready ?? 0);
      const sent = Number(data.sent ?? 0);
      const failed = Number(data.failed ?? 0);
      const cleaned = Number(data.cleaned ?? 0);
      dispatchTeamMemberChanged();
      // HTTP 200 이어도 failed > 0 이면 푸시 발송 실패 — 텔레그램 감시(client_error)로 건수·사유 코드만 보고
      if (failed > 0) {
        const rawCodes = Array.isArray(data.failed_codes) ? data.failed_codes : [];
        const codes = rawCodes
          .map((c) => Number(c))
          .filter((c) => Number.isFinite(c))
          .slice(0, 10);
        const codesText = codes.length > 0 ? codes.join(',') : 'none';
        reportClientIssue('push', `[PUSH_FAIL] ${failed}/${pushReady} codes=${codesText}`);
      }
      const message =
        totalMembers === 0
          ? '오더지가 저장·게시되었어요. (등록 팀원이 아직 없으니 카톡으로 공유해 주세요)'
          : pushReady === 0
            ? `오더지는 저장됐어요. 등록 팀원 ${totalMembers}명 중 오더 알림이 연결된 팀원이 0명이라 푸시가 가지 않았어요.`
            : failed > 0 && sent === 0
              ? `오더지는 저장됐지만 푸시 발송에 실패했어요 (${failed}명 실패${
                  cleaned > 0 ? ` · 만료 ${cleaned}명 정리됨` : ''
                }).`
              : failed > 0
                ? `등록 팀원 ${totalMembers}명 중 알림 켜진 ${sent}명에게 발송 완료 (${failed}명 실패)`
                : `등록 팀원 ${totalMembers}명 중 알림 켜진 ${sent}명에게 발송 완료!`;
      return {
        ok: true,
        status: res.status,
        lineupId,
        totalMembers,
        pushReady,
        sent,
        failed,
        cleaned,
        message
      };
    }
    if (res.status === 401) {
      return { ok: false, status: 401, message: TEAM_LINEUP_MESSAGES.loginExpired };
    }
    if (res.status === 403) {
      return { ok: false, status: 403, message: TEAM_LINEUP_MESSAGES.forbidden };
    }
    if (res.status === 429) {
      const waitSec = Number(data?.wait_seconds ?? 60);
      return {
        ok: false,
        status: 429,
        waitSeconds: waitSec,
        message: `방금 발송했어요. ${waitSec}초 뒤에 다시 보낼 수 있어요.`
      };
    }
    return { ok: false, status: res.status, message: TEAM_LINEUP_MESSAGES.sendError };
  } catch {
    return { ok: false, status: 0, message: TEAM_LINEUP_MESSAGES.network };
  }
}

/**
 * ★ 내 팀 저장 시(로그인된 팀원) — 알림 ON된 팀의 team_members.push_subscription을
 * 현재 기기의 Web Push 구독으로 자동 동기화한다.
 * (★ 내 팀 알림 ON과 오더지 팀원 알림이 따로 놀아 0명 발송되는 문제를 방지)
 */
export async function syncMemberPushWithMyTeams(
  teams: Array<{ clubId?: string; name: string }>,
  isTeamNotifyOn: (team: { clubId?: string; name: string }) => boolean,
  options: TeamLineupApiOptions & {
    session?: KakaoSession | null;
    readSubscription?: () => Promise<MemberPushSubscription | null>;
  } = {}
): Promise<number> {
  try {
    const fresh =
      options.session !== undefined
        ? options.session
        : await ensureFreshKakaoSession(loadKakaoSession());
    if (!fresh) return 0;
    const memberships = await fetchMyTeamMemberships(fresh, options);
    if (memberships.length === 0) return 0;
    const sub = await (options.readSubscription ?? readCurrentPushSubscription)().catch(() => null);
    let synced = 0;
    for (const m of memberships) {
      const matched = teams.find((t) =>
        sameTeam({ name: m.teamName, clubId: m.teamId }, { name: t.name, clubId: t.clubId })
      );
      if (matched && isTeamNotifyOn(matched) && sub) {
        const ok = await updateMyMemberPush(fresh, m.teamId, sub, options);
        if (ok) synced += 1;
      } else if (!sub && m.hasPush) {
        // 브라우저 구독 자체가 해제된 상태면 서버 만료 구독도 깔끔히 비운다
        await updateMyMemberPush(fresh, m.teamId, null, options);
      }
    }
    return synced;
  } catch {
    return 0;
  }
}

// ── SWR 캐시 (계정 분리형 · 화면 표시용 최소 필드만) ──────────────────────────
//
//   · 메인 진입 시 `내 포지션`·`내 오더지`가 0ms 첫 페인트에 바로 보이도록
//     마지막 성공 응답을 localStorage 에 계정(userId) 별로 보관한다.
//   · 보안: push_subscription 같은 민감 필드는 절대 저장하지 않는다(화이트리스트만 저장).
//   · userId 가 다른 캐시나 세션이 없으면 보여 주지 않고 즉시 삭제한다.

export const MY_TEAM_MEMBER_CACHE_KEY = 'wgg_my_team_member_cache_v1';

export type MyTeamMemberCacheStorage =
  | {
      getItem(key: string): string | null;
      setItem(key: string, value: string): void;
      removeItem?(key: string): void;
    }
  | null
  | undefined;

export type MyTeamMemberCache = {
  userId: string;
  memberships: TeamMemberRecord[];
  latestLineups: TeamLineupRecord[];
  updatedAt: number;
};

function defaultCacheStorage(): MyTeamMemberCacheStorage {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 팀원 레코드 → 캐시 저장용 최소 필드(id·teamId·teamName·playerId·playerName·backNumber·hasPush·joinedAt) */
export function sanitizeMemberForCache(raw: unknown, userId: string): TeamMemberRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id ?? '').trim();
  const teamId = String(r.teamId ?? '').trim();
  const playerName = String(r.playerName ?? '').trim();
  if (!id || !teamId || !playerName) return null;
  const pid = String(r.playerId ?? '').trim();
  const back = String(r.backNumber ?? '').trim();
  return {
    id,
    teamId,
    teamName: String(r.teamName ?? '').trim(),
    // 캐시에는 userId 를 저장하지 않는다 — 불러올 때 현재 세션 userId 로 채운다.
    userId: String(userId ?? '').trim(),
    playerId: pid || null,
    playerName: playerName.slice(0, 30),
    backNumber: /^\d{1,3}$/.test(back) ? back : null,
    hasPush: r.hasPush === true,
    joinedAt: String(r.joinedAt ?? '').trim()
  };
}

/** 오더지 레코드 → 캐시 저장용 표시 필드만 (슬롯은 playerId·name·backNumber·position 만) */
export function sanitizeLineupForCache(raw: unknown): TeamLineupRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id ?? '').trim();
  const teamId = String(r.teamId ?? '').trim();
  if (!id || !teamId) return null;
  const rawSide = String(r.side ?? '').trim();
  return {
    id,
    teamId,
    teamName: String(r.teamName ?? '').trim(),
    gameId: String(r.gameId ?? '').trim() || null,
    gameDate: String(r.gameDate ?? '').trim(),
    gameTime: String(r.gameTime ?? '').trim() || '10:00',
    field: String(r.field ?? '').trim() || '태장 2구장',
    side: rawSide === '1루(홈)' || rawSide === '3루(원정)' ? rawSide : '',
    opponent: String(r.opponent ?? '').trim(),
    pitcherId: String(r.pitcherId ?? '').trim() || null,
    pitcherName: String(r.pitcherName ?? '').trim(),
    slots: normalizeTeamLineupSlots(r.slots),
    revised: r.revised === true,
    status: r.status === 'sent' ? 'sent' : 'draft',
    sentAt: String(r.sentAt ?? '').trim() || null,
    updatedAt: String(r.updatedAt ?? '').trim()
  };
}

export function saveMyTeamMemberCache(
  userId: string,
  memberships: readonly TeamMemberRecord[] | null | undefined,
  latestLineups: readonly TeamLineupRecord[] | null | undefined,
  storage: MyTeamMemberCacheStorage = defaultCacheStorage(),
  now: number = Date.now()
): boolean {
  const uid = String(userId ?? '').trim();
  if (!uid) return false;
  try {
    if (!storage) return false;
    const payload: MyTeamMemberCache = {
      userId: uid,
      memberships: (Array.isArray(memberships) ? memberships : [])
        .map((m) => sanitizeMemberForCache(m, uid))
        .filter((x): x is TeamMemberRecord => Boolean(x)),
      latestLineups: (Array.isArray(latestLineups) ? latestLineups : [])
        .map(sanitizeLineupForCache)
        .filter((x): x is TeamLineupRecord => Boolean(x)),
      updatedAt: now
    };
    storage.setItem(MY_TEAM_MEMBER_CACHE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function clearMyTeamMemberCache(storage: MyTeamMemberCacheStorage = defaultCacheStorage()): void {
  try {
    storage?.removeItem?.(MY_TEAM_MEMBER_CACHE_KEY);
  } catch {
    // 저장소가 막힌 환경(시크릿 모드 등)은 무시
  }
}

/** 같은 userId 캐시만 반환. 없거나 다른 계정·깨진 캐시면 즉시 삭제 후 null. */
export function loadMyTeamMemberCache(
  userId: string | null | undefined,
  storage: MyTeamMemberCacheStorage = defaultCacheStorage()
): MyTeamMemberCache | null {
  const uid = String(userId ?? '').trim();
  try {
    if (!storage) return null;
    const raw = storage.getItem(MY_TEAM_MEMBER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      clearMyTeamMemberCache(storage);
      return null;
    }
    const cachedUserId = String(parsed.userId ?? '').trim();
    if (!uid || !cachedUserId || cachedUserId !== uid) {
      clearMyTeamMemberCache(storage);
      return null;
    }
    const memberships = (Array.isArray(parsed.memberships) ? parsed.memberships : [])
      .map((m) => sanitizeMemberForCache(m, uid))
      .filter((x): x is TeamMemberRecord => Boolean(x));
    const latestLineups = (Array.isArray(parsed.latestLineups) ? parsed.latestLineups : [])
      .map(sanitizeLineupForCache)
      .filter((x): x is TeamLineupRecord => Boolean(x));
    const updatedAt = Number(parsed.updatedAt);
    return {
      userId: uid,
      memberships,
      latestLineups,
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0
    };
  } catch {
    clearMyTeamMemberCache(storage);
    return null;
  }
}

// ── React Hook: 로그인한 팀원의 등록 정보 + 최근 오더지 ──────────────────────

export type MyTeamMemberState = {
  memberships: TeamMemberRecord[];
  latestLineups: TeamLineupRecord[];
};

/** 첫 렌더용 동기 초기 상태 — 같은 계정의 캐시가 있으면 즉시(0ms) 반환한다. */
export function loadCachedMyTeamMemberState(
  session: KakaoSession | null,
  storage: MyTeamMemberCacheStorage = defaultCacheStorage()
): MyTeamMemberState {
  if (!session) {
    clearMyTeamMemberCache(storage);
    return { memberships: [], latestLineups: [] };
  }
  const cache = loadMyTeamMemberCache(session.userId, storage);
  if (!cache) return { memberships: [], latestLineups: [] };
  return { memberships: cache.memberships, latestLineups: cache.latestLineups };
}

// 앱 실행 중 hasPush=false인 팀원 레코드에 기존 활성 구독을 1회만 자동 연결(무한 루프 방지)
const autoHealedMemberTeams = new Set<string>();

export function useMyTeamMemberships(): MyTeamMemberState {
  // SWR: 마지막 성공 응답 캐시로 첫 렌더부터 즉시 표시 → 백그라운드에서 최신 DB 로 조용히 갱신
  const [state, setState] = useState<MyTeamMemberState>(() =>
    loadCachedMyTeamMemberState(loadKakaoSession())
  );
  const activeUserIdRef = useRef<string | null>(loadKakaoSession()?.userId ?? null);

  useEffect(() => {
    let alive = true;
    let syncSeq = 0;
    const sync = async () => {
      const seq = ++syncSeq;
      const cached = loadKakaoSession();
      if (!cached) {
        activeUserIdRef.current = null;
        clearMyTeamMemberCache();
        if (alive) setState({ memberships: [], latestLineups: [] });
        return;
      }
      if (activeUserIdRef.current && activeUserIdRef.current !== cached.userId) {
        // 계정 전환 — 이전 계정 표시·캐시를 즉시 지운다(타 계정 유출 0).
        clearMyTeamMemberCache();
        if (alive) setState({ memberships: [], latestLineups: [] });
      }
      activeUserIdRef.current = cached.userId;
      const fresh = await ensureFreshKakaoSession(cached);
      if (!fresh) {
        clearMyTeamMemberCache();
        if (alive) setState({ memberships: [], latestLineups: [] });
        return;
      }
      if (!alive || seq !== syncSeq) return;
      const [memberships, latestLineups] = await Promise.all([
        fetchMyTeamMemberships(fresh),
        fetchMyRecentSentLineups(fresh)
      ]);
      if (!alive || seq !== syncSeq) return;

      // 이 기기에 이미 허용·활성화된 Web Push 구독이 있는데 team_members.push_subscription이
      // 비어 있다면(★ 내 팀 알림만 먼저 켰거나 granted 상태로 가입한 경우) 조용히 자동 연결한다.
      const missingPush = memberships.filter(
        (m) => !m.hasPush && !autoHealedMemberTeams.has(`${fresh.userId}:${m.teamId}`)
      );
      if (missingPush.length > 0) {
        const currentSub = await readCurrentPushSubscription().catch(() => null);
        if (alive && seq === syncSeq && currentSub) {
          const healed = new Set<string>();
          for (const m of missingPush) {
            autoHealedMemberTeams.add(`${fresh.userId}:${m.teamId}`);
            const ok = await updateMyMemberPush(fresh, m.teamId, currentSub).catch(() => false);
            if (ok) healed.add(m.teamId);
          }
          if (alive && seq === syncSeq && healed.size > 0) {
            const healedMemberships = memberships.map((m) =>
              healed.has(m.teamId) ? { ...m, hasPush: true } : m
            );
            setState({ memberships: healedMemberships, latestLineups });
            saveMyTeamMemberCache(fresh.userId, healedMemberships, latestLineups);
            return;
          }
        }
      }

      if (alive && seq === syncSeq) {
        setState({ memberships, latestLineups });
        saveMyTeamMemberCache(fresh.userId, memberships, latestLineups);
      }
    };

    void sync();
    const onChanged = () => {
      void sync();
    };
    window.addEventListener(TEAM_MEMBER_EVENT, onChanged);
    window.addEventListener(OFFICER_SESSION_EVENT, onChanged);
    window.addEventListener(PUSH_EVENT, onChanged);
    return () => {
      alive = false;
      window.removeEventListener(TEAM_MEMBER_EVENT, onChanged);
      window.removeEventListener(OFFICER_SESSION_EVENT, onChanged);
      window.removeEventListener(PUSH_EVENT, onChanged);
    };
  }, []);

  return state;
}
