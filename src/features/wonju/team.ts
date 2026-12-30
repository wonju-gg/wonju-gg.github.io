import {
  TIER_LIST,
  computeBatterComposite,
  computeBatterStats,
  computeBatterTier,
  computePitcherComposite,
  computePitcherStats,
  computePitcherTier,
  matchesLeagueFilter,
  type BatterBaselines,
  type PitcherBaselines
} from './domain';
import {
  isSmallSampleBatter,
  isSmallSamplePitcher,
  pickRepresentativeBatter,
  pickRepresentativePitcher
} from './teamAnalysis';

export function getTeamYears(batters: any[], pitchers: any[]): string[] {
  const years = new Set<string>();
  for (const p of batters) for (const s of p.seasons) years.add(String(s.year));
  for (const p of pitchers) for (const s of p.seasons) years.add(String(s.year));
  return [...years].sort((a, b) => Number(b) - Number(a));
}

export interface YearLeagueAvailability {
  north: boolean;
  west: boolean;
}

/**
 * 선택한 연도에 실제 기록이 존재하는 리그(북원/영서) 여부.
 * 예) 2008~2011년은 영서리그 기록이 없어 west=false.
 */
export function getYearLeagues(batters: any[], pitchers: any[], year: string): YearLeagueAvailability {
  if (year === 'ALL') return { north: true, west: true };
  let north = false;
  let west = false;
  const scan = (players: any[]) => {
    for (const p of players) {
      for (const s of p.seasons || []) {
        if (String(s.year) !== year) continue;
        if (!north && matchesLeagueFilter(s, '북원리그')) north = true;
        if (!west && matchesLeagueFilter(s, '영서리그')) west = true;
        if (north && west) return;
      }
    }
  };
  scan(batters);
  if (!(north && west)) scan(pitchers);
  return { north, west };
}

export function getTeamDirectory(
  batters: any[],
  pitchers: any[],
  year: string,
  leagueFilter = '전체 리그'
): { team: string; league: string; players: number }[] {
  const map = new Map<string, { league: string; ids: Set<string>; pa: number }>();
  const add = (p: any, weightKey: 'pa' | 'outs') => {
    for (const s of p.seasons) {
      if (year !== 'ALL' && String(s.year) !== year) continue;
      if (!matchesLeagueFilter(s, leagueFilter)) continue;
      const t = String(s.team || '').trim();
      if (!t) continue;
      const cur = map.get(t) || { league: s.league || '', ids: new Set<string>(), pa: 0 };
      cur.ids.add(p.id);
      cur.pa += Number(s[weightKey] || 0);
      if (!cur.league && s.league) cur.league = s.league;
      map.set(t, cur);
    }
  };
  for (const p of batters) add(p, 'pa');
  for (const p of pitchers) add(p, 'outs');

  return [...map.entries()]
    .map(([team, info]) => ({ team, league: info.league, players: info.ids.size }))
    .sort((a, b) => a.team.localeCompare(b.team, 'ko'));
}

