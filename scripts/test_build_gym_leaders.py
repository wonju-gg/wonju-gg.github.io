#!/usr/bin/env python3
"""시즌 타이틀 빌더(build_gym_leaders.py) 하드닝 단위 테스트 (2026-12-29).

  · ERA(asc) 0.00 투수 정상 포함 (v <= 0 필터 버그 수정)
  · 표시 반올림으로 0 이 되는 격차 → '미세 차'
  · 2위 없음(단독 선두 · 전원 동률) → challenger None 카드 살림 (gapDisplay 단독 선두/공동 선두)
  · 시즌 0개 RuntimeError · totalGyms 0 Fail-Closed · 내용 동일 noop · 원자적 쓰기
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import build_gym_leaders as bl  # noqa: E402


def brow(pid, name, team="T", *, h=0, ab=0, d2=0, d3=0, hr=0, bb=0, hbp=0, sf=0, sb=0, g=5, pa=30, qualified=True):
    return {
        "season": 2027, "league_name": "북원리그", "player_id": pid, "name": name, "team": team,
        "g": g, "pa": pa, "ab": ab, "h": h, "d2": d2, "d3": d3, "hr": hr, "rbi": 0, "r": 0,
        "bb": bb, "hbp": hbp, "so": 0, "sb": sb, "sf": sf, "ibb": 0,
        "qualification": {"qualified": qualified},
    }


def prow(pid, name, team="T", *, outs=12, er=0, so=0, w=0, qualified=True):
    return {
        "season": 2027, "league_name": "북원리그", "player_id": pid, "name": name, "team": team,
        "g": 5, "outs": outs, "er": er, "r": er, "h": 3, "hr": 0, "bb": 1, "ibb": 0, "hbp": 0,
        "so": so, "w": w, "l": 0, "sv": 0, "hld": 0,
        "qualification": {"qualified": qualified}, "era_eligible": qualified,
    }


class GymLeadersFixture(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = self.root / "data"
        self.data.mkdir()
        self.hr_path = self.root / "hr_breakdown.json"
        self.alias_path = self.root / "aliases.json"
        self.out = self.data / "gym_leaders.json"
        self.patchers = [
            mock.patch.object(bl, "DATA", self.data),
            mock.patch.object(bl, "HR_BREAKDOWN_PATH", self.hr_path),
            mock.patch.object(bl, "ALIAS_PATH", self.alias_path),
            mock.patch.object(bl, "OUT_PATH", self.out),
        ]
        for p in self.patchers:
            p.start()
            self.addCleanup(p.stop)

    def write_data(self, batters, pitchers, hr=None):
        (self.data / "batter_seasons.json").write_text(json.dumps(batters, ensure_ascii=False), encoding="utf-8")
        (self.data / "pitcher_seasons.json").write_text(json.dumps(pitchers, ensure_ascii=False), encoding="utf-8")
        self.hr_path.write_text(json.dumps(hr or {}, ensure_ascii=False), encoding="utf-8")

    def standard(self):
        batters = [
            brow("B1", "타자1", h=300, ab=1000, sb=5, hr=2),   # AVG .300 · 총 홈런 2 (공동 1위)
            brow("B2", "타자2", h=2999, ab=10000, hr=2),        # AVG .2999 → 격차 0.0001 (반올림 0.000) · 총 홈런 2 (공동 1위)
        ]
        pitchers = [
            prow("P1", "투수1", outs=12, er=0, so=10, w=2),            # ERA 0.00 · 최다승 단독
            prow("P2", "투수2", outs=12, er=2, so=5, w=0),             # ERA 3.50
            prow("P3", "투수3", outs=12, er=1, so=3, w=0, qualified=False),  # ERA 1.75 (규정 미달)
        ]
        hr = {
            "B1|2027|북원": {"otf": 2, "g": 0},
            "B2|2027|북원": {"otf": 2, "g": 0},  # 장외홈런 2명 동률 · 2위 없음 → 공동 선두
        }
        return batters, pitchers, hr


class BuilderHardeningTest(GymLeadersFixture):
    def test_era_zero_is_included_and_ranks_first(self):
        self.write_data(*self.standard())
        b = bl.Builder(quiet=True)
        data = b.build()
        gyms = {g["statKey"]: g for g in data["leagues"]["bukwon"]["gyms"]}
        era = gyms["era7"]
        self.assertEqual(era["champion"]["playerId"], "P1")
        self.assertEqual(era["champion"]["displayValue"], "0.00")
        self.assertEqual(era["champion"]["value"], 0.0)
        self.assertEqual(era["challenger"]["playerId"], "P2")  # 규정 미달 P3 는 ERA 자격 없음 → 제외
        self.assertEqual(era["challenger"]["displayValue"], "3.50")

    def test_solo_leader_card_is_kept_with_null_challenger(self):
        self.write_data(*self.standard())
        data = bl.Builder(quiet=True).build()
        gyms = {g["statKey"]: g for g in data["leagues"]["bukwon"]["gyms"]}
        for key in ("w", "sb"):
            with self.subTest(stat=key):
                g = gyms[key]
                self.assertEqual(g["champion"]["playerId"], "P1" if key == "w" else "B1")
                self.assertIsNone(g["challenger"])
                self.assertEqual(g["gapDisplay"], "단독 선두")
                self.assertEqual(g["dangerLevel"], "safe")
                self.assertEqual(g["dangerLabel"], "단독 선두")
                self.assertFalse(g["isTie"])

    def test_all_tie_without_second_place_is_co_leader(self):
        self.write_data(*self.standard())
        data = bl.Builder(quiet=True).build()
        gyms = {g["statKey"]: g for g in data["leagues"]["bukwon"]["gyms"]}
        hr = gyms["hr"]  # SSOT 총 홈런 1부문 (장외/그라운드 분리 폐기)
        self.assertTrue(hr["isTie"])
        self.assertEqual(len(hr["coChampions"]), 2)
        self.assertIsNone(hr["challenger"])
        self.assertEqual(hr["gapDisplay"], "공동 선두")

    def test_rounded_zero_gap_displays_micro_gap(self):
        self.write_data(*self.standard())
        data = bl.Builder(quiet=True).build()
        gyms = {g["statKey"]: g for g in data["leagues"]["bukwon"]["gyms"]}
        avg = gyms["avg"]
        self.assertEqual(avg["champion"]["playerId"], "B1")
        self.assertEqual(avg["challenger"]["playerId"], "B2")
        self.assertEqual(avg["gap"], 0.0)
        self.assertEqual(avg["gapDisplay"], "미세 차")
        self.assertEqual(avg["dangerLevel"], "tight")

    def test_summary_lines_handles_null_challenger(self):
        self.write_data(*self.standard())
        b = bl.Builder(quiet=True)
        data = b.build()
        text = "\n".join(b.summary_lines(data))
        self.assertIn("2위 없음 (단독 선두)", text)
        self.assertIn("2위 없음 (공동 선두)", text)

    def test_empty_seasons_raises_runtime_error(self):
        self.write_data([], [])
        with self.assertRaises(RuntimeError):
            bl.Builder(quiet=True)

    def test_rules_note_mentions_innings_and_minimum_appearances(self):
        self.assertIn("규정이닝·최소등판", bl.RULES_NOTE)


class MainGuardTest(GymLeadersFixture):
    def _main(self, argv=("--quiet",)):
        buf = io.StringIO()
        with mock.patch.object(sys, "argv", ["build_gym_leaders.py", *argv]), contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
            code = bl.main()
        return code, buf.getvalue()

    def test_writes_then_noop_and_atomic(self):
        self.write_data(*self.standard())
        code, out = self._main()
        self.assertEqual(code, 0)
        self.assertTrue(self.out.exists())
        self.assertFalse(self.out.with_suffix(".json.tmp").exists())
        before = self.out.read_bytes()
        code, out = self._main(())  # 요약 출력 켜기 → noop 문구 확인
        self.assertEqual(code, 0)
        self.assertIn("[noop]", out)
        self.assertEqual(self.out.read_bytes(), before)

    def test_zero_gyms_fail_closed_keeps_existing_file(self):
        self.write_data(*self.standard())
        self.assertEqual(self._main()[0], 0)
        before = self.out.read_bytes()
        # 타이틀 0개 데이터로 교체 (자격자 없음 · 기록 0)
        self.write_data([brow("X", "무기록", h=0, ab=0, qualified=False)], [])
        code, out = self._main()
        self.assertEqual(code, 1)
        self.assertIn("0개", out)
        self.assertEqual(self.out.read_bytes(), before)

    def test_zero_gyms_with_allow_empty_skips_and_returns_0(self):
        self.write_data(*self.standard())
        self.assertEqual(self._main()[0], 0)
        before = self.out.read_bytes()
        self.write_data([brow("X", "무기록", h=0, ab=0, qualified=False)], [])
        code, out = self._main(("--quiet", "--allow-empty"))
        self.assertEqual(code, 0)
        self.assertIn("[skip]", out)
        self.assertEqual(self.out.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
