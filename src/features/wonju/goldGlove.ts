// ============================================================================
// 골든글러브 데이터 로더·타입·헬퍼
//   public/data/games/gold_glove.json (리그별 시즌×포지션 GG-Score TOP 3) 은
//   탭 진입 시점에만 지연 로드한다(홈 초기 로드 X).
// ============================================================================

export type GoldGloveLeagueId = 'bukwon' | 'yeongseo';

export type GoldGloveCandidate = {
  id: string;
  n: string; // 선수명
  t: string; // 소속팀
  gg: number; // GG-Score 0~100
  off: number; // 공격(타자) / 투구(P) 점수 0~100
  def: number; // 수비 점수 0~100 (DH는 0)
  // 타자 기록
  avg?: number;
  ops?: number;
  hr?: number;
  rbi?: number;
  sb?: number;
  pa?: number;
  g?: number;
  // 투수 기록
  era?: number;
  fip?: number;
  w?: number;
  so?: number;
  ip?: string;
  outs?: number;
  kbb?: number;
  // 수비(추정)
  e: number; // 추정 실책
  ch: number; // 타구 기회
  st: number; // 해당 포지션 선발 출전 수
};

export type GoldGloveSeason = {
  games: number;
  teams: number;
  batters: number;
  pitchers: number;
  qualifiedBatters: number;
  qualifiedPitchers: number;
  divisions: string[];
  pos: Record<string, GoldGloveCandidate[]>;
};

export type GoldGloveLeague = {
  id: GoldGloveLeagueId;
  name: string;
  division: string;
  groupCode: string;
  seasons: Record<string, GoldGloveSeason>;
};

export type GoldGloveMeta = {
  version: number;
  generatedAt: string;
  seasons: string[];
  positions: string[];
  leagues: { id: GoldGloveLeagueId; name: string; division: string; groupCode: string }[];
  weights: Record<string, { off: number; def: number }>;
  rules: {
    authority: string;
    revision: string;
    qualifiedMultiplier: number;
    eraMinAppearanceRatio: number;
    defaultEraInnings: number;
    excludedSeasons: number[];
    proExclusionApplicable: boolean;
    proExclusionNote: string;
    otherLeagueNote: string;
    tieBreakers: Record<string, string[]>;
  };
  params: {
    off: { cPooled: number; kOff: Record<string, number>; tau: Record<string, number>; scale: number };
    def: {
      kPos: Record<string, number>;
      kPosMle: Record<string, number>;
      kPosMin: number;
      kPosMax: number;
      rPerE: Record<GoldGloveLeagueId, { pooled: number; seasons: Record<string, number> }>;
      scale: number;
    };
    pit: {
      kEra: number;
      kFip: number;
      kKbb: number;
      cEra: number;
      cFip: number;
      cKbb: number;
      scale: number;
      componentWeights: Record<string, number>;
    };
    minStarts: Record<string, number>;
    topN: number;
  };
};

export type GoldGloveData = {
  meta: GoldGloveMeta;
  leagues: Record<GoldGloveLeagueId, GoldGloveLeague>;
};

export const GG_POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'] as const;

export const POSITION_META: Record<string, { label: string; full: string; short: string }> = {
  P: { label: 'P', full: '투수', short: '투' },
  C: { label: 'C', full: '포수', short: '포' },
  '1B': { label: '1B', full: '1루수', short: '1루' },
  '2B': { label: '2B', full: '2루수', short: '2루' },
  '3B': { label: '3B', full: '3루수', short: '3루' },
  SS: { label: 'SS', full: '유격수', short: '유' },
  LF: { label: 'LF', full: '좌익수', short: '좌' },
  CF: { label: 'CF', full: '중견수', short: '중' },
  RF: { label: 'RF', full: '우익수', short: '우' },
  DH: { label: 'DH', full: '지명타자', short: '지' }
};

