// 선수 스플릿 경량 JSON(public/data/games/splits/{xx}.json 샤드 + splits/index.json) 디코더 & 타입
// - 파일은 용량 절감을 위해 각 스플릿 값을 배열로 저장하고, 필드 순서는 meta.fields 에 명시한다.
// - 비율 지표(AVG/OBP/SLG/OPS/ERA7)는 meta.rateScale(1000)배 정수로 저장되어 있어 디코더에서 실수로 되돌린다.
// - players[선수ID].b = 타자 스플릿, .p = 투수 스플릿 (투타 겸업 선수 분리)
// - 프로필·비교 화면은 전체 player_splits.json 을 받지 않고, 해당 선수 ID 앞 2자 샤드 1개만 받는다.

import { loadPlayerSplitShard, loadPlayerSplitsIndex, playerSplitShardPrefix } from './math/mathData';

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

export type PlayerSplitsMeta = {
  generatedAt: string;
  rateScale: number;
  seasonRange: [number, number];
  method: string;
  counts: Record<string, number>;
  thresholds: { h2hMinPa: number; h2hTopN: number; styleMinOuts: number; styleMinG: number };
  fields: Record<string, string[]>;
  [key: string]: unknown;
};

/** 샤드 1개의 선수 항목(원본 배열 인코딩 그대로, 디코딩 전) */
export type PlayerSplitsRawEntry = { b?: any; p?: any };

/** splits/index.json — 전체 meta + 샤드 목록(접두사 → 선수 수) */
export type PlayerSplitsIndex = {
  version?: number;
  generatedAt?: string;
  prefixLen?: number;
  playerCount?: number;
  shards: Record<string, number>;
  meta: PlayerSplitsMeta;
};

const RATE_FIELDS = new Set(['AVG', 'OBP', 'SLG', 'OPS', 'ERA7']);
// 현재 운영 중인 태장 2·3·4구장만 디코드·노출한다(태장 1구장 원본 값은 샤드에 보존, 미노출).
const STADIUM_KEYS = ['태장2', '태장3', '태장4'] as const;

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

export function decodePlayerSplitsEntry(raw: any, fields: Record<string, string[]>, scale: number): PlayerSplits {
  const decoded: PlayerSplits = {};
  if (!raw || typeof raw !== 'object') return decoded;
  if (raw.b) decoded.b = decodeRole(raw.b, fields, scale, false) as BatSplits;
  if (raw.p) decoded.p = decodeRole(raw.p, fields, scale, true) as PitSplits;
  return decoded;
}

let indexPromise: Promise<PlayerSplitsIndex | null> | null = null;
const decodedShardPromises = new Map<string, Promise<Record<string, PlayerSplits> | null>>();

function getSplitsIndex(): Promise<PlayerSplitsIndex | null> {
  if (!indexPromise) {
    indexPromise = loadPlayerSplitsIndex().then((index) => {
      if (!index || typeof index !== 'object' || !index.meta) {
        indexPromise = null; // 실패 시 재시도 가능하게
        return null;
      }
      return index;
    });
  }
  return indexPromise;
}

function getDecodedShard(prefix: string, meta: PlayerSplitsMeta): Promise<Record<string, PlayerSplits> | null> {
  const cached = decodedShardPromises.get(prefix);
  if (cached) return cached;
  const promise = loadPlayerSplitShard(prefix).then((rawShard) => {
    if (rawShard == null) {
      decodedShardPromises.delete(prefix); // 실패 시 다음 진입에서 재시도
      return null;
    }
    const fields = meta.fields || {};
    const scale = Number(meta.rateScale) || 1000;
    const decoded: Record<string, PlayerSplits> = {};
    for (const [pid, entry] of Object.entries(rawShard)) {
      decoded[pid] = decodePlayerSplitsEntry(entry, fields, scale);
    }
    return decoded;
  });
  decodedShardPromises.set(prefix, promise);
  return promise;
}

/**
 * 선수 1명의 스플릿을 로드한다.
 * splits/index.json(meta)은 최초 1회, 이후 그 선수 ID 앞 2자 샤드(splits/{xx}.json) 1개만 받는다.
 * 같은 접두사 선수는 디코딩 캐시를 공유하므로 두 번째 선수는 네트워크 요청 없이 바로 나온다.
 */
export async function loadPlayerSplit(id: string): Promise<PlayerSplits | null> {
  if (!id) return null;
  const index = await getSplitsIndex();
  if (!index) return null;
  const shard = await getDecodedShard(playerSplitShardPrefix(id), index.meta);
  if (!shard) return null;
  return shard[id] ?? null;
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
