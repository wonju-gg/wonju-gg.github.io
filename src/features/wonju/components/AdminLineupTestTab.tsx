import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronUp, Copy, Eye, Lock, RotateCcw, Save, Send, X } from 'lucide-react';
import {
  ADMIN_LINEUP_STORAGE_KEY,
  LINEUP_DEFAULT_PREVIEW_PLAYER,
  LINEUP_NO_SCHEDULE_NOTE,
  LINEUP_POSITIONS,
  LINEUP_POSITION_SHORT_LABELS,
  LINEUP_PICKER_AUTO_CLOSE_MS,
  LINEUP_SPOT_COUNT,
  buildJoinUrl,
  buildPlayerNotification,
  canEditLineupForRole,
  clearLineupDraft,
  createEmptyLineupDraft,
  ensureLineupInviteCode,
  filterAvailablePlayers,
  filterAvailablePositions,
  findNextLineupGame,
  formatInviteShareText,
  formatJoinShareMessage,
  formatLineupTelegramText,
  generateTeamInviteCode,
  getLineupWarnings,
  isAdminLineupVisible,
  LINEUP_ROLE_LOCK_MESSAGE,
  LINEUP_ROLE_MEMBER_APPLY_NOTE,
  LINEUP_ROLE_SIM_NOTE,
  LINEUP_SHARE_URL,
  LINEUP_SIM_ROLES,
  LINEUP_SIM_ROLE_LABELS,
  LINEUP_TEST_SEND_TARGET,
  lineupMatchBadgeText,
  lineupRoleConfirmedText,
  loadLineupDraft,
  loadLineupSimRole,
  nextSlotButtonLabel,
  nextSlotIndex,
  resolveTeamClubId,
  saveLineupDraft,
  saveLineupSimRole,
  shouldAutoCloseSlot,
  slotSheetSummary,
  slotSheetTitle,
  sortTeamsForSelect,
  swapLineupSlot,
  updateLineupSlot,
  type LineupDraft,
  type LineupPosition,
  type LineupSimRole,
  type LineupSide,
  type RosterPlayer,
  type RosterTeam
} from '../adminLineup';
import MemberJoinModal from './MemberJoinModal';
import { getScheduleUpcoming } from '../dataClient';
import { todayKstIso, type ScheduleGame } from '../schedule';

// ============================================================================
// 관리자 전용 — 오더지(테스트) 탭
//   · 감독이 1~9번 타순을 한 손 모바일로 아주 간단하게 배치하는 테스트 화면.
//   · 관리자 세션(Supabase Auth)이 확인된 경우에만 렌더한다(비관리자 null).
//   · 저장은 브라우저 localStorage(wgg_lineup_draft_v1) 전용 — DB·public/data 무변경.
//   · 실제 웹 푸시는 보내지 않는다(「내 알림 미리보기」 카드만 표시).
// ============================================================================

export type AdminLineupTestTabProps = {
  /** 앱이 들고 있는 최신 시즌 팀별 로스터 (없으면 자유 텍스트 입력 폴백) */
  rosters?: RosterTeam[];
  /** 관리자 세션이 확인된 상태인지 (true 가 아니면 절대 렌더하지 않는다) */
  isAdmin?: boolean;
  /**
   * 「나에게만 텔레그램 테스트 발송」 — 관리자 JWT 를 실어 send-lineup-test Edge Function 을 호출한다.
   * 발송 대상은 항상 관리자 본인만(target: 'admin_only') — 타 팀·팀원 발송 0건.
   */
  onSendTest?: (payload: LineupTestSendPayload) => Promise<LineupTestSendOutcome>;
};

export type LineupTestSendPayload = { text: string; target: 'admin_only' };
export type LineupTestSendOutcome = { ok: boolean; status?: number };

type SendResult = 'sent' | 'fallback' | 'expired' | 'denied';

/** 텍스트 복사 — Clipboard API 우선 · 막힌 환경은 textarea 폴백 · 실패도 예외 없이 false */
async function copyText(text: string): Promise<boolean> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 아래 textarea 폴백 시도
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// 통합 바텀시트 — 타순 행(선수 버튼·포지션 버튼 어느 쪽을 탭해도 같은 시트) 또는 선발 투수
type PickerState = { kind: 'slot'; index: number } | { kind: 'pitcher' } | null;

export default function AdminLineupTestTab({ rosters, isAdmin, onSendTest }: AdminLineupTestTabProps) {
  if (!isAdminLineupVisible(isAdmin)) return null;
  return <AdminLineupTestTabBody rosters={rosters ?? []} onSendTest={onSendTest} />;
}

