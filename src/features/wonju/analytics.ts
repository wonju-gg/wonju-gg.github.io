// ============================================================================
// WONJU.GG 조용한 방문 통계(analytics_events) — 관리자 전용
//   · 일반 방문자 화면에는 아무 숫자·배지도 표시하지 않는다(관리자 모달 전용).
//   · 개인정보(IP · 쿠키 · 이메일 · 전화번호 · 기기 식별자 · fingerprint)는
//     아무것도 저장하지 않는다. 이벤트 종류·대상 키·표시 이름·리그·검색 결과 유무만 남긴다.
//   · event_type 5종: 'tab' | 'player' | 'team' | 'search' | 'client_error'
//   · client_error(최소 수집 · 세션당 최대 8건 · 같은 오류는 1회): window error · unhandledrejection ·
//     자산(SCRIPT/LINK) same-origin 로드 실패 · 감시 대상 API 실패(fetch) · 오더지 푸시 발송 실패(failed>0)를
//     (배포 교체 직후 옛 탭이 찾는 구버전 /assets 해시 청크 *.js·*.css 404 는 정상 동작이라 제외)
//     현재 화면(view)과 짧은 메시지(160자 컷 · URL/쿼리스트링/토큰/이메일/전화번호/긴 ID 마스킹)로 남긴다.
//     개인정보 0건 — Authorization · apikey · 요청 본문 · 이름 · 구독주소는 절대 싣지 않는다.
//     analytics_events 자체 요청 실패는 절대 다시 보고하지 않는다(무한 루프 원천 차단).
//   · 전송은 익명 anon 키로 INSERT(POST /rest/v1/analytics_events)만 호출하고,
//     404(테이블 미생성) · 42501(권한 없음) · 네트워크 실패는 모두 조용히 무시한다.
//     (콘솔 출력 0 · UI 블로킹 0ms)
//   · 로컬 개발(import.meta.env.DEV · localhost · 127.0.0.1) 또는 Supabase 미설정 시에는 전송하지 않는다.
//   · 관리자 조회(SELECT)·정리(DELETE)는 Supabase Auth 액세스 토큰 + RLS 로만 허용된다
//     (docs/feedback-supabase-setup.md 의 「선택: 관리자 전용 조용한 방문 통계」 SQL 참고).
//   · 비밀번호 · service_role 키 · 관리자 이메일 · 토큰은 코드에 하드코딩하지 않는다.
// ============================================================================

import { normalizeTeamKey, type EmblemManifest } from "./schedule";

export type AnalyticsEventType = "tab" | "player" | "team" | "search" | "client_error";

export type AnalyticsErrorKind =
  | "missing_table"
  | "forbidden"
  | "unauthorized"
  | "network"
  | "other";

export class AnalyticsApiError extends Error {
  kind: AnalyticsErrorKind;
  status: number;
  code: string;

