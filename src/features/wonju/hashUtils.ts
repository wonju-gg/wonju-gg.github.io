/**
 * 공용 해시 유틸 — 1:1 비교 시뮬레이션(bayesianCompare) · 타구 스프레이 차트(SprayChartCard) 가
 * 같은 문자열 시드를 같은 숫자로 만들도록 한 곳에 둔다.
 */

/** FNV-1a 32bit 해시 (문자열 → 부호 없는 정수 시드) */
export function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
