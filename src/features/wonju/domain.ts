import LEAGUE_RULES from '../../../config/league-rules.json';
import SABER_RULES from '../../../config/saber-rules.json';
import TIER_RULES from '../../../config/tier-rules.json';

export function groupBatterSeasons(records: any[]) {
  const playersById = new Map<string, any>();
  const statFields = ['g', 'pa', 'ab', 'h', 'd2', 'd3', 'hr', 'rbi', 'r', 'bb', 'hbp', 'so', 'sb', 'sf', 'sh', 'cs', 'ibb', 'gdp'];

  for (const record of records) {
    if (!record.player_id || record.season == null) continue;

    let player = playersById.get(record.player_id);
    if (!player) {
      player = {
        id: record.player_id,
        name: record.name || '이름 미상',
        backNumber: record.back_number ?? null,
        type: 'BATTER',
        position: '타자',
        batsThrows: '원주시 사회인야구 기록',
        seasons: []
      };
      playersById.set(record.player_id, player);
    }

    player.seasons.push({
      year: String(record.season),
      name: record.name || player.name,
      team: record.team || record.club_id || '팀 정보 없음',
      league: record.league_name || '리그 정보 없음',
      leagueGroupCode: record.league_group_code || '',
      backNumber: record.back_number ?? null,
      teamGames: record.team_games ?? null,
      requiredPa: record.qualification?.required_pa ?? null,
      officialQualified: record.qualification?.qualified ?? null,
      ...Object.fromEntries(statFields.map((field) => [field, Number(record[field]) || 0]))
    });
  }

  return [...playersById.values()].map((player) => {
    const sorted = player.seasons.sort((a: any, b: any) => Number(b.year) - Number(a.year));
    const latestWithNum = sorted.find((s: any) => s.backNumber != null);
    return {
      ...player,
      name: sorted[0]?.name || player.name,
      backNumber: latestWithNum?.backNumber ?? player.backNumber,
      seasons: sorted
    };
  });
}

export function groupPitcherSeasons(records: any[]) {
  const playersById = new Map<string, any>();
  const statFields = ['g', 'w', 'l', 'sv', 'hld', 'outs', 'h', 'hr', 'r', 'er', 'bb', 'hbp', 'so'];

  for (const record of records) {
    if (!record.player_id || record.season == null) continue;

    let player = playersById.get(record.player_id);
    if (!player) {
      player = {
        id: record.player_id,
        name: record.name || '이름 미상',
        backNumber: record.back_number ?? null,
        type: 'PITCHER',
        position: '투수',
        batsThrows: '원주시 사회인야구 기록',
        era_eligible: false,
        seasons: []
      };
      playersById.set(record.player_id, player);
    }

    player.seasons.push({
      year: String(record.season),
      name: record.name || player.name,
      team: record.team || record.club_id || '팀 정보 없음',
      league: record.league_name || '리그 정보 없음',
      leagueGroupCode: record.league_group_code || '',
      backNumber: record.back_number ?? null,
      teamGames: record.team_games ?? null,
      requiredOuts: record.qualification?.required_outs ?? null,
      officialQualified: record.qualification?.qualified ?? null,
      era_eligible: record.era_eligible === true,
      ...Object.fromEntries(statFields.map((field) => [field, Number(record[field]) || 0]))
    });
  }

  return [...playersById.values()].map((player) => {
    const seasons = player.seasons.sort((a: any, b: any) => Number(b.year) - Number(a.year));
    const latestWithNumber = seasons.find((season: any) => season.backNumber != null);
    return {
      ...player,
      name: seasons[0]?.name || player.name,
      backNumber: latestWithNumber?.backNumber ?? player.backNumber,
      era_eligible: seasons.some((season: any) => season.era_eligible === true),
      seasons
    };
  });
}

export function matchesLeagueFilter(
  season: { league?: string; leagueGroupCode?: string | number },
  leagueFilter: string
) {
  if (leagueFilter === '전체 리그') return true;

  const configuredLeague = Object.entries(LEAGUE_RULES.leagues).find(
    ([, league]) => league.name === leagueFilter
  );
  if (!configuredLeague) return false;

  const [groupCode, league] = configuredLeague;
  return (
    String(season.leagueGroupCode) === groupCode ||
    (season.league || '').includes(league.name)
  );
}