  constructor(kind: AnalyticsErrorKind, message: string, status = 0, code = "") {
    super(message);
    this.name = "AnalyticsApiError";
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

export type AnalyticsRankItem = {
  key: string;
  label: string;
  league: string;
  count: number;
  zeroCount: number;
};

export type AnalyticsSummary = {
  days: number;
  since: string;
  total: number;
  capped: boolean;
  totals: { tab: number; player: number; team: number; search: number };
  topTabs: AnalyticsRankItem[];
  topPlayers: AnalyticsRankItem[];
  topTeams: AnalyticsRankItem[];
  topSearches: AnalyticsRankItem[];
  zeroResultSearches: AnalyticsRankItem[];
};

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? "")
  .trim()
  .replace(/\/+$/, "");
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();

const TABLE = "analytics_events";
const CONFIGURED = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
// 로컬 개발·로컬 호스트(localhost · 127.0.0.1 · ::1)에서는 전송하지 않는다 — 실서비스 빌드에서만 켠다.
// (기존 isLocalDev 규칙: import.meta.env.DEV || hostname 이 localhost/127.0.0.1)
export function isLocalDev(): boolean {
  try {
    if (import.meta.env.DEV) return true;
  } catch {
    // import.meta.env 접근 불가 환경
  }
  if (typeof window === "undefined") return false;
  const host = String(window.location?.hostname ?? "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

const TRACKING_ENABLED = CONFIGURED && !isLocalDev();

const MAX_KEY_LEN = 120;
const MAX_LABEL_LEN = 120;
const MAX_LEAGUE_LEN = 40;
const SEARCH_DEBOUNCE_MS = 1200;
const SEARCH_MIN_LENGTH = 2;

const ADMIN_FETCH_LIMIT = 5000;
const ADMIN_FETCH_SELECT =
  "select=created_at,event_type,target_key,label,league,has_results";
const PURGE_OLDER_THAN_DAYS = 90;

export const ANALYTICS_FETCH_LIMIT = ADMIN_FETCH_LIMIT;

export const ANALYTICS_TAB_LABELS: Record<string, string> = {
  leaderboard: "티어 랭킹",
  records: "역대 기록",
  goldglove: "골든글러브",
  team: "팀 전력",
  compare: "1:1 비교",
  schedule: "경기일정",
};

// ── 공통 유틸 ──────────────────────────────────────────────────────────────

function clampText(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function normalizeLeague(league?: string | null): string | null {
  const next = clampText(league ?? "", MAX_LEAGUE_LEN);
  return next ? next : null;
}

type AnalyticsEventPayload = {
  event_type: AnalyticsEventType;
  target_key: string;
  label: string | null;
  league: string | null;
  has_results: boolean | null;
};

// 익명 INSERT — 실패해도 아무것도 남기지 않는다(콘솔 0 · 화면 영향 0).
function sendEvent(payload: AnalyticsEventPayload): void {
  if (!TRACKING_ENABLED) return;
  try {
    const request = fetch(`${SUPABASE_URL}/rest/v1/${TABLE}`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(payload),
      keepalive: true,
      cache: "no-store",
    });
    // 404(테이블 미생성) · 42501(권한 없음) · 기타 실패 모두 조용히 넘긴다.
    void request.then(() => undefined).catch(() => undefined);
  } catch {
    // fetch 자체가 막힌 환경(동기 예외)에서도 조용히 무시
  }
}

// 같은 세션(탭) 안에서 직전 전송 키와 같으면 다시 보내지 않는다.
const lastKeyByType: Partial<
  Record<Exclude<AnalyticsEventType, "search" | "client_error">, string>
> = {};
// 검색은 같은 검색어를 세션 안에서 한 번만 보낸다.
const sentSearches = new Set<string>();
let searchTimer: ReturnType<typeof setTimeout> | null = null;

// ── 클라이언트 에러 수집 (최소 수집 · 세션당 최대 8건 · 같은 오류 1회) ──────
//   · 현재 보고 있는 화면 id 를 기억한다(useWonjuPage 가 탭/뷰 전환마다 호출).
//   · window error / unhandledrejection · 자산(SCRIPT/LINK) 404/LOAD 실패 ·
//     감시 대상 API 실패(fetch) · 오더지 푸시 발송 실패(failed > 0)를
//     event_type 'client_error' 하나로 모아 보낸다(기존 텔레그램 파이프라인 재사용).
//   · 메시지는 160자로 자르고 URL·쿼리스트링·토큰·이메일·전화번호·긴 ID 를 마스킹한다(개인정보 0건).
//   · 같은 오류 키(category + 정제된 메시지)는 세션당 1회 · 총 전송은 세션당 8건 상한.
//   · analytics_events 자체 요청 실패는 절대 다시 보고하지 않는다(무한 루프 원천 차단).
//   · Supabase 미연결/로컬 개발(localhost·127.0.0.1·DEV)에서는 TRACKING_ENABLED=false 로 완전히 무시된다.
const MAX_CLIENT_ERRORS_PER_SESSION = 8;
const MAX_ERROR_MESSAGE_LEN = 160;
const MAX_API_PATH_LEN = 100;
let currentView = "leaderboard";
let clientErrorCount = 0;
// 같은 세션에서 이미 보낸 오류 키(category|정제 메시지) — 중복 알림 폭탄 방지
const sentClientIssueKeys = new Set<string>();

/** 드로잉되는 화면 id(leaderboard·records·goldglove·team·compare·profile·schedule)를 기억 */
export function setAnalyticsView(view: string): void {
  const next = clampText(view, MAX_LEAGUE_LEN);
  if (next) currentView = next;
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_HEX_PATTERN = /\b[A-Fa-f0-9]{16,}\b/g;
// DB 발급 팀 초대토큰(대문자 영숫자 10~24자 — 기본 12자) · 레거시 WLV-4821
const INVITE_TOKEN_SEGMENT = /^(?=[A-Z0-9]*\d)[A-Z0-9]{10,24}$/;
const INVITE_TOKEN_INLINE = /\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{12}\b/g;
const LEGACY_INVITE_SEGMENT = /^[A-Z]{3}-\d{4}$/;
const SENSITIVE_KEY_PATTERN =
  /\b(authorization|apikey|api_key|access_token|refresh_token|token|secret|password|join|invite|signature|sig)\b\s*[:=]\s*(?:bearer\s+)?[^\s&]+/gi;

/**
 * URL pathname 전용 마스킹 — 쿼리스트링·해시는 받지 않는다.
 *  · UUID·긴 hex ID → :id
 *  · 12자리 초대토큰류(대문자+숫자)·WLV-4821 → :token
 */
export function maskPathname(pathname: string): string {
  const cleaned = String(pathname ?? "")
    .replace(UUID_PATTERN, ":id")
    .split("/")
    .map((seg) => {
      if (!seg) return seg;
      if (INVITE_TOKEN_SEGMENT.test(seg) || LEGACY_INVITE_SEGMENT.test(seg)) {
        return ":token";
      }
      return seg.replace(LONG_HEX_PATTERN, ":id");
    })
    .join("/");
  return cleaned.slice(0, MAX_API_PATH_LEN);
}

/** 클라이언트 오류 메시지에서 개인정보·토큰·쿼리스트링을 지운다(160자 컷). */
export function sanitizeErrorMessage(raw: unknown): string {
  return String(raw ?? "")
    .split(/\r?\n/)[0]
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\?[^\s"'<>]*/g, "")
    .replace(/#[^\s"'<>]*/g, "")
    .replace(SENSITIVE_KEY_PATTERN, "$1=[redacted]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+){0,2}\b/g, "[jwt]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\b\d{2,4}[- ]\d{3,4}[- ]\d{4}\b/g, "[num]")
    .replace(UUID_PATTERN, ":id")
    .replace(LONG_HEX_PATTERN, "[id]")
    .replace(INVITE_TOKEN_INLINE, ":token")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_ERROR_MESSAGE_LEN);
}

export type ClientIssueCategory = "api" | "resource" | "push" | "error" | (string & {});

/**
 * 클라이언트·운영 오류 1건을 기존 client_error 파이프라인(→ 텔레그램)으로 보고한다.
 *  · category: 'api' | 'resource' | 'push' | 'error' 등 짧은 분류(중복 판정 키에 사용)
 *  · message: 이미 마스킹된 짧은 문구 — 요청 본문·이름·구독주소·토큰은 절대 넘기지 않는다.
 *  · 같은 키(category + 정제 메시지)는 세션당 1회 · 세션 총 8건 상한.
 *  · 반환값: 실제로 전송 대기열에 올라갔으면 true(테스트·진단용).
 */
export function reportClientIssue(category: ClientIssueCategory, message: unknown): boolean {
  if (!TRACKING_ENABLED) return false;
  const cat = clampText(category, 24).toLowerCase() || "issue";
  const text = sanitizeErrorMessage(message);
  if (!text) return false;
  const key = `${cat}|${text}`;
  if (sentClientIssueKeys.has(key)) return false;
  if (clientErrorCount >= MAX_CLIENT_ERRORS_PER_SESSION) return false;
  sentClientIssueKeys.add(key);
  clientErrorCount += 1;
  sendEvent({
    event_type: "client_error",
    target_key: clampText(currentView, MAX_KEY_LEN) || "unknown",
    label: text,
    league: null,
    has_results: null,
  });
  return true;
}

/** 짧은 클라이언트 에러 1건 전송(세션 8건 제한 · 중복 1회 · 실패해도 조용히 무시) */
export function trackClientError(message: unknown): void {
  reportClientIssue("error", message);
}

// ── API · 자산 실패 감시 (thin fetch monitor + capture error) ───────────────

type FetchTarget = { url: URL; method: string; maskedPath: string };

function resolveFetchTarget(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  baseHref: string
): FetchTarget | null {
  try {
    let rawUrl = "";
    let method = "";
    if (typeof input === "string") rawUrl = input;
    else if (typeof URL !== "undefined" && input instanceof URL) rawUrl = input.href;
    else if (input && typeof input === "object" && "url" in input) {
      rawUrl = String((input as Request).url ?? "");
      method = String((input as Request).method ?? "");
    }
    if (!rawUrl) return null;
    const url = new URL(rawUrl, baseHref);
    const m = String(init?.method || method || "GET").toUpperCase();
    return { url, method: m, maskedPath: maskPathname(url.pathname) };
  } catch {
    return null;
  }
}

function isSupabaseHost(url: URL): boolean {
  if (/\.supabase\.co$/i.test(url.hostname)) return true;
  try {
    return Boolean(SUPABASE_URL) && url.origin === new URL(SUPABASE_URL).origin;
  } catch {
    return false;
  }
}

/** 감시 대상만 통과: same-origin /data/* · supabase /rest/v1/* · /functions/v1/* (노이즈 제외) */
function isMonitoredUrl(url: URL, pageOrigin: string): boolean {
  const path = url.pathname;
  if (!path) return false;
  // 무한 루프 원천 차단 — analytics_events 자체 요청 실패는 절대 다시 보고하지 않는다.
  if (path.includes(TABLE)) return false;
  // 인증 API(/auth/v1/*)는 정상 비로그인 401 이 흔해 노이즈 — 감시 제외
  if (path.startsWith("/auth/v1")) return false;
  if (pageOrigin && url.origin === pageOrigin) {
    return path.startsWith("/data/");
  }
  if (isSupabaseHost(url)) {
    return path.startsWith("/rest/v1/") || path.startsWith("/functions/v1/");
  }
  return false;
}

// Vite 해시 번들 청크(/assets/<name>-<hash>.js|css) — 배포로 교체되면 옛 탭의 modulepreload·script 가
// 404 를 받지만 새로고침하면 해소되는 노이즈라 [404/LOAD] 텔레그램 알림에서 제외한다.
// 해시 없는 자산(/sw.js · /favicon.svg · /manifest.webmanifest · /assets/non-hashed.js)은 계속 보고.
const HASHED_ASSET_CHUNK = /^\/assets\/.+-[A-Za-z0-9_-]{6,}\.(js|css)$/;

/** Vite 해시 번들 청크 경로인지 판별(/assets/<name>-<hash>.js|css) */
export function isHashedAssetChunk(pathname: string): boolean {
  return HASHED_ASSET_CHUNK.test(String(pathname ?? ""));
}

function reportApiFailure(status: number, target: FetchTarget): void {
  reportClientIssue("api", `[API ${status}] ${target.method} ${target.maskedPath}`);
}

/** 앱 시작 시 1회 호출 — window error / unhandledrejection / 자산 404 / API 실패 수집기 설치 (해제 함수 반환) */
export function installClientErrorTracking(): () => void {
  if (!TRACKING_ENABLED || typeof window === "undefined") return () => undefined;
  const win = window;
  const pageOrigin = String(win.location?.origin ?? "");
  const baseHref = String(win.location?.href ?? pageOrigin ?? "https://wonju-gg.github.io/");

  const onError = (event: ErrorEvent) => {
    const err = event?.error as { message?: unknown } | undefined;
    trackClientError(event?.message || err?.message || "script error");
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const reason = event?.reason as { message?: unknown } | string | undefined;
    const msg = typeof reason === "string" ? reason : reason?.message || "unhandled rejection";
    trackClientError(msg);
  };
  // ① 자산 404/로드 실패 — same-origin SCRIPT · LINK 만 보고 (이미지·외부 도메인·광고차단기 노이즈 제외)
  const onResourceError = (event: Event) => {
    try {
      const target = event?.target as
        | (EventTarget & { tagName?: unknown; src?: unknown; href?: unknown })
        | null;
      if (!target || target === (win as unknown)) return;
      const tag = String(target.tagName ?? "").toUpperCase();
      if (tag !== "SCRIPT" && tag !== "LINK") return;
      const raw = tag === "SCRIPT" ? target.src : target.href;
      if (!raw) return;
      const url = new URL(String(raw), baseHref);
      if (!pageOrigin || url.origin !== pageOrigin) return;
      // 배포 교체로 사라진 구버전 해시 청크(modulepreload·script) 404 는 알림 제외 — 진짜 자산 404 만 보고
      if (isHashedAssetChunk(url.pathname)) return;
      reportClientIssue("resource", `[404/LOAD] ${tag} ${maskPathname(url.pathname)}`);
    } catch {
      // 감시 실패가 화면을 막지 않는다
    }
  };

  win.addEventListener("error", onError);
  win.addEventListener("error", onResourceError, true);
  win.addEventListener("unhandledrejection", onRejection);

  // ② API 실패 — window.fetch 를 얇게 감싸기만 하고 원본 Response·에러·리턴값은 손대지 않는다.
  const originalFetch = win.fetch;
  let monitoredFetch: typeof win.fetch | null = null;
  if (typeof originalFetch === "function") {
    monitoredFetch = function (this: unknown, ...args: Parameters<typeof fetch>) {
      const result = originalFetch.apply(this, args);
      try {
        const target = resolveFetchTarget(
          args[0] as RequestInfo | URL,
          args[1] as RequestInit | undefined,
          baseHref
        );
        if (target && isMonitoredUrl(target.url, pageOrigin)) {
          const promise = result as Promise<Response> | undefined;
          if (promise && typeof promise.then === "function") {
            // 파생 체인에서만 관찰 — 반환은 원본 promise 그대로(본문 미소비 · 1바이트 변경 0)
            promise.then(
              (res) => {
                try {
                  const status = Number(res?.status ?? 0);
                  if (!Number.isFinite(status) || status < 400) return;
                  if (status === 401 || status === 429) return; // 정상 비로그인 확인 · COOLDOWN 60초 차단
                  reportApiFailure(status, target);
                } catch {
                  // ignore
                }
              },
              (err) => {
                try {
                  const name = String((err as { name?: unknown } | null)?.name ?? "");
                  if (name === "AbortError") return; // 화면 전환·타임아웃 취소
                  reportApiFailure(0, target);
                } catch {
                  // ignore
                }
              }
            );
          }
        }
      } catch {
        // 감시 실패가 fetch 자체를 바꾸지 않는다
      }
      return result;
    } as typeof win.fetch;
    win.fetch = monitoredFetch;
  }

  return () => {
    win.removeEventListener("error", onError);
    win.removeEventListener("error", onResourceError, true);
    win.removeEventListener("unhandledrejection", onRejection);
    if (monitoredFetch && win.fetch === monitoredFetch) {
      win.fetch = originalFetch;
    }
  };
}

// ── 트래킹 4종 ─────────────────────────────────────────────────────────────

/** 랭킹/기록실/골든글러브/팀 전력/1:1 비교 탭 전환 시 호출 */
export function trackTabView(tabId: string): void {
  if (!TRACKING_ENABLED) return;
  const key = clampText(tabId, MAX_KEY_LEN);
  if (!key) return;
  if (lastKeyByType.tab === key) return;
  lastKeyByType.tab = key;
  sendEvent({
    event_type: "tab",
    target_key: key,
    label: ANALYTICS_TAB_LABELS[key] ?? key,
    league: null,
    has_results: null,
  });
}

/** 선수 프로필 진입 시 호출 */
export function trackPlayerView(
  playerId: string,
  name: string,
  league?: string
): void {
  if (!TRACKING_ENABLED) return;
  const key = clampText(playerId, MAX_KEY_LEN);
  if (!key) return;
  if (lastKeyByType.player === key) return;
  lastKeyByType.player = key;
  sendEvent({
    event_type: "player",
    target_key: key,
    label: clampText(name, MAX_LABEL_LEN) || key,
    league: normalizeLeague(league),
    has_results: null,
  });
}

/** 팀 전력에서 특정 팀 선택/조회 시 호출 */
export function trackTeamView(teamName: string, league?: string): void {
  if (!TRACKING_ENABLED) return;
  const key = clampText(teamName, MAX_KEY_LEN);
  if (!key) return;
  if (lastKeyByType.team === key) return;
  lastKeyByType.team = key;
  sendEvent({
    event_type: "team",
    target_key: key,
    label: key,
    league: normalizeLeague(league),
    has_results: null,
  });
}

/**
 * 헤더/랭킹 검색 — 입력이 멈추고 1.2초 뒤에 보낸다.
 *  · 2글자 미만은 보내지 않는다.
 *  · 같은 검색어(소문자 기준)는 세션 안에서 한 번만 보낸다.
 *  · 빈 문자열로 호출하면 대기 중인 디바운스를 취소한다.
 */
export function trackSearch(query: string, hasResults: boolean): void {
  if (!TRACKING_ENABLED) return;
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  const display = clampText(query, MAX_LABEL_LEN);
  const key = display.toLowerCase().slice(0, MAX_KEY_LEN);
  if (key.length < SEARCH_MIN_LENGTH) return;
  searchTimer = setTimeout(() => {
    searchTimer = null;
    if (sentSearches.has(key)) return;
    sentSearches.add(key);
    sendEvent({
      event_type: "search",
      target_key: key,
      label: display,
      league: null,
      has_results: Boolean(hasResults),
    });
  }, SEARCH_DEBOUNCE_MS);
}

// ── 관리자 조회 · 집계 ─────────────────────────────────────────────────────

type AnalyticsRow = {
  event_type: AnalyticsEventType;
  target_key: string;
  label: string;
  league: string;
  has_results: boolean | null;
};

function normalizeEventRows(data: unknown[]): AnalyticsRow[] {
  const out: AnalyticsRow[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const type = r.event_type;
    if (
      type !== "tab" &&
      type !== "player" &&
      type !== "team" &&
      type !== "search"
    ) {
      continue;
    }
    const key = typeof r.target_key === "string" ? r.target_key : "";
    if (!key) continue;
    out.push({
      event_type: type,
      target_key: key,
      label: typeof r.label === "string" ? r.label : "",
      league: typeof r.league === "string" ? r.league : "",
      has_results: typeof r.has_results === "boolean" ? r.has_results : null,
    });
  }
  return out;
}

type Bucket = {
  key: string;
  label: string;
  league: string;
  count: number;
  zeroCount: number;
};

function bump(map: Map<string, Bucket>, row: AnalyticsRow, zero = false) {
  let bucket = map.get(row.target_key);
  if (!bucket) {
    bucket = {
      key: row.target_key,
      label:
        row.label ||
        (row.event_type === "tab"
          ? ANALYTICS_TAB_LABELS[row.target_key] ?? row.target_key
          : row.target_key),
      league: row.league,
      count: 0,
      zeroCount: 0,
    };
    map.set(row.target_key, bucket);
  } else {
    if (!bucket.label && row.label) bucket.label = row.label;
    if (!bucket.league && row.league) bucket.league = row.league;
  }
  bucket.count += 1;
  if (zero) bucket.zeroCount += 1;
}

function sortBuckets(map: Map<string, Bucket>, byZero = false): Bucket[] {
  return [...map.values()].sort((a, b) => {
    const av = byZero ? a.zeroCount : a.count;
    const bv = byZero ? b.zeroCount : b.count;
    return bv - av || a.label.localeCompare(b.label, "ko");
  });
}

function toRankItems(buckets: Bucket[], limit: number): AnalyticsRankItem[] {
  return buckets.slice(0, limit).map((b) => ({
    key: b.key,
    label: b.label || b.key,
    league: b.league,
    count: b.count,
    zeroCount: b.zeroCount,
  }));
}

function aggregateAnalytics(
  rows: AnalyticsRow[],
  days: number,
  since: string,
  capped: boolean
): AnalyticsSummary {
  const tabs = new Map<string, Bucket>();
  const players = new Map<string, Bucket>();
  const teams = new Map<string, Bucket>();
  const searches = new Map<string, Bucket>();
  const totals = { tab: 0, player: 0, team: 0, search: 0 };

  for (const row of rows) {
    if (row.event_type === "client_error") continue; // 클라이언트 에러는 방문 통계 집계에서 제외
    totals[row.event_type] += 1;
    if (row.event_type === "tab") bump(tabs, row);
    else if (row.event_type === "player") bump(players, row);
    else if (row.event_type === "team") bump(teams, row);
    else bump(searches, row, row.has_results === false);
  }

  const zeroResultSearches = sortBuckets(searches, true)
    .filter((b) => b.zeroCount > 0)
    .slice(0, 10)
    .map((b) => ({
      key: b.key,
      label: b.label || b.key,
      league: "",
      count: b.zeroCount,
      zeroCount: b.zeroCount,
    }));

  return {
    days,
    since,
    total: rows.length,
    capped,
    totals,
    topTabs: toRankItems(sortBuckets(tabs), 5),
    topPlayers: toRankItems(sortBuckets(players), 10),
    topTeams: toRankItems(sortBuckets(teams), 5),
    topSearches: toRankItems(sortBuckets(searches), 10),
    zeroResultSearches,
  };
}

async function toAnalyticsError(res: Response): Promise<AnalyticsApiError> {
  let code = "";
  let raw = "";
  try {
    const body: unknown = await res.json();
    if (body && typeof body === "object") {
      const b = body as Record<string, unknown>;
      code = typeof b.code === "string" ? b.code : String(b.code ?? "");
      raw = typeof b.message === "string" ? b.message : "";
    }
  } catch {
    // 본문이 JSON 이 아니어도 상태 코드만으로 안내한다.
  }
  if (res.status === 401) {
    return new AnalyticsApiError(
      "unauthorized",
      "로그인이 만료됐어요. 다시 로그인해 주세요.",
      401,
      code
    );
  }
  if (res.status === 404 || code === "42P01" || /does not exist/i.test(raw)) {
    return new AnalyticsApiError(
      "missing_table",
      "docs/feedback-supabase-setup.md 맨 아래 「선택: 관리자 전용 조용한 방문 통계」 SQL을 Supabase SQL Editor에서 실행하면 여기에 통계가 나타나요.",
      404,
      code
    );
  }
  if (res.status === 403 || code === "42501") {
    return new AnalyticsApiError(
      "forbidden",
      "analytics_events 테이블 권한이 없어요. 방문 통계 관리자 RLS SQL(select · delete 정책)이 실행됐는지 확인해 주세요.",
      res.status,
      code
    );
  }
  return new AnalyticsApiError(
    "other",
    `방문 통계를 불러오지 못했어요. 잠시 후 다시 시도해 주세요. (HTTP ${res.status})`,
    res.status,
    code
  );
}

/**
 * 관리자 전용 — 최근 N일 analytics_events 를 읽어 클라이언트에서 집계한다.
 * limit 5,000건(최신순)까지만 읽고, 그 이상이면 capped=true 로 알린다.
 */
export async function fetchAdminAnalytics(
  accessToken: string,
  days: number
): Promise<AnalyticsSummary> {
  if (!CONFIGURED) {
    throw new AnalyticsApiError(
      "other",
      "Supabase 연결이 설정되지 않았어요.",
      0
    );
  }
  const rangeDays = days >= 30 ? 30 : 7;
  const since = new Date(
    Date.now() - rangeDays * 24 * 60 * 60 * 1000
  ).toISOString();
  const query =
    `${ADMIN_FETCH_SELECT}` +
    `&created_at=gte.${encodeURIComponent(since)}` +
    `&order=created_at.desc` +
    `&limit=${ADMIN_FETCH_LIMIT}`;

  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/${TABLE}?${query}`, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
  } catch {
    throw new AnalyticsApiError(
      "network",
      "네트워크 연결을 확인하고 다시 시도해 주세요.",
      0
    );
  }
  if (!res.ok) throw await toAnalyticsError(res);

  const data: unknown = await res.json().catch(() => null);
  if (!Array.isArray(data)) {
    throw new AnalyticsApiError(
      "forbidden",
      "방문 통계를 읽을 권한이 없어요. 방문 통계 관리자 RLS SQL이 적용됐는지 확인해 주세요.",
      0
    );
  }
  const rows = normalizeEventRows(data);
  return aggregateAnalytics(
    rows,
    rangeDays,
    since,
    rows.length >= ADMIN_FETCH_LIMIT
  );
}

/**
 * 관리자 전용 — 90일(기본) 지난 방문 통계를 DELETE 로 정리한다.
 * 삭제 건수(Content-Range 총계)를 반환하고, 헤더가 없으면 null 을 반환한다.
 */
export async function purgeOldAnalytics(
  accessToken: string,
  olderThanDays: number = PURGE_OLDER_THAN_DAYS
): Promise<number | null> {
  if (!CONFIGURED) {
    throw new AnalyticsApiError(
      "other",
      "Supabase 연결이 설정되지 않았어요.",
      0
    );
  }
  const days =
    Number.isFinite(olderThanDays) && olderThanDays > 0
      ? olderThanDays
      : PURGE_OLDER_THAN_DAYS;
  const cutoff = new Date(
    Date.now() - days * 24 * 60 * 60 * 1000
  ).toISOString();

  let res: Response;
  try {
    res = await fetch(
      `${SUPABASE_URL}/rest/v1/${TABLE}?created_at=lt.${encodeURIComponent(cutoff)}`,
      {
        method: "DELETE",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${accessToken}`,
          Prefer: "return=minimal, count=exact",
        },
        cache: "no-store",
      }
    );
  } catch {
    throw new AnalyticsApiError(
      "network",
      "네트워크 연결을 확인하고 다시 시도해 주세요.",
      0
    );
  }
  if (!res.ok) throw await toAnalyticsError(res);

  const range = res.headers.get("content-range") || "";
  const slash = range.lastIndexOf("/");
  if (slash >= 0) {
    const total = Number(range.slice(slash + 1));
    if (Number.isFinite(total)) return total;
  }
  return null;
}

// ── 관리자 전용: 팀별 알림 구독 기기 수 (get_push_team_counts) ──────────────
//   · push_subscriptions 의 team_ids 를 unnest 해 팀별 구독 기기 수만 집계한다.
//   · endpoint · p256dh · auth 등 구독 주소·키와 개인정보는 절대 주고받지 않는다.
//   · 관리자 로그인 액세스 토큰 + authenticated 역할 JWT 로만 호출한다(anon 불가).
//   · 404(RPC 미실행) · 401 · 403 · 5xx · 네트워크 · 비정상 응답 → 조용히 null
//     (모달은 깨지지 않고 「팀별 구독 집계 SQL 실행 후 표시됩니다」 1줄만 표시).

/** RPC 이름 — docs/web-push-supabase-setup.md 「1-1단계 관리자 전용 팀별 알림 구독 현황」 */
export const PUSH_TEAM_COUNTS_RPC = "get_push_team_counts";
/** RPC 미실행·권한 없음 등으로 집계를 못 불러왔을 때 관리자 화면에 보이는 1줄 안내 */
export const PUSH_TEAM_COUNTS_FALLBACK = "팀별 구독 집계 SQL 실행 후 표시됩니다";
const PUSH_TEAM_COUNTS_TIMEOUT_MS = 4000;
const PUSH_TEAM_ID_MAX_LEN = 80;
const PUSH_TEAM_NAME_MAX_LEN = 40;

export type PushTeamCountRow = {
  team_id: string;
  devices: number;
};

export type PushTeamCountsSummary = {
  total_devices: number;
  teams: PushTeamCountRow[];
};

export type PushTeamNameLookup = {
  byClubId: Map<string, string>;
  byNameKey: Map<string, string>;
};

export type MappedPushTeamCount = {
  teamId: string;
  teamName: string;
  devices: number;
};

export type MappedPushTeamCounts = {
  totalDevices: number;
  teams: MappedPushTeamCount[];
  /** `WOLVES 8대 · 노블레스 5대` 요약 1줄 */
  line: string;
};

function cleanTeamText(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * RPC 응답(unknown)을 팀별 구독 기기 수 요약으로 정규화한다.
 *  · 객체가 아니거나(total_devices 없음 · teams 배열 없음) 비정상이면 null.
 *  · team_id 가 빈 문자열·80자 초과, devices 가 양의 유한수가 아니면 해당 항목만 버린다.
 *  · 같은 team_id 는 합산하고, devices 내림차순(같으면 team_id 오름차순)으로 정렬한다.
 *  · team_id·devices 외의 필드(endpoint · p256dh · auth 등)는 절대 남기지 않는다.
 */
export function normalizePushTeamCounts(
  raw: unknown
): PushTeamCountsSummary | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (
    r.total_devices === null ||
    r.total_devices === undefined ||
    r.total_devices === ""
  ) {
    return null;
  }
  const totalRaw =
    typeof r.total_devices === "number"
      ? r.total_devices
      : Number(r.total_devices);
  if (!Number.isFinite(totalRaw) || totalRaw < 0) return null;
  if (!Array.isArray(r.teams)) return null;

  const merged = new Map<string, number>();
  for (const item of r.teams) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const teamId = typeof row.team_id === "string" ? row.team_id.trim() : "";
    if (!teamId || teamId.length > PUSH_TEAM_ID_MAX_LEN) continue;
    const devRaw =
      typeof row.devices === "number" ? row.devices : Number(row.devices);
    if (!Number.isFinite(devRaw) || devRaw <= 0) continue;
    const devices = Math.round(devRaw);
    if (devices <= 0) continue;
    merged.set(teamId, (merged.get(teamId) ?? 0) + devices);
  }

