/**
 * WONJU.GG 「홈 화면에 추가」(PWA 설치) 공용 헬퍼 — 2026-12-28
 *
 * · 첫 방문(0초) 팝업은 절대 띄우지 않는다.
 * · 방문 횟수는 세션당 1회만 +1 (sessionStorage 플래그) · 닫기 시각은 localStorage 에 저장.
 * · 시크릿 모드 · 저장소 차단 환경에서는 모든 접근을 try/catch 로 감싸 예외 없이
 *   "배너 숨김" 쪽으로 안전하게 동작한다(첫 방문 규칙 유지).
 * · Android/Chromium 의 `beforeinstallprompt` 이벤트는 모듈 로드 시점부터 가로채 보관해
 *   버튼 클릭 시 네이티브 설치 프롬프트를 호출한다.
 */

export const INSTALL_VISIT_COUNT_KEY = 'wonju:install-visit-count';
export const INSTALL_VISIT_SESSION_KEY = 'wonju:install-visit-session';
export const INSTALL_DISMISS_KEY = 'wonju:install-banner-dismissed-at';
export const INSTALL_BANNER_HIDE_DAYS = 30;
export const INSTALL_BANNER_HIDE_MS = INSTALL_BANNER_HIDE_DAYS * 24 * 60 * 60 * 1000;
/** 푸터 버튼 · 배너 버튼이 설치 안내를 요청할 때 보내는 window 이벤트 */
export const INSTALL_REQUEST_EVENT = 'wonju:install-request';

export type StorageLike =
  | {
      getItem(key: string): string | null;
      setItem(key: string, value: string): void;
    }
  | null
  | undefined;

// ── 저장소 안전 접근 ────────────────────────────────────────────────────────

