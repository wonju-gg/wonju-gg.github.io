import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  buildRosterTeams,
  isDbInviteToken,
  isValidJoinToken,
  parseJoinCode
} from '../adminLineup';
import {
  MY_TEAM_MEMBER_CACHE_KEY,
  TEAM_LINEUP_MESSAGES,
  applyAttendanceTap,
  clearMyTeamMemberCache,
  createEmptyTeamLineupSlots,
  describeMemberRoleLabel,
  fetchInviteDetails,
  fetchInvitePreview,
  fetchMyTeamMemberships,
  fetchTeamMembers,
  findMemberLineupRole,
  formatTeamLineupShareText,
  joinTeamByInvite,
  loadCachedMyTeamMemberState,
  loadMyTeamMemberCache,
  mergeRosterWithMembers,
  parseLineupParam,
  saveMyTeamMemberCache,
  sendTeamLineupPush,
  syncMemberPushWithMyTeams,
  type TeamLineupRecord,
  type TeamMemberRecord
} from '../teamLineup';
import {
  resignOfficerRole,
  updateMyOfficerPush,
  type KakaoSession
} from '../officerAuth';
import {
  MEMBER_JOIN_MANUAL_ROSTER_NOTE,
  MEMBER_JOIN_MANUAL_TAKEN_NOTE,
  findManualNameConflict,
  normalizeMemberNameKey
} from '../components/MemberJoinModal';

const MOCK_SESSION: KakaoSession = {
  accessToken: 'tok-test-123',
  refreshToken: 'ref-test-123',
  expiresAt: Date.now() + 3600_000,
  userId: '11111111-1111-4111-8111-111111111111',
  email: 'coach@example.com',
  nickname: '테스트감독'
};

describe('buildRosterTeams — 동명이인 player_id 분리', () => {
  it('같은 팀의 서로 다른 player_id 동명이인(예: 머스틴스 이상헌 #26 · #99)은 별도 선수로 유지', () => {
    const teams = buildRosterTeams(
      [
        {
          id: 'E61975BE6F011A32D4AEBF9F51AC2255',
          name: '이상헌',
          type: 'BATTER',
          backNumber: '26',
          seasons: [{ year: '2026', name: '이상헌', team: '머스틴스', league: '영서리그', backNumber: '26' }]
        },
        {
          id: 'FB9FE117947BBCE49FAD4E88512948C5',
          name: '이상헌',
          type: 'BATTER',
          backNumber: '99',
          seasons: [{ year: '2026', name: '이상헌', team: '머스틴스', league: '영서리그', backNumber: '99' }]
        }
      ],
      '2026'
    );
    expect(teams).toHaveLength(1);
    expect(teams[0].players).toHaveLength(2);
    expect(teams[0].players.map((p) => `${p.name}#${p.backNumber}`)).toEqual(['이상헌#26', '이상헌#99']);
    expect(teams[0].players.map((p) => p.playerId)).toEqual([
      'E61975BE6F011A32D4AEBF9F51AC2255',
      'FB9FE117947BBCE49FAD4E88512948C5'
    ]);
  });
});

describe('초대 토큰 & 딥링크 파싱', () => {
  it('DB 12자 토큰과 레거시 WLV-4821 모두 파싱하고 7자 오타는 차단', () => {
    expect(isDbInviteToken('K7M3P9W2X4H8')).toBe(true);
    expect(isDbInviteToken('WLV-4821')).toBe(false);
    expect(isValidJoinToken('K7M3P9W2X4H8')).toBe(true);
    expect(isValidJoinToken('WLV-4821')).toBe(true);
    expect(parseJoinCode('?join=k7m3p9w2x4h8')).toBe('K7M3P9W2X4H8');
    expect(parseJoinCode('?join=WLV4821')).toBeNull();
  });

  it('parseLineupParam — UUID 형식만 통과', () => {
    const id = '123e4567-e89b-12d3-a456-426614174000';
    expect(parseLineupParam(`?lineup=${id}`)).toBe(id);
    expect(parseLineupParam('?lineup=not-a-uuid')).toBeNull();
    expect(parseLineupParam('')).toBeNull();
  });
});

