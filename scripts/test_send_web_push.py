#!/usr/bin/env python3
"""시즌 중(3~12월) '이번 주 경기 없음' Web Push 알림 · 비시즌(1~2월) 미발송 단위 테스트.

실행: python3 -m unittest scripts/test_send_web_push.py -v
(vitest `npm test` 에서도 이 테스트를 자동 실행한다)
"""

from __future__ import annotations

import contextlib
import io
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import send_web_push as push  # noqa: E402

TEAM_NAMES = {
    "3085": "WOLVES",
    "37461": "원주다저스",
    "39876": "노블레스",
    "WOLVES": "WOLVES",
    "원주다저스": "원주다저스",
}


def bukwon_game() -> dict:
    """2027-04-09(금) 주말 → 일요일(04-11) 북원 WOLVES vs 노블레스."""
    return {
        "date": "2027-04-11",
        "time": "09:00",
        "stadium": "태장2구장",
        "league": "bukwon",
        "home": "WOLVES",
        "away": "노블레스",
        "home_club_id": "3085",
        "away_club_id": "39876",
        "status": "scheduled",
    }


def sub(endpoint: str, team_ids) -> dict:
    return {
        "endpoint": f"https://push.example/{endpoint}",
        "p256dh": "p256dh-key",
        "auth": "auth-key",
        "team_ids": team_ids,
    }


def run_main(argv: list[str], games: list[dict], rows: list[dict]):
    sent_payloads: list[dict] = []

    def fake_send(info, payload, key, subject):
        sent_payloads.append(payload)
        return True

    env_mock = mock.Mock(side_effect=lambda name: f"test-{name}")
    fetch_mock = mock.Mock(return_value=rows)
    buf = io.StringIO()
    with mock.patch.object(push, "load_games", return_value=games), mock.patch.object(
        push, "load_team_names", return_value=TEAM_NAMES
    ), mock.patch.object(push, "fetch_subscriptions", fetch_mock), mock.patch.object(
        push, "send_one", side_effect=fake_send
    ), mock.patch.object(
        push, "delete_stale"
    ), mock.patch.object(
        push, "env", env_mock
    ), contextlib.redirect_stdout(buf):
        code = push.main(argv)
    return code, sent_payloads, buf.getvalue(), fetch_mock, env_mock


