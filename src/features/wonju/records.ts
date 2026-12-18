import TIER_RULES from '../../../config/tier-rules.json';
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
// - 타율·출루율·OPS 는 협회 규정타석(정식경기 × 2) 충족자만 순위에 올린다.
// ============================================================================

export type RecordFamily = '북원' | '영서';
export const RECORD_FAMILIES: RecordFamily[] = ['북원', '영서'];

// 통산 비율 지표는 소표본 착시를 막기 위해 통산 최소 타석을 둔다. (협회 규정이 아닌 화면 기준)
export const CAREER_RATE_MIN_PA = 300;
const SEASON_FALLBACK_MIN_PA = TIER_RULES.batter.qualification.minPaSeason;

export type RecordCategoryKey = 'avg' | 'h' | 'hr' | 'rbi' | 'r' | 'sb' | 'obp' | 'ops';

export type RecordCategory = {
  key: RecordCategoryKey;
  label: string;
  isRate: boolean;
  format: (value: number) => string;
};

export const RECORD_CATEGORIES: RecordCategory[] = [
  { key: 'avg', label: '타율', isRate: true, format: formatRate },
  { key: 'h', label: '안타', isRate: false, format: (v) => String(v) },
  { key: 'hr', label: '홈런', isRate: false, format: (v) => String(v) },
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

// 선수 × 시즌 × 대회(리그명 원문) 단위 기록. 같은 해 다른 대회는 합치지 않는다.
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

export function buildCareerEntries(batters: any[], baselines: BatterBaselines): RecordEntry[] {
  return batters
    .filter((player) => player.seasons.length > 0)
    .map((player) => {
      const stats = computeBatterStats(player.seasons, baselines);
      const years = player.seasons.map((s: any) => Number(s.year));
      const first = Math.min(...years);
      const last = Math.max(...years);
      const latest = player.seasons[0];
      return {
        player,
        year: '통산',
        competition: '전체',
        family: '통산',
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

// 부문별 순위. 동률(값 동일)은 같은 순위로 두되 정렬은 협회 타이브레이커를 따른다.
export function rankEntries(entries: RecordEntry[], category: RecordCategory, limit?: number): RankedEntry[] {
  const eligible = entries
    .filter((entry) => isEligible(entry, category))
    .sort((a, b) => compareWithTieBreakers(a, b, category.key, 'desc'));

  const ranked: RankedEntry[] = [];
  let lastValue: number | null = null;
  let lastRank = 0;
  for (let i = 0; i < eligible.length; i += 1) {
    if (limit != null && i >= limit) break;
    const value = (eligible[i].stats as any)[category.key] as number;
    const sameAsPrev = lastValue != null && Math.abs(value - lastValue) < 1e-9;
    const rank = sameAsPrev ? lastRank : i + 1;
    lastValue = value;
    lastRank = rank;
    const ties = eligible.filter((e) => Math.abs((e.stats as any)[category.key] - value) < 1e-9).length - 1;
    ranked.push({ ...eligible[i], rank, ties });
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

// 한 해·한 계열 안에 대회가 둘 이상(2014 영서 클래식/챌린저)이면 보드를 따로 만든다.
export function getYearBoards(
  entries: RecordEntry[],
  year: string,
  family: RecordFamily,
  category: RecordCategory,
  limit: number
): YearBoard[] {
  const scoped = entries.filter((e) => e.year === year && e.family === family);
  const competitions = [...new Set(scoped.map((e) => e.competition))].sort((a, b) => a.localeCompare(b, 'ko'));
  return competitions.map((competition) => ({
    competition,
    rows: rankEntries(
      scoped.filter((e) => e.competition === competition),
      category,
      limit
    )
  }));
}

export type YearLeader = RankedEntry;

// 역대 1위: 연도(내림차순) × 대회별 해당 부문 1위
export function getYearLeaders(
  entries: RecordEntry[],
  family: RecordFamily,
  category: RecordCategory
): YearLeader[] {
  const scoped = entries.filter((e) => e.family === family);
  const keys = [...new Set(scoped.map((e) => `${e.year}|${e.competition}`))];
  const leaders: YearLeader[] = [];
  for (const key of keys) {
    const [year, competition] = key.split('|');
    const top = rankEntries(
      scoped.filter((e) => e.year === year && e.competition === competition),
      category,
      1
    )[0];
    if (top) leaders.push(top);
  }
  return leaders.sort(
    (a, b) => Number(b.year) - Number(a.year) || a.competition.localeCompare(b.competition, 'ko')
  );
}
