// 2026 Savant 백분위 + 2026 Wrapped 디코더
// 원본: public/data/games/wrapped_2026.json (scripts/build_wrapped_2026.py 산출, 배열 인덱스 스키마)
// 스키마 문서는 파일의 meta.schema 참고.

import type { Wrapped2026RawData } from './math/mathData';

export type WrappedMetric = {
  key: string;
  label: string;
  higherIsBetter: boolean;
  valueText: string;
  pct: number | null;
};

export type WrappedTool = {
  key: string;
  label: string;
  metric: string;
  desc: string;
  pct: number | null;
  /** 툴팁용 전체 실제 기록 요약 */
  raw: string;
  /** 게이지 옆에 바로 보여줄 짧은 실제 기록 */
  rawShort: string;
};

export type WrappedBatterStats = {
  g: number;
  pa: number;
  ab: number;
  h: number;
  d2: number;
  d3: number;
  hr: number;
  rbi: number;
  r: number;
  bb: number;
  hbp: number;
  so: number;
  sb: number;
  avg: number;
  obp: number;
  slg: number;
  ops: number;
  iso: number;
  eye: number;
  speed: number;
  ifh: number;
};

export type WrappedPitcherStats = {
  g: number;
  w: number;
  l: number;
  sv: number;
  outs: number;
  ipDisplay: string;
  h: number;
  hr: number;
  r: number;
  er: number;
  bb: number;
  hbp: number;
  so: number;
  era7: number;
  whip: number;
  k7: number;
  bb7: number;
};

export type WrappedTimeSplitBat = {
  g: number;
  ab: number;
  h: number;
  avg: number;
  ops: number;
};

export type WrappedTimeSplitPit = {
  g: number;
  outs: number;
  ipDisplay: string;
  er: number;
  era7: number | null;
};

export type WrappedBatterGame = {
  gameIdx: number;
  date: string;
  opponent: string;
  stadium: string;
  ab: number;
  h: number;
  d2: number;
  d3: number;
  hr: number;
  rbi: number;
  r: number;
  bb: number;
  hbp: number;
  sb: number;
  result: string | null;
  /** 예: "4타수 3안타(2홈런) 6타점" */
  line: string;
};

export type WrappedPitcherGame = {
  gameIdx: number;
  date: string;
  opponent: string;
  stadium: string;
  outs: number;
  ipDisplay: string;
  so: number;
  bb: number;
  h: number;
  er: number;
  r: number;
  result: string | null;
  /** 예: "4.0이닝 6K 3자책" */
  line: string;
};

export type WrappedBatterEntry = {
  kind: 'BATTER';
  playerId: string;
  name: string;
  backNumber: number | null;
  team: string;
  league: string;
  leagueCode: string;
  season: number;
  qualified: boolean;
  smallSample: boolean;
  stats: WrappedBatterStats;
  official: WrappedMetric[];
  officialPct: (number | null)[] | null;
  tools: WrappedTool[];
  defense: { g: number; e: number; rate: number | null };
  wrapped: {
    bestGame: WrappedBatterGame | null;
    bestStadium: { stadium: string; g: number; ab: number; h: number; avg: number; ops: number } | null;
    timeSplit: { am: WrappedTimeSplitBat; pm: WrappedTimeSplitBat; tag: string };
    favoriteOpponent: { opponent: string; g: number; pa: number; ab: number; h: number; avg: number; ops: number } | null;
    highlights: string[];
    boxGames: number;
  };
};

export type WrappedPitcherEntry = {
  kind: 'PITCHER';
  playerId: string;
  name: string;
  backNumber: number | null;
  team: string;
  league: string;
  leagueCode: string;
  season: number;
  qualified: boolean;
  smallSample: boolean;
  stats: WrappedPitcherStats;
  official: WrappedMetric[];
  officialPct: (number | null)[] | null;
  tools: WrappedTool[];
  wrapped: {
    bestGame: WrappedPitcherGame | null;
    bestStadium: { stadium: string; g: number; outs: number; er: number; era7: number | null } | null;
    timeSplit: { am: WrappedTimeSplitPit; pm: WrappedTimeSplitPit; tag: string };
    favoriteOpponent: { opponent: string; g: number; outs: number; er: number; era7: number | null } | null;
    highlights: string[];
    boxGames: number;
  };
};

