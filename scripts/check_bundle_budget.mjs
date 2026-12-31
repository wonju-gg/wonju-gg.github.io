#!/usr/bin/env node
// ============================================================================
// 번들 예산 체크 — scripts/check_bundle_budget.mjs (2026-12-31 · UI 감사 1차)
//
//   node scripts/check_bundle_budget.mjs                 # dist/ 기본
//   node scripts/check_bundle_budget.mjs --dist <dir>    # 다른 빌드 산출물
//   node scripts/check_bundle_budget.mjs --json          # JSON 출력
//
// dist/ 산출물을 gzip -9 로 재어(단위 KiB = 1024B) 예산을 넘으면 exit 1.
//   · index 엔트리       : index.html 엔트리 스크립트 + 그 정적 import 폐포        ≤ 190 KB
//   · CSS                : index.html 스타일시트 합                                ≤ 30 KB
//   · ProfileView        : ProfileView 청크 + 엔트리에 없는 정적 import 폐포        ≤ 64 KB
//                          (스카우팅·시즌 기록 탭은 lazy 청크로 분리 — 첫 진입 비용만 잰다)
//   · 홈 첫 진입          : 엔트리 + CSS + 홈 뷰(LeaderboardView) 청크 폐포 +
//                          index.html + 홈 첫 로드 고정 데이터 + 하늘 배경 1장(최대)  ≤ 700 KB
//   · 개별 JSON          : public/data 의 대용량 예외(game_ml_insights 등)를 뺀
//                          일반 JSON 1개 최대 크기(raw)  ≤ 3 MB
//                          (V3 E-02 games/boxscores_{연도}.json 2026 = 292KB raw / 64KB gz — 예외 불필요)
//
// 홈 첫 로드 고정 데이터(2026-12-31 실측 기준 · useWonjuData/홈 카드가 첫 화면에서 받는 것):
//   data/meta.json · data/web/seasons/index.json · data/web/seasons/{cutoffYear 이상}.json
//   · data/tier_snapshot_prev.json · data/games/gym_leaders.json · sky/{phase}.webp 1장
//   → 홈 첫 화면에 새 데이터를 추가하면 HOME_DATA_FILES 에도 넣어 주세요.
//
// 외부 폰트(cdn.jsdelivr.net Pretendard 동적 서브셋)는 우린 통제 밖 + 화면 글자 수에 따라
// 가변이라 예산에서 제외한다 — 같은 출처(/assets·/data·/sky) 자산만 잰다.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
function argValue(flag) {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}
const DIST = path.resolve(argValue('--dist') || path.join(ROOT, 'dist'));
const JSON_OUT = argv.includes('--json');

const KIB = 1024;
/** 예산 (KiB · gzip -9) */
export const BUDGETS = {
  indexEntryKb: 190,
  cssKb: 30,
  profileViewKb: 64,
  homeFirstEntryKb: 700,
  singleJsonRawMb: 3
};

/** 홈 첫 화면에서 받는 고정 데이터 (dist 기준 상대경로) */
export const HOME_DATA_FILES = [
  'data/meta.json',
  'data/web/seasons/index.json',
  'data/tier_snapshot_prev.json',
  'data/games/gym_leaders.json'
];
/** 대용량 예외 JSON — 개별 3MB 예산에서 제외 */
export const LARGE_JSON_EXCEPTIONS = new Set([
  'data/web/seasons_archive.json',
  'data/batter_seasons.json',
  'data/games/spray_summary.json',
  'data/playoff_boxscores.json',
  'data/pitcher_seasons.json',
  'data/math/game_ml_insights.json'
]);

const gzCache = new Map();
function gzSize(file) {
  if (gzCache.has(file)) return gzCache.get(file);
  const buf = fs.readFileSync(file);
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  const out = { file, raw: buf.length, gz };
  gzCache.set(file, out);
  return out;
}

function listFiles(dir, prefix = '') {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out;
}

