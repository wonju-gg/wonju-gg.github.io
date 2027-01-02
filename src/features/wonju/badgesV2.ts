/**
 * WONJU.GG 배지·칭호·시즌 업적 V2.1 — 타입 · 디코더 · 히어로 대표 Top 3 선정 · lazy 로더
 *
 * 원천: `public/data/games/player_badges_v2_1.json` (scripts/build_badges_v2_1.py · Phase 1 SSOT 산출물)
 *  · 경량 인코딩: 모든 맵 키 = `players_meta.json` 객체 키 순서의 0-based 인덱스(문자열).
 *    `meta.playerIndex.orderHash` = sha256(players_meta 키를 "|" 로 이은 문자열) — 로더가 검증하고,
 *    불일치 시 다른 선수의 배지를 보여 주지 않도록 표시를 보류한다(안전 폴백 fail-closed).
 *  · `players`  : { metaIdx: [[catalogIdx, value], ...] }  — 계열당 최고 등급 1개 · 등급 높은 순
 *  · `seasonal` : { metaIdx: [[year, leagueIdx, seasonalCatalogIdx, value], ...] } — 1,573건
 *  · `titles`   : { metaIdx: [[year, '북원'|'영서', category], ...] } — SSOT 15부문 542건
 *  · `authority`: { metaIdx: { hof: [{side:'bat'|'pit', rank}], gg, tripleCrown } } — hof 는 배열(투타 중복 헌액 보존)
 *
 * lazy 로드: 프로필(ProfileAchievements)이 마운트될 때만 fetch — 홈 첫 진입 요청 0회 · 모듈 캐시 1회.
 */
import { useEffect, useState } from 'react';
import { dataFileUrl } from './dataCache';
import { loadPlayersMeta } from './math/mathData';

export type TierV21 = '신화' | '전설' | '정예' | '도전';
export const TIER_ORDER_V21: TierV21[] = ['신화', '전설', '정예', '도전'];
export const TIER_RANK_V21: Record<TierV21, number> = { 신화: 0, 전설: 1, 정예: 2, 도전: 3 };
export const TIER_PREFIX_V21: Record<TierV21, string> = { 신화: '◆', 전설: '★', 정예: '▲', 도전: '●' };
export const TIER_CLASS_V21: Record<TierV21, string> = {
  신화: 'myth',
  전설: 'legend',
  정예: 'elite',
  도전: 'challenge'
};

/** 통산 탭 = 통산 타격 · 투수 · 이도류 · 가을야구 · 철인·로열티 (build_badges_v2_1.py SECTION_ORDER) */
export const CAREER_SECTIONS_V21 = ['bat', 'pit', 'two', 'post', 'iron'] as const;
export type CareerSectionV21 = (typeof CAREER_SECTIONS_V21)[number];
export const SECTION_LABEL_V21: Record<string, string> = {
  bat: '통산 타격',
  pit: '통산 투수',
  two: '이도류',
  post: '가을야구',
  iron: '철인·로열티',
  season: '시즌 업적',
  streak: '연속·타이틀',
  game: '한 경기'
};
/** 히어로 대표 Top 3 영구 제외 — 유쾌/자학 3토큰(§5.1) */
export const HERO_EXCLUDED_SERIES_V21 = ['o_k4', 'so_bat', 'hbp'] as const;

export interface BadgeTokenMeta {
  id: string;
  seriesId: string;
  series: string;
  section: string;
  step: string;
  label: string;
  tier: TierV21;
  cat: string;
  desc: string;
  vt: string;
  cumCount: number;
  cumPct: number;
  actualCount: number;
  frozen?: boolean;
}

export interface SeasonalTokenMeta {
  id: string;
  seriesId: string;
  series: string;
  step: string;
  tier: TierV21;
  threshold?: number;
}

export interface TitleCategoryMeta {
  id: string;
  label: string;
  side: string;
  rate?: boolean;
  direction?: string;
}

export interface BadgesV21Meta {
  version: string;
  generatedAt?: string;
  generatedBy?: string;
  titleRulesVersion?: number;
  badgeRulesVersion?: number;
  seasons: { current: number; completedMax: number; live: boolean };
  totalPlayers: number;
  tierBands?: Record<string, number>;
  tierPrefix?: Record<string, string>;
  hero?: {
    priority?: string[];
    excludedSeries?: string[];
    authority?: { hof?: string; ggMultiMin?: number; tripleCrown?: boolean };
  };
  oneGameNotice?: string;
  tierOrder?: string[];
  sections?: string[];
  counts?: Record<string, number>;
  catalog: BadgeTokenMeta[];
  seasonalCatalog: SeasonalTokenMeta[];
  gameCalibration?: {
    source?: string;
    frozenAt?: string;
    tokenCount?: number;
    tokens?: string[];
  };
  titleCatalog: TitleCategoryMeta[];
  leagueNames: string[];
  playerIndex?: { source?: string; count?: number; orderHash?: string };
  encoding?: Record<string, string>;
}

