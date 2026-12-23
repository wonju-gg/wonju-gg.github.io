// 박스스코어 기반 선발 라인업 기본값 + 추정 실책(ROE) 기반 수비 포지션 배정 엔진.
// 데이터: public/data/games/lineup_defense.json (scripts/build_lineup_defense.py 산출)
//
// 정석 수리통계 모델 요약
//  - 실책률: 선수×포지션 추정 실책 e ~ Poisson(λ·g), 사전 λ ~ Gamma(shape=K_pos·μ_pos, rate=K_pos)
//            (포지션별 K_pos 는 Gamma-Poisson marginal MLE, [10, 80] 안정화; meta.kPos)
//            사후평균 λ̂ = (e + K_pos·μ_pos) / (g + K_pos)  ← 경기(g) 단위
//  - 노출량: 타구 기회(chances, boxscore pa[3]) 기반 — 경기 수 g 대신
//            ch / lgCh[pos] (리그 평균 기회/선발경기로 환산한 경기-등가 노출) 사용
//  - 목적함수: EDRS(기대실점 절감, runs) = −R_per_E × (λ̂ − μ_pos) × 노출량
//              + 약한 경험 안정화 항 (해당 포지션 선발 경험)

import type { FieldPosCode } from './components/FieldLineupBoard';
import type { LineupDefenseData, PlayerBoxMeta } from './math/mathData';

export type DefensePosCode = FieldPosCode;

/** lineup_defense.json meta.positions 와 동일한 순서 */
export const DEFENSE_POS_ORDER: DefensePosCode[] = [
  'C',
  '1B',
  '2B',
  '3B',
  'SS',
  'LF',
  'CF',
  'RF',
  'P',
  'DH',
];

/**
 * 수비 난이도(실책 부담) 가중치 — 2024~2026 3시즌 pooled 타구 기회당 추정 실책률 실측 순서로 교정.
 *   3B .185 > 1B .148 ≈ SS .139 > 2B .124 > C .045 ≈ P .041 > RF .031 > LF .017 > CF .012
 * (3B=1.0 으로 정규화). 힌트의 이동 추천 정렬과 경험·난이도 보조 계산에 사용한다.
 */
export const DEFENSE_BURDEN: Record<DefensePosCode, number> = {
  '3B': 1.0,
  '1B': 0.8,
  SS: 0.75,
  '2B': 0.67,
  C: 0.24,
  P: 0.22,
  RF: 0.16,
  LF: 0.09,
  CF: 0.06,
  DH: 0.0,
};

/** meta.kPos 가 없을 때 쓰는 안전 fallback 사전 경기 수 (고정 K=3 폐기) */
export const DEFAULT_K_POS = 15;
/** meta.rPerE.pooled 가 없을 때 쓰는 안전 fallback (실책 1개당 실점, 3년 pooled ≈ 1.61) */
export const DEFAULT_R_PER_E = 1.6;
/** 경험 안정화 항 기본 상수 (meta.scoring 이 없을 때) */
export const EXPERIENCE_WEIGHT = 0.8;
export const EXPERIENCE_CAP = 8;
export const PRIMARY_BONUS = 0.02;

const META_RAW_KEYS: Record<DefensePosCode, string[]> = {
  C: ['포'],
  '1B': ['一', '일'],
  '2B': ['二', '이'],
  '3B': ['三', '삼'],
  SS: ['유'],
  LF: ['좌'],
  CF: ['중'],
  RF: ['우'],
  P: ['투'],
  DH: ['지'],
};

export interface DefensePosStat {
  /** 시즌 가중 선발 경기 수 */
  g: number;
  /** 시즌 가중 추정 실책 합 (ROE 귀속) */
  e: number;
  /** 시즌 가중 추정 무실책 경기 */
  z: number;
  /** 시즌 가중 타구 기회 수 (boxscore pa[3] 수비 포지션) */
  ch: number;
}

