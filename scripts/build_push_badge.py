#!/usr/bin/env python3
"""안드로이드 상태바 Web Push `badge` 아이콘(public/icons/badge-96.png) 생성기.

안드로이드/Chrome 은 Web Push 의 `badge` 이미지를 알파 마스크(단색 실루엣)로 렌더링한다.
불투명 정사각형 아이콘을 주면 상태바에 꽉 찬 흰 네모가 뜨므로,
  · 배경 완전 투명(alpha=0)
  · 중앙에 흰색 야구공 실루엣(alpha=255)
  · 실밥(솔기·스티치)은 투명하게 뚫은 구멍
인 96×96 PNG 를 만든다. 모티프는 public/favicon.svg 의 WONJU.GG 야구공과 같은 기하다.

실행: python3 scripts/build_push_badge.py
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 96          # 최종 아이콘 크기(px)
SS = 4             # 슈퍼샘플링 배율(안티앨리어싱)
CANVAS = SIZE * SS

# favicon.svg (viewBox 64) 기하 → 96 캔버스 중앙 정렬 · 공을 크게(r=40/96) 키워 상태바에서도 선명하게
SRC_CENTER = 32.0
SCALE = 40.0 / 21.0  # favicon 공 반지름 21 → 96 캔버스 반지름 40


def to_canvas(x: float, y: float) -> tuple[float, float]:
    """favicon 64 좌표 → 96 캔버스 좌표."""
    return (
        (48.0 + (x - SRC_CENTER) * SCALE) * SS,
        (48.0 + (y - SRC_CENTER) * SCALE) * SS,
    )


def cubic_points(p0, p1, p2, p3, steps: int = 64):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        mt = 1 - t
        x = mt**3 * p0[0] + 3 * mt**2 * t * p1[0] + 3 * mt * t**2 * p2[0] + t**3 * p3[0]
        y = mt**3 * p0[1] + 3 * mt**2 * t * p1[1] + 3 * mt * t**2 * p2[1] + t**3 * p3[1]
        pts.append((x, y))
    return pts


def draw_stroke(draw: ImageDraw.ImageDraw, pts, width: float):
    """둥근 끝·이음의 두꺼운 실밥 선."""
    draw.line(pts, fill=0, width=int(round(width)), joint="curve")
    r = width / 2.0
    for px, py in (pts[0], pts[-1]):
        draw.ellipse((px - r, py - r, px + r, py + r), fill=0)


def build(out_path: Path) -> None:
    mask = Image.new("L", (CANVAS, CANVAS), 0)  # 0 = 투명
    draw = ImageDraw.Draw(mask)

    # 야구공 원(흰색 실루엣)
    cx, cy = to_canvas(SRC_CENTER, SRC_CENTER)
    r = 21.0 * SCALE * SS
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)

    # favicon 과 같은 두 솔기 곡선 — 알파를 뚫어 투명 구멍으로
    seam_w = 4.2 * SS
    left = cubic_points((18.5, 17.5), (25.7, 25.9), (25.7, 38.1), (18.5, 46.5))
    right = cubic_points((45.5, 17.5), (38.3, 25.9), (38.3, 38.1), (45.5, 46.5))
    draw_stroke(draw, [to_canvas(x, y) for x, y in left], seam_w)
    draw_stroke(draw, [to_canvas(x, y) for x, y in right], seam_w)

    # 실밥 스티치 6개 (favicon 모티프 그대로)
    stitch_w = 2.6 * SS
    stitches = [
        ((15.8, 24.5), (19.9, 26.1)),
        ((14.7, 32.0), (19.1, 32.2)),
        ((15.8, 39.5), (19.9, 37.9)),
        ((48.2, 24.5), (44.1, 26.1)),
        ((49.3, 32.0), (44.9, 32.2)),
        ((48.2, 39.5), (44.1, 37.9)),
    ]
    for a, b in stitches:
        draw_stroke(draw, [to_canvas(*a), to_canvas(*b)], stitch_w)

    alpha = mask.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    # RGB 는 전부 흰색(255) — 마스크 렌더링 시 가장자리 색 번짐 없음
    rgba = Image.new("RGBA", (SIZE, SIZE), (255, 255, 255, 0))
    rgba.putalpha(alpha)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    rgba.save(out_path, format="PNG", optimize=True)
    print(f"saved {out_path} ({out_path.stat().st_size} bytes, {SIZE}x{SIZE} RGBA)")


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    build(root / "public" / "icons" / "badge-96.png")
