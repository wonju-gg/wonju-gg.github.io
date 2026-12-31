/**
 * 프로필 `최근 5경기 폼` 데이터 디코더·요약 헬퍼 (2026-12-26).
 *
 * 데이터: `public/data/games/recent_form/{연도}.json` (scripts/build_recent_form.py)
 *   - 각 선수·역할(타자 b / 투수 p)의 **최신 시즌 주 소속** 최근 최대 5경기 (정규리그 · 몰수 제외)
 *   - 행은 배열 인코딩(meta.fields 순서)이라 용량이 작다.
 *
 * 표시 규칙: 기존 시즌 스탯 계산식은 건드리지 않고, 이 파일의 경기별 기록만으로
 *   최근 N경기 요약(타율·OPS / ERA7·WHIP 등)을 새로 계산해 카드에 표시한다.
 */

export type RecentFormRole = 'b' | 'p';

/** [date, opp, ts, os, res, ab, h, d2, d3, hr, rbi, r, bb, hbp, so, sb, pa] */
export type RecentFormBatterRow = [
  string,
  string,
  number | null,
  number | null,
  string,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number
];

/** [date, opp, ts, os, res, outs, h, r, er, bb, hbp, so, hr, bf, np, presult] */
export type RecentFormPitcherRow = [
  string,
  string,
  number | null,
  number | null,
  string,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  string
];

export type RecentFormGroup<Row = RecentFormBatterRow | RecentFormPitcherRow> = {
  lg: string;
  team: string;
  g: Row[];
};

export type RecentFormSeasonFile = {
  meta: {
    version?: number;
    generatedAt?: string;
    season: number;
    maxGames?: number;
    scope?: string;
    fields?: { b?: string[]; p?: string[] };
    teams?: string[];
  };
  players: Record<string, { b?: RecentFormGroup<RecentFormBatterRow>; p?: RecentFormGroup<RecentFormPitcherRow> }>;
};

/** 최신 시즌 파일에서 이 선수·역할의 최근 경기 그룹을 꺼낸다 (없으면 null) */
export function pickRecentFormGroup(
  file: RecentFormSeasonFile | null | undefined,
  playerId: string,
  role: RecentFormRole
): RecentFormGroup | null {
  if (!file || !playerId || !file.players) return null;
  const entry = file.players[playerId];
  if (!entry) return null;
  if (role === 'b') {
    const group = entry.b;
    return group && Array.isArray(group.g) && group.g.length > 0 ? group : null;
  }
  const group = entry.p;
  return group && Array.isArray(group.g) && group.g.length > 0 ? group : null;
}

function fmtRate(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const fixed = value.toFixed(3);
  return fixed.startsWith('0.') ? fixed.slice(1) : fixed;
}

function fmtRate3(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toFixed(3);
}

function fmtIp(outs: number): string {
  const full = Math.floor(outs / 3);
  const rem = outs % 3;
  return `${full}.${rem}`;
}

/** 타자 1경기 주요 결과 1줄 칩 (예: "2안타 1홈런 2타점") */
export function batterGameChip(row: RecentFormBatterRow): string {
  const [, , , , , ab, h, d2, d3, hr, rbi, , bb, hbp, so, sb] = row;
  const parts: string[] = [];
  if (ab === 0 && h === 0) {
    if (bb + hbp > 0) parts.push(`${bb + hbp}볼넷`);
    if (sb > 0) parts.push(`${sb}도루`);
    if (parts.length === 0) parts.push('타석 없음');
    return parts.join(' ');
  }
  if (h > 0) {
    parts.push(`${h}안타`);
    if (hr > 0) parts.push(`${hr}홈런`);
    if (d3 > 0) parts.push(`3루타 ${d3}개`);
    if (d2 > 0) parts.push(`2루타 ${d2}개`);
  } else {
    parts.push(`${ab}타수 무안타`);
  }
  if (rbi > 0) parts.push(`${rbi}타점`);
  if (sb > 0) parts.push(`${sb}도루`);
  if (h === 0) {
    if (bb + hbp > 0) parts.push(`볼넷·사구 ${bb + hbp}`);
    if (so > 0) parts.push(`${so}삼진`);
  } else if (so >= 2) {
    parts.push(`${so}삼진`);
  }
  return parts.join(' ');
}

/** 투수 1경기 주요 결과 1줄 칩 (예: "6.0이닝 8K 2자책 승") */
export function pitcherGameChip(row: RecentFormPitcherRow): string {
  const [, , , , , outs, , , er, , , so, , , , presult] = row;
  const parts: string[] = [`${fmtIp(outs)}이닝`];
  if (outs > 0) {
    if (er === 0) parts.push('무자책');
    else parts.push(`${er}자책`);
  }
  if (so > 0) parts.push(`${so}K`);
  if (presult) parts.push(presult);
  return parts.join(' ');
}

