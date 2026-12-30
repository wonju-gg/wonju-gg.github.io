import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Check, ExternalLink, Lock, Search, X } from 'lucide-react';
import {
  isDbInviteToken,
  isValidJoinToken,
  matchTeamByInviteCode,
  saveMemberJoin,
  sortTeamsForSelect,
  type RosterPlayer,
  type RosterTeam
} from '../adminLineup';
import { buildKakaoExternalUrl, isKakaoTalkInApp } from '../kakaoInApp';
import { getMyTeams, sameTeam, setMyTeams } from '../myTeams';
import {
  OFFICER_PUSH_CHROME_LABEL,
  OFFICER_PUSH_DENIED_MESSAGE,
  OFFICER_PUSH_FALLBACK_NOTE,
  OFFICER_PUSH_GRANTED_LABEL,
  OFFICER_PUSH_IOS_INSTALL_MESSAGE,
  OFFICER_PUSH_KAKAO_MESSAGE,
  OFFICER_PUSH_NOT_CONFIGURED_MESSAGE,
  OFFICER_PUSH_READY_LABEL,
  OFFICER_PUSH_UNSUPPORTED_MESSAGE,
  OFFICER_SESSION_EVENT,
  addOfficerTeamToMyTeams,
  ensureFreshKakaoSession,
  getOfficerPushState,
  loadKakaoSession,
  normalizePushSubscription,
  readCurrentPushSubscription,
  type KakaoSession
} from '../officerAuth';
import {
  TEAM_LINEUP_MESSAGES,
  buildJoinKakaoLoginUrl,
  clearPendingJoinToken,
  fetchInviteDetails,
  fetchInvitePreview,
  joinTeamByInvite,
  savePendingJoinToken,
  updateMyMemberPush
} from '../teamLineup';
import { ensurePushSubscription } from '../webPush';
import { useDialogA11y } from './Shared';
import { ACTION_LOADING_LABELS, ActionLoadingOverlay, useActionLoading } from './ActionLoadingOverlay';

// ============================================================================
// 팀원 등록 모달 — 감독 전용 초대 링크(?join=토큰 또는 테스트 ?join=WLV-4821)
//   · DB 발급 토큰(10~24자 영숫자):
//     1) 미로그인 → 팀명 미리보기 + 카카오 1탭 로그인
//     2) 로그인 완료 → 우리 팀 로스터에서 내 이름(+등번호) 선택
//        · 동명이인은 player_id 로 분리 표시 (#등번호 · 투수 구분)
//        · 이미 다른 계정이 등록한 선수는 `등록됨` 잠금(중복·사칭 차단)
//     3) 완료 → `★ 내 팀` 자동 추가 + (선택) Web Push 알림 켜기
//   · 관리자 미리보기(preview=true) 또는 레거시 WLV-4821 코드는 로컬 미리보기 모드 유지.
// ============================================================================

/** 정직한 작은 안내 1줄 — 완료 화면·하단에 그대로 노출 */
export const MEMBER_JOIN_NOTE =
  '※ 테스트 단계 — 정식 오픈 후 오더지·내 타순 알림이 이 기기로 바로 옵니다';

export const MEMBER_JOIN_LIVE_NOTE =
  '등록하면 우리 팀 오더지가 발송될 때 내 타순·포지션을 바로 확인할 수 있어요';

/** 큰 안내 1줄 */
export const MEMBER_JOIN_GUIDE = '아래에서 내 이름을 눌러 주세요';

/** 내 이름이 로스터에 없을 때 폴백 버튼 */
export const MEMBER_JOIN_MANUAL_LABEL = '내 이름이 없어요 (직접 쓰기)';

/** 직접 입력 이름이 이미 등록(선접)된 공식 선수와 같을 때 — 제출 차단 안내 */
export const MEMBER_JOIN_MANUAL_TAKEN_NOTE =
  '이미 등록된 선수 이름이에요. 본인이라면 기존 계정으로 로그인하거나 팀 운영진에게 문의해 주세요.';
/** 직접 입력 이름이 아직 등록 전인 공식 로스터 선수와 같을 때 — 제출 차단 안내 */
export const MEMBER_JOIN_MANUAL_ROSTER_NOTE =
  '공식 로스터에 있는 이름이에요. 위 명단에서 직접 선택해 주세요.';

export type MemberManualNameConflict = 'taken' | 'roster' | null;

