import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  BarChart3,
  Bell,
  CheckCircle2,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  UserRound,
  Users,
  X,
} from "lucide-react";
import {
  ANALYTICS_FETCH_LIMIT,
  AnalyticsApiError,
  PUSH_TEAM_COUNTS_FALLBACK,
  buildPushTeamNameLookup,
  fetchAdminAnalytics,
  fetchPushTeamCounts,
  mapPushTeamCounts,
  purgeOldAnalytics,
  type AnalyticsErrorKind,
  type AnalyticsRankItem,
  type AnalyticsSummary,
  type MappedPushTeamCounts,
} from "../analytics";
import { getEmblemManifest } from "../dataClient";
import { loadTeamRankingsOfficial } from "../math/mathData";
import { BaseballSpinner } from "./BaseballSpinner";
import AdminLineupTestTab from "./AdminLineupTestTab";
import type { RosterTeam } from "../adminLineup";
import {
  OFFICER_ADMIN_APPROVE_LABEL,
  OFFICER_ADMIN_EMPTY,
  OFFICER_ADMIN_REFRESH_LABEL,
  OFFICER_ADMIN_REJECT_LABEL,
  OFFICER_ADMIN_REVOKE_LABEL,
  OFFICER_ADMIN_SECTION_TITLE,
  OFFICER_STATUS_LABELS,
  OfficerAuthError,
  decideApplicationAdmin,
  fetchAllApplicationsAdmin,
  formatAdminApplicationLine,
  sortApplicationsForAdmin,
  type OfficerAdminDecision,
  type OfficerApplication,
} from "../officerAuth";

// ============================================================================
// 「기록 정정·의견 보내기」 — 익명 · 비공개 제보함 (Supabase REST INSERT 전용)
//   · 로그인 없이 누구나 익명으로 보낼 수 있고, 운영자만 비공개로 확인한다.
//     공개 게시판(GitHub Discussions/Issues 등)으로는 아무것도 노출하지 않는다.
//   · VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY 가 설정되면
//     POST /rest/v1/feedback (Prefer: return=minimal) 로 INSERT 만 호출한다.
//   · 모달 하단 구석의 「🔒 관리자」 링크로 들어가는 관리자 화면만
//     Supabase Auth(이메일+비밀번호)로 로그인해 제보 목록 조회·삭제를 한다.
//     - 비밀번호·service_role 키·관리자 이메일·토큰은 코드에 하드코딩하지 않는다.
//     - 액세스 토큰은 sessionStorage 에만 저장한다(탭을 닫으면 자동 로그아웃).
//     - 실제 SELECT/DELETE 권한은 전적으로 Supabase RLS 정책이 강제한다
//       (docs/feedback-supabase-setup.md 의 관리자 RLS SQL 참고).
//   · 키가 아직 없으면 「제보 수신함 연결 준비 중」 안내만 표시하고
//     콘솔 오류 없이 조용히 동작한다.
// ============================================================================

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? "")
  .trim()
  .replace(/\/+$/, "");
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();

const TABLE = "feedback";
const MAX_MESSAGE = 1000;
const MIN_MESSAGE = 2;
const MAX_CONTACT = 80;
const MAX_PAGE_URL = 500;
const ADMIN_LIST_LIMIT = 100;
const ADMIN_SESSION_KEY = "wonju-gg-feedback-admin-session";
const ADMIN_PERMISSION_MESSAGE =
  "관리자 권한이 없거나 아직 관리자 RLS 정책이 적용되지 않았어요";

const CONFIGURED = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

type Category = "bug" | "data" | "idea" | "other";

const CATEGORIES: { id: Category; label: string; emoji: string }[] = [
  { id: "bug", label: "버그", emoji: "🐛" },
  { id: "data", label: "데이터 오류", emoji: "📊" },
  { id: "idea", label: "기능 제안", emoji: "💡" },
  { id: "other", label: "기타", emoji: "💬" },
];

const CATEGORY_BADGE: Record<Category, string> = {
  bug: "bg-rose-500/15 border-rose-400/40 text-rose-200",
  data: "bg-sky-500/15 border-sky-400/40 text-sky-200",
  idea: "bg-amber-500/15 border-amber-400/40 text-amber-200",
  other: "bg-white/5 border-white/15 text-ink-2",
};

function categoryMeta(id: string): {
  id: Category;
  label: string;
  emoji: string;
} {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[3];
}

// ── 관리자 세션 (sessionStorage 전용) ─────────────────────────────────────

type AdminSession = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
};

type FeedbackRow = {
  id: string;
  category: string;
  message: string;
  contact: string | null;
  page_url: string | null;
  created_at: string;
};

class AdminApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
  }
}

function sessionFromTokenResponse(data: unknown): AdminSession | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (typeof d.access_token !== "string" || !d.access_token) return null;
  const expiresIn =
    typeof d.expires_in === "number" && d.expires_in > 0 ? d.expires_in : 3600;
  return {
    accessToken: d.access_token,
    refreshToken: typeof d.refresh_token === "string" ? d.refresh_token : "",
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

function loadStoredSession(): AdminSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ADMIN_SESSION_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<AdminSession> | null;
    if (!p || typeof p.accessToken !== "string" || !p.accessToken) return null;
    const session: AdminSession = {
      accessToken: p.accessToken,
      refreshToken: typeof p.refreshToken === "string" ? p.refreshToken : "",
      expiresAt: typeof p.expiresAt === "number" ? p.expiresAt : 0,
    };
    if (session.expiresAt <= Date.now() + 5000 && !session.refreshToken) {
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

function storeSession(session: AdminSession | null) {
  if (typeof window === "undefined") return;
  try {
    if (session) {
      window.sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(session));
    } else {
      window.sessionStorage.removeItem(ADMIN_SESSION_KEY);
    }
  } catch {
    // sessionStorage 를 막아 둔 환경(프라이빗 모드 등)에서는 저장만 건너뛴다.
  }
}

async function requestPasswordLogin(
  email: string,
  password: string,
): Promise<AdminSession> {
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    throw new AdminApiError("네트워크 연결을 확인하고 다시 시도해 주세요.", 0);
  }
  if (!res.ok) {
    if (res.status === 400 || res.status === 401 || res.status === 422) {
      throw new AdminApiError(
        "이메일 또는 비밀번호가 올바르지 않아요.",
        res.status,
      );
    }
    if (res.status === 429) {
      throw new AdminApiError(
        "로그인 시도가 너무 많아요. 잠시 후 다시 시도해 주세요.",
        res.status,
      );
    }
    throw new AdminApiError(
      `로그인에 실패했어요. 잠시 후 다시 시도해 주세요. (HTTP ${res.status})`,
      res.status,
    );
  }
  const data = await res.json().catch(() => null);
  const session = sessionFromTokenResponse(data);
  if (!session) {
    throw new AdminApiError(
      "로그인 응답을 해석하지 못했어요. 잠시 후 다시 시도해 주세요.",
      0,
    );
  }
  return session;
}

async function requestRefresh(
  refreshToken: string,
): Promise<AdminSession | null> {
  if (!refreshToken) return null;
  try {
    const res = await fetch(
      `${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`,
      {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ refresh_token: refreshToken }),
      },
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return sessionFromTokenResponse(data);
  } catch {
    return null;
  }
}

