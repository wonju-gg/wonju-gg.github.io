import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ExternalLink, LogOut, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { TeamEmblem } from './ScheduleGameCard';
import {
  APPLYABLE_OFFICER_ROLES,
  OFFICER_APPLY_FORM_TITLE,
  OFFICER_APPLY_GUIDE,
  OFFICER_APPLY_LOGIN_NOTE,
  OFFICER_APPLY_SUBMIT_LABEL,
  OFFICER_APPLY_SUBMITTING_LABEL,
  OFFICER_APPLY_TITLE,
  OFFICER_AUTO_REFRESH_COOLDOWN_MS,
  OFFICER_INVALID_INPUT_MESSAGE,
  OFFICER_KAKAO_LOGIN_LABEL,
  OFFICER_LIST_ERROR_MESSAGE,
  OFFICER_LOGIN_EXPIRED_MESSAGE,
  OFFICER_LOGIN_REQUIRED_MESSAGE,
  OFFICER_LOGOUT_LABEL,
  OFFICER_NO_TEAMS_MESSAGE,
  OFFICER_OPEN_LINEUP_LABEL,
  OFFICER_OPEN_LINEUP_NOTE,
  OFFICER_PUSH_CHROME_LABEL,
  OFFICER_PUSH_DENIED_MESSAGE,
  OFFICER_PUSH_ENABLE_FAILED_MESSAGE,
  OFFICER_PUSH_ENABLE_LABEL,
  OFFICER_PUSH_ENABLING_LABEL,
  OFFICER_PUSH_FALLBACK_NOTE,
  OFFICER_PUSH_GRANTED_LABEL,
  OFFICER_PUSH_HINT_MESSAGE,
  OFFICER_PUSH_IOS_INSTALL_MESSAGE,
  OFFICER_PUSH_KAKAO_MESSAGE,
  OFFICER_PUSH_NOT_CONFIGURED_MESSAGE,
  OFFICER_PUSH_READY_LABEL,
  OFFICER_PUSH_READY_MESSAGE,
  OFFICER_PUSH_UNSUPPORTED_MESSAGE,
  OFFICER_REAPPLY_GUIDE_MESSAGE,
  OFFICER_ROLE_LABELS,
  OFFICER_SESSION_EVENT,
  addOfficerTeamToMyTeams,
  buildKakaoLoginUrl,
  clearKakaoSession,
  deleteOfficerApplication,
  dispatchOfficerChanged,
  ensureFreshKakaoSession,
  fetchMyApplications,
  findApprovedOfficer,
  loadKakaoSession,
  canOfferOfficerPush,
  getOfficerPushState,
  normalizePushSubscription,
  officerBadgeText,
  officerMyTeamAutoAddedNote,
  officerStatusText,
  readCurrentPushSubscription,
  resignOfficerRole,
  resolveOfficerInitialTeam,
  resolveOfficerTeamId,
  submitOfficerApplication,
  updateMyOfficerPush,
  type KakaoSession,
  type OfficerApplication,
  type OfficerPushState,
  type OfficerRole
} from '../officerAuth';
import { buildKakaoExternalUrl } from '../kakaoInApp';
import { getMyTeams, setMyTeams, type MyTeam } from '../myTeams';
import { getMyTeamPlayer } from '../myTeamPlayer';
import { ensurePushSubscription } from '../webPush';
import { getEmblemManifest, getTeamOfficers } from '../dataClient';
import {
  applyRoleForOfficerLabel,
  findTeamOfficers,
  matchTeamOfficerName,
  selectRosterOfficers,
  type TeamOfficer,
  type TeamOfficersData
} from '../teamOfficers';
import { sortTeamsForSelect, type RosterTeam } from '../adminLineup';
import { normalizeTeamKey, resolveEmblemSrc, type EmblemManifest } from '../schedule';
import { useDialogA11y } from './Shared';
import { ACTION_LOADING_LABELS, ActionLoadingOverlay, useActionLoading } from './ActionLoadingOverlay';

// ============================================================================
// 감독·단장 권한 신청 모달 — 카카오 로그인 + officer_applications 실연동
//   · 큰 글씨 모달(createPortal(document.body) · z-[130]): 50~60대 형님들 기준.
//   · 미로그인: 제목 + 쉬운 안내 1줄 + 노란 카카오 버튼 `카카오로 시작하기`
//     (#FEE500 · 글자 #191919 · min-h-[54px]) → Supabase 카카오 OAuth 로 이동.
//   · 로그인 완료: 내 신청 상태 목록(⏳ 승인 대기 중 / ✅ {팀} {직책} 승인됨 /
//     ❌ 반려됨 / 권한 해제됨) + 승인된 임원이면 `오더지 작성 열기` 안내 버튼 +
//     신규 신청 폼(커스텀 팀 선택 · 감독/단장 2버튼 · 내 이름 + 조용한 이름 선택(락커룸 등록 이름만) · `신청하기`) + `로그아웃`.
//   · 2026-12-30: 큰 금색 락커룸 등록 배너·자동 입력 확인 박스 제거 → `내 이름` 입력칸 아래
//     차분한 다크 선택지(락커룸 등록 이름 칩만 · 별도 입력 버튼 없음). 비로그인 상태에선 임원 이름을 불러오지도, 보여 주지도 않는다.
//     `내 이름` 입력칸은 그대로 입력 가능 — 등록 임원이 없는 팀도 이름을 직접 적어 신청할 수 있다.
//   · 2026-12-29: 구식 흰색 네이티브 select 박스 제거 → 럭셔리 다크 네이비
//     `북원 | 영서` 2탭 + 팀 로고(TeamEmblem) 커스텀 바텀시트(createPortal · z-[140]).
//     안드로이드 기본 라디오 창 대신 다크 UI 그대로, 탭 한 번 = 선택 즉시 반영 & 시트 자동 닫힘.
//   · URL ?apply=officer 로 진입하면 App(wonju.tsx)이 이 모달을 자동으로 연다.
//     닫으면 App 이 ?apply= 를 주소에서 정리한다.
//   · 로그인 토큰(wgg_kakao_session_v1)은 이 기기 localStorage 에만 보관한다.
// ============================================================================

export const OFFICER_APPLY_TRUST_NOTE = '신청하면 관리자가 텔레그램으로 본인 확인 후 승인해요';

type OfficerLeagueTab = '북원' | '영서';
const OFFICER_LEAGUE_TABS: OfficerLeagueTab[] = ['북원', '영서'];
const OFFICER_LEAGUE_TAB_TESTID: Record<OfficerLeagueTab, string> = {
  북원: 'bukwon',
  영서: 'yeongseo'
};

/** 팀의 리그 표기 — '영서'만 영서, 나머지(빈 값 포함)는 북원으로 본다 */
function leagueOfTeam(team: { league?: string } | null | undefined): OfficerLeagueTab {
  return team?.league === '영서' ? '영서' : '북원';
}

export type OfficerApplyModalProps = {
  /** 열림 여부 */
  open: boolean;
  /** 최신 시즌 팀 목록 (팀 드롭다운 — 북원/영서) */
  teams?: RosterTeam[];
  /** 팀 전력 화면 등에서 눌렀을 때 자동 선택할 팀명 */
  initialTeamName?: string | null;
  /** 승인된 운영진이 `오더지 작성 열기`를 눌렀을 때 실제 오더지 관리 화면 열기 */
  onOpenLineup?: (app: OfficerApplication) => void;
  onClose: () => void;
};

