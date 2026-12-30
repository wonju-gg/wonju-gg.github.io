/**
 * 통계 기반 배지 엔진 (2026-12-31)
 *
 * 원칙
 *  · 담백한 라벨 — 과장 수식어(거포·헌터·괴물·파괴자 …) 없이 기준을 그대로 드러낸다.
 *      예: `장외홈런 5+`, `G홈런 3+`, `원클럽맨 8시즌`, `양대리그 3시즌+`
 *  · 실측 컷오프 — 감이 아니라 2008~2026 박스스코어 실분포에서 상위 ~1% / ~5% / ~10%에
 *    드는 지점을 기준으로 잡는다. 컷오프·발급 인원·상위%는 `config/badge-thresholds.json`
 *    에 있고, `scripts/build_badge_thresholds.py` 가 실측 데이터에서 산출·검증한다.
 *  · 분모는 WONJU.GG 가 추적하는 전체 선수 N = 3,554명(players_meta.json).
 *    통산 홈런(장외·그라운드)은 players_meta.json, 커리어 배지는 시즌 기록
 *    (public/data/web/seasons)으로 엔진과 같은 규칙을 재현해 센다.
 *  · 등급(tier) — rare ≤ 1% · elite ≤ 5% · top ≤ 10%. 화면 문구에는 등급 이름을 쓰지 않고
 *    정렬·확장용으로만 둔다(희귀한 배지가 앞에 온다).
 *
 * 이전(`milestones.ts` 의 computePlayerBadges)과 달라진 점
 *  · 장외홈런 1개 / G홈런 1개만 쳐도 나오던 배지 → `장외홈런 2+`(상위 3.2%) · `G홈런 3+`(8.4%) 이상만.
 *  · 이도류(규정 없이 25타석·30아웃) → `투타 겸업`(같은 시즌 규정타석 + 규정이닝 모두).
 *  · 원클럽맨 5시즌(20.4%) → 8시즌(8.2%) · 양대리그 경험(1시즌만, 22.7%) → 양쪽 리그 각 3시즌(9.8%).
 *  · 시즌 개근(10시즌)은 그대로 10시즌(9.1%), 규정이닝(5.3%)은 그대로.
 */
import BADGE_THRESHOLDS from "../../../config/badge-thresholds.json";
import { leagueFamily } from "./domain";

export type BadgeTone =
  "amber" | "rose" | "emerald" | "sky" | "violet" | "cyan";
export type BadgeTier = "rare" | "elite" | "top";

export type PlayerBadge = {
  id: string;
  label: string;
  desc: string;
  tone: BadgeTone;
  /** 실측 발급률 밴드 — rare ≤ 1% · elite ≤ 5% · top ≤ 10% (화면에는 표시하지 않음) */
  tier?: BadgeTier;
};

export type BadgeThreshold = {
  family: string;
  min: number;
  count: number;
  topPct: number | null;
  tier: BadgeTier | null;
};

export type BadgeThresholdConfig = {
  version: number;
  measuredAt: string;
  seasons: string;
  totalPlayers: number;
  tierBands: Record<BadgeTier, number>;
  badges: Record<string, BadgeThreshold>;
};

export type BadgeInput = {
  playerId: string;
  type: "BATTER" | "PITCHER";
  seasons: any[];
  batters?: any[];
  pitchers?: any[];
  mvpCount?: number;
  /**
   * 박스스코어 메타의 겸업 플래그(is_two_way). 기준을 "같은 시즌 규정타석 + 규정이닝"으로
   * 단순화하면서 더 이상 발급 판정에 쓰지 않는다(호출 호환용으로만 남김).
   */
  isTwoWayMeta?: boolean;
};

const CFG = BADGE_THRESHOLDS as unknown as BadgeThresholdConfig;
export const BADGE_POPULATION = CFG.totalPlayers;
export const BADGE_TIER_BANDS = CFG.tierBands;

const TIER_ORDER: Record<BadgeTier, number> = { rare: 0, elite: 1, top: 2 };

function threshold(id: string): BadgeThreshold {
  const t = CFG.badges[id];
  if (!t) throw new Error(`[badgeEngine] 컷오프 정의 없음: ${id}`);
  return t;
}

