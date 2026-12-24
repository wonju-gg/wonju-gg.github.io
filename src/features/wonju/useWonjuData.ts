import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MOCK_BATTERS,
  MOCK_PITCHERS,
  groupBatterSeasons,
  groupPitcherSeasons
} from './domain';

export type WonjuDataStatus = 'loading' | 'live' | 'empty' | 'fallback';

/** public/data/web/seasons/index.json — 연도별 분할 번들 매니페스트(경량) */
export interface SeasonsIndex {
  version?: number;
  cutoffYear: number;
  latestYear: number;
  years: number[];
  counts?: Record<string, [number, number]>;
}

/** public/data/web/seasons/players.json — 선수→보유 연도 매핑 + 검색/선택용 디렉터리 */
export interface PlayersIndex {
  version?: number;
  cutoffYear?: number;
  playerYears: Record<string, { B?: number[]; P?: number[] }>;
  /** [id, name, "B"|"P", latestYear, latestTeam, backNumber|null, teams?] */
  players: any[][];
}

const DATA_BASE = `${import.meta.env.BASE_URL}data/`;

/** 연도 번들 index.json 은 meta.json(lastUpdated) 을 기다리지 않고 빌드 태그로 버전을 붙여
 *  동시에 받는다 → 홈 초기 로드 네트워크 왕복 1회 절약. 데이터가 바뀌면 빌드마다 태그가 바뀐다. */
const SEASONS_CACHE_TAG = (() => {
  try {
    return typeof __BUILD_CACHE_TAG__ !== 'undefined' ? String(__BUILD_CACHE_TAG__) : '1';
  } catch {
    return '1';
  }
})();

async function fetchJsonUrl<T>(url: string, signal?: AbortSignal, cache?: RequestCache): Promise<T> {
  const res = await fetch(url, { signal, cache });
  if (!res.ok) throw new Error(`${url} request failed: ${res.status}`);
  return (await res.json()) as T;
}

function mergeGroupedPlayers(recent: any[], archive: any[], isPitcher: boolean): any[] {
  const byId = new Map<string, any>();
  for (const player of recent) byId.set(player.id, player);

  for (const arcPlayer of archive) {
    const existing = byId.get(arcPlayer.id);
    if (!existing) {
      byId.set(arcPlayer.id, arcPlayer);
      continue;
    }
    const seasons = [...existing.seasons, ...arcPlayer.seasons].sort(
      (a: any, b: any) =>
        Number(b.year) - Number(a.year) ||
        (b.g || 0) - (a.g || 0) ||
        (isPitcher ? (b.outs || 0) - (a.outs || 0) : (b.pa || 0) - (a.pa || 0))
    );
    const latestWithNum = seasons.find((s: any) => s.backNumber != null);
    byId.set(arcPlayer.id, {
      ...existing,
      name: seasons[0]?.name || existing.name,
      backNumber: latestWithNum?.backNumber ?? existing.backNumber ?? arcPlayer.backNumber,
      ...(isPitcher
        ? { era_eligible: existing.era_eligible || arcPlayer.era_eligible }
        : {}),
      seasons
    });
  }

  return [...byId.values()];
}

function yearsFromPlayers(batters: any[], pitchers: any[]): number[] {
  const set = new Set<number>();
  for (const p of [...batters, ...pitchers]) {
    for (const s of p.seasons || []) {
      const y = Number(s.year);
      if (Number.isFinite(y)) set.add(y);
    }
  }
  return [...set].sort((a, b) => b - a);
}

