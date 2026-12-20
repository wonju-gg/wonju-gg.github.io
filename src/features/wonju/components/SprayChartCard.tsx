import { useEffect, useMemo, useState } from 'react';
import { Compass, ShieldAlert } from 'lucide-react';
import {
  loadPitcherBipSolo,
  loadSpraySummary,
  type PitcherBipBucket,
  type SprayBucket,
} from '../math/mathData';

interface SprayChartCardProps {
  playerId: string;
  playerName: string;
  playerType: 'BATTER' | 'PITCHER';
  period: string;
}

const OF_SECTORS = [
  { key: 'LF', label: '좌익', a0: -135, a1: -117, lx: 78, ly: 108 },
  { key: 'LC', label: '좌중', a0: -117, a1: -99, lx: 112, ly: 76 },
  { key: 'CF', label: '중견', a0: -99, a1: -81, lx: 160, ly: 63 },
  { key: 'RC', label: '우중', a0: -81, a1: -63, lx: 208, ly: 76 },
  { key: 'RF', label: '우익', a0: -63, a1: -45, lx: 242, ly: 108 },
] as const;

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function wedgePath(cx: number, cy: number, rIn: number, rOut: number, deg0: number, deg1: number): string {
  const [x1, y1] = polar(cx, cy, rOut, deg0);
  const [x2, y2] = polar(cx, cy, rOut, deg1);
  const [x3, y3] = polar(cx, cy, rIn, deg1);
  const [x4, y4] = polar(cx, cy, rIn, deg0);
  return `M${x1.toFixed(1)},${y1.toFixed(1)} A${rOut},${rOut} 0 0 1 ${x2.toFixed(1)},${y2.toFixed(1)} L${x3.toFixed(1)},${y3.toFixed(1)} A${rIn},${rIn} 0 0 0 ${x4.toFixed(1)},${y4.toFixed(1)} Z`;
}

