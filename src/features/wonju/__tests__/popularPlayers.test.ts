import { describe, expect, it, vi } from 'vitest';
import {
  FEATURED_CHIP_LIMIT,
  POPULAR_PLAYERS_CACHE_KEY,
  POPULAR_PLAYERS_DAYS,
  POPULAR_PLAYERS_ENABLED,
  POPULAR_PLAYERS_LIMIT,
  POPULAR_PLAYERS_TTL_MS,
  loadPopularPlayers,
  loadPopularPlayersWithDeps,
  mergeFeaturedSearchChips,
  normalizePopularPlayers,
  readPopularPlayersCache,
  type PopularPlayer,
  type PopularPlayersStorage
} from '../popularPlayers';

class MemoryStorage implements PopularPlayersStorage {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
}

class ThrowingStorage implements PopularPlayersStorage {
  getItem(): string | null {
    throw new Error('storage blocked');
  }
  setItem(): void {
    throw new Error('storage blocked');
  }
}

const NOW = 1_800_000_000_000;

const P = (id: string, name: string, type: 'BATTER' | 'PITCHER', team: string) => ({
  id,
  name,
  type,
  seasons: [{ year: '2026', team }]
});

const ALL_PLAYERS = [
  P('A', '원영식', 'BATTER', 'WOLVES'),
  P('B', '이현우', 'BATTER', '라인업(LINE-UP)'),
  P('C', '김민범', 'BATTER', '평창쉬리야구단'),
  P('D', '김희현', 'BATTER', '노블레스'),
  P('E', '김한글', 'BATTER', 'WJ휴먼스'),
  P('F', '박종윤', 'BATTER', '원주크레인스'),
  P('G', '최고참', 'BATTER', '구단G'),
  P('H', '신인왕', 'PITCHER', '구단H'),
  P('A', '원영식', 'PITCHER', 'WOLVES') // 같은 ID 가 타자·투수 양쪽에 있는 경우(먼저 나온 타자 우선)
];

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  } as unknown as Response;
}

