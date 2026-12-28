import type { SkyPhase } from '../skyAtmosphere';

// ============================================================================
// 야구장 하늘 배경 레이어 (2026-12-28)
//   · 부모는 `relative isolate overflow-hidden` 이어야 한다 (-z-10 이 부모 안에 갇힘)
//   · 접속 시 현재 단계의 sky/{phase}.webp 딱 1장만 내려받는다 (34~53KB · 글자 0)
//   · 다크 네이비 그라데이션 오버레이(상단 약하게 → 하단 #0B1120 완전 페이드)로
//     글씨·검색창·칩 가독성 유지 · 비 오는 날씨엔 0KB 순수 CSS 빗줄기(.sky-rain)
//   · 온도·일출·일몰 숫자·문구 배지는 표시하지 않는다 — 오직 하늘 분위기만
// ============================================================================

export function skyImageSrc(phase: SkyPhase): string {
  return `/sky/${phase}.webp`;
}

export type SkyBackdropVariant = 'header' | 'banner';

export default function SkyBackdrop({
  phase,
  raining,
  variant = 'header'
}: {
  phase: SkyPhase;
  raining: boolean;
  variant?: SkyBackdropVariant;
}) {
  const isHeader = variant === 'header';
  return (
    <div
      aria-hidden="true"
      data-testid="sky-backdrop"
      data-sky-phase={phase}
      data-sky-rain={raining ? 'true' : 'false'}
      data-sky-variant={variant}
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-canvas select-none"
    >
      <img
        src={skyImageSrc(phase)}
        alt=""
        draggable={false}
        decoding="async"
        data-testid="sky-backdrop-image"
        className="absolute inset-0 h-full w-full object-cover opacity-55"
        style={{ objectPosition: isHeader ? '50% 36%' : '50% 42%' }}
      />
      {/* 다크 네이비 페이드 — 상단은 약하게, 하단은 #0B1120 완전히 녹아들게 */}
      <div
        data-testid="sky-backdrop-shade"
        className="absolute inset-0"
        style={{
          background: isHeader
            ? 'linear-gradient(180deg, rgba(11,17,32,0.34) 0%, rgba(11,17,32,0.52) 42%, rgba(11,17,32,0.84) 78%, #0B1120 100%)'
            : 'linear-gradient(180deg, rgba(11,17,32,0.34) 0%, rgba(11,17,32,0.5) 48%, rgba(11,17,32,0.84) 82%, #0B1120 100%)'
        }}
      />
      {raining && <div className="sky-rain" data-testid="sky-rain" aria-hidden="true" />}
    </div>
  );
}
