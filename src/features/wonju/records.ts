import TIER_RULES from '../../../config/tier-rules.json';
import TITLE_RULES from '../../../config/title-rules.json';
import {
  compareWithTieBreakers,
  computeBatterStats,
  formatRate,
  leagueFamily,
  type BatterBaselines
} from './domain';

// ============================================================================
// 역대 기록실 (KBO 기록실 방식): 연도별 순위 / 역대 1위 / 통산 순위
// - 북원·영서는 서로 다른 부(2부/3부)이므로 항상 보드를 분리한다.
// - 타율·출루율·OPS는 리그 규정타석(정식경기 × 2) 충족자만 순위에 올린다.
// ============================================================================

export type RecordFamily = '북원' | '영서';
export const RECORD_FAMILIES: RecordFamily[] = ['북원', '영서'];

// 통산 비율 지표는 소표본 착시를 막기 위해 통산 최소 타석을 둔다. (리그 규정이 아닌 화면 기준)
export const CAREER_RATE_MIN_PA = TIER_RULES.batter.qualification.minPaCareer;
const SEASON_FALLBACK_MIN_PA = TIER_RULES.batter.qualification.minPaSeason;

export type RecordCategoryKey = 'avg' | 'h' | 'hr' | 'hrOtf' | 'hrG' | 'rbi' | 'r' | 'sb' | 'obp' | 'ops';

export type RecordCategory = {
  key: RecordCategoryKey;
  label: string;
  isRate: boolean;
  format: (value: number) => string;
};

export const RECORD_CATEGORIES: RecordCategory[] = [
  { key: 'avg', label: '타율', isRate: true, format: formatRate },
  { key: 'h', label: '안타', isRate: false, format: (v) => String(v) },
  { key: 'hr', label: '총 홈런', isRate: false, format: (v) => String(v) },
  { key: 'hrOtf', label: '🚀 장외홈런', isRate: false, format: (v) => String(v) },
  { key: 'hrG', label: '🏃 그라운드홈런', isRate: false, format: (v) => String(v) },
  { key: 'rbi', label: '타점', isRate: false, format: (v) => String(v) },
  { key: 'r', label: '득점', isRate: false, format: (v) => String(v) },
  { key: 'sb', label: '도루', isRate: false, format: (v) => String(v) },
  { key: 'obp', label: '출루율', isRate: true, format: formatRate },
  { key: 'ops', label: 'OPS', isRate: true, format: (v) => v.toFixed(3) }
];

export type RecordEntry = {
  player: any;
  year: string;
  competition: string;
  family: string;
  team: string;
  period: string;
  stats: ReturnType<typeof computeBatterStats>;
  qualified: boolean;
};

export type RankedEntry = RecordEntry & { rank: number; ties: number };

function pickTeams(records: any[]) {
  const byTeam = new Map<string, number>();
  for (const rec of records) byTeam.set(rec.team, (byTeam.get(rec.team) || 0) + (rec.pa || 0));
  return [...byTeam.entries()].sort((a, b) => b[1] - a[1]).map(([team]) => team);
}

// 선수 × 시즌 × 리그 단위 기록. 같은 해 다른 리그는 합치지 않는다.
export function buildSeasonEntries(batters: any[], baselines: BatterBaselines): RecordEntry[] {
  const entries: RecordEntry[] = [];
  for (const player of batters) {
    const groups = new Map<string, any[]>();
    for (const rec of player.seasons) {
      const key = `${rec.year}|${rec.league}`;
      const list = groups.get(key);
      if (list) list.push(rec);
      else groups.set(key, [rec]);
    }
    for (const [key, records] of groups) {
      const [year, competition] = key.split('|');
      const stats = computeBatterStats(records, baselines);
      entries.push({
        player,
        year,
        competition,
        family: leagueFamily(competition),
        team: pickTeams(records).join(' / '),
        period: year,
        stats,
        qualified: stats.officialQualified ?? stats.pa >= SEASON_FALLBACK_MIN_PA
      });
    }
  }
  return entries;
}

// 통산 순위는 선택한 리그(북원 2부·영서 3부)의 시즌 기록만 합산한다.
// family 를 넘기지 않으면 기존처럼 전체 리그 합산(토요리그 포함).
function seasonsForFamily(seasons: any[], family?: RecordFamily) {
  if (!family) return seasons;
  return seasons.filter((s: any) => leagueFamily(s.league || '') === family);
}

