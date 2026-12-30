#!/usr/bin/env python3
"""배치 2단계 하드닝 단위 테스트 (2026-12-29).

대상: pipeline · build_web_bundles · build_sharded_data · build_monthly_mvp · game_mvp ·
parse_schedule_html · parse_batter_html · parse_pitcher_html · parse_boxscore_html ·
build_recent_form · build_player_splits · build_gold_glove · build_hall_of_fame ·
build_badges · crawl_team_rankings · core/contracts · core/loader
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

KST = timezone(timedelta(hours=9))


class PipelineTest(unittest.TestCase):
    def test_build_order_contains_gym_monthly_and_lineup_before_badges(self):
        import pipeline

        order = list(pipeline.BUILD_ORDER)
        self.assertIn("build_gym_leaders.py", order)
        self.assertIn("build_monthly_mvp.py", order)
        self.assertLess(order.index("build_lineup_defense.py"), order.index("build_badges.py"))
        self.assertNotIn("build_wrapped_2026.py", order)

    def test_no_args_returns_2(self):
        import pipeline

        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            self.assertEqual(pipeline.main([]), 2)

    def test_run_script_timeout_and_stderr_preserved(self):
        import pipeline

        def raise_timeout(*a, **k):
            raise pipeline.subprocess.TimeoutExpired(cmd="x", timeout=300, stderr=b"boom stderr")

        buf = io.StringIO()
        with mock.patch.object(pipeline.subprocess, "run", side_effect=raise_timeout), contextlib.redirect_stderr(buf), contextlib.redirect_stdout(io.StringIO()):
            ok = pipeline._run_script("dummy.py")
        self.assertFalse(ok)
        self.assertIn("시간 초과", buf.getvalue())
        self.assertIn("boom stderr", buf.getvalue())

    def test_build_manifest_noop_and_atomic(self):
        import pipeline
        from core.contracts import CoreContract

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        data = Path(tmp.name) / "data"
        (data / "games").mkdir(parents=True)
        (data / "games" / "a.json").write_text('{"meta": {"x": 1}, "rows": [1, 2]}', encoding="utf-8")
        contract = CoreContract(key="a", path="games/a.json", required_keys=("meta", "rows"))
        manifest_path = data / "manifest.json"
        with (
            mock.patch.object(pipeline, "DATA", data),
            mock.patch.object(pipeline, "MANIFEST_PATH", manifest_path),
            mock.patch.object(pipeline, "CONTRACTS", (contract,)),
            mock.patch.object(pipeline, "EXCLUDED_SEASONS", frozenset({2010})),
        ):
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                self.assertEqual(pipeline.build_manifest(), 0)
            first = manifest_path.read_text(encoding="utf-8")
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                self.assertEqual(pipeline.build_manifest(), 0)
            self.assertIn("[noop]", buf.getvalue())
            self.assertEqual(first, manifest_path.read_text(encoding="utf-8"))
            self.assertFalse(manifest_path.with_name("manifest.json.tmp").exists())


class ContractsLoaderTest(unittest.TestCase):
    def test_contract_read_json_rejects_non_finite(self):
        from core import contracts as c

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        p = Path(tmp.name) / "bad.json"
        p.write_text('{"x": NaN}', encoding="utf-8")
        with self.assertRaises(ValueError):
            c._read_json(p)

    def test_contract_hall_of_fame_label_not_shadowed_and_registered(self):
        from core import contracts as c

        keys = {x.key for x in c.CONTRACTS}
        for k in ("gym_leaders", "monthly_mvp", "schedule_upcoming"):
            self.assertIn(k, keys)
        cc = c.CONTRACT_BY_KEY["schedule_upcoming"]
        self.assertFalse(cc.in_manifest)
        hof = c.CONTRACT_BY_KEY["hall_of_fame"]
        # 2010 시즌이 포함된 19시즌(2010 골든글러브·타이틀 포함)은 정상, 2010 이 빠지면 계약 위반
        data = {
            "meta": {"seasons": ["2026", "2010"], "excludedSeasons": []},
            "legends": {"batters": [{"name": "x", "gg": ["2010 북원"], "titles": []}], "pitchers": []},
        }
        self.assertEqual(c._check_2010_rule(hof, data), [])
        missing = {"meta": {"seasons": ["2026"], "excludedSeasons": []}, "legends": {"batters": [], "pitchers": []}}
        errs = c._check_2010_rule(hof, missing)
        self.assertTrue(any("2010" in e for e in errs), errs)

    def test_loader_regular_and_forfeit_status(self):
        from core import loader

        cup = {"league_label": "북원리그 시장기", "league_norm": "원주시장기", "stage": None}
        po = {"league_label": "북원리그", "stage": "결승"}
        reg = {"league_label": "북원리그", "league_norm": "북원", "stage": None}
        self.assertFalse(loader.is_regular_league_game(cup))
        self.assertFalse(loader.is_regular_league_game(po))
        self.assertTrue(loader.is_regular_league_game(reg))
        self.assertTrue(loader.is_forfeit_game({"status": "forfeit"}))
        self.assertTrue(loader.is_forfeit_game({"status": " Forfeit "}))
        self.assertFalse(loader.is_forfeit_game({"status": "completed"}))


class ShardedAndBundlesTest(unittest.TestCase):
    def test_web_bundle_helpers(self):
        import build_web_bundles as b

        full = b.resolve_full_hr_seasons(Path("/nonexistent"), Path("/nonexistent"))
        self.assertIn("2010", full)
        self.assertIn("2026", full)

        # hr null → 0 치환 차단 (분리 키 미기록)
        row = {"player_id": "P", "season": 2026, "league_name": "북원리그", "hr": None}
        out = b.strip_batter(row, {("P", "2026", "북원"): (1, 0)}, {}, full)
        self.assertNotIn("hr_otf", out)
        # 분리 집계가 총 홈런을 넘으면 잘못 클램핑하지 않고 보류
        row2 = {"player_id": "P", "season": 2026, "league_name": "북원리그", "hr": 1}
        out2 = b.strip_batter(row2, {("P", "2026", "북원"): (3, 1)}, {}, full)
        self.assertNotIn("hr_otf", out2)

        pit = {"player_id": "P", "outs": 10, "qualification": {"required_outs": 9, "qualified": True, "min_appearances": 1, "era_eligible": True, "basis": "x"}}
        sp = b.strip_pitcher(pit)
        self.assertEqual(sp["qualification"].get("min_appearances"), 1)
        self.assertIs(sp["qualification"].get("era_eligible"), True)
        self.assertNotIn("basis", sp["qualification"])

    def test_sharded_helpers_and_fail_closed(self):
        import build_sharded_data as s

        self.assertIsNone(s.normalize_back_number(True))
        self.assertIsNone(s.normalize_back_number(False))
        self.assertEqual(s.normalize_back_number("17"), 17)
        with self.assertRaises(ValueError):
            s.dump_compact({"x": float("nan")})
        self.assertEqual(s._safe_spray_prefix("../A"), "__")

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        web = root / "web"
        seasons = web / "seasons"
        web.mkdir()
        (web / "seasons_recent.json").write_text(json.dumps({"cutoffYear": 2025, "b": [{"player_id": "A", "season": 2026}], "p": []}), encoding="utf-8")
        (web / "seasons_archive.json").write_text(json.dumps({"cutoffYear": 2025, "b": [{"player_id": "A", "season": 2026}], "p": []}), encoding="utf-8")
        with mock.patch.object(s, "WEB_DIR", web), mock.patch.object(s, "SEASONS_DIR", seasons):
            with self.assertRaises(RuntimeError):
                s.build_seasons()  # recent ↔ archive 연도 겹침
        # 2008~2026 19시즌 연속 — 2010 도 포함된다
        (web / "seasons_archive.json").write_text(json.dumps({"b": [{"player_id": "A", "season": 2010}], "p": []}), encoding="utf-8")
        with mock.patch.object(s, "WEB_DIR", web), mock.patch.object(s, "SEASONS_DIR", seasons):
            index, buckets = s.build_seasons()
        self.assertIn(2010, index["years"])
        # 제외 시즌 규칙은 향후 다른 시즌을 제외할 때 그대로 동작한다
        with mock.patch.object(s, "WEB_DIR", web), mock.patch.object(s, "SEASONS_DIR", seasons), mock.patch.object(
            s, "EXCLUDED_YEARS", frozenset({2010})
        ):
            with self.assertRaises(RuntimeError):
                s.build_seasons()

        # spray: 기존 샤드 존재 + 원천 누락 → Fail-Closed / 빈 {} → Fail-Closed
        spray_dir = root / "spray"
        spray_dir.mkdir()
        (spray_dir / "aa.json").write_text("{}", encoding="utf-8")
        with mock.patch.object(s, "SPRAY_DIR", spray_dir), mock.patch.object(s, "SPRAY_SRC", root / "missing.json"):
            with self.assertRaises(RuntimeError):
                s.build_spray_shards()
        empty_src = root / "spray_summary.json"
        empty_src.write_text("{}", encoding="utf-8")
        with mock.patch.object(s, "SPRAY_DIR", spray_dir), mock.patch.object(s, "SPRAY_SRC", empty_src):
            with self.assertRaises(RuntimeError):
                s.build_spray_shards()


class MonthlyMvpTest(unittest.TestCase):
    def test_month_of_requires_same_year(self):
        import build_monthly_mvp as m

        self.assertIsNone(m._month_of({"game_date": "2025-04-01"}, 2026))
        self.assertEqual(m._month_of({"game_date": "2026-04-01"}, 2026), (2026, 4))
        self.assertEqual(m._month_of({"month": 3}, 2027), (2027, 3))

    def test_round_half_up_micro(self):
        import build_monthly_mvp as m

        self.assertEqual(m._round_half_up(2.5), 3)
        self.assertEqual(m._round_half_up(2.4999999999999996), 3)
        self.assertEqual(m._round_half_up_2(2.675), 2.68)

    def test_collect_excludes_stage_cup_and_er_none(self):
        import build_monthly_mvp as m

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        games_dir = Path(tmp.name)
        games = [
            {"game_idx": 1, "season": 2027, "game_date": "2027-04-03", "league_norm": "북원", "stage": None,
             "home_club_id": "11", "home_name": "H", "away_club_id": "22", "away_name": "A"},
            {"game_idx": 2, "season": 2027, "game_date": "2027-04-04", "league_norm": "북원", "stage": "결승",
             "home_club_id": "11", "home_name": "H", "away_club_id": "22", "away_name": "A"},
            {"game_idx": 3, "season": 2027, "game_date": "2027-04-05", "league_label": "북원리그 시장기", "league_norm": "원주시장기", "stage": None,
             "home_club_id": "11", "home_name": "H", "away_club_id": "22", "away_name": "A"},
        ]
        bat = [
            {"game_idx": 1, "player_id": "B1", "name": "타자", "club_id": "", "side": "home", "pa": 4, "ab": 3, "h": 2, "d2": 1, "d3": 0, "hr": 0, "bb": 1, "hbp": 0, "sf": 0, "rbi": 1, "r": 1, "sb": 0},
            {"game_idx": 2, "player_id": "B2", "name": "스테이지", "club_id": "11", "side": "home", "pa": 4, "ab": 3, "h": 3, "d2": 0, "d3": 0, "hr": 1, "bb": 1, "hbp": 0, "sf": 0, "rbi": 1, "r": 1, "sb": 0},
            {"game_idx": 3, "player_id": "B3", "name": "컵대회", "club_id": "11", "side": "home", "pa": 4, "ab": 3, "h": 3, "d2": 0, "d3": 0, "hr": 1, "bb": 1, "hbp": 0, "sf": 0, "rbi": 1, "r": 1, "sb": 0},
        ]
        pit = [
            {"game_idx": 1, "player_id": "P1", "name": "결측투수", "club_id": "", "side": "home", "outs": 9, "er": None, "r": 0, "h": 1, "hr": 0, "bb": 0, "hbp": 0, "so": 5, "bf": 12},
            {"game_idx": 1, "player_id": "P2", "name": "정상투수", "club_id": "11", "side": "home", "outs": 9, "er": 1, "r": 1, "h": 1, "hr": 0, "bb": 1, "hbp": 0, "so": 4, "bf": 12},
        ]
        (games_dir / "games_2027.json").write_text(json.dumps(games), encoding="utf-8")
        (games_dir / "game_bat_2027.json").write_text(json.dumps(bat), encoding="utf-8")
        (games_dir / "game_pit_2027.json").write_text(json.dumps(pit), encoding="utf-8")
        with mock.patch.object(m, "OUT_GAMES", games_dir):
            b = m.MonthlyMvpBuilder([2027])
            data = b.build()
        months = data["months"]
        self.assertEqual(len(months), 1)
        lg = months[0]["leagues"]["bukwon"]
        # 스테이지·컵대회 기록은 제외
        self.assertEqual(lg["batter"]["name"], "타자")
        # 빈 club_id 투수/타자도 side 폴백 팀명
        self.assertEqual(lg["batter"]["team"], "H")
        # er None 투수는 0 치환하지 않고 제외
        self.assertEqual(lg["pitcher"]["name"], "정상투수")


class GameMvpTest(unittest.TestCase):
    def test_summary_includes_walks(self):
        import game_mvp as g

        line = g.batter_line({"name": "A", "ab": 0, "h": 0, "bb": 2, "hbp": 1, "rbi": 1, "r": 1})
        self.assertIn("사사구 3", g.batter_summary(line))

    def test_ground_hr_protected_from_clamp(self):
        import game_mvp as g

        # hr 총계 1 인데 PA 파싱은 장외 1 + 그라운드 1 → 그라운드를 보존하고 장외만 0 으로
        line = g.batter_line({
            "name": "A", "hr": 1,
            "pas_full": [{"outcome": "HR", "flags": ["OTF_HR"]}, {"outcome": "HR", "flags": ["ITPHR"]}],
        })
        self.assertEqual((line["hr_otf"], line["hr_ground"]), (0, 1))
        # hr_g 키(박스스코어 저장)도 인식
        line2 = g.batter_line({"name": "A", "hr": 1, "hr_otf": 0, "hr_g": 1})
        self.assertEqual((line2["hr_otf"], line2["hr_ground"]), (0, 1))

    def test_pick_mvp_batter_accepts_normalized_line(self):
        import game_mvp as g

        line = g.batter_line({"name": "A", "s1": 2, "ab": 3, "h": 2, "rbi": 2})
        picked = g.pick_mvp_batter([line])
        self.assertIsNotNone(picked)
        self.assertEqual(picked["name"], "A")

    def test_winning_pitcher_fallbacks(self):
        import game_mvp as g

        picked = g.pick_winning_pitcher([
            {"name": "완투", "result": "완봉승", "outs": 21, "h": 2, "so": 7, "r": 0, "back_number": "11"},
            {"name": "승리", "result": "승", "ip_str": "5", "h": 1, "so": 2, "r": 0},
        ])
        self.assertEqual(picked["name"], "완투")
        self.assertEqual(picked["summary"], "7이닝 2피안타 7삼진 0실점")
        self.assertEqual(picked["back_number"], "11")
        self.assertEqual(picked.get("result"), "완봉승")
        self.assertIsNone(g.pick_winning_pitcher([{"name": None, "result": None}, {"name": "패", "result": "패"}]))


class ScheduleParserTest(unittest.TestCase):
    def test_time_bucket_matches_boxscore_standard(self):
        import parse_schedule_html as s

        self.assertEqual(s.time_bucket("09:00"), "아침")
        self.assertEqual(s.time_bucket("10:00"), "오전")
        self.assertEqual(s.time_bucket("11:59"), "오전")
        self.assertEqual(s.time_bucket("12:00"), "오후")
        self.assertEqual(s.time_bucket("16:59"), "오후")
        self.assertEqual(s.time_bucket("17:00"), "저녁")

    def test_normalize_league_cup_priority_and_stage_keywords(self):
        import parse_schedule_html as s

        self.assertEqual(s.normalize_league("북원리그 시장기 대회")[0], "원주시장기")
        self.assertEqual(s.normalize_league("영서리그 협회장기")[0], "협회장기")
        self.assertEqual(s.normalize_league("북원리그 7강")[1], "7강")
        self.assertEqual(s.normalize_league("영서리그 PO 1차전")[1], "PO")
        self.assertEqual(s.normalize_league("북원리그 PS")[1], "PS")

    def test_negative_score_ignored(self):
        from bs4 import BeautifulSoup
        import parse_schedule_html as s

        div = BeautifulSoup('<div><a href="/club?club_idx=1"><span class="team_name">A</span><span class="score">-3</span></a></div>', "html.parser").div
        self.assertIsNone(s.parse_team_block(div)["score"])


class BatterPitcherParserTest(unittest.TestCase):
    def test_nested_table_stack(self):
        import parse_batter_html as b

        html = "<table><tr><td>outer</td></tr><tr><td><table><tr><td>inner</td></tr></table></td></tr></table>"
        p = b.TableParser()
        p.feed(html)
        texts = [[[c["text"] for c in row] for row in tbl] for tbl in p.tables]
        self.assertEqual(texts[0][0], ["outer"])
        self.assertEqual(len(p.tables), 2)
        # 안쪽 테이블은 자기 테이블에만 들어가고 바깥 행 컨텍스트는 복원된다
        self.assertEqual(p.tables[1][0][0]["text"], "inner")
        self.assertEqual(len(p.tables[0]), 2)

    def test_season_from_file_pagination(self):
        import parse_batter_html as b

        self.assertEqual(b.season_from_file(Path("batter_2026_p2.html"), {2025, 2026}), 2026)
        self.assertIsNone(b.season_from_file(Path("batter_2010.html"), {2011, 2012}))

    def test_pitcher_parse_innings_and_era_eligible(self):
        import parse_pitcher_html as p

        self.assertEqual(p.parse_innings_to_outs("12.1"), 37)
        self.assertEqual(p.parse_innings_to_outs("12 ⅓"), 37)
        self.assertEqual(p.parse_innings_to_outs("⅔"), 2)
        self.assertIsNone(p.parse_innings_to_outs("12.3"))
        self.assertIsNone(p.parse_innings_to_outs("-"))
        self.assertIsNone(p.parse_innings_to_outs(None))

    def test_pitcher_team_games_zero_not_era_eligible(self):
        import parse_pitcher_html as p

        html = (
            "<select id='group_code'><option value='37' selected>북원</option></select>"
            "<table><tr><th>선수명</th><th>팀명</th><th>이닝</th><th>자책</th><th>경기</th><th>팀경기수</th></tr>"
            "<tr><td><a href='?group_code=P1'>김투수</a></td><td><a href='?club_idx=1'>팀</a></td>"
            "<td>0</td><td>0</td><td>0</td><td>0</td></tr></table>"
        )
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        fp = Path(tmp.name) / "pitcher_2027_37.html"
        fp.write_text(html, encoding="utf-8")
        cfg = {
            "targetLeagueId": 146,
            "seasonRange": {"start": 2008, "end": 2027},
            "leagues": {"37": {"name": "북원리그"}},
            "gameRules": {"qualifiedMultiplier": 2, "eraMinAppearanceRatio": 0.5, "defaultEraInnings": 7},
            "tieBreakers": {},
        }
        rows = p.extract_rows(fp, cfg)
        self.assertEqual(len(rows), 1)
        self.assertFalse(rows[0]["era_eligible"])
        self.assertIsNone(rows[0]["era"])
        self.assertIsNone(rows[0]["whip"])
        self.assertIsNone(rows[0]["era_7"])
        self.assertEqual(rows[0]["outs"], 0)
        self.assertEqual(rows[0]["season"], 2027)

    def test_batter_extract_includes_2010(self):
        import parse_batter_html as b

        html = (
            "<select id='group_code'><option value='37' selected>북원</option></select>"
            "<table><tr><th>선수명</th><th>팀명</th><th>시즌</th><th>타석</th><th>타수</th><th>안타</th></tr>"
            "<tr><td><a href='?group_code=P1'>김타자</a></td><td><a href='?club_idx=1'>팀</a></td>"
            "<td>2010</td><td>10</td><td>9</td><td>3</td></tr></table>"
        )
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        fp = Path(tmp.name) / "batter_2010_37.html"
        fp.write_text(html, encoding="utf-8")
        cfg = {
            "targetLeagueId": 146,
            "seasonRange": {"start": 2008, "end": 2026},
            "leagues": {"37": {"name": "북원리그"}},
            "gameRules": {"qualifiedMultiplier": 2},
            "tieBreakers": {},
        }
        rows = b.extract_rows(fp, cfg)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["season"], 2010)
        self.assertEqual(rows[0]["name"], "김타자")


class BoxscoreParserTest(unittest.TestCase):
    def test_to_int_negative_and_is_itphr_running_typo(self):
        import parse_boxscore_html as b

        self.assertIsNone(b.to_int("-3"))
        self.assertEqual(b.to_int("12"), 12)
        pa = b.parse_single_pa("러닝홈런")
        self.assertEqual(pa["outcome"], "HR")
        self.assertIn("ITPHR", pa["flags"])
        hr_pa = b.parse_single_pa("좌월홈런")
        self.assertNotIn("ITPHR", hr_pa["flags"])

    def test_normalize_league_cup_priority(self):
        import parse_boxscore_html as b

        self.assertEqual(b.normalize_league("북원리그 원주시장기")[0], "원주시장기")
        self.assertEqual(b.normalize_league("영서리그 PS")[1], "PS")
        self.assertEqual(b.normalize_league("북원리그 7강")[1], "7강")

    def test_batting_table_cycle_excludes_ground_hr(self):
        from bs4 import BeautifulSoup
        import parse_boxscore_html as b

        html = """
        <table summary="타자">
          <tbody>
            <tr><th><span class="num">1</span><span class="position">중</span><a href="?group_code=P1">홍길동</a></th>
              <td class="round">중안</td><td class="round">2루타</td><td class="round">3루타</td><td class="round">우중월G홈</td>
              <td>4</td><td>4</td><td>1</td><td>1</td><td>0</td><td></td><td></td></tr>
            <tr><th><span class="num">2</span><span class="position">중</span><a href="?group_code=P2">김사이클</a></th>
              <td class="round">중안</td><td class="round">2루타</td><td class="round">3루타</td><td class="round">좌월홈런</td>
              <td>4</td><td>4</td><td>1</td><td>1</td><td>0</td><td></td><td></td></tr>
          </tbody>
        </table>"""
        table = BeautifulSoup(html, "html.parser").select_one("table")
        rows, _footer = b.parse_batting_table(table, "home")
        self.assertEqual(len(rows), 2)
        self.assertEqual((rows[0]["hr_otf"], rows[0]["hr_g"]), (0, 1))
        self.assertFalse(rows[0]["is_cycle"])
        self.assertEqual((rows[1]["hr_otf"], rows[1]["hr_g"]), (1, 0))
        self.assertTrue(rows[1]["is_cycle"])


class RecentFormSplitsGoldGloveTest(unittest.TestCase):
    def test_recent_form_helpers(self):
        import build_recent_form as r

        self.assertEqual(r._sort_date_key({"date_mmdd": "04.03", "time": "09:00", "game_idx": 5}, 2027), ("2027-04-03", "09:00", 5))
        self.assertEqual(r._opt_int(None), None)
        self.assertEqual(r._opt_int(""), None)
        self.assertEqual(r._opt_int("7"), 7)
        g = {"home_result": "", "away_result": "", "home_score": 5, "away_score": 3}
        self.assertEqual(r._game_result_fallback(g, True), "승")
        self.assertEqual(r._game_result_fallback(g, False), "패")
        self.assertEqual(r._game_result_fallback({"home_score": 3, "away_score": 3}, True), "무")

    def test_player_splits_helpers(self):
        import build_player_splits as s

        self.assertIn("EMPTY", s.NON_PA_CODES)
        self.assertIn("UNKNOWN", s.NON_PA_CODES)
        acc = s.new_pit()
        s.add_pit_row(acc, {"outs": 9, "er": None, "so": 2, "h": 1, "hr": 0, "bb": 0})
        self.assertEqual(acc["outs"], 9)
        self.assertEqual(acc["er_outs"], 0)
        s.add_pit_row(acc, {"outs": 6, "er": 1, "so": 1, "h": 1, "hr": 0, "bb": 0})
        self.assertEqual(acc["er_outs"], 6)
        self.assertEqual(s.pit_stadium_tuple(acc)[3], s.r_int(1 * 21 / 6))
        self.assertEqual(s._safe_prefix("../X"), "__")
        self.assertIsNone(s.build_pa_sequence([{"slot": None, "pas": [[1, "1B"]]}]))

    def test_gold_glove_error_event_and_dynamic_seasons(self):
        import build_gold_glove as g

        self.assertTrue(g.is_error_event([1, "ROE", None, "SS", None, None, [], [], "유실"]))
        self.assertTrue(g.is_error_event([1, "GB", None, "SS", None, "E6-1", [], [], "유땅[E6-1]"]))
        # 도루실패/도실 오탐 차단
        self.assertFalse(g.is_error_event([1, "1B", None, "LF", None, None, [], ["CS"], "좌안,도루실패,2루"]))
        self.assertFalse(g.is_error_event([1, "BB", None, None, None, None, [], ["CS"], "4구,도실,2루"]))
        # 비실책 대괄호 토큰(낫아웃[W]/[P], 땅볼 토큰, 주루 토큰)은 실책이 아니다
        self.assertFalse(g.is_error_event([2, "SO", None, None, None, "W", ["DTK"], [], "낫아웃+[W]"]))
        self.assertFalse(g.is_error_event([3, "SO", None, None, None, "P", ["DTK"], [], "낫아웃+[P]"]))
        self.assertFalse(g.is_error_event([2, "GB", "IF", "SS", "GB", "6-2-5-1", ["R"], ["BR_OUT"], "유땅R[6-2-5-1],주자아웃"]))
        self.assertFalse(g.is_error_event([1, "FC", "IF", "3B", None, "5-4", [], ["BR_OUT"], "3야선[5-4],주자아웃"]))
        # 실제 실책 코드 ^E[1-9] 는 ROE 가 아니어도 유지
        self.assertTrue(g.is_error_event([5, "FC", "IF", "3B", None, "E5-4", [], [], "3야선[E5-4]"]))
        self.assertTrue(g.is_error_event([4, "SO", None, None, None, "E2-3", ["DTK"], [], "낫아웃+[E2-3]"]))
        self.assertFalse(g.is_error_event([1, "GB", None, "SS", None, "e6-1", [], [], "유땅"]))
        self.assertIn(2010, g.SEASONS)
        self.assertEqual(g.league_of_text("2020 영서리그 클래식부"), "yeongseo")
        self.assertEqual(g.league_of_text("2019 첼린저부"), "yeongseo")
        # req_pa <= 0 가드
        out = g.merge_batter_season([{"player_id": "P", "pa": 0, "ab": 0, "qualification": {"required_pa": 0}}], {})
        self.assertFalse(out["P"]["qualified"])


class HallOfFameBadgesCrawlTest(unittest.TestCase):
    def test_completed_max_season_excludes_in_progress(self):
        import build_hall_of_fame as h

        now_mar = datetime(2027, 3, 15, tzinfo=KST)
        self.assertEqual(h.completed_max_season([2025, 2026, 2027], now=now_mar), 2026)
        now_nov = datetime(2027, 11, 2, tzinfo=KST)
        self.assertEqual(h.completed_max_season([2025, 2026, 2027], now=now_nov), 2027)

    def test_hof_zero_era_whip_titles(self):
        import build_hall_of_fame as h

        b = object.__new__(h.Builder)
        b.aliases = {}
        b.batter_rows = []
        b.pitcher_rows = [
            {"season": 2026, "league_name": "북원리그", "player_id": "P1", "name": "무자책", "league_id": 37,
             "outs": 21, "er": 0, "h": 0, "bb": 0, "w": 2, "l": 0, "so": 5, "sv": 0, "hld": 0, "r": 0, "hr": 0, "ibb": 0, "hbp": 0,
             "qualification": {"qualified": True}, "era_eligible": True},
            {"season": 2026, "league_name": "북원리그", "player_id": "P2", "name": "일반", "league_id": 37,
             "outs": 21, "er": 2, "h": 6, "bb": 2, "w": 1, "l": 0, "so": 4, "sv": 0, "hld": 0, "r": 2, "hr": 0, "ibb": 0, "hbp": 0,
             "qualification": {"qualified": True}, "era_eligible": True},
        ]
        _bt, pt = b.build_titles()
        self.assertIn("2026 북원 평균자책", pt.get("P1", []))
        self.assertIn("2026 북원 WHIP", pt.get("P1", []))

    def test_badges_taejang_filter(self):
        # bx_bat_stadium 최다 구장이 비-태장이어도 태장 75경기 이상이면 지박령 배지
        import build_badges as bb

        src = Path(bb.__file__).read_text(encoding="utf-8")
        self.assertIn("teajang = {k: v for k, v in counts.items() if str(k).startswith(\"태장\")}", src)
        # lineup_defense 부재 시 def 배지 생략(크래시 방지) 코드 존재
        self.assertIn("has_lineup_defense", src)

    def test_crawl_rankings_helpers(self):
        import crawl_team_rankings as c

        self.assertEqual(c.parse_innings("⅓"), (0.333, "⅓"))
        self.assertEqual(c.parse_innings_with_outs("⅔")[2], 2)
        self.assertEqual(c.parse_innings_with_outs("⅓")[2], 1)
        self.assertEqual(c.parse_innings_with_outs("93 ⅓")[2], 280)
        self.assertEqual(c.parse_innings_with_outs("78")[2], 234)
        self.assertIsNone(c.parse_innings_with_outs("93.1")[2])
        self.assertEqual(c.league_norm_of("북원리그 시장기"), "시장기")
        self.assertEqual(c.league_norm_of("영서리그"), "영서")
        self.assertTrue(c._is_valid_html(b"<html><body><table class='ranking_table'></table></body></html>", ("ranking_table",)))
        self.assertFalse(c._is_valid_html(b"<html><body>error</body></html>", ("ranking_table",)))
        self.assertTrue(c._is_valid_parts_json('{"result": true, "partList": []}'))
        self.assertFalse(c._is_valid_parts_json('{"result": true}'))
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(c.main([]), 2)
        self.assertGreaterEqual(c.DEFAULT_END_SEASON, 2027)

        class _Resp:
            status_code = 404
            history = []
            url = "https://www.gameone.kr/x"

        with self.assertRaises(c._StopCrawl) as cm:
            c._check_status(_Resp(), "https://www.gameone.kr/x")
        self.assertEqual(cm.exception.code, "http_404")

        class _Redir(_Resp):
            status_code = 200
            history = [object()]
            url = "https://www.gameone.kr/login"

        with self.assertRaises(c._StopCrawl) as cm2:
            c._check_status(_Redir(), "https://www.gameone.kr/league/record/content/offense")
        self.assertEqual(cm2.exception.code, "unexpected_redirect")


class Batch2AuditRegressionTest(unittest.TestCase):
    def test_crawl_team_rankings_two_thirds_fraction(self):
        import crawl_team_rankings as c

        self.assertEqual(c.parse_innings_with_outs("2/3"), (0.667, "2/3", 2))
        self.assertEqual(c.parse_innings_with_outs("1/3"), (0.333, "1/3", 1))
        self.assertEqual(c.parse_innings_with_outs("5 2/3"), (5.667, "5 2/3", 17))

    def test_batter_and_pitcher_pagination_league_context_and_nan(self):
        import parse_batter_html as pb
        import parse_pitcher_html as pp

        cfg = {"leagues": {"37": {"name": "북원리그"}, "38": {"name": "영서리그"}}}
        doc = '<select id="group_code"><option value="37" selected>북원리그</option></select>'
        self.assertEqual(pb.league_context(doc, Path("batter_2026_37_p2.html"), cfg), ("37", "북원리그"))
        self.assertEqual(pb.league_context(doc, Path("batter_2026_p2.html"), cfg), ("37", "북원리그"))
        self.assertEqual(pp.league_context(doc, Path("pitcher_2026_38_p2.html"), cfg), ("38", "영서리그"))
        self.assertEqual(pp.league_context(doc, Path("pitcher_2026_p2.html"), cfg), ("37", "북원리그"))

        for bad in ("NaN", "nan", "inf", "-Infinity"):
            self.assertIsNone(pb.parse_number(bad))
            self.assertIsNone(pp.parse_number(bad))

    def test_game_mvp_batter_line_preserves_pas_hr_when_hr_omitted(self):
        import game_mvp as gm

        line = gm.batter_line({"name": "홍길동", "ab": 3, "pas_full": [{"outcome": "HR", "flags": []}]})
        self.assertEqual(line["hr_otf"], 1)
        self.assertEqual(line["hr_total"], 1)

    def test_hall_of_fame_filters_gg_by_allowed_seasons(self):
        import build_hall_of_fame as hof

        b = hof.Builder.__new__(hof.Builder)
        b.aliases = {}
        b.seasons = [2025, 2026]
        b.gold_glove = {
            "leagues": {
                "bukwon": {
                    "seasons": {
                        "2026": {"pos": {"SS": [{"id": "P1"}]}},
                        "2027": {"pos": {"SS": [{"id": "P1"}]}},
                        "2010": {"pos": {"SS": [{"id": "P1"}]}},
                    }
                }
            }
        }
        wins = b.build_gold_glove_wins()
        self.assertEqual(wins.get("P1"), ["2026 북원 유격수"])

    def test_splits_prefix_matches_contracts_for_special_chars(self):
        import build_player_splits as bps
        from core import contracts as c

        for pid in ("A1", "-A", "!?99", "x", "00"):
            self.assertEqual(bps._safe_prefix(pid), c._split_prefix(pid))

    def test_lineup_defense_error_parser_matches_gold_glove(self):
        import build_gold_glove as gg
        import build_lineup_defense as ld

        cases = [
            [1, "ROE", None, "SS", None, "E6-3", None, None, "유실"],
            [1, "OUT", None, "SS", None, "W", None, None, "삼진"],
            [1, "OUT", None, "C", None, None, None, None, "땅볼,도루실패"],
            [1, "OUT", None, "2B", None, None, None, None, "도실"],
            [1, "SINGLE", None, "LF", None, "E7", None, None, "좌안"],
        ]
        for pa in cases:
            self.assertEqual(ld.is_error_event(pa), gg.is_error_event(pa), f"mismatch on {pa}")
        self.assertFalse(ld.is_error_event([1, "OUT", None, "2B", None, None, None, None, "도루실패"]))
        self.assertTrue(ld.is_error_event([1, "SINGLE", None, "LF", None, "E7", None, None, "좌안"]))

    def test_pipeline_upstream_order_and_playoffs_2027(self):
        import crawl_playoffs as cp
        import pipeline

        order = list(pipeline.BUILD_ORDER)
        self.assertLess(order.index("build_web_bundles.py"), order.index("build_lineup_defense.py"))
        self.assertLess(order.index("build_web_bundles.py"), order.index("build_recent_form.py"))
        self.assertLess(order.index("build_extras.py"), order.index("build_hall_of_fame.py"))
        self.assertGreaterEqual(cp.DEFAULT_END_SEASON, 2027)


if __name__ == "__main__":
    unittest.main()
