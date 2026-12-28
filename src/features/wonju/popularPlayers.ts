// ============================================================================
// WONJU.GG 「🔥 인기」 실시간 인기 선수 — Supabase 공개 집계 RPC(get_popular_players)
//   · POST {SUPABASE_URL}/rest/v1/rpc/get_popular_players
//       body { p_days: 14, p_limit: 6 } · anon 키 헤더만 사용
//   · 응답 형식: Array<{ player_id: string; hits: number }>
//       (원본 로그·검색어·시간·개인정보 없음 — 선수 ID 와 최근 14일 클릭 수만)
//   · sessionStorage 10분 캐시(wgg:popular-players:v1) → 새로고침·탭 이동 시 중복 호출 0회
//   · 로컬 개발(import.meta.env.DEV) · Supabase 미설정 → 즉시 []
//   · 404(RPC 미생성) · 401/403 · 네트워크 실패 · 타임아웃 · 비정상 응답(dict 등) →
//     모두 조용히 [] (콘솔 에러 0 · UI 블로킹 0ms). 실패는 캐시하지 않는다.
//   · 성공 응답(빈 배열 포함)만 10분 캐시한다.
//   · SQL(보안 하드닝 포함)은 docs/feedback-supabase-setup.md
//     「선택: 공개 인기 검색어 RPC(get_popular_players)」 절 참고.
// ============================================================================
import type { SearchChipItem } from './searchSuggestions';

export interface PopularPlayer {
  player_id: string;
  hits: number;
}

export const POPULAR_PLAYERS_CACHE_KEY = 'wgg:popular-players:v1';
export const POPULAR_PLAYERS_TTL_MS = 10 * 60 * 1000;
export const POPULAR_PLAYERS_TIMEOUT_MS = 2500;
export const POPULAR_PLAYERS_DAYS = 14;
export const POPULAR_PLAYERS_LIMIT = 6;
/** 「🔥 인기」 검색어 칩 최대 개수 (기존 featuredSearchChips 와 동일) */
export const FEATURED_CHIP_LIMIT = 6;

const MAX_PLAYER_ID_LEN = 120;
const MAX_TAG_LEN = 24;

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '')
  .trim()
  .replace(/\/+$/, '');
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

export const POPULAR_PLAYERS_CONFIGURED = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
/** 실서비스 빌드 + Supabase 설정 완료일 때만 RPC 를 호출한다. */
export const POPULAR_PLAYERS_ENABLED = POPULAR_PLAYERS_CONFIGURED && !import.meta.env.DEV;

export interface PopularPlayersStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type PopularPlayersCache = {
  fetchedAt: number;
  items: PopularPlayer[];
};

/**
 * RPC 응답(unknown)을 PopularPlayer[] 로 정규화한다.
 *  · 배열이 아니면(null·dict·문자열 등) → null (비정상 응답)
 *  · 배열이지만 유효 항목이 하나도 없고 원본이 비어 있지 않으면 → null (비정상 응답)
 *  · player_id 가 비었거나 120자를 넘거나 hits 가 양의 유한수가 아니면 해당 항목만 버린다.
 *  · 같은 player_id 는 첫 항목만 남기고, limit 개로 자른다.
 */
export function normalizePopularPlayers(
  raw: unknown,
  limit: number = POPULAR_PLAYERS_LIMIT
): PopularPlayer[] | null {
  if (!Array.isArray(raw)) return null;
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : POPULAR_PLAYERS_LIMIT;
  const out: PopularPlayer[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= max) break;
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = typeof r.player_id === 'string' ? r.player_id.trim() : '';
    if (!id || id.length > MAX_PLAYER_ID_LEN) continue;
    if (seen.has(id)) continue;
    const hitsNum = typeof r.hits === 'number' ? r.hits : Number(r.hits);
    if (!Number.isFinite(hitsNum) || hitsNum <= 0) continue;
    seen.add(id);
    out.push({ player_id: id, hits: Math.round(hitsNum) });
  }
  if (raw.length > 0 && out.length === 0) return null;
  return out;
}

/** sessionStorage 캐시 읽기 — 10분 TTL 안의 유효한 값만 반환한다. */
export function readPopularPlayersCache(
  storage: PopularPlayersStorage | null | undefined,
  now: number = Date.now()
): PopularPlayer[] | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(POPULAR_PLAYERS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { fetchedAt?: unknown; items?: unknown } | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const fetchedAt = parsed.fetchedAt;
    if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt)) return null;
    // 미래 시각(시계 오차 60초 허용) 또는 TTL 초과는 만료로 본다.
    if (fetchedAt > now + 60_000 || now - fetchedAt > POPULAR_PLAYERS_TTL_MS) return null;
    return normalizePopularPlayers(parsed.items);
  } catch {
    return null;
  }
}

