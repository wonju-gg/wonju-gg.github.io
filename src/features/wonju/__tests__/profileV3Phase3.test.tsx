import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { summarizeSpray, pctOf } from '../sprayMath';
import { ProfileSeasonTable } from '../components/profile/ProfileSeasonTable';
import { ProfileMilestonesCard } from '../components/profile/ProfileMilestonesCard';
import { ProfileEligibilityCard } from '../components/profile/ProfileEligibilityCard';
import { computePlayerMilestones } from '../milestones';
import type { PitcherBipBucket, SprayBucket } from '../math/mathData';

// ── 2026-12-31 프로필 고도화 3차(타구·스카우팅 탭 + 시즌 기록 표) 회귀 가드 ──────────
//   ① 스프레이: 분자/분모 분리(안타/판정 가능 타구) · 방향별 안타 바(좌익/중앙/우익) ·
//      당김/반대 오표기 0 · 범례 칩 1줄 · 필터 개수
//   ② AI 스카우팅: 예상 성적 → (표본 보정 기대·닮은꼴) → 추세·진단 → 신뢰도·방법론 접힘
//   ③ 시즌 기록 탭 순서: 연도별 표 → 마일스톤 → 출전 자격
//   ④ 시즌 표: 핵심 열 순서(타자/투수) · 시즌 열 sticky left · thead sticky · 통산 행 하단 + 골드 구분선
//   ⑤ 마일스톤: 남은 개수 크게 + 진행 바 · 출전 자격: 100% 폭 2줄 통일 카드(항목명+배지 / 수치) + 충족 배지

const read = (rel: string) => readFileSync(rel, 'utf8');

const wonShard = JSON.parse(read('public/data/games/spray/1v.json')) as Record<
  string,
  Record<string, SprayBucket>
>;
const won = wonShard['1VI4ULP7M2BG000000U840Y'];
const pitcherBip = JSON.parse(read('public/data/games/pitcher_bip_solo.json')) as Record<
  string,
  Record<string, PitcherBipBucket>
>;
const jaejun = pitcherBip['3C11AAFA8B48C6D36BA4193499470967'];

