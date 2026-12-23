// 선수 스플릿 경량 JSON(public/data/games/player_splits.json) 디코더 & 타입
// - 파일은 용량 절감을 위해 각 스플릿 값을 배열로 저장하고, 필드 순서는 meta.fields 에 명시한다.
// - 비율 지표(AVG/OBP/SLG/OPS/ERA7)는 meta.rateScale(1000)배 정수로 저장되어 있어 디코더에서 실수로 되돌린다.
// - players[선수ID].b = 타자 스플릿, .p = 투수 스플릿 (투타 겸업 선수 분리)

import { loadPlayerSplitsRaw } from './math/mathData';

export type VsStats = {
  PA: number;
  AB: number;
  H: number;
  '2B': number;
  '3B': number;
  HR: number;
  BB: number;
  HBP: number;
  SO: number;
  AVG: number;
  OBP: number;
  SLG: number;
  OPS: number;
};

export type BatStadiumStats = {
  G: number;
  PA: number;
  AB: number;
  H: number;
  HR: number;
  AVG: number;
  OBP: number;
  SLG: number;
  OPS: number;
};

export type PitStadiumStats = {
  G: number;
  outs: number;
  ER: number;
  ERA7: number;
  SO: number;
};

export type BatTimeStats = {
  G: number;
  PA: number;
  AVG: number;
  OPS: number;
};

export type PitTimeStats = {
  G: number;
  outs: number;
  ERA7: number;
  SO: number;
};

export type BatInningStats = {
  PA: number;
  AB: number;
  H: number;
  BB: number;
  HBP: number;
  SO: number;
  AVG: number;
  OBP: number;
  OPS: number;
};

export type H2hStats = VsStats & {
  id: string;
  name: string;
  hand: string;
};

export type PitcherBestGame = {
  date: string;
  opp: string;
  stadium: string;
  result: string;
  ip_str: string;
  h: number;
  er: number;
  bb: number;
  so: number;
  np: number | null;
  score: number;
};

export type BatSplits = {
  vsThrows?: { R?: VsStats; L?: VsStats };
  stadiums?: Partial<Record<'태장1' | '태장2' | '태장3' | '태장4', BatStadiumStats>>;
  timeSplits?: { morning?: BatTimeStats; afternoon?: BatTimeStats };
  inningSplits?: { early?: BatInningStats; mid?: BatInningStats; late?: BatInningStats };
  regularVsPo?: { regular: BatStadiumStats; po: BatStadiumStats };
  h2h?: H2hStats[];
};

export type PitSplits = {
  vsBats?: { R?: VsStats; L?: VsStats };
  stadiums?: Partial<Record<'태장1' | '태장2' | '태장3' | '태장4', PitStadiumStats>>;
  timeSplits?: { morning?: PitTimeStats; afternoon?: PitTimeStats };
  regularVsPo?: { regular: PitStadiumStats; po: PitStadiumStats };
  h2h?: H2hStats[];
  pitcherBest?: PitcherBestGame;
  pitcherStyle?: string[];
};

export type PlayerSplits = { b?: BatSplits; p?: PitSplits };

export type PlayerSplitsData = {
  meta: {
    generatedAt: string;
    rateScale: number;
    seasonRange: [number, number];
    method: string;
    counts: Record<string, number>;
    thresholds: { h2hMinPa: number; h2hTopN: number; styleMinOuts: number; styleMinG: number };
    fields: Record<string, string[]>;
  };
  players: Record<string, PlayerSplits>;
};

const RATE_FIELDS = new Set(['AVG', 'OBP', 'SLG', 'OPS', 'ERA7']);
const STADIUM_KEYS = ['태장1', '태장2', '태장3', '태장4'] as const;

function decodeRow(fields: string[], arr: any[], scale: number): any {
  const row: Record<string, number> = {};
  if (!Array.isArray(arr)) return row;
  fields.forEach((field, idx) => {
    const raw = Number(arr[idx]);
    const value = Number.isFinite(raw) ? raw : 0;
    row[field] = RATE_FIELDS.has(field) ? value / scale : value;
  });
  return row;
}

function decodeVsBucket(bucket: any, fields: string[], scale: number): { R?: VsStats; L?: VsStats } {
  const out: any = {};
  if (bucket && Array.isArray(bucket.R)) out.R = decodeRow(fields, bucket.R, scale);
  if (bucket && Array.isArray(bucket.L)) out.L = decodeRow(fields, bucket.L, scale);
  return out;
}

function decodeH2h(list: any, fields: string[], scale: number): H2hStats[] {
  if (!Array.isArray(list)) return [];
  return list.map((entry: any[]) => {
    const [id, name, hand, ...rest] = entry;
    return { id: String(id || ''), name: String(name || ''), hand: String(hand || ''), ...decodeRow(fields, rest, scale) } as H2hStats;
  });
}