export type RecentBatterSummary = {
  games: number;
  /** 타석 — 원본 박스스코어 game_bat_{연도}.json 의 공식 pa 합계 (없으면 null) */
  pa: number | null;
  ab: number;
  h: number;
  d2: number;
  d3: number;
  hr: number;
  rbi: number;
  r: number;
  bb: number;
  hbp: number;
  so: number;
  sb: number;
  tb: number;
  avg: number | null;
  obp: number | null;
  slg: number | null;
  ops: number | null;
};

/**
 * 최근 N경기 타자 합산 요약.
 * ※ 경기별 박스스코어에는 희생플라이(SF)가 없어 OBP는 SF를 반영하지 않은 근사치다
 *   (시즌 공식 지표와 별개인 '최근 N경기 참고용' 수치).
 */
export function summarizeBatterGames(rows: RecentFormBatterRow[]): RecentBatterSummary {
  let pa = 0,
    hasPa = false,
    ab = 0,
    h = 0,
    d2 = 0,
    d3 = 0,
    hr = 0,
    rbi = 0,
    r = 0,
    bb = 0,
    hbp = 0,
    so = 0,
    sb = 0;
  for (const row of rows) {
    const paVal = row[16];
    if (typeof paVal === 'number' && Number.isFinite(paVal)) {
      pa += paVal;
      hasPa = true;
    }
    ab += row[5];
    h += row[6];
    d2 += row[7];
    d3 += row[8];
    hr += row[9];
    rbi += row[10];
    r += row[11];
    bb += row[12];
    hbp += row[13];
    so += row[14];
    sb += row[15];
  }
  const singles = Math.max(0, h - d2 - d3 - hr);
  const tb = singles + d2 * 2 + d3 * 3 + hr * 4;
  const avg = ab > 0 ? h / ab : null;
  const slg = ab > 0 ? tb / ab : null;
  const obpDen = ab + bb + hbp;
  const obp = obpDen > 0 ? (h + bb + hbp) / obpDen : null;
  const ops = obp != null && slg != null ? obp + slg : null;
  return { games: rows.length, pa: hasPa ? pa : null, ab, h, d2, d3, hr, rbi, r, bb, hbp, so, sb, tb, avg, obp, slg, ops };
}

export type RecentPitcherSummary = {
  games: number;
  outs: number;
  h: number;
  r: number;
  er: number;
  bb: number;
  hbp: number;
  so: number;
  hr: number;
  /** 상대 타자 수(bf) 합계 — 결측 경기뿐이면 null */
  bf: number | null;
  /** 투구 수(np) 합계 — 결측 경기뿐이면 null */
  np: number | null;
  era7: number | null;
  whip: number | null;
};

/** 최근 N경기 투수 합산 요약 (7이닝 기준 ERA7 · WHIP) */
export function summarizePitcherGames(rows: RecentFormPitcherRow[]): RecentPitcherSummary {
  let outs = 0,
    h = 0,
    r = 0,
    er = 0,
    bb = 0,
    hbp = 0,
    so = 0,
    hr = 0,
    bf = 0,
    hasBf = false,
    np = 0,
    hasNp = false;
  for (const row of rows) {
    outs += row[5];
    h += row[6];
    r += row[7];
    er += row[8];
    bb += row[9];
    hbp += row[10];
    so += row[11];
    hr += row[12];
    const bfVal = row[13];
    if (typeof bfVal === 'number' && Number.isFinite(bfVal)) {
      bf += bfVal;
      hasBf = true;
    }
    const npVal = row[14];
    if (typeof npVal === 'number' && Number.isFinite(npVal)) {
      np += npVal;
      hasNp = true;
    }
  }
  const ip = outs / 3;
  const era7 = outs > 0 ? (er * 21) / outs : null;
  const whip = ip > 0 ? (h + bb + hbp) / ip : null;
  return { games: rows.length, outs, h, r, er, bb, hbp, so, hr, bf: hasBf ? bf : null, np: hasNp ? np : null, era7, whip };
}

/** 요약 1줄 문구 — 타자: "타율 .375 · OPS 1.120" / 투수: "ERA7 3.50 · WHIP 1.20" */
export function recentFormSummaryText(
  role: RecentFormRole,
  rows: RecentFormBatterRow[] | RecentFormPitcherRow[]
): string {
  if (role === 'b') {
    const s = summarizeBatterGames(rows as RecentFormBatterRow[]);
    return `타율 ${fmtRate(s.avg)} · OPS ${fmtRate3(s.ops)}`;
  }
  const s = summarizePitcherGames(rows as RecentFormPitcherRow[]);
  return `ERA7 ${s.era7 != null ? s.era7.toFixed(2) : '—'} · WHIP ${s.whip != null ? s.whip.toFixed(2) : '—'}`;
}

