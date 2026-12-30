/* ============================================================================
 * WONJU.GG — 초경량 Push 전용 Service Worker
 *   · `push` · `notificationclick` 이벤트만 처리한다.
 *   · fetch 가로채기 · 오프라인 캐싱은 절대 넣지 않는다(항상 최신 데이터 · 캐시 꼬임 0).
 *   · 알림 클릭 시 payload.url(없으면 '/')을 열고, 이미 열린 탭이 있으면 그 탭을 포커스한다.
 *   · 앱이 열려 있을 때 푸시가 오면 열린 same-origin 창에 postMessage 로 알려
 *     상단에서 카톡처럼 내려오는 인앱 배너를 띄울 수 있게 한다.
 *   · 알림을 여는 URL · icon · badge 는 same-origin(http/https)만 허용하고,
 *     외부 절대 URL · javascript: · data: · 깨진 문자열은 안전한 기본값으로 폴백한다.
 * ========================================================================== */

// 알림 icon · badge — '/...' 상대경로 또는 same-origin(http/https) 절대 URL만 허용.
// 외부 절대 URL · javascript: · data: · 깨진 문자열 · 빈 값이면 각각의 기본값으로 폴백한다.
function safeSameOriginAsset(value, fallback) {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  const raw = value.trim();
  try {
    const u = new URL(raw, self.location.origin);
    if (u.origin === self.location.origin && /^https?:$/.test(u.protocol)) return raw;
  } catch (err) {
    // 깨진 URL 문자열 → 기본값으로 폴백
  }
  return fallback;
}

// 알림 클릭·인앱 배너 이동 URL — same-origin(http/https)만 허용, 그 외 '/'로 폴백.
function safeSameOriginUrl(rawTarget) {
  const fallback = new URL('/', self.location.origin).href;
  const target = typeof rawTarget === 'string' && rawTarget.trim() ? rawTarget.trim() : '/';
  try {
    const u = new URL(target, self.location.origin);
    if (u.origin === self.location.origin && /^https?:$/.test(u.protocol)) return u.href;
  } catch (err) {
    // 깨진 URL 문자열 → 기본 페이지로 폴백
  }
  return fallback;
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (err) {
    payload = { body: event.data ? event.data.text() : '' };
  }
  const title = (payload && payload.title) || 'WONJU.GG';
  const body = (payload && payload.body) || '';
  const url = (payload && payload.url) || '/';
  const options = {
    body: body,
    icon: safeSameOriginAsset(payload && payload.icon, '/icons/icon-192.png'),
    // 안드로이드 상태바 배지 = 알파 마스크(단색 실루엣) — 투명 배경 + 흰 치악산 W 실루엣(96×96)
    // (불투명 icon-192.png 를 주면 상태바에 꽉 찬 흰 네모가 뜬다)
    badge: safeSameOriginAsset(payload && payload.badge, '/icons/badge-96.png'),
    tag: (payload && payload.tag) || 'wonju-gg-game',
    renotify: true,
    silent: false,
    vibrate: [200, 100, 200],
    timestamp: Date.now(),
    data: { url: url }
  };
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      (async () => {
        try {
          if (!self.clients || typeof self.clients.matchAll !== 'function') return;
          const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
          const safeUrl = safeSameOriginUrl(url);
          for (const client of windows) {
            if (typeof client.postMessage === 'function') {
              client.postMessage({
                type: 'WGG_PUSH_RECEIVED',
                title: title,
                body: body,
                url: safeUrl
              });
            }
          }
        } catch (err) {
          // 인앱 배너 브로드캐스트 실패는 OS 알림 표시를 막지 않는다
        }
      })()
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawTarget = event.notification.data && event.notification.data.url;
  const url = safeSameOriginUrl(rawTarget);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // 1) 정확히 같은 URL 이 이미 열려 있으면 그대로 포커스
      for (const client of windows) {
        if (client.url === url && typeof client.focus === 'function') return client.focus();
      }
      // 2) 같은 앱(same-origin) 창이 열려 있으면 새 창을 중복으로 열지 않고 해당 URL 로 이동·포커스
      for (const client of windows) {
        try {
          if (new URL(client.url).origin === self.location.origin) {
            if (typeof client.navigate === 'function') {
              const navigated = await client.navigate(url);
              if (navigated && typeof navigated.focus === 'function') return navigated.focus();
            }
            if (typeof client.focus === 'function') return client.focus();
          }
        } catch (err) {
          // navigate 불가 창은 다음 창 또는 openWindow 폴백
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
      return undefined;
    })()
  );
});
