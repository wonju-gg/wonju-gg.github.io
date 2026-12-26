// ============================================================================
// WONJU.GG 조용한 방문 통계(analytics_events) — 관리자 전용
//   · 일반 방문자 화면에는 아무 숫자·배지도 표시하지 않는다(관리자 모달 전용).
//   · 개인정보(IP · 쿠키 · 이메일 · 전화번호 · 기기 식별자 · fingerprint)는
//     아무것도 저장하지 않는다. 이벤트 종류·대상 키·표시 이름·리그·검색 결과 유무만 남긴다.
//   · event_type 5종: 'tab' | 'player' | 'team' | 'search' | 'client_error'
//   · client_error(최소 수집): window error · unhandledrejection → 현재 화면(view)과 짧은 에러 메시지
//     (160자 컷 · URL/이메일/전화번호/긴 ID 마스킹)만 남긴다. 세션당 최대 3건. 개인정보 0건.
//   · 전송은 익명 anon 키로 INSERT(POST /rest/v1/analytics_events)만 호출하고,
//     404(테이블 미생성) · 42501(권한 없음) · 네트워크 실패는 모두 조용히 무시한다.
//     (콘솔 출력 0 · UI 블로킹 0ms)
//   · 로컬 개발(import.meta.env.DEV) 또는 Supabase 미설정 시에는 전송하지 않는다.
//   · 관리자 조회(SELECT)·정리(DELETE)는 Supabase Auth 액세스 토큰 + RLS 로만 허용된다
//     (docs/feedback-supabase-setup.md 의 「선택: 관리자 전용 조용한 방문 통계」 SQL 참고).
//   · 비밀번호 · service_role 키 · 관리자 이메일 · 토큰은 코드에 하드코딩하지 않는다.
// ============================================================================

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
// 로컬 개발 서버(vite dev)에서는 전송하지 않는다 — 실서비스 빌드에서만 켠다.
const TRACKING_ENABLED = CONFIGURED && !import.meta.env.DEV;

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

// ── 클라이언트 에러 수집 (최소 수집 · 세션당 최대 3건) ──────────────────────
//   · 현재 보고 있는 화면 id 를 기억한다(useWonjuPage 가 탭/뷰 전환마다 호출).
//   · window error / unhandledrejection 을 잡아 event_type 'client_error' 로 보낸다.
//   · 메시지는 160자로 자르고 URL·이메일·전화번호·긴 ID 를 마스킹한다(개인정보 0건).
//   · Supabase 미연결/로컬 개발에서는 TRACKING_ENABLED=false 라 완전히 무시된다.
const MAX_CLIENT_ERRORS_PER_SESSION = 3;
const MAX_ERROR_MESSAGE_LEN = 160;
let currentView = "leaderboard";
let clientErrorCount = 0;

/** 드로잉되는 화면 id(leaderboard·records·goldglove·team·compare·profile·schedule)를 기억 */
export function setAnalyticsView(view: string): void {
  const next = clampText(view, MAX_LEAGUE_LEN);
  if (next) currentView = next;
}

function sanitizeErrorMessage(raw: unknown): string {
  return String(raw ?? "")
    .split(/\r?\n/)[0]
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\b\d{2,4}[-\s]?\d{3,4}[-\s]?\d{4}\b/g, "[num]")
    .replace(/\b[A-Fa-f0-9]{16,}\b/g, "[id]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_ERROR_MESSAGE_LEN);
}

/** 짧은 클라이언트 에러 1건 전송(세션 3건 제한 · 실패해도 조용히 무시) */
export function trackClientError(message: unknown): void {
  if (!TRACKING_ENABLED) return;
  if (clientErrorCount >= MAX_CLIENT_ERRORS_PER_SESSION) return;
  const text = sanitizeErrorMessage(message);
  if (!text) return;
  clientErrorCount += 1;
  sendEvent({
    event_type: "client_error",
    target_key: clampText(currentView, MAX_KEY_LEN) || "unknown",
    label: text,
    league: null,
    has_results: null,
  });
}

/** 앱 시작 시 1회 호출 — window error / unhandledrejection 수집기 설치 (해제 함수 반환) */
export function installClientErrorTracking(): () => void {
  if (!TRACKING_ENABLED || typeof window === "undefined") return () => undefined;
  const onError = (event: ErrorEvent) => {
    const err = event?.error as { message?: unknown } | undefined;
    trackClientError(event?.message || err?.message || "script error");
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const reason = event?.reason as { message?: unknown } | string | undefined;
    const msg = typeof reason === "string" ? reason : reason?.message || "unhandled rejection";
    trackClientError(msg);
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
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
