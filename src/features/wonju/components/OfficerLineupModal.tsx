import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  BellOff,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Trash2,
  Users,
  X
} from 'lucide-react';
import {
  LINEUP_FIELDS,
  LINEUP_POSITIONS,
  LINEUP_POSITION_SHORT_LABELS,
  LINEUP_SHARE_URL,
  LINEUP_SIDES,
  buildJoinUrl,
  findNextLineupGame,
  formatJoinShareMessage,
  resolveTeamClubId,
  type LineupPosition,
  type LineupSide,
  type RosterPlayer,
  type RosterTeam
} from '../adminLineup';
import { getScheduleUpcoming } from '../dataClient';
import { sameTeam } from '../myTeams';
import {
  OFFICER_ROLE_LABELS,
  ensureFreshKakaoSession,
  loadKakaoSession,
  normalizePushSubscription,
  readCurrentPushSubscription,
  resignOfficerRole,
  type OfficerApplication
} from '../officerAuth';
import { todayKstIso, type ScheduleGame } from '../schedule';
import {
  TEAM_LINEUP_MESSAGES,
  applyAttendanceTap,
  createEmptyTeamLineupSlots,
  fetchLatestTeamLineup,
  fetchTeamMembers,
  formatTeamLineupShareText,
  getOrCreateTeamInvite,
  mergeRosterWithMembers,
  removeTeamMember,
  rotateTeamInvite,
  saveTeamLineupDraft,
  sendTeamLineupPush,
  updateMyMemberPush,
  type LineupSendOutcome,
  type TeamInviteInfo,
  type TeamLineupSlot,
  type TeamMemberRecord
} from '../teamLineup';
import { ensurePushSubscription } from '../webPush';
import { useDialogA11y } from './Shared';
import { ACTION_LOADING_LABELS, ActionLoadingOverlay } from './ActionLoadingOverlay';

// ============================================================================
// 팀 운영진 전용 — 오더지 작성 · 즉시발송 · 팀원/초대 링크 관리 모달 (360px · 50~60대 최적화)
//   · 승인된 감독·총무·단장 동일 권한.
//   · 2탭: [오더지 작성] | [팀원 관리]
//   · 20~30명 팀도 스크롤 과다 없이 1화면에서 찾도록 검색 + 기본 접기(더 보기) 제공.
// ============================================================================

export type OfficerLineupModalProps = {
  open: boolean;
  officer: OfficerApplication | null;
  initialTab?: 'lineup' | 'members';
  rosters?: RosterTeam[];
  onClose: () => void;
};

const MEMBER_PREVIEW_LIMIT = 8;
const ATTENDANCE_PREVIEW_LIMIT = 12;

type MainTab = 'lineup' | 'members';
type ComposeMode = 'manual' | 'attendance';
type PickerTarget = { kind: 'slot'; index: number } | { kind: 'pitcher' } | null;

async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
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

