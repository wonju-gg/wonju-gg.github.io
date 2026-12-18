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
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [mlInsights, setMlInsights] = useState<any>(null);

  useEffect(() => {
    const controller = new AbortController();

    const fetchJson = async (fileName: string) => {
      const response = await fetch(`${import.meta.env.BASE_URL}data/${fileName}`, {
        signal: controller.signal,
        cache: 'no-store'
      });
      if (!response.ok) throw new Error(`${fileName} request failed: ${response.status}`);
      return response.json();
    };

    Promise.all([
      fetchJson('meta.json'),
      fetchJson('batter_seasons.json'),
      fetchJson('pitcher_seasons.json')
    ])
      .then(([meta, batterRecords, pitcherRecords]) => {
        if (meta?.leagueId !== 146 || !Array.isArray(batterRecords) || !Array.isArray(pitcherRecords)) {
          throw new Error('공개 데이터 JSON 형식이 올바르지 않습니다.');
        }

        setLastUpdated(meta.lastUpdated || null);
        const batters = groupBatterSeasons(batterRecords);
        const pitchers = groupPitcherSeasons(pitcherRecords);
        setPlayerData({ batters, pitchers });
        setDataStatus(batters.length === 0 && pitchers.length === 0 ? 'empty' : 'live');
        fetchJson('ml_insights.json').then(setMlInsights).catch(() => {});
      })
      .catch((error) => {
        if (error.name !== 'AbortError') {
          console.warn('공개 데이터를 불러오지 못해 예시 데이터를 사용합니다.', error);
          setDataStatus('fallback');
        }
      });

    return () => controller.abort();
  }, []);

  return { ...playerData, dataStatus, lastUpdated, mlInsights };
}