class SeasonNoGameNotificationTest(unittest.TestCase):
    def test_season_no_games_sends_no_game_payload_to_subscriber(self):
        # 2027-03-12(금) 시즌 중 · 예정 경기 0건 → '경기 없음' 알림이 발송 대상에 포함된다
        row = sub("a", ["3085"])
        code, payloads, out, fetch_mock, _ = run_main(["--friday", "2027-03-12"], [], [row])
        self.assertEqual(code, 0)
        self.assertEqual(fetch_mock.call_count, 1)
        self.assertEqual(len(payloads), 1)
        payload = payloads[0]
        self.assertEqual(payload["title"], "⚾ WOLVES 이번 주 경기 없음")
        self.assertEqual(payload["body"], "3월 13일 (토)·3월 14일 (일) 예정된 경기가 없어요. 푹 쉬세요!")
        self.assertEqual(payload["url"], "https://wonju-gg.github.io/?view=schedule")
        self.assertEqual(payload["tag"], "wonju-gg-weekend-none-2027-03-13")
        self.assertEqual(payload["icon"], "/icons/icon-192.png")
        self.assertIn("경기 없음 안내 1건 포함", out)

    def test_unknown_team_id_falls_back_to_nae_team_title(self):
        payload = push.build_no_game_notification(["99999"], "2027-03-13", "2027-03-14", TEAM_NAMES)
        self.assertEqual(payload["title"], "⚾ 내 팀 이번 주 경기 없음")
        self.assertEqual(payload["body"], "3월 13일 (토)·3월 14일 (일) 예정된 경기가 없어요. 푹 쉬세요!")

    def test_multiple_team_ids_use_combined_title(self):
        payload = push.build_no_game_notification(["3085", "37461"], "2027-03-13", "2027-03-14", TEAM_NAMES)
        self.assertEqual(payload["title"], "⚾ 이번 주 내 팀 경기 없음")
        # 중복 team_id 는 한 팀으로 취급
        single = push.build_no_game_notification(["3085", "WOLVES"], "2027-03-13", "2027-03-14", TEAM_NAMES)
        self.assertEqual(single["title"], "⚾ WOLVES 이번 주 경기 없음")

    def test_off_season_zero_games_silently_exits(self):
        # 2027-01-15(1월) · 2027-02-12(2월) (비시즌 금요일) → 발송 0건 조용히 종료 (env/구독 조회 없음)
        for friday in ("2027-01-15", "2027-02-12"):
            with self.subTest(friday=friday):
                row = sub("a", ["3085"])
                code, payloads, out, fetch_mock, env_mock = run_main(["--friday", friday], [], [row])
                self.assertEqual(code, 0)
                self.assertEqual(payloads, [])
                self.assertEqual(fetch_mock.call_count, 0)
                self.assertEqual(env_mock.call_count, 0)
                self.assertIn("비시즌", out)
                self.assertIn("발송 0건", out)

    def test_off_season_does_not_send_even_if_games_exist(self):
        g = bukwon_game()
        g["date"] = "2027-02-14"
        code, payloads, out, fetch_mock, _ = run_main(["--friday", "2027-02-12"], [g], [sub("a", ["3085"])])
        self.assertEqual(code, 0)
        self.assertEqual(payloads, [])
        self.assertEqual(fetch_mock.call_count, 0)
        self.assertIn("발송 0건", out)

    def test_december_weekend_sends_no_game_notification(self):
        # 2026-12-25(금) 12월 = 이제 시즌 중 → 예정 경기 0건이면 '이번 주 경기 없음' 알림 발송
        row = sub("a", ["3085"])
        code, payloads, out, fetch_mock, _ = run_main(["--friday", "2026-12-25"], [], [row])
        self.assertEqual(code, 0)
        self.assertEqual(fetch_mock.call_count, 1)
        self.assertEqual(len(payloads), 1)
        payload = payloads[0]
        self.assertEqual(payload["title"], "⚾ WOLVES 이번 주 경기 없음")
        self.assertEqual(payload["body"], "12월 26일 (토)·12월 27일 (일) 예정된 경기가 없어요. 푹 쉬세요!")
        self.assertEqual(payload["tag"], "wonju-gg-weekend-none-2026-12-26")
        self.assertIn("경기 없음 안내 1건 포함", out)
        # dry-run 도 12월을 시즌 중으로 안내한다
        buf = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[]), contextlib.redirect_stdout(buf):
            code = push.main(["--dry-run", "--friday", "2026-12-25"])
        out = buf.getvalue()
        self.assertEqual(code, 0)
        self.assertIn("시즌 중(3~12월)", out)
        self.assertIn("휴식 주", out)
        self.assertIn("12월 26일 (토)·12월 27일 (일) 예정된 경기가 없어요", out)

    def test_season_a_has_game_b_has_none(self):
        # 2027-04-09(금) 시즌 중 · A(WOLVES)는 일요일 경기 있음 / B(원주다저스)는 토요일 경기 없음
        rows = [sub("a", ["3085"]), sub("b", ["37461"])]
        code, payloads, out, _, _ = run_main(["--friday", "2027-04-09"], [bukwon_game()], rows)
        self.assertEqual(code, 0)
        self.assertEqual(len(payloads), 2)
        a, b = payloads
        self.assertEqual(a["title"], "⚾ 이번 주말 WOLVES 경기 일정")
        self.assertEqual(a["body"], "4월 11일 (일) 09:00 · 태장 2구장 · 1루(홈) vs 노블레스")
        self.assertEqual(b["title"], "⚾ 원주다저스 이번 주 경기 없음")
        self.assertEqual(b["body"], "4월 10일 (토)·4월 11일 (일) 예정된 경기가 없어요. 푹 쉬세요!")
        self.assertIn("경기 없음 안내 1건 포함", out)

    def test_season_dual_team_subscriber_schedule_notice_wins_when_one_team_plays(self):
        # A·B 이중자 구독 중 A만 경기 있음 → 경기 일정 안내 우선(한 통), '경기 없음' 안내 아님
        row = sub("dual", ["3085", "37461"])
        code, payloads, _, _, _ = run_main(["--friday", "2027-04-09"], [bukwon_game()], [row])
        self.assertEqual(code, 0)
        self.assertEqual(len(payloads), 1)
        payload = payloads[0]
        self.assertEqual(payload["title"], "⚾ 이번 주말 WOLVES 경기 일정")
        self.assertIn("4월 11일 (일) 09:00 · 태장 2구장 · 1루(홈) vs 노블레스", payload["body"])
        self.assertNotIn("경기 없음", payload["title"])
        self.assertFalse(payload["tag"].startswith("wonju-gg-weekend-none-"))

    def test_season_dual_team_both_resting_gets_combined_no_game_title(self):
        row = sub("dual", ["3085", "37461"])
        code, payloads, _, _, _ = run_main(["--friday", "2027-03-12"], [], [row])
        self.assertEqual(code, 0)
        self.assertEqual(len(payloads), 1)
        self.assertEqual(payloads[0]["title"], "⚾ 이번 주 내 팀 경기 없음")

    def test_empty_or_invalid_subscriptions_are_skipped(self):
        rows = [
            sub("ok", ["3085"]),
            sub("empty", []),
            sub("blank", ["  "]),
            {**sub("str", ["3085"]), "team_ids": "3085"},
            {**sub("badkey", ["3085"]), "p256dh": ""},
            {**sub("nullteams", ["3085"]), "team_ids": None},
        ]
        code, payloads, out, _, _ = run_main(["--friday", "2027-03-12"], [], rows)
        self.assertEqual(code, 0)
        self.assertEqual(len(payloads), 1)
        self.assertEqual(payloads[0]["title"], "⚾ WOLVES 이번 주 경기 없음")
        self.assertIn("대상 아님/만료 정리: 5건", out)

    def test_tuesday_run_targets_upcoming_saturday_and_sunday(self):
        # 2027-03-09(화) 실행 → 토 03-13(영서) · 일 03-14(북원) — 수·목요일이 아니라 다가오는 주말을 가리킨다
        tue = push.parse_iso_date("2027-03-09")
        self.assertEqual(tue.weekday(), 1)
        self.assertEqual(push.weekend_dates(tue), ("2027-03-13", "2027-03-14"))
        # 금요일·토요일 기준도 같은 주말 (화·금 주 2회 발송 — 기준 날짜 어느 요일이든)
        self.assertEqual(push.weekend_dates(push.parse_iso_date("2027-03-12")), ("2027-03-13", "2027-03-14"))
        self.assertEqual(push.weekend_dates(push.parse_iso_date("2027-03-13")), ("2027-03-13", "2027-03-14"))
        # 일요일 기준은 다음 주 토요일
        self.assertEqual(push.weekend_dates(push.parse_iso_date("2027-03-14")), ("2027-03-20", "2027-03-21"))
        # 화요일 배치에서도 실제 일요일(03-14) 북원 경기를 찾아 일정 알림을 보낸다
        g = bukwon_game()
        g["date"] = "2027-03-14"
        code, payloads, _, _, _ = run_main(["--friday", "2027-03-09"], [g], [sub("a", ["3085"])])
        self.assertEqual(code, 0)
        self.assertEqual(len(payloads), 1)
        self.assertEqual(payloads[0]["title"], "⚾ 이번 주말 WOLVES 경기 일정")
        self.assertEqual(payloads[0]["body"], "3월 14일 (일) 09:00 · 태장 2구장 · 1루(홈) vs 노블레스")
        self.assertEqual(payloads[0]["tag"], "wonju-gg-weekend-2027-03-14")
        # 화요일 dry-run 도 토·일 대상 주말을 정확히 출력한다
        buf = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[g]), contextlib.redirect_stdout(buf):
            code = push.main(["--dry-run", "--friday", "2027-03-09"])
        out = buf.getvalue()
        self.assertEqual(code, 0)
        self.assertIn("토(영서) 2027-03-13 · 일(북원) 2027-03-14", out)

    def test_weekend_in_season_boundaries(self):
        self.assertEqual(list(push.SEASON_MONTHS), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
        # 3~12월 금요일 = 시즌 중 / 1~2월 금요일 = 비시즌
        self.assertTrue(push.weekend_in_season(push.parse_iso_date("2027-03-05")))
        self.assertTrue(push.weekend_in_season(push.parse_iso_date("2026-11-27")))
        self.assertTrue(push.weekend_in_season(push.parse_iso_date("2026-12-04")))
        self.assertTrue(push.weekend_in_season(push.parse_iso_date("2026-12-25")))
        self.assertFalse(push.weekend_in_season(push.parse_iso_date("2027-01-15")))
        self.assertFalse(push.weekend_in_season(push.parse_iso_date("2027-02-26")))

    def test_load_team_names_maps_club_id_and_alias(self):
        names = push.load_team_names()
        self.assertTrue(names.get("3085"))
        # club_id 와 팀명 별칭이 같은 표시 팀명으로 매핑된다
        self.assertEqual(names.get("WOLVES"), names.get("3085"))

    def test_dry_run_season_zero_games(self):
        buf = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[]), contextlib.redirect_stdout(buf):
            code = push.main(["--dry-run", "--friday", "2027-03-12"])
        out = buf.getvalue()
        self.assertEqual(code, 0)
        self.assertIn("시즌 중(3~12월)", out)
        self.assertIn("휴식 주", out)
        self.assertIn("이번 주 경기 없음", out)
        self.assertIn("3월 13일 (토)·3월 14일 (일) 예정된 경기가 없어요", out)

    def test_dry_run_off_season_zero_games(self):
        buf = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[]), contextlib.redirect_stdout(buf):
            code = push.main(["--dry-run", "--friday", "2027-01-15"])
        out = buf.getvalue()
        self.assertEqual(code, 0)
        self.assertIn("비시즌(1~2월)", out)
        self.assertIn("발송 0건", out)
        self.assertNotIn("휴식 주", out)

    def test_dry_run_season_with_games_some_teams_resting(self):
        buf = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[bukwon_game()]), contextlib.redirect_stdout(buf):
            code = push.main(["--dry-run", "--friday", "2027-04-09"])
        out = buf.getvalue()
        self.assertEqual(code, 0)
        self.assertIn("예정 경기 1건", out)
        self.assertIn("WOLVES: 4월 11일 (일) 09:00 · 태장 2구장 · 1루(홈) vs 노블레스", out)
        self.assertIn("이번 주말 경기가 없는 팀 구독자", out)
        self.assertIn("경기 없음 알림 예시", out)


if __name__ == "__main__":
    unittest.main()
