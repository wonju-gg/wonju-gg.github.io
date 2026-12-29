#!/usr/bin/env node
// ============================================================================
// 티어 변동 스냅샷 계산기 (Node/esbuild) — scripts/build_tier_snapshot.py 가 호출
//
//   프론트엔드가 쓰는 바로 그 계산 코드(src/features/wonju/domain.ts)를 esbuild 로
//   즉석 번들해 최신 시즌의 리그·포지션별 "규정 충족" 선수의 티어·점수·순위를 산출한다.
//   → 계산식을 파이썬에 중복 구현하지 않으므로 화면 수치와 100% 같은 값이 나온다.
//
//   출력: stdout 으로 JSON 1개
//     {"season": "2026", "leagues": {"북원리그": {"BATTER": {pid: {...}}, "PITCHER": {...}}, ...}}
//
// Usage:
//   node scripts/build_tier_snapshot.mjs [--web-dir <public/data/web/seasons>]
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
function argValue(flag) {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
}
const WEB_DIR = path.resolve(argValue('--web-dir') || path.join(ROOT, 'public', 'data', 'web', 'seasons'));
const DOMAIN_TS = path.join(ROOT, 'src', 'features', 'wonju', 'domain.ts');

const require = createRequire(import.meta.url);
let esbuild;
try {
  esbuild = require('esbuild');
} catch {
  // ESM-only 배포 대비 폴백
  esbuild = await import(pathToFileURL(require.resolve('esbuild/lib/main.js')).href);
}

const entry = `
import fs from 'node:fs';
import path from 'node:path';
// stdout 은 JSON 1개 전용 — 모듈이 console.log 를 써도 stdout 을 오염시키지 않게 stderr 로 돌린다.
console.log = (...a) => console.error(...a);
console.info = (...a) => console.error(...a);
import {
  groupBatterSeasons,
  groupPitcherSeasons,
  buildBatterBaselines,
  buildPitcherBaselines,
  computeBatterStats,
  computePitcherStats,
  computeBatterComposite,
  computePitcherComposite,
  computeBatterTier,
  computePitcherTier,
  compareWithTieBreakers,
  matchesLeagueFilter
} from ${JSON.stringify(DOMAIN_TS)};

const WEB_DIR = ${JSON.stringify(WEB_DIR)};
// 2010(공식 시즌표 없는 제외 시즌) 명시 제외 · 그 외 연도별 파일만
const files = fs.readdirSync(WEB_DIR).filter((f) => /^\\d{4}\\.json$/.test(f) && f !== '2010.json').sort();
if (files.length === 0) {
  throw new Error('web/seasons/{연도}.json 이 없습니다: ' + WEB_DIR);
}
const bRecs = [];
const pRecs = [];
const seasonsWithRecords = [];
for (const f of files) {
  const j = JSON.parse(fs.readFileSync(path.join(WEB_DIR, f), 'utf8'));
  const b = Array.isArray(j.b) ? j.b : [];
  const p = Array.isArray(j.p) ? j.p : [];
  if (b.length + p.length === 0) continue; // 2027 빈 파일이 최신 시즌을 선점하지 않게 건너뛴다
  seasonsWithRecords.push(f.slice(0, 4));
  bRecs.push(...b);
  pRecs.push(...p);
}
const latestSeason = seasonsWithRecords.sort().pop();
if (!latestSeason) {
  throw new Error('레코드가 있는 시즌 파일이 없습니다: ' + WEB_DIR);
}
const batters = groupBatterSeasons(bRecs);
const pitchers = groupPitcherSeasons(pRecs);
const baselines = buildBatterBaselines(batters);
const pitcherBaselines = buildPitcherBaselines(pitchers);

// 랭킹 기본 정렬: 타자 OPS 내림차순 · 투수 ERA(eraSafe) 오름차순 — 랭킹 홈 기본값과 같다.
function buildRows(players, type, league) {
  return players
    .map((p) => {
      const recs = p.seasons.filter(
        (s) => String(s.year) === latestSeason && matchesLeagueFilter(s, league)
      );
      if (recs.length === 0) return null;
      const stats =
        type === 'BATTER' ? computeBatterStats(recs, baselines) : computePitcherStats(recs, 7, pitcherBaselines);
      const comp =
        type === 'BATTER' ? computeBatterComposite(stats, false) : computePitcherComposite(stats, false, 7);
      const tier =
        type === 'BATTER'
          ? computeBatterTier(stats, false, comp.score)
          : computePitcherTier(stats, false, 7, comp.score);
      if (tier === 'UNRANKED') return null;
      return {
        player: p,
        stats,
        tier,
        tierScore: comp.score,
        team: recs[0].team,
        league: recs[0].league,
        leagueGroupCode: recs[0].leagueGroupCode,
        g: stats.g || 0
      };
    })
    .filter(Boolean);
}

const LEAGUES = ['북원리그', '영서리그'];
const leagues = {};
for (const league of LEAGUES) {
  const bRows = buildRows(batters, 'BATTER', league).sort((a, b) => compareWithTieBreakers(a, b, 'ops', 'desc'));
  const pRows = buildRows(pitchers, 'PITCHER', league).sort((a, b) => compareWithTieBreakers(a, b, 'eraSafe', 'asc'));
  const pack = (rows, volumeKey) => {
    const out = {};
    rows.forEach((r, idx) => {
      out[r.player.id] = {
        team: r.team,
        tier: r.tier,
        score: r.tierScore,
        rank: idx + 1,
        g: r.g,
        [volumeKey]: r.stats[volumeKey] || 0
      };
    });
    return out;
  };
  leagues[league] = { BATTER: pack(bRows, 'pa'), PITCHER: pack(pRows, 'outs') };
}

process.stdout.write(JSON.stringify({ season: latestSeason, leagues }));
`;

const result = await esbuild.build({
  stdin: { contents: entry, resolveDir: ROOT, loader: 'ts', sourcefile: 'tier_snapshot_entry.ts' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  target: 'node20',
  logLevel: 'silent'
});
const code = result.outputFiles[0].text;
const dataUrl = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
await import(dataUrl);
