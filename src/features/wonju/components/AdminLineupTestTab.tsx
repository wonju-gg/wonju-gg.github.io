import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Lock, RotateCcw, Save, X } from 'lucide-react';
import {
  ADMIN_LINEUP_STORAGE_KEY,
  LINEUP_DEFAULT_PREVIEW_PLAYER,
  LINEUP_POSITIONS,
  LINEUP_POSITION_SHORT_LABELS,
  LINEUP_SPOT_COUNT,
  buildPlayerNotification,
  clearLineupDraft,
  createEmptyLineupDraft,
  getLineupWarnings,
  isAdminLineupVisible,
  loadLineupDraft,
  saveLineupDraft,
  sortTeamsForSelect,
  swapLineupSlot,
  updateLineupSlot,
  type LineupDraft,
  type LineupPosition,
  type LineupSide,
  type RosterPlayer,
  type RosterTeam
} from '../adminLineup';

// ============================================================================
// 관리자(영식님) 전용 — 오더지(테스트) 탭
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
};

type PickerState =
  | { kind: 'player'; index: number }
  | { kind: 'position'; index: number }
  | { kind: 'pitcher' }
  | null;

export default function AdminLineupTestTab({ rosters, isAdmin }: AdminLineupTestTabProps) {
  if (!isAdminLineupVisible(isAdmin)) return null;
  return <AdminLineupTestTabBody rosters={rosters ?? []} />;
}

