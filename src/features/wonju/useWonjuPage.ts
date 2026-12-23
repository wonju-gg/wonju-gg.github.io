import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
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

type AppView = 'leaderboard' | 'records' | 'goldglove' | 'team' | 'profile' | 'compare';
const VALID_VIEWS = new Set<AppView>(['leaderboard', 'records', 'goldglove', 'team', 'profile', 'compare']);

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

function readUrlState(): { view: AppView; player: string | null; type: 'BATTER' | 'PITCHER' | null; a: string | null; b: string | null; team: string | null; year: string | null } {
  if (typeof window === 'undefined') return { view: 'leaderboard', player: null, type: null, a: null, b: null, team: null, year: null };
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
  next: { view: AppView; player?: string | null; type?: 'BATTER' | 'PITCHER' | null; a?: string | null; b?: string | null; team?: string | null; year?: string | null },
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
    archiveCutoffYear,
    ensureArchiveLoaded,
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
  const allPlayers = useMemo(() => [...batters, ...pitchers], [batters, pitchers]);
  // 연도 × 리그 계열별 기준선 (wRC+ 추정용). 타자 데이터가 바뀔 때만 1회 계산
  const baselines = useMemo(() => buildBatterBaselines(batters), [batters]);
  const pitcherBaselines = useMemo(() => buildPitcherBaselines(pitchers), [pitchers]);

  const seasonOptions = useMemo(
    () =>
      [
        'ALL',
        ...new Set(allPlayers.flatMap((player) => player.seasons.map((season: any) => String(season.year))))
      ].sort((a, b) => (a === 'ALL' ? -1 : b === 'ALL' ? 1 : Number(b) - Number(a))),
    [allPlayers]
  );

  const seasonSpanLabel = useMemo(() => {
    const years = seasonOptions.filter((s) => s !== 'ALL').map(Number);
    if (years.length === 0) return '2008~2026';
    return `${Math.min(...years)}~${Math.max(...years)}`;
  }, [seasonOptions]);

  // 네비게이션, 뷰 모드, 모달
  const initialUrl = useRef(readUrlState());
  const urlHydratedRef = useRef({ player: false, compare: false });
  const [activeView, setActiveViewState] = useState<AppView>(initialUrl.current.view);
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [tableDetailMode, setTableDetailMode] = useState<'basic' | 'full' | 'saber'>('basic');
  const [showGlossary, setShowGlossary] = useState(false);
  const [showTierGuide, setShowTierGuide] = useState(false);

  // 랭킹 필터 상태 (초기 랜딩은 최신 시즌으로 시작해 9.2MB 아카이브 즉시 다운로드를 피한다)
  const [period, setPeriod] = useState('2026');
  const [positionTab, setPositionTab] = useState<'BATTER' | 'PITCHER'>('BATTER');
  const [leagueFilter, setLeagueFilter] = useState('북원리그');
  const [tierFilter, setTierFilter] = useState<'ALL' | TierGrade>('ALL');
  const [tableQuery, setTableQuery] = useState('');
  const [qualifiedOnly, setQualifiedOnly] = useState(true);
  const [eraBasis, setEraBasis] = useState(7);
  const [sortConfig, setSortConfig] = useState({ key: 'ops', dir: 'desc' });
  const [showTierInfo, setShowTierInfo] = useState(false);
  const [page, setPage] = useState(1);

  // 프로필 상태 (직접 선수를 고르기 전에는 비워 두고 도감 검색 허브를 띄운다)
  const [selectedPlayerId, setSelectedPlayerIdState] = useState(initialUrl.current.player || '');
  const [profileType, setProfileTypeState] = useState<'BATTER' | 'PITCHER'>(initialUrl.current.type || 'BATTER');
  // 기본값은 최신 시즌(예: 2026). 선수가 정해지면 해당 선수의 최신 보유 연도로 맞춘다.
  const [profilePeriod, setProfilePeriod] = useState('2026');
  const [pinnedTeam, setPinnedTeamState] = useState<string | null>(() => loadPinnedTeam());
  const [recentTeams, setRecentTeams] = useState<string[]>(() => loadRecentTeams());
  const [selectedTeam, setSelectedTeamState] = useState(initialUrl.current.team || loadPinnedTeam() || '');
  const [teamYear, setTeamYearState] = useState(initialUrl.current.year || '');

  // 1:1 비교 상태
  const [compareType, setCompareType] = useState<'BATTER' | 'PITCHER'>('BATTER');
  const [comparePeriod, setComparePeriod] = useState('ALL');
  const [comparePlayerA, setComparePlayerAState] = useState(initialUrl.current.a || '');
  const [comparePlayerB, setComparePlayerBState] = useState(initialUrl.current.b || '');

  // 글로벌 검색 상태
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [recentSearches, setRecentSearches] = useState<SearchChipItem[]>(() => loadRecentSearches());
  const searchRef = useRef<HTMLDivElement>(null);

  const leagueOptions = LEAGUE_FILTER_OPTIONS.filter((lg) => lg !== '전체 리그');

  // 통산·과거 시즌·상세 뷰 진입 시에만 9.2MB 과거 시즌 번들 지연 로드
  useEffect(() => {
    if (dataStatus !== 'live' || archiveLoaded) return;
    const isPastYear = period !== 'ALL' && Number(period) < archiveCutoffYear;
    const needsArchive =
      period === 'ALL' ||
      isPastYear ||
      activeView === 'records' ||
      activeView === 'profile' ||
      activeView === 'compare' ||
      activeView === 'team';
    if (needsArchive) {
      void ensureArchiveLoaded();
    }
  }, [activeView, archiveCutoffYear, archiveLoaded, dataStatus, ensureArchiveLoaded, period]);

  // 초기 기본 연도(2026)가 데이터셋에 없으면 최신 연도로 자동 보정
  useEffect(() => {
    if (dataStatus !== 'live' || period === 'ALL') return;
    if (!seasonOptions.includes(period)) {
      const latest = seasonOptions.find((s) => s !== 'ALL');
      if (latest) setPeriod(latest);
    }
  }, [dataStatus, period, seasonOptions]);

  useEffect(() => {
    if (dataStatus !== 'live' || allPlayers.length === 0) return;

    const urlPlayer = initialUrl.current.player ? resolvePlayerId(initialUrl.current.player) : null;
    const urlA = initialUrl.current.a ? resolvePlayerId(initialUrl.current.a) : null;
    const urlB = initialUrl.current.b ? resolvePlayerId(initialUrl.current.b) : null;
    const hasPlayer = (id: string | null) => Boolean(id && (batterById.has(id) || pitcherById.has(id)));

    if (!urlHydratedRef.current.player) {
      if (hasPlayer(urlPlayer)) {
        setSelectedPlayerIdState(urlPlayer as string);
        urlHydratedRef.current.player = true;
      } else if (archiveLoaded) {
        // 이미 사용자가 선택한 선수가 있으면 ''로 덮어쓰지 않는다 (홈에서 선수 클릭 직후 아카이브가 도착해도 도감 상세 유지)
        if (!selectedPlayerId) setSelectedPlayerIdState('');
        urlHydratedRef.current.player = true;
      }
    }

    if (!urlHydratedRef.current.compare) {
      const readyA = !urlA || hasPlayer(urlA);
      const readyB = !urlB || hasPlayer(urlB);
      if ((readyA && readyB) || archiveLoaded) {
        const resolvedA = hasPlayer(urlA) ? (urlA as string) : '';
        const resolvedB = hasPlayer(urlB) ? (urlB as string) : '';
        const playerAObj = resolvedA ? batterById.get(resolvedA) || pitcherById.get(resolvedA) : null;
        setCompareType(playerAObj?.type || (batters.length > 0 ? 'BATTER' : 'PITCHER'));
        setComparePlayerAState(resolvedA);
        setComparePlayerBState(resolvedB);
        urlHydratedRef.current.compare = true;
      }
    }
  }, [allPlayers.length, archiveLoaded, batterById, batters.length, dataStatus, pitcherById, selectedPlayerId]);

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
      setComparePeriod('ALL');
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

  const setProfileType = (nextType: 'BATTER' | 'PITCHER') => {
    setProfileTypeState(nextType);
    const nextPool = nextType === 'BATTER' ? batters : pitchers;
    const nextPlayer = nextPool.find((p) => p.id === selectedPlayerId) || null;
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
    const hasBatter = batters.some((p) => p.id === id);
    const hasPitcher = pitchers.some((p) => p.id === id);
    const nextType: 'BATTER' | 'PITCHER' =
      preferredType === 'PITCHER' && hasPitcher
        ? 'PITCHER'
        : preferredType === 'BATTER' && hasBatter
        ? 'BATTER'
        : hasBatter
        ? 'BATTER'
        : 'PITCHER';
    const nextPool = nextType === 'BATTER' ? batters : pitchers;
    const nextPlayer = nextPool.find((p) => p.id === id) || null;
    setSelectedPlayerIdState(id);
    setProfileTypeState(nextType);
    setProfilePeriod(latestSeasonForPlayer(nextPlayer));
    if (activeView === 'profile') {
      writeUrlState({ view: 'profile', player: id, type: nextType }, 'push');
    }
  };

  const setComparePlayerA = (id: string) => {
    setComparePlayerAState(id);
    if (activeView === 'compare') {
      writeUrlState({ view: 'compare', a: id, b: comparePlayerB }, 'replace');
    }
  };

  const setComparePlayerB = (id: string) => {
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
  useEffect(() => {
    if (dataStatus !== 'live') return;
    const needsMlInsights =
      activeView === 'profile' ||
      activeView === 'compare' ||
      (searchOpen && deferredSearchQuery.trim().length > 0);
    if (needsMlInsights) {
      void ensureMlInsightsLoaded();
    }
  }, [activeView, dataStatus, deferredSearchQuery, ensureMlInsightsLoaded, searchOpen]);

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

  const handlePositionTabChange = (nextPos: 'BATTER' | 'PITCHER') => {
    setPositionTab(nextPos);
    setTierFilter('ALL');
    setSortConfig(nextPos === 'BATTER' ? { key: 'ops', dir: 'desc' } : { key: 'eraSafe', dir: 'asc' });
  };

  const handleCompareTypeChange = (nextType: 'BATTER' | 'PITCHER') => {
    setCompareType(nextType);
    setComparePlayerAState('');
    setComparePlayerBState('');
    if (activeView === 'compare') {
      writeUrlState({ view: 'compare', a: null, b: null }, 'replace');
    }
  };

  const openPlayerProfile = (playerId: string, preferredType?: 'BATTER' | 'PITCHER') => {
    // 직접 진입한 선수 선택을 초기 URL 하이드레이션(아카이브 도착 시)이 덮어쓰지 않도록 표시
    urlHydratedRef.current.player = true;
    const hasBatter = batters.some((p) => p.id === playerId);
    const hasPitcher = pitchers.some((p) => p.id === playerId);
    const nextType: 'BATTER' | 'PITCHER' =
      preferredType === 'PITCHER' && hasPitcher
        ? 'PITCHER'
        : preferredType === 'BATTER' && hasBatter
        ? 'BATTER'
        : hasBatter
        ? 'BATTER'
        : 'PITCHER';
    const targetObj = (nextType === 'BATTER' ? batters : pitchers).find((p) => p.id === playerId);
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
  };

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
    const opponent = pool.find((p) => p.id !== player.id) || player;
    setComparePlayerBState(opponent.id);
    setComparePeriod('ALL');
    setActiveViewState('compare');
    writeUrlState({ view: 'compare', a: player.id, b: opponent.id }, 'push');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // 글로벌 검색 결과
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
          p.seasons.some((s: any) => s.team.toLowerCase().includes(q))
        );
      })
      .slice(0, 10);
  }, [allPlayers, deferredSearchQuery]);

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
        const stats =
          positionTab === 'BATTER'
            ? computeBatterStats(targetRecords, baselines)
            : computePitcherStats(targetRecords, eraBasis, pitcherBaselines);

        const composite =
          positionTab === 'BATTER'
            ? computeBatterComposite(stats, isCareer)
            : computePitcherComposite(stats, isCareer, eraBasis);
        const tier =
          positionTab === 'BATTER'
            ? computeBatterTier(stats, isCareer, composite.score)
            : computePitcherTier(stats, isCareer, eraBasis, composite.score);

        return {
          player,
          team: latestRecord.team,
          league: latestRecord.league,
          leagueGroupCode: latestRecord.leagueGroupCode,
          era_eligible:
            player.type === 'PITCHER' &&
            targetRecords.some((record: any) => record.era_eligible === true),
          stats,
          tier,
          tierScore: composite.score,
          scout2080: composite.scout2080
        };
      })
      .filter(Boolean)
      .filter((row: any) => (!qualifiedOnly ? true : row.tier !== 'UNRANKED'));
  }, [activeView, batters, pitchers, baselines, pitcherBaselines, positionTab, period, leagueFilter, deferredTableQuery, qualifiedOnly, eraBasis]);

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
  const pageSize = viewMode === 'cards' ? 24 : 50;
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
    const topBatters = batters
      .map((p) => {
        const recs = isCareer ? p.seasons : p.seasons.filter((s: any) => s.year === period);
        if (recs.length === 0) return null;
        const stats = computeBatterStats(recs, baselines);
        return {
          player: p,
          stats,
          tier: computeBatterTier(stats, isCareer),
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
        const stats = computePitcherStats(recs, eraBasis, pitcherBaselines);
        return {
          player: p,
          stats,
          tier: computePitcherTier(stats, isCareer, eraBasis),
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
  }, [activeView, selectedPlayerId, batters, pitchers, baselines, pitcherBaselines, period, eraBasis]);

  // 2026 현 시즌 기준 대시보드 TOP 4 (북원/영서 리그 분리 · 규정 충족자 중 리그 내 Z-score + 소표본 보정 100점 순)
  const dashboardTop4 = useMemo(() => {
    const targetYear = seasonOptions.find((s) => s !== 'ALL') || '2026';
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
          const stats = computeBatterStats(recs, baselines);
          const composite = computeBatterComposite(stats, false);
          const tier = computeBatterTier(stats, false, composite.score);
          if (tier === 'UNRANKED') return null;
          return {
            player: p,
            stats,
            tier,
            tierScore: composite.score,
            scout2080: composite.scout2080,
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
          const stats = computePitcherStats(recs, eraBasis, pitcherBaselines);
          const composite = computePitcherComposite(stats, false, eraBasis);
          const tier = computePitcherTier(stats, false, eraBasis, composite.score);
          if (tier === 'UNRANKED') return null;
          return {
            player: p,
            stats,
            tier,
            tierScore: composite.score,
            scout2080: composite.scout2080,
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
  }, [activeView, batters, pitchers, baselines, pitcherBaselines, seasonOptions, eraBasis]);

  const handleSort = (key: string) => {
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
  };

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

  const hasBatterProfile = useMemo(
    () => Boolean(selectedPlayer && batterById.has(selectedPlayer.id)),
    [batterById, selectedPlayer]
  );
  const hasPitcherProfile = useMemo(
    () => Boolean(selectedPlayer && pitcherById.has(selectedPlayer.id)),
    [pitcherById, selectedPlayer]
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
    if (activeView !== 'compare') return { pool: [], a: null, b: null };
    const pool = compareType === 'BATTER' ? batters : pitchers;
    if (pool.length === 0) return { pool, a: null, b: null };
    const pA = comparePlayerA ? pool.find((p) => p.id === comparePlayerA) || null : null;
    const pB = comparePlayerB ? pool.find((p) => p.id === comparePlayerB) || null : null;
    const isCareer = comparePeriod === 'ALL';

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

    return { pool, a: pA ? getBundle(pA) : null, b: pB ? getBundle(pB) : null };
  }, [activeView, batters, pitchers, baselines, pitcherBaselines, compareType, comparePeriod, comparePlayerA, comparePlayerB, eraBasis]);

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
    profileType,
    setProfileType,
    hasBatterProfile,
    hasPitcherProfile,
    profileData,
    compareData,
    quickSeasons,
  };
}
