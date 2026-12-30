import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

// 안드로이드/Chrome 은 Web Push `badge` 이미지를 알파 마스크(단색 실루엣)로 렌더링한다.
// 불투명 아이콘(icon-192.png)을 badge 로 주면 상태바에 흰 네모가 뜨므로
//   public/icons/badge-96.png = 96×96 RGBA · 배경 완전 투명(alpha 0) · 흰 치악산 세 봉우리 W 실루엣
// (2026-12-30 새 아이콘 세트: 가운데 비로봉이 가장 높은 W — 아래 두 꼭짓점, 세 봉우리 사이 두 계곡)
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

  it('중앙 상단 봉우리에는 흰색 계열(웜 화이트 #F7F3E8) W 실루엣이 있다', () => {
    // 가운데 봉우리(가장 높은 봉우리) 내부 — W 실루엣의 불투명 픽셀
    const centerPeak = px(48, 30);
    expect(centerPeak.a).toBe(255);
    // 웜 화이트(#F7F3E8) — 순백이 아니라 따뜻한 흰색(빨강 > 파랑)
    expect(centerPeak.r).toBeGreaterThanOrEqual(240);
    expect(centerPeak.g).toBeGreaterThanOrEqual(235);
    expect(centerPeak.b).toBeGreaterThanOrEqual(225);
    expect(centerPeak.r).toBeGreaterThan(centerPeak.b);
    // W 실루엣 불투명 픽셀 수(α>200): 2534 (새 96px W 마크) 범위
    let opaque = 0;
    for (let i = 3; i < png.rgba.length; i += 4) if (png.rgba[i] > 200) opaque++;
    expect(opaque).toBeGreaterThan(2200);
    expect(opaque).toBeLessThan(2900);
  });

  it('W 실루엣 — 세 봉우리(가운데 비로봉이 가장 높음)와 아래 두 꼭짓점', () => {
    const alphaAt = (x: number, y: number) => png.rgba[(y * png.width + x) * 4 + 3];
    // 열별 가장 위 불투명 픽셀(봉우리 윤곽)
    const topOf = (x: number) => {
      for (let y = 0; y < png.height; y++) if (alphaAt(x, y) > 128) return y;
      return 999;
    };
    // 세 봉우리 꼭대기 y: 왼쪽(≈x16) · 가운데(≈x48) · 오른쪽(≈x80)
    const leftTop = topOf(16);
    const centerTop = topOf(48);
    const rightTop = topOf(80);
    expect(centerTop).toBeLessThan(leftTop); // 가운데 비로봉이 가장 높다
    expect(centerTop).toBeLessThan(rightTop);
    expect(leftTop).toBeLessThan(45);
    expect(rightTop).toBeLessThan(50);
    expect(centerTop).toBeLessThan(30);
    // 세 봉우리 사이 두 계곡: 윤곽이 봉우리보다 아래로 내려간다 (x≈29, x≈68)
    expect(topOf(29)).toBeGreaterThan(leftTop + 5);
    expect(topOf(68)).toBeGreaterThan(rightTop + 5);
    // 아래 두 꼭짓점: 아랫부분(y>70)에 불투명 픽셀이 있는 열 구간이 정확히 2개(왼쪽·오른쪽 V 밑점)
    const bottomLobes: [number, number][] = [];
    let runStart = -1;
    for (let x = 0; x <= png.width; x++) {
      let hasBottom = false;
      if (x < png.width) {
        for (let y = 71; y < png.height; y++) {
          if (alphaAt(x, y) > 128) {
            hasBottom = true;
            break;
          }
        }
      }
      if (hasBottom && runStart < 0) runStart = x;
      if (!hasBottom && runStart >= 0) {
        bottomLobes.push([runStart, x - 1]);
        runStart = -1;
      }
    }
    expect(bottomLobes.length).toBe(2);
    const [leftFoot, rightFoot] = bottomLobes;
    expect(leftFoot[0]).toBeGreaterThan(10);
    expect(leftFoot[1]).toBeLessThan(48);
    expect(rightFoot[0]).toBeGreaterThan(48);
    expect(rightFoot[1]).toBeLessThan(86);
    // 두 꼭짓점 사이(가운데 아래)는 투명 — W 가운데 계곡
    expect(alphaAt(48, 78)).toBeLessThan(64);
  });

  it('가로 중앙선(y=48)에서 W 네 획이 네 구간 · 그 사이 투명 구멍 세 곳 (야구공 원형 아님)', () => {
    const row = 48;
    const opaqueRuns: [number, number][] = [];
    let start = -1;
    for (let x = 0; x < png.width; x++) {
      const filled = px(x, row).a > 128;
      if (filled && start < 0) start = x;
      if (!filled && start >= 0) {
        opaqueRuns.push([start, x - 1]);
        start = -1;
      }
    }
    if (start >= 0) opaqueRuns.push([start, png.width - 1]);
    expect(opaqueRuns.length).toBe(4);
    // 실루엣이 가로로 넓게 퍼진 W (왼쪽 끝 < 15, 오른쪽 끝 > 80)
    expect(opaqueRuns[0][0]).toBeLessThan(15);
    expect(opaqueRuns[3][1]).toBeGreaterThan(80);
    // W 가운데 계곡: 정중앙(48,48)은 투명
    expect(px(48, 48).a).toBeLessThan(64);
  });

  it('public/sw.js 기본 badge = /icons/badge-96.png · icon = /icons/icon-192.png 유지 (same-origin 가드 폴백)', () => {
    const sw = readFileSync(SW_PATH, 'utf8');
    expect(sw).toContain("safeSameOriginAsset(payload && payload.badge, '/icons/badge-96.png')");
    expect(sw).toContain("safeSameOriginAsset(payload && payload.icon, '/icons/icon-192.png')");
    expect(sw).toContain('self.registration.showNotification(title, options)');
  });
});