export interface BadgesV21Raw {
  meta: BadgesV21Meta;
  players: Record<string, [number, number][]>;
  seasonal: Record<string, [number, number, number, number][]>;
  titles: Record<string, [number, string, string][]>;
  authority: Record<string, { hof?: { side: string; rank: number }[]; gg?: number; tripleCrown?: boolean }>;
}

export interface DecodedToken {
  token: BadgeTokenMeta;
  value: number;
  /** 표시용 정리 라벨(예: '한 경기 4삼진' — series·step 중복 제거) */
  label: string;
  tier: TierV21;
  section: string;
}

export interface DecodedSeasonalRecord {
  year: number;
  league: string;
  token: SeasonalTokenMeta;
  value: number;
  label: string;
  tier: TierV21;
}

export interface DecodedTitleRecord {
  year: number;
  league: string;
  category: string;
  label: string;
  side: string;
}

export interface PlayerAuthorityV21 {
  hof: { side: 'bat' | 'pit'; rank: number }[];
  gg: number;
  tripleCrown: boolean;
}

export type HeroBadgeChip =
  | { kind: 'authority'; id: 'hof' | 'tc' | 'gg'; label: string; detail: string }
  | { kind: 'token'; id: string; tokenId: string; label: string; tier: TierV21; section: string };

export interface PlayerBadgesV21 {
  playerId: string;
  metaIndex: number;
  tokens: DecodedToken[];
  tierCounts: Record<TierV21, number>;
  total: number;
  seasonal: DecodedSeasonalRecord[];
  titles: DecodedTitleRecord[];
  authority: PlayerAuthorityV21;
  heroTop3: HeroBadgeChip[];
  hasAny: boolean;
}

const EMPTY_AUTHORITY = (): PlayerAuthorityV21 => ({ hof: [], gg: 0, tripleCrown: false });

/** 시리즈·단계 문구 중복 정리 — '트리플크라운 트리플크라운' → '트리플크라운' 등 */
export function cleanSeriesStep(series: string, step: string, label = ''): string {
  const s = String(series || '').trim();
  const st = String(step || '').trim();
  const lb = String(label || '').trim();
  if (s && st) {
    const sw = s.split(/\s+/);
    const stw = st.split(/\s+/);
    if (stw.every((w) => sw.includes(w))) return s;
    if (sw.every((w) => stw.includes(w))) return st;
    if (s === '한 경기 무실점') return `한 경기 ${st}`;
  }
  return lb || [s, st].filter(Boolean).join(' ');
}

/** 배지 토큰 표시 라벨 정리(카탈로그 원문은 보존) */
export function cleanTokenLabel(t: Pick<BadgeTokenMeta, 'seriesId' | 'series' | 'step' | 'label'>): string {
  if (t.seriesId === 'club_20_200') return String(t.series || '20-200 클럽').trim() || '20-200 클럽';
  if (t.seriesId === 'two_way') return String(t.series || '투타 겸업').trim() || '투타 겸업';
  if (t.seriesId === 'hr0' && !String(t.label || '').includes('(')) return '무피홈런 (피홈런 0)';
  return cleanSeriesStep(t.series, t.step, t.label);
}

export function formatSeasonalLabel(token: Pick<SeasonalTokenMeta, 'series' | 'step'>): string {
  return cleanSeriesStep(token.series, token.step);
}

function normalizeTier(tier: unknown): TierV21 {
  return tier === '신화' || tier === '전설' || tier === '정예' || tier === '도전' ? tier : '도전';
}

function normalizeAuthority(raw: BadgesV21Raw['authority'][string] | undefined): PlayerAuthorityV21 {
  if (!raw) return EMPTY_AUTHORITY();
  const hof = (Array.isArray(raw.hof) ? raw.hof : [])
    .filter((h): h is { side: string; rank: number } => Boolean(h) && (h.side === 'bat' || h.side === 'pit'))
    .map((h) => ({ side: h.side as 'bat' | 'pit', rank: Number(h.rank) || 0 }))
    .sort((a, b) => (a.side === b.side ? a.rank - b.rank : a.side === 'bat' ? -1 : 1));
  return {
    hof,
    gg: Number(raw.gg) || 0,
    tripleCrown: Boolean(raw.tripleCrown)
  };
}

