import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ScheduleHomeCard, { buildScheduleHomeSummary } from '../components/ScheduleHomeCard';
import { pickNextGameForMyTeams, type MyTeam } from '../myTeams';
import type { ScheduleGame, ScheduleUpcomingData } from '../schedule';

// ── 홈 일정 진입 카드 — ★ 내 팀(wgg_my_teams_v1 · 최대 2팀) 다음 경기 요약 ─────
//   테스트 전용 가상 샘플(실제 배포 JSON 에는 절대 들어가지 않는다)

const WOLVES: MyTeam = { clubId: '3085', name: 'WOLVES', league: '북원', src: '/emblems/3085.webp' };
const DODGERS: MyTeam = { clubId: '37461', name: '원주다저스', league: '영서', src: '/emblems/37461.webp' };
const TODAY = '2027-03-01';

function game(over: Partial<ScheduleGame> & Pick<ScheduleGame, 'id' | 'date' | 'dayLabel' | 'league' | 'home' | 'away'>): ScheduleGame {
  return {
    time: '09:00',
    stadium: '태장2구장',
    status: 'scheduled',
    ...over
  };
}

const DODGERS_SAT = game({
  id: 'yeongseo-sat',
  league: 'yeongseo',
  date: '2027-03-13',
  dayLabel: '토',
  time: '09:00',
  stadium: '태장3구장',
  home: '원주다저스',
  away: '평창쉬리',
  homeClubId: '37461',
  awayClubId: '99999'
});
const WOLVES_SUN = game({
  id: 'bukwon-sun',
  league: 'bukwon',
  date: '2027-03-14',
  dayLabel: '일',
  time: '11:00',
  stadium: '태장2구장',
  home: '노블레스',
  away: 'WOLVES',
  homeClubId: '39876',
  awayClubId: '3085'
});
const NEUTRAL_SUN = game({
  id: 'neutral-sun',
  league: 'bukwon',
  date: '2027-03-14',
  dayLabel: '일',
  time: '14:00',
  stadium: '태장4구장',
  home: '노블레스',
  away: '원주크레인스',
  homeClubId: '39876',
  awayClubId: '77777'
});

function data(games: ScheduleGame[]): ScheduleUpcomingData {
  return { season: 2027, updatedAt: null, sourceUrl: 'https://www.gameone.kr/league/?lig_idx=146', games };
}

