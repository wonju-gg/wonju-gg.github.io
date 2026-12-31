import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// ============================================================================
// UI 감사 1차(2026-12-31) — 낮·새벽 하늘 배너 스크림 · ProfileView 탭 lazy 분할 · preconnect · 번들 예산
//   ① SkyBackdrop banner 텍스트 보호 스크림(bright/sunset/compact) + 4뷰 인라인 그라데이션 → CSS 토큰 클래스 1개
//   ② ProfileView 스카우팅·시즌 기록 탭 React.lazy 분할 + Suspense + intent/idle 프리페치(스크롤 규칙 보존)
//   ③ index.html jsdelivr preconnect 확인( Pretendard 자체 호스팅 금지 )
//   ④ scripts/check_bundle_budget.mjs + npm run check:bundle(index ≤190 · ProfileView ≤64 · 홈 ≤700 KB gz)
// ============================================================================

const read = (p: string) => readFileSync(p, 'utf8');
const sky = read('src/features/wonju/components/SkyBackdrop.tsx');
const css = read('src/style.css');
const view = read('src/features/wonju/components/ProfileView.tsx');
const tabBar = read('src/features/wonju/components/profile/ProfileTabBar.tsx');
const scout = read('src/features/wonju/components/profile/ProfileScoutTab.tsx');
const recordsTab = read('src/features/wonju/components/profile/ProfileRecordsTab.tsx');
const html = read('index.html');
const budget = read('scripts/check_bundle_budget.mjs');