export type WrappedPlayerEntry = WrappedBatterEntry | WrappedPitcherEntry;

export function fmtOuts(outs: number): string {
  const o = Math.max(0, Math.floor(outs));
  return `${Math.floor(o / 3)}.${o % 3}`;
}

export function isPct(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

/** 0~99 백분위 → "상위 N%" */
export function topPercentText(pct: number): string {
  return `상위 ${Math.max(1, 100 - pct)}%`;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixHex(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const bl = Math.round(b1 + (b2 - b1) * k);
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Savant 백분위 색 스케일 (2026-12-24 1톤 통일): 0 스틸 슬레이트(#5b6a82) → 99 샴페인 골드(#e5b84b)
 *  기존 파랑→회색→빨강 무지개 대신 옵시디언 네이비·로얄 골드 테마에 맞춘 절제된 1톤 그라데이션.
 *  낮은 구간은 흰 글씨 대비(WCAG AA 4.5:1)를 넘기도록 슬레이트를 한 톤 어둡게 잡았다. */
export function savantColor(pct: number): string {
  const t = Math.max(0, Math.min(99, pct)) / 99;
  return mixHex('#5b6a82', '#e5b84b', t);
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** 백분위 원형 배지·칩 위 글자색 — 배경 명도에 따라 흰색 → 옅은 옵시디언 잉크 → 검정 순으로
 *  항상 WCAG AA(4.5:1) 이상이 되는 색을 고른다. */
export function savantInkColor(pct: number): string {
  const bg = savantColor(pct);
  if (contrastRatio('#f8fafc', bg) >= 4.5) return '#f8fafc';
  if (contrastRatio('#0b1120', bg) >= 4.5) return '#0b1120';
  return '#000000';
}

/** 게이지 바 그라데이션용: 현재 백분위 색상 계열 */
export function savantBarGradient(pct: number): string {
  const c = savantColor(pct);
  return `linear-gradient(90deg, ${c}99 0%, ${c} 100%)`;
}

function batAvg(ab: number, h: number): number {
  return ab > 0 ? h / ab : 0;
}

function decodeBatter(
  data: Wrapped2026RawData,
  pid: string,
  raw: any[],
): WrappedBatterEntry {
  const meta = data.meta;
  const teams = meta.teams || [];
  const stadiums = meta.stadiums || [];
  const timeTags = meta.timeTags || ['아침형', '오후형', '전천후'];

  const n = String(raw[0] ?? '');
  const tm = Number(raw[1] ?? 0);
  const lgIdx = Number(raw[2] ?? 0);
  const bn = raw[3] != null ? Number(raw[3]) : null;
  const q = Number(raw[4] ?? 0) === 1;
  const s = raw[5] || [];
  const r = raw[6] || [0, 0, 0, 0];
  const p = raw[7] || null;
  const t5 = raw[8] || [-1, -1, -1, -1, -1];
  const df = raw[9] || [0, 0, -1];
  const ifh = Number(raw[10] ?? 0);
  const ls = Number(raw[11] ?? 0) === 1;
  const w = raw[12] || [];

  const g = Number(s[0] ?? 0);
  const pa = Number(s[1] ?? 0);
  const ab = Number(s[2] ?? 0);
  const h = Number(s[3] ?? 0);
  const d2 = Number(s[4] ?? 0);
  const d3 = Number(s[5] ?? 0);
  const hr = Number(s[6] ?? 0);
  const rbi = Number(s[7] ?? 0);
  const runs = Number(s[8] ?? 0);
  const bb = Number(s[9] ?? 0);
  const hbp = Number(s[10] ?? 0);
  const so = Number(s[11] ?? 0);
  const sb = Number(s[12] ?? 0);
  const avg = Number(r[0] ?? 0);
  const obp = Number(r[1] ?? 0);
  const slg = Number(r[2] ?? 0);
  const ops = Number(r[3] ?? 0);
  const iso = Math.round((slg - avg) * 1000) / 1000;
  const eye = pa > 0 ? bb / pa - so / pa : 0;
  const speed = g > 0 ? (sb + ifh) / g : 0;

  const defG = Number(df[0] ?? 0);
  const defE = Number(df[1] ?? 0);
  const defRate = Number(df[2] ?? -1) >= 0 ? Number(df[2]) / 1000 : null;

  const stats: WrappedBatterStats = {
    g, pa, ab, h, d2, d3, hr, rbi, r: runs, bb, hbp, so, sb,
    avg, obp, slg, ops, iso, eye, speed, ifh,
  };

  // 공식 시즌 지표 + 백분위
  const official: WrappedMetric[] = (meta.officialBatterMetrics || []).map((m, i) => {
    let valueText = '';
    if (m.key === 'avg' || m.key === 'obp' || m.key === 'slg' || m.key === 'ops') {
      valueText = Number(r[i] ?? 0).toFixed(3);
    } else {
      const map: Record<string, number> = { ab, h, hr, rbi, bb, so, sb };
      valueText = String(map[m.key] ?? 0);
    }
    return {
      key: m.key,
      label: m.label,
      higherIsBetter: m.higherIsBetter,
      valueText,
      pct: p && isPct(p[i]) ? Number(p[i]) : null,
    };
  });

  // Savant 5툴
  const rawByTool: Record<string, { raw: string; rawShort: string }> = {
    contact: {
      rawShort: `타율 ${avg.toFixed(3)}`,
      raw: `타율(AVG) ${avg.toFixed(3)} · ${ab}타수 ${h}안타`,
    },
    power: {
      rawShort: `ISO ${iso.toFixed(3)}`,
      raw: `ISO(장타율−타율) ${iso.toFixed(3)} · 장타율 ${slg.toFixed(3)} · 홈런 ${hr}개`,
    },
    eye: {
      rawShort: `BB%−K% ${(eye * 100 >= 0 ? '+' : '')}${(eye * 100).toFixed(1)}%p`,
      raw: `볼넷 ${bb}개(${pa > 0 ? ((bb / pa) * 100).toFixed(1) : '0.0'}%) · 삼진 ${so}개(${pa > 0 ? ((so / pa) * 100).toFixed(1) : '0.0'}%) · BB%−K% ${(eye * 100 >= 0 ? '+' : '')}${(eye * 100).toFixed(1)}%p`,
    },
    speed: {
      rawShort: `도루 ${sb} · 내야안타 ${ifh}`,
      raw: `도루 ${sb}개(${g > 0 ? (sb / g).toFixed(2) : '0.00'}/G) · 내야안타 ${ifh}개 · (도루+내야안타)/경기 ${speed.toFixed(2)}`,
    },
    defense: {
      rawShort: defRate != null ? `실책 ${defE}/${defG}경기` : '표본 부족',
      raw:
        defRate != null
          ? `선발 수비 ${defG}경기 추정 실책 ${defE}개 · 베이지안 수축 실책률 ${defRate.toFixed(3)}/경기 (ROE 실책출루 귀속 추정)`
          : `수비 선발 ${defG}경기 — 최소 3경기 미만으로 표본 부족`,
    },
  };

  const tools: WrappedTool[] = (meta.savantBatterTools || []).map((t, i) => ({
    key: t.key,
    label: t.label,
    metric: t.metric,
    desc: t.desc,
    pct: isPct(t5[i]) ? Number(t5[i]) : null,
    raw: rawByTool[t.key]?.raw || '',
    rawShort: rawByTool[t.key]?.rawShort || '',
  }));

  // Wrapped
  const bgRaw = w[0];
  const bestGame: WrappedBatterGame | null = bgRaw
    ? (() => {
        const [gi, d, op, st, bgAb, bgH, bgD2, bgD3, bgHr, bgRbi, bgR, bgBb, bgHbp, bgSb, res] = bgRaw;
        const extras: string[] = [];
        if (Number(bgHr) > 0) extras.push(`${bgHr}홈런`);
        if (Number(bgD2) > 0) extras.push(`2루타 ${bgD2}`);
        if (Number(bgD3) > 0) extras.push(`3루타 ${bgD3}`);
        return {
          gameIdx: Number(gi),
          date: String(d || ''),
          opponent: teams[Number(op)] || '상대 미상',
          stadium: stadiums[Number(st)] || '구장 미상',
          ab: Number(bgAb) || 0,
          h: Number(bgH) || 0,
          d2: Number(bgD2) || 0,
          d3: Number(bgD3) || 0,
          hr: Number(bgHr) || 0,
          rbi: Number(bgRbi) || 0,
          r: Number(bgR) || 0,
          bb: Number(bgBb) || 0,
          hbp: Number(bgHbp) || 0,
          sb: Number(bgSb) || 0,
          result: res != null ? String(res) : null,
          line: `${bgAb}타수 ${bgH}안타${extras.length ? `(${extras.join('·')})` : ''} ${bgRbi}타점`,
        };
      })()
    : null;

  const bsRaw = w[1];
  const bestStadium = bsRaw
    ? (() => {
        const [st, sg, sab, sh, sops] = bsRaw;
        return {
          stadium: stadiums[Number(st)] || '구장 미상',
          g: Number(sg) || 0,
          ab: Number(sab) || 0,
          h: Number(sh) || 0,
          avg: batAvg(Number(sab) || 0, Number(sh) || 0),
          ops: Number(sops) || 0,
        };
      })()
    : null;

  const tsRaw = w[2] || [[0, 0, 0, 0], [0, 0, 0, 0], 2];
  const decodeTsBat = (a: any[]): WrappedTimeSplitBat => {
    const tg = Number(a?.[0] ?? 0);
    const tab = Number(a?.[1] ?? 0);
    const th = Number(a?.[2] ?? 0);
    return { g: tg, ab: tab, h: th, avg: batAvg(tab, th), ops: Number(a?.[3] ?? 0) };
  };
  const timeSplit = {
    am: decodeTsBat(tsRaw[0]),
    pm: decodeTsBat(tsRaw[1]),
    tag: timeTags[Number(tsRaw[2] ?? 2)] || '전천후',
  };

  const fvRaw = w[3];
  const favoriteOpponent = fvRaw
    ? (() => {
        const [op, fg, fpa, fab, fh, fops] = fvRaw;
        return {
          opponent: teams[Number(op)] || '상대 미상',
          g: Number(fg) || 0,
          pa: Number(fpa) || 0,
          ab: Number(fab) || 0,
          h: Number(fh) || 0,
          avg: batAvg(Number(fab) || 0, Number(fh) || 0),
          ops: Number(fops) || 0,
        };
      })()
    : null;

  return {
    kind: 'BATTER',
    playerId: pid,
    name: n,
    backNumber: bn,
    team: teams[tm] || '소속 미상',
    league: meta.leagues?.[lgIdx] || '원주 리그',
    leagueCode: meta.leagueCodes?.[lgIdx] || '',
    season: Number(meta.season) || 2026,
    qualified: q,
    smallSample: ls,
    stats,
    official,
    officialPct: p ? ((p as any[]).map((v) => (isPct(v) ? Number(v) : null)) as (number | null)[]) : null,
    tools,
    defense: { g: defG, e: defE, rate: defRate },
    wrapped: {
      bestGame,
      bestStadium,
      timeSplit,
      favoriteOpponent,
      highlights: Array.isArray(w[4]) ? (w[4] as string[]) : [],
      boxGames: Number(w[5] ?? 0),
    },
  };
}

function decodePitcher(
  data: Wrapped2026RawData,
  pid: string,
  raw: any[],
): WrappedPitcherEntry {
  const meta = data.meta;
  const teams = meta.teams || [];
  const stadiums = meta.stadiums || [];
  const timeTags = meta.timeTags || ['아침형', '오후형', '전천후'];

  const n = String(raw[0] ?? '');
  const tm = Number(raw[1] ?? 0);
  const lgIdx = Number(raw[2] ?? 0);
  const bn = raw[3] != null ? Number(raw[3]) : null;
  const q = Number(raw[4] ?? 0) === 1;
  const s = raw[5] || [];
  const r = raw[6] || [0, 0];
  const p = raw[7] || null;
  const t4 = raw[8] || [-1, -1, -1, -1];
  const k7 = Number(raw[9] ?? 0);
  const bb7 = Number(raw[10] ?? 0);
  const ls = Number(raw[11] ?? 0) === 1;
  const w = raw[12] || [];

  const g = Number(s[0] ?? 0);
  const wins = Number(s[1] ?? 0);
  const losses = Number(s[2] ?? 0);
  const sv = Number(s[3] ?? 0);
  const outs = Number(s[4] ?? 0);
  const h = Number(s[5] ?? 0);
  const hr = Number(s[6] ?? 0);
  const runs = Number(s[7] ?? 0);
  const er = Number(s[8] ?? 0);
  const bb = Number(s[9] ?? 0);
  const hbp = Number(s[10] ?? 0);
  const so = Number(s[11] ?? 0);
  const era7 = Number(r[0] ?? 0);
  const whip = Number(r[1] ?? 0);

  const stats: WrappedPitcherStats = {
    g, w: wins, l: losses, sv, outs, ipDisplay: fmtOuts(outs), h, hr, r: runs, er, bb, hbp, so,
    era7, whip, k7, bb7,
  };

  const official: WrappedMetric[] = (meta.officialPitcherMetrics || []).map((m, i) => {
    let valueText = '';
    if (m.key === 'era7') valueText = era7.toFixed(2);
    else if (m.key === 'whip') valueText = whip.toFixed(2);
    else if (m.key === 'outs') valueText = `${fmtOuts(outs)}이닝`;
    else {
      const map: Record<string, number> = { so, bb, w: wins, sv, hr };
      valueText = String(map[m.key] ?? 0);
    }
    return {
      key: m.key,
      label: m.label,
      higherIsBetter: m.higherIsBetter,
      valueText,
      pct: p && isPct(p[i]) ? Number(p[i]) : null,
    };
  });

  const rawByTool: Record<string, { raw: string; rawShort: string }> = {
    stuff: {
      rawShort: `K/7 ${k7.toFixed(2)}`,
      raw: `7이닝당 탈삼진 ${k7.toFixed(2)} · 시즌 ${so}탈삼진 / ${fmtOuts(outs)}이닝`,
    },
    control: {
      rawShort: `BB/7 ${bb7.toFixed(2)}`,
      raw: `7이닝당 볼넷 ${bb7.toFixed(2)} · 시즌 볼넷 ${bb}개 / ${fmtOuts(outs)}이닝 (낮을수록 우수)`,
    },
    innings: {
      rawShort: `${fmtOuts(outs)}이닝`,
      raw: `시즌 소화 이닝 ${fmtOuts(outs)}이닝(${outs}아웃) · ${g}경기 등판`,
    },
    runs: {
      rawShort: `ERA ${era7.toFixed(2)}`,
      raw: `7이닝 환산 평균자책 ${era7.toFixed(2)} · 시즌 자책 ${er}점 / ${fmtOuts(outs)}이닝 (낮을수록 우수)`,
    },
  };

  const tools: WrappedTool[] = (meta.savantPitcherTools || []).map((t, i) => ({
    key: t.key,
    label: t.label,
    metric: t.metric,
    desc: t.desc,
    pct: isPct(t4[i]) ? Number(t4[i]) : null,
    raw: rawByTool[t.key]?.raw || '',
    rawShort: rawByTool[t.key]?.rawShort || '',
  }));

  const bgRaw = w[0];
  const bestGame: WrappedPitcherGame | null = bgRaw
    ? (() => {
        const [gi, d, op, st, bgOuts, bgSo, bgBb, bgH, bgEr, bgR, res] = bgRaw;
        const outN = Number(bgOuts) || 0;
        return {
          gameIdx: Number(gi),
          date: String(d || ''),
          opponent: teams[Number(op)] || '상대 미상',
          stadium: stadiums[Number(st)] || '구장 미상',
          outs: outN,
          ipDisplay: fmtOuts(outN),
          so: Number(bgSo) || 0,
          bb: Number(bgBb) || 0,
          h: Number(bgH) || 0,
          er: Number(bgEr) || 0,
          r: Number(bgR) || 0,
          result: res != null ? String(res) : null,
          line: `${fmtOuts(outN)}이닝 ${bgSo}K ${bgEr}자책${Number(bgR) !== Number(bgEr) ? ` (${bgR}실점)` : ''}`,
        };
      })()
    : null;

  const bsRaw = w[1];
  const bestStadium = bsRaw
    ? (() => {
        const [st, sg, souts, ser, sera] = bsRaw;
        const o = Number(souts) || 0;
        return {
          stadium: stadiums[Number(st)] || '구장 미상',
          g: Number(sg) || 0,
          outs: o,
          er: Number(ser) || 0,
          era7: o > 0 ? Number(sera) : null,
        };
      })()
    : null;

  const tsRaw = w[2] || [[0, 0, 0, null], [0, 0, 0, null], 2];
  const decodeTsPit = (a: any[]): WrappedTimeSplitPit => {
    const tg = Number(a?.[0] ?? 0);
    const touts = Number(a?.[1] ?? 0);
    const ter = Number(a?.[2] ?? 0);
    const tera = a?.[3];
    return {
      g: tg,
      outs: touts,
      ipDisplay: fmtOuts(touts),
      er: ter,
      era7: touts > 0 && tera != null ? Number(tera) : null,
    };
  };
  const timeSplit = {
    am: decodeTsPit(tsRaw[0]),
    pm: decodeTsPit(tsRaw[1]),
    tag: timeTags[Number(tsRaw[2] ?? 2)] || '전천후',
  };

  const fvRaw = w[3];
  const favoriteOpponent = fvRaw
    ? (() => {
        const [op, fg, fouts, fer, fera] = fvRaw;
        const o = Number(fouts) || 0;
        return {
          opponent: teams[Number(op)] || '상대 미상',
          g: Number(fg) || 0,
          outs: o,
          er: Number(fer) || 0,
          era7: o > 0 ? Number(fera) : null,
        };
      })()
    : null;

  return {
    kind: 'PITCHER',
    playerId: pid,
    name: n,
    backNumber: bn,
    team: teams[tm] || '소속 미상',
    league: meta.leagues?.[lgIdx] || '원주 리그',
    leagueCode: meta.leagueCodes?.[lgIdx] || '',
    season: Number(meta.season) || 2026,
    qualified: q,
    smallSample: ls,
    stats,
    official,
    officialPct: p ? ((p as any[]).map((v) => (isPct(v) ? Number(v) : null)) as (number | null)[]) : null,
    tools,
    wrapped: {
      bestGame,
      bestStadium,
      timeSplit,
      favoriteOpponent,
      highlights: Array.isArray(w[4]) ? (w[4] as string[]) : [],
      boxGames: Number(w[5] ?? 0),
    },
  };
}

/** 2026 Wrapped/백분위 데이터에서 선수 엔트리 디코드 (없으면 null) */
export function decodeWrappedPlayer(
  data: Wrapped2026RawData | null | undefined,
  playerId: string | undefined | null,
  type: 'BATTER' | 'PITCHER',
): WrappedPlayerEntry | null {
  if (!data || !playerId) return null;
  if (type === 'BATTER') {
    const raw = data.batters?.[playerId];
    if (!raw) return null;
    try {
      return decodeBatter(data, playerId, raw);
    } catch {
      return null;
    }
  }
  const raw = data.pitchers?.[playerId];
  if (!raw) return null;
  try {
    return decodePitcher(data, playerId, raw);
  } catch {
    return null;
  }
}

/** 커버 카드용 대표 상위 % 문구 (타자: OPS, 투수: ERA7) */
export function wrappedHeadline(entry: WrappedPlayerEntry): string | null {
  if (entry.kind === 'BATTER') {
    const ops = entry.official.find((m) => m.key === 'ops');
    if (ops && ops.pct != null) return `리그 OPS ${topPercentText(ops.pct)}`;
    return entry.wrapped.highlights.find((h) => h.includes('OPS')) || null;
  }
  const era = entry.official.find((m) => m.key === 'era7');
  if (era && era.pct != null) return `리그 ERA ${topPercentText(era.pct)}`;
  return entry.wrapped.highlights.find((h) => h.includes('ERA')) || null;
}


/**
 * Savant 백분위 카드 노출 게이트.
 * 조회 기간(profilePeriod: '2026' | '2027' | 'ALL' …)이 wrapped 데이터가 실제로 다루는
 * 시즌(entry.season)과 일치할 때만 노출한다.
 * → 2027 시즌 데이터가 들어와 최신 시즌이 2027이 되어도 2026 Savant 카드가 2027 화면에 잘못 뜨지 않는다.
 */
export function shouldShowSavantCard(
  profilePeriod: string | null | undefined,
  entrySeason: number | null | undefined
): boolean {
  if (entrySeason == null || !Number.isFinite(Number(entrySeason))) return false;
  return String(profilePeriod ?? '').trim() === String(entrySeason);
}