describe('mergeFeaturedSearchChips — 「🔥 인기」 실제 클릭 집계만(성적 폴백 없음)', () => {
  it('정상 인기 6명 — 클릭 인기 순서 그대로 6개', () => {
    const popular: PopularPlayer[] = [
      { player_id: 'F', hits: 36 },
      { player_id: 'C', hits: 19 },
      { player_id: 'B', hits: 18 },
      { player_id: 'D', hits: 12 },
      { player_id: 'E', hits: 10 },
      { player_id: 'A', hits: 6 }
    ];
    const out = mergeFeaturedSearchChips(popular, ALL_PLAYERS);
    expect(out).toHaveLength(6);
    expect(out.map((c) => c.id)).toEqual(['F', 'C', 'B', 'D', 'E', 'A']);
    expect(out[0]).toEqual({
      id: 'F',
      name: '박종윤',
      type: 'BATTER',
      team: '원주크레인스',
      tag: '원주크레인스'
    });
    // 성적 상위 전용 선수(G·H)는 클릭 집계에 없으면 절대 들어오지 않는다
    expect(out.some((c) => c.id === 'G' || c.id === 'H')).toBe(false);
  });

  it('클릭 0건(빈 배열) → [] — 폴백으로 채우지 않는다', () => {
    expect(mergeFeaturedSearchChips([], ALL_PLAYERS)).toEqual([]);
    expect(mergeFeaturedSearchChips(null as unknown as PopularPlayer[], ALL_PLAYERS)).toEqual([]);
  });

  it('인기 2명 → 2명만 반환 (모자란 칸을 성적 폴백으로 채우지 않는다)', () => {
    const popular: PopularPlayer[] = [
      { player_id: 'A', hits: 36 },
      { player_id: 'F', hits: 19 }
    ];
    const out = mergeFeaturedSearchChips(popular, ALL_PLAYERS);
    expect(out).toHaveLength(2);
    expect(out.map((c) => c.id)).toEqual(['A', 'F']);
  });

  it('중복 ID 제거 — 인기 배열에 같은 ID 가 여러 번, 데이터에 타자·투수 양쪽이 있어도 1번만', () => {
    const popular: PopularPlayer[] = [
      { player_id: 'A', hits: 36 },
      { player_id: 'A', hits: 20 },
      { player_id: ' C ', hits: 19 },
      { player_id: 'C', hits: 5 }
    ];
    const out = mergeFeaturedSearchChips(popular, ALL_PLAYERS);
    expect(out.filter((c) => c.id === 'A')).toHaveLength(1);
    expect(out.filter((c) => c.id === 'C')).toHaveLength(1);
    // 타자·투수 양쪽에 있는 A 는 먼저 나온 타자(BATTER) 로 매핑
    expect(out[0]).toMatchObject({ id: 'A', type: 'BATTER', name: '원영식' });
    expect(out.map((c) => c.id)).toEqual(['A', 'C']);
  });

  it('존재하지 않는 ID·빈 ID 스킵 — 매핑 성공분만 남고, 하나도 없으면 []', () => {
    const popular: PopularPlayer[] = [
      { player_id: 'UNKNOWN_1', hits: 99 },
      { player_id: 'A', hits: 36 },
      { player_id: '', hits: 10 },
      { player_id: 'UNKNOWN_2', hits: 50 }
    ];
    const out = mergeFeaturedSearchChips(popular, ALL_PLAYERS);
    expect(out.map((c) => c.id)).toEqual(['A']);
    expect(out.some((c) => c.name === '이름 미상')).toBe(false);
    // 존재하지 않는 ID 뿐이면 빈 배열(폴백 없음)
    expect(mergeFeaturedSearchChips([{ player_id: 'NOPE', hits: 3 }], ALL_PLAYERS)).toEqual([]);
  });

  it('최대 6개 — 인기 8명이어도 상위 6명에서 자른다', () => {
    const popular: PopularPlayer[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((id, i) => ({
      player_id: id,
      hits: 100 - i
    }));
    const out = mergeFeaturedSearchChips(popular, ALL_PLAYERS);
    expect(out).toHaveLength(FEATURED_CHIP_LIMIT);
    expect(out.map((c) => c.id)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });

  it('limit 을 직접 지정하면 그 개수에서 자른다', () => {
    const popular: PopularPlayer[] = ['A', 'B', 'C'].map((id, i) => ({ player_id: id, hits: 10 - i }));
    expect(mergeFeaturedSearchChips(popular, ALL_PLAYERS, 2).map((c) => c.id)).toEqual(['A', 'B']);
  });

  it('팀명이 비어 있으면 tag 는 인기 타자/인기 투수 로 폴백', () => {
    const noTeam = [
      { id: 'X', name: '무소속 타자', type: 'BATTER', seasons: [{ year: '2026', team: '' }] },
      { id: 'Y', name: '무소속 투수', type: 'PITCHER', seasons: [] }
    ];
    const out = mergeFeaturedSearchChips(
      [
        { player_id: 'X', hits: 3 },
        { player_id: 'Y', hits: 2 }
      ],
      noTeam
    );
    expect(out[0]).toMatchObject({ id: 'X', name: '무소속 타자', type: 'BATTER', tag: '인기 타자' });
    expect(out[1]).toMatchObject({ id: 'Y', name: '무소속 투수', type: 'PITCHER', tag: '인기 투수' });
  });
});

describe('normalizePopularPlayers — 응답 방어', () => {
  it('배열이 아니면 null (dict · 문자열 · null)', () => {
    expect(normalizePopularPlayers({ player_id: 'A', hits: 1 })).toBeNull();
    expect(normalizePopularPlayers('[]')).toBeNull();
    expect(normalizePopularPlayers(null)).toBeNull();
    expect(normalizePopularPlayers(undefined)).toBeNull();
    expect(normalizePopularPlayers(42)).toBeNull();
  });

  it('빈 배열은 정상 빈 배열, 유효 항목이 0개인 비어 있지 않은 배열은 비정상(null)', () => {
    expect(normalizePopularPlayers([])).toEqual([]);
    expect(normalizePopularPlayers([{ foo: 'bar' }])).toBeNull();
    expect(normalizePopularPlayers([{ player_id: 'A', hits: 0 }])).toBeNull();
  });

  it('잘못된 항목만 버리고 유효 항목은 남긴다 · 중복 ID 제거 · limit 컷', () => {
    const raw = [
      { player_id: 'A', hits: 36 },
      { player_id: 'A', hits: 30 },
      { player_id: '', hits: 5 },
      { player_id: 'x'.repeat(121), hits: 5 },
      { player_id: 'B', hits: -1 },
      { player_id: 'C', hits: 'not-a-number' },
      { player_id: 'D', hits: 7.6 },
      null,
      'junk',
      { player_id: 'E', hits: 2 }
    ];
    expect(normalizePopularPlayers(raw)).toEqual([
      { player_id: 'A', hits: 36 },
      { player_id: 'D', hits: 8 },
      { player_id: 'E', hits: 2 }
    ]);
    expect(normalizePopularPlayers(raw, 1)).toEqual([{ player_id: 'A', hits: 36 }]);
  });
});

describe('sessionStorage 60초 캐시(v2) — readPopularPlayersCache', () => {
  it('캐시 키는 v2, TTL 은 60초(1분)', () => {
    expect(POPULAR_PLAYERS_CACHE_KEY).toBe('wgg:popular-players:v2');
    expect(POPULAR_PLAYERS_TTL_MS).toBe(60 * 1000);
  });

  it('TTL(60초) 안의 캐시는 그대로 읽고, 만료·미래·깨진 값은 null', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      POPULAR_PLAYERS_CACHE_KEY,
      JSON.stringify({ fetchedAt: NOW - 59 * 1000, items: [{ player_id: 'A', hits: 36 }] })
    );
    expect(readPopularPlayersCache(storage, NOW)).toEqual([{ player_id: 'A', hits: 36 }]);

    // 정확히 TTL 경계(60초)까지는 유효, 1ms 라도 넘으면 만료
    storage.setItem(
      POPULAR_PLAYERS_CACHE_KEY,
      JSON.stringify({ fetchedAt: NOW - POPULAR_PLAYERS_TTL_MS, items: [{ player_id: 'A', hits: 36 }] })
    );
    expect(readPopularPlayersCache(storage, NOW)).toEqual([{ player_id: 'A', hits: 36 }]);
    storage.setItem(
      POPULAR_PLAYERS_CACHE_KEY,
      JSON.stringify({ fetchedAt: NOW - POPULAR_PLAYERS_TTL_MS - 1, items: [{ player_id: 'A', hits: 36 }] })
    );
    expect(readPopularPlayersCache(storage, NOW)).toBeNull();

    // 미래 시각 60초 초과 → 무효
    storage.setItem(
      POPULAR_PLAYERS_CACHE_KEY,
      JSON.stringify({ fetchedAt: NOW + 61_000, items: [{ player_id: 'A', hits: 36 }] })
    );
    expect(readPopularPlayersCache(storage, NOW)).toBeNull();

    // 깨진 JSON · items 비정상 · 저장소 예외 → null
    storage.setItem(POPULAR_PLAYERS_CACHE_KEY, '{not json');
    expect(readPopularPlayersCache(storage, NOW)).toBeNull();
    storage.setItem(POPULAR_PLAYERS_CACHE_KEY, JSON.stringify({ fetchedAt: NOW, items: { a: 1 } }));
    expect(readPopularPlayersCache(storage, NOW)).toBeNull();
    expect(readPopularPlayersCache(new ThrowingStorage(), NOW)).toBeNull();
    expect(readPopularPlayersCache(null, NOW)).toBeNull();
  });

  it('구버전 v1 캐시 키는 더 이상 읽지 않는다(10분 캐시 무효화)', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      'wgg:popular-players:v1',
      JSON.stringify({ fetchedAt: NOW - 1000, items: [{ player_id: 'A', hits: 36 }] })
    );
    expect(readPopularPlayersCache(storage, NOW)).toBeNull();
  });

  it('빈 배열 캐시도 유효한 캐시로 읽는다', () => {
    const storage = new MemoryStorage();
    storage.setItem(POPULAR_PLAYERS_CACHE_KEY, JSON.stringify({ fetchedAt: NOW, items: [] }));
    expect(readPopularPlayersCache(storage, NOW)).toEqual([]);
  });
});

