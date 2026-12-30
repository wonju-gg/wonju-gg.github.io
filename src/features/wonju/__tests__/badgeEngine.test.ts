import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BADGE_POPULATION,
  BADGE_TIER_BANDS,
  evaluatePlayerBadges,
  type BadgeThresholdConfig,
} from "../badgeEngine";
import { computePlayerBadges } from "../milestones";
import THRESHOLDS from "../../../../config/badge-thresholds.json";

type Season = {
  year: string;
  league: string;
  team?: string;
  [key: string]: any;
};

const season = (
  year: number,
  league = "2026 북원리그",
  stats: Record<string, any> = {},
  team = "테스트팀",
): Season => ({
  year: String(year),
  league,
  team,
  ...stats,
});

const evalBatter = (seasons: Season[], extra: Record<string, any> = {}) =>
  evaluatePlayerBadges({ playerId: "p1", type: "BATTER", seasons, ...extra });

const evalPitcher = (
  seasons: Season[],
  extra: {
    batters?: any[];
    pitchers?: any[];
    mvpCount?: number;
    isTwoWayMeta?: boolean;
  } = {},
) =>
  evaluatePlayerBadges({ playerId: "p1", type: "PITCHER", seasons, ...extra });

describe("통계 기반 배지 엔진 — 장외홈런 / G홈런 컷오프", () => {
  it("장외홈런 1개 · G홈런 1개만으로는 배지가 나오지 않는다 (예전에는 1개부터 발급)", () => {
    const badges = evalBatter([
      season(2026, "2026 북원리그", { hrOtf: 1, hrG: 1 }),
    ]);
    expect(badges).toEqual([]);
  });

  it("장외홈런 2개 → `장외홈런 2+` (상위 3.2%, elite). 4개까지는 같은 배지 하나만", () => {
    const two = evalBatter([season(2026, "2026 북원리그", { hrOtf: 2 })]);
    expect(two).toEqual([
      {
        id: "hr_otf_2",
        label: "장외홈런 2+",
        desc: "통산 장외홈런 2개 (2개 이상 · 전체 상위 3.2%)",
        tone: "rose",
        tier: "elite",
      },
    ]);
    const four = evalBatter([season(2026, "2026 북원리그", { hrOtf: 4 })]);
    expect(four.map((b) => b.label)).toEqual(["장외홈런 2+"]);
  });

  it("장외홈런 5개 → `장외홈런 5+` (상위 0.9%, rare) 하나만 — 2+ 배지를 겹쳐 주지 않는다", () => {
    const badges = evalBatter([season(2026, "2026 북원리그", { hrOtf: 5 })]);
    expect(badges.map((b) => b.id)).toEqual(["hr_otf_5"]);
    expect(badges[0]).toMatchObject({
      label: "장외홈런 5+",
      desc: "통산 장외홈런 5개 (5개 이상 · 전체 상위 0.9%)",
      tier: "rare",
    });
  });

  it("여러 시즌에 걸친 장외홈런을 합산한다 (1+1+3 = 5 → `장외홈런 5+`)", () => {
    const badges = evalBatter([
      season(2024, "2024 북원리그", { hrOtf: 1 }),
      season(2025, "2025 북원리그", { hrOtf: 1 }),
      season(2026, "2026 북원리그", { hrOtf: 3 }),
    ]);
    expect(badges.map((b) => b.label)).toEqual(["장외홈런 5+"]);
    expect(badges[0].desc).toContain("통산 장외홈런 5개");
  });

  it("G홈런 경계값 — 2개 미발급 / 3개 `G홈런 3+` / 5개 `G홈런 5+` / 15개 `G홈런 15+`", () => {
    expect(evalBatter([season(2026, "2026 북원리그", { hrG: 2 })])).toEqual([]);

    const three = evalBatter([season(2026, "2026 북원리그", { hrG: 3 })]);
    expect(three[0]).toMatchObject({
      id: "hr_g_3",
      label: "G홈런 3+",
      desc: "통산 그라운드홈런 3개 (3개 이상 · 전체 상위 8.4%)",
      tone: "emerald",
      tier: "top",
    });

    const five = evalBatter([season(2026, "2026 북원리그", { hrG: 5 })]);
    expect(five.map((b) => b.id)).toEqual(["hr_g_5"]);
    expect(five[0]).toMatchObject({ label: "G홈런 5+", tier: "elite" });
    expect(five[0].desc).toContain("전체 상위 4.5%");

    const fourteen = evalBatter([season(2026, "2026 북원리그", { hrG: 14 })]);
    expect(fourteen.map((b) => b.id)).toEqual(["hr_g_5"]);

    const fifteen = evalBatter([season(2026, "2026 북원리그", { hrG: 15 })]);
    expect(fifteen.map((b) => b.id)).toEqual(["hr_g_15"]);
    expect(fifteen[0]).toMatchObject({
      label: "G홈런 15+",
      desc: "통산 그라운드홈런 15개 (15개 이상 · 전체 상위 0.9%)",
      tier: "rare",
    });
  });

  it("라벨은 담백하다 — 과장 수식어(거포·헌터·괴물·파괴자·전설·신화·황제·왕)가 들어가지 않는다", () => {
    const flashy = /거포|헌터|괴물|파괴자|전설|신화|황제|왕|괴수|제왕/;
    const scenarios: Season[][] = [
      [season(2026, "2026 북원리그", { hrOtf: 6, hrG: 4 })],
      [season(2026, "2026 북원리그", { hrOtf: 2, hrG: 15 })],
    ];
    for (const seasons of scenarios) {
      for (const badge of evalBatter(seasons)) {
        expect(badge.label).not.toMatch(flashy);
        expect(badge.desc).not.toMatch(flashy);
      }
    }
    expect(
      evalBatter([season(2026, "2026 북원리그", { hrOtf: 6, hrG: 4 })])[0]
        .label,
    ).toBe("장외홈런 5+");
  });
});

