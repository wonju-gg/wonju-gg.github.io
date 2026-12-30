#!/usr/bin/env python3
"""티어 변동 스냅샷 빌더 단위 테스트 (2026-12-29 하드닝).

  · anchorWeek: 금 00:00 ~ 다음 주 목 23:59 KST → 같은 주 금요일 ISO 날짜
  · 토 21:00 저장 후 일 21:00 · 월 08:30 재실행 스킵(같은 anchorWeek) · --force · 새 주 금요일 갱신
  · 0명 Fail-Closed(기존 파일 보존 · return 1) · 내용 동일 noop · 원자적 쓰기(.tmp → os.replace)
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import build_tier_snapshot as ts  # noqa: E402

KST = ts.KST


def kst(y, m, d, hh=0, mm=0) -> datetime:
    return datetime(y, m, d, hh, mm, tzinfo=KST)


def sample_leagues(n_batter: int = 2) -> dict:
    return {
        "북원리그": {
            "BATTER": {f"p{i}": {"team": "T", "tier": "A", "score": 70.0, "rank": i + 1, "g": 3, "pa": 12} for i in range(n_batter)},
            "PITCHER": {"q1": {"team": "T", "tier": "B", "score": 60.0, "rank": 1, "g": 1, "outs": 12}},
        },
        "영서리그": {"BATTER": {}, "PITCHER": {}},
    }


class AnchorWeekTest(unittest.TestCase):
    def test_anchor_week_friday_to_thursday(self):
        cases = [
            (kst(2026, 12, 25, 0, 0), "2026-12-25"),  # 금 00:00 시작
            (kst(2026, 12, 26, 21, 0), "2026-12-25"),  # 토 21:00
            (kst(2026, 12, 27, 21, 0), "2026-12-25"),  # 일 21:00
            (kst(2026, 12, 28, 8, 30), "2026-12-25"),  # 월 08:30
            (kst(2026, 12, 31, 23, 59), "2026-12-25"),  # 목 23:59
            (kst(2027, 1, 1, 0, 0), "2027-01-01"),  # 다음 주 금요일 00:00 → 새 앵커
            (kst(2027, 3, 9, 9, 0), "2027-03-05"),  # 화요일
        ]
        for now, expected in cases:
            with self.subTest(now=now.isoformat()):
                self.assertEqual(ts.anchor_week(now), expected)

    def test_should_skip_for_anchor(self):
        prev = {"meta": {"anchorWeek": "2026-12-25"}}
        self.assertTrue(ts.should_skip_for_anchor(prev, "2026-12-25", False))
        self.assertFalse(ts.should_skip_for_anchor(prev, "2026-12-25", True))  # --force
        self.assertFalse(ts.should_skip_for_anchor(prev, "2027-01-01", False))  # 새 주
        self.assertFalse(ts.should_skip_for_anchor(None, "2026-12-25", False))
        self.assertFalse(ts.should_skip_for_anchor({}, "2026-12-25", False))  # anchorWeek 없음


class MainGuardTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name) / "nested" / "tier_snapshot_prev.json"

    def _run(self, now: datetime, argv: list[str], computed: dict):
        out, err = io.StringIO(), io.StringIO()
        patches = [
            mock.patch.object(ts, "OUT_PATH", self.out),
            mock.patch.object(ts, "find_node", return_value="/usr/bin/node"),
            mock.patch.object(ts, "_now_kst", return_value=now),
            mock.patch.object(ts, "compute_snapshot", return_value=computed),
            mock.patch.object(ts, "read_basis_date", return_value="2026-12-21"),
        ]
        with contextlib.ExitStack() as stack:
            for p in patches:
                stack.enter_context(p)
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = ts.main(argv)
        return code, out.getvalue(), err.getvalue()

    def test_saturday_saves_and_sunday_monday_skip(self):
        comp = {"season": "2026", "leagues": sample_leagues()}
        code, out, _ = self._run(kst(2026, 12, 26, 21, 0), [], comp)
        self.assertEqual(code, 0)
        saved = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(saved["meta"]["anchorWeek"], "2026-12-25")
        self.assertEqual(saved["meta"]["season"], "2026")
        before = self.out.read_bytes()
        self.assertFalse(self.out.with_suffix(".json.tmp").exists())
        self.assertIn("✅ 티어 스냅샷 저장", out)

        # 일 21:00 재실행 → 스킵(파일 바이트 동일)
        code, out, _ = self._run(kst(2026, 12, 27, 21, 0), [], {"season": "2026", "leagues": sample_leagues(3)})
        self.assertEqual(code, 0)
        self.assertIn("[skip]", out)
        self.assertEqual(self.out.read_bytes(), before)

        # 월 08:30 재실행 → 스킵
        code, out, _ = self._run(kst(2026, 12, 28, 8, 30), [], comp)
        self.assertEqual(code, 0)
        self.assertIn("[skip]", out)
        self.assertEqual(self.out.read_bytes(), before)

    def test_force_overwrites_same_week(self):
        comp = {"season": "2026", "leagues": sample_leagues()}
        self.assertEqual(self._run(kst(2026, 12, 26, 21, 0), [], comp)[0], 0)
        code, out, _ = self._run(kst(2026, 12, 27, 21, 0), ["--force"], {"season": "2026", "leagues": sample_leagues(3)})
        self.assertEqual(code, 0)
        self.assertNotIn("[skip]", out)
        saved = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(len(saved["leagues"]["북원리그"]["BATTER"]), 3)
        self.assertEqual(saved["meta"]["generatedAt"], kst(2026, 12, 27, 21, 0).isoformat(timespec="seconds"))

    def test_new_friday_week_overwrites_with_new_anchor(self):
        comp = {"season": "2026", "leagues": sample_leagues()}
        self.assertEqual(self._run(kst(2026, 12, 26, 21, 0), [], comp)[0], 0)
        code, out, _ = self._run(kst(2027, 1, 1, 9, 0), [], comp)
        self.assertEqual(code, 0)
        self.assertNotIn("[skip]", out)
        saved = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(saved["meta"]["anchorWeek"], "2027-01-01")

    def test_zero_players_fail_closed_keeps_existing_file(self):
        comp = {"season": "2026", "leagues": sample_leagues()}
        self.assertEqual(self._run(kst(2026, 12, 26, 21, 0), [], comp)[0], 0)
        before = self.out.read_bytes()
        empty = {"season": "2027", "leagues": {"북원리그": {"BATTER": {}, "PITCHER": {}}, "영서리그": {"BATTER": {}, "PITCHER": {}}}}
        code, out, err = self._run(kst(2027, 1, 2, 9, 0), [], empty)
        self.assertEqual(code, 1)
        self.assertEqual(self.out.read_bytes(), before)
        self.assertIn("0명", err)

    def test_identical_content_is_noop_even_with_force(self):
        comp = {"season": "2026", "leagues": sample_leagues()}
        self.assertEqual(self._run(kst(2026, 12, 26, 21, 0), [], comp)[0], 0)
        before = self.out.read_bytes()
        code, out, _ = self._run(kst(2026, 12, 27, 21, 0), ["--force"], {"season": "2026", "leagues": sample_leagues()})
        self.assertEqual(code, 0)
        self.assertIn("[noop]", out)
        self.assertEqual(self.out.read_bytes(), before)

    def test_print_does_not_write_file(self):
        comp = {"season": "2026", "leagues": sample_leagues()}
        code, out, _ = self._run(kst(2026, 12, 26, 21, 0), ["--print"], comp)
        self.assertEqual(code, 0)
        self.assertIn('"anchorWeek": "2026-12-25"', out)
        self.assertFalse(self.out.exists())

    def test_zero_players_without_existing_file_returns_1(self):
        empty = {"season": "2027", "leagues": {"북원리그": {"BATTER": {}, "PITCHER": {}}, "영서리그": {"BATTER": {}, "PITCHER": {}}}}
        code, _, err = self._run(kst(2027, 1, 2, 9, 0), [], empty)
        self.assertEqual(code, 1)
        self.assertFalse(self.out.exists())
        self.assertIn("0명", err)

    def test_zero_players_with_allow_empty_season_skips_and_returns_0(self):
        comp = {"season": "2026", "leagues": sample_leagues()}
        self.assertEqual(self._run(kst(2026, 12, 26, 21, 0), [], comp)[0], 0)
        before = self.out.read_bytes()
        empty = {"season": "2027", "leagues": {"북원리그": {"BATTER": {}, "PITCHER": {}}, "영서리그": {"BATTER": {}, "PITCHER": {}}}}
        code, out, _ = self._run(kst(2027, 3, 20, 21, 0), ["--allow-empty-season"], empty)
        self.assertEqual(code, 0)
        self.assertIn("[skip]", out)
        self.assertEqual(self.out.read_bytes(), before)

    def test_mjs_includes_2010_and_handles_empty_latest_season_file(self):
        src = (SCRIPTS / "build_tier_snapshot.mjs").read_text(encoding="utf-8")
        self.assertNotIn("f !== '2010.json'", src)
        self.assertIn("2008~2026", src)
        self.assertIn("b.length + p.length === 0", src)
        self.assertIn("console.log = (...a) => console.error(...a)", src)


if __name__ == "__main__":
    unittest.main()
