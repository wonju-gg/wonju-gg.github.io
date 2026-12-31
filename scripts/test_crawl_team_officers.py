#!/usr/bin/env python3
"""scripts/crawl_team_officers.py 단위 테스트.

대상: 게임원 락커룸 임원(감독·단장) 파싱 · 직책 필터(총무 제외) · WOLVES 수동 오버라이드 ·
      실패 팀 보존 · 429 즉시 중단 · noop 저장 · 활성 시즌/팀 도출.
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import crawl_team_officers as cto  # noqa: E402


def _player_li(role: str | list[str] | None, name_line: str, dt_line: str) -> str:
    roles = [role] if isinstance(role, str) else list(role or [])
    # 실제 게임원 HTML 처럼 한 카드에 직책 배지가 여러 개 붙을 수 있다(코치+감독, 단장+감독 등).
    staff = "\n\t\t\t\t".join(f'<strong class="staff"><span>{r}</span></strong>' for r in roles)
    return f"""
        <li>
            <div class="player on">
                {staff}
                <dl class="history">
                    <dt>플레이어</dt>
                    <dd>
                        <span class="rank">-위</span>
                        {name_line}
                    </dd>
                    <dd><span class="score">0.00</span></dd>
                    <dd>타자WAR 0.00</dd>
                </dl>
            </div>
            <dl class="info">
                <dt>{dt_line}</dt>
                <dd>우익수 | 우투우타</dd>
                <dd><a href="/locker/?group_code=SECRETGROUPCODE123">라커룸가기</a></dd>
            </dl>
        </li>"""


WOLVES_HTML = (
    "<html><head><title>WOLVES</title></head><body><ul class=\"player_list\">"
    + _player_li("총무", "김원섭(52)", "52.김원섭")
    + _player_li(None, "김정식(99)", "99.김정식")
    + _player_li("마스터", "송병희(71)", "71.송병희")
    + _player_li("감독", "이준석(1)", "1.이준석")
    + "</ul></body></html>"
)

DODGERS_HTML = (
    "<html><head><title>원주다저스</title></head><body><ul class=\"player_list\">"
    + _player_li("주장", "강석우(7)", "7.강석우")
    + _player_li("감독", "김윤기(01)", "01.김윤기")
    + _player_li("마스터", "김환진(23)", "23.김환진")
    + _player_li("단장", "조철운(48)", "48.조철운")
    + "</ul></body></html>"
)


class _FakeResponse:
    def __init__(self, status_code: int, text: str = ""):
        self.status_code = status_code
        self.text = text
        self.encoding = "utf-8"


class _FakeSession:
    def __init__(self, pages: dict[str, object]):
        self.pages = pages
        self.calls: list[str] = []

    def get(self, url: str, timeout: int = 0):
        cid = url.split("club_idx=")[1]
        self.calls.append(cid)
        page = self.pages.get(cid)
        if isinstance(page, Exception):
            raise page
        if isinstance(page, tuple):
            return _FakeResponse(page[0], page[1])
        return _FakeResponse(200, str(page))


class ParseTests(unittest.TestCase):
    def test_parse_extracts_staff_role_name_back_number_original_role_text(self):
        parsed = cto.parse_club_officers(WOLVES_HTML)
        self.assertEqual(parsed["team_name"], "WOLVES")
        self.assertEqual(
            [(o["role"], o["name"], o["back_number"]) for o in parsed["staff"]],
            [("총무", "김원섭", "52"), ("마스터", "송병희", "71"), ("감독", "이준석", "1")],
        )
        # 직책 없는 일반 선수(김정식)는 제외
        self.assertNotIn("김정식", [o["name"] for o in parsed["staff"]])

    def test_parse_dodgers_zero_padded_back_number_kept_as_string(self):
        parsed = cto.parse_club_officers(DODGERS_HTML)
        self.assertEqual(parsed["team_name"], "원주다저스")
        roles = {o["role"]: (o["name"], o["back_number"]) for o in parsed["staff"]}
        self.assertEqual(roles["감독"], ("김윤기", "01"))
        self.assertEqual(roles["단장"], ("조철운", "48"))
        self.assertEqual(roles["주장"], ("강석우", "7"))
        self.assertEqual(roles["마스터"], ("김환진", "23"))

    def test_parse_never_keeps_sensitive_fields_or_group_code(self):
        parsed = cto.parse_club_officers(WOLVES_HTML)
        text = json.dumps(parsed, ensure_ascii=False)
        self.assertNotIn("SECRETGROUPCODE123", text)
        for officer in parsed["staff"]:
            self.assertTrue(set(officer).issubset(set(cto.ALLOWED_STAFF_KEYS)))
        self.assertTrue(all(set(o) <= {"role", "name", "back_number"} for o in parsed["staff"]))

    def test_parse_falls_back_to_info_dt_when_history_missing(self):
        html = (
            "<html><head><title>테스트팀</title></head><body><ul class=\"player_list\"><li>"
            '<div class="player on"><strong class="staff"><span>감독</span></strong>'
            '<dl class="info"><dt>12.홍길동</dt><dd>내야수</dd></dl></div></li></ul></body></html>'
        )
        parsed = cto.parse_club_officers(html)
        self.assertEqual(parsed["staff"], [{"role": "감독", "name": "홍길동", "back_number": "12"}])

    def test_parse_card_with_two_staff_badges_keeps_both_roles_on_same_player(self):
        """회귀(2026-12-30): 한 카드에 코치+감독 배지가 같이 있으면 감독이 누락되던 버그."""
        html = (
            "<html><head><title>원주크레인스</title></head><body><ul class=\"player_list\">"
            + _player_li(None, "박상면(0)", "0.박상면")
            + _player_li(["코치", "감독"], "박종윤(1)", "1.박종윤")
            + _player_li("단장", "임영민(2)", "2.임영민")
            + "</ul></body></html>"
        )
        parsed = cto.parse_club_officers(html)
        self.assertEqual(
            [(o["role"], o["name"], o.get("back_number")) for o in parsed["staff"]],
            [("코치", "박종윤", "1"), ("감독", "박종윤", "1"), ("단장", "임영민", "2")],
        )
        self.assertEqual(
            [(o["role"], o["name"], o.get("back_number")) for o in cto.filter_display_roles(parsed["staff"])],
            [("감독", "박종윤", "1"), ("단장", "임영민", "2")],
        )

    def test_parse_card_with_director_and_president_badges_both_map_to_that_player(self):
        """회귀(2026-12-30): `단장`+`감독` 배지가 한 카드에 있을 때 첫 배지만 읽어 역할이 밀리던 버그."""
        html = (
            "<html><head><title>스트라이크</title></head><body><ul class=\"player_list\">"
            + _player_li("총무", "박진우(36)", "36.박진우")
            + _player_li(["단장", "감독"], "방민호(21)", "21.방민호")
            + _player_li("코치", "신종우(18)", "18.신종우")
            + _player_li(None, "송루겸(11)", "11.송루겸")
            + "</ul></body></html>"
        )
        parsed = cto.parse_club_officers(html)
        self.assertEqual(
            [(o["role"], o["name"], o.get("back_number")) for o in parsed["staff"]],
            [
                ("총무", "박진우", "36"),
                ("단장", "방민호", "21"),
                ("감독", "방민호", "21"),
                ("코치", "신종우", "18"),
            ],
        )
        # 노출 직책은 감독 → 단장 순으로 같은 선수(방민호)에 붙고, 다른 선수에게 밀리지 않는다.
        self.assertEqual(
            [(o["role"], o["name"], o.get("back_number")) for o in cto.filter_display_roles(parsed["staff"])],
            [("감독", "방민호", "21"), ("단장", "방민호", "21")],
        )

    def test_parse_staff_badge_after_history_still_matches_same_li_only(self):
        """직책 배지가 이름(dl.history) 뒤에 있어도 같은 <li> 안이면 매칭되고, 다른 카드로 넘어가지 않는다."""
        html = (
            "<html><head><title>테스트팀</title></head><body><ul class=\"player_list\">"
            "<li><a href=\"/member/login\">로그인</a></li>"
            '<li><div class="player on"><dl class="history"><dt>플레이어</dt><dd>'
            '<span class="rank">-위</span> 구본웅(0)</dd><dd><span class="score">0.00</span></dd></dl>'
            '<strong class="staff"><span>감독</span></strong></div>'
            '<dl class="info"><dt>0.구본웅</dt><dd>미지정</dd></dl></li>'
            '<li><div class="player on"><dl class="history"><dt>플레이어</dt><dd>'
            '<span class="rank">-위</span> 박건우(27)</dd></dl>'
            '<strong class="staff"><span>마스터</span></strong></div>'
            '<dl class="info"><dt>27.박건우</dt><dd>내야수</dd></dl></li>'
            "</ul></body></html>"
        )
        parsed = cto.parse_club_officers(html)
        self.assertEqual(
            [(o["role"], o["name"], o.get("back_number")) for o in parsed["staff"]],
            [("감독", "구본웅", "0"), ("마스터", "박건우", "27")],
        )
        self.assertEqual(
            [(o["role"], o["name"], o.get("back_number")) for o in cto.filter_display_roles(parsed["staff"])],
            [("감독", "구본웅", "0")],
        )

    def test_parse_ignores_non_player_li_between_cards(self):
        """내비게이션 <li>가 사이에 끼어도 선수 카드(<div class=player>)만 읽는다."""
        html = (
            "<html><head><title>강원 풀베이스</title></head><body><ul class=\"nav\">"
            '<li class="on"><a href="?club_idx=7990">전체</a></li>'
            "</ul><ul class=\"player_list\">"
            + _player_li(["코치", "감독"], "김성호(55)", "55.김성호")
            + '</ul><ul class="nav"><li><span>한국 프로야구 페넌트레이스</span></li></ul>'
            + "</body></html>"
        )
        parsed = cto.parse_club_officers(html)
        self.assertEqual(
            [(o["role"], o["name"], o.get("back_number")) for o in cto.filter_display_roles(parsed["staff"])],
            [("감독", "김성호", "55")],
        )
        self.assertEqual(parsed["team_name"], "강원 풀베이스")

    def test_filter_display_roles_only_director_and_president_sorted(self):
        raw = cto.parse_club_officers(WOLVES_HTML)["staff"]
        filtered = cto.filter_display_roles(raw)
        self.assertEqual(
            filtered,
            [
                {"role": "감독", "name": "이준석", "back_number": "1"},
            ],
        )
        raw2 = cto.parse_club_officers(DODGERS_HTML)["staff"]
        filtered2 = cto.filter_display_roles(raw2)
        self.assertEqual([o["role"] for o in filtered2], ["감독", "단장"])
        self.assertEqual([o["name"] for o in filtered2], ["김윤기", "조철운"])
        # 총무·주장·마스터는 절대 남지 않는다
        self.assertFalse(any(o["role"] in ("총무", "주장", "마스터") for o in filtered2))


class OverrideTests(unittest.TestCase):
    def test_wolves_manual_override_has_exactly_director_lee_and_president_kim(self):
        crawled = {
            "3085": {
                "team_name": "WOLVES",
                "source": cto.SOURCE_CRAWL,
                "staff": [
                    {"role": "감독", "name": "이준석", "back_number": "1"},
                    {"role": "총무", "name": "김원섭", "back_number": "52"},
                    {"role": "마스터", "name": "송병희", "back_number": "71"},
                ],
            }
        }
        out = cto.apply_manual_overrides(crawled, {"3085": "WOLVES"})
        wolves = out["3085"]
        self.assertEqual(wolves["source"], "manual_override_2027")
        self.assertEqual(wolves["team_name"], "WOLVES")
        self.assertEqual(
            wolves["staff"],
            [
                {"role": "감독", "name": "이준석", "back_number": "1"},
                {"role": "단장", "name": "김원섭", "back_number": "52"},
            ],
        )
        roles = [o["role"] for o in wolves["staff"]]
        self.assertNotIn("총무", roles)
        self.assertNotIn("마스터", roles)

    def test_manual_override_definition_matches_user_direction(self):
        spec = cto.MANUAL_OVERRIDES["3085"]
        self.assertEqual(spec["staff"], [
            {"role": "감독", "name": "이준석", "back_number": "1"},
            {"role": "단장", "name": "김원섭", "back_number": "52"},
        ])


#: 2027 공식 참가신청 공지(post_idx=861235) 댓글 대조(2026-12-31)로 바뀐 13팀 — 감독 → 단장 순.
EXPECTED_2027_REGISTRATION_13: dict[str, tuple[str, list[tuple[str, str, str]]]] = {
    "7990": ("강원 풀베이스", [("감독", "정해창", "5"), ("단장", "정해창", "5")]),
    "3427": ("MSC 의대", [("감독", "오창기", "97"), ("단장", "오창기", "97")]),
    "16776": ("싹쓰리 야구단", [("감독", "이성주", "10"), ("단장", "김태현", "22")]),
    "42267": ("파파특공대", [("감독", "조성신", "74"), ("단장", "박혁순", "16")]),
    "3290": ("평창쉬리야구단", [("감독", "함호식", "16"), ("단장", "김형규", "33")]),
    "42133": ("원주크레인스", [("감독", "김진원", "46"), ("단장", "임영민", "2")]),
    "42204": ("SexyGuys", [("감독", "구본웅", "0"), ("단장", "최광준", "2")]),
    "8091": ("ROTC 다이아몬즈", [("감독", "황희중", "7"), ("단장", "이창기", "24")]),
    "39876": ("노블레스", [("감독", "이장희", "18"), ("단장", "이석희", "17")]),
    "19215": ("명성S 야구단", [("감독", "유웅선", "2"), ("단장", "홍선호", "41")]),
    "1435": ("명성 야구단", [("감독", "임병선", "47"), ("단장", "김형일", "33")]),
    "37216": ("원주 가디언즈", [("감독", "윤석영", "22"), ("단장", "이학수", "63")]),
    "32698": ("GF로얄스", [("감독", "임성수", "22"), ("단장", "김용근", "47")]),
}

#: 댓글=락커룸 일치로 기존 데이터를 그대로 두는 8팀(+ WOLVES 3085 오버라이드) · 미댓글 10팀
UNCHANGED_LOCKER_TEAMS = (
    "37461", "42361", "32538", "14602", "12335", "3505", "3372", "39005",
    "466", "1319", "2557", "3217", "11752", "14225", "16157", "24648", "35150", "37244",
)


class Registration2027OverrideTests(unittest.TestCase):
    def test_overrides_contain_13_registration_teams_plus_wolves_only_role_name_number(self):
        self.assertEqual(set(cto.MANUAL_OVERRIDES), set(EXPECTED_2027_REGISTRATION_13) | {"3085"})
        for cid, (team_name, expected_staff) in EXPECTED_2027_REGISTRATION_13.items():
            spec = cto.MANUAL_OVERRIDES[cid]
            self.assertEqual(spec["source"], "manual_override_2027", cid)
            self.assertEqual(spec["team_name"], team_name, cid)
            self.assertEqual(
                [(o["role"], o["name"], o.get("back_number")) for o in spec["staff"]],
                expected_staff,
                cid,
            )
            for officer in spec["staff"]:
                self.assertTrue(set(officer) <= set(cto.ALLOWED_STAFF_KEYS), cid)
                self.assertIn(officer["role"], ("감독", "단장"), cid)
                self.assertRegex(officer.get("back_number", ""), r"^\d{1,3}$", cid)
        # 전화번호 패턴·총무 없음
        raw = json.dumps(cto.MANUAL_OVERRIDES, ensure_ascii=False)
        self.assertNotRegex(raw, r"01\d[\s-]?\d{3,4}[\s-]?\d{4}")
        self.assertNotIn("총무", raw)

    def test_weekly_crawl_old_locker_room_data_is_blocked_by_the_13_overrides(self):
        """주간 배치가 락커룸 구데이터(예전 감독·빈칸)를 다시 긁어와도 오버라이드가 이긴다."""
        crawled = {
            cid: {
                "team_name": team_name,
                "source": cto.SOURCE_CRAWL,
                "staff": [{"role": "감독", "name": "락커룸옛감독", "back_number": "99"}],
            }
            for cid, (team_name, _staff) in EXPECTED_2027_REGISTRATION_13.items()
        }
        crawled["3085"] = {
            "team_name": "WOLVES",
            "source": cto.SOURCE_CRAWL,
            "staff": [{"role": "총무", "name": "옛총무", "back_number": "7"}],
        }
        all_teams = {cid: name for cid, (name, _s) in EXPECTED_2027_REGISTRATION_13.items()}
        all_teams["3085"] = "WOLVES"
        out = cto.apply_manual_overrides(crawled, all_teams)
        for cid, (team_name, expected_staff) in EXPECTED_2027_REGISTRATION_13.items():
            self.assertEqual(out[cid]["source"], "manual_override_2027", cid)
            self.assertEqual(out[cid]["team_name"], team_name, cid)
            self.assertEqual(
                [(o["role"], o["name"], o.get("back_number")) for o in out[cid]["staff"]],
                expected_staff,
                cid,
            )
        self.assertEqual(
            [(o["role"], o["name"], o.get("back_number")) for o in out["3085"]["staff"]],
            [("감독", "이준석", "1"), ("단장", "김원섭", "52")],
        )

    def test_crawl_all_with_fake_session_returns_official_values_for_the_13_teams(self):
        """실제 crawl_all 흐름(필터 → 오버라이드)에서도 13팀 공식 값이 최종 저장된다."""
        html_by_club = {
            cid: (
                f"<html><head><title>{name}</title></head><body><ul class=\"player_list\">"
                + _player_li("감독", "구감독(11)", "11.구감독")
                + "</ul></body></html>"
            )
            for cid, (name, _staff) in EXPECTED_2027_REGISTRATION_13.items()
        }
        session = _FakeSession(html_by_club)
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            patches = [
                mock.patch.object(cto, "PUB_PATH", tmp / "public" / "team_officers.json"),
                mock.patch.object(cto, "OUT_PATH", tmp / "out" / "team_officers.json"),
                mock.patch.object(cto, "OUT_DIR", tmp / "out"),
                mock.patch.object(cto, "PUBLIC_DATA", tmp / "public"),
                mock.patch.object(cto, "resolve_active_season", return_value=2026),
                mock.patch.object(
                    cto, "resolve_active_teams", return_value={cid: name for cid, (name, _s) in EXPECTED_2027_REGISTRATION_13.items()}
                ),
                mock.patch.object(cto.time, "sleep", lambda *_a, **_k: None),
            ]
            for p in patches:
                p.start()
            try:
                payload, stats = cto.crawl_all(2026, session=session, log=lambda _m: None)
            finally:
                for p in reversed(patches):
                    p.stop()
        self.assertEqual(stats["ok"], 13)
        for cid, (team_name, expected_staff) in EXPECTED_2027_REGISTRATION_13.items():
            entry = payload["teams"][cid]
            self.assertEqual(entry["source"], "manual_override_2027", cid)
            self.assertEqual(
                [(o["role"], o["name"], o.get("back_number")) for o in entry["staff"]],
                expected_staff,
                cid,
            )


class CrawlAllTests(unittest.TestCase):
    def _patch_paths(self, tmp: Path):
        return [
            mock.patch.object(cto, "PUB_PATH", tmp / "public" / "team_officers.json"),
            mock.patch.object(cto, "OUT_PATH", tmp / "out" / "team_officers.json"),
            mock.patch.object(cto, "OUT_DIR", tmp / "out"),
            mock.patch.object(cto, "PUBLIC_DATA", tmp / "public"),
        ]

    def _run_with_patches(self, tmp: Path, session, teams: dict[str, str], season: int = 2026):
        patches = self._patch_paths(tmp) + [
            mock.patch.object(cto, "resolve_active_season", return_value=season),
            mock.patch.object(cto, "resolve_active_teams", return_value=teams),
            mock.patch.object(cto.time, "sleep", lambda *_a, **_k: None),
        ]
        for p in patches:
            p.start()
        try:
            return cto.crawl_all(season, session=session, log=lambda _m: None)
        finally:
            for p in reversed(patches):
                p.stop()

    def test_crawl_all_filters_to_director_president_and_counts_failures_without_preserving_when_none(self):
        teams = {"37461": "원주다저스", "99999": "없는팀"}
        session = _FakeSession({"37461": DODGERS_HTML, "99999": (500, "")})
        with tempfile.TemporaryDirectory() as td:
            payload, stats = self._run_with_patches(Path(td), session, teams)
        self.assertEqual(stats["ok"], 1)
        self.assertEqual(stats["fail"], 1)
        self.assertEqual(stats["preserved"], 0)
        self.assertEqual(list(payload["teams"].keys()), ["37461"])
        self.assertEqual([o["role"] for o in payload["teams"]["37461"]["staff"]], ["감독", "단장"])

    def test_failed_team_preserves_existing_and_wolves_override_wins(self):
        teams = {"3085": "WOLVES", "37461": "원주다저스"}
        session = _FakeSession({"3085": WOLVES_HTML, "37461": (500, "")})
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            (tmp / "public").mkdir()
            (tmp / "out").mkdir()
            existing = {
                "updated_at": "2026-12-29T00:00:00+09:00",
                "season": 2026,
                "teams": {
                    "37461": {
                        "team_name": "원주다저스",
                        "staff": [
                            {"role": "감독", "name": "김윤기", "back_number": "01"},
                            {"role": "총무", "name": "옛총무", "back_number": "9"},
                        ],
                    }
                },
            }
            (tmp / "public" / "team_officers.json").write_text(json.dumps(existing, ensure_ascii=False), encoding="utf-8")
            payload, stats = self._run_with_patches(tmp, session, teams)
        self.assertEqual(stats["fail"], 1)
        self.assertEqual(stats["preserved"], 1)
        # 실패한 팀은 기존에서 보존(단 총무는 필터로 제거)
        self.assertEqual(
            payload["teams"]["37461"]["staff"],
            [{"role": "감독", "name": "김윤기", "back_number": "01"}],
        )
        # WOLVES 는 크롤링 원문(총무·마스터 포함)과 무관하게 오버라이드 2명만
        wolves = payload["teams"]["3085"]
        self.assertEqual(wolves["source"], "manual_override_2027")
        self.assertEqual(
            wolves["staff"],
            [
                {"role": "감독", "name": "이준석", "back_number": "1"},
                {"role": "단장", "name": "김원섭", "back_number": "52"},
            ],
        )

    def test_http_429_aborts_remaining_requests_and_preserves_existing(self):
        teams = {"1": "A", "2": "B", "3": "C"}
        session = _FakeSession({"1": (429, ""), "2": DODGERS_HTML, "3": DODGERS_HTML})
        with tempfile.TemporaryDirectory() as td:
            payload, stats = self._run_with_patches(Path(td), session, teams)
        self.assertEqual(session.calls, ["1"])
        self.assertEqual(stats["aborted"], 2)
        self.assertEqual(payload["teams"], {})  # 보존할 기존 데이터 없음


class SaveTests(unittest.TestCase):
    def test_save_payload_writes_pretty_and_compact_then_noop(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            with mock.patch.object(cto, "PUB_PATH", tmp / "public" / "team_officers.json"), \
                 mock.patch.object(cto, "OUT_PATH", tmp / "out" / "team_officers.json"), \
                 mock.patch.object(cto, "OUT_DIR", tmp / "out"), \
                 mock.patch.object(cto, "PUBLIC_DATA", tmp / "public"):
                payload = cto.build_payload(2026, {"3085": {"team_name": "WOLVES", "source": "manual_override_2027", "staff": []}})
                self.assertTrue(cto.save_payload(payload))
                pretty = (tmp / "out" / "team_officers.json").read_text(encoding="utf-8")
                compact = (tmp / "public" / "team_officers.json").read_text(encoding="utf-8")
                self.assertIn("\n  ", pretty)
                self.assertNotIn("\n", compact)
                self.assertEqual(json.loads(compact)["season"], 2026)
                # 같은 teams → noop (updated_at 달라도 파일 유지)
                payload2 = dict(payload, updated_at="2099-01-01T00:00:00+09:00")
                self.assertFalse(cto.save_payload(payload2))
                self.assertEqual(json.loads((tmp / "public" / "team_officers.json").read_text(encoding="utf-8"))["updated_at"], payload["updated_at"])


class SeasonTests(unittest.TestCase):
    def test_resolve_active_season_ignores_empty_next_season_schedule(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            rankings = tmp / "rankings.json"
            rankings.write_text(json.dumps({"meta": {"seasons": [2025, 2026]}}), encoding="utf-8")
            sched = tmp / "sched.json"
            sched.write_text(json.dumps({"season": 2027, "games": []}), encoding="utf-8")
            manifest = tmp / "manifest.json"
            manifest.write_text(json.dumps({"season": 2026, "seasons": [2026], "clubs": {}}), encoding="utf-8")
            with mock.patch.object(cto, "RANKINGS_PATH", rankings), \
                 mock.patch.object(cto, "SCHEDULE_UPCOMING_PATH", sched), \
                 mock.patch.object(cto, "EMBLEM_MANIFEST_PATH", manifest):
                self.assertEqual(cto.resolve_active_season(), 2026)
                sched.write_text(json.dumps({"season": 2027, "games": [{"home_club_id": "1"}]}), encoding="utf-8")
                self.assertEqual(cto.resolve_active_season(), 2027)
                self.assertEqual(cto.resolve_active_season(2026), 2026)

    def test_resolve_active_teams_merges_rankings_schedule_and_emblems(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            rankings = tmp / "rankings.json"
            rankings.write_text(json.dumps({
                "meta": {"seasons": [2026]},
                "offense": [{"season": 2026, "club_id": "3085", "team": "WOLVES"}],
                "defense": [{"season": 2026, "club_id": "3085", "team": "WOLVES"}, {"season": 2025, "club_id": "9", "team": "옛팀"}],
            }), encoding="utf-8")
            sched = tmp / "sched.json"
            sched.write_text(json.dumps({"season": 2026, "games": [{"home_club_id": "37461", "home_team": "원주다저스"}]}), encoding="utf-8")
            manifest = tmp / "manifest.json"
            manifest.write_text(json.dumps({"season": 2026, "seasons": [2026], "clubs": {"999": {"name": "엠블럼팀"}}}), encoding="utf-8")
            with mock.patch.object(cto, "RANKINGS_PATH", rankings), \
                 mock.patch.object(cto, "SCHEDULE_UPCOMING_PATH", sched), \
                 mock.patch.object(cto, "EMBLEM_MANIFEST_PATH", manifest):
                teams = cto.resolve_active_teams(2026)
        self.assertEqual(teams, {"3085": "WOLVES", "37461": "원주다저스", "999": "엠블럼팀"})

    def test_summarize_counts_director_president(self):
        payload = {
            "season": 2026,
            "teams": {
                "1": {"staff": [{"role": "감독", "name": "가"}, {"role": "단장", "name": "나"}]},
                "2": {"staff": [{"role": "감독", "name": "다"}]},
                "3": {"staff": []},
            },
        }
        self.assertEqual(cto.summarize(payload), {"teams": 3, "감독": 2, "단장": 1, "any": 2})

    def test_real_public_json_contract(self):
        """저장된 실제 team_officers.json 계약 — 감독·단장만 · 2027 댓글 13팀 + WOLVES 오버라이드 · 민감필드 0."""
        path = SCRIPTS.parent / "public" / "data" / "team_officers.json"
        if not path.exists():
            self.skipTest("team_officers.json 없음")
        doc = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(doc["season"], 2026)
        self.assertGreaterEqual(len(doc["teams"]), 30)
        for cid, entry in doc["teams"].items():
            self.assertIn("team_name", entry)
            for officer in entry["staff"]:
                self.assertIn(officer["role"], ("감독", "단장"), cid)
                self.assertTrue(set(officer) <= {"role", "name", "back_number"})
        wolves = doc["teams"]["3085"]
        self.assertEqual(wolves["source"], "manual_override_2027")
        self.assertEqual(
            [(o["role"], o["name"], o["back_number"]) for o in wolves["staff"]],
            [("감독", "이준석", "1"), ("단장", "김원섭", "52")],
        )
        # 2027 참가신청 공식 댓글 반영 13팀
        for cid, (team_name, expected_staff) in EXPECTED_2027_REGISTRATION_13.items():
            entry = doc["teams"][cid]
            self.assertEqual(entry["team_name"], team_name, cid)
            self.assertEqual(entry["source"], "manual_override_2027", cid)
            self.assertEqual(
                [(o["role"], o["name"], o.get("back_number")) for o in entry["staff"]],
                expected_staff,
                cid,
            )
        # 댓글=락커룸 일치 8팀 + 미댓글 10팀은 기존 락커룸 데이터 그대로
        for cid in UNCHANGED_LOCKER_TEAMS:
            self.assertEqual(doc["teams"][cid]["source"], "gameone_locker_room", cid)
        self.assertEqual(
            sum(1 for e in doc["teams"].values() if e["source"] == "manual_override_2027"), 14
        )
        text = path.read_text(encoding="utf-8")
        self.assertNotIn("총무", text)
        # 전화번호 패턴 0건 (이름·직책만 저장)
        self.assertNotRegex(text, r"01\d[\s-]?\d{3,4}[\s-]?\d{4}")
        # pretty 데이터도 같은 내용
        out_path = SCRIPTS.parent / "data" / "out" / "team_officers.json"
        if out_path.exists():
            out_doc = json.loads(out_path.read_text(encoding="utf-8"))
            self.assertEqual(out_doc["teams"], doc["teams"])


if __name__ == "__main__":
    unittest.main()
