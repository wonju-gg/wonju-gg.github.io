import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import AdminLineupTestTab from '../components/AdminLineupTestTab';
import MemberJoinModal from '../components/MemberJoinModal';
import {
  ADMIN_LINEUP_STORAGE_KEY,
  LINEUP_BENCH_MESSAGE,
  LINEUP_DEFAULT_TEAM,
  LINEUP_FIELDS,
  LINEUP_INVITE_CODE_PATTERN,
  LINEUP_NO_SCHEDULE_NOTE,
  LINEUP_PICKER_AUTO_CLOSE_MS,
  LINEUP_POSITIONS,
  LINEUP_REVISED_PREFIX,
  LINEUP_ROLE_LOCK_MESSAGE,
  LINEUP_ROLE_MEMBER_APPLY_NOTE,
  LINEUP_ROLE_SIM_NOTE,
  LINEUP_ROLE_SIM_STORAGE_KEY,
  LINEUP_SHARE_URL,
  LINEUP_SIDES,
  LINEUP_SIM_ROLES,
  LINEUP_SIM_ROLE_LABELS,
  MEMBER_JOIN_STORAGE_KEY,
  buildJoinUrl,
  buildPlayerNotification,
  buildRosterTeams,
  canEditLineupForRole,
  clearLineupDraft,
  clearMemberJoin,
  formatJoinShareMessage,
  lineupRoleConfirmedText,
  loadLineupSimRole,
  loadMemberJoin,
  matchTeamByInviteCode,
  normalizeLineupSimRole,
  parseJoinCode,
  saveLineupSimRole,
  saveMemberJoin,
  createEmptyLineupDraft,
  createEmptySlots,
  ensureLineupInviteCode,
  filterAvailablePlayers,
  filterAvailablePositions,
  findNextLineupGame,
  formatInviteShareText,
  formatLineupDateTime,
  formatLineupTelegramText,
  generateTeamInviteCode,
  getLineupWarnings,
  inviteCodePrefix,
  isAdminLineupVisible,
  isSlotComplete,
  lineupMatchBadgeText,
  loadLineupDraft,
  nextSlotButtonLabel,
  nextSlotIndex,
  normalizeLineupDraft,
  resolveTeamClubId,
  saveLineupDraft,
  shouldAutoCloseSlot,
  slotSheetSummary,
  slotSheetTitle,
  sortTeamsForSelect,
  swapLineupSlot,
  updateLineupSlot,
  type LineupDraft,
  type LineupPosition,
  type LineupSlot,
  type RosterPlayer,
  type RosterTeam
} from '../adminLineup';
import type { ScheduleGame } from '../schedule';

// ── 관리자 전용 오더지(테스트) — 순수 로직 + 비관리자 미노출 가드 ─────────────

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

class ThrowingStorage {
  getItem(): string | null {
    throw new Error('storage blocked');
  }
  setItem(): void {
    throw new Error('storage blocked');
  }
  removeItem(): void {
    throw new Error('storage blocked');
  }
}

function slotsFrom(names: string[], positions: (LineupSlot['position'])[] = []): LineupSlot[] {
  return Array.from({ length: 9 }, (_, i) => ({
    name: names[i] ?? '',
    position: positions[i] ?? ''
  }));
}

function draftWith(over: Partial<LineupDraft> = {}): LineupDraft {
  return {
    ...createEmptyLineupDraft('2027-03-14'),
    team: 'WOLVES',
    date: '2027-03-14',
    time: '10:00',
    field: '태장 2구장',
    side: '1루(홈)',
    pitcher: '이현우',
    slots: slotsFrom(['원영식', '김민범', '박종윤'], ['SS', 'CF', '3B']),
    previewPlayer: '원영식',
    ...over
  };
}

describe('관리자 전용 오더지(테스트) — 기본값 · 저장 키', () => {
  it('저장 키는 wgg_lineup_draft_v1 · 기본 팀 WOLVES · 9칸 빈 타순', () => {
    expect(ADMIN_LINEUP_STORAGE_KEY).toBe('wgg_lineup_draft_v1');
    expect(LINEUP_DEFAULT_TEAM).toBe('WOLVES');
    const draft = createEmptyLineupDraft('2026-12-29');
    expect(draft.team).toBe('WOLVES');
    expect(draft.date).toBe('2026-12-29');
    expect(draft.time).toBe('10:00');
    expect(draft.slots).toHaveLength(9);
    expect(draft.slots.every((s) => s.name === '' && s.position === '')).toBe(true);
    expect(draft.sendMode).toBe('now');
    expect(draft.pitcher).toBe('');
    expect(draft.scheduleAt).toBe('');
  });

  it('구장은 태장 2~4구장만(1구장 없음) · 1루(홈)/3루(원정) · 포지션 10종', () => {
    expect([...LINEUP_FIELDS]).toEqual(['태장 2구장', '태장 3구장', '태장 4구장']);
    expect([...LINEUP_SIDES]).toEqual(['1루(홈)', '3루(원정)']);
    expect([...LINEUP_POSITIONS]).toEqual([
      'P',
      'C',
      '1B',
      '2B',
      '3B',
      'SS',
      'LF',
      'CF',
      'RF',
      'DH'
    ]);
  });
});

describe('↑/↓ 순서 바꿈 — 원본 불변 · 경계 안전', () => {
  it('2번 자리를 위로 → 1·2번이 맞바꿔지고 이름·포지션이 함께 움직인다', () => {
    const slots = slotsFrom(['원영식', '김민범', '박종윤'], ['SS', 'CF', '3B']);
    const up = swapLineupSlot(slots, 1, -1);
    expect(up.map((s) => s.name).slice(0, 3)).toEqual(['김민범', '원영식', '박종윤']);
    expect(up.map((s) => s.position).slice(0, 3)).toEqual(['CF', 'SS', '3B']);
    // 원본 불변
    expect(slots.map((s) => s.name).slice(0, 3)).toEqual(['원영식', '김민범', '박종윤']);
  });

  it('아래로 → 다음 자리와 교환 · 첫 칸 위로/마지막 칸 아래로는 그대로', () => {
    const slots = slotsFrom(['A', 'B', 'C']);
    const down = swapLineupSlot(slots, 0, 1);
    expect(down.map((s) => s.name).slice(0, 3)).toEqual(['B', 'A', 'C']);
    const first = swapLineupSlot(slots, 0, -1);
    expect(first.map((s) => s.name).slice(0, 3)).toEqual(['A', 'B', 'C']);
    expect(first).not.toBe(slots);
    const last = swapLineupSlot(slots, 8, 1);
    expect(last.map((s) => s.name).slice(0, 3)).toEqual(['A', 'B', 'C']);
  });

  it('updateLineupSlot — 해당 칸만 바꾸고 나머지 칸·원본은 유지', () => {
    const slots = slotsFrom(['A', 'B']);
    const next = updateLineupSlot(slots, 1, { position: 'SS' });
    expect(next[1]).toEqual({ name: 'B', position: 'SS' });
    expect(next[0]).toEqual({ name: 'A', position: '' });
    expect(slots[1].position).toBe('');
  });
});

describe('중복 경고 — 막지 않고 부드럽게 안내', () => {
  it('같은 선수 이름이 2칸 이상이면 중복 선수 경고(번지 포함)', () => {
    const warnings = getLineupWarnings(slotsFrom(['원영식', '김민범', '원영식']));
    expect(warnings).toHaveLength(1);
    expect(warnings[0].kind).toBe('player');
    expect(warnings[0].label).toBe('원영식');
    expect(warnings[0].message).toContain('원영식');
    expect(warnings[0].message).toContain('1·3번');
  });

  it('같은 포지션이 2칸 이상이면 중복 포지션 경고', () => {
    const warnings = getLineupWarnings(slotsFrom(['A', 'B', 'C'], ['SS', '', 'SS']));
    expect(warnings).toHaveLength(1);
    expect(warnings[0].kind).toBe('position');
    expect(warnings[0].label).toBe('SS');
    expect(warnings[0].message).toContain('1·3번');
  });

  it('빈 칸·빈 포지션은 중복으로 세지 않고, 중복이 없으면 빈 배열', () => {
    expect(getLineupWarnings(createEmptySlots())).toEqual([]);
    expect(getLineupWarnings(slotsFrom(['A', 'B'], ['SS', 'CF']))).toEqual([]);
  });

  it('선수·포지션 중복이 함께 있으면 둘 다 반환', () => {
    const warnings = getLineupWarnings(slotsFrom(['A', 'A'], ['SS', 'SS']));
    expect(warnings.map((w) => w.kind).sort()).toEqual(['player', 'position']);
  });
});

