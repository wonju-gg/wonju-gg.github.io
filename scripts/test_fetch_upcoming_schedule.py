#!/usr/bin/env python3
"""일정 수집 배치 Fail-Closed 가드 단위 테스트 (2026-12-29).

실행: python3 -m unittest scripts/test_fetch_upcoming_schedule.py -v
(vitest `npm test` 에서도 이 테스트를 자동 실행한다)

검증 핵심
  · 정상적인 비시즌 0건(existing 0 · fetched 0 · 이상 없음)은 그대로 정상 처리(exit 0)
  · HTTP/파싱 오류 · 깨진 HTML · 기존 유효 경기 → 갑자기 0건이면 기존 JSON 을 덮어쓰지 않고
    비-0 exit 로 안전 중단한다 (파일 내용은 바이트 단위로 그대로)
"""

from __future__ import annotations

import argparse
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

import fetch_upcoming_schedule as fetch  # noqa: E402

LOGIN_HTML = (
    '<!doctype html><html><body><div class="bbs-auth-box">손님(비로그인)에게는 게시판이 열려 있지 않습니다.'
    + ("<p>로그인 안내</p>" * 20)
    + "</div></body></html>"
)
OPEN_EMPTY_HTML = '<!doctype html><html><head><title>게시판</title></head><body>' + ("<p>목록 비어 있음</p>" * 20) + "</body></html>"


def valid_html(tag: str = "p1", next_page: int | None = None) -> str:
    """정상 HTML 처럼 보이는 >200자 문서. parse_schedule_page 는 mock 으로 대체한다."""
    link = f'<a href="/league/schedule/content/all?page={next_page}">다음</a>' if next_page else ""
    return (
        '<!doctype html><html><head><title>일정과결과</title></head><body>'
        f'<div data-test="page-{tag}">태장 야구장 2027 일정</div>{link}'
        + ("<p>공식 일정과결과 페이지</p>" * 20)
        + "</body></html>"
    )


def make_game(i: int, date: str = "2027-04-11", time: str = "09:00") -> dict:
    return {
        "id": f"gameone-schedule-{i:03d}",
        "league": "bukwon",
        "date": date,
        "dayLabel": "일",
        "time": time,
        "stadium": "태장2구장",
        "home": f"HOME{i}",
        "away": f"AWAY{i}",
        "status": "scheduled",
    }


