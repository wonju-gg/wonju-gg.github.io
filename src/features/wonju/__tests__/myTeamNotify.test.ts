import { describe, expect, it, vi } from 'vitest';
import {
  MY_TEAM_NOTIFY_KEY,
  applyPushSync,
  buildEffectiveNotifyMap,
  describeAlertSummary,
  getAlertTeamIds,
  getAllTeamIds,
  getPlayerLabels,
  getStoredNotifyMap,
  planPushSync,
  resolveTeamNotifyOn,
  setTeamNotifyMap,
  teamAlertId,
  teamNotifyKey,
  type PushSyncDeps,
  type PushSyncPlan,
  type TeamNotifyMap
} from '../myTeamNotify';
import { getMyTeams, setMyTeams, type MyTeam } from '../myTeams';
import { myTeamPlayerKey } from '../myTeamPlayer';
import { PUSH_ENABLED_KEY, isPushEnabledLocally } from '../webPush';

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

const WOLVES: MyTeam = { clubId: '3085', name: 'WOLVES', league: '북원', src: '/emblems/3085.webp' };
const DODGERS: MyTeam = { clubId: '37461', name: '원주다저스', league: '영서', src: '/emblems/37461.webp' };
const BOTH = [WOLVES, DODGERS];

function effective(teams: MyTeam[], map: TeamNotifyMap): TeamNotifyMap {
  return buildEffectiveNotifyMap(teams, map, false);
}

describe('★ 내 팀 팀별 알림 — 저장소 · 키 · 기본값', () => {
  it('저장 키는 wgg_my_teams_notify_v1 (팀 목록 키와 분리 — 기존 wgg_my_teams_v1 스키마 무변경)', () => {
    expect(MY_TEAM_NOTIFY_KEY).toBe('wgg_my_teams_notify_v1');
  });

  it('팀키 = 정규화 팀명(club_id 가 나중에 채워져도 유지) · team_id = club_id 우선', () => {
    expect(teamNotifyKey({ name: ' WOLVES ' })).toBe('wolves');
    expect(teamNotifyKey(WOLVES)).toBe('wolves');
    expect(teamNotifyKey({ clubId: '3085', name: '' })).toBe('3085');
    expect(teamAlertId({ clubId: '3085', name: 'WOLVES' })).toBe('3085');
    expect(teamAlertId({ clubId: '', name: 'WOLVES' })).toBe('WOLVES');
  });

  it('저장된 맵이 없거나 깨져 있어도 예외 없이 {}', () => {
    const store = new MemoryStorage();
    expect(getStoredNotifyMap(store)).toEqual({});
    store.setItem(MY_TEAM_NOTIFY_KEY, 'not-json');
    expect(getStoredNotifyMap(store)).toEqual({});
    store.setItem(MY_TEAM_NOTIFY_KEY, JSON.stringify([true, false]));
    expect(getStoredNotifyMap(store)).toEqual({});
    store.setItem(MY_TEAM_NOTIFY_KEY, JSON.stringify({ wolves: true, bad: 'yes', ' ': true, dodgers: false }));
    expect(getStoredNotifyMap(store)).toEqual({ wolves: true, dodgers: false });
    expect(getStoredNotifyMap(null)).toEqual({});
    expect(() => getStoredNotifyMap(new ThrowingStorage())).not.toThrow();
    expect(getStoredNotifyMap(new ThrowingStorage())).toEqual({});
  });

  it('setTeamNotifyMap → 저장 · 다시 읽기 · boolean 이 아닌 값은 버린다', () => {
    const store = new MemoryStorage();
    const saved = setTeamNotifyMap({ wolves: true, 원주다저스: false, junk: 'x' as unknown as boolean }, store);
    expect(saved).toEqual({ wolves: true, 원주다저스: false });
    expect(JSON.parse(store.getItem(MY_TEAM_NOTIFY_KEY) as string)).toEqual({
      wolves: true,
      원주다저스: false
    });
    expect(getStoredNotifyMap(store)).toEqual({ wolves: true, 원주다저스: false });
  });

  it('localStorage 가 막혀 있어도 set/get 모두 예외 없이 동작한다', () => {
    const blocked = new ThrowingStorage();
    expect(() => setTeamNotifyMap({ wolves: true }, blocked)).not.toThrow();
    expect(setTeamNotifyMap({ wolves: true }, blocked)).toEqual({ wolves: true });
    expect(getStoredNotifyMap(blocked)).toEqual({});
  });
});