describe('내 알림 미리보기 문구', () => {
  it('타순에 있으면 ⚾ 팀 타이틀 · {이름}님 · {N}번 타자 · {포지션} · 날짜/시간/구장/1루(홈)', () => {
    const n = buildPlayerNotification(draftWith());
    expect(n).not.toBeNull();
    expect(n!.title).toBe('⚾ WOLVES 오늘 선발 오더!');
    expect(n!.bodyLine).toBe('원영식님 · 1번 타자 · 유격수(SS)');
    expect(n!.detailLine).toBe('3월 14일 (일) 10:00 · 태장 2구장 · 1루(홈)');
    expect(n!.slotNumber).toBe(1);
    expect(n!.inLineup).toBe(true);
    expect(n!.isPitcher).toBe(false);
    expect(n!.listed).toBe(true);
  });

  it('선발 투수로만 있으면 {이름}님 · 선발 투수(P)', () => {
    const n = buildPlayerNotification(draftWith({ previewPlayer: '이현우' }));
    expect(n!.bodyLine).toBe('이현우님 · 선발 투수(P)');
    expect(n!.isPitcher).toBe(true);
    expect(n!.inLineup).toBe(false);
    expect(n!.listed).toBe(true);
    expect(n!.slotNumber).toBeNull();
  });

  it('선발 투수가 타순에도 있으면 타순 문구를 쓰고 P 포지션이면 투수(P)', () => {
    const n = buildPlayerNotification(
      draftWith({
        slots: slotsFrom(['이현우'], ['P']),
        previewPlayer: '이현우'
      })
    );
    expect(n!.bodyLine).toBe('이현우님 · 1번 타자 · 투수(P)');
    expect(n!.inLineup).toBe(true);
    expect(n!.isPitcher).toBe(true);
  });

  it('타순에도 없고 선발 투수도 아니면 따뜻한 후보(대기) 안내 문구', () => {
    const n = buildPlayerNotification(draftWith({ previewPlayer: '없는선수' }));
    expect(LINEUP_BENCH_MESSAGE).toBe('오늘은 후보(대기) 명단이에요. 출전 준비 부탁드려요!');
    expect(n!.bodyLine).toBe('오늘은 후보(대기) 명단이에요. 출전 준비 부탁드려요!');
    expect(n!.bodyLine).not.toContain('선발 명단에 없어요');
    expect(n!.listed).toBe(false);
    expect(n!.inLineup).toBe(false);
    expect(n!.isPitcher).toBe(false);
  });

  it('[수정됨] 재발송을 켜면 미리보기 제목 앞에 [수정] 이 붙는다', () => {
    expect(LINEUP_REVISED_PREFIX).toBe('[수정] ');
    const normal = buildPlayerNotification(draftWith());
    expect(normal!.title).toBe('⚾ WOLVES 오늘 선발 오더!');
    const revised = buildPlayerNotification(draftWith({ revised: true }));
    expect(revised!.title).toBe('[수정] ⚾ WOLVES 오늘 선발 오더!');
  });

  it('포지션 미정 · 3루(원정) · 예약 값 비어도 안전하게 표시', () => {
    const n = buildPlayerNotification(
      draftWith({
        slots: slotsFrom(['원영식']),
        side: '3루(원정)',
        field: '태장 4구장',
        date: '2027-03-20',
        time: '14:30',
        previewPlayer: '원영식'
      })
    );
    expect(n!.bodyLine).toBe('원영식님 · 1번 타자 · 포지션 미정');
    expect(n!.detailLine).toBe('3월 20일 (토) 14:30 · 태장 4구장 · 3루(원정)');
  });

  it('「나로 볼 선수」가 비어 있으면 null', () => {
    expect(buildPlayerNotification(draftWith({ previewPlayer: '' }))).toBeNull();
  });

  it('formatLineupDateTime — 날짜/시간이 비어도 깨지지 않는다', () => {
    expect(formatLineupDateTime('2027-03-14', '10:00')).toBe('3월 14일 (일) 10:00');
    expect(formatLineupDateTime('', '')).toBe('날짜 미정');
    expect(formatLineupDateTime('2027-03-14', '')).toBe('3월 14일 (일)');
    expect(formatLineupDateTime('', '09:30')).toBe('09:30');
  });
});

describe('localStorage 저장·복원 — 브라우저에만 저장 · 예외 안전', () => {
  it('저장 후 복원하면 같은 값 · 키는 wgg_lineup_draft_v1', () => {
    const store = new MemoryStorage();
    const draft = draftWith({ sendMode: 'schedule', scheduleAt: '2027-03-01T07:30' });
    expect(saveLineupDraft(draft, store)).toBe(true);
    expect(store.data.has('wgg_lineup_draft_v1')).toBe(true);
    expect(loadLineupDraft(store, '2026-12-29')).toEqual(draft);
  });

  it('저장값이 없거나 깨져 있으면 기본값 · 슬롯은 항상 9칸 · 잘못된 포지션은 버린다', () => {
    const store = new MemoryStorage();
    expect(loadLineupDraft(store, '2026-12-29').team).toBe('WOLVES');
    store.setItem('wgg_lineup_draft_v1', 'not-json');
    expect(loadLineupDraft(store, '2026-12-29').slots).toHaveLength(9);
    store.setItem(
      'wgg_lineup_draft_v1',
      JSON.stringify({ slots: [{ name: ' A ', position: 'XX' }, { name: 'B', position: 'SS' }] })
    );
    const loaded = loadLineupDraft(store, '2026-12-29');
    expect(loaded.slots).toHaveLength(9);
    expect(loaded.slots[0]).toEqual({ name: 'A', position: '' });
    expect(loaded.slots[1]).toEqual({ name: 'B', position: 'SS' });
  });

  it('normalizeLineupDraft — 배열/널 입력도 기본값으로', () => {
    expect(normalizeLineupDraft(null, '2026-12-29').slots).toHaveLength(9);
    expect(normalizeLineupDraft([1, 2, 3], '2026-12-29').team).toBe('WOLVES');
    expect(normalizeLineupDraft({ team: '  노블레스  ', sendMode: 'weird' }, '2026-12-29')).toMatchObject({
      team: '노블레스',
      sendMode: 'now'
    });
  });

  it('저장소가 막힌 환경(예외)에서도 저장·복원·초기화가 던지지 않는다', () => {
    const blocked = new ThrowingStorage();
    expect(() => loadLineupDraft(blocked, '2026-12-29')).not.toThrow();
    expect(loadLineupDraft(blocked, '2026-12-29').slots).toHaveLength(9);
    expect(saveLineupDraft(draftWith(), blocked)).toBe(false);
    expect(() => clearLineupDraft(blocked)).not.toThrow();
  });

  it('초기화하면 저장 키가 지워진다', () => {
    const store = new MemoryStorage();
    saveLineupDraft(draftWith(), store);
    clearLineupDraft(store);
    expect(store.getItem('wgg_lineup_draft_v1')).toBeNull();
    expect(loadLineupDraft(store, '2026-12-29').slots.every((s) => !s.name)).toBe(true);
  });
});

describe('로스터 연동 — 앱의 최신 시즌 선수 데이터 → 팀별 로스터', () => {
  const players = [
    {
      id: 'p1',
      name: '원영식',
      type: 'BATTER',
      backNumber: '17',
      seasons: [
        { year: '2026', name: '원영식', team: 'WOLVES', league: '북원리그', backNumber: '17' },
        { year: '2025', name: '원영식', team: 'WOLVES', league: '북원리그', backNumber: '17' }
      ]
    },
    {
      id: 'p2',
      name: '이현우',
      type: 'PITCHER',
      backNumber: '16',
      seasons: [
        { year: '2026', name: '이현우', team: 'WOLVES', league: '북원리그', backNumber: '16' }
      ]
    },
    {
      id: 'p3',
      name: '이준석',
      type: 'BATTER',
      backNumber: '1',
      seasons: [{ year: '2026', name: '이준석', team: 'WOLVES', league: '북원리그', backNumber: '1' }]
    },
    {
      id: 'p4',
      name: '원주다저스선수',
      type: 'BATTER',
      backNumber: '7',
      seasons: [
        { year: '2026', name: '원주다저스선수', team: '원주다저스', league: '영서리그', backNumber: '7' }
      ]
    },
    {
      id: 'p5',
      name: '작년선수',
      type: 'BATTER',
      backNumber: '9',
      seasons: [
        { year: '2025', name: '작년선수', team: 'WOLVES', league: '북원리그', backNumber: '9' }
      ]
    }
  ];

  it('지정 시즌만 · 팀별로 묶고 · 등번호 오름차순 · WOLVES 먼저 정렬', () => {
    const teams = buildRosterTeams(players, '2026');
    expect(teams.map((t) => t.name)).toEqual(['WOLVES', '원주다저스']);
    const wolves = teams[0];
    expect(wolves.league).toBe('북원');
    expect(wolves.players.map((p) => p.name)).toEqual(['이준석', '이현우', '원영식']);
    expect(wolves.players.map((p) => p.backNumber)).toEqual(['1', '16', '17']);
    expect(wolves.players.find((p) => p.name === '이현우')!.pitcher).toBe(true);
    expect(wolves.players.find((p) => p.name === '원영식')!.pitcher).toBe(false);
    // 2025만 뛴 선수는 2026 로스터에 없다
    expect(wolves.players.some((p) => p.name === '작년선수')).toBe(false);
    expect(teams[1].league).toBe('영서');
  });

  it('같은 선수가 타자·투수 양쪽에 있어도 이름 1명으로 합치고 pitcher=true', () => {
    const merged = buildRosterTeams(
      [
        {
          id: 'x',
          name: '겸업선수',
          type: 'BATTER',
          backNumber: '5',
          seasons: [{ year: '2026', name: '겸업선수', team: 'WOLVES', league: '북원리그', backNumber: '5' }]
        },
        {
          id: 'x',
          name: '겸업선수',
          type: 'PITCHER',
          backNumber: '5',
          seasons: [{ year: '2026', name: '겸업선수', team: 'WOLVES', league: '북원리그', backNumber: '5' }]
        }
      ],
      '2026'
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].players).toHaveLength(1);
    expect(merged[0].players[0]).toEqual({
      playerId: 'x',
      name: '겸업선수',
      backNumber: '5',
      pitcher: true
    });
  });

  it('로스터 데이터가 없거나 비어도 예외 없이 빈 배열', () => {
    expect(buildRosterTeams([], '2026')).toEqual([]);
    expect(buildRosterTeams(null as unknown as unknown[], '2026')).toEqual([]);
    expect(sortTeamsForSelect([])).toEqual([]);
  });

  it('sortTeamsForSelect — WOLVES → 북원 → 영서 → 가나다', () => {
    const teams = buildRosterTeams(
      [
        ...players,
        {
          id: 'p6',
          name: '에이스',
          type: 'BATTER',
          backNumber: '3',
          seasons: [{ year: '2026', name: '에이스', team: '노블레스', league: '북원리그', backNumber: '3' }]
        }
      ],
      '2026'
    );
    // buildRosterTeams 자체도 WOLVES 먼저
    expect(teams.map((t) => t.name)).toEqual(['WOLVES', '노블레스', '원주다저스']);
    expect(sortTeamsForSelect([...teams].reverse()).map((t) => t.name)).toEqual([
      'WOLVES',
      '노블레스',
      '원주다저스'
    ]);
  });
});

