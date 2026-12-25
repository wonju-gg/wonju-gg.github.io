import { lazy, Suspense, useState } from 'react';
import {
  dangerPillClass,
  getLeagueGyms,
  getTopMatchups,
  getTotalGyms,
  useGymLeaders,
  type GymLeagueId
} from '../gymLeaders';

const GymLeadersModal = lazy(() => import('./GymLeadersModal'));

const LEAGUE_TABS: { id: GymLeagueId; label: string }[] = [
  { id: 'bukwon', label: '북원 (2부)' },
  { id: 'yeongseo', label: '영서 (3부)' }
];

export type GymLeadersHomeCardProps = {
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
};

/**
 * 랭킹 홈 TOP 4 아래 슬림 카드 — 👑 시즌 타이틀.
 * 북원/영서 전환 + 가장 치열한 매치업 4개 미리보기 + 전체 16개 타이틀 모달(GymLeadersModal).
 */
export default function GymLeadersHomeCard({ openPlayerProfile }: GymLeadersHomeCardProps) {
  const { data } = useGymLeaders();
  const [league, setLeague] = useState<GymLeagueId>('bukwon');
  const [modalOpen, setModalOpen] = useState(false);

  if (!data) return null;

  const season = data.meta?.season || '2026';
  const totalGyms = getTotalGyms(data);
  const gyms = getLeagueGyms(data, league);
  const matchups = getTopMatchups(gyms, 4);
  const leagueInfo = data.leagues?.[league];

  return (
    <section
      id="gym-leaders-home"
      aria-label="시즌 타이틀"
      className="relative overflow-hidden rounded-2xl border border-gold/25 bg-card p-3.5 sm:p-4"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -right-10 -top-16 h-32 w-32 rounded-full bg-gold/10 blur-2xl"
      />
      <div className="relative">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gold/30 bg-gold/10 text-base leading-none shadow-[0_0_14px_rgba(229,184,75,0.18)]">
            👑
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-black tracking-tight text-white sm:text-base">
              <span className="font-mono">{season}</span> 시즌 타이틀
            </h2>
            <p className="truncate text-[11px] leading-tight text-ink-3">
              북원·영서 {totalGyms}개 부문 현재 1위
            </p>
          </div>
        </div>

        {/* 리그 전환 */}
        <div
          role="tablist"
          aria-label="타이틀 리그 선택"
          className="mt-2.5 grid grid-cols-2 gap-1 rounded-xl border border-line/70 bg-card-2/70 p-1"
        >
          {LEAGUE_TABS.map((t) => {
            const active = league === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setLeague(t.id)}
                className={`h-10 rounded-lg text-xs font-extrabold whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-gradient-to-r from-[#F3DA96] via-[#E5B84B] to-[#C49637] text-slate-950 shadow-[0_0_12px_rgba(229,184,75,0.22)]'
                    : 'text-ink-2 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-3">
          <span className="font-extrabold text-gold-soft">{leagueInfo?.label || league}</span>
          <span>·</span>
          <span>가장 치열한 매치업 TOP 4</span>
        </p>

        {/* 상위 4개 매치업 미리보기 */}
        <ul className="mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {matchups.map((g) => (
            <li
              key={g.gymId}
              data-gym-id={g.gymId}
              className="min-w-0 rounded-xl border border-line/70 bg-card-2/60 px-2.5 py-2"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex min-w-0 items-center gap-1 text-[11.5px] font-extrabold text-gold-soft">
                  <span aria-hidden>{g.icon}</span>
                  <span className="truncate">{g.title}</span>
                </span>
                <span
                  className={`inline-flex h-[20px] shrink-0 items-center gap-1 rounded-md px-1.5 text-[10px] font-extrabold leading-none whitespace-nowrap ${dangerPillClass(
                    g.dangerLevel
                  )}`}
                >
                  {g.dangerLabel}
                  <span className="font-mono font-bold">{g.gapDisplay}</span>
                </span>
              </div>
              <div className="mt-1.5 flex min-w-0 items-center gap-1 text-[12px] leading-none">
                <button
                  type="button"
                  onClick={() => openPlayerProfile(g.champion.playerId, g.champion.playerType)}
                  aria-label={`${g.champion.name} 선수 도감 열기`}
                  className="flex min-w-0 flex-1 items-center gap-1 rounded-md py-0.5 text-left transition-colors hover:text-gold-soft"
                >
                  <span aria-hidden className="shrink-0 text-[11px]">
                    👑
                  </span>
                  <span className="truncate font-bold text-white">{g.champion.name}</span>
                  <span className="ml-auto shrink-0 font-mono font-bold tabular-nums text-gold-soft">
                    {g.champion.displayValue}
                  </span>
                </button>
                <span aria-hidden className="shrink-0 text-[10px] font-bold text-ink-3">
                  vs
                </span>
                <button
                  type="button"
                  onClick={() => openPlayerProfile(g.challenger.playerId, g.challenger.playerType)}
                  aria-label={`${g.challenger.name} 선수 도감 열기`}
                  className="flex min-w-0 flex-1 items-center gap-1 rounded-md py-0.5 text-left transition-colors hover:text-white"
                >
                  <span aria-hidden className="shrink-0 text-[11px]">
                    🥈
                  </span>
                  <span className="truncate text-slate-300">{g.challenger.name}</span>
                  <span className="ml-auto shrink-0 font-mono tabular-nums text-ink-3">
                    {g.challenger.displayValue}
                  </span>
                </button>
              </div>
            </li>
          ))}
        </ul>

        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="mt-2.5 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-gold/30 bg-gold/10 text-[13px] font-extrabold text-gold-soft transition-colors hover:bg-gold/15 focus-visible:outline focus-visible:outline-1 focus-visible:outline-gold"
        >
          전체 {totalGyms}개 타이틀 보기 <span aria-hidden>→</span>
        </button>
      </div>

      {modalOpen && (
        <Suspense fallback={null}>
          <GymLeadersModal
            open={modalOpen}
            data={data}
            initialLeague={league}
            onClose={() => setModalOpen(false)}
            onOpenPlayer={openPlayerProfile}
          />
        </Suspense>
      )}
    </section>
  );
}