/** 상위% 표기 — 예: 0.9 → "0.9" */
function pctText(t: BadgeThreshold): string {
  return (t.topPct ?? 0).toFixed(1);
}

/** 장외홈런(hr_otf) / 그라운드홈런(hr_g) — 가장 높은 단계 하나만 발급 */
function hrBadge(family: "hr_otf" | "hr_g", total: number): PlayerBadge | null {
  const ids =
    family === "hr_otf"
      ? ["hr_otf_5", "hr_otf_2"]
      : ["hr_g_15", "hr_g_5", "hr_g_3"];
  for (const id of ids) {
    const t = threshold(id);
    if (total < t.min) continue;
    const isOtf = family === "hr_otf";
    const label = `${isOtf ? "장외홈런" : "G홈런"} ${t.min}+`;
    const desc = isOtf
      ? `통산 장외홈런 ${total}개 (${t.min}개 이상 · 전체 상위 ${pctText(t)}%)`
      : `통산 그라운드홈런 ${total}개 (${t.min}개 이상 · 전체 상위 ${pctText(t)}%)`;
    return {
      id,
      label,
      desc,
      tone: isOtf ? "rose" : "emerald",
      tier: t.tier ?? undefined,
    };
  }
  return null;
}

/**
 * 선수 시즌 기록으로 배지를 판정하는 순수 함수.
 * `computePlayerBadges`(milestones.ts)가 이 함수를 그대로 위임한다.
 */
