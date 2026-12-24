import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * 정적 데이터 JSON 캐시 무효화용 빌드 태그.
 * 우선순위: VITE_CACHE_TAG 환경변수 → git short SHA → 빌드 타임스탬프.
 * 빌드마다 값이 달라지므로 수동 날짜 태그를 관리할 필요가 없다.
 */
function resolveBuildCacheTag(): string {
  const fromEnv = process.env.VITE_CACHE_TAG;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  try {
    const sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    if (sha) return sha;
  } catch {
    // git 사용 불가 환경(예: 소스 아카이브)에서는 타임스탬프로 대체
  }
  return String(Date.now());
}

export default defineConfig({
  base: '/',
  define: {
    __BUILD_CACHE_TAG__: JSON.stringify(resolveBuildCacheTag())
  },
  plugins: [react(), tailwindcss()],
  // 보안 강화: 프로덕션 번들에 소스맵(.map)을 내보내지 않고 console.* / debugger 를 제거한다.
  build: {
    sourcemap: false
  },
  esbuild: {
    drop: ['console', 'debugger']
  }
});