describe('현장 출석순 채우기(applyAttendanceTap) & 동명이인 개인 매칭', () => {
  it('도착한 선수를 누른 순서대로 1~9번 자동 채우고 다시 누르면 당겨서 취소', () => {
    let slots = createEmptyTeamLineupSlots();
    const p1 = { playerId: 'PID-1', name: '이상헌', backNumber: '26' };
    const p2 = { playerId: 'PID-2', name: '이상헌', backNumber: '99' };
    const p3 = { playerId: 'PID-3', name: '홍길동', backNumber: '7' };

    slots = applyAttendanceTap(slots, p1);
    slots = applyAttendanceTap(slots, p2);
    slots = applyAttendanceTap(slots, p3);
    expect(slots.slice(0, 3).map((s) => `${s.playerId}:${s.name}`)).toEqual([
      'PID-1:이상헌',
      'PID-2:이상헌',
      'PID-3:홍길동'
    ]);

    // p2 취소 → p3가 2번으로 당겨짐
    slots = applyAttendanceTap(slots, p2);
    expect(slots.slice(0, 3).map((s) => s.playerId)).toEqual(['PID-1', 'PID-3', null]);
  });

  it('findMemberLineupRole — 동명이인이라도 playerId 기준으로 본인 타순만 정확히 매칭', () => {
    const slots = createEmptyTeamLineupSlots();
    slots[0] = { playerId: 'PID-26', name: '이상헌', backNumber: '26', position: 'CF' };
    slots[3] = { playerId: 'PID-99', name: '이상헌', backNumber: '99', position: '1B' };
    const lineup = { slots, pitcherId: 'PID-P', pitcherName: '김투수' };

    const r26 = findMemberLineupRole(lineup, { playerId: 'PID-26', playerName: '이상헌' });
    const r99 = findMemberLineupRole(lineup, { playerId: 'PID-99', playerName: '이상헌' });
    const rBench = findMemberLineupRole(lineup, { playerId: 'PID-OTHER', playerName: '이상헌' });
    const rPitcher = findMemberLineupRole(lineup, { playerId: 'PID-P', playerName: '김투수' });

    expect(describeMemberRoleLabel(r26)).toBe('1번 타자 · 중견수(CF)');
    expect(describeMemberRoleLabel(r99)).toBe('4번 타자 · 1루수(1B)');
    expect(describeMemberRoleLabel(rBench)).toBe('대기 명단');
    expect(describeMemberRoleLabel(rPitcher)).toBe('선발 투수(P)');
  });

  it('formatTeamLineupShareText — 카톡 공유용 [수정] 표기·상대·타순 포함', () => {
    const slots = createEmptyTeamLineupSlots();
    slots[0] = { playerId: 'p1', name: '원영식', backNumber: '17', position: 'SS' };
    const txt = formatTeamLineupShareText({
      teamName: 'WOLVES',
      gameDate: '2027-03-14',
      gameTime: '10:00',
      field: '태장 2구장',
      side: '1루(홈)',
      opponent: '노블레스',
      pitcherName: '이현우',
      slots,
      revised: true
    });
    expect(txt).toContain('[수정] ⚾ WOLVES 선발 오더지');
    expect(txt).toContain('상대: 노블레스');
    expect(txt).toContain('1번 SS · 원영식 #17');
    expect(txt).toContain('선발 P · 이현우');
  });
});

describe('Supabase 팀원 가입 & 즉시발송 API 클라이언트', () => {
  it('fetchInvitePreview & fetchInviteDetails 정상 응답 파싱', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ valid: true, team_id: '3372', team_name: 'WOLVES' }), {
          status: 200
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            valid: true,
            team_id: '3372',
            team_name: 'WOLVES',
            taken_player_ids: ['PID-TAKEN'],
            my_membership: null
          }),
          { status: 200 }
        )
      );

    const pv = await fetchInvitePreview('K7M3P9W2X4H8', {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: mockFetch as unknown as typeof fetch
    });
    expect(pv).toEqual({ valid: true, teamId: '3372', teamName: 'WOLVES' });

    const dt = await fetchInviteDetails(MOCK_SESSION, 'K7M3P9W2X4H8', {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: mockFetch as unknown as typeof fetch
    });
    expect(dt.ok).toBe(true);
    if (dt.ok) {
      expect(dt.details.takenPlayerIds).toEqual(['PID-TAKEN']);
    }
  });

  it('joinTeamByInvite — 이미 선점된 선수(PLAYER_ALREADY_TAKEN)면 명확한 한글 에러 반환', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'PLAYER_ALREADY_TAKEN' }), { status: 400 })
    );
    const res = await joinTeamByInvite(
      MOCK_SESSION,
      { token: 'K7M3P9W2X4H8', playerId: 'PID-1', playerName: '원영식', backNumber: '17' },
      {
        baseUrl: 'https://demo.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('taken');
      expect(res.message).toBe(TEAM_LINEUP_MESSAGES.playerAlreadyTaken);
    }
  });

  it('sendTeamLineupPush — 200 성공 요약 & 429 쿨다운 처리', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, total_members: 18, push_ready: 12, sent: 11, failed: 1, cleaned: 1 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, error: 'COOLDOWN', wait_seconds: 42 }), {
          status: 429
        })
      );

    const okRes = await sendTeamLineupPush(MOCK_SESSION, '123e4567-e89b-12d3-a456-426614174000', false, {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: mockFetch as unknown as typeof fetch
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.sent).toBe(11);
    expect(okRes.message).toContain('18명 중 알림 켜진 11명');

    const coolRes = await sendTeamLineupPush(MOCK_SESSION, '123e4567-e89b-12d3-a456-426614174000', true, {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: mockFetch as unknown as typeof fetch
    });
    expect(coolRes.ok).toBe(false);
    expect(coolRes.status).toBe(429);
    expect(coolRes.message).toContain('42초');
  });
});

