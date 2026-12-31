import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildMatchupKeyPlayers,
  formatH2HDate,
  formatH2HRecord,
  formatH2HScore,
  getMatchupRecord,
  h2hPairKey,
  H2H_RESULT_LABEL,
  listMatchupOpponents,
  pickDefaultOpponent,
  resolveCanonicalTeam,
  resolveTeamNameForYear,
  type TeamH2HData
} from '../matchup';
import { TeamMatchupCard } from '../components/TeamMatchupCard';

// ── V3 Phase A · 매치업 프리뷰(상대 팀 비교) 회귀 가드 ─────────────────────────
//   ① team_h2h.json 해석: 별칭·개명 구단 → 기준 팀명, 쌍 키 가나다순, 팀 관점 반전
//   ② 역대 상대전적 합계(승+패+무=경기 수) · 최근 5경기 최신순 · 구장은 태장 2~4구장만
//   ③ 기본 상대(같은 리그·최근 맞대결)와 opponentClubId 훅
//   ④ 주의 선수: 소표본 가드 · OPS/ERA 정렬
//   ⑤ 카드 렌더: 전적·최근 5경기·전력 비교·주의 선수 · 확률/% 텍스트 0건
//   ⑥ TeamView 통합: 매치업 카드 배치·팀 전력 탭 안 유지(새 탭 추가 없음)

const h2h = JSON.parse(readFileSync('public/data/games/team_h2h.json', 'utf8')) as TeamH2HData;
const TEAM_VIEW = readFileSync('src/features/wonju/components/TeamView.tsx', 'utf8');
const CARD = readFileSync('src/features/wonju/components/TeamMatchupCard.tsx', 'utf8');

describe('matchup — team_h2h 해석', () => {
  it('현재 팀명은 그대로, 개명 구단은 별칭 → 기준 팀명으로 묶는다', () => {
    expect(resolveCanonicalTeam(h2h, 'WOLVES')).toBe('WOLVES');
    expect(resolveCanonicalTeam(h2h, '원주만도사회인야구단')).toBe('WOLVES');
    expect(resolveCanonicalTeam(h2h, '원주 Wolves')).toBe('WOLVES');
    expect(resolveCanonicalTeam(h2h, '원주의대 MSC')).toBe('MSC 의대');
    expect(resolveCanonicalTeam(h2h, '없는팀')).toBeNull();
  });

  it('다른 팀에도 걸린 별칭(원야회)은 현재 팀명 우선 — 추측하지 않는다', () => {
    expect(resolveCanonicalTeam(h2h, '원야회')).toBe('원야회');
    expect(resolveCanonicalTeam(h2h, '원야회S')).toBe('원야회S');
    expect(h2h.teams['원야회'].aliases).not.toBe(h2h.teams['원야회S'].aliases);
  });

  it('쌍 키는 가나다순 — WOLVES vs 원야회는 WOLVES 관점 그대로', () => {
    expect(h2hPairKey('WOLVES', '원야회')).toBe('WOLVES|원야회');
    expect(h2hPairKey('원야회', 'WOLVES')).toBe('WOLVES|원야회');
    const rec = getMatchupRecord(h2h, 'WOLVES', '원야회');
    expect(rec).not.toBeNull();
    expect(rec!.wins).toBe(18);
    expect(rec!.losses).toBe(1);
    expect(rec!.draws).toBe(0);
    expect(rec!.games).toBe(19);
    expect(rec!.runsFor).toBe(230);
    expect(rec!.runsAgainst).toBe(59);
    expect(rec!.lastMeetingDate).toBe('2026-10-11');
  });

  it('상대 관점(원야회 → WOLVES)은 승↔패·득점↔실점·스코어/결과 반전', () => {
    const mine = getMatchupRecord(h2h, 'WOLVES', '원야회')!;
    const theirs = getMatchupRecord(h2h, '원야회', 'WOLVES')!;
    expect(theirs.wins).toBe(mine.losses);
    expect(theirs.losses).toBe(mine.wins);
    expect(theirs.runsFor).toBe(mine.runsAgainst);
    expect(theirs.runsAgainst).toBe(mine.runsFor);
    expect(theirs.recent5[0].score).toBe('4-12');
    expect(theirs.recent5[0].result).toBe('L');
    expect(mine.recent5[0].score).toBe('12-4');
    expect(mine.recent5[0].result).toBe('W');
    expect(theirs.recent5.every((g) => g.stadium === null || ['태장2구장', '태장3구장', '태장4구장'].includes(g.stadium))).toBe(true);
  });

  it('모든 쌍: 승+패+무=경기 수 · 최근 5경기 최신순 · 운영 구장만(태장1구장 0건)', () => {
    const active = new Set(['태장2구장', '태장3구장', '태장4구장']);
    let games = 0;
    for (const rec of Object.values(h2h.pairs)) {
      expect(rec.wins + rec.losses + rec.draws).toBe(rec.games);
      expect(rec.games).toBeGreaterThan(0);
      expect(rec.recent_5.length).toBe(Math.min(5, rec.games));
      expect(rec.last_meeting_date).toBe(rec.recent_5[0].date);
      const dates = rec.recent_5.map((g) => g.date);
      expect([...dates].sort().reverse()).toEqual(dates);
      for (const g of rec.recent_5) {
        expect(['W', 'L', 'D']).toContain(g.result);
        if (g.stadium != null) expect(active.has(g.stadium)).toBe(true);
      }
      games += rec.games;
    }
    expect(games).toBe(7050);
    expect(readFileSync('public/data/games/team_h2h.json', 'utf8')).not.toContain('태장1');
  });

  it('같은 이름의 쌍은 존재하지 않는다(자기 자신과의 맞대결 0)', () => {
    for (const key of Object.keys(h2h.pairs)) {
      const [a, b] = key.split('|');
      expect(a).not.toBe(b);
      expect(a < b).toBe(true);
    }
  });
});