describe('★ 내 팀 팀별 알림 — 기존 사용자 승계 · 독립 제어', () => {
  it('기존 푸시 구독자(전체 플래그 ON · 저장 맵 없음): 저장된 모든 팀이 기본 ON 으로 승계된다', () => {
    const store = new MemoryStorage();
    setMyTeams(BOTH, store);
    store.setItem(PUSH_ENABLED_KEY, '1');
    const teams = getMyTeams(store);
    const map = buildEffectiveNotifyMap(teams, getStoredNotifyMap(store), isPushEnabledLocally(store));
    expect(map).toEqual({ wolves: true, 원주다저스: true });
    expect(getAlertTeamIds(teams, map)).toEqual(['3085', '37461']);
  });

  it('푸시를 켠 적 없는 사용자(플래그 OFF · 저장 맵 없음): 기본 OFF', () => {
    const store = new MemoryStorage();
    setMyTeams(BOTH, store);
    const teams = getMyTeams(store);
    const map = buildEffectiveNotifyMap(teams, getStoredNotifyMap(store), isPushEnabledLocally(store));
    expect(map).toEqual({ wolves: false, 원주다저스: false });
    expect(getAlertTeamIds(teams, map)).toEqual([]);
  });

  it('명시 저장값은 기본값보다 우선한다 — 북원 ON + 영서 OFF', () => {
    const map = effective(BOTH, { wolves: true, 원주다저스: false });
    expect(resolveTeamNotifyOn(WOLVES, map, true)).toBe(true);
    expect(resolveTeamNotifyOn(DODGERS, map, true)).toBe(false);
    expect(getAlertTeamIds(BOTH, map)).toEqual(['3085']);
  });

  it('기존 구독자가 영서만 OFF 로 저장하면: 북원 ON 승계 유지 · 영서만 빠진다', () => {
    const store = new MemoryStorage();
    store.setItem(PUSH_ENABLED_KEY, '1');
    setTeamNotifyMap({ 원주다저스: false }, store);
    const teams = BOTH;
    const map = buildEffectiveNotifyMap(teams, getStoredNotifyMap(store), isPushEnabledLocally(store));
    expect(map).toEqual({ wolves: true, 원주다저스: false });
    expect(getAlertTeamIds(teams, map)).toEqual(['3085']);
  });

  it('요약 문구 — 알림 꺼짐 / 알림 1팀: WOLVES / 알림 2팀: 북원·영서 1건으로 묶어 발송', () => {
    expect(describeAlertSummary(BOTH, effective(BOTH, {}))).toEqual({
      count: 0,
      ids: [],
      label: '알림 꺼짐'
    });
    expect(describeAlertSummary(BOTH, effective(BOTH, { wolves: true }))).toEqual({
      count: 1,
      ids: ['3085'],
      label: '알림 1팀: WOLVES'
    });
    expect(describeAlertSummary(BOTH, effective(BOTH, { wolves: true, 원주다저스: true }))).toEqual({
      count: 2,
      ids: ['3085', '37461'],
      label: '알림 2팀: 북원·영서 1건으로 묶어 발송'
    });
  });
});

