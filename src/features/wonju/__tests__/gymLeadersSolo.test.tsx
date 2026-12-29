import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import GymLeadersModal from '../components/GymLeadersModal';
import type { GymLeadersData, GymRecord } from '../gymLeaders';

function player(playerId: string, name: string, value: number, displayValue: string) {
  return { playerId, name, team: '팀', value, displayValue, playerType: 'BATTER' as const };
}

function gym(overrides: Partial<GymRecord>): GymRecord {
  const champion = player('A', '에이스', 0.5, '.500');
  return {
    gymId: 'bukwon-avg',
    league: 'bukwon',
    leagueLabel: '북원리그',
    statKey: 'avg',
    title: '타율왕',
    statLabel: '타율',
    icon: '🎯',
    champion,
    coChampions: [champion],
    isTie: false,
    challenger: player('B', '도전자', 0.4, '.400'),
    gap: 0.1,
    gapDisplay: '.100차',
    dangerLevel: 'safe',
    dangerLabel: '선두 유지',
    historyLine: '전년 기록 없음',
    prevChampionName: null,
    prevChampionId: null,
    defended: false,
    streak: 1,
    ...overrides
  };
}

const data: GymLeadersData = {
  meta: { season: '2027', prevSeason: '2026', totalGyms: 2, rulesNote: '규정타석 기준' },
  leagues: {
    bukwon: {
      id: 'bukwon',
      name: '북원',
      label: '북원리그 (2부)',
      leagueLabel: '북원리그',
      gyms: [
        gym({ challenger: null, gap: 0, gapDisplay: '단독 선두', dangerLabel: '단독 선두' }),
        gym({ gymId: 'bukwon-hr_otf', statKey: 'hr_otf', title: '장외홈런왕', statLabel: '장외홈런', icon: '💣' })
      ]
    },
    yeongseo: { id: 'yeongseo', name: '영서', label: '영서리그 (3부)', leagueLabel: '영서리그', gyms: [gym({ league: 'yeongseo' })] }
  }
} as GymLeadersData;

describe('GymLeadersModal — challenger: null(단독 선두) 안전 렌더', () => {
  it('2위가 없어도 예외 없이 단독 선두 카드를 렌더한다', () => {
    const html = renderToStaticMarkup(
      <GymLeadersModal open data={data} initialLeague="bukwon" onClose={() => {}} onOpenPlayer={() => {}} />
    );
    expect(html).toContain('data-testid="gym-no-challenger"');
    expect(html).toContain('단독 선두');
    expect(html).toContain('타율왕');
    expect(html).toContain('장외홈런왕');
    // 2위가 있는 카드는 기존과 동일하게 2위 선수를 렌더
    expect(html).toContain('도전자');
    // 2위 없는 카드의 하단 라벨은 '1위 − 2위 격차' 대신 '2위'
    expect(html).not.toContain('undefined');
  });
});