describe('matchup — 상대 목록·기본 상대·연도별 이름', () => {
  it('WOLVES 상대 48팀 — 같은 리그(북원) 우선 · 최근 만남 최신순', () => {
    const opponents = listMatchupOpponents(h2h, 'WOLVES');
    expect(opponents.length).toBe(48);
    expect(opponents[0]).toMatchObject({ opponent: '원야회', sameLeague: true, games: 19, lastMeetingDate: '2026-10-11' });
    const firstOther = opponents.findIndex((o) => !o.sameLeague);
    expect(firstOther).toBeGreaterThan(0);
    expect(opponents.slice(firstOther).every((o) => !o.sameLeague)).toBe(true);
    // 같은 리그 안에서는 최근 만남 날짜 내림차순
    const same = opponents.filter((o) => o.sameLeague);
    for (let i = 1; i < same.length; i += 1) {
      expect(same[i - 1].lastMeetingDate.localeCompare(same[i].lastMeetingDate)).toBeGreaterThanOrEqual(0);
    }
  });

  it('기본 상대 — opponentClubId(2027 일정 연동 훅)가 있으면 그 상대, 없으면 같은 리그 최근 상대', () => {
    const opponents = listMatchupOpponents(h2h, 'WOLVES');
    expect(pickDefaultOpponent(opponents)).toBe('원야회');
    const cranes = opponents.find((o) => o.opponent === '원주크레인스')!;
    expect(pickDefaultOpponent(opponents, { clubId: cranes.clubId })).toBe('원주크레인스');
    expect(pickDefaultOpponent(opponents, { clubId: '00000' })).toBe('원야회');
    expect(pickDefaultOpponent([])).toBeNull();
  });

  it('연도별 시즌 이름 — 개명 구단은 그 해에 쓰던 별칭으로 조회', () => {
    expect(resolveTeamNameForYear(h2h, 'WOLVES', new Set(['WOLVES', '원야회']))).toBe('WOLVES');
    expect(resolveTeamNameForYear(h2h, 'WOLVES', new Set(['원주만도사회인야구단', '원야회']))).toBe('원주만도사회인야구단');
    expect(resolveTeamNameForYear(h2h, 'WOLVES', null)).toBe('WOLVES');
  });
});

