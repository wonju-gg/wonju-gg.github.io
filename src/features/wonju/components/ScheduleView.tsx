import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CloudSun, Star } from 'lucide-react';
import {
  SCHEDULE_DEFAULT_LEAGUE_TAB,
  SCHEDULE_LEAGUE_LABEL,
  SCHEDULE_LEAGUE_TABS,
  SCHEDULE_SEASON,
  formatScheduleDateKo,
  groupScheduleGames,
  stadiumLabel,
  type EmblemManifest,
  type ScheduleGame,
  type ScheduleLeagueTab,
  type ScheduleUpcomingData
} from '../schedule';
import {
  getMyTeams,
  isMyTeamGame,
  pickNextGameForTeam,
  sameTeam,
  useMyTeams
} from '../myTeams';
import {
  findCurrentWeather,
  findWeatherAt,
  formatCurrentWeatherLine,
  loadTaejangWeather,
  toWeatherSnapshot,
  type TaejangWeather,
  type WeatherSnapshot
} from '../weather';
import { getEmblemManifest, getScheduleUpcoming } from '../dataClient';
import { dugoutLabel } from '../webPush';
import { useSkyAtmosphere } from '../skyAtmosphere';
import { Pill } from './Chrome';
import SkyBackdrop from './SkyBackdrop';
import { LeagueBadge, ScheduleGameCard, TeamEmblem, WeatherCell, type GameWeather } from './ScheduleGameCard';

// ============================================================================
// 2027 시즌 경기일정 → 결과 (통합 카드 · 단일 타임라인)
//   · 상단 리그 필터 [북원 | 영서] 2개 탭 (기본 북원 · 전체 없음)
//   · 예정(scheduled) · 종료(completed) · 몰수(forfeit) · 취소(cancelled) 가 같은 카드에서 전환
//   · ★ 내 팀(복수 선택 · 북원+영서 이중자) → 내 팀 경기를 골드 테두리·'★ 내 팀' 칩·같은 날짜 안 최상단 정렬
//   · 구장은 현재 운영 중인 태장 2~4구장만 (텍스트 표기 · 태장 1구장 없음)
//   · 원주 태장동 날씨: Open-Meteo 16일 예보를 예정 경기 시작 시각에 맞춰 표시
//   · 팀 로고: 게임원 공식 로고 자체 저장(/emblems) — 없으면 이니셜 원형 배지
//   · 실제 일정 데이터가 없으면 '2027 시즌 경기일정 대기 중' 1줄 빈 상태만 보여준다
//   · 예정|결과 토글 · 게임원 상세 링크 · 결과 카드 저장 버튼 없음
// ============================================================================

function StadiumBadge({ stadium }: { stadium: string }) {
  return (
    <span
      data-testid="schedule-stadium-badge"
      className="inline-flex items-center px-2.5 py-1 rounded-lg bg-card-2 border border-line/70 text-xs font-bold text-slate-100 whitespace-nowrap"
    >
      {stadiumLabel(stadium)}
    </span>
  );
}

