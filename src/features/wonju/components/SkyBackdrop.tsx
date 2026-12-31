import type { SkyPhase } from '../skyAtmosphere';

// ============================================================================
// 야구장 하늘 배경 레이어 (2026-12-28)
//   · 부모는 `relative isolate overflow-hidden` 이어야 한다 (-z-10 이 부모 안에 갇힘)
//   · 접속 시 현재 단계의 sky/{phase}.webp 딱 1장만 내려받는다 (34~53KB · 글자 0)
//   · 다크 네이비 그라데이션 오버레이(상단 약하게 → 하단 #0B1120 완전 페이드)로
//     글씨·검색창·칩 가독성 유지 · 밤(night)은 이미지가 이미 어두워 오버레이를 더 가볍게
//     (2026-12-28 밤 21:10 피드백: opacity 0.55 + 진한 오버레이로 하늘이 죽어 보이던 문제 → opacity 0.85/0.95 + 상단 투명)
//   · 비 오는 날씨엔 고정 27개 .sky-rain-drop 빗방울(18~26px)이 .sky-rain 안에서 낙하(@keyframes wgg-rain-fall)
//   · 온도·일출·일몰 숫자·문구 배지는 표시하지 않는다
// ============================================================================

export type SkyRainDrop = {
  /** 가로 위치(%) */
  left: number;
  /** 음수 delay(s) — 첫 프레임부터 이미 떨어지는 빗방울 */
  delay: number;
  /** 낙하 시간(s) — 0.55~0.95s */
  duration: number;
  /** 빗방울 길이(px) — 18~26px */
  length: number;
  /** 불투명도 — 0.46~0.92 */
  opacity: number;
};

/**
 * 고정적(deterministic) 빗방울 27개 — raining 일 때만 렌더한다.
 * · 이전 CSS repeating-linear-gradient 직선을 선 방향으로 평행 이동하면 모든 프레임이
 *   똑같아져 비가 멈춘 것처럼 보이는 버그가 있었다(2026-12-28 수정).
 * · 이제는 짧은 빗방울(18~26px)마다 서로 다른 left · delay · duration · opacity 로
 *   @keyframes wgg-rain-fall (위 → 아래+왼쪽 대각선 낙하) 을 반복한다.
 */
export const SKY_RAIN_DROPS: SkyRainDrop[] = [
  { left: 2, delay: -0.12, duration: 0.58, length: 22, opacity: 0.85 },
  { left: 5, delay: -0.41, duration: 0.88, length: 18, opacity: 0.55 },
  { left: 9, delay: -0.7, duration: 0.66, length: 25, opacity: 0.9 },
  { left: 13, delay: -0.28, duration: 0.92, length: 20, opacity: 0.5 },
  { left: 16, delay: -0.55, duration: 0.6, length: 24, opacity: 0.8 },
  { left: 20, delay: -0.05, duration: 0.78, length: 19, opacity: 0.62 },
  { left: 24, delay: -0.83, duration: 0.64, length: 26, opacity: 0.92 },
  { left: 27, delay: -0.36, duration: 0.86, length: 18, opacity: 0.52 },
  { left: 31, delay: -0.61, duration: 0.56, length: 23, opacity: 0.78 },
  { left: 35, delay: -0.18, duration: 0.74, length: 21, opacity: 0.66 },
  { left: 38, delay: -0.9, duration: 0.68, length: 25, opacity: 0.88 },
  { left: 42, delay: -0.47, duration: 0.94, length: 18, opacity: 0.48 },
  { left: 46, delay: -0.1, duration: 0.59, length: 24, opacity: 0.84 },
  { left: 49, delay: -0.66, duration: 0.82, length: 20, opacity: 0.58 },
  { left: 53, delay: -0.31, duration: 0.63, length: 26, opacity: 0.9 },
  { left: 57, delay: -0.77, duration: 0.9, length: 19, opacity: 0.54 },
  { left: 60, delay: -0.22, duration: 0.57, length: 22, opacity: 0.8 },
  { left: 64, delay: -0.52, duration: 0.72, length: 24, opacity: 0.7 },
  { left: 68, delay: -0.03, duration: 0.84, length: 18, opacity: 0.5 },
  { left: 71, delay: -0.85, duration: 0.61, length: 25, opacity: 0.9 },
  { left: 75, delay: -0.38, duration: 0.76, length: 21, opacity: 0.64 },
  { left: 79, delay: -0.59, duration: 0.95, length: 18, opacity: 0.46 },
  { left: 82, delay: -0.15, duration: 0.6, length: 23, opacity: 0.82 },
  { left: 86, delay: -0.72, duration: 0.8, length: 20, opacity: 0.6 },
  { left: 90, delay: -0.44, duration: 0.65, length: 26, opacity: 0.88 },
  { left: 95, delay: -0.26, duration: 0.87, length: 19, opacity: 0.52 },
  { left: 98, delay: -0.68, duration: 0.58, length: 22, opacity: 0.76 },
];

