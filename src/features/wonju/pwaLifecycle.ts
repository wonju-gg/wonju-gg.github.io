// ============================================================================
// WONJU.GG — PWA 라이프사이클 헬퍼 (2026-12-30)
//   1) 앱 로드 시 초경량 /sw.js 자동 등록 (삼성 인터넷·안드로이드 WebAPK 설치 호환)
//      · public/sw.js 는 fetch 가로채기/오프라인 캐시가 0이므로 캐시 꼬임 위험 0.
//   2) 장시간(15분+) 백그라운드 복귀 시 최신 데이터·배포 자동 감지
//      · 잠깐 카톡 보고 돌아올 때(15분 미만)는 네트워크 요청 0 · 보던 화면 100% 유지.
//      · 15분+ 뒤 복귀했을 때 manifest.json(generated_at) 또는 index ETag 가 바뀌었으면
//        입력 중/모달 열림이 아닐 때만 현재 URL 그대로 부드럽게 새로고침한다.
//      · 무한 새로고침 방지를 위해 sessionStorage 5분 쿨다운을 둔다.
// ============================================================================

export const PWA_SW_PATH = '/sw.js';
export const PWA_RESUME_CHECK_INTERVAL_MS = 15 * 60 * 1000;
export const PWA_RELOAD_COOLDOWN_MS = 5 * 60 * 1000;
export const PWA_RELOAD_STAMP_KEY = 'wgg:pwa-auto-reload-at';

export type VersionFingerprint = {
  manifestStamp: string;
  indexStamp: string;
};

/** 현재 페이지가 Service Worker 등록 가능한 안전한 출처인지(https 또는 localhost) */
export function canRegisterAppSw(win: Pick<Window, 'location'> | undefined = typeof window !== 'undefined' ? window : undefined): boolean {
  if (!win?.location) return false;
  const { protocol, hostname } = win.location;
  if (protocol === 'https:') return true;
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

/**
 * 앱 시작 시 /sw.js 를 조용히 1회 등록한다(알림을 켜지 않은 사용자도 WebAPK 설치 조건 충족).
 * 실패·미지원 환경에서도 절대 예외를 던지지 않는다.
 */
export function registerAppServiceWorker(): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator) || !canRegisterAppSw(window)) return;

  const doRegister = () => {
    void navigator.serviceWorker.register(PWA_SW_PATH, { scope: '/' }).catch(() => {
      // 프라이빗 모드 · 사내망 제한 환경은 조용히 무시
    });
  };

  if (document.readyState === 'complete') {
    doRegister();
  } else {
    window.addEventListener('load', doRegister, { once: true });
  }
}

/** 현재 사용자가 폼 입력 중이거나 모달을 열어 둔 상태인지(새로고침으로 입력 유실 방지) */
export function isUserEditingOrModalOpen(doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): boolean {
  if (!doc) return false;
  const active = doc.activeElement as HTMLElement | null;
  if (active) {
    const tag = active.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) {
      return true;
    }
  }
  return doc.querySelector('[role="dialog"][aria-modal="true"]') !== null;
}

/** 두 버전 지문이 모두 비어 있지 않고 달라졌는지(새 배포 또는 새 경기 데이터 반영) */
export function hasVersionChanged(
  baseline: VersionFingerprint | null,
  latest: VersionFingerprint | null
): boolean {
  if (!baseline || !latest) return false;
  if (baseline.manifestStamp && latest.manifestStamp && baseline.manifestStamp !== latest.manifestStamp) {
    return true;
  }
  if (baseline.indexStamp && latest.indexStamp && baseline.indexStamp !== latest.indexStamp) {
    return true;
  }
  return false;
}

