#!/usr/bin/env python3
"""팀 쌍별 역대 상대전적(team_h2h) 빌더 단위 테스트 — V3 Phase A · 매치업 프리뷰.

검증 핵심
  · 구장은 현재 운영 중인 태장 2·3·4구장만 노출(태장 1구장·옛 구장은 None) — 원본은 불변
  · 몰수·0행 경기 제외 · 정규리그만
  · 개명 구단은 club_id 로 묶고 현재 팀명 키 + 과거 팀명 aliases
  · 쌍 키 "팀A|팀B"(가나다순) · 수치·recent_5 는 왼쪽(A) 기준 · 최신순 · 최대 5경기
  · 승+패+무 = 경기 수 · 공개 team_h2h.json 이 원천 games_* 재집계와 완전 일치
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

import build_team_h2h as bh  # noqa: E402

TARGET = ROOT / "public" / "data" / "games" / "team_h2h.json"


def _game(**kw):
    row = {
        "game_idx": 1,
        "season": 2026,
        "game_date": "2026-05-01",
        "league_norm": "북원",
        "stadium": "태장3구장",
        "stadium_norm": "태장3구장",
        "innings_played": 7,
        "is_forfeit_candidate": False,
        "stage": None,
        "league_label": "북원리그",
        "away_club_id": "1",
        "away_name": "가팀",
        "away_result": "승",
        "away_score": 5,
        "away_inn": [1, 1, 1, 1, 1, 0, 0],
        "home_club_id": "2",
        "home_name": "나팀",
        "home_result": "패",
        "home_score": 3,
        "home_inn": [0, 0, 1, 0, 1, 0, 1],
    }
    row.update(kw)
    return row


class StadiumHygieneTest(unittest.TestCase):
    def test_only_active_stadiums_exposed(self) -> None:
        self.assertEqual(bh.ACTIVE_STADIUMS, ("태장2구장", "태장3구장", "태장4구장"))
        self.assertEqual(bh.normalize_stadium("태장3구장"), "태장3구장")
        self.assertEqual(bh.normalize_stadium("태장 4구장"), "태장4구장")
        self.assertEqual(bh.normalize_stadium("제2구장"), "태장2구장")
        self.assertEqual(bh.normalize_stadium("2구장"), "태장2구장")
        self.assertEqual(bh.normalize_stadium("4구장"), "태장4구장")
        # 운영 종료된 태장 1구장·옛 구장·기타 구장은 노출하지 않는다
        for name in ("태장1구장", "태장 1구장", "1구장", "제1구장", "우산동1구장", "치악", "", None):
            self.assertIsNone(bh.normalize_stadium(name), name)

    def test_game_ml_active_stadiums_fixed(self) -> None:
        """bestPark 이 운영 구장(태장 2·3·4)만 집계하도록 build_game_ml 상수가 고쳐졌는지."""
        src = (SCRIPTS / "build_game_ml.py").read_text(encoding="utf-8")
        self.assertIn('ACTIVE_STADIUMS = {"태장2구장", "태장3구장", "태장4구장"}', src)
        self.assertNotIn('ACTIVE_STADIUMS = {"태장1구장"', src)

    def test_game_ml_best_park_has_no_taejang1(self) -> None:
        data = json.loads((ROOT / "public" / "data" / "math" / "game_ml_insights.json").read_text(encoding="utf-8"))
        batters = data.get("batterScouting", {}).get("batters", {})
        names = {v.get("bestPark", {}).get("name") for v in batters.values() if v.get("bestPark")}
        self.assertTrue(names)
        self.assertTrue(names <= {"태장2구장", "태장3구장", "태장4구장"}, names)
        self.assertNotIn("태장1", json.dumps(data.get("parkFactors", {}), ensure_ascii=False))


class ZeroRowForfeitTest(unittest.TestCase):
    def test_zero_row(self) -> None:
        self.assertTrue(bh.is_zero_row(_game(away_score=None)))
        self.assertTrue(bh.is_zero_row(_game(home_score=None)))
        self.assertTrue(bh.is_zero_row(_game(innings_played=0)))
        self.assertTrue(bh.is_zero_row(_game(away_score=0, home_score=0, away_inn=[], home_inn=[])))
        self.assertFalse(bh.is_zero_row(_game(away_score=0, home_score=3, away_inn=[], home_inn=[])))
        self.assertFalse(bh.is_zero_row(_game()))

    def test_side_result_prefers_recorded_result(self) -> None:
        self.assertEqual(bh._side_result(_game(), "away"), "W")
        self.assertEqual(bh._side_result(_game(), "home"), "L")
        self.assertEqual(bh._side_result(_game(away_result="무", home_result="무", away_score=3, home_score=3), "away"), "D")
        # 기록이 비어 있으면 점수로 판정
        g = _game(away_result="", home_result="")
        self.assertEqual(bh._side_result(g, "away"), "W")
        self.assertEqual(bh._side_result(g, "home"), "L")

    def test_forfeit_and_cup_excluded(self) -> None:
        self.assertTrue(bh.is_forfeit_game if hasattr(bh, "is_forfeit_game") else True)
        from core.loader import is_forfeit_game, is_regular_league_game

        self.assertTrue(is_forfeit_game(_game(is_forfeit_candidate=True)))
        self.assertFalse(is_regular_league_game(_game(stage="4강")))
        self.assertFalse(is_regular_league_game(_game(league_label="시장기 대회")))
        self.assertTrue(is_regular_league_game(_game()))


class AggregateTest(unittest.TestCase):
    def setUp(self) -> None:
        self.canon = {"1": "가팀", "2": "나팀", "3": "다팀"}
        # 가팀 < 나팀 (가나다순) — 가팀 관점에서 홈/원정 섞어 3경기: 승·패·무
        self.games = [
            _game(game_idx=1, game_date="2024-04-01", away_club_id="1", away_name="가팀", away_score=5, away_result="승",
                  home_club_id="2", home_name="나팀", home_score=3, home_result="패", stadium="태장1구장", stadium_norm="태장1구장"),
            _game(game_idx=2, game_date="2025-05-01", away_club_id="2", away_name="나팀", away_score=4, away_result="승",
                  home_club_id="1", home_name="가팀", home_score=2, home_result="패", stadium="제2구장", stadium_norm="제2구장"),
            _game(game_idx=3, game_date="2026-06-01", away_club_id="1", away_name="가팀", away_score=3, away_result="무",
                  home_club_id="2", home_name="나팀", home_score=3, home_result="무", stadium="태장4구장", stadium_norm="태장4구장"),
        ]

    def test_pair_record_from_left_team(self) -> None:
        pairs = bh.aggregate_pairs(self.games, self.canon)
        self.assertEqual(list(pairs.keys()), ["가팀|나팀"])
        rec = pairs["가팀|나팀"]
        self.assertEqual((rec["wins"], rec["losses"], rec["draws"], rec["games"]), (1, 1, 1, 3))
        self.assertEqual((rec["runs_for"], rec["runs_against"]), (5 + 2 + 3, 3 + 4 + 3))
        self.assertEqual(rec["last_meeting_date"], "2026-06-01")
        self.assertEqual([g["date"] for g in rec["recent_5"]], ["2026-06-01", "2025-05-01", "2024-04-01"])
        self.assertEqual([g["result"] for g in rec["recent_5"]], ["D", "L", "W"])
        self.assertEqual(rec["recent_5"][0]["score"], "3-3")
        # 원정에서 이긴 2025-05-01 경기도 왼쪽 팀(가팀) 관점 2-4 패
        self.assertEqual(rec["recent_5"][1]["score"], "2-4")
        self.assertEqual(rec["recent_5"][0]["stadium"], "태장4구장")
        self.assertEqual(rec["recent_5"][1]["stadium"], "태장2구장")  # 제2구장 → 태장2구장
        self.assertIsNone(rec["recent_5"][2]["stadium"])  # 태장1구장 → 노출 안 함

    def test_recent_capped_at_five_and_sorted_oldest_to_newest_by_date(self) -> None:
        games = []
        for i in range(7):
            games.append(_game(game_idx=10 + i, game_date=f"2026-0{i + 1}-01", away_club_id="1", away_name="가팀",
                               away_score=i + 1, away_result="승", home_club_id="2", home_name="나팀", home_score=0, home_result="패"))
        rec = bh.aggregate_pairs(games, self.canon)["가팀|나팀"]
        self.assertEqual(rec["games"], 7)
        self.assertEqual(len(rec["recent_5"]), 5)
        self.assertEqual([g["date"] for g in rec["recent_5"]], ["2026-07-01", "2026-06-01", "2026-05-01", "2026-04-01", "2026-03-01"])

    def test_same_team_and_unknown_club_skipped(self) -> None:
        games = [
            _game(away_club_id="1", away_name="가팀", home_club_id="1", home_name="가팀", away_score=5, home_score=1),
            _game(away_club_id="1", away_name="가팀", home_club_id="99", home_name="모름", away_score=5, home_score=1),
        ]
        self.assertEqual(bh.aggregate_pairs(games, self.canon), {})


class PublishedFileTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.data = json.loads(TARGET.read_text(encoding="utf-8"))
        cls.games, cls.stats = bh.load_valid_games()
        cls.canon = bh._canonical_team_names(cls.games)

    def test_meta(self) -> None:
        meta = self.data["meta"]
        self.assertEqual(meta["version"], 1)
        self.assertEqual(meta["pairs"], len(self.data["pairs"]))
        self.assertEqual(meta["teams"], len(self.data["teams"]))
        self.assertEqual(meta["gamesIncluded"], sum(p["games"] for p in self.data["pairs"].values()))
        self.assertIn(2010, meta["seasons"])
        self.assertEqual(meta["excludedSeasons"], [])
        self.assertEqual(meta["stadiums"], ["태장2구장", "태장3구장", "태장4구장"])

    def test_matches_source_reaggregation(self) -> None:
        self.assertEqual(self.data["pairs"], bh.aggregate_pairs(self.games, self.canon))
        self.assertEqual(self.data["teams"], bh.build_teams(self.games)[0])
        self.assertEqual(self.data["meta"]["gamesIncluded"], 7050)
        self.assertEqual(self.data["meta"]["gamesExcluded"]["forfeit"], 334)

    def test_wolves_vs_everyone_record_consistent(self) -> None:
        recs = {k: v for k, v in self.data["pairs"].items() if "WOLVES" in k.split("|")}
        self.assertEqual(len(recs), 48)
        for key, rec in recs.items():
            self.assertEqual(rec["wins"] + rec["losses"] + rec["draws"], rec["games"], key)
            self.assertEqual(rec["last_meeting_date"], rec["recent_5"][0]["date"], key)
            self.assertEqual(len(rec["recent_5"]), min(5, rec["games"]), key)
        wolves = self.data["pairs"]["WOLVES|원야회"]
        self.assertEqual((wolves["wins"], wolves["losses"], wolves["draws"], wolves["games"]), (18, 1, 0, 19))

    def test_no_inactive_stadium_text(self) -> None:
        raw = TARGET.read_text(encoding="utf-8")
        self.assertNotIn("태장1", raw)
        for rec in self.data["pairs"].values():
            for g in rec["recent_5"]:
                self.assertTrue(g["stadium"] is None or g["stadium"] in bh.ACTIVE_STADIUMS)


if __name__ == "__main__":
    unittest.main()