export function buildTeamSummary(params: {
  batters: any[];
  pitchers: any[];
  batterBaselines: BatterBaselines;
  pitcherBaselines: PitcherBaselines;
  team: string;
  year: string;
  eraBasis: number;
  leagueFilter?: string;
}) {
  const { batters, pitchers, batterBaselines, pitcherBaselines, team, year, eraBasis, leagueFilter = '전체 리그' } = params;
  const isCareer = year === 'ALL';

  const allBatterRecords: any[] = [];
  const batterRoster: any[] = [];
  for (const player of batters) {
    const recs = player.seasons.filter(
      (s: any) => s.team === team && (isCareer || String(s.year) === year) && matchesLeagueFilter(s, leagueFilter)
    );
    if (recs.length === 0) continue;
    allBatterRecords.push(...recs);
    const stats = computeBatterStats(recs, batterBaselines);
    const comp = computeBatterComposite(stats, isCareer);
    const tier = computeBatterTier(stats, isCareer, comp.score);
    batterRoster.push({
      player,
      stats,
      tier,
      tierScore: comp.score,
      scout2080: comp.scout2080
    });
  }
  const tierRank: Record<string, number> = {
    'S+': 8,
    S: 7,
    'A+': 6,
    A: 5,
    'B+': 4,
    B: 3,
    C: 2,
    UNRANKED: 1
  };

  // 티어순: 소표본(10타석 미만)은 티어·점수와 무관하게 뒤로 — 대표 선정 전에 같은 가드를 적용한다.
  // · 소표본끼리는 타석 많은 순 → OPS → 점수 순.
  batterRoster.sort((a, b) => {
    const sa = isSmallSampleBatter(a) ? 1 : 0;
    const sb = isSmallSampleBatter(b) ? 1 : 0;
    if (sa !== sb) return sa - sb;
    if (sa === 1) return b.stats.pa - a.stats.pa || b.stats.ops - a.stats.ops || b.tierScore - a.tierScore;
    return (
      (tierRank[b.tier] || 0) - (tierRank[a.tier] || 0) ||
      b.tierScore - a.tierScore ||
      b.stats.ops - a.stats.ops ||
      b.stats.pa - a.stats.pa
    );
  });

  const allPitcherRecords: any[] = [];
  const pitcherRoster: any[] = [];
  for (const player of pitchers) {
    const recs = player.seasons.filter(
      (s: any) => s.team === team && (isCareer || String(s.year) === year) && matchesLeagueFilter(s, leagueFilter)
    );
    if (recs.length === 0) continue;
    allPitcherRecords.push(...recs);
    const stats = computePitcherStats(recs, eraBasis, pitcherBaselines);
    const comp = computePitcherComposite(stats, isCareer, eraBasis);
    const tier = computePitcherTier(stats, isCareer, eraBasis, comp.score);
    pitcherRoster.push({
      player,
      stats,
      tier,
      tierScore: comp.score,
      scout2080: comp.scout2080
    });
  }
  // 티어순: 소표본(3.0이닝 = 9아웃 미만)은 뒤로 — 0.1이닝 ERA 210 투수가 신뢰도 보정 수렴으로 1위가 되지 않게.
  // · 소표본끼리는 아웃 많은 순 → ERA → 점수 순.
  pitcherRoster.sort((a, b) => {
    const sa = isSmallSamplePitcher(a) ? 1 : 0;
    const sb = isSmallSamplePitcher(b) ? 1 : 0;
    if (sa !== sb) return sa - sb;
    if (sa === 1) {
      return (
        b.stats.outs - a.stats.outs ||
        (a.stats.eraSafe ?? 999) - (b.stats.eraSafe ?? 999) ||
        b.tierScore - a.tierScore
      );
    }
    return (
      (tierRank[b.tier] || 0) - (tierRank[a.tier] || 0) ||
      b.tierScore - a.tierScore ||
      (a.stats.eraSafe ?? 999) - (b.stats.eraSafe ?? 999) ||
      b.stats.outs - a.stats.outs
    );
  });

  const teamBatting = computeBatterStats(allBatterRecords, batterBaselines);
  const teamPitching = computePitcherStats(allPitcherRecords, eraBasis, pitcherBaselines);

  const counts: Record<string, number> = Object.fromEntries(TIER_LIST.map((t) => [t, 0]));
  for (const r of [...batterRoster, ...pitcherRoster]) {
    if (r.tier in counts) counts[r.tier] += 1;
  }
  const tierTotal = Math.max(
    1,
    TIER_LIST.reduce((s, t) => s + (counts[t] || 0), 0)
  );

  const sampleRec = allBatterRecords[0] || allPitcherRecords[0];
  // 대표 타자·투수 — 소표본(타자 10타석 미만 / 투수 9아웃 미만)은 후순위, 그 안에서 규정 → 티어순.
  const topBatter = pickRepresentativeBatter(batterRoster);
  const topPitcher = pickRepresentativePitcher(pitcherRoster);

  return {
    team,
    year,
    league: sampleRec?.league || '원주 리그',
    leagueGroupCode: sampleRec?.leagueGroupCode || '',
    teamGames: sampleRec?.teamGames ?? null,
    teamBatting,
    teamPitching,
    batterRoster,
    pitcherRoster,
    tierDistribution: { counts, total: tierTotal },
    topBatter,
    topPitcher
  };
}


export type TeamLeaderboardRow = {
  team: string;
  league: string;
  leagueGroupCode: string;
  batterCount: number;
  pitcherCount: number;
  teamOps: number;
  teamAvg: number;
  wrcPlus: number | null;
  teamEra: number | null;
  teamWhip: number | null;
  highTierCount: number;
  // 현역 전력분석(2026-12-29) — 같은 리그 평균 대비 강점·약점 비교용 추가 지표
  teamObp: number;
  teamSlg: number;
  teamIso: number | null;
  teamBbRate: number | null;
  teamKRate: number | null;
  teamFip: number | null;
  teamKbb: number | null;
  teamK7: number | null;
  teamBb7: number | null;
  teamR: number;
  teamRa: number;
  teamGames: number | null;
  teamRpg: number | null;
  teamRapg: number | null;
};