  const teams: PushTeamCountRow[] = [...merged.entries()]
    .map(([team_id, devices]) => ({ team_id, devices }))
    .sort(
      (a, b) => b.devices - a.devices || a.team_id.localeCompare(b.team_id, "ko")
    );

  return { total_devices: Math.round(totalRaw), teams };
}

/**
 * team_id → 보기 좋은 팀명 매핑표를 만든다.
 *  · 1순위: 최신 시즌 공식 팀 랭킹(team_rankings_official.json)의 club_id → team (예: 3085 → WOLVES)
 *  · 2순위: 엠블럼 매니페스트(emblems/manifest.json)의 과거 팀명·약칭 별칭(원주만도사회인야구단 → WOLVES)
 *  · 팀명으로 저장된 team_id 도 정규화 키로 같은 팀명에 매핑한다.
 */
export function buildPushTeamNameLookup(
  officialRanks: unknown,
  manifest: EmblemManifest | null
): PushTeamNameLookup {
  const byClubId = new Map<string, string>();
  const byNameKey = new Map<string, string>();

  const rankData = officialRanks as {
    offense?: unknown;
    defense?: unknown;
  } | null;
  const off = Array.isArray(rankData?.offense)
    ? (rankData!.offense as Record<string, unknown>[])
    : [];
  const def = Array.isArray(rankData?.defense)
    ? (rankData!.defense as Record<string, unknown>[])
    : [];
  let latestSeason = 0;
  for (const row of [...off, ...def]) {
    const season = Number(row?.season);
    if (Number.isFinite(season) && season > latestSeason) latestSeason = season;
  }
  if (latestSeason > 0) {
    for (const row of [...off, ...def]) {
      if (Number(row?.season) !== latestSeason) continue;
      const clubId = cleanTeamText(row?.club_id);
      const teamName = cleanTeamText(row?.team);
      if (!teamName) continue;
      if (clubId && !byClubId.has(clubId)) byClubId.set(clubId, teamName);
      const key = normalizeTeamKey(teamName);
      if (key && !byNameKey.has(key)) byNameKey.set(key, teamName);
    }
  }

  if (manifest && manifest.clubs) {
    for (const [clubId, club] of Object.entries(manifest.clubs)) {
      const canonical =
        byClubId.get(clubId) ||
        cleanTeamText(club.name) ||
        cleanTeamText(club.names?.[0]) ||
        clubId;
      if (clubId && !byClubId.has(clubId)) byClubId.set(clubId, canonical);
      for (const alias of [club.name, ...(club.names ?? [])]) {
        const key = normalizeTeamKey(cleanTeamText(alias));
        if (key && !byNameKey.has(key)) byNameKey.set(key, canonical);
      }
    }
  }

  return { byClubId, byNameKey };
}