describe('비관리자 미노출 가드', () => {
  it('isAdminLineupVisible — boolean true 인 관리자 세션에서만 true', () => {
    expect(isAdminLineupVisible(true)).toBe(true);
    expect(isAdminLineupVisible(false)).toBe(false);
    expect(isAdminLineupVisible(undefined)).toBe(false);
    expect(isAdminLineupVisible(null)).toBe(false);
    expect(isAdminLineupVisible('true')).toBe(false);
    expect(isAdminLineupVisible(1)).toBe(false);
    expect(isAdminLineupVisible({})).toBe(false);
  });

  it('AdminLineupTestTab — isAdmin 이 없거나 false 면 아무것도 렌더하지 않는다(SSR)', () => {
    expect(renderToStaticMarkup(createElement(AdminLineupTestTab))).toBe('');
    expect(renderToStaticMarkup(createElement(AdminLineupTestTab, { isAdmin: false }))).toBe('');
    const html = renderToStaticMarkup(createElement(AdminLineupTestTab, { isAdmin: true }));
    expect(html).toContain('data-testid="admin-lineup-panel"');
    expect(html).toContain('테스트 전용 · 관리자만 노출');
    expect(html).toContain('※ 테스트 미리보기 — 실제 푸시 발송 없음');
    expect(html).toContain('저장 · 내 알림 미리보기');
    // 1~9번 타순 9행 + ↑/↓ 버튼(36px) + 포지션 칩
    expect((html.match(/data-testid="lineup-slot-\d"/g) || []).length).toBe(9);
    expect((html.match(/data-testid="lineup-slot-up-\d"/g) || []).length).toBe(9);
    expect((html.match(/data-testid="lineup-slot-down-\d"/g) || []).length).toBe(9);
    expect(html).toContain('lineup-pitcher-card');
    expect(html).toContain('lineup-reset');
  });

  it('소스 가드 — FeedbackModal 은 관리자 세션(session)이 있을 때만 오더지 탭·패널을 렌더', () => {
    const modal = readFileSync('src/features/wonju/components/FeedbackModal.tsx', 'utf8');
    expect(modal).toContain('type AdminTab = "feedback" | "analytics" | "lineup"');
    expect(modal).toContain('data-testid="admin-tab-lineup"');
    expect(modal).toContain('{session && (\n                    <button');
    expect(modal).toContain('{adminTab === "lineup" && session && (');
    expect(modal).toContain(
      '<AdminLineupTestTab rosters={rosters} isAdmin={Boolean(session)} />'
    );
    // 오더지 패널은 관리자 전용 pane(list) 안에서만 등장한다 — 일반 제보 작성(form) 구역에는 없다
    const formStart = modal.indexOf('{pane === "form" && (');
    const panelStart = formStart >= 0 ? modal.indexOf('data-testid="feedback-admin-panel"') : -1;
    const lineupAt = modal.indexOf('<AdminLineupTestTab rosters={rosters}');
    expect(formStart).toBeGreaterThanOrEqual(0);
    expect(panelStart).toBeGreaterThan(formStart);
    expect(lineupAt).toBeGreaterThan(panelStart);
  });

  it('소스 가드 — 컴포넌트 자체 가드 · 저장은 localStorage 전용 · 네트워크/푸시 호출 없음', () => {
    const tab = readFileSync('src/features/wonju/components/AdminLineupTestTab.tsx', 'utf8');
    expect(tab).toContain('if (!isAdminLineupVisible(isAdmin)) return null;');
    expect(tab).not.toContain('fetch(');
    expect(tab).not.toContain('supabase');
    expect(tab).not.toContain('PushManager');
    expect(tab).not.toContain('serviceWorker');
    const logic = readFileSync('src/features/wonju/adminLineup.ts', 'utf8');
    expect(logic).toContain("'wgg_lineup_draft_v1'");
    expect(logic).toContain('localStorage');
    expect(logic).not.toContain('fetch(');
  });
});

// ── 경기일정(schedule_upcoming.json) 자동 매칭 — 순수 로직 ───────────────────

function scheduleGame(
  over: Partial<ScheduleGame> & { id: string; date: string; home: string; away: string }
): ScheduleGame {
  return {
    league: 'bukwon',
    dayLabel: '토',
    time: '10:00',
    stadium: '태장2구장',
    status: 'scheduled',
    ...over
  };
}

const GAMES: ScheduleGame[] = [
  scheduleGame({
    id: 'g-past',
    date: '2027-03-06',
    time: '10:00',
    home: 'WOLVES',
    away: '노블레스',
    homeClubId: '3085',
    awayClubId: '1001'
  }),
  scheduleGame({
    id: 'g-done',
    date: '2027-03-13',
    time: '10:00',
    home: 'WOLVES',
    away: '원주다저스',
    status: 'completed',
    homeScore: 5,
    awayScore: 3
  }),
  scheduleGame({
    id: 'g-cancel',
    date: '2027-03-14',
    time: '10:00',
    home: 'WOLVES',
    away: '노블레스',
    status: 'cancelled'
  }),
  scheduleGame({
    id: 'g-home',
    date: '2027-03-20',
    time: '14:30',
    stadium: '태장3구장',
    home: 'WOLVES',
    away: '노블레스',
    homeClubId: '3085',
    awayClubId: '1001'
  }),
  scheduleGame({
    id: 'g-away',
    date: '2027-03-27',
    time: '10:00',
    stadium: '태장4구장',
    home: '원주다저스',
    away: 'WOLVES',
    homeClubId: '2002',
    awayClubId: '3085'
  }),
  scheduleGame({
    id: 'g-other',
    date: '2027-03-20',
    time: '09:00',
    home: '노블레스',
    away: '원주다저스',
    homeClubId: '1001',
    awayClubId: '2002'
  })
];

describe('경기일정 자동 매칭 — 날짜·시간·구장·1루(홈)/3루(원정)', () => {
  it('홈 경기 → 1루(홈) · 가장 빠른 예정 경기 · 상대팀 = 원정팀', () => {
    const m = findNextLineupGame(GAMES, { name: 'WOLVES', clubId: '3085' }, '2027-03-07');
    expect(m).not.toBeNull();
    expect(m!.gameId).toBe('g-home');
    expect(m!.date).toBe('2027-03-20');
    expect(m!.time).toBe('14:30');
    expect(m!.field).toBe('태장 3구장');
    expect(m!.side).toBe('1루(홈)');
    expect(m!.opponent).toBe('노블레스');
  });

  it('원정 경기 → 3루(원정) · 상대팀 = 홈팀', () => {
    const m = findNextLineupGame(GAMES, { name: 'WOLVES', clubId: '3085' }, '2027-03-21');
    expect(m).not.toBeNull();
    expect(m!.gameId).toBe('g-away');
    expect(m!.field).toBe('태장 4구장');
    expect(m!.side).toBe('3루(원정)');
    expect(m!.opponent).toBe('원주다저스');
  });

  it('지난 날짜 · 종료(completed) · 우천취소(cancelled)는 건너뛴다', () => {
    const m = findNextLineupGame(GAMES, { name: 'WOLVES' }, '2027-03-14');
    expect(m!.gameId).toBe('g-home');
    // 오늘(KST) 날짜의 예정 경기는 포함
    const today = findNextLineupGame(GAMES, { name: 'WOLVES' }, '2027-03-20');
    expect(today!.gameId).toBe('g-home');
  });

  it('club_id 우선 매칭 — 팀명이 달라도 club_id 가 같으면 매칭, 다르면 팀명이 같아도 매칭하지 않는다', () => {
    const byId = findNextLineupGame(GAMES, { name: '울브스', clubId: '3085' }, '2027-03-07');
    expect(byId!.gameId).toBe('g-home');
    expect(byId!.side).toBe('1루(홈)');
    const wrongId = findNextLineupGame(GAMES, { name: 'WOLVES', clubId: '9999' }, '2027-03-07');
    expect(wrongId).toBeNull();
  });

  it('club_id 가 없으면 정규화 팀명 폴백(대소문자·공백 무시)', () => {
    const m = findNextLineupGame(GAMES, { name: ' wolves ' }, '2027-03-07');
    expect(m!.gameId).toBe('g-home');
  });

  it('예정 경기 없음(빈 배열 · 비시즌 · 상대 없음) → null + 1줄 안내 문구', () => {
    expect(findNextLineupGame([], { name: 'WOLVES' }, '2027-03-01')).toBeNull();
    expect(findNextLineupGame(GAMES, { name: '없는팀' }, '2027-03-01')).toBeNull();
    expect(findNextLineupGame(GAMES, { name: 'WOLVES' }, '2027-04-01')).toBeNull();
    expect(findNextLineupGame(null as unknown as ScheduleGame[], { name: 'WOLVES' }, '2027-03-01')).toBeNull();
    expect(LINEUP_NO_SCHEDULE_NOTE).toBe('예정 경기 없음 · 수동 입력 가능');
  });

  it('자동 매칭 배지 문구 · 팀명으로 club_id 찾기', () => {
    expect(lineupMatchBadgeText('노블레스')).toBe('자동 매칭: 노블레스');
    expect(lineupMatchBadgeText('')).toBe('');
    expect(resolveTeamClubId(GAMES, 'WOLVES')).toBe('3085');
    expect(resolveTeamClubId(GAMES, '원주다저스')).toBe('2002');
    expect(resolveTeamClubId(GAMES, '없는팀')).toBe('');
  });

  it('draft 에 자동 매칭 상대·수동 설정이 저장·복원된다(기본값은 빈 값·false)', () => {
    expect(createEmptyLineupDraft('2026-12-29').matchOpponent).toBe('');
    expect(createEmptyLineupDraft('2026-12-29').manualOverride).toBe(false);
    const store = new MemoryStorage();
    const draft = draftWith({ matchOpponent: '노블레스', manualOverride: true });
    saveLineupDraft(draft, store);
    expect(loadLineupDraft(store, '2026-12-29')).toEqual(draft);
    // 옛 저장값(필드 없음)은 안전 기본값
    store.setItem(ADMIN_LINEUP_STORAGE_KEY, JSON.stringify({ team: 'WOLVES' }));
    const old = loadLineupDraft(store, '2026-12-29');
    expect(old.matchOpponent).toBe('');
    expect(old.manualOverride).toBe(false);
  });
});