describe('MemberJoinModal 직접 입력 이름 중복 차단 — 공식 로스터 · 이미 등록된 선수', () => {
  const ROSTER = [
    { name: '원영식', playerId: 'p-won', backNumber: '17', pitcher: false },
    { name: '이상헌', playerId: 'p-lee-26', backNumber: '26', pitcher: true },
    { name: '이상헌', playerId: 'p-lee-99', backNumber: '99', pitcher: false },
    { name: 'Kim Min', playerId: 'p-kim', backNumber: '3', pitcher: false }
  ];
  const TAKEN = new Set(['p-won']);

  it('정규화 — 앞뒤·내부 공백 제거 + 대소문자 무시', () => {
    expect(normalizeMemberNameKey('  원 영 식  ')).toBe('원영식');
    expect(normalizeMemberNameKey('Kim  Min')).toBe('kimmin');
    expect(normalizeMemberNameKey('')).toBe('');
  });

  it('이미 등록(선접)된 공식 선수 이름 — 원영식 / 공백 포함 — taken 차단', () => {
    expect(findManualNameConflict('원영식', ROSTER, TAKEN)).toBe('taken');
    expect(findManualNameConflict('  원영식 ', ROSTER, TAKEN)).toBe('taken');
    expect(findManualNameConflict('원 영 식', ROSTER, TAKEN)).toBe('taken');
    expect(findManualNameConflict(' 원  영  식 ', ROSTER, TAKEN)).toBe('taken');
  });

  it('미선접 공식 로스터 이름 — 김철수·동명이인·대소문자 포함 — roster 차단', () => {
    expect(findManualNameConflict('이상헌', ROSTER, TAKEN)).toBe('roster');
    expect(findManualNameConflict(' 이상 헌 ', ROSTER, TAKEN)).toBe('roster');
    expect(findManualNameConflict('  김 민 ', ROSTER, TAKEN)).toBeNull();
    expect(findManualNameConflict('kim min', ROSTER, TAKEN)).toBe('roster');
    expect(findManualNameConflict('KIM  MIN', ROSTER, TAKEN)).toBe('roster');
  });

  it('동명이인 중 한 명이라도 선접됐으면 taken · 로스터에 없는 신입 이름만 null 허용', () => {
    expect(findManualNameConflict('이상헌', ROSTER, new Set(['p-lee-99']))).toBe('taken');
    expect(findManualNameConflict('홍길동', ROSTER, TAKEN)).toBeNull();
    expect(findManualNameConflict('원영식2', ROSTER, TAKEN)).toBeNull();
    expect(findManualNameConflict('   ', ROSTER, TAKEN)).toBeNull();
    expect(findManualNameConflict('원영식', [], TAKEN)).toBeNull();
  });

  it('이미 등록된 팀원 이름과 같으면 taken 차단(로스터 밖 수동 등록 이름 포함)', () => {
    expect(findManualNameConflict('홍길동', ROSTER, TAKEN, ['홍길동'])).toBe('taken');
    expect(findManualNameConflict(' 홍 길 동 ', ROSTER, TAKEN, ['홍길동'])).toBe('taken');
    expect(findManualNameConflict('신입생', ROSTER, TAKEN, ['홍길동'])).toBeNull();
  });

  it('안내 문구 · 컴포넌트 소스 가드 — 입력칸 아래 차단 안내 + handleSubmit 차단', () => {
    expect(MEMBER_JOIN_MANUAL_TAKEN_NOTE).toBe(
      '이미 등록된 선수 이름이에요. 본인이라면 기존 계정으로 로그인하거나 팀 운영진에게 문의해 주세요.'
    );
    expect(MEMBER_JOIN_MANUAL_ROSTER_NOTE).toBe(
      '공식 로스터에 있는 이름이에요. 위 명단에서 직접 선택해 주세요.'
    );
    const comp = readFileSync('src/features/wonju/components/MemberJoinModal.tsx', 'utf8');
    expect(comp).toContain('data-testid="member-join-manual-conflict"');
    expect(comp).toContain('role="alert"');
    expect(comp).toContain('findManualNameConflict(manualName, players, blockedPlayerIds, existingMemberNames)');
    expect(comp).toContain('Boolean(manualConflict)');
    // handleSubmit 안에서 직접 입력 가드가 네트워크 호출(joinTeamByInvite)보다 먼저다
    const submitAt = comp.indexOf('const handleSubmit = useCallback(async () => {');
    expect(submitAt).toBeGreaterThan(-1);
    const guardAt = comp.indexOf('findManualNameConflict(', submitAt);
    const rpcAt = comp.indexOf('joinTeamByInvite(', submitAt);
    expect(guardAt).toBeGreaterThan(submitAt);
    expect(guardAt).toBeLessThan(rpcAt);
  });
});

