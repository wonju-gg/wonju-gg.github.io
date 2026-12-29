import { useEffect, useMemo, useState } from 'react';
import { Bell, BellOff, CalendarDays, ChevronRight, Star } from 'lucide-react';
import {
  MY_TEAMS_MAX,
  pickNextGameForTeam,
  pickTeamSeasonStats,
  type MyTeam
} from '../myTeams';
import { useMyTeams } from '../myTeams';
import {
  applyPushSync,
  buildEffectiveNotifyMap,
  describeAlertSummary,
  planPushSync,
  resolveTeamNotifyOn,
  setTeamNotifyMap,
  teamNotifyKey,
  useTeamNotifyMap
} from '../myTeamNotify';
import { getEmblemManifest, getScheduleUpcoming } from '../dataClient';
import { loadTeamRankingsOfficial } from '../math/mathData';
import {
  formatScheduleDateKo,
  stadiumLabel,
  type EmblemManifest,
  type ScheduleGame
} from '../schedule';
import { LeagueBadge, TeamEmblem } from './ScheduleGameCard';
import {
  PUSH_SCHEDULE_LABEL,
  subscribeTeamPush,
  unsubscribePush,
  updatePushTeams,
  usePushSetupState
} from '../webPush';
import { OFFICER_HOME_QUIET_LINK, officerBadgeText, useOfficerState } from '../officerAuth';

// ============================================================================
// 홈 상단 ★ 내 팀 요약 섹션
//   · 0팀이면 null — 현재 라이브 홈 UI 100% 그대로(빈 카드·팝업 없음)
//   · 1팀: 요약 카드 1장(최대 폭 균형) · 2팀+: 모바일 세로 · PC 2열 그리드
//   · 실제 데이터: team_rankings_official.json(최신 시즌 공식 순위·전적·OPS·ERA)
//                 + emblems/manifest.json(게임원 공식 로고) + schedule_upcoming.json(다음 경기)
//   · 카드 클릭 → 해당 팀 팀 전력 탭 · 팀별 🔔 알림 켜기/끄기(독립 notify 상태) · 변경 → 내 팀 선택 모달
// ============================================================================

