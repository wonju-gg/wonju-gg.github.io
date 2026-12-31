import { useState } from 'react';
import { AccordionSection } from './AccordionSection';
import { formatBasisDate } from '../basis';
import { isSeason2027Released } from '../releaseGate';
import {
  MONTHLY_MVP_LEAGUE_ORDER,
  MONTHLY_MVP_MIN_SEASON,
  batterMvpDetail,
  getLatestMonthlyMvpMonth,
  getMonthlyMvpCriteriaRules,
  monthlyMvpLeagueCriteriaLine,
  monthlyMvpSummaryText,
  pitcherMvpDetail,
  useMonthlyMvp,
  type MonthlyMvpLeague,
  type MonthlyMvpMonth,
  type MonthlyMvpPlayer
} from '../monthlyMvp';

export type MonthlyMvpCardProps = {
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  /** 데이터 기준일 (meta.json lastUpdated) — 대기/실데이터 모두 카드 하단에 `기준일 YYYY. MM. DD.` 1줄 */
  basisDate?: string | null;
};

/** 한 리그의 MVP 1명 행 — 선수 이름을 누르면 프로필로 이동한다. */
function MvpPlayerRow({
  label,
  player,
  detail,
  onOpenPlayer
}: {
  label: string;
  player: MonthlyMvpPlayer | null;
  detail: (p: MonthlyMvpPlayer) => string;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}) {
  if (!player) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-line/60 bg-canvas/70 px-2.5 py-2">
        <span className="text-[11px] font-extrabold text-ink-3">{label}</span>
        <span className="text-xs font-semibold text-ink-3">자격자 없음</span>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-line/60 bg-canvas/70 px-2.5 py-1.5">
      <div className="min-w-0">
        <p className="text-[11px] font-extrabold leading-none text-ink-3">{label}</p>
        <button
          type="button"
          data-testid="monthly-mvp-player"
          onClick={() => onOpenPlayer(player.playerId, player.playerType)}
          aria-label={`${player.name} 선수 프로필 열기`}
          className="mt-1 flex min-w-0 max-w-full items-center gap-1.5 rounded-md text-left transition-colors hover:text-gold-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
        >
          <span className="truncate text-[13px] font-extrabold text-white">{player.name}</span>
          <span className="truncate text-[11px] font-semibold text-ink-3">{player.team}</span>
        </button>
        <p className="mt-0.5 truncate text-[11px] text-ink-2 tabular-nums">{detail(player)}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="font-mono text-base font-extrabold leading-none tabular-nums text-gold-soft">
          {player.displayValue}
        </p>
        <p className="mt-1 text-[11px] font-bold leading-none text-ink-3">
          {player.playerType === 'BATTER' ? 'OPS' : 'ERA(7이닝)'}
        </p>
      </div>
    </div>
  );
}

/** 한 리그(북원 / 영서) 카드 — 타자 MVP + 투수 MVP. */
function LeagueMvpCard({
  league,
  onOpenPlayer
}: {
  league: MonthlyMvpLeague;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}) {
  return (
    <div className="min-w-0 space-y-1.5 rounded-xl border border-line/70 bg-card-2/60 p-2.5">
      <div className="min-w-0">
        <p className="text-[11px] font-extrabold text-gold-soft">{league.label}</p>
        <p
          data-testid="monthly-mvp-applied-criteria"
          className="mt-0.5 text-[11px] font-semibold leading-snug text-ink-3 tabular-nums"
        >
          {monthlyMvpLeagueCriteriaLine(league)}
        </p>
      </div>
      <MvpPlayerRow
        label="타자 MVP"
        player={league.batter}
        detail={batterMvpDetail}
        onOpenPlayer={onOpenPlayer}
      />
      <MvpPlayerRow
        label="투수 MVP"
        player={league.pitcher}
        detail={pitcherMvpDetail}
        onOpenPlayer={onOpenPlayer}
      />
    </div>
  );
}

/**
 * 🏅 2027+ 월간 MVP — 랭킹 홈 `시즌 타이틀` 바로 아래 접이식 스트립 1줄 (2026-12-26).
 *
 * · 2027년 3월 개막 전 (`months: []`): "2027년 3월 개막부터 자동 선정 (북원·영서 타자/투수)" 대기 상태.
 *   펼치면 선정 기준 2줄만 보여준다 (가짜·임시 데이터 0건).
 * · 2027 실데이터가 들어오면: 최신 월 카드(북원·영서 타자/투수 MVP) + 이전 월 선택 +
 *   선수 이름 탭 시 프로필 이동.
 * · 데이터: `public/data/games/monthly_mvp.json` (scripts/build_monthly_mvp.py) — 지연 로드 1회.
 */