describe('★ 내 팀 팀별 알림 — push_subscriptions.team_ids 동기화 플랜', () => {
  it('북원 ON + 영서 OFF → team_ids 에 북원(club_id)만 전달', () => {
    const map = effective(BOTH, { wolves: true, 원주다저스: false });
    const plan = planPushSync(BOTH, map, { enabled: true, canEnable: true });
    expect(plan.action).toBe('update');
    expect(plan.teamIds).toEqual(['3085']);
    expect(plan.notifyMap).toEqual({ wolves: true, 원주다저스: false });

    const fresh = planPushSync(BOTH, map, { enabled: false, canEnable: true });
    expect(fresh.action).toBe('subscribe');
    expect(fresh.teamIds).toEqual(['3085']);
  });

  it('둘 다 ON → team_ids 2개 모두 전달(서버가 1건으로 묶어 발송)', () => {
    const map = effective(BOTH, { wolves: true, 원주다저스: true });
    expect(planPushSync(BOTH, map, { enabled: true, canEnable: true })).toMatchObject({
      action: 'update',
      teamIds: ['3085', '37461']
    });
    expect(planPushSync(BOTH, map, { enabled: false, canEnable: true })).toMatchObject({
      action: 'subscribe',
      teamIds: ['3085', '37461']
    });
  });

  it('둘 다 OFF → 구독 해제(unsubscribe) · 미구독이면 none', () => {
    const map = effective(BOTH, { wolves: false, 원주다저스: false });
    expect(planPushSync(BOTH, map, { enabled: true, canEnable: true })).toEqual({
      action: 'unsubscribe',
      teamIds: [],
      notifyMap: { wolves: false, 원주다저스: false }
    });
    expect(planPushSync(BOTH, map, { enabled: false, canEnable: true })).toEqual({
      action: 'none',
      teamIds: [],
      notifyMap: { wolves: false, 원주다저스: false }
    });
  });

  it('켤 수 없는 환경(canEnable=false)에서 ON 요청 → 저장 맵을 모두 OFF 로 정리하고 네트워크 동작 없음', () => {
    const map = effective(BOTH, { wolves: true, 원주다저스: true });
    expect(planPushSync(BOTH, map, { enabled: false, canEnable: false })).toEqual({
      action: 'none',
      teamIds: [],
      notifyMap: { wolves: false, 원주다저스: false }
    });
  });

  it('applyPushSync — 성공했을 때만 알림 맵을 저장한다', async () => {
    const written: TeamNotifyMap[] = [];
    const deps = (over: Partial<PushSyncDeps> = {}): PushSyncDeps & {
      subscribe: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      unsubscribe: ReturnType<typeof vi.fn>;
    } => {
      const subscribe = vi.fn(async () => ({ ok: true }));
      const update = vi.fn(async () => true);
      const unsubscribe = vi.fn(async () => true);
      return {
        subscribe,
        update,
        unsubscribe,
        writeMap: (m: TeamNotifyMap) => written.push(m),
        ...over
      } as never;
    };

    // 1) 북원 ON + 영서 OFF (구독 중) → update(['3085']) 후 맵 저장
    written.length = 0;
    let d = deps();
    let res = await applyPushSync(
      { action: 'update', teamIds: ['3085'], notifyMap: { wolves: true, 원주다저스: false } },
      d
    );
    expect(res.ok).toBe(true);
    expect(d.update).toHaveBeenCalledWith(['3085']);
    expect(d.subscribe).not.toHaveBeenCalled();
    expect(written).toEqual([{ wolves: true, 원주다저스: false }]);

    // 2) 둘 다 ON (미구독) → subscribe(['3085','37461'])
    written.length = 0;
    d = deps();
    res = await applyPushSync(
      { action: 'subscribe', teamIds: ['3085', '37461'], notifyMap: { wolves: true, 원주다저스: true } },
      d
    );
    expect(res.ok).toBe(true);
    expect(d.subscribe).toHaveBeenCalledWith(['3085', '37461']);
    expect(written).toEqual([{ wolves: true, 원주다저스: true }]);

    // 3) update 실패 → subscribe 폴백
    written.length = 0;
    d = deps({ update: vi.fn(async () => false) });
    res = await applyPushSync(
      { action: 'update', teamIds: ['3085'], notifyMap: { wolves: true, 원주다저스: false } },
      d
    );
    expect(res.ok).toBe(true);
    expect(d.subscribe).toHaveBeenCalledWith(['3085']);

    // 4) 구독 실패 → 맵을 저장하지 않는다(화면이 실제 구독 상태와 어긋나지 않음)
    written.length = 0;
    d = deps({ subscribe: vi.fn(async () => ({ ok: false, notice: '권한 거부' })) });
    res = await applyPushSync(
      { action: 'subscribe', teamIds: ['3085'], notifyMap: { wolves: true, 원주다저스: false } },
      d
    );
    expect(res).toEqual({ ok: false, notice: '권한 거부' });
    expect(written).toEqual([]);

    // 5) 둘 다 OFF → unsubscribe 후 맵 저장
    written.length = 0;
    d = deps();
    res = await applyPushSync(
      { action: 'unsubscribe', teamIds: [], notifyMap: { wolves: false, 원주다저스: false } },
      d
    );
    expect(res.ok).toBe(true);
    expect(d.unsubscribe).toHaveBeenCalled();
    expect(d.subscribe).not.toHaveBeenCalled();
    expect(d.update).not.toHaveBeenCalled();
    expect(written).toEqual([{ wolves: false, 원주다저스: false }]);

    // 6) none → 네트워크 0 · 맵만 저장
    written.length = 0;
    d = deps();
    res = await applyPushSync(
      { action: 'none', teamIds: [], notifyMap: { wolves: false, 원주다저스: false } },
      d
    );
    expect(res.ok).toBe(true);
    expect(d.subscribe).not.toHaveBeenCalled();
    expect(d.update).not.toHaveBeenCalled();
    expect(d.unsubscribe).not.toHaveBeenCalled();
    expect(written).toEqual([{ wolves: false, 원주다저스: false }]);
  });
});