export function buildCareerEntries(batters: any[], baselines: BatterBaselines, family?: RecordFamily): RecordEntry[] {
  return batters
    .map((player) => ({ player, seasons: seasonsForFamily(player.seasons, family) }))
    .filter(({ seasons }) => seasons.length > 0)
    .map(({ player, seasons }) => {
      const stats = computeBatterStats(seasons, baselines);
      const years = seasons.map((s: any) => Number(s.year));
      const first = Math.min(...years);
      const last = Math.max(...years);
      const latest = seasons[0];
      return {
        player,
        year: '통산',
        competition: '전체',
        family: family ?? '통산',
        team: latest.team,
        period: first === last ? `${first}` : `${first}–${last}`,
        stats,
        qualified: stats.pa >= CAREER_RATE_MIN_PA
      };
    });
}

function isEligible(entry: RecordEntry, category: RecordCategory) {
  const value = (entry.stats as any)[category.key] as number | null;
  if (value == null) return false;
  if (category.isRate) return entry.qualified;
  return value > 0;
}

// 부문별 순위. 동률(값 동일)은 같은 순위로 두되 정렬은 리그 기준을 따른다.
export function rankEntries(entries: RecordEntry[], category: RecordCategory, limit?: number): RankedEntry[] {
  const eligible = entries
    .filter((entry) => isEligible(entry, category))
    .sort((a, b) => compareWithTieBreakers(a, b, category.key, 'desc'));

  const ranked: RankedEntry[] = [];
  let i = 0;
  while (i < eligible.length) {
    if (limit != null && i >= limit) break;
    const value = (eligible[i].stats as any)[category.key] as number;
    let j = i + 1;
    while (j < eligible.length && Math.abs(((eligible[j].stats as any)[category.key] as number) - value) < 1e-9) {
      j += 1;
    }
    const rank = i + 1;
    const ties = j - i - 1;
    for (let k = i; k < j; k += 1) {
      if (limit != null && ranked.length >= limit) break;
      ranked.push({ ...eligible[k], rank, ties });
    }
    i = j;
  }
  return ranked;
}

export function getRecordYears(entries: RecordEntry[]) {
  return [...new Set(entries.filter((e) => isBoardFamily(e.family)).map((e) => e.year))].sort(
    (a, b) => Number(b) - Number(a)
  );
}

export function isBoardFamily(family: string): family is RecordFamily {
  return family === '북원' || family === '영서';
}

export type YearBoard = { competition: string; rows: RankedEntry[] };

// 한 해·한 계열 안에 리그가 둘 이상(2014 영서 클래식/챌린저)이면 보드를 따로 만든다.
export function getYearBoards(
  entries: RecordEntry[],
  year: string,
  family: RecordFamily,
  category: RecordCategory,
  limit: number
): YearBoard[] {
  const byCompetition = new Map<string, RecordEntry[]>();
  for (const e of entries) {
    if (e.year !== year || e.family !== family) continue;
    const list = byCompetition.get(e.competition);
    if (list) list.push(e);
    else byCompetition.set(e.competition, [e]);
  }
  const competitions = [...byCompetition.keys()].sort((a, b) => a.localeCompare(b, 'ko'));
  return competitions.map((competition) => ({
    competition,
    rows: rankEntries(byCompetition.get(competition)!, category, limit)
  }));
}

export type YearLeader = RankedEntry;

// 역대 1위: 연도(내림차순) × 리그별 해당 부문 1위
export function getYearLeaders(
  entries: RecordEntry[],
  family: RecordFamily,
  category: RecordCategory
): YearLeader[] {
  const byKey = new Map<string, RecordEntry[]>();
  for (const e of entries) {
    if (e.family !== family) continue;
    const key = `${e.year}|${e.competition}`;
    const list = byKey.get(key);
    if (list) list.push(e);
    else byKey.set(key, [e]);
  }
  const leaders: YearLeader[] = [];
  for (const list of byKey.values()) {
    const top = rankEntries(list, category, 1)[0];
    if (top) leaders.push(top);
  }
  return leaders.sort(
    (a, b) => Number(b.year) - Number(a.year) || a.competition.localeCompare(b.competition, 'ko')
  );
}