function decodeRole(role: any, fields: Record<string, string[]>, scale: number, isPitcher: boolean): any {
  if (!role || typeof role !== 'object') return undefined;
  const out: any = {};
  if (isPitcher) {
    if (role.vsBats) out.vsBats = decodeVsBucket(role.vsBats, fields.vs, scale);
    if (role.stadiums) {
      out.stadiums = {};
      for (const sk of STADIUM_KEYS) {
        if (Array.isArray(role.stadiums[sk])) out.stadiums[sk] = decodeRow(fields.pitStadium, role.stadiums[sk], scale);
      }
    }
    if (role.timeSplits) {
      out.timeSplits = {};
      if (Array.isArray(role.timeSplits.morning)) out.timeSplits.morning = decodeRow(fields.pitTime, role.timeSplits.morning, scale);
      if (Array.isArray(role.timeSplits.afternoon)) out.timeSplits.afternoon = decodeRow(fields.pitTime, role.timeSplits.afternoon, scale);
    }
    if (role.regularVsPo) {
      out.regularVsPo = {
        regular: decodeRow(fields.poPit, role.regularVsPo.regular, scale),
        po: decodeRow(fields.poPit, role.regularVsPo.po, scale)
      };
    }
    if (role.h2h) out.h2h = decodeH2h(role.h2h, fields.h2h, scale);
    if (role.pitcherBest) out.pitcherBest = role.pitcherBest as PitcherBestGame;
    if (Array.isArray(role.pitcherStyle)) out.pitcherStyle = role.pitcherStyle.map(String);
  } else {
    if (role.vsThrows) out.vsThrows = decodeVsBucket(role.vsThrows, fields.vs, scale);
    if (role.stadiums) {
      out.stadiums = {};
      for (const sk of STADIUM_KEYS) {
        if (Array.isArray(role.stadiums[sk])) out.stadiums[sk] = decodeRow(fields.batStadium, role.stadiums[sk], scale);
      }
    }
    if (role.timeSplits) {
      out.timeSplits = {};
      if (Array.isArray(role.timeSplits.morning)) out.timeSplits.morning = decodeRow(fields.batTime, role.timeSplits.morning, scale);
      if (Array.isArray(role.timeSplits.afternoon)) out.timeSplits.afternoon = decodeRow(fields.batTime, role.timeSplits.afternoon, scale);
    }
    if (role.inningSplits) {
      out.inningSplits = {};
      for (const bk of ['early', 'mid', 'late'] as const) {
        if (Array.isArray(role.inningSplits[bk])) out.inningSplits[bk] = decodeRow(fields.batInning, role.inningSplits[bk], scale);
      }
    }
    if (role.regularVsPo) {
      out.regularVsPo = {
        regular: decodeRow(fields.poBat, role.regularVsPo.regular, scale),
        po: decodeRow(fields.poBat, role.regularVsPo.po, scale)
      };
    }
    if (role.h2h) out.h2h = decodeH2h(role.h2h, fields.h2h, scale);
  }
  return out;
}

export function decodePlayerSplitsData(raw: any): PlayerSplitsData | null {
  if (!raw || typeof raw !== 'object' || !raw.players) return null;
  const fields: Record<string, string[]> = raw.meta?.fields || {};
  const scale = Number(raw.meta?.rateScale) || 1000;
  const players: Record<string, PlayerSplits> = {};
  for (const [pid, entry] of Object.entries<any>(raw.players)) {
    if (!entry || typeof entry !== 'object') continue;
    const decoded: PlayerSplits = {};
    if (entry.b) decoded.b = decodeRole(entry.b, fields, scale, false);
    if (entry.p) decoded.p = decodeRole(entry.p, fields, scale, true);
    players[pid] = decoded;
  }
  return { meta: raw.meta, players };
}

let decodedPromise: Promise<PlayerSplitsData | null> | null = null;

/** player_splits.json 을 lazy 로드하고 배열 → 객체로 디코딩한다(결과는 세션 동안 캐시). */
export function loadPlayerSplits(): Promise<PlayerSplitsData | null> {
  if (!decodedPromise) {
    decodedPromise = loadPlayerSplitsRaw()
      .then((raw) => decodePlayerSplitsData(raw))
      .then((decoded) => {
        if (!decoded) decodedPromise = null;
        return decoded;
      });
  }
  return decodedPromise;
}

/** 완투 경기 기준 투타 상성 한 줄 요약 문자열 (예: "vs 우투 · OPS 1.338 (35타석)") */
export function vsSummary(vs?: { R?: VsStats; L?: VsStats }, kind: 'throws' | 'bats' = 'throws'): string | null {
  if (!vs) return null;
  const parts: string[] = [];
  const labels = kind === 'throws' ? { R: 'vs 우투', L: 'vs 좌투' } : { R: 'vs 우타', L: 'vs 좌타' };
  (['R', 'L'] as const).forEach((hand) => {
    const row = vs[hand];
    if (row && row.PA > 0) parts.push(`${labels[hand]} OPS ${row.OPS.toFixed(3)} (${row.PA}타석)`);
  });
  return parts.length > 0 ? parts.join(' · ') : null;
}