const KST_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function formatKst(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const parts = KST_FORMATTER.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}.${get("month")}.${get("day")} ${get("hour")}:${get("minute")}`;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    if (host === "wonju-gg.github.io") return true;
    if (typeof window !== "undefined" && window.location && url.origin === window.location.origin) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function normalizeRows(data: unknown[]): FeedbackRow[] {
  const rows: FeedbackRow[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.message !== "string") continue;
    rows.push({
      id: r.id,
      category: typeof r.category === "string" ? r.category : "other",
      message: r.message,
      contact:
        typeof r.contact === "string" && r.contact.trim() ? r.contact : null,
      page_url:
        typeof r.page_url === "string" && r.page_url.trim() ? r.page_url : null,
      created_at: typeof r.created_at === "string" ? r.created_at : "",
    });
  }
  return rows;
}

function currentPageUrl(): string {
  if (typeof window === "undefined") return "";
  return window.location.href.slice(0, MAX_PAGE_URL);
}

type Pane = "form" | "login" | "list";
type AdminTab = "feedback" | "analytics" | "lineup";
type AnalyticsRangeDays = 7 | 30;

// ── 방문 통계(관리자 전용) 작은 표시 컴포넌트 ──────────────────────────────

function AnalyticsKpi({
  label,
  value,
  testId,
}: {
  label: string;
  value: number;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      className="min-w-0 rounded-xl border border-line bg-card-2 px-2 py-2.5 text-center"
    >
      <p className="text-[11px] font-bold text-ink-3 leading-none">
        {label}
      </p>
      <p className="mt-1.5 text-[20px] leading-none font-black text-white tabular-nums truncate">
        {value.toLocaleString()}
      </p>
    </div>
  );
}

function AnalyticsTabBars({ items }: { items: AnalyticsRankItem[] }) {
  if (items.length === 0) {
    return (
      <p className="text-[12px] text-ink-3">아직 탭 조회 기록이 없어요.</p>
    );
  }
  const max = Math.max(1, ...items.map((item) => item.count));
  return (
    <ol data-testid="analytics-top-tabs" className="space-y-2">
      {items.map((item, i) => {
        const pct = Math.max(4, Math.round((item.count / max) * 100));
        return (
          <li key={item.key} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[12px] leading-tight">
              <span className="min-w-0 truncate font-bold text-white">
                <span className="mr-1 font-mono tabular-nums text-ink-3">
                  {i + 1}
                </span>
                {item.label}
              </span>
              <span className="shrink-0 font-mono font-bold tabular-nums text-brand-soft">
                {item.count.toLocaleString()}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-canvas overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#E5B84B] to-[#B8892B]"
                style={{ width: `${pct}%` }}
              />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function AnalyticsRankRows({
  items,
  testId,
  showLeague = false,
  emptyText,
}: {
  items: AnalyticsRankItem[];
  testId: string;
  showLeague?: boolean;
  emptyText: string;
}) {
  if (items.length === 0) {
    return <p className="text-[12px] text-ink-3">{emptyText}</p>;
  }
  return (
    <ol data-testid={testId} className="space-y-1.5">
      {items.map((item, i) => (
        <li
          key={item.key}
          className="flex items-center gap-2 text-[12px] leading-tight"
        >
          <span className="w-4 shrink-0 text-right font-mono tabular-nums text-ink-3">
            {i + 1}
          </span>
          <span className="min-w-0 flex-1 truncate font-bold text-white">
            {item.label}
          </span>
          {showLeague && item.league ? (
            <span className="shrink-0 max-w-[76px] truncate rounded-md border border-line bg-canvas px-1.5 py-0.5 text-[10.5px] font-semibold text-ink-2">
              {item.league}
            </span>
          ) : null}
          <span className="w-10 shrink-0 text-right font-mono font-bold tabular-nums text-brand-soft">
            {item.count.toLocaleString()}
          </span>
        </li>
      ))}
    </ol>
  );
}

type FeedbackModalProps = {
  open: boolean;
  onClose: () => void;
  /** 관리자 전용 오더지(테스트) — 앱이 들고 있는 최신 시즌 팀별 로스터 */
  rosters?: RosterTeam[];
};

/**
 * 「기록 정정 · 의견 보내기」 모달 본체(관리자 로그인 · 방문 통계 포함).
 * 약 2,050줄의 무거운 본체라서 엔트리에서 직접 import 하지 않고,
 * 가벼운 FeedbackFab 이 첫 오픈 때 React.lazy 로 내려받아 이 컴포넌트를 띄운다.
 */
export default function FeedbackModal({ open, onClose, rosters }: FeedbackModalProps) {
  const dialogPanelRef = useRef<HTMLDivElement>(null);
  // ── 제보 작성(일반 방문자) 상태 ──
  const [category, setCategory] = useState<Category>("bug");
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  // ── 관리자 화면 상태 ──
  const [pane, setPane] = useState<Pane>("form");
  const [session, setSession] = useState<AdminSession | null>(null);
  const sessionRef = useRef<AdminSession | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [rows, setRows] = useState<FeedbackRow[] | null>(null);
  const [rowsLoaded, setRowsLoaded] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // ── 관리자 화면: [제보 목록 | 방문 통계] ──
  const [adminTab, setAdminTab] = useState<AdminTab>("feedback");
  const [analyticsDays, setAnalyticsDays] = useState<AnalyticsRangeDays>(7);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [analyticsLoadedDays, setAnalyticsLoadedDays] = useState<
    number | null
  >(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<{
    kind: AnalyticsErrorKind;
    message: string;
  } | null>(null);
  const [purgeConfirm, setPurgeConfirm] = useState(false);
  const [purging, setPurging] = useState(false);
  const [purgeMessage, setPurgeMessage] = useState<string | null>(null);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  // ── 관리자 전용: 팀별 알림 구독 기기 수(get_push_team_counts) ──
  const [pushCounts, setPushCounts] = useState<MappedPushTeamCounts | null>(
    null,
  );
  const [pushCountsLoaded, setPushCountsLoaded] = useState(false);
  const [pushCountsLoading, setPushCountsLoading] = useState(false);

  // ── 관리자 전용: 운영진 권한 신청 관리(officer_applications 실DB) ──
  const [officerApps, setOfficerApps] = useState<OfficerApplication[] | null>(
    null,
  );
  const [officerAppsLoaded, setOfficerAppsLoaded] = useState(false);
  const [officerAppsLoading, setOfficerAppsLoading] = useState(false);
  const [officerAppsError, setOfficerAppsError] = useState<string | null>(
    null,
  );
  const [officerBusyId, setOfficerBusyId] = useState<string | null>(null);

  const trimmed = message.trim();
  const length = message.length;
  const tooShort = trimmed.length < MIN_MESSAGE;
  const tooLong = length > MAX_MESSAGE;
  const canSubmit = CONFIGURED && !submitting && !tooShort && !tooLong;

  const pageUrl = useMemo(() => (open ? currentPageUrl() : ""), [open]);

  const applySession = useCallback((next: AdminSession | null) => {
    sessionRef.current = next;
    setSession(next);
    storeSession(next);
  }, []);

  // 관리자 API 공통 호출 — 만료 직전/401 이면 refresh_token 으로 한 번 갱신해 재시도한다.
  const adminFetch = useCallback(
    async (path: string, init: RequestInit = {}): Promise<Response> => {
      const current = sessionRef.current;
      if (!current) throw new AdminApiError("로그인이 필요해요.", 401);

      let active = current;
      if (active.expiresAt <= Date.now() + 60_000 && active.refreshToken) {
        const renewed = await requestRefresh(active.refreshToken);
        if (renewed) {
          active = renewed;
          applySession(renewed);
        }
      }

      const call = (s: AdminSession) =>
        fetch(`${SUPABASE_URL}${path}`, {
          ...init,
          headers: {
            ...((init.headers as Record<string, string> | undefined) ?? {}),
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${s.accessToken}`,
          },
        });

      let res: Response;
      try {
        res = await call(active);
      } catch {
        throw new AdminApiError(
          "네트워크 연결을 확인하고 다시 시도해 주세요.",
          0,
        );
      }

      if (res.status === 401 && active.refreshToken) {
        const renewed = await requestRefresh(active.refreshToken);
        if (renewed) {
          active = renewed;
          applySession(renewed);
          try {
            res = await call(active);
          } catch {
            throw new AdminApiError(
              "네트워크 연결을 확인하고 다시 시도해 주세요.",
              0,
            );
          }
        }
      }

      if (res.status === 401) {
        applySession(null);
        throw new AdminApiError(
          "로그인이 만료됐어요. 다시 로그인해 주세요.",
          401,
        );
      }
      if (res.status === 403) {
        throw new AdminApiError(ADMIN_PERMISSION_MESSAGE, 403);
      }
      return res;
    },
    [applySession],
  );

  // 「나에게만 텔레그램 테스트 발송」 — 관리자 JWT(adminFetch)로 send-lineup-test Edge Function 호출.
  // 요청 본문은 항상 관리자 본인만(target: 'admin_only')이며, 미배포(404)·에러·네트워크 실패도
  // 던지지 않고 결과만 돌려준다(AdminLineupTestTab 이 폴백 안내를 보여준다).
  const sendLineupTest = useCallback(
    async (
      payload: { text: string; target: "admin_only" },
    ): Promise<{ ok: boolean; status?: number }> => {
      try {
        const res = await adminFetch("/functions/v1/send-lineup-test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        return { ok: res.ok, status: res.status };
      } catch (err) {
        return {
          ok: false,
          status: err instanceof AdminApiError ? err.status : 0,
        };
      }
    },
    [adminFetch],
  );

  const loadRows = useCallback(async () => {
    if (!sessionRef.current) return;
    setLoadingRows(true);
    setRowsError(null);
    setDeleteError(null);
    try {
      const res = await adminFetch(
        `/rest/v1/${TABLE}?select=id,category,message,contact,page_url,created_at&order=created_at.desc&limit=${ADMIN_LIST_LIMIT}`,
        { headers: { Accept: "application/json" } },
      );
      if (!res.ok) {
        throw new AdminApiError(
          `제보 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요. (HTTP ${res.status})`,
          res.status,
        );
      }
      const data = await res.json().catch(() => null);
      if (!Array.isArray(data)) {
        throw new AdminApiError(ADMIN_PERMISSION_MESSAGE, 403);
      }
      setRows(normalizeRows(data));
      setConfirmId(null);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setRows(null);
        setRowsError(null);
        setLoginError(null);
        setLoginNotice(err.message);
        setPane("login");
      } else {
        setRowsError(
          err instanceof AdminApiError
            ? err.message
            : "제보 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
        );
      }
    } finally {
      setLoadingRows(false);
      setRowsLoaded(true);
    }
  }, [adminFetch]);

  // 목록 화면에 들어오면 한 번 불러온다.
  useEffect(() => {
    if (open && pane === "list" && session && !rowsLoaded && !loadingRows) {
      void loadRows();
    }
  }, [open, pane, session, rowsLoaded, loadingRows, loadRows]);

  // ── 방문 통계(관리자 전용) ──

  const resetAnalyticsState = useCallback(() => {
    setAdminTab("feedback");
    setAnalyticsDays(7);
    setAnalytics(null);
    setAnalyticsLoadedDays(null);
    setAnalyticsLoading(false);
    setAnalyticsError(null);
    setPurgeConfirm(false);
    setPurging(false);
    setPurgeMessage(null);
    setPurgeError(null);
    setPushCounts(null);
    setPushCountsLoaded(false);
    setPushCountsLoading(false);
    setOfficerApps(null);
    setOfficerAppsLoaded(false);
    setOfficerAppsLoading(false);
    setOfficerAppsError(null);
    setOfficerBusyId(null);
  }, []);

  // 액세스 토큰을 돌려준다. 만료가 가까우면 refresh_token 으로 한 번 미리 갱신한다.
  const getFreshAccessToken = useCallback(async (): Promise<string | null> => {
    const current = sessionRef.current;
    if (!current) return null;
    if (current.expiresAt <= Date.now() + 60_000 && current.refreshToken) {
      const renewed = await requestRefresh(current.refreshToken);
      if (renewed) {
        applySession(renewed);
        return renewed.accessToken;
      }
    }
    return current.accessToken;
  }, [applySession]);

  const loadAnalytics = useCallback(
    async (days: number) => {
      if (!sessionRef.current) return;
      setAnalyticsLoading(true);
      setAnalyticsError(null);
      setPurgeError(null);
      try {
        let token = await getFreshAccessToken();
        if (!token) return;
        let summary: AnalyticsSummary;
        try {
          summary = await fetchAdminAnalytics(token, days);
        } catch (err) {
          // 401 이면 토큰을 한 번 갱신해 재시도한다.
          if (err instanceof AnalyticsApiError && err.kind === "unauthorized") {
            const refreshToken = sessionRef.current?.refreshToken || "";
            const renewed = refreshToken
              ? await requestRefresh(refreshToken)
              : null;
            if (!renewed) throw err;
            applySession(renewed);
            token = renewed.accessToken;
            summary = await fetchAdminAnalytics(token, days);
          } else {
            throw err;
          }
        }
        if (!sessionRef.current) return;
        setAnalytics(summary);
        setAnalyticsLoadedDays(days);
      } catch (err) {
        setAnalytics(null);
        setAnalyticsLoadedDays(days);
        if (!sessionRef.current) return;
        if (err instanceof AnalyticsApiError) {
          if (err.kind === "unauthorized") {
            applySession(null);
            setRows(null);
            setRowsLoaded(false);
            setRowsError(null);
            setLoginError(null);
            setLoginNotice(err.message);
            setPane("login");
            return;
          }
          setAnalyticsError({ kind: err.kind, message: err.message });
        } else {
          setAnalyticsError({
            kind: "other",
            message:
              "방문 통계를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
          });
        }
      } finally {
        setAnalyticsLoading(false);
      }
    },
    [applySession, getFreshAccessToken],
  );

  // 방문 통계 탭을 열거나 기간을 바꾸면 해당 기간을 아직 안 불러왔을 때만 불러온다.
  useEffect(() => {
    if (!open || pane !== "list" || !session || adminTab !== "analytics") {
      return;
    }
    if (analyticsLoading || analyticsLoadedDays === analyticsDays) return;
    void loadAnalytics(analyticsDays);
  }, [
    open,
    pane,
    session,
    adminTab,
    analyticsDays,
    analyticsLoadedDays,
    analyticsLoading,
    loadAnalytics,
  ]);

  // 관리자 전용: 팀별 알림 구독 기기 수 — 실패(404·401·403·네트워크)에서는 예외 없이 null.
  const loadPushCounts = useCallback(async () => {
    if (!sessionRef.current) return;
    setPushCountsLoading(true);
    try {
      const token = await getFreshAccessToken();
      if (!token) {
        if (sessionRef.current) setPushCounts(null);
        return;
      }
      const summary = await fetchPushTeamCounts(token);
      if (!sessionRef.current) return;
      if (!summary) {
        setPushCounts(null);
        return;
      }
      // team_id → 공식 팀명 매핑(최신 공식 팀 랭킹 + 엠블럼 별칭). 실패해도 원본 ID 로 표시.
      const [officialRanks, emblemManifest] = await Promise.all([
        loadTeamRankingsOfficial().catch(() => null),
        getEmblemManifest().catch(() => null),
      ]);
      if (!sessionRef.current) return;
      setPushCounts(
        mapPushTeamCounts(
          summary,
          buildPushTeamNameLookup(officialRanks, emblemManifest),
        ),
      );
    } catch {
      if (sessionRef.current) setPushCounts(null);
    } finally {
      setPushCountsLoaded(true);
      setPushCountsLoading(false);
    }
  }, [getFreshAccessToken]);

  // 관리자 방문 통계 탭을 열 때 팀별 알림 구독 현황도 한 번 불러온다(관리자 세션에서만).
  useEffect(() => {
    if (!open || pane !== "list" || !session || adminTab !== "analytics") {
      return;
    }
    if (pushCountsLoading || pushCountsLoaded) return;
    void loadPushCounts();
  }, [
    open,
    pane,
    session,
    adminTab,
    pushCountsLoaded,
    pushCountsLoading,
    loadPushCounts,
  ]);

  // ── 운영진 권한 신청 관리(관리자 전용 · 오더지(테스트) 탭 상단) ──
  //   · 관리자 세션이 있을 때만 불러온다 · adminFetch(토큰 자동 갱신 포함)를 그대로 넘긴다.
  const loadOfficerApplications = useCallback(async () => {
    if (!sessionRef.current) return;
    setOfficerAppsLoading(true);
    setOfficerAppsError(null);
    try {
      const token = await getFreshAccessToken();
      if (!token) return;
      const list = await fetchAllApplicationsAdmin(token, {
        fetcher: adminFetch,
      });
      if (!sessionRef.current) return;
      setOfficerApps(list);
    } catch (err) {
      const status =
        err instanceof AdminApiError || err instanceof OfficerAuthError
          ? err.status
          : 0;
      if (status === 401) {
        setOfficerApps(null);
        setOfficerAppsLoaded(false);
        setLoginError(null);
        setLoginNotice(err instanceof Error ? err.message : "로그인이 만료됐어요. 다시 로그인해 주세요.");
        setPane("login");
        return;
      }
      setOfficerApps(null);
      setOfficerAppsError(
        err instanceof Error && err.message
          ? err.message
          : "권한 신청 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
      );
    } finally {
      setOfficerAppsLoading(false);
      setOfficerAppsLoaded(true);
    }
  }, [adminFetch, getFreshAccessToken]);

  // 관리자 오더지(테스트) 탭을 열면 한 번 불러온다(관리자 세션에서만).
  useEffect(() => {
    if (!open || pane !== "list" || !session || adminTab !== "lineup") {
      return;
    }
    if (officerAppsLoading || officerAppsLoaded) return;
    void loadOfficerApplications();
  }, [
    open,
    pane,
    session,
    adminTab,
    officerAppsLoaded,
    officerAppsLoading,
    loadOfficerApplications,
  ]);

  // 승인 · 거절 · 권한 해제 — 원탭으로 PATCH 후 목록을 바로 갱신한다.
  const decideOfficerApplication = useCallback(
    async (id: string, nextStatus: OfficerAdminDecision) => {
      if (officerBusyId || !sessionRef.current) return;
      setOfficerBusyId(id);
      setOfficerAppsError(null);
      try {
        const token = await getFreshAccessToken();
        if (!token) return;
        const res = await decideApplicationAdmin(token, id, nextStatus, {
          fetcher: adminFetch,
        });
        if (!sessionRef.current) return;
        if (!res.ok) {
          if (res.status === 401) {
            setOfficerApps(null);
            setOfficerAppsLoaded(false);
            setLoginError(null);
            setLoginNotice(res.message);
            setPane("login");
            return;
          }
          setOfficerAppsError(res.message);
          return;
        }
        setOfficerApps((prev) =>
          prev
            ? prev.map((a) =>
                a.id === id
                  ? res.application ?? {
                      ...a,
                      status: nextStatus,
                      decidedAt: new Date().toISOString(),
                    }
                  : a,
              )
            : prev,
        );
      } catch (err) {
        const status =
          err instanceof AdminApiError || err instanceof OfficerAuthError
            ? err.status
            : 0;
        if (status === 401) {
          setOfficerApps(null);
          setOfficerAppsLoaded(false);
          setLoginError(null);
          setLoginNotice(err instanceof Error ? err.message : "로그인이 만료됐어요. 다시 로그인해 주세요.");
          setPane("login");
          return;
        }
        setOfficerAppsError(
          err instanceof Error && err.message
            ? err.message
            : "변경하지 못했어요. 잠시 후 다시 시도해 주세요.",
        );
      } finally {
        setOfficerBusyId(null);
      }
    },
    [adminFetch, getFreshAccessToken, officerBusyId],
  );

  const changeAnalyticsDays = (days: AnalyticsRangeDays) => {
    if (analyticsDays === days) return;
    setAnalyticsDays(days);
    setAnalytics(null);
    setAnalyticsError(null);
    setAnalyticsLoadedDays(null);
    setPurgeConfirm(false);
    setPurgeMessage(null);
    setPurgeError(null);
  };

  const refreshAnalytics = () => {
    setPurgeMessage(null);
    setPurgeError(null);
    void loadAnalytics(analyticsDays);
    void loadPushCounts();
  };

  const purgeOld = async () => {
    if (purging || !sessionRef.current) return;
    setPurging(true);
    setPurgeError(null);
    setPurgeMessage(null);
    try {
      let token = await getFreshAccessToken();
      if (!token) return;
      let deleted: number | null;
      try {
        deleted = await purgeOldAnalytics(token, 90);
      } catch (err) {
        if (err instanceof AnalyticsApiError && err.kind === "unauthorized") {
          const refreshToken = sessionRef.current?.refreshToken || "";
          const renewed = refreshToken
            ? await requestRefresh(refreshToken)
            : null;
          if (!renewed) throw err;
          applySession(renewed);
          token = renewed.accessToken;
          deleted = await purgeOldAnalytics(token, 90);
        } else {
          throw err;
        }
      }
      setPurgeConfirm(false);
      setPurgeMessage(
        deleted == null
          ? "90일 지난 기록을 정리했어요."
          : deleted > 0
            ? `90일 지난 기록 ${deleted.toLocaleString()}건을 정리했어요.`
            : "정리할 90일 지난 기록이 없어요.",
      );
      // 정리 후 통계를 다시 불러온다(실패해도 위 안내는 유지).
      void loadAnalytics(analyticsDays);
    } catch (err) {
      if (err instanceof AnalyticsApiError) {
        if (err.kind === "unauthorized") {
          applySession(null);
          setRows(null);
          setRowsLoaded(false);
          setRowsError(null);
          setLoginError(null);
          setLoginNotice(err.message);
          setPane("login");
          return;
        }
        setPurgeError(err.message);
      } else {
        setPurgeError("정리에 실패했어요. 잠시 후 다시 시도해 주세요.");
      }
    } finally {
      setPurging(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    const prevActive = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    dialogPanelRef.current?.focus({ preventScroll: true });

    const focusablesOf = (el: HTMLElement) =>
      Array.from(
        el.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((node) => node.offsetParent !== null);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (confirmId) {
          setConfirmId(null);
          return;
        }
        if (purgeConfirm) {
          setPurgeConfirm(false);
          return;
        }
        if (submitting || loggingIn) return;
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogPanelRef.current) {
        // 하위 포털 모달(오더지 시트·팀원 등록 미리보기)이 열려 포커스가 밖에 있으면 가로채지 않는다
        const active = document.activeElement as HTMLElement | null;
        if (active && !dialogPanelRef.current.contains(active) && active !== document.body) {
          return;
        }
        const nodes = focusablesOf(dialogPanelRef.current);
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey) {
          if (active === first || active === dialogPanelRef.current) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      if (prevActive && typeof prevActive.focus === "function" && document.contains(prevActive)) {
        prevActive.focus({ preventScroll: true });
      }
    };
  }, [open, submitting, loggingIn, confirmId, purgeConfirm, onClose]);

  // 모달이 열릴 때마다 이전 상태를 초기화하고 저장된 관리자 세션을 복원한다.
  useEffect(() => {
    if (!open) return;
    setSent(false);
    setError(null);
    setPane("form");
    setLoginError(null);
    setLoginNotice(null);
    setPassword("");
    setConfirmId(null);
    setDeleteError(null);
    setRowsError(null);
    setRows(null);
    setRowsLoaded(false);
    resetAnalyticsState();
    const restored = loadStoredSession();
    if (restored) {
      applySession(restored);
      setPane("list");
    } else {
      applySession(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const closeModal = () => {
    if (submitting) return;
    setSent(false);
    setError(null);
    setConfirmId(null);
    setDeleteError(null);
    onClose();
  };

  const submit = async () => {
    if (submitting) return;
    const text = message.trim();
    if (text.length < MIN_MESSAGE || text.length > MAX_MESSAGE) return;
    if (!CONFIGURED) return;

    setSubmitting(true);
    setError(null);

    try {
      // INSERT 전용 — SELECT / UPDATE / DELETE 요청은 존재하지 않는다.
      const res = await fetch(`${SUPABASE_URL}/rest/v1/${TABLE}`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          category,
          message: text.slice(0, MAX_MESSAGE),
          contact: contact.trim() ? contact.trim().slice(0, MAX_CONTACT) : null,
          page_url: currentPageUrl() || null,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setMessage("");
      setContact("");
      setCategory("bug");
      setSent(true);
    } catch (err) {
      console.warn("[feedback] 전송 실패", err);
      setError(
        "전송에 실패했어요. 잠시 뒤 다시 시도해 주세요. 계속 안 되면 운영자에게 알려 주세요.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  // ── 관리자 화면 동작 ──

  const openAdmin = () => {
    setSent(false);
    setLoginError(null);
    setLoginNotice(null);
    setPassword("");
    setConfirmId(null);
    setDeleteError(null);
    resetAnalyticsState();
    const restored = loadStoredSession();
    if (restored) {
      applySession(restored);
      setRows(null);
      setRowsLoaded(false);
      setRowsError(null);
      setPane("list");
    } else {
      setPane("login");
    }
  };

  const backToForm = () => {
    setSent(false);
    setError(null);
    setLoginError(null);
    setLoginNotice(null);
    setConfirmId(null);
    setDeleteError(null);
    setPane("form");
  };

  const submitLogin = async () => {
    if (loggingIn || !CONFIGURED) return;
    const em = email.trim();
    if (!em || !password) {
      setLoginError("이메일과 비밀번호를 모두 입력해 주세요.");
      return;
    }
    setLoggingIn(true);
    setLoginError(null);
    setLoginNotice(null);
    try {
      const next = await requestPasswordLogin(em, password);
      applySession(next);
      setPassword("");
      setRows(null);
      setRowsLoaded(false);
      setRowsError(null);
      setDeleteError(null);
      setConfirmId(null);
      resetAnalyticsState();
      setPane("list");
    } catch (err) {
      setLoginError(
        err instanceof AdminApiError
          ? err.message
          : "로그인에 실패했어요. 잠시 후 다시 시도해 주세요.",
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const logout = () => {
    const token = sessionRef.current?.accessToken;
    if (token && CONFIGURED) {
      // 서버 세션 폐기는 기다리지 않고, 저장된 토큰은 즉시 지운다.
      void fetch(`${SUPABASE_URL}/auth/v1/logout`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${token}`,
        },
      }).catch(() => {});
    }
    applySession(null);
    setRows(null);
    setRowsLoaded(false);
    setRowsError(null);
    setDeleteError(null);
    setConfirmId(null);
    setPassword("");
    setLoginError(null);
    setLoginNotice("로그아웃했어요.");
    resetAnalyticsState();
    setPane("login");
  };

  const removeRow = async (id: string) => {
    if (deletingId) return;
    if (!/^[0-9a-fA-F-]{8,64}$/.test(id)) {
      setDeleteError("잘못된 제보 식별자예요.");
      return;
    }
    setDeletingId(id);
    setDeleteError(null);
    try {
      const res = await adminFetch(
        `/rest/v1/${TABLE}?id=eq.${encodeURIComponent(id)}`,
        { method: "DELETE", headers: { Prefer: "return=minimal" } },
      );
      if (!res.ok) {
        throw new AdminApiError(
          `삭제하지 못했어요. 잠시 후 다시 시도해 주세요. (HTTP ${res.status})`,
          res.status,
        );
      }
      setRows((prev) => (prev ? prev.filter((r) => r.id !== id) : prev));
      setConfirmId(null);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setRows(null);
        setRowsLoaded(false);
        setRowsError(null);
        setLoginError(null);
        setLoginNotice(err.message);
        setPane("login");
      } else {
        setDeleteError(
          err instanceof AdminApiError
            ? err.message
            : "삭제하지 못했어요. 잠시 후 다시 시도해 주세요.",
        );
      }
    } finally {
      setDeletingId(null);
    }
  };

  const totalCount = rows ? rows.length : 0;

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-[90] bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4 wgg-fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
          role="dialog"
          aria-modal="true"
          aria-label="기록 정정 · 의견 보내기"
          data-testid="feedback-modal"
        >
          <div
            ref={dialogPanelRef}
            tabIndex={-1}
            data-testid="feedback-modal-body"
            className="w-full sm:max-w-lg max-h-[88dvh] overflow-y-auto overscroll-contain touch-pan-y bg-card border border-line rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 safe-bottom-padded space-y-3 outline-none wgg-pop-in"
            style={{ WebkitOverflowScrolling: "touch" }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-black text-white flex items-center gap-2">
                {pane === "form" && (
                  <>
                    <MessageSquarePlus className="w-4 h-4 text-brand-soft" />
                    기록 정정 · 의견 보내기
                  </>
                )}
                {pane === "login" && (
                  <>
                    <ShieldCheck className="w-4 h-4 text-brand-soft" />
                    관리자 로그인
                  </>
                )}
                {pane === "list" && (
                  <>
                    <Lock className="w-4 h-4 text-brand-soft" />
                    {adminTab === "analytics"
                      ? "관리자 전용 방문 통계"
                      : adminTab === "lineup"
                        ? "관리자 전용 오더지(테스트)"
                        : "관리자 전용 제보함"}
                  </>
                )}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                disabled={submitting}
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg hover:bg-white/10 text-ink-2 hover:text-white disabled:opacity-40 active:scale-[0.98] motion-reduce:active:scale-100"
                aria-label="닫기"
                data-testid="feedback-close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* ───────────────────────── 1) 일반 방문자: 제보 작성 ───────────────────────── */}
            {pane === "form" && (
              <>
                {/* 상단 안내 */}
                <div
                  data-testid="feedback-notice"
                  className="flex items-start gap-2 rounded-xl border border-brand/30 bg-brand/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-slate-100"
                >
                  <Lock className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brand-soft" />
                  <span>
                    로그인 없이 익명으로 전송되며,{" "}
                    <b className="text-white">운영자만 비공개로 확인</b>합니다.
                  </span>
                </div>

                {sent ? (
                  /* 접수 완료 */
                  <div
                    data-testid="feedback-success"
                    className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-6 text-center space-y-2"
                  >
                    <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-300" />
                    <p className="text-sm font-black text-white">
                      비공개로 접수했어요
                    </p>
                    <p className="text-[11.5px] leading-relaxed text-ink-2">
                      소중한 제보 감사합니다. 운영자만 확인하며, 연락처를 남기신
                      경우에만 답변을 드려요.
                    </p>
                    <div className="pt-1 flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={closeModal}
                        className="h-9 px-4 rounded-lg bg-brand hover:brightness-110 text-white text-xs font-bold"
                      >
                        닫기
                      </button>
                      <button
                        type="button"
                        onClick={() => setSent(false)}
                        className="h-9 px-3 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-ink-2 hover:text-white text-xs font-bold"
                      >
                        하나 더 보내기
                      </button>
                    </div>
                  </div>
                ) : (
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submit();
                    }}
                  >
                    {!CONFIGURED && (
                      <div
                        data-testid="feedback-unconfigured"
                        className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-100"
                      >
                        <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        <span>
                          <b className="text-white">제보 수신함 연결 준비 중</b>
                          <br />
                          지금은 제보를 보낼 수 없어요. 곧 열릴 예정이니 조금만
                          기다려 주세요.
                        </span>
                      </div>
                    )}

                    {/* 분류 */}
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-ink-2">
                        어떤 제보인가요?
                      </p>
                      <div
                        className="flex flex-wrap gap-1.5"
                        role="group"
                        aria-label="제보 분류"
                      >
                        {CATEGORIES.map((c) => {
                          const active = category === c.id;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => setCategory(c.id)}
                              aria-pressed={active}
                              data-testid={`feedback-category-${c.id}`}
                              className={`h-8 px-2.5 rounded-lg text-[11.5px] font-bold border transition-colors ${
                                active
                                  ? "bg-brand/25 border-brand/60 text-white"
                                  : "bg-card-2 border-line text-ink-2 hover:text-white"
                              }`}
                            >
                              {c.emoji} {c.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 내용 */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="feedback-message"
                          className="text-[11px] font-bold text-ink-2"
                        >
                          내용 <span className="text-rose-300">*</span>
                        </label>
                        <span
                          className={`text-[10.5px] font-mono ${
                            tooLong ? "text-rose-300" : "text-ink-3"
                          }`}
                        >
                          {length.toLocaleString()} /{" "}
                          {MAX_MESSAGE.toLocaleString()}
                        </span>
                      </div>
                      <textarea
                        id="feedback-message"
                        data-testid="feedback-message"
                        value={message}
                        onChange={(e) =>
                          setMessage(e.target.value.slice(0, MAX_MESSAGE))
                        }
                        rows={5}
                        maxLength={MAX_MESSAGE}
                        placeholder={
                          "어떤 점을 고치면 좋을지 적어 주세요.\n(예: ○○ 선수 2026년 타율이 실제 기록과 달라요)"
                        }
                        className="w-full resize-y min-h-[104px] bg-canvas border border-line rounded-lg px-3 py-2.5 text-xs leading-relaxed text-white placeholder:text-ink-3 outline-none focus:border-brand"
                      />
                      <p className="text-[10.5px] text-ink-3 leading-relaxed flex items-start gap-1">
                        <span className="shrink-0">🔗</span>
                        <span className="min-w-0 break-all">
                          현재 페이지 주소가 함께 첨부돼요
                          {pageUrl ? (
                            <>
                              {": "}
                              <span className="font-mono text-ink-2">
                                {pageUrl}
                              </span>
                            </>
                          ) : (
                            "."
                          )}
                        </span>
                      </p>
                      {tooLong && (
                        <p className="text-[11px] text-rose-300 font-bold">
                          내용은 최대 {MAX_MESSAGE.toLocaleString()}자까지 보낼
                          수 있어요.
                        </p>
                      )}
                    </div>

                    {/* 연락처 */}
                    <div className="space-y-1.5">
                      <label
                        htmlFor="feedback-contact"
                        className="block text-[11px] font-bold text-ink-2"
                      >
                        연락처 / 이름{" "}
                        <span className="font-normal text-ink-3">(선택)</span>
                      </label>
                      <input
                        id="feedback-contact"
                        data-testid="feedback-contact"
                        type="text"
                        value={contact}
                        onChange={(e) =>
                          setContact(e.target.value.slice(0, MAX_CONTACT))
                        }
                        maxLength={MAX_CONTACT}
                        autoComplete="off"
                        placeholder="답변받고 싶을 때만 적어 주세요"
                        className="w-full bg-canvas border border-line rounded-lg px-3 py-2.5 text-xs text-white placeholder:text-ink-3 outline-none focus:border-brand"
                      />
                    </div>

                    {error && (
                      <p
                        role="alert"
                        data-testid="feedback-error"
                        className="text-[11px] text-rose-300 font-bold leading-relaxed"
                      >
                        {error}
                      </p>
                    )}

                    <button
                      type="submit"
                      data-testid="feedback-submit"
                      disabled={!canSubmit}
                      className="w-full h-10 rounded-xl bg-brand hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] motion-reduce:active:scale-100"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {submitting ? "보내는 중..." : "비공개로 보내기"}
                    </button>

                    <p className="text-[10.5px] text-ink-3 leading-relaxed">
                      ※ 전화번호·생년월일 등 민감한 개인정보는 적지 마세요. 제보
                      내용은 운영자만 확인하며 공개 게시판에는 올라가지
                      않습니다.
                    </p>
                  </form>
                )}

                {/* 모달 하단 구석 — 작고 담백한 관리자 진입 링크 */}
                <div className="flex items-center justify-end pt-0.5">
                  <button
                    type="button"
                    onClick={openAdmin}
                    data-testid="feedback-admin-link"
                    className="text-xs text-slate-400 hover:text-slate-200 transition-colors"
                    aria-label="관리자 전용 제보함 열기"
                  >
                    🔒 관리자
                  </button>
                </div>
              </>
            )}

            {/* ───────────────────────── 2) 관리자 로그인 ───────────────────────── */}
            {pane === "login" && (
              <div className="space-y-3" data-testid="feedback-admin-login">
                <button
                  type="button"
                  onClick={backToForm}
                  data-testid="feedback-admin-back"
                  className="inline-flex items-center gap-1 h-8 px-2 -ml-1 rounded-lg text-xs font-bold text-ink-2 hover:text-white hover:bg-white/5"
                >
                  ← 제보 작성으로
                </button>

                {!CONFIGURED && (
                  <div
                    data-testid="feedback-admin-unconfigured"
                    className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-100"
                  >
                    <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    <span>
                      <b className="text-white">관리자 로그인 준비 중</b>
                      <br />
                      제보 수신함 연결이 완료되면 관리자 로그인을 사용할 수
                      있어요.
                    </span>
                  </div>
                )}

                <div className="flex items-start gap-2 rounded-xl border border-brand/30 bg-brand/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-slate-100">
                  <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brand-soft" />
                  <span>
                    운영자 계정으로 로그인하면 접수된 제보를 확인하고 삭제할 수
                    있어요. 로그인 정보는{" "}
                    <b className="text-white">이 탭을 닫으면 자동으로 해제</b>
                    됩니다.
                  </span>
                </div>

                {loginNotice && !loginError && (
                  <p
                    data-testid="feedback-admin-notice"
                    className="rounded-lg border border-line bg-card-2 px-3 py-2 text-[12px] leading-relaxed text-ink-2"
                  >
                    {loginNotice}
                  </p>
                )}

                <form
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitLogin();
                  }}
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="feedback-admin-email"
                      className="block text-[11px] font-bold text-ink-2"
                    >
                      관리자 이메일
                    </label>
                    <input
                      id="feedback-admin-email"
                      data-testid="feedback-admin-email"
                      type="email"
                      inputMode="email"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={loggingIn}
                      placeholder="admin@example.com"
                      className="w-full bg-canvas border border-line rounded-lg px-3 py-2.5 text-xs text-white placeholder:text-ink-3 outline-none focus:border-brand disabled:opacity-60"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="feedback-admin-password"
                      className="block text-[11px] font-bold text-ink-2"
                    >
                      비밀번호
                    </label>
                    <input
                      id="feedback-admin-password"
                      data-testid="feedback-admin-password"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={loggingIn}
                      placeholder="비밀번호"
                      className="w-full bg-canvas border border-line rounded-lg px-3 py-2.5 text-xs text-white placeholder:text-ink-3 outline-none focus:border-brand disabled:opacity-60"
                    />
                  </div>

                  {loginError && (
                    <p
                      role="alert"
                      data-testid="feedback-admin-error"
                      className="text-[12px] text-rose-300 font-bold leading-relaxed"
                    >
                      {loginError}
                    </p>
                  )}

                  <button
                    type="submit"
                    data-testid="feedback-admin-submit"
                    disabled={
                      !CONFIGURED ||
                      loggingIn ||
                      !email.trim() ||
                      password.length === 0
                    }
                    className="w-full h-10 rounded-xl bg-brand hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                  >
                    {loggingIn ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <LogIn className="w-3.5 h-3.5" />
                    )}
                    {loggingIn ? "로그인 중..." : "로그인"}
                  </button>
                </form>

                <p className="text-[12px] text-ink-3 leading-relaxed">
                  ※ 비밀번호는 저장하지 않으며, 접근 권한은 Supabase RLS
                  정책으로 운영자 계정만 허용됩니다.
                </p>
              </div>
            )}

            {/* ───────────────────────── 3) 관리자 전용: 제보 목록 | 방문 통계 ───────────────────────── */}
            {pane === "list" && (
              <div className="space-y-3" data-testid="feedback-admin-panel">
                {/* 상단 탭: 제보 목록 | 방문 통계 | 오더지(테스트) — 오더지 탭은 관리자 세션이 있을 때만 보인다 */}
                <div
                  className="grid grid-cols-3 gap-1 min-h-[44px] items-stretch bg-card-2/70 border border-line/70 p-1 rounded-xl"
                  role="tablist"
                  aria-label="관리자 화면 선택"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={adminTab === "feedback"}
                    data-testid="admin-tab-feedback"
                    onClick={() => setAdminTab("feedback")}
                    className={`min-h-[36px] rounded-lg text-sm font-bold whitespace-nowrap transition-colors ${
                      adminTab === "feedback"
                        ? "bg-slate-100 text-slate-900 shadow-sm"
                        : "text-ink-2 hover:text-white"
                    }`}
                  >
                    제보 목록
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={adminTab === "analytics"}
                    data-testid="admin-tab-analytics"
                    onClick={() => setAdminTab("analytics")}
                    className={`min-h-[36px] rounded-lg text-sm font-bold whitespace-nowrap transition-colors inline-flex items-center justify-center gap-1.5 ${
                      adminTab === "analytics"
                        ? "bg-slate-100 text-slate-900 shadow-sm"
                        : "text-ink-2 hover:text-white"
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    방문 통계
                  </button>
                  {session && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={adminTab === "lineup"}
                      data-testid="admin-tab-lineup"
                      onClick={() => setAdminTab("lineup")}
                      className={`min-h-[36px] px-1 rounded-lg text-[13px] font-bold whitespace-nowrap transition-colors ${
                        adminTab === "lineup"
                          ? "bg-slate-100 text-slate-900 shadow-sm"
                          : "text-ink-2 hover:text-white"
                      }`}
                    >
                      오더지(테스트)
                    </button>
                  )}
                </div>

                {/* ── 3-A) 제보 목록 ── */}
                {adminTab === "feedback" && (
                  <>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    data-testid="feedback-admin-count"
                    className="text-xs font-black text-white mr-auto"
                  >
                    총{" "}
                    {loadingRows && !rows ? "-" : totalCount.toLocaleString()}건
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadRows()}
                    disabled={loadingRows}
                    data-testid="feedback-admin-refresh"
                    className="h-8 px-2 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-[12px] font-bold text-ink-2 hover:text-white inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${loadingRows ? "animate-spin" : ""}`}
                    />
                    새로고침
                  </button>
                  <button
                    type="button"
                    onClick={logout}
                    data-testid="feedback-admin-logout"
                    className="h-8 px-2 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-[12px] font-bold text-ink-2 hover:text-white inline-flex items-center gap-1"
                  >
                    <LogOut className="w-3 h-3" />
                    로그아웃
                  </button>
                  <button
                    type="button"
                    onClick={backToForm}
                    data-testid="feedback-admin-back-form"
                    className="h-8 px-2 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-[12px] font-bold text-ink-2 hover:text-white inline-flex items-center gap-1"
                  >
                    ← 제보 작성
                  </button>
                </div>

                {deleteError && (
                  <p
                    role="alert"
                    data-testid="feedback-admin-delete-error"
                    className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200 font-bold leading-relaxed"
                  >
                    {deleteError}
                  </p>
                )}

                {loadingRows && !rows && (
                  <div className="rounded-xl border border-line bg-card-2 px-4 py-8 text-center text-xs text-ink-2 inline-flex w-full items-center justify-center gap-2">
                    <BaseballSpinner size={14} />
                    불러오는 중...
                  </div>
                )}

                {rowsError && (
                  <div
                    role="alert"
                    data-testid="feedback-admin-rows-error"
                    className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-3 space-y-2"
                  >
                    <p className="text-[12px] text-rose-200 font-bold leading-relaxed">
                      {rowsError}
                    </p>
                    <button
                      type="button"
                      onClick={() => void loadRows()}
                      disabled={loadingRows}
                      className="h-8 px-3 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-[12px] font-bold text-ink-2 hover:text-white"
                    >
                      다시 시도
                    </button>
                  </div>
                )}

                {rows && rows.length === 0 && (
                  <div
                    data-testid="feedback-admin-empty"
                    className="rounded-xl border border-line bg-card-2 px-4 py-8 text-center space-y-1.5"
                  >
                    <p className="text-xs font-bold text-white">
                      아직 접수된 제보가 없어요
                    </p>
                    <p className="text-[12px] leading-relaxed text-ink-3">
                      제보가 있는데도 비어 보이면 Supabase에 관리자 RLS 정책이
                      적용됐는지 확인해 주세요.
                    </p>
                  </div>
                )}

                {rows && rows.length > 0 && (
                  <div className="space-y-2" data-testid="feedback-admin-list">
                    {rows.map((r) => {
                      const cat = categoryMeta(r.category);
                      const confirming = confirmId === r.id;
                      return (
                        <article
                          key={r.id}
                          data-testid="feedback-admin-item"
                          className="rounded-xl border border-line bg-card-2 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`shrink-0 inline-flex items-center h-6 px-2 rounded-md border text-[12px] font-bold ${
                                  CATEGORY_BADGE[cat.id]
                                }`}
                              >
                                {cat.emoji} {cat.label}
                              </span>
                              <time
                                dateTime={r.created_at || undefined}
                                className="text-[12px] text-ink-3 truncate"
                              >
                                {r.created_at ? formatKst(r.created_at) : "-"}
                              </time>
                            </div>
                            {!confirming && (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmId(r.id);
                                  setDeleteError(null);
                                }}
                                disabled={deletingId !== null}
                                data-testid="feedback-admin-delete"
                                className="shrink-0 inline-flex items-center gap-1 h-7 px-1.5 rounded-md text-[12px] font-bold text-ink-3 hover:text-rose-300 disabled:opacity-40"
                              >
                                <Trash2 className="w-3 h-3" />
                                삭제
                              </button>
                            )}
                          </div>

                          <p className="text-xs leading-relaxed text-white whitespace-pre-wrap break-words">
                            {r.message}
                          </p>

                          {(r.contact || r.page_url) && (
                            <div className="space-y-1 border-t border-line pt-2">
                              {r.contact && (
                                <p className="text-[12px] text-ink-2 break-words">
                                  <span className="text-ink-3">연락처</span> ·{" "}
                                  {r.contact}
                                </p>
                              )}
                              {r.page_url &&
                                (isHttpUrl(r.page_url) ? (
                                  <a
                                    href={r.page_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block text-[12px] text-brand-soft underline underline-offset-2 break-all"
                                  >
                                    {r.page_url}
                                  </a>
                                ) : (
                                  <p className="text-[12px] text-ink-3 break-all">
                                    {r.page_url}
                                  </p>
                                ))}
                            </div>
                          )}

                          {confirming && (
                            <div
                              data-testid="feedback-admin-delete-confirm"
                              className="flex flex-wrap items-center justify-end gap-1.5 border-t border-line pt-2"
                            >
                              <span className="text-[12px] font-bold text-rose-300 mr-auto">
                                정말 삭제?
                              </span>
                              <button
                                type="button"
                                onClick={() => setConfirmId(null)}
                                disabled={deletingId === r.id}
                                className="h-7 px-2.5 rounded-md bg-card border border-line text-[12px] font-bold text-ink-2 hover:text-white disabled:opacity-40"
                              >
                                취소
                              </button>
                              <button
                                type="button"
                                onClick={() => void removeRow(r.id)}
                                disabled={deletingId === r.id}
                                data-testid="feedback-admin-delete-confirm-yes"
                                className="h-7 px-2.5 rounded-md bg-rose-600/80 hover:bg-rose-600 text-[12px] font-bold text-white inline-flex items-center gap-1 disabled:opacity-50"
                              >
                                {deletingId === r.id ? (
                                  <>
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    삭제 중...
                                  </>
                                ) : (
                                  "확인"
                                )}
                              </button>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}

                <p className="text-[12px] text-ink-3 leading-relaxed">
                  최신순 최대 {ADMIN_LIST_LIMIT}건 · 삭제한 제보는 되돌릴 수
                  없어요.
                </p>
                  </>
                )}

                {/* ── 3-C) 오더지(테스트) (관리자 세션 전용 · 방문자 화면에는 표시되지 않음) ── */}
                {adminTab === "lineup" && session && (
                  <div className="space-y-3" data-testid="admin-lineup">
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={logout}
                        data-testid="lineup-admin-logout"
                        className="h-8 px-2 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-[12px] font-bold text-ink-2 hover:text-white inline-flex items-center gap-1"
                      >
                        <LogOut className="w-3 h-3" />
                        로그아웃
                      </button>
                      <button
                        type="button"
                        onClick={backToForm}
                        data-testid="lineup-admin-back-form"
                        className="h-8 px-2 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-[12px] font-bold text-ink-2 hover:text-white inline-flex items-center gap-1"
                      >
                        ← 제보 작성
                      </button>
                    </div>

                    {/* ── 운영진 권한 신청 관리 (관리자 전용 · officer_applications 실DB) ── */}
                    <section
                      data-testid="admin-officer-applications"
                      aria-label={OFFICER_ADMIN_SECTION_TITLE}
                      className="space-y-2 rounded-xl border border-brand/50 bg-card-2 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="flex min-w-0 items-center gap-1.5 truncate text-[13px] font-black text-white">
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand-soft" />
                          <span className="truncate">{OFFICER_ADMIN_SECTION_TITLE}</span>
                        </h3>
                        <button
                          type="button"
                          onClick={() => void loadOfficerApplications()}
                          disabled={officerAppsLoading}
                          data-testid="admin-officer-refresh"
                          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line bg-card px-2 text-[12px] font-bold text-ink-2 hover:text-white disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${officerAppsLoading ? "animate-spin" : ""}`}
                          />
                          {OFFICER_ADMIN_REFRESH_LABEL}
                        </button>
                      </div>

                      {officerAppsLoading && !officerApps && (
                        <p className="inline-flex items-center gap-1.5 text-[12px] text-ink-3">
                          <BaseballSpinner size={14} />
                          권한 신청 불러오는 중...
                        </p>
                      )}

                      {officerAppsError && (
                        <div
                          role="alert"
                          data-testid="admin-officer-error"
                          className="space-y-1.5 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2"
                        >
                          <p className="text-[12px] leading-relaxed font-bold text-rose-200">
                            {officerAppsError}
                          </p>
                          <button
                            type="button"
                            onClick={() => void loadOfficerApplications()}
                            disabled={officerAppsLoading}
                            className="h-8 rounded-lg border border-line bg-card-2 px-3 text-[12px] font-bold text-ink-2 hover:text-white disabled:opacity-50"
                          >
                            다시 시도
                          </button>
                        </div>
                      )}

                      {officerApps && officerApps.length === 0 && (
                        <p data-testid="admin-officer-empty" className="text-[12px] text-ink-3">
                          {OFFICER_ADMIN_EMPTY}
                        </p>
                      )}

                      {officerApps && officerApps.length > 0 && (
                        <ul data-testid="admin-officer-list" className="space-y-2">
                          {sortApplicationsForAdmin(officerApps).map((app) => {
                            const busy = officerBusyId !== null;
                            return (
                              <li
                                key={app.id}
                                data-testid={`admin-officer-item-${app.id}`}
                                data-status={app.status}
                                className="space-y-1.5 rounded-lg border border-line bg-card px-2.5 py-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <p
                                    data-testid={`admin-officer-line-${app.id}`}
                                    className="min-w-0 flex-1 text-[12.5px] leading-snug font-black break-words text-white"
                                  >
                                    {formatAdminApplicationLine(app)}
                                  </p>
                                  <span
                                    data-testid={`admin-officer-status-${app.id}`}
                                    className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${
                                      app.status === "pending"
                                        ? "border-amber-400/40 bg-amber-400/10 text-amber-200"
                                        : app.status === "approved"
                                          ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200"
                                          : app.status === "rejected"
                                            ? "border-rose-400/40 bg-rose-500/10 text-rose-200"
                                            : "border-line bg-card-2 text-ink-2"
                                    }`}
                                  >
                                    {OFFICER_STATUS_LABELS[app.status]}
                                  </span>
                                </div>
                                {app.status === "pending" && (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      data-testid={`admin-officer-approve-${app.id}`}
                                      onClick={() =>
                                        void decideOfficerApplication(app.id, "approved")
                                      }
                                      disabled={busy}
                                      className="h-9 flex-1 rounded-lg bg-emerald-600/85 text-[12.5px] font-black text-white transition-[filter] hover:brightness-110 disabled:opacity-50 active:scale-[0.98] motion-reduce:active:scale-100"
                                    >
                                      {OFFICER_ADMIN_APPROVE_LABEL}
                                    </button>
                                    <button
                                      type="button"
                                      data-testid={`admin-officer-reject-${app.id}`}
                                      onClick={() =>
                                        void decideOfficerApplication(app.id, "rejected")
                                      }
                                      disabled={busy}
                                      className="h-9 flex-1 rounded-lg border border-rose-400/50 bg-rose-500/10 text-[12.5px] font-black text-rose-200 disabled:opacity-50 active:scale-[0.98] motion-reduce:active:scale-100"
                                    >
                                      {OFFICER_ADMIN_REJECT_LABEL}
                                    </button>
                                  </div>
                                )}
                                {app.status === "approved" && (
                                  <button
                                    type="button"
                                    data-testid={`admin-officer-revoke-${app.id}`}
                                    onClick={() =>
                                      void decideOfficerApplication(app.id, "revoked")
                                    }
                                    disabled={busy}
                                    className="h-9 w-full rounded-lg border border-line bg-card-2 text-[12.5px] font-bold text-ink-2 transition-colors hover:text-white disabled:opacity-50 active:scale-[0.98] motion-reduce:active:scale-100"
                                  >
                                    {OFFICER_ADMIN_REVOKE_LABEL}
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>

                    <AdminLineupTestTab rosters={rosters} isAdmin={Boolean(session)} onSendTest={sendLineupTest} />
                  </div>
                )}

                {/* ── 3-B) 방문 통계 (관리자 전용 · 방문자 화면에는 표시되지 않음) ── */}
                {adminTab === "analytics" && (
                  <div className="space-y-3" data-testid="admin-analytics">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div
                        className="inline-flex items-center h-8 p-0.5 rounded-lg bg-card-2 border border-line"
                        role="group"
                        aria-label="방문 통계 기간"
                      >
                        {([7, 30] as const).map((d) => {
                          const active = analyticsDays === d;
                          return (
                            <button
                              key={d}
                              type="button"
                              aria-pressed={active}
                              data-testid={`analytics-range-${d}`}
                              onClick={() => changeAnalyticsDays(d)}
                              className={`h-7 px-2 rounded-md text-[12px] font-bold transition-colors whitespace-nowrap ${
                                active
                                  ? "bg-slate-100 text-slate-900 shadow-sm"
                                  : "text-ink-2 hover:text-white"
                              }`}
                            >
                              최근 {d}일
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={refreshAnalytics}
                        disabled={analyticsLoading}
                        data-testid="analytics-refresh"
                        className="h-8 px-2 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-[12px] font-bold text-ink-2 hover:text-white inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${analyticsLoading ? "animate-spin" : ""}`}
                        />
                        새로고침
                      </button>
                      <button
                        type="button"
                        onClick={logout}
                        data-testid="feedback-admin-logout"
                        className="h-8 px-2 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-[12px] font-bold text-ink-2 hover:text-white inline-flex items-center gap-1"
                      >
                        <LogOut className="w-3 h-3" />
                        로그아웃
                      </button>
                      <button
                        type="button"
                        onClick={backToForm}
                        data-testid="feedback-admin-back-form"
                        className="h-8 px-2 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-[12px] font-bold text-ink-2 hover:text-white inline-flex items-center gap-1"
                      >
                        ← 제보 작성
                      </button>
                    </div>

                    {/* ── 관리자 전용: 팀별 알림 구독 기기 수 (개수만 · 개인정보 0) ── */}
                    <section
                      className="rounded-xl border border-line bg-card-2 p-3 space-y-2"
                      data-testid="admin-push-team-counts"
                      aria-label="팀별 알림 구독 현황"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[12px] font-black text-white inline-flex items-center gap-1.5">
                          <Bell className="w-3.5 h-3.5 text-brand-soft" />
                          팀별 알림 구독 현황
                        </h3>
                        {pushCounts && (
                          <span
                            data-testid="push-team-total"
                            className="shrink-0 text-[11.5px] font-mono font-bold tabular-nums text-brand-soft"
                          >
                            총 {pushCounts.totalDevices.toLocaleString()}대
                          </span>
                        )}
                      </div>

                      {!pushCounts &&
                        (pushCountsLoading || !pushCountsLoaded) && (
                          <p className="text-[12px] text-ink-3 inline-flex items-center gap-1.5">
                            <BaseballSpinner size={14} />
                            알림 구독 현황 불러오는 중...
                          </p>
                        )}

                      {!pushCountsLoading &&
                        pushCountsLoaded &&
                        !pushCounts && (
                          <p
                            data-testid="push-team-fallback"
                            className="text-[12px] text-ink-3 leading-relaxed"
                          >
                            {PUSH_TEAM_COUNTS_FALLBACK}
                          </p>
                        )}

                      {pushCounts && (
                        <>
                          {pushCounts.teams.length === 0 ? (
                            <p
                              data-testid="push-team-empty"
                              className="text-[12px] text-ink-3 leading-relaxed"
                            >
                              {pushCounts.totalDevices === 0
                                ? "아직 알림 구독 기기가 없어요."
                                : "팀을 선택한 구독 기기가 없어요."}
                            </p>
                          ) : (
                            <ul
                              className="flex flex-wrap gap-1.5"
                              data-testid="push-team-list"
                              aria-label={pushCounts.line}
                            >
                              {pushCounts.teams.map((t) => (
                                <li
                                  key={t.teamId}
                                  data-testid="push-team-item"
                                  className="inline-flex items-center gap-1 max-w-full rounded-lg border border-line bg-canvas px-2 py-1 text-[12px] leading-tight"
                                >
                                  <span className="truncate font-bold text-white">
                                    {t.teamName}
                                  </span>
                                  <span className="shrink-0 font-mono font-bold tabular-nums text-brand-soft">
                                    {t.devices.toLocaleString()}대
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                          <p className="text-[11px] text-ink-3 leading-relaxed">
                            구독 주소·개인정보 없이 팀별 기기 수만
                            집계해요. 1대가 북원·영서 2팀을 구독하면 팀별
                            합계가 총 기기 수보다 클 수 있어요.
                          </p>
                        </>
                      )}
                    </section>

                    {analyticsLoading && !analytics && (
                      <div className="rounded-xl border border-line bg-card-2 px-4 py-8 text-center text-xs text-ink-2 inline-flex w-full items-center justify-center gap-2">
                        <BaseballSpinner size={14} />
                        방문 통계 불러오는 중...
                      </div>
                    )}

                    {analyticsError && (
                      <div
                        role="alert"
                        data-testid={`analytics-error-${analyticsError.kind}`}
                        className={`rounded-xl border px-3 py-3 space-y-2 ${
                          analyticsError.kind === "missing_table"
                            ? "border-amber-400/35 bg-amber-400/10"
                            : "border-rose-400/30 bg-rose-500/10"
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <AlertCircle
                            className={`w-4 h-4 mt-0.5 shrink-0 ${
                              analyticsError.kind === "missing_table"
                                ? "text-amber-200"
                                : "text-rose-200"
                            }`}
                          />
                          <div className="min-w-0 space-y-1">
                            {analyticsError.kind === "missing_table" && (
                              <p className="text-[12.5px] font-black text-white leading-snug">
                                아직 analytics_events 테이블 SQL이 실행되지
                                않았어요
                              </p>
                            )}
                            <p
                              className={`text-[12px] leading-relaxed break-words ${
                                analyticsError.kind === "missing_table"
                                  ? "text-amber-100"
                                  : "text-rose-200 font-bold"
                              }`}
                            >
                              {analyticsError.message}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={refreshAnalytics}
                          disabled={analyticsLoading}
                          className="h-8 px-3 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-[12px] font-bold text-ink-2 hover:text-white disabled:opacity-50"
                        >
                          다시 시도
                        </button>
                      </div>
                    )}

                    {analytics && analytics.total === 0 && (
                      <div
                        data-testid="analytics-empty"
                        className="rounded-xl border border-line bg-card-2 px-4 py-8 text-center space-y-1.5"
                      >
                        <p className="text-xs font-bold text-white">
                          아직 기록된 방문 통계가 없어요
                        </p>
                        <p className="text-[12px] leading-relaxed text-ink-3">
                          방문자가 탭 · 선수 · 팀 · 검색을 이용하면 최근{" "}
                          {analytics.days}일 기록이 여기에 쌓여요. 방문이
                          있었는데도 비어 보이면 방문 통계 관리자 RLS SQL이
                          적용됐는지 확인해 주세요.
                        </p>
                      </div>
                    )}

                    {analytics && analytics.total > 0 && (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11.5px] text-ink-3 leading-tight">
                          <span>
                            최근 {analytics.days}일 · 전체{" "}
                            {analytics.total.toLocaleString()}건
                          </span>
                          {analytics.capped && (
                            <span className="font-bold text-amber-300">
                              최신 {ANALYTICS_FETCH_LIMIT.toLocaleString()}건 기준
                              집계
                            </span>
                          )}
                        </div>

                        <div
                          className="grid grid-cols-3 gap-1.5"
                          data-testid="analytics-kpis"
                        >
                          <AnalyticsKpi
                            label="탭 조회"
                            value={analytics.totals.tab}
                            testId="analytics-kpi-tab"
                          />
                          <AnalyticsKpi
                            label="선수 조회"
                            value={analytics.totals.player}
                            testId="analytics-kpi-player"
                          />
                          <AnalyticsKpi
                            label="검색"
                            value={analytics.totals.search}
                            testId="analytics-kpi-search"
                          />
                        </div>

                        <section className="rounded-xl border border-line bg-card-2 p-3 space-y-2.5">
                          <h3 className="text-[12px] font-black text-white inline-flex items-center gap-1.5">
                            <BarChart3 className="w-3.5 h-3.5 text-brand-soft" />
                            인기 탭 TOP 5
                          </h3>
                          <AnalyticsTabBars items={analytics.topTabs} />
                        </section>

                        <section className="rounded-xl border border-line bg-card-2 p-3 space-y-2.5">
                          <h3 className="text-[12px] font-black text-white inline-flex items-center gap-1.5">
                            <UserRound className="w-3.5 h-3.5 text-brand-soft" />
                            많이 본 선수 TOP 10
                          </h3>
                          <AnalyticsRankRows
                            items={analytics.topPlayers}
                            testId="analytics-top-players"
                            showLeague
                            emptyText="아직 선수 조회 기록이 없어요."
                          />
                        </section>

                        <section className="rounded-xl border border-line bg-card-2 p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-[12px] font-black text-white inline-flex items-center gap-1.5">
                              <Users className="w-3.5 h-3.5 text-brand-soft" />
                              많이 본 팀 TOP 5
                            </h3>
                            <span className="shrink-0 text-[11px] font-mono tabular-nums text-ink-3">
                              팀 조회 {analytics.totals.team.toLocaleString()}회
                            </span>
                          </div>
                          <AnalyticsRankRows
                            items={analytics.topTeams}
                            testId="analytics-top-teams"
                            showLeague
                            emptyText="아직 팀 조회 기록이 없어요."
                          />
                        </section>

                        <section className="rounded-xl border border-line bg-card-2 p-3 space-y-2.5">
                          <h3 className="text-[12px] font-black text-white inline-flex items-center gap-1.5">
                            <Search className="w-3.5 h-3.5 text-brand-soft" />
                            인기 검색어 TOP 10
                          </h3>
                          <AnalyticsRankRows
                            items={analytics.topSearches}
                            testId="analytics-top-searches"
                            emptyText="아직 검색 기록이 없어요."
                          />
                          <div
                            className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-2.5 space-y-1.5"
                            data-testid="analytics-zero-searches"
                          >
                            <p className="text-[12px] font-black text-amber-200 leading-tight">
                              결과 0건 검색어{" "}
                              <span className="font-semibold text-amber-100/80">
                                · 빠진 선수·오타 발굴
                              </span>
                            </p>
                            {analytics.zeroResultSearches.length === 0 ? (
                              <p className="text-[12px] text-amber-100/80">
                                결과 0건이었던 검색어가 없어요.
                              </p>
                            ) : (
                              <ol
                                className="space-y-1"
                                data-testid="analytics-zero-list"
                              >
                                {analytics.zeroResultSearches.map((item, i) => (
                                  <li
                                    key={item.key}
                                    className="flex items-center gap-2 text-[12px] leading-tight"
                                  >
                                    <span className="w-4 shrink-0 text-right font-mono tabular-nums text-amber-200/70">
                                      {i + 1}
                                    </span>
                                    <span className="min-w-0 flex-1 truncate font-bold text-white">
                                      {item.label}
                                    </span>
                                    <span className="w-10 shrink-0 text-right font-mono font-bold tabular-nums text-amber-200">
                                      {item.count.toLocaleString()}
                                    </span>
                                  </li>
                                ))}
                              </ol>
                            )}
                          </div>
                        </section>
                      </>
                    )}

                    {analytics && (
                      <div
                        className="space-y-2 border-t border-line pt-2.5"
                        data-testid="analytics-purge-section"
                      >
                        {!purgeConfirm ? (
                          <button
                            type="button"
                            data-testid="analytics-purge"
                            onClick={() => {
                              setPurgeConfirm(true);
                              setPurgeError(null);
                              setPurgeMessage(null);
                            }}
                            disabled={purging}
                            className="w-full h-9 rounded-xl bg-card-2 border border-line hover:border-rose-400/50 text-[12px] font-bold text-ink-2 hover:text-rose-200 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            90일 지난 기록 정리
                          </button>
                        ) : (
                          <div
                            data-testid="analytics-purge-confirm"
                            className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-2.5 space-y-2"
                          >
                            <p className="text-[12px] font-bold leading-relaxed text-rose-100">
                              90일이 지난 방문 기록을 모두 삭제할까요? 되돌릴 수
                              없어요.
                            </p>
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPurgeConfirm(false)}
                                disabled={purging}
                                className="h-8 px-3 rounded-lg bg-card border border-line text-[12px] font-bold text-ink-2 hover:text-white disabled:opacity-40"
                              >
                                취소
                              </button>
                              <button
                                type="button"
                                onClick={() => void purgeOld()}
                                disabled={purging}
                                data-testid="analytics-purge-confirm-yes"
                                className="h-8 px-3 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-[12px] font-bold text-white inline-flex items-center gap-1 disabled:opacity-50"
                              >
                                {purging ? (
                                  <>
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    정리 중...
                                  </>
                                ) : (
                                  "90일 지난 기록 삭제"
                                )}
                              </button>
                            </div>
                          </div>
                        )}

                        {purgeMessage && (
                          <p
                            data-testid="analytics-purge-message"
                            className="text-[12px] font-bold leading-relaxed text-emerald-200"
                          >
                            {purgeMessage}
                          </p>
                        )}
                        {purgeError && (
                          <p
                            role="alert"
                            data-testid="analytics-purge-error"
                            className="text-[12px] font-bold leading-relaxed text-rose-300"
                          >
                            {purgeError}
                          </p>
                        )}

                        <p className="text-[11px] text-ink-3 leading-relaxed">
                          정리는 운영자만 할 수 있어요. 방문 통계에는 개인정보(IP
                          · 쿠키 · 이메일 · 기기 정보)가 저장되지 않아요.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
