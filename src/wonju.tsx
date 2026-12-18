import {
  computePkmnStatBars,
  formatInnings,
  formatRate,
  getDexBarColor,
  getDexValueColor
} from './features/wonju/domain';
import { useWonjuPage } from './features/wonju/useWonjuPage';
import {
  ArchetypeChip,
  DivisionChip,
  EraAwardBadge,
  GlossaryModal,
  PlayerSearchSelect,
  StatTh,
  TeamBadge,
  TierBadge,
  getLeagueDivisionBadge
} from './features/wonju/components/Shared';
import {
  GAME_RULE_SUMMARY,
  LEAGUE_RULE_SUMMARY,
  TIER_RULE_SUMMARY
} from './features/wonju/constants';
import {
  Search,
  Trophy,
  BarChart3,
  Swords,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Shield,
  Flame,
  TrendingUp,
  Info,
  User,
  Calendar,
  SlidersHorizontal,
  Sparkles,
  Award,
  X,
  LayoutGrid,
  Table2,
  Zap,
  Hash,
  BookOpen,
  HelpCircle,
  Eye
} from 'lucide-react';

// ============================================================================
// 화면 렌더링: 상태와 데이터 처리는 features/wonju의 도메인/훅에 위치
// ============================================================================

export default function App() {
  const {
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
  } = useWonjuPage();

  if (dataStatus === 'loading' || dataStatus === 'empty') {
    return (
      <main className="min-h-screen bg-dex-grid flex items-center justify-center px-6">
        <section className="max-w-md w-full bg-[#101726] border border-slate-800 rounded-2xl p-8 text-center shadow-2xl">
          <div className="w-12 h-12 rounded-2xl bg-[#5383E8]/15 border border-[#5383E8]/35 flex items-center justify-center mx-auto mb-4">
            <Trophy className="w-6 h-6 text-[#7BA4F7]" />
          </div>
          <h1 className="text-xl font-black text-white">
            {dataStatus === 'loading' ? 'WONJU.GG 데이터 불러오는 중' : '등록된 기록이 아직 없습니다'}
          </h1>
          <p className="mt-2 text-xs text-slate-400">
            {dataStatus === 'loading'
              ? '원주시야구소프트볼협회 역대 기록 데이터베이스를 연결하고 있습니다.'
              : '공개 기록 JSON 파일에 아직 데이터가 없습니다.'}
          </p>
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-dex-grid text-slate-100 flex flex-col selection:bg-[#5383E8]/30 selection:text-white">
      {/* 폴백 안내 */}
      {dataStatus === 'fallback' && (
        <div role="status" className="bg-amber-950/70 border-b border-amber-500/25 px-4 py-1.5 text-center text-[11px] text-amber-200">
          공개 데이터를 불러오지 못해 화면 확인용 예시 데이터를 표시하고 있습니다.
        </div>
      )}

      {/* ====================================================================
          상단 네비게이션 (OP.GG × 포켓몬 챔피언스 클린 헤더)
      ==================================================================== */}
      <header className="sticky top-0 z-40 bg-[#0a0f1c]/88 backdrop-blur-xl border-b border-slate-800/85">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* 브랜드 */}
          <button
            onClick={() => setActiveView('leaderboard')}
            className="flex items-center gap-2.5 text-left group shrink-0"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#5383E8] via-indigo-500 to-cyan-400 p-[1px] shadow-lg shadow-[#5383E8]/25 group-hover:scale-105 transition-transform">
              <div className="w-full h-full rounded-[11px] bg-[#0c1322] flex items-center justify-center">
                <Trophy className="w-4.5 h-4.5 text-[#8AB0FF]" />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-lg font-black tracking-tight text-white">
                  WONJU<span className="text-[#5383E8]">.GG</span>
                </span>
                <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                  원주야구
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-none hidden sm:block">
                북원(2부) · 영서(3부) 통합 기록실
              </p>
            </div>
          </button>

          {/* 중앙 메뉴 탭 */}
          <nav className="hidden md:flex items-center gap-1 bg-[#101726] p-1 rounded-xl border border-slate-800">
            {[
              { id: 'leaderboard', label: '티어 랭킹', icon: BarChart3 },
              { id: 'profile', label: '선수 도감', icon: User },
              { id: 'compare', label: '1:1 비교', icon: Swords }
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeView === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveView(tab.id as any)}
                  className={`flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    isActive
                      ? 'bg-[#5383E8] text-white shadow-md shadow-[#5383E8]/30'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* 우측 검색 + 용어 가이드 버튼 */}
          <div className="flex items-center gap-2 flex-1 md:flex-initial justify-end">
            <div className="relative flex-1 max-w-[230px] sm:max-w-xs" ref={searchRef}>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  placeholder="선수 이름 · 팀 검색..."
                  className="w-full bg-[#101726] border border-slate-800 focus:border-[#5383E8] rounded-xl pl-9 pr-8 py-2 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-colors"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {searchOpen && searchQuery.trim().length > 0 && (
                <div className="absolute right-0 mt-2 w-72 sm:w-80 bg-[#121a2d] border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden z-50">
                  {searchResults.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400">일치하는 선수 또는 팀이 없습니다.</div>
                  ) : (
                    <div className="divide-y divide-slate-800/80">
                      {searchResults.map((p) => (
                        <button
                          key={p.id}
                          onClick={() => openPlayerProfile(p.id)}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between hover:bg-slate-800/60 transition-colors text-left"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-sm text-white">{p.name}</span>
                              {p.backNumber != null && (
                                <span className="text-[11px] font-mono text-slate-400">#{p.backNumber}</span>
                              )}
                            </div>
                            <div className="mt-1 flex items-center gap-1.5">
                              <TeamBadge team={p.seasons[0]?.team || '팀 미상'} />
                              <span className="text-[11px] text-slate-500">{p.seasons[0]?.year}</span>
                            </div>
                          </div>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-900 text-slate-300 border border-slate-700">
                            {p.type === 'BATTER' ? '타자' : '투수'}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              onClick={() => setShowGlossary(true)}
              title="야구 기록 용어 설명"
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#101726] hover:bg-[#17223a] border border-slate-800 hover:border-[#5383E8]/50 text-xs font-bold text-slate-300 hover:text-white transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#7BA4F7]" />
              <span className="hidden sm:inline">용어 가이드</span>
            </button>
          </div>
        </div>

        {/* 모바일 탭 */}
        <div className="flex md:hidden border-t border-slate-800/80 bg-[#0a0f1c]">
          {[
            { id: 'leaderboard', label: '티어 랭킹', icon: BarChart3 },
            { id: 'profile', label: '선수 도감', icon: User },
            { id: 'compare', label: '1:1 비교', icon: Swords }
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeView === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveView(tab.id as any)}
                className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 text-xs font-bold border-b-2 transition-colors ${
                  isActive ? 'border-[#5383E8] text-[#8AB0FF] bg-[#5383E8]/8' : 'border-transparent text-slate-400'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* ====================================================================
          메인 콘텐츠 영역
      ==================================================================== */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5">
        {/* ==================================================================
            VIEW 1: 티어 랭킹 (OP.GG 랭킹 + 포켓몬 챔피언스 도감 카드)
        ================================================================== */}
        {activeView === 'leaderboard' && (
          <>
            {/* 상단 히어로 + 티어 분포 + 최고 타자/투수 스포트라이트 */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* 좌측 메타 요약 & 클릭 가능한 티어 분포 */}
              <div className="lg:col-span-5 bg-gradient-to-br from-[#131d34] via-[#0f1627] to-[#0b101d] border border-slate-800/90 rounded-2xl p-5 flex flex-col justify-between relative overflow-hidden shadow-xl">
                <div className="absolute -right-12 -top-12 w-44 h-44 rounded-full bg-[#5383E8]/14 blur-3xl pointer-events-none" />
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#5383E8]/15 text-[#8AB0FF] border border-[#5383E8]/35">
                      <Zap className="w-3 h-3" /> {period === 'ALL' ? `통산 (${seasonSpanLabel})` : `${period} 시즌`}
                    </span>
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                      북원 2부
                    </span>
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-teal-500/15 text-teal-300 border border-teal-400/25">
                      영서 3부
                    </span>
                  </div>
                  <h1 className="text-2xl font-black tracking-tight text-white">
                    원주 사회인야구 <span className="text-[#7BA4F7]">티어 랭킹</span>
                  </h1>
                  <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                    어려운 영어 기록 대신 <strong className="text-slate-200">쉬운 한글 지표</strong>로 한눈에 확인하세요.
                    항목 이름을 누르면 정렬되고, 마우스를 올리면 설명이 뜹니다.
                  </p>
                </div>

                {/* 등록 인원 + 티어 분포 바 */}
                <div className="mt-4 pt-3.5 border-t border-slate-800/80 space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-[#080c14]/75 rounded-xl py-2 px-2 border border-slate-800/70">
                      <p className="text-[10px] text-slate-500 font-semibold">등록 타자</p>
                      <p className="text-base font-black text-white tabular-nums">{batters.length.toLocaleString()}</p>
                    </div>
                    <div className="bg-[#080c14]/75 rounded-xl py-2 px-2 border border-slate-800/70">
                      <p className="text-[10px] text-slate-500 font-semibold">등록 투수</p>
                      <p className="text-base font-black text-emerald-300 tabular-nums">{pitchers.length.toLocaleString()}</p>
                    </div>
                    <div className="bg-[#080c14]/75 rounded-xl py-2 px-2 border border-slate-800/70">
                      <p className="text-[10px] text-slate-500 font-semibold">현재 조회</p>
                      <p className="text-base font-black text-[#8AB0FF] tabular-nums">{leaderboardRows.length.toLocaleString()}</p>
                    </div>
                  </div>

                  {/* 포켓몬 챔피언스 스타일 티어 분포 막대 */}
                  <div className="space-y-1.5">
                    <div className="flex h-2 w-full rounded-full overflow-hidden bg-[#080c14] border border-slate-800/60">
                      <div className="bg-amber-400 transition-all" style={{ width: `${(tierDistribution.counts.S / tierDistribution.total) * 100}%` }} />
                      <div className="bg-[#5383E8] transition-all" style={{ width: `${(tierDistribution.counts.A / tierDistribution.total) * 100}%` }} />
                      <div className="bg-emerald-400 transition-all" style={{ width: `${(tierDistribution.counts.B / tierDistribution.total) * 100}%` }} />
                      <div className="bg-slate-600 transition-all" style={{ width: `${(tierDistribution.counts.C / tierDistribution.total) * 100}%` }} />
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-bold">
                      {(['S', 'A', 'B', 'C'] as const).map((t) => {
                        const active = tierFilter === t;
                        const color =
                          t === 'S' ? 'text-amber-300' : t === 'A' ? 'text-[#8AB0FF]' : t === 'B' ? 'text-emerald-300' : 'text-slate-400';
                        return (
                          <button
                            key={t}
                            onClick={() => setTierFilter((prev) => (prev === t ? 'ALL' : t))}
                            className={`px-1.5 py-0.5 rounded transition-colors ${color} ${
                              active ? 'bg-white/10 ring-1 ring-white/20' : 'hover:bg-white/5'
                            }`}
                          >
                            {t}티어 {tierDistribution.counts[t]}명
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* 우측 스포트라이트 2카드 */}
              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {topHighlights.topBatter && (
                  <button
                    onClick={() => openPlayerProfile(topHighlights.topBatter.player.id)}
                    className="group dex-card-S rounded-2xl p-5 text-left transition-all flex flex-col justify-between relative overflow-hidden border"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-extrabold text-amber-300 flex items-center gap-1.5">
                        <Flame className="w-3.5 h-3.5" /> 최고 타자 1위
                      </span>
                      <TierBadge tier={topHighlights.topBatter.tier} size="sm" />
                    </div>
                    <div className="my-3">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="text-2xl font-black text-white group-hover:text-amber-200 transition-colors">
                          {topHighlights.topBatter.player.name}
                        </span>
                        {topHighlights.topBatter.player.backNumber != null && (
                          <span className="text-xs font-mono text-slate-400">등번호 {topHighlights.topBatter.player.backNumber}</span>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                        <TeamBadge team={topHighlights.topBatter.team} />
                        <ArchetypeChip type="BATTER" stats={topHighlights.topBatter.stats} />
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-3 border-t border-amber-400/20 text-center">
                      <div>
                        <p className="text-[10px] text-slate-400">출루+장타</p>
                        <p className="text-sm font-black font-mono text-amber-300 tabular-nums">
                          {topHighlights.topBatter.stats.ops.toFixed(3)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400">타율</p>
                        <p className="text-sm font-bold font-mono text-white tabular-nums">
                          {formatRate(topHighlights.topBatter.stats.avg)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400">홈런</p>
                        <p className="text-sm font-bold font-mono text-emerald-300 tabular-nums">
                          {topHighlights.topBatter.stats.hr}개
                        </p>
                      </div>
                    </div>
                  </button>
                )}

                {topHighlights.topPitcher && (
                  <button
                    onClick={() => openPlayerProfile(topHighlights.topPitcher.player.id)}
                    className="group dex-card-A rounded-2xl p-5 text-left transition-all flex flex-col justify-between relative overflow-hidden border"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-extrabold text-[#8AB0FF] flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5" /> 최고 투수 1위
                      </span>
                      <div className="flex items-center gap-1">
                        {topHighlights.topPitcher.era_eligible && <EraAwardBadge />}
                        <TierBadge tier={topHighlights.topPitcher.tier} size="sm" />
                      </div>
                    </div>
                    <div className="my-3">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="text-2xl font-black text-white group-hover:text-sky-200 transition-colors">
                          {topHighlights.topPitcher.player.name}
                        </span>
                        {dataStatus !== 'live' && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">예시</span>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                        <TeamBadge team={topHighlights.topPitcher.team} />
                        <ArchetypeChip type="PITCHER" stats={topHighlights.topPitcher.stats} />
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[#5383E8]/20 text-center">
                      <div>
                        <p className="text-[10px] text-slate-400">평균자책({eraBasis}회)</p>
                        <p className="text-sm font-black font-mono text-[#8AB0FF] tabular-nums">
                          {topHighlights.topPitcher.stats.era.toFixed(2)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400">이닝당 주자</p>
                        <p className="text-sm font-bold font-mono text-white tabular-nums">
                          {topHighlights.topPitcher.stats.whip.toFixed(2)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400">탈삼진</p>
                        <p className="text-sm font-bold font-mono text-emerald-300 tabular-nums">
                          {topHighlights.topPitcher.stats.so}개
                        </p>
                      </div>
                    </div>
                  </button>
                )}
              </div>
            </section>

            {/* 필터 툴바 */}
            <section className="bg-[#101726]/95 border border-slate-800 rounded-2xl p-4 space-y-3 shadow-lg">
              {/* 1행: 포지션 + 시즌 + 검색 + 뷰 모드 */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {/* 타자/투수 탭 */}
                  <div className="inline-flex bg-[#080c14] p-1 rounded-xl border border-slate-800">
                    <button
                      onClick={() => handlePositionTabChange('BATTER')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                        positionTab === 'BATTER' ? 'bg-amber-400 text-[#080c14] shadow-sm' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      타자
                    </button>
                    <button
                      onClick={() => handlePositionTabChange('PITCHER')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                        positionTab === 'PITCHER' ? 'bg-emerald-400 text-[#080c14] shadow-sm' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      투수
                    </button>
                  </div>

                  {/* 빠른 시즌 버튼 */}
                  <div className="inline-flex items-center gap-1 bg-[#080c14] p-1 rounded-xl border border-slate-800">
                    {quickSeasons.map((s) => (
                      <button
                        key={s}
                        onClick={() => setPeriod(s)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                          period === s ? 'bg-[#5383E8] text-white shadow-sm' : 'text-slate-400 hover:text-white hover:bg-slate-800/70'
                        }`}
                      >
                        {s === 'ALL' ? '통산' : s}
                      </button>
                    ))}
                  </div>

                  {/* 전체 시즌 선택 */}
                  <div className="flex items-center gap-1.5 bg-[#080c14] border border-slate-800 rounded-xl px-2.5 py-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    <select
                      value={period}
                      onChange={(e) => setPeriod(e.target.value)}
                      className="bg-transparent text-xs font-bold text-slate-200 outline-none cursor-pointer"
                    >
                      {seasonOptions.map((s) => (
                        <option key={s} value={s} className="bg-[#101726] text-slate-100">
                          {s === 'ALL' ? `역대 통산 (${seasonSpanLabel})` : `${s} 시즌`}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* 우측: 목록 검색 + 간단/상세 + 테이블/도감카드 */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 sm:flex-initial">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={tableQuery}
                      onChange={(e) => setTableQuery(e.target.value)}
                      placeholder="목록 내 이름·팀 찾기..."
                      className="w-full sm:w-44 bg-[#080c14] border border-slate-800 focus:border-[#5383E8] rounded-xl pl-8 pr-7 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
                    />
                    {tableQuery && (
                      <button
                        onClick={() => setTableQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {viewMode === 'table' && (
                    <button
                      onClick={() => setTableDetailMode((m) => (m === 'basic' ? 'full' : 'basic'))}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-colors ${
                        tableDetailMode === 'full'
                          ? 'bg-[#5383E8]/20 border-[#5383E8]/50 text-[#8AB0FF]'
                          : 'bg-[#080c14] border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      {tableDetailMode === 'full' ? '상세 기록 켜짐' : '상세 기록 보기'}
                    </button>
                  )}

                  <div className="inline-flex bg-[#080c14] p-1 rounded-xl border border-slate-800">
                    <button
                      onClick={() => setViewMode('table')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors ${
                        viewMode === 'table' ? 'bg-slate-800 text-white' : 'text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      <Table2 className="w-3.5 h-3.5" />
                      표 보기
                    </button>
                    <button
                      onClick={() => setViewMode('cards')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors ${
                        viewMode === 'cards' ? 'bg-slate-800 text-white' : 'text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                      카드 도감
                    </button>
                  </div>
                </div>
              </div>

              {/* 2행: 리그 + 티어 + 규정 충족 + 이닝 기준 + 안내 */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800/80">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 bg-[#080c14] border border-slate-800 rounded-xl px-2.5 py-1.5">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
                    <select
                      value={leagueFilter}
                      onChange={(e) => setLeagueFilter(e.target.value)}
                      className="bg-transparent text-xs font-semibold text-slate-200 outline-none cursor-pointer"
                    >
                      {leagueOptions.map((lg) => {
                        const div = getLeagueDivisionBadge(lg);
                        return (
                          <option key={lg} value={lg} className="bg-[#101726] text-slate-100">
                            {div ? `${lg} (${div})` : lg}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="inline-flex items-center gap-1 bg-[#080c14] p-1 rounded-xl border border-slate-800">
                    {(['ALL', 'S', 'A', 'B', 'C'] as const).map((t) => (
                      <button
                        key={t}
                        onClick={() => setTierFilter(t)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-colors ${
                          tierFilter === t
                            ? t === 'S'
                              ? 'bg-amber-400 text-[#080c14]'
                              : t === 'A'
                              ? 'bg-[#5383E8] text-white'
                              : t === 'B'
                              ? 'bg-emerald-500 text-[#080c14]'
                              : 'bg-slate-700 text-white'
                            : 'text-slate-500 hover:text-slate-200'
                        }`}
                      >
                        {t === 'ALL' ? '전체' : t}
                      </button>
                    ))}
                  </div>

                  <label className="inline-flex items-center gap-2 cursor-pointer select-none bg-[#080c14] border border-slate-800 px-3 py-1.5 rounded-xl">
                    <input
                      type="checkbox"
                      checked={qualifiedOnly}
                      onChange={(e) => setQualifiedOnly(e.target.checked)}
                      className="accent-[#5383E8] w-3.5 h-3.5 rounded"
                    />
                    <span className="text-xs text-slate-300 font-semibold">
                      규정 {positionTab === 'BATTER' ? '타석' : '이닝'} 충족만
                    </span>
                  </label>

                  {positionTab === 'PITCHER' && (
                    <div className="inline-flex items-center gap-1 bg-[#080c14] p-1 rounded-xl border border-slate-800">
                      <span className="text-[11px] text-slate-400 px-1.5 font-semibold">자책 기준</span>
                      {[7, 9].map((basis) => (
                        <button
                          key={basis}
                          onClick={() => setEraBasis(basis)}
                          className={`px-2 py-0.5 rounded-lg text-xs font-bold transition-colors ${
                            eraBasis === basis ? 'bg-[#5383E8] text-white' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {basis}이닝
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setShowGlossary(true)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#7BA4F7] hover:underline"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    용어가 헷갈리나요?
                  </button>
                  <button
                    onClick={() => setShowTierInfo((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-white transition-colors"
                  >
                    <Info className="w-3.5 h-3.5" />
                    티어·규정 기준
                    {showTierInfo ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {showTierInfo && (
                <div className="bg-[#080c14] border border-slate-800 rounded-xl p-4 text-xs text-slate-300 grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="bg-[#101726] p-3 rounded-xl border border-slate-800/80">
                    <p className="font-bold text-white mb-1">원주 협회 리그 구분</p>
                    <p className="text-[11px] text-slate-400">
                      {LEAGUE_RULE_SUMMARY.bukwon.name}: <strong className="text-indigo-300">{LEAGUE_RULE_SUMMARY.bukwon.division}</strong> (선출 최대 {LEAGUE_RULE_SUMMARY.bukwon.maxProPlayers}명)
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {LEAGUE_RULE_SUMMARY.yeongseo.name}: <strong className="text-teal-300">{LEAGUE_RULE_SUMMARY.yeongseo.division}</strong> (선출 최대 {LEAGUE_RULE_SUMMARY.yeongseo.maxProPlayers}명{LEAGUE_RULE_SUMMARY.yeongseo.excludeProFromAwards ? ' · 시상 제외' : ''})
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      {GAME_RULE_SUMMARY.defaultEraInnings}회 기본 · {GAME_RULE_SUMMARY.timeLimitLabel} 제한 · 규정 = 정식경기×{GAME_RULE_SUMMARY.qualifiedMultiplier}
                    </p>
                  </div>
                  <div className="bg-[#101726] p-3 rounded-xl border border-slate-800/80">
                    <p className="font-bold text-white mb-1">타자 티어 (출루+장타 기준)</p>
                    <p className="text-[11px] text-slate-400">
                      시즌 {TIER_RULE_SUMMARY.batter.minPaSeason}타석 / 통산 {TIER_RULE_SUMMARY.batter.minPaCareer}타석 미만은 규정 미달
                    </p>
                    <p className="text-[11px] mt-1 font-mono">
                      <span className="text-amber-300 font-bold">S</span> ≥ {TIER_RULE_SUMMARY.batter.thresholds.S.toFixed(3)} ·{' '}
                      <span className="text-[#8AB0FF] font-bold">A</span> ≥ {TIER_RULE_SUMMARY.batter.thresholds.A.toFixed(3)} ·{' '}
                      <span className="text-emerald-300 font-bold">B</span> ≥ {TIER_RULE_SUMMARY.batter.thresholds.B.toFixed(3)}
                    </p>
                  </div>
                  <div className="bg-[#101726] p-3 rounded-xl border border-slate-800/80">
                    <p className="font-bold text-white mb-1">투수 티어 ({TIER_RULE_SUMMARY.pitcher.basisInnings}이닝 평균자책 기준)</p>
                    <p className="text-[11px] text-slate-400">
                      시즌 {formatInnings(TIER_RULE_SUMMARY.pitcher.minOutsSeason)}이닝 / 통산 {formatInnings(TIER_RULE_SUMMARY.pitcher.minOutsCareer)}이닝 미만은 규정 미달
                    </p>
                    <p className="text-[11px] mt-1 font-mono">
                      <span className="text-amber-300 font-bold">S</span> ≤ {TIER_RULE_SUMMARY.pitcher.S.toFixed(2)} ·{' '}
                      <span className="text-[#8AB0FF] font-bold">A</span> ≤ {TIER_RULE_SUMMARY.pitcher.A.toFixed(2)} ·{' '}
                      <span className="text-emerald-300 font-bold">B</span> ≤ {TIER_RULE_SUMMARY.pitcher.B.toFixed(2)}
                    </p>
                  </div>
                </div>
              )}
            </section>

            {/* 표 보기 vs 카드 도감 */}
            {viewMode === 'table' ? (
              <section className="bg-[#101726] border border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
                <div className="px-4 py-2 bg-[#0d1322] border-b border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    {tableDetailMode === 'basic'
                      ? '기본 핵심 지표만 표시 중입니다. 2루타·3루타·총루타·득점·볼넷·도루 등은 [상세 기록 보기]로 펼쳐보세요.'
                      : '전체 세부 한글 기록을 표시 중입니다. 좌우로 스크롤해 확인하세요.'}
                  </span>
                  <span className="hidden sm:inline text-slate-500">행 클릭 → 선수 도감 상세</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#151f35] border-b border-slate-800">
                        <th className="py-2.5 px-3 text-center text-[11px] font-bold text-slate-400 w-12">순위</th>
                        <StatTh label="티어" sortKey="tier" sortConfig={sortConfig} onSort={handleSort} align="center" className="w-24" />
                        <StatTh label="선수 · 팀 · 리그" sortKey="name" sortConfig={sortConfig} onSort={handleSort} align="left" className="min-w-[235px]" />
                        <StatTh label="경기" sub="G" tip="출전한 총 경기 수" sortKey="g" sortConfig={sortConfig} onSort={handleSort} />

                        {positionTab === 'BATTER' ? (
                          tableDetailMode === 'basic' ? (
                            <>
                              <StatTh label="타석" sub="PA" tip="타격하러 들어선 모든 횟수 (볼넷·사구 포함)" sortKey="pa" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="안타" sub="H" tip="1루타~홈런을 모두 합친 안타 수" sortKey="h" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="홈런" sub="HR" tip="한 번에 홈까지 들어온 큰 타구 수" sortKey="hr" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="타점" sub="RBI" tip="내 타격으로 주자가 득점한 수" sortKey="rbi" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="타율" sub="AVG" tip="타수 대비 안타 비율 (.300 = 3할)" sortKey="avg" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="출루율" sub="OBP" tip="안타·볼넷·사구로 살아 나간 비율" sortKey="obp" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="장타율" sub="SLG" tip="타수당 평균 진루한 베이스 수" sortKey="slg" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="출루+장타" sub="OPS" tip="출루율 + 장타율! 타자의 종합 공격력 지표" sortKey="ops" sortConfig={sortConfig} onSort={handleSort} className="min-w-[130px] px-4" />
                            </>
                          ) : (
                            <>
                              <StatTh label="타석" sub="PA" tip="타격하러 들어선 모든 횟수" sortKey="pa" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="타수" sub="AB" tip="볼넷·사구·희생을 뺀 실제 타격 횟수" sortKey="ab" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="안타" sub="H" tip="모든 안타 합계" sortKey="h" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="2루타" sub="2B" tip="2루까지 진루한 안타" sortKey="d2" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="3루타" sub="3B" tip="3루까지 진루한 안타" sortKey="d3" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="홈런" sub="HR" tip="홈런 개수" sortKey="hr" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="총루타" sub="TB" tip="1루=1, 2루=2, 3루=3, 홈런=4 합산 루타" sortKey="tb" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="타점" sub="RBI" tip="내 타격으로 들어온 점수" sortKey="rbi" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="득점" sub="R" tip="내가 직접 홈을 밟은 점수" sortKey="r" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="볼넷" sub="BB" tip="볼 4개로 1루 진출" sortKey="bb" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="사구" sub="HBP" tip="몸에 맞는 공으로 진출" sortKey="hbp" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="삼진" sub="SO" tip="삼진 아웃 수" sortKey="so" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="도루" sub="SB" tip="도루 성공 수" sortKey="sb" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="타율" sub="AVG" tip="타수 대비 안타 비율" sortKey="avg" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="출루율" sub="OBP" tip="살아 나간 비율" sortKey="obp" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="장타율" sub="SLG" tip="장타력 지표" sortKey="slg" sortConfig={sortConfig} onSort={handleSort} />
                              <StatTh label="출루+장타" sub="OPS" tip="출루율 + 장타율" sortKey="ops" sortConfig={sortConfig} onSort={handleSort} className="min-w-[130px] px-4" />
                              <StatTh label="볼삼비" sub="BB/K" tip="삼진 1개당 볼넷 수" sortKey="bbk" sortConfig={sortConfig} onSort={handleSort} />
                            </>
                          )
                        ) : tableDetailMode === 'basic' ? (
                          <>
                            <StatTh label="승-패-세" sub="W-L-SV" tip="승리 - 패배 - 세이브" sortKey="w" sortConfig={sortConfig} onSort={handleSort} align="center" />
                            <StatTh label="이닝" sub="IP" tip="던진 이닝 수 (.1=1/3, .2=2/3)" sortKey="outs" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="탈삼진" sub="SO" tip="삼진으로 잡은 아웃 수" sortKey="so" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label={`평균자책(${eraBasis}회)`} sub="ERA" tip={`${eraBasis}이닝 기준 평균 내주는 자책점 (낮을수록 우수)`} sortKey="era" sortConfig={sortConfig} onSort={handleSort} className="min-w-[135px] px-4" />
                            <StatTh label="이닝당 주자" sub="WHIP" tip="1이닝당 안타+볼넷 허용 수 (낮을수록 안정적)" sortKey="whip" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="9이닝 삼진" sub="K/9" tip="9이닝 환산 탈삼진 수 (구위 지표)" sortKey="k9" sortConfig={sortConfig} onSort={handleSort} />
                          </>
                        ) : (
                          <>
                            <StatTh label="승" sub="W" tip="승리 횟수" sortKey="w" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="패" sub="L" tip="패배 횟수" sortKey="l" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="세이브" sub="SV" tip="경기 마무리 성공" sortKey="sv" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="홀드" sub="HLD" tip="리드를 지키고 마운드 인계" sortKey="hld" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="이닝" sub="IP" tip="던진 이닝 수" sortKey="outs" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="피안타" sub="H" tip="허용한 안타 수" sortKey="h" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="피홈런" sub="HR" tip="허용한 홈런 수" sortKey="hr" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="실점" sub="R" tip="실책 포함 총 실점" sortKey="r" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="자책" sub="ER" tip="투수 책임 실점" sortKey="er" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="볼넷" sub="BB" tip="허용한 볼넷 수" sortKey="bb" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="사구" sub="HBP" tip="몸에 맞는 공 허용 수" sortKey="hbp" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="탈삼진" sub="SO" tip="삼진 아웃 수" sortKey="so" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label={`평균자책(${eraBasis}회)`} sub="ERA" tip={`${eraBasis}이닝 기준 평균자책점`} sortKey="era" sortConfig={sortConfig} onSort={handleSort} className="min-w-[130px] px-4" />
                            <StatTh label="이닝당 주자" sub="WHIP" tip="1이닝당 안타+볼넷 허용 수" sortKey="whip" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="9이닝 삼진" sub="K/9" tip="9이닝 환산 삼진" sortKey="k9" sortConfig={sortConfig} onSort={handleSort} />
                            <StatTh label="9이닝 볼넷" sub="BB/9" tip="9이닝 환산 볼넷 (낮을수록 제구 우수)" sortKey="bb9" sortConfig={sortConfig} onSort={handleSort} />
                          </>
                        )}
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-800/65 text-sm">
                      {pagedRows.length === 0 ? (
                        <tr>
                          <td colSpan={24} className="py-14 text-center text-slate-400">
                            선택한 조건에 해당하는 기록이 없습니다.
                          </td>
                        </tr>
                      ) : (
                        pagedRows.map((row: any, idx: number) => {
                          const { player, team, league, leagueGroupCode, era_eligible, stats, tier } = row;
                          const rank = (safePage - 1) * pageSize + idx + 1;
                          return (
                            <tr
                              key={player.id}
                              onClick={() => openPlayerProfile(player.id)}
                              className="hover:bg-[#172238] transition-colors cursor-pointer group"
                            >
                              <td className="py-3 px-3 text-center font-mono font-bold text-slate-500 tabular-nums">
                                {rank <= 3 ? (
                                  <span
                                    className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-black ${
                                      rank === 1
                                        ? 'bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/50'
                                        : rank === 2
                                        ? 'bg-slate-300/15 text-slate-200 ring-1 ring-slate-300/35'
                                        : 'bg-orange-500/20 text-orange-300 ring-1 ring-orange-400/35'
                                    }`}
                                  >
                                    {rank}
                                  </span>
                                ) : (
                                  rank
                                )}
                              </td>

                              <td className="py-3 px-2 text-center">
                                <TierBadge tier={tier} size="sm" />
                              </td>

                              <td className="py-3 px-3">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-white group-hover:text-[#8AB0FF] transition-colors">
                                    {player.name}
                                  </span>
                                  {player.backNumber != null && (
                                    <span className="text-[10px] font-mono text-slate-500">#{player.backNumber}</span>
                                  )}
                                  <ArchetypeChip type={positionTab} stats={stats} />
                                  {era_eligible === true && <EraAwardBadge />}
                                  {stats.officialQualified && (
                                    <span
                                      title="협회 규정(정식경기 × 2) 타석 충족"
                                      className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-300 border border-emerald-500/25"
                                    >
                                      규정충족
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                  <TeamBadge team={team} />
                                  <DivisionChip league={league} groupCode={leagueGroupCode} />
                                </div>
                              </td>

                              <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.g}</td>

                              {positionTab === 'BATTER' ? (
                                tableDetailMode === 'basic' ? (
                                  <>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.pa}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-200 tabular-nums">{stats.h}</td>
                                    <td className="py-3 px-2.5 text-right font-mono font-bold text-slate-200 tabular-nums">{stats.hr}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.rbi}</td>
                                    <td className="py-3 px-2.5 text-right font-mono font-semibold text-white tabular-nums">{formatRate(stats.avg)}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{formatRate(stats.obp)}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{formatRate(stats.slg)}</td>
                                    <td className="py-3 px-4 text-right">
                                      <div className="flex flex-col items-end gap-1">
                                        <span className="font-mono font-black text-amber-300 tabular-nums">{stats.ops.toFixed(3)}</span>
                                        <div className="w-20 h-1.5 bg-[#080c14] rounded-full overflow-hidden">
                                          <div
                                            className="h-full bg-gradient-to-r from-[#5383E8] via-cyan-400 to-amber-300 rounded-full"
                                            style={{ width: `${Math.min(100, (stats.ops / 1.35) * 100)}%` }}
                                          />
                                        </div>
                                      </div>
                                    </td>
                                  </>
                                ) : (
                                  <>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.pa}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-400 tabular-nums">{stats.ab}</td>
                                    <td className="py-3 px-2.5 text-right font-mono font-semibold text-slate-100 tabular-nums">{stats.h}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.d2}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.d3}</td>
                                    <td className="py-3 px-2.5 text-right font-mono font-bold text-amber-200 tabular-nums">{stats.hr}</td>
                                    <td className="py-3 px-2.5 text-right font-mono font-semibold text-sky-300 tabular-nums">{stats.tb}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-200 tabular-nums">{stats.rbi}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.r}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-emerald-300 tabular-nums">{stats.bb}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-400 tabular-nums">{stats.hbp}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-400 tabular-nums">{stats.so}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-cyan-300 tabular-nums">{stats.sb}</td>
                                    <td className="py-3 px-2.5 text-right font-mono font-semibold text-white tabular-nums">{formatRate(stats.avg)}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{formatRate(stats.obp)}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{formatRate(stats.slg)}</td>
                                    <td className="py-3 px-4 text-right font-mono font-black text-amber-300 tabular-nums">{stats.ops.toFixed(3)}</td>
                                    <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.bbk.toFixed(2)}</td>
                                  </>
                                )
                              ) : tableDetailMode === 'basic' ? (
                                <>
                                  <td className="py-3 px-2.5 text-center font-mono whitespace-nowrap tabular-nums">
                                    <span className="text-emerald-400 font-bold">{stats.w}</span>-
                                    <span className="text-rose-400">{stats.l}</span>-
                                    <span className="text-sky-400">{stats.sv}</span>
                                  </td>
                                  <td className="py-3 px-2.5 text-right font-mono font-semibold text-white tabular-nums">{stats.ipDisplay}</td>
                                  <td className="py-3 px-2.5 text-right font-mono font-bold text-slate-200 tabular-nums">{stats.so}</td>
                                  <td className="py-3 px-4 text-right">
                                    <div className="flex flex-col items-end gap-1">
                                      <span className="font-mono font-black text-[#8AB0FF] tabular-nums">{stats.era.toFixed(2)}</span>
                                      <div className="w-20 h-1.5 bg-[#080c14] rounded-full overflow-hidden">
                                        <div
                                          className="h-full bg-gradient-to-r from-emerald-400 to-[#5383E8] rounded-full"
                                          style={{ width: `${Math.max(12, Math.min(100, (1 - stats.era / (7 * (eraBasis / 7))) * 100))}%` }}
                                        />
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.whip.toFixed(2)}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.k9.toFixed(1)}</td>
                                </>
                              ) : (
                                <>
                                  <td className="py-3 px-2.5 text-right font-mono font-bold text-emerald-400 tabular-nums">{stats.w}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-rose-400 tabular-nums">{stats.l}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-sky-400 tabular-nums">{stats.sv}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.hld}</td>
                                  <td className="py-3 px-2.5 text-right font-mono font-semibold text-white tabular-nums">{stats.ipDisplay}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.h}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-400 tabular-nums">{stats.hr}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.r}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-200 tabular-nums">{stats.er}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.bb}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-400 tabular-nums">{stats.hbp}</td>
                                  <td className="py-3 px-2.5 text-right font-mono font-bold text-amber-200 tabular-nums">{stats.so}</td>
                                  <td className="py-3 px-4 text-right font-mono font-black text-[#8AB0FF] tabular-nums">{stats.era.toFixed(2)}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.whip.toFixed(2)}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-300 tabular-nums">{stats.k9.toFixed(1)}</td>
                                  <td className="py-3 px-2.5 text-right font-mono text-slate-400 tabular-nums">{stats.bb9.toFixed(1)}</td>
                                </>
                              )}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : (
              /* 포켓몬 챔피언스 수집형 도감 카드 그리드 */
              <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {pagedRows.length === 0 ? (
                  <div className="col-span-full bg-[#101726] border border-slate-800 rounded-2xl py-16 text-center text-slate-400 text-sm">
                    선택한 조건에 해당하는 기록이 없습니다.
                  </div>
                ) : (
                  pagedRows.map((row: any, idx: number) => {
                    const { player, team, league, leagueGroupCode, era_eligible, stats, tier } = row;
                    const rank = (safePage - 1) * pageSize + idx + 1;
                    const miniBars = computePkmnStatBars(player, stats, eraBasis).slice(0, 3);
                    const totalPower = computePkmnStatBars(player, stats, eraBasis).reduce((a, b) => a + b.value, 0);

                    return (
                      <div
                        key={player.id}
                        onClick={() => openPlayerProfile(player.id)}
                        className={`group dex-card-${tier} border rounded-2xl p-4 cursor-pointer transition-all hover:-translate-y-1 flex flex-col justify-between`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-3">
                            <span className="text-[11px] font-mono font-black text-slate-400">
                              {rank}위 <span className="text-slate-600 font-normal">· 종합 {totalPower}</span>
                            </span>
                            <TierBadge tier={tier} size="sm" />
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-xl bg-[#080c14]/90 border border-slate-700/80 flex flex-col items-center justify-center shrink-0 ring-1 ring-white/5">
                              <span className="text-base font-black text-white leading-none">
                                {player.backNumber != null ? player.backNumber : player.name.slice(0, 1)}
                              </span>
                              <span className="text-[9px] font-bold text-[#7BA4F7] mt-0.5">
                                {positionTab === 'BATTER' ? '타자' : '투수'}
                              </span>
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-base font-black text-white group-hover:text-[#8AB0FF] truncate transition-colors">
                                {player.name}
                              </h3>
                              <div className="mt-1 flex flex-wrap items-center gap-1">
                                <ArchetypeChip type={positionTab} stats={stats} />
                                {era_eligible === true && <EraAwardBadge />}
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                            <TeamBadge team={team} />
                            <span className="font-mono text-slate-400">
                              {positionTab === 'BATTER' ? `${stats.pa}타석` : `${stats.ipDisplay}이닝`}
                            </span>
                          </div>
                          <div className="mt-1.5">
                            <DivisionChip league={league} groupCode={leagueGroupCode} />
                          </div>
                        </div>

                        {/* 미니 종족값 스탯 바 */}
                        <div className="mt-3.5 pt-3 border-t border-slate-800/80 space-y-1.5">
                          {miniBars.map((b) => (
                            <div key={b.code} className="flex items-center gap-2 text-[11px]">
                              <span className="w-8 font-bold text-slate-400">{b.code}</span>
                              <div className="flex-1 h-1.5 bg-[#080c14] rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full bg-gradient-to-r ${getDexBarColor(b.value)}`}
                                  style={{ width: `${b.value}%` }}
                                />
                              </div>
                              <span className={`w-11 text-right font-mono font-bold tabular-nums ${getDexValueColor(b.value)}`}>
                                {b.raw}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="mt-3 pt-2.5 border-t border-slate-800/60 flex items-center justify-between text-xs">
                          <span className="text-slate-400 font-semibold">
                            {positionTab === 'BATTER' ? '출루+장타 (OPS)' : `평균자책 (${eraBasis}회)`}
                          </span>
                          <span
                            className={`font-mono font-black text-sm tabular-nums ${
                              positionTab === 'BATTER' ? 'text-amber-300' : 'text-[#8AB0FF]'
                            }`}
                          >
                            {positionTab === 'BATTER' ? stats.ops.toFixed(3) : stats.era.toFixed(2)}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </section>
            )}

            {/* 페이지네이션 */}
            {leaderboardRows.length > pageSize && (
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#101726] border border-slate-800 rounded-2xl px-4 py-3 text-xs">
                <span className="text-slate-400 tabular-nums">
                  총 <strong className="text-white">{leaderboardRows.length.toLocaleString()}명</strong> 중{' '}
                  {((safePage - 1) * pageSize + 1).toLocaleString()}–
                  {Math.min(safePage * pageSize, leaderboardRows.length).toLocaleString()}명 표시
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={safePage <= 1}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#080c14] border border-slate-800 text-slate-300 disabled:opacity-40 hover:border-slate-600 transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> 이전
                  </button>
                  <span className="px-3 py-1.5 font-mono font-bold text-white tabular-nums">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={safePage >= totalPages}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#080c14] border border-slate-800 text-slate-300 disabled:opacity-40 hover:border-slate-600 transition-colors"
                  >
                    다음 <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* ==================================================================
            VIEW 2: 선수 도감 상세 프로필
        ================================================================== */}
        {activeView === 'profile' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setActiveView('leaderboard')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#101726] hover:bg-[#172238] border border-slate-800 text-xs font-bold text-slate-300 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  랭킹 목록
                </button>
                <button
                  onClick={() => openCompareWithPlayer(selectedPlayer)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#5383E8]/15 hover:bg-[#5383E8]/25 border border-[#5383E8]/40 text-xs font-bold text-[#8AB0FF] transition-colors"
                >
                  <Swords className="w-3.5 h-3.5" />
                  다른 선수와 1:1 비교
                </button>
              </div>

              <div className="w-full sm:w-72">
                <PlayerSearchSelect
                  players={allPlayers}
                  selectedId={selectedPlayer.id}
                  onSelect={(id) => {
                    setSelectedPlayerId(id);
                    setProfilePeriod('ALL');
                  }}
                  placeholder="다른 선수 검색 전환..."
                />
              </div>
            </div>

            {/* 히어로 도감 카드 */}
            <section className={`dex-card-${profileData.tier} border rounded-2xl p-6 shadow-2xl`}>
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="flex items-start gap-4">
                  <div className="w-20 h-20 rounded-2xl bg-[#080c14]/90 border border-slate-700/80 flex flex-col items-center justify-center shrink-0 ring-1 ring-white/10">
                    <span className="text-2xl font-black text-white">
                      {selectedPlayer.backNumber != null ? selectedPlayer.backNumber : selectedPlayer.name.slice(0, 1)}
                    </span>
                    <span className="text-[11px] font-extrabold text-[#7BA4F7] mt-0.5">
                      {selectedPlayer.type === 'BATTER' ? '타자' : '투수'}
                    </span>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
                        {selectedPlayer.name}
                      </h1>
                      <TierBadge tier={profileData.tier} size="lg" />
                      <ArchetypeChip type={selectedPlayer.type} stats={profileData.activeStats} />
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400 bg-[#080c14]/80 px-2 py-0.5 rounded-lg border border-slate-800">
                        <Hash className="w-3 h-3 text-slate-500" />
                        {selectedPlayer.id.slice(0, 10)}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <DivisionChip
                        league={selectedPlayer.seasons[0]?.league || '원주 리그'}
                        groupCode={selectedPlayer.seasons[0]?.leagueGroupCode}
                      />
                      <span>·</span>
                      <span className="text-slate-300 font-semibold">
                        활동 {profileData.uniqueYears.length}시즌 ({profileData.uniqueYears[profileData.uniqueYears.length - 1]}–{profileData.uniqueYears[0]})
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 mr-1">소속 이력:</span>
                      {profileData.uniqueTeams.map((t, i) => (
                        <div key={t} className="inline-flex items-center gap-1">
                          <TeamBadge team={t} />
                          {i === 0 && <span className="text-[10px] text-emerald-400 font-bold">(최근)</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 기간 선택 */}
                <div className="flex flex-col sm:items-end gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setProfilePeriod('ALL')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                        profilePeriod === 'ALL'
                          ? 'bg-[#5383E8] text-white border-[#5383E8]'
                          : 'bg-[#080c14] text-slate-400 border-slate-800 hover:text-white'
                      }`}
                    >
                      통산 전체
                    </button>
                    <select
                      value={profilePeriod}
                      onChange={(e) => setProfilePeriod(e.target.value)}
                      className="bg-[#080c14] border border-slate-800 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-200 outline-none focus:border-[#5383E8]"
                    >
                      <option value="ALL">전체 시즌 합산 ({profileData.uniqueYears.length}시즌)</option>
                      {profileData.uniqueYears.map((y) => (
                        <option key={y} value={y}>
                          {y} 시즌만 보기
                        </option>
                      ))}
                    </select>
                  </div>
                  {selectedPlayer.type === 'PITCHER' && (
                    <div className="inline-flex items-center gap-1 bg-[#080c14] p-1 rounded-xl border border-slate-800">
                      <span className="text-[11px] text-slate-400 px-2">자책 기준</span>
                      {[7, 9].map((b) => (
                        <button
                          key={b}
                          onClick={() => setEraBasis(b)}
                          className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                            eraBasis === b ? 'bg-[#5383E8] text-white' : 'text-slate-400'
                          }`}
                        >
                          {b}이닝
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* 4개 핵심 수치 타일 */}
              <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-3">
                {selectedPlayer.type === 'BATTER' ? (
                  <>
                    <div className="bg-[#080c14]/80 border border-slate-800/90 rounded-xl p-4">
                      <p className="text-[11px] font-semibold text-slate-400">
                        출루+장타 <span className="text-slate-600 font-mono">OPS</span>
                      </p>
                      <p className="text-2xl font-black font-mono text-amber-300 mt-1 tabular-nums">
                        {profileData.activeStats.ops.toFixed(3)}
                      </p>
                    </div>
                    <div className="bg-[#080c14]/80 border border-slate-800/90 rounded-xl p-4">
                      <p className="text-[11px] font-semibold text-slate-400">타율 (안타 확률)</p>
                      <p className="text-2xl font-black font-mono text-white mt-1 tabular-nums">
                        {formatRate(profileData.activeStats.avg)}
                      </p>
                    </div>
                    <div className="bg-[#080c14]/80 border border-slate-800/90 rounded-xl p-4">
                      <p className="text-[11px] font-semibold text-slate-400">홈런 / 타점 / 총루타</p>
                      <p className="text-xl sm:text-2xl font-black font-mono text-emerald-300 mt-1 tabular-nums">
                        {profileData.activeStats.hr}
                        <span className="text-xs text-slate-500 font-normal mx-1">/</span>
                        {profileData.activeStats.rbi}
                        <span className="text-xs text-sky-300 font-semibold ml-2">({profileData.activeStats.tb}루타)</span>
                      </p>
                    </div>
                    <div className="bg-[#080c14]/80 border border-slate-800/90 rounded-xl p-4">
                      <p className="text-[11px] font-semibold text-slate-400">출루율 / 볼삼비</p>
                      <p className="text-2xl font-black font-mono text-[#8AB0FF] mt-1 tabular-nums">
                        {formatRate(profileData.activeStats.obp)}
                        <span className="text-xs text-slate-400 font-normal ml-2">({profileData.activeStats.bbk.toFixed(2)})</span>
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="bg-[#080c14]/80 border border-slate-800/90 rounded-xl p-4">
                      <p className="text-[11px] font-semibold text-slate-400">평균자책 ({eraBasis}이닝)</p>
                      <p className="text-2xl font-black font-mono text-[#8AB0FF] mt-1 tabular-nums">
                        {profileData.activeStats.era.toFixed(2)}
                      </p>
                    </div>
                    <div className="bg-[#080c14]/80 border border-slate-800/90 rounded-xl p-4">
                      <p className="text-[11px] font-semibold text-slate-400">
                        이닝당 주자 <span className="text-slate-600 font-mono">WHIP</span>
                      </p>
                      <p className="text-2xl font-black font-mono text-white mt-1 tabular-nums">
                        {profileData.activeStats.whip.toFixed(2)}
                      </p>
                    </div>
                    <div className="bg-[#080c14]/80 border border-slate-800/90 rounded-xl p-4">
                      <p className="text-[11px] font-semibold text-slate-400">승 - 패 - 세이브</p>
                      <p className="text-2xl font-black font-mono text-emerald-300 mt-1 tabular-nums">
                        {profileData.activeStats.w}-{profileData.activeStats.l}-{profileData.activeStats.sv}
                      </p>
                    </div>
                    <div className="bg-[#080c14]/80 border border-slate-800/90 rounded-xl p-4">
                      <p className="text-[11px] font-semibold text-slate-400">소화 이닝 / 탈삼진</p>
                      <p className="text-2xl font-black font-mono text-amber-300 mt-1 tabular-nums">
                        {profileData.activeStats.ipDisplay}
                        <span className="text-xs text-slate-400 font-normal ml-2">({profileData.activeStats.so}삼진)</span>
                      </p>
                    </div>
                  </>
                )}
              </div>
            </section>

            {/* 능력치 종합(6스탯) + 최근 시즌 추이 */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 bg-[#101726] border border-slate-800 rounded-2xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#5383E8]" />
                    능력치 종합 분석 ({profilePeriod === 'ALL' ? '통산' : `${profilePeriod} 시즌`})
                  </h2>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#080c14] border border-slate-800 text-xs">
                    <span className="text-slate-400 font-semibold">종합 점수</span>
                    <span className="font-mono font-black text-cyan-300 tabular-nums">{profileData.totalPower}</span>
                  </div>
                </div>

                <div className="space-y-3">
                  {profileData.statBars.map((bar) => (
                    <div key={bar.code} className="grid grid-cols-12 items-center gap-2.5">
                      <div className="col-span-4 sm:col-span-3 flex items-center gap-1.5" title={bar.label}>
                        <span className="text-[11px] font-extrabold px-1.5 py-0.5 rounded bg-[#080c14] text-slate-200 border border-slate-800 shrink-0">
                          {bar.code}
                        </span>
                        <span className="text-[11px] text-slate-400 truncate hidden sm:inline">
                          {bar.label.split(' ')[0]}
                        </span>
                      </div>
                      <div className="col-span-5 sm:col-span-6 h-2.5 bg-[#080c14] rounded-full overflow-hidden border border-slate-800/80">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${getDexBarColor(bar.value)}`}
                          style={{ width: `${bar.value}%` }}
                        />
                      </div>
                      <div className="col-span-3 flex items-center justify-end gap-2">
                        <span className="hidden sm:inline text-[11px] font-mono text-slate-400 tabular-nums">{bar.raw}</span>
                        <span className={`font-mono text-sm font-black w-7 text-right tabular-nums ${getDexValueColor(bar.value)}`}>
                          {bar.value}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-5 bg-[#101726] border border-slate-800 rounded-2xl p-5 flex flex-col justify-between">
                <div>
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2 mb-1">
                    <TrendingUp className="w-4 h-4 text-emerald-400" />
                    시즌별 {selectedPlayer.type === 'BATTER' ? '출루+장타(OPS)' : `평균자책 (${eraBasis}이닝)`} 추이
                  </h2>
                  <p className="text-[11px] text-slate-500 mb-4">최근 최대 6개 시즌 성적 변화</p>
                </div>

                <div className="flex items-end justify-around gap-2.5 h-48 pt-4 pb-2 px-3 bg-[#080c14]/75 rounded-xl border border-slate-800/80">
                  {[...profileData.trendRows].reverse().map((s) => {
                    const isBatter = selectedPlayer.type === 'BATTER';
                    const val = isBatter ? s.computed.ops : s.computed.era;
                    const maxRef = isBatter ? 1.4 : 6.5 * (eraBasis / 7);
                    const pct = isBatter
                      ? Math.min(100, Math.max(12, (val / maxRef) * 100))
                      : Math.min(100, Math.max(12, (1 - val / maxRef) * 100));

                    return (
                      <div key={s.year} className="flex flex-col items-center gap-1.5 flex-1 h-full justify-end">
                        <span className="text-[11px] font-mono font-bold text-slate-200 tabular-nums">
                          {isBatter ? val.toFixed(3) : val.toFixed(2)}
                        </span>
                        <div className="w-full max-w-[38px] bg-slate-800/60 rounded-t-lg overflow-hidden h-28 flex items-end">
                          <div
                            className={`w-full rounded-t-lg transition-all duration-500 ${
                              s.year === profileData.uniqueYears[0]
                                ? 'bg-gradient-to-t from-[#5383E8] to-cyan-400'
                                : 'bg-slate-600/80'
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="text-[11px] font-bold text-slate-400">{s.year.slice(2)}년</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 연도별 상세 한글 기록 테이블 */}
            <section className="bg-[#101726] border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-sm font-extrabold text-white">연도별 상세 기록 & 통산 합계</h2>
                <span className="text-[11px] text-slate-400">총 {profileData.seasonRows.length}개 리그 기록 · 좌우 스크롤 가능</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm whitespace-nowrap">
                  <thead>
                    <tr className="bg-[#151f35] border-b border-slate-800 text-[11px] text-slate-300">
                      <th className="py-2.5 px-4">시즌</th>
                      <th className="py-2.5 px-4">소속팀</th>
                      <th className="py-2.5 px-3">리그</th>
                      <th className="py-2.5 px-2.5 text-right">경기</th>
                      {selectedPlayer.type === 'BATTER' ? (
                        <>
                          <th className="py-2.5 px-2.5 text-right">타석</th>
                          <th className="py-2.5 px-2.5 text-right">타수</th>
                          <th className="py-2.5 px-2.5 text-right">안타</th>
                          <th className="py-2.5 px-2.5 text-right">2루타</th>
                          <th className="py-2.5 px-2.5 text-right">3루타</th>
                          <th className="py-2.5 px-2.5 text-right">홈런</th>
                          <th className="py-2.5 px-2.5 text-right">총루타</th>
                          <th className="py-2.5 px-2.5 text-right">타점</th>
                          <th className="py-2.5 px-2.5 text-right">득점</th>
                          <th className="py-2.5 px-2.5 text-right">볼넷</th>
                          <th className="py-2.5 px-2.5 text-right">사구</th>
                          <th className="py-2.5 px-2.5 text-right">삼진</th>
                          <th className="py-2.5 px-2.5 text-right">도루</th>
                          <th className="py-2.5 px-2.5 text-right">타율</th>
                          <th className="py-2.5 px-2.5 text-right">출루율</th>
                          <th className="py-2.5 px-2.5 text-right">장타율</th>
                          <th className="py-2.5 px-4 text-right">출루+장타</th>
                        </>
                      ) : (
                        <>
                          <th className="py-2.5 px-2.5 text-center">승-패-세</th>
                          <th className="py-2.5 px-2.5 text-right">홀드</th>
                          <th className="py-2.5 px-2.5 text-right">이닝</th>
                          <th className="py-2.5 px-2.5 text-right">피안타</th>
                          <th className="py-2.5 px-2.5 text-right">피홈런</th>
                          <th className="py-2.5 px-2.5 text-right">실점</th>
                          <th className="py-2.5 px-2.5 text-right">자책</th>
                          <th className="py-2.5 px-2.5 text-right">볼넷</th>
                          <th className="py-2.5 px-2.5 text-right">사구</th>
                          <th className="py-2.5 px-2.5 text-right">탈삼진</th>
                          <th className="py-2.5 px-3 text-right">평균자책({eraBasis}회)</th>
                          <th className="py-2.5 px-3 text-right">이닝당 주자</th>
                          <th className="py-2.5 px-4 text-right">9이닝 삼진</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/65 font-mono tabular-nums">
                    {profileData.seasonRows.map((s: any, idx: number) => (
                      <tr key={`${s.year}-${s.league}-${s.team}-${idx}`} className="hover:bg-[#172238]">
                        <td className="py-3 px-4 font-bold text-white font-sans">{s.year}년</td>
                        <td className="py-3 px-4 font-sans"><TeamBadge team={s.team} /></td>
                        <td className="py-3 px-3 font-sans"><DivisionChip league={s.league} groupCode={s.leagueGroupCode} /></td>
                        <td className="py-3 px-2.5 text-right text-slate-300">{s.g}</td>
                        {selectedPlayer.type === 'BATTER' ? (
                          <>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.pa}</td>
                            <td className="py-3 px-2.5 text-right text-slate-400">{s.ab}</td>
                            <td className="py-3 px-2.5 text-right text-slate-100 font-semibold">{s.h}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.d2}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.d3}</td>
                            <td className="py-3 px-2.5 text-right text-amber-200 font-bold">{s.hr}</td>
                            <td className="py-3 px-2.5 text-right text-sky-300 font-semibold">{s.computed.tb}</td>
                            <td className="py-3 px-2.5 text-right text-slate-200">{s.rbi}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.r}</td>
                            <td className="py-3 px-2.5 text-right text-emerald-300">{s.bb}</td>
                            <td className="py-3 px-2.5 text-right text-slate-400">{s.hbp}</td>
                            <td className="py-3 px-2.5 text-right text-slate-400">{s.so}</td>
                            <td className="py-3 px-2.5 text-right text-cyan-300">{s.sb}</td>
                            <td className="py-3 px-2.5 text-right text-white font-semibold">{formatRate(s.computed.avg)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{formatRate(s.computed.obp)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{formatRate(s.computed.slg)}</td>
                            <td className="py-3 px-4 text-right text-amber-300 font-bold">{s.computed.ops.toFixed(3)}</td>
                          </>
                        ) : (
                          <>
                            <td className="py-3 px-2.5 text-center text-slate-200">{s.w}-{s.l}-{s.sv}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.hld}</td>
                            <td className="py-3 px-2.5 text-right text-white font-semibold">{s.computed.ipDisplay}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.h}</td>
                            <td className="py-3 px-2.5 text-right text-slate-400">{s.hr}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.r}</td>
                            <td className="py-3 px-2.5 text-right text-slate-200">{s.er}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.bb}</td>
                            <td className="py-3 px-2.5 text-right text-slate-400">{s.hbp}</td>
                            <td className="py-3 px-2.5 text-right text-amber-200 font-bold">{s.so}</td>
                            <td className="py-3 px-3 text-right text-[#8AB0FF] font-bold">{s.computed.era.toFixed(2)}</td>
                            <td className="py-3 px-3 text-right text-slate-300">{s.computed.whip.toFixed(2)}</td>
                            <td className="py-3 px-4 text-right text-slate-300">{s.computed.k9.toFixed(1)}</td>
                          </>
                        )}
                      </tr>
                    ))}

                    <tr className="bg-[#5383E8]/12 border-t-2 border-[#5383E8]/55 font-bold">
                      <td colSpan={3} className="py-3.5 px-4 font-sans text-white">
                        통산 합계 ({profileData.uniqueYears.length}시즌)
                      </td>
                      <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.g}</td>
                      {selectedPlayer.type === 'BATTER' ? (
                        <>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.pa}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.ab}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.h}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.d2}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.d3}</td>
                          <td className="py-3.5 px-2.5 text-right text-amber-300">{profileData.careerStats.hr}</td>
                          <td className="py-3.5 px-2.5 text-right text-sky-300">{profileData.careerStats.tb}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.rbi}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.r}</td>
                          <td className="py-3.5 px-2.5 text-right text-emerald-300">{profileData.careerStats.bb}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.hbp}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-300">{profileData.careerStats.so}</td>
                          <td className="py-3.5 px-2.5 text-right text-cyan-300">{profileData.careerStats.sb}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{formatRate(profileData.careerStats.avg)}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{formatRate(profileData.careerStats.obp)}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{formatRate(profileData.careerStats.slg)}</td>
                          <td className="py-3.5 px-4 text-right text-amber-300 font-black">{profileData.careerStats.ops.toFixed(3)}</td>
                        </>
                      ) : (
                        <>
                          <td className="py-3.5 px-2.5 text-center text-white">
                            {profileData.careerStats.w}-{profileData.careerStats.l}-{profileData.careerStats.sv}
                          </td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.hld}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.ipDisplay}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.h}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.hr}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.r}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.er}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.bb}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.hbp}</td>
                          <td className="py-3.5 px-2.5 text-right text-amber-300">{profileData.careerStats.so}</td>
                          <td className="py-3.5 px-3 text-right text-[#8AB0FF] font-black">{profileData.careerStats.era.toFixed(2)}</td>
                          <td className="py-3.5 px-3 text-right text-white">{profileData.careerStats.whip.toFixed(2)}</td>
                          <td className="py-3.5 px-4 text-right text-white">{profileData.careerStats.k9.toFixed(1)}</td>
                        </>
                      )}
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* ==================================================================
            VIEW 3: 1:1 비교 (한글 지표 양방향 대결 바)
        ================================================================== */}
        {activeView === 'compare' &&
          (compareData.pool.length === 0 ? (
            <section className="bg-[#101726] border border-slate-800 rounded-2xl py-16 text-center">
              <h1 className="text-lg font-black text-white">해당 포지션의 기록이 없습니다</h1>
              <p className="mt-2 text-sm text-slate-400">선수별 시즌 기록 JSON이 준비되면 비교할 수 있습니다.</p>
            </section>
          ) : (
            <div className="space-y-5">
              <section className="bg-[#101726] border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-[#5383E8]/15 border border-[#5383E8]/35 flex items-center justify-center">
                    <Swords className="w-4 h-4 text-[#8AB0FF]" />
                  </div>
                  <div>
                    <h1 className="text-sm sm:text-base font-black text-white">1:1 능력치 비교</h1>
                    <p className="text-[11px] text-slate-400">두 선수의 기록과 능력치 종합 점수를 한눈에 겨뤄봅니다</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex bg-[#080c14] p-1 rounded-xl border border-slate-800">
                    {(['BATTER', 'PITCHER'] as const).map((t) => (
                      <button
                        key={t}
                        onClick={() => handleCompareTypeChange(t)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                          compareType === t ? 'bg-[#5383E8] text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {t === 'BATTER' ? '타자 비교' : '투수 비교'}
                      </button>
                    ))}
                  </div>

                  <select
                    value={comparePeriod}
                    onChange={(e) => setComparePeriod(e.target.value)}
                    className="bg-[#080c14] border border-slate-800 rounded-xl px-3 py-2 text-xs font-bold text-slate-200 outline-none focus:border-[#5383E8]"
                  >
                    {seasonOptions.map((s) => (
                      <option key={s} value={s} className="bg-[#101726]">
                        {s === 'ALL' ? '역대 통산' : `${s} 시즌`}
                      </option>
                    ))}
                  </select>
                </div>
              </section>

              <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-[#101726] border-2 border-[#5383E8]/50 rounded-2xl p-5 space-y-3 shadow-lg">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-[#8AB0FF]">선수 A</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono text-slate-300">종합 {compareData.a.totalPower}</span>
                      <TierBadge tier={compareData.a.tier} size="sm" />
                    </div>
                  </div>
                  <PlayerSearchSelect
                    players={compareData.pool}
                    selectedId={compareData.a.player.id}
                    onSelect={setComparePlayerA}
                    accent="blue"
                  />
                  <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                    <div className="flex items-center gap-1.5">
                      <TeamBadge team={compareData.a.team} />
                      <ArchetypeChip type={compareType} stats={compareData.a.stats} />
                    </div>
                    <button
                      onClick={() => openPlayerProfile(compareData.a.player.id)}
                      className="text-xs font-semibold text-[#8AB0FF] hover:underline"
                    >
                      도감 상세 보기 →
                    </button>
                  </div>
                </div>

                <div className="bg-[#101726] border-2 border-rose-500/50 rounded-2xl p-5 space-y-3 shadow-lg">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-rose-400">선수 B</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono text-slate-300">종합 {compareData.b.totalPower}</span>
                      <TierBadge tier={compareData.b.tier} size="sm" />
                    </div>
                  </div>
                  <PlayerSearchSelect
                    players={compareData.pool}
                    selectedId={compareData.b.player.id}
                    onSelect={setComparePlayerB}
                    accent="rose"
                  />
                  <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                    <div className="flex items-center gap-1.5">
                      <TeamBadge team={compareData.b.team} />
                      <ArchetypeChip type={compareType} stats={compareData.b.stats} />
                    </div>
                    <button
                      onClick={() => openPlayerProfile(compareData.b.player.id)}
                      className="text-xs font-semibold text-rose-400 hover:underline"
                    >
                      도감 상세 보기 →
                    </button>
                  </div>
                </div>
              </section>

              <section className="bg-[#101726] border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex items-center justify-between text-xs font-extrabold border-b border-slate-800 pb-3">
                  <span className="text-[#8AB0FF]">{compareData.a.player.name}</span>
                  <span className="text-slate-400">
                    항목별 우위 비교 ({comparePeriod === 'ALL' ? '통산' : `${comparePeriod} 시즌`})
                  </span>
                  <span className="text-rose-400">{compareData.b.player.name}</span>
                </div>

                {(compareType === 'BATTER'
                  ? [
                      { label: '타율 (안타 확률)', a: compareData.a.stats.avg, b: compareData.b.stats.avg, fmt: formatRate, lowerBetter: false },
                      { label: '출루율 (살아나간 비율)', a: compareData.a.stats.obp, b: compareData.b.stats.obp, fmt: formatRate, lowerBetter: false },
                      { label: '장타율 (장타 능력)', a: compareData.a.stats.slg, b: compareData.b.stats.slg, fmt: formatRate, lowerBetter: false },
                      { label: '출루+장타 (OPS)', a: compareData.a.stats.ops, b: compareData.b.stats.ops, fmt: (v: number) => v.toFixed(3), lowerBetter: false },
                      { label: '홈런', a: compareData.a.stats.hr, b: compareData.b.stats.hr, fmt: (v: number) => `${v}개`, lowerBetter: false },
                      { label: '총루타', a: compareData.a.stats.tb, b: compareData.b.stats.tb, fmt: (v: number) => `${v}루타`, lowerBetter: false },
                      { label: '타점', a: compareData.a.stats.rbi, b: compareData.b.stats.rbi, fmt: (v: number) => `${v}점`, lowerBetter: false },
                      { label: '득점', a: compareData.a.stats.r, b: compareData.b.stats.r, fmt: (v: number) => `${v}점`, lowerBetter: false },
                      { label: '도루', a: compareData.a.stats.sb, b: compareData.b.stats.sb, fmt: (v: number) => `${v}개`, lowerBetter: false }
                    ]
                  : [
                      { label: `평균자책점 (${eraBasis}이닝)`, a: compareData.a.stats.era, b: compareData.b.stats.era, fmt: (v: number) => v.toFixed(2), lowerBetter: true },
                      { label: '이닝당 주자 (WHIP)', a: compareData.a.stats.whip, b: compareData.b.stats.whip, fmt: (v: number) => v.toFixed(2), lowerBetter: true },
                      { label: '승리', a: compareData.a.stats.w, b: compareData.b.stats.w, fmt: (v: number) => `${v}승`, lowerBetter: false },
                      { label: '소화 이닝', a: compareData.a.stats.outs, b: compareData.b.stats.outs, fmt: (v: number) => `${formatInnings(v)}이닝`, lowerBetter: false },
                      { label: '탈삼진', a: compareData.a.stats.so, b: compareData.b.stats.so, fmt: (v: number) => `${v}개`, lowerBetter: false },
                      { label: '9이닝당 삼진', a: compareData.a.stats.k9, b: compareData.b.stats.k9, fmt: (v: number) => `${v.toFixed(1)}개`, lowerBetter: false },
                      { label: '9이닝당 볼넷 (낮을수록 우수)', a: compareData.a.stats.bb9, b: compareData.b.stats.bb9, fmt: (v: number) => `${v.toFixed(1)}개`, lowerBetter: true }
                    ]
                ).map((m) => {
                  const aWins = m.lowerBetter ? m.a < m.b : m.a > m.b;
                  const bWins = m.lowerBetter ? m.b < m.a : m.b > m.a;
                  const maxVal = Math.max(m.a, m.b, 0.001);
                  const pctA = Math.max(8, (m.a / maxVal) * 100);
                  const pctB = Math.max(8, (m.b / maxVal) * 100);

                  return (
                    <div key={m.label} className="space-y-1.5">
                      <div className="grid grid-cols-3 items-center text-xs sm:text-sm">
                        <div className={`font-mono font-black flex items-center gap-1.5 tabular-nums ${aWins ? 'text-[#8AB0FF]' : 'text-slate-500'}`}>
                          {m.fmt(m.a)}
                          {aWins && <Award className="w-3.5 h-3.5 text-amber-400" />}
                        </div>
                        <div className="text-center text-xs font-bold text-slate-300">{m.label}</div>
                        <div className={`font-mono font-black flex items-center justify-end gap-1.5 tabular-nums ${bWins ? 'text-rose-400' : 'text-slate-500'}`}>
                          {bWins && <Award className="w-3.5 h-3.5 text-amber-400" />}
                          {m.fmt(m.b)}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="h-2.5 bg-[#080c14] rounded-l-full overflow-hidden flex justify-end">
                          <div
                            className={`h-full rounded-l-full transition-all duration-500 ${
                              aWins ? 'bg-gradient-to-l from-[#5383E8] to-cyan-400' : 'bg-[#5383E8]/30'
                            }`}
                            style={{ width: `${pctA}%` }}
                          />
                        </div>
                        <div className="h-2.5 bg-[#080c14] rounded-r-full overflow-hidden flex justify-start">
                          <div
                            className={`h-full rounded-r-full transition-all duration-500 ${
                              bWins ? 'bg-gradient-to-r from-rose-500 to-orange-400' : 'bg-rose-500/30'
                            }`}
                            style={{ width: `${pctB}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </section>
            </div>
          ))}
      </main>

      {/* 하단 푸터 */}
      <footer className="border-t border-slate-800/80 bg-[#0a0f1c]/85 mt-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            WONJU.GG · 원주시야구소프트볼협회장배(북원 2부 · 영서 3부) 공식 규정 기반 기록실 (정적 데이터로 외부 점검 시에도 정상 열람 가능)
          </span>
          <span className="font-mono text-slate-500">
            {lastUpdated ? `최근 업데이트 ${lastUpdated.slice(0, 10)}` : '정적 기록 엔진'}
          </span>
        </div>
      </footer>

      {/* 초보자용 야구 용어 가이드 모달 */}
      <GlossaryModal open={showGlossary} onClose={() => setShowGlossary(false)} />
    </div>
  );
}