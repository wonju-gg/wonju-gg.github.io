import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// 2026-12-30 — 사용자 요청: 랭킹 탭 시즌 바 `2026 ⌄` 드롭다운 트리거가 왼쪽으로 쏠림
// → CustomSelectSheet 에 align='center' 추가(기본값 'left' 유지로 다른 드롭다운 무변경) + 랭킹 시즌 선택만 center.

const SELECT = readFileSync('src/features/wonju/components/CustomSelectSheet.tsx', 'utf8');
const LEADERBOARD = readFileSync('src/features/wonju/components/LeaderboardView.tsx', 'utf8');

describe('랭킹 시즌 바 연도 드롭다운 가운데 정렬 (2026-12-30)', () => {
  it('align prop 은 left·right·center 를 허용하고 기본값은 left 그대로다', () => {
    expect(SELECT).toContain("align?: 'left' | 'right' | 'center'");
    expect(SELECT).toContain("align = 'left'");
  });

  it('triggerAlign — right 는 justify-end · center 는 justify-center + gap-1 · 기본은 justify-between 유지', () => {
    expect(SELECT).toContain("align === 'right'\n      ? 'justify-end gap-1.5'");
    expect(SELECT).toContain("? 'justify-center text-center gap-1'");
    expect(SELECT).toContain(": 'justify-between text-left gap-1.5'");
    // 아이콘 전용 트리거는 그대로
    expect(SELECT).toContain('touch-manipulation inline-flex items-center justify-center outline-none');
  });

  it('랭킹 시즌 기간 선택 CustomSelectSheet 에만 align="center" 를 전달한다', () => {
    const at = LEADERBOARD.indexOf('ariaLabel="연도별 시즌 선택"');
    expect(at).toBeGreaterThan(-1);
    const block = LEADERBOARD.slice(at, LEADERBOARD.indexOf('/>', at));
    expect(block).toContain('align="center"');
    // CustomSelectSheet 사용처 중 center 를 넘기는 곳은 시즌 선택 1곳뿐
    const selects = LEADERBOARD.match(/<CustomSelectSheet[\s\S]*?\/>/g) ?? [];
    expect(selects.length).toBeGreaterThan(0);
    expect(selects.filter((s) => s.includes('align="center"')).length).toBe(1);
    expect(selects.filter((s) => s.includes('align="center"'))[0]).toContain('ariaLabel="연도별 시즌 선택"');
  });
});
