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
from datetime import datetime as _dt  # noqa: E402


class _FixedDatetime(_dt):
    """run_fetch 내부의 datetime.now(KST) 를 2026-12-29 KST 로 고정 (미래 일정 판정 결정적)."""

    @classmethod
    def now(cls, tz=None):  # noqa: D401
        return _dt(2026, 12, 29, 9, 0, 0, tzinfo=tz)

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
            mock.patch.object(fetch, "datetime", _FixedDatetime),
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


# ── 2026-12-29 배치 하드닝 테스트 ─────────────────────────────────────────────

def _schedule_row_html(team1: str, s1: str, team2: str, s2: str, date: str = "2027-04-11", time: str = "09:00",
                       league: str = "북원리그", stadium: str = "태장2구장", extra: str = "",
                       game_idx: int = 1750001, boxscore: bool = False) -> str:
    box = (
        f'<a class="simbtn boxscore" href="/league/schedule/content/boxscore?lig_idx=146&amp;game_idx={game_idx}">BOX SCORE</a>'
        if boxscore else ""
    )
    return (
        "<html><body><table class=\"game_table\"><tbody><tr>"
        f"<td><strong>{date}</strong> (일) {time}</td>"
        f"<td>{league}</td><td>{stadium}</td><td>1게임</td>"
        "<td><div class=\"game team2\">"
        f'<div class="team1"><a href="/club/?club_idx=111"><span class="team_name">{team1}</span><span class="score">{s1}</span></a></div>'
        f'<div class="team2"><a href="/club/?club_idx=222"><span class="team_name">{team2}</span><span class="score">{s2}</span></a></div>'
        f"</div>{extra}</td>"
        f"<td>{box}</td></tr></tbody></table></body></html>"
    )


class HomeAwaySideTest(unittest.TestCase):
    """[실측 확정] 공식 일정 페이지 team1(좌측)=원정(3루) · team2(우측)=홈(1루)."""

    def test_parse_schedule_page_team1_is_away_team2_is_home(self):
        html = _schedule_row_html("AWAY_TEAM", "13", "HOME_TEAM", "14", boxscore=True)
        games = fetch.parse_schedule_page(html, 2027)
        self.assertEqual(len(games), 1)
        g = games[0]
        self.assertEqual(g["away"], "AWAY_TEAM")
        self.assertEqual(g["home"], "HOME_TEAM")
        self.assertEqual(g["away_score"], 13)
        self.assertEqual(g["home_score"], 14)
        self.assertEqual(g["away_club_id"], "111")
        self.assertEqual(g["home_club_id"], "222")
        self.assertEqual(g["status"], "completed")

    def test_real_2026_schedule_matches_boxscore_home_away(self):
        # 로컬 2026 원천(공식 일정 HTML ↔ 박스스코어 파생 games_2026.json) 49경기 전수 1:1 대조
        raw_dir = ROOT / "data" / "raw" / "schedule"
        games_json = ROOT / "data" / "out" / "games" / "games_2026.json"
        if not raw_dir.is_dir() or not games_json.exists():
            self.skipTest("로컬 2026 원천 데이터 없음")
        idx = {}
        for fp in sorted(raw_dir.glob("result_2026*.html")):
            for g in fetch.parse_schedule_page(fp.read_text(encoding="utf-8", errors="replace"), 2026):
                if g.get("_game_idx"):
                    idx[g["_game_idx"]] = g
        checked = 0
        for g in json.loads(games_json.read_text(encoding="utf-8")):
            pg = idx.get(str(g.get("game_idx")))
            if not pg:
                continue
            checked += 1
            self.assertEqual(pg["home"], g["home_name"], f"game_idx {g.get('game_idx')} home")
            self.assertEqual(pg["away"], g["away_name"], f"game_idx {g.get('game_idx')} away")
            self.assertEqual(pg["home_score"], g.get("home_score"))
            self.assertEqual(pg["away_score"], g.get("away_score"))
        self.assertGreaterEqual(checked, 40)
        # 대표 1경기: 1702754 — team1 MSC 의대(13·패·원정) / team2 머스틴스(14·승·홈)
        pg = idx.get("1702754")
        self.assertIsNotNone(pg)
        self.assertEqual((pg["home"], pg["away"], pg["home_score"], pg["away_score"]), ("머스틴스", "MSC 의대", 14, 13))

    def test_parse_boxscore_result_uses_right_table_as_home_when_team1_away(self):
        # 2026 game_idx 1702754 원천 박스스코어: 좌측 MSC 의대(원정) / 우측 머스틴스(홈·승)
        raw = ROOT / "data" / "raw" / "boxscore" / "boxscore_2026_1702754.html"
        if not raw.exists():
            self.skipTest("로컬 박스스코어 원천 없음")
        res = fetch.parse_boxscore_result(
            raw.read_text(encoding="utf-8", errors="replace"),
            home_name="머스틴스", away_name="MSC 의대", home_score=14, away_score=13,
        )
        self.assertEqual(res.get("winning_pitcher", {}).get("name"), "박광희")
        self.assertEqual(res.get("mvp_batter", {}).get("name"), "신승원")


