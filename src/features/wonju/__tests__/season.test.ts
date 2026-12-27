import { describe, expect, it } from 'vitest';
import { FALLBACK_LATEST_SEASON, getLatestSeason } from '../season';

describe('season — 시즌 연도 단일 원천', () => {
  it('FALLBACK_LATEST_SEASON 은 4자리 안전 기본값(2026)이다', () => {
    expect(FALLBACK_LATEST_SEASON).toBe('2026');
    expect(FALLBACK_LATEST_SEASON).toMatch(/^\d{4}$/);
  });

  it('빈 목록 · null · undefined → FALLBACK_LATEST_SEASON', () => {
    expect(getLatestSeason([])).toBe(FALLBACK_LATEST_SEASON);
    expect(getLatestSeason(null)).toBe(FALLBACK_LATEST_SEASON);
    expect(getLatestSeason(undefined)).toBe(FALLBACK_LATEST_SEASON);
  });

  it("'ALL' · 문자열 · 숫자 혼합 목록에서 가장 최신 4자리 연도를 고른다", () => {
    expect(getLatestSeason(['ALL', '2026', '2025'])).toBe('2026');
    expect(getLatestSeason([2024, 2026, '2025'])).toBe('2026');
    expect(getLatestSeason(['2027', '2026'])).toBe('2027');
    expect(getLatestSeason(['2025', '2027', '2026'])).toBe('2027');
  });

  it('4자리 연도가 아닌 값은 제외하고, 남는 연도가 없으면 폴백한다', () => {
    expect(getLatestSeason(['abc', '999', '2025', ' 2024 '])).toBe('2025');
    expect(getLatestSeason(['20261', '20', '', null, undefined])).toBe(FALLBACK_LATEST_SEASON);
    expect(getLatestSeason(['abcd', 'ALL', '0'])).toBe(FALLBACK_LATEST_SEASON);
  });

  it('중복 연도가 있어도 가장 최신 연도를 한 번만 돌려준다', () => {
    expect(getLatestSeason(['2024', '2024', '2023', '2024'])).toBe('2024');
  });

  it('숫자 4자리 연도도 문자열로 반환한다 (2027 데이터 진입 시 자동 최신)', () => {
    const latest = getLatestSeason([2023, 2025]);
    expect(latest).toBe('2025');
    expect(typeof latest).toBe('string');
  });
});
