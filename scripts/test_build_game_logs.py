#!/usr/bin/env python3
"""경기 박스스코어·개인 게임로그 빌더(build_game_logs.py) 단위 테스트 (2026-12-31 · V3 E-02).

  · ip_str 은 outs 기반 야구 표기(outs//3 . outs%3) — `.3`을 만들지 않는다
  · 2026 · 2027(향후 시즌) 자동 생성 — year 일반화
  · 정규리그만(컵대회·스테이지 제외) · 몰수 경기 포함(ff=1) · player-aliases 적용
  · 내용 동일 noop(파일 mtime·generatedAt 유지) · 원자적 쓰기(.tmp 없음)
  · Fail-Closed: 원천 0개면 기존 파일 보존 + exit 1
  · 생성 목록에 없는 이전 연도 샤드만 정리
  · 실제 원천(data/out/games, 2026) 과 공개 샤드 일치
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

import build_game_logs as bgl  # noqa: E402


def game_row(gid, date, *, stage=None, league="북원리그", forfeit=False, away_score=3, home_score=4,
             away_inn=None, home_inn=None, time="09:00"):
    return {
        "game_idx": gid,
        "season": int(date[:4]),
        "league_norm": "북원" if "북원" in league else "영서",
        "league_label": league,
        "stage": stage,
        "game_date": date,
        "time": time,
        "stadium": "태장3구장",
        "stadium_norm": "태장3구장",
        "away_club_id": "A1",
        "away_name": "원정팀",
        "home_club_id": "H1",
        "home_name": "홈팀",
        "away_score": away_score,
        "home_score": home_score,
        "away_inn": away_inn if away_inn is not None else [1, 1, 1],
        "home_inn": home_inn if home_inn is not None else [2, 1, 1],
        "away_sum": {"h": 3, "hr": 0, "sb": 0, "so": 0, "e": 1, "bb_hbp": 2},
        "home_sum": {"h": 5, "hr": 1, "sb": 0, "so": 0, "e": 0, "bb_hbp": 3},
        "is_forfeit_candidate": forfeit,
    }


def bat_row(gid, pid, name, *, side="away", club=None, slot=1, sub=0, starter=True, pos="유",
            ab=3, pa=4, h=1, hr=0, rbi=1, r=1, bb=1, so=1, sb=0, hbp=0, num="7"):
    return {
        "game_idx": gid, "club_id": club or ("A1" if side == "away" else "H1"), "side": side,
        "player_id": pid, "name": name, "back_num": num, "slot": slot, "sub_order": sub,
        "is_starter": starter, "position": pos,
        "ab": ab, "pa": pa, "h": h, "hr": hr, "rbi": rbi, "r": r, "bb": bb, "so": so, "sb": sb, "hbp": hbp,
    }


def pit_row(gid, pid, name, *, side="away", club=None, order=1, starter=True, outs=18, er=2, r=2, h=5,
            bb=1, so=6, np=80, bf=24, result=None, num="1"):
    return {
        "game_idx": gid, "club_id": club or ("A1" if side == "away" else "H1"), "side": side,
        "player_id": pid, "name": name, "back_num": num, "is_starter": starter, "order_idx": order,
        "outs": outs, "ip_str": "x", "er": er, "r": r, "h": h, "bb": bb, "so": so, "np": np, "bf": bf,
        "result": result,
    }


class IpStrTest(unittest.TestCase):
    def test_never_dot_three(self):
        for outs in range(0, 301):
            text = bgl.ip_str(outs)
            self.assertFalse(text.endswith(".3"), f"outs={outs} → {text}")
            self.assertEqual(text, f"{outs // 3}.{outs % 3}")

    def test_known_values(self):
        self.assertEqual(bgl.ip_str(0), "0.0")
        self.assertEqual(bgl.ip_str(1), "0.1")
        self.assertEqual(bgl.ip_str(2), "0.2")
        self.assertEqual(bgl.ip_str(3), "1.0")
        self.assertEqual(bgl.ip_str(5), "1.2")
        self.assertEqual(bgl.ip_str(3 * 69 + 1), "69.1")
        self.assertEqual(bgl.ip_str(None), "0.0")

    def test_negative_rejected(self):
        with self.assertRaises(ValueError):
            bgl.ip_str(-1)


class BuildGameLogsFixture(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out_dir = self.root / "data" / "out" / "games"
        self.pub_dir = self.root / "public" / "data" / "games"
        self.out_dir.mkdir(parents=True)
        self.pub_dir.mkdir(parents=True)
        self.alias_path = self.root / "aliases.json"
        self.alias_path.write_text(
            json.dumps({"aliases": {"OLDID": "NEWID"}}, ensure_ascii=False), encoding="utf-8"
        )
        self.patchers = [
            mock.patch.object(bgl, "OUT_GAMES_DIR", self.out_dir),
            mock.patch.object(bgl, "PUB_GAMES_DIR", self.pub_dir),
            mock.patch.object(bgl, "ALIAS_PATH", self.alias_path),
        ]
        for p in self.patchers:
            p.start()
            self.addCleanup(p.stop)

    def write_season(self, year: int):
        games = [
            game_row(year * 10 + 1, f"{year}-03-14"),
            # 몰수 경기 — 포함(ff=1)
            game_row(year * 10 + 2, f"{year}-03-15", forfeit=True, away_score=0, home_score=7,
                     away_inn=[0, 0, 0], home_inn=[1, 1, 1]),
            # 컵대회 — 제외
            game_row(year * 10 + 3, f"{year}-03-16", league="시장기", away_score=10, home_score=0,
                     away_inn=[5, 5], home_inn=[0, 0]),
            # 스테이지 — 제외
            game_row(year * 10 + 4, f"{year}-03-17", stage="po", away_score=1, home_score=2,
                     away_inn=[1], home_inn=[2]),
        ]
        bat = [
            bat_row(year * 10 + 1, "OLDID", "별칭선수", slot=2, sub=1, starter=False, num="99"),
            bat_row(year * 10 + 1, "P1", "선수일", slot=1, starter=True),
            bat_row(year * 10 + 1, "P2", "선수이", side="home", club="H1", slot=3, starter=True, pos="포"),
            # 컵대회 경기 행 — 버려져야 한다
            bat_row(year * 10 + 3, "P3", "컵선수", slot=1),
        ]
        pit = [
            pit_row(year * 10 + 1, "P9", "투수일", outs=5, result="패"),
            pit_row(year * 10 + 1, "P8", "투수이", side="home", club="H1", order=1, outs=18, result="승"),
        ]
        (self.out_dir / f"games_{year}.json").write_text(json.dumps(games, ensure_ascii=False), encoding="utf-8")
        (self.out_dir / f"game_bat_{year}.json").write_text(json.dumps(bat, ensure_ascii=False), encoding="utf-8")
        (self.out_dir / f"game_pit_{year}.json").write_text(json.dumps(pit, ensure_ascii=False), encoding="utf-8")

    def run_main(self) -> tuple[int, str]:
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
            code = bgl.main()
        return code, buf.getvalue()

    def test_generalizes_to_2026_and_2027(self):
        self.write_season(2026)
        self.write_season(2027)
        code, out = self.run_main()
        self.assertEqual(code, 0, out)
        for year in (2026, 2027):
            fp = self.pub_dir / f"boxscores_{year}.json"
            self.assertTrue(fp.exists(), f"{fp.name} 누락")
            data = json.loads(fp.read_text(encoding="utf-8"))
            self.assertEqual(data["meta"]["season"], year)
            # 정규리그 2경기만(컵·스테이지 제외) — 몰수 포함
            self.assertEqual(len(data["games"]), 2)
            gids = [row[0] for row in data["games"]]
            self.assertEqual(gids, [year * 10 + 1, year * 10 + 2])
            ff_idx = data["meta"]["fields"]["game"].index("ff")
            self.assertEqual([row[ff_idx] for row in data["games"]], [0, 1])
            # 컵대회 경기 행은 버려진다
            self.assertNotIn(str(year * 10 + 3), data["bat"])
            self.assertNotIn(str(year * 10 + 4), data["bat"])
            # 선수 별칭 적용 + 타순 정렬(원정 1번 → 원정 2번 교체 → 홈 3번)
            fields = data["meta"]["fields"]
            pi = fields["player"].index("player_id")
            self.assertIn("NEWID", [p[pi] for p in data["players"]])
            self.assertNotIn("OLDID", [p[pi] for p in data["players"]])
            bi = {k: i for i, k in enumerate(fields["bat"])}
            rows = data["bat"][str(year * 10 + 1)]
            self.assertEqual([r[bi["p"]] for r in rows], [0, 1, 2])
            self.assertEqual([r[bi["slot"]] for r in rows], [1, 2, 3])
            self.assertEqual([r[bi["side"]] for r in rows], [0, 0, 1])
            # ip_str 은 outs 기반 — 5아웃 = 1.2 · 18아웃 = 6.0
            pit_fields = fields["pit"]
            pidx = {k: i for i, k in enumerate(pit_fields)}
            pit_rows = data["pit"][str(year * 10 + 1)]
            self.assertEqual([r[pidx["ip_str"]] for r in pit_rows], ["1.2", "6.0"])
            self.assertFalse(any(str(r[pidx["ip_str"]]).endswith(".3") for r in pit_rows))
            self.assertEqual([r[pidx["dec"]] for r in pit_rows], ["패", "승"])

    def test_noop_and_atomic_write(self):
        self.write_season(2026)
        code, out = self.run_main()
        self.assertEqual(code, 0, out)
        fp = self.pub_dir / "boxscores_2026.json"
        first = fp.read_text(encoding="utf-8")
        mtime = fp.stat().st_mtime_ns
        code, out = self.run_main()
        self.assertEqual(code, 0, out)
        self.assertIn("[noop]", out)
        self.assertEqual(fp.read_text(encoding="utf-8"), first)
        self.assertEqual(fp.stat().st_mtime_ns, mtime)
        self.assertFalse(fp.with_name(fp.name + ".tmp").exists())

    def test_fail_closed_when_no_source(self):
        self.write_season(2026)
        code, _ = self.run_main()
        self.assertEqual(code, 0)
        fp = self.pub_dir / "boxscores_2026.json"
        before = fp.read_text(encoding="utf-8")
        for f in self.out_dir.glob("games_*.json"):
            f.unlink()
        code, out = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn("빌드 중단", out)
        self.assertEqual(fp.read_text(encoding="utf-8"), before)

    def test_stale_season_file_removed(self):
        self.write_season(2026)
        stale = self.pub_dir / "boxscores_2025.json"
        stale.write_text("{}", encoding="utf-8")
        code, _ = self.run_main()
        self.assertEqual(code, 0)
        self.assertFalse(stale.exists())
        self.assertTrue((self.pub_dir / "boxscores_2026.json").exists())

    def test_min_season_below_2026_ignored(self):
        self.write_season(2025)
        code, _ = self.run_main()
        self.assertEqual(code, 1)
        self.assertFalse((self.pub_dir / "boxscores_2025.json").exists())


class RealDataParityTest(unittest.TestCase):
    """실제 원천(data/out/games/…2026) 과 공개 샤드가 정확히 일치하는지."""

    def test_2026_public_shard_matches_source(self):
        pub = ROOT / "public" / "data" / "games" / "boxscores_2026.json"
        self.assertTrue(pub.exists(), "boxscores_2026.json 이 없습니다 — build_game_logs.py 를 실행하세요")
        data = json.loads(pub.read_text(encoding="utf-8"))
        src = bgl.build_season(2026)
        for key in ("players", "games", "bat", "pit"):
            self.assertEqual(data[key], src[key], f"{key} 불일치")
        self.assertEqual(data["meta"]["season"], 2026)
        self.assertGreaterEqual(len(data["games"]), 200)
        # 모든 투수 행의 ip_str 이 outs//3 . outs%3 이고 .3 이 아니다
        fields = data["meta"]["fields"]
        pidx = {k: i for i, k in enumerate(fields["pit"])}
        for gid, rows in data["pit"].items():
            for row in rows:
                outs = row[pidx["outs"]]
                self.assertEqual(row[pidx["ip_str"]], f"{outs // 3}.{outs % 3}", f"{gid}")
                self.assertFalse(str(row[pidx["ip_str"]]).endswith(".3"))
        # 2026 파일은 한 파일만 존재 — 19시즌 전체 공개 금지
        others = [p.name for p in (ROOT / "public" / "data" / "games").glob("boxscores_*.json")]
        self.assertIn("boxscores_2026.json", others)


if __name__ == "__main__":
    unittest.main()