export function evaluatePlayerBadges({
  playerId,
  type,
  seasons,
  batters = [],
  pitchers = [],
  mvpCount = 0,
}: BadgeInput): PlayerBadge[] {
  if (!seasons || seasons.length === 0) return [];

  const badges: PlayerBadge[] = [];
  const uniqueYears = new Set(seasons.map((s) => String(s.year)));
  const teamYears = new Map<string, Set<string>>();
  const familyYears = new Map<string, Set<string>>();
  let sumHrOtf = 0;
  let sumHrG = 0;
  let hasEraEligible = false;

  for (const s of seasons) {
    const team = s.team || "";
    if (team && team !== "팀 정보 없음") {
      if (!teamYears.has(team)) teamYears.set(team, new Set());
      teamYears.get(team)!.add(String(s.year));
    }
    const fam = leagueFamily(String(s.league || ""));
    if (fam === "북원" || fam === "영서") {
      if (!familyYears.has(fam)) familyYears.set(fam, new Set());
      familyYears.get(fam)!.add(String(s.year));
    }
    sumHrOtf += Number(s.hrOtf) || 0;
    sumHrG += Number(s.hrG) || 0;
    if (s.era_eligible === true) hasEraEligible = true;
  }

  let maxClubSeasons = 0;
  let maxClubName = "";
  for (const [team, yrs] of teamYears) {
    if (yrs.size > maxClubSeasons) {
      maxClubSeasons = yrs.size;
      maxClubName = team;
    }
  }

  // 같은 선수의 타자/투수 시즌을 서로 교차 확인 (프로필 유형과 무관하게 같은 판정)
  const pairedBat =
    type === "BATTER"
      ? seasons
      : batters.find((b) => b.id === playerId)?.seasons || [];
  const pairedPit =
    type === "PITCHER"
      ? seasons
      : pitchers.find((p) => p.id === playerId)?.seasons || [];

  // ── 1. 장외홈런 / 그라운드홈런 (실측 상위 1%·5%·10% 컷오프) ──────────────
  const otfBadge = hrBadge("hr_otf", sumHrOtf);
  if (otfBadge) badges.push(otfBadge);
  const gBadge = hrBadge("hr_g", sumHrG);
  if (gBadge) badges.push(gBadge);

  // ── 2. 철완 · 규정이닝 — 규정이닝 요건을 채운 시즌 보유 (상위 5.3%) ─────────
  const eraEligible =
    hasEraEligible ||
    (type === "PITCHER" && pairedPit.some((p: any) => p.era_eligible === true));
  if (eraEligible) {
    const t = threshold("iron_arm");
    badges.push({
      id: "iron_arm",
      label: "철완 · 규정이닝",
      desc: `정규리그 규정이닝(리그 정식경기 1/2 이상 등판)을 채운 시즌 보유 — 방어율상은 이 요건을 채운 투수 중 정규리그 평균자책 1위 (전체 상위 ${pctText(t)}%)`,
      tone: "amber",
      tier: t.tier ?? undefined,
    });
  }

  // ── 3. 투타 겸업 — 같은 시즌에 규정타석(타자) + 규정이닝(투수) 모두 (상위 4.1%)
  const hasTwoWaySeason = (() => {
    if (pairedBat.length === 0 || pairedPit.length === 0) return false;
    const batQualByYear = new Map<string, boolean>();
    for (const b of pairedBat) {
      const y = String(b.year);
      batQualByYear.set(
        y,
        batQualByYear.get(y) || false || b.officialQualified === true,
      );
    }
    const pitQualByYear = new Map<string, boolean>();
    for (const p of pairedPit) {
      const y = String(p.year);
      pitQualByYear.set(
        y,
        pitQualByYear.get(y) || false || p.officialQualified === true,
      );
    }
    for (const [yr, batQual] of batQualByYear) {
      if (batQual && pitQualByYear.get(yr) === true) return true;
    }
    return false;
  })();

  if (hasTwoWaySeason) {
    const t = threshold("two_way");
    badges.push({
      id: "two_way",
      label: "투타 겸업",
      desc: `같은 시즌에 규정타석(타자)과 규정이닝(투수)을 모두 채운 투타 겸업 선수 (전체 상위 ${pctText(t)}%)`,
      tone: "violet",
      tier: t.tier ?? undefined,
    });
  }

  // ── 4. 원클럽맨 — 한 팀에서 8개 시즌 이상 (상위 8.2%) ──────────────────────
  const oneClubMin = threshold("one_club");
  if (maxClubSeasons >= oneClubMin.min) {
    badges.push({
      id: "one_club",
      label: `원클럽맨 ${maxClubSeasons}시즌`,
      desc: `${maxClubName} 소속으로 ${maxClubSeasons}시즌 출전 (${oneClubMin.min}시즌 이상 · 전체 상위 ${pctText(oneClubMin)}%)`,
      tone: "sky",
      tier: oneClubMin.tier ?? undefined,
    });
  }

  // ── 5. 시즌 출전 — 원주 리그 10개 시즌 이상 (상위 9.1%) ────────────────────
  const tenureMin = threshold("ten_years");
  if (uniqueYears.size >= tenureMin.min) {
    badges.push({
      id: "ten_years",
      label: `${uniqueYears.size}시즌 출전`,
      desc: `원주 리그 ${uniqueYears.size}개 시즌 출전 (${tenureMin.min}시즌 이상 · 전체 상위 ${pctText(tenureMin)}%)`,
      tone: "cyan",
      tier: tenureMin.tier ?? undefined,
    });
  }

  // ── 6. 양대리그 3시즌+ — 북원·영서 두 리그에서 각각 3개 시즌 (상위 9.8%) ──
  const bothMin = threshold("both_leagues");
  const bothLeagues =
    (familyYears.get("북원")?.size ?? 0) >= bothMin.min &&
    (familyYears.get("영서")?.size ?? 0) >= bothMin.min;
  if (bothLeagues) {
    badges.push({
      id: "both_leagues",
      label: `양대리그 ${bothMin.min}시즌+`,
      desc: `북원·영서 두 리그에서 각각 ${bothMin.min}개 시즌 이상 출전 (전체 상위 ${pctText(bothMin)}%)`,
      tone: "sky",
      tier: bothMin.tier ?? undefined,
    });
  }

  // ── 7. 경기 MVP N회 — 박스스코어 공식 MVP (원천 mvp_count 가 채워지면 발급) ──
  if (mvpCount > 0) {
    badges.push({
      id: "box_mvp",
      label: `경기 MVP ${mvpCount}회`,
      desc: `박스스코어 공식 경기 MVP ${mvpCount}회 선정`,
      tone: "amber",
    });
  }

  // 희귀한 등급이 앞으로 (rare → elite → top), 같은 등급은 정의 순서 유지
  return badges
    .map((b, i) => ({ b, i }))
    .sort(
      (x, y) =>
        TIER_ORDER[x.b.tier ?? "top"] - TIER_ORDER[y.b.tier ?? "top"] ||
        x.i - y.i,
    )
    .map(({ b }) => b);
}
