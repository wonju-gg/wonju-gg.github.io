import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCompareScopeLabel, leagueFamilyTags } from '../compareBasis';

describe('compareBasis — 1:1 비교 합산 라벨', () => {
  it('선택 기간에 기록이 2건 이상(북원+영서)이면 합산 라벨을 명시한다', () => {
    const recs = [
      { year: 2026, league: '2026 북원리그' },
      { year: 2026, league: '2026 영서리그' }
    ];
    expect(buildCompareScopeLabel({ comparePeriod: '2026', recsA: recs, recsB: [] })).toBe(
      '정규리그 2026 · 북원+영서 합산 · 몰수 제외 · 포스트시즌 별도'
    );
  });

  it('단일 리그 선수만 비교하면 기존 문구를 그대로 둔다', () => {
    const recs = [{ year: 2026, league: '2026 북원리그' }];
    expect(buildCompareScopeLabel({ comparePeriod: '2026', recsA: recs, recsB: recs })).toBe(
      '정규리그 2026 · 몰수 제외 · 포스트시즌 별도'
    );
  });

  it('A·B 중 한 명만 이중 등록이어도 합산 라벨을 보여 준다', () => {
    const a = [
      { year: 2026, league: '2026 영서리그' },
      { year: 2026, league: '2026 북원리그' }
    ];
    const b = [{ year: 2026, league: '2026 북원리그' }];
    expect(buildCompareScopeLabel({ comparePeriod: '2026', recsA: a, recsB: b })).toContain('북원+영서 합산');
  });

  it('토요리그가 섞이면 북원·영서·토요 순서로 합친다', () => {
    expect(leagueFamilyTags([{ league: '토요리그' }, { league: '영서리그' }, { league: '북원리그' }])).toEqual([
      '북원',
      '영서',
      '토요'
    ]);
  });

  it('통산(ALL)은 2008~2026 19시즌 연속 기준 — 2010 제외 문구 없음', () => {
    const recs = [
      { year: 2025, league: '2025 북원리그' },
      { year: 2026, league: '2026 북원리그' }
    ];
    expect(buildCompareScopeLabel({ comparePeriod: 'ALL', seasonSpanLabel: '2008~2026', recsA: recs, recsB: recs })).toBe(
      '정규리그 2008~2026 · 몰수 제외 · 포스트시즌 별도'
    );
  });

  it('기록이 없거나 아직 로드되지 않았으면 기존 문구', () => {
    expect(buildCompareScopeLabel({ comparePeriod: '2026' })).toBe('정규리그 2026 · 몰수 제외 · 포스트시즌 별도');
    expect(buildCompareScopeLabel({ comparePeriod: '2026', recsA: null, recsB: undefined })).toBe(
      '정규리그 2026 · 몰수 제외 · 포스트시즌 별도'
    );
  });

  it('소스 가드 — CompareView 는 각주(OfficialBasisNote)를 렌더하지 않고, useWonjuPage 는 recs 를 돌려준다', () => {
    const view = readFileSync('src/features/wonju/components/CompareView.tsx', 'utf8');
    expect(view).not.toContain('정규리그 ${comparePeriod} · 몰수 제외 · 포스트시즌 별도');
    expect(view).not.toContain('OfficialBasisNote');
    expect(view).not.toContain('compareScope');
    const hook = readFileSync('src/features/wonju/useWonjuPage.ts', 'utf8');
    expect(hook).toContain('return { player: p, stats, tier, totalPower, recs, team:');
  });
});

describe('알짜 4건 UI 소스 가드', () => {
  it('헤더 래퍼에서 overflow-hidden 을 빼고 SkyBackdrop 자체에만 둔다', () => {
    const chrome = readFileSync('src/features/wonju/components/Chrome.tsx', 'utf8');
    expect(chrome).toContain("className={showSky ? 'relative z-[60] isolate sky-header-text-shadow' : undefined}");
    expect(chrome).not.toContain("'relative isolate sky-header-text-shadow'");
    expect(chrome).not.toContain("'relative isolate overflow-hidden sky-header-text-shadow'");
    const sky = readFileSync('src/features/wonju/components/SkyBackdrop.tsx', 'utf8');
    expect(sky).toContain('absolute inset-0 -z-10 overflow-hidden bg-canvas');
  });

  it('팀전력 비교표 모바일 패딩 미세 조정 · 스크롤 가능 시 미세 페이드 힌트', () => {
    const team = readFileSync('src/features/wonju/components/TeamView.tsx', 'utf8');
    expect(team).toContain('py-2 px-0.5 sm:px-2 text-right');
    expect(team).toContain('py-2.5 px-0.5 sm:px-2 text-right');
    expect(team).toContain('data-testid="team-table-scroll-hint"');
    expect(team).toContain('pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-card');
  });
});
