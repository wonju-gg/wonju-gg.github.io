import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useDialogA11y } from './Shared';
import {
  dangerPillClass,
  getLeagueGyms,
  getTotalGyms,
  type GymLeagueId,
  type GymLeadersData,
  type GymPlayer,
  type GymRecord
} from '../gymLeaders';

export type GymLeadersModalProps = {
  open: boolean;
  data: GymLeadersData | null;
  initialLeague?: GymLeagueId;
  onClose: () => void;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
};

const LEAGUE_TABS: { id: GymLeagueId; label: string }[] = [
  { id: 'bukwon', label: '북원 (2부)' },
  { id: 'yeongseo', label: '영서 (3부)' }
];

function PlayerSide({
  role,
  player,
  onOpenPlayer
}: {
  role: 'champion' | 'challenger';
  player: GymPlayer;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}) {
  const isChamp = role === 'champion';
  return (
    <button
      type="button"
      onClick={() => onOpenPlayer(player.playerId, player.playerType)}
      aria-label={`${player.name} 선수 도감 열기`}
      className={`group min-h-[104px] w-full min-w-0 rounded-xl border px-2 py-2.5 text-center transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-gold ${
        isChamp
          ? 'bg-gold/[0.08] border-gold/30 hover:bg-gold/[0.14]'
          : 'bg-canvas/60 border-line/80 hover:bg-white/[0.05]'
      }`}
    >
      <span
        className={`block text-[10px] font-extrabold tracking-tight ${
          isChamp ? 'text-gold-soft' : 'text-ink-3'
        }`}
      >
        {isChamp ? '👑 1위' : '2위'}
      </span>
      <span
        className={`mt-1 block text-[14px] font-black leading-tight break-words ${
          isChamp ? 'text-white group-hover:text-gold-soft' : 'text-slate-200 group-hover:text-white'
        }`}
      >
        {player.name}
      </span>
      <span className="mt-0.5 block truncate text-[10.5px] text-ink-3" title={player.team}>
        {player.team}
      </span>
      <span
        className={`mt-1.5 block font-mono text-lg font-black tabular-nums leading-none ${
          isChamp ? 'text-gold-soft' : 'text-slate-300'
        }`}
      >
        {player.displayValue}
      </span>
    </button>
  );
}

function GymCard({
  gym,
  leagueName,
  onOpenPlayer
}: {
  gym: GymRecord;
  leagueName: string;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}) {
  return (
    <article
      data-gym-id={gym.gymId}
      className={`relative overflow-hidden rounded-2xl border p-3 sm:p-3.5 ${
        gym.dangerLevel === 'tight'
          ? 'bg-card border-rose-400/25'
          : 'bg-card border-line/80'
      }`}
    >
      <header className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gold/25 bg-gold/10 text-base leading-none">
            {gym.icon}
          </span>
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-baseline gap-x-1.5 text-sm font-extrabold leading-tight text-white">
              <span>{gym.title}</span>
              <span className="text-[10.5px] font-medium text-ink-3">
                {leagueName} · {gym.statLabel || gym.statKey.toUpperCase()}
              </span>
            </h3>
            <p className="mt-0.5 text-[11px] leading-tight text-ink-2">
              {gym.historyLine}
            </p>
          </div>
        </div>
        <span
          className={`inline-flex h-[22px] shrink-0 items-center rounded-md px-2 text-[11px] font-extrabold leading-none whitespace-nowrap ${dangerPillClass(
            gym.dangerLevel
          )}`}
        >
          {gym.dangerLabel}
        </span>
      </header>

      <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-1.5">
        <PlayerSide role="champion" player={gym.champion} onOpenPlayer={onOpenPlayer} />
        <div className="flex flex-col items-center justify-center px-0.5">
          <span className="text-[10px] font-black tracking-wider text-ink-3">VS</span>
        </div>
        {gym.challenger ? (
          <PlayerSide role="challenger" player={gym.challenger} onOpenPlayer={onOpenPlayer} />
        ) : (
          <div
            data-testid="gym-no-challenger"
            className="flex min-h-[104px] w-full min-w-0 items-center justify-center rounded-xl border border-line/80 bg-canvas/60 px-2 py-2.5 text-center text-[11.5px] font-bold leading-tight text-ink-3"
          >
            {gym.isTie ? '공동 선두' : '단독 선두'}
            <br />
            2위 없음
          </div>
        )}
      </div>

      {gym.isTie && (
        <p className="mt-2 flex flex-wrap items-center gap-x-1 text-[11px] leading-tight text-gold-soft/90">
          <span className="font-bold">공동 1위</span>
          <span className="text-ink-2">{gym.coChampions.map((c) => c.name).join(' · ')}</span>
        </p>
      )}

      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-line/70 pt-2 text-[11px]">
        <span className="text-ink-3">{gym.challenger ? '1위 − 2위 격차' : '2위'}</span>
        <span className="font-mono text-xs font-black tabular-nums text-gold-soft">{gym.gapDisplay}</span>
      </div>
    </article>
  );
}

