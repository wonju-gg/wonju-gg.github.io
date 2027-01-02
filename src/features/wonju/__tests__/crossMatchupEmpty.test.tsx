import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { crossEmptyGuide, resolveCrossSelection } from '../crossMatchup';

// ── 2027-01-02 · 1:1 비교 → 투타 맞대결 «빈 선택 시작» ─────────────────────
//   예전: 투타 맞대결 탭을 열면 후보 풀 첫 타자·첫 투수가 자동 선택돼 바로 맞대결이 떴다.
//   이제: 아무도 고르지 않은 빈 상태로 시작 → 직접 고르면 그때 맞대결 표시.
//         공유 링크(?view=compare&mode=cross&a=타자&b=투수)의 명시 대상은 그대로 유지.

const BATTERS = [
  { id: 'b1', name: '김타자' },
  { id: 'b2', name: '이타자' }
];
const PITCHERS = [
  { id: 'p1', name: '박투수' },
  { id: 'p2', name: '최투수' }
];

describe('① resolveCrossSelection — 선택 ID 가 없으면 절대 첫 선수로 폴백하지 않는다', () => {
  it('빈 선택(둘 다 "") → 후보 풀이 있어도 batterRow·pitcherRow 모두 null', () => {
    const r = resolveCrossSelection('', BATTERS, '', PITCHERS);
    expect(r.batterRow).toBeNull();
    expect(r.pitcherRow).toBeNull();
  });

  it('타자만 고른 상태 → 타자만 표시, 투수는 null (투수 자동 선택 0)', () => {
    const r = resolveCrossSelection('b2', BATTERS, '', PITCHERS);
    expect(r.batterRow?.id).toBe('b2');
    expect(r.pitcherRow).toBeNull();
  });

  it('투수만 고른 상태 → 투수만 표시, 타자는 null (타자 자동 선택 0)', () => {
    const r = resolveCrossSelection('', BATTERS, 'p1', PITCHERS);
    expect(r.batterRow).toBeNull();
    expect(r.pitcherRow?.id).toBe('p1');
  });

  it('둘 다 고르면 그 선수들이 표시된다', () => {
    const r = resolveCrossSelection('b1', BATTERS, 'p2', PITCHERS);
    expect(r.batterRow?.name).toBe('김타자');
    expect(r.pitcherRow?.name).toBe('최투수');
  });

  it('목록에 없는 ID(예: 다른 시즌 기록만 있는 선수) → null, 첫 선수로 대체하지 않는다', () => {
    const r = resolveCrossSelection('bX', BATTERS, 'pX', PITCHERS);
    expect(r.batterRow).toBeNull();
    expect(r.pitcherRow).toBeNull();
  });
});

describe('② crossEmptyGuide — 빈 선택 시작 안내 문구', () => {
  it('아무도 고르지 않음 → 타자·투수 둘 다 선택 안내', () => {
    const g = crossEmptyGuide(false, false);
    expect(g?.title).toBe('타자와 투수를 선택해 주세요');
    expect(g?.next).toBe('both');
  });

  it('타자만 고름 → 투수 선택 안내', () => {
    const g = crossEmptyGuide(true, false);
    expect(g?.title).toBe('투수를 선택해 주세요');
    expect(g?.next).toBe('pitcher');
  });

  it('투수만 고름 → 타자 선택 안내', () => {
    const g = crossEmptyGuide(false, true);
    expect(g?.title).toBe('타자를 선택해 주세요');
    expect(g?.next).toBe('batter');
  });

  it('둘 다 고르면 null (안내 카드 없음)', () => {
    expect(crossEmptyGuide(true, true)).toBeNull();
  });
});

describe('③ 소스 가드 — CompareView 가 후보 첫 선수로 자동 선택하지 않는다', () => {
  const compare = readFileSync('src/features/wonju/components/CompareView.tsx', 'utf8');

  it('투타 맞대결 행 선택은 resolveCrossSelection 만 쓴다 — periodBatterPool[0]·allBatterPool[0] 폴백 제거', () => {
    expect(compare).not.toContain('periodBatterPool[0]');
    expect(compare).not.toContain('allBatterPool[0]');
    expect(compare).not.toContain('pitchers[0] ||');
    expect(compare).toContain('resolveCrossSelection(matchBatterId, allBatterPool, matchPitcherId, allPitcherPool)');
  });

  it('빈 선택 안내 카드(data-testid="cross-empty-guide")를 렌더한다', () => {
    expect(compare).toContain('data-testid="cross-empty-guide"');
    expect(compare).toContain('crossGuide.title');
    expect(compare).toContain('crossEmptyGuide(Boolean(matchBatterRow), Boolean(matchPitcherRow))');
  });
});

describe('④ 소스 가드 — URL 공유 링크(?mode=cross&a=타자&b=투수)의 명시 대상 유지', () => {
  const hook = readFileSync('src/features/wonju/useWonjuPage.ts', 'utf8');

  it('mode=cross 를 읽어 투타 맞대결로 복원한다', () => {
    expect(hook).toContain("params.get('mode') === 'cross'");
    expect(hook).toContain('initialCrossMode');
    expect(hook).toContain("mode: activeView === 'compare' && compareCrossMode ? 'cross' : ''");
  });

  it('cross 모드의 a/b 는 타자·투수 선택을 URL 에 싣는다', () => {
    expect(hook).toContain('compareCrossMode\n          ? compareMatchBatterId');
    expect(hook).toContain('compareCrossMode\n          ? compareMatchPitcherId');
  });

  it('일반 비교 모드로 돌아가면 mode 를 지운다', () => {
    expect(hook).toContain("pushUrl({ view: 'compare', mode: '', a: picks.a, b: picks.b }, 'replace')");
  });
});
