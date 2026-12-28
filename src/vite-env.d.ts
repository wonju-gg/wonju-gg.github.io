/// <reference types="vite/client" />

/**
 * 빌드 시 vite.config.ts `define` 으로 주입되는 정적 데이터 캐시 태그.
 * (VITE_CACHE_TAG → git short SHA → 빌드 타임스탬프 순)
 */
declare const __BUILD_CACHE_TAG__: string;

/**
 * 빌드 시 vite.config.ts `define` 으로 주입되는 데이터 파일별 캐시 버전 맵.
 * 키: public/data 기준 상대 경로(예: 'web/seasons/2025.json'), 값: sha256 앞 8자.
 * 맵에 없는 파일(샤드 JSON 등)은 __BUILD_CACHE_TAG__ 로 폴백한다.
 */
declare const __DATA_FILE_HASHES__: Record<string, string>;

interface ImportMetaEnv {
  /** (선택) 익명 비공개 제보함 Supabase 프로젝트 URL — 예: https://xxxx.supabase.co */
  readonly VITE_SUPABASE_URL?: string;
  /** (선택) Supabase anon(public) 키. service_role 키는 절대 넣지 않는다. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** (선택) Web Push VAPID 공개키(비밀키 아님). 미설정이면 UI 에 '알림 서버 연결 준비 중 · 곧 오픈' 안내만 표시한다. */
  readonly VITE_VAPID_PUBLIC_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
