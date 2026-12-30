import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { dispatchOfficerChanged } from '../officerAuth';
import { dispatchTeamMemberChanged } from '../teamLineup';

// ============================================================================
// 포그라운드 카톡형 상단 알림 배너 (PushBannerToast)
//   · WONJU.GG 앱이 화면에 열려 있는 상태에서 Web Push가 도착하면
//     OS가 상단 배너를 숨기는 경우가 있어, Service Worker(public/sw.js)의
//     WGG_PUSH_RECEIVED postMessage 를 받아 화면 맨 위에서 슥 내려오는 배너를 띄운다.
//   · 이동 URL 은 반드시 same-origin(http/https)만 허용.
//   · 푸시 수신 시 운영진/팀원 상태도 자동 재동기화(승인 직후 화면 즉시 반영).
// ============================================================================

export type ForegroundPushNotice = {
  id: number;
  title: string;
  body: string;
  url: string;
};

const AUTO_DISMISS_MS = 6500;

export function parseSafeSameOriginUrl(rawUrl: unknown, origin: string): string {
  try {
    const target = typeof rawUrl === 'string' && rawUrl.trim() ? rawUrl.trim() : '/';
    const parsed = new URL(target, origin);
    if (parsed.origin === origin && /^https?:$/.test(parsed.protocol)) {
      return parsed.href;
    }
  } catch {
    // fallback below
  }
  try {
    return new URL('/', origin).href;
  } catch {
    return '/';
  }
}

export default function PushBannerToast() {
  const [notice, setNotice] = useState<ForegroundPushNotice | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker) return;

    const onMessage = (event: MessageEvent) => {
      const data = event?.data;
      if (!data || typeof data !== 'object' || data.type !== 'WGG_PUSH_RECEIVED') return;
      const title = String(data.title ?? '').trim() || 'WONJU.GG';
      const body = String(data.body ?? '').trim();
      const url = parseSafeSameOriginUrl(data.url, window.location.origin);
      setNotice({ id: Date.now(), title, body, url });
      // 승인·오더지 푸시가 포그라운드에서 도착하면 홈/권한 UI도 즉시 최신 상태로 동기화
      dispatchOfficerChanged();
      dispatchTeamMemberChanged();
    };

    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMessage);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => {
      setNotice((curr) => (curr?.id === notice.id ? null : curr));
    }, AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (!notice) return null;

  const handleOpen = () => {
    const target = notice.url;
    setNotice(null);
    if (typeof window === 'undefined') return;
    try {
      const safe = parseSafeSameOriginUrl(target, window.location.origin);
      if (safe !== window.location.href) {
        window.location.assign(safe);
      }
    } catch {
      // ignore
    }
  };

  return (
    <div
      data-testid="foreground-push-banner"
      role="status"
      aria-live="polite"
      className="fixed inset-x-3 top-[calc(0.625rem+env(safe-area-inset-top,0px))] z-[200] mx-auto max-w-[440px] wgg-pop-in"
    >
      <div className="flex items-start gap-2.5 rounded-2xl border-2 border-gold/75 bg-[#0F172A]/95 p-3 shadow-2xl backdrop-blur-md">
        <button
          type="button"
          onClick={handleOpen}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
        >
          <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-gold/40 bg-gold/15 text-gold">
            <Bell className="h-4.5 w-4.5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] leading-snug font-black text-white">
              {notice.title}
            </span>
            {notice.body && (
              <span className="mt-0.5 line-clamp-2 block text-[12.5px] leading-snug font-bold text-slate-200">
                {notice.body}
              </span>
            )}
          </span>
        </button>
        <button
          type="button"
          aria-label="알림 닫기"
          onClick={() => setNotice(null)}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ink-3 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
