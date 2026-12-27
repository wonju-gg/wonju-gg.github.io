import { savantColor } from './wrapped2026';
import { fitText, roundRect } from './canvasUtils';

export async function copyShareUrl(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const url = window.location.href;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = url;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export type GeneratedShareCard = {
  dataUrl: string;
  fileName: string;
  title: string;
  subtitle: string;
  width: number;
  height: number;
  /** 카드 하단에 1줄로 적히는 기록 범위 — 예: "원주 리그 통산 (정규리그 기준)" · "2026 시즌 (정규리그 기준)" */
  scopeLabel?: string;
};

export type ShareCardPayload = {
  name: string;
  backNumber?: number | null;
  type: 'BATTER' | 'PITCHER';
  periodLabel: string;
  team: string;
  league: string;
  tier: string;
  wScore: number;
  scout2080: number;
  archetype: string;
  metrics: { label: string; value: string }[];
  milestonesSummary?: string | null;
  badges?: string[];
  /** 기록 범위 1줄 — 통산이면 "원주 리그 통산 (정규리그 기준)", 시즌이면 "2026 시즌 (정규리그 기준)" */
  scopeLabel?: string;
};

export type WrappedShareCardPayload = {
  name: string;
  backNumber?: number | null;
  type: 'BATTER' | 'PITCHER';
  team: string;
  league: string;
  seasonLabel: string;
  headline: string;
  chips: { label: string; value: string }[];
  blocks: { title: string; line1: string; line2: string; result?: string | null }[];
  timeSplitTag: string;
  tools: { label: string; pct: number | null; raw: string }[];
  highlights: string[];
  /** 기록 범위 1줄 — 예: "2026 시즌 (정규리그 기준)" */
  scopeLabel?: string;
};

export type MatchupPreviewCardPayload = {
  seasonLabel: string;
  teamA: string;
  leagueA: string;
  teamB: string;
  leagueB: string;
  eloA: number | null;
  eloB: number | null;
  winProbA: number | null;
  winProbB: number | null;
  srsA: number | null;
  srsB: number | null;
  opsA: number | null;
  opsB: number | null;
  eraA: number | null;
  eraB: number | null;
  eraBasis: number;
  keyBatterA?: string | null;
  keyPitcherA?: string | null;
  keyBatterB?: string | null;
  keyPitcherB?: string | null;
  stadiumNote?: string | null;
};

export type LineupShareRow = {
  order: number;
  name: string;
  backNumber?: number | null;
  posLabel?: string | null;
  tier: string;
  avg: string;
  ops: string;
  pa: number;
  hrNote?: string | null;
};

export type LineupPitcherSlot = {
  name: string;
  backNumber?: number | null;
  info: string;
};

export type LineupShareCardPayload = {
  team: string;
  league: string;
  seasonLabel: string;
  statWindowLabel: string;
  slotCount: number;
  rows: LineupShareRow[];
  starterPitcher?: LineupPitcherSlot | null;
  reliefPitcher?: LineupPitcherSlot | null;
  baselineRuns?: number | null;
  bestRuns?: number | null;
};

export type DuelSameRoleCardPayload = {
  mode: 'SAME_ROLE';
  role: 'BATTER' | 'PITCHER';
  periodLabel: string;
  metricLabel: string;
  nameA: string;
  teamA: string;
  leagueA: string;
  tierA: string;
  valA: string;
  sampleA: string;
  nameB: string;
  teamB: string;
  leagueB: string;
  tierB: string;
  valB: string;
  sampleB: string;
  pAGtB: number;
  pRope: number;
  pBGtA: number;
  bfLabel: string;
  subMetrics: { label: string; a: string; b: string; winner: 'A' | 'B' | 'TIE' }[];
};

export type DuelCrossCardPayload = {
  mode: 'CROSS';
  periodLabel: string;
  batterName: string;
  batterTeam: string;
  batterLeague: string;
  batterSample: string;
  pitcherName: string;
  pitcherTeam: string;
  pitcherLeague: string;
  pitcherSample: string;
  onBasePct: number;
  outPct: number;
  projAvg: string;
  projObp: string;
  projSlg: string;
  projOps: string;
  hrPct: string;
  soPct: string;
  bbPct: string;
};

export type DuelCardPayload = DuelSameRoleCardPayload | DuelCrossCardPayload;

const TIER_CARD_COLORS: Record<string, { border: string; badge: string; text: string }> = {
  'S+': { border: '#f43f5e', badge: 'rgba(244,63,94,0.2)', text: '#fda4af' },
  S: { border: '#f59e0b', badge: 'rgba(245,158,11,0.2)', text: '#fcd34d' },
  'A+': { border: '#22d3ee', badge: 'rgba(34,211,238,0.2)', text: '#67e8f9' },
  A: { border: '#38bdf8', badge: 'rgba(56,189,248,0.2)', text: '#7dd3fc' },
  'B+': { border: '#10b981', badge: 'rgba(16,185,129,0.2)', text: '#6ee7b7' },
  B: { border: '#14b8a6', badge: 'rgba(20,184,166,0.2)', text: '#5eead4' },
  C: { border: '#64748b', badge: 'rgba(100,116,139,0.2)', text: '#cbd5e1' },
  UNRANKED: { border: '#475569', badge: 'rgba(71,85,105,0.25)', text: '#94a3b8' },
};

function createCanvas(W: number, H: number) {
  if (typeof document === 'undefined') return null;
  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(dpr, dpr);
  return { canvas, ctx };
}

function drawBackdrop(ctx: CanvasRenderingContext2D, W: number, H: number, accentBorder = '#38bdf8') {
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#080c14');
  bg.addColorStop(0.55, '#0f172a');
  bg.addColorStop(1, '#111827');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  roundRect(ctx, 18, 18, W - 36, H - 36, 22);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = accentBorder;
  ctx.stroke();
}

function drawDivisionLabel(league: string): string {
  if (league.includes('북원')) return '북원 (2부)';
  if (league.includes('영서')) return '영서 (3부)';
  return league || '원주 리그';
}

function drawFooter(ctx: CanvasRenderingContext2D, W: number, H: number, leftNote: string, scopeLine?: string) {
  // 기록 범위 1줄 — 저장·캡처 PNG 하단에 통산/시즌 범위를 작게 명시한다.
  if (scopeLine) {
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 11px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(fitText(ctx, `기록 범위 · ${scopeLine}`, W - 88), 44, H - 53);
  }
  ctx.fillStyle = '#64748b';
  ctx.font = '600 12px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(leftNote, 44, H - 36);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 12px monospace';
  ctx.fillText('wonju-gg.github.io', W - 44, H - 36);
  ctx.textAlign = 'left';
}

export function renderProfileShareCard(payload: ShareCardPayload): GeneratedShareCard | null {
  const W = 900;
  const H = 530;
  const created = createCanvas(W, H);
  if (!created) return null;
  const { canvas, ctx } = created;
  const palette = TIER_CARD_COLORS[payload.tier] || TIER_CARD_COLORS.UNRANKED;

  drawBackdrop(ctx, W, H, palette.border);

  // Header
  ctx.fillStyle = '#38bdf8';
  ctx.font = '800 15px sans-serif';
  ctx.fillText('WONJU.GG · 원주시 사회인야구 선수 도감', 46, 60);

  // Period Pill
  ctx.font = '700 13px sans-serif';
  const periodW = Math.max(106, ctx.measureText(payload.periodLabel).width + 28);
  roundRect(ctx, W - 46 - periodW, 38, periodW, 28, 14);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.fill();
  ctx.fillStyle = '#7dd3fc';
  ctx.textAlign = 'center';
  ctx.fillText(payload.periodLabel, W - 46 - periodW / 2, 57);
  ctx.textAlign = 'left';

  // Tier Badge Box (right)
  roundRect(ctx, W - 242, 92, 196, 128, 18);
  ctx.fillStyle = palette.badge;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = palette.border;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = palette.text;
  ctx.font = '900 44px sans-serif';
  ctx.fillText(payload.tier === 'UNRANKED' ? '미달' : payload.tier, W - 144, 146);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 17px monospace';
  ctx.fillText(
    payload.tier === 'UNRANKED' ? '표본 수집중' : `W-Score ${payload.wScore.toFixed(1)}점`,
    W - 144,
    178
  );
  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 13px monospace';
  ctx.fillText(
    payload.tier === 'UNRANKED' ? '공식 규정 미만' : `20-80 스카우팅 ${payload.scout2080}/80`,
    W - 144,
    202
  );
  ctx.textAlign = 'left';

  // Player Name & Metadata
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 44px sans-serif';
  const numStr = payload.backNumber != null ? ` #${payload.backNumber}` : '';
  ctx.fillText(fitText(ctx, `${payload.name}${numStr}`, W - 310), 46, 142);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 18px sans-serif';
  ctx.fillText(fitText(ctx, `${payload.team}  ·  ${drawDivisionLabel(payload.league)}`, W - 310), 46, 178);

  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 15px sans-serif';
  ctx.fillText(`${payload.type === 'BATTER' ? '타자' : '투수'} · ${payload.archetype}`, 46, 208);

  // Badges / Milestone line
  if (payload.badges && payload.badges.length > 0) {
    let bx = 46;
    ctx.font = '700 12px sans-serif';
    for (const b of payload.badges.slice(0, 4)) {
      const bw = ctx.measureText(b).width + 18;
      if (bx + bw > W - 260) break;
      roundRect(ctx, bx, 224, bw, 24, 12);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#fde68a';
      ctx.fillText(b, bx + 9, 240);
      bx += bw + 8;
    }
  }

  // 4 Metric Boxes
  const metrics = payload.metrics.slice(0, 4);
  const boxW = (W - 92 - 36) / 4;
  metrics.forEach((m, i) => {
    const bx = 46 + i * (boxW + 12);
    const by = 266;
    roundRect(ctx, bx, by, boxW, 132, 16);
    ctx.fillStyle = 'rgba(8, 12, 20, 0.88)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 14px sans-serif';
    ctx.fillText(fitText(ctx, m.label, boxW - 28), bx + 16, by + 38);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 30px monospace';
    ctx.fillText(fitText(ctx, m.value || '—', boxW - 28), bx + 16, by + 92);
  });

  // Milestone bar footer text
  if (payload.milestonesSummary) {
    roundRect(ctx, 46, 418, W - 92, 42, 12);
    ctx.fillStyle = 'rgba(16, 185, 129, 0.10)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.32)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#6ee7b7';
    ctx.font = '700 14px sans-serif';
    ctx.fillText(fitText(ctx, `다음 마일스톤 · ${payload.milestonesSummary}`, W - 124), 62, 444);
  }

  const scopeLabel =
    payload.scopeLabel ||
    (payload.periodLabel.includes('통산') ? '원주 리그 통산 (정규리그 기준)' : `${payload.periodLabel} (정규리그 기준)`);
  drawFooter(ctx, W, H, 'WBSA 2008~2026 원주시 사회인야구 · 원주 전용 W-Score 100 기준', scopeLabel);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    fileName: `wonju-gg-${payload.name}-${payload.periodLabel.replace(/\s+/g, '')}.png`,
    title: `${payload.name} 선수 도감 카드`,
    subtitle: `${payload.team} · ${payload.periodLabel}`,
    width: W,
    height: H,
    scopeLabel,
  };
}