// ============================================================================
// 2. 폴백 데모 데이터 (공개 JSON 로드 실패 시에만 사용)
// ============================================================================

export const MOCK_BATTERS = [
  {
    id: 'WJ-1001',
    name: '김민수',
    backNumber: 7,
    type: 'BATTER',
    position: '유격수',
    batsThrows: '우투우타',
    seasons: [
      { year: '2026', team: '원주 치악타이거즈', league: '북원리그', leagueGroupCode: '37', g: 16, pa: 62, ab: 52, h: 24, d2: 6, d3: 1, hr: 4, rbi: 21, r: 19, bb: 8, hbp: 2, so: 7, sb: 9, sf: 0 },
      { year: '2025', team: '원주 치악타이거즈', league: '북원리그', leagueGroupCode: '37', g: 18, pa: 68, ab: 58, h: 25, d2: 5, d3: 2, hr: 3, rbi: 19, r: 22, bb: 9, hbp: 1, so: 9, sb: 11, sf: 0 }
    ]
  },
  {
    id: 'WJ-1002',
    name: '박준혁',
    backNumber: 33,
    type: 'BATTER',
    position: '1루수',
    batsThrows: '우투좌타',
    seasons: [
      { year: '2026', team: '혁신도시 블루삭스', league: '북원리그', leagueGroupCode: '37', g: 15, pa: 58, ab: 49, h: 21, d2: 5, d3: 0, hr: 6, rbi: 26, r: 17, bb: 8, hbp: 1, so: 11, sb: 2, sf: 0 },
      { year: '2025', team: '혁신도시 블루삭스', league: '영서리그', leagueGroupCode: '38', g: 17, pa: 64, ab: 54, h: 23, d2: 6, d3: 0, hr: 5, rbi: 24, r: 18, bb: 9, hbp: 1, so: 12, sb: 1, sf: 0 }
    ]
  }
];

export const MOCK_PITCHERS = [
  {
    id: 'WJ-2001',
    name: '조현우',
    backNumber: 1,
    type: 'PITCHER',
    position: '선발투수',
    batsThrows: '우투우타',
    seasons: [
      { year: '2026', team: '원주 치악타이거즈', league: '북원리그', leagueGroupCode: '37', g: 12, w: 8, l: 1, sv: 0, hld: 0, outs: 154, h: 36, hr: 2, r: 16, er: 12, bb: 14, hbp: 2, so: 64 },
      { year: '2025', team: '원주 치악타이거즈', league: '북원리그', leagueGroupCode: '37', g: 13, w: 9, l: 2, sv: 0, hld: 0, outs: 167, h: 41, hr: 3, r: 19, er: 15, bb: 16, hbp: 3, so: 71 }
    ]
  },
  {
    id: 'WJ-2002',
    name: '김태균',
    backNumber: 29,
    type: 'PITCHER',
    position: '선발투수',
    batsThrows: '좌투좌타',
    seasons: [
      { year: '2026', team: '혁신도시 블루삭스', league: '북원리그', leagueGroupCode: '37', g: 11, w: 7, l: 2, sv: 0, hld: 0, outs: 142, h: 38, hr: 2, r: 19, er: 15, bb: 16, hbp: 3, so: 58 },
      { year: '2025', team: '혁신도시 블루삭스', league: '북원리그', leagueGroupCode: '37', g: 12, w: 7, l: 3, sv: 0, hld: 0, outs: 150, h: 43, hr: 3, r: 22, er: 18, bb: 19, hbp: 2, so: 60 }
    ]
  }
];

// ============================================================================
// 3. 야구 기록 계산, 타입(플레이 스타일) 분류, 스탯 바 엔진
// ============================================================================

export function formatInnings(outs: number) {
  const full = Math.floor(outs / 3);
  const rem = outs % 3;
  return `${full}.${rem}`;
}

export function formatRate(val: number) {
  if (!Number.isFinite(val)) return '.000';
  const fixed = val.toFixed(3);
  return fixed.startsWith('0.') ? fixed.slice(1) : fixed;
}