describe('★ 내 팀 팀별 알림 — 소스 가드(모달 · 홈 카드 연동)', () => {
  it('MyTeamsModal — 팀별 알림 토글·요약·플랜 실행 연결 · 기존 안내 폴백 유지', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');
    // 팀별 ON/OFF 토글(선택한 각 팀 행)
    expect(src).toContain('my-team-alert-list');
    expect(src).toContain('my-team-alert-row-');
    expect(src).toContain('my-team-alert-toggle-');
    expect(src).toContain('알림 ON');
    expect(src).toContain('알림 OFF');
    // 요약 · 안내
    expect(src).toContain('my-teams-alert-summary');
    expect(src).toContain('my-teams-push-schedule');
    expect(src).toContain('my-teams-push-notice');
    expect(src).toContain('매주 화·금 09:00 · 구장/시간/1·3루(홈/원정) 안내 · 결과 알림 없음');
    // 플랜 실행 · 카톡 안내 폴백 유지
    expect(src).toContain('planPushSync');
    expect(src).toContain('applyPushSync');
    expect(src).toContain('isKakaoTalkInApp');
    expect(src).toContain('외부 브라우저(Chrome/Safari)로 열기');
    // 전역 스위치(my-teams-push-toggle)는 팀별 토글로 대체
    expect(src).not.toContain('my-teams-push-toggle');
  });

  it('MyTeamsModal — 선택된 카드 재탭은 유지 · 하단 × 삭제 버튼은 드래프트(저장 시 반영) 소스 가드', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');
    // 그리드 카드는 더 이상 토글이 아니다 — 선택된 카드를 다시 눌러도 해제하지 않음
    expect(src).not.toContain('toggleMyTeamInList');
    expect(src).toContain('pickMyTeamInList');
    expect(src).toContain('if (isSelected(choice)) return;');
    expect(src).toContain("'선택됨' : '선택'");
    // 하단 선택 행마다 명확한 × 삭제 버튼 (36px 이상 · 리그: 팀명 · 우리말)
    expect(src).toContain('my-team-remove-');
    expect(src).toContain('removeMyTeamFromList');
    expect(src).toContain('min-h-[36px]');
    expect(src).toContain('{team.league}:{\' \'}');
    expect(src).toContain('삭제');
    // 삭제는 드래프트 상태만 바꾸고 localStorage 저장(setMyTeams)은 저장 버튼에서만
    expect(src.indexOf('removeMyTeamFromList')).toBeLessThan(src.indexOf('setMyTeams('));
  });

  it('MyTeamsHomeSection — 카드 알림 버튼은 제거 · 상단 안내 캡션의 알림 팀 수만 notify 와 연동된다', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/features/wonju/components/MyTeamsHomeSection.tsx', 'utf8');
    expect(src).toContain('useTeamNotifyMap');
    expect(src).toContain('buildEffectiveNotifyMap');
    expect(src).toContain('describeAlertSummary');
    expect(src).toContain('my-teams-alarm-caption');
    expect(src).toContain('data-alert-count={alertSummary.count}');
    // 2026-12-29 — 홈 카드 안 `🔔 알림 켜짐` 토글 제거(팀별 ON/OFF 는 MyTeamsModal 에서만)
    expect(src).not.toContain('my-team-push-');
    expect(src).not.toContain('data-push-on');
    expect(src).not.toContain('알림 켜짐');
    expect(src).not.toContain('알림 꺼짐');
    expect(src).not.toContain('planPushSync');
    expect(src).not.toContain('applyPushSync');
    expect(src).not.toContain('teamNotifyKey');
  });

  it('금지 파일(스크립트·워크플로)은 이 기능에서 수정하지 않는다 — team_ids 계약 그대로', async () => {
    const { readFileSync } = await import('node:fs');
    const push = readFileSync('scripts/send_web_push.py', 'utf8');
    // 서버는 여전히 push_subscriptions.team_ids 배열만 읽는다
    expect(push).toContain('select\": \"endpoint,p256dh,auth,team_ids\"');
    expect(push).toContain('tids = [str(t).strip() for t in team_ids if str(t or \"\").strip()]');
  });
});

