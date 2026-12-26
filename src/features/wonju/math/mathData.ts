// Lazy cached loaders and math helpers for public/data/math/*.json

import type { PlayerSplitsIndex, PlayerSplitsRawEntry } from '../playerSplits';
import { FALLBACK_LATEST_SEASON } from '../season';

export interface MarkovStratum {
  adv: number;
  pRoe: number;
  sbWp?: number;
  actualR7: number;
  calibratedR7: number;
  wobaWeights: {
    scale: number;
    BB_HBP: number;
    '1B': number;
    '2B': number;
    '3B': number;
    HR: number;
  };
}

export interface MathPriorsData {
  meta: { generatedAt: string; latestYear: number; outcomes: string[] };
  batterPriors: Record<
    string,
    { dirAlpha: number[]; pi: number[]; avgBeta: [number, number]; obpBeta: [number, number]; nPlayers: number }
  >;
  pitcherPriors: Record<string, { dirAlpha: number[]; er7Gamma: [number, number]; nPlayers: number }>;
  markov: Record<string, MarkovStratum>;
  translation: {
    batterOpsLmm: {
      refStratum: string;
      intercept: number;
      tenureSlope: number;
      tenureQuad: number;
      strataEffects: Record<string, number>;
      bridgePlayerCount: number;
      obsCount: number;
    };
    quantileGrid: number[];
    batterOpsQuantiles: Record<string, number[]>;
  };
  stabilization?: {
    batter: Record<'kPct' | 'bbPct' | 'avg' | 'obp' | 'xbhPct' | 'babip' | 'hrPct', { m: number; mean: number; trueSd: number }>;
    pitcher: Record<'kPct' | 'bbPct', { m: number; mean: number; trueSd: number }>;
    method?: string;
  };
  validation?: Record<string, any>;
}

export interface MathForecastsData {
  ops: {
    selectedModel?: 'kalman' | 'marcel';
    params: { q: number; sigmaObs: number };
    cv: Record<string, { n: number; wMAE: number; wRMSE: number; wCRPS: number; cov90: number }>;
    forecasts: Record<string, { mu: number; sd: number; trend: number[][] }>;
  };
  mipFdr: Record<string, number>;
  mipPassed?: Record<string, { year: number; prevYear: number; prev: number; curr: number; delta: number; z: number; q: number }>;
  dtwLegends?: Record<string, [string, number, string][]>;
  careerDynamics?: {
    kmSurvival: Record<string, number>;
    deltaAging: { tenure: number; label: string; n: number; deltaOps: number; cumOps: number }[];
    rulesNote?: string;
  };
  milestoneForecasts?: Record<
    string,
    {
      key: string;
      label: string;
      target: number;
      unit: string;
      remaining: number;
      pacePerYr: number;
      estYears: number;
      probPct: number;
    }
  >;
}

export interface MathGraphData {
  continuity: Record<string, { team: string; series: [number, number, number][] }>;
  edges: { from: string; fromTeam?: string; to: string; toTeam?: string; count: number }[];
  oneClubTop: { id: string; seasons: number; club: string; team?: string }[];
}

