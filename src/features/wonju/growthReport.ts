// ============================================================================
// V3 E-06 — 시즌 간 성장 리포트 (같은 리그 백분위 변화 Δ)
//
//   · 직전 시즌(연도 - 1)과 현재 시즌의 '같은 리그 규정 충족자' 대비 백분위를 비교한다.
//     예: 2026 화면 = 2025 → 2026, 2027 시즌이 열리면 2026 → 2027 로 자동 전환.
//   · 새 데이터 파일 없음 — 앱이 이미 들고 있는 시즌 레코드
//     (web/seasons/{연도}.json → batters / pitchers)만 그대로 쓴다.
//   · 지표 값은 기존 계산 함수(computeBatterStats · computePitcherStats)를 재사용한다.
//   · 백분위는 scripts/build_wrapped_2026.py 의 percentile_rank 와 같은 알고리즘
//     (0~99 · 동점은 평균 순위 · 낮을수록 좋은 지표는 부호 반전)으로,
//     같은 시즌 · 같은 리그(league_group_code) 규정 충족자(officialQualified) 풀에서 매긴다.
//     → 2026 시즌 백분위는 wrapped_2026.json 공식 백분위와 일치한다(교차 검증 테스트).
//   · 직전 시즌 기록이 없으면(신입 · 복귀) 빈 상태 1줄, 두 시즌 중 규정 미달이면
//     숫자를 숨기지 않고 '표본 적음 · 참고용'으로 낮춰 보여준다.
// ============================================================================
import {
  computeBatterStats,
  computePitcherStats,
  formatInnings,
  formatRate,
  leagueFamily
} from './domain';

export type GrowthRole = 'BATTER' | 'PITCHER';

export type GrowthMetricDef = {
  key: string;
  label: string;
  desc: string;
  higherIsBetter: boolean;
};

/** 타자 6개 지표 — 공식 시즌 기록에서 바로 나오는 값만 (OPS · 타율 · 출루율 · 장타율 · K% · BB%) */
export const GROWTH_BATTER_METRICS: GrowthMetricDef[] = [
  { key: 'ops', label: 'OPS', desc: '출루율 + 장타율 (높을수록 우수)', higherIsBetter: true },
  { key: 'avg', label: '타율', desc: '안타 ÷ 타수 (높을수록 우수)', higherIsBetter: true },
  {
    key: 'obp',
    label: '출루율',
    desc: '(안타+볼넷+사구) ÷ (타수+볼넷+사구+희생플라이) (높을수록 우수)',
    higherIsBetter: true
  },
  { key: 'slg', label: '장타율', desc: '루타 ÷ 타수 (높을수록 우수)', higherIsBetter: true },
  { key: 'kpct', label: '삼진율', desc: 'K% = 삼진 ÷ 타석 (낮을수록 우수)', higherIsBetter: false },
  { key: 'bbpct', label: '볼넷율', desc: 'BB% = 볼넷 ÷ 타석 (높을수록 우수)', higherIsBetter: true }
];

/** 투수 4개 지표 — ERA(7이닝) · WHIP · 탈삼진율(K%) · 볼넷율(BB%) */
export const GROWTH_PITCHER_METRICS: GrowthMetricDef[] = [
  { key: 'era', label: 'ERA', desc: '평균자책(7이닝) (낮을수록 우수)', higherIsBetter: false },
  { key: 'whip', label: 'WHIP', desc: '(피안타+볼넷) ÷ 이닝 (낮을수록 우수)', higherIsBetter: false },
  { key: 'kpct', label: '탈삼진율', desc: 'K% = 삼진 ÷ 상대 타자 (높을수록 우수)', higherIsBetter: true },
  { key: 'bbpct', label: '볼넷율', desc: 'BB% = 볼넷 ÷ 상대 타자 (낮을수록 우수)', higherIsBetter: false }
];