describe('matchup — 주의 선수(상대 핵심 타자·투수)', () => {
  const summary = {
    batterRoster: [
      { player: { id: 'b1', name: '큰타자' }, stats: { pa: 40, ops: 1.2, avg: 0.4, hr: 3 }, tier: 'S' },
      { player: { id: 'b2', name: '작은표본' }, stats: { pa: 4, ops: 3.0, avg: 1.0, hr: 1 }, tier: 'UNRANKED' },
      { player: { id: 'b3', name: '둘째' }, stats: { pa: 35, ops: 0.95, avg: 0.31, hr: 1 }, tier: 'A' },
      { player: { id: 'b4', name: '셋째' }, stats: { pa: 30, ops: 0.9, avg: 0.3, hr: 0 }, tier: 'B+' },
      { player: { id: 'b5', name: '넷째' }, stats: { pa: 50, ops: 0.7, avg: 0.25, hr: 0 }, tier: 'B' }
    ],
    pitcherRoster: [
      { player: { id: 'p1', name: '에이스' }, stats: { outs: 60, eraSafe: 2.1, so: 20 }, tier: 'S' },
      { player: { id: 'p2', name: '소표본투수' }, stats: { outs: 3, eraSafe: 0.0, so: 3 }, tier: 'UNRANKED' },
      { player: { id: 'p3', name: '둘째투수' }, stats: { outs: 45, eraSafe: 3.4, so: 12 }, tier: 'A' },
      { player: { id: 'p4', name: '셋째투수' }, stats: { outs: 30, eraSafe: 4.0, so: 8 }, tier: 'B' }
    ]
  };

  it('타자는 OPS 높은 순 3명 — 10타석 미만 소표본은 뒤로', () => {
    const { batters } = buildMatchupKeyPlayers(summary);
    expect(batters.map((b) => b.id)).toEqual(['b1', 'b3', 'b4']);
    expect(batters[0]).toMatchObject({ name: '큰타자', ops: 1.2, avg: 0.4, pa: 40 });
  });

  it('투수는 ERA 낮은 순 2명 — 9아웃 미만 소표본은 제외', () => {
    const { pitchers } = buildMatchupKeyPlayers(summary);
    expect(pitchers.map((p) => p.id)).toEqual(['p1', 'p3']);
    expect(pitchers[0]).toMatchObject({ name: '에이스', era: 2.1, so: 20 });
  });

  it('데이터가 없으면 빈 목록 — 수치를 지어내지 않는다', () => {
    expect(buildMatchupKeyPlayers(null)).toEqual({ batters: [], pitchers: [] });
    expect(buildMatchupKeyPlayers({ batterRoster: [], pitcherRoster: [] })).toEqual({ batters: [], pitchers: [] });
  });
});

describe('matchup — 표기 헬퍼', () => {
  it('전적·날짜·스코어 표기', () => {
    expect(formatH2HRecord({ wins: 18, losses: 1, draws: 0 })).toBe('18승 1패 0무');
    expect(formatH2HRecord(null)).toBe('—');
    expect(formatH2HDate('2026-10-11')).toBe('2026.10.11');
    expect(formatH2HScore('12-4')).toBe('12 - 4');
    expect(H2H_RESULT_LABEL).toEqual({ W: '승', L: '패', D: '무' });
  });
});

describe('TeamMatchupCard — 매치업 프리뷰 카드 렌더', () => {
  const opponents = listMatchupOpponents(h2h, 'WOLVES');
  const record = getMatchupRecord(h2h, 'WOLVES', '원야회')!;
  const keyPlayers = buildMatchupKeyPlayers({
    batterRoster: [
      { player: { id: 'b1', name: '강타자' }, stats: { pa: 40, ops: 1.234, avg: 0.412, hr: 4 }, tier: 'S' }
    ],
    pitcherRoster: [{ player: { id: 'p1', name: '에이스' }, stats: { outs: 60, eraSafe: 2.15, so: 21 }, tier: 'S' }]
  });

  const html = renderToStaticMarkup(
    <TeamMatchupCard
      team="WOLVES"
      teamClubId="3085"
      opponent="원야회"
      opponents={opponents}
      record={record}
      teamStats={{ elo: 1809.8, ops: 0.912, era: 4.21 }}
      opponentStats={{ elo: 1650.2, ops: 0.812, era: 5.03 }}
      keyPlayers={keyPlayers}
      seasonLabel="2026 시즌"
      emblemManifest={null}
      onSelectOpponent={() => {}}
      onOpenPlayer={() => {}}
    />
  );

  it('전적(18승 1패 0무)·최근 5경기(승/패 배지+날짜+스코어+구장)·전력 비교·주의 선수', () => {
    expect(html).toContain('data-testid="team-matchup-preview"');
    expect(html).toContain('매치업 프리뷰');
    expect(html).toContain('18승 1패 0무');
    expect(html).toContain('통산 19경기');
    expect(html).toContain('최근 만남');
    expect(html).toContain('2026.10.11');
    expect(html).toContain('12 - 4');
    expect(html).toContain('data-result="W"');
    expect(html).toContain('data-result="L"');
    expect(html).toContain('data-testid="team-matchup-opponent-select"');
    expect(html).toContain('data-testid="team-matchup-compare"');
    expect(html).toContain('Elo');
    expect(html).toContain('공격력 OPS');
    expect(html).toContain('수비력 ERA');
    expect(html).toContain('1810');
    expect(html).toContain('.912');
    expect(html).toContain('4.21');
    expect(html).toContain('1650');
    expect(html).toContain('.812');
    expect(html).toContain('5.03');
    expect(html).toContain('data-testid="team-matchup-keyplayers"');
    expect(html).toContain('강타자');
    expect(html).toContain('에이스');
    expect(html).toContain('OPS 1.234');
    expect(html).toContain('ERA 2.15');
    expect(html).toContain('21K');
  });

  it('확률·% 텍스트 0건 · 운영 종료 태장1구장 노출 0건', () => {
    expect(html).not.toContain('%');
    expect(html).not.toContain('확률');
    expect(html).not.toContain('우승 확률');
    expect(html).not.toContain('태장1');
  });

  it('기록이 없는 상대는 빈 상태 문구만 — 0으로 지어내지 않는다', () => {
    const empty = renderToStaticMarkup(
      <TeamMatchupCard
        team="WOLVES"
        opponent="없는팀"
        opponents={opponents}
        record={null}
        teamStats={null}
        opponentStats={null}
        keyPlayers={{ batters: [], pitchers: [] }}
        seasonLabel="2026 시즌"
        emblemManifest={null}
        onSelectOpponent={() => {}}
        onOpenPlayer={() => {}}
      />
    );
    expect(empty).toContain('아직 맞대결 기록이 없어요.');
    expect(empty).toContain('이 시즌 핵심 선수 표본이 아직 없어요.');
    expect(empty).not.toContain('0승 0패');
  });
});

