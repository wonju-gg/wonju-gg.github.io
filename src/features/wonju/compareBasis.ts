/**
 * 1:1 비교 화면 각주 문구 (2026-12-29)
 *
 * 이중 등록 선수(예: 2026 북원리그 + 영서리그 → 이현우 .596 합산)를 비교할 때
 * `정규리그 2026 · 몰수 제외` 만 보이면 단일 리그 공식 기록처럼 오해된다.
 * 프로필 화면(`ProfileView.profileBasisLabel`)과 같은 기준으로, 비교 기간에 기록이
 * 2건 이상인 선수가 있으면 어느 리그를 합산했는지(`북원+영서 합산`)를 명시한다.
 * 단일 리그 선수만 비교하면 기존 문구를 그대로 둔다.
 */

export type ComparePeriodRecord = {
  year?: number | string | null;
  league?: string | null;
};

const FAMILY_ORDER = ['북원', '영서', '토요'] as const;

/** 기록들의 리그 가족(북원·영서·토요) — 북원·영서·토요 순으로 정렬해 돌려준다. */
export function leagueFamilyTags(records: ComparePeriodRecord[]): string[] {
  const set = new Set<string>();
  for (const r of records || []) {
    const lg = String(r?.league || '');
    if (lg.includes('북원')) set.add('북원');
    else if (lg.includes('영서')) set.add('영서');
    else if (lg.includes('토요')) set.add('토요');
  }
  return FAMILY_ORDER.filter((f) => set.has(f));
}

export function buildCompareScopeLabel({
  comparePeriod,
  seasonSpanLabel,
  recsA,
  recsB
}: {
  comparePeriod: string;
  seasonSpanLabel?: string;
  recsA?: ComparePeriodRecord[] | null;
  recsB?: ComparePeriodRecord[] | null;
}): string {
  if (!comparePeriod || comparePeriod === 'ALL') {
    return `정규리그 ${seasonSpanLabel || '2008~2026'} · 2010 제외 · 몰수 제외 · 포스트시즌 별도`;
  }
  const mergedFamilies = new Set<string>();
  let hasMerged = false;
  for (const recs of [recsA, recsB]) {
    if (Array.isArray(recs) && recs.length > 1) {
      hasMerged = true;
      for (const family of leagueFamilyTags(recs)) mergedFamilies.add(family);
    }
  }
  if (!hasMerged) return `정규리그 ${comparePeriod} · 몰수 제외 · 포스트시즌 별도`;
  const scope = FAMILY_ORDER.filter((f) => mergedFamilies.has(f)).join('+') || '원주 리그';
  return `정규리그 ${comparePeriod} · ${scope} 합산 · 몰수 제외 · 포스트시즌 별도`;
}