export type GrowthSide = {
  year: number;
  /** 정리된 리그 이름 (예: '북원리그' · '영서리그 클래식') */
  league: string;
  /** 짧은 리그 표기 (예: '북원' · '영서') */
  leagueShort: string;
  team: string;
  qualified: boolean;
  /** '규정 충족' 또는 '규정 미달 (14/26타석)' */
  qualifiedText: string;
  /** '8경기 30타석' · '6경기 14.2이닝' */
  sampleText: string;
  /** 같은 시즌·같은 리그 규정 충족자 수 (백분위 모집단) */
  poolSize: number;
};

export type GrowthMetricRow = GrowthMetricDef & {
  beforePct: number;
  afterPct: number;
  /** afterPct - beforePct (정수 %p) */
  delta: number;
  beforeValueText: string;
  afterValueText: string;
};

export type GrowthReport =
  | {
      status: 'ready';
      role: GrowthRole;
      previous: GrowthSide;
      current: GrowthSide;
      metrics: GrowthMetricRow[];
      /** 두 시즌 중 한쪽이라도 규정 미달이면 true — 화면에서 '참고용'으로 낮춘다 */
      smallSample: boolean;
    }
  | { status: 'no-prev'; year: number; prevYear: number }
  | { status: 'hidden' };

export type MetricValues = Record<string, number | null>;

/**
 * 0~99 백분위 (높을수록 우수).
 * scripts/build_wrapped_2026.py 의 percentile_rank 와 같은 알고리즘 — 동점은 평균 순위,
 * 반올림은 파이썬 round() 와 같은 짝수 반올림(round half to even). 표본 2명 미만이면 null.
 */
export function percentileRank(values: number[], x: number): number | null {
  const n = values.length;
  if (n < 2) return null;
  const eps = 1e-9;
  let below = 0;
  let tied = 0;
  for (const v of values) {
    if (v < x - eps) below += 1;
    else if (Math.abs(v - x) <= eps) tied += 1;
  }
  const rankAvg = below + (tied + 1) / 2;
  const raw = (100 * (rankAvg - 1)) / (n - 1);
  const floor = Math.floor(raw);
  const frac = raw - floor;
  let rounded: number;
  if (frac > 0.5) rounded = floor + 1;
  else if (frac < 0.5) rounded = floor;
  else rounded = floor % 2 === 0 ? floor : floor + 1;
  return Math.max(0, Math.min(99, rounded));
}

/** Δ 표기 — '+8%p ↑' / '−5%p ↓' / 변화 없음 '–' */
export function formatGrowthDelta(delta: number): string {
  if (delta > 0) return `+${delta}%p ↑`;
  if (delta < 0) return `−${Math.abs(delta)}%p ↓`;
  return '–';
}

function formatMetricValue(key: string, v: number): string {
  if (key === 'kpct' || key === 'bbpct') return `${(v * 100).toFixed(1)}%`;
  if (key === 'era' || key === 'whip') return v.toFixed(2);
  return formatRate(v);
}

/** 시즌 레코드 1개의 지표 값 — 기존 계산 함수(computeBatterStats · computePitcherStats) 재사용 */
export function growthMetricsForRecord(role: GrowthRole, rec: any): MetricValues {
  if (role === 'BATTER') {
    const s: any = computeBatterStats([rec]);
    const ab = Number(s.ab) || 0;
    const pa = Number(s.pa) || 0;
    const obpDen = ab + (Number(s.bb) || 0) + (Number(s.hbp) || 0) + (Number(s.sf) || 0);
    return {
      ops: ab > 0 ? s.ops : null,
      avg: ab > 0 ? s.avg : null,
      obp: obpDen > 0 ? s.obp : null,
      slg: ab > 0 ? s.slg : null,
      kpct: pa > 0 ? (Number(s.so) || 0) / pa : null,
      bbpct: pa > 0 ? (Number(s.bb) || 0) / pa : null
    };
  }
  const s: any = computePitcherStats([rec], 7);
  const outs = Number(s.outs) || 0;
  const bf = s.bfTotal != null ? Number(s.bfTotal) : 0;
  return {
    era: outs > 0 ? s.era : null,
    whip: outs > 0 ? s.whip : null,
    kpct: bf > 0 ? (Number(s.so) || 0) / bf : null,
    bbpct: bf > 0 ? (Number(s.bb) || 0) / bf : null
  };
}

