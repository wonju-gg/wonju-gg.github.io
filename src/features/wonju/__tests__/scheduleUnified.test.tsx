import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SCHEDULE_DEFAULT_LEAGUE_TAB,
  SCHEDULE_LEAGUE_TABS,
  SCHEDULE_STADIUMS,
  forfeitSideLabel,
  gameHighlightTags,
  gameWinner,
  groupScheduleGames,
  isForfeitGame,
  normalizeEmblemManifest,
  normalizeScheduleData,
  resolveEmblemSrc,
  shouldShowMvpBatter,
  shouldShowWinningPitcher,
  teamInitials,
  type EmblemManifest,
  type ScheduleGame,
  type ScheduleUpcomingData
} from '../schedule';
import { ScheduleGameCard } from '../components/ScheduleGameCard';
import type { WeatherSnapshot } from '../weather';

// ── 가상 샘플(테스트 전용 · 실제 배포 JSON 에는 절대 들어가지 않는다) ──────────
const RAW = {
  season: 2027,
  updatedAt: '2027-03-20T12:00:00+09:00',
  sourceUrl: 'https://www.gameone.kr/league/?lig_idx=146',
  games: [
    {
      id: 'g-scheduled',
      league: 'bukwon',
      date: '2027-03-20',
      dayLabel: '토',
      time: '09:00',
      stadium: '태장2구장',
      home: 'WOLVES',
      away: '노블레스',
      status: 'scheduled',
      home_club_id: '3085',
      away_club_id: '39876'
    },
    {
      id: 'g-completed',
      league: 'bukwon',
      date: '2027-03-20',
      dayLabel: '토',
      time: '11:00',
      stadium: '태장3구장',
      home: 'WOLVES',
      away: '노블레스',
      status: 'completed',
      home_club_id: '3085',
      away_club_id: '39876',
      home_score: 9,
      away_score: 4,
      mvp_batter: {
        name: '원영식',
        back_number: '17',
        summary: '4타수 4안타(2루타 1·3루타 1) 4타점 3득점',
        score: 12.5,
        highlights: ['홈런 1', '사이클링 히트']
      },
      winning_pitcher: { name: '김투수', summary: '6이닝 7삼진 2실점' }
    },
    {
      id: 'g-forfeit',
      league: 'yeongseo',
      date: '2027-03-21',
      dayLabel: '일',
      time: '09:00',
      stadium: '태장4구장',
      home: '모라치기',
      away: '원주 라피즈',
      status: 'forfeit',
      home_club_id: '1435',
      away_club_id: '2557',
      home_score: 0,
      away_score: 7,
      note: '몰수승',
      // 몰수 경기에 잘못 들어간 수훈·승리 데이터는 정규화 단계에서 버려진다
      mvp_batter: { name: '몰수선수', summary: '3타수 3안타 3타점' },
      winning_pitcher: { name: '몰수투수', summary: '5이닝 5삼진 0실점' }
    },
    {
      id: 'g-cancelled',
      league: 'yeongseo',
      date: '2027-03-27',
      dayLabel: '토',
      time: '09:00',
      stadium: '태장3구장',
      home: '모라치기',
      away: '원주 라이즈',
      status: 'cancelled',
      note: '우천 취소'
    },
    {
      // 하위 호환(옛 값): canceled → cancelled · done → completed
      id: 'g-legacy-canceled',
      league: 'yeongseo',
      date: '2027-04-03',
      dayLabel: '토',
      time: '09:00',
      stadium: '태장2구장',
      home: '모라치기',
      away: '원주 라피즈',
      status: 'canceled',
      note: '우천 취소'
    },
    {
      id: 'g-legacy-done',
      league: 'yeongseo',
      date: '2027-04-04',
      dayLabel: '일',
      time: '11:00',
      stadium: '태장2구장',
      home: '모라치기',
      away: '원주 라피즈',
      status: 'done',
      home_score: 3,
      away_score: 5
    },
    {
      // 운영하지 않는 태장 1구장 행은 버린다
      id: 'g-stadium-1',
      league: 'bukwon',
      date: '2027-04-10',
      dayLabel: '토',
      time: '09:00',
      stadium: '태장1구장',
      home: 'WOLVES',
      away: '노블레스',
      status: 'scheduled'
    }
  ]
};

