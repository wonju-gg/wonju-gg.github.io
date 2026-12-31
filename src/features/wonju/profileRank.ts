// ============================================================================
// 프로필 OPS/ERA 현재 순위 · 다음 순위까지 거리 (2026-12-31 시안 반영)
//   · 랭킹 홈과 완전히 같은 규칙을 쓴다 — 연도·리그 필터 → 규정 충족(티어 != UNRANKED)
//     → compareWithTieBreakers (타자 OPS 내림차순 · 투수 ERA 오름차순)
//   · 단일 리그 선수(예: 박종윤 · 2026 북원리그)는 그 리그 순위,
//     한 시즌에 두 리그 이상 기록한 선수(예: 원영식 · 2026 북원+영서 합산)는
//     랭킹 홈의 '전체 리그'와 같은 합산 기준으로 순위를 매긴다.
//   · 통산(ALL) · 규정 미달 · 기록 없음 → null (화면에서 자연스럽게 숨김)
//   · 가짜 숫자를 만들지 않는다 — 전부 실제 시즌 레코드에서 계산한다.
// ============================================================================
import {
  compareWithTieBreakers,
  computeBatterStats,
  computePitcherStats,
  isBatterQualified,
  isPitcherQualified,
  matchesLeagueFilter,
  type BatterBaselines,
  type PitcherBaselines
} from './domain';

export const PROFILE_RANK_LEAGUE_BUKWON = '북원리그';
export const PROFILE_RANK_LEAGUE_YEONGSEO = '영서리그';
export const PROFILE_RANK_LEAGUE_ALL = '전체 리그';

export type ProfileRankRole = 'BATTER' | 'PITCHER';

export type ProfileRankNeighbor = {
  rank: number;
  value: number;
  /** 내 기록과의 양수 격차 (타자 OPS · 투수 ERA 모두 '좁혀야 할 차이') */
  diff: number;
  name: string;
};

export type ProfileRankInfo = {
  role: ProfileRankRole;
  season: string;
  /** '북원리그' | '영서리그' | '전체 리그' */
  leagueFilter: string;
  rank: number;
  total: number;
  value: number;
  /** 바로 위 순위(rank - 1) — rank > 1 일 때만 */
  ahead: ProfileRankNeighbor | null;
  /** 바로 아래 순위(2위) — rank === 1 일 때만 */
  behind: ProfileRankNeighbor | null;
};

type SeasonRecord = { year?: string | number; league?: string; leagueGroupCode?: string | number };

/**
 * 선택한 시즌 기록(선수의 그 해 전체 레코드)이 한 리그인지 두 리그 이상(합산)인지 판정한다.
 * 리그 필터 이름은 랭킹 홈의 필터와 같은 이름을 쓴다.
 */
export function resolveProfileRankLeague(records: SeasonRecord[]): string {
  if (records.length === 0) return PROFILE_RANK_LEAGUE_ALL;
  if (records.every((r) => matchesLeagueFilter(r, PROFILE_RANK_LEAGUE_BUKWON))) return PROFILE_RANK_LEAGUE_BUKWON;
  if (records.every((r) => matchesLeagueFilter(r, PROFILE_RANK_LEAGUE_YEONGSEO))) return PROFILE_RANK_LEAGUE_YEONGSEO;
  return PROFILE_RANK_LEAGUE_ALL;
}

/** 순위 막대 채움 비율(%) — 1위 100%, 꼴찌 1/total. 최소 4% 로 보이게만 보정 */
export function profileRankBarPct(rank: number, total: number): number {
  if (!Number.isFinite(rank) || !Number.isFinite(total) || total <= 0 || rank <= 0) return 0;
  if (total === 1) return 100;
  const pct = ((total - rank + 1) / total) * 100;
  return Math.max(4, Math.min(100, Math.round(pct * 10) / 10));
}

export type ComputeProfileRankArgs = {
  playerId: string;
  role: ProfileRankRole;
  /** 조회 기간(시즌 연도). 'ALL' 이거나 비어 있으면 null */
  season: string;
  /** 선택한 선수의 그 시즌 전체 레코드(복수 리그 포함) — 리그 판정에 쓴다 */
  records: SeasonRecord[];
  batters: any[];
  pitchers: any[];
  batterBaselines?: BatterBaselines;
  pitcherBaselines?: PitcherBaselines;
  eraBasis?: number;
};

