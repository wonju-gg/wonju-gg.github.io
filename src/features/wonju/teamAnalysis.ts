import { formatInnings, formatRate } from './domain';

// ============================================================================
// 팀 전력 「현역 전력분석」 순수 헬퍼 (2026-12-29)
//
// · UI(TeamView)에서 분리한 계산만 담는다 — 데이터 수치·원본 public/data 는 그대로.
// · 모든 함수는 입력만으로 결과가 결정되는 순수 함수(테스트 가능).
// ============================================================================

// ── 1) 시즌 성적(승-패-무·승률) ────────────────────────────────────────────

export type TeamSeasonRecord = {
  w: number;
  l: number;
  t: number;
  winPct: number | null;
  games: number | null;
};

/**
 * 승-패-무·승률.
 * · 협회 공식 팀 순위(defense 행: stats.w·stats.l·stats.win_pct)를 우선한다.
 * · 무승부 = 팀 경기 수(teamGames, 몰수 제외) − 승 − 패 (음수는 0으로 보정).
 * · 공식 행이 없으면 game_ml teamPower(w·l·t) 폴백, 둘 다 없으면 null.
 */
export function buildTeamRecord(params: {
  officialDefense?: { stats?: { w?: number | null; l?: number | null; win_pct?: number | null } } | null;
  teamGames?: number | null;
  fallbackPower?: { w?: number | null; l?: number | null; t?: number | null } | null;
}): TeamSeasonRecord | null {
  const st = params.officialDefense?.stats;
  const w = Number(st?.w);
  const l = Number(st?.l);
  if (st && st.w != null && st.l != null && Number.isFinite(w) && Number.isFinite(l)) {
    const tg = Number(params.teamGames);
    const games = Number.isFinite(tg) && tg > 0 ? tg : null;
    const t = games != null ? Math.max(0, games - w - l) : 0;
    const wp =
      typeof st.win_pct === 'number' && Number.isFinite(st.win_pct)
        ? st.win_pct
        : w + l > 0
          ? w / (w + l)
          : null;
    return { w, l, t, winPct: wp, games };
  }
  const fb = params.fallbackPower;
  if (fb && fb.w != null && fb.l != null) {
    const fw = Number(fb.w);
    const fl = Number(fb.l);
    const ft = Number(fb.t) || 0;
    if (Number.isFinite(fw) && Number.isFinite(fl)) {
      return {
        w: fw,
        l: fl,
        t: ft,
        winPct: fw + fl > 0 ? fw / (fw + fl) : null,
        games: fw + fl + ft
      };
    }
  }
  return null;
}

export function formatTeamRecord(r: TeamSeasonRecord | null | undefined): string {
  if (!r) return '—';
  return `${r.w}승 ${r.l}패 ${r.t}무`;
}

export function formatWinPct(winPct: number | null | undefined): string {
  if (winPct == null || !Number.isFinite(winPct)) return '—';
  return formatRate(winPct);
}

// ── 2) 리그 내 Elo 순위 ────────────────────────────────────────────────────

/**
 * 같은 리그(북원/영서 분리) 팀들 사이에서의 Elo 순위.
 * · peers 는 같은 디비전 팀 목록(자기 팀 포함) · elo 가 null/미존재인 팀은 순위 모수에서 제외.
 * · 자기 팀 elo 가 없으면 null.
 */
export function buildEloRanking(params: {
  team: string;
  peers: { team: string; elo?: number | null }[];
}): { rank: number; total: number; elo: number } | null {
  const self = params.peers.find((p) => p.team === params.team);
  const selfElo = Number(self?.elo);
  if (self?.elo == null || !Number.isFinite(selfElo)) return null;
  const withElo = params.peers.filter((p) => p.elo != null && Number.isFinite(Number(p.elo)));
  if (withElo.length === 0) return null;
  const rank = 1 + withElo.filter((p) => Number(p.elo) > selfElo + 1e-9).length;
  return { rank, total: withElo.length, elo: selfElo };
}

// ── 3) 경기당 평균 득점 / 실점 ─────────────────────────────────────────────

export function buildRunsPerGame(params: {
  runsFor?: number | null;
  runsAgainst?: number | null;
  games?: number | null;
}): { rsPerG: number; raPerG: number; games: number } | null {
  const g = Number(params.games);
  const rs = Number(params.runsFor);
  const ra = Number(params.runsAgainst);
  if (!Number.isFinite(g) || g <= 0 || !Number.isFinite(rs) || !Number.isFinite(ra)) return null;
  return { rsPerG: rs / g, raPerG: ra / g, games: g };
}

// ── 4) 요약 스트립(4칸) 한 번에 ────────────────────────────────────────────

export type TeamSeasonStrip = {
  record: TeamSeasonRecord | null;
  elo: { rank: number; total: number; elo: number } | null;
  form5: string;
  runs: { rsPerG: number; raPerG: number; games: number } | null;
};