// ============================================================================
// 세이버 지표(IsoP·BABIP·wOBA·wRC+) — WPA·WAR 는 타석별/수비 데이터가 없어 제외
// ============================================================================

const WOBA_W = SABER_RULES.wobaWeights;

export type LeagueBaseline = { lgWoba: number; lgRunsPerPa: number; pa: number };
export type BatterBaselines = Map<string, LeagueBaseline>;

// 북원/영서(2011 북원·영서 클래식/챌린저 포함)는 같은 계열로 묶고, 그 외 리그는 자기 이름으로 분리
export function leagueFamily(league: string) {
  if (league.includes('북원')) return '북원';
  if (league.includes('영서')) return '영서';
  return league || '기타';
}

const baselineKey = (year: string | number, league: string) => `${year}|${leagueFamily(league)}`;

function wobaParts(r: any) {
  const singles = Math.max(0, (r.h || 0) - (r.d2 || 0) - (r.d3 || 0) - (r.hr || 0));
  const ubb = Math.max(0, (r.bb || 0) - (r.ibb || 0));
  const num =
    WOBA_W.uBB * ubb +
    WOBA_W.hbp * (r.hbp || 0) +
    WOBA_W.single * singles +
    WOBA_W.double * (r.d2 || 0) +
    WOBA_W.triple * (r.d3 || 0) +
    WOBA_W.hr * (r.hr || 0);
  const den = (r.ab || 0) + ubb + (r.sf || 0) + (r.hbp || 0);
  return { num, den };
}

// 연도 × 리그 계열별 리그 평균 wOBA / 타석당 득점 (wRC+ 의 기준선)
export function buildBatterBaselines(batters: any[]): BatterBaselines {
  const acc = new Map<string, { num: number; den: number; r: number; pa: number }>();
  for (const player of batters) {
    for (const rec of player.seasons) {
      const key = baselineKey(rec.year, rec.league || '');
      const { num, den } = wobaParts(rec);
      const cur = acc.get(key) || { num: 0, den: 0, r: 0, pa: 0 };
      cur.num += num;
      cur.den += den;
      cur.r += rec.r || 0;
      cur.pa += rec.pa || 0;
      acc.set(key, cur);
    }
  }
  const out: BatterBaselines = new Map();
  for (const [key, v] of acc) {
    if (v.den > 0 && v.pa > 0) {
      out.set(key, { lgWoba: v.num / v.den, lgRunsPerPa: v.r / v.pa, pa: v.pa });
    }
  }
  return out;
}

