// ============================================================================
// 감독·단장 권한 신청(기존 secretary 행 표시 호환) — 카카오 로그인 + Supabase(officer_applications) 실연동
//   · 카카오 OAuth(Supabase Auth provider=kakao) 로그인 → 액세스 토큰을 받아
//     localStorage(wgg_kakao_session_v1)에 보관한다.
//   · 로그인한 본인은 `officer_applications` 에 권한 신청(status: 'pending')을 넣고,
//     본인 신청 목록(GET)을 읽는다 — SELECT/INSERT 권한은 Supabase RLS 가 강제한다
//     (user_id = auth.uid() · status = 'pending').
//   · 관리자(public.is_wonju_admin())는 전체 목록을 읽고
//     approved / rejected / revoked 로 한 번에 바꾼다(PATCH · 관리자 RLS).
//   · 관리자 호출은 FeedbackModal 의 adminFetch(토큰 자동 갱신)를 그대로 넘겨 쓴다.
//   · 비밀번호 · service_role 키 · 관리자 이메일 · 토큰은 코드에 하드코딩하지 않는다.
//   · 새 npm 패키지 0 — supabase-js 없이 VITE_SUPABASE_URL + araw fetch 만 쓴다.
//   · 커스텀 이벤트(wgg:officer-changed)로 홈 배지·모달 상태를 즉시 동기화한다.
// ============================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { normalizePathname } from './urlParams';
import { normalizeTeamKey, type EmblemManifest } from './schedule';
import { normalizeMyTeams, pickMyTeamInList, sameTeam, type MyTeam } from './myTeams';
import { isKakaoTalkInApp } from './kakaoInApp';
import { getPushSetupState } from './webPush';

// ── 상수 ────────────────────────────────────────────────────────────────────

export const KAKAO_SESSION_STORAGE_KEY = 'wgg_kakao_session_v1';
export const OFFICER_APPLY_QUERY_KEY = 'apply';
export const OFFICER_APPLY_QUERY_VALUE = 'officer';
export const OFFICER_REDIRECT_PATH = '/?apply=officer';
export const OFFICER_APPLICATIONS_TABLE = 'officer_applications';
export const OFFICER_SESSION_EVENT = 'wgg:officer-changed';
export const OFFICER_ADMIN_LIST_LIMIT = 200;

/** 직책 — 감독(manager) · 단장(president) · 총무(secretary) */
export const OFFICER_ROLES = ['manager', 'president', 'secretary'] as const;
export type OfficerRole = (typeof OFFICER_ROLES)[number];

export const OFFICER_ROLE_LABELS: Record<OfficerRole, string> = {
  manager: '감독',
  president: '단장',
  secretary: '총무'
};

/**
 * 신규 신청 폼에서 고를 수 있는 직책 — 감독 · 단장 2개만 (2026-12-30 사용자 지시: 총무 제거).
 * · `OFFICER_ROLES` · `OFFICER_ROLE_LABELS.secretary` 는 DB 기존 `secretary` 행 표시 호환용으로 유지한다.
 */
export const APPLYABLE_OFFICER_ROLES: readonly OfficerRole[] = ['manager', 'president'];

/** 신청 상태 — 대기 · 승인 · 반려 · 해제 */
export const OFFICER_APPLICATION_STATUSES = ['pending', 'approved', 'rejected', 'revoked'] as const;
export type OfficerApplicationStatus = (typeof OFFICER_APPLICATION_STATUSES)[number];

/** 관리자가 바꿀 수 있는 상태 — 승인 · 거절 · 권한 해제 */
export const OFFICER_ADMIN_DECISIONS = ['approved', 'rejected', 'revoked'] as const;
export type OfficerAdminDecision = (typeof OFFICER_ADMIN_DECISIONS)[number];

export const OFFICER_STATUS_LABELS: Record<OfficerApplicationStatus, string> = {
  pending: '⏳ 승인 대기 중',
  approved: '✅ 승인됨',
  rejected: '❌ 반려됨',
  revoked: '권한 해제됨'
};

// ── 화면 문구 (50~60대 형님들 기준 · 쉬운 우리말만) ─────────────────────────

export const OFFICER_APPLY_TITLE = '감독·단장 권한 신청';
export const OFFICER_APPLY_GUIDE = '감독·단장님이면 카카오로 간단히 권한을 신청할 수 있어요';
export const OFFICER_APPLY_LOGIN_NOTE = '카카오로 시작한 뒤 팀과 직책을 골라 신청하면 돼요';
export const OFFICER_KAKAO_LOGIN_LABEL = '카카오로 시작하기';
export const OFFICER_APPLY_FORM_TITLE = '권한 신청하기';
export const OFFICER_APPLY_SUBMIT_LABEL = '신청하기';
export const OFFICER_APPLY_SUBMITTING_LABEL = '신청 중...';
export const OFFICER_OPEN_LINEUP_LABEL = '오더지 작성 열기';
export const OFFICER_OPEN_LINEUP_NOTE = '오더지 작성 화면은 다음 단계에서 연결돼요. 승인은 완료됐어요!';
// 신청자 기기 Web Push 결과 알림 — 신청 폼 `신청하기` 버튼 위 상태 안내 1줄 + 보조 버튼
export const OFFICER_PUSH_READY_MESSAGE = '🔔 승인·거절 결과를 이 기기 알림으로 바로 알려 드려요';
export const OFFICER_PUSH_HINT_MESSAGE = '💡 알림을 켜 두면 승인·거절 결과를 바로 받을 수 있어요';
export const OFFICER_PUSH_ENABLE_LABEL = '알림 켜기';
export const OFFICER_PUSH_ENABLING_LABEL = '켜는 중...';
export const OFFICER_PUSH_ENABLE_FAILED_MESSAGE = '알림을 켜지 못했어요. 잠시 후 다시 시도해 주세요';
// 2026-12-30 알림 상태별 정확 안내(등록 완료 · 권한 신청 화면 공용)
export const OFFICER_PUSH_GRANTED_LABEL = '🔔 이 기기 알림 바로 연결';
export const OFFICER_PUSH_READY_LABEL = '🔔 알림 허용하기';
export const OFFICER_PUSH_KAKAO_MESSAGE = '카톡 안에서는 알림이 막혀 있어요';
export const OFFICER_PUSH_CHROME_LABEL = '크롬으로 열기';
export const OFFICER_PUSH_DENIED_MESSAGE =
  '알림이 차단돼 있어요 · 주소창 옆 설정 → 알림 허용 후 새로고침';
export const OFFICER_PUSH_IOS_INSTALL_MESSAGE = '아이폰은 홈 화면에 추가하면 알림을 받을 수 있어요';
export const OFFICER_PUSH_UNSUPPORTED_MESSAGE = '이 브라우저에서는 알림을 지원하지 않아요';
export const OFFICER_PUSH_NOT_CONFIGURED_MESSAGE = '알림 서버 연결 준비 중 · 곧 오픈';
export const OFFICER_PUSH_FALLBACK_NOTE = '홈의 ★ 내 팀에서 언제든 오더지를 확인할 수 있어요.';
export const OFFICER_LOGOUT_LABEL = '로그아웃';
export const OFFICER_HOME_QUIET_LINK = '혹시 감독·단장님이신가요? 권한 신청 →';
export const OFFICER_MODAL_LINK = '감독·단장 권한 신청 →';
export const OFFICER_ADMIN_SECTION_TITLE = '운영진 권한 신청 관리';
export const OFFICER_ADMIN_EMPTY = '아직 들어온 권한 신청이 없어요.';
export const OFFICER_ADMIN_APPROVE_LABEL = '승인';
export const OFFICER_ADMIN_REJECT_LABEL = '거절';
export const OFFICER_ADMIN_REVOKE_LABEL = '권한 해제';
export const OFFICER_ADMIN_REFRESH_LABEL = '새로고침';

export const OFFICER_NO_TEAMS_MESSAGE = '팀 목록을 불러오지 못했어요. 잠시 후 다시 열어 주세요.';
/** 앱·탭 복귀 시 내 신청 자동 새로고침 최소 간격(visibilitychange + focus 중복 호출 방지) */
export const OFFICER_AUTO_REFRESH_COOLDOWN_MS = 1500;

// ── 안내 메시지 ─────────────────────────────────────────────────────────────

export const OFFICER_DUPLICATE_MESSAGE =
  '이미 같은 팀·직책으로 신청했어요. 관리자 승인을 기다려 주세요.';