export interface GameMlInsightsData {
  meta: { scheduleGames: number; boxscoreGames: number };
  eloValidation: {
    gamesEvaluated: number;
    accuracy: number | null;
    brier: number | null;
    logLoss: number | null;
    naiveBrier: number;
    naiveLogLoss: number;
  };
  teamPower: Record<
    string,
    {
      club: string;
      div: string;
      elo: number;
      srs: number;
      offSrs: number;
      defSrs: number;
      g: number;
      w: number;
      l: number;
      t: number;
      lastSeason: number;
      form5: string;
    }
  >;
  clubToTeam?: Record<string, string>;
  seasonTeamPower?: Record<string, Record<string, { elo: number; form5: string }>>;
  parkFactors: {
    stadiums: Record<string, { games: number; avgRuns: number; parkFactor: number }>;
    timeBuckets: Record<string, { games: number; avgRuns: number; runFactor: number }>;
  };
  xwobaCv: { nObs: number; rawWobaWmae: number | null; xwobaWmae: number | null; improved: boolean };
  batterQuality: Record<
    string,
    {
      xwoba: number;
      woba: number;
      xba: number;
      xslg?: number;
      babip?: number;
      xbabip?: number;
      babipGap?: number;
      luckGap: number;
      luckZ?: number;
      ofPct: number;
      xwobaPct?: number;
      ewma5Ops: number | null;
      boxPa: number;
    }
  >;
  restCurve: { key: string; label: string; g: number; era7: number | null; bbPct: number | null; kPct: number | null; avgNp: number | null }[];
  ttopCurve?: {
    tto: number;
    label: string;
    starts: number;
    pa: number;
    ops: number;
    obp: number;
    slg: number;
    avg: number;
    kPct: number;
    bbPct: number;
  }[];
  pitcherLoad: Record<
    string,
    { g: number; avgNp: number | null; maxNp: number | null; avgGsc: number | null; shortRestPct: number | null }
  >;
  conformalOps?: {
    cv: {
      n: number;
      wMAE: number;
      wRMSE: number;
      wCRPS: number;
      cov90: number;
      avgWidth90?: number;
      intervalMethod?: string;
      cqrCov90?: number;
      cqrWidth90?: number;
      scaledCov90?: number;
      scaledWidth90?: number;
      q90?: number;
    } | null;
    cvComponents?: Record<string, { wMAE: number; wRMSE: number }>;
    beatsBaseline: boolean;
    forecasts: Record<
      string,
      {
        targetYear?: number;
        div?: string;
        mu: number;
        lo90: number;
        hi90: number;
        avg?: number;
        obp?: number;
        slg?: number;
        iso?: number;
        bbPct?: number;
        kPct?: number;
        pctRank?: number;
        confTier?: 'high' | 'mid' | 'low';
        exp50?: { ab: number; h: number; hr: number; tb: number; bb: number; so: number };
      }
    >;
  };
  winExpectancy?: {
    validation: {
      model: string;
      nStates: number;
      testStates: number;
      testYears?: number[];
      brier: number;
      logLoss: number;
      lrLogLoss: number;
      gbLogLoss: number;
    } | null;
    table: Record<string, Record<string, number>>;
    mercyStats?: {
      validGames: number;
      mercyGames: number;
      mercyPct: number;
      inn4: number;
      inn5: number;
      inn6: number;
    };
    comebackTop: {
      game_idx: number;
      season: number;
      date: string;
      stadium: string;
      winner: string;
      loser: string;
      score: string;
      worstDeficit: number;
      worstSpot: string;
      minWinPct: number;
    }[];
  };
  batterScouting?: {
    dnaClusters: Record<string, number>;
    batters: Record<
      string,
      {
        dnaTag?: string;
        dnaPeers?: [string, number][];
        earlyWoba?: number;
        lateWoba?: number;
        clutchTag?: string;
        bestRole?: string;
        bestPark?: { name: string; delta: number; pa: number };
        bestTime?: { name: string; delta: number; pa: number };
        shortWoba?: number;
        restedWoba?: number;
        restTag?: string;
        sprayStyle?: {
          leftPct: number;
          centerPct: number;
          rightPct: number;
          ofPct: number;
          tag: string;
        };
        multiHit?: {
          games: number;
          cnt: number;
          pct: number;
          rbiPerG: number;
          tag: string;
        };
        speedOps?: {
          sb: number;
          cs: number;
          sbPct: number | null;
          ifh: number;
          sac: number;
          bunt: number;
          tag: string;
        };
      }
    >;
  };
  errorAnalytics?: {
    leagueCurve: { key: string; label: string; g: number; w: number; winPct: number }[];
    posBreakdown: { pos: string; count: number; pct: number }[];
    inningRisk: { inning: number; count: number; pct: number }[];
    typeShare: { fieldPct: number; throwPct: number };
    teamDefenseBySeason: Record<
      string,
      Record<
        string,
        {
          div: string;
          g: number;
          e: number;
          ePerG: number;
          zeroErrG: number;
          zeroErrW: number;
          zeroErrWinPct: number | null;
          twoPlusG: number;
          twoPlusW: number;
          twoPlusWinPct: number | null;
          roeForced: number;
          roeForcedPerG: number;
          dpTurned: number;
          dpPerG: number;
          unearnedPct: number | null;
          weakPos: string[];
          throwPct: number | null;
          posCounts: Record<string, number>;
          titles: string[];
        }
      >
    >;
    teamTitlesHall: {
      season: number;
      div: string;
      award: string;
      emoji: string;
      team: string;
      metric: string;
    }[];
    batterRoe: Record<
      string,
      {
        pa: number;
        roe: number;
        ifh: number;
        roePct: number;
        obpOff: number;
        obpEff: number;
        obpGain: number;
      }
    >;
    pitcherLuck: Record<
      string,
      {
        ipOuts: number;
        r: number;
        er: number;
        unearned: number;
        unearnedPct: number;
        era7: number;
        ra7: number;
      }
    >;
  };
  teamReliance?: Record<
    string,
    {
      g: number;
      entropyPct: number;
      balanceTag: string;
      topCore: { pid: string; name: string; pa: number; attPct: number; deltaR7: number }[];
    }
  >;
  oppAdj?: Record<string, { delta: number; den: number }>;
}