function resolvePushTeamName(
  teamId: string,
  lookup: PushTeamNameLookup
): string {
  const id = cleanTeamText(teamId);
  if (!id) return "";
  const byId = lookup.byClubId.get(id);
  if (byId) return byId;
  const byName = lookup.byNameKey.get(normalizeTeamKey(id));
  if (byName) return byName;
  return id.length > PUSH_TEAM_NAME_MAX_LEN
    ? `${id.slice(0, PUSH_TEAM_NAME_MAX_LEN - 1)}…`
    : id;
}

/**
 * 집계 요약을 팀명 매핑 + 내림차순 정렬로 바꾼다.
 *  · 같은 팀으로 매핑된 행(예: club_id `3085` 와 팀명 `WOLVES`)은 하나로 합산한다.
 *  · line 은 `WOLVES 8대 · 노블레스 5대` 형태의 요약 1줄.
 */
export function mapPushTeamCounts(
  summary: PushTeamCountsSummary,
  lookup: PushTeamNameLookup
): MappedPushTeamCounts {
  const merged = new Map<string, MappedPushTeamCount>();
  for (const row of summary.teams) {
    const teamName = resolvePushTeamName(row.team_id, lookup) || row.team_id;
    const key = normalizeTeamKey(teamName) || row.team_id;
    const existing = merged.get(key);
    if (existing) {
      existing.devices += row.devices;
    } else {
      merged.set(key, { teamId: row.team_id, teamName, devices: row.devices });
    }
  }
  const teams = [...merged.values()].sort(
    (a, b) => b.devices - a.devices || a.teamName.localeCompare(b.teamName, "ko")
  );
  const line = teams
    .map((t) => `${t.teamName} ${t.devices.toLocaleString()}대`)
    .join(" · ");
  return { totalDevices: summary.total_devices, teams, line };
}

