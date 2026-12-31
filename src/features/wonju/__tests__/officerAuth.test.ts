import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import OfficerApplyModal from '../components/OfficerApplyModal';
import { normalizeEmblemManifest } from '../schedule';
import {
  KAKAO_SESSION_STORAGE_KEY,
  OFFICER_ADMIN_DECISIONS,
  OFFICER_ADMIN_EMPTY,
  OFFICER_ADMIN_SECTION_TITLE,
  OFFICER_ALREADY_APPROVED_MESSAGE,
  OFFICER_APPLICATIONS_TABLE,
  OFFICER_APPLY_GUIDE,
  OFFICER_APPLY_LOGIN_NOTE,
  OFFICER_APPLY_QUERY_KEY,
  OFFICER_APPLY_QUERY_VALUE,
  OFFICER_APPLY_SUBMIT_LABEL,
  OFFICER_APPLY_TITLE,
  OFFICER_AUTO_REFRESH_COOLDOWN_MS,
  OFFICER_DELETE_ERROR_MESSAGE,
  OFFICER_DELETE_SUCCESS_MESSAGE,
  OFFICER_DUPLICATE_MESSAGE,
  OFFICER_HOME_QUIET_LINK,
  OFFICER_INVALID_INPUT_MESSAGE,
  OFFICER_KAKAO_LOGIN_LABEL,
  OFFICER_LOGIN_EXPIRED_MESSAGE,
  OFFICER_LOGIN_REQUIRED_MESSAGE,
  OFFICER_LOGOUT_LABEL,
  OFFICER_MODAL_LINK,
  OFFICER_NETWORK_MESSAGE,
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
  OFFICER_PUSH_STATE_TEXT,
  OFFICER_PUSH_UNSUPPORTED_MESSAGE,
  OFFICER_REAPPLY_GUIDE_MESSAGE,
  OFFICER_REDIRECT_PATH,
  OFFICER_ROLES,
  OFFICER_ROLE_LABELS,
  OFFICER_SESSION_EVENT,
  OFFICER_STATE_CACHE_KEY,
  OFFICER_STATUS_LABELS,
  OFFICER_SUBMIT_ERROR_MESSAGE,
  OFFICER_APPLICATION_STATUSES,
  OfficerAuthError,
  addOfficerTeamToMyTeams,
  buildKakaoLoginUrl,
  canOfferOfficerPush,
  clearKakaoSession,
  clearOfficerStateCache,
  consumeKakaoCallback,
  decideApplicationAdmin,
  deleteOfficerApplication,
  ensureFreshKakaoSession,
  fetchAllApplicationsAdmin,
  fetchKakaoUser,
  fetchMyApplications,
  findApprovedOfficer,
  formatAdminApplicationLine,
  getOfficerPushState,
  isAuthCallbackHash,
  isOfficerAdminDecision,
  isOfficerApplicationStatus,
  isOfficerRole,
  loadCachedOfficerApplications,
  loadKakaoSession,
  loadOfficerStateCache,
  normalizeOfficerApplication,
  normalizePushSubscription,
  officerBadgeText,
  officerMyTeamAutoAddedNote,
  officerStatusText,
  parseApplyParam,
  parseAuthHash,
  pickOfficerDefaultMyTeam,
  readCurrentPushSubscription,
  resolveOfficerInitialTeam,
  resolveOfficerTeamId,
  saveKakaoSession,
  saveOfficerStateCache,
  sortApplicationsForAdmin,
  submitOfficerApplication,
  type KakaoSession,
  type OfficerApplication
} from '../officerAuth';
import { MY_TEAMS_KEY, getMyTeams, setMyTeams, type MyTeam } from '../myTeams';

// ── 공통 헬퍼 ────────────────────────────────────────────────────────────────

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  } as unknown as Response;
}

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

function makeSession(over: Partial<KakaoSession> = {}): KakaoSession {
  return {
    accessToken: 'kakao-access-token',
    refreshToken: 'kakao-refresh-token',
    expiresAt: Date.now() + 3600 * 1000,
    userId: '11111111-2222-3333-4444-555555555555',
    email: 'fan@example.com',
    nickname: '야구팬',
    ...over
  };
}

function rowFrom(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    user_id: '11111111-2222-3333-4444-555555555555',
    team_id: '3085',
    team_name: 'WOLVES',
    role: 'manager',
    applicant_name: '원영식',
    kakao_nickname: '야구팬',
    kakao_email: 'fan@example.com',
    official_match: false,
    status: 'pending',
    created_at: '2026-12-29T08:00:00.000Z',
    decided_at: null,
    ...over
  };
}

function appFrom(over: Partial<OfficerApplication> = {}): OfficerApplication {
  const base = normalizeOfficerApplication(rowFrom());
  if (!base) throw new Error('row fixture broken');
  return { ...base, ...over };
}

// ── 1) 카카오 로그인 URL ──────────────────────────────────────────────────────

describe('buildKakaoLoginUrl — 카카오 OAuth 로그인 URL', () => {
  it('Supabase authorize · provider=kakao · redirect_to=origin + /?apply=officer (URL 인코딩) · scopes=profile_nickname,profile_image', () => {
    const url = buildKakaoLoginUrl({
      origin: 'https://wonju-gg.github.io',
      supabaseUrl: 'https://abc.supabase.co/'
    });
    expect(url).toBe(
      'https://abc.supabase.co/auth/v1/authorize?provider=kakao&redirect_to=' +
        encodeURIComponent('https://wonju-gg.github.io/?apply=officer') +
        '&scopes=profile_nickname,profile_image'
    );
    expect(url).toContain('provider=kakao');
    expect(url).toContain('redirect_to=https%3A%2F%2Fwonju-gg.github.io%2F%3Fapply%3Dofficer');
    expect(url).toContain('&scopes=profile_nickname,profile_image');
    expect(url).toContain(encodeURIComponent('https://wonju-gg.github.io/?apply=officer') + '&scopes=profile_nickname,profile_image');
    expect(url.endsWith('&scopes=profile_nickname,profile_image')).toBe(true);
    // 카카오 개인 개발자 앱에서 account_email 이 권한 없음 → 이메일 scope 를 요청하지 않는다 (KOE205 방지)
    expect(url).not.toContain('account_email');
  });

  it('origin 끝 슬래시 · supabaseUrl 끝 슬래시를 정리한다', () => {
    const url = buildKakaoLoginUrl({
      origin: 'https://wonju-gg.github.io/',
      supabaseUrl: 'https://abc.supabase.co///'
    });
    expect(url.startsWith('https://abc.supabase.co/auth/v1/authorize?provider=kakao&redirect_to=')).toBe(
      true
    );
    expect(url).toContain(encodeURIComponent('https://wonju-gg.github.io/?apply=officer'));
    expect(url).toContain('&scopes=profile_nickname,profile_image');
    expect(url).not.toContain('//auth');
  });

  it('redirectTo 를 직접 넘기면 그 주소로 콜백한다 · 기본 경로는 /?apply=officer', () => {
    expect(OFFICER_REDIRECT_PATH).toBe('/?apply=officer');
    const custom = buildKakaoLoginUrl({
      origin: 'https://example.com',
      supabaseUrl: 'https://abc.supabase.co',
      redirectTo: 'https://example.com/?apply=officer&x=1'
    });
    expect(custom).toContain(encodeURIComponent('https://example.com/?apply=officer&x=1'));
    expect(custom).toContain('&scopes=profile_nickname,profile_image');
    // 옵션 없이도 예외 없이 provider=kakao · scopes 가 포함된다
    expect(buildKakaoLoginUrl()).toContain('provider=kakao');
    expect(buildKakaoLoginUrl()).toContain('scopes=profile_nickname,profile_image');
  });
});

// ── 2) 콜백 해시 파싱 ─────────────────────────────────────────────────────────

describe('parseAuthHash — #access_token=… 콜백 해시 파싱', () => {
  it('#access_token · refresh_token · expires_in 을 꺼낸다', () => {
    const parsed = parseAuthHash(
      '#access_token=AAA&refresh_token=BBB&expires_in=3600&token_type=bearer&type=bearer'
    );
    expect(parsed).toEqual({
      accessToken: 'AAA',
      refreshToken: 'BBB',
      expiresIn: 3600,
      tokenType: 'bearer',
      type: 'bearer'
    });
  });

  it('# 없이 · ? 로 시작해도 파싱 · expires_in 이 없거나 이상하면 3600초', () => {
    const noHash = parseAuthHash('access_token=AAA&refresh_token=BBB');
    expect(noHash?.accessToken).toBe('AAA');
    expect(noHash?.expiresIn).toBe(3600);
    const badExp = parseAuthHash('#access_token=AAA&expires_in=abc');
    expect(badExp?.expiresIn).toBe(3600);
    const question = parseAuthHash('?access_token=CCC&expires_in=120');
    expect(question?.expiresIn).toBe(120);
  });

  it('토큰이 없거나 빈 값·오류 해시는 null', () => {
    expect(parseAuthHash('')).toBeNull();
    expect(parseAuthHash(null)).toBeNull();
    expect(parseAuthHash(undefined)).toBeNull();
    expect(parseAuthHash('#refresh_token=BBB')).toBeNull();
    expect(parseAuthHash('#access_token=')).toBeNull();
    expect(parseAuthHash('#error=access_denied&error_description=nope')).toBeNull();
  });

  it('isAuthCallbackHash — 토큰·오류 해시만 true (일반 앵커 #top 은 false)', () => {
    expect(isAuthCallbackHash('#access_token=AAA')).toBe(true);
    expect(isAuthCallbackHash('#error=access_denied')).toBe(true);
    expect(isAuthCallbackHash('access_token=AAA')).toBe(true);
    expect(isAuthCallbackHash('#top')).toBe(false);
    expect(isAuthCallbackHash('')).toBe(false);
    expect(isAuthCallbackHash(null)).toBe(false);
  });
});

// ── 3) 세션 저장/복원(wgg_kakao_session_v1) ──────────────────────────────────

describe('wgg_kakao_session_v1 — 카카오 세션 저장/복원/삭제', () => {
  it('저장 → 복원 라운드트립 · 저장 키는 wgg_kakao_session_v1', () => {
    expect(KAKAO_SESSION_STORAGE_KEY).toBe('wgg_kakao_session_v1');
    const store = new MemoryStorage();
    const session = makeSession();
    expect(saveKakaoSession(session, store)).toBe(true);
    expect(store.getItem(KAKAO_SESSION_STORAGE_KEY)).toBeTruthy();
    expect(JSON.parse(store.getItem(KAKAO_SESSION_STORAGE_KEY) as string).accessToken).toBe(
      'kakao-access-token'
    );
    expect(loadKakaoSession(store)).toEqual(session);
    clearKakaoSession(store);
    expect(loadKakaoSession(store)).toBeNull();
  });

  it('만료됨 + refresh_token 없음 → null · refresh_token 있으면 복원 · 깨진 값은 null', () => {
    const store = new MemoryStorage();
    const expired = makeSession({ expiresAt: Date.now() - 1000, refreshToken: '' });
    saveKakaoSession(expired, store);
    expect(loadKakaoSession(store)).toBeNull();

    const expiredWithRefresh = makeSession({ expiresAt: Date.now() - 1000 });
    saveKakaoSession(expiredWithRefresh, store);
    expect(loadKakaoSession(store)?.refreshToken).toBe('kakao-refresh-token');

    store.setItem(KAKAO_SESSION_STORAGE_KEY, '{broken');
    expect(loadKakaoSession(store)).toBeNull();
    store.setItem(KAKAO_SESSION_STORAGE_KEY, JSON.stringify({ accessToken: 'x' }));
    expect(loadKakaoSession(store)).toBeNull();
    store.setItem(KAKAO_SESSION_STORAGE_KEY, '[]');
    expect(loadKakaoSession(store)).toBeNull();
  });

  it('저장소가 막혀도 예외 없음 · 빈 세션은 저장하지 않는다', () => {
    const blocked = new ThrowingStorage();
    expect(() => saveKakaoSession(makeSession(), blocked)).not.toThrow();
    expect(saveKakaoSession(makeSession(), blocked)).toBe(false);
    expect(loadKakaoSession(blocked)).toBeNull();
    expect(() => clearKakaoSession(blocked)).not.toThrow();

    const store = new MemoryStorage();
    expect(saveKakaoSession(makeSession({ accessToken: '' }), store)).toBe(false);
    expect(saveKakaoSession(makeSession({ userId: '' }), store)).toBe(false);
  });

  it('커스텀 이벤트 이름 — wgg:officer-changed', () => {
    expect(OFFICER_SESSION_EVENT).toBe('wgg:officer-changed');
  });
});

// ── 4) /auth/v1/user · 콜백 소비 ─────────────────────────────────────────────

