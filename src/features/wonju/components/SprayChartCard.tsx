import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Compass, ShieldAlert } from 'lucide-react';
import {
  loadPitcherBipSolo,
  loadSprayForPlayers,
  type PitcherBipBucket,
  type SprayBucket
} from '../math/mathData';
import { hashSeed } from '../hashUtils';
import {
  pctOf,
  resolveSprayBips,
  summarizeSpray,
  SPRAY_HIT_OUTCOMES,
  type BipOutcome
} from '../sprayMath';

interface SprayChartCardProps {
  playerId: string;
  playerName: string;
  playerType: 'BATTER' | 'PITCHER';
  /** 세부 탭바의 조회 기간('2026' | 'ALL' …)과 동기화한다 — 스프레이 전용 연도 선택 없음 */
  period: string;
}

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
/** 필드 위아래 빈 여백을 잘라낸 뷰박스 (내용 좌표 범위 x 31~349 · y 22~307) */
const FIELD_VIEWBOX = '30 20 320 292';

/** MLB 공식 색 체계 — 1루 주황 · 2루 보라 · 3루 노랑 · 장외홈런 분홍 · G홈런 청록 · 아웃은 웜화이트 빈 점 */
const OUTCOME_META: Record<
  BipOutcome,
  { label: string; short: string; fill: string; radius: number; order: number; hollow?: boolean }
> = {
  OUT: { label: '아웃 타구', short: '아웃', fill: 'none', radius: 3.4, order: 0, hollow: true },
  '1B': { label: '1루타', short: '1루', fill: '#f97316', radius: 4.4, order: 1 },
  '2B': { label: '2루타', short: '2루', fill: '#a855f7', radius: 4.8, order: 2 },
  '3B': { label: '3루타', short: '3루', fill: '#facc15', radius: 5.0, order: 3 },
  HR_G: { label: 'G홈런 (그라운드)', short: 'G홈런', fill: '#2dd4bf', radius: 5.2, order: 4 },
  HR_OTF: { label: '장외홈런 (담장넘김)', short: '장외', fill: '#f472b6', radius: 5.6, order: 5 }
};

const OUT_DOT_STROKE = '#F7F3E8';

const OF_SECTORS = [
  { key: 'LF', label: '좌익', deg0: -135, deg1: -117 },
  { key: 'LC', label: '좌중', deg0: -117, deg1: -99 },
  { key: 'CF', label: '중견', deg0: -99, deg1: -81 },
  { key: 'RC', label: '우중', deg0: -81, deg1: -63 },
  { key: 'RF', label: '우익', deg0: -63, deg1: -45 }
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
  UNK: '방향 미표기'
};

const INFIELD_CENTERS: Record<string, { x: number; y: number; spread: number; dirKey: string }> = {
  P: { x: CX, y: CY - 45, spread: 10, dirKey: 'IF' },
  C: { x: CX, y: CY - 8, spread: 8, dirKey: 'IF' },
  '1B': { x: CX + 40, y: CY - 50, spread: 14, dirKey: 'IF' },
  '2B': { x: CX + 24, y: CY - 82, spread: 15, dirKey: 'IF' },
  SS: { x: CX - 24, y: CY - 82, spread: 15, dirKey: 'IF' },
  '3B': { x: CX - 40, y: CY - 50, spread: 14, dirKey: 'IF' },
  IF: { x: CX, y: CY - 62, spread: 24, dirKey: 'IF' }
};