export interface StadiumSummary {
  stadium: string;
  stadium_norm: string;
  seasons: string[];
  games: number;
  avg_r_per_game: number | null;
  avg_r_per_7: number | null;
  h_per_game: number | null;
  hr_per_game: number | null;
  d2_per_game: number | null;
  d3_per_game: number | null;
  e_per_game: number | null;
  sb_per_game: number | null;
  so_per_game: number | null;
  cold_pct: number | null;
  extra_pct: number | null;
  unearned_pct: number | null;
  /** 구장별 홈런 분류 실측 (장외홈런·그라운드홈런·장외 비율 %) */
  hr_otf?: number;
  hr_ground?: number;
  hr_otf_pct?: number | null;
}

export interface SprayBucket {
  pa: number;
  dir: Record<string, number>;
  zone: Record<string, number>;
  hit_dir: Record<string, number>;
  out_dir: Record<string, number>;
  xbh_dir: Record<string, number>;
  hr_dir: Record<string, number>;
  bb_type: Record<string, number>;
  out: Record<string, number>;
  events: Record<string, number>;
  ow: number;
  lh: number;
  ifh: number;
  bnt: number;
  foul: number;
  hr_otf?: number;
  hr_g?: number;
  bips?: Record<string, number>;
}

export interface PitcherBipBucket {
  games: number;
  bf: number;
  dir: Record<string, number>;
  bb_type: Record<string, number>;
  out: Record<string, number>;
  bips?: Record<string, number>;
}

export interface PlayerBoxMeta {
  name: string;
  names_seen: string[];
  clubs_by_season: Record<string, string[]>;
  back_nums_by_season: Record<string, string[]>;
  pos_starts: Record<string, number>;
  pos_all: Record<string, number>;
  slots: Record<string, number>;
  g_bat: number;
  g_pit: number;
  gs_pit: number;
  gr_pit: number;
  cg_pit: number;
  sho_pit: number;
  mvp_count: number;
  hr_otf?: number;
  hr_g?: number;
  is_two_way: boolean;
  first_date: string | null;
  last_date: string | null;
}

export interface LineupDefenseClub {
  name: string;
  /** p[pidx] = player_id */
  p: string[];
  /** season -> [[pidx, [[posIdx, g, estE, errFreeG, chances?], ...]], ...] */
  ps: Record<string, [number, [number, number, number, number, number?][]][]>;
  /**
   * season -> [[pidx, posIdx, wStart?], ...] 최근성 가중 P(start) 상위 10인 기본 라인업 (타순 순)
   * wStart: 최근성 지수감쇠(H=120일) 가중 선발률 (0~1)
   */
  ds: Record<string, [number, number, number?][]>;
  /** season -> [[pidx, avgSlot, modeSlot], ...] 선발 출전 기준 평균·최빈 타순 */
  sl?: Record<string, [number, number, number][]>;
  /** season -> 1=지명타자(DH) 주력, 0=투수 타격(P) 주력 */
  fmt?: Record<string, number>;
  /** season -> [[pidx, n], ...] 포지션=None·같은 포지션 중복 선발로 포지션이 확정되지 않은 선발 횟수 */
  um?: Record<string, [number, number][]>;
}

export interface Wrapped2026RawData {
  meta: {
    version: number;
    season: number;
    generatedAt: string;
    minPa: number;
    savantMinPa: number;
    defMinG: number;
    defShrink: number;
    pitcherMinOuts: number;
    teams: string[];
    stadiums: string[];
    leagues: string[];
    leagueCodes: string[];
    timeTags: string[];
    officialBatterMetrics: { key: string; label: string; higherIsBetter: boolean }[];
    savantBatterTools: { key: string; label: string; metric: string; desc: string }[];
    savantPitcherTools: { key: string; label: string; metric: string; desc: string }[];
    officialPitcherMetrics: { key: string; label: string; higherIsBetter: boolean }[];
    description?: string;
  };
  batters: Record<string, any[]>;
  pitchers: Record<string, any[]>;
}