export interface DefenseContext {
  clubId: string;
  clubName: string;
  /** 가중에 사용된 시즌 */
  seasons: { season: string; weight: number }[];
  /** playerId -> pos -> 가중 스탯 */
  stats: Map<string, Map<string, DefensePosStat>>;
  /** 시즌 가중 리그 평균 추정 실책 / 선발 경기 (포지션별) — μ_pos */
  lg: Record<string, number>;
  /** 시즌 가중 리그 평균 타구 기회 / 선발 경기 (포지션별) */
  lgCh: Record<string, number>;
  /** 시즌 가중 리그 평균 추정 실책 / 타구 기회 (포지션별) */
  muCh: Record<string, number>;
  /** 포지션별 Gamma-Poisson EB 사전 경기수 K_pos */
  kPos: Record<string, number>;
  /** 실책 1개당 실점 R_per_E (연도 pooled) */
  rPerE: number;
  /** 경험 안정화 항 상수 */
  expWeight: number;
  expCap: number;
  primaryBonus: number;
  /** 최근성 지수 감쇠 반감기(일) — 표시용 */
  recencyHalfLifeDays: number;
}

export interface DefenseAssignmentChange {
  id: string;
  name: string;
  from: DefensePosCode | null;
  to: DefensePosCode;
  reason: string;
}

export interface DefenseAssignmentResult {
  positions: Record<string, FieldPosCode>;
  changes: DefenseAssignmentChange[];
}

export interface DefenseRiskHint {
  id: string;
  name: string;
  pos: DefensePosCode;
  /** Empirical-Bayes 사후평균 추정 실책/선발경기 */
  ePerG: number;
  lg: number;
  g: number;
  /** 가중 추정 실책 합 */
  e: number;
  ratio: number;
  /** Poisson 상단 p-value P(X ≥ e | mean g·μ_pos) */
  pValue: number;
  /** 사후확률 P(λ > μ_pos | data) — Gamma(K_pos·μ + e, K_pos + g) */
  postProb: number;
  /** 사용된 사전 경기수 K_pos */
  k: number;
  level: 'high' | 'watch';
  targets: DefensePosCode[];
}

function metaPosStarts(
  meta: PlayerBoxMeta | undefined,
  pos: DefensePosCode,
): number {
  if (!meta) return 0;
  const src = meta.pos_starts || meta.pos_all || {};
  let total = 0;
  for (const k of META_RAW_KEYS[pos] || [])
    total += Number((src as Record<string, number>)[k] || 0);
  return total;
}

/** Lanczos approximation of log Γ(x) */
function logGamma(x: number): number {
  if (x < 0.5) {
    // reflection: Γ(x)Γ(1−x) = π / sin(πx)
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  const xm = x - 1;
  let a = c[0];
  const t = xm + g + 0.5;
  for (let i = 1; i < g + 2; i += 1) a += c[i] / (xm + i);
  return (
    0.5 * Math.log(2 * Math.PI) + (xm + 0.5) * Math.log(t) - t + Math.log(a)
  );
}

/** 정규화 상부 불완전 감마 Q(a, x) = P(X > x) for X ~ Gamma(shape=a, rate=1) */
export function gammaQ(a: number, x: number): number {
  if (x <= 0) return 1;
  if (a <= 0) return 0;
  if (x < a + 1) {
    // series for P(a,x)
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 0; n < 2000; n += 1) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-15) break;
    }
    const p = sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
    return Math.max(0, Math.min(1, 1 - p));
  }
  // continued fraction for Q(a,x)
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 2000; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  return Math.max(
    0,
    Math.min(1, h * Math.exp(-x + a * Math.log(x) - logGamma(a))),
  );
}

/** 정규화 하부 불완전 감마 P(a, x) = 1 − Q(a, x) */
export function gammaP(a: number, x: number): number {
  return 1 - gammaQ(a, x);
}

/**
 * Poisson 상단 p-value: P(X ≥ e | mean = m) — 실책이 기대보다 많이 나온 쪽의 단측 p.
 * (연속 근사: X ~ Poisson(m) 일 때 P(X ≥ e) ≈ P(e, m) = 1 − Q(e, m))
 */
export function poissonUpperP(e: number, mean: number): number {
  if (e <= 0) return 1;
  if (mean <= 0) return 1;
  return Math.max(0, Math.min(1, gammaP(e, mean)));
}

/**
 * 사후확률 P(λ > μ | data) — λ | data ~ Gamma(shape = K·μ + e, rate = K + g)
 * (사전 λ ~ Gamma(shape=K·μ, rate=K), 관측 e ~ Poisson(λ·g)).
 */
export function posteriorAboveMean(
  g: number,
  e: number,
  mu: number,
  k: number,
): number {
  if (mu <= 0) return 0;
  return gammaQ(k * mu + e, mu * (k + g));
}

