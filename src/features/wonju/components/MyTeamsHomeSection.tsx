import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronRight, Star } from 'lucide-react';
import {
  MY_TEAMS_MAX,
  pickNextGameForTeam,
  pickTeamSeasonStats,
  sameTeam
} from '../myTeams';
import { useMyTeams } from '../myTeams';
import { buildEffectiveNotifyMap, describeAlertSummary, useTeamNotifyMap } from '../myTeamNotify';
import { formatMyTeamPlayerChip, myTeamPlayerKey, useMyTeamPlayers } from '../myTeamPlayer';
import { findOfficerMatch, type TeamOfficersData } from '../teamOfficers';
import { getEmblemManifest, getScheduleUpcoming, getTeamOfficers } from '../dataClient';
import { isSeason2027Released } from '../releaseGate';
import { loadTeamRankingsOfficial } from '../math/mathData';
import {
  SCHEDULE_SEASON,
  formatScheduleDateKo,
  stadiumLabel,
  type EmblemManifest,
  type ScheduleGame
} from '../schedule';
import { LeagueBadge, TeamEmblem } from './ScheduleGameCard';
import { ACTION_LOADING_LABELS, ActionLoadingOverlay } from './ActionLoadingOverlay';
import { PUSH_SCHEDULE_LABEL, ensurePushSubscription, usePushSetupState } from '../webPush';
import {
  OFFICER_HOME_QUIET_LINK,
  OFFICER_ROLE_LABELS,
  ensureFreshKakaoSession,
  loadKakaoSession,
  normalizePushSubscription,
  officerBadgeText,
  useOfficerState,
  type OfficerApplication
} from '../officerAuth';
import {
  describeMemberRoleLabel,
  findMemberLineupRole,
  updateMyMemberPush,
  useMyTeamMemberships,
  type TeamLineupRecord
} from '../teamLineup';

// ============================================================================
// 홈 상단 ★ 내 팀 요약 섹션
//   · 0팀이면 null — 현재 라이브 홈 UI 100% 그대로(빈 카드·팝업 없음)
//   · 1팀: 요약 카드 1장(최대 폭 균형) · 2팀+: 모바일 세로 · PC 2열 그리드
//   · 실제 데이터: team_rankings_official.json(최신 시즌 공식 순위·전적·OPS·ERA)
//                 + emblems/manifest.json(게임원 공식 로고) + schedule_upcoming.json(다음 경기)
//   · 카드 클릭 → 해당 팀 팀 전력 탭 · 변경 → 내 팀 선택 모달
//   · 카드 내 알림 버튼은 제거(2026-12-29) — 팀별 알림 ON/OFF 는 내 팀 선택 모달에서만
//   · 카드 테두리 안 하단 팀별 운영진 영역(2026-12-30): 승인 팀 = `✅ {직책} · 권한 관리` + `[오더지 쓰기]`/`[팀원 초대]`,
//     승인 대기 팀 = `⏳ {직책} 승인 대기` + `확인/취소`, 미신청/미승인 팀 = 조용한 `운영진 권한 신청 ›`
//     (누르면 그 팀이 기본 선택된 상태로 권한 신청 모달이 열린다) · 카드에 이미 들어간 승인 팀은 하단 독립 박스에서 제외
// ============================================================================

export type TeamOfficerState =
  | { kind: 'approved'; app: OfficerApplication }
  | { kind: 'pending'; app: OfficerApplication }
  | { kind: 'none' };

/** 운영진 신청 1건이 이 팀의 것인지 — 정규화 팀명 우선, 없으면 게임원 club_id 비교 */
function officerAppMatchesTeam(
  app: OfficerApplication,
  team: { clubId?: string; name?: string }
): boolean {
  if (sameTeam({ name: app.teamName }, { name: team.name })) return true;
  const appClubId = String(app.teamId ?? '').trim();
  const teamClubId = String(team.clubId ?? '').trim();
  return Boolean(appClubId && teamClubId && appClubId === teamClubId);
}

