import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import TIER_RULES from '../../../config/tier-rules.json';
import {
  MOCK_BATTERS,
  buildBatterBaselines,
  buildPitcherBaselines,
  compareWithTieBreakers,
  computeBatterStats,
  TIER_LIST,
  type TierGrade,
  computeBatterComposite,
  computeBatterTier,
  computePitcherComposite,
  computePitcherStats,
  computePitcherTier,
  computePkmnStatBars,
  matchesLeagueFilter,
  rankLeagueTop4Batters,
  rankLeagueTop4Pitchers,
  resolvePlayerId
} from './domain';
import { LEAGUE_FILTER_OPTIONS } from './constants';
import { getLatestSeason } from './season';
import { trackPlayerView, trackSearch, trackTabView } from './analytics';
import { useWonjuData } from './useWonjuData';
import {
  buildFeaturedSearchChips,
  buildRelatedSearchChips,
  clearAllRecentSearches,
  loadPinnedTeam,
  loadRecentSearches,
  loadRecentTeams,
  removeRecentSearchItem,
  savePinnedTeam,
  saveRecentSearch,
  saveRecentTeam,
  type SearchChipItem
} from './searchSuggestions';

type AppView = 'leaderboard' | 'records' | 'goldglove' | 'team' | 'profile' | 'compare' | 'schedule';
const VALID_VIEWS = new Set<AppView>(['leaderboard', 'records', 'goldglove', 'team', 'profile', 'compare', 'schedule']);

// 리그 필터 옵션은 항상 같으므로 모듈 상수로 두어 매 렌더 새 배열을 만들지 않는다 (React.memo 비교에도 유리).
const LEAGUE_OPTIONS = LEAGUE_FILTER_OPTIONS.filter((lg) => lg !== '전체 리그');

// 선수×기간×기록집합 단위로 스탯·종합점수·티어를 한 번만 계산해 공유한다.
// (baseRows · topHighlights · dashboardTop4 · 초반 폴백 카운트가 같은 선수를 반복 계산하지 않도록)
type PlayerBundle = { stats: any; score: number; scout2080: number; tier: TierGrade };

/** 선수 도감 첫 진입 시 홈 랭킹과 같은 최신 시즌을 기본 조회 기간으로 사용한다. */
function latestSeasonForPlayer(player: any): string {
  const seasons = player?.seasons || [];
  let latest = 0;
  for (const season of seasons) {
    const year = Number(season?.year);
    if (Number.isFinite(year) && year > latest) latest = year;
  }
  return latest > 0 ? String(latest) : 'ALL';
}

function readUrlState(): {
  view: AppView;
  player: string | null;
  type: 'BATTER' | 'PITCHER' | null;
  a: string | null;
  b: string | null;
  team: string | null;
  year: string | null;
} {
  if (typeof window === 'undefined')
    return { view: 'leaderboard', player: null, type: null, a: null, b: null, team: null, year: null };
  const params = new URLSearchParams(window.location.search);
  const rawView = params.get('view') as AppView | null;
  const view = rawView && VALID_VIEWS.has(rawView) ? rawView : 'leaderboard';
  const rawType = params.get('type');
  const type = rawType === 'PITCHER' || rawType === 'BATTER' ? rawType : null;
  return {
    view,
    player: params.get('player'),
    type,
    a: params.get('a'),
    b: params.get('b'),
    team: params.get('team'),
    year: params.get('year')
  };
}

function writeUrlState(
  next: {
    view: AppView;
    player?: string | null;
    type?: 'BATTER' | 'PITCHER' | null;
    a?: string | null;
    b?: string | null;
    team?: string | null;
    year?: string | null;
  },
  mode: 'push' | 'replace' = 'push'
) {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams();
  if (next.view !== 'leaderboard') params.set('view', next.view);
  if (next.view === 'profile' && next.player) {
    params.set('player', next.player);
    if (next.type === 'PITCHER') params.set('type', 'PITCHER');
  }
  if (next.view === 'team') {
    if (next.team) params.set('team', next.team);
    if (next.year) params.set('year', next.year);
  }
  if (next.view === 'compare') {
    if (next.a) params.set('a', next.a);
    if (next.b) params.set('b', next.b);
  }
  const qs = params.toString();
  const url = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  const current = `${window.location.pathname}${window.location.search}`;
  if (url === current) return;
  window.history[mode === 'push' ? 'pushState' : 'replaceState'](null, '', url);
}