export async function fetchVersionFingerprint(
  fetchImpl: typeof fetch = fetch,
  baseUrl: string = import.meta.env.BASE_URL || '/'
): Promise<VersionFingerprint | null> {
  const base = String(baseUrl || '/').replace(/\/?$/, '/');
  let manifestStamp = '';
  let indexStamp = '';

  try {
    const [mRes, iRes] = await Promise.all([
      fetchImpl(`${base}data/manifest.json`, { cache: 'no-store' }).catch(() => null),
      fetchImpl(base, { method: 'HEAD', cache: 'no-store' }).catch(() => null)
    ]);

    if (mRes && mRes.ok) {
      const mData = (await mRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (mData && typeof mData === 'object') {
        const gen = typeof mData.generated_at === 'string' ? mData.generated_at.trim() : '';
        const summary = mData.summary as Record<string, unknown> | undefined;
        const bytes = typeof summary?.total_bytes === 'number' ? String(summary.total_bytes) : '';
        manifestStamp = [gen, bytes].filter(Boolean).join('|');
      }
    }

    if (iRes && iRes.ok) {
      const etag = iRes.headers?.get?.('etag') || '';
      const lastMod = iRes.headers?.get?.('last-modified') || '';
      indexStamp = (etag || lastMod).trim();
    }
  } catch {
    return null;
  }

  if (!manifestStamp && !indexStamp) return null;
  return { manifestStamp, indexStamp };
}

function canAutoReloadNow(now: number, storage: Pick<Storage, 'getItem' | 'setItem'> | null): boolean {
  if (!storage) return true;
  try {
    const raw = storage.getItem(PWA_RELOAD_STAMP_KEY);
    const prev = raw ? Number(raw) : 0;
    if (Number.isFinite(prev) && prev > 0 && now - prev < PWA_RELOAD_COOLDOWN_MS) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function markAutoReloaded(now: number, storage: Pick<Storage, 'setItem'> | null): void {
  if (!storage) return;
  try {
    storage.setItem(PWA_RELOAD_STAMP_KEY, String(now));
  } catch {
    // 저장소 차단 환경은 무시
  }
}

export type ResumeFreshOptions = {
  intervalMs?: number;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  now?: () => number;
  reload?: () => void;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  doc?: Document;
};

/**
 * 장시간(기본 15분) 백그라운드 후 복귀 시 새 데이터/배포가 있으면 현재 화면 그대로 새로고침한다.
 * · 테스트·언마운트 시 정리할 수 있게 cleanup 함수를 반환한다.
 */
export function installResumeFreshCheck(options: ResumeFreshOptions = {}): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  const intervalMs = options.intervalMs ?? PWA_RESUME_CHECK_INTERVAL_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl ?? import.meta.env.BASE_URL ?? '/';
  const nowFn = options.now ?? (() => Date.now());
  const reloadFn = options.reload ?? (() => window.location.reload());
  const doc = options.doc ?? document;
  let storage: Pick<Storage, 'getItem' | 'setItem'> | null = null;
  if (options.storage !== undefined) {
    storage = options.storage;
  } else {
    try {
      storage = window.sessionStorage;
    } catch {
      storage = null;
    }
  }

  let baseline: VersionFingerprint | null = null;
  let lastCheckedAt = nowFn();
  let checking = false;
  let alive = true;

  // 첫 로드 기준 지문은 브라우저가 한가할 때 1회만 가볍게 캡처
  const captureBaseline = () => {
    if (!alive) return;
    void fetchVersionFingerprint(fetchImpl, baseUrl).then((fp) => {
      if (alive && fp && !baseline) baseline = fp;
    });
  };
  if (doc.readyState === 'complete') {
    captureBaseline();
  } else {
    window.addEventListener('load', captureBaseline, { once: true });
  }

  const checkOnResume = async () => {
    if (!alive || checking) return;
    if (doc.visibilityState !== 'visible') return;
    const currentNow = nowFn();
    if (currentNow - lastCheckedAt < intervalMs) return;
    if (isUserEditingOrModalOpen(doc)) return;

    checking = true;
    lastCheckedAt = currentNow;
    try {
      const latest = await fetchVersionFingerprint(fetchImpl, baseUrl);
      if (!alive || !latest) return;
      if (!baseline) {
        baseline = latest;
        return;
      }
      if (hasVersionChanged(baseline, latest) && !isUserEditingOrModalOpen(doc)) {
        if (canAutoReloadNow(currentNow, storage)) {
          markAutoReloaded(currentNow, storage);
          reloadFn();
        }
      }
    } finally {
      checking = false;
    }
  };

  const onVisibilityChange = () => {
    if (doc.visibilityState === 'visible') {
      void checkOnResume();
    }
  };

  doc.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    alive = false;
    doc.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
