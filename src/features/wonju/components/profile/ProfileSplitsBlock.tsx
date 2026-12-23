import type { PlayerSplits } from '../../playerSplits';
import { BatterSplitsSection, PitcherSplitsSection } from '../PlayerSplitsCards';

export type ProfileSplitsBlockProps = {
  selectedPlayer: { id: string; type: string };
  playerSplit: PlayerSplits | null;
  profilePeriod: string;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
};

/** 구장·시간대·이닝·투타 상성 스플릿 + 투수 인생 등판·스타일 칩 (해당 선수 샤드 1개 로드) */
export function ProfileSplitsBlock({ selectedPlayer, playerSplit, profilePeriod, openPlayerProfile }: ProfileSplitsBlockProps) {
  return (
    <>
            {/* 구장·시간대·이닝·투타 상성 스플릿 + 투수 인생 등판·스타일 칩 (lazy JSON, 2011~2026 통산) */}
            {(() => {
              const entry = selectedPlayer ? playerSplit : null;
              if (!entry) return null;
              const periodNote = profilePeriod === 'ALL' ? '2011~2026 통산 기준' : `${profilePeriod} 조회 중 · 스플릿은 2011~2026 통산 기준`;
              if (selectedPlayer.type === 'BATTER' && entry.b) {
                return <BatterSplitsSection splits={entry.b} periodNote={periodNote} onOpenPlayer={openPlayerProfile} />;
              }
              if (selectedPlayer.type === 'PITCHER' && entry.p) {
                return <PitcherSplitsSection splits={entry.p} periodNote={periodNote} onOpenPlayer={openPlayerProfile} />;
              }
              return null;
            })()}
    </>
  );
}