describe("커리어 배지 — 실측 기준", () => {
  it("철완 · 규정이닝 — 규정이닝(era_eligible) 시즌 보유 시 발급, 규정이닝이 없으면 미발급", () => {
    const none = evalPitcher([
      season(2026, "2026 북원리그", { outs: 60, era_eligible: false }),
    ]);
    expect(none.map((b) => b.id)).not.toContain("iron_arm");

    const badges = evalPitcher([
      season(2026, "2026 북원리그", { outs: 96, era_eligible: true }),
    ]);
    const iron = badges.find((b) => b.id === "iron_arm");
    expect(iron).toMatchObject({ label: "철완 · 규정이닝", tier: "top" });
    expect(iron?.desc).toContain("전체 상위 5.3%");
  });

  it("투타 겸업 — 같은 시즌에 규정타석(타자)과 규정이닝(투수)을 모두 채워야 한다", () => {
    const batPlayer = {
      id: "p1",
      seasons: [
        season(2026, "2026 북원리그", { officialQualified: true, pa: 30 }),
      ],
    };
    const pitPlayer = {
      id: "p1",
      seasons: [
        season(2026, "2026 북원리그", { officialQualified: true, outs: 96 }),
      ],
    };
    const badges = evalPitcher(pitPlayer.seasons, {
      batters: [batPlayer],
      pitchers: [pitPlayer],
    });
    const twoWay = badges.find((b) => b.id === "two_way");
    expect(twoWay).toMatchObject({ label: "투타 겸업", tier: "elite" });
    expect(twoWay?.desc).toContain("전체 상위 4.1%");

    // 예전 기준(25타석 + 30아웃, 규정 아님)은 더 이상 인정하지 않는다
    const looseBat = {
      id: "p1",
      seasons: [
        season(2026, "2026 북원리그", { officialQualified: false, pa: 40 }),
      ],
    };
    const loosePit = {
      id: "p1",
      seasons: [
        season(2026, "2026 북원리그", { officialQualified: false, outs: 60 }),
      ],
    };
    expect(
      evalPitcher(loosePit.seasons, {
        batters: [looseBat],
        pitchers: [loosePit],
      }).map((b) => b.id),
    ).not.toContain("two_way");

    // 서로 다른 시즌에 따로 채운 경우도 미발급
    const otherYearBat = {
      id: "p1",
      seasons: [season(2025, "2025 북원리그", { officialQualified: true })],
    };
    expect(
      evalPitcher(pitPlayer.seasons, {
        batters: [otherYearBat],
        pitchers: [pitPlayer],
      }).map((b) => b.id),
    ).not.toContain("two_way");

    // 박스스코어 메타 플래그(isTwoWayMeta)만으로는 발급하지 않는다
    expect(
      evalPitcher([season(2026, "2026 북원리그", { outs: 90 })], {
        isTwoWayMeta: true,
      }).map((b) => b.id),
    ).not.toContain("two_way");
  });

  it("원클럽맨 — 같은 팀 7시즌은 미발급, 8시즌부터 `원클럽맨 N시즌` (상위 8.2%)", () => {
    const seasons = (n: number, team = "한팀") =>
      Array.from({ length: n }, (_, i) =>
        season(2015 + i, "북원리그", {}, team),
      );

    expect(evalBatter(seasons(7)).map((b) => b.id)).not.toContain("one_club");

    const eight = evalBatter(seasons(8)).find((b) => b.id === "one_club");
    expect(eight).toMatchObject({
      label: "원클럽맨 8시즌",
      tone: "sky",
      tier: "top",
    });
    expect(eight?.desc).toBe(
      "한팀 소속으로 8시즌 출전 (8시즌 이상 · 전체 상위 8.2%)",
    );

    expect(evalBatter(seasons(9))[0].label).toBe("원클럽맨 9시즌");

    // 4시즌 + 4시즌으로 팀을 옮긴 경우는 원클럽맨이 아니다
    const split = [
      ...Array.from({ length: 4 }, (_, i) =>
        season(2015 + i, "북원리그", {}, "A팀"),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        season(2019 + i, "북원리그", {}, "B팀"),
      ),
    ];
    expect(evalBatter(split).map((b) => b.id)).not.toContain("one_club");
  });

  it("시즌 출전 — 9시즌은 미발급, 10시즌부터 `N시즌 출전` (상위 9.1%). 같은 해 두 기록은 1시즌", () => {
    const seasons = (n: number) =>
      Array.from({ length: n }, (_, i) => season(2010 + i, "북원리그"));

    expect(evalBatter(seasons(9)).map((b) => b.id)).not.toContain("ten_years");

    const ten = evalBatter(seasons(10)).find((b) => b.id === "ten_years");
    expect(ten).toMatchObject({
      label: "10시즌 출전",
      tone: "cyan",
      tier: "top",
    });
    expect(ten?.desc).toBe(
      "원주 리그 10개 시즌 출전 (10시즌 이상 · 전체 상위 9.1%)",
    );

    // 같은 해 북원·영서 두 기록이 있어도 1시즌으로 센다
    const doubled = [
      ...seasons(5),
      ...Array.from({ length: 5 }, (_, i) => season(2010 + i, "영서리그")),
    ];
    expect(evalBatter(doubled).map((b) => b.id)).not.toContain("ten_years");
  });

  it("양대리그 3시즌+ — 북원·영서 각각 3개 시즌 이상 (상위 9.8%), 한쪽이 2시즌이면 미발급", () => {
    const north = (n: number) =>
      Array.from({ length: n }, (_, i) => season(2015 + i, "북원리그"));
    const west = (n: number) =>
      Array.from({ length: n }, (_, i) => season(2015 + i, "영서리그"));

    const ok = evalBatter([...north(3), ...west(3)]).find(
      (b) => b.id === "both_leagues",
    );
    expect(ok).toMatchObject({
      label: "양대리그 3시즌+",
      tone: "sky",
      tier: "top",
    });
    expect(ok?.desc).toBe(
      "북원·영서 두 리그에서 각각 3개 시즌 이상 출전 (전체 상위 9.8%)",
    );

    expect(
      evalBatter([...north(6), ...west(2)]).map((b) => b.id),
    ).not.toContain("both_leagues");
    // 토요리그는 북원·영서 어느 쪽으로도 세지 않는다
    const other = Array.from({ length: 5 }, (_, i) =>
      season(2015 + i, "토요리그"),
    );
    expect(
      evalBatter([...north(3), ...west(2), ...other]).map((b) => b.id),
    ).not.toContain("both_leagues");
  });

  it("경기 MVP — 횟수가 있을 때만 `경기 MVP N회`", () => {
    const seasons = [season(2026, "2026 북원리그", { g: 1 })];
    expect(evalBatter(seasons).map((b) => b.id)).not.toContain("box_mvp");
    const mvp = evalBatter(seasons, { mvpCount: 2 }).find(
      (b) => b.id === "box_mvp",
    );
    expect(mvp).toMatchObject({ label: "경기 MVP 2회" });
  });

  it("희귀한 등급이 앞에 온다 — rare → elite → top", () => {
    const seasons = [
      ...Array.from({ length: 8 }, (_, i) =>
        season(2015 + i, "북원리그", { hrG: i === 0 ? 3 : 0 }),
      ),
    ];
    seasons[0].hrOtf = 5;
    const badges = evalBatter(seasons);
    expect(badges.map((b) => b.id)).toEqual(["hr_otf_5", "hr_g_3", "one_club"]);
    expect(badges.map((b) => b.tier)).toEqual(["rare", "top", "top"]);
  });

  it("시즌 기록이 없으면 빈 배열", () => {
    expect(evalBatter([])).toEqual([]);
    expect(
      evaluatePlayerBadges({ playerId: "x", type: "PITCHER", seasons: [] }),
    ).toEqual([]);
  });

  it("computePlayerBadges(milestones.ts)는 엔진에 그대로 위임한다", () => {
    const seasons = [season(2026, "2026 북원리그", { hrOtf: 3, hrG: 4 })];
    const delegated = computePlayerBadges({
      playerId: "p1",
      type: "BATTER",
      seasons,
      batters: [],
      pitchers: [],
    });
    expect(delegated).toEqual(evalBatter(seasons));
    expect(delegated.map((b) => b.label)).toEqual(["장외홈런 2+", "G홈런 3+"]);
  });
});

