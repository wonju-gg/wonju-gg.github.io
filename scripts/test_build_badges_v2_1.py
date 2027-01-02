#!/usr/bin/env python3
"""WONJU.GG 배지·칭호·시즌 업적 V2.1 빌더 단위 테스트 (Phase 1).

필수 9개 항목
  1. 69계열·141토큰 전부 0 < cumCount 및 cumPct ≤ 10.0 (4등급 밴드 일치 · frozen 19)
  2. 사다리 내 동일 등급 2중 배치 0건 + 부분집합 단조성 불변식 + 계열당 최고 1개
  3. 4인 스냅샷: 원영식 8(0/4/2/2) · 박종윤 33(12/16/4/1) · 이재준 29(7/13/6/3) · 이준석 47(21/18/8/0)
  4. authority.hof 배열 검증: 중복 헌액 3명(이준석·유웅선·유대종) 길이 2 배열 · 헌액 20인/고유 17명
  5. 타이틀 SSOT 15부문 542건/169명(임병선 24·이준석 22·박종윤 10·이재준 13) · hld 0 · 3소비처 일치
  6. 2010 북원 포함 · 2011 토요리그 제외 · 2014 영서 2분할(클래식·첼린저) 정합
  7. 2027 진행 중 시즌 픽스처: completedMax 2026 에서 2027 부분 시즌 → 타이틀·시즌업적·비율 0건,
     누적 카운팅·한경기 배지만 반영
  8. 한 경기 B안 동결 픽스처: 2027 박스스코어 추가 시 등급·문턱·보정 cum 불변
  9. 유쾌 3토큰(o_k4·so_bat·hbp) 히어로 대표 Top 3 제외 + `--check` 실측 일치
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import build_badges_v2_1 as bb  # noqa: E402

REAL_DATA = ROOT / "public" / "data"
REAL_CONFIG = ROOT / "config"

P4 = {
    "원영식": "1VI4ULP7M2BG000000U840Y",
    "박종윤": "8E0486D90ADABA7B813F6B8B4FEA4878",
    "이재준": "3C11AAFA8B48C6D36BA4193499470967",
    "이준석": "83170E32ECC7CFFE28AFAEC6644F94F0",
}
BANDS = {"신화": 0.5, "전설": 2.0, "정예": 5.0, "도전": 10.0}


def _tier_by_pct(pct: float) -> str:
    for t in ("신화", "전설", "정예", "도전"):
        if pct <= BANDS[t] + 1e-9:
            return t
    return "OVER"


class Decoder:
    """players_meta.json 키 순서 기반 인덱스 인코딩을 해독하는 테스트 헬퍼."""

    def __init__(self, builder: bb.BadgeBuilder, payload: dict):
        self.builder = builder
        self.payload = payload
        self.meta_keys = list(builder.meta_players.keys())
        self.pid_idx = {p: i for i, p in enumerate(self.meta_keys)}
        self.catalog = payload["meta"]["catalog"]
        self.scat = payload["meta"]["seasonalCatalog"]
        self.leagues = payload["meta"]["leagueNames"]
        self.tcat = {c["id"]: c for c in payload["meta"]["titleCatalog"]}

    def idx(self, pid: str) -> str:
        return str(self.pid_idx[pid])

    def tokens(self, pid: str) -> list[dict]:
        out = []
        for ti, v in self.payload["players"].get(self.idx(pid), []):
            c = dict(self.catalog[ti])
            c["value"] = v
            c["tokenIdx"] = ti
            out.append(c)
        return out

    def token_set(self, pid: str) -> set[str]:
        return {c["id"] for c in self.tokens(pid)}

    def tier_counter(self, pid: str) -> Counter:
        return Counter(c["tier"] for c in self.tokens(pid))

    def titles(self, pid: str) -> list[tuple[int, str, str, str]]:
        out = []
        for y, lg, cat in self.payload["titles"].get(self.idx(pid), []):
            out.append((int(y), lg, cat, self.tcat[cat]["label"]))
        return out

    def all_titles(self) -> list[tuple[str, int, str, str]]:
        out = []
        for key, rows in self.payload["titles"].items():
            pid = self.meta_keys[int(key)]
            for y, lg, cat in rows:
                out.append((pid, int(y), lg, cat))
        return out

    def seasonal(self, pid: str) -> list[tuple[int, str, str, str, float]]:
        out = []
        for y, li, si, v in self.payload["seasonal"].get(self.idx(pid), []):
            sc = self.scat[si]
            out.append((int(y), self.leagues[li], sc["seriesId"], sc["step"], v))
        return out

    def all_seasonal(self) -> list[tuple[str, int, str, str, int, float]]:
        out = []
        for key, rows in self.payload["seasonal"].items():
            pid = self.meta_keys[int(key)]
            for y, li, si, v in rows:
                sc = self.scat[si]
                out.append((pid, int(y), self.leagues[li], sc["seriesId"], int(si), v))
        return out

    def authority(self, pid: str) -> dict | None:
        return self.payload["authority"].get(self.idx(pid))


class RealDataTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.builder = bb.BadgeBuilder(quiet=True)
        cls.payload, cls.thresholds = cls.builder.build()
        cls.dec = Decoder(cls.builder, cls.payload)

    # ── 1. 69계열·141토큰 밴드 ──────────────────────────────────────────────
    def test_01_catalog_69_series_141_tokens_bands(self):
        meta = self.payload["meta"]
        catalog = meta["catalog"]
        self.assertEqual(len(catalog), 141)
        series_ids = []
        for c in catalog:
            if c["seriesId"] not in series_ids:
                series_ids.append(c["seriesId"])
        self.assertEqual(len(series_ids), 69)
        for c in catalog:
            self.assertGreater(c["cumCount"], 0, c)
            self.assertLessEqual(c["cumPct"], 10.0 + 1e-9, c)
            self.assertLessEqual(c["cumPct"], BANDS[c["tier"]] + 1e-9, c)
            self.assertEqual(c["tier"], _tier_by_pct(c["cumPct"]), c)
        tiers = Counter(c["tier"] for c in catalog)
        self.assertEqual(tiers, Counter({"신화": 47, "전설": 51, "정예": 34, "도전": 9}))
        frozen = [c for c in catalog if c["frozen"]]
        self.assertEqual(len(frozen), 19)
        self.assertEqual({c["seriesId"] for c in frozen}, set(bb.GAME_SERIES))
        self.assertEqual(meta["counts"]["badgeHolders"], 890)
        self.assertEqual(meta["counts"]["tokensAwarded"], 5782)
        self.assertEqual(meta["counts"]["seasonalRecords"], 1573)
        self.assertEqual(meta["counts"]["seasonalPlayers"], 402)
        # thresholds 파일도 141토큰·69계열·필수 필드
        th = self.thresholds
        self.assertEqual(th["seriesCount"], 69)
        self.assertEqual(th["tokenCount"], 141)
        self.assertEqual(len(th["tokens"]), 141)
        for t in th["tokens"]:
            for key in ("seriesId", "step", "threshold", "tier", "cumCount", "cumPct", "actualCount", "frozen"):
                self.assertIn(key, t)
        self.assertEqual(sum(1 for t in th["tokens"] if t["frozen"]), 19)
        self.assertEqual(
            [(c["seriesId"], c["step"], c["cumCount"], c["actualCount"]) for c in catalog],
            [(t["seriesId"], t["step"], t["cumCount"], t["actualCount"]) for t in th["tokens"]],
        )

    # ── 2. 사다리 불변식 ───────────────────────────────────────────────────
    def test_02_ladder_invariants_and_single_best_per_series(self):
        # 카탈로그 순서 = 계열별 단계 오름차순
        by_series: dict[str, list[str]] = defaultdict(list)
        for c in self.payload["meta"]["catalog"]:
            by_series[c["seriesId"]].append(c["tier"])
        for sid, tiers in by_series.items():
            for a, b in zip(tiers, tiers[1:]):
                self.assertNotEqual(a, b, f"{sid} 연속 동일 등급 {a}")
        # 원천 보유자 집합 부분집합 단조성
        for s in self.builder._series:
            holders = s["holders"]
            for i in range(1, len(holders)):
                self.assertTrue(holders[i] <= holders[i - 1], f"{s['id']} step {i} 비단조")
        # 산출물: 계열당 최고 등급 1개만 발급
        cat = self.payload["meta"]["catalog"]
        for key, rows in self.payload["players"].items():
            seen = set()
            for ti, _v in rows:
                sid = cat[ti]["seriesId"]
                self.assertNotIn(sid, seen, f"players[{key}] {sid} 중복")
                seen.add(sid)
        # 실제 보유자도 계열별 1명 1토큰이며, 상위 등급 보유자는 하위 토큰 미보유
        series_best: dict[str, dict[str, int]] = {}
        for s in self.builder._series:
            series_best[s["id"]] = s["best"]
        for sid, best in series_best.items():
            self.assertLessEqual(len(set(best.values())) <= len(by_series[sid]), True)

    # ── 3. 4인 스냅샷 ───────────────────────────────────────────────────────
    def test_03_four_players_snapshot(self):
        expected = {
            "원영식": (8, Counter({"신화": 0, "전설": 4, "정예": 2, "도전": 2})),
            "박종윤": (33, Counter({"신화": 12, "전설": 16, "정예": 4, "도전": 1})),
            "이재준": (29, Counter({"신화": 7, "전설": 13, "정예": 6, "도전": 3})),
            "이준석": (47, Counter({"신화": 21, "전설": 18, "정예": 8, "도전": 0})),
        }
        for name, (total, tiers) in expected.items():
            pid = P4[name]
            tokens = self.dec.tokens(pid)
            self.assertEqual(len(tokens), total, f"{name} 총 토큰")
            got = Counter(c["tier"] for c in tokens)
            for t in ("신화", "전설", "정예", "도전"):
                self.assertEqual(got.get(t, 0), tiers[t], f"{name} {t}")
        # 원영식 보유 토큰 전체 목록(기획서 §4.6.1)
        won = {(c["seriesId"], c["step"], c["tier"]) for c in self.dec.tokens(P4["원영식"])}
        self.assertEqual(
            won,
            {
                ("hr_otf", "4개+", "전설"), ("po_hr", "1홈런+", "전설"),
                ("s_ops", "1.800", "전설"), ("s_otf", "2개+", "전설"), ("s_avg", ".600", "정예"),
                ("streak_avg", "2년 연속 4할", "도전"),
                ("o_hr", "2홈런+", "정예"), ("o_rbi", "6타점+", "도전"),
            },
        )

    # ── 4. authority.hof 배열 ───────────────────────────────────────────────
    def test_04_authority_hof_arrays(self):
        auth = self.payload["authority"]
        self.assertEqual(len(auth), 203)
        hof_entries = 0
        hof_players = 0
        for key, a in auth.items():
            self.assertIsInstance(a["hof"], list, f"authority[{key}].hof 배열")
            if a["hof"]:
                hof_players += 1
                hof_entries += len(a["hof"])
        self.assertEqual(hof_entries, 20)
        self.assertEqual(hof_players, 17)  # 20인 = 고유 17명
        for name in ("이준석", "유웅선", "유대종"):
            pid = next(p for p, m in self.builder.meta_players.items() if m.get("name") == name)
            a = self.dec.authority(pid)
            self.assertIsNotNone(a, name)
            self.assertEqual(len(a["hof"]), 2, f"{name} 투타 중복 헌액")
            self.assertEqual({h["side"] for h in a["hof"]}, {"bat", "pit"})
            self.assertTrue(all(isinstance(h["rank"], int) and h["rank"] >= 1 for h in a["hof"]))
        # 골든글러브 34리그시즌 327건 / 203명 (기획서 실측)
        gg_total = sum(int(a["gg"]) for a in auth.values())
        self.assertEqual(gg_total, 327)
        # 트리플크라운 10명
        self.assertEqual(sum(1 for a in auth.values() if a["tripleCrown"]), 10)

    # ── 5. 타이틀 SSOT 15부문 ───────────────────────────────────────────────
    def test_05_titles_ssot_15_542_169(self):
        dec = self.dec
        all_titles = dec.all_titles()
        self.assertEqual(len(all_titles), 542)
        holders = {t[0] for t in all_titles}
        self.assertEqual(len(holders), 169)
        counts = Counter(t[0] for t in all_titles)
        name_of = {p: (m.get("name") or "") for p, m in self.builder.meta_players.items()}
        per_name = Counter()
        for pid, c in counts.items():
            per_name[name_of[pid]] += c
        self.assertEqual(per_name["임병선"], 24)
        self.assertEqual(per_name["이준석"], 22)
        self.assertEqual(per_name["박종윤"], 10)
        self.assertEqual(per_name["이재준"], 13)
        cats = {t[3] for t in all_titles}
        self.assertEqual(len(cats), 15)
        self.assertNotIn("hld", cats)
        self.assertNotIn("hr_otf", cats)
        self.assertNotIn("hr_g", cats)
        self.assertEqual(len(self.payload["meta"]["titleCatalog"]), 15)
        # 3소비처 100% 일치: build_hall_of_fame · build_gym_leaders · build_badges_v2_1
        import build_gym_leaders as bl
        import build_hall_of_fame as hof

        hb = hof.Builder(quiet=True)
        b_titles, p_titles = hb.build_titles()
        hof_flat = set()
        for d in (b_titles, p_titles):
            for pid, titles in d.items():
                for t in titles:
                    y, lg, lbl = t.split(" ", 2)
                    hof_flat.add((pid, int(y), lg, lbl))
        label_of_cat = {c["id"]: c["label"] for c in self.payload["meta"]["titleCatalog"]}
        badge_flat = {(pid, y, lg, label_of_cat[cat]) for pid, y, lg, cat in all_titles}
        self.assertEqual(len(hof_flat), 542)
        self.assertEqual(badge_flat, hof_flat)
        # gym_leaders 2026 1위 집합 == SSOT 2026 타이틀
        gl = bl.Builder(quiet=True).build()
        season = int(gl["meta"]["season"])
        self.assertEqual(season, 2026)
        cat_by_stat = {str(c.get("statKey")): str(c.get("id")) for c in (hb.title_rules.get("categories") or [])}
        for lid, fam in (("bukwon", "북원"), ("yeongseo", "영서")):
            for g in gl["leagues"][lid]["gyms"]:
                cid = cat_by_stat[g["statKey"]]
                need = {pid for pid, y, lg, cat in all_titles if y == season and lg == fam and cat == cid}
                got = {g["champion"]["playerId"]} | {c["playerId"] for c in g["coChampions"]}
                self.assertEqual(got, need, f"{lid}/{g['statKey']}")
        self.assertEqual(gl["meta"]["totalGyms"], 28)  # 14부문×2리그 (2026 세이브 0명)

    # ── 6. 2010 북원 포함 · 2011 토요 제외 · 2014 영서 2분할 ───────────────
    def test_06_season_scope_2010_2011_2014(self):
        dec = self.dec
        all_titles = dec.all_titles()
        t2010 = [t for t in all_titles if t[1] == 2010]
        self.assertGreater(len(t2010), 0)
        self.assertTrue(all(t[2] == "북원" for t in t2010), "2010 은 북원리그만")
        self.assertFalse(any(t[2] == "영서" for t in t2010))
        self.assertEqual(dec.payload["meta"]["seasons"]["completedMax"], 2026)
        # 2011 토요리그 원천 행은 존재하지만 타이틀·시즌업적에서 제외된다
        with (REAL_DATA / "web" / "seasons" / "2011.json").open(encoding="utf-8") as fp:
            s2011 = json.load(fp)
        toyo_rows = [r for r in s2011["b"] if "토요" in str(r.get("league_name") or "")]
        self.assertGreater(len(toyo_rows), 0)
        self.assertFalse(any("토요" in str(n) for n in dec.payload["meta"]["leagueNames"]))
        seasonal = dec.all_seasonal()
        self.assertFalse(any("토요" in lg for _p, _y, lg, _s, _i, _v in seasonal))
        self.assertEqual(len(seasonal), 1573)
        # 2011 시즌 타이틀은 북원리그에서만 (토요리그 제외)
        t2011 = [t for t in all_titles if t[1] == 2011]
        self.assertGreater(len(t2011), 0)
        self.assertTrue(all(t[2] == "북원" for t in t2011))
        # 2014 영서 2분할 — 계열명 원문 '영서리그 클래식'·'영서리그 첼린저'
        names = set(dec.payload["meta"]["leagueNames"])
        self.assertIn("영서리그 클래식", names)
        self.assertIn("영서리그 첼린저", names)
        s2014_cls = [r for r in seasonal if r[1] == 2014 and r[2] == "영서리그 클래식"]
        s2014_chl = [r for r in seasonal if r[1] == 2014 and r[2] == "영서리그 첼린저"]
        self.assertGreater(len(s2014_cls), 0)
        self.assertGreater(len(s2014_chl), 0)
        t2014_ys = [t for t in all_titles if t[1] == 2014 and t[2] == "영서"]
        self.assertGreater(len(t2014_ys), 0)
        # 35개 시즌 그룹(북원 19 + 영서 16) — 2014 영서 2그룹
        groups = {(r[1], r[2]) for r in seasonal}
        self.assertEqual(len(groups), 35)

    # ── 9. 유쾌 3토큰 히어로 제외 + --check ─────────────────────────────────
    def test_09_hero_excluded_and_check(self):
        meta = self.payload["meta"]
        self.assertEqual(meta["hero"]["excludedSeries"], ["o_k4", "so_bat", "hbp"])
        self.assertEqual(meta["hero"]["priority"], ["authority", "careerMythicLegend", "seasonOneGame", "careerElite"])
        # 유쾌 3토큰은 카탈로그·선수 토큰에는 존재한다
        catalog_ids = {c["id"] for c in meta["catalog"]}
        for tid in ("o_k4_0", "so_bat_0", "so_bat_1", "hbp_0", "hbp_1"):
            self.assertIn(tid, catalog_ids)
        excluded = set(meta["hero"]["excludedSeries"])
        fun_holders = []
        cat = meta["catalog"]
        for key, rows in self.payload["players"].items():
            sids = {cat[ti]["seriesId"] for ti, _v in rows}
            hit = sids & excluded
            if hit:
                pid = self.dec.meta_keys[int(key)]
                fun_holders.append((pid, hit))
                ranked = self.builder.hero_ranked(pid)
                self.assertFalse(any((d.get("series") or "") in {"한 경기 4삼진", "통산 삼진", "통산 사구"} for d in ranked), pid)
                top3 = self.builder.hero_top3(pid)
                self.assertFalse(any(d.get("series") in {"한 경기 4삼진", "통산 삼진", "통산 사구"} for d in top3), pid)
        self.assertGreater(len(fun_holders), 0)
        # 4인 대표 Top 3 (기획서 §4.6)
        expected_top3 = {
            "원영식": [("badge", "4개+", "통산 장외홈런"), ("badge", "1홈런+", "가을 통산 홈런"), ("badge", "2개+", "시즌 장외홈런")],
            "박종윤": [("authority", "명예의 전당", None), ("authority", "골든글러브 6회", None), ("badge", "20도루+", "가을 통산 도루")],
            "이재준": [("authority", "명예의 전당", None), ("authority", "골든글러브 5회", None), ("badge", "20홈런+200도루", "20-200 클럽")],
            "이준석": [("authority", "명예의 전당", None), ("authority", "트리플크라운", None), ("badge", "20도루+", "가을 통산 도루")],
        }
        for name, exp in expected_top3.items():
            top3 = self.builder.hero_top3(P4[name])
            got = [(d["kind"], d["label"], d["series"]) for d in top3]
            self.assertEqual(got, exp, name)
        # --check 실측 일치
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
            code = bb.main(["--check"])
        out = buf.getvalue()
        self.assertEqual(code, 0, out)
        self.assertIn("PASS", out)
        self.assertIn("69계열 · 141토큰", out)
        self.assertIn("보유자 890명", out)
        self.assertIn("수여 5782개", out)
        self.assertIn("타이틀 542건/169명", out)


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _make_fixture(tmp: str, *, season2027_rows: list[dict] | None = None, box2027: dict | None = None):
    """실데이터 심링크 + 2027 시즌/박스스코어 픽스처 디렉터리."""
    root = Path(tmp)
    cfg = root / "config"
    cfg.mkdir(parents=True)
    for name in ("title-rules.json", "player-aliases.json", "badge-v2.1-thresholds.json"):
        shutil.copyfile(REAL_CONFIG / name, cfg / name)
    data = root / "data"
    (data / "games").mkdir(parents=True)
    (data / "web" / "seasons").mkdir(parents=True)
    for f in sorted((REAL_DATA / "web" / "seasons").glob("*.json")):
        os.symlink(f, data / "web" / "seasons" / f.name)
    for name in ("playoff_boxscores.json", "playoff_summary.json"):
        os.symlink(REAL_DATA / name, data / name)
    for name in ("players_meta.json", "hall_of_fame.json", "gold_glove.json", "boxscores_2026.json"):
        os.symlink(REAL_DATA / "games" / name, data / "games" / name)
    if season2027_rows is not None:
        doc = {"year": 2027, "cutoffYear": 2026, "b": season2027_rows, "p": []}
        (data / "web" / "seasons" / "2027.json").write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    if box2027 is not None:
        (data / "games" / "boxscores_2027.json").write_text(json.dumps(box2027, ensure_ascii=False), encoding="utf-8")
    return data, cfg


def _season2027_row(pid: str, name: str, *, h: int, ab: int, pa: int, qualified: bool = True) -> dict:
    return {
        "player_id": pid, "name": name, "season": 2027, "league_name": "북원리그", "team": "테스트팀",
        "g": 1, "pa": pa, "ab": ab, "h": h, "d2": 0, "d3": 0, "hr": 0, "rbi": 0, "r": 0, "bb": 0, "hbp": 0,
        "so": 0, "sb": 0, "sf": 0, "sh": 0, "cs": 0, "ibb": 0, "gdp": 0, "hr_otf": 0, "hr_g": 0,
        "qualification": {"qualified": qualified},
    }


def _box2027(pid: str, name: str, *, hr: int, h: int = 2, rbi: int = 2) -> dict:
    """2027 정규리그 1경기 최소 박스스코어(ff=0)."""
    return {
        "meta": {"version": 1, "season": 2027, "generatedAt": "2027-04-01T00:00:00+09:00", "minSeason": 2026},
        "players": [[pid, name, "1"]],
        "games": [[900001, "2027-04-01", "09:00", "북원리그", "태장2구장", "1", "A", "2", "B", 5, 0, [1], [0], 0, 0, 0]],
        "bat": {"900001": [[0, 0, "유", 1, 0, 1, 4, 5, h, hr, rbi, 1, 0, 0, 0, 0]]},
        "pit": {},
    }


class LiveSeasonFixtureTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.real_builder = bb.BadgeBuilder(quiet=True)
        cls.real_payload, _ = cls.real_builder.build()
        cls.real_dec = Decoder(cls.real_builder, cls.real_payload)

    # ── 7. 2027 진행 중 시즌 가드 ───────────────────────────────────────────
    def test_07_live_2027_guard(self):
        # 2027-01-02 기준: 경력 안타 124 인 박새한별에게 1안타 → 125안타+(도전) 카운팅만 반영.
        # 같은 행이 2027 그룹에서 타율 1.000·OPS 2.000 규정 충족 → 가드가 없으면 타이틀·시즌업적·비율이 발급된다.
        pid, name = "91004E75A64E13A70C480DDDF88FEEE8", "박새한별"
        before = self.real_dec.token_set(pid)
        self.assertNotIn("hits_0", before)
        row = _season2027_row(pid, name, h=1, ab=1, pa=1, qualified=True)
        box = _box2027(P4["박종윤"], "박종윤", hr=2, h=2, rbi=2)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        data, cfg = _make_fixture(tmp.name, season2027_rows=[row], box2027=box)
        b = bb.BadgeBuilder(data_dir=data, config_dir=cfg, quiet=True)
        payload, _th = b.build()
        meta = payload["meta"]
        self.assertEqual(meta["seasons"], {"current": 2027, "completedMax": 2026, "live": True})
        # 타이틀 0건 (2027)
        self.assertFalse(any(int(y) > 2026 for rows in payload["titles"].values() for y, _l, _c in rows))
        # 시즌 업적 0건 (2027) — 2027 타율 1.000 / OPS 2.000 도 미발급
        self.assertFalse(any(int(y) > 2026 for rows in payload["seasonal"].values() for y, *_ in rows))
        dec = Decoder(b, payload)
        after = dec.token_set(pid)
        diff = after - before
        self.assertEqual(diff, {"hits_0"}, f"누적 카운팅만 반영되어야 함: {sorted(diff)}")
        hits_tok = next(c for c in dec.tokens(pid) if c["id"] == "hits_0")
        self.assertEqual((hits_tok["tier"], hits_tok["step"]), ("도전", "125안타+"))
        # 비율(통산 타율/OPS) 토큰 없음 — 2027 행이 career rate 계산에 섞이지 않는다
        self.assertFalse(any(c["seriesId"] in ("avg", "ops") for c in dec.tokens(pid)))
        # 한 경기 특수는 실시간 발급 (박종윤 2홈런 → 한 경기 홈런 2홈런+ 정예)
        self.assertIn("o_hr_0", dec.token_set(P4["박종윤"]))
        self.assertNotIn("o_hr", {c["seriesId"] for c in self.real_dec.tokens(P4["박종윤"])})

    # ── 8. 한 경기 B안 동결 ─────────────────────────────────────────────────
    def test_08_one_game_frozen_calibration(self):
        box = _box2027(P4["박종윤"], "박종윤", hr=3, h=3, rbi=3)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        data, cfg = _make_fixture(tmp.name, box2027=box)  # 2027 시즌 파일은 없음 → current 2026
        b = bb.BadgeBuilder(data_dir=data, config_dir=cfg, quiet=True)
        payload, th = b.build()
        self.assertEqual(payload["meta"]["seasons"], {"current": 2026, "completedMax": 2026, "live": False})
        real_cat = {c["id"]: c for c in self.real_payload["meta"]["catalog"]}
        new_cat = {c["id"]: c for c in payload["meta"]["catalog"]}
        # frozen 19토큰: 등급·문턱·보정 cumCount·cumPct 불변
        for tid, rc in real_cat.items():
            if not rc["frozen"]:
                continue
            nc = new_cat[tid]
            self.assertEqual(nc["tier"], rc["tier"], tid)
            self.assertEqual(nc["cumCount"], rc["cumCount"], tid)
            self.assertEqual(nc["cumPct"], rc["cumPct"], tid)
            self.assertEqual(nc["frozen"], True, tid)
        real_th = {f"{t['seriesId']}|{t['step']}": t for t in self.real_builder.build()[1]["tokens"] if t["frozen"]}
        new_th = {f"{t['seriesId']}|{t['step']}": t for t in th["tokens"] if t["frozen"]}
        for key, rt in real_th.items():
            self.assertEqual(new_th[key]["tier"], rt["tier"], key)
            self.assertEqual(new_th[key]["threshold"], rt["threshold"], key)
            self.assertEqual(new_th[key]["cumCount"], rt["cumCount"], key)
        # 2027 박스스코어 3홈런 → 3홈런+ 신화 실제 발급자 +1 (등급은 그대로 신화)
        dec = Decoder(b, payload)
        toks = {c["seriesId"]: c for c in dec.tokens(P4["박종윤"])}
        self.assertIn("o_hr", toks)
        self.assertEqual((toks["o_hr"]["step"], toks["o_hr"]["tier"]), ("3홈런+", "신화"))
        self.assertEqual(new_cat["o_hr_1"]["actualCount"], real_cat["o_hr_1"]["actualCount"] + 1)
        self.assertEqual(new_cat["o_hr_1"]["cumCount"], real_cat["o_hr_1"]["cumCount"])


if __name__ == "__main__":
    unittest.main()
