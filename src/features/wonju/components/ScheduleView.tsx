import { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CalendarPlus,
  ExternalLink,
  MapPin,
  Star
} from 'lucide-react';
import {
  DEMO_SCHEDULE,
  DEMO_SCHEDULE_GAMES,
  SCHEDULE_LEAGUE_META,
  SCHEDULE_LEAGUE_TABS,
  SCHEDULE_SOURCE_URL,
  SCHEDULE_STATUS_LABEL,
  collectScheduleTeams,
  downloadScheduleIcs,
  formatScheduleDateKo,
  groupScheduleGames,
  loadMyTeam,
  pickNextGame,
  saveMyTeam,
  stadiumLabel,
  stadiumMapUrl,
  type ScheduleGame,
  type ScheduleLeague,
  type ScheduleLeagueTab,
  type ScheduleUpcomingData
} from '../schedule';
import { getScheduleUpcoming } from '../dataClient';
import { PageHero, Pill } from './Chrome';
import { CustomSelectSheet } from './CustomSelectSheet';

// ============================================================================
// 2027 경기일정 — A안(하단 내비 5칸 유지 · 홈/헤더에서 진입하는 독립 화면)
//   · 리그 탭 [전체 | 북원(2부) | 영서(3부)]
//   · 내 팀 고정(localStorage) → '내 팀 다음 경기' 하이라이트 카드
//   · 구장은 태장 1~4구장만 (탭 → 네이버지도 '태장야구장 N구장 원주' 검색)
//   · 경기별 캘린더 추가(.ics · 60분 전 알림)
//   · 미리보기 모드(?view=schedule&demo=1)는 실제 2027 일정이 아닌 예시
// ============================================================================

function LeagueBadge({ league }: { league: ScheduleLeague }) {
  const meta = SCHEDULE_LEAGUE_META[league];
  const cls =
    league === 'bukwon'
      ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-400/30'
      : 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-400/30';
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-extrabold leading-none whitespace-nowrap ${cls}`}>
      {meta.badge} · {meta.full}
    </span>
  );
}

function StatusBadge({ game }: { game: ScheduleGame }) {
  if (game.status === 'scheduled') return null;
  const cls =
    game.status === 'canceled'
      ? 'bg-rose-500/15 text-rose-200 ring-1 ring-rose-400/30'
      : 'bg-white/[0.06] text-ink-2 ring-1 ring-white/10';
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-extrabold leading-none whitespace-nowrap ${cls}`}>
      {SCHEDULE_STATUS_LABEL[game.status]}
    </span>
  );
}

