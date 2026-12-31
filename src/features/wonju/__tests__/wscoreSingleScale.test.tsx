import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  computeBatterComposite,
  computeBatterStats,
  computeBatterTier,
  computePitcherComposite,
  computePitcherStats,
  computePitcherTier,
  isBatterQualified
} from '../domain';
import {
  computeProfileRank,
  formatTopPercent,
  topPercentFromRank,
  type ProfileRankInfo
} from '../profileRank';
import { ProfileHeroCard } from '../components/profile/ProfileHeroCard';

// ── 2026-12-31 `80/80` 제거 → W-Score / 100 단일화 + 상위 X% 회귀 가드 ─────────────
//  · 20–80 스카우팅 환산은 80에서 잘려 '누구나 만점'처럼 보였다 → 화면·카드·도움말 전수 제거
//  · 상위 X% 는 같은 시즌·같은 리그(티어 점수 기준) 규정 풀에서 실측한 W-Score 백분위다(가짜 금지)
const read = (rel: string) => readFileSync(rel, 'utf8');

function walkFiles(dir: string, exts: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const fp = `${dir}/${name}`;
    if (statSync(fp).isDirectory()) {
      if (name === '__tests__') return [];
      return walkFiles(fp, exts);
    }
    return exts.test(name) ? [fp] : [];
  });
}

const SRC_FILES = walkFiles('src', /\.(ts|tsx)$/);

const batterPlayer = (id: string, name: string, recs: Record<string, any>[]) => ({
  id,
  name,
  type: 'BATTER' as const,
  seasons: recs.map((r) => ({
    year: '2026',
    league: '북원리그',
    leagueGroupCode: '37',
    team: '테스트팀',
    g: 10,
    pa: 40,
    ab: 30,
    h: 10,
    d2: 2,
    d3: 0,
    hr: 1,
    rbi: 5,
    r: 6,
    bb: 4,
    hbp: 0,
    so: 5,
    sb: 1,
    sf: 0,
    sh: 0,
    cs: 0,
    ibb: 0,
    ...r
  }))
});

const pitcherPlayer = (id: string, name: string, recs: Record<string, any>[]) => ({
  id,
  name,
  type: 'PITCHER' as const,
  seasons: recs.map((r) => ({
    year: '2026',
    league: '북원리그',
    leagueGroupCode: '37',
    team: '테스트팀',
    g: 6,
    w: 2,
    l: 1,
    sv: 0,
    hld: 0,
    outs: 45,
    h: 8,
    hr: 1,
    r: 4,
    er: 3,
    bb: 3,
    ibb: 0,
    hbp: 0,
    so: 10,
    ...r
  }))
});

const batterScore = (recs: any[]) => computeBatterComposite(computeBatterStats(recs), false).score;

