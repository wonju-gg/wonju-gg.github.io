import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  HERO_EXCLUDED_SERIES_V21,
  TIER_PREFIX_V21,
  cleanTokenLabel,
  decodeBadgesV21,
  formatBadgeValue,
  formatSeasonalLabel,
  selectHeroTop3,
  sha256Hex,
  verifyPlayerIndexOrder,
  type BadgesV21Meta,
  type BadgesV21Raw,
  type DecodedToken,
  type PlayerAuthorityV21
} from '../badgesV2';
import { AchievementsHeroRow, TierBadgeV21 } from '../components/badgeV21Ui';
import ProfileAchievementsSheet, {
  CareerTab,
  GameTab,
  HOF_SUMMARY_LABEL,
  ONE_GAME_NOTICE_DEFAULT,
  SeasonTab,
  TITLES_FOOTNOTE,
  TitlesTab
} from '../components/profile/ProfileAchievementsSheet';
import {
  filterGymStatusByRole,
  getLeagueGyms,
  getPlayerGymStatus,
  getTotalGyms,
  type GymLeadersData
} from '../gymLeaders';

// ── 2027-01-02 · WONJU.GG 배지·칭호·시즌 업적 V2.1 Phase 2 UI 회귀 가드 ─────────────
//  ① Phase 1 데이터(player_badges_v2_1.json) 디코딩 · 4인 스냅샷 · 권위 우선 히어로 Top 3 · 유쾌 3토큰 제외
//  ② orderHash 검증 / 안전 폴백(불일치 = fail-closed)
//  ③ 디자인 토큰(무지개 4색 폐기) · 12px 하한 · 44px 터치 타깃 · 접두 기호 + 등급 라벨 병기
//  ④ 바텀시트 4탭(칭호 | 통산 | 시즌 | 한경기) · 칭호 탭 명전/GG/TC/타이틀/각주 · 시즌 가드
//  ⑤ gym_leaders featuredGymLeader 필터(15부문 28카드 → 8부문 × 2리그 = 16타이틀)
//  ⑥ 1:1 비교 탭 바 비활성 글자색 대비 수정(transition-colors 제거 · text-ink-2 통일 · WCAG AA)

const read = (p: string) => readFileSync(p, 'utf8');
const raw = JSON.parse(read('public/data/games/player_badges_v2_1.json')) as BadgesV21Raw;
const playersMeta = JSON.parse(read('public/data/games/players_meta.json')) as Record<string, unknown>;
const metaIds = Object.keys(playersMeta);
const meta = raw.meta;

const WON = '1VI4ULP7M2BG000000U840Y'; // 원영식
const PARK = '8E0486D90ADABA7B813F6B8B4FEA4878'; // 박종윤
const JAEJOON = '3C11AAFA8B48C6D36BA4193499470967'; // 이재준
const LEE = '83170E32ECC7CFFE28AFAEC6644F94F0'; // 이준석
const JOY = '1BLOIV1SKKKO0000004OLBQ'; // 마준열 — 유쾌 토큰(o_k4_0 · hbp_1) 보유

function decode(pid: string) {
  const d = decodeBadgesV21(raw, metaIds, pid);
  if (!d) throw new Error(`decode 실패: ${pid}`);
  return d;
}