class FailClosedGuardTest(unittest.TestCase):
    def _run(self, existing_games, page_behavior, parse_behavior=None, board_html=LOGIN_HTML):
        """run_fetch 를 가짜 fetch_html/parse 로 실행하고 (code, stdout, stderr, 파일바이트, 파일경로) 반환."""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "schedule_upcoming.json"
        payload = {
            "season": 2027,
            "updatedAt": None,
            "sourceUrl": fetch.SOURCE_URL,
            "games": existing_games,
        }
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        before = path.read_bytes()
        args = argparse.Namespace(
            season=2027,
            dry_run=False,
            max_posts=3,
            max_pages=12,
            max_boxscores=0,
            timeout=0.1,
            path=path,
        )

        def fake_fetch(url, timeout):
            if "board/list" in url:
                return board_html
            if "/schedule/content/all" in url:
                return page_behavior(url)
            raise AssertionError(f"unexpected url: {url}")

        out, err = io.StringIO(), io.StringIO()
        patches = [
            mock.patch.object(fetch, "fetch_html", side_effect=fake_fetch),
            mock.patch.object(fetch.time, "sleep", lambda *_: None),
        ]
        if parse_behavior is not None:
            patches.append(mock.patch.object(fetch, "parse_schedule_page", side_effect=parse_behavior))
        with contextlib.ExitStack() as stack:
            for p in patches:
                stack.enter_context(p)
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = fetch.run_fetch(args, path)
        after = path.read_bytes()
        return code, out.getvalue(), err.getvalue(), before, after, path

    # ── 1) 정상 비시즌 0건 ────────────────────────────────────────────────────
    def test_off_season_zero_games_is_normal_exit_zero_and_file_unchanged(self):
        code, out, err, before, after, _ = self._run(
            [], lambda url: valid_html("p1"), parse_behavior=lambda html, season: []
        )
        self.assertEqual(code, fetch.EXIT_OK)
        self.assertEqual(before, after)
        self.assertIn("기존 파일 유지 (0경기)", out)
        self.assertNotIn("[guard]", err)

    # ── 2) 기존 유효 경기 → 갑자기 0건 (비정상 빈 응답) ─────────────────────────
    def test_existing_games_then_zero_is_blocked_with_nonzero_exit(self):
        existing = [make_game(1), make_game(2, time="11:00")]
        code, out, err, before, after, _ = self._run(
            existing, lambda url: valid_html("p1"), parse_behavior=lambda html, season: []
        )
        self.assertEqual(code, fetch.EXIT_PARSE)
        self.assertNotEqual(code, 0)
        self.assertEqual(before, after)  # 기존 JSON 덮어쓰지 않음 (바이트 동일)
        self.assertIn("[guard]", err)
        self.assertIn("갑자기 0건", err)
        self.assertIn("기존 파일 유지", err)

    # ── 3) HTTP 오류 + 기존 경기 → 기존 파일 유지 + 비-0 ────────────────────────
    def test_network_error_with_existing_games_keeps_file_and_exits_nonzero(self):
        existing = [make_game(1), make_game(2, time="11:00")]

        def boom(url):
            raise fetch.NetworkError("HTTP 503 · schedule")

        # 게시판은 열려 있지만 0건(로그인 벽 아님) → 공식 페이지 네트워크 오류 → 가드
        code, out, err, before, after, _ = self._run(existing, boom, board_html=OPEN_EMPTY_HTML)
        self.assertEqual(code, fetch.EXIT_NETWORK)
        self.assertNotEqual(code, 0)
        self.assertEqual(before, after)
        self.assertIn("수집 오류(HTTP/파싱)로 0건", err)

    # ── 4) 비시즌(기존 0경기)이라도 HTTP 오류면 비-0 경고 ────────────────────────
    def test_network_error_in_off_season_exits_nonzero_with_warning(self):
        def boom(url):
            raise fetch.NetworkError("HTTP 500 · schedule")

        code, out, err, before, after, _ = self._run([], boom, board_html=OPEN_EMPTY_HTML)
        self.assertEqual(code, fetch.EXIT_NETWORK)
        self.assertEqual(before, after)
        self.assertIn("수집 오류(HTTP/파싱)로 0건 — 기존 파일 유지(0경기)", err)

    # ── 5) 페이지 수집 중 오류로 부분 파싱 → 기존보다 적으면 차단 ──────────────
    def test_partial_pagination_failure_blocks_write(self):
        existing = [make_game(1), make_game(2), make_game(3, time="13:00")]

        def page_behavior(url):
            if "page=1" in url:
                return valid_html("p1", next_page=2)
            raise fetch.NetworkError("HTTP 503 · schedule page 2")

        def parse_behavior(html, season):
            return [make_game(1), make_game(2)]

        code, out, err, before, after, _ = self._run(existing, page_behavior, parse_behavior)
        self.assertEqual(code, fetch.EXIT_NETWORK)
        self.assertEqual(before, after)
        self.assertIn("2경기만 파싱(기존 3경기)", err)

    # ── 6) 정상 새 경기 → 파일 갱신 ────────────────────────────────────────────
    def test_valid_games_are_written(self):
        def page_behavior(url):
            return valid_html("p1")

        def parse_behavior(html, season):
            return [make_game(1), make_game(2, time="11:00")]

        code, out, err, before, after, path = self._run([], page_behavior, parse_behavior)
        self.assertEqual(code, fetch.EXIT_OK)
        self.assertNotEqual(before, after)
        data = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(len(data["games"]), 2)
        self.assertIsNotNone(data["updatedAt"])
        self.assertIn("[write]", out)
        self.assertEqual(err, "")

    # ── 7) HTML 깨짐(빈 응답 · 500 페이지) → 이상 신호 ─────────────────────────
    def test_broken_html_is_flagged_as_anomaly(self):
        code, out, err, before, after, _ = self._run([], lambda url: "<html>err</html>")
        self.assertEqual(code, fetch.EXIT_NETWORK)
        self.assertEqual(before, after)
        self.assertIn("비정상 HTML", err)

    def test_error_page_html_is_flagged_as_anomaly(self):
        error_page = (
            "<!doctype html><html><head><title>503 Service Unavailable</title></head><body>"
            + ("<p>서비스 점검 중입니다</p>" * 20)
            + "</body></html>"
        )
        code, out, err, before, after, _ = self._run([], lambda url: error_page)
        self.assertEqual(code, fetch.EXIT_NETWORK)
        self.assertEqual(before, after)
        self.assertIn("비정상 HTML", err)

    # ── 8) 모든 게시판 로그인 벽 + 공식 페이지도 실패 → 기존 exit 코드 유지 ─────
    def test_all_boards_login_wall_and_page_fail_keeps_login_required_code(self):
        existing = [make_game(1)]

        def boom(url):
            raise fetch.NetworkError("HTTP 503")

        code, out, err, before, after, _ = self._run(existing, boom, board_html=LOGIN_HTML)
        self.assertEqual(code, fetch.EXIT_LOGIN_REQUIRED)
        self.assertEqual(before, after)


