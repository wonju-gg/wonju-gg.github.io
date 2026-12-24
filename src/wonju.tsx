import { lazy, Suspense } from 'react';
import { Trophy } from 'lucide-react';
import { useWonjuPage } from './features/wonju/useWonjuPage';
import { AppHeader, DailyHitsBadge, MobileBottomNav, PageHero, Pill } from './features/wonju/components/Chrome';
import { GlossaryModal, TierGuideModal } from './features/wonju/components/Shared';
import ErrorBoundary from './features/wonju/components/ErrorBoundary';
import FeedbackFab from './features/wonju/components/FeedbackModal';
import { ViewSkeleton } from './features/wonju/components/Skeleton';

const LeaderboardView = lazy(() => import('./features/wonju/components/LeaderboardView'));
const RecordsView = lazy(() => import('./features/wonju/components/RecordsView'));
const GoldGloveView = lazy(() => import('./features/wonju/components/GoldGloveView'));
const TeamView = lazy(() => import('./features/wonju/components/TeamView'));
const ProfileView = lazy(() => import('./features/wonju/components/ProfileView'));
const CompareView = lazy(() => import('./features/wonju/components/CompareView'));

function ViewFallback({ view }: { view: string }) {
  return <ViewSkeleton variant={view} />;
}

export default function App() {
  const {
    batters,
    pitchers,
    dataStatus,
    archiveLoading,
    archiveLoaded,
    loadedYears,
    ensureYearsLoaded,
    ensureArchiveLoaded,
    ensurePlayerYearsLoaded,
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
    earlySeasonNotice,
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
    featuredSearchChips,
    relatedSearchChips,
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
    baselines,
    pitcherBaselines,
    mlInsights,
    selectedTeam,
    setSelectedTeam,
    teamYear,
    setTeamYear,
    openTeamView,
    handleSort,
    selectedPlayer,
    selectedPlayerLoading,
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
    quickSeasons
  } = useWonjuPage();

  if (dataStatus === 'loading' || dataStatus === 'empty') {
    return (
      <main className="min-h-screen bg-canvas flex items-center justify-center px-6">
        <section className="max-w-md w-full bg-card rounded-xl p-8 text-center">
          <div className="w-12 h-12 rounded-xl bg-brand/15 border border-brand/35 flex items-center justify-center mx-auto mb-4">
            <Trophy className="w-6 h-6 text-brand-soft" />
          </div>
          <h1 className="text-xl font-black text-white">
            {dataStatus === 'loading' ? 'WONJU.GG 데이터 불러오는 중' : '등록된 기록이 아직 없습니다'}
          </h1>
          <p className="mt-2 text-xs text-ink-2">
            {dataStatus === 'loading'
              ? '원주시 사회인야구 기록 데이터를 불러오고 있습니다.'
              : '공개 기록 JSON 파일에 아직 데이터가 없습니다.'}
          </p>
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-slate-100 flex flex-col overflow-x-hidden pb-32 sm:pb-0 selection:bg-brand/30 selection:text-white">
      {dataStatus === 'fallback' && (
        <div role="status" className="bg-amber-950/70 border-b border-amber-500/25 px-4 py-1.5 text-center text-[11px] text-amber-200">
          공개 데이터를 불러오지 못해 화면 확인용 예시 데이터를 표시하고 있습니다.
        </div>
      )}
      {dataStatus === 'live' && loadWarning && (
        <div role="status" className="bg-amber-950/60 border-b border-amber-500/25 px-4 py-1.5 text-center text-[11px] text-amber-200">
          {loadWarning}
        </div>
      )}

      <AppHeader
        activeView={activeView}
        onChangeView={setActiveView}
        lastUpdated={lastUpdated}
        onOpenGlossary={() => setShowGlossary(true)}
        onOpenTierGuide={() => setShowTierGuide(true)}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
        searchRef={searchRef}
        searchResults={searchResults}
        onOpenPlayer={openPlayerProfile}
        recentSearches={recentSearches}
        onRemoveRecentSearch={removeRecentSearch}
        onClearRecentSearches={clearRecentSearches}
        featuredSearchChips={featuredSearchChips}
        relatedSearchChips={relatedSearchChips}
        pinnedTeam={pinnedTeam}
        recentTeams={recentTeams}
        onOpenTeam={openTeamView}
      />

      {activeView === 'leaderboard' && (
        <PageHero
          title="원주시 사회인야구 티어 랭킹"
          subtitle="어려운 영어 기록 대신 쉬운 한글 지표로 한눈에 확인하세요. 항목 이름을 누르면 정렬되고, ?를 탭하면 설명이 뜹니다."
        >
          <Pill tone="brand">{period === 'ALL' ? `통산 (${seasonSpanLabel})` : `${period} 시즌`}</Pill>
          {pinnedTeam && (
            <button
              type="button"
              onClick={() => openTeamView(pinnedTeam)}
              className="inline-flex items-center gap-1 h-5 px-2 rounded-md text-xs font-bold leading-none bg-amber-400/20 border border-amber-400/45 text-amber-200 hover:bg-amber-400/30 transition-colors"
            >
              ★ 내 팀: {pinnedTeam}
            </button>
          )}
          {dataStatus === 'live' && archiveLoading && (
            <Pill tone="emerald">과거 시즌 데이터 불러오는 중...</Pill>
          )}
        </PageHero>
      )}

      {/* 뷰 단위 ErrorBoundary: 청크/렌더 오류가 나도 상단·하단 nav 는 살아 있게 격리 */}
      <ErrorBoundary key={activeView} resetKey={activeView} inline>
        <Suspense fallback={<ViewFallback view={activeView} />}>
        {activeView === 'records' ? (
          <RecordsView
            batters={batters}
            pitchers={pitchers}
            baselines={baselines}
            pitcherBaselines={pitcherBaselines}
            eraBasis={eraBasis}
            onOpenPlayer={openPlayerProfile}
            availableYears={seasonOptions.filter((s) => s !== 'ALL')}
            loadedYears={loadedYears}
            archiveLoaded={archiveLoaded}
            archiveLoading={archiveLoading}
            ensureYears={ensureYearsLoaded}
            ensureAllYears={ensureArchiveLoaded}
          />
        ) : activeView === 'goldglove' ? (
          <GoldGloveView onOpenPlayer={openPlayerProfile} />
        ) : activeView === 'team' ? (
          <TeamView
            batters={batters}
            pitchers={pitchers}
            batterBaselines={baselines}
            pitcherBaselines={pitcherBaselines}
            selectedTeam={selectedTeam}
            selectedYear={teamYear}
            onSelectTeam={setSelectedTeam}
            onSelectYear={setTeamYear}
            onOpenPlayer={openPlayerProfile}
            pinnedTeam={pinnedTeam}
            recentTeams={recentTeams}
            onTogglePinTeam={togglePinTeam}
            archiveLoading={archiveLoading}
          />
        ) : (
          <main className="flex-1 max-w-[1240px] w-full mx-auto px-3 py-4 sm:px-4 sm:py-6 space-y-5">
            {activeView === 'leaderboard' && (
              <LeaderboardView
                batters={batters}
                pitchers={pitchers}
                period={period}
                setPeriod={setPeriod}
                positionTab={positionTab}
                handlePositionTabChange={handlePositionTabChange}
                leagueFilter={leagueFilter}
                setLeagueFilter={setLeagueFilter}
                leagueOptions={leagueOptions}
                tierFilter={tierFilter}
                setTierFilter={setTierFilter}
                tableQuery={tableQuery}
                setTableQuery={setTableQuery}
                qualifiedOnly={qualifiedOnly}
                setQualifiedOnly={setQualifiedOnly}
                earlySeasonNotice={earlySeasonNotice}
                eraBasis={eraBasis}
                setEraBasis={setEraBasis}
                viewMode={viewMode}
                setViewMode={setViewMode}
                tableDetailMode={tableDetailMode}
                setTableDetailMode={setTableDetailMode}
                sortConfig={sortConfig}
                handleSort={handleSort}
                showTierInfo={showTierInfo}
                setShowTierInfo={setShowTierInfo}
                setShowGlossary={setShowGlossary}
                setShowTierGuide={setShowTierGuide}
                seasonOptions={seasonOptions}
                seasonSpanLabel={seasonSpanLabel}
                quickSeasons={quickSeasons}
                tierDistribution={tierDistribution}
                topHighlights={topHighlights}
                dashboardTop4={dashboardTop4}
                leaderboardRows={leaderboardRows}
                pagedRows={pagedRows}
                pageSize={pageSize}
                safePage={safePage}
                totalPages={totalPages}
                setPage={setPage}
                openPlayerProfile={openPlayerProfile}
              />
            )}

            {activeView === 'profile' && (
              <ProfileView
                allPlayers={allPlayers}
                selectedPlayer={selectedPlayer}
                profileData={profileData}
                profileType={profileType}
                setProfileType={setProfileType}
                hasBatterProfile={hasBatterProfile}
                hasPitcherProfile={hasPitcherProfile}
                profilePeriod={profilePeriod}
                setProfilePeriod={setProfilePeriod}
                setSelectedPlayerId={setSelectedPlayerId}
                eraBasis={eraBasis}
                setEraBasis={setEraBasis}
                setActiveView={setActiveView}
                openCompareWithPlayer={openCompareWithPlayer}
                openPlayerProfile={openPlayerProfile}
                openTeamView={openTeamView}
                topHighlights={topHighlights}
                mlInsights={mlInsights}
                batters={batters}
                pitchers={pitchers}
                batterBaselines={baselines}
                pitcherBaselines={pitcherBaselines}
                selectedPlayerLoading={selectedPlayerLoading}
                isPlayerYearsComplete={playerYearsReady}
                playerDirectoryInfo={getPlayerDirectoryInfo}
              />
            )}

            {activeView === 'compare' && (
              <CompareView
                compareType={compareType}
                handleCompareTypeChange={handleCompareTypeChange}
                comparePeriod={comparePeriod}
                setComparePeriod={setComparePeriod}
                seasonOptions={seasonOptions}
                seasonSpanLabel={seasonSpanLabel}
                compareData={compareData}
                setComparePlayerA={setComparePlayerA}
                setComparePlayerB={setComparePlayerB}
                swapComparePlayers={swapComparePlayers}
                eraBasis={eraBasis}
                setEraBasis={setEraBasis}
                openPlayerProfile={openPlayerProfile}
                mlInsights={mlInsights}
                batters={batters}
                pitchers={pitchers}
                allBatters={allBatters}
                allPitchers={allPitchers}
                ensurePlayerYears={(id: string) => {
                  void ensurePlayerYearsLoaded(id);
                }}
              />
            )}
          </main>
        )}
        </Suspense>
      </ErrorBoundary>

      <footer className="border-t border-line/80 bg-canvas/85 mt-8 sm:mt-10">
        <div className="max-w-[1240px] mx-auto px-3 sm:px-4 py-4 space-y-2 text-[11px] text-ink-3 text-center">
          <div className="flex flex-col sm:flex-row flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5">
            <span>WONJU.GG · 원주시 사회인야구 비공식 데이터 기록실</span>
            <span className="text-ink-3/70">북원리그 2부 · 영서리그 3부</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
            {/* 모바일에서는 상단 헤더 대신 여기서 TODAY/ALL 조회수를 보여준다 */}
            <DailyHitsBadge className="inline-flex sm:hidden" />
            <span className="font-mono text-ink-3 tabular-nums">
              {lastUpdated ? `최근 업데이트 ${lastUpdated.slice(0, 10)}` : '정적 기록 엔진'}
            </span>
          </div>
          <p className="text-[10px] text-ink-3/85 leading-relaxed text-center max-w-md mx-auto">
            본 서비스는 원주시야구소프트볼협회 공식 홈페이지가 아닌 동호인 데이터 분석 플랫폼이며, 티어 점수·AI 예측·수비 지표는 협회 공식 시상·징계 기준이 아닙니다.
            원천 기록은 게임원(Gameone) 공개 경기기록을 기반으로 가공되었으며, 기록 정정·비공개 요청은 소속 팀 또는{' '}
            <a
              href="https://github.com/wonju-gg/wonju-gg.github.io/issues"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-ink-2"
            >
              프로젝트 이슈
            </a>
            로 접수하실 수 있습니다.
          </p>
        </div>
      </footer>

      <MobileBottomNav activeView={activeView} onChangeView={setActiveView} />
      <GlossaryModal open={showGlossary} onClose={() => setShowGlossary(false)} />
      <TierGuideModal open={showTierGuide} onClose={() => setShowTierGuide(false)} />
      <FeedbackFab />
    </div>
  );
}