function wallRadius(deg: number): number {
  const t = Math.max(0, Math.min(1, (deg + 135) / 90));
  return 192 + 52 * Math.pow(Math.sin(Math.PI * t), 0.72);
}

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function buildStadiumPath(radiusOffset = 0, degStart = -137, degEnd = -43, steps = 48): string {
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

function buildArcBandPath(innerOff: number, outerOff: number, degStart = -137, degEnd = -43, steps = 44): string {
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

function buildArcLine(radiusOffset = 0, degStart = -137, degEnd = -43, steps = 48): string {
  const pts: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const deg = degStart + ((degEnd - degStart) * i) / steps;
    const [x, y] = polar(CX, CY, wallRadius(deg) + radiusOffset, deg);
    pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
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

/** 방사형 잔디 모잉 스트라이프 1조각 (홈 플레이트에서 담장 안쪽 잔디 끝까지) */
function buildMowWedge(deg0: number, deg1: number, inset: number, steps = 6): string {
  const pts: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const deg = deg0 + ((deg1 - deg0) * i) / steps;
    const [x, y] = polar(CX, CY, wallRadius(deg) - inset, deg);
    pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  pts.push(`L${CX},${CY} Z`);
  return pts.join(' ');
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
        label: `${zoneTxt} · ${OUTCOME_META[outcome].label} (${count}회)`
      });
    }
  }

  // Draw higher-value outcomes on top so HR/2B/3B stand out clearly
  dots.sort((a, b) => OUTCOME_META[a.outcome].order - OUTCOME_META[b.outcome].order);
  return dots;
}

const CORE_DEG = -135;
const CORE_END_DEG = -45;
const STRIPE_COUNT = 9;

const STATIC_STADIUM_PATHS = {
  outerTurf: buildStadiumPath(0, -137, -43),
  warningTrack: buildArcBandPath(-13, 0, -137, -43),
  grassTurf: buildStadiumPath(-13, -137, -43),
  wallLine: buildArcLine(0, -137, -43),
  stripes: Array.from({ length: STRIPE_COUNT }, (_, i) => {
    const d0 = CORE_DEG + (90 * i) / STRIPE_COUNT;
    const d1 = CORE_DEG + (90 * (i + 1)) / STRIPE_COUNT;
    return { key: `mow-${i}`, d: buildMowWedge(d0, d1, 13), light: i % 2 === 0 };
  }),
  infieldArc: `M${polar(CX, CY, 94, -135)[0].toFixed(1)},${polar(CX, CY, 94, -135)[1].toFixed(1)} A94,94 0 0 1 ${polar(CX, CY, 94, -45)[0].toFixed(1)},${polar(CX, CY, 94, -45)[1].toFixed(1)} L${CX},${CY} Z`,
  basePathQuad: `${CX},${CY - 82} ${CX + 42},${CY - 40} ${CX},${CY} ${CX - 42},${CY - 40}`,
  infieldGrassQuad: `${CX},${CY - 76} ${CX + 36},${CY - 39} ${CX},${CY - 5} ${CX - 36},${CY - 39}`,
  foulLf: polar(CX, CY, wallRadius(-135) + 8, -135),
  foulRf: polar(CX, CY, wallRadius(-45) + 8, -45),
  sectors: OF_SECTORS.map((sec) => {
    const mid = (sec.deg0 + sec.deg1) / 2;
    // 라벨은 타구 점이 덜 지나는 워닝트랙 띠 위(담장 바로 안쪽)에 옅게 — 점보다 먼저(뒤) 그린다
    const [lx, ly] = polar(CX, CY, wallRadius(mid) - 6.5, mid);
    return { ...sec, d: buildSectorPath(sec.deg0, sec.deg1, 94), lx, ly };
  })
};