export function renderWrapped2026ShareCard(payload: WrappedShareCardPayload): GeneratedShareCard | null {
  const W = 900;
  const H = 1000;
  const created = createCanvas(W, H);
  if (!created) return null;
  const { canvas, ctx } = created;

  drawBackdrop(ctx, W, H, '#fbbf24');

  // Header
  ctx.fillStyle = '#fcd34d';
  ctx.font = '900 17px sans-serif';
  ctx.fillText('2026 WONJU.GG WRAPPED', 46, 62);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 13px sans-serif';
  ctx.fillText(`${payload.seasonLabel} 결산 · 원주시 사회인야구`, 46, 86);

  // Headline pill (top-right)
  if (payload.headline) {
    ctx.font = '800 14px sans-serif';
    const pillText = fitText(ctx, payload.headline, 300);
    const pw = Math.max(120, ctx.measureText(pillText).width + 32);
    roundRect(ctx, W - 46 - pw, 44, pw, 32, 16);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#fde68a';
    ctx.textAlign = 'center';
    ctx.fillText(pillText, W - 46 - pw / 2, 65);
    ctx.textAlign = 'left';
  }

  // Player name
  const numStr = payload.backNumber != null ? ` #${payload.backNumber}` : '';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 46px sans-serif';
  ctx.fillText(fitText(ctx, `${payload.name}${numStr}`, W - 92), 46, 144);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 18px sans-serif';
  ctx.fillText(
    fitText(ctx, `${payload.team}  ·  ${drawDivisionLabel(payload.league)}  ·  ${payload.type === 'BATTER' ? '타자' : '투수'}`, W - 92),
    46,
    176,
  );

  // 4 chips
  const chips = payload.chips.slice(0, 4);
  const boxW = (W - 92 - 36) / 4;
  chips.forEach((c, i) => {
    const bx = 46 + i * (boxW + 12);
    const by = 198;
    roundRect(ctx, bx, by, boxW, 82, 14);
    ctx.fillStyle = 'rgba(8, 12, 20, 0.88)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.stroke();
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 13px sans-serif';
    ctx.fillText(c.label, bx + 14, by + 26);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 28px monospace';
    ctx.fillText(fitText(ctx, c.value, boxW - 28), bx + 14, by + 64);
  });

  // 3 story blocks
  let y = 306;
  payload.blocks.slice(0, 3).forEach((b) => {
    roundRect(ctx, 46, y, W - 92, 86, 14);
    ctx.fillStyle = 'rgba(8, 12, 20, 0.72)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.stroke();
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '800 13px sans-serif';
    ctx.fillText(b.title, 64, y + 24);
    if (b.result) {
      const isLoss = b.result.includes('패');
      const isWin = b.result.includes('승');
      ctx.font = '800 12px sans-serif';
      const pillW = Math.max(34, ctx.measureText(b.result).width + 20);
      const pillX = W - 64 - pillW;
      roundRect(ctx, pillX, y + 10, pillW, 22, 11);
      ctx.fillStyle = isLoss
        ? 'rgba(100, 116, 139, 0.38)'
        : isWin
          ? 'rgba(16, 185, 129, 0.18)'
          : 'rgba(148, 163, 184, 0.18)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = isLoss
        ? 'rgba(148, 163, 184, 0.45)'
        : isWin
          ? 'rgba(16, 185, 129, 0.42)'
          : 'rgba(148, 163, 184, 0.35)';
      ctx.stroke();
      ctx.fillStyle = isLoss ? '#cbd5e1' : isWin ? '#6ee7b7' : '#cbd5e1';
      ctx.textAlign = 'center';
      ctx.fillText(b.result, pillX + pillW / 2, y + 25);
      ctx.textAlign = 'left';
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 20px sans-serif';
    ctx.fillText(fitText(ctx, b.line1, W - 128), 64, y + 50);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 15px sans-serif';
    ctx.fillText(fitText(ctx, b.line2, W - 128), 64, y + 72);
    y += 94;
  });

  // Savant tool bars
  y += 8;
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '800 15px sans-serif';
  ctx.fillText('2026 Savant 백분위', 46, y + 14);
  y += 30;
  payload.tools.slice(0, 5).forEach((t) => {
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 14px sans-serif';
    ctx.fillText(t.label, 46, y + 16);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 11px monospace';
    ctx.fillText(fitText(ctx, t.raw, 190), 126, y + 16);
    // track
    const bx = 330;
    const bw = 420;
    roundRect(ctx, bx, y + 4, bw, 14, 7);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.fill();
    if (t.pct != null) {
      const w = Math.max(8, (bw * t.pct) / 99);
      roundRect(ctx, bx, y + 4, w, 14, 7);
      ctx.fillStyle = savantColor(t.pct);
      ctx.fill();
    }
    // badge circle
    const cx = W - 74;
    const cy = y + 11;
    ctx.beginPath();
    ctx.arc(cx, cy, 17, 0, Math.PI * 2);
    ctx.fillStyle = t.pct != null ? savantColor(t.pct) : 'rgba(71, 85, 105, 0.5)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 14px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(t.pct != null ? String(t.pct) : '—', cx, cy + 5);
    ctx.textAlign = 'left';
    y += 46;
  });

  // Highlights
  y += 10;
  if (payload.timeSplitTag) {
    ctx.fillStyle = '#93c5fd';
    ctx.font = '800 14px sans-serif';
    ctx.fillText(`시간대 유형 · ${payload.timeSplitTag}`, 46, y + 12);
  }
  let hx = 46;
  const hy = y + 26;
  ctx.font = '800 13px sans-serif';
  payload.highlights.slice(0, 3).forEach((h) => {
    const tw = ctx.measureText(h).width + 26;
    if (hx + tw > W - 46) return;
    roundRect(ctx, hx, hy, tw, 30, 15);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#fde68a';
    ctx.fillText(h, hx + 13, hy + 20);
    hx += tw + 8;
  });

  const scopeLabel = payload.scopeLabel || `${payload.seasonLabel} (정규리그 기준)`;
  drawFooter(ctx, W, H, '2026 시즌 공식 기록(몰수·기권 제외) + 박스스코어 · 리그 내 백분위 0~99', scopeLabel);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    fileName: `wonju-gg-2026-wrapped-${payload.name}.png`,
    title: `${payload.name} 2026 Wrapped`,
    subtitle: `${payload.team} · ${payload.seasonLabel}`,
    width: W,
    height: H,
    scopeLabel,
  };
}