const MANIFEST: EmblemManifest = normalizeEmblemManifest({
  clubs: {
    '3085': { name: '원주만도사회인야구단', names: ['원주만도사회인야구단', 'WOLVES'], src: '/emblems/3085.webp' },
    '39876': { name: '노블레스', names: ['노블레스'], src: '/emblems/39876.webp' },
    '1319': { name: '원야회', names: ['원야회', '원야회 북원'], src: '/emblems/1319.webp' },
    '11752': { name: '원야회', names: ['원야회', '원야회 영서'], src: '/emblems/11752.webp' }
  },
  nameIndex: { wolves: '3085', 노블레스: '39876' },
  ambiguousNames: { 원야회: ['11752', '1319'] }
}) as EmblemManifest;

const WEATHER: WeatherSnapshot = {
  temp: 8,
  precipProb: 20,
  code: 1,
  emoji: '☀️',
  label: '대체로 맑음',
  rainRisk: false,
  riskKind: null,
  riskLabel: null
};

function gameById(data: ScheduleUpcomingData, id: string): ScheduleGame {
  const g = data.games.find((x) => x.id === id);
  if (!g) throw new Error(`missing ${id}`);
  return g;
}

function renderCard(game: ScheduleGame, manifest: EmblemManifest | null = MANIFEST): string {
  return renderToStaticMarkup(
    <ScheduleGameCard game={game} myTeam="" manifest={manifest} weather={WEATHER} />
  );
}

describe('2027 통합 일정→결과 — 정규화 · 상태', () => {
  const data = normalizeScheduleData(RAW) as ScheduleUpcomingData;

  it('운영 구장은 태장 2·3·4구장만 (태장 1구장 행은 버린다)', () => {
    expect(SCHEDULE_STADIUMS).toEqual(['태장2구장', '태장3구장', '태장4구장']);
    expect(data.games.some((g) => g.id === 'g-stadium-1')).toBe(false);
    expect(data.games.every((g) => g.stadium !== ('태장1구장' as unknown as string))).toBe(true);
  });

  it('옛 상태값 하위 호환: canceled → cancelled · done → completed · 누락 → scheduled', () => {
    expect(gameById(data, 'g-legacy-canceled').status).toBe('cancelled');
    expect(gameById(data, 'g-legacy-done').status).toBe('completed');
    const noStatus = normalizeScheduleData({
      season: 2027,
      updatedAt: null,
      sourceUrl: 'https://www.gameone.kr/league/?lig_idx=146',
      games: [
        {
          id: 'x',
          league: 'bukwon',
          date: '2027-05-01',
          dayLabel: '토',
          time: '09:00',
          stadium: '태장2구장',
          home: 'A',
          away: 'B'
        }
      ]
    });
    expect(noStatus?.games[0].status).toBe('scheduled');
  });

  it('snake_case → 화면 타입(camelCase)과 club_id·점수·수훈·승리 투수', () => {
    const g = gameById(data, 'g-completed');
    expect(g.homeClubId).toBe('3085');
    expect(g.awayClubId).toBe('39876');
    expect(g.homeScore).toBe(9);
    expect(g.awayScore).toBe(4);
    expect(g.mvpBatter?.name).toBe('원영식');
    expect(g.mvpBatter?.backNumber).toBe('17');
    // highlights 는 사이클링 히트가 최우선으로 정렬된다
    expect(g.mvpBatter?.highlights).toEqual(['사이클링 히트', '홈런 1']);
    expect(g.winningPitcher?.name).toBe('김투수');
  });

  it('몰수(forfeit) 경기는 수훈 타자·승리 투수를 절대 남기지 않는다', () => {
    const g = gameById(data, 'g-forfeit');
    expect(isForfeitGame(g)).toBe(true);
    expect(g.mvpBatter).toBeUndefined();
    expect(g.winningPitcher).toBeUndefined();
    expect(shouldShowMvpBatter(g)).toBe(false);
    expect(shouldShowWinningPitcher(g)).toBe(false);
    expect(gameHighlightTags(g)).toEqual([]);
    expect(forfeitSideLabel(g, 'home')).toBe('몰수패');
    expect(forfeitSideLabel(g, 'away')).toBe('몰수승');
  });

  it('그라운드 홈런 문구는 강조 태그에서 반드시 걸러진다', () => {
    expect(gameHighlightTags({ ...gameById(data, 'g-completed'), highlights: ['그라운드 홈런 2', '홈런 1'] })).toEqual([
      '사이클링 히트',
      '홈런 1'
    ]);
  });

  it('완료 경기 승자 판정', () => {
    expect(gameWinner(gameById(data, 'g-completed'))).toBe('home');
    expect(gameWinner(gameById(data, 'g-forfeit'))).toBe('away');
    expect(shouldShowMvpBatter(gameById(data, 'g-scheduled'))).toBe(false);
  });
});

