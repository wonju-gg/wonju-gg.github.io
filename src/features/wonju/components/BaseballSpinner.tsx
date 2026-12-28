/**
 * ⚾ WONJU.GG 직구 야구공 로딩 스피너 — 0KB 순수 SVG + CSS (새 npm 패키지 0)
 *   · 로얄 골드(#FACC15) 또는 화이트(#F8FAFC) 야구공 + 빨간 실밥(#EF4444) 솔기 2줄기 + 미세 스티치
 *   · 실제 포심 직구 백스핀 고속 회전: style.css `wgg-fastball-spin` 0.32s linear infinite reverse
 *   · showTrails — 스켈레톤 상단 배지용 직구 스피드 잔상 2줄(회전하지 않고 뒤에서 잔상)
 *   · prefers-reduced-motion: reduce → 회전·잔상 애니메이션 정지(style.css)
 *   · 아이콘은 장식용(aria-hidden) — 옆 라벨이 role="status" 로 상태를 알린다.
 *     label 을 넘기면 role="img" + aria-label 로 단독 사용도 가능.
 */
import type { CSSProperties } from 'react';

export type BaseballSpinnerSize = 'sm' | 'md' | 'lg' | number;

const SIZE_MAP: Record<'sm' | 'md' | 'lg', number> = { sm: 16, md: 28, lg: 36 };

export function resolveBaseballSpinnerSize(size: BaseballSpinnerSize = 'md'): number {
  if (typeof size === 'number') {
    return Number.isFinite(size) ? Math.max(8, Math.round(size)) : SIZE_MAP.md;
  }
  return SIZE_MAP[size] ?? SIZE_MAP.md;
}

export interface BaseballSpinnerProps {
  /** sm=16px · md=28px(기본) · lg=36px 또는 숫자 px */
  size?: BaseballSpinnerSize;
  /** 직구 스피드 잔상 2줄 (스켈레톤 상단 배지용) */
  showTrails?: boolean;
  /** 야구공 색 — 로얄 골드(기본) / 화이트 */
  tone?: 'gold' | 'white';
  className?: string;
  /** 스크린리더용 이름 — 없으면 장식용(aria-hidden) */
  label?: string;
}

export function BaseballSpinner({
  size = 'md',
  showTrails = false,
  tone = 'gold',
  className = '',
  label
}: BaseballSpinnerProps) {
  const px = resolveBaseballSpinnerSize(size);
  const face = tone === 'gold' ? '#FACC15' : '#F8FAFC';
  const rim = tone === 'gold' ? '#B8892B' : '#CBD5E1';
  const gloss = tone === 'gold' ? '#FFF7CC' : '#FFFFFF';
  const trail = tone === 'gold' ? '#FACC15' : '#F8FAFC';
  const box: CSSProperties = { width: px, height: px };

  return (
    <span
      className={`baseball-spinner ${className}`.trim()}
      style={box}
      data-testid="baseball-spinner"
      data-size={px}
      data-tone={tone}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {showTrails && (
        <svg
          className="baseball-spinner__trails"
          viewBox="0 0 14 32"
          fill="none"
          aria-hidden="true"
          data-testid="baseball-spinner-trails"
        >
          <path
            d="M13 12.5H2.5"
            stroke={trail}
            strokeOpacity="0.62"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M10.5 20.5H5"
            stroke={trail}
            strokeOpacity="0.36"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      )}
      <svg className="baseball-spinner__ball" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <circle cx="16" cy="16" r="13" fill={face} stroke={rim} strokeWidth="1.2" />
        <path
          d="M8.4 11.2A9.6 9.6 0 0 1 15.6 6.4"
          stroke={gloss}
          strokeOpacity="0.5"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        {/* 솔기 2줄기 */}
        <g stroke="#EF4444" strokeWidth="1.45" strokeLinecap="round">
          <path d="M9.2 5.6C13.9 9.6 13.9 22.4 9.2 26.4" />
          <path d="M22.8 5.6C18.1 9.6 18.1 22.4 22.8 26.4" />
        </g>
        {/* 미세 스티치 — 솔기 위 점선 오버레이 */}
        <g stroke="#7F1D1D" strokeWidth="1.45" strokeLinecap="butt" strokeDasharray="1.1 2.5">
          <path d="M9.2 5.6C13.9 9.6 13.9 22.4 9.2 26.4" />
          <path d="M22.8 5.6C18.1 9.6 18.1 22.4 22.8 26.4" />
        </g>
      </svg>
    </span>
  );
}

export default BaseballSpinner;