export function computeBatterStats(records: any[], baselines?: BatterBaselines) {
  const sum = records.reduce(
    (acc, r) => ({
      g: acc.g + (r.g || 0),
      pa: acc.pa + (r.pa || 0),
      ab: acc.ab + (r.ab || 0),
      h: acc.h + (r.h || 0),
      d2: acc.d2 + (r.d2 || 0),
      d3: acc.d3 + (r.d3 || 0),
      hr: acc.hr + (r.hr || 0),
      rbi: acc.rbi + (r.rbi || 0),
      r: acc.r + (r.r || 0),
      bb: acc.bb + (r.bb || 0),
      hbp: acc.hbp + (r.hbp || 0),
      so: acc.so + (r.so || 0),
      sb: acc.sb + (r.sb || 0),
      sf: acc.sf + (r.sf || 0),
      ibb: acc.ibb + (r.ibb || 0)
    }),
    { g: 0, pa: 0, ab: 0, h: 0, d2: 0, d3: 0, hr: 0, rbi: 0, r: 0, bb: 0, hbp: 0, so: 0, sb: 0, sf: 0, ibb: 0 }
  );

  const avg = sum.ab > 0 ? sum.h / sum.ab : 0;
  const obpDenom = sum.ab + sum.bb + sum.hbp + sum.sf;
  const obp = obpDenom > 0 ? (sum.h + sum.bb + sum.hbp) / obpDenom : 0;
  const singles = Math.max(0, sum.h - sum.d2 - sum.d3 - sum.hr);
  const tb = singles + sum.d2 * 2 + sum.d3 * 3 + sum.hr * 4;
  const slg = sum.ab > 0 ? tb / sum.ab : 0;
  const ops = obp + slg;
  const bbk = sum.so > 0 ? sum.bb / sum.so : sum.bb;

  // IsoP = 장타율 - 타율 / BABIP = (안타-홈런) / (타수-삼진-홈런+희생플라이)
  const isop = sum.ab > 0 ? slg - avg : null;
  const babipDenom = sum.ab - sum.so - sum.hr + sum.sf;
  const babip = babipDenom > 0 ? (sum.h - sum.hr) / babipDenom : null;

  // wOBA(추정) 는 합산 기록으로, wRC+(추정) 는 기록(시즌·리그)별 기준선 대비 타석가중 합산
  const wobaTotals = records.reduce(
    (acc, r) => {
      const p = wobaParts(r);
      return { num: acc.num + p.num, den: acc.den + p.den };
    },
    { num: 0, den: 0 }
  );
  const woba = wobaTotals.den > 0 ? wobaTotals.num / wobaTotals.den : null;

  let wrcPlus: number | null = null;
  if (baselines) {
    let wraa = 0;
    let lgRuns = 0;
    for (const rec of records) {
      const base = baselines.get(baselineKey(rec.year, rec.league || ''));
      const p = wobaParts(rec);
      if (!base || p.den <= 0 || !rec.pa) continue;
      wraa += (p.num / p.den - base.lgWoba) * SABER_RULES.runsPerWoba * rec.pa;
      lgRuns += base.lgRunsPerPa * rec.pa;
    }
    if (lgRuns > 0) wrcPlus = Math.max(0, ((wraa + lgRuns) / lgRuns) * 100);
  }

  const hasOfficial = records.length > 0 && records.every((r) => r.requiredPa != null);
  const requiredPa = hasOfficial ? records.reduce((acc, r) => acc + r.requiredPa, 0) : null;
  const officialQualified = requiredPa != null ? sum.pa >= requiredPa : null;

  return { ...sum, tb, avg, obp, slg, ops, bbk, isop, babip, woba, wrcPlus, requiredPa, officialQualified };
}

export function computePitcherStats(records: any[], eraBasis = 7) {
  const sum = records.reduce(
    (acc, r) => ({
      g: acc.g + (r.g || 0),
      w: acc.w + (r.w || 0),
      l: acc.l + (r.l || 0),
      sv: acc.sv + (r.sv || 0),
      hld: acc.hld + (r.hld || 0),
      outs: acc.outs + (r.outs || 0),
      h: acc.h + (r.h || 0),
      hr: acc.hr + (r.hr || 0),
      r: acc.r + (r.r || 0),
      er: acc.er + (r.er || 0),
      bb: acc.bb + (r.bb || 0),
      hbp: acc.hbp + (r.hbp || 0),
      so: acc.so + (r.so || 0)
    }),
    { g: 0, w: 0, l: 0, sv: 0, hld: 0, outs: 0, h: 0, hr: 0, r: 0, er: 0, bb: 0, hbp: 0, so: 0 }
  );

  const era = sum.outs > 0 ? (sum.er * eraBasis * 3) / sum.outs : 0;
  const whip = sum.outs > 0 ? ((sum.h + sum.bb) * 3) / sum.outs : 0;
  const k9 = sum.outs > 0 ? (sum.so * 27) / sum.outs : 0;
  const bb9 = sum.outs > 0 ? (sum.bb * 27) / sum.outs : 0;
  const kbb = sum.bb > 0 ? sum.so / sum.bb : sum.so;
  const winPct = sum.w + sum.l > 0 ? sum.w / (sum.w + sum.l) : 0;

  return {
    ...sum,
    ipDisplay: formatInnings(sum.outs),
    era,
    whip,
    k9,
    bb9,
    kbb,
    winPct
  };
}

export function computeBatterTier(stats: any, isCareer: boolean) {
  const minPa = isCareer
    ? TIER_RULES.batter.qualification.minPaCareer
    : TIER_RULES.batter.qualification.minPaSeason;
  if (stats.pa < minPa) return 'UNRANKED';
  const { S, A, B } = TIER_RULES.batter.tierThresholds;
  if (stats.ops >= S) return 'S';
  if (stats.ops >= A) return 'A';
  if (stats.ops >= B) return 'B';
  return 'C';
}

