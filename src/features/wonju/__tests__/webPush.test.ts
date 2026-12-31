import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DUGOUT_LABEL,
  PUSH_NOTICE,
  PUSH_SCHEDULE_LABEL,
  PUSH_SEND_WEEKDAYS,
  buildPushUpsertPayload,
  buildScheduleNotification,
  dugoutLabel,
  formatNoticeDate,
  getPushSetupState,
  isAndroidDevice,
  isMissingUpsertOverload,
  normalizePlayerLabels,
  normalizePushTeamIds,
  PUSH_PLAYER_LABEL_MAX_LEN,
  resolvePushSetup,
  sendLocalTestPushNotification,
  subscribeTeamPush,
  updatePushTeams,
  urlBase64ToUint8Array,
  type PushEnvSnapshot
} from '../webPush';

const BASE: PushEnvSnapshot = {
  supported: true,
  permission: 'default',
  iosNeedsInstall: false,
  vapidKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
  enabledFlag: false,
  supabaseReady: true
};

describe('webPush — 미지원·미설정·iOS 비설치 안전 폴백', () => {
  it('미지원 브라우저: 안내 문구만 돌려주고 켤 수 없다', () => {
    const state = resolvePushSetup({ ...BASE, supported: false, permission: 'unsupported' });
    expect(state.canEnable).toBe(false);
    expect(state.noticeKind).toBe('unsupported');
    expect(state.notice).toBe('이 브라우저에서는 알림을 지원하지 않아요');
    expect(state.enabled).toBe(false);
  });

  it('iOS 인데 홈 화면에 추가(미설치) 상태: "홈 화면에 추가 후 알림을 켤 수 있어요" 안내', () => {
    const state = resolvePushSetup({ ...BASE, iosNeedsInstall: true });
    expect(state.canEnable).toBe(false);
    expect(state.noticeKind).toBe('ios-install');
    expect(state.notice).toBe('홈 화면에 추가 후 알림을 켤 수 있어요');
  });

  it('iOS 라도 홈 화면에 추가(standalone)했으면 정상적으로 켤 수 있다', () => {
    const state = resolvePushSetup({ ...BASE, iosNeedsInstall: false });
    expect(state.canEnable).toBe(true);
    expect(state.noticeKind).toBe('ready');
  });

  it('VAPID 공개키 미설정: "알림 서버 연결 준비 중 · 곧 오픈" 안내 (에러 0)', () => {
    const state = resolvePushSetup({ ...BASE, vapidKey: '' });
    expect(state.configured).toBe(false);
    expect(state.canEnable).toBe(false);
    expect(state.noticeKind).toBe('not-configured');
    expect(state.notice).toBe('알림 서버 연결 준비 중 · 곧 오픈');
  });

  it('Supabase 설정이 없어도 미설정 안내로 안전하게 폴백한다', () => {
    const state = resolvePushSetup({ ...BASE, supabaseReady: false });
    expect(state.configured).toBe(false);
    expect(state.noticeKind).toBe('not-configured');
    expect(state.notice).toBe('알림 서버 연결 준비 중 · 곧 오픈');
  });

  it('권한 거부: 켤 수 없고 브라우저 설정 안내', () => {
    const state = resolvePushSetup({ ...BASE, permission: 'denied' });
    expect(state.canEnable).toBe(false);
    expect(state.noticeKind).toBe('denied');
    expect(state.notice).toBe(PUSH_NOTICE.denied);
  });

  it('설정 완료 + 권한 허용 + 로컬 플래그가 있으면 켜짐 상태로 표시한다', () => {
    const state = resolvePushSetup({ ...BASE, permission: 'granted', enabledFlag: true });
    expect(state.enabled).toBe(true);
    expect(state.noticeKind).toBe('enabled');
    expect(state.notice).toContain('매주 화·금 09:00');
    expect(state.notice).toContain('일정 안내');
  });

  it('대기 안내 문구는 화·금 09:00 · 1·3루 기준 (전날 20시·결과 알림 문구 없음)', () => {
    const state = resolvePushSetup({ ...BASE });
    expect(state.noticeKind).toBe('ready');
    expect(state.notice).toBe('매주 화·금 09:00 · 구장/시간/1·3루 안내');
    expect(PUSH_SCHEDULE_LABEL).toBe('매주 화·금 09:00 · 구장/시간/1·3루 안내');
    expect(PUSH_SEND_WEEKDAYS).toEqual([2, 5]);
    expect(state.notice).not.toContain('결과');
    expect(state.notice).not.toContain('20');
  });
});

