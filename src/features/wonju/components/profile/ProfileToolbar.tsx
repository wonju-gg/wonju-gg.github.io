import { ArrowLeft, Check, Link2, Search, Swords } from 'lucide-react';
import { PlayerSearchSelect, TeamBadge } from '../Shared';

export type ProfileToolbarProps = {
  allPlayers: any[];
  selectedPlayer: any;
  profileType: 'BATTER' | 'PITCHER';
  setProfileType: (t: 'BATTER' | 'PITCHER') => void;
  hasBatterProfile: boolean;
  hasPitcherProfile: boolean;
  hasWrapped: boolean;
  copied: boolean;
  onCopy: () => void;
  onOpenWrapped: () => void;
  setActiveView: (v: 'leaderboard' | 'records' | 'team' | 'profile' | 'compare') => void;
  setSelectedPlayerId: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  openCompareWithPlayer: (p: any) => void;
  /** 이전 소속 팀 — 히어로 업적 줄에서 빠지고 이 더보기 메뉴로 모였다 */
  otherTeams?: string[];
  openTeamView?: (team: string, year?: string) => void;
};

/**
 * 프로필 `···` 더보기 메뉴 (2026-12-31 1차 재배치)
 *  · 히어로 우상단 `···` 버튼이 이 패널을 여닫는다 (ProfileHeroCard moreMenu).
 *  · 카드 저장 버튼은 없앴다. 1:1 비교·이전 팀·랭킹 목록·도감 검색·타자/투수 기록 전환·
 *    2026 결산 보기·링크 복사·다른 선수 검색을 이 안에 모은다.
 */
export function ProfileToolbar({
  allPlayers,
  selectedPlayer,
  profileType,
  setProfileType,
  hasBatterProfile,
  hasPitcherProfile,
  hasWrapped,
  copied,
  onCopy,
  onOpenWrapped,
  setActiveView,
  setSelectedPlayerId,
  openCompareWithPlayer,
  otherTeams = [],
  openTeamView
}: ProfileToolbarProps) {
  return (
    <div
      id="profile-toolbar-more"
      data-testid="profile-toolbar-more"
      className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-line/70 bg-card-2/50 p-2"
    >
      <button
        type="button"
        onClick={() => openCompareWithPlayer(selectedPlayer)}
        className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-line text-sm font-semibold text-slate-100 transition-colors whitespace-nowrap"
      >
        <Swords className="w-3.5 h-3.5 text-gold shrink-0" aria-hidden="true" />
        1:1 비교
      </button>
      <button
        type="button"
        onClick={() => setActiveView('leaderboard')}
        className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-line text-sm font-semibold text-slate-200 transition-colors whitespace-nowrap"
      >
        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
        랭킹 목록
      </button>
      <button
        type="button"
        onClick={() => setSelectedPlayerId('')}
        className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-line text-sm font-semibold text-ink-2 hover:text-white transition-colors whitespace-nowrap"
      >
        <Search className="w-3.5 h-3.5" aria-hidden="true" />
        도감 검색
      </button>
      {hasBatterProfile && hasPitcherProfile && (
        <div className="inline-flex bg-card-2/70 border border-line/70 p-1 rounded-xl">
          {(['BATTER', 'PITCHER'] as const).map((role) => (
            <button
              key={role}
              type="button"
              onClick={() => setProfileType(role)}
              className={`h-9 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                (selectedPlayer.type || profileType) === role
                  ? 'bg-slate-100 text-slate-900 shadow-sm'
                  : 'text-ink-2 hover:text-white'
              }`}
            >
              {role === 'BATTER' ? '타자 기록' : '투수 기록'}
            </button>
          ))}
        </div>
      )}
      {hasWrapped && (
        <button
          type="button"
          onClick={onOpenWrapped}
          className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-gold/15 hover:bg-gold/25 border border-gold/40 text-sm font-bold text-gold-soft transition-colors whitespace-nowrap"
        >
          <span className="text-sm leading-none" aria-hidden="true">🎁</span>
          <span>2026 결산 보기</span>
        </button>
      )}
      <button
        type="button"
        onClick={onCopy}
        className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-line text-sm font-semibold text-slate-200 transition-colors whitespace-nowrap"
      >
        {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" /> : <Link2 className="w-3.5 h-3.5 text-brand-soft" aria-hidden="true" />}
        {copied ? '복사됨!' : '링크 복사'}
      </button>
      {otherTeams.length > 0 && openTeamView && (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-ink-3 whitespace-nowrap">이전 {otherTeams.length}팀</span>
          {otherTeams.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => openTeamView(t)}
              className="inline-flex items-center hover:opacity-85 transition-opacity"
              title={`${t} 팀 전력·로스터 보기`}
            >
              <TeamBadge team={t} />
            </button>
          ))}
        </span>
      )}
      <div className="w-full sm:ml-auto sm:w-72">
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
  );
}