function StadiumLink({ stadium }: { stadium: string }) {
  return (
    <a
      href={stadiumMapUrl(stadium)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${stadiumLabel(stadium)} 네이버지도에서 길찾기`}
      data-testid="schedule-stadium-link"
      className="inline-flex items-center gap-1 h-10 px-2.5 rounded-xl bg-card-2 border border-line/70 hover:border-gold/50 text-xs font-bold text-slate-100 transition-colors whitespace-nowrap"
    >
      <MapPin className="w-3.5 h-3.5 text-gold-soft shrink-0" aria-hidden="true" />
      {stadiumLabel(stadium)}
      <ExternalLink className="w-3 h-3 text-ink-3 shrink-0" aria-hidden="true" />
    </a>
  );
}

function IcsButton({ game }: { game: ScheduleGame }) {
  return (
    <button
      type="button"
      onClick={() => downloadScheduleIcs(game)}
      aria-label={`${game.home} vs ${game.away} 캘린더 추가 (.ics)`}
      data-testid="schedule-ics-button"
      className="inline-flex items-center gap-1 h-10 px-2.5 rounded-xl bg-gold/15 border border-gold/30 hover:bg-gold/25 text-xs font-bold text-gold-soft transition-colors whitespace-nowrap"
    >
      <CalendarPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      캘린더 추가 (.ics)
    </button>
  );
}

function GameCard({ game, myTeam }: { game: ScheduleGame; myTeam: string }) {
  const mineHome = Boolean(myTeam) && game.home === myTeam;
  const mineAway = Boolean(myTeam) && game.away === myTeam;
  const isMine = mineHome || mineAway;
  const muted = game.status === 'canceled';

  return (
    <article
      data-testid="schedule-game-card"
      data-game-id={game.id}
      data-stadium={game.stadium}
      className={`rounded-2xl border p-3.5 sm:p-4 space-y-2.5 transition-colors ${
        isMine
          ? 'border-gold/40 bg-[rgba(229,184,75,0.06)]'
          : 'border-line/70 bg-card'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          <LeagueBadge league={game.league} />
          <span className="text-sm font-extrabold text-white tabular-nums whitespace-nowrap">{game.time}</span>
          <StatusBadge game={game} />
          {isMine && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-gold/15 text-[11px] font-extrabold text-gold leading-none whitespace-nowrap">
              <Star className="w-2.5 h-2.5 fill-gold text-gold" aria-hidden="true" />
              내 팀
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`min-w-0 flex-1 text-right text-sm sm:text-[15px] font-extrabold truncate ${
            mineHome ? 'text-gold-soft' : 'text-white'
          } ${muted ? 'line-through opacity-70' : ''}`}
        >
          {game.home}
        </span>
        <span className="shrink-0 text-[11px] font-bold text-ink-3 px-1">vs</span>
        <span
          className={`min-w-0 flex-1 text-left text-sm sm:text-[15px] font-extrabold truncate ${
            mineAway ? 'text-gold-soft' : 'text-white'
          } ${muted ? 'line-through opacity-70' : ''}`}
        >
          {game.away}
        </span>
      </div>

      {game.note && <p className="text-[11px] text-amber-200 leading-snug">{game.note}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <StadiumLink stadium={game.stadium} />
        <IcsButton game={game} />
      </div>
    </article>
  );
}

export default function ScheduleView({
  demo,
  onChangeDemo
}: {
  demo: boolean;
  onChangeDemo: (demo: boolean) => void;
}) {
  const [data, setData] = useState<ScheduleUpcomingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [leagueTab, setLeagueTab] = useState<ScheduleLeagueTab>('all');
  const [myTeam, setMyTeam] = useState<string>(() => loadMyTeam());

  useEffect(() => {
    let alive = true;
    getScheduleUpcoming()
      .then((d) => {
        if (!alive) return;
        setData(d);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setData(null);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const games = useMemo<ScheduleGame[]>(
    () => (demo ? DEMO_SCHEDULE_GAMES : data?.games ?? []),
    [demo, data]
  );
  const teams = useMemo(() => collectScheduleTeams(games), [games]);
  const teamOptions = useMemo(
    () => [{ value: '', label: '선택 안 함' }, ...teams],
    [teams]
  );
  const groups = useMemo(() => groupScheduleGames(games, leagueTab), [games, leagueTab]);
  const nextGame = useMemo(() => pickNextGame(games, myTeam), [games, myTeam]);
  const isEmpty = !loading && !demo && games.length === 0;

  const handleSelectTeam = (value: string) => {
    setMyTeam(value);
    saveMyTeam(value);
  };

  const clearMyTeam = () => {
    setMyTeam('');
    saveMyTeam('');
  };

  const updatedLabel = useMemo(() => {
    if (!data?.updatedAt) return null;
    const t = Date.parse(data.updatedAt);
    if (!Number.isFinite(t)) return null;
    const kst = new Date(t + 9 * 60 * 60 * 1000);
    return `${kst.getUTCFullYear()}. ${String(kst.getUTCMonth() + 1).padStart(2, '0')}. ${String(
      kst.getUTCDate()
    ).padStart(2, '0')}.`;
  }, [data]);

  return (
    <>
      <PageHero
        title="2027 경기일정"
        subtitle="북원리그(2부) · 영서리그(3부) 주말 경기 일정을 한눈에 확인하세요. 경기장은 태장 1~4구장이며, 구장을 누르면 지도 길찾기로 연결됩니다."
      >
        <Pill tone="brand">2027 시즌</Pill>
        <Pill>태장 1~4구장</Pill>
      </PageHero>

      <main
        className="flex-1 max-w-[1240px] w-full mx-auto px-3 py-4 sm:px-4 sm:py-6 space-y-4"
        data-testid="schedule-view"
      >
        {/* 미리보기 모드 배너 */}
        {demo && (
          <div
            role="status"
            data-testid="schedule-demo-banner"
            className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 rounded-2xl border border-amber-400/50 bg-amber-400/[0.10] px-3.5 py-3"
          >
            <span className="self-start sm:self-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gradient-to-r from-[#F3DA96] via-[#E5B84B] to-[#C49637] text-slate-950 text-xs font-extrabold whitespace-nowrap shadow-[0_0_14px_rgba(229,184,75,0.22)]">
              예시 일정 미리보기 (실제 2027 일정 아님)
            </span>
            <p className="flex-1 text-xs text-amber-100 leading-snug">
              아래 일정은 화면 확인용 <strong className="font-bold text-amber-50">예시</strong>입니다. 실제 2027 일정이 게임원에 공지되면 자동으로 교체됩니다.
            </p>
            <button
              type="button"
              onClick={() => onChangeDemo(false)}
              data-testid="schedule-demo-exit"
              className="self-start sm:self-auto inline-flex items-center justify-center h-10 px-3 rounded-xl bg-white/[0.06] border border-line hover:bg-white/[0.12] text-xs font-bold text-slate-100 whitespace-nowrap transition-colors shrink-0"
            >
              대기 화면으로 돌아가기
            </button>
          </div>
        )}

        {loading && !demo ? (
          <section className="bg-card border border-line/70 rounded-2xl px-4 py-10 text-center">
            <p className="text-sm text-ink-2" role="status">2027 경기일정을 불러오는 중...</p>
          </section>
        ) : isEmpty ? (
          /* 일반 접속 · 일정 데이터 없음 → 깔끔한 대기 화면 (가짜 일정 노출 0) */
          <section
            data-testid="schedule-empty"
            className="bg-card border border-line/70 rounded-2xl px-4 py-10 sm:py-14 text-center space-y-3"
          >
            <div className="mx-auto w-12 h-12 rounded-2xl bg-gold/10 border border-gold/30 flex items-center justify-center">
              <CalendarDays className="w-6 h-6 text-gold-soft" aria-hidden="true" />
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
              2027 시즌 일정 공지 대기 중
            </h2>
            <p className="text-xs sm:text-sm text-ink-2 max-w-md mx-auto leading-relaxed">
              게임원에 2027 공식 경기일정이 올라오면 매주 월요일 아침 자동으로 업데이트됩니다. 일정이 등록되기 전까지는 이 화면에 실제 경기가 표시되지 않습니다.
            </p>
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => onChangeDemo(true)}
                data-testid="schedule-demo-cta"
                className="inline-flex items-center justify-center h-11 px-5 rounded-xl bg-gold hover:brightness-105 text-sm font-extrabold text-slate-950 shadow-[0_2px_14px_rgba(229,184,75,0.25)] transition-colors whitespace-nowrap"
              >
                임시 데이터로 UI 미리보기 →
              </button>
              <a
                href={SCHEDULE_SOURCE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 h-11 px-4 rounded-xl bg-white/[0.05] border border-line hover:bg-white/[0.1] text-xs font-bold text-slate-200 transition-colors whitespace-nowrap"
              >
                게임원 리그 페이지
                <ExternalLink className="w-3.5 h-3.5 text-ink-3" aria-hidden="true" />
              </a>
            </div>
            <p className="text-[11px] text-ink-3 pt-1">
              미리보기는 예시 팀·예시 일정으로 화면만 확인하는 모드이며 실제 2027 일정이 아닙니다.
            </p>
          </section>
        ) : (
          <>
            {/* 리그 탭 + 내 팀 고정 */}
            <section className="bg-card border border-line/70 rounded-2xl p-3 sm:p-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div
                  role="tablist"
                  aria-label="리그 선택"
                  className="grid grid-cols-3 gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl flex-1"
                >
                  {SCHEDULE_LEAGUE_TABS.map((t) => {
                    const active = leagueTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`schedule-tab-${t.id}`}
                        onClick={() => setLeagueTab(t.id)}
                        className={`h-11 sm:h-10 px-2 rounded-lg text-sm font-extrabold whitespace-nowrap transition-colors ${
                          active ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 sm:shrink-0">
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-ink-2 whitespace-nowrap">
                    <Star className="w-3.5 h-3.5 text-gold" aria-hidden="true" />
                    내 팀
                  </span>
                  <CustomSelectSheet
                    value={myTeam}
                    onChange={handleSelectTeam}
                    options={teamOptions}
                    ariaLabel="내 팀 선택"
                    sheetTitle="내 팀 선택 (다음 경기 고정)"
                    placeholder="내 팀 선택"
                    className="h-11 sm:h-10 flex-1 sm:w-48 sm:flex-none min-w-0 px-3 rounded-xl bg-card-2 border border-line/80 hover:border-gold/50 text-sm font-bold text-white transition-colors"
                  />
                </div>
              </div>

              {myTeam && (
                <div
                  data-testid="schedule-my-team-card"
                  className="mt-3 relative overflow-hidden rounded-2xl border border-gold/35 bg-[rgba(229,184,75,0.06)] p-3.5 sm:p-4"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-10 -top-12 h-28 w-28 rounded-full bg-gold/10 blur-2xl"
                  />
                  <div className="relative">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-gold/15 border border-gold/35 text-[11px] font-extrabold text-gold leading-none whitespace-nowrap">
                          <Star className="w-3 h-3 fill-gold text-gold" aria-hidden="true" />
                          내 팀 다음 경기
                        </span>
                        <span className="text-xs font-bold text-white truncate">내 팀: {myTeam}</span>
                      </div>
                      <button
                        type="button"
                        onClick={clearMyTeam}
                        data-testid="schedule-my-team-clear"
                        aria-label={`내 팀 고정 해제 (${myTeam})`}
                        className="shrink-0 inline-flex items-center min-h-[36px] px-2 -mr-1 text-[11px] font-bold text-ink-3 hover:text-white underline underline-offset-2 transition-colors"
                      >
                        해제
                      </button>
                    </div>

                    {nextGame ? (
                      <>
                        <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                          <span className="text-[17px] sm:text-lg font-black text-white tracking-tight">
                            {formatScheduleDateKo(nextGame.date, nextGame.dayLabel)}
                          </span>
                          <span className="text-base font-extrabold text-gold-soft tabular-nums">
                            {nextGame.time}
                          </span>
                          <LeagueBadge league={nextGame.league} />
                        </div>
                        <div className="mt-1.5 flex items-center gap-2 min-w-0 sm:max-w-xl">
                          <span
                            className={`min-w-0 flex-1 text-right text-base sm:text-lg font-black truncate ${
                              nextGame.home === myTeam ? 'text-gold-soft' : 'text-white'
                            }`}
                          >
                            {nextGame.home}
                          </span>
                          <span className="shrink-0 text-[11px] font-bold text-ink-3 px-1">vs</span>
                          <span
                            className={`min-w-0 flex-1 text-left text-base sm:text-lg font-black truncate ${
                              nextGame.away === myTeam ? 'text-gold-soft' : 'text-white'
                            }`}
                          >
                            {nextGame.away}
                          </span>
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <StadiumLink stadium={nextGame.stadium} />
                          <IcsButton game={nextGame} />
                        </div>
                      </>
                    ) : (
                      <p className="mt-2 text-xs text-ink-2">
                        {myTeam}의 예정된 다음 경기가 아직 없습니다. 일정이 등록되면 여기에 가장 먼저 표시됩니다.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* 날짜별 경기 목록 */}
            {groups.length === 0 ? (
              <section className="bg-card border border-line/70 rounded-2xl px-4 py-8 text-center">
                <p className="text-sm text-ink-2">선택한 리그의 예정된 경기가 없습니다.</p>
              </section>
            ) : (
              <div className="space-y-5">
                {groups.map((group) => (
                  <section key={group.date} data-testid="schedule-date-group" className="space-y-2.5">
                    <div className="flex items-center gap-2 px-0.5">
                      <CalendarDays className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
                      <h2 className="text-sm sm:text-[15px] font-extrabold text-white tracking-tight">
                        {group.label}
                      </h2>
                      <span className="text-[11px] text-ink-3 whitespace-nowrap">{group.games.length}경기</span>
                      <span className="flex-1 h-px bg-line/70" aria-hidden="true" />
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                      {group.games.map((game) => (
                        <GameCard key={game.id} game={game} myTeam={myTeam} />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </>
        )}

        {/* 하단 안내 */}
        <section className="bg-card/60 border border-line/60 rounded-2xl px-3.5 py-3 space-y-1.5 text-[11px] text-ink-3 leading-relaxed">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-bold text-ink-2">일정 원천</span>
            <a
              href={data?.sourceUrl || SCHEDULE_SOURCE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-brand-soft hover:text-white underline underline-offset-2"
            >
              게임원 원주시야구소프트볼협회 (lig_idx=146)
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
            {!demo && updatedLabel && (
              <span className="text-ink-3">· 최근 반영 {updatedLabel}</span>
            )}
          </p>
          <p>
            매주 월요일 아침 자동 점검으로 2027 공식 일정을 반영합니다. 구장·시간이 변경되면 게임원 공지가 기준입니다.
            캘린더 추가(.ics)는 경기 시작 60분 전 알림을 포함합니다.
          </p>
        </section>
      </main>
    </>
  );
}
