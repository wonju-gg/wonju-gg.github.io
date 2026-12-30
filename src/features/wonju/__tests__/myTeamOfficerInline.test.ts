import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { findTeamOfficerState } from '../components/MyTeamsHomeSection';
import type { OfficerApplication } from '../officerAuth';

// 2026-12-30 — ★ 내 팀 카드 테두리 안으로 팀별 운영진(권한 신청·오더지·초대) 통합
//   · 승인 팀: `✅ {직책} · 권한 관리` + [오더지 쓰기]/[팀원 초대]
//   · 승인 대기 팀: `⏳ {직책} 승인 대기` + 확인/취소
//   · 미신청/미승인 팀: 조용한 `운영진 권한 신청 ›` (그 팀이 기본 선택된 상태로 모달 열기)
//   · 카드에 이미 들어간 승인 팀은 하단 독립 노란 박스에서 중복 제거

const HOME_SECTION = readFileSync(
  'src/features/wonju/components/MyTeamsHomeSection.tsx',
  'utf8'
);
const LEADERBOARD = readFileSync('src/features/wonju/components/LeaderboardView.tsx', 'utf8');
const APPLY_MODAL = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
const APP = readFileSync('src/wonju.tsx', 'utf8');

const WOLVES = { clubId: '3085', name: 'WOLVES', league: '북원' };
const LINEUP = { clubId: '39005', name: '라인업(LINE-UP)', league: '영서' };

function app(over: Partial<OfficerApplication> = {}): OfficerApplication {
  return {
    id: 'app-1',
    userId: 'user-1',
    teamId: '3085',
    teamName: 'WOLVES',
    role: 'manager',
    applicantName: '원영식',
    kakaoNickname: '테스트감독',
    kakaoEmail: 'coach@example.com',
    officialMatch: true,
    status: 'approved',
    createdAt: '2026-12-29T08:00:00.000Z',
    decidedAt: '2026-12-29T09:00:00.000Z',
    ...over
  };
}

describe('findTeamOfficerState — 팀별 운영진 상태(순수 함수)', () => {
  it('승인된 팀은 approved + 그 신청을 돌려준다 (다른 팀 카드는 none)', () => {
    const apps = [app({ role: 'manager', teamId: '3085', teamName: 'WOLVES' })];
    const wolves = findTeamOfficerState(apps, WOLVES);
    expect(wolves.kind).toBe('approved');
    if (wolves.kind === 'approved') expect(wolves.app.role).toBe('manager');

    const lineup = findTeamOfficerState(apps, LINEUP);
    expect(lineup.kind).toBe('none');
  });

  it('승인 대기 중인 팀은 pending + 직책 정보를 돌려준다', () => {
    const apps = [
      app({ status: 'pending', role: 'president', teamId: '39005', teamName: '라인업(LINE-UP)', decidedAt: '' })
    ];
    const lineup = findTeamOfficerState(apps, LINEUP);
    expect(lineup.kind).toBe('pending');
    if (lineup.kind === 'pending') expect(lineup.app.role).toBe('president');
    expect(findTeamOfficerState(apps, WOLVES).kind).toBe('none');
  });

  it('한 팀에 승인과 대기가 섞여 있으면 승인을 우선한다', () => {
    const apps = [
      app({ id: 'p1', status: 'pending', createdAt: '2026-12-30T01:00:00.000Z', decidedAt: '' }),
      app({ id: 'a1', status: 'approved', decidedAt: '2026-12-29T09:00:00.000Z' })
    ];
    const state = findTeamOfficerState(apps, WOLVES);
    expect(state.kind).toBe('approved');
    if (state.kind === 'approved') expect(state.app.id).toBe('a1');
  });

  it('같은 상태가 여러 건이면 가장 최근 것(승인 decidedAt · 대기 createdAt)을 고른다', () => {
    const apps = [
      app({ id: 'old', role: 'secretary', decidedAt: '2026-12-29T09:00:00.000Z' }),
      app({ id: 'new', role: 'manager', decidedAt: '2026-12-30T09:00:00.000Z' })
    ];
    const approved = findTeamOfficerState(apps, WOLVES);
    expect(approved.kind).toBe('approved');
    if (approved.kind === 'approved') expect(approved.app.id).toBe('new');

    const pendings = [
      app({ id: 'p-old', status: 'pending', createdAt: '2026-12-29T08:00:00.000Z', decidedAt: '' }),
      app({ id: 'p-new', status: 'pending', createdAt: '2026-12-30T08:00:00.000Z', decidedAt: '' })
    ];
    const pending = findTeamOfficerState(pendings, WOLVES);
    expect(pending.kind).toBe('pending');
    if (pending.kind === 'pending') expect(pending.app.id).toBe('p-new');
  });

  it('반려·해제만 있으면 미신청(none)으로 본다 — 다시 신청 링크 노출', () => {
    const apps = [
      app({ status: 'rejected' }),
      app({ id: 'revoked', status: 'revoked', decidedAt: '2026-12-30T10:00:00.000Z' })
    ];
    expect(findTeamOfficerState(apps, WOLVES).kind).toBe('none');
  });

  it('팀명 표기가 달라도(club_id 일치) 같은 팀으로 찾는다', () => {
    const apps = [app({ teamName: 'WOLVES 야구단', teamId: '3085' })];
    expect(findTeamOfficerState(apps, WOLVES).kind).toBe('approved');
  });

  it('빈 목록·null 에서도 안전하게 none', () => {
    expect(findTeamOfficerState([], WOLVES).kind).toBe('none');
    expect(findTeamOfficerState(null, WOLVES).kind).toBe('none');
    expect(findTeamOfficerState(undefined, LINEUP).kind).toBe('none');
  });
});