function leagueKeyOf(rec: any): string {
  const code = String(rec?.leagueGroupCode ?? '').trim();
  if (code) return `code:${code}`;
  return `name:${leagueFamily(String(rec?.league || ''))}`;
}

function cleanLeagueName(league: string): string {
  const cleaned = String(league || '')
    .replace(/^\d{4}\s*/, '')
    .trim();
  return cleaned || '리그 정보 없음';
}

function shortLeagueLabel(league: string): string {
  const cleaned = cleanLeagueName(league);
  if (cleaned.includes('북원')) return '북원';
  if (cleaned.includes('영서')) return '영서';
  return cleaned.replace(/리그.*$/, '').trim() || cleaned;
}

/** 그 시즌 그 리그의 규정 충족자(officialQualified) 풀 — wrapped 공식 백분위와 같은 모집단 */
export function buildSeasonPercentilePool(
  role: GrowthRole,
  year: number,
  leagueKey: string,
  allPlayers: any[]
): MetricValues[] {
  const out: MetricValues[] = [];
  for (const p of allPlayers || []) {
    const seasons = p?.seasons;
    if (!Array.isArray(seasons)) continue;
    for (const s of seasons) {
      if (Number(s?.year) !== year) continue;
      if (leagueKeyOf(s) !== leagueKey) continue;
      if (s.officialQualified !== true) continue;
      out.push(growthMetricsForRecord(role, s));
    }
  }
  return out;
}

const buildPool = buildSeasonPercentilePool;

/** 그 시즌에 실제 기록이 있는 레코드인지 (타자 = 타석 1 이상 · 투수 = 아웃 1 이상) */
function hasRecord(role: GrowthRole, rec: any): boolean {
  if (!rec) return false;
  return role === 'BATTER' ? (Number(rec.pa) || 0) > 0 : (Number(rec.outs) || 0) > 0;
}

/** 한 시즌에 리그 기록이 둘 이상이면 주 소속(경기 수 → 타석/아웃 수 → 규정 충족) 순으로 하나를 고른다 */
function pickPrimary(role: GrowthRole, records: any[]): any {
  const sampleKey = role === 'BATTER' ? 'pa' : 'outs';
  return [...records].sort((a, b) => {
    const g = (Number(b.g) || 0) - (Number(a.g) || 0);
    if (g !== 0) return g;
    const p = (Number(b[sampleKey]) || 0) - (Number(a[sampleKey]) || 0);
    if (p !== 0) return p;
    return Number(b.officialQualified === true) - Number(a.officialQualified === true);
  })[0];
}

function makeSide(role: GrowthRole, rec: any, year: number, poolSize: number): GrowthSide {
  const qualified = rec.officialQualified === true;
  const g = Number(rec.g) || 0;
  const league = cleanLeagueName(String(rec.league || ''));
  let sampleText: string;
  let qualifiedText: string;
  if (role === 'BATTER') {
    const pa = Number(rec.pa) || 0;
    const req = Number(rec.requiredPa);
    sampleText = `${g}경기 ${pa}타석`;
    qualifiedText = qualified ? '규정 충족' : req > 0 ? `규정 미달 (${pa}/${req}타석)` : '규정 미달';
  } else {
    const outs = Number(rec.outs) || 0;
    const req = Number(rec.requiredOuts);
    sampleText = `${g}경기 ${formatInnings(outs)}이닝`;
    qualifiedText = qualified ? '규정 충족' : req > 0 ? `규정 미달 (${outs}/${req}아웃)` : '규정 미달';
  }
  return {
    year,
    league,
    leagueShort: shortLeagueLabel(league),
    team: String(rec.team || ''),
    qualified,
    qualifiedText,
    sampleText,
    poolSize
  };
}

export type ComputeGrowthReportArgs = {
  role: GrowthRole;
  /** 프로필 조회 기간(시즌 연도 'YYYY') — 'ALL' 이거나 숫자가 아니면 hidden */
  season: string;
  /** 선택한 선수의 그 역할 전체 시즌 레코드 (selectedPlayer.seasons) */
  playerSeasons: any[];
  /** 같은 역할 전체 선수 (batters 또는 pitchers) — 이미 로드된 시즌 레코드에서 풀을 만든다 */
  allPlayers: any[];
};