/**
 * 히어로 대표 Top 3 선정 (§5.1 — meta.hero 권위 우선 규칙)
 *  ① 권위: 명예의 전당 > 트리플크라운 > 골든글러브 다관왕(meta.hero.authority.ggMultiMin = 3회+)
 *  ② 통산 신화/전설: section ∈ {bat,pit,two,post,iron} · tier ∈ {신화,전설}
 *  ③ 시즌/한경기: section ∈ {season,streak,game} (등급 무관)
 *  ④ 통산 정예/도전: section ∈ {bat,pit,two,post,iron} · tier ∈ {정예,도전}
 *  동순위: ⑤ 등급 높은 순 → 상위%(cumPct) 낮은 순 → 카탈로그 순서
 *  유쾌 3토큰(meta.hero.excludedSeries — o_k4 · so_bat · hbp)은 영구 제외(시트 내부에서만 노출).
 */
export function selectHeroTop3(
  tokens: DecodedToken[],
  authority: PlayerAuthorityV21,
  meta: Pick<BadgesV21Meta, 'hero'>
): HeroBadgeChip[] {
  const out: HeroBadgeChip[] = [];
  const heroCfg = meta.hero || {};
  const authorityCfg = heroCfg.authority || {};
  const ggMultiMin = Number.isFinite(Number(authorityCfg.ggMultiMin)) ? Number(authorityCfg.ggMultiMin) : 3;

  if (authority.hof.length > 0) {
    const detail = authority.hof
      .map((h) => `${h.side === 'pit' ? '투수' : '타자'} ${h.rank}위`)
      .join(' · ');
    out.push({ kind: 'authority', id: 'hof', label: '명예의 전당', detail: `명예의 전당 헌액 · ${detail}` });
  }
  if (authorityCfg.tripleCrown !== false && authority.tripleCrown) {
    out.push({ kind: 'authority', id: 'tc', label: '트리플크라운', detail: '트리플크라운 달성' });
  }
  if (authority.gg >= ggMultiMin) {
    out.push({
      kind: 'authority',
      id: 'gg',
      label: `골든글러브 ${authority.gg}회`,
      detail: `골든글러브 통산 ${authority.gg}회 수상(GG 다관왕)`
    });
  }
  if (out.length >= 3) return out.slice(0, 3);

  const excluded = new Set<string>([
    ...HERO_EXCLUDED_SERIES_V21,
    ...(Array.isArray(heroCfg.excludedSeries) ? heroCfg.excludedSeries : [])
  ]);
  const career = new Set<string>(CAREER_SECTIONS_V21);
  type Candidate = { t: DecodedToken; group: number; tierRank: number; pct: number; order: number };
  const candidates: Candidate[] = [];
  tokens.forEach((t, order) => {
    const section = String(t.section || t.token.section || '');
    const seriesId = String(t.token.seriesId || '');
    if (excluded.has(seriesId)) return;
    const isCareer = career.has(section);
    let group: number;
    if (isCareer) group = t.tier === '신화' || t.tier === '전설' ? 1 : 3;
    else group = 2;
    const pct = Number.isFinite(Number(t.token.cumPct)) ? Number(t.token.cumPct) : Number.POSITIVE_INFINITY;
    candidates.push({ t, group, tierRank: TIER_RANK_V21[t.tier] ?? 9, pct, order });
  });
  candidates.sort(
    (a, b) => a.group - b.group || a.tierRank - b.tierRank || a.pct - b.pct || a.order - b.order
  );
  for (const c of candidates) {
    if (out.length >= 3) break;
    out.push({
      kind: 'token',
      id: c.t.token.id,
      tokenId: c.t.token.id,
      label: c.t.label,
      tier: c.t.tier,
      section: c.t.section
    });
  }
  return out.slice(0, 3);
}

