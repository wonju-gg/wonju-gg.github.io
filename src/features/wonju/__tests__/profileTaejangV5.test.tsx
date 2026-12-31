import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { computeBatterStats, computePitcherStats } from '../domain';
import {
  computeProfileRank,
  profileRankBarPct,
  profileRankPositionText,
  profileRankProgressText,
  resolveProfileRankLeague
} from '../profileRank';
import {
  recentBatterGameCells,
  recentBatterSummaryCells,
  recentPitcherGameCells,
  recentPitcherSummaryCells,
  summarizeBatterGames,
  summarizePitcherGames,
  type RecentFormBatterRow,
  type RecentFormPitcherRow
} from '../recentForm';
import { ProfileHeroCard } from '../components/profile/ProfileHeroCard';

// ── 2026-12-31 프로필 시안 반영(태장3구장 시간대 배경 · OPS 순위바 · 최근 5경기 지표 · 라이벌 제거) ──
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

const batterPlayer = (id: string, name: string, recs: Record<string, any>[]) => ({
  id,
  name,
  type: 'BATTER',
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
  type: 'PITCHER',
  seasons: recs.map((r) => ({
    year: '2026',
    league: '북원리그',
    leagueGroupCode: '37',
    team: '테스트팀',
    g: 5,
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

describe('① OPS(타자) · ERA(투수) 현재 순위 계산 — 실제 레코드에서만', () => {
  const A = batterPlayer('a', '에이', [{ h: 15, d2: 4, hr: 3, bb: 8 }]);
  const B = batterPlayer('b', '비', [{ h: 12, d2: 2, hr: 2, bb: 5 }]);
  const C = batterPlayer('c', '씨', [{ h: 8, d2: 1, hr: 0, bb: 2 }]);
  const unqualified = batterPlayer('u', '미달', [{ pa: 5, ab: 4, h: 4, d2: 1, hr: 2, bb: 1 }]);
  const otherYear = batterPlayer('y', '작년', [{ year: '2025', h: 20, hr: 5 }]);
  const yeongseo = { ...batterPlayer('ys', '영서', [{ h: 13, hr: 3, bb: 6 }]), seasons: [{ ...batterPlayer('ys', '영서', [{ h: 13, hr: 3, bb: 6 }]).seasons[0], league: '영서리그', leagueGroupCode: '38' }] };
  const batters = [C, unqualified, otherYear, B, yeongseo, A];

  const opsA = computeBatterStats(A.seasons).ops;
  const opsB = computeBatterStats(B.seasons).ops;

  it('박종윤처럼 단일 리그 선수는 그 리그(북원리그) 규정 타자 풀에서 OPS 순위를 매긴다', () => {
    const rank = computeProfileRank({
      playerId: 'b',
      role: 'BATTER',
      season: '2026',
      records: B.seasons,
      batters,
      pitchers: []
    })!;
    expect(rank).not.toBeNull();
    expect(rank.leagueFilter).toBe('북원리그');
    // 규정 미달(u)·다른 연도(y)·다른 리그(ys)는 북원리그 풀에서 빠진다 → A > B > C
    expect(rank.total).toBe(3);
    expect(rank.rank).toBe(2);
    expect(rank.ahead?.rank).toBe(1);
    expect(rank.ahead?.name).toBe('에이');
    expect(rank.ahead?.value).toBeCloseTo(opsA, 10);
    expect(rank.ahead?.diff).toBeCloseTo(opsA - opsB, 10);
    expect(profileRankPositionText(rank)).toBe('타자 2위');
    expect(profileRankProgressText(rank)).toBe(`1위 ${opsA.toFixed(3)}까지 ${(opsA - opsB).toFixed(3)}`);
  });

  it('1위면 2위와의 차이를 +0.0xx 로 보여준다', () => {
    const rank = computeProfileRank({
      playerId: 'a',
      role: 'BATTER',
      season: '2026',
      records: A.seasons,
      batters,
      pitchers: []
    })!;
    expect(rank.rank).toBe(1);
    expect(rank.ahead).toBeNull();
    expect(rank.behind?.rank).toBe(2);
    expect(rank.behind?.value).toBeCloseTo(opsB, 10);
    expect(profileRankProgressText(rank)).toBe(`1위 독주 중 · 2위와 +${(opsA - opsB).toFixed(3)}`);
    expect(profileRankBarPct(rank.rank, rank.total)).toBe(100);
  });

  it('규정 타석 미달 · 통산(ALL) · 풀에 없는 선수는 null (숨김)', () => {
    expect(
      computeProfileRank({ playerId: 'u', role: 'BATTER', season: '2026', records: unqualified.seasons, batters, pitchers: [] })
    ).toBeNull();
    expect(computeProfileRank({ playerId: 'a', role: 'BATTER', season: 'ALL', records: A.seasons, batters, pitchers: [] })).toBeNull();
    expect(computeProfileRank({ playerId: 'zzz', role: 'BATTER', season: '2026', records: A.seasons, batters, pitchers: [] })).toBeNull();
  });

  it('한 시즌에 두 리그를 뛴 선수(원영식형)는 전체 리그 합산 기준으로 순위를 매긴다', () => {
    const dual = batterPlayer('dual', '겸업', [
      { h: 12, d2: 2, hr: 2, bb: 5 },
      { league: '영서리그', leagueGroupCode: '38', pa: 12, ab: 10, h: 3, d2: 1, hr: 0, bb: 0 }
    ]);
    expect(resolveProfileRankLeague(dual.seasons as any)).toBe('전체 리그');
    const rank = computeProfileRank({
      playerId: 'dual',
      role: 'BATTER',
      season: '2026',
      records: dual.seasons,
      batters: [...batters, dual],
      pitchers: []
    })!;
    expect(rank.leagueFilter).toBe('전체 리그');
    // 전체 리그 풀 = 북원 규정(A·B·C) + 영서 규정(ys) + 겸업(dual)
    expect(rank.total).toBe(5);
    expect(rank.value).toBeCloseTo(computeBatterStats(dual.seasons as any).ops, 10);
  });

  it('투수는 ERA 오름차순(낮을수록 상위)으로 거리를 계산한다', () => {
    const p1 = pitcherPlayer('p1', '에이스', [{ er: 2, outs: 60 }]);
    const p2 = pitcherPlayer('p2', '에이투', [{ er: 4, outs: 60 }]);
    const p3 = pitcherPlayer('p3', '미달투수', [{ er: 0, outs: 6 }]);
    const pitchers = [p2, p3, p1];
    const era1 = computePitcherStats(p1.seasons, 7).eraSafe!;
    const era2 = computePitcherStats(p2.seasons, 7).eraSafe!;
    const rank = computeProfileRank({
      playerId: 'p2',
      role: 'PITCHER',
      season: '2026',
      records: p2.seasons,
      batters: [],
      pitchers
    })!;
    expect(rank.total).toBe(2);
    expect(rank.rank).toBe(2);
    expect(rank.ahead?.value).toBeCloseTo(era1, 10);
    expect(rank.ahead?.diff).toBeCloseTo(era2 - era1, 10);
    expect(profileRankPositionText(rank)).toBe('투수 2위');
    expect(profileRankProgressText(rank)).toBe(`1위 ${era1.toFixed(2)}까지 ${(era2 - era1).toFixed(2)}`);
    // 1위 투수
    const top = computeProfileRank({ playerId: 'p1', role: 'PITCHER', season: '2026', records: p1.seasons, batters: [], pitchers })!;
    expect(top.rank).toBe(1);
    expect(profileRankProgressText(top)).toBe(`1위 독주 중 · 2위와 ${(era2 - era1).toFixed(2)} 차`);
  });
});

describe('② 히어로 — 카운팅 그리드 · 도루 단독 줄 0건 · 라이벌 비교 0건', () => {
  const props = {
    selectedPlayer: { id: 'p1', name: '박종윤', type: 'BATTER', backNumber: 1, seasons: [{ year: '2026', team: '원주크레인스', league: '북원리그', leagueGroupCode: '37' }] },
    profileData: {
      tier: 'A', tierScore: 62.9, scout2080: 62, reliability: 80,
      uniqueTeams: ['원주크레인스'], uniqueYears: ['2026'],
      activeStats: { pa: 47, ab: 36, h: 19, d2: 1, d3: 0, hr: 0, rbi: 13, r: 20, bb: 10, hbp: 0, so: 2, sb: 13, sf: 1, tb: 20, avg: 0.528, obp: 0.617, slg: 0.556, ops: 1.173, bbk: 5, hrOtf: 0, hrG: 0, hrUnclassified: 0 }
    },
    tierBasisLabel: '2026 북원 공식',
    profileBasisLabel: '2026 북원 공식',
    boxMeta: { mainPos: '포수 (10선발)', mainSlot: '주 3번타자', mvpCount: 0 },
    traitsMap: null,
    titleAwards: [],
    playerBadges: [],
    gymStatus: null,
    periodRecord: null,
    openTeamView: () => {},
    eraBasis: 7,
    rankInfo: {
      role: 'BATTER' as const, season: '2026', leagueFilter: '북원리그', rank: 42, total: 122, value: 1.173,
      ahead: { rank: 41, value: 1.175, diff: 0.002, name: '이재준' }, behind: null,
      topPercent: 28.7, wScorePool: { season: '2026', league: '북원리그', total: 122, rank: 35 }
    },
    skyBackdrop: true,
    moreOpen: false,
    onToggleMore: () => {}
  } as Parameters<typeof ProfileHeroCard>[0];

  it('4열×2행 카운팅 그리드에 안타·타점·홈런·도루·득점·볼넷·삼진·볼삼비가 모두 있다', () => {
    const html = renderToStaticMarkup(<ProfileHeroCard {...props} />);
    for (const label of ['안타', '타점', '홈런', '도루', '득점', '볼넷', '삼진', '볼삼비']) {
      expect(html).toContain(`data-testid="profile-count-${label}"`);
    }
    expect(html).toContain('data-testid="profile-count-grid"');
    // 도루는 그리드 셀 1곳에만 등장 — 예전처럼 별도 줄에 홀로 떠 있지 않다
    expect(html.match(/>도루</g)?.length ?? 0).toBe(1);
    expect(html).not.toMatch(/도루 <span/);
    // 보조 줄 — 타석·타수·총루타·장타율
    expect(html).toContain('타석');
    expect(html).toContain('타수');
    expect(html).toContain('총루타');
    expect(html).toContain('장타율');
    // 순위 자리 + 프로그레스 바 문구
    expect(html).toContain('>타자 42위<');
    expect(html).toContain('41위 1.175까지 0.002');
    expect(html).toContain('data-testid="profile-rank-bar-fill"');
    // 라이벌 비교 버튼·1:1 비교 버튼 없음
    expect(html).not.toContain('라이벌');
    expect(html).not.toContain('Swords');
    // 하늘 배경 위 반투명 히어로 클래스
    expect(html).toContain('profile-hero-sky');
  });

  it('소스에도 라이벌 비교 버튼과 도루 단독 줄이 남아 있지 않다', () => {
    const hero = read('src/features/wonju/components/profile/ProfileHeroCard.tsx');
    expect(hero).not.toContain('라이벌 비교');
    expect(hero).not.toContain('profile-rival-button');
    expect(hero).not.toContain('profile-compare-button');
    expect(hero).not.toContain('Swords');
    expect(hero).toContain('profile-count-grid');
  });
});

describe('③ 최근 5경기 지표 — 타석(pa) 포함 실제 JSON 필드 전부', () => {
  const rows: RecentFormBatterRow[] = [
    ['08.23', '치악야구단', 17, 9, '승', 2, 2, 1, 0, 0, 0, 4, 2, 0, 0, 1, 4],
    ['07.12', 'SexyGuys', 0, 4, '패', 4, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 4]
  ];

  it('타자 합산에 타석(pa) · 타수 · 안타 · 타점 · 도루 · 홈런 · 볼넷 · 삼진이 모두 계산된다', () => {
    const s = summarizeBatterGames(rows);
    expect(s.pa).toBe(8);
    expect(s.ab).toBe(6);
    expect(s.h).toBe(3);
    expect(s.rbi).toBe(0);
    expect(s.sb).toBe(1);
    expect(s.hr).toBe(0);
    expect(s.bb).toBe(2);
    expect(s.so).toBe(1);
    expect(recentBatterSummaryCells(s)).toEqual([
      { label: '타석', value: '8' },
      { label: '타수', value: '6' },
      { label: '안타', value: '3' },
      { label: '타점', value: '0' },
      { label: '도루', value: '1' },
      { label: '홈런', value: '0' },
      { label: '볼넷', value: '2' },
      { label: '삼진', value: '1' }
    ]);
    expect(recentBatterGameCells(rows[0])).toEqual([
      { label: '타석', value: '4' },
      { label: '타수', value: '2' },
      { label: '안타', value: '2' },
      { label: '타점', value: '0' },
      { label: '도루', value: '1' },
      { label: '홈런', value: '0' },
      { label: '볼넷', value: '2' },
      { label: '삼진', value: '0' }
    ]);
  });

  it('타석(pa) 필드가 없는 옛 행은 지어내지 않고 null/— 로 둔다', () => {
    const legacy = [['08.23', '치악야구단', 17, 9, '승', 2, 2, 1, 0, 0, 0, 4, 2, 0, 0, 1]] as unknown as RecentFormBatterRow[];
    const s = summarizeBatterGames(legacy);
    expect(s.pa).toBeNull();
    expect(recentBatterSummaryCells(s)[0]).toEqual({ label: '타석', value: '—' });
  });

  it('투수 합산 — 이닝·탈삼진·볼넷·피안타·자책·피홈런·사구·타자(bf) + 투구수(np)', () => {
    const pRows: RecentFormPitcherRow[] = [
      ['08.23', 'A', 5, 3, '승', 18, 5, 2, 1, 1, 0, 4, 0, 22, 71, '승'],
      ['07.12', 'B', 1, 4, '패', 12, 4, 3, 3, 2, 1, 2, 1, 20, 66, '패']
    ];
    const s = summarizePitcherGames(pRows);
    expect(s.outs).toBe(30);
    expect(s.so).toBe(6);
    expect(s.bb).toBe(3);
    expect(s.h).toBe(9);
    expect(s.er).toBe(4);
    expect(s.hr).toBe(1);
    expect(s.hbp).toBe(1);
    expect(s.bf).toBe(42);
    expect(s.np).toBe(137);
    expect(recentPitcherSummaryCells(s).map((c) => c.label)).toEqual([
      '이닝', '탈삼진', '볼넷', '피안타', '자책', '피홈런', '사구', '타자'
    ]);
    expect(recentPitcherSummaryCells(s)[0].value).toBe('10.0');
    const gCells = recentPitcherGameCells(pRows[0]);
    expect(gCells.find((c) => c.label === '투구수')?.value).toBe('71');
  });

  it('recent_form JSON 에 타석(pa)이 실제로 실려 있다 (2026 파일 · meta.fields · 행 길이 17)', () => {
    const data = JSON.parse(read('public/data/games/recent_form/2026.json'));
    expect(data.meta.fields.b).toContain('pa');
    const row = data.players['8E0486D90ADABA7B813F6B8B4FEA4878'].b.g[0];
    expect(row.length).toBe(17);
    expect(typeof row[16]).toBe('number');
    expect(read('scripts/build_recent_form.py')).toContain('"pa"]');
  });

  it('최근 5경기 카드 — 합산 그리드·경기별 지표 줄 렌더, 하단 정규리그 기준·기준일 줄 제거', () => {
    const card = read('src/features/wonju/components/profile/ProfileRecentFormCard.tsx');
    expect(card).toContain('data-testid="recent-form-grid"');
    expect(card).toContain('data-testid="recent-form-row-stats"');
    expect(card).toContain('recentBatterSummaryCells');
    expect(card).toContain('recentPitcherSummaryCells');
    expect(card).not.toContain('recent-form-basis');
    expect(card).not.toContain('정규리그 기준 · 기준일');
  });
});

describe('④ 통산/스플릿 안내문 전면 제거 (src 전체)', () => {
  const banned = [
    '원주 리그 통산 누적',
    '연도 필터 미적용',
    '시즌을 선택해도',
    '원주 리그 정규리그(북원+영서 합산)',
    '정규리그 기준 · 기준일',
    '2011~2026 원주 리그 통산(정규리그) 기준'
  ];

  it('컴포넌트 소스 전체에서 금지 문구가 0건이다', () => {
    const offenders: string[] = [];
    for (const fp of walkFiles('src', /\.(ts|tsx)$/)) {
      if (fp.includes('/__tests__/')) continue;
      const src = read(fp);
      for (const phrase of banned) {
        if (src.includes(phrase)) offenders.push(`${fp} :: ${phrase}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('스플릿 배너 헤더는 통째로 사라졌다 (profile-splits-career-header 0건)', () => {
    const block = read('src/features/wonju/components/profile/ProfileSplitsBlock.tsx');
    expect(block).not.toContain('profile-splits-career-header');
    expect(block).not.toContain('periodNote');
    expect(block).not.toContain('2011~2026');
    const cards = read('src/features/wonju/components/PlayerSplitsCards.tsx');
    expect(cards).not.toContain('2011~2026 원주 정규리그 통산');
    expect(cards).not.toContain('periodNote');
  });
});

describe('⑤ 시간대별 태장3구장 하늘 배경 — 프로필 모든 탭 공통 레이아웃', () => {
  it('ProfileView 가 SkyBackdrop + useSkyAtmosphere 로 레이아웃 배경을 깐다', () => {
    const view = read('src/features/wonju/components/ProfileView.tsx');
    expect(view).toContain("import SkyBackdrop from './SkyBackdrop'");
    expect(view).toContain('useSkyAtmosphere');
    expect(view).toContain('data-testid="profile-sky-backdrop"');
    expect(view).toContain('data-sky-phase={sky?.phase');
    // 배경은 탭 조건문 밖(레이아웃 루트) — 어느 탭에서도 같은 배경
    const skyIdx = view.indexOf('profile-sky-backdrop');
    const summaryIdx = view.indexOf("{profileTab === 'summary' && (");
    expect(skyIdx).toBeGreaterThan(-1);
    expect(summaryIdx).toBeGreaterThan(skyIdx);
    expect(view).toContain('skyBackdrop={Boolean(sky)}');
    // 헤더 하늘과 같은 시간대 판정(useSkyAtmosphere → phase·raining)
    expect(view).toContain('<SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" />');
  });

  it('히어로는 하늘 배경 위에서 반투명(.profile-hero-sky) 으로 렌더된다', () => {
    const css = read('src/style.css');
    expect(css).toContain('.profile-hero-sky');
    const html = renderToStaticMarkup(
      <ProfileHeroCard
        selectedPlayer={{ id: 'p1', name: '원영식', type: 'BATTER', backNumber: 17, seasons: [{ year: '2026', team: 'WOLVES', league: '북원리그', leagueGroupCode: '37' }] }}
        profileData={{ tier: 'S+', tierScore: 92, scout2080: 80, reliability: 70, uniqueTeams: ['WOLVES'], uniqueYears: ['2026'], activeStats: { ops: 1.615, avg: 0.531, obp: 0.615, hr: 3, rbi: 17, tb: 32, bbk: 5, h: 17, pa: 39, ab: 32, r: 18, bb: 5, so: 2, sb: 0, slg: 1.0, hrOtf: 3, hrG: 0, hrUnclassified: 0 } }}
        tierBasisLabel="2026 북원 공식"
        profileBasisLabel="2026 북원+영서 합산"
        boxMeta={null}
        traitsMap={null}
        titleAwards={[]}
        playerBadges={[]}
        gymStatus={null}
        periodRecord={null}
        openTeamView={() => {}}
        eraBasis={7}
        rankInfo={null}
        skyBackdrop
      />
    );
    expect(html).toContain('profile-hero-sky');
    expect(html).toContain('sky-header-text-shadow');
    expect(html).toContain('2026 북원+영서 합산');
  });
});
