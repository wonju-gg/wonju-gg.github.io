#!/usr/bin/env node
// ============================================================================
// WONJU.GG — 빠른 자동 UI 점검 (약 15초, 390×844 · 6개 화면)
//
//   node scripts/quick_ui_check.mjs                 # 로컬 dist/ 정적 서버 자동 기동
//   node scripts/quick_ui_check.mjs --base <URL>    # 다른 서버(예: https://wonju-gg.github.io/) 확인
//
// 점검 항목 (화면마다):
//   · scrollHeight · 가로 오버플로우(scrollWidth - innerWidth)
//   · 콘솔 에러 · 페이지 에러 · CSP 에러 · HTTP(>=400) 에러
//   · 금지어 — 우산 / 민사고 / demo-2027 (전 화면), 경기일정은 '2부'/'3부' 표기 금지
//   · 첫 화면(scrollY 0)에서 기록 정정·의견 보내기 FAB 이 화면 안의 클릭 가능 요소를 가리는지
//
// 종료 코드: 이상 0건이면 0, 하나라도 있으면 1. (playwright-core 가 없으면 안내 후 0 — SKIP)
//
// 주의: playwright-core 는 package.json 에 넣지 않는다(빌드·GitHub Actions 영향 0).
//   이미 설치돼 있으면 자동으로 찾고, 없으면 아래 중 하나로 지정한다.
//     PLAYWRIGHT_CORE_PATH=<playwright-core 가 있는 node_modules 폴더>
//     CHROMIUM_PATH=<chromium 실행 파일>            (기본: playwright 내장 브라우저)
// ============================================================================
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(REPO_ROOT, 'dist');

const args = process.argv.slice(2);
function argValue(flag) {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
}
const BASE_FROM_ARG = argValue('--base') || process.env.BASE_URL || null;