/** 포지션별 공·수 가중치(백분율 %) — meta.weights 와 동일 순서·라벨 */
export const POSITION_WEIGHT_ROWS: { key: string; label: string; off: number; def: number }[] = [
  { key: 'DH', label: 'DH 지명타자', off: 100, def: 0 },
  { key: 'OF1B', label: '1B · LF · CF · RF', off: 70, def: 30 },
  { key: 'INFC', label: 'C · 2B · 3B · SS', off: 60, def: 40 },
  { key: 'P', label: 'P 투수', off: 85, def: 15 }
];

export const GG_LEAGUE_TABS: { id: GoldGloveLeagueId; name: string; division: string; emoji: string }[] = [
  { id: 'bukwon', name: '북원리그', division: '2부', emoji: '🏆' },
  { id: 'yeongseo', name: '영서리그', division: '3부', emoji: '🥈' }
];

let cache: Promise<GoldGloveData> | null = null;

export function loadGoldGlove(): Promise<GoldGloveData> {
  if (!cache) {
    const url = `${import.meta.env.BASE_URL}data/games/gold_glove.json?v=${__BUILD_CACHE_TAG__}`;
    cache = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`gold_glove.json request failed: ${res.status}`);
        return res.json() as Promise<GoldGloveData>;
      })
      .catch((err) => {
        cache = null;
        throw err;
      });
  }
  return cache;
}

export function isPitcherPosition(pos: string): boolean {
  return pos === 'P';
}

export function playerTypeForPosition(pos: string): 'BATTER' | 'PITCHER' {
  return isPitcherPosition(pos) ? 'PITCHER' : 'BATTER';
}

export type CareerWinTitle = { year: string; pos: string };

export type CareerWin = {
  id: string;
  name: string;
  team: string;
  count: number;
  titles: CareerWinTitle[];
  lastYear: string;
};

/** 선택 리그 기준 역대 수상자(1위) 집계 — 선수 ID 기준(동명이인 분리) */
export function buildCareerWins(league: GoldGloveLeague): {
  byId: Record<string, CareerWin>;
  leaders: CareerWin[];
} {
  const byId: Record<string, CareerWin> = {};
  for (const [year, season] of Object.entries(league.seasons)) {
    for (const pos of GG_POSITIONS) {
      const winner = season.pos[pos]?.[0];
      if (!winner) continue;
      const cur =
        byId[winner.id] ||
        ({ id: winner.id, name: winner.n, team: winner.t, count: 0, titles: [], lastYear: year } as CareerWin);
      cur.count += 1;
      cur.titles.push({ year, pos });
      cur.team = winner.t;
      if (Number(year) > Number(cur.lastYear)) cur.lastYear = year;
      byId[winner.id] = cur;
    }
  }
  const leaders = Object.values(byId).sort(
    (a, b) => b.count - a.count || Number(b.lastYear) - Number(a.lastYear) || a.name.localeCompare(b.name, 'ko')
  );
  for (const l of leaders) {
    l.titles.sort((a, b) => Number(b.year) - Number(a.year) || GG_POSITIONS.indexOf(a.pos as any) - GG_POSITIONS.indexOf(b.pos as any));
  }
  return { byId, leaders };
}

export type SeasonTeamSummary = {
  awardPositions: number;
  teamCounts: { team: string; count: number }[];
  topTeam: { team: string; count: number } | null;
};

export function buildSeasonTeamSummary(season: GoldGloveSeason): SeasonTeamSummary {
  const counts = new Map<string, number>();
  let awardPositions = 0;
  for (const pos of GG_POSITIONS) {
    const winner = season.pos[pos]?.[0];
    if (!winner) continue;
    awardPositions += 1;
    counts.set(winner.t, (counts.get(winner.t) || 0) + 1);
  }
  const teamCounts = [...counts.entries()]
    .map(([team, count]) => ({ team, count }))
    .sort((a, b) => b.count - a.count || a.team.localeCompare(b.team, 'ko'));
  return { awardPositions, teamCounts, topTeam: teamCounts[0] || null };
}

/** 해당 리그에서 기록이 있는 시즌(내림차순) */
export function leagueSeasonYears(league: GoldGloveLeague): string[] {
  return Object.keys(league.seasons).sort((a, b) => Number(b) - Number(a));
}
