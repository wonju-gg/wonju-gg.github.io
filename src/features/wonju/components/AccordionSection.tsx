import { useId, useState, type ReactNode, type Ref } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * WONJU.GG 공용 접이식 섹션 (2026-12-26)
 *
 * 기록실 `태장 1~4구장 비교`·`구단 수비·팀워크 타이틀 보드`·`포스트시즌`,
 * 팀 전력 `내 팀 전력 진단` 하위 블록, 랭킹 홈 `시즌 타이틀`·`통산 기록 달성 임박`의
 * 접이식 요약 스트립을 모두 이 1개 컴포넌트로 통일한다.
 *
 * · md(기본): 메인 보드용 스트립 — 접힘 최소 높이 64px, 제목 + 1줄 요약(tabular-nums) + 펼치기
 * · sm: 팀 전력 하위 블록용 컴팩트 스트립 — 접힘 최소 높이 48px
 * · 키보드 접근성: 헤딩 안의 <button aria-expanded aria-controls> + 펼친 본문 role="region"
 * · 디자인 토큰: bg-card / bg-card-2 / border-line / text-ink-2 / text-brand-soft / gold 포커스 링
 * · 데이터·계산식은 건드리지 않고 표시만 접는다 (펼치면 기존 내용 그대로).
 */
export type AccordionSectionProps = {
  /** 접힌 스트립 제목 (문자열 권장 · 접근성 라벨로도 사용) */
  title: ReactNode;
  /** 왼쪽 아이콘 (lucide 등) */
  icon?: ReactNode;
  /** 접힌 상태에서 제목 아래에 보이는 1줄 요약 (tabular-nums 자동 적용) */
  summary?: ReactNode;
  /** 펼친 상태의 본문 */
  children: ReactNode;
  /** 제어 모드 — 열림 상태 */
  open?: boolean;
  /** 비제어 모드 — 초기 열림 상태 (기본 접힘) */
  defaultOpen?: boolean;
  /** 열림 상태 변경 콜백 */
  onOpenChange?: (open: boolean) => void;
  /** section aria-label (기본: title 이 문자열이면 그 값) */
  ariaLabel?: string;
  id?: string;
  /** 제목 헤딩 레벨 (기본 2) */
  headingLevel?: 2 | 3;
  /** md: 기록실·홈 보드 스트립(~64px) / sm: 팀 전력 하위 블록(~48px) */
  size?: 'md' | 'sm';
  /** 표면: card(카드 위) | canvas(카드 안쪽 블록) */
  tone?: 'card' | 'canvas';
  /** 접힌 상태 토글 문구 (기본 '펼치기') */
  toggleLabel?: string;
  /** 펼친 상태 토글 문구 (기본 '접기') */
  openLabel?: string;
  className?: string;
  bodyClassName?: string;
  testId?: string;
  sectionRef?: Ref<HTMLElement>;
};

const SIZE_CLS = {
  md: {
    section: 'rounded-2xl',
    toggle: 'min-h-[64px] gap-2.5 px-3.5 sm:px-5 py-2.5',
    title: 'text-sm sm:text-base',
    summary: 'truncate text-xs sm:text-[13px]',
    toggleText: 'text-xs',
    chevron: 'w-4 h-4',
    body: 'px-3.5 sm:px-5 pt-3.5 pb-4 sm:pb-5'
  },
  sm: {
    section: 'rounded-xl',
    toggle: 'min-h-[48px] gap-2 px-3 sm:px-4 py-2',
    title: 'text-[13px] sm:text-sm',
    summary: 'truncate text-xs',
    toggleText: 'text-xs',
    chevron: 'w-3.5 h-3.5',
    body: 'px-3 sm:px-4 pt-3 pb-3.5'
  }
} as const;

export function AccordionSection({
  title,
  icon,
  summary,
  children,
  open,
  defaultOpen = false,
  onOpenChange,
  ariaLabel,
  id,
  headingLevel = 2,
  size = 'md',
  tone = 'card',
  toggleLabel = '펼치기',
  openLabel = '접기',
  className = '',
  bodyClassName,
  testId,
  sectionRef
}: AccordionSectionProps) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? Boolean(open) : innerOpen;
  const bodyId = `${useId()}-panel`;
  const sz = SIZE_CLS[size];
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const label = ariaLabel ?? (typeof title === 'string' ? title : undefined);

  const toggle = () => {
    const next = !isOpen;
    if (!isControlled) setInnerOpen(next);
    onOpenChange?.(next);
  };

  return (
    <section
      id={id}
      ref={sectionRef}
      aria-label={label}
      data-testid={testId}
      data-open={isOpen ? 'true' : 'false'}
      className={`border border-line/70 overflow-hidden ${tone === 'canvas' ? 'bg-canvas/60' : 'bg-card'} ${sz.section} ${className}`}
    >
      <Heading className="m-0 text-base font-normal leading-normal">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={bodyId}
          data-testid={testId ? `${testId}-toggle` : undefined}
          onClick={toggle}
          className={`w-full flex items-center text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gold/70 active:scale-[0.98] motion-reduce:active:scale-100 ${sz.toggle}`}
        >
          {icon && (
            <span aria-hidden="true" className="shrink-0 inline-flex items-center justify-center">
              {icon}
            </span>
          )}
          <span className="min-w-0 flex-1 flex flex-col justify-center gap-0.5">
            <span className={`block truncate font-bold tracking-tight text-white ${sz.title}`}>{title}</span>
            {!isOpen && summary && (
              <span
                data-testid={testId ? `${testId}-summary` : undefined}
                className={`block font-semibold text-ink-2 tabular-nums leading-snug ${sz.summary}`}
              >
                {summary}
              </span>
            )}
          </span>
          <span className={`shrink-0 inline-flex items-center gap-1 font-bold text-brand-soft whitespace-nowrap ${sz.toggleText}`}>
            {isOpen ? openLabel : toggleLabel}
            <ChevronDown
              aria-hidden="true"
              className={`${sz.chevron} shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
            />
          </span>
        </button>
      </Heading>
      {isOpen && (
        <div
          id={bodyId}
          role="region"
          aria-label={label ? `${label} 내용` : '내용'}
          className={`border-t border-line/70 wgg-accordion-body ${bodyClassName ?? sz.body}`}
        >
          {children}
        </div>
      )}
    </section>
  );
}

export default AccordionSection;
