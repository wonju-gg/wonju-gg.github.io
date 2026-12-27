/**
 * 정적 데이터 JSON 의 파일별 캐시 버전(해시) 헬퍼.
 *
 * 기존에는 모든 데이터 URL 이 빌드 태그(`?v=<git short SHA>`)를 써서, 코드만 바뀐 배포에서도
 * 바뀌지 않은 시즌 JSON·대용량 JSON 이 매번 브라우저 캐시를 벗어났다.
 *
 * - vite.config.ts 가 빌드 시 `__DATA_FILE_HASHES__` 로 파일별 버전 맵을 주입한다.
 *   · public/data/manifest.json 에 sha256 이 있으면 그 앞 8자
 *   · manifest 에 없는 비샤드 JSON(web/seasons/*.json 등)은 파일 내용의 sha256 앞 8자
 * - 맵에 없는 파일(샤드 JSON 등)은 기존 빌드 태그(`__BUILD_CACHE_TAG__`)로 폴백한다.
 * - 파일 내용이 그대로면 배포가 되어도 `?v=<hash8>` URL 이 같아 브라우저 캐시가 유지된다.
 */

const BUILD_CACHE_TAG = (() => {
  try {
    return typeof __BUILD_CACHE_TAG__ !== 'undefined' ? String(__BUILD_CACHE_TAG__) : '1';
  } catch {
    return '1';
  }
})();

const DATA_FILE_HASHES: Readonly<Record<string, string>> = (() => {
  try {
    return typeof __DATA_FILE_HASHES__ !== 'undefined' && __DATA_FILE_HASHES__ ? __DATA_FILE_HASHES__ : {};
  } catch {
    return {};
  }
})();

const HASH_RE = /^[0-9a-f]{8,}$/i;

/** 파일별 캐시 버전 계산(순수 함수) — 해시가 있으면 앞 8자, 없으면 빌드 태그 폴백 */
export function resolveDataFileVersion(
  relPath: string,
  hashes: Readonly<Record<string, string>>,
  fallbackTag: string
): string {
  const key = String(relPath || '')
    .trim()
    .split('?')[0]
    .replace(/^\/+/, '');
  const hash = hashes[key];
  return hash && HASH_RE.test(hash) ? hash.slice(0, 8) : fallbackTag;
}

/** 데이터 파일 상대 경로(예: 'web/seasons/2025.json')의 ?v= 캐시 버전 */
export function dataFileCacheVersion(relPath: string): string {
  return resolveDataFileVersion(relPath, DATA_FILE_HASHES, BUILD_CACHE_TAG);
}

/** 정적 데이터 JSON URL — `?v=<파일별 hash8 | 빌드 태그>` */
export function dataFileUrl(relPath: string, baseUrl: string = import.meta.env.BASE_URL): string {
  const raw = String(relPath || '').replace(/^\/+/, '');
  const sep = raw.includes('?') ? '&' : '?';
  return `${baseUrl}data/${raw}${sep}v=${dataFileCacheVersion(raw)}`;
}
