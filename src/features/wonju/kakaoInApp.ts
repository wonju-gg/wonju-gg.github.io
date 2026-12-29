// ============================================================================
// 카카오톡 인앱 브라우저 1탭 탈출 (2026-12-29 · Zero-Dependency)
//   · 한국 사회인야구 트래픽 대부분이 카톡 단톡방 링크로 유입되지만, 카톡 인앱
//     브라우저 안에서는 PWA 설치(beforeinstallprompt) · Web Push 구독이 막힌다.
//   · navigator.userAgent 에 KAKAOTALK 이 있을 때만 `kakaotalk://web/openExternal?url=...`
//     스킴으로 현재 페이지를 Chrome/Safari 외부 브라우저에서 1탭으로 다시 연다.
//   · 일반 Chrome/Safari/데스크톱에서는 isKakaoTalkInApp === false → 버튼 자체가 안 뜬다.
// ============================================================================

export const KAKAO_EXTERNAL_SCHEME_PREFIX = 'kakaotalk://web/openExternal?url=';

/** 인앱 브라우저 UA 판별 — 카카오톡 앱 웹뷰에만 true (대소문자 무관). */
export function isKakaoTalkInApp(userAgent: string | null | undefined): boolean {
  return /kakaotalk/i.test(String(userAgent || ''));
}

/** 현재 페이지 주소 → 카카오톡 외부 브라우저 열기 딥링크. */
export function buildKakaoExternalUrl(href: string): string {
  return `${KAKAO_EXTERNAL_SCHEME_PREFIX}${encodeURIComponent(String(href || ''))}`;
}

/** UA 가 카톡 인앱일 때만 외부 브라우저 열기 URL 을 돌려준다(아니면 null). */
export function getKakaoExternalUrl(
  userAgent: string | null | undefined,
  href: string
): string | null {
  if (!isKakaoTalkInApp(userAgent)) return null;
  return buildKakaoExternalUrl(href);
}

/**
 * 런타임(브라우저)에서 카톡 인앱인지 판별하고 외부 브라우저로 연다.
 * 성공 시 true, 카톡 인앱이 아니거나 브라우저 환경이 아니면 false (아무 일도 없음).
 */
export function openInExternalBrowser(href?: string): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const target = href || window.location.href;
  const url = getKakaoExternalUrl(navigator.userAgent, target);
  if (!url) return false;
  try {
    window.location.href = url;
    return true;
  } catch {
    return false;
  }
}

/** 컴포넌트에서 1회 계산용 — 브라우저가 아니면 false. */
export function detectKakaoTalkInApp(): boolean {
  if (typeof navigator === 'undefined') return false;
  return isKakaoTalkInApp(navigator.userAgent);
}
