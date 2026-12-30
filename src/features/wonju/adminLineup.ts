// ============================================================================
// 관리자 전용 오더지(테스트) — 순수 로직 (React 없음 · 네트워크 없음 · 푸시 없음)
//   · 관리자 전용 테스트용 1~9번 타순 · 선발 투수 초간단 배치 도구.
//   · 테스트 데이터는 브라우저 localStorage(wgg_lineup_draft_v1)에만 저장한다.
//     DB 스키마·public/data·push 워크플로는 건드리지 않는다.
//   · 화면 노출은 반드시 관리자 세션이 확인된 상태에서만(isAdminLineupVisible).
// ============================================================================

import {
  compareGames,
  formatScheduleDateKo,
  normalizeTeamKey,
  stadiumLabel,
  todayKstIso,
  type ScheduleGame
} from './schedule';

export const ADMIN_LINEUP_STORAGE_KEY = 'wgg_lineup_draft_v1';
export const LINEUP_SPOT_COUNT = 9;
export const LINEUP_DEFAULT_TEAM = 'WOLVES';
export const LINEUP_DEFAULT_PREVIEW_PLAYER = '';

/** 포지션 칩 — 투수(P) + 수비 8 + 지명타자(DH) */
export const LINEUP_POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'] as const;
export type LineupPosition = (typeof LINEUP_POSITIONS)[number];

/** 알림 미리보기 문구용 한글 포지션명 */
export const LINEUP_POSITION_LABELS: Record<LineupPosition, string> = {
  P: '투수(P)',
  C: '포수(C)',
  '1B': '1루수(1B)',
  '2B': '2루수(2B)',
  '3B': '3루수(3B)',
  SS: '유격수(SS)',
  LF: '좌익수(LF)',
  CF: '중견수(CF)',
  RF: '우익수(RF)',
  DH: '지명타자(DH)'
};

/** 짧은 한글 포지션명 (선택 시트 보조 라벨) */
export const LINEUP_POSITION_SHORT_LABELS: Record<LineupPosition, string> = {
  P: '투수',
  C: '포수',
  '1B': '1루수',
  '2B': '2루수',
  '3B': '3루수',
  SS: '유격수',
  LF: '좌익수',
  CF: '중견수',
  RF: '우익수',
  DH: '지명타자'
};

/** 태장 1구장은 운영하지 않는다(2~4구장만) */
export const LINEUP_FIELDS = ['태장 2구장', '태장 3구장', '태장 4구장'] as const;
export type LineupField = (typeof LINEUP_FIELDS)[number];

export const LINEUP_SIDES = ['1루(홈)', '3루(원정)'] as const;
export type LineupSide = (typeof LINEUP_SIDES)[number];

export type LineupSlot = {
  playerId?: string;
  name: string;
  position: LineupPosition | '';
};

export type LineupSendMode = 'now' | 'schedule';

export type LineupDraft = {
  team: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM */
  time: string;
  field: string;
  side: LineupSide | '';
  pitcher: string;
  slots: LineupSlot[];
  sendMode: LineupSendMode;
  /** datetime-local 값 (YYYY-MM-DDTHH:MM) */
  scheduleAt: string;
  /** 「나로 볼 선수」 미리보기 대상 */
  previewPlayer: string;
  /** 경기일정 자동 매칭 상대팀 (빈 문자열이면 자동 매칭 없음) */
  matchOpponent: string;
  /** 사용자가 「수동 수정」을 눌러 자동 매칭을 끈 상태 */
  manualOverride: boolean;
  /** 팀원 전용 초대 코드 (예: WLV-4821 · 없으면 팀별 자동 생성) — 테스트용 로컬 저장 */
  inviteCode?: string;
  /** 급한 변경·우천취소 재발송 — 켜면 텔레그램·미리보기 제목 앞에 [수정] 표시 */
  revised?: boolean;
};

export type DraftStorage =
  | {
      getItem(key: string): string | null;
      setItem(key: string, value: string): void;
      removeItem?(key: string): void;
    }
  | null
  | undefined;