function AdminLineupTestTabBody({ rosters }: { rosters: RosterTeam[] }) {
  const [draft, setDraft] = useState<LineupDraft>(() => loadLineupDraft());
  const [picker, setPicker] = useState<PickerState>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [resetConfirm, setResetConfirm] = useState(false);
  const toastTimer = useRef<number | null>(null);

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

  useEffect(
    () => () => {
      if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    },
    []
  );

  // 「나로 볼 선수」 기본값 — 원영식이 로스터에 있으면 원영식, 없으면 첫 선수
  useEffect(() => {
    if (draft.previewPlayer) return;
    const preferred = rosterPlayers.some((p) => p.name === LINEUP_DEFAULT_PREVIEW_PLAYER)
      ? LINEUP_DEFAULT_PREVIEW_PLAYER
      : rosterPlayers[0]?.name ?? '';
    if (preferred) setDraft((prev) => (prev.previewPlayer ? prev : { ...prev, previewPlayer: preferred }));
  }, [draft.previewPlayer, rosterPlayers]);

  const flashToast = useCallback((text: string) => {
    setSavedToast(text);
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setSavedToast(null), 2200);
  }, []);

  const patchDraft = useCallback((patch: Partial<LineupDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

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

  const openPicker = useCallback((next: PickerState, query = '') => {
    setPickerQuery(query);
    setPicker(next);
  }, []);

  const closePicker = useCallback(() => setPicker(null), []);

  const applyPlayerName = useCallback(
    (rawName: string) => {
      const name = rawName.trim().slice(0, 30);
      if (!picker) return;
      if (picker.kind === 'pitcher') {
        patchDraft({ pitcher: name });
      } else if (picker.kind === 'player') {
        setDraft((prev) => ({
          ...prev,
          slots: updateLineupSlot(prev.slots, picker.index, { name })
        }));
      }
      setPicker(null);
    },
    [picker, patchDraft]
  );

  const applyPosition = useCallback(
    (position: LineupPosition | '') => {
      if (!picker || picker.kind !== 'position') return;
      setDraft((prev) => ({
        ...prev,
        slots: updateLineupSlot(prev.slots, picker.index, { position })
      }));
      setPicker(null);
    },
    [picker]
  );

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
    setDraft({ ...fresh, previewPlayer: preferred });
    setShowPreview(false);
    setResetConfirm(false);
    setPicker(null);
    flashToast('오더지를 초기화했어요');
  }, [rosterPlayers, flashToast]);

  const pickerTitle =
    picker?.kind === 'pitcher'
      ? '선발 투수 선택'
      : picker?.kind === 'player'
        ? `타순 ${picker.index + 1}번 선수 선택`
        : picker?.kind === 'position'
          ? `타순 ${picker.index + 1}번 포지션 선택`
          : '';

  const selectedName =
    picker?.kind === 'pitcher'
      ? draft.pitcher
      : picker?.kind === 'player'
        ? draft.slots[picker.index]?.name ?? ''
        : '';
  const selectedPosition =
    picker?.kind === 'position' ? draft.slots[picker.index]?.position ?? '' : '';

  const pitcherBackNumber = draft.pitcher ? backNumberFor(draft.pitcher) : null;

  return (
    <div className="space-y-3" data-testid="admin-lineup-panel">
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
            onChange={(e) => patchDraft({ team: e.target.value })}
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

        <div className="flex items-center justify-between gap-2">
          <span
            data-testid="lineup-admin-badge"
            className="inline-flex items-center gap-1 rounded-full border border-gold/35 bg-gold/10 px-2 py-0.5 text-[11px] font-bold text-gold-soft whitespace-nowrap"
          >
            <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
            테스트 전용 · 관리자만 노출
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <label className="min-w-0 block space-y-0.5">
            <span className="block text-[10.5px] font-bold text-ink-3">경기 날짜</span>
            <input
              type="date"
              data-testid="lineup-date"
              aria-label="경기 날짜"
              value={draft.date}
              onChange={(e) => patchDraft({ date: e.target.value })}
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
              onChange={(e) => patchDraft({ time: e.target.value })}
              className="h-9 w-full min-w-0 rounded-lg border border-line bg-canvas/60 px-2 text-[12px] font-bold text-white outline-none focus:border-gold/60"
            />
          </label>
          <label className="min-w-0 block space-y-0.5">
            <span className="block text-[10.5px] font-bold text-ink-3">구장</span>
            <select
              data-testid="lineup-field"
              aria-label="구장"
              value={draft.field}
              onChange={(e) => patchDraft({ field: e.target.value })}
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
              onChange={(e) => patchDraft({ side: e.target.value as LineupSide | '' })}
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
          onClick={() => openPicker({ kind: 'pitcher' }, draft.pitcher)}
          className="h-9 shrink-0 rounded-lg border border-gold/40 bg-gold/10 px-2.5 text-[12px] font-bold text-gold transition-colors hover:bg-gold/20 active:scale-[0.98] motion-reduce:active:scale-100"
        >
          투수 변경
        </button>
      </div>

      {/* ── 1~9번 타순 ── */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-bold text-ink-2">타순 라인업 (1~9번)</p>
          <p className="text-[10.5px] text-ink-3">이름 · 포지션을 탭하세요</p>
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
                aria-label={`${i + 1}번 타자 선수 선택`}
                onClick={() => openPicker({ kind: 'player', index: i }, slot.name)}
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
                aria-label={`${i + 1}번 타자 포지션 선택`}
                onClick={() => openPicker({ kind: 'position', index: i })}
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

      {/* ── 하단 발송 예약 설정 ── */}
      <div className="space-y-2 rounded-xl border border-line bg-card-2 p-3">
        <p className="text-[11px] font-bold text-ink-2">발송 예약</p>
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
        )}
        <p data-testid="lineup-preview-note" className="text-[11px] leading-relaxed text-ink-3">
          ※ 테스트 미리보기 — 실제 푸시 발송 없음
        </p>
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
              className="shrink-0 text-[11px] font-bold text-ink-2"
            >
              나로 볼 선수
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

      {/* ───────────────────────── 선택 시트 (선수 · 포지션) ───────────────────────── */}
      {picker && (
        <div
          className="fixed inset-0 z-[95] flex items-end justify-center bg-black/70"
          data-testid="lineup-picker"
          role="dialog"
          aria-modal="true"
          aria-label={pickerTitle}
          onClick={(e) => {
            if (e.target === e.currentTarget) closePicker();
          }}
        >
          <div className="max-h-[78dvh] w-full space-y-3 overflow-y-auto overscroll-contain rounded-t-2xl border-t border-line bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:max-w-lg sm:rounded-2xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-black text-white">{pickerTitle}</h3>
              <button
                type="button"
                data-testid="lineup-picker-close"
                aria-label="선택 닫기"
                onClick={closePicker}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {picker.kind === 'position' ? (
              <>
                <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="포지션 선택">
                  {LINEUP_POSITIONS.map((pos) => {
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
                          {active && <Check className="ml-0.5 inline h-3 w-3" aria-hidden="true" />}
                        </span>
                        <span className="text-[10px] leading-none text-ink-3">
                          {LINEUP_POSITION_SHORT_LABELS[pos]}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  data-testid="lineup-position-clear"
                  onClick={() => applyPosition('')}
                  className="h-10 w-full rounded-xl border border-line bg-card-2 text-[12px] font-bold text-ink-2 hover:text-white"
                >
                  포지션 비우기
                </button>
              </>
            ) : (
              <>
                {rosterPlayers.length > 0 ? (
                  <>
                    <p className="text-[11px] text-ink-3">
                      {draft.team} · 탭 한 번으로 선택
                    </p>
                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="로스터 선수">
                      {rosterPlayers.map((p) => {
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
                  <p data-testid="lineup-picker-no-roster" className="text-[12px] leading-relaxed text-ink-3">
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
        </div>
      )}
    </div>
  );
}

