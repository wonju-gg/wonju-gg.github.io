import { useEffect, useMemo, useRef, useState } from 'react';
import TIER_RULES from '../../../config/tier-rules.json';
import {
  MOCK_BATTERS,
  compareWithTieBreakers,
  computeBatterStats,
  computeBatterTier,
  computePitcherStats,
  computePitcherTier,
  computePkmnStatBars
} from './domain';
import { useWonjuData } from './useWonjuData';

export function useWonjuPage() {
  const { batters, pitchers, dataStatus, lastUpdated } = useWonjuData();
  const allPlayers = useMemo(() => [...batters, ...pitchers], [batters, pitchers]);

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
  const [activeView, setActiveView] = useState<'leaderboard' | 'profile' | 'compare'>('leaderboard');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [tableDetailMode, setTableDetailMode] = useState<'basic' | 'full'>('basic');
  const [showGlossary, setShowGlossary] = useState(false);

  // 랭킹 필터 상태
  const [period, setPeriod] = useState('ALL');
  const [positionTab, setPositionTab] = useState<'BATTER' | 'PITCHER'>('BATTER');
  const [leagueFilter, setLeagueFilter] = useState('전체 리그');
  const [tierFilter, setTierFilter] = useState<'ALL' | 'S' | 'A' | 'B' | 'C'>('ALL');
  const [tableQuery, setTableQuery] = useState('');
  const [qualifiedOnly, setQualifiedOnly] = useState(true);
  const [eraBasis, setEraBasis] = useState(7);
  const [sortConfig, setSortConfig] = useState({ key: 'ops', dir: 'desc' });
  const [showTierInfo, setShowTierInfo] = useState(false);
  const [page, setPage] = useState(1);

  // 프로필 상태
  const [selectedPlayerId, setSelectedPlayerId] = useState('WJ-1001');
  const [profilePeriod, setProfilePeriod] = useState('ALL');

  // 1:1 비교 상태
  const [compareType, setCompareType] = useState<'BATTER' | 'PITCHER'>('BATTER');
  const [comparePeriod, setComparePeriod] = useState('ALL');
  const [comparePlayerA, setComparePlayerA] = useState('WJ-1001');
  const [comparePlayerB, setComparePlayerB] = useState('WJ-1002');

  // 글로벌 검색 상태
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);

  const leagueOptions = useMemo(() => {
    const source = positionTab === 'BATTER' ? batters : pitchers;
    return ['전체 리그', ...new Set(source.flatMap((player) => player.seasons.map((season: any) => season.league)))];
  }, [batters, pitchers, positionTab]);

  useEffect(() => {
    if (dataStatus !== 'live') return;

    const sortedBatters = [...batters].sort(
      (a, b) => computeBatterStats(b.seasons).pa - computeBatterStats(a.seasons).pa
    );
    const defaultPool = sortedBatters.length > 0 ? sortedBatters : pitchers;
    if (defaultPool.length === 0) return;

    setCompareType(sortedBatters.length > 0 ? 'BATTER' : 'PITCHER');
    setSelectedPlayerId(defaultPool[0].id);
    setComparePlayerA(defaultPool[0].id);
    setComparePlayerB(defaultPool[1]?.id || defaultPool[0].id);
  }, [batters, dataStatus, pitchers]);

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

  const handlePositionTabChange = (nextPos: 'BATTER' | 'PITCHER') => {
    setPositionTab(nextPos);
    setLeagueFilter('전체 리그');
    setTierFilter('ALL');
    setSortConfig(nextPos === 'BATTER' ? { key: 'ops', dir: 'desc' } : { key: 'era', dir: 'asc' });
  };

  const handleCompareTypeChange = (nextType: 'BATTER' | 'PITCHER') => {
    setCompareType(nextType);
    const pool = nextType === 'BATTER' ? batters : pitchers;
    if (pool.length >= 2) {
      setComparePlayerA(pool[0].id);
      setComparePlayerB(pool[1].id);
    } else if (pool.length === 1) {
      setComparePlayerA(pool[0].id);
      setComparePlayerB(pool[0].id);
    }
  };

  const openPlayerProfile = (playerId: string) => {
    setSelectedPlayerId(playerId);
    setProfilePeriod('ALL');
    setActiveView('profile');
    setSearchOpen(false);
    setSearchQuery('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openCompareWithPlayer = (player: any) => {
    const pool = player.type === 'BATTER' ? batters : pitchers;
    setCompareType(player.type);
    setComparePlayerA(player.id);
    const opponent = pool.find((p) => p.id !== player.id) || player;
    setComparePlayerB(opponent.id);
    setComparePeriod('ALL');
    setActiveView('compare');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // 글로벌 검색 결과
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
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
  }, [allPlayers, searchQuery]);

  // 티어 필터 적용 전 기본 목록 (티어 분포 계산용)
  const baseRows = useMemo(() => {
    const source = positionTab === 'BATTER' ? batters : pitchers;
    const isCareer = period === 'ALL';
    const q = tableQuery.trim().toLowerCase();

    return source
      .map((player) => {
        let targetRecords = isCareer
          ? player.seasons
          : player.seasons.filter((s: any) => s.year === period);

        if (leagueFilter !== '전체 리그') {
          targetRecords = targetRecords.filter((s: any) => s.league === leagueFilter);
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
            ? computeBatterStats(targetRecords)
            : computePitcherStats(targetRecords, eraBasis);

        const tier =
          positionTab === 'BATTER'
            ? computeBatterTier(stats, isCareer && leagueFilter === '전체 리그')
            : computePitcherTier(stats, isCareer && leagueFilter === '전체 리그', eraBasis);

        return {
          player,
          team: latestRecord.team,
          league: latestRecord.league,
          leagueGroupCode: latestRecord.leagueGroupCode,
          era_eligible:
            player.type === 'PITCHER' &&
            targetRecords.some((record: any) => record.era_eligible === true),
          stats,
          tier
        };
      })
      .filter(Boolean)
      .filter((row: any) => (!qualifiedOnly ? true : row.tier !== 'UNRANKED'));
  }, [batters, pitchers, positionTab, period, leagueFilter, tableQuery, qualifiedOnly, eraBasis]);

  // 티어 분포 통계
  const tierDistribution = useMemo(() => {
    const counts = { S: 0, A: 0, B: 0, C: 0 };
    for (const row of baseRows as any[]) {
      if (row.tier in counts) counts[row.tier as keyof typeof counts] += 1;
    }
    const total = Math.max(1, counts.S + counts.A + counts.B + counts.C);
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
    const isCareer = period === 'ALL';
    const topBatters = batters
      .map((p) => {
        const recs = isCareer ? p.seasons : p.seasons.filter((s: any) => s.year === period);
        if (recs.length === 0) return null;
        const stats = computeBatterStats(recs);
        return { player: p, stats, tier: computeBatterTier(stats, isCareer), team: recs[0].team };
      })
      .filter((x: any) => x && x.tier !== 'UNRANKED')
      .sort((a: any, b: any) => b.stats.ops - a.stats.ops);

    const topPitchers = pitchers
      .map((p) => {
        const recs = isCareer ? p.seasons : p.seasons.filter((s: any) => s.year === period);
        if (recs.length === 0) return null;
        const stats = computePitcherStats(recs, eraBasis);
        return {
          player: p,
          stats,
          tier: computePitcherTier(stats, isCareer, eraBasis),
          team: recs[0].team,
          era_eligible: recs.some((record: any) => record.era_eligible === true)
        };
      })
      .filter((x: any) => x && x.tier !== 'UNRANKED')
      .sort((a: any, b: any) => a.stats.era - b.stats.era);

    return {
      topBatter: topBatters[0] || null,
      topPitcher: topPitchers[0] || null
    };
  }, [batters, pitchers, period, eraBasis]);

  const handleSort = (key: string) => {
    setSortConfig((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' };
      }
      const lowerIsBetter =
        key === 'era' ||
        key === 'whip' ||
        key === 'bb9' ||
        key === 'name' ||
        (positionTab === 'PITCHER' && (key === 'l' || key === 'er' || key === 'r' || key === 'h' || key === 'bb'));
      return { key, dir: lowerIsBetter ? 'asc' : 'desc' };
    });
  };

  // ==========================================================================
  // 선수 상세 프로필 데이터
  // ==========================================================================
  const selectedPlayer = useMemo(
    () => allPlayers.find((p) => p.id === selectedPlayerId) || allPlayers[0] || MOCK_BATTERS[0],
    [allPlayers, selectedPlayerId]
  );

  const profileData = useMemo(() => {
    const isCareer = profilePeriod === 'ALL';
    const targetRecords = isCareer
      ? selectedPlayer.seasons
      : selectedPlayer.seasons.filter((s: any) => s.year === profilePeriod);

    const careerStats =
      selectedPlayer.type === 'BATTER'
        ? computeBatterStats(selectedPlayer.seasons)
        : computePitcherStats(selectedPlayer.seasons, eraBasis);

    const activeStats =
      selectedPlayer.type === 'BATTER'
        ? computeBatterStats(targetRecords)
        : computePitcherStats(targetRecords, eraBasis);

    const tier =
      selectedPlayer.type === 'BATTER'
        ? computeBatterTier(activeStats, isCareer)
        : computePitcherTier(activeStats, isCareer, eraBasis);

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
          ? computeBatterStats([s])
          : computePitcherStats([s], eraBasis)
    }));

    const trendRows = uniqueYears.slice(0, 6).map((year) => {
      const records = selectedPlayer.seasons.filter((season: any) => season.year === year);
      return {
        year,
        computed:
          selectedPlayer.type === 'BATTER'
            ? computeBatterStats(records)
            : computePitcherStats(records, eraBasis)
      };
    });

    return { careerStats, activeStats, tier, statBars, totalPower, uniqueTeams, uniqueYears, seasonRows, trendRows };
  }, [selectedPlayer, profilePeriod, eraBasis]);

  // ==========================================================================
  // 1:1 매치업 데이터
  // ==========================================================================
  const compareData = useMemo(() => {
    const pool = compareType === 'BATTER' ? batters : pitchers;
    if (pool.length === 0) return { pool, a: null, b: null };
    const pA = pool.find((p) => p.id === comparePlayerA) || pool[0];
    const pB = pool.find((p) => p.id === comparePlayerB) || pool[1] || pool[0];
    const isCareer = comparePeriod === 'ALL';

    const getBundle = (p: any) => {
      const recs = isCareer ? p.seasons : p.seasons.filter((s: any) => s.year === comparePeriod);
      const stats =
        compareType === 'BATTER'
          ? computeBatterStats(recs)
          : computePitcherStats(recs, eraBasis);
      const tier =
        compareType === 'BATTER'
          ? computeBatterTier(stats, isCareer)
          : computePitcherTier(stats, isCareer, eraBasis);
      const bars = computePkmnStatBars(p, stats, eraBasis);
      const totalPower = bars.reduce((acc, b) => acc + b.value, 0);
      return { player: p, stats, tier, totalPower, team: p.seasons[0]?.team || '팀 미상' };
    };

    return { pool, a: getBundle(pA), b: getBundle(pB) };
  }, [batters, pitchers, compareType, comparePeriod, comparePlayerA, comparePlayerB, eraBasis]);

  const quickSeasons = useMemo(() => seasonOptions.slice(0, 4), [seasonOptions]);


  return {
    batters,
    pitchers,
    dataStatus,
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
    searchQuery,
    setSearchQuery,
    searchOpen,
    setSearchOpen,
    searchRef,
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
    handleSort,
    selectedPlayer,
    profileData,
    compareData,
    quickSeasons,
  };
}