export function useWonjuData() {
  const [playerData, setPlayerData] = useState<{ batters: any[]; pitchers: any[] }>({
    batters: MOCK_BATTERS,
    pitchers: MOCK_PITCHERS
  });
  const [dataStatus, setDataStatus] = useState<WonjuDataStatus>('loading');
  const [archiveLoaded, setArchiveLoaded] = useState(false);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveCutoffYear, setArchiveCutoffYear] = useState<number>(2025);
  const [availableYears, setAvailableYears] = useState<number[]>([]);
  const [loadedYears, setLoadedYears] = useState<number[]>([]);
  const [playersIndex, setPlayersIndex] = useState<PlayersIndex | null>(null);
  const [playersIndexLoaded, setPlayersIndexLoaded] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [mlInsights, setMlInsights] = useState<any>(null);
  const [loadWarning, setLoadWarning] = useState<string | null>(null);

  const metaRef = useRef<{ ver: string; batters: any[]; pitchers: any[] } | null>(null);
  const verRef = useRef<string>('1');
  const cutoffRef = useRef<number>(2025);
  const yearsRef = useRef<number[]>([]);
  const recordsRef = useRef<Map<number, { b: any[]; p: any[] }>>(new Map());
  const yearPromisesRef = useRef<Map<number, Promise<void>>>(new Map());
  const pendingRef = useRef<number>(0);
  const archiveLoadedRef = useRef<boolean>(false);
  const legacyModeRef = useRef<boolean>(false);
  const legacyArchiveDoneRef = useRef<boolean>(false);
  const legacyArchivePromiseRef = useRef<Promise<void> | null>(null);
  const playersIndexRef = useRef<PlayersIndex | null>(null);
  const playersIndexPromiseRef = useRef<Promise<PlayersIndex | null> | null>(null);
  const mlInsightsPromiseRef = useRef<Promise<void> | null>(null);
  const mlInsightsLoadedRef = useRef(false);
  const mountedRef = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);

  const markArchiveLoaded = useCallback((value: boolean) => {
    archiveLoadedRef.current = value;
    setArchiveLoaded(value);
  }, []);

  /**
   * recordsRef 에 쌓인 연도별 원본 레코드로 batters/pitchers 를 재구성한다.
   * - recent(cutoffYear 이상)와 archive(미만)를 각각 기존과 같은 순서로 묶어 group → merge
   * - 모든 연도가 로드되면 기존 통짜 로드(seasons_recent + seasons_archive)와 완전히 동일한 결과
   */
  const rebuildPlayers = useCallback(() => {
    const cutoff = cutoffRef.current;
    const years = Array.from(recordsRef.current.keys()).sort((a, b) => a - b);
    const recentB: any[] = [];
    const recentP: any[] = [];
    const archB: any[] = [];
    const archP: any[] = [];
    for (const y of years) {
      const rec = recordsRef.current.get(y);
      if (!rec) continue;
      if (y >= cutoff) {
        for (const r of rec.b) recentB.push(r);
        for (const r of rec.p) recentP.push(r);
      } else {
        for (const r of rec.b) archB.push(r);
        for (const r of rec.p) archP.push(r);
      }
    }
    const baseB = groupBatterSeasons(recentB);
    const baseP = groupPitcherSeasons(recentP);
    const arcB = groupBatterSeasons(archB);
    const arcP = groupPitcherSeasons(archP);
    const batters = mergeGroupedPlayers(baseB, arcB, false);
    const pitchers = mergeGroupedPlayers(baseP, arcP, true);
    metaRef.current = { ver: verRef.current, batters, pitchers };
    setPlayerData({ batters, pitchers });
    setLoadedYears(years);
    const allYears = yearsRef.current;
    markArchiveLoaded(allYears.length > 0 && allYears.every((y) => recordsRef.current.has(y)));
  }, [markArchiveLoaded]);

  /** 연도 1개 로드(진행 중이면 같은 프로미스 공유, 실패 시 재시도 가능) */
  const loadYear = useCallback((year: number): Promise<void> => {
    const cached = yearPromisesRef.current.get(year);
    if (cached) return cached;
    const signal = controllerRef.current?.signal;
    const url = `${DATA_BASE}web/seasons/${year}.json?v=${SEASONS_CACHE_TAG}`;
    const promise = (async () => {
      let lastErr: any = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const res = await fetch(url, { signal });
          if (!res.ok) throw new Error(`seasons/${year}.json request failed: ${res.status}`);
          const payload = await res.json();
          if (!Array.isArray(payload?.b) || !Array.isArray(payload?.p)) {
            throw new Error(`seasons/${year}.json format invalid`);
          }
          recordsRef.current.set(year, { b: payload.b, p: payload.p });
          return;
        } catch (err: any) {
          lastErr = err;
          if (err?.name === 'AbortError') throw err;
        }
      }
      throw lastErr || new Error(`seasons/${year}.json load failed`);
    })();
    const tracked = promise.catch((err) => {
      yearPromisesRef.current.delete(year);
      throw err;
    });
    yearPromisesRef.current.set(year, tracked);
    return tracked;
  }, []);

  /** 기존(단일) 아카이브 번들 폴백 — index.json 이 없을 때만 사용 */
  const loadLegacyArchive = useCallback((): Promise<void> => {
    if (legacyArchiveDoneRef.current) return Promise.resolve();
    if (legacyArchivePromiseRef.current) return legacyArchivePromiseRef.current;
    const base = metaRef.current;
    if (!base) return Promise.resolve();

    setArchiveLoading(true);
    const signal = controllerRef.current?.signal;
    const promise = fetchJsonUrl<any>(`${DATA_BASE}web/seasons_archive.json?v=${base.ver}`, signal)
      .then((arc) => {
        if (!mountedRef.current) return;
        if (!Array.isArray(arc?.b) || !Array.isArray(arc?.p)) {
          setLoadWarning('과거 시즌(2008~2024) 데이터 형식이 올바르지 않아 최신 시즌만 표시합니다.');
          legacyArchiveDoneRef.current = true;
          markArchiveLoaded(true);
          return;
        }
        const arcBatters = groupBatterSeasons(arc.b);
        const arcPitchers = groupPitcherSeasons(arc.p);
        const batters = mergeGroupedPlayers(base.batters, arcBatters, false);
        const pitchers = mergeGroupedPlayers(base.pitchers, arcPitchers, true);
        setPlayerData({ batters, pitchers });
        const years = yearsFromPlayers(batters, pitchers);
        setAvailableYears(years);
        setLoadedYears(years);
        legacyArchiveDoneRef.current = true;
        markArchiveLoaded(true);
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || !mountedRef.current) return;
        console.warn('seasons_archive.json 로드 실패:', err);
        setLoadWarning('과거 시즌(2008~2024) 기록을 불러오지 못해 최신 시즌 기록만 표시합니다.');
        legacyArchiveDoneRef.current = true;
        markArchiveLoaded(true);
      })
      .finally(() => {
        if (mountedRef.current) setArchiveLoading(false);
      });

    legacyArchivePromiseRef.current = promise;
    return promise;
  }, [markArchiveLoaded]);

  /** 지정한 연도들만 로드(없는 연도는 무시). 이미 로드됐거나 진행 중인 요청은 공유한다. */
  const ensureYearsLoaded = useCallback(
    async (years: number[]): Promise<void> => {
      if (legacyModeRef.current) {
        await loadLegacyArchive();
        return;
      }
      const allYears = yearsRef.current;
      const valid = Array.from(
        new Set(years.map((y) => Number(y)).filter((y) => Number.isFinite(y) && allYears.includes(y)))
      );
      if (valid.length === 0) return;

      const pending: Promise<void>[] = [];
      let startedAny = false;
      for (const y of valid) {
        if (recordsRef.current.has(y)) continue;
        const existing = yearPromisesRef.current.get(y);
        if (existing) {
          pending.push(existing);
          continue;
        }
        pending.push(loadYear(y));
        startedAny = true;
      }
      if (pending.length === 0) return;

      pendingRef.current += 1;
      setArchiveLoading(true);
      let hasFailure = false;
      try {
        const results = await Promise.allSettled(pending);
        for (const r of results) {
          if (r.status === 'rejected') {
            const err: any = r.reason;
            if (err?.name === 'AbortError') continue;
            hasFailure = true;
            console.warn('시즌 분할 번들 로드 실패:', err);
          }
        }
        if (!mountedRef.current) return;
        if (hasFailure) {
          setLoadWarning((prev) => prev || '과거 시즌 데이터 일부를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
        }
        if (startedAny || results.some((r) => r.status === 'fulfilled')) {
          rebuildPlayers();
        }
      } finally {
        pendingRef.current = Math.max(0, pendingRef.current - 1);
        if (mountedRef.current) setArchiveLoading(pendingRef.current > 0);
      }
    },
    [loadLegacyArchive, loadYear, rebuildPlayers]
  );

  /** 모든 연도(아카이브 포함) 로드 */
  const ensureArchiveLoaded = useCallback((): Promise<void> => {
    if (legacyModeRef.current) {
      if (legacyArchiveDoneRef.current || archiveLoadedRef.current) return Promise.resolve();
      return loadLegacyArchive();
    }
    if (archiveLoadedRef.current) return Promise.resolve();
    return ensureYearsLoaded(yearsRef.current);
  }, [ensureYearsLoaded, loadLegacyArchive]);

  /** players.json (선수→연도 매핑 + 디렉터리) 지연 로드 */
  const ensurePlayersIndexLoaded = useCallback((): Promise<PlayersIndex | null> => {
    if (playersIndexRef.current) return Promise.resolve(playersIndexRef.current);
    if (playersIndexPromiseRef.current) return playersIndexPromiseRef.current;
    if (legacyModeRef.current) {
      setPlayersIndexLoaded(true);
      return Promise.resolve(null);
    }
    const signal = controllerRef.current?.signal;
    const promise = fetchJsonUrl<PlayersIndex>(
      `${DATA_BASE}web/seasons/players.json?v=${SEASONS_CACHE_TAG}`,
      signal
    )
      .then((data) => {
        if (!data || typeof data !== 'object' || !data.playerYears || !Array.isArray(data.players)) {
          throw new Error('seasons/players.json format invalid');
        }
        playersIndexRef.current = data;
        if (mountedRef.current) {
          setPlayersIndex(data);
          setPlayersIndexLoaded(true);
        }
        return data;
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          console.warn('seasons/players.json 로드 실패:', err);
          playersIndexPromiseRef.current = null;
          if (mountedRef.current) setPlayersIndexLoaded(true);
          // 선수 인덱스를 못 받으면 기존처럼 전체 아카이브 로드로 폴백
          if (!legacyModeRef.current) void ensureArchiveLoaded();
        }
        return null;
      });
    playersIndexPromiseRef.current = promise;
    return promise;
  }, [ensureArchiveLoaded]);

  /** 특정 선수의 전체 시즌(최근+과거)이 로드돼 있도록 보장 */
  const ensurePlayerYearsLoaded = useCallback(
    async (playerId: string): Promise<void> => {
      if (!playerId) return;
      const idx = await ensurePlayersIndexLoaded();
      if (!idx) {
        // 레거시 폴백 모드: 아카이브 단일 번들로 대체
        await ensureArchiveLoaded();
        return;
      }
      const rec = idx.playerYears?.[playerId];
      if (!rec) return;
      const years = [...(rec.B || []), ...(rec.P || [])];
      await ensureYearsLoaded(years);
    },
    [ensureArchiveLoaded, ensurePlayersIndexLoaded, ensureYearsLoaded]
  );

  const ensureMlInsightsLoaded = useCallback((): Promise<void> => {
    if (mlInsightsLoadedRef.current) return Promise.resolve();
    if (mlInsightsPromiseRef.current) return mlInsightsPromiseRef.current;
    const base = metaRef.current;
    if (!base) return Promise.resolve();

    const signal = controllerRef.current?.signal;
    const promise = fetchJsonUrl<any>(`${DATA_BASE}ml_insights.json?v=${base.ver}`, signal)
      .then((data) => {
        if (!mountedRef.current) return;
        mlInsightsLoadedRef.current = true;
        setMlInsights(data);
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || !mountedRef.current) return;
        console.warn('ml_insights.json 로드 실패:', err);
        setLoadWarning((prev) => prev || '고급 분석(ML) 데이터를 불러오지 못했습니다. 기본 기록은 정상 이용 가능합니다.');
        mlInsightsPromiseRef.current = null;
      });

    mlInsightsPromiseRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    controllerRef.current = controller;

    (async () => {
      try {
        // meta.json 과 index.json 을 병렬로 요청한다 (기존: meta → index 순차 = 왕복 1회 더 많음).
        const metaPromise = fetchJsonUrl<any>(`${DATA_BASE}meta.json`, controller.signal, 'no-store');
        const indexPromise = fetchJsonUrl<SeasonsIndex>(
          `${DATA_BASE}web/seasons/index.json?v=${SEASONS_CACHE_TAG}`,
          controller.signal
        );
        indexPromise.catch(() => {}); // meta 가 먼저 실패/중단돼도 unhandled rejection 이 되지 않게
        const meta = await metaPromise;
        if (meta?.leagueId !== 146) {
          throw new Error('공개 데이터 meta.json 형식이 올바르지 않습니다.');
        }
        if (!mountedRef.current) return;
        setLastUpdated(meta.lastUpdated || null);
        const ver = encodeURIComponent(String(meta.lastUpdated || '1'));
        verRef.current = ver;

        // 1) 연도별 분할 번들: 인덱스(경량) + 최근 시즌(cutoffYear 이상, 예: 2025·2026)만 먼저 받는다
        //    (홈의 '전체 등록 선수'·다가오는 마일스톤·인기 검색어가 기존과 동일하게 계산되도록 recent 범위 전체)
        try {
          const idx = await indexPromise;
          if (
            !idx ||
            !Array.isArray(idx.years) ||
            idx.years.length === 0 ||
            !Number.isFinite(Number(idx.latestYear)) ||
            !Number.isFinite(Number(idx.cutoffYear))
          ) {
            throw new Error('Invalid seasons index');
          }
          const cutoff = Number(idx.cutoffYear);
          cutoffRef.current = cutoff;
          yearsRef.current = idx.years.map(Number).filter(Number.isFinite).sort((a, b) => b - a);
          if (!mountedRef.current) return;
          setArchiveCutoffYear(cutoff);
          setAvailableYears(yearsRef.current);

          const recentYears = yearsRef.current.filter((y) => y >= cutoff);
          if (recentYears.length === 0) throw new Error('No recent season bundle in index');
          await Promise.all(recentYears.map((y) => loadYear(y)));
          if (!mountedRef.current) return;
          rebuildPlayers();
          const totalRows = recentYears.reduce((acc, y) => {
            const rec = recordsRef.current.get(y);
            return acc + (rec ? rec.b.length + rec.p.length : 0);
          }, 0);
          setDataStatus(totalRows === 0 ? 'empty' : 'live');
          return;
        } catch (splitErr: any) {
          if (splitErr?.name === 'AbortError') throw splitErr;
          console.warn('연도별 분할 번들 로드 실패 — 기존 웹 번들로 폴백합니다.', splitErr);
        }

        // 2) 기존 웹 번들 폴백(seasons_recent.json) — index.json 이 없거나 실패한 경우
        legacyModeRef.current = true;
        try {
          const recent = await fetchJsonUrl<any>(
            `${DATA_BASE}web/seasons_recent.json?v=${ver}`,
            controller.signal
          );
          if (!Array.isArray(recent?.b) || !Array.isArray(recent?.p)) {
            throw new Error('Invalid recent bundle');
          }
          if (!mountedRef.current) return;
          const cutoff =
            typeof recent.cutoffYear === 'number' && Number.isFinite(recent.cutoffYear)
              ? recent.cutoffYear
              : 2025;
          cutoffRef.current = cutoff;
          setArchiveCutoffYear(cutoff);
          const recentBatters = groupBatterSeasons(recent.b);
          const recentPitchers = groupPitcherSeasons(recent.p);
          metaRef.current = { ver, batters: recentBatters, pitchers: recentPitchers };
          setPlayerData({ batters: recentBatters, pitchers: recentPitchers });
          const years = yearsFromPlayers(recentBatters, recentPitchers);
          setAvailableYears(years);
          setLoadedYears(years);
          setDataStatus(recentBatters.length === 0 && recentPitchers.length === 0 ? 'empty' : 'live');
          return;
        } catch (recentErr: any) {
          if (recentErr?.name === 'AbortError') throw recentErr;
        }

        // 3) 아주 오래된 레거시 폴백: 전체 시즌 파일 직접 로드
        const [batterRecords, pitcherRecords] = await Promise.all([
          fetchJsonUrl<any>(`${DATA_BASE}batter_seasons.json?v=${ver}`, controller.signal),
          fetchJsonUrl<any>(`${DATA_BASE}pitcher_seasons.json?v=${ver}`, controller.signal)
        ]);
        if (!Array.isArray(batterRecords) || !Array.isArray(pitcherRecords)) {
          throw new Error('공개 데이터 JSON 형식이 올바르지 않습니다.');
        }
        if (!mountedRef.current) return;
        const batters = groupBatterSeasons(batterRecords);
        const pitchers = groupPitcherSeasons(pitcherRecords);
        metaRef.current = { ver, batters, pitchers };
        setPlayerData({ batters, pitchers });
        const years = yearsFromPlayers(batters, pitchers);
        setAvailableYears(years);
        setLoadedYears(years);
        legacyArchiveDoneRef.current = true;
        markArchiveLoaded(true);
        setDataStatus(batters.length === 0 && pitchers.length === 0 ? 'empty' : 'live');
      } catch (error: any) {
        if (error?.name !== 'AbortError') {
          console.warn('공개 데이터를 불러오지 못해 예시 데이터를 사용합니다.', error);
          if (mountedRef.current) {
            setArchiveLoaded(true);
            setDataStatus('fallback');
          }
        }
      }
    })();

    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, [loadYear, markArchiveLoaded, rebuildPlayers]);

  return {
    ...playerData,
    dataStatus,
    archiveLoaded,
    archiveLoading,
    archiveCutoffYear,
    availableYears,
    loadedYears,
    playersIndex,
    playersIndexLoaded,
    ensureArchiveLoaded,
    ensureYearsLoaded,
    ensurePlayerYearsLoaded,
    ensurePlayersIndexLoaded,
    ensureMlInsightsLoaded,
    lastUpdated,
    mlInsights,
    loadWarning
  };
}
