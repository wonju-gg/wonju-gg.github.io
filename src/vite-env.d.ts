/// <reference types="vite/client" />

/**
 * 빌드 시 vite.config.ts `define` 으로 주입되는 정적 데이터 캐시 태그.
 * (VITE_CACHE_TAG → git short SHA → 빌드 타임스탬프 순)
 */
declare const __BUILD_CACHE_TAG__: string;
