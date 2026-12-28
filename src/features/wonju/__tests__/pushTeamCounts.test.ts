import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  PUSH_TEAM_COUNTS_FALLBACK,
  PUSH_TEAM_COUNTS_RPC,
  buildPushTeamNameLookup,
  fetchPushTeamCounts,
  mapPushTeamCounts,
  normalizePushTeamCounts
} from '../analytics';
import { normalizeEmblemManifest, type EmblemManifest } from '../schedule';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  } as unknown as Response;
}

const OFFICIAL = {
  offense: [
    { season: 2025, club_id: '3085', team: 'OLD WOLVES', league_norm: '북원' },
    { season: 2026, club_id: '3085', team: 'WOLVES', league_norm: '북원' },
    { season: 2026, club_id: '39876', team: '노블레스', league_norm: '북원' },
    { season: 2026, club_id: '42133', team: '원주크레인스', league_norm: '북원' },
    { season: 2026, club_id: '37461', team: '원주다저스', league_norm: '영서' }
  ],
  defense: [
    { season: 2026, club_id: '3085', team: 'WOLVES', league_norm: '북원' },
    { season: 2025, club_id: '39876', team: 'OLD NOBLESSE', league_norm: '북원' }
  ]
};

const MANIFEST = normalizeEmblemManifest({
  clubs: {
    '3085': {
      name: '원주만도사회인야구단',
      names: ['원주만도사회인야구단', 'WOLVES', '원주 Wolves'],
      src: '/emblems/3085.webp'
    },
    '39876': { name: '노블레스', names: ['노블레스'], src: '/emblems/39876.webp' },
    '42133': { name: '원주트윈스', names: ['원주트윈스', '원주크레인스'], src: '/emblems/42133.webp' },
    '37461': { name: '원주다저스', names: ['원주다저스'], src: '/emblems/37461.webp' }
  },
  nameIndex: {
    wolves: '3085',
    원주만도사회인야구단: '3085',
    노블레스: '39876',
    원주트윈스: '42133',
    원주크레인스: '42133',
    원주다저스: '37461'
  }
}) as EmblemManifest;

describe('normalizePushTeamCounts — 응답 파싱', () => {
  it('정상 응답 — 팀별 기기 수 내림차순(같으면 team_id 순)으로 정렬하고 총 기기 수를 보존한다', () => {
    const out = normalizePushTeamCounts({
      total_devices: 13,
      teams: [
        { team_id: '39876', devices: 5 },
        { team_id: '37461', devices: 8 },
        { team_id: '3085', devices: 8 }
      ]
    });
    expect(out).toEqual({
      total_devices: 13,
      teams: [
        { team_id: '3085', devices: 8 },
        { team_id: '37461', devices: 8 },
        { team_id: '39876', devices: 5 }
      ]
    });
  });

  it('같은 team_id 는 합산 · 잘못된 항목은 버림 · 숫자 문자열 devices 허용 · 반올림', () => {
    const out = normalizePushTeamCounts({
      total_devices: '9',
      teams: [
        { team_id: '3085', devices: 3 },
        { team_id: ' 3085 ', devices: 2.4 },
        { team_id: '', devices: 9 },
        { team_id: 'x'.repeat(81), devices: 1 },
        { team_id: '39876', devices: 0 },
        { team_id: '39876', devices: -2 },
        { team_id: '39876', devices: 'not-a-number' },
        { team_id: '37461', devices: '4' },
        null,
        'junk',
        ['array']
      ]
    });
    expect(out).toEqual({
      total_devices: 9,
      teams: [
        { team_id: '3085', devices: 5 },
        { team_id: '37461', devices: 4 }
      ]
    });
  });

  it('endpoint · p256dh · auth 같은 여분 필드는 절대 남기지 않는다(개인정보 0건)', () => {
    const out = normalizePushTeamCounts({
      total_devices: 1,
      endpoint: 'https://push.example/should-not-leak',
      p256dh: 'P256DH_SECRET',
      auth: 'AUTH_SECRET',
      teams: [
        {
          team_id: '3085',
          devices: 1,
          endpoint: 'https://push.example/leak',
          p256dh: 'KEY',
          auth: 'SECRET'
        }
      ]
    });
    expect(out).toEqual({ total_devices: 1, teams: [{ team_id: '3085', devices: 1 }] });
    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain('endpoint');
    expect(serialized).not.toContain('p256dh');
    expect(serialized).not.toContain('auth');
    expect(serialized).not.toContain('push.example');
    expect(serialized).not.toContain('SECRET');
  });

  it('total 0 + 빈 teams → 정상 빈 요약', () => {
    expect(normalizePushTeamCounts({ total_devices: 0, teams: [] })).toEqual({
      total_devices: 0,
      teams: []
    });
  });

  it('비정상 응답(객체 아님 · 필드 누락 · 타입 오류 · 음수) → null', () => {
    const bad: unknown[] = [
      null,
      undefined,
      'text',
      42,
      [],
      {},
      { total_devices: 5 },
      { teams: [] },
      { total_devices: -1, teams: [] },
      { total_devices: 'abc', teams: [] },
      { total_devices: Number.NaN, teams: [] },
      { total_devices: 1, teams: 'nope' },
      { total_devices: 1, teams: { a: 1 } }
    ];
    for (const raw of bad) {
      expect(normalizePushTeamCounts(raw)).toBeNull();
    }
  });
});