export function resolveDefenseClubId(
  data: LineupDefenseData | null | undefined,
  teamName: string | undefined,
  year: string,
): string | null {
  if (!data || !teamName) return null;
  if (year && year !== 'ALL') {
    const hit = data.teamMap?.[year]?.[teamName];
    if (hit) return hit;
  }
  const seasons = [...(data.meta?.seasons || [])].sort(
    (a, b) => Number(b) - Number(a),
  );
  for (const s of seasons) {
    const hit = data.teamMap?.[s]?.[teamName];
    if (hit) return hit;
  }
  return null;
}

function seasonWeights(
  data: LineupDefenseData,
  year: string,
  statWindow: '2yr' | '1yr',
): { season: string; weight: number }[] | null {
  const seasons = data.meta?.seasons || [];
  if (year === 'ALL') {
    const desc = [...seasons].sort((a, b) => Number(b) - Number(a));
    return desc.map((s, i) => ({ season: s, weight: Math.pow(0.6, i) }));
  }
  if (!seasons.includes(year)) return null;
  if (statWindow === '1yr') return [{ season: year, weight: 1 }];
  const prev = String(Number(year) - 1);
  const out: { season: string; weight: number }[] = [
    { season: year, weight: 1 },
  ];
  if (seasons.includes(prev)) out.push({ season: prev, weight: 0.6 });
  return out;
}

/** 팀/시즌에 맞는 시즌 가중 수비 컨텍스트를 만든다. 데이터가 없으면 null (기존 배정으로 폴백). */
export function buildDefenseContext(
  data: LineupDefenseData | null | undefined,
  teamName: string | undefined,
  year: string,
  statWindow: '2yr' | '1yr',
): DefenseContext | null {
  if (!data || !teamName) return null;
  const clubId = resolveDefenseClubId(data, teamName, year);
  if (!clubId) return null;
  const club = data.clubs?.[clubId];
  if (!club) return null;
  const weights = seasonWeights(data, year, statWindow);
  if (!weights || weights.length === 0) return null;

  const weightSum = weights.reduce((s, w) => s + w.weight, 0) || 1;
  const stats = new Map<string, Map<string, DefensePosStat>>();
  for (const { season, weight } of weights) {
    const arr = club.ps?.[season] || [];
    for (const [pidx, entries] of arr) {
      const pid = club.p[pidx];
      if (!pid) continue;
      let m = stats.get(pid);
      if (!m) {
        m = new Map<string, DefensePosStat>();
        stats.set(pid, m);
      }
      for (const entry of entries) {
        const [posIdx, g, e, z, ch] = entry;
        const pos = DEFENSE_POS_ORDER[posIdx];
        if (!pos) continue;
        const cur = m.get(pos) || { g: 0, e: 0, z: 0, ch: 0 };
        cur.g += g * weight;
        cur.e += e * weight;
        cur.z += z * weight;
        cur.ch += (ch ?? 0) * weight;
        m.set(pos, cur);
      }
    }
  }

  const lg: Record<string, number> = {};
  const lgCh: Record<string, number> = {};
  const muCh: Record<string, number> = {};
  for (const pos of DEFENSE_POS_ORDER) {
    lg[pos] = 0;
    lgCh[pos] = 0;
    muCh[pos] = 0;
  }
  for (const { season, weight } of weights) {
    const arr = data.lgPos?.[season];
    const arrCh = data.lgCh?.[season];
    const arrMu = data.muCh?.[season];
    for (let i = 0; i < DEFENSE_POS_ORDER.length; i += 1) {
      const pos = DEFENSE_POS_ORDER[i];
      if (arr) lg[pos] += (arr[i] || 0) * weight;
      if (arrCh) lgCh[pos] += (arrCh[i] || 0) * weight;
      if (arrMu) muCh[pos] += (arrMu[i] || 0) * weight;
    }
  }
  for (const pos of DEFENSE_POS_ORDER) {
    lg[pos] = lg[pos] / weightSum;
    lgCh[pos] = lgCh[pos] / weightSum;
    muCh[pos] = muCh[pos] / weightSum;
  }

  // 포지션별 EB 사전 경기수 K_pos (없으면 안전 fallback 15)
  const kPos: Record<string, number> = {};
  for (const pos of DEFENSE_POS_ORDER) {
    const raw = Number(data.meta?.kPos?.[pos]);
    kPos[pos] = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_K_POS;
  }
  const rPerE = Number(data.meta?.rPerE?.pooled) || DEFAULT_R_PER_E;
  const scoring = data.meta?.scoring || {};
  const expWeight =
    Number.isFinite(Number(scoring.expWeight)) && scoring.expWeight != null
      ? Number(scoring.expWeight)
      : EXPERIENCE_WEIGHT;
  const expCap =
    Number.isFinite(Number(scoring.expCap)) && scoring.expCap != null
      ? Number(scoring.expCap)
      : EXPERIENCE_CAP;
  const primaryBonus =
    Number.isFinite(Number(scoring.primaryBonus)) && scoring.primaryBonus != null
      ? Number(scoring.primaryBonus)
      : PRIMARY_BONUS;
  const recencyHalfLifeDays = Number(data.meta?.recency?.halfLifeDays) || 120;

  return {
    clubId,
    clubName: club.name || clubId,
    seasons: weights,
    stats,
    lg,
    lgCh,
    muCh,
    kPos,
    rPerE,
    expWeight,
    expCap,
    primaryBonus,
    recencyHalfLifeDays,
  };
}

