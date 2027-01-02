#!/usr/bin/env python3
"""check_data_integrity.py 하드닝 단위 테스트 (2026-12-29).

  · load_json NaN/Infinity 리터럴 원천 차단 (parse_constant)
  · 문자열 경계 검사 — 제외 시즌 규칙은 향후 다른 시즌을 제외할 때 그대로 동작('12011' 오탐 방지)
  · check_gym_leaders: 2027 개막 소표본(리그당 <= 8 · challenger null) 허용 · 2026 은 기존 16개 유지
  · check_schedule_upcoming: fetch_upcoming_schedule.validate_payload SSOT 재사용 (forfeit 무점수 허용)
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

import check_data_integrity as cdi  # noqa: E402


def gym_fixture(season: str) -> dict:
    """소표본 ERA 0.00 단독 선두 1개 타이틀(북원) + 영서 0개."""
    champ = {
        "playerId": "P1", "name": "무자책왕", "team": "T", "value": 0.0, "displayValue": "0.00",
        "playerType": "PITCHER", "qualified": True, "games": 2, "season": season,
    }
    gym = {
        "gymId": "bukwon-era7", "league": "bukwon", "leagueLabel": "북원리그", "statKey": "era7",
        "title": "방어율왕", "statLabel": "평균자책", "icon": "🛡️", "featuredGymLeader": True,
        "champion": champ, "coChampions": [champ], "isTie": False, "challenger": None,
        "gap": 0.0, "gapDisplay": "단독 선두", "dangerLevel": "safe", "dangerLabel": "단독 선두",
        "historyLine": "전년 기록 없음", "prevChampionName": None, "prevChampionId": None,
        "defended": False, "streak": 1,
    }
    return {
        "meta": {
            "version": 1, "generatedAt": "2027-01-01T00:00:00+09:00", "generatedBy": "scripts/build_gym_leaders.py",
            "season": season, "excludedSeasons": [], "forfeitExcluded": True,
            "rulesNote": "규정이닝·최소등판", "basisLabel": f"{season} 정규리그 기준",
            "totalGyms": 1, "updatedAt": "2027-01-01T00:00:00+09:00",
        },
        "leagues": {
            "bukwon": {"id": "bukwon", "name": "북원", "label": "북원리그 (2부)", "leagueLabel": "북원리그", "gyms": [gym]},
            "yeongseo": {"id": "yeongseo", "name": "영서", "label": "영서리그 (3부)", "leagueLabel": "영서리그", "gyms": []},
        },
    }


class IntegrityHardeningTest(unittest.TestCase):
    def setUp(self):
        self._errors = list(cdi.errors)
        self._checked = list(cdi.checked)
        cdi.errors.clear()
        cdi.checked.clear()

    def tearDown(self):
        cdi.errors[:] = self._errors
        cdi.checked[:] = self._checked

    def test_load_json_rejects_nan_and_infinity(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for literal in ("NaN", "Infinity", "-Infinity"):
            path = Path(tmp.name) / f"bad_{literal.strip('-')}.json"
            path.write_text('{"x": ' + literal + "}", encoding="utf-8")
            cdi.errors.clear()
            with contextlib.redirect_stdout(io.StringIO()):
                data = cdi.load_json(path, "bad.json")
            self.assertIsNone(data, literal)
            self.assertTrue(any("JSON 파싱 실패" in e and "비유한" in e for e in cdi.errors), cdi.errors)
        # 정상 JSON 은 통과
        ok = Path(tmp.name) / "ok.json"
        ok.write_text('{"x": 1.5}', encoding="utf-8")
        cdi.errors.clear()
        self.assertEqual(cdi.load_json(ok, "ok.json"), {"x": 1.5})
        self.assertEqual(cdi.errors, [])

    def test_mentions_excluded_season_respects_digit_boundaries(self):
        # 현재 제외 시즌이 없어 2010 은 정상 복원된 시즌 — 기본값은 항상 False
        self.assertFalse(cdi._mentions_excluded_season("2010년"))
        self.assertFalse(cdi._mentions_excluded_season("2010"))
        # 제외 시즌 규칙은 향후 다른 시즌을 제외할 때 그대로 동작한다
        with mock.patch.object(cdi, "EXCLUDED_YEAR_STRS", frozenset({"2011"})):
            self.assertTrue(cdi._mentions_excluded_season("2011년"))
            self.assertTrue(cdi._mentions_excluded_season("2011"))
            self.assertTrue(cdi._mentions_excluded_season("시즌2011"))
            self.assertFalse(cdi._mentions_excluded_season("12011"))
            self.assertFalse(cdi._mentions_excluded_season("20110"))
            self.assertFalse(cdi._mentions_excluded_season("120110"))
            self.assertFalse(cdi._mentions_excluded_season("2010"))

    def test_schedule_upcoming_uses_ssot_validator_for_forfeit_without_score(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        games_dir = Path(tmp.name)
        forfeit = {
            "id": "gameone-schedule-1", "league": "bukwon", "date": "2027-04-11", "dayLabel": "일",
            "time": "09:00", "stadium": "태장2구장", "home": "H", "away": "A", "status": "forfeit", "note": "몰수",
        }
        payload = {"season": 2027, "updatedAt": None, "sourceUrl": "https://www.gameone.kr/league/?lig_idx=146", "games": [forfeit]}
        (games_dir / "schedule_upcoming.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        with mock.patch.object(cdi, "GAMES", games_dir):
            cdi.check_schedule_upcoming()
        self.assertEqual(cdi.errors, [], cdi.errors)

        # completed 인데 점수 없음 → 실패 (SSOT 규칙 그대로)
        cdi.errors.clear()
        bad = dict(forfeit, status="completed")
        bad.pop("note")
        payload["games"] = [bad]
        (games_dir / "schedule_upcoming.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        with mock.patch.object(cdi, "GAMES", games_dir):
            cdi.check_schedule_upcoming()
        self.assertTrue(any("completed" in e for e in cdi.errors), cdi.errors)

    def test_gym_leaders_2027_small_sample_with_null_challenger_passes(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        games_dir = root / "public" / "data" / "games"
        games_dir.mkdir(parents=True)
        data_dir = root / "public" / "data"
        (data_dir / "batter_seasons.json").write_text("[]", encoding="utf-8")
        (data_dir / "pitcher_seasons.json").write_text(
            json.dumps([{
                "season": 2027, "league_name": "북원리그", "player_id": "P1", "name": "무자책왕", "team": "T",
                "g": 2, "outs": 12, "er": 0, "so": 5, "w": 1, "qualification": {"qualified": True}, "era_eligible": True,
            }]),
            encoding="utf-8",
        )
        (root / "data" / "out" / "games").mkdir(parents=True)
        (root / "data" / "out" / "games" / "hr_breakdown.json").write_text("{}", encoding="utf-8")
        (games_dir / "gym_leaders.json").write_text(json.dumps(gym_fixture("2027"), ensure_ascii=False), encoding="utf-8")

        with mock.patch.object(cdi, "ROOT", root), mock.patch.object(cdi, "DATA", data_dir), mock.patch.object(cdi, "GAMES", games_dir):
            cdi.check_gym_leaders()
        self.assertEqual(cdi.errors, [], cdi.errors)
        self.assertTrue(any("gym_leaders.json" in c for c in cdi.checked), cdi.checked)

        # 같은 1개 타이틀을 2026 시즌으로 두면 SSOT 15부문 기준(원천 자격 부문 6개) 위반으로 실패해야 한다
        cdi.errors.clear()
        (games_dir / "gym_leaders.json").write_text(json.dumps(gym_fixture("2026"), ensure_ascii=False), encoding="utf-8")
        (data_dir / "pitcher_seasons.json").write_text(
            json.dumps([{
                "season": 2026, "league_name": "북원리그", "player_id": "P1", "name": "무자책왕", "team": "T",
                "g": 2, "outs": 12, "er": 0, "so": 5, "w": 1, "qualification": {"qualified": True}, "era_eligible": True,
            }]),
            encoding="utf-8",
        )
        with mock.patch.object(cdi, "ROOT", root), mock.patch.object(cdi, "DATA", data_dir), mock.patch.object(cdi, "GAMES", games_dir):
            cdi.check_gym_leaders()
        self.assertTrue(any("6개 필요" in e for e in cdi.errors), cdi.errors)
        # 개수·부문 구성·총계 3곳에서 위반 보고
        self.assertEqual(sum(1 for e in cdi.errors if "6개 필요" in e), 3, cdi.errors)

    def test_hall_of_fame_completed_season_excludes_in_progress_year_before_nov(self):
        from datetime import datetime, timedelta, timezone

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        data_dir = Path(tmp.name)
        (data_dir / "batter_seasons.json").write_text(
            json.dumps([{"season": 2026}, {"season": 2027}]), encoding="utf-8"
        )
        (data_dir / "pitcher_seasons.json").write_text("[]", encoding="utf-8")

        class FakeDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2027, 3, 14, 21, 0, tzinfo=tz or timezone(timedelta(hours=9)))

        with mock.patch.object(cdi, "DATA", data_dir), mock.patch("datetime.datetime", FakeDatetime):
            self.assertEqual(cdi._completed_hall_of_fame_season(), 2026)

        class FakeNovDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2027, 11, 5, 9, 0, tzinfo=tz or timezone(timedelta(hours=9)))

        with mock.patch.object(cdi, "DATA", data_dir), mock.patch("datetime.datetime", FakeNovDatetime):
            self.assertEqual(cdi._completed_hall_of_fame_season(), 2027)


if __name__ == "__main__":
    unittest.main()
