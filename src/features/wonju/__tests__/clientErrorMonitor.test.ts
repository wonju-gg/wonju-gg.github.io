import { describe, expect, it, vi } from 'vitest';

// ─────────────────────────────────────────────────────────────────────────────
// API · 자산(404/LOAD) · 오더지 푸시 발송 실패 → client_error(→ 텔레그램) 감시 테스트
//  · analytics.ts 의 TRACKING_ENABLED 는 모듈 로드 시점에 import.meta.env.DEV 와
//    window.location.hostname 으로 정해지므로, 각 테스트는 env·window 를 스텁한 뒤
//    vi.resetModules() + 동적 import 로 새 모듈 인스턴스를 만든다.
//  · Node(Vitest)에는 window 가 없으므로 최소 FakeWindow 를 stubbing 한다.
// ─────────────────────────────────────────────────────────────────────────────

type Listener = (event: unknown) => void;

class FakeWindow {
  location: { origin: string; href: string; hostname: string };
  fetch: typeof fetch;
  listeners: Array<{ type: string; fn: Listener; capture: boolean }> = [];

  constructor(fetchImpl: typeof fetch, hostname = 'wonju-gg.github.io') {
    const origin = hostname === 'wonju-gg.github.io' ? 'https://wonju-gg.github.io' : `http://${hostname}:4173`;
    this.location = { origin, href: `${origin}/`, hostname };
    this.fetch = fetchImpl;
  }

  addEventListener(type: string, fn: Listener, capture?: boolean | AddEventListenerOptions) {
    this.listeners.push({ type, fn, capture: capture === true });
  }

  removeEventListener(type: string, fn: Listener, capture?: boolean | AddEventListenerOptions) {
    this.listeners = this.listeners.filter(
      (l) => !(l.type === type && l.fn === fn && l.capture === (capture === true))
    );
  }

  dispatchEvent() {
    return true;
  }

  dispatch(type: string, event: unknown, capture = false) {
    for (const l of [...this.listeners]) {
      if (l.type === type && l.capture === capture) l.fn(event);
    }
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

type AnalyticsPost = {
  event_type: string;
  target_key: string;
  label: string;
  league: string | null;
  has_results: boolean | null;
};

type Ctx = {
  analytics: typeof import('../analytics');
  win: FakeWindow;
  fetchSpy: ReturnType<typeof vi.fn>;
  cleanup: () => void;
  posts: () => AnalyticsPost[];
  labels: () => string[];
};

async function setup(
  opts: { hostname?: string; dev?: boolean; responses?: Array<Response | Error> } = {}
) {
  vi.resetModules();
  vi.stubEnv('DEV', opts.dev ?? false);
  vi.stubEnv('VITE_SUPABASE_URL', 'https://demo.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key');

  const queue = [...(opts.responses ?? [])];
  const isAnalyticsSend = (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes('/rest/v1/analytics_events') &&
    typeof init?.body === 'string' &&
    init.body.includes('"event_type"');
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    // sendEvent(analytics INSERT) 는 테스트 응답 큐를 소모하지 않는다
    if (isAnalyticsSend(input, init)) {
      return new Response(null, { status: 201 });
    }
    if (queue.length > 0) {
      const next = queue.shift()!;
      if (next instanceof Error) throw next;
      return next;
    }
    return new Response('{}', { status: 200 });
  });

  // 브라우저에서는 window === globalThis 이고 bare fetch 는 window.fetch 다.
  // Node 테스트에서는 globalThis.fetch(sendEvent 용)와 window.fetch(감시 대상)를 같은 스파이로 둔다.
  vi.stubGlobal('fetch', fetchSpy as unknown as typeof fetch);
  const win = new FakeWindow(fetchSpy as unknown as typeof fetch, opts.hostname ?? 'wonju-gg.github.io');
  vi.stubGlobal('window', win);

  const analytics = await import('../analytics');

  const posts = (): AnalyticsPost[] =>
    fetchSpy.mock.calls
      .filter(([input, init]) => isAnalyticsSend(input as RequestInfo | URL, init as RequestInit | undefined))
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as AnalyticsPost);

  const labels = () => posts().map((p) => p.label);

  return { analytics, win, fetchSpy, posts, labels };
}

