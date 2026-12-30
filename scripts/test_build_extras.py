#!/usr/bin/env python3
"""가을야구(포스트시즌) 통산 리더 — 기준별 TOP 목록 단위 테스트 (2026-12-31).

검증 핵심
  · 기준별 목록 7종(안타·타점·OPS·홈런·탈삼진·다승·ERA)이 각각 그 기준으로 정렬된다
  · OPS 는 30타석 이상, ERA 는 30아웃 이상만 (기존 규정 유지)
  · 동률은 다음 키로 안정 정렬된다 (실행마다 순위가 흔들리지 않는다)
  · 공개 데이터 public/data/playoff_summary.json — 전체·북원·영서 모두 7종 × 5명 이상 + outs 보존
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

import build_extras as be  # noqa: E402

TOP_FIELDS = (
    "battingTopHits",
    "battingTopRbi",
    "battingTopOps",
    "battingTopHr",
    "pitchingTopSo",
    "pitchingTopWins",
    "pitchingTopEra",
)


def _batter(pid: str, n: str, **kw):
    row = {"id": pid, "n": n, "g": 10, "pa": 50, "ab": 40, "h": 10, "d2": 0, "d3": 0, "hr": 0, "rbi": 5,
           "r": 5, "bb": 5, "hbp": 0, "so": 5, "sb": 0, "sf": 0, "avg": 0.25, "obp": 0.3, "slg": 0.35, "ops": 0.65}
    row.update(kw)
    return row


def _pitcher(pid: str, n: str, **kw):
    row = {"id": pid, "n": n, "g": 10, "outs": 90, "er": 20, "r": 25, "h": 30, "hr": 1, "bb": 10, "hbp": 1,
           "so": 20, "w": 2, "l": 2, "sv": 0, "ip": 30.0, "era7": 4.67, "whip": 1.33, "k7": 4.67}
    row.update(kw)
    return row


class PlayoffTopsTest(unittest.TestCase):
    def test_batting_boards_sorted_by_own_stat(self) -> None:
        b = [
            _batter("a", "에이", h=30, rbi=5, hr=5, pa=100, ops=1.0),
            _batter("b", "비", h=10, rbi=40, hr=1, pa=120, ops=0.8),
            _batter("c", "씨", h=20, rbi=10, hr=1, pa=130, ops=1.3),
            _batter("d", "디", h=5, rbi=30, hr=0, pa=20, ops=1.9),  # 30타석 미만 → OPS 제외
        ]
        tops = be._playoff_tops(b, [])
        self.assertEqual([r["n"] for r in tops["battingTopHits"]], ["에이", "씨", "비", "디"])
        self.assertEqual([r["n"] for r in tops["battingTopRbi"]], ["비", "디", "씨", "에이"])
        self.assertEqual([r["n"] for r in tops["battingTopHr"]], ["에이", "비", "씨", "디"])
        self.assertEqual([r["n"] for r in tops["battingTopOps"]], ["씨", "에이", "비"])
        self.assertNotIn("디", [r["n"] for r in tops["battingTopOps"]])

    def test_pitching_boards_sorted_by_own_stat(self) -> None:
        p = [
            _pitcher("a", "에이", so=60, w=3, outs=150, era7=3.0),
            _pitcher("b", "비", so=20, w=8, outs=120, era7=4.0),
            _pitcher("c", "씨", so=30, w=8, outs=120, era7=2.0),  # 다승 동률 → ERA 낮은 씨가 위
            _pitcher("d", "디", so=10, w=1, outs=20, era7=0.5),   # 30아웃 미만 → ERA 제외
        ]
        tops = be._playoff_tops([], p)
        self.assertEqual([r["n"] for r in tops["pitchingTopSo"]], ["에이", "씨", "비", "디"])
        self.assertEqual([r["n"] for r in tops["pitchingTopWins"]], ["씨", "비", "에이", "디"])
        self.assertEqual([r["n"] for r in tops["pitchingTopEra"]], ["씨", "에이", "비"])
        self.assertNotIn("디", [r["n"] for r in tops["pitchingTopEra"]])

    def test_ties_are_stable(self) -> None:
        # 같은 안타 20개 → 타석 많은 선수가 위 (결정적 순서)
        b = [_batter("z", "제트", h=20, pa=60), _batter("a", "에이", h=20, pa=90)]
        tops = be._playoff_tops(b, [])
        self.assertEqual([r["n"] for r in tops["battingTopHits"]], ["에이", "제트"])
        self.assertEqual([r["n"] for r in be._playoff_tops(list(reversed(b)), [])["battingTopHits"]], ["에이", "제트"])

    def test_public_json_has_all_seven_boards_for_each_scope(self) -> None:
        data = json.loads((be.PUB / "playoff_summary.json").read_text(encoding="utf-8"))
        blocks = {"전체": data, "북원": data["byLeague"]["북원"], "영서": data["byLeague"]["영서"]}
        for label, block in blocks.items():
            for field in TOP_FIELDS:
                rows = block.get(field) or []
                self.assertGreaterEqual(len(rows), 5, f"{label} {field}")
        # 탈삼진 1위는 아웃카운트가 있어야 이닝을 69.1 처럼 정확히 찍는다
        for label, block in blocks.items():
            for r in block["pitchingTopSo"][:5]:
                self.assertIsInstance(r.get("outs"), int, f"{label} {r.get('n')} outs")
                self.assertIsInstance(r.get("w"), int, f"{label} {r.get('n')} w")
        # 전체 최다 안타 1위(임병선 65)는 홈런 TOP 10 밖 — 기준별 목록이 아니면 누락된다
        self.assertEqual(data["battingTopHits"][0]["n"], "임병선")
        self.assertEqual(data["battingTopHits"][0]["h"], 65)
        self.assertNotIn("임병선", [r["n"] for r in data["battingTopHr"]])


if __name__ == "__main__":
    unittest.main()
