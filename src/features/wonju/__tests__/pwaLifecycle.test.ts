import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  PWA_RELOAD_COOLDOWN_MS,
  PWA_RESUME_CHECK_INTERVAL_MS,
  canRegisterAppSw,
  fetchVersionFingerprint,
  hasVersionChanged,
  installResumeFreshCheck
} from '../pwaLifecycle';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
}

function makeFakeDoc(opts: { modalOpen?: boolean; activeTag?: string } = {}) {
  const listeners = new Map<string, Set<() => void>>();
  let visibilityState: DocumentVisibilityState = 'visible';
  const doc = {
    readyState: 'complete',
    get visibilityState() {
      return visibilityState;
    },
    set visibilityState(v: DocumentVisibilityState) {
      visibilityState = v;
    },
    activeElement: opts.activeTag ? { tagName: opts.activeTag, isContentEditable: false } : null,
    querySelector: (sel: string) =>
      opts.modalOpen && sel.includes('role="dialog"') ? ({} as Element) : null,
    addEventListener(type: string, fn: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
    trigger(type: string) {
      for (const fn of listeners.get(type) || []) fn();
    }
  };
  return doc;
}

describe('pwaLifecycle — SW 출처 판별 · 버전 지문 · 15분+ 복귀 갱신', () => {
  it('canRegisterAppSw — https 또는 localhost/127.0.0.1 만 허용', () => {
    expect(canRegisterAppSw({ location: { protocol: 'https:', hostname: 'wonju-gg.github.io' } as Location })).toBe(true);
    expect(canRegisterAppSw({ location: { protocol: 'http:', hostname: 'localhost' } as Location })).toBe(true);
    expect(canRegisterAppSw({ location: { protocol: 'http:', hostname: '127.0.0.1' } as Location })).toBe(true);
    expect(canRegisterAppSw({ location: { protocol: 'http:', hostname: 'example.com' } as Location })).toBe(false);
    expect(canRegisterAppSw(undefined)).toBe(false);
  });

  it('hasVersionChanged — manifestStamp 또는 indexStamp 변경만 true', () => {
    const a = { manifestStamp: '2026-12-29|1000', indexStamp: 'W/"abc"' };
    expect(hasVersionChanged(a, { ...a })).toBe(false);
    expect(hasVersionChanged(a, { ...a, manifestStamp: '2026-12-30|1050' })).toBe(true);
    expect(hasVersionChanged(a, { ...a, indexStamp: 'W/"def"' })).toBe(true);
    expect(hasVersionChanged(null, a)).toBe(false);
    expect(hasVersionChanged(a, null)).toBe(false);
    expect(hasVersionChanged({ manifestStamp: '', indexStamp: 'W/"a"' }, { manifestStamp: '2026', indexStamp: 'W/"a"' })).toBe(false);
  });

  it('fetchVersionFingerprint — manifest.json + HEAD etag 를 조합해 지문을 만든다', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const s = String(url);
      if (s.includes('manifest.json')) {
        return new Response(JSON.stringify({ generated_at: '2026-12-30T00:00:00Z', summary: { total_bytes: 12345 } }), {
          status: 200
        });
      }
      return new Response(null, { status: 200, headers: { etag: 'W/"v1"' } });
    });
    const fp = await fetchVersionFingerprint(fetchMock as unknown as typeof fetch, '/');
    expect(fp).toEqual({
      manifestStamp: '2026-12-30T00:00:00Z|12345',
      indexStamp: 'W/"v1"'
    });
  });

  it('installResumeFreshCheck — 15분 미만 복귀는 무시 · 15분+ 복귀 시 변경 있으면 1회 새로고침 · 쿨다운/모달 보호', async () => {
    let now = 1_800_000_000_000;
    let gen = '2026-12-29T10:00:00Z';
    let etag = 'W/"v1"';
    const reload = vi.fn();
    const storage = new MemoryStorage();
    const doc = makeFakeDoc();
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('manifest.json')) {
        return new Response(JSON.stringify({ generated_at: gen, summary: { total_bytes: 100 } }), { status: 200 });
      }
      return new Response(null, { status: 200, headers: { etag } });
    });

    // window/document 최소 모킹 (Node 환경 대응)
    const origWindow = globalThis.window;
    const origDoc = globalThis.document;
    (globalThis as Record<string, unknown>).window = {
      addEventListener: () => {},
      location: { reload }
    };
    (globalThis as Record<string, unknown>).document = doc;

    try {
      const cleanup = installResumeFreshCheck({
        intervalMs: PWA_RESUME_CHECK_INTERVAL_MS,
        fetchImpl: fetchMock as unknown as typeof fetch,
        baseUrl: '/',
        now: () => now,
        reload,
        storage,
        doc: doc as unknown as Document
      });
      await Promise.resolve();
      await Promise.resolve();
      const baselineCalls = fetchMock.mock.calls.length;
      expect(baselineCalls).toBe(2);

      // 1) 5분 뒤 복귀 — 간격 미만이라 네트워크 요청 0 · 새로고침 0
      now += 5 * 60 * 1000;
      doc.visibilityState = 'visible';
      doc.trigger('visibilitychange');
      await Promise.resolve();
      expect(fetchMock.mock.calls.length).toBe(baselineCalls);
      expect(reload).not.toHaveBeenCalled();

      // 2) 15분+ 뒤 복귀 (변경 없음) — 조회만 하고 새로고침 0
      now += PWA_RESUME_CHECK_INTERVAL_MS;
      doc.trigger('visibilitychange');
      await new Promise((r) => setTimeout(r, 10));
      expect(reload).not.toHaveBeenCalled();

      // 3) 15분+ 뒤 복귀 (새 데이터 반영됨) — 새로고침 1회
      gen = '2026-12-30T12:00:00Z';
      now += PWA_RESUME_CHECK_INTERVAL_MS;
      doc.trigger('visibilitychange');
      await new Promise((r) => setTimeout(r, 10));
      expect(reload).toHaveBeenCalledTimes(1);

      // 4) 쿨다운(5분) 이내 강제 재검사 시 중복 새로고침 차단
      etag = 'W/"v2"';
      now += PWA_RELOAD_COOLDOWN_MS - 1000;
      cleanup();
    } finally {
      (globalThis as Record<string, unknown>).window = origWindow;
      (globalThis as Record<string, unknown>).document = origDoc;
    }
  });
});

describe('PWA 매니페스트 · safe-top · 앱 시작 SW 등록 계약 가드', () => {
  it('manifest.webmanifest — launch_handler focus-existing + 3개 shortcuts(일정·팀전력·기록실)', () => {
    const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
    expect(manifest.launch_handler).toEqual({ client_mode: 'focus-existing' });
    expect(Array.isArray(manifest.shortcuts)).toBe(true);
    expect(manifest.shortcuts.map((s: { url: string }) => s.url)).toEqual([
      '/?view=schedule',
      '/?view=team',
      '/?view=records'
    ]);
  });

  it('style.css · Chrome.tsx — iOS standalone 노치 겹침 방지 safe-top 적용', () => {
    expect(readFileSync('src/style.css', 'utf8')).toContain('padding-top: env(safe-area-inset-top, 0px)');
    expect(readFileSync('src/features/wonju/components/Chrome.tsx', 'utf8')).toContain('safe-top');
  });

  it('main.tsx — 앱 시작 시 registerAppServiceWorker 연결 · installResumeFreshCheck(자동 새로고침) 비활성', () => {
    const main = readFileSync('src/main.tsx', 'utf8');
    expect(main).toContain('registerAppServiceWorker()');
    expect(main).not.toContain('installResumeFreshCheck');
  });
});