export const OFFICER_ALREADY_APPROVED_MESSAGE = '이미 승인된 팀·직책이에요.';
/** 반려됨·권한 해제됨 상태 카드 아래 보조 안내 1줄 — 같은 팀·직책으로 다시 신청할 수 있다 */
export const OFFICER_REAPPLY_GUIDE_MESSAGE = '같은 팀·직책으로 다시 신청할 수 있어요.';
export const OFFICER_LOGIN_REQUIRED_MESSAGE = '카카오 로그인을 먼저 해 주세요.';
export const OFFICER_LOGIN_EXPIRED_MESSAGE = '카카오 로그인이 만료됐어요. 다시 로그인해 주세요.';
export const OFFICER_INVALID_INPUT_MESSAGE = '팀과 직책, 내 이름을 모두 골라 주세요.';
export const OFFICER_SUBMIT_ERROR_MESSAGE = '신청하지 못했어요. 잠시 후 다시 시도해 주세요.';
export const OFFICER_NETWORK_MESSAGE = '인터넷 연결을 확인하고 다시 시도해 주세요.';
export const OFFICER_LIST_ERROR_MESSAGE =
  '권한 신청 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
export const OFFICER_DECIDE_ERROR_MESSAGE = '변경하지 못했어요. 잠시 후 다시 시도해 주세요.';
export const OFFICER_ADMIN_FORBIDDEN_MESSAGE = '관리자 권한이 없어요.';
/** 반려·해제 카드 `× 삭제` 결과 안내 */
export const OFFICER_DELETE_SUCCESS_MESSAGE = '신청을 삭제했어요.';
export const OFFICER_DELETE_ERROR_MESSAGE = '삭제하지 못했어요. 잠시 후 다시 시도해 주세요.';

// ── 타입 ────────────────────────────────────────────────────────────────────

export type OfficerStorage =
  | {
      getItem(key: string): string | null;
      setItem(key: string, value: string): void;
      removeItem?(key: string): void;
    }
  | null
  | undefined;

export type KakaoSession = {
  accessToken: string;
  refreshToken: string;
  /** epoch ms */
  expiresAt: number;
  userId: string;
  email: string;
  nickname: string;
};

export type KakaoAuthHash = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: string;
  type: string;
};

export type KakaoUser = {
  id: string;
  email: string;
  nickname: string;
};

export type OfficerApplication = {
  id: string;
  userId: string;
  teamId: string;
  teamName: string;
  role: OfficerRole;
  applicantName: string;
  kakaoNickname: string;
  kakaoEmail: string;
  officialMatch: boolean;
  status: OfficerApplicationStatus;
  createdAt: string;
  decidedAt: string;
};

export type OfficerApplicationInput = {
  teamId: string;
  teamName: string;
  role: OfficerRole | '';
  applicantName: string;
  /**
   * 이 기기의 Web Push 구독 객체(PushSubscription.toJSON()) — 있으면 `officer_applications.push_subscription`
   * jsonb 컬럼에 함께 저장한다. 없거나 null 이면 본문에서 생략(컬럼 미생성 환경에서도 안전).
   */
  pushSubscription?: Record<string, unknown> | null;
};

export type OfficerSubmitResult =
  | { ok: true; application: OfficerApplication | null }
  | {
      ok: false;
      code: 'duplicate' | 'unauthorized' | 'forbidden' | 'invalid' | 'network' | 'error';
      status: number;
      message: string;
    };

export type OfficerDecisionResult = {
  ok: boolean;
  status: number;
  message: string;
  application: OfficerApplication | null;
};

export type OfficerDeleteResult = {
  ok: boolean;
  status: number;
  message: string;
};

export type OfficerApiOptions = {
  baseUrl?: string;
  anonKey?: string;
  fetchImpl?: typeof fetch;
};

export type AdminFetcher = (path: string, init?: RequestInit) => Promise<Response>;

export type OfficerAdminOptions = OfficerApiOptions & {
  fetcher?: AdminFetcher;
  now?: number;
};

export type KakaoLoginUrlOptions = {
  origin?: string;
  supabaseUrl?: string;
  redirectTo?: string;
};

export class OfficerAuthError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'OfficerAuthError';
    this.status = status;
  }
}

// ── 환경 · 저장소 ────────────────────────────────────────────────────────────

function envSupabaseUrl(): string {
  return String(import.meta.env.VITE_SUPABASE_URL ?? '')
    .trim()
    .replace(/\/+$/, '');
}

function envSupabaseAnonKey(): string {
  return String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
}

function resolveBaseUrl(override?: string): string {
  const raw = override != null ? override : envSupabaseUrl();
  return String(raw ?? '')
    .trim()
    .replace(/\/+$/, '');
}

function resolveAnonKey(override?: string): string {
  const raw = override != null ? override : envSupabaseAnonKey();
  return String(raw ?? '').trim();
}

function defaultStorage(): OfficerStorage {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function resolveFetch(fetchImpl?: typeof fetch): typeof fetch {
  if (fetchImpl) return fetchImpl;
  return fetch;
}

// ── 상태 판별 · 문구 헬퍼 ────────────────────────────────────────────────────

export function isOfficerRole(value: unknown): value is OfficerRole {
  return typeof value === 'string' && (OFFICER_ROLES as readonly string[]).includes(value);
}

export function isOfficerApplicationStatus(value: unknown): value is OfficerApplicationStatus {
  return (
    typeof value === 'string' && (OFFICER_APPLICATION_STATUSES as readonly string[]).includes(value)
  );
}

export function isOfficerAdminDecision(value: unknown): value is OfficerAdminDecision {
  return (
    typeof value === 'string' && (OFFICER_ADMIN_DECISIONS as readonly string[]).includes(value)
  );
}

/** `⏳ 승인 대기 중` / `✅ {팀} {직책} 승인됨` / `❌ 반려됨` / `권한 해제됨` */
export function officerStatusText(
  app: Pick<OfficerApplication, 'status' | 'teamName' | 'role'> | null | undefined
): string {
  if (!app) return '';
  if (app.status === 'approved') {
    return `✅ ${String(app.teamName ?? '').trim()} ${OFFICER_ROLE_LABELS[app.role]} 승인됨`;
  }
  if (app.status === 'rejected') return '❌ 반려됨';
  if (app.status === 'revoked') return '권한 해제됨';
  return '⏳ 승인 대기 중';
}

/** 승인된 임원 홈 배지 — `✅ {직책} · 권한 확인` (승인 전이면 빈 문자열) */
export function officerBadgeText(
  app: Pick<OfficerApplication, 'status' | 'role'> | null | undefined
): string {
  if (!app || app.status !== 'approved') return '';
  return `✅ ${OFFICER_ROLE_LABELS[app.role]} · 권한 확인`;
}

/** 승인된 신청 1건(가장 최근 승인) — 없으면 null */
export function findApprovedOfficer(
  apps: readonly OfficerApplication[] | null | undefined
): OfficerApplication | null {
  const list = Array.isArray(apps) ? apps.filter((a) => a && a.status === 'approved') : [];
  if (list.length === 0) return null;
  return [...list].sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt)))[0];
}

const ADMIN_STATUS_ORDER: Record<OfficerApplicationStatus, number> = {
  pending: 0,
  approved: 1,
  rejected: 2,
  revoked: 3
};

/** 관리자 목록 정렬 — 대기 → 승인됨 → 반려 → 해제 (같은 상태는 최신순) */
export function sortApplicationsForAdmin(
  apps: readonly OfficerApplication[] | null | undefined
): OfficerApplication[] {
  const list: OfficerApplication[] = Array.isArray(apps)
    ? (apps as OfficerApplication[]).filter(Boolean)
    : [];
  return [...list].sort((a, b) => {
    const order = ADMIN_STATUS_ORDER[a.status] - ADMIN_STATUS_ORDER[b.status];
    if (order !== 0) return order;
    return String(b.createdAt).localeCompare(String(a.createdAt));
  });
}

/** 관리자 카드 1줄 — `팀명 · 직책 · 이름 · 카카오 닉네임` */
export function formatAdminApplicationLine(
  app: Pick<
    OfficerApplication,
    'teamName' | 'role' | 'applicantName' | 'kakaoNickname'
  >
): string {
  const team = String(app.teamName ?? '').trim() || '팀 없음';
  const role = OFFICER_ROLE_LABELS[app.role] ?? '';
  const name = String(app.applicantName ?? '').trim() || '이름 없음';
  const nick = String(app.kakaoNickname ?? '').trim() || '카카오 닉네임 없음';
  return `${team} · ${role} · ${name} · ${nick}`;
}