const StaticStadiumLayer = memo(function StaticStadiumLayer({ playerId }: { playerId: string }) {
  return (
    <g data-testid="spray-field-bg">
      <defs>
        <radialGradient id={`turf-${playerId}`} cx="50%" cy="86%" r="72%">
          <stop offset="0%" stopColor="#14524c" />
          <stop offset="65%" stopColor="#0f3d3e" />
          <stop offset="100%" stopColor="#0b2c2f" />
        </radialGradient>
        <radialGradient id={`dirt-${playerId}`} cx="50%" cy="72%" r="60%">
          <stop offset="0%" stopColor="#8a5429" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#6b3d13" stopOpacity="0.5" />
        </radialGradient>
      </defs>

      {/* 담장 밖 어두운 배경 */}
      <path d={STATIC_STADIUM_PATHS.outerTurf} fill="#0b1322" stroke="#475569" strokeWidth="1.4" />
      {/* 잔디 */}
      <path d={STATIC_STADIUM_PATHS.grassTurf} fill={`url(#turf-${playerId})`} />
      {/* 방사형 잔디 모잉 스트라이프 */}
      {STATIC_STADIUM_PATHS.stripes.map((s) =>
        s.light ? <path key={s.key} d={s.d} fill="#2bb3a3" fillOpacity="0.13" /> : null
      )}
      {STATIC_STADIUM_PATHS.stripes.map((s) =>
        s.light ? null : <path key={s.key} d={s.d} fill="#04191b" fillOpacity="0.22" />
      )}
      {/* 워닝트랙 (갈색 띠) + 옅은 노란 담장선 */}
      <path d={STATIC_STADIUM_PATHS.warningTrack} fill="#7c4a24" fillOpacity="0.88" />
      <path
        d={STATIC_STADIUM_PATHS.wallLine}
        fill="none"
        stroke="#facc15"
        strokeOpacity="0.42"
        strokeWidth="1.3"
      />

      {/* 내야 흙 (홈에서 94 반경 부채꼴) */}
      <path
        d={STATIC_STADIUM_PATHS.infieldArc}
        fill={`url(#dirt-${playerId})`}
        stroke="#d97706"
        strokeOpacity="0.3"
        strokeWidth="1"
      />
      {/* 베이스 패스 흙 길 */}
      <polygon
        points={STATIC_STADIUM_PATHS.basePathQuad}
        fill="none"
        stroke="#c98b4b"
        strokeOpacity="0.9"
        strokeWidth="6"
        strokeLinejoin="round"
      />
      {/* 내야 잔디 (다이아몬드 안쪽) */}
      <polygon
        points={STATIC_STADIUM_PATHS.infieldGrassQuad}
        fill="#0f4a46"
        stroke="#e2e8f0"
        strokeOpacity="0.14"
        strokeWidth="0.8"
      />

      {/* 마운드 */}
      <circle
        cx={CX}
        cy={CY - 43}
        r="9"
        fill="#a16207"
        fillOpacity="0.9"
        stroke="#d97706"
        strokeOpacity="0.5"
        strokeWidth="0.9"
      />
      <rect x={CX - 3} y={CY - 45} width="6" height="2" fill="#f8fafc" rx="0.5" />

      {/* 홈 플레이트 흙 원 + 홈 베이스 */}
      <circle
        cx={CX}
        cy={CY}
        r="10.5"
        fill="#a16207"
        fillOpacity="0.72"
        stroke="#d97706"
        strokeOpacity="0.35"
        strokeWidth="0.8"
      />
      <polygon
        points={`${CX},${CY + 3.5} ${CX - 3.5},${CY + 0.5} ${CX - 3.5},${CY - 3} ${CX + 3.5},${CY - 3} ${CX + 3.5},${CY + 0.5}`}
        fill="#f8fafc"
      />

      {/* 1·2·3루 베이스 */}
      <rect x={CX - 3} y={CY - 85} width="6" height="6" transform={`rotate(45 ${CX} ${CY - 82})`} fill="#f8fafc" />
      <rect x={CX + 39} y={CY - 43} width="6" height="6" transform={`rotate(45 ${CX + 42} ${CY - 40})`} fill="#f8fafc" />
      <rect x={CX - 45} y={CY - 43} width="6" height="6" transform={`rotate(45 ${CX - 42} ${CY - 40})`} fill="#f8fafc" />

      {/* 파울 라인 실선 */}
      <line
        x1={CX}
        y1={CY}
        x2={STATIC_STADIUM_PATHS.foulLf[0]}
        y2={STATIC_STADIUM_PATHS.foulLf[1]}
        stroke="#f8fafc"
        strokeOpacity="0.72"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <line
        x1={CX}
        y1={CY}
        x2={STATIC_STADIUM_PATHS.foulRf[0]}
        y2={STATIC_STADIUM_PATHS.foulRf[1]}
        stroke="#f8fafc"
        strokeOpacity="0.72"
        strokeWidth="1.3"
        strokeLinecap="round"
      />

      {/* 외야 방향 라벨 — 옅게, 타구 점보다 뒤(먼저) 그려 절대 겹치지 않는다 */}
      {STATIC_STADIUM_PATHS.sectors.map((sec) => (
        <text
          key={`lbl-${sec.key}`}
          x={sec.lx}
          y={sec.ly}
          textAnchor="middle"
          dominantBaseline="central"
          fill="#f1f5f9"
          fillOpacity="0.58"
          fontSize="10"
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
  onToggleDot
}: {
  dots: FieldDot[];
  onHoverDot: (dot: FieldDot | null) => void;
  onToggleDot: (dot: FieldDot) => void;
}) {
  return (
    <g data-testid="spray-dots">
      {dots.map((dot) => {
        const meta = OUTCOME_META[dot.outcome];
        const hollow = Boolean(meta.hollow);
        return (
          <circle
            key={dot.id}
            data-outcome={dot.outcome}
            cx={dot.x}
            cy={dot.y}
            r={meta.radius}
            fill={hollow ? 'none' : meta.fill}
            fillOpacity={hollow ? 1 : 0.96}
            stroke={hollow ? OUT_DOT_STROKE : '#ffffff'}
            strokeOpacity={hollow ? 0.88 : 0.9}
            strokeWidth={hollow ? 1.15 : 0.85}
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

export const SprayChartCard = memo(function SprayChartCard({
  playerId,
  playerName,
  playerType,
  period
}: SprayChartCardProps) {
  const isBatter = playerType === 'BATTER';
  const [sprayAll, setSprayAll] = useState<Record<string, Record<string, SprayBucket>> | null>(null);
  const [pitBipAll, setPitBipAll] = useState<Record<string, Record<string, PitcherBipBucket>> | null>(null);
  const [dotMode, setDotMode] = useState<'hits' | 'all'>('hits');
  const [outcomeFilter, setOutcomeFilter] = useState<BipOutcome | null>(null);
  const [hoverZone, setHoverZone] = useState<string | null>(null);
  const [hoverDot, setHoverDot] = useState<FieldDot | null>(null);

  useEffect(() => {
    let alive = true;
    if (isBatter) {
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
  }, [playerId, isBatter]);

  useEffect(() => {
    setOutcomeFilter(null);
    setHoverDot(null);
    setHoverZone(null);
  }, [playerId, isBatter]);

  const scopes = useMemo(() => {
    const map = isBatter ? sprayAll?.[playerId] : pitBipAll?.[playerId];
    if (!map) return [];
    return Object.keys(map)
      .filter((k) => {
        const dirMap = map[k]?.dir || {};
        return Object.values(dirMap).reduce<number>((a, b) => a + (Number(b) || 0), 0) > 0;
      })
      .sort((a, b) => (a === 'career' ? -1 : b === 'career' ? 1 : Number(b) - Number(a)));
  }, [pitBipAll, playerId, isBatter, sprayAll]);

  const yearScopes = useMemo(() => scopes.filter((s) => s !== 'career'), [scopes]);

  // 탭바 조회 기간과 동기화 — 그 시즌 스프레이 표본이 없으면 통산으로 폴백하고 범위 줄에 명시한다.
  const syncedScope = useMemo(() => {
    if (scopes.length === 0) return null;
    const career = scopes.includes('career') ? 'career' : scopes[0];
    if (period === 'ALL') return career;
    if (scopes.includes(String(period))) return String(period);
    return career;
  }, [period, scopes]);

  const scopeMissing =
    period !== 'ALL' && scopes.length > 0 && !scopes.includes(String(period));

  const yearSpan = yearScopes.length
    ? yearScopes.length > 1
      ? `${yearScopes[yearScopes.length - 1]}~${yearScopes[0]}`
      : yearScopes[0]
    : '';
  const scopeText =
    syncedScope === 'career' ? `통산${yearSpan ? ` ${yearSpan}` : ''}` : `${syncedScope} 시즌`;

  const activeData = useMemo(() => {
    const map = isBatter ? sprayAll?.[playerId] : pitBipAll?.[playerId];
    if (!map || !syncedScope) return null;
    const careerDir = (map.career || Object.values(map)[0])?.dir || {};
    const careerTotalDir = Object.values(careerDir).reduce<number>((a, b) => a + (Number(b) || 0), 0);
    if (careerTotalDir < 3) return null;
    const sc = (map[syncedScope] || map.career || Object.values(map)[0]) as
      | SprayBucket
      | PitcherBipBucket
      | undefined;
    if (!sc) return null;

    const dir: Record<string, number> = sc.dir || {};
    const dirTotal = Object.values(dir).reduce<number>((a, b) => a + (Number(b) || 0), 0);
    if (dirTotal < 1) return null;

    const summary = summarizeSpray(sc, isBatter);
    const effBips = resolveSprayBips(sc, isBatter);
    const dots = generateFieldDots(effBips, `${playerId}-${syncedScope}`);

    const { left, center, right, outfield } = summary.directionBalls;
    const { gb, ld, fb, pu } = summary.bb;
    const bbTotal = summary.bb.total;

    let shiftTitle = '균형 스프레이 히터';
    let shiftDesc = '외야 전 방향에 고르게 타구를 보내는 유형입니다. 표준 수비 배치를 권장합니다.';
    let shiftTone = 'text-emerald-300 border-emerald-400/35 bg-emerald-500/10';

    if (isBatter) {
      if (outfield >= 3 && left / outfield >= 0.52) {
        shiftTitle = '좌측 집중 타구형 (좌익·좌중 비중↑)';
        shiftDesc = `외야 타구의 ${pctOf(left, outfield)}%가 좌익·좌중간 방향입니다. 3루·유격 라인 및 좌중간 깊은 수비를 권장합니다.`;
        shiftTone = 'text-amber-200 border-amber-400/35 bg-amber-500/10';
      } else if (outfield >= 3 && right / outfield >= 0.46) {
        shiftTitle = '우측 집중 타구형 (우중·우익 비중↑)';
        shiftDesc = `외야 타구의 ${pctOf(right, outfield)}%가 우중·우익 방향입니다. 1·2루 간 및 우익수 라인 수비 대비가 필요합니다.`;
        shiftTone = 'text-sky-200 border-sky-400/35 bg-sky-500/10';
      }
    } else {
      const gbPct = pctOf(gb, bbTotal);
      if (gbPct >= 50) {
        shiftTitle = `땅볼 유도형 투수 (아웃 타구 중 땅볼 ${gbPct}%)`;
        shiftDesc = '내야 땅볼 비중이 높아 유격·2루수 수비와 병살 처리가 실점 억제에 직결됩니다.';
        shiftTone = 'text-emerald-300 border-emerald-400/35 bg-emerald-500/10';
      } else {
        shiftTitle = '뜬공/외야 피타구형 투수';
        shiftDesc = `외야 비중(${pctOf(outfield, dirTotal)}%)이 높아 바람이 부는 구장에서 외야 수비 위치가 중요합니다.`;
        shiftTone = 'text-amber-200 border-amber-400/35 bg-amber-500/10';
      }
    }

    return {
      sc,
      dir,
      dirTotal,
      summary,
      shiftTitle,
      shiftDesc,
      shiftTone,
      dots
    };
  }, [pitBipAll, playerId, isBatter, syncedScope, sprayAll]);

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

  const { dir, dirTotal, summary, shiftTitle, shiftDesc, shiftTone } = activeData;

  const legendItems: BipOutcome[] =
    dotMode === 'hits' ? [...SPRAY_HIT_OUTCOMES] : [...SPRAY_HIT_OUTCOMES, 'OUT'];

  const hitLabel = isBatter ? '안타' : '피안타';
  const hitsSplit = summary.directionHits;
  const ballsSplit = summary.directionBalls;

  // 방향별 바: 타자는 방향별 '안타'(분모 = 외야 안타 합계), 투수는 방향별 '피타구'(분모 = 외야 피타구 합계)
  const dirRows = isBatter
    ? hitsSplit
      ? [
          { key: 'left', label: '좌익', sub: '좌익·좌중', n: hitsSplit.left, denom: hitsSplit.outfield, bar: 'bg-sky-400' },
          { key: 'center', label: '중앙', sub: '중견', n: hitsSplit.center, denom: hitsSplit.outfield, bar: 'bg-emerald-400' },
          { key: 'right', label: '우익', sub: '우중·우익', n: hitsSplit.right, denom: hitsSplit.outfield, bar: 'bg-amber-400' }
        ]
      : []
    : [
        { key: 'left', label: '좌익', sub: '좌익·좌중', n: ballsSplit.left, denom: ballsSplit.outfield, bar: 'bg-sky-400' },
        { key: 'center', label: '중앙', sub: '중견', n: ballsSplit.center, denom: ballsSplit.outfield, bar: 'bg-emerald-400' },
        { key: 'right', label: '우익', sub: '우중·우익', n: ballsSplit.right, denom: ballsSplit.outfield, bar: 'bg-amber-400' }
      ];

  const dirScopeLine = isBatter
    ? hitsSplit
      ? `${scopeText} · ${hitLabel} ${summary.hits}개 중 외야 ${hitLabel} ${hitsSplit.outfield}개 기준${
          hitsSplit.infield > 0 ? ` (내야 ${hitLabel} ${hitsSplit.infield}개 별도)` : ''
        }`
      : `${scopeText} · 방향이 기록된 ${hitLabel} 표본이 없습니다`
    : `${scopeText} · 판정 가능 타구 ${summary.total}개 중 외야 ${ballsSplit.outfield}개 기준${
        ballsSplit.infield > 0 ? ` (내야 ${ballsSplit.infield}개 별도)` : ''
      }`;

  const bb = summary.bb;
  const bbTotal = bb.total;

  return (
    <section
      data-testid="spray-card"
      className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-3.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line/70 pb-3">
        <div className="flex items-start gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-teal-500/15 border border-teal-400/35 flex items-center justify-center shrink-0">
            <Compass className="w-4 h-4 text-teal-300" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-black text-white">
              {isBatter ? `${playerName} 타구 스프레이 차트` : `${playerName} 완투 피타구 스프레이 차트`}
            </h2>
            <p data-testid="spray-title-sub" className="text-[11px] text-ink-3 leading-snug">
              {hitLabel}{' '}
              <strong data-testid="spray-hits-count" className="font-mono font-black text-white tabular-nums">
                {summary.hits}
              </strong>{' '}
              / 판정 가능 타구{' '}
              <strong data-testid="spray-total-count" className="font-mono font-black text-white tabular-nums">
                {summary.total}
              </strong>
              <span className="mx-1 text-ink-3/60">·</span>
              <span data-testid="spray-scope-label">{scopeText}</span>
              {scopeMissing && (
                <span data-testid="spray-scope-fallback" className="text-amber-300">
                  {' '}
                  ({period}년 표본 없음 → {syncedScope === 'career' ? '통산' : `${syncedScope} 시즌`} 기준)
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="타구 결과 필터"
            className="inline-flex items-center bg-card-2/70 p-1 rounded-xl border border-line/70"
          >
            <button
              type="button"
              data-testid="spray-filter-hits"
              aria-pressed={dotMode === 'hits'}
              onClick={() => {
                setDotMode('hits');
                if (outcomeFilter === 'OUT') setOutcomeFilter(null);
              }}
              className={`px-2 py-1 rounded-md text-[11px] sm:text-xs font-bold whitespace-nowrap transition-colors tabular-nums ${
                dotMode === 'hits' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
              }`}
            >
              {isBatter ? '안타만' : '피안타만'} {summary.hits}
            </button>
            <button
              type="button"
              data-testid="spray-filter-all"
              aria-pressed={dotMode === 'all'}
              onClick={() => setDotMode('all')}
              className={`px-2 py-1 rounded-md text-[11px] sm:text-xs font-bold whitespace-nowrap transition-colors tabular-nums ${
                dotMode === 'all' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
              }`}
            >
              전체 {summary.total}
            </button>
          </div>
          <span
            data-testid="spray-visible-count"
            className="text-[11px] font-mono text-ink-3 tabular-nums whitespace-nowrap"
          >
            표시 점 {visibleDots.length}개
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* 좌측: 구장 & 타구 도트 차트 + 1줄 범례 */}
        <div className="lg:col-span-6 space-y-2">
          <div className="bg-canvas/90 border border-line/70 rounded-xl p-3 sm:p-4 space-y-2">
            <svg
            data-testid="spray-field-svg"
            viewBox={FIELD_VIEWBOX}
            className="w-full max-w-[400px] mx-auto h-auto select-none"
            role="img"
            aria-label={`${playerName} 타구 방향 스프레이 차트`}
          >
            <StaticStadiumLayer playerId={playerId} />

            {/* 외야 구역 강조 (hover 시) — 타구 점보다 아래 레이어 */}
            {STATIC_STADIUM_PATHS.sectors.map((sec) => {
              const isHot = hoverZone === sec.key;
              return (
                <path
                  key={sec.key}
                  d={sec.d}
                  fill={isHot ? '#38bdf8' : 'transparent'}
                  fillOpacity={isHot ? 0.14 : 0}
                  stroke="#94a3b8"
                  strokeOpacity={isHot ? 0.45 : 0.1}
                  strokeWidth={isHot ? 1.2 : 0.7}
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
                fill={OUTCOME_META[hoverDot.outcome].hollow ? 'none' : OUTCOME_META[hoverDot.outcome].fill}
                stroke="#ffffff"
                strokeWidth={2}
                className="pointer-events-none"
              />
            )}
          </svg>
          </div>

          {/* 범례 — 칩 1줄 (탭하면 그 결과만 필터링). 칩끼리 gap-1.5로 분리해 붙어 보이지 않게 한다 */}
          <div
            data-testid="spray-legend"
            className="flex items-center gap-1.5 overflow-x-auto px-0.5 py-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {legendItems.map((ocKey) => {
              const meta = OUTCOME_META[ocKey];
              const cnt = summary.counts[ocKey];
              const active = outcomeFilter === ocKey;
              return (
                <button
                  key={ocKey}
                  type="button"
                  data-testid={`spray-legend-${ocKey}`}
                  aria-pressed={active}
                  title={`${meta.label} ${cnt}개 — 눌러서 이 결과만 보기`}
                  onClick={() => setOutcomeFilter(active ? null : ocKey)}
                  className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-1 rounded-lg border text-[10px] sm:text-[11px] font-bold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-card-2 border-white/70 text-white'
                      : cnt > 0
                        ? 'bg-card/80 border-line/70 text-slate-200 hover:bg-card-2'
                        : 'bg-card/40 border-line/40 text-ink-3'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={
                      meta.hollow
                        ? { border: `1.5px solid ${OUT_DOT_STROKE}`, backgroundColor: 'transparent' }
                        : { backgroundColor: meta.fill, border: '1px solid rgba(255,255,255,0.9)' }
                    }
                  />
                  <span>{meta.short}</span>
                  <span className="font-mono tabular-nums">{cnt}</span>
                </button>
              );
            })}
          </div>

          {/* 상태 / 툴팁 바 */}
          <div
            data-testid="spray-status"
            className="flex flex-wrap items-center justify-between gap-2 bg-card-2/70 border border-line/60 rounded-lg px-2.5 py-1.5 text-[11px]"
          >
            <span className="text-ink-2 min-w-0">
              {hoverDot ? (
                <span className="text-white font-bold">{hoverDot.label}</span>
              ) : hoverZone ? (
                <span className="text-sky-300 font-bold">
                  {ZONE_LABELS[hoverZone] || hoverZone}: {dir[hoverZone] || 0}타구 (
                  {pctOf(dir[hoverZone] || 0, dirTotal)}%)
                </span>
              ) : outcomeFilter ? (
                <span className="text-sky-200 font-bold">
                  {OUTCOME_META[outcomeFilter].label}만 표시 중 · {summary.counts[outcomeFilter]}개
                </span>
              ) : (
                '점·범례를 누르면 결과별로 필터링됩니다. (담장 밖 = 장외홈런)'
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

        {/* 우측: 시프트 성향 + 방향별 안타 바 + 타구 유형 */}
        <div className="lg:col-span-6 space-y-3">
          <div className={`border rounded-xl p-3 space-y-1 ${shiftTone}`}>
            <div className="flex items-center gap-1.5 text-xs font-extrabold">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>{shiftTitle}</span>
            </div>
            <p className="text-[11px] opacity-90 leading-relaxed">{shiftDesc}</p>
          </div>

          {/* 방향별 안타 바 — 개수/분모 · 비율 병기 */}
          <div
            data-testid="spray-direction-bars"
            className="bg-canvas/80 border border-line/60 rounded-xl p-3 space-y-2"
          >
            <div className="space-y-0.5">
              <h3 className="text-xs font-extrabold text-ink-2">
                {isBatter ? '방향별 안타 분포' : '방향별 피타구 분포'}
              </h3>
              <p data-testid="spray-direction-scope" className="text-[11px] text-ink-3 leading-snug">
                {dirScopeLine}
              </p>
            </div>
            {dirRows.length > 0 ? (
              <div className="space-y-2">
                {dirRows.map((row) => {
                  const pct = pctOf(row.n, row.denom);
                  return (
                    <div key={row.key} data-testid={`spray-dir-${row.key}`} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-[11px]">
                        <span className="font-bold text-slate-200 whitespace-nowrap">
                          {row.label}{' '}
                          <span className="font-normal text-ink-3">{row.sub}</span>
                        </span>
                        <span className="font-mono font-black text-white tabular-nums whitespace-nowrap">
                          {row.n}/{row.denom} · {pct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-card-2 overflow-hidden">
                        <div className={`h-full rounded-full ${row.bar}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-ink-3 py-1">
                이 선수는 방향별 안타 기록이 없어 비율을 표시할 수 없습니다.
              </p>
            )}
          </div>

          {/* 타구 유형 (GB / LD / FB / PU) */}
          <div className="space-y-2 bg-canvas/70 border border-line/60 rounded-xl p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-extrabold text-ink-2">
                타구 유형 {bbTotal > 0 ? `(판정 타구 ${bbTotal}개)` : '(구질 표본 대기)'}
              </span>
              {isBatter &&
                (() => {
                  const extra = activeData.sc as SprayBucket;
                  return (
                    <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                      {(extra.hr_otf ?? 0) > 0 && (
                        <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-400/30 text-rose-300 font-bold">
                          장외홈런 {extra.hr_otf}
                        </span>
                      )}
                      {(extra.hr_g ?? 0) > 0 && (
                        <span className="px-2 py-0.5 rounded bg-teal-500/15 border border-teal-400/30 text-teal-300 font-bold">
                          G홈런 {extra.hr_g}
                        </span>
                      )}
                      {(extra.ifh ?? 0) > 0 && (
                        <span className="px-2 py-0.5 rounded bg-card-2 text-emerald-300">내야안타 {extra.ifh}</span>
                      )}
                      {(extra.lh ?? 0) > 0 && (
                        <span className="px-2 py-0.5 rounded bg-card-2 text-sky-300">선상타구 {extra.lh}</span>
                      )}
                      {(extra.ow ?? 0) > 0 && (
                        <span className="px-2 py-0.5 rounded bg-card-2 text-amber-300">외야넘김 {extra.ow}</span>
                      )}
                    </div>
                  );
                })()}
            </div>
            {bbTotal > 0 ? (
              <>
                <div className="h-3 w-full rounded-full overflow-hidden flex bg-card-2 border border-line/60">
                  {[
                    { val: bb.gb, color: 'bg-emerald-400' },
                    { val: bb.ld, color: 'bg-sky-400' },
                    { val: bb.fb, color: 'bg-amber-400' },
                    { val: bb.pu, color: 'bg-rose-400' }
                  ].map((seg, i) =>
                    seg.val > 0 ? (
                      <div
                        key={i}
                        className={`h-full ${seg.color}`}
                        style={{ width: `${(seg.val / bbTotal) * 100}%` }}
                      />
                    ) : null
                  )}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-ink-2">
                  <span>
                    <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 mr-1" />
                    땅볼(GB) {pctOf(bb.gb, bbTotal)}%
                  </span>
                  <span>
                    <span className="inline-block w-2 h-2 rounded-full bg-sky-400 mr-1" />
                    직선(LD) {pctOf(bb.ld, bbTotal)}%
                  </span>
                  <span>
                    <span className="inline-block w-2 h-2 rounded-full bg-amber-400 mr-1" />
                    뜬공(FB) {pctOf(bb.fb, bbTotal)}%
                  </span>
                  <span>
                    <span className="inline-block w-2 h-2 rounded-full bg-rose-400 mr-1" />
                    내야뜬공(PU) {pctOf(bb.pu, bbTotal)}%
                  </span>
                </div>
              </>
            ) : (
              <p className="text-[11px] text-ink-3 py-1">
                이 시즌에는 세부 구질(땅볼·직선·뜬공) 판정 표본이 적습니다. 조회 기간을 전체 시즌으로 바꿔 확인해 보세요.
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
});