describe('buildPushTeamNameLookup + mapPushTeamCounts — 팀명 매핑 · 내림차순 정렬', () => {
  const lookup = buildPushTeamNameLookup(OFFICIAL, MANIFEST);

  it('최신 시즌 공식 팀명 우선 — 3085 → WOLVES, `WOLVES 8대 · 노블레스 5대` 요약 1줄', () => {
    const mapped = mapPushTeamCounts(
      {
        total_devices: 13,
        teams: [
          { team_id: '39876', devices: 5 },
          { team_id: '3085', devices: 8 }
        ]
      },
      lookup
    );
    expect(mapped.totalDevices).toBe(13);
    expect(mapped.teams).toEqual([
      { teamId: '3085', teamName: 'WOLVES', devices: 8 },
      { teamId: '39876', teamName: '노블레스', devices: 5 }
    ]);
    expect(mapped.line).toBe('WOLVES 8대 · 노블레스 5대');
  });

  it('팀명으로 저장된 team_id · 과거 별칭도 공식 팀명으로 합쳐진다', () => {
    const mapped = mapPushTeamCounts(
      {
        total_devices: 7,
        teams: [
          { team_id: 'wolves', devices: 2 },
          { team_id: '원주만도사회인야구단', devices: 1 },
          { team_id: '원주크레인스', devices: 3 },
          { team_id: '37461', devices: 4 }
        ]
      },
      lookup
    );
    expect(mapped.teams).toHaveLength(3);
    const byName = new Map(mapped.teams.map((t) => [t.teamName, t.devices]));
    expect(byName.get('WOLVES')).toBe(3);
    expect(byName.get('원주크레인스')).toBe(3);
    expect(byName.get('원주다저스')).toBe(4);
    expect(mapped.teams.map((t) => t.devices)).toEqual([4, 3, 3]);
    expect(mapped.teams[0].teamName).toBe('원주다저스');
  });

  it('매핑에 없는 team_id 는 그대로 표시하고, 40자를 넘으면 말줄임한다', () => {
    const mapped = mapPushTeamCounts(
      {
        total_devices: 3,
        teams: [
          { team_id: '새팀', devices: 2 },
          { team_id: 'A'.repeat(50), devices: 1 }
        ]
      },
      lookup
    );
    expect(mapped.teams.map((t) => t.teamName)).toEqual(['새팀', `${'A'.repeat(39)}…`]);
  });

  it('공식 랭킹이 없어도 엠블럼 매니페스트로 매핑 · 둘 다 없으면 ID 그대로', () => {
    const manifestOnly = buildPushTeamNameLookup(null, MANIFEST);
    const mappedManifest = mapPushTeamCounts(
      { total_devices: 1, teams: [{ team_id: '3085', devices: 1 }] },
      manifestOnly
    );
    expect(mappedManifest.teams[0].teamName).toBe('원주만도사회인야구단');

    const empty = buildPushTeamNameLookup(null, null);
    const mappedRaw = mapPushTeamCounts(
      { total_devices: 1, teams: [{ team_id: '3085', devices: 1 }] },
      empty
    );
    expect(mappedRaw.teams[0].teamName).toBe('3085');
  });

  it('빈 집계 → teams [] · line ""', () => {
    const mapped = mapPushTeamCounts({ total_devices: 0, teams: [] }, lookup);
    expect(mapped).toEqual({ totalDevices: 0, teams: [], line: '' });
  });
});