// ============================================================================
// 투수 역대 기록실 (누적: 다승·이닝·탈삼진·세이브·홀드·투구수 / 비율: 평균자책·WHIP·승률)
// ============================================================================
import { computePitcherStats, formatInnings, type PitcherBaselines } from './domain';

export const CAREER_PITCHER_MIN_OUTS = TIER_RULES.pitcher.qualification.minOutsCareer; // 통산 60.0이닝 이상
const SEASON_FALLBACK_MIN_OUTS = TIER_RULES.pitcher.qualification.minOutsSeason;

export type PitcherRecordCategoryKey =
  | 'eraSafe'
  | 'w'
  | 'outs'
  | 'so'
  | 'sv'
  | 'hld'
  | 'npTotal'
  | 'whipSafe'
  | 'winPctSafe';

export type PitcherRecordCategory = {
  key: PitcherRecordCategoryKey;
  label: string;
  isRate: boolean;
  dir: 'asc' | 'desc';
  format: (value: number) => string;
};

export const PITCHER_RECORD_CATEGORIES: PitcherRecordCategory[] = [
  { key: 'eraSafe', label: '평균자책(7이닝 기준)', isRate: true, dir: 'asc', format: (v) => v.toFixed(2) },
  { key: 'w', label: '다승', isRate: false, dir: 'desc', format: (v) => String(v) },
  { key: 'outs', label: '이닝', isRate: false, dir: 'desc', format: formatInnings },
  { key: 'so', label: '탈삼진', isRate: false, dir: 'desc', format: (v) => String(v) },
  { key: 'sv', label: '세이브', isRate: false, dir: 'desc', format: (v) => String(v) },
  { key: 'hld', label: '홀드', isRate: false, dir: 'desc', format: (v) => String(v) },
  { key: 'npTotal', label: '투구수', isRate: false, dir: 'desc', format: (v) => v.toLocaleString() },
  { key: 'whipSafe', label: 'WHIP', isRate: true, dir: 'asc', format: (v) => v.toFixed(2) },
  { key: 'winPctSafe', label: '승률', isRate: true, dir: 'desc', format: formatRate }
];

export type PitcherRecordEntry = {
  player: any;
  year: string;
  competition: string;
  family: string;
  team: string;
  period: string;
  stats: ReturnType<typeof computePitcherStats>;
  qualified: boolean;
};

export type RankedPitcherEntry = PitcherRecordEntry & { rank: number; ties: number };

function pickPitcherTeams(records: any[]) {
  const byTeam = new Map<string, number>();
  for (const rec of records) byTeam.set(rec.team, (byTeam.get(rec.team) || 0) + (rec.outs || 0));
  return [...byTeam.entries()].sort((a, b) => b[1] - a[1]).map(([team]) => team);
}

export function buildPitcherSeasonEntries(
  pitchers: any[],
  eraBasis: number,
  baselines: PitcherBaselines
): PitcherRecordEntry[] {
  const entries: PitcherRecordEntry[] = [];
  for (const player of pitchers) {
    const groups = new Map<string, any[]>();
    for (const rec of player.seasons) {
      const key = `${rec.year}|${rec.league}`;
      const list = groups.get(key);
      if (list) list.push(rec);
      else groups.set(key, [rec]);
    }
    for (const [key, records] of groups) {
      const [year, competition] = key.split('|');
      const stats = computePitcherStats(records, eraBasis, baselines);
      const reqOuts = records.every((r) => r.requiredOuts != null)
        ? records.reduce((a, r) => a + r.requiredOuts, 0)
        : null;
      const officialQualified = reqOuts != null ? stats.outs >= reqOuts : null;
      const hasEraFlag = records.every((r) => typeof r.era_eligible === 'boolean');
      const eraEligible = hasEraFlag ? records.some((r) => r.era_eligible === true) : true;
      entries.push({
        player,
        year,
        competition,
        family: leagueFamily(competition),
        team: pickPitcherTeams(records).join(' / '),
        period: year,
        stats,
        qualified:
          officialQualified != null
            ? officialQualified && eraEligible
            : stats.outs >= SEASON_FALLBACK_MIN_OUTS && eraEligible
      });
    }
  }
  return entries;
}