/** 포지션별 EB 사전 경기수 K_pos (fallback 15) */
export function kPosFor(
  ctx: DefenseContext | null | undefined,
  pos: DefensePosCode,
): number {
  const v = ctx?.kPos?.[pos];
  return Number.isFinite(v) && (v as number) > 0 ? (v as number) : DEFAULT_K_POS;
}

/** Empirical-Bayes 수축 추정 실책/경기 = (estE + K·μ_pos) / (g + K) (기본 K = DEFAULT_K_POS) */
export function shrunkEPerG(
  g: number,
  e: number,
  lg: number,
  k: number = DEFAULT_K_POS,
): number {
  return (e + k * lg) / (g + k);
}

/** 포지션별 기회 기반 노출량(경기-등가): ch / lgCh[pos], 자료가 없으면 g */
export function chanceBasedExposure(
  g: number,
  ch: number,
  ctx: DefenseContext | null | undefined,
  pos: DefensePosCode,
): number {
  const lgc = ctx?.lgCh?.[pos] ?? 0;
  if (g > 0 && ch > 0 && lgc > 0) return ch / lgc;
  return g;
}

/**
 * (선수, 포지션) EDRS — 기대 실점 절감(runs).
 *   EDRS = −R_per_E × (λ̂_{i,pos} − μ_pos) × 노출량
 * λ̂ 는 포지션별 EB 사후평균, 노출량은 타구 기회 기반 경기-등가(ch / lgCh[pos]).
 * 추정 실책이 리그 평균보다 적으면 +, 많으면 − (실점 단위).
 */
export function defensePosEDRS(
  playerId: string,
  pos: DefensePosCode,
  ctx: DefenseContext | null | undefined,
): number {
  if (!ctx || pos === 'DH') return 0;
  const st = ctx.stats.get(playerId)?.get(pos);
  const g = st?.g ?? 0;
  if (g <= 0) return 0;
  const e = st?.e ?? 0;
  const ch = st?.ch ?? 0;
  const mu = ctx.lg[pos] ?? 0;
  if (mu <= 0) return 0;
  const k = kPosFor(ctx, pos);
  const lam = shrunkEPerG(g, e, mu, k);
  const expo = chanceBasedExposure(g, ch, ctx, pos);
  return -(lam - mu) * ctx.rPerE * expo;
}

/** (선수, 포지션) 배정 점수(실점 단위) — 높을수록 그 포지션에 배정하는 것이 낫다. */
export function defensePosScore(
  playerId: string,
  pos: DefensePosCode,
  ctx: DefenseContext | null | undefined,
  playersMetaMap: Record<string, PlayerBoxMeta> | null | undefined,
  starterPitcherId?: string | null,
): number {
  let score = 0;

  // ① EDRS(기대 실점 절감, 실점 단위): −R_per_E × (λ̂ − μ_pos) × 기회 기반 노출량
  score += defensePosEDRS(playerId, pos, ctx);

  // ② 약한 경험 안정화 항: 해당 포지션 선발 경험(숙련도). 미경험 자리를 무리하게 배정하지 않도록.
  const st = ctx?.stats.get(playerId)?.get(pos);
  const g = st?.g ?? 0;
  if (g > 0) {
    const expWeight = ctx?.expWeight ?? EXPERIENCE_WEIGHT;
    const expCap = ctx?.expCap ?? EXPERIENCE_CAP;
    score += expWeight * Math.min(1, g / expCap);
    const pm = ctx?.stats.get(playerId);
    if (pm) {
      let mx = 0;
      for (const v of pm.values()) mx = Math.max(mx, v.g);
      if (g === mx) score += ctx?.primaryBonus ?? PRIMARY_BONUS;
    }
  }

  // ③ 통산 경험 보조 (players_meta, 약하게)
  score +=
    0.15 * Math.min(1, metaPosStarts(playersMetaMap?.[playerId], pos) / 15);

  // 선발 투수로 지정된 선수는 P 배정을 우선
  if (pos === 'P' && starterPitcherId && playerId === starterPitcherId)
    score += 0.5;

  return score;
}