describe('fetchPushTeamCounts — RPC 호출 · 404/403 폴백', () => {
  const validBody = {
    total_devices: 13,
    teams: [
      { team_id: '39876', devices: 5 },
      { team_id: '3085', devices: 8 }
    ]
  };

  it('200 정상 — POST /rest/v1/rpc/get_push_team_counts · 관리자 액세스 토큰 Bearer · apikey · body {}', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(validBody);
    });
    const out = await fetchPushTeamCounts('admin-access-token', {
      baseUrl: 'https://example.supabase.co/',
      apikey: 'anon-key',
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    expect(out).toEqual({
      total_devices: 13,
      teams: [
        { team_id: '3085', devices: 8 },
        { team_id: '39876', devices: 5 }
      ]
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://example.supabase.co/rest/v1/rpc/get_push_team_counts');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({});
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.apikey).toBe('anon-key');
    expect(headers.Authorization).toBe('Bearer admin-access-token');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('404(RPC 미실행 · PGRST202) → null (예외 0)', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ code: 'PGRST202', message: 'Could not find the function public.get_push_team_counts' }, 404)
    );
    await expect(
      fetchPushTeamCounts('token', {
        baseUrl: 'https://example.supabase.co',
        apikey: 'anon-key',
        fetchImpl: fetchImpl as unknown as typeof fetch
      })
    ).resolves.toBeNull();
  });

  it('403(forbidden · 42501) · 401 · 500 → null (예외 0)', async () => {
    for (const status of [401, 403, 500]) {
      const fetchImpl = vi.fn(async () =>
        jsonResponse({ code: status === 403 ? '42501' : '', message: 'forbidden' }, status)
      );
      await expect(
        fetchPushTeamCounts('token', {
          baseUrl: 'https://example.supabase.co',
          apikey: 'anon-key',
          fetchImpl: fetchImpl as unknown as typeof fetch
        })
      ).resolves.toBeNull();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it('네트워크 실패 · json 파싱 실패 · 비정상 응답 → null', async () => {
    const rejecting = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      fetchPushTeamCounts('token', {
        baseUrl: 'https://example.supabase.co',
        apikey: 'anon-key',
        fetchImpl: rejecting as unknown as typeof fetch
      })
    ).resolves.toBeNull();

    const badJson = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('bad json');
      }
    })) as unknown as typeof fetch;
    await expect(
      fetchPushTeamCounts('token', {
        baseUrl: 'https://example.supabase.co',
        apikey: 'anon-key',
        fetchImpl: badJson
      })
    ).resolves.toBeNull();

    for (const body of [[], 'oops', null, { teams: [] }]) {
      const fetchImpl = vi.fn(async () => jsonResponse(body));
      await expect(
        fetchPushTeamCounts('token', {
          baseUrl: 'https://example.supabase.co',
          apikey: 'anon-key',
          fetchImpl: fetchImpl as unknown as typeof fetch
        })
      ).resolves.toBeNull();
    }
  });

  it('토큰 없음 · baseUrl/apikey 없음 → fetch 0회 · null', async () => {
    const fetchImpl = vi.fn();
    await expect(
      fetchPushTeamCounts('   ', {
        baseUrl: 'https://example.supabase.co',
        apikey: 'anon-key',
        fetchImpl: fetchImpl as unknown as typeof fetch
      })
    ).resolves.toBeNull();
    await expect(
      fetchPushTeamCounts('token', {
        baseUrl: '',
        apikey: 'anon-key',
        fetchImpl: fetchImpl as unknown as typeof fetch
      })
    ).resolves.toBeNull();
    await expect(
      fetchPushTeamCounts('token', {
        baseUrl: 'https://example.supabase.co',
        apikey: '',
        fetchImpl: fetchImpl as unknown as typeof fetch
      })
    ).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('타임아웃(AbortController) → null', async () => {
    const hanging = vi.fn((_url: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });
    await expect(
      fetchPushTeamCounts('token', {
        baseUrl: 'https://example.supabase.co',
        apikey: 'anon-key',
        fetchImpl: hanging as unknown as typeof fetch,
        timeoutMs: 15
      })
    ).resolves.toBeNull();
  });
});