export default function MyTeamsHomeSection({
  onOpenTeam,
  onOpenModal,
  onOpenOfficerApply
}: {
  onOpenTeam: (team: string) => void;
  onOpenModal: () => void;
  /** 감독·단장·총무 권한 신청 모달 열기 (하단 1줄 링크 · 승인 임원 골드 배지) */
  onOpenOfficerApply?: () => void;
}) {
  const teams = useMyTeams().slice(0, MY_TEAMS_MAX);
  const notifyStore = useTeamNotifyMap();
  // 승인된 감독·단장·총무 세션이면 하단 1줄이 골드 배지(`✅ {직책} · 권한 확인`)로 바뀐다.
  // 세션이 없으면 네트워크 요청 0 — 일반 방문자는 조용한 1줄 링크만 본다.
  const officer = useOfficerState();
  const [manifest, setManifest] = useState<EmblemManifest | null>(null);
  const [games, setGames] = useState<ScheduleGame[]>([]);
  const [official, setOfficial] = useState<unknown>(null);
  const [pushState] = usePushSetupState();
  const [pushBusy, setPushBusy] = useState(false);

  useEffect(() => {
    if (teams.length === 0) return;
    let alive = true;
    getEmblemManifest()
      .then((m) => {
        if (alive) setManifest(m);
      })
      .catch(() => undefined);
    getScheduleUpcoming()
      .then((d) => {
        if (alive) setGames(d?.games ?? []);
      })
      .catch(() => undefined);
    loadTeamRankingsOfficial()
      .then((d) => {
        if (alive) setOfficial(d);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [teams.length]);

  const cards = useMemo(
    () =>
      teams.map((team) => ({
        team,
        stat: pickTeamSeasonStats(official, team),
        nextGame: pickNextGameForTeam(games, team)
      })),
    [teams, official, games]
  );

  if (teams.length === 0) return null;

  // 팀별 유효 알림 상태 — 저장값 우선, 없으면 전체 푸시가 켜져 있을 때만 ON(기존 구독자 승계)
  const notifyOnMap = buildEffectiveNotifyMap(teams, notifyStore, pushState.enabled);
  const alertSummary = describeAlertSummary(teams, notifyOnMap);

  const handlePush = async (team: MyTeam) => {
    if (pushBusy) return;
    if (!pushState.canEnable) {
      // 미지원 · iOS 미설치 · 서버 미설정 → 모달에서 자세한 안내를 보여 준다
      onOpenModal();
      return;
    }
    setPushBusy(true);
    try {
      const key = teamNotifyKey(team);
      const nextMap = { ...notifyOnMap, [key]: !resolveTeamNotifyOn(team, notifyOnMap, false) };
      const plan = planPushSync(teams, nextMap, {
        enabled: pushState.enabled,
        canEnable: pushState.canEnable
      });
      await applyPushSync(plan, {
        subscribe: (ids) => subscribeTeamPush(ids),
        update: (ids) => updatePushTeams(ids),
        unsubscribe: () => unsubscribePush(),
        writeMap: (map) => setTeamNotifyMap(map)
      });
    } catch {
      // 알림 처리 실패는 조용히 무시(다음 토글·모달에서 다시 시도)
    } finally {
      setPushBusy(false);
    }
  };

  const gridCls =
    teams.length === 1
      ? 'grid grid-cols-1 gap-3 sm:max-w-[760px]'
      : teams.length === 2
        ? 'grid grid-cols-1 sm:grid-cols-2 gap-3'
        : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3';

  return (
    <section data-testid="my-teams-home-section" aria-label="내 팀 요약" className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <h2 className="flex items-center gap-1.5 text-[15px] sm:text-base font-extrabold text-white tracking-tight">
          <Star className="w-4 h-4 fill-[#FACC15] text-[#FACC15]" aria-hidden="true" />
          내 팀
          <span className="text-[11px] font-bold text-ink-3 tabular-nums">{teams.length}팀</span>
        </h2>
        <button
          type="button"
          onClick={onOpenModal}
          data-testid="my-teams-home-manage"
          className="inline-flex items-center gap-0.5 min-h-[36px] px-2 -mr-2 text-xs font-bold text-ink-2 hover:text-white transition-colors"
        >
          팀 변경
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
      <p
        data-testid="my-teams-alarm-caption"
        data-alert-count={alertSummary.count}
        className="px-0.5 -mt-1 text-[11px] font-bold text-ink-3 leading-snug"
      >
        🔔 알림은 {PUSH_SCHEDULE_LABEL} (결과 알림 없음)
      </p>

      <div className={gridCls}>
        {cards.map(({ team, stat, nextGame }) => {
          const key = team.clubId || team.name;
          const alertOn = resolveTeamNotifyOn(team, notifyOnMap, false);
          const league =
            stat?.league || team.league
              ? (stat?.league || team.league) === '영서'
                ? 'yeongseo'
                : 'bukwon'
              : null;
          const winText =
            stat && stat.wins != null && stat.losses != null
              ? `${stat.wins}승 ${stat.losses}패`
              : null;
          const pctText =
            stat && stat.winPct != null ? `승률 ${stat.winPct.toFixed(3).replace(/^0/, '')}` : null;
          const nextLine = nextGame
            ? `${formatScheduleDateKo(nextGame.date, nextGame.dayLabel)} ${nextGame.time} · ${
                nextGame.home === team.name ? 'vs ' + nextGame.away : '@ ' + nextGame.home
              } · ${stadiumLabel(nextGame.stadium)}`
            : '2027 개막 대기';

          return (
            <article
              key={key}
              data-testid={`my-team-home-card-${key}`}
              data-team-name={team.name}
              className="group relative overflow-hidden rounded-2xl border border-[#FACC15]/35 bg-gradient-to-br from-[#151e33] via-[#121a2b] to-[#0e1525] p-3.5 sm:p-4 shadow-[0_8px_24px_rgba(0,0,0,0.28)]"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-12 -top-14 h-36 w-36 rounded-full bg-[#FACC15]/10 blur-2xl"
              />
              <button
                type="button"
                onClick={() => onOpenTeam(team.name)}
                data-testid={`my-team-open-${key}`}
                aria-label={`${team.name} 팀 기록 보기`}
                className="absolute inset-0 z-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]/70"
              />

              <div className="relative z-10 pointer-events-none">
                {/* 헤더: 로고 · 팀명 · 리그 배지 · 변경 */}
                <div className="flex items-start gap-2.5">
                  <span className="shrink-0 rounded-full ring-1 ring-[#FACC15]/30 bg-white/[0.04] p-0.5">
                    <TeamEmblem name={team.name} clubId={team.clubId} manifest={manifest} size={50} />
                  </span>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[17px] sm:text-lg font-black text-white tracking-tight leading-tight break-words">
                        {team.name}
                      </span>
                      {league && <LeagueBadge league={league} />}
                      {stat && (
                        <span className="text-[11px] font-bold text-ink-3 whitespace-nowrap tabular-nums">
                          {stat.season}
                        </span>
                      )}
                    </div>
                    <p
                      data-testid={`my-team-record-${key}`}
                      className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-bold text-slate-200 leading-snug tabular-nums"
                    >
                      {stat ? (
                        <>
                          <span className="whitespace-nowrap">
                            {winText ? (
                              <>
                                <span className="text-white font-extrabold">{winText}</span>
                                {pctText ? <span className="text-ink-2"> · {pctText}</span> : null}
                              </>
                            ) : (
                              <span className="text-ink-3">시즌 전적 집계 전</span>
                            )}
                          </span>
                          {(stat.offenseRank != null || stat.defenseRank != null) && (
                            <span className="whitespace-nowrap">
                              {stat.offenseRank != null && (
                                <span className="text-[#FACC15]">공식 공격 {stat.offenseRank}위</span>
                              )}
                              {stat.offenseRank != null && stat.defenseRank != null && (
                                <span className="text-ink-3"> · </span>
                              )}
                              {stat.defenseRank != null && (
                                <span className="text-sky-200">수비 {stat.defenseRank}위</span>
                              )}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-ink-3">시즌 기록 불러오는 중…</span>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenModal}
                    data-testid={`my-team-change-${key}`}
                    className="pointer-events-auto relative z-10 shrink-0 inline-flex items-center min-h-[36px] px-2 -mr-1 -mt-1 rounded-lg text-[11px] font-bold text-ink-2 hover:text-white hover:bg-white/[0.06] transition-colors"
                  >
                    변경
                  </button>
                </div>

                {/* 핵심 지표 칩 */}
                {stat && (stat.teamOps != null || stat.teamEra != null) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {stat.teamOps != null && (
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] border border-line/70 text-[11px] font-bold text-slate-200 tabular-nums whitespace-nowrap">
                        팀 OPS <span className="text-white font-extrabold">{stat.teamOps.toFixed(3)}</span>
                      </span>
                    )}
                    {stat.teamAvg != null && (
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] border border-line/70 text-[11px] font-bold text-slate-200 tabular-nums whitespace-nowrap">
                        팀 타율 <span className="text-white font-extrabold">{stat.teamAvg.toFixed(3).replace(/^0/, '')}</span>
                      </span>
                    )}
                    {stat.teamEra != null && (
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] border border-line/70 text-[11px] font-bold text-slate-200 tabular-nums whitespace-nowrap">
                        팀 ERA <span className="text-white font-extrabold">{stat.teamEra.toFixed(2)}</span>
                      </span>
                    )}
                  </div>
                )}

                {/* 다음 경기 */}
                <div
                  data-testid={`my-team-next-${key}`}
                  className="mt-2.5 flex items-center gap-1.5 min-w-0 rounded-xl bg-black/20 border border-line/70 px-2.5 py-2"
                >
                  <CalendarDays className="w-3.5 h-3.5 text-[#FACC15] shrink-0" aria-hidden="true" />
                  <span className="shrink-0 text-[11px] font-bold text-ink-3 whitespace-nowrap">다음 경기</span>
                  <span
                    className={`min-w-0 truncate text-xs font-bold tabular-nums ${
                      nextGame ? 'text-slate-100' : 'text-ink-2'
                    }`}
                  >
                    {nextLine}
                  </span>
                </div>

                {/* 하단: 팀 기록 보기 + 알림 스위치 */}
                <div className="mt-2.5 flex items-center gap-2">
                  <span className="inline-flex items-center gap-0.5 text-xs font-bold text-slate-200 group-hover:text-white whitespace-nowrap transition-colors">
                    팀 기록 보기
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handlePush(team);
                    }}
                    disabled={pushBusy}
                    data-testid={`my-team-push-${key}`}
                    data-push-on={alertOn ? 'true' : 'false'}
                    aria-pressed={alertOn}
                    aria-label={`${team.name} 알림 ${alertOn ? '끄기' : '켜기'}`}
                    title={`${team.name} 알림 ${alertOn ? '켜짐 — 눌러서 끄기' : '꺼짐 — 눌러서 켜기'} · ${PUSH_SCHEDULE_LABEL} (결과 알림 없음)`}
                    className={`pointer-events-auto relative z-10 ml-auto inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg border text-[11px] font-extrabold whitespace-nowrap touch-manipulation transition-colors ${
                      alertOn
                        ? 'border-[#FACC15]/55 bg-[#FACC15]/15 text-[#FACC15]'
                        : 'border-line/80 bg-white/[0.04] text-slate-300 hover:border-[#FACC15]/45 hover:text-white'
                    }`}
                  >
                    {alertOn ? (
                      <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {alertOn ? '알림 켜짐' : '알림 꺼짐'}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* 감독·단장·총무 진입점 — 카드 맨 아래 조용한 회색 1줄(승인된 임원은 골드 배지) */}
      {onOpenOfficerApply && (
        <div className="flex justify-center">
          {officer.approved ? (
            <button
              type="button"
              onClick={onOpenOfficerApply}
              data-testid="my-teams-officer-badge"
              className="inline-flex min-h-[44px] w-full max-w-[420px] items-center justify-center rounded-xl border border-[#FACC15]/50 bg-[#FACC15]/10 px-3 text-[14px] leading-snug font-black text-[#FACC15] transition-colors hover:bg-[#FACC15]/20 active:scale-[0.99] motion-reduce:active:scale-100"
            >
              {officerBadgeText(officer.approved)}
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenOfficerApply}
              data-testid="my-teams-officer-apply-link"
              className="min-h-[40px] w-full max-w-[420px] px-2 text-center text-[12px] leading-snug font-bold text-ink-3 transition-colors hover:text-ink-2"
            >
              {OFFICER_HOME_QUIET_LINK}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