export function computePitcherTier(stats: any, isCareer: boolean, eraBasis = 7) {
  const minOuts = isCareer
    ? TIER_RULES.pitcher.qualification.minOutsCareer
    : TIER_RULES.pitcher.qualification.minOutsSeason;
  if (stats.outs < minOuts) return 'UNRANKED';
  const scale = eraBasis / 7;
  const S = TIER_RULES.pitcher.tierThresholds.S * scale;
  const A = TIER_RULES.pitcher.tierThresholds.A * scale;
  const B = TIER_RULES.pitcher.tierThresholds.B * scale;
  if (stats.era <= S) return 'S';
  if (stats.era <= A) return 'A';
  if (stats.era <= B) return 'B';
  return 'C';
}

// 포켓몬 타입 배지 감성의 자동 플레이 스타일 라벨
export function computeArchetype(type: 'BATTER' | 'PITCHER', stats: any) {
  if (type === 'BATTER') {
    if (stats.pa < 15) {
      return { label: '신예·표본중', cls: 'bg-slate-800/80 text-slate-400 border-slate-700/80' };
    }
    const iso = stats.slg - stats.avg;
    const bbRate = stats.pa > 0 ? stats.bb / stats.pa : 0;
    const sbPerG = stats.g > 0 ? stats.sb / stats.g : 0;

    if (iso >= 0.22 || (stats.g > 0 && stats.hr / stats.g >= 0.25)) {
      return { label: '장타 거포', cls: 'bg-orange-500/15 text-orange-300 border-orange-400/35' };
    }
    if (sbPerG >= 0.45) {
      return { label: '준족 주자', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/35' };
    }
    if (bbRate >= 0.16 && stats.bbk >= 1.0) {
      return { label: '눈야구 장인', cls: 'bg-sky-500/15 text-sky-300 border-sky-400/35' };
    }
    if (stats.avg >= 0.36) {
      return { label: '정교한 교타자', cls: 'bg-violet-500/15 text-violet-300 border-violet-400/35' };
    }
    return { label: '올라운더', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30' };
  }

  if (stats.outs < 9) {
    return { label: '신예·표본중', cls: 'bg-slate-800/80 text-slate-400 border-slate-700/80' };
  }
  if (stats.sv >= Math.max(2, stats.w)) {
    return { label: '철벽 마무리', cls: 'bg-rose-500/15 text-rose-300 border-rose-400/35' };
  }
  if (stats.k9 >= 8.5) {
    return { label: '탈삼진형', cls: 'bg-amber-500/15 text-amber-300 border-amber-400/35' };
  }
  if (stats.bb9 <= 3.0) {
    return { label: '제구 장인', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/35' };
  }
  if (stats.g > 0 && stats.outs / stats.g >= 10) {
    return { label: '이닝이터', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-400/35' };
  }
  return { label: '밸런스 투수', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30' };
}

export function computePkmnStatBars(player: any, stats: any, eraBasis = 7) {
  const clamp = (v: number) => Math.max(10, Math.min(99, Math.round(v)));
  if (player.type === 'BATTER') {
    const contact = clamp((stats.avg / 0.48) * 100);
    const power = clamp((stats.slg / 0.78) * 100);
    const onBase = clamp((stats.obp / 0.56) * 100);
    const eye = clamp((stats.bbk / 1.5) * 85 + 15);
    const clutch = clamp(((stats.rbi / Math.max(1, stats.g)) / 1.4) * 90 + 12);
    const speed = clamp(((stats.sb / Math.max(1, stats.g)) / 0.9) * 90 + 16);
    return [
      { code: '컨택', label: '타율 (안타 확률)', value: contact, raw: formatRate(stats.avg) },
      { code: '장타', label: '장타율 (한 방 능력)', value: power, raw: formatRate(stats.slg) },
      { code: '출루', label: '출루율 (살아나감)', value: onBase, raw: formatRate(stats.obp) },
      { code: '선구', label: '볼삼비 (눈야구)', value: eye, raw: stats.bbk.toFixed(2) },
      { code: '해결', label: '타점', value: clutch, raw: `${stats.rbi}타점` },
      { code: '주루', label: '도루', value: speed, raw: `${stats.sb}도루` }
    ];
  }
  const scale = eraBasis / 7;
  const stuff = clamp((stats.k9 / 12.5) * 100);
  const control = clamp(100 - (stats.bb9 / 8.5) * 80);
  const prevent = clamp(100 - (stats.era / (6.5 * scale)) * 85);
  const whipScore = clamp(100 - (stats.whip / 2.2) * 80);
  const stamina = clamp((stats.outs / Math.max(1, stats.g) / 14) * 95);
  const winImpact = clamp(stats.winPct * 75 + (stats.sv + stats.hld) * 4 + 15);
  return [
    { code: '구위', label: '9이닝당 삼진', value: stuff, raw: `${stats.k9.toFixed(1)}개` },
    { code: '제구', label: '9이닝당 볼넷', value: control, raw: `${stats.bb9.toFixed(1)}개` },
    { code: '억제', label: `평균자책 (${eraBasis}회)`, value: prevent, raw: stats.era.toFixed(2) },
    { code: '안정', label: '이닝당 주자', value: whipScore, raw: stats.whip.toFixed(2) },
    { code: '체력', label: '소화 이닝', value: stamina, raw: `${stats.ipDisplay}이닝` },
    { code: '기여', label: '승리·세이브', value: winImpact, raw: `${stats.w}승 ${stats.sv}세` }
  ];
}

// 포켓몬 종족값 스타일 6단계 스탯 바 컬러
export function getDexBarColor(val: number) {
  if (val >= 90) return 'from-cyan-400 to-sky-400 shadow-cyan-400/30';
  if (val >= 78) return 'from-emerald-400 to-teal-400 shadow-emerald-400/25';
  if (val >= 64) return 'from-lime-400 to-emerald-400 shadow-lime-400/20';
  if (val >= 50) return 'from-amber-400 to-yellow-400';
  if (val >= 35) return 'from-orange-500 to-amber-500';
  return 'from-rose-500 to-red-500';
}

export function getDexValueColor(val: number) {
  if (val >= 90) return 'text-cyan-300';
  if (val >= 78) return 'text-emerald-300';
  if (val >= 64) return 'text-lime-300';
  if (val >= 50) return 'text-amber-300';
  if (val >= 35) return 'text-orange-300';
  return 'text-rose-400';
}

// 협회 공식 규정(제10조 4항) 기반 동률 타이브레이커 비교
export function compareWithTieBreakers(a: any, b: any, key: string, dir: string) {
  const mult = dir === 'asc' ? 1 : -1;
  if (key === 'tier') {
    const order: Record<string, number> = { S: 5, A: 4, B: 3, C: 2, UNRANKED: 1 };
    const diff = (order[a.tier] - order[b.tier]) * mult;
    if (diff !== 0) return diff;
    return (b.stats.ops ?? -b.stats.era) - (a.stats.ops ?? -a.stats.era);
  }
  if (key === 'name') {
    return a.player.name.localeCompare(b.player.name, 'ko') * mult;
  }

  const rawA = a.stats[key];
  const rawB = b.stats[key];
  if ((rawA == null) !== (rawB == null)) return rawA == null ? 1 : -1;
  const primaryDiff = ((rawA ?? 0) - (rawB ?? 0)) * mult;
  if (Math.abs(primaryDiff) > 1e-9) return primaryDiff;

  const tieList = (LEAGUE_RULES.tieBreakers as Record<string, string[]>)[key];
  if (tieList) {
    for (const rule of tieList) {
      const [field, order] = rule.split('_');
      const vA = a.stats[field] ?? 0;
      const vB = b.stats[field] ?? 0;
      if (Math.abs(vA - vB) > 1e-9) {
        return order === 'desc' ? vB - vA : vA - vB;
      }
    }
  }
  return (b.stats.pa ?? b.stats.outs ?? 0) - (a.stats.pa ?? a.stats.outs ?? 0);
}
