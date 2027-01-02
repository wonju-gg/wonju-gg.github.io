/**
 * WONJU.GG 공용 Dialog 프리미티브 (2027-01-02 · UI 감사 S-6 수렴)
 *
 * - `role="dialog" aria-modal="true"` + `aria-labelledby`(또는 `aria-label`)
 * - 내부에서 기존 `Shared.useDialogA11y` 를 그대로 강제: 배경 스크롤 잠금 · Escape 닫기 ·
 *   포커스 트랩(Tab/Shift+Tab) · 닫힐 때 포커스 복귀.
 * - `initialFocusRef` 가 있으면 열릴 때(useDialogA11y 의 패널 포커스 다음 틱) 그 요소로 포커스를 옮긴다
 *   — 예: 업적 시트는 활성 탭 버튼에 초기 포커스.
 * - `variant="sheet"` : 모바일 바텀시트(하단 정렬) / sm+ 중앙 시트. `variant="center"` : 중앙 모달.
 * - 배경(백드롭) 클릭으로 닫힌다. 패널 클릭은 전파를 막는다.
 * - 브라우저에서는 `createPortal(document.body)` — 프로필 루트의 `isolate`·상단 내비(z-40) 위에 뜨도록.
 */
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useDialogA11y } from './Shared';

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  /** aria-labelledby 로 연결할 제목 요소 id */
  labelledBy?: string;
  /** 제목 요소가 없을 때의 접근성 이름 */
  ariaLabel?: string;
  /** 열릴 때 포커스를 옮길 요소(활성 탭 등). 없으면 패널 자체에 포커스. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  variant?: 'sheet' | 'center';
  /** 패널에 추가할 클래스(예: 최대 폭) */
  className?: string;
  children: ReactNode;
  /** QA/테스트용 data-testid — 패널에 붙고, 백드롭은 `${testId}-backdrop` */
  testId?: string;
};

export function Dialog({
  open,
  onClose,
  labelledBy,
  ariaLabel,
  initialFocusRef,
  variant = 'sheet',
  className = '',
  children,
  testId
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogA11y(open, onClose, panelRef);

  useEffect(() => {
    if (!open || !initialFocusRef) return;
    // useDialogA11y 가 패널로 포커스를 옮긴 직후(다음 틱) 지정 요소로 이동
    const timer = window.setTimeout(() => {
      const el = initialFocusRef.current;
      if (el && typeof el.focus === 'function') el.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, initialFocusRef]);

  if (!open) return null;

  const backdropLayout =
    variant === 'sheet'
      ? 'items-end sm:items-center justify-center p-0 sm:p-5'
      : 'items-center justify-center p-4';
  const panelLayout =
    variant === 'sheet'
      ? 'rounded-t-2xl sm:rounded-2xl w-full sm:max-w-xl max-h-[92vh]'
      : 'rounded-2xl w-full max-w-2xl max-h-[85vh]';

  const content = (
    <div
      role="presentation"
      data-testid={testId ? `${testId}-backdrop` : undefined}
      onClick={onClose}
      className={`fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex ${backdropLayout} wgg-fade-in`}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : ariaLabel}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        data-testid={testId}
        className={`bg-card border-t sm:border border-line shadow-2xl flex flex-col overflow-hidden outline-none safe-bottom-padded wgg-pop-in ${panelLayout} ${className}`}
      >
        {children}
      </div>
    </div>
  );
  // 브라우저에서는 document.body 로 포털 — 프로필 루트(`relative isolate`)·상단 sticky 내비(z-40) 등
  // 조상 스태킹 컨텍스트에 갇히지 않고 항상 최상위(z-[90])로 뜬다. SSR(테스트)에서는 인라인 렌더.
  if (typeof document !== 'undefined' && document.body) return createPortal(content, document.body);
  return content;
}