function MonthlyMvpCardInner({ openPlayerProfile, basisDate }: MonthlyMvpCardProps) {
  const { data } = useMonthlyMvp();
  const [open, setOpen] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);

  const minSeason = data?.minSeason ?? MONTHLY_MVP_MIN_SEASON;
  const months = data?.months ?? [];
  const latest = getLatestMonthlyMvpMonth(data);
  const active: MonthlyMvpMonth | null =
    (selectedMonth ? months.find((m) => m.month === selectedMonth) : null) ?? latest;
  const criteriaRules = getMonthlyMvpCriteriaRules(data);
  const waiting = !active || months.length === 0;
  const basisText = formatBasisDate(basisDate);

  const activeCount = active
    ? MONTHLY_MVP_LEAGUE_ORDER.reduce((n, id) => {
        const lg = active.leagues?.[id];
        return n + (lg?.batter ? 1 : 0) + (lg?.pitcher ? 1 : 0);
      }, 0)
    : 0;

  // 접힌 헤더 표기: 개막 전에는 미래 연도처럼 보이지 않게 `월간 MVP (2027년 3월 개막 예정)`으로 명확히
  const waitingTitle = (
    <>
      월간 MVP{' '}
      <span className="text-[12.5px] sm:text-sm font-semibold text-ink-2">
        ({minSeason}년 3월 개막 예정)
      </span>
    </>
  );

  return (
    <AccordionSection
      id="monthly-mvp-home"
      ariaLabel={waiting ? `월간 MVP (${minSeason}년 3월 개막 예정)` : `${minSeason} 월간 MVP`}
      testId="monthly-mvp-card"
      title={
        waiting ? (
          waitingTitle
        ) : (
          <>
            <span className="font-mono">{minSeason}</span> 월간 MVP
          </>
        )
      }
      icon={
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gold/30 bg-gold/10 text-base leading-none shadow-[0_0_14px_rgba(229,184,75,0.18)]">
          🏅
        </span>
      }
      summary={
        waiting ? (
          <>
            <span className="sm:hidden">개막 후 매월 자동 선정 (북원·영서)</span>
            <span className="hidden sm:inline">개막 후 매월 자동 선정 (북원·영서 타자/투수)</span>
          </>
        ) : (
          <>
            <span className="sm:hidden">
              {active!.label} MVP · {activeCount}명 선정
            </span>
            <span className="hidden sm:inline">{monthlyMvpSummaryText(active!)}</span>
          </>
        )
      }
      open={open}
      onOpenChange={setOpen}
      bodyClassName="px-3.5 sm:px-4 pt-3 pb-3.5 space-y-2.5"
    >
      {waiting ? (
        <div className="space-y-2" data-testid="monthly-mvp-waiting">
          <p className="text-xs font-extrabold text-ink-3">선정 기준</p>
          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {criteriaRules.map((rule) => (
              <li
                key={`${rule.playerType || ''}-${rule.title || rule.detail}`}
                className="min-w-0 rounded-xl border border-line/70 bg-card-2/60 px-3 py-2"
              >
                <p className="text-[13px] font-extrabold text-white">{rule.title}</p>
                {rule.detail && (
                  <p className="mt-0.5 text-xs font-semibold text-ink-2">{rule.detail}</p>
                )}
              </li>
            ))}
          </ul>
          <p className="text-[11px] leading-relaxed text-ink-3">
            예: 팀당 평균 3.0G → 타자 8타석+ · 투수 5.0이닝+ · {minSeason}년 3월 개막 후 매월 자동 집계
            (몰수/기권 경기 제외)
          </p>
          <p data-testid="monthly-mvp-basis" className="text-[11px] leading-snug text-ink-3">
            기준일 {basisText ?? '—'}
          </p>
        </div>
      ) : (
        <>
          {months.length > 1 && (
            <div
              role="tablist"
              aria-label="월간 MVP 월 선택"
              className="flex flex-wrap gap-1.5"
            >
              {months.map((m) => {
                const isActive = m.month === active!.month;
                return (
                  <button
                    key={m.month}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`monthly-mvp-month-${m.month}`}
                    onClick={() => setSelectedMonth(m.month)}
                    className={`h-9 rounded-lg px-3 text-xs font-extrabold whitespace-nowrap transition-colors ${
                      isActive
                        ? 'bg-gradient-to-r from-[#F3DA96] via-[#E5B84B] to-[#C49637] text-slate-950 shadow-[0_0_12px_rgba(229,184,75,0.22)]'
                        : 'border border-line/70 bg-card-2/70 text-ink-2 hover:text-white'
                    }`}
                  >
                    {m.monthNumber}월
                  </button>
                );
              })}
            </div>
          )}

          <p className="flex items-center gap-1.5 text-[11px] text-ink-3">
            <span className="font-extrabold text-gold-soft">{active!.label}</span>
            <span>·</span>
            <span>북원·영서 타자/투수 MVP</span>
          </p>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {MONTHLY_MVP_LEAGUE_ORDER.map((leagueId) => {
              const league = active!.leagues?.[leagueId];
              if (!league) return null;
              return (
                <LeagueMvpCard
                  key={leagueId}
                  league={league}
                  onOpenPlayer={openPlayerProfile}
                />
              );
            })}
          </div>

          <p className="text-[11px] leading-relaxed text-ink-3">
            선정 기준: {criteriaRules.map((r) => r.title).filter(Boolean).join(' / ')} · 몰수/기권 경기 제외
          </p>
          <p data-testid="monthly-mvp-basis" className="text-[11px] leading-snug text-ink-3">
            기준일 {basisText ?? '—'}
          </p>
        </>
      )}
    </AccordionSection>
  );
}

/**
 * 🏅 2027+ 월간 MVP — 오픈 게이트 래퍼.
 * 2027-03-02 00:00 KST 이전에는 `null` 을 반환해 카드·데이터 요청 모두 0건이다.
 */
export default function MonthlyMvpCard(props: MonthlyMvpCardProps) {
  if (!isSeason2027Released()) return null;
  return <MonthlyMvpCardInner {...props} />;
}