/**
 * 팀명 → team_id(게임원 club_id 우선).
 *   1) 명시적 clubId 가 있으면 그것
 *   2) 엠블럼 매니페스트 이름 색인(nameIndex)의 club_id
 *   3) 이름이 모호(ambiguousNames)하거나 매니페스트에 없으면 정규화 팀명
 */
export function resolveOfficerTeamId(
  teamName: string,
  manifest?: EmblemManifest | null,
  explicitClubId?: string
): string {
  const cid = String(explicitClubId ?? '').trim();
  if (cid) return cid;
  const key = normalizeTeamKey(teamName);
  if (!key) return '';
  if (manifest) {
    if (manifest.ambiguousNames && manifest.ambiguousNames[key]) return key;
    const matched = manifest.nameIndex ? manifest.nameIndex[key] : '';
    if (matched) return matched;
  }
  return key;
}

// ── `★ 내 팀` ↔ 권한 신청 양방향 자동 연동 (순수 헬퍼) ────────────────────────

/**
 * `★ 내 팀` 목록에서 권한 신청 폼의 기본 팀으로 고를 1팀.
 *   · 북원 우선, 없으면 영서(등록 순서 유지) — 리그를 알 수 없는 옛 항목('')은 북원으로 본다.
 *   · 내 팀이 없거나 이름이 비어 있으면 null.
 */
export function pickOfficerDefaultMyTeam<T extends { name?: string; league?: string }>(
  myTeams: readonly T[] | null | undefined
): T | null {
  const list = Array.isArray(myTeams)
    ? myTeams.filter((t) => t && String(t.name ?? '').trim())
    : [];
  if (list.length === 0) return null;
  return list.find((t) => t.league !== '영서') ?? list[0];
}

/**
 * 권한 신청 모달을 열었을 때의 팀 선택 기본값 — `★ 내 팀`에서 고른 1팀을 팀 목록(있으면)과 맞춘다.
 *   · 팀 목록에 같은 팀(club_id 우선, 없으면 정규화 팀명)이 있으면 그 목록의 이름·리그를 쓴다.
 *   · 팀 목록이 아직 비어 있거나 없으면 내 팀에 저장된 이름·리그를 그대로 쓴다(리그 ''는 북원).
 *   · 내 팀이 없으면 null → 기본값 없음(사용자가 직접 팀을 고른다).
 */
export function resolveOfficerInitialTeam(
  myTeams: readonly MyTeam[] | null | undefined,
  rosterTeams?: readonly { name: string; clubId?: string; league?: string }[] | null | undefined
): { name: string; league: '북원' | '영서' } | null {
  const def = pickOfficerDefaultMyTeam(myTeams);
  if (!def) return null;
  const list = Array.isArray(rosterTeams)
    ? rosterTeams.filter((t) => t && String(t.name ?? '').trim())
    : [];
  const cid = String(def.clubId ?? '').trim();
  const key = normalizeTeamKey(def.name);
  const byClub = cid ? list.find((t) => String(t.clubId ?? '').trim() === cid) : null;
  const byName = key ? list.find((t) => normalizeTeamKey(t.name) === key) : null;
  const match = byClub ?? byName ?? null;
  return {
    name: match ? String(match.name).trim() : String(def.name ?? '').trim(),
    league: (match ? match.league : def.league) === '영서' ? '영서' : '북원'
  };
}

/** 권한 신청 성공으로 `★ 내 팀`에 자동 등록됐을 때 조용히 보여 주는 1줄 */
export function officerMyTeamAutoAddedNote(teamName: string): string {
  return `★ 내 팀에도 ${String(teamName ?? '').trim()}이(가) 자동으로 등록됐어요.`;
}

/**
 * 권한 신청 성공 팀을 `★ 내 팀` 목록에 반영한 결과(순수 함수).
 *   · 이미 같은 팀(club_id 또는 정규화 팀명)이 있으면 무변경 · added: false (중복 방지)
 *   · 없으면 해당 리그 슬롯에 추가 — 같은 리그의 기존 다른 팀은 그 슬롯에서 교체,
 *     다른 리그 내 팀은 절대 지우거나 덮어쓰지 않는다(최대 북원 1 + 영서 1).
 */
export function addOfficerTeamToMyTeams(
  current: readonly MyTeam[] | null | undefined,
  applied: { clubId?: string; name?: string; league?: string; src?: string | null }
): { teams: MyTeam[]; added: boolean } {
  const base = normalizeMyTeams(Array.isArray(current) ? current : []);
  const name = String(applied?.name ?? '').trim();
  if (!name) return { teams: base, added: false };
  const clubId = String(applied?.clubId ?? '').trim();
  const league = applied?.league === '영서' ? '영서' : applied?.league === '북원' ? '북원' : '';
  const candidate: MyTeam = { clubId, name, league };
  const src = typeof applied?.src === 'string' ? applied.src.trim() : '';
  if (src) candidate.src = src;
  if (base.some((t) => sameTeam(t, candidate))) return { teams: base, added: false };
  return { teams: pickMyTeamInList(base, candidate), added: true };
}

/** Supabase row → OfficerApplication (형식이 깨지면 null) */
export function normalizeOfficerApplication(raw: unknown): OfficerApplication | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id ?? '').trim();
  if (!id) return null;
  if (!isOfficerRole(r.role)) return null;
  const status: OfficerApplicationStatus = isOfficerApplicationStatus(r.status)
    ? r.status
    : 'pending';
  return {
    id,
    userId: String(r.user_id ?? '').trim(),
    teamId: String(r.team_id ?? '').trim(),
    teamName: String(r.team_name ?? '').trim(),
    role: r.role,
    applicantName: String(r.applicant_name ?? '').trim(),
    kakaoNickname: String(r.kakao_nickname ?? '').trim(),
    kakaoEmail: String(r.kakao_email ?? '').trim(),
    officialMatch: r.official_match === true,
    status,
    createdAt: String(r.created_at ?? '').trim(),
    decidedAt: String(r.decided_at ?? '').trim()
  };
}

// ── 카카오 OAuth URL · 콜백 해시 ─────────────────────────────────────────────

/**
 * 카카오 로그인 URL —
 * `${supabaseUrl}/auth/v1/authorize?provider=kakao&redirect_to=${encodeURIComponent(origin + '/?apply=officer')}&scopes=profile_nickname,profile_image`
 * · scopes 는 카카오 개인 개발자 앱에서 활성화된 동의 항목만(닉네임·프로필 사진) — account_email 미요청(KOE205 방지)
 */
export function buildKakaoLoginUrl(options: KakaoLoginUrlOptions = {}): string {
  const base = resolveBaseUrl(options.supabaseUrl);
  const origin = String(
    options.origin !== undefined
      ? options.origin
      : typeof window !== 'undefined' && window.location
        ? window.location.origin
        : ''
  ).replace(/\/+$/, '');
  const redirectTo = options.redirectTo ?? `${origin}${OFFICER_REDIRECT_PATH}`;
  return `${base}/auth/v1/authorize?provider=kakao&redirect_to=${encodeURIComponent(redirectTo)}&scopes=profile_nickname,profile_image`;
}

/** `#access_token=...&refresh_token=...&expires_in=...` 해시 파싱 — 없거나 깨졌으면 null */
export function parseAuthHash(raw: string | null | undefined): KakaoAuthHash | null {
  let text = String(raw ?? '').trim();
  if (!text) return null;
  if (text.startsWith('#')) text = text.slice(1);
  if (text.startsWith('?')) text = text.slice(1);
  if (!text.includes('access_token=')) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(text);
  } catch {
    return null;
  }
  const accessToken = String(params.get('access_token') ?? '').trim();
  if (!accessToken) return null;
  const refreshToken = String(params.get('refresh_token') ?? '').trim();
  const rawExp = Number(params.get('expires_in'));
  const expiresIn = Number.isFinite(rawExp) && rawExp > 0 ? Math.floor(rawExp) : 3600;
  return {
    accessToken,
    refreshToken,
    expiresIn,
    tokenType: String(params.get('token_type') ?? '').trim(),
    type: String(params.get('type') ?? '').trim()
  };
}

/** 주소 해시가 로그인 콜백(토큰 또는 오류)인지 */
export function isAuthCallbackHash(raw: string | null | undefined): boolean {
  const text = String(raw ?? '');
  if (!text || text.length < 2) return false;
  return /(^|[#&?])(access_token|refresh_token|error|error_description)=/.test(text);
}

/** 주소창에서 해시 토큰을 즉시 지운다 (history.replaceState · 실패해도 예외 없음) */
export function stripAuthCallbackHash(): void {
  if (typeof window === 'undefined') return;
  try {
    const pathname = normalizePathname(window.location.pathname);
    const search = window.location.search || '';
    window.history.replaceState(null, '', `${pathname}${search}`);
  } catch {
    // URL 조작이 막힌 환경에서도 화면은 그대로 동작한다.
  }
}

// ── 세션 저장/복원 ───────────────────────────────────────────────────────────

export function dispatchOfficerChanged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(OFFICER_SESSION_EVENT));
  } catch {
    // 이벤트를 막아 둔 환경은 무시
  }
}

