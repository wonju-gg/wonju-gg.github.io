import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './wonju';
import ErrorBoundary from './features/wonju/components/ErrorBoundary';
import { installClientErrorTracking } from './features/wonju/analytics';
import { installResumeFreshCheck, registerAppServiceWorker } from './features/wonju/pwaLifecycle';
import './style.css';

// 조용한 클라이언트 에러 수집(최소 수집 · 세션당 3건 · Supabase 미설정/로컬 개발은 무시)
installClientErrorTracking();
// PWA 초경량 SW 자동 등록(삼성 인터넷·안드로이드 WebAPK 설치 호환) + 15분+ 복귀 시 최신 데이터·배포 감지
registerAppServiceWorker();
installResumeFreshCheck();

/**
 * 청크(preload) 로드 실패 자동 복구.
 * 배포 직후 해시가 바뀐 구 청크를 요청해 404가 발생하면 Vite 가 `vite:preloadError` 를 던진다.
 * 이때 세션당 1회만 자동 새로고침해 새 배포본을 받도록 하고, 같은 세션에서 반복 실패하면
 * 무한 새로고침 루프를 막기 위해 자동 새로고침을 멈추고 ErrorBoundary(사용자 문구 + 다시 시도/홈으로 새로고침)에 맡긴다.
 */
const PRELOAD_RELOAD_FLAG = 'wonju:preload-error-reloaded';

window.addEventListener('vite:preloadError', (event) => {
  let alreadyReloaded = true;
  try {
    alreadyReloaded = sessionStorage.getItem(PRELOAD_RELOAD_FLAG) === '1';
  } catch {
    // sessionStorage 접근 불가 시에는 무한 루프 방지를 위해 자동 새로고침하지 않는다
    alreadyReloaded = true;
  }
  if (alreadyReloaded) return;

  try {
    sessionStorage.setItem(PRELOAD_RELOAD_FLAG, '1');
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