describe('loadPopularPlayersWithDeps — RPC 호출 · 캐시 · 조용한 폴백', () => {
  const validRows = [
    { player_id: 'A', hits: 36 },
    { player_id: 'B', hits: 18 }
  ];

  it('캐시 히트 시 fetch 0회 — 60초 안에는 새로고침·탭 이동 중복 호출 0', async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      POPULAR_PLAYERS_CACHE_KEY,
      JSON.stringify({ fetchedAt: NOW - 30_000, items: validRows })
    );
    const fetchImpl = vi.fn();
    const out = await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage,
      now: NOW
    });
    expect(out).toEqual(validRows);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('캐시 없음 → POST /rest/v1/rpc/get_popular_players + {p_days:14,p_limit:6} + anon 키 헤더, 성공 시 60초 캐시 저장', async () => {
    const storage = new MemoryStorage();
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(validRows);
    });
    const out = await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co/',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage,
      now: NOW
    });
    expect(out).toEqual(validRows);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://example.supabase.co/rest/v1/rpc/get_popular_players');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      p_days: POPULAR_PLAYERS_DAYS,
      p_limit: POPULAR_PLAYERS_LIMIT
    });
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.apikey).toBe('anon-key');
    expect(headers.Authorization).toBe('Bearer anon-key');
    expect(headers['Content-Type']).toBe('application/json');
    // 캐시 저장 확인
    const cached = JSON.parse(storage.getItem(POPULAR_PLAYERS_CACHE_KEY) as string);
    expect(cached.fetchedAt).toBe(NOW);
    expect(cached.items).toEqual(validRows);
    // 60초 안의 두 번째 호출은 캐시 히트 → fetch 추가 0
    await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage,
      now: NOW + 1000
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    // 60초가 지나면 다시 RPC 호출(1분 뒤 실시간 재집계)
    await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage,
      now: NOW + POPULAR_PLAYERS_TTL_MS + 1
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('구버전 v1 캐시만 있어도 무시하고 새로 RPC 를 호출한다', async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      'wgg:popular-players:v1',
      JSON.stringify({ fetchedAt: NOW - 1000, items: [{ player_id: 'OLD', hits: 99 }] })
    );
    const fetchImpl = vi.fn(async () => jsonResponse(validRows));
    const out = await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage,
      now: NOW
    });
    expect(out).toEqual(validRows);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('200 빈 배열 → [] 를 60초 캐시해서 같은 세션에서 다시 호출하지 않는다', async () => {
    const storage = new MemoryStorage();
    const fetchImpl = vi.fn(async () => jsonResponse([]));
    const first = await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage,
      now: NOW
    });
    expect(first).toEqual([]);
    const second = await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage,
      now: NOW + 1000
    });
    expect(second).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    // 60초 뒤에는 다시 조회한다
    await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage,
      now: NOW + POPULAR_PLAYERS_TTL_MS + 1
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('404(RPC 미생성) · 401 · 403 · 500 → 조용히 [] (예외 0 · 캐시 안 함)', async () => {
    for (const status of [404, 401, 403, 500]) {
      const storage = new MemoryStorage();
      const fetchImpl = vi.fn(async () => jsonResponse({ code: 'PGRST202', message: 'not found' }, status));
      const out = await loadPopularPlayersWithDeps({
        baseUrl: 'https://example.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        storage,
        now: NOW
      });
      expect(out).toEqual([]);
      expect(storage.getItem(POPULAR_PLAYERS_CACHE_KEY)).toBeNull();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it('네트워크 실패(fetch reject) · json 파싱 실패 → 조용히 []', async () => {
    const storage = new MemoryStorage();
    const rejecting = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      loadPopularPlayersWithDeps({
        baseUrl: 'https://example.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: rejecting as unknown as typeof fetch,
        storage,
        now: NOW
      })
    ).resolves.toEqual([]);
    expect(storage.getItem(POPULAR_PLAYERS_CACHE_KEY)).toBeNull();

    const badJson = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('bad json');
      }
    })) as unknown as typeof fetch;
    await expect(
      loadPopularPlayersWithDeps({
        baseUrl: 'https://example.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: badJson,
        storage,
        now: NOW
      })
    ).resolves.toEqual([]);
  });

  it('비정상 응답(dict 등) → 조용히 [] · 캐시 안 함', async () => {
    const storage = new MemoryStorage();
    for (const body of [{ error: 'nope' }, 'oops', null, 123]) {
      const fetchImpl = vi.fn(async () => jsonResponse(body));
      const out = await loadPopularPlayersWithDeps({
        baseUrl: 'https://example.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        storage,
        now: NOW
      });
      expect(out).toEqual([]);
      expect(storage.getItem(POPULAR_PLAYERS_CACHE_KEY)).toBeNull();
    }
  });

  it('타임아웃(AbortController) → 조용히 []', async () => {
    const storage = new MemoryStorage();
    const hanging = vi.fn((_url: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });
    const out = await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: hanging as unknown as typeof fetch,
      storage,
      now: NOW,
      timeoutMs: 15
    });
    expect(out).toEqual([]);
    expect(storage.getItem(POPULAR_PLAYERS_CACHE_KEY)).toBeNull();
  });

  it('저장소가 막힌 환경에서도 결과는 정상 반환', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(validRows));
    const out = await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage: new ThrowingStorage(),
      now: NOW
    });
    expect(out).toEqual(validRows);
  });

  it('baseUrl·anonKey 미설정 → 즉시 [] (fetch 0회)', async () => {
    const fetchImpl = vi.fn();
    const out = await loadPopularPlayersWithDeps({
      baseUrl: '',
      anonKey: '',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage: new MemoryStorage(),
      now: NOW
    });
    expect(out).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('loadPopularPlayers — DEV·미설정 가드', () => {
  it('로컬 개발/미설정 빌드에서는 fetch 를 부르지 않고 즉시 []', async () => {
    // Vitest(import.meta.env.DEV=true) 또는 env 미설정 — 어느 쪽이든 호출 0회 · []
    expect(POPULAR_PLAYERS_ENABLED).toBe(false);
    const originalFetch = globalThis.fetch;
    const spy = vi.fn();
    globalThis.fetch = spy as unknown as typeof fetch;
    try {
      await expect(loadPopularPlayers(NOW)).resolves.toEqual([]);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
