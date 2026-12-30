import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';

// public/sw.js 를 정적으로 읽어 문자열만 맞춰 보는 대신, 실제로 평가(new Function)한 뒤
// 등록된 push · notificationclick 핸들러를 그대로 호출해 same-origin 보안 가드의
// "실제 동작"을 검증한다.
//   · notificationclick: data.url 을 new URL(target, self.location.origin) 로 파싱하고
//     same-origin(http/https)일 때만 열며, 외부 URL · javascript: · data: · 깨진 문자열은
//     new URL('/', self.location.origin).href 로 폴백한다.
//   · push: icon · badge 는 상대경로 또는 same-origin(http/https)만 허용하고
//     외부 절대 URL 등은 '/icons/icon-192.png' · '/icons/badge-96.png' 기본값으로 폴백한다.
//  Vitest 작업 디렉터리 = 저장소 루트

const SW_PATH = 'public/sw.js';
const ORIGIN = 'https://wonju-gg.github.io';
const HOME = `${ORIGIN}/`;

type Listener = (event: Record<string, unknown>) => void;

type ShownNotification = { title: string; options: Record<string, unknown> };

type FakeWindow = {
  url: string;
  focus?: () => Promise<string>;
};

type SwHarness = {
  listeners: Map<string, Listener[]>;
  opened: string[];
  focused: string[];
  shown: ShownNotification[];
  windows: FakeWindow[];
  dispatchPush: (raw?: unknown, opts?: { hasData?: boolean }) => Promise<ShownNotification | undefined>;
  dispatchClick: (data?: unknown) => Promise<{ closed: boolean }>;
};

function loadServiceWorker(origin = ORIGIN): SwHarness {
  const listeners = new Map<string, Listener[]>();
  const opened: string[] = [];
  const focused: string[] = [];
  const shown: ShownNotification[] = [];
  const windows: FakeWindow[] = [];

  const self = {
    location: { origin },
    addEventListener(type: string, fn: Listener) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    skipWaiting: () => Promise.resolve(),
    clients: {
      claim: () => Promise.resolve(),
      matchAll: async () => windows,
      openWindow: async (url: string) => {
        opened.push(url);
        return null;
      }
    },
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
      }
    }
  };

  const source = readFileSync(SW_PATH, 'utf8');
  // public/sw.js 를 수정 없이 Service Worker 전역(self)만 주입해 실제로 실행한다.
  new Function('self', source)(self);

  return {
    listeners,
    opened,
    focused,
    shown,
    windows,
    async dispatchPush(raw, opts) {
      let pending: Promise<unknown> | undefined;
      const hasData = opts?.hasData ?? raw !== undefined;
      const data = hasData
        ? {
            json: () => {
              // 텍스트 폴백 검증: 문자열을 넘기면 JSON 파싱이 실패하는 상황을 만든다
              if (typeof raw === 'string') throw new SyntaxError('invalid json');
              return raw;
            },
            text: () => (typeof raw === 'string' ? raw : JSON.stringify(raw))
          }
        : null;
      for (const fn of listeners.get('push') || []) {
        fn({
          data,
          waitUntil(p: Promise<unknown>) {
            pending = p;
          }
        });
      }
      await pending;
      return shown[shown.length - 1];
    },
    async dispatchClick(data) {
      let closed = false;
      let pending: Promise<unknown> | undefined;
      for (const fn of listeners.get('notificationclick') || []) {
        fn({
          notification: {
            data,
            close() {
              closed = true;
            }
          },
          waitUntil(p: Promise<unknown>) {
            pending = p;
          }
        });
      }
      await pending;
      return { closed };
    }
  };
}

function addWindow(sw: SwHarness, url: string) {
  sw.windows.push({
    url,
    focus: async () => {
      sw.focused.push(url);
      return url;
    }
  });
}

