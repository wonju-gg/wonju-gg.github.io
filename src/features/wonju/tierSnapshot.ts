/**
 * 티어 변동 스냅샷 비교 (2026-12-26) — `public/data/tier_snapshot_prev.json`
 *
 * · `scripts/build_tier_snapshot.py` 가 새 경기 데이터를 덮어쓰기 전에 저장한
 *   "직전 상태의 티어·점수·순위" 와 현재 계산값을 비교한다.
 * · 변동이 없거나, 스냅샷이 없거나, 시즌이 다르면 **null** → 화면에 아무 배지도 띄우지 않는다.
 * · 2027 개막 후 새 경기가 반영돼 티어/순위가 실제로 바뀐 선수만 ▲/▼ 배지가 보인다.
 */

import { loadTierSnapshotPrev } from './dataClient';

export type TierSnapshotRole = 'BATTER' | 'PITCHER';

export type TierSnapshotEntry = {
  team?: string;
  tier: string;
  score: number;
  rank: number;
  g?: number;
  pa?: number;
  outs?: number;
};

export type TierSnapshotFile = {
  meta?: {
    version?: number;
    generatedAt?: string;
    season?: string;
    basisDate?: string | null;
    scope?: string;
    rankRule?: string;
    note?: string;
  };
  season: string;
  leagues: Record<string, Partial<Record<TierSnapshotRole, Record<string, TierSnapshotEntry>>>>;
};

export type TierChange = {
  /** 티어 등급 변화 방향 (up = 상승, down = 하락, null = 같음) */
  tierDir: 'up' | 'down' | null;
  prevTier: string;
  /** 순위 변화 칸 수 (양수 = 상승, 0 = 같음, null = 비교 불가) */
  rankDelta: number | null;
};

const TIER_ORDER: Record<string, number> = {
  UNRANKED: 0,
  C: 1,
  B: 2,
  'B+': 3,
  A: 4,
  'A+': 5,
  S: 6,
  'S+': 7
};

/** 스냅샷 파일 로드 (실패 시 null · 사이트 동작에 영향 없음) */
export async function loadTierSnapshot(): Promise<TierSnapshotFile | null> {
  try {
    const data = await loadTierSnapshotPrev<TierSnapshotFile>();
    if (!data || typeof data !== 'object' || !data.leagues) return null;
    return data;
  } catch {
    return null;
  }
}

export type TierChangeInput = {
  playerId: string;
  role: TierSnapshotRole;
  league: string;
  season: string | number;
  currentTier: string;
  /** 현재 순위(같은 리그·포지션·기본 정렬 기준 1위=1). 모르면 null */
  currentRank?: number | null;
};

/**
 * 직전 스냅샷 대비 실제 변동을 계산한다.
 * 변동이 전혀 없거나 비교 대상이 없으면 null (→ 배지 미표시).
 */
export function computeTierChange(
  snapshot: TierSnapshotFile | null | undefined,
  input: TierChangeInput
): TierChange | null {
  if (!snapshot) return null;
  if (String(snapshot.season) !== String(input.season)) return null;
  const roleMap = snapshot.leagues?.[input.league]?.[input.role];
  const prev = roleMap?.[input.playerId];
  if (!prev) return null;

  const prevOrder = TIER_ORDER[prev.tier] ?? 0;
  const curOrder = TIER_ORDER[input.currentTier] ?? 0;
  const tierDir: TierChange['tierDir'] = curOrder > prevOrder ? 'up' : curOrder < prevOrder ? 'down' : null;
  const rankDelta =
    typeof input.currentRank === 'number' && Number.isFinite(input.currentRank) && Number.isFinite(prev.rank)
      ? prev.rank - input.currentRank
      : null;

  if (tierDir == null && (rankDelta == null || rankDelta === 0)) return null;
  return { tierDir, prevTier: prev.tier, rankDelta };
}

/** 배지 문구 (예: "티어 ▲", "▲2", "▼1") — 변동 없으면 빈 문자열 */
export function tierChangeBadgeText(change: TierChange | null | undefined): string {
  if (!change) return '';
  const parts: string[] = [];
  if (change.tierDir === 'up') parts.push('티어 ▲');
  else if (change.tierDir === 'down') parts.push('티어 ▼');
  if (change.rankDelta != null && change.rankDelta !== 0) {
    parts.push(change.rankDelta > 0 ? `▲${change.rankDelta}` : `▼${Math.abs(change.rankDelta)}`);
  }
  return parts.join(' ');
}