class PureGuardHelperTest(unittest.TestCase):
    def test_looks_like_error_html(self):
        self.assertTrue(fetch.looks_like_error_html(""))
        self.assertTrue(fetch.looks_like_error_html("<html>too short</html>"))
        self.assertTrue(fetch.looks_like_error_html("<p>" + "x" * 500 + "</p>"))  # html/body/doctype 없음
        self.assertTrue(fetch.looks_like_error_html("<html><body>" + "500 Internal Server Error" * 20 + "</body></html>"))
        self.assertTrue(fetch.looks_like_error_html("<html><body>" + "x" * 300 + '<div class="bbs-auth-box"></div></body></html>'))
        self.assertFalse(fetch.looks_like_error_html(valid_html("p1")))

    def test_fail_closed_decision_table(self):
        # 정상 비시즌 0건 → 통과
        self.assertEqual(fetch.fail_closed_decision(0, 0, parse_anomaly=False), (fetch.EXIT_OK, ""))
        # 이상 + 0건 → EXIT_NETWORK
        code, msg = fetch.fail_closed_decision(0, 0, parse_anomaly=True)
        self.assertEqual(code, fetch.EXIT_NETWORK)
        self.assertIn("[guard]", msg)
        # 기존 경기 → 갑자기 0건 → EXIT_PARSE
        code, msg = fetch.fail_closed_decision(5, 0, parse_anomaly=False)
        self.assertEqual(code, fetch.EXIT_PARSE)
        self.assertIn("갑자기 0건", msg)
        # 이상 + 기존보다 적음 → 차단
        code, msg = fetch.fail_closed_decision(5, 3, parse_anomaly=True)
        self.assertEqual(code, fetch.EXIT_NETWORK)
        self.assertIn("3경기만 파싱", msg)
        # 이상 없음 + 기존보다 많음/적음 → 통과(경고는 호출부)
        self.assertEqual(fetch.fail_closed_decision(5, 2, parse_anomaly=False), (fetch.EXIT_OK, ""))
        self.assertEqual(fetch.fail_closed_decision(0, 10, parse_anomaly=True), (fetch.EXIT_OK, ""))

    def test_exit_codes_are_distinct_and_nonzero(self):
        codes = {fetch.EXIT_CHECK_FAILED, fetch.EXIT_NETWORK, fetch.EXIT_LOGIN_REQUIRED, fetch.EXIT_PARSE}
        self.assertEqual(len(codes), 4)
        self.assertNotIn(0, codes)


if __name__ == "__main__":
    unittest.main()
