import LEAGUE_RULES from '../../../config/league-rules.json';
import PLAYER_ALIASES from '../../../config/player-aliases.json';
import SABER_RULES from '../../../config/saber-rules.json';
import TIER_RULES from '../../../config/tier-rules.json';

const ALIAS_MAP: Record<string, string> = (PLAYER_ALIASES as { aliases?: Record<string, string> }).aliases || {};

export function resolvePlayerId(id: string): string {
  return ALIAS_MAP[id] || id;
}

// 원천 데이터의 back_number 0 은 "등번호 미입력" 플레이스홀더(예: 2026시즌 711행 중 149행)이므로
// #0 이 표시되지 않도록 null 로 정규화한다.
function normalizeBackNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function groupBatterSeasons(records: any[]) {
  const playersById = new Map<string, any>();
  const statFields = ['g', 'pa', 'ab', 'h', 'd2', 'd3', 'hr', 'rbi', 'r', 'bb', 'hbp', 'so', 'sb', 'sf', 'sh', 'cs', 'ibb', 'gdp'];

  for (const record of records) {
    if (!record.player_id || record.season == null) continue;
    const playerId = resolvePlayerId(record.player_id);

    let player = playersById.get(playerId);
    if (!player) {
      player = {
        id: playerId,
        name: record.name || '이름 미상',
        backNumber: normalizeBackNumber(record.back_number),
        type: 'BATTER',
        position: '타자',
        batsThrows: '원주시 사회인야구 기록',
        seasons: []
      };
      playersById.set(playerId, player);
    }

    player.seasons.push({
      year: String(record.season),
      name: record.name || player.name,
      team: record.team || record.club_id || '팀 정보 없음',
      league: record.league_name || '리그 정보 없음',
      leagueGroupCode: record.league_group_code || '',
      backNumber: normalizeBackNumber(record.back_number),
      teamGames: record.team_games ?? null,
      requiredPa: record.qualification?.required_pa ?? null,
      officialQualified: record.qualification?.qualified ?? null,
      hrOtf: record.hr_otf ?? null,
      hrG: record.hr_g ?? null,
      ...Object.fromEntries(statFields.map((field) => [field, Number(record[field]) || 0]))
    });
  }

  return [...playersById.values()].map((player) => {
    const sorted = player.seasons.sort(
      (a: any, b: any) =>
        Number(b.year) - Number(a.year) ||
        (b.g || 0) - (a.g || 0) ||
        (b.pa || 0) - (a.pa || 0)
    );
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
  const toOptNum = (v: unknown): number | null => {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  for (const record of records) {
    if (!record.player_id || record.season == null) continue;
    const playerId = resolvePlayerId(record.player_id);

    let player = playersById.get(playerId);
    if (!player) {
      player = {
        id: playerId,
        name: record.name || '이름 미상',
        backNumber: normalizeBackNumber(record.back_number),
        type: 'PITCHER',
        position: '투수',
        batsThrows: '원주시 사회인야구 기록',
        era_eligible: false,
        seasons: []
      };
      playersById.set(playerId, player);
    }

    const baseStats = Object.fromEntries(statFields.map((field) => [field, Number(record[field]) || 0]));
    const bf = toOptNum(record.bf);
    let ab = toOptNum(record.ab);
    let np = toOptNum(record.np);
    const wp = toOptNum(record.wp);
    const ibb = toOptNum(record.ibb);
    const sh = toOptNum(record.sh);
    const sf = toOptNum(record.sf);

    if (baseStats.outs > 0 && np === 0) np = null;
    if (
      ab == null ||
      (ab === 0 &&
        (baseStats.h > 0 ||
          (bf != null && bf > baseStats.bb + baseStats.hbp + (sh ?? 0) + (sf ?? 0))))
    ) {
      ab = null;
    }

    player.seasons.push({
      year: String(record.season),
      name: record.name || player.name,
      team: record.team || record.club_id || '팀 정보 없음',
      league: record.league_name || '리그 정보 없음',
      leagueGroupCode: record.league_group_code || '',
      backNumber: normalizeBackNumber(record.back_number),
      teamGames: record.team_games ?? null,
      requiredOuts: record.qualification?.required_outs ?? null,
      officialQualified: record.qualification?.qualified ?? null,
      era_eligible: record.era_eligible === true,
      ...baseStats,
      bf,
      ab,
      np,
      wp,
      ibb,
      sh,
      sf
    });
  }

  return [...playersById.values()].map((player) => {
    const seasons = player.seasons.sort(
      (a: any, b: any) =>
        Number(b.year) - Number(a.year) ||
        (b.g || 0) - (a.g || 0) ||
        (b.outs || 0) - (a.outs || 0)
    );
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

export type LeagueBaseline = { lgWoba: number; lgRunsPerPa: number; pa: number; lgOps: number };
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

// 연도 × 리그 계열별 리그 평균 wOBA / 타석당 득점 (wRC+ 의 기준선) + 리그 평균 OPS (추이 차트 기준선)
export function buildBatterBaselines(batters: any[]): BatterBaselines {
  const acc = new Map<
    string,
    { num: number; den: number; r: number; pa: number; ab: number; h: number; tb: number; bb: number; hbp: number; sf: number }
  >();
  for (const player of batters) {
    for (const rec of player.seasons) {
      const key = baselineKey(rec.year, rec.league || '');
      const { num, den } = wobaParts(rec);
      const cur = acc.get(key) || { num: 0, den: 0, r: 0, pa: 0, ab: 0, h: 0, tb: 0, bb: 0, hbp: 0, sf: 0 };
      cur.num += num;
      cur.den += den;
      cur.r += rec.r || 0;
      cur.pa += rec.pa || 0;
      cur.ab += rec.ab || 0;
      cur.h += rec.h || 0;
      const singles = Math.max(0, (rec.h || 0) - (rec.d2 || 0) - (rec.d3 || 0) - (rec.hr || 0));
      cur.tb += singles + (rec.d2 || 0) * 2 + (rec.d3 || 0) * 3 + (rec.hr || 0) * 4;
      cur.bb += rec.bb || 0;
      cur.hbp += rec.hbp || 0;
      cur.sf += rec.sf || 0;
      acc.set(key, cur);
    }
  }
  const out: BatterBaselines = new Map();
  for (const [key, v] of acc) {
    if (v.den > 0 && v.pa > 0) {
      const obpDen = v.ab + v.bb + v.hbp + v.sf;
      const lgOps = (obpDen > 0 ? (v.h + v.bb + v.hbp) / obpDen : 0) + (v.ab > 0 ? v.tb / v.ab : 0);
      out.set(key, { lgWoba: v.num / v.den, lgRunsPerPa: v.r / v.pa, pa: v.pa, lgOps });
    }
  }
  return out;
}

/** 기록 집합의 리그 평균 OPS — 연도·리그 계열 기준선을 타석 가중 평균 (추이 차트 점선용) */
export function batterLeagueAvgOps(records: any[], baselines?: BatterBaselines): number | null {
  if (!baselines) return null;
  let weighted = 0;
  let pa = 0;
  for (const rec of records) {
    const base = baselines.get(baselineKey(rec.year, rec.league || ''));
    if (!base || !(rec.pa > 0)) continue;
    weighted += base.lgOps * rec.pa;
    pa += rec.pa;
  }
  return pa > 0 ? weighted / pa : null;
}

/** 기록 집합의 리그 평균 평균자책 — 연도·리그 기준선을 아웃 가중 평균, eraBasis 이닝 기준으로 환산 */
export function pitcherLeagueAvgEra(records: any[], baselines?: PitcherBaselines, eraBasis = 7): number | null {
  if (!baselines) return null;
  let weighted = 0;
  let outs = 0;
  for (const rec of records) {
    const base = baselines.get(pitcherBaselineKey(rec.year, rec.leagueGroupCode, rec.league || ''));
    if (!base || !(rec.outs > 0)) continue;
    weighted += base.avgEra7 * rec.outs;
    outs += rec.outs;
  }
  return outs > 0 ? (weighted / outs) * (eraBasis / 7) : null;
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
      cs: acc.cs + (r.cs || 0),
      sf: acc.sf + (r.sf || 0),
      ibb: acc.ibb + (r.ibb || 0)
    }),
    { g: 0, pa: 0, ab: 0, h: 0, d2: 0, d3: 0, hr: 0, rbi: 0, r: 0, bb: 0, hbp: 0, so: 0, sb: 0, cs: 0, sf: 0, ibb: 0 }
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

  // 연도·리그 평균 wOBA를 원주 전체 평균(WOBA_REF) 기준으로 보정한 wOBA — EB-wOBA(티어 점수)의 원천
  let adjWoba: number | null = null;
  if (baselines) {
    let adjNum = 0;
    let adjDen = 0;
    for (const rec of records) {
      const p = wobaParts(rec);
      if (p.den <= 0) continue;
      const base = baselines.get(baselineKey(rec.year, rec.league || ''));
      const adj = p.num / p.den + (base ? WOBA_REF - base.lgWoba : 0);
      adjNum += adj * p.den;
      adjDen += p.den;
    }
    if (adjDen > 0) adjWoba = adjNum / adjDen;
  }

  // M4: 홈런이 있는데 분류 데이터가 없는 기록(미분류)도 표에 드러나도록 hasHrSplit 을 넓힌다.
  const hasHrSplit = records.some((r) => r.hrOtf != null || r.hrG != null) || sum.hr > 0;
  const hrOtf = hasHrSplit ? records.reduce((acc, r) => acc + (r.hrOtf ?? 0), 0) : null;
  const hrG = hasHrSplit ? records.reduce((acc, r) => acc + (r.hrG ?? 0), 0) : null;
  const hrUnclassified = Math.max(0, sum.hr - ((hrOtf ?? 0) + (hrG ?? 0)));

  const hasOfficial = records.length > 0 && records.every((r) => r.requiredPa != null);
  const maxRequiredPa = hasOfficial ? Math.max(...records.map((r) => Number(r.requiredPa) || 0)) : null;
  const requiredPa = records.length === 1 && hasOfficial ? records[0].requiredPa : maxRequiredPa;
  const officialQualified = hasOfficial
    ? records.some((r) => r.officialQualified === true) || (maxRequiredPa != null && sum.pa >= maxRequiredPa)
    : null;

  return {
    ...sum,
    hrOtf,
    hrG,
    hrUnclassified,
    tb,
    avg,
    obp,
    slg,
    ops,
    bbk,
    isop,
    babip,
    woba,
    adjWoba,
    wrcPlus,
    requiredPa,
    officialQualified
  };
}

export type PitcherBaseline = { avgEra7: number; cFip7: number };
export type PitcherBaselines = Map<string, PitcherBaseline>;

function pitcherBaselineKey(year: string | number, groupCode: string | number, league: string) {
  const code = String(groupCode || '').trim();
  return `${year}|${code || leagueFamily(league)}`;
}

export function buildPitcherBaselines(pitchers: any[]): PitcherBaselines {
  const buckets = new Map<string, any[]>();
  for (const p of pitchers) {
    for (const s of p.seasons) {
      if ((s.outs || 0) <= 0) continue;
      const key = pitcherBaselineKey(s.year, s.leagueGroupCode, s.league || '');
      const list = buckets.get(key);
      if (list) list.push(s);
      else buckets.set(key, [s]);
    }
  }
  const map: PitcherBaselines = new Map();
  for (const [key, list] of buckets) {
    const qualified = list.filter((s) => s.officialQualified === true);
    const pool = qualified.length > 0 ? qualified : list;
    let outs = 0;
    let er = 0;
    let hr = 0;
    let bb = 0;
    let ibb = 0;
    let hbp = 0;
    let so = 0;
    for (const s of pool) {
      outs += s.outs || 0;
      er += s.er || 0;
      hr += s.hr || 0;
      bb += s.bb || 0;
      ibb += s.ibb ?? 0;
      hbp += s.hbp || 0;
      so += s.so || 0;
    }
    if (outs <= 0) continue;
    const avgEra7 = (er * 21) / outs;
    const ip = outs / 3;
    const core7 = ((13 * hr + 3 * (bb - ibb + hbp) - 2 * so) / ip) * (7 / 9);
    const cFip7 = avgEra7 - core7;
    map.set(key, { avgEra7, cFip7 });
  }
  return map;
}

export function computePitcherStats(records: any[], eraBasis = 7, baselines?: PitcherBaselines) {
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
      ibb: acc.ibb + (r.ibb ?? 0),
      hbp: acc.hbp + (r.hbp || 0),
      so: acc.so + (r.so || 0)
    }),
    { g: 0, w: 0, l: 0, sv: 0, hld: 0, outs: 0, h: 0, hr: 0, r: 0, er: 0, bb: 0, ibb: 0, hbp: 0, so: 0 }
  );

  const era = sum.outs > 0 ? (sum.er * eraBasis * 3) / sum.outs : 0;
  const whip = sum.outs > 0 ? ((sum.h + sum.bb) * 3) / sum.outs : 0;
  const k9 = sum.outs > 0 ? (sum.so * 27) / sum.outs : 0;
  const bb9 = sum.outs > 0 ? (sum.bb * 27) / sum.outs : 0;
  const kbb = sum.bb > 0 ? sum.so / sum.bb : sum.so;
  const winPct = sum.w + sum.l > 0 ? sum.w / (sum.w + sum.l) : 0;

  // Null-safe fields for table sorting & display ('—' when denominator/sample invalid)
  const eraSafe = sum.outs > 0 ? era : null;
  const whipSafe = sum.outs > 0 ? whip : null;
  const k7 = sum.outs > 0 ? (sum.so * 21) / sum.outs : null;
  const k9Safe = sum.outs > 0 ? k9 : null;
  const bb9Safe = sum.outs > 0 ? bb9 : null;
  const kbbSafe = sum.bb > 0 ? sum.so / sum.bb : null;
  const winPctSafe = sum.w + sum.l > 0 ? sum.w / (sum.w + sum.l) : null;

  let npTotal = 0;
  let hasNp = false;
  let npOuts = 0;
  let npForIp = 0;
  let npBf = 0;
  let npForBf = 0;

  let bfTotal = 0;
  let hasBf = false;
  let kBf = 0;
  let kSo = 0;
  let kBb = 0;

  let abTotal = 0;
  let hasAb = false;
  let baaH = 0;
  let baaAb = 0;

  let obaH = 0;
  let obaBb = 0;
  let obaHbp = 0;
  let obaAb = 0;
  let obaSf = 0;

  let babipH = 0;
  let babipHr = 0;
  let babipAb = 0;
  let babipSo = 0;
  let babipSf = 0;

  let wpTotal = 0;
  let hasWp = false;
  let wpSum = 0;
  let wpOuts = 0;

  let hasSfData = false;

  for (const r of records) {
    if (r.sf != null) hasSfData = true;
    if (r.np != null) {
      hasNp = true;
      npTotal += r.np;
      if ((r.outs || 0) > 0) {
        npForIp += r.np;
        npOuts += r.outs;
      }
      if (r.bf != null && r.bf > 0) {
        npForBf += r.np;
        npBf += r.bf;
      }
    }
    if (r.bf != null) {
      hasBf = true;
      bfTotal += r.bf;
      if (r.bf > 0) {
        kBf += r.bf;
        kSo += r.so || 0;
        kBb += r.bb || 0;
      }
    }
    if (r.ab != null) {
      hasAb = true;
      abTotal += r.ab;
      if (r.ab > 0) {
        baaAb += r.ab;
        baaH += r.h || 0;
      }
      obaH += r.h || 0;
      obaBb += r.bb || 0;
      obaHbp += r.hbp || 0;
      obaAb += r.ab;
      obaSf += r.sf ?? 0;

      if ((r.h || 0) >= (r.hr || 0)) {
        babipH += r.h || 0;
        babipHr += r.hr || 0;
        babipAb += r.ab;
        babipSo += r.so || 0;
        babipSf += r.sf ?? 0;
      }
    }
    if (r.wp != null) {
      hasWp = true;
      wpTotal += r.wp;
      if ((r.outs || 0) > 0) {
        wpSum += r.wp;
        wpOuts += r.outs;
      }
    }
  }

  const pPerIp = npOuts > 0 ? (npForIp * 3) / npOuts : null;
  const pPerBf = npBf > 0 ? npForBf / npBf : null;
  const kPctMinusBbPct = kBf > 0 ? ((kSo - kBb) / kBf) * 100 : null;
  const baa = baaAb > 0 ? baaH / baaAb : null;
  const obaDen = obaAb + obaBb + obaHbp + obaSf;
  const oba = hasAb && obaDen > 0 ? (obaH + obaBb + obaHbp) / obaDen : null;
  const babipNum = babipH - babipHr;
  const babipDen = babipAb - babipSo - babipHr + babipSf;
  const babipAgainst = hasAb && babipNum >= 0 && babipDen > 0 ? babipNum / babipDen : null;
  const unearnedRatio = sum.r > 0 && sum.er <= sum.r ? (sum.r - sum.er) / sum.r : null;
  const wpPerBasis = wpOuts > 0 ? (wpSum * eraBasis * 3) / wpOuts : null;

  let eraMinus: number | null = null;
  let fip: number | null = null;
  if (baselines && sum.outs > 0) {
    let expectedEr7 = 0;
    let actualEr = 0;
    let baseOuts = 0;
    let weightedCfip7 = 0;
    let fHr = 0;
    let fBb = 0;
    let fIbb = 0;
    let fHbp = 0;
    let fSo = 0;
    for (const r of records) {
      if ((r.outs || 0) <= 0) continue;
      const base = baselines.get(pitcherBaselineKey(r.year, r.leagueGroupCode, r.league || ''));
      if (!base) continue;
      expectedEr7 += (base.avgEra7 * r.outs) / 21;
      actualEr += r.er || 0;
      baseOuts += r.outs;
      weightedCfip7 += base.cFip7 * r.outs;
      fHr += r.hr || 0;
      fBb += r.bb || 0;
      fIbb += r.ibb ?? 0;
      fHbp += r.hbp || 0;
      fSo += r.so || 0;
    }
    if (expectedEr7 > 0) {
      eraMinus = (actualEr / expectedEr7) * 100;
    }
    if (baseOuts > 0) {
      const cfipScaled = (weightedCfip7 / baseOuts) * (eraBasis / 7);
      const core = 13 * fHr + 3 * (fBb - fIbb + fHbp) - 2 * fSo;
      fip = (core / (baseOuts / 3)) * (eraBasis / 9) + cfipScaled;
    }
  }

  const hasOfficial = records.length > 0 && records.every((r) => r.requiredOuts != null);
  const maxRequiredOuts = hasOfficial ? Math.max(...records.map((r) => Number(r.requiredOuts) || 0)) : null;
  const requiredOuts = records.length === 1 && hasOfficial ? records[0].requiredOuts : maxRequiredOuts;
  const officialQualified = hasOfficial
    ? records.some((r) => r.officialQualified === true) || (maxRequiredOuts != null && sum.outs >= maxRequiredOuts)
    : null;
  const hasEraEligibleFlag = records.length > 0 && records.every((r) => typeof r.era_eligible === 'boolean');
  const eraEligible = hasEraEligibleFlag ? records.some((r) => r.era_eligible === true) : null;

  return {
    ...sum,
    ipDisplay: formatInnings(sum.outs),
    era,
    whip,
    k9,
    bb9,
    kbb,
    winPct,
    eraSafe,
    whipSafe,
    k7,
    k9Safe,
    bb9Safe,
    kbbSafe,
    winPctSafe,
    kPctMinusBbPct,
    pPerIp,
    pPerBf,
    baa,
    oba,
    babipAgainst,
    unearnedRatio,
    wpPerBasis,
    fip,
    eraMinus,
    requiredOuts,
    officialQualified,
    eraEligible,
    npTotal: hasNp ? npTotal : null,
    bfTotal: hasBf ? bfTotal : null,
    abTotal: hasAb ? abTotal : null,
    wpTotal: hasWp ? wpTotal : null,
    hasSfData
  };
}

export type TierGrade = 'S+' | 'S' | 'A+' | 'A' | 'B+' | 'B' | 'C' | 'UNRANKED';
export const TIER_LIST = ['S+', 'S', 'A+', 'A', 'B+', 'B', 'C'] as const;

export const W_SCORE_THRESHOLDS: Record<Exclude<TierGrade, 'C' | 'UNRANKED'>, number> = {
  'S+': TIER_RULES.batter.tierThresholds['S+'],
  S: TIER_RULES.batter.tierThresholds.S,
  'A+': TIER_RULES.batter.tierThresholds['A+'],
  A: TIER_RULES.batter.tierThresholds.A,
  'B+': TIER_RULES.batter.tierThresholds['B+'],
  B: TIER_RULES.batter.tierThresholds.B
};

// 투수는 타자와 점수 분포가 다르므로 새 투수 점수 분포의 분위수로 따로 산출한 컷오프를 쓴다
export const PITCHER_SCORE_THRESHOLDS: Record<Exclude<TierGrade, 'C' | 'UNRANKED'>, number> = {
  'S+': TIER_RULES.pitcher.tierThresholds['S+'],
  S: TIER_RULES.pitcher.tierThresholds.S,
  'A+': TIER_RULES.pitcher.tierThresholds['A+'],
  A: TIER_RULES.pitcher.tierThresholds.A,
  'B+': TIER_RULES.pitcher.tierThresholds['B+'],
  B: TIER_RULES.pitcher.tierThresholds.B
};

export const TIER_META: Record<
  TierGrade,
  {
    title: string;
    badge: string;
    desc: string;
    /** 현재 화면이 타자일 때 툴팁 설명 (미지정 시 desc) */
    descBatter?: string;
    /** 현재 화면이 투수일 때 툴팁 설명 (미지정 시 desc) */
    descPitcher?: string;
    scoutRange: string;
  }
> = {
  'S+': {
    title: '챌린저 · 초월 레전드',
    badge: '상위 3%',
    desc: '원주 리그를 지배하는 압도적 에이스·거포 등급',
    descBatter: '원주 리그를 지배하는 압도적 거포 등급',
    descPitcher: '원주 리그를 지배하는 압도적 에이스 등급',
    scoutRange: '75–80'
  },
  S: {
    title: '마스터 · 리그 간판',
    badge: '상위 8%',
    desc: '팀의 승패를 가르는 특급 핵심 전력',
    scoutRange: '69–74'
  },
  'A+': {
    title: '다이아 · 올스타',
    badge: '상위 18%',
    desc: '어느 팀에 가도 중심 타선·선발 에이스급',
    descBatter: '어느 팀에 가도 중심 타선급',
    descPitcher: '어느 팀에 가도 선발 에이스급',
    scoutRange: '63–68'
  },
  A: {
    title: '플래티넘 · 핵심 주전',
    badge: '상위 32%',
    desc: '리그 평균을 확실히 웃도는 믿음직한 주전',
    scoutRange: '56–62'
  },
  'B+': {
    title: '골드 · 탄탄 주전',
    badge: '상위 50%',
    desc: '꾸준히 제 몫을 해내는 리그 평균 이상 전력',
    scoutRange: '50–55'
  },
  B: {
    title: '실버 · 실전 전력',
    badge: '상위 72%',
    desc: '기복만 줄이면 상위권 도약이 가능한 전력',
    scoutRange: '44–49'
  },
  C: {
    title: '브론즈 · 육성 유망',
    badge: '하위 28%',
    desc: '출전 경험을 쌓으며 반등을 노리는 단계',
    scoutRange: '20–43'
  },
  UNRANKED: {
    title: '표본 수집중',
    badge: '규정 미달',
    desc: '시즌 공식 규정(정식경기×2·투수 1/2 등판) 또는 통산 기준(300타석·60이닝) 충족 후 티어가 부여됩니다',
    descBatter: '시즌 공식 규정타석(정식경기×2) 또는 통산 300타석 충족 후 티어가 부여됩니다',
    descPitcher: '시즌 공식 규정이닝(정식경기×2) 및 정식경기 1/2 이상 등판 또는 통산 60이닝 충족 후 티어가 부여됩니다',
    scoutRange: '—'
  }
};

// 원주시 사회인야구(2008~2026 19시즌) 전체 타자 시즌 wOBA 분자/분모 합 — 연도·리그 wOBA 보정 기준점
const WOBA_REF = 0.43946;

// ── 타자 EB-wOBA 티어 기준 (2008~2026 규정 충족 풀 실측: 시즌 4,584행 / 통산 412명 — 임계값 수치는 2010 시즌 포함 전 풀에서 확정한 4,496행 기준 유지) ──
// mean = 소표본 수축 중심(규정 풀 평균 EB-wOBA)이자 표준화 기준 평균, sd = 표준화 기준 표준편차
const EB_WOBA_POP = {
  season: { mean: 0.46355, sd: 0.07223 },
  career: { mean: 0.45435, sd: 0.06919 }
} as const;

// 스카우팅 참고 툴 전용 원주 실측 분포 (티어 점수 산정에는 사용하지 않음)
const WONJU_BATTER_TOOL_POP = {
  season: { ops: [1.066, 0.2967], avg: [0.4013, 0.1136], isop: [0.1666, 0.1271], bbk: [1.9683, 1.6657], rbiG: [0.8736, 0.4131], sbG: [0.7542, 0.4515] },
  career: { ops: [1.0438, 0.2133], avg: [0.394, 0.0792], isop: [0.158, 0.0883], bbk: [1.6301, 1.0799], rbiG: [0.8083, 0.2837], sbG: [0.6853, 0.3244] }
} as const;

// 원주 리그 실측 FIP 상수 cFIP7 (2008~2026 전체 투수 ERA7 9.54 − core7 1.69 ≈ 7.84; MLB식 4.5 대체)
// 7이닝 FIP7 = core/IP × (7/9) + cFIP7 — 9이닝 FIP를 7이닝 ERA7 스케일로 환산한 정석 식
const WBSA_CFIP7 = 7.844;

// ── 투수 정석 공식 기준 (2008~2026 규정 충족 풀 실측: 시즌 450행 / 통산 270명 — 임계값 수치는 2010 시즌 포함 전 풀에서 확정한 438행 기준 유지) ──
// 낡은 fip7 상수(구 cFIP 4.5 시절 [5.437, 1.153]/[6.309, 1.617])를 실측값으로 교체(2026-12-24)
const WONJU_PITCHER_POP = {
  season: { era7: [7.7518, 3.3557], fip7: [7.6714, 1.5842], whip: [2.3631, 0.6534], k9: [7.3723, 2.6856], bb9: [5.4329, 2.8879], outsG: [10.7378, 1.9775], winImp: [0.5917, 0.2596] },
  career: { era7: [9.46, 3.8774], fip7: [8.354, 1.6158], whip: [2.6981, 0.7529], k9: [7.2658, 2.3871], bb9: [7.5648, 4.1255], outsG: [8.2261, 1.9256], winImp: [0.5686, 0.2663] }
} as const;

function clampScore(v: number, lo = 10, hi = 99) {
  return Math.max(lo, Math.min(hi, v));
}

function zWinsorPop(val: number, pair: readonly [number, number], invert = false) {
  const [mean, sd] = pair;
  const raw = invert ? (mean - val) / sd : (val - mean) / sd;
  return Math.max(-3, Math.min(3.5, raw));
}

function wLogistic100(zAdj: number) {
  return Math.round((100 / (1 + Math.exp(-1.05 * zAdj))) * 10) / 10;
}

function to2080(wScore: number) {
  return Math.round(Math.max(20, Math.min(80, 50 + (wScore - 50) * 0.9)));
}

function zToToolScore(z: number) {
  return clampScore(50 + z * 15, 5, 99);
}

function gradeFromWScore(
  score: number,
  thresholds: Record<Exclude<TierGrade, 'C' | 'UNRANKED'>, number> = W_SCORE_THRESHOLDS
): TierGrade {
  if (score >= thresholds['S+']) return 'S+';
  if (score >= thresholds.S) return 'S';
  if (score >= thresholds['A+']) return 'A+';
  if (score >= thresholds.A) return 'A';
  if (score >= thresholds['B+']) return 'B+';
  if (score >= thresholds.B) return 'B';
  return 'C';
}

export function computeBatterComposite(stats: any, isCareer: boolean) {
  const k = isCareer ? TIER_RULES.batter.shrinkageK.career : TIER_RULES.batter.shrinkageK.season;
  const pa = stats.pa || 0;
  const reliability = pa > 0 ? pa / (pa + k) : 0;

  // EB-wOBA: 연도·리그 보정 wOBA(출루·장타·선구안의 실제 득점 가치)를 규정 풀 평균으로
  // 소표본 수축한 단일 지표. 타점(RBI)·도루(SB) 같은 팀 상황 지표는 점수에서 제외한다.
  const pop = isCareer ? EB_WOBA_POP.career : EB_WOBA_POP.season;
  const adjWoba = stats.adjWoba ?? stats.woba ?? WOBA_REF;
  const ebWoba = pop.mean + reliability * (adjWoba - pop.mean);
  const zWoba = zWinsorPop(ebWoba, [pop.mean, pop.sd] as const);
  const score = wLogistic100(zWoba);
  const scout2080 = to2080(score);

  // 스카우팅 참고 툴 — 개별 지표 참고용(티어 점수 가중치에는 사용하지 않음)
  const tpop = isCareer ? WONJU_BATTER_TOOL_POP.career : WONJU_BATTER_TOOL_POP.season;
  const isop = stats.isop ?? Math.max(0, (stats.slg || 0) - (stats.avg || 0));
  const zOps = zWinsorPop(stats.ops || 0, tpop.ops);
  const zAvg = zWinsorPop(stats.avg || 0, tpop.avg);
  const zIso = zWinsorPop(isop, tpop.isop);
  const zEye = zWinsorPop(Math.min(6, stats.bbk || 0), tpop.bbk);
  const zRbi = zWinsorPop((stats.rbi || 0) / Math.max(1, stats.g || 1), tpop.rbiG);
  const zSb = zWinsorPop((stats.sb || 0) / Math.max(1, stats.g || 1), tpop.sbG);

  return {
    score,
    scout2080,
    reliability: Math.round(reliability * 100),
    ebWoba,
    tools: {
      sWoba: zToToolScore(zWoba),
      sOps: zToToolScore(zOps),
      sAvg: zToToolScore(zAvg),
      sIso: zToToolScore(zIso),
      sEye: zToToolScore(zEye),
      sRbi: zToToolScore(zRbi),
      sSb: zToToolScore(zSb)
    }
  };
}

export function computePitcherComposite(stats: any, isCareer: boolean, eraBasis = 7) {
  const pop = isCareer ? WONJU_PITCHER_POP.career : WONJU_PITCHER_POP.season;
  const outs = stats.outs || 0;
  const ip = outs / 3;
  const era7 = outs > 0 ? (eraBasis === 7 ? stats.era : (stats.era * 7) / eraBasis) : pop.era7[0];
  const fip7 =
    outs > 0
      ? stats.fip != null
        ? eraBasis === 7
          ? stats.fip
          : (stats.fip * 7) / eraBasis
        : ((13 * (stats.hr || 0) + 3 * ((stats.bb || 0) - (stats.ibb || 0) + (stats.hbp || 0)) - 2 * (stats.so || 0)) / Math.max(0.1, ip)) *
            (7 / 9) +
          WBSA_CFIP7
      : pop.fip7[0];
  const whip = outs > 0 ? stats.whip : pop.whip[0];
  const k9 = outs > 0 ? stats.k9 : pop.k9[0];
  const bb9 = outs > 0 ? stats.bb9 : pop.bb9[0];
  const outsPerG = outs > 0 ? outs / Math.max(1, stats.g || 1) : pop.outsG[0];
  const winImp = outs > 0 ? (stats.winPct ?? 0.5) + ((stats.sv || 0) + (stats.hld || 0)) * 0.08 : pop.winImp[0];

  const zEra = zWinsorPop(era7, pop.era7, true);
  const zFip = zWinsorPop(fip7, pop.fip7, true);
  const zWhip = zWinsorPop(whip, pop.whip, true);
  const zK9 = zWinsorPop(k9, pop.k9);
  const zBb9 = zWinsorPop(bb9, pop.bb9, true);
  const zStam = zWinsorPop(outsPerG, pop.outsG);
  const zWin = zWinsorPop(winImp, pop.winImp);

  // 정석 투수 공식: 수비 무관 실력(FIP7 45%) 중심 + 실제 억제력(ERA7 30%·WHIP 15%) + 이닝 소화(10%)
  // K/9·BB/9 는 FIP7 안에 이미 반영되므로 중복 제거, 승패(winImp)는 팀 타선 운이므로 0%
  const w: Record<string, number> = TIER_RULES.pitcher.weights as Record<string, number>;
  const zRaw =
    (w.fip ?? 0) * zFip +
    (w.era ?? 0) * zEra +
    (w.whip ?? 0) * zWhip +
    (w.stamina ?? 0) * zStam;

  const k = isCareer ? TIER_RULES.pitcher.shrinkageK.career : TIER_RULES.pitcher.shrinkageK.season;
  const reliability = outs > 0 ? outs / (outs + k) : 0;
  const score = wLogistic100(reliability * zRaw);
  const scout2080 = to2080(score);
  return {
    score,
    scout2080,
    reliability: Math.round(reliability * 100),
    tools: {
      sFip: zToToolScore(zFip),
      sEra: zToToolScore(zEra),
      sWhip: zToToolScore(zWhip),
      sK9: zToToolScore(zK9),
      sBb9: zToToolScore(zBb9),
      sStam: zToToolScore(zStam),
      sWin: zToToolScore(zWin)
    }
  };
}

export function isBatterQualified(stats: any, isCareer: boolean): boolean {
  if (isCareer) return (stats.pa || 0) >= TIER_RULES.batter.qualification.minPaCareer;
  if (stats.officialQualified != null) return stats.officialQualified === true;
  return (stats.pa || 0) >= TIER_RULES.batter.qualification.minPaSeason;
}

export function isPitcherQualified(stats: any, isCareer: boolean): boolean {
  if (isCareer) return (stats.outs || 0) >= TIER_RULES.pitcher.qualification.minOutsCareer;
  if (stats.officialQualified != null) {
    return stats.officialQualified === true && stats.eraEligible !== false;
  }
  return (stats.outs || 0) >= TIER_RULES.pitcher.qualification.minOutsSeason && stats.eraEligible !== false;
}

export function computeBatterTier(stats: any, isCareer: boolean, precomputedScore?: number): TierGrade {
  if (!isBatterQualified(stats, isCareer)) return 'UNRANKED';
  const score = precomputedScore ?? computeBatterComposite(stats, isCareer).score;
  return gradeFromWScore(score);
}

export function computePitcherTier(stats: any, isCareer: boolean, eraBasis = 7, precomputedScore?: number): TierGrade {
  if (!isPitcherQualified(stats, isCareer)) return 'UNRANKED';
  const score = precomputedScore ?? computePitcherComposite(stats, isCareer, eraBasis).score;
  return gradeFromWScore(score, PITCHER_SCORE_THRESHOLDS);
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
    { code: '억제', label: `평균자책 (${eraBasis}이닝)`, value: prevent, raw: stats.era.toFixed(2) },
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
    const order: Record<string, number> = { 'S+': 8, S: 7, 'A+': 6, A: 5, 'B+': 4, B: 3, C: 2, UNRANKED: 1 };
    const diff = (order[a.tier] - order[b.tier]) * mult;
    if (diff !== 0) return diff;
    const scoreDiff = ((a.tierScore ?? 0) - (b.tierScore ?? 0)) * mult;
    if (Math.abs(scoreDiff) > 1e-6) return scoreDiff;
    return (b.stats.ops ?? -b.stats.era) - (a.stats.ops ?? -a.stats.era);
  }
  if (key === 'name') {
    const nameDiff = a.player.name.localeCompare(b.player.name, 'ko') * mult;
    if (nameDiff !== 0) return nameDiff;
    const volDiff = (b.stats.pa ?? b.stats.outs ?? 0) - (a.stats.pa ?? a.stats.outs ?? 0);
    if (volDiff !== 0) return volDiff;
    return String(a.player.id).localeCompare(String(b.player.id));
  }

  const rawA = a.stats[key];
  const rawB = b.stats[key];
  if ((rawA == null) !== (rawB == null)) return rawA == null ? 1 : -1;
  const primaryDiff = ((rawA ?? 0) - (rawB ?? 0)) * mult;
  if (Math.abs(primaryDiff) > 1e-9) return primaryDiff;

  const tieKey = key === 'eraSafe' ? 'era' : key;
  const tieList = (LEAGUE_RULES.tieBreakers as Record<string, string[]>)[tieKey];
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

export function rankLeagueTop4Batters<T extends { stats: any; tierScore?: number }>(rows: T[]) {
  return rows
    .map((r) => ({
      ...r,
      score100: r.tierScore ?? computeBatterComposite(r.stats, false).score
    }))
    .sort((a, b) => b.score100 - a.score100 || b.stats.ops - a.stats.ops || b.stats.pa - a.stats.pa)
    .slice(0, 4);
}

export function rankLeagueTop4Pitchers<T extends { stats: any; tierScore?: number }>(rows: T[], eraBasis = 7) {
  return rows
    .map((r) => ({
      ...r,
      score100: r.tierScore ?? computePitcherComposite(r.stats, false, eraBasis).score
    }))
    .sort((a, b) => b.score100 - a.score100 || a.stats.era - b.stats.era || b.stats.outs - a.stats.outs)
    .slice(0, 4);
}
