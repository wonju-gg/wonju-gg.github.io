import { useEffect, useState } from 'react';
import { ArrowLeft, Camera, Check, Link2, MoreHorizontal, Search, Swords } from 'lucide-react';
import type { GeneratedShareCard } from '../../shareCard';
import { computeArchetype, formatRate } from '../../domain';
import { PlayerSearchSelect, TeamBadge } from '../Shared';
import type { ProfileRivalInfo } from './ProfileHeroCard';

export type ProfileToolbarProps = {
  allPlayers: any[];
  selectedPlayer: any;
  profileData: any;
  profileType: 'BATTER' | 'PITCHER';
  setProfileType: (t: 'BATTER' | 'PITCHER') => void;
  hasBatterProfile: boolean;
  hasPitcherProfile: boolean;
  profilePeriod: string;
  /** 선택 기간(시즌)의 주 소속 기록 — 공유 카드의 소속팀·리그를 그 시즌 기준으로 표시 */
  periodRecord?: { team?: string; league?: string } | null;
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
  /** 라이벌 자동 추천 — 있으면 1:1 비교 버튼이 라이벌 비교를 겸한다 */
  rivalInfo?: ProfileRivalInfo | null;
  onOpenRival?: (rivalId: string) => void;
  /** 이전 소속 팀 — 히어로 업적 줄에서 더보기 메뉴로 이동 */
  otherTeams?: string[];
  openTeamView?: (team: string, year?: string) => void;
};

/**
 * 도감 상단 액션 툴바 (2026-12-26 슬림화):
 *  · 핵심 1줄 — [1:1 비교] [내 카드 저장] [더보기 ▾]
 *  · 나머지(랭킹 목록 · 도감 검색 · 타자/투수 기록 전환 · 2026 결산 보기 · 링크 복사 · 선수 검색)는
 *    `더보기` 토글로 접어 모바일·PC 모두 첫 화면을 차지하지 않게 한다.
 */