describe('MyTeamsHomeSection — 카드 안 팀별 운영진 영역 · 하단 독립 박스 중복 제거 (소스 가드)', () => {
  it('카드 테두리 안에 팀별 운영진 영역을 렌더한다 — 상태별 data-testid + 구분선', () => {
    expect(HOME_SECTION).toContain('findTeamOfficerState(officer.applications, team)');
    expect(HOME_SECTION).toContain('my-team-officer-area-');
    expect(HOME_SECTION).toContain('data-officer-state={teamOfficer.kind}');
    expect(HOME_SECTION).toContain('border-t border-line/60');
  });

  it('승인 팀: `✅ {직책} · 권한 관리` 줄 + [오더지 쓰기]/[팀원 초대] 2버튼을 기존 콜백으로 연결', () => {
    expect(HOME_SECTION).toContain('✅ {OFFICER_ROLE_LABELS[teamOfficer.app.role]}');
    expect(HOME_SECTION).toContain('my-team-officer-manage-');
    expect(HOME_SECTION).toContain('my-team-officer-write-lineup-');
    expect(HOME_SECTION).toContain('my-team-officer-invite-members-');
    expect(HOME_SECTION).toContain("onClick={() => onOpenOfficerLineup(teamOfficer.app, 'lineup')}");
    expect(HOME_SECTION).toContain("onClick={() => onOpenOfficerLineup(teamOfficer.app, 'members')}");
    expect(HOME_SECTION).toContain('오더지 쓰기');
    expect(HOME_SECTION).toContain('팀원 초대');
    expect(HOME_SECTION).toContain('권한 관리');
  });

  it('승인 대기 팀: `⏳ {직책} 승인 대기` + 확인/취소 링크', () => {
    expect(HOME_SECTION).toContain('⏳ {OFFICER_ROLE_LABELS[teamOfficer.app.role]} 승인 대기');
    expect(HOME_SECTION).toContain('my-team-officer-pending-');
    expect(HOME_SECTION).toContain('my-team-officer-pending-link-');
    expect(HOME_SECTION).toContain('확인/취소');
  });

  it('미신청/미승인 팀: 조용한 `운영진 권한 신청 ›` 링크 — 그 팀명을 넘겨 기본 선택 상태로 연다', () => {
    expect(HOME_SECTION).toContain('my-team-officer-apply-');
    expect(HOME_SECTION).toContain('운영진 권한 신청');
    expect(HOME_SECTION).toContain('onClick={() => onOpenOfficerApply(team.name)}');
    expect(HOME_SECTION).toContain('onOpenOfficerApply?: (teamName?: string) => void;');
  });

  it('하단 독립 노란 박스는 카드에 없는 승인 팀 / 0팀일 때만 폴백으로 남긴다', () => {
    expect(HOME_SECTION).toContain('const fallbackApproved = effectiveApproved.filter(');
    expect(HOME_SECTION).toContain(
      "(app) => !teams.some((team) => findTeamOfficerState([app], team).kind === 'approved')"
    );
    expect(HOME_SECTION).toContain('if (fallbackApproved.length === 0 && teams.length > 0) return null;');
    // 폴백은 기존 골드 박스·조용한 1줄 링크 그대로 (기존 가드 유지)
    expect(HOME_SECTION).toContain('my-teams-officer-badge');
    expect(HOME_SECTION).toContain('my-teams-officer-apply-link');
    expect(HOME_SECTION).toContain('OFFICER_HOME_QUIET_LINK');
    // 팀명을 받는 콜백에 클릭 이벤트가 섞여 들어가지 않도록 폴백은 무인자 호출
    expect(HOME_SECTION).toContain('onClick={() => onOpenOfficerApply()}');
  });

  it('OfficerApplyModal: 팀 지정 진입에서 그 팀이 미승인이면 신청 폼을 바로 펼쳐 기본 선택을 보여 준다', () => {
    expect(APPLY_MODAL).toContain('const explicitApplyForm = Boolean(');
    expect(APPLY_MODAL).toContain('normalizeTeamKey(a.teamName) === explicitTeamKey');
    // 이미 승인된 팀 그 자체로 열면(권한 관리) 기존처럼 폼은 접힘 유지
    expect(APPLY_MODAL).toContain('{approved && !showExtraForm && !explicitApplyForm && (');
    expect(APPLY_MODAL).toContain('{(!approved || showExtraForm || explicitApplyForm) && (');
    // 열 때마다 추가 신청 폼 상태 초기화
    expect(APPLY_MODAL).toContain('setShowExtraForm(false);');
  });

  it('LeaderboardView · wonju.tsx: 팀명을 받는 openOfficerApplyForTeam 으로 연결', () => {
    expect(LEADERBOARD).toContain('onOpenOfficerApply?: (teamName?: string) => void;');
    expect(LEADERBOARD).toContain('onOpenOfficerApply={onOpenOfficerApply}');
    const calls = APP.match(/onOpenOfficerApply=\{openOfficerApplyForTeam\}/g) || [];
    expect(calls.length).toBe(2);
    // 내 팀 모달은 기존 무인자 openOfficerApply 유지
    expect(APP).toContain('onOpenOfficerApply={openOfficerApply}');
  });
});
