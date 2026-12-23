import { useState } from 'react';
import { MessageSquarePlus, Send, X } from 'lucide-react';

// ============================================================================
// 무료 실시간 댓글 DB("개선 제보") — Supabase REST(PostgREST) 직접 호출.
//   · 정적 사이트(GitHub Pages)에서 키 없이도 깨지지 않고 안내 상태만 보여준다.
//   · 설정: docs/feedback-supabase-setup.md 참고 (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY)
// ============================================================================

const SUPABASE_URL: string = (import.meta as any).env?.VITE_SUPABASE_URL || '';
const SUPABASE_ANON: string = (import.meta as any).env?.VITE_SUPABASE_ANON_KEY || '';
const TABLE = 'wonju_feedback';

type Kind = 'idea' | 'bug' | 'data';
const KIND_OPTIONS: { id: Kind; label: string; emoji: string }[] = [
  { id: 'idea', label: '아이디어', emoji: '💡' },
  { id: 'bug', label: '오류 제보', emoji: '🐛' },
  { id: 'data', label: '기록 정정', emoji: '📝' }
];

function timeAgo(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const diff = Math.max(0, Date.now() - t) / 1000;
  if (diff < 60) return '방금';
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
  return `${Math.floor(diff / 86400)}일 전`;
}

type Row = { id?: string; created_at?: string; kind?: string; author?: string; body?: string; page?: string };

export default function FeedbackFab() {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>('idea');
  const [author, setAuthor] = useState('');
  const [body, setBody] = useState('');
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
          headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}` }
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as Row[];
      setRows(Array.isArray(json) ? json : []);
    } catch (e: any) {
      setError('댓글을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.');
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

  const submit = async () => {
    const text = body.trim();
    if (text.length < 2) return;
    if (!configured) return;
    setError(null);
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/${TABLE}`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON,
          Authorization: `Bearer ${SUPABASE_ANON}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal'
        },
        body: JSON.stringify({
          kind,
          author: author.trim().slice(0, 20) || '익명',
          body: text.slice(0, 500),
          page: typeof window !== 'undefined' ? window.location.hash || window.location.pathname : ''
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setBody('');
      setSent(true);
      setLoaded(false);
      void load();
    } catch {
      setError('등록에 실패했어요. 잠시 뒤 다시 시도해 주세요.');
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

            {!configured ? (
              <div className="space-y-2 rounded-xl border border-line/70 bg-canvas/70 p-4 text-xs leading-relaxed text-ink-2">
                <p className="font-bold text-white">실시간 댓글 DB가 아직 연결되지 않았어요</p>
                <p>
                  이 화면은 무료 Supabase(Postgres·REST)와 연결되면 누구나 아이디어·오류를 바로 남길 수 있어요.
                  사이트 관리자가 <code className="text-brand-soft">docs/feedback-supabase-setup.md</code> 안내대로
                  테이블을 만들고 환경변수 <code className="text-brand-soft">VITE_SUPABASE_URL</code>,{' '}
                  <code className="text-brand-soft">VITE_SUPABASE_ANON_KEY</code> 를 넣어 다시 배포하면 활성화됩니다.
                </p>
                <p className="text-ink-3">그동안은 이메일 등 편한 채널로 의견을 보내 주세요.</p>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    {KIND_OPTIONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setKind(o.id)}
                        className={`h-8 px-2.5 rounded-lg text-[11.5px] font-bold border transition-colors ${
                          kind === o.id
                            ? 'bg-brand/25 border-brand/60 text-white'
                            : 'bg-card-2 border-line text-ink-2 hover:text-white'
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
                        if (e.key === 'Enter' && !e.shiftKey) {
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
                  {sent && <p className="text-[11px] text-emerald-300 font-bold">등록했어요. 감사합니다!</p>}
                  {error && <p className="text-[11px] text-rose-300 font-bold">{error}</p>}
                </div>

                <div className="border-t border-line/70 pt-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold text-ink-2">최근 댓글</p>
                    <button
                      type="button"
                      onClick={() => void load()}
                      className="text-[11px] font-bold text-brand-soft hover:underline"
                    >
                      새로고침
                    </button>
                  </div>
                  {loading && rows.length === 0 ? (
                    <p className="text-[11px] text-ink-3 py-4 text-center">불러오는 중...</p>
                  ) : rows.length === 0 ? (
                    <p className="text-[11px] text-ink-3 py-4 text-center">아직 댓글이 없어요. 첫 제보를 남겨 주세요!</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {rows.map((r, i) => {
                        const kindMeta = KIND_OPTIONS.find((o) => o.id === r.kind);
                        return (
                          <li key={r.id || i} className="bg-canvas/70 border border-line/60 rounded-lg px-2.5 py-2">
                            <div className="flex items-center justify-between gap-2 text-[10.5px] text-ink-3">
                              <span className="truncate">
                                <span className="font-bold text-ink-2">{kindMeta ? `${kindMeta.emoji} ${kindMeta.label}` : '💬'}</span>{' '}
                                · {r.author || '익명'}
                              </span>
                              <span className="shrink-0">{r.created_at ? timeAgo(r.created_at) : ''}</span>
                            </div>
                            <p className="text-xs text-slate-100 mt-0.5 whitespace-pre-wrap break-words">{r.body}</p>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                <p className="text-[10.5px] text-ink-3 leading-relaxed">
                  ※ 개인정보(전화번호·생년월일 등)나 욕설·광고는 남기지 마세요. 도배 방지는 Supabase RLS·트리거로 걸어 두었습니다.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