describe('public/sw.js — notificationclick URL same-origin 가드', () => {
  let sw: SwHarness;
  beforeEach(() => {
    sw = loadServiceWorker();
  });

  it('정상 상대 경로 `/` → same-origin 루트를 연다', async () => {
    const { closed } = await sw.dispatchClick({ url: '/' });
    expect(closed).toBe(true);
    expect(sw.opened).toEqual([HOME]);
  });

  it('정상 상대 경로 `/?view=schedule` → 해당 URL을 그대로 연다', async () => {
    await sw.dispatchClick({ url: '/?view=schedule' });
    expect(sw.opened).toEqual([`${ORIGIN}/?view=schedule`]);
  });

  it('data.url 이 없으면(same-origin) `/` 를 연다', async () => {
    await sw.dispatchClick({});
    await sw.dispatchClick(undefined);
    await sw.dispatchClick({ url: '' });
    expect(sw.opened).toEqual([HOME, HOME, HOME]);
  });

  it('same-origin 절대 URL 은 허용한다', async () => {
    await sw.dispatchClick({ url: `${ORIGIN}/?view=records` });
    expect(sw.opened).toEqual([`${ORIGIN}/?view=records`]);
  });

  it('외부 URL 은 same-origin `/` 로 폴백한다 (evil.example · 프로토콜 상대 · 서브도메인 위장 · http 다운그레이드)', async () => {
    const hostile = [
      'https://evil.example',
      'https://evil.example/phish?view=schedule',
      '//evil.example/x',
      'https://wonju-gg.github.io.evil.example/',
      'https://wonju-gg.github.io@evil.example/',
      'http://wonju-gg.github.io/'
    ];
    for (const target of hostile) {
      const local = loadServiceWorker();
      await local.dispatchClick({ url: target });
      expect(local.opened, target).toEqual([HOME]);
    }
  });

  it('javascript: · data: 스킴은 차단하고 `/` 로 폴백한다', async () => {
    const hostile = [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html;charset=utf-8,<script>alert(1)</script>',
      'data:image/svg+xml,<svg onload=alert(1)>'
    ];
    for (const target of hostile) {
      const local = loadServiceWorker();
      await local.dispatchClick({ url: target });
      expect(local.opened, target).toEqual([HOME]);
    }
  });

  it('깨진 URL 문자열(파싱 예외)은 `/` 로 폴백한다', async () => {
    for (const target of ['http://[', 'https://%', 'http://[::1']) {
      const local = loadServiceWorker();
      await local.dispatchClick({ url: target });
      expect(local.opened, target).toEqual([HOME]);
    }
  });

  it('URL 이 문자열이 아니면 `/` 로 폴백한다', async () => {
    for (const raw of [null, 123, { href: 'https://evil.example' }]) {
      const local = loadServiceWorker();
      await local.dispatchClick({ url: raw });
      expect(local.opened).toEqual([HOME]);
    }
  });

  it('가드 기준은 실행 중인 self.location.origin 이다 (하드코딩 아님)', async () => {
    const local = loadServiceWorker('http://127.0.0.1:4173');
    await local.dispatchClick({ url: '/?view=schedule' });
    await local.dispatchClick({ url: 'https://wonju-gg.github.io/' });
    expect(local.opened).toEqual(['http://127.0.0.1:4173/?view=schedule', 'http://127.0.0.1:4173/']);
  });

  it('열린 탭이 있으면 같은 URL 탭을 포커스하고 새 창은 열지 않는다', async () => {
    addWindow(sw, HOME);
    await sw.dispatchClick({ url: 'https://evil.example' });
    expect(sw.opened).toEqual([]);
    expect(sw.focused).toEqual([HOME]);
  });

  it('정상 경로 클릭은 해당 URL의 열린 탭을 포커스한다', async () => {
    addWindow(sw, HOME);
    addWindow(sw, `${ORIGIN}/?view=schedule`);
    await sw.dispatchClick({ url: '/?view=schedule' });
    expect(sw.opened).toEqual([]);
    expect(sw.focused).toEqual([`${ORIGIN}/?view=schedule`]);
  });

  it('다른 경로의 같은 앱(same-origin) 창이 열려 있으면 새 창 대신 navigate + focus 로 재사용한다', async () => {
    const navigated: string[] = [];
    sw.windows.push({
      url: HOME,
      focus: async () => {
        sw.focused.push(HOME);
        return HOME;
      },
      navigate: async (nextUrl: string) => {
        navigated.push(nextUrl);
        return {
          focus: async () => {
            sw.focused.push(nextUrl);
            return nextUrl;
          }
        };
      }
    } as FakeWindow);
    await sw.dispatchClick({ url: '/?view=schedule' });
    expect(sw.opened).toEqual([]);
    expect(navigated).toEqual([`${ORIGIN}/?view=schedule`]);
    expect(sw.focused).toEqual([`${ORIGIN}/?view=schedule`]);
  });
});

