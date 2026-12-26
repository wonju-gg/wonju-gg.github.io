/**
 * 원주 공식 통산(정규리그 공식 시즌표) 표기 공통 헬퍼.
 *
 * - 게임원 앱의 전체 통산(타 지역 리그·대회 포함)과 헷갈리지 않도록
 *   화면 표기는 항상 "원주 공식 통산"으로 통일한다.
 * - 데이터 기준일(meta.json lastUpdated)은 ICU/타임존 초기화 없이 UTC+9 산술로
 *   KST 'YYYY. MM. DD.' 형식을 만든다 (한국은 DST 없음).
 */

/** 정규리그 공식 시즌표 기준 통산 라벨 */
export const OFFICIAL_CAREER_LABEL = '원주 공식 통산';

/** 기본 집계 범위 (2010 시즌은 공식 시즌표에 없어 제외, 몰수·기권 경기도 제외) */
export const OFFICIAL_CAREER_SCOPE = '정규리그 2008~2026 · 2010 제외 · 몰수 제외';

/**
 * 명예의 전당 한정 범위.
 * 일반 프로필·랭킹의 '원주 공식 통산'은 정규리그만(포스트시즌 별도)이지만,
 * 명예의 전당은 정규리그 + 포스트시즌(2011~2026)을 합산해 순위를 매긴다.
 */
export const HALL_OF_FAME_SCOPE = '정규리그 2008~2026 + 포스트시즌 2011~2026 합산 (명예의 전당만 · 일반 기록은 포스트시즌 별도)';

/** ISO 시각 → KST 'YYYY. MM. DD.' (포맷 불가 시 null) */
export function formatBasisDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const kst = new Date(t + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  return `${y}. ${m}. ${d}.`;
}