describe('① 하늘 배너 텍스트 보호 스크림 — 낮·새벽 실측 2.50~2.65:1 → AA 4.5:1 이상', () => {
  it('Style.css 토큰 — banner day·dawn 0.62→0.46(32%)→0.18(62%)→0(86%) · sunset 0.40→0.24→0.08→0', () => {
    expect(css).toContain('--sky-text-scrim-banner-bright: rgba(8, 20, 38, 0.62) 0%, rgba(8, 20, 38, 0.46) 32%');
    expect(css).toContain('rgba(8, 20, 38, 0.18) 62%, rgba(8, 20, 38, 0) 86%');
    expect(css).toContain('--sky-text-scrim-banner-sunset: rgba(8, 20, 38, 0.4) 0%, rgba(8, 20, 38, 0.24) 32%');
    expect(css).toContain('rgba(8, 20, 38, 0.08) 62%, rgba(8, 20, 38, 0) 86%');
    // 짧은 배너(PageHero·일정)용 compact — 하단 바닥값으로 부제 ink-2 까지 AA
    expect(css).toContain('--sky-text-scrim-banner-compact-bright:');
    expect(css).toContain('--sky-text-scrim-banner-compact-sunset:');
    // 위 클래스들 — backdrop-filter 없음 · pointer-events: none
    for (const cls of ['.sky-banner-text-scrim', '.sky-hero-text-scrim']) {
      const idx = css.indexOf(cls);
      expect(idx).toBeGreaterThan(-1);
    }
    expect(css).toContain('pointer-events: none');
    expect(css.slice(css.indexOf('--sky-text-scrim-banner-bright'), css.indexOf('.compare-sky-card'))).not.toContain('backdrop-filter');
  });

  it('SkyBackdrop — banner + 낮/새벽·노을에만 sky-banner-scrim 렌더(밤 없음) · compact prop 지원', () => {
    expect(sky).toContain('data-testid="sky-banner-scrim"');
    expect(sky).toContain('const isBanner = variant === \'banner\';');
    expect(sky).toContain('{isBanner && !isNight && (');
    expect(sky).toContain('data-sky-scrim={isBrightSky ? \'bright\' : \'sunset\'}');
    expect(sky).toContain('sky-banner-text-scrim${compact ? \' sky-banner-text-scrim-compact\' : \'\'}');
    expect(sky).toContain('compact?: boolean;');
    // 기존 헤더 스크림·밤 opacity·빗줄기는 그대로
    expect(sky).toContain('data-testid="sky-top-scrim"');
    expect(sky).toContain("isNight ? 'opacity-95' : 'opacity-85'");
  });

  it('skyScrimTone — day·dawn=bright · sunset=sunset · night=night', async () => {
    const mod = await import('../skyAtmosphere');
    expect(mod.skyScrimTone('day')).toBe('bright');
    expect(mod.skyScrimTone('dawn')).toBe('bright');
    expect(mod.skyScrimTone('sunset')).toBe('sunset');
    expect(mod.skyScrimTone('night')).toBe('night');
  });

  it('기록실·골든글러브·1:1 비교·프로필 — 인라인 그라데이션 4벌 → sky-hero-text-scrim 클래스 1개 + 톤 속성', () => {
    const views: Array<[string, string, string]> = [
      ['src/features/wonju/components/RecordsView.tsx', 'records-sky-scrim', 'skyScrimTone(sky.phase)'],
      ['src/features/wonju/components/GoldGloveView.tsx', 'gg-sky-scrim', 'skyScrimTone(sky.phase)'],
      ['src/features/wonju/components/CompareView.tsx', 'compare-sky-scrim', 'skyScrimTone(sky.phase)'],
      ['src/features/wonju/components/ProfileView.tsx', 'profile-sky-scrim', 'skyScrimTone(sky.phase)']
    ];
    for (const [file, testid, tone] of views) {
      const src = read(file);
      expect(src).toContain(`data-testid="${testid}"`);
      expect(src).toContain(`data-sky-scrim={${tone}}`);
      expect(src).toContain('className="sky-hero-text-scrim"');
      // 옛 인라인 스크림 값 제거
      expect(src).not.toContain("'linear-gradient(180deg, rgba(11,17,32,0.34) 0%, rgba(11,17,32,0.2) 42%, rgba(11,17,32,0) 72%)'");
      // 기존 import 줄은 그대로(다른 테스트 가드)
      expect(src).toContain("import { skyScrimTone");
    }
    expect(css).toContain('--sky-text-scrim-hero-bright: rgba(8, 20, 38, 0.42) 0%, rgba(8, 20, 38, 0.26) 42%');
    expect(css).toContain('--sky-text-scrim-hero-sunset: rgba(8, 20, 38, 0.3) 0%, rgba(8, 20, 38, 0.18) 42%');
    // 밤은 기존 값 유지(밤 하늘 죽지 않게)
    expect(css).toContain('--sky-text-scrim-hero-night: rgba(11, 17, 32, 0.34) 0%, rgba(11, 17, 32, 0.2) 42%');
  });

  it('짧은 배너(PageHero·일정)는 compact 스크림 — 부제 ink-2 까지 AA', () => {
    const chrome = read('src/features/wonju/components/Chrome.tsx');
    const schedule = read('src/features/wonju/components/ScheduleView.tsx');
    expect(chrome).toContain('<SkyBackdrop phase={heroSky.phase} raining={heroSky.raining} variant="banner" compact />');
    expect(schedule).toContain('<SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" compact />');
    // 긴 하늘 패널(기록실·골든글러브·비교·프로필)은 기존 banner 그대로(테스트 가드 유지)
    expect(read('src/features/wonju/components/RecordsView.tsx')).toContain('<SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" />');
    expect(read('src/features/wonju/components/GoldGloveView.tsx')).toContain('<SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" />');
    expect(read('src/features/wonju/components/CompareView.tsx')).toContain('<SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" />');
    expect(view).toContain('<SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" />');
  });
});