/**
 * 팀의 시즌 기본 선발 라인업 (박스스코어 실제 주전 자리, 최근성 가중 P(start) 상위 10인).
 * 반환 ids 는 타순(평균 슬롯) 순서.
 *
 * 9인 라인업(slotCount=9)은 유효한 수비 9인(8수비 + P 또는 DH)을 유지해야 하므로
 * fmt 로 DH/P 를 기계적으로 지우지 않고, ds 10인 중 P·DH 배정 2명 중 최근성 가중 선발률
 * (wStart)이 낮은 1명만 제외한다(동률이면 fmt 기준: DH 주력 팀은 P, 투수 타격 팀은 DH 제외).
 */
export function buildDefaultStarters(
  data: LineupDefenseData | null | undefined,
  teamName: string | undefined,
  year: string,
  slotCount: 9 | 10,
  validIds?: Set<string>,
): {
  ids: string[];
  positions: Record<string, FieldPosCode>;
  pitcherId: string | null;
  season: string;
} | null {
  if (!data || !teamName) return null;
  const clubId = resolveDefenseClubId(data, teamName, year);
  if (!clubId) return null;
  const club = data.clubs?.[clubId];
  if (!club) return null;

  const dsSeasons = Object.keys(club.ds || {});
  if (dsSeasons.length === 0) return null;
  let season: string | null = null;
  if (year === 'ALL') {
    // 역대 통산: 가장 최근 시즌의 실제 주전 라인업을 기본값으로
    const sorted = [...dsSeasons].sort((a, b) => Number(b) - Number(a));
    season = sorted[0] || null;
  } else if (club.ds?.[year]) {
    season = year;
  } else {
    // 저장 범위 밖 시즌(2023년 이전)은 기존 자동 배정으로 폴백
    return null;
  }
  if (!season) return null;

  const entries = club.ds[season] || [];
  const dhDominant = (club.fmt?.[season] ?? 0) === 1;

  type DsEntry = { pid: string; pos: DefensePosCode; wStart: number };
  const list: DsEntry[] = [];
  let pitcherId: string | null = null;
  for (const row of entries) {
    const [pidx, posIdx, wStartRaw] = row;
    const pid = club.p[pidx];
    const pos = DEFENSE_POS_ORDER[posIdx];
    if (!pid || !pos) continue;
    list.push({
      pid,
      pos,
      wStart: typeof wStartRaw === 'number' ? wStartRaw : 0,
    });
    if (pos === 'P') pitcherId = pid;
  }
  if (list.length === 0) return null;

  let filtered: DsEntry[] = list;
  if (slotCount === 9 && list.length > 9) {
    const pEntry = list.find((e) => e.pos === 'P');
    const dhEntry = list.find((e) => e.pos === 'DH');
    let drop: DsEntry | null = null;
    if (pEntry && dhEntry) {
      const diff = dhEntry.wStart - pEntry.wStart;
      if (Math.abs(diff) > 1e-9) drop = diff < 0 ? dhEntry : pEntry;
      else drop = dhDominant ? pEntry : dhEntry;
    } else if (pEntry || dhEntry) {
      drop = pEntry || dhEntry || null;
    } else {
      drop = [...list].sort((a, b) => a.wStart - b.wStart)[0] || null;
    }
    if (drop) filtered = list.filter((e) => e !== drop);
  }

  const positions: Record<string, FieldPosCode> = {};
  const ids: string[] = [];
  for (const e of filtered) {
    if (validIds && !validIds.has(e.pid)) continue;
    ids.push(e.pid);
    positions[e.pid] = e.pos;
  }
  if (ids.length === 0) return null;
  return { ids, positions, pitcherId, season };
}