export function skyImageSrc(phase: SkyPhase): string {
  return `/sky/${phase}.webp`;
}

export type SkyBackdropVariant = 'header' | 'banner';

export default function SkyBackdrop({
  phase,
  raining,
  variant = 'header',
  compact = false
}: {
  phase: SkyPhase;
  raining: boolean;
  variant?: SkyBackdropVariant;
  /** 짧은 배너(PageHero·일정 82~232px)용 — 부제까지 AA 4.5:1 을 지키도록 스크림 하단 바닥값을 올린다 */
  compact?: boolean;
}) {
  const isHeader = variant === 'header';
  const isBanner = variant === 'banner';
  const isNight = phase === 'night';
  // 2026-12-29: 낮·새벽 밝은 하늘에서는 상단 스트립 글자·아이콘이 밝은 하늘색에 파묻히므로
  // 헤더 상단에만 얇은 다크 스크림을 깐다(낮 하늘 감성은 그대로 · 노을은 더 옅게 · 밤은 스크림 없음).
  const isBrightSky = phase === 'day' || phase === 'dawn';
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
        className={`absolute inset-0 h-full w-full object-cover ${isNight ? 'opacity-95' : 'opacity-85'}`}
        style={{ objectPosition: isHeader ? '50% 28%' : '50% 34%' }}
      />
      {/* 다크 네이비 페이드 — 상단~중단(하늘·조명)은 거의 투명, 하단 경계만 #0B1120 으로 부드럽게 페이드 */}
      <div
        data-testid="sky-backdrop-shade"
        className="absolute inset-0"
        style={{
          background: isHeader
            ? isNight
              ? 'linear-gradient(180deg, rgba(11,17,32,0.04) 0%, rgba(11,17,32,0.16) 48%, rgba(11,17,32,0.68) 84%, #0B1120 100%)'
              : 'linear-gradient(180deg, rgba(11,17,32,0.08) 0%, rgba(11,17,32,0.22) 48%, rgba(11,17,32,0.72) 84%, #0B1120 100%)'
            : isNight
              ? 'linear-gradient(180deg, rgba(11,17,32,0.08) 0%, rgba(11,17,32,0.2) 48%, rgba(11,17,32,0.7) 84%, #0B1120 100%)'
              : 'linear-gradient(180deg, rgba(11,17,32,0.14) 0%, rgba(11,17,32,0.28) 48%, rgba(11,17,32,0.74) 84%, #0B1120 100%)'
        }}
      />
      {/* banner 텍스트 보호 스크림(2026-12-31 · UI 감사 1차) — 밝은 낮·새벽 하늘 위 흰 제목 실측 2.50~2.65:1 → AA 4.5:1 이상.
          day·dawn = 강(bright) · sunset = 중(sunset) · night = 없음(밤 하늘은 그대로). 값은 style.css 토큰 1곳에서 관리. */}
      {isBanner && !isNight && (
        <div
          data-testid="sky-banner-scrim"
          data-sky-scrim={isBrightSky ? 'bright' : 'sunset'}
          className={`sky-banner-text-scrim${compact ? ' sky-banner-text-scrim-compact' : ''}`}
        />
      )}
      {/* 상단 가독성 스크림(2026-12-29) — 헤더 스트립(일정 · 티어 기준 · 용어 · 💬 · ★ 내 팀)의 글자·아이콘 대비 보강 */}
      {isHeader && !isNight && (
        <div
          data-testid="sky-top-scrim"
          data-sky-scrim={isBrightSky ? 'bright' : 'sunset'}
          className="pointer-events-none absolute inset-x-0 top-0"
          style={{
            height: 128,
            background: isBrightSky
              ? 'linear-gradient(180deg, rgba(11,17,32,0.72) 0%, rgba(11,17,32,0.36) 45%, rgba(11,17,32,0) 78%)'
              : 'linear-gradient(180deg, rgba(11,17,32,0.48) 0%, rgba(11,17,32,0.22) 45%, rgba(11,17,32,0) 78%)'
          }}
        />
      )}
      {raining && (
        <div className="sky-rain" data-testid="sky-rain" aria-hidden="true">
          {SKY_RAIN_DROPS.map((drop, i) => (
            <span
              key={i}
              className="sky-rain-drop"
              data-testid="sky-rain-drop"
              style={{
                left: `${drop.left}%`,
                height: `${drop.length}px`,
                opacity: drop.opacity,
                animationDelay: `${drop.delay}s`,
                animationDuration: `${drop.duration}s`
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
