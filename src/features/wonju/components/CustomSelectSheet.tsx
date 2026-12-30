import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { useDialogA11y } from './Shared';

export type CustomSelectOption = { value: string; label: string };

type CustomSelectSheetProps = {
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  /** 트리거·시트에 노출되는 접근성 라벨 (예: "연도별 시즌 선택") */
  ariaLabel: string;
  /** 모바일 바텀시트 상단 제목 (기본: ariaLabel) */
  sheetTitle?: string;
  /** 트리거 버튼에 붙는 스타일 (기존 <select> className 을 그대로 넘긴다) */
  className?: string;
  title?: string;
  disabled?: boolean;
  align?: 'left' | 'right' | 'center';
  /** 아이콘 전용 트리거 (예: 타순 교체 버튼) */
  iconOnly?: boolean;
  triggerContent?: ReactNode;
  hideChevron?: boolean;
  placeholder?: string;
  /** 트리거 버튼에 붙는 data-testid (QA·자동 점검용) */
  testId?: string;
  /** 트리거 버튼에 붙는 data-* 속성 (예: 시트 종류 구분) */
  triggerDataKind?: string;
};

function useIsDesktop() {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window === 'undefined' ? true : window.matchMedia('(min-width: 640px)').matches
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 640px)');
    const onChange = () => setIsDesktop(mq.matches);
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else mq.addListener(onChange);
    return () => {
      if (typeof mq.removeEventListener === 'function') mq.removeEventListener('change', onChange);
      else mq.removeListener(onChange);
    };
  }, []);
  return isDesktop;
}

type MenuPos = { top: number; left: number; width: number; maxHeight: number };

/**
 * 앱 공통 커스텀 셀렉트 — 네이티브 <select> 를 대체한다.
 * · 모바일(<640px): 딥 네이비(#0f172a) 고대비 바텀시트 (17px bold · 52px+ 행 높이 · ✓ 체크 · 배경 스크롤 잠금)
 * · PC(>=640px): 트리거 아래에 붙는 다크 드롭다운 팝오버
 * · useDialogA11y 재사용: Escape 닫기 · 포커스 트랩/복귀 · 배경 스크롤 잠금
 * · 기존 <select> 의 value / onChange(value: string) / 옵션 (value, label) 동작을 그대로 유지한다.
 */
