import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import AdminLineupTestTab from '../components/AdminLineupTestTab';
import {
  ADMIN_LINEUP_STORAGE_KEY,
  LINEUP_DEFAULT_TEAM,
  LINEUP_FIELDS,
  LINEUP_POSITIONS,
  LINEUP_SIDES,
  buildPlayerNotification,
  buildRosterTeams,
  clearLineupDraft,
  createEmptyLineupDraft,
  createEmptySlots,
  formatLineupDateTime,
  getLineupWarnings,
  isAdminLineupVisible,
  loadLineupDraft,
  normalizeLineupDraft,
  saveLineupDraft,
  sortTeamsForSelect,
  swapLineupSlot,
  updateLineupSlot,
  type LineupDraft,
  type LineupSlot
} from '../adminLineup';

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

  it('타순에도 없고 선발 투수도 아니면 이번 경기 선발 명단에 없어요', () => {
    const n = buildPlayerNotification(draftWith({ previewPlayer: '없는선수' }));
    expect(n!.bodyLine).toBe('이번 경기 선발 명단에 없어요');
    expect(n!.listed).toBe(false);
    expect(n!.inLineup).toBe(false);
    expect(n!.isPitcher).toBe(false);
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
    expect(merged[0].players[0]).toEqual({ name: '겸업선수', backNumber: '5', pitcher: true });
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
    expect(modal).toContain('<AdminLineupTestTab rosters={rosters} isAdmin={Boolean(session)} />');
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