// ── all_team_ids(★ 내 팀 전체 ON+OFF) — 관리자 텔레그램 표시용 ───────────────
describe('★ 내 팀 전체(ON+OFF) all_team_ids — team_ids 엔 ON 만 · all_team_ids 엔 ON+OFF 모두', () => {
  it('getAllTeamIds — 알림 ON/OFF 와 무관하게 등록된 팀 전부(club_id 우선 · 중복 제거 · 최대 2팀)', () => {
    expect(getAllTeamIds(BOTH)).toEqual(['3085', '37461']);
    expect(getAllTeamIds([WOLVES])).toEqual(['3085']);
    expect(getAllTeamIds([])).toEqual([]);
    expect(getAllTeamIds([WOLVES, { ...WOLVES }, DODGERS, { clubId: '9', name: '셋째팀', league: '북원' } as MyTeam])).toEqual([
      '3085',
      '37461'
    ]);
    expect(getAllTeamIds([{ clubId: '', name: ' WOLVES ', league: '북원' } as MyTeam])).toEqual(['WOLVES']);
    expect(getAllTeamIds([{ clubId: '', name: '', league: '북원' } as MyTeam])).toEqual([]);
  });

  it('planPushSync — 북원 ON + 영서 OFF → teamIds=[북원] · allTeamIds=[북원, 영서] (subscribe·update 모두)', () => {
    const map = effective(BOTH, { wolves: true, 원주다저스: false });
    const updatePlan = planPushSync(BOTH, map, { enabled: true, canEnable: true });
    expect(updatePlan.action).toBe('update');
    expect(updatePlan.teamIds).toEqual(['3085']);
    expect(updatePlan.allTeamIds).toEqual(['3085', '37461']);

    const subPlan = planPushSync(BOTH, map, { enabled: false, canEnable: true });
    expect(subPlan.action).toBe('subscribe');
    expect(subPlan.teamIds).toEqual(['3085']);
    expect(subPlan.allTeamIds).toEqual(['3085', '37461']);
  });

  it('planPushSync — 둘 다 ON → teamIds·allTeamIds 모두 2팀 · 한 팀만 등록 → allTeamIds 도 같은 1팀', () => {
    const bothOn = planPushSync(BOTH, effective(BOTH, { wolves: true, 원주다저스: true }), {
      enabled: true,
      canEnable: true
    });
    expect(bothOn.teamIds).toEqual(['3085', '37461']);
    expect(bothOn.allTeamIds).toEqual(['3085', '37461']);

    const oneTeam = planPushSync([WOLVES], effective([WOLVES], { wolves: true }), {
      enabled: false,
      canEnable: true
    });
    expect(oneTeam.action).toBe('subscribe');
    expect(oneTeam.teamIds).toEqual(['3085']);
    expect(oneTeam.allTeamIds).toEqual(['3085']);
  });

  it('planPushSync — 둘 다 OFF → 구독 해제(unsubscribe) · allTeamIds 없음(업서트 자체를 안 함)', () => {
    const map = effective(BOTH, { wolves: false, 원주다저스: false });
    const plan = planPushSync(BOTH, map, { enabled: true, canEnable: true });
    expect(plan.action).toBe('unsubscribe');
    expect(plan.teamIds).toEqual([]);
    expect(plan.allTeamIds).toBeUndefined();
  });

  it('applyPushSync — allTeamIds 가 있으면 subscribe·update 두 번째 인자로 넘긴다(ON만 / ON+OFF 분리)', async () => {
    const calls: string[] = [];
    const deps = {
      subscribe: vi.fn(async (ids: string[], all?: string[]) => {
        calls.push(`subscribe:${ids.join(',')}|${(all ?? []).join(',')}`);
        return { ok: true };
      }),
      update: vi.fn(async (ids: string[], all?: string[]) => {
        calls.push(`update:${ids.join(',')}|${(all ?? []).join(',')}`);
        return true;
      }),
      unsubscribe: vi.fn(async () => true),
      writeMap: vi.fn()
    };

    const map = effective(BOTH, { wolves: true, 원주다저스: false });
    const plan = planPushSync(BOTH, map, { enabled: true, canEnable: true });
    expect(await applyPushSync(plan, deps)).toEqual({ ok: true });
    expect(deps.update).toHaveBeenCalledWith(['3085'], ['3085', '37461']);

    // update 실패 → subscribe 폴백도 allTeamIds 를 그대로 넘긴다
    deps.update.mockResolvedValueOnce(false);
    expect(await applyPushSync(plan, deps)).toEqual({ ok: true });
    expect(deps.subscribe).toHaveBeenCalledWith(['3085'], ['3085', '37461']);

    // 미구독 상태(subscribe) → allTeamIds 두 번째 인자
    const subPlan = planPushSync(BOTH, map, { enabled: false, canEnable: true });
    expect(await applyPushSync(subPlan, deps)).toEqual({ ok: true });
    expect(deps.subscribe).toHaveBeenLastCalledWith(['3085'], ['3085', '37461']);

    // 모두 OFF → unsubscribe 만 · subscribe/update 0회
    deps.subscribe.mockClear();
    deps.update.mockClear();
    const offPlan = planPushSync(BOTH, effective(BOTH, { wolves: false, 원주다저스: false }), {
      enabled: true,
      canEnable: true
    });
    expect(await applyPushSync(offPlan, deps)).toEqual({ ok: true });
    expect(deps.unsubscribe).toHaveBeenCalledTimes(1);
    expect(deps.subscribe).not.toHaveBeenCalled();
    expect(deps.update).not.toHaveBeenCalled();
  });

  it('소스 가드 — MyTeamsModal 이 allTeamIds·playerLabels 를 subscribeTeamPush·updatePushTeams 로 전달한다', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');
    expect(src).toContain('subscribe: (ids, all, labels) => subscribeTeamPush(ids, all, labels)');
    expect(src).toContain('update: (ids, all, labels) => updatePushTeams(ids, all, labels)');
    // 저장 시 로스터 '내 이름'(savedPlayerMap)을 planPushSync 로 넘긴다
    expect(src).toContain('planPushSync(nextTeams, effMap, { enabled: push.enabled, canEnable: push.canEnable }, savedPlayerMap)');
    const webPush = readFileSync('src/features/wonju/webPush.ts', 'utf8');
    expect(webPush).toContain('p_all_team_ids');
    expect(webPush).toContain('p_player_labels');
    expect(webPush).toContain('PGRST202');
    // 발송 스크립트는 여전히 team_ids 만 읽는다(player_labels·all_team_ids 를 읽지 않는다)
    const push = readFileSync('scripts/send_web_push.py', 'utf8');
    expect(push).not.toContain('all_team_ids');
    expect(push).not.toContain('player_labels');
  });
});

