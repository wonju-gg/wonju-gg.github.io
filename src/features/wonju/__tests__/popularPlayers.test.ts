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
import type { SearchChipItem } from '../searchSuggestions';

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

const FALLBACK: SearchChipItem[] = [
  { id: 'B', name: '이현우', type: 'BATTER', team: '라인업(LINE-UP)', tag: 'OPS 1.933' },
  { id: 'G', name: '최고참', type: 'BATTER', team: '구단G', tag: 'OPS 1.100' },
  { id: 'H', name: '신인왕', type: 'PITCHER', team: '구단H', tag: 'ERA 2.10' },
  { id: 'C', name: '김민범', type: 'BATTER', team: '평창쉬리야구단', tag: 'OPS 1.000' },
  { id: 'D', name: '김희현', type: 'BATTER', team: '노블레스', tag: 'OPS 0.950' },
  { id: 'E', name: '김한글', type: 'BATTER', team: 'WJ휴먼스', tag: '주목 타자' }
];

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  } as unknown as Response;
}

describe('mergeFeaturedSearchChips — 「🔥 인기」 실시간 병합', () => {
  it('정상 인기 6명 — 클릭 인기 순서 그대로 6개, 폴백 미사용', () => {
    const popular: PopularPlayer[] = [
      { player_id: 'F', hits: 36 },
      { player_id: 'C', hits: 19 },
      { player_id: 'B', hits: 18 },
      { player_id: 'D', hits: 12 },
      { player_id: 'E', hits: 10 },
      { player_id: 'A', hits: 6 }
    ];
    const out = mergeFeaturedSearchChips(FALLBACK, popular, ALL_PLAYERS);
    expect(out).toHaveLength(6);
    expect(out.map((c) => c.id)).toEqual(['F', 'C', 'B', 'D', 'E', 'A']);
    expect(out[0]).toEqual({
      id: 'F',
      name: '박종윤',
      type: 'BATTER',
      team: '원주크레인스',
      tag: '원주크레인스'
    });
    // 폴백 전용 선수(G·H)는 안 들어온다
    expect(out.some((c) => c.id === 'G' || c.id === 'H')).toBe(false);
  });

  it('인기 2명 + 성적 폴백 4명 — 인기 선수가 앞에, 폴백은 같은 선수(id)를 빼고 채운다', () => {
    const popular: PopularPlayer[] = [
      { player_id: 'A', hits: 36 },
      { player_id: 'F', hits: 19 }
    ];
    const out = mergeFeaturedSearchChips(FALLBACK, popular, ALL_PLAYERS);
    expect(out).toHaveLength(6);
    expect(out.slice(0, 2).map((c) => c.id)).toEqual(['A', 'F']);
    // 폴백에서 B·G·H·C 4명 (FALLBACK[5]=E 까지 6칸)
    expect(out.slice(2).map((c) => c.id)).toEqual(['B', 'G', 'H', 'C']);
    // 인기 선수가 폴백에도 있어도(F 는 폴백에 없고, B 는 폴백에 있음) 중복 0
    const withB: PopularPlayer[] = [{ player_id: 'B', hits: 18 }];
    const outB = mergeFeaturedSearchChips(FALLBACK, withB, ALL_PLAYERS);
    expect(outB).toHaveLength(6);
    expect(outB[0].id).toBe('B');
    expect(outB.filter((c) => c.id === 'B')).toHaveLength(1);
    expect(outB.map((c) => c.id)).toEqual(['B', 'G', 'H', 'C', 'D', 'E']);
  });

  it('중복 ID 제거 — 인기 배열에 같은 ID 가 여러 번, 데이터에 타자·투수 양쪽이 있어도 1번만', () => {
    const popular: PopularPlayer[] = [
      { player_id: 'A', hits: 36 },
      { player_id: 'A', hits: 20 },
      { player_id: ' C ', hits: 19 },
      { player_id: 'C', hits: 5 }
    ];
    const out = mergeFeaturedSearchChips(FALLBACK, popular, ALL_PLAYERS);
    expect(out.filter((c) => c.id === 'A')).toHaveLength(1);
    expect(out.filter((c) => c.id === 'C')).toHaveLength(1);
    // 타자·투수 양쪽에 있는 A 는 먼저 나온 타자(BATTER) 로 매핑
    expect(out[0]).toMatchObject({ id: 'A', type: 'BATTER', name: '원영식' });
    expect(out.slice(0, 2).map((c) => c.id)).toEqual(['A', 'C']);
    expect(out).toHaveLength(6);
  });

  it('존재하지 않는 ID 스킵 — 데이터에 없는 선수는 조용히 건너뛰고 폴백으로 채운다', () => {
    const popular: PopularPlayer[] = [
      { player_id: 'UNKNOWN_1', hits: 99 },
      { player_id: 'A', hits: 36 },
      { player_id: '', hits: 10 },
      { player_id: 'UNKNOWN_2', hits: 50 }
    ];
    const out = mergeFeaturedSearchChips(FALLBACK, popular, ALL_PLAYERS);
    expect(out).toHaveLength(6);
    expect(out.map((c) => c.id)).toEqual(['A', 'B', 'G', 'H', 'C', 'D']);
    expect(out.some((c) => c.name === '이름 미상')).toBe(false);
  });

  it('빈 배열 → 기존 성적 폴백과 100% 동일', () => {
    const out = mergeFeaturedSearchChips(FALLBACK, [], ALL_PLAYERS);
    expect(out).toEqual(FALLBACK);
    expect(out).toHaveLength(FEATURED_CHIP_LIMIT);
    // 존재하지 않는 ID 뿐이어도 폴백과 동일
    const outUnknown = mergeFeaturedSearchChips(
      FALLBACK,
      [{ player_id: 'NOPE', hits: 3 }],
      ALL_PLAYERS
    );
    expect(outUnknown).toEqual(FALLBACK);
  });

  it('최대 6개 — 인기 8명이어도 6개에서 자른다', () => {
    const popular: PopularPlayer[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((id, i) => ({
      player_id: id,
      hits: 100 - i
    }));
    const out = mergeFeaturedSearchChips(FALLBACK, popular, ALL_PLAYERS);
    expect(out).toHaveLength(6);
    expect(out.map((c) => c.id)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });

  it('팀명이 비어 있으면 tag 는 인기 타자/인기 투수 로 폴백', () => {
    const noTeam = [
      { id: 'X', name: '무소속 타자', type: 'BATTER', seasons: [{ year: '2026', team: '' }] },
      { id: 'Y', name: '무소속 투수', type: 'PITCHER', seasons: [] }
    ];
    const out = mergeFeaturedSearchChips(
      [],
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

describe('sessionStorage 10분 캐시 — readPopularPlayersCache', () => {
  it('TTL 안의 캐시는 그대로 읽고, 만료·미래·깨진 값은 null', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      POPULAR_PLAYERS_CACHE_KEY,
      JSON.stringify({ fetchedAt: NOW - 9 * 60 * 1000, items: [{ player_id: 'A', hits: 36 }] })
    );
    expect(readPopularPlayersCache(storage, NOW)).toEqual([{ player_id: 'A', hits: 36 }]);

    // TTL(10분) 초과 → 만료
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

  it('캐시 히트 시 fetch 0회 — 새로고침·탭 이동 중복 호출 0', async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      POPULAR_PLAYERS_CACHE_KEY,
      JSON.stringify({ fetchedAt: NOW - 60_000, items: validRows })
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

  it('캐시 없음 → POST /rest/v1/rpc/get_popular_players + {p_days:14,p_limit:6} + anon 키 헤더, 성공 시 10분 캐시 저장', async () => {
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
    // 두 번째 호출은 캐시 히트 → fetch 추가 0
    await loadPopularPlayersWithDeps({
      baseUrl: 'https://example.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage,
      now: NOW + 1000
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('200 빈 배열 → [] 를 캐시해서 같은 세션에서 다시 호출하지 않는다', async () => {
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