export function buildTeamSeasonStrip(params: {
  year: string;
  team: string;
  summary: any;
  officialOffense?: any | null;
  officialDefense?: any | null;
  fallbackPower?: { w?: number | null; l?: number | null; t?: number | null } | null;
  divisionPeers?: { team: string; elo?: number | null }[];
  form5?: string | null;
}): TeamSeasonStrip {
  if (!params.summary || params.year === 'ALL') {
    return { record: null, elo: null, form5: '', runs: null };
  }
  const record = buildTeamRecord({
    officialDefense: params.officialDefense,
    teamGames: params.summary.teamGames,
    fallbackPower: params.fallbackPower
  });
  const elo = buildEloRanking({ team: params.team, peers: params.divisionPeers || [] });
  const offGames = Number(params.officialDefense?.games_total) - Number(params.officialDefense?.games_forfeit || 0);
  const games =
    Number(params.summary.teamGames) > 0
      ? Number(params.summary.teamGames)
      : Number.isFinite(offGames) && offGames > 0
        ? offGames
        : null;
  const runs = buildRunsPerGame({
    runsFor: params.summary.teamBatting?.r,
    runsAgainst: params.summary.teamPitching?.r,
    games
  });
  return { record, elo, form5: (params.form5 || '').trim(), runs };
}

// ── 5) 리그 평균 대비 강점·약점 (z-score) ──────────────────────────────────

export type TeamMetricKey =
  | 'ops'
  | 'obp'
  | 'slg'
  | 'iso'
  | 'bbRate'
  | 'kRate'
  | 'rpg'
  | 'era'
  | 'whip'
  | 'fip'
  | 'kbb'
  | 'k7'
  | 'bb7'
  | 'rapg';

type MetricFormat = 'rate3' | 'pct' | 'num2';

type MetricDef = {
  label: string;
  higherIsBetter: boolean;
  format: MetricFormat;
  positiveTitle: string;
  negativeTitle: string;
};

export const TEAM_METRIC_DEFS: Record<TeamMetricKey, MetricDef> = {
  ops: { label: '팀 OPS', higherIsBetter: true, format: 'rate3', positiveTitle: '팀 OPS 우위', negativeTitle: '팀 OPS 열세' },
  obp: { label: '팀 출루율', higherIsBetter: true, format: 'rate3', positiveTitle: '출루율 우위', negativeTitle: '출루율 열세' },
  slg: { label: '팀 장타율', higherIsBetter: true, format: 'rate3', positiveTitle: '장타율 우위', negativeTitle: '장타율 열세' },
  iso: { label: '장타력 ISO', higherIsBetter: true, format: 'rate3', positiveTitle: '장타력 우위', negativeTitle: '장타력 열세' },
  bbRate: { label: '팀 볼넷률', higherIsBetter: true, format: 'pct', positiveTitle: '선구안 우위', negativeTitle: '볼넷 적음' },
  kRate: { label: '팀 삼진율', higherIsBetter: false, format: 'pct', positiveTitle: '삼진 억제 우수', negativeTitle: '삼진 과다' },
  rpg: { label: '경기당 득점', higherIsBetter: true, format: 'num2', positiveTitle: '득점 생산력 우위', negativeTitle: '득점 생산력 열세' },
  era: { label: '팀 ERA', higherIsBetter: false, format: 'num2', positiveTitle: '마운드 ERA 우위', negativeTitle: '마운드 ERA 열세' },
  whip: { label: '팀 WHIP', higherIsBetter: false, format: 'num2', positiveTitle: 'WHIP 우위', negativeTitle: 'WHIP 열세' },
  fip: { label: '팀 FIP', higherIsBetter: false, format: 'num2', positiveTitle: 'FIP 우위', negativeTitle: 'FIP 열세' },
  kbb: { label: '팀 K/BB', higherIsBetter: true, format: 'num2', positiveTitle: '탈삼진/볼넷 비율 우위', negativeTitle: '탈삼진/볼넷 비율 열세' },
  k7: { label: '7이닝당 탈삼진', higherIsBetter: true, format: 'num2', positiveTitle: '탈삼진 능력 우위', negativeTitle: '탈삼진 능력 열세' },
  bb7: { label: '7이닝당 볼넷', higherIsBetter: false, format: 'num2', positiveTitle: '볼넷 허용 억제', negativeTitle: '볼넷 허용 과다' },
  rapg: { label: '경기당 실점', higherIsBetter: false, format: 'num2', positiveTitle: '실점 억제 우위', negativeTitle: '실점 억제 열세' }
};

export type TeamMetricValues = Partial<Record<TeamMetricKey, number | null>>;
export type TeamMetricStat = { mean: number; sd: number };