class ScheduleHardeningTest(unittest.TestCase):
    def test_time_regex_does_not_match_season_word(self):
        self.assertIsNone(fetch._parse_time_token("2027시즌 일정"))
        self.assertIsNone(fetch._parse_time_token("17시즌"))
        self.assertEqual(fetch._parse_time_token("09:00"), "09:00")
        self.assertEqual(fetch._parse_time_token("09시 30분"), "09:30")

    def test_validate_forfeit_without_score_is_allowed_but_completed_requires_score(self):
        base = make_game(1)
        base["status"] = "forfeit"
        base["note"] = "몰수"
        payload = {"season": 2027, "updatedAt": None, "sourceUrl": fetch.SOURCE_URL, "games": [base]}
        self.assertEqual(fetch.validate_payload(payload, 2027), [])
        comp = dict(base, status="completed")
        comp.pop("note")
        payload2 = {"season": 2027, "updatedAt": None, "sourceUrl": fetch.SOURCE_URL, "games": [comp]}
        errs = fetch.validate_payload(payload2, 2027)
        self.assertTrue(any("completed" in e for e in errs))

    def test_board_parser_skips_completed_rows_without_score(self):
        html = (
            "<html><body><table>"
            "<tr><td>2027-04-11</td><td>09:00</td><td>태장2구장</td><td>WOLVES</td><td>노블레스</td><td>종료</td></tr>"
            "<tr><td>2027-04-18</td><td>09:00</td><td>태장2구장</td><td>WOLVES</td><td>원주다저스</td><td></td></tr>"
            "</table></body></html>"
        )
        games = fetch.parse_schedule_table(html, 1032, "bukwon", "99", 2027)
        self.assertEqual(len(games), 1)
        self.assertEqual(games[0]["date"], "2027-04-18")
        self.assertEqual(games[0]["status"], "scheduled")

    def test_reuse_cached_enrichment_carries_only_identical_completed_games(self):
        existing = [
            {"id": "g1", "status": "completed", "home_score": 5, "away_score": 3,
             "mvp_batter": {"name": "A", "summary": "s"}, "winning_pitcher": {"name": "P", "summary": "s"},
             "highlights": ["x"]},
            {"id": "g2", "status": "completed", "home_score": 1, "away_score": 2, "mvp_batter": {"name": "B", "summary": "s"}},
        ]
        games = [
            {"id": "g1", "status": "completed", "home_score": 5, "away_score": 3},
            {"id": "g2", "status": "completed", "home_score": 9, "away_score": 2},  # 점수 변경 → 이월 금지
            {"id": "g3", "status": "scheduled"},
        ]
        reused = fetch.reuse_cached_enrichment(games, existing)
        self.assertEqual(reused, 1)
        self.assertEqual(games[0]["mvp_batter"]["name"], "A")
        self.assertEqual(games[0]["winning_pitcher"]["name"], "P")
        self.assertEqual(games[0]["highlights"], ["x"])
        self.assertNotIn("mvp_batter", games[1])
        self.assertNotIn("mvp_batter", games[2])

    def test_enrich_completed_games_fetches_latest_dates_in_reverse_order(self):
        games = [
            {"id": "g1", "status": "completed", "_game_idx": "1", "date": "2027-04-01", "time": "09:00", "home": "H1", "away": "A1"},
            {"id": "g2", "status": "completed", "_game_idx": "2", "date": "2027-04-15", "time": "09:00", "home": "H2", "away": "A2"},
            {"id": "g3", "status": "completed", "_game_idx": "3", "date": "2027-04-08", "time": "09:00", "home": "H3", "away": "A3"},
        ]
        urls = []
        args = argparse.Namespace(max_boxscores=2, timeout=1.0)

        def fake_fetch(url, timeout):
            urls.append(url)
            return "<html></html>"

        with mock.patch.object(fetch, "fetch_html", side_effect=fake_fetch), mock.patch.object(
            fetch, "parse_boxscore_result", return_value={}
        ), mock.patch.object(fetch.time, "sleep", lambda *_: None), contextlib.redirect_stdout(io.StringIO()):
            fetch.enrich_completed_games(games, args)
        self.assertEqual([u.split("game_idx=")[1].split("&")[0] for u in urls], ["2", "3"])

    def test_merge_board_supplement_only_adds_unlisted_future_board_games(self):
        official = [
            {"id": "o1", "league": "bukwon", "date": "2027-04-11", "time": "09:00", "stadium": "태장2구장",
             "home": "WOLVES", "away": "노블레스", "status": "scheduled"},
        ]
        board = [
            # 동일 슬롯 중복 → 제외
            {"id": "b1", "league": "bukwon", "date": "2027-04-11", "time": "09:00", "stadium": "태장2구장",
             "home": "WOLVES", "away": "노블레스", "status": "scheduled"},
            # 미등재 미래 경기 → 보완
            {"id": "b2", "league": "yeongseo", "date": "2027-05-01", "time": "11:00", "stadium": "태장3구장",
             "home": "A", "away": "B", "status": "scheduled"},
            # 과거 일정 → 제외
            {"id": "b3", "league": "yeongseo", "date": "2026-10-01", "time": "11:00", "stadium": "태장3구장",
             "home": "C", "away": "D", "status": "scheduled"},
            # 결과(완료) 행 → 제외
            {"id": "b4", "league": "bukwon", "date": "2027-05-02", "time": "11:00", "stadium": "태장3구장",
             "home": "E", "away": "F", "status": "completed"},
        ]
        merged, added = fetch.merge_board_supplement(official, board, "2026-12-29")
        self.assertEqual(added, 1)
        self.assertEqual([g["id"] for g in merged], ["o1", "b2"])

    def test_official_page_is_collected_even_when_board_has_games(self):
        # 게시판에 1경기가 있어도 공식 일정 페이지 경기가 함께 수집된다 (배타 분기 제거)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "schedule_upcoming.json"
        path.write_text(json.dumps({"season": 2027, "updatedAt": None, "sourceUrl": fetch.SOURCE_URL, "games": []}), encoding="utf-8")
        args = argparse.Namespace(season=2027, dry_run=False, max_posts=3, max_pages=12, max_boxscores=0, timeout=0.1, path=path)
        board_list = (
            '<!doctype html><html><body>'
            '<a href="/league/board/view?lig_idx=146&amp;board_idx=1032&amp;post_idx=99">2027 일정</a>'
            + ("<p>목록</p>" * 30) + "</body></html>"
        )
        official_game = make_game(1, date="2027-04-11")
        board_game = make_game(2, date="2027-05-01", time="11:00")

        def fake_fetch(url, timeout):
            if "/schedule/content/all" in url:
                return valid_html("p1")
            if "board/list" in url:
                return board_list
            if "/league/board/view" in url:
                return valid_html("view")
            raise AssertionError(url)

        def fake_parse_page(html, season):
            return [official_game]

        def fake_parse_post(html, board_idx, league, post_idx, season):
            return [board_game]

        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(fetch, "fetch_html", side_effect=fake_fetch), mock.patch.object(
            fetch.time, "sleep", lambda *_: None
        ), mock.patch.object(fetch, "datetime", _FixedDatetime), mock.patch.object(
            fetch, "parse_schedule_page", side_effect=fake_parse_page
        ), mock.patch.object(fetch, "parse_schedule_post", side_effect=fake_parse_post), contextlib.redirect_stdout(
            out
        ), contextlib.redirect_stderr(err):
            code = fetch.run_fetch(args, path)
        self.assertEqual(code, fetch.EXIT_OK)
        data = json.loads(path.read_text(encoding="utf-8"))
        ids = [g["id"] for g in data["games"]]
        self.assertIn("gameone-schedule-001", ids)
        self.assertIn("gameone-schedule-002", ids)

    def test_unchanged_payload_is_noop_and_keeps_updated_at(self):
        games = [make_game(1), make_game(2, time="11:00")]
        existing = {"season": 2027, "updatedAt": "2027-01-01T00:00:00+09:00", "sourceUrl": fetch.SOURCE_URL, "games": games}
        code, out, err, before, after, _ = self._run_unchanged(existing, games)
        self.assertEqual(code, fetch.EXIT_OK)
        self.assertEqual(before, after)
        self.assertIn("[noop]", out)

    def _run_unchanged(self, existing_payload, parsed_games):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "schedule_upcoming.json"
        path.write_text(json.dumps(existing_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        before = path.read_bytes()
        args = argparse.Namespace(season=2027, dry_run=False, max_posts=3, max_pages=12, max_boxscores=0, timeout=0.1, path=path)

        def fake_fetch(url, timeout):
            if "board/list" in url:
                return LOGIN_HTML
            if "/schedule/content/all" in url:
                return valid_html("p1")
            raise AssertionError(url)

        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(fetch, "fetch_html", side_effect=fake_fetch), mock.patch.object(
            fetch.time, "sleep", lambda *_: None
        ), mock.patch.object(fetch, "datetime", _FixedDatetime), mock.patch.object(
            fetch, "parse_schedule_page", side_effect=lambda html, season: [dict(g) for g in parsed_games]
        ), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = fetch.run_fetch(args, path)
        return code, out.getvalue(), err.getvalue(), before, path.read_bytes(), path

    def test_pagination_continues_when_filtered_page_is_empty_but_next_exists(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "schedule_upcoming.json"
        args = argparse.Namespace(season=2027, dry_run=True, max_posts=3, max_pages=5, max_boxscores=0, timeout=0.1, path=path)
        pages = {"1": [], "2": [make_game(1)]}

        def fake_fetch(url, timeout):
            if "/schedule/content/all" in url:
                page = url.split("page=")[1]
                return valid_html(f"p{page}", next_page=int(page) + 1 if page == "1" else None)
            if "board/list" in url:
                return LOGIN_HTML
            raise AssertionError(url)

        buf = io.StringIO()
        with mock.patch.object(fetch, "fetch_html", side_effect=fake_fetch), mock.patch.object(
            fetch.time, "sleep", lambda *_: None
        ), mock.patch.object(fetch, "datetime", _FixedDatetime), mock.patch.object(
            fetch, "parse_schedule_page", side_effect=lambda html, season: pages["2" if 'data-test="page-p2"' in html else "1"]
        ), contextlib.redirect_stdout(buf):
            code = fetch.run_fetch(args, path)
        self.assertEqual(code, fetch.EXIT_OK)
        self.assertIn("1경기 파싱됨", buf.getvalue())

    def test_fetch_html_unifies_connection_reset_as_network_error(self):
        with mock.patch.object(fetch, "urlopen", side_effect=ConnectionResetError("reset")):
            with self.assertRaises(fetch.NetworkError):
                fetch.fetch_html("https://example.invalid/", 0.1)

    def test_parse_schedule_page_excludes_cup_friendly_keywords(self):
        html = _schedule_row_html("A", "1", "B", "2", extra="", league="북원리그") + _schedule_row_html(
            "C", "3", "D", "4", league="컵대회", date="2027-04-12"
        )
        html = html.replace("</body></html>", "", 1)
        merged = (
            html
            + _schedule_row_html("C", "3", "D", "4", league="컵대회", date="2027-04-12").split("<body>")[1].replace("</body></html>", "")
            + "</body></html>"
        )
        games = fetch.parse_schedule_page(merged, 2027)
        self.assertEqual([(g["home"], g["away"]) for g in games], [("B", "A")])

    def test_parse_schedule_page_excludes_local_cup_tournaments(self):
        for cup in ("원주시장기", "북원리그 협회장기", "연합회장기"):
            html = _schedule_row_html("A", "1", "B", "2", league=cup, date="2027-05-02")
            self.assertEqual(fetch.parse_schedule_page(html, 2027), [], f"{cup} must be excluded")

    def test_enrich_club_ids_from_clubs_fills_unique_and_skips_ambiguous(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        clubs_path = Path(tmp.name) / "clubs.json"
        clubs_path.write_text(
            json.dumps({
                "3085": {"club_id": "3085", "latest_name": "WOLVES", "names_seen": ["울브즈"]},
                "1001": {"club_id": "1001", "latest_name": "중복팀", "names_seen": []},
                "1002": {"club_id": "1002", "latest_name": "중복팀", "names_seen": []},
            }, ensure_ascii=False),
            encoding="utf-8",
        )
        games = [
            {"home": "WOLVES", "away": "중복팀"},
            {"home": "울브즈", "away": "미등록팀"},
        ]
        filled = fetch.enrich_club_ids_from_clubs(games, clubs_path=clubs_path)
        self.assertEqual(filled, 2)
        self.assertEqual(games[0].get("home_club_id"), "3085")
        self.assertIsNone(games[0].get("away_club_id"))
        self.assertEqual(games[1].get("home_club_id"), "3085")
        self.assertIsNone(games[1].get("away_club_id"))


if __name__ == "__main__":
    unittest.main()