describe('2027 통합 일정→결과 — 리그 필터 [북원 | 영서]', () => {
  const data = normalizeScheduleData(RAW) as ScheduleUpcomingData;

  it('탭은 북원·영서 2개뿐 (전체 없음) · 기본 선택 북원', () => {
    expect(SCHEDULE_LEAGUE_TABS.map((t) => t.id)).toEqual(['bukwon', 'yeongseo']);
    expect(SCHEDULE_LEAGUE_TABS.map((t) => t.label)).toEqual(['북원', '영서']);
    expect(SCHEDULE_LEAGUE_TABS.some((t) => t.id === ('all' as unknown as string))).toBe(false);
    expect(SCHEDULE_DEFAULT_LEAGUE_TAB).toBe('bukwon');
  });

  it('필터는 예정·종료·몰수·취소 모든 상태에 동일하게 적용된다', () => {
    const buk = groupScheduleGames(data.games, 'bukwon');
    const bukGames = buk.flatMap((g) => g.games);
    expect(bukGames.map((g) => g.status).sort()).toEqual(['completed', 'scheduled']);
    const ys = groupScheduleGames(data.games, 'yeongseo');
    const ysGames = ys.flatMap((g) => g.games);
    expect(ysGames.map((g) => g.status).sort()).toEqual(['cancelled', 'cancelled', 'completed', 'forfeit']);
  });
});

describe('2027 통합 일정→결과 — 상태별 카드 렌더링', () => {
  const data = normalizeScheduleData(RAW) as ScheduleUpcomingData;

  it('scheduled: 시간 · 태장 2구장 · 엠블럼 VS 팀명 · 날씨', () => {
    const html = renderCard(gameById(data, 'g-scheduled'));
    expect(html).toContain('data-status="scheduled"');
    expect(html).toContain('09:00');
    expect(html).toContain('태장 2구장');
    expect(html).toContain('VS');
    expect(html).toContain('WOLVES');
    expect(html).toContain('노블레스');
    expect(html).toContain('/emblems/3085.webp');
    expect(html).toContain('/emblems/39876.webp');
    expect(html).toContain('schedule-weather-chip');
    expect(html).not.toContain('schedule-score');
    expect(html).not.toContain('schedule-mvp-line');
  });

  it('completed: 골드/그레이 스코어 + 종료 + 수훈(자체 산정 · 사이클링 히트 최우선 · 홈런) + 승리 투수', () => {
    const html = renderCard(gameById(data, 'g-completed'));
    expect(html).toContain('data-status="completed"');
    expect(html).toContain('schedule-score');
    expect(html).toContain('>9<');
    expect(html).toContain('>4<');
    expect(html).toContain('종료');
    expect(html).toContain('수훈');
    expect(html).toContain('자체 산정');
    expect(html).toContain('원영식');
    expect(html).toContain('#17');
    expect(html).toContain('schedule-highlight-cycle');
    expect(html).toContain('사이클링 히트');
    expect(html).toContain('schedule-highlight-homerun');
    expect(html).toContain('홈런 1');
    // 사이클링 히트가 홈런 태그보다 먼저 온다 (수훈 줄 최우선)
    expect(html.indexOf('사이클링 히트')).toBeLessThan(html.indexOf('홈런 1'));
    expect(html).toContain('schedule-pitcher-line');
    expect(html).toContain('김투수');
    // 완료 카드에는 VS 가 없다
    expect(html.includes('>VS</span>')).toBe(false);
  });

  it('forfeit: 몰수승/몰수패 앰버 배지 + 스코어 — 수훈·승리 줄 자동 숨김', () => {
    const html = renderCard(gameById(data, 'g-forfeit'));
    expect(html).toContain('data-status="forfeit"');
    expect(html).toContain('몰수승');
    expect(html).toContain('몰수패');
    expect(html).toContain('schedule-score');
    expect(html).toContain('schedule-forfeit-side');
    expect(html).not.toContain('schedule-mvp-line');
    expect(html).not.toContain('schedule-pitcher-line');
    expect(html).not.toContain('몰수선수');
    expect(html).not.toContain('몰수투수');
  });

  it('cancelled: 우천 취소 배지 · 스코어/수훈 없음', () => {
    const html = renderCard(gameById(data, 'g-cancelled'));
    expect(html).toContain('data-status="cancelled"');
    expect(html).toContain('우천 취소');
    expect(html).not.toContain('schedule-score');
    expect(html).not.toContain('schedule-mvp-line');
    expect(html).not.toContain('schedule-pitcher-line');
  });

  it('로고 매핑이 없으면 팀 이니셜 원형 배지로 자동 폴백한다', () => {
    const html = renderCard(gameById(data, 'g-scheduled'), null);
    expect(html).toContain('schedule-team-initials');
    expect(html).toContain('>WO<');
    expect(html).not.toContain('<img');
  });
});