export function computeGrowthReport({
  role,
  season,
  playerSeasons,
  allPlayers
}: ComputeGrowthReportArgs): GrowthReport {
  const m = /^(\d{4})$/.exec(String(season ?? '').trim());
  if (!m) return { status: 'hidden' };
  const year = Number(m[1]);
  const prevYear = year - 1;
  const records = Array.isArray(playerSeasons) ? playerSeasons : [];

  const currentRecords = records.filter((r) => Number(r?.year) === year && hasRecord(role, r));
  if (currentRecords.length === 0) return { status: 'hidden' };
  const currentRec = pickPrimary(role, currentRecords);

  const prevRecords = records.filter((r) => Number(r?.year) === prevYear && hasRecord(role, r));
  if (prevRecords.length === 0) return { status: 'no-prev', year, prevYear };

  // 같은 리그 비교 — 리그 코드(league_group_code)는 시즌마다 새로 붙으므로(2025 북원 35 · 2026 북원 37)
  // 시즌을 넘어서는 비교는 리그 '이름'(→ 계열: 북원 · 영서)으로 고른다:
  //   ① 직전 시즌의 같은 이름 리그 → ② 같은 계열(영서 클래식/챌린저 등) → ③ 직전 시즌 주 소속
  const curKey = leagueKeyOf(currentRec);
  const curLeague = cleanLeagueName(String(currentRec.league || ''));
  const curFamily = leagueFamily(curLeague);
  const exactLeaguePrev = prevRecords.filter((r) => cleanLeagueName(String(r.league || '')) === curLeague);
  const familyPrev = prevRecords.filter((r) => leagueFamily(cleanLeagueName(String(r.league || ''))) === curFamily);
  const prevRec = pickPrimary(
    role,
    exactLeaguePrev.length > 0 ? exactLeaguePrev : familyPrev.length > 0 ? familyPrev : prevRecords
  );

  const prevPool = buildPool(role, prevYear, leagueKeyOf(prevRec), allPlayers);
  const currPool = buildPool(role, year, curKey, allPlayers);
  if (prevPool.length < 2 || currPool.length < 2) return { status: 'hidden' };

  const prevVals = growthMetricsForRecord(role, prevRec);
  const currVals = growthMetricsForRecord(role, currentRec);
  const defs = role === 'BATTER' ? GROWTH_BATTER_METRICS : GROWTH_PITCHER_METRICS;
  const metrics: GrowthMetricRow[] = [];

  for (const def of defs) {
    const before = prevVals[def.key];
    const after = currVals[def.key];
    if (before == null || after == null) continue;
    if (!Number.isFinite(before) || !Number.isFinite(after)) continue;
    const sign = def.higherIsBetter ? 1 : -1;
    const prevPoolVals: number[] = [];
    for (const v of prevPool) {
      const x = v[def.key];
      if (x != null && Number.isFinite(x)) prevPoolVals.push(x * sign);
    }
    const currPoolVals: number[] = [];
    for (const v of currPool) {
      const x = v[def.key];
      if (x != null && Number.isFinite(x)) currPoolVals.push(x * sign);
    }
    const beforePct = percentileRank(prevPoolVals, before * sign);
    const afterPct = percentileRank(currPoolVals, after * sign);
    if (beforePct == null || afterPct == null) continue;
    metrics.push({
      ...def,
      beforePct,
      afterPct,
      delta: afterPct - beforePct,
      beforeValueText: formatMetricValue(def.key, before),
      afterValueText: formatMetricValue(def.key, after)
    });
  }
  if (metrics.length === 0) return { status: 'hidden' };

  const previous = makeSide(role, prevRec, prevYear, prevPool.length);
  const current = makeSide(role, currentRec, year, currPool.length);
  return {
    status: 'ready',
    role,
    previous,
    current,
    metrics,
    smallSample: !previous.qualified || !current.qualified
  };
}