describe('본인 권한 내려놓기(resignOfficerRole) & 대기 중 알림 사후 연결(updateMyOfficerPush)', () => {
  it('resignOfficerRole — 성공(true) · 이미 해제(false) · 401 만료 처리', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('true', { status: 200 }))
      .mockResolvedValueOnce(new Response('false', { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 401 }));

    const r1 = await resignOfficerRole(MOCK_SESSION, '55aa0fd3-2722-46b7-acdd-00c8923d31fa', {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: mockFetch as unknown as typeof fetch
    });
    expect(r1.ok).toBe(true);

    const r2 = await resignOfficerRole(MOCK_SESSION, '55aa0fd3-2722-46b7-acdd-00c8923d31fa', {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: mockFetch as unknown as typeof fetch
    });
    expect(r2.ok).toBe(false);

    const r3 = await resignOfficerRole(MOCK_SESSION, '55aa0fd3-2722-46b7-acdd-00c8923d31fa', {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: mockFetch as unknown as typeof fetch
    });
    expect(r3.ok).toBe(false);
    expect(r3.status).toBe(401);
  });

  it('updateMyOfficerPush — 허용된 Web Push 호스트만 전송하고 임의 호스트는 요청 0건 차단', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(new Response('true', { status: 200 }));
    const blocked = await updateMyOfficerPush(
      MOCK_SESSION,
      '55aa0fd3-2722-46b7-acdd-00c8923d31fa',
      { endpoint: 'https://evil.example.com/push', keys: { p256dh: 'abc', auth: 'def' } },
      {
        baseUrl: 'https://demo.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    );
    expect(blocked).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();

    const allowed = await updateMyOfficerPush(
      MOCK_SESSION,
      '55aa0fd3-2722-46b7-acdd-00c8923d31fa',
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-token-1234567890',
        keys: { p256dh: 'p256dh-valid-key', auth: 'auth-valid-key' }
      },
      {
        baseUrl: 'https://demo.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    );
    expect(allowed).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe('1차 MVP UI 진입점 & 어르신 조작·보안 소스 가드', () => {
  it('TeamView · MyTeamsHomeSection · OfficerApplyModal · OfficerLineupModal · MemberJoinModal · Edge Function 필수 구조 존재', () => {
    const teamView = readFileSync('src/features/wonju/components/TeamView.tsx', 'utf8');
    const home = readFileSync('src/features/wonju/components/MyTeamsHomeSection.tsx', 'utf8');
    const myTeamsModal = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');
    const applyModal = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
    const lineupModal = readFileSync('src/features/wonju/components/OfficerLineupModal.tsx', 'utf8');
    const joinModal = readFileSync('src/features/wonju/components/MemberJoinModal.tsx', 'utf8');
    const edgeFn = readFileSync('supabase/functions/send-lineup-push/index.ts', 'utf8');

    // 승인 후 권한 신청 숨김 + 2버튼 퀵바
    expect(teamView).toContain('team-view-officer-apply');
    expect(teamView).toContain('team-view-officer-lineup');
    expect(teamView).toContain('!officer.approved');
    expect(home).toContain('my-teams-officer-write-lineup');
    expect(home).toContain('my-teams-officer-invite-members');
    expect(myTeamsModal).toContain('my-teams-officer-lineup-link');

    // 권한 신청 혜택 + 본인 내려놓기 + 20명+ 검색/접기
    expect(applyModal).toContain('officer-apply-benefits');
    expect(applyModal).toContain('officer-resign-btn');
    expect(lineupModal).toContain('officer-mode-attendance');
    expect(lineupModal).toContain('officer-rotate-invite');
    expect(lineupModal).toContain('officer-members-show-more');
    expect(lineupModal).toContain('officer-lineup-resign-btn');
    expect(joinModal).toContain('member-join-search');
    expect(joinModal).toContain('member-join-show-more');

    // Edge Function 보안 가드
    expect(edgeFn).toContain('isAllowedPushHost');
    expect(edgeFn).toContain('COOLDOWN_MS');
  });
});

describe('운영진 오더지 2단계 확인 초기화 버튼', () => {
  const lineupModal = () =>
    readFileSync('src/features/wonju/components/OfficerLineupModal.tsx', 'utf8');

  it('createEmptyTeamLineupSlots — 9칸 모두 빈 타순 · 호출할 때마다 새 배열', () => {
    const a = createEmptyTeamLineupSlots();
    const b = createEmptyTeamLineupSlots();
    expect(a).toHaveLength(9);
    expect(a).not.toBe(b);
    for (const s of a) {
      expect(s).toEqual({ playerId: null, name: '', backNumber: null, position: '' });
    }
  });

  it('data-testid 3종 · 문구 · 빈 상태 비활성 조건 · 초기화 버튼 스타일(min-h 36px · whitespace-nowrap)', () => {
    const src = lineupModal();
    expect(src).toContain('data-testid="officer-lineup-reset-btn"');
    expect(src).toContain('data-testid="officer-lineup-reset-confirm"');
    expect(src).toContain('data-testid="officer-lineup-reset-cancel"');
    expect(src).toContain('타순·선발 투수만 비울까요?');
    expect(src).toContain('선발 투수·타순을 비웠어요. 새로 작성 후 저장 또는 발송해 주세요.');
    expect(src).toContain('const lineupEmpty = filledCount === 0 && !pitcherName.trim();');
    expect(src).toContain('disabled={lineupEmpty}');
    // 초기화 버튼은 1~9번 타순 리스트 헤더 우측 · 어르신용 최소 높이 · 줄바꿈 금지
    const btnStart = src.indexOf('data-testid="officer-lineup-reset-btn"');
    const btnBlock = src.slice(btnStart, btnStart + 700);
    expect(btnBlock).toContain('min-h-[36px]');
    expect(btnBlock).toContain('whitespace-nowrap');
    expect(src.indexOf('1~9번 타순</span>')).toBeGreaterThan(-1);
    // 초기화 탭 → 2단계 확인(취소 / 비우기) → 비우기 탭에서만 초기화
    expect(src).toContain('onClick={() => setConfirmReset(true)}');
    expect(src).toContain('onClick={() => setConfirmReset(false)}');
    expect(src).toContain('onClick={handleResetLineup}');
    expect(src).toContain('비우기');
    expect(src).toContain('취소');
  });

  it('handleResetLineup — 선발 투수·타순만 로컬 초기화 · 경기 정보 유지 · DB 저장/발송 호출 0', () => {
    const src = lineupModal();
    const start = src.indexOf('const handleResetLineup = useCallback(() => {');
    expect(start).toBeGreaterThan(-1);
    const end = src.indexOf('}, []);', start);
    expect(end).toBeGreaterThan(start);
    const body = src.slice(start, end);
    expect(body).toContain('setPitcherId(null)');
    expect(body).toContain("setPitcherName('')");
    expect(body).toContain('setSlots(createEmptyTeamLineupSlots())');
    expect(body).toContain('setConfirmReset(false)');
    // 경기 날짜·시간·구장·1루/3루·상대팀은 유지
    for (const keep of ['setGameDate', 'setGameTime', 'setField', 'setSide', 'setOpponent', 'setGameId', 'setLineupId']) {
      expect(body).not.toContain(keep);
    }
    // 자동 저장·발송·네트워크 호출 금지
    for (const call of ['saveTeamLineupDraft', 'sendTeamLineupPush', 'fetch(', 'ensureFreshKakaoSession']) {
      expect(body).not.toContain(call);
    }
  });
});

describe('팀원 오더 알림 동기화 · 즉시발송 1탭 · 정확한 발송 결과 안내', () => {
  it('syncMemberPushWithMyTeams — ★ 내 팀 알림 ON된 팀의 team_members.push_subscription 자동 동기화', async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      if (url.includes('/rpc/list_my_team_memberships') || url.includes('/rest/v1/team_members')) {
        return new Response(
          JSON.stringify([
            {
              id: 'm1',
              team_id: 'club-wolves',
              team_name: 'WOLVES',
              user_id: MOCK_SESSION.userId,
              player_id: 'p1',
              player_name: '원영식',
              back_number: '10',
              has_push: false,
              joined_at: '2026-12-30T00:00:00Z'
            }
          ]),
          { status: 200 }
        );
      }
      return new Response('true', { status: 200 });
    });

    const sub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/wolves-token-1234567890',
      keys: { p256dh: 'p256dh-key-12345', auth: 'auth-key-12345' }
    };

    const synced = await syncMemberPushWithMyTeams(
      [{ clubId: 'club-wolves', name: 'WOLVES' }],
      () => true,
      {
        baseUrl: 'https://demo.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: mockFetch as unknown as typeof fetch,
        session: MOCK_SESSION,
        readSubscription: async () => sub
      }
    );

    expect(synced).toBe(1);
    const rpcCall = calls.find((c) => c.url.includes('/rpc/update_my_member_push'));
    expect(rpcCall).toBeDefined();
    expect(rpcCall?.body).toEqual({
      p_team_id: 'club-wolves',
      p_push_subscription: sub
    });
  });

  it('sendTeamLineupPush — 0명 연결 vs 발송 실패 vs 성공 메시지를 명확히 구분한다', async () => {
    const mkFetch = (payload: Record<string, unknown>) =>
      vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 })) as unknown as typeof fetch;

    const noneConnected = await sendTeamLineupPush(MOCK_SESSION, '11111111-1111-4111-8111-111111111111', false, {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon',
      fetchImpl: mkFetch({ ok: true, total_members: 1, push_ready: 0, sent: 0, failed: 0, cleaned: 0 })
    });
    expect(noneConnected.ok).toBe(true);
    expect(noneConnected.message).toContain('0명이라 푸시가 가지 않았어요');

    const failedSend = await sendTeamLineupPush(MOCK_SESSION, '11111111-1111-4111-8111-111111111111', false, {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon',
      fetchImpl: mkFetch({ ok: true, total_members: 1, push_ready: 1, sent: 0, failed: 1, cleaned: 1 })
    });
    expect(failedSend.ok).toBe(true);
    expect(failedSend.message).toContain('푸시 발송에 실패했어요');
    expect(failedSend.message).toContain('만료 1명 정리됨');
  });

  it('소스 가드 — 1탭 즉시발송(confirmSend 제거) · MyTeamsModal 동기화 · MemberJoinModal granted 폴백 · 홈/모달 1탭 연결', () => {
    const lineupModal = readFileSync('src/features/wonju/components/OfficerLineupModal.tsx', 'utf8');
    const myTeamsModal = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');
    const joinModal = readFileSync('src/features/wonju/components/MemberJoinModal.tsx', 'utf8');
    const home = readFileSync('src/features/wonju/components/MyTeamsHomeSection.tsx', 'utf8');

    expect(lineupModal).not.toContain('officer-send-confirm');
    expect(lineupModal).not.toContain('confirmSend');
    expect(lineupModal).toContain('officer-member-enable-my-push');
    expect(myTeamsModal).toContain('syncMemberPushWithMyTeams');
    expect(joinModal).toContain("getOfficerPushState().kind === 'granted'");
    expect(home).toContain('my-team-member-connect-push-');
  });

  it('mergeRosterWithMembers — 공식 로스터 유지 + 직접 입력 신입 팀원만 중복 없이 추가', () => {
    const merged = mergeRosterWithMembers(
      [
        { playerId: 'p1', name: '원영식', backNumber: '10', pitcher: true },
        { playerId: 'p2', name: '김철수', backNumber: '7', pitcher: false }
      ],
      [
        { playerId: 'p1', playerName: '원영식', backNumber: '10' },
        { playerId: null, playerName: '박신입', backNumber: '99' },
        { playerId: null, playerName: '김철수', backNumber: '7' }
      ]
    );
    expect(merged).toHaveLength(3);
    expect(merged[0]).toMatchObject({ playerId: 'p1', name: '원영식' });
    expect(merged[2]).toMatchObject({
      playerId: undefined,
      name: '박신입',
      backNumber: '99',
      isRookieMember: true
    });
  });

  it('마무리 점검 가드 — 테스트 알림 버튼 제거 · OAuth 복귀 이벤트 · 팀원 탭 피드백 · 투수 비우기 · 운영진 홈 퀵바 유지', () => {
    const myTeamsModal = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');
    const joinModal = readFileSync('src/features/wonju/components/MemberJoinModal.tsx', 'utf8');
    const viewerModal = readFileSync('src/features/wonju/components/MemberLineupViewerModal.tsx', 'utf8');
    const lineupModal = readFileSync('src/features/wonju/components/OfficerLineupModal.tsx', 'utf8');
    const applyModal = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
    const home = readFileSync('src/features/wonju/components/MyTeamsHomeSection.tsx', 'utf8');

    // 안드로이드 테스트 알림 버튼 제거
    expect(myTeamsModal).not.toContain('AndroidPopupGuideCard');
    expect(joinModal).not.toContain('AndroidPopupGuideCard');

    // P0-1: 카카오 OAuth 복귀 시 새로고침 없이 자동 전환
    expect(joinModal).toContain('window.addEventListener(OFFICER_SESSION_EVENT');
    expect(viewerModal).toContain('window.addEventListener(OFFICER_SESSION_EVENT');

    // P0-2 · P0-3 · P1-2 · P1-3: 신입 합산 · 팀원 탭 statusMsg · 투수 비우기 · 새 날짜 revised 해제
    expect(lineupModal).toContain('mergeRosterWithMembers');
    expect(lineupModal).toContain('officer-members-status-msg');
    expect(lineupModal).toContain('officer-clear-pitcher');
    expect(lineupModal).toContain('lastSentGameDate');

    // P1-1 · P1-4: 0팀이어도 승인 운영진 홈 퀵바 유지 · 승인 시 권한 관리 제목
    expect(home).toContain('if (teams.length === 0 && !officer.approved) return null;');
    expect(applyModal).toContain("approved ? '운영진 권한 관리' : OFFICER_APPLY_TITLE");
  });
});

