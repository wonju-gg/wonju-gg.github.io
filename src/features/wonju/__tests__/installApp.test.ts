import { beforeEach, describe, expect, it } from 'vitest';
import {
  INSTALL_BANNER_HIDE_DAYS,
  INSTALL_BANNER_HIDE_MS,
  INSTALL_DISMISS_KEY,
  INSTALL_VISIT_COUNT_KEY,
  __resetInstallStateForTests,
  dismissInstallBanner,
  getInstallSnapshot,
  handleAppInstalled,
  handleBeforeInstallPrompt,
  isIOSDevice,
  isInstallBannerDismissed,
  isMobileUserAgent,
  isStandaloneMode,
  readStorageValue,
  readVisitCount,
  recordVisit,
  shouldShowInstallBanner,
  subscribeInstall,
  triggerNativeInstall,
  writeStorageValue
} from '../installApp';

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
}

class ThrowingStorage {
  getItem(): string | null {
    throw new Error('storage blocked');
  }
  setItem(): void {
    throw new Error('storage blocked');
  }
}

const NOW = 1_800_000_000_000;

describe('installApp — 홈 화면에 추가 방문·닫기·표시 조건', () => {
  it('방문 횟수는 세션당 1회만 증가한다 (첫 방문 = 1 · 같은 세션 재호출 = 1 · 새 세션 = 2)', () => {
    const local = new MemoryStorage();
    const s1 = new MemoryStorage();
    expect(recordVisit(local, s1)).toBe(1);
    expect(recordVisit(local, s1)).toBe(1);
    expect(readVisitCount(local)).toBe(1);

    const s2 = new MemoryStorage();
    expect(recordVisit(local, s2)).toBe(2);
    expect(recordVisit(local, s2)).toBe(2);

    const s3 = new MemoryStorage();
    expect(recordVisit(local, s3)).toBe(3);
  });

  it('localStorage 가 막혀 있으면 예외 없이 항상 1 (배너는 절대 표시되지 않는다)', () => {
    const blocked = new ThrowingStorage();
    expect(() => recordVisit(blocked, blocked)).not.toThrow();
    expect(recordVisit(blocked, blocked)).toBe(1);
    expect(readVisitCount(blocked)).toBe(0);
    expect(readStorageValue(null, INSTALL_VISIT_COUNT_KEY)).toBeNull();
    expect(writeStorageValue(null, INSTALL_VISIT_COUNT_KEY, '3')).toBe(false);
    expect(writeStorageValue(blocked, INSTALL_VISIT_COUNT_KEY, '3')).toBe(false);
  });

  it('sessionStorage 만 막혀 있으면 페이지 로드(호출)마다 1씩 증가한다', () => {
    const local = new MemoryStorage();
    const blocked = new ThrowingStorage();
    expect(recordVisit(local, blocked)).toBe(1);
    expect(recordVisit(local, blocked)).toBe(2);
    expect(recordVisit(local, blocked)).toBe(3);
  });

  it('저장된 방문 횟수가 이상한 값이면 0 으로 본다', () => {
    const local = new MemoryStorage();
    local.setItem(INSTALL_VISIT_COUNT_KEY, 'abc');
    expect(readVisitCount(local)).toBe(0);
    local.setItem(INSTALL_VISIT_COUNT_KEY, '-5');
    expect(readVisitCount(local)).toBe(0);
  });

  it('× 닫기 → 30일 동안 숨김 유지, 딱 30일이 지나면 다시 표시', () => {
    const local = new MemoryStorage();
    expect(isInstallBannerDismissed(local, NOW)).toBe(false);

    dismissInstallBanner(local, NOW);
    expect(local.getItem(INSTALL_DISMISS_KEY)).toBe(String(NOW));
    expect(isInstallBannerDismissed(local, NOW)).toBe(true);
    expect(isInstallBannerDismissed(local, NOW + 24 * 60 * 60 * 1000)).toBe(true);
    expect(isInstallBannerDismissed(local, NOW + INSTALL_BANNER_HIDE_MS - 1)).toBe(true);
    expect(isInstallBannerDismissed(local, NOW + INSTALL_BANNER_HIDE_MS)).toBe(false);
    expect(isInstallBannerDismissed(local, NOW + INSTALL_BANNER_HIDE_MS + 1000)).toBe(false);
    expect(INSTALL_BANNER_HIDE_DAYS).toBe(30);
  });

  it('닫기 시각이 없거나 깨진 값이면 숨기지 않는다', () => {
    const local = new MemoryStorage();
    local.setItem(INSTALL_DISMISS_KEY, 'not-a-number');
    expect(isInstallBannerDismissed(local, NOW)).toBe(false);
    local.setItem(INSTALL_DISMISS_KEY, '0');
    expect(isInstallBannerDismissed(local, NOW)).toBe(false);
    expect(isInstallBannerDismissed(new ThrowingStorage(), NOW)).toBe(false);
  });

  it('배너 표시 조건 — 첫 방문(1)에는 절대 표시하지 않는다', () => {
    const base = { visitCount: 2, dismissed: false, standalone: false, installed: false };
    expect(shouldShowInstallBanner(base)).toBe(true);
    expect(shouldShowInstallBanner({ ...base, visitCount: 1 })).toBe(false);
    expect(shouldShowInstallBanner({ ...base, visitCount: 0 })).toBe(false);
    expect(shouldShowInstallBanner({ ...base, dismissed: true })).toBe(false);
    expect(shouldShowInstallBanner({ ...base, standalone: true })).toBe(false);
    expect(shouldShowInstallBanner({ ...base, installed: true })).toBe(false);
  });

  it('standalone 판정 — display-mode: standalone 또는 iOS navigator.standalone', () => {
    expect(isStandaloneMode(true, false)).toBe(true);
    expect(isStandaloneMode(false, true)).toBe(true);
    expect(isStandaloneMode(true, true)).toBe(true);
    expect(isStandaloneMode(false, false)).toBe(false);
    expect(isStandaloneMode(false, undefined)).toBe(false);
    expect(isStandaloneMode(false, null)).toBe(false);
  });

  it('iOS · 모바일 UA 판정 (iPadOS 13+ 데스크톱 UA 포함)', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    const ipad = 'Mozilla/5.0 (iPad; CPU OS 12_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1';
    const ipadDesktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
    const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
    const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

    expect(isIOSDevice(iphone)).toBe(true);
    expect(isIOSDevice(ipad)).toBe(true);
    expect(isIOSDevice(ipadDesktop, 'MacIntel', 5)).toBe(true);
    expect(isIOSDevice(ipadDesktop, 'MacIntel', 0)).toBe(false);
    expect(isIOSDevice(android)).toBe(false);
    expect(isIOSDevice(windows)).toBe(false);

    expect(isMobileUserAgent(android)).toBe(true);
    expect(isMobileUserAgent(iphone)).toBe(true);
    expect(isMobileUserAgent(windows)).toBe(false);
  });
});

