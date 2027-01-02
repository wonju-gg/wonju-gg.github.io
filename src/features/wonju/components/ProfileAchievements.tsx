/**
 * 프로필 히어로 「대표 업적」 줄 + 업적 시트 호스트 (배지 V2.1 · 2027-01-02)
 *
 * - 데이터: `badgesV2.ts` `usePlayerBadgesV21(playerId)` — 프로필이 마운트될 때만
 *   `player_badges_v2_1.json` 을 lazy 로드(홈 첫 진입 요청 0회 · 모듈 캐시 1회).
 * - 히어로 줄: 대표 Top 3 칩(권위 우선 규칙 · 유쾌 3토큰 영구 제외) + `전체 N개 ▾` 트리거(44px).
 * - 시트(`ProfileAchievementsSheet`)는 열 때만 `React.lazy` 로 내려받는다 → ProfileView 첫 진입 청크에
 *   시트 UI 0 (번들 예산 ≤64KB gz 유지).
 * - 보유 배지·칭호·시즌 업적이 전혀 없는 선수(전체의 약 75%)는 히어로 줄 자체를 렌더하지 않는다.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { usePlayerBadgesV21 } from '../badgesV2';
import { AchievementsHeroRow } from './badgeV21Ui';

const ProfileAchievementsSheet = lazy(() => import('./profile/ProfileAchievementsSheet'));

export function ProfileAchievements({
  playerId,
  playerName
}: {
  playerId: string;
  playerName?: string;
}) {
  const { data, meta, loading } = usePlayerBadgesV21(playerId);
  const [open, setOpen] = useState(false);

  // 다른 선수로 이동하면 시트/열림 상태 초기화
  useEffect(() => {
    setOpen(false);
  }, [playerId]);

  if (loading || !data || !meta || !data.hasAny) return null;

  return (
    <>
      <AchievementsHeroRow top3={data.heroTop3} total={data.total} onOpen={() => setOpen(true)} />
      {open && (
        <Suspense fallback={null}>
          <ProfileAchievementsSheet
            open={open}
            onClose={() => setOpen(false)}
            data={data}
            meta={meta}
            playerName={playerName}
          />
        </Suspense>
      )}
    </>
  );
}

export default ProfileAchievements;
