import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  MY_TEAM_PLAYERS_KEY,
  findRosterForTeam,
  formatMyTeamPlayerChip,
  getMyTeamPlayer,
  getMyTeamPlayerMap,
  myTeamPlayerKey,
  normalizeMyTeamPlayer,
  saveMyTeamPlayersForTeams,
  setMyTeamPlayerMap,
  toMyTeamPlayer,
  type MyTeamPlayerMap
} from '../myTeamPlayer';
import { buildEffectiveNotifyMap } from '../myTeamNotify';
import { findOfficerMatch, matchTeamOfficerName, normalizeTeamOfficers } from '../teamOfficers';
import type { MyTeam } from '../myTeams';
import type { RosterTeam } from '../adminLineup';

// 2026-12-31 — ★ 내 팀 로스터 '나' 선택 + 알림 기본 ON + 감독·단장 전용 권한 신청 노출
//   · 팀별 내 선수(localStorage wgg_my_team_players_v1) 저장/조회/삭제 · 로그인·DB 변경 0
//   · 팀을 새로 선택·추가하면 알림 토글 default ON (기존 수동 OFF 는 유지)
//   · 미신청 팀 `운영진 권한 신청 ›` 은 내 이름이 락커룸 감독·단장과 정확히 일치할 때만
//   · 권한 신청 모달: 등록 감독·단장이 있는 팀은 `내 이름` 입력칸 readOnly 잠금 + 칩 선택만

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

const WOLVES: MyTeam = { clubId: '3085', name: 'WOLVES', league: '북원' };
const DODGERS: MyTeam = { clubId: '37461', name: '원주다저스', league: '영서' };

const ROSTERS: RosterTeam[] = [
  {
    name: 'WOLVES',
    league: '북원',
    players: [
      { playerId: 'p-1', name: '이준석', backNumber: '1', pitcher: false },
      { playerId: 'p-17', name: '원영식', backNumber: '17', pitcher: false },
      { playerId: 'p-52', name: '김원섭', backNumber: '52', pitcher: false }
    ]
  },
  {
    name: '원주다저스',
    league: '영서',
    players: [{ playerId: 'p-9', name: '박선수', backNumber: '9', pitcher: true }]
  }
];

const OFFICERS = normalizeTeamOfficers({
  teams: {
    '3085': {
      team_name: 'WOLVES',
      staff: [
        { role: '감독', name: '이준석', back_number: '1' },
        { role: '단장', name: '김원섭', back_number: '52' }
      ]
    },
    '37461': { team_name: '원주다저스', staff: [] }
  }
});

describe('myTeamPlayer — 팀별 내 선수 로컬 저장(wgg_my_team_players_v1)', () => {
  it('팀키는 정규화 팀명 우선 · 없으면 club_id', () => {
    expect(myTeamPlayerKey(WOLVES)).toBe(myTeamPlayerKey({ name: '  wolves ' }));
    expect(myTeamPlayerKey({ clubId: '3085', name: '' })).toBe('3085');
  });

  it('정규화 — 빈 이름은 버리고 등번호 0·잘못된 값은 생략한다', () => {
    expect(normalizeMyTeamPlayer(null)).toBeNull();
    expect(normalizeMyTeamPlayer({ name: '   ' })).toBeNull();
    expect(normalizeMyTeamPlayer({ name: ' 원영식 ', backNumber: '0', league: '북원' })).toEqual({
      name: '원영식',
      teamName: '',
      league: '북원'
    });
    expect(
      normalizeMyTeamPlayer({
        name: '원영식',
        playerId: 'p-17',
        backNumber: 17,
        teamName: 'WOLVES',
        league: '영서리그'
      })
    ).toEqual({
      name: '원영식',
      playerId: 'p-17',
      backNumber: '17',
      teamName: 'WOLVES',
      league: '영서'
    });
  });

  it('저장 → 조회 → 해제 · 잘못된 JSON·차단 저장소에서도 안전', () => {
    const store = new MemoryStorage();
    expect(getMyTeamPlayerMap(store)).toEqual({});
    setMyTeamPlayerMap({ wolves: toMyTeamPlayer(WOLVES, ROSTERS[0].players[1]) }, store);
    expect(MY_TEAM_PLAYERS_KEY).toBe('wgg_my_team_players_v1');
    expect(getMyTeamPlayer(WOLVES, store)).toMatchObject({
      name: '원영식',
      backNumber: '17',
      playerId: 'p-17',
      teamName: 'WOLVES',
      league: '북원'
    });
    expect(getMyTeamPlayer({ clubId: '3085', name: 'WOLVES' }, store)?.name).toBe('원영식');
    expect(getMyTeamPlayer(DODGERS, store)).toBeNull();

    setMyTeamPlayerMap({}, store);
    expect(getMyTeamPlayerMap(store)).toEqual({});

    store.setItem(MY_TEAM_PLAYERS_KEY, 'not-json');
    expect(getMyTeamPlayerMap(store)).toEqual({});
    expect(getMyTeamPlayerMap(new ThrowingStorage())).toEqual({});
    expect(setMyTeamPlayerMap({}, new ThrowingStorage())).toEqual({});
  });

  it('saveMyTeamPlayersForTeams — 선택된 팀의 내 선수만 남기고 팀에서 빠진 항목은 지운다', () => {
    const store = new MemoryStorage();
    const draft: MyTeamPlayerMap = {
      wolves: toMyTeamPlayer(WOLVES, ROSTERS[0].players[1]),
      원주다저스: toMyTeamPlayer(DODGERS, ROSTERS[1].players[0])
    };
    const saved = saveMyTeamPlayersForTeams([WOLVES], draft, store);
    expect(Object.keys(saved)).toEqual([myTeamPlayerKey(WOLVES)]);
    expect(saved[myTeamPlayerKey(WOLVES)].name).toBe('원영식');
  });

  it('toMyTeamPlayer · formatMyTeamPlayerChip · findRosterForTeam', () => {
    expect(formatMyTeamPlayerChip({ name: '원영식', backNumber: '17' })).toBe('#17 원영식');
    expect(formatMyTeamPlayerChip({ name: '원영식' })).toBe('원영식');
    expect(formatMyTeamPlayerChip(null)).toBe('');
    expect(findRosterForTeam(ROSTERS, WOLVES)?.players.map((p) => p.name)).toEqual([
      '이준석',
      '원영식',
      '김원섭'
    ]);
    expect(findRosterForTeam(ROSTERS, { clubId: '9', name: '없는팀' })).toBeNull();
    expect(findRosterForTeam(undefined, WOLVES)).toBeNull();
  });
});

