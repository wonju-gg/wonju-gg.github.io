import { SprayChartCard } from '../SprayChartCard';
import { ProfileMathLabCard } from '../ProfileMathLabCard';
import { ProfileMlInsightsSection } from './ProfileMlInsightsSection';

export type ProfileScoutTabProps = {
  selectedPlayer: any;
  profileData: any;
  profilePeriod: string;
  batters: any[];
  pitchers: any[];
  mlInsights: any;
  gameMlForPrediction: any;
  predictionSourceChecked: boolean;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  isPlayerYearsComplete?: (id: string) => boolean;
  playerDirectoryInfo?: (id: string) => { name?: string; team?: string; latestYear?: number } | null;
};

/**
 * 프로필 「스카우팅」 탭 전용 청크 (2026-12-31 · UI 감사 1차 lazy 분할)
 * · SprayChartCard(1,001줄) · ProfileMathLabCard(1,087줄) · ProfileMlInsightsSection 을
 *   ProfileView 첫 청크에서 떼어내 이 탭을 실제로 열 때만 내려받는다.
 * · 내용·순서는 기존 스카우팅 탭 그대로 — 스프레이 → AI 리포트(예상 성적 + afterExpected 슬롯에 표본보정·닮은꼴).
 */
export default function ProfileScoutTab({
  selectedPlayer,
  profileData,
  profilePeriod,
  batters,
  pitchers,
  mlInsights,
  gameMlForPrediction,
  predictionSourceChecked,
  openPlayerProfile,
  isPlayerYearsComplete,
  playerDirectoryInfo
}: ProfileScoutTabProps) {
  return (
    <>
      {/* 박스스코어 타구 방향 스프레이 차트 & 수비 시프트 제안 */}
      <SprayChartCard
        playerId={selectedPlayer.id}
        playerName={selectedPlayer.name}
        playerType={selectedPlayer.type}
        period={profilePeriod}
      />

      {/* Math Lab 고급 카드: 예상 성적 → 표본 보정 기대·닮은꼴(슬롯) → 추세·진단 → 신뢰도·방법론(접힘) */}
      <ProfileMathLabCard
        playerId={selectedPlayer.id}
        playerType={selectedPlayer.type}
        batters={batters}
        pitchers={pitchers}
        onOpenPlayer={openPlayerProfile}
        isPlayerYearsComplete={isPlayerYearsComplete}
        playerDirectoryInfo={playerDirectoryInfo}
        afterExpected={
          <ProfileMlInsightsSection
            selectedPlayer={selectedPlayer}
            mlInsights={mlInsights}
            gameMlForPrediction={gameMlForPrediction}
            predictionSourceChecked={predictionSourceChecked}
            profileData={profileData}
            openPlayerProfile={openPlayerProfile}
          />
        }
      />
    </>
  );
}