describe('① 상위 X% — 백분위 계산(실측 풀) · 자르기 · 표기', () => {
  it('순위/인원 → 소수 1자리 % · 0.1~99.9 로 자른다', () => {
    expect(topPercentFromRank(3, 122)).toBe(2.5);
    expect(topPercentFromRank(1, 122)).toBe(0.8);
    expect(topPercentFromRank(35, 122)).toBe(28.7);
    expect(topPercentFromRank(122, 122)).toBe(99.9);
    expect(topPercentFromRank(1, 1)).toBeNull(); //인원 1명이면 백분위를 만들지 않는다
    expect(topPercentFromRank(0, 10)).toBeNull();
    expect(formatTopPercent(2.5)).toBe('상위 2.5%');
    expect(formatTopPercent(28.66)).toBe('상위 28.7%');
    expect(formatTopPercent(null)).toBe('');
  });

  it('단일 리그 — 같은 시즌·리그 규정 풀에서 내 W-Score보다 높은 점수만 세어 순위를 매긴다', () => {
    const A = batterPlayer('a', '에이', [{ h: 18, d2: 4, hr: 4, bb: 9 }]);
    const B = batterPlayer('b', '비', [{ h: 12, d2: 2, hr: 2, bb: 5 }]);
    const C = batterPlayer('c', '씨', [{ h: 8, d2: 1, hr: 0, bb: 2 }]);
    const unqualified = batterPlayer('u', '미달', [{ pa: 5, ab: 4, h: 4, hr: 2 }]);
    const batters = [A, B, C, unqualified];

    const info = computeProfileRank({
      playerId: 'b',
      role: 'BATTER',
      season: '2026',
      records: B.seasons,
      batters,
      pitchers: []
    })!;
    const scoreB = batterScore(B.seasons);
    const higher = [A, C].filter((p) => batterScore(p.seasons) > scoreB).length;
    const rank = higher + 1;
    expect(info.topPercent).toBe(topPercentFromRank(rank, 3));
    expect(info.wScorePool).toEqual({ season: '2026', league: '북원리그', total: 3, rank });
    expect(formatTopPercent(info.topPercent)).toMatch(/^상위 \d+\.\d%$/);
    // 규정 미달(u)은 풀에서 빠진다
    expect(info.wScorePool!.total).toBe(3);
  });

  it('히어로에 표시 중인 W-Score(wScore)를 그대로 백분위 기준으로 쓴다', () => {
    const A = batterPlayer('a', '에이', [{ h: 18, d2: 4, hr: 4, bb: 9 }]);
    const B = batterPlayer('b', '비', [{ h: 12, d2: 2, hr: 2, bb: 5 }]);
    const C = batterPlayer('c', '씨', [{ h: 8, d2: 1, hr: 0, bb: 2 }]);
    const batters = [A, B, C];
    const base = { playerId: 'b', role: 'BATTER' as const, season: '2026', records: B.seasons, batters, pitchers: [] };
    const own = computeProfileRank(base)!;
    // 표시 점수를 인위적으로 올리면 순위도 올라간다 — 점수와 백분위가 같은 숫자를 가리킨다는 뜻
    const boosted = computeProfileRank({ ...base, wScore: 99.9 })!;
    expect(boosted.wScorePool!.rank).toBe(1);
    expect(boosted.topPercent).toBe(topPercentFromRank(1, 3));
    expect(own.wScorePool!.rank).toBeGreaterThanOrEqual(boosted.wScorePool!.rank);
  });

  it('복수 리그(합산) 선수 — 백분위 풀은 티어 점수 기준인 주 소속 리그 풀(합산 풀 아님)', () => {
    const X = {
      ...batterPlayer('x', '엑스', [
        { g: 10, pa: 40, h: 18, d2: 4, hr: 4, bb: 9 },
        { year: '2026', league: '영서리그', leagueGroupCode: '38', g: 3, pa: 10, h: 3, d2: 1, hr: 0, bb: 2 }
      ])
    };
    const A = batterPlayer('a', '에이', [{ h: 15, d2: 3, hr: 2, bb: 6 }]);
    const B = batterPlayer('b', '비', [{ h: 12, d2: 2, hr: 2, bb: 5 }]);
    const YS = {
      ...batterPlayer('ys', '영서', [{ h: 16, hr: 4, bb: 7 }]),
      seasons: [batterPlayer('ys', '영서', [{ h: 16, hr: 4, bb: 7 }]).seasons[0]].map((s) => ({
        ...s,
        league: '영서리그',
        leagueGroupCode: '38'
      }))
    };
    const batters = [X, A, B, YS];
    const info = computeProfileRank({
      playerId: 'x',
      role: 'BATTER',
      season: '2026',
      records: X.seasons,
      batters,
      pitchers: [],
      wScore: batterScore([X.seasons[0]])
    })!;
    // OPS 순위는 두 리그 합산 풀(전체 리그), W-Score 백분위는 주 소속 리그(북원리그) 풀
    expect(info.leagueFilter).toBe('전체 리그');
    expect(info.wScorePool!.league).toBe('북원리그');
    expect(info.wScorePool!.total).toBe(3); // 북원리그: X · A · B (영서 선수 제외)
  });

  it('규정 미달(UNRANKED) 선수는 풀에 없으므로 순위·백분위를 만들지 않는다(null)', () => {
    const tiny = batterPlayer('t', '신인', [{ g: 1, pa: 3, ab: 3, h: 2, hr: 1 }]);
    const A = batterPlayer('a', '에이', [{ h: 15 }]);
    const info = computeProfileRank({
      playerId: 't',
      role: 'BATTER',
      season: '2026',
      records: tiny.seasons,
      batters: [tiny, A],
      pitchers: []
    });
    expect(isBatterQualified(computeBatterStats(tiny.seasons), false)).toBe(false);
    expect(info).toBeNull();
  });

  it('통산(ALL)은 시즌 풀이 없으므로 백분위도 없다', () => {
    const A = batterPlayer('a', '에이', [{ h: 15 }]);
    expect(
      computeProfileRank({ playerId: 'a', role: 'BATTER', season: 'ALL', records: A.seasons, batters: [A], pitchers: [] })
    ).toBeNull();
  });

  it('투수도 같은 풀 규칙으로 ERA·W-Score 백분위를 함께 낸다', () => {
    const P1 = pitcherPlayer('p1', '에이스', [{ outs: 60, er: 6, h: 20, bb: 6, so: 30 }]);
    const P2 = pitcherPlayer('p2', '평범', [{ outs: 45, er: 20, h: 40, bb: 18, so: 10 }]);
    const stats = computePitcherStats(P2.seasons);
    const info = computeProfileRank({
      playerId: 'p2',
      role: 'PITCHER',
      season: '2026',
      records: P2.seasons,
      batters: [],
      pitchers: [P1, P2]
    })!;
    const scoreP2 = computePitcherComposite(stats, false).score;
    const higher = [P1].filter((p) => computePitcherComposite(computePitcherStats(p.seasons), false).score > scoreP2).length;
    expect(info.role).toBe('PITCHER');
    expect(info.wScorePool!.total).toBe(2);
    expect(info.wScorePool!.rank).toBe(higher + 1);
    expect(computePitcherTier(stats, false)).not.toBe('UNRANKED');
  });
});