export default function OfficerApplyModal({
  open,
  teams,
  initialTeamName,
  onOpenLineup,
  onClose
}: OfficerApplyModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogA11y(open, onClose, panelRef);

  const [session, setSession] = useState<KakaoSession | null>(() => loadKakaoSession());
  const [apps, setApps] = useState<OfficerApplication[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsError, setAppsError] = useState<string | null>(null);
  // 반려·해제 카드 `× 삭제` — 진행 중 id · 실패 안내 1줄
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // 자동 새로고침(visibilitychange · focus) 1.5초 쿨다운 타임스탬프
  const lastRefreshAtRef = useRef(0);
  // 카카오 OAuth 이동 — 누르는 즉시 W 스피너 오버레이(pageshow · visibilitychange · 10초 안전 해제)
  const kakaoLoading = useActionLoading({ autoRelease: true });

  const [teamName, setTeamName] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [leagueTab, setLeagueTab] = useState<OfficerLeagueTab>('북원');
  const pickerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const pickerPanelRef = useRef<HTMLDivElement | null>(null);
  const [role, setRole] = useState<OfficerRole | ''>('');
  const [applicantName, setApplicantName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<{
    kind: 'ok' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [lineupNote, setLineupNote] = useState(false);
  // `★ 내 팀` → 권한 신청 기본값 자동 세팅 · 신청 성공 → `★ 내 팀` 자동 등록 1줄 안내
  const [myTeamNote, setMyTeamNote] = useState<string | null>(null);
  // 이번에 연 모달에서 `★ 내 팀` 기본값으로 채운 팀 — 팀 목록이 늦게 와도 이어서 맞춘다
  const autoMyTeamsRef = useRef<MyTeam[] | null>(null);
  // 사용자가 직접 팀을 바꾼 뒤에는 자동 기본값으로 덮어쓰지 않는다
  const userPickedTeamRef = useRef(false);
  const [manifest, setManifest] = useState<EmblemManifest | null>(null);
  // 신청자 기기 Web Push 구독 — 있으면 신청 본문 push_subscription 에 함께 저장된다.
  const [pushSub, setPushSub] = useState<Record<string, unknown> | null>(null);
  const [pushState, setPushState] = useState<OfficerPushState>(() => getOfficerPushState());
  const [pushEnabling, setPushEnabling] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  // 승인된 본인 권한 내려놓기(2단계 확인) · 승인 후 추가 팀 신청 폼 접기
  const [confirmResignId, setConfirmResignId] = useState<string | null>(null);
  const [resigningId, setResigningId] = useState<string | null>(null);
  const [showExtraForm, setShowExtraForm] = useState(false);
  const [pendingPushId, setPendingPushId] = useState<string | null>(null);
  // 게임원 락커룸 구단 임원(감독·단장) — 로그인 후에만 lazy fetch(캐시) · 조용한 이름 선택지
  const [officersData, setOfficersData] = useState<TeamOfficersData | null>(null);

  const sortedTeams = useMemo(
    () => sortTeamsForSelect(Array.isArray(teams) ? teams : []),
    [teams]
  );
  // `북원 | 영서` 2탭 — 원칙적으로 리그 분리(원야회 북원 · 원야회S 영서처럼 이름이 달라도 정확히 구분).
  // 리그 표기가 비어 있는 팀은 어느 탭에서도 찾을 수 있게 양쪽에 둔다.
  const leagueTeams = useMemo(() => {
    const buckets: Record<OfficerLeagueTab, RosterTeam[]> = { 북원: [], 영서: [] };
    for (const team of sortedTeams) {
      if (!team.league) {
        buckets.북원.push(team);
        buckets.영서.push(team);
        continue;
      }
      buckets[leagueOfTeam(team)].push(team);
    }
    return buckets;
  }, [sortedTeams]);
  const selectedTeam = useMemo(
    () => sortedTeams.find((t) => t.name === teamName) ?? null,
    [sortedTeams, teamName]
  );
  const selectedLeague = leagueOfTeam(selectedTeam);
  // 선택 팀의 게임원 락커룸 임원(감독·단장) — 직책을 고르면 그 직책만, 고르기 전에는 감독·단장 모두
  const rosterTeam = useMemo(
    () => findTeamOfficers(officersData, selectedTeam?.clubId, teamName),
    [officersData, selectedTeam, teamName]
  );
  const rosterRoleLabel = role ? OFFICER_ROLE_LABELS[role] : '';
  const rosterChips = useMemo(
    () => selectRosterOfficers(rosterTeam, rosterRoleLabel || null),
    [rosterTeam, rosterRoleLabel]
  );
  // 이름만 조용히 — 같은 이름이 감독·단장에 겹치면 한 번만
  const rosterNames = useMemo(() => {
    const seen = new Set<string>();
    const list: TeamOfficer[] = [];
    for (const officer of rosterChips) {
      if (seen.has(officer.name)) continue;
      seen.add(officer.name);
      list.push(officer);
    }
    return list;
  }, [rosterChips]);
  // 락커룸에 감독·단장이 1명 이상 등록된 팀 — `내 이름` 입력칸을 잠그고 등록 이름 칩에서만 고르게 한다
  const rosterAll = useMemo(() => selectRosterOfficers(rosterTeam, null), [rosterTeam]);
  const rosterLocked = rosterAll.length > 0;
  const rosterRoleEmpty = Boolean(role && rosterLocked && rosterNames.length === 0);

  const kakaoLoginUrl = useMemo(() => buildKakaoLoginUrl(), []);

  const approved = useMemo(() => findApprovedOfficer(apps), [apps]);
  // 팀 지정 진입(★ 내 팀 카드 · 팀 전력) — 그 팀에 아직 승인된 권한이 없으면(미신청·승인 대기)
  // 추가 신청 폼을 바로 펼져 지정한 팀이 기본 선택된 상태를 즉시 보여 준다.
  // · 이미 승인된 팀 그 자체로 열었으면(예: `권한 관리`) 기존처럼 폼은 숨김 유지
  const explicitTeamKey = normalizeTeamKey(String(initialTeamName ?? '').trim());
  const explicitApplyForm = Boolean(
    explicitTeamKey &&
      approved &&
      !apps.some(
        (a) => a.status === 'approved' && normalizeTeamKey(a.teamName) === explicitTeamKey
      )
  );

  const loadMyApplications = useCallback(async (current: KakaoSession | null) => {
    if (!current) {
      setApps([]);
      setAppsError(null);
      setAppsLoading(false);
      return;
    }
    setAppsLoading(true);
    setAppsError(null);
    try {
      const fresh = await ensureFreshKakaoSession(current);
      if (!fresh) {
        setApps([]);
        setAppsError(OFFICER_LOGIN_EXPIRED_MESSAGE);
        return;
      }
      const list = await fetchMyApplications(fresh);
      setApps(list);
    } catch (err) {
      setApps([]);
      setAppsError(err instanceof Error && err.message ? err.message : OFFICER_LIST_ERROR_MESSAGE);
    } finally {
      setAppsLoading(false);
    }
  }, []);

  // 열릴 때마다 폼을 비우고 저장된 카카오 세션을 다시 읽는다.
  // `★ 내 팀`(wgg_my_teams_v1)이 저장돼 있으면 첫 팀(북원 우선, 없으면 영서)을 팀 선택 기본값으로 1회 세팅한다.
  // · 모달이 열린 뒤 사용자가 직접 팀을 바꾼 선택은 그대로 유지된다(렌더마다 덮어쓰지 않음).
  useEffect(() => {
    if (!open) return;
    const myTeams = getMyTeams();
    const initial = resolveOfficerInitialTeam(myTeams, sortedTeams);
    autoMyTeamsRef.current = initial ? myTeams : null;
    userPickedTeamRef.current = false;
    setTeamName(initial ? initial.name : '');
    setPickerOpen(false);
    setLeagueTab(initial ? initial.league : '북원');
    setRole('');
    setApplicantName('');
    setSubmitMessage(null);
    setMyTeamNote(null);
    setLineupNote(false);
    setShowExtraForm(false);
    setAppsError(null);
    setDeleteError(null);
    setDeletingId(null);
    setPushSub(null);
    setPushMessage(null);
    setPushState(getOfficerPushState());
    setPushEnabling(false);
  }, [open]);

  // 팀 전력 등 특정 팀 컨텍스트에서 열렸으면 해당 팀을 자동 선택한다.
  useEffect(() => {
    if (!open) return;
    const explicit = String(initialTeamName ?? '').trim();
    if (!explicit) return;
    const explicitMatch =
      sortedTeams.find((t) => t.name === explicit) ?? { name: explicit, league: '' };
    autoMyTeamsRef.current = null;
    userPickedTeamRef.current = true;
    setTeamName(explicitMatch.name);
    setLeagueTab(leagueOfTeam(explicitMatch));
  }, [open, initialTeamName, sortedTeams]);

  // `★ 내 팀` 기본값이 팀 목록보다 먼저 읽혔거나 이름 표기가 조금 다르면, 팀 목록이 준비됐을 때
  // club_id(또는 정규화 팀명)로 같은 팀을 찾아 실제 목록의 이름·리그로 맞춘다.
  // · 사용자가 직접 고른 뒤에는 건드리지 않는다.
  useEffect(() => {
    if (!open || userPickedTeamRef.current) return;
    const myTeams = autoMyTeamsRef.current;
    if (!myTeams) return;
    const initial = resolveOfficerInitialTeam(myTeams, sortedTeams);
    if (!initial) return;
    setTeamName((prev) => (prev === initial.name ? prev : initial.name));
    setLeagueTab(initial.league);
  }, [open, sortedTeams]);

  const openPicker = useCallback(() => {
    setLeagueTab(leagueOfTeam(sortedTeams.find((t) => t.name === teamName) ?? null));
    setPickerOpen(true);
  }, [sortedTeams, teamName]);

  const closePicker = useCallback(() => {
    setPickerOpen(false);
    pickerTriggerRef.current?.focus({ preventScroll: true });
  }, []);

  const chooseTeam = useCallback((team: RosterTeam) => {
    userPickedTeamRef.current = true;
    setTeamName(team.name);
    // 팀을 바꾸면 이전 팀에서 고른 이름은 지운다 — 새 팀 로스터·`★ 내 팀` 내 이름 기준으로 다시 고른다
    setApplicantName('');
    setSubmitMessage(null);
    setMyTeamNote(null);
    setPickerOpen(false);
    pickerTriggerRef.current?.focus({ preventScroll: true });
  }, []);

  // 조용한 이름 선택 — 탭하면 내 이름 입력칸에 이름만 채운다 (+ 직책을 아직 안 골랐으면 그 직책도 조용히 선택)
  const handlePickRosterOfficer = useCallback(
    (officer: TeamOfficer) => {
      setApplicantName(officer.name);
      setSubmitMessage(null);
      const mapped = applyRoleForOfficerLabel(officer.role);
      if (!role && mapped) setRole(mapped);
    },
    [role]
  );

  // 시트가 열려 있는 동안: 패널로 포커스 · Escape 닫기 · Tab 가둠.
  // 모달(useDialogA11y)의 document 버블 리스너보다 먼저(캡처) 가로채 Escape 가 모달까지 닫히지 않게 한다.
  useEffect(() => {
    if (!pickerOpen) return;
    const panel = pickerPanelRef.current;
    panel?.focus({ preventScroll: true });
    const focusablesOf = (el: HTMLElement) =>
      Array.from(
        el.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((node) => node.offsetParent !== null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePicker();
        return;
      }
      if (e.key === 'Tab' && pickerPanelRef.current) {
        e.stopPropagation();
        const nodes = focusablesOf(pickerPanelRef.current);
        if (nodes.length === 0) {
          e.preventDefault();
          return;
        }
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || active === pickerPanelRef.current) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [pickerOpen, closePicker]);

  // 해제·반려 카드 `× 삭제` — 공용 헬퍼(RLS officer_apps_self_delete_closed)로 DELETE →
  // 성공하면 목록에서 즉시 제거, 실패하면 짧은 안내 1줄.
  const handleDeleteApplication = useCallback(
    async (app: OfficerApplication) => {
      if (!session || deletingId) return;
      setDeletingId(app.id);
      setDeleteError(null);
      try {
        const fresh = await ensureFreshKakaoSession(session);
        const active = fresh ?? session;
        const res = await deleteOfficerApplication(active, app.id);
        if (res.ok) {
          setApps((prev) => prev.filter((a) => a.id !== app.id));
        } else {
          if (res.status === 401) {
            clearKakaoSession();
            setSession(null);
          }
          setDeleteError(res.message);
        }
      } finally {
        setDeletingId(null);
      }
    },
    [session, deletingId]
  );

  // 앱·탭 복귀(visibilitychange visible · window focus) 자동 새로고침 + 수동 `↻ 새로고침` 버튼 공용.
  // 자동 호출은 1.5초 쿨다운 — 텔레그램에서 돌아올 때 두 이벤트가 함께 와도 요청은 1번만 나간다.
  const refreshMyApplications = useCallback(
    (force: boolean) => {
      if (!session) return;
      const now = Date.now();
      if (!force && now - lastRefreshAtRef.current < OFFICER_AUTO_REFRESH_COOLDOWN_MS) return;
      lastRefreshAtRef.current = now;
      setDeleteError(null);
      const stored = loadKakaoSession() ?? session;
      void loadMyApplications(stored);
      // 푸시 구독 상태·권한 상태도 함께 다시 읽는다.
      void readCurrentPushSubscription().then((sub) => setPushSub(sub));
      setPushState(getOfficerPushState());
    },
    [session, loadMyApplications]
  );

  // 모달이 열려 있고 로그인된 동안 — 앱에서 돌아오면 내 신청 상태를 자동으로 다시 읽는다.
  useEffect(() => {
    if (!open || !session) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshMyApplications(false);
    };
    const onFocus = () => {
      refreshMyApplications(false);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocus);
    };
  }, [open, session, refreshMyApplications]);

  // 열려 있는 동안 세션을 동기화하고, 내 신청 목록을 불러온다(세션이 있을 때만 요청).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const sync = async () => {
      const stored = loadKakaoSession();
      if (!alive) return;
      setSession(stored);
      await loadMyApplications(stored);
    };
    void sync();
    const onChange = () => {
      void sync();
    };
    window.addEventListener(OFFICER_SESSION_EVENT, onChange);
    window.addEventListener('storage', onChange);
    return () => {
      alive = false;
      window.removeEventListener(OFFICER_SESSION_EVENT, onChange);
      window.removeEventListener('storage', onChange);
    };
  }, [open, loadMyApplications]);

  // 게임원 락커룸 임원 정보 — 로그인한 뒤에만 lazy fetch(모듈 캐시 1회) · 실패해도 내 이름 입력 흐름은 그대로
  // · 비로그인 상태에서는 임원 데이터를 요청하지도, DOM 에 이름을 그리지도 않는다.
  useEffect(() => {
    if (!open || !session) return;
    let alive = true;
    getTeamOfficers()
      .then((data) => {
        if (alive) setOfficersData(data);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open, session]);

  // `★ 내 팀`에서 고른 내 이름이 이 팀의 락커룸 감독·단장과 일치하면 이름(과 직책)을 미리 선택해 둔다
  useEffect(() => {
    if (!open || !session || !rosterTeam) return;
    const stored = getMyTeamPlayer({ clubId: selectedTeam?.clubId, name: teamName });
    if (!stored) return;
    const hit = matchTeamOfficerName(rosterTeam, stored.name);
    if (!hit) return;
    setApplicantName((prev) => (prev.trim() ? prev : hit.name));
    setRole((prev) => prev || applyRoleForOfficerLabel(hit.role) || '');
  }, [open, session, rosterTeam, selectedTeam, teamName]);

  // 팀명 → team_id(게임원 club_id) 매핑용 — 엠블럼 매니페스트는 열릴 때 한 번만(실패해도 안전).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    getEmblemManifest()
      .then((m) => {
        if (alive) setManifest(m);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open]);

  // 로그인 상태로 열릴 때 이 기기의 푸시 구독 여부를 읽어 안내 1줄을 고른다.
  useEffect(() => {
    if (!open || !session) {
      setPushSub(null);
      setPushMessage(null);
      return;
    }
    let alive = true;
    setPushMessage(null);
    setPushState(getOfficerPushState());
    readCurrentPushSubscription().then((sub) => {
      if (alive) setPushSub(sub);
    });
    return () => {
      alive = false;
    };
  }, [open, session]);

  // `알림 켜기` — 기존 공용 구독 흐름(권한 → /sw.js → PushManager) 재사용 · push_subscriptions 에는 쓰지 않는다.
  const handleEnablePush = useCallback(async () => {
    if (pushEnabling) return;
    setPushEnabling(true);
    setPushMessage(null);
    try {
      const res = await ensurePushSubscription();
      if (!res.ok) {
        setPushMessage(res.notice || OFFICER_PUSH_ENABLE_FAILED_MESSAGE);
        return;
      }
      const sub = await readCurrentPushSubscription();
      setPushSub(sub);
      if (!sub) setPushMessage(OFFICER_PUSH_ENABLE_FAILED_MESSAGE);
    } catch {
      setPushMessage(OFFICER_PUSH_ENABLE_FAILED_MESSAGE);
    } finally {
      setPushState(getOfficerPushState());
      setPushEnabling(false);
    }
  }, [pushEnabling]);

  const handleLogout = useCallback(() => {
    clearKakaoSession();
    setSession(null);
    setApps([]);
    setAppsError(null);
    setPickerOpen(false);
    setTeamName('');
    setRole('');
    setApplicantName('');
    setSubmitMessage(null);
    setMyTeamNote(null);
    setLineupNote(false);
    autoMyTeamsRef.current = null;
    userPickedTeamRef.current = false;
  }, []);

  const handleSubmit = useCallback(async () => {
    if (submitting) return;
    if (!session) {
      setSubmitMessage({ kind: 'error', text: OFFICER_LOGIN_REQUIRED_MESSAGE });
      return;
    }
    const selectedTeam = sortedTeams.find((t) => t.name === teamName) ?? null;
    const teamId = resolveOfficerTeamId(teamName, manifest, selectedTeam?.clubId);
    if (!teamName || !teamId || !role || !applicantName.trim()) {
      setSubmitMessage({ kind: 'error', text: OFFICER_INVALID_INPUT_MESSAGE });
      return;
    }
    setSubmitting(true);
    setSubmitMessage(null);
    // 사용자 제스처(신청하기 클릭) 안에서 OS 알림 허용 팝업을 즉시 요청한다 → 허용되면 구독을 신청에 함께 저장.
    // · ready(default) 상태에서만 · 거절/닫아도 신청 자체는 막지 않고 그대로 진행한다.
    const gesturePush =
      getOfficerPushState().kind === 'ready' ? ensurePushSubscription().catch(() => null) : null;
    try {
      const fresh = await ensureFreshKakaoSession(session);
      const active = fresh ?? session;
      let pushSubscription: Record<string, unknown> | null = null;
      if (gesturePush) {
        const pushRes = await gesturePush;
        if (pushRes?.ok && pushRes.subscription) {
          try {
            pushSubscription =
              typeof pushRes.subscription.toJSON === 'function'
                ? normalizePushSubscription(pushRes.subscription.toJSON())
                : null;
          } catch {
            pushSubscription = null;
          }
        }
      }
      // 신청 직전 이 기기의 구독 객체를 다시 읽어 함께 전송한다(없으면 생략).
      if (!pushSubscription) pushSubscription = await readCurrentPushSubscription();
      const res = await submitOfficerApplication(active, {
        teamId,
        teamName,
        role,
        applicantName,
        pushSubscription
      });
      if (res.ok) {
        if (pushSubscription) setPushSub(pushSubscription);
        setPushState(getOfficerPushState());
        const created = res.application;
        if (created) {
          setApps((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
          setSubmitMessage({
            kind: 'ok',
            text: `${officerStatusText(created)} · 신청이 접수됐어요!`
          });
        } else {
          setSubmitMessage({ kind: 'ok', text: '신청이 접수됐어요! 관리자 승인을 기다려 주세요.' });
          void loadMyApplications(active);
        }
        dispatchOfficerChanged();
        // ── `권한 신청` → `★ 내 팀` 자동 저장 ──
        // 신청한 팀이 내 팀에 아직 없으면 해당 리그 슬롯에 자동 추가한다(다른 리그 내 팀은 유지 · 중복 0).
        const { teams: nextMyTeams, added } = addOfficerTeamToMyTeams(getMyTeams(), {
          // teamId 는 신청 행의 team_id 와 같은 값 — 게임원 club_id(매니페스트에서 해석)
          clubId: selectedTeam?.clubId || teamId,
          name: teamName,
          league: selectedTeam ? leagueOfTeam(selectedTeam) : leagueTab,
          src: resolveEmblemSrc(manifest, teamName, selectedTeam?.clubId || teamId)
        });
        if (added) {
          setMyTeams(nextMyTeams);
          setMyTeamNote(officerMyTeamAutoAddedNote(teamName));
        } else {
          setMyTeamNote(null);
        }
      } else {
        if (res.code === 'unauthorized') {
          clearKakaoSession();
          setSession(null);
        }
        setSubmitMessage({ kind: 'error', text: res.message });
      }
    } finally {
      setSubmitting(false);
    }
  }, [
    submitting,
    session,
    sortedTeams,
    teamName,
    manifest,
    role,
    applicantName,
    leagueTab,
    loadMyApplications
  ]);

  const handleResignRole = useCallback(
    async (app: OfficerApplication) => {
      if (!session || resigningId) return;
      setResigningId(app.id);
      setConfirmResignId(null);
      setDeleteError(null);
      try {
        const fresh = await ensureFreshKakaoSession(session);
        const active = fresh ?? session;
        const res = await resignOfficerRole(active, app.id);
        if (res.ok) {
          setApps((prev) =>
            prev.map((a) => (a.id === app.id ? { ...a, status: 'revoked' } : a))
          );
          setSubmitMessage({ kind: 'info', text: res.message });
        } else {
          setDeleteError(res.message);
        }
      } finally {
        setResigningId(null);
      }
    },
    [session, resigningId]
  );

  const handleAttachPendingPush = useCallback(
    async (app: OfficerApplication) => {
      if (!session || pendingPushId) return;
      setPendingPushId(app.id);
      setPushMessage(null);
      try {
        const ensured = await ensurePushSubscription();
        if (!ensured.ok) {
          setPushMessage(ensured.notice || OFFICER_PUSH_ENABLE_FAILED_MESSAGE);
          return;
        }
        const sub = await readCurrentPushSubscription();
        if (!sub) {
          setPushMessage(OFFICER_PUSH_ENABLE_FAILED_MESSAGE);
          return;
        }
        setPushSub(sub);
        const fresh = await ensureFreshKakaoSession(session);
        const saved = await updateMyOfficerPush(fresh ?? session, app.id, sub);
        setPushMessage(
          saved
            ? '🔔 승인·거절 결과 알림이 이 기기에 연결됐어요!'
            : '기기 알림은 켰지만 서버 연결에 실패했어요. 잠시 후 다시 시도해 주세요.'
        );
      } finally {
        setPendingPushId(null);
      }
    },
    [session, pendingPushId]
  );

  if (!open) return null;

  const nickname = session?.nickname || session?.email || '카카오';
  const canSubmit = Boolean(teamName && role && applicantName.trim()) && !submitting;
  const chromeHref =
    pushState.kind === 'kakao_inapp' && typeof window !== 'undefined'
      ? buildKakaoExternalUrl(window.location.href)
      : null;

  // ── 럭셔리 다크 바텀시트: `북원 | 영서` 2탭 + 2열 팀 로고 카드 그리드 (z-[140] · document.body 포털) ──
  const teamSheet = pickerOpen ? (
    <div
      data-testid="officer-team-sheet"
      className="fixed inset-0 z-[140] flex w-full items-end justify-center overflow-hidden bg-black/80 p-0 backdrop-blur-[2px] wgg-fade-in sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) closePicker();
      }}
    >
      <div
        ref={pickerPanelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="officer-team-sheet-title"
        tabIndex={-1}
        data-testid="officer-team-sheet-panel"
        className="flex max-h-[86dvh] w-full min-w-0 flex-col overflow-hidden rounded-t-3xl border border-gold/30 bg-[#0B1120] shadow-2xl outline-none wgg-pop-in sm:max-w-[480px] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 pt-4 pb-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold tracking-[0.16em] text-gold-soft/80">리그 · 팀</p>
            <h2
              id="officer-team-sheet-title"
              className="mt-0.5 text-[20px] leading-tight font-black text-white"
            >
              팀 선택
            </h2>
          </div>
          <button
            type="button"
            data-testid="officer-team-sheet-close"
            aria-label="닫기"
            onClick={closePicker}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-card-2 text-ink-2 transition-colors hover:text-white active:scale-[0.96] motion-reduce:active:scale-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* 북원 | 영서 2탭 — 북원 골드 활성 · 영서 블루 활성 */}
        <div className="shrink-0 px-4 pt-3">
          <div
            role="tablist"
            aria-label="리그 선택"
            className="grid grid-cols-2 gap-1 rounded-xl border border-line/70 bg-card-2/70 p-1"
          >
            {OFFICER_LEAGUE_TABS.map((league) => {
              const active = leagueTab === league;
              const count = leagueTeams[league].length;
              const activeCls =
                league === '북원'
                  ? 'border-[#FACC15] bg-[#FACC15] text-[#17120a] shadow-sm'
                  : 'border-[#38BDF8] bg-[#38BDF8] text-[#082032] shadow-sm';
              const dotCls = league === '북원' ? 'bg-[#FACC15]' : 'bg-[#38BDF8]';
              return (
                <button
                  key={league}
                  type="button"
                  role="tab"
                  id={`officer-team-tab-${OFFICER_LEAGUE_TAB_TESTID[league]}`}
                  aria-selected={active}
                  aria-controls={`officer-team-panel-${OFFICER_LEAGUE_TAB_TESTID[league]}`}
                  data-testid={`officer-team-tab-${OFFICER_LEAGUE_TAB_TESTID[league]}`}
                  data-league={league}
                  onClick={() => setLeagueTab(league)}
                  className={`inline-flex h-12 touch-manipulation items-center justify-center gap-1.5 rounded-lg border px-2 text-[16px] font-black whitespace-nowrap transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                    active
                      ? activeCls
                      : 'border-transparent text-ink-2 hover:text-white'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${dotCls} ${active ? 'opacity-100' : 'opacity-70'}`}
                  />
                  {league}
                  <span
                    className={`text-[12px] font-bold tabular-nums ${
                      active ? 'opacity-70' : 'text-ink-3'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2열 팀 카드 그리드 — 탭 한 번으로 선택 즉시 반영 & 시트 닫힘 */}
        <div
          className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-4 py-3"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <div
            id={`officer-team-panel-${OFFICER_LEAGUE_TAB_TESTID[leagueTab]}`}
            role="tabpanel"
            aria-labelledby={`officer-team-tab-${OFFICER_LEAGUE_TAB_TESTID[leagueTab]}`}
            data-testid="officer-team-grid"
            data-league={leagueTab}
            className="grid grid-cols-2 gap-2"
          >
            {leagueTeams[leagueTab].length === 0 ? (
              <p
                data-testid="officer-teams-empty-tab"
                className="col-span-2 py-8 text-center text-[13px] font-bold text-ink-2"
              >
                {leagueTab}리그에 등록된 팀이 없어요.
              </p>
            ) : (
              leagueTeams[leagueTab].map((t) => {
                const active = t.name === teamName;
                const league = leagueOfTeam(t);
                const tid = t.clubId || t.name;
                return (
                  <button
                    key={t.name}
                    type="button"
                    aria-pressed={active}
                    data-testid={`officer-team-choice-${tid}`}
                    data-team={t.name}
                    data-league={league}
                    onClick={() => chooseTeam(t)}
                    className={`relative flex min-h-[54px] min-w-0 touch-manipulation items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                      active
                        ? league === '북원'
                          ? 'border-gold bg-gold/10 ring-1 ring-gold/45'
                          : 'border-[#38BDF8] bg-[#38BDF8]/10 ring-1 ring-[#38BDF8]/45'
                        : 'border-line/70 bg-card-2/70 hover:border-white/25 hover:bg-white/[0.06]'
                    }`}
                  >
                    <TeamEmblem name={t.name} clubId={t.clubId} manifest={manifest} size={30} />
                    <span className="min-w-0 flex-1 text-[14px] leading-snug font-extrabold break-words text-white">
                      {t.name}
                    </span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                          league === '북원'
                            ? 'bg-gold text-[#17120a]'
                            : 'bg-[#38BDF8] text-[#082032]'
                        }`}
                      >
                        <Check className="h-3 w-3" strokeWidth={3} />
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="shrink-0 border-t border-line bg-[#0B1120] px-4 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <p className="text-center text-[12px] leading-relaxed text-ink-3">
            리그를 고른 뒤 팀을 누르면 바로 선택돼요
          </p>
        </div>
      </div>
    </div>
  ) : null;

  // 공용 액션 로딩 오버레이 문구 — 느린 제출·권한 내려놓기·삭제·알림 연결·카카오 이동 중 가장 먼저 걸린 상태 하나
  const actionLoadingLabel = submitting
    ? ACTION_LOADING_LABELS.officerApply
    : resigningId
      ? ACTION_LOADING_LABELS.officerResign
      : deletingId
        ? ACTION_LOADING_LABELS.officerDelete
        : pendingPushId || pushEnabling
          ? ACTION_LOADING_LABELS.pushConnect
          : kakaoLoading.label;

  const content = (
    <div
      data-testid="officer-apply-modal"
      className="fixed inset-0 z-[130] flex w-full items-end justify-center overflow-hidden bg-black/80 p-0 wgg-fade-in sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="officer-apply-title"
        tabIndex={-1}
        className="flex max-h-[94dvh] w-full min-w-0 flex-col overflow-hidden rounded-t-3xl border border-gold/30 bg-[#0B1120] shadow-2xl outline-none wgg-pop-in sm:max-w-[480px] sm:rounded-3xl"
      >
        {/* ── 헤더: 큰 제목 + 닫기(44×44) ── */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 pt-4 pb-3">
          <h2
            id="officer-apply-title"
            data-testid="officer-apply-title"
            className="min-w-0 flex-1 text-[22px] leading-tight font-black text-white"
          >
            {approved ? '운영진 권한 관리' : OFFICER_APPLY_TITLE}
          </h2>
          <button
            type="button"
            data-testid="officer-apply-close"
            aria-label="닫기"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-card-2 text-ink-2 transition-colors hover:text-white active:scale-[0.96] motion-reduce:active:scale-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* ── 본문(스크롤 1개) ── */}
        <div
          data-testid="officer-apply-body"
          className="min-h-0 flex-1 touch-pan-y space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {!session ? (
            /* ── 미로그인: 큰 안내 1줄 + 신청 혜택 3줄 + 노란 카카오 버튼 ── */
            <div className="space-y-4">
              <p
                data-testid="officer-apply-guide"
                className="text-center text-[17px] leading-relaxed font-bold text-slate-100"
              >
                {OFFICER_APPLY_GUIDE}
              </p>

              <div
                role="list"
                data-testid="officer-apply-benefits"
                className="space-y-2 rounded-xl border border-line bg-card-2 px-3.5 py-3 text-[13.5px] leading-snug font-bold text-slate-200"
              >
                <div role="listitem" className="flex items-start gap-2">
                  <span aria-hidden="true" className="shrink-0">⚾</span>
                  <span>1~9번 선발 오더지 작성 · 카톡 단톡방 1탭 공유</span>
                </div>
                <div role="listitem" className="flex items-start gap-2">
                  <span aria-hidden="true" className="shrink-0">🔔</span>
                  <span>팀 전용 링크로 팀원 등록 → 내 타순·포지션 알림 발송</span>
                </div>
                <div role="listitem" className="flex items-start gap-2">
                  <span aria-hidden="true" className="shrink-0">✅</span>
                  <span>게임원 락커룸 감독·단장 확인 후 무료 승인</span>
                </div>
              </div>

              <a
                data-testid="officer-kakao-login"
                href={kakaoLoginUrl}
                onClick={() => kakaoLoading.show(ACTION_LOADING_LABELS.kakaoLogin)}
                className="flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-[#FEE500] px-3 text-[17px] font-black text-[#191919] transition-[filter] hover:brightness-95 active:scale-[0.99] motion-reduce:active:scale-100"
              >
                {OFFICER_KAKAO_LOGIN_LABEL}
              </a>

              <p
                data-testid="officer-apply-login-note"
                className="text-center text-[13px] leading-relaxed font-bold text-ink-3"
              >
                {OFFICER_APPLY_LOGIN_NOTE}
              </p>
            </div>
          ) : (
            /* ── 로그인 완료: 내 신청 상태 + 승인 안내 + 신규 신청 폼 ── */
            <>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-card-2 px-3 py-2">
                <p
                  data-testid="officer-login-line"
                  className="min-w-0 flex-1 truncate text-[14px] leading-snug font-black text-white"
                >
                  {nickname}님 · 카카오 로그인 완료
                </p>
                <button
                  type="button"
                  data-testid="officer-logout"
                  onClick={handleLogout}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-line bg-card px-2.5 text-[13px] font-bold text-ink-2 transition-colors hover:text-white active:scale-[0.98] motion-reduce:active:scale-100"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  {OFFICER_LOGOUT_LABEL}
                </button>
              </div>

              {/* 내 신청 상태 목록 — 상단 라벨 + 작은 `↻ 새로고침` 버튼 */}
              <div data-testid="officer-my-apps-section" className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3
                    data-testid="officer-my-apps-title"
                    className="min-w-0 text-[15px] leading-tight font-black text-slate-100"
                  >
                    내 신청
                  </h3>
                  <button
                    type="button"
                    data-testid="officer-my-apps-refresh"
                    aria-label="내 신청 새로고침"
                    disabled={appsLoading}
                    onClick={() => refreshMyApplications(true)}
                    className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-line bg-card-2 px-2.5 text-[12.5px] font-bold text-ink-2 transition-colors hover:border-gold/40 hover:text-white disabled:opacity-50 active:scale-[0.97] motion-reduce:active:scale-100"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${appsLoading ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    새로고침
                  </button>
                </div>
                {appsLoading && apps.length === 0 && (
                  <p
                    data-testid="officer-my-apps-loading"
                    role="status"
                    className="rounded-xl border border-line bg-card-2 px-3 py-3 text-center text-[13px] font-bold text-ink-2"
                  >
                    내 신청 상태를 불러오는 중...
                  </p>
                )}
                {appsError && (
                  <p
                    data-testid="officer-my-apps-error"
                    role="alert"
                    className="rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2.5 text-[13px] leading-relaxed font-bold text-amber-100"
                  >
                    {appsError}
                  </p>
                )}
                {deleteError && (
                  <p
                    data-testid="officer-my-app-delete-error"
                    role="alert"
                    className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2.5 text-[13px] leading-relaxed font-bold text-rose-200"
                  >
                    {deleteError}
                  </p>
                )}
                {apps.length > 0 && (
                  <ul data-testid="officer-my-apps" className="space-y-2">
                    {apps.map((app) => (
                      <li
                        key={app.id}
                        data-testid={`officer-my-app-${app.id}`}
                        data-status={app.status}
                        className={`rounded-xl border px-3 py-2.5 ${
                          app.status === 'approved'
                            ? 'border-emerald-400/45 bg-emerald-400/10'
                            : app.status === 'pending'
                              ? 'border-amber-400/40 bg-amber-400/10'
                              : 'border-line bg-card-2'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p
                            data-testid={`officer-my-app-status-${app.id}`}
                            className="min-w-0 flex-1 text-[15px] leading-snug font-black text-white"
                          >
                            {officerStatusText(app)}
                          </p>
                          {(app.status === 'rejected' || app.status === 'revoked') && (
                            <button
                              type="button"
                              data-testid={`officer-my-app-delete-${app.id}`}
                              aria-label={`${app.teamName} ${OFFICER_ROLE_LABELS[app.role]} 신청 삭제`}
                              disabled={Boolean(deletingId)}
                              onClick={() => {
                                void handleDeleteApplication(app);
                              }}
                              className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-line bg-card px-2 text-[12px] leading-none font-bold text-ink-2 transition-colors hover:border-rose-400/50 hover:text-rose-200 disabled:opacity-40 active:scale-[0.96] motion-reduce:active:scale-100"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              삭제
                            </button>
                          )}
                        </div>
                        <p className="mt-0.5 text-[12.5px] leading-snug font-bold text-ink-2">
                          {app.teamName} · {OFFICER_ROLE_LABELS[app.role]} · {app.applicantName}
                        </p>
                        {(app.status === 'rejected' || app.status === 'revoked') && (
                          <p
                            data-testid={`officer-my-app-reapply-${app.id}`}
                            className="mt-1 text-[12px] leading-snug font-bold text-gold-soft"
                          >
                            {OFFICER_REAPPLY_GUIDE_MESSAGE}
                          </p>
                        )}
                        {app.status === 'pending' &&
                          !pushSub &&
                          (pushState.kind === 'ready' || pushState.kind === 'granted') && (
                          <button
                            type="button"
                            data-testid={`officer-pending-push-${app.id}`}
                            disabled={pendingPushId === app.id}
                            onClick={() => void handleAttachPendingPush(app)}
                            className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center rounded-xl border border-gold/50 bg-gold/15 px-3 text-[13px] font-black text-gold hover:bg-gold/25 disabled:opacity-50"
                          >
                            {pendingPushId === app.id
                              ? '알림 연결 중...'
                              : '🔔 승인 결과 알림 이 기기로 받기'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* 승인된 임원 — 팀별 오더지 작성 열기 + 본인 권한 내려놓기 (2팀 이중 승인 지원) */}
              {approved && (() => {
                const approvedItems = apps.filter((a) => a.status === 'approved');
                const list = approvedItems.length > 0 ? approvedItems : [approved];
                return (
                  <div className="space-y-2.5">
                    {list.map((app, idx) => (
                      <div
                        key={app.id}
                        data-testid={idx === 0 ? 'officer-approved-card' : `officer-approved-card-${idx}`}
                        className="space-y-2.5 rounded-2xl border-2 border-gold/60 bg-gold/10 p-3.5"
                      >
                        <p
                          data-testid={idx === 0 ? 'officer-approved-badge' : `officer-approved-badge-${idx}`}
                          className="text-center text-[16px] leading-snug font-black text-gold"
                        >
                          {list.length > 1 ? `${app.teamName} · ` : ''}
                          {idx === 0 ? officerBadgeText(approved) : officerBadgeText(app)}
                        </p>
                        <button
                          type="button"
                          data-testid="officer-open-lineup"
                          onClick={() => {
                            if (onOpenLineup) {
                              onOpenLineup(app);
                            } else {
                              setLineupNote(true);
                            }
                          }}
                          className="flex min-h-[54px] w-full items-center justify-center gap-1.5 rounded-xl bg-gold px-3 text-[17px] font-black text-[#17120a] transition-[filter] hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
                        >
                          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                          {list.length > 1 ? `${app.teamName} ${OFFICER_OPEN_LINEUP_LABEL}` : OFFICER_OPEN_LINEUP_LABEL}
                        </button>
                        {idx === 0 && lineupNote && (
                          <p
                            data-testid="officer-open-lineup-note"
                            role="status"
                            className="text-center text-[13px] leading-relaxed font-bold text-gold-soft"
                          >
                            {OFFICER_OPEN_LINEUP_NOTE}
                          </p>
                        )}

                        {/* 본인 권한 내려놓기 (2단계 확인) */}
                        {confirmResignId === app.id ? (
                          <div
                            data-testid="officer-resign-confirm"
                            className="space-y-2 rounded-xl border border-rose-400/50 bg-rose-950/35 p-3"
                          >
                            <p className="text-center text-[13px] leading-snug font-bold text-rose-100">
                              {app.teamName} {OFFICER_ROLE_LABELS[app.role]} 권한을 내려놓을까요?
                              <br />
                              <span className="text-[12px] text-rose-200/80">
                                오더지 작성·발송 권한이 즉시 해제되며 필요 시 다시 신청할 수 있어요.
                              </span>
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => setConfirmResignId(null)}
                                className="min-h-[44px] rounded-xl border border-line bg-card text-[14px] font-bold text-ink-2"
                              >
                                취소
                              </button>
                              <button
                                type="button"
                                data-testid="officer-resign-confirm-yes"
                                disabled={resigningId === app.id}
                                onClick={() => void handleResignRole(app)}
                                className="min-h-[44px] rounded-xl bg-rose-500 text-[14px] font-black text-white disabled:opacity-50"
                              >
                                {resigningId === app.id ? '해제 중...' : '네, 권한 내려놓기'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            data-testid={idx === 0 ? 'officer-resign-btn' : `officer-resign-btn-${idx}`}
                            onClick={() => setConfirmResignId(app.id)}
                            className="min-h-[40px] w-full rounded-xl border border-line/80 bg-card/70 px-3 text-[13px] font-bold text-ink-3 transition-colors hover:border-rose-400/50 hover:text-rose-200"
                          >
                            {list.length > 1 ? `${app.teamName} ` : ''}
                            {OFFICER_ROLE_LABELS[app.role]} 권한 내려놓기
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* 승인 완료 후에는 중복 신청 폼을 기본 숨김(필요한 2팀 운영진만 토글로 열기) */}
              {approved && !showExtraForm && !explicitApplyForm && (
                <button
                  type="button"
                  data-testid="officer-show-extra-form"
                  onClick={() => setShowExtraForm(true)}
                  className="min-h-[40px] w-full rounded-xl border border-line/70 bg-card-2/50 px-3 text-[12.5px] font-bold text-ink-3 hover:text-slate-200"
                >
                  다른 팀 운영진 권한도 추가로 신청할까요? +
                </button>
              )}

              {/* 신규 신청 폼 */}
              {(!approved || showExtraForm || explicitApplyForm) && (
              <form
                data-testid="officer-apply-form"
                className="space-y-3 border-t border-line pt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSubmit();
                }}
              >
                <h3 className="text-[17px] leading-tight font-black text-gold-soft">
                  {OFFICER_APPLY_FORM_TITLE}
                </h3>

                <div className="block space-y-1.5">
                  <span className="block text-[14px] font-black text-slate-100">팀</span>
                  <button
                    ref={pickerTriggerRef}
                    type="button"
                    data-testid="officer-team-picker-btn"
                    data-league={selectedTeam ? selectedLeague : ''}
                    data-team={teamName}
                    aria-haspopup="dialog"
                    aria-expanded={pickerOpen}
                    aria-label={selectedTeam ? `팀 변경 — ${selectedLeague} ${selectedTeam.name}` : '팀 선택'}
                    onClick={() => {
                      if (pickerOpen) closePicker();
                      else openPicker();
                    }}
                    className={`flex min-h-[54px] w-full min-w-0 touch-manipulation items-center gap-2.5 rounded-xl border-2 px-3 text-left transition-colors active:scale-[0.99] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60 ${
                      selectedTeam
                        ? 'border-gold/60 bg-[#0F1A2E] hover:border-gold'
                        : 'border-gold/30 bg-card-2 hover:border-gold/60'
                    }`}
                  >
                    {selectedTeam ? (
                      <>
                        <TeamEmblem
                          name={selectedTeam.name}
                          clubId={selectedTeam.clubId}
                          manifest={manifest}
                          size={34}
                        />
                        <span
                          data-testid="officer-team-picker-league"
                          data-league={selectedLeague}
                          className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[11px] leading-none font-extrabold whitespace-nowrap ring-1 ${
                            selectedLeague === '북원'
                              ? 'bg-gold/15 text-gold-soft ring-gold/40'
                              : 'bg-sky-500/15 text-sky-200 ring-sky-400/35'
                          }`}
                        >
                          {selectedLeague}
                        </span>
                        <span
                          data-testid="officer-team-picker-name"
                          className="min-w-0 flex-1 truncate text-[17px] leading-snug font-black text-white"
                        >
                          {selectedTeam.name}
                        </span>
                      </>
                    ) : (
                      <span className="min-w-0 flex-1 text-[16px] font-bold text-ink-2">
                        팀 선택
                      </span>
                    )}
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-[12px] font-bold text-gold-soft">
                      ▾ {selectedTeam ? '변경' : '선택'}
                    </span>
                  </button>
                  {sortedTeams.length === 0 && (
                    <span
                      data-testid="officer-teams-empty"
                      className="block text-[12.5px] leading-snug text-ink-3"
                    >
                      {OFFICER_NO_TEAMS_MESSAGE}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  <span id="officer-role-label" className="block text-[14px] font-black text-slate-100">
                    직책
                  </span>
                  <div
                    className="grid grid-cols-2 gap-2"
                    role="group"
                    aria-labelledby="officer-role-label"
                  >
                    {APPLYABLE_OFFICER_ROLES.map((r) => {
                      const active = role === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          data-testid={`officer-role-${r}`}
                          aria-pressed={active}
                          onClick={() => {
                            setRole(r);
                            setSubmitMessage(null);
                            // 등록 임원이 있는 팀은 그 직책에 등록된 이름만 고를 수 있다 — 안 맞는 이름 비우기
                            if (rosterLocked) {
                              const allowed = selectRosterOfficers(
                                rosterTeam,
                                OFFICER_ROLE_LABELS[r]
                              ).map((o) => o.name);
                              setApplicantName((prev) =>
                                allowed.includes(prev.trim()) ? prev : ''
                              );
                            }
                          }}
                          className={`flex min-h-[52px] min-w-0 items-center justify-center gap-1 rounded-xl border-2 px-1 text-[16px] font-black transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                            active
                              ? 'border-gold bg-gold/20 text-gold'
                              : 'border-line bg-card-2 text-white hover:border-gold/40'
                          }`}
                        >
                          {active && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                          {OFFICER_ROLE_LABELS[r]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="officer-name-input" className="block space-y-1.5">
                    <span className="block text-[14px] font-black text-slate-100">내 이름</span>
                    <input
                      id="officer-name-input"
                      data-testid="officer-name-input"
                      type="text"
                      maxLength={40}
                      autoComplete="name"
                      readOnly={rosterLocked}
                      aria-readonly={rosterLocked || undefined}
                      value={applicantName}
                      onChange={(e) => {
                        setApplicantName(e.target.value);
                        setSubmitMessage(null);
                      }}
                      placeholder={rosterLocked ? '아래 이름에서 선택' : '이름'}
                      className={`min-h-[54px] w-full min-w-0 rounded-xl border-2 border-line px-3 text-[17px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60 ${
                        rosterLocked ? 'bg-canvas/40 cursor-default' : 'bg-canvas/60'
                      }`}
                    />
                  </label>
                  {/* 등록 임원 팀: 입력칸 잠금 안내 · 미등록 팀: 이름을 적어 신청 가능 안내 */}
                  {rosterLocked && (
                    <p
                      data-testid="officer-name-lock-note"
                      className="text-[12px] leading-snug font-bold text-ink-3"
                    >
                      {rosterRoleEmpty
                        ? `${rosterRoleLabel}로 등록된 이름이 락커룸에 없어요. 다른 직책을 골라 주세요.`
                        : '락커룸에 등록된 감독·단장 이름에서 골라 주세요.'}
                    </p>
                  )}
                  {!rosterLocked && Boolean(teamName) && Boolean(officersData) && (
                    <p
                      data-testid="officer-name-free-note"
                      className="text-[12px] leading-snug font-bold text-ink-3"
                    >
                      이 팀은 락커룸에 감독·단장 이름이 없어요. 내 이름을 적어 주세요.
                    </p>
                  )}
                  {/* 조용한 이름 선택 — 해당 팀·직책 등록 이름만(등번호·강조 없음) */}
                  {rosterNames.length > 0 && (
                    <div
                      data-testid="officer-name-quick-pick"
                      role="group"
                      aria-label="등록된 이름에서 고르기"
                      className="flex min-w-0 flex-wrap items-center gap-1.5"
                    >
                      {rosterNames.map((officer) => {
                        const active = applicantName.trim() === officer.name;
                        return (
                          <button
                            key={officer.name}
                            type="button"
                            data-testid={`officer-name-choice-${officer.name}`}
                            data-role={officer.role}
                            aria-pressed={active}
                            onClick={() => handlePickRosterOfficer(officer)}
                            className={`inline-flex min-h-[40px] min-w-0 touch-manipulation items-center rounded-lg border px-3 text-[14px] font-bold transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                              active
                                ? 'border-white/25 bg-white/[0.08] text-white'
                                : 'border-line/70 bg-card-2 text-ink-2 hover:border-white/20 hover:text-white'
                            }`}
                          >
                            {officer.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {submitMessage && (
                  <p
                    data-testid="officer-submit-message"
                    role="status"
                    className={`rounded-xl px-3 py-2.5 text-[13.5px] leading-relaxed font-bold ${
                      submitMessage.kind === 'ok'
                        ? 'border border-emerald-400/40 bg-emerald-400/10 text-emerald-200'
                        : 'border border-rose-400/40 bg-rose-500/10 text-rose-200'
                    }`}
                  >
                    {submitMessage.text}
                  </p>
                )}
                {/* 신청 성공 → `★ 내 팀` 자동 등록이 새로 일어났을 때만 조용한 1줄 */}
                {submitMessage?.kind === 'ok' && myTeamNote && (
                  <p
                    data-testid="officer-my-team-auto-note"
                    className="px-1 text-[12.5px] leading-relaxed font-bold text-ink-2"
                  >
                    {myTeamNote}
                  </p>
                )}

                {/* 신청 결과 알림 상태 1줄 — 이미 구독됨 / 상태별 정확 안내(허용·연결·카톡·차단·iOS·미지원) */}
                {pushSub ? (
                  <p
                    data-testid="officer-push-ready"
                    className="rounded-xl border border-gold/30 bg-gold/[0.08] px-3 py-2 text-[13px] leading-relaxed font-bold text-gold-soft"
                  >
                    {OFFICER_PUSH_READY_MESSAGE}
                  </p>
                ) : pushState.kind === 'ready' || pushState.kind === 'granted' ? (
                  <div
                    data-testid="officer-push-hint"
                    data-push-kind={pushState.kind}
                    className="flex flex-col gap-2 rounded-xl border border-line/80 bg-card-2/70 px-3 py-2.5 sm:flex-row sm:items-center"
                  >
                    <p className="min-w-0 flex-1 text-[12.5px] leading-snug font-bold text-ink-2">
                      {OFFICER_PUSH_HINT_MESSAGE}
                    </p>
                    <button
                      type="button"
                      data-testid="officer-push-enable"
                      disabled={pushEnabling}
                      onClick={() => {
                        void handleEnablePush();
                      }}
                      className="inline-flex min-h-[40px] w-full shrink-0 items-center justify-center rounded-lg border border-gold/45 bg-gold/10 px-3 text-[13px] font-black whitespace-nowrap text-gold transition-colors hover:bg-gold/20 disabled:opacity-50 active:scale-[0.98] motion-reduce:active:scale-100 sm:w-auto"
                    >
                      {pushEnabling
                        ? OFFICER_PUSH_ENABLING_LABEL
                        : pushState.kind === 'granted'
                          ? OFFICER_PUSH_GRANTED_LABEL
                          : OFFICER_PUSH_READY_LABEL}
                    </button>
                  </div>
                ) : pushState.kind === 'kakao_inapp' ? (
                  <div
                    data-testid="officer-push-kakao"
                    className="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2"
                  >
                    <p className="min-w-0 flex-1 text-[12.5px] leading-snug font-bold text-amber-100">
                      {OFFICER_PUSH_KAKAO_MESSAGE}
                    </p>
                    {chromeHref && (
                      <a
                        data-testid="officer-push-chrome"
                        href={chromeHref}
                        className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1 rounded-lg bg-gold px-3 text-[13px] font-black whitespace-nowrap text-[#17120a] transition-[filter] hover:brightness-110"
                      >
                        <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {OFFICER_PUSH_CHROME_LABEL}
                      </a>
                    )}
                  </div>
                ) : pushState.kind === 'denied' ? (
                  <p
                    data-testid="officer-push-denied"
                    className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-[12.5px] leading-relaxed font-bold text-rose-200"
                  >
                    {OFFICER_PUSH_DENIED_MESSAGE}
                  </p>
                ) : pushState.kind === 'ios_install' ? (
                  <p
                    data-testid="officer-push-ios"
                    className="rounded-xl border border-line/80 bg-card-2/70 px-3 py-2 text-[12.5px] leading-relaxed font-bold text-ink-2"
                  >
                    {OFFICER_PUSH_IOS_INSTALL_MESSAGE}
                  </p>
                ) : (
                  <p
                    data-testid="officer-push-notice"
                    className="rounded-xl border border-line/80 bg-card-2/70 px-3 py-2 text-[12.5px] leading-relaxed font-bold text-ink-2"
                  >
                    {pushState.kind === 'not_configured'
                      ? OFFICER_PUSH_NOT_CONFIGURED_MESSAGE
                      : OFFICER_PUSH_UNSUPPORTED_MESSAGE}
                    <br />
                    {OFFICER_PUSH_FALLBACK_NOTE}
                  </p>
                )}
                {pushMessage && (
                  <p
                    data-testid="officer-push-message"
                    role="status"
                    className="rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-[12.5px] leading-relaxed font-bold text-amber-100"
                  >
                    {pushMessage}
                  </p>
                )}

                <button
                  type="submit"
                  data-testid="officer-submit"
                  disabled={!canSubmit}
                  className="min-h-[58px] w-full rounded-2xl bg-gold text-[19px] font-black text-[#17120a] transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-35 active:scale-[0.99] motion-reduce:active:scale-100"
                >
                  {submitting ? OFFICER_APPLY_SUBMITTING_LABEL : OFFICER_APPLY_SUBMIT_LABEL}
                </button>
              </form>
              )}
            </>
          )}
        </div>

        {/* ── 하단 고정 바: 정직한 안내 1줄 ── */}
        <div className="shrink-0 border-t border-line bg-[#0B1120] px-4 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <p
            data-testid="officer-apply-note"
            className="text-center text-[12px] leading-relaxed text-ink-3"
          >
            {OFFICER_APPLY_TRUST_NOTE}
          </p>
        </div>
      </div>
    </div>
  );

  // 모달 바깥(모달 안 모달·스크롤 상자)에 갇히지 않도록 document.body 로 포털
  // · SSR(테스트)에서는 document 가 없으므로 그대로 마크업을 돌려준다.
  if (typeof document === 'undefined') {
    return (
      <>
        {content}
        {teamSheet}
        <ActionLoadingOverlay label={actionLoadingLabel} />
      </>
    );
  }
  return (
    <>
      {createPortal(content, document.body)}
      {teamSheet ? createPortal(teamSheet, document.body) : null}
      <ActionLoadingOverlay label={actionLoadingLabel} />
    </>
  );
}