describe('메인 즉시 표시 — 계정 분리형 SWR 캐시(wgg_my_team_member_cache_v1)', () => {
  class MemStore {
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

  const makeMember = (over: Partial<TeamMemberRecord> = {}): TeamMemberRecord => ({
    id: 'm1',
    teamId: 'club-wolves',
    teamName: 'WOLVES',
    userId: MOCK_SESSION.userId,
    playerId: 'p1',
    playerName: '원영식',
    backNumber: '17',
    hasPush: true,
    joinedAt: '2026-12-30T00:00:00Z',
    ...over
  });

  const makeLineup = (): TeamLineupRecord => ({
    id: '11111111-1111-4111-8111-111111111111',
    teamId: 'club-wolves',
    teamName: 'WOLVES',
    gameId: null,
    gameDate: '2027-03-14',
    gameTime: '11:00',
    field: '태장 2구장',
    side: '1루(홈)',
    opponent: '노블레스',
    pitcherId: 'p9',
    pitcherName: '이규황',
    slots: [
      { playerId: 'p1', name: '원영식', backNumber: '17', position: 'SS' },
      ...createEmptyTeamLineupSlots().slice(1)
    ],
    revised: false,
    status: 'sent',
    sentAt: '2026-12-30T01:00:00Z',
    updatedAt: '2026-12-30T01:00:00Z'
  });

  it('같은 userId 캐시 적중 시 첫 렌더(동기)에서 즉시 memberships·latestLineups 반환', () => {
    expect(MY_TEAM_MEMBER_CACHE_KEY).toBe('wgg_my_team_member_cache_v1');
    const store = new MemStore();
    expect(saveMyTeamMemberCache(MOCK_SESSION.userId, [makeMember()], [makeLineup()], store, 1234)).toBe(true);

    const state = loadCachedMyTeamMemberState(MOCK_SESSION, store);
    expect(state.memberships).toHaveLength(1);
    expect(state.memberships[0].playerName).toBe('원영식');
    expect(state.memberships[0].hasPush).toBe(true);
    expect(state.memberships[0].userId).toBe(MOCK_SESSION.userId);
    expect(state.latestLineups).toHaveLength(1);
    expect(state.latestLineups[0].slots[0].position).toBe('SS');
    const cache = loadMyTeamMemberCache(MOCK_SESSION.userId, store);
    expect(cache?.updatedAt).toBe(1234);
  });

  it('다른 userId 캐시 불일치 시 무시 + 캐시 즉시 삭제(타 계정 유출 0)', () => {
    const store = new MemStore();
    saveMyTeamMemberCache('user-A', [makeMember({ userId: 'user-A' })], [makeLineup()], store);
    expect(store.getItem(MY_TEAM_MEMBER_CACHE_KEY)).toBeTruthy();

    const other = loadCachedMyTeamMemberState({ ...MOCK_SESSION, userId: 'user-B' }, store);
    expect(other.memberships).toEqual([]);
    expect(other.latestLineups).toEqual([]);
    expect(store.getItem(MY_TEAM_MEMBER_CACHE_KEY)).toBeNull();
  });

  it('로그아웃(세션 없음) 시 캐시 즉시 삭제 · 빈 상태 반환', () => {
    const store = new MemStore();
    saveMyTeamMemberCache(MOCK_SESSION.userId, [makeMember()], [makeLineup()], store);
    const state = loadCachedMyTeamMemberState(null, store);
    expect(state).toEqual({ memberships: [], latestLineups: [] });
    expect(store.getItem(MY_TEAM_MEMBER_CACHE_KEY)).toBeNull();
  });

  it('민감 필드(push_subscription 등)는 캐시에 저장하지 않는다 — 화이트리스트만 저장', () => {
    const store = new MemStore();
    const dirtyMember = {
      ...makeMember(),
      userId: MOCK_SESSION.userId,
      push_subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/secret-token',
        keys: { p256dh: 'secret-p256dh', auth: 'secret-auth' }
      }
    } as unknown as TeamMemberRecord;
    const dirtyLineup = {
      ...makeLineup(),
      push_subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/lineup-secret' },
      updatedBy: 'secret-updater-id'
    } as unknown as TeamLineupRecord;
    expect(saveMyTeamMemberCache(MOCK_SESSION.userId, [dirtyMember], [dirtyLineup], store)).toBe(true);

    const raw = store.getItem(MY_TEAM_MEMBER_CACHE_KEY) as string;
    expect(raw).not.toContain('push_subscription');
    expect(raw).not.toContain('secret-token');
    expect(raw).not.toContain('secret-p256dh');
    expect(raw).not.toContain('secret-auth');
    expect(raw).not.toContain('lineup-secret');
    expect(raw).not.toContain('secret-updater-id');
    const parsed = JSON.parse(raw) as { memberships: Array<Record<string, unknown>> };
    expect(Object.keys(parsed.memberships[0]).sort()).toEqual(
      ['backNumber', 'hasPush', 'id', 'joinedAt', 'playerId', 'playerName', 'teamId', 'teamName', 'userId'].sort()
    );
  });

  it('저장소 차단·깨진 캐시에서도 예외 없이 빈 상태(무오류)', () => {
    const blocked = {
      getItem(): string | null {
        throw new Error('blocked');
      },
      setItem(): void {
        throw new Error('blocked');
      },
      removeItem(): void {
        throw new Error('blocked');
      }
    };
    expect(() => saveMyTeamMemberCache('u', [makeMember()], [makeLineup()], blocked)).not.toThrow();
    expect(saveMyTeamMemberCache('u', [makeMember()], [makeLineup()], blocked)).toBe(false);
    expect(loadMyTeamMemberCache('u', blocked)).toBeNull();
    expect(() => clearMyTeamMemberCache(blocked)).not.toThrow();

    const store = new MemStore();
    store.setItem(MY_TEAM_MEMBER_CACHE_KEY, '{broken');
    expect(loadMyTeamMemberCache('u', store)).toBeNull();
    expect(store.getItem(MY_TEAM_MEMBER_CACHE_KEY)).toBeNull();
    store.setItem(MY_TEAM_MEMBER_CACHE_KEY, JSON.stringify({ userId: 'u', memberships: 'bad' }));
    expect(loadMyTeamMemberCache('u', store)).toEqual({
      userId: 'u',
      memberships: [],
      latestLineups: [],
      updatedAt: 0
    });
  });

  it('소스 가드 — 두 훅 모두 첫 렌더 캐시 초기화 + 백그라운드 sync 에서 캐시 저장', () => {
    const tl = readFileSync('src/features/wonju/teamLineup.ts', 'utf8');
    expect(tl).toContain('useState<MyTeamMemberState>(() =>');
    expect(tl).toContain('loadCachedMyTeamMemberState(loadKakaoSession())');
    expect(tl).toContain('saveMyTeamMemberCache(fresh.userId, memberships, latestLineups)');
    expect(tl).toContain('clearMyTeamMemberCache();');

    const oa = readFileSync('src/features/wonju/officerAuth.ts', 'utf8');
    expect(oa).toContain('useState<OfficerApplication[]>(() =>');
    expect(oa).toContain('loadCachedOfficerApplications(loadKakaoSession())');
    expect(oa).toContain('saveOfficerStateCache(fresh.userId, list)');
    expect(oa).toContain('clearOfficerStateCache();');
  });
});