export function ProfileToolbar({
  allPlayers,
  selectedPlayer,
  profileData,
  profileType,
  setProfileType,
  hasBatterProfile,
  hasPitcherProfile,
  profilePeriod,
  periodRecord = null,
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
  openCompareWithPlayer,
  rivalInfo = null,
  onOpenRival,
  otherTeams = [],
  openTeamView
}: ProfileToolbarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  // 다른 선수로 이동하면 접힌 상태로 시작
  useEffect(() => {
    setMoreOpen(false);
  }, [selectedPlayer.id]);

  const moreId = 'profile-toolbar-more';
  // 공유 카드 소속팀·리그 — 선택 기간(시즌)이 있으면 그 시즌 주 소속 기록 기준, 아니면 최신 시즌 기록
  const cardRecord = periodRecord || selectedPlayer.seasons?.[0] || null;

  return (
    <div className="space-y-2">
      {/* 핵심 1줄 — 라이벌/1:1 비교 · 내 카드 저장 · 더보기 */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid={rivalInfo?.rival && onOpenRival ? 'profile-rival-button' : undefined}
          aria-label={
            rivalInfo?.rival && onOpenRival
              ? `라이벌 비교: ${rivalInfo.rival.name} 선수와 1:1 비교 열기`
              : undefined
          }
          onClick={() =>
            rivalInfo?.rival && onOpenRival
              ? onOpenRival(rivalInfo.rival.id)
              : openCompareWithPlayer(selectedPlayer)
          }
          className="inline-flex flex-1 items-center justify-center gap-1.5 h-12 min-w-0 px-3 sm:px-5 rounded-xl bg-transparent hover:bg-gold/10 border border-gold/60 text-sm font-bold text-gold-soft transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
        >
          <Swords className="w-4 h-4 shrink-0" aria-hidden="true" />
          {rivalInfo?.rival && onOpenRival
            ? `라이벌 비교: ${rivalInfo.rival.name} →`
            : '1:1 비교'}
        </button>
        <button
          type="button"
          onClick={async () => {
            const { renderProfileShareCard } = await import('../../shareCard');
            const s = profileData.activeStats;
            const arch = computeArchetype(selectedPlayer.type, s);
            const card = renderProfileShareCard({
              name: selectedPlayer.name,
              backNumber: selectedPlayer.backNumber,
              type: selectedPlayer.type,
              periodLabel: profilePeriod === 'ALL' ? '원주 리그 통산' : `${profilePeriod} 시즌`,
              scopeLabel: profilePeriod === 'ALL' ? '원주 리그 통산 (정규리그 기준)' : `${profilePeriod} 시즌 (정규리그 기준)`,
              team: cardRecord?.team || '소속 미상',
              league: cardRecord?.league || '원주 리그',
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
                      { label: `평균자책(${eraBasis}이닝)`, value: s.eraSafe != null ? s.eraSafe.toFixed(2) : '—' },
                      { label: 'WHIP', value: s.whipSafe != null ? s.whipSafe.toFixed(2) : '—' },
                      { label: '소화 이닝', value: `${s.ipDisplay}이닝` },
                      { label: '탈삼진 / 승', value: `${s.so}K·${s.w}승` }
                    ]
            });
            if (card) onPreviewCard(card);
          }}
          className="inline-flex flex-1 items-center justify-center gap-1.5 h-12 min-w-0 px-3 sm:px-5 rounded-xl bg-gold hover:bg-gold-soft border border-gold text-sm font-extrabold text-slate-950 transition-colors whitespace-nowrap"
        >
          <Camera className="w-4 h-4 shrink-0" aria-hidden="true" />
          내 카드 저장
        </button>
        <button
          type="button"
          data-testid="profile-toolbar-more-toggle"
          aria-expanded={moreOpen}
          aria-controls={moreId}
          aria-label="더보기"
          title="더보기"
          onClick={() => setMoreOpen((v) => !v)}
          className="inline-flex shrink-0 items-center justify-center w-12 h-12 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-line text-ink-2 hover:text-white transition-colors"
        >
          <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      {/* 더보기 — 나머지 액션은 필요할 때만 펼친다 */}
      {moreOpen && (
        <div
          id={moreId}
          data-testid="profile-toolbar-more"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-line/70 bg-card-2/40 p-2"
        >
          <button
            type="button"
            onClick={() => setActiveView('leaderboard')}
            className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-line text-sm font-semibold text-slate-200 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            랭킹 목록
          </button>
          <button
            type="button"
            onClick={() => setSelectedPlayerId('')}
            className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-line text-sm font-semibold text-ink-2 hover:text-white transition-colors"
          >
            <Search className="w-3.5 h-3.5" />
            도감 검색
          </button>
          {hasBatterProfile && hasPitcherProfile && (
            <div className="inline-flex bg-card-2/70 border border-line/70 p-1 rounded-xl">
              {(['BATTER', 'PITCHER'] as const).map((role) => (
                <button
                  key={role}
                  type="button"
                  onClick={() => setProfileType(role)}
                  className={`h-9 px-3 rounded-lg text-xs font-semibold transition-colors ${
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
              className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-gold/15 hover:bg-gold/25 border border-gold/40 text-sm font-bold text-gold-soft transition-colors"
            >
              <span className="text-sm leading-none" aria-hidden="true">🎁</span>
              <span>2026 결산 보기</span>
            </button>
          )}
          <button
            type="button"
            onClick={onCopy}
            className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-line text-sm font-semibold text-slate-200 transition-colors"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Link2 className="w-3.5 h-3.5 text-brand-soft" />}
            {copied ? '복사됨!' : '링크 복사'}
          </button>
          {otherTeams.length > 0 && openTeamView && (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-ink-3">이전 {otherTeams.length}팀</span>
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
      )}
    </div>
  );
}
