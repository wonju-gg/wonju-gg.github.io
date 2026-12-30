import type { PitcherBipBucket, SprayBucket } from './math/mathData';

/**
 * 타구 스프레이 집계 (2026-12-31 프로필 고도화 3차)
 *
 * - `spray_summary.json`(선수별 샤드)에는 좌타/우타 손 정보가 없다.
 *   따라서 ±15°를 '당김/반대(Pull/Oppo)'로 단정하지 않고 **좌익 / 중앙 / 우익** 기준으로만 집계한다.
 * - 분모는 `판정 가능 타구`(bips 합계 = dir 합계), 분자는 `안타`(1루·2루·3루·G홈런·장외홈런 합계).
 * - 방향별 안타 바: 좌익(LF+LC) / 중앙(CF) / 우익(RC+RF), 분모는 외야 안타 합계.
 *   내야 안타(IF)는 세 방향 어디에도 속하지 않으므로 별도 개수로만 안내한다.
 */

export type BipOutcome = '1B' | '2B' | '3B' | 'HR_OTF' | 'HR_G' | 'OUT';

export const SPRAY_OUTCOME_ORDER: readonly BipOutcome[] = ['1B', '2B', '3B', 'HR_OTF', 'HR_G', 'OUT'];
export const SPRAY_HIT_OUTCOMES: readonly BipOutcome[] = ['1B', '2B', '3B', 'HR_OTF', 'HR_G'];

export type SprayLikeBucket = Partial<SprayBucket> | Partial<PitcherBipBucket>;

export interface SprayDirectionSplit {
  left: number;
  center: number;
  right: number;
  infield: number;
  /** 좌익 + 중앙 + 우익 (내야 제외) */
  outfield: number;
}

export interface SpraySummary {
  /** 판정 가능 타구 (분모) */
  total: number;
  /** 안타(타자) · 피안타(투수) (분자) */
  hits: number;
  counts: Record<BipOutcome, number>;
  /** 타자: 방향별 안타 — hit_dir 가 없으면 null */
  directionHits: SprayDirectionSplit | null;
  /** 방향별 전체 타구 (외야 = 좌익+좌중+중견+우중+우익) */
  directionBalls: SprayDirectionSplit;
  /** 타구 유형(땅볼·직선·뜬공·내야뜬공) */
  bb: { gb: number; ld: number; fb: number; pu: number; total: number };
}

function emptyCounts(): Record<BipOutcome, number> {
  return { '1B': 0, '2B': 0, '3B': 0, HR_OTF: 0, HR_G: 0, OUT: 0 };
}

function splitFromDir(dir: Record<string, number> | undefined): SprayDirectionSplit {
  const d = dir || {};
  const left = (Number(d.LF) || 0) + (Number(d.LC) || 0);
  const center = Number(d.CF) || 0;
  const right = (Number(d.RC) || 0) + (Number(d.RF) || 0);
  const infield = Number(d.IF) || 0;
  return { left, center, right, infield, outfield: left + center + right };
}

/**
 * 선수 스코프 버킷에서 실제로 그릴 타구(bips) 맵을 얻는다.
 * bips 가 없으면 out/hit_dir/xbh_dir/hr_dir 를 이용해 bips 를 근사 분배한다(기존 동작 보존).
 */
export function resolveSprayBips(
  sc: SprayLikeBucket | null | undefined,
  isBatter: boolean
): Record<string, number> {
  if (!sc) return {};
  if (sc.bips && Object.keys(sc.bips).length > 0) return sc.bips;

  const dir = sc.dir || {};
  const outMap = sc.out || {};
  const extra = isBatter ? (sc as SprayBucket) : null;
  const hitDir = extra?.hit_dir || dir;
  const outDir = extra?.out_dir || dir;
  const xbhDir = extra?.xbh_dir || hitDir;
  const hrDir = extra?.hr_dir || xbhDir;
  const fbBips: Record<string, number> = {};

  const distribute = (
    ocKey: string,
    total: number,
    prefDir: Record<string, number>,
    fallbackZone: string
  ) => {
    if (total <= 0) return;
    const keys = Object.keys(prefDir).filter((k) => (prefDir[k] || 0) > 0);
    if (keys.length === 0) {
      fbBips[`${ocKey}:${fallbackZone}`] = (fbBips[`${ocKey}:${fallbackZone}`] || 0) + total;
      return;
    }
    const sumW = keys.reduce((s, k) => s + (prefDir[k] || 0), 0);
    let rem = total;
    keys.forEach((k, idx) => {
      const share =
        idx === keys.length - 1
          ? rem
          : Math.round((total * (prefDir[k] || 0)) / Math.max(1, sumW));
      const take = Math.max(0, Math.min(rem, share));
      if (take > 0) fbBips[`${ocKey}:${k}`] = (fbBips[`${ocKey}:${k}`] || 0) + take;
      rem -= take;
    });
  };

  const hrTot = outMap.HR || 0;
  const hrOtf = extra?.hr_otf ?? 0;
  const hrG = extra?.hr_g ?? Math.max(0, hrTot - hrOtf);
  distribute('HR_OTF', hrOtf, hrDir, 'CF');
  distribute('HR_G', hrG, hrDir, 'CF');
  distribute('3B', outMap['3B'] || 0, xbhDir, 'RC');
  distribute('2B', outMap['2B'] || 0, xbhDir, 'LC');
  distribute('1B', outMap['1B'] || 0, hitDir, 'IF');
  const outTot =
    (outMap.GB || 0) +
    (outMap.LD || 0) +
    (outMap.FB || 0) +
    (outMap.PU || 0) +
    (outMap.SF || 0) +
    (outMap.ROE || 0) +
    (outMap.FC || 0) +
    (outMap.DP || 0);
  distribute('OUT', outTot, outDir, 'IF');
  return fbBips;
}

export function summarizeSpray(
  sc: SprayLikeBucket | null | undefined,
  isBatter: boolean
): SpraySummary {
  const bips = resolveSprayBips(sc, isBatter);
  const counts = emptyCounts();
  for (const [key, cnt] of Object.entries(bips)) {
    const oc = key.split(':')[0] as BipOutcome;
    if (oc in counts) counts[oc] += Number(cnt) || 0;
  }
  const total = SPRAY_OUTCOME_ORDER.reduce((s, k) => s + counts[k], 0);
  const hits = SPRAY_HIT_OUTCOMES.reduce((s, k) => s + counts[k], 0);

  const dir = (sc?.dir || {}) as Record<string, number>;
  const directionBalls = splitFromDir(dir);

  const hitDir = isBatter ? (sc as SprayBucket | undefined)?.hit_dir : undefined;
  const hitDirTotal = hitDir ? Object.values(hitDir).reduce((s, v) => s + (Number(v) || 0), 0) : 0;
  const directionHits = hitDir && hitDirTotal > 0 ? splitFromDir(hitDir) : null;

  const bbRaw = (sc?.bb_type || {}) as Record<string, number>;
  const gb = Number(bbRaw.GB) || 0;
  const ld = Number(bbRaw.LD) || 0;
  const fb = Number(bbRaw.FB) || 0;
  const pu = Number(bbRaw.PU) || 0;

  return {
    total,
    hits,
    counts,
    directionHits,
    directionBalls,
    bb: { gb, ld, fb, pu, total: gb + ld + fb + pu }
  };
}

/** 방향별 비율(%) — 분모가 0이면 0 */
export function pctOf(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}