describe('① 스프레이 집계 (sprayMath)', () => {
  it('타자 2026: 안타 17 / 판정 가능 타구 30 — 분자·분모 분리', () => {
    const s = summarizeSpray(won['2026'], true);
    expect(s.hits).toBe(17);
    expect(s.total).toBe(30);
    expect(s.counts).toMatchObject({ '1B': 9, '2B': 4, '3B': 1, HR_OTF: 3, HR_G: 0, OUT: 13 });
    expect(s.counts['1B'] + s.counts['2B'] + s.counts['3B'] + s.counts.HR_OTF + s.counts.HR_G).toBe(
      s.hits
    );
    expect(Object.values(s.counts).reduce((a, b) => a + b, 0)).toBe(s.total);
  });

  it('타자 통산: 안타 73 / 판정 가능 타구 129', () => {
    const s = summarizeSpray(won['career'], true);
    expect(s.hits).toBe(73);
    expect(s.total).toBe(129);
  });

  it('방향별 안타 바: 좌익(좌익+좌중) / 중앙(중견) / 우익(우중+우익), 분모 = 외야 안타', () => {
    const s = summarizeSpray(won['2026'], true);
    expect(s.directionHits).toEqual({
      left: 9,
      center: 2,
      right: 4,
      infield: 2,
      outfield: 15
    });
    expect(pctOf(s.directionHits!.left, s.directionHits!.outfield)).toBe(60);
    expect(pctOf(s.directionHits!.center, s.directionHits!.outfield)).toBe(13);
    expect(pctOf(s.directionHits!.right, s.directionHits!.outfield)).toBe(27);

    const career = summarizeSpray(won['career'], true);
    expect(career.directionHits).toEqual({
      left: 36,
      center: 10,
      right: 19,
      infield: 8,
      outfield: 65
    });
  });

  it('투수: 피안타/피타구와 방향별 피타구(외야 분모)', () => {
    const s = summarizeSpray(jaejun['career'], false);
    expect(s.total).toBe(163);
    expect(s.hits).toBe(66);
    expect(s.directionHits).toBeNull();
    expect(s.directionBalls).toEqual({
      left: 30,
      center: 26,
      right: 22,
      infield: 85,
      outfield: 78
    });
  });

  it('스프레이 카드: 당김/반대(Pull/Oppo) 오표기 0 — 좌익/중앙/우익 기준만 사용', () => {
    const src = read('src/features/wonju/components/SprayChartCard.tsx');
    // 주석을 뺀 실제 코드·문구에서만 검사
    const mathCode = read('src/features/wonju/sprayMath.ts')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const bad of ['당김', '반대', 'Pull', 'Oppo', '당겨치기', '밀어치기']) {
      expect(src).not.toContain(bad);
      expect(mathCode).not.toContain(bad);
    }
    expect(src).toContain('좌익');
    expect(src).toContain('중앙');
    expect(src).toContain('우익');
    // 스프레이 전용 연도 선택(중복 컨트롤)은 제거 — 탭바 기간(period)과 동기화
    expect(src).not.toContain('CustomSelectSheet');
    expect(src).toContain('period');
  });

  it('스프레이 카드: 제목 분자/분모 · 필터 개수 · 방향별 바 형식 · 범례 칩 1줄', () => {
    const src = read('src/features/wonju/components/SprayChartCard.tsx');
    expect(src).toContain('/ 판정 가능 타구');
    expect(src).toContain('data-testid="spray-hits-count"');
    expect(src).toContain('data-testid="spray-total-count"');
    expect(src).toContain('data-testid="spray-filter-hits"');
    expect(src).toContain('data-testid="spray-filter-all"');
    // 개수 표기: `안타만 {hits}` / `전체 {total}`
    expect(src).toMatch(/\{isBatter \? '안타만' : '피안타만'\} \{summary\.hits\}/);
    expect(src).toMatch(/전체 \{summary\.total\}/);
    // 방향별 바: `{n}/{denom} · {pct}%`
    expect(src).toMatch(/\{row\.n\}\/\{row\.denom\} · \{pct\}%/);
    // 범례 1줄 + 칩 (칩끼리 gap-1.5 로 떨어져 보이게)
    expect(src).toContain('data-testid="spray-legend"');
    expect(src).toMatch(/flex items-center gap-1\.5 overflow-x-auto/);
    // 아웃 = 웜화이트 빈 점
    expect(src).toContain("OUT_DOT_STROKE = '#F7F3E8'");
    expect(src).toContain('hollow: true');
  });

  it('스프레이 필드: 모잉 스트라이프 · 워닝트랙 · 담장선 · 파울 라인 · 베이스 패스 · 마운드', () => {
    const src = read('src/features/wonju/components/SprayChartCard.tsx');
    expect(src).toContain('buildMowWedge');
    expect(src).toContain('STRIPE_COUNT = 9');
    expect(src).toContain('warningTrack');
    expect(src).toContain('wallLine');
    expect(src).toContain('basePathQuad');
    expect(src).toContain('마운드');
    // 방향 라벨은 타구 점 레이어보다 먼저(뒤) 그려진다
    expect(src.indexOf('lbl-${sec.key}')).toBeLessThan(src.indexOf('data-testid="spray-dots"'));
    // 미터 숫자 표기 없음
    expect(src).not.toMatch(/\d+\s*(ft|m)\b/);
  });
});

