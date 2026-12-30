#!/usr/bin/env python3
"""시즌 중(3~12월) '이번 주 경기 없음' Web Push 알림 · 비시즌(1~2월) 미발송 단위 테스트.

실행: python3 -m unittest scripts/test_send_web_push.py -v
(vitest `npm test` 에서도 이 테스트를 자동 실행한다)
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import sys
import tempfile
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
        "endpoint": f"https://fcm.googleapis.com/fcm/send/{endpoint}",
        "p256dh": "p256dh-key",
        "auth": "auth-key",
        "team_ids": team_ids,
    }


def run_main(argv: list[str], games: list[dict], rows: list[dict]):
    sent_payloads: list[dict] = []

    def fake_send(info, payload, key, subject, **kwargs):
        sent_payloads.append(payload)
        return "ok"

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
        # tag 는 대상 주말 토요일 기준으로 통일
        self.assertEqual(payloads[0]["tag"], "wonju-gg-weekend-2027-03-13")
        # 화요일 dry-run 도 토·일 대상 주말을 정확히 출력한다
        buf = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[g]), contextlib.redirect_stdout(buf):
            code = push.main(["--dry-run", "--friday", "2027-03-09"])
        out = buf.getvalue()
        self.assertEqual(code, 0)
        self.assertIn("토(영서) 2027-03-13 · 일(북원) 2027-03-14", out)

    def test_weekend_in_season_boundaries(self):
        self.assertEqual(list(push.SEASON_MONTHS), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
        # 시즌 판정은 기준일이 아니라 대상 주말(토·일)의 월만 본다
        self.assertTrue(push.weekend_in_season(push.parse_iso_date("2027-03-05")))
        self.assertTrue(push.weekend_in_season(push.parse_iso_date("2026-11-27")))
        self.assertTrue(push.weekend_in_season(push.parse_iso_date("2026-12-04")))
        self.assertTrue(push.weekend_in_season(push.parse_iso_date("2026-12-25")))
        self.assertFalse(push.weekend_in_season(push.parse_iso_date("2027-01-15")))
        self.assertFalse(push.weekend_in_season(push.parse_iso_date("2027-02-26")))

    def test_off_season_boundaries_target_weekend_only(self):
        # 기준일이 12월이어도 대상 주말이 1~2월이면 비시즌 (연말 경계 버그 회귀 방지)
        cases = [
            ("2026-12-29", "2027-01-02", "2027-01-03"),  # 화 → 1월 첫 주말
            ("2026-12-31", "2027-01-02", "2027-01-03"),  # 목 → 1월 첫 주말
            ("2027-12-28", "2028-01-01", "2028-01-02"),  # 화 → 다음 해 1월 첫 주말
            ("2027-02-26", "2027-02-27", "2027-02-28"),  # 금 → 2월 주말
            ("2027-02-23", "2027-02-27", "2027-02-28"),  # 화 → 2월 주말
        ]
        for base, sat, sun in cases:
            with self.subTest(base=base):
                d = push.parse_iso_date(base)
                self.assertEqual(push.weekend_dates(d), (sat, sun))
                self.assertFalse(push.weekend_in_season(d))
                # 실제 배치 경로: 구독·경기 데이터가 있어도 발송 0건 조용히 종료(env·구독 조회 0)
                g = bukwon_game()
                g["date"] = sun
                code, payloads, out, fetch_mock, env_mock = run_main(["--friday", base], [g], [sub("a", ["3085"])])
                self.assertEqual(code, 0)
                self.assertEqual(payloads, [])
                self.assertEqual(fetch_mock.call_count, 0)
                self.assertEqual(env_mock.call_count, 0)
                self.assertIn("비시즌", out)
                self.assertIn("발송 0건", out)
                # dry-run 도 비시즌으로 안내하고 '경기 없음' 알림 예시는 내지 않는다
                buf = io.StringIO()
                with mock.patch.object(push, "load_games", return_value=[]), contextlib.redirect_stdout(buf):
                    code = push.main(["--dry-run", "--friday", base])
                dry = buf.getvalue()
                self.assertEqual(code, 0)
                self.assertIn(f"토(영서) {sat} · 일(북원) {sun}", dry)
                self.assertIn("비시즌(1~2월)", dry)
                self.assertIn("발송 0건", dry)
                self.assertNotIn("휴식 주", dry)
                self.assertNotIn("이번 주 경기 없음", dry)

    def test_in_season_boundaries_keep_true(self):
        # 3~12월 시즌 중 주말은 그대로 시즌 중 (금·화·토 기준)
        cases = [
            ("2026-12-25", "2026-12-26", "2026-12-27"),  # 금 → 12월 주말
            ("2026-12-26", "2026-12-26", "2026-12-27"),  # 토 → 그날·다음 날
            ("2027-03-02", "2027-03-06", "2027-03-07"),  # 화 → 3월 첫 주말
            ("2027-11-30", "2027-12-04", "2027-12-05"),  # 화 → 12월 첫 주말(기준일 11월)
        ]
        for base, sat, sun in cases:
            with self.subTest(base=base):
                d = push.parse_iso_date(base)
                self.assertEqual(push.weekend_dates(d), (sat, sun))
                self.assertTrue(push.weekend_in_season(d))
                # 시즌 중 휴식 주 → '이번 주 경기 없음' 알림이 발송된다
                code, payloads, out, fetch_mock, _ = run_main(["--friday", base], [], [sub("a", ["3085"])])
                self.assertEqual(code, 0)
                self.assertEqual(fetch_mock.call_count, 1)
                self.assertEqual(len(payloads), 1)
                self.assertEqual(payloads[0]["title"], "⚾ WOLVES 이번 주 경기 없음")
                self.assertIn("경기 없음 안내 1건 포함", out)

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

    def test_expired_404_410_subscriptions_are_deleted_and_counted(self):
        # 404/410 Gone 발송 실패(False) → delete_stale 자동 호출 + 요약 로그에 '만료 삭제 N건'
        rows = [sub("alive", ["3085"]), sub("gone", ["3085"])]
        deleted: list[str] = []
        calls = {"n": 0}

        def fake_send(info, payload, key, subject, **kwargs):
            calls["n"] += 1
            return "ok" if calls["n"] == 1 else "expired"  # 첫 구독 성공 · 두 번째(만료)

        buf = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[]), mock.patch.object(
            push, "load_team_names", return_value=TEAM_NAMES
        ), mock.patch.object(push, "fetch_subscriptions", return_value=rows), mock.patch.object(
            push, "send_one", side_effect=fake_send
        ), mock.patch.object(
            push, "delete_stale", side_effect=lambda ep, base, key: deleted.append(ep)
        ), mock.patch.object(push, "env", mock.Mock(side_effect=lambda name: f"test-{name}")), contextlib.redirect_stdout(buf):
            code = push.main(["--friday", "2027-03-12"])
        out = buf.getvalue()
        self.assertEqual(code, 0)
        self.assertEqual(deleted, ["https://fcm.googleapis.com/fcm/send/gone"])
        self.assertIn("만료 삭제 1건", out)
        self.assertIn("발송 완료: 1건", out)
        self.assertIn("대상 아님/만료 정리: 0건", out)

    def test_no_expired_deletions_logs_zero(self):
        row = sub("a", ["3085"])
        code, payloads, out, _, _ = run_main(["--friday", "2027-03-12"], [], [row])
        self.assertEqual(code, 0)
        self.assertEqual(len(payloads), 1)
        self.assertIn("만료 삭제 0건", out)

    def test_send_one_returns_three_states_ok_expired_error(self):
        # pywebpush 는 선택 의존성 — 테스트용 가짜 모듈로 상태코드별 반환값(3상태)을 검증한다
        import types

        class FakeResponse:
            def __init__(self, status_code):
                self.status_code = status_code

        class FakeWebPushException(Exception):
            def __init__(self, status_code):
                super().__init__(f"push failed {status_code}")
                self.response = FakeResponse(status_code) if status_code is not None else None

        captured: list[dict] = []

        def make_module(status_code):
            mod = types.ModuleType("pywebpush")
            mod.WebPushException = FakeWebPushException

            def fake_webpush(**kwargs):
                captured.append(kwargs)
                if status_code == "ok":
                    return None
                raise FakeWebPushException(status_code)

            mod.webpush = fake_webpush
            return mod

        info = {"endpoint": "https://fcm.googleapis.com/fcm/send/x", "keys": {"p256dh": "k", "auth": "a"}}
        payload = {"title": "t", "body": "b"}
        cases = [(410, "expired"), (404, "expired"), (500, "error"), (429, "error"), (None, "error"), ("ok", "ok")]
        for status_code, expected in cases:
            with self.subTest(status=status_code):
                captured.clear()
                with mock.patch.dict(sys.modules, {"pywebpush": make_module(status_code)}):
                    err = io.StringIO()
                    with contextlib.redirect_stderr(err):
                        result = push.send_one(info, payload, "vapid-key", "mailto:test@example.com", ttl=3600, topic="wgg-2027-03-13")
                self.assertEqual(result, expected)
                self.assertEqual(captured[0]["ttl"], 3600)
                self.assertEqual(
                    captured[0]["headers"],
                    {"Urgency": "high", "Topic": "wgg-2027-03-13"},
                )

        # 일반 예외도 'error'
        class BoomModule(types.ModuleType):
            pass

        mod = BoomModule("pywebpush")
        mod.WebPushException = FakeWebPushException

        def raising(**kwargs):
            raise RuntimeError("network down")

        mod.webpush = raising
        with mock.patch.dict(sys.modules, {"pywebpush": mod}), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(push.send_one(info, payload, "k", "mailto:t@e.com"), "error")

    def test_all_failed_sends_returns_nonzero(self):
        rows = [sub("a", ["3085"]), sub("b", ["3085"])]
        out = io.StringIO()
        err = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[]), mock.patch.object(
            push, "load_team_names", return_value=TEAM_NAMES
        ), mock.patch.object(push, "fetch_subscriptions", return_value=rows), mock.patch.object(
            push, "send_one", return_value="error"
        ), mock.patch.object(push, "delete_stale"), mock.patch.object(
            push, "env", mock.Mock(side_effect=lambda name: f"test-{name}")
        ), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = push.main(["--friday", "2027-03-12"])
        self.assertEqual(code, 1)
        self.assertIn("발송 실패 2건", out.getvalue())
        self.assertIn("발송 성공 0건", err.getvalue())

    def test_mixed_expired_and_error_does_not_count_error_as_sent_or_deleted(self):
        rows = [sub("ok", ["3085"]), sub("gone", ["3085"]), sub("err", ["3085"])]
        results = iter(["ok", "expired", "error"])
        deleted: list[str] = []
        out = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[]), mock.patch.object(
            push, "load_team_names", return_value=TEAM_NAMES
        ), mock.patch.object(push, "fetch_subscriptions", return_value=rows), mock.patch.object(
            push, "send_one", side_effect=lambda *a, **k: next(results)
        ), mock.patch.object(
            push, "delete_stale", side_effect=lambda ep, base, key: deleted.append(ep)
        ), mock.patch.object(push, "env", mock.Mock(side_effect=lambda name: f"test-{name}")), contextlib.redirect_stdout(out):
            code = push.main(["--friday", "2027-03-12"])
        self.assertEqual(code, 0)
        self.assertEqual(deleted, ["https://fcm.googleapis.com/fcm/send/gone"])
        self.assertIn("발송 실패 1건", out.getvalue())
        self.assertIn("만료 삭제 1건", out.getvalue())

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


class HardeningTest(unittest.TestCase):
    def test_is_weekend_target_is_league_agnostic_on_sat_sun(self):
        sat, sun = "2027-03-13", "2027-03-14"
        self.assertTrue(push.is_weekend_target({"league": "bukwon", "date": sun}, sat, sun))
        self.assertTrue(push.is_weekend_target({"league": "bukwon", "date": sat}, sat, sun))  # 우천 순연 토요일
        self.assertTrue(push.is_weekend_target({"league": "yeongseo", "date": sat}, sat, sun))
        self.assertTrue(push.is_weekend_target({"league": "yeongseo", "date": sun}, sat, sun))
        self.assertFalse(push.is_weekend_target({"league": "bukwon", "date": "2027-03-15"}, sat, sun))  # 평일
        self.assertFalse(push.is_weekend_target({"league": "other", "date": sat}, sat, sun))  # 알 수 없는 리그

    def test_load_games_fail_closed_on_missing_corrupt_or_missing_games(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "schedule_upcoming.json"
        with mock.patch.object(push, "SCHEDULE_PATH", path):
            # 파일 누락
            with self.assertRaises(SystemExit) as cm:
                push.load_games()
            self.assertEqual(cm.exception.code, 1)
            self.assertEqual(push.load_games(strict=False), [])
            # JSON 손상
            path.write_text("{broken", encoding="utf-8")
            with self.assertRaises(SystemExit):
                push.load_games()
            self.assertEqual(push.load_games(strict=False), [])
            # games 배열 누락
            path.write_text(json.dumps({"season": 2027}), encoding="utf-8")
            with self.assertRaises(SystemExit):
                push.load_games()
            # 정상
            path.write_text(json.dumps({"season": 2027, "games": [{"status": "scheduled", "home": "A", "away": "B"}]}), encoding="utf-8")
            self.assertEqual(len(push.load_games()), 1)

    def test_compute_ttl_is_dynamic_and_clamped(self):
        now = push.datetime(2027, 3, 9, 9, 0, tzinfo=push.KST)  # 화 09:00 → 일 20:00 까지 131h → 상한 120h
        self.assertEqual(push.compute_ttl("2027-03-14", now), 120 * 3600)
        now2 = push.datetime(2027, 3, 13, 18, 0, tzinfo=push.KST)  # 토 18:00 → 일 20:00 = 26h
        self.assertEqual(push.compute_ttl("2027-03-14", now2), 26 * 3600)
        now3 = push.datetime(2027, 3, 14, 19, 30, tzinfo=push.KST)  # 30분 남음 → 하한 1h
        self.assertEqual(push.compute_ttl("2027-03-14", now3), 3600)

    def test_build_notification_dedupes_team_id_and_alias_and_tags_sat(self):
        g = bukwon_game()
        payload = push.build_notification([g], ["3085", "WOLVES"], "2027-04-10")
        self.assertIsNotNone(payload)
        self.assertEqual(payload["body"], "4월 11일 (일) 09:00 · 태장 2구장 · 1루(홈) vs 노블레스")
        self.assertEqual(payload["tag"], "wonju-gg-weekend-2027-04-10")
        self.assertEqual(payload["title"], "⚾ 이번 주말 WOLVES 경기 일정")

    def test_fetch_subscriptions_paginates_over_1000_with_range(self):
        import types

        total = 1500
        calls: list[dict] = []

        class FakeRes:
            def __init__(self, status_code, payload):
                self.status_code = status_code
                self._payload = payload

            def json(self):
                return self._payload

            def raise_for_status(self):
                if self.status_code >= 400:
                    raise RuntimeError(f"HTTP {self.status_code}")

        class FakeSession:
            def __init__(self):
                self.gets = 0

            def get(self, url, params=None, headers=None, timeout=None):
                self.gets += 1
                calls.append({"url": url, "headers": dict(headers or {}), "params": params})
                rng = headers.get("Range", "0-999")
                start, end = (int(x) for x in rng.split("-"))
                rows = [
                    {"endpoint": f"https://push.example/{i}", "p256dh": "k", "auth": "a", "team_ids": ["3085"]}
                    for i in range(start, min(end + 1, total))
                ]
                return FakeRes(200, rows)

        fake_requests = types.ModuleType("requests")
        fake_requests.Session = FakeSession
        with mock.patch.dict(sys.modules, {"requests": fake_requests}):
            rows = push.fetch_subscriptions("https://x.supabase.co", "key")
        self.assertEqual(len(rows), total)
        self.assertEqual([c["headers"]["Range"] for c in calls], ["0-999", "1000-1999"])
        self.assertTrue(all(c["headers"]["Authorization"] == "Bearer key" for c in calls))

        # 서버가 Range 를 무시해도(매번 같은 1000건) 중복 없이 종료
        class IgnoreRangeSession(FakeSession):
            def get(self, url, params=None, headers=None, timeout=None):
                self.gets += 1
                rows = [{"endpoint": f"https://push.example/{i}", "p256dh": "k", "auth": "a", "team_ids": ["1"]} for i in range(1000)]
                return FakeRes(200, rows)

        fake_requests.Session = IgnoreRangeSession
        with mock.patch.dict(sys.modules, {"requests": fake_requests}):
            rows = push.fetch_subscriptions("https://x.supabase.co", "key")
        self.assertEqual(len(rows), 1000)

    def test_delete_stale_checks_http_status_and_warns(self):
        import types

        class FakeRes:
            status_code = 500

        seen_calls: list[tuple] = []

        def fake_delete(url, params=None, headers=None, timeout=None):
            seen_calls.append((url, params))
            return FakeRes()

        fake_requests = types.ModuleType("requests")
        fake_requests.delete = fake_delete
        err = io.StringIO()
        with mock.patch.dict(sys.modules, {"requests": fake_requests}), contextlib.redirect_stderr(err):
            ok = push.delete_stale("https://push.example/a", "https://x.supabase.co", "key")
        self.assertFalse(ok)
        self.assertIn("HTTP 500", err.getvalue())
        self.assertTrue(seen_calls[0][0].endswith("/rest/v1/push_subscriptions"))
        self.assertEqual(seen_calls[0][1], {"endpoint": "eq.https://push.example/a"})

        fake_requests.delete = lambda *a, **k: type("R", (), {"status_code": 204})()
        with mock.patch.dict(sys.modules, {"requests": fake_requests}):
            self.assertTrue(push.delete_stale("https://push.example/a", "https://x.supabase.co", "key"))

    def test_board_game_without_club_id_matches_club_id_subscriber_via_team_names(self):
        board_game = {
            "id": "gameone-99-01",
            "league": "bukwon",
            "date": "2027-04-11",
            "time": "09:00",
            "stadium": "태장2구장",
            "home": "WOLVES",
            "away": "노블레스",
            "status": "scheduled",
        }
        payload = push.build_notification([board_game], ["3085"], "2027-04-10", team_names={"3085": "WOLVES"})
        self.assertIsNotNone(payload)
        self.assertEqual(payload["title"], "⚾ 이번 주말 WOLVES 경기 일정")
        self.assertIn("1루(홈) vs 노블레스", payload["body"])

    def test_failed_delete_stale_does_not_increment_expired_deleted_and_parallel_dispatch_works(self):
        rows = [sub(f"u{i}", ["3085"]) for i in range(6)]
        out = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[]), mock.patch.object(
            push, "load_team_names", return_value=TEAM_NAMES
        ), mock.patch.object(push, "fetch_subscriptions", return_value=rows), mock.patch.object(
            push, "send_one", side_effect=lambda info, *a, **k: "expired" if info["endpoint"].endswith("/u0") else "ok"
        ), mock.patch.object(
            push, "delete_stale", return_value=False
        ), mock.patch.object(
            push, "env", mock.Mock(side_effect=lambda name: f"test-{name}")
        ), contextlib.redirect_stdout(out):
            code = push.main(["--friday", "2027-03-12"])
        self.assertEqual(code, 0)
        self.assertIn("일정 알림 발송 완료: 5건", out.getvalue())
        self.assertIn("만료 삭제 0건", out.getvalue())

    def test_off_season_sends_lightweight_supabase_ping_once_when_env_present(self):
        pings: list[tuple] = []
        env = {"SUPABASE_URL": "https://x.supabase.co/", "SUPABASE_SERVICE_ROLE_KEY": "svc-key"}
        buf = io.StringIO()
        with mock.patch.object(push, "load_games", return_value=[]), mock.patch.object(
            push, "ping_supabase", side_effect=lambda url, key: pings.append((url, key)) or True
        ), mock.patch.dict(os.environ, env, clear=False), contextlib.redirect_stdout(buf):
            code = push.main(["--friday", "2027-01-15"])
        self.assertEqual(code, 0)
        self.assertEqual(pings, [("https://x.supabase.co", "svc-key")])
        self.assertIn("발송 0건", buf.getvalue())

        # 환경변수가 없으면 핑 없음 (비시즌 조용히 종료 유지)
        pings.clear()
        clean = {k: v for k, v in os.environ.items() if k not in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY")}
        with mock.patch.object(push, "load_games", return_value=[]), mock.patch.object(
            push, "ping_supabase", side_effect=lambda url, key: pings.append((url, key)) or True
        ), mock.patch.dict(os.environ, clean, clear=True), contextlib.redirect_stdout(io.StringIO()):
            code = push.main(["--friday", "2027-01-15"])
        self.assertEqual(code, 0)
        self.assertEqual(pings, [])

    def test_ping_supabase_failure_is_ignored(self):
        import types

        def boom(*a, **k):
            raise RuntimeError("timeout")

        fake_requests = types.ModuleType("requests")
        fake_requests.get = boom
        err = io.StringIO()
        with mock.patch.dict(sys.modules, {"requests": fake_requests}), contextlib.redirect_stderr(err):
            ok = push.ping_supabase("https://x.supabase.co", "key")
        self.assertFalse(ok)
        self.assertIn("무시", err.getvalue())

    def test_is_allowed_push_endpoint_blocks_ssrf_and_allows_standard_hosts(self):
        allowed = [
            "https://fcm.googleapis.com/fcm/send/abc1234567890",
            "https://android.googleapis.com/gcm/send/abc1234567890",
            "https://updates.push.services.mozilla.com/wpush/v2/abc123",
            "https://web.push.apple.com/QABCD1234567890",
            "https://wns2-sg2p.notify.windows.com/w/?token=abc123",
        ]
        for ep in allowed:
            with self.subTest(allowed=ep):
                self.assertTrue(push.is_allowed_push_endpoint(ep))

        blocked = [
            "",
            "http://fcm.googleapis.com/fcm/send/abc1234567890",
            "https://attacker.example/steal-vapid-sub",
            "https://fcm.googleapis.com.evil.com/fcm/send/abc123",
            "https://127.0.0.1/internal",
            "https://169.254.169.254/latest/meta-data/",
            "https://user:pass@fcm.googleapis.com/fcm/send/abc",
            "https://fcm.googleapis.com:8443/fcm/send/abc123456",
            "https://push.apple.com/no-subdomain-dot",
        ]
        for ep in blocked:
            with self.subTest(blocked=ep):
                self.assertFalse(push.is_allowed_push_endpoint(ep))

    def test_main_skips_disallowed_endpoints_without_calling_send_one(self):
        bad_row = {
            "endpoint": "https://attacker.example/tarpit-endpoint",
            "p256dh": "k",
            "auth": "a",
            "team_ids": ["3085"],
        }
        good_row = sub("good1", ["3085"])
        code, payloads, out, _, _ = run_main(["--friday", "2027-03-12"], [], [bad_row, good_row])
        self.assertEqual(code, 0)
        self.assertEqual(len(payloads), 1)
        self.assertIn("일정 알림 발송 완료: 1건", out)
        self.assertIn("대상 아님/만료 정리: 1건", out)


if __name__ == "__main__":
    unittest.main()
