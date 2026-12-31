/**
 * 2027 시즌 기능 자동 오픈 게이트 (2026-12-31).
 *
 * 사용자 지시: "2027년도에 출시한 것들 있잖아 지금 미리 보여주지 말고 2027년 3월 2일날부터 노출 되게 만들어줘"
 *   → 대상은 정확히 2가지만: `2027 시즌 경기일정` · `월간 MVP`.
 *   → 데이터 JSON(`schedule_upcoming.json` · `monthly_mvp.json`)과 주간 배치 파이프라인은 그대로 두고
 *     **UI 노출만** 날짜로 막는다. 오더지·운영진 기능의 일정 로직은 이 게이트를 쓰지 않는다.
 *
 * 판정 기준은 브라우저 현지 타임존과 무관하게 `+09:00`(KST) 절대 시각이다.
 *  · 2027-03-01 23:59:59 KST → false (숨김)
 *  · 2027-03-02 00:00:00 KST → true  (노출)
 */

/** 2027-03-02 00:00:00+09:00 (KST) — 2027 시즌 경기일정·월간 MVP 자동 오픈 시각 */
export const SEASON_2027_RELEASE_AT_MS = Date.parse('2027-03-02T00:00:00+09:00');

/**
 * 2027 시즌 기능(2027 시즌 경기일정 · 월간 MVP)이 오픈되었는지.
 * `now` 를 주입할 수 있어 테스트에서 경계 시각을 고정할 수 있다(기본값: 현재 시각).
 */
export function isSeason2027Released(now: number | Date = Date.now()): boolean {
  const ts = now instanceof Date ? now.getTime() : now;
  return ts >= SEASON_2027_RELEASE_AT_MS;
}
