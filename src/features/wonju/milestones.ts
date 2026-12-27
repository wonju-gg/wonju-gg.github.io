import MILESTONE_RULES from '../../../config/milestone-rules.json';
import { leagueFamily } from './domain';

export type MilestoneProgress = {
  key: string;
  label: string;
  unit: string;
  current: number;
  currentDisplay: string;
  nextTarget: number | null;
  remaining: number | null;
  remainingDisplay: string | null;
  pct: number;
  achievedTargets: number[];
  highestAchieved: number | null;
};

export type PlayerBadge = {
  id: string;
  label: string;
  desc: string;
  tone: 'amber' | 'rose' | 'emerald' | 'sky' | 'violet' | 'cyan';
};

export type UpcomingMilestoneEntry = {
  playerId: string;
  playerName: string;
  type: 'BATTER' | 'PITCHER';
  team: string;
  family: '북원' | '영서';
  league: string;
  milestoneLabel: string;
  target: number;
  unit: string;
  currentDisplay: string;
  remainingDisplay: string;
  remainingNumeric: number;
  pct: number;
};

type MilestoneDef = {
  key: string;
  label: string;
  unit: string;
  targets: number[];
  maxRemainForTicker: number;
};

export function computePlayerMilestones(
  type: 'BATTER' | 'PITCHER',
  seasons: any[]
): {
  upcoming: MilestoneProgress[];
  achievedCount: number;
  all: MilestoneProgress[];
  summaryText: string | null;
} {
  if (!seasons || seasons.length === 0) {
    return { upcoming: [], achievedCount: 0, all: [], summaryText: null };
  }

  const totals: Record<string, number> = {
    g: 0,
    h: 0,
    hr: 0,
    hrOtf: 0,
    rbi: 0,
    r: 0,
    sb: 0,
    outs: 0,
    so: 0,
    w: 0,
    sv: 0,
  };

  for (const s of seasons) {
    totals.g += Number(s.g) || 0;
    if (type === 'BATTER') {
      totals.h += Number(s.h) || 0;
      totals.hr += Number(s.hr) || 0;
      totals.hrOtf += Number(s.hrOtf) || 0;
      totals.rbi += Number(s.rbi) || 0;
      totals.r += Number(s.r) || 0;
      totals.sb += Number(s.sb) || 0;
    } else {
      totals.outs += Number(s.outs) || 0;
      totals.so += Number(s.so) || 0;
      totals.w += Number(s.w) || 0;
      totals.sv += Number(s.sv) || 0;
    }
  }

  const defs: MilestoneDef[] =
    type === 'BATTER' ? MILESTONE_RULES.batter.milestones : MILESTONE_RULES.pitcher.milestones;

  const all: MilestoneProgress[] = [];
  let achievedCount = 0;

  for (const def of defs) {
    const isInnings = def.key === 'innings';
    const current = isInnings ? totals.outs / 3 : totals[def.key] || 0;
    const currentDisplay = isInnings
      ? `${Math.floor(totals.outs / 3)}.${totals.outs % 3}`
      : `${Math.round(current)}`;

    const achievedTargets = def.targets.filter((t) =>
      isInnings ? totals.outs >= t * 3 : current >= t
    );
    achievedCount += achievedTargets.length;
    const highestAchieved =
      achievedTargets.length > 0 ? achievedTargets[achievedTargets.length - 1] : null;

    const nextTarget =
      def.targets.find((t) => (isInnings ? totals.outs < t * 3 : current < t)) ?? null;

    let remaining: number | null = null;
    let remainingDisplay: string | null = null;
    let pct = 100;

    if (nextTarget != null) {
      if (isInnings) {
        const remOuts = Math.max(0, nextTarget * 3 - totals.outs);
        remaining = remOuts / 3;
        remainingDisplay = `${Math.floor(remOuts / 3)}.${remOuts % 3}${def.unit}`;
        pct = Math.min(99, Math.max(0, Math.round((totals.outs / (nextTarget * 3)) * 100)));
      } else {
        remaining = Math.max(0, nextTarget - current);
        remainingDisplay = `${remaining}${def.unit}`;
        pct = Math.min(99, Math.max(0, Math.round((current / nextTarget) * 100)));
      }
    }

    all.push({
      key: def.key,
      label: def.label,
      unit: def.unit,
      current,
      currentDisplay,
      nextTarget,
      remaining,
      remainingDisplay,
      pct,
      achievedTargets,
      highestAchieved,
    });
  }

  const upcoming = all
    .filter((m) => m.nextTarget != null && m.current > 0)
    .sort((a, b) => b.pct - a.pct || (a.remaining ?? 999) - (b.remaining ?? 999));

  const top = upcoming[0];
  const summaryText = top && top.nextTarget != null && top.remainingDisplay
    ? `${top.label} ${top.nextTarget}${top.unit}까지 ${top.remainingDisplay} 남음 (${top.pct}%)`
    : null;

  return { upcoming, achievedCount, all, summaryText };
}

