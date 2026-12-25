/**
 * 공용 Canvas 2D 유틸 — 공유 카드(shareCard) · 오더지 PNG(lineupBoardExport) 가 함께 사용한다.
 */

/** 둥근 사각형 경로를 그린다 (fill/stroke 는 호출부에서). */
export function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** 폭이 넘치면 끝을 말줄임(…) 처리한 문자열을 돌려준다. */
export function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
): string {
  const str = String(text ?? "");
  if (ctx.measureText(str).width <= maxW) return str;
  let out = str;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}