describe('② 프로필 히어로 — `80/80` 0건 · `/ 100` + `상위 X%` 표시', () => {
  const batterStats = {
    pa: 30, avg: 0.609, obp: 0.615, slg: 0.985, ops: 1.917, hr: 3, rbi: 17, tb: 32, bbk: 2.5, h: 14,
    hrOtf: 3, hrG: 0, hrUnclassified: 0, g: 8, bb: 3, sb: 1
  };
  const props = (over: Partial<Parameters<typeof ProfileHeroCard>[0]> = {}) =>
    ({
      selectedPlayer: {
        id: 'p1',
        name: '원영식',
        type: 'BATTER',
        backNumber: 17,
        seasons: [{ year: '2026', team: 'WOLVES', league: '북원리그', leagueGroupCode: '37' }]
      },
      profileData: {
        tier: 'S+',
        tierScore: 92.1,
        scout2080: 80,
        reliability: 55,
        uniqueTeams: ['WOLVES'],
        uniqueYears: ['2026'],
        activeStats: batterStats
      },
      tierBasisLabel: '2026 북원 공식',
      profileBasisLabel: '2026 북원+영서 합산',
      boxMeta: {},
      traitsMap: null,
      titleAwards: [],
      playerBadges: [],
      gymStatus: null,
      periodRecord: null,
      openTeamView: () => {},
      eraBasis: 7,
      rankInfo: {
        role: 'BATTER',
        season: '2026',
        leagueFilter: '전체 리그',
        rank: 8,
        total: 208,
        value: 1.615,
        ahead: { rank: 7, value: 1.619, diff: 0.004, name: '이현우' },
        behind: null,
        topPercent: 2.5,
        wScorePool: { season: '2026', league: '북원리그', total: 122, rank: 3 }
      } as ProfileRankInfo,
      skyBackdrop: false,
      tierChange: null,
      moreOpen: false,
      onToggleMore: () => {},
      ...over
    }) as Parameters<typeof ProfileHeroCard>[0];

  it('티어 점수 아래에 `/ 100` 과 `상위 2.5%` 가 있고 `80/80`·`스카우팅` 은 0건', () => {
    const html = renderToStaticMarkup(<ProfileHeroCard {...props()} />);
    expect(html).toContain('data-testid="profile-wscore-scale"');
    expect(html).toContain('/ 100');
    expect(html).toContain('data-testid="profile-top-percent"');
    expect(html).toContain('상위 2.5%');
    expect(html).toContain('92.1');
    expect(html).not.toContain('80/80');
    expect(html).not.toContain('scout2080');
    expect(html).not.toContain('스카우팅');
    expect(html).not.toContain('미국식');
  });

  it('규정 풀이 없으면(통산·복수 리그 합산 풀 없음) `/ 100` 만 두고 상위 % 는 지어내지 않는다', () => {
    const html = renderToStaticMarkup(
      <ProfileHeroCard
        {...props({
          rankInfo: {
            role: 'BATTER',
            season: '2026',
            leagueFilter: '북원리그',
            rank: 3,
            total: 122,
            value: 1.917,
            ahead: { rank: 2, value: 1.933, diff: 0.016, name: '이현우' },
            behind: null,
            topPercent: null,
            wScorePool: null
          } as ProfileRankInfo
        })}
      />
    );
    expect(html).toContain('/ 100');
    expect(html).not.toContain('data-testid="profile-top-percent"');
    expect(html).not.toMatch(/상위 \d/);
  });

  it('순위 자체가 없는 프로필(통산 ALL 등)도 `/ 100` 단일 척도는 유지된다', () => {
    const html = renderToStaticMarkup(<ProfileHeroCard {...props({ rankInfo: null, profileData: { ...props().profileData, tier: 'A', tierScore: 62.9 } })} />);
    expect(html).toContain('/ 100');
    expect(html).not.toContain('profile-rank-pos');
    expect(html).not.toContain('80/80');
  });

  it('툴팁 문구 — W-Score / 100 · 상위 X% · 풀 근거 · 신뢰도 (80/80 없음)', () => {
    const html = renderToStaticMarkup(<ProfileHeroCard {...props()} />);
    expect(html).toContain('W-Score(티어 점수) 92.1 / 100');
    expect(html).toContain('2026 북원리그 규정 타자 122명 중 3위');
    expect(html).toContain('표본 반영률(신뢰도) 55%');
    expect(html).not.toContain('티어 · 스카우팅');
  });
});

