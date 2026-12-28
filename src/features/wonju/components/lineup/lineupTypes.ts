import type { FieldPosCode } from '../FieldLineupBoard';

/** 오더지·타순 계산이 쓰는 타입·저장소·공통 상수 */

export interface LineupResult {
  baselineRuns: number;
  bestRuns: number;
  gainRuns: number;
  bestOrder: number[];
  history: number[];
}

export const TIER_RANK: Record<string, number> = {
  'S+': 8,
  S: 7,
  'A+': 6,
  A: 5,
  'B+': 4,
  B: 3,
  C: 2,
  UNRANKED: 1,
};

export function scaleBatterRec(r: any, w: number) {
  return {
    ...r,
    g: (r.g || 0) * w,
    pa: (r.pa || 0) * w,
    ab: (r.ab || 0) * w,
    h: (r.h || 0) * w,
    d2: (r.d2 || 0) * w,
    d3: (r.d3 || 0) * w,
    hr: (r.hr || 0) * w,
    rbi: (r.rbi || 0) * w,
    r: (r.r || 0) * w,
    bb: (r.bb || 0) * w,
    hbp: (r.hbp || 0) * w,
    so: (r.so || 0) * w,
    sb: (r.sb || 0) * w,
    cs: (r.cs || 0) * w,
    sf: (r.sf || 0) * w,
    ibb: (r.ibb || 0) * w,
  };
}

const LINEUP_STORAGE_PREFIX = 'wonju-lineup-v1';

export type SavedLineup = {
  lineupIds: string[];
  fieldPositions: Record<string, FieldPosCode>;
  absentIds: string[];
  slotCount: number;
  starterPitcherId?: string;
  reliefPitcherId?: string;
  savedAt?: number;
};

/** 팀·연도·타순 인원별 자동 저장 키 (예외 안전) */
export function lineupStorageKey(team: string, year: string, slotCount: number) {
  return `${LINEUP_STORAGE_PREFIX}::${team}::${year}::${slotCount}`;
}

export function readSavedLineup(key: string): SavedLineup | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.lineupIds)) return null;
    return parsed as SavedLineup;
  } catch {
    return null;
  }
}

export function writeSavedLineup(key: string, value: SavedLineup) {
  try {
    window.localStorage.setItem(key, JSON.stringify({ ...value, savedAt: Date.now() }));
  } catch {
    // 저장소 용량/차단 환경에서도 앱 동작에는 영향이 없도록 무시
  }
}

export function removeSavedLineup(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/** 경기 프리뷰·오더지에서 다루는 현재 운영 태장 2~4구장 (태장 1구장은 운영하지 않음) */
export const ACTIVE_STADIUMS = ['태장2구장', '태장3구장', '태장4구장'] as const;

/** 선수 참조 (오더지·로스터 공통) */
export type LineupPlayerRef = { id: string; name: string; backNumber?: number | null };

/** 타자 로스터/타순 한 줄 — stats 는 computeBatterStats 산출 객체 또는 요약 JSON 원본 */
export type LineupBatterRow = {
  player: LineupPlayerRef;
  stats: any;
  tier: string;
  tierScore?: number;
  scout2080?: number;
  currPa?: number;
  prevPa?: number;
  rawPa?: number;
  rawSb?: number;
  isPrevOnly?: boolean;
};

/** 투수 로스터 한 줄 (야수 로스터 겸업 포함) */
export type LineupPitcherRow = {
  player: LineupPlayerRef;
  stats: any;
  tier: string;
  batterTier?: string;
  batterOps?: number | null;
  hasPitchStats?: boolean;
};

/** 시즌 기록 한 줄 (도메인 집계 함수 입력 호환) */
export type SeasonLike = {
  team?: string;
  year?: string | number;
  league?: string;
  leagueGroupCode?: string | number;
  pa?: number;
  sb?: number;
  outs?: number;
};

/** 선수 + 시즌 기록 배열 (batters / pitchers 풀 원소) */
export type PlayerWithSeasons = { id: string; name: string; seasons: SeasonLike[] };