function writePopularPlayersCache(
  storage: PopularPlayersStorage | null | undefined,
  items: PopularPlayer[],
  now: number
): void {
  if (!storage) return;
  try {
    const payload: PopularPlayersCache = { fetchedAt: now, items };
    storage.setItem(POPULAR_PLAYERS_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // 시크릿 모드 등 저장이 막힌 환경에서는 조용히 무시
  }
}

export interface PopularPlayersDeps {
  baseUrl: string;
  anonKey: string;
  fetchImpl?: typeof fetch;
  storage?: PopularPlayersStorage | null;
  now?: number;
  timeoutMs?: number;
}

/**
 * 캐시 확인 → 없으면 RPC 호출 → 성공 시 캐시 저장.
 * 어떤 실패에서도 예외를 던지지 않고 빈 배열을 돌려준다.
 */
export async function loadPopularPlayersWithDeps(
  deps: PopularPlayersDeps
): Promise<PopularPlayer[]> {
  const now = deps.now ?? Date.now();
  const cached = readPopularPlayersCache(deps.storage, now);
  if (cached !== null) return cached;

  if (!deps.baseUrl || !deps.anonKey) return [];
  const fetchImpl = deps.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) return [];

  const timeoutMs =
    typeof deps.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0
      ? deps.timeoutMs
      : POPULAR_PLAYERS_TIMEOUT_MS;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    let signal: AbortSignal | undefined;
    if (typeof AbortController === 'function') {
      const controller = new AbortController();
      signal = controller.signal;
      timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // ignore
        }
      }, timeoutMs);
    }
    const res = await fetchImpl(`${deps.baseUrl.replace(/\/+$/, '')}/rest/v1/rpc/get_popular_players`, {
      method: 'POST',
      headers: {
        apikey: deps.anonKey,
        Authorization: `Bearer ${deps.anonKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ p_days: POPULAR_PLAYERS_DAYS, p_limit: POPULAR_PLAYERS_LIMIT }),
      signal,
      cache: 'no-store'
    });
    // 404(RPC 미생성) · 401/403 · 5xx 모두 조용히 [] (캐시하지 않음)
    if (!res || !res.ok) return [];
    const json: unknown = await res.json().catch(() => null);
    const items = normalizePopularPlayers(json);
    if (items === null) return [];
    writePopularPlayersCache(deps.storage, items, now);
    return items;
  } catch {
    return [];
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function getSessionStorageSafe(): PopularPlayersStorage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * 실서비스용 진입점 — DEV 이거나 Supabase 미설정 시 즉시 [] 를 반환한다(네트워크 호출 0).
 */
export async function loadPopularPlayers(now: number = Date.now()): Promise<PopularPlayer[]> {
  if (!POPULAR_PLAYERS_ENABLED) return [];
  return loadPopularPlayersWithDeps({
    baseUrl: SUPABASE_URL,
    anonKey: SUPABASE_ANON_KEY,
    storage: getSessionStorageSafe(),
    now
  });
}

function toChipTag(team: string, type: 'BATTER' | 'PITCHER'): string {
  const clean = team.replace(/\s+/g, ' ').trim();
  if (clean) return clean.length > MAX_TAG_LEN ? `${clean.slice(0, MAX_TAG_LEN - 1)}…` : clean;
  return type === 'PITCHER' ? '인기 투수' : '인기 타자';
}

/** 실시간 인기 선수(player_id)를 allPlayers 에서 찾아 기존 칩 포맷(SearchChipItem)으로 변환한다. */
function toPopularChip(player: any): SearchChipItem {
  const type: 'BATTER' | 'PITCHER' = player?.type === 'PITCHER' ? 'PITCHER' : 'BATTER';
  const team = typeof player?.seasons?.[0]?.team === 'string' ? player.seasons[0].team : '';
  return {
    id: String(player.id),
    name: typeof player.name === 'string' && player.name ? player.name : '이름 미상',
    type,
    team,
    tag: toChipTag(team, type)
  };
}

/**
 * 「🔥 인기」 검색어 칩 실시간 병합.
 *  · popularPlayers 가 비어 있으면 기존 성적 추천 칩(fallbackChips)을 그대로(최대 6개) 돌려준다.
 *  · 실제 클릭 인기 선수를 앞에 두고(allPlayers 에 존재하는 선수만 · 같은 선수는 1번만),
 *    모자란 칸은 fallbackChips 에서 같은 선수(id)를 빼고 채운다.
 *  · 최대 limit(기본 6)개.
 */
export function mergeFeaturedSearchChips(
  fallbackChips: SearchChipItem[],
  popularPlayers: PopularPlayer[],
  allPlayers: any[],
  limit: number = FEATURED_CHIP_LIMIT
): SearchChipItem[] {
  const safeFallback = Array.isArray(fallbackChips) ? fallbackChips.filter(Boolean) : [];
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : FEATURED_CHIP_LIMIT;

  if (!Array.isArray(popularPlayers) || popularPlayers.length === 0) {
    return safeFallback.slice(0, max);
  }

  const byId = new Map<string, any>();
  for (const p of Array.isArray(allPlayers) ? allPlayers : []) {
    const id = p && typeof p.id === 'string' ? p.id : '';
    if (!id) continue;
    // 같은 ID 가 타자·투수 양쪽에 있으면 먼저 나온 쪽(타자 우선)을 쓴다.
    if (!byId.has(id)) byId.set(id, p);
  }

  const seen = new Set<string>();
  const out: SearchChipItem[] = [];

  for (const pop of popularPlayers) {
    if (out.length >= max) break;
    const id = pop && typeof pop.player_id === 'string' ? pop.player_id.trim() : '';
    if (!id || seen.has(id)) continue; // 중복 ID 제거
    const player = byId.get(id);
    if (!player) continue; // 데이터에 없는 ID(삭제·익명 키 등) 스킵
    seen.add(id);
    out.push(toPopularChip(player));
  }

  for (const chip of safeFallback) {
    if (out.length >= max) break;
    if (typeof chip.id !== 'string' || seen.has(chip.id)) continue;
    seen.add(chip.id);
    out.push(chip);
  }

  return out;
}