export function buildPitcherCareerEntries(
  pitchers: any[],
  eraBasis: number,
  baselines: PitcherBaselines,
  family?: RecordFamily
): PitcherRecordEntry[] {
  return pitchers
    .map((player) => ({ player, seasons: seasonsForFamily(player.seasons, family) }))
    .filter(({ seasons }) => seasons.length > 0)
    .map(({ player, seasons }) => {
      const stats = computePitcherStats(seasons, eraBasis, baselines);
      const years = seasons.map((s: any) => Number(s.year));
      const first = Math.min(...years);
      const last = Math.max(...years);
      const latest = seasons[0];
      return {
        player,
        year: '통산',
        competition: '전체',
        family: family ?? '통산',
        team: latest.team,
        period: first === last ? `${first}` : `${first}–${last}`,
        stats,
        qualified: stats.outs >= CAREER_PITCHER_MIN_OUTS
      };
    });
}

function isPitcherEligible(entry: PitcherRecordEntry, category: PitcherRecordCategory) {
  const value = (entry.stats as any)[category.key] as number | null;
  if (value == null) return false;
  if (category.isRate) return entry.stats.outs > 0 && entry.qualified;
  return value > 0;
}

export function rankPitcherEntries(
  entries: PitcherRecordEntry[],
  category: PitcherRecordCategory,
  limit?: number
): RankedPitcherEntry[] {
  const eligible = entries
    .filter((entry) => isPitcherEligible(entry, category))
    .sort((a, b) => compareWithTieBreakers(a, b, category.key, category.dir));

  const ranked: RankedPitcherEntry[] = [];
  let i = 0;
  while (i < eligible.length) {
    const val = (eligible[i].stats as any)[category.key] as number;
    let j = i + 1;
    while (j < eligible.length && Math.abs(((eligible[j].stats as any)[category.key] as number) - val) <= 1e-9) {
      j += 1;
    }
    const rank = i + 1;
    const ties = j - i - 1;
    for (let k = i; k < j; k += 1) {
      ranked.push({ ...eligible[k], rank, ties });
    }
    i = j;
  }

  return limit != null ? ranked.slice(0, limit) : ranked;
}

export function getPitcherRecordYears(entries: PitcherRecordEntry[]) {
  return [...new Set(entries.filter((e) => isBoardFamily(e.family)).map((e) => e.year))].sort(
    (a, b) => Number(b) - Number(a)
  );
}

export function getPitcherYearBoards(
  entries: PitcherRecordEntry[],
  year: string,
  family: RecordFamily,
  category: PitcherRecordCategory,
  limit: number
) {
  const byCompetition = new Map<string, PitcherRecordEntry[]>();
  for (const e of entries) {
    if (e.year !== year || e.family !== family) continue;
    const list = byCompetition.get(e.competition);
    if (list) list.push(e);
    else byCompetition.set(e.competition, [e]);
  }
  return [...byCompetition.entries()].map(([competition, list]) => ({
    competition,
    rows: rankPitcherEntries(list, category, limit)
  }));
}

export function getPitcherYearLeaders(
  entries: PitcherRecordEntry[],
  family: RecordFamily,
  category: PitcherRecordCategory
): RankedPitcherEntry[] {
  const byKey = new Map<string, PitcherRecordEntry[]>();
  for (const e of entries) {
    if (e.family !== family) continue;
    const key = `${e.year}|${e.competition}`;
    const list = byKey.get(key);
    if (list) list.push(e);
    else byKey.set(key, [e]);
  }
  const leaders: RankedPitcherEntry[] = [];
  for (const list of byKey.values()) {
    const ranked = rankPitcherEntries(list, category);
    if (ranked.length === 0) continue;
    let firstPlaceCount = 0;
    for (const r of ranked) {
      if (r.rank === 1) firstPlaceCount += 1;
      else break;
    }
    leaders.push({ ...ranked[0], ties: firstPlaceCount - 1 });
  }
  return leaders.sort((a, b) => {
    const yDiff = Number(b.year) - Number(a.year);
    return yDiff !== 0 ? yDiff : a.competition.localeCompare(b.competition, 'ko');
  });
}

export type PlayerTitleAward = {
  year: string;
  competition: string;
  label: string;
};