/** JS 파일의 정적 import/from 만 뽑는다 — 동적 import("./X.js") 는 괄호가 있어 제외된다 */
function staticImports(file) {
  const src = fs.readFileSync(file, 'utf8');
  const out = new Set();
  const re = /(?:from|import)\s*["'](\.\/[A-Za-z0-9_.-]+\.js)["']/g;
  let m;
  while ((m = re.exec(src))) out.add(m[1].replace(/^\.\//, ''));
  return out;
}

/** 시작 청크 + 정적 import 폐포(이미 exclude 에 있는 파일은 따라가지 않는다) */
function staticClosure(startFile, exclude = new Set()) {
  const seen = new Set();
  const stack = [startFile];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || exclude.has(f)) continue;
    const full = path.join(DIST, 'assets', f);
    if (!fs.existsSync(full)) continue;
    seen.add(f);
    for (const imp of staticImports(full)) stack.push(imp);
  }
  return [...seen];
}

function sum(entries) {
  return entries.reduce((acc, e) => ({ raw: acc.raw + e.raw, gz: acc.gz + e.gz }), { raw: 0, gz: 0 });
}

function findChunk(assets, re, label) {
  const hit = assets.filter((f) => re.test(f)).sort();
  if (hit.length === 0) throw new Error(`dist/assets 에서 ${label} 청크를 찾지 못했습니다 (${re})`);
  if (hit.length > 1) throw new Error(`dist/assets 에 ${label} 청크가 여러 개입니다: ${hit.join(', ')}`);
  return hit[0];
}

function check() {
  const results = [];
  const add = (name, entries, budgetKb, note = '') => {
    const { raw, gz } = sum(entries);
    const gzKb = gz / KIB;
    const pass = gzKb <= budgetKb;
    results.push({
      name,
      unit: 'KB',
      rawBytes: raw,
      gzBytes: gz,
      gzKb: +gzKb.toFixed(1),
      budgetKb,
      pass,
      marginKb: +(budgetKb - gzKb).toFixed(1),
      files: entries.map((e) => ({ file: path.relative(DIST, e.file), raw: e.raw, gz: e.gz })),
      note
    });
    return pass;
  };

  const htmlPath = path.join(DIST, 'index.html');
  if (!fs.existsSync(htmlPath)) throw new Error(`dist/index.html 이 없습니다 — 먼저 npm run build (DIST=${DIST})`);
  const html = fs.readFileSync(htmlPath, 'utf8');
  const assetsDir = path.join(DIST, 'assets');
  if (!fs.existsSync(assetsDir)) throw new Error(`dist/assets 가 없습니다 (DIST=${DIST})`);
  const assets = fs.readdirSync(assetsDir).filter((f) => /\.(js|css)$/.test(f));

  // 1) index 엔트리 (+ 정적 import 폐포)
  const entryMatch = html.match(/<script[^>]+type="module"[^>]+src="\/assets\/([^"]+\.js)"/);
  if (!entryMatch) throw new Error('dist/index.html 에서 module 엔트리 스크립트를 찾지 못했습니다');
  const entryFile = entryMatch[1];
  const entryClosure = staticClosure(entryFile);
  add('index 엔트리 (엔트리 청크 + 정적 import)', entryClosure.map((f) => gzSize(path.join(assetsDir, f))), BUDGETS.indexEntryKb, entryFile);

  // 2) CSS
  const cssFiles = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\/assets\/([^"]+\.css)"/g)].map((m) => m[1]);
  if (cssFiles.length === 0) throw new Error('dist/index.html 에서 스타일시트를 찾지 못했습니다');
  add('CSS (엔트리 스타일시트)', cssFiles.map((f) => gzSize(path.join(assetsDir, f))), BUDGETS.cssKb, cssFiles.join(', '));

  // 3) ProfileView 첫 진입 (청크 + 엔트리에 없는 정적 import 폐포)
  const profileChunk = findChunk(assets, /^ProfileView-[A-Za-z0-9_-]+\.js$/, 'ProfileView');
  const profileClosure = staticClosure(profileChunk, new Set(entryClosure));
  add(
    'ProfileView 첫 진입 (청크 + 추가 정적 import)',
    profileClosure.map((f) => gzSize(path.join(assetsDir, f))),
    BUDGETS.profileViewKb,
    profileChunk
  );

  // 4) 홈 첫 진입 (엔트리 + CSS + 홈 뷰 청크 폐포 + html + 홈 고정 데이터 + 하늘 1장)
  const homeChunk = findChunk(assets, /^LeaderboardView-[A-Za-z0-9_-]+\.js$/, 'LeaderboardView');
  const homeClosure = staticClosure(homeChunk, new Set(entryClosure));
  const homeEntries = [
    ...entryClosure.map((f) => gzSize(path.join(assetsDir, f))),
    ...cssFiles.map((f) => gzSize(path.join(assetsDir, f))),
    ...homeClosure.map((f) => gzSize(path.join(assetsDir, f))),
    gzSize(htmlPath)
  ];
  const missingData = [];
  const homeData = [...HOME_DATA_FILES];
  const seasonIdxPath = path.join(DIST, 'data/web/seasons/index.json');
  if (fs.existsSync(seasonIdxPath)) {
    try {
      const idx = JSON.parse(fs.readFileSync(seasonIdxPath, 'utf8'));
      const cutoff = Number(idx.cutoffYear);
      for (const y of idx.years || []) {
        if (Number(y) >= cutoff) homeData.push(`data/web/seasons/${y}.json`);
      }
    } catch {
      missingData.push('data/web/seasons/index.json (파싱 실패)');
    }
  }
  for (const rel of homeData) {
    const full = path.join(DIST, rel);
    if (fs.existsSync(full)) homeEntries.push(gzSize(full));
    else missingData.push(rel);
  }
  // 하늘 배경은 현재 시각 단계 1장만 받는다(34~53KB) — 예산은 가장 큰 1장으로 잰다.
  const skyFiles = listFiles(path.join(DIST, 'sky')).filter((f) => /\.webp$/.test(f));
  if (skyFiles.length > 0) {
    const biggest = skyFiles
      .map((f) => gzSize(path.join(DIST, 'sky', f)))
      .sort((a, b) => b.gz - a.gz)[0];
    homeEntries.push(biggest);
  }
  add(
    '홈 첫 진입 (같은 출처 JS/CSS/데이터/하늘 1장)',
    homeEntries,
    BUDGETS.homeFirstEntryKb,
    missingData.length ? `누락 데이터: ${missingData.join(', ')}` : ''
  );

  // 5) 개별 JSON (대용량 예외 제외) ≤ 3MB raw
  const dataFiles = listFiles(path.join(DIST, 'data')).filter((f) => f.endsWith('.json'));
  let biggestJson = { rel: '', raw: 0 };
  for (const rel of dataFiles) {
    const key = `data/${rel}`;
    if (LARGE_JSON_EXCEPTIONS.has(key)) continue;
    const size = fs.statSync(path.join(DIST, 'data', rel)).size;
    if (size > biggestJson.raw) biggestJson = { rel: key, raw: size };
  }
  const jsonBudgetRaw = BUDGETS.singleJsonRawMb * 1024 * KIB;
  results.push({
    name: '개별 JSON 최대 (대용량 예외 제외 · raw)',
    unit: 'MB',
    rawBytes: biggestJson.raw,
    gzBytes: 0,
    gzKb: 0,
    budgetKb: BUDGETS.singleJsonRawMb,
    pass: biggestJson.raw <= jsonBudgetRaw,
    marginMb: +((jsonBudgetRaw - biggestJson.raw) / KIB / KIB).toFixed(2),
    files: [{ file: biggestJson.rel, raw: biggestJson.raw, gz: 0 }],
    note: 'gzip 아님 · 원본 크기'
  });

  const failed = results.filter((r) => !r.pass);
  return { dist: DIST, generatedAt: new Date().toISOString(), budgets: BUDGETS, results, failed: failed.length, missingData };
}

const report = check();
if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`📦 번들 예산 체크 — ${path.relative(ROOT, report.dist) || 'dist'} (gzip -9 · KiB)\n`);
  for (const r of report.results) {
    const used = r.unit === 'MB' ? `${(r.rawBytes / KIB / KIB).toFixed(2)} / ${r.budgetKb} MB` : `${r.gzKb.toFixed(1)} / ${r.budgetKb} KB`;
    const margin = r.unit === 'MB' ? `${r.marginMb} MB` : `${r.marginKb} KB`;
    console.log(
      `${r.pass ? 'PASS' : 'FAIL'}  ${r.name} — ${used} (여유 ${margin})${r.note ? ` · ${r.note}` : ''}`
    );
    if (!r.pass || r.name.startsWith('ProfileView') || r.name.startsWith('index 엔트리')) {
      for (const f of r.files) console.log(`        ${String(f.gz).padStart(7)}B gz  ${String(f.raw).padStart(8)}B raw  ${f.file}`);
    }
  }
  console.log(`\n${report.failed === 0 ? '✅ 예산 통과' : `❌ 예산 초과 ${report.failed}건`}`);
}
process.exit(report.failed === 0 ? 0 : 1);