// ── 선택 시트 중복 숨김 — 이미 선택된 포지션·팀원은 목록에서 제외 ─────────────

describe('선택 시트 중복 숨김 — 포지션·팀원 필터', () => {
  const ROSTER: RosterPlayer[] = [
    { name: '원영식', backNumber: '17', pitcher: false },
    { name: '김민범', backNumber: '7', pitcher: false },
    { name: '박종윤', backNumber: '3', pitcher: true }
  ];

  it('포지션 시트 — 다른 타순이 고른 포지션은 숨기고, 현재 행의 선택은 유지', () => {
    const slots = slotsFrom(['원영식', '김민범'], ['SS', 'CF']);
    const forSecond = filterAvailablePositions(LINEUP_POSITIONS, slots, 1);
    expect(forSecond).not.toContain('SS');
    expect(forSecond).toContain('CF'); // 현재 행 선택 표시 유지
    expect(forSecond).toEqual(['P', 'C', '1B', '2B', '3B', 'LF', 'CF', 'RF', 'DH'] as LineupPosition[]);
    const forFirst = filterAvailablePositions(LINEUP_POSITIONS, slots, 0);
    expect(forFirst).toContain('SS');
    expect(forFirst).not.toContain('CF');
    // 다 제거되진 않는다(10 포지션 − 9 최대 행)
    const nineTaken = slotsFrom([], ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF']);
    // 현재 행(1번)이 이미 P 를 고른 상태 → P 는 선택 표시 유지, 나머지 8개는 숨김
    expect(filterAvailablePositions(LINEUP_POSITIONS, nineTaken, 0)).toEqual(['P', 'DH']);
    // 빈 현재 행 기준이면 8개가 모두 숨고 P·DH 만 남는다
    const blankCurrent = slotsFrom([], ['', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF']);
    expect(filterAvailablePositions(LINEUP_POSITIONS, blankCurrent, 0)).toEqual(['P', 'DH']);
  });

  it('팀원 시트 — 1번=원영식·SS 선택 시 2번 시트에서 원영식·SS 제외', () => {
    const slots = slotsFrom(['원영식'], ['SS']);
    expect(filterAvailablePlayers(ROSTER, slots, 0).map((p) => p.name)).toEqual(['원영식', '김민범', '박종윤']);
    const forSecond = filterAvailablePlayers(ROSTER, slots, 1);
    expect(forSecond.map((p) => p.name)).toEqual(['김민범', '박종윤']);
    expect(forSecond.some((p) => p.name === '원영식')).toBe(false);
  });

  it('1번에서 원영식→김민범으로 교체하면 2번 시트에 원영식이 다시 나타난다', () => {
    const before = slotsFrom(['원영식'], ['SS']);
    expect(filterAvailablePlayers(ROSTER, before, 1).map((p) => p.name)).toEqual(['김민범', '박종윤']);
    const after = updateLineupSlot(before, 0, { name: '김민범' });
    expect(filterAvailablePlayers(ROSTER, after, 1).map((p) => p.name)).toEqual(['원영식', '박종윤']);
  });

  it('현재 행 자신이 고른 선수는 중복이어도 계속 보여 선택 표시를 유지한다', () => {
    const dup = slotsFrom(['원영식', '원영식'], ['', '']);
    const list = filterAvailablePlayers(ROSTER, dup, 1).map((p) => p.name);
    expect(list).toContain('원영식');
    expect(list).toEqual(['원영식', '김민범', '박종윤']);
  });

  it('로스터·슬롯이 비어도 예외 없이 안전', () => {
    expect(filterAvailablePlayers([], createEmptySlots(), 0)).toEqual([]);
    expect(filterAvailablePlayers(ROSTER, createEmptySlots(), 0)).toHaveLength(3);
    expect(filterAvailablePositions(LINEUP_POSITIONS, createEmptySlots(), 0)).toHaveLength(10);
  });
});

// ── 스크롤 낑김 수정 가드 — 선택 시트는 body로 포털 · 모달 본문 단일 스크롤 ──

describe('모바일 스크롤 — 선택 시트 포털 · 모달 본문 단일 스크롤', () => {
  it('AdminLineupTestTab — 선택 시트는 createPortal 로 document.body 에 렌더 · 선택 시 중복 숨김 필터 사용', () => {
    const tab = readFileSync('src/features/wonju/components/AdminLineupTestTab.tsx', 'utf8');
    expect(tab).toContain('createPortal(');
    expect(tab).toContain('document.body');
    expect(tab).toContain('filterAvailablePositions(');
    expect(tab).toContain('filterAvailablePlayers(');
    expect(tab).toContain('getScheduleUpcoming()');
    expect(tab).toContain('lineup-auto-match-badge');
    expect(tab).toContain('lineup-schedule-note');
    expect(tab).toContain('lineup-manual-toggle');
    // 시트 바깥(모달 본문)에는 overflow-y-auto 중첩 스크롤이 없다 — 시트 내부 1곳만
    expect((tab.match(/overflow-y-auto/g) || []).length).toBe(1);
  });

  it('FeedbackModal — 모달 본문은 dvh 높이 · touch-pan-y · 모멘텀 스크롤 · 스크롤 컨테이너 1개', () => {
    const modal = readFileSync('src/features/wonju/components/FeedbackModal.tsx', 'utf8');
    expect(modal).toContain('data-testid="feedback-modal-body"');
    expect(modal).toContain('max-h-[88dvh]');
    expect(modal).not.toContain('max-h-[88vh]');
    expect(modal).toContain('touch-pan-y');
    expect(modal).toContain('WebkitOverflowScrolling');
    expect((modal.match(/overflow-y-auto/g) || []).length).toBe(1);
  });

  it('style.css — wgg-pop-in 끝 상태는 transform:none (모달에 transform 이 남지 않는다)', () => {
    const css = readFileSync('src/style.css', 'utf8');
    const idx = css.indexOf('@keyframes wgg-pop-in');
    expect(idx).toBeGreaterThanOrEqual(0);
    const block = css.slice(idx, idx + 400);
    expect(block).toContain('transform: none;');
    expect(block).not.toContain('translateY(0) scale(1)');
    // 끝 상태를 유지하는 both/forwards 로 두면 identity matrix 가 남아 fixed 기준이 바뀐다
    const popRule = css.slice(css.indexOf('.wgg-pop-in {'));
    const firstRule = popRule.slice(0, popRule.indexOf('}')).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(firstRule).toContain('backwards');
    expect(firstRule).not.toMatch(/\b(both|forwards)\b/);
  });
});

// ── 통합 바텀시트(선수 + 포지션) — 자동 닫힘 · 다음 타순 · 헤더 문구 ──────────

describe('통합 바텀시트(선수 + 포지션) — 순수 로직', () => {
  const slot = (name: string, position: LineupSlot['position'] = ''): LineupSlot => ({
    name,
    position
  });

  it('헤더 — {N}번 타자 설정', () => {
    expect(slotSheetTitle(0)).toBe('1번 타자 설정');
    expect(slotSheetTitle(4)).toBe('5번 타자 설정');
    expect(slotSheetTitle(8)).toBe('9번 타자 설정');
  });

  it('isSlotComplete — 선수·포지션 둘 다 있어야 완료(공백만 있으면 미완료)', () => {
    expect(isSlotComplete(slot('원영식', 'SS'))).toBe(true);
    expect(isSlotComplete(slot('원영식'))).toBe(false);
    expect(isSlotComplete(slot('', 'SS'))).toBe(false);
    expect(isSlotComplete(slot('   ', 'SS'))).toBe(false);
    expect(isSlotComplete(slot('', ''))).toBe(false);
    expect(isSlotComplete(undefined)).toBe(false);
  });

  it('shouldAutoCloseSlot — 비어 있던 칸이 채워져 둘 다 완료된 순간에만 자동 닫힘', () => {
    // 선수 먼저 → 포지션 추가 → 완료 → true
    expect(shouldAutoCloseSlot(slot('원영식'), slot('원영식', 'SS'))).toBe(true);
    // 포지션 먼저 → 선수 추가 → 완료 → true
    expect(shouldAutoCloseSlot(slot('', 'SS'), slot('원영식', 'SS'))).toBe(true);
    // 둘 다 비어 있다가 선수만 채움 → 아직 미완료 → false
    expect(shouldAutoCloseSlot(slot('', ''), slot('원영식'))).toBe(false);
    // 한쪽만 채워진 행에서 다른 한쪽을 비움 → false
    expect(shouldAutoCloseSlot(slot('원영식', 'SS'), slot('원영식', ''))).toBe(false);
    // 이미 완료된 행에서 선수 교체·포지션 교체 → 완료 상태 유지, 자동 닫힘 없음
    expect(shouldAutoCloseSlot(slot('원영식', 'SS'), slot('김민범', 'SS'))).toBe(false);
    expect(shouldAutoCloseSlot(slot('원영식', 'SS'), slot('원영식', 'CF'))).toBe(false);
    // 직접 입력으로 빈 선수 칸을 채운 경우도 같은 규칙
    expect(shouldAutoCloseSlot(slot('', 'SS'), slot('홍길동', 'SS'))).toBe(true);
    // 완료된 행의 한 칸을 비우면 다시 미완료 → 다음에 채울 때 자동 닫힘
    expect(shouldAutoCloseSlot(slot('원영식', 'SS'), slot('', 'SS'))).toBe(false);
    expect(shouldAutoCloseSlot(slot('', 'SS'), slot('원영식', 'SS'))).toBe(true);
    expect(shouldAutoCloseSlot(undefined, slot('원영식', 'SS'))).toBe(true);
  });

  it('다음 타순 — 1→2 … 8→9, 9번에서는 null · 버튼 문구', () => {
    expect(nextSlotIndex(0)).toBe(1);
    expect(nextSlotIndex(7)).toBe(8);
    expect(nextSlotIndex(8)).toBeNull();
    expect(nextSlotIndex(-1)).toBeNull();
    expect(nextSlotIndex(1.5)).toBeNull();
    expect(nextSlotButtonLabel(0)).toBe('다음 타순 (2번) →');
    expect(nextSlotButtonLabel(7)).toBe('다음 타순 (9번) →');
    expect(nextSlotButtonLabel(8)).toBe('');
  });

  it('헤더 보조줄 — 선택 상태 요약', () => {
    expect(slotSheetSummary(slot('원영식', 'SS'))).toBe('원영식 · SS');
    expect(slotSheetSummary(slot('원영식'))).toBe('원영식 · 포지션 미선택');
    expect(slotSheetSummary(slot('', 'SS'))).toBe('선수 미선택 · SS');
    expect(slotSheetSummary(slot('', ''))).toBe('선수 미선택 · 포지션 미선택');
    expect(slotSheetSummary(undefined)).toBe('선수 미선택 · 포지션 미선택');
  });

  it('자동 닫힘 지연은 짧은 확인 시간(0.3~0.8초)', () => {
    expect(LINEUP_PICKER_AUTO_CLOSE_MS).toBeGreaterThanOrEqual(300);
    expect(LINEUP_PICKER_AUTO_CLOSE_MS).toBeLessThanOrEqual(800);
  });
});

describe('통합 바텀시트 — 컴포넌트 소스 가드', () => {
  const tab = readFileSync('src/features/wonju/components/AdminLineupTestTab.tsx', 'utf8');

  it('선수 버튼·포지션 버튼 모두 같은 openSlotPicker(i) 로 하나의 시트를 연다', () => {
    expect((tab.match(/openSlotPicker\(i\)/g) || []).length).toBe(2);
    expect(tab).not.toContain("kind: 'player'");
    expect(tab).not.toContain("kind: 'position'");
    expect(tab).toContain("kind: 'slot'");
  });

  it('통합 시트 — 헤더 {N}번 타자 설정 · 상단 포지션 · 하단 선수 · 비우기 2종 · 직접 입력 폴백', () => {
    expect(tab).toContain('slotSheetTitle(');
    expect(tab).toContain('lineup-sheet-position-section');
    expect(tab).toContain('lineup-sheet-player-section');
    expect(tab).toContain('포지션 비우기');
    expect(tab).toContain('선수 비우기');
    expect(tab).toContain('lineup-position-clear');
    expect(tab).toContain('lineup-picker-clear');
    expect(tab).toContain('lineup-picker-input');
    expect(tab).toContain('lineup-picker-apply');
    // 포지션 섹션이 선수 섹션보다 먼저(상단)
    expect(tab.indexOf('lineup-sheet-position-section')).toBeLessThan(
      tab.indexOf('lineup-sheet-player-section')
    );
  });

  it('스마트 닫힘·연속 입력 — shouldAutoCloseSlot · 자동 닫힘 토글 · 완료 · 다음 타순 버튼', () => {
    expect(tab).toContain('shouldAutoCloseSlot(');
    expect(tab).toContain('LINEUP_PICKER_AUTO_CLOSE_MS');
    expect(tab).toContain('lineup-picker-autoclose');
    expect(tab).toContain('lineup-picker-done');
    expect(tab).toContain('lineup-picker-next');
    expect(tab).toContain('nextSlotButtonLabel(');
    expect(tab).toContain('goNextSlot');
    expect(tab).toContain('완료 시 자동 닫힘');
    expect(tab).toContain('다음 타순');
  });

  it('선발 투수 시트는 그대로 — 전체 로스터(타순 필터 없음) · 선수만 원탭', () => {
    expect(tab).toContain("'선발 투수 선택'");
    expect(tab).toContain('openPitcherPicker');
    // 포지션·선수 필터는 slotPicker 일 때만 적용된다
    expect(tab).toContain('? filterAvailablePositions(LINEUP_POSITIONS, draft.slots, slotPicker.index)');
    expect(tab).toContain('? filterAvailablePlayers(rosterPlayers, draft.slots, slotPicker.index)');
    expect(tab).toContain(': rosterPlayers,');
  });

  it('단일 스크롤 유지 — overflow-y-auto 1개(시트 본문) · 시트는 body 포털', () => {
    expect((tab.match(/overflow-y-auto/g) || []).length).toBe(1);
    expect(tab).toContain('createPortal(');
    expect(tab).toContain('document.body');
  });

  it('↑/↓ 순서 교체 버튼은 행에 그대로(36×36) 유지', () => {
    expect(tab).toContain('lineup-slot-up-${i + 1}');
    expect(tab).toContain('lineup-slot-down-${i + 1}');
    expect(
      (tab.match(/border border-line bg-card text-ink-2 transition-colors hover:text-white disabled:opacity-30/g) || [])
        .length
    ).toBe(2);
  });
});

// ── 팀 초대 코드 · 공유 문구 · 텔레그램 발송 문구 (테스트용 로컬) ───────────────

describe('팀 초대 코드 — 생성 · 재발급 · 저장/복원', () => {
  it('WOLVES → WLV-4821(대문자 3글자 접두사 + 하이픈 + 4자리 숫자) · 한글 팀명 → WGG-4821', () => {
    expect(inviteCodePrefix('WOLVES')).toBe('WLV');
    expect(generateTeamInviteCode('WOLVES', () => 0.4821)).toBe('WLV-4821');
    expect(generateTeamInviteCode('노블레스', () => 0.4821)).toBe('WGG-4821');
    expect(generateTeamInviteCode('원주다저스', () => 0)).toBe('WGG-0000');
    expect(generateTeamInviteCode('', () => 0.9999)).toBe('WGG-9999');
    expect(LINEUP_INVITE_CODE_PATTERN.test('WLV-4821')).toBe(true);
    expect(LINEUP_INVITE_CODE_PATTERN.test('wlv-4821')).toBe(false);
    expect(LINEUP_INVITE_CODE_PATTERN.test('WLV-482')).toBe(false);
    expect(LINEUP_INVITE_CODE_PATTERN.test('WLVG-4821')).toBe(false);
  });

  it('생성한 코드는 항상 3글자 접두사 + 4자리 숫자 형식 · 다른 난수면 다른 코드', () => {
    for (const team of ['WOLVES', '노블레스', 'LG Twins', 'A', '123', '원주 다저스']) {
      expect(LINEUP_INVITE_CODE_PATTERN.test(generateTeamInviteCode(team, () => 0.1234))).toBe(true);
    }
    expect(generateTeamInviteCode('WOLVES', () => 0.1234)).not.toBe(
      generateTeamInviteCode('WOLVES', () => 0.5678)
    );
  });

  it('ensureLineupInviteCode — 없으면 팀별 자동 생성 · 유효한 코드는 유지 · 깨진 코드는 새로 생성', () => {
    const base = createEmptyLineupDraft('2027-03-14');
    expect(base.inviteCode).toBe('');
    const generated = ensureLineupInviteCode({ ...base, team: 'WOLVES' }, () => 0.4821);
    expect(generated.inviteCode).toBe('WLV-4821');
    const kept = ensureLineupInviteCode(
      { ...base, team: 'WOLVES', inviteCode: 'WLV-4821' },
      () => 0.0001
    );
    expect(kept.inviteCode).toBe('WLV-4821');
    const fixed = ensureLineupInviteCode({ ...base, team: 'WOLVES', inviteCode: 'bad' }, () => 0.1111);
    expect(fixed.inviteCode).toBe('WLV-1111');
  });

  it('inviteCode 저장/복원 — 유효한 코드는 유지, 깨진 값·옛 저장값은 빈 문자열', () => {
    const store = new MemoryStorage();
    const draft = draftWith({ inviteCode: 'WLV-4821' });
    saveLineupDraft(draft, store);
    expect(loadLineupDraft(store, '2026-12-29').inviteCode).toBe('WLV-4821');
    expect(normalizeLineupDraft({ inviteCode: 'wlv-4821' }).inviteCode).toBe('WLV-4821');
    expect(normalizeLineupDraft({ inviteCode: 'WLV-12' }).inviteCode).toBe('');
    expect(normalizeLineupDraft({ inviteCode: 1234 }).inviteCode).toBe('');
    store.setItem(ADMIN_LINEUP_STORAGE_KEY, JSON.stringify({ team: 'WOLVES' }));
    expect(loadLineupDraft(store, '2026-12-29').inviteCode).toBe('');
  });
});

describe('초대 공유 문구 · 텔레그램 발송 문구', () => {
  it('formatInviteShareText — 단톡방 공유용 정확히 3줄 · 팀명·코드·URL 포함 · 빈 값 안전', () => {
    const text = formatInviteShareText('WOLVES', 'WLV-4821', LINEUP_SHARE_URL);
    const lines = text.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('WOLVES');
    expect(lines[1]).toContain('초대 코드: WLV-4821');
    expect(lines[2]).toContain('https://wonju-gg.github.io/');
    const fallback = formatInviteShareText('', '', '').split('\n');
    expect(fallback).toHaveLength(3);
    expect(fallback[0]).toContain('WOLVES');
    expect(fallback[2]).toContain('https://wonju-gg.github.io/');
  });

  it('formatLineupTelegramText — 선발 P·1~9번·일시/구장/1·3루·발송 시각 + 내 타순·포지션', () => {
    const draft = draftWith({ inviteCode: 'WLV-4821' });
    const now = new Date('2026-12-29T07:30:00Z'); // 16:30 KST
    const text = formatLineupTelegramText(draft, '원영식', now);
    const lines = text.split('\n');
    expect(lines[0]).toBe('⚾ WOLVES 선발 오더지');
    expect(text).toContain('3월 14일 (일) 10:00 · 태장 2구장 · 1루(홈)');
    expect(text).toContain('선발 P · 이현우');
    expect(text).toContain('1번 SS · 원영식');
    expect(text).toContain('2번 CF · 김민범');
    expect(text).toContain('3번 3B · 박종윤');
    expect(text).toContain('4번 · 미정');
    expect(text).toContain('9번 · 미정');
    expect(text).toContain('내 타순·포지션: 1번 · 유격수(SS)');
    expect(text).toContain('발송 시각: 2026-12-29 16:30');
    for (let i = 1; i <= 9; i += 1) expect(text).toContain(`${i}번`);
  });

  it('내 타순·포지션 — 선발 투수 · 명단 밖 · 미지정 · 포지션 미정', () => {
    const now = new Date('2026-12-29T07:30:00Z');
    const draft = draftWith({});
    expect(formatLineupTelegramText(draft, '이현우', now)).toContain(
      '내 타순·포지션: 선발 투수(P)'
    );
    expect(formatLineupTelegramText(draft, '없는선수', now)).toContain(
      '내 타순·포지션: 선발 명단에 없음'
    );
    expect(formatLineupTelegramText(draft, '', now)).toContain('내 타순·포지션: 미지정');
    const noPos = draftWith({ slots: slotsFrom(['원영식']) });
    expect(formatLineupTelegramText(noPos, '원영식', now)).toContain(
      '내 타순·포지션: 1번 · 포지션 미정'
    );
  });

  it('[수정됨] 재발송을 켜면 텔레그램 제목 앞에 [수정] 이 붙고, 저장/복원된다', () => {
    const now = new Date('2026-12-29T07:30:00Z');
    const draft = draftWith({});
    expect(formatLineupTelegramText(draft, '원영식', now).split('\n')[0]).toBe('⚾ WOLVES 선발 오더지');
    const revised = draftWith({ revised: true });
    expect(formatLineupTelegramText(revised, '원영식', now).split('\n')[0]).toBe(
      '[수정] ⚾ WOLVES 선발 오더지'
    );
    // createEmptyLineupDraft 기본값 false · normalize 는 true 만 인정
    expect(createEmptyLineupDraft('2027-03-14').revised).toBe(false);
    expect(normalizeLineupDraft({ revised: true }).revised).toBe(true);
    expect(normalizeLineupDraft({ revised: 'yes' }).revised).toBe(false);
    const store = new MemoryStorage();
    saveLineupDraft(revised, store);
    expect(loadLineupDraft(store, '2026-12-29').revised).toBe(true);
  });
});

describe('초대 코드 · 텔레그램 테스트 발송 제거 — 소스 가드(관리자 전용 · 비로그인 미노출)', () => {
  const tab = readFileSync('src/features/wonju/components/AdminLineupTestTab.tsx', 'utf8');
  const modal = readFileSync('src/features/wonju/components/FeedbackModal.tsx', 'utf8');

  it('감독 전용 · 팀원 초대 링크 카드 — 배지·URL·복사·새 링크·미리보기·✓ 복사됨·안내 1줄', () => {
    expect(tab).toContain('lineup-invite-card');
    expect(tab).toContain('lineup-invite-code');
    expect(tab).toContain('lineup-invite-regenerate');
    expect(tab).toContain('lineup-invite-copy');
    expect(tab).toContain('lineup-invite-copied');
    expect(tab).toContain('감독 전용 · 팀원 초대 링크');
    expect(tab).toContain('새 링크 만들기');
    expect(tab).toContain('초대 링크 복사');
    expect(tab).toContain('lineup-join-url');
    expect(tab).toContain('lineup-join-preview-btn');
    expect(tab).toContain('팀원 화면 미리보기');
    expect(tab).toContain('MemberJoinModal');
    expect(tab).toContain('✓ 복사됨');
    expect(tab).toContain('이 링크는 감독·총무·단장 화면에서만 보여요. 단톡방에 올려 주세요!');
    expect(tab).toContain('ensureLineupInviteCode(');
    expect(tab).toContain('generateTeamInviteCode(');
    expect(tab).toContain('buildJoinUrl(');
    expect(tab).toContain('formatJoinShareMessage(');
  });

  it('나에게만 텔레그램 테스트 발송 버튼·상태·dead code 제거 — 안전 배지·카톡 복사는 유지', () => {
    expect(tab).toContain('lineup-send-safety-badge');
    expect(tab).toContain('등록된 우리 팀원 전원 자동 발송 (테스트 중: 관리자 본인만 · 타 팀·팀원 발송 0건)');
    // 제거된 텔레그램 테스트 발송 UI·상태·안내 문구
    expect(tab).not.toContain('lineup-send-self-btn');
    expect(tab).not.toContain('나에게만 텔레그램 테스트 발송');
    expect(tab).not.toContain('LINEUP_TEST_SEND_TARGET');
    expect(tab).not.toContain('onSendTest');
    expect(tab).not.toContain('sendBusy');
    expect(tab).not.toContain('sendResult');
    expect(tab).not.toContain('LineupTestSendPayload');
    expect(tab).not.toContain('LineupTestSendOutcome');
    expect(tab).not.toContain('내 텔레그램으로 테스트 발송됨');
    expect(tab).not.toContain('아직 테스트 발송 함수 연결 전이에요');
    expect(tab).not.toContain('lineup-copy-lineup-btn');
    expect(tab).not.toContain('오더지 문구 복사');
    expect(tab).not.toContain('lineup-send-self-result');
    expect(tab).not.toContain('lineup-send-self-fallback');
    // 유지: 카톡 단톡방 오더지 복사(같은 텔레그램 문구 포맷 사용)
    expect(tab).toContain('formatLineupTelegramText(');
    expect(tab).toContain('lineup-kakao-copy-btn');
    // 실제 웹 푸시·DB 테이블을 건드리지 않는다
    expect(tab).not.toContain('push_subscriptions');
    expect(tab).not.toContain('send_web_push');
    const logic = readFileSync('src/features/wonju/adminLineup.ts', 'utf8');
    expect(logic).not.toContain('LINEUP_TEST_SEND_TARGET');
  });

  it('발송 대상 선택 UI 없음 · 우리 팀원 전원 자동 발송 안내 · 나로 볼 선수는 미리보기용 라벨', () => {
    // 발송 대상 선택 컨트롤(select/radio/탭)을 넣지 않는다 — 대상은 자동 발송 개념으로만 안내
    expect(tab).not.toContain('lineup-send-target');
    expect(tab).not.toContain('발송 대상 선택');
    expect(tab).not.toContain('발송 대상: 관리자 본인만');
    expect(tab).not.toContain('<select data-testid="lineup-send-target');
    expect(tab).toContain('등록된 우리 팀원 전원 자동 발송');
    expect(tab).toContain('알림 문구 미리보기용');
    expect(tab).toContain('lineup-preview-player-label');
  });

  it('[수정됨] 재발송 토글 · 예약 취소 · 카톡 단톡방 오더지 복사 소스 가드', () => {
    expect(tab).toContain('lineup-revised-toggle');
    expect(tab).toContain('[수정됨] 재발송');
    expect(tab).toContain('lineup-revised-note');
    expect(tab).toContain('급한 변경·우천취소');
    expect(tab).toContain('lineup-schedule-cancel');
    expect(tab).toContain('예약 취소');
    expect(tab).toContain("patchDraft({ sendMode: 'now', scheduleAt: '' })");
    expect(tab).toContain('lineup-kakao-copy-btn');
    expect(tab).toContain('카톡 단톡방 오더지 복사');
    expect(tab).toContain('lineup-kakao-copied');
    expect(tab).toContain('copyKakaoLineup');
  });

  it('텔레그램 테스트 발송 호출 제거 — FeedbackModal 에 send-lineup-test·sendLineupTest·onSendTest 없음', () => {
    expect(modal).not.toContain('/functions/v1/send-lineup-test');
    expect(modal).not.toContain('sendLineupTest');
    expect(modal).not.toContain('onSendTest');
    expect(modal).toMatch(/<AdminLineupTestTab rosters=\{rosters\} isAdmin=\{Boolean\(session\)\} \/>/);
  });

  it('기존 보안 경계 유지 — FeedbackModal 의 session 이 있을 때만 오더지 렌더 · 비로그인 미노출', () => {
    expect(modal).toContain('{adminTab === "lineup" && session && (');
    expect(modal).toMatch(/<AdminLineupTestTab[\s\S]*?isAdmin=\{Boolean\(session\)\}/);
    const guest = renderToStaticMarkup(createElement(AdminLineupTestTab, { isAdmin: false }));
    expect(guest).toBe('');
    const noFlag = renderToStaticMarkup(createElement(AdminLineupTestTab, {}));
    expect(noFlag).toBe('');
    const admin = renderToStaticMarkup(createElement(AdminLineupTestTab, { isAdmin: true }));
    expect(admin).toContain('lineup-invite-card');
    expect(admin).toContain('등록된 우리 팀원 전원 자동 발송 (테스트 중: 관리자 본인만 · 타 팀·팀원 발송 0건)');
    expect(admin).toContain('카톡 단톡방 오더지 복사');
    expect(admin).toContain('[수정됨] 재발송 OFF');
    expect(admin).not.toContain('admin-tab-lineup');
  });
});

// ── 팀원 초대 링크(?join=) · MemberJoinModal · 권한 신청 체험 ─────────────────

describe('팀원 초대 링크 — buildJoinUrl · parseJoinCode · formatJoinShareMessage', () => {
  it('buildJoinUrl — https://wonju-gg.github.io/?join=WLV-4821 · 기존 쿼리 유지 · 소문자 정규화', () => {
    expect(buildJoinUrl('https://wonju-gg.github.io/', 'WLV-4821')).toBe(
      'https://wonju-gg.github.io/?join=WLV-4821'
    );
    expect(buildJoinUrl('https://wonju-gg.github.io', 'wlv-4821')).toBe(
      'https://wonju-gg.github.io/?join=WLV-4821'
    );
    expect(buildJoinUrl('https://wonju-gg.github.io/?view=team', 'WLV-0032')).toBe(
      'https://wonju-gg.github.io/?view=team&join=WLV-0032'
    );
    expect(buildJoinUrl('https://wonju-gg.github.io/?join=OLD-1111', 'WLV-4821')).toBe(
      'https://wonju-gg.github.io/?join=WLV-4821'
    );
    expect(buildJoinUrl('https://wonju-gg.github.io/#top', 'WLV-4821')).toBe(
      'https://wonju-gg.github.io/?join=WLV-4821'
    );
    expect(buildJoinUrl('', 'WLV-4821')).toBe('https://wonju-gg.github.io/?join=WLV-4821');
  });

  it('parseJoinCode — ?join=WLV-4821 파싱 · 소문자 정규화 · 깨진 값 null', () => {
    expect(parseJoinCode('?join=WLV-4821')).toBe('WLV-4821');
    expect(parseJoinCode('?join=wlv-0032')).toBe('WLV-0032');
    expect(parseJoinCode('join=WLV-4821')).toBe('WLV-4821');
    expect(parseJoinCode('?view=team&join=WLV-4821&season=2026')).toBe('WLV-4821');
    expect(parseJoinCode('?join=%20WLV-4821%20')).toBe('WLV-4821');
    expect(parseJoinCode('?join=WLV-12')).toBeNull();
    expect(parseJoinCode('?join=WLV4821')).toBeNull();
    expect(parseJoinCode('?join=WLV-48211')).toBeNull();
    expect(parseJoinCode('?join=WLV-ABCD')).toBeNull();
    expect(parseJoinCode('?join=')).toBeNull();
    expect(parseJoinCode('?view=team')).toBeNull();
    expect(parseJoinCode('')).toBeNull();
    expect(parseJoinCode(null)).toBeNull();
    expect(parseJoinCode(undefined)).toBeNull();
  });

  it('formatJoinShareMessage — 단톡방용 정확히 3줄 · 링크 포함 · 링크 빼면 외국어 0', () => {
    const url = buildJoinUrl(LINEUP_SHARE_URL, 'WLV-4821');
    const lines = formatJoinShareMessage('WOLVES', url).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('⚾ WOLVES 팀원 등록 부탁드려요!');
    expect(lines[1]).toBe('👉 아래 링크를 누르고 내 이름을 골라 주세요');
    expect(lines[2]).toBe('https://wonju-gg.github.io/?join=WLV-4821');
    // 링크와 팀명을 빼면 외국어(라틴 문자) 0개 — 50~60대 형님들이 읽는 우리말 문구
    const spoken = lines
      .slice(0, 2)
      .join(' ')
      .replace('WOLVES', '');
    expect(/[A-Za-z]/.test(spoken)).toBe(false);
    const fallback = formatJoinShareMessage('', '').split('\n');
    expect(fallback).toHaveLength(3);
    expect(fallback[0]).toContain('WOLVES');
    expect(fallback[2]).toBe('https://wonju-gg.github.io/');
  });

  it('matchTeamByInviteCode — WLV→WOLVES · WGG(한글 공용)은 null · 모르는 접두사는 null', () => {
    const teams = [{ name: 'WOLVES' }, { name: '원주다저스' }, { name: 'MSC 의대' }];
    expect(matchTeamByInviteCode(teams, 'WLV-0032')?.name).toBe('WOLVES');
    expect(matchTeamByInviteCode(teams, 'msc-1111')?.name).toBe('MSC 의대');
    expect(matchTeamByInviteCode(teams, 'WGG-1234')).toBeNull();
    expect(matchTeamByInviteCode(teams, 'ABC-1234')).toBeNull();
    expect(matchTeamByInviteCode(teams, 'broken')).toBeNull();
    expect(matchTeamByInviteCode([], 'WLV-0032')).toBeNull();
  });
});

describe('wgg_member_join_v1 — 팀원 등록 저장/복원', () => {
  it('저장 → 복원 라운드트립 · 저장 키는 wgg_member_join_v1', () => {
    const store = new MemoryStorage();
    expect(MEMBER_JOIN_STORAGE_KEY).toBe('wgg_member_join_v1');
    expect(loadMemberJoin(store)).toBeNull();
    const ok = saveMemberJoin(
      {
        code: 'WLV-0032',
        teamName: 'WOLVES',
        playerName: '원영식',
        joinedAt: '2026-12-29T07:40:00.000Z'
      },
      store
    );
    expect(ok).toBe(true);
    expect(loadMemberJoin(store)).toEqual({
      code: 'WLV-0032',
      teamName: 'WOLVES',
      playerName: '원영식',
      joinedAt: '2026-12-29T07:40:00.000Z'
    });
    expect(JSON.parse(store.getItem(MEMBER_JOIN_STORAGE_KEY) || '{}').playerName).toBe('원영식');
  });

  it('깨진 값·형식 오류는 null · 저장소 막힘도 예외 없음 · clear', () => {
    const store = new MemoryStorage();
    store.setItem(MEMBER_JOIN_STORAGE_KEY, '{broken');
    expect(loadMemberJoin(store)).toBeNull();
    store.setItem(
      MEMBER_JOIN_STORAGE_KEY,
      JSON.stringify({ code: 'BAD', teamName: 'WOLVES', playerName: '원영식' })
    );
    expect(loadMemberJoin(store)).toBeNull();
    store.setItem(
      MEMBER_JOIN_STORAGE_KEY,
      JSON.stringify({ code: 'WLV-0032', teamName: 'WOLVES', playerName: '' })
    );
    expect(loadMemberJoin(store)).toBeNull();
    expect(
      saveMemberJoin({ code: 'nope', teamName: 'WOLVES', playerName: '원영식', joinedAt: '' }, store)
    ).toBe(false);
    // joinedAt 이 비어 있으면 저장 시각을 채운다
    expect(
      saveMemberJoin({ code: 'WLV-0032', teamName: 'WOLVES', playerName: '원영식', joinedAt: '' }, store)
    ).toBe(true);
    expect(loadMemberJoin(store)?.joinedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    clearMemberJoin(store);
    expect(loadMemberJoin(store)).toBeNull();
    expect(
      saveMemberJoin(
        { code: 'WLV-0032', teamName: 'WOLVES', playerName: '원영식', joinedAt: '' },
        null
      )
    ).toBe(false);
    expect(loadMemberJoin(null)).toBeNull();
  });
});

describe('MemberJoinModal — 큰 글씨 팀원 등록 · ?join= 없으면 미노출', () => {
  const ROSTERS: RosterTeam[] = [
    {
      name: 'WOLVES',
      league: '북원',
      players: [
        { name: '원영식', backNumber: '17', pitcher: false },
        { name: '이현우', backNumber: '1', pitcher: true }
      ]
    },
    {
      name: '원주다저스',
      league: '북원',
      players: [{ name: '김철수', backNumber: '7', pitcher: false }]
    }
  ];

  it('열림=false 또는 코드 없음/깨진 코드면 아무것도 렌더하지 않는다(일반 방문자 0%)', () => {
    expect(
      renderToStaticMarkup(
        createElement(MemberJoinModal, { open: false, code: 'WLV-0032', rosters: ROSTERS, onClose: () => {} })
      )
    ).toBe('');
    expect(
      renderToStaticMarkup(createElement(MemberJoinModal, { open: true, rosters: ROSTERS, onClose: () => {} }))
    ).toBe('');
    expect(
      renderToStaticMarkup(
        createElement(MemberJoinModal, { open: true, code: 'broken', rosters: ROSTERS, onClose: () => {} })
      )
    ).toBe('');
  });

  it('?join=WLV-0032 → ⚾ WOLVES 팀원 등록 · 큰 안내 1줄 · 이름 버튼 · 등록 완료 · 직접 쓰기 · 정직한 안내', () => {
    const html = renderToStaticMarkup(
      createElement(MemberJoinModal, { open: true, code: 'WLV-0032', rosters: ROSTERS, onClose: () => {} })
    );
    expect(html).toContain('data-testid="member-join-modal"');
    expect(html).toContain('⚾ WOLVES 팀원 등록');
    expect(html).toContain('아래에서 내 이름을 눌러 주세요');
    expect(html).toContain('member-join-player-원영식');
    expect(html).toContain('member-join-player-이현우');
    expect(html).toContain('내 이름이 없어요 (직접 쓰기)');
    expect(html).toContain('등록 완료');
    expect(html).toContain('※ 테스트 단계 — 정식 오픈 후 오더지·내 타순 알림이 이 기기로 바로 옵니다');
    // 팀을 코드 접두사로 정확히 찾으면 팀 선택 드롭다운은 없다
    expect(html).not.toContain('member-join-team-select');
    // 큰 글씨·큰 버튼 클래스 · 2열 이름 그리드
    expect(html).toContain('min-h-[54px]');
    expect(html).toContain('text-[19px]');
    expect(html).toContain('grid-cols-2');
  });

  it('팀이 불명확한 코드(WGG-1234)면 큰 팀 선택 드롭다운 · 미리보기로 팀을 지정하면 그 팀 이름 목록', () => {
    const ambiguous = renderToStaticMarkup(
      createElement(MemberJoinModal, { open: true, code: 'WGG-1234', rosters: ROSTERS, onClose: () => {} })
    );
    expect(ambiguous).toContain('⚾ 팀원 등록');
    expect(ambiguous).toContain('member-join-team-select');
    expect(ambiguous).toContain('팀을 먼저 골라 주세요');
    expect(ambiguous).not.toContain('member-join-player-원영식');
    const preview = renderToStaticMarkup(
      createElement(MemberJoinModal, {
        open: true,
        code: 'WLV-0032',
        teamName: '원주다저스',
        rosters: ROSTERS,
        preview: true,
        onClose: () => {}
      })
    );
    expect(preview).toContain('⚾ 원주다저스 팀원 등록');
    expect(preview).toContain('member-join-player-김철수');
    expect(preview).toContain('data-preview="true"');
    expect(preview).not.toContain('member-join-player-원영식');
  });

  it('소스 가드 — MemberJoinModal 은 null 멈춤 · createPortal · localStorage 저장 · ?join= 없으면 App 이 렌더 안 함', () => {
    const comp = readFileSync('src/features/wonju/components/MemberJoinModal.tsx', 'utf8');
    expect(comp).toContain('if (!visible || !validCode) return null;');
    expect(comp).toContain('createPortal(content, document.body)');
    expect(comp).toContain('saveMemberJoin(');
    expect(comp).toContain('isKakaoTalkInApp(navigator.userAgent)');
    expect(comp).toContain('크롬으로 열기 (알림 받기)');
    expect(comp).not.toContain('fetch(');
    expect(comp).not.toContain('supabase');
    const app = readFileSync('src/wonju.tsx', 'utf8');
    expect(app).toContain("lazy(() => import('./features/wonju/components/MemberJoinModal'))");
    expect(app).toContain('parseJoinCode(window.location.search)');
    expect(app).toContain('{joinCode && (');
    expect(app).toContain("writeQueryParam('join', null)");
    const url = readFileSync('src/features/wonju/urlParams.ts', 'utf8');
    expect(url).toContain("'join'");
  });
});

describe('권한 신청(감독·단장·총무) 체험 — wgg_lineup_role_sim_v1', () => {
  it('권한 라벨·기본값·저장/복원 · 일반 팀원만 작성 잠금', () => {
    expect(LINEUP_ROLE_SIM_STORAGE_KEY).toBe('wgg_lineup_role_sim_v1');
    expect(LINEUP_SIM_ROLES).toEqual(['member', 'manager', 'president', 'secretary']);
    expect(LINEUP_SIM_ROLE_LABELS).toEqual({
      member: '일반 팀원',
      manager: '감독',
      president: '단장',
      secretary: '총무'
    });
    expect(normalizeLineupSimRole(undefined)).toBe('manager');
    expect(normalizeLineupSimRole('hacker')).toBe('manager');
    expect(normalizeLineupSimRole('member')).toBe('member');
    expect(canEditLineupForRole('member')).toBe(false);
    expect(canEditLineupForRole('manager')).toBe(true);
    expect(canEditLineupForRole('president')).toBe(true);
    expect(canEditLineupForRole('secretary')).toBe(true);
    expect(lineupRoleConfirmedText('manager')).toBe('✅ 감독 권한 확인됨 (테스트)');
    expect(lineupRoleConfirmedText('president')).toBe('✅ 단장 권한 확인됨 (테스트)');
    expect(lineupRoleConfirmedText('secretary')).toBe('✅ 총무 권한 확인됨 (테스트)');
    expect(lineupRoleConfirmedText('member')).toBe('');
    const store = new MemoryStorage();
    expect(loadLineupSimRole(store)).toBe('manager');
    expect(saveLineupSimRole('member', store)).toBe(true);
    expect(store.getItem(LINEUP_ROLE_SIM_STORAGE_KEY)).toBe('"member"');
    expect(loadLineupSimRole(store)).toBe('member');
    store.setItem(LINEUP_ROLE_SIM_STORAGE_KEY, 'president'); // JSON 이 아닌 옛/직접 저장값도 허용
    expect(loadLineupSimRole(store)).toBe('president');
    store.setItem(LINEUP_ROLE_SIM_STORAGE_KEY, '{broken');
    expect(loadLineupSimRole(store)).toBe('manager');
    expect(LINEUP_ROLE_MEMBER_APPLY_NOTE).toBe('감독·단장·총무 권한 신청');
    expect(LINEUP_ROLE_LOCK_MESSAGE).toBe('🔒 감독·단장·총무만 볼 수 있어요');
    expect(LINEUP_ROLE_SIM_NOTE).toBe(
      '※ 테스트 체험용(관리자만 노출) — 정식 오픈 시 카카오 로그인 + 텔레그램 승인 연동'
    );
  });

  it('소스 가드 — 체험 카드·4버튼·일반 팀원 잠금·권한 확인 배지·안내 1줄 (관리자 패널 안에서만)', () => {
    const tab = readFileSync('src/features/wonju/components/AdminLineupTestTab.tsx', 'utf8');
    expect(tab).toContain('lineup-role-sim-card');
    expect(tab).toContain('권한 신청(감독·단장·총무) 체험');
    expect(tab).toContain('lineup-role-${role}');
    expect(tab).toContain('min-h-[44px]');
    expect(tab).toContain('lineup-role-member-apply');
    expect(tab).toContain('lineup-role-confirmed');
    expect(tab).toContain('lineup-role-sim-note');
    expect(tab).toContain('lineup-role-locked');
    expect(tab).toContain('LINEUP_ROLE_LOCK_MESSAGE');
    expect(tab).toContain('canEditLineupForRole');
    expect(tab).toContain('loadLineupSimRole()');
    expect(tab).toContain('saveLineupSimRole(roleSim)');
    // 체험 카드는 관리자 패널(admin-lineup-panel) 안 — 비관리자면 컴포넌트 자체가 null
    const panelAt = tab.indexOf('data-testid="admin-lineup-panel"');
    const cardAt = tab.indexOf('data-testid="lineup-role-sim-card"');
    expect(panelAt).toBeGreaterThanOrEqual(0);
    expect(cardAt).toBeGreaterThan(panelAt);
    const guest = renderToStaticMarkup(createElement(AdminLineupTestTab, { isAdmin: false }));
    expect(guest).toBe('');
    const adminHtml = renderToStaticMarkup(createElement(AdminLineupTestTab, { isAdmin: true }));
    expect(adminHtml).toContain('lineup-role-sim-card');
    expect(adminHtml).toContain('일반 팀원');
    expect(adminHtml).toContain('감독');
    expect(adminHtml).toContain('단장');
    expect(adminHtml).toContain('총무');
    expect(adminHtml).toContain('✅ 감독 권한 확인됨 (테스트)');
    expect(adminHtml).toContain(
      '※ 테스트 체험용(관리자만 노출) — 정식 오픈 시 카카오 로그인 + 텔레그램 승인 연동'
    );
  });
});