export function saveKakaoSession(
  session: KakaoSession,
  storage: OfficerStorage = defaultStorage()
): boolean {
  if (!session || !String(session.accessToken ?? '').trim() || !String(session.userId ?? '').trim()) {
    return false;
  }
  try {
    if (!storage) return false;
    storage.setItem(KAKAO_SESSION_STORAGE_KEY, JSON.stringify(session));
    dispatchOfficerChanged();
    return true;
  } catch {
    return false;
  }
}

export function loadKakaoSession(
  storage: OfficerStorage = defaultStorage(),
  now: number = Date.now()
): KakaoSession | null {
  try {
    const raw = storage?.getItem(KAKAO_SESSION_STORAGE_KEY) ?? null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const accessToken = String(parsed.accessToken ?? '').trim();
    const userId = String(parsed.userId ?? '').trim();
    if (!accessToken || !userId) return null;
    const refreshToken = String(parsed.refreshToken ?? '').trim();
    const expiresAt = Number(parsed.expiresAt);
    const safeExpiresAt = Number.isFinite(expiresAt) ? expiresAt : 0;
    if (safeExpiresAt <= now && !refreshToken) return null;
    return {
      accessToken,
      refreshToken,
      expiresAt: safeExpiresAt,
      userId,
      email: String(parsed.email ?? '').trim(),
      nickname: String(parsed.nickname ?? '').trim()
    };
  } catch {
    return null;
  }
}

export function clearKakaoSession(storage: OfficerStorage = defaultStorage()): void {
  try {
    storage?.removeItem?.(KAKAO_SESSION_STORAGE_KEY);
    storage?.removeItem?.(OFFICER_STATE_CACHE_KEY);
    storage?.removeItem?.('wgg_my_team_member_cache_v1');
  } catch {
    // 저장소가 막힌 환경은 무시
  }
  dispatchOfficerChanged();
}

// ── Supabase Auth (/auth/v1/user · refresh) ──────────────────────────────────

/** `/auth/v1/user` 로 user.id · email · nickname(user_metadata.name || nickname) 조회 */
export async function fetchKakaoUser(
  accessToken: string,
  options: OfficerApiOptions = {}
): Promise<KakaoUser | null> {
  const token = String(accessToken ?? '').trim();
  if (!token) return null;
  const base = resolveBaseUrl(options.baseUrl);
  if (!base) return null;
  const anon = resolveAnonKey(options.anonKey);
  const fetchImpl = resolveFetch(options.fetchImpl);
  let res: Response;
  try {
    res = await fetchImpl(`${base}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: anon,
        Authorization: `Bearer ${token}`,
        Accept: 'application/json'
      }
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data || typeof data !== 'object') return null;
  const u = data as Record<string, unknown>;
  const meta =
    u.user_metadata && typeof u.user_metadata === 'object' && !Array.isArray(u.user_metadata)
      ? (u.user_metadata as Record<string, unknown>)
      : {};
  const id = String(u.id ?? '').trim();
  if (!id) return null;
  const email = String(u.email ?? meta.email ?? '').trim();
  const nickname = String(
    meta.name ?? meta.nickname ?? meta.full_name ?? meta.preferred_username ?? ''
  ).trim();
  return { id, email, nickname };
}

/**
 * 콜백 해시 소비 — 해시 파싱 → 주소창 해시 제거 → `/auth/v1/user` 조회 →
 * wgg_kakao_session_v1 저장. 토큰이 없거나 실패해도 예외 없이 null.
 */
export async function consumeKakaoCallback(
  rawHash: string | null | undefined,
  options: OfficerApiOptions & { storage?: OfficerStorage; now?: number } = {}
): Promise<KakaoSession | null> {
  const hash = String(rawHash ?? '').trim();
  const parsed = parseAuthHash(hash);
  if (isAuthCallbackHash(hash)) stripAuthCallbackHash();
  if (!parsed) return null;
  const user = await fetchKakaoUser(parsed.accessToken, options);
  if (!user || !user.id) return null;
  const now = options.now ?? Date.now();
  const session: KakaoSession = {
    accessToken: parsed.accessToken,
    refreshToken: parsed.refreshToken,
    expiresAt: now + parsed.expiresIn * 1000,
    userId: user.id,
    email: user.email,
    nickname: user.nickname
  };
  saveKakaoSession(session, options.storage);
  return session;
}

/**
 * 만료가 가까우면(60초 전) refresh_token 으로 한 번 갱신한다.
 * 갱신 실패 시 null (저장된 세션은 지우지 않는다 — 다시 시도 가능).
 */
export async function ensureFreshKakaoSession(
  session: KakaoSession | null,
  options: OfficerApiOptions & { now?: number } = {}
): Promise<KakaoSession | null> {
  if (!session || !String(session.accessToken ?? '').trim()) return null;
  const now = options.now ?? Date.now();
  if (session.expiresAt > now + 60_000) return session;
  if (!session.refreshToken) return null;
  const base = resolveBaseUrl(options.baseUrl);
  if (!base) return null;
  const anon = resolveAnonKey(options.anonKey);
  const fetchImpl = resolveFetch(options.fetchImpl);
  try {
    const res = await fetchImpl(`${base}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: anon,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ refresh_token: session.refreshToken })
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || typeof data.access_token !== 'string' || !data.access_token) return null;
    const rawExp = Number(data.expires_in);
    const expiresIn = Number.isFinite(rawExp) && rawExp > 0 ? Math.floor(rawExp) : 3600;
    const next: KakaoSession = {
      ...session,
      accessToken: data.access_token,
      refreshToken:
        typeof data.refresh_token === 'string' && data.refresh_token
          ? data.refresh_token
          : session.refreshToken,
      expiresAt: now + expiresIn * 1000
    };
    saveKakaoSession(next);
    return next;
  } catch {
    return null;
  }
}

// ── 신청자 기기 Web Push 구독 읽기 · 안내 가능 여부 ───────────────────────────

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com'
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.apple.com',
  '.notify.windows.com',
  '.push.services.mozilla.com',
  '.push.samsungosp.com'
];

/** https:// 스킴 + 알려진 브라우저 Web Push 호스트만 허용(임의 URL/SSRF 차단) */
export function isAllowedPushEndpoint(raw: string): boolean {
  const endpoint = String(raw ?? '').trim();
  if (endpoint.length < 20 || endpoint.length > 1000 || /\s/.test(endpoint)) return false;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host) return false;
    if (ALLOWED_PUSH_EXACT_HOSTS.has(host)) return true;
    return ALLOWED_PUSH_HOST_SUFFIXES.some(
      (suffix) => host.endsWith(suffix) && host.length > suffix.length
    );
  } catch {
    return false;
  }
}

/**
 * 푸시 신청 본문에 넣을 push_subscription 정리 — https:// + 허용 Web Push 호스트의
 * endpoint 가 있는 객체만 통과시키고 그 밖(배열 · 원시값 · 비허용 호스트)은 null.
 */
export function normalizePushSubscription(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  const endpoint = typeof rec.endpoint === 'string' ? rec.endpoint.trim() : '';
  if (!isAllowedPushEndpoint(endpoint)) return null;
  return rec;
}

/**
 * 이 기기에 이미 구독돼 있는 Web Push 구독 객체(PushSubscription.toJSON())를 읽는다.
 * · 권한 granted + /sw.js 등록 + 구독 있음 → `{ endpoint, expirationTime?, keys? }`
 * · SSR · 미지원 · SW 미등록 · 미구독 · 권한 없음 · 오류 → 조용히 null (예외 0 · 무한 대기 0)
 *   (navigator.serviceWorker.ready 는 SW 미등록 시 영영 안 끝나므로 getRegistration 으로 먼저 확인한다.)
 */
export async function readCurrentPushSubscription(): Promise<Record<string, unknown> | null> {
  if (typeof navigator === 'undefined' || typeof Notification === 'undefined') return null;
  try {
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker) return null;
    if (Notification.permission !== 'granted') return null;
    const registration =
      (await navigator.serviceWorker.getRegistration()) ??
      (await navigator.serviceWorker.getRegistration('/'));
    if (!registration || !registration.pushManager) return null;
    const sub = await registration.pushManager.getSubscription();
    if (!sub) return null;
    if (typeof sub.toJSON !== 'function') return null;
    return normalizePushSubscription(sub.toJSON());
  } catch {
    return null;
  }
}