/** 한 팀의 운영진 상태 — 승인(가장 최근) > 승인 대기(가장 최근) > 미신청/미승인(없음) */
export function findTeamOfficerState(
  applications: readonly OfficerApplication[] | null | undefined,
  team: { clubId?: string; name?: string }
): TeamOfficerState {
  const list = Array.isArray(applications) ? applications.filter(Boolean) : [];
  const forTeam = list.filter((app) => officerAppMatchesTeam(app, team));
  const approved = forTeam
    .filter((app) => app.status === 'approved')
    .sort((a, b) => String(b.decidedAt ?? '').localeCompare(String(a.decidedAt ?? '')))[0];
  if (approved) return { kind: 'approved', app: approved };
  const pending = forTeam
    .filter((app) => app.status === 'pending')
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))[0];
  if (pending) return { kind: 'pending', app: pending };
  return { kind: 'none' };
}

export default function MyTeamsHomeSection({
  onOpenTeam,
  onOpenModal,
  onOpenOfficerApply,
  onOpenOfficerLineup,
  onOpenMemberLineup,
  onOpenPlayer
}: {
  onOpenTeam: (team: string) => void;
  onOpenModal: () => void;
  /** 감독·단장·총무 권한 신청 모달 열기 — 팀명을 넘기면 그 팀이 기본 선택된 상태로 열린다 */
  onOpenOfficerApply?: (teamName?: string) => void;
  /** 승인된 운영진 오더지 관리 화면 직접 열기 (오더지 작성 | 팀원 초대) */
  onOpenOfficerLineup?: (app: OfficerApplication, initialTab?: 'lineup' | 'members') => void;
  /** 팀원이 최근 발송된 우리 팀 오더지 열기 */
  onOpenMemberLineup?: (lineup: TeamLineupRecord) => void;
  /** ★ 내 팀에서 고른 `내 이름` 선수의 프로필로 직행 */
  onOpenPlayer?: (playerId: string) => void;
}) {
  const teams = useMyTeams().slice(0, MY_TEAMS_MAX);
  const notifyStore = useTeamNotifyMap();
  const players = useMyTeamPlayers();
  // 승인된 감독·단장·총무 세션이면 하단 1줄이 골드 배지(`✅ {직책} · 권한 확인`)로 바뀐다.
  // 세션이 없으면 네트워크 요청 0 — 일반 방문자는 조용한 1줄 링크만 본다.
  const officer = useOfficerState();
  const { memberships, latestLineups } = useMyTeamMemberships();
  const [manifest, setManifest] = useState<EmblemManifest | null>(null);
  const [games, setGames] = useState<ScheduleGame[]>([]);
  // 일정 JSON 의 season (로딩 전·실패 시 SCHEDULE_SEASON 폴백) — "개막 대기" 문구에 사용
  const [scheduleSeason, setScheduleSeason] = useState<number>(SCHEDULE_SEASON);
  // 2027 시즌 경기일정 오픈 게이트(2027-03-02 00:00 KST) — 오픈 전에는 2027 일정 조회·‘다음 경기’ 안내를 숨긴다.
  const season2027Released = isSeason2027Released();
  const [official, setOfficial] = useState<unknown>(null);
  // 게임원 락커룸 감독·단장 — 내 이름이 있는 팀이 있을 때만 조용히 비교용으로 불러온다(명단은 DOM 출력 0)
  const [officersData, setOfficersData] = useState<TeamOfficersData | null>(null);
  const [pushState] = usePushSetupState();
  const [connectingTeamId, setConnectingTeamId] = useState<string | null>(null);

  const handleConnectMemberPush = async (teamId: string) => {
    if (!teamId || connectingTeamId) return;
    setConnectingTeamId(teamId);
    try {
      const ensured = await ensurePushSubscription();
      if (!ensured.ok || !ensured.subscription || typeof ensured.subscription.toJSON !== 'function') {
        return;
      }
      const sub = normalizePushSubscription(ensured.subscription.toJSON());
      if (!sub) return;
      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!fresh) return;
      await updateMyMemberPush(fresh, teamId, sub);
    } finally {
      setConnectingTeamId(null);
    }
  };

  useEffect(() => {
    if (teams.length === 0 && !officer.approved) return;
    let alive = true;
    getEmblemManifest()
      .then((m) => {
        if (alive) setManifest(m);
      })
      .catch(() => undefined);
    if (teams.length === 0) {
      return () => {
        alive = false;
      };
    }
    if (season2027Released) {
      getScheduleUpcoming()
        .then((d) => {
          if (alive) {
            setGames(d?.games ?? []);
            if (d?.season) setScheduleSeason(d.season);
          }
        })
        .catch(() => undefined);
    }
    loadTeamRankingsOfficial()
      .then((d) => {
        if (alive) setOfficial(d);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [teams.length, officer.approved, season2027Released]);

  // 내 이름(★ 내 팀에서 고른 선수 또는 로그인 팀원 이름)이 있는 팀이 있을 때만 락커룸 감독·단장 명단을 조용히 비교용으로 불러온다.
  // · 명단 자체는 화면에 출력하지 않고, 일치 여부(운영진 권한 신청 버튼 노출)만 판단한다.
  const hasCandidateName = teams.some(
    (t) =>
      Boolean(players[myTeamPlayerKey(t)]) ||
      memberships.some((m) => sameTeam({ name: m.teamName, clubId: m.teamId }, t))
  );
  useEffect(() => {
    if (!hasCandidateName || officersData) return;
    let alive = true;
    getTeamOfficers()
      .then((d) => {
        if (alive) setOfficersData(d);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [hasCandidateName, officersData]);

  const cards = useMemo(
    () =>
      teams.map((team) => {
        const myPlayer = players[myTeamPlayerKey(team)] ?? null;
        const member =
          memberships.find((m) => sameTeam({ name: m.teamName, clubId: m.teamId }, team)) ?? null;
        const candidateName = myPlayer?.name || member?.playerName || '';
        // 미신청 팀의 `운영진 권한 신청 ›` 은 내 이름이 락커룸 감독·단장과 정확히 일치할 때만 노출
        const officerMatch = candidateName
          ? findOfficerMatch(officersData, team.clubId, team.name, candidateName)
          : null;
        return {
          team,
          stat: pickTeamSeasonStats(official, team),
          nextGame: pickNextGameForTeam(games, team),
          myPlayer,
          member,
          officerMatch
        };
      }),
    [teams, official, games, players, memberships, officersData]
  );

  if (teams.length === 0 && !officer.approved) return null;

  // 팀별 유효 알림 상태 — 저장값 우선, 없으면 전체 푸시가 켜져 있을 때만 ON(기존 구독자 승계)
  const notifyOnMap = buildEffectiveNotifyMap(teams, notifyStore, pushState.enabled);
  const alertSummary = describeAlertSummary(teams, notifyOnMap);

  const gridCls =
    teams.length === 1
      ? 'grid grid-cols-1 gap-3 sm:max-w-[760px]'
      : teams.length === 2
        ? 'grid grid-cols-1 sm:grid-cols-2 gap-3'
        : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3';

  return (
    <section data-testid="my-teams-home-section" aria-label="내 팀 요약" className="space-y-2.5">
      {teams.length > 0 && (
        <>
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
        {cards.map(({ team, stat, nextGame, myPlayer, member, officerMatch }) => {
          const key = team.clubId || team.name;
          const teamOfficer = findTeamOfficerState(officer.applications, team);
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
          const isHomeGame = nextGame
            ? sameTeam(team, { clubId: nextGame.homeClubId ?? '', name: nextGame.home })
            : false;
          const nextLine = nextGame
            ? `${formatScheduleDateKo(nextGame.date, nextGame.dayLabel)} ${nextGame.time} · ${
                isHomeGame ? 'vs ' + nextGame.away : '@ ' + nextGame.home
              } · ${stadiumLabel(nextGame.stadium)}`
            : `${scheduleSeason} 개막 대기`;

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

                {/* 다음 경기 — 2027 시즌 경기일정 오픈 게이트: 오픈 전에는 통째로 숨긴다 */}
                {season2027Released && (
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
                )}

                {/* ★ 내 팀에서 고른 `내 이름` — 1탭 프로필 직행 (로그인 팀원 member 가 있으면 그 배지를 우선 · 중복 금지) */}
                {myPlayer && !member && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {onOpenPlayer && myPlayer.playerId ? (
                      <button
                        type="button"
                        data-testid={`my-team-my-player-profile-${key}`}
                        aria-label={`${team.name} ${formatMyTeamPlayerChip(myPlayer)} 내 기록 보기`}
                        onClick={() => onOpenPlayer(myPlayer.playerId as string)}
                        className="pointer-events-auto relative z-10 inline-flex min-h-[34px] min-w-0 max-w-full touch-manipulation items-center gap-1 rounded-lg border border-[#FACC15]/45 bg-[#FACC15]/10 px-2.5 py-1 text-[12px] font-extrabold text-[#FACC15] transition-colors hover:bg-[#FACC15]/20 active:scale-[0.98] motion-reduce:active:scale-100"
                      >
                        <span className="min-w-0 truncate">⚾ {formatMyTeamPlayerChip(myPlayer)}</span>
                        <span className="shrink-0 whitespace-nowrap">· 내 기록 보기</span>
                        <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </button>
                    ) : (
                      <span
                        data-testid={`my-team-my-player-${key}`}
                        className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-lg border border-[#FACC15]/35 bg-[#FACC15]/10 px-2 py-1 text-[11px] font-bold text-[#FACC15]"
                      >
                        <span className="truncate">
                          ⚾ 내 선수: {formatMyTeamPlayerChip(myPlayer)}
                        </span>
                      </span>
                    )}
                  </div>
                )}

                {/* 등록된 팀원 선수 배지 + 최근 발송된 내 오더 보기 */}
                {(() => {
                  const sentLineup = latestLineups.find((l) =>
                    sameTeam({ name: l.teamName, clubId: l.teamId }, team)
                  );
                  if (!member && !sentLineup) return null;
                  const roleLabel =
                    member && sentLineup
                      ? describeMemberRoleLabel(findMemberLineupRole(sentLineup, member))
                      : '';
                  return (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                      {member && (
                        <div className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                          <span
                            data-testid={`my-team-member-badge-${key}`}
                            className="inline-flex min-w-0 max-w-full items-center gap-1 truncate rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2 py-1 text-[11px] font-bold text-emerald-200"
                          >
                            <span className="truncate">
                              ⚾ 내 선수: {member.backNumber ? `#${member.backNumber} ` : ''}
                              {member.playerName}
                              {member.hasPush ? ' · 🔔' : ''}
                            </span>
                          </span>
                          {!member.hasPush && (
                            <button
                              type="button"
                              data-testid={`my-team-member-connect-push-${key}`}
                              disabled={connectingTeamId === member.teamId}
                              onClick={() => void handleConnectMemberPush(member.teamId)}
                              className="pointer-events-auto relative z-10 inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-sky-400/45 bg-sky-500/15 px-2 py-0.5 text-[11px] font-extrabold text-sky-200 whitespace-nowrap transition-colors hover:bg-sky-500/25 disabled:opacity-50"
                            >
                              {connectingTeamId === member.teamId ? '연결 중...' : '🔔 오더 알림 연결'}
                            </button>
                          )}
                        </div>
                      )}
                      {sentLineup && onOpenMemberLineup && (
                        <button
                          type="button"
                          data-testid={`my-team-open-lineup-${key}`}
                          onClick={() => onOpenMemberLineup(sentLineup)}
                          className="pointer-events-auto relative z-10 inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-gold/45 bg-gold/15 px-2.5 py-1 text-[11.5px] font-black text-gold transition-colors hover:bg-gold/25"
                        >
                          📋 {roleLabel ? `내 오더 · ${roleLabel}` : '선발 오더 보기'} →
                        </button>
                      )}
                    </div>
                  );
                })()}

                {/* 하단: 팀 기록 보기 (알림 버튼 제거 — 2026-12-29) */}
                <div className="mt-2.5 flex items-center">
                  <span className="inline-flex items-center gap-0.5 text-xs font-bold text-slate-200 group-hover:text-white whitespace-nowrap transition-colors">
                    팀 기록 보기
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                </div>

                {/* 팀별 운영진 영역 (카드 테두리 안 · 2026-12-30) — 구분선 + 1줄 높이 정리
                    · 미신청 팀은 내 이름이 락커룸 감독·단장과 일치(officerMatch)할 때만 노출 — 아니면 영역 자체를 숨긴다 */}
                {(onOpenOfficerApply || onOpenOfficerLineup) &&
                  (teamOfficer.kind !== 'none' || Boolean(officerMatch)) && (
                  <div
                    data-testid={`my-team-officer-area-${key}`}
                    data-officer-state={teamOfficer.kind}
                    className="mt-2 border-t border-line/60 pt-2"
                  >
                    {teamOfficer.kind === 'approved' ? (
                      <div className="space-y-2">
                        <div className="flex min-h-[32px] min-w-0 items-center gap-1 whitespace-nowrap">
                          <span
                            data-testid={`my-team-officer-badge-${key}`}
                            className="min-w-0 truncate text-[12px] leading-tight font-black text-[#FACC15]"
                          >
                            ✅ {OFFICER_ROLE_LABELS[teamOfficer.app.role]}
                          </span>
                          {onOpenOfficerApply && (
                            <>
                              <span
                                aria-hidden="true"
                                className="text-[12px] leading-tight font-black text-ink-3"
                              >
                                ·
                              </span>
                              <button
                                type="button"
                                data-testid={`my-team-officer-manage-${key}`}
                                onClick={() => onOpenOfficerApply(team.name)}
                                className="pointer-events-auto relative z-10 inline-flex min-h-[32px] items-center rounded-md px-1 text-[11.5px] font-bold text-ink-2 transition-colors hover:bg-white/[0.06] hover:text-white"
                              >
                                권한 관리
                              </button>
                            </>
                          )}
                        </div>
                        {onOpenOfficerLineup && (
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              data-testid={`my-team-officer-write-lineup-${key}`}
                              onClick={() => onOpenOfficerLineup(teamOfficer.app, 'lineup')}
                              className="pointer-events-auto relative z-10 inline-flex min-h-[44px] min-w-0 touch-manipulation items-center justify-center gap-1 rounded-xl bg-[#FACC15] px-2 text-[14px] leading-none font-black text-[#0B1120] whitespace-nowrap transition-[filter] hover:brightness-105 active:scale-[0.98] motion-reduce:active:scale-100"
                            >
                              ⚾ 오더지 쓰기
                            </button>
                            <button
                              type="button"
                              data-testid={`my-team-officer-invite-members-${key}`}
                              onClick={() => onOpenOfficerLineup(teamOfficer.app, 'members')}
                              className="pointer-events-auto relative z-10 inline-flex min-h-[44px] min-w-0 touch-manipulation items-center justify-center gap-1 rounded-xl border border-[#FACC15]/55 bg-[#0B1120]/70 px-2 text-[14px] leading-none font-black text-[#FACC15] whitespace-nowrap transition-colors hover:bg-[#FACC15]/15 active:scale-[0.98] motion-reduce:active:scale-100"
                            >
                              👥 팀원 초대
                            </button>
                          </div>
                        )}
                      </div>
                    ) : teamOfficer.kind === 'pending' ? (
                      <div className="flex min-h-[34px] items-center justify-between gap-2">
                        <span
                          data-testid={`my-team-officer-pending-${key}`}
                          className="min-w-0 truncate text-[12px] leading-tight font-black text-amber-200 whitespace-nowrap"
                        >
                          ⏳ {OFFICER_ROLE_LABELS[teamOfficer.app.role]} 승인 대기
                        </span>
                        {onOpenOfficerApply && (
                          <button
                            type="button"
                            data-testid={`my-team-officer-pending-link-${key}`}
                            onClick={() => onOpenOfficerApply(team.name)}
                            className="pointer-events-auto relative z-10 inline-flex min-h-[32px] shrink-0 items-center rounded-md pl-1.5 pr-0 text-[11.5px] font-bold text-ink-2 whitespace-nowrap transition-colors hover:bg-white/[0.06] hover:text-white"
                          >
                            확인/취소
                          </button>
                        )}
                      </div>
                    ) : onOpenOfficerApply && officerMatch ? (
                      <div className="flex min-h-[34px] items-center justify-end">
                        <button
                          type="button"
                          data-testid={`my-team-officer-apply-${key}`}
                          onClick={() => onOpenOfficerApply(team.name)}
                          className="pointer-events-auto relative z-10 inline-flex min-h-[34px] items-center gap-0.5 rounded-md pl-1.5 pr-0 text-[12px] font-bold text-ink-3 whitespace-nowrap transition-colors hover:text-slate-200"
                        >
                          운영진 권한 신청
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </article>
          );
        })}
          </div>
        </>
      )}

      {/* 감독·단장·총무 진입점 — 2026-12-30: ★ 내 팀 카드 안에 이미 들어간 승인 팀은 하단 독립 박스에서 제외.
          카드 밖 다른 팀의 승인 권한이거나 ★ 내 팀이 0팀일 때만 기존 폴백 박스/조용한 1줄 링크를 유지한다. */}
      {onOpenOfficerApply && (() => {
        const approvedList = officer.applications.filter((a) => a.status === 'approved');
        const effectiveApproved =
          approvedList.length > 0 ? approvedList : officer.approved ? [officer.approved] : [];
        const fallbackApproved = effectiveApproved.filter(
          (app) => !teams.some((team) => findTeamOfficerState([app], team).kind === 'approved')
        );
        if (fallbackApproved.length === 0 && teams.length > 0) return null;
        return (
          <div className="flex flex-col items-center gap-2">
            {fallbackApproved.length > 0 ? (
              fallbackApproved.map((app, idx) => (
                <div
                  key={app.id}
                  data-testid={idx === 0 ? 'my-teams-officer-badge' : `my-teams-officer-badge-${idx}`}
                  className="w-full max-w-[760px] space-y-2 rounded-2xl border border-[#FACC15]/50 bg-[#FACC15]/[0.08] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <TeamEmblem
                        name={app.teamName}
                        clubId={app.teamId}
                        manifest={manifest}
                        size={26}
                      />
                      <span className="truncate text-[14px] font-black text-[#FACC15]">
                        {app.teamName} · {idx === 0 ? officerBadgeText(officer.approved) : officerBadgeText(app)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenOfficerApply()}
                      className="shrink-0 rounded-lg px-2 py-1 text-[11.5px] font-bold text-ink-3 transition-colors hover:text-slate-200"
                    >
                      권한 관리
                    </button>
                  </div>
                  {onOpenOfficerLineup ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        data-testid={
                          idx === 0 ? 'my-teams-officer-write-lineup' : `my-teams-officer-write-lineup-${idx}`
                        }
                        onClick={() => onOpenOfficerLineup(app, 'lineup')}
                        className="inline-flex min-h-[48px] min-w-0 items-center justify-center gap-1.5 rounded-xl bg-[#FACC15] px-3 text-[15px] font-black text-[#0B1120] transition-[filter] hover:brightness-105 active:scale-[0.98]"
                      >
                        ⚾ 오더지 쓰기
                      </button>
                      <button
                        type="button"
                        data-testid={
                          idx === 0 ? 'my-teams-officer-invite-members' : `my-teams-officer-invite-members-${idx}`
                        }
                        onClick={() => onOpenOfficerLineup(app, 'members')}
                        className="inline-flex min-h-[48px] min-w-0 items-center justify-center gap-1.5 rounded-xl border border-[#FACC15]/55 bg-[#0B1120]/70 px-3 text-[15px] font-black text-[#FACC15] transition-colors hover:bg-[#FACC15]/15 active:scale-[0.98]"
                      >
                        👥 팀원 초대
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenOfficerApply()}
                      className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#FACC15] px-3 text-[14px] font-black text-[#0B1120]"
                    >
                      {officerBadgeText(app)}
                    </button>
                  )}
                </div>
              ))
            ) : teams.length === 0 ? (
              <button
                type="button"
                onClick={() => onOpenOfficerApply()}
                data-testid="my-teams-officer-apply-link"
                className="min-h-[40px] w-full max-w-[420px] px-2 text-center text-[12px] leading-snug font-bold text-ink-3 transition-colors hover:text-ink-2"
              >
                {OFFICER_HOME_QUIET_LINK}
              </button>
            ) : null}
          </div>
        );
      })()}
      {/* 오더 알림 연결 지연 시 치악산 W 스피너 오버레이 */}
      <ActionLoadingOverlay
        label={connectingTeamId ? ACTION_LOADING_LABELS.pushConnect : null}
      />
    </section>
  );
}