describe('① Phase 1 데이터 디코딩 — 4인 스냅샷 · 권위 우선 히어로 Top 3', () => {
  it('카탈로그 규모 — 69계열 · 141토큰(신화 47 · 전설 51 · 정예 34 · 도전 9) · 시즌 24 · 타이틀 15부문', () => {
    expect(meta.version).toBe('2.1');
    expect(meta.catalog.length).toBe(141);
    const series = new Set(meta.catalog.map((c) => c.seriesId));
    expect(series.size).toBe(69);
    const tiers = meta.catalog.reduce<Record<string, number>>((acc, c) => {
      acc[c.tier] = (acc[c.tier] || 0) + 1;
      return acc;
    }, {});
    expect(tiers).toEqual({ 신화: 47, 전설: 51, 정예: 34, 도전: 9 });
    expect(meta.seasonalCatalog.length).toBe(24);
    expect(meta.titleCatalog.length).toBe(15);
    expect(meta.totalPlayers).toBe(3554);
    expect(metaIds.length).toBe(3554);
  });

  it('원영식 — 8개(◆0 ★4 ▲2 ●2) · Top3 = 통산 장외홈런 4개+ · 가을 통산 홈런 1홈런+ · 시즌 장외홈런 2개+', () => {
    const d = decode(WON);
    expect(d.total).toBe(8);
    expect(d.tierCounts).toEqual({ 신화: 0, 전설: 4, 정예: 2, 도전: 2 });
    expect(d.heroTop3.map((h) => h.label)).toEqual([
      '통산 장외홈런 4개+',
      '가을 통산 홈런 1홈런+',
      '시즌 장외홈런 2개+'
    ]);
    expect(d.heroTop3.map((h) => (h.kind === 'token' ? h.tier : h.kind))).toEqual(['전설', '전설', '전설']);
    expect(d.heroTop3.map((h) => (h.kind === 'token' ? h.section : h.kind))).toEqual(['bat', 'post', 'season']);
    // 시즌 OPS 1.800(전설 1.66%)보다 시즌 장외홈런 2개+(전설 1.63%)가 상위% 낮아 3순위로 뽑힌다
    expect(d.tokens.some((t) => t.token.id === 's_ops_0')).toBe(true);
    expect(d.authority).toEqual({ hof: [], gg: 0, tripleCrown: false });
    expect(d.titles.length).toBe(0);
    expect(d.seasonal.length).toBe(4);
  });

  it('박종윤 — 33개(◆12 ★16 ▲4 ●1) · Top3 = 명예의 전당 · 골든글러브 6회 · 가을 통산 도루 20도루+', () => {
    const d = decode(PARK);
    expect(d.total).toBe(33);
    expect(d.tierCounts).toEqual({ 신화: 12, 전설: 16, 정예: 4, 도전: 1 });
    expect(d.heroTop3.map((h) => h.label)).toEqual(['명예의 전당', '골든글러브 6회', '가을 통산 도루 20도루+']);
    expect(d.heroTop3[0].kind).toBe('authority');
    expect(d.heroTop3[1].kind).toBe('authority');
    expect(d.heroTop3[2].kind === 'token' && d.heroTop3[2].tier).toBe('신화');
    expect(d.authority.hof).toEqual([{ side: 'bat', rank: 2 }]);
    expect(d.titles.length).toBe(10);
    expect(d.seasonal.length).toBe(42);
  });

  it('이재준 — 29개(◆7 ★13 ▲6 ●3) · Top3 = 명예의 전당 · 골든글러브 5회 · 20-200 클럽', () => {
    const d = decode(JAEJOON);
    expect(d.total).toBe(29);
    expect(d.tierCounts).toEqual({ 신화: 7, 전설: 13, 정예: 6, 도전: 3 });
    expect(d.heroTop3.map((h) => h.label)).toEqual(['명예의 전당', '골든글러브 5회', '20-200 클럽']);
    expect(d.heroTop3[2].kind === 'token' && d.heroTop3[2].tier).toBe('신화');
    expect(d.authority.hof).toEqual([{ side: 'bat', rank: 7 }]);
    expect(d.authority.gg).toBe(5);
    // 20-200 클럽 토큰 표시 라벨 정리 확인
    expect(d.tokens.find((t) => t.token.seriesId === 'club_20_200')?.label).toBe('20-200 클럽');
  });

  it('이준석 — 47개(◆21 ★18 ▲8 ●0) · Top3 = 명예의 전당 · 트리플크라운 · 가을 통산 도루 20도루+ · HOF 투/타 배열 2건', () => {
    const d = decode(LEE);
    expect(d.total).toBe(47);
    expect(d.tierCounts).toEqual({ 신화: 21, 전설: 18, 정예: 8, 도전: 0 });
    expect(d.heroTop3.map((h) => h.label)).toEqual(['명예의 전당', '트리플크라운', '가을 통산 도루 20도루+']);
    // authority.hof 는 배열 — 투타 중복 헌액(타자 4위 · 투수 8위)을 온전히 보존
    expect(d.authority.hof).toEqual([
      { side: 'bat', rank: 4 },
      { side: 'pit', rank: 8 }
    ]);
    expect(d.authority.tripleCrown).toBe(true);
    expect(d.authority.gg).toBe(1); // GG 다관왕(3회+) 아님 → 권위 칩 미포함
    expect(d.titles.length).toBe(22);
    // complex side=pit 토큰도 보유(명전 rank 8위는 투수 헌액)
    expect(d.heroTop3[0].kind === 'authority' && d.heroTop3[0].detail).toContain('타자 4위');
    expect(d.heroTop3[0].kind === 'authority' && d.heroTop3[0].detail).toContain('투수 8위');
  });

  it('투타 중복 헌액은 정확히 3명(이준석·유웅선·유대종) — authority.hof 배열 길이 2 보존', () => {
    const dups = Object.entries(raw.authority)
      .filter(([, a]) => (a.hof || []).length === 2)
      .map(([idx]) => String(playersMeta[metaIds[Number(idx)] as keyof typeof playersMeta] && (playersMeta[metaIds[Number(idx)]] as { name?: string }).name));
    expect(dups.sort()).toEqual(['유대종', '유웅선', '이준석'].sort());
  });

  it('유쾌 3토큰(o_k4·so_bat·hbp)은 히어로 Top 3 에서 영구 제외 — 시트 내부(한경기·통산)에서만 노출', () => {
    expect([...HERO_EXCLUDED_SERIES_V21].sort()).toEqual(['hbp', 'o_k4', 'so_bat']);
    const joy = decode(JOY);
    expect(joy.tokens.some((t) => t.token.seriesId === 'o_k4')).toBe(true);
    expect(joy.tokens.some((t) => t.token.seriesId === 'hbp')).toBe(true);
    const picked = joy.heroTop3.filter((h) => h.kind === 'token').map((h) => h.id);
    expect(picked).not.toContain('o_k4_0');
    expect(picked).not.toContain('hbp_1');
    // 전체 890명 보유자 누구도 히어로 Top3 에 유쾌 토큰이 나오지 않는다
    const cat = meta.catalog;
    for (const [idx] of Object.entries(raw.players)) {
      const pid = metaIds[Number(idx)];
      const d = decodeBadgesV21(raw, metaIds, pid);
      if (!d) continue;
      for (const h of d.heroTop3) {
        if (h.kind !== 'token') continue;
        const token = cat.find((c) => c.id === h.tokenId);
        expect(token ? (HERO_EXCLUDED_SERIES_V21 as readonly string[]).includes(token.seriesId) : false).toBe(false);
      }
    }
  });

  it('히어로 Top 3 우선순위 — 권위 > 통산 신화/전설 > 시즌·한경기 > 통산 정예/도전 (합성 토큰)', () => {
    const mk = (id: string, section: string, tier: DecodedToken['tier'], cumPct: number, seriesId = id): DecodedToken => ({
      token: {
        id,
        seriesId,
        series: id,
        section,
        step: id,
        label: id,
        tier,
        cat: section,
        desc: id,
        vt: '{v}',
        cumCount: 1,
        cumPct,
        actualCount: 1
      },
      value: 1,
      label: id,
      tier,
      section
    });
    const auth: PlayerAuthorityV21 = { hof: [{ side: 'bat', rank: 1 }], gg: 4, tripleCrown: true };
    const tokens = [
      mk('career_elite', 'bat', '정예', 0.1),
      mk('season_myth', 'season', '신화', 0.2),
      mk('career_legend', 'post', '전설', 1.9),
      mk('career_myth', 'bat', '신화', 0.4),
      mk('joy', 'game', '신화', 0.01, 'o_k4')
    ];
    const top3 = selectHeroTop3(tokens, auth, { hero: { excludedSeries: [] } });
    // 권위 3개(명전 > TC > GG)가 먼저 채운다
    expect(top3.map((h) => h.label)).toEqual(['명예의 전당', '트리플크라운', '골든글러브 4회']);
    // 권위가 1개뿐이면 통산 신화 → 시즌(등급 무관) → 통산 전설 ... 순
    const top3b = selectHeroTop3(tokens, { ...auth, tripleCrown: false, gg: 0 }, { hero: { excludedSeries: [] } });
    // 통산 신화·전설(②)이 시즌·한경기(③)보다 먼저 — 신화(career_myth) → 전설(career_legend)
    expect(top3b.map((h) => h.label)).toEqual(['명예의 전당', 'career_myth', 'career_legend']);
    // 권위 없이 — 통산 신화(career_myth) → 통산 전설(career_legend) → 시즌 신화(season_myth) [유쾌 o_k4 는 영구 제외]
    const top3c = selectHeroTop3(tokens, { hof: [], gg: 0, tripleCrown: false }, { hero: { excludedSeries: [] } });
    expect(top3c.map((h) => h.label)).toEqual(['career_myth', 'career_legend', 'season_myth']);
  });

  it('라벨 정리 — 중복 문구 제거(트리플크라운 · 한 경기 4삼진 · 한 경기 7이닝 무실점 · 무삼진 규정타석)', () => {
    const find = (id: string) => meta.catalog.find((c) => c.id === id)!;
    expect(cleanTokenLabel(find('tc_0'))).toBe('트리플크라운');
    expect(cleanTokenLabel(find('o_k4_0'))).toBe('한 경기 4삼진');
    expect(cleanTokenLabel(find('o_sho_1'))).toBe('한 경기 7이닝 무실점');
    expect(cleanTokenLabel(find('s_noso_0'))).toBe('무삼진 규정타석');
    expect(cleanTokenLabel(find('club_20_200_0'))).toBe('20-200 클럽');
    expect(cleanTokenLabel(find('hr_otf_1'))).toBe('통산 장외홈런 4개+');
    expect(formatSeasonalLabel(meta.seasonalCatalog[0])).toBe('시즌 타율 .600');
    expect(formatSeasonalLabel(meta.seasonalCatalog.find((s) => s.id === 's_noso_0')!)).toBe('무삼진 규정타석');
    expect(formatBadgeValue('avg', 0.609)).toBe('.609');
    expect(formatBadgeValue('s_ops', 1.917)).toBe('1.917');
    expect(formatBadgeValue('s_hr', 9)).toBe('9');
  });
});