export default function ScheduleView({ onOpenMyTeams }: { onOpenMyTeams?: () => void } = {}) {
  const [data, setData] = useState<ScheduleUpcomingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [leagueTab, setLeagueTab] = useState<ScheduleLeagueTab>(() => {
    const first = getMyTeams()[0];
    return first?.league === '영서' ? 'yeongseo' : SCHEDULE_DEFAULT_LEAGUE_TAB;
  });
  const myTeams = useMyTeams();
  // 상단 배너 야구장 하늘 — 실제 현재 시각(원주 일출·일몰) + 현재 비 여부 (실패 시 계절 폴백)
  const sky = useSkyAtmosphere();
  const [weather, setWeather] = useState<TaejangWeather | null>(null);
  const [weatherReady, setWeatherReady] = useState(false);
  const [emblems, setEmblems] = useState<EmblemManifest | null>(null);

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

  // 게임원 팀 엠블럼 자체 저장 매핑 (실패·없음 → 이니셜 원형 배지 폴백)
  useEffect(() => {
    let alive = true;
    getEmblemManifest()
      .then((m) => {
        if (alive) setEmblems(m);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // 원주 태장동 실시간 날씨 (Open-Meteo · sessionStorage 30분 캐시 · 실패 시 조용히 무시)
  useEffect(() => {
    let alive = true;
    loadTaejangWeather()
      .then((w) => {
        if (!alive) return;
        setWeather(w);
        setWeatherReady(true);
      })
      .catch(() => {
        if (!alive) return;
        setWeatherReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const currentWeather = useMemo<WeatherSnapshot | null>(() => {
    const sample = findCurrentWeather(weather);
    return sample ? toWeatherSnapshot(sample) : null;
  }, [weather]);

  const games = useMemo<ScheduleGame[]>(() => data?.games ?? [], [data]);
  const isMineGame = useMemo(() => {
    return (game: ScheduleGame) => isMyTeamGame(game, myTeams);
  }, [myTeams]);
  const groups = useMemo(
    () => groupScheduleGames(games, leagueTab, isMineGame),
    [games, leagueTab, isMineGame]
  );
  const myNextGames = useMemo(
    () => myTeams.map((team) => ({ team, nextGame: pickNextGameForTeam(games, team) })),
    [games, myTeams]
  );
  const isEmpty = !loading && games.length === 0;
  // 시즌 연도는 로드된 일정 JSON 의 season 을 우선 사용하고, 로딩 전·실패 시 SCHEDULE_SEASON 폴백
  const season = data?.season ?? SCHEDULE_SEASON;

  const weatherForGame = (game: ScheduleGame): GameWeather => {
    if (!weather) return null; // 로딩 중이거나 조회 실패 → 칸을 비워 둔다
    const sample = findWeatherAt(weather, game.date, game.time);
    return sample ? toWeatherSnapshot(sample) : 'none';
  };

  return (
    <>
      {/* 상단 배너: 원주 태장동 하늘 4단계(새벽·낮·노을·밤) + 비 빗줄기 — 슬림(모바일 ~110px · PC ~140px) */}
      <section
        data-testid="schedule-sky-banner"
        data-sky-phase={sky?.phase ?? ''}
        data-sky-rain={sky?.raining ? 'true' : 'false'}
        className="relative isolate overflow-hidden border-b border-line/70 min-h-[110px] sm:min-h-[140px] flex items-center bg-canvas"
      >
        {sky && <SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" compact />}
        <div className="relative w-full max-w-[1500px] mx-auto px-4 py-4 sm:py-5">
          <h1 className="text-[22px] sm:text-[30px] font-bold text-white tracking-tight leading-tight">
            {season} 시즌 경기일정
          </h1>
          <p className="hidden sm:block mt-1.5 text-[14px] text-ink-2 leading-snug">
            북원 · 영서 주말 경기 일정과 결과를 한눈에 확인하세요. 경기장은 태장 2~4구장입니다.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Pill tone="brand">{season} 시즌</Pill>
            <Pill>태장 2~4구장</Pill>
          </div>
        </div>
      </section>

      <main
        className="flex-1 max-w-[1500px] w-full mx-auto px-3 py-4 sm:px-4 sm:py-6 space-y-4"
        data-testid="schedule-view"
      >
        {/* 현재 원주 태장동 날씨 — 슬림 1줄 바 (실시간 Open-Meteo, 빈 상태에서도 항상 표시) */}
        <section
          data-testid="schedule-weather-bar"
          aria-label="현재 원주 태장동 날씨"
          className="flex items-center gap-2 min-w-0 rounded-xl border border-line/70 bg-card px-3 py-2"
        >
          <CloudSun className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline text-[11px] font-bold text-ink-3 whitespace-nowrap">
            현재 원주 태장동 날씨
          </span>
          {currentWeather ? (
            <span
              data-testid="schedule-weather-now"
              data-rain-risk={currentWeather.rainRisk ? 'true' : 'false'}
              className={`min-w-0 truncate text-xs font-extrabold tabular-nums ${
                currentWeather.rainRisk ? 'text-amber-100' : 'text-slate-100'
              }`}
            >
              {formatCurrentWeatherLine(currentWeather)}
            </span>
          ) : (
            <span data-testid="schedule-weather-now" className="min-w-0 truncate text-xs font-bold text-ink-3">
              {weatherReady ? '오늘 태장동 날씨 정보를 불러오지 못했습니다' : '오늘 태장동 날씨 확인 중…'}
            </span>
          )}
          <span className="ml-auto shrink-0 hidden sm:inline text-[10px] font-bold text-ink-3 whitespace-nowrap">
            Open-Meteo · 16일 예보
          </span>
        </section>

        {loading ? (
          <section className="bg-card border border-line/70 rounded-2xl px-4 py-10 text-center">
            <p className="text-sm text-ink-2" role="status">
              {season} 시즌 경기일정을 불러오는 중...
            </p>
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
              {season} 시즌 경기일정 대기 중
            </h2>
          </section>
        ) : (
          <>
            {/* 리그 탭 [북원 | 영서] + ★ 내 팀 */}
            <section className="bg-card border border-line/70 rounded-2xl p-3 sm:p-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div
                  role="tablist"
                  aria-label="리그 선택"
                  className="grid grid-cols-2 gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl flex-1"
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
                        className={`h-11 sm:h-10 px-2 rounded-lg text-sm font-extrabold whitespace-nowrap transition-colors inline-flex items-center justify-center gap-1.5 ${
                          active ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`w-1.5 h-1.5 rounded-full ${
                            t.id === 'bukwon' ? 'bg-gold' : 'bg-sky-400'
                          } ${active ? 'opacity-100' : 'opacity-70'}`}
                        />
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => onOpenMyTeams?.()}
                  data-testid="schedule-my-teams-button"
                  className={`inline-flex items-center justify-center gap-1.5 h-11 sm:h-10 px-3 rounded-xl border text-sm font-extrabold whitespace-nowrap transition-colors shrink-0 ${
                    myTeams.length > 0
                      ? 'border-gold/55 bg-gold/10 text-gold'
                      : 'bg-card-2 border-line/80 hover:border-gold/50 text-slate-100'
                  }`}
                >
                  <Star
                    className={`w-3.5 h-3.5 ${myTeams.length > 0 ? 'fill-gold text-gold' : 'text-gold-soft'}`}
                    aria-hidden="true"
                  />
                  내 팀
                  {myTeams.length > 0 && (
                    <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-gold text-[10px] font-black text-slate-950 tabular-nums">
                      {myTeams.length}
                    </span>
                  )}
                </button>
              </div>

              {myTeams.length > 0 && (
                <div
                  data-testid="schedule-my-team-card"
                  className="mt-3 relative overflow-hidden rounded-2xl border border-gold/35 bg-[rgba(229,184,75,0.06)] p-3.5 sm:p-4"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-10 -top-12 h-28 w-28 rounded-full bg-gold/10 blur-2xl"
                  />
                  <div className="relative space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-gold/15 border border-gold/35 text-[11px] font-extrabold text-gold leading-none whitespace-nowrap">
                          <Star className="w-3 h-3 fill-gold text-gold" aria-hidden="true" />
                          내 팀 다음 경기
                        </span>
                        <span className="text-xs font-bold text-white truncate">
                          내 팀: {myTeams.map((t) => t.name).join(' · ')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenMyTeams?.()}
                        data-testid="schedule-my-team-change"
                        className="shrink-0 inline-flex items-center min-h-[36px] px-2 -mr-1 text-[11px] font-bold text-ink-2 hover:text-white underline underline-offset-2 transition-colors"
                      >
                        변경
                      </button>
                    </div>

                    {myNextGames.map(({ team, nextGame }) => (
                      <div
                        key={team.clubId || team.name}
                        data-testid={`schedule-my-team-row-${team.clubId || team.name}`}
                        className="border-t border-gold/15 pt-3 first:border-t-0 first:pt-0"
                      >
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <TeamEmblem name={team.name} clubId={team.clubId} manifest={emblems} size={24} />
                          <span className="text-xs font-extrabold text-gold-soft truncate">{team.name}</span>
                          {nextGame && (
                            <span
                              data-testid={`schedule-my-team-dugout-${team.clubId || team.name}`}
                              className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-white/[0.05] ring-1 ring-white/10 text-[10px] font-extrabold text-slate-200 leading-none whitespace-nowrap"
                            >
                              {dugoutLabel(
                                sameTeam(team, { clubId: nextGame.homeClubId ?? '', name: nextGame.home })
                                  ? 'home'
                                  : 'away'
                              )}
                            </span>
                          )}
                        </div>
                        {nextGame ? (
                          <>
                            <div className="mt-2 flex items-center gap-2 flex-wrap">
                              <span className="text-[17px] sm:text-lg font-black text-white tracking-tight">
                                {formatScheduleDateKo(nextGame.date, nextGame.dayLabel)}
                              </span>
                              <span className="text-base font-extrabold text-gold-soft tabular-nums">
                                {nextGame.time}
                              </span>
                              <LeagueBadge league={nextGame.league} />
                            </div>
                            <div className="mt-2 flex items-center justify-center gap-2 sm:gap-3 min-w-0 sm:max-w-xl">
                              <span className="flex items-center gap-1.5 min-w-0 flex-1 justify-end">
                                <span
                                  className={`min-w-0 text-right text-[15px] sm:text-lg font-black leading-snug break-words ${
                                    sameTeam(team, { clubId: nextGame.homeClubId ?? '', name: nextGame.home })
                                      ? 'text-gold-soft'
                                      : 'text-white'
                                  }`}
                                >
                                  {nextGame.home}
                                </span>
                                <TeamEmblem
                                  name={nextGame.home}
                                  clubId={nextGame.homeClubId}
                                  manifest={emblems}
                                  size={30}
                                />
                              </span>
                              <span className="shrink-0 text-[11px] font-bold text-ink-3 px-0.5">vs</span>
                              <span className="flex items-center gap-1.5 min-w-0 flex-1 justify-start">
                                <TeamEmblem
                                  name={nextGame.away}
                                  clubId={nextGame.awayClubId}
                                  manifest={emblems}
                                  size={30}
                                />
                                <span
                                  className={`min-w-0 text-left text-[15px] sm:text-lg font-black leading-snug break-words ${
                                    sameTeam(team, { clubId: nextGame.awayClubId ?? '', name: nextGame.away })
                                      ? 'text-gold-soft'
                                      : 'text-white'
                                  }`}
                                >
                                  {nextGame.away}
                                </span>
                              </span>
                            </div>
                            <div className="mt-2.5 flex flex-wrap items-center gap-2">
                              <StadiumBadge stadium={nextGame.stadium} />
                              <WeatherCell weather={weatherForGame(nextGame)} testId="schedule-my-team-weather" />
                            </div>
                          </>
                        ) : (
                          <p className="mt-1.5 text-xs text-ink-2">
                            {team.name}의 예정된 다음 경기가 아직 없습니다. 일정이 등록되면 여기에 가장 먼저 표시됩니다.
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* 날짜별 통합 카드 타임라인 — 예정 → 결과(종료/몰수/취소) · 내 팀 경기는 같은 날짜 안 최상단 */}
            {groups.length === 0 ? (
              <section className="bg-card border border-line/70 rounded-2xl px-4 py-8 text-center">
                <p className="text-sm text-ink-2">
                  {SCHEDULE_LEAGUE_LABEL[leagueTab]} 리그 경기가 아직 없습니다.
                </p>
              </section>
            ) : (
              <div className="space-y-5">
                {groups.map((group) => (
                  <section key={group.date} data-testid="schedule-date-group" data-date={group.date}>
                    <div className="flex items-center gap-2 px-0.5 mb-2">
                      <CalendarDays className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
                      <h2 className="text-sm sm:text-[15px] font-extrabold text-white tracking-tight whitespace-nowrap">
                        {group.label}
                      </h2>
                      <span className="text-[11px] font-bold text-ink-3 whitespace-nowrap">
                        · {group.games.length}경기
                      </span>
                      <span className="flex-1 h-px bg-line/70" aria-hidden="true" />
                    </div>

                    <div className="grid gap-2 sm:gap-2.5 lg:grid-cols-2">
                      {group.games.map((game) => (
                        <ScheduleGameCard
                          key={game.id}
                          game={game}
                          myTeams={myTeams}
                          manifest={emblems}
                          weather={weatherForGame(game)}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
}