export interface LineupDefenseData {
  meta: {
    version: number;
    generatedAt: string;
    seasons: string[];
    positions: string[];
    description?: string;
    /** 최근성 지수감쇠 반감기(일) — game_date 기준 (기본 H=120일) */
    recency?: { halfLifeDays: number; anchor?: string };
    /** 수비 배정 목적함수: EDRS + 경험 안정화 항 상수 */
    scoring?: { expWeight?: number; expCap?: number; primaryBonus?: number };
    /** 포지션별 Gamma-Poisson EB 사전 경기수 K_pos (pooled marginal MLE, [10,80] 안정화) */
    kPos?: Record<string, number>;
    kPosMle?: Record<string, number>;
    /** 실책 1개당 실점 R_per_E (연도별·3년 pooled OLS) */
    rPerE?: { pooled: number; seasons?: Record<string, number> };
    fields?: Record<string, string>;
  };
  /** season -> positions 순서의 리그 평균 추정 실책/선발경기 */
  lgPos: Record<string, number[]>;
  /** season -> positions 순서의 리그 평균 타구 기회/선발경기 */
  lgCh?: Record<string, number[]>;
  /** season -> positions 순서의 리그 평균 추정 실책/타구 기회 */
  muCh?: Record<string, number[]>;
  /** season -> teamName -> club_id */
  teamMap: Record<string, Record<string, string>>;
  clubs: Record<string, LineupDefenseClub>;
}

const cache: {
  priors?: Promise<MathPriorsData | null>;
  forecasts?: Promise<MathForecastsData | null>;
  graph?: Promise<MathGraphData | null>;
  gameMl?: Promise<GameMlInsightsData | null>;
  spray?: Promise<Record<string, Record<string, SprayBucket>> | null>;
  playersMeta?: Promise<Record<string, PlayerBoxMeta> | null>;
  pitcherBip?: Promise<Record<string, Record<string, PitcherBipBucket>> | null>;
  stadiums?: Promise<Record<string, StadiumSummary> | null>;
  lineupDefense?: Promise<LineupDefenseData | null>;
  wrapped2026?: Promise<Wrapped2026RawData | null>;
  lineage?: Promise<any | null>;
  playoffSummary?: Promise<any | null>;
  traitsMap?: Promise<any | null>;
  officialRanks?: Promise<any | null>;
  playerSplitsIndex?: Promise<PlayerSplitsIndex | null>;
} = {};

// 빌드 시 vite.config.ts define 으로 자동 주입 (VITE_CACHE_TAG → git short SHA → 타임스탬프)
const DATA_CACHE_TAG = __BUILD_CACHE_TAG__;