// ── player_labels(로스터 '내 이름') — 관리자 텔레그램 `WOLVES(ON) > #17 원영식` ──
describe('★ 내 팀 로스터 내 이름(player_labels) — 팀 ID → `#17 원영식` 라벨 맵', () => {
  const PLAYERS = {
    [myTeamPlayerKey(WOLVES)]: { name: '원영식', backNumber: '17', teamName: 'WOLVES', league: '북원' as const },
    [myTeamPlayerKey(DODGERS)]: { name: '박선수', teamName: '원주다저스', league: '영서' as const }
  };

  it('getPlayerLabels — 팀 ID(club_id 우선) 키에 `#등번호 이름`(등번호 없으면 이름만) · 고르지 않은 팀은 생략', () => {
    expect(getPlayerLabels(BOTH, PLAYERS)).toEqual({ '3085': '#17 원영식', '37461': '박선수' });
    expect(getPlayerLabels(BOTH, { [myTeamPlayerKey(WOLVES)]: PLAYERS[myTeamPlayerKey(WOLVES)] })).toEqual({
      '3085': '#17 원영식'
    });
    expect(getPlayerLabels(BOTH, {})).toEqual({});
    expect(getPlayerLabels(BOTH)).toEqual({});
    expect(getPlayerLabels([{ clubId: '', name: 'WOLVES', league: '북원' } as MyTeam], PLAYERS)).toEqual({
      WOLVES: '#17 원영식'
    });
  });

  it('planPushSync — playerMap 을 넘기면 playerLabels(팀 ID → 내 이름) 가 실린다 · 이름 미선택 팀은 키 생략 · 해제(unsubscribe)면 없음', () => {
    const map = effective(BOTH, { wolves: true, 원주다저스: false });
    const plan = planPushSync(BOTH, map, { enabled: true, canEnable: true }, PLAYERS);
    expect(plan.action).toBe('update');
    expect(plan.teamIds).toEqual(['3085']);
    expect(plan.allTeamIds).toEqual(['3085', '37461']);
    // OFF 팀(라인업/원주다저스)의 내 이름도 함께 보낸다 → 텔레그램 `라인업(OFF) > 박선수`
    expect(plan.playerLabels).toEqual({ '3085': '#17 원영식', '37461': '박선수' });

    // 북원만 이름 선택 → 영서 OFF 팀은 키 생략(= 텔레그램 `미선택`)
    const onlyWolves = planPushSync(BOTH, map, { enabled: true, canEnable: true }, {
      [myTeamPlayerKey(WOLVES)]: PLAYERS[myTeamPlayerKey(WOLVES)]
    });
    expect(onlyWolves.playerLabels).toEqual({ '3085': '#17 원영식' });

    // 이름을 아예 안 골랐거나 playerMap 미전달 → playerLabels 없음(구 호출부 100% 호환)
    expect(planPushSync(BOTH, map, { enabled: true, canEnable: true }, {}).playerLabels).toBeUndefined();
    expect(planPushSync(BOTH, map, { enabled: true, canEnable: true }).playerLabels).toBeUndefined();

    // 둘 다 OFF → 구독 해제 · playerLabels 없음
    const off = planPushSync(BOTH, effective(BOTH, { wolves: false, 원주다저스: false }), {
      enabled: true,
      canEnable: true
    }, PLAYERS);
    expect(off.action).toBe('unsubscribe');
    expect(off.playerLabels).toBeUndefined();
  });

  it('applyPushSync — playerLabels 가 있으면 subscribe·update 세 번째 인자로 넘긴다(update 실패 → subscribe 폴백도 동일)', async () => {
    const deps = {
      subscribe: vi.fn(async () => ({ ok: true })),
      update: vi.fn(async () => true),
      unsubscribe: vi.fn(async () => true),
      writeMap: vi.fn()
    };
    const map = effective(BOTH, { wolves: true, 원주다저스: false });
    const plan = planPushSync(BOTH, map, { enabled: true, canEnable: true }, PLAYERS);
    expect(await applyPushSync(plan, deps)).toEqual({ ok: true });
    expect(deps.update).toHaveBeenCalledWith(['3085'], ['3085', '37461'], { '3085': '#17 원영식', '37461': '박선수' });

    deps.update.mockResolvedValueOnce(false);
    expect(await applyPushSync(plan, deps)).toEqual({ ok: true });
    expect(deps.subscribe).toHaveBeenCalledWith(['3085'], ['3085', '37461'], { '3085': '#17 원영식', '37461': '박선수' });

    // 이름 미선택(playerLabels 없음) → 기존과 같은 2인자 호출
    deps.update.mockClear();
    const plain = planPushSync(BOTH, map, { enabled: true, canEnable: true }, {});
    expect(await applyPushSync(plain, deps)).toEqual({ ok: true });
    expect(deps.update).toHaveBeenCalledWith(['3085'], ['3085', '37461']);
  });
});
