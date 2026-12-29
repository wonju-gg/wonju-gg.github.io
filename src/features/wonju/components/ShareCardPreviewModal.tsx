import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Copy, Download, Maximize2, Minimize2, Share2, X } from 'lucide-react';
import type { GeneratedShareCard } from '../shareCard';

export function ShareCardPreviewModal({
  card,
  onClose,
}: {
  card: GeneratedShareCard | null;
  onClose: () => void;
}) {
  const [captureOnly, setCaptureOnly] = useState(false);
  const [copiedImg, setCopiedImg] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!card) return;
    setCaptureOnly(false);
    setCopiedImg(false);
    setStatusMsg(null);
  }, [card]);

  // 모달 열림 동안 배경 스크롤 잠금 · 닫힐 때 복원 + 포커스 복귀
  useEffect(() => {
    if (!card) return;
    const prevOverflow = document.body.style.overflow;
    const prevActive = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = prevOverflow;
      if (prevActive && typeof prevActive.focus === 'function' && document.contains(prevActive)) {
        prevActive.focus({ preventScroll: true });
      }
    };
  }, [card]);

  useEffect(() => {
    if (!card) return;
    const focusablesOf = (el: HTMLElement) =>
      Array.from(
        el.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((node) => node.offsetParent !== null);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (captureOnly) setCaptureOnly(false);
        else onClose();
        return;
      }
      if (e.key === 'Tab' && panelRef.current) {
        const nodes = focusablesOf(panelRef.current);
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || active === panelRef.current) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [card, captureOnly, onClose]);

  if (!card) return null;

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const canClipboardImg =
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem !== 'undefined';

  const handleCopyImg = async () => {
    const { copyCardImageToClipboard } = await import('../shareCard');
    const ok = await copyCardImageToClipboard(card);
    if (ok) {
      setCopiedImg(true);
      setStatusMsg('클립보드에 이미지가 복사되었습니다. 단톡방에 바로 붙여넣으세요!');
      setTimeout(() => setCopiedImg(false), 2000);
    } else {
      setStatusMsg('이 브라우저에서는 이미지 자동 복사를 지원하지 않습니다. 이미지를 길게 누르거나 캡처해 주세요.');
    }
  };

  const handleNativeShare = async () => {
    const { shareCardImageNative } = await import('../shareCard');
    const ok = await shareCardImageNative(card);
    if (!ok) {
      setStatusMsg('바로 공유를 지원하지 않는 환경입니다. 이미지를 길게 누르거나 화면을 캡처해 주세요.');
    }
  };

  if (captureOnly) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={card.title}
        onClick={() => setCaptureOnly(false)}
        className="fixed inset-0 z-[90] bg-[#05080f] flex flex-col items-center justify-center p-2 sm:p-6 cursor-pointer wgg-fade-in"
      >
        <img
          src={card.dataUrl}
          alt={card.title}
          className="max-w-full max-h-[90vh] w-auto h-auto object-contain rounded-2xl shadow-2xl"
        />
        <span className="mt-3 text-[11px] text-slate-400/80 font-medium inline-flex items-center gap-1 select-none">
          <Minimize2 className="w-3 h-3" />
          캡처 후 화면 아무 곳이나 누르면 돌아갑니다
        </span>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={card.title}
      onClick={onClose}
      className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-5 overflow-y-auto overscroll-contain wgg-fade-in"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="bg-card border-t sm:border border-line rounded-t-2xl sm:rounded-2xl max-w-3xl w-full p-4 sm:p-5 safe-bottom-padded space-y-3.5 shadow-2xl sm:my-auto max-h-[92vh] overflow-y-auto overscroll-contain outline-none wgg-pop-in"
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-line mx-auto -mt-1 mb-1" />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
              <Camera className="w-4 h-4 text-brand-soft shrink-0" />
              <span className="truncate">{card.title}</span>
            </h2>
            <p className="text-[11px] text-ink-3 mt-0.5 leading-snug">
              {card.subtitle} · 이미지를 <strong className="text-slate-200">길게 눌러 저장/복사</strong>하거나 공유하세요
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="p-2 rounded-lg bg-canvas hover:bg-white/[0.08] text-ink-2 hover:text-white transition-colors shrink-0 active:scale-[0.98] motion-reduce:active:scale-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-canvas/90 border border-line/70 rounded-xl p-2 sm:p-3 flex flex-col items-center justify-center gap-2 overflow-hidden">
          <img
            src={card.dataUrl}
            alt={card.title}
            className="max-h-[55vh] sm:max-h-[62vh] w-auto max-w-full object-contain rounded-xl shadow-lg"
          />
          {card.scopeLabel && (
            <p data-testid="share-card-scope" className="text-[11px] font-semibold text-sky-200/90">
              기록 범위 · {card.scopeLabel}
            </p>
          )}
        </div>

        {statusMsg && (
          <p className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-1.5">
            {statusMsg}
          </p>
        )}

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => setCaptureOnly(true)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl bg-brand hover:brightness-110 text-xs font-extrabold text-white transition"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            캡처용 전체화면 (UI 숨김)
          </button>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            {canClipboardImg && (
              <button
                type="button"
                onClick={handleCopyImg}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 sm:py-2 rounded-xl bg-card-2 hover:bg-white/[0.08] border border-line text-xs font-bold text-slate-200 transition-colors"
              >
                {copiedImg ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-brand-soft" />}
                {copiedImg ? '복사됨' : '이미지 복사'}
              </button>
            )}

            {canNativeShare && (
              <button
                type="button"
                onClick={handleNativeShare}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 sm:py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-xs font-bold text-emerald-200 transition-colors"
              >
                <Share2 className="w-3.5 h-3.5 text-emerald-300" />
                단톡방 공유
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                const { triggerCardFileDownload } = await import('../shareCard');
                triggerCardFileDownload(card);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-canvas hover:bg-white/[0.06] border border-line text-xs font-semibold text-ink-2 hover:text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              PNG 저장
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