export function computePlayerBadges({
  playerId,
  type,
  seasons,
  batters = [],
  pitchers = [],
  mvpCount = 0,
  isTwoWayMeta = false,
}: {
  playerId: string;
  type: 'BATTER' | 'PITCHER';
  seasons: any[];
  batters?: any[];
  pitchers?: any[];
  mvpCount?: number;
  isTwoWayMeta?: boolean;
}): PlayerBadge[] {
  if (!seasons || seasons.length === 0) return [];
  const badges: PlayerBadge[] = [];

  const uniqueYears = new Set(seasons.map((s) => String(s.year)));
  const families = new Set(seasons.map((s) => leagueFamily(s.league || '')));
  const teamYears = new Map<string, Set<string>>();
  let sumHrOtf = 0;
  let sumHrG = 0;
  let hasEraEligible = false;

  for (const s of seasons) {
    const team = s.team || '';
    if (team && team !== '팀 정보 없음') {
      if (!teamYears.has(team)) teamYears.set(team, new Set());
      teamYears.get(team)!.add(String(s.year));
    }
    if ((Number(s.hrOtf) || 0) > 0) sumHrOtf += Number(s.hrOtf) || 0;
    if ((Number(s.hrG) || 0) > 0) sumHrG += Number(s.hrG) || 0;
    if (s.era_eligible === true) hasEraEligible = true;
  }

  let maxClubSeasons = 0;
  let maxClubName = '';
  for (const [team, yrs] of teamYears) {
    if (yrs.size > maxClubSeasons) {
      maxClubSeasons = yrs.size;
      maxClubName = team;
    }
  }

  // Cross-check batter/pitcher records for two-way qualification
  const pairedBat =
    type === 'BATTER' ? seasons : batters.find((b) => b.id === playerId)?.seasons || [];
  const pairedPit =
    type === 'PITCHER' ? seasons : pitchers.find((p) => p.id === playerId)?.seasons || [];

  const hasTwoWaySeason = (() => {
    if (pairedBat.length === 0 || pairedPit.length === 0) return isTwoWayMeta;
    const batByYr = new Map<string, { pa: number; qual: boolean }>();
    for (const b of pairedBat) {
      const y = String(b.year);
      const cur = batByYr.get(y) || { pa: 0, qual: false };
      cur.pa += Number(b.pa) || 0;
      if (b.officialQualified) cur.qual = true;
      batByYr.set(y, cur);
    }
    const pitByYr = new Map<string, { outs: number; qual: boolean }>();
    for (const p of pairedPit) {
      const y = String(p.year);
      const cur = pitByYr.get(y) || { outs: 0, qual: false };
      cur.outs += Number(p.outs) || 0;
      if (p.officialQualified) cur.qual = true;
      pitByYr.set(y, cur);
    }
    for (const [yr, bInfo] of batByYr) {
      const pInfo = pitByYr.get(yr);
      if (!pInfo) continue;
      if ((bInfo.qual && pInfo.qual) || (bInfo.pa >= 25 && pInfo.outs >= 30)) {
        return true;
      }
    }
    return isTwoWayMeta;
  })();

  if (sumHrOtf > 0) {
    badges.push({
      id: 'hr_otf',
      label: `장외 거포 (${sumHrOtf})`,
      desc: '박스스코어 집계 시즌 기준 담장을 넘긴 장외홈런 공식 기록 보유',
      tone: 'rose',
    });
  }

  if (sumHrG > 0) {
    badges.push({
      id: 'hr_g',
      label: `G홈런 헌터 (${sumHrG})`,
      desc: '박스스코어 집계 시즌 기준 그라운드홈런(G홈런) 공식 기록 보유',
      tone: 'emerald',
    });
  }

  if (hasEraEligible || (type === 'PITCHER' && pairedPit.some((p: any) => p.era_eligible === true))) {
    badges.push({
      id: 'iron_arm',
      label: '철완 · 규정이닝 달성',
      desc: '정규리그 규정이닝 및 리그 정식경기 1/2 이상 등판 요건을 채운 시즌 보유 — 방어율상은 이 요건을 채운 투수 중 정규리그 평균자책 1위',
      tone: 'amber',
    });
  }

  if (hasTwoWaySeason) {
    badges.push({
      id: 'two_way',
      label: '이도류',
      desc: '단일 시즌에서 투수와 타자 기록을 모두 주력급으로 소화한 겸업 선수',
      tone: 'violet',
    });
  }

  if (maxClubSeasons >= MILESTONE_RULES.badges.oneClubMinSeasons) {
    badges.push({
      id: 'one_club',
      label: `원클럽맨 ${maxClubSeasons}시즌`,
      desc: `${maxClubName} 소속으로 ${maxClubSeasons}개 시즌 출전`,
      tone: 'sky',
    });
  }

  if (uniqueYears.size >= MILESTONE_RULES.badges.ironSeasonMinYears) {
    badges.push({
      id: 'ten_years',
      label: `${uniqueYears.size}시즌 개근`,
      desc: `원주시 리그 ${uniqueYears.size}개 시즌 이상 꾸준한 출전`,
      tone: 'cyan',
    });
  }

  if (families.has('북원') && families.has('영서')) {
    badges.push({
      id: 'both_leagues',
      label: '양대리그 경험',
      desc: '북원(2부)과 영서(3부) 리그 모두 출전 기록 보유',
      tone: 'sky',
    });
  }

  if (mvpCount > 0) {
    badges.push({
      id: 'box_mvp',
      label: `경기 MVP ${mvpCount}회`,
      desc: `박스스코어 공식 경기 MVP ${mvpCount}회 선정`,
      tone: 'amber',
    });
  }

  return badges;
}