describe('② orderHash 검증 · 안전 폴백(fail-closed)', () => {
  it('players_meta 키 순서 sha256 == meta.playerIndex.orderHash', async () => {
    const hash = await sha256Hex(metaIds.join('|'));
    expect(hash).toBe(meta.playerIndex?.orderHash);
    expect(await verifyPlayerIndexOrder(raw, metaIds)).toBe(true);
  });

  it('순서가 바뀌면(해시 불일치) 검증 false — 다른 선수의 배지를 보여 주지 않는다', async () => {
    const swapped = [...metaIds];
    [swapped[10], swapped[20]] = [swapped[20], swapped[10]];
    expect(await verifyPlayerIndexOrder(raw, swapped)).toBe(false);
    // 해시 없는 구버전 데이터 → 순서 신뢰(안전 폴백 true)
    const legacy = { ...raw, meta: { ...raw.meta, playerIndex: undefined } } as BadgesV21Raw;
    expect(await verifyPlayerIndexOrder(legacy, swapped)).toBe(true);
  });

  it('players_meta 에 없는 선수 ID → null(다른 선수로 대체하지 않는다)', () => {
    expect(decodeBadgesV21(raw, metaIds, 'NO_SUCH_PLAYER')).toBeNull();
    expect(decodeBadgesV21(null, metaIds, WON)).toBeNull();
    expect(decodeBadgesV21(raw, null, WON)).toBeNull();
  });
});