// 공식 타이틀 SSOT(config/title-rules.json) 15부문 — hld·hr_otf·hr_g 제외.
// 기록실 역대 1위 보드의 표 열(RECORD_CATEGORIES·PITCHER_RECORD_CATEGORIES)은 그대로 유지한다.
const TITLE_BATTER_KEY: Record<string, RecordCategoryKey> = {
  avg: 'avg',
  h: 'h',
  hr: 'hr',
  rbi: 'rbi',
  r: 'r',
  sb: 'sb',
  obp: 'obp',
  ops: 'ops'
};
const TITLE_PITCHER_KEY: Record<string, PitcherRecordCategoryKey> = {
  era: 'eraSafe',
  w: 'w',
  outs: 'outs',
  so: 'so',
  sv: 'sv',
  whip: 'whipSafe',
  winpct: 'winPctSafe'
};

const TITLE_BATTER_KEYS: RecordCategory[] = (TITLE_RULES as any).categories
  .filter((c: any) => c.side === 'BATTER' && c.id in TITLE_BATTER_KEY)
  .map((c: any) => RECORD_CATEGORIES.find((r) => r.key === TITLE_BATTER_KEY[c.id]))
  .filter(Boolean) as RecordCategory[];
const TITLE_PITCHER_KEYS: PitcherRecordCategory[] = (TITLE_RULES as any).categories
  .filter((c: any) => c.side === 'PITCHER' && c.id in TITLE_PITCHER_KEY)
  .map((c: any) => PITCHER_RECORD_CATEGORIES.find((r) => r.key === TITLE_PITCHER_KEY[c.id]))
  .filter(Boolean) as PitcherRecordCategory[];
const TITLE_COMPLETED_MAX_SEASON = Number((TITLE_RULES as any).seasons?.completedMax ?? 9999);

const BATTER_AWARDS_CACHE = new WeakMap<any[], Map<string, PlayerTitleAward[]>>();
const PITCHER_AWARDS_CACHE = new WeakMap<any[], Map<string, PlayerTitleAward[]>>();
const PLAYER_INDEX_CACHE = new WeakMap<any[], Map<string, any>>();

function getPlayerById(players: any[], playerId: string) {
  let index = PLAYER_INDEX_CACHE.get(players);
  if (!index) {
    index = new Map<string, any>();
    for (const p of players) index.set(p.id, p);
    PLAYER_INDEX_CACHE.set(players, index);
  }
  return index.get(playerId);
}