/** 실책 최소화 자동 배정: (선수 × 포지션) EDRS 점수 최대화 — 비트마스크 DP 로 최적 배정. */
export function autoAssignDefense(
  lineupIds: string[],
  slotCount: 9 | 10,
  starterPitcherId: string | null | undefined,
  ctx: DefenseContext,
  playersMetaMap: Record<string, PlayerBoxMeta> | null | undefined,
  prevPositions?: Record<string, FieldPosCode>,
  nameOf?: (id: string) => string,
): DefenseAssignmentResult {
  const pool: FieldPosCode[] =
    slotCount === 10
      ? ['C', 'SS', '2B', '3B', '1B', 'CF', 'LF', 'RF', 'DH', 'P']
      : starterPitcherId && lineupIds.includes(starterPitcherId)
        ? ['P', 'C', 'SS', '2B', '3B', '1B', 'CF', 'LF', 'RF']
        : ['C', 'SS', '2B', '3B', '1B', 'CF', 'LF', 'RF', 'DH'];

  const ids = lineupIds.slice(0, Math.min(lineupIds.length, pool.length));
  const n = ids.length;
  const k = Math.min(pool.length, n);
  const positions = pool.slice(0, k);

  const positions_out: Record<string, FieldPosCode> = {};
  if (n === 0 || k === 0) return { positions: positions_out, changes: [] };

  // score matrix
  const w: number[][] = ids.map((id) =>
    positions.map((pos) =>
      defensePosScore(id, pos, ctx, playersMetaMap, starterPitcherId),
    ),
  );

  // DP over subsets of positions (k <= 10 -> 1024 masks)
  const NEG = -1e9;
  const size = 1 << k;
  let dp = new Array<number>(size).fill(NEG);
  dp[0] = 0;
  const par: (number | null)[][] = Array.from({ length: n }, () =>
    new Array<number | null>(size).fill(null),
  );
  for (let i = 0; i < n; i += 1) {
    const ndp = dp.slice();
    for (let mask = 0; mask < size; mask += 1) {
      if (dp[mask] <= NEG / 2) continue;
      for (let j = 0; j < k; j += 1) {
        if (mask & (1 << j)) continue;
        const nm = mask | (1 << j);
        const v = dp[mask] + w[i][j];
        if (v > ndp[nm]) {
          ndp[nm] = v;
          par[i][nm] = (mask << 4) | j;
        }
      }
    }
    dp = ndp;
  }
  // 모든 포지션을 정확히 한 번씩 채우는 완전 배정(full mask)을 목표로 한다.
  // (합이 음수여도 라인업은 9/10개 포지션을 모두 채워야 하므로 부분 배정으로 후퇴하지 않는다)
  const fullMask = size - 1;
  let mask = fullMask;
  for (let i = n - 1; i >= 0; i -= 1) {
    const p = par[i][mask];
    if (p != null) {
      const prevMask = p >> 4;
      const j = p & 15;
      positions_out[ids[i]] = positions[j];
      mask = prevMask;
    }
  }
  // fill any player left unassigned (should not happen when n === k)
  for (const id of ids) {
    if (!positions_out[id]) {
      const free = positions.find(
        (p) => !Object.values(positions_out).includes(p),
      );
      positions_out[id] = free || 'DH';
    }
  }

  // 변경 사유 계산
  const changes: DefenseAssignmentChange[] = [];
  if (prevPositions) {
    for (const id of ids) {
      const from = prevPositions[id] || null;
      const to = positions_out[id];
      if (from === to) continue;
      changes.push({
        id,
        name: nameOf ? nameOf(id) : id,
        from,
        to,
        reason: describeDefenseChange(id, from, to, ctx),
      });
    }
  }
  return { positions: positions_out, changes };
}