export default function GymLeadersModal({
  open,
  data,
  initialLeague = 'bukwon',
  onClose,
  onOpenPlayer
}: GymLeadersModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [league, setLeague] = useState<GymLeagueId>(initialLeague);

  useDialogA11y(open, onClose, panelRef);

  useEffect(() => {
    if (open) setLeague(initialLeague);
  }, [open, initialLeague]);

  if (!open || !data) return null;

  const season = data.meta?.season || '2026';
  const totalGyms = getTotalGyms(data);
  const gyms = getLeagueGyms(data, league);
  const leagueInfo = data.leagues?.[league];

  const handleOpenPlayer = (id: string, type?: 'BATTER' | 'PITCHER') => {
    onClose();
    onOpenPlayer(id, type);
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center overflow-y-auto overscroll-contain bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-5 wgg-fade-in"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        id="gym-leaders-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="gym-leaders-modal-title"
        tabIndex={-1}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-gold/20 bg-canvas shadow-2xl outline-none sm:rounded-2xl wgg-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="flex items-start justify-between gap-2 border-b border-line bg-gradient-to-b from-gold/[0.09] to-transparent px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gold/35 bg-gradient-to-br from-[#F3DA96]/25 via-[#E5B84B]/15 to-transparent text-xl leading-none shadow-[0_0_18px_rgba(229,184,75,0.2)]">
              👑
            </div>
            <div className="min-w-0">
              <h2
                id="gym-leaders-modal-title"
                className="truncate text-[16px] font-black tracking-tight text-white sm:text-lg"
              >
                {season} 시즌 타이틀
              </h2>
              <p className="mt-0.5 text-[11px] leading-tight text-ink-2">
                북원·영서 {totalGyms}개 부문 현재 1위
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="타이틀 닫기"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-2 transition-colors hover:bg-white/[0.07] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 리그 전환 탭 */}
        <div className="border-b border-line px-4 py-2.5 sm:px-5">
          <div
            role="tablist"
            aria-label="타이틀 리그 선택"
            className="grid grid-cols-2 gap-1 rounded-xl border border-line/70 bg-card-2/70 p-1"
          >
            {LEAGUE_TABS.map((t) => {
              const active = league === t.id;
              const count = getLeagueGyms(data, t.id).length;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setLeague(t.id)}
                  className={`h-11 rounded-lg text-[13px] font-extrabold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-gradient-to-r from-[#F3DA96] via-[#E5B84B] to-[#C49637] text-slate-950 shadow-[0_0_14px_rgba(229,184,75,0.25)]'
                      : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {t.label}
                  <span className={`ml-1 font-mono text-[11px] ${active ? 'text-slate-900/70' : 'text-ink-3'}`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 16개 타이틀 보드 */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3.5 sm:px-5">
          <p className="mb-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-ink-2">
            <span className="font-extrabold text-gold-soft">{leagueInfo?.label || league}</span>
            <span className="text-ink-3">·</span>
            <span>{gyms.length}개 타이틀</span>
            <span className="text-ink-3">·</span>
            <span className="text-ink-3">이름을 누르면 선수 도감으로 이동합니다</span>
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {gyms.map((g) => (
              <GymCard
                key={g.gymId}
                gym={g}
                leagueName={leagueInfo?.name || ''}
                onOpenPlayer={handleOpenPlayer}
              />
            ))}
          </div>
          <p className="mt-4 border-t border-line/70 pt-3 text-[11px] leading-relaxed text-ink-3">
            {data.meta?.rulesNote}
          </p>
          {data.meta?.previousSeasonBasisLabel && (
            <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
              한 줄 비교 = {data.meta.previousSeasonBasisLabel} · 격차가 작을수록{' '}
              <span className="font-bold text-rose-300">초접전</span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