describe('② ProfileView 탭 lazy 분할 — 요약 탭 첫 진입 경량화 · 탭 전환 깜빡임 0 · 스크롤 규칙 보존', () => {
  it('스카우팅·시즌 기록 탭을 React.lazy + Suspense 로 분리한다', () => {
    expect(view).toContain("import { lazy, startTransition, Suspense, useEffect, useMemo, useRef, useState } from 'react';");
    expect(view).toContain("const loadScoutTab = () => import('./profile/ProfileScoutTab');");
    expect(view).toContain("const loadRecordsTab = () => import('./profile/ProfileRecordsTab');");
    expect(view).toContain('const ProfileScoutTab = lazy(loadScoutTab);');
    expect(view).toContain('const ProfileRecordsTab = lazy(loadRecordsTab);');
    // Suspense 경계는 탭 분기 바깥 하나 — 탭 전환(startTransition) 중 직전 화면을 유지해 스켈레톤 깜빡임 0
    expect(view.match(/<Suspense fallback=\{<ProfileTabFallback \/>\}>/g)?.length).toBe(1);
    const suspIdx = view.indexOf('<Suspense fallback={<ProfileTabFallback />}>');
    expect(suspIdx).toBeGreaterThan(-1);
    expect(suspIdx).toBeLessThan(view.indexOf("{profileTab === 'summary' && ("));
    expect(view.lastIndexOf('</Suspense>')).toBeGreaterThan(view.indexOf('<ProfileRecordsTab'));
    expect(view).toMatch(/\{profileTab === 'scout' && \(\s*<ProfileScoutTab/);
    expect(view).toMatch(/\{profileTab === 'records' && \(\s*<ProfileRecordsTab/);
    expect(view).toContain('data-testid="profile-tab-loading"');
  });

  it('ProfileView 첫 청크에서 스카우팅·기록 전용 무거운 컴포넌트를 정적 import 하지 않는다', () => {
    for (const heavy of [
      "from './ProfileMathLabCard'",
      "from './SprayChartCard'",
      "from './profile/ProfileSeasonTable'",
      "from './profile/ProfileMilestonesCard'",
      "from './profile/ProfileEligibilityCard'",
      "from './profile/ProfileMlInsightsSection'"
    ]) {
      expect(view).not.toContain(heavy);
    }
    // 전용 청크 파일에만 있다
    expect(scout).toContain("import { SprayChartCard } from '../SprayChartCard';");
    expect(scout).toContain("import { ProfileMathLabCard } from '../ProfileMathLabCard';");
    expect(scout).toContain("import { ProfileMlInsightsSection } from './ProfileMlInsightsSection';");
    expect(recordsTab).toContain("import { ProfileSeasonTable } from './ProfileSeasonTable';");
    expect(recordsTab).toContain("import { ProfileMilestonesCard } from './ProfileMilestonesCard';");
    expect(recordsTab).toContain("import { ProfileEligibilityCard } from './ProfileEligibilityCard';");
  });

  it('탭 전환 깜빡임 방지 — 탭 버튼 intent 프리페치 + 유휴 시간 예열 · 직전 탭 높이 유지 그대로', () => {
    expect(tabBar).toContain("onPrefetchTab?: (tab: 'summary' | 'scout' | 'records') => void;");
    expect(tabBar).toContain('onPointerDown={() => onPrefetchTab?.(id)}');
    expect(tabBar).toContain('onMouseEnter={() => onPrefetchTab?.(id)}');
    expect(tabBar).toContain('onTouchStart={() => onPrefetchTab?.(id)}');
    expect(view).toContain('onPrefetchTab={prefetchProfileTab}');
    expect(view).toContain('requestIdleCallback(warm, { timeout: 3000 })');
    expect(view).toContain('const prefetchProfileTab = (tab:');
    expect(view).toContain('startTransition(() => setProfileTab(id));');
    // 기존 스크롤 위치 유지 규칙 보존
    expect(view).toContain('const [heldContentHeight, setHeldContentHeight] = useState(0);');
    expect(view).toContain('resolveProfileScroll({');
    expect(view).toContain("behavior: 'instant' as ScrollBehavior");
    expect(view).toContain('setHeldContentHeight(Math.round(wrap.getBoundingClientRect().height))');
  });
});

describe('③ index.html — jsdelivr preconnect 확인 (Pretendard 자체 호스팅 금지)', () => {
  it('preconnect 가 Pretendard 스타일시트보다 먼저 있다', () => {
    const pre = html.indexOf('<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin />');
    const sheet = html.indexOf('cdn.jsdelivr.net/gh/orioncactus/pretendard');
    expect(pre).toBeGreaterThan(-1);
    expect(sheet).toBeGreaterThan(pre);
  });
  it('자체 호스팅 폰트 파일(woff2)을 public 에 두지 않는다', () => {
    expect(html).not.toContain('/fonts/pretendard');
  });
});

describe('④ 번들 예산 스크립트 — index ≤190 · ProfileView ≤64 · 홈 첫 진입 ≤700 KB gz', () => {
  it('check_bundle_budget.mjs 가 예산과 측정 항목을 갖는다', () => {
    expect(budget).toContain('indexEntryKb: 190');
    expect(budget).toContain('profileViewKb: 64');
    expect(budget).toContain('homeFirstEntryKb: 700');
    expect(budget).toContain("zlib.gzipSync(buf, { level: 9 })");
    expect(budget).toContain('ProfileView-');
    expect(budget).toContain('LeaderboardView-');
    expect(budget).toContain('process.exit(report.failed === 0 ? 0 : 1)');
  });
  it('package.json 에 체크가 연결돼 있다 (워크플로 단계는 workflows 권한 필요 — 스크립트·npm 스크립트만)', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts['check:bundle']).toBe('node scripts/check_bundle_budget.mjs');
  });
});