/** 요약 보조 문구 — 타자: "5경기 13타수 6안타 1홈런 5타점" / 투수: "5경기 6.2이닝 7K 3자책" */
export function recentFormDetailText(
  role: RecentFormRole,
  rows: RecentFormBatterRow[] | RecentFormPitcherRow[]
): string {
  if (role === 'b') {
    const s = summarizeBatterGames(rows as RecentFormBatterRow[]);
    const parts = [`${s.games}경기`, `${s.ab}타수 ${s.h}안타`];
    if (s.hr > 0) parts.push(`${s.hr}홈런`);
    if (s.rbi > 0) parts.push(`${s.rbi}타점`);
    if (s.sb > 0) parts.push(`${s.sb}도루`);
    return parts.join(' ');
  }
  const s = summarizePitcherGames(rows as RecentFormPitcherRow[]);
  const parts = [`${s.games}경기`, `${fmtIp(s.outs)}이닝`];
  if (s.so > 0) parts.push(`${s.so}K`);
  parts.push(s.er === 0 ? '무자책' : `${s.er}자책`);
  return parts.join(' ');
}

// ============================================================================
// 최근 5경기 지표 셀 (2026-12-31 · 프로필 시안 반영)
//   · 실제 recent_form JSON(원본 박스스코어의 공식 pa 포함)에 있는 값만 표시한다.
//   · 값이 없는 지표는 지어내지 않고 '—' 로 둔다.
// ============================================================================
export type RecentFormCell = { label: string; value: string };

/** 5경기 합산 — 타석 · 타수 · 안타 · 타점 · 도루 · 홈런 · 볼넷 · 삼진 (8셀) */
export function recentBatterSummaryCells(s: RecentBatterSummary): RecentFormCell[] {
  return [
    { label: '타석', value: s.pa != null ? String(s.pa) : '—' },
    { label: '타수', value: String(s.ab) },
    { label: '안타', value: String(s.h) },
    { label: '타점', value: String(s.rbi) },
    { label: '도루', value: String(s.sb) },
    { label: '홈런', value: String(s.hr) },
    { label: '볼넷', value: String(s.bb) },
    { label: '삼진', value: String(s.so) }
  ];
}

/** 경기별 — 타석 · 타수 · 안타 · 타점 · 도루 · 홈런 · 볼넷 · 삼진 */
export function recentBatterGameCells(row: RecentFormBatterRow): RecentFormCell[] {
  const [, , , , , ab, h, , , hr, rbi, , bb, , so, sb, pa] = row;
  return [
    { label: '타석', value: typeof pa === 'number' && Number.isFinite(pa) ? String(pa) : '—' },
    { label: '타수', value: String(ab) },
    { label: '안타', value: String(h) },
    { label: '타점', value: String(rbi) },
    { label: '도루', value: String(sb) },
    { label: '홈런', value: String(hr) },
    { label: '볼넷', value: String(bb) },
    { label: '삼진', value: String(so) }
  ];
}

/** 5경기 합산 — 이닝 · 탈삼진 · 볼넷 · 피안타 · 자책 · 피홈런 · 사구 · 타자 (8셀) */
export function recentPitcherSummaryCells(s: RecentPitcherSummary): RecentFormCell[] {
  return [
    { label: '이닝', value: fmtIp(s.outs) },
    { label: '탈삼진', value: String(s.so) },
    { label: '볼넷', value: String(s.bb) },
    { label: '피안타', value: String(s.h) },
    { label: '자책', value: String(s.er) },
    { label: '피홈런', value: String(s.hr) },
    { label: '사구', value: String(s.hbp) },
    { label: '타자', value: s.bf != null ? String(s.bf) : '—' }
  ];
}

/** 경기별 — 이닝 · 탈삼진 · 볼넷 · 피안타 · 자책 · 피홈런 · 사구 · 타자 · 투구수 */
export function recentPitcherGameCells(row: RecentFormPitcherRow): RecentFormCell[] {
  const [, , , , , outs, h, , er, bb, hbp, so, hr, bf, np] = row;
  const cells: RecentFormCell[] = [
    { label: '이닝', value: fmtIp(outs) },
    { label: '탈삼진', value: String(so) },
    { label: '볼넷', value: String(bb) },
    { label: '피안타', value: String(h) },
    { label: '자책', value: String(er) },
    { label: '피홈런', value: String(hr) },
    { label: '사구', value: String(hbp) }
  ];
  if (typeof bf === 'number' && Number.isFinite(bf)) cells.push({ label: '타자', value: String(bf) });
  if (typeof np === 'number' && Number.isFinite(np)) cells.push({ label: '투구수', value: String(np) });
  return cells;
}