export default function OfficerLineupModal({
  open,
  officer,
  initialTab = 'lineup',
  rosters,
  onClose
}: OfficerLineupModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const visible = Boolean(open && officer);
  useDialogA11y(visible, onClose, panelRef);

  const [tab, setTab] = useState<MainTab>(initialTab);
  const [composeMode, setComposeMode] = useState<ComposeMode>('manual');
  const [loading, setLoading] = useState(false);

  // 오더지 상태
  const [lineupId, setLineupId] = useState<string | null>(null);
  const [gameId, setGameId] = useState<string | null>(null);
  const [gameDate, setGameDate] = useState(() => todayKstIso());
  const [gameTime, setGameTime] = useState('10:00');
  const [field, setField] = useState<string>('태장 2구장');
  const [side, setSide] = useState<LineupSide | ''>('1루(홈)');
  const [opponent, setOpponent] = useState('');
  const [pitcherId, setPitcherId] = useState<string | null>(null);
  const [pitcherName, setPitcherName] = useState('');
  const [slots, setSlots] = useState<TeamLineupSlot[]>(() => createEmptyTeamLineupSlots());
  const [revised, setRevised] = useState(false);
  const [lastSentGameDate, setLastSentGameDate] = useState<string | null>(null);
  const [editMetaOpen, setEditMetaOpen] = useState(false);
  const [picker, setPicker] = useState<PickerTarget>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [attendanceQuery, setAttendanceQuery] = useState('');
  const [showAllAttendance, setShowAllAttendance] = useState(false);

  // 팀원 · 초대 링크 · 본인 권한 내려놓기 상태
  const [members, setMembers] = useState<TeamMemberRecord[]>([]);
  const [memberFilter, setMemberFilter] = useState<'all' | 'push_on' | 'push_off'>('all');
  const [memberQuery, setMemberQuery] = useState('');
  const [showAllMembers, setShowAllMembers] = useState(false);
  const [invite, setInvite] = useState<TeamInviteInfo | null>(null);
  const [rotatingInvite, setRotatingInvite] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [resigning, setResigning] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [enablingMyPush, setEnablingMyPush] = useState(false);

  // 저장·발송·복사 피드백
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [lastOutcome, setLastOutcome] = useState<LineupSendOutcome | null>(null);
  const [copiedFlag, setCopiedFlag] = useState<'lineup' | 'invite' | null>(null);

  const teamRoster = useMemo(() => {
    if (!officer || !Array.isArray(rosters)) return null;
    return (
      rosters.find((t) => sameTeam({ name: t.name, clubId: t.clubId }, { name: officer.teamName, clubId: officer.teamId })) ??
      null
    );
  }, [officer, rosters]);

  // 공식 로스터 + 초대 링크로 직접 입력 가입한 신입 팀원까지 모두 오더지 선택 목록에 포함
  const rosterPlayers = useMemo(
    () => mergeRosterWithMembers(teamRoster?.players ?? [], members),
    [teamRoster, members]
  );

  // 동명이인 구분용 이름 빈도맵
  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of rosterPlayers) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
    const set = new Set<string>();
    counts.forEach((c, n) => {
      if (c > 1) set.add(n);
    });
    return set;
  }, [rosterPlayers]);

  // 모달 열릴 때: 최신 오더지 + 다음 경기 일정 + 팀원 목록 + 초대 토큰 로드
  useEffect(() => {
    if (!visible || !officer) return;
    let alive = true;
    setTab(initialTab);
    setComposeMode('manual');
    setPicker(null);
    setPickerQuery('');
    setAttendanceQuery('');
    setShowAllAttendance(false);
    setMemberFilter('all');
    setMemberQuery('');
    setShowAllMembers(false);
    setConfirmReset(false);
    setResetDone(false);
    setConfirmRotate(false);
    setConfirmRemoveId(null);
    setConfirmResign(false);
    setStatusMsg(null);
    setLastOutcome(null);
    setCopiedFlag(null);
    setEditMetaOpen(false);
    setLoading(true);

    const hydrate = async () => {
      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!alive || !fresh) {
        if (alive) {
          setStatusMsg({ kind: 'error', text: TEAM_LINEUP_MESSAGES.loginExpired });
          setLoading(false);
        }
        return;
      }
      setCurrentUserId(fresh.userId);
      const [latest, teamMembers, inviteInfo, scheduleRes] = await Promise.all([
        fetchLatestTeamLineup(fresh, officer.teamId),
        fetchTeamMembers(fresh, officer.teamId),
        getOrCreateTeamInvite(fresh, officer.teamId, officer.teamName),
        getScheduleUpcoming().catch(() => null)
      ]);
      if (!alive) return;

      // 운영진 본인이 팀원으로 등록돼 있는데 오더 알림이 비어 있고, 이 기기에 이미 활성 구독이 있다면 자동 연결
      let resolvedMembers = teamMembers;
      const myOwnMember = teamMembers.find((m) => m.userId === fresh.userId && !m.hasPush);
      if (myOwnMember) {
        const currentSub = await readCurrentPushSubscription().catch(() => null);
        if (alive && currentSub) {
          const ok = await updateMyMemberPush(fresh, officer.teamId, currentSub).catch(() => false);
          if (alive && ok) {
            resolvedMembers = teamMembers.map((m) =>
              m.id === myOwnMember.id ? { ...m, hasPush: true } : m
            );
          }
        }
      }

      setMembers(resolvedMembers);
      setInvite(inviteInfo);

      const games: ScheduleGame[] = Array.isArray(scheduleRes?.games) ? scheduleRes.games : [];
      const clubId = resolveTeamClubId(games, officer.teamName) || officer.teamId;
      const nextGame = findNextLineupGame(games, { name: officer.teamName, clubId });

      if (latest) {
        setLineupId(latest.id);
        setGameId(latest.gameId);
        setGameDate(latest.gameDate || nextGame?.date || todayKstIso());
        setGameTime(latest.gameTime || nextGame?.time || '10:00');
        setField(latest.field || nextGame?.field || '태장 2구장');
        setSide(latest.side || nextGame?.side || '1루(홈)');
        setOpponent(latest.opponent || nextGame?.opponent || '');
        setPitcherId(latest.pitcherId);
        setPitcherName(latest.pitcherName);
        setSlots(latest.slots);
        setRevised(latest.status === 'sent');
        setLastSentGameDate(latest.status === 'sent' ? latest.gameDate || null : null);
      } else {
        setLineupId(null);
        setGameId(nextGame?.gameId ?? null);
        setGameDate(nextGame?.date || todayKstIso());
        setGameTime(nextGame?.time || '10:00');
        setField(nextGame?.field || '태장 2구장');
        setSide(nextGame?.side || '1루(홈)');
        setOpponent(nextGame?.opponent || '');
        setPitcherId(null);
        setPitcherName('');
        setSlots(createEmptyTeamLineupSlots());
        setRevised(false);
        setLastSentGameDate(null);
      }
      setLoading(false);
    };

    void hydrate();
    return () => {
      alive = false;
    };
  }, [visible, officer, initialTab]);

  const filledCount = useMemo(() => slots.filter((s) => Boolean(s.name.trim())).length, [slots]);
  const pushReadyCount = useMemo(() => members.filter((m) => m.hasPush).length, [members]);

  const shareText = useMemo(() => {
    if (!officer) return '';
    return formatTeamLineupShareText({
      teamName: officer.teamName,
      gameDate,
      gameTime,
      field,
      side,
      opponent,
      pitcherName,
      slots,
      revised
    });
  }, [officer, gameDate, gameTime, field, side, opponent, pitcherName, slots, revised]);

  const inviteUrl = useMemo(() => {
    if (!invite?.inviteToken) return '';
    const base = typeof window !== 'undefined' ? `${window.location.origin}/` : LINEUP_SHARE_URL;
    return buildJoinUrl(base, invite.inviteToken);
  }, [invite]);

  const handleSwap = useCallback((idx: number, dir: -1 | 1) => {
    setSlots((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = prev.map((s) => ({ ...s }));
      const tmp = next[idx];
      next[idx] = next[target];
      next[target] = tmp;
      return next;
    });
  }, []);

  const handlePickSlotPlayer = useCallback((index: number, p: RosterPlayer) => {
    setResetDone(false);
    setSlots((prev) =>
      prev.map((s, i) =>
        i === index
          ? { ...s, playerId: p.playerId ?? null, name: p.name, backNumber: p.backNumber }
          : s
      )
    );
  }, []);

  const handlePickSlotPos = useCallback((index: number, pos: LineupPosition | '') => {
    setSlots((prev) => prev.map((s, i) => (i === index ? { ...s, position: pos } : s)));
  }, []);

  const handleClearSlot = useCallback((index: number) => {
    setSlots((prev) =>
      prev.map((s, i) =>
        i === index ? { playerId: null, name: '', backNumber: null, position: '' } : s
      )
    );
  }, []);

  // 2단계 확인형 오더 초기화 — 로컬 화면의 선발 투수·타순만 비운다(경기 정보 유지 · DB 저장/발송 자동 호출 0)
  const handleResetLineup = useCallback(() => {
    setPitcherId(null);
    setPitcherName('');
    setSlots(createEmptyTeamLineupSlots());
    setConfirmReset(false);
    setResetDone(true);
    setPicker(null);
    setLastOutcome(null);
  }, []);

  const handleSave = useCallback(async (): Promise<string | null> => {
    if (!officer || saving) return null;
    setSaving(true);
    setResetDone(false);
    setStatusMsg(null);
    try {
      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!fresh) {
        setStatusMsg({ kind: 'error', text: TEAM_LINEUP_MESSAGES.loginExpired });
        return null;
      }
      const res = await saveTeamLineupDraft(fresh, {
        id: lineupId,
        teamId: officer.teamId,
        teamName: officer.teamName,
        gameId,
        gameDate,
        gameTime,
        field,
        side,
        opponent,
        pitcherId,
        pitcherName,
        slots,
        revised
      });
      if (!res.ok) {
        setStatusMsg({ kind: 'error', text: res.message });
        return null;
      }
      setLineupId(res.lineup.id);
      setStatusMsg({ kind: 'ok', text: '임시저장 완료! 폰을 닫아도 그대로 유지돼요.' });
      return res.lineup.id;
    } finally {
      setSaving(false);
    }
  }, [
    officer,
    saving,
    lineupId,
    gameId,
    gameDate,
    gameTime,
    field,
    side,
    opponent,
    pitcherId,
    pitcherName,
    slots,
    revised
  ]);

  const handleSendNow = useCallback(async () => {
    if (!officer || sending) return;
    setSending(true);
    setResetDone(false);
    setStatusMsg(null);
    setLastOutcome(null);
    try {
      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!fresh) {
        setStatusMsg({ kind: 'error', text: TEAM_LINEUP_MESSAGES.loginExpired });
        return;
      }
      // 1) 항상 최신 내용 먼저 DB 저장
      const saved = await saveTeamLineupDraft(fresh, {
        id: lineupId,
        teamId: officer.teamId,
        teamName: officer.teamName,
        gameId,
        gameDate,
        gameTime,
        field,
        side,
        opponent,
        pitcherId,
        pitcherName,
        slots,
        revised
      });
      if (!saved.ok) {
        setStatusMsg({ kind: 'error', text: saved.message });
        return;
      }
      setLineupId(saved.lineup.id);

      // 2) Edge Function send-lineup-push 호출
      const outcome = await sendTeamLineupPush(fresh, saved.lineup.id, revised);
      setLastOutcome(outcome);
      if (outcome.ok) {
        setRevised(true);
        setLastSentGameDate(gameDate || null);
        setStatusMsg({ kind: 'ok', text: outcome.message });
      } else {
        setStatusMsg({ kind: 'error', text: outcome.message });
      }
    } finally {
      setSending(false);
    }
  }, [
    officer,
    sending,
    lineupId,
    gameId,
    gameDate,
    gameTime,
    field,
    side,
    opponent,
    pitcherId,
    pitcherName,
    slots,
    revised
  ]);

  const handleCopyLineup = useCallback(async () => {
    const ok = await copyToClipboard(shareText);
    if (ok) {
      setCopiedFlag('lineup');
      setTimeout(() => setCopiedFlag((c) => (c === 'lineup' ? null : c)), 2200);
    }
  }, [shareText]);

  const handleCopyInvite = useCallback(async () => {
    if (!officer || !inviteUrl) return;
    const msg = formatJoinShareMessage(officer.teamName, inviteUrl);
    const ok = await copyToClipboard(msg);
    if (ok) {
      setCopiedFlag('invite');
      setTimeout(() => setCopiedFlag((c) => (c === 'invite' ? null : c)), 2200);
    }
  }, [officer, inviteUrl]);

  const handleRotateInvite = useCallback(async () => {
    if (!officer || rotatingInvite) return;
    setRotatingInvite(true);
    setConfirmRotate(false);
    try {
      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!fresh) return;
      const next = await rotateTeamInvite(fresh, officer.teamId, officer.teamName);
      if (next) {
        setInvite(next);
        setStatusMsg({ kind: 'ok', text: '새 초대 링크가 발급되었어요. 이전 링크는 즉시 폐기됐어요.' });
      }
    } finally {
      setRotatingInvite(false);
    }
  }, [officer, rotatingInvite]);

  const handleRemoveMember = useCallback(
    async (memberId: string) => {
      if (removingId) return;
      setRemovingId(memberId);
      setConfirmRemoveId(null);
      try {
        const fresh = await ensureFreshKakaoSession(loadKakaoSession());
        if (!fresh) return;
        const ok = await removeTeamMember(fresh, memberId);
        if (ok) {
          setMembers((prev) => prev.filter((m) => m.id !== memberId));
        }
      } finally {
        setRemovingId(null);
      }
    },
    [removingId]
  );

  const handleEnableMyPush = useCallback(async () => {
    if (!officer || enablingMyPush) return;
    setEnablingMyPush(true);
    try {
      const ensured = await ensurePushSubscription();
      if (!ensured.ok || !ensured.subscription || typeof ensured.subscription.toJSON !== 'function') {
        setStatusMsg({
          kind: 'error',
          text: ensured.notice || '알림을 켜지 못했어요. 브라우저 알림 권한을 확인해 주세요.'
        });
        return;
      }
      const sub = normalizePushSubscription(ensured.subscription.toJSON());
      if (!sub) return;
      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!fresh) {
        setStatusMsg({ kind: 'error', text: TEAM_LINEUP_MESSAGES.loginExpired });
        return;
      }
      const ok = await updateMyMemberPush(fresh, officer.teamId, sub);
      if (ok) {
        setMembers((prev) =>
          prev.map((m) => (m.userId === fresh.userId ? { ...m, hasPush: true } : m))
        );
        setStatusMsg({ kind: 'ok', text: '🔔 내 기기 오더 알림이 연결되었어요!' });
      }
    } finally {
      setEnablingMyPush(false);
    }
  }, [officer, enablingMyPush]);

  const handleResignOfficer = useCallback(async () => {
    if (!officer || resigning) return;
    setResigning(true);
    setConfirmResign(false);
    try {
      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!fresh) {
        setStatusMsg({ kind: 'error', text: TEAM_LINEUP_MESSAGES.loginExpired });
        return;
      }
      const res = await resignOfficerRole(fresh, officer.id);
      if (res.ok) {
        onClose();
      } else {
        setStatusMsg({ kind: 'error', text: res.message });
      }
    } finally {
      setResigning(false);
    }
  }, [officer, resigning, onClose]);

  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    return members.filter((m) => {
      if (memberFilter === 'push_on' && !m.hasPush) return false;
      if (memberFilter === 'push_off' && m.hasPush) return false;
      if (!q) return true;
      return (
        m.playerName.toLowerCase().includes(q) ||
        (m.backNumber ? m.backNumber.includes(q) : false)
      );
    });
  }, [members, memberFilter, memberQuery]);

  const visibleMembers = useMemo(() => {
    if (showAllMembers || memberQuery.trim()) return filteredMembers;
    return filteredMembers.slice(0, MEMBER_PREVIEW_LIMIT);
  }, [filteredMembers, showAllMembers, memberQuery]);

  const filteredAttendancePlayers = useMemo(() => {
    const q = attendanceQuery.trim().toLowerCase();
    if (!q) return rosterPlayers;
    return rosterPlayers.filter(
      (p) =>
        p.name.toLowerCase().includes(q) || (p.backNumber ? p.backNumber.includes(q) : false)
    );
  }, [rosterPlayers, attendanceQuery]);

  const visibleAttendancePlayers = useMemo(() => {
    if (showAllAttendance || attendanceQuery.trim()) return filteredAttendancePlayers;
    return filteredAttendancePlayers.slice(0, ATTENDANCE_PREVIEW_LIMIT);
  }, [filteredAttendancePlayers, showAllAttendance, attendanceQuery]);

  const filteredPickerPlayers = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return rosterPlayers;
    return rosterPlayers.filter(
      (p) =>
        p.name.toLowerCase().includes(q) || (p.backNumber ? p.backNumber.includes(q) : false)
    );
  }, [rosterPlayers, pickerQuery]);

  if (!visible || !officer) return null;

  const roleLabel = OFFICER_ROLE_LABELS[officer.role];
  const activeSlot = picker?.kind === 'slot' ? slots[picker.index] : null;
  const lineupEmpty = filledCount === 0 && !pitcherName.trim();

  // 공용 액션 로딩 오버레이 문구 — 느린 저장·발송·초대 링크 재발급·팀원 해제·권한 내려놓기·알림 연결
  const actionLoadingLabel = sending
    ? ACTION_LOADING_LABELS.lineupSend
    : saving
      ? ACTION_LOADING_LABELS.lineupSave
      : rotatingInvite
        ? ACTION_LOADING_LABELS.inviteRotate
        : resigning
          ? ACTION_LOADING_LABELS.officerResign
          : enablingMyPush
            ? ACTION_LOADING_LABELS.pushConnect
            : removingId
              ? ACTION_LOADING_LABELS.memberRemove
              : null;

  const content = (
    <div
      data-testid="officer-lineup-modal"
      className="fixed inset-0 z-[130] flex items-end justify-center bg-black/80 p-0 wgg-fade-in sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="officer-lineup-title"
        tabIndex={-1}
        className="flex max-h-[95dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-gold/35 bg-[#0B1120] shadow-2xl outline-none wgg-pop-in sm:max-w-[540px] sm:rounded-3xl"
      >
        {/* ── 헤더 ── */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 pt-4 pb-3">
          <div className="min-w-0 flex-1">
            <h2
              id="officer-lineup-title"
              className="truncate text-[19px] leading-tight font-black text-white"
            >
              📋 {officer.teamName} 오더지 관리
            </h2>
            <p className="text-[12px] font-bold text-gold-soft">
              {roleLabel} 권한 · 등록 팀원 {members.length}명 (알림 {pushReadyCount}명)
            </p>
          </div>
          <button
            type="button"
            data-testid="officer-lineup-close"
            aria-label="닫기"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-card-2 text-ink-2 transition-colors hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* ── 상단 2탭: 오더지 작성 | 팀원 관리 ── */}
        <div className="grid shrink-0 grid-cols-2 gap-1.5 border-b border-line bg-card/60 px-4 py-2">
          <button
            type="button"
            data-testid="officer-tab-lineup"
            onClick={() => {
              setTab('lineup');
              setStatusMsg(null);
            }}
            className={`min-h-[42px] rounded-xl text-[14px] font-black transition-colors ${
              tab === 'lineup'
                ? 'bg-gold text-[#17120a]'
                : 'border border-line bg-card-2 text-ink-2 hover:text-white'
            }`}
          >
            ⚾ 오더지 작성 ({filledCount}/9)
          </button>
          <button
            type="button"
            data-testid="officer-tab-members"
            onClick={() => {
              setTab('members');
              setStatusMsg(null);
            }}
            className={`inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl text-[14px] font-black transition-colors ${
              tab === 'members'
                ? 'bg-gold text-[#17120a]'
                : 'border border-line bg-card-2 text-ink-2 hover:text-white'
            }`}
          >
            <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
            팀원 관리 ({members.length})
          </button>
        </div>

        {/* ── 본문 ── */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-4 py-3.5">
          {loading ? (
            <div className="py-12 text-center text-[15px] font-bold text-ink-2">
              우리 팀 오더지와 팀원 목록을 불러오는 중...
            </div>
          ) : tab === 'lineup' ? (
            <>
              {/* 경기 정보 카드 */}
              <section className="space-y-2 rounded-2xl border border-line bg-card-2 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[14px] font-black text-white tabular-nums">
                      {gameDate} {gameTime} · {field} {side ? `· ${side}` : ''}
                    </p>
                    <p className="text-[12px] font-bold text-ink-2">
                      {opponent ? `상대: ${opponent}` : '예정 경기 수동 입력 가능'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditMetaOpen((v) => !v)}
                    className="shrink-0 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[12px] font-bold text-ink-2 hover:text-white"
                  >
                    {editMetaOpen ? '접기' : '경기 수정'}
                  </button>
                </div>

                {editMetaOpen && (
                  <div className="grid grid-cols-1 gap-2 border-t border-line/70 pt-2.5 text-[13px] min-[400px]:grid-cols-2">
                    <label className="min-w-0 space-y-1">
                      <span className="block text-[11px] font-bold text-ink-3">날짜</span>
                      <input
                        type="date"
                        value={gameDate}
                        onChange={(e) => {
                          const nextDate = e.target.value;
                          setGameDate(nextDate);
                          // 마지막 발송일과 다른 새 경기 날짜로 바꾸면 [수정] 표시 해제 + 새 오더지 생성
                          if (lastSentGameDate && nextDate && nextDate !== lastSentGameDate) {
                            setRevised(false);
                            setLineupId(null);
                          }
                        }}
                        className="min-h-[42px] w-full min-w-0 max-w-full rounded-lg border border-line bg-canvas px-2 text-white"
                      />
                    </label>
                    <label className="min-w-0 space-y-1">
                      <span className="block text-[11px] font-bold text-ink-3">시간</span>
                      <input
                        type="time"
                        value={gameTime}
                        onChange={(e) => setGameTime(e.target.value)}
                        className="min-h-[42px] w-full min-w-0 max-w-full rounded-lg border border-line bg-canvas px-2 text-white"
                      />
                    </label>
                    <label className="min-w-0 space-y-1">
                      <span className="block text-[11px] font-bold text-ink-3">구장</span>
                      <select
                        value={field}
                        onChange={(e) => setField(e.target.value)}
                        className="min-h-[42px] w-full min-w-0 max-w-full rounded-lg border border-line bg-canvas px-2 text-white"
                      >
                        {LINEUP_FIELDS.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="min-w-0 space-y-1">
                      <span className="block text-[11px] font-bold text-ink-3">더그아웃</span>
                      <select
                        value={side}
                        onChange={(e) => setSide(e.target.value as LineupSide | '')}
                        className="min-h-[42px] w-full min-w-0 max-w-full rounded-lg border border-line bg-canvas px-2 text-white"
                      >
                        {LINEUP_SIDES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="min-w-0 space-y-1 min-[400px]:col-span-2">
                      <span className="block text-[11px] font-bold text-ink-3">상대팀</span>
                      <input
                        type="text"
                        maxLength={40}
                        value={opponent}
                        onChange={(e) => setOpponent(e.target.value)}
                        placeholder="예: 원주스타즈"
                        className="min-h-[42px] w-full min-w-0 max-w-full rounded-lg border border-line bg-canvas px-2.5 text-white"
                      />
                    </label>
                  </div>
                )}

                {/* 선발 투수 1줄 버튼 */}
                <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-2">
                  <span className="shrink-0 text-[13px] font-black whitespace-nowrap text-sky-300">
                    선발 투수(P)
                  </span>
                  <button
                    type="button"
                    data-testid="officer-pick-pitcher"
                    onClick={() => setPicker({ kind: 'pitcher' })}
                    className="min-h-[40px] min-w-0 max-w-[65%] truncate rounded-xl border border-line bg-card px-3 text-[14px] font-black text-white hover:border-gold/50"
                  >
                    {pitcherName || '투수 선택 →'}
                  </button>
                </div>
              </section>

              {/* 작성 방식 전환: 직접 배치 | 현장 출석순 */}
              <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-line bg-card-2 p-1">
                <button
                  type="button"
                  data-testid="officer-mode-manual"
                  onClick={() => setComposeMode('manual')}
                  className={`min-h-[38px] rounded-lg text-[13px] font-black transition-colors ${
                    composeMode === 'manual' ? 'bg-slate-100 text-slate-900' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  직접 배치 (1~9번)
                </button>
                <button
                  type="button"
                  data-testid="officer-mode-attendance"
                  onClick={() => setComposeMode('attendance')}
                  className={`min-h-[38px] rounded-lg text-[13px] font-black transition-colors ${
                    composeMode === 'attendance' ? 'bg-emerald-400 text-slate-950' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  ⚡ 현장 출석순 채우기
                </button>
              </div>

              {composeMode === 'attendance' ? (
                /* ── 현장 출석순 빠른 채우기 모드 (어르신용 큰 버튼 + 검색 + 더 보기) ── */
                <section data-testid="officer-attendance-grid" className="space-y-2.5">
                  <p className="rounded-xl border border-emerald-400/30 bg-emerald-950/25 px-3 py-2 text-[13px] leading-snug font-bold text-emerald-200">
                    도착한 선수를 순서대로 누르면 1~9번이 자동 채워져요. (다시 누르면 취소)
                  </p>

                  {/* 현재 채워진 타순 1줄 요약 */}
                  {filledCount > 0 && (
                    <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-card-2 px-2.5 py-2">
                      {slots.map((s, idx) =>
                        s.name ? (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[12px] font-black text-emerald-200"
                          >
                            <span className="text-gold">{idx + 1}</span>
                            {s.name}
                          </span>
                        ) : null
                      )}
                    </div>
                  )}

                  {/* 이름·등번호 빠른 검색 (10명 초과 팀) */}
                  {rosterPlayers.length > 10 && (
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3" />
                      <input
                        type="search"
                        value={attendanceQuery}
                        onChange={(e) => setAttendanceQuery(e.target.value)}
                        placeholder="이름이나 등번호로 빠르게 찾기"
                        className="min-h-[44px] w-full rounded-xl border border-line bg-card-2 pr-3 pl-9 text-[16px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60"
                      />
                    </div>
                  )}

                  {filteredAttendancePlayers.length === 0 ? (
                    <p
                      data-testid="officer-attendance-empty"
                      className="rounded-xl border border-line bg-card-2 px-3 py-5 text-center text-[13px] font-bold text-ink-2"
                    >
                      {attendanceQuery.trim()
                        ? '검색 결과가 없어요.'
                        : '불러온 선수 명단이 없어요. 팀원 관리에서 초대 링크를 공유해 주세요.'}
                    </p>
                  ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {visibleAttendancePlayers.map((p, idx) => {
                      const slotIndex = slots.findIndex((s) =>
                        p.playerId && s.playerId ? s.playerId === p.playerId : s.name === p.name
                      );
                      const picked = slotIndex >= 0;
                      const isHomonym = duplicateNames.has(p.name);
                      return (
                        <button
                          key={p.playerId || `${p.name}-${idx}`}
                          type="button"
                          onClick={() => setSlots((prev) => applyAttendanceTap(prev, p))}
                          className={`flex min-h-[50px] min-w-0 items-center justify-between gap-1.5 rounded-xl border-2 px-3 py-1.5 text-left transition-colors ${
                            picked
                              ? 'border-emerald-400 bg-emerald-500/20 text-white'
                              : 'border-line bg-card-2 text-slate-200 hover:border-gold/40'
                          }`}
                        >
                          <span className="min-w-0 truncate">
                            <span className="block truncate text-[15px] font-black">{p.name}</span>
                            {(p.backNumber || isHomonym || p.isRookieMember) && (
                              <span className="block text-[11.5px] font-bold text-ink-3">
                                {p.backNumber ? `#${p.backNumber}` : ''}{' '}
                                {p.isRookieMember ? '신입' : isHomonym ? (p.pitcher ? '투수' : '타자') : ''}
                              </span>
                            )}
                          </span>
                          {picked ? (
                            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-400 text-[13px] font-black text-slate-950 tabular-nums">
                              {slotIndex + 1}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                  )}

                  {!attendanceQuery.trim() && filteredAttendancePlayers.length > ATTENDANCE_PREVIEW_LIMIT && (
                    <button
                      type="button"
                      onClick={() => setShowAllAttendance((v) => !v)}
                      className="min-h-[44px] w-full rounded-xl border border-line bg-card px-3 text-[13.5px] font-black text-gold-soft hover:text-white"
                    >
                      {showAllAttendance
                        ? '선수 목록 접기 ▴'
                        : `나머지 ${filteredAttendancePlayers.length - ATTENDANCE_PREVIEW_LIMIT}명 더 보기 (전체 ${filteredAttendancePlayers.length}명) ▾`}
                    </button>
                  )}
                </section>
              ) : (
                /* ── 직접 배치 1~9번 타순 ── */
                <section className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-[13px] font-black text-gold-soft">1~9번 타순</span>
                    {!confirmReset && (
                      <button
                        type="button"
                        data-testid="officer-lineup-reset-btn"
                        disabled={lineupEmpty}
                        onClick={() => setConfirmReset(true)}
                        className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-rose-400/50 bg-rose-500/10 px-2.5 text-[12.5px] font-black whitespace-nowrap text-rose-200 transition-colors hover:bg-rose-500/20 disabled:opacity-40"
                      >
                        <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        초기화
                      </button>
                    )}
                  </div>

                  {confirmReset && (
                    <div
                      data-testid="officer-lineup-reset-panel"
                      className="space-y-2 rounded-2xl border-2 border-rose-400/60 bg-rose-950/30 p-3"
                    >
                      <p className="text-[14px] leading-snug font-black text-rose-100">
                        타순·선발 투수만 비울까요?
                      </p>
                      <p className="text-[12px] leading-snug font-bold text-rose-200/80">
                        경기 날짜·구장·상대팀은 그대로 남고, 저장된 오더지는 덮어쓰기 전까지 안전해요.
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          data-testid="officer-lineup-reset-cancel"
                          onClick={() => setConfirmReset(false)}
                          className="min-h-[44px] rounded-xl border border-line bg-card text-[14px] font-bold text-ink-2"
                        >
                          취소
                        </button>
                        <button
                          type="button"
                          data-testid="officer-lineup-reset-confirm"
                          onClick={handleResetLineup}
                          className="min-h-[44px] rounded-xl bg-rose-500 text-[14px] font-black text-white"
                        >
                          비우기
                        </button>
                      </div>
                    </div>
                  )}

                  {resetDone && (
                    <p
                      role="status"
                      data-testid="officer-lineup-reset-done"
                      className="rounded-xl border border-emerald-400/40 bg-emerald-950/30 px-3 py-2 text-[13px] leading-snug font-bold text-emerald-200"
                    >
                      선발 투수·타순을 비웠어요. 새로 작성 후 저장 또는 발송해 주세요.
                      <span className="mt-0.5 block text-[11.5px] font-bold text-emerald-200/75">
                        저장·발송된 기존 오더지는 덮어쓰기 전까지 그대로 남아 있어요.
                      </span>
                    </p>
                  )}

                  {slots.map((slot, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-1.5 rounded-xl border border-line bg-card-2 px-2 py-1.5"
                    >
                      <span className="w-7 shrink-0 text-center text-[14px] font-black text-gold tabular-nums">
                        {i + 1}번
                      </span>
                      <button
                        type="button"
                        data-testid={`officer-slot-${i + 1}`}
                        onClick={() => setPicker({ kind: 'slot', index: i })}
                        className="flex min-h-[42px] min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-line/80 bg-card px-2.5 text-left hover:border-gold/50"
                      >
                        <span
                          className={`truncate text-[14.5px] font-black ${
                            slot.name ? 'text-white' : 'text-ink-3'
                          }`}
                        >
                          {slot.name ? `${slot.name}${slot.backNumber ? ` #${slot.backNumber}` : ''}` : '선수 선택'}
                        </span>
                        <span
                          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11.5px] font-black ${
                            slot.position
                              ? 'bg-gold/20 text-gold'
                              : 'bg-white/[0.05] text-ink-3'
                          }`}
                        >
                          {slot.position || '포지션'}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          aria-label={`${i + 1}번 위로`}
                          disabled={i === 0}
                          onClick={() => handleSwap(i, -1)}
                          className="inline-flex h-9 w-8 items-center justify-center rounded-lg border border-line bg-card text-ink-2 disabled:opacity-30"
                        >
                          <ChevronUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`${i + 1}번 아래로`}
                          disabled={i === slots.length - 1}
                          onClick={() => handleSwap(i, 1)}
                          className="inline-flex h-9 w-8 items-center justify-center rounded-lg border border-line bg-card text-ink-2 disabled:opacity-30"
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              {/* 수정 재발송 토글 + 단톡방 복사 바로가기 */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-card-2 px-3 py-2.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-bold text-slate-200">
                  <input
                    type="checkbox"
                    checked={revised}
                    onChange={(e) => setRevised(e.target.checked)}
                    className="h-4 w-4 accent-[#FACC15]"
                  />
                  <span>[수정] 오더 재발송 표시</span>
                </label>
                <button
                  type="button"
                  data-testid="officer-copy-lineup"
                  onClick={() => void handleCopyLineup()}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[#FEE500]/50 bg-[#FEE500]/15 px-3 text-[12.5px] font-black text-[#FEE500] hover:bg-[#FEE500]/25"
                >
                  {copiedFlag === 'lineup' ? (
                    <>
                      <Check className="h-3.5 w-3.5" /> 복사 완료!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" /> 카톡 단톡방 복사
                    </>
                  )}
                </button>
              </div>
            </>
          ) : (
            /* ── 탭 2: 팀원 관리 & 전용 초대 링크 ── */
            <div className="space-y-4">
              {statusMsg && (
                <p
                  role="status"
                  data-testid="officer-members-status-msg"
                  className={`rounded-xl border px-3 py-2 text-[12.5px] font-bold ${
                    statusMsg.kind === 'ok'
                      ? 'border-emerald-400/40 bg-emerald-950/35 text-emerald-200'
                      : 'border-rose-400/40 bg-rose-950/35 text-rose-200'
                  }`}
                >
                  {statusMsg.text}
                </p>
              )}
              {/* 전용 초대 링크 카드 */}
              <section className="space-y-2.5 rounded-2xl border border-gold/35 bg-card-2 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[15px] font-black text-white">우리 팀 전용 초대 링크</h3>
                  <span className="rounded-md bg-gold/15 px-2 py-0.5 text-[11px] font-black text-gold">
                    운영진 전용
                  </span>
                </div>
                <p className="text-[12.5px] leading-relaxed text-ink-2">
                  팀 단톡방에 공유하면 팀원이 카카오로 1초 로그인 후 자기 이름을 영구 등록해요.
                </p>
                {inviteUrl ? (
                  <>
                    <div className="rounded-xl border border-line bg-canvas px-3 py-2 font-mono text-[12px] text-slate-200 break-all">
                      {inviteUrl}
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        data-testid="officer-copy-invite"
                        onClick={() => void handleCopyInvite()}
                        className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#FEE500] px-3 text-[14px] font-black text-[#191919]"
                      >
                        {copiedFlag === 'invite' ? (
                          <>
                            <Check className="h-4 w-4" /> 카톡 안내문 복사됨!
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4" /> 카톡 초대 안내문 복사
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        data-testid="officer-rotate-invite"
                        disabled={rotatingInvite}
                        onClick={() => setConfirmRotate(true)}
                        className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-line bg-card px-3 text-[13.5px] font-bold text-ink-2 hover:text-white"
                      >
                        <RefreshCw className="h-4 w-4" />
                        링크 재발급
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-[12.5px] font-bold text-amber-300">
                    초대 링크를 불러오지 못했어요. Supabase SQL 설정을 확인해 주세요.
                  </p>
                )}

                {confirmRotate && (
                  <div className="space-y-2 rounded-xl border border-amber-400/50 bg-amber-950/30 p-3">
                    <p className="text-[12.5px] font-bold text-amber-200">
                      링크를 재발급하면 이전 링크는 바로 막혀요. (이미 등록된 팀원은 그대로 유지)
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmRotate(false)}
                        className="min-h-[38px] rounded-lg border border-line bg-card text-[13px] font-bold text-ink-2"
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRotateInvite()}
                        className="min-h-[38px] rounded-lg bg-amber-400 text-[13px] font-black text-slate-950"
                      >
                        재발급하기
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* 등록된 팀원 목록 (20명+ 대응: 알림 필터 + 검색 + 기본 8명 접기) */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[15px] font-black text-white">
                    등록된 팀원 ({members.length}명)
                  </h3>
                  <span className="text-[12.5px] font-bold text-emerald-300">
                    🔔 알림 켜짐 {pushReadyCount}명
                  </span>
                </div>

                {members.length > 0 && (
                  <>
                    <div className="grid grid-cols-3 gap-1.5">
                      {([
                        ['all', `전체 (${members.length})`],
                        ['push_on', `🔔 켜짐 (${pushReadyCount})`],
                        ['push_off', `🔕 꺼짐 (${members.length - pushReadyCount})`]
                      ] as const).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            setMemberFilter(key);
                            setShowAllMembers(false);
                          }}
                          className={`min-h-[38px] min-w-0 truncate rounded-xl border px-1.5 text-[12px] font-black whitespace-nowrap transition-colors ${
                            memberFilter === key
                              ? 'border-gold bg-gold/20 text-gold'
                              : 'border-line bg-card-2 text-ink-2'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {members.length > MEMBER_PREVIEW_LIMIT && (
                      <div className="relative">
                        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3" />
                        <input
                          type="search"
                          value={memberQuery}
                          onChange={(e) => setMemberQuery(e.target.value)}
                          placeholder="팀원 이름·등번호 검색"
                          className="min-h-[44px] w-full rounded-xl border border-line bg-card-2 pr-3 pl-9 text-[16px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60"
                        />
                      </div>
                    )}
                  </>
                )}

                {members.length === 0 ? (
                  <p className="rounded-xl border border-line bg-card-2 px-3 py-6 text-center text-[13.5px] text-ink-2">
                    아직 등록된 팀원이 없어요. 위 초대 링크를 팀 단톡방에 공유해 주세요!
                  </p>
                ) : filteredMembers.length === 0 ? (
                  <p className="rounded-xl border border-line bg-card-2 px-3 py-5 text-center text-[13.5px] text-ink-2">
                    조건에 맞는 팀원이 없어요.
                  </p>
                ) : (
                  <>
                    <ul className="space-y-1.5">
                      {visibleMembers.map((m) => (
                        <li
                          key={m.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-line bg-card-2 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-[15px] font-black text-white">
                              {m.backNumber ? `#${m.backNumber} ` : ''}
                              {m.playerName}
                              {!m.playerId && (
                                <span className="ml-1.5 text-[11px] font-bold text-sky-300">신입</span>
                              )}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="inline-flex items-center gap-1 text-[12px] font-bold text-ink-3">
                                {m.hasPush ? (
                                  <>
                                    <Bell className="h-3 w-3 text-emerald-400" />
                                    <span className="text-emerald-300">알림 켜짐</span>
                                  </>
                                ) : (
                                  <>
                                    <BellOff className="h-3 w-3" />
                                    <span>알림 꺼짐 (앱에서만 확인)</span>
                                  </>
                                )}
                              </p>
                              {!m.hasPush && currentUserId && m.userId === currentUserId && (
                                <button
                                  type="button"
                                  data-testid="officer-member-enable-my-push"
                                  disabled={enablingMyPush}
                                  onClick={() => void handleEnableMyPush()}
                                  className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/20 px-2 text-[11.5px] font-black whitespace-nowrap text-sky-200 hover:bg-sky-500/30 disabled:opacity-50"
                                >
                                  <Bell className="h-3 w-3 shrink-0" />
                                  {enablingMyPush ? '연결 중...' : '내 알림 켜기'}
                                </button>
                              )}
                            </div>
                          </div>

                          {confirmRemoveId === m.id ? (
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveId(null)}
                                className="min-h-[38px] rounded-lg border border-line bg-card px-2.5 text-[12.5px] font-bold text-ink-2"
                              >
                                취소
                              </button>
                              <button
                                type="button"
                                disabled={removingId === m.id}
                                onClick={() => void handleRemoveMember(m.id)}
                                className="min-h-[38px] rounded-lg bg-rose-500 px-3 text-[12.5px] font-black text-white"
                              >
                                해제
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveId(m.id)}
                              className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-line bg-card px-2.5 text-[12.5px] font-bold text-ink-3 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              해제
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>

                    {!memberQuery.trim() && filteredMembers.length > MEMBER_PREVIEW_LIMIT && (
                      <button
                        type="button"
                        data-testid="officer-members-show-more"
                        onClick={() => setShowAllMembers((v) => !v)}
                        className="min-h-[44px] w-full rounded-xl border border-line bg-card px-3 text-[13.5px] font-black text-gold-soft hover:text-white"
                      >
                        {showAllMembers
                          ? '목록 접기 ▴'
                          : `나머지 ${filteredMembers.length - MEMBER_PREVIEW_LIMIT}명 더 보기 (전체 ${filteredMembers.length}명) ▾`}
                      </button>
                    )}
                  </>
                )}
              </section>

              {/* 본인 운영진 권한 내려놓기 (2단계 큰 확인) */}
              <section className="border-t border-line pt-4">
                {confirmResign ? (
                  <div
                    data-testid="officer-lineup-resign-confirm"
                    className="space-y-2.5 rounded-2xl border border-rose-400/50 bg-rose-950/30 p-3.5 text-center"
                  >
                    <p className="text-[14px] leading-snug font-black text-rose-100">
                      {officer.teamName} {roleLabel} 권한을 내려놓을까요?
                    </p>
                    <p className="text-[12.5px] text-rose-200/80">
                      내려놓으면 오더지 작성·발송 권한이 바로 해제되며, 필요할 때 다시 신청할 수 있어요.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmResign(false)}
                        className="min-h-[46px] rounded-xl border border-line bg-card text-[14px] font-bold text-ink-2"
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        data-testid="officer-lineup-resign-yes"
                        disabled={resigning}
                        onClick={() => void handleResignOfficer()}
                        className="min-h-[46px] rounded-xl bg-rose-500 text-[14px] font-black text-white disabled:opacity-50"
                      >
                        {resigning ? '해제 중...' : '네, 권한 내려놓기'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="officer-lineup-resign-btn"
                    onClick={() => setConfirmResign(true)}
                    className="min-h-[44px] w-full rounded-xl border border-line bg-card-2 px-3 text-[13.5px] font-bold text-ink-3 transition-colors hover:border-rose-400/50 hover:text-rose-200"
                  >
                    {officer.teamName} {roleLabel} 권한 내려놓기
                  </button>
                )}
              </section>
            </div>
          )}
        </div>

        {/* ── 하단 고정 액션바 (오더지 작성 탭 · 1탭 즉시발송 + 결과 바로 표시) ── */}
        {tab === 'lineup' && (
          <div className="shrink-0 space-y-2 border-t border-line bg-[#0B1120] px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))]">
            {statusMsg && (
              <div
                role="status"
                data-testid="officer-status-msg"
                className={`space-y-2 rounded-xl border px-3 py-2 text-[12.5px] font-bold ${
                  statusMsg.kind === 'ok'
                    ? 'border-emerald-400/40 bg-emerald-950/35 text-emerald-200'
                    : 'border-rose-400/40 bg-rose-950/35 text-rose-200'
                }`}
              >
                <p>{statusMsg.text}</p>
                {lastOutcome?.ok && (
                  <button
                    type="button"
                    onClick={() => void handleCopyLineup()}
                    className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#FEE500] px-3 text-[13px] font-black text-[#191919]"
                  >
                    <Copy className="h-4 w-4" />
                    {copiedFlag === 'lineup'
                      ? '단톡방에 붙여넣기 하세요! (복사됨)'
                      : '카톡 단톡방 오더지 복사'}
                  </button>
                )}
              </div>
            )}
            <div className="grid grid-cols-[1fr_1.5fr] gap-2">
              <button
                type="button"
                data-testid="officer-save-draft"
                disabled={saving || sending || loading}
                onClick={() => void handleSave()}
                className="inline-flex min-h-[52px] items-center justify-center gap-1.5 rounded-xl border border-line bg-card-2 text-[15px] font-black text-white disabled:opacity-40"
              >
                <Save className="h-4 w-4 shrink-0" />
                {saving ? '저장 중...' : '임시저장'}
              </button>
              <button
                type="button"
                data-testid="officer-send-lineup"
                disabled={saving || sending || loading || filledCount === 0}
                onClick={() => void handleSendNow()}
                className="inline-flex min-h-[52px] items-center justify-center gap-1.5 rounded-xl bg-gold text-[16px] font-black text-[#17120a] disabled:opacity-40"
              >
                <Send className="h-4 w-4 shrink-0" />
                {sending ? '발송 중...' : '팀원에게 즉시발송'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── 선수 · 포지션 선택 바텀시트 ── */}
      {picker && (
        <div
          className="fixed inset-0 z-[140] flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPicker(null);
          }}
        >
          <div className="flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-gold/40 bg-[#0F172A] shadow-2xl sm:max-w-[460px] sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h3 className="text-[16px] font-black text-white">
                {picker.kind === 'pitcher' ? '선발 투수(P) 선택' : `${picker.index + 1}번 타자 · 포지션 선택`}
              </h3>
              <button
                type="button"
                aria-label="시트 닫기"
                onClick={() => setPicker(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-card-2 text-ink-2"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
              {picker.kind === 'slot' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-black text-gold-soft">포지션</span>
                    {activeSlot?.name && (
                      <button
                        type="button"
                        onClick={() => {
                          handleClearSlot(picker.index);
                          setPicker(null);
                        }}
                        className="text-[12px] font-bold text-rose-300"
                      >
                        이 칸 비우기
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {LINEUP_POSITIONS.map((pos) => {
                      const active = activeSlot?.position === pos;
                      return (
                        <button
                          key={pos}
                          type="button"
                          onClick={() => handlePickSlotPos(picker.index, active ? '' : pos)}
                          className={`min-h-[40px] rounded-lg border text-[12px] font-black ${
                            active
                              ? 'border-gold bg-gold text-[#17120a]'
                              : 'border-line bg-card-2 text-slate-200'
                          }`}
                        >
                          {pos}
                          <span className="block text-[9.5px] font-bold opacity-80">
                            {LINEUP_POSITION_SHORT_LABELS[pos]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="block text-[13px] font-black text-gold-soft">우리 팀 선수</span>
                  {picker.kind === 'pitcher' && pitcherName && (
                    <button
                      type="button"
                      data-testid="officer-clear-pitcher"
                      onClick={() => {
                        setPitcherId(null);
                        setPitcherName('');
                        setPicker(null);
                      }}
                      className="text-[12px] font-bold text-rose-300"
                    >
                      투수 비우기
                    </button>
                  )}
                </div>
                {rosterPlayers.length > 10 && (
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3" />
                    <input
                      type="search"
                      value={pickerQuery}
                      onChange={(e) => setPickerQuery(e.target.value)}
                      placeholder="이름이나 등번호로 찾기"
                      className="min-h-[44px] w-full rounded-xl border border-line bg-card-2 pr-3 pl-9 text-[16px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60"
                    />
                  </div>
                )}
                {filteredPickerPlayers.length === 0 ? (
                  <p
                    data-testid="officer-picker-empty"
                    className="rounded-xl border border-line bg-card-2 px-3 py-5 text-center text-[13px] font-bold text-ink-2"
                  >
                    {pickerQuery.trim()
                      ? '검색 결과가 없어요.'
                      : '불러온 선수 명단이 없어요. 팀원 관리에서 초대 링크를 공유해 주세요.'}
                  </p>
                ) : (
                <div className="grid grid-cols-2 gap-1.5">
                  {filteredPickerPlayers.map((p, idx) => {
                    const isUsedElsewhere =
                      picker.kind === 'slot' &&
                      slots.some(
                        (s, i) =>
                          i !== picker.index &&
                          (p.playerId && s.playerId ? s.playerId === p.playerId : s.name === p.name)
                      );
                    const isCurrent =
                      picker.kind === 'pitcher'
                        ? p.playerId && pitcherId
                          ? p.playerId === pitcherId
                          : p.name === pitcherName
                        : activeSlot != null &&
                          (p.playerId && activeSlot.playerId
                            ? p.playerId === activeSlot.playerId
                            : p.name === activeSlot.name);
                    const isHomonym = duplicateNames.has(p.name);
                    return (
                      <button
                        key={p.playerId || `${p.name}-${idx}`}
                        type="button"
                        disabled={isUsedElsewhere}
                        onClick={() => {
                          if (picker.kind === 'pitcher') {
                            setPitcherId(p.playerId ?? null);
                            setPitcherName(p.name);
                            setPicker(null);
                          } else {
                            handlePickSlotPlayer(picker.index, p);
                          }
                        }}
                        className={`flex min-h-[44px] min-w-0 items-center justify-between gap-1 rounded-xl border px-2.5 text-left text-[13.5px] font-black ${
                          isUsedElsewhere
                            ? 'cursor-not-allowed border-line/40 bg-card/40 text-ink-3 opacity-45'
                            : isCurrent
                              ? 'border-gold bg-gold/20 text-gold'
                              : 'border-line bg-card-2 text-white hover:border-gold/40'
                        }`}
                      >
                        <span className="min-w-0 truncate">
                          {p.name}
                          {p.isRookieMember ? (
                            <span className="ml-1 text-[10.5px] font-bold text-sky-300">신입</span>
                          ) : isHomonym ? (
                            <span className="ml-1 text-[10.5px] font-bold text-amber-300">
                              {p.pitcher ? '투' : '타'}
                            </span>
                          ) : null}
                        </span>
                        {p.backNumber && (
                          <span className="shrink-0 text-[11.5px] font-bold text-ink-3 tabular-nums">
                            #{p.backNumber}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                )}
              </div>
            </div>

            {picker.kind === 'slot' && (
              <div className="border-t border-line p-3">
                <button
                  type="button"
                  onClick={() => setPicker(null)}
                  className="min-h-[46px] w-full rounded-xl bg-gold text-[15px] font-black text-[#17120a]"
                >
                  선택 완료
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      <ActionLoadingOverlay label={actionLoadingLabel} />
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}
