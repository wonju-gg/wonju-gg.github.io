import { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Check, Search, Star, X } from 'lucide-react';
import {
  buildTeamChoices,
  countMyTeamsByLeague,
  getMyTeams,
  sameTeam,
  setMyTeams,
  toMyTeam,
  toggleMyTeamInList,
  type MyTeam,
  type TeamChoice
} from '../myTeams';
import { getEmblemManifest } from '../dataClient';
import { loadTeamRankingsOfficial } from '../math/mathData';
import {
  PUSH_NOTICE,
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
import { isKakaoTalkInApp, openInExternalBrowser } from '../kakaoInApp';

// ============================================================================
// ★ 내 팀 선택 모달 — 북원 | 영서 로고 그리드에서 복수 선택(이중 등록 지원)
//   · 실제 게임원 공식 로고(public/emblems/*.webp) 96×96 WebP 재활용(TeamEmblem)
//   · 선택한 팀은 localStorage(wgg_my_teams_v1)에 저장 · 로그인 없음 · 개인정보 0
//   · 하단 🔔 선택한 팀 경기 알림 받기 스위치 — Web Push(미설정·미지원·iOS 미설치 안내 폴백)
// ============================================================================

type LeagueTab = '북원' | '영서';

export default function MyTeamsModal({
  open,
  onClose
}: {
  open: boolean;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogA11y(open, onClose, panelRef);

  const [choices, setChoices] = useState<TeamChoice[]>([]);
  const [manifest, setManifest] = useState<EmblemManifest | null>(null);
  const [loadingChoices, setLoadingChoices] = useState(false);
  const loadedRef = useRef(false);
  const aliveRef = useRef(true);

  const [selected, setSelected] = useState<MyTeam[]>(() => getMyTeams());
  const [tab, setTab] = useState<LeagueTab>('북원');
  const [query, setQuery] = useState('');
  const [pushWanted, setPushWanted] = useState(false);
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
    setPushWanted(push.enabled);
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

  // 푸시 상태가 바뀌면(권한 허용 등) 토글 표시를 맞춘다
  useEffect(() => {
    if (!pushState.canEnable && pushWanted) setPushWanted(false);
  }, [pushState.canEnable, pushWanted]);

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

  const toggleChoice = (choice: TeamChoice) => {
    setNoticeOverride(null);
    // 리그당 1팀 — 같은 리그의 다른 팀을 누르면 기존 팀이 새 팀으로 교체된다
    setSelected((prev) => toggleMyTeamInList(prev, toMyTeam(choice)));
  };

  const handlePushToggle = () => {
    if (pushWanted) {
      setPushWanted(false);
      setNoticeOverride(null);
      return;
    }
    const push = getPushSetupState();
    if (!push.canEnable) {
      // 미지원 · iOS 미설치 · 서버 미설정 · 권한 거부 → 켜지 않고 안내 문구만 보여 준다
      refreshPush();
      setNoticeOverride(push.notice);
      return;
    }
    setNoticeOverride(null);
    setPushWanted(true);
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    const nextTeams = selected.map((t) => ({ ...t }));
    setMyTeams(nextTeams);
    const teamIds = nextTeams.map((t) => t.clubId || t.name);

    let shouldClose = true;
    try {
      const push = getPushSetupState();
      if (pushWanted && push.canEnable) {
        let ok = push.enabled ? await updatePushTeams(teamIds) : false;
        if (!ok) {
          const result = await subscribeTeamPush(teamIds);
          ok = result.ok;
          if (!result.ok) {
            setNoticeOverride(result.notice);
            setPushWanted(false);
            shouldClose = false;
          }
        }
      } else if (!pushWanted && push.enabled) {
        await unsubscribePush();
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
  const pushOn = pushWanted;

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
        className="w-full sm:max-w-[680px] max-h-[92dvh] sm:max-h-[88vh] bg-[#0B1120] border border-line/80 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden outline-none wgg-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-line/80 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FACC15]/12 border border-[#FACC15]/35 flex items-center justify-center shrink-0">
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
        <div className="px-4 sm:px-5 pt-3">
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
              className="w-full h-11 bg-card-2 border border-line/80 focus:border-[#FACC15]/70 focus:ring-2 focus:ring-[#FACC15]/15 rounded-xl pl-9 pr-9 text-base sm:text-sm text-white placeholder:text-ink-3 outline-none transition-colors"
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
          <div className="mt-2 flex items-center justify-between gap-2 flex-wrap">
            <span
              data-testid="my-teams-selected-count"
              className={`inline-flex items-center min-h-[30px] px-2.5 rounded-lg border text-xs font-extrabold whitespace-nowrap tabular-nums ${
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
        <div className="px-4 sm:px-5 pt-3">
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
                  className={`h-10 px-2 rounded-lg text-sm font-extrabold whitespace-nowrap touch-manipulation transition-colors inline-flex items-center justify-center gap-1.5 ${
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
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 py-3">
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
                    aria-label={`${choice.name} ${active ? '선택 해제' : '선택'}`}
                    data-testid={`my-team-choice-${choice.clubId || choice.name}`}
                    onClick={() => toggleChoice(choice)}
                    className={`relative flex flex-col items-center gap-1.5 rounded-xl border px-1.5 py-2.5 min-h-[96px] transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                      active
                        ? 'border-[#FACC15] bg-[#FACC15]/10 ring-1 ring-[#FACC15]/45'
                        : 'border-line/70 bg-card-2/70 hover:border-white/25 hover:bg-white/[0.06]'
                    }`}
                  >
                    <TeamEmblem name={choice.name} clubId={choice.clubId} manifest={manifest} size={52} />
                    <span className="w-full text-center text-[11px] font-bold leading-tight text-slate-100 break-words">
                      {choice.name}
                    </span>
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

        {/* 하단: 푸시 알림 스위치 + 저장 */}
        <div className="border-t border-line/80 bg-[#0B1120] px-4 sm:px-5 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] sm:pb-4 space-y-3">
          <div className="rounded-xl bg-card-2/80 border border-line/70 px-3 py-2.5 flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p id="my-teams-push-label" className="text-[13px] font-extrabold text-white leading-snug flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-[#FACC15] shrink-0" aria-hidden="true" />
                선택한 팀 경기 알림 받기
              </p>
              <p data-testid="my-teams-push-schedule" className="mt-0.5 text-[11px] leading-snug text-ink-2">
                매주 화·금 09:00 · 구장/시간/1·3루(홈/원정) 안내 · 결과 알림 없음
              </p>
              <p
                data-testid="my-teams-push-notice"
                data-notice-kind={noticeOverride ? 'override' : pushState.noticeKind}
                className={`mt-0.5 text-[11px] leading-snug ${pushState.canEnable ? 'text-ink-3' : 'text-amber-200'}`}
              >
                {pushNotice}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={pushOn}
              aria-labelledby="my-teams-push-label"
              data-testid="my-teams-push-toggle"
              onClick={handlePushToggle}
              className={`relative shrink-0 w-[52px] h-[30px] rounded-full border transition-colors ${
                pushOn
                  ? 'bg-[#FACC15] border-[#FACC15]'
                  : 'bg-white/[0.08] border-line/90 hover:border-white/25'
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute top-1/2 -translate-y-1/2 w-[22px] h-[22px] rounded-full shadow transition-all ${
                  pushOn ? 'left-[26px] bg-[#0B1120]' : 'left-[3px] bg-slate-300'
                }`}
              />
            </button>
          </div>

          {kakaoInApp && (
            <div
              data-testid="my-teams-kakao-notice"
              className="rounded-xl bg-card-2/80 border border-gold/30 px-3 py-2.5 flex items-center gap-2"
            >
              <p className="min-w-0 flex-1 text-[11px] leading-snug text-amber-200">
                카톡 안에서는 알림(Web Push) 구독이 막혀요. 외부 브라우저에서 열어야 알림을 켤 수 있어요.
              </p>
              <button
                type="button"
                onClick={() => openInExternalBrowser()}
                data-testid="kakao-external-open-myteams"
                className="shrink-0 inline-flex items-center h-9 px-2.5 rounded-lg bg-gold text-[#0b1120] text-[11px] font-extrabold whitespace-nowrap transition-colors hover:bg-gold-soft active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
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
            className="w-full h-12 rounded-xl bg-[#FACC15] hover:brightness-105 active:scale-[0.99] motion-reduce:active:scale-100 text-[#0B1120] text-[15px] font-extrabold tracking-tight touch-manipulation transition disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]/70"
          >
            {saving ? '저장 중...' : selected.length > 0 ? `저장 (${selected.length}팀)` : '저장'}
          </button>
        </div>
      </div>
    </div>
  );
}