describe('알림 default ON — 새로 고른 팀은 저장값이 없으면 ON · 수동 OFF 는 유지', () => {
  it('buildEffectiveNotifyMap(fallback=true) — 저장값 없는 팀은 ON, 저장된 OFF 는 그대로 OFF', () => {
    expect(buildEffectiveNotifyMap([WOLVES], {}, true)).toEqual({ wolves: true });
    expect(buildEffectiveNotifyMap([WOLVES], { wolves: false }, true)).toEqual({ wolves: false });
    // 기존 기본값(false) 승계 동작은 그대로 — 순수 함수 기본 동작 무손상
    expect(buildEffectiveNotifyMap([WOLVES], {}, false)).toEqual({ wolves: false });
  });

  it('MyTeamsModal 소스 가드 — 팀 선택·추가 시 알림 초안을 default ON(true)으로 만든다', () => {
    const src = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');
    expect(src).toContain('setNotifyDraft(buildEffectiveNotifyMap(saved, getStoredNotifyMap(), true));');
    expect(src).toContain('buildEffectiveNotifyMap(next, { ...getStoredNotifyMap(), ...prev }, true)');
  });
});

describe('teamOfficers — 락커룸 감독·단장 이름 정확 일치', () => {
  it('matchTeamOfficerName — 등록된 감독·단장만 일치 · 일반 선수·빈 이름은 null', () => {
    const wolves = OFFICERS?.teams['3085'];
    expect(matchTeamOfficerName(wolves, '이준석')?.role).toBe('감독');
    expect(matchTeamOfficerName(wolves, ' 김원섭 ')?.role).toBe('단장');
    expect(matchTeamOfficerName(wolves, '원영식')).toBeNull();
    expect(matchTeamOfficerName(wolves, '')).toBeNull();
    expect(matchTeamOfficerName(OFFICERS?.teams['37461'], '박선수')).toBeNull();
    expect(matchTeamOfficerName(null, '이준석')).toBeNull();
  });

  it('findOfficerMatch — club_id 또는 정규화 팀명으로 팀을 찾아 이름을 대조한다', () => {
    expect(findOfficerMatch(OFFICERS, '3085', 'WOLVES', '이준석')?.name).toBe('이준석');
    expect(findOfficerMatch(OFFICERS, '', 'wolves', '김원섭')?.name).toBe('김원섭');
    expect(findOfficerMatch(OFFICERS, '3085', 'WOLVES', '원영식')).toBeNull();
    expect(findOfficerMatch(OFFICERS, '37461', '원주다저스', '박선수')).toBeNull();
    expect(findOfficerMatch(null, '3085', 'WOLVES', '이준석')).toBeNull();
  });
});