describe('fetchKakaoUser · consumeKakaoCallback — user.id · email · nickname', () => {
  it('GET /auth/v1/user · Bearer 토큰 · apikey · user_metadata.name 우선', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({
        id: '11111111-2222-3333-4444-555555555555',
        email: 'fan@example.com',
        user_metadata: { name: '영식', nickname: '닉네임' }
      });
    });
    const user = await fetchKakaoUser('AAA', {
      baseUrl: 'https://abc.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    expect(user).toEqual({
      id: '11111111-2222-3333-4444-555555555555',
      email: 'fan@example.com',
      nickname: '영식'
    });
    expect(calls[0].url).toBe('https://abc.supabase.co/auth/v1/user');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer AAA');
    expect(headers.apikey).toBe('anon-key');
  });

  it('name 이 없으면 nickname · 이메일 없으면 빈 문자열 · 실패는 null', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ id: 'u1', user_metadata: { nickname: '닉' } })
    );
    const user = await fetchKakaoUser('AAA', {
      baseUrl: 'https://abc.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    expect(user).toEqual({ id: 'u1', email: '', nickname: '닉' });

    const unauthorized = vi.fn(async () => jsonResponse({}, 401));
    await expect(
      fetchKakaoUser('bad', {
        baseUrl: 'https://abc.supabase.co',
        fetchImpl: unauthorized as unknown as typeof fetch
      })
    ).resolves.toBeNull();

    const rejecting = vi.fn(async () => {
      throw new Error('offline');
    });
    await expect(
      fetchKakaoUser('AAA', {
        baseUrl: 'https://abc.supabase.co',
        fetchImpl: rejecting as unknown as typeof fetch
      })
    ).resolves.toBeNull();
    await expect(fetchKakaoUser('', {})).resolves.toBeNull();
  });

  it('consumeKakaoCallback — 해시 → /auth/v1/user 조회 → wgg_kakao_session_v1 저장', async () => {
    const store = new MemoryStorage();
    const fetchImpl = vi.fn(async (url: string) => {
      expect(String(url)).toBe('https://abc.supabase.co/auth/v1/user');
      return jsonResponse({
        id: '11111111-2222-3333-4444-555555555555',
        email: 'fan@example.com',
        user_metadata: { name: '영식' }
      });
    });
    const session = await consumeKakaoCallback(
      '#access_token=AAA&refresh_token=BBB&expires_in=3600&token_type=bearer&type=bearer',
      {
        storage: store,
        baseUrl: 'https://abc.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        now: 1_000_000
      }
    );
    expect(session).toEqual({
      accessToken: 'AAA',
      refreshToken: 'BBB',
      expiresAt: 1_000_000 + 3600 * 1000,
      userId: '11111111-2222-3333-4444-555555555555',
      email: 'fan@example.com',
      nickname: '영식'
    });
    expect(loadKakaoSession(store, 1_000_000)).toEqual(session);
  });

  it('consumeKakaoCallback — 토큰 없음/오류/조회 실패는 null · 해시가 아니면 fetch 0회', async () => {
    const store = new MemoryStorage();
    const fetchImpl = vi.fn(async () => jsonResponse({}));
    await expect(
      consumeKakaoCallback('#error=access_denied&error_description=denied', {
        storage: store,
        fetchImpl: fetchImpl as unknown as typeof fetch
      })
    ).resolves.toBeNull();
    await expect(consumeKakaoCallback('#top', { storage: store })).resolves.toBeNull();
    await expect(consumeKakaoCallback('', { storage: store })).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(0);
    expect(loadKakaoSession(store)).toBeNull();

    // /auth/v1/user 가 401 → 저장하지 않고 null
    const badUser = vi.fn(async () => jsonResponse({}, 401));
    await expect(
      consumeKakaoCallback('#access_token=AAA&refresh_token=BBB&expires_in=3600', {
        storage: store,
        baseUrl: 'https://abc.supabase.co',
        fetchImpl: badUser as unknown as typeof fetch
      })
    ).resolves.toBeNull();
    expect(loadKakaoSession(store)).toBeNull();
  });

  it('소스 가드 — 해시 토큰은 history.replaceState + normalizePathname 으로 주소창에서 제거', () => {
    const src = readFileSync('src/features/wonju/officerAuth.ts', 'utf8');
    expect(src).toContain('window.history.replaceState(null, \'\', `${pathname}${search}`)');
    expect(src).toContain('normalizePathname(window.location.pathname)');
    expect(src).toContain('isAuthCallbackHash(hash)');
    expect(src).toContain('stripAuthCallbackHash()');
    // 비밀값 하드코딩 0
    expect(src).not.toContain('hopedad');
    expect(src).not.toContain('service_role_key');
    expect(src).not.toContain('eyJ');
  });
});

// ── 5) 세션 갱신(ensureFreshKakaoSession) ────────────────────────────────────

describe('ensureFreshKakaoSession — 만료 임박 시 refresh_token 으로 한 번 갱신', () => {
  it('여유 있으면 네트워크 요청 0 · 그대로 돌려준다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}));
    const session = makeSession({ expiresAt: Date.now() + 10 * 60 * 1000 });
    const out = await ensureFreshKakaoSession(session, {
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    expect(out).toBe(session);
    expect(fetchImpl).toHaveBeenCalledTimes(0);
  });

  it('만료가 가까우면 POST /auth/v1/token?grant_type=refresh_token → 새 토큰 저장', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ access_token: 'NEW_ACCESS', refresh_token: 'NEW_REFRESH', expires_in: 3600 });
    });
    const expired = makeSession({ expiresAt: 1000 });
    const out = await ensureFreshKakaoSession(expired, {
      baseUrl: 'https://abc.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: 2000
    });
    expect(calls[0].url).toBe('https://abc.supabase.co/auth/v1/token?grant_type=refresh_token');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ refresh_token: 'kakao-refresh-token' });
    expect(out?.accessToken).toBe('NEW_ACCESS');
    expect(out?.refreshToken).toBe('NEW_REFRESH');
    expect(out?.expiresAt).toBe(2000 + 3600 * 1000);
    expect(out?.userId).toBe(expired.userId);
  });

  it('refresh_token 이 없거나 갱신 실패면 null (예외 0)', async () => {
    const noRefresh = makeSession({ expiresAt: 1000, refreshToken: '' });
    await expect(ensureFreshKakaoSession(noRefresh, { now: 2000 })).resolves.toBeNull();

    const failing = vi.fn(async () => jsonResponse({}, 400));
    const out = await ensureFreshKakaoSession(makeSession({ expiresAt: 1000 }), {
      baseUrl: 'https://abc.supabase.co',
      fetchImpl: failing as unknown as typeof fetch,
      now: 2000
    });
    expect(out).toBeNull();
    await expect(ensureFreshKakaoSession(null, {})).resolves.toBeNull();
  });
});

// ── 6) 권한 신청하기(INSERT) ─────────────────────────────────────────────────

describe('submitOfficerApplication — POST /rest/v1/officer_applications', () => {
  it('성공 — body(user_id·team_id·team_name·role·applicant_name·kakao_nickname·kakao_email·status pending) · Bearer · apikey', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse([rowFrom({ id: 'new-app-id-0001' })], 201);
    });
    const session = makeSession();
    const res = await submitOfficerApplication(
      session,
      { teamId: '3085', teamName: 'WOLVES', role: 'manager', applicantName: '  원영식  ' },
      { baseUrl: 'https://abc.supabase.co', anonKey: 'anon-key', fetchImpl: fetchImpl as unknown as typeof fetch }
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.application?.id).toBe('new-app-id-0001');
      expect(res.application?.status).toBe('pending');
      expect(res.application?.teamName).toBe('WOLVES');
      expect(res.application?.role).toBe('manager');
    }
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://abc.supabase.co/rest/v1/${OFFICER_APPLICATIONS_TABLE}`);
    expect(calls[0].init.method).toBe('POST');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer kakao-access-token');
    expect(headers.apikey).toBe('anon-key');
    expect(headers.Prefer).toBe('return=representation');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      user_id: session.userId,
      team_id: '3085',
      team_name: 'WOLVES',
      role: 'manager',
      applicant_name: '원영식',
      kakao_nickname: '야구팬',
      kakao_email: 'fan@example.com',
      official_match: false,
      status: 'pending'
    });
  });

  it('중복 (user_id, team_id, role) — 409 또는 code 23505 → duplicate 안내', async () => {
    for (const status of [409, 400]) {
      const fetchImpl = vi.fn(async () =>
        jsonResponse({ code: '23505', message: 'duplicate key value violates unique constraint' }, status)
      );
      const res = await submitOfficerApplication(
        makeSession(),
        { teamId: '3085', teamName: 'WOLVES', role: 'manager', applicantName: '원영식' },
        { baseUrl: 'https://abc.supabase.co', fetchImpl: fetchImpl as unknown as typeof fetch }
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('duplicate');
        expect(res.status).toBe(409);
        expect(res.message).toBe(OFFICER_DUPLICATE_MESSAGE);
        expect(res.message).toContain('이미 같은 팀·직책으로 신청했어요');
      }
    }
  });

  it('401 → 로그인 만료 메시지 · 403 → 신청 실패 메시지 · 500 → 신청 실패 메시지 · 네트워크 오류', async () => {
    const cases: Array<[number, string]> = [
      [401, OFFICER_LOGIN_EXPIRED_MESSAGE],
      [403, OFFICER_SUBMIT_ERROR_MESSAGE],
      [500, OFFICER_SUBMIT_ERROR_MESSAGE]
    ];
    for (const [status, message] of cases) {
      const fetchImpl = vi.fn(async () => jsonResponse({ message: 'nope' }, status));
      const res = await submitOfficerApplication(
        makeSession(),
        { teamId: '3085', teamName: 'WOLVES', role: 'secretary', applicantName: '원영식' },
        { baseUrl: 'https://abc.supabase.co', fetchImpl: fetchImpl as unknown as typeof fetch }
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.message).toBe(message);
        expect(res.status).toBe(status);
      }
    }
    const rejecting = vi.fn(async () => {
      throw new Error('offline');
    });
    const offline = await submitOfficerApplication(
      makeSession(),
      { teamId: '3085', teamName: 'WOLVES', role: 'president', applicantName: '원영식' },
      { baseUrl: 'https://abc.supabase.co', fetchImpl: rejecting as unknown as typeof fetch }
    );
    expect(offline.ok).toBe(false);
    if (!offline.ok) {
      expect(offline.code).toBe('network');
      expect(offline.message).toBe(OFFICER_NETWORK_MESSAGE);
    }
  });

  it('세션 없음 → unauthorized · 입력 누락(팀·직책·이름) → invalid (fetch 0회)', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}));
    const noSession = await submitOfficerApplication(
      null,
      { teamId: '3085', teamName: 'WOLVES', role: 'manager', applicantName: '원영식' },
      { fetchImpl: fetchImpl as unknown as typeof fetch }
    );
    expect(noSession.ok).toBe(false);
    if (!noSession.ok) {
      expect(noSession.code).toBe('unauthorized');
      expect(noSession.message).toBe(OFFICER_LOGIN_REQUIRED_MESSAGE);
    }
    for (const input of [
      { teamId: '', teamName: 'WOLVES', role: 'manager' as const, applicantName: '원영식' },
      { teamId: '3085', teamName: 'WOLVES', role: '' as const, applicantName: '원영식' },
      { teamId: '3085', teamName: 'WOLVES', role: 'manager' as const, applicantName: '   ' }
    ]) {
      const res = await submitOfficerApplication(makeSession(), input, {
        fetchImpl: fetchImpl as unknown as typeof fetch
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('invalid');
        expect(res.message).toBe(OFFICER_INVALID_INPUT_MESSAGE);
      }
    }
    expect(fetchImpl).toHaveBeenCalledTimes(0);
  });
});

// ── 6-1) 반려·해제 상태 재신청 — 409 뒤 기존 행 확인 → DELETE → POST 재시도 ──

