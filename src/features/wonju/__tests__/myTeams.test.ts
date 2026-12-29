import { describe, expect, it } from 'vitest';
import {
  LEGACY_MY_TEAM_KEY,
  MY_TEAMS_KEY,
  MY_TEAMS_MAX,
  buildTeamChoices,
  countMyTeamsByLeague,
  getMyTeams,
  isMyTeam,
  isMyTeamGame,
  normalizeMyTeams,
  pickMyTeamInList,
  pickTeamSeasonStats,
  pickNextGameForTeam,
  removeMyTeamFromList,
  sameTeam,
  setMyTeams,
  toggleMyTeam,
  toggleMyTeamInList,
  type MyTeam
} from '../myTeams';
import { normalizeEmblemManifest, type EmblemManifest, type ScheduleGame } from '../schedule';

class MemoryStorage {
  data = new Map<string, string>();
  removed: string[] = [];
  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
  removeItem(key: string): void {
    this.removed.push(key);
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

const WOLVES: MyTeam = { clubId: '3085', name: 'WOLVES', league: '북원', src: '/emblems/3085.webp' };
const NOBLESSE: MyTeam = { clubId: '39876', name: '노블레스', league: '북원', src: '/emblems/39876.webp' };
const DODGERS: MyTeam = { clubId: '37461', name: '원주다저스', league: '영서', src: '/emblems/37461.webp' };

const MANIFEST = normalizeEmblemManifest({
  clubs: {
    '3085': { name: '원주만도사회인야구단', names: ['WOLVES'], src: '/emblems/3085.webp' },
    '39876': { name: '노블레스', names: ['노블레스'], src: '/emblems/39876.webp' },
    '37461': { name: '원주다저스', names: ['원주다저스'], src: '/emblems/37461.webp' }
  },
  nameIndex: { wolves: '3085', 노블레스: '39876', 원주다저스: '37461' }
}) as EmblemManifest;

const OFFICIAL = {
  offense: [
    { season: 2025, rank: 9, club_id: '3085', team: 'WOLVES', league_norm: '북원', games_total: 10, stats: { ops: 0.5, avg: 0.25 } },
    { season: 2026, rank: 2, club_id: '39876', team: '노블레스', league_norm: '북원', games_total: 16, stats: { ops: 1.1, avg: 0.42 } },
    { season: 2026, rank: 1, club_id: '3085', team: 'WOLVES', league_norm: '북원', games_total: 16, stats: { ops: 1.204, avg: 0.456 } },
    { season: 2026, rank: 1, club_id: '37461', team: '원주다저스', league_norm: '영서', games_total: 16, stats: { ops: 1.05, avg: 0.4 } }
  ],
  defense: [
    { season: 2026, rank: 2, club_id: '3085', team: 'WOLVES', league_norm: '북원', games_total: 16, stats: { w: 12, l: 2, win_pct: 0.857, era: 5.87, whip: 1.98 } },
    { season: 2026, rank: 1, club_id: '37461', team: '원주다저스', league_norm: '영서', games_total: 16, stats: { w: 12, l: 1, win_pct: 0.923, era: 3.1, whip: 1.2 } }
  ]
};

describe('★ 내 팀 — 0팀 · 저장 · 정규화', () => {
  it('0팀(빈 저장소 · 잘못된 값 · 저장소 없음)은 빈 배열', () => {
    const store = new MemoryStorage();
    expect(getMyTeams(store)).toEqual([]);
    store.setItem(MY_TEAMS_KEY, 'not-json');
    expect(getMyTeams(store)).toEqual([]);
    store.setItem(MY_TEAMS_KEY, JSON.stringify({ nope: true }));
    expect(getMyTeams(store)).toEqual([]);
    expect(getMyTeams(null)).toEqual([]);
    expect(getMyTeams(undefined)).toEqual([]);
  });

  it('1팀 저장 → wgg_my_teams_v1 키에 JSON 배열로 남고 그대로 다시 읽힌다', () => {
    const store = new MemoryStorage();
    const saved = setMyTeams([WOLVES], store);
    expect(saved).toEqual([WOLVES]);
    expect(MY_TEAMS_KEY).toBe('wgg_my_teams_v1');
    const raw = store.getItem(MY_TEAMS_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw as string)).toEqual([WOLVES]);
    expect(getMyTeams(store)).toEqual([WOLVES]);
  });

  it('정규화 — 같은 팀 중복 제거 · club_id/팀명 매칭 · 잘못된 항목 버림', () => {
    const list = normalizeMyTeams([
      { clubId: '3085', name: 'WOLVES', league: '북원' },
      { club_id: '3085', team: 'WOLVES', league_norm: '북원' }, // 중복
      { name: '  원주다저스 ', league: '영서리그' },
      null,
      { rubbish: 1 },
      'WJ휴먼스'
    ]);
    // 북원 1 + 영서 1 = 최대 2팀
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ clubId: '3085', name: 'WOLVES', league: '북원' });
    expect(list[1]).toMatchObject({ clubId: '', name: '원주다저스', league: '영서' });
    expect(MY_TEAMS_MAX).toBe(2);
  });

