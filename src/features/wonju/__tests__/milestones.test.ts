import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RECORDS_BATTER_MILESTONES,
  RECORDS_MILESTONE_DEFAULT_LIMIT,
  RECORDS_MILESTONE_MAX_REMAINING,
  RECORDS_PITCHER_MILESTONES,
  buildRecordsMilestones,
  formatRecordsMilestoneBadge
} from '../milestones';

describe('기록실 통산 이정표 임박 — buildRecordsMilestones', () => {
  type Season = { year: string; league: string; team?: string; [key: string]: any };
  const season = (year: number, league: string, stats: Record<string, number> = {}, team = '테스트팀'): Season => ({
    year: String(year),
    league,
    team,
    ...stats
  });
  const batter = (id: string, name: string, seasons: Season[]) => ({ id, name, type: 'BATTER', seasons });
  const pitcher = (id: string, name: string, seasons: Season[]) => ({ id, name, type: 'PITCHER', seasons });

  const run = (params: Partial<Parameters<typeof buildRecordsMilestones>[0]> & { batters?: any[]; pitchers?: any[] }) =>
    buildRecordsMilestones({
      batters: [],
      pitchers: [],
      family: '북원',
      type: 'BATTER',
      latestYear: 2026,
      ...params
    });

  it('이정표 후보 목록이 기획 기준과 정확히 일치한다', () => {
    expect(RECORDS_BATTER_MILESTONES).toEqual([
      { key: 'h', label: '안타', unit: '개', targets: [50, 100, 150, 200, 250, 300] },
      { key: 'hr', label: '홈런', unit: '개', targets: [10, 20, 30, 50] },
      { key: 'rbi', label: '타점', unit: '점', targets: [50, 100, 150, 200] },
      { key: 'r', label: '득점', unit: '점', targets: [50, 100, 150, 200] },
      { key: 'sb', label: '도루', unit: '개', targets: [30, 50, 100, 150] }
    ]);
    expect(RECORDS_PITCHER_MILESTONES).toEqual([
      { key: 'so', label: '탈삼진', unit: '개', targets: [50, 100, 150, 200, 300] },
      { key: 'w', label: '승', unit: '승', targets: [10, 20, 30, 50] }
    ]);
    expect(RECORDS_MILESTONE_MAX_REMAINING).toBe(5);
    expect(RECORDS_MILESTONE_DEFAULT_LIMIT).toBe(6);
  });

  it('배지 문구는 쉬운 한글 — `100안타까지 1개` · `10승까지 1승`', () => {
    expect(formatRecordsMilestoneBadge(100, '안타', 1, '개')).toBe('100안타까지 1개');
    expect(formatRecordsMilestoneBadge(10, '승', 1, '승')).toBe('10승까지 1승');
    expect(formatRecordsMilestoneBadge(50, '타점', 3, '점')).toBe('50타점까지 3점');
  });

  it('다음 이정표까지 1~5개 남은 선수만 뽑는다 (0개·6개 이상·모두 달성 제외)', () => {
    const rows = run({
      batters: [
        batter('p1', '한개', [season(2026, '2026 북원리그', { h: 99 })]),
        batter('p2', '다섯개', [season(2026, '2026 북원리그', { h: 95 })]),
        batter('p3', '여섯개', [season(2026, '2026 북원리그', { h: 94 })]),
        batter('p4', '삼백개', [season(2026, '2026 북원리그', { h: 300 })]),
        batter('p5', '영개', [season(2026, '2026 북원리그', { h: 0, pa: 4 })])
      ]
    });
    expect(rows.map((r) => r.playerName)).toEqual(['한개', '다섯개']);
    expect(rows[0]).toMatchObject({
      statKey: 'h',
      target: 100,
      current: 99,
      remaining: 1,
      badgeText: '100안타까지 1개',
      currentText: '현재 99안타',
      active: true,
      family: '북원',
      type: 'BATTER'
    });
    expect(rows[1]).toMatchObject({ target: 100, current: 95, remaining: 5 });
  });

  it('해당 리그(계열) 시즌 기록만 합산한다 — 북원 필터에 영서 기록은 섞이지 않는다', () => {
    const players = [
      batter('p1', '합산', [
        season(2025, '2025 북원리그', { h: 90 }),
        season(2026, '2026 영서리그', { h: 5 })
      ]),
      batter('p2', '영서선수', [season(2026, '2026 영서리그', { h: 99 })])
    ];
    const north = run({ batters: players, family: '북원' });
    // 90 + 5(영서) = 95 로 잘못 합산하지 않는다 → 북원은 90개뿐이라 100까지 10개(조건 밖)
    expect(north).toEqual([]);
  });

  it('해당 리그 합산이 95개면(5개 남음) 포함되고, 영서 필터에서는 영서 기록만 본다', () => {
    const players = [
      batter('p1', '합산', [
        season(2025, '2025 북원리그', { h: 90 }),
        season(2026, '2026 북원리그', { h: 5 }),
        season(2026, '2026 영서리그', { h: 40 })
      ]),
      batter('p2', '영서선수', [season(2026, '2026 영서리그', { h: 99 })])
    ];
    const north = run({ batters: players, family: '북원' });
    expect(north).toHaveLength(1);
    expect(north[0]).toMatchObject({ playerName: '합산', current: 95, remaining: 5 });
    const west = run({ batters: players, family: '영서' });
    // 영서 기록만 보면 p1 은 40개(50까지 10개 남음 → 제외), p2 만 99개(1개 남음)
    expect(west.map((r) => `${r.playerName}:${r.current}:${r.remaining}`)).toEqual(['영서선수:99:1']);
  });

  it('투수는 탈삼진·승 이정표만, 타자 풀은 섞지 않는다', () => {
    const rows = run({
      type: 'PITCHER',
      pitchers: [
        pitcher('p1', '삼진왕', [season(2026, '2026 북원리그', { so: 98, w: 3 })]),
        pitcher('p2', '승리왕', [season(2026, '2026 북원리그', { so: 10, w: 9 })])
      ],
      batters: [batter('b1', '타자', [season(2026, '2026 북원리그', { h: 99 })])]
    });
    // 남은 개수가 1개인 승리왕이 먼저, 2개인 삼진왕이 다음
    expect(rows.map((r) => `${r.playerName}:${r.statKey}:${r.target}:${r.remaining}:${r.badgeText}`)).toEqual([
      '승리왕:w:10:1:10승까지 1승',
      '삼진왕:so:100:2:100탈삼진까지 2개'
    ]);
    expect(rows.every((r) => r.type === 'PITCHER')).toBe(true);
    expect(rows.some((r) => r.playerName === '타자')).toBe(false);
  });

  it('최신 시즌(2026) 활동 선수를 비활동 선수보다 먼저 정렬한다', () => {
    const rows = run({
      batters: [
        batter('old', '은퇴선수', [season(2024, '2024 북원리그', { h: 99 })]),
        batter('now', '현역선수', [season(2026, '2026 북원리그', { h: 95 })])
      ]
    });
    expect(rows.map((r) => r.playerName)).toEqual(['현역선수', '은퇴선수']);
    expect(rows[0]).toMatchObject({ active: true, remaining: 5, latestYear: 2026 });
    expect(rows[1]).toMatchObject({ active: false, remaining: 1, latestYear: 2024 });
  });

  it('같은 남은 개수면 높은 이정표 → 최근 시즌 성적 순으로 정렬한다', () => {
    const rows = run({
      batters: [
        batter('a', '백안타', [season(2026, '2026 북원리그', { h: 99 })]),
        batter('b', '이백안타', [season(2026, '2026 북원리그', { h: 199 })]),
        batter('c', '최근부진', [
          season(2025, '2025 북원리그', { h: 196 }),
          season(2026, '2026 북원리그', { h: 3 })
        ]),
        batter('d', '최근맹타', [
          season(2025, '2025 북원리그', { h: 187 }),
          season(2026, '2026 북원리그', { h: 12 })
        ])
      ]
    });
    expect(rows.map((r) => r.playerName)).toEqual(['이백안타', '최근맹타', '최근부진', '백안타']);
    expect(rows[0]).toMatchObject({ target: 200, remaining: 1, latestSeasonValue: 199 });
    expect(rows[1]).toMatchObject({ target: 200, remaining: 1, latestSeasonValue: 12 });
    expect(rows[2]).toMatchObject({ target: 200, remaining: 1, latestSeasonValue: 3 });
    expect(rows[3]).toMatchObject({ target: 100, remaining: 1 });
  });

  it('한 선수가 여러 이정표에 걸리면 가장 우선순위 높은 1개만 남긴다', () => {
    const rows = run({
      batters: [
        batter('multi', '멀티', [season(2026, '2026 북원리그', { h: 49, rbi: 49, sb: 49 })]),
        batter('other', '다른선수', [season(2026, '2026 북원리그', { h: 49 })])
      ]
    });
    const multiRows = rows.filter((r) => r.playerName === '멀티');
    expect(multiRows).toHaveLength(1);
    // 같은 50 목표·1개 남음 → 최근 시즌 성적(49) 타이 → 현재값 타이 → 이름 순 정렬로 안타/타점/도루 중 첫 정의(안타)
    expect(multiRows[0].statKey).toBe('h');
    expect(rows.map((r) => r.playerName)).toEqual(['다른선수', '멀티']);
  });

  it('limit 로 노출 인원을 제한하고 기본값은 6명이다', () => {
    const players = Array.from({ length: 10 }, (_, i) =>
      batter(`p${i}`, `선수${i}`, [season(2026, '2026 북원리그', { h: 99 })])
    );
    expect(run({ batters: players })).toHaveLength(6);
    expect(run({ batters: players, limit: 2 })).toHaveLength(2);
    expect(run({ batters: players, limit: 0 })).toEqual([]);
  });

  it('시즌 기록이 없거나 숫자 필드가 비어 있어도 안전하게 0으로 다룬다', () => {
    const rows = run({
      batters: [
        { id: 'empty', name: '기록없음', seasons: [] },
        { id: 'missing', name: '필드누락', seasons: [{ year: '2026', league: '2026 북원리그' }] },
        batter('ok', '정상', [season(2026, '2026 북원리그', { h: 97 })])
      ]
    });
    expect(rows.map((r) => r.playerName)).toEqual(['정상']);
    expect(buildRecordsMilestones({ batters: [], pitchers: [], family: '북원', type: 'BATTER', latestYear: 2026 })).toEqual([]);
  });

  it('최신 시즌 팀 이름과 마지막 출전 시즌을 함께 돌려준다', () => {
    const rows = run({
      batters: [
        batter('p1', '팀이동', [
          season(2026, '2026 북원리그', { h: 97 }, '새팀'),
          season(2025, '2025 북원리그', { h: 0 }, '옛팀')
        ])
      ]
    });
    expect(rows[0]).toMatchObject({ team: '새팀', latestYear: 2026, latestSeasonValue: 97 });
  });

  it('소스 가드 — RecordsView 통산 순위 모드에서만 카드를 렌더하고 클릭 시 프로필로 이동한다', () => {
    const view = readFileSync('src/features/wonju/components/RecordsView.tsx', 'utf8');
    const card = readFileSync('src/features/wonju/components/records/RecordsMilestonesCard.tsx', 'utf8');
    expect(view).toContain('buildRecordsMilestones');
    expect(view).toContain("mode === 'career' && allYearsLoaded");
    expect(view).toContain('<RecordsMilestonesCard');
    expect(card).toContain('data-testid="records-milestones-card"');
    expect(card).toContain('data-testid="records-milestone-item"');
    expect(card).toContain('onClick={() => onOpenPlayer(m.playerId, m.type)}');
    expect(card).toContain('{m.badgeText}');
  });
});