describe('③ 디자인 토큰 — 무지개 4색 폐기 · 12px 하한 · 44px 터치 타깃 · 접두 기호 + 라벨', () => {
  const css = read('src/style.css');

  it('토큰 신설 — --color-info · --color-line-strong · --text-caption(12px) + 등급 칩 5종', () => {
    expect(css).toContain('--color-info: #8cc3ca;');
    expect(css).toContain('--color-line-strong: rgba(247, 243, 232, 0.3);');
    expect(css).toContain('--text-caption: 0.75rem;');
    expect(css).toContain('--text-caption--line-height: 1.4;');
    for (const cls of ['myth', 'legend', 'elite', 'challenge', 'authority']) {
      expect(css).toContain(`.v21-badge-${cls}`);
    }
    expect(css).toMatch(/\.v21-badge-myth\s*\{[^}]*background:\s*var\(--color-gold\)/);
    expect(css).toMatch(/\.v21-badge-legend\s*\{[^}]*border-color:\s*var\(--color-gold\)/);
    expect(css).toMatch(/\.v21-badge-elite\s*\{[^}]*var\(--color-info\)/);
    expect(css).toMatch(/\.v21-badge-challenge\s*\{[^}]*var\(--color-line-strong\)/);
    // 최소 글자 12px 하한
    expect(css).toMatch(/\.v21-badge\s*\{[^}]*font-size:\s*var\(--text-caption\)/);
  });

  it('등급 칩 마크업 — ◆ 신화 · ★ 전설 · ▲ 정예 · ● 도전 접두 기호 + 등급 라벨 병기', () => {
    for (const tier of ['신화', '전설', '정예', '도전'] as const) {
      const html = renderToStaticMarkup(<TierBadgeV21 tier={tier} />);
      expect(html).toContain(`data-tier="${tier}"`);
      expect(html).toContain(TIER_PREFIX_V21[tier]);
      expect(html).toContain(`>${tier}<`);
    }
    expect(TIER_PREFIX_V21).toEqual({ 신화: '◆', 전설: '★', 정예: '▲', 도전: '●' });
  });

  it('히어로 업적 줄 — 대표 Top 3 + `전체 N개` 44px(h-11) 트리거 · 칩 flex-wrap · 무지개 색 클래스 0', () => {
    const html = renderToStaticMarkup(
      <AchievementsHeroRow
        top3={decode(WON).heroTop3}
        total={8}
        onOpen={() => {}}
      />
    );
    expect(html).toContain('data-testid="profile-achievements"');
    expect((html.match(/data-testid="profile-achievements-chip"/g) || []).length).toBe(3);
    expect(html).toContain('profile-achievements-open');
    expect(html).toContain('h-11 min-w-11');
    expect(html).toContain('전체 8개');
    expect(html).toMatch(/profile-achievements-top3[^>]*class="[^"]*flex flex-wrap/);
    expect(html).toContain('v21-badge-legend');
    expect(html).toContain('★');
    expect(html).not.toContain('bg-amber-400/15');
    expect(html).not.toContain('bg-violet-500/15');
    expect(html).not.toContain('bg-sky-500/15');
    expect(html).not.toContain('bg-emerald-500/15');
  });
});