export function readStorageValue(storage: StorageLike, key: string): string | null {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function writeStorageValue(storage: StorageLike, key: string, value: string): boolean {
  try {
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** 브라우저 저장소를 안전하게 꺼낸다(시크릿 모드 · 차단 환경이면 null) */
export function getBrowserStorage(kind: 'local' | 'session'): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

// ── 방문 횟수 ───────────────────────────────────────────────────────────────

export function readVisitCount(storage: StorageLike): number {
  const raw = readStorageValue(storage, INSTALL_VISIT_COUNT_KEY);
  const parsed = raw ? Number.parseInt(raw, 10) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * 세션당 1회만 방문 횟수를 +1 한다.
 * · 이미 이번 세션에서 셌으면 현재 값 그대로 반환.
 * · sessionStorage 가 막혀 있으면 호출마다 +1 (컴포넌트가 마운트 때 1회만 호출하므로 페이지 로드 = 1방문).
 * · localStorage 가 막혀 있으면 저장이 안 돼 항상 1 → 배너는 표시되지 않는다(안전).
 */
export function recordVisit(local: StorageLike, session: StorageLike): number {
  const current = readVisitCount(local);
  if (readStorageValue(session, INSTALL_VISIT_SESSION_KEY) === '1') return current;
  writeStorageValue(session, INSTALL_VISIT_SESSION_KEY, '1');
  const next = Math.min(current + 1, 9999);
  writeStorageValue(local, INSTALL_VISIT_COUNT_KEY, String(next));
  return next;
}

// ── 배너 닫기(30일) ─────────────────────────────────────────────────────────

export function readBannerDismissedAt(storage: StorageLike): number {
  const raw = readStorageValue(storage, INSTALL_DISMISS_KEY);
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** 닫은 뒤 30일 동안은 배너를 숨긴다. 딱 30일이 지나면 다시 보여 준다. */
export function isInstallBannerDismissed(storage: StorageLike, now: number): boolean {
  const dismissedAt = readBannerDismissedAt(storage);
  if (!dismissedAt) return false;
  return now - dismissedAt < INSTALL_BANNER_HIDE_MS;
}

export function dismissInstallBanner(storage: StorageLike, now: number): void {
  writeStorageValue(storage, INSTALL_DISMISS_KEY, String(now));
}

// ── 표시 조건 ───────────────────────────────────────────────────────────────

export function shouldShowInstallBanner(state: {
  visitCount: number;
  dismissed: boolean;
  standalone: boolean;
  installed: boolean;
}): boolean {
  return state.visitCount >= 2 && !state.dismissed && !state.standalone && !state.installed;
}

// ── 실행 환경 판정 ──────────────────────────────────────────────────────────

/** `display-mode: standalone` 매치 결과 또는 iOS `navigator.standalone` 이면 앱처럼 열린 상태 */
export function isStandaloneMode(displayStandaloneMatches: boolean, navigatorStandalone?: boolean | null): boolean {
  return displayStandaloneMatches === true || navigatorStandalone === true;
}

export function detectStandalone(win: Window | undefined = typeof window !== 'undefined' ? window : undefined): boolean {
  if (!win) return false;
  let displayStandalone = false;
  try {
    displayStandalone = typeof win.matchMedia === 'function' && win.matchMedia('(display-mode: standalone)').matches;
  } catch {
    displayStandalone = false;
  }
  const navigatorStandalone = (win.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone;
  return isStandaloneMode(displayStandalone, navigatorStandalone);
}

/** iPhone · iPad · iPod (iPadOS 13+ 의 데스크톱 UA 포함) */
export function isIOSDevice(userAgent: string, platform = '', maxTouchPoints = 0): boolean {
  if (/iphone|ipad|ipod/i.test(userAgent)) return true;
  return /macintosh/i.test(userAgent) && /mac/i.test(platform) && maxTouchPoints > 1;
}

export function isMobileUserAgent(userAgent: string): boolean {
  return /android|iphone|ipad|ipod|mobile/i.test(userAgent);
}

// ── beforeinstallprompt 가로채기 · 설치 상태 스토어 ─────────────────────────

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface InstallSnapshot {
  /** 지금 네이티브 설치 프롬프트를 띄울 수 있는지(beforeinstallprompt 를 잡아 두었는지) */
  canPrompt: boolean;
  /** 앱(standalone)으로 열려 있는지 */
  standalone: boolean;
  /** 이번 세션에서 설치를 수락했거나 appinstalled 이벤트를 받았는지 */
  installed: boolean;
}

export type InstallPromptOutcome = 'accepted' | 'dismissed' | 'unavailable';

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedThisSession = false;
let snapshot: InstallSnapshot | null = null;
const installListeners = new Set<() => void>();

const SERVER_SNAPSHOT: InstallSnapshot = { canPrompt: false, standalone: false, installed: false };

function computeSnapshot(): InstallSnapshot {
  return { canPrompt: deferredPrompt !== null, standalone: detectStandalone(), installed: installedThisSession };
}

export function getInstallSnapshot(): InstallSnapshot {
  if (!snapshot) snapshot = computeSnapshot();
  return snapshot;
}

export function getServerInstallSnapshot(): InstallSnapshot {
  return SERVER_SNAPSHOT;
}

export function subscribeInstall(listener: () => void): () => void {
  installListeners.add(listener);
  return () => {
    installListeners.delete(listener);
  };
}

export function notifyInstallChange(): void {
  snapshot = computeSnapshot();
  installListeners.forEach((listener) => listener());
}

/** `beforeinstallprompt` 가로채기 — 나중에 prompt() 를 직접 호출하려면 지금 preventDefault 해야 한다 */
export function handleBeforeInstallPrompt(event: Event): void {
  try {
    event.preventDefault();
  } catch {
    // preventDefault 가 없는 합성 이벤트여도 계속 진행
  }
  deferredPrompt = event as BeforeInstallPromptEvent;
  notifyInstallChange();
}

export function handleAppInstalled(): void {
  deferredPrompt = null;
  installedThisSession = true;
  notifyInstallChange();
}

export function getDeferredPrompt(): BeforeInstallPromptEvent | null {
  return deferredPrompt;
}

/** 네이티브 설치 프롬프트 호출 — 이벤트가 없으면 'unavailable'(→ 안내 모달) */
export async function triggerNativeInstall(): Promise<InstallPromptOutcome> {
  const promptEvent = deferredPrompt;
  if (!promptEvent) return 'unavailable';
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    deferredPrompt = null;
    if (choice?.outcome === 'accepted') installedThisSession = true;
    notifyInstallChange();
    return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch {
    deferredPrompt = null;
    notifyInstallChange();
    return 'unavailable';
  }
}

/** 다른 곳(푸터 「홈 화면에 추가」 버튼)에서 설치 프롬프트/안내 모달을 열 때 쓰는 요청 */
export function requestInstallGuide(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(INSTALL_REQUEST_EVENT));
}

/** 테스트 전용 — 모듈 전역 상태 초기화 */
export function __resetInstallStateForTests(): void {
  deferredPrompt = null;
  installedThisSession = false;
  snapshot = null;
  installListeners.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  window.addEventListener('appinstalled', handleAppInstalled);
  try {
    window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', notifyInstallChange);
  } catch {
    // 구형 브라우저의 MediaQueryList 는 addEventListener 가 없을 수 있음
  }
}
