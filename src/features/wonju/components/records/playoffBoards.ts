/**
 * 가을야구(포스트시즌) 통산 리더 보드 — 칩 전환형 TOP 5 헬퍼 (2026-12-31)
 *
 * 데이터: public/data/playoff_summary.json — scripts/build_extras.py 가 playoff_boxscores 전체 풀에서
 * 기준별로 따로 계산한 리더 목록(각 10명)을 쓴다.
 *  · 타격: 안타(battingTopHits) · 타점(battingTopRbi) · OPS(battingTopOps · 30타석 이상) · 홈런(battingTopHr)
 *  · 투구: 탈삼진(pitchingTopSo) · 다승(pitchingTopWins) · ERA(pitchingTopEra · 30아웃 이상)
 *
 * 주의: 홈런 TOP 10 같은 한 목록 안에서 다른 기준의 1위를 고르면 전체 최다 안타/타점 선수가 빠진다.
 *       기준마다 그 기준으로 정렬된 목록을 써야 한다.
 */

export type PoBatterKey = 'h' | 'rbi' | 'ops' | 'hr';
export type PoPitcherKey = 'so' | 'w' | 'era';
export type PoBoardType = 'BATTER' | 'PITCHER';

export type PoChip<K extends string> = {
  key: K;
  label: string;
  /** playoff_summary.json 의 리더 목록 필드명 */
  field: string;
  /** lgSplit 리그별 내역을 뽑을 때 쓰는 키 (없으면 내역 생략) */
  splitKey: string | null;
  /** 기준별 자격 안내 (예: OPS 30타석 이상) */
  note?: string;
};

export const PO_BATTER_CHIPS: PoChip<PoBatterKey>[] = [
  { key: 'h', label: '안타', field: 'battingTopHits', splitKey: 'h' },
  { key: 'rbi', label: '타점', field: 'battingTopRbi', splitKey: 'rbi' },
  { key: 'ops', label: 'OPS', field: 'battingTopOps', splitKey: null, note: '30타석 이상' },
  { key: 'hr', label: '홈런', field: 'battingTopHr', splitKey: 'hr' }
];

export const PO_PITCHER_CHIPS: PoChip<PoPitcherKey>[] = [
  { key: 'so', label: '탈삼진', field: 'pitchingTopSo', splitKey: 'so' },
  { key: 'w', label: '다승', field: 'pitchingTopWins', splitKey: 'w' },
  { key: 'era', label: 'ERA', field: 'pitchingTopEra', splitKey: 'era7', note: '30아웃 이상' }
];

/** 보드에 보여 주는 순위 인원 (기존 투수 TOP 3 → TOP 5 로 확대) */
export const PO_TOP_N = 5;

export function poChipsFor(type: PoBoardType): PoChip<string>[] {
  return (type === 'BATTER' ? PO_BATTER_CHIPS : PO_PITCHER_CHIPS) as PoChip<string>[];
}

export function poChipByKey<K extends string>(chips: PoChip<K>[], key: K): PoChip<K> {
  return chips.find((c) => c.key === key) ?? chips[0];
}

/** 리그 블록(byLeague[lg] 또는 루트)에서 선택 기준의 TOP N 을 꺼낸다 */
export function pickPoBoard(leagueData: any, field: string, limit: number = PO_TOP_N): any[] {
  const rows = leagueData && Array.isArray(leagueData[field]) ? leagueData[field] : [];
  return rows.slice(0, limit);
}

/**
 * 아웃카운트 → 야구식 이닝 표기.
 *  · 208아웃 → 69.1 · 98아웃 → 32.2 · 198아웃 → 66 (3의 배수면 소수점 없이)
 *  · outs 가 없으면 십진 이닝(ip: 208/3 = 69.3)을 야구식으로 되돌린다.
 */
export function formatPoInnings(outs?: number | null, ip?: number | null): string {
  const o = Number(outs);
  if (outs != null && Number.isFinite(o) && o >= 0) {
    const n = Math.round(o);
    const rem = n % 3;
    return rem === 0 ? `${Math.floor(n / 3)}` : `${Math.floor(n / 3)}.${rem}`;
  }
  const n = Number(ip);
  if (ip != null && Number.isFinite(n) && n >= 0) {
    const whole = Math.floor(n + 1e-6);
    const rem = Math.round((n - whole) * 3);
    if (rem <= 0) return `${whole}`;
    if (rem >= 3) return `${whole + 1}`;
    return `${whole}.${rem}`;
  }
  return '—';
}

/** 행 오른쪽 강조 값 — 선택한 기준과 일치 */
export function poBatterValue(row: any, key: PoBatterKey): string {
  switch (key) {
    case 'h':
      return `${Number(row?.h ?? 0)}안타`;
    case 'rbi':
      return `${Number(row?.rbi ?? 0)}타점`;
    case 'ops':
      return row?.ops == null ? '—' : Number(row.ops).toFixed(3);
    case 'hr':
      return `${Number(row?.hr ?? 0)}홈런`;
  }
}

export function poPitcherValue(row: any, key: PoPitcherKey): string {
  switch (key) {
    case 'so':
      return `${Number(row?.so ?? 0)}K`;
    case 'w':
      return `${Number(row?.w ?? 0)}승`;
    case 'era':
      return row?.era7 == null ? '—' : Number(row.era7).toFixed(2);
  }
}

/** 행 보조 줄 — 핵심 수치 요약 (칩을 바꿔도 유지) */
export function poBatterDetail(row: any): string {
  const ops = row?.ops == null ? '—' : Number(row.ops).toFixed(3);
  return `${Number(row?.g ?? 0)}G · ${Number(row?.h ?? 0)}안타 · ${Number(row?.rbi ?? 0)}타점 · OPS ${ops}`;
}

export function poPitcherDetail(row: any): string {
  const era = row?.era7 == null ? '—' : Number(row.era7).toFixed(2);
  return `${Number(row?.g ?? 0)}G · ${formatPoInnings(row?.outs, row?.ip)}이닝 · ERA ${era}`;
}

/** 배지 = 기록이 나온 리그. lgSplit 에 그 기준 값이 없으면(OPS) 출전 리그(lg)로 폴백 */
export function poBadgeLeagues(row: any, splitKey: string | null): string[] {
  const lgs = Array.isArray(row?.lg) ? row.lg.map(String) : [];
  const split = Array.isArray(row?.lgSplit) ? row.lgSplit : [];
  if (splitKey && split.length > 0) {
    const withStat = split
      .filter((s: any) => Number(s?.[splitKey] ?? 0) > 0)
      .map((s: any) => String(s.lg));
    if (withStat.length > 0) return withStat;
  }
  return lgs;
}

/**
 * 두 리그 이상에 기록이 걸친 선수만 리그별 내역을 덧붙인다 — 예: ` · 홈런 북원 4 / 영서 2`
 * (북원·영서 탭 안에서는 리그가 하나뿐이라 빈 문자열)
 */
export function poSplitSuffix(row: any, splitKey: string | null, label: string): string {
  if (!splitKey) return '';
  const lgs = Array.isArray(row?.lg) ? row.lg.map(String) : [];
  const split = Array.isArray(row?.lgSplit) ? row.lgSplit : [];
  if (lgs.length <= 1 || split.length <= 1) return '';
  const parts = split
    .filter((s: any) => Number(s?.[splitKey] ?? 0) > 0 || lgs.includes(String(s.lg)))
    .map((s: any) => `${s.lg} ${splitKey === 'era7' ? Number(s.era7).toFixed(2) : s[splitKey]}`);
  if (parts.length <= 1) return '';
  return ` · ${label} ${parts.join(' / ')}`;
}
