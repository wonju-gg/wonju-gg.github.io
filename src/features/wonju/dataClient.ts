/**
 * 프론트엔드 단일 데이터 접근 창구 (Repository Façade)
 *
 * 화면 컴포넌트는 개별 fetch/로더를 직접 부르지 않고 이 모듈만 바라본다.
 * 내부적으로는 기존 검증된 로더(`mathData.ts` · `playerSplits.ts` · `goldGlove.ts` · `badges.ts`)를
 * 그대로 감싸므로 기존 UI 동작·캐시 의미는 바뀌지 않는다.
 *
 * - 인메모리 Promise 캐시: 같은 파일을 여러 화면에서 불러도 네트워크 요청은 1회.
 * - 실패(null/throw) 시 캐시를 비워 다음 진입에서 재시도할 수 있다.
 * - public/data/manifest.json 이 데이터 계약·sha256·시즌 범위 규칙의 기준이다.
 */

import {
  loadPlayerTraitsMap,
  loadTeamLineage,
  loadWrapped2026,
  type Wrapped2026RawData
} from './math/mathData';
import { loadPlayerSplit, type PlayerSplits } from './playerSplits';
import { loadGoldGlove, type GoldGloveData } from './goldGlove';
import { loadPlayerBadges, type PlayerBadgesRawData } from './badges';
import {
  normalizeEmblemManifest,
  normalizeScheduleData,
  type EmblemManifest,
  type ScheduleUpcomingData
} from './schedule';
import { dataFileUrl } from './dataCache';
import { normalizeTeamOfficers, type TeamOfficersData } from './teamOfficers';

/** public/data/manifest.json — scripts/pipeline.py --manifest 산출 */
export interface DataManifestFile {
  contract: string;
  path: string;
  size_bytes: number;
  sha256: string;
  schema_version: number;
  verified_at: string;
  excluded_seasons: number[];
  exclusion_rule?: string;
  counts?: Record<string, number | null>;
}

export interface DataManifest {
  schema_version: number;
  generated_at: string;
  generated_by?: string;
  excluded_seasons: number[];
  contract_version?: string;
  files: Record<string, DataManifestFile>;
  summary: {
    file_count: number;
    total_bytes: number;
    counts: Record<string, number | null>;
  };
}

/** public/data/games/team_lineage.json — 구단 개명 계보 */
export interface TeamLineageClub {
  club_id: string;
  name: string;
  names: string[];
  runs: { name: string; first: string; last: string }[];
  firstSeason: string | null;
  lastSeason: string | null;
  championships: { season: number; league: string; label: string }[];
  runnerUps: { season: number; league: string; label: string }[];
  champCount: number;
  runnerUpCount: number;
  renamed: boolean;
}

export interface TeamLineageData {
  meta: {
    description?: string;
    clubs?: number;
    renamed?: number;
    pending?: { season: number; league_label?: string; final_score?: string; status?: string }[];
    note?: string;
  };
  clubs: TeamLineageClub[];
}

/** public/data/games/player_traits_map.json — 선수 투타 유형 맵 */
export interface PlayerTraitsMapData {
  meta: { count?: number };
  players: Record<
    string,
    { hand?: string; t?: string; b?: string; c?: number; n?: string; [key: string]: unknown }
  >;
}

async function fetchDataJson<T>(relPath: string): Promise<T | null> {
  // 파일별 sha256 앞 8자 해시(없으면 빌드 태그 폴백) — dataCache.ts
  const url = dataFileUrl(relPath);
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

const inflight = new Map<string, Promise<unknown>>();

function memo<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = loader()
    .then((value) => {
      if (value == null) inflight.delete(key);
      return value;
    })
    .catch((err) => {
      inflight.delete(key);
      throw err;
    });
  inflight.set(key, promise);
  return promise;
}

/** 선수 1명 스플릿 — 해당 ID 앞 2자 샤드 1개만 fetch + 캐시 (전체 player_splits.json 2.2MB 미사용) */
export function getPlayerSplit(id: string): Promise<PlayerSplits | null> {
  return memo(`playerSplit:${id}`, () => loadPlayerSplit(id));
}

/** 골든글러브 시즌×포지션 후보 (lazy 로드) */
export function getGoldGlove(): Promise<GoldGloveData> {
  return memo('goldGlove', () => loadGoldGlove());
}

