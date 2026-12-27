import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * 정적 데이터 JSON 캐시 무효화용 빌드 태그(파일별 해시가 없는 파일의 폴백).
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

const ROOT_DIR = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DATA_DIR = join(ROOT_DIR, 'public', 'data');
/**
 * 샤드 JSON 디렉터리 — 파일 수가 1,600개가 넘어 엔트리 번들에 해시 맵을 넣지 않는다.
 * 이 디렉터리의 파일은 런타임에서 기존 빌드 태그(`__BUILD_CACHE_TAG__`)로 폴백한다.
 */
const SHARD_DIRS = new Set(['games/splits', 'games/spray']);

function sha256Prefix8(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex').slice(0, 8);
}

function collectJsonFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (SHARD_DIRS.has(rel)) continue;
      out.push(...collectJsonFiles(join(dir, entry.name), rel));
    } else if (entry.isFile() && entry.name.endsWith('.json') && rel !== 'manifest.json') {
      out.push(rel);
    }
  }
  return out;
}

/**
 * 정적 데이터 JSON 파일별 캐시 버전(sha256 앞 8자) 맵.
 * - public/data/manifest.json 에 sha256 이 있으면 그 값을 우선 사용한다.
 * - manifest 에 없는 비샤드 JSON(web/seasons/*.json 등)은 파일 내용에서 직접 sha256 앞 8자를 계산한다.
 * - 읽지 못한 파일은 맵에 넣지 않는다 → 런타임에서 빌드 태그로 폴백.
 * 파일 내용이 그대로면 배포(빌드 태그 변경)가 되어도 `?v=<hash8>` URL 이 같아 캐시가 유지된다.
 */
function resolveDataFileHashes(): Record<string, string> {
  const hashes: Record<string, string> = {};
  const manifestPath = join(PUBLIC_DATA_DIR, 'manifest.json');
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        files?: Record<string, { sha256?: string }>;
      };
      for (const [relPath, entry] of Object.entries(manifest.files || {})) {
        const sha = String(entry?.sha256 || '');
        if (/^[0-9a-f]{8,}$/i.test(sha)) {
          hashes[relPath.replace(/\\/g, '/')] = sha.slice(0, 8);
        }
      }
    } catch {
      // manifest 파싱 실패 → 아래에서 파일 내용으로 직접 계산
    }
  }
  for (const rel of collectJsonFiles(PUBLIC_DATA_DIR)) {
    if (hashes[rel]) continue;
    try {
      hashes[rel] = sha256Prefix8(join(PUBLIC_DATA_DIR, ...rel.split('/')));
    } catch {
      // 파일 읽기 실패 시 맵에 넣지 않는다 → 런타임 빌드 태그 폴백
    }
  }
  return Object.fromEntries(Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b)));
}

export default defineConfig({
  base: '/',
  define: {
    __BUILD_CACHE_TAG__: JSON.stringify(resolveBuildCacheTag()),
    __DATA_FILE_HASHES__: JSON.stringify(resolveDataFileHashes())
  },
  plugins: [react(), tailwindcss()],
  // localhost DNS 조회가 없는 환경(컨테이너 등)에서도 dev · Vitest 가 바로 뜨도록 IPv4 로 고정
  server: {
    host: '127.0.0.1'
  },
  // 보안 강화: 프로덕션 번들에 소스맵(.map)을 내보내지 않고 console.* / debugger 를 제거한다.
  build: {
    sourcemap: false
  },
  esbuild: {
    drop: ['console', 'debugger']
  }
});
