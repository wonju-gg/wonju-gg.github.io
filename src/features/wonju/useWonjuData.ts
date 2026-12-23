import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MOCK_BATTERS,
  MOCK_PITCHERS,
  groupBatterSeasons,
  groupPitcherSeasons
} from './domain';

export type WonjuDataStatus = 'loading' | 'live' | 'empty' | 'fallback';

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

export function useWonjuData() {
  const [playerData, setPlayerData] = useState<{ batters: any[]; pitchers: any[] }>({
    batters: MOCK_BATTERS,
    pitchers: MOCK_PITCHERS
  });
  const [dataStatus, setDataStatus] = useState<WonjuDataStatus>('loading');
  const [archiveLoaded, setArchiveLoaded] = useState(false);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveCutoffYear, setArchiveCutoffYear] = useState<number>(2025);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [mlInsights, setMlInsights] = useState<any>(null);
  const [loadWarning, setLoadWarning] = useState<string | null>(null);

  const metaRef = useRef<{ ver: string; batters: any[]; pitchers: any[] } | null>(null);
  const archivePromiseRef = useRef<Promise<void> | null>(null);
  const mlInsightsPromiseRef = useRef<Promise<void> | null>(null);
  const mlInsightsLoadedRef = useRef(false);
  const mountedRef = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    controllerRef.current = controller;

    const fetchJson = async (fileName: string, cacheMode: RequestCache = 'default') => {
      const response = await fetch(`${import.meta.env.BASE_URL}data/${fileName}`, {
        signal: controller.signal,
        cache: cacheMode
      });
      if (!response.ok) throw new Error(`${fileName} request failed: ${response.status}`);
      return response.json();
    };

    (async () => {
      try {
        const meta = await fetchJson('meta.json', 'no-store');
        if (meta?.leagueId !== 146) {
          throw new Error('공개 데이터 meta.json 형식이 올바르지 않습니다.');
        }
        setLastUpdated(meta.lastUpdated || null);
        const ver = encodeURIComponent(String(meta.lastUpdated || '1'));

        try {
          const recent = await fetchJson(`web/seasons_recent.json?v=${ver}`);
          if (!Array.isArray(recent?.b) || !Array.isArray(recent?.p)) {
            throw new Error('Invalid recent bundle');
          }
          if (typeof recent.cutoffYear === 'number' && Number.isFinite(recent.cutoffYear)) {
            setArchiveCutoffYear(recent.cutoffYear);
          }
          const recentBatters = groupBatterSeasons(recent.b);
          const recentPitchers = groupPitcherSeasons(recent.p);
          metaRef.current = { ver, batters: recentBatters, pitchers: recentPitchers };
          setPlayerData({ batters: recentBatters, pitchers: recentPitchers });
          setDataStatus(recentBatters.length === 0 && recentPitchers.length === 0 ? 'empty' : 'live');

          // seasons_archive.json(9.2MB)과 ml_insights.json(약 209KB gz)은 필요할 때 지연 로드한다.
          return;
        } catch (recentErr: any) {
          if (recentErr?.name === 'AbortError') throw recentErr;
        }

        // Legacy fallback: load full season files directly
        const [batterRecords, pitcherRecords] = await Promise.all([
          fetchJson(`batter_seasons.json?v=${ver}`),
          fetchJson(`pitcher_seasons.json?v=${ver}`)
        ]);
        if (!Array.isArray(batterRecords) || !Array.isArray(pitcherRecords)) {
          throw new Error('공개 데이터 JSON 형식이 올바르지 않습니다.');
        }
        const batters = groupBatterSeasons(batterRecords);
        const pitchers = groupPitcherSeasons(pitcherRecords);
        metaRef.current = { ver, batters, pitchers };
        setPlayerData({ batters, pitchers });
        setArchiveLoaded(true);
        setDataStatus(batters.length === 0 && pitchers.length === 0 ? 'empty' : 'live');
      } catch (error: any) {
        if (error?.name !== 'AbortError') {
          console.warn('공개 데이터를 불러오지 못해 예시 데이터를 사용합니다.', error);
          setArchiveLoaded(true);
          setDataStatus('fallback');
        }
      }
    })();

    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, []);

  const ensureArchiveLoaded = useCallback((): Promise<void> => {
    if (archiveLoaded) return Promise.resolve();
    if (archivePromiseRef.current) return archivePromiseRef.current;
    const base = metaRef.current;
    if (!base) return Promise.resolve();

    setArchiveLoading(true);
    const signal = controllerRef.current?.signal;
    const promise = fetch(`${import.meta.env.BASE_URL}data/web/seasons_archive.json?v=${base.ver}`, { signal })
      .then((res) => {
        if (!res.ok) throw new Error(`web/seasons_archive.json request failed: ${res.status}`);
        return res.json();
      })
      .then((arc) => {
        if (!mountedRef.current) return;
        if (!Array.isArray(arc?.b) || !Array.isArray(arc?.p)) {
          setLoadWarning('과거 시즌(2008~2024) 데이터 형식이 올바르지 않아 최신 시즌만 표시합니다.');
          setArchiveLoaded(true);
          return;
        }
        const arcBatters = groupBatterSeasons(arc.b);
        const arcPitchers = groupPitcherSeasons(arc.p);
        setPlayerData({
          batters: mergeGroupedPlayers(base.batters, arcBatters, false),
          pitchers: mergeGroupedPlayers(base.pitchers, arcPitchers, true)
        });
        setArchiveLoaded(true);
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || !mountedRef.current) return;
        console.warn('seasons_archive.json 로드 실패:', err);
        setLoadWarning('과거 시즌(2008~2024) 기록을 불러오지 못해 최신 시즌 기록만 표시합니다.');
        setArchiveLoaded(true);
      })
      .finally(() => {
        if (mountedRef.current) setArchiveLoading(false);
      });

    archivePromiseRef.current = promise;
    return promise;
  }, [archiveLoaded]);

  const ensureMlInsightsLoaded = useCallback((): Promise<void> => {
    if (mlInsightsLoadedRef.current) return Promise.resolve();
    if (mlInsightsPromiseRef.current) return mlInsightsPromiseRef.current;
    const base = metaRef.current;
    if (!base) return Promise.resolve();

    const signal = controllerRef.current?.signal;
    const promise = fetch(`${import.meta.env.BASE_URL}data/ml_insights.json?v=${base.ver}`, { signal })
      .then((res) => {
        if (!res.ok) throw new Error(`ml_insights.json request failed: ${res.status}`);
        return res.json();
      })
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

  return {
    ...playerData,
    dataStatus,
    archiveLoaded,
    archiveLoading,
    archiveCutoffYear,
    ensureArchiveLoaded,
    ensureMlInsightsLoaded,
    lastUpdated,
    mlInsights,
    loadWarning
  };
}
