import { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, BellOff, Check, Search, Star, X } from 'lucide-react';
import {
  buildTeamChoices,
  countMyTeamsByLeague,
  getMyTeams,
  pickMyTeamInList,
  removeMyTeamFromList,
  sameTeam,
  setMyTeams,
  toMyTeam,
  type MyTeam,
  type TeamChoice
} from '../myTeams';
import {
  applyPushSync,
  buildEffectiveNotifyMap,
  describeAlertSummary,
  getStoredNotifyMap,
  planPushSync,
  resolveTeamNotifyOn,
  setTeamNotifyMap,
  teamNotifyKey,
  type TeamNotifyMap
} from '../myTeamNotify';
import { getEmblemManifest } from '../dataClient';
import { loadTeamRankingsOfficial } from '../math/mathData';
import {
  getPushSetupState,
  subscribeTeamPush,
  unsubscribePush,
  updatePushTeams,
  usePushSetupState
} from '../webPush';
import { normalizeTeamKey, type EmblemManifest } from '../schedule';
import { TeamEmblem } from './ScheduleGameCard';
import { useDialogA11y } from './Shared';
import { BaseballSpinner } from './BaseballSpinner';
import { ACTION_LOADING_LABELS, ActionLoadingOverlay } from './ActionLoadingOverlay';
import { isKakaoTalkInApp, openInExternalBrowser } from '../kakaoInApp';
import {
  OFFICER_MODAL_LINK,
  useOfficerState,
  type OfficerApplication
} from '../officerAuth';
import { syncMemberPushWithMyTeams } from '../teamLineup';

// ============================================================================
// ★ 내 팀 선택 모달 — 북원 | 영서 로고 그리드에서 복수 선택(이중 등록 지원)
//   · 실제 게임원 공식 로고(public/emblems/*.webp) 96×96 WebP 재활용(TeamEmblem)
//   · 선택한 팀은 localStorage(wgg_my_teams_v1)에 저장 · 로그인 없음 · 개인정보 0
//   · 선택된 카드를 다시 눌러도 해제하지 않는다 — 해제는 하단 각 팀 행의 '× 삭제' 버튼으로만(저장 시 반영)
//   · 팀별 독립 알림 ON/OFF — 선택한 각 팀 행의 🔔 알림 ON/OFF 토글(wgg_my_teams_notify_v1)
//     · 알림 ON 팀 ID 만 push_subscriptions.team_ids 로 전달(둘 다 ON = 1건 묶어 발송 · 모두 OFF = 구독 해제)
//     · ★ 내 팀 전체(ON+OFF)는 push_subscriptions.all_team_ids 로 함께 전달 — 관리자 텔레그램 표시용(푸시 발송 X)
//     · Web Push 미설정·미지원·iOS 미설치·카톡 인앱 안내 폴백 유지
// ============================================================================

type LeagueTab = '북원' | '영서';