describe("실측 컷오프 설정(config/badge-thresholds.json)과 원영식 실제 데이터", () => {
  const cfg = THRESHOLDS as unknown as BadgeThresholdConfig;

  it("모든 컷오프는 실측 등급 밴드(rare ≤1% · elite ≤5% · top ≤10%) 안에 있다", () => {
    expect(cfg.totalPlayers).toBe(BADGE_POPULATION);
    expect(cfg.totalPlayers).toBeGreaterThan(3000); // 2008~2026 전체 추적 선수 (2026-12 기준 3,554명)
    for (const [id, t] of Object.entries(cfg.badges)) {
      if (t.topPct == null) continue; // box_mvp — 원천 mvp_count 전원 0(미측정)
      expect(t.tier, id).toBeTruthy();
      expect(t.topPct, id).toBeLessThanOrEqual(BADGE_TIER_BANDS[t.tier!]);
      expect(t.topPct, id).toBeCloseTo((t.count / cfg.totalPlayers) * 100, 0);
      expect(t.count, id).toBeGreaterThan(0);
    }
    // 같은 family 안에서는 컷오프가 높을수록 인원이 적다
    const byFamily = (family: string) =>
      Object.values(cfg.badges)
        .filter((t) => t.family === family)
        .sort((a, b) => a.min - b.min);
    for (const family of ["hr_otf", "hr_g"]) {
      const list = byFamily(family);
      for (let i = 1; i < list.length; i += 1) {
        expect(list[i].count).toBeLessThan(list[i - 1].count);
      }
    }
  });

  it("원영식(WOLVES #17) 2018~2026 실제 시즌 데이터 — 장외홈런 5+(6개, 상위 0.9%) 하나만 남는다", () => {
    const playerId = "1VI4ULP7M2BG000000U840Y";
    const dir = "public/data/web/seasons";
    const years = Array.from({ length: 19 }, (_, i) => 2008 + i);
    const seasons: Season[] = years.flatMap((year) => {
      const data = JSON.parse(readFileSync(`${dir}/${year}.json`, "utf8"));
      return (data.b as any[])
        .filter((r) => r.player_id === playerId)
        .map((r) => ({
          year: String(r.season),
          team: r.team,
          league: r.league_name,
          hrOtf: r.hr_otf,
          hrG: r.hr_g,
          pa: r.pa,
          officialQualified: r.qualification?.qualified ?? null,
        }));
    });
    expect(seasons).toHaveLength(8);

    const badges = evaluatePlayerBadges({
      playerId,
      type: "BATTER",
      seasons,
      batters: [],
      pitchers: [],
      mvpCount: 0,
    });
    expect(badges.map((b) => b.id)).toEqual(["hr_otf_5"]);
    expect(badges[0].label).toBe("장외홈런 5+");
    // 장외 6 · G홈런 1(미달) · 팀 최다 4시즌(야마하) · 6시즌 출전 · 영서 2시즌 → 어느 커리어 배지도 미달
    expect(badges[0].desc).toContain("전체 상위 0.9%");
    expect(badges.map((b) => b.label)).not.toContain("G홈런 헌터 (1)");
    expect(badges.map((b) => b.label)).not.toContain("양대리그 경험");
  });
});