describe('TeamView 통합 — 팀 전력 탭 안 매치업 카드(새 탭 없음)', () => {
  it('3줄 스카우팅 다음·공격력/마운드 앞에 매치업 프리뷰 카드 + h2h lazy 로드', () => {
    expect(TEAM_VIEW).toContain("import { getEmblemManifest, getTeamH2H, getTeamLineage } from '../dataClient';");
    expect(TEAM_VIEW).toContain("import { TeamMatchupCard, type MatchupSideStats } from './TeamMatchupCard';");
    expect(TEAM_VIEW).toContain('<TeamMatchupCard');
    expect(TEAM_VIEW).toContain('getTeamH2H()');
    const scouting = TEAM_VIEW.indexOf('data-testid="team-scouting-card"');
    const matchup = TEAM_VIEW.indexOf('<TeamMatchupCard');
    const duo = TEAM_VIEW.indexOf('data-testid="team-power-duo"');
    expect(scouting).toBeGreaterThan(0);
    expect(matchup).toBeGreaterThan(scouting);
    expect(duo).toBeGreaterThan(matchup);
  });

  it('team_h2h 는 첫 진입(마운트)에 받지 않는다 — 카드가 화면에 들어올 때(IntersectionObserver) 1회만 lazy 로드', () => {
    // TeamView 는 마운트 즉시 getTeamH2H 를 부르지 않고, 카드의 onNeedData 로만 요청한다
    expect(TEAM_VIEW).toContain('const requestMatchupData = useCallback(() => {');
    expect(TEAM_VIEW).toContain('onNeedData={requestMatchupData}');
    expect((TEAM_VIEW.match(/getTeamH2H\(\)/g) || []).length).toBe(1);
    // 마운트 useEffect 안에서 바로 부르는 형태가 아니다
    expect(TEAM_VIEW).not.toContain('let alive = true;\n    getTeamH2H()');
    expect(CARD).toContain('new IntersectionObserver');
    expect(CARD).toContain("rootMargin: '0px 0px'");
    expect(CARD).toContain('onNeedData');
    expect(CARD).toContain('data-testid="team-matchup-loading"');
  });

  it('상대 변경 즉시 갱신 — 선택 상태를 (팀, 상대) 쌍으로 기억하고 기본 상대를 다시 계산', () => {
    expect(TEAM_VIEW).toContain('setMatchupPick({ team: matchupTeamKey, opponent })');
    expect(TEAM_VIEW).toContain('pickDefaultOpponent(matchupOpponents, { clubId: opponentClubId })');
    expect(TEAM_VIEW).toContain('getMatchupRecord(h2h, activeTeam, matchupOpponent)');
  });

  it('2027 일정 연동 훅(opponentClubId)만 열어 두고 일정 게이트는 그대로', () => {
    expect(TEAM_VIEW).toContain('opponentClubId?: string | null;');
    expect(readFileSync('src/features/wonju/releaseGate.ts', 'utf8')).toContain('2027-03-02T00:00:00+09:00');
  });

  it('카드에는 예측·확률 문구가 없다', () => {
    expect(CARD).not.toContain('우승 확률');
    expect(CARD).not.toContain('예측 확률');
    expect(CARD).not.toContain('%');
  });
});
