import { useEffect, useState } from 'react';
import {
  MOCK_BATTERS,
  MOCK_PITCHERS,
  groupBatterSeasons,
  groupPitcherSeasons
} from './domain';

export type WonjuDataStatus = 'loading' | 'live' | 'empty' | 'fallback';

export function useWonjuData() {
  const [playerData, setPlayerData] = useState<{ batters: any[]; pitchers: any[] }>({
    batters: MOCK_BATTERS,
    pitchers: MOCK_PITCHERS
  });
  const [dataStatus, setDataStatus] = useState<WonjuDataStatus>('loading');
  const [archiveLoaded, setArchiveLoaded] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [mlInsights, setMlInsights] = useState<any>(null);
  const [loadWarning, setLoadWarning] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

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
          const recentBatters = groupBatterSeasons(recent.b);
          const recentPitchers = groupPitcherSeasons(recent.p);
          setPlayerData({ batters: recentBatters, pitchers: recentPitchers });
          setDataStatus(recentBatters.length === 0 && recentPitchers.length === 0 ? 'empty' : 'live');

          // Immediately stream historical archive + ML insights in background
          fetchJson(`ml_insights.json?v=${ver}`)
            .then(setMlInsights)
            .catch((err) => {
              if (err?.name === 'AbortError') return;
              console.warn('ml_insights.json 로드 실패:', err);
              setLoadWarning((prev) => prev || '고급 분석(ML) 데이터를 불러오지 못했습니다. 기본 기록은 정상 이용 가능합니다.');
            });
          fetchJson(`web/seasons_archive.json?v=${ver}`)
            .then((arc) => {
              if (!Array.isArray(arc?.b) || !Array.isArray(arc?.p)) {
                setLoadWarning('과거 시즌(2008~2024) 데이터 형식이 올바르지 않아 최신 시즌만 표시합니다.');
                setArchiveLoaded(true);
                return;
              }
              const allBatters = groupBatterSeasons([...recent.b, ...arc.b]);
              const allPitchers = groupPitcherSeasons([...recent.p, ...arc.p]);
              setPlayerData({ batters: allBatters, pitchers: allPitchers });
              setArchiveLoaded(true);
            })
            .catch((err) => {
              if (err?.name === 'AbortError') return;
              console.warn('seasons_archive.json 로드 실패:', err);
              setLoadWarning('과거 시즌(2008~2024) 기록을 불러오지 못해 최신 시즌 기록만 표시합니다.');
              setArchiveLoaded(true);
            });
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
        setPlayerData({ batters, pitchers });
        setArchiveLoaded(true);
        setDataStatus(batters.length === 0 && pitchers.length === 0 ? 'empty' : 'live');
        fetchJson(`ml_insights.json?v=${ver}`)
          .then(setMlInsights)
          .catch((err) => {
            if (err?.name === 'AbortError') return;
            console.warn('ml_insights.json 로드 실패:', err);
            setLoadWarning('고급 분석(ML) 데이터를 불러오지 못했습니다. 기본 기록은 정상 이용 가능합니다.');
          });
      } catch (error: any) {
        if (error?.name !== 'AbortError') {
          console.warn('공개 데이터를 불러오지 못해 예시 데이터를 사용합니다.', error);
          setArchiveLoaded(true);
          setDataStatus('fallback');
        }
      }
    })();

    return () => controller.abort();
  }, []);

  return { ...playerData, dataStatus, archiveLoaded, lastUpdated, mlInsights, loadWarning };
}
