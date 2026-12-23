// 박스스코어 기반 선발 라인업 기본값 + 추정 실책(ROE) 기반 수비 포지션 배정 엔진.
// 데이터: public/data/games/lineup_defense.json (scripts/build_lineup_defense.py 산출)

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

/** 수비 난이도(실책 부담) 가중치 — SS/3B/2B 가 가장 높고 1B/DH 가 낮다 */
export const DEFENSE_BURDEN: Record<DefensePosCode, number> = {
  SS: 1.0,
  '3B': 0.95,
  '2B': 0.85,
  CF: 0.55,
  C: 0.5,
  RF: 0.45,
  LF: 0.4,
  P: 0.35,
  '1B': 0.25,
  DH: 0.02,
};

/** 베이지안 수축 사전 경기 수 — 선발 g < 3 이면 리그 평균 쪽으로 크게 수축한다 */
export const SHRINK_GAMES = 3;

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
}

export interface DefenseContext {
  clubId: string;
  clubName: string;
  /** 가중에 사용된 시즌 */
  seasons: { season: string; weight: number }[];
  /** playerId -> pos -> 가중 스탯 */
  stats: Map<string, Map<string, DefensePosStat>>;
  /** 시즌 가중 리그 평균 추정 실책 / 선발 경기 (포지션별) */
  lg: Record<string, number>;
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
  /** 베이지안 수축 추정 실책/선발경기 */
  ePerG: number;
  lg: number;
  g: number;
  ratio: number;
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
      for (const [posIdx, g, e, z] of entries) {
        const pos = DEFENSE_POS_ORDER[posIdx];
        if (!pos) continue;
        const cur = m.get(pos) || { g: 0, e: 0, z: 0 };
        cur.g += g * weight;
        cur.e += e * weight;
        cur.z += z * weight;
        m.set(pos, cur);
      }
    }
  }

  const lg: Record<string, number> = {};
  for (const pos of DEFENSE_POS_ORDER) lg[pos] = 0;
  for (const { season, weight } of weights) {
    const arr = data.lgPos?.[season];
    if (!arr) continue;
    for (let i = 0; i < DEFENSE_POS_ORDER.length; i += 1) {
      lg[DEFENSE_POS_ORDER[i]] += (arr[i] || 0) * weight;
    }
  }
  for (const pos of DEFENSE_POS_ORDER) lg[pos] = lg[pos] / weightSum;

  return { clubId, clubName: club.name || clubId, seasons: weights, stats, lg };
}

/** 베이지안 수축 추정 실책/경기 = (estE + K·리그평균) / (g + K) */
export function shrunkEPerG(g: number, e: number, lg: number): number {
  return (e + SHRINK_GAMES * lg) / (g + SHRINK_GAMES);
}

/** (선수, 포지션) 배정 점수 — 높을수록 그 포지션에 배정하는 것이 낫다. */
export function defensePosScore(
  playerId: string,
  pos: DefensePosCode,
  ctx: DefenseContext | null | undefined,
  playersMetaMap: Record<string, PlayerBoxMeta> | null | undefined,
  starterPitcherId?: string | null,
): number {
  const lg = ctx?.lg[pos] ?? 0;
  const st = ctx?.stats.get(playerId)?.get(pos);
  const g = st?.g ?? 0;
  const e = st?.e ?? 0;
  const shrunk = shrunkEPerG(g, e, lg);

  // ① 박스스코어 포지션 숙련도 (시즌 가중 선발 경기)
  const fam = Math.min(1, g / 10);
  // ①-보조 players_meta 통산 경험 (작게 반영)
  const metaFam =
    0.3 * Math.min(1, metaPosStarts(playersMetaMap?.[playerId], pos) / 15);

  // 주 포지션 보너스 (가장 많이 선발된 자리)
  let primary = 0;
  const pm = ctx?.stats.get(playerId);
  if (pm && g > 0) {
    let mx = 0;
    for (const v of pm.values()) mx = Math.max(mx, v.g);
    if (g === mx) primary = 0.1;
  }

  // ② 추정 실책율 페널티 (리그 평균 대비 초과분은 수비 난이도(부담)까지 곱해 가중)
  const excess = Math.max(0, shrunk - lg) * (DEFENSE_BURDEN[pos] ?? 0.5);
  let score = 1.8 * fam + metaFam + primary - 2.6 * shrunk - 1.4 * excess;

  // 선발 투수로 지정된 선수는 P 배정을 우선
  if (pos === 'P' && starterPitcherId && playerId === starterPitcherId)
    score += 1.5;

  return score;
}

/**
 * 팀의 시즌 기본 선발 라인업 (박스스코어 실제 주전 자리).
 * 반환 ids 는 타순(평균 슬롯) 순서.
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
  // 10인 타순 = 8 수비수 + 지명 + 투수 / 9인 타순 = fmt 에 따라 지명 또는 투수 제외
  const filtered = entries.filter(([, posIdx]) => {
    const pos = DEFENSE_POS_ORDER[posIdx];
    if (slotCount === 10) return true;
    return dhDominant ? pos !== 'P' : pos !== 'DH';
  });

  const positions: Record<string, FieldPosCode> = {};
  const ids: string[] = [];
  let pitcherId: string | null = null;
  for (const [pidx, posIdx] of entries) {
    const pid = club.p[pidx];
    const pos = DEFENSE_POS_ORDER[posIdx];
    if (pid && pos === 'P') pitcherId = pid;
  }
  for (const [pidx, posIdx] of filtered) {
    const pid = club.p[pidx];
    const pos = DEFENSE_POS_ORDER[posIdx];
    if (!pid || !pos) continue;
    if (validIds && !validIds.has(pid)) continue;
    ids.push(pid);
    positions[pid] = pos;
  }
  if (ids.length === 0) return null;
  return { ids, positions, pitcherId, season };
}

/** 실책 최소화 자동 배정: (선수 × 포지션) 점수 최대화 — 비트마스크 DP 로 최적 배정. */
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
  const fShrunk = shrunkEPerG(fg, fe, fLg);
  const tShrunk = shrunkEPerG(tg, te, tLg);

  if (to === 'DH') return '수비 부담 없는 지명타자 배치';
  if (from && fg >= 2 && fShrunk - fLg >= 0.03) {
    return `추정 실책 ${fShrunk.toFixed(2)}/G(리그 ${fLg.toFixed(2)}) → ${to} ${tShrunk.toFixed(2)}/G`;
  }
  if (tg > fg + 0.5) return `${to} 선발 경험 ${Math.round(tg)}경기 우선`;
  if (tShrunk < fShrunk - 0.02)
    return `기대 실책 ${fShrunk.toFixed(2)} → ${tShrunk.toFixed(2)}/G`;
  return `${to} 재배치 (팀 최적 점수)`;
}

/** 팀 내 "실책 위험" 추천 힌트 — 현재 배치 기준 리그 평균 대비 추정 실책이 높은 선수 */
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
    if (g < 2 || lg <= 0) continue;
    const s = shrunkEPerG(g, e, lg);
    const ratio = s / lg;
    if (ratio < 1.15 || s - lg < 0.03) continue;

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
      ratio,
      level: g >= 4 && ratio >= 1.3 ? 'high' : 'watch',
      targets,
    });
  }
  hints.sort(
    (a, b) =>
      b.level.localeCompare(a.level) || b.ePerG - b.lg - (a.ePerG - a.lg),
  );
  return hints;
}