export function renderMatchupPreviewCard(payload: MatchupPreviewCardPayload): GeneratedShareCard | null {
  const W = 900;
  const H = 560;
  const created = createCanvas(W, H);
  if (!created) return null;
  const { canvas, ctx } = created;

  drawBackdrop(ctx, W, H, '#5383e8');

  ctx.fillStyle = '#7dd3fc';
  ctx.font = '800 14px sans-serif';
  ctx.fillText(`WONJU.GG · 주말 매치업 프리뷰 (${payload.seasonLabel})`, 46, 58);

  // Team headers
  ctx.fillStyle = '#60a5fa';
  ctx.font = '700 13px sans-serif';
  ctx.fillText(drawDivisionLabel(payload.leagueA), 46, 100);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 30px sans-serif';
  ctx.fillText(fitText(ctx, payload.teamA, 340), 46, 134);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f59e0b';
  ctx.font = '900 22px sans-serif';
  ctx.fillText('VS', W / 2, 128);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#fda4af';
  ctx.font = '700 13px sans-serif';
  ctx.fillText(drawDivisionLabel(payload.leagueB), W - 46, 100);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 30px sans-serif';
  ctx.fillText(fitText(ctx, payload.teamB, 340), W - 46, 134);
  ctx.textAlign = 'left';

  // Elo Probability Bar
  const probA = payload.winProbA ?? 50;
  const probB = payload.winProbB ?? 50;
  roundRect(ctx, 46, 158, W - 92, 62, 14);
  ctx.fillStyle = 'rgba(8, 12, 20, 0.86)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#7dd3fc';
  ctx.font = '800 14px monospace';
  ctx.fillText(`예상 승률 ${probA}%${payload.eloA != null ? ` (Elo ${Math.round(payload.eloA)})` : ''}`, 64, 183);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#fda4af';
  ctx.fillText(`${payload.eloB != null ? `(Elo ${Math.round(payload.eloB)}) ` : ''}${probB}%`, W - 64, 183);
  ctx.textAlign = 'left';

  const barX = 64;
  const barY = 195;
  const barW = W - 128;
  const wA = Math.max(24, Math.min(barW - 24, (barW * probA) / 100));
  roundRect(ctx, barX, barY, barW, 12, 6);
  ctx.fillStyle = '#f43f5e';
  ctx.fill();
  roundRect(ctx, barX, barY, wA, 12, 6);
  ctx.fillStyle = '#38bdf8';
  ctx.fill();

  // Comparison Rows
  const rows = [
    {
      label: '팀 OPS',
      a: payload.opsA != null ? payload.opsA.toFixed(3) : '—',
      b: payload.opsB != null ? payload.opsB.toFixed(3) : '—',
    },
    {
      label: `팀 ERA(${payload.eraBasis}이닝)`,
      a: payload.eraA != null ? payload.eraA.toFixed(2) : '—',
      b: payload.eraB != null ? payload.eraB.toFixed(2) : '—',
    },
    {
      label: '전력 보정 SRS',
      a: payload.srsA != null ? (payload.srsA >= 0 ? `+${payload.srsA.toFixed(1)}` : payload.srsA.toFixed(1)) : '—',
      b: payload.srsB != null ? (payload.srsB >= 0 ? `+${payload.srsB.toFixed(1)}` : payload.srsB.toFixed(1)) : '—',
    },
  ];

  rows.forEach((r, idx) => {
    const ry = 238 + idx * 46;
    roundRect(ctx, 46, ry, W - 92, 38, 10);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 18px monospace';
    ctx.fillText(r.a, 70, ry + 25);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 13px sans-serif';
    ctx.fillText(r.label, W / 2, ry + 24);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 18px monospace';
    ctx.fillText(r.b, W - 70, ry + 25);
    ctx.textAlign = 'left';
  });

  // Key Players & Stadium
  roundRect(ctx, 46, 386, (W - 104) / 2, 100, 14);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
  ctx.stroke();
  ctx.fillStyle = '#7dd3fc';
  ctx.font = '800 13px sans-serif';
  ctx.fillText(`${payload.teamA} 키 플레이어`, 64, 412);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 14px sans-serif';
  ctx.fillText(fitText(ctx, `타자 · ${payload.keyBatterA || '—'}`, 355), 64, 440);
  ctx.fillText(fitText(ctx, `투수 · ${payload.keyPitcherA || '—'}`, 355), 64, 466);

  const rx = 46 + (W - 104) / 2 + 12;
  roundRect(ctx, rx, 386, (W - 104) / 2, 100, 14);
  ctx.fillStyle = 'rgba(244, 63, 94, 0.08)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(244, 63, 94, 0.25)';
  ctx.stroke();
  ctx.fillStyle = '#fda4af';
  ctx.font = '800 13px sans-serif';
  ctx.fillText(`${payload.teamB} 키 플레이어`, rx + 18, 412);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 14px sans-serif';
  ctx.fillText(fitText(ctx, `타자 · ${payload.keyBatterB || '—'}`, 355), rx + 18, 440);
  ctx.fillText(fitText(ctx, `투수 · ${payload.keyPitcherB || '—'}`, 355), rx + 18, 466);

  if (payload.stadiumNote) {
    ctx.fillStyle = '#fbbf24';
    ctx.font = '700 13px sans-serif';
    ctx.fillText(fitText(ctx, `경기 환경 · ${payload.stadiumNote}`, W - 92), 46, H - 56);
  }

  drawFooter(ctx, W, H, '2008~2026 원주 Elo · 박스스코어 기반 매치업 요약 (null 지표 — 처리)');

  return {
    dataUrl: canvas.toDataURL('image/png'),
    fileName: `wonju-matchup-${payload.teamA}-vs-${payload.teamB}.png`,
    title: `${payload.teamA} vs ${payload.teamB} 프리뷰 카드`,
    subtitle: `${payload.seasonLabel} · 단톡방 공유용`,
    width: W,
    height: H,
  };
}