/**
 * 신청 폼에서 `알림 켜기`를 권할 수 있는 환경인지 — 지원 · VAPID/Supabase 설정 ·
 * iOS 홈 화면 추가 불필요 · 권한 거부 아님 · 카카오톡 인앱 브라우저 아님.
 * 미지원 · 카톡 인앱이면 조용히 숨겨 신청 폼은 그대로 동작한다.
 */
export function canOfferOfficerPush(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  try {
    if (isKakaoTalkInApp(navigator.userAgent)) return false;
    const setup = getPushSetupState();
    return setup.supported && setup.canEnable && !setup.iosNeedsInstall;
  } catch {
    return false;
  }
}

// ── 운영진 푸시 상태 진단(7분기) ─────────────────────────────────────────────

export type OfficerPushStateKind =
  | 'ready'
  | 'granted'
  | 'kakao_inapp'
  | 'denied'
  | 'ios_install'
  | 'unsupported'
  | 'not_configured';

export interface OfficerPushState {
  kind: OfficerPushStateKind;
  canPrompt: boolean;
}

/**
 * 이 기기에서 알림 허용 요청/안내를 어떻게 처리할지 정확히 나눈다.
 * · ready(default): 사용자 제스처 안에서 OS 허용 팝업 요청 가능(canPrompt: true)
 * · granted: 권한은 있으나 아직 이 기기 구독(DB 연결)이 남은 상태 — 버튼으로 구독만 생성
 * · kakao_inapp: 카톡 인앱 브라우저 → 크롬으로 열기 안내
 * · denied: 이미 차단됨 → OS 정책상 재팝업 불가(주소창 옆 설정 안내)
 * · ios_install: 아이폰 비-PWA → 홈 화면 추가 필요
 * · unsupported / not_configured: 브라우저 미지원 · 서버 설정 전
 */
export function getOfficerPushState(): OfficerPushState {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { kind: 'unsupported', canPrompt: false };
  }
  try {
    if (isKakaoTalkInApp(navigator.userAgent)) return { kind: 'kakao_inapp', canPrompt: false };
    const setup = getPushSetupState();
    if (setup.iosNeedsInstall) return { kind: 'ios_install', canPrompt: false };
    if (!setup.supported) return { kind: 'unsupported', canPrompt: false };
    if (!setup.configured) return { kind: 'not_configured', canPrompt: false };
    if (setup.permission === 'denied') return { kind: 'denied', canPrompt: false };
    if (setup.permission === 'granted') return { kind: 'granted', canPrompt: false };
    return { kind: 'ready', canPrompt: true };
  } catch {
    return { kind: 'unsupported', canPrompt: false };
  }
}

export const OFFICER_PUSH_STATE_TEXT: Record<OfficerPushStateKind, string> = {
  granted: OFFICER_PUSH_GRANTED_LABEL,
  ready: OFFICER_PUSH_READY_LABEL,
  kakao_inapp: OFFICER_PUSH_KAKAO_MESSAGE,
  denied: OFFICER_PUSH_DENIED_MESSAGE,
  ios_install: OFFICER_PUSH_IOS_INSTALL_MESSAGE,
  unsupported: OFFICER_PUSH_UNSUPPORTED_MESSAGE,
  not_configured: OFFICER_PUSH_NOT_CONFIGURED_MESSAGE
};

// ── officer_applications REST ────────────────────────────────────────────────

const OFFICER_SELECT_FIELDS =
  'id,user_id,team_id,team_name,role,applicant_name,kakao_nickname,kakao_email,official_match,status,created_at,decided_at';

function parseApplicationList(data: unknown): OfficerApplication[] | null {
  if (!Array.isArray(data)) return null;
  const out: OfficerApplication[] = [];
  for (const item of data) {
    const app = normalizeOfficerApplication(item);
    if (app) out.push(app);
  }
  return out;
}

type OfficerExistingApplicationRow = {
  id: string;
  status: OfficerApplicationStatus;
};

/**
 * 409(unique 위반) 뒤 본인 신청 행 확인 —
 * `GET /rest/v1/officer_applications?select=id,status&user_id=eq.{uid}&team_id=eq.{teamId}&role=eq.{role}`.
 * 같은 (user_id, team_id, role) 행은 unique 제약으로 최대 1건. 없으면 row: null.
 */
async function fetchExistingApplicationRow(
  base: string,
  anon: string,
  accessToken: string,
  fetchImpl: typeof fetch,
  userId: string,
  teamId: string,
  role: OfficerRole
): Promise<{ ok: true; row: OfficerExistingApplicationRow | null } | { ok: false; status: number }> {
  const path = `/rest/v1/${OFFICER_APPLICATIONS_TABLE}?select=id,status&user_id=eq.${encodeURIComponent(
    userId
  )}&team_id=eq.${encodeURIComponent(teamId)}&role=eq.${encodeURIComponent(role)}`;
  let res: Response;
  try {
    res = await fetchImpl(`${base}${path}`, {
      method: 'GET',
      headers: {
        apikey: anon,
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json'
      }
    });
  } catch {
    return { ok: false, status: 0 };
  }
  if (!res.ok) return { ok: false, status: res.status };
  const data = await res.json().catch(() => null);
  if (!Array.isArray(data)) return { ok: false, status: res.status };
  const rows: OfficerExistingApplicationRow[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const id = String(r.id ?? '').trim();
    if (!id || !isOfficerApplicationStatus(r.status)) continue;
    rows.push({ id, status: r.status });
  }
  if (rows.length === 0) return { ok: true, row: null };
  // 대기 → 승인 → 반려/해제 순으로 우선 확인(unique 제약상 보통 1건)
  const order: OfficerApplicationStatus[] = ['pending', 'approved', 'rejected', 'revoked'];
  for (const status of order) {
    const hit = rows.find((r) => r.status === status);
    if (hit) return { ok: true, row: hit };
  }
  return { ok: true, row: null };
}

type DeleteApplicationRowResult = { ok: boolean; status: number; network?: boolean };

/**
 * 본인 행 삭제 공용 헬퍼 — `DELETE /rest/v1/officer_applications?id=eq.{id}`
 * (RLS: officer_apps_self_delete_closed — 본인 + rejected/revoked 만 허용).
 * · submitOfficerApplication 의 409 재신청 재시도와 `deleteOfficerApplication` 이 함께 쓴다.
 */