const VIEWS = [
  {
    id: 'home',
    path: '/',
    ready: () => document.body.innerText.includes('타자 TOP 4') && !!document.querySelector('[data-testid="feedback-fab"]')
  },
  {
    id: 'records',
    path: '/?view=records',
    ready: () => document.body.innerText.includes('득점 환경 연대기') && !!document.querySelector('[data-testid="stadium-compare"]')
  },
  {
    id: 'goldglove',
    path: '/?view=goldglove',
    ready: () => !!document.querySelector('[data-testid="gg-league-bukwon"]') && !!document.querySelector('[data-testid="gg-season-select"]')
  },
  {
    id: 'team',
    path: '/?view=team',
    ready: () => document.body.innerText.includes('내 팀 전력 진단') && !document.body.innerText.includes('팀 전력 데이터를 불러오는 중')
  },
  {
    id: 'compare',
    path: '/?view=compare',
    ready: () => document.body.innerText.includes('선수 A')
  },
  {
    id: 'schedule',
    path: '/?view=schedule',
    ready: () => !!document.querySelector('[data-testid="schedule-view"]') && !document.body.innerText.includes('2027 시즌 경기일정을 불러오는 중')
  }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── playwright-core 동적 로드 (package.json 의존성 추가 없음) ────────────────
async function loadPlaywright() {
  const tryImport = async (spec) => {
    try {
      const mod = await import(spec);
      return mod.chromium ? mod : mod.default?.chromium ? mod.default : null;
    } catch {
      return null;
    }
  };
  const direct = (await tryImport('playwright-core')) || (await tryImport('playwright'));
  if (direct) return direct;

  const require = createRequire(import.meta.url);
  const bases = [
    process.env.PLAYWRIGHT_CORE_PATH,
    ...(process.env.NODE_PATH ? process.env.NODE_PATH.split(path.delimiter) : [])
  ].filter(Boolean);
  for (const base of bases) {
    try {
      const resolved = require.resolve('playwright-core', { paths: [base, path.join(base, '..')] });
      const mod = await import(pathToFileURL(resolved).href);
      const pw = mod.chromium ? mod : mod.default;
      if (pw?.chromium) return pw;
    } catch {
      /* next */
    }
  }
  return null;
}

// ── 로컬 dist 정적 서버 (BASE_URL 이 없을 때만) ─────────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function startDistServer(dir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        let rel = decodeURIComponent(url.pathname);
        if (rel.endsWith('/')) rel += 'index.html';
        let fp = path.normalize(path.join(dir, rel));
        if (!fp.startsWith(dir)) {
          res.writeHead(403).end();
          return;
        }
        if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
          if (!path.extname(rel)) fp = path.join(dir, 'index.html');
          else {
            res.writeHead(404).end('not found');
            return;
          }
        }
        const body = fs.readFileSync(fp);
        const type = MIME[path.extname(fp)] || 'application/octet-stream';
        const ae = String(req.headers['accept-encoding'] || '');
        if (/\.(json|js|css|html|svg)$/.test(fp) && body.length > 1024 && ae.includes('gzip')) {
          res.writeHead(200, {
            'Content-Type': type,
            'Content-Encoding': 'gzip',
            'Cache-Control': 'no-store'
          });
          res.end(zlib.gzipSync(body, { level: 6 }));
        } else {
          res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
          res.end(body);
        }
      } catch (e) {
        res.writeHead(500).end(String(e));
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

function collectCheck(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const body = document.body;
    const text = body.innerText || '';
    const banned = {
      우산: text.split('우산').length - 1,
      민사고: text.split('민사고').length - 1,
      'demo-2027': (text.match(/demo-2027/gi) || []).length,
      '2부·3부(일정 전용)': /\(2부\)|\(3부\)/.test(text) ? 1 : 0
    };
    const fab = document.querySelector('[data-testid="feedback-fab"]');
    let fabVisible = false;
    let fabHits = [];
    if (fab) {
      const cs = getComputedStyle(fab);
      const fr = fab.getBoundingClientRect();
      fabVisible =
        parseFloat(cs.opacity) > 0.05 && cs.pointerEvents !== 'none' && fr.width > 0 && window.scrollY < 2;
      if (fabVisible) {
        for (const el of document.querySelectorAll('button,a[href],input,select,summary,[role="button"],[role="tab"]')) {
          if (el === fab || fab.contains(el) || el.contains(fab)) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > innerHeight) continue;
          const w = Math.max(0, Math.min(r.right, fr.right) - Math.max(r.left, fr.left));
          const h = Math.max(0, Math.min(r.bottom, fr.bottom) - Math.max(r.top, fr.top));
          if (w > 2 && h > 2) {
            fabHits.push({
              text: (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 20),
              overlapPx: Math.round(w * h)
            });
          }
        }
      }
    }
    return {
      scrollH: doc.scrollHeight,
      overflowPx: Math.max(doc.scrollWidth, body.scrollWidth) - window.innerWidth,
      banned,
      fabVisible,
      fabHits
    };
  });
}

function pad(str, len) {
  const s = String(str);
  // 한글·전각 문자 폭 2로 계산해 터미널 표를 정렬한다
  const width = [...s].reduce((w, ch) => w + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1), 0);
  return s + ' '.repeat(Math.max(0, len - width));
}