  it('옛 단일 내 팀 키(wonju-gg-schedule-my-team)는 새 키가 없을 때만 1팀으로 이어받는다', () => {
    const store = new MemoryStorage();
    store.setItem(LEGACY_MY_TEAM_KEY, 'WOLVES');
    expect(getMyTeams(store)).toEqual([{ clubId: '', name: 'WOLVES', league: '' }]);
    // 새 키에 명시적으로 0팀([])을 저장하면 옛 키를 다시 읽지 않는다
    setMyTeams([], store);
    expect(store.getItem(MY_TEAMS_KEY)).toBe('[]');
    expect(getMyTeams(store)).toEqual([]);
  });

  it('localStorage 가 막혀 있어도 get/set/toggle 모두 예외 없이 안전하다', () => {
    const blocked = new ThrowingStorage();
    expect(() => getMyTeams(blocked)).not.toThrow();
    expect(getMyTeams(blocked)).toEqual([]);
    expect(() => setMyTeams([WOLVES], blocked)).not.toThrow();
    expect(setMyTeams([WOLVES], blocked)).toEqual([WOLVES]);
    expect(() => toggleMyTeam(WOLVES, blocked)).not.toThrow();
  });
});

describe('★ 내 팀 — 리그당 1팀(북원 1 + 영서 1 = 최대 2팀)', () => {
  it('같은 리그에서 다른 팀을 고르면 기존 팀이 새 팀으로 교체된다 (복수 선택 불가)', () => {
    const store = new MemoryStorage();
    toggleMyTeam(WOLVES, store);
    expect(getMyTeams(store).map((t) => t.name)).toEqual(['WOLVES']);

    // 북원에서 노블레스 선택 → WOLVES 는 자연스럽게 교체
    toggleMyTeam(NOBLESSE, store);
    expect(getMyTeams(store).map((t) => t.name)).toEqual(['노블레스']);

    // 노블레스 해제 → 0팀
    toggleMyTeam(NOBLESSE, store);
    expect(getMyTeams(store)).toEqual([]);
  });

  it('이미 선택된 같은 팀을 다시 누르면 해제된다', () => {
    const store = new MemoryStorage();
    toggleMyTeam(WOLVES, store);
    toggleMyTeam({ ...WOLVES, clubId: '', name: ' wolves ' }, store); // 이름만 같아도 같은 팀
    expect(getMyTeams(store)).toEqual([]);
  });

  it('pickMyTeamInList — 이미 선택된 팀을 다시 눌러도 유지(실수 해제 방지) · 같은 리그는 교체 · 다른 리그는 유지', () => {
    expect(pickMyTeamInList([WOLVES, DODGERS], WOLVES).map((t) => t.name)).toEqual(['WOLVES', '원주다저스']);
    // 이름만 같아도 같은 팀으로 보고 유지
    expect(pickMyTeamInList([WOLVES], { ...WOLVES, clubId: '', name: ' wolves ' }).map((t) => t.name)).toEqual(['WOLVES']);
    // 같은 리그(북원) 다른 팀 → 기존 자리에서 교체(순서 유지), 영서 팀은 그대로
    expect(pickMyTeamInList([WOLVES, DODGERS], NOBLESSE).map((t) => t.name)).toEqual(['노블레스', '원주다저스']);
    // 다른 리그 팀 추가 → 둘 다 유지
    expect(pickMyTeamInList([WOLVES], DODGERS).map((t) => t.name)).toEqual(['WOLVES', '원주다저스']);
  });

  it('removeMyTeamFromList — 지정한 팀만 제거하고 다른 리그 팀은 유지한다', () => {
    expect(removeMyTeamFromList([WOLVES, DODGERS], WOLVES).map((t) => t.name)).toEqual(['원주다저스']);
    expect(removeMyTeamFromList([WOLVES, DODGERS], DODGERS).map((t) => t.name)).toEqual(['WOLVES']);
    expect(removeMyTeamFromList([WOLVES], WOLVES)).toEqual([]);
    expect(removeMyTeamFromList([WOLVES, DODGERS], NOBLESSE).map((t) => t.name)).toEqual(['WOLVES', '원주다저스']);
    expect(removeMyTeamFromList([], WOLVES)).toEqual([]);
  });

  it('북원 1팀 + 영서 1팀(이중자)은 함께 유지되고, 한쪽 교체·해제가 다른 쪽에 영향을 주지 않는다', () => {
    const store = new MemoryStorage();
    toggleMyTeam(WOLVES, store);
    toggleMyTeam(DODGERS, store);
    expect(getMyTeams(store).map((t) => `${t.league}:${t.name}`)).toEqual(['북원:WOLVES', '영서:원주다저스']);

    // 영서에서 다른 팀으로 교체해도 북원 WOLVES 는 그대로
    const otherYeongseo: MyTeam = { clubId: '12335', name: '머스틴스', league: '영서' };
    toggleMyTeam(otherYeongseo, store);
    expect(getMyTeams(store).map((t) => t.name)).toEqual(['WOLVES', '머스틴스']);

    // 북원 WOLVES 해제 → 영서 머스틴스만 남는다
    toggleMyTeam(WOLVES, store);
    expect(getMyTeams(store).map((t) => t.name)).toEqual(['머스틴스']);

    // count 헬퍼
    expect(countMyTeamsByLeague([WOLVES, DODGERS])).toEqual({ total: 2, bukwon: 1, yeongseo: 1 });
  });

  it('정규화에서도 리그당 1팀 · 총 2팀 상한을 지킨다', () => {
    const three = normalizeMyTeams([
      { clubId: '3085', name: 'WOLVES', league: '북원' },
      { clubId: '39876', name: '노블레스', league: '북원' },
      { clubId: '37461', name: '원주다저스', league: '영서' },
      { clubId: '12335', name: '머스틴스', league: '영서' }
    ]);
    expect(three.map((t) => t.name)).toEqual(['WOLVES', '원주다저스']);

    // 순수 토글 함수도 같은 규칙
    const next = toggleMyTeamInList([WOLVES, DODGERS], NOBLESSE);
    expect(next.map((t) => t.name).sort()).toEqual(['노블레스', '원주다저스'].sort());
    expect(next).toHaveLength(2);
  });
});