describe('④ 바텀시트 4탭 — 칭호 | 통산 | 시즌 | 한경기', () => {
  const lee = decode(LEE);
  const won = decode(WON);

  it('공용 Dialog 기반 — role=dialog · aria-modal · aria-labelledby · 닫기 44px', () => {
    const html = renderToStaticMarkup(
      <ProfileAchievementsSheet open onClose={() => {}} data={lee} meta={meta} playerName="이준석" />
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="achievements-sheet-title"');
    expect(html).toContain('id="achievements-sheet-title"');
    expect(html).toContain('data-testid="achievements-sheet-close"');
    expect(html).toMatch(/achievements-sheet-close[^>]*class="[^"]*h-11 w-11/);
    const src = read('src/features/wonju/components/Dialog.tsx');
    expect(src).toContain('useDialogA11y(open, onClose, panelRef)');
  });

  it('4탭 순서 고정 — 칭호 | 통산 | 시즌 | 한경기 · role=tablist/tab · aria-selected · h-11(44px)', () => {
    const html = renderToStaticMarkup(
      <ProfileAchievementsSheet open onClose={() => {}} data={lee} meta={meta} playerName="이준석" />
    );
    const tablist = html.match(/<div role="tablist"[\s\S]*?<\/div>/)?.[0] || '';
    expect(tablist).toContain('aria-label="칭호·업적 분류"');
    const labels = [...tablist.matchAll(/role="tab"[^>]*data-testid="achievements-tab-(\w+)"[^>]*>([^<]+)</g)].map((m) => m[2]);
    expect(labels).toEqual(['칭호', '통산', '시즌', '한경기']);
    expect((tablist.match(/role="tab"/g) || []).length).toBe(4);
    expect((tablist.match(/h-11 min-w-11/g) || []).length).toBe(4);
    // 활성 탭(칭호) aria-selected=true · 나머지 false
    expect(tablist).toMatch(/data-testid="achievements-tab-titles"[^>]*aria-selected="true"/);
    expect(tablist).toMatch(/data-testid="achievements-tab-career"[^>]*aria-selected="false"/);
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-labelledby="achievements-tab-titles"');
    // 탭 버튼에 transition-colors 미사용(활성→비활성 전환 중 어두운 글자 잔상 방지)
    expect(tablist).not.toContain('transition-colors');
  });

  it('칭호 탭(이준석) — 명예의 전당 투/타 2건 모두 노출 · "20인(고유 17명)" · GG · 트리플크라운 · 타이틀 22개 · 각주', () => {
    const html = renderToStaticMarkup(<TitlesTab data={lee} meta={meta} />);
    expect(html).toContain('명예의 전당');
    expect(html).toContain('20인(고유 17명)');
    expect(HOF_SUMMARY_LABEL).toBe('20인(고유 17명)');
    expect(html).toContain('data-testid="sheet-hof-entry-bat"');
    expect(html).toContain('data-testid="sheet-hof-entry-pit"');
    expect(html).toMatch(/sheet-hof-entry-bat[^>]*>[\s\S]{0,120}타자 부문[\s\S]{0,60}4위 헌액/);
    expect(html).toMatch(/sheet-hof-entry-pit[^>]*>[\s\S]{0,120}투수 부문[\s\S]{0,60}8위 헌액/);
    expect(html).toContain('골든글러브 1회');
    expect(html).toContain('data-testid="sheet-tc-card"');
    expect(html).toContain('트리플크라운');
    expect(html).toContain('22개 · 15부문');
    expect(html).toContain('data-testid="title-year-2020"');
    expect(html).toMatch(/data-testid="title-year-2020"[^>]*open/);
    expect(html).toContain('data-testid="title-year-2018"');
    expect(html).toContain('2020년');
    expect(html).toContain('data-testid="sheet-titles-footnote"');
    expect(html).toContain('2010은 북원리그만');
    expect(html).toContain('2011 토요리그 제외');
    expect(html).toContain('2014 영서 클래식·챌린저 분리');
    expect(TITLES_FOOTNOTE).toContain('골든글러브 34리그시즌');
  });

  it('칭호 탭(원영식) — 미헌액 안내 · 공식 타이틀 없음 · 각주는 항상 1줄', () => {
    const html = renderToStaticMarkup(<TitlesTab data={won} meta={meta} />);
    expect(html).toContain('명예의 전당');
    expect(html).toContain('20인(고유 17명)');
    expect(html).toContain('아직 명예의 전당에 헌액되지 않았습니다.');
    expect(html).not.toContain('data-testid="sheet-hof-entry-');
    expect(html).toContain('아직 공식 시즌 타이틀이 없습니다.');
    expect(html).toContain('data-testid="sheet-titles-footnote"');
  });

  it('통산 탭 — 통산 타격/투수/이도류/가을/철인 섹션 · 등급별 정렬(신화→전설→정예→도전) · 계열당 최고 1개 · 유쾌 토큰 포함', () => {
    const html = renderToStaticMarkup(
      <CareerTab data={decode(JOY)} meta={meta} tierFilter="all" />
    );
    expect(html).toContain('data-testid="sheet-section-bat"');
    expect(html).toContain('통산 타격');
    expect(html).toContain('통산 사구 40개+'); // 유쾌(자학) 토큰은 시트 안에서는 노출
    // 원영식 통산 탭: 통산 장외홈런(전설) → 가을 통산 홈런(전설) · 시즌/한경기 토큰은 통산 탭에 없다
    const wonHtml = renderToStaticMarkup(<CareerTab data={won} meta={meta} tierFilter="all" />);
    expect(wonHtml).toContain('통산 장외홈런 4개+');
    expect(wonHtml).toContain('가을 통산 홈런 1홈런+');
    expect(wonHtml).not.toContain('시즌 장외홈런 2개+');
    expect(wonHtml).not.toContain('한 경기 홈런 2홈런+');
    // 등급 순서 — 이준석 통산: 신화 카드가 전설 카드보다 먼저 나온다
    const leeHtml = renderToStaticMarkup(<CareerTab data={lee} meta={meta} tierFilter="all" />);
    const firstMyth = leeHtml.indexOf('data-tier="신화"');
    const firstLegend = leeHtml.indexOf('data-tier="전설"');
    expect(firstMyth).toBeGreaterThan(-1);
    expect(firstLegend).toBeGreaterThan(firstMyth);
    // 등급 필터 — 도전만 남기면 이재준 통산 카드에 '통산 볼넷 75개+'(정예)는 빠진다
    const jj = decode(JAEJOON);
    const filtered = renderToStaticMarkup(<CareerTab data={jj} meta={meta} tierFilter="도전" />);
    expect(filtered).not.toContain('data-tier="정예"');
    expect(filtered).not.toContain('data-tier="신화"');
  });

  it('시즌 탭 — 시즌 업적·연속/타이틀·연도 내림차순(2026 기본)·역대 N건·2027 미발급 가드', () => {
    const html = renderToStaticMarkup(
      <SeasonTab data={won} meta={meta} tierFilter="all" seasonYear={2026} setSeasonYear={() => {}} />
    );
    // 시즌 최고 등급 토큰 3개 + 연속 고타율
    expect(html).toContain('시즌 OPS 1.800');
    expect(html).toContain('시즌 장외홈런 2개+');
    expect(html).toContain('시즌 타율 .600');
    expect(html).toContain('연속 고타율 2년 연속 4할');
    // 역대 4건 · 2026 기본 선택 · 연도 내림차순(2026 → 2020)
    expect(html).toContain('역대 4건');
    expect(html).toContain('data-testid="sheet-season-2026"');
    expect(html).toMatch(/data-testid="sheet-season-year-2026"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/data-testid="sheet-season-year-2020"[^>]*aria-pressed="false"/);
    expect(html.indexOf('sheet-season-year-2026')).toBeLessThan(html.indexOf('sheet-season-year-2020'));
    // 2026 북원리그 시즌별 기록
    expect(html).toContain('2026 북원리그');
    expect(html).toContain('data-testid="sheet-seasonal-card"');
    expect((html.match(/data-testid="sheet-seasonal-card"/g) || []).length).toBe(3);
    // 2027 미발급 가드 안내
    expect(html).toContain('data-testid="sheet-season-guard"');
    expect(html).toContain('완료 시즌(2008~2026)');
    expect(html).toContain('2027 시즌 업적·확정 칭호는 시즌 종료 후 발급됩니다.');
  });

  it('시즌 탭 — 진행 중 시즌(live)이면 그 해(2027)를 가드 문구로 안내하고 확정 시즌을 기본 선택', () => {
    const liveMeta: BadgesV21Meta = { ...meta, seasons: { current: 2027, completedMax: 2026, live: true } };
    const html = renderToStaticMarkup(
      <SeasonTab data={won} meta={liveMeta} tierFilter="all" seasonYear={2026} setSeasonYear={() => {}} />
    );
    expect(html).toContain('2027 시즌 업적·확정 칭호는 시즌 종료 후 발급됩니다.');
    expect(html).not.toContain('sheet-season-year-2027');
    expect(html).toMatch(/data-testid="sheet-season-year-2026"[^>]*aria-pressed="true"/);
  });

  it('한경기 탭 — oneGameNotice 1줄 정확 문구 · 2026+ 특수 배지 · 유쾌 한 경기 4삼진은 시트 내부에서만', () => {
    const html = renderToStaticMarkup(<GameTab data={won} meta={meta} tierFilter="all" />);
    expect(html).toContain('data-testid="sheet-onegame-notice"');
    expect(html).toContain('한 경기 특수 배지는 2026 시즌 정규리그부터 집계됩니다.');
    expect(ONE_GAME_NOTICE_DEFAULT).toBe('한 경기 특수 배지는 2026 시즌 정규리그부터 집계됩니다.');
    expect(html).toContain('한 경기 홈런 2홈런+');
    expect(html).toContain('한 경기 타점 6타점+');
    expect((html.match(/data-testid="sheet-token-card"/g) || []).length).toBe(2);
    // 유쾌 토큰(한 경기 4삼진)은 한경기 탭에 보인다 · 히어로 Top3 에는 없다
    const joy = decode(JOY);
    const joyGame = renderToStaticMarkup(<GameTab data={joy} meta={meta} tierFilter="all" />);
    expect(joyGame).toContain('한 경기 4삼진');
    expect(joyGame).toContain('data-tier="전설"');
    expect(joy.heroTop3.map((h) => h.id)).not.toContain('o_k4_0');
    // 보유 0명(박종윤) 한경기 탭 — 빈 안내 + notice 는 그대로
    const parkHtml = renderToStaticMarkup(<GameTab data={decode(PARK)} meta={meta} tierFilter="all" />);
    expect(parkHtml).toContain('data-testid="sheet-game-empty"');
    expect(parkHtml).toContain('한 경기 특수 배지는 2026 시즌 정규리그부터 집계됩니다.');
  });

  it('시트 카드 aria-label — "통산 500안타+, 신화, 전체 7명" 형식 · 상위% tabular-nums · 12px 하한 클래스', () => {
    const park = decode(PARK);
    const html = renderToStaticMarkup(<CareerTab data={park} meta={meta} tierFilter="all" />);
    expect(html).toContain('aria-label="통산 500안타+, 신화, 전체 7명"');
    expect(html).toContain('text-caption');
    expect(html).toContain('tabular-nums');
    expect(html).toContain('상위 0.20%');
  });
});