describe('submitOfficerApplication — 반려·해제 상태 재신청 (409 → DELETE → POST 재시도)', () => {
  const input = {
    teamId: '3085',
    teamName: 'WOLVES',
    role: 'manager' as const,
    applicantName: '원영식'
  };
  const opts = (fetchImpl: typeof fetch) => ({
    baseUrl: 'https://abc.supabase.co',
    anonKey: 'anon-key',
    fetchImpl
  });

  /** 가짜 officer_applications DB — unique(user_id,team_id,role) 409 · 본인 행 GET · id=eq DELETE */
  function makeOfficerDb(initialRows: Array<Record<string, unknown>>, over: { deleteStatus?: number } = {}) {
    const rows = initialRows.map((r) => ({ ...r }));
    const calls: Array<{ method: string; url: string; init: RequestInit }> = [];
    let posts = 0;
    const fetchImpl = vi.fn(async (url: string, init: RequestInit = {}) => {
      const u = String(url);
      const method = String(init?.method ?? 'GET').toUpperCase();
      calls.push({ method, url: u, init });
      const parsed = new URL(u);
      if (method === 'GET') {
        let out = [...rows];
        for (const key of ['id', 'user_id', 'team_id', 'role']) {
          const filter = parsed.searchParams.get(key);
          if (filter && filter.startsWith('eq.')) {
            out = out.filter((r) => String(r[key]) === filter.slice(3));
          }
        }
        return jsonResponse(out, 200);
      }
      if (method === 'POST') {
        const body = JSON.parse(String(init.body));
        const dup = rows.find(
          (r) => r.user_id === body.user_id && r.team_id === body.team_id && r.role === body.role
        );
        if (dup) {
          return jsonResponse({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409);
        }
        posts += 1;
        const created = {
          id: `new-pending-000${posts}`,
          ...body,
          created_at: '2026-12-29T10:00:00.000Z',
          decided_at: null
        };
        rows.push(created);
        return jsonResponse([created], 201);
      }
      if (method === 'DELETE') {
        if (over.deleteStatus && over.deleteStatus >= 400) {
          return jsonResponse({ message: 'denied' }, over.deleteStatus);
        }
        const filter = parsed.searchParams.get('id');
        if (filter && filter.startsWith('eq.')) {
          const idx = rows.findIndex((r) => String(r.id) === filter.slice(3));
          if (idx >= 0) rows.splice(idx, 1);
        }
        return jsonResponse(null, 204);
      }
      return jsonResponse({}, 500);
    });
    return { rows, calls, fetchImpl: fetchImpl as unknown as typeof fetch };
  }

  it('409 + 기존 rejected → GET 기존 행 확인 → DELETE id=eq.{id} → POST 재시도 성공(새 pending · push_subscription 유지)', async () => {
    const session = makeSession();
    const push = { endpoint: 'https://fcm.googleapis.com/fcm/send/reapply-1', keys: { p256dh: 'p', auth: 'a' } };
    const db = makeOfficerDb([rowFrom({ id: 'old-rejected-0001', status: 'rejected' })]);
    const res = await submitOfficerApplication(session, { ...input, pushSubscription: push }, opts(db.fetchImpl));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.application?.id).toBe('new-pending-0001');
      expect(res.application?.status).toBe('pending');
      expect(res.application?.teamId).toBe('3085');
      expect(res.application?.role).toBe('manager');
    }
    expect(db.calls.map((c) => c.method)).toEqual(['POST', 'GET', 'DELETE', 'POST']);
    // 1) 첫 POST → 409 unique
    expect(db.calls[0].url).toBe(`https://abc.supabase.co/rest/v1/${OFFICER_APPLICATIONS_TABLE}`);
    // 2) 기존 행 확인 GET — select=id,status · user_id · team_id · role 필터
    const getUrl = db.calls[1].url;
    expect(getUrl).toContain('/rest/v1/officer_applications?select=id,status');
    expect(getUrl).toContain(`user_id=eq.${session.userId}`);
    expect(getUrl).toContain('team_id=eq.3085');
    expect(getUrl).toContain('role=eq.manager');
    const getHeaders = db.calls[1].init.headers as Record<string, string>;
    expect(getHeaders.Authorization).toBe('Bearer kakao-access-token');
    expect(getHeaders.apikey).toBe('anon-key');
    // 3) DELETE id=eq.{existing.id}
    expect(db.calls[2].url).toBe(
      'https://abc.supabase.co/rest/v1/officer_applications?id=eq.old-rejected-0001'
    );
    const delHeaders = db.calls[2].init.headers as Record<string, string>;
    expect(delHeaders.Authorization).toBe('Bearer kakao-access-token');
    expect(delHeaders.apikey).toBe('anon-key');
    // 4) POST 재시도 — 본문 동일(status pending · push_subscription 유지)
    const retryBody = JSON.parse(String(db.calls[3].init.body));
    expect(retryBody).toMatchObject({
      user_id: session.userId,
      team_id: '3085',
      team_name: 'WOLVES',
      role: 'manager',
      applicant_name: '원영식',
      status: 'pending',
      push_subscription: push
    });
    // DB 에는 새 pending 행 1건만 남는다
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].id).toBe('new-pending-0001');
    expect(db.rows[0].status).toBe('pending');
  });

  it('409 + 기존 revoked → DELETE 후 POST 재시도 성공 (새 pending)', async () => {
    const db = makeOfficerDb([rowFrom({ id: 'old-revoked-0002', status: 'revoked' })]);
    const res = await submitOfficerApplication(makeSession(), input, opts(db.fetchImpl));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.application?.status).toBe('pending');
    expect(db.calls.map((c) => c.method)).toEqual(['POST', 'GET', 'DELETE', 'POST']);
    expect(db.calls[2].url).toContain('id=eq.old-revoked-0002');
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].status).toBe('pending');
  });

  it('409 + 기존 pending → DELETE 없이 `이미 같은 팀·직책으로 신청했어요` 안내(승인 대기)', async () => {
    const db = makeOfficerDb([rowFrom({ id: 'old-pending-0003', status: 'pending' })]);
    const res = await submitOfficerApplication(makeSession(), input, opts(db.fetchImpl));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('duplicate');
      expect(res.status).toBe(409);
      expect(res.message).toBe(OFFICER_DUPLICATE_MESSAGE);
      expect(res.message).toContain('관리자 승인을 기다려 주세요');
    }
    expect(db.calls.map((c) => c.method)).toEqual(['POST', 'GET']);
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].id).toBe('old-pending-0003');
  });

  it('409 + 기존 approved → `이미 승인된 팀·직책이에요.` 안내 (DELETE 0회)', async () => {
    expect(OFFICER_ALREADY_APPROVED_MESSAGE).toBe('이미 승인된 팀·직책이에요.');
    const db = makeOfficerDb([rowFrom({ id: 'old-approved-0004', status: 'approved' })]);
    const res = await submitOfficerApplication(makeSession(), input, opts(db.fetchImpl));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('duplicate');
      expect(res.status).toBe(409);
      expect(res.message).toBe(OFFICER_ALREADY_APPROVED_MESSAGE);
    }
    expect(db.calls.map((c) => c.method)).toEqual(['POST', 'GET']);
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].status).toBe('approved');
  });

  it('기존 행 확인 GET 실패(500 · 배열 아님) → 기존 중복 안내 폴백 · GET 401 → 로그인 만료', async () => {
    const post409 = () =>
      jsonResponse({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409);
    for (const getResp of [jsonResponse({ message: 'boom' }, 500), jsonResponse({ not: 'array' }, 200)]) {
      const calls: string[] = [];
      const fetchImpl = vi.fn(async (url: string, init: RequestInit = {}) => {
        const method = String(init?.method ?? 'GET').toUpperCase();
        calls.push(`${method} ${String(url)}`);
        return method === 'POST' ? post409() : getResp;
      });
      const res = await submitOfficerApplication(makeSession(), input, opts(fetchImpl as unknown as typeof fetch));
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('duplicate');
        expect(res.message).toBe(OFFICER_DUPLICATE_MESSAGE);
      }
      expect(calls.every((c) => !c.startsWith('DELETE'))).toBe(true);
    }
    const fetch401 = vi.fn(async (_url: string, init: RequestInit = {}) => {
      const method = String(init?.method ?? 'GET').toUpperCase();
      return method === 'POST' ? post409() : jsonResponse({ message: 'jwt expired' }, 401);
    });
    const res401 = await submitOfficerApplication(
      makeSession(),
      input,
      opts(fetch401 as unknown as typeof fetch)
    );
    expect(res401.ok).toBe(false);
    if (!res401.ok) {
      expect(res401.code).toBe('unauthorized');
      expect(res401.status).toBe(401);
      expect(res401.message).toBe(OFFICER_LOGIN_EXPIRED_MESSAGE);
    }
  });

  it('DELETE 실패(403) → 재시도 POST 없이 기존 중복 안내 · 재시도 POST 도 409 → 중복 안내(무한 재시도 없음)', async () => {
    const dbDenied = makeOfficerDb([rowFrom({ id: 'old-rejected-0005', status: 'rejected' })], {
      deleteStatus: 403
    });
    const denied = await submitOfficerApplication(makeSession(), input, opts(dbDenied.fetchImpl));
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.code).toBe('duplicate');
      expect(denied.message).toBe(OFFICER_DUPLICATE_MESSAGE);
    }
    expect(dbDenied.calls.map((c) => c.method)).toEqual(['POST', 'GET', 'DELETE']);
    expect(dbDenied.rows).toHaveLength(1);

    let posts = 0;
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = String(init?.method ?? 'GET').toUpperCase();
      calls.push(method);
      if (method === 'POST') {
        posts += 1;
        return jsonResponse({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409);
      }
      if (method === 'GET') return jsonResponse([{ id: 'old-rejected-0006', status: 'rejected' }], 200);
      if (method === 'DELETE') return jsonResponse(null, 204);
      return jsonResponse({}, 500);
    });
    const retry409 = await submitOfficerApplication(
      makeSession(),
      input,
      opts(fetchImpl as unknown as typeof fetch)
    );
    expect(retry409.ok).toBe(false);
    if (!retry409.ok) {
      expect(retry409.code).toBe('duplicate');
      expect(retry409.message).toBe(OFFICER_DUPLICATE_MESSAGE);
    }
    expect(calls).toEqual(['POST', 'GET', 'DELETE', 'POST']);
    expect(posts).toBe(2);
  });

  it('원본 409 중복 테스트(고정 409 mock)는 GET 도 실패해 기존 중복 안내 그대로 — 회귀 0', async () => {
    // 기존 테스트와 같은 고정 mock: GET 응답도 409(code 23505) → 배열 아님 → duplicate 폴백
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409)
    );
    const res = await submitOfficerApplication(makeSession(), input, opts(fetchImpl as unknown as typeof fetch));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('duplicate');
      expect(res.status).toBe(409);
      expect(res.message).toBe(OFFICER_DUPLICATE_MESSAGE);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

// ── 7) 내 신청 목록(GET) ─────────────────────────────────────────────────────

describe('fetchMyApplications — 본인 신청 목록 GET', () => {
  it('user_id=eq. · Bearer 세션 토큰 · 최신순 · 정규화', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse([
        rowFrom({ id: 'app-1', status: 'approved', decided_at: '2026-12-29T09:00:00.000Z' }),
        rowFrom({ id: 'app-2', role: 'president', status: 'pending' })
      ]);
    });
    const session = makeSession();
    const list = await fetchMyApplications(session, {
      baseUrl: 'https://abc.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    expect(list).toHaveLength(2);
    expect(list[0].id).toBe('app-1');
    expect(list[0].status).toBe('approved');
    expect(list[0].decidedAt).toBe('2026-12-29T09:00:00.000Z');
    expect(list[1].role).toBe('president');
    expect(calls[0].url).toContain('/rest/v1/officer_applications?select=');
    expect(calls[0].url).toContain(`user_id=eq.${session.userId}`);
    expect(calls[0].url).toContain('order=created_at.desc');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(
      'Bearer kakao-access-token'
    );
  });

  it('세션 없음 · 401 · 500 · 네트워크 오류 → OfficerAuthError', async () => {
    await expect(fetchMyApplications(null, {})).rejects.toBeInstanceOf(OfficerAuthError);
    for (const [status, msg] of [
      [401, OFFICER_LOGIN_EXPIRED_MESSAGE],
      [500, '권한 신청 목록을 불러오지 못했어요']
    ] as Array<[number, string]>) {
      const fetchImpl = vi.fn(async () => jsonResponse({}, status));
      await expect(
        fetchMyApplications(makeSession(), {
          baseUrl: 'https://abc.supabase.co',
          fetchImpl: fetchImpl as unknown as typeof fetch
        })
      ).rejects.toMatchObject({ status, message: expect.stringContaining(msg) });
    }
    const rejecting = vi.fn(async () => {
      throw new Error('offline');
    });
    await expect(
      fetchMyApplications(makeSession(), {
        baseUrl: 'https://abc.supabase.co',
        fetchImpl: rejecting as unknown as typeof fetch
      })
    ).rejects.toMatchObject({ status: 0, message: OFFICER_NETWORK_MESSAGE });
  });
});

// ── 8) 관리자 전체 목록 · 승인/거절/해제 ─────────────────────────────────────

describe('fetchAllApplicationsAdmin · decideApplicationAdmin — 관리자 전용', () => {
  it('전체 목록 GET — 관리자 토큰 Bearer · select 필드 · limit 200', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse([rowFrom()]);
    });
    const list = await fetchAllApplicationsAdmin('admin-token', {
      baseUrl: 'https://abc.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    expect(list).toHaveLength(1);
    expect(calls[0].url).toContain('/rest/v1/officer_applications?select=');
    expect(calls[0].url).toContain('order=created_at.desc');
    expect(calls[0].url).toContain('limit=200');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer admin-token');
    expect(headers.apikey).toBe('anon-key');
  });

  it('adminFetch(fetcher) 를 넘기면 그 함수로 path 를 호출한다 (구조 전역 fetch 미사용)', async () => {
    const fetcher = vi.fn(async () => jsonResponse([rowFrom({ status: 'approved' })]));
    const list = await fetchAllApplicationsAdmin('admin-token', { fetcher });
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('approved');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [path, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(path).startsWith('/rest/v1/officer_applications?select=')).toBe(true);
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
  });

  it('401 · 403 · 500 · 배열 아님 → OfficerAuthError · 빈 토큰은 요청 0회', async () => {
    await expect(fetchAllApplicationsAdmin('', {})).rejects.toMatchObject({ status: 401 });
    const cases: Array<[number, string]> = [
      [401, OFFICER_LOGIN_EXPIRED_MESSAGE],
      [403, '관리자 권한이 없어요'],
      [500, '권한 신청 목록을 불러오지 못했어요']
    ];
    for (const [status, msg] of cases) {
      const fetchImpl = vi.fn(async () => jsonResponse({}, status));
      await expect(
        fetchAllApplicationsAdmin('admin-token', {
          baseUrl: 'https://abc.supabase.co',
          fetchImpl: fetchImpl as unknown as typeof fetch
        })
      ).rejects.toMatchObject({ status, message: expect.stringContaining(msg) });
    }
    const notArray = vi.fn(async () => jsonResponse({ message: 'nope' }));
    await expect(
      fetchAllApplicationsAdmin('admin-token', {
        baseUrl: 'https://abc.supabase.co',
        fetchImpl: notArray as unknown as typeof fetch
      })
    ).rejects.toBeInstanceOf(OfficerAuthError);
  });

  it('decideApplicationAdmin — PATCH id=eq.{id} · body { status, decided_at } · 허용 상태 3종', async () => {
    expect(OFFICER_ADMIN_DECISIONS).toEqual(['approved', 'rejected', 'revoked']);
    for (const next of OFFICER_ADMIN_DECISIONS) {
      const calls: Array<{ url: string; init: RequestInit }> = [];
      const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), init });
        return jsonResponse([rowFrom({ id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', status: next, decided_at: '2026-12-29T10:00:00.000Z' })]);
      });
      const res = await decideApplicationAdmin(
        'admin-token',
        'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        next,
        {
          baseUrl: 'https://abc.supabase.co',
          anonKey: 'anon-key',
          fetchImpl: fetchImpl as unknown as typeof fetch,
          now: Date.parse('2026-12-29T10:00:00.000Z')
        }
      );
      expect(res.ok).toBe(true);
      expect(res.application?.status).toBe(next);
      expect(calls[0].url).toBe(
        'https://abc.supabase.co/rest/v1/officer_applications?id=eq.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
      );
      expect(calls[0].init.method).toBe('PATCH');
      expect(JSON.parse(String(calls[0].init.body))).toEqual({
        status: next,
        decided_at: '2026-12-29T10:00:00.000Z'
      });
      expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(
        'Bearer admin-token'
      );
    }
  });

  it('decideApplicationAdmin — 잘못된 id · 허용 밖 상태(pending)는 요청 없이 거절 · adminFetch(fetcher) 사용', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}));
    const badId = await decideApplicationAdmin('admin-token', 'bad id!', 'approved', {
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    expect(badId.ok).toBe(false);
    const badStatus = await decideApplicationAdmin(
      'admin-token',
      'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      'pending' as unknown as 'approved',
      { fetchImpl: fetchImpl as unknown as typeof fetch }
    );
    expect(badStatus.ok).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(0);
    expect(isOfficerAdminDecision('pending')).toBe(false);
    expect(isOfficerAdminDecision('approved')).toBe(true);

    const fetcher = vi.fn(async () => jsonResponse([rowFrom({ status: 'approved' })]));
    const res = await decideApplicationAdmin(
      'admin-token',
      'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      'approved',
      { fetcher }
    );
    expect(res.ok).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String((fetcher.mock.calls[0] as unknown as [string])[0])).toBe(
      '/rest/v1/officer_applications?id=eq.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    );

    // adminFetch 가 던진 401 AdminApiError 성질(status)은 그대로 전달
    const throwing = vi.fn(async () => {
      const err = new Error('로그인이 만료됐어요. 다시 로그인해 주세요.') as Error & { status: number };
      err.status = 401;
      throw err;
    });
    const errRes = await decideApplicationAdmin(
      'admin-token',
      'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      'revoked',
      { fetcher: throwing }
    );
    expect(errRes.ok).toBe(false);
    expect(errRes.status).toBe(401);
    expect(errRes.message).toBe('로그인이 만료됐어요. 다시 로그인해 주세요.');
  });
});