export function renderLineupShareCard(payload: LineupShareCardPayload): GeneratedShareCard | null {
  // 4:5 mobile portrait ratio (760 x 950) ideal for KakaoTalk notice
  const W = 760;
  const H = 950;
  const created = createCanvas(W, H);
  if (!created) return null;
  const { canvas, ctx } = created;

  drawBackdrop(ctx, W, H, '#f59e0b');

  // Top Header
  ctx.fillStyle = '#fbbf24';
  ctx.font = '800 14px sans-serif';
  ctx.fillText(`WONJU.GG · 7이닝 Markov 선발 오더표`, 44, 56);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 34px sans-serif';
  ctx.fillText(fitText(ctx, payload.team, W - 240), 44, 102);

  // League badge
  const divLabel = drawDivisionLabel(payload.league);
  ctx.font = '700 13px sans-serif';
  const divW = Math.max(96, ctx.measureText(divLabel).width + 24);
  roundRect(ctx, W - 44 - divW, 44, divW, 28, 14);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.fill();
  ctx.fillStyle = '#7dd3fc';
  ctx.textAlign = 'center';
  ctx.fillText(divLabel, W - 44 - divW / 2, 63);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 14px sans-serif';
  ctx.fillText(`${payload.seasonLabel} · ${payload.statWindowLabel} · ${payload.slotCount}인 타순`, 44, 130);

  // Expected runs box
  roundRect(ctx, 44, 148, W - 88, 66, 14);
  ctx.fillStyle = 'rgba(8, 12, 20, 0.9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 13px sans-serif';
  ctx.fillText('7이닝 기대 득점 (24상태 Markov)', 64, 173);
  ctx.fillStyle = '#fde68a';
  ctx.font = '900 22px monospace';
  const runsTxt =
    payload.bestRuns != null
      ? `예상 ${payload.bestRuns.toFixed(2)}점${
          payload.baselineRuns != null ? ` (기본 대비 ${(payload.bestRuns - payload.baselineRuns >= 0 ? '+' : '')}${(payload.bestRuns - payload.baselineRuns).toFixed(2)})` : ''
        }`
      : '현재 구성 타순';
  ctx.fillText(runsTxt, 64, 201);

  // Lineup Rows
  const rows = payload.rows.slice(0, 10);
  const hasMound = Boolean(payload.starterPitcher || payload.reliefPitcher);
  const startY = 226;
  const maxRowsBottom = hasMound ? 812 : 888;
  const gap = 4;
  const rowH = Math.min(58, Math.floor((maxRowsBottom - startY - (rows.length - 1) * gap) / Math.max(1, rows.length)));

  rows.forEach((row, idx) => {
    const ry = startY + idx * (rowH + gap);
    const tierCol = TIER_CARD_COLORS[row.tier] || TIER_CARD_COLORS.UNRANKED;

    roundRect(ctx, 44, ry, W - 88, rowH, 11);
    ctx.fillStyle = idx < 5 ? 'rgba(30, 41, 59, 0.78)' : 'rgba(15, 23, 42, 0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Order circle
    const boxSize = Math.min(34, rowH - 14);
    const boxY = ry + Math.round((rowH - boxSize) / 2);
    roundRect(ctx, 56, boxY, boxSize, boxSize, 9);
    ctx.fillStyle = idx < 5 ? 'rgba(251, 191, 36, 0.18)' : 'rgba(56, 189, 248, 0.14)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = idx < 5 ? '#fcd34d' : '#7dd3fc';
    ctx.font = '900 16px monospace';
    ctx.fillText(String(row.order), 56 + boxSize / 2, boxY + boxSize * 0.68);
    ctx.textAlign = 'left';

    // Optional position pill
    let nameX = 102;
    if (row.posLabel) {
      const posW = 42;
      roundRect(ctx, 100, boxY + 2, posW, boxSize - 4, 7);
      ctx.fillStyle = row.posLabel === '지명' ? 'rgba(168, 85, 247, 0.22)' : 'rgba(16, 185, 129, 0.18)';
      ctx.fill();
      ctx.strokeStyle = row.posLabel === '지명' ? 'rgba(192, 132, 252, 0.45)' : 'rgba(52, 211, 153, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = row.posLabel === '지명' ? '#e9d5ff' : '#6ee7b7';
      ctx.font = '800 12px sans-serif';
      ctx.fillText(row.posLabel, 100 + posW / 2, boxY + boxSize * 0.66);
      ctx.textAlign = 'left';
      nameX = 150;
    }

    // Name + back number
    const numTxt = row.backNumber != null ? ` #${row.backNumber}` : '';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 17px sans-serif';
    ctx.fillText(fitText(ctx, `${row.name}${numTxt}`, 215), nameX, ry + Math.round(rowH * 0.48));

    // Tier pill + PA/HR subline
    const subY = ry + Math.round(rowH * 0.82);
    roundRect(ctx, nameX, subY - 12, 40, 16, 5);
    ctx.fillStyle = tierCol.badge;
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = tierCol.text;
    ctx.font = '900 10px sans-serif';
    ctx.fillText(row.tier === 'UNRANKED' ? '미달' : row.tier, nameX + 20, subY);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 11px sans-serif';
    ctx.fillText(fitText(ctx, `${row.pa}타석${row.hrNote ? ` · ${row.hrNote}` : ''}`, 230), nameX + 46, subY);

    // Stats on right
    const statY = ry + Math.round(rowH * 0.60);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px monospace';
    ctx.fillText(`AVG ${row.avg || '—'}`, W - 172, statY);
    ctx.fillStyle = '#fcd34d';
    ctx.font = '900 17px monospace';
    ctx.fillText(`OPS ${row.ops || '—'}`, W - 58, statY);
    ctx.textAlign = 'left';
  });

  // Mound Box (Starter + Middle Reliever)
  if (hasMound) {
    const my = 824;
    const mh = 66;
    const halfW = (W - 88 - 12) / 2;

    const drawPitBox = (x: number, roleLabel: string, roleColor: string, p: LineupPitcherSlot | null | undefined) => {
      roundRect(ctx, x, my, halfW, mh, 12);
      ctx.fillStyle = 'rgba(8, 12, 20, 0.9)';
      ctx.fill();
      ctx.strokeStyle = p ? roleColor : 'rgba(148, 163, 184, 0.18)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = roleColor;
      ctx.font = '800 12px sans-serif';
      ctx.fillText(roleLabel, x + 14, my + 22);

      if (p) {
        const numTxt = p.backNumber != null ? ` #${p.backNumber}` : '';
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 16px sans-serif';
        ctx.fillText(fitText(ctx, `${p.name}${numTxt}`, 150), x + 14, my + 46);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '700 12px monospace';
        ctx.fillText(fitText(ctx, p.info, halfW - 155), x + halfW - 14, my + 45);
        ctx.textAlign = 'left';
      } else {
        ctx.fillStyle = '#64748b';
        ctx.font = '600 13px sans-serif';
        ctx.fillText('미배정', x + 14, my + 46);
      }
    };

    drawPitBox(44, '선발 투수 (SP)', '#38bdf8', payload.starterPitcher);
    drawPitBox(44 + halfW + 12, '중간 계투 (RP)', '#34d399', payload.reliefPitcher);
  }

  drawFooter(ctx, W, H, '원주시 사회인야구 단톡방 공지용 · 4:5 모바일 최적화');

  return {
    dataUrl: canvas.toDataURL('image/png'),
    fileName: `wonju-lineup-${payload.team}-${payload.slotCount}.png`,
    title: `${payload.team} ${payload.slotCount}인 선발 오더 카드`,
    subtitle: `${divLabel} · ${payload.seasonLabel}`,
    width: W,
    height: H,
  };
}

