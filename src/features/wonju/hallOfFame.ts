// ============================================================================
// 원주 야구 명예의 전당 로더·타입
//   public/data/games/hall_of_fame.json — 기록 탭의 '명예의 전당' 서브 탭 진입 시에만
//   지연 로드한다(홈 초기 로드 X).
//   기간: 2008~2026 전체 시즌 (2010 북원리그 포함 19시즌 · 몰수 제외) + 포스트시즌 2011~2026.
// ============================================================================

import { dataFileUrl } from './dataCache';

export type HofPostseasonBatting = {
  g: number;
  pa: number;
  ab: number;
  h: number;
  hr: number;
  rbi: number;
  r: number;
  sb: number;
  avg: number | null;
  ops: number | null;
};

export type HofPostseasonPitching = {
  g: number;
  outs: number;
  ip: string;
  era7: number | null;
  so: number;
  bb: number;
  w: number;
  l: number;
  sv: number;
};

export type HofBatterLegend = {
  rank: number;
  playerId: string;
  name: string;
  team: string;
  clubId: string;
  lastTeam?: string;
  lastClubId?: string;
  firstSeason: number | null;
  lastSeason: number | null;
  seasonsCount: number;
  g: number;
  pa: number;
  ab: number;
  h: number;
  d2: number;
  d3: number;
  hr: number;
  rbi: number;
  r: number;
  bb: number;
  hbp: number;
  so: number;
  sb: number;
  avg: number | null;
  obp: number | null;
  slg: number | null;
  ops: number | null;
  ebWoba: number | null;
  raa: number | null;
  poRaa: number | null;
  value: number | null;
  ggCount: number;
  gg: string[];
  titleCount: number;
  titles: string[];
  po: HofPostseasonBatting;
  hofScore: number;
};

export type HofPitcherLegend = {
  rank: number;
  playerId: string;
  name: string;
  team: string;
  clubId: string;
  lastTeam?: string;
  lastClubId?: string;
  firstSeason: number | null;
  lastSeason: number | null;
  seasonsCount: number;
  g: number;
  outs: number;
  ip: string;
  era7: number | null;
  fip7: number | null;
  whip: number | null;
  w: number;
  l: number;
  sv: number;
  hld: number;
  so: number;
  bb: number;
  hr: number;
  rs: number | null;
  poRs: number | null;
  value: number | null;
  ggCount: number;
  gg: string[];
  titleCount: number;
  titles: string[];
  po: HofPostseasonPitching;
  hofScore: number;
};

export type HofClubBatter = {
  playerId: string;
  name: string;
  type: 'BATTER';
  seasons: string;
  seasonsCount: number;
  pa: number;
  avg: number | null;
  ops: number | null;
  hr: number;
  rbi: number;
  r: number;
  sb: number;
  h: number;
  value: number | null;
  ggCount: number;
  titleCount: number;
};

export type HofClubPitcher = {
  playerId: string;
  name: string;
  type: 'PITCHER';
  seasons: string;
  seasonsCount: number;
  outs: number;
  ip: string;
  era7: number | null;
  whip: number | null;
  so: number;
  w: number;
  l: number;
  sv: number;
  g: number;
  value: number | null;
  ggCount: number;
  titleCount: number;
};

export type HofClub = {
  clubId: string;
  name: string;
  league: string;
  group: 'active' | 'legacy';
  active2026: boolean;
  champCount: number;
  runnerUpCount: number;
  firstSeason: string | null;
  lastSeason: string | null;
  renamed: boolean;
  names: string[];
  batter: HofClubBatter | null;
  pitcher: HofClubPitcher | null;
};

export type HofMeta = {
  version: number;
  generatedAt: string;
  generatedBy?: string;
  title: string;
  basisLabel: string;
  subBasisLabel: string;
  seasonRange: number[];
  seasons: string[];
  excludedSeasons: number[];
  forfeitExcluded: boolean;
  playoffSeasons: string[];
  playoffSeasonRange: number[];
  qualification: {
    batterMinPa: number;
    pitcherMinOuts: number;
    pitcherMinIp: string;
    clubBatterMinPa: number;
    clubPitcherMinOuts: number;
  };
  score: {
    weights: Record<string, number>;
    ggWeight: number;
    titleWeight: number;
    method: string;
  };
  constants: {
    wobaRef: number;
    runsPerWoba: number;
    ebWobaCareerMean: number;
    ebWobaCareerSd: number;
    ebWobaCareerShrinkK: number;
  };
  notes: string[];
};

export type HallOfFameData = {
  meta: HofMeta;
  legends: {
    batters: HofBatterLegend[];
    pitchers: HofPitcherLegend[];
    pools: Record<'batters' | 'pitchers', Record<string, number>>;
  };
  clubs: HofClub[];
};

let cache: Promise<HallOfFameData> | null = null;

export function loadHallOfFame(): Promise<HallOfFameData> {
  if (!cache) {
    const url = dataFileUrl('games/hall_of_fame.json');
    cache = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`hall_of_fame.json request failed: ${res.status}`);
        return res.json() as Promise<HallOfFameData>;
      })
      .catch((err) => {
        cache = null;
        throw err;
      });
  }
  return cache;
}

export function formatRate3(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const fixed = value.toFixed(3);
  return fixed.startsWith('0.') ? fixed.slice(1) : fixed;
}
