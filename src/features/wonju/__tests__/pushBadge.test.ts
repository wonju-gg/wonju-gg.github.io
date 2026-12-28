import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

// 안드로이드/Chrome 은 Web Push `badge` 이미지를 알파 마스크(단색 실루엣)로 렌더링한다.
// 불투명 아이콘(icon-192.png)을 badge 로 주면 상태바에 흰 네모가 뜨므로
//   public/icons/badge-96.png = 96×96 RGBA · 배경 완전 투명(alpha 0) · 흰 야구공 실루엣(실밥은 투명 구멍)
// 을 실제 PNG 픽셀까지 디코드해 검증한다. (Vitest 작업 디렉터리 = 저장소 루트)

const PNG_PATH = 'public/icons/badge-96.png';
const SW_PATH = 'public/sw.js';
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

type DecodedPng = {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
  /** RGBA 픽셀 (width*height*4) */
  rgba: Uint8Array;
};

/** 8-bit RGBA · 비인터레이스 PNG 최소 디코더 (node:zlib inflate + scanline unfilter). */
function decodePng(buf: Buffer): DecodedPng {
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (buf[i] !== PNG_SIG[i]) throw new Error('PNG 시그니처 불일치');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat: Buffer[] = [];
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error(`지원하지 않는 PNG 형식: bitDepth=${bitDepth} colorType=${colorType} interlace=${interlace}`);
  }
  const bpp = 4;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(width * height * bpp);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[rowStart + x];
      const a = x >= bpp ? out[outStart + x - bpp] : 0; // 왼쪽
      const b = y > 0 ? out[outStart - stride + x] : 0; // 위
      const c = x >= bpp && y > 0 ? out[outStart - stride + x - bpp] : 0; // 왼쪽 위
      let recon: number;
      if (filter === 0) recon = value;
      else if (filter === 1) recon = value + a;
      else if (filter === 2) recon = value + b;
      else if (filter === 3) recon = value + ((a + b) >> 1);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        recon = value + pred;
      } else throw new Error(`알 수 없는 PNG 필터: ${filter}`);
      out[outStart + x] = recon & 0xff;
    }
  }
  return { width, height, bitDepth, colorType, interlace, rgba: out };
}

describe('Web Push 상태바 배지 (public/icons/badge-96.png · public/sw.js)', () => {
  const png = decodePng(readFileSync(PNG_PATH));
  const px = (x: number, y: number) => {
    const i = (y * png.width + x) * 4;
    return { r: png.rgba[i], g: png.rgba[i + 1], b: png.rgba[i + 2], a: png.rgba[i + 3] };
  };

  it('96×96 RGBA(알파 채널 포함) PNG 이다', () => {
    expect(png.width).toBe(96);
    expect(png.height).toBe(96);
    expect(png.bitDepth).toBe(8);
    expect(png.colorType).toBe(6); // 6 = truecolor + alpha
  });

  it('네 모서리가 완전 투명(alpha === 0) — 흰 네모 배경 없음', () => {
    const w = png.width - 1;
    const h = png.height - 1;
    for (const [x, y] of [
      [0, 0],
      [w, 0],
      [0, h],
      [w, h]
    ]) {
      expect(px(x, y).a).toBe(0);
    }
    // 가장자리 1px 테두리 전체가 투명(정사각형 채움 없음)
    let borderOpaque = 0;
    for (let i = 0; i < 96; i++) {
      for (const [x, y] of [
        [i, 0],
        [i, 95],
        [0, i],
        [95, i]
      ]) {
        if (px(x, y).a !== 0) borderOpaque++;
      }
    }
    expect(borderOpaque).toBe(0);
  });

  it('중앙에는 흰색 야구공 실루엣(alpha 255 · RGB 흰색)이 있다', () => {
    const center = px(48, 48);
    expect(center.a).toBe(255);
    expect(center.r).toBe(255);
    expect(center.g).toBe(255);
    expect(center.b).toBe(255);
    // 공 불투명 픽셀 수: 반지름 40 → π·40² ≈ 5027 (솔기·스티치 제외) 범위 안
    let opaque = 0;
    for (let i = 3; i < png.rgba.length; i += 4) if (png.rgba[i] > 200) opaque++;
    expect(opaque).toBeGreaterThan(4000);
    expect(opaque).toBeLessThan(5200);
  });

  it('실밥(솔기)은 투명 구멍 — 좌우 두 줄기(가로 중앙선 y=48 기준)', () => {
    const row = 48;
    const runs: [number, number][] = [];
    let start = -1;
    for (let x = 0; x < png.width; x++) {
      const cut = px(x, row).a < 64;
      if (cut && start < 0) start = x;
      if (!cut && start >= 0) {
        runs.push([start, x - 1]);
        start = -1;
      }
    }
    if (start >= 0) runs.push([start, png.width - 1]);
    // 공 내부(대략 x 20~76) 구간의 투명 띠는 정확히 2개(왼쪽·오른쪽 솔기)
    const innerCuts = runs.filter(([a, b]) => a > 20 && b < 76 && b - a >= 1);
    expect(innerCuts.length).toBe(2);
    const [leftSeam, rightSeam] = innerCuts;
    // 왼쪽 솔기는 공 중심(48) 왼쪽 · 오른쪽 솔기는 오른쪽 (대칭)
    expect(leftSeam[0]).toBeLessThan(42);
    expect(rightSeam[1]).toBeGreaterThan(54);
    expect(Math.abs(leftSeam[0] - (95 - rightSeam[1]))).toBeLessThanOrEqual(2);
  });

  it('public/sw.js 기본 badge = /icons/badge-96.png · icon = /icons/icon-192.png 유지 (same-origin 가드 폴백)', () => {
    const sw = readFileSync(SW_PATH, 'utf8');
    expect(sw).toContain("safeSameOriginAsset(payload && payload.badge, '/icons/badge-96.png')");
    expect(sw).toContain("safeSameOriginAsset(payload && payload.icon, '/icons/icon-192.png')");
    expect(sw).toContain('self.registration.showNotification(title, options)');
  });
});
