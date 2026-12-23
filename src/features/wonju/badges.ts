/**
 * 칭호·업적 배지 (player_badges.json) 타입·로더·희귀도 정렬 유틸.
 *
 * `public/data/games/player_badges.json` 은 홈 초기 로드에 포함하지 않고
 * 프로필 화면(PlayerBadgesBar)이 마운트될 때 lazy 로 1회만 불러온다.
 * 파일 구조는 `scripts/build_badges.py` 의 docstring 참고.
 */

export type BadgeTier = 'legend' | 'rare' | 'common';

export type BadgeCategory =
  | 'power'
  | 'eye'
  | 'contact'
  | 'speed'
  | 'vibe'
  | 'humor'
  | 'defense'
  | 'pitching';

export type BadgeCatalogEntry = {
  id: string;
  label: string;
  emoji: string;
  tier: BadgeTier;
  cat: BadgeCategory;
  /** 획득 조건 설명 */
  desc: string;
  /** 실측 수치 표시 템플릿 (`{v}` 에 players 의 value 를 치환) */
  vt: string;
  /** 리그 전체 획득 인원 */
  count: number;
  /** 리그 전체 획득 비율(상위 %) */
  topPct: number;
};

export type PlayerBadgesRawData = {
  meta: {
    version: number;
    generatedAt: string;
    seasons: string;
    excludedSeasons: number[];
    forfeitGamesExcluded: boolean;
    totalPlayers: number;
    tierRule: string;
    tierLabels?: Partial<Record<BadgeTier, string>>;
    catalog: BadgeCatalogEntry[];
  };
  /** playerId → [[badgeId, value], ...] */
  players: Record<string, [string, string][]>;
};

export type PlayerBadge = BadgeCatalogEntry & {
  /** 원시 값 (숫자 문자열 또는 날짜·경기 요약 문자열) */
  value: string;
  /** 화면 표시용 실측 수치 (vt + value) */
  valueText: string;
};

export const TIER_ORDER: Record<BadgeTier, number> = {
  legend: 0,
  rare: 1,
  common: 2,
};

export const TIER_LABEL: Record<BadgeTier, string> = {
  legend: '전설',
  rare: '희귀',
  common: '일반',
};

export const TIER_FILTERS: BadgeTier[] = ['legend', 'rare', 'common'];

export const CATEGORY_LABEL: Record<BadgeCategory, string> = {
  power: '장타',
  eye: '선구안',
  contact: '컨택·클러치',
  speed: '주루',
  vibe: '시간대·구장·개근',
  humor: '유쾌',
  defense: '수비',
  pitching: '투수',
};

/** 전설/희귀/일반 칩·카드 색상 토큰 */
export const TIER_CHIP_CLASS: Record<BadgeTier, string> = {
  legend: 'bg-amber-400/15 border-amber-400/55 text-amber-200',
  rare: 'bg-violet-500/15 border-violet-400/45 text-violet-200',
  common: 'bg-emerald-500/12 border-emerald-400/40 text-emerald-200',
};

export const TIER_SOLID_CLASS: Record<BadgeTier, string> = {
  legend: 'bg-amber-400/20 text-amber-100 border-amber-300/50',
  rare: 'bg-violet-500/20 text-violet-100 border-violet-300/50',
  common: 'bg-emerald-500/15 text-emerald-100 border-emerald-300/45',
};

export const TIER_TEXT_CLASS: Record<BadgeTier, string> = {
  legend: 'text-amber-300',
  rare: 'text-violet-300',
  common: 'text-emerald-300',
};

/** 표시 템플릿 적용: "통산 홈런 {v}개" + "7" → "통산 홈런 7개" */
export function formatBadgeValue(vt: string, value: string): string {
  return vt.replace(/\{v\}/g, value);
}

/** 희귀도 순 정렬: 전설 → 희귀 → 일반, 같은 등급은 상위 % 오름차순 */
export function sortBadgesByRarity(badges: PlayerBadge[]): PlayerBadge[] {
  return [...badges].sort(
    (a, b) =>
      TIER_ORDER[a.tier] - TIER_ORDER[b.tier] ||
      a.topPct - b.topPct ||
      b.count - a.count ||
      a.label.localeCompare(b.label, 'ko'),
  );
}

/** 원시 JSON → 해당 선수의 획득 배지 목록(희귀도 순) */
export function decodePlayerBadges(
  data: PlayerBadgesRawData | null | undefined,
  playerId: string | undefined | null,
): PlayerBadge[] {
  if (!data || !playerId) return [];
  const list = data.players?.[playerId];
  if (!list || list.length === 0) return [];
  const catalogById = new Map<string, BadgeCatalogEntry>();
  for (const entry of data.meta?.catalog || []) {
    catalogById.set(entry.id, entry);
  }
  const out: PlayerBadge[] = [];
  const seen = new Set<string>();
  for (const pair of list) {
    const badgeId = pair?.[0];
    const value = pair?.[1] ?? '';
    if (!badgeId || seen.has(badgeId)) continue;
    const def = catalogById.get(badgeId);
    if (!def) continue;
    seen.add(badgeId);
    out.push({
      ...def,
      value,
      valueText: formatBadgeValue(def.vt, value),
    });
  }
  return sortBadgesByRarity(out);
}

export function formatTopPct(topPct: number): string {
  const v = Number.isFinite(topPct) ? topPct : 0;
  return `상위 ${v.toFixed(1)}%`;
}

// ── lazy 로더 (모듈 캐시) ────────────────────────────────────────────────────

const BADGES_PATH = 'games/player_badges.json';
// mathData.ts 의 DATA_CACHE_TAG 와 동일한 값 유지 (새 파일이라 최초 캐시 버전)
const BADGES_CACHE_TAG = '20261223_01';

let cachedPromise: Promise<PlayerBadgesRawData | null> | null = null;

async function fetchBadgesJson(): Promise<PlayerBadgesRawData | null> {
  const url = `${import.meta.env.BASE_URL}data/${BADGES_PATH}?v=${BADGES_CACHE_TAG}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return (await res.json()) as PlayerBadgesRawData;
    } catch {
      // retry once
    }
  }
  return null;
}

/** 프로필 진입 시 1회 lazy 로드 (실패/없음 시 null, 다음 호출에서 재시도) */
export function loadPlayerBadges(): Promise<PlayerBadgesRawData | null> {
  if (!cachedPromise) {
    cachedPromise = fetchBadgesJson().then((data) => {
      if (data == null) {
        // 실패 시 캐시를 비워 이후 진입에서 재시도할 수 있게 한다
        cachedPromise = null;
      }
      return data;
    });
  }
  return cachedPromise;
}