export function buildUpcomingMilestonesBoard(
  batters: any[],
  pitchers: any[],
  latestYear: number,
  /** 현재 보고 있는 포지션(타자/투수) — 지정하면 그 포지션의 마일스톤만 모은다. */
  onlyType?: 'BATTER' | 'PITCHER'
): { 북원: UpcomingMilestoneEntry[]; 영서: UpcomingMilestoneEntry[] } {
  const activeMinYear = latestYear - Math.max(0, (MILESTONE_RULES.activeCutoffSeasons || 2) - 1);
  const result: { 북원: UpcomingMilestoneEntry[]; 영서: UpcomingMilestoneEntry[] } = {
    북원: [],
    영서: [],
  };

  const scanPool = (pool: any[], type: 'BATTER' | 'PITCHER') => {
    const defs: MilestoneDef[] =
      type === 'BATTER' ? MILESTONE_RULES.batter.milestones : MILESTONE_RULES.pitcher.milestones;
    const defByKey = new Map(defs.map((d) => [d.key, d]));

    for (const player of pool) {
      if (!player?.seasons || player.seasons.length === 0) continue;
      const latestSeason = player.seasons[0];
      const latestYrNum = Number(latestSeason.year);
      if (!Number.isFinite(latestYrNum) || latestYrNum < activeMinYear) continue;

      const fam = leagueFamily(latestSeason.league || '');
      if (fam !== '북원' && fam !== '영서') continue;

      const { upcoming } = computePlayerMilestones(type, player.seasons);
      for (const m of upcoming) {
        if (m.nextTarget == null || m.remaining == null || !m.remainingDisplay) continue;
        const def = defByKey.get(m.key);
        const maxGap = def?.maxRemainForTicker ?? 10;
        if (m.pct < 65 || m.remaining > maxGap) continue;

        result[fam].push({
          playerId: player.id,
          playerName: player.name,
          type,
          team: latestSeason.team || '소속 미상',
          family: fam,
          league: latestSeason.league || `${fam}리그`,
          milestoneLabel: m.label,
          target: m.nextTarget,
          unit: m.unit,
          currentDisplay: m.currentDisplay,
          remainingDisplay: m.remainingDisplay,
          remainingNumeric: m.remaining,
          pct: m.pct,
        });
      }
    }
  };

  if (!onlyType || onlyType === 'BATTER') scanPool(batters, 'BATTER');
  if (!onlyType || onlyType === 'PITCHER') scanPool(pitchers, 'PITCHER');

  for (const fam of ['북원', '영서'] as const) {
    result[fam].sort(
      (a, b) => b.pct - a.pct || a.remainingNumeric - b.remainingNumeric || b.target - a.target
    );
    // Deduplicate same player+type keeping closest milestone
    const seen = new Set<string>();
    result[fam] = result[fam].filter((item) => {
      const k = `${item.playerId}|${item.type}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 6);
  }

  return result;
}