describe('보안 패치 · 이중 운영진 · 360px 모바일 레이아웃 회귀 가드', () => {
  it('Supabase SQL · Edge Function 보안 패치(SSRF 대문자 차단 · push_subscription SELECT 차단 · 원자적 쿨다운)', () => {
    const lineupSql = readFileSync('docs/officer-lineup-supabase-setup.md', 'utf8');
    const pushSql = readFileSync('docs/web-push-supabase-setup.md', 'utf8');
    const edgeFn = readFileSync('supabase/functions/send-lineup-push/index.ts', 'utf8');

    expect(lineupSql).toContain("regexp_replace(lower(v_endpoint), '^https://([^/?#]+).*$', '\\1')");
    expect(pushSql).toContain("regexp_replace(lower(p_endpoint), '^https://([^/?#]+).*$', '\\1')");
    expect(lineupSql).toContain('revoke select (push_subscription) on public.team_members from authenticated;');
    expect(lineupSql).toContain('create or replace function public.list_team_members(p_team_id text)');
    expect(lineupSql).toContain('create or replace function public.claim_team_push_cooldown(');
    expect(lineupSql).toContain('create trigger trg_guard_team_lineup_sent_fields');

    expect(edgeFn).toContain("rpc('claim_team_push_cooldown'");
    expect(edgeFn).toContain("rpc('is_wonju_admin')");
  });

  it('프런트 보안·이중 운영진·360px 깨짐 방지 소스 가드', () => {
    const tl = readFileSync('src/features/wonju/teamLineup.ts', 'utf8');
    const oa = readFileSync('src/features/wonju/officerAuth.ts', 'utf8');
    const wonju = readFileSync('src/wonju.tsx', 'utf8');
    const lineupModal = readFileSync('src/features/wonju/components/OfficerLineupModal.tsx', 'utf8');
    const applyModal = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
    const joinModal = readFileSync('src/features/wonju/components/MemberJoinModal.tsx', 'utf8');
    const myTeamsModal = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');

    expect(tl).toContain('/rest/v1/rpc/list_team_members');
    expect(tl).toContain('/rest/v1/rpc/list_my_team_memberships');
    expect(oa).toContain("kakaoEmail: ''");
    expect(oa).toContain('approvedList');
    expect(wonju).toContain('clearPendingJoinToken()');

    // 360px 모바일 넘침 방지 + 빈 로스터 안내
    expect(lineupModal).toContain('min-[400px]:grid-cols-2');
    expect(lineupModal).toContain('data-testid="officer-attendance-empty"');
    expect(lineupModal).toContain('data-testid="officer-picker-empty"');
    expect(applyModal).toContain('flex-col gap-2 rounded-xl border border-line/80 bg-card-2/70 px-3 py-2.5 sm:flex-row sm:items-center');
    expect(joinModal).toContain('flex min-h-[54px] min-w-0 items-center');
    expect(myTeamsModal).toContain('relative flex min-w-0 flex-col items-center');
  });
});