describe('소스 가드 — 내 팀 로스터 나 선택 · 감독·단장 전용 권한 신청 노출 · 모달 입력 잠금', () => {
  const MODAL = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');
  const HOME = readFileSync('src/features/wonju/components/MyTeamsHomeSection.tsx', 'utf8');
  const APPLY = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
  const APP = readFileSync('src/wonju.tsx', 'utf8');
  const LEADERBOARD = readFileSync('src/features/wonju/components/LeaderboardView.tsx', 'utf8');

  it('MyTeamsModal — 팀별 `나 선택`·칩·로스터 검색 목록 + 저장 시 내 선수 반영', () => {
    expect(MODAL).toContain('my-team-player-pick-');
    expect(MODAL).toContain('my-team-player-chip-');
    expect(MODAL).toContain('my-team-player-clear-');
    expect(MODAL).toContain('my-team-player-picker');
    expect(MODAL).toContain('my-team-player-search');
    expect(MODAL).toContain('my-team-player-list');
    expect(MODAL).toContain('⚾ 나: {playerLabel}');
    expect(MODAL).toContain('나 선택');
    expect(MODAL).toContain('saveMyTeamPlayersForTeams(nextTeams, playerDraft)');
    expect(MODAL).toContain('findRosterForTeam(rosters, pickTeam)');
    expect(MODAL).toContain('toMyTeamPlayer(team, player)');
  });

  it('MyTeamsModal — 권한 신청 링크는 고른 내 이름이 감독·단장과 일치할 때만(officerEligible)', () => {
    expect(MODAL).toContain('findOfficerMatch(officersData, t.clubId, t.name, picked.name)');
    expect(MODAL).toContain('onOpenOfficerApply && !officer.approved && officerEligible ?');
    // 내 이름을 고른 팀이 있을 때만 락커룸 데이터를 조용히 비교용으로 불러온다
    expect(MODAL).toContain('if (!open || !hasPickedPlayer || officersData) return;');
    // 임원 명단 자체는 DOM 에 출력하지 않는다 — 이름 칩·명단 출력 코드 없음
    expect(MODAL).not.toContain('selectRosterOfficers');
  });

  it('MyTeamsHomeSection — 내 이름 일치 시에만 운영진 권한 신청 · 내 기록 보기 1탭 프로필', () => {
    expect(HOME).toContain('findOfficerMatch(officersData, team.clubId, team.name, candidateName)');
    expect(HOME).toContain('onOpenOfficerApply && officerMatch ?');
    expect(HOME).toContain('my-team-my-player-profile-');
    expect(HOME).toContain('내 기록 보기');
    expect(HOME).toContain('onClick={() => onOpenPlayer(myPlayer.playerId as string)}');
    expect(HOME).toContain('myPlayer && !member');
    // 내 이름이 있는 팀이 있을 때만 락커룸 데이터 비교용 fetch
    expect(HOME).toContain('if (!hasCandidateName || officersData) return;');
    expect(HOME).toContain('getTeamOfficers()');
    // 하단 조용한 링크는 팀이 없을 때만 — 팀만 선택·일반 선수는 숨김
    expect(HOME).toContain(') : teams.length === 0 ? (');
    expect(HOME).not.toContain('selectRosterOfficers');
  });

  it('OfficerApplyModal — 등록 감독·단장 팀은 내 이름 입력칸 readOnly · ★ 내 팀 내 이름 자동 선택 · 직책 필터', () => {
    expect(APPLY).toContain('readOnly={rosterLocked}');
    expect(APPLY).toContain('const rosterLocked = rosterAll.length > 0;');
    expect(APPLY).toContain('officer-name-lock-note');
    expect(APPLY).toContain('officer-name-free-note');
    expect(APPLY).toContain('getMyTeamPlayer({ clubId: selectedTeam?.clubId, name: teamName })');
    expect(APPLY).toContain('matchTeamOfficerName(rosterTeam, stored.name)');
    expect(APPLY).toContain('setApplicantName((prev) => (prev.trim() ? prev : hit.name));');
    expect(APPLY).toContain('const allowed = selectRosterOfficers(');
    expect(APPLY).toContain('OFFICER_ROLE_LABELS[r]');
    expect(APPLY).toContain('rosterRoleEmpty');
    // 비로그인 시 임원 데이터 요청 0회 규칙 유지
    expect(APPLY).toContain('if (!open || !session) return;');
  });

  it('App · LeaderboardView 연결 — 내 팀 모달에 로스터 전달 · 홈 카드에 프로필 직행 콜백', () => {
    expect(APP).toContain('rosters={feedbackRosters}');
    const modalIdx = APP.indexOf('<MyTeamsModal');
    expect(modalIdx).toBeGreaterThan(-1);
    expect(APP.slice(modalIdx, modalIdx + 300)).toContain('rosters={feedbackRosters}');
    expect(LEADERBOARD).toContain('onOpenPlayer={openPlayerProfile}');
    expect(LEADERBOARD).toContain('onOpenOfficerApply={onOpenOfficerApply}');
  });
});