async function fetchJsonPath<T>(relPath: string): Promise<T | null> {
  const sep = relPath.includes('?') ? '&' : '?';
  const url = `${import.meta.env.BASE_URL}data/${relPath}${sep}v=${DATA_CACHE_TAG}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return (await res.json()) as T;
    } catch {
      // retry once
    }
  }
  return null;
}

function cachedLoad<K extends keyof typeof cache>(
  key: K,
  relPath: string
): NonNullable<(typeof cache)[K]> {
  if (!cache[key]) {
    const p = fetchJsonPath<any>(relPath).then((data) => {
      if (data == null) cache[key] = undefined;
      return data;
    });
    cache[key] = p as (typeof cache)[K];
  }
  return cache[key] as NonNullable<(typeof cache)[K]>;
}

export function loadMathPriors(): Promise<MathPriorsData | null> {
  return cachedLoad('priors', 'math/math_priors.json');
}

export function loadMathForecasts(): Promise<MathForecastsData | null> {
  return cachedLoad('forecasts', 'math/math_forecasts.json');
}

export function loadMathGraph(): Promise<MathGraphData | null> {
  return cachedLoad('graph', 'math/math_graph.json');
}

export function loadGameMlInsights(): Promise<GameMlInsightsData | null> {
  return cachedLoad('gameMl', 'math/game_ml_insights.json');
}

const sprayShardPromises = new Map<string, Promise<Record<string, Record<string, SprayBucket>> | null>>();

/**
 * 타구 방향 스프레이 요약은 선수 ID 첫 2자(소문자) 샤드로 분할되어 있다
 * (public/data/games/spray/{prefix}.json). 전체 8.5MB 대신 필요한 선수의 샤드만 받는다.
 */
export function sprayShardPrefix(playerId: string): string {
  return String(playerId || '')
    .trim()
    .slice(0, 2)
    .toLowerCase();
}

function loadSprayShard(prefix: string): Promise<Record<string, Record<string, SprayBucket>> | null> {
  const cached = sprayShardPromises.get(prefix);
  if (cached) return cached;
  const promise = fetchJsonPath<Record<string, Record<string, SprayBucket>>>(`games/spray/${prefix}.json`).then(
    (data) => {
      if (data == null) sprayShardPromises.delete(prefix); // 실패 시 재시도 가능하게
      return data;
    }
  );
  sprayShardPromises.set(prefix, promise);
  return promise;
}

export async function loadSprayForPlayers(
  playerIds: string[]
): Promise<Record<string, Record<string, SprayBucket>> | null> {
  const prefixes = Array.from(
    new Set(playerIds.map(sprayShardPrefix).filter((prefix) => prefix.length === 2))
  );
  if (prefixes.length === 0) return {};
  const shards = await Promise.all(prefixes.map((prefix) => loadSprayShard(prefix)));
  if (shards.every((shard) => shard == null)) return null;
  const merged: Record<string, Record<string, SprayBucket>> = {};
  for (const shard of shards) {
    if (!shard) continue;
    Object.assign(merged, shard);
  }
  return merged;
}

export function loadPlayersMeta(): Promise<Record<string, PlayerBoxMeta> | null> {
  return cachedLoad('playersMeta', 'games/players_meta.json');
}

export function loadPitcherBipSolo(): Promise<Record<string, Record<string, PitcherBipBucket>> | null> {
  return cachedLoad('pitcherBip', 'games/pitcher_bip_solo.json');
}

export function loadStadiums(): Promise<Record<string, StadiumSummary> | null> {
  return cachedLoad('stadiums', 'games/stadiums.json');
}

/** 박스스코어 선발 라인업·추정 실책 요약 (경량 ~110KB) */
export function loadLineupDefense(): Promise<LineupDefenseData | null> {
  return cachedLoad('lineupDefense', 'games/lineup_defense.json');
}

/** 2026 Savant 백분위 + 2026 Wrapped 요약 (경량 ~170KB, 실패/없음 시 null) */
export function loadWrapped2026(): Promise<Wrapped2026RawData | null> {
  return cachedLoad('wrapped2026', 'games/wrapped_2026.json');
}

/** C3 구단 개명 계보 + 우승/준우승 (public/data/games/team_lineage.json) */
export function loadTeamLineage(): Promise<any | null> {
  return cachedLoad('lineage', 'games/team_lineage.json');
}

/** 포스트시즌(가을야구) 통산 요약 (public/data/playoff_summary.json) */
export function loadPlayoffSummary(): Promise<any | null> {
  return cachedLoad('playoffSummary', 'playoff_summary.json');
}

/** 선수 투타 유형 배지 맵 (public/data/games/player_traits_map.json) */
export function loadPlayerTraitsMap(): Promise<any | null> {
  return cachedLoad('traitsMap', 'games/player_traits_map.json');
}

/** 선수 스플릿 샤드 인덱스 (public/data/games/splits/index.json — meta + 샤드 목록, ~9KB) */
export function loadPlayerSplitsIndex(): Promise<PlayerSplitsIndex | null> {
  return cachedLoad('playerSplitsIndex', 'games/splits/index.json');
}

const playerSplitShardPromises = new Map<string, Promise<Record<string, PlayerSplitsRawEntry> | null>>();

/**
 * 선수 스플릿은 선수 ID 앞 2자(소문자) 샤드로 분할되어 있다
 * (public/data/games/splits/{prefix}.json). 전체 2.2MB(player_splits.json) 대신
 * 그 접두사 선수만 담긴 샤드 1개(수 KB)만 받는다.
 */
export function playerSplitShardPrefix(playerId: string): string {
  const prefix = String(playerId || '')
    .trim()
    .slice(0, 2)
    .toLowerCase();
  return prefix.length >= 2 ? prefix : prefix.padEnd(2, '_');
}

export function loadPlayerSplitShard(
  prefix: string
): Promise<Record<string, PlayerSplitsRawEntry> | null> {
  const cached = playerSplitShardPromises.get(prefix);
  if (cached) return cached;
  const promise = fetchJsonPath<Record<string, PlayerSplitsRawEntry>>(
    `games/splits/${encodeURIComponent(prefix)}.json`
  ).then((data) => {
    if (data == null) playerSplitShardPromises.delete(prefix); // 실패 시 재시도 가능하게
    return data;
  });
  playerSplitShardPromises.set(prefix, promise);
  return promise;
}

/** 협회 공식 팀 순위(공격·수비) 랭킹 (public/data/team_rankings_official.json) */
export function loadTeamRankingsOfficial(): Promise<any | null> {
  return cachedLoad('officialRanks', 'team_rankings_official.json');
}

/** Resolve best stratum key (e.g. "2026|37") from season & league metadata */
export function resolveStratumKey(
  priors: MathPriorsData | null,
  season?: { year?: string | number; leagueGroupCode?: string; league?: string } | null,
): string {
  if (!priors) return `${FALLBACK_LATEST_SEASON}|37`;
  const keys = Object.keys(priors.batterPriors).sort();
  if (keys.length === 0) return `${FALLBACK_LATEST_SEASON}|37`;
  const yr = season?.year ? String(season.year) : String(priors.meta.latestYear);
  const code = season?.leagueGroupCode ? String(season.leagueGroupCode) : '';
  if (code && priors.batterPriors[`${yr}|${code}`]) return `${yr}|${code}`;
  // Fallback: match latest year + division family (37=북원, 38=영서)
  const isBukwon = (season?.league || '').includes('북원');
  const isYeongseo = (season?.league || '').includes('영서');
  const latestYr = String(priors.meta.latestYear);
  if (isBukwon && priors.batterPriors[`${latestYr}|37`]) return `${latestYr}|37`;
  if (isYeongseo && priors.batterPriors[`${latestYr}|38`]) return `${latestYr}|38`;
  const sameYear = keys.filter((k) => k.startsWith(`${yr}|`));
  if (sameYear.length > 0) return sameYear[0];
  return keys[keys.length - 1];
}

/** Empirical-Bayes shrunk 7-outcome batter PA probabilities: [1B, 2B, 3B, HR, BB_HBP, SO, OUT] */
export function buildBatterOutcomeProbs(
  stats: { ab: number; h: number; d2: number; d3: number; hr: number; bb: number; hbp: number; so: number; sf?: number },
  dirAlpha?: number[],
): number[] {
  const alpha = dirAlpha && dirAlpha.length === 7 ? dirAlpha : [14, 3.5, 0.7, 1.5, 9, 11, 20];
  const s1 = Math.max(0, stats.h - stats.d2 - stats.d3 - stats.hr);
  const bipOut = Math.max(0, stats.ab - stats.h - stats.so + (stats.sf || 0));
  const raw = [s1, stats.d2, stats.d3, stats.hr, stats.bb + stats.hbp, stats.so, bipOut];
  const post = raw.map((v, i) => v + alpha[i]);
  const sum = post.reduce((acc, v) => acc + v, 0) || 1;
  return post.map((v) => v / sum);
}

/** Empirical-Bayes shrunk 7-outcome pitcher PA probabilities projected onto batter 7-outcome basis */
export function buildPitcherOutcomeProbs(
  stats: { outs: number; h: number; hr: number; bb: number; hbp: number; so: number },
  pitcherAlpha?: number[],
  leagueBatterPi?: number[],
): number[] {
  const pAlpha = pitcherAlpha && pitcherAlpha.length === 5 ? pitcherAlpha : [16, 1.5, 11, 11, 20];
  const lgPi = leagueBatterPi && leagueBatterPi.length === 7 ? leagueBatterPi : [0.22, 0.06, 0.01, 0.025, 0.15, 0.18, 0.355];
  const nonHrH = Math.max(0, stats.h - stats.hr);
  const bipOut = Math.max(0, stats.outs - stats.so);
  const raw5 = [nonHrH, stats.hr, stats.bb + stats.hbp, stats.so, bipOut];
  const post5 = raw5.map((v, i) => v + pAlpha[i]);
  const sum5 = post5.reduce((acc, v) => acc + v, 0) || 1;
  const p5 = post5.map((v) => v / sum5);
  // Split non-HR hits into 1B / 2B / 3B using league proportions
  const lgNonHr = Math.max(1e-6, lgPi[0] + lgPi[1] + lgPi[2]);
  return [
    p5[0] * (lgPi[0] / lgNonHr),
    p5[0] * (lgPi[1] / lgNonHr),
    p5[0] * (lgPi[2] / lgNonHr),
    p5[1],
    p5[2],
    p5[3],
    p5[4],
  ];
}