// ── 9) 순수 헬퍼 — 상태 문구 · 정렬 · 팀 ID ────────────────────────────────

describe('순수 헬퍼 — 직책/상태 문구 · 승인 배지 · 정렬 · 팀 ID', () => {
  it('직책 3종(감독·단장·총무) · 상태 4종(대기·승인·반려·해제)', () => {
    expect(OFFICER_ROLES).toEqual(['manager', 'president', 'secretary']);
    expect(OFFICER_ROLE_LABELS).toEqual({ manager: '감독', president: '단장', secretary: '총무' });
    expect(OFFICER_APPLICATION_STATUSES).toEqual(['pending', 'approved', 'rejected', 'revoked']);
    expect(isOfficerRole('manager')).toBe(true);
    expect(isOfficerRole('coach')).toBe(false);
    expect(isOfficerApplicationStatus('approved')).toBe(true);
    expect(isOfficerApplicationStatus('done')).toBe(false);
    expect(OFFICER_STATUS_LABELS.pending).toBe('⏳ 승인 대기 중');
    expect(OFFICER_STATUS_LABELS.approved).toBe('✅ 승인됨');
    expect(OFFICER_STATUS_LABELS.rejected).toBe('❌ 반려됨');
    expect(OFFICER_STATUS_LABELS.revoked).toBe('권한 해제됨');
  });

  it('officerStatusText — ⏳ 승인 대기 중 / ✅ {팀} {직책} 승인됨 / ❌ 반려됨 / 권한 해제됨', () => {
    expect(officerStatusText(appFrom({ status: 'pending' }))).toBe('⏳ 승인 대기 중');
    expect(officerStatusText(appFrom({ status: 'approved', teamName: 'WOLVES', role: 'manager' }))).toBe(
      '✅ WOLVES 감독 승인됨'
    );
    expect(officerStatusText(appFrom({ status: 'approved', teamName: '원주다저스', role: 'secretary' }))).toBe(
      '✅ 원주다저스 총무 승인됨'
    );
    expect(officerStatusText(appFrom({ status: 'rejected' }))).toBe('❌ 반려됨');
    expect(officerStatusText(appFrom({ status: 'revoked' }))).toBe('권한 해제됨');
    expect(officerStatusText(null)).toBe('');
  });

  it('officerBadgeText · findApprovedOfficer — 승인된 임원 `✅ {직책} · 권한 확인`', () => {
    expect(officerBadgeText(appFrom({ status: 'approved', role: 'president' }))).toBe(
      '✅ 단장 · 권한 확인'
    );
    expect(officerBadgeText(appFrom({ status: 'approved', role: 'secretary' }))).toBe(
      '✅ 총무 · 권한 확인'
    );
    expect(officerBadgeText(appFrom({ status: 'pending' }))).toBe('');
    expect(officerBadgeText(null)).toBe('');
    const pending = appFrom({ id: 'p1', status: 'pending' });
    const approved = appFrom({ id: 'a1', status: 'approved', decidedAt: '2026-12-29T10:00:00.000Z' });
    expect(findApprovedOfficer([pending])).toBeNull();
    expect(findApprovedOfficer([pending, approved])?.id).toBe('a1');
    expect(findApprovedOfficer([])).toBeNull();
    expect(findApprovedOfficer(null)).toBeNull();
  });

  it('sortApplicationsForAdmin — 대기 → 승인됨 → 반려 → 해제 (같은 상태는 최신순)', () => {
    const apps = [
      appFrom({ id: 'r1', status: 'revoked', createdAt: '2026-12-29T01:00:00.000Z' }),
      appFrom({ id: 'p1', status: 'pending', createdAt: '2026-12-29T02:00:00.000Z' }),
      appFrom({ id: 'a1', status: 'approved', createdAt: '2026-12-29T03:00:00.000Z' }),
      appFrom({ id: 'p2', status: 'pending', createdAt: '2026-12-29T04:00:00.000Z' }),
      appFrom({ id: 'j1', status: 'rejected', createdAt: '2026-12-29T05:00:00.000Z' })
    ];
    expect(sortApplicationsForAdmin(apps).map((a) => a.id)).toEqual(['p2', 'p1', 'a1', 'j1', 'r1']);
    // 원본 불변
    expect(apps.map((a) => a.id)).toEqual(['r1', 'p1', 'a1', 'p2', 'j1']);
  });

  it('formatAdminApplicationLine — 팀명 · 직책 · 이름 · 카카오 닉네임', () => {
    const app = appFrom({ teamName: 'WOLVES', role: 'manager', applicantName: '원영식', kakaoNickname: '야구팬' });
    expect(formatAdminApplicationLine(app)).toBe('WOLVES · 감독 · 원영식 · 야구팬');
    expect(formatAdminApplicationLine({ ...app, kakaoNickname: '' })).toBe(
      'WOLVES · 감독 · 원영식 · 카카오 닉네임 없음'
    );
  });

  it('normalizeOfficerApplication — 깨진 값 null · status 없으면 pending · official_match boolean', () => {
    expect(normalizeOfficerApplication(null)).toBeNull();
    expect(normalizeOfficerApplication({ role: 'manager' })).toBeNull();
    expect(normalizeOfficerApplication({ id: 'x', role: 'coach' })).toBeNull();
    const app = normalizeOfficerApplication(rowFrom({ status: undefined, official_match: true }));
    expect(app?.status).toBe('pending');
    expect(app?.officialMatch).toBe(true);
    expect(app?.decidedAt).toBe('');
  });

  it('resolveOfficerTeamId — 명시 clubId 우선 · 매니페스트 nameIndex · 모호/없음은 정규화 팀명', () => {
    const manifest = normalizeEmblemManifest({
      clubs: {
        '3085': { name: 'WOLVES', names: ['WOLVES'], src: '/emblems/3085.webp' },
        '39876': { name: '노블레스', names: ['노블레스'], src: '/emblems/39876.webp' }
      },
      nameIndex: { wolves: '3085', 노블레스: '39876' },
      ambiguousNames: { 원야회: ['1', '2'] }
    });
    expect(resolveOfficerTeamId('WOLVES', manifest)).toBe('3085');
    expect(resolveOfficerTeamId('wolves', manifest)).toBe('3085');
    expect(resolveOfficerTeamId('노블레스', manifest)).toBe('39876');
    expect(resolveOfficerTeamId('WOLVES', manifest, '9999')).toBe('9999');
    expect(resolveOfficerTeamId('원야회', manifest)).toBe('원야회');
    expect(resolveOfficerTeamId('없는팀', manifest)).toBe('없는팀');
    expect(resolveOfficerTeamId('', manifest)).toBe('');
  });

  it('parseApplyParam — ?apply=officer 만 officer · 다른 값/없음 null · 쿼리 앞 ? 유무 허용', () => {
    expect(OFFICER_APPLY_QUERY_KEY).toBe('apply');
    expect(OFFICER_APPLY_QUERY_VALUE).toBe('officer');
    expect(parseApplyParam('?apply=officer')).toBe('officer');
    expect(parseApplyParam('apply=officer&view=team')).toBe('officer');
    expect(parseApplyParam('?view=team&apply=OFFICER')).toBe('officer');
    expect(parseApplyParam('?apply=officer#access_token=A')).toBe('officer');
    expect(parseApplyParam('?apply=other')).toBeNull();
    expect(parseApplyParam('?apply=')).toBeNull();
    expect(parseApplyParam('')).toBeNull();
    expect(parseApplyParam(null)).toBeNull();
  });
});

// ── 10) UI 문구 가드 — 외국어·개발 용어 0 ────────────────────────────────────

describe('UI 문구 가드 — 쉬운 우리말만 (외국어·개발 용어 0)', () => {
  it('화면에 보이는 문구 상수에 영문/개발 용어가 없다', () => {
    const visible = [
      OFFICER_APPLY_TITLE,
      OFFICER_APPLY_GUIDE,
      OFFICER_APPLY_LOGIN_NOTE,
      OFFICER_KAKAO_LOGIN_LABEL,
      OFFICER_APPLY_SUBMIT_LABEL,
      OFFICER_OPEN_LINEUP_LABEL,
      OFFICER_OPEN_LINEUP_NOTE,
      OFFICER_PUSH_READY_MESSAGE,
      OFFICER_PUSH_HINT_MESSAGE,
      OFFICER_PUSH_ENABLE_LABEL,
      OFFICER_PUSH_ENABLING_LABEL,
      OFFICER_PUSH_ENABLE_FAILED_MESSAGE,
      OFFICER_LOGOUT_LABEL,
      OFFICER_HOME_QUIET_LINK,
      OFFICER_MODAL_LINK,
      OFFICER_ADMIN_SECTION_TITLE,
      OFFICER_ADMIN_EMPTY,
      OFFICER_DUPLICATE_MESSAGE,
      OFFICER_INVALID_INPUT_MESSAGE,
      OFFICER_LOGIN_EXPIRED_MESSAGE,
      OFFICER_NETWORK_MESSAGE,
      OFFICER_SUBMIT_ERROR_MESSAGE,
      ...Object.values(OFFICER_ROLE_LABELS),
      ...Object.values(OFFICER_STATUS_LABELS)
    ];
    for (const text of visible) {
      expect(text).not.toMatch(/[A-Za-z]/);
      expect(text).not.toMatch(/oauth|supabase|token|api|json|fetch|error|login/i);
    }
    expect(OFFICER_APPLY_TITLE).toBe('감독·단장 권한 신청');
    expect(OFFICER_KAKAO_LOGIN_LABEL).toBe('카카오로 시작하기');
    expect(OFFICER_HOME_QUIET_LINK).toBe('혹시 감독·단장님이신가요? 권한 신청 →');
    expect(OFFICER_MODAL_LINK).toBe('감독·단장 권한 신청 →');
    expect(OFFICER_ADMIN_SECTION_TITLE).toBe('운영진 권한 신청 관리');
    expect(OFFICER_ADMIN_EMPTY).toBe('아직 들어온 권한 신청이 없어요.');
    expect(OFFICER_OPEN_LINEUP_LABEL).toBe('오더지 작성 열기');
    expect(OFFICER_APPLY_SUBMIT_LABEL).toBe('신청하기');
    expect(OFFICER_LOGOUT_LABEL).toBe('로그아웃');
    expect(OFFICER_PUSH_READY_MESSAGE).toBe('🔔 승인·거절 결과를 이 기기 알림으로 바로 알려 드려요');
    expect(OFFICER_PUSH_HINT_MESSAGE).toBe('💡 알림을 켜 두면 승인·거절 결과를 바로 받을 수 있어요');
    expect(OFFICER_PUSH_ENABLE_LABEL).toBe('알림 켜기');
  });
});

// ── 11) OfficerApplyModal — 미로그인 SSR · 큰 글씨 · ?apply=officer ──────────