function defaultStorage(): DraftStorage {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function createEmptySlots(): LineupSlot[] {
  return Array.from({ length: LINEUP_SPOT_COUNT }, () => ({ name: '', position: '' }));
}

export function createEmptyLineupDraft(todayIso: string = todayKstIso()): LineupDraft {
  return {
    team: LINEUP_DEFAULT_TEAM,
    date: todayIso,
    time: '10:00',
    field: '태장 2구장',
    side: '1루(홈)',
    pitcher: '',
    slots: createEmptySlots(),
    sendMode: 'now',
    scheduleAt: '',
    previewPlayer: '',
    matchOpponent: '',
    manualOverride: false,
    inviteCode: '',
    revised: false
  };
}

function isLineupPosition(value: unknown): value is LineupPosition {
  return typeof value === 'string' && (LINEUP_POSITIONS as readonly string[]).includes(value);
}

/** 저장값·외부 입력 → 항상 유효한 LineupDraft (깨졌으면 기본값) */
export function normalizeLineupDraft(raw: unknown, todayIso: string = todayKstIso()): LineupDraft {
  const base = createEmptyLineupDraft(todayIso);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

  const slotsRaw = Array.isArray(r.slots) ? r.slots : [];
  const slots: LineupSlot[] = Array.from({ length: LINEUP_SPOT_COUNT }, (_, i) => {
    const s = slotsRaw[i];
    if (!s || typeof s !== 'object' || Array.isArray(s)) return { name: '', position: '' };
    const sr = s as Record<string, unknown>;
    return {
      name: str(sr.name).slice(0, 30),
      position: isLineupPosition(sr.position) ? sr.position : ''
    };
  });

  const date = /^\d{4}-\d{2}-\d{2}$/.test(str(r.date)) ? str(r.date) : base.date;
  const time = /^\d{2}:\d{2}$/.test(str(r.time)) ? str(r.time) : base.time;
  const field = str(r.field) || base.field;
  const rawSide = str(r.side);
  const side = (LINEUP_SIDES as readonly string[]).includes(rawSide)
    ? (rawSide as LineupSide)
    : '';
  const sendMode: LineupSendMode = r.sendMode === 'schedule' ? 'schedule' : 'now';
  const scheduleAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(str(r.scheduleAt))
    ? str(r.scheduleAt).slice(0, 16)
    : '';
  const rawInvite = str(r.inviteCode).toUpperCase();
  const inviteCode = LINEUP_INVITE_CODE_PATTERN.test(rawInvite) ? rawInvite : '';

  return {
    team: str(r.team).slice(0, 40) || base.team,
    date,
    time,
    field,
    side,
    pitcher: str(r.pitcher).slice(0, 30),
    slots,
    sendMode,
    scheduleAt,
    previewPlayer: str(r.previewPlayer).slice(0, 30),
    matchOpponent: str(r.matchOpponent).slice(0, 40),
    manualOverride: r.manualOverride === true,
    inviteCode,
    revised: r.revised === true
  };
}

function safeRead(storage: DraftStorage): string | null {
  try {
    return storage?.getItem(ADMIN_LINEUP_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function loadLineupDraft(
  storage: DraftStorage = defaultStorage(),
  todayIso: string = todayKstIso()
): LineupDraft {
  const raw = safeRead(storage);
  if (!raw) return createEmptyLineupDraft(todayIso);
  try {
    return normalizeLineupDraft(JSON.parse(raw), todayIso);
  } catch {
    return createEmptyLineupDraft(todayIso);
  }
}

/** 저장 성공 여부 반환(저장소가 막힌 환경에서도 예외 없이 false) */
export function saveLineupDraft(draft: LineupDraft, storage: DraftStorage = defaultStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(ADMIN_LINEUP_STORAGE_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearLineupDraft(storage: DraftStorage = defaultStorage()): void {
  try {
    storage?.removeItem?.(ADMIN_LINEUP_STORAGE_KEY);
  } catch {
    // 저장소가 막힌 환경은 무시
  }
}

/** ↑/↓ 순서 바꿈 — 원본 불변, 범위를 벗어나면 같은 내용의 새 배열 */
export function swapLineupSlot(slots: LineupSlot[], index: number, direction: -1 | 1): LineupSlot[] {
  const next = slots.map((s) => ({ ...s }));
  const target = index + direction;
  if (index < 0 || index >= next.length || target < 0 || target >= next.length) return next;
  const tmp = next[index];
  next[index] = next[target];
  next[target] = tmp;
  return next;
}

export function updateLineupSlot(slots: LineupSlot[], index: number, patch: Partial<LineupSlot>): LineupSlot[] {
  return slots.map((s, i) => (i === index ? { ...s, ...patch } : s));
}

// ── 통합 바텀시트(선수 + 포지션 한 화면) — 순수 로직 ──────────────────────────

/** 통합 시트 자동 닫힘 지연(ms) — 선택 완료를 잠깐 확인시킨 뒤 닫는다 */
export const LINEUP_PICKER_AUTO_CLOSE_MS = 420;

/** 타순 칸의 선수·포지션이 둘 다 채워졌는지 */
export function isSlotComplete(slot: LineupSlot | undefined): boolean {
  return Boolean(slot?.name.trim()) && Boolean(slot?.position);
}

/**
 * 통합 바텀시트에서 한 칸(선수 또는 포지션)을 바꾼 뒤 자동으로 닫아야 하는지.
 * · 방금 비어 있던 칸이 채워지며 선수+포지션이 둘 다 완료된 경우에만 true.
 * · 이미 둘 다 차 있던 행에서 한쪽만 바꾼 경우(완료 상태 유지)는 false —
 *   하단 「완료」·「다음 타순」 버튼으로 언제든 제어한다.
 * · 한쪽만 채워진 상태·비우기는 false.
 */
export function shouldAutoCloseSlot(before: LineupSlot | undefined, after: LineupSlot): boolean {
  return !isSlotComplete(before) && isSlotComplete(after);
}

/** 통합 바텀시트 헤더 — `{N}번 타자 설정` */
export function slotSheetTitle(index: number): string {
  return `${index + 1}번 타자 설정`;
}

/** 다음 타순 번호(0-based) — 마지막 타순이면 null */
export function nextSlotIndex(index: number, count: number = LINEUP_SPOT_COUNT): number | null {
  if (!Number.isInteger(index) || index < 0 || index >= count - 1) return null;
  return index + 1;
}

/** 「다음 타순 (N+1번) →」 버튼 문구 — 다음 타순이 없으면 빈 문자열 */
export function nextSlotButtonLabel(index: number, count: number = LINEUP_SPOT_COUNT): string {
  const next = nextSlotIndex(index, count);
  return next == null ? '' : `다음 타순 (${next + 1}번) →`;
}

/** 통합 바텀시트 헤더 보조줄 — `원영식 · SS` / `선수 미선택 · 포지션 미선택` */
export function slotSheetSummary(slot: LineupSlot | undefined): string {
  const name = slot?.name.trim() || '선수 미선택';
  const pos = slot?.position || '포지션 미선택';
  return `${name} · ${pos}`;
}

// ── 선택 시트 중복 숨김 — 다른 타순에 이미 선택된 포지션·팀원은 아예 노출하지 않는다 ──

/**
 * 포지션 선택 시트에 노출할 포지션 — 다른 타순(현재 행 제외)에 이미 선택된 포지션은 제외.
 * 현재 행 자신이 선택 중인 포지션은 선택 표시를 유지하기 위해 남긴다.
 */
export function filterAvailablePositions(
  positions: readonly LineupPosition[],
  slots: LineupSlot[],
  currentIndex: number
): LineupPosition[] {
  const taken = new Set<string>();
  slots.forEach((slot, i) => {
    if (i === currentIndex) return;
    const pos = slot.position;
    if (pos) taken.add(pos);
  });
  const currentPos = slots[currentIndex]?.position ?? '';
  return positions.filter((pos) => !taken.has(pos) || pos === currentPos);
}

/**
 * 팀원 선택 시트에 노출할 선수 — 다른 타순(현재 행 제외)에 이미 선택된 팀원은 리스트에서 제거.
 * 현재 행 자신이 선택 중인 선수는 선택 표시를 유지하기 위해 남긴다.
 * (선발 투수 P 선택 시트는 타순과 별개 — 이 필터를 쓰지 않고 전체 로스터를 보여준다)
 */
export function filterAvailablePlayers<T extends { name: string }>(
  roster: readonly T[],
  slots: LineupSlot[],
  currentIndex: number
): T[] {
  const taken = new Set<string>();
  slots.forEach((slot, i) => {
    if (i === currentIndex) return;
    const name = slot.name.trim();
    if (name) taken.add(name);
  });
  const currentName = slots[currentIndex]?.name.trim() ?? '';
  return roster.filter((player) => {
    const name = player.name.trim();
    return !taken.has(name) || name === currentName;
  });
}

// ── 경기일정(schedule_upcoming.json) 자동 매칭 — 순수 로직 ───────────────────

/** 예정 경기가 없을 때 1줄 안내 */
export const LINEUP_NO_SCHEDULE_NOTE = '예정 경기 없음 · 수동 입력 가능';

export const LINEUP_AUTO_MATCH_LABEL = '자동 매칭';

/** 자동 매칭 배지 문구 — `자동 매칭: 상대팀` */
export function lineupMatchBadgeText(opponent: string): string {
  const opp = String(opponent ?? '').trim();
  return opp ? `${LINEUP_AUTO_MATCH_LABEL}: ${opp}` : '';
}

export type LineupTeamRef = {
  /** 팀명 (드롭다운 값) */
  name: string;
  /** 게임원 club_id (있으면 팀명보다 우선) */
  clubId?: string;
};

export type LineupMatchedGame = {
  gameId: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM */
  time: string;
  /** 화면 표기용 구장 — '태장 2구장' · '태장 3구장' · '태장 4구장' */
  field: string;
  /** 홈 = 1루(홈) · 원정 = 3루(원정) */
  side: LineupSide;
  /** 상대팀명 */
  opponent: string;
  home: string;
  away: string;
};

function sideMatchesTeam(
  sideName: string,
  sideClubId: string | undefined,
  team: LineupTeamRef
): boolean {
  const tc = String(team.clubId ?? '').trim();
  const sc = String(sideClubId ?? '').trim();
  // club_id 우선 — 양쪽 모두 있으면 club_id 로만 비교한다
  if (tc && sc) return tc === sc;
  const tn = normalizeTeamKey(team.name);
  const sn = normalizeTeamKey(sideName);
  return Boolean(tn) && tn === sn;
}

/**
 * 선택한 팀의 다가오는 예정 경기(오늘 KST 포함 이후 · status === 'scheduled')를 가장 빠른 순으로 하나 고른다.
 * 팀 매칭은 club_id 우선, 없으면 정규화 팀명 폴백. 예정 경기가 없으면 null.
 */
export function findNextLineupGame(
  games: readonly ScheduleGame[],
  team: LineupTeamRef,
  todayIso: string = todayKstIso()
): LineupMatchedGame | null {
  const teamName = String(team?.name ?? '').trim();
  const teamClubId = String(team?.clubId ?? '').trim();
  if (!teamName && !teamClubId) return null;
  const list = Array.isArray(games) ? games : [];
  const today = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso)) ? todayIso : todayKstIso();
  const upcoming = list
    .filter(
      (g) =>
        g &&
        g.status === 'scheduled' &&
        /^\d{4}-\d{2}-\d{2}$/.test(g.date) &&
        g.date >= today
    )
    .filter(
      (g) =>
        sideMatchesTeam(g.home, g.homeClubId, { name: teamName, clubId: teamClubId }) ||
        sideMatchesTeam(g.away, g.awayClubId, { name: teamName, clubId: teamClubId })
    )
    .sort(compareGames);
  const game = upcoming[0];
  if (!game) return null;
  const isHome = sideMatchesTeam(game.home, game.homeClubId, { name: teamName, clubId: teamClubId });
  return {
    gameId: game.id,
    date: game.date,
    time: game.time,
    field: stadiumLabel(game.stadium),
    side: isHome ? '1루(홈)' : '3루(원정)',
    opponent: isHome ? game.away : game.home,
    home: game.home,
    away: game.away
  };
}

/** 일정 데이터에서 팀명과 같은 경기 행의 club_id 를 찾아 팀 참조에 채운다(없으면 빈 문자열) */
export function resolveTeamClubId(games: readonly ScheduleGame[], teamName: string): string {
  const key = normalizeTeamKey(teamName);
  if (!key) return '';
  for (const g of Array.isArray(games) ? games : []) {
    if (!g) continue;
    if (normalizeTeamKey(g.home) === key && g.homeClubId) return g.homeClubId;
    if (normalizeTeamKey(g.away) === key && g.awayClubId) return g.awayClubId;
  }
  return '';
}

// ── 중복 경고 (막지 않고 부드럽게 안내) ─────────────────────────────────────

export type LineupWarning = {
  kind: 'player' | 'position';
  label: string;
  message: string;
};

export function getLineupWarnings(slots: LineupSlot[]): LineupWarning[] {
  const warnings: LineupWarning[] = [];
  const names = new Map<string, number[]>();
  const positions = new Map<string, number[]>();

  slots.forEach((slot, i) => {
    const name = slot.name.trim();
    if (name) {
      const list = names.get(name) ?? [];
      list.push(i + 1);
      names.set(name, list);
    }
    if (slot.position) {
      const list = positions.get(slot.position) ?? [];
      list.push(i + 1);
      positions.set(slot.position, list);
    }
  });

  for (const [name, nums] of names) {
    if (nums.length > 1) {
      warnings.push({
        kind: 'player',
        label: name,
        message: `중복 선수 · ${name} (${nums.join('·')}번)`
      });
    }
  }
  for (const [pos, nums] of positions) {
    if (nums.length > 1) {
      warnings.push({
        kind: 'position',
        label: pos,
        message: `중복 포지션 · ${pos} (${nums.join('·')}번)`
      });
    }
  }
  return warnings;
}

// ── 날짜·시간 문구 ───────────────────────────────────────────────────────────

/** '3월 14일 (일) 10:00' — 날짜/시간이 비면 '날짜 미정' 등으로 안전 표시 */
export function formatLineupDateTime(date: string, time: string): string {
  const dateLabel = /^\d{4}-\d{2}-\d{2}$/.test(date) ? formatScheduleDateKo(date) : '';
  const timeLabel = /^\d{2}:\d{2}$/.test(time) ? time : '';
  if (dateLabel && timeLabel) return `${dateLabel} ${timeLabel}`;
  if (dateLabel) return dateLabel;
  if (timeLabel) return timeLabel;
  return '날짜 미정';
}

// ── 내 알림 미리보기 문구 ─────────────────────────────────────────────────────

export type PlayerNotification = {
  team: string;
  player: string;
  /** ⚾ {팀명} 오늘 선발 오더! (수정 재발송이면 제목 앞에 [수정]) */
  title: string;
  /** {선수명}님 · {N}번 타자 · {포지션} | {선수명}님 · 선발 투수(P) | 오늘은 후보(대기) 명단이에요. 출전 준비 부탁드려요! */
  bodyLine: string;
  /** {날짜} {시간} · {구장} · {1루(홈)|3루(원정)} */
  detailLine: string;
  /** 1~9번 타순에 이름이 있는지 */
  inLineup: boolean;
  /** 선발 투수로 선택됐는지 */
  isPitcher: boolean;
  /** 1~9번 타순 번호 (없으면 null) */
  slotNumber: number | null;
  /** 선발 명단(타순 또는 선발 투수)에 있는지 */
  listed: boolean;
};

/** 선발 명단(타순·선발 투수)에 없는 선수에게 보여주는 후보(대기) 안내 */
export const LINEUP_BENCH_MESSAGE = '오늘은 후보(대기) 명단이에요. 출전 준비 부탁드려요!';

/** 수정 재발송 제목 접두사 — 급한 변경·우천취소 */
export const LINEUP_REVISED_PREFIX = '[수정] ';

export function buildPlayerNotification(draft: LineupDraft): PlayerNotification | null {
  const player = draft.previewPlayer.trim();
  if (!player) return null;

  const team = draft.team.trim() || LINEUP_DEFAULT_TEAM;
  const idx = draft.slots.findIndex((s) => s.name.trim() === player);
  const inLineup = idx >= 0;
  const isPitcher = draft.pitcher.trim() === player;
  let bodyLine: string;
  if (inLineup) {
    const pos = draft.slots[idx].position;
    bodyLine = `${player}님 · ${idx + 1}번 타자 · ${
      pos ? LINEUP_POSITION_LABELS[pos] : '포지션 미정'
    }`;
  } else if (isPitcher) {
    bodyLine = `${player}님 · 선발 투수(P)`;
  } else {
    bodyLine = LINEUP_BENCH_MESSAGE;
  }

  const when = formatLineupDateTime(draft.date, draft.time);
  const fieldLabel = draft.field.trim() || '구장 미정';
  const sideLabel = draft.side || '1루(홈)/3루(원정) 미정';
  return {
    team,
    player,
    title: `${draft.revised ? LINEUP_REVISED_PREFIX : ''}⚾ ${team} 오늘 선발 오더!`,
    bodyLine,
    detailLine: `${when} · ${fieldLabel} · ${sideLabel}`,
    inLineup,
    isPitcher,
    slotNumber: inLineup ? idx + 1 : null,
    listed: inLineup || isPitcher
  };
}

// ── 로스터 (앱이 들고 있는 선수 데이터에서 최신 시즌 팀별 로스터 구성) ───────

export type RosterPlayer = {
  /** 게임원 고유 player_id (동명이인 구분 · 중복 선점 방지 기준키) */
  playerId?: string;
  name: string;
  backNumber: string | null;
  /** 투수 기록이 있는 선수 */
  pitcher: boolean;
};

export type RosterTeam = {
  name: string;
  /** '북원' | '영서' | '' */
  league: string;
  /** 게임원 club_id (알고 있으면 — 경기일정 매칭에서 팀명보다 우선) */
  clubId?: string;
  players: RosterPlayer[];
};

function leagueShortName(raw: unknown): string {
  const s = String(raw ?? '');
  if (s.includes('북원')) return '북원';
  if (s.includes('영서')) return '영서';
  return '';
}

function normalizeBackNumber(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s || !/^\d{1,3}$/.test(s)) return null;
  return s;
}

/**
 * 앱의 batters/pitchers(선수 객체: { id, name, seasons: [{ year, team, league, backNumber }] })에서
 * 지정 시즌의 팀별 로스터를 만든다.
 * · 같은 player_id(타자·투수 겸업)는 1명으로 합치고 pitcher=true.
 * · 같은 팀 동명이인(서로 다른 player_id, 예: 머스틴스 이상헌 #26 / #99)은 별도 선수로 보존한다.
 * · 정렬: 등번호 오름차순 → 이름 가나다순.
 */
export function buildRosterTeams(players: unknown[], season: string): RosterTeam[] {
  const seasonStr = String(season);
  const teams = new Map<
    string,
    { name: string; league: string; players: Map<string, RosterPlayer> }
  >();

  for (const p of Array.isArray(players) ? players : []) {
    if (!p || typeof p !== 'object') continue;
    const pr = p as Record<string, unknown>;
    const seasons = Array.isArray(pr.seasons) ? pr.seasons : [];
    const playerType = pr.type === 'PITCHER' ? 'PITCHER' : 'BATTER';
    const rawId = String(pr.id ?? pr.player_id ?? '').trim();
    for (const s of seasons) {
      if (!s || typeof s !== 'object') continue;
      const sr = s as Record<string, unknown>;
      if (String(sr.year ?? '') !== seasonStr) continue;
      const teamName = String(sr.team ?? '').trim();
      if (!teamName) continue;
      const name = String(sr.name ?? pr.name ?? '').trim();
      if (!name) continue;
      let team = teams.get(teamName);
      if (!team) {
        team = { name: teamName, league: leagueShortName(sr.league), players: new Map() };
        teams.set(teamName, team);
      }
      if (!team.league) team.league = leagueShortName(sr.league);
      const dedupeKey = rawId ? `id:${rawId}` : `name:${name}`;
      const existing = team.players.get(dedupeKey);
      const backNumber = normalizeBackNumber(sr.backNumber ?? pr.backNumber);
      if (existing) {
        if (playerType === 'PITCHER') existing.pitcher = true;
        if (!existing.backNumber && backNumber) existing.backNumber = backNumber;
      } else {
        const entry: RosterPlayer = rawId
          ? { playerId: rawId, name, backNumber, pitcher: playerType === 'PITCHER' }
          : { name, backNumber, pitcher: playerType === 'PITCHER' };
        team.players.set(dedupeKey, entry);
      }
    }
  }

  const leagueOrder = (l: string) => (l === '북원' ? 0 : l === '영서' ? 1 : 2);
  return Array.from(teams.values())
    .map((t) => ({
      name: t.name,
      league: t.league,
      players: Array.from(t.players.values()).sort((a, b) => {
        const an = a.backNumber != null ? Number(a.backNumber) : Number.POSITIVE_INFINITY;
        const bn = b.backNumber != null ? Number(b.backNumber) : Number.POSITIVE_INFINITY;
        if (an !== bn) return an - bn;
        return a.name.localeCompare(b.name, 'ko');
      })
    }))
    .sort((a, b) => {
      const lo = leagueOrder(a.league) - leagueOrder(b.league);
      if (lo !== 0) return lo;
      const aWolves = a.name.toUpperCase() === LINEUP_DEFAULT_TEAM ? 0 : 1;
      const bWolves = b.name.toUpperCase() === LINEUP_DEFAULT_TEAM ? 0 : 1;
      if (aWolves !== bWolves) return aWolves - bWolves;
      return a.name.localeCompare(b.name, 'ko');
    });
}

/** 팀 드롭다운 순서 — WOLVES 먼저, 그다음 북원 → 영서 → 가나다순 */
export function sortTeamsForSelect(teams: RosterTeam[]): RosterTeam[] {
  const leagueOrder = (l: string) => (l === '북원' ? 0 : l === '영서' ? 1 : 2);
  return [...teams].sort((a, b) => {
    const aWolves = a.name.toUpperCase() === LINEUP_DEFAULT_TEAM ? 0 : 1;
    const bWolves = b.name.toUpperCase() === LINEUP_DEFAULT_TEAM ? 0 : 1;
    if (aWolves !== bWolves) return aWolves - bWolves;
    const lo = leagueOrder(a.league) - leagueOrder(b.league);
    if (lo !== 0) return lo;
    return a.name.localeCompare(b.name, 'ko');
  });
}

// ── 팀 초대 코드 · 공유 문구 · 텔레그램 발송 문구 (테스트용 로컬) ─────────────

/** 초대 코드 형식 — 대문자 3글자 접두사 + 하이픈 + 4자리 숫자 (예: WLV-4821 · WGG-4821) */
export const LINEUP_INVITE_CODE_PATTERN = /^[A-Z]{3}-\d{4}$/;

/** 테스트 발송 대상 — 관리자 본인에게만(타 팀·팀원 발송 0건) */
export const LINEUP_TEST_SEND_TARGET = 'admin_only' as const;

/** 공유 문구 기본 URL */
export const LINEUP_SHARE_URL = 'https://wonju-gg.github.io/';

/**
 * 팀명 → 초대 코드 접두사 3글자.
 * 라틴 알파벳에서 모음을 뺀 자음 3글자를 쓴다(예: WOLVES → WLV).
 * 한글 팀명 등 3글자를 만들 수 없으면 WGG.
 */
export function inviteCodePrefix(teamName: string): string {
  const letters = String(teamName ?? '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  const consonants = letters.replace(/[AEIOU]/g, '');
  const pool = consonants.length >= 3 ? consonants : letters;
  const prefix = pool.slice(0, 3);
  return /^[A-Z]{3}$/.test(prefix) ? prefix : 'WGG';
}

/** 예: WOLVES → WLV-4821 (한글 팀명 → WGG-4821). random 은 테스트 주입용 */
export function generateTeamInviteCode(
  teamName: string,
  random: () => number = Math.random
): string {
  const raw = Math.abs(Number(random()));
  const value = Number.isFinite(raw) ? Math.floor(raw * 10000) % 10000 : 0;
  return `${inviteCodePrefix(teamName)}-${String(value).padStart(4, '0')}`;
}

/** 저장된 초대 코드가 없거나 형식이 깨졌으면 팀명 기준으로 자동 생성한다 */
export function ensureLineupInviteCode(
  draft: LineupDraft,
  random: () => number = Math.random
): LineupDraft {
  const code = String(draft.inviteCode ?? '').toUpperCase();
  if (LINEUP_INVITE_CODE_PATTERN.test(code)) return draft;
  return { ...draft, inviteCode: generateTeamInviteCode(draft.team, random) };
}

/** 단톡방 공유용 깔끔한 3줄 복사 문구 */
export function formatInviteShareText(
  teamName: string,
  code: string,
  url: string = LINEUP_SHARE_URL
): string {
  const team = String(teamName ?? '').trim() || LINEUP_DEFAULT_TEAM;
  const invite = String(code ?? '').trim().toUpperCase() || '코드 없음';
  const link = String(url ?? '').trim() || LINEUP_SHARE_URL;
  return [
    `⚾ ${team} 선발 오더지가 올라왔어요!`,
    `🔒 초대 코드: ${invite}`,
    `👉 ${link}`
  ].join('\n');
}

function formatKstStamp(now: Date): string {
  const d = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

/**
 * 텔레그램 테스트 발송 문구 — 전체 선발 오더(선발 P + 1~9번 + 일시/구장/1·3루 + 발송 시각)와
 * 내 타순·포지션을 함께 담는다. 발송 시각은 KST 기준(now 주입은 테스트용).
 */
export function formatLineupTelegramText(
  draft: LineupDraft,
  myPlayerName: string,
  now: Date = new Date()
): string {
  const team = String(draft.team ?? '').trim() || LINEUP_DEFAULT_TEAM;
  const when = formatLineupDateTime(draft.date, draft.time);
  const fieldLabel = String(draft.field ?? '').trim() || '구장 미정';
  const sideLabel = draft.side || '1루/3루 미정';
  const pitcher = String(draft.pitcher ?? '').trim() || '미정';
  const slots = Array.isArray(draft.slots) ? draft.slots : [];
  const slotLines = Array.from({ length: LINEUP_SPOT_COUNT }, (_, i) => {
    const slot = slots[i];
    const name = String(slot?.name ?? '').trim();
    const pos = slot?.position || '';
    if (!name && !pos) return `${i + 1}번 · 미정`;
    if (name && pos) return `${i + 1}번 ${pos} · ${name}`;
    return `${i + 1}번 · ${name || pos}`;
  });

  const me = String(myPlayerName ?? '').trim();
  const idx = me ? slots.findIndex((s) => String(s?.name ?? '').trim() === me) : -1;
  let myLine: string;
  if (!me) {
    myLine = '내 타순·포지션: 미지정';
  } else if (idx >= 0) {
    const pos = slots[idx].position;
    myLine = `내 타순·포지션: ${idx + 1}번 · ${pos ? LINEUP_POSITION_LABELS[pos] : '포지션 미정'}`;
  } else if (String(draft.pitcher ?? '').trim() === me) {
    myLine = '내 타순·포지션: 선발 투수(P)';
  } else {
    myLine = '내 타순·포지션: 선발 명단에 없음';
  }

  return [
    `${draft.revised ? LINEUP_REVISED_PREFIX : ''}⚾ ${team} 선발 오더지`,
    `${when} · ${fieldLabel} · ${sideLabel}`,
    '',
    `선발 P · ${pitcher}`,
    ...slotLines,
    '',
    myLine,
    `발송 시각: ${formatKstStamp(now)}`
  ].join('\n');
}

// ── 팀원 초대 링크(?join=코드) · 팀원 등록(내 이름 선택) — 테스트용 로컬 ──────
//   · 감독 전용 초대 링크는 `https://wonju-gg.github.io/?join=WLV-4821` 형식.
//   · 팀원이 링크를 열면 큰 글씨 「내 이름 선택」 화면(MemberJoinModal)이 자동으로 열린다.
//   · 팀원 등록 기록은 이 브라우저의 localStorage(wgg_member_join_v1)에만 저장한다.
//     추후 카카오 로그인 + Supabase DB 연동 시 이 헬퍼 그대로 연결할 수 있다.

export const MEMBER_JOIN_STORAGE_KEY = 'wgg_member_join_v1';

export type MemberJoinRecord = {
  /** 초대 코드 (예: WLV-4821) */
  code: string;
  /** 팀명 (예: WOLVES) */
  teamName: string;
  /** 팀원이 고른 내 이름 */
  playerName: string;
  /** 등록 시각 ISO 문자열 */
  joinedAt: string;
};

/**
 * 초대 링크 URL — `https://wonju-gg.github.io/?join=WLV-4821`.
 * 기존 쿼리는 유지하고 `join` 값만 바꾼다. 해시(#)는 떼고, base 가 깨졌으면 문자열로 안전 조립.
 */
export function buildJoinUrl(baseUrl: string = LINEUP_SHARE_URL, code: string = ''): string {
  const rawBase = String(baseUrl ?? '').trim() || LINEUP_SHARE_URL;
  const invite = String(code ?? '').trim().toUpperCase();
  try {
    const url = new URL(rawBase);
    url.searchParams.set('join', invite);
    url.hash = '';
    return url.toString();
  } catch {
    const head = rawBase.split(/[?#]/)[0] || LINEUP_SHARE_URL;
    const base = /\/$/.test(head) || /\.[a-z0-9]+$/i.test(head) ? head : `${head}/`;
    return `${base}?join=${encodeURIComponent(invite)}`;
  }
}

/** DB 발급 팀 전용 초대 토큰 패턴 (10~24자 대문자 영숫자 — 기본 12자) */
export const TEAM_INVITE_TOKEN_PATTERN = /^[A-Z0-9]{10,24}$/;

export function isDbInviteToken(code: string | null | undefined): boolean {
  return TEAM_INVITE_TOKEN_PATTERN.test(String(code ?? '').trim().toUpperCase());
}

export function isValidJoinToken(code: string | null | undefined): boolean {
  const upper = String(code ?? '').trim().toUpperCase();
  return LINEUP_INVITE_CODE_PATTERN.test(upper) || TEAM_INVITE_TOKEN_PATTERN.test(upper);
}

/**
 * `?join=WLV-4821` 또는 DB 발급 `?join=K7M3P9W2X4H8` 검색 문자열 → 초대 코드/토큰.
 * · 소문자·공백은 정규화하고, 유효 형식이 아니면 null.
 * · `join` 파라미터가 없거나 빈 값이면 null.
 */
export function parseJoinCode(search: string | null | undefined): string | null {
  let raw = String(search ?? '').trim();
  if (!raw) return null;
  const qIndex = raw.indexOf('?');
  if (qIndex >= 0) raw = raw.slice(qIndex + 1);
  const hashIndex = raw.indexOf('#');
  if (hashIndex >= 0) raw = raw.slice(0, hashIndex);
  if (!raw) return null;
  let value: string | null = null;
  try {
    value = new URLSearchParams(raw).get('join');
  } catch {
    return null;
  }
  const upper = String(value ?? '').trim().toUpperCase();
  return isValidJoinToken(upper) ? upper : null;
}

/**
 * 단톡방에 바로 붙일 3줄 안내문 — 쉬운 우리말만(링크 제외 외국어 0).
 * `⚾ {팀} 팀원 등록 부탁드려요!` / `👉 아래 링크를 누르고 내 이름을 골라 주세요` / `{초대 링크}`
 */
export function formatJoinShareMessage(teamName: string, url: string = LINEUP_SHARE_URL): string {
  const team = String(teamName ?? '').trim() || LINEUP_DEFAULT_TEAM;
  const link = String(url ?? '').trim() || LINEUP_SHARE_URL;
  return [
    `⚾ ${team} 팀원 등록 부탁드려요!`,
    '👉 아래 링크를 누르고 내 이름을 골라 주세요',
    link
  ].join('\n');
}

/**
 * 초대 코드 접두사로 팀 찾기 — 예: `WLV-4821` → WOLVES.
 * · 한글 팀명 공용 접두사 `WGG` 는 어느 팀인지 알 수 없으므로 null(팀 선택 드롭다운).
 * · 일치하는 팀이 없거나 여러 팀이면 null(팀 선택 드롭다운).
 */
export function matchTeamByInviteCode<T extends { name: string }>(
  teams: readonly T[],
  code: string | null | undefined
): T | null {
  const upper = String(code ?? '').trim().toUpperCase();
  if (!LINEUP_INVITE_CODE_PATTERN.test(upper)) return null;
  const prefix = upper.slice(0, 3);
  if (prefix === 'WGG') return null;
  const matches = (Array.isArray(teams) ? teams : []).filter(
    (t) => inviteCodePrefix(t.name) === prefix
  );
  return matches.length === 1 ? matches[0] : null;
}

function normalizeMemberJoin(raw: unknown): MemberJoinRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const code = String(r.code ?? '').trim().toUpperCase();
  const teamName = String(r.teamName ?? '').trim().slice(0, 40);
  const playerName = String(r.playerName ?? '').trim().slice(0, 30);
  if (!LINEUP_INVITE_CODE_PATTERN.test(code) || !teamName || !playerName) return null;
  const joinedAt = typeof r.joinedAt === 'string' ? r.joinedAt.trim().slice(0, 40) : '';
  return { code, teamName, playerName, joinedAt };
}

/** wgg_member_join_v1 복원 — 없거나 깨졌으면 null (예외 없음) */
export function loadMemberJoin(storage: DraftStorage = defaultStorage()): MemberJoinRecord | null {
  try {
    const raw = storage?.getItem(MEMBER_JOIN_STORAGE_KEY) ?? null;
    if (!raw) return null;
    return normalizeMemberJoin(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** wgg_member_join_v1 저장 — 형식이 깨졌거나 저장소가 막히면 false (예외 없음) */
export function saveMemberJoin(
  record: MemberJoinRecord,
  storage: DraftStorage = defaultStorage()
): boolean {
  const normalized = normalizeMemberJoin(record);
  if (!normalized) return false;
  if (!normalized.joinedAt) normalized.joinedAt = new Date().toISOString();
  try {
    if (!storage) return false;
    storage.setItem(MEMBER_JOIN_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function clearMemberJoin(storage: DraftStorage = defaultStorage()): void {
  try {
    storage?.removeItem?.(MEMBER_JOIN_STORAGE_KEY);
  } catch {
    // 저장소가 막힌 환경은 무시
  }
}

// ── 권한 신청(감독·단장·총무) 체험 — 테스트 전용 로컬 시뮬레이션 ──────────────
//   · 관리자 전용 오더지(테스트) 안에서만 쓰는 체험용 권한 선택.
//   · 정식 오픈 시 카카오 로그인 + 텔레그램 승인 연동으로 교체할 자리(순수 헬퍼).

export const LINEUP_ROLE_SIM_STORAGE_KEY = 'wgg_lineup_role_sim_v1';

/** 체험용 권한 — ordinary member · manager(감독) · president(단장) · secretary(총무) */
export const LINEUP_SIM_ROLES = ['member', 'manager', 'president', 'secretary'] as const;
export type LineupSimRole = (typeof LINEUP_SIM_ROLES)[number];

/** 쉬운 우리말 직책명 */
export const LINEUP_SIM_ROLE_LABELS: Record<LineupSimRole, string> = {
  member: '일반 팀원',
  manager: '감독',
  president: '단장',
  secretary: '총무'
};

/** 일반 팀원에게 보여주는 안내 1줄 */
export const LINEUP_ROLE_MEMBER_APPLY_NOTE = '감독·단장·총무 권한 신청';

/** 일반 팀원 화면의 잠금 안내 */
export const LINEUP_ROLE_LOCK_MESSAGE = '🔒 감독·단장·총무만 볼 수 있어요';

/** 체험 카드 하단 안내 1줄 */
export const LINEUP_ROLE_SIM_NOTE =
  '※ 테스트 체험용(관리자만 노출) — 정식 오픈 시 카카오 로그인 + 텔레그램 승인 연동';

export function isLineupSimRole(value: unknown): value is LineupSimRole {
  return typeof value === 'string' && (LINEUP_SIM_ROLES as readonly string[]).includes(value);
}

/** 깨진 값·없음이면 기본값(감독 — 오더지 작성 가능) */
export function normalizeLineupSimRole(raw: unknown): LineupSimRole {
  return isLineupSimRole(raw) ? raw : 'manager';
}

/** 오더지 작성·초대 링크를 볼 수 있는 권한인지 — 일반 팀원만 false */
export function canEditLineupForRole(role: unknown): boolean {
  return normalizeLineupSimRole(role) !== 'member';
}

/** `✅ {직책} 권한 확인됨 (테스트)` — 일반 팀원은 빈 문자열 */
export function lineupRoleConfirmedText(role: unknown): string {
  const normalized = normalizeLineupSimRole(role);
  if (normalized === 'member') return '';
  return `✅ ${LINEUP_SIM_ROLE_LABELS[normalized]} 권한 확인됨 (테스트)`;
}

export function loadLineupSimRole(storage: DraftStorage = defaultStorage()): LineupSimRole {
  try {
    const raw = storage?.getItem(LINEUP_ROLE_SIM_STORAGE_KEY) ?? null;
    if (!raw) return 'manager';
    let parsed: unknown = raw;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // JSON 이 아닌 옛/직접 저장값("감독" 등)은 문자열 그대로 판정
    }
    return normalizeLineupSimRole(parsed);
  } catch {
    return 'manager';
  }
}

export function saveLineupSimRole(
  role: LineupSimRole,
  storage: DraftStorage = defaultStorage()
): boolean {
  try {
    if (!storage) return false;
    storage.setItem(LINEUP_ROLE_SIM_STORAGE_KEY, JSON.stringify(normalizeLineupSimRole(role)));
    return true;
  } catch {
    return false;
  }
}

// ── 관리자 전용 노출 가드 ────────────────────────────────────────────────────

/**
 * 오더지(테스트) 탭은 Supabase Auth 관리자 세션이 확인된 경우에만 노출한다.
 * 세션 객체가 없거나 boolean true 가 아니면 절대 true 가 될 수 없다.
 */
export function isAdminLineupVisible(isAdmin: unknown): boolean {
  return isAdmin === true;
}