/** 직접 입력 이름 정규화 — 앞뒤·내부 공백 제거 + 대소문자 무시 */
export function normalizeMemberNameKey(value: string): string {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/**
 * 직접 입력한 이름이 공식 로스터 선수 이름과 같은지 (=제출 차단 대상) 판정.
 * · 선접된(takenPlayerIds) 공식 선수와 같으면 'taken'
 * · 아직 선접 전인 공식 로스터 선수와 같으면 'roster'
 * · 로스터에 없는 이름(신입)은 null → 직접 입력 허용
 */
export function findManualNameConflict(
  rawName: string,
  rosterPlayers: Array<Pick<RosterPlayer, 'name' | 'playerId'>>,
  takenPlayerIds: Set<string>,
  existingMemberNames: string[] = []
): MemberManualNameConflict {
  const key = normalizeMemberNameKey(rawName);
  if (!key) return null;
  // 이미 등록된 팀원 이름(있다면) — 제출 차단
  if (existingMemberNames.some((n) => normalizeMemberNameKey(n) === key)) return 'taken';
  const players = Array.isArray(rosterPlayers) ? rosterPlayers : [];
  let rosterHit = false;
  for (const player of players) {
    if (normalizeMemberNameKey(player.name) !== key) continue;
    rosterHit = true;
    if (player.playerId && takenPlayerIds.has(player.playerId)) return 'taken';
  }
  return rosterHit ? 'roster' : null;
}

export type MemberJoinModalProps = {
  /** 열림 여부 */
  open: boolean;
  /** 초대 코드/토큰 (DB 12자 토큰 또는 테스트 WLV-4821) */
  code?: string | null;
  /** 관리자 미리보기처럼 팀을 미리 지정할 때 */
  teamName?: string;
  /** 최신 시즌 팀별 로스터 — 이름 버튼 목록 */
  rosters?: RosterTeam[];
  /** 관리자 「팀원 화면 미리보기」 — 닫아도 주소창(?join=)을 건드리지 않는다 */
  preview?: boolean;
  onClose: () => void;
};

type SelectedChoice = {
  playerId: string | null;
  name: string;
  backNumber: string | null;
};

export default function MemberJoinModal({
  open,
  code,
  teamName,
  rosters,
  preview = false,
  onClose
}: MemberJoinModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  const normalizedCode = String(code ?? '')
    .trim()
    .toUpperCase();
  const validCode = isValidJoinToken(normalizedCode) ? normalizedCode : null;
  const visible = Boolean(open && validCode);
  const liveMode = Boolean(validCode && isDbInviteToken(validCode) && !preview);

  useDialogA11y(visible, onClose, panelRef);

  const teams = useMemo(() => sortTeamsForSelect(Array.isArray(rosters) ? rosters : []), [rosters]);

  const initialTeamName = useMemo(() => {
    const forced = String(teamName ?? '').trim();
    if (forced) return forced;
    const byCode = matchTeamByInviteCode(teams, validCode);
    return byCode ? byCode.name : '';
  }, [teamName, teams, validCode]);

  const [session, setSession] = useState<KakaoSession | null>(() => loadKakaoSession());
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteValid, setInviteValid] = useState(true);
  const [inviteTeamId, setInviteTeamId] = useState('');
  const [inviteTeamName, setInviteTeamName] = useState('');
  const [takenPlayerIds, setTakenPlayerIds] = useState<Set<string>>(() => new Set());
  const [myExistingPlayerId, setMyExistingPlayerId] = useState<string | null>(null);
  const [myExistingName, setMyExistingName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedTeamName, setSelectedTeamName] = useState(initialTeamName);
  const [selectedChoice, setSelectedChoice] = useState<SelectedChoice | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualBack, setManualBack] = useState('');
  const [playerQuery, setPlayerQuery] = useState('');
  const [showAllPlayers, setShowAllPlayers] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState<{
    teamId: string;
    teamName: string;
    playerName: string;
    backNumber: string | null;
    hasPush: boolean;
  } | null>(null);
  const [pushEnabling, setPushEnabling] = useState(false);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [kakaoHref, setKakaoHref] = useState<string | null>(null);
  // 카카오 OAuth 이동 — 누르는 즉시 W 스피너 오버레이(pageshow · visibilitychange · 10초 안전 해제)
  const kakaoLoading = useActionLoading({ autoRelease: true });

  // 열릴 때마다 초기화 + liveMode 면 초대 토큰 검증
  useEffect(() => {
    if (!visible || !validCode) return;
    setCompleted(null);
    setSelectedChoice(null);
    setManualOpen(false);
    setManualName('');
    setManualBack('');
    setPlayerQuery('');
    setShowAllPlayers(false);
    setErrorMsg(null);
    setPushStatus(null);
    setPushEnabling(false);
    setSelectedTeamName(initialTeamName);

    if (!liveMode) {
      setInviteLoading(false);
      setInviteValid(true);
      setInviteTeamId('');
      setInviteTeamName('');
      setTakenPlayerIds(new Set());
      setMyExistingPlayerId(null);
      setMyExistingName(null);
      return;
    }

    let alive = true;
    setInviteLoading(true);
    setInviteValid(true);

    const loadInvite = async () => {
      setInviteLoading(true);
      setErrorMsg(null);
      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!alive) return;
      setSession(fresh);

      if (!fresh) {
        const pv = await fetchInvitePreview(validCode);
        if (!alive) return;
        setInviteValid(pv.valid);
        setInviteTeamId(pv.teamId);
        setInviteTeamName(pv.teamName);
        if (pv.teamName) setSelectedTeamName(pv.teamName);
        setInviteLoading(false);
        return;
      }

      const res = await fetchInviteDetails(fresh, validCode);
      if (!alive) return;
      if (!res.ok) {
        setErrorMsg(res.message);
        setInviteLoading(false);
        return;
      }
      setInviteValid(res.details.valid);
      setInviteTeamId(res.details.teamId);
      setInviteTeamName(res.details.teamName);
      if (res.details.teamName) setSelectedTeamName(res.details.teamName);
      setTakenPlayerIds(new Set(res.details.takenPlayerIds));
      if (res.details.myMembership) {
        setMyExistingPlayerId(res.details.myMembership.playerId);
        setMyExistingName(res.details.myMembership.playerName);
        setSelectedChoice({
          playerId: res.details.myMembership.playerId,
          name: res.details.myMembership.playerName,
          backNumber: res.details.myMembership.backNumber
        });
      } else {
        setMyExistingPlayerId(null);
        setMyExistingName(null);
      }
      setInviteLoading(false);
    };

    void loadInvite();
    // 카카오 OAuth 콜백이 비동기로 세션을 저장하면 새로고침 없이 바로 팀원 선택 화면으로 전환한다
    const onSessionChanged = () => {
      void loadInvite();
    };
    window.addEventListener(OFFICER_SESSION_EVENT, onSessionChanged);
    window.addEventListener('storage', onSessionChanged);
    return () => {
      alive = false;
      window.removeEventListener(OFFICER_SESSION_EVENT, onSessionChanged);
      window.removeEventListener('storage', onSessionChanged);
    };
  }, [visible, validCode, initialTeamName, liveMode]);

  // 카톡 인앱 브라우저 감지
  useEffect(() => {
    if (!visible || typeof navigator === 'undefined' || typeof window === 'undefined') {
      setKakaoHref(null);
      return;
    }
    setKakaoHref(
      isKakaoTalkInApp(navigator.userAgent) ? buildKakaoExternalUrl(window.location.href) : null
    );
  }, [visible]);

  const effectiveTeamName = liveMode ? inviteTeamName || selectedTeamName : selectedTeamName;
  const team = useMemo(() => {
    if (!effectiveTeamName) return null;
    return (
      teams.find((t) => t.name === effectiveTeamName) ??
      teams.find((t) => sameTeam({ name: t.name }, { name: effectiveTeamName })) ??
      null
    );
  }, [teams, effectiveTeamName]);

  const players = team?.players ?? [];
  const PLAYER_PREVIEW_LIMIT = 12;

  const filteredPlayers = useMemo(() => {
    const q = playerQuery.trim().toLowerCase();
    if (!q) return players;
    return players.filter(
      (p) =>
        p.name.toLowerCase().includes(q) || (p.backNumber ? p.backNumber.includes(q) : false)
    );
  }, [players, playerQuery]);

  const visiblePlayers = useMemo(() => {
    if (showAllPlayers || playerQuery.trim()) return filteredPlayers;
    return filteredPlayers.slice(0, PLAYER_PREVIEW_LIMIT);
  }, [filteredPlayers, showAllPlayers, playerQuery]);

  // 직접 입력 중복 차단용 — 남이 선접한 선수 + 내 기존 등록
  const blockedPlayerIds = useMemo(() => {
    const set = new Set<string>(takenPlayerIds);
    if (myExistingPlayerId) set.add(myExistingPlayerId);
    return set;
  }, [takenPlayerIds, myExistingPlayerId]);

  // 이미 등록된 팀원 이름(현재 확인 가능한 내 기존 등록 이름)
  const existingMemberNames = useMemo(
    () => (myExistingName ? [myExistingName] : []),
    [myExistingName]
  );

  // 직접 입력 중복 차단 안내(입력칸 아래 1줄) — 결과가 생기면 그 줄이 바로 보이도록 스크롤
  const manualConflict = manualOpen
    ? findManualNameConflict(manualName, players, blockedPlayerIds, existingMemberNames)
    : null;
  const conflictRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (!manualConflict) return;
    try {
      conflictRef.current?.scrollIntoView({ block: 'nearest' });
    } catch {
      // 스크롤 불가 환경은 무시
    }
  }, [manualConflict]);

  // 같은 팀 동명이인 여부 맵 — 동명이인이면 보조 표기(#등번호 · 투수/타자) 강조
  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of players) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
    const set = new Set<string>();
    counts.forEach((c, n) => {
      if (c > 1) set.add(n);
    });
    return set;
  }, [players]);

  const activeName = (manualOpen ? manualName : selectedChoice?.name ?? '').trim().slice(0, 30);
  const activePlayerId = manualOpen ? null : selectedChoice?.playerId ?? null;
  const activeBackNumber = manualOpen
    ? /^\d{1,3}$/.test(manualBack.trim())
      ? manualBack.trim()
      : null
    : selectedChoice?.backNumber ?? null;

  const handleSelectPlayer = useCallback((p: RosterPlayer) => {
    setSelectedChoice({
      playerId: p.playerId ?? null,
      name: p.name,
      backNumber: p.backNumber
    });
    setManualOpen(false);
    setManualName('');
    setManualBack('');
    setErrorMsg(null);
  }, []);

  const handleOpenManual = useCallback(() => {
    setManualOpen(true);
    setSelectedChoice(null);
    setErrorMsg(null);
  }, []);

  const handleCloseManual = useCallback(() => {
    setManualOpen(false);
    setManualName('');
    setManualBack('');
    setErrorMsg(null);
  }, []);

  const handleEnablePush = useCallback(async () => {
    if (!completed?.teamId || pushEnabling) return;
    setPushEnabling(true);
    setPushStatus(null);
    try {
      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!fresh) {
        setPushStatus(TEAM_LINEUP_MESSAGES.loginExpired);
        return;
      }
      const res = await ensurePushSubscription();
      if (!res.ok || !res.subscription) {
        setPushStatus(res.notice || '알림을 켜지 못했어요. 브라우저 알림 권한을 확인해 주세요.');
        return;
      }
      const subJson =
        typeof res.subscription.toJSON === 'function'
          ? (res.subscription.toJSON() as Record<string, unknown>)
          : null;
      const saved = subJson ? await updateMyMemberPush(fresh, completed.teamId, subJson) : false;
      if (saved) {
        setCompleted((prev) => (prev ? { ...prev, hasPush: true } : prev));
        setPushStatus('🔔 내 타순 알림이 연결되었어요!');
      } else {
        setPushStatus('알림 저장에 실패했어요. 잠시 후 다시 시도해 주세요.');
      }
    } finally {
      setPushEnabling(false);
    }
  }, [completed, pushEnabling]);

  const handleSubmit = useCallback(async () => {
    if (!validCode || !activeName) return;

    // 직접 입력 이름 가드 — 공식 로스터에 있는 이름(동명이인 포함) · 이미 등록된 선수 이름은 제출 차단
    if (manualOpen) {
      const conflict = findManualNameConflict(
        manualName,
        players,
        blockedPlayerIds,
        existingMemberNames
      );
      if (conflict) return;
    }

    if (!liveMode) {
      if (!team) return;
      saveMemberJoin({
        code: validCode,
        teamName: team.name,
        playerName: activeName,
        joinedAt: new Date().toISOString()
      });
      setCompleted({
        teamId: team.clubId || team.name,
        teamName: team.name,
        playerName: activeName,
        backNumber: activeBackNumber,
        hasPush: false
      });
      return;
    }

    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    // 사용자 제스처(등록 버튼 클릭) 안에서 OS 알림 허용 팝업을 즉시 요청한다 → 허용되면 그 구독을 등록에 함께 저장.
    // · ready(default) 상태에서만 · 거절/닫아도 등록 자체는 막지 않고 그대로 진행한다.
    const gesturePush =
      getOfficerPushState().kind === 'ready' ? ensurePushSubscription().catch(() => null) : null;
    try {
      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!fresh) {
        setSession(null);
        setErrorMsg(TEAM_LINEUP_MESSAGES.loginExpired);
        return;
      }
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
      if (!pushSubscription) {
        pushSubscription = await readCurrentPushSubscription().catch(() => null);
      }
      // 이미 브라우저 알림 권한이 granted인데 이 기기 SW 구독이 아직 없던 경우 자동 생성·연결
      if (!pushSubscription && getOfficerPushState().kind === 'granted') {
        const ensured = await ensurePushSubscription().catch(() => null);
        if (ensured?.ok && ensured.subscription && typeof ensured.subscription.toJSON === 'function') {
          try {
            pushSubscription = normalizePushSubscription(ensured.subscription.toJSON());
          } catch {
            pushSubscription = null;
          }
        }
      }
      const res = await joinTeamByInvite(fresh, {
        token: validCode,
        playerId: activePlayerId,
        playerName: activeName,
        backNumber: activeBackNumber,
        pushSubscription
      });
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      clearPendingJoinToken();
      // `★ 내 팀` 자동 추가 (최대 2팀 슬롯 여유 있을 때)
      try {
        const matchedRoster = teams.find((t) => sameTeam({ name: t.name }, { name: res.member.teamName }));
        const synced = addOfficerTeamToMyTeams(getMyTeams(), {
          clubId: res.member.teamId,
          name: res.member.teamName,
          league: matchedRoster?.league
        });
        if (synced.added) setMyTeams(synced.teams);
      } catch {
        // ignore storage errors
      }
      setCompleted({
        teamId: res.member.teamId,
        teamName: res.member.teamName,
        playerName: res.member.playerName,
        backNumber: res.member.backNumber,
        hasPush: res.member.hasPush
      });
    } finally {
      setSubmitting(false);
    }
  }, [
    validCode,
    activeName,
    activePlayerId,
    activeBackNumber,
    liveMode,
    team,
    submitting,
    teams,
    manualOpen,
    manualName,
    players,
    blockedPlayerIds,
    existingMemberNames
  ]);

  if (!visible || !validCode) return null;

  const titleTeam = effectiveTeamName || String(teamName ?? '').trim();
  const title = titleTeam ? `⚾ ${titleTeam} 팀원 등록` : '⚾ 팀원 등록';
  const kakaoLoginHref =
    typeof window !== 'undefined' ? buildJoinKakaoLoginUrl(window.location.origin, validCode) : '#';
  const pushState = liveMode ? getOfficerPushState() : null;

  const kakaoLoadingLabel = submitting
    ? ACTION_LOADING_LABELS.memberJoin
    : kakaoLoading.label;

  const content = (
    <div
      data-testid="member-join-modal"
      data-preview={preview ? 'true' : 'false'}
      className="fixed inset-0 z-[130] flex items-end justify-center bg-black/80 p-0 wgg-fade-in sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-join-title"
        tabIndex={-1}
        className="flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-gold/30 bg-[#0B1120] shadow-2xl outline-none wgg-pop-in sm:max-w-[480px] sm:rounded-3xl"
      >
        {/* ── 헤더: 큰 제목 + 닫기(44×44) ── */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 pt-4 pb-3">
          <h2
            id="member-join-title"
            data-testid="member-join-title"
            className="min-w-0 flex-1 text-[22px] leading-tight font-black text-white"
          >
            {title}
          </h2>
          <button
            type="button"
            data-testid="member-join-close"
            aria-label="닫기"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-card-2 text-ink-2 transition-colors hover:text-white active:scale-[0.96] motion-reduce:active:scale-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* ── 본문(스크롤 1개) ── */}
        <div
          data-testid="member-join-body"
          className="min-h-0 flex-1 touch-pan-y space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {completed ? (
            <div
              data-testid="member-join-complete"
              className="flex flex-col items-center gap-3 py-5 text-center"
            >
              <span aria-hidden="true" className="text-[52px] leading-none">
                ✅
              </span>
              <p
                data-testid="member-join-complete-title"
                className="text-[22px] leading-snug font-black text-white"
              >
                {completed.backNumber ? `#${completed.backNumber} ` : ''}
                {completed.playerName}님 등록됐어요!
              </p>
              <p className="text-[15px] font-bold text-gold-soft">
                {completed.teamName} · ★ 내 팀 선수 등록 완료
              </p>

              {liveMode && (
                <div className="mt-2 w-full space-y-2 rounded-2xl border border-line bg-card-2 p-3.5 text-center">
                  {completed.hasPush ? (
                    <p className="text-[14px] font-black text-emerald-300">
                      🔔 이 기기 알림 연결 완료 — 오더지 발송 시 내 타순을 바로 알려 드려요
                    </p>
                  ) : pushState?.kind === 'granted' || pushState?.kind === 'ready' ? (
                    <>
                      <p className="text-[13px] font-bold text-slate-200">
                        알림을 켜 두면 감독님이 오더지를 보낼 때 내 타순이 바로 떠요
                      </p>
                      <button
                        type="button"
                        data-testid="member-join-enable-push"
                        data-push-kind={pushState.kind}
                        disabled={pushEnabling}
                        onClick={() => void handleEnablePush()}
                        className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl bg-brand px-3 text-[15px] font-black text-white transition-[filter] hover:brightness-110 disabled:opacity-50"
                      >
                        <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {pushEnabling
                          ? '알림 켜는 중...'
                          : pushState.kind === 'granted'
                            ? OFFICER_PUSH_GRANTED_LABEL
                            : OFFICER_PUSH_READY_LABEL}
                      </button>
                    </>
                  ) : pushState?.kind === 'kakao_inapp' ? (
                    <div data-testid="member-join-push-kakao" className="space-y-2">
                      <p className="text-[13px] leading-relaxed font-bold text-amber-100">
                        {OFFICER_PUSH_KAKAO_MESSAGE}
                      </p>
                      {kakaoHref && (
                        <a
                          data-testid="member-join-push-chrome"
                          href={kakaoHref}
                          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-gold px-3 text-[14px] font-black text-[#17120a] transition-[filter] hover:brightness-110"
                        >
                          <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
                          {OFFICER_PUSH_CHROME_LABEL}
                        </a>
                      )}
                    </div>
                  ) : pushState?.kind === 'denied' ? (
                    <p
                      data-testid="member-join-push-denied"
                      className="text-[12.5px] leading-relaxed font-bold text-rose-200"
                    >
                      {OFFICER_PUSH_DENIED_MESSAGE}
                    </p>
                  ) : pushState?.kind === 'ios_install' ? (
                    <p
                      data-testid="member-join-push-ios"
                      className="text-[12.5px] leading-relaxed font-bold text-ink-2"
                    >
                      {OFFICER_PUSH_IOS_INSTALL_MESSAGE}
                    </p>
                  ) : (
                    <p
                      data-testid="member-join-push-notice"
                      className="text-[12.5px] leading-relaxed font-bold text-ink-2"
                    >
                      {pushState?.kind === 'not_configured'
                        ? OFFICER_PUSH_NOT_CONFIGURED_MESSAGE
                        : OFFICER_PUSH_UNSUPPORTED_MESSAGE}
                      <br />
                      {OFFICER_PUSH_FALLBACK_NOTE}
                    </p>
                  )}
                  {pushStatus && (
                    <p role="status" className="text-[12.5px] font-bold text-gold-soft">
                      {pushStatus}
                    </p>
                  )}
                </div>
              )}
            </div>
          ) : liveMode && inviteLoading ? (
            <div className="py-10 text-center text-[15px] font-bold text-ink-2">
              초대 링크를 확인하는 중...
            </div>
          ) : liveMode && !inviteValid ? (
            <div
              data-testid="member-join-invalid"
              className="space-y-2 rounded-2xl border border-rose-400/40 bg-rose-950/30 p-5 text-center"
            >
              <p className="text-[17px] font-black text-rose-200">만료된 초대 링크예요</p>
              <p className="text-[13.5px] leading-relaxed text-ink-2">
                {TEAM_LINEUP_MESSAGES.invalidToken}
              </p>
            </div>
          ) : liveMode && !session ? (
            /* ── DB 초대 링크 + 미로그인: 카카오 1탭 로그인 유도 ── */
            <div className="space-y-4">
              {kakaoHref && (
                <section
                  data-testid="member-join-kakao-card"
                  className="space-y-2 rounded-2xl border-2 border-[#FEE500] bg-[#FEE500] p-3 text-[#3C1E1E]"
                >
                  <p className="text-[15px] leading-snug font-black">
                    카톡 안에서는 로그인·알림이 막힐 수 있어요.
                    <br />
                    크롬으로 열면 깔끔하게 등록돼요!
                  </p>
                  <a
                    data-testid="member-join-kakao-open"
                    href={kakaoHref}
                    className="flex min-h-[52px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#3C1E1E] px-3 text-[16px] font-black text-[#FEE500] transition-[filter] hover:brightness-110"
                  >
                    <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
                    크롬으로 열기 (권장)
                  </a>
                </section>
              )}

              <div className="space-y-2 rounded-2xl border border-line bg-card-2 p-4 text-center">
                <p className="text-[17px] font-black text-white">
                  {titleTeam || '우리 팀'} 선수로 영구 등록할게요
                </p>
                <p className="text-[13.5px] leading-relaxed text-ink-2">
                  중복 등록·동명이인 혼선을 막기 위해 카카오로 1초 본인 확인 후 내 이름을 골라요.
                </p>
              </div>

              <a
                data-testid="member-join-kakao-login"
                href={kakaoLoginHref}
                onClick={() => {
                  savePendingJoinToken(validCode);
                  kakaoLoading.show(ACTION_LOADING_LABELS.kakaoLogin);
                }}
                className="flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-[#FEE500] px-3 text-[17px] font-black text-[#191919] transition-[filter] hover:brightness-95 active:scale-[0.99]"
              >
                카카오로 1초 시작하기
              </a>
            </div>
          ) : (
            <>
              {/* 카톡 인앱 브라우저 안내 */}
              {kakaoHref && (
                <section
                  data-testid="member-join-kakao-card"
                  className="space-y-2 rounded-2xl border-2 border-[#FEE500] bg-[#FEE500] p-3 text-[#3C1E1E]"
                >
                  <p className="text-[15px] leading-snug font-black">
                    카톡 안에서는 알림 받기가 막혀요.
                    <br />
                    크롬으로 열면 알림을 받을 수 있어요!
                  </p>
                  <a
                    data-testid="member-join-kakao-open"
                    href={kakaoHref}
                    className="flex min-h-[52px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#3C1E1E] px-3 text-[16px] font-black text-[#FEE500] transition-[filter] hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
                  >
                    <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
                    크롬으로 열기 (알림 받기)
                  </a>
                  <p className="text-center text-[12px] leading-snug font-bold">
                    이름 고르기는 카톡 안에서도 그대로 돼요
                  </p>
                </section>
              )}

              {errorMsg && (
                <p
                  role="alert"
                  data-testid="member-join-error"
                  className="rounded-xl border border-rose-400/45 bg-rose-950/35 px-3 py-2.5 text-[13.5px] font-bold text-rose-200"
                >
                  {errorMsg}
                </p>
              )}

              {/* 레거시 모드에서 팀이 불명확할 때만 팀 선택 */}
              {!liveMode && !team && (
                <label className="block space-y-1.5">
                  <span className="block text-[17px] font-black text-gold-soft">
                    팀을 먼저 골라 주세요
                  </span>
                  <select
                    data-testid="member-join-team-select"
                    value={selectedTeamName}
                    onChange={(e) => {
                      setSelectedTeamName(e.target.value);
                      setSelectedChoice(null);
                      setManualOpen(false);
                      setManualName('');
                    }}
                    className="min-h-[54px] w-full min-w-0 rounded-xl border-2 border-line bg-card-2 px-3 text-[17px] font-bold text-white outline-none focus:border-gold/60"
                  >
                    <option value="">팀 선택</option>
                    {teams.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <span className="block text-[13px] leading-snug text-ink-3">
                    팀을 고르면 우리 팀 이름 목록이 나와요
                  </span>
                </label>
              )}

              {(team || liveMode) && (
                <>
                  <p
                    data-testid="member-join-guide"
                    className="text-center text-[19px] leading-snug font-black text-gold-soft"
                  >
                    {MEMBER_JOIN_GUIDE}
                  </p>

                  {players.length > 0 ? (
                    <div className="space-y-2.5">
                      {players.length > 10 && (
                        <div className="relative">
                          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3" />
                          <input
                            type="search"
                            data-testid="member-join-search"
                            value={playerQuery}
                            onChange={(e) => setPlayerQuery(e.target.value)}
                            placeholder="내 이름이나 등번호 찾기"
                            className="min-h-[46px] w-full rounded-xl border border-line bg-card-2 pr-3 pl-9 text-[16px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60"
                          />
                        </div>
                      )}
                      <div
                        className="grid grid-cols-2 gap-2"
                        role="group"
                        aria-label="팀원 이름"
                        data-testid="member-join-player-grid"
                      >
                        {visiblePlayers.map((p, idx) => {
                          const key = p.playerId || `${p.name}-${p.backNumber ?? idx}`;
                          const isTaken = Boolean(liveMode && p.playerId && takenPlayerIds.has(p.playerId));
                          const isMine = Boolean(liveMode && p.playerId && myExistingPlayerId === p.playerId);
                          const active =
                            !manualOpen &&
                            selectedChoice !== null &&
                            (p.playerId
                              ? selectedChoice.playerId === p.playerId
                              : selectedChoice.name === p.name);
                          const isHomonym = duplicateNames.has(p.name);
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={isTaken}
                              data-testid={`member-join-player-${p.name}`}
                              aria-pressed={active}
                              onClick={() => handleSelectPlayer(p)}
                              className={`flex min-h-[54px] min-w-0 items-center justify-between gap-1 rounded-xl border-2 px-3 py-2 text-left text-[16px] transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                                isTaken
                                  ? 'cursor-not-allowed border-line/50 bg-card/50 text-ink-3 opacity-55'
                                  : active
                                    ? 'border-gold bg-gold/20 text-gold'
                                    : 'border-line bg-card-2 text-white hover:border-gold/40'
                              }`}
                            >
                              <span className="min-w-0 truncate leading-tight">
                                <span className="block truncate text-[16px] font-black">{p.name}</span>
                                {isTaken ? (
                                  <span className="block text-[11px] font-bold text-ink-3">등록됨</span>
                                ) : isMine ? (
                                  <span className="block text-[11px] font-bold text-emerald-300">내 등록</span>
                                ) : isHomonym ? (
                                  <span className="block text-[11px] font-bold text-amber-300">
                                    {p.backNumber ? `#${p.backNumber}` : ''} {p.pitcher ? '투수' : '타자'}
                                  </span>
                                ) : null}
                              </span>
                              {isTaken ? (
                                <Lock className="h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
                              ) : active ? (
                                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                              ) : p.backNumber ? (
                                <span className="shrink-0 text-[13px] font-bold text-ink-3 tabular-nums">
                                  #{p.backNumber}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                      {!playerQuery.trim() && filteredPlayers.length > PLAYER_PREVIEW_LIMIT && (
                        <button
                          type="button"
                          data-testid="member-join-show-more"
                          onClick={() => setShowAllPlayers((v) => !v)}
                          className="min-h-[46px] w-full rounded-xl border border-line bg-card px-3 text-[14px] font-black text-gold-soft hover:text-white"
                        >
                          {showAllPlayers
                            ? '목록 접기 ▴'
                            : `나머지 ${filteredPlayers.length - PLAYER_PREVIEW_LIMIT}명 더 보기 (전체 ${filteredPlayers.length}명) ▾`}
                        </button>
                      )}
                    </div>
                  ) : (
                    <p
                      data-testid="member-join-no-roster"
                      className="rounded-xl border border-line bg-card-2 px-3 py-3 text-center text-[14px] leading-relaxed text-ink-2"
                    >
                      이 팀 이름 목록을 불러오지 못했어요.
                      <br />
                      아래에서 이름을 직접 써 주세요.
                    </p>
                  )}

                  {/* 내 이름이 없을 때 1줄 폴백 */}
                  <div className="border-t border-line pt-3">
                    {!manualOpen ? (
                      <button
                        type="button"
                        data-testid="member-join-manual-toggle"
                        onClick={handleOpenManual}
                        className="min-h-[48px] w-full rounded-xl border border-line bg-card px-3 text-[15px] font-bold text-ink-2 transition-colors hover:text-white active:scale-[0.99] motion-reduce:active:scale-100"
                      >
                        {MEMBER_JOIN_MANUAL_LABEL}
                      </button>
                    ) : (
                      <div className="space-y-2">
                        <div className="grid grid-cols-[1fr_88px] gap-2">
                          <label htmlFor="member-join-manual-input" className="block space-y-1">
                            <span className="block text-[14px] font-bold text-ink-2">
                              내 이름 (신입)
                            </span>
                            <input
                              id="member-join-manual-input"
                              data-testid="member-join-manual-input"
                              type="text"
                              maxLength={30}
                              value={manualName}
                              onChange={(e) => setManualName(e.target.value)}
                              placeholder="이름"
                              className="min-h-[52px] w-full min-w-0 rounded-xl border-2 border-line bg-canvas/60 px-3 text-[17px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60"
                            />
                          </label>
                          <label htmlFor="member-join-manual-back" className="block space-y-1">
                            <span className="block text-[14px] font-bold text-ink-2">등번호</span>
                            <input
                              id="member-join-manual-back"
                              type="text"
                              inputMode="numeric"
                              maxLength={3}
                              value={manualBack}
                              onChange={(e) => setManualBack(e.target.value.replace(/\D/g, '').slice(0, 3))}
                              placeholder="선택"
                              className="min-h-[52px] w-full min-w-0 rounded-xl border-2 border-line bg-canvas/60 px-2.5 text-center text-[17px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60 tabular-nums"
                            />
                          </label>
                        </div>
                        {manualConflict && (
                          <p
                            ref={conflictRef}
                            data-testid="member-join-manual-conflict"
                            role="alert"
                            className="rounded-xl border border-rose-400/45 bg-rose-950/35 px-2.5 py-2 text-[12.5px] leading-snug font-bold text-rose-200"
                          >
                            {manualConflict === 'taken'
                              ? MEMBER_JOIN_MANUAL_TAKEN_NOTE
                              : MEMBER_JOIN_MANUAL_ROSTER_NOTE}
                          </p>
                        )}
                        <button
                          type="button"
                          data-testid="member-join-manual-cancel"
                          onClick={handleCloseManual}
                          className="min-h-[44px] w-full rounded-xl border border-line bg-card px-3 text-[14px] font-bold text-ink-2 transition-colors hover:text-white"
                        >
                          목록에서 고르기
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* ── 하단 고정 바 ── */}
        <div
          data-testid="member-join-footer"
          className="shrink-0 space-y-2 border-t border-line bg-[#0B1120] px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))]"
        >
          <p
            data-testid="member-join-note"
            className="text-center text-[12px] leading-relaxed text-ink-3"
          >
            {liveMode ? MEMBER_JOIN_LIVE_NOTE : MEMBER_JOIN_NOTE}
          </p>
          {completed || (liveMode && (!inviteValid || !session)) ? (
            <button
              type="button"
              data-testid="member-join-done-close"
              onClick={onClose}
              className="min-h-[58px] w-full rounded-2xl bg-gold text-[19px] font-black text-[#17120a] transition-[filter] hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
            >
              닫기
            </button>
          ) : (
            <button
              type="button"
              data-testid="member-join-submit"
              onClick={() => void handleSubmit()}
              disabled={submitting || (!liveMode && !team) || !activeName || Boolean(manualConflict)}
              className="min-h-[58px] w-full rounded-2xl bg-gold text-[19px] font-black text-[#17120a] transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-35 active:scale-[0.99] motion-reduce:active:scale-100"
            >
              {submitting ? '등록 중...' : '등록 완료'}
            </button>
          )}
        </div>
      </div>
      <ActionLoadingOverlay label={kakaoLoadingLabel} />
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}