export function buildTeamLeaderboard(params: {
  batters: any[];
  pitchers: any[];
  batterBaselines: BatterBaselines;
  pitcherBaselines: PitcherBaselines;
  year: string;
  eraBasis: number;
  leagueFilter?: string;
}): TeamLeaderboardRow[] {
  const { batters, pitchers, batterBaselines, pitcherBaselines, year, eraBasis, leagueFilter = '전체 리그' } = params;
  const isCareer = year === 'ALL';

  const byTeam = new Map<
    string,
    {
      league: string;
      leagueGroupCode: string;
      bRecs: any[];
      pRecs: any[];
      bIds: Set<string>;
      pIds: Set<string>;
      highTierIds: Set<string>;
    }
  >();

  const ensure = (team: string, s: any) => {
    let cur = byTeam.get(team);
    if (!cur) {
      cur = {
        league: s.league || '',
        leagueGroupCode: s.leagueGroupCode || '',
        bRecs: [],
        pRecs: [],
        bIds: new Set(),
        pIds: new Set(),
        highTierIds: new Set()
      };
      byTeam.set(team, cur);
    }
    return cur;
  };

  for (const player of batters) {
    const grouped = new Map<string, any[]>();
    for (const s of player.seasons) {
      if (!isCareer && String(s.year) !== year) continue;
      if (!matchesLeagueFilter(s, leagueFilter)) continue;
      if (!s.team) continue;
      const arr = grouped.get(s.team);
      if (arr) arr.push(s);
      else grouped.set(s.team, [s]);
    }
    for (const [team, recs] of grouped) {
      const entry = ensure(team, recs[0]);
      entry.bRecs.push(...recs);
      entry.bIds.add(player.id);
      const st = computeBatterStats(recs, batterBaselines);
      const t = computeBatterTier(st, isCareer);
      if (t === 'S+' || t === 'S') entry.highTierIds.add(`B:${player.id}`);
    }
  }

  for (const player of pitchers) {
    const grouped = new Map<string, any[]>();
    for (const s of player.seasons) {
      if (!isCareer && String(s.year) !== year) continue;
      if (!matchesLeagueFilter(s, leagueFilter)) continue;
      if (!s.team) continue;
      const arr = grouped.get(s.team);
      if (arr) arr.push(s);
      else grouped.set(s.team, [s]);
    }
    for (const [team, recs] of grouped) {
      const entry = ensure(team, recs[0]);
      entry.pRecs.push(...recs);
      entry.pIds.add(player.id);
      const st = computePitcherStats(recs, eraBasis, pitcherBaselines);
      const t = computePitcherTier(st, isCareer, eraBasis);
      if (t === 'S+' || t === 'S') entry.highTierIds.add(`P:${player.id}`);
    }
  }

  return [...byTeam.entries()].map(([team, info]) => {
    const bStats = computeBatterStats(info.bRecs, batterBaselines);
    const pStats = computePitcherStats(info.pRecs, eraBasis, pitcherBaselines);
    // 팀 경기 수(몰수 제외) — 시즌 단일 조회 때만 의미가 있어 통산(ALL)은 null
    const gamesRec = !isCareer
      ? info.bRecs.find((r) => r.teamGames != null) || info.pRecs.find((r) => r.teamGames != null)
      : null;
    const teamGames = gamesRec && Number(gamesRec.teamGames) > 0 ? Number(gamesRec.teamGames) : null;
    return {
      team,
      league: info.league,
      leagueGroupCode: info.leagueGroupCode,
      batterCount: info.bIds.size,
      pitcherCount: info.pIds.size,
      teamOps: bStats.ops,
      teamAvg: bStats.avg,
      wrcPlus: bStats.wrcPlus,
      teamEra: pStats.eraSafe,
      teamWhip: pStats.whipSafe,
      highTierCount: info.highTierIds.size,
      teamObp: bStats.obp,
      teamSlg: bStats.slg,
      teamIso: bStats.isop,
      teamBbRate: bStats.pa > 0 ? bStats.bb / bStats.pa : null,
      teamKRate: bStats.pa > 0 ? bStats.so / bStats.pa : null,
      teamFip: pStats.fip,
      teamKbb: pStats.kbbSafe,
      teamK7: pStats.k7,
      teamBb7: pStats.outs > 0 ? (pStats.bb * 21) / pStats.outs : null,
      teamR: bStats.r,
      teamRa: pStats.r,
      teamGames,
      teamRpg: teamGames ? bStats.r / teamGames : null,
      teamRapg: teamGames ? pStats.r / teamGames : null
    };
  });
}