describe('public/sw.js — push icon · badge same-origin 가드 + 기존 동작 유지', () => {
  let sw: SwHarness;
  beforeEach(() => {
    sw = loadServiceWorker();
  });

  it('payload 가 없으면 기존 기본값 + 즉시 알림 옵션(silent=false · vibrate · timestamp)을 채운다', async () => {
    const shown = await sw.dispatchPush(undefined, { hasData: false });
    expect(shown).toEqual({
      title: 'WONJU.GG',
      options: {
        body: '',
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        tag: 'wonju-gg-game',
        renotify: true,
        silent: false,
        vibrate: [200, 100, 200],
        timestamp: expect.any(Number),
        data: { url: '/' }
      }
    });
  });

  it('앱이 열려 있을 때 postMessage(WGG_PUSH_RECEIVED)로 same-origin URL 만 안전하게 전달한다', async () => {
    const posted: unknown[] = [];
    sw.windows.push({
      url: `${ORIGIN}/`,
      // @ts-expect-error postMessage is invoked on open WindowClient
      postMessage(msg: unknown) {
        posted.push(msg);
      }
    });
    await sw.dispatchPush({
      title: '⚾ WOLVES 선발 오더지',
      body: '내 자리: 4번 타자',
      url: 'https://evil.example.com/phish'
    });
    expect(posted).toEqual([
      {
        type: 'WGG_PUSH_RECEIVED',
        title: '⚾ WOLVES 선발 오더지',
        body: '내 자리: 4번 타자',
        url: HOME
      }
    ]);
  });

  it('상대경로 icon · badge 와 title · body · url 은 그대로 유지한다', async () => {
    const shown = await sw.dispatchPush({
      title: '⚾ 이번 주말 WOLVES 경기 일정',
      body: '3월 13일 (토) 09:00 · 태장 2구장 · 1루(홈) vs 노블레스',
      url: '/?view=schedule',
      icon: '/icons/custom-192.png',
      badge: '/icons/custom-badge.png'
    });
    expect(shown).toMatchObject({
      title: '⚾ 이번 주말 WOLVES 경기 일정',
      options: {
        body: '3월 13일 (토) 09:00 · 태장 2구장 · 1루(홈) vs 노블레스',
        icon: '/icons/custom-192.png',
        badge: '/icons/custom-badge.png',
        data: { url: '/?view=schedule' }
      }
    });
  });

  it('same-origin 절대 URL icon · badge 는 허용한다', async () => {
    const shown = await sw.dispatchPush({
      icon: `${ORIGIN}/icons/custom-192.png`,
      badge: `${ORIGIN}/icons/custom-badge.png`
    });
    expect(shown?.options.icon).toBe(`${ORIGIN}/icons/custom-192.png`);
    expect(shown?.options.badge).toBe(`${ORIGIN}/icons/custom-badge.png`);
  });

  it('외부 절대 URL icon · badge 는 각각 기본값으로 폴백한다', async () => {
    const cases: [string, string][] = [
      ['https://evil.example/icon.png', 'https://cdn.evil.example/badge.png'],
      ['//evil.example/icon.png', '//evil.example/badge.png']
    ];
    for (const [icon, badge] of cases) {
      const local = loadServiceWorker();
      const shown = await local.dispatchPush({ icon, badge });
      expect(shown?.options.icon, icon).toBe('/icons/icon-192.png');
      expect(shown?.options.badge, badge).toBe('/icons/badge-96.png');
    }
  });

  it('javascript: · data: 스킴 icon · badge 는 기본값으로 폴백한다', async () => {
    const shown = await sw.dispatchPush({
      icon: 'javascript:alert(1)',
      badge: 'data:image/png;base64,AAAA'
    });
    expect(shown?.options.icon).toBe('/icons/icon-192.png');
    expect(shown?.options.badge).toBe('/icons/badge-96.png');
  });

  it('깨진 문자열 · 비문자열 · 빈 값 icon · badge 도 기본값으로 폴백한다', async () => {
    for (const raw of ['http://[', 'https://%', 42, { bad: true }, '   ', '']) {
      const local = loadServiceWorker();
      const shown = await local.dispatchPush({ icon: raw, badge: raw });
      expect(shown?.options.icon).toBe('/icons/icon-192.png');
      expect(shown?.options.badge).toBe('/icons/badge-96.png');
    }
  });

  it('push 텍스트 폴백 유지 — JSON 이 아니면 body = 텍스트 · 기본 icon/badge', async () => {
    const shown = await sw.dispatchPush('주말 경기 알림');
    expect(shown).toMatchObject({
      title: 'WONJU.GG',
      options: {
        body: '주말 경기 알림',
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        data: { url: '/' }
      }
    });
  });

  it('fetch 이벤트는 가로채지 않는다 — 리스너는 install · activate · push · notificationclick 뿐', () => {
    expect([...sw.listeners.keys()].sort()).toEqual(['activate', 'install', 'notificationclick', 'push']);
    expect(sw.listeners.has('fetch')).toBe(false);
  });
});