/** metaPlayerIds(players_meta 객체 키 순서) 기준으로 선수 1명의 V2.1 배지를 디코딩한다. */
export function decodeBadgesV21(
  raw: BadgesV21Raw | null | undefined,
  metaPlayerIds: string[] | null | undefined,
  playerId: string | undefined | null
): PlayerBadgesV21 | null {
  if (!raw || !raw.meta || !metaPlayerIds || !playerId) return null;
  const metaIndex = metaPlayerIds.indexOf(String(playerId));
  if (metaIndex < 0) return null;
  const key = String(metaIndex);
  const meta = raw.meta;
  const catalog = Array.isArray(meta.catalog) ? meta.catalog : [];
  const seasonalCatalog = Array.isArray(meta.seasonalCatalog) ? meta.seasonalCatalog : [];
  const titleCatalog = Array.isArray(meta.titleCatalog) ? meta.titleCatalog : [];
  const leagueNames = Array.isArray(meta.leagueNames) ? meta.leagueNames : [];

  const tokens: DecodedToken[] = [];
  for (const row of raw.players?.[key] || []) {
    if (!Array.isArray(row)) continue;
    const token = catalog[Number(row[0])];
    if (!token) continue;
    const tier = normalizeTier(token.tier);
    tokens.push({
      token,
      value: Number(row[1]),
      label: cleanTokenLabel(token),
      tier,
      section: String(token.section || token.cat || '')
    });
  }
  const tierCounts: Record<TierV21, number> = { 신화: 0, 전설: 0, 정예: 0, 도전: 0 };
  for (const t of tokens) tierCounts[t.tier] += 1;

  const seasonal: DecodedSeasonalRecord[] = [];
  for (const row of raw.seasonal?.[key] || []) {
    if (!Array.isArray(row)) continue;
    const token = seasonalCatalog[Number(row[2])];
    if (!token) continue;
    seasonal.push({
      year: Number(row[0]),
      league: leagueNames[Number(row[1])] ?? String(row[1]),
      token,
      value: Number(row[3]),
      label: formatSeasonalLabel(token),
      tier: normalizeTier(token.tier)
    });
  }
  seasonal.sort((a, b) => b.year - a.year || a.label.localeCompare(b.label, 'ko'));

  const titleByCat = new Map(titleCatalog.map((c) => [c.id, c]));
  const titles: DecodedTitleRecord[] = [];
  for (const row of raw.titles?.[key] || []) {
    if (!Array.isArray(row)) continue;
    const category = String(row[2]);
    const cat = titleByCat.get(category);
    titles.push({
      year: Number(row[0]),
      league: String(row[1]),
      category,
      label: cat?.label || category,
      side: cat?.side || ''
    });
  }
  titles.sort(
    (a, b) => b.year - a.year || a.league.localeCompare(b.league, 'ko') || a.label.localeCompare(b.label, 'ko')
  );

  const authority = normalizeAuthority(raw.authority?.[key]);
  const heroTop3 = selectHeroTop3(tokens, authority, meta);
  const hasAny =
    tokens.length > 0 ||
    seasonal.length > 0 ||
    titles.length > 0 ||
    authority.hof.length > 0 ||
    authority.gg > 0 ||
    authority.tripleCrown;

  return {
    playerId: String(playerId),
    metaIndex,
    tokens,
    tierCounts,
    total: tokens.length,
    seasonal,
    titles,
    authority,
    heroTop3,
    hasAny
  };
}

// ── lazy 로더 (모듈 캐시) ────────────────────────────────────────────────────

const BADGES_V21_PATH = 'games/player_badges_v2_1.json';

let rawPromise: Promise<BadgesV21Raw | null> | null = null;
let idsPromise: Promise<string[] | null> | null = null;
const decodedCache = new Map<string, PlayerBadgesV21 | null>();
let orderMismatchWarned = false;

async function fetchBadgesV21Json(): Promise<BadgesV21Raw | null> {
  const url = dataFileUrl(BADGES_V21_PATH);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return (await res.json()) as BadgesV21Raw;
    } catch {
      // retry once
    }
  }
  return null;
}

/** player_badges_v2_1.json 1회 lazy 로드(실패 시 캐시 비워 다음 진입에 재시도) */
export function loadBadgesV21Raw(): Promise<BadgesV21Raw | null> {
  if (!rawPromise) {
    rawPromise = fetchBadgesV21Json().then((data) => {
      if (data == null) rawPromise = null;
      return data;
    });
  }
  return rawPromise;
}

/** players_meta.json 객체 키 순서(0-based 인덱스의 원천) — loadPlayersMeta 캐시 공유 */
export function loadMetaPlayerIds(): Promise<string[] | null> {
  if (!idsPromise) {
    idsPromise = loadPlayersMeta()
      .then((meta) => (meta ? Object.keys(meta) : null))
      .then((ids) => {
        if (!ids) idsPromise = null;
        return ids;
      })
      .catch(() => {
        idsPromise = null;
        return null;
      });
  }
  return idsPromise;
}

