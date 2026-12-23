import { FIELD_POS_META, type FieldPosCode, type GroundSlotKey } from './components/FieldLineupBoard';

export interface LineupExportRow {
  order: number;
  name: string;
  code: FieldPosCode;
}

export interface LineupBoardExportPayload {
  team: string;
  yearLabel: string;
  leagueLabel?: string;
  rows: LineupExportRow[];
  positions: Partial<Record<FieldPosCode, string>>;
  starterName?: string | null;
  reliefName?: string | null;
}

export const LINEUP_POS_CODE: Record<FieldPosCode, string> = {
  P: 'P',
  C: 'C',
  '1B': '1B',
  '2B': '2B',
  '3B': '3B',
  SS: 'SS',
  LF: 'LF',
  CF: 'CF',
  RF: 'RF',
  DH: 'DH'
};

const POS_DRAW_ORDER: FieldPosCode[] = ['CF', 'LF', 'RF', 'SS', '2B', '3B', '1B', 'P', 'C', 'DH'];

/** 카톡 단톡방 공유용 텍스트 */
export function buildLineupShareText(p: LineupBoardExportPayload): string {
  const lines = [`[${p.team} ${p.yearLabel} 선발 오더]`];
  for (const r of p.rows) {
    lines.push(`${r.order}. ${LINEUP_POS_CODE[r.code] || 'DH'} ${r.name}`);
  }
  if (p.starterName) lines.push(`선발 투수: ${p.starterName}`);
  return lines.join('\n');
}