export default function MyTeamsModal({
  open,
  onClose,
  onOpenOfficerApply,
  onOpenOfficerLineup
}: {
  open: boolean;
  onClose: () => void;
  /** 감독·단장·총무 권한 신청 모달 열기 (미승인 시 하단 작은 링크 1줄) */
  onOpenOfficerApply?: () => void;
  /** 이미 승인된 운영진이면 권한 신청 대신 오더지 관리 바로 열기 */
  onOpenOfficerLineup?: (app: OfficerApplication) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogA11y(open, onClose, panelRef);
  const officer = useOfficerState();

  const [choices, setChoices] = useState<TeamChoice[]>([]);
  const [manifest, setManifest] = useState<EmblemManifest | null>(null);
  const [loadingChoices, setLoadingChoices] = useState(false);
  const loadedRef = useRef(false);
  const aliveRef = useRef(true);

  const [selected, setSelected] = useState<MyTeam[]>(() => getMyTeams());
  const [tab, setTab] = useState<LeagueTab>('북원');
  const [query, setQuery] = useState('');
  // 팀별 알림 초안(팀키 → boolean) — 저장 버튼을 누를 때 localStorage · Web Push 에 반영
  const [notifyDraft, setNotifyDraft] = useState<TeamNotifyMap>({});
  const [noticeOverride, setNoticeOverride] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [pushState, refreshPush] = usePushSetupState();
  // 2026-12-29: 카카오톡 인앱 브라우저에서는 Web Push 구독이 막혀 외부 브라우저 1탭 탈출 버튼을 띄운다.
  const kakaoInApp = useMemo(
    () => typeof navigator !== 'undefined' && isKakaoTalkInApp(navigator.userAgent),
    []
  );

  // 모달을 열 때마다 저장된 내 팀 · 푸시 상태를 다시 읽는다
  useEffect(() => {
    if (!open) return;
    const saved = getMyTeams();
    setSelected(saved);
    setQuery('');
    setNoticeOverride(null);
    setSaving(false);
    const push = getPushSetupState();
    refreshPush();
    // 기존 사용자 승계: 저장된 팀별 값이 없으면 전체 푸시가 켜져 있던 팀만 기본 ON
    setNotifyDraft(buildEffectiveNotifyMap(saved, getStoredNotifyMap(), push.enabled));
    const firstLeague = saved.find((t) => t.league === '영서') ? (saved.some((t) => t.league === '북원') || saved.every((t) => t.league !== '영서') ? '북원' : '영서') : '북원';
    setTab(firstLeague);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 팀 목록(공식 2026 팀 랭킹 + 게임원 로고 매핑) 지연 로드 — 첫 오픈 때 1회
  useEffect(() => {
    if (!open || loadedRef.current) return;
    loadedRef.current = true;
    setLoadingChoices(true);
    Promise.all([loadTeamRankingsOfficial().catch(() => null), getEmblemManifest().catch(() => null)])
      .then(([official, emblemManifest]) => {
        if (!aliveRef.current) return;
        setManifest(emblemManifest);
        setChoices(buildTeamChoices(official, emblemManifest));
      })
      .catch(() => undefined)
      .finally(() => {
        if (aliveRef.current) setLoadingChoices(false);
      });
  }, [open]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // 선택 목록 로드 후 — 옛 단일 내 팀(리그 미상)이 같은 이름의 공식 팀과 맞으면 club_id·리그·로고를 채운다
  useEffect(() => {
    if (choices.length === 0) return;
    setSelected((prev) => {
      let changed = false;
      const next = prev.map((t) => {
        if (t.clubId && t.league) return t;
        const match = choices.find((c) => sameTeam(c, t));
        if (!match) return t;
        changed = true;
        return toMyTeam(match);
      });
      return changed ? next : prev;
    });
  }, [choices]);

  const filtered = useMemo(() => {
    const q = normalizeTeamKey(query);
    return choices.filter((c) => {
      if (c.league !== tab) return false;
      if (!q) return true;
      return normalizeTeamKey(c.name).includes(q) || normalizeTeamKey(c.clubId).includes(q);
    });
  }, [choices, tab, query]);

  const tabCounts = useMemo(() => {
    const counts: Record<LeagueTab, number> = { 북원: 0, 영서: 0 };
    for (const c of choices) counts[c.league] += 1;
    return counts;
  }, [choices]);

  const isSelected = (choice: TeamChoice) => selected.some((t) => sameTeam(t, choice));

  const selectChoice = (choice: TeamChoice) => {
    setNoticeOverride(null);
    // 이미 선택된 팀을 다시 눌러도 해제하지 않는다(실수 해제 방지 — 해제는 하단 '삭제' 버튼으로만)
    if (isSelected(choice)) return;
    // 리그당 1팀 — 같은 리그의 다른 팀을 누르면 기존 팀이 새 팀으로 교체된다
    const next = pickMyTeamInList(selected, toMyTeam(choice));
    setSelected(next);
    // 새로 추가된 팀은 저장값 → 없으면 전체 푸시가 켜져 있을 때만 ON, 아니면 OFF
    setNotifyDraft((prev) =>
      buildEffectiveNotifyMap(next, { ...getStoredNotifyMap(), ...prev }, getPushSetupState().enabled)
    );
  };

  // 드래프트에서만 제외 — 하단 '저장' 을 눌러야 최종 반영되고, 닫으면 저장된 상태 그대로 유지된다
  const removeChoice = (team: MyTeam) => {
    setNoticeOverride(null);
    setSelected((prev) => removeMyTeamFromList(prev, team));
  };

  // 팀별 🔔 알림 ON/OFF — 켜려는데 켤 수 없는 환경이면 안내만 띄우고 OFF 유지
  const toggleTeamNotify = (team: MyTeam) => {
    const key = teamNotifyKey(team);
    if (!key) return;
    const cur = resolveTeamNotifyOn(team, notifyDraft, false);
    if (!cur) {
      const push = getPushSetupState();
      if (!push.canEnable) {
        refreshPush();
        setNoticeOverride(push.notice);
        return;
      }
    }
    setNoticeOverride(null);
    setNotifyDraft((prev) => ({ ...prev, [key]: !cur }));
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    const nextTeams = selected.map((t) => ({ ...t }));
    setMyTeams(nextTeams);
    const effMap = buildEffectiveNotifyMap(nextTeams, notifyDraft, false);
    const push = getPushSetupState();
    const plan = planPushSync(nextTeams, effMap, { enabled: push.enabled, canEnable: push.canEnable });

    let shouldClose = true;
    try {
      const res = await applyPushSync(plan, {
        subscribe: (ids, all) => subscribeTeamPush(ids, all),
        update: (ids, all) => updatePushTeams(ids, all),
        unsubscribe: () => unsubscribePush(),
        writeMap: (map) => setTeamNotifyMap(map)
      });
      if (!res.ok) {
        setNoticeOverride(res.notice || push.notice);
        // 저장 실패 → 화면 벨 상태를 실제 저장값으로 되돌린다
        setNotifyDraft(buildEffectiveNotifyMap(nextTeams, getStoredNotifyMap(), false));
        shouldClose = false;
      } else {
        // 로그인된 팀원이면 ★ 내 팀 알림 ON/OFF를 team_members.push_subscription(오더지 알림)에도 즉시 동기화
        await syncMemberPushWithMyTeams(nextTeams, (t) =>
          resolveTeamNotifyOn(t as MyTeam, effMap, false)
        );
      }
    } catch {
      // 알림 처리 실패가 팀 저장을 막지 않는다
    }
    refreshPush();
    setSaving(false);
    if (shouldClose) onClose();
  };

  if (!open) return null;

  const leagueCount = countMyTeamsByLeague(selected);
  const pushNotice = noticeOverride || pushState.notice;
  const alertSummary = describeAlertSummary(selected, notifyDraft);

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 wgg-fade-in"
      onClick={onClose}
      data-testid="my-teams-modal-backdrop"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="my-teams-modal-title"
        tabIndex={-1}
        data-testid="my-teams-modal"
        className="w-full sm:max-w-[680px] max-h-[96dvh] sm:max-h-[88vh] bg-[#0B1120] border border-line/80 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden outline-none wgg-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="px-4 sm:px-5 pt-2.5 pb-2 sm:pt-4 sm:pb-3 border-b border-line/80 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#FACC15]/12 border border-[#FACC15]/35 flex items-center justify-center shrink-0">
              <Star className="w-4 h-4 fill-[#FACC15] text-[#FACC15]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="my-teams-modal-title" className="text-base sm:text-[17px] font-extrabold text-white tracking-tight">
                ★ 내 팀 선택
              </h2>
              <p className="text-[11px] text-ink-3 leading-snug">
                북원·영서 둘 다 뛰는 이중 등록도 한 번에 고를 수 있어요
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            data-testid="my-teams-modal-close"
            className="shrink-0 inline-flex items-center justify-center w-10 h-10 -mr-1 -mt-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* 검색 */}
        <div className="px-4 sm:px-5 pt-2 sm:pt-3">
          <div className="relative">
            <Search className="w-4 h-4 text-ink-3 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="text"
              inputMode="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="팀 이름 검색"
              aria-label="팀 이름 검색"
              data-testid="my-teams-search"
              className="w-full h-10 sm:h-11 bg-card-2 border border-line/80 focus:border-[#FACC15]/70 focus:ring-2 focus:ring-[#FACC15]/15 rounded-xl pl-9 pr-9 text-base sm:text-sm text-white placeholder:text-ink-3 outline-none transition-colors"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="검색어 지우기"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-ink-3 hover:text-white"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="mt-1.5 sm:mt-2 flex items-center justify-between gap-2 flex-wrap">
            <span
              data-testid="my-teams-selected-count"
              className={`inline-flex items-center min-h-[26px] sm:min-h-[30px] px-2.5 rounded-lg border text-xs font-extrabold whitespace-nowrap tabular-nums ${
                selected.length > 0
                  ? 'bg-[#FACC15]/12 border-[#FACC15]/40 text-[#FACC15]'
                  : 'bg-card-2 border-line/80 text-ink-3'
              }`}
            >
              선택됨 {selected.length}팀 (북원 {leagueCount.bukwon} · 영서 {leagueCount.yeongseo})
            </span>
            <span className="text-[11px] font-bold text-ink-3 whitespace-nowrap">
              리그당 1팀씩 최대 2팀 선택 가능
            </span>
          </div>
        </div>

        {/* 북원 | 영서 탭 */}
        <div className="px-4 sm:px-5 pt-2 sm:pt-3">
          <div
            role="tablist"
            aria-label="리그 선택"
            className="grid grid-cols-2 gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl"
          >
            {(['북원', '영서'] as LeagueTab[]).map((league) => {
              const active = tab === league;
              const count = tabCounts[league];
              return (
                <button
                  key={league}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`my-teams-tab-${league === '북원' ? 'bukwon' : 'yeongseo'}`}
                  onClick={() => setTab(league)}
                  className={`h-9 sm:h-10 px-2 rounded-lg text-sm font-extrabold whitespace-nowrap touch-manipulation transition-colors inline-flex items-center justify-center gap-1.5 ${
                    active ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full ${league === '북원' ? 'bg-[#FACC15]' : 'bg-sky-400'} ${active ? 'opacity-100' : 'opacity-70'}`}
                  />
                  {league}
                  {count > 0 && (
                    <span className={`text-[11px] font-bold tabular-nums ${active ? 'text-slate-600' : 'text-ink-3'}`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* 로고 그리드 */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 py-2.5 sm:py-3">
          {loadingChoices && choices.length === 0 ? (
            <div className="py-10 inline-flex w-full items-center justify-center gap-2 text-sm text-ink-2" role="status">
              <BaseballSpinner size={16} />
              팀 목록을 불러오는 중...
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-ink-2">
              {query.trim() ? `'${query.trim()}'에 맞는 팀이 없습니다.` : '표시할 팀이 없습니다.'}
            </div>
          ) : (
            <div
              data-testid="my-teams-grid"
              className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-2.5"
            >
              {filtered.map((choice) => {
                const active = isSelected(choice);
                return (
                  <button
                    key={choice.clubId || choice.name}
                    type="button"
                    role="checkbox"
                    aria-checked={active}
                    aria-label={`${choice.name} ${active ? '선택됨' : '선택'}`}
                    data-testid={`my-team-choice-${choice.clubId || choice.name}`}
                    onClick={() => selectChoice(choice)}
                    className={`relative flex min-w-0 flex-col items-center gap-1.5 rounded-xl border px-1.5 py-2.5 min-h-[96px] transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                      active
                        ? 'border-[#FACC15] bg-[#FACC15]/10 ring-1 ring-[#FACC15]/45'
                        : 'border-line/70 bg-card-2/70 hover:border-white/25 hover:bg-white/[0.06]'
                    }`}
                  >
                    <TeamEmblem name={choice.name} clubId={choice.clubId} manifest={manifest} size={52} />
                    <span className="w-full text-center text-[11px] font-bold leading-tight text-slate-100 break-words">
                      {choice.name}
                    </span>
                    {active && resolveTeamNotifyOn(choice, notifyDraft, false) && (
                      <span
                        aria-hidden="true"
                        data-testid={`my-team-choice-notify-on-${choice.clubId || choice.name}`}
                        className="absolute left-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#FACC15]/15 border border-[#FACC15]/50 text-[#FACC15]"
                      >
                        <Bell className="w-3 h-3" strokeWidth={2.6} />
                      </span>
                    )}
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute right-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#FACC15] text-[#0B1120] shadow"
                      >
                        <Check className="w-3 h-3" strokeWidth={3} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 하단: 팀별 알림 ON/OFF + 안내 · 요약 + 저장 */}
        <div className="border-t border-line/80 bg-[#0B1120] px-4 sm:px-5 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] sm:pt-2.5 sm:pb-4 space-y-1.5 sm:space-y-2.5">
          {selected.length > 0 && (
            <div
              data-testid="my-team-alert-list"
              role="group"
              aria-label="선택한 팀 · 팀별 알림 ON/OFF · 삭제"
              className="rounded-xl bg-card-2/80 border border-line/70 p-1 sm:p-1.5 space-y-1"
            >
              {selected.map((team) => {
                const key = teamNotifyKey(team);
                const tid = team.clubId || team.name;
                const on = resolveTeamNotifyOn(team, notifyDraft, false);
                return (
                  <div
                    key={tid}
                    data-testid={`my-team-alert-row-${tid}`}
                    data-notify-on={on ? 'true' : 'false'}
                    className="flex items-center gap-1.5 min-h-[40px] sm:min-h-[42px] rounded-lg bg-white/[0.03] border border-line/60 pl-2 pr-1.5 py-0 sm:py-0.5"
                  >
                    <TeamEmblem name={team.name} clubId={team.clubId} manifest={manifest} size={26} />
                    <span className="min-w-0 flex-1 truncate text-[12px] font-extrabold leading-tight">
                      {team.league && (
                        <span
                          data-testid={`my-team-alert-league-${tid}`}
                          className={team.league === '북원' ? 'text-[#FACC15]' : 'text-sky-300'}
                        >
                          {team.league}:{' '}
                        </span>
                      )}
                      <span className="text-white">{team.name}</span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      aria-label={`${team.name} 알림 ${on ? '끄기' : '켜기'}`}
                      data-testid={`my-team-alert-toggle-${tid}`}
                      onClick={() => toggleTeamNotify(team)}
                      className={`shrink-0 inline-flex items-center gap-1 h-9 min-h-[36px] px-2 rounded-lg border text-[11px] font-extrabold whitespace-nowrap touch-manipulation transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                        on
                          ? 'border-[#FACC15]/55 bg-[#FACC15]/15 text-[#FACC15]'
                          : 'border-line/80 bg-white/[0.04] text-slate-300 hover:border-[#FACC15]/45 hover:text-white'
                      }`}
                    >
                      {on ? (
                        <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {on ? '알림 ON' : '알림 OFF'}
                    </button>
                    <button
                      type="button"
                      aria-label={`${team.league ? `${team.league} ` : ''}${team.name} 삭제`}
                      data-testid={`my-team-remove-${tid}`}
                      onClick={() => removeChoice(team)}
                      className="shrink-0 inline-flex items-center justify-center gap-0.5 h-9 min-h-[36px] px-2 rounded-lg border border-rose-400/45 bg-rose-500/10 text-[11px] font-extrabold text-rose-200 whitespace-nowrap touch-manipulation transition-colors hover:bg-rose-500/20 hover:text-white active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/60"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" strokeWidth={2.6} />
                      삭제
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="rounded-xl bg-card-2/80 border border-line/70 px-2.5 py-1.5 sm:px-3 sm:py-2 space-y-0.5">
            <p data-testid="my-teams-push-schedule" className="text-[11px] leading-snug text-ink-2">
              매주 화·금 09:00 · 구장/시간/1·3루(홈/원정) 안내 · 결과 알림 없음
            </p>
            <p
              data-testid="my-teams-alert-summary"
              data-alert-count={alertSummary.count}
              className={`text-[12px] font-extrabold leading-snug tabular-nums ${
                alertSummary.count > 0 ? 'text-[#FACC15]' : 'text-ink-3'
              }`}
            >
              {alertSummary.label}
              {alertSummary.count === 0 && selected.length > 0 && (
                <span className="font-bold text-ink-3"> · 팀별 🔔를 켜면 알림을 받아요</span>
              )}
            </p>
            {(noticeOverride || !pushState.canEnable) && (
              <p
                data-testid="my-teams-push-notice"
                data-notice-kind={noticeOverride ? 'override' : pushState.noticeKind}
                className="text-[11px] leading-snug text-amber-200"
              >
                {pushNotice}
              </p>
            )}
          </div>

          {kakaoInApp && (
            <div
              data-testid="my-teams-kakao-notice"
              className="rounded-xl bg-card-2/80 border border-gold/30 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2"
            >
              <p className="min-w-0 flex-1 text-[11.5px] leading-snug text-amber-200">
                카톡 안에서는 알림(Web Push) 구독이 막혀요. 외부 브라우저에서 열어야 알림을 켤 수 있어요.
              </p>
              <button
                type="button"
                onClick={() => openInExternalBrowser()}
                data-testid="kakao-external-open-myteams"
                className="shrink-0 w-full sm:w-auto inline-flex items-center justify-center min-h-[40px] sm:h-9 px-3 rounded-lg bg-gold text-[#0b1120] text-[12px] sm:text-[11px] font-extrabold whitespace-nowrap touch-manipulation transition-colors hover:bg-gold-soft active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
              >
                외부 브라우저(Chrome/Safari)로 열기
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              void handleSave();
            }}
            disabled={saving}
            data-testid="my-teams-save"
            className="w-full h-11 sm:h-12 rounded-xl bg-[#FACC15] hover:brightness-105 active:scale-[0.99] motion-reduce:active:scale-100 text-[#0B1120] text-[15px] font-extrabold tracking-tight touch-manipulation transition disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]/70"
          >
            {saving ? '저장 중...' : selected.length > 0 ? `저장 (${selected.length}팀)` : '저장'}
          </button>

          {/* 승인된 운영진이면 권한 신청 링크를 숨기고 오더지 관리 바로가기만 표시 */}
          {officer.approved && onOpenOfficerLineup ? (
            <button
              type="button"
              data-testid="my-teams-officer-lineup-link"
              onClick={() => {
                onClose();
                onOpenOfficerLineup(officer.approved!);
              }}
              className="mx-auto block min-h-[36px] sm:min-h-[40px] w-full rounded-xl border border-gold/40 bg-gold/10 px-3 text-center text-[13px] leading-snug font-black text-gold transition-colors hover:bg-gold/20"
            >
              ⚾ {officer.approved.teamName} 오더지 쓰기 · 팀원 관리 →
            </button>
          ) : onOpenOfficerApply && !officer.approved ? (
            <button
              type="button"
              data-testid="my-teams-officer-apply-link"
              onClick={() => {
                onClose();
                onOpenOfficerApply();
              }}
              className="mx-auto block min-h-[32px] sm:min-h-[36px] w-full px-2 text-center text-[12px] leading-snug font-bold text-ink-3 transition-colors hover:text-ink-2"
            >
              {OFFICER_MODAL_LINK}
            </button>
          ) : null}
        </div>
      </div>
      {/* 저장(알림 구독·동기화 포함) 지연 시 치악산 W 스피너 오버레이 — 중복 탭 차단 */}
      <ActionLoadingOverlay label={saving ? ACTION_LOADING_LABELS.myTeamsSave : null} />
    </div>
  );
}