export function renderDuelShareCard(payload: DuelCardPayload): GeneratedShareCard | null {
  const W = 900;
  const H = 540;
  const created = createCanvas(W, H);
  if (!created) return null;
  const { canvas, ctx } = created;

  if (payload.mode === 'SAME_ROLE') {
    drawBackdrop(ctx, W, H, '#818cf8');

    ctx.fillStyle = '#a5b4fc';
    ctx.font = '800 14px sans-serif';
    ctx.fillText(
      `WONJU.GG · 베이지안 1:1 결투 카드 (${payload.role === 'BATTER' ? '타자' : '투수'} · ${payload.periodLabel})`,
      46,
      58
    );

    // BF pill
    ctx.font = '700 12px sans-serif';
    const bfW = Math.max(120, ctx.measureText(payload.bfLabel).width + 24);
    roundRect(ctx, W - 46 - bfW, 38, bfW, 26, 13);
    ctx.fillStyle = 'rgba(129, 140, 248, 0.18)';
    ctx.fill();
    ctx.fillStyle = '#c7d2fe';
    ctx.textAlign = 'center';
    ctx.fillText(payload.bfLabel, W - 46 - bfW / 2, 55);
    ctx.textAlign = 'left';

    // Player A & B Header
    ctx.fillStyle = '#60a5fa';
    ctx.font = '700 13px sans-serif';
    ctx.fillText(`${payload.teamA} · ${drawDivisionLabel(payload.leagueA)} · ${payload.sampleA}`, 46, 98);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 32px sans-serif';
    ctx.fillText(fitText(ctx, payload.nameA, 320), 46, 134);
    ctx.fillStyle = '#93c5fd';
    ctx.font = '900 22px monospace';
    ctx.fillText(`${payload.metricLabel} ${payload.valA}`, 46, 162);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#fbbf24';
    ctx.font = '900 20px sans-serif';
    ctx.fillText('VS', W / 2, 128);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#fda4af';
    ctx.font = '700 13px sans-serif';
    ctx.fillText(`${payload.teamB} · ${drawDivisionLabel(payload.leagueB)} · ${payload.sampleB}`, W - 46, 98);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 32px sans-serif';
    ctx.fillText(fitText(ctx, payload.nameB, 320), W - 46, 134);
    ctx.fillStyle = '#fda4af';
    ctx.font = '900 22px monospace';
    ctx.fillText(`${payload.metricLabel} ${payload.valB}`, W - 46, 162);
    ctx.textAlign = 'left';

    // ROPE 3-segment bar
    const pA = Math.round(payload.pAGtB * 100);
    const pR = Math.round(payload.pRope * 100);
    const pB = Math.max(0, 100 - pA - pR);

    roundRect(ctx, 46, 184, W - 92, 66, 14);
    ctx.fillStyle = 'rgba(8, 12, 20, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.stroke();

    ctx.fillStyle = '#7dd3fc';
    ctx.font = '800 13px sans-serif';
    ctx.fillText(`${payload.nameA} 우세 ${pA}%`, 64, 208);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`사실상 동급(ROPE) ${pR}%`, W / 2, 208);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#fda4af';
    ctx.fillText(`${payload.nameB} 우세 ${pB}%`, W - 64, 208);
    ctx.textAlign = 'left';

    const bx = 64;
    const by = 220;
    const bw = W - 128;
    const wA = (bw * pA) / 100;
    const wR = (bw * pR) / 100;
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(bx, by, wA, 14);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(bx + wA, by, wR, 14);
    ctx.fillStyle = '#f43f5e';
    ctx.fillRect(bx + wA + wR, by, Math.max(0, bw - wA - wR), 14);

    // Sub metrics
    payload.subMetrics.slice(0, 4).forEach((m, idx) => {
      const ry = 268 + idx * 52;
      roundRect(ctx, 46, ry, W - 92, 42, 10);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fill();
      ctx.fillStyle = m.winner === 'A' ? '#7dd3fc' : '#cbd5e1';
      ctx.font = '900 19px monospace';
      ctx.fillText(m.a || '—', 70, ry + 27);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 13px sans-serif';
      ctx.fillText(m.label, W / 2, ry + 26);
      ctx.textAlign = 'right';
      ctx.fillStyle = m.winner === 'B' ? '#fda4af' : '#cbd5e1';
      ctx.font = '900 19px monospace';
      ctx.fillText(m.b || '—', W - 70, ry + 27);
      ctx.textAlign = 'left';
    });

    drawFooter(ctx, W, H, 'Beta-Binomial / Gamma-Poisson 사후 확률 & ROPE 판정');
    return {
      dataUrl: canvas.toDataURL('image/png'),
      fileName: `wonju-duel-${payload.nameA}-vs-${payload.nameB}.png`,
      title: `${payload.nameA} vs ${payload.nameB} 결투 카드`,
      subtitle: `${payload.periodLabel} · ${payload.metricLabel}`,
      width: W,
      height: H,
    };
  }

  // CROSS MATCHUP (Tango Odds-Ratio)
  drawBackdrop(ctx, W, H, '#f59e0b');
  ctx.fillStyle = '#fbbf24';
  ctx.font = '800 14px sans-serif';
  ctx.fillText(`WONJU.GG · 가상 투타 맞대결 카드 (${payload.periodLabel})`, 46, 58);

  ctx.fillStyle = '#60a5fa';
  ctx.font = '700 13px sans-serif';
  ctx.fillText(`타자 · ${payload.batterTeam} · ${drawDivisionLabel(payload.batterLeague)} · ${payload.batterSample}`, 46, 98);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 32px sans-serif';
  ctx.fillText(fitText(ctx, payload.batterName, 340), 46, 134);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#fbbf24';
  ctx.font = '900 20px sans-serif';
  ctx.fillText('VS', W / 2, 128);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#fda4af';
  ctx.font = '700 13px sans-serif';
  ctx.fillText(`투수 · ${payload.pitcherTeam} · ${drawDivisionLabel(payload.pitcherLeague)} · ${payload.pitcherSample}`, W - 46, 98);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 32px sans-serif';
  ctx.fillText(fitText(ctx, payload.pitcherName, 340), W - 46, 134);
  ctx.textAlign = 'left';

  // On-base vs Out bar
  roundRect(ctx, 46, 162, W - 92, 66, 14);
  ctx.fillStyle = 'rgba(8, 12, 20, 0.88)';
  ctx.fill();
  ctx.fillStyle = '#6ee7b7';
  ctx.font = '800 15px sans-serif';
  ctx.fillText(`${payload.batterName} 출루 확률 ${payload.onBasePct}%`, 64, 188);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#fda4af';
  ctx.fillText(`${payload.pitcherName} 아웃 처리 ${payload.outPct}%`, W - 64, 188);
  ctx.textAlign = 'left';

  const wOn = ((W - 128) * payload.onBasePct) / 100;
  ctx.fillStyle = '#10b981';
  ctx.fillRect(64, 202, wOn, 14);
  ctx.fillStyle = '#f43f5e';
  ctx.fillRect(64 + wOn, 202, Math.max(0, W - 128 - wOn), 14);

  // 100-PA Boxes
  const boxes = [
    { label: '예상 타율', value: payload.projAvg || '—', color: '#ffffff' },
    { label: '예상 출루율', value: payload.projObp || '—', color: '#6ee7b7' },
    { label: '예상 장타율', value: payload.projSlg || '—', color: '#7dd3fc' },
    { label: '예상 OPS', value: payload.projOps || '—', color: '#fde68a' },
  ];
  const bw = (W - 92 - 36) / 4;
  boxes.forEach((b, idx) => {
    const x = 46 + idx * (bw + 12);
    roundRect(ctx, x, 250, bw, 126, 14);
    ctx.fillStyle = 'rgba(8, 12, 20, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.stroke();
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 14px sans-serif';
    ctx.fillText(b.label, x + 18, 286);
    ctx.fillStyle = b.color;
    ctx.font = '900 32px monospace';
    ctx.fillText(b.value, x + 18, 342);
  });

  // PA event summary
  roundRect(ctx, 46, 396, W - 92, 68, 14);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
  ctx.fill();
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 15px sans-serif';
  ctx.fillText(
    `1타석 기대 확률 · 홈런 ${payload.hrPct}  |  볼넷·사구 ${payload.bbPct}  |  삼진 ${payload.soPct}`,
    66,
    436
  );

  drawFooter(ctx, W, H, 'Tango Odds-Ratio × Dirichlet Monte Carlo 2,000회 기반 100타석 예상');

  return {
    dataUrl: canvas.toDataURL('image/png'),
    fileName: `wonju-matchup-${payload.batterName}-vs-${payload.pitcherName}.png`,
    title: `${payload.batterName} vs ${payload.pitcherName} 투타 맞대결 카드`,
    subtitle: `${payload.periodLabel} · 100타석 가상 시뮬레이션`,
    width: W,
    height: H,
  };
}

export function triggerCardFileDownload(card: GeneratedShareCard): boolean {
  if (typeof document === 'undefined') return false;
  const a = document.createElement('a');
  a.href = card.dataUrl;
  a.download = card.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}

export async function copyCardImageToClipboard(card: GeneratedShareCard): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return false;
  }
  try {
    const res = await fetch(card.dataUrl);
    const blob = await res.blob();
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
    return true;
  } catch {
    return false;
  }
}

export async function shareCardImageNative(card: GeneratedShareCard): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.share) return false;
  try {
    const res = await fetch(card.dataUrl);
    const blob = await res.blob();
    const file = new File([blob], card.fileName, { type: 'image/png' });
    if (navigator.canShare && !navigator.canShare({ files: [file] })) return false;
    await navigator.share({
      files: [file],
      title: card.title,
      text: `${card.title} (${card.subtitle})`,
    });
    return true;
  } catch {
    return false;
  }
}