export function SprayChartCard({ playerId, playerName, playerType, period }: SprayChartCardProps) {
  const [sprayAll, setSprayAll] = useState<Record<string, Record<string, SprayBucket>> | null>(null);
  const [pitBipAll, setPitBipAll] = useState<Record<string, Record<string, PitcherBipBucket>> | null>(null);
  const [selectedScope, setSelectedScope] = useState<string>('career');

  useEffect(() => {
    let alive = true;
    if (playerType === 'BATTER') {
      loadSpraySummary().then((d) => alive && d && setSprayAll(d));
    } else {
      loadPitcherBipSolo().then((d) => alive && d && setPitBipAll(d));
    }
    return () => {
      alive = false;
    };
  }, [playerType]);

  const scopes = useMemo(() => {
    const map = playerType === 'BATTER' ? sprayAll?.[playerId] : pitBipAll?.[playerId];
    if (!map) return [];
    return Object.keys(map).sort((a, b) => (a === 'career' ? -1 : b === 'career' ? 1 : Number(b) - Number(a)));
  }, [pitBipAll, playerId, playerType, sprayAll]);

  useEffect(() => {
    if (scopes.length === 0) return;
    if (period !== 'ALL' && scopes.includes(period)) {
      setSelectedScope(period);
    } else if (!scopes.includes(selectedScope)) {
      setSelectedScope(scopes[0]);
    }
  }, [period, scopes, selectedScope]);

  const activeData = useMemo(() => {
    const map = playerType === 'BATTER' ? sprayAll?.[playerId] : pitBipAll?.[playerId];
    if (!map) return null;
    const sc = (map[selectedScope] || map.career || Object.values(map)[0]) as SprayBucket | PitcherBipBucket | undefined;
    if (!sc) return null;

    const dir: Record<string, number> = sc.dir || {};
    const totalDir = Object.values(dir).reduce<number>((a, b) => a + (Number(b) || 0), 0);
    if (totalDir < 3) return null;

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
    return {
      sc,
      dir,
      totalDir,
      ofTotal,
      leftOf,
      centerOf,
      rightOf,
      bbTotal,
      gb,
      ld,
      fb,
      pu,
      shiftTitle,
      shiftDesc,
      shiftTone,
      batterExtra,
    };
  }, [pitBipAll, playerId, playerType, selectedScope, sprayAll]);

  if (!activeData) return null;

  const { dir, totalDir, bbTotal, gb, ld, fb, pu, shiftTitle, shiftDesc, shiftTone, batterExtra } = activeData;
  const cx = 160;
  const cy = 226;
  const rInfield = 72;
  const rOutfield = 188;

  const maxOfCount = Math.max(1, ...OF_SECTORS.map((s) => dir[s.key] || 0));
  const ifCount = dir.IF || 0;
  const ifPct = Math.round((ifCount / totalDir) * 100);

  return (
    <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center shrink-0">
            <Compass className="w-4 h-4 text-emerald-300" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-black text-white">
              {playerType === 'BATTER' ? `${playerName} 타구 방향 스프레이 차트` : `${playerName} 완투 피타구 방향 분포`}
            </h2>
            <p className="text-[11px] text-ink-3">
              박스스코어 실측 {totalDir}타구 기준 · {playerType === 'BATTER' ? '6방향 히트맵 & 수비 시프트 제안' : '완투 경기 상대 타자 타구 분포'}
            </p>
          </div>
        </div>

        {scopes.length > 1 && (
          <div className="flex flex-wrap items-center gap-1 bg-canvas p-1 rounded-lg">
            {scopes.slice(0, 5).map((scKey) => (
              <button
                key={scKey}
                type="button"
                onClick={() => setSelectedScope(scKey)}
                className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                  selectedScope === scKey ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                }`}
              >
                {scKey === 'career' ? '전체' : `${scKey}년`}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        {/* 좌측: SVG 야구장 다이아몬드 */}
        <div className="lg:col-span-5 bg-canvas/85 border border-line/70 rounded-xl p-3 flex flex-col items-center">
          <svg viewBox="0 0 320 250" className="w-full max-w-[320px] h-auto">
            {/* Foul lines */}
            <line x1={cx} y1={cy} x2={polar(cx, cy, rOutfield, -135)[0]} y2={polar(cx, cy, rOutfield, -135)[1]} stroke="#475569" strokeWidth="1.2" />
            <line x1={cx} y1={cy} x2={polar(cx, cy, rOutfield, -45)[0]} y2={polar(cx, cy, rOutfield, -45)[1]} stroke="#475569" strokeWidth="1.2" />

            {/* 5 Outfield fan sectors */}
            {OF_SECTORS.map((sec) => {
              const cnt = dir[sec.key] || 0;
              const pct = Math.round((cnt / totalDir) * 100);
              const xbh = batterExtra?.xbh_dir?.[sec.key] || 0;
              const intensity = cnt > 0 ? 0.16 + 0.56 * (cnt / maxOfCount) : 0.05;
              const isHotXbh = xbh >= 2 && cnt === maxOfCount;
              const fill = isHotXbh
                ? `rgba(245, 158, 11, ${Math.min(0.75, intensity + 0.12).toFixed(2)})`
                : `rgba(56, 189, 248, ${intensity.toFixed(2)})`;
              const stroke = cnt > 0 ? (isHotXbh ? '#fbbf24' : '#38bdf8') : '#334155';

              return (
                <g key={sec.key}>
                  <path d={wedgePath(cx, cy, rInfield, rOutfield, sec.a0, sec.a1)} fill={fill} stroke={stroke} strokeWidth="1">
                    <title>{`${sec.label}: ${cnt}회 (${pct}%)`}</title>
                  </path>
                  <text x={sec.lx} y={sec.ly - 4} textAnchor="middle" fill="#cbd5e1" fontSize="9.5" fontWeight="700">
                    {sec.label}
                  </text>
                  <text x={sec.lx} y={sec.ly + 9} textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="900" fontFamily="ui-monospace, monospace">
                    {pct}%
                  </text>
                </g>
              );
            })}

            {/* Infield wedge */}
            <path
              d={wedgePath(cx, cy, 14, rInfield, -135, -45)}
              fill={`rgba(16, 185, 129, ${(0.12 + 0.45 * (ifCount / totalDir)).toFixed(2)})`}
              stroke="#34d399"
              strokeWidth="1.2"
            >
              <title>{`내야(IF): ${ifCount}회 (${ifPct}%)`}</title>
            </path>
            <text x={cx} y={cy - 44} textAnchor="middle" fill="#a7f3d0" fontSize="9.5" fontWeight="700">
              내야
            </text>
            <text x={cx} y={cy - 30} textAnchor="middle" fill="#ffffff" fontSize="11.5" fontWeight="900" fontFamily="ui-monospace, monospace">
              {ifPct}%
            </text>

            {/* Diamond bases marker */}
            <polygon points={`${cx},${cy - 4} ${cx + 28},${cy - 32} ${cx},${cy - 60} ${cx - 28},${cy - 32}`} fill="none" stroke="#94a3b8" strokeWidth="1" strokeDasharray="2 2" />
            <circle cx={cx} cy={cy} r="4" fill="#fbbf24" />
          </svg>
          <p className="text-[11px] text-ink-3 mt-1">색이 진할수록 타구 집중 구역 · 노란 구역은 장타 집중 방면</p>
        </div>

        {/* 우측: 방향별 세부 + 구질 막대 + 수비 시프트 제안 */}
        <div className="lg:col-span-7 space-y-3.5">
          {/* 수비 시프트 & 성향 */}
          <div className={`border rounded-xl p-3 space-y-1 ${shiftTone}`}>
            <div className="flex items-center gap-1.5 text-xs font-extrabold">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>{shiftTitle}</span>
            </div>
            <p className="text-[11px] opacity-90 leading-relaxed">{shiftDesc}</p>
          </div>

          {/* 6방향 막대 */}
          <div className="space-y-1.5">
            <h3 className="text-xs font-extrabold text-ink-2">방향별 분포 & 안타/장타</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {[
                ...OF_SECTORS.map((s) => ({ key: s.key, label: `${s.label} (${s.key})` })),
                { key: 'IF', label: '내야 (IF)' },
              ].map((item) => {
                const cnt = dir[item.key] || 0;
                const pct = Math.round((cnt / totalDir) * 100);
                const hit = batterExtra?.hit_dir?.[item.key] || 0;
                const xbh = batterExtra?.xbh_dir?.[item.key] || 0;
                return (
                  <div key={item.key} className="bg-canvas/80 border border-line/60 rounded-lg px-2.5 py-2 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-slate-200">{item.label}</span>
                      <span className="font-mono font-black text-white tabular-nums">{pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-card-2 overflow-hidden">
                      <div className="h-full bg-sky-400 rounded-full" style={{ width: `${Math.max(cnt > 0 ? 6 : 0, pct)}%` }} />
                    </div>
                    <p className="text-[10px] font-mono text-ink-3 tabular-nums">
                      {cnt}타구{batterExtra ? ` · ${hit}안타${xbh > 0 ? ` (${xbh}장타)` : ''}` : ''}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 타구 유형 (GB / LD / FB / PU) */}
          {bbTotal > 0 && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-extrabold text-ink-2">타구 유형 (아웃·판정 타구 {bbTotal}개)</span>
                {batterExtra && (
                  <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                    {(batterExtra.hr_otf ?? 0) > 0 && <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-400/30 text-rose-300 font-bold">장외홈런 {batterExtra.hr_otf}</span>}
                    {(batterExtra.hr_g ?? 0) > 0 && <span className="px-2 py-0.5 rounded bg-teal-500/15 border border-teal-400/30 text-teal-300 font-bold">G홈런 {batterExtra.hr_g}</span>}
                    {batterExtra.ifh > 0 && <span className="px-2 py-0.5 rounded bg-card-2 text-emerald-300">내야안타 {batterExtra.ifh}</span>}
                    {batterExtra.lh > 0 && <span className="px-2 py-0.5 rounded bg-card-2 text-sky-300">선상타구 {batterExtra.lh}</span>}
                    {batterExtra.ow > 0 && <span className="px-2 py-0.5 rounded bg-card-2 text-amber-300">외야넘김 {batterExtra.ow}</span>}
                  </div>
                )}
              </div>
              <div className="h-3 w-full rounded-full overflow-hidden flex bg-canvas border border-line/60">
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
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