describe('webPush — 더그아웃 기준(홈 1루 · 원정 3루) 일정 알림 문구', () => {
  it('홈팀(말공) = 1루(홈) · 원정팀(초공) = 3루(원정)', () => {
    expect(DUGOUT_LABEL).toEqual({ home: '1루(홈)', away: '3루(원정)' });
    expect(dugoutLabel('home')).toBe('1루(홈)');
    expect(dugoutLabel('away')).toBe('3루(원정)');
  });

  it('일정 안내 문구 — 날짜 · 시간 · 태장 N구장 · 1루(홈)/3루(원정) · 상대 팀 (결과 없음)', () => {
    const game = {
      id: 'g1',
      date: '2027-03-13',
      time: '09:00',
      stadium: '태장2구장',
      home: 'WOLVES',
      away: '노블레스'
    };
    const homeMsg = buildScheduleNotification(game, 'WOLVES');
    expect(homeMsg.title).toBe('⚾ 이번 주말 WOLVES 경기 일정');
    expect(homeMsg.body).toBe('3월 13일 (토) 09:00 · 태장 2구장 · 1루(홈) vs 노블레스');
    expect(homeMsg.url).toContain('?view=schedule');

    const awayMsg = buildScheduleNotification(game, '노블레스');
    expect(awayMsg.body).toBe('3월 13일 (토) 09:00 · 태장 2구장 · 3루(원정) vs WOLVES');
    // 결과 알림 요소(점수·수훈·승리)는 문구에 전혀 없다
    expect(`${homeMsg.title} ${homeMsg.body}`).not.toMatch(/수훈|승리|점수|종료/);
  });

  it('날짜 표기 — 요일 포함', () => {
    expect(formatNoticeDate('2027-03-13')).toBe('3월 13일 (토)');
    expect(formatNoticeDate('2027-03-14')).toBe('3월 14일 (일)');
  });

  it('로컬 플래그만 있고 권한·설정이 빠지면 켜짐으로 표시하지 않는다', () => {
    expect(resolvePushSetup({ ...BASE, permission: 'default', enabledFlag: true }).enabled).toBe(false);
    expect(resolvePushSetup({ ...BASE, vapidKey: '', permission: 'granted', enabledFlag: true }).enabled).toBe(false);
    expect(resolvePushSetup({ ...BASE, iosNeedsInstall: true, permission: 'granted', enabledFlag: true }).enabled).toBe(false);
  });

  it('브라우저 환경이 없는 테스트(Node)에서도 예외 없이 미지원 상태로 폴백한다', async () => {
    const state = getPushSetupState();
    expect(state.supported).toBe(false);
    expect(state.canEnable).toBe(false);
    expect(state.noticeKind === 'unsupported' || state.noticeKind === 'ios-install').toBe(true);
    const result = await subscribeTeamPush(['3085']);
    expect(result.ok).toBe(false);
    expect(result.reason === 'unsupported' || result.reason === 'ios-install').toBe(true);
  });

  it('urlBase64ToUint8Array — base64url 공개키를 바이트 배열로 변환한다', () => {
    expect([...urlBase64ToUint8Array('AQID')]).toEqual([1, 2, 3]);
    expect([...urlBase64ToUint8Array('-_8')]).toEqual([251, 255]);
  });

  it('isAndroidDevice — 안드로이드만 true · iOS·데스크톱·빈 문자열은 false', () => {
    expect(isAndroidDevice('Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 Chrome/130.0')).toBe(true);
    expect(isAndroidDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15')).toBe(false);
    expect(isAndroidDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe(false);
    expect(isAndroidDevice('')).toBe(false);
  });

  it('sendLocalTestPushNotification — 브라우저 없는 환경(Node)에서도 예외 없이 안전하게 실패 안내', async () => {
    const res = await sendLocalTestPushNotification();
    expect(res.ok).toBe(false);
    expect(res.message.length).toBeGreaterThan(0);
  });
});

// ── all_team_ids(★ 내 팀 전체 ON+OFF) 전송 · 구 SQL(4인자) 404 폴백 ──────────
describe('webPush — p_team_ids(알림 ON만) vs p_all_team_ids(ON+OFF 전체) · 구 SQL 404 폴백', () => {
  const FAKE_SUB = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
      keys: { p256dh: 'p256dh-key', auth: 'auth-key' }
    })
  } as unknown as PushSubscription;

  function fakeResponse(status: number, bodyText = ''): Response {
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => bodyText,
      json: async () => {
        try {
          return JSON.parse(bodyText);
        } catch {
          return null;
        }
      }
    } as unknown as Response;
  }

  function stubExistingSubscription(): void {
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: async () => ({ pushManager: { getSubscription: async () => FAKE_SUB } })
      }
    });
    vi.stubEnv('VITE_SUPABASE_URL', 'https://abc.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key');
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('buildPushUpsertPayload — p_team_ids 엔 알림 ON 팀만 · p_all_team_ids 엔 ON+OFF 전체(최대 2 · 중복 제거)', () => {
    // 북원(WOLVES 3085) ON + 영서(원주다저스 37461) OFF
    const payload = buildPushUpsertPayload(FAKE_SUB, [' 3085 ', '3085'], ['3085', '37461', '37461', '99999']);
    expect(payload.p_endpoint).toBe('https://fcm.googleapis.com/fcm/send/abc123');
    expect(payload.p_p256dh).toBe('p256dh-key');
    expect(payload.p_auth).toBe('auth-key');
    expect(payload.p_team_ids).toEqual(['3085']);
    expect(payload.p_all_team_ids).toEqual(['3085', '37461']);

    // 둘 다 ON → team_ids = all_team_ids = 2팀
    const both = buildPushUpsertPayload(FAKE_SUB, ['3085', '37461'], ['37461', '3085']);
    expect(both.p_team_ids).toEqual(['3085', '37461']);
    expect(both.p_all_team_ids).toEqual(['3085', '37461']);
  });

  it('allTeamIds 생략(구 호출부) → ON 팀을 그대로 전체로 본다 · ON 팀은 어떤 경우에도 all 에 포함', () => {
    expect(buildPushUpsertPayload(FAKE_SUB, ['3085']).p_all_team_ids).toEqual(['3085']);
    expect(buildPushUpsertPayload(FAKE_SUB, ['3085'], []).p_all_team_ids).toEqual(['3085']);
    // ON 팀이 allTeamIds 에 빠져 있어도 합쳐서 들어간다
    expect(buildPushUpsertPayload(FAKE_SUB, ['3085'], ['37461']).p_all_team_ids).toEqual(['3085', '37461']);
  });

  it('normalizePushTeamIds — 공백·빈 값·중복 제거 · 최대 2개', () => {
    expect(normalizePushTeamIds([' 3085 ', '', '  ', '3085', '37461', '99999'])).toEqual(['3085', '37461']);
    expect(normalizePushTeamIds(null)).toEqual([]);
    expect(normalizePushTeamIds(undefined)).toEqual([]);
  });

  it('isMissingUpsertOverload — 404 · PGRST202 만 true (500·다른 400 은 false)', () => {
    expect(isMissingUpsertOverload(404, '')).toBe(true);
    expect(isMissingUpsertOverload(400, '{"code":"PGRST202","message":"Could not find the function"}')).toBe(true);
    expect(isMissingUpsertOverload(500, 'oops')).toBe(false);
    expect(isMissingUpsertOverload(400, '{"code":"TOO_MANY_TEAMS"}')).toBe(false);
    expect(isMissingUpsertOverload(200, '')).toBe(false);
  });

  it('updatePushTeams — 새 SQL: p_team_ids(ON만) + p_all_team_ids(ON+OFF 전체)를 함께 보낸다', async () => {
    stubExistingSubscription();
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
        return fakeResponse(204);
      })
    );
    const ok = await updatePushTeams(['3085'], ['3085', '37461']);
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://abc.supabase.co/rest/v1/rpc/push_sub_upsert');
    expect(calls[0].body.p_team_ids).toEqual(['3085']);
    expect(calls[0].body.p_all_team_ids).toEqual(['3085', '37461']);
  });

  it('updatePushTeams — 구 SQL(4인자) 환경: PGRST202/404 → 5인자(p_all_team_ids) → 4인자 레거시로 1회씩 안전 폴백', async () => {
    stubExistingSubscription();
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        bodies.push(body);
        if ('p_all_team_ids' in body) {
          return fakeResponse(404, '{"code":"PGRST202","message":"Could not find the function public.push_sub_upsert(p_all_team_ids, p_auth, p_endpoint, p_p256dh, p_team_ids)"}');
        }
        return fakeResponse(204);
      })
    );
    const ok = await updatePushTeams(['3085'], ['3085', '37461']);
    expect(ok).toBe(true);
    expect(bodies).toHaveLength(3);
    expect(bodies[0].p_team_ids).toEqual(['3085']);
    expect(bodies[0].p_all_team_ids).toEqual(['3085', '37461']);
    expect('p_player_labels' in bodies[0]).toBe(true);
    expect('p_player_labels' in bodies[1]).toBe(false);
    expect(bodies[1].p_all_team_ids).toEqual(['3085', '37461']);
    expect('p_all_team_ids' in bodies[2]).toBe(false);
    expect(bodies[2].p_team_ids).toEqual(['3085']);
  });

  it('updatePushTeams — 6인자(p_player_labels) 만 없는 5인자 SQL 환경: 6인자 404 → p_player_labels 만 빼고 5인자 1회 재시도', async () => {
    stubExistingSubscription();
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        bodies.push(body);
        if ('p_player_labels' in body) {
          return fakeResponse(404, '{"code":"PGRST202","message":"Could not find the function public.push_sub_upsert(p_all_team_ids, p_auth, p_endpoint, p_p256dh, p_player_labels, p_team_ids)"}');
        }
        return fakeResponse(204);
      })
    );
    const ok = await updatePushTeams(['3085'], ['3085', '37461'], { '3085': '#17 원영식' });
    expect(ok).toBe(true);
    expect(bodies).toHaveLength(2);
    expect(bodies[0].p_player_labels).toEqual({ '3085': '#17 원영식' });
    expect('p_player_labels' in bodies[1]).toBe(false);
    expect(bodies[1].p_all_team_ids).toEqual(['3085', '37461']);
  });

  it('updatePushTeams — 404 가 아닌 오류(500 등)는 재시도 없이 실패(false)', async () => {
    stubExistingSubscription();
    const fetchSpy = vi.fn(async () => fakeResponse(500, 'oops'));
    vi.stubGlobal('fetch', fetchSpy);
    const ok = await updatePushTeams(['3085'], ['3085', '37461'], { '3085': '#17 원영식' });
    expect(ok).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

// ── p_player_labels(로스터에서 고른 내 이름) — `WOLVES(ON) > #17 원영식` ──────
describe('webPush — p_player_labels(팀 ID → 내 이름 라벨) 전송 · 길이/개수 제한 · 6→5→4인자 폴백', () => {
  const FAKE_SUB = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
      keys: { p256dh: 'p256dh-key', auth: 'auth-key' }
    })
  } as unknown as PushSubscription;

  function fakeResponse(status: number, bodyText = ''): Response {
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => bodyText,
      json: async () => {
        try {
          return JSON.parse(bodyText);
        } catch {
          return null;
        }
      }
    } as unknown as Response;
  }

  function stubExistingSubscription(): void {
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: async () => ({ pushManager: { getSubscription: async () => FAKE_SUB } })
      }
    });
    vi.stubEnv('VITE_SUPABASE_URL', 'https://abc.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key');
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('normalizePlayerLabels — 공백·제어문자 정리 · 40자 제한 · 최대 2팀 · 빈 값·비문자 버림', () => {
    expect(normalizePlayerLabels(null)).toEqual({});
    expect(normalizePlayerLabels(undefined)).toEqual({});
    expect(normalizePlayerLabels([] as unknown as Record<string, string>)).toEqual({});
    expect(normalizePlayerLabels({ ' 3085 ': '  #17\n\t원영식  ' })).toEqual({ '3085': '#17 원영식' });
    // 40자 제한
    const long = normalizePlayerLabels({ '3085': '가'.repeat(60) });
    expect(long['3085']).toHaveLength(PUSH_PLAYER_LABEL_MAX_LEN);
    expect(long['3085']).toBe('가'.repeat(40));
    // 최대 2팀
    expect(normalizePlayerLabels({ '3085': 'A', '37461': 'B', '39005': 'C' })).toEqual({ '3085': 'A', '37461': 'B' });
    // 빈 값 · 비허용 팀 키 · 비문자 값은 버린다
    expect(normalizePlayerLabels({ '3085': '   ', '37461': '홍길동' }, ['3085', '37461'])).toEqual({ '37461': '홍길동' });
    expect(normalizePlayerLabels({ '99999': '외부팀', '3085': '원영식' }, ['3085'])).toEqual({ '3085': '원영식' });
    expect(normalizePlayerLabels({ '3085': { evil: 1 } as unknown as string })).toEqual({});
  });

  it('buildPushUpsertPayload — p_player_labels 는 등록 팀(p_all_team_ids) 키만 · 이름 미선택이면 {}', () => {
    const payload = buildPushUpsertPayload(FAKE_SUB, ['3085'], ['3085', '37461'], {
      '3085': '#17 원영식',
      '37461': '#9 박선수',
      '39005': '무시되는 팀'
    });
    expect(payload.p_team_ids).toEqual(['3085']);
    expect(payload.p_all_team_ids).toEqual(['3085', '37461']);
    expect(payload.p_player_labels).toEqual({ '3085': '#17 원영식', '37461': '#9 박선수' });

    // 팀만 고르고 이름을 안 고르면(키 생략) → 텔레그램엔 `미선택`
    expect(buildPushUpsertPayload(FAKE_SUB, ['3085'], ['3085', '37461']).p_player_labels).toEqual({});
    expect(buildPushUpsertPayload(FAKE_SUB, ['3085'], ['3085', '37461'], {}).p_player_labels).toEqual({});
  });

  it('updatePushTeams — 6인자 SQL: p_team_ids · p_all_team_ids · p_player_labels 를 한 번에 보낸다', async () => {
    stubExistingSubscription();
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
        return fakeResponse(204);
      })
    );
    const ok = await updatePushTeams(['3085'], ['3085', '37461'], { '3085': '#17 원영식' });
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://abc.supabase.co/rest/v1/rpc/push_sub_upsert');
    expect(calls[0].body.p_team_ids).toEqual(['3085']);
    expect(calls[0].body.p_all_team_ids).toEqual(['3085', '37461']);
    expect(calls[0].body.p_player_labels).toEqual({ '3085': '#17 원영식' });
  });

  it('updatePushTeams — 6인자 → 5인자 → 4인자 순서로 정확히 한 번씩 폴백한다(모두 PGRST202 일 때)', async () => {
    stubExistingSubscription();
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        bodies.push(body);
        if (bodies.length < 3) return fakeResponse(404, '{"code":"PGRST202","message":"Could not find the function"}');
        return fakeResponse(204);
      })
    );
    const ok = await updatePushTeams(['3085'], ['3085', '37461'], { '3085': '#17 원영식' });
    expect(ok).toBe(true);
    expect(bodies).toHaveLength(3);
    expect(Object.keys(bodies[0]).sort()).toEqual(
      ['p_all_team_ids', 'p_auth', 'p_endpoint', 'p_p256dh', 'p_player_labels', 'p_team_ids'].sort()
    );
    expect(Object.keys(bodies[1]).sort()).toEqual(
      ['p_all_team_ids', 'p_auth', 'p_endpoint', 'p_p256dh', 'p_team_ids'].sort()
    );
    expect(Object.keys(bodies[2]).sort()).toEqual(['p_auth', 'p_endpoint', 'p_p256dh', 'p_team_ids'].sort());
  });

  it('subscribeTeamPush — 4인자 레거시 환경에서도 p_player_labels → 5인자 → 4인자 폴백으로 저장에 성공한다', async () => {
    vi.stubGlobal('navigator', {
      serviceWorker: {
        register: async () => ({
          pushManager: { getSubscription: async () => FAKE_SUB }
        }),
        ready: Promise.resolve({})
      }
    });
    vi.stubGlobal('window', { PushManager: function PushManager() {} });
    vi.stubGlobal('Notification', { permission: 'granted', requestPermission: async () => 'granted' });
    vi.stubEnv('VITE_SUPABASE_URL', 'https://abc.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key');
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U');
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        bodies.push(body);
        if ('p_player_labels' in body || 'p_all_team_ids' in body) {
          return fakeResponse(404, '{"code":"PGRST202","message":"Could not find the function"}');
        }
        return fakeResponse(204);
      })
    );
    const res = await subscribeTeamPush(['3085'], ['3085', '37461'], { '3085': '#17 원영식' });
    expect(res.ok).toBe(true);
    expect(res.saved).toBe(true);
    expect(bodies).toHaveLength(3);
    expect(bodies[0].p_player_labels).toEqual({ '3085': '#17 원영식' });
    expect('p_player_labels' in bodies[1]).toBe(false);
    expect('p_all_team_ids' in bodies[2]).toBe(false);
  });
});

