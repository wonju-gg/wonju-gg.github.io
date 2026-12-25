/**
 * 시즌 연도 단일 원천.
 *
 * 데이터에 새 시즌(예: 2027)이 들어오면 `getLatestSeason()` 이 자동으로 새 연도를 돌려주므로
 * 화면 로직이 `'2026'` 을 하드코딩하지 않아도 된다.
 * (wrapped_2026.json 같은 연도 고정 자산·문구 전체 동적화는 별도 작업)
 */

/** 데이터가 아직 없을 때만 쓰는 안전 기본 최신 시즌 */
export const FALLBACK_LATEST_SEASON = "2026";

/**
 * 주어진 시즌 목록에서 가장 최신 연도(4자리)를 돌려준다.
 * 목록이 비어 있거나 연도가 없으면 FALLBACK_LATEST_SEASON.
 * (예: ['ALL', '2026', '2025'] → '2026', 2027 데이터가 들어오면 → '2027')
 */
export function getLatestSeason(
  availableSeasons?: ReadonlyArray<string | number | null | undefined> | null,
): string {
  const years = (availableSeasons || [])
    .map((s) => String(s ?? "").trim())
    .filter((s) => /^\d{4}$/.test(s))
    .sort((a, b) => Number(b) - Number(a));
  return years[0] || FALLBACK_LATEST_SEASON;
}
