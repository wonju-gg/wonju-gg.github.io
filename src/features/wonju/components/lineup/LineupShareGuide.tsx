import { Copy, Download, RotateCcw } from 'lucide-react';

export type LineupShareGuideProps = {
  lineupRows: unknown[];
  handleResetLineup: () => void;
  handleDownloadPng: () => void;
  handleCopyText: () => void;
  shareStatus: { kind: 'ok' | 'error' | 'info'; text: string } | null;
  copyFallback: string | null;
  workerError: string | null;
};

/** 조작 안내 + 자동 기억 초기화 + 단톡방 공유 2종 + 상태 메시지 */
export function LineupShareGuide({
  lineupRows,
  handleResetLineup,
  handleDownloadPng,
  handleCopyText,
  shareStatus,
  copyFallback,
  workerError
}: LineupShareGuideProps) {
  return (
    <>
        {/* 조작 안내 + 자동 기억 초기화 + 단톡방 공유 2종 */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas/70 border border-line/70 px-3 py-2">
          <p className="text-[11px] text-ink-2 leading-snug">
            <span className="text-amber-300 font-bold">👆 선수 두 명을 차례로 탭하면 자리를 바꿀 수 있어요</span>
            <span className="text-ink-3"> · 타순은 ↑/↓로 바로 변경 · 출전 명단에서 오늘 불참 처리</span>
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleResetLineup}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-card-2 hover:bg-white/[0.08] border border-line/70 text-[11px] font-bold text-ink-2 hover:text-white whitespace-nowrap transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              원래 주전으로 초기화
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={lineupRows.length === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 disabled:opacity-50 border border-amber-400/40 text-[11px] font-extrabold text-amber-200 whitespace-nowrap transition-colors"
            >
              <Download className="w-3 h-3 text-amber-300" />
              한 장 PNG 저장
            </button>
            <button
              type="button"
              onClick={handleCopyText}
              disabled={lineupRows.length === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 border border-emerald-400/40 text-[11px] font-extrabold text-emerald-200 whitespace-nowrap transition-colors"
            >
              <Copy className="w-3 h-3 text-emerald-300" />
              카톡 텍스트 복사
            </button>
          </div>
        </div>

        {shareStatus && (
          <div
            role="status"
            className={`rounded-lg px-3 py-2 text-xs font-semibold ${
              shareStatus.kind === 'ok'
                ? 'bg-emerald-500/10 border border-emerald-400/35 text-emerald-200'
                : shareStatus.kind === 'error'
                  ? 'bg-rose-500/10 border border-rose-400/35 text-rose-200'
                  : 'bg-brand/10 border border-brand/35 text-brand-soft'
            }`}
          >
            {shareStatus.text}
          </div>
        )}

        {copyFallback && (
          <div className="space-y-1 rounded-lg bg-amber-400/10 border border-amber-400/30 px-3 py-2">
            <p className="text-[11px] text-amber-200 font-bold">카톡 공유용 텍스트 미리보기 (길게 눌러 전체 선택 후 복사)</p>
            <textarea
              readOnly
              value={copyFallback}
              onFocus={(e) => e.currentTarget.select()}
              rows={Math.min(12, copyFallback.split('\n').length)}
              aria-label="카톡 공유용 오더 텍스트"
              className="w-full rounded-lg bg-card-2 border border-line px-3 py-2 text-xs font-mono text-white outline-none focus:border-brand"
            />
          </div>
        )}

        {workerError && (
          <div role="alert" className="rounded-lg bg-rose-500/10 border border-rose-400/35 px-3 py-2 text-xs text-rose-200">
            {workerError}
          </div>
        )}
    </>
  );
}
