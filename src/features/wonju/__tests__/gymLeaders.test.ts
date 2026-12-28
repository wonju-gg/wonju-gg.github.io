import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  crownLeagueFromFilter,
  crownTooltip,
  getCrownHolderIds,
  getCrownLeaguesByPlayer,
  type GymLeadersData,
  type GymLeagueId,
  type GymRecord
} from '../gymLeaders';

function gym(league: GymLeagueId, gymId: string, championId: string, coIds: string[] = []): GymRecord {
  const player = (playerId: string) => ({
    playerId,
    name: playerId,
    team: '테스트팀',
    value: 1,
    displayValue: '.999',
    playerType: 'BATTER' as const
  });
  return {
    gymId,
    league,
    leagueLabel: league === 'bukwon' ? '북원리그' : '영서리그',
    statKey: gymId,
    title: gymId,
    icon: '⚾',
    champion: player(championId),
    coChampions: coIds.length > 0 ? coIds.map(player) : [player(championId)],
    isTie: coIds.length > 0,
    challenger: player('challenger'),
    gap: 0.01,
    gapDisplay: '.001',
    dangerLevel: 'safe',
    dangerLabel: '선두 유지',
    historyLine: '',
    prevChampionName: null,
    prevChampionId: null,
    defended: false,
    streak: 1
  };
}

// A = 북원 전용(2개 타이틀) · C = 북원 공동 1위 · Y = 영서 전용(최성혁류) · D = 북원 + 영서 양쪽 보유
const mock = {
  meta: { season: '2026', prevSeason: '2025', totalGyms: 6 },
  leagues: {
    bukwon: {
      id: 'bukwon',
      name: '북원',
      label: '북원리그',
      leagueLabel: '북원리그',
      gyms: [gym('bukwon', '타율왕', 'A'), gym('bukwon', '장외홈런왕', 'A'), gym('bukwon', '그라운드홈런왕', 'C', ['C', 'D'])]
    },
    yeongseo: {
      id: 'yeongseo',
      name: '영서',
      label: '영서리그',
      leagueLabel: '영서리그',
      gyms: [gym('yeongseo', '타율왕', 'Y'), gym('yeongseo', 'OPS왕', 'D')]
    }
  }
} as unknown as GymLeadersData;

describe('타이틀 홀더 왕관 — 리그별 분리 (gymLeaders)', () => {
  it("getCrownLeaguesByPlayer — 선수별 보유 리그만(북원 → 영서 순 · 중복 제거)", () => {
    const map = getCrownLeaguesByPlayer(mock);
    expect(map.get('A')).toEqual(['bukwon']); // 같은 리그 2개 타이틀이어도 bukwon 1번
    expect(map.get('C')).toEqual(['bukwon']);
    expect(map.get('Y')).toEqual(['yeongseo']);
    expect(map.get('D')).toEqual(['bukwon', 'yeongseo']); // 이중자
    expect(map.get('challenger')).toBeUndefined();
    expect(getCrownLeaguesByPlayer(null).size).toBe(0);
  });

  it("getCrownHolderIds(mock, 'bukwon') — 영서 전용 홀더(Y)는 절대 포함되지 않는다", () => {
    const bukwon = getCrownHolderIds(mock, 'bukwon');
    expect(bukwon.has('A')).toBe(true);
    expect(bukwon.has('C')).toBe(true);
    expect(bukwon.has('D')).toBe(true);
    expect(bukwon.has('Y')).toBe(false); // ← 영서 타이틀 홀더가 북원 필터에 뜨던 버그 회귀 방지
  });

  it("getCrownHolderIds(mock, 'yeongseo') — 영서 타이틀만(북원 전용 A 제외)", () => {
    const yeongseo = getCrownHolderIds(mock, 'yeongseo');
    expect(yeongseo.has('Y')).toBe(true);
    expect(yeongseo.has('D')).toBe(true);
    expect(yeongseo.has('A')).toBe(false);
    expect(yeongseo.has('C')).toBe(false);
  });

  it("getCrownHolderIds(mock, 'all') · 기본값 — 양쪽 리그 모두 반환", () => {
    const all = getCrownHolderIds(mock, 'all');
    expect([...all].sort()).toEqual(['A', 'C', 'D', 'Y']);
    expect([...getCrownHolderIds(mock)].sort()).toEqual(['A', 'C', 'D', 'Y']);
    expect(getCrownHolderIds(null, 'all').size).toBe(0);
  });

  it('crownLeagueFromFilter — 랭킹 표 리그 필터 문자열을 타이틀 리그로 매핑', () => {
    expect(crownLeagueFromFilter('북원리그')).toBe('bukwon');
    expect(crownLeagueFromFilter('영서리그')).toBe('yeongseo');
    expect(crownLeagueFromFilter('전체 리그')).toBe('all');
    expect(crownLeagueFromFilter('')).toBe('all');
    expect(crownLeagueFromFilter(undefined)).toBe('all');
  });

  it('crownTooltip — 리그별 툴팁 문구', () => {
    expect(crownTooltip('2026', 'bukwon')).toBe('2026 북원 타이틀 홀더 (1위)');
    expect(crownTooltip('2026', 'yeongseo')).toBe('2026 영서 타이틀 홀더 (1위)');
    expect(crownTooltip('2026', 'all')).toBe('2026 타이틀 홀더 (1위)');
    expect(crownTooltip('2026')).toBe('2026 타이틀 홀더 (1위)');
  });

  it('LeaderboardView — 선택 리그 필터를 왕관 계산에 넘기고, 리그 색상(골드/스카이) 왕관을 그린다', () => {
    const src = readFileSync('src/features/wonju/components/LeaderboardView.tsx', 'utf8');
    expect(src).toContain('crownLeagueFromFilter(leagueFilter)');
    expect(src).toContain('getCrownLeaguesByPlayer(gymLeadersData)');
    // useMemo 의존성 배열에 리그 필터(leagueFilter/crownLeague) 포함
    expect(src).toMatch(/\[gymLeadersData, period, topSeasonLabel, crownLeague, leagueFilter\]/);
    expect(src).toContain('data-crown-league="bukwon"');
    expect(src).toContain('data-crown-league="yeongseo"');
    expect(src).toContain('text-[#FACC15]');
    expect(src).toContain('fill-[#FACC15]/25');
    expect(src).toContain('text-[#38BDF8]');
    expect(src).toContain('fill-[#38BDF8]/25');
    expect(src).not.toContain('👑');
  });
});