describe('OfficerApplyModal — 감독·단장·총무 권한 신청 모달', () => {
  const TEAMS = [
    { name: 'WOLVES', league: '북원', players: [] },
    { name: '원주다저스', league: '영서', players: [] }
  ];

  it('open=false 면 아무것도 렌더하지 않는다', () => {
    expect(
      renderToStaticMarkup(
        createElement(OfficerApplyModal, { open: false, teams: TEAMS, onClose: () => {} })
      )
    ).toBe('');
  });

  it('미로그인 — 제목 `감독·단장 권한 신청` · 안내 1줄 · 노란 카카오 버튼(provider=kakao · #FEE500 · #191919 · min-h-[54px])', () => {
    const html = renderToStaticMarkup(
      createElement(OfficerApplyModal, { open: true, teams: TEAMS, onClose: () => {} })
    );
    expect(html).toContain('data-testid="officer-apply-modal"');
    expect(html).toContain('감독·단장 권한 신청');
    expect(html).toContain(OFFICER_APPLY_GUIDE);
    expect(html).toContain('data-testid="officer-kakao-login"');
    expect(html).toContain('카카오로 시작하기');
    expect(html).toContain('provider=kakao');
    expect(html).toContain('scopes=profile_nickname,profile_image');
    expect(html).toContain('apply%3Dofficer');
    expect(html).toContain('bg-[#FEE500]');
    expect(html).toContain('text-[#191919]');
    expect(html).toContain('min-h-[54px]');
    // 미로그인 화면에는 신청 폼·로그아웃·상태 목록이 없다
    expect(html).not.toContain('data-testid="officer-apply-form"');
    expect(html).not.toContain('data-testid="officer-logout"');
    expect(html).not.toContain('오더지 작성 열기');
  });

  it('큰 글씨 모달 — createPortal(document.body) · z-[130] · 22px 제목 · 44px 닫기 · 안내 1줄', () => {
    const comp = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
    expect(comp).toContain('createPortal(content, document.body)');
    expect(comp).toContain('z-[130]');
    expect(comp).toContain('text-[22px]');
    expect(comp).toContain('h-11 w-11');
    expect(comp).toContain('if (!open) return null;');
    expect(comp).toContain('OFFICER_APPLY_GUIDE');
    expect(comp).toContain('data-testid="officer-apply-close"');
    expect(comp).toContain('data-testid="officer-apply-note"');
  });

  it('로그인 화면 소스 가드 — 내 신청 상태 4종 · 오더지 작성 열기 · 커스텀 팀 피커 · 직책 3버튼 · 내 이름 · 신청하기 · 로그아웃', () => {
    const comp = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
    expect(comp).toContain('officer-login-line');
    expect(comp).toContain('officer-logout');
    expect(comp).toContain('officerStatusText(app)');
    expect(comp).toContain('officer-my-apps');
    expect(comp).toContain('officerBadgeText(approved)');
    expect(comp).toContain('data-testid="officer-open-lineup"');
    expect(comp).toContain('OFFICER_OPEN_LINEUP_LABEL');
    expect(comp).toContain('OFFICER_OPEN_LINEUP_NOTE');
    expect(comp).toContain('data-testid="officer-apply-form"');
    expect(comp).toContain('data-testid="officer-team-picker-btn"');
    expect(comp).toContain('APPLYABLE_OFFICER_ROLES.map');
    expect(comp).toContain('data-testid={`officer-role-${r}`}');
    expect(comp).toContain('data-testid="officer-name-input"');
    expect(comp).toContain('data-testid="officer-submit"');
    expect(comp).toContain('min-h-[58px]');
    expect(comp).toContain('submitOfficerApplication(');
    expect(comp).toContain('fetchMyApplications(');
    expect(comp).toContain('resolveOfficerTeamId(');
    expect(comp).toContain('clearKakaoSession()');
    // 비밀값·하드코딩 0
    expect(comp).not.toContain('hopedad');
    expect(comp).not.toContain('service_role');
  });

  it('팀 선택 리뉴얼 소스 가드 — 네이티브 <select> 제거 · 북원|영서 2탭 + 팀 로고 커스텀 바텀시트(z-[140] · document.body 포털)', () => {
    const comp = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
    // 구식 흰색 네이티브 select 완전 제거
    expect(comp).not.toContain('<select');
    expect(comp).not.toContain('</select>');
    expect(comp).not.toContain('officer-team-select');
    expect(comp).not.toContain('<option');
    expect(comp).not.toContain('<optgroup');
    // 커스텀 트리거 — 실제 팀 엠블럼 + 리그 배지 + 팀명 + ▾ 변경/선택 힌트
    expect(comp).toContain('officer-team-picker-btn');
    expect(comp).toContain('officer-team-picker-league');
    expect(comp).toContain('officer-team-picker-name');
    expect(comp).toContain('<TeamEmblem');
    expect(comp).toContain("from './ScheduleGameCard'");
    expect(comp).toContain("▾ {selectedTeam ? '변경' : '선택'}");
    // 북원 | 영서 2탭 (골드/블루 활성) + 2열 팀 카드 그리드 + 선택 즉시 닫힘
    expect(comp).toContain("const OFFICER_LEAGUE_TABS: OfficerLeagueTab[] = ['북원', '영서'];");
    expect(comp).toContain('officer-team-tab-${OFFICER_LEAGUE_TAB_TESTID[league]}');
    expect(comp).toContain("북원: 'bukwon'");
    expect(comp).toContain("영서: 'yeongseo'");
    expect(comp).toContain('#FACC15');
    expect(comp).toContain('#38BDF8');
    expect(comp).toContain('grid-cols-2 gap-2');
    expect(comp).toContain('min-h-[54px]');
    expect(comp).toContain('officer-team-choice-${tid}');
    expect(comp).toContain('onClick={() => chooseTeam(t)}');
    expect(comp).toContain('setPickerOpen(false);');
    // 럭셔리 다크 바텀시트 — createPortal z-[140] · 모달 내부 transform 없음
    expect(comp).toContain('z-[140]');
    expect(comp).toContain('officer-team-sheet');
    expect(comp).toContain('createPortal(teamSheet, document.body)');
    expect(comp).toContain('bg-[#0B1120]');
    expect(comp).not.toContain('translate-y');
    // 제출 데이터 계약 유지 (team_id · team_name · role · applicant_name · pending)
    expect(comp).toContain('resolveOfficerTeamId(teamName, manifest, selectedTeam?.clubId)');
    expect(comp).toContain('submitOfficerApplication(active, {');
    expect(comp).toContain('teamId,');
    expect(comp).toContain('teamName,');
    expect(comp).toContain('role,');
    expect(comp).toContain('applicantName');
  });

  it('반려·해제 상태 카드 보조 안내 1줄 — `같은 팀·직책으로 다시 신청할 수 있어요.` (기존 2탭 로고 시트·push_subscription 무손상)', () => {
    expect(OFFICER_REAPPLY_GUIDE_MESSAGE).toBe('같은 팀·직책으로 다시 신청할 수 있어요.');
    for (const text of [OFFICER_ALREADY_APPROVED_MESSAGE, OFFICER_REAPPLY_GUIDE_MESSAGE]) {
      expect(text).not.toMatch(/[A-Za-z]/);
    }
    const comp = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
    expect(comp).toContain('OFFICER_REAPPLY_GUIDE_MESSAGE');
    expect(comp).toContain("(app.status === 'rejected' || app.status === 'revoked')");
    expect(comp).toContain('data-testid={`officer-my-app-reapply-${app.id}`}');
    // 보조 안내는 팀·직책·이름 줄 아래, 상태 카드 안
    expect(comp.indexOf('officer-my-app-reapply-')).toBeGreaterThan(
      comp.indexOf('{app.teamName} · {OFFICER_ROLE_LABELS[app.role]} · {app.applicantName}')
    );
    expect(comp.indexOf('officer-my-app-reapply-')).toBeLessThan(comp.indexOf('</li>'));
    // 기존 북원 | 영서 2탭 커스텀 로고 시트·push_subscription 연동 유지
    expect(comp).toContain('officer-team-sheet');
    expect(comp).toContain('createPortal(teamSheet, document.body)');
    expect(comp).toContain('data-testid="officer-push-ready"');
    expect(comp).toContain('await readCurrentPushSubscription()');
    expect(comp).toContain('pushSubscription\n      });');
  });

  it('진입점 소스 가드 — 홈 ★ 내 팀 하단 1줄 링크 · 골드 배지 · 내 팀 모달 하단 링크 · App 연결', () => {
    const home = readFileSync('src/features/wonju/components/MyTeamsHomeSection.tsx', 'utf8');
    expect(home).toContain('OFFICER_HOME_QUIET_LINK');
    expect(home).toContain('my-teams-officer-apply-link');
    expect(home).toContain('my-teams-officer-badge');
    expect(home).toContain('officerBadgeText(officer.approved)');
    expect(home).toContain('useOfficerState()');
    expect(home).toContain('onOpenOfficerApply');

    const modal = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');
    expect(modal).toContain('OFFICER_MODAL_LINK');
    expect(modal).toContain('my-teams-officer-apply-link');
    expect(modal).toContain('onOpenOfficerApply');
    expect(modal.indexOf('my-teams-officer-apply-link')).toBeGreaterThan(
      modal.indexOf('data-testid="my-teams-save"')
    );

    const lb = readFileSync('src/features/wonju/components/LeaderboardView.tsx', 'utf8');
    expect(lb).toContain('onOpenOfficerApply?: (teamName?: string) => void;');
    expect(lb).toContain('onOpenOfficerApply={onOpenOfficerApply}');

    const app = readFileSync('src/wonju.tsx', 'utf8');
    expect(app).toContain("lazy(() => import('./features/wonju/components/OfficerApplyModal'))");
    expect(app).toContain('parseApplyParam(window.location.search)');
    expect(app).toContain('writeQueryParam(\'apply\', null)');
    expect(app).toContain('consumeKakaoCallback(INITIAL_AUTH_HASH)');
    expect(app).toContain('isAuthCallbackHash(INITIAL_AUTH_HASH)');
    expect(app).toContain('<OfficerApplyModal');
    expect(app).toContain('teams={feedbackRosters}');
    expect(app).toContain('onOpenOfficerApply={openOfficerApply}');
    // ?apply=officer 로 자동 오픈 · 닫으면 ?apply= 정리
    expect(app).toContain("useState<boolean>(() =>");
    // ?join= 초대 링크와 같은 방식으로 URL 에서 정리
    const url = readFileSync('src/features/wonju/urlParams.ts', 'utf8');
    expect(url).toContain("'apply'");
    expect(url).toContain('APP_QUERY_KEYS');
  });
});

// ── 12) 관리자 승인 UI(FeedbackModal) 소스 가드 ─────────────────────────────

describe('관리자 승인 UI — FeedbackModal 오더지(테스트) 탭 상단 `운영진 권한 신청 관리`', () => {
  const src = readFileSync('src/features/wonju/components/FeedbackModal.tsx', 'utf8');

  it('운영진 권한 신청 관리 섹션 — 제목 · 빈 목록 1줄 · 승인/거절/권한 해제 원탭 버튼', () => {
    expect(src).toContain('OFFICER_ADMIN_SECTION_TITLE');
    expect(src).toContain('data-testid="admin-officer-applications"');
    expect(src).toContain('OFFICER_ADMIN_EMPTY');
    expect(src).toContain('admin-officer-list');
    expect(src).toContain('admin-officer-item-');
    expect(src).toContain('admin-officer-approve-');
    expect(src).toContain('admin-officer-reject-');
    expect(src).toContain('admin-officer-revoke-');
    expect(src).toContain('OFFICER_ADMIN_APPROVE_LABEL');
    expect(src).toContain('OFFICER_ADMIN_REJECT_LABEL');
    expect(src).toContain('OFFICER_ADMIN_REVOKE_LABEL');
    expect(src).toContain('formatAdminApplicationLine(app)');
    expect(src).toContain('OFFICER_STATUS_LABELS[app.status]');
    expect(src).toContain('sortApplicationsForAdmin(officerApps)');
  });

  it('관리자 로그인(session) + 오더지(테스트) 탭에서만 불러온다 — adminFetch 사용 · 실DB 연동', () => {
    expect(src).toContain('fetchAllApplicationsAdmin(token, {');
    expect(src).toContain('decideApplicationAdmin(token, id, nextStatus, {');
    expect(src).toContain('fetcher: adminFetch');
    expect(src).toContain('adminTab !== "lineup"');
    expect(src).toContain('!session');
    // 섹션은 오더지 탭의 관리자 세션 블록(adminTab === "lineup" && session) 안, AdminLineupTestTab 보다 위
    const lineupBlockAt = src.indexOf('{adminTab === "lineup" && session && (');
    const sectionAt = src.indexOf('data-testid="admin-officer-applications"');
    const lineupTabAt = src.indexOf('<AdminLineupTestTab rosters={rosters} isAdmin={Boolean(session)}');
    expect(lineupBlockAt).toBeGreaterThan(-1);
    expect(sectionAt).toBeGreaterThan(lineupBlockAt);
    expect(lineupTabAt).toBeGreaterThan(sectionAt);
    // 승인 → approved · 거절 → rejected · 권한 해제 → revoked
    expect(src).toContain('decideOfficerApplication(app.id, "approved")');
    expect(src).toContain('decideOfficerApplication(app.id, "rejected")');
    expect(src).toContain('decideOfficerApplication(app.id, "revoked")');
  });
});

// ── 13) 신청자 기기 푸시 구독 저장(push_subscription) ─────────────────────────

const PUSH_SUB_FIXTURE = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/qa-endpoint-1234567890',
  expirationTime: null,
  keys: { p256dh: 'qa-p256dh-key', auth: 'qa-auth-key' }
};

describe('submitOfficerApplication — push_subscription 본문 포함/생략', () => {
  it('pushSubscription 이 있으면 POST 본문에 push_subscription 을 그대로 포함한다 (기존 필드 유지)', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse([rowFrom({ id: 'push-app-0001', push_subscription: PUSH_SUB_FIXTURE })], 201);
    });
    const session = makeSession();
    const res = await submitOfficerApplication(
      session,
      {
        teamId: '3085',
        teamName: 'WOLVES',
        role: 'manager',
        applicantName: '원영식',
        pushSubscription: PUSH_SUB_FIXTURE
      },
      { baseUrl: 'https://abc.supabase.co', anonKey: 'anon-key', fetchImpl: fetchImpl as unknown as typeof fetch }
    );
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.push_subscription).toEqual(PUSH_SUB_FIXTURE);
    expect(body.push_subscription.endpoint).toBe(PUSH_SUB_FIXTURE.endpoint);
    expect(body.push_subscription.keys).toEqual(PUSH_SUB_FIXTURE.keys);
    expect(body).toMatchObject({
      user_id: session.userId,
      team_id: '3085',
      team_name: 'WOLVES',
      role: 'manager',
      applicant_name: '원영식',
      official_match: false,
      status: 'pending'
    });
  });

  it('없음/undefined/null/깨진 값이면 push_subscription 키 자체를 생략한다 (컬럼 미생성 환경 안전)', async () => {
    for (const pushSubscription of [
      undefined,
      null,
      {} as Record<string, unknown>,
      { endpoint: '' },
      { endpoint: '   ' },
      { endpoint: 123 },
      ['not-an-object'] as unknown as Record<string, unknown>,
      'string-sub' as unknown as Record<string, unknown>
    ]) {
      const calls: Array<{ init: RequestInit }> = [];
      const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
        calls.push({ init });
        return jsonResponse([rowFrom()], 201);
      });
      const res = await submitOfficerApplication(
        makeSession(),
        { teamId: '3085', teamName: 'WOLVES', role: 'manager', applicantName: '원영식', pushSubscription },
        { baseUrl: 'https://abc.supabase.co', fetchImpl: fetchImpl as unknown as typeof fetch }
      );
      expect(res.ok).toBe(true);
      const body = JSON.parse(String(calls[0].init.body));
      expect(Object.prototype.hasOwnProperty.call(body, 'push_subscription')).toBe(false);
    }
  });

  it('normalizePushSubscription — https:// 허용 Web Push 호스트만 통과 · 임의/비암호화 호스트는 null', () => {
    expect(normalizePushSubscription(PUSH_SUB_FIXTURE)).toEqual(PUSH_SUB_FIXTURE);
    expect(
      normalizePushSubscription({ endpoint: '  https://web.push.apple.com/QABCD1234567890  ' })
    ).toEqual({
      endpoint: '  https://web.push.apple.com/QABCD1234567890  '
    });
    expect(normalizePushSubscription({ endpoint: 'https://attacker.example/steal' })).toBeNull();
    expect(
      normalizePushSubscription({ endpoint: 'http://fcm.googleapis.com/fcm/send/insecure' })
    ).toBeNull();
    expect(
      normalizePushSubscription({ endpoint: 'https://fcm.googleapis.com.evil.com/fcm/send/x' })
    ).toBeNull();
    expect(normalizePushSubscription(null)).toBeNull();
    expect(normalizePushSubscription(undefined)).toBeNull();
    expect(normalizePushSubscription([])).toBeNull();
    expect(normalizePushSubscription('x')).toBeNull();
    expect(normalizePushSubscription({})).toBeNull();
    expect(normalizePushSubscription({ endpoint: '' })).toBeNull();
    expect(normalizePushSubscription({ endpoint: 'a'.repeat(1001) })).toBeNull();
  });
});

