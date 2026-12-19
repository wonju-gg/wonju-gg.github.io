import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Crosshair, RotateCcw, Search, Sliders, ZoomIn, ZoomOut } from 'lucide-react';
import {
  labelGmmClusters,
  loadMathManifold,
  type ManifoldPlayer,
  type MathManifoldData,
} from '../math/mathData';
import { PageHero, Pill } from './Chrome';

interface GalaxyViewProps {
  batters: any[];
  pitchers: any[];
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}

interface EnrichedNode extends ManifoldPlayer {
  name: string;
  team: string;
  topCluster: number;
}

export default function GalaxyView({ batters, pitchers, onOpenPlayer }: GalaxyViewProps) {
  const [manifold, setManifold] = useState<MathManifoldData | null>(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState<'BATTER' | 'PITCHER'>('BATTER');
  const [beta, setBeta] = useState(0.3); // 0 = 순수 스타일, 1 = 체급(OPS/ERA) 반영
  const [selectedId, setSelectedId] = useState<string>('');
  const [hoverId, setHoverId] = useState<string>('');
  const [query, setQuery] = useState('');

  // Camera transform: world [-1.2, 1.2] -> canvas px
  const [cam, setCam] = useState({ tx: 0, ty: 0, scale: 1 });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; tx: number; ty: number; moved: boolean }>({
    active: false,
    sx: 0,
    sy: 0,
    tx: 0,
    ty: 0,
    moved: false,
  });

  useEffect(() => {
    let alive = true;
    setLoading(true);
    loadMathManifold().then((d) => {
      if (!alive) return;
      setManifold(d);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  const playerLookup = useMemo(() => {
    const map = new Map<string, any>();
    for (const p of role === 'BATTER' ? batters : pitchers) {
      map.set(p.id, p);
    }
    return map;
  }, [batters, pitchers, role]);

  const block = useMemo(() => {
    if (!manifold) return null;
    return role === 'BATTER' ? manifold.batter : manifold.pitcher || null;
  }, [manifold, role]);

  const clusters = useMemo(
    () => (block ? labelGmmClusters(block.clusterCentersZ || [], role) : []),
    [block, role],
  );

  const nodes: EnrichedNode[] = useMemo(() => {
    if (!block) return [];
    return block.players.map((p) => {
      const meta = playerLookup.get(p.id);
      let topC = 0;
      for (let i = 1; i < p.g.length; i++) {
        if (p.g[i] > p.g[topC]) topC = i;
      }
      return {
        ...p,
        name: meta?.name || p.id.slice(0, 8),
        team: meta?.seasons?.[0]?.team || '',
        topCluster: topC,
      };
    });
  }, [block, playerLookup]);

  const nodeMap = useMemo(() => {
    const m = new Map<string, EnrichedNode>();
    for (const n of nodes) m.set(n.id, n);
    return m;
  }, [nodes]);

  // Select a representative top-quality player on initial load or role switch
  useEffect(() => {
    if (nodes.length === 0) return;
    if (!selectedId || !nodeMap.has(selectedId)) {
      const top = [...nodes].sort((a, b) => b.q - a.q)[0];
      if (top) setSelectedId(top.id);
    }
  }, [nodeMap, nodes, selectedId]);

  // Uniform 2D Spatial Grid index (32x32 buckets over [-1.1, 1.1]) for O(1) hit-testing
  const spatialGrid = useMemo(() => {
    const grid = new Map<number, EnrichedNode[]>();
    const N = 32;
    for (const n of nodes) {
      const gx = Math.min(N - 1, Math.max(0, Math.floor(((n.xy[0] + 1.1) / 2.2) * N)));
      const gy = Math.min(N - 1, Math.max(0, Math.floor(((n.xy[1] + 1.1) / 2.2) * N)));
      const key = gy * N + gx;
      const arr = grid.get(key);
      if (arr) arr.push(n);
      else grid.set(key, [n]);
    }
    return { grid, N };
  }, [nodes]);

  const selectedNode = selectedId ? nodeMap.get(selectedId) || null : null;

  // Real-time beta-blended NN TOP 5: (1 - beta)*ZCA_styleSim + beta*qualityProximity
  const topNeighbors = useMemo(() => {
    if (!selectedNode || !block) return [];
    const qStd = Math.max(block.qualityStd || 0.2, 0.05);
    const scored: { node: EnrichedNode; styleSim: number; qualSim: number; blended: number }[] = [];
    const seen = new Set<string>([selectedNode.id]);

    // Evaluate precomputed top-10 ZCA style neighbors
    for (const [nid, stylePct] of selectedNode.nn) {
      const nb = nodeMap.get(nid);
      if (!nb || seen.has(nid)) continue;
      seen.add(nid);
      const styleSim = stylePct / 100;
      const qualSim = Math.exp(-Math.abs(selectedNode.q - nb.q) / (qStd * 1.4));
      scored.push({
        node: nb,
        styleSim,
        qualSim,
        blended: (1 - beta) * styleSim + beta * qualSim,
      });
    }

    // When beta > 0.45, also include spatially nearby high-quality peers so magnitude slider dynamically reshapes connections
    if (beta > 0.35) {
      for (const nb of nodes) {
        if (seen.has(nb.id)) continue;
        const dq = Math.abs(selectedNode.q - nb.q);
        if (dq > qStd * 0.45) continue;
        const dxy = Math.hypot(selectedNode.xy[0] - nb.xy[0], selectedNode.xy[1] - nb.xy[1]);
        if (dxy > 0.45) continue;
        seen.add(nb.id);
        const approxStyle = Math.max(0.45, 1 - dxy * 0.85);
        const qualSim = Math.exp(-dq / (qStd * 1.4));
        scored.push({
          node: nb,
          styleSim: approxStyle,
          qualSim,
          blended: (1 - beta) * approxStyle + beta * qualSim,
        });
      }
    }

    scored.sort((a, b) => b.blended - a.blended);
    return scored.slice(0, 5);
  }, [beta, block, nodeMap, nodes, selectedNode]);

  // Coordinate conversions
  const worldToScreen = useCallback(
    (wx: number, wy: number, w: number, h: number) => {
      const baseScale = Math.min(w, h) * 0.42;
      const sx = w / 2 + (wx * baseScale) * cam.scale + cam.tx;
      const sy = h / 2 - (wy * baseScale) * cam.scale + cam.ty;
      return [sx, sy] as const;
    },
    [cam],
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number, w: number, h: number) => {
      const baseScale = Math.min(w, h) * 0.42;
      const wx = (sx - w / 2 - cam.tx) / (baseScale * cam.scale);
      const wy = -(sy - h / 2 - cam.ty) / (baseScale * cam.scale);
      return [wx, wy] as const;
    },
    [cam],
  );

  // Canvas 2D Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || nodes.length === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(280, Math.floor(rect.width));
    const h = Math.max(340, Math.floor(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Deep space background
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
    bgGrad.addColorStop(0, '#1e2230');
    bgGrad.addColorStop(1, '#111217');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle coordinate crosshair
    const [cx0, cy0] = worldToScreen(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cy0);
    ctx.lineTo(w, cy0);
    ctx.moveTo(cx0, 0);
    ctx.lineTo(cx0, h);
    ctx.stroke();

    const nnSet = new Set(topNeighbors.map((t) => t.node.id));

    // Draw all stars
    for (const n of nodes) {
      const [sx, sy] = worldToScreen(n.xy[0], n.xy[1], w, h);
      if (sx < -12 || sx > w + 12 || sy < -12 || sy > h + 12) continue;
      const isSel = n.id === selectedId;
      const isHov = n.id === hoverId;
      const isNn = nnSet.has(n.id);
      const col = clusters[n.topCluster]?.color || '#8ab0ff';
      const r = isSel ? 7 : isNn ? 5.2 : isHov ? 5.5 : Math.min(4.2, 2.2 + Math.max(0, cam.scale - 1) * 0.5);

      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = isSel ? '#ffffff' : col;
      ctx.globalAlpha = isSel || isNn || isHov ? 1 : 0.65;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Draw glowing constellation lines from selected player to NN TOP 5
    if (selectedNode) {
      const [sx0, sy0] = worldToScreen(selectedNode.xy[0], selectedNode.xy[1], w, h);
      for (const item of topNeighbors) {
        const [sx1, sy1] = worldToScreen(item.node.xy[0], item.node.xy[1], w, h);
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
        ctx.lineWidth = 1.6 + item.blended * 1.4;
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();
        ctx.restore();

        // Label neighbor
        ctx.font = '600 11px Pretendard, system-ui, sans-serif';
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(`${item.node.name} (${Math.round(item.blended * 100)}%)`, sx1 + 8, sy1 + 4);
      }

      // Highlight ring + label for selected star
      ctx.save();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.5;
      ctx.shadowColor = '#fbbf24';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(sx0, sy0, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.font = '800 12px Pretendard, system-ui, sans-serif';
      ctx.fillStyle = '#fef08a';
      ctx.fillText(selectedNode.name, sx0 + 13, sy0 - 6);
    }

    // Hover tooltip
    if (hoverId && hoverId !== selectedId) {
      const hn = nodeMap.get(hoverId);
      if (hn) {
        const [hx, hy] = worldToScreen(hn.xy[0], hn.xy[1], w, h);
        ctx.font = '700 11px Pretendard, system-ui, sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(`${hn.name} (${hn.team})`, hx + 9, hy - 6);
      }
    }
  }, [cam, clusters, hoverId, nodeMap, nodes, selectedId, selectedNode, topNeighbors, worldToScreen]);

  // O(1) Spatial Grid hit test
  const hitTest = useCallback(
    (clientX: number, clientY: number): EnrichedNode | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const [wx, wy] = screenToWorld(sx, sy, rect.width, rect.height);
      const { grid, N } = spatialGrid;
      const gx = Math.min(N - 1, Math.max(0, Math.floor(((wx + 1.1) / 2.2) * N)));
      const gy = Math.min(N - 1, Math.max(0, Math.floor(((wy + 1.1) / 2.2) * N)));

      let best: EnrichedNode | null = null;
      let bestDistSq = 18 * 18;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = gx + dx;
          const cy = gy + dy;
          if (cx < 0 || cx >= N || cy < 0 || cy >= N) continue;
          const bucket = grid.get(cy * N + cx);
          if (!bucket) continue;
          for (const n of bucket) {
            const [nx, ny] = worldToScreen(n.xy[0], n.xy[1], rect.width, rect.height);
            const d2 = (nx - sx) ** 2 + (ny - sy) ** 2;
            if (d2 < bestDistSq) {
              bestDistSq = d2;
              best = n;
            }
          }
        }
      }
      return best;
    },
    [screenToWorld, spatialGrid, worldToScreen],
  );

  const focusNode = useCallback((node: EnrichedNode) => {
    setSelectedId(node.id);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const baseScale = Math.min(rect.width, rect.height) * 0.42;
    const nextScale = Math.max(cam.scale, 1.5);
    setCam({
      scale: nextScale,
      tx: -node.xy[0] * baseScale * nextScale,
      ty: node.xy[1] * baseScale * nextScale,
    });
  }, [cam.scale]);

  const searchHits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return nodes
      .filter((n) => n.name.toLowerCase().includes(q) || n.team.toLowerCase().includes(q))
      .slice(0, 8);
  }, [nodes, query]);

  return (
    <>
      <PageHero
        title="스타일 은하수 맵 (Galaxy)"
        subtitle="Ledoit-Wolf ZCA 백색화로 상관관계를 제거한 순수 플레이 스타일 공간입니다. 드래그·줌으로 탐색하고 β 슬라이더로 스타일과 체급 비중을 조절해 보세요."
      >
        <Pill tone="brand">{nodes.length.toLocaleString()}명 매핑</Pill>
        <Pill tone="neutral">{block?.projection?.toUpperCase() || 'PCA'} + GMM {block?.gmmK || 3}군집</Pill>
      </PageHero>

      <main className="flex-1 max-w-[1120px] w-full mx-auto px-4 py-6 space-y-4">
        {/* 상단 컨트롤 바 */}
        <section className="bg-card rounded-xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-canvas p-1 rounded-lg">
              {(['BATTER', 'PITCHER'] as const).map((r) => (
                <button
                  key={r}
                  onClick={() => {
                    setRole(r);
                    setSelectedId('');
                    setCam({ tx: 0, ty: 0, scale: 1 });
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                    role === r ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {r === 'BATTER' ? '타자 은하수' : '투수 은하수'}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-ink-3 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="선수·팀으로 별 찾기..."
                className="w-full h-9 bg-canvas border border-line focus:border-brand rounded-lg pl-8 pr-3 text-xs text-white placeholder:text-ink-3 outline-none"
              />
              {searchHits.length > 0 && (
                <div className="absolute left-0 right-0 mt-1 bg-card-2 border border-line rounded-lg shadow-2xl z-30 divide-y divide-line/60">
                  {searchHits.map((n) => (
                    <button
                      key={n.id}
                      onClick={() => {
                        focusNode(n);
                        setQuery('');
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-white/5 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-bold text-white truncate">{n.name}</span>
                      <span className="text-[10px] text-ink-3 truncate">{n.team}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 줌 컨트롤 */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setCam((c) => ({ ...c, scale: Math.min(6, c.scale * 1.35) }))}
              className="p-2 rounded-lg bg-canvas border border-line text-ink-2 hover:text-white"
              aria-label="확대"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              onClick={() => setCam((c) => ({ ...c, scale: Math.max(0.6, c.scale / 1.35) }))}
              className="p-2 rounded-lg bg-canvas border border-line text-ink-2 hover:text-white"
              aria-label="축소"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              onClick={() => setCam({ tx: 0, ty: 0, scale: 1 })}
              className="p-2 rounded-lg bg-canvas border border-line text-ink-2 hover:text-white"
              aria-label="초기화"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </section>

        {/* Canvas + 우측 패널 */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-8 bg-card border border-line/80 rounded-xl overflow-hidden relative">
            {loading ? (
              <div className="h-[420px] sm:h-[520px] flex items-center justify-center text-xs text-ink-2">
                은하수 매니폴드 좌표를 불러오는 중...
              </div>
            ) : (
              <canvas
                ref={canvasRef}
                className="w-full h-[400px] sm:h-[520px] block cursor-grab active:cursor-grabbing touch-none"
                onPointerDown={(e) => {
                  (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
                  dragRef.current = {
                    active: true,
                    sx: e.clientX,
                    sy: e.clientY,
                    tx: cam.tx,
                    ty: cam.ty,
                    moved: false,
                  };
                }}
                onPointerMove={(e) => {
                  if (dragRef.current.active) {
                    const dx = e.clientX - dragRef.current.sx;
                    const dy = e.clientY - dragRef.current.sy;
                    if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
                    setCam((c) => ({ ...c, tx: dragRef.current.tx + dx, ty: dragRef.current.ty + dy }));
                  } else {
                    const hit = hitTest(e.clientX, e.clientY);
                    setHoverId(hit?.id || '');
                  }
                }}
                onPointerUp={(e) => {
                  if (!dragRef.current.moved) {
                    const hit = hitTest(e.clientX, e.clientY);
                    if (hit) setSelectedId(hit.id);
                  }
                  dragRef.current.active = false;
                }}
                onWheel={(e) => {
                  e.preventDefault();
                  const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
                  setCam((c) => ({ ...c, scale: Math.min(6, Math.max(0.6, c.scale * factor)) }));
                }}
              />
            )}

            {/* 범례 오버레이 */}
            <div className="px-3.5 py-2.5 bg-canvas/90 border-t border-line/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-3">
                {clusters.map((cl, i) => (
                  <span key={i} className="inline-flex items-center gap-1.5 text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: cl.color }} />
                    {cl.name}
                  </span>
                ))}
              </div>
              <span className="text-[10px] text-ink-3">별 클릭: NN TOP 5 연결 · 드래그/휠: 이동·확대</span>
            </div>
          </div>

          {/* 우측 컨트롤 & 선택 선수 정보 */}
          <div className="lg:col-span-4 space-y-4">
            {/* β 슬라이더 */}
            <div className="bg-card border border-line/80 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-extrabold text-white flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-brand-soft" />
                  유사도 가중치 β 조절
                </h2>
                <span className="text-xs font-mono font-black text-amber-300">β = {beta.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={beta}
                onChange={(e) => setBeta(Number(e.target.value))}
                className="w-full accent-brand cursor-pointer"
                aria-label="스타일 대 체급 유사도 슬라이더"
              />
              <div className="flex justify-between text-[10px] text-ink-3">
                <span>0.0 순수 스타일 (ZCA)</span>
                <span>1.0 체급 반영 ({role === 'BATTER' ? 'OPS' : 'ERA'})</span>
              </div>
            </div>

            {/* 선택 선수 + NN TOP 5 */}
            {selectedNode ? (
              <div className="bg-card border border-line/80 rounded-xl p-4 space-y-3.5">
                <div className="flex items-start justify-between gap-2 border-b border-line/60 pb-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Crosshair className="w-4 h-4 text-amber-400 shrink-0" />
                      <h3 className="text-base font-black text-white truncate">{selectedNode.name}</h3>
                    </div>
                    <p className="text-xs text-ink-2 mt-0.5 truncate">{selectedNode.team || '팀 정보 없음'}</p>
                  </div>
                  <button
                    onClick={() => onOpenPlayer(selectedNode.id, role)}
                    className="px-2.5 py-1 rounded-lg bg-brand/20 hover:bg-brand/30 border border-brand/40 text-[11px] font-bold text-brand-soft whitespace-nowrap shrink-0"
                  >
                    도감 보기 →
                  </button>
                </div>

                {/* GMM 성향 분포 */}
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold text-slate-300">GMM 소프트 성향 확률</p>
                  <div className="h-3 w-full rounded-full overflow-hidden flex bg-canvas">
                    {selectedNode.g.map((prob, i) => (
                      <div
                        key={i}
                        style={{ width: `${Math.round(prob * 100)}%`, backgroundColor: clusters[i]?.color || '#5383e8' }}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-ink-2">
                    {selectedNode.g.map((prob, i) => (
                      <span key={i} className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: clusters[i]?.color || '#5383e8' }} />
                        {clusters[i]?.name || `유형 ${i + 1}`} <strong className="text-white">{Math.round(prob * 100)}%</strong>
                      </span>
                    ))}
                  </div>
                </div>

                {/* NN TOP 5 */}
                <div className="space-y-1.5 pt-2 border-t border-line/60">
                  <p className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                    <Compass className="w-3.5 h-3.5 text-cyan-400" />
                    가장 닮은 선수 TOP 5 (β={beta.toFixed(2)})
                  </p>
                  <div className="space-y-1.5">
                    {topNeighbors.map((item, idx) => (
                      <button
                        key={item.node.id}
                        onClick={() => focusNode(item.node)}
                        className="w-full px-3 py-2 rounded-lg bg-canvas/85 hover:bg-white/[0.06] border border-line/60 flex items-center justify-between gap-2 text-left transition-colors"
                      >
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-white">
                            {idx + 1}. {item.node.name}
                          </span>
                          <p className="text-[10px] text-ink-3 truncate">{item.node.team}</p>
                        </div>
                        <span className="text-xs font-mono font-black text-cyan-300 shrink-0 tabular-nums">
                          {Math.round(item.blended * 100)}%
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-card rounded-xl p-6 text-center text-xs text-ink-3">
                은하수에서 별을 클릭해 선수를 선택하세요.
              </div>
            )}
          </div>
        </section>
      </main>
    </>
  );
}
