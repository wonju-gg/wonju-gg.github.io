/* ============================================================================
 * WONJU.GG — 초경량 Push 전용 Service Worker
 *   · `push` · `notificationclick` 이벤트만 처리한다.
 *   · fetch 가로채기 · 오프라인 캐싱은 절대 넣지 않는다(항상 최신 데이터 · 캐시 꼬임 0).
 *   · 알림 클릭 시 payload.url(없으면 '/')을 열고, 이미 열린 탭이 있으면 그 탭을 포커스한다.
 * ========================================================================== */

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
    icon: (payload && payload.icon) || '/icons/icon-192.png',
    // 안드로이드 상태바 배지 = 알파 마스크(단색 실루엣) — 투명 배경 + 흰 야구공 실루엣(96×96)
    // (불투명 icon-192.png 를 주면 상태바에 꽉 찬 흰 네모가 뜬다)
    badge: (payload && payload.badge) || '/icons/badge-96.png',
    tag: (payload && payload.tag) || 'wonju-gg-game',
    renotify: true,
    data: { url: url }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = data.url || '/';
  event.waitUntil(
    (async () => {
      const url = new URL(target, self.location.origin).href;
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (client.url === url && typeof client.focus === 'function') return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
      return undefined;
    })()
  );
});
