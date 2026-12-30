import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultSortFor, sortStateFromUrl } from '../useWonjuPage';
import { StatTh } from '../components/Shared';

// ── 2026-12-31 랭킹 정렬 수정 회귀 가드 ───────────────────────────────────────
//   1) 타자 랭킹 첫 진입 기본 정렬 = 타율(avg) 높은 순 / 투수 기본은 ERA(eraSafe) 낮은 순 유지
//   2) 정렬 헤더: 활성 1열만 골드, 비활성은 투명 · 색 페이드(transition-colors) 제거
//      → 탭 직후 이전 활성 열과 새 활성 열이 동시에 골드로 보이던 버그 방지
//   3) 상단 보조 버튼 문구가 현재 정렬 상태와 모순되지 않게 \"점수순으로 보기\" / \"타율순으로 보기\"

const read = (rel: string) => readFileSync(rel, 'utf8');

describe('랭킹 기본 정렬 — 타자 타율 높은 순', () => {
  it('타자 기본 정렬은 avg 내림차순, 투수 기본 정렬은 eraSafe 오름차순 그대로다', () => {
    expect(defaultSortFor('BATTER')).toEqual({ key: 'avg', dir: 'desc' });
    expect(defaultSortFor('PITCHER')).toEqual({ key: 'eraSafe', dir: 'asc' });
  });

  it('?sort= 가 없으면 포지션 기본 정렬을 쓰고, 있으면 URL 우선이다', () => {
    // 첫 진입(파라미터 없음) — 타자 타율 높은 순
    expect(sortStateFromUrl({ sort: null, dir: null, pos: null })).toEqual({ key: 'avg', dir: 'desc' });
    // 투수 첫 진입 — ERA 낮은 순
    expect(sortStateFromUrl({ sort: null, dir: null, pos: 'PITCHER' })).toEqual({ key: 'eraSafe', dir: 'asc' });
    // URL 우선 — ?sort=ops → OPS 높은 순 (기본 방향)
    expect(sortStateFromUrl({ sort: 'ops', dir: null, pos: null })).toEqual({ key: 'ops', dir: 'desc' });
    // ?sort=eraSafe (투수) → 낮은 순 기본 방향
    expect(sortStateFromUrl({ sort: 'eraSafe', dir: null, pos: 'PITCHER' })).toEqual({ key: 'eraSafe', dir: 'asc' });
    // ?sort=avg&dir=asc → URL 방향 우선
    expect(sortStateFromUrl({ sort: 'avg', dir: 'asc', pos: null })).toEqual({ key: 'avg', dir: 'asc' });
    // ?dir=asc 만 있는 링크(기본 지표 방향만 뒤집음) → 기본 지표(avg)에 방향 적용
    expect(sortStateFromUrl({ sort: null, dir: 'asc', pos: null })).toEqual({ key: 'avg', dir: 'asc' });
  });
});

describe('정렬 헤더 색상 — 활성 1열만 골드 · 색 페이드 없음', () => {
  const renderTh = (sortKey: string, activeKey: string) =>
    renderToStaticMarkup(
      createElement(StatTh, {
        label: sortKey,
        tip: '설명',
        sortKey,
        sortConfig: { key: activeKey, dir: 'desc' },
        onSort: () => {}
      })
    );

  it('활성 헤더만 bg-gold/10 + 골드 밑줄, 비활성 헤더는 bg-transparent 다', () => {
    const active = renderTh('avg', 'avg');
    const inactive = renderTh('ops', 'avg');
    expect(active).toContain('bg-gold/10');
    expect(active).toContain('shadow-[inset_0_-2px_0_0_#e5b84b]');
    expect(active).toContain('aria-sort="descending"');
    expect(inactive).not.toContain('bg-gold/10');
    expect(inactive).toContain('bg-transparent');
    expect(inactive).toContain('aria-sort="none"');
  });

  it('정렬 헤더에 transition-colors · hover:bg · focus:bg · active:bg 잔여 클래스가 없다', () => {
    const active = renderTh('avg', 'avg');
    const inactive = renderTh('ops', 'avg');
    for (const html of [active, inactive]) {
      // <th> 여는 태그만 검사 (내부 HelpTip 버튼의 transition-colors 는 무관)
      const thTag = html.slice(0, html.indexOf('>') + 1);
      expect(thTag).not.toContain('transition-colors');
      expect(thTag).not.toMatch(/hover:bg-|focus:bg-|active:bg-/);
      expect(thTag).not.toMatch(/focus:(?!visible:)/);
    }
  });

  /** 주석 줄을 뺀 소스 — 주석 속 "transition-colors 없음" 같은 설명 문구는 검사 대상에서 제외 */
  const stripCommentLines = (src: string) =>
    src
      .split('\n')
      .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*'))
      .join('\n');

  it('StatTh · MobileStatTh 소스: 활성/비활성 분기는 하나뿐이고 transition-colors 없는 정적 클래스다', () => {
    const shared = read('src/features/wonju/components/Shared.tsx');
    const view = read('src/features/wonju/components/LeaderboardView.tsx');

    // StatTh 의 th className — transition-colors 제거 · focus-visible 기반
    const statThStart = shared.indexOf('export function StatTh(');
    const statThEnd = shared.indexOf('export function GlossaryModal(');
    const statThSrc = stripCommentLines(shared.slice(statThStart, statThEnd));
    expect(statThSrc).toContain('isActive ?');
    expect(statThSrc).not.toContain('transition-colors');
    expect(statThSrc).toContain('focus-visible:outline');
    expect(statThSrc).toContain("isActive ? 'text-white bg-gold/10 shadow-[inset_0_-2px_0_0_#e5b84b]' : 'text-slate-300 bg-transparent'");

    // MobileStatTh 의 th className — 같은 규칙
    const mobStart = view.indexOf('function MobileStatTh(');
    const mobEnd = view.indexOf('function LeaderboardView(');
    const mobSrc = stripCommentLines(view.slice(mobStart, mobEnd));
    expect(mobSrc).toContain('isActive ?');
    expect(mobSrc).not.toContain('transition-colors');
    expect(mobSrc).toContain('focus-visible:outline');
    expect(mobSrc).toContain("isActive ? 'text-white bg-gold/10 shadow-[inset_0_-2px_0_0_#e5b84b]' : 'text-slate-300 bg-transparent'");
  });
});

describe('상단 정렬 안내 · 보조 버튼 문구 일관성', () => {
  const view = read('src/features/wonju/components/LeaderboardView.tsx');

  it('상태처럼 읽히던 \"W-Score 순 정렬\" 문구를 동작 버튼 \"점수순으로 보기\" / \"타율순으로 보기\" 로 정리했다', () => {
    expect(view).not.toContain('W-Score 순 정렬');
    expect(view).toContain('점수순으로 보기');
    expect(view).toContain('타율순으로 보기');
    expect(view).toContain("positionTab === 'PITCHER' ? 'ERA순으로 보기' : '타율순으로 보기'");
  });

  it('정렬 배지는 현재 정렬 지표와 방향을 그대로 보여준다', () => {
    expect(view).toContain('data-testid="sort-indicator"');
    expect(view).toContain('정렬: {sortLabelFor(sortConfig.key, positionTab, eraBasis)}');
  });
});