/** SHA-256 hex — Web Crypto 없으면 null(검증 불가 환경 → 순서 신뢰 폴백) */
export async function sha256Hex(text: string): Promise<string | null> {
  try {
    const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
    if (!subtle) return null;
    const buf = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

/**
 * meta.playerIndex.orderHash 검증.
 *  · 해시 불일치 = players_meta 순서가 빌드 시점과 다른 상태 → false(표시 보류 · fail-closed)
 *  · 해시가 없는 구버전 · crypto.subtle 없는 환경 → true(players_meta 순서를 그대로 신뢰하는 안전 폴백)
 */
export async function verifyPlayerIndexOrder(raw: BadgesV21Raw, ids: string[]): Promise<boolean> {
  const expected = raw?.meta?.playerIndex?.orderHash;
  if (!expected) return true;
  const actual = await sha256Hex(ids.join('|'));
  if (actual == null) return true;
  return actual === expected;
}

/** 선수 1명 V2.1 배지 lazy 로드 + 디코딩 (프로필 진입 시 1회 · 선수별 캐시) */
export async function loadPlayerBadgesV21(playerId: string | undefined | null): Promise<PlayerBadgesV21 | null> {
  if (!playerId) return null;
  const pid = String(playerId);
  if (decodedCache.has(pid)) return decodedCache.get(pid) ?? null;
  const [raw, ids] = await Promise.all([loadBadgesV21Raw(), loadMetaPlayerIds()]);
  if (!raw || !ids) return null;
  const verified = await verifyPlayerIndexOrder(raw, ids);
  if (!verified) {
    if (!orderMismatchWarned) {
      orderMismatchWarned = true;
      console.warn('[badgesV2] players_meta 순서 해시 불일치 — 잘못된 배지 노출을 막기 위해 표시를 보류합니다.');
    }
    return null;
  }
  const decoded = decodeBadgesV21(raw, ids, pid);
  if (decoded) decodedCache.set(pid, decoded);
  return decoded;
}

function resetBadgesV21Cache(): void {
  rawPromise = null;
  idsPromise = null;
  decodedCache.clear();
  orderMismatchWarned = false;
}
/** 테스트 전용 — 모듈 캐시 초기화 */
export const __resetBadgesV21CacheForTest = resetBadgesV21Cache;

export interface PlayerBadgesV21State {
  data: PlayerBadgesV21 | null;
  meta: BadgesV21Meta | null;
  loading: boolean;
}

/** 프로필 히어로용 훅 — 선수 진입 시 lazy 로드(홈 첫 진입 요청 0) */
export function usePlayerBadgesV21(playerId: string | undefined): PlayerBadgesV21State {
  const [state, setState] = useState<PlayerBadgesV21State>({
    data: null,
    meta: null,
    loading: Boolean(playerId)
  });

  useEffect(() => {
    let alive = true;
    if (!playerId) {
      setState({ data: null, meta: null, loading: false });
      return () => {
        alive = false;
      };
    }
    setState((prev) =>
      prev.data && prev.data.playerId === playerId ? prev : { data: null, meta: null, loading: true }
    );
    loadPlayerBadgesV21(playerId)
      .then(async (data) => {
        const raw = data ? await loadBadgesV21Raw() : null;
        if (!alive) return;
        setState({ data, meta: raw?.meta ?? null, loading: false });
      })
      .catch(() => {
        if (alive) setState({ data: null, meta: null, loading: false });
      });
    return () => {
      alive = false;
    };
  }, [playerId]);

  return state;
}

/** 개별 기록 값 표기 — 비율 지표는 소수 자릿수 유지, 카운트는 정수 표기 */
export function formatBadgeValue(seriesId: string, value: number): string {
  const v = Number(value);
  if (!Number.isFinite(v)) return '—';
  if (seriesId === 'avg' || seriesId.startsWith('s_avg')) {
    return v.toFixed(3).replace(/^0\./, '.');
  }
  if (seriesId === 'ops' || seriesId === 's_ops') return v.toFixed(3);
  if (seriesId === 'era_c' || seriesId === 's_era') return v.toFixed(2);
  if (seriesId === 'k9' || seriesId === 's_k9') return v.toFixed(1);
  if (Number.isInteger(v)) return String(v);
  return String(Math.round(v * 100) / 100);
}