function AdminLineupTestTabBody({
  rosters,
  onSendTest
}: {
  rosters: RosterTeam[];
  onSendTest?: (payload: LineupTestSendPayload) => Promise<LineupTestSendOutcome>;
}) {
  // 저장된 초대 코드가 없으면 팀별로 자동 생성해 draft 에 담는다(로컬 저장)
  const [draft, setDraft] = useState<LineupDraft>(() => ensureLineupInviteCode(loadLineupDraft()));
  const [picker, setPicker] = useState<PickerState>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  // 통합 시트: 선수+포지션이 둘 다 완료되는 순간 잠깐 확인 후 자동 닫힘(끄면 다음 타순으로 이어서 입력)
  const [autoClose, setAutoClose] = useState(true);
  const [closePending, setClosePending] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [sendBusy, setSendBusy] = useState(false);
  const [sendResult, setSendResult] = useState<SendResult | null>(null);
  const [copyNotice, setCopyNotice] = useState<'invite' | 'lineup' | 'kakao' | null>(null);
  // 권한 신청(감독·단장·총무) 체험 — 이 관리자 테스트 화면 안에서만 쓰는 로컬 시뮬레이션
  const [roleSim, setRoleSim] = useState<LineupSimRole>(() => loadLineupSimRole());
  // 「팀원 화면 미리보기」 — 현재 초대 코드·팀으로 MemberJoinModal 을 바로 연다(주소창 변경 없음)
  const [showJoinPreview, setShowJoinPreview] = useState(false);
  const toastTimer = useRef<number | null>(null);
  const copyTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);

  const sortedTeams = useMemo(() => sortTeamsForSelect(rosters), [rosters]);
  const currentTeam = useMemo(
    () => rosters.find((t) => t.name === draft.team) ?? null,
    [rosters, draft.team]
  );
  const rosterPlayers: RosterPlayer[] = useMemo(
    () => currentTeam?.players ?? [],
    [currentTeam]
  );

  // 편집할 때마다 브라우저에만 자동 저장(저장소가 막힌 환경도 예외 없음)
  useEffect(() => {
    saveLineupDraft(draft);
  }, [draft]);

  // 체험용 권한 선택도 이 브라우저에만 저장
  useEffect(() => {
    saveLineupSimRole(roleSim);
  }, [roleSim]);

  // 경기일정(schedule_upcoming.json) — 관리자 패널이 열릴 때만 불러온다(실패·빈 배열 안전 폴백)
  const [scheduleGames, setScheduleGames] = useState<ScheduleGame[]>([]);
  const [scheduleLoaded, setScheduleLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    getScheduleUpcoming()
      .then((data) => {
        if (alive) setScheduleGames(Array.isArray(data?.games) ? data.games : []);
      })
      .catch(() => {
        if (alive) setScheduleGames([]);
      })
      .finally(() => {
        if (alive) setScheduleLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // 자동 매칭 — 팀의 다가오는 예정 경기를 날짜·시간·구장·1루(홈)/3루(원정)에 채운다.
  // 사용자가 「수동 수정」을 누르거나 직접 값을 바꾸면(manualOverride) 덮어쓰지 않는다.
  useEffect(() => {
    if (!scheduleLoaded || draft.manualOverride) return;
    const teamName = draft.team;
    const clubId = currentTeam?.clubId || resolveTeamClubId(scheduleGames, teamName);
    const matched = findNextLineupGame(scheduleGames, { name: teamName, clubId }, todayKstIso());
    setDraft((prev) => {
      if (prev.manualOverride || prev.team !== teamName) return prev;
      if (matched) {
        if (
          prev.date === matched.date &&
          prev.time === matched.time &&
          prev.field === matched.field &&
          prev.side === matched.side &&
          prev.matchOpponent === matched.opponent
        ) {
          return prev;
        }
        return {
          ...prev,
          date: matched.date,
          time: matched.time,
          field: matched.field,
          side: matched.side,
          matchOpponent: matched.opponent
        };
      }
      if (prev.matchOpponent === '') return prev;
      return { ...prev, matchOpponent: '' };
    });
  }, [scheduleLoaded, scheduleGames, draft.team, draft.manualOverride, currentTeam]);

  useEffect(
    () => () => {
      if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
      if (copyTimer.current != null) window.clearTimeout(copyTimer.current);
      if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    },
    []
  );

  // 「나로 볼 선수」 기본값 — 지정 기본 선수가 로스터에 있으면 우선, 없으면 첫 선수
  useEffect(() => {
    if (draft.previewPlayer) return;
    const preferred =
      LINEUP_DEFAULT_PREVIEW_PLAYER &&
      rosterPlayers.some((p) => p.name === LINEUP_DEFAULT_PREVIEW_PLAYER)
        ? LINEUP_DEFAULT_PREVIEW_PLAYER
        : rosterPlayers[0]?.name ?? '';
    if (preferred) setDraft((prev) => (prev.previewPlayer ? prev : { ...prev, previewPlayer: preferred }));
  }, [draft.previewPlayer, rosterPlayers]);

  const flashToast = useCallback((text: string) => {
    setSavedToast(text);
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setSavedToast(null), 2200);
  }, []);

  const flashCopy = useCallback((kind: 'invite' | 'lineup' | 'kakao') => {
    setCopyNotice(kind);
    if (copyTimer.current != null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyNotice(null), 2200);
  }, []);

  const inviteCode = draft.inviteCode || generateTeamInviteCode(draft.team);
  /** 감독 전용 팀원 초대 링크 — https://wonju-gg.github.io/?join=WLV-4821 */
  const joinUrl = useMemo(() => buildJoinUrl(LINEUP_SHARE_URL, inviteCode), [inviteCode]);
  const canEdit = canEditLineupForRole(roleSim);
  const roleConfirmedText = lineupRoleConfirmedText(roleSim);

  /** 초대 코드 재발급 — 팀 접두사는 유지하고 4자리 숫자를 새로 뽑는다 */
  const regenerateInviteCode = useCallback(() => {
    setDraft((prev) => ({ ...prev, inviteCode: generateTeamInviteCode(prev.team) }));
  }, []);

  const copyInviteShare = useCallback(async () => {
    const code = draft.inviteCode || generateTeamInviteCode(draft.team);
    const ok = await copyText(
      formatJoinShareMessage(draft.team, buildJoinUrl(LINEUP_SHARE_URL, code))
    );
    if (ok) flashCopy('invite');
  }, [draft.team, draft.inviteCode, flashCopy]);

  const copyLineupText = useCallback(async () => {
    const ok = await copyText(formatLineupTelegramText(draft, draft.previewPlayer));
    if (ok) flashCopy('lineup');
  }, [draft, flashCopy]);

  /** 카톡 단톡방 오더지 복사 — 원탭으로 전체 오더지 텍스트를 클립보드에 복사 */
  const copyKakaoLineup = useCallback(async () => {
    const ok = await copyText(formatLineupTelegramText(draft, draft.previewPlayer));
    if (ok) flashCopy('kakao');
  }, [draft, flashCopy]);

  /** [수정됨] 재발송 토글 — 켜면 텔레그램·미리보기 제목 앞에 [수정] 표시 */
  const toggleRevised = useCallback(() => {
    setDraft((prev) => ({ ...prev, revised: !prev.revised }));
  }, []);

  /** 「나에게만 텔레그램 테스트 발송」 — 실패(미배포·에러·네트워크)해도 절대 크래시 없이 폴백 안내 */
  const handleSendSelf = useCallback(async () => {
    if (sendBusy) return;
    setSendResult(null);
    if (!onSendTest) {
      setSendResult('fallback');
      return;
    }
    const text = formatLineupTelegramText(draft, draft.previewPlayer);
    setSendBusy(true);
    try {
      const res = await onSendTest({ text, target: LINEUP_TEST_SEND_TARGET });
      if (res.ok) setSendResult('sent');
      else if (res.status === 401) setSendResult('expired');
      else if (res.status === 403) setSendResult('denied');
      else setSendResult('fallback');
    } catch {
      setSendResult('fallback');
    } finally {
      setSendBusy(false);
    }
  }, [draft, onSendTest, sendBusy]);

  const patchDraft = useCallback((patch: Partial<LineupDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  /** 예약 취소 — 즉시 발송 모드로 안전 복귀 */
  const cancelSchedule = useCallback(() => {
    patchDraft({ sendMode: 'now', scheduleAt: '' });
  }, [patchDraft]);

  const warnings = useMemo(() => getLineupWarnings(draft.slots), [draft.slots]);
  const notification = useMemo(() => buildPlayerNotification(draft), [draft]);

  // 팀 드롭다운 그룹 (WOLVES 먼저 · 북원 → 영서)
  const teamGroups = useMemo(() => {
    const groups: { league: string; teams: RosterTeam[] }[] = [];
    for (const team of sortedTeams) {
      const label = team.league || '';
      let g = groups.find((x) => x.league === label);
      if (!g) {
        g = { league: label, teams: [] };
        groups.push(g);
      }
      g.teams.push(team);
    }
    return groups;
  }, [sortedTeams]);

  const teamOptions = useMemo(() => sortedTeams.map((t) => t.name), [sortedTeams]);
  const hasCurrentTeamOption =
    teamOptions.includes(draft.team) || teamOptions.length === 0;

  // 「나로 볼 선수」 선택지 — 팀 로스터 + 타순/선발 투수에 입력된 이름
  const previewOptions = useMemo(() => {
    const names: string[] = [];
    const add = (raw: string) => {
      const n = raw.trim();
      if (n && !names.includes(n)) names.push(n);
    };
    for (const p of rosterPlayers) add(p.name);
    for (const s of draft.slots) add(s.name);
    add(draft.pitcher);
    add(draft.previewPlayer);
    return names;
  }, [rosterPlayers, draft.slots, draft.pitcher, draft.previewPlayer]);

  const backNumberFor = useCallback(
    (name: string): string | null => rosterPlayers.find((p) => p.name === name)?.backNumber ?? null,
    [rosterPlayers]
  );

  const moveSlot = useCallback((index: number, direction: -1 | 1) => {
    setDraft((prev) => ({ ...prev, slots: swapLineupSlot(prev.slots, index, direction) }));
  }, []);

  /** 「수동 수정」 ↔ 「자동 매칭」 — 수동이면 자동 매칭이 값을 덮어쓰지 않는다 */
  const toggleManualMatch = useCallback(() => {
    setDraft((prev) =>
      prev.manualOverride
        ? { ...prev, manualOverride: false }
        : { ...prev, manualOverride: true, matchOpponent: '' }
    );
  }, []);

  const clearPendingClose = useCallback(() => {
    if (closeTimer.current != null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setClosePending(false);
  }, []);

  /** 체험용 권한 변경 — 일반 팀원으로 바꾸면 열려 있던 선택 시트·미리보기를 닫는다 */
  const changeRoleSim = useCallback(
    (role: LineupSimRole) => {
      setRoleSim(role);
      if (!canEditLineupForRole(role)) {
        clearPendingClose();
        setPicker(null);
        setPickerQuery('');
        setShowJoinPreview(false);
      }
    },
    [clearPendingClose]
  );

  /** 1~9번 타순 행 — 선수 버튼·포지션 버튼 어느 쪽을 탭해도 같은 통합 시트가 열린다 */
  const openSlotPicker = useCallback(
    (index: number) => {
      clearPendingClose();
      setPickerQuery('');
      setPicker({ kind: 'slot', index });
    },
    [clearPendingClose]
  );

  const openPitcherPicker = useCallback(() => {
    clearPendingClose();
    setPickerQuery(draft.pitcher);
    setPicker({ kind: 'pitcher' });
  }, [clearPendingClose, draft.pitcher]);

  const closePicker = useCallback(() => {
    clearPendingClose();
    setPicker(null);
    setPickerQuery('');
  }, [clearPendingClose]);

  /** 둘 다 완료된 순간 잠깐 확인을 보여준 뒤 자동 닫힘 */
  const armAutoClose = useCallback(() => {
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    setClosePending(true);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setClosePending(false);
      setPicker(null);
    }, LINEUP_PICKER_AUTO_CLOSE_MS);
  }, []);

  const applyPlayerName = useCallback(
    (rawName: string) => {
      const name = rawName.trim().slice(0, 30);
      if (!picker) return;
      if (picker.kind === 'pitcher') {
        patchDraft({ pitcher: name });
        closePicker();
        return;
      }
      const index = picker.index;
      const before = draft.slots[index];
      if (!before) return;
      clearPendingClose();
      setDraft((prev) => ({
        ...prev,
        slots: updateLineupSlot(prev.slots, index, { name })
      }));
      setPickerQuery('');
      // 새로 비어 있던 칸이 차면서 둘 다 완료된 경우에만 자동 닫힘
      if (autoClose && shouldAutoCloseSlot(before, { ...before, name })) armAutoClose();
    },
    [picker, draft.slots, patchDraft, closePicker, clearPendingClose, autoClose, armAutoClose]
  );

  const applyPosition = useCallback(
    (position: LineupPosition | '') => {
      if (!picker || picker.kind !== 'slot') return;
      const index = picker.index;
      const before = draft.slots[index];
      if (!before) return;
      clearPendingClose();
      setDraft((prev) => ({
        ...prev,
        slots: updateLineupSlot(prev.slots, index, { position })
      }));
      if (autoClose && shouldAutoCloseSlot(before, { ...before, position })) armAutoClose();
    },
    [picker, draft.slots, clearPendingClose, autoClose, armAutoClose]
  );

  /** 시트를 닫지 않고 다음 타순으로 이동 (1 → 2 → … → 9 연속 입력) */
  const goNextSlot = useCallback(() => {
    if (!picker || picker.kind !== 'slot') return;
    const next = nextSlotIndex(picker.index);
    clearPendingClose();
    setPickerQuery('');
    if (next == null) return;
    setPicker({ kind: 'slot', index: next });
  }, [picker, clearPendingClose]);

  const toggleAutoClose = useCallback(() => {
    if (autoClose) clearPendingClose();
    setAutoClose(!autoClose);
  }, [autoClose, clearPendingClose]);

  const handleSave = useCallback(() => {
    let next = draft;
    if (!next.previewPlayer.trim()) {
      const fallback =
        previewOptions.find((n) => n === LINEUP_DEFAULT_PREVIEW_PLAYER) ?? previewOptions[0] ?? '';
      if (fallback) next = { ...next, previewPlayer: fallback };
    }
    setDraft(next);
    const ok = saveLineupDraft(next);
    setShowPreview(true);
    setResetConfirm(false);
    flashToast(ok ? '저장됨 · 이 브라우저에만 저장' : '저장됨 (이 브라우저 저장소 막힘)');
  }, [draft, previewOptions, flashToast]);

  const handleResetConfirm = useCallback(() => {
    clearLineupDraft();
    const fresh = createEmptyLineupDraft();
    const preferred = rosterPlayers.some((p) => p.name === LINEUP_DEFAULT_PREVIEW_PLAYER)
      ? LINEUP_DEFAULT_PREVIEW_PLAYER
      : rosterPlayers[0]?.name ?? '';
    setDraft({
      ...fresh,
      previewPlayer: preferred,
      inviteCode: generateTeamInviteCode(fresh.team)
    });
    setShowPreview(false);
    setResetConfirm(false);
    closePicker();
    flashToast('오더지를 초기화했어요');
  }, [rosterPlayers, flashToast, closePicker]);

  // ── 통합 바텀시트 파생값 ──
  const slotPicker = picker?.kind === 'slot' ? picker : null;
  const slot = slotPicker ? draft.slots[slotPicker.index] : undefined;
  const nextSlot = slotPicker ? nextSlotIndex(slotPicker.index) : null;

  const pickerTitle =
    picker?.kind === 'pitcher' ? '선발 투수 선택' : slotPicker ? slotSheetTitle(slotPicker.index) : '';

  const selectedName = picker?.kind === 'pitcher' ? draft.pitcher : slot ? slot.name : '';
  const selectedPosition = slot ? slot.position : '';

  // 선택 시트 중복 숨김 — 다른 타순에 이미 선택된 포지션·팀원은 목록에서 제외(현재 행 선택은 유지)
  // 선발 투수 시트는 타순과 별개 — 전체 로스터를 그대로 보여준다.
  const availablePositions = useMemo(
    () =>
      slotPicker
        ? filterAvailablePositions(LINEUP_POSITIONS, draft.slots, slotPicker.index)
        : [],
    [slotPicker, draft.slots]
  );
  const availablePlayers = useMemo(
    () =>
      slotPicker
        ? filterAvailablePlayers(rosterPlayers, draft.slots, slotPicker.index)
        : rosterPlayers,
    [slotPicker, rosterPlayers, draft.slots]
  );

  const pitcherBackNumber = draft.pitcher ? backNumberFor(draft.pitcher) : null;

  return (
    <div className="space-y-3" data-testid="admin-lineup-panel">
      {/* ── 권한 신청(감독·단장·총무) 체험 — 관리자 테스트 화면 안에서만 노출(방문자 0) ── */}
      <div
        data-testid="lineup-role-sim-card"
        className="space-y-2 rounded-xl border border-brand/50 bg-card-2 p-3"
      >
        <p className="text-[12px] font-black text-white">권한 신청(감독·단장·총무) 체험</p>
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="권한 선택">
          {LINEUP_SIM_ROLES.map((role) => {
            const active = roleSim === role;
            return (
              <button
                key={role}
                type="button"
                data-testid={`lineup-role-${role}`}
                aria-pressed={active}
                onClick={() => changeRoleSim(role)}
                className={`min-h-[44px] min-w-0 rounded-xl border px-1 text-[12.5px] font-black transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                  active
                    ? 'border-gold/70 bg-gold/20 text-gold'
                    : 'border-line bg-card text-ink-2 hover:text-white'
                }`}
              >
                {LINEUP_SIM_ROLE_LABELS[role]}
              </button>
            );
          })}
        </div>
        {roleSim === 'member' ? (
          <p
            data-testid="lineup-role-member-apply"
            className="rounded-lg border border-amber-400/35 bg-amber-400/10 px-2 py-1.5 text-center text-[12px] font-bold text-amber-200"
          >
            {LINEUP_ROLE_MEMBER_APPLY_NOTE}
          </p>
        ) : (
          <p
            data-testid="lineup-role-confirmed"
            className="rounded-lg border border-emerald-400/35 bg-emerald-400/10 px-2 py-1.5 text-center text-[12px] font-bold text-emerald-200"
          >
            {roleConfirmedText}
          </p>
        )}
        <p data-testid="lineup-role-sim-note" className="text-[10.5px] leading-relaxed text-ink-3">
          {LINEUP_ROLE_SIM_NOTE}
        </p>
      </div>

      {canEdit ? (
        <>
      {/* ── 상단 헤더: 팀 선택 · 테스트 전용 배지 · 경기 정보 ── */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <label
            htmlFor="lineup-team-select"
            className="shrink-0 text-[11px] font-bold text-ink-2"
          >
            팀 선택
          </label>
          <select
            id="lineup-team-select"
            data-testid="lineup-team-select"
            value={draft.team}
            onChange={(e) =>
              patchDraft({
                team: e.target.value,
                inviteCode: generateTeamInviteCode(e.target.value),
                manualOverride: false,
                matchOpponent: ''
              })
            }
            className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-card-2 px-2 text-[13px] font-bold text-white outline-none focus:border-gold/60"
          >
            {!hasCurrentTeamOption && <option value={draft.team}>{draft.team}</option>}
            {teamGroups.length === 0 ? (
              <option value={draft.team}>{draft.team}</option>
            ) : (
              teamGroups.map((group) => (
                <optgroup
                  key={group.league || '기타'}
                  label={group.league ? `${group.league}리그` : '기타'}
                >
                  {group.teams.map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                </optgroup>
              ))
            )}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span
            data-testid="lineup-admin-badge"
            className="inline-flex items-center gap-1 rounded-full border border-gold/35 bg-gold/10 px-2 py-0.5 text-[11px] font-bold text-gold-soft whitespace-nowrap"
          >
            <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
            테스트 전용 · 관리자만 노출
          </span>
          {scheduleLoaded && (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5" data-testid="lineup-schedule-row">
              {draft.matchOpponent && !draft.manualOverride ? (
                <span
                  data-testid="lineup-auto-match-badge"
                  className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-emerald-400/35 bg-emerald-400/10 px-2 py-0.5 text-[11px] font-bold text-emerald-200"
                >
                  {lineupMatchBadgeText(draft.matchOpponent)}
                </span>
              ) : (
                <span data-testid="lineup-schedule-note" className="text-[11px] font-bold text-ink-3">
                  {draft.manualOverride ? '수동 입력 중 · 직접 수정 가능' : LINEUP_NO_SCHEDULE_NOTE}
                </span>
              )}
              {(draft.matchOpponent || draft.manualOverride) && (
                <button
                  type="button"
                  data-testid="lineup-manual-toggle"
                  onClick={toggleManualMatch}
                  className="h-7 shrink-0 rounded-lg border border-line bg-card-2 px-2 text-[11px] font-bold text-ink-2 transition-colors hover:text-white active:scale-[0.98] motion-reduce:active:scale-100"
                >
                  {draft.manualOverride ? '자동 매칭' : '수동 수정'}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <label className="min-w-0 block space-y-0.5">
            <span className="block text-[10.5px] font-bold text-ink-3">경기 날짜</span>
            <input
              type="date"
              data-testid="lineup-date"
              aria-label="경기 날짜"
              value={draft.date}
              onChange={(e) =>
                patchDraft({ date: e.target.value, matchOpponent: '', manualOverride: true })
              }
              className="h-9 w-full min-w-0 rounded-lg border border-line bg-canvas/60 px-2 text-[12px] font-bold text-white outline-none focus:border-gold/60"
            />
          </label>
          <label className="min-w-0 block space-y-0.5">
            <span className="block text-[10.5px] font-bold text-ink-3">경기 시간</span>
            <input
              type="time"
              data-testid="lineup-time"
              aria-label="경기 시간"
              value={draft.time}
              onChange={(e) =>
                patchDraft({ time: e.target.value, matchOpponent: '', manualOverride: true })
              }
              className="h-9 w-full min-w-0 rounded-lg border border-line bg-canvas/60 px-2 text-[12px] font-bold text-white outline-none focus:border-gold/60"
            />
          </label>
          <label className="min-w-0 block space-y-0.5">
            <span className="block text-[10.5px] font-bold text-ink-3">구장</span>
            <select
              data-testid="lineup-field"
              aria-label="구장"
              value={draft.field}
              onChange={(e) =>
                patchDraft({ field: e.target.value, matchOpponent: '', manualOverride: true })
              }
              className="h-9 w-full min-w-0 rounded-lg border border-line bg-canvas/60 px-2 text-[12px] font-bold text-white outline-none focus:border-gold/60"
            >
              {!(['태장 2구장', '태장 3구장', '태장 4구장'] as string[]).includes(draft.field) && (
                <option value={draft.field}>{draft.field || '구장 선택'}</option>
              )}
              <option value="태장 2구장">태장 2구장</option>
              <option value="태장 3구장">태장 3구장</option>
              <option value="태장 4구장">태장 4구장</option>
            </select>
          </label>
          <label className="min-w-0 block space-y-0.5">
            <span className="block text-[10.5px] font-bold text-ink-3">1루 / 3루</span>
            <select
              data-testid="lineup-side"
              aria-label="1루(홈) 또는 3루(원정)"
              value={draft.side}
              onChange={(e) =>
                patchDraft({
                  side: e.target.value as LineupSide | '',
                  matchOpponent: '',
                  manualOverride: true
                })
              }
              className="h-9 w-full min-w-0 rounded-lg border border-line bg-canvas/60 px-2 text-[12px] font-bold text-white outline-none focus:border-gold/60"
            >
              {draft.side === '' && <option value="">선택</option>}
              <option value="1루(홈)">1루(홈)</option>
              <option value="3루(원정)">3루(원정)</option>
            </select>
          </label>
        </div>
      </div>

      {/* ── 선발 투수(P) 카드 ── */}
      <div
        data-testid="lineup-pitcher-card"
        className="flex items-center gap-2 rounded-xl border border-gold/30 bg-card-2 p-3"
      >
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold text-gold-soft">
            선발 투수 <span className="text-ink-3">P</span>
          </p>
          <p
            data-testid="lineup-pitcher-name"
            className="truncate text-sm font-black text-white"
          >
            {draft.pitcher || <span className="text-ink-3 font-bold">미선택</span>}
            {pitcherBackNumber && (
              <span className="ml-1 text-[11px] font-bold text-ink-3">
                No.{pitcherBackNumber}
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          data-testid="lineup-pitcher-change"
          onClick={openPitcherPicker}
          className="h-9 shrink-0 rounded-lg border border-gold/40 bg-gold/10 px-2.5 text-[12px] font-bold text-gold transition-colors hover:bg-gold/20 active:scale-[0.98] motion-reduce:active:scale-100"
        >
          투수 변경
        </button>
      </div>

      {/* ── 1~9번 타순 ── */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-bold text-ink-2">타순 라인업 (1~9번)</p>
          <p className="text-[10.5px] text-ink-3">행을 탭하면 선수·포지션을 한 번에 설정</p>
        </div>

        <ol className="space-y-1.5" data-testid="lineup-slot-list">
          {draft.slots.map((slot, i) => (
            <li
              key={i}
              data-testid={`lineup-slot-${i + 1}`}
              className="flex items-center gap-1.5 rounded-xl border border-line bg-card-2 px-2 py-1.5"
            >
              <span className="w-4 shrink-0 text-center text-[15px] leading-none font-black tabular-nums text-gold">
                {i + 1}
              </span>
              <button
                type="button"
                data-testid={`lineup-slot-player-${i + 1}`}
                aria-label={`${i + 1}번 타자 설정 (선수 선택)`}
                onClick={() => openSlotPicker(i)}
                className={`h-9 min-w-0 flex-1 truncate rounded-lg border px-2 text-left text-[13px] font-bold transition-colors active:scale-[0.99] motion-reduce:active:scale-100 ${
                  slot.name
                    ? 'border-line bg-canvas/60 text-white hover:border-gold/50'
                    : 'border-dashed border-line bg-canvas/40 text-ink-3'
                }`}
              >
                {slot.name || '선수 선택'}
              </button>
              <button
                type="button"
                data-testid={`lineup-slot-position-${i + 1}`}
                aria-label={`${i + 1}번 타자 설정 (포지션 선택)`}
                onClick={() => openSlotPicker(i)}
                className={`h-9 min-w-[42px] shrink-0 rounded-lg border px-1 text-center text-[12px] font-black transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                  slot.position
                    ? 'border-gold/40 bg-gold/10 text-gold'
                    : 'border-line bg-card text-ink-3'
                }`}
              >
                {slot.position || 'POS'}
              </button>
              <button
                type="button"
                data-testid={`lineup-slot-up-${i + 1}`}
                aria-label={`${i + 1}번 위로`}
                onClick={() => moveSlot(i, -1)}
                disabled={i === 0}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-ink-2 transition-colors hover:text-white disabled:opacity-30 active:scale-[0.96] motion-reduce:active:scale-100"
              >
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-testid={`lineup-slot-down-${i + 1}`}
                aria-label={`${i + 1}번 아래로`}
                onClick={() => moveSlot(i, 1)}
                disabled={i === LINEUP_SPOT_COUNT - 1}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-ink-2 transition-colors hover:text-white disabled:opacity-30 active:scale-[0.96] motion-reduce:active:scale-100"
              >
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>

        {warnings.length > 0 && (
          <div
            data-testid="lineup-warnings"
            role="status"
            className="flex flex-wrap items-center gap-1"
          >
            {warnings.map((w) => (
              <span
                key={`${w.kind}:${w.label}`}
                data-testid={`lineup-warning-${w.kind}`}
                className="inline-flex max-w-full items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-400/10 px-2 py-1 text-[11px] font-bold leading-tight text-amber-200"
              >
                <span className="truncate">{w.message}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* ── 감독 전용 · 팀원 초대 링크 (?join=코드 ✓ 테스트 로컬 저장) ── */}
      <div
        data-testid="lineup-invite-card"
        className="space-y-2 rounded-xl border border-gold/30 bg-card-2 p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="flex min-w-0 items-center gap-1 truncate text-[12px] font-black text-gold-soft">
            <span aria-hidden="true" className="shrink-0">
              🔒
            </span>
            <span className="truncate">감독 전용 · 팀원 초대 링크</span>
          </p>
          <span
            data-testid="lineup-invite-code"
            className="shrink-0 rounded-md border border-gold/40 bg-gold/10 px-2 py-0.5 font-mono text-[12px] font-black tracking-wider text-gold tabular-nums"
          >
            {inviteCode}
          </span>
        </div>
        <p
          data-testid="lineup-join-url"
          className="break-all rounded-lg border border-line bg-canvas/60 px-2.5 py-2 font-mono text-[12px] leading-snug font-bold text-white"
        >
          {joinUrl}
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="lineup-invite-copy"
            onClick={() => void copyInviteShare()}
            className="inline-flex min-h-[48px] min-w-0 items-center justify-center gap-1 rounded-xl border border-gold/50 bg-gold/10 px-2 text-[13px] font-black text-gold transition-colors hover:bg-gold/20 active:scale-[0.98] motion-reduce:active:scale-100"
          >
            <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
            초대 링크 복사
          </button>
          <button
            type="button"
            data-testid="lineup-invite-regenerate"
            onClick={regenerateInviteCode}
            className="inline-flex min-h-[48px] min-w-0 items-center justify-center gap-1 rounded-xl border border-line bg-card px-2 text-[13px] font-bold text-ink-2 transition-colors hover:text-white active:scale-[0.98] motion-reduce:active:scale-100"
          >
            <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
            새 링크 만들기
          </button>
        </div>
        <button
          type="button"
          data-testid="lineup-join-preview-btn"
          onClick={() => setShowJoinPreview(true)}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl border border-gold/40 bg-card px-2 text-[13px] font-black text-white transition-colors hover:border-gold/60 active:scale-[0.98] motion-reduce:active:scale-100"
        >
          <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
          팀원 화면 미리보기
        </button>
        {copyNotice === 'invite' && (
          <p
            role="status"
            data-testid="lineup-invite-copied"
            className="text-center text-[12px] font-bold text-emerald-300"
          >
            ✓ 복사됨
          </p>
        )}
        <p
          data-testid="lineup-invite-note"
          className="text-[11px] leading-relaxed font-bold text-ink-2"
        >
          이 링크는 감독·총무·단장 화면에서만 보여요. 단톡방에 올려 주세요!
        </p>
        <p
          data-testid="lineup-invite-test-note"
          className="text-[10.5px] leading-relaxed text-ink-3"
        >
          ※ 테스트 단계 · 이 브라우저에만 저장돼요
        </p>
        <button
          type="button"
          data-testid="lineup-kakao-copy-btn"
          onClick={() => void copyKakaoLineup()}
          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-card px-2 text-[12px] font-bold text-ink-2 transition-colors hover:border-gold/40 hover:text-white active:scale-[0.98] motion-reduce:active:scale-100"
        >
          <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          카톡 단톡방 오더지 복사
        </button>
        {copyNotice === 'kakao' && (
          <p
            role="status"
            data-testid="lineup-kakao-copied"
            className="text-center text-[11px] font-bold text-emerald-300"
          >
            ✓ 복사됨
          </p>
        )}
      </div>

      {/* ── 하단 발송 예약 설정 ── */}
      <div className="space-y-2 rounded-xl border border-line bg-card-2 p-3">
        <p className="text-[11px] font-bold text-ink-2">발송 예약</p>
        <p
          data-testid="lineup-send-safety-badge"
          className="flex items-start gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-400/10 px-2 py-1.5 text-[11px] leading-snug font-bold text-emerald-200"
        >
          <span aria-hidden="true" className="shrink-0">
            🔒
          </span>
          <span>
            등록된 우리 팀원 전원 자동 발송 (테스트 중: 관리자 본인만 · 타 팀·팀원 발송 0건)
          </span>
        </p>
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="발송 시점">
          <button
            type="button"
            data-testid="lineup-send-now"
            aria-pressed={draft.sendMode === 'now'}
            onClick={() => patchDraft({ sendMode: 'now' })}
            className={`h-9 rounded-lg border text-[12px] font-bold transition-colors ${
              draft.sendMode === 'now'
                ? 'border-gold/60 bg-gold/15 text-gold'
                : 'border-line bg-card text-ink-2 hover:text-white'
            }`}
          >
            즉시 발송
          </button>
          <button
            type="button"
            data-testid="lineup-send-schedule"
            aria-pressed={draft.sendMode === 'schedule'}
            onClick={() => patchDraft({ sendMode: 'schedule' })}
            className={`h-9 rounded-lg border text-[12px] font-bold transition-colors ${
              draft.sendMode === 'schedule'
                ? 'border-gold/60 bg-gold/15 text-gold'
                : 'border-line bg-card text-ink-2 hover:text-white'
            }`}
          >
            예약 발송
          </button>
        </div>
        {draft.sendMode === 'schedule' && (
          <div className="space-y-1.5">
            <label className="block space-y-0.5">
              <span className="block text-[10.5px] font-bold text-ink-3">예약 날짜 · 시간</span>
              <input
                type="datetime-local"
                data-testid="lineup-schedule-at"
                aria-label="예약 발송 날짜와 시간"
                value={draft.scheduleAt}
                onChange={(e) => patchDraft({ scheduleAt: e.target.value })}
                className="h-9 w-full min-w-0 rounded-lg border border-line bg-canvas/60 px-2 text-[12px] font-bold text-white outline-none focus:border-gold/60"
              />
            </label>
            <button
              type="button"
              data-testid="lineup-schedule-cancel"
              onClick={cancelSchedule}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-card px-2 text-[12px] font-bold text-ink-2 transition-colors hover:border-rose-400/50 hover:text-rose-200 active:scale-[0.99] motion-reduce:active:scale-100"
            >
              예약 취소
            </button>
          </div>
        )}
        <button
          type="button"
          data-testid="lineup-revised-toggle"
          aria-pressed={draft.revised === true}
          onClick={toggleRevised}
          className={`inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border px-2 text-[12px] font-bold transition-colors active:scale-[0.99] motion-reduce:active:scale-100 ${
            draft.revised
              ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
              : 'border-line bg-card text-ink-2 hover:text-white'
          }`}
        >
          {draft.revised && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          [수정됨] 재발송 {draft.revised ? 'ON' : 'OFF'}
        </button>
        <p data-testid="lineup-revised-note" className="text-[10.5px] leading-relaxed text-ink-3">
          급한 변경·우천취소 시 켜면 텔레그램·미리보기 제목 앞에 [수정] 표시
        </p>
        <p data-testid="lineup-preview-note" className="text-[11px] leading-relaxed text-ink-3">
          ※ 테스트 미리보기 — 실제 푸시 발송 없음
        </p>
        <div className="space-y-1.5 border-t border-line pt-2">
          <button
            type="button"
            data-testid="lineup-send-self-btn"
            onClick={() => void handleSendSelf()}
            disabled={sendBusy}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-gold/50 bg-gold/10 px-3 text-[12.5px] font-black text-gold transition-colors hover:bg-gold/20 disabled:opacity-60 active:scale-[0.99] motion-reduce:active:scale-100"
          >
            <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {sendBusy ? '발송 중…' : '나에게만 텔레그램 테스트 발송'}
          </button>
          {sendResult === 'sent' && (
            <p
              role="status"
              data-testid="lineup-send-self-result"
              className="text-center text-[12px] font-bold text-emerald-300"
            >
              ✓ 내 텔레그램으로 테스트 발송됨!
            </p>
          )}
          {sendResult === 'fallback' && (
            <div className="space-y-1.5" data-testid="lineup-send-self-fallback">
              <p role="status" className="text-[11px] leading-relaxed font-bold text-amber-200">
                아직 테스트 발송 함수 연결 전이에요 — 위 미리보기·문구 복사는 정상 사용 가능
              </p>
              <button
                type="button"
                data-testid="lineup-copy-lineup-btn"
                onClick={() => void copyLineupText()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-card px-2 text-[12px] font-bold text-ink-2 transition-colors hover:text-white active:scale-[0.99] motion-reduce:active:scale-100"
              >
                <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                오더지 문구 복사
              </button>
            </div>
          )}
          {sendResult === 'expired' && (
            <p
              role="status"
              data-testid="lineup-send-self-result"
              className="text-[11px] leading-relaxed font-bold text-rose-300"
            >
              관리자 로그인이 만료됐어요 — 다시 로그인 후 시도해 주세요
            </p>
          )}
          {sendResult === 'denied' && (
            <p
              role="status"
              data-testid="lineup-send-self-result"
              className="text-[11px] leading-relaxed font-bold text-rose-300"
            >
              관리자 권한이 확인되지 않아 테스트 발송을 보내지 않았어요
            </p>
          )}
          {copyNotice === 'lineup' && (
            <p
              role="status"
              data-testid="lineup-copy-lineup-toast"
              className="text-center text-[11px] font-bold text-emerald-300"
            >
              ✓ 복사됨
            </p>
          )}
        </div>
      </div>

      {/* ── 저장 · 내 알림 미리보기 ── */}
      <div className="space-y-1.5">
        <button
          type="button"
          data-testid="lineup-save-button"
          onClick={handleSave}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl bg-gold text-sm font-black text-[#17120a] transition-[filter] hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          저장 · 내 알림 미리보기
        </button>
        {savedToast && (
          <p
            role="status"
            data-testid="lineup-saved-toast"
            className="text-center text-[12px] font-bold text-emerald-300"
          >
            ✓ {savedToast}
          </p>
        )}
      </div>

      {/* ── 내 알림 미리보기 (Android 잠금화면 스타일 카드) ── */}
      {showPreview && (
        <section className="space-y-2" data-testid="lineup-preview-section">
          <div className="flex items-center gap-2">
            <label
              htmlFor="lineup-preview-player"
              data-testid="lineup-preview-player-label"
              className="shrink-0 text-[11px] leading-tight font-bold text-ink-2"
            >
              나로 볼 선수
              <span className="block text-[10px] font-normal text-ink-3">알림 문구 미리보기용</span>
            </label>
            <select
              id="lineup-preview-player"
              data-testid="lineup-preview-player-select"
              value={draft.previewPlayer}
              onChange={(e) => patchDraft({ previewPlayer: e.target.value })}
              className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-card-2 px-2 text-[13px] font-bold text-white outline-none focus:border-gold/60"
            >
              {previewOptions.length === 0 && <option value="">선수 없음</option>}
              {previewOptions.map((name) => {
                const num = backNumberFor(name);
                return (
                  <option key={name} value={name}>
                    {num ? `${name} (#${num})` : name}
                  </option>
                );
              })}
            </select>
          </div>

          {notification ? (
            <div
              data-testid="lineup-preview-card"
              data-listed={notification.listed ? 'true' : 'false'}
              className="rounded-2xl border border-white/10 bg-[#1b2638] p-3.5 shadow-[0_10px_30px_rgba(0,0,0,0.35)]"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-ink-3">
                <span className="font-bold tracking-wide text-white/90">WONJU.GG</span>
                <span>지금</span>
              </div>
              <div className="mt-1.5 flex items-start gap-2.5">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p
                    data-testid="lineup-preview-title"
                    className="text-[13.5px] leading-snug font-black text-white"
                  >
                    {notification.title}
                  </p>
                  <p
                    data-testid="lineup-preview-line"
                    className={`text-[12px] leading-snug font-bold ${
                      notification.listed ? 'text-slate-100' : 'text-amber-200'
                    }`}
                  >
                    {notification.bodyLine}
                  </p>
                  <p
                    data-testid="lineup-preview-detail"
                    className="text-[11.5px] leading-snug text-ink-2"
                  >
                    {notification.detailLine}
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold/15 text-[20px] leading-none"
                >
                  ⚾
                </span>
              </div>
            </div>
          ) : (
            <p data-testid="lineup-preview-empty" className="text-[12px] text-ink-3">
              선수를 선택하면 알림 미리보기가 보여요.
            </p>
          )}
        </section>
      )}

      {/* ── 오더지 초기화 (2단계 인라인 확인) ── */}
      <div className="border-t border-line pt-2.5">
        {!resetConfirm ? (
          <button
            type="button"
            data-testid="lineup-reset"
            onClick={() => setResetConfirm(true)}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-card-2 text-[12px] font-bold text-ink-2 transition-colors hover:border-rose-400/50 hover:text-rose-200"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            오더지 초기화
          </button>
        ) : (
          <div
            data-testid="lineup-reset-confirm"
            className="space-y-2 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-2.5"
          >
            <p className="text-[12px] leading-relaxed font-bold text-rose-100">
              오더지를 모두 비울까요? 되돌릴 수 없어요.
            </p>
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                data-testid="lineup-reset-cancel"
                onClick={() => setResetConfirm(false)}
                className="h-9 rounded-lg border border-line bg-card px-3 text-[12px] font-bold text-ink-2 hover:text-white"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="lineup-reset-confirm-yes"
                onClick={handleResetConfirm}
                className="h-9 rounded-lg bg-rose-600/80 px-3 text-[12px] font-bold text-white hover:bg-rose-600"
              >
                초기화
              </button>
            </div>
          </div>
        )}
        <p className="mt-2 text-[10.5px] leading-relaxed text-ink-3">
          테스트 데이터는 이 브라우저(localStorage · {ADMIN_LINEUP_STORAGE_KEY})에만 저장돼요.
        </p>
      </div>

      {/* ───────────────────────── 통합 선택 시트 (선수 + 포지션) ─────────────────────────
          · 1~9번 행의 선수 버튼·포지션 버튼 어느 쪽을 탭해도 이 하나의 바텀시트가 열린다.
          · document.body 로 포털 — 모달(wgg-pop-in transform) 안에 갇혀 위치·스크롤이
            어긋나던 문제를 없앤다. 모달 본문 스크롤과 완전히 분리된 오버레이. */}
      {picker &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-end justify-center bg-black/70"
            data-testid="lineup-picker"
            role="dialog"
            aria-modal="true"
            aria-label={pickerTitle}
            onClick={(e) => {
              if (e.target === e.currentTarget) closePicker();
            }}
          >
            <div
              data-testid="lineup-picker-sheet"
              data-slot-picker={slotPicker ? 'true' : 'false'}
              data-close-pending={closePending ? 'true' : 'false'}
              className="flex max-h-[82dvh] w-full flex-col rounded-t-2xl border-t border-line bg-card sm:max-w-lg sm:rounded-2xl"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-4 pb-2">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-sm font-black text-white">{pickerTitle}</h3>
                  {slotPicker && (
                    <p
                      data-testid="lineup-picker-summary"
                      className="truncate text-[11px] font-bold text-ink-3"
                    >
                      {slotSheetSummary(slot)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  data-testid="lineup-picker-close"
                  aria-label="선택 닫기"
                  onClick={closePicker}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div
                data-testid="lineup-picker-body"
                className="min-h-0 flex-1 touch-pan-y space-y-3 overflow-y-auto overscroll-contain px-4 pb-3"
                style={{ WebkitOverflowScrolling: 'touch' }}
              >
                {slotPicker ? (
                  <>
                    {/* ── 상단: 포지션 ── */}
                    <section data-testid="lineup-sheet-position-section" className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-[12px] font-black text-gold-soft">포지션</h4>
                        <button
                          type="button"
                          data-testid="lineup-position-clear"
                          onClick={() => applyPosition('')}
                          className="h-9 shrink-0 rounded-lg border border-line bg-card-2 px-2.5 text-[11px] font-bold text-ink-2 hover:text-white"
                        >
                          포지션 비우기
                        </button>
                      </div>
                      <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="포지션 선택">
                        {availablePositions.map((pos) => {
                          const active = selectedPosition === pos;
                          return (
                            <button
                              key={pos}
                              type="button"
                              data-testid={`lineup-position-option-${pos}`}
                              aria-pressed={active}
                              onClick={() => applyPosition(pos)}
                              className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-1 transition-colors active:scale-[0.97] motion-reduce:active:scale-100 ${
                                active
                                  ? 'border-gold/70 bg-gold/20 text-gold'
                                  : 'border-line bg-card-2 text-white hover:border-gold/40'
                              }`}
                            >
                              <span className="text-[13px] leading-none font-black">
                                {pos}
                                {active && (
                                  <Check className="ml-0.5 inline h-3 w-3" aria-hidden="true" />
                                )}
                              </span>
                              <span className="text-[10px] leading-none text-ink-3">
                                {LINEUP_POSITION_SHORT_LABELS[pos]}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[11px] leading-snug text-ink-3">
                        다른 타순에 넣은 포지션은 숨김 · 탭 한 번으로 선택
                      </p>
                    </section>

                    {/* ── 하단: 선수 ── */}
                    <section
                      data-testid="lineup-sheet-player-section"
                      className="space-y-1.5 border-t border-line pt-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-[12px] font-black text-gold-soft">선수</h4>
                        <button
                          type="button"
                          data-testid="lineup-picker-clear"
                          onClick={() => applyPlayerName('')}
                          className="h-9 shrink-0 rounded-lg border border-line bg-card-2 px-2.5 text-[11px] font-bold text-ink-2 hover:text-white"
                        >
                          선수 비우기
                        </button>
                      </div>
                      {rosterPlayers.length > 0 ? (
                        <>
                          <p className="text-[11px] leading-snug text-ink-3">
                            {draft.team} · 다른 타순에 넣은 선수는 숨김 · 탭 한 번으로 선택
                          </p>
                          {availablePlayers.length > 0 ? (
                            <div
                              className="grid grid-cols-2 gap-1.5"
                              role="group"
                              aria-label="로스터 선수"
                            >
                              {availablePlayers.map((p) => {
                                const active = selectedName === p.name;
                                return (
                                  <button
                                    key={p.name}
                                    type="button"
                                    data-testid={`lineup-picker-option-${p.name}`}
                                    aria-pressed={active}
                                    onClick={() => applyPlayerName(p.name)}
                                    className={`flex min-h-[44px] items-center justify-between gap-1 rounded-xl border px-2.5 py-1 text-left transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                                      active
                                        ? 'border-gold/70 bg-gold/20 text-gold'
                                        : 'border-line bg-card-2 text-white hover:border-gold/40'
                                    }`}
                                  >
                                    <span className="min-w-0 truncate text-[13px] font-bold">
                                      {p.name}
                                    </span>
                                    <span className="shrink-0 font-mono text-[11px] font-bold text-ink-3 tabular-nums">
                                      {p.backNumber ? `#${p.backNumber}` : p.pitcher ? 'P' : ''}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <p
                              data-testid="lineup-picker-empty"
                              className="text-[12px] leading-relaxed text-ink-3"
                            >
                              선택 가능한 선수가 없어요. 아래에 이름을 직접 입력할 수 있어요.
                            </p>
                          )}
                        </>
                      ) : (
                        <p
                          data-testid="lineup-picker-no-roster"
                          className="text-[12px] leading-relaxed text-ink-3"
                        >
                          로스터를 불러오지 못했어요. 아래에 선수 이름을 직접 입력해 주세요.
                        </p>
                      )}

                      <div className="space-y-1.5 rounded-xl border border-line bg-card-2 p-2.5">
                        <label
                          htmlFor="lineup-picker-input"
                          className="block text-[11px] font-bold text-ink-2"
                        >
                          직접 입력
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id="lineup-picker-input"
                            data-testid="lineup-picker-input"
                            type="text"
                            maxLength={30}
                            value={pickerQuery}
                            onChange={(e) => setPickerQuery(e.target.value)}
                            placeholder="선수 이름"
                            className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-canvas/60 px-2.5 text-[13px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60"
                          />
                          <button
                            type="button"
                            data-testid="lineup-picker-apply"
                            onClick={() => applyPlayerName(pickerQuery)}
                            disabled={!pickerQuery.trim()}
                            className="h-10 shrink-0 rounded-lg bg-gold px-3 text-[12px] font-black text-[#17120a] disabled:opacity-40"
                          >
                            적용
                          </button>
                        </div>
                      </div>
                    </section>
                  </>
                ) : (
                  <>
                    {rosterPlayers.length > 0 ? (
                      <>
                        <p className="text-[11px] text-ink-3">{draft.team} · 탭 한 번으로 선택</p>
                        <div
                          className="grid grid-cols-2 gap-1.5"
                          role="group"
                          aria-label="로스터 선수"
                        >
                          {availablePlayers.map((p) => {
                            const active = selectedName === p.name;
                            return (
                              <button
                                key={p.name}
                                type="button"
                                data-testid={`lineup-picker-option-${p.name}`}
                                aria-pressed={active}
                                onClick={() => applyPlayerName(p.name)}
                                className={`flex min-h-[44px] items-center justify-between gap-1 rounded-xl border px-2.5 py-1 text-left transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                                  active
                                    ? 'border-gold/70 bg-gold/20 text-gold'
                                    : 'border-line bg-card-2 text-white hover:border-gold/40'
                                }`}
                              >
                                <span className="min-w-0 truncate text-[13px] font-bold">
                                  {p.name}
                                </span>
                                <span className="shrink-0 font-mono text-[11px] font-bold text-ink-3 tabular-nums">
                                  {p.backNumber ? `#${p.backNumber}` : p.pitcher ? 'P' : ''}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <p
                        data-testid="lineup-picker-no-roster"
                        className="text-[12px] leading-relaxed text-ink-3"
                      >
                        로스터를 불러오지 못했어요. 아래에 선수 이름을 직접 입력해 주세요.
                      </p>
                    )}

                    <div className="space-y-1.5 rounded-xl border border-line bg-card-2 p-2.5">
                      <label
                        htmlFor="lineup-picker-input"
                        className="block text-[11px] font-bold text-ink-2"
                      >
                        직접 입력
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          id="lineup-picker-input"
                          data-testid="lineup-picker-input"
                          type="text"
                          maxLength={30}
                          value={pickerQuery}
                          onChange={(e) => setPickerQuery(e.target.value)}
                          placeholder="선수 이름"
                          className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-canvas/60 px-2.5 text-[13px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60"
                        />
                        <button
                          type="button"
                          data-testid="lineup-picker-apply"
                          onClick={() => applyPlayerName(pickerQuery)}
                          disabled={!pickerQuery.trim()}
                          className="h-10 shrink-0 rounded-lg bg-gold px-3 text-[12px] font-black text-[#17120a] disabled:opacity-40"
                        >
                          적용
                        </button>
                      </div>
                      <button
                        type="button"
                        data-testid="lineup-picker-clear"
                        onClick={() => applyPlayerName('')}
                        className="h-9 w-full rounded-lg border border-line bg-card text-[12px] font-bold text-ink-2 hover:text-white"
                      >
                        비우기
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* ── 하단 고정 바: 자동 닫힘 토글 · 완료 · 다음 타순 ── */}
              <div
                data-testid="lineup-picker-footer"
                className="shrink-0 space-y-1.5 border-t border-line bg-card px-4 pt-2 pb-[calc(0.625rem+env(safe-area-inset-bottom))]"
              >
                {slotPicker ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        data-testid="lineup-picker-autoclose"
                        aria-pressed={autoClose}
                        onClick={toggleAutoClose}
                        className={`inline-flex h-7 shrink-0 items-center rounded-full border px-2 text-[11px] font-bold transition-colors ${
                          autoClose
                            ? 'border-gold/50 bg-gold/15 text-gold'
                            : 'border-line bg-card-2 text-ink-2'
                        }`}
                      >
                        완료 시 자동 닫힘 {autoClose ? 'ON' : 'OFF'}
                      </button>
                      <span
                        data-testid="lineup-picker-confirm"
                        role="status"
                        className="min-w-0 truncate text-[11px] font-bold text-emerald-300"
                      >
                        {closePending
                          ? '✓ 선택 완료 · 곧 닫혀요'
                          : autoClose
                            ? ''
                            : '다음 타순으로 이어서 입력'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="lineup-picker-done"
                        onClick={closePicker}
                        className={`h-11 rounded-xl border border-line bg-card-2 text-[13px] font-bold text-ink-2 transition-colors hover:text-white active:scale-[0.99] motion-reduce:active:scale-100 ${
                          nextSlot == null ? 'w-full' : 'flex-1'
                        }`}
                      >
                        완료
                      </button>
                      {nextSlot != null && (
                        <button
                          type="button"
                          data-testid="lineup-picker-next"
                          onClick={goNextSlot}
                          className="h-11 flex-[1.7] rounded-xl bg-gold text-[13px] font-black text-[#17120a] transition-[filter] hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
                        >
                          {nextSlotButtonLabel(slotPicker.index)}
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    data-testid="lineup-picker-done"
                    onClick={closePicker}
                    className="h-11 w-full rounded-xl border border-line bg-card-2 text-[13px] font-bold text-ink-2 transition-colors hover:text-white active:scale-[0.99] motion-reduce:active:scale-100"
                  >
                    완료
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* 관리자 「팀원 화면 미리보기」 — 현재 초대 코드·팀으로 팀원 등록 모달을 바로 연다.
          이 미리보기는 주소창(?join=)을 바꾸지 않고, 닫으면 모달만 닫힌다. */}
      {showJoinPreview && (
        <MemberJoinModal
          open={showJoinPreview}
          code={inviteCode}
          teamName={draft.team}
          rosters={rosters}
          preview
          onClose={() => setShowJoinPreview(false)}
        />
      )}
        </>
      ) : (
        <div
          data-testid="lineup-role-locked"
          className="rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-5 text-center"
        >
          <p className="text-[14px] font-black text-amber-100">{LINEUP_ROLE_LOCK_MESSAGE}</p>
          <p className="mt-1.5 text-[12px] leading-relaxed font-bold text-amber-200/90">
            오더지 작성과 팀원 초대 링크는 감독·단장·총무만 볼 수 있어요.
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
            위에서 감독·단장·총무를 누르면 화면이 다시 열려요.
          </p>
        </div>
      )}
    </div>
  );
}