export function computeProfileRank({
  playerId,
  role,
  season,
  records,
  batters,
  pitchers,
  batterBaselines,
  pitcherBaselines,
  eraBasis = 7
}: ComputeProfileRankArgs): ProfileRankInfo | null {
  if (!playerId || !season || season === 'ALL' || !/^\d{4}$/.test(season)) return null;
  const periodRecords = (records || []).filter((r) => String(r.year) === season);
  if (periodRecords.length === 0) return null;
  const leagueFilter = resolveProfileRankLeague(periodRecords);
  const source = role === 'BATTER' ? batters : pitchers;
  if (!Array.isArray(source) || source.length === 0) return null;

  const rows: { player: any; stats: any; team: string }[] = [];
  for (const p of source) {
    if (!p) continue;
    const recs = (p.seasons || []).filter(
      (s: any) => String(s.year) === season && matchesLeagueFilter(s, leagueFilter)
    );
    if (recs.length === 0) continue;
    const stats =
      role === 'BATTER'
        ? computeBatterStats(recs, batterBaselines)
        : computePitcherStats(recs, eraBasis, pitcherBaselines);
    const qualified = role === 'BATTER' ? isBatterQualified(stats, false) : isPitcherQualified(stats, false);
    if (!qualified) continue;
    rows.push({ player: p, stats, team: String(recs[0]?.team || '') });
  }
  rows.sort((a, b) =>
    role === 'BATTER'
      ? compareWithTieBreakers(a, b, 'ops', 'desc')
      : compareWithTieBreakers(a, b, 'eraSafe', 'asc')
  );
  const idx = rows.findIndex((r) => r.player.id === playerId);
  if (idx < 0) return null;
  const valueOf = (stats: any): number | null => {
    if (role === 'BATTER') return typeof stats.ops === 'number' && Number.isFinite(stats.ops) ? stats.ops : null;
    return typeof stats.eraSafe === 'number' && Number.isFinite(stats.eraSafe) ? stats.eraSafe : null;
  };
  const myValue = valueOf(rows[idx].stats);
  if (myValue == null) return null;

  let ahead: ProfileRankNeighbor | null = null;
  let behind: ProfileRankNeighbor | null = null;
  if (idx > 0) {
    const prev = rows[idx - 1];
    const prevValue = valueOf(prev.stats);
    if (prevValue != null) {
      ahead = {
        rank: idx, // idx 는 0-기반 → 바로 위 순위 = idx
        value: prevValue,
        diff: role === 'BATTER' ? prevValue - myValue : myValue - prevValue,
        name: String(prev.player.name || '')
      };
    }
  } else if (rows.length > 1) {
    const next = rows[1];
    const nextValue = valueOf(next.stats);
    if (nextValue != null) {
      behind = {
        rank: 2,
        value: nextValue,
        diff: role === 'BATTER' ? myValue - nextValue : nextValue - myValue,
        name: String(next.player.name || '')
      };
    }
  }

  return {
    role,
    season,
    leagueFilter,
    rank: idx + 1,
    total: rows.length,
    value: myValue,
    ahead,
    behind
  };
}

/** 순위 자리 표기 — 타자 N위 / 투수 N위 */
export function profileRankPositionText(info: ProfileRankInfo): string {
  return `${info.role === 'BATTER' ? '타자' : '투수'} ${info.rank}위`;
}

/** 순위 막대 위 1줄 문구 — 예: `41위 1.175까지 0.002` · `1위 독주 중 · 2위와 +0.016` */
export function profileRankProgressText(info: ProfileRankInfo): string {
  const digits = info.role === 'BATTER' ? 3 : 2;
  if (info.rank === 1) {
    if (!info.behind) return '1위 독주 중';
    const gap = Math.abs(info.behind.diff).toFixed(digits);
    return info.role === 'BATTER'
      ? `1위 독주 중 · 2위와 +${gap}`
      : `1위 독주 중 · 2위와 ${gap} 차`;
  }
  if (!info.ahead) return `${info.rank}위`;
  const gap = Math.abs(info.ahead.diff).toFixed(digits);
  return `${info.ahead.rank}위 ${info.ahead.value.toFixed(digits)}까지 ${gap}`;
}