export function lineupPngFileName(team: string): string {
  const safe = String(team || 'team')
    .trim()
    .replace(/[\\/:*?"<>|\\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'team';
  return `wonju-lineup-${safe}.png`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  const str = String(text || '');
  if (ctx.measureText(str).width <= maxW) return str;
  let t = str;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

const FONT = '"Noto Sans KR", "Noto Sans CJK KR", "Apple SD Gothic Neo", "Malgun Gothic", "Nanum Gothic", sans-serif';

function leagueShort(league?: string): string {
  const raw = String(league || '');
  if (raw.includes('영서')) return '영서리그';
  if (raw.includes('북원')) return '북원리그';
  return '';
}

/** 그라운드 수비 배치 + 번호 타순 + 팀명/연도를 담은 한 장 PNG 캔버스 */
export function renderLineupBoardCanvas(p: LineupBoardExportPayload): HTMLCanvasElement | null {
  const W = 1000;
  const H = 1280;
  let canvas: HTMLCanvasElement;
  try {
    canvas = document.createElement('canvas');
  } catch {
    return null;
  }
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // 배경
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0b1220');
  bg.addColorStop(1, '#0f1c2f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, 0, W, 8);

  // 헤더
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#fbbf24';
  ctx.font = `800 20px ${FONT}`;
  ctx.fillText('WONJU.GG · 선발 오더지', 48, 62);

  ctx.fillStyle = '#ffffff';
  ctx.font = `900 48px ${FONT}`;
  ctx.fillText(fitText(ctx, p.team, W - 360), 48, 122);

  const badgeText = `${p.yearLabel}${leagueShort(p.leagueLabel) ? ` · ${leagueShort(p.leagueLabel)}` : ''}`;
  ctx.font = `800 20px ${FONT}`;
  const badgeW = Math.max(120, ctx.measureText(badgeText).width + 40);
  roundRect(ctx, W - 48 - badgeW, 86, badgeW, 44, 22);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#7dd3fc';
  ctx.textAlign = 'center';
  ctx.fillText(badgeText, W - 48 - badgeW / 2, 115);
  ctx.textAlign = 'left';

  // 그라운드
  const fx = 48;
  const fy = 158;
  const fw = W - 96;
  const fh = 760;
  roundRect(ctx, fx, fy, fw, fh, 32);
  const grass = ctx.createRadialGradient(fx + fw / 2, fy + fh * 0.8, 20, fx + fw / 2, fy + fh / 2, fw * 0.72);
  grass.addColorStop(0, '#14532d');
  grass.addColorStop(0.65, '#0f3f24');
  grass.addColorStop(1, '#071a11');
  ctx.fillStyle = grass;
  ctx.fill();
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // SVG viewBox(400x330) 좌표를 그대로 스케일해 그린다
  const sx = (v: number) => fx + (v / 400) * fw;
  const sy = (v: number) => fy + (v / 330) * fh;

  ctx.save();
  ctx.beginPath();
  roundRect(ctx, fx, fy, fw, fh, 32);
  ctx.clip();

  // 외야 워닝 트랙
  ctx.beginPath();
  ctx.moveTo(sx(24), sy(248));
  ctx.quadraticCurveTo(sx(200), sy(-24), sx(376), sy(248));
  ctx.strokeStyle = 'rgba(217, 119, 6, 0.3)';
  ctx.lineWidth = 18;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(sx(28), sy(250));
  ctx.quadraticCurveTo(sx(200), sy(-16), sx(372), sy(250));
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 파울 라인
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sx(200), sy(264));
  ctx.lineTo(sx(32), sy(110));
  ctx.moveTo(sx(200), sy(264));
  ctx.lineTo(sx(368), sy(110));
  ctx.stroke();

  // 내야 흙 + 다이아몬드
  ctx.beginPath();
  ctx.moveTo(sx(98), sy(188));
  ctx.quadraticCurveTo(sx(200), sy(98), sx(302), sy(188));
  ctx.lineTo(sx(200), sy(266));
  ctx.closePath();
  ctx.fillStyle = 'rgba(146, 64, 14, 0.35)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(217, 119, 6, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(sx(200), sy(132));
  ctx.lineTo(sx(284), sy(196));
  ctx.lineTo(sx(200), sy(258));
  ctx.lineTo(sx(116), sy(196));
  ctx.closePath();
  ctx.fillStyle = 'rgba(16, 85, 48, 0.55)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 베이스 & 마운드
  ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
  for (const [bx, by] of [
    [200, 132],
    [284, 196],
    [116, 196]
  ] as const) {
    ctx.save();
    ctx.translate(sx(bx), sy(by));
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-7, -7, 14, 14);
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(sx(200), sy(195), 18, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(146, 64, 14, 0.6)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // 포지션 노드
  const drawNode = (code: GroundSlotKey, name: string, kind: 'batter' | 'pitcher' | 'relief' | 'dh') => {
    const meta = FIELD_POS_META[code];
    const cx = fx + (meta.xPct / 100) * fw;
    const cy = fy + (meta.yPct / 100) * fh;
    const w = 196;
    const h = 74;
    const palette =
      kind === 'pitcher'
        ? { fill: 'rgba(8, 47, 73, 0.96)', stroke: 'rgba(56, 189, 248, 0.8)', chipBg: 'rgba(56, 189, 248, 0.22)', chipFg: '#7dd3fc' }
        : kind === 'relief'
          ? { fill: 'rgba(6, 78, 59, 0.96)', stroke: 'rgba(52, 211, 153, 0.8)', chipBg: 'rgba(52, 211, 153, 0.22)', chipFg: '#6ee7b7' }
          : kind === 'dh'
            ? { fill: 'rgba(46, 16, 101, 0.95)', stroke: 'rgba(167, 139, 250, 0.75)', chipBg: 'rgba(167, 139, 250, 0.25)', chipFg: '#c4b5fd' }
            : { fill: 'rgba(17, 24, 39, 0.95)', stroke: 'rgba(251, 191, 36, 0.6)', chipBg: 'rgba(251, 191, 36, 0.22)', chipFg: '#fcd34d' };

    roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 18);
    ctx.fillStyle = palette.fill;
    ctx.fill();
    ctx.strokeStyle = palette.stroke;
    ctx.lineWidth = 2;
    ctx.stroke();

    // 포지션 코드 칩
    const codeTxt = code === 'RP' ? 'RP' : LINEUP_POS_CODE[code];
    ctx.font = `900 15px ${FONT}`;
    const cw = ctx.measureText(codeTxt).width + 18;
    roundRect(ctx, cx - w / 2 + 12, cy - h / 2 + 9, cw, 24, 7);
    ctx.fillStyle = palette.chipBg;
    ctx.fill();
    ctx.fillStyle = palette.chipFg;
    ctx.textAlign = 'left';
    ctx.fillText(codeTxt, cx - w / 2 + 21, cy - h / 2 + 27);

    // 선수 이름
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 24px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(fitText(ctx, name, w - 24), cx, cy + 24);
    ctx.textAlign = 'left';
  };

  const positions = p.positions || {};
  for (const code of POS_DRAW_ORDER) {
    if (code === 'P') {
      const name = p.starterName || positions.P;
      if (name) drawNode('P', name, 'pitcher');
      continue;
    }
    if (code === 'DH') {
      if (positions.DH) drawNode('DH', positions.DH, 'dh');
      continue;
    }
    const name = positions[code];
    if (name) drawNode(code, name, 'batter');
  }
  if (p.reliefName) drawNode('RP', p.reliefName, 'relief');

  // 번호 타순
  const listTop = fy + fh + 22;
  ctx.fillStyle = '#fbbf24';
  ctx.font = `800 22px ${FONT}`;
  ctx.fillText('선발 타순', 48, listTop + 24);
  ctx.fillStyle = '#64748b';
  ctx.font = `600 15px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(`${p.rows.length}인 타순`, W - 48, listTop + 24);
  ctx.textAlign = 'left';

  const rowsStart = listTop + 42;
  const rowH = 52;
  const colGap = 24;
  const colW = (W - 96 - colGap) / 2;
  const half = Math.ceil(p.rows.length / 2);
  p.rows.forEach((r, idx) => {
    const col = idx < half ? 0 : 1;
    const rowIdx = idx < half ? idx : idx - half;
    const x = 48 + col * (colW + colGap);
    const y = rowsStart + rowIdx * rowH;
    if (y + rowH > H - 30) return;

    roundRect(ctx, x, y, colW, rowH - 8, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.75)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#fbbf24';
    ctx.font = `900 22px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(String(r.order), x + 14, y + 30);

    const codeTxt = LINEUP_POS_CODE[r.code] || 'DH';
    ctx.font = `900 14px ${FONT}`;
    const cw = ctx.measureText(codeTxt).width + 16;
    roundRect(ctx, x + 44, y + 12, cw, 24, 7);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
    ctx.fill();
    ctx.fillStyle = '#fcd34d';
    ctx.fillText(codeTxt, x + 52, y + 30);

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 22px ${FONT}`;
    ctx.fillText(fitText(ctx, r.name, colW - 60 - cw - 16), x + 54 + cw + 8, y + 31);
  });

  // 푸터
  ctx.fillStyle = '#64748b';
  ctx.font = `600 15px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText('원주시 사회인야구 · WONJU.GG', 48, H - 22);
  ctx.textAlign = 'right';
  ctx.fillText('두 선수를 차례로 탭해 오더지를 완성하세요', W - 48, H - 22);
  ctx.textAlign = 'left';

  return canvas;
}

/** PNG blob 생성 + 다운로드 (외부 패키지 없이 캔버스만 사용) */
export async function downloadLineupBoardPng(
  p: LineupBoardExportPayload
): Promise<{ filename: string; blob: Blob } | null> {
  const canvas = renderLineupBoardCanvas(p);
  if (!canvas) return null;
  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), 'image/png');
    } catch {
      resolve(null);
    }
  });
  if (!blob) return null;
  const filename = lineupPngFileName(p.team);
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch {
    return null;
  }
  return { filename, blob };
}