function finiteOrNull(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** buildTeamSummary 결과에서 리그 평균 비교용 지표를 뽑는다. */
export function buildTeamMetricsFromSummary(summary: any): TeamMetricValues {
  const tb = summary?.teamBatting || {};
  const tp = summary?.teamPitching || {};
  const games = Number(summary?.teamGames) || 0;
  const pa = Number(tb.pa) || 0;
  const outs = Number(tp.outs) || 0;
  return {
    ops: finiteOrNull(tb.ops),
    obp: finiteOrNull(tb.obp),
    slg: finiteOrNull(tb.slg),
    iso: finiteOrNull(tb.isop),
    bbRate: pa > 0 ? (Number(tb.bb) || 0) / pa : null,
    kRate: pa > 0 ? (Number(tb.so) || 0) / pa : null,
    rpg: games > 0 ? (Number(tb.r) || 0) / games : null,
    era: finiteOrNull(tp.eraSafe),
    whip: finiteOrNull(tp.whipSafe),
    fip: finiteOrNull(tp.fip),
    kbb: finiteOrNull(tp.kbbSafe),
    k7: finiteOrNull(tp.k7),
    bb7: outs > 0 ? ((Number(tp.bb) || 0) * 21) / outs : null,
    rapg: games > 0 ? (Number(tp.r) || 0) / games : null
  };
}

/** buildTeamLeaderboard 행에서 같은 지표를 뽑는다(리그 평균 산출용). */
export function buildTeamMetricsFromRow(row: any): TeamMetricValues {
  return {
    ops: finiteOrNull(row?.teamOps),
    obp: finiteOrNull(row?.teamObp),
    slg: finiteOrNull(row?.teamSlg),
    iso: finiteOrNull(row?.teamIso),
    bbRate: finiteOrNull(row?.teamBbRate),
    kRate: finiteOrNull(row?.teamKRate),
    rpg: finiteOrNull(row?.teamRpg),
    era: finiteOrNull(row?.teamEra),
    whip: finiteOrNull(row?.teamWhip),
    fip: finiteOrNull(row?.teamFip),
    kbb: finiteOrNull(row?.teamKbb),
    k7: finiteOrNull(row?.teamK7),
    bb7: finiteOrNull(row?.teamBb7),
    rapg: finiteOrNull(row?.teamRapg)
  };
}

/** 같은 리그 팀 행들의 지표별 평균·표준편차(모집단). */
export function buildLeagueMetricStats(rows: any[]): Partial<Record<TeamMetricKey, TeamMetricStat>> {
  const out: Partial<Record<TeamMetricKey, TeamMetricStat>> = {};
  const keys = Object.keys(TEAM_METRIC_DEFS) as TeamMetricKey[];
  const extracted = (rows || []).map((r) => buildTeamMetricsFromRow(r));
  for (const key of keys) {
    const vals = extracted.map((m) => m[key]).filter((v): v is number => v != null && Number.isFinite(v));
    if (vals.length === 0) continue;
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    const variance = vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length;
    out[key] = { mean, sd: Math.sqrt(variance) };
  }
  return out;
}

export type TeamEdge = {
  key: TeamMetricKey;
  title: string;
  label: string;
  valueText: string;
  avgText: string;
  gapText: string;
  detail: string;
  diff: number;
  /** 리그 평균 대비 표준화 편차(양수 = 좋은 쪽) */
  z: number;
};

function formatMetricValue(v: number, format: MetricFormat): string {
  if (format === 'rate3') return formatRate(v);
  if (format === 'pct') return `${(v * 100).toFixed(1)}%`;
  return v.toFixed(2);
}

function formatMetricGap(diff: number, format: MetricFormat): string {
  const sign = diff >= 0 ? '+' : '−';
  const abs = Math.abs(diff);
  if (format === 'rate3') return `${sign}${abs.toFixed(3)}`;
  if (format === 'pct') return `${sign}${(abs * 100).toFixed(1)}%p`;
  return `${sign}${abs.toFixed(2)}`;
}

export type TeamEdgeReport = {
  strengths: TeamEdge[];
  weaknesses: TeamEdge[];
  /** 리그 평균 대비 최고 강점 지표(강점 임계 미달이어도 상대 최고를 준다) */
  weapon: TeamEdge | null;
  /**
   * 리그 평균을 유의하게 밑도는(z ≤ −minZ) 지표. 없으면 null.
   * · 평균 미만 지표가 하나도 없으면 null — 강점 팀의 가장 덜 좋은 지표를 억지로 '약점'이라 부르지 않는다.
   */
  weakness: TeamEdge | null;
  all: TeamEdge[];
};

/**
 * 리그(같은 디비전) 평균·표준편차 대비 z-score 로 강점·약점 지표를 고른다.
 * · z 는 「좋은 쪽이 양수」가 되도록 지표 방향(ERA 등 낮을수록 좋음)을 반영한다.
 * · |z| ≥ minZ(기본 0.35) 만 강점/약점 목록에 넣는다.
 * · weapon 은 목록이 비어도 상대 최고 지표로 폴백하지만, weakness 는 약점 임계를 넘는 지표가 없으면 null.
 */
export function buildTeamEdgeReport(
  team: TeamMetricValues,
  stats: Partial<Record<TeamMetricKey, TeamMetricStat>>,
  opts?: { minZ?: number }
): TeamEdgeReport {
  const minZ = opts?.minZ ?? 0.35;
  const all: TeamEdge[] = [];
  for (const key of Object.keys(TEAM_METRIC_DEFS) as TeamMetricKey[]) {
    const def = TEAM_METRIC_DEFS[key];
    const value = team[key];
    const st = stats[key];
    if (value == null || !Number.isFinite(value) || !st || !Number.isFinite(st.mean)) continue;
    const sd = st.sd;
    if (!Number.isFinite(sd) || sd <= 1e-9) continue;
    const rawZ = (value - st.mean) / sd;
    const z = def.higherIsBetter ? rawZ : -rawZ;
    const diff = value - st.mean;
    const valueText = formatMetricValue(value, def.format);
    const avgText = formatMetricValue(st.mean, def.format);
    const gapText = formatMetricGap(diff, def.format);
    all.push({
      key,
      title: z >= 0 ? def.positiveTitle : def.negativeTitle,
      label: def.label,
      valueText,
      avgText,
      gapText,
      detail: `${def.label} ${valueText} · 리그 평균 ${avgText} 대비 ${gapText}`,
      diff,
      z
    });
  }
  all.sort((a, b) => b.z - a.z);
  const strengths = all.filter((e) => e.z >= minZ);
  const weaknesses = all.filter((e) => e.z <= -minZ).sort((a, b) => a.z - b.z);
  const weapon = strengths[0] ?? (all.length > 0 ? all[0] : null);
  let weakness: TeamEdge | null = weaknesses[0] ?? null;
  if (weapon && weakness && weapon.key === weakness.key) weakness = null;
  return { strengths, weaknesses, weapon, weakness, all };
}

// ── 6) 타선 상위 3인 의존도 ────────────────────────────────────────────────

export type Top3Dependency = {
  top: { id: string; name: string; h: number; rbi: number }[];
  teamHits: number;
  teamRbi: number;
  hitsShare: number | null;
  rbiShare: number | null;
  tag: '상위 3인 의존형' | '분산형' | '보통';
};

/**
 * 팀 전체 안타·타점 중 안타 상위 3명의 점유율(%).
 * · 상위 3인 = 안타 내림차순 → 타점 → 타석.
 * · 안타 점유율 40% 이상 '상위 3인 의존형', 33% 이하 '분산형'.
 */
export function buildTop3Dependency(summary: any): Top3Dependency | null {
  const roster: any[] = Array.isArray(summary?.batterRoster) ? summary.batterRoster : [];
  if (roster.length === 0) return null;
  const teamHits = Number(summary?.teamBatting?.h) || 0;
  const teamRbi = Number(summary?.teamBatting?.rbi) || 0;
  const top3 = [...roster]
    .sort(
      (a, b) =>
        (Number(b.stats?.h) || 0) - (Number(a.stats?.h) || 0) ||
        (Number(b.stats?.rbi) || 0) - (Number(a.stats?.rbi) || 0) ||
        (Number(b.stats?.pa) || 0) - (Number(a.stats?.pa) || 0)
    )
    .slice(0, 3);
  const topHits = top3.reduce((s, r) => s + (Number(r.stats?.h) || 0), 0);
  const topRbi = top3.reduce((s, r) => s + (Number(r.stats?.rbi) || 0), 0);
  const hitsShare = teamHits > 0 ? topHits / teamHits : null;
  const rbiShare = teamRbi > 0 ? topRbi / teamRbi : null;
  const tag =
    hitsShare != null && hitsShare >= 0.4
      ? '상위 3인 의존형'
      : hitsShare != null && hitsShare <= 0.33
        ? '분산형'
        : '보통';
  return {
    top: top3.map((r) => ({
      id: String(r.player?.id ?? ''),
      name: String(r.player?.name ?? ''),
      h: Number(r.stats?.h) || 0,
      rbi: Number(r.stats?.rbi) || 0
    })),
    teamHits,
    teamRbi,
    hitsShare,
    rbiShare,
    tag
  };
}

// ── 7) 수비 누수(RA − ERA) ─────────────────────────────────────────────────

export type DefenseLeak = {
  ra7: number;
  era: number;
  leak: number;
  unearned: number;
  level: 'low' | 'mid' | 'high';
};

/**
 * 마운드 ERA 대비 실점(RA)이 비자책 실점으로 얼마나 더 큰지(7이닝 환산).
 * · 7이닝 환산 RA = 실점 × 21 ÷ 아웃 수, ERA = 자책 × 21 ÷ 아웃 수 → 누수 = RA7 − ERA7.
 * · 등판 아웃 0 또는 실점 < 자책(이상값)이면 null → UI 에서 안전하게 생략.
 */
export function buildDefenseLeak(summary: any): DefenseLeak | null {
  const tp = summary?.teamPitching;
  const outs = Number(tp?.outs) || 0;
  const r = Number(tp?.r) || 0;
  const er = Number(tp?.er) || 0;
  if (outs <= 0 || r < er) return null;
  const ra7 = (r * 21) / outs;
  const era = (er * 21) / outs;
  const leak = ra7 - era;
  const level = leak >= 1.0 ? 'high' : leak <= 0.35 ? 'low' : 'mid';
  return { ra7, era, leak, unearned: r - er, level };
}

// ── 8) 마운드: 상위 3인 이닝 점유율 · 팀 K/BB ─────────────────────────────

export type MountUsage = {
  top3Outs: number;
  totalOuts: number;
  top3Share: number | null;
  kbb: number | null;
  kbbText: string;
};

/** 팀 K/BB 텍스트 — 볼넷 0 이면 삼진이 있을 때 '∞', 둘 다 0 이면 '—'. */
export function formatKbb(so: number, bb: number): string {
  if (!Number.isFinite(so) || !Number.isFinite(bb)) return '—';
  if (bb > 0) return (so / bb).toFixed(2);
  if (so > 0) return '∞';
  return '—';
}

/**
 * 상위 3명 이닝 점유율(outs 정수 합산 기준)과 팀 K/BB.
 * · 상위 3명 = pitcherRoster 를 outs 내림차순으로 정렬해 앞 3명의 outs 합.
 */
export function buildMountUsage(summary: any): MountUsage {
  const roster: any[] = Array.isArray(summary?.pitcherRoster) ? summary.pitcherRoster : [];
  const totalOuts = Number(summary?.teamPitching?.outs) || 0;
  const top3Outs = [...roster]
    .map((r) => Number(r.stats?.outs) || 0)
    .sort((a, b) => b - a)
    .slice(0, 3)
    .reduce((s, v) => s + v, 0);
  const top3Share = totalOuts > 0 ? top3Outs / totalOuts : null;
  const so = Number(summary?.teamPitching?.so) || 0;
  const bb = Number(summary?.teamPitching?.bb) || 0;
  const kbb = bb > 0 ? so / bb : so > 0 ? Infinity : null;
  return { top3Outs, totalOuts, top3Share, kbb, kbbText: formatKbb(so, bb) };
}

// ── 10) 매치업 프리뷰 — 상대 팀 분석 · 공략 포인트 ───────────────────────────

/**
 * 지표별 상대 팀 분석 한 줄 팁 — 수치는 TeamEdge(리그 평균 대비 실데이터)가 제공하고,
 * 여기는 그 지표를 보고「조심할 점」(상대 강점) / 「공략 포인트」(상대 약점)만 한 줄로 적는다.
 * · 새 수치·추측 없음: 지표 정의(TEAM_METRIC_DEFS)와 짝을 이루는 정성적 안내만.
 */
export const TEAM_METRIC_TIPS: Record<TeamMetricKey, { strength: string; weakness: string }> = {
  ops: {
    strength: '출루와 장타가 모두 강한 타선 — 몸쪽·테두리 승부로 큰 타구를 막기',
    weakness: '타선 전체가 리그 평균 아래 — 초반부터 스트라이크 승부로 리드를 잡기'
  },
  obp: {
    strength: '출루율이 높아 공을 오래 보는 타선 — 존을 넓히지 말고 정면 승부',
    weakness: '출루율이 낮은 타선 — 볼넷을 늘리지 말고 초구부터 스트라이크를 잡기'
  },
  slg: {
    strength: '장타율이 높은 타선 — 실투 금지, 외야 전진 수비로 장타 차단',
    weakness: '장타율이 낮은 타선 — 외야 수비 정상 위치, 단타 처리에 집중'
  },
  iso: {
    strength: '장타력(ISO)이 좋은 타선 — 몸쪽·높은 코스 승부, 한가운데 실투 금지',
    weakness: '장타력(ISO)이 부족한 타선 — 짧은 안타 위주, 내야 수비와 병살 처리에 집중'
  },
  bbRate: {
    strength: '볼넷을 골라내는 선구안 — 존 확대 금지, 스트라이크 승부',
    weakness: '볼넷이 적은 타선 — 적극적으로 스트라이크 존을 공략'
  },
  kRate: {
    strength: '삼진이 적은 타선 — 공을 맞혀 내는 팀이라 정면 승부로 수 싸움을 줄이기',
    weakness: '삼진이 많은 타선 — 2스트라이크에서 떨어지는 유인구로 승부'
  },
  rpg: {
    strength: '경기당 득점이 많은 팀 — 초반 리드를 내주지 않게 실점 관리',
    weakness: '득점 생산력이 떨어지는 팀 — 실점을 줄여 흐름을 가져오기'
  },
  era: {
    strength: '마운드 ERA가 좋은 팀 — 초구 공략과 적극적인 주루로 투수 교체를 앞당기기',
    weakness: '마운드 ERA가 나쁜 팀 — 초반부터 적극 공격, 출루 후 주루 압박'
  },
  whip: {
    strength: 'WHIP가 좋은 마운드 — 주자 출루가 적어 볼넷·출루를 최소화하며 승부',
    weakness: 'WHIP가 나쁜 마운드 — 볼넷·안타 허용이 많아 초구부터 적극 공격'
  },
  fip: {
    strength: 'FIP가 좋은 마운드(탈삼진·볼넷 억제) — 장타·홈런을 노린 승부',
    weakness: 'FIP가 나쁜 마운드 — 볼넷·장타 허용이 많아 초구부터 적극 공격'
  },
  kbb: {
    strength: '탈삼진/볼넷 비율이 좋은 마운드 — 인내심 있게 투구 수를 늘리기',
    weakness: '탈삼진/볼넷 비율이 나쁜 마운드 — 공을 오래 보고 출루 후 적극 주루'
  },
  k7: {
    strength: '탈삼진 능력이 좋은 마운드 — 짧고 단단한 스윙으로 승부',
    weakness: '탈삼진 능력이 떨어지는 마운드 — 공을 맞히는 승부, 2스트라이크 전 승부'
  },
  bb7: {
    strength: '볼넷 허용이 적은 마운드 — 공격적으로 초구를 노리기',
    weakness: '볼넷 허용이 많은 마운드 — 초구부터 노려 공략, 출루 후 주루 압박'
  },
  rapg: {
    strength: '실점 억제가 좋은 팀 — 한 점도 내주지 않는 작전, 득점 기회를 끝까지 살리기',
    weakness: '실점이 많은 팀 — 초반부터 적극 공격으로 득점 기회를 넓히기'
  }
};

export type OpponentScoutingPoint = {
  key: string;
  /** 짧은 진단 (예: '삼진 과다' · '수비 누수 큼' · '상위 3인 의존형') */
  title: string;
  /** 실데이터 근거 한 줄 (예: '팀 삼진율 16.2% · 리그 평균 12.4% 대비 +3.8%p') */
  detail: string;
  /** 조심할 점 / 공략 한 줄 팁 */
  note: string;
};

export type OpponentScouting = {
  /** 상대의 강점 — 조심할 점 (리그 평균 대비 뚜렷이 좋은 지표) */
  strengths: OpponentScoutingPoint[];
  /** 상대의 약점 — 공략 포인트 (리그 평균 대비 뚜렷이 약한 지표 · 수비 누수 · 타선 의존도) */
  weaknesses: OpponentScoutingPoint[];
  /** 리그 평균과 비교할 수 있었던 지표 수 (0이면 분석 불가) */
  metricCount: number;
};

/**
 * 매치업 프리뷰「상대 팀 분석」— 이미 있는 실데이터 헬퍼를 묶기만 한다(새 수치 없음).
 * · strengths  : buildTeamEdgeReport 의 z ≥ 0.35 지표 상위 limit(기본 3)개 — 조심할 점.
 * · weaknesses : 같은 보고서의 z ≤ −0.35 지표 상위 limit 개 — 공략 포인트.
 *   남는 자리가 있으면 ·수비 누수(비자책, buildDefenseLeak high)· ·타선 상위 3인 의존형(buildTop3Dependency)
 *   같은 실데이터 특징을 같은 limit 안에서 덧붙인다.
 */
export function buildOpponentScouting(params: {
  edge: TeamEdgeReport | null | undefined;
  defenseLeak?: DefenseLeak | null;
  top3?: Top3Dependency | null;
  limit?: number;
}): OpponentScouting {
  const limit = Math.max(1, Math.floor(params.limit ?? 3));
  const edge = params.edge;
  const strengths: OpponentScoutingPoint[] = (edge?.strengths || []).slice(0, limit).map((e) => ({
    key: e.key,
    title: e.title,
    detail: e.detail,
    note: TEAM_METRIC_TIPS[e.key].strength
  }));
  const weaknesses: OpponentScoutingPoint[] = (edge?.weaknesses || []).slice(0, limit).map((e) => ({
    key: e.key,
    title: e.title,
    detail: e.detail,
    note: TEAM_METRIC_TIPS[e.key].weakness
  }));

  const leak = params.defenseLeak;
  if (leak && leak.level === 'high' && weaknesses.length < limit) {
    weaknesses.push({
      key: 'defenseLeak',
      title: '수비 누수 큼',
      detail: `7이닝 환산 실점 ${leak.ra7.toFixed(2)} vs 팀 ERA ${leak.era.toFixed(2)} · 비자책 실점 ${leak.unearned}점`,
      note: '비자책 실점이 많아요 — 강한 타구와 주루 압박으로 수비 실책을 유도'
    });
  }

  const top3 = params.top3;
  if (
    top3 &&
    top3.tag === '상위 3인 의존형' &&
    top3.hitsShare != null &&
    top3.hitsShare >= 0.4 &&
    weaknesses.length < limit
  ) {
    const names = top3.top
      .map((t) => t.name)
      .filter(Boolean)
      .join('·');
    weaknesses.push({
      key: 'top3Dependency',
      title: '상위 3인 의존형',
      detail: `상위 3인(${names})이 팀 안타 ${top3.teamHits}개 중 ${Math.round(top3.hitsShare * 100)}% 차지`,
      note: '중심 3인과의 정면 승부를 피하고 뒤 타자와 승부'
    });
  }

  return { strengths, weaknesses, metricCount: edge?.all?.length ?? 0 };
}

// ── 9) 로스터 정렬 ─────────────────────────────────────────────────────────

export type BatterSortMode = 'tier' | 'pa' | 'ops';
export type PitcherSortMode = 'tier' | 'ip' | 'era';

const TIER_RANK: Record<string, number> = {
  'S+': 8,
  S: 7,
  'A+': 6,
  A: 5,
  'B+': 4,
  B: 3,
  C: 2,
  UNRANKED: 1
};

const tierRankOf = (r: any) => TIER_RANK[r?.tier] ?? 0;
const tierScoreOf = (r: any) => Number(r?.tierScore) || 0;

/**
 * 대표 선정·티어순 정렬용 최소 표본 — 이 아래는 '표본 부족'으로 후순위에 둔다.
 * · 타자 10타석 · 투수 3.0이닝(9아웃).
 * · W-Score·isQualified 공식 수식은 건드리지 않고, 순서와 대표 선택에만 적용한다.
 */
export const MIN_BATTER_SAMPLE_PA = 10;
export const MIN_PITCHER_SAMPLE_OUTS = 9;

export function isSmallSampleBatter(r: any): boolean {
  return (Number(r?.stats?.pa) || 0) < MIN_BATTER_SAMPLE_PA;
}

export function isSmallSamplePitcher(r: any): boolean {
  return (Number(r?.stats?.outs) || 0) < MIN_PITCHER_SAMPLE_OUTS;
}

/**
 * 3줄 스카우팅 대표 타자 — 규정(UNRANKED 아님) 우선, 소표본(10타석 미만)은 후순위.
 * · 입력 배열 순서(티어순 등)를 기준으로 찾는다.
 */
export function pickRepresentativeBatter(roster: any[]): any | null {
  const list = roster || [];
  const enough = list.filter((r) => !isSmallSampleBatter(r));
  return (
    enough.find((r) => r.tier !== 'UNRANKED') ||
    list.find((r) => r.tier !== 'UNRANKED') ||
    enough[0] ||
    list[0] ||
    null
  );
}

/**
 * 3줄 스카우팅 대표 투수 — 등판(0아웃 초과)·규정 우선, 소표본(3.0이닝 미만 = 9아웃 미만)은 후순위.
 */
export function pickRepresentativePitcher(roster: any[]): any | null {
  const list = (roster || []).filter((r) => (Number(r?.stats?.outs) || 0) > 0);
  const enough = list.filter((r) => !isSmallSamplePitcher(r));
  return (
    enough.find((r) => r.tier !== 'UNRANKED') ||
    list.find((r) => r.tier !== 'UNRANKED') ||
    enough[0] ||
    list[0] ||
    null
  );
}
const eraKey = (r: any) => {
  const v = r?.stats?.eraSafe;
  return v == null || !Number.isFinite(Number(v)) ? Number.POSITIVE_INFINITY : Number(v);
};

/** 타자 로스터 정렬 — tier(기본) · pa(타석순) · ops(OPS순). 원본 배열은 바꾸지 않는다. */
export function sortBatterRoster(roster: any[], mode: BatterSortMode): any[] {
  const list = [...(roster || [])];
  if (mode === 'pa') {
    list.sort(
      (a, b) =>
        (Number(b.stats?.pa) || 0) - (Number(a.stats?.pa) || 0) ||
        (Number(b.stats?.ops) || 0) - (Number(a.stats?.ops) || 0) ||
        tierRankOf(b) - tierRankOf(a)
    );
    return list;
  }
  if (mode === 'ops') {
    list.sort(
      (a, b) =>
        (Number(b.stats?.ops) || 0) - (Number(a.stats?.ops) || 0) ||
        (Number(b.stats?.pa) || 0) - (Number(a.stats?.pa) || 0) ||
        tierRankOf(b) - tierRankOf(a)
    );
    return list;
  }
  // 티어순: 소표본(10타석 미만)은 티어와 무관하게 뒤로 — 소표본 W-Score 수렴이 규정 투수·타자를 앞지르지 않게.
  // · 소표본끼리는 타석 많은 순 → OPS → 점수 순.
  list.sort((a, b) => {
    const sa = isSmallSampleBatter(a) ? 1 : 0;
    const sb = isSmallSampleBatter(b) ? 1 : 0;
    if (sa !== sb) return sa - sb;
    if (sa === 1) {
      return (
        (Number(b.stats?.pa) || 0) - (Number(a.stats?.pa) || 0) ||
        (Number(b.stats?.ops) || 0) - (Number(a.stats?.ops) || 0) ||
        tierScoreOf(b) - tierScoreOf(a)
      );
    }
    return (
      tierRankOf(b) - tierRankOf(a) ||
      tierScoreOf(b) - tierScoreOf(a) ||
      (Number(b.stats?.ops) || 0) - (Number(a.stats?.ops) || 0) ||
      (Number(b.stats?.pa) || 0) - (Number(a.stats?.pa) || 0)
    );
  });
  return list;
}

/** 시즌 규정 이닝 충족 여부(공식 플래그 우선, 없으면 경기 수 × 2이닝 = 6아웃 × 경기). */
export function isQualifiedPitcher(r: any, teamGames?: number | null): boolean {
  const q = r?.stats?.officialQualified;
  if (q === true) return true;
  if (q === false) return false;
  const outs = Number(r?.stats?.outs) || 0;
  const req = Number(r?.stats?.requiredOuts) || (Number(teamGames) > 0 ? Number(teamGames) * 6 : null);
  if (req != null) return outs >= req;
  return outs >= 45;
}

/** ERA 순위를 논하기에 너무 적은 표본(1~3이닝 = 9아웃 이하) — 소표본 ERA 0.00 이 위로 뜨지 않게 뒤로 보낸다 */
export const SMALL_SAMPLE_OUTS = 9;

/**
 * 투수 로스터 정렬 — tier(기본) · ip(이닝순) · era(ERA순).
 * · era: 3.0이닝 초과(10 outs 이상) 표본 투수를 먼저 ERA 오름차순 → outs 내림차순으로 보여 주고,
 *   소표본(1~3이닝 = 9 outs 이하)은 outs 내림차순 → ERA 오름차순으로 뒤에 둔다(1~3이닝 ERA 0.00 이 맨 위로 뜨지 않게).
 * · tier: 소표본(3.0이닝 = 9아웃 미만)은 티어·점수와 무관하게 맨 뒤로 보내고, 그 안에서 티어 → 점수 → outs 내림차순.
 * · 동률은 항상 outs 내림차순을 2차 기준으로 둔다.
 */
export function sortPitcherRoster(
  roster: any[],
  mode: PitcherSortMode,
  teamGames?: number | null
): any[] {
  const list = [...(roster || [])];
  const byOuts = (a: any, b: any) => (Number(b.stats?.outs) || 0) - (Number(a.stats?.outs) || 0);
  const byEra = (a: any, b: any) => eraKey(a) - eraKey(b);
  if (mode === 'ip') {
    list.sort(
      (a, b) => byOuts(a, b) || byEra(a, b) || tierScoreOf(b) - tierScoreOf(a)
    );
    return list;
  }
  if (mode === 'era') {
    list.sort((a, b) => {
      const aSmall = (Number(a.stats?.outs) || 0) <= SMALL_SAMPLE_OUTS ? 1 : 0;
      const bSmall = (Number(b.stats?.outs) || 0) <= SMALL_SAMPLE_OUTS ? 1 : 0;
      if (aSmall !== bSmall) return aSmall - bSmall;
      if (aSmall === 0) return byEra(a, b) || byOuts(a, b) || tierScoreOf(b) - tierScoreOf(a);
      return byOuts(a, b) || byEra(a, b) || tierScoreOf(b) - tierScoreOf(a);
    });
    return list;
  }
  // 티어순: 소표본(3.0이닝 = 9아웃 미만)은 뒤로 — 0.1이닝·ERA 210 투수가 신뢰도 보정으로 ~50점에 수렴해 1위가 되지 않게.
  // · 소표본끼리는 이닝(아웃) 많은 순 → ERA → 점수 순이라 1아웃 ERA 210 이 맨 아래.
  list.sort((a, b) => {
    const sa = isSmallSamplePitcher(a) ? 1 : 0;
    const sb = isSmallSamplePitcher(b) ? 1 : 0;
    if (sa !== sb) return sa - sb;
    if (sa === 1) return byOuts(a, b) || byEra(a, b) || tierScoreOf(b) - tierScoreOf(a);
    return (
      tierRankOf(b) - tierRankOf(a) ||
      tierScoreOf(b) - tierScoreOf(a) ||
      byOuts(a, b) ||
      byEra(a, b)
    );
  });
  return list;
}

// ── 10) 규정 임박 미니 배지 ────────────────────────────────────────────────

export type RegulationNear = {
  /** 타자: 규정타석까지 남은 타석(1~3) */
  batter: Record<string, number>;
  /** 투수: 규정이닝까지 남은 아웃(1~9) */
  pitcher: Record<string, number>;
};

/**
 * 단일 시즌 조회 + teamGames 존재 시, 미달 선수 중 규정까지 3타석 / 3.0이닝(9 outs) 이내.
 * · 규정타석 = requiredPa ?? teamGames × 2 · 규정이닝 아웃 = requiredOuts ?? teamGames × 6.
 * · 통산(ALL)·teamGames 없음·이미 규정 충족은 빈 맵.
 */
export function buildRegulationNearMap(summary: any, year: string): RegulationNear {
  const empty: RegulationNear = { batter: {}, pitcher: {} };
  if (!summary || year === 'ALL') return empty;
  const games = Number(summary.teamGames) || 0;
  if (games <= 0) return empty;
  const batter: Record<string, number> = {};
  for (const r of summary.batterRoster || []) {
    if (r?.stats?.officialQualified === true) continue;
    const pa = Number(r?.stats?.pa) || 0;
    const req = Number(r?.stats?.requiredPa) || games * 2;
    const rem = req - pa;
    if (rem >= 1 && rem <= 3 && r?.player?.id) batter[String(r.player.id)] = rem;
  }
  const pitcher: Record<string, number> = {};
  for (const r of summary.pitcherRoster || []) {
    if (r?.stats?.officialQualified === true) continue;
    const outs = Number(r?.stats?.outs) || 0;
    const req = Number(r?.stats?.requiredOuts) || games * 6;
    const rem = req - outs;
    if (rem >= 1 && rem <= 9 && r?.player?.id) pitcher[String(r.player.id)] = rem;
  }
  return { batter, pitcher };
}

export function formatRegulationBatterChip(remainingPa: number): string {
  return `규정 -${remainingPa}타석`;
}

export function formatRegulationPitcherChip(remainingOuts: number): string {
  return `규정 -${formatInnings(remainingOuts)}이닝`;
}

// ── 11) 포지션별 실책 9개 칩 ───────────────────────────────────────────────

export type PositionErrorChip = { pos: string; count: number; state: 'zero' | 'max' | 'normal' };

/**
 * 9개 포지션 실책 칩의 강약 상태.
 * · 0 → 'zero'(약하게) · 팀 내 최다(1개 이상, 동률 포함) → 'max'(강조) · 그 외 'normal'.
 */
export function buildPositionErrorChips(posCounts: Record<string, number> | null | undefined): PositionErrorChip[] {
  const entries = Object.entries(posCounts || {}).map(([pos, cnt]) => [pos, Number(cnt) || 0] as const);
  const max = entries.reduce((m, [, c]) => Math.max(m, c), 0);
  return entries.map(([pos, count]) => ({
    pos,
    count,
    state: count <= 0 ? 'zero' : count === max && max > 0 ? 'max' : 'normal'
  }));
}