export function CustomSelectSheet({
  value,
  onChange,
  options,
  ariaLabel,
  sheetTitle,
  className = '',
  title,
  disabled = false,
  align = 'left',
  iconOnly = false,
  triggerContent,
  hideChevron = false,
  placeholder = '선택',
  testId,
  triggerDataKind
}: CustomSelectSheetProps) {
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuPos, setMenuPos] = useState<MenuPos | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const baseId = useId();
  const listId = `${baseId}-listbox`;
  const optionId = (index: number) => `${baseId}-opt-${index}`;

  const selectedIndex = useMemo(
    () => options.findIndex((opt) => opt.value === value),
    [options, value]
  );
  const currentLabel =
    selectedIndex >= 0 ? options[selectedIndex].label : value ? value : placeholder;
  const sheetHeading = sheetTitle || ariaLabel;

  // 모바일↔PC 전환 시 열린 패널이 어중간해지지 않게 닫는다
  useEffect(() => {
    setOpen(false);
  }, [isDesktop]);

  const close = useCallback(() => setOpen(false), []);
  useDialogA11y(open, close, panelRef);

  const openMenu = useCallback(() => {
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    if (isDesktop && triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      const margin = 8;
      const gap = 6;
      const width = Math.min(Math.max(r.width, 220), window.innerWidth - margin * 2);
      const left = Math.max(margin, Math.min(r.left, window.innerWidth - margin - width));
      const estList = Math.min(options.length * 42 + 14, 320);
      const spaceBelow = window.innerHeight - r.bottom - gap - margin;
      const spaceAbove = r.top - gap - margin;
      let top: number;
      let maxHeight: number;
      if (estList <= spaceBelow || spaceBelow >= spaceAbove) {
        top = r.bottom + gap;
        maxHeight = Math.max(140, Math.min(340, spaceBelow));
      } else {
        maxHeight = Math.max(140, Math.min(340, spaceAbove));
        top = Math.max(margin, r.top - gap - Math.min(estList, maxHeight));
      }
      setMenuPos({ top, left, width, maxHeight });
    } else {
      setMenuPos(null);
    }
    setOpen(true);
  }, [isDesktop, options.length, selectedIndex]);

  // PC: 바깥 클릭하면 닫기 / 창 크기 변경 시 닫기
  useEffect(() => {
    if (!open) return;
    const onResize = () => close();
    window.addEventListener('resize', onResize);
    let onDown: ((e: MouseEvent) => void) | null = null;
    if (isDesktop) {
      onDown = (e: MouseEvent) => {
        const target = e.target as Node;
        if (panelRef.current?.contains(target)) return;
        if (triggerRef.current?.contains(target)) return;
        close();
      };
      document.addEventListener('mousedown', onDown, true);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      if (onDown) document.removeEventListener('mousedown', onDown, true);
    };
  }, [open, isDesktop, close]);

  // 활성 항목이 스크롤 밖이면 보이게
  useEffect(() => {
    if (!open) return;
    const el = document.getElementById(optionId(activeIndex));
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeIndex]);

  const choose = useCallback(
    (opt: CustomSelectOption) => {
      if (opt.value !== value) onChange(opt.value);
      setOpen(false);
    },
    [onChange, value]
  );

  const onPanelKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const key = e.key;
    if (
      key === 'ArrowDown' ||
      key === 'ArrowUp' ||
      key === 'Home' ||
      key === 'End' ||
      key === 'PageDown' ||
      key === 'PageUp'
    ) {
      if (options.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      setActiveIndex((prev) => {
        if (key === 'Home') return 0;
        if (key === 'End') return options.length - 1;
        const step = key === 'ArrowDown' || key === 'PageDown' ? 1 : -1;
        return (prev + step + options.length) % options.length;
      });
      return;
    }
    if (key === 'Enter' || key === ' ') {
      // 닫기(X) 버튼 등 내부 버튼은 자체 동작을 우선한다
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      e.stopPropagation();
      const opt = options[activeIndex];
      if (opt) choose(opt);
    }
  };

  const triggerAlign =
    align === 'right'
      ? 'justify-end gap-1.5'
      : align === 'center'
        ? 'justify-center text-center gap-1'
        : 'justify-between text-left gap-1.5';
  const triggerBase = iconOnly
    ? 'touch-manipulation inline-flex items-center justify-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-gold/60 disabled:opacity-50 disabled:cursor-not-allowed'
    : `touch-manipulation inline-flex items-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-gold/60 disabled:opacity-50 disabled:cursor-not-allowed ${triggerAlign}`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        data-testid={testId}
        data-select-kind={triggerDataKind}
        title={title}
        onClick={(e) => {
          e.stopPropagation();
          if (open) close();
          else openMenu();
        }}
        className={`${triggerBase} ${className}`}
      >
        {iconOnly ? (
          triggerContent
        ) : (
          <>
            {triggerContent ?? <span className="min-w-0 truncate">{currentLabel}</span>}
            {!hideChevron && (
              <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
            )}
          </>
        )}
      </button>

      {open && !isDesktop && (
        <div className="fixed inset-0 z-[95]">
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-[2px] wgg-fade-in"
            onClick={close}
            aria-hidden="true"
          />
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={sheetHeading}
            tabIndex={-1}
            onKeyDown={onPanelKeyDown}
            className="absolute inset-x-0 bottom-0 mx-auto max-w-lg max-h-[82vh] flex flex-col rounded-t-2xl border-t border-x border-line/80 bg-card shadow-[0_-20px_60px_rgba(0,0,0,0.65)] outline-none safe-bottom-padded wgg-pop-in"
            data-testid="custom-select-sheet"
          >
            <div className="flex items-center justify-between gap-3 px-5 pt-3.5 pb-3 border-b border-line/70">
              <div className="min-w-0">
                <p className="text-[11px] font-bold tracking-[0.16em] text-gold-soft/80">
                  선택
                </p>
                <h2 className="text-lg font-bold text-white truncate leading-tight mt-0.5">
                  {sheetHeading}
                </h2>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="닫기"
                className="shrink-0 inline-flex items-center justify-center w-10 h-10 rounded-xl bg-card-2 border border-line text-slate-200 hover:text-white active:bg-white/10 active:scale-[0.98] motion-reduce:active:scale-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div
              id={listId}
              role="listbox"
              aria-label={sheetHeading}
              aria-activedescendant={options.length > 0 ? optionId(activeIndex) : undefined}
              className="overflow-y-auto overscroll-contain px-2 pt-2 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] space-y-1"
            >
              {options.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-slate-400">
                  선택할 항목이 없습니다.
                </p>
              ) : (
                options.map((opt, i) => {
                  const isSelected = opt.value === value;
                  const isActive = i === activeIndex;
                  return (
                    <div
                      key={`${opt.value}-${i}`}
                      id={optionId(i)}
                      role="option"
                      aria-selected={isSelected}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        choose(opt);
                      }}
                      onMouseEnter={() => setActiveIndex(i)}
                      className={`min-h-[52px] w-full px-4 py-3 rounded-xl flex items-center justify-between gap-3 text-[17px] font-bold leading-snug cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-gold/15 text-gold-soft ring-1 ring-inset ring-gold/35'
                          : isActive
                            ? 'bg-white/[0.08] text-white'
                            : 'text-slate-100'
                      }`}
                    >
                      <span className="min-w-0 break-words">{opt.label}</span>
                      {isSelected && <Check className="w-5 h-5 shrink-0 text-gold" />}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {open && isDesktop && menuPos && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={sheetHeading}
          tabIndex={-1}
          onKeyDown={onPanelKeyDown}
          style={{
            position: 'fixed',
            top: menuPos.top,
            left: menuPos.left,
            width: menuPos.width,
            maxHeight: menuPos.maxHeight
          }}
          className="z-[95] flex flex-col overflow-hidden rounded-xl border border-line/80 bg-card shadow-2xl shadow-black/60 outline-none p-1.5 wgg-fade-in"
          data-testid="custom-select-popover"
        >
          <div
            id={listId}
            role="listbox"
            aria-label={sheetHeading}
            aria-activedescendant={options.length > 0 ? optionId(activeIndex) : undefined}
            className="overflow-y-auto overscroll-contain"
          >
            {options.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-slate-400">
                선택할 항목이 없습니다.
              </p>
            ) : (
              options.map((opt, i) => {
                const isSelected = opt.value === value;
                const isActive = i === activeIndex;
                return (
                  <div
                    key={`${opt.value}-${i}`}
                    id={optionId(i)}
                    role="option"
                    aria-selected={isSelected}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      choose(opt);
                    }}
                    onMouseEnter={() => setActiveIndex(i)}
                    className={`min-h-[40px] px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-[13px] font-bold cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-gold/15 text-gold-soft'
                        : isActive
                          ? 'bg-white/[0.08] text-white'
                          : 'text-slate-100 hover:bg-white/[0.06]'
                    }`}
                  >
                    <span className="min-w-0 truncate">{opt.label}</span>
                    {isSelected && <Check className="w-4 h-4 shrink-0 text-gold" />}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </>
  );
}

export default CustomSelectSheet;