async function main() {
  const t0 = Date.now();
  const pw = await loadPlaywright();
  if (!pw) {
    console.log('[check:ui] SKIP — playwright-core 를 찾을 수 없습니다. (빌드·CI 와 무관)');
    console.log('  설치 예: npm i -D playwright-core   (또는 npx playwright install chromium)');
    console.log('  이미 설치돼 있으면 PLAYWRIGHT_CORE_PATH=<node_modules 경로> 를 지정하세요.');
    process.exit(0);
  }

  let server = null;
  let base = BASE_FROM_ARG;
  if (!base) {
    if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
      console.error('[check:ui] FAIL — dist/index.html 이 없습니다. 먼저 `npm run build` 를 실행하거나 --base <URL> 을 지정하세요.');
      process.exit(1);
    }
    const started = await startDistServer(DIST_DIR);
    server = started.server;
    base = started.base;
  }
  if (!base.endsWith('/')) base += '/';

  const executablePath = process.env.CHROMIUM_PATH || undefined;
  const browser = await pw.chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none']
  });

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ko-KR' });
  const page = await context.newPage();

  let log = { consoleErrors: [], pageErrors: [], httpErrors: [], cspErrors: [] };
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text().slice(0, 240);
    log.consoleErrors.push(t);
    if (/Content Security Policy|CSP/i.test(t)) log.cspErrors.push(t);
  });
  page.on('pageerror', (e) => log.pageErrors.push(String(e.message).slice(0, 200)));
  page.on('response', (r) => {
    if (r.status() >= 400) log.httpErrors.push(`${r.status()} ${r.url().slice(0, 100)}`);
  });

  const results = [];
  for (const v of VIEWS) {
    log = { consoleErrors: [], pageErrors: [], httpErrors: [], cspErrors: [] };
    const url = base.replace(/\/$/, '') + v.path;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    try {
      await page.waitForFunction(v.ready, undefined, { timeout: 15000 });
    } catch {
      /* 미준비는 아래 결과로 드러난다 */
    }
    await sleep(250);
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(100);
    const m = await collectCheck(page);
    const bannedAll = {
      ...m.banned,
      ...(v.id === 'schedule' ? {} : { '2부·3부(일정 전용)': 0 })
    };
    const errors = log.consoleErrors.length + log.pageErrors.length + log.httpErrors.length + log.cspErrors.length;
    const bannedHits = Object.entries(bannedAll).filter(([, n]) => n > 0);
    const problems = [];
    if (m.overflowPx > 0) problems.push(`가로 오버플로우 ${m.overflowPx}px`);
    if (errors > 0) problems.push(`에러 ${errors}건`);
    if (bannedHits.length) problems.push(`금지어 ${bannedHits.map(([k, n]) => `${k}×${n}`).join(', ')}`);
    if (m.fabHits.length) problems.push(`FAB 겹침 ${m.fabHits.length}건`);
    if (m.scrollH < 400) problems.push('미렌더(화면이 비어 있음)');
    results.push({ id: v.id, ...m, bannedAll, errors, log, problems });
  }

  await context.close();
  await browser.close();
  if (server) server.close();

  const header = `${pad('화면', 11)}${pad('scrollH', 9)}${pad('overflow', 10)}${pad('에러', 6)}${pad('금지어', 8)}${pad('FAB', 16)}결과`;
  console.log('\nWONJU.GG quick UI check · 390×844 · ' + base);
  console.log(header);
  console.log('-'.repeat(76));
  let failed = 0;
  for (const r of results) {
    const ok = r.problems.length === 0;
    if (!ok) failed += 1;
    const fabCol = r.fabVisible ? (r.fabHits.length ? `보임·겹침 ${r.fabHits.length}` : '보임·0겹침') : '숨김';
    const banCol = Object.values(r.bannedAll).some((n) => n > 0) ? 'YES' : '0';
    console.log(
      `${pad(r.id, 11)}${pad(r.scrollH, 9)}${pad(r.overflowPx + 'px', 10)}${pad(r.errors, 6)}${pad(banCol, 8)}${pad(fabCol, 16)}${ok ? 'PASS' : 'FAIL'}` +
        (ok ? '' : `\n${' '.repeat(11)}↳ ${r.problems.join(' / ')}`)
    );
    if (r.log.consoleErrors.length) {
      for (const e of r.log.consoleErrors.slice(0, 3)) console.log(`${' '.repeat(11)}↳ console: ${e}`);
    }
    if (r.log.pageErrors.length) {
      for (const e of r.log.pageErrors.slice(0, 3)) console.log(`${' '.repeat(11)}↳ page: ${e}`);
    }
    if (r.log.httpErrors.length) {
      for (const e of r.log.httpErrors.slice(0, 3)) console.log(`${' '.repeat(11)}↳ http: ${e}`);
    }
    if (r.fabHits.length) {
      console.log(`${' '.repeat(11)}↳ FAB 겹침: ${r.fabHits.slice(0, 3).map((h) => `${h.text}(${h.overlapPx}px²)`).join(', ')}`);
    }
  }
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log('-'.repeat(76));
  console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} — ${results.length - failed}/${results.length} 화면 통과 · ${elapsed}s`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('[check:ui] 실행 오류:', err?.message || err);
  process.exit(1);
});
