import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Trophy } from 'lucide-react';
import { useWonjuPage } from './features/wonju/useWonjuPage';
import { AppHeader, DailyHitsBadge, MobileBottomNav } from './features/wonju/components/Chrome';
import { GlossaryModal, TierGuideModal } from './features/wonju/components/Shared';
import { formatBasisDate } from './features/wonju/basis';
import ErrorBoundary from './features/wonju/components/ErrorBoundary';
import FeedbackFab, { openFeedbackModal } from './features/wonju/components/FeedbackFab';
import InstallAppPrompt, { FooterInstallButton } from './features/wonju/components/InstallAppPrompt';
import { ViewSkeleton } from './features/wonju/components/Skeleton';
import { BaseballSpinner } from './features/wonju/components/BaseballSpinner';
import MyTeamsModal from './features/wonju/components/MyTeamsModal';
import PushBannerToast from './features/wonju/components/PushBannerToast';
import { useMyTeams } from './features/wonju/myTeams';
import { buildRosterTeams, parseJoinCode } from './features/wonju/adminLineup';
import {
  consumeKakaoCallback,
  isAuthCallbackHash,
  parseApplyParam,
  type OfficerApplication
} from './features/wonju/officerAuth';
import {
  clearPendingJoinToken,
  parseLineupParam,
  peekPendingJoinToken,
  type TeamLineupRecord
} from './features/wonju/teamLineup';
import { writeQueryParam } from './features/wonju/urlParams';

// 카카오 로그인 콜백 해시(#access_token=...)는 첫 렌더·URL 정리(replaceState)보다 먼저
// 모듈 로드 시점에 붙잡아 둔다 — effects 순서에 따라 해시가 먼저 지워지는 것을 막는다.
const INITIAL_AUTH_HASH = typeof window !== 'undefined' ? window.location.hash : '';

function initialOfficerApplyOpen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return parseApplyParam(window.location.search) === 'officer';
  } catch {
    return false;
  }
}

const OfficerApplyModal = lazy(() => import('./features/wonju/components/OfficerApplyModal'));
const OfficerLineupModal = lazy(() => import('./features/wonju/components/OfficerLineupModal'));
const MemberJoinModal = lazy(() => import('./features/wonju/components/MemberJoinModal'));
const MemberLineupViewerModal = lazy(
  () => import('./features/wonju/components/MemberLineupViewerModal')
);
const LeaderboardView = lazy(() => import('./features/wonju/components/LeaderboardView'));
const RecordsView = lazy(() => import('./features/wonju/components/RecordsView'));
const GoldGloveView = lazy(() => import('./features/wonju/components/GoldGloveView'));
const TeamView = lazy(() => import('./features/wonju/components/TeamView'));
const ProfileView = lazy(() => import('./features/wonju/components/ProfileView'));
const CompareView = lazy(() => import('./features/wonju/components/CompareView'));
const ScheduleView = lazy(() => import('./features/wonju/components/ScheduleView'));

function ViewFallback({ view }: { view: string }) {
  return <ViewSkeleton variant={view} />;
}

