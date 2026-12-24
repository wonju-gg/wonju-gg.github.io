import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { CustomSelectSheet } from './CustomSelectSheet';
import { ChevronLeft, ChevronRight, Compass, ShieldAlert } from 'lucide-react';
import {
  loadPitcherBipSolo,
  loadSprayForPlayers,
  type PitcherBipBucket,
  type SprayBucket,
} from '../math/mathData';

interface SprayChartCardProps {
  playerId: string;
  playerName: string;
  playerType: 'BATTER' | 'PITCHER';
  period: string;
}

type BipOutcome = '1B' | '2B' | '3B' | 'HR_OTF' | 'HR_G' | 'OUT';

interface FieldDot {
  id: string;
  outcome: BipOutcome;
  zone: string;
  dirKey: string;
  x: number;
  y: number;
  countInCell: number;
  label: string;
}

const CX = 190;
const CY = 296;

const OUTCOME_META: Record<
  BipOutcome,
  { label: string; short: string; fill: string; stroke: string; radius: number; order: number }
> = {
  OUT: { label: '아웃 타구', short: '아웃', fill: '#94a3b8', stroke: '#0f172a', radius: 3.7, order: 0 },
  '1B': { label: '1루타', short: '1루타', fill: '#f97316', stroke: '#431407', radius: 4.5, order: 1 },
  '2B': { label: '2루타', short: '2루타', fill: '#818cf8', stroke: '#1e1b4b', radius: 5.0, order: 2 },
  '3B': { label: '3루타', short: '3루타', fill: '#facc15', stroke: '#422006', radius: 5.3, order: 3 },
  HR_G: { label: 'G홈런 (그라운드)', short: 'G홈런', fill: '#14b8a6', stroke: '#f0fdfa', radius: 5.4, order: 4 },
  HR_OTF: { label: '장외홈런 (담장넘김)', short: '장외홈런', fill: '#ec4899', stroke: '#500724', radius: 5.7, order: 5 },
};

const OF_SECTORS = [
  { key: 'LF', label: '좌익', deg0: -135, deg1: -117, lx: 78, ly: 138 },
  { key: 'LC', label: '좌중', deg0: -117, deg1: -99, lx: 122, ly: 86 },
  { key: 'CF', label: '중견', deg0: -99, deg1: -81, lx: 190, ly: 66 },
  { key: 'RC', label: '우중', deg0: -81, deg1: -63, lx: 258, ly: 86 },
  { key: 'RF', label: '우익', deg0: -63, deg1: -45, lx: 302, ly: 138 },
] as const;

const ZONE_LABELS: Record<string, string> = {
  LF: '좌익(LF)',
  LC: '좌중간(LC)',
  CF: '중견(CF)',
  RC: '우중간(RC)',
  RF: '우익(RF)',
  P: '투수 앞',
  C: '포수 앞',
  '1B': '1루수 방면',
  '2B': '2루수 방면',
  '3B': '3루수 방면',
  SS: '유격수 방면',
  IF: '내야 방면',
  UNK: '방향 미표기',
};

const INFIELD_CENTERS: Record<string, { x: number; y: number; spread: number; dirKey: string }> = {
  P: { x: CX, y: CY - 45, spread: 10, dirKey: 'IF' },
  C: { x: CX, y: CY - 8, spread: 8, dirKey: 'IF' },
  '1B': { x: CX + 40, y: CY - 50, spread: 14, dirKey: 'IF' },
  '2B': { x: CX + 24, y: CY - 82, spread: 15, dirKey: 'IF' },
  SS: { x: CX - 24, y: CY - 82, spread: 15, dirKey: 'IF' },
  '3B': { x: CX - 40, y: CY - 50, spread: 14, dirKey: 'IF' },
  IF: { x: CX, y: CY - 62, spread: 24, dirKey: 'IF' },
};

function wallRadius(deg: number): number {
  const t = Math.max(0, Math.min(1, (deg + 135) / 90));
  return 192 + 52 * Math.pow(Math.sin(Math.PI * t), 0.72);
}

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function buildStadiumPath(radiusOffset = 0, degStart = -138, degEnd = -42, steps = 48): string {
  const pts: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const deg = degStart + ((degEnd - degStart) * i) / steps;
    const r = wallRadius(deg) + radiusOffset;
    const [x, y] = polar(CX, CY, r, deg);
    pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const [ex, ey] = polar(CX, CY, 22, degEnd);
  const [sx, sy] = polar(CX, CY, 22, degStart);
  pts.push(`L${ex.toFixed(1)},${ey.toFixed(1)} A22,22 0 0 1 ${sx.toFixed(1)},${sy.toFixed(1)} Z`);
  return pts.join(' ');
}

function buildArcBandPath(innerOff: number, outerOff: number, degStart = -136, degEnd = -44, steps = 44): string {
  const outer: string[] = [];
  const inner: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const deg = degStart + ((degEnd - degStart) * i) / steps;
    const rOut = wallRadius(deg) + outerOff;
    const rIn = wallRadius(deg) + innerOff;
    const [xo, yo] = polar(CX, CY, rOut, deg);
    const [xi, yi] = polar(CX, CY, rIn, deg);
    outer.push(`${i === 0 ? 'M' : 'L'}${xo.toFixed(1)},${yo.toFixed(1)}`);
    inner.unshift(`L${xi.toFixed(1)},${yi.toFixed(1)}`);
  }
  return `${outer.join(' ')} ${inner.join(' ')} Z`;
}

