// ============================================================================
// 원주 스코리가미 — 타입 · 집계 유틸
//   데이터: public/data/games/scorigami.json (scripts/build_fun_records.py 생성)
//   2008~2026 정규리그(북원 2부 · 영서 3부) · 2010(공식 기록 없음) · 몰수/기권 제외
//   지연 로드: 기록실의 '🗺️ 스코리가미' 탭을 열 때만 dataClient.loadScorigamiData() 로 받는다.
// ============================================================================

export type ScorigamiLeagueKey = 'bukwon' | 'yeongseo';
export type ScorigamiLeagueFilter = 'all' | ScorigamiLeagueKey;

/** 경기 1건 요약 — score 는 "홈:원정" */
export interface ScorigamiGameRef {
  date: string;
  season: number;
  league: string;
  home: string;
  away: string;
  score: string;
}

/** 리그별 최초·최근 경기 압축 튜플: [날짜, 시즌, 홈, 원정, 홈:원정] */
export type ScorigamiLeagueTuple = [string, number, string, string, string];

export interface ScorigamiScoreRecord {
  w: number;
  l: number;
  count: number;
  byLeague: Record<ScorigamiLeagueKey, number>;
  first: ScorigamiGameRef;
  last: ScorigamiGameRef;
  /** 전체 first 와 다른 경우에만 존재 */
  leagueFirst?: Partial<Record<ScorigamiLeagueKey, ScorigamiLeagueTuple>>;
  /** 전체 last 와 다른 경우에만 존재 */
  leagueLast?: Partial<Record<ScorigamiLeagueKey, ScorigamiLeagueTuple>>;
}

export interface ScorigamiMostCommon {
  key: string;
  w: number;
  l: number;
  count: number;
  byLeague: Record<ScorigamiLeagueKey, number>;
}

export interface ScorigamiHighlightGame extends ScorigamiGameRef {
  key: string;
  w: number;
  l: number;
  total: number;
  margin: number;
  count?: number;
}

export interface ScorigamiData {
  meta: {
    title?: string;
    description?: string;
    totalGames: number;
    uniqueScores: number;
    maxScore: number;
    maxLosingScore?: number;
    seasonRange: string;
    seasons?: number[];
    byLeague: Record<ScorigamiLeagueKey, number>;
    excludedNote: string;
    skipped?: {
      excludedSeason?: number;
      forfeit?: number;
      otherLeague?: number;
      missingScore?: number;
    };
    updatedAt: string;
    generatedBy?: string;
  };
  scores: Record<string, ScorigamiScoreRecord>;
  highlights: {
    mostCommon: ScorigamiMostCommon[];
    highestScoring: ScorigamiHighlightGame;
    biggestBlowout: ScorigamiHighlightGame;
    latestUnique?: ScorigamiHighlightGame | null;
  };
}

export const SCORIGAMI_LEAGUE_LABEL: Record<ScorigamiLeagueKey, string> = {
  bukwon: '북원리그 (2부)',
  yeongseo: '영서리그 (3부)'
};

export const SCORIGAMI_LEAGUE_SHORT: Record<ScorigamiLeagueKey, string> = {
  bukwon: '북원',
  yeongseo: '영서'
};

const KEY_BY_LEAGUE_NAME: Record<string, ScorigamiLeagueKey> = {
  북원: 'bukwon',
  영서: 'yeongseo'
};

export function scoreKey(w: number, l: number): string {
  return `${w}-${l}`;
}

export function leagueCount(rec: ScorigamiScoreRecord, filter: ScorigamiLeagueFilter): number {
  if (filter === 'all') return rec.count;
  return rec.byLeague[filter] || 0;
}

function tupleToGame(tuple: ScorigamiLeagueTuple, leagueKey: ScorigamiLeagueKey): ScorigamiGameRef {
  return {
    date: tuple[0],
    season: tuple[1],
    league: SCORIGAMI_LEAGUE_SHORT[leagueKey],
    home: tuple[2],
    away: tuple[3],
    score: tuple[4]
  };
}

/**
 * 특정 리그의 최초/최근 경기.
 * JSON 은 전체 first/last 와 다른 경우만 leagueFirst/leagueLast 를 담으므로,
 * 없으면 전체 first/last 의 리그가 같을 때만 그대로 쓴다.
 */
export function leagueEdgeGame(
  rec: ScorigamiScoreRecord,
  leagueKey: ScorigamiLeagueKey,
  edge: 'first' | 'last'
): ScorigamiGameRef | null {
  const compact = (edge === 'first' ? rec.leagueFirst : rec.leagueLast)?.[leagueKey];
  if (compact) return tupleToGame(compact, leagueKey);
  const overall = edge === 'first' ? rec.first : rec.last;
  return KEY_BY_LEAGUE_NAME[overall.league] === leagueKey ? overall : null;
}

/** 특정 리그에서의 최초/최근 경기 날짜 (정렬용) */
export function leagueEdgeDate(rec: ScorigamiScoreRecord, leagueKey: ScorigamiLeagueKey, edge: 'first' | 'last'): string {
  return leagueEdgeGame(rec, leagueKey, edge)?.date || '';
}

/** "2026-07-04" → "2026.07.04" */
export function formatScorigamiDate(date: string | null | undefined): string {
  if (!date) return '—';
  const [y, m, d] = date.split('-');
  if (!y || !m || !d) return date;
  return `${y}.${m}.${d}`;
}

/** "27:26" (홈:원정) → 홈/원정 점수 숫자 */
export function splitHomeAwayScore(score: string): { hs: number; as: number } {
  const [hs, as] = String(score || '0:0').split(':').map((n) => Number(n));
  return { hs: Number.isFinite(hs) ? hs : 0, as: Number.isFinite(as) ? as : 0 };
}

/** 같은 스코어 "W-L" 의 표기 — 무승부는 "9:9 (무)" 처럼 구분 */
export function formatScorePair(w: number, l: number): string {
  return w === l ? `${w} : ${l} (무승부)` : `${w} : ${l}`;
}
