import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CompareVsHeader } from '../components/CompareView';

// ── 1:1 비교 매치업 헤더 카드 좌우 대칭 정렬 회귀 가드 ──────────────────────
//   · 한쪽에만 투타(hand) 칩이 있어도 좌·우 이름/등번호/종합 줄 구조(고정 높이 행)가 같다
//   · 투타 데이터를 지어내지 않는다 (hand_raw null 인 선수에 가짜 칩 없음)
//   · 가운데 "타자 대결 · 7이닝" 이 "· 7이닝" 으로 꺾이지 않는다 (모바일 2줄은 가운뎃점 없이)

const mkBundle = (over: { id: string; name: string; backNumber: number | null; team: string; totalPower: number; tier?: string }) => ({
  player: { id: over.id, name: over.name, backNumber: over.backNumber },
  tier: over.tier || 'A',
  totalPower: over.totalPower,
  team: over.team
});

const A = mkBundle({ id: 'a1', name: '원영식', backNumber: 17, team: 'WOLVES', totalPower: 511, tier: 'S' });
const B = mkBundle({ id: 'b1', name: '김성민', backNumber: 18, team: '명성 야구단', totalPower: 527, tier: 'A' });

function renderHeader(opts: { type?: 'BATTER' | 'PITCHER'; handA?: string | null; handB?: string | null } = {}) {
  const { type = 'BATTER', handA = null, handB = '우투우타' } = opts;
  return renderToStaticMarkup(
    <CompareVsHeader
      a={A as any}
      b={B as any}
      compareType={type}
      eraBasis={7}
      handA={handA}
      handB={handB}
      onOpenPlayer={() => undefined}
      onSwap={() => undefined}
    />
  );
}

/** data-testid="..." 를 가진 요소 하나의 바깥 HTML 을 잘라 온다 (중첩 div 대비 tag depth 추적) */
function sliceByTestId(html: string, testId: string): string {
  const start = html.indexOf(`data-testid="${testId}"`);
  if (start < 0) return '';
  const openStart = html.lastIndexOf('<', start);
  const tag = /^<([a-z]+)/i.exec(html.slice(openStart))?.[1] || 'div';
  let depth = 0;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = openStart;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[1] === '/') depth -= 1;
    else depth += 1;
    if (depth === 0) return html.slice(openStart, m.index + m[0].length);
  }
  return html.slice(openStart);
}

describe('CompareVsHeader — 좌우 대칭 행 구조', () => {
  it('한쪽만 투타 칩이 있어도 좌·우 모두 이름 행·투타 슬롯 행·종합 행을 같은 구조로 렌더한다', () => {
    const html = renderHeader({ handA: null, handB: '우투우타' });
    for (const id of [
      'compare-vs-side-left',
      'compare-vs-side-right',
      'compare-vs-number-left',
      'compare-vs-number-right',
      'compare-vs-name-row-left',
      'compare-vs-name-row-right',
      'compare-vs-hand-row-left',
      'compare-vs-hand-row-right',
      'compare-vs-total-left',
      'compare-vs-total-right'
    ]) {
      expect(html, id).toContain(`data-testid="${id}"`);
    }
    // 행 높이 고정 유틸리티 — 칩 유무와 무관하게 높이가 같다
    const leftName = sliceByTestId(html, 'compare-vs-name-row-left');
    const rightName = sliceByTestId(html, 'compare-vs-name-row-right');
    expect(leftName).toContain('h-[24px]');
    expect(rightName).toContain('h-[24px]');
    for (const side of ['left', 'right']) {
      expect(sliceByTestId(html, `compare-vs-hand-row-${side}`)).toContain('h-[23px]');
      expect(sliceByTestId(html, `compare-vs-total-${side}`)).not.toBe('');
    }
  });

  it('투타 데이터를 지어내지 않는다 — hand_raw 가 null 인 쪽에는 칩이 없고, 있는 쪽에만 칩이 붙는다', () => {
    const html = renderHeader({ handA: null, handB: '우투우타' });
    const leftSide = sliceByTestId(html, 'compare-vs-side-left');
    const rightSide = sliceByTestId(html, 'compare-vs-side-right');
    expect(leftSide).not.toContain('우투우타');
    expect(leftSide).not.toContain('투타 미입력');
    // 오른쪽은 모바일 슬롯 + 데스크톱 인라인 2곳에 같은 실제 값만 표시
    expect(rightSide.match(/우투우타/g)?.length).toBe(2);
  });

  it('양쪽 모두 투타가 없을 때도 같은 행 구조를 유지한다', () => {
    const html = renderHeader({ handA: null, handB: null });
    expect(html).not.toContain('우투우타');
    expect(html).toContain('data-testid="compare-vs-hand-row-left"');
    expect(html).toContain('data-testid="compare-vs-hand-row-right"');
    // 빈 슬롯 행은 내용 없이 높이만 차지한다
    expect(sliceByTestId(html, 'compare-vs-hand-row-left')).not.toContain('<span');
    expect(sliceByTestId(html, 'compare-vs-hand-row-right')).not.toContain('<span');
  });

  it('양쪽 모두 투타가 있을 때 각자 자기 값을 표시한다', () => {
    const html = renderHeader({ handA: '우투좌타', handB: '우투우타' });
    expect(sliceByTestId(html, 'compare-vs-side-left')).toContain('우투좌타');
    expect(sliceByTestId(html, 'compare-vs-side-left')).not.toContain('우투우타');
    expect(sliceByTestId(html, 'compare-vs-side-right')).toContain('우투우타');
  });
});