describe('ScheduleHomeCard — ★ 내 팀(0팀/1팀/2팀) 다음 경기 요약', () => {
  it('일정 데이터 0건이면 내 팀과 무관하게 공지 대기 문구', () => {
    expect(buildScheduleHomeSummary(null, [], TODAY)).toBe('2027 시즌 경기일정 공지 대기 중');
    expect(buildScheduleHomeSummary(data([]), [WOLVES], TODAY)).toBe('2027 시즌 경기일정 공지 대기 중');
  });

  it('0팀: 전체 다음 예정 경기를 보여 준다', () => {
    const summary = buildScheduleHomeSummary(data([WOLVES_SUN, DODGERS_SAT]), [], TODAY);
    expect(summary).toBe('다음 경기 · 3월 13일 (토) 09:00 · 태장 3구장 · 원주다저스 vs 평창쉬리');
  });

  it('1팀: 내 팀 다음 경기 한 줄 (홈/원정 구분 없이 팀명 기준)', () => {
    const summary = buildScheduleHomeSummary(data([WOLVES_SUN, DODGERS_SAT, NEUTRAL_SUN]), [WOLVES], TODAY);
    expect(summary).toBe('내 팀 WOLVES 다음 경기 · 3월 14일 (일) 11:00 · 태장 2구장');
  });

  it('2팀: 두 팀 중 가장 빠른 다음 경기를 고른다 (영서 토요일 < 북원 일요일)', () => {
    const summary = buildScheduleHomeSummary(data([WOLVES_SUN, DODGERS_SAT]), [WOLVES, DODGERS], TODAY);
    expect(summary).toBe('내 팀 원주다저스 다음 경기 · 3월 13일 (토) 09:00 · 태장 3구장');

    // 선택 순서를 바꿔도 가장 빠른 경기(날짜·시간 기준)는 그대로
    const reversed = buildScheduleHomeSummary(data([WOLVES_SUN, DODGERS_SAT]), [DODGERS, WOLVES], TODAY);
    expect(reversed).toBe('내 팀 원주다저스 다음 경기 · 3월 13일 (토) 09:00 · 태장 3구장');
  });

  it('2팀: 한 팀만 경기가 있으면 그 팀 경기를 보여 주고, 둘 다 없으면 전체 다음 경기로 폴백', () => {
    const onlyWolves = buildScheduleHomeSummary(data([WOLVES_SUN, NEUTRAL_SUN]), [WOLVES, DODGERS], TODAY);
    expect(onlyWolves).toBe('내 팀 WOLVES 다음 경기 · 3월 14일 (일) 11:00 · 태장 2구장');

    const noMine = buildScheduleHomeSummary(data([NEUTRAL_SUN]), [WOLVES, DODGERS], TODAY);
    expect(noMine).toBe('다음 경기 · 3월 14일 (일) 14:00 · 태장 4구장 · 노블레스 vs 원주크레인스');
  });

  it('2팀: 같은 날이면 시간이 빠른 경기, 같은 시각이면 먼저 선택한 팀', () => {
    const wolvesEarly = game({
      id: 'wolves-early',
      league: 'bukwon',
      date: '2027-03-14',
      dayLabel: '일',
      time: '09:00',
      home: 'WOLVES',
      away: '노블레스',
      homeClubId: '3085',
      awayClubId: '39876'
    });
    expect(buildScheduleHomeSummary(data([WOLVES_SUN, wolvesEarly]), [WOLVES], TODAY)).toBe(
      '내 팀 WOLVES 다음 경기 · 3월 14일 (일) 09:00 · 태장 2구장'
    );
    const tie = pickNextGameForMyTeams([WOLVES_SUN, DODGERS_SAT], [DODGERS, WOLVES], TODAY);
    expect(tie?.team.name).toBe('원주다저스');
  });

  it('내 팀 매칭은 club_id 우선 — 게임원 표시명이 달라도 찾고, 요약에는 내 팀 이름을 쓴다', () => {
    const team: MyTeam = { clubId: '3085', name: '울브스', league: '북원' };
    const summary = buildScheduleHomeSummary(data([WOLVES_SUN]), [team], TODAY);
    expect(summary).toBe('내 팀 울브스 다음 경기 · 3월 14일 (일) 11:00 · 태장 2구장');
  });

  it('취소·종료·지난 경기는 내 팀 다음 경기에서 제외한다', () => {
    const cancelled = game({
      id: 'cancelled',
      league: 'yeongseo',
      date: '2027-03-06',
      dayLabel: '토',
      home: '원주다저스',
      away: '평창쉬리',
      homeClubId: '37461',
      status: 'cancelled'
    });
    const completed = game({
      id: 'completed',
      league: 'yeongseo',
      date: '2027-03-07',
      dayLabel: '일',
      home: '원주다저스',
      away: '평창쉬리',
      homeClubId: '37461',
      status: 'completed',
      homeScore: 5,
      awayScore: 3
    });
    const past = game({
      id: 'past',
      league: 'yeongseo',
      date: '2027-02-27',
      dayLabel: '토',
      home: '원주다저스',
      away: '평창쉬리',
      homeClubId: '37461'
    });
    const summary = buildScheduleHomeSummary(data([cancelled, completed, past, WOLVES_SUN]), [DODGERS, WOLVES], TODAY);
    expect(summary).toBe('내 팀 WOLVES 다음 경기 · 3월 14일 (일) 11:00 · 태장 2구장');
    expect(pickNextGameForMyTeams([cancelled, completed, past], [DODGERS], TODAY)).toBeNull();
  });

  it('내 팀이 3개 넘게 들어와도 최대 2팀(앞의 2팀)만 본다', () => {
    const third: MyTeam = { clubId: '39876', name: '노블레스', league: '북원' };
    const onlyThird = game({
      id: 'third-only',
      league: 'bukwon',
      date: '2027-03-20',
      dayLabel: '토',
      home: '노블레스',
      away: '원주크레인스',
      homeClubId: '39876'
    });
    expect(pickNextGameForMyTeams([onlyThird], [WOLVES, DODGERS, third], TODAY)).toBeNull();
    expect(pickNextGameForMyTeams([WOLVES_SUN], [], TODAY)).toBeNull();
  });

  it('렌더: 일정 진입 카드가 그대로 렌더되고 요약 줄을 표시한다 (오픈 후 2027-03-02 KST)', () => {
    // 2027 시즌 경기일정 오픈 게이트: 카드 자체가 2027-03-02 00:00 KST 오픈 후에만 렌더된다
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-02T00:00:00+09:00'));
    try {
      const html = renderToStaticMarkup(<ScheduleHomeCard onOpenSchedule={() => undefined} />);
      expect(html).toContain('data-testid="schedule-home-card"');
      expect(html).toContain('2027 시즌 경기일정');
      expect(html).toContain('2027 시즌 경기일정 공지 대기 중');
    } finally {
      vi.useRealTimers();
    }
  });

  it('렌더: 오픈 전(2026-12-31)에는 카드가 null — 노출 0건', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-31T12:00:00+09:00'));
    try {
      expect(renderToStaticMarkup(<ScheduleHomeCard onOpenSchedule={() => undefined} />)).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ScheduleHomeCard — ★ 내 팀 신규 저장 키(wgg_my_teams_v1) 연동 소스 가드', () => {
  const cardSrc = readFileSync('src/features/wonju/components/ScheduleHomeCard.tsx', 'utf8');
  const myTeamsSrc = readFileSync('src/features/wonju/myTeams.ts', 'utf8');
  const scheduleSrc = readFileSync('src/features/wonju/schedule.ts', 'utf8');

  it('ScheduleHomeCard 는 useMyTeams(신규 키) 를 쓰고 옛 단일 팀 키 헬퍼를 쓰지 않는다', () => {
    expect(cardSrc).toContain('useMyTeams()');
    expect(cardSrc).toContain('pickNextGameForMyTeams');
    expect(cardSrc).not.toContain('loadMyTeam');
    expect(cardSrc).not.toContain('saveMyTeam');
    expect(cardSrc).not.toMatch(/\bpickNextGame\s*\(/);
    expect(cardSrc).not.toContain('wonju-gg-schedule-my-team');
  });

  it('신규 키는 wgg_my_teams_v1 — 옛 키는 읽기 폴백으로만 남는다', () => {
    expect(myTeamsSrc).toContain("export const MY_TEAMS_KEY = 'wgg_my_teams_v1'");
    expect(myTeamsSrc).toContain("export function pickNextGameForMyTeams");
  });

  it('schedule.ts 의 옛 단일 팀 레거시 헬퍼(loadMyTeam/saveMyTeam/pickNextGame)는 제거됐다', () => {
    expect(scheduleSrc).not.toContain('SCHEDULE_MY_TEAM_KEY');
    expect(scheduleSrc).not.toContain('export function loadMyTeam');
    expect(scheduleSrc).not.toContain('export function saveMyTeam');
    expect(scheduleSrc).not.toContain('export function pickNextGame(');
  });
});