describe('SQL 문서 · 관리자 전용 가드(anon 노출 0건)', () => {
  it('RPC 상수 · 폴백 문구', () => {
    expect(PUSH_TEAM_COUNTS_RPC).toBe('get_push_team_counts');
    expect(PUSH_TEAM_COUNTS_FALLBACK).toBe('팀별 구독 집계 SQL 실행 후 표시됩니다');
  });

  it('docs/web-push-supabase-setup.md — SECURITY DEFINER · search_path · 관리자 이메일 · 권한 회수/부여', () => {
    const doc = readFileSync('docs/web-push-supabase-setup.md', 'utf8');
    expect(doc).toContain('create or replace function public.get_push_team_counts()');
    expect(doc).toContain('security definer');
    expect(doc).toContain('set search_path = public, pg_temp');
    expect(doc).toContain("auth.role() is distinct from 'authenticated'");
    expect(doc).toContain("raise exception 'forbidden'");
    expect(doc).toContain("(auth.jwt() ->> 'email') is distinct from '<ADMIN_EMAIL>'");
    expect(doc).toContain('revoke all on function public.get_push_team_counts() from public, anon;');
    expect(doc).toContain('grant execute on function public.get_push_team_counts() to authenticated;');
    expect(doc).toContain("'total_devices'");
    expect(doc).toContain('unnest(s.team_ids)');
    // 관리자 이메일은 플레이스홀더만 — 1-1단계 섹션에 실제 이메일 하드코딩 금지
    const secStart = doc.indexOf('## 1-1단계');
    const secEnd = doc.indexOf('## 2단계', secStart);
    expect(secStart).toBeGreaterThanOrEqual(0);
    expect(secEnd).toBeGreaterThan(secStart);
    const section = doc.slice(secStart, secEnd);
    expect(section).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  });

  it('get_push_team_counts 함수 본문은 endpoint · p256dh · auth 를 조회/반환하지 않는다', () => {
    const doc = readFileSync('docs/web-push-supabase-setup.md', 'utf8');
    const start = doc.indexOf('create or replace function public.get_push_team_counts()');
    expect(start).toBeGreaterThanOrEqual(0);
    const bodyStart = doc.indexOf('as $$', start);
    const bodyEnd = doc.indexOf('$$;', bodyStart);
    expect(bodyStart).toBeGreaterThanOrEqual(0);
    expect(bodyEnd).toBeGreaterThan(bodyStart);
    const fnBody = doc.slice(bodyStart, bodyEnd);
    expect(fnBody).not.toMatch(/endpoint/i);
    expect(fnBody).not.toMatch(/p256dh/i);
    expect(fnBody).not.toMatch(/s\.auth\b/i);
    expect(fnBody).not.toMatch(/select\s+\*/i);
  });

  it('FeedbackModal — 관리자(로그인 + 방문 통계 탭)에서만 호출 · 폴백 1줄', () => {
    const src = readFileSync('src/features/wonju/components/FeedbackModal.tsx', 'utf8');
    expect(src).toContain('data-testid="admin-push-team-counts"');
    expect(src).toContain('data-testid="push-team-fallback"');
    expect(src).toContain('{PUSH_TEAM_COUNTS_FALLBACK}');
    expect(src).toContain('fetchPushTeamCounts(token)');
    // 방문 통계 탭 effect — 관리자 세션 + list pane + analytics 탭에서만 불러온다
    expect(src).toContain('if (!open || pane !== "list" || !session || adminTab !== "analytics")');
  });
});