describe('★ 내 팀 — 경기 매칭 · 선택 목록 · 홈 지표', () => {
  it('isMyTeam / isMyTeamGame — club_id 우선, 없으면 정규화 팀명', () => {
    expect(sameTeam(WOLVES, { clubId: '3085', name: '원주만도사회인야구단' })).toBe(true);
    expect(sameTeam(WOLVES, { name: ' wolves ' })).toBe(true);
    expect(sameTeam(WOLVES, { clubId: '39876', name: '노블레스' })).toBe(false);

    const game = {
      home: '원주만도사회인야구단',
      away: '노블레스',
      homeClubId: '3085',
      awayClubId: '39876'
    };
    expect(isMyTeamGame(game, [WOLVES])).toBe(true);
    expect(isMyTeamGame(game, [DODGERS])).toBe(false);
    expect(isMyTeamGame(game, [])).toBe(false);
    expect(isMyTeam([WOLVES, DODGERS], { name: '원주다저스' })).toBe(true);
  });

  it('다음 경기 — 내 팀의 오늘 이후 예정 경기 중 가장 빠른 것 (취소·종료 제외)', () => {
    const games: ScheduleGame[] = [
      { id: 'b', league: 'bukwon', date: '2027-03-20', dayLabel: '토', time: '11:00', stadium: '태장3구장', home: 'WOLVES', away: '노블레스', status: 'scheduled', homeClubId: '3085', awayClubId: '39876' },
      { id: 'a', league: 'bukwon', date: '2027-03-20', dayLabel: '토', time: '09:00', stadium: '태장2구장', home: '노블레스', away: 'WOLVES', status: 'scheduled', homeClubId: '39876', awayClubId: '3085' },
      { id: 'c', league: 'bukwon', date: '2027-03-13', dayLabel: '토', time: '09:00', stadium: '태장2구장', home: 'WOLVES', away: '노블레스', status: 'cancelled', homeClubId: '3085', awayClubId: '39876' }
    ];
    const next = pickNextGameForTeam(games, WOLVES, '2027-03-01');
    expect(next?.id).toBe('a');
    expect(pickNextGameForTeam([], WOLVES, '2027-03-01')).toBeNull();
  });

  it('buildTeamChoices — 공식 최신 시즌(2026) 팀을 북원/영서로 나누고 로고를 매칭한다', () => {
    const choices = buildTeamChoices(OFFICIAL, MANIFEST);
    expect(choices.map((c) => `${c.league}:${c.name}:${c.rank}`)).toEqual([
      '북원:WOLVES:1',
      '북원:노블레스:2',
      '영서:원주다저스:1'
    ]);
    expect(choices[0].src).toBe('/emblems/3085.webp');
    // 공식 랭킹을 못 불러오면 로고 매니페스트 팀 목록으로 폴백
    const fallback = buildTeamChoices(null, MANIFEST);
    expect(fallback).toHaveLength(3);
    expect(fallback.every((c) => c.league === '북원')).toBe(true);
  });

  it('pickTeamSeasonStats — 최신 시즌 전적·순위·OPS·ERA 를 뽑는다', () => {
    const stat = pickTeamSeasonStats(OFFICIAL, WOLVES);
    expect(stat).toMatchObject({
      season: 2026,
      league: '북원',
      leagueTeamCount: 2,
      offenseRank: 1,
      defenseRank: 2,
      wins: 12,
      losses: 2,
      winPct: 0.857,
      teamOps: 1.204,
      teamEra: 5.87
    });
    expect(pickTeamSeasonStats(OFFICIAL, DODGERS)?.league).toBe('영서');
    expect(pickTeamSeasonStats(OFFICIAL, { name: '없는팀' })).toBeNull();
    expect(pickTeamSeasonStats(null, WOLVES)).toBeNull();
  });
});