/** 칭호·업적 배지 + 배지 카탈로그 (프로필 진입 시 lazy 로드) */
export function getPlayerBadges(): Promise<PlayerBadgesRawData | null> {
  return memo('playerBadges', () => loadPlayerBadges());
}

/** 2026 Savant 백분위 + 2026 Wrapped 원본 (경량) */
export function getWrapped2026(): Promise<Wrapped2026RawData | null> {
  return memo('wrapped2026', () => loadWrapped2026());
}

/** 구단 개명 계보 + 우승/준우승 (team_lineage.json) */
export function getTeamLineage(): Promise<TeamLineageData | null> {
  return memo('teamLineage', () => loadTeamLineage() as Promise<TeamLineageData | null>);
}

/** 선수 투타 유형 배지 맵 (player_traits_map.json) */
export function getPlayerTraitsMap(): Promise<PlayerTraitsMapData | null> {
  return memo('playerTraitsMap', () => loadPlayerTraitsMap() as Promise<PlayerTraitsMapData | null>);
}

/** 시즌 타이틀(1위·2위 배지) (games/gym_leaders.json) — 홈 카드·프로필·랭킹 표에서 지연 로드 */
export function loadGymLeadersData<T = any>(): Promise<T | null> {
  return memo('gymLeaders', () => fetchDataJson<T>('games/gym_leaders.json'));
}

/** 2027+ 월간 MVP (games/monthly_mvp.json) — 2027년 3월 개막 전에는 months: [] 대기 상태 */
export function loadMonthlyMvpData<T = any>(): Promise<T | null> {
  return memo('monthlyMvp', () => fetchDataJson<T>('games/monthly_mvp.json'));
}

/** 프로필 `최근 5경기 폼` — games/recent_form/{연도}.json (선수의 최신 시즌 파일 1개만 로드) */
export function loadRecentFormSeason<T = any>(year: string): Promise<T | null> {
  return memo(`recentForm:${year}`, () => fetchDataJson<T>(`games/recent_form/${year}.json`));
}

/**
 * V3 E-02 — 경기 박스스코어·개인 게임로그 경량 샤드 (games/boxscores_{연도}.json · 2026+ 시즌만)
 *   · 프로필 「기록」 탭을 열 때만 호출된다(첫 진입 요청 0).
 *   · 성공 시 Promise 캐시 유지 → 박스스코어 시트를 열어도 추가 요청 0.
 *   · 실패(null) 시 캐시를 비워 `다시 시도` 에서 재요청할 수 있다.
 */
export function loadGameBoxscoresSeason<T = any>(year: string): Promise<T | null> {
  return memo(`gameBoxscores:${year}`, () => fetchDataJson<T>(`games/boxscores_${year}.json`));
}

/** 티어 변동 스냅샷(직전 상태) — data/tier_snapshot_prev.json (변동 없으면 배지 0) */
export function loadTierSnapshotPrev<T = any>(): Promise<T | null> {
  return memo('tierSnapshotPrev', () => fetchDataJson<T>('tier_snapshot_prev.json'));
}

/** 2027 경기일정 (games/schedule_upcoming.json) — 비어 있으면 games: [] (공지 대기) */
export function getScheduleUpcoming(): Promise<ScheduleUpcomingData | null> {
  return memo('scheduleUpcoming', () =>
    fetchDataJson<unknown>('games/schedule_upcoming.json').then((raw) => {
      if (raw == null) return null;
      return normalizeScheduleData(raw);
    })
  );
}

/** 게임원 락커룸 구단 임원(감독·단장) — team_officers.json (주간 배치 갱신 · lazy + 캐시) */
export function getTeamOfficers(): Promise<TeamOfficersData | null> {
  return memo('teamOfficers', () =>
    fetchDataJson<unknown>('team_officers.json').then((raw) =>
      raw == null ? null : normalizeTeamOfficers(raw)
    )
  );
}

/** 게임원 팀 엠블럼 자체 저장 매핑 (public/emblems/manifest.json) — 실패 시 null → 이니셜 배지 폴백 */
export function getEmblemManifest(): Promise<EmblemManifest | null> {
  return memo('emblemManifest', async () => {
    const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
    const url = `${base}emblems/manifest.json`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(url);
        if (res.ok) return normalizeEmblemManifest(await res.json());
      } catch {
        // retry once
      }
    }
    return null;
  });
}

