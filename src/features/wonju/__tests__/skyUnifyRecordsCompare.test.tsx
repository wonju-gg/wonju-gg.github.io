import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// ============================================================================
// 기록실 · 1:1 비교 — 메인·프로필과 같은 시간대별 태장3구장 배경(SkyBackdrop) 통일 (2026-12-31)
//   · 프로필과 같은 rounded-2xl overflow-hidden 안쪽 클리핑 패널 + 상단 가독성 스크림 + sky-header-text-shadow
//   · 기록실: 정적 일러스트(hero-banner) 제거 · 보드/명예의 전당 서브탭 전환에도 같은 배경 유지
//   · 1:1 비교: overflow-hidden 은 배경 패널에만 (선수 검색 드롭다운이 잘리지 않도록)
// ============================================================================

const read = (p: string) => readFileSync(p, 'utf8');
const records = read('src/features/wonju/components/RecordsView.tsx');
const compare = read('src/features/wonju/components/CompareView.tsx');
const css = read('src/style.css');

describe('기록실 — 시간대별 태장3구장 하늘 배경', () => {
  it('useSkyAtmosphere + SkyBackdrop(variant="banner") 를 쓰고 정적 hero-banner 일러스트는 쓰지 않는다', () => {
    expect(records).toContain("import SkyBackdrop from './SkyBackdrop'");
    expect(records).toContain('useSkyAtmosphere()');
    expect(records).toContain('<SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" />');
    expect(records).not.toContain('hero-banner');
    expect(records).not.toContain('PageHero');
  });

  it('루트(relative isolate)에 배경을 한 번만 깔아 보드·명예의 전당 서브탭 전환에도 유지된다', () => {
    expect(records).toContain('data-testid="records-sky-root"');
    expect(records).toContain('data-sky-phase={sky?.phase ?? \'\'}');
    const rootIdx = records.indexOf('data-testid="records-sky-root"');
    const backdropIdx = records.indexOf('data-testid="records-sky-backdrop"');
    const tabIdx = records.indexOf("recordsTab === 'hof'");
    expect(rootIdx).toBeGreaterThan(0);
    expect(backdropIdx).toBeGreaterThan(rootIdx);
    // 배경은 서브탭 분기(recordsTab === 'hof') 바깥(위)에 있다
    expect(backdropIdx).toBeLessThan(tabIdx);
  });

  it('배경 패널은 콘텐츠 폭에 맞춘 rounded-2xl overflow-hidden 안쪽 클리핑 + 상단 스크림', () => {
    expect(records).toMatch(
      /records-sky-backdrop"[\s\S]{0,220}absolute inset-x-0 top-0 -z-10 mx-auto w-full max-w-\[1500px\] px-3 sm:px-4/
    );
    expect(records).toMatch(/overflow-hidden rounded-2xl/);
    expect(records).toContain('data-testid="records-sky-scrim"');
    // 루트·main 에는 overflow-hidden 을 걸지 않는다 (배경 패널에만)
    const rootTag = records.slice(records.indexOf('<div\n      className="relative isolate"'), records.indexOf('data-testid="records-sky-root"'));
    expect(rootTag).not.toContain('overflow-hidden');
  });

  it('히어로 제목은 sky-header-text-shadow 로 하늘 위 대비를 보강한다', () => {
    expect(records).toMatch(/<section className="relative sky-header-text-shadow">[\s\S]{0,400}역대 기록실/);
  });
});

describe('1:1 비교 — 시간대별 태장3구장 하늘 배경', () => {
  it('useSkyAtmosphere + SkyBackdrop(variant="banner") 배경 패널이 루트 첫 자식으로 있다', () => {
    expect(compare).toContain("import SkyBackdrop from './SkyBackdrop'");
    expect(compare).toContain('useSkyAtmosphere()');
    expect(compare).toContain('<SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" />');
    expect(compare).toContain('data-testid="compare-sky-root"');
    expect(compare).toContain('data-sky-phase={sky?.phase ?? \'\'}');
    expect(compare).toMatch(/compare-sky-backdrop"[\s\S]{0,160}absolute inset-x-0 top-0 -z-10 overflow-hidden rounded-2xl/);
    expect(compare).toContain('data-testid="compare-sky-scrim"');
  });

  it('overflow-hidden 은 배경 패널에만 — 루트·콘텐츠 래퍼는 overflow-hidden 이 아니다 (검색 드롭다운 비잘림)', () => {
    expect(compare).toContain('className="relative isolate"');
    // 루트 래퍼(relative isolate)에는 overflow-hidden 이 없다
    expect(compare).not.toMatch(/relative isolate overflow-hidden/);
    // 선수 A/B 검색은 그대로 PlayerSearchSelect — 배경 패널 바깥(형제)에 렌더된다
    expect(compare).toContain('<PlayerSearchSelect');
    // 배경 패널은 aria-hidden · pointer-events-none
    expect(compare).toMatch(/aria-hidden="true"[\s\S]{0,120}compare-sky-backdrop/);
  });

  it('VS 헤더·상단 카드는 하늘 위 반투명 유리 질감(compare-sky-glass), VS 헤더만 골드 테두리 + 글자 그림자', () => {
    expect(css).toContain('.compare-sky-glass');
    expect(css).toContain('.compare-sky-card');
    expect(compare).toContain('compare-sky-card sky-header-text-shadow');
    expect(compare).toContain('skyCard={Boolean(sky)}');
    expect(compare.match(/compare-sky-glass/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    // 하늘이 없을 때(테스트·초기 렌더)는 기존 bg-card 그대로
    expect(compare).toContain("'bg-card'");
  });

  it('비교 기능 본체(대칭 행 구조·판정 패널)는 유지된다', () => {
    expect(compare).toContain('data-testid={`compare-vs-side-${align}`}');
    expect(compare).toContain('data-testid="compare-vs-format"');
    expect(compare).toContain('<BayesianSameRolePanel');
  });
});
