import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Lock,
  MessageSquarePlus,
  Send,
  X,
} from "lucide-react";

// ============================================================================
// 「개선 제보」 — 익명 · 비공개 제보함 (Supabase REST INSERT 전용)
//   · 로그인 없이 누구나 익명으로 보낼 수 있고, 운영자만 Supabase 대시보드에서
//     비공개로 확인한다. 공개 게시판(GitHub Discussions/Issues 등)으로는
//     아무것도 노출하지 않는다.
//   · VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY 가 설정되면
//     POST /rest/v1/feedback (Prefer: return=minimal) 로 INSERT 만 호출한다.
//     SELECT / UPDATE / DELETE 호출은 코드에 존재하지 않으며, DB RLS·권한에서도
//     anon 역할은 INSERT 외 전부 차단한다(docs/feedback-supabase-setup.md).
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

const CONFIGURED = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

type Category = "bug" | "data" | "idea" | "other";

const CATEGORIES: { id: Category; label: string; emoji: string }[] = [
  { id: "bug", label: "버그", emoji: "🐛" },
  { id: "data", label: "데이터 오류", emoji: "📊" },
  { id: "idea", label: "기능 제안", emoji: "💡" },
  { id: "other", label: "기타", emoji: "💬" },
];

function currentPageUrl(): string {
  if (typeof window === "undefined") return "";
  return window.location.href.slice(0, MAX_PAGE_URL);
}

export default function FeedbackFab() {
  const [open, setOpen] = useState(false);
  // 스크롤 중에는 플로팅 버튼을 잠시 숨겨 본문·버튼을 가리지 않게 한다 (위로 스크롤하거나 멈추면 다시 표시)
  const [fabHidden, setFabHidden] = useState(false);
  useEffect(() => {
    let lastY = window.scrollY;
    let idleTimer: number | undefined;
    const onScroll = () => {
      const y = window.scrollY;
      const diff = y - lastY;
      if (Math.abs(diff) < 8) return;
      lastY = y;
      const atBottom = y + window.innerHeight >= document.documentElement.scrollHeight - 24;
      setFabHidden(diff > 0 && y > 80 && !atBottom);
      if (idleTimer) window.clearTimeout(idleTimer);
      if (diff < 0) idleTimer = window.setTimeout(() => setFabHidden(false), 500);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (idleTimer) window.clearTimeout(idleTimer);
    };
  }, []);
  const [category, setCategory] = useState<Category>("bug");
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const trimmed = message.trim();
  const length = message.length;
  const tooShort = trimmed.length < MIN_MESSAGE;
  const tooLong = length > MAX_MESSAGE;
  const canSubmit = CONFIGURED && !submitting && !tooShort && !tooLong;

  const pageUrl = useMemo(() => (open ? currentPageUrl() : ""), [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, submitting]);

  const openModal = () => {
    setOpen(true);
    setSent(false);
    setError(null);
  };

  const closeModal = () => {
    if (submitting) return;
    setOpen(false);
    setSent(false);
    setError(null);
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

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        data-testid="feedback-fab"
        aria-label="개선 제보"
        aria-hidden={fabHidden || undefined}
        tabIndex={fabHidden ? -1 : 0}
        className={`fixed right-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] sm:bottom-5 sm:right-5 z-40 inline-flex items-center justify-center gap-1 sm:gap-1.5 h-10 w-10 sm:w-auto sm:h-10 sm:px-3.5 rounded-full bg-brand hover:brightness-110 text-white text-[11px] sm:text-xs font-extrabold shadow-lg shadow-black/40 border border-white/10 transition-all duration-200 ${
          fabHidden ? 'opacity-0 translate-y-2 pointer-events-none' : 'opacity-100 translate-y-0'
        }`}
        title="개선 제보"
      >
        <MessageSquarePlus className="w-4 h-4 sm:w-4 sm:h-4" />
        <span className="sr-only sm:not-sr-only sm:inline">개선 제보</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
          role="dialog"
          aria-modal="true"
          aria-label="개선 제보"
          data-testid="feedback-modal"
        >
          <div className="w-full sm:max-w-lg max-h-[88vh] overflow-y-auto bg-card border border-line rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 safe-bottom-padded space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-black text-white flex items-center gap-2">
                <MessageSquarePlus className="w-4 h-4 text-brand-soft" />
                개선 제보
              </h2>
              <button
                type="button"
                onClick={closeModal}
                disabled={submitting}
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg hover:bg-white/10 text-ink-2 hover:text-white disabled:opacity-40"
                aria-label="닫기"
                data-testid="feedback-close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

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
                      {length.toLocaleString()} / {MAX_MESSAGE.toLocaleString()}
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
                      내용은 최대 {MAX_MESSAGE.toLocaleString()}자까지 보낼 수
                      있어요.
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
                  className="w-full h-10 rounded-xl bg-brand hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  {submitting ? "보내는 중..." : "비공개로 보내기"}
                </button>

                <p className="text-[10.5px] text-ink-3 leading-relaxed">
                  ※ 전화번호·생년월일 등 민감한 개인정보는 적지 마세요. 제보
                  내용은 운영자만 확인하며 공개 게시판에는 올라가지 않습니다.
                </p>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
