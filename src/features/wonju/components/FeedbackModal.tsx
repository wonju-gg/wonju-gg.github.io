import { useEffect, useRef, useState } from "react";
import {
  ExternalLink,
  Github,
  MessageSquarePlus,
  Send,
  Settings,
  X,
} from "lucide-react";

// ============================================================================
// 「개선 제보 · 자유 댓글」
//   1) Giscus(무료·키 불필요) — GitHub Discussions에 댓글 저장, GitHub 계정으로 로그인
//      · repoId·categoryId는 공개 정보이며, Discussions `General` 카테고리에 연결한다
//        (Announcements는 관리자만 글을 쓸 수 있어 누구나 쓰는 General을 기본값으로 씀).
//      · VITE_GISCUS_CATEGORY / VITE_GISCUS_CATEGORY_ID 환경변수로 override 가능.
//   2) (선택) 기존 Supabase REST 폴백 — VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY가 있을 때만.
//      설정: docs/feedback-supabase-setup.md (참고용 보존)
// ============================================================================

const GISCUS_REPO = "wonju-gg/wonju-gg.github.io";
const GISCUS_REPO_ID = "R_kgDOWYJCZQ";
const GISCUS_CATEGORY_DEFAULT = "General";
const GISCUS_CATEGORY_ID_DEFAULT = "DIC_kwDOWYJCZc4DOOki";
const GISCUS_CATEGORY_ID_ENV: string =
  (import.meta as any).env?.VITE_GISCUS_CATEGORY_ID ||
  GISCUS_CATEGORY_ID_DEFAULT;
const GISCUS_CATEGORY_ENV: string =
  (import.meta as any).env?.VITE_GISCUS_CATEGORY || GISCUS_CATEGORY_DEFAULT;
const GISCUS_SETTINGS_URL = `https://github.com/${GISCUS_REPO}/settings`;
const GISCUS_APP_URL = "https://github.com/apps/giscus/installations/new";
const GISCUS_DISCUSSIONS_URL = `https://github.com/${GISCUS_REPO}/discussions`;
const GISCUS_ISSUES_URL = `https://github.com/${GISCUS_REPO}/issues/new`;

type GiscusConfig = { repoId: string; category: string; categoryId: string };
type GiscusState =
  | { status: "checking" }
  | ({ status: "ready" } & GiscusConfig)
  | { status: "inactive"; reason: string };

function resolveGiscusConfig(): GiscusConfig {
  // 카테고리 ID는 Discussions 활성화 + giscus 앱 설치 후 repo→category 목록에서 확인한 값.
  // (giscus 공개 API는 브라우저 교차 출처(CORS)를 막아 두어 런타임 자동 조회는 쓰지 않는다.)
  return {
    repoId: GISCUS_REPO_ID,
    category: GISCUS_CATEGORY_ENV,
    categoryId: GISCUS_CATEGORY_ID_ENV,
  };
}