function describeDefenseChange(
  id: string,
  from: DefensePosCode | null,
  to: DefensePosCode,
  ctx: DefenseContext,
): string {
  const fStat = from ? ctx.stats.get(id)?.get(from) : undefined;
  const tStat = ctx.stats.get(id)?.get(to);
  const fg = fStat?.g ?? 0;
  const fe = fStat?.e ?? 0;
  const tg = tStat?.g ?? 0;
  const te = tStat?.e ?? 0;
  const fLg = from ? (ctx.lg[from] ?? 0) : 0;
  const tLg = ctx.lg[to] ?? 0;
  const fLam = shrunkEPerG(fg, fe, fLg, kPosFor(ctx, from || 'DH'));
  const tLam = shrunkEPerG(tg, te, tLg, kPosFor(ctx, to));
  const fEdrs = from ? defensePosEDRS(id, from, ctx) : 0;
  const tEdrs = defensePosEDRS(id, to, ctx);

  if (to === 'DH') return '수비 부담 없는 지명타자 배치 · EDRS 0';
  if (from && fg >= 2 && fLg > 0 && fLam - fLg >= 0.03) {
    return `추정 실책 ${fLam.toFixed(2)}/G · 리그 ${fLg.toFixed(2)}/G → ${to} ${tLam.toFixed(2)}/G · EDRS ${tEdrs >= 0 ? '+' : ''}${tEdrs.toFixed(2)}점`;
  }
  if (tg > fg + 0.5) return `${to} 선발 경험 ${Math.round(tg)}경기 우선 · EDRS ${tEdrs >= 0 ? '+' : ''}${tEdrs.toFixed(2)}점`;
  if (tEdrs > fEdrs + 0.05)
    return `기대실점 EDRS ${fEdrs >= 0 ? '+' : ''}${fEdrs.toFixed(2)} → ${tEdrs >= 0 ? '+' : ''}${tEdrs.toFixed(2)}점`;
  return `${to} 재배치 · EDRS ${tEdrs >= 0 ? '+' : ''}${tEdrs.toFixed(2)}점`;
}

/**
 * 팀 내 "실책 위험" 추천 힌트 — 현재 배치 기준 리그 평균 대비 추정 실책이 유의하게 높은 선수.
 *
 * 유의성 게이트(오탐 억제):
 *   - 사후확률 P(λ > μ_pos | data) ≥ 0.80   (포지션별 EB K_pos 사전; Gamma(K·μ+e, K+g))
 *   - Poisson 단측 p = P(X ≥ e | mean = g·μ_pos) < 0.10
 *   - high: P ≥ 0.90 또는 p < 0.05
 */
export function buildDefenseRiskHints(
  lineupIds: string[],
  fieldPositions: Record<string, FieldPosCode>,
  ctx: DefenseContext | null | undefined,
  nameOf?: (id: string) => string,
): DefenseRiskHint[] {
  if (!ctx) return [];
  const availablePositions = new Set<string>(
    Object.values(fieldPositions).filter(Boolean),
  );
  const hints: DefenseRiskHint[] = [];
  for (const id of lineupIds) {
    const pos = fieldPositions[id];
    if (!pos || pos === 'DH' || pos === 'P') continue;
    const st = ctx.stats.get(id)?.get(pos);
    const g = st?.g ?? 0;
    const e = st?.e ?? 0;
    const lg = ctx.lg[pos] ?? 0;
    if (g < 2 || lg <= 0 || e <= 0) continue;
    const k = kPosFor(ctx, pos);
    const s = shrunkEPerG(g, e, lg, k);
    const ratio = s / lg;

    // 유의성 게이트: 사후확률 + Poisson 상단 p
    const postProb = posteriorAboveMean(g, e, lg, k);
    const pValue = poissonUpperP(e, g * lg);
    if (!(postProb >= 0.8 && pValue < 0.1)) continue;

    // 이동 추천: 수비 부담이 낮은 포지션 순 (현재 라인업에 존재하는 포지션만)
    const targets = DEFENSE_POS_ORDER.filter(
      (p) =>
        p !== pos &&
        p !== 'P' &&
        availablePositions.has(p) &&
        DEFENSE_BURDEN[p] < DEFENSE_BURDEN[pos],
    )
      .sort((a, b) => DEFENSE_BURDEN[a] - DEFENSE_BURDEN[b])
      .slice(0, 2);

    hints.push({
      id,
      name: nameOf ? nameOf(id) : id,
      pos,
      ePerG: s,
      lg,
      g,
      e,
      ratio,
      pValue,
      postProb,
      k,
      level: postProb >= 0.9 || pValue < 0.05 ? 'high' : 'watch',
      targets,
    });
  }
  hints.sort(
    (a, b) =>
      b.level.localeCompare(a.level) ||
      b.postProb - a.postProb ||
      b.ePerG - b.lg - (a.ePerG - a.lg),
  );
  return hints;
}
