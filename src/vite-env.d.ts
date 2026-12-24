/// <reference types="vite/client" />

/**
 * 빌드 시 vite.config.ts `define` 으로 주입되는 정적 데이터 캐시 태그.
 * (VITE_CACHE_TAG → git short SHA → 빌드 타임스탬프 순)
 */
declare const __BUILD_CACHE_TAG__: string;

interface ImportMetaEnv {
  /** (선택) 익명 비공개 제보함 Supabase 프로젝트 URL — 예: https://xxxx.supabase.co */
  readonly VITE_SUPABASE_URL?: string;
  /** (선택) Supabase anon(public) 키. service_role 키는 절대 넣지 않는다. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