export default function App() {
  const [myTeamsModalOpen, setMyTeamsModalOpen] = useState(false);
  const openMyTeams = useCallback(() => setMyTeamsModalOpen(true), []);
  const closeMyTeams = useCallback(() => setMyTeamsModalOpen(false), []);
  const myTeams = useMyTeams();

  // 감독·단장·총무 권한 신청(?apply=officer) — 진입 시 자동 오픈, 닫으면 ?apply= 정리.
  const [officerApplyOpen, setOfficerApplyOpen] = useState<boolean>(() =>
    initialOfficerApplyOpen()
  );
  const [officerApplyTeam, setOfficerApplyTeam] = useState<string | null>(null);
  const openOfficerApply = useCallback(() => {
    setOfficerApplyTeam(null);
    setOfficerApplyOpen(true);
  }, []);
  const openOfficerApplyForTeam = useCallback((teamName?: string) => {
    setOfficerApplyTeam(teamName ? String(teamName).trim() : null);
    setOfficerApplyOpen(true);
  }, []);
  const closeOfficerApply = useCallback(() => {
    setOfficerApplyOpen(false);
    setOfficerApplyTeam(null);
    writeQueryParam('apply', null);
  }, []);

  // 승인된 운영진 오더지 관리 모달 (오더지 쓰기 | 팀원 초대 탭 직행)
  const [officerLineupState, setOfficerLineupState] = useState<{
    app: OfficerApplication;
    initialTab: 'lineup' | 'members';
  } | null>(null);
  const openOfficerLineup = useCallback(
    (app: OfficerApplication, initialTab: 'lineup' | 'members' = 'lineup') => {
      setOfficerApplyOpen(false);
      setOfficerLineupState({ app, initialTab });
    },
    []
  );
  const closeOfficerLineup = useCallback(() => setOfficerLineupState(null), []);

  // 팀원용 오더지 보기 모달(?lineup={uuid} 또는 ★ 내 팀 카드)
  const [memberLineupView, setMemberLineupView] = useState<{
    lineup?: TeamLineupRecord | null;
    lineupId?: string | null;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const id = parseLineupParam(window.location.search);
      return id ? { lineupId: id } : null;
    } catch {
      return null;
    }
  });
  const openMemberLineup = useCallback((lineup: TeamLineupRecord) => {
    setMemberLineupView({ lineup });
  }, []);
  const closeMemberLineup = useCallback(() => {
    setMemberLineupView(null);
    writeQueryParam('lineup', null);
  }, []);

  // 감독 전용 초대 링크(?join=토큰) — 유효한 코드가 있을 때만 팀원 등록 모달을 연다.
  //   · ?join= 없는 일반 방문자에게는 아예 렌더하지 않는다(0개 노출).
  const [joinCode, setJoinCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return parseJoinCode(window.location.search);
    } catch {
      return null;
    }
  });
  const closeJoinModal = useCallback(() => {
    clearPendingJoinToken();
    setJoinCode(null);
    writeQueryParam('join', null);
  }, []);

  // 깨진 ?apply= / ?join= / ?lineup= 값은 모달 없이 주소에서 조용히 정리한다.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const search = window.location.search;
      const params = new URLSearchParams(search);
      if (params.has('apply') && parseApplyParam(search) !== 'officer') {
        writeQueryParam('apply', null);
      }
      if (!joinCode && params.has('join')) {
        writeQueryParam('join', null);
      }
      if (!memberLineupView?.lineupId && params.has('lineup') && !parseLineupParam(search)) {
        writeQueryParam('lineup', null);
      }
    } catch {
      // URL 조작이 막힌 환경은 무시
    }
  }, [joinCode, memberLineupView]);

  // 카카오 로그인 콜백 — 해시 토큰을 세션(wgg_kakao_session_v1)으로 바꾸고 해시를 지운다.
  //   · ?join= 또는 sessionStorage 보류 토큰이 있으면 MemberJoinModal 로 복귀
  //   · ?lineup= 딥링크가 있으면 MemberLineupViewerModal 유지
  //   · 그 외에는 OfficerApplyModal 자동 오픈
  useEffect(() => {
    if (!INITIAL_AUTH_HASH || !isAuthCallbackHash(INITIAL_AUTH_HASH)) return;
    let alive = true;
    void consumeKakaoCallback(INITIAL_AUTH_HASH)
      .then((session) => {
        if (!alive || !session) return;
        const urlJoin =
          typeof window !== 'undefined' ? parseJoinCode(window.location.search) : null;
        const pendingJoin = urlJoin || peekPendingJoinToken();
        if (pendingJoin) {
          clearPendingJoinToken();
          setJoinCode(pendingJoin);
          return;
        }
        const urlLineup =
          typeof window !== 'undefined' ? parseLineupParam(window.location.search) : null;
        if (urlLineup) {
          setMemberLineupView({ lineupId: urlLineup });
          return;
        }
        setOfficerApplyOpen(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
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
    latestSeason,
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
    profilePeriod,
    setProfilePeriod,
    profileTab,
    setProfileTab,
    profileRivalInfo,
    setSelectedPlayerId,
    compareType,
    compareCrossMode,
    compareMatchBatterId,
    setCompareMatchBatterId,
    compareMatchPitcherId,
    setCompareMatchPitcherId,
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
    openCompareWithRival,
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
    quickSeasons
  } = useWonjuPage();

  // ★ 내 팀 홈 카드 클릭 → 팀 전력 탭 (LeaderboardView memo 유지를 위해 안정 콜백)
  const openTeamViewRef = useRef(openTeamView);
  openTeamViewRef.current = openTeamView;
  const handleOpenMyTeam = useCallback((team: string) => {
    openTeamViewRef.current(team);
  }, []);

  // 관리자 전용 오더지(테스트) — 앱이 이미 들고 있는 최신 시즌 선수 목록으로 팀별 로스터 구성
  const feedbackRosters = useMemo(
    () => buildRosterTeams([...batters, ...pitchers], latestSeason),
    [batters, pitchers, latestSeason]
  );

  if (dataStatus === 'loading' || dataStatus === 'empty') {
    return (
      <main className="min-h-screen bg-canvas flex items-center justify-center px-6">
        <section className="max-w-md w-full bg-card rounded-xl p-8 text-center">
          {dataStatus === 'loading' ? (
            <div
              data-testid="boot-fastball-spinner"
              className="flex items-center justify-center mx-auto mb-4 h-12"
            >
              <BaseballSpinner size={44} showTrails />
            </div>
          ) : (
            <div className="w-12 h-12 rounded-xl bg-brand/15 border border-brand/35 flex items-center justify-center mx-auto mb-4">
              <Trophy className="w-6 h-6 text-brand-soft" />
            </div>
          )}
          <h1 className="text-xl font-black text-white">
            {dataStatus === 'loading' ? 'WONJU.GG 불러오는 중...' : '등록된 기록이 아직 없습니다'}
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

  // 루트 가로 클리핑은 `overflow-x-clip` — `overflow-x-hidden` 은 overflow-y 를 auto 로 바꿔 스크롤 컨테이너를 만들어
  // PC 상단 고정 메뉴(nav.sm:sticky.sm:top-0)가 스크롤에 붙지 못한다(2026-12-28 검증에서 발견 → 전 화면 clip 통일).
  return (
    <div className="min-h-screen bg-canvas text-slate-100 flex flex-col overflow-x-clip pb-[calc(4.75rem+env(safe-area-inset-bottom,0px))] sm:pb-0 selection:bg-brand/30 selection:text-white">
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
        onOpenFeedback={openFeedbackModal}
        onOpenMyTeams={openMyTeams}
        myTeamCount={myTeams.length}
      />

      {/* 홈(랭킹)은 OP.GG처럼 히어로 배너 없이 바로 TOP 4부터 — 화면 낭독기용 페이지 제목만 시각적으로 숨겨 둔다 */}
      {activeView === 'leaderboard' && (
        <h1 className="sr-only">원주시 사회인야구 티어 랭킹{period === 'ALL' ? ' — 원주 리그 통산' : ` — ${period} 시즌`}</h1>
      )}

      {/* 뷰 단위 ErrorBoundary: 청크/렌더 오류가 나도 상단·하단 nav 는 살아 있게 격리 */}
      <ErrorBoundary key={activeView} resetKey={activeView} inline>
        <Suspense fallback={<ViewFallback view={activeView} />}>
        {activeView === 'schedule' ? (
          <ScheduleView onOpenMyTeams={openMyTeams} />
        ) : activeView === 'records' ? (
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
            basisDate={lastUpdated}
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
            availableYears={seasonOptions.filter((s) => s !== 'ALL')}
            loadedYears={loadedYears}
            archiveLoaded={archiveLoaded}
            ensureYears={ensureYearsLoaded}
            ensureAllYears={ensureArchiveLoaded}
            onOpenOfficerApply={openOfficerApplyForTeam}
            onOpenOfficerLineup={openOfficerLineup}
          />
        ) : (
          <main className="flex-1 max-w-[1500px] w-full mx-auto px-3 py-4 sm:px-4 sm:py-6 space-y-5">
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
                onOpenSchedule={openScheduleView}
                onOpenMyTeam={handleOpenMyTeam}
                onOpenMyTeams={openMyTeams}
                onOpenOfficerApply={openOfficerApplyForTeam}
                onOpenOfficerLineup={openOfficerLineup}
                onOpenMemberLineup={openMemberLineup}
                basisDate={lastUpdated}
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
                latestSeason={latestSeason}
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
                playerNotFound={playerNotFound}
                lookupPlayerId={selectedPlayerId || undefined}
                basisDate={lastUpdated}
                seasonSpanLabel={seasonSpanLabel}
                profileTab={profileTab}
                setProfileTab={setProfileTab}
                profileRivalInfo={profileRivalInfo}
                openCompareWithRival={openCompareWithRival}
              />
            )}

            {activeView === 'compare' && (
              <CompareView
                compareType={compareType}
                compareCrossMode={compareCrossMode}
                handleCompareTypeChange={handleCompareTypeChange}
                matchBatterId={compareMatchBatterId}
                setMatchBatterId={setCompareMatchBatterId}
                matchPitcherId={compareMatchPitcherId}
                setMatchPitcherId={setCompareMatchPitcherId}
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
                basisDate={lastUpdated}
              />
            )}
          </main>
        )}
        </Suspense>
      </ErrorBoundary>

      <footer className="border-t border-line/80 bg-canvas/85 mt-4 sm:mt-10">
        {/* 초슬림 3줄형 푸터(2026-12-28): ① 브랜드·리그·조회수 ② 비공식 기록실·출처·기준일 ③ 의견·홈 화면에 추가 */}
        <div className="max-w-[1500px] mx-auto px-3 sm:px-4 py-3.5 space-y-1.5 text-[11px] text-ink-3 text-center">
          {/* 1줄: WONJU.GG · 북원·영서리그 · 오늘 / 누적 조회수 */}
          <div
            data-testid="footer-brand-line"
            className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-[11px] text-ink-3"
          >
            <span className="whitespace-nowrap">WONJU.GG · 북원·영서리그</span>
            <span aria-hidden="true" className="text-ink-3/60">·</span>
            <DailyHitsBadge className="inline-flex" />
          </div>
          {/* 2줄: 비공식 기록실 · 출처 게임원 (정규리그 범위 · 기준일) — 모바일은 괄호 앞에서 깔끔하게 줄바꿈 */}
          <p
            data-testid="footer-credit-line"
            className="text-[11px] text-ink-3/85 leading-relaxed text-center max-w-2xl mx-auto flex flex-wrap items-center justify-center gap-x-1 gap-y-0.5"
          >
            <span className="whitespace-nowrap">비공식 기록실 · 출처 게임원</span>
            <span className="whitespace-nowrap">
              ({seasonSpanLabel} 정규리그{formatBasisDate(lastUpdated) ? ` · ${formatBasisDate(lastUpdated)} 기준` : ''})
            </span>
          </p>
          {/* 3줄: [기록 정정·의견] · [홈 화면에 추가] — 버튼·이벤트·PWA 설치 시트 기존 그대로 */}
          <div
            data-testid="footer-actions-line"
            className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-[11px]"
          >
            <button
              type="button"
              onClick={openFeedbackModal}
              data-testid="footer-feedback-link"
              className="whitespace-nowrap -mx-1 px-1 rounded-md font-bold text-brand-soft underline underline-offset-2 decoration-brand/70 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
            >
              기록 정정·의견
            </button>
            {/* 구분자(`·`)는 FooterInstallButton 안에 있다 — standalone/설치 완료로 버튼이 숨으면 구분자도 함께 사라진다(2026-12-31) */}
            <FooterInstallButton />
          </div>
        </div>
      </footer>

      <MobileBottomNav activeView={activeView} onChangeView={setActiveView} />
      <GlossaryModal open={showGlossary} onClose={() => setShowGlossary(false)} />
      <TierGuideModal open={showTierGuide} onClose={() => setShowTierGuide(false)} position={positionTab} />
      <MyTeamsModal
        open={myTeamsModalOpen}
        onClose={closeMyTeams}
        onOpenOfficerApply={openOfficerApply}
        onOpenOfficerLineup={openOfficerLineup}
        rosters={feedbackRosters}
      />
      {officerApplyOpen && (
        <Suspense fallback={null}>
          <OfficerApplyModal
            open={officerApplyOpen}
            teams={feedbackRosters}
            initialTeamName={officerApplyTeam}
            onOpenLineup={openOfficerLineup}
            onClose={closeOfficerApply}
          />
        </Suspense>
      )}
      {officerLineupState && (
        <Suspense fallback={null}>
          <OfficerLineupModal
            open={Boolean(officerLineupState)}
            officer={officerLineupState.app}
            initialTab={officerLineupState.initialTab}
            rosters={feedbackRosters}
            onClose={closeOfficerLineup}
          />
        </Suspense>
      )}
      {joinCode && (
        <Suspense fallback={null}>
          <MemberJoinModal open code={joinCode} rosters={feedbackRosters} onClose={closeJoinModal} />
        </Suspense>
      )}
      {memberLineupView && (
        <Suspense fallback={null}>
          <MemberLineupViewerModal
            open={Boolean(memberLineupView)}
            lineup={memberLineupView.lineup}
            lineupId={memberLineupView.lineupId}
            onClose={closeMemberLineup}
          />
        </Suspense>
      )}
      <PushBannerToast />
      <InstallAppPrompt />
      <FeedbackFab rosters={feedbackRosters} />
    </div>
  );
}
