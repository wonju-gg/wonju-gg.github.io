import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// ============================================================================
// 골든글러브 — 메인·프로필·기록실·1:1 비교와 같은 시간대별 태장3구장 배경(SkyBackdrop) 통일 (2026-12-31)
//   · 프로필·기록실과 같은 rounded-2xl overflow-hidden 안쪽 클리핑 패널 + 상단 가독성 스크림 + sky-header-text-shadow
//   · 기존 시상식 정적 그라데이션 히어로(나이트 스타디움 · 앰버 글로우) 제거
//   · 리그·시즌·모드·보기 방식 전환에도 배경이 사라지지 않게 분기 바깥(루트)에 한 번만 배치
//   · overflow-hidden 은 배경 패널에만 · backdrop-filter(blur) 없음 — 드롭다운·툴팁 비잘림 / stacking context 충돌 방지
// ============================================================================

const read = (p: string) => readFileSync(p, 'utf8');
const gg = read('src/features/wonju/components/GoldGloveView.tsx');

describe('골든글러브 — 시간대별 태장3구장 하늘 배경', () => {
  it('useSkyAtmosphere + SkyBackdrop(variant="banner") 를 쓰고 기존 정적 시상식 그라데이션 히어로는 쓰지 않는다', () => {
    expect(gg).toContain("import SkyBackdrop from './SkyBackdrop'");
    expect(gg).toContain("import { useSkyAtmosphere } from '../skyAtmosphere'");
    expect(gg).toContain('useSkyAtmosphere()');
    expect(gg).toContain('<SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" />');
    // 배경은 화면에 딱 한 번만 깔린다
    expect(gg.match(/<SkyBackdrop\b/g)?.length).toBe(1);
    expect(gg.match(/useSkyAtmosphere\(\)/g)?.length).toBe(1);
    // 기존 정적 시상식 히어로 장식 제거
    expect(gg).not.toContain('radial-gradient(115%_95%');
    expect(gg).not.toContain('bg-amber-300/10 blur-3xl');
    expect(gg).not.toContain('border-b border-amber-300/20');
  });

  it('루트(relative isolate)에 배경을 한 번만 깔아 리그·시즌·모드·보기 전환에도 유지된다', () => {
    expect(gg).toContain('data-testid="gg-sky-root"');
    expect(gg).toContain("data-sky-phase={sky?.phase ?? ''}");
    const rootIdx = gg.indexOf('data-testid="gg-sky-root"');
    const backdropIdx = gg.indexOf('data-testid="gg-sky-backdrop"');
    const skeletonIdx = gg.indexOf('{!data && !error && <GoldGloveSkeleton');
    const dataBranchIdx = gg.indexOf('{data && league && meta && (');
    const leagueTabIdx = gg.indexOf('data-testid={`gg-league-${tab.id}`}');
    const modeIdx = gg.indexOf('data-testid="gg-mode-history"');
    const seasonSelectIdx = gg.indexOf('testId="gg-season-select"');
    expect(rootIdx).toBeGreaterThan(0);
    expect(backdropIdx).toBeGreaterThan(rootIdx);
    // 배경은 데이터·리그·시즌·모드 분기보다 위(바깥)에 있다 — 전환해도 다시 마운트되지 않는다
    expect(backdropIdx).toBeLessThan(skeletonIdx);
    expect(backdropIdx).toBeLessThan(dataBranchIdx);
    expect(backdropIdx).toBeLessThan(leagueTabIdx);
    expect(backdropIdx).toBeLessThan(modeIdx);
    expect(backdropIdx).toBeLessThan(seasonSelectIdx);
  });

  it('배경 패널은 콘텐츠 폭에 맞춘 rounded-2xl overflow-hidden 안쪽 클리핑 + 상단 스크림', () => {
    expect(gg).toMatch(
      /gg-sky-backdrop"[\s\S]{0,200}absolute inset-x-0 top-0 -z-10 mx-auto w-full max-w-\[1500px\] px-3 sm:px-4/
    );
    expect(gg).toMatch(/overflow-hidden rounded-2xl/);
    expect(gg).toContain('data-testid="gg-sky-scrim"');
    // 루트에는 overflow-hidden 을 걸지 않는다 (배경 패널에만)
    const rootTag = gg.slice(gg.indexOf('data-testid="gg-sky-root"') - 60, gg.indexOf('data-testid="gg-sky-root"'));
    expect(rootTag).toContain('className="relative isolate"');
    expect(rootTag).not.toContain('overflow-hidden');
    expect(gg).not.toMatch(/relative isolate overflow-hidden/);
  });

  it('backdrop-filter blur 없음 · 배경 패널은 aria-hidden · pointer-events-none', () => {
    const start = gg.indexOf('data-testid="gg-sky-backdrop"') - 120;
    const end = gg.indexOf('data-testid="gg-sky-scrim"') + 400;
    const panel = gg.slice(start, end);
    expect(panel).not.toContain('backdrop-blur');
    expect(panel).not.toContain('backdrop-filter');
    expect(gg).toMatch(/aria-hidden="true"[\s\S]{0,80}gg-sky-backdrop/);
    expect(gg).toMatch(/gg-sky-backdrop"[\s\S]{0,160}pointer-events-none/);
  });

  it('히어로는 sky-header-text-shadow 로 하늘 위 대비를 보강하고 기존 내용(제목·자체 산정 배지·리그 배지)은 유지된다', () => {
    expect(gg).toContain('<section className="relative sky-header-text-shadow">');
    expect(gg).toMatch(/sky-header-text-shadow"[\s\S]{0,600}WONJU\.GG · GOLDEN GLOVE AWARDS/);
    expect(gg).toContain('data-testid="gg-self-assessed-badge"');
    expect(gg).toContain('🏆 {leagueName} {division}');
    expect(gg).toContain('{heroTitle}');
    // 히어로 섹션에는 overflow-hidden 을 걸지 않는다
    expect(gg).not.toContain('relative overflow-hidden border-b border-amber-300/20');
  });

  it('골든글러브 본체(리그 탭·모드·연도 드롭다운·그라운드/표·연도별 기록·하단 각주)는 유지된다', () => {
    expect(gg).toContain('data-testid={`gg-league-${tab.id}`}');
    expect(gg).toContain('data-testid="gg-mode-season"');
    expect(gg).toContain('data-testid="gg-mode-history"');
    expect(gg).toContain('testId="gg-season-select"');
    expect(gg).toContain('data-testid="gg-view-ground"');
    expect(gg).toContain('data-testid="gg-view-table"');
    expect(gg).toContain('<GoldGloveField');
    expect(gg).toContain('data-testid="gg-winner-list"');
    expect(gg).toContain('자체 산정 · 협회 공식 시상 아님');
  });
});
