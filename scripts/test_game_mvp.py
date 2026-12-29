#!/usr/bin/env python3
"""2027 통합 일정→결과 — 수훈 타자 공식 · 하이라이트 · 결과 파싱 단위 테스트.

실행: python3 -m unittest scripts/test_game_mvp.py -v
(vitest `npm test` 에서도 이 테스트를 자동 실행한다)
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import fetch_upcoming_schedule as schedule  # noqa: E402
import game_mvp as mvp  # noqa: E402


def row(**kw):
    base = {
        "name": "테스트",
        "back_num": "17",
        "s1": 0,
        "d2": 0,
        "d3": 0,
        "hr": 0,
        "ab": 0,
        "h": 0,
        "rbi": 0,
        "r": 0,
        "bb": 0,
        "hbp": 0,
        "sb": 0,
    }
    base.update(kw)
    return base


class MvpFormulaTest(unittest.TestCase):
    def test_score_formula(self):
        line = mvp.batter_line(
            row(s1=2, d2=1, d3=0, hr_otf=1, hr_ground=0, ab=5, h=4, rbi=4, r=2, bb=1, hbp=1, sb=1)
        )
        # 2*1 + 1*2 + 1*4 + 4*1.5 + 2*1.0 + (1+1)*0.8 + 1*0.5 - (5-4)*0.5 = 17.6
        self.assertEqual(mvp.batter_score(line), 17.6)

    def test_threshold_below_3_returns_none(self):
        # 2타수 1안타 0타점 1득점 = 1 + 1 - 0.5 = 1.5 < 3.0
        b = row(name="투수전", s1=1, ab=2, h=1, r=1)
        self.assertIsNone(mvp.pick_mvp_batter([b]))

    def test_threshold_boundary_3_0_eligible(self):
        # 1루타 1 + 타점 1*1.5 + 득점 1 - 아웃 1*0.5 = 3.0 → 정확히 3.0 이상만 선정
        b = row(name="경계", s1=1, ab=2, h=1, rbi=1, r=1)
        line = mvp.batter_line(b)
        self.assertEqual(mvp.batter_score(line), 3.0)
        picked = mvp.pick_mvp_batter([b])
        self.assertIsNotNone(picked)
        self.assertEqual(picked["name"], "경계")

    def test_cycle_otf_home_run_highlight_first(self):
        b = row(
            name="사이클",
            s1=1,
            d2=1,
            d3=1,
            hr=1,
            ab=4,
            h=4,
            rbi=2,
            r=3,
            pas_full=[
                {"outcome": "1B", "flags": []},
                {"outcome": "2B", "flags": []},
                {"outcome": "3B", "flags": []},
                {"outcome": "HR", "flags": ["OTF_HR"]},
            ],
        )
        line = mvp.batter_line(b)
        self.assertTrue(mvp.is_cycle(line))
        self.assertEqual(mvp.highlight_tags(line), ["사이클링 히트", "홈런 1"])
        picked = mvp.pick_mvp_batter([b])
        self.assertEqual(picked["highlights"], ["사이클링 히트", "홈런 1"])

    def test_ground_home_run_excluded_from_cycle_and_hr_label(self):
        # 단타·2루타·3루타 + 그라운드 홈런 → 사이클링 히트 아님 · 홈런 표기 없음
        b = row(
            name="그라운드",
            s1=1,
            d2=1,
            d3=1,
            hr=1,
            ab=4,
            h=4,
            rbi=1,
            r=2,
            pas_full=[
                {"outcome": "1B", "flags": []},
                {"outcome": "2B", "flags": []},
                {"outcome": "3B", "flags": []},
                {"outcome": "HR", "flags": ["ITPHR"]},
            ],
        )
        line = mvp.batter_line(b)
        self.assertEqual(line["hr_otf"], 0)
        self.assertEqual(line["hr_ground"], 1)
        self.assertFalse(mvp.is_cycle(line))
        self.assertEqual(mvp.highlight_tags(line), [])
        # 공식의 홈런 항에서도 제외: 1*1 + 1*2 + 1*3 + 1*1.5 + 2*1.0 - 0 = 9.5 (홈런*4 없음)
        self.assertEqual(mvp.batter_score(line), 9.5)

    def test_ground_home_run_never_mixed_with_otf_hr(self):
        b = row(
            name="혼합",
            s1=0,
            d2=0,
            d3=0,
            hr=2,
            ab=4,
            h=2,
            rbi=2,
            r=2,
            pas_full=[
                {"outcome": "HR", "flags": ["OTF_HR"]},
                {"outcome": "HR", "flags": ["ITPHR"]},
            ],
        )
        line = mvp.batter_line(b)
        self.assertEqual((line["hr_otf"], line["hr_ground"]), (1, 1))
        self.assertEqual(mvp.highlight_tags(line), ["홈런 1"])

    def test_tie_breakers_rbi_then_extra_base_then_ab(self):
        # ① 점수 동률(4.5) → 타점 많은 쪽
        x = row(name="X", s1=1, d2=1, ab=4, h=2, rbi=1, r=1)  # 4.5
        y = row(name="Y", s1=1, d2=1, ab=5, h=2, rbi=2, r=0)  # 4.5 · 타점 2
        self.assertEqual(mvp.pick_mvp_batter([x, y])["name"], "Y")
        # ② 점수(4.0)·타점(1) 동률 → 장타("장루타+장외홈런") 많은 쪽
        p = row(name="P", s1=3, ab=4, h=3, rbi=1, r=0)  # 4.0 · 장타 0
        q = row(name="Q", d2=1, ab=2, h=1, rbi=1, r=1)  # 4.0 · 장타 1
        self.assertEqual(mvp.pick_mvp_batter([p, q])["name"], "Q")
        # ③ 점수(4.0)·타점(1)·장타(1) 동률 → 타수 적은 쪽
        m = row(name="M", s1=1, d2=1, ab=3, h=2, rbi=1, r=0)  # 4.0 · 타수 3
        n = row(name="N", s1=1, d2=1, ab=5, h=2, rbi=1, r=1)  # 4.0 · 타수 5
        self.assertEqual(mvp.pick_mvp_batter([m, n])["name"], "M")

    def test_forfeit_returns_no_mvp_no_pitcher(self):
        b = row(name="몰수", s1=3, ab=3, h=3, rbi=3, r=3)
        p = {"name": "승리투수", "result": "승", "ip_str": "5", "h": 3, "so": 5, "r": 1}
        self.assertEqual(mvp.build_game_result([b], [p], forfeit=True), {})

    def test_winning_pitcher_and_summary(self):
        rows = [
            {"name": "첫투수", "result": "패", "ip_str": "4", "h": 6, "so": 3, "r": 5},
            {"name": "승리투수", "result": "승", "ip_str": "2/3", "h": 1, "so": 2, "r": 0},
        ]
        picked = mvp.pick_winning_pitcher(rows)
        self.assertEqual(picked["name"], "승리투수")
        self.assertEqual(picked["summary"], "2/3이닝 1피안타 2삼진 0실점")
        self.assertIsNone(mvp.pick_winning_pitcher([rows[0]]))

    def test_back_number_zero_dropped(self):
        line = mvp.batter_line(row(name="우재호", back_num="0", s1=1, ab=1, h=1))
        self.assertIsNone(line["back_number"])


class ScheduleParsingTest(unittest.TestCase):
    HTML_PAGE = """
    <table class="game_table">
      <tr><td>3월 20일(일) 09:00</td><td>북원리그</td><td>태장2구장</td><td>1게임</td>
        <td><div class="game team1">
          <div class="team1"><a href="/club/?club_idx=3085"><span class="team_name">WOLVES</span><span class="score">9</span></a></div>
          <div class="team2"><a href="/club/?club_idx=39876"><span class="team_name">노블레스</span><span class="score">4</span></a></div>
        </div></td>
        <td><a href="/league/schedule/content/boxscore?lig_idx=146&game_idx=900001&group_code=0">BOX SCORE</a></td></tr>
      <tr><td>3월 27일(일) 11:00</td><td>북원리그</td><td>태장2구장</td><td>1게임</td>
        <td><div class="game">
          <div class="team1"><a href="/club/?club_idx=3085"><span class="team_name">WOLVES</span></a></div>
          <div class="team2"><a href="/club/?club_idx=39876"><span class="team_name">노블레스</span></a></div>
        </div></td><td></td></tr>
      <tr><td>4월 03일(토) 09:00</td><td>영서리그</td><td>태장3구장</td><td>1게임</td>
        <td><div class="game team2">
          <div class="team1"><a href="/club/?club_idx=1435"><span class="team_name">모라치기</span><span class="score">0</span></a></div>
          <div class="team2 exp"><a href="/club/?club_idx=2557"><span class="team_name">원주 라피즈</span><span class="exp_win">몰수승</span><span class="score">7</span></a></div>
        </div></td>
        <td><a href="/league/schedule/content/boxscore?lig_idx=146&game_idx=900002">BOX SCORE</a></td></tr>
      <tr><td>4월 10일(토) 09:00</td><td>영서리그</td><td>태장2구장</td><td>1게임</td>
        <td><div class="game">
          <div class="team1"><span class="team_name">모라치기</span></div>
          <div class="team2"><span class="team_name">원주 라피즈</span></div>
        </div></td><td>우천 취소</td></tr>
    </table>
    """

    def test_parse_schedule_page_states(self):
        games = schedule.parse_schedule_page(self.HTML_PAGE, 2027)
        self.assertEqual([g["status"] for g in games], ["completed", "scheduled", "forfeit", "cancelled"])
        done = games[0]
        # [2026-12-29 실측 확정] 공식 일정 페이지 team1(좌측)=원정(3루·초공) · team2(우측)=홈(1루·말공)
        # 2026시즌 49경기 박스스코어(dl.team.left=초공/away · right=말공/home) 1:1 교차검증 결과
        self.assertEqual((done["home"], done["away"]), ("노블레스", "WOLVES"))
        self.assertEqual((done["home_score"], done["away_score"]), (4, 9))
        self.assertEqual((done["home_club_id"], done["away_club_id"]), ("39876", "3085"))
        self.assertEqual(done["note"] if "note" in done else None, None)
        sched = games[1]
        self.assertNotIn("home_score", sched)
        self.assertNotIn("away_score", sched)
        forfeit = games[2]
        self.assertEqual(forfeit["status"], "forfeit")
        # 팀1 모라치기(원정) 0 · 팀2 원주 라피즈(홈) 7 몰수승
        self.assertEqual((forfeit["home"], forfeit["away"]), ("원주 라피즈", "모라치기"))
        self.assertEqual((forfeit["home_score"], forfeit["away_score"]), (7, 0))
        self.assertEqual(forfeit["note"], "몰수승")
        cancelled = games[3]
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertIn("우천", cancelled["note"])

    def test_validate_payload_rules(self):
        base_game = {
            "id": "gameone-schedule-1",
            "league": "bukwon",
            "date": "2027-03-20",
            "dayLabel": "일",
            "time": "09:00",
            "stadium": "태장2구장",
            "home": "WOLVES",
            "away": "노블레스",
            "status": "completed",
            "home_score": 9,
            "away_score": 4,
            "mvp_batter": {"name": "홍길동", "summary": "3타수 2안타 2타점", "highlights": ["사이클링 히트", "홈런 1"]},
            "winning_pitcher": {"name": "김투수", "summary": "6이닝 7삼진 2실점"},
        }
        payload = {"season": 2027, "updatedAt": None, "sourceUrl": schedule.SOURCE_URL, "games": [base_game]}
        self.assertEqual(schedule.validate_payload(payload, 2027), [])
        # 몰수 경기에 수훈·승리 투수가 있으면 오류
        bad_forfeit = dict(base_game, status="forfeit", note="몰수승")
        payload["games"] = [bad_forfeit]
        errs = schedule.validate_payload(payload, 2027)
        self.assertTrue(any("mvp_batter" in e for e in errs))
        # 옛 상태값(canceled/done)은 하위 호환으로 통과
        legacy = dict(base_game, status="canceled", note="우천 취소")
        legacy.pop("home_score")
        legacy.pop("away_score")
        legacy.pop("mvp_batter")
        legacy.pop("winning_pitcher")
        payload["games"] = [legacy]
        self.assertEqual(schedule.validate_payload(payload, 2027), [])

    def test_parse_boxscore_result_real_fixture(self):
        fp = ROOT / "data" / "raw" / "boxscore" / "boxscore_2026_1722157.html"
        if not fp.exists():
            self.skipTest("2026 boxscore fixture 없음")
        html = fp.read_text(encoding="utf-8", errors="replace")
        result = schedule.parse_boxscore_result(
            html,
            home_name="청춘야구단A",
            away_name="평창쉬리야구단",
            home_score=15,
            away_score=2,
        )
        self.assertEqual(result["mvp_batter"]["name"], "우재호")
        self.assertEqual(result["mvp_batter"]["score"], 14.0)
        self.assertEqual(result["winning_pitcher"]["name"], "나동주")
        # 몰수 경기는 박스스코어를 읽지 않는다
        self.assertEqual(
            schedule.parse_boxscore_result(
                html, home_name="청춘야구단A", away_name="평창쉬리야구단", home_score=7, away_score=0, forfeit=True
            ),
            {},
        )


if __name__ == "__main__":
    unittest.main()