describe('⑤ gym_leaders featuredGymLeader 필터 — 15부문 28카드 → 8부문 × 2리그 = 16타이틀', () => {
  const gym = JSON.parse(read('public/data/games/gym_leaders.json')) as GymLeadersData;

  it('실데이터 — getTotalGyms=16 · 리그별 8개 · featured 8부문만(타율·홈런·타점·도루·OPS / 방어율·다승·탈삼진)', () => {
    expect(gym.meta.totalGyms).toBe(28); // 데이터에는 SSOT 15부문 전량
    expect(gym.meta.gymDefs?.length).toBe(15);
    expect(getTotalGyms(gym)).toBe(16);
    const buk = getLeagueGyms(gym, 'bukwon');
    const yeo = getLeagueGyms(gym, 'yeongseo');
    expect(buk.length).toBe(8);
    expect(yeo.length).toBe(8);
    expect(buk.map((g) => g.statKey).sort()).toEqual(['avg', 'era7', 'hr', 'ops', 'rbi', 'sb', 'so', 'w'].sort());
    expect(yeo.map((g) => g.statKey).sort()).toEqual(['avg', 'era7', 'hr', 'ops', 'rbi', 'sb', 'so', 'w'].sort());
    // 데이터 파일 자체에는 비-featured 7부문(안타·득점·출루율·이닝·세이브·WHIP·승률)이 남아 있다
    expect(gym.leagues.bukwon.gyms.length).toBe(14);
  });

  it('선수 프로필 1·2위 배너 — 이재준은 featured 인 영서 타점왕이 뜨고, 비-featured 안타왕은 빠진다', () => {
    const status = getPlayerGymStatus(gym, JAEJOON);
    const titles = status.crowns.map((c) => `${c.leagueName} ${c.title}`);
    expect(titles).toContain('영서 타점왕');
    expect(titles).toContain('영서 도루왕'); // 공동 1위
    expect(titles).not.toContain('영서 안타왕'); // 비-featured
    expect(titles).not.toContain('영서 득점왕'); // 비-featured
    expect(status.crowns.length).toBe(2);
    const batter = filterGymStatusByRole(status, 'BATTER');
    expect(batter.crowns.map((c) => c.title)).toContain('타점왕');
    const pitcher = filterGymStatusByRole(status, 'PITCHER');
    expect(pitcher.crowns.length).toBe(0);
  });

  it('gymDefs 가 없는 구버전/합성 데이터는 기존처럼 meta.totalGyms 전체 노출(폴백)', () => {
    const legacy: GymLeadersData = {
      meta: { season: '2026', prevSeason: '2025', totalGyms: 6 },
      leagues: {
        bukwon: { ...gym.leagues.bukwon, gyms: gym.leagues.bukwon.gyms.slice(0, 14) },
        yeongseo: { ...gym.leagues.yeongseo, gyms: gym.leagues.yeongseo.gyms.slice(0, 14) }
      }
    };
    expect(getLeagueGyms(legacy, 'bukwon').length).toBe(14);
    expect(getTotalGyms(legacy)).toBe(6);
  });
});