describe('게임원 팀 엠블럼 매칭 (자체 저장)', () => {
  it('club_id 우선 · 팀명 인덱스 폴백 · 모호한 이름은 매칭하지 않는다', () => {
    expect(resolveEmblemSrc(MANIFEST, '노블레스', '3085')).toBe('/emblems/3085.webp');
    expect(resolveEmblemSrc(MANIFEST, 'WOLVES')).toBe('/emblems/3085.webp');
    expect(resolveEmblemSrc(MANIFEST, '  wolves  ')).toBe('/emblems/3085.webp');
    expect(resolveEmblemSrc(MANIFEST, '원야회')).toBeNull(); // ambiguousNames
    expect(resolveEmblemSrc(MANIFEST, '없는팀')).toBeNull();
    expect(resolveEmblemSrc(null, 'WOLVES', '3085')).toBeNull();
  });

  it('이니셜: 영문 2글자 · 한글 2글자', () => {
    expect(teamInitials('WOLVES')).toBe('WO');
    expect(teamInitials('T. Athletics')).toBe('TA');
    expect(teamInitials('원주다저스')).toBe('원주');
    expect(teamInitials('  ')).toBe('?');
  });

  it('매니페스트 정규화 — 잘못된 항목은 버린다', () => {
    const m = normalizeEmblemManifest({
      clubs: {
        '1': { name: 'A', names: ['A'], src: '/emblems/1.webp' },
        '2': { name: 'B', names: ['B'] } // src 없음 → 제외
      },
      nameIndex: { a: '1', b: '2' }
    });
    expect(m?.count).toBe(1);
    expect(m?.nameIndex).toEqual({ a: '1' });
  });
});

describe('금지 UI 회귀 방지 — 단일 타임라인', () => {
  const modules = import.meta.glob('../components/Schedule*.tsx', {
    query: '?raw',
    import: 'default',
    eager: true
  }) as Record<string, string>;
  const stripComments = (text: string) =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const source = Object.values(modules).map(stripComments).join('\n');

  it('예정|결과 토글 · 게임원 상세 링크 · 결과 카드 저장 버튼이 없다', () => {
    expect(Object.keys(modules).length).toBeGreaterThanOrEqual(2);
    expect(source).not.toContain('게임원 상세');
    expect(source).not.toContain('결과 카드 저장');
    expect(source).not.toContain('schedule-tab-all');
    expect(source).not.toContain("'all'");
    expect(source).not.toContain('태장 1구장');
    expect(source).not.toContain('태장1구장');
  });
});

describe('경기일정 안내 문구 다이어트 — 비시즌 1줄 대기 · 하단 안내 제거', () => {
  const modules = import.meta.glob('../components/ScheduleView.tsx', {
    query: '?raw',
    import: 'default',
    eager: true
  }) as Record<string, string>;
  const stripComments = (text: string) =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const source = Object.values(modules).map(stripComments).join('\n');

  it('빈 상태는 "{시즌} 시즌 경기일정 대기 중" 1줄만 (하드코딩 2027 없이 · 긴 설명 캡션 없음)', () => {
    expect(source).toContain('{season} 시즌 경기일정 대기 중');
    expect(source).not.toContain('2027 시즌 경기일정 대기 중');
    expect(source).not.toContain('2027 시즌 경기일정 공지 대기 중');
    expect(source).not.toContain('공식 경기일정이 공지되면');
    expect(source).not.toContain('자동으로 표시됩니다');
    expect(source).not.toContain('실제 경기가 표시되지 않습니다');
  });

  it('하단 안내 섹션(자동 점검·공식 공지 기준·Open-Meteo 기준·수훈 자체 산정·최근 반영)이 없다', () => {
    expect(source).not.toContain('매주 월요일 아침');
    expect(source).not.toContain('공식 공지가 기준');
    expect(source).not.toContain('Open-Meteo 16일 예보 기준');
    expect(source).not.toContain('자체 산정입니다');
    expect(source).not.toContain('최근 반영');
    expect(source).not.toContain('updatedLabel');
  });

  it('일정 카드·북원|영서 2탭·내 팀 다음 경기 로직은 그대로 유지된다', () => {
    expect(source).toContain('SCHEDULE_LEAGUE_TABS');
    expect(source).toContain('schedule-my-team-card');
    expect(source).toContain('ScheduleGameCard');
  });
});
