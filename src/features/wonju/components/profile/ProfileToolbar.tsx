import { ArrowLeft, Camera, Check, Link2, Search, Swords } from 'lucide-react';
import type { GeneratedShareCard } from '../../shareCard';
import { computeArchetype, formatRate } from '../../domain';
import { PlayerSearchSelect } from '../Shared';

export type ProfileToolbarProps = {
  allPlayers: any[];
  selectedPlayer: any;
  profileData: any;
  profileType: 'BATTER' | 'PITCHER';
  setProfileType: (t: 'BATTER' | 'PITCHER') => void;
  hasBatterProfile: boolean;
  hasPitcherProfile: boolean;
  profilePeriod: string;
  eraBasis: number;
  playerBadges: { label: string }[];
  milestones: { summaryText?: string | null } | null;
  hasWrapped: boolean;
  copied: boolean;
  onCopy: () => void;
  onOpenWrapped: () => void;
  onPreviewCard: (card: GeneratedShareCard) => void;
  setActiveView: (v: 'leaderboard' | 'records' | 'team' | 'profile' | 'compare') => void;
  setSelectedPlayerId: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  openCompareWithPlayer: (p: any) => void;
};

/** 도감 상단 툴바: 랭킹/도감 검색 · 타자·투수 전환 · 1:1 비교 · 카드 캡처 · 2026 결산 · 링크 복사 · 선수 검색 전환 */
export function ProfileToolbar({
  allPlayers,
  selectedPlayer,
  profileData,
  profileType,
  setProfileType,
  hasBatterProfile,
  hasPitcherProfile,
  profilePeriod,
  eraBasis,
  playerBadges,
  milestones,
  hasWrapped,
  copied,
  onCopy,
  onOpenWrapped,
  onPreviewCard,
  setActiveView,
  setSelectedPlayerId,
  openCompareWithPlayer
}: ProfileToolbarProps) {
  return (
    <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => setActiveView('leaderboard')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-card hover:bg-white/[0.04] border border-line text-xs font-bold text-slate-300 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  랭킹 목록
                </button>
                <button
                  onClick={() => setSelectedPlayerId('')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-card hover:bg-white/[0.04] border border-line text-xs font-bold text-ink-2 hover:text-white transition-colors"
                >
                  <Search className="w-3.5 h-3.5" />
                  도감 검색
                </button>
                {hasBatterProfile && hasPitcherProfile && (
                  <div className="inline-flex bg-canvas p-1 rounded-lg">
                    {(['BATTER', 'PITCHER'] as const).map((role) => (
                      <button
                        key={role}
                        onClick={() => setProfileType(role)}
                        className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                          (selectedPlayer.type || profileType) === role
                            ? role === 'BATTER'
                              ? 'bg-amber-400 text-canvas'
                              : 'bg-emerald-400 text-canvas'
                            : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {role === 'BATTER' ? '타자 기록' : '투수 기록'}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  onClick={() => openCompareWithPlayer(selectedPlayer)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand/15 hover:bg-brand/25 border border-brand/40 text-xs font-bold text-brand-soft transition-colors"
                >
                  <Swords className="w-3.5 h-3.5" />
                  1:1 비교
                </button>
                <button
                  onClick={async () => {
                    const { renderProfileShareCard } = await import('../../shareCard');
                    const s = profileData.activeStats;
                    const arch = computeArchetype(selectedPlayer.type, s);
                    const card = renderProfileShareCard({
                      name: selectedPlayer.name,
                      backNumber: selectedPlayer.backNumber,
                      type: selectedPlayer.type,
                      periodLabel: profilePeriod === 'ALL' ? '역대 통산' : `${profilePeriod} 시즌`,
                      team: selectedPlayer.seasons[0]?.team || '소속 미상',
                      league: selectedPlayer.seasons[0]?.league || '원주 리그',
                      tier: profileData.tier,
                      wScore: profileData.tierScore,
                      scout2080: profileData.scout2080,
                      archetype: arch.label,
                      badges: playerBadges.map((b) => b.label),
                      milestonesSummary: milestones?.summaryText || null,
                      metrics:
                        selectedPlayer.type === 'BATTER'
                          ? [
                              { label: '타율 (AVG)', value: formatRate(s.avg) },
                              { label: '출루+장타 (OPS)', value: s.ops.toFixed(3) },
                              { label: '안타 / 타석', value: `${s.h}/${s.pa}` },
                              { label: '홈런 / 타점', value: `${s.hr}HR·${s.rbi}` }
                            ]
                          : [
                              { label: `평균자책(${eraBasis}회)`, value: s.era.toFixed(2) },
                              { label: 'WHIP', value: s.whip.toFixed(2) },
                              { label: '소화 이닝', value: `${s.ipDisplay}이닝` },
                              { label: '탈삼진 / 승', value: `${s.so}K·${s.w}승` }
                            ]
                    });
                    if (card) onPreviewCard(card);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-xs font-bold text-amber-200 transition-colors"
                >
                  <Camera className="w-3.5 h-3.5 text-amber-300" />
                  도감 카드 캡처
                </button>
                {hasWrapped && (
                  <button
                    onClick={onOpenWrapped}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-400/20 to-rose-400/20 hover:from-amber-400/30 hover:to-rose-400/30 border border-amber-400/50 text-xs font-bold text-amber-100 transition-colors"
                  >
                    <span className="text-sm leading-none" aria-hidden="true">🎁</span>
                    <span>2026 결산 보기</span>
                  </button>
                )}
                <button
                  onClick={onCopy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-card hover:bg-white/[0.04] border border-line text-xs font-bold text-slate-200 transition-colors"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Link2 className="w-3.5 h-3.5 text-brand-soft" />}
                  {copied ? '복사됨!' : '링크 복사'}
                </button>
              </div>

              <div className="w-full sm:w-72">
                <PlayerSearchSelect
                  players={allPlayers}
                  selectedId={selectedPlayer.id}
                  onSelect={(id, type) => {
                    setSelectedPlayerId(id, type);
                  }}
                  placeholder="다른 선수 검색 전환..."
                />
              </div>
            </div>
    </>
  );
}