describe('③ 화면·카드·도움말 전수 — 20–80 표기 0건 · 단일 척도 문구', () => {
  it('src 전체에 `20-80` · `20–80` · `미국 스카우팅` · `scout2080}/80` 이 없다', () => {
    const bad: string[] = [];
    for (const fp of SRC_FILES) {
      const text = read(fp);
      for (const needle of ['20-80', '20–80', '미국 스카우팅', '미국식 스카우팅', 'scout2080}/80']) {
        if (text.includes(needle)) bad.push(`${fp}: ${needle}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('화면 컴포넌트(tsx)는 scout2080 을 더 이상 그리지 않는다', () => {
    const bad = SRC_FILES.filter((fp) => fp.endsWith('.tsx') && read(fp).includes('scout2080'));
    expect(bad).toEqual([]);
  });

  it('랭킹 표 툴팁은 `W-Score X / 100` · 공유 카드도 W-Score 단일 표기', () => {
    const board = read('src/features/wonju/components/LeaderboardView.tsx');
    expect(board).toContain('title={`W-Score ${tierScore} / 100`}');
    expect(board).not.toContain('미국 스카우팅');
    const card = read('src/features/wonju/shareCard.ts');
    expect(card).toContain('`W-Score ${payload.wScore.toFixed(1)} / 100`');
    expect(card).not.toContain('20-80 스카우팅');
    expect(card).toContain('상위 ${payload.topPercent.toFixed(1)}%');
  });

  it('티어 기준 도움말 — 20–80 스케일 설명을 W-Score + 상위 X% 로 교체', () => {
    const shared = read('src/features/wonju/components/Shared.tsx');
    expect(shared).not.toContain('20–80 스케일');
    expect(shared).not.toContain('50 + (점수 − 50) × 0.9');
    expect(shared).toContain('0~100점 단일 척도(W-Score)');
    expect(shared).toContain('상위 X.X%');
  });

  it('W-Score 공식·임계값은 이번 변경에서 손대지 않았다(계산 상수 그대로)', () => {
    const domain = read('src/features/wonju/domain.ts');
    expect(domain).toContain('function wLogistic100');
    expect(domain).toContain('const EB_WOBA_POP');
    expect(domain).toContain('const WONJU_PITCHER_POP');
    expect(domain).toContain('export const W_SCORE_THRESHOLDS');
    // to2080 은 하위 호환(기존 테스트·외부 타입)용으로만 남아 있고 화면에는 쓰이지 않는다
    expect(domain).toContain('function to2080');
  });
});
