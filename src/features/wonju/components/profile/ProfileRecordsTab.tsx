import { ProfileSeasonTable } from './ProfileSeasonTable';
import { ProfileMilestonesCard } from './ProfileMilestonesCard';
import { ProfileEligibilityCard } from './ProfileEligibilityCard';

export type ProfileRecordsTabProps = {
  selectedPlayer: any;
  profileData: any;
  eraBasis: number;
  profilePeriod: string;
  milestones: any;
  mathForecasts: any;
};

/**
 * 프로필 「시즌 기록」 탭 전용 청크 (2026-12-31 · UI 감사 1차 lazy 분할)
 * · ProfileSeasonTable(805줄) · ProfileMilestonesCard · ProfileEligibilityCard 를
 *   ProfileView 첫 청크에서 떼어내 이 탭을 실제로 열 때만 내려받는다.
 * · 순서는 기존 그대로 — 연도별 표 → 마일스톤 → 출전 자격.
 */
export default function ProfileRecordsTab({
  selectedPlayer,
  profileData,
  eraBasis,
  profilePeriod,
  milestones,
  mathForecasts
}: ProfileRecordsTabProps) {
  return (
    <>
      <ProfileSeasonTable selectedPlayer={selectedPlayer} profileData={profileData} eraBasis={eraBasis} />

      <ProfileMilestonesCard milestones={milestones} mathForecasts={mathForecasts} selectedPlayer={selectedPlayer} />

      <ProfileEligibilityCard selectedPlayer={selectedPlayer} profileData={profileData} profilePeriod={profilePeriod} />
    </>
  );
}