describe('⑥ 1:1 비교 → 투타 맞대결 탭 바 — 비활성 `타자 비교` 대비 수정', () => {
  const src = read('src/features/wonju/components/CompareView.tsx');

  it('모드 탭 3개에서 transition-colors 제거 · 비활성 글자색 text-ink-2 로 통일 · aria-pressed/data-testid', () => {
    const start = src.indexOf("data-testid={t === 'BATTER' ? 'compare-tab-batter' : 'compare-tab-pitcher'}");
    const block = src.slice(start - 400, start + 1800);
    expect(block).toContain("active ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'");
    expect(block).not.toContain('transition-colors');
    expect(src).toContain("data-testid=\"compare-tab-cross\"");
    expect((src.match(/aria-pressed=\{active\}/g) || []).length).toBe(1);
    expect(src).toContain('aria-pressed={crossMode}');
  });

  it('비활성 글자색 #cbd5e1 은 다크 배경(#182235) 및 유리 배경(#202b3d)에서 WCAG AA(4.5:1) 이상', () => {
    const lum = (hex: string) => {
      const c = hex.replace('#', '');
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
      const f = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const cr = (a: string, b: string) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    expect(cr('#cbd5e1', '#182235')).toBeGreaterThan(4.5);
    expect(cr('#cbd5e1', '#202b3d')).toBeGreaterThan(4.5);
    expect(cr('#cbd5e1', '#26334a')).toBeGreaterThan(4.5);
  });
});