describe('② AI 스카우팅 리포트 — 예상 성적·닮은꼴 앞 · 신뢰도/방법론 접힘', () => {
  const view = read('src/features/wonju/components/ProfileView.tsx');
  // 2026-12-31 UI 감사 1차: 스카우팅 탭은 lazy 청크(ProfileScoutTab)로 분리 — 순서 검사는 그 파일 기준
  const scout = read('src/features/wonju/components/profile/ProfileScoutTab.tsx');
  const math = read('src/features/wonju/components/ProfileMathLabCard.tsx');
  const ml = read('src/features/wonju/components/profile/ProfileMlInsightsSection.tsx');

  it('스카우팅 탭은 lazy 청크(ProfileScoutTab)로 분리 · 스프레이 → AI 리포트(예상 성적 + afterExpected 슬롯에 표본보정·닮은꼴)', () => {
    expect(view).toContain("const loadScoutTab = () => import('./profile/ProfileScoutTab');");
    expect(view).toContain('const ProfileScoutTab = lazy(loadScoutTab);');
    expect(view).toMatch(/\{profileTab === 'scout' && \(\s*<ProfileScoutTab/);
    expect(scout.indexOf('<SprayChartCard')).toBeGreaterThan(-1);
    expect(scout.indexOf('<ProfileMathLabCard')).toBeGreaterThan(
      scout.indexOf('<SprayChartCard')
    );
    expect(scout).toContain('afterExpected={');
    expect(scout.indexOf('<ProfileMlInsightsSection')).toBeGreaterThan(
      scout.indexOf('afterExpected={')
    );
  });

  it('ProfileMathLabCard: 예상 성적표 다음에 afterExpected 슬롯 → 그 다음에 추세·진단', () => {
    const expIdx = math.indexOf('0. 통합 2027 시즌 AI 스카우팅 예상 성적표');
    const slotIdx = math.indexOf('{afterExpected}', expIdx);
    const gridIdx = math.indexOf('<div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">');
    expect(expIdx).toBeGreaterThan(-1);
    expect(slotIdx).toBeGreaterThan(expIdx);
    expect(gridIdx).toBeGreaterThan(slotIdx);
    // 수리통계 데이터가 없어도 슬롯은 반환
    expect(math).toMatch(/return <>\{afterExpected\}<\/>;/);
  });

  it('표본 신뢰도 상세는 기본 닫힘 <details>, 요약 줄에 신뢰도% 유지 (정보 삭제 0)', () => {
    const idx = math.indexOf('data-testid="mathlab-reliability-details"');
    expect(idx).toBeGreaterThan(-1);
    const tag = math.slice(math.lastIndexOf('<details', idx), math.indexOf('>', idx) + 1);
    expect(tag).not.toContain('open');
    expect(math).toContain('data-testid="mathlab-reliability-summary"');
    expect(math).toContain('신뢰 {it.relPct}%');
    expect(math).toContain('95% {it.ciText}');
  });

  it('추세 차트: 축(y 눈금·OPS 단위) + 점 라벨 + 빈 공간 축소(h-auto)', () => {
    expect(math).toContain('data-testid="trend-band-y-tick"');
    expect(math).toContain('data-testid="trend-point-label"');
    expect(math).toContain('OPS');
    expect(math).toContain('w-full h-auto overflow-visible');
    expect(math).not.toContain('w-full h-36 sm:h-44');
    expect(math).toContain('{p.mu.toFixed(2)}');
  });

  it('ML 인사이트: 표본 보정 기대 성적 카드 · 닮은꼴 카드 testid 유지', () => {
    expect(ml).toContain('data-testid="ml-expected-card"');
    expect(ml).toContain('data-testid="ml-similar-card"');
  });
});

describe('③④ 시즌 기록 탭 · 연도별 표', () => {
  const view = read('src/features/wonju/components/ProfileView.tsx');
  // 2026-12-31 UI 감사 1차: 시즌 기록 탭은 lazy 청크(ProfileRecordsTab)로 분리 — 순서 검사는 그 파일 기준
  const recordsTab = read('src/features/wonju/components/profile/ProfileRecordsTab.tsx');

  it('시즌 기록 탭은 lazy 청크(ProfileRecordsTab)로 분리 · 순서: 연도별 표 → 마일스톤 → 출전 자격', () => {
    expect(view).toContain("const loadRecordsTab = () => import('./profile/ProfileRecordsTab');");
    expect(view).toContain('const ProfileRecordsTab = lazy(loadRecordsTab);');
    expect(view).toMatch(/\{profileTab === 'records' && \(\s*<ProfileRecordsTab/);
    const order = ['<ProfileSeasonTable', '<ProfileMilestonesCard', '<ProfileEligibilityCard'].map(
      (tag) => recordsTab.indexOf(tag)
    );
    order.forEach((i) => expect(i).toBeGreaterThan(-1));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  const batterRows = [
    {
      year: '2026',
      team: 'WOLVES',
      league: '북원리그',
      leagueGroupCode: '37',
      g: 8,
      pa: 30,
      ab: 23,
      h: 14,
      d2: 3,
      d3: 1,
      hr: 3,
      rbi: 13,
      r: 15,
      bb: 5,
      hbp: 2,
      so: 1,
      sb: 0,
      computed: {
        avg: 0.609,
        obp: 0.7,
        slg: 1.217,
        ops: 1.917,
        isop: 0.609,
        babip: 0.579,
        woba: 0.764,
        wrcPlus: 205,
        tb: 28,
        hrOtf: 3,
        hrG: 0,
        hrUnclassified: 0
      }
    },
    {
      year: '2025',
      team: 'WOLVES',
      league: '북원리그',
      leagueGroupCode: '37',
      g: 9,
      pa: 28,
      ab: 24,
      h: 13,
      d2: 3,
      d3: 0,
      hr: 1,
      rbi: 19,
      r: 8,
      bb: 3,
      hbp: 1,
      so: 1,
      sb: 4,
      computed: {
        avg: 0.542,
        obp: 0.607,
        slg: 0.792,
        ops: 1.399,
        isop: 0.25,
        babip: 0.545,
        woba: 0.597,
        wrcPlus: 157,
        tb: 19,
        hrOtf: 1,
        hrG: 0,
        hrUnclassified: 0
      }
    }
  ];

  const batterProfile = {
    seasonRows: batterRows,
    uniqueYears: ['2026', '2025'],
    careerStats: {
      g: 17,
      pa: 58,
      ab: 47,
      h: 27,
      d2: 6,
      d3: 1,
      hr: 4,
      rbi: 32,
      r: 23,
      bb: 8,
      hbp: 3,
      so: 2,
      sb: 4,
      avg: 0.574,
      obp: 0.655,
      slg: 1.021,
      ops: 1.677,
      isop: 0.447,
      babip: 0.564,
      woba: 0.69,
      wrcPlus: 188,
      tb: 47,
      hrOtf: 4,
      hrG: 0,
      hrUnclassified: 0
    }
  };

  const colOrder = (html: string) =>
    Array.from(html.matchAll(/data-col="([^"]+)"/g)).map((m) => m[1]);

  it('타자 핵심 열 순서: 시즌 · 팀 · 경기 · 타석 · 타율 · OPS · 홈런 · 타점 (나머지는 뒤)', () => {
    const html = renderToStaticMarkup(
      <ProfileSeasonTable
        selectedPlayer={{ type: 'BATTER' }}
        profileData={batterProfile}
        eraBasis={7}
      />
    );
    const firstRowCols = colOrder(html).slice(0, 8);
    expect(firstRowCols).toEqual(['year', 'team', 'g', 'pa', 'avg', 'ops', 'hr', 'rbi']);
    // 각 스펙 열이 정확히 한 번씩(행별) — 총 열 수 = 열 수 × 행 수(시즌 2 + 통산 1)
    const allCols = colOrder(html);
    const perRow = allCols.length / 3;
    expect(allCols.slice(0, 8)).toEqual(['year', 'team', 'g', 'pa', 'avg', 'ops', 'hr', 'rbi']);
    expect(allCols.slice(perRow, perRow + 8)).toEqual(firstRowCols);
    // 통산 행은 마지막
    expect(html.lastIndexOf('data-testid="season-career-row"')).toBeGreaterThan(
      html.lastIndexOf('data-testid="season-row"')
    );
  });

  it('시즌 열 sticky left · 헤더 thead sticky · 시즌 헤더/셀 고정 클래스', () => {
    const html = renderToStaticMarkup(
      <ProfileSeasonTable
        selectedPlayer={{ type: 'BATTER' }}
        profileData={batterProfile}
        eraBasis={7}
      />
    );
    // 헤더 래퍼: sticky + top offset (슬림 탭바 높이에 맞춤 — 모바일 52px · sm 119px)
    expect(html).toMatch(/data-testid="season-table-head"[^>]*class="[^"]*sticky [^"]*top-\[52px\]/);
    // 시즌 th: sticky left-0
    expect(html).toMatch(/data-testid="season-th-year"[^>]*class="[^"]*sticky left-0/);
    // 본문 시즌 셀: sticky left-0
    expect(html).toMatch(/data-col="year"[^>]*class="[^"]*sticky left-0/);
    expect(html).toContain('data-testid="season-table-scroll"');
    expect(html).toContain('data-testid="season-table-hint"');
    expect(html).toContain('data-testid="season-table-scope"');
    expect(html).toContain('정규리그 2008~2026 · 몰수 제외 · 포스트시즌 별도');
  });

  it('통산 행: 얇은 골드 구분선(border-t + amber)으로 분리 · 시즌 셀도 왼쪽 고정', () => {
    const html = renderToStaticMarkup(
      <ProfileSeasonTable
        selectedPlayer={{ type: 'BATTER' }}
        profileData={batterProfile}
        eraBasis={7}
      />
    );
    const careerIdx = html.indexOf('data-testid="season-career-row"');
    const careerTag = html.slice(careerIdx, html.indexOf('>', careerIdx) + 1);
    expect(careerTag).toContain('border-amber-300/70');
    const tableSrc = read('src/features/wonju/components/profile/ProfileSeasonTable.tsx');
    expect(tableSrc).toContain('[&>td]:border-t [&>td]:border-amber-300/70');
    expect(html).toContain('통산');
    expect(html).toContain('2시즌 합계');
  });

  it('투수 핵심 열 순서: 시즌 · 팀 · 경기 · 이닝 · ERA · WHIP · 승 · 탈삼진', () => {
    const pitcherRows = [
      {
        year: '2025',
        team: 'WOLVES',
        league: '북원리그',
        leagueGroupCode: '37',
        g: 5,
        w: 2,
        l: 1,
        sv: 0,
        hld: 0,
        h: 10,
        hr: 1,
        r: 8,
        er: 5,
        bb: 4,
        hbp: 1,
        so: 12,
        computed: {
          ipDisplay: '14.2',
          eraSafe: 2.45,
          whipSafe: 0.95,
          k7: 5.86,
          npTotal: 210,
          fip: 2.8,
          eraMinus: 55,
          kPctMinusBbPct: 18.2,
          pPerIp: 14.3
        }
      }
    ];
    const pitcherProfile = {
      seasonRows: pitcherRows,
      uniqueYears: ['2025'],
      careerStats: {
        g: 5,
        w: 2,
        l: 1,
        sv: 0,
        hld: 0,
        h: 10,
        hr: 1,
        r: 8,
        er: 5,
        bb: 4,
        hbp: 1,
        so: 12,
        ipDisplay: '14.2',
        eraSafe: 2.45,
        whipSafe: 0.95,
        k7: 5.86,
        npTotal: 210,
        fip: 2.8,
        eraMinus: 55,
        kPctMinusBbPct: 18.2,
        pPerIp: 14.3
      }
    };
    const html = renderToStaticMarkup(
      <ProfileSeasonTable
        selectedPlayer={{ type: 'PITCHER' }}
        profileData={pitcherProfile}
        eraBasis={7}
      />
    );
    expect(colOrder(html).slice(0, 8)).toEqual([
      'year',
      'team',
      'g',
      'ip',
      'era',
      'whip',
      'w',
      'so'
    ]);
    expect(html).toContain('7이닝');
    expect(html).toContain('WHIP');
  });
});

describe('⑤ 마일스톤 · 출전 자격 요약 카드', () => {
  it('마일스톤: 남은 개수 크게 + 진행 바(progressbar) + 달성률', () => {
    const milestones = {
      upcoming: [
        {
          key: 'h',
          label: '통산 안타',
          unit: '개',
          current: 73,
          currentDisplay: '73',
          nextTarget: 100,
          remaining: 27,
          remainingDisplay: '27개',
          pct: 73,
          achievedTargets: [50],
          highestAchieved: 50
        }
      ],
      achievedCount: 5,
      all: [],
      summaryText: null
    } as any;
    const html = renderToStaticMarkup(
      <ProfileMilestonesCard milestones={milestones} mathForecasts={null} selectedPlayer={{ id: 'p' }} />
    );
    expect(html).toContain('data-testid="milestone-remaining"');
    expect(html).toMatch(/data-testid="milestone-remaining"[^>]*>27개</);
    expect(html).toContain('남음');
    expect(html).not.toContain('개 개');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="73"');
    expect(html).toContain('현재 73개');
    expect(html).toContain('목표 100개');
  });

  it('마일스톤 단위 중복 0: 27개 남음 · 31점 남음 (개 개 / 점 점 0건)', () => {
    const ms = computePlayerMilestones('BATTER', [
      { year: '2026', league: '북원리그', team: '테스트', g: 14, h: 73, hr: 4, hrOtf: 1, rbi: 69, r: 40, sb: 3 }
    ]);
    expect(ms.upcoming.find((m) => m.key === 'h')?.remainingDisplay).toBe('27개');
    expect(ms.upcoming.find((m) => m.key === 'rbi')?.remainingDisplay).toBe('31점');
    const html = renderToStaticMarkup(
      <ProfileMilestonesCard milestones={ms} mathForecasts={null} selectedPlayer={{ id: 'p' }} />
    );
    expect(html).toMatch(/data-testid="milestone-remaining"[^>]*>27개</);
    expect(html).toContain('31점');
    expect(html).not.toContain('개 개');
    expect(html).not.toContain('점 점');
    expect(html).not.toContain('이닝 이닝');
    // 단위가 사라지지 않았는지 — 큰 숫자 뒤에 '남음'이 붙어 있다
    expect(html).toMatch(/>27개<\/span><span[^>]*>남음</);
  });

  it('투수 이닝 마일스톤: 49.1이닝 남음 (단위 중복 0)', () => {
    const ms = computePlayerMilestones('PITCHER', [
      { year: '2026', league: '북원리그', team: '테스트', g: 10, outs: 152, so: 20, w: 2, sv: 0 }
    ]);
    expect(ms.upcoming.find((m) => m.key === 'innings')?.remainingDisplay).toBe('49.1이닝');
    const html = renderToStaticMarkup(
      <ProfileMilestonesCard milestones={ms} mathForecasts={null} selectedPlayer={{ id: 'p' }} />
    );
    expect(html).toMatch(/data-testid="milestone-remaining"[^>]*>49\.1이닝</);
    expect(html).not.toContain('이닝 이닝');
  });

  it('출전 자격(타자): 100% 폭 2줄 통일 카드 — 항목명 + 충족 배지 / 현재·기준 수치 · 조문 표기 0건', () => {
    const html = renderToStaticMarkup(
      <ProfileEligibilityCard
        selectedPlayer={{ type: 'BATTER', seasons: [{ year: '2026', teamGames: 14 }] }}
        profileData={{ activeStats: { g: 11, pa: 33, requiredPa: 28 } }}
        profilePeriod="2026"
      />
    );
    expect(html).toContain('data-testid="profile-eligibility-card"');
    expect(html).toContain('data-testid="eligibility-summary"');
    expect(html).toContain('2026 시즌 출전 자격');
    expect(html).toContain('정식경기 14경기 기준');
    expect(html).toContain('data-testid="eligibility-badge-po"');
    expect(html).toMatch(/data-testid="eligibility-badge-po"[^>]*data-met="true"/);
    expect(html).toContain('✓ 충족');
    expect(html).toContain('PO(7강) 최소 출전');
    expect(html).toContain('타자 규정타석');
    expect(html).toContain('현재 11경기 / 기준 5경기');
    expect(html).toContain('현재 33타석 / 기준 28타석');
    // 전 항목 가로 100% 폭 · 동일한 2줄 구조(항목명+배지 줄 / 수치 줄)
    expect(html).toMatch(/data-testid="eligibility-item-po"[^>]*class="[^"]*w-full/);
    expect(html).toMatch(/data-testid="eligibility-item-pa"[^>]*class="[^"]*w-full/);
    expect(html).not.toContain('제9조');
    expect(html).not.toContain('제10조');
    expect(html).not.toContain('WBSA 요강');
  });

  it('출전 자격(투수): 미충족 항목은 남은 이닝/경기 배지 + data-met="false"', () => {
    const html = renderToStaticMarkup(
      <ProfileEligibilityCard
        selectedPlayer={{ type: 'PITCHER', seasons: [{ year: '2026', teamGames: 14 }] }}
        profileData={{ activeStats: { g: 4, outs: 60, ipDisplay: '20.0' } }}
        profilePeriod="2026"
      />
    );
    expect(html).toMatch(/data-testid="eligibility-badge-ip"[^>]*data-met="false"/);
    expect(html).toContain('8.0이닝 남음');
    expect(html).toContain('투수 규정이닝');
    expect(html).toContain('평균자책 1위 등판 1/2+');
    expect(html).toContain('3경기 남음');
    expect(html).toContain('1경기 남음');
    expect(html).toContain('현재 20.0이닝 / 기준 28.0이닝');
    expect(html).toContain('현재 4경기 / 기준 7경기');
    expect(html).toMatch(/data-testid="eligibility-item-ip"[^>]*class="[^"]*w-full/);
    expect(html).toMatch(/data-testid="eligibility-item-eraG"[^>]*class="[^"]*w-full/);
    expect(html).not.toContain('제10조');
  });

  it('출전 자격 카드: 과거 시즌도 동일 기준 문구 · 조문/요강 표기 0건 · 통산(ALL)에서는 미노출', () => {
    const past = renderToStaticMarkup(
      <ProfileEligibilityCard
        selectedPlayer={{ type: 'BATTER', seasons: [{ year: '2012', teamGames: 21 }] }}
        profileData={{ activeStats: { g: 10, pa: 20 } }}
        profilePeriod="2012"
      />
    );
    expect(past).toContain('2012 시즌 출전 자격');
    expect(past).toContain('정식경기 21경기 기준');
    expect(past).not.toContain('WBSA 요강');
    expect(past).not.toContain('제9조');
    const all = renderToStaticMarkup(
      <ProfileEligibilityCard
        selectedPlayer={{ type: 'BATTER', seasons: [{ year: '2026', teamGames: 14 }] }}
        profileData={{ activeStats: { g: 12, pa: 39, requiredPa: 28 } }}
        profilePeriod="ALL"
      />
    );
    expect(all).toBe('');
  });
});