export function getPlayerTitleAwards(params: {
  playerId: string;
  type: 'BATTER' | 'PITCHER';
  batters: any[];
  pitchers: any[];
  batterBaselines: BatterBaselines;
  pitcherBaselines: PitcherBaselines;
  eraBasis?: number;
}): PlayerTitleAward[] {
  const { playerId, type, batters, pitchers, batterBaselines, pitcherBaselines, eraBasis = 7 } = params;

  if (type === 'BATTER') {
    let cacheMap = BATTER_AWARDS_CACHE.get(batters);
    if (!cacheMap) {
      cacheMap = new Map();
      BATTER_AWARDS_CACHE.set(batters, cacheMap);
    }
    const cached = cacheMap.get(playerId);
    if (cached) return cached;

    const targetPlayer = getPlayerById(batters, playerId);
    if (!targetPlayer) return [];

    const targetKeys = new Set<string>();
    for (const rec of targetPlayer.seasons || []) {
      const fam = leagueFamily(rec.league || '');
      if (isBoardFamily(fam) && Number(rec.year) <= TITLE_COMPLETED_MAX_SEASON) targetKeys.add(`${rec.year}|${rec.league}`);
    }
    if (targetKeys.size === 0) {
      cacheMap.set(playerId, []);
      return [];
    }

    const byComp = new Map<string, RecordEntry[]>();
    for (const player of batters) {
      const groups = new Map<string, any[]>();
      for (const rec of player.seasons || []) {
        const key = `${rec.year}|${rec.league}`;
        if (!targetKeys.has(key)) continue;
        const list = groups.get(key);
        if (list) list.push(rec);
        else groups.set(key, [rec]);
      }
      for (const [key, records] of groups) {
        const [year, competition] = key.split('|');
        const stats = computeBatterStats(records, batterBaselines);
        const entry: RecordEntry = {
          player,
          year,
          competition,
          family: leagueFamily(competition),
          team: pickTeams(records).join(' / '),
          period: year,
          stats,
          qualified: stats.officialQualified ?? stats.pa >= SEASON_FALLBACK_MIN_PA
        };
        const arr = byComp.get(key);
        if (arr) arr.push(entry);
        else byComp.set(key, [entry]);
      }
    }

    const awards: PlayerTitleAward[] = [];
    for (const [k, list] of byComp) {
      const mine = list.find((e) => e.player.id === playerId);
      if (!mine) continue;
      const [year, competition] = k.split('|');
      for (const cat of TITLE_BATTER_KEYS) {
        if (!isEligible(mine, cat)) continue;
        const myVal = (mine.stats as any)[cat.key] as number;
        let isTop = true;
        for (const e of list) {
          if (!isEligible(e, cat)) continue;
          const v = (e.stats as any)[cat.key] as number;
          if (v > myVal + 1e-9) {
            isTop = false;
            break;
          }
        }
        if (isTop) awards.push({ year, competition, label: cat.label });
      }
    }

    awards.sort((a, b) => Number(b.year) - Number(a.year));
    cacheMap.set(playerId, awards);
    return awards;
  }

  let cacheMap = PITCHER_AWARDS_CACHE.get(pitchers);
  if (!cacheMap) {
    cacheMap = new Map();
    PITCHER_AWARDS_CACHE.set(pitchers, cacheMap);
  }
  const cacheKey = `${eraBasis}:${playerId}`;
  const cached = cacheMap.get(cacheKey);
  if (cached) return cached;

  const targetPlayer = getPlayerById(pitchers, playerId);
  if (!targetPlayer) return [];

  const targetKeys = new Set<string>();
  for (const rec of targetPlayer.seasons || []) {
    const fam = leagueFamily(rec.league || '');
    if (isBoardFamily(fam) && Number(rec.year) <= TITLE_COMPLETED_MAX_SEASON) targetKeys.add(`${rec.year}|${rec.league}`);
  }
  if (targetKeys.size === 0) {
    cacheMap.set(cacheKey, []);
    return [];
  }

  const byComp = new Map<string, PitcherRecordEntry[]>();
  for (const player of pitchers) {
    const groups = new Map<string, any[]>();
    for (const rec of player.seasons || []) {
      const key = `${rec.year}|${rec.league}`;
      if (!targetKeys.has(key)) continue;
      const list = groups.get(key);
      if (list) list.push(rec);
      else groups.set(key, [rec]);
    }
    for (const [key, records] of groups) {
      const [year, competition] = key.split('|');
      const stats = computePitcherStats(records, eraBasis, pitcherBaselines);
      const reqOuts = records.every((r) => r.requiredOuts != null)
        ? records.reduce((a, r) => a + r.requiredOuts, 0)
        : null;
      const officialQualified = reqOuts != null ? stats.outs >= reqOuts : null;
      const entry: PitcherRecordEntry = {
        player,
        year,
        competition,
        family: leagueFamily(competition),
        team: pickPitcherTeams(records).join(' / '),
        period: year,
        stats,
        qualified: officialQualified ?? stats.outs >= SEASON_FALLBACK_MIN_OUTS
      };
      const arr = byComp.get(key);
      if (arr) arr.push(entry);
      else byComp.set(key, [entry]);
    }
  }

  const awards: PlayerTitleAward[] = [];
  for (const [k, list] of byComp) {
    const mine = list.find((e) => e.player.id === playerId);
    if (!mine) continue;
    const [year, competition] = k.split('|');
    for (const cat of TITLE_PITCHER_KEYS) {
      if (!isPitcherEligible(mine, cat)) continue;
      const myVal = (mine.stats as any)[cat.key] as number;
      let isTop = true;
      for (const e of list) {
        if (!isPitcherEligible(e, cat)) continue;
        const v = (e.stats as any)[cat.key] as number;
        if (cat.dir === 'asc' ? v < myVal - 1e-9 : v > myVal + 1e-9) {
          isTop = false;
          break;
        }
      }
      if (isTop) awards.push({ year, competition, label: cat.label });
    }
  }

  awards.sort((a, b) => Number(b.year) - Number(a.year));
  cacheMap.set(cacheKey, awards);
  return awards;
}
