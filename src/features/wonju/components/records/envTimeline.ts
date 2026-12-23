import { leagueFamily, type BatterBaselines, type PitcherBaselines } from '../../domain';
import type { MathPriorsData } from '../../math/mathData';

export type EnvTimelineRow = {
  year: string;
  bwR7?: number;
  ysR7?: number;
  bwRoe?: number;
  ysRoe?: number;
  bwWoba?: number;
  ysWoba?: number;
  bwEra?: number;
  ysEra?: number;
};

/** 18시즌 타고투저 · 득점 환경 연대기 — 연도별 북원/영서 7이닝 득점·실책출루율·평균자책 */
export function buildEnvTimeline({
  baselines,
  pitcherBaselines,
  batters,
  pitchers,
  mathPriors
}: {
  baselines: BatterBaselines;
  pitcherBaselines: PitcherBaselines;
  batters: { seasons: { year?: string | number; league?: string; leagueGroupCode?: string }[] }[];
  pitchers: { seasons: { year?: string | number; league?: string; leagueGroupCode?: string; outs?: number; er?: number; officialQualified?: boolean }[] }[];
  mathPriors: MathPriorsData | null;
}): EnvTimelineRow[] {
    const byYear = new Map<string, { year: string; bwR7?: number; ysR7?: number; bwRoe?: number; ysRoe?: number; bwWoba?: number; ysWoba?: number; bwEra?: number; ysEra?: number }>();
    for (const [key, b] of baselines) {
      const [y, fam] = key.split('|');
      if (!y || (fam !== '북원' && fam !== '영서')) continue;
      const cur = byYear.get(y) || { year: y };
      if (fam === '북원') cur.bwWoba = b.lgWoba;
      else cur.ysWoba = b.lgWoba;
      byYear.set(y, cur);
    }
    const pitBuckets = new Map<string, { qualOuts: number; qualEr: number; allOuts: number; allEr: number }>();
    for (const p of pitchers) {
      for (const s of p.seasons || []) {
        if ((s.outs || 0) <= 0) continue;
        const fam = leagueFamily(String(s.league || ''));
        if (fam !== '북원' && fam !== '영서') continue;
        const k = `${s.year}|${fam}`;
        const cur = pitBuckets.get(k) || { qualOuts: 0, qualEr: 0, allOuts: 0, allEr: 0 };
        cur.allOuts += s.outs || 0;
        cur.allEr += s.er || 0;
        if (s.officialQualified === true) {
          cur.qualOuts += s.outs || 0;
          cur.qualEr += s.er || 0;
        }
        pitBuckets.set(k, cur);
      }
    }
    for (const [k, agg] of pitBuckets) {
      const [y, fam] = k.split('|');
      const useOuts = agg.qualOuts > 0 ? agg.qualOuts : agg.allOuts;
      const useEr = agg.qualOuts > 0 ? agg.qualEr : agg.allEr;
      if (useOuts <= 0) continue;
      const era7 = (useEr * 21) / useOuts;
      const cur = byYear.get(y) || { year: y };
      if (fam === '북원') cur.bwEra = era7;
      else cur.ysEra = era7;
      byYear.set(y, cur);
    }

    if (pitBuckets.size === 0) {
      for (const [key, p] of pitcherBaselines) {
        const [y, grp] = key.split('|');
        const fam = grp === '37' || grp === '북원' ? '북원' : grp === '38' || grp === '영서' ? '영서' : null;
        if (!y || !fam) continue;
        const cur = byYear.get(y) || { year: y };
        if (fam === '북원') cur.bwEra = p.avgEra7;
        else cur.ysEra = p.avgEra7;
        byYear.set(y, cur);
      }
    }

    if (mathPriors?.markov) {
      const bwCodes = new Set<string>();
      const ysCodes = new Set<string>();
      for (const p of batters) {
        for (const s of p.seasons) {
          if (!s.leagueGroupCode) continue;
          if (String(s.league || '').includes('북원')) bwCodes.add(`${s.year}|${s.leagueGroupCode}`);
          if (String(s.league || '').includes('영서')) ysCodes.add(`${s.year}|${s.leagueGroupCode}`);
        }
      }
      for (const p of pitchers) {
        for (const s of p.seasons) {
          if (!s.leagueGroupCode) continue;
          if (String(s.league || '').includes('북원')) bwCodes.add(`${s.year}|${s.leagueGroupCode}`);
          if (String(s.league || '').includes('영서')) ysCodes.add(`${s.year}|${s.leagueGroupCode}`);
        }
      }
      for (const [k, m] of Object.entries(mathPriors.markov)) {
        const [y, code] = k.split('|');
        const cur = byYear.get(y) || { year: y };
        const isBw = bwCodes.has(k) || code === '37';
        const isYs = ysCodes.has(k) || code === '38';
        if (isBw && !cur.bwR7) {
          cur.bwR7 = m.actualR7;
          cur.bwRoe = m.pRoe;
        } else if (isYs && !cur.ysR7) {
          cur.ysR7 = m.actualR7;
          cur.ysRoe = m.pRoe;
        }
        byYear.set(y, cur);
      }
    }
    return [...byYear.values()].sort((a, b) => Number(b.year) - Number(a.year));
}