describe('readCurrentPushSubscription — 현재 기기 구독 읽기(SSR·미지원 안전)', () => {
  it('SSR/Node(Notification 없음)에서 예외 없이 null · 동기 Promise 반환', async () => {
    await expect(readCurrentPushSubscription()).resolves.toBeNull();
  });

  it('권한 granted + 등록 + 구독 있음 → sub.toJSON() 객체 반환', async () => {
    const getRegistration = vi.fn(async () => ({
      pushManager: {
        getSubscription: vi.fn(async () => ({ toJSON: () => PUSH_SUB_FIXTURE }))
      }
    }));
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('navigator', { userAgent: 'Chrome', serviceWorker: { getRegistration } });
    try {
      await expect(readCurrentPushSubscription()).resolves.toEqual(PUSH_SUB_FIXTURE);
      expect(getRegistration).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('권한 default/denied · serviceWorker 없음 · 등록 없음 · 구독 없음 · 예외 → 모두 null', async () => {
    // 권한 없음 — serviceWorker 를 아예 문의하지 않는다
    const getRegistrationDenied = vi.fn();
    vi.stubGlobal('Notification', { permission: 'default' });
    vi.stubGlobal('navigator', { userAgent: 'Chrome', serviceWorker: { getRegistration: getRegistrationDenied } });
    await expect(readCurrentPushSubscription()).resolves.toBeNull();
    expect(getRegistrationDenied).toHaveBeenCalledTimes(0);
    vi.unstubAllGlobals();

    // serviceWorker 미지원
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('navigator', { userAgent: 'Chrome' });
    await expect(readCurrentPushSubscription()).resolves.toBeNull();
    vi.unstubAllGlobals();

    // SW 미등록 → getRegistration() undefined (ready() 로 무한 대기하지 않는다)
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('navigator', {
      userAgent: 'Chrome',
      serviceWorker: { getRegistration: vi.fn(async () => undefined) }
    });
    await expect(readCurrentPushSubscription()).resolves.toBeNull();
    vi.unstubAllGlobals();

    // 구독 없음
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('navigator', {
      userAgent: 'Chrome',
      serviceWorker: {
        getRegistration: vi.fn(async () => ({ pushManager: { getSubscription: vi.fn(async () => null) } }))
      }
    });
    await expect(readCurrentPushSubscription()).resolves.toBeNull();
    vi.unstubAllGlobals();

    // 깨진 toJSON(endpoint 없음) · 예외 발생
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('navigator', {
      userAgent: 'Chrome',
      serviceWorker: {
        getRegistration: vi.fn(async () => ({
          pushManager: { getSubscription: vi.fn(async () => ({ toJSON: () => ({ keys: {} }) })) }
        }))
      }
    });
    await expect(readCurrentPushSubscription()).resolves.toBeNull();
    vi.unstubAllGlobals();

    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('navigator', {
      userAgent: 'Chrome',
      serviceWorker: {
        getRegistration: vi.fn(async () => {
          throw new Error('blocked');
        })
      }
    });
    await expect(readCurrentPushSubscription()).resolves.toBeNull();
    vi.unstubAllGlobals();
  });
});

describe('canOfferOfficerPush — 알림 켜기 안내 가능 여부', () => {
  it('SSR/Node → false · 카카오톡 인앱 브라우저 → false', () => {
    expect(canOfferOfficerPush()).toBe(false);
    vi.stubGlobal('window', { PushManager: function PushManager() {} });
    vi.stubGlobal('Notification', { permission: 'default' });
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 KAKAOTALK 11.0', serviceWorker: {} });
    try {
      expect(canOfferOfficerPush()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('지원 + VAPID/Supabase 설정 + 권한 default → true · 권한 denied/미설정 → false', () => {
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', 'BTestVapidPublicKey');
    vi.stubEnv('VITE_SUPABASE_URL', 'https://abc.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key');
    vi.stubGlobal('window', { PushManager: function PushManager() {} });
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/120', serviceWorker: {} });
    try {
      vi.stubGlobal('Notification', { permission: 'default' });
      expect(canOfferOfficerPush()).toBe(true);
      vi.stubGlobal('Notification', { permission: 'granted' });
      expect(canOfferOfficerPush()).toBe(true);
      vi.stubGlobal('Notification', { permission: 'denied' });
      expect(canOfferOfficerPush()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});

describe('getOfficerPushState — 푸시 상태 7분기 진단', () => {
  const stubPushEnv = () => {
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', 'BTestVapidPublicKey');
    vi.stubEnv('VITE_SUPABASE_URL', 'https://abc.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key');
    vi.stubGlobal('window', { PushManager: function PushManager() {} });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Chrome/120',
      serviceWorker: {}
    });
  };

  it('SSR/Node → unsupported(canPrompt false)', () => {
    expect(getOfficerPushState()).toEqual({ kind: 'unsupported', canPrompt: false });
  });

  it('카카오톡 인앱 브라우저 → kakao_inapp (다른 상태보다 우선)', () => {
    stubPushEnv();
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 KAKAOTALK 11.0',
      serviceWorker: {}
    });
    vi.stubGlobal('Notification', { permission: 'default' });
    try {
      expect(getOfficerPushState()).toEqual({ kind: 'kakao_inapp', canPrompt: false });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('아이폰 비-PWA(홈 화면 미추가) → ios_install', () => {
    stubPushEnv();
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
      maxTouchPoints: 5,
      serviceWorker: {}
    });
    vi.stubGlobal('Notification', { permission: 'default' });
    try {
      expect(getOfficerPushState()).toEqual({ kind: 'ios_install', canPrompt: false });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('푸시 미지원(브라우저 PushManager 없음) → unsupported', () => {
    stubPushEnv();
    vi.stubGlobal('window', {});
    vi.stubGlobal('Notification', { permission: 'default' });
    try {
      expect(getOfficerPushState()).toEqual({ kind: 'unsupported', canPrompt: false });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('VAPID/Supabase 미설정 → not_configured', () => {
    stubPushEnv();
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', '');
    vi.stubGlobal('Notification', { permission: 'default' });
    try {
      expect(getOfficerPushState()).toEqual({ kind: 'not_configured', canPrompt: false });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('권한 denied → denied · granted → granted(canPrompt false) · default → ready(canPrompt true)', () => {
    stubPushEnv();
    try {
      vi.stubGlobal('Notification', { permission: 'denied' });
      expect(getOfficerPushState()).toEqual({ kind: 'denied', canPrompt: false });
      vi.stubGlobal('Notification', { permission: 'granted' });
      expect(getOfficerPushState()).toEqual({ kind: 'granted', canPrompt: false });
      vi.stubGlobal('Notification', { permission: 'default' });
      expect(getOfficerPushState()).toEqual({ kind: 'ready', canPrompt: true });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});

describe('운영진 푸시 상태별 안내 문구 · 두 모달 소스 가드', () => {
  it('상태별 문구가 요구 문구와 정확히 같다', () => {
    expect(OFFICER_PUSH_GRANTED_LABEL).toBe('🔔 이 기기 알림 바로 연결');
    expect(OFFICER_PUSH_READY_LABEL).toBe('🔔 알림 허용하기');
    expect(OFFICER_PUSH_KAKAO_MESSAGE).toBe('카톡 안에서는 알림이 막혀 있어요');
    expect(OFFICER_PUSH_CHROME_LABEL).toBe('크롬으로 열기');
    expect(OFFICER_PUSH_DENIED_MESSAGE).toBe(
      '알림이 차단돼 있어요 · 주소창 옆 설정 → 알림 허용 후 새로고침'
    );
    expect(OFFICER_PUSH_IOS_INSTALL_MESSAGE).toBe(
      '아이폰은 홈 화면에 추가하면 알림을 받을 수 있어요'
    );
    expect(OFFICER_PUSH_FALLBACK_NOTE).toBe('홈의 ★ 내 팀에서 언제든 오더지를 확인할 수 있어요.');
    expect(OFFICER_PUSH_STATE_TEXT).toEqual({
      granted: OFFICER_PUSH_GRANTED_LABEL,
      ready: OFFICER_PUSH_READY_LABEL,
      kakao_inapp: OFFICER_PUSH_KAKAO_MESSAGE,
      denied: OFFICER_PUSH_DENIED_MESSAGE,
      ios_install: OFFICER_PUSH_IOS_INSTALL_MESSAGE,
      unsupported: OFFICER_PUSH_UNSUPPORTED_MESSAGE,
      not_configured: OFFICER_PUSH_NOT_CONFIGURED_MESSAGE
    });
    // 7종 상태 키가 모두 존재
    expect(Object.keys(OFFICER_PUSH_STATE_TEXT).sort()).toEqual(
      ['denied', 'granted', 'ios_install', 'kakao_inapp', 'not_configured', 'ready', 'unsupported'].sort()
    );
  });

  it('MemberJoinModal — 상태별 정확 분기 · 제스처 직행 ensurePushSubscription · 엉뚱한 안내 제거', () => {
    const comp = readFileSync('src/features/wonju/components/MemberJoinModal.tsx', 'utf8');
    expect(comp).toContain('const pushState = liveMode ? getOfficerPushState() : null;');
    expect(comp).toContain('data-testid="member-join-enable-push"');
    expect(comp).toContain('data-push-kind={pushState.kind}');
    expect(comp).toContain('OFFICER_PUSH_GRANTED_LABEL');
    expect(comp).toContain('OFFICER_PUSH_READY_LABEL');
    expect(comp).toContain('OFFICER_PUSH_KAKAO_MESSAGE');
    expect(comp).toContain('OFFICER_PUSH_CHROME_LABEL');
    expect(comp).toContain('OFFICER_PUSH_DENIED_MESSAGE');
    expect(comp).toContain('OFFICER_PUSH_IOS_INSTALL_MESSAGE');
    expect(comp).toContain('OFFICER_PUSH_FALLBACK_NOTE');
    expect(comp).toContain('data-testid="member-join-push-kakao"');
    expect(comp).toContain('data-testid="member-join-push-chrome"');
    expect(comp).toContain('data-testid="member-join-push-denied"');
    expect(comp).toContain('data-testid="member-join-push-ios"');
    expect(comp).toContain('data-testid="member-join-push-notice"');
    expect(comp).not.toContain('홈 화면에 앱을 추가하면 푸시 알림을 받을 수 있어요');
    // 등록 제출 버튼 클릭(사용자 제스처) 안에서 OS 허용 팝업 요청을 await 전에 바로 시작
    const joinGesture =
      "getOfficerPushState().kind === 'ready' ? ensurePushSubscription().catch(() => null) : null;";
    expect(comp).toContain(joinGesture);
    const joinSubmitAt = comp.indexOf('const handleSubmit = useCallback(async () => {');
    expect(joinSubmitAt).toBeGreaterThan(-1);
    expect(comp.indexOf(joinGesture, joinSubmitAt)).toBeGreaterThan(joinSubmitAt);
    expect(comp.indexOf(joinGesture, joinSubmitAt)).toBeLessThan(
      comp.indexOf('await ensureFreshKakaoSession(loadKakaoSession())', joinSubmitAt)
    );
    // 허용되면 그 구독을 join_team_by_invite 에 바로 함께 저장
    expect(comp).toContain('normalizePushSubscription(pushRes.subscription.toJSON())');
    expect(comp).toContain('pushSubscription\n      });');
  });

  it('OfficerApplyModal — 상태별 정확 분기 · 카톡 크롬 열기 · 제스처 직행', () => {
    const comp = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
    expect(comp).toContain('getOfficerPushState');
    expect(comp).toContain('data-push-kind={pushState.kind}');
    expect(comp).toContain('data-testid="officer-push-kakao"');
    expect(comp).toContain('data-testid="officer-push-chrome"');
    expect(comp).toContain('data-testid="officer-push-denied"');
    expect(comp).toContain('data-testid="officer-push-ios"');
    expect(comp).toContain('data-testid="officer-push-notice"');
    expect(comp).toContain('buildKakaoExternalUrl');
    expect(comp).toContain('OFFICER_PUSH_DENIED_MESSAGE');
    expect(comp).toContain('OFFICER_PUSH_IOS_INSTALL_MESSAGE');
    expect(comp).toContain('OFFICER_PUSH_FALLBACK_NOTE');
    expect(comp).not.toContain('pushOffering');
  });
});

describe('신청자 푸시 구독 저장 — 소스 가드', () => {
  it('officerAuth.ts — push_subscription 은 구독이 있을 때만 본문에 넣는다', () => {
    const src = readFileSync('src/features/wonju/officerAuth.ts', 'utf8');
    expect(src).toContain('pushSubscription?: Record<string, unknown> | null;');
    expect(src).toContain('export function normalizePushSubscription(');
    expect(src).toContain('export async function readCurrentPushSubscription(');
    expect(src).toContain('const pushSubscription = normalizePushSubscription(input?.pushSubscription);');
    expect(src).toContain('if (pushSubscription) body.push_subscription = pushSubscription;');
    expect(src).toContain("navigator.serviceWorker.getRegistration()");
    expect(src).toContain("if (Notification.permission !== 'granted') return null;");
    expect(src).toContain("if (isKakaoTalkInApp(navigator.userAgent)) return false;");
    // 컬럼 없이 재시도하는 임시 우회 없음(컬럼은 SQL 로 생성) · 비밀값 하드코딩 0
    expect(src).not.toContain('PGRST204');
    expect(src).not.toContain('service_role_key');
  });

  it('OfficerApplyModal.tsx — 신청하기 위 상태 1줄(구독됨/미구독+알림 켜기) · 신청 시 구독 읽어 전송', () => {
    const comp = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
    expect(comp).toContain("import { ensurePushSubscription } from '../webPush';");
    expect(comp).toContain('OFFICER_PUSH_READY_MESSAGE');
    expect(comp).toContain('OFFICER_PUSH_HINT_MESSAGE');
    expect(comp).toContain('OFFICER_PUSH_ENABLE_LABEL');
    expect(comp).toContain('data-testid="officer-push-ready"');
    expect(comp).toContain('data-testid="officer-push-hint"');
    expect(comp).toContain('data-testid="officer-push-enable"');
    expect(comp).toContain('data-testid="officer-push-message"');
    expect(comp).toContain('const handleEnablePush = useCallback(async () => {');
    expect(comp).toContain('await ensurePushSubscription()');
    expect(comp).toContain('await readCurrentPushSubscription()');
    expect(comp).toContain('pushSubscription\n      });');
    expect(comp).toContain('if (!pushSubscription) pushSubscription = await readCurrentPushSubscription();');
    // 사용자 제스처(신청하기 클릭) 안에서 OS 알림 허용 팝업 직행 — await 전에 호출 시작
    const applyGesture = "getOfficerPushState().kind === 'ready' ? ensurePushSubscription().catch(() => null) : null;";
    expect(comp).toContain(applyGesture);
    const applySubmitAt = comp.indexOf('const handleSubmit = useCallback(async () => {');
    expect(applySubmitAt).toBeGreaterThan(-1);
    expect(comp.indexOf(applyGesture, applySubmitAt)).toBeGreaterThan(applySubmitAt);
    expect(comp.indexOf(applyGesture, applySubmitAt)).toBeLessThan(
      comp.indexOf('await ensureFreshKakaoSession(session)', applySubmitAt)
    );
    // 상태 안내는 신청하기 버튼보다 위, 제출 버튼은 그대로(form submit)
    expect(comp.indexOf('officer-push-ready')).toBeLessThan(comp.indexOf('data-testid="officer-submit"'));
    expect(comp.indexOf('officer-push-hint')).toBeLessThan(comp.indexOf('data-testid="officer-submit"'));
    // 구독만 만들고 push_subscriptions 테이블에는 쓰지 않는다
    expect(comp).not.toContain('subscribeTeamPush');
    expect(comp).not.toContain('push_sub_upsert');
  });

  it('webPush.ts — 공용 구독 흐름 ensurePushSubscription 추출 · subscribeTeamPush 가 재사용', () => {
    const src = readFileSync('src/features/wonju/webPush.ts', 'utf8');
    expect(src).toContain('export async function ensurePushSubscription(');
    expect(src).toContain('const ensured = await ensurePushSubscription(vapidPublicKey);');
    expect(src).toContain('const saved = await saveSubscription(ensured.subscription, teamIds, allTeamIds, playerLabels);');
  });
});

// ── 14) 반려·해제 카드 `× 삭제` + 앱 복귀 자동 새로고침 ──────────────────────

describe('deleteOfficerApplication — 반려·해제 카드 `× 삭제` (DELETE id=eq.{id} · RLS officer_apps_self_delete_closed)', () => {
  const opts = (fetchImpl: typeof fetch) => ({
    baseUrl: 'https://abc.supabase.co',
    anonKey: 'anon-key',
    fetchImpl
  });

  it('성공 — DELETE /rest/v1/officer_applications?id=eq.{id} · Bearer · apikey · Prefer return=minimal · 204 → ok true', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(null, 204);
    });
    const res = await deleteOfficerApplication(
      makeSession(),
      'r1000000-0000-4000-8000-000000000001',
      opts(fetchImpl as unknown as typeof fetch)
    );
    expect(res).toEqual({ ok: true, status: 204, message: OFFICER_DELETE_SUCCESS_MESSAGE });
    expect(OFFICER_DELETE_SUCCESS_MESSAGE).toBe('신청을 삭제했어요.');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://abc.supabase.co/rest/v1/officer_applications?id=eq.r1000000-0000-4000-8000-000000000001'
    );
    expect(calls[0].init.method).toBe('DELETE');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer kakao-access-token');
    expect(headers.apikey).toBe('anon-key');
    expect(headers.Prefer).toBe('return=minimal');
  });

  it('권한 오류(403) — ok false · status 403 · `삭제하지 못했어요…` (재시도 0)', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ message: 'denied' }, 403));
    const res = await deleteOfficerApplication(
      makeSession(),
      'row-1',
      opts(fetchImpl as unknown as typeof fetch)
    );
    expect(res.ok).toBe(false);
    expect(res.status).toBe(403);
    expect(res.message).toBe(OFFICER_DELETE_ERROR_MESSAGE);
    expect(res.message).toBe('삭제하지 못했어요. 잠시 후 다시 시도해 주세요.');
    expect(res.message).not.toMatch(/[A-Za-z]/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('401 → 로그인 만료 · 네트워크 예외 → 연결 안내 · 세션 없음/빈 id → 요청 0', async () => {
    const fetch401 = vi.fn(async () => jsonResponse({ message: 'jwt expired' }, 401));
    const r401 = await deleteOfficerApplication(
      makeSession(),
      'row-1',
      opts(fetch401 as unknown as typeof fetch)
    );
    expect(r401).toEqual({ ok: false, status: 401, message: OFFICER_LOGIN_EXPIRED_MESSAGE });

    const fetchThrow = vi.fn(async () => {
      throw new Error('offline');
    });
    const rNet = await deleteOfficerApplication(
      makeSession(),
      'row-1',
      opts(fetchThrow as unknown as typeof fetch)
    );
    expect(rNet).toEqual({ ok: false, status: 0, message: OFFICER_NETWORK_MESSAGE });

    const fetchNone = vi.fn(async () => jsonResponse(null, 204));
    expect(
      await deleteOfficerApplication(null, 'row-1', opts(fetchNone as unknown as typeof fetch))
    ).toEqual({ ok: false, status: 401, message: OFFICER_LOGIN_REQUIRED_MESSAGE });
    expect(
      await deleteOfficerApplication(
        makeSession(),
        '   ',
        opts(fetchNone as unknown as typeof fetch)
      )
    ).toEqual({ ok: false, status: 0, message: OFFICER_DELETE_ERROR_MESSAGE });
    expect(fetchNone).not.toHaveBeenCalled();
  });

  it('공용 헬퍼 공유 — 409 재신청 재시도와 같은 DELETE 헬퍼(deleteOfficerApplicationRow)를 쓴다', () => {
    const src = readFileSync('src/features/wonju/officerAuth.ts', 'utf8');
    expect(src).toContain('async function deleteOfficerApplicationRow(');
    expect(src).toContain('export async function deleteOfficerApplication(');
    expect(src.match(/await deleteOfficerApplicationRow\(/g)?.length).toBe(2);
    expect(src).not.toContain('deleteClosedApplicationRow');
  });

  it('UI 문구 — 삭제 안내는 쉬운 우리말만(영문·개발 용어 0)', () => {
    for (const text of [OFFICER_DELETE_SUCCESS_MESSAGE, OFFICER_DELETE_ERROR_MESSAGE]) {
      expect(text).not.toMatch(/[A-Za-z]/);
      expect(text).not.toMatch(/error|fetch|delete|api/i);
    }
  });
});

describe('OfficerApplyModal — 앱 복귀 자동 새로고침·`↻ 새로고침`·`× 삭제` 소스 가드', () => {
  const comp = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');

  it('자동 새로고침 — visibilitychange(visible) + window focus 에서 내 신청·푸시 구독 재확인 · 1.5초 쿨다운', () => {
    expect(OFFICER_AUTO_REFRESH_COOLDOWN_MS).toBe(1500);
    expect(comp).toContain("document.addEventListener('visibilitychange', onVisibilityChange)");
    expect(comp).toContain("window.addEventListener('focus', onFocus)");
    expect(comp).toContain("if (document.visibilityState === 'visible') refreshMyApplications(false);");
    expect(comp).toContain('if (!open || !session) return;');
    expect(comp).toContain('now - lastRefreshAtRef.current < OFFICER_AUTO_REFRESH_COOLDOWN_MS');
    // 자동 새로고침 함수는 내 신청 목록 + 푸시 구독 상태를 함께 다시 읽는다
    const fnStart = comp.indexOf('const refreshMyApplications = useCallback(');
    const fnEnd = comp.indexOf('[session, loadMyApplications]', fnStart);
    expect(fnStart).toBeGreaterThan(-1);
    const body = comp.slice(fnStart, fnEnd);
    expect(body).toContain('void loadMyApplications(stored);');
    expect(body).toContain('void readCurrentPushSubscription().then((sub) => setPushSub(sub));');
  });

  it('수동 `↻ 새로고침` 버튼 — 내 신청 섹션 상단 · 클릭 즉시(force) 갱신 · 로딩 중 회전/비활성', () => {
    expect(comp).toContain('data-testid="officer-my-apps-title"');
    expect(comp).toContain('내 신청');
    expect(comp).toContain('data-testid="officer-my-apps-refresh"');
    expect(comp).toContain('aria-label="내 신청 새로고침"');
    expect(comp).toContain('onClick={() => refreshMyApplications(true)}');
    expect(comp).toContain('disabled={appsLoading}');
    expect(comp).toContain('RefreshCw');
    expect(comp).toContain("appsLoading ? 'animate-spin' : ''");
    expect(comp).toContain('새로고침');
    // 버튼은 내 신청 섹션 안, 상태 목록·로딩 안내보다 위
    expect(comp.indexOf('officer-my-apps-refresh')).toBeGreaterThan(
      comp.indexOf('officer-my-apps-section')
    );
    expect(comp.indexOf('officer-my-apps-refresh')).toBeLessThan(
      comp.indexOf('officer-my-apps-loading')
    );
  });

  it('`× 삭제` 버튼 — rejected/revoked 카드 오른쪽 상단 · deleteOfficerApplication · 성공 즉시 목록 제거 · 실패 안내 1줄', () => {
    expect(comp).toContain('data-testid={`officer-my-app-delete-${app.id}`}');
    expect(comp).toContain('void handleDeleteApplication(app);');
    expect(comp).toContain('deleteOfficerApplication(active, app.id)');
    expect(comp).toContain('setApps((prev) => prev.filter((a) => a.id !== app.id));');
    expect(comp).toContain('data-testid="officer-my-app-delete-error"');
    expect(comp).toContain('setDeleteError(res.message);');
    expect(comp).toContain('disabled={Boolean(deletingId)}');
    // 삭제 버튼은 반려·해제 카드에만 · 상태 줄과 같은 행의 오른쪽
    const delIdx = comp.indexOf('officer-my-app-delete-${app.id}');
    const condIdx = comp.lastIndexOf(
      "(app.status === 'rejected' || app.status === 'revoked') && (",
      delIdx
    );
    expect(condIdx).toBeGreaterThan(-1);
    expect(comp.indexOf('<div className="flex items-start justify-between gap-2">')).toBeLessThan(
      delIdx
    );
    expect(delIdx).toBeLessThan(
      comp.indexOf('{app.teamName} · {OFFICER_ROLE_LABELS[app.role]} · {app.applicantName}')
    );
    // 기존 재신청 보조 안내·팀 시트·푸시 연동 유지
    expect(comp).toContain('officer-my-app-reapply-${app.id}');
    expect(comp).toContain('createPortal(teamSheet, document.body)');
    expect(comp).toContain('data-testid="officer-push-ready"');
  });
});

// ── 12) `★ 내 팀` ↔ 권한 신청 양방향 자동 연동 ──────────────────────────────

describe('★ 내 팀 ↔ 권한 신청 — 기본값 자동 선택 · 신청 성공 시 자동 등록 (순수 헬퍼)', () => {
  const WOLVES: MyTeam = { clubId: '3085', name: 'WOLVES', league: '북원' };
  const NOBLESSE: MyTeam = { clubId: '39876', name: '노블레스', league: '북원' };
  const DODGERS: MyTeam = { clubId: '37461', name: '원주다저스', league: '영서' };

  it('pickOfficerDefaultMyTeam — 북원 우선 · 없으면 영서 · 내 팀 없으면 null', () => {
    expect(pickOfficerDefaultMyTeam([])).toBeNull();
    expect(pickOfficerDefaultMyTeam(null)).toBeNull();
    expect(pickOfficerDefaultMyTeam(undefined)).toBeNull();
    expect(pickOfficerDefaultMyTeam([{ name: '   ', league: '북원' }])).toBeNull();
    // 영서 1팀만 있으면 영서가 기본값
    expect(pickOfficerDefaultMyTeam([DODGERS])?.name).toBe('원주다저스');
    // 영서가 먼저 저장돼 있어도 북원이 있으면 북원 우선
    expect(pickOfficerDefaultMyTeam([DODGERS, WOLVES])?.name).toBe('WOLVES');
    // 북원끼리는 먼저 저장된 팀
    expect(pickOfficerDefaultMyTeam([WOLVES, NOBLESSE])?.name).toBe('WOLVES');
    // 리그를 알 수 없는 옛 항목('')은 북원으로 본다
    expect(pickOfficerDefaultMyTeam([{ clubId: '', name: 'WOLVES', league: '' }])?.name).toBe('WOLVES');
  });

  it('resolveOfficerInitialTeam — 내 팀 있음 → 기본값 자동 선택(팀 목록과 club_id·이름 맞춤)', () => {
    // 내 팀 없음 → 기본값 없음
    expect(resolveOfficerInitialTeam([], [WOLVES])).toBeNull();
    expect(resolveOfficerInitialTeam(null, [WOLVES])).toBeNull();
    // 팀 목록이 비어 있어도 내 팀 이름 그대로 기본값
    expect(resolveOfficerInitialTeam([WOLVES], [])).toEqual({ name: 'WOLVES', league: '북원' });
    // 영서 내 팀만 있으면 영서가 기본값
    expect(resolveOfficerInitialTeam([DODGERS], [WOLVES, DODGERS])).toEqual({
      name: '원주다저스',
      league: '영서'
    });
    // 북원·영서 둘 다 있으면 북원 우선
    expect(resolveOfficerInitialTeam([DODGERS, WOLVES], [WOLVES, DODGERS])).toEqual({
      name: 'WOLVES',
      league: '북원'
    });
    // 내 팀 이름 표기가 달라도 club_id 가 같으면 팀 목록의 이름·리그로 맞춘다
    expect(
      resolveOfficerInitialTeam(
        [{ clubId: '39876', name: '노블레스 옛이름', league: '' }],
        [{ name: '노블레스', clubId: '39876', league: '북원' }]
      )
    ).toEqual({ name: '노블레스', league: '북원' });
    // club_id 가 없으면 정규화 팀명으로 맞춘다
    expect(
      resolveOfficerInitialTeam(
        [{ clubId: '', name: 'wolves', league: '' }],
        [{ name: 'WOLVES', clubId: '3085', league: '북원' }]
      )
    ).toEqual({ name: 'WOLVES', league: '북원' });
  });

  it('addOfficerTeamToMyTeams — 내 팀 없음 → 신청 성공한 팀 자동 추가', () => {
    const res = addOfficerTeamToMyTeams([], {
      clubId: '39876',
      name: '노블레스',
      league: '북원',
      src: '/emblems/39876.webp'
    });
    expect(res.added).toBe(true);
    expect(res.teams).toEqual([
      { clubId: '39876', name: '노블레스', league: '북원', src: '/emblems/39876.webp' }
    ]);
    // 잘못된 입력 — 추가 없음
    expect(addOfficerTeamToMyTeams(null, { name: '  ' }).added).toBe(false);
  });

  it('addOfficerTeamToMyTeams — 다른 리그 내 팀은 유지하고 해당 리그 슬롯에 추가', () => {
    const res = addOfficerTeamToMyTeams([DODGERS], {
      clubId: '3085',
      name: 'WOLVES',
      league: '북원'
    });
    expect(res.added).toBe(true);
    expect(res.teams.map((t) => t.name).sort()).toEqual(['WOLVES', '원주다저스'].sort());
    expect(res.teams.find((t) => t.name === '원주다저스')).toEqual(DODGERS);
    expect(res.teams.find((t) => t.name === 'WOLVES')).toEqual({
      clubId: '3085',
      name: 'WOLVES',
      league: '북원'
    });
  });

  it('addOfficerTeamToMyTeams — 같은 리그의 기존 다른 팀은 그 슬롯에서 교체 · 다른 리그는 유지', () => {
    const res = addOfficerTeamToMyTeams([WOLVES, DODGERS], {
      clubId: '39876',
      name: '노블레스',
      league: '북원'
    });
    expect(res.added).toBe(true);
    expect(res.teams.map((t) => t.name).sort()).toEqual(['노블레스', '원주다저스'].sort());
    expect(res.teams.find((t) => t.name === '원주다저스')).toEqual(DODGERS);
  });

  it('addOfficerTeamToMyTeams — 이미 있는 팀이면 무변경(중복 방지) · 원본 불변', () => {
    const current: MyTeam[] = [WOLVES, DODGERS];
    const snapshot = JSON.stringify(current);
    const same = addOfficerTeamToMyTeams(current, { clubId: '3085', name: 'WOLVES', league: '북원' });
    expect(same.added).toBe(false);
    expect(same.teams).toEqual(current);
    // club_id 가 다르게 비어도 정규화 팀명이 같으면 같은 팀
    const byName = addOfficerTeamToMyTeams(current, { clubId: '', name: 'wolves', league: '북원' });
    expect(byName.added).toBe(false);
    expect(byName.teams).toEqual(current);
    expect(JSON.stringify(current)).toBe(snapshot);
  });

  it('officerMyTeamAutoAddedNote — `★ 내 팀에도 {팀명}이(가) 자동으로 등록됐어요.`', () => {
    expect(officerMyTeamAutoAddedNote('노블레스')).toBe(
      '★ 내 팀에도 노블레스이(가) 자동으로 등록됐어요.'
    );
    expect(officerMyTeamAutoAddedNote(' WOLVES ')).toBe(
      '★ 내 팀에도 WOLVES이(가) 자동으로 등록됐어요.'
    );
  });

  it('저장소 통합 — getMyTeams → addOfficerTeamToMyTeams → setMyTeams(wgg_my_teams_v1) 왕복', () => {
    const store = new MemoryStorage();
    setMyTeams([DODGERS], store);
    const result = addOfficerTeamToMyTeams(getMyTeams(store), {
      clubId: '39876',
      name: '노블레스',
      league: '북원'
    });
    expect(result.added).toBe(true);
    setMyTeams(result.teams, store);
    const saved = JSON.parse(store.getItem(MY_TEAMS_KEY) as string) as MyTeam[];
    expect(saved.map((t) => t.name).sort()).toEqual(['노블레스', '원주다저스'].sort());
    // 다시 신청해도 중복 추가 없음
    expect(
      addOfficerTeamToMyTeams(getMyTeams(store), {
        clubId: '39876',
        name: '노블레스',
        league: '북원'
      }).added
    ).toBe(false);
  });
});

describe('OfficerApplyModal — `★ 내 팀` ↔ 권한 신청 양방향 자동 연동 소스 가드', () => {
  const comp = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');

  it('모달을 열 때 `★ 내 팀`(wgg_my_teams_v1)을 읽어 기본값 1회 세팅 · 사용자가 바꾸면 유지', () => {
    expect(comp).toContain("import { getMyTeams, setMyTeams, type MyTeam } from '../myTeams';");
    expect(comp).toContain('const initial = resolveOfficerInitialTeam(myTeams, sortedTeams);');
    expect(comp).toContain('const myTeams = getMyTeams();');
    expect(comp).toContain('autoMyTeamsRef.current = initial ? myTeams : null;');
    expect(comp).toContain('userPickedTeamRef.current = false;');
    expect(comp).toContain('setTeamName(initial ? initial.name : \'\');');
    expect(comp).toContain("setLeagueTab(initial ? initial.league : '북원');");
    // 모달 오픈([open]) 시 1회 초기화 — 렌더마다 덮어쓰지 않는다
    const openEff = comp.slice(comp.indexOf('if (!open) return;\n    const myTeams = getMyTeams();'));
    expect(openEff).toContain('}, [open]);');
    // 사용자가 직접 팀을 고르면 userPickedTeamRef = true → 자동 기본값 재적용 없음
    const chooseIdx = comp.indexOf('const chooseTeam = useCallback(');
    expect(comp.slice(chooseIdx, chooseIdx + 320)).toContain('userPickedTeamRef.current = true;');
    expect(comp).toContain('if (!open || userPickedTeamRef.current) return;');
    // 팀 목록이 늦게 준비되면 club_id·정규화 팀명으로 맞춘다
    expect(comp).toContain('}, [open, sortedTeams]);');
  });

  it('신청 성공(ok) 시에만 `★ 내 팀` 자동 저장 · 새로 등록됐을 때만 조용한 1줄', () => {
    // 성공 분기 안에서 addOfficerTeamToMyTeams(getMyTeams(), …) → added 일 때만 setMyTeams
    const okIdx = comp.indexOf('if (res.ok) {');
    const elseIdx = comp.indexOf('} else {\n        if (res.code === \'unauthorized\')', okIdx);
    expect(okIdx).toBeGreaterThan(-1);
    expect(elseIdx).toBeGreaterThan(okIdx);
    const okBody = comp.slice(okIdx, elseIdx);
    expect(okBody).toContain('addOfficerTeamToMyTeams(getMyTeams(), {');
    expect(okBody).toContain('clubId: selectedTeam?.clubId || teamId,');
    expect(okBody).toContain('name: teamName,');
    expect(okBody).toContain('league: selectedTeam ? leagueOfTeam(selectedTeam) : leagueTab,');
    expect(okBody).toContain('if (added) {');
    expect(okBody).toContain('setMyTeams(nextMyTeams);');
    expect(okBody).toContain('setMyTeamNote(officerMyTeamAutoAddedNote(teamName));');
    // 자동 저장은 성공 안내 아래 조용한 1줄 — 성공(ok)이고 새로 등록됐을 때만
    expect(comp).toContain('{submitMessage?.kind === \'ok\' && myTeamNote && (');
    expect(comp).toContain('data-testid="officer-my-team-auto-note"');
    expect(comp.indexOf('data-testid="officer-my-team-auto-note"')).toBeGreaterThan(
      comp.indexOf('data-testid="officer-submit-message"')
    );
    expect(comp.indexOf('data-testid="officer-my-team-auto-note"')).toBeLessThan(
      comp.indexOf('{/* 신청 결과 알림 상태 1줄')
    );
    // 실패 분기에는 자동 저장 없음
    expect(okBody).not.toContain('submitMessage.kind = \'error\'');
  });
});

// ── SWR 캐시 — 홈 즉시 표시(계정 분리형 · wgg_officer_state_cache_v1) ───────

describe('운영진 상태 SWR 캐시(wgg_officer_state_cache_v1)', () => {
  const makeApp = (over: Partial<OfficerApplication> = {}): OfficerApplication => ({
    id: 'app-1',
    userId: '11111111-2222-3333-4444-555555555555',
    teamId: 'club-wolves',
    teamName: 'WOLVES',
    role: 'manager',
    applicantName: '원영식',
    kakaoNickname: '야구팬',
    kakaoEmail: 'fan@example.com',
    officialMatch: true,
    status: 'approved',
    createdAt: '2026-12-30T00:00:00Z',
    decidedAt: '2026-12-30T01:00:00Z',
    ...over
  });

  it('같은 userId 캐시 적중 시 첫 렌더(동기)에서 즉시 승인·대기 신청 반환', () => {
    expect(OFFICER_STATE_CACHE_KEY).toBe('wgg_officer_state_cache_v1');
    const store = new MemoryStorage();
    const session = makeSession();
    const approved = makeApp();
    const pending = makeApp({ id: 'app-2', role: 'secretary', status: 'pending', decidedAt: '' });
    const rejected = makeApp({ id: 'app-3', role: 'president', status: 'rejected' });
    expect(saveOfficerStateCache(session.userId, [approved, pending, rejected], store, 4321)).toBe(true);

    const cache = loadOfficerStateCache(session.userId, store);
    expect(cache?.updatedAt).toBe(4321);
    expect(cache?.approved?.id).toBe('app-1');
    expect(cache?.pending.map((a) => a.id)).toEqual(['app-2']);

    const apps = loadCachedOfficerApplications(session, store);
    expect(apps.map((a) => a.id).sort()).toEqual(['app-1', 'app-2']);
    expect(findApprovedOfficer(apps)?.teamName).toBe('WOLVES');
  });

  it('다른 userId 캐시 불일치 시 무시 + 캐시 즉시 삭제(타 계정 유출 0)', () => {
    const store = new MemoryStorage();
    saveOfficerStateCache('user-A', [makeApp({ userId: 'user-A' })], store);
    expect(store.getItem(OFFICER_STATE_CACHE_KEY)).toBeTruthy();

    const apps = loadCachedOfficerApplications(makeSession({ userId: 'user-B' }), store);
    expect(apps).toEqual([]);
    expect(store.getItem(OFFICER_STATE_CACHE_KEY)).toBeNull();
    expect(loadOfficerStateCache('user-B', store)).toBeNull();
  });

  it('로그아웃(세션 없음) 시 캐시 즉시 삭제 · 빈 목록 반환', () => {
    const store = new MemoryStorage();
    saveOfficerStateCache(makeSession().userId, [makeApp()], store);
    expect(loadCachedOfficerApplications(null, store)).toEqual([]);
    expect(store.getItem(OFFICER_STATE_CACHE_KEY)).toBeNull();
  });

  it('민감 필드(push_subscription)는 캐시에 저장하지 않는다 — 화이트리스트만 저장', () => {
    const store = new MemoryStorage();
    const dirty = {
      ...makeApp(),
      push_subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/officer-secret',
        keys: { p256dh: 'secret-p256dh', auth: 'secret-auth' }
      },
      pushSubscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/camel-secret' }
    } as unknown as OfficerApplication;
    expect(saveOfficerStateCache(makeSession().userId, [dirty], store)).toBe(true);

    const raw = store.getItem(OFFICER_STATE_CACHE_KEY) as string;
    expect(raw).not.toContain('push_subscription');
    expect(raw).not.toContain('pushSubscription');
    expect(raw).not.toContain('officer-secret');
    expect(raw).not.toContain('camel-secret');
    expect(raw).not.toContain('secret-p256dh');
    const parsed = JSON.parse(raw) as { approved: Record<string, unknown> };
    expect(Object.keys(parsed.approved).sort()).toEqual(
      [
        'applicantName',
        'createdAt',
        'decidedAt',
        'id',
        'kakaoEmail',
        'kakaoNickname',
        'officialMatch',
        'role',
        'status',
        'teamId',
        'teamName',
        'userId'
      ].sort()
    );
  });

  it('저장소 차단·깨진 캐시에서도 예외 없이 빈 상태(무오류)', () => {
    const blocked = new ThrowingStorage();
    expect(() => saveOfficerStateCache('u', [makeApp()], blocked)).not.toThrow();
    expect(saveOfficerStateCache('u', [makeApp()], blocked)).toBe(false);
    expect(loadOfficerStateCache('u', blocked)).toBeNull();
    expect(() => clearOfficerStateCache(blocked)).not.toThrow();
    expect(loadCachedOfficerApplications(null, blocked)).toEqual([]);

    const store = new MemoryStorage();
    store.setItem(OFFICER_STATE_CACHE_KEY, '{broken');
    expect(loadOfficerStateCache('u', store)).toBeNull();
    expect(store.getItem(OFFICER_STATE_CACHE_KEY)).toBeNull();
  });
});
