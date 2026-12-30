/**
 * WONJU.GG 로딩 스피너 — 치악산 세 봉우리 W 마크 (2026-12-30 · 야구공 → W 마크 교체)
 *   · 0KB 순수 SVG + CSS (새 npm 패키지 0) — /favicon.svg 와 같은 좌표·색
 *     딥 네이비 타일(#081426) + 웜 화이트 W(#F7F3E8) + 로얄 골드 오른쪽 획(#D8A83C) + 골드 라이트 점(#F2D38A)
 *   · 은은한 호흡: style.css `wgg-wmark-pulse` 1.3s ease-in-out infinite (scale 0.94↔1.04 · opacity 0.86↔1)
 *   · showTrails — 스켈레톤 상단 배지용 은은한 골드 헤일로 링 1겹(`wgg-wmark-halo` 1.6s ease-out)
 *   · prefers-reduced-motion: reduce → pulse·트윙클·헤일로 애니메이션 정지(style.css)
 *   · 아이콘은 장식용(aria-hidden) — 옆 라벨이 role="status" 로 상태를 알린다.
 *     label 을 넘기면 role="img" + aria-label 로 단독 사용도 가능.
 *   · 컴포넌트 이름·props(size·showTrails·tone·className·label) 호환 유지 → 호출부 수정 0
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
  /** 헤일로 링 1겹 (스켈레톤 상단 배지용) */
  showTrails?: boolean;
  /** 마크 톤 — gold(기본: 골드 오른쪽 획·점) / white(모노크롬 웜 화이트) */
  tone?: 'gold' | 'white';
  className?: string;
  /** 스크린리더용 이름 — 없으면 장식용(aria-hidden) */
  label?: string;
}

// /favicon.svg 좌표 (viewBox 0 0 64 64) — 테스트가 public/favicon.svg 와 일치하는지 가드한다
export const WMARK_GEOMETRY = {
  tile: { fill: '#081426', rx: 14 },
  peaks: '13,25.5 20.3,50 32,14 43.7,50 51,28.5',
  goldStroke: { x1: 48.1, y1: 37.1, x2: 51, y2: 28.5 },
  dot: { cx: 56.5, cy: 14.5, r: 2.4, fill: '#F2D38A' },
  warmWhite: '#F7F3E8',
  gold: '#D8A83C'
} as const;

export function BaseballSpinner({
  size = 'md',
  showTrails = false,
  tone = 'gold',
  className = '',
  label
}: BaseballSpinnerProps) {
  const px = resolveBaseballSpinnerSize(size);
  const isGold = tone === 'gold';
  const warmWhite = WMARK_GEOMETRY.warmWhite;
  const accent = isGold ? WMARK_GEOMETRY.gold : warmWhite;
  const dot = isGold ? WMARK_GEOMETRY.dot.fill : warmWhite;
  const rim = accent;
  const rimOpacity = isGold ? '0.32' : '0.26';
  const halo = accent;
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
          className="baseball-spinner__halo"
          viewBox="0 0 64 64"
          fill="none"
          aria-hidden="true"
          data-testid="baseball-spinner-trails"
        >
          <rect
            x="1"
            y="1"
            width="62"
            height="62"
            rx="13"
            stroke={halo}
            strokeOpacity="0.75"
            strokeWidth="2"
          />
        </svg>
      )}
      <svg
        className="baseball-spinner__mark"
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        data-testid="baseball-spinner-mark"
      >
        {/* 딥 네이비 타일 + 은은한 골드 헤어라인 림 */}
        <rect
          x="0.75"
          y="0.75"
          width="62.5"
          height="62.5"
          rx={WMARK_GEOMETRY.tile.rx}
          fill={WMARK_GEOMETRY.tile.fill}
          stroke={rim}
          strokeOpacity={rimOpacity}
          strokeWidth="1.5"
        />
        {/* 치악산 세 봉우리 W — 웜 화이트 */}
        <polyline
          points={WMARK_GEOMETRY.peaks}
          fill="none"
          stroke={warmWhite}
          strokeWidth="7.6"
          strokeLinejoin="round"
          strokeLinecap="butt"
        />
        {/* 오른쪽 획 끝 — 로얄 골드 */}
        <line
          x1={WMARK_GEOMETRY.goldStroke.x1}
          y1={WMARK_GEOMETRY.goldStroke.y1}
          x2={WMARK_GEOMETRY.goldStroke.x2}
          y2={WMARK_GEOMETRY.goldStroke.y2}
          stroke={accent}
          strokeWidth="7.6"
          strokeLinecap="butt"
        />
        {/* 골드 라이트 점 */}
        <circle
          className="baseball-spinner__dot"
          cx={WMARK_GEOMETRY.dot.cx}
          cy={WMARK_GEOMETRY.dot.cy}
          r={WMARK_GEOMETRY.dot.r}
          fill={dot}
        />
      </svg>
    </span>
  );
}

export default BaseballSpinner;
