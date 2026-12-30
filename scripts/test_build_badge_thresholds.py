#!/usr/bin/env python3
"""통계 기반 배지 컷오프 스크립트 단위 테스트.

합성 데이터로 엔진 규칙(규정타석·규정이닝 겸업, 원클럽맨, 시즌 출전, 양대리그)과
등급 밴드 계산을 검증한다. (실데이터 의존 테스트는 두지 않는다 — 주간 데이터 갱신이
배포 테스트를 막지 않도록.)
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import build_badge_thresholds as bt  # noqa: E402


def bat(pid: str, season: int, league: str = "북원리그", team: str = "A팀", **kw) -> dict:
    row = {"player_id": pid, "season": season, "league_name": league, "team": team, "hr_otf": 0, "hr_g": 0}
    row.update(kw)
    return row


def pit(pid: str, season: int, qualified: bool = False, era: bool = False) -> dict:
    return {
        "player_id": pid,
        "season": season,
        "league_name": "북원리그",
        "team": "A팀",
        "qualification": {"qualified": qualified},
        "era_eligible": era,
    }


def add(pool: dict, row: dict) -> None:
    pool.setdefault(row["player_id"], []).append(row)


class TierBandTest(unittest.TestCase):
    def test_tier_boundaries(self):
        self.assertEqual(bt.tier_for(0.9), "rare")
        self.assertEqual(bt.tier_for(1.0), "rare")
        self.assertEqual(bt.tier_for(1.1), "elite")
        self.assertEqual(bt.tier_for(5.0), "elite")
        self.assertEqual(bt.tier_for(5.3), "top")
        self.assertEqual(bt.tier_for(10.0), "top")
        self.assertIsNone(bt.tier_for(10.1))
        self.assertIsNone(bt.tier_for(None))


class TwoWayRuleTest(unittest.TestCase):
    def test_same_season_qualified_both(self):
        b = [bat("p", 2026, qualification={"qualified": True}, pa=30)]
        p = [pit("p", 2026, qualified=True)]
        self.assertTrue(bt.is_two_way(b, p))

    def test_pa_and_outs_without_qualification_not_enough(self):
        b = [bat("p", 2026, qualification={"qualified": False}, pa=40)]
        p = [pit("p", 2026, qualified=False)]
        # 예전 기준(25타석 + 30아웃)은 이제 인정하지 않는다
        self.assertFalse(bt.is_two_way(b, p))

    def test_different_years_not_enough(self):
        b = [bat("p", 2025, qualification={"qualified": True})]
        p = [pit("p", 2026, qualified=True)]
        self.assertFalse(bt.is_two_way(b, p))

    def test_missing_side_not_enough(self):
        self.assertFalse(bt.is_two_way([], [pit("p", 2026, qualified=True)]))
        self.assertFalse(bt.is_two_way([bat("p", 2026, qualification={"qualified": True})], []))


class CollectAwardedTest(unittest.TestCase):
    def setUp(self):
        self.meta = {
            "a": {"hr_otf": 5, "hr_g": 3, "mvp_count": 0},
            "b": {"hr_otf": 4, "hr_g": 2, "mvp_count": 0},
            "c": {"hr_otf": 1, "hr_g": 0, "mvp_count": 1},
        }

    def test_hr_thresholds_use_players_meta_totals(self):
        self.assertEqual(bt.collect_awarded("hr_otf", 5, self.meta, {}, {}), {"a"})
        self.assertEqual(bt.collect_awarded("hr_otf", 2, self.meta, {}, {}), {"a", "b"})
        self.assertEqual(bt.collect_awarded("hr_otf", 1, self.meta, {}, {}), {"a", "b", "c"})
        self.assertEqual(bt.collect_awarded("hr_g", 3, self.meta, {}, {}), {"a"})
        self.assertEqual(bt.collect_awarded("hr_g", 1, self.meta, {}, {}), {"a", "b"})
        self.assertEqual(bt.collect_awarded("box_mvp", 1, self.meta, {}, {}), {"c"})

    def test_one_club_needs_same_team_seasons(self):
        batters: dict = {}
        for y in range(2015, 2022):  # 7시즌
            add(batters, bat("seven", y, team="한팀"))
        for y in range(2015, 2023):  # 8시즌
            add(batters, bat("eight", y, team="한팀"))
        for y in range(2015, 2019):  # 4시즌씩 두 팀
            add(batters, bat("split", y, team="A팀"))
            add(batters, bat("split", 2019 + (y - 2015), team="B팀"))
        self.assertEqual(bt.collect_awarded("one_club", 8, self.meta, batters, {}), {"eight"})

    def test_ten_years_counts_unique_seasons_only(self):
        batters: dict = {}
        for y in range(2010, 2019):  # 9시즌
            add(batters, bat("nine", y))
        for y in range(2010, 2020):  # 10시즌
            add(batters, bat("ten", y))
        # 같은 해 북원+영서 두 기록은 1시즌
        for y in range(2010, 2020):
            add(batters, bat("dup", y, league="북원리그"))
            add(batters, bat("dup", y, league="영서리그"))
        awarded = bt.collect_awarded("ten_years", 10, self.meta, batters, {})
        self.assertEqual(awarded, {"ten", "dup"})

    def test_both_leagues_needs_three_seasons_each(self):
        batters: dict = {}
        for y in range(2015, 2018):  # 북원 3시즌
            add(batters, bat("ok", y, league="북원리그"))
            add(batters, bat("short", y, league="북원리그"))
        for y in range(2015, 2018):  # 영서 3시즌
            add(batters, bat("ok", y, league="영서리그"))
        for y in range(2015, 2017):  # 영서 2시즌
            add(batters, bat("short", y, league="영서리그"))
        for y in range(2015, 2020):  # 토요리그는 세지 않는다
            add(batters, bat("short", y, league="토요리그"))
        self.assertEqual(bt.collect_awarded("both_leagues", 3, self.meta, batters, {}), {"ok"})

    def test_era_eligible_counts_only_pitchers_with_flag(self):
        pitchers: dict = {}
        add(pitchers, pit("q", 2026, qualified=True, era=True))
        add(pitchers, pit("n", 2026, qualified=False, era=False))
        self.assertEqual(bt.collect_awarded("era_eligible", 1, self.meta, {}, pitchers), {"q"})

    def test_two_way_is_per_player_across_pools(self):
        batters: dict = {}
        pitchers: dict = {}
        add(batters, bat("tw", 2026, qualification={"qualified": True}))
        add(pitchers, pit("tw", 2026, qualified=True))
        add(batters, bat("batonly", 2026, qualification={"qualified": True}))
        self.assertEqual(bt.collect_awarded("two_way", 1, self.meta, batters, pitchers), {"tw"})


class BuildConfigTest(unittest.TestCase):
    def test_build_config_counts_and_tiers(self):
        # 전체 4명 중 장외 5개 1명 → 25% → 10% 밖(tier None)
        meta = {
            "a": {"hr_otf": 5, "hr_g": 0, "mvp_count": 0},
            "b": {"hr_otf": 0, "hr_g": 0, "mvp_count": 0},
            "c": {"hr_otf": 0, "hr_g": 0, "mvp_count": 0},
            "d": {"hr_otf": 0, "hr_g": 0, "mvp_count": 0},
        }
        config, rows = bt.build_config(meta, {}, {})
        self.assertEqual(config["totalPlayers"], 4)
        self.assertEqual(config["badges"]["hr_otf_5"]["count"], 1)
        self.assertEqual(config["badges"]["hr_otf_5"]["topPct"], 25.0)
        self.assertIsNone(config["badges"]["hr_otf_5"]["tier"])
        self.assertTrue(all(r["count"] == 0 for r in rows if r["rule"]["family"] == "two_way"))

    def test_config_file_ids_match_rules(self):
        path = ROOT / "config" / "badge-thresholds.json"
        config = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(set(config["badges"].keys()), {r["id"] for r in bt.BADGE_RULES})
        self.assertGreater(config["totalPlayers"], 0)
        for badge_id, entry in config["badges"].items():
            self.assertEqual(set(entry.keys()), {"family", "min", "count", "topPct", "tier"}, badge_id)
            if entry["topPct"] is not None:
                # 파일 안에서 등급과 상위%가 서로 맞는지만 본다 — 데이터 갱신으로 깨지지 않도록
                self.assertEqual(entry["tier"], bt.tier_for(entry["topPct"]), badge_id)


if __name__ == "__main__":
    unittest.main()