export interface FetchPushTeamCountsDeps {
  baseUrl?: string;
  apikey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * 관리자 전용 — 팀별 알림 구독 기기 수 RPC 호출.
 *  · POST {SUPABASE_URL}/rest/v1/rpc/get_push_team_counts · body `{}`
 *  · Authorization: Bearer <관리자 액세스 토큰>, apikey: anon 공개 키
 *  · 어떤 실패(404 · 401 · 403 · 5xx · 네트워크 · 타임아웃 · 비정상 응답)에서도
 *    예외를 던지지 않고 null 을 돌려준다 → UI 는 1줄 안내만 표시.
 */
export async function fetchPushTeamCounts(
  accessToken: string,
  deps: FetchPushTeamCountsDeps = {}
): Promise<PushTeamCountsSummary | null> {
  const baseUrl = (deps.baseUrl ?? SUPABASE_URL).trim().replace(/\/+$/, "");
  const apikey = (deps.apikey ?? SUPABASE_ANON_KEY).trim();
  const token = String(accessToken ?? "").trim();
  if (!baseUrl || !apikey || !token) return null;
  const fetchImpl = deps.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!fetchImpl) return null;

  const timeoutMs =
    typeof deps.timeoutMs === "number" &&
    Number.isFinite(deps.timeoutMs) &&
    deps.timeoutMs > 0
      ? deps.timeoutMs
      : PUSH_TEAM_COUNTS_TIMEOUT_MS;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    let signal: AbortSignal | undefined;
    if (typeof AbortController === "function") {
      const controller = new AbortController();
      signal = controller.signal;
      timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // ignore
        }
      }, timeoutMs);
    }
    const res = await fetchImpl(
      `${baseUrl}/rest/v1/rpc/${PUSH_TEAM_COUNTS_RPC}`,
      {
        method: "POST",
        headers: {
          apikey,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: "{}",
        signal,
        cache: "no-store",
      }
    );
    if (!res || !res.ok) return null;
    const json: unknown = await res.json().catch(() => null);
    return normalizePushTeamCounts(json);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