describe('installApp — beforeinstallprompt 가로채기 · 네이티브 설치 프롬프트', () => {
  beforeEach(() => {
    __resetInstallStateForTests();
  });

  function promptEvent(outcome: 'accepted' | 'dismissed', opts: { reject?: boolean } = {}) {
    const state = { prevented: false, prompted: 0 };
    const event = {
      preventDefault: () => {
        state.prevented = true;
      },
      prompt: async () => {
        state.prompted += 1;
        if (opts.reject) throw new Error('prompt failed');
      },
      userChoice: Promise.resolve({ outcome, platform: 'web' })
    };
    return { event, state };
  }

  it('이벤트를 가로채 보관하고 preventDefault · 수락 시 설치 완료 상태로 바뀐다', async () => {
    const { event, state } = promptEvent('accepted');
    handleBeforeInstallPrompt(event as unknown as Event);
    expect(state.prevented).toBe(true);
    expect(getInstallSnapshot().canPrompt).toBe(true);

    const outcome = await triggerNativeInstall();
    expect(outcome).toBe('accepted');
    expect(state.prompted).toBe(1);
    expect(getInstallSnapshot()).toMatchObject({ canPrompt: false, installed: true });
    // 프롬프트는 1회용 — 다시 호출하면 안내 모달 경로('unavailable')
    expect(await triggerNativeInstall()).toBe('unavailable');
  });

  it('사용자가 닫으면 dismissed · 설치 완료로 보지 않는다', async () => {
    const { event } = promptEvent('dismissed');
    handleBeforeInstallPrompt(event as unknown as Event);
    expect(await triggerNativeInstall()).toBe('dismissed');
    expect(getInstallSnapshot()).toMatchObject({ canPrompt: false, installed: false });
  });

  it('beforeinstallprompt 가 없으면 unavailable (→ iOS/일반 안내 모달)', async () => {
    expect(await triggerNativeInstall()).toBe('unavailable');
  });

  it('prompt() 가 실패하면 예외 없이 unavailable 로 돌아오고 보관 이벤트를 비운다', async () => {
    const { event } = promptEvent('accepted', { reject: true });
    handleBeforeInstallPrompt(event as unknown as Event);
    expect(await triggerNativeInstall()).toBe('unavailable');
    expect(getInstallSnapshot().canPrompt).toBe(false);
  });

  it('appinstalled 이벤트를 받으면 설치 완료 상태이고 구독자에게 알린다', () => {
    let calls = 0;
    const unsubscribe = subscribeInstall(() => {
      calls += 1;
    });
    const { event } = promptEvent('accepted');
    handleBeforeInstallPrompt(event as unknown as Event);
    handleAppInstalled();
    expect(getInstallSnapshot()).toMatchObject({ canPrompt: false, installed: true });
    expect(calls).toBe(2);
    unsubscribe();
    handleAppInstalled();
    expect(calls).toBe(2);
  });
});