async function withMonitor<T>(
  opts: { hostname?: string; dev?: boolean; responses?: Array<Response | Error> },
  fn: (ctx: Ctx) => Promise<T> | T
): Promise<T> {
  const base = await setup(opts);
  const cleanup = base.analytics.installClientErrorTracking();
  const ctx: Ctx = { ...base, cleanup };
  try {
    return await fn(ctx);
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
}

describe('API 실패 감시 — thin fetch monitor', () => {
  it('401 · 429 · 200 · /auth/v1/* · analytics_events 실패는 모두 무시한다(무한 루프 0회)', async () => {
    const responses = [
      new Response('{}', { status: 200 }), // /data 200
      new Response('{}', { status: 401 }), // 정상 비로그인
      new Response('{"error":"COOLDOWN"}', { status: 429 }), // 60초 쿨다운
      new Response('{}', { status: 500 }), // /auth/v1/*
      new Response('{}', { status: 404 }), // analytics_events (테이블 미생성)
      new Response('{}', { status: 500 }) // analytics_events 실패 (두 번째)
    ];
    await withMonitor({ responses }, async ({ win, fetchSpy, labels }) => {
      await win.fetch('https://wonju-gg.github.io/data/teams.json');
      await win.fetch('https://demo.supabase.co/rest/v1/team_lineups', { method: 'GET' });
      await win.fetch('https://demo.supabase.co/functions/v1/send-lineup-push', { method: 'POST' });
      await win.fetch('https://demo.supabase.co/auth/v1/token?grant_type=refresh_token', { method: 'POST' });
      await win.fetch('https://demo.supabase.co/rest/v1/analytics_events', { method: 'POST' });
      await win.fetch('https://demo.supabase.co/rest/v1/analytics_events?select=*', { method: 'POST' });
      await flush();

      // analytics_events 자체 실패는 재보고(재전송) 0회 → fetch 호출 수가 늘지 않는다(6회 그대로).
      expect(fetchSpy).toHaveBeenCalledTimes(6);
      expect(labels()).toEqual([]);
    });
  });

  it('500 · 404 를 포착하고 쿼리스트링 · UUID · 초대토큰을 마스킹한다 — 원본 Response 는 그대로', async () => {
    const serverError = new Response('{"error":"boom"}', { status: 500 });
    const notFound = new Response('not found', { status: 404 });
    const notFound2 = new Response('not found', { status: 404 });
    const responses = [serverError, notFound, notFound2];

    await withMonitor({ responses }, async ({ win, labels, posts, analytics, fetchSpy }) => {
      analytics.setAnalyticsView('lineup');

      const res = await win.fetch(
        'https://demo.supabase.co/rest/v1/team_lineups?id=eq.123e4567-e89b-12d3-a456-426614174000&token=secret-abc',
        { method: 'PATCH', body: JSON.stringify({ name: '홍길동', phone: '010-1234-5678' }) }
      );
      // 원본 Response 그대로 반환 · 본문 소비 0
      expect(res).toBe(serverError);
      expect(res.bodyUsed).toBe(false);
      expect(await res.json()).toEqual({ error: 'boom' });

      await win.fetch(
        'https://wonju-gg.github.io/data/player_123e4567-e89b-12d3-a456-426614174000.json?join=K7M3P9W2X4H8'
      );
      await win.fetch('https://wonju-gg.github.io/data/invite/K7M3P9W2X4H8?apikey=top-secret&token=xyz');
      await flush();

      const sent = posts();
      expect(sent).toHaveLength(3);
      expect(sent[0]).toMatchObject({
        event_type: 'client_error',
        target_key: 'lineup',
        label: '[API 500] PATCH /rest/v1/team_lineups'
      });
      expect(sent[1].label).toBe('[API 404] GET /data/player_:id.json');
      expect(sent[2].label).toBe('[API 404] GET /data/invite/:token');

      const joined = labels().join(' | ');
      expect(joined).not.toContain('secret-abc');
      expect(joined).not.toContain('top-secret');
      expect(joined).not.toContain('xyz');
      expect(joined).not.toContain('K7M3P9W2X4H8');
      expect(joined).not.toContain('123e4567');
      expect(joined).not.toContain('홍길동');
      expect(joined).not.toContain('010-1234-5678');
      expect(joined).not.toContain('?');
    });
  });

  it('네트워크 오류(비-Abort)는 [API 0] 으로 보고하고 AbortError 는 무시한다 — 원본 에러도 그대로 전달', async () => {
    const abortErr = new DOMException('Aborted', 'AbortError');
    const netErr = new TypeError('Failed to fetch');
    const responses = [abortErr, netErr];
    await withMonitor({ responses }, async ({ win, labels }) => {
      await expect(win.fetch('https://wonju-gg.github.io/data/abort.json')).rejects.toThrow('Aborted');
      await expect(win.fetch('https://wonju-gg.github.io/data/net.json')).rejects.toThrow('Failed to fetch');
      await flush();
      expect(labels()).toEqual(['[API 0] GET /data/net.json']);
    });
  });

  it('감시 대상 외 URL(same-origin 비-/data, 외부 도메인, supabase 비-rest/functions)은 무시한다', async () => {
    const responses = [
      new Response('{}', { status: 500 }), // same-origin /index.html
      new Response('{}', { status: 500 }), // 외부 도메인
      new Response('{}', { status: 500 }), // supabase /storage/v1
      new Response('{}', { status: 500 }) // supabase /rest/v1/rpc → 감시 대상!
    ];
    await withMonitor({ responses }, async ({ win, labels }) => {
      await win.fetch('https://wonju-gg.github.io/index.html');
      await win.fetch('https://cdn.example.com/data/x.json');
      await win.fetch('https://demo.supabase.co/storage/v1/object/x');
      await win.fetch('https://demo.supabase.co/rest/v1/rpc/get_push_team_counts', { method: 'POST' });
      await flush();
      expect(labels()).toEqual(['[API 500] POST /rest/v1/rpc/get_push_team_counts']);
    });
  });

  it('응답을 여러 번 호출해도 동일 에러는 세션당 1회(dedup) · 세션 총 8건 상한', async () => {
    const responses = [
      new Response('{}', { status: 500 }),
      new Response('{}', { status: 500 }) // 같은 URL · 같은 상태 → 중복
    ];
    await withMonitor({ responses }, async ({ win, analytics, posts, labels }) => {
      await win.fetch('https://demo.supabase.co/rest/v1/team_lineups');
      await win.fetch('https://demo.supabase.co/rest/v1/team_lineups');
      await flush();
      expect(labels()).toEqual(['[API 500] GET /rest/v1/team_lineups']);

      // 같은 런타임 에러 메시지도 중복 1회
      expect(analytics.reportClientIssue('error', 'TypeError: x is not a function')).toBe(true);
      expect(analytics.reportClientIssue('error', 'TypeError: x is not a function')).toBe(false);
      expect(posts()).toHaveLength(2);

      // 서로 다른 오류 10건 추가 → 남은 상한 6건만 전송(합계 8건)
      for (let i = 0; i < 10; i += 1) {
        analytics.reportClientIssue('api', `[API 500] GET /data/file_${i}.json`);
      }
      expect(posts()).toHaveLength(8);
      expect(analytics.reportClientIssue('api', '[API 500] GET /data/overflow.json')).toBe(false);
    });
  });
});

describe('자산(SCRIPT · LINK) 로드 실패 감지 — capture phase', () => {
  it('same-origin SCRIPT·LINK 만 [404/LOAD] 로 보고 · IMG·외부 도메인 제외', async () => {
    await withMonitor({}, async ({ win, labels }) => {
      // SCRIPT same-origin (해시 없는 자산 → 계속 보고)
      win.dispatch(
        'error',
        { target: { tagName: 'SCRIPT', src: 'https://wonju-gg.github.io/assets/app.js' } },
        true
      );
      // LINK same-origin (해시 없는 자산 → 계속 보고 · 쿼리스트링은 경로에서 제거)
      win.dispatch(
        'error',
        { target: { tagName: 'LINK', href: 'https://wonju-gg.github.io/manifest.webmanifest?v=1' } },
        true
      );
      // IMG same-origin → 제외
      win.dispatch(
        'error',
        { target: { tagName: 'IMG', src: 'https://wonju-gg.github.io/emblems/1.webp' } },
        true
      );
      // SCRIPT 외부 도메인(광고차단기·CDN) → 제외
      win.dispatch(
        'error',
        { target: { tagName: 'SCRIPT', src: 'https://cdn.example.com/ads.js' } },
        true
      );
      await flush();
      expect(labels()).toEqual([
        '[404/LOAD] SCRIPT /assets/app.js',
        '[404/LOAD] LINK /manifest.webmanifest'
      ]);
    });
  });

  it('배포 교체 후 구버전 /assets 해시 청크(modulepreload LINK · SCRIPT) 404 는 보고하지 않는다', async () => {
    await withMonitor({}, async ({ win, labels, posts }) => {
      // 사용자 제보 원문: GoldGloveView 해시 청크 modulepreload 실패
      win.dispatch(
        'error',
        { target: { tagName: 'LINK', href: 'https://wonju-gg.github.io/assets/GoldGloveView-DkHnF3li.js' } },
        true
      );
      // 구버전 index 청크 · 해시 CSS · 쿼리스트링 붙은 경로도 해시 청크면 제외
      win.dispatch(
        'error',
        { target: { tagName: 'SCRIPT', src: 'https://wonju-gg.github.io/assets/index-Bf-EIOWr.js' } },
        true
      );
      win.dispatch(
        'error',
        { target: { tagName: 'LINK', href: 'https://wonju-gg.github.io/assets/index-abc123.css?v=1' } },
        true
      );
      win.dispatch(
        'error',
        { target: { tagName: 'LINK', href: 'https://wonju-gg.github.io/assets/TeamView-Cw0SQFN_A.js' } },
        true
      );
      await flush();
      expect(labels()).toEqual([]);
      expect(posts()).toHaveLength(0);
    });
  });

  it('해시 없는 자산(/sw.js · /favicon.svg · /assets/app.js) 과 API 실패 · JS 에러는 계속 보고한다', async () => {
    const responses = [new Response('{}', { status: 500 })];
    await withMonitor({ responses }, async ({ win, analytics, labels }) => {
      // 해시 없는 자산 → 계속 보고
      win.dispatch(
        'error',
        { target: { tagName: 'SCRIPT', src: 'https://wonju-gg.github.io/sw.js' } },
        true
      );
      win.dispatch(
        'error',
        { target: { tagName: 'LINK', href: 'https://wonju-gg.github.io/favicon.svg' } },
        true
      );
      win.dispatch(
        'error',
        { target: { tagName: 'SCRIPT', src: 'https://wonju-gg.github.io/assets/app.js' } },
        true
      );
      // JS window.error
      win.dispatch('error', { message: 'TypeError: boom' }, false);
      // API 500 → 계속 보고
      await win.fetch('https://demo.supabase.co/rest/v1/team_lineups', { method: 'GET' });
      await flush();

      expect(labels()).toEqual([
        '[404/LOAD] SCRIPT /sw.js',
        '[404/LOAD] LINK /favicon.svg',
        '[404/LOAD] SCRIPT /assets/app.js',
        'TypeError: boom',
        '[API 500] GET /rest/v1/team_lineups'
      ]);
      // PUSH_FAIL 경로(같은 reportClientIssue('push', ...))도 그대로 동작
      expect(analytics.reportClientIssue('push', '[PUSH_FAIL] 1/12 codes=410')).toBe(true);
    });
  });
});

describe('installClientErrorTracking — 로컬 스킵 · cleanup', () => {
  it('localhost · 127.0.0.1 에서는 전송 0회이고 fetch 를 감싸지 않는다', async () => {
    for (const host of ['localhost', '127.0.0.1']) {
      const base = await setup({ hostname: host });
      const cleanup = base.analytics.installClientErrorTracking();
      try {
        expect(base.analytics.isLocalDev()).toBe(true);
        expect(base.win.fetch).toBe(base.fetchSpy);
        expect(base.analytics.reportClientIssue('api', '[API 500] GET /data/x.json')).toBe(false);
        base.analytics.trackClientError('boom');
        expect(base.posts()).toHaveLength(0);
        expect(base.win.listeners).toHaveLength(0);
      } finally {
        cleanup();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    }
  });

  it('cleanup 시 window.fetch 원복 + 모든 리스너 해제(2회 호출 안전)', async () => {
    const base = await setup({});
    const originalFetch = base.win.fetch;
    const cleanup = base.analytics.installClientErrorTracking();
    expect(base.win.fetch).not.toBe(originalFetch);
    expect(base.win.listeners.map((l) => `${l.type}:${l.capture}`).sort()).toEqual([
      'error:false',
      'error:true',
      'unhandledrejection:false'
    ]);
    cleanup();
    expect(base.win.fetch).toBe(originalFetch);
    expect(base.win.listeners).toEqual([]);
    expect(() => cleanup()).not.toThrow();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('TRACKING_ENABLED=false(로컬 DEV) 에서는 install 이 noop', async () => {
    const base = await setup({ dev: true });
    const originalFetch = base.win.fetch;
    const cleanup = base.analytics.installClientErrorTracking();
    expect(base.win.fetch).toBe(originalFetch);
    expect(base.win.listeners).toHaveLength(0);
    expect(base.analytics.reportClientIssue('api', '[API 500] GET /data/x.json')).toBe(false);
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});

describe('sendTeamLineupPush — HTTP 200 이어도 failed > 0 이면 [PUSH_FAIL] 보고', () => {
  const MOCK_SESSION = {
    accessToken: 'tok-test-123',
    refreshToken: 'ref-test-123',
    expiresAt: Date.now() + 3600_000,
    userId: '11111111-1111-4111-8111-111111111111',
    email: 'coach@example.com',
    nickname: '테스트감독'
  };

  it('failed > 0 → [PUSH_FAIL] failed/pushReady codes=... 1회(중복 차단) · failed 0 이면 미보고', async () => {
    const base = await setup({});
    try {
      const { sendTeamLineupPush } = await import('../teamLineup');
      const pushFetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: true,
              total_members: 18,
              push_ready: 12,
              sent: 11,
              failed: 1,
              cleaned: 0,
              failed_codes: [410]
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: true,
              total_members: 18,
              push_ready: 12,
              sent: 11,
              failed: 1,
              cleaned: 1,
              failed_codes: [410]
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: true,
              total_members: 18,
              push_ready: 12,
              sent: 12,
              failed: 0,
              cleaned: 0,
              failed_codes: []
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ ok: true, total_members: 2, push_ready: 2, sent: 0, failed: 2, cleaned: 0 }),
            { status: 200 }
          )
        );

      const opts = {
        baseUrl: 'https://demo.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: pushFetch as unknown as typeof fetch
      };

      const r1 = await sendTeamLineupPush(MOCK_SESSION, '123e4567-e89b-12d3-a456-426614174000', false, opts);
      expect(r1.ok).toBe(true);
      expect(r1.failed).toBe(1);
      await flush();

      let posts = base.posts();
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({
        event_type: 'client_error',
        label: '[PUSH_FAIL] 1/12 codes=410'
      });
      // 토큰 · 팀원 이름 · 구독주소 등 개인정보 없음
      expect(JSON.stringify(posts[0])).not.toContain('tok-test-123');
      expect(JSON.stringify(posts[0])).not.toContain('coach@example.com');

      // 같은 실패 키(failed/pushReady/codes) 재전송 → dedup 1회 유지
      await sendTeamLineupPush(MOCK_SESSION, '123e4567-e89b-12d3-a456-426614174000', true, opts);
      await flush();
      expect(base.posts()).toHaveLength(1);

      // failed 0 → 추가 보고 없음
      await sendTeamLineupPush(MOCK_SESSION, '123e4567-e89b-12d3-a456-426614174000', false, opts);
      await flush();
      expect(base.posts()).toHaveLength(1);

      // failed_codes 누락 → codes=none
      await sendTeamLineupPush(MOCK_SESSION, '123e4567-e89b-12d3-a456-426614174000', false, opts);
      await flush();
      posts = base.posts();
      expect(posts).toHaveLength(2);
      expect(posts[1].label).toBe('[PUSH_FAIL] 2/2 codes=none');
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});

describe('sanitizeErrorMessage / maskPathname — 개인정보·토큰 마스킹 단독 검증', () => {
  it('URL · 쿼리 · Authorization · JWT · 이메일 · 전화 · UUID · 12자 토큰을 지운다', async () => {
    const base = await setup({});
    try {
      const { sanitizeErrorMessage, maskPathname } = base.analytics;

      const s1 = sanitizeErrorMessage(
        'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature123 apikey=anon-secret'
      );
      expect(s1).not.toContain('eyJhbGciOiJIUzI1NiJ9');
      expect(s1).not.toContain('anon-secret');
      expect(s1).not.toContain('signature123');

      const s2 = sanitizeErrorMessage(
        'GET https://wonju-gg.github.io/?join=K7M3P9W2X4H8&token=abc failed for user@example.com 010-1234-5678'
      );
      expect(s2).not.toContain('K7M3P9W2X4H8');
      expect(s2).not.toContain('abc');
      expect(s2).not.toContain('user@example.com');
      expect(s2).not.toContain('010-1234-5678');
      expect(s2).toContain('[url]');

      expect(sanitizeErrorMessage('invite K7M3P9W2X4H8 leaked')).not.toContain('K7M3P9W2X4H8');
      expect(maskPathname('/rest/v1/team_members/123e4567-e89b-12d3-a456-426614174000')).toBe(
        '/rest/v1/team_members/:id'
      );
      expect(maskPathname('/join/WLV-4821')).toBe('/join/:token');
      expect(maskPathname('/join/K7M3P9W2X4H8')).toBe('/join/:token');
      expect(maskPathname('/data/games/recent_form/2026.json')).toBe('/data/games/recent_form/2026.json');
      expect(maskPathname('/data/invite/K7M3P9W2X4H8')).toBe('/data/invite/:token');
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