function GiscusWidget({ config }: { config: GiscusConfig }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = "";
    const script = document.createElement("script");
    script.src = "https://giscus.app/client.js";
    script.async = true;
    script.crossOrigin = "anonymous";
    script.setAttribute("data-repo", GISCUS_REPO);
    script.setAttribute("data-repo-id", config.repoId);
    script.setAttribute("data-category", config.category);
    script.setAttribute("data-category-id", config.categoryId);
    script.setAttribute("data-mapping", "pathname");
    script.setAttribute("data-strict", "0");
    script.setAttribute("data-reactions-enabled", "1");
    script.setAttribute("data-emit-metadata", "0");
    script.setAttribute("data-input-position", "top");
    script.setAttribute("data-theme", "dark");
    script.setAttribute("data-lang", "ko");
    script.setAttribute("data-loading", "lazy");
    host.appendChild(script);
    return () => {
      host.innerHTML = "";
    };
  }, [config.repoId, config.category, config.categoryId]);

  return (
    <div className="min-w-0">
      <div
        ref={hostRef}
        className="giscus min-h-[180px]"
        data-testid="giscus-widget"
      />
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-3">
        <a
          href={GISCUS_DISCUSSIONS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-bold text-brand-soft hover:underline"
        >
          GitHub Discussions에서 직접 보기 <ExternalLink className="w-3 h-3" />
        </a>
        <a
          href={GISCUS_ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-bold text-ink-2 hover:text-white"
        >
          Issues로 제보하기 <ExternalLink className="w-3 h-3" />
        </a>
      </div>
    </div>
  );
}

type Kind = "idea" | "bug" | "data";
const KIND_OPTIONS: { id: Kind; label: string; emoji: string }[] = [
  { id: "idea", label: "아이디어", emoji: "💡" },
  { id: "bug", label: "오류 제보", emoji: "🐛" },
  { id: "data", label: "기록 정정", emoji: "📝" },
];

function timeAgo(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const diff = Math.max(0, Date.now() - t) / 1000;
  if (diff < 60) return "방금";
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
  return `${Math.floor(diff / 86400)}일 전`;
}

type Row = {
  id?: string;
  created_at?: string;
  kind?: string;
  author?: string;
  body?: string;
  page?: string;
};

const SUPABASE_URL: string = (import.meta as any).env?.VITE_SUPABASE_URL || "";
const SUPABASE_ANON: string =
  (import.meta as any).env?.VITE_SUPABASE_ANON_KEY || "";
const TABLE = "wonju_feedback";

export default function FeedbackFab() {
  const [open, setOpen] = useState(false);
  const [giscus, setGiscus] = useState<GiscusState>({ status: "checking" });

  // (선택) Supabase 폴백 상태
  const [kind, setKind] = useState<Kind>("idea");
  const [author, setAuthor] = useState("");
  const [body, setBody] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const configured = Boolean(SUPABASE_URL && SUPABASE_ANON);

  const load = async () => {
    if (!configured) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/${TABLE}?select=id,created_at,kind,author,body,page&order=created_at.desc&limit=30`,
        {
          headers: {
            apikey: SUPABASE_ANON,
            Authorization: `Bearer ${SUPABASE_ANON}`,
          },
        },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as Row[];
      setRows(Array.isArray(json) ? json : []);
    } catch (e: any) {
      setError("댓글을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  };

  const openModal = () => {
    setOpen(true);
    setSent(false);
    setError(null);
    if (!loaded && configured) void load();
  };

  useEffect(() => {
    if (!open) return;
    const cfg = resolveGiscusConfig();
    setGiscus({ status: "ready", ...cfg });
  }, [open]);

  const submit = async () => {
    const text = body.trim();
    if (text.length < 2) return;
    if (!configured) return;
    setError(null);
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/${TABLE}`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON,
          Authorization: `Bearer ${SUPABASE_ANON}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          kind,
          author: author.trim().slice(0, 20) || "익명",
          body: text.slice(0, 500),
          page:
            typeof window !== "undefined"
              ? window.location.hash || window.location.pathname
              : "",
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setBody("");
      setSent(true);
      setLoaded(false);
      void load();
    } catch {
      setError("등록에 실패했어요. 잠시 뒤 다시 시도해 주세요.");
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        data-testid="feedback-fab"
        className="fixed right-2.5 bottom-[4.5rem] sm:bottom-5 sm:right-5 z-40 inline-flex items-center gap-1 sm:gap-1.5 h-8 sm:h-10 pl-2 pr-2.5 sm:px-3.5 rounded-full bg-brand hover:brightness-110 text-white text-[11px] sm:text-xs font-extrabold shadow-lg shadow-black/40 border border-white/10"
        title="개선 제보 · 자유 댓글"
      >
        <MessageSquarePlus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        <span>개선 제보</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-label="개선 제보 · 자유 댓글"
        >
          <div className="w-full sm:max-w-lg max-h-[88vh] overflow-y-auto bg-card border border-line rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 safe-bottom-padded space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-black text-white flex items-center gap-2">
                <MessageSquarePlus className="w-4 h-4 text-brand-soft" />
                개선 제보 · 자유 댓글
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg hover:bg-white/10 text-ink-2 hover:text-white"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Giscus 실시간 댓글 */}
            {giscus.status === "checking" && (
              <div
                data-testid="giscus-checking"
                className="rounded-xl border border-line/70 bg-canvas/70 px-4 py-6 text-center text-[11.5px] text-ink-3"
              >
                댓글창을 불러오는 중...
              </div>
            )}

            {giscus.status === "ready" && (
              <GiscusWidget
                config={{
                  repoId: giscus.repoId,
                  category: giscus.category,
                  categoryId: giscus.categoryId,
                }}
              />
            )}

            {giscus.status === "inactive" && (
              <div data-testid="giscus-setup" className="space-y-2.5">
                <div className="rounded-xl border border-line/70 bg-canvas/70 p-3.5 text-xs leading-relaxed text-ink-2 space-y-2">
                  <p className="font-bold text-white">
                    💬 GitHub 댓글창(giscus)을 준비 중이에요
                  </p>
                  <p>
                    GitHub Discussions에 댓글이 쌓이는 무료 댓글창이에요. 아래
                    두 가지를 켜면 이 자리에 댓글창이 연결돼요.
                  </p>
                  <ol className="space-y-1.5 text-[11.5px]">
                    <li className="flex items-start gap-1.5">
                      <span className="shrink-0 font-mono font-bold text-brand-soft">
                        1
                      </span>
                      <span>
                        GitHub 레포{" "}
                        <b className="text-white">
                          Settings → Features → Discussions
                        </b>{" "}
                        체크{" "}
                        <a
                          href={GISCUS_SETTINGS_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 font-bold text-brand-soft hover:underline"
                        >
                          설정 열기 <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="shrink-0 font-mono font-bold text-brand-soft">
                        2
                      </span>
                      <span>
                        <b className="text-white">giscus</b> GitHub App
                        설치(레포 선택){" "}
                        <a
                          href={GISCUS_APP_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 font-bold text-brand-soft hover:underline"
                        >
                          설치 열기 <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      </span>
                    </li>
                  </ol>
                  <p className="text-[10.5px] text-ink-3 flex items-center gap-1">
                    <Settings className="w-3 h-3 shrink-0" />
                    저장소 {GISCUS_REPO} · 연결 ID {GISCUS_REPO_ID}
                  </p>
                </div>
                <div
                  data-testid="giscus-fallback"
                  className="grid grid-cols-2 gap-2"
                >
                  <a
                    href={GISCUS_DISCUSSIONS_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-2 rounded-lg bg-brand hover:brightness-110 text-white text-[11.5px] font-bold inline-flex items-center justify-center gap-1"
                  >
                    <Github className="w-3.5 h-3.5" /> Discussions 열기{" "}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={GISCUS_ISSUES_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-2 rounded-lg bg-card-2 border border-line hover:border-brand/60 text-white text-[11.5px] font-bold inline-flex items-center justify-center gap-1"
                  >
                    <Github className="w-3.5 h-3.5" /> Issues로 제보{" "}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <p className="text-[10.5px] text-ink-3 leading-relaxed">
                  ※ 댓글은 GitHub 계정으로 로그인해 남겨요.
                  개인정보(전화번호·생년월일 등)나 욕설·광고는 남기지 마세요.
                </p>
              </div>
            )}

            {/* (선택) Supabase 폴백 — 환경변수가 설정된 경우에만 표시 */}
            {configured && (
              <div className="border-t border-line/70 pt-3 space-y-2">
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    {KIND_OPTIONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setKind(o.id)}
                        className={`h-8 px-2.5 rounded-lg text-[11.5px] font-bold border transition-colors ${
                          kind === o.id
                            ? "bg-brand/25 border-brand/60 text-white"
                            : "bg-card-2 border-line text-ink-2 hover:text-white"
                        }`}
                      >
                        {o.emoji} {o.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={author}
                      onChange={(e) => setAuthor(e.target.value)}
                      placeholder="닉네임 (선택)"
                      maxLength={20}
                      className="w-32 bg-canvas border border-line rounded-lg px-2.5 py-2 text-xs text-white outline-none focus:border-brand"
                    />
                    <input
                      type="text"
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      placeholder="아이디어나 오류를 적어 주세요 (최대 500자)"
                      maxLength={500}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void submit();
                        }
                      }}
                      className="flex-1 bg-canvas border border-line rounded-lg px-2.5 py-2 text-xs text-white outline-none focus:border-brand"
                    />
                    <button
                      type="button"
                      onClick={() => void submit()}
                      disabled={body.trim().length < 2}
                      className="h-9 px-3 rounded-lg bg-brand hover:brightness-110 disabled:opacity-40 text-white text-xs font-bold inline-flex items-center gap-1"
                    >
                      <Send className="w-3.5 h-3.5" />
                      등록
                    </button>
                  </div>
                  {sent && (
                    <p className="text-[11px] text-emerald-300 font-bold">
                      등록했어요. 감사합니다!
                    </p>
                  )}
                  {error && (
                    <p className="text-[11px] text-rose-300 font-bold">
                      {error}
                    </p>
                  )}
                </div>

                <div className="border-t border-line/70 pt-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold text-ink-2">
                      최근 댓글
                    </p>
                    <button
                      type="button"
                      onClick={() => void load()}
                      className="text-[11px] font-bold text-brand-soft hover:underline"
                    >
                      새로고침
                    </button>
                  </div>
                  {loading && rows.length === 0 ? (
                    <p className="text-[11px] text-ink-3 py-4 text-center">
                      불러오는 중...
                    </p>
                  ) : rows.length === 0 ? (
                    <p className="text-[11px] text-ink-3 py-4 text-center">
                      아직 댓글이 없어요. 첫 제보를 남겨 주세요!
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {rows.map((r, i) => {
                        const kindMeta = KIND_OPTIONS.find(
                          (o) => o.id === r.kind,
                        );
                        return (
                          <li
                            key={r.id || i}
                            className="bg-canvas/70 border border-line/60 rounded-lg px-2.5 py-2"
                          >
                            <div className="flex items-center justify-between gap-2 text-[10.5px] text-ink-3">
                              <span className="truncate">
                                <span className="font-bold text-ink-2">
                                  {kindMeta
                                    ? `${kindMeta.emoji} ${kindMeta.label}`
                                    : "💬"}
                                </span>{" "}
                                · {r.author || "익명"}
                              </span>
                              <span className="shrink-0">
                                {r.created_at ? timeAgo(r.created_at) : ""}
                              </span>
                            </div>
                            <p className="text-xs text-slate-100 mt-0.5 whitespace-pre-wrap break-words">
                              {r.body}
                            </p>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