describe('CompareVsHeader — 가운데 대결 문구', () => {
  it('모바일은 가운뎃점 없이 "타자 대결" / "7이닝" 두 줄, 데스크톱은 한 줄 "타자 대결 · 7이닝"', () => {
    const html = renderHeader({ type: 'BATTER' });
    expect(html).not.toContain('sm:inline block">·');
    expect(html).not.toMatch(/<span[^>]*>·\s*7이닝<\/span>/);
    const fmt = sliceByTestId(html, 'compare-vs-format');
    // 모바일(<sm): 가운뎃점 없음 · 강제 줄바꿈
    expect(fmt).toContain('sm:hidden whitespace-nowrap');
    expect(fmt).toMatch(/<span class="sm:hidden whitespace-nowrap">타자 대결<br\/>7이닝<\/span>/);
    // 데스크톱(sm+): 한 줄 고정
    expect(fmt).toContain('hidden sm:inline whitespace-nowrap');
    expect(fmt).toContain('타자 대결 · 7이닝');
  });

  it('투수 대결도 같은 규칙(가운뎃점 분리 없음)을 따른다', () => {
    const html = renderHeader({ type: 'PITCHER' });
    const fmt = sliceByTestId(html, 'compare-vs-format');
    expect(fmt).toMatch(/<span class="sm:hidden whitespace-nowrap">투수 대결<br\/>7이닝<\/span>/);
    expect(fmt).toContain('투수 대결 · 7이닝');
    expect(fmt).not.toContain('>· 7이닝<');
  });

  it('하단 안내문(종합 = 6개 능력치 합산 … 만점 594)과 자리 바꾸기 버튼은 그대로 유지된다', () => {
    const html = renderHeader();
    expect(html).toContain('data-testid="compare-power-scale"');
    expect(html).toContain('종합 = 6개 능력치 합산 · 능력치당 최대 99점 (만점 594)');
    expect(html).toContain('aria-label="선수 A와 B 자리 바꾸기"');
  });

  it('소스 가드 — 각주(OfficialBasisNote) 제거 · 투타 미입력 가짜 칩 문자열 없음', () => {
    const src = readFileSync('src/features/wonju/components/CompareView.tsx', 'utf8');
    expect(src).not.toContain('OfficialBasisNote');
    expect(src).not.toContain('compareScope');
    expect(src).not.toContain('투타 미입력');
    expect(src).toContain('data-testid="compare-vs-format"');
    expect(src).toContain('data-testid={`compare-vs-hand-row-${align}`}');
  });
});
