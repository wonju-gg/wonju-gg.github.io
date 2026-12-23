import {
  computeBatterComposite,
  computeBatterStats,
  computeBatterTier,
  computePitcherStats,
  matchesLeagueFilter,
  type BatterBaselines
} from '../../domain';
import {
  TIER_RANK,
  scaleBatterRec,
  type LineupBatterRow,
  type LineupPitcherRow,
  type PlayerWithSeasons,
  type SeasonLike
} from './lineupTypes';

/** 팀 타자 로스터: 단일 시즌 또는 최근 2시즌 시간가중(curr ×1.0 + prev ×0.6) 스탯으로 재계산 */
export function buildWeightedRoster({
  summary,
  batters,
  activeYear,
  statWindow,
  leagueFilter,
  batterBaselines
}: {
  summary: any;
  batters: PlayerWithSeasons[];
  activeYear: string;
  statWindow: '2yr' | '1yr';
  leagueFilter: string;
  batterBaselines?: BatterBaselines;
}): LineupBatterRow[] {
    const baseRoster = (summary?.batterRoster || []).map((r: LineupBatterRow) => ({
      ...r,
      currPa: r.stats.pa || 0,
      prevPa: 0,
      rawPa: r.stats.pa || 0,
      rawSb: r.stats.sb || 0,
      isPrevOnly: false,
    }));

    if (activeYear === 'ALL' || statWindow === '1yr' || !summary?.team || batters.length === 0) {
      return baseRoster;
    }

    const prevYear = String(Number(activeYear) - 1);
    const rows: LineupBatterRow[] = [];
    for (const player of batters) {
      const currRecs = player.seasons.filter(
        (s: SeasonLike) => s.team === summary.team && String(s.year) === activeYear && matchesLeagueFilter(s, leagueFilter),
      );
      const prevRecs = player.seasons.filter(
        (s: SeasonLike) => s.team === summary.team && String(s.year) === prevYear && matchesLeagueFilter(s, leagueFilter),
      );
      if (currRecs.length === 0 && prevRecs.length === 0) continue;

      const weightedRecs = [
        ...currRecs.map((r: SeasonLike) => scaleBatterRec(r, 1.0)),
        ...prevRecs.map((r: SeasonLike) => scaleBatterRec(r, 0.6)),
      ];
      const stats = computeBatterStats(weightedRecs, batterBaselines);
      const tier = computeBatterTier(stats, false);
      const comp = computeBatterComposite(stats, false);
      const currPa = currRecs.reduce((s: number, r: SeasonLike) => s + (r.pa || 0), 0);
      const prevPa = prevRecs.reduce((s: number, r: SeasonLike) => s + (r.pa || 0), 0);
      const rawSb =
        currRecs.reduce((s: number, r: SeasonLike) => s + (r.sb || 0), 0) +
        prevRecs.reduce((s: number, r: SeasonLike) => s + (r.sb || 0), 0);

      rows.push({
        player,
        stats,
        tier,
        tierScore: comp.score,
        scout2080: comp.scout2080,
        currPa,
        prevPa,
        rawPa: currPa + prevPa,
        rawSb,
        isPrevOnly: currPa === 0 && prevPa > 0,
      });
    }

    rows.sort(
      (a, b) =>
        (a.isPrevOnly ? 1 : 0) - (b.isPrevOnly ? 1 : 0) ||
        (TIER_RANK[b.tier] || 0) - (TIER_RANK[a.tier] || 0) ||
        (b.tierScore ?? 0) - (a.tierScore ?? 0) ||
        b.stats.ops - a.stats.ops ||
        (b.rawPa ?? 0) - (a.rawPa ?? 0),
    );

    return rows.length > 0 ? rows : baseRoster;
}

/** 팀 투수 로스터: 기록된 투수 로스터 + 야수 로스터(투수 기록 없음) 합치기 */
export function buildPitcherRoster({
  summary,
  pitchers,
  roster,
  activeYear,
  eraBasis,
  leagueFilter
}: {
  summary: any;
  pitchers: PlayerWithSeasons[];
  roster: LineupBatterRow[];
  activeYear: string;
  eraBasis: number;
  leagueFilter: string;
}): LineupPitcherRow[] {
    let recorded: LineupPitcherRow[] = summary?.pitcherRoster || [];
    if (recorded.length === 0 && summary?.team && pitchers.length > 0) {
      const list: LineupPitcherRow[] = [];
      for (const player of pitchers) {
        const recs = (player.seasons || []).filter(
          (s: SeasonLike) =>
            s.team === summary.team &&
            (activeYear === 'ALL' || String(s.year) === activeYear) &&
            matchesLeagueFilter(s, leagueFilter),
        );
        if (recs.length === 0) continue;
        const stats = computePitcherStats(recs, eraBasis);
        if (stats.outs <= 0) continue;
        list.push({ player, stats, tier: 'UNRANKED' });
      }
      list.sort((a, b) => b.stats.outs - a.stats.outs || (a.stats.eraSafe ?? 99) - (b.stats.eraSafe ?? 99));
      recorded = list;
    }

    const recordedIds = new Set<string>();
    const combined = recorded.map((p: LineupPitcherRow) => {
      recordedIds.add(p.player.id);
      return { ...p, hasPitchStats: (p.stats?.outs || 0) > 0 };
    });

    for (const r of roster) {
      if (recordedIds.has(r.player.id)) continue;
      recordedIds.add(r.player.id);
      combined.push({
        player: r.player,
        stats: { outs: 0, so: 0, eraSafe: null },
        tier: 'UNRANKED',
        batterTier: r.tier,
        batterOps: r.stats?.ops ?? null,
        hasPitchStats: false,
      });
    }

    return combined;
}
