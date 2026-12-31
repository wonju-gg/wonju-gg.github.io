import { lazy, Suspense, useEffect, useState } from 'react';
import { ProfileSeasonTable } from './ProfileSeasonTable';
import { ProfileMilestonesCard } from './ProfileMilestonesCard';
import { ProfileEligibilityCard } from './ProfileEligibilityCard';
import { PlayerGameLogCard, isGameLogSeason } from './PlayerGameLogCard';
import { SkeletonStatus } from '../Skeleton';

export type ProfileRecordsTabProps = {
  selectedPlayer: any;
  profileData: any;
  eraBasis: number;
  profilePeriod: string;
  milestones: any;
  mathForecasts: any;
  /** 이미 로드된 시즌 기록(ProfileView batters) — 박스스코어 「시즌타율」 열을 추가 요청 0으로 계산한다 */
  batters?: any[];
  /** 박스스코어 시트의 선수 이름 클릭 → 프로필 이동 (ProfileView 의 openPlayerProfile) */
  openPlayerProfile?: (id: string, type?: 'BATTER' | 'PITCHER') => void;
};

// V3 E-02 — 경기 박스스코어 시트는 별도 lazy 청크(게임로그 행을 실제로 누를 때만 받는다).
const GameBoxscoreSheet = lazy(() => import('./GameBoxscoreSheet'));

function BoxscoreSheetFallback() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 px-6 wgg-fade-in"
    >
      <div className="rounded-2xl border border-line/70 bg-card px-4 py-3">
        <SkeletonStatus text="박스스코어를 불러오는 중..." />
      </div>
    </div>
  );
}

/**
 * 프로필 「시즌 기록」 탭 전용 청크 (2026-12-31 · UI 감사 1차 lazy 분할 → V3 E-02 게임로그 추가)
 * · ProfileSeasonTable(805줄) · ProfileMilestonesCard · ProfileEligibilityCard 를
 *   ProfileView 첫 청크에서 떼어내 이 탭을 실제로 열 때만 내려받는다.
 * · 순서: 연도별 표 → 경기별 로그(게임로그 · 2026+ 시즌만) → 마일스톤 → 출전 자격.
 * · 게임로그 데이터(games/boxscores_{연도}.json)는 PlayerGameLogCard 가 마운트될 때 1회만 요청한다.
 */
export default function ProfileRecordsTab({
  selectedPlayer,
  profileData,
  eraBasis,
  profilePeriod,
  milestones,
  mathForecasts,
  batters,
  openPlayerProfile
}: ProfileRecordsTabProps) {
  const [openGameId, setOpenGameId] = useState<number | null>(null);
  const playerId = String(selectedPlayer?.id || '');
  const role: 'b' | 'p' = selectedPlayer?.type === 'PITCHER' ? 'p' : 'b';
  const season = String(profilePeriod || '');
  const showGameLog = Boolean(playerId) && isGameLogSeason(season);

  // 다른 선수·시즌으로 바뀌면 열려 있던 박스스코어 시트를 닫는다.
  useEffect(() => {
    setOpenGameId(null);
  }, [playerId, season, role]);

  return (
    <>
      <ProfileSeasonTable selectedPlayer={selectedPlayer} profileData={profileData} eraBasis={eraBasis} />

      {showGameLog && (
        <PlayerGameLogCard
          playerId={playerId}
          role={role}
          season={season}
          onOpenGame={(gameId) => setOpenGameId(gameId)}
        />
      )}

      <ProfileMilestonesCard milestones={milestones} mathForecasts={mathForecasts} selectedPlayer={selectedPlayer} />

      <ProfileEligibilityCard selectedPlayer={selectedPlayer} profileData={profileData} profilePeriod={profilePeriod} />

      {openGameId != null && (
        <Suspense fallback={<BoxscoreSheetFallback />}>
          <GameBoxscoreSheet
            season={season}
            gameId={openGameId}
            batters={batters}
            highlightPlayerId={playerId || undefined}
            onClose={() => setOpenGameId(null)}
            onOpenPlayer={(id) => {
              setOpenGameId(null);
              openPlayerProfile?.(id);
            }}
          />
        </Suspense>
      )}
    </>
  );
}