export function useWonjuPage() {
  const {
    batters,
    pitchers,
    dataStatus,
    archiveLoaded,
    archiveLoading,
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
  } = useWonjuData();
  const batterById = useMemo(() => {
    const map = new Map<string, any>();
    for (const p of batters) map.set(p.id, p);
    return map;
  }, [batters]);
  const pitcherById = useMemo(() => {
    const map = new Map<string, any>();
    for (const p of pitchers) map.set(p.id, p);
    return map;
  }, [pitchers]);

  // 아직 로드되지 않은 연도의 선수는 players.json 디렉터리(경량)로 검색·선택만 가능하게 한다.
  // 선택하면 ensurePlayerYearsLoaded 가 해당 선수의 연도 파일만 받아온다.
  const directoryPlayers = useMemo(() => {
    if (!playersIndex) return [];
    const loadedKeys = new Set<string>();
    for (const p of batters) loadedKeys.add(`${p.id}|${p.type}`);
    for (const p of pitchers) loadedKeys.add(`${p.id}|${p.type}`);
    const out: any[] = [];
    for (const row of playersIndex.players || []) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const id = String(row[0] || '');
      const name = String(row[1] || '이름 미상');
      const type: 'BATTER' | 'PITCHER' = row[2] === 'P' ? 'PITCHER' : 'BATTER';
      const latestYear = row[3];
      const team = String(row[4] || '팀 정보 없음');
      const backNumber = row[5] ?? null;
      const teams = Array.isArray(row[6]) ? row[6] : undefined;
      if (!id || loadedKeys.has(`${id}|${type}`)) continue;
      out.push({
        id,
        name,
        backNumber,
        type,
        position: type === 'PITCHER' ? '투수' : '타자',
        batsThrows: '원주시 사회인야구 기록',
        seasons: [
          {
            year: String(latestYear),
            name,
            team,
            league: '',
            backNumber
          }
        ],
        _directory: true,
        _teams: teams
      });
    }
    return out;
  }, [playersIndex, batters, pitchers]);
  const allPlayers = useMemo(
    () => [...batters, ...pitchers, ...directoryPlayers],
    [batters, pitchers, directoryPlayers]
  );
  const directoryBatters = useMemo(
    () => directoryPlayers.filter((p) => p.type === 'BATTER'),
    [directoryPlayers]
  );
  const directoryPitchers = useMemo(
    () => directoryPlayers.filter((p) => p.type === 'PITCHER'),
    [directoryPlayers]
  );
  const allBatters = useMemo(() => [...batters, ...directoryBatters], [batters, directoryBatters]);
  const allPitchers = useMemo(() => [...pitchers, ...directoryPitchers], [pitchers, directoryPitchers]);
  const hasKnownPlayer = useCallback(
    (id: string | null) =>
      Boolean(id && (batterById.has(id) || pitcherById.has(id) || directoryPlayers.some((p) => p.id === id))),
    [batterById, pitcherById, directoryPlayers]
  );
  const resolveKnownPlayerType = useCallback(
    (id: string, preferredType?: 'BATTER' | 'PITCHER'): 'BATTER' | 'PITCHER' => {
      const hasBatter = batterById.has(id) || directoryPlayers.some((p) => p.id === id && p.type === 'BATTER');
      const hasPitcher = pitcherById.has(id) || directoryPlayers.some((p) => p.id === id && p.type === 'PITCHER');
      return preferredType === 'PITCHER' && hasPitcher
        ? 'PITCHER'
        : preferredType === 'BATTER' && hasBatter
        ? 'BATTER'
        : hasBatter
        ? 'BATTER'
        : 'PITCHER';
    },
    [batterById, pitcherById, directoryPlayers]
  );
  const findKnownPlayer = useCallback(
    (id: string, preferredType?: 'BATTER' | 'PITCHER'): any => {
      if (preferredType === 'PITCHER') {
        return pitcherById.get(id) || directoryPlayers.find((p) => p.id === id && p.type === 'PITCHER') || null;
      }
      if (preferredType === 'BATTER') {
        return batterById.get(id) || directoryPlayers.find((p) => p.id === id && p.type === 'BATTER') || null;
      }
      return batterById.get(id) || pitcherById.get(id) || directoryPlayers.find((p) => p.id === id) || null;
    },
    [batterById, pitcherById, directoryPlayers]
  );
  // 디렉터리의 선수 최신 정보(이름·최신팀) — 부분 로드된 다른 선수의 표시용
  const playerDirectoryById = useMemo(() => {
    const map = new Map<string, { name: string; type: 'BATTER' | 'PITCHER'; latestYear: number; team: string; backNumber: any }>();
    if (!playersIndex) return map;
    for (const row of playersIndex.players || []) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const id = String(row[0] || '');
      if (!id) continue;
      const entry = {
        name: String(row[1] || ''),
        type: (row[2] === 'P' ? 'PITCHER' : 'BATTER') as 'BATTER' | 'PITCHER',
        latestYear: Number(row[3]) || 0,
        team: String(row[4] || ''),
        backNumber: row[5] ?? null
      };
      const prev = map.get(id);
      if (!prev || (prev.type !== 'BATTER' && entry.type === 'BATTER')) map.set(id, entry);
    }
    return map;
  }, [playersIndex]);
  const getPlayerDirectoryInfo = useCallback(
    (id: string) => playerDirectoryById.get(id) || null,
    [playerDirectoryById]
  );
  // 연도 × 리그 계열별 기준선 (wRC+ 추정용). 타자 데이터가 바뀔 때만 1회 계산
  const baselines = useMemo(() => buildBatterBaselines(batters), [batters]);
  const pitcherBaselines = useMemo(() => buildPitcherBaselines(pitchers), [pitchers]);

  // 연도 목록은 매니페스트(또는 레거시 로드 데이터) 기준으로 모든 시즌을 먼저 보여준다
  const seasonOptions = useMemo(() => {
    const yearSet = new Set<string>();
    for (const y of availableYears) yearSet.add(String(y));
    for (const player of allPlayers) {
      for (const season of player.seasons || []) yearSet.add(String(season.year));
    }
    return ['ALL', ...Array.from(yearSet).sort((a, b) => Number(b) - Number(a))];
  }, [availableYears, allPlayers]);

  const seasonSpanLabel = useMemo(() => {
    const years = seasonOptions.filter((s) => s !== 'ALL').map(Number);
    if (years.length === 0) return '2008~2026';
    return `${Math.min(...years)}~${Math.max(...years)}`;
  }, [seasonOptions]);

  // 최신 시즌 — 데이터 매니페스트의 가장 최근 연도(현재 2026, 2027 개막 즉시 2027).
  // 랭킹 기본 시즌 · 1:1 비교 기본 시즌 · TOP 4 배지가 모두 이 값을 따른다.
  const latestSeason = useMemo(() => getLatestSeason(seasonOptions), [seasonOptions]);

  // 네비게이션, 뷰 모드, 모달
  const initialUrl = useRef(readUrlState());
  const urlHydratedRef = useRef({ player: false, compare: false });
  const [activeView, setActiveViewState] = useState<AppView>(initialUrl.current.view);
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [tableDetailMode, setTableDetailMode] = useState<'basic' | 'full' | 'saber'>('basic');
  const [showGlossary, setShowGlossary] = useState(false);
  const [showTierGuide, setShowTierGuide] = useState(false);

  // 랭킹 필터 상태 (초기 랜딩은 최신 시즌으로 시작해 9.2MB 아카이브 즉시 다운로드를 피한다)
  // URL ?year= 가 있으면 그 시즌, 없으면 항상 데이터 매니페스트의 최신 시즌(latestSeason)을 따른다.
  // 2027 개막 후 1~2경기만 들어와도 초반 폴백 없이 즉시 2027 시즌이 기본 화면·순위·배지로 노출된다.
  const [periodChoice, setPeriodChoice] = useState(() => {
    const y = initialUrl.current.year;
    return y && /^\d{4}$/.test(y) ? y : '';
  });
  const period = periodChoice || latestSeason;
  const setPeriod = useCallback((p: string) => setPeriodChoice(p), []);
  const [positionTab, setPositionTab] = useState<'BATTER' | 'PITCHER'>('BATTER');
  const [leagueFilter, setLeagueFilter] = useState('북원리그');
  const [tierFilter, setTierFilter] = useState<'ALL' | TierGrade>('ALL');
  const [tableQuery, setTableQuery] = useState('');
  const [qualifiedOnly, setQualifiedOnly] = useState(true);
  const [eraBasis, setEraBasis] = useState(7);

  // 한 렌더 패스 안에서 동일 (선수, 기간, 기록 집합)의 스탯·종합점수·티어를 재사용하는 캐시.
  // 데이터·기준선·자책 기준이 바뀌면 새 WeakMap 이 만들어져 자동으로 비워진다.
  const bundleCache = useMemo(
    () => new WeakMap<any, Map<string, PlayerBundle>>(),
    [batters, pitchers, baselines, pitcherBaselines, eraBasis]
  );
  const getPlayerBundle = useCallback(
    (player: any, type: 'BATTER' | 'PITCHER', recs: any[], periodKey: string): PlayerBundle => {
      // 같은 선수·기간에서 필터된 기록 집합이 같으면 키가 같도록 기록의 구성(연도·리그코드·리그명)으로 서명한다.
      let sig = '';
      for (const r of recs) sig += `${r.year ?? ''}:${r.leagueGroupCode ?? ''}:${r.league ?? ''}|`;
      const key = `${type}|${periodKey}|${recs.length}|${sig}`;
      let map = bundleCache.get(player);
      if (!map) {
        map = new Map();
        bundleCache.set(player, map);
      }
      const hit = map.get(key);
      if (hit) return hit;
      const isCareer = periodKey === 'ALL';
      const stats =
        type === 'BATTER' ? computeBatterStats(recs, baselines) : computePitcherStats(recs, eraBasis, pitcherBaselines);
      const composite =
        type === 'BATTER' ? computeBatterComposite(stats, isCareer) : computePitcherComposite(stats, isCareer, eraBasis);
      const tier =
        type === 'BATTER'
          ? computeBatterTier(stats, isCareer, composite.score)
          : computePitcherTier(stats, isCareer, eraBasis, composite.score);
      const bundle: PlayerBundle = { stats, score: composite.score, scout2080: composite.scout2080, tier };
      map.set(key, bundle);
      return bundle;
    },
    [bundleCache, baselines, pitcherBaselines, eraBasis]
  );

  const [sortConfig, setSortConfig] = useState({ key: 'ops', dir: 'desc' });
  const [showTierInfo, setShowTierInfo] = useState(false);
  const [page, setPage] = useState(1);

  // 프로필 상태 (직접 선수를 고르기 전에는 비워 두고 도감 검색 허브를 띄운다)
  const [selectedPlayerId, setSelectedPlayerIdState] = useState(initialUrl.current.player || '');
  const [profileType, setProfileTypeState] = useState<'BATTER' | 'PITCHER'>(initialUrl.current.type || 'BATTER');
  // 기본값은 최신 시즌(예: 2026). 선수가 정해지면 해당 선수의 최신 보유 연도로 맞춘다.
  const [profilePeriod, setProfilePeriod] = useState<string>(() => latestSeason);
  const [pinnedTeam, setPinnedTeamState] = useState<string | null>(() => loadPinnedTeam());
  const [recentTeams, setRecentTeams] = useState<string[]>(() => loadRecentTeams());
  const [selectedTeam, setSelectedTeamState] = useState(initialUrl.current.team || loadPinnedTeam() || '');
  const [teamYear, setTeamYearState] = useState(initialUrl.current.year || '');

  // 1:1 비교 상태 — 기본 비교 기간은 최신 시즌(latestSeason). 사용자가 드롭다운에서 고르기 전까지는
  // 데이터의 최신 시즌을 따라가므로 2027 개막 직후에도 바로 2027 시즌 기록으로 비교한다.
  const [compareType, setCompareType] = useState<'BATTER' | 'PITCHER'>('BATTER');
  const [comparePeriodChoice, setComparePeriodChoice] = useState<string | null>(null);
  const comparePeriod = comparePeriodChoice ?? latestSeason;
  const setComparePeriod = useCallback((p: string) => setComparePeriodChoice(p), []);
  const [comparePlayerA, setComparePlayerAState] = useState(initialUrl.current.a || '');
  const [comparePlayerB, setComparePlayerBState] = useState(initialUrl.current.b || '');

  // 글로벌 검색 상태
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [recentSearches, setRecentSearches] = useState<SearchChipItem[]>(() => loadRecentSearches());
  const searchRef = useRef<HTMLDivElement>(null);

  const leagueOptions = LEAGUE_OPTIONS;

  // 뷰·연도·선수 단위 지연 로딩 오케스트레이션 (9.4MB 아카이브를 통째로 받지 않는다)
  useEffect(() => {
    if (dataStatus !== 'live') return;
    if (activeView === 'leaderboard') {
      if (period === 'ALL') {
        if (!archiveLoaded) void ensureArchiveLoaded();
      } else if (period) {
        void ensureYearsLoaded([Number(period)]);
      }
      return;
    }
    if (activeView === 'team') {
      if (!archiveLoaded) void ensureArchiveLoaded();
      return;
    }
    if (activeView === 'profile') {
      void ensurePlayersIndexLoaded();
      if (!selectedPlayerId) {
        // 도감 검색 허브: TOP5는 period 연도만 있으면 된다
        if (period === 'ALL') {
          if (!archiveLoaded) void ensureArchiveLoaded();
        } else if (period) {
          void ensureYearsLoaded([Number(period)]);
        }
      }
      return;
    }
    if (activeView === 'compare') {
      void ensurePlayersIndexLoaded();
      if (comparePeriod === 'ALL') {
        if (comparePlayerA) void ensurePlayerYearsLoaded(comparePlayerA);
        if (comparePlayerB) void ensurePlayerYearsLoaded(comparePlayerB);
      } else if (comparePeriod) {
        void ensureYearsLoaded([Number(comparePeriod)]);
        if (comparePlayerA) void ensurePlayerYearsLoaded(comparePlayerA);
        if (comparePlayerB) void ensurePlayerYearsLoaded(comparePlayerB);
      }
    }
    // records 뷰는 RecordsView 가 선택 연도·모드에 맞춰 ensureYearsLoaded / ensureArchiveLoaded 를 직접 호출
  }, [activeView, archiveLoaded, comparePeriod, comparePlayerA, comparePlayerB, dataStatus, ensureArchiveLoaded, ensurePlayerYearsLoaded, ensurePlayersIndexLoaded, ensureYearsLoaded, period, selectedPlayerId]);

  // 프로필에 선택된 선수의 전체 시즌(최근+과거) 연도 파일을 로드
  const [playerResolveDone, setPlayerResolveDone] = useState(false);
  useEffect(() => {
    if (dataStatus !== 'live' || activeView !== 'profile' || !selectedPlayerId) {
      setPlayerResolveDone(false);
      return;
    }
    let alive = true;
    setPlayerResolveDone(false);
    void Promise.resolve(ensurePlayerYearsLoaded(selectedPlayerId)).finally(() => {
      if (alive) setPlayerResolveDone(true);
    });
    return () => {
      alive = false;
    };
  }, [activeView, dataStatus, ensurePlayerYearsLoaded, selectedPlayerId]);

  // URL ?year= 등으로 들어온 연도가 데이터셋에 없으면 빈 값으로 되돌려 항상 최신 시즌을 따르게 한다
  useEffect(() => {
    if (dataStatus !== 'live' || !periodChoice) return;
    if (periodChoice !== 'ALL' && !seasonOptions.includes(periodChoice)) setPeriodChoice('');
  }, [dataStatus, periodChoice, seasonOptions]);

  useEffect(() => {
    if (dataStatus !== 'live' || allPlayers.length === 0) return;

    const urlPlayer = initialUrl.current.player ? resolvePlayerId(initialUrl.current.player) : null;
    const urlA = initialUrl.current.a ? resolvePlayerId(initialUrl.current.a) : null;
    const urlB = initialUrl.current.b ? resolvePlayerId(initialUrl.current.b) : null;
    // 로드된 선수 + players.json 디렉터리(미로드 연도 선수) 모두 해석 가능
    const hasPlayer = (id: string | null) => hasKnownPlayer(id);
    const playerMetaHydrated = archiveLoaded || playersIndexLoaded;

    if (!urlHydratedRef.current.player) {
      if (hasPlayer(urlPlayer)) {
        setSelectedPlayerIdState(urlPlayer as string);
        urlHydratedRef.current.player = true;
      } else if (playerMetaHydrated) {
        // 이미 사용자가 선택한 선수가 있으면 ''로 덮어쓰지 않는다 (홈에서 선수 클릭 직후 아카이브가 도착해도 도감 상세 유지)
        if (!selectedPlayerId) setSelectedPlayerIdState('');
        urlHydratedRef.current.player = true;
      }
    }

    if (!urlHydratedRef.current.compare) {
      const readyA = !urlA || hasPlayer(urlA);
      const readyB = !urlB || hasPlayer(urlB);
      if ((readyA && readyB) || playerMetaHydrated) {
        const resolvedA = hasPlayer(urlA) ? (urlA as string) : '';
        const resolvedB = hasPlayer(urlB) ? (urlB as string) : '';
        const playerAObj = resolvedA ? findKnownPlayer(resolvedA) : null;
        setCompareType(playerAObj?.type || (batters.length > 0 ? 'BATTER' : 'PITCHER'));
        setComparePlayerAState(resolvedA);
        setComparePlayerBState(resolvedB);
        urlHydratedRef.current.compare = true;
      }
    }
  }, [allPlayers.length, archiveLoaded, batterById, batters.length, dataStatus, findKnownPlayer, hasKnownPlayer, pitcherById, playersIndexLoaded, selectedPlayerId]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setPage(1);
  }, [positionTab, period, leagueFilter, tierFilter, tableQuery, qualifiedOnly, sortConfig, viewMode]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeView]);

  useEffect(() => {
    const onPopState = () => {
      const next = readUrlState();
      setActiveViewState(next.view);
      setSelectedPlayerIdState(next.player || '');
      if (next.type) setProfileTypeState(next.type);
      setComparePlayerAState(next.a || '');
      setComparePlayerBState(next.b || '');
      if (next.team) setSelectedTeamState(next.team);
      if (next.year) setTeamYearState(next.year);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const setActiveView = (nextView: AppView) => {
    setActiveViewState(nextView);
    if (nextView === 'profile') {
      setSelectedPlayerIdState('');
      writeUrlState({ view: 'profile', player: null }, 'push');
      return;
    }
    if (nextView === 'compare') {
      setComparePeriodChoice(null);
      setComparePlayerAState('');
      setComparePlayerBState('');
      writeUrlState({ view: 'compare', a: null, b: null }, 'push');
      return;
    }
    writeUrlState(
      {
        view: nextView,
        player: selectedPlayerId || null,
        type: profileType,
        a: comparePlayerA,
        b: comparePlayerB,
        team: selectedTeam || null,
        year: teamYear || null
      },
      'push'
    );
  };

  // 경기일정(A안) — 홈 카드·헤더의 '일정' 버튼에서 호출 (LeaderboardView 는 memo 라 안정 콜백 유지)
  const openScheduleView = useCallback(() => {
    setActiveViewState('schedule');
    writeUrlState({ view: 'schedule' }, 'push');
  }, []);

  const setProfileType = (nextType: 'BATTER' | 'PITCHER') => {
    setProfileTypeState(nextType);
    const nextPlayer = findKnownPlayer(selectedPlayerId, nextType);
    setProfilePeriod(latestSeasonForPlayer(nextPlayer));
    if (activeView === 'profile' && selectedPlayerId) {
      writeUrlState({ view: 'profile', player: selectedPlayerId, type: nextType }, 'replace');
    }
  };

  const setSelectedPlayerId = (id: string, preferredType?: 'BATTER' | 'PITCHER') => {
    // 사용자가 직접 선수를 선택하면 초기 URL 하이드레이션이 나중에 선택을 지우지 않도록 표시한다
    urlHydratedRef.current.player = true;
    if (!id) {
      setSelectedPlayerIdState('');
      if (activeView === 'profile') {
        writeUrlState({ view: 'profile', player: null }, 'push');
      }
      return;
    }
    const nextType = resolveKnownPlayerType(id, preferredType);
    const nextPlayer = findKnownPlayer(id, nextType);
    setSelectedPlayerIdState(id);
    setProfileTypeState(nextType);
    setProfilePeriod(latestSeasonForPlayer(nextPlayer));
    if (activeView === 'profile') {
      writeUrlState({ view: 'profile', player: id, type: nextType }, 'push');
    }
  };

  const setComparePlayerA = (id: string) => {
    if (id && id === comparePlayerB) return; // 서로 다른 선수만 비교할 수 있다 (같은 선수 선택 무시)
    setComparePlayerAState(id);
    if (activeView === 'compare') {
      writeUrlState({ view: 'compare', a: id, b: comparePlayerB }, 'replace');
    }
  };

  const setComparePlayerB = (id: string) => {
    if (id && id === comparePlayerA) return; // 서로 다른 선수만 비교할 수 있다
    setComparePlayerBState(id);
    if (activeView === 'compare') {
      writeUrlState({ view: 'compare', a: comparePlayerA, b: id }, 'replace');
    }
  };

  const swapComparePlayers = (currentA?: string, currentB?: string) => {
    const aId = currentA ?? comparePlayerA;
    const bId = currentB ?? comparePlayerB;
    setComparePlayerAState(bId);
    setComparePlayerBState(aId);
    if (activeView === 'compare') {
      writeUrlState({ view: 'compare', a: bId, b: aId }, 'replace');
    }
  };

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const deferredTableQuery = useDeferredValue(tableQuery);

  // ml_insights.json(약 209KB gz)은 홈 초기 로드에서 받지 않고 프로필·비교·검색 진입 시에만 지연 로드한다.
  // 검색 시에는 선수 디렉터리(players.json)도 함께 로드해 과거 시즌만 뛴 선수까지 찾을 수 있게 한다.
  useEffect(() => {
    if (dataStatus !== 'live') return;
    const searching = searchOpen && deferredSearchQuery.trim().length > 0;
    const needsMlInsights = activeView === 'profile' || activeView === 'compare' || searching;
    if (needsMlInsights) {
      void ensureMlInsightsLoaded();
    }
    if (searching) {
      void ensurePlayersIndexLoaded();
    }
  }, [activeView, dataStatus, deferredSearchQuery, ensureMlInsightsLoaded, ensurePlayersIndexLoaded, searchOpen]);

  const setSelectedTeam = (team: string) => {
    setSelectedTeamState(team);
    if (team) setRecentTeams(saveRecentTeam(team));
    if (activeView === 'team') {
      writeUrlState({ view: 'team', team, year: teamYear || null }, 'replace');
    }
  };

  const setTeamYear = (year: string) => {
    setTeamYearState(year);
    if (activeView === 'team') {
      writeUrlState({ view: 'team', team: selectedTeam || null, year }, 'replace');
    }
  };

  const openTeamView = (team: string, year?: string) => {
    setSelectedTeamState(team);
    if (team) setRecentTeams(saveRecentTeam(team));
    if (year) setTeamYearState(year);
    setActiveViewState('team');
    setSearchOpen(false);
    writeUrlState({ view: 'team', team, year: year || teamYear || null }, 'push');
  };

  const togglePinTeam = (team: string) => {
    const next = pinnedTeam === team ? savePinnedTeam(null) : savePinnedTeam(team);
    setPinnedTeamState(next);
  };

  const handlePositionTabChange = useCallback((nextPos: 'BATTER' | 'PITCHER') => {
    setPositionTab(nextPos);
    setTierFilter('ALL');
    setSortConfig(nextPos === 'BATTER' ? { key: 'ops', dir: 'desc' } : { key: 'eraSafe', dir: 'asc' });
  }, []);

  const handleCompareTypeChange = (nextType: 'BATTER' | 'PITCHER') => {
    setCompareType(nextType);
    setComparePlayerAState('');
    setComparePlayerBState('');
    if (activeView === 'compare') {
      writeUrlState({ view: 'compare', a: null, b: null }, 'replace');
    }
  };

  const openPlayerProfile = useCallback((playerId: string, preferredType?: 'BATTER' | 'PITCHER') => {
    // 직접 진입한 선수 선택을 초기 URL 하이드레이션(아카이브 도착 시)이 덮어쓰지 않도록 표시
    urlHydratedRef.current.player = true;
    const nextType = resolveKnownPlayerType(playerId, preferredType);
    const targetObj = findKnownPlayer(playerId, nextType);
    if (targetObj) {
      setRecentSearches(
        saveRecentSearch({
          id: targetObj.id,
          name: targetObj.name,
          type: nextType,
          team: targetObj.seasons?.[0]?.team || ''
        })
      );
    }
    setSelectedPlayerIdState(playerId);
    setProfileTypeState(nextType);
    setProfilePeriod(latestSeasonForPlayer(targetObj));
    setActiveViewState('profile');
    writeUrlState({ view: 'profile', player: playerId, type: nextType }, 'push');
    setSearchOpen(false);
    setSearchQuery('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [resolveKnownPlayerType, findKnownPlayer]);

  const removeRecentSearch = (id: string, type: 'BATTER' | 'PITCHER') => {
    setRecentSearches(removeRecentSearchItem(id, type));
  };

  const clearRecentSearches = () => {
    setRecentSearches(clearAllRecentSearches());
  };

  const openCompareWithPlayer = (player: any) => {
    const pool = player.type === 'BATTER' ? batters : pitchers;
    setCompareType(player.type);
    setComparePlayerAState(player.id);
    const opponent = pool.find((p) => p.id !== player.id) || null;
    setComparePlayerBState(opponent ? opponent.id : '');
    setComparePeriodChoice(null);
    setActiveViewState('compare');
    writeUrlState({ view: 'compare', a: player.id, b: opponent ? opponent.id : null }, 'push');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // 글로벌 검색 결과 (미로드 연도 선수는 디렉터리의 소속팀 히스토리까지 매칭)
  const searchResults = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    if (!q) return [];
    return allPlayers
      .filter((p) => {
        const latest = p.seasons[0];
        return (
          p.name.toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q) ||
          latest?.team?.toLowerCase().includes(q) ||
          p.seasons.some((s: any) => s.team.toLowerCase().includes(q)) ||
          (Array.isArray(p._teams) && p._teams.some((t: string) => String(t).toLowerCase().includes(q)))
        );
      })
      .slice(0, 10);
  }, [allPlayers, deferredSearchQuery]);

  // 3단계: 새 시즌 개막 초반 폴백은 제거(2027 즉시 노출 정책) —
  // 새 시즌 데이터가 1경기라도 들어오면 규정 충족자가 적어도 폴백/배너 없이 해당 시즌을 그대로 보여준다.

  // 티어 필터 적용 전 기본 목록 (티어 분포 계산용)
  const baseRows = useMemo(() => {
    if (activeView !== 'leaderboard') return [];
    const source = positionTab === 'BATTER' ? batters : pitchers;
    const isCareer = period === 'ALL';
    const q = deferredTableQuery.trim().toLowerCase();

    return source
      .map((player) => {
        let targetRecords = isCareer
          ? player.seasons
          : player.seasons.filter((s: any) => s.year === period);

        if (leagueFilter !== '전체 리그') {
          targetRecords = targetRecords.filter((s: any) => matchesLeagueFilter(s, leagueFilter));
        }
        if (targetRecords.length === 0) return null;

        if (q) {
          const hit =
            player.name.toLowerCase().includes(q) ||
            player.id.toLowerCase().includes(q) ||
            targetRecords.some((r: any) => r.team.toLowerCase().includes(q));
          if (!hit) return null;
        }

        const latestRecord = targetRecords[0];
        const bundle = getPlayerBundle(player, positionTab, targetRecords, isCareer ? 'ALL' : period);

        return {
          player,
          team: latestRecord.team,
          league: latestRecord.league,
          leagueGroupCode: latestRecord.leagueGroupCode,
          era_eligible:
            player.type === 'PITCHER' &&
            targetRecords.some((record: any) => record.era_eligible === true),
          stats: bundle.stats,
          tier: bundle.tier,
          tierScore: bundle.score,
          scout2080: bundle.scout2080
        };
      })
      .filter(Boolean)
      .filter((row: any) => {
        if (!qualifiedOnly) {
          // 규정 미충족 선수까지 볼 때는 최소 1타석 / 1아웃 이상만 노출 (EB 신뢰도 보정은 점수 산정에서 이미 적용)
          return positionTab === 'BATTER' ? (row.stats.pa || 0) >= 1 : (row.stats.outs || 0) >= 1;
        }
        return row.tier !== 'UNRANKED';
      });
  }, [activeView, batters, pitchers, getPlayerBundle, positionTab, period, leagueFilter, deferredTableQuery, qualifiedOnly]);

  // 티어 분포 통계
  const tierDistribution = useMemo(() => {
    const counts: Record<string, number> = Object.fromEntries(TIER_LIST.map((t) => [t, 0]));
    for (const row of baseRows as any[]) {
      if (row.tier in counts) counts[row.tier] += 1;
    }
    const total = Math.max(
      1,
      TIER_LIST.reduce((sum, t) => sum + (counts[t] || 0), 0)
    );
    return { counts, total };
  }, [baseRows]);

  // 최종 정렬된 랭킹 행
  const leaderboardRows = useMemo(() => {
    const filtered = baseRows.filter((row: any) => (tierFilter === 'ALL' ? true : row.tier === tierFilter));
    filtered.sort((a: any, b: any) => compareWithTieBreakers(a, b, sortConfig.key, sortConfig.dir));
    return filtered;
  }, [baseRows, tierFilter, sortConfig]);

  // 페이지네이션
  // 표는 페이지당 10명 — 내부 68vh 스크롤을 없앤 뒤 "총 N명 · 1–10명 표시" 안내와 실제 렌더 행 수를 일치시키고,
  // 모바일 한 화면 흐름(스크롤 높이)을 줄인다. (카드 도감은 24장 색인 유지)
  const pageSize = viewMode === 'cards' ? 24 : 10;
  const totalPages = Math.max(1, Math.ceil(leaderboardRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(
    () => leaderboardRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [leaderboardRows, safePage, pageSize]
  );

  // 상단 스포트라이트 (최고의 타자 / 최고의 투수)
  const topHighlights = useMemo(() => {
    const emptyHighlights = { topBatters: [], topPitchers: [] };
    // 도감 검색 허브(선수 미선택)는 TOP 5를 계속 쓰지만, 실제 프로필·다른 뷰에서는
    // 아카이브 도착 시 3,310명 전수 스캔을 반복하지 않는다.
    const needsTopHighlights = activeView === 'leaderboard' || (activeView === 'profile' && !selectedPlayerId);
    if (!needsTopHighlights) return emptyHighlights;
    const isCareer = period === 'ALL';
    const periodKey = isCareer ? 'ALL' : period;
    const topBatters = batters
      .map((p) => {
        const recs = isCareer ? p.seasons : p.seasons.filter((s: any) => s.year === period);
        if (recs.length === 0) return null;
        const bundle = getPlayerBundle(p, 'BATTER', recs, periodKey);
        return {
          player: p,
          stats: bundle.stats,
          tier: bundle.tier,
          team: recs[0].team,
          league: recs[0].league,
          leagueGroupCode: recs[0].leagueGroupCode
        };
      })
      .filter((x: any) => x && x.tier !== 'UNRANKED')
      .sort((a: any, b: any) => b.stats.ops - a.stats.ops);

    const topPitchers = pitchers
      .map((p) => {
        const recs = isCareer ? p.seasons : p.seasons.filter((s: any) => s.year === period);
        if (recs.length === 0) return null;
        const bundle = getPlayerBundle(p, 'PITCHER', recs, periodKey);
        return {
          player: p,
          stats: bundle.stats,
          tier: bundle.tier,
          team: recs[0].team,
          league: recs[0].league,
          leagueGroupCode: recs[0].leagueGroupCode,
          era_eligible: recs.some((record: any) => record.era_eligible === true)
        };
      })
      .filter((x: any) => x && x.tier !== 'UNRANKED')
      .sort((a: any, b: any) => a.stats.era - b.stats.era);

    return {
      topBatters: topBatters.slice(0, 5),
      topPitchers: topPitchers.slice(0, 5)
    };
  }, [activeView, selectedPlayerId, batters, pitchers, getPlayerBundle, period]);

  // 2026 현 시즌 기준 대시보드 TOP 4 (북원/영서 리그 분리 · 규정 충족자 중 리그 내 Z-score + 소표본 보정 100점 순)
  const dashboardTop4 = useMemo(() => {
    const targetYear = latestSeason;
    if (activeView !== 'leaderboard') {
      return {
        season: targetYear,
        batters: { 북원: [], 영서: [] },
        pitchers: { 북원: [], 영서: [] }
      };
    }

    const buildBatters = (fam: '북원' | '영서') => {
      const qualified = batters
        .map((p) => {
          const recs = p.seasons.filter((s: any) => String(s.year) === targetYear && matchesLeagueFilter(s, `${fam}리그`));
          if (recs.length === 0) return null;
          const bundle = getPlayerBundle(p, 'BATTER', recs, targetYear);
          if (bundle.tier === 'UNRANKED') return null;
          return {
            player: p,
            stats: bundle.stats,
            tier: bundle.tier,
            tierScore: bundle.score,
            scout2080: bundle.scout2080,
            team: recs[0].team,
            league: recs[0].league,
            leagueGroupCode: recs[0].leagueGroupCode
          };
        })
        .filter(Boolean) as any[];
      return rankLeagueTop4Batters(qualified);
    };

    const buildPitchers = (fam: '북원' | '영서') => {
      const qualified = pitchers
        .map((p) => {
          const recs = p.seasons.filter((s: any) => String(s.year) === targetYear && matchesLeagueFilter(s, `${fam}리그`));
          if (recs.length === 0) return null;
          const bundle = getPlayerBundle(p, 'PITCHER', recs, targetYear);
          if (bundle.tier === 'UNRANKED') return null;
          return {
            player: p,
            stats: bundle.stats,
            tier: bundle.tier,
            tierScore: bundle.score,
            scout2080: bundle.scout2080,
            team: recs[0].team,
            league: recs[0].league,
            leagueGroupCode: recs[0].leagueGroupCode
          };
        })
        .filter(Boolean) as any[];
      return rankLeagueTop4Pitchers(qualified, eraBasis);
    };

    return {
      season: targetYear,
      batters: {
        북원: buildBatters('북원'),
        영서: buildBatters('영서')
      },
      pitchers: {
        북원: buildPitchers('북원'),
        영서: buildPitchers('영서')
      }
    };
  }, [activeView, batters, pitchers, getPlayerBundle, latestSeason, eraBasis]);

  const handleSort = useCallback((key: string) => {
    setSortConfig((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' };
      }
      const lowerIsBetter =
        key === 'era' ||
        key === 'eraSafe' ||
        key === 'whip' ||
        key === 'whipSafe' ||
        key === 'bb9' ||
        key === 'bb9Safe' ||
        key === 'name' ||
        (positionTab === 'PITCHER' &&
          [
            'l',
            'er',
            'r',
            'h',
            'hr',
            'bb',
            'hbp',
            'wp',
            'wpTotal',
            'wpPerBasis',
            'fip',
            'eraMinus',
            'pPerIp',
            'pPerBf',
            'oba',
            'baa',
            'pBabip',
            'babipAgainst',
            'unearnedRatio'
          ].includes(key));
      return { key, dir: lowerIsBetter ? 'asc' : 'desc' };
    });
  }, [positionTab]);

  // ==========================================================================
  // 선수 상세 프로필 데이터
  // ==========================================================================
  const selectedPlayer = useMemo(() => {
    if (!selectedPlayerId) return null;
    const batterMatch = batterById.get(selectedPlayerId);
    const pitcherMatch = pitcherById.get(selectedPlayerId);
    if (profileType === 'PITCHER') {
      return pitcherMatch || batterMatch || null;
    }
    return batterMatch || pitcherMatch || null;
  }, [batterById, pitcherById, profileType, selectedPlayerId]);

  // ==========================================================================
  // 조용한 방문 통계 — 관리자 전용(일반 화면에는 아무것도 표시하지 않는다)
  //   실패해도 화면·콘솔에 영향이 없고, 로컬 개발/Supabase 미설정 시 전송하지 않는다.
  // ==========================================================================
  useEffect(() => {
    // 프로필은 탭이 아니라 '선수 조회' 이벤트로 따로 집계한다
    if (activeView === 'profile') return;
    trackTabView(activeView);
  }, [activeView]);

  const trackedPlayerId = selectedPlayer?.id || '';
  const trackedPlayerName = selectedPlayer?.name || '';
  const trackedPlayerLeague = selectedPlayer?.seasons?.[0]?.league || '';
  useEffect(() => {
    if (activeView !== 'profile' || !trackedPlayerId) return;
    trackPlayerView(trackedPlayerId, trackedPlayerName, trackedPlayerLeague || undefined);
  }, [activeView, trackedPlayerId]);

  // 헤더 검색 — 1.2초 디바운스는 analytics.ts 안에서 처리(2글자 미만·같은 검색어 무시)
  const lastHeaderSearchRef = useRef('');
  useEffect(() => {
    const q = deferredSearchQuery.trim();
    const prev = lastHeaderSearchRef.current;
    lastHeaderSearchRef.current = q;
    if (!q) {
      // 입력을 지우면 대기 중인 검색 디바운스를 취소한다(마운트·탭 이동 때는 건드리지 않음)
      if (prev) trackSearch('', false);
      return;
    }
    trackSearch(deferredSearchQuery, searchResults.length > 0);
  }, [deferredSearchQuery, searchResults.length]);

  // 랭킹 표 검색 — 헤더 검색과 같은 이벤트(search)로 집계
  const lastTableSearchRef = useRef('');
  useEffect(() => {
    if (activeView !== 'leaderboard') return;
    const q = deferredTableQuery.trim();
    const prev = lastTableSearchRef.current;
    lastTableSearchRef.current = q;
    if (!q) {
      if (prev) trackSearch('', false);
      return;
    }
    trackSearch(deferredTableQuery, leaderboardRows.length > 0);
  }, [activeView, deferredTableQuery, leaderboardRows.length]);

  const hasBatterProfile = useMemo(
    () => Boolean(selectedPlayer && batterById.has(selectedPlayer.id)),
    [batterById, selectedPlayer]
  );
  const hasPitcherProfile = useMemo(
    () => Boolean(selectedPlayer && pitcherById.has(selectedPlayer.id)),
    [pitcherById, selectedPlayer]
  );

  // 특정 선수의 보유 연도가 전부 로드됐는지 (players.json 인덱스 기준, 레거시 폴백은 archiveLoaded)
  const playerYearsReady = useCallback(
    (id: string): boolean => {
      if (!id) return false;
      if (playersIndex) {
        const rec = playersIndex.playerYears?.[id];
        if (!rec) return true; // 인덱스에 없는 ID — 대기하지 않고 기존 폴백 동작
        const loaded = new Set(loadedYears.map(Number));
        const yrs = [...(rec.B || []), ...(rec.P || [])].map(Number).filter(Number.isFinite);
        return yrs.every((y) => loaded.has(y));
      }
      return archiveLoaded;
    },
    [playersIndex, loadedYears, archiveLoaded]
  );

  // 선택한 선수의 보유 연도가 전부 로드되기 전까지는 부분 통산 수치를 보여주지 않는다
  const selectedPlayerYearsReady = useMemo(
    () => playerYearsReady(selectedPlayerId),
    [playerYearsReady, selectedPlayerId]
  );

  const selectedPlayerLoading =
    activeView === 'profile' &&
    Boolean(selectedPlayerId) &&
    !selectedPlayerYearsReady &&
    !playerResolveDone;

  // 존재하지 않는 선수 주소(?view=profile&player=없는ID) 판별 —
  // 데이터/디렉터리 로드가 끝난 뒤에도 그 ID를 어디에서도 찾을 수 없을 때만 true (로딩 중 오판 금지)
  const playerNotFound = useMemo(
    () =>
      activeView === 'profile' &&
      Boolean(selectedPlayerId) &&
      !selectedPlayer &&
      !selectedPlayerLoading &&
      playerResolveDone &&
      (archiveLoaded || playersIndexLoaded) &&
      !hasKnownPlayer(selectedPlayerId),
    [
      activeView,
      selectedPlayerId,
      selectedPlayer,
      selectedPlayerLoading,
      playerResolveDone,
      archiveLoaded,
      playersIndexLoaded,
      hasKnownPlayer
    ]
  );

  // 선수가 바뀌면 해당 선수의 최신 보유 시즌을 기본값으로 맞춘다(수동 기간 선택은 유지).
  useEffect(() => {
    if (!selectedPlayer) return;
    setProfilePeriod(latestSeasonForPlayer(selectedPlayer));
  }, [selectedPlayer?.id, profileType]);

  const profileData = useMemo(() => {
    if (activeView !== 'profile' || !selectedPlayer) return null;
    const isCareer = profilePeriod === 'ALL';
    const targetRecords = isCareer
      ? selectedPlayer.seasons
      : selectedPlayer.seasons.filter((s: any) => s.year === profilePeriod);

    const careerStats =
      selectedPlayer.type === 'BATTER'
        ? computeBatterStats(selectedPlayer.seasons, baselines)
        : computePitcherStats(selectedPlayer.seasons, eraBasis, pitcherBaselines);

    const activeStats =
      selectedPlayer.type === 'BATTER'
        ? computeBatterStats(targetRecords, baselines)
        : computePitcherStats(targetRecords, eraBasis, pitcherBaselines);

    // 단일 시즌에 이중 등록(복수 리그/팀)한 선수는 홈 랭킹과 같은 주 소속(primary) 리그의
    // 공식 시즌 기록으로 티어를 계산한다. 표시용 핵심 수치는 전팀 합산(activeStats)을 유지한다.
    const tierRecords = !isCareer && targetRecords.length > 1 ? [targetRecords[0]] : targetRecords;
    const tierStats =
      selectedPlayer.type === 'BATTER'
        ? computeBatterStats(tierRecords, baselines)
        : computePitcherStats(tierRecords, eraBasis, pitcherBaselines);

    const composite =
      selectedPlayer.type === 'BATTER'
        ? computeBatterComposite(tierStats, isCareer)
        : computePitcherComposite(tierStats, isCareer, eraBasis);
    const tier =
      selectedPlayer.type === 'BATTER'
        ? computeBatterTier(tierStats, isCareer, composite.score)
        : computePitcherTier(tierStats, isCareer, eraBasis, composite.score);

    const statBars = computePkmnStatBars(selectedPlayer, activeStats, eraBasis);
    const totalPower = statBars.reduce((acc, b) => acc + b.value, 0);
    const uniqueTeams = Array.from(new Set(selectedPlayer.seasons.map((s: any) => s.team))) as string[];
    const uniqueYears = Array.from(new Set(selectedPlayer.seasons.map((s: any) => s.year))).sort(
      (a: any, b: any) => Number(b) - Number(a)
    ) as string[];

    const seasonRows = selectedPlayer.seasons.map((s: any) => ({
      ...s,
      computed:
        selectedPlayer.type === 'BATTER'
          ? computeBatterStats([s], baselines)
          : computePitcherStats([s], eraBasis, pitcherBaselines)
    }));

    const trendRows = uniqueYears.slice(0, 6).map((year) => {
      const records = selectedPlayer.seasons.filter((season: any) => season.year === year);
      return {
        year,
        computed:
          selectedPlayer.type === 'BATTER'
            ? computeBatterStats(records, baselines)
            : computePitcherStats(records, eraBasis, pitcherBaselines)
      };
    });

    return { careerStats, activeStats, tier, tierScore: composite.score, scout2080: composite.scout2080, reliability: composite.reliability, statBars, totalPower, uniqueTeams, uniqueYears, seasonRows, trendRows };
  }, [activeView, selectedPlayer, profilePeriod, eraBasis, baselines, pitcherBaselines]);

  // ==========================================================================
  // 1:1 매치업 데이터
  // ==========================================================================
  const compareData = useMemo(() => {
    if (activeView !== 'compare') return { pool: [], a: null, b: null, aId: '', bId: '' };
    const pool = compareType === 'BATTER' ? allBatters : allPitchers;
    const loadedPool = compareType === 'BATTER' ? batters : pitchers;
    const pA = comparePlayerA ? loadedPool.find((p) => p.id === comparePlayerA) || null : null;
    const pB = comparePlayerB ? loadedPool.find((p) => p.id === comparePlayerB) || null : null;
    if (pool.length === 0) return { pool, a: null, b: null, aId: comparePlayerA, bId: comparePlayerB };
    const isCareer = comparePeriod === 'ALL';
    // 비교할 두 선수의 시즌(또는 선택 연도)이 전부 로드되기 전에는 부분 스탯을 보여주지 않는다
    const loadedYearSet = new Set(loadedYears.map(Number));
    const periodYearReady = isCareer || loadedYearSet.has(Number(comparePeriod));
    const readyA = Boolean(pA) && periodYearReady && playerYearsReady(comparePlayerA);
    const readyB = Boolean(pB) && periodYearReady && playerYearsReady(comparePlayerB);

    const getBundle = (p: any) => {
      const recs = isCareer ? p.seasons : p.seasons.filter((s: any) => s.year === comparePeriod);
      const stats =
        compareType === 'BATTER'
          ? computeBatterStats(recs, baselines)
          : computePitcherStats(recs, eraBasis, pitcherBaselines);
      const tier =
        compareType === 'BATTER'
          ? computeBatterTier(stats, isCareer)
          : computePitcherTier(stats, isCareer, eraBasis);
      const bars = computePkmnStatBars(p, stats, eraBasis);
      const totalPower = bars.reduce((acc, b) => acc + b.value, 0);
      return { player: p, stats, tier, totalPower, team: p.seasons[0]?.team || '팀 미상' };
    };

    return {
      pool,
      a: readyA && pA ? getBundle(pA) : null,
      b: readyB && pB ? getBundle(pB) : null,
      aId: comparePlayerA,
      bId: comparePlayerB
    };
  }, [activeView, allBatters, allPitchers, batters, pitchers, baselines, pitcherBaselines, compareType, comparePeriod, comparePlayerA, comparePlayerB, eraBasis, loadedYears, playerYearsReady]);

  const quickSeasons = useMemo(() => seasonOptions.slice(0, 4), [seasonOptions]);


  return {
    batters,
    pitchers,
    baselines,
    pitcherBaselines,
    mlInsights,
    selectedTeam,
    setSelectedTeam,
    teamYear,
    setTeamYear,
    openTeamView,
    dataStatus,
    archiveLoaded,
    archiveLoading,
    loadWarning,
    lastUpdated,
    allPlayers,
    seasonOptions,
    seasonSpanLabel,
    activeView,
    setActiveView,
    openScheduleView,
    viewMode,
    setViewMode,
    tableDetailMode,
    setTableDetailMode,
    showGlossary,
    setShowGlossary,
    showTierGuide,
    setShowTierGuide,
    period,
    setPeriod,
    positionTab,
    leagueFilter,
    setLeagueFilter,
    tierFilter,
    setTierFilter,
    tableQuery,
    setTableQuery,
    qualifiedOnly,
    setQualifiedOnly,
    eraBasis,
    setEraBasis,
    sortConfig,
    showTierInfo,
    setShowTierInfo,
    setPage,
    latestSeason,
    profilePeriod,
    setProfilePeriod,
    setSelectedPlayerId,
    compareType,
    comparePeriod,
    setComparePeriod,
    setComparePlayerA,
    setComparePlayerB,
    swapComparePlayers,
    searchQuery,
    setSearchQuery,
    searchOpen,
    setSearchOpen,
    searchRef,
    recentSearches,
    removeRecentSearch,
    clearRecentSearches,
    pinnedTeam,
    recentTeams,
    togglePinTeam,
    featuredSearchChips: useMemo(() => buildFeaturedSearchChips(topHighlights, allPlayers), [topHighlights, allPlayers]),
    relatedSearchChips: useMemo(
      () => buildRelatedSearchChips(searchResults[0] || selectedPlayer || null, allPlayers, mlInsights),
      [searchResults, selectedPlayer, allPlayers, mlInsights]
    ),
    leagueOptions,
    handlePositionTabChange,
    handleCompareTypeChange,
    openPlayerProfile,
    openCompareWithPlayer,
    searchResults,
    tierDistribution,
    leaderboardRows,
    pageSize,
    totalPages,
    safePage,
    pagedRows,
    topHighlights,
    dashboardTop4,
    handleSort,
    selectedPlayer,
    selectedPlayerId,
    selectedPlayerLoading,
    playerNotFound,
    playerYearsReady,
    getPlayerDirectoryInfo,
    profileType,
    setProfileType,
    hasBatterProfile,
    hasPitcherProfile,
    profileData,
    compareData,
    allBatters,
    allPitchers,
    loadedYears,
    ensureYearsLoaded,
    ensureArchiveLoaded,
    ensurePlayerYearsLoaded,
    quickSeasons,
  };
}