describe('push_subscription 원문 조회 폴백 제거 — 보안 RPC 전용 (2026-12-30)', () => {
  const rpcMemberRow = {
    id: 'm1',
    team_id: 'club-wolves',
    team_name: 'WOLVES',
    user_id: MOCK_SESSION.userId,
    player_id: 'p1',
    player_name: '원영식',
    back_number: '17',
    has_push: true,
    joined_at: '2026-12-30T00:00:00Z'
  };

  it('fetchMyTeamMemberships — list_my_team_memberships RPC 1회 호출 · has_push → hasPush', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET' });
      return new Response(JSON.stringify([rpcMemberRow]), { status: 200 });
    });
    const list = await fetchMyTeamMemberships(MOCK_SESSION, {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: mockFetch as unknown as typeof fetch
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/rest/v1/rpc/list_my_team_memberships');
    expect(calls[0].method).toBe('POST');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'm1', teamId: 'club-wolves', playerName: '원영식', hasPush: true });
    // has_push 가 없으면 원문 push_subscription 객체가 와도 hasPush 로 읽지 않는다
    const rawOnly = await fetchMyTeamMemberships(MOCK_SESSION, {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: vi.fn(async () =>
        new Response(
          JSON.stringify([{ ...rpcMemberRow, has_push: undefined, push_subscription: { endpoint: 'https://x' } }]),
          { status: 200 }
        )
      ) as unknown as typeof fetch
    });
    expect(rawOnly[0].hasPush).toBe(false);
  });

  it('fetchMyTeamMemberships · fetchTeamMembers — RPC 실패(404 포함) 시 team_members 직접 조회 폴백 0 · 빈 배열', async () => {
    for (const status of [404, 500]) {
      const calls: string[] = [];
      const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response('{}', { status });
      });
      const opts = {
        baseUrl: 'https://demo.supabase.co',
        anonKey: 'anon-key',
        fetchImpl: mockFetch as unknown as typeof fetch
      };
      expect(await fetchMyTeamMemberships(MOCK_SESSION, opts)).toEqual([]);
      expect(await fetchTeamMembers(MOCK_SESSION, 'club-wolves', opts)).toEqual([]);
      expect(calls).toHaveLength(2); // 두 함수 × RPC 1회뿐
      expect(calls.every((u) => u.includes('/rest/v1/rpc/'))).toBe(true);
      expect(calls.some((u) => u.includes('/rest/v1/team_members?'))).toBe(false);
    }
  });

  it('fetchTeamMembers — list_team_members RPC 에 p_team_id 전달 · 결과 정규화', async () => {
    const bodies: unknown[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain('/rest/v1/rpc/list_team_members');
      bodies.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify([rpcMemberRow]), { status: 200 });
    });
    const list = await fetchTeamMembers(MOCK_SESSION, 'club-wolves', {
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon-key',
      fetchImpl: mockFetch as unknown as typeof fetch
    });
    expect(bodies).toEqual([{ p_team_id: 'club-wolves' }]);
    expect(list[0].hasPush).toBe(true);
  });

  it('소스 가드 — teamLineup.ts 에 team_members 직접 select(...,push_subscription) 폴백 0', () => {
    const tl = readFileSync('src/features/wonju/teamLineup.ts', 'utf8');
    expect(tl).not.toContain('/rest/v1/team_members?select=');
    expect(tl).not.toContain('back_number,push_subscription');
    expect(tl).not.toContain('r.push_subscription');
    // 전용 RPC 와 '쓰기'(구독 저장) RPC 는 그대로 유지
    expect(tl).toContain('/rest/v1/rpc/list_my_team_memberships');
    expect(tl).toContain('/rest/v1/rpc/list_team_members');
    expect(tl).toContain('p_push_subscription: pushSubscription');
  });
});