async function deleteOfficerApplicationRow(
  base: string,
  anon: string,
  accessToken: string,
  fetchImpl: typeof fetch,
  id: string
): Promise<DeleteApplicationRowResult> {
  try {
    const res = await fetchImpl(
      `${base}/rest/v1/${OFFICER_APPLICATIONS_TABLE}?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        headers: {
          apikey: anon,
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          Prefer: 'return=minimal'
        }
      }
    );
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, status: res.status };
  } catch {
    return { ok: false, status: 0, network: true };
  }
}

/**
 * 반려됨·권한 해제됨 본인 신청 카드 `× 삭제` —
 * 공용 DELETE 헬퍼(officer_apps_self_delete_closed RLS)로 행을 지운다.
 *   · 성공 → `{ ok: true, status: 204, message: '신청을 삭제했어요.' }`
 *   · 401 → 로그인 만료 · 403 등 권한 오류 → `삭제하지 못했어요…` · 네트워크 오류 → 연결 안내
 */
export async function deleteOfficerApplication(
  session: KakaoSession | null,
  id: string,
  options: OfficerApiOptions = {}
): Promise<OfficerDeleteResult> {
  if (
    !session ||
    !String(session.accessToken ?? '').trim() ||
    !String(session.userId ?? '').trim()
  ) {
    return { ok: false, status: 401, message: OFFICER_LOGIN_REQUIRED_MESSAGE };
  }
  const targetId = String(id ?? '').trim();
  if (!targetId) {
    return { ok: false, status: 0, message: OFFICER_DELETE_ERROR_MESSAGE };
  }
  const base = resolveBaseUrl(options.baseUrl);
  if (!base) {
    return { ok: false, status: 0, message: OFFICER_DELETE_ERROR_MESSAGE };
  }
  const anon = resolveAnonKey(options.anonKey);
  const fetchImpl = resolveFetch(options.fetchImpl);
  const res = await deleteOfficerApplicationRow(
    base,
    anon,
    session.accessToken,
    fetchImpl,
    targetId
  );
  if (res.ok) {
    return { ok: true, status: res.status, message: OFFICER_DELETE_SUCCESS_MESSAGE };
  }
  if (res.network) {
    return { ok: false, status: 0, message: OFFICER_NETWORK_MESSAGE };
  }
  if (res.status === 401) {
    return { ok: false, status: 401, message: OFFICER_LOGIN_EXPIRED_MESSAGE };
  }
  return { ok: false, status: res.status, message: OFFICER_DELETE_ERROR_MESSAGE };
}

/**
 * 권한 신청하기 — POST /rest/v1/officer_applications (status: 'pending').
 * 같은 (user_id, team_id, role) 중복이면(409 · 23505) 기존 행을 먼저 확인한다.
 *   · rejected / revoked → 본인 행 DELETE 후 POST 1회 재시도(새 pending 행 · 텔레그램 알림 재발송)
 *   · pending → 잠시 뒤 다시 시도 안내 · approved → 이미 승인됨 안내
 */
export async function submitOfficerApplication(
  session: KakaoSession | null,
  input: OfficerApplicationInput,
  options: OfficerApiOptions = {}
): Promise<OfficerSubmitResult> {
  if (!session || !String(session.accessToken ?? '').trim()) {
    return {
      ok: false,
      code: 'unauthorized',
      status: 401,
      message: OFFICER_LOGIN_REQUIRED_MESSAGE
    };
  }
  if (!String(session.userId ?? '').trim()) {
    return {
      ok: false,
      code: 'unauthorized',
      status: 401,
      message: OFFICER_LOGIN_REQUIRED_MESSAGE
    };
  }
  const teamId = String(input?.teamId ?? '').trim();
  const teamName = String(input?.teamName ?? '').trim();
  const applicantName = String(input?.applicantName ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  const role = input?.role;
  if (!teamId || !teamName || !isOfficerRole(role) || !applicantName) {
    return {
      ok: false,
      code: 'invalid',
      status: 0,
      message: OFFICER_INVALID_INPUT_MESSAGE
    };
  }

  const base = resolveBaseUrl(options.baseUrl);
  if (!base) {
    return {
      ok: false,
      code: 'error',
      status: 0,
      message: OFFICER_SUBMIT_ERROR_MESSAGE
    };
  }
  const anon = resolveAnonKey(options.anonKey);
  const fetchImpl = resolveFetch(options.fetchImpl);
  const body: Record<string, unknown> = {
    user_id: session.userId,
    team_id: teamId,
    team_name: teamName,
    role,
    applicant_name: applicantName,
    kakao_nickname: String(session.nickname ?? '').trim() || null,
    kakao_email: String(session.email ?? '').trim() || null,
    official_match: false,
    status: 'pending'
  };
  // 현재 기기 푸시 구독이 있으면 함께 저장(컬럼 미생성 환경에서도 안전하도록 없으면 키 자체를 생략)
  const pushSubscription = normalizePushSubscription(input?.pushSubscription);
  if (pushSubscription) body.push_subscription = pushSubscription;
  const postApplication = async (): Promise<Response | null> => {
    try {
      return await fetchImpl(`${base}/rest/v1/${OFFICER_APPLICATIONS_TABLE}`, {
        method: 'POST',
        headers: {
          apikey: anon,
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Prefer: 'return=representation'
        },
        body: JSON.stringify(body)
      });
    } catch {
      return null;
    }
  };

  const res = await postApplication();
  if (!res) {
    return { ok: false, code: 'network', status: 0, message: OFFICER_NETWORK_MESSAGE };
  }

  const data = await res.json().catch(() => null);
  if (res.ok) {
    const row = Array.isArray(data) ? data[0] : data;
    return { ok: true, application: normalizeOfficerApplication(row) };
  }
  const errCode = data && typeof data === 'object' ? String((data as Record<string, unknown>).code ?? '') : '';
  if (res.status === 409 || errCode === '23505') {
    const existing = await fetchExistingApplicationRow(
      base,
      anon,
      session.accessToken,
      fetchImpl,
      session.userId,
      teamId,
      role
    );
    if (!existing.ok) {
      if (existing.status === 401) {
        return { ok: false, code: 'unauthorized', status: 401, message: OFFICER_LOGIN_EXPIRED_MESSAGE };
      }
      return { ok: false, code: 'duplicate', status: 409, message: OFFICER_DUPLICATE_MESSAGE };
    }
    const row = existing.row;
    if (row && (row.status === 'rejected' || row.status === 'revoked')) {
      const removed = await deleteOfficerApplicationRow(
        base,
        anon,
        session.accessToken,
        fetchImpl,
        row.id
      );
      if (removed.ok) {
        const retry = await postApplication();
        if (!retry) {
          return { ok: false, code: 'network', status: 0, message: OFFICER_NETWORK_MESSAGE };
        }
        const retryData = await retry.json().catch(() => null);
        if (retry.ok) {
          const createdRow = Array.isArray(retryData) ? retryData[0] : retryData;
          return { ok: true, application: normalizeOfficerApplication(createdRow) };
        }
        if (retry.status === 401) {
          return { ok: false, code: 'unauthorized', status: 401, message: OFFICER_LOGIN_EXPIRED_MESSAGE };
        }
        if (retry.status === 403) {
          return { ok: false, code: 'forbidden', status: 403, message: OFFICER_SUBMIT_ERROR_MESSAGE };
        }
        const retryCode =
          retryData && typeof retryData === 'object'
            ? String((retryData as Record<string, unknown>).code ?? '')
            : '';
        if (retry.status === 409 || retryCode === '23505') {
          return { ok: false, code: 'duplicate', status: 409, message: OFFICER_DUPLICATE_MESSAGE };
        }
        return {
          ok: false,
          code: 'error',
          status: retry.status,
          message: OFFICER_SUBMIT_ERROR_MESSAGE
        };
      }
    }
    if (row && row.status === 'approved') {
      return { ok: false, code: 'duplicate', status: 409, message: OFFICER_ALREADY_APPROVED_MESSAGE };
    }
    return { ok: false, code: 'duplicate', status: 409, message: OFFICER_DUPLICATE_MESSAGE };
  }
  if (res.status === 401) {
    return { ok: false, code: 'unauthorized', status: 401, message: OFFICER_LOGIN_EXPIRED_MESSAGE };
  }
  if (res.status === 403) {
    return {
      ok: false,
      code: 'forbidden',
      status: 403,
      message: OFFICER_SUBMIT_ERROR_MESSAGE
    };
  }
  return {
    ok: false,
    code: 'error',
    status: res.status,
    message: OFFICER_SUBMIT_ERROR_MESSAGE
  };
}

/** 내 신청 목록 — GET /rest/v1/officer_applications (RLS: 본인 것만) */
export async function fetchMyApplications(
  session: KakaoSession | null,
  options: OfficerApiOptions = {}
): Promise<OfficerApplication[]> {
  if (!session || !String(session.accessToken ?? '').trim() || !String(session.userId ?? '').trim()) {
    throw new OfficerAuthError(OFFICER_LOGIN_REQUIRED_MESSAGE, 401);
  }
  const base = resolveBaseUrl(options.baseUrl);
  if (!base) throw new OfficerAuthError(OFFICER_LIST_ERROR_MESSAGE, 0);
  const anon = resolveAnonKey(options.anonKey);
  const fetchImpl = resolveFetch(options.fetchImpl);
  const path = `/rest/v1/${OFFICER_APPLICATIONS_TABLE}?select=${OFFICER_SELECT_FIELDS}&user_id=eq.${encodeURIComponent(
    session.userId
  )}&order=created_at.desc`;
  let res: Response;
  try {
    res = await fetchImpl(`${base}${path}`, {
      method: 'GET',
      headers: {
        apikey: anon,
        Authorization: `Bearer ${session.accessToken}`,
        Accept: 'application/json'
      }
    });
  } catch {
    throw new OfficerAuthError(OFFICER_NETWORK_MESSAGE, 0);
  }
  if (res.status === 401) throw new OfficerAuthError(OFFICER_LOGIN_EXPIRED_MESSAGE, 401);
  if (!res.ok) throw new OfficerAuthError(OFFICER_LIST_ERROR_MESSAGE, res.status);
  const data = await res.json().catch(() => null);
  const list = parseApplicationList(data);
  if (!list) throw new OfficerAuthError(OFFICER_LIST_ERROR_MESSAGE, res.status);
  return list;
}

function errorStatus(err: unknown): number {
  if (err && typeof err === 'object' && typeof (err as { status?: unknown }).status === 'number') {
    return (err as { status: number }).status;
  }
  return 0;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
    const msg = (err as { message: string }).message;
    if (msg) return msg;
  }
  return fallback;
}

async function adminRequest(
  path: string,
  init: RequestInit,
  adminToken: string,
  options: OfficerAdminOptions
): Promise<Response> {
  if (options.fetcher) {
    // adminFetch(토큰 자동 갱신 · 401/403 AdminApiError)를 그대로 쓴다 — 던지는 예외는 그대로 전달
    return options.fetcher(path, init);
  }
  const base = resolveBaseUrl(options.baseUrl);
  if (!base) throw new OfficerAuthError(OFFICER_NETWORK_MESSAGE, 0);
  const anon = resolveAnonKey(options.anonKey);
  const fetchImpl = resolveFetch(options.fetchImpl);
  try {
    return await fetchImpl(`${base}${path}`, {
      ...init,
      headers: {
        ...((init.headers as Record<string, string> | undefined) ?? {}),
        apikey: anon,
        Authorization: `Bearer ${adminToken}`
      }
    });
  } catch {
    throw new OfficerAuthError(OFFICER_NETWORK_MESSAGE, 0);
  }
}

/** 관리자 — 전체 권한 신청 목록 GET · 최신순 최대 200건 */
export async function fetchAllApplicationsAdmin(
  adminToken: string,
  options: OfficerAdminOptions = {}
): Promise<OfficerApplication[]> {
  const token = String(adminToken ?? '').trim();
  if (!token) throw new OfficerAuthError(OFFICER_LOGIN_REQUIRED_MESSAGE, 401);
  const path = `/rest/v1/${OFFICER_APPLICATIONS_TABLE}?select=${OFFICER_SELECT_FIELDS}&order=created_at.desc&limit=${OFFICER_ADMIN_LIST_LIMIT}`;
  let res: Response;
  try {
    res = await adminRequest(path, { headers: { Accept: 'application/json' } }, token, options);
  } catch (err) {
    throw err instanceof OfficerAuthError || err instanceof Error
      ? err
      : new OfficerAuthError(OFFICER_NETWORK_MESSAGE, 0);
  }
  if (res.status === 401) throw new OfficerAuthError(OFFICER_LOGIN_EXPIRED_MESSAGE, 401);
  if (res.status === 403) throw new OfficerAuthError(OFFICER_ADMIN_FORBIDDEN_MESSAGE, 403);
  if (!res.ok) throw new OfficerAuthError(OFFICER_LIST_ERROR_MESSAGE, res.status);
  const data = await res.json().catch(() => null);
  const list = parseApplicationList(data);
  if (!list) throw new OfficerAuthError(OFFICER_LIST_ERROR_MESSAGE, res.status);
  return list;
}

/**
 * 관리자 — 승인(approved) · 거절(rejected) · 권한 해제(revoked) 한 번에 PATCH.
 * `id` 형식·허용 상태를 먼저 검사한다.
 */
export async function decideApplicationAdmin(
  adminToken: string,
  id: string,
  nextStatus: OfficerAdminDecision,
  options: OfficerAdminOptions = {}
): Promise<OfficerDecisionResult> {
  const token = String(adminToken ?? '').trim();
  const targetId = String(id ?? '').trim();
  if (!token) {
    return { ok: false, status: 401, message: OFFICER_LOGIN_REQUIRED_MESSAGE, application: null };
  }
  if (!/^[0-9a-fA-F-]{8,64}$/.test(targetId) || !isOfficerAdminDecision(nextStatus)) {
    return { ok: false, status: 0, message: OFFICER_DECIDE_ERROR_MESSAGE, application: null };
  }
  const path = `/rest/v1/${OFFICER_APPLICATIONS_TABLE}?id=eq.${encodeURIComponent(targetId)}`;
  const now = options.now ?? Date.now();
  let res: Response;
  try {
    res = await adminRequest(
      path,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Prefer: 'return=representation'
        },
        body: JSON.stringify({ status: nextStatus, decided_at: new Date(now).toISOString() })
      },
      token,
      options
    );
  } catch (err) {
    return {
      ok: false,
      status: errorStatus(err),
      message: errorMessage(err, OFFICER_NETWORK_MESSAGE),
      application: null
    };
  }
  if (res.status === 401) {
    return { ok: false, status: 401, message: OFFICER_LOGIN_EXPIRED_MESSAGE, application: null };
  }
  if (res.status === 403) {
    return { ok: false, status: 403, message: OFFICER_ADMIN_FORBIDDEN_MESSAGE, application: null };
  }
  if (!res.ok) {
    return { ok: false, status: res.status, message: OFFICER_DECIDE_ERROR_MESSAGE, application: null };
  }
  const data = await res.json().catch(() => null);
  const row = Array.isArray(data) ? data[0] : data;
  return {
    ok: true,
    status: res.status,
    message: '변경했어요.',
    application: normalizeOfficerApplication(row)
  };
}

/**
 * 승인된 본인이 직접 운영진 권한 내려놓기 — POST /rest/v1/rpc/resign_officer_role.
 * 성공 시 officer_applications.status = 'revoked' + wgg:officer-changed 이벤트 발행.
 */
export async function resignOfficerRole(
  session: KakaoSession | null,
  applicationId: string,
  options: OfficerApiOptions = {}
): Promise<{ ok: boolean; status: number; message: string }> {
  if (!session || !String(session.accessToken ?? '').trim()) {
    return { ok: false, status: 401, message: OFFICER_LOGIN_REQUIRED_MESSAGE };
  }
  const id = String(applicationId ?? '').trim();
  const base = resolveBaseUrl(options.baseUrl);
  if (!id || !base) {
    return { ok: false, status: 0, message: '권한을 해제하지 못했어요. 잠시 후 다시 시도해 주세요.' };
  }
  const anon = resolveAnonKey(options.anonKey);
  const fetchImpl = resolveFetch(options.fetchImpl);
  try {
    const res = await fetchImpl(`${base}/rest/v1/rpc/resign_officer_role`, {
      method: 'POST',
      headers: {
        apikey: anon,
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ p_application_id: id })
    });
    if (res.status === 401) {
      return { ok: false, status: 401, message: OFFICER_LOGIN_EXPIRED_MESSAGE };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, message: '권한을 해제하지 못했어요. Supabase 추가 SQL 적용을 확인해 주세요.' };
    }
    const ok = (await res.json().catch(() => false)) === true;
    if (ok) {
      dispatchOfficerChanged();
      return { ok: true, status: res.status, message: '운영진 권한을 내려놓았어요.' };
    }
    return { ok: false, status: res.status, message: '이미 해제된 권한이에요.' };
  } catch {
    return { ok: false, status: 0, message: OFFICER_NETWORK_MESSAGE };
  }
}

/**
 * 승인 대기 중인 내 권한 신청에 결과 알림용 Web Push 구독 사후 연결 —
 * POST /rest/v1/rpc/update_my_officer_push.
 */
export async function updateMyOfficerPush(
  session: KakaoSession | null,
  applicationId: string,
  pushSubscription: Record<string, unknown> | null,
  options: OfficerApiOptions = {}
): Promise<boolean> {
  if (!session || !String(session.accessToken ?? '').trim()) return false;
  const sub = normalizePushSubscription(pushSubscription);
  const id = String(applicationId ?? '').trim();
  const base = resolveBaseUrl(options.baseUrl);
  if (!id || !sub || !base) return false;
  const anon = resolveAnonKey(options.anonKey);
  const fetchImpl = resolveFetch(options.fetchImpl);
  try {
    const res = await fetchImpl(`${base}/rest/v1/rpc/update_my_officer_push`, {
      method: 'POST',
      headers: {
        apikey: anon,
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ p_application_id: id, p_push_subscription: sub })
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── ?apply=officer 쿼리 ─────────────────────────────────────────────────────

/** `?apply=officer` 이면 'officer' (그 밖의 값·없음은 null) */
export function parseApplyParam(search: string | null | undefined): 'officer' | null {
  let raw = String(search ?? '').trim();
  if (!raw) return null;
  const q = raw.indexOf('?');
  if (q >= 0) raw = raw.slice(q + 1);
  const hash = raw.indexOf('#');
  if (hash >= 0) raw = raw.slice(0, hash);
  if (!raw) return null;
  try {
    const value = new URLSearchParams(raw).get(OFFICER_APPLY_QUERY_KEY);
    return String(value ?? '').trim().toLowerCase() === OFFICER_APPLY_QUERY_VALUE ? 'officer' : null;
  } catch {
    return null;
  }
}

// ── 내 임원 상태 훅 (홈 배지 · 모달 동기화) ──────────────────────────────────
//
//   · SWR 캐시: 마지막 성공 응답을 계정(userId) 별로 localStorage 에 보관해
//     메인 진입 시 운영진 버튼·배지가 0ms 첫 페인트에 바로 보이게 한다.
//   · 보안: push_subscription 등 민감 필드는 저장하지 않고(화이트리스트만),
//     로그아웃(세션 없음)·만료(갱신 실패)·userId 불일치 시 캐시를 즉시 삭제한다.

export const OFFICER_STATE_CACHE_KEY = 'wgg_officer_state_cache_v1';

export type OfficerStateCache = {
  userId: string;
  approved: OfficerApplication | null;
  approvedList?: OfficerApplication[];
  pending: OfficerApplication[];
  updatedAt: number;
};

/** OfficerApplication → 캐시 저장용 화이트리스트(push_subscription·이메일 원문 미포함) */
export function sanitizeOfficerApplicationForCache(raw: unknown): OfficerApplication | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id ?? '').trim();
  if (!id || !isOfficerRole(r.role)) return null;
  const status: OfficerApplicationStatus = isOfficerApplicationStatus(r.status) ? r.status : 'pending';
  return {
    id,
    userId: String(r.userId ?? '').trim(),
    teamId: String(r.teamId ?? '').trim(),
    teamName: String(r.teamName ?? '').trim(),
    role: r.role,
    applicantName: String(r.applicantName ?? '').trim(),
    kakaoNickname: String(r.kakaoNickname ?? '').trim(),
    kakaoEmail: '',
    officialMatch: r.officialMatch === true,
    status,
    createdAt: String(r.createdAt ?? '').trim(),
    decidedAt: String(r.decidedAt ?? '').trim()
  };
}

export function saveOfficerStateCache(
  userId: string,
  applications: readonly OfficerApplication[] | null | undefined,
  storage: OfficerStorage = defaultStorage(),
  now: number = Date.now()
): boolean {
  const uid = String(userId ?? '').trim();
  if (!uid) return false;
  try {
    if (!storage) return false;
    const list: OfficerApplication[] = Array.isArray(applications) ? [...applications] : [];
    const approved = findApprovedOfficer(list);
    const approvedList = list
      .filter((a) => a && a.status === 'approved')
      .map(sanitizeOfficerApplicationForCache)
      .filter((x): x is OfficerApplication => Boolean(x));
    const payload: OfficerStateCache = {
      userId: uid,
      approved: approved ? sanitizeOfficerApplicationForCache(approved) : null,
      approvedList,
      pending: list
        .filter((a) => a && a.status === 'pending')
        .map(sanitizeOfficerApplicationForCache)
        .filter((x): x is OfficerApplication => Boolean(x)),
      updatedAt: now
    };
    storage.setItem(OFFICER_STATE_CACHE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function clearOfficerStateCache(storage: OfficerStorage = defaultStorage()): void {
  try {
    storage?.removeItem?.(OFFICER_STATE_CACHE_KEY);
  } catch {
    // 저장소가 막힌 환경은 무시
  }
}

/** 같은 userId 캐시만 반환. 없거나 다른 계정·깨진 캐시면 즉시 삭제 후 null. */
export function loadOfficerStateCache(
  userId: string | null | undefined,
  storage: OfficerStorage = defaultStorage()
): OfficerStateCache | null {
  const uid = String(userId ?? '').trim();
  try {
    if (!storage) return null;
    const raw = storage.getItem(OFFICER_STATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      clearOfficerStateCache(storage);
      return null;
    }
    const cachedUserId = String(parsed.userId ?? '').trim();
    if (!uid || !cachedUserId || cachedUserId !== uid) {
      clearOfficerStateCache(storage);
      return null;
    }
    const updatedAt = Number(parsed.updatedAt);
    const approved = parsed.approved ? sanitizeOfficerApplicationForCache(parsed.approved) : null;
    const approvedList = (Array.isArray(parsed.approvedList) ? parsed.approvedList : [])
      .map(sanitizeOfficerApplicationForCache)
      .filter((x): x is OfficerApplication => Boolean(x));
    return {
      userId: uid,
      approved,
      approvedList: approvedList.length > 0 ? approvedList : approved ? [approved] : [],
      pending: (Array.isArray(parsed.pending) ? parsed.pending : [])
        .map(sanitizeOfficerApplicationForCache)
        .filter((x): x is OfficerApplication => Boolean(x)),
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0
    };
  } catch {
    clearOfficerStateCache(storage);
    return null;
  }
}

/** 첫 렌더용 동기 초기 상태 — 세션이 없으면 캐시 삭제, 있으면 같은 계정 캐시만 반환. */
export function loadCachedOfficerApplications(
  session: KakaoSession | null,
  storage: OfficerStorage = defaultStorage()
): OfficerApplication[] {
  if (!session) {
    clearOfficerStateCache(storage);
    return [];
  }
  const cache = loadOfficerStateCache(session.userId, storage);
  if (!cache) return [];
  const list: OfficerApplication[] = [...cache.pending];
  const seen = new Set(list.map((a) => a.id));
  const approvedItems =
    cache.approvedList && cache.approvedList.length > 0
      ? cache.approvedList
      : cache.approved
        ? [cache.approved]
        : [];
  for (const app of approvedItems) {
    if (!seen.has(app.id)) {
      seen.add(app.id);
      list.push(app);
    }
  }
  return list;
}

export type OfficerState = {
  session: KakaoSession | null;
  applications: OfficerApplication[];
  approved: OfficerApplication | null;
  loading: boolean;
};

/**
 * 로그인한 카카오 세션이 있으면 내 권한 신청 목록을 불러와 승인 여부를 돌려준다.
 * 세션이 없으면 네트워크 요청 0 — 일반 방문자는 아무것도 하지 않는다.
 * 권한 신청·로그아웃·관리자 승인(wgg:officer-changed) 때마다 자동으로 다시 읽는다.
 */
export function useOfficerState(): OfficerState {
  const [session, setSession] = useState<KakaoSession | null>(() => loadKakaoSession());
  // SWR: 같은 계정 캐시가 있으면 첫 렌더부터 승인 배지·운영진 버튼을 즉시(0ms) 표시
  const [applications, setApplications] = useState<OfficerApplication[]>(() =>
    loadCachedOfficerApplications(loadKakaoSession())
  );
  const [loading, setLoading] = useState(false);
  const activeUserIdRef = useRef<string | null>(session?.userId ?? null);

  useEffect(() => {
    let alive = true;
    let syncSeq = 0;
    const sync = async () => {
      const seq = ++syncSeq;
      const stored = loadKakaoSession();
      if (!alive) return;
      setSession(stored);
      if (!stored) {
        activeUserIdRef.current = null;
        clearOfficerStateCache();
        setApplications([]);
        setLoading(false);
        return;
      }
      if (activeUserIdRef.current && activeUserIdRef.current !== stored.userId) {
        // 계정 전환 — 이전 계정 캐시·표시를 즉시 지운다(타 계정 유출 0).
        clearOfficerStateCache();
        setApplications([]);
      }
      activeUserIdRef.current = stored.userId;
      setLoading(true);
      try {
        const fresh = await ensureFreshKakaoSession(stored);
        if (!alive || seq !== syncSeq) return;
        if (!fresh) {
          clearOfficerStateCache();
          setApplications([]);
          return;
        }
        const list = await fetchMyApplications(fresh);
        if (!alive || seq !== syncSeq) return;
        setApplications(list);
        saveOfficerStateCache(fresh.userId, list);
      } catch (err) {
        if (!alive || seq !== syncSeq) return;
        if (err instanceof OfficerAuthError && err.status === 401) {
          clearKakaoSession();
          clearOfficerStateCache();
          setSession(null);
          setApplications([]);
        }
        // 그 외 일시적 네트워크 오류는 캐시로 표시 중인 상태를 유지한다(SWR).
      } finally {
        if (alive && seq === syncSeq) setLoading(false);
      }
    };
    void sync();
    const onChange = () => {
      void sync();
    };
    window.addEventListener(OFFICER_SESSION_EVENT, onChange);
    window.addEventListener('storage', onChange);
    return () => {
      alive = false;
      window.removeEventListener(OFFICER_SESSION_EVENT, onChange);
      window.removeEventListener('storage', onChange);
    };
  }, []);

  const approved = useMemo(() => findApprovedOfficer(applications), [applications]);
  return { session, applications, approved, loading };
}