function buildSectorPath(deg0: number, deg1: number, rIn: number): string {
  const steps = 12;
  const outer: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const deg = deg0 + ((deg1 - deg0) * i) / steps;
    const rOut = wallRadius(deg);
    const [x, y] = polar(CX, CY, rOut, deg);
    outer.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const [ix1, iy1] = polar(CX, CY, rIn, deg1);
  const [ix0, iy0] = polar(CX, CY, rIn, deg0);
  return `${outer.join(' ')} L${ix1.toFixed(1)},${iy1.toFixed(1)} A${rIn},${rIn} 0 0 0 ${ix0.toFixed(1)},${iy0.toFixed(1)} Z`;
}

function halton(index: number, base: number): number {
  let result = 0;
  let f = 1 / base;
  let i = index;
  while (i > 0) {
    result += f * (i % base);
    i = Math.floor(i / base);
    f /= base;
  }
  return result;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function generateFieldDots(bips: Record<string, number> | undefined, pid: string): FieldDot[] {
  if (!bips) return [];
  const dots: FieldDot[] = [];
  const sectorMap = Object.fromEntries(OF_SECTORS.map((s) => [s.key, s]));

  const entries = Object.entries(bips)
    .filter(([, cnt]) => cnt > 0)
    .sort(([a], [b]) => a.localeCompare(b));

  for (const [key, count] of entries) {
    const [ocRaw, zoneRaw] = key.split(':');
    const outcome = ocRaw as BipOutcome;
    if (!(outcome in OUTCOME_META)) continue;
    const zone = zoneRaw || 'UNK';
    const seedOffset = hashSeed(`${pid}:${key}`) % 97;
    // Cap rendered dots per individual cell only if huge (> 120) so SVG stays silky smooth
    const renderCount = Math.min(count, 120);

    for (let i = 0; i < renderCount; i += 1) {
      const u = halton(i + 1 + seedOffset, 2);
      const v = halton(i + 1 + seedOffset, 3);
      let x = CX;
      let y = CY - 120;
      let dirKey = 'IF';

      const ofSec = sectorMap[zone];
      if (ofSec) {
        dirKey = zone;
        const pad = 2.2;
        const deg = ofSec.deg0 + pad + u * (ofSec.deg1 - ofSec.deg0 - pad * 2);
        const wR = wallRadius(deg);
        let rMin = 0.45 * wR;
        let rMax = 0.72 * wR;
        if (outcome === '1B') {
          rMin = 0.44 * wR;
          rMax = 0.70 * wR;
        } else if (outcome === '2B') {
          rMin = 0.67 * wR;
          rMax = 0.89 * wR;
        } else if (outcome === '3B') {
          rMin = 0.81 * wR;
          rMax = 0.94 * wR;
        } else if (outcome === 'HR_G') {
          rMin = wR - 18;
          rMax = wR - 4;
        } else if (outcome === 'HR_OTF') {
          rMin = wR + 8;
          rMax = wR + 24;
        } else {
          rMin = 0.47 * wR;
          rMax = 0.86 * wR;
        }
        const r = rMin + v * (rMax - rMin);
        [x, y] = polar(CX, CY, r, deg);
      } else if (zone in INFIELD_CENTERS && outcome !== 'HR_OTF' && outcome !== 'HR_G') {
        const c = INFIELD_CENTERS[zone];
        dirKey = c.dirKey;
        const angle = u * Math.PI * 2;
        const rad = Math.sqrt(v) * c.spread;
        x = c.x + Math.cos(angle) * rad;
        y = c.y + Math.sin(angle) * rad;
      } else if (outcome === 'HR_OTF' || outcome === 'HR_G') {
        // UNK direction HR: spread across outfield wall / warning track
        dirKey = 'CF';
        const deg = -124 + u * 68;
        const wR = wallRadius(deg);
        const r = outcome === 'HR_OTF' ? wR + 8 + v * 15 : wR - 17 + v * 12;
        [x, y] = polar(CX, CY, r, deg);
      } else {
        // UNK non-HR: place gently in shallow/mid field
        dirKey = 'IF';
        const deg = -126 + u * 72;
        const r = outcome === '2B' || outcome === '3B' ? 145 + v * 35 : 65 + v * 48;
        [x, y] = polar(CX, CY, r, deg);
      }

      const zoneTxt = ZONE_LABELS[zone] || zone;
      dots.push({
        id: `${key}-${i}`,
        outcome,
        zone,
        dirKey,
        x,
        y,
        countInCell: count,
        label: `${zoneTxt} · ${OUTCOME_META[outcome].label} (${count}회)`,
      });
    }
  }

  // Draw higher-value outcomes on top so HR/2B/3B stand out clearly
  dots.sort((a, b) => OUTCOME_META[a.outcome].order - OUTCOME_META[b.outcome].order);
  return dots;
}

const STATIC_STADIUM_PATHS = {
  outerTurf: buildStadiumPath(0, -137, -43),
  warningTrack: buildArcBandPath(-13, 0, -137, -43),
  grassTurf: buildStadiumPath(-13, -137, -43),
  infieldArc: `M${polar(CX, CY, 94, -135)[0].toFixed(1)},${polar(CX, CY, 94, -135)[1].toFixed(1)} A94,94 0 0 1 ${polar(CX, CY, 94, -45)[0].toFixed(1)},${polar(CX, CY, 94, -45)[1].toFixed(1)} L${CX},${CY} Z`,
  mowedArcs: [126, 162, 198].map((r) => {
    const [x0, y0] = polar(CX, CY, r, -135);
    const [x1, y1] = polar(CX, CY, r, -45);
    return { r, d: `M${x0.toFixed(1)},${y0.toFixed(1)} A${r},${r} 0 0 1 ${x1.toFixed(1)},${y1.toFixed(1)}` };
  }),
  sectors: OF_SECTORS.map((sec) => {
    const [lx, ly] = polar(CX, CY, wallRadius((sec.deg0 + sec.deg1) / 2) - 21, (sec.deg0 + sec.deg1) / 2);
    return { ...sec, d: buildSectorPath(sec.deg0, sec.deg1, 92), lx, ly };
  }),
  lfEnd: polar(CX, CY, wallRadius(-135) + 26, -135),
  rfEnd: polar(CX, CY, wallRadius(-45) + 26, -45),
};

const StaticStadiumLayer = memo(function StaticStadiumLayer({ playerId }: { playerId: string }) {
  return (
    <g>
      <defs>
        <radialGradient id={`turf-${playerId}`} cx="50%" cy="86%" r="72%">
          <stop offset="0%" stopColor="#134e4a" />
          <stop offset="65%" stopColor="#0f3d3e" />
          <stop offset="100%" stopColor="#0b2c2f" />
        </radialGradient>
        <radialGradient id={`dirt-${playerId}`} cx="50%" cy="72%" r="60%">
          <stop offset="0%" stopColor="#854d27" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#713f12" stopOpacity="0.30" />
        </radialGradient>
      </defs>

      <path d={STATIC_STADIUM_PATHS.outerTurf} fill="#0b1322" stroke="#475569" strokeWidth="1.6" />
      <path d={STATIC_STADIUM_PATHS.grassTurf} fill={`url(#turf-${playerId})`} />
      <path d={STATIC_STADIUM_PATHS.warningTrack} fill="#78350f" fillOpacity="0.32" />

      {STATIC_STADIUM_PATHS.mowedArcs.map((arc) => (
        <path
          key={arc.r}
          d={arc.d}
          fill="none"
          stroke="#2dd4bf"
          strokeOpacity="0.10"
          strokeWidth="1"
        />
      ))}

      <path
        d={STATIC_STADIUM_PATHS.infieldArc}
        fill={`url(#dirt-${playerId})`}
        stroke="#d97706"
        strokeOpacity="0.32"
        strokeWidth="1"
      />

      <polygon
        points={`${CX},${CY - 82} ${CX + 42},${CY - 40} ${CX},${CY + 2} ${CX - 42},${CY - 40}`}
        fill="#0f4746"
        stroke="#e2e8f0"
        strokeOpacity="0.32"
        strokeWidth="1"
      />

      <circle cx={CX} cy={CY - 42} r="7.5" fill="#92400e" fillOpacity="0.55" stroke="#d97706" strokeOpacity="0.45" strokeWidth="0.9" />
      <rect x={CX - 2.5} y={CY - 42.8} width="5" height="1.6" fill="#e2e8f0" rx="0.5" />
      <circle cx={CX} cy={CY} r="13" fill="#92400e" fillOpacity="0.45" stroke="#d97706" strokeOpacity="0.35" strokeWidth="0.9" />

      <line x1={CX} y1={CY} x2={STATIC_STADIUM_PATHS.lfEnd[0]} y2={STATIC_STADIUM_PATHS.lfEnd[1]} stroke="#cbd5e1" strokeOpacity="0.48" strokeWidth="1.2" />
      <line x1={CX} y1={CY} x2={STATIC_STADIUM_PATHS.rfEnd[0]} y2={STATIC_STADIUM_PATHS.rfEnd[1]} stroke="#cbd5e1" strokeOpacity="0.48" strokeWidth="1.2" />

      <rect x={CX - 3} y={CY - 85} width="6" height="6" transform={`rotate(45 ${CX} ${CY - 82})`} fill="#f8fafc" />
      <rect x={CX + 39} y={CY - 43} width="6" height="6" transform={`rotate(45 ${CX + 42} ${CY - 40})`} fill="#f8fafc" />
      <rect x={CX - 45} y={CY - 43} width="6" height="6" transform={`rotate(45 ${CX - 42} ${CY - 40})`} fill="#f8fafc" />
      <polygon points={`${CX},${CY + 3} ${CX - 3.5},${CY} ${CX - 3.5},${CY - 3.5} ${CX + 3.5},${CY - 3.5} ${CX + 3.5},${CY}`} fill="#f8fafc" />

      {STATIC_STADIUM_PATHS.sectors.map((sec) => (
        <text
          key={`lbl-${sec.key}`}
          x={sec.lx}
          y={sec.ly}
          textAnchor="middle"
          dominantBaseline="central"
          fill="#94a3b8"
          fillOpacity="0.72"
          fontSize="11"
          fontWeight="700"
          className="pointer-events-none"
        >
          {sec.label}
        </text>
      ))}
    </g>
  );
});

const StaticDotsLayer = memo(function StaticDotsLayer({
  dots,
  onHoverDot,
  onToggleDot,
}: {
  dots: FieldDot[];
  onHoverDot: (dot: FieldDot | null) => void;
  onToggleDot: (dot: FieldDot) => void;
}) {
  return (
    <g>
      {dots.map((dot) => {
        const meta = OUTCOME_META[dot.outcome];
        return (
          <circle
            key={dot.id}
            cx={dot.x}
            cy={dot.y}
            r={meta.radius}
            fill={meta.fill}
            fillOpacity={dot.outcome === 'OUT' ? 0.65 : 0.94}
            stroke={meta.stroke}
            strokeWidth={dot.outcome === 'HR_G' ? 1.4 : 1.1}
            className="cursor-pointer"
            onMouseEnter={() => onHoverDot(dot)}
            onMouseLeave={() => onHoverDot(null)}
            onClick={() => onToggleDot(dot)}
          >
            <title>{dot.label}</title>
          </circle>
        );
      })}
    </g>
  );
});

export const SprayChartCard = memo(function SprayChartCard({ playerId, playerName, playerType, period }: SprayChartCardProps) {
  const [sprayAll, setSprayAll] = useState<Record<string, Record<string, SprayBucket>> | null>(null);
  const [pitBipAll, setPitBipAll] = useState<Record<string, Record<string, PitcherBipBucket>> | null>(null);
  const [selectedScope, setSelectedScope] = useState<string>('career');
  const [dotMode, setDotMode] = useState<'hits' | 'all'>('hits');
  const [outcomeFilter, setOutcomeFilter] = useState<BipOutcome | null>(null);
  const [hoverZone, setHoverZone] = useState<string | null>(null);
  const [hoverDot, setHoverDot] = useState<FieldDot | null>(null);

  useEffect(() => {
    let alive = true;
    if (playerType === 'BATTER') {
      // 전체 8.5MB 대신 이 선수의 ID 샤드(수십 KB)만 받아 합쳐 둔다
      loadSprayForPlayers([playerId]).then((d) => {
        if (!alive || !d) return;
        setSprayAll((prev) => ({ ...(prev || {}), ...d }));
      });
    } else {
      loadPitcherBipSolo().then((d) => alive && d && setPitBipAll(d));
    }
    return () => {
      alive = false;
    };
  }, [playerId, playerType]);

  const scopes = useMemo(() => {
    const map = playerType === 'BATTER' ? sprayAll?.[playerId] : pitBipAll?.[playerId];
    if (!map) return [];
    return Object.keys(map)
      .filter((k) => {
        const dirMap = map[k]?.dir || {};
        return Object.values(dirMap).reduce<number>((a, b) => a + (Number(b) || 0), 0) > 0;
      })
      .sort((a, b) => (a === 'career' ? -1 : b === 'career' ? 1 : Number(b) - Number(a)));
  }, [pitBipAll, playerId, playerType, sprayAll]);

  const scopeCounts = useMemo(() => {
    const map = playerType === 'BATTER' ? sprayAll?.[playerId] : pitBipAll?.[playerId];
    const counts: Record<string, number> = {};
    if (!map) return counts;
    for (const k of scopes) {
      const dirMap = map[k]?.dir || {};
      counts[k] = Object.values(dirMap).reduce<number>((a, b) => a + (Number(b) || 0), 0);
    }
    return counts;
  }, [pitBipAll, playerId, playerType, scopes, sprayAll]);

  const yearScopes = useMemo(() => scopes.filter((s) => s !== 'career'), [scopes]);

  useEffect(() => {
    if (scopes.length === 0) return;
    if (period !== 'ALL' && scopes.includes(period)) {
      setSelectedScope(period);
    } else {
      setSelectedScope(scopes[0]);
    }
  }, [period, playerId, playerType, scopes]);

  const activeData = useMemo(() => {
    const map = playerType === 'BATTER' ? sprayAll?.[playerId] : pitBipAll?.[playerId];
    if (!map) return null;
    const careerDir = (map.career || Object.values(map)[0])?.dir || {};
    const careerTotalDir = Object.values(careerDir).reduce<number>((a, b) => a + (Number(b) || 0), 0);
    if (careerTotalDir < 3) return null;
    const sc = (map[selectedScope] || map.career || Object.values(map)[0]) as SprayBucket | PitcherBipBucket | undefined;
    if (!sc) return null;

    const dir: Record<string, number> = sc.dir || {};
    const totalDir = Object.values(dir).reduce<number>((a, b) => a + (Number(b) || 0), 0);
    if (totalDir < 1) return null;

    const bb = sc.bb_type || {};
    const gb = bb.GB || 0;
    const ld = bb.LD || 0;
    const fb = bb.FB || 0;
    const pu = bb.PU || 0;
    const bbTotal = gb + ld + fb + pu;

    const leftOf = (dir.LF || 0) + (dir.LC || 0);
    const centerOf = dir.CF || 0;
    const rightOf = (dir.RC || 0) + (dir.RF || 0);
    const ofTotal = leftOf + centerOf + rightOf;

    let shiftTitle = '균형 스프레이 히터';
    let shiftDesc = '외야 전 방향에 고르게 타구를 보내는 유형입니다. 표준 수비 배치를 권장합니다.';
    let shiftTone = 'text-emerald-300 border-emerald-400/35 bg-emerald-500/10';

    if (playerType === 'BATTER') {
      if (ofTotal >= 3 && leftOf / ofTotal >= 0.52) {
        shiftTitle = '좌측 집중 타구형 (당겨치기/좌측 비중↑)';
        shiftDesc = `외야 타구의 ${Math.round((leftOf / ofTotal) * 100)}%가 좌익·좌중간 방향입니다. 3루·유격 라인 및 좌중간 깊은 수비를 권장합니다.`;
        shiftTone = 'text-amber-200 border-amber-400/35 bg-amber-500/10';
      } else if (ofTotal >= 3 && rightOf / ofTotal >= 0.46) {
        shiftTitle = '우측 집중 타구형 (밀어치기/우측 비중↑)';
        shiftDesc = `외야 타구의 ${Math.round((rightOf / ofTotal) * 100)}%가 우중·우익 방향입니다. 1·2루 간 및 우익수 라인 수비 대비가 필요합니다.`;
        shiftTone = 'text-sky-200 border-sky-400/35 bg-sky-500/10';
      }
    } else {
      const gbPct = bbTotal > 0 ? Math.round((gb / bbTotal) * 100) : 0;
      if (gbPct >= 50) {
        shiftTitle = `땅볼 유도형 투수 (아웃 타구 중 땅볼 ${gbPct}%)`;
        shiftDesc = '내야 땅볼 비중이 높아 유격·2루수 수비와 병살 처리가 실점 억제에 직결됩니다.';
        shiftTone = 'text-emerald-300 border-emerald-400/35 bg-emerald-500/10';
      } else {
        shiftTitle = '뜬공/외야 피타구형 투수';
        shiftDesc = `외야 비중(${totalDir > 0 ? Math.round((ofTotal / totalDir) * 100) : 0}%)이 높아 바람이 부는 구장에서 외야 수비 위치가 중요합니다.`;
        shiftTone = 'text-amber-200 border-amber-400/35 bg-amber-500/10';
      }
    }

    const batterExtra = playerType === 'BATTER' ? (sc as SprayBucket) : null;
    let effectiveBips = sc.bips;
    if (!effectiveBips || Object.keys(effectiveBips).length === 0) {
      const fbBips: Record<string, number> = {};
      const outMap = sc.out || {};
      const hitDir = batterExtra?.hit_dir || dir;
      const outDir = batterExtra?.out_dir || dir;
      const xbhDir = batterExtra?.xbh_dir || hitDir;
      const hrDir = batterExtra?.hr_dir || xbhDir;

      const distribute = (ocKey: string, total: number, prefDir: Record<string, number>, fallbackZone: string) => {
        if (total <= 0) return;
        const keys = Object.keys(prefDir).filter((k) => (prefDir[k] || 0) > 0);
        if (keys.length === 0) {
          fbBips[`${ocKey}:${fallbackZone}`] = (fbBips[`${ocKey}:${fallbackZone}`] || 0) + total;
          return;
        }
        const sumW = keys.reduce((s, k) => s + (prefDir[k] || 0), 0);
        let rem = total;
        keys.forEach((k, idx) => {
          const share = idx === keys.length - 1 ? rem : Math.round((total * (prefDir[k] || 0)) / Math.max(1, sumW));
          const take = Math.max(0, Math.min(rem, share));
          if (take > 0) fbBips[`${ocKey}:${k}`] = (fbBips[`${ocKey}:${k}`] || 0) + take;
          rem -= take;
        });
      };

      const hrTot = outMap.HR || 0;
      const hrOtf = batterExtra?.hr_otf ?? 0;
      const hrG = batterExtra?.hr_g ?? Math.max(0, hrTot - hrOtf);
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
      effectiveBips = fbBips;
    }

    const dots = generateFieldDots(effectiveBips, `${playerId}-${selectedScope}`);
    const countsByOutcome: Record<BipOutcome, number> = {
      '1B': 0,
      '2B': 0,
      '3B': 0,
      HR_OTF: 0,
      HR_G: 0,
      OUT: 0,
    };
    for (const [k, cnt] of Object.entries(effectiveBips)) {
      const oc = k.split(':')[0] as BipOutcome;
      if (oc in countsByOutcome) countsByOutcome[oc] += cnt;
    }
    const totalHits =
      countsByOutcome['1B'] +
      countsByOutcome['2B'] +
      countsByOutcome['3B'] +
      countsByOutcome.HR_OTF +
      countsByOutcome.HR_G;

    return {
      sc,
      dir,
      totalDir,
      bbTotal,
      gb,
      ld,
      fb,
      pu,
      shiftTitle,
      shiftDesc,
      shiftTone,
      batterExtra,
      dots,
      countsByOutcome,
      totalHits,
    };
  }, [pitBipAll, playerId, playerType, selectedScope, sprayAll]);

  const handleHoverDot = useCallback((dot: FieldDot | null) => {
    setHoverDot(dot);
  }, []);

  const handleToggleDot = useCallback((dot: FieldDot) => {
    setHoverDot((prev) => (prev?.id === dot.id ? null : dot));
  }, []);

  const visibleDots = useMemo(() => {
    if (!activeData) return [];
    return activeData.dots.filter((d) => {
      if (dotMode === 'hits' && d.outcome === 'OUT') return false;
      if (outcomeFilter && d.outcome !== outcomeFilter) return false;
      return true;
    });
  }, [activeData, dotMode, outcomeFilter]);

  if (!activeData) return null;

  const {
    dir,
    totalDir,
    bbTotal,
    gb,
    ld,
    fb,
    pu,
    shiftTitle,
    shiftDesc,
    shiftTone,
    batterExtra,
    countsByOutcome,
    totalHits,
  } = activeData;

  const legendItems: BipOutcome[] =
    dotMode === 'hits'
      ? ['1B', '2B', '3B', 'HR_OTF', 'HR_G']
      : ['1B', '2B', '3B', 'HR_OTF', 'HR_G', 'OUT'];

  return (
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-teal-500/15 border border-teal-400/35 flex items-center justify-center shrink-0">
            <Compass className="w-4 h-4 text-teal-300" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-black text-white">
              {playerType === 'BATTER' ? `${playerName} 타구 스프레이 차트` : `${playerName} 완투 피타구 스프레이 차트`}
            </h2>
            <p className="text-[11px] text-ink-3">
              박스스코어 실측 {totalDir}타구 · {playerType === 'BATTER' ? `안타 ${totalHits}개` : `피안타 ${totalHits}개`} 구장 착탄 분포
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center bg-card-2/70 p-1 rounded-xl border border-line/70">
            <button
              type="button"
              onClick={() => {
                setDotMode('hits');
                if (outcomeFilter === 'OUT') setOutcomeFilter(null);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                dotMode === 'hits' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
              }`}
            >
              안타만 보기
            </button>
            <button
              type="button"
              onClick={() => setDotMode('all')}
              className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                dotMode === 'all' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
              }`}
            >
              전체 타구
            </button>
          </div>

          {scopes.length > 1 && (
            yearScopes.length <= 3 ? (
              <div className="flex flex-wrap items-center gap-1 bg-card-2/70 p-1 rounded-xl border border-line/70 max-w-full">
                {scopes.map((scKey) => (
                  <button
                    key={scKey}
                    type="button"
                    onClick={() => {
                      setSelectedScope(scKey);
                      setHoverDot(null);
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                      selectedScope === scKey ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {scKey === 'career' ? '전체' : `${scKey}년`}
                  </button>
                ))}
              </div>
            ) : (
              <div className="inline-flex items-center gap-1 bg-card-2/70 p-1 rounded-xl border border-line/70">
                {scopes.includes('career') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedScope('career');
                      setHoverDot(null);
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                      selectedScope === 'career' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    통산 전체
                  </button>
                )}

                {(() => {
                  const curIdx = yearScopes.indexOf(selectedScope);
                  const olderTarget =
                    selectedScope === 'career'
                      ? yearScopes[0]
                      : curIdx >= 0 && curIdx < yearScopes.length - 1
                        ? yearScopes[curIdx + 1]
                        : null;
                  const newerTarget =
                    selectedScope !== 'career' && curIdx > 0 ? yearScopes[curIdx - 1] : null;
                  const isYearActive = selectedScope !== 'career';
                  return (
                    <div className="inline-flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={!olderTarget}
                        onClick={() => {
                          if (olderTarget) {
                            setSelectedScope(olderTarget);
                            setHoverDot(null);
                          }
                        }}
                        aria-label="이전 시즌"
                        title={olderTarget ? `${olderTarget}년 보기` : '가장 오래된 시즌입니다'}
                        className={`p-1 rounded-md transition-colors ${
                          olderTarget
                            ? 'text-ink-2 hover:text-white hover:bg-card-2'
                            : 'text-ink-3/35 cursor-not-allowed'
                        }`}
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>

                      <CustomSelectSheet
                        ariaLabel="타구 스프레이 차트 연도 선택"
                        sheetTitle="연도 선택"
                        value={isYearActive ? selectedScope : 'career'}
                        onChange={(v) => {
                          setSelectedScope(v);
                          setHoverDot(null);
                        }}
                        options={[
                          ...(scopes.includes('career')
                            ? [{ value: 'career', label: `연도별 (${yearScopes.length}시즌)` }]
                            : []),
                          ...yearScopes.map((yr) => ({
                            value: yr,
                            label: `${yr}년 · ${scopeCounts[yr] ?? 0}타구`
                          }))
                        ]}
                        className={`rounded-md px-2.5 py-1 text-xs font-bold cursor-pointer transition-colors ${
                          isYearActive
                            ? 'bg-slate-100 text-slate-900 shadow-sm'
                            : 'bg-card-2 text-slate-200 hover:text-white'
                        }`}
                      />

                      <button
                        type="button"
                        disabled={!newerTarget}
                        onClick={() => {
                          if (newerTarget) {
                            setSelectedScope(newerTarget);
                            setHoverDot(null);
                          }
                        }}
                        aria-label="다음 시즌"
                        title={newerTarget ? `${newerTarget}년 보기` : '최신 시즌입니다'}
                        className={`p-1 rounded-md transition-colors ${
                          newerTarget
                            ? 'text-ink-2 hover:text-white hover:bg-card-2'
                            : 'text-ink-3/35 cursor-not-allowed'
                        }`}
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })()}
              </div>
            )
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 좌측: Savant 스타일 구장 & 타구 도트 차트 */}
        <div className="lg:col-span-6 bg-canvas/90 border border-line/70 rounded-xl p-3 sm:p-4 space-y-2.5">
          <div className="flex flex-col sm:flex-row items-center gap-3">
            <svg viewBox="0 0 380 340" className="w-full max-w-[360px] h-auto select-none">
              <StaticStadiumLayer playerId={playerId} />

              {/* Subtle outfield zone wedges (interactive highlight on hover) */}
              {STATIC_STADIUM_PATHS.sectors.map((sec) => {
                const isHot = hoverZone === sec.key;
                return (
                  <path
                    key={sec.key}
                    d={sec.d}
                    fill={isHot ? '#38bdf8' : 'transparent'}
                    fillOpacity={isHot ? 0.14 : 0}
                    stroke="#94a3b8"
                    strokeOpacity={isHot ? 0.45 : 0.14}
                    strokeWidth={isHot ? 1.2 : 0.8}
                    onMouseEnter={() => setHoverZone(sec.key)}
                    onMouseLeave={() => setHoverZone(null)}
                  />
                );
              })}

              <g opacity={hoverZone || hoverDot ? 0.35 : 1} className="transition-opacity duration-150">
                <StaticDotsLayer
                  dots={visibleDots}
                  onHoverDot={handleHoverDot}
                  onToggleDot={handleToggleDot}
                />
              </g>

              {hoverDot && (
                <circle
                  cx={hoverDot.x}
                  cy={hoverDot.y}
                  r={OUTCOME_META[hoverDot.outcome].radius + 2.2}
                  fill={OUTCOME_META[hoverDot.outcome].fill}
                  stroke="#ffffff"
                  strokeWidth={2}
                  className="pointer-events-none"
                />
              )}
            </svg>

            {/* Right legend inside field card (Savant style) */}
            <div className="w-full sm:w-40 shrink-0 grid grid-cols-2 sm:flex sm:flex-col gap-1.5">
              {legendItems.map((ocKey) => {
                const meta = OUTCOME_META[ocKey];
                const cnt = countsByOutcome[ocKey];
                const active = outcomeFilter === ocKey;
                return (
                  <button
                    key={ocKey}
                    type="button"
                    onClick={() => setOutcomeFilter(active ? null : ocKey)}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 sm:py-1.5 rounded-lg border text-left text-xs transition-colors ${
                      active
                        ? 'bg-card-2 border-white/60 text-white'
                        : cnt > 0
                          ? 'bg-card/80 border-line/70 text-slate-200 hover:bg-card-2'
                          : 'bg-card/40 border-line/40 text-ink-3'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0 border"
                        style={{ backgroundColor: meta.fill, borderColor: meta.stroke }}
                      />
                      <span className="font-bold whitespace-nowrap">{meta.short}</span>
                    </span>
                    <span className="font-mono font-bold tabular-nums text-[11px]">{cnt}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Interactive status / tooltip bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-card-2/70 border border-line/60 rounded-lg px-3 py-1.5 text-[11px]">
            <span className="text-ink-2">
              {hoverDot ? (
                <span className="text-white font-bold">{hoverDot.label}</span>
              ) : hoverZone ? (
                <span className="text-sky-300 font-bold">
                  {ZONE_LABELS[hoverZone] || hoverZone}: 총 {dir[hoverZone] || 0}타구 ({Math.round(((dir[hoverZone] || 0) / totalDir) * 100)}%)
                </span>
              ) : (
                '점이나 범례를 클릭/가리키면 타구 결과를 필터링·확인할 수 있습니다. (담장 밖 = 장외홈런)'
              )}
            </span>
            {outcomeFilter && (
              <button
                type="button"
                onClick={() => setOutcomeFilter(null)}
                className="text-sky-300 hover:text-white font-bold shrink-0"
              >
                필터 해제
              </button>
            )}
          </div>
        </div>

        {/* 우측: 시프트 분석 + 6방향 분포 + 타구 유형 */}
        <div className="lg:col-span-6 space-y-3.5">
          {/* 수비 시프트 & 성향 */}
          <div className={`border rounded-xl p-3 space-y-1 ${shiftTone}`}>
            <div className="flex items-center gap-1.5 text-xs font-extrabold">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>{shiftTitle}</span>
            </div>
            <p className="text-[11px] opacity-90 leading-relaxed">{shiftDesc}</p>
          </div>

          {/* 6방향 막대 (hover 시 구장 영역 강조) */}
          <div className="space-y-1.5">
            <h3 className="text-xs font-extrabold text-ink-2">방향별 분포 &amp; 안타/장타</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {[
                ...OF_SECTORS.map((s) => ({ key: s.key, label: `${s.label} (${s.key})` })),
                { key: 'IF', label: '내야 (IF)' },
              ].map((item) => {
                const cnt = dir[item.key] || 0;
                const pct = Math.round((cnt / totalDir) * 100);
                const hit = batterExtra?.hit_dir?.[item.key] || 0;
                const xbh = batterExtra?.xbh_dir?.[item.key] || 0;
                const isHot = hoverZone === item.key;
                return (
                  <div
                    key={item.key}
                    onMouseEnter={() => setHoverZone(item.key)}
                    onMouseLeave={() => setHoverZone(null)}
                    className={`rounded-lg px-2.5 py-2 space-y-1 border transition-colors cursor-default ${
                      isHot
                        ? 'bg-sky-500/15 border-sky-400/50'
                        : 'bg-canvas/80 border-line/60 hover:border-line'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-slate-200">{item.label}</span>
                      <span className="font-mono font-black text-white tabular-nums">{pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-card-2 overflow-hidden">
                      <div className="h-full bg-sky-400 rounded-full" style={{ width: `${Math.max(cnt > 0 ? 6 : 0, pct)}%` }} />
                    </div>
                    <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                      {cnt}타구{batterExtra ? ` · ${hit}안타${xbh > 0 ? ` (${xbh}장타)` : ''}` : ''}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 타구 유형 (GB / LD / FB / PU) */}
          <div className="space-y-2 bg-canvas/70 border border-line/60 rounded-xl p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-extrabold text-ink-2">
                타구 유형 {bbTotal > 0 ? `(판정 타구 ${bbTotal}개)` : '(구질 표본 대기)'}
              </span>
              {batterExtra && (
                <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                  {(batterExtra.hr_otf ?? 0) > 0 && (
                    <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-400/30 text-rose-300 font-bold">
                      장외홈런 {batterExtra.hr_otf}
                    </span>
                  )}
                  {(batterExtra.hr_g ?? 0) > 0 && (
                    <span className="px-2 py-0.5 rounded bg-teal-500/15 border border-teal-400/30 text-teal-300 font-bold">
                      G홈런 {batterExtra.hr_g}
                    </span>
                  )}
                  {batterExtra.ifh > 0 && <span className="px-2 py-0.5 rounded bg-card-2 text-emerald-300">내야안타 {batterExtra.ifh}</span>}
                  {batterExtra.lh > 0 && <span className="px-2 py-0.5 rounded bg-card-2 text-sky-300">선상타구 {batterExtra.lh}</span>}
                  {batterExtra.ow > 0 && <span className="px-2 py-0.5 rounded bg-card-2 text-amber-300">외야넘김 {batterExtra.ow}</span>}
                </div>
              )}
            </div>
            {bbTotal > 0 ? (
              <>
                <div className="h-3 w-full rounded-full overflow-hidden flex bg-card-2 border border-line/60">
                  {[
                    { val: gb, color: 'bg-emerald-400' },
                    { val: ld, color: 'bg-sky-400' },
                    { val: fb, color: 'bg-amber-400' },
                    { val: pu, color: 'bg-rose-400' },
                  ].map((seg, i) =>
                    seg.val > 0 ? (
                      <div key={i} className={`h-full ${seg.color}`} style={{ width: `${(seg.val / bbTotal) * 100}%` }} />
                    ) : null,
                  )}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-ink-2">
                  <span><span className="inline-block w-2 h-2 rounded-full bg-emerald-400 mr-1" />땅볼(GB) {Math.round((gb / bbTotal) * 100)}%</span>
                  <span><span className="inline-block w-2 h-2 rounded-full bg-sky-400 mr-1" />직선(LD) {Math.round((ld / bbTotal) * 100)}%</span>
                  <span><span className="inline-block w-2 h-2 rounded-full bg-amber-400 mr-1" />뜬공(FB) {Math.round((fb / bbTotal) * 100)}%</span>
                  <span><span className="inline-block w-2 h-2 rounded-full bg-rose-400 mr-1" />내야뜬공(PU) {Math.round((pu / bbTotal) * 100)}%</span>
                </div>
              </>
            ) : (
              <p className="text-[11px] text-ink-3 py-1">
                이 시즌에는 세부 구질(땅볼·직선·뜬공) 판정 표본이 적습니다. 위 연도 선택에서 전체 또는 다른 시즌을 확인해 주세요.
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
});
