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
};

const TIER_CARD_COLORS: Record<string, { border: string; badge: string; text: string }> = {
  'S+': { border: '#f43f5e', badge: 'rgba(244,63,94,0.2)', text: '#fda4af' },
  S: { border: '#f59e0b', badge: 'rgba(245,158,11,0.2)', text: '#fcd34d' },
  'A+': { border: '#22d3ee', badge: 'rgba(34,211,238,0.2)', text: '#67e8f9' },
  A: { border: '#38bdf8', badge: 'rgba(56,189,248,0.2)', text: '#7dd3fc' },
  'B+': { border: '#10b981', badge: 'rgba(16,185,129,0.2)', text: '#6ee7b7' },
  B: { border: '#14b8a6', badge: 'rgba(20,184,166,0.2)', text: '#5eead4' },
  C: { border: '#64748b', badge: 'rgba(100,116,139,0.2)', text: '#cbd5e1' },
  UNRANKED: { border: '#475569', badge: 'rgba(71,85,105,0.25)', text: '#94a3b8' }
};

export function downloadProfileShareCard(payload: ShareCardPayload): boolean {
  if (typeof document === 'undefined') return false;
  const W = 900;
  const H = 500;
  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.scale(dpr, dpr);

  const palette = TIER_CARD_COLORS[payload.tier] || TIER_CARD_COLORS.UNRANKED;

  const roundRect = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  // Background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#080c14');
  bg.addColorStop(0.6, '#0f172a');
  bg.addColorStop(1, '#111827');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Outer card frame
  roundRect(22, 22, W - 44, H - 44, 24);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = palette.border;
  ctx.stroke();

  // Header
  ctx.fillStyle = '#38bdf8';
  ctx.font = '800 15px sans-serif';
  ctx.fillText('WONJU.GG · 원주시 사회인야구 기록 포털', 52, 68);

  // Period Pill
  ctx.font = '700 14px sans-serif';
  const periodW = Math.max(110, ctx.measureText(payload.periodLabel).width + 28);
  roundRect(W - 52 - periodW, 46, periodW, 30, 15);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.fill();
  ctx.fillStyle = '#7dd3fc';
  ctx.textAlign = 'center';
  ctx.fillText(payload.periodLabel, W - 52 - periodW / 2, 66);
  ctx.textAlign = 'left';

  // Tier Badge Box (right)
  roundRect(W - 245, 102, 193, 128, 18);
  ctx.fillStyle = palette.badge;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = palette.border;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = palette.text;
  ctx.font = '900 44px sans-serif';
  ctx.fillText(payload.tier === 'UNRANKED' ? '미달' : payload.tier, W - 148, 156);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 18px monospace';
  ctx.fillText(
    payload.tier === 'UNRANKED' ? '표본 수집중' : `W-Score ${payload.wScore.toFixed(1)}점`,
    W - 148,
    188
  );
  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 14px monospace';
  ctx.fillText(
    payload.tier === 'UNRANKED' ? '공식 규정 미만' : `20-80 스카우팅 ${payload.scout2080}/80`,
    W - 148,
    212
  );
  ctx.textAlign = 'left';

  // Player Name & Metadata
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 46px sans-serif';
  const numStr = payload.backNumber != null ? ` #${payload.backNumber}` : '';
  ctx.fillText(`${payload.name}${numStr}`, 52, 152);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 19px sans-serif';
  ctx.fillText(`${payload.team}  ·  ${payload.league}`, 52, 188);

  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 16px sans-serif';
  ctx.fillText(`${payload.type === 'BATTER' ? '타자' : '투수'} · ${payload.archetype}`, 52, 220);

  // 4 Metric Boxes
  const metrics = payload.metrics.slice(0, 4);
  const boxW = (W - 104 - 36) / 4;
  metrics.forEach((m, i) => {
    const bx = 52 + i * (boxW + 12);
    const by = 264;
    roundRect(bx, by, boxW, 132, 16);
    ctx.fillStyle = 'rgba(8, 12, 20, 0.85)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 15px sans-serif';
    ctx.fillText(m.label, bx + 18, by + 40);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 32px monospace';
    ctx.fillText(m.value, bx + 18, by + 94);
  });

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = '600 13px sans-serif';
  ctx.fillText('WBSA 2008~2026 원주시 사회인야구 · 원주 전용 W-Score 100 기준', 52, H - 46);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 13px monospace';
  ctx.fillText('wonju-gg.github.io', W - 52, H - 46);
  ctx.textAlign = 'left';

  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = `wonju-gg-${payload.name}-${payload.periodLabel.replace(/\s+/g, '')}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}
