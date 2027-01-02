#!/usr/bin/env python3
"""WONJU.GG 배지·칭호·시즌 업적 V2.1 빌더 (Phase 1 — SSOT·엔진).

산출물
  1. config/badge-v2.1-thresholds.json     — 69계열 · 141토큰 임계값/실측(한 경기 19토큰 frozen:true)
  2. public/data/games/player_badges_v2_1.json — 선수별 토큰·시즌 업적·타이틀·권위 (lazy 로드)

입력 (data/out 런타임 의존 없음 — 한 경기 19년 보정치는 frozen 상수·thresholds 파일에 동결)
  public/data/web/seasons/*.json · public/data/playoff_boxscores.json · public/data/playoff_summary.json
  public/data/games/boxscores_*.json (2026+) · players_meta.json · hall_of_fame.json · gold_glove.json
  config/player-aliases.json · config/title-rules.json · config/badge-v2.1-thresholds.json

규칙 요약 (기획서 V2.1)
  · 4등급 밴드(분모 = 전체 추적 선수 3,554명): 신화 ≤0.5% / 전설 ≤2.0% / 정예 ≤5.0% / 도전 ≤10.0%
  · 계열당 최고 등급 1개 발급 · 사다리 내 동일 등급 연속 배치 금지 · 상위 보유자 ⊂ 하위 보유자
  · 진행 중 시즌 가드: currentSeason > completedMaxSeason 이면 초과 시즌 행은 통산 카운팅 배지와
    한 경기 특수 배지에만 합산(확정 칭호·시즌 업적·비율·연속·로열티·가을·이도류 제외)
  · 한 경기 B안 동결: frozen 토큰은 19년 실측 등급·문턱을 재계산하지 않고 2026+ boxscores 로 발급자만 계산
  · Fail-Closed: 문턱 위반·계열 0명·사다리 위반·보유자 10% 이상 급감(--force 없이) 시 기존 파일 유지 exit 1

Usage
  python3 scripts/build_badges_v2_1.py            # 빌드(변경 없으면 [noop])
  python3 scripts/build_badges_v2_1.py --check    # 파일 수정 없이 실측 일치 검증 (exit 0/1)
  python3 scripts/build_badges_v2_1.py --force    # 보유자 급감 가드 무시하고 강제 갱신
  python3 scripts/build_badges_v2_1.py --quiet
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

DATA = ROOT / "public" / "data"
CONFIG = ROOT / "config"
GAMES = DATA / "games"
SEASONS_DIR = DATA / "web" / "seasons"
TITLE_RULES_PATH = CONFIG / "title-rules.json"
THRESHOLDS_PATH = CONFIG / "badge-v2.1-thresholds.json"
OUT_PATH = GAMES / "player_badges_v2_1.json"
KST = timezone(timedelta(hours=9))

VERSION = "2.1"
BADGE_RULES_VERSION = 1
TIER_BANDS: dict[str, float] = {"신화": 0.5, "전설": 2.0, "정예": 5.0, "도전": 10.0}
TIER_ORDER: tuple[str, ...] = ("도전", "정예", "전설", "신화")  # 낮음 → 높음
TIER_RANK: dict[str, int] = {t: i for i, t in enumerate(TIER_ORDER)}
TIER_PREFIX: dict[str, str] = {"신화": "◆", "전설": "★", "정예": "▲", "도전": "●"}
SECTION_ORDER: tuple[str, ...] = ("bat", "pit", "two", "post", "iron", "season", "streak", "game")
HERO_PRIORITY: list[str] = ["authority", "careerMythicLegend", "seasonOneGame", "careerElite"]
HERO_EXCLUDED_SERIES: list[str] = ["o_k4", "so_bat", "hbp"]
GG_MULTI_MIN = 3
CAREER_RATE_MIN_PA = 300   # tier-rules.json batter.qualification.minPaCareer
CAREER_PITCH_MIN_OUTS = 300  # K/9·ERA 최소 100이닝 (V2.1)
HR0_MIN_OUTS = 150            # 무피홈런 최소 50이닝
PLAYOFF_ERA_MIN_OUTS = 60     # 가을 ERA 최소 20이닝
SEASON_K9_MIN_OUTS = 45       # 시즌 K/9 최소 15이닝
EPS = 1e-9

#: 통산 카운팅 계열 — 진행 중 시즌(currentSeason > completedMaxSeason)에도 실시간 합산 허용
COUNTING_SERIES: frozenset[str] = frozenset(
    {
        "hits", "hr", "hr_otf", "hr_g", "d2", "d3", "rbi", "sb", "bb", "hbp", "so_bat",
        "club_20_200", "so_pit", "outs", "w", "sv", "g_bat",
    }
)
#: 한 경기 특수 계열 — 2026+ boxscores 로 실시간 발급 (문턱·등급은 frozen)
GAME_SERIES: frozenset[str] = frozenset(
    {"o_h", "o_hr", "o_rbi", "o_sb", "o_bb", "o_k4", "o_so", "o_inn", "o_sho"}
)

#: 한 경기 B안 — 19시즌(2008~2026) 실측 보정값 동결 (오프라인 1회 보정: data/out 7,384경기·몰수 334 제외).
#: 런타임 빌더는 이 값을 재계산하지 않으며, 초과 시즌은 boxscores_{YYYY}.json 으로 발급자만 계산한다.
GAME_CALIBRATION_SOURCE = "data/out 19시즌(오프라인 보정: 2008~2026 7,384경기·몰수 334 제외)"
GAME_CALIBRATION_FROZEN_AT = "2027-01-02"
GAME_CALIBRATION_COUNTS: dict[str, list[int]] = {
    "o_h": [117, 8],             # 5안타+ 117명(3.29%) · 6안타+ 8명(0.23%)
    "o_hr": [99, 6],             # 2홈런+ 99명 · 3홈런+ 6명
    "o_rbi": [247, 91, 29],      # 6타점+ 247 · 7타점+ 91 · 8타점+ 29
    "o_sb": [353, 107, 23],      # 5도루+ 353 · 6도루+ 107 · 7도루+ 23
    "o_bb": [91, 5],             # 4볼넷+ 91 · 5볼넷+ 5
    "o_k4": [58],                # 4삼진 58
    "o_so": [84, 33, 10],        # 10K+ 84 · 12K+ 33 · 14K+ 10
    "o_inn": [164],              # 7이닝+ 164
    "o_sho": [75, 32],           # 6이닝 무실점 75 · 7이닝 무실점 32
}


class BadgeBuildError(RuntimeError):
    """Fail-Closed 빌드 중단."""


def _reject_non_finite(value: str) -> Any:
    raise ValueError(f"비유한 JSON 리터럴({value})은 허용되지 않습니다")


def _read_json(path: Path) -> Any:
    with path.open(encoding="utf-8") as fp:
        return json.load(fp, parse_constant=_reject_non_finite)


def _round(v: float | None, nd: int = 3) -> float | None:
    if v is None or not math.isfinite(v):
        return None
    return round(v, nd)


def _fam(league_name: Any) -> str | None:
    """리그명 → 계열(북원/영서). 2011 토요리그 등은 None."""
    raw = str(league_name or "")
    if not raw:
        return None
    if "북원" in raw:
        return "북원"
    if "영서" in raw or "클래식" in raw or "챌린저" in raw or "첼린저" in raw or "챌린지" in raw:
        return "영서"
    return None


def _maxrun_years(years: set[int] | list[int]) -> int:
    ys = sorted(set(years))
    best = 0
    cur = 0
    prev: int | None = None
    for y in ys:
        cur = cur + 1 if prev is not None and y == prev + 1 else 1
        best = max(best, cur)
        prev = y
    return best


def _tier_for_pct(pct: float) -> str:
    for t in reversed(TIER_ORDER):  # 신화(≤0.5) → 전설(≤2) → 정예(≤5) → 도전(≤10)
        if pct <= TIER_BANDS[t] + 1e-9:
            return t
    raise BadgeBuildError(f"등급 밴드(≤10.0%) 초과: {pct:.2f}%")


class Agg:
    """시즌 행 집계(통산 카운팅/시즌 그룹 공용)."""

    __slots__ = (
        "bat", "pit", "bat_seasons", "pit_seasons", "bat_years_qual", "pit_years_qual",
        "team_seasons", "lg_seasons", "groups_b", "groups_p", "bqual", "pqual", "group_fam",
    )

    def __init__(self) -> None:
        self.bat: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        self.pit: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        self.bat_seasons: dict[str, set[int]] = defaultdict(set)
        self.pit_seasons: dict[str, set[int]] = defaultdict(set)
        self.bat_years_qual: dict[str, set[int]] = defaultdict(set)
        self.pit_years_qual: dict[str, set[int]] = defaultdict(set)
        self.team_seasons: dict[str, dict[str, set[int]]] = defaultdict(lambda: defaultdict(set))
        self.lg_seasons: dict[str, dict[str, set[int]]] = defaultdict(lambda: defaultdict(set))
        self.groups_b: dict[tuple[str, int, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
        self.groups_p: dict[tuple[str, int, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
        self.bqual: dict[tuple[str, int, str], bool] = defaultdict(bool)
        self.pqual: dict[tuple[str, int, str], bool] = defaultdict(bool)
        self.group_fam: dict[tuple[int, str], str] = {}

    def bv(self, pid: str, k: str) -> float:
        return self.bat.get(pid, {}).get(k, 0) or 0

    def pv(self, pid: str, k: str) -> float:
        return self.pit.get(pid, {}).get(k, 0) or 0


BAT_FIELDS = ("g", "pa", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "cs", "sf", "sh", "ibb", "gdp", "hr_otf", "hr_g")
PIT_FIELDS = ("g", "w", "l", "sv", "hld", "bsv", "cg", "sho", "outs", "bf", "ab", "h", "hr", "r", "er", "bb", "ibb", "hbp", "so", "wp", "bk", "np")


class BadgeBuilder:
    def __init__(
        self,
        data_dir: Path | str | None = None,
        config_dir: Path | str | None = None,
        quiet: bool = False,
    ) -> None:
        self.quiet = quiet
        self.data_dir = Path(data_dir) if data_dir else DATA
        self.config_dir = Path(config_dir) if config_dir else CONFIG
        self.games_dir = self.data_dir / "games"
        self.seasons_dir = self.data_dir / "web" / "seasons"
        self.title_rules_path = self.config_dir / "title-rules.json"
        self.thresholds_path = self.config_dir / "badge-v2.1-thresholds.json"
        self.alias_path = self.config_dir / "player-aliases.json"
        self.out_path = self.games_dir / "player_badges_v2_1.json"

        # ── 입력 로드 ──
        self.rules: dict[str, Any] = _read_json(self.title_rules_path)
        self.aliases: dict[str, str] = (_read_json(self.alias_path) or {}).get("aliases") or {}
        self.meta_players: dict[str, Any] = _read_json(self.games_dir / "players_meta.json")
        self.pids: list[str] = list(self.meta_players.keys())
        self.total_players: int = len(self.pids)
        self.pid_set: set[str] = set(self.pids)
        # 경량 인코딩: 모든 맵의 키는 players_meta.json 객체 키 순서의 0-based 인덱스(문자열)다.
        # (32자 hex pid 를 4섹션에 반복 저장하면 gzip 예산 40KB 를 넘겨서 인덱스로 대체 — meta.playerIndex 에 해시 기록)
        self.pid_to_meta_index: dict[str, int] = {pid: i for i, pid in enumerate(self.pids)}

        self.seasons: dict[int, dict[str, Any]] = {}
        for fp in sorted(self.seasons_dir.glob("*.json")):
            if not re.match(r"^\d{4}\.json$", fp.name):
                continue
            yr = int(fp.name[:4])
            self.seasons[yr] = _read_json(fp)
        if not self.seasons:
            raise BadgeBuildError("web/seasons/*.json 시즌 파일이 없습니다")

        self.completed_max = self._resolve_completed_max()
        self.completed_years = sorted(y for y in self.seasons if y <= self.completed_max)
        self.live_years = sorted(y for y in self.seasons if y > self.completed_max)
        self.current_season = max(self.seasons) if self.seasons else self.completed_max
        self.live = self.current_season > self.completed_max

        self.playoff_box = _read_json(self.data_dir / "playoff_boxscores.json")
        self.playoff_summary = _read_json(self.data_dir / "playoff_summary.json")
        self.hof = _read_json(self.games_dir / "hall_of_fame.json")
        self.gold_glove = _read_json(self.games_dir / "gold_glove.json")

        # ── 집계 ──
        self.base = self._aggregate(self.completed_years)
        self.all = self._aggregate(sorted(self.seasons)) if self.live else self.base
        self._build_playoffs()
        self._build_titles()
        self._build_authority()
        self._load_boxscores()
        self._load_frozen_calibration()
        self._build_series()
        self._build_seasonal()
        self._build_players_and_catalog()

    # ── 시즌 기준 ──────────────────────────────────────────────────────────
    def _resolve_completed_max(self) -> int:
        raw = (self.rules.get("seasons") or {}).get("completedMax")
        if raw is None:
            raise BadgeBuildError("config/title-rules.json seasons.completedMax 가 없습니다")
        try:
            return int(raw)
        except (TypeError, ValueError) as exc:
            raise BadgeBuildError(f"seasons.completedMax 형식 오류: {raw!r}") from exc

    def rid(self, pid: Any) -> str:
        raw = str(pid or "")
        return self.aliases.get(raw, raw)

    def _aggregate(self, years: list[int]) -> Agg:
        ag = Agg()
        for y in years:
            doc = self.seasons.get(y)
            if not doc:
                continue
            for r in doc.get("b") or []:
                if not isinstance(r, dict):
                    continue
                pid = self.rid(r.get("player_id"))
                if not pid:
                    continue
                d = ag.bat[pid]
                for f in BAT_FIELDS:
                    v = r.get(f)
                    if v is not None:
                        d[f] += v
                if (r.get("g") or 0) > 0 or (r.get("pa") or 0) > 0:
                    ag.bat_seasons[pid].add(y)
                q = (r.get("qualification") or {}).get("qualified")
                if q:
                    ag.bat_years_qual[pid].add(y)
                team = r.get("team")
                if team:
                    ag.team_seasons[pid][str(team)].add(y)
                fam = _fam(r.get("league_name"))
                if fam:
                    ag.lg_seasons[pid][fam].add(y)
                    key = (pid, y, str(r.get("league_name")))
                    gd = ag.groups_b[key]
                    for f in ("g", "pa", "ab", "h", "d2", "d3", "hr", "hr_otf", "hr_g", "rbi", "r", "bb", "hbp", "so", "sb", "sf", "sh", "ibb"):
                        v = r.get(f)
                        if v is not None:
                            gd[f] += v
                    if q:
                        ag.bqual[key] = True
                    ag.group_fam[(y, str(r.get("league_name")))] = fam
            for r in doc.get("p") or []:
                if not isinstance(r, dict):
                    continue
                pid = self.rid(r.get("player_id"))
                if not pid:
                    continue
                d = ag.pit[pid]
                for f in PIT_FIELDS:
                    v = r.get(f)
                    if v is not None:
                        d[f] += v
                if (r.get("g") or 0) > 0 or (r.get("outs") or 0) > 0:
                    ag.pit_seasons[pid].add(y)
                q = r.get("qualification") or {}
                if q.get("qualified") and r.get("era_eligible"):
                    ag.pit_years_qual[pid].add(y)
                team = r.get("team")
                if team:
                    ag.team_seasons[pid][str(team)].add(y)
                fam = _fam(r.get("league_name"))
                if fam:
                    ag.lg_seasons[pid][fam].add(y)
                    key = (pid, y, str(r.get("league_name")))
                    gd = ag.groups_p[key]
                    for f in ("g", "w", "l", "sv", "hld", "outs", "bf", "ab", "h", "hr", "r", "er", "bb", "ibb", "hbp", "so", "np"):
                        v = r.get(f)
                        if v is not None:
                            gd[f] += v
                    if q.get("qualified") and r.get("era_eligible"):
                        ag.pqual[key] = True
                    ag.group_fam[(y, str(r.get("league_name")))] = fam
        return ag

    # ── 가을야구 ───────────────────────────────────────────────────────────
    def _build_playoffs(self) -> None:
        pb: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        pp: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        by_club_season: dict[tuple[Any, str], set[str]] = defaultdict(set)
        games = {g["game_idx"]: g for g in (self.playoff_box.get("games") or [])}
        for r in self.playoff_box.get("batting") or []:
            pid = r.get("player_id")
            if not pid:
                continue
            pid = self.rid(pid)
            d = pb[pid]
            for k in ("h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "pa", "ab"):
                d[k] += r.get(k) or 0
            g = games.get(r.get("game_idx"))
            if g:
                by_club_season[(g["season"], str(r.get("club_id")))].add(pid)
        for r in self.playoff_box.get("pitching") or []:
            pid = r.get("player_id")
            if not pid:
                continue
            pid = self.rid(pid)
            d = pp[pid]
            for k in ("outs", "er", "r", "h", "hr", "bb", "hbp", "so", "w", "l", "sv", "bf", "np"):
                d[k] += r.get(k) or 0
            if r.get("result") == "승":
                d["wins"] += 1
            g = games.get(r.get("game_idx"))
            if g:
                by_club_season[(g["season"], str(r.get("club_id")))].add(pid)
        rings: dict[str, int] = defaultdict(int)
        for c in self.playoff_summary.get("champions") or []:
            if not c.get("champion_club_id"):
                continue
            key = (c["season"], str(c["champion_club_id"]))
            for pid in by_club_season.get(key, set()):
                rings[pid] += 1
        self.pbat = pb
        self.ppit = pp
        self.rings = rings

    def _pb(self, pid: str, k: str) -> float:
        return self.pbat.get(pid, {}).get(k, 0) or 0

    def _pp(self, pid: str, k: str) -> float:
        return self.ppit.get(pid, {}).get(k, 0) or 0

    # ── 타이틀 SSOT (config/title-rules.json 15부문) ─────────────────────────
    def _build_titles(self) -> None:
        cats = self.rules.get("categories") or []
        if len(cats) != 15:
            raise BadgeBuildError(f"title-rules.json categories 가 {len(cats)}개입니다 (15부문 필요)")
        removed_ids = {str(x.get("id")) for x in (self.rules.get("removed") or [])}
        for rid_ in ("hld", "hr_otf", "hr_g"):
            if rid_ not in removed_ids:
                raise BadgeBuildError(f"title-rules.json removed 에 '{rid_}' 사유가 없습니다")
        cat_ids = [str(c.get("id")) for c in cats]
        for rid_ in removed_ids:
            if rid_ in cat_ids:
                raise BadgeBuildError(f"title-rules.json 에 제거 부문 '{rid_}' 이 남아 있습니다")

        ag = self.base
        # 그룹 (연도, 리그명) 별 자격자 값
        titles: list[dict[str, Any]] = []
        bat_groups: dict[tuple[int, str], dict[str, dict[str, Any]]] = defaultdict(dict)
        for (pid, y, lg), d in ag.groups_b.items():
            if ag.group_fam.get((y, lg)) not in ("북원", "영서"):
                continue
            ab = d["ab"]
            h = d["h"]
            tb = h - d["d2"] - d["d3"] - d["hr"] + 2 * d["d2"] + 3 * d["d3"] + 4 * d["hr"]
            den = ab + d["bb"] + d["hbp"] + d["sf"]
            obp = (h + d["bb"] + d["hbp"]) / den if den else 0.0
            slg = tb / ab if ab else 0.0
            bat_groups[(y, lg)][pid] = {
                "avg": h / ab if ab else 0.0, "h": h, "hr": d["hr"], "rbi": d["rbi"], "r": d["r"],
                "sb": d["sb"], "obp": obp, "ops": obp + slg, "qualified": ag.bqual.get((pid, y, lg), False),
            }
        for c in cats:
            if c.get("side") != "BATTER":
                continue
            cid = str(c["id"])
            sk = str(c.get("statKey") or cid)
            direction = c.get("direction") or "desc"
            is_rate = bool(c.get("rate"))
            for (y, lg), players in bat_groups.items():
                fam = ag.group_fam.get((y, lg))
                if fam not in ("북원", "영서"):
                    continue
                elig = []
                for pid, s in players.items():
                    if is_rate and not s["qualified"]:
                        continue
                    v = s.get(sk)
                    if v is None:
                        continue
                    if direction == "asc":
                        if v < 0:
                            continue
                    elif v <= 0:
                        continue
                    elig.append((v, pid))
                if not elig:
                    continue
                best = min(v for v, _ in elig) if direction == "asc" else max(v for v, _ in elig)
                for v, pid in elig:
                    if abs(v - best) < EPS:
                        titles.append({"pid": pid, "year": y, "league": fam, "category": cid, "label": c["label"], "group": lg})

        pit_groups: dict[tuple[int, str], dict[str, dict[str, Any]]] = defaultdict(dict)
        for (pid, y, lg), d in ag.groups_p.items():
            if ag.group_fam.get((y, lg)) not in ("북원", "영서"):
                continue
            o = d["outs"]
            wl = d["w"] + d["l"]
            pit_groups[(y, lg)][pid] = {
                "era7": d["er"] * 21.0 / o if o > 0 else None,
                "whip": (d["h"] + d["bb"]) * 3.0 / o if o > 0 else None,
                "winpct": d["w"] / wl if wl > 0 else None,
                "w": d["w"], "outs": o, "so": d["so"], "sv": d["sv"],
                "qualified": ag.pqual.get((pid, y, lg), False),
            }
        for c in cats:
            if c.get("side") != "PITCHER":
                continue
            cid = str(c["id"])
            sk = str(c.get("statKey") or cid)
            sk = "winpct" if sk == "winPct" else sk
            direction = c.get("direction") or "desc"
            is_rate = bool(c.get("rate"))
            for (y, lg), players in pit_groups.items():
                fam = ag.group_fam.get((y, lg))
                if fam not in ("북원", "영서"):
                    continue
                elig = []
                for pid, s in players.items():
                    v = s.get(sk)
                    if v is None:
                        continue
                    if is_rate and not s["qualified"]:
                        continue
                    if direction == "asc":
                        if v < 0:
                            continue
                    elif v <= 0:
                        continue
                    elig.append((v, pid))
                if not elig:
                    continue
                best = min(v for v, _ in elig) if direction == "asc" else max(v for v, _ in elig)
                for v, pid in elig:
                    if abs(v - best) < EPS:
                        titles.append({"pid": pid, "year": y, "league": fam, "category": cid, "label": c["label"], "group": lg})

        titles.sort(key=lambda t: (-t["year"], t["league"], t["category"], t["pid"]))
        self.title_records = titles
        self.titles_by_pid: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for t in titles:
            self.titles_by_pid[t["pid"]].append({"year": t["year"], "league": t["league"], "category": t["category"], "label": t["label"]})
        # 연속 타이틀(같은 부문 + 같은 리그 연속 시즌) · 트리플크라운
        by_cl: dict[str, dict[tuple[str, str], set[int]]] = defaultdict(lambda: defaultdict(set))
        tc_keys: dict[tuple[int, str], dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
        for t in titles:
            by_cl[t["pid"]][(t["category"], t["group"])].add(t["year"])
            tc_keys[(t["year"], t["group"])][t["pid"]].add(t["category"])
        self.streak_title_2: set[str] = set()
        self.streak_title_3: set[str] = set()
        for pid, m in by_cl.items():
            best = max((_maxrun_years(v) for v in m.values()), default=0)
            if best >= 2:
                self.streak_title_2.add(pid)
            if best >= 3:
                self.streak_title_3.add(pid)
        tc_set: set[str] = set()
        for _k, byp in tc_keys.items():
            for pid, cs in byp.items():
                if {"avg", "hr", "rbi"} <= cs or {"era", "w", "so"} <= cs:
                    tc_set.add(pid)
        self.triple_crown: set[str] = tc_set
        self.title_count: dict[str, int] = defaultdict(int)
        for t in titles:
            self.title_count[t["pid"]] += 1

    # ── 권위(명예의 전당 · 골든글러브 · 트리플크라운) ────────────────────────
    def _build_authority(self) -> None:
        hof: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for side_key, side in (("batters", "bat"), ("pitchers", "pit")):
            for entry in (self.hof.get("legends") or {}).get(side_key) or []:
                pid = self.rid(entry.get("playerId"))
                rank = int(entry.get("rank") or 0)
                if pid and rank > 0 and not any(x["side"] == side for x in hof[pid]):
                    hof[pid].append({"side": side, "rank": rank})
        for pid in hof:
            hof[pid].sort(key=lambda x: (x["side"], x["rank"]))
        gg: dict[str, int] = defaultdict(int)
        allowed_max = self.completed_max
        for lid, league in (self.gold_glove.get("leagues") or {}).items():
            for yr, season in sorted((league.get("seasons") or {}).items()):
                try:
                    yr_i = int(yr)
                except (TypeError, ValueError):
                    continue
                if yr_i > allowed_max:
                    continue
                for _pos, cands in (season.get("pos") or {}).items():
                    if not cands:
                        continue
                    w = cands[0]
                    pid = self.rid(w.get("id"))
                    if pid:
                        gg[pid] += 1
        auth: dict[str, dict[str, Any]] = {}
        for pid in set(hof) | set(gg) | set(self.triple_crown):
            auth[pid] = {
                "hof": sorted(hof.get(pid, []), key=lambda x: (x["side"], x["rank"])),
                "gg": int(gg.get(pid, 0)),
                "tripleCrown": pid in self.triple_crown,
            }
        self.authority = auth
        self.gg_count = gg

    # ── 한 경기 박스스코어(2026+) ───────────────────────────────────────────
    def _load_boxscores(self) -> None:
        bat: dict[tuple[str, int], dict[str, float]] = defaultdict(lambda: defaultdict(float))
        pit: dict[tuple[str, int], dict[str, float]] = defaultdict(lambda: defaultdict(float))
        for fp in sorted(self.games_dir.glob("boxscores_*.json")):
            if not re.match(r"^boxscores_\d{4}\.json$", fp.name):
                continue
            bx = _read_json(fp)
            players = bx.get("players") or []
            games = {g[0]: g for g in bx.get("games") or []}
            for gid_raw, rows in (bx.get("bat") or {}).items():
                gid = int(gid_raw)
                g = games.get(gid)
                if g is None or (len(g) > 15 and g[15] == 1):
                    continue  # 몰수(ff=1) 제외
                for r in rows:
                    p = r[1]
                    if p is None or p >= len(players):
                        continue
                    pid = self.rid(players[p][0])
                    if not pid:
                        continue
                    d = bat[(pid, gid)]
                    for k, v in zip(("ab", "pa", "h", "hr", "rbi", "r", "bb", "so", "sb", "hbp"), r[6:16]):
                        d[k] += v or 0
            for gid_raw, rows in (bx.get("pit") or {}).items():
                gid = int(gid_raw)
                g = games.get(gid)
                if g is None or (len(g) > 15 and g[15] == 1):
                    continue
                for r in rows:
                    p = r[1]
                    if p is None or p >= len(players):
                        continue
                    pid = self.rid(players[p][0])
                    if not pid:
                        continue
                    d = pit[(pid, gid)]
                    # pit: side,p,starter,order,outs,ip_str(문자열),er,r,h,bb,so,np,bf,dec
                    for k, v in zip(("outs", "er", "r", "h", "bb", "so", "np", "bf"), (r[4], r[6], r[7], r[8], r[9], r[10], r[11], r[12])):
                        d[k] += v or 0
        self.box_bat = bat
        self.box_pit = pit

    def _box_players(self, rows: dict[tuple[str, int], dict[str, float]], cond: Callable[[dict[str, float]], bool]) -> set[str]:
        out: set[str] = set()
        for (pid, _gid), d in rows.items():
            if pid in self.pid_set and cond(d):
                out.add(pid)
        return out

    def _box_max(self, pid: str, rows: dict[tuple[str, int], dict[str, float]], key: str, extra: Callable[[dict[str, float]], bool] | None = None) -> int | None:
        best: int | None = None
        for (p, _gid), d in rows.items():
            if p != pid:
                continue
            if extra is not None and not extra(d):
                continue
            v = int(d.get(key) or 0)
            if best is None or v > best:
                best = v
        return best

    # ── frozen 보정 검증 ───────────────────────────────────────────────────
    def _load_frozen_calibration(self) -> None:
        if self.thresholds_path.exists():
            doc = _read_json(self.thresholds_path)
            by_key: dict[tuple[str, int], dict[str, Any]] = {}
            tokens = doc.get("tokens") if isinstance(doc, dict) else None
            if isinstance(tokens, list):
                for t in tokens:
                    if not isinstance(t, dict):
                        continue
                    sid = str(t.get("seriesId") or "")
                    step = str(t.get("step") or "")
                    by_key[(sid, step)] = t
            self._existing_thresholds = doc
            self._existing_threshold_tokens = by_key
        else:
            self._existing_thresholds = None
            self._existing_threshold_tokens = {}

    def _frozen_cum_for(self, sid: str, idx: int, step: str) -> tuple[int, str, Any]:
        """frozen 토큰의 19년 보정 인원·등급·문턱 — thresholds 파일과 상수를 교차 검증한다."""
        cum = GAME_CALIBRATION_COUNTS[sid][idx]
        existing = self._existing_threshold_tokens.get((sid, step))
        if existing is not None:
            try:
                ec = int(existing.get("cumCount"))
            except (TypeError, ValueError):
                raise BadgeBuildError(f"thresholds frozen 토큰 {sid}/{step} cumCount 형식 오류")
            if ec != cum:
                raise BadgeBuildError(f"thresholds frozen 토큰 {sid}/{step} cumCount {ec} ≠ 동결 보정값 {cum}")
            return ec, str(existing.get("tier")), existing.get("threshold")
        return cum, None, None  # tier/threshold 는 시리즈 정의값 사용

    # ── 계열 정의 & 평가 ───────────────────────────────────────────────────
    def _build_series(self) -> None:
        base = self.base
        all_ = self.all
        pids = self.pids
        meta = self.meta_players
        self._series: list[dict[str, Any]] = []

        def bv(pid: str, k: str) -> float:
            return all_.bv(pid, k)

        def pv(pid: str, k: str) -> float:
            return all_.pv(pid, k)

        def bstat(pid: str) -> dict[str, float] | None:
            d = base.bat.get(pid)
            if not d:
                return None
            ab = d["ab"]
            h = d["h"]
            d2 = d["d2"]
            d3 = d["d3"]
            hr = d["hr"]
            tb = h - d2 - d3 - hr + 2 * d2 + 3 * d3 + 4 * hr
            den = ab + d["bb"] + d["hbp"] + d["sf"]
            obp = (h + d["bb"] + d["hbp"]) / den if den else 0.0
            slg = tb / ab if ab else 0.0
            return {"avg": (h / ab if ab else 0.0), "obp": obp, "slg": slg, "ops": obp + slg, "pa": d["pa"], "ab": ab}

        def pa_ok(pid: str) -> bool:
            s = bstat(pid)
            return bool(s and s["pa"] >= CAREER_RATE_MIN_PA)

        def add(
            sid: str,
            sec: str,
            name: str,
            tokens: list[tuple[str, Any, str, Callable[[str], bool]]],
            live: bool,
            metric: Callable[[str], Any],
            frozen: bool = False,
        ) -> None:
            holders: list[set[str]] = []
            for step, threshold, tier, pred in tokens:
                holders.append({p for p in pids if pred(p)})
            self._series.append(
                {
                    "id": sid, "section": sec, "name": name, "live": live, "frozen": frozen,
                    "tokens": [{"step": s, "threshold": th, "tier": ti} for s, th, ti, _ in tokens],
                    "holders": holders, "metric": metric,
                }
            )

        # ===== A. 타격 통산 (14계열 · 39토큰) =====
        add("hits", "bat", "통산 안타",
            [("125안타+", 125, "도전", lambda p: bv(p, "h") >= 125),
             ("200안타+", 200, "정예", lambda p: bv(p, "h") >= 200),
             ("300안타+", 300, "전설", lambda p: bv(p, "h") >= 300),
             ("500안타+", 500, "신화", lambda p: bv(p, "h") >= 500)],
            True, lambda p: int(bv(p, "h")))
        add("hr", "bat", "통산 홈런",
            [("10홈런+", 10, "정예", lambda p: bv(p, "hr") >= 10),
             ("15홈런+", 15, "전설", lambda p: bv(p, "hr") >= 15),
             ("25홈런+", 25, "신화", lambda p: bv(p, "hr") >= 25)],
            True, lambda p: int(bv(p, "hr")))
        add("hr_otf", "bat", "통산 장외홈런",
            [("2개+", 2, "정예", lambda p: bv(p, "hr_otf") >= 2),
             ("4개+", 4, "전설", lambda p: bv(p, "hr_otf") >= 4),
             ("10개+", 10, "신화", lambda p: bv(p, "hr_otf") >= 10)],
            True, lambda p: int(bv(p, "hr_otf")))
        add("hr_g", "bat", "통산 그라운드홈런",
            [("5개+", 5, "정예", lambda p: bv(p, "hr_g") >= 5),
             ("10개+", 10, "전설", lambda p: bv(p, "hr_g") >= 10),
             ("20개+", 20, "신화", lambda p: bv(p, "hr_g") >= 20)],
            True, lambda p: int(bv(p, "hr_g")))
        add("d2", "bat", "통산 2루타",
            [("30개+", 30, "정예", lambda p: bv(p, "d2") >= 30),
             ("50개+", 50, "전설", lambda p: bv(p, "d2") >= 50),
             ("100개+", 100, "신화", lambda p: bv(p, "d2") >= 100)],
            True, lambda p: int(bv(p, "d2")))
        add("d3", "bat", "통산 3루타",
            [("15개+", 15, "정예", lambda p: bv(p, "d3") >= 15),
             ("30개+", 30, "전설", lambda p: bv(p, "d3") >= 30),
             ("50개+", 50, "신화", lambda p: bv(p, "d3") >= 50)],
            True, lambda p: int(bv(p, "d3")))
        add("rbi", "bat", "통산 타점",
            [("150점+", 150, "정예", lambda p: bv(p, "rbi") >= 150),
             ("250점+", 250, "전설", lambda p: bv(p, "rbi") >= 250),
             ("400점+", 400, "신화", lambda p: bv(p, "rbi") >= 400)],
            True, lambda p: int(bv(p, "rbi")))
        add("sb", "bat", "통산 도루",
            [("100개+", 100, "도전", lambda p: bv(p, "sb") >= 100),
             ("200개+", 200, "전설", lambda p: bv(p, "sb") >= 200),
             ("300개+", 300, "신화", lambda p: bv(p, "sb") >= 300)],
            True, lambda p: int(bv(p, "sb")))
        add("bb", "bat", "통산 볼넷",
            [("75개+", 75, "정예", lambda p: bv(p, "bb") >= 75),
             ("125개+", 125, "전설", lambda p: bv(p, "bb") >= 125),
             ("200개+", 200, "신화", lambda p: bv(p, "bb") >= 200)],
            True, lambda p: int(bv(p, "bb")))
        add("hbp", "bat", "통산 사구",
            [("20개+", 20, "정예", lambda p: bv(p, "hbp") >= 20),
             ("40개+", 40, "전설", lambda p: bv(p, "hbp") >= 40)],
            True, lambda p: int(bv(p, "hbp")))
        add("avg", "bat", "통산 타율",
            [(".450", 0.45, "정예", lambda p: pa_ok(p) and bstat(p)["avg"] >= 0.450),
             (".500", 0.50, "전설", lambda p: pa_ok(p) and bstat(p)["avg"] >= 0.500),
             (".550", 0.55, "신화", lambda p: pa_ok(p) and bstat(p)["avg"] >= 0.550)],
            False, lambda p: (_round(bstat(p)["avg"], 3) if pa_ok(p) else None))
        add("ops", "bat", "통산 OPS",
            [("1.200", 1.200, "정예", lambda p: pa_ok(p) and bstat(p)["ops"] >= 1.200),
             ("1.350", 1.350, "전설", lambda p: pa_ok(p) and bstat(p)["ops"] >= 1.350),
             ("1.500", 1.500, "신화", lambda p: pa_ok(p) and bstat(p)["ops"] >= 1.500)],
            False, lambda p: (_round(bstat(p)["ops"], 3) if pa_ok(p) else None))
        add("club_20_200", "bat", "20-200 클럽",
            [("20홈런+200도루", {"hr": 20, "sb": 200}, "신화", lambda p: bv(p, "hr") >= 20 and bv(p, "sb") >= 200)],
            True, lambda p: int(bv(p, "sb")))
        add("so_bat", "bat", "통산 삼진",
            [("100개+", 100, "전설", lambda p: bv(p, "so") >= 100),
             ("125개+", 125, "신화", lambda p: bv(p, "so") >= 125)],
            True, lambda p: int(bv(p, "so")))

        # ===== B. 투수 통산 (7계열 · 16토큰) =====
        add("so_pit", "pit", "통산 탈삼진",
            [("150개+", 150, "정예", lambda p: pv(p, "so") >= 150),
             ("300개+", 300, "전설", lambda p: pv(p, "so") >= 300),
             ("500개+", 500, "신화", lambda p: pv(p, "so") >= 500)],
            True, lambda p: int(pv(p, "so")))
        add("outs", "pit", "통산 이닝",
            [("400아웃+", 400, "정예", lambda p: pv(p, "outs") >= 400),
             ("800아웃+", 800, "전설", lambda p: pv(p, "outs") >= 800),
             ("1500아웃+", 1500, "신화", lambda p: pv(p, "outs") >= 1500)],
            True, lambda p: int(pv(p, "outs")))
        add("w", "pit", "통산 승리",
            [("15승+", 15, "정예", lambda p: pv(p, "w") >= 15),
             ("30승+", 30, "전설", lambda p: pv(p, "w") >= 30),
             ("60승+", 60, "신화", lambda p: pv(p, "w") >= 60)],
            True, lambda p: int(pv(p, "w")))
        add("sv", "pit", "통산 세이브",
            [("1개+", 1, "정예", lambda p: pv(p, "sv") >= 1),
             ("3개+", 3, "전설", lambda p: pv(p, "sv") >= 3),
             ("5개+", 5, "신화", lambda p: pv(p, "sv") >= 5)],
            True, lambda p: int(pv(p, "sv")))
        add("k9", "pit", "통산 K/9",
            [("9.0+", 9.0, "전설", lambda p: pv(p, "outs") >= CAREER_PITCH_MIN_OUTS and pv(p, "so") * 27 / pv(p, "outs") >= 9.0),
             ("12.0+", 12.0, "신화", lambda p: pv(p, "outs") >= CAREER_PITCH_MIN_OUTS and pv(p, "so") * 27 / pv(p, "outs") >= 12.0)],
            False, lambda p: (_round(pv(p, "so") * 27 / pv(p, "outs"), 2) if pv(p, "outs") >= CAREER_PITCH_MIN_OUTS else None))
        add("era_c", "pit", "통산 평균자책",
            [("4.50 이하", 4.50, "신화", lambda p: pv(p, "outs") >= CAREER_PITCH_MIN_OUTS and pv(p, "er") * 21 / pv(p, "outs") <= 4.50)],
            False, lambda p: (_round(pv(p, "er") * 21 / pv(p, "outs"), 2) if pv(p, "outs") >= CAREER_PITCH_MIN_OUTS else None))
        add("hr0", "pit", "무피홈런",
            [("피홈런 0", 0, "신화", lambda p: pv(p, "outs") >= HR0_MIN_OUTS and pv(p, "hr") == 0)],
            False, lambda p: (int(pv(p, "outs")) if pv(p, "outs") >= HR0_MIN_OUTS and pv(p, "hr") == 0 else None))

        # ===== C. 이도류 (2계열 · 2토큰) =====
        add("two_way", "two", "투타 겸업",
            [("같은 시즌 규정타석+규정이닝", "qualified_both", "정예",
              lambda p: bool(base.bat_years_qual.get(p, set()) & base.pit_years_qual.get(p, set())))],
            False, lambda p: len(base.bat_years_qual.get(p, set()) & base.pit_years_qual.get(p, set())))
        add("two_power", "two", "파워 이도류",
            [("10홈런+100K", {"hr": 10, "so": 100}, "전설", lambda p: base.bv(p, "hr") >= 10 and base.pv(p, "so") >= 100)],
            False, lambda p: (int(base.pv(p, "so")) if base.bv(p, "hr") >= 10 and base.pv(p, "so") >= 100 else None))

        # ===== D. 가을야구 (7계열 · 14토큰) =====
        def pb(p: str, k: str) -> float:
            return self._pb(p, k)

        def pp(p: str, k: str) -> float:
            return self._pp(p, k)

        add("po_hr", "post", "가을 통산 홈런",
            [("1홈런+", 1, "전설", lambda p: pb(p, "hr") >= 1),
             ("2홈런+", 2, "신화", lambda p: pb(p, "hr") >= 2)],
            False, lambda p: int(pb(p, "hr")))
        add("po_rbi", "post", "가을 통산 타점",
            [("15타점+", 15, "전설", lambda p: pb(p, "rbi") >= 15),
             ("30타점+", 30, "신화", lambda p: pb(p, "rbi") >= 30)],
            False, lambda p: int(pb(p, "rbi")))
        add("po_sb", "post", "가을 통산 도루",
            [("10도루+", 10, "전설", lambda p: pb(p, "sb") >= 10),
             ("20도루+", 20, "신화", lambda p: pb(p, "sb") >= 20)],
            False, lambda p: int(pb(p, "sb")))
        add("po_so", "post", "가을 통산 탈삼진",
            [("20K+", 20, "전설", lambda p: pp(p, "so") >= 20),
             ("30K+", 30, "신화", lambda p: pp(p, "so") >= 30)],
            False, lambda p: int(pp(p, "so")))
        add("po_w", "post", "가을 통산 승리",
            [("3승+", 3, "전설", lambda p: pp(p, "wins") >= 3),
             ("5승+", 5, "신화", lambda p: pp(p, "wins") >= 5)],
            False, lambda p: int(pp(p, "wins")))
        add("po_era", "post", "가을 ERA",
            [("4.00 이하", 4.00, "신화", lambda p: pp(p, "outs") >= PLAYOFF_ERA_MIN_OUTS and pp(p, "er") * 21 / pp(p, "outs") <= 4.00)],
            False, lambda p: (_round(pp(p, "er") * 21 / pp(p, "outs"), 2) if pp(p, "outs") >= PLAYOFF_ERA_MIN_OUTS else None))
        add("ring", "post", "우승 반지",
            [("1회+", 1, "도전", lambda p: self.rings.get(p, 0) >= 1),
             ("4회+", 4, "전설", lambda p: self.rings.get(p, 0) >= 4),
             ("8회+", 8, "신화", lambda p: self.rings.get(p, 0) >= 8)],
            False, lambda p: int(self.rings.get(p, 0)))

        # ===== E. 철인·로열티 (4계열 · 13토큰) =====
        def active_years(p: str) -> set[int]:
            return base.bat_seasons.get(p, set()) | base.pit_seasons.get(p, set())

        def one_club_max(p: str) -> int:
            return max((len(v) for v in base.team_seasons.get(p, {}).values()), default=0)

        def two_league_min(p: str) -> int:
            ls = base.lg_seasons.get(p, {})
            return min(len(ls.get("북원", set())), len(ls.get("영서", set())))

        add("g_bat", "iron", "통산 경기",
            [("200경기+", 200, "정예", lambda p: all_.bv(p, "g") >= 200),
             ("300경기+", 300, "전설", lambda p: all_.bv(p, "g") >= 300),
             ("350경기+", 350, "신화", lambda p: all_.bv(p, "g") >= 350)],
            True, lambda p: int(all_.bv(p, "g")))
        add("act_season", "iron", "활동 시즌",
            [("10시즌+", 10, "도전", lambda p: len(active_years(p)) >= 10),
             ("13시즌+", 13, "정예", lambda p: len(active_years(p)) >= 13),
             ("16시즌+", 16, "전설", lambda p: len(active_years(p)) >= 16)],
            False, lambda p: len(active_years(p)))
        add("one_club", "iron", "원클럽맨",
            [("8시즌+", 8, "도전", lambda p: one_club_max(p) >= 8),
             ("10시즌+", 10, "정예", lambda p: one_club_max(p) >= 10),
             ("14시즌+", 14, "전설", lambda p: one_club_max(p) >= 14),
             ("18시즌+", 18, "신화", lambda p: one_club_max(p) >= 18)],
            False, one_club_max)
        add("two_league", "iron", "양대리그",
            [("각 3시즌+", 3, "도전", lambda p: two_league_min(p) >= 3),
             ("각 6시즌+", 6, "정예", lambda p: two_league_min(p) >= 6),
             ("각 8시즌+", 8, "전설", lambda p: two_league_min(p) >= 8)],
            False, two_league_min)

        # ===== F. 시즌 업적 (16계열 · 24토큰) =====
        # 그룹(pid, year, league_name) 행 사전 — 시즌 조건 판정용
        brows = base.groups_b
        prows = base.groups_p
        b_keys_by_pid: dict[str, list[tuple[str, int, str]]] = defaultdict(list)
        for (pid, y, lg) in brows:
            b_keys_by_pid[pid].append((pid, y, lg))
        p_keys_by_pid: dict[str, list[tuple[str, int, str]]] = defaultdict(list)
        for (pid, y, lg) in prows:
            p_keys_by_pid[pid].append((pid, y, lg))

        def brow_stats(key: tuple[str, int, str]) -> dict[str, float]:
            d = brows[key]
            ab = d["ab"]
            h = d["h"]
            tb = h - d["d2"] - d["d3"] - d["hr"] + 2 * d["d2"] + 3 * d["d3"] + 4 * d["hr"]
            den = ab + d["bb"] + d["hbp"] + d["sf"]
            obp = (h + d["bb"] + d["hbp"]) / den if den else 0.0
            slg = tb / ab if ab else 0.0
            return {"avg": h / ab if ab else 0.0, "ops": obp + slg, "d": d, "qual": base.bqual.get(key, False)}

        def prow_stats(key: tuple[str, int, str]) -> dict[str, float]:
            d = prows[key]
            o = d["outs"]
            return {"era7": d["er"] * 21.0 / o if o > 0 else None, "k9": d["so"] * 27.0 / o if o > 0 else None, "d": d, "qual": base.pqual.get(key, False)}

        self._brow_keys = b_keys_by_pid
        self._prow_keys = p_keys_by_pid
        self._brow_stats_cache = {k: brow_stats(k) for k in brows}
        self._prow_stats_cache = {k: prow_stats(k) for k in prows}
        brs = self._brow_stats_cache
        prs = self._prow_stats_cache

        def any_b(cond: Callable[[dict[str, Any]], bool]) -> Callable[[str], bool]:
            return lambda p: any(cond(brs[k]) for k in b_keys_by_pid.get(p, []))

        def any_bq(cond: Callable[[dict[str, Any]], bool]) -> Callable[[str], bool]:
            return lambda p: any(brs[k]["qual"] and cond(brs[k]) for k in b_keys_by_pid.get(p, []))

        def any_p(cond: Callable[[dict[str, Any]], bool]) -> Callable[[str], bool]:
            return lambda p: any(cond(prs[k]) for k in p_keys_by_pid.get(p, []))

        def any_pq(cond: Callable[[dict[str, Any]], bool]) -> Callable[[str], bool]:
            return lambda p: any(prs[k]["qual"] and cond(prs[k]) for k in p_keys_by_pid.get(p, []))

        def smax_b(cond: Callable[[dict[str, Any]], bool], val: Callable[[dict[str, Any]], float | None], qualified: bool = False) -> Callable[[str], float | None]:
            def fn(p: str) -> float | None:
                best = None
                for k in b_keys_by_pid.get(p, []):
                    s = brs[k]
                    if qualified and not s["qual"]:
                        continue
                    if not cond(s):
                        continue
                    v = val(s)
                    if v is None:
                        continue
                    if best is None or v > best:
                        best = v
                return best
            return fn

        def smax_p(cond: Callable[[dict[str, Any]], bool], val: Callable[[dict[str, Any]], float | None], qualified: bool = False) -> Callable[[str], float | None]:
            def fn(p: str) -> float | None:
                best = None
                for k in p_keys_by_pid.get(p, []):
                    s = prs[k]
                    if qualified and not s["qual"]:
                        continue
                    if not cond(s):
                        continue
                    v = val(s)
                    if v is None:
                        continue
                    if best is None or v > best:
                        best = v
                return best
            return fn

        def smin_p(cond: Callable[[dict[str, Any]], bool], val: Callable[[dict[str, Any]], float | None], qualified: bool = False) -> Callable[[str], float | None]:
            def fn(p: str) -> float | None:
                best = None
                for k in p_keys_by_pid.get(p, []):
                    s = prs[k]
                    if qualified and not s["qual"]:
                        continue
                    if not cond(s):
                        continue
                    v = val(s)
                    if v is None:
                        continue
                    if best is None or v < best:
                        best = v
                return best
            return fn

        def no_so_max_pa(p: str) -> float | None:
            best = None
            for k in b_keys_by_pid.get(p, []):
                s = brs[k]
                if s["qual"] and s["d"]["so"] == 0:
                    pa = s["d"]["pa"]
                    if best is None or pa > best:
                        best = pa
            return best

        add("s_avg", "season", "시즌 타율",
            [(".600", 0.60, "정예", any_bq(lambda s: s["d"]["ab"] > 0 and s["avg"] >= 0.600)),
             (".700", 0.70, "전설", any_bq(lambda s: s["d"]["ab"] > 0 and s["avg"] >= 0.700))],
            False, smax_b(lambda s: s["d"]["ab"] > 0, lambda s: _round(s["avg"], 3), qualified=True))
        add("s_ops", "season", "시즌 OPS",
            [("1.800", 1.80, "전설", any_bq(lambda s: s["ops"] >= 1.800)),
             ("2.000", 2.00, "신화", any_bq(lambda s: s["ops"] >= 2.000))],
            False, smax_b(lambda s: True, lambda s: _round(s["ops"], 3), qualified=True))
        add("s_hr", "season", "시즌 홈런",
            [("5홈런+", 5, "전설", any_b(lambda s: s["d"]["hr"] >= 5)),
             ("8홈런+", 8, "신화", any_b(lambda s: s["d"]["hr"] >= 8))],
            False, smax_b(lambda s: True, lambda s: s["d"]["hr"]))
        add("s_h", "season", "시즌 안타",
            [("35안타+", 35, "정예", any_b(lambda s: s["d"]["h"] >= 35)),
             ("45안타+", 45, "전설", any_b(lambda s: s["d"]["h"] >= 45))],
            False, smax_b(lambda s: True, lambda s: s["d"]["h"]))
        add("s_rbi", "season", "시즌 타점",
            [("35타점+", 35, "전설", any_b(lambda s: s["d"]["rbi"] >= 35)),
             ("50타점+", 50, "신화", any_b(lambda s: s["d"]["rbi"] >= 50))],
            False, smax_b(lambda s: True, lambda s: s["d"]["rbi"]))
        add("s_sb", "season", "시즌 도루",
            [("30도루+", 30, "정예", any_b(lambda s: s["d"]["sb"] >= 30)),
             ("50도루+", 50, "신화", any_b(lambda s: s["d"]["sb"] >= 50))],
            False, smax_b(lambda s: True, lambda s: s["d"]["sb"]))
        add("s_d2", "season", "시즌 2루타",
            [("10개+", 10, "전설", any_b(lambda s: s["d"]["d2"] >= 10))],
            False, smax_b(lambda s: True, lambda s: s["d"]["d2"]))
        add("s_bb", "season", "시즌 볼넷",
            [("20개+", 20, "전설", any_b(lambda s: s["d"]["bb"] >= 20))],
            False, smax_b(lambda s: True, lambda s: s["d"]["bb"]))
        add("s_noso", "season", "무삼진 규정타석",
            [("규정타석 무삼진", 0, "정예", any_bq(lambda s: s["d"]["so"] == 0))],
            False, no_so_max_pa)
        add("s_otf", "season", "시즌 장외홈런",
            [("2개+", 2, "전설", any_b(lambda s: s["d"]["hr_otf"] >= 2))],
            False, smax_b(lambda s: True, lambda s: s["d"]["hr_otf"]))
        add("s_era", "season", "규정이닝 ERA",
            [("3.00 이하", 3.00, "신화", any_pq(lambda s: s["era7"] is not None and s["era7"] <= 3.00))],
            False, smin_p(lambda s: s["era7"] is not None, lambda s: _round(s["era7"], 2), qualified=True))
        add("s_w", "season", "시즌 승리",
            [("10승+", 10, "전설", any_p(lambda s: s["d"]["w"] >= 10))],
            False, smax_p(lambda s: True, lambda s: s["d"]["w"]))
        add("s_so", "season", "시즌 탈삼진",
            [("60K+", 60, "전설", any_p(lambda s: s["d"]["so"] >= 60)),
             ("100K+", 100, "신화", any_p(lambda s: s["d"]["so"] >= 100))],
            False, smax_p(lambda s: True, lambda s: s["d"]["so"]))
        add("s_inn", "season", "시즌 이닝",
            [("60이닝+", 180, "전설", any_p(lambda s: s["d"]["outs"] >= 180)),
             ("80이닝+", 240, "신화", any_p(lambda s: s["d"]["outs"] >= 240))],
            False, smax_p(lambda s: True, lambda s: s["d"]["outs"]))
        add("s_k9", "season", "시즌 K/9",
            [("12.0+", 12.0, "전설", any_p(lambda s: s["d"]["outs"] >= SEASON_K9_MIN_OUTS and s["k9"] >= 12.0))],
            False, smax_p(lambda s: s["d"]["outs"] >= SEASON_K9_MIN_OUTS, lambda s: _round(s["k9"], 2)))
        add("s_sv", "season", "시즌 세이브",
            [("3세이브+", 3, "신화", any_p(lambda s: s["d"]["sv"] >= 3))],
            False, smax_p(lambda s: True, lambda s: s["d"]["sv"]))

        # ===== G. 연속·타이틀 (10계열 · 14토큰) =====
        def qual_years(cond: Callable[[dict[str, Any]], bool]) -> Callable[[str], set[int]]:
            cache: dict[str, set[int]] = {}
            for (pid, y, lg), s in brs.items():
                if s["qual"] and cond(s):
                    cache.setdefault(pid, set()).add(y)
            return lambda p: cache.get(p, set())

        def league_years(side: str, cond: Callable[[dict[str, Any]], bool]) -> Callable[[str], set[int]]:
            cache: dict[str, set[int]] = {}
            src = brs if side == "b" else prs
            for (pid, y, lg), s in src.items():
                if cond(s):
                    cache.setdefault(pid, set()).add(y)
            return lambda p: cache.get(p, set())

        ya_avg400 = qual_years(lambda s: s["avg"] >= 0.400)
        ya_avg450 = qual_years(lambda s: s["avg"] >= 0.450)
        ya_ops15 = qual_years(lambda s: s["ops"] >= 1.5)
        ya_noso = qual_years(lambda s: s["d"]["so"] == 0)
        yl_hr5 = league_years("b", lambda s: s["d"]["hr"] >= 5)
        yl_sb30 = league_years("b", lambda s: s["d"]["sb"] >= 30)
        yl_w10 = league_years("p", lambda s: s["d"]["w"] >= 10)
        yl_so50 = league_years("p", lambda s: s["d"]["so"] >= 50)
        run400 = {p: _maxrun_years(ya_avg400(p)) for p in pids}
        run450 = {p: _maxrun_years(ya_avg450(p)) for p in pids}
        add("streak_avg", "streak", "연속 고타율",
            [("2년 연속 4할", {"years": 2, "avg": 0.400}, "도전", lambda p: run400[p] >= 2),
             ("3년 연속 4.5할", {"years": 3, "avg": 0.450}, "정예", lambda p: run450[p] >= 3)],
            False, lambda p: (run450[p] if run450[p] >= 3 else run400[p]))
        add("st_ops15", "streak", "2년 연속 OPS 1.5",
            [("2년 연속", {"years": 2, "ops": 1.5}, "전설", lambda p: _maxrun_years(ya_ops15(p)) >= 2)],
            False, lambda p: _maxrun_years(ya_ops15(p)))
        add("st_hr5", "streak", "2년 연속 5홈런",
            [("2년 연속", {"years": 2, "hr": 5}, "신화", lambda p: _maxrun_years(yl_hr5(p)) >= 2)],
            False, lambda p: _maxrun_years(yl_hr5(p)))
        add("st_sb30", "streak", "2년 연속 30도루",
            [("2년 연속", {"years": 2, "sb": 30}, "전설", lambda p: _maxrun_years(yl_sb30(p)) >= 2)],
            False, lambda p: _maxrun_years(yl_sb30(p)))
        add("st_noso", "streak", "2년 연속 무삼진 규정",
            [("2년 연속", {"years": 2, "so": 0}, "신화", lambda p: _maxrun_years(ya_noso(p)) >= 2)],
            False, lambda p: _maxrun_years(ya_noso(p)))
        add("st_w10", "streak", "2년 연속 10승",
            [("2년 연속", {"years": 2, "w": 10}, "신화", lambda p: _maxrun_years(yl_w10(p)) >= 2)],
            False, lambda p: _maxrun_years(yl_w10(p)))
        add("st_so50", "streak", "2년 연속 50탈삼진",
            [("2년 연속", {"years": 2, "so": 50}, "전설", lambda p: _maxrun_years(yl_so50(p)) >= 2)],
            False, lambda p: _maxrun_years(yl_so50(p)))
        add("streak_title", "streak", "연속 타이틀",
            [("2년 연속 동일 부문 1위", {"years": 2}, "전설", lambda p: p in self.streak_title_2),
             ("3년 연속 동일 부문 1위", {"years": 3}, "신화", lambda p: p in self.streak_title_3)],
            False, lambda p: 3 if p in self.streak_title_3 else (2 if p in self.streak_title_2 else 0))
        add("tc", "streak", "트리플크라운",
            [("트리플크라운", "tripleCrown", "신화", lambda p: p in self.triple_crown)],
            False, lambda p: 1 if p in self.triple_crown else 0)
        add("title_count", "streak", "통산 타이틀",
            [("1회+", 1, "정예", lambda p: self.title_count.get(p, 0) >= 1),
             ("3회+", 3, "전설", lambda p: self.title_count.get(p, 0) >= 3),
             ("10회+", 10, "신화", lambda p: self.title_count.get(p, 0) >= 10)],
            False, lambda p: self.title_count.get(p, 0))

        # ===== H. 한 경기 특수 (9계열 · 19토큰, frozen) =====
        bb = self.box_bat
        bp = self.box_pit

        def add_game(
            sid: str,
            name: str,
            steps: list[tuple[str, Any, str, Callable[[dict[str, float]], bool]]],
            metric: Callable[[str], int | None],
        ) -> None:
            tokens = []
            for i, (step, threshold, tier, cond) in enumerate(steps):
                cum, ftier, fth = self._frozen_cum_for(sid, i, step)
                if ftier is not None and ftier != tier:
                    raise BadgeBuildError(f"thresholds frozen 토큰 {sid}/{step} 등급 {ftier} ≠ 설계 {tier}")
                if fth is not None and fth != threshold:
                    raise BadgeBuildError(f"thresholds frozen 토큰 {sid}/{step} 문턱 {fth} ≠ 설계 {threshold}")
                tokens.append({"step": step, "threshold": threshold, "tier": tier, "_cond": cond, "_cum": cum})
            self._series.append(
                {
                    "id": sid, "section": "game", "name": name, "live": True, "frozen": True,
                    "tokens": [{"step": t["step"], "threshold": t["threshold"], "tier": t["tier"]} for t in tokens],
                    "_game_steps": tokens, "metric": metric,
                }
            )

        add_game("o_h", "한 경기 안타",
                 [("5안타+", 5, "정예", lambda d: d["h"] >= 5), ("6안타+", 6, "신화", lambda d: d["h"] >= 6)],
                 lambda p: self._box_max(p, bb, "h"))
        add_game("o_hr", "한 경기 홈런",
                 [("2홈런+", 2, "정예", lambda d: d["hr"] >= 2), ("3홈런+", 3, "신화", lambda d: d["hr"] >= 3)],
                 lambda p: self._box_max(p, bb, "hr"))
        add_game("o_rbi", "한 경기 타점",
                 [("6타점+", 6, "도전", lambda d: d["rbi"] >= 6), ("7타점+", 7, "정예", lambda d: d["rbi"] >= 7),
                  ("8타점+", 8, "전설", lambda d: d["rbi"] >= 8)],
                 lambda p: self._box_max(p, bb, "rbi"))
        add_game("o_sb", "한 경기 도루",
                 [("5도루+", 5, "도전", lambda d: d["sb"] >= 5), ("6도루+", 6, "정예", lambda d: d["sb"] >= 6),
                  ("7도루+", 7, "전설", lambda d: d["sb"] >= 7)],
                 lambda p: self._box_max(p, bb, "sb"))
        add_game("o_bb", "한 경기 볼넷",
                 [("4볼넷+", 4, "정예", lambda d: d["bb"] >= 4), ("5볼넷+", 5, "신화", lambda d: d["bb"] >= 5)],
                 lambda p: self._box_max(p, bb, "bb"))
        add_game("o_k4", "한 경기 4삼진",
                 [("4삼진", 4, "전설", lambda d: d["so"] >= 4)],
                 lambda p: self._box_max(p, bb, "so"))
        add_game("o_so", "한 경기 탈삼진",
                 [("10K+", 10, "정예", lambda d: d["so"] >= 10), ("12K+", 12, "전설", lambda d: d["so"] >= 12),
                  ("14K+", 14, "신화", lambda d: d["so"] >= 14)],
                 lambda p: self._box_max(p, bp, "so"))
        add_game("o_inn", "한 경기 이닝",
                 [("7이닝+", 21, "정예", lambda d: d["outs"] >= 21)],
                 lambda p: self._box_max(p, bp, "outs"))
        add_game("o_sho", "한 경기 무실점",
                 [("6이닝 무실점", 18, "정예", lambda d: d["outs"] >= 18 and d["er"] == 0),
                  ("7이닝 무실점", 21, "전설", lambda d: d["outs"] >= 21 and d["er"] == 0)],
                 lambda p: self._box_max(p, bp, "outs", lambda d: d["outs"] >= 18 and d["er"] == 0))

    def _eval_series(self) -> None:
        """계열별 보유자 집합 확정 + 불변식 검증. frozen 계열은 boxscores 발급자만 계산."""
        N = self.total_players
        for s in self._series:
            sid = s["id"]
            tokens = s["tokens"]
            if s["frozen"]:
                steps = s["_game_steps"]
                issue_sets: list[set[str]] = []
                for t in steps:
                    cond = t["_cond"]
                    if sid in ("o_so", "o_inn", "o_sho"):
                        issue_sets.append(self._box_players(self.box_pit, cond))
                    else:
                        issue_sets.append(self._box_players(self.box_bat, cond))
                # 상위 단계 보유자는 하위 단계도 보유(사다리 단조)
                for i in range(len(issue_sets) - 1, 0, -1):
                    issue_sets[i - 1] |= issue_sets[i]
                s["holders"] = issue_sets
                cums = [int(t["_cum"]) for t in steps]
                s["cum_override"] = cums
                # 19년 보정 사다리 단조 검증(상위 ⊂ 하위)
                for i in range(1, len(cums)):
                    if cums[i] > cums[i - 1]:
                        raise BadgeBuildError(f"[{sid}] frozen 보정 사다리 비단조: {cums}")
            else:
                holders = s["holders"]
                for i in range(1, len(holders)):
                    if not holders[i] <= holders[i - 1]:
                        extra = len(holders[i] - holders[i - 1])
                        raise BadgeBuildError(f"[{sid}] 사다리 부분집합 위반: {tokens[i]['step']} 에 상위 보유자 {extra}명 누락")
            # 등급 밴드·연속 동일 등급·0명 검사
            tiers = [t["tier"] for t in tokens]
            for a, b in zip(tiers, tiers[1:]):
                if a == b:
                    raise BadgeBuildError(f"[{sid}] 사다리 내 동일 등급 연속 배치: {a}")
            cums = s.get("cum_override") or [len(h) for h in s["holders"]]
            for t, cum in zip(tokens, cums):
                if cum <= 0:
                    raise BadgeBuildError(f"[{sid}/{t['step']}] 기준 충족 0명 — 발급 금지 토큰")
                pct = cum / N * 100.0
                band = TIER_BANDS[t["tier"]]
                if pct > band + 1e-9:
                    raise BadgeBuildError(f"[{sid}/{t['step']}] {t['tier']} 밴드 {band}% 초과: {pct:.2f}%")
                if not s["frozen"]:
                    expect = _tier_for_pct(pct)
                    if expect != t["tier"]:
                        raise BadgeBuildError(f"[{sid}/{t['step']}] 실측 등급 {expect} ≠ 설계 {t['tier']} ({pct:.2f}%)")
            # best step (계열당 최고 등급 1개)
            best: dict[str, int] = {}
            for i, hs in enumerate(s["holders"]):
                for p in hs:
                    best[p] = i  # 상위 i 가 나중에 덮어씀(사다리 단조)
            s["best"] = best

    # ── 시즌 업적 (F 16계열, completedMax 까지) ─────────────────────────────
    def _build_seasonal(self) -> None:
        """(선수, 시즌, 리그, 계열) 1건 — 그 시즌·리그에서 달성한 최고 단계. 2011 토요 제외."""
        base = self.base
        brs = self._brow_stats_cache
        prs = self._prow_stats_cache
        # 계열별 단계 판정(시즌 업적 16계열)
        specs_b: list[tuple[str, list[tuple[int, str, Callable[[dict[str, Any]], bool]]], Callable[[dict[str, Any]], float | None]]] = [
            ("s_avg", [(0, "정예", lambda s: s["qual"] and s["d"]["ab"] > 0 and s["avg"] >= 0.600),
                       (1, "전설", lambda s: s["qual"] and s["d"]["ab"] > 0 and s["avg"] >= 0.700)], lambda s: _round(s["avg"], 3)),
            ("s_ops", [(0, "전설", lambda s: s["qual"] and s["ops"] >= 1.800),
                       (1, "신화", lambda s: s["qual"] and s["ops"] >= 2.000)], lambda s: _round(s["ops"], 3)),
            ("s_hr", [(0, "전설", lambda s: s["d"]["hr"] >= 5), (1, "신화", lambda s: s["d"]["hr"] >= 8)], lambda s: int(s["d"]["hr"])),
            ("s_h", [(0, "정예", lambda s: s["d"]["h"] >= 35), (1, "전설", lambda s: s["d"]["h"] >= 45)], lambda s: int(s["d"]["h"])),
            ("s_rbi", [(0, "전설", lambda s: s["d"]["rbi"] >= 35), (1, "신화", lambda s: s["d"]["rbi"] >= 50)], lambda s: int(s["d"]["rbi"])),
            ("s_sb", [(0, "정예", lambda s: s["d"]["sb"] >= 30), (1, "신화", lambda s: s["d"]["sb"] >= 50)], lambda s: int(s["d"]["sb"])),
            ("s_d2", [(0, "전설", lambda s: s["d"]["d2"] >= 10)], lambda s: int(s["d"]["d2"])),
            ("s_bb", [(0, "전설", lambda s: s["d"]["bb"] >= 20)], lambda s: int(s["d"]["bb"])),
            ("s_noso", [(0, "정예", lambda s: s["qual"] and s["d"]["so"] == 0)], lambda s: int(s["d"]["pa"])),
            ("s_otf", [(0, "전설", lambda s: s["d"]["hr_otf"] >= 2)], lambda s: int(s["d"]["hr_otf"])),
        ]
        specs_p: list[tuple[str, list[tuple[int, str, Callable[[dict[str, Any]], bool]]], Callable[[dict[str, Any]], float | None]]] = [
            ("s_era", [(0, "신화", lambda s: s["qual"] and s["era7"] is not None and s["era7"] <= 3.00)], lambda s: _round(s["era7"], 2)),
            ("s_w", [(0, "전설", lambda s: s["d"]["w"] >= 10)], lambda s: int(s["d"]["w"])),
            ("s_so", [(0, "전설", lambda s: s["d"]["so"] >= 60), (1, "신화", lambda s: s["d"]["so"] >= 100)], lambda s: int(s["d"]["so"])),
            ("s_inn", [(0, "전설", lambda s: s["d"]["outs"] >= 180), (1, "신화", lambda s: s["d"]["outs"] >= 240)], lambda s: int(s["d"]["outs"])),
            ("s_k9", [(0, "전설", lambda s: s["d"]["outs"] >= SEASON_K9_MIN_OUTS and s["k9"] >= 12.0)], lambda s: _round(s["k9"], 2)),
            ("s_sv", [(0, "신화", lambda s: s["d"]["sv"] >= 3)], lambda s: int(s["d"]["sv"])),
        ]
        group_league: dict[tuple[str, int, str], str] = {}
        for (pid, y, lg) in brs:
            if base.group_fam.get((y, lg)) in ("북원", "영서"):
                group_league[(pid, y, lg)] = lg
        records: list[tuple[str, int, str, str, int, float]] = []
        for key, s in brs.items():
            pid, y, lg = key
            if base.group_fam.get((y, lg)) not in ("북원", "영서"):
                continue
            for sid, steps, valfn in specs_b:
                best = None
                for idx, _tier, ok in steps:
                    if ok(s):
                        best = idx
                if best is not None:
                    v = valfn(s)
                    records.append((pid, y, lg, sid, best, float(v if v is not None else 0)))
        for key, s in prs.items():
            pid, y, lg = key
            if base.group_fam.get((y, lg)) not in ("북원", "영서"):
                continue
            for sid, steps, valfn in specs_p:
                best = None
                for idx, _tier, ok in steps:
                    if ok(s):
                        best = idx
                if best is not None:
                    v = valfn(s)
                    records.append((pid, y, lg, sid, best, float(v if v is not None else 0)))
        records.sort(key=lambda r: (r[0], r[1], r[2], r[3]))
        self.seasonal_records = records
        self.seasonal_by_pid: dict[str, list[list[Any]]] = defaultdict(list)
        for pid, y, lg, sid, idx, v in records:
            self.seasonal_by_pid[pid].append([y, lg, sid, idx, v])

    # ── 토큰·선수·카탈로그 ─────────────────────────────────────────────────
    def _build_players_and_catalog(self) -> None:
        self._eval_series()
        N = self.total_players
        catalog: list[dict[str, Any]] = []
        tokens_flat: list[dict[str, Any]] = []
        token_index: dict[str, int] = {}
        for s in self._series:
            sid = s["id"]
            cums = s.get("cum_override") or [len(h) for h in s["holders"]]
            best = s["best"]
            actual_counts = [0] * len(s["tokens"])
            for _p, bi in best.items():
                actual_counts[bi] += 1
            s["actual_counts"] = actual_counts
            s["cums"] = cums
            for i, t in enumerate(s["tokens"]):
                tid = f"{sid}_{i}"
                token_index[tid] = len(catalog)
                cum = int(cums[i])
                pct = round(cum / N * 100.0, 2)
                cat_entry = {
                    "id": tid,
                    "seriesId": sid,
                    "series": s["name"],
                    "section": s["section"],
                    "step": t["step"],
                    "label": self._token_label(sid, s["name"], t["step"]),
                    "tier": t["tier"],
                    "cat": s["section"],
                    "desc": self._token_desc(sid, s["name"], t["step"]),
                    "vt": "{v}",
                    "cumCount": cum,
                    "cumPct": pct,
                    "actualCount": int(actual_counts[i]),
                    "frozen": bool(s["frozen"]),
                }
                catalog.append(cat_entry)
                tokens_flat.append(
                    {
                        "seriesId": sid,
                        "step": t["step"],
                        "threshold": t["threshold"],
                        "tier": t["tier"],
                        "cumCount": cum,
                        "cumPct": pct,
                        "actualCount": int(actual_counts[i]),
                        "frozen": bool(s["frozen"]),
                    }
                )

        # 선수별 토큰 — 계열당 최고 등급 1개, 등급 높은 순 → 카탈로그 순
        players: dict[str, list[list[Any]]] = {}
        for pid in sorted(self.pids):
            rows: list[tuple[int, int, str, Any]] = []
            for si, s in enumerate(self._series):
                bi = s["best"].get(pid)
                if bi is None:
                    continue
                token = s["tokens"][bi]
                tid = f"{s['id']}_{bi}"
                v = s["metric"](pid)
                if v is None:
                    v = 0
                if isinstance(v, float):
                    v = _round(v, 3)
                rows.append((TIER_RANK[token["tier"]], si, tid, v))
            if not rows:
                continue
            rows.sort(key=lambda x: (-x[0], x[1]))
            players[pid] = [[tid, v] for _r, _si, tid, v in rows]

        self.catalog = catalog
        self.tokens_flat = tokens_flat
        self.token_index = token_index
        self.players_out = players
        self.seasonal_catalog = [
            {
                "id": f"{s['id']}_{i}",
                "seriesId": s["id"],
                "series": s["name"],
                "step": t["step"],
                "tier": t["tier"],
                "threshold": t["threshold"],
            }
            for s in self._series
            if s["section"] == "season" and not s["frozen"]
            for i, t in enumerate(s["tokens"])
        ]

    @staticmethod
    def _token_label(sid: str, series: str, step: str) -> str:
        if sid in ("hits", "hr"):
            return f"통산 {step}"
        return f"{series} {step}"

    @staticmethod
    def _token_desc(sid: str, series: str, step: str) -> str:
        if sid in ("hits", "hr"):
            base = f"통산 {step}"
        else:
            base = f"{series} {step}"
        if step.endswith("+"):
            return base[:-1] + " 이상"
        if step.endswith("이하"):
            return f"{series} {step}"
        return base

    # ── 히어로 대표 Top 3 (권위 우선 · 유쾌 3토큰 영구 제외) ────────────────
    def hero_ranked(self, pid: str) -> list[dict[str, Any]]:
        cat_by_id = {c["id"]: c for c in self.catalog}
        by_series: dict[str, dict[str, Any]] = {}
        for tid, _v in self.players_out.get(pid, []):
            c = cat_by_id[tid]
            by_series[c["seriesId"]] = c
        entries: list[tuple[int, float, int, dict[str, Any]]] = []
        auth = self.authority.get(pid) or {}
        order = 0
        if auth.get("hof"):
            entries.append((0, 0.0, order, {"kind": "authority", "label": "명예의 전당", "series": None, "tier": "권위", "sec": None}))
            order += 1
            for h in auth["hof"]:
                pos = "타자" if h["side"] == "bat" else "투수"
                entries.append((0, 0.0, order, {"kind": "authority", "label": f"명예의 전당({pos} {h['rank']}위)", "series": None, "tier": "권위", "sec": None}))
                order += 1
        if auth.get("tripleCrown"):
            entries.append((0, 0.0, order, {"kind": "authority", "label": "트리플크라운", "series": None, "tier": "신화", "sec": None}))
            order += 1
        if int(auth.get("gg") or 0) >= GG_MULTI_MIN:
            entries.append((0, 0.0, order, {"kind": "authority", "label": f"골든글러브 {auth['gg']}회", "series": None, "tier": "권위", "sec": None}))
            order += 1
        # 명예의 전당 라벨은 대표 1개("명예의 전당")로 합친다 — 측면/순위는 authority 에서 읽는다
        entries = [e for e in entries if not (e[3]["label"].startswith("명예의 전당("))]
        entries.sort(key=lambda e: e[2])
        for si, s in enumerate(self._series):
            sid = s["id"]
            if sid in HERO_EXCLUDED_SERIES:
                continue
            c = by_series.get(sid)
            if not c:
                continue
            tier_rank = TIER_RANK[c["tier"]]
            if s["section"] in ("bat", "pit", "two", "post", "iron"):
                if c["tier"] in ("신화", "전설"):
                    group = 1
                else:
                    group = 3
            else:  # season / streak / game
                group = 2
            entries.append((group, float(c["cumPct"]), si, {
                "kind": "badge", "label": c["step"], "series": c["series"], "tier": c["tier"],
                "sec": c["section"], "tokenId": c["id"], "_tierRank": tier_rank,
            }))
        entries.sort(key=lambda e: (e[0], -(e[3].get("_tierRank", 99)), e[1], e[2]))
        out = []
        for _g, _pct, _si, d in entries:
            d = dict(d)
            d.pop("_tierRank", None)
            out.append(d)
        return out

    def hero_top3(self, pid: str) -> list[dict[str, Any]]:
        return [
            {"kind": d["kind"], "label": d["label"], "series": d["series"], "tier": d["tier"]}
            for d in self.hero_ranked(pid)[:3]
        ]

    # ── payload 조립 ───────────────────────────────────────────────────────
    def build(self) -> tuple[dict[str, Any], dict[str, Any]]:
        now = datetime.now(KST).isoformat(timespec="seconds")
        cfg = self.rules
        cat_by_sid = defaultdict(int)
        for c in self.catalog:
            cat_by_sid[c["seriesId"]] = max(cat_by_sid[c["seriesId"]], 1)
        badges = 0
        tokens_awarded = 0
        tier_holder_sets: dict[str, set[str]] = defaultdict(set)
        tier_by_token: dict[str, str] = {c["id"]: c["tier"] for c in self.catalog}
        for pid, rows in self.players_out.items():
            badges += 1
            tokens_awarded += len(rows)
            for tid, _v in rows:
                tier_holder_sets[tier_by_token[tid]].add(pid)
        seasonal_players = len({r[0] for r in self.seasonal_records})
        title_players = len(self.titles_by_pid)
        meta = {
            "version": VERSION,
            "generatedAt": now,
            "generatedBy": "scripts/build_badges_v2_1.py",
            "titleRulesVersion": cfg.get("version"),
            "badgeRulesVersion": BADGE_RULES_VERSION,
            "seasons": {"current": self.current_season, "completedMax": self.completed_max, "live": self.live},
            "totalPlayers": self.total_players,
            "tierBands": dict(TIER_BANDS),
            "tierPrefix": dict(TIER_PREFIX),
            "hero": {
                "priority": list(HERO_PRIORITY),
                "excludedSeries": list(HERO_EXCLUDED_SERIES),
                "authority": {"hof": "명예의 전당 헌액(타자/투수 순위)", "ggMultiMin": GG_MULTI_MIN, "tripleCrown": True},
            },
            "oneGameNotice": cfg.get("oneGameNotice"),
            "tierOrder": list(TIER_ORDER),
            "sections": list(SECTION_ORDER),
            "counts": {
                "series": len(self._series),
                "tokens": len(self.catalog),
                "badgeHolders": badges,
                "tokensAwarded": tokens_awarded,
                "seasonalRecords": len(self.seasonal_records),
                "seasonalPlayers": seasonal_players,
                "titles": len(self.title_records),
                "titleHolders": title_players,
                "authorityPlayers": len(self.authority),
            },
            "catalog": self.catalog,
            "seasonalCatalog": self.seasonal_catalog,
            "gameCalibration": {
                "source": GAME_CALIBRATION_SOURCE,
                "frozenAt": GAME_CALIBRATION_FROZEN_AT,
                "tokenCount": sum(len(v) for v in GAME_CALIBRATION_COUNTS.values()),
                "tokens": [f"{sid}_{i}" for sid, cums in GAME_CALIBRATION_COUNTS.items() for i in range(len(cums))],
            },
        }
        # ── 경량 인코딩(원본 ≤200KB · gzip ≤40KB) ──
        import hashlib as _hashlib

        order_hash = _hashlib.sha256("|".join(self.pids).encode("utf-8")).hexdigest()

        def mi(pid: str) -> str:
            return str(self.pid_to_meta_index[pid])

        players_idx: dict[str, list[list[Any]]] = {}
        cat_idx = self.token_index
        for pid in sorted(self.players_out, key=lambda p: self.pid_to_meta_index.get(p, 10**9)):
            players_idx[mi(pid)] = [[cat_idx[tid], v] for tid, v in self.players_out[pid]]

        # 시즌 업적: [연도, 리그 인덱스(meta.leagueNames), seasonalTokenIdx(meta.seasonalCatalog), 값]
        seasonal_token_index = {
            (e["seriesId"], int(e["id"].rsplit("_", 1)[1])): i for i, e in enumerate(self.seasonal_catalog)
        }
        league_names = sorted({r[2] for r in self.seasonal_records})
        league_idx = {nm: i for i, nm in enumerate(league_names)}
        seasonal_idx: dict[str, list[list[Any]]] = {}
        for pid in sorted(self.seasonal_by_pid, key=lambda p: self.pid_to_meta_index.get(p, 10**9)):
            rows = []
            for y, lg, sid, step_idx, v in self.seasonal_by_pid[pid]:
                rows.append([int(y), league_idx[lg], seasonal_token_index[(sid, int(step_idx))], v])
            seasonal_idx[mi(pid)] = rows

        titles_idx: dict[str, list[list[Any]]] = {}
        for pid in sorted(self.titles_by_pid, key=lambda p: self.pid_to_meta_index.get(p, 10**9)):
            titles_idx[mi(pid)] = [[int(t["year"]), t["league"], t["category"]] for t in self.titles_by_pid[pid]]

        authority_idx: dict[str, dict[str, Any]] = {}
        for pid in sorted(self.authority, key=lambda p: self.pid_to_meta_index.get(p, 10**9)):
            a = self.authority[pid]
            authority_idx[mi(pid)] = {
                "hof": [{"side": h["side"], "rank": h["rank"]} for h in a["hof"]],
                "gg": a["gg"],
                "tripleCrown": a["tripleCrown"],
            }

        meta["titleCatalog"] = [
            {"id": c["id"], "label": c["label"], "side": c["side"], "rate": bool(c.get("rate")), "direction": c.get("direction")}
            for c in (cfg.get("categories") or [])
        ]
        meta["leagueNames"] = league_names
        meta["playerIndex"] = {
            "source": "public/data/games/players_meta.json 객체 키 순서 (0-based)",
            "count": self.total_players,
            "orderHash": order_hash,
        }
        meta["encoding"] = {
            "players": "{ metaPlayerIdx: [[tokenIdx, value], ...] } — tokenIdx = meta.catalog 인덱스 · 계열당 최고 등급 1개 · 등급 높은 순",
            "seasonal": "{ metaPlayerIdx: [[year, leagueIdx, seasonalTokenIdx, value], ...] } — leagueIdx=meta.leagueNames · seasonalTokenIdx=meta.seasonalCatalog · 1,573건",
            "titles": "{ metaPlayerIdx: [[year, league(북원|영서), category], ...] } — category=meta.titleCatalog · SSOT 15부문 · 542건",
            "authority": "{ metaPlayerIdx: { hof: [{side: bat|pit, rank}], gg, tripleCrown } }",
        }

        payload = {
            "meta": meta,
            "players": players_idx,
            "seasonal": seasonal_idx,
            "titles": titles_idx,
            "authority": authority_idx,
        }
        thresholds = {
            "version": 1,
            "generatedAt": now,
            "generatedBy": "scripts/build_badges_v2_1.py",
            "rulesVersion": cfg.get("version"),
            "totalPlayers": self.total_players,
            "tierBands": dict(TIER_BANDS),
            "seriesCount": len(self._series),
            "tokenCount": len(self.tokens_flat),
            "calibration": {
                "note": "한 경기 19토큰(9계열)은 19시즌(2008~2026) 실측 보정값 동결(frozen:true) — 등급·문턱 재계산 금지, 2026+ boxscores 는 발급자만 계산",
                "source": GAME_CALIBRATION_SOURCE,
                "frozenAt": GAME_CALIBRATION_FROZEN_AT,
            },
            "tokens": [
                {"seriesId": t["seriesId"], **{k: v for k, v in t.items() if k != "seriesId"}}
                for t in self.tokens_flat
            ],
        }
        return payload, thresholds


# ── 파일 쓰기/검사 ──────────────────────────────────────────────────────────
def _read_paths(builder: BadgeBuilder) -> tuple[Any, Any]:
    payload = _read_json(builder.out_path) if builder.out_path.exists() else None
    thresholds = _read_json(builder.thresholds_path) if builder.thresholds_path.exists() else None
    return payload, thresholds


def _strip_generated(doc: Any) -> Any:
    if not isinstance(doc, dict):
        return doc
    out = json.loads(json.dumps(doc, ensure_ascii=False))
    if isinstance(out.get("meta"), dict):
        out["meta"].pop("generatedAt", None)
    out.pop("generatedAt", None)
    return out


def _diff_summary(a: Any, b: Any) -> str:
    """간단한 최상위 차이 요약 — check 실패 메시지용."""
    if not isinstance(a, dict) or not isinstance(b, dict):
        return f"type {type(a).__name__} vs {type(b).__name__}"
    diffs: list[str] = []
    for k in sorted(set(a) | set(b)):
        if a.get(k) == b.get(k):
            continue
        av, bv = a.get(k), b.get(k)
        if isinstance(av, dict) and isinstance(bv, dict):
            ks = [x for x in sorted(set(av) | set(bv)) if av.get(x) != bv.get(x)]
            diffs.append(f"{k}: {len(ks)} keys differ (e.g. {ks[:3]})")
        elif isinstance(av, list) and isinstance(bv, list):
            diffs.append(f"{k}: list len {len(av)} vs {len(bv)}")
        else:
            diffs.append(f"{k}: {type(av).__name__} vs {type(bv).__name__}")
    return "; ".join(diffs[:6]) or "no top-level diff"


def _atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WONJU.GG 배지·칭호·시즌 업적 V2.1 빌더")
    parser.add_argument("--check", action="store_true", help="파일 수정 없이 실측 일치 검증 (exit 0/1)")
    parser.add_argument("--force", action="store_true", help="보유자 10%% 이상 급감 가드 무시하고 강제 갱신")
    parser.add_argument("--quiet", action="store_true", help="요약 출력 생략")
    args = parser.parse_args(argv)

    try:
        builder = BadgeBuilder(quiet=args.quiet)
        payload, thresholds = builder.build()
    except BadgeBuildError as exc:
        print(f"❌ V2.1 배지 빌드 중단: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001 - Fail-Closed
        print(f"❌ V2.1 배지 빌드 중단(예상치 못한 오류): {exc}", file=sys.stderr)
        return 1

    meta = payload["meta"]
    counts = meta["counts"]

    if args.check:
        old_payload, old_thresholds = _read_paths(builder)
        if old_payload is None:
            print("❌ --check: player_badges_v2_1.json 이 없습니다 — 먼저 빌드하세요", file=sys.stderr)
            return 1
        if old_thresholds is None:
            print("❌ --check: badge-v2.1-thresholds.json 이 없습니다 — 먼저 빌드하세요", file=sys.stderr)
            return 1
        if _strip_generated(old_payload) != _strip_generated(payload):
            print(f"❌ --check: player_badges_v2_1.json 실측 불일치 — {_diff_summary(_strip_generated(old_payload), _strip_generated(payload))}", file=sys.stderr)
            return 1
        if _strip_generated(old_thresholds) != _strip_generated(thresholds):
            print(f"❌ --check: badge-v2.1-thresholds.json 실측 불일치 — {_diff_summary(_strip_generated(old_thresholds), _strip_generated(thresholds))}", file=sys.stderr)
            return 1
        if int(counts["tokens"]) != 141 or int(counts["series"]) != 69:
            print(f"❌ --check: 계열·토큰 수 위반 — {counts['series']}계열 · {counts['tokens']}토큰 (69·141 필요)", file=sys.stderr)
            return 1
        print(
            f"PASS ✅ build_badges_v2_1 --check — {counts['series']}계열 · {counts['tokens']}토큰 · "
            f"보유자 {counts['badgeHolders']}명 · 수여 {counts['tokensAwarded']}개 · "
            f"시즌 업적 {counts['seasonalRecords']}건/{counts['seasonalPlayers']}명 · "
            f"타이틀 {counts['titles']}건/{counts['titleHolders']}명 · "
            f"시즌 {meta['seasons']['current']}/{meta['seasons']['completedMax']} live={meta['seasons']['live']}"
        )
        return 0

    # Fail-Closed: 보유자 수가 직전 빌드 대비 10% 이상 급감하면(≠ --force) 기존 파일 보존
    old_payload, _old_thresholds = _read_paths(builder)
    if isinstance(old_payload, dict) and not args.force:
        old_players = old_payload.get("players")
        if isinstance(old_players, dict) and len(old_players) > 0:
            old_n = len(old_players)
            new_n = len(builder.players_out)
            if new_n < old_n * 0.9:
                print(
                    f"❌ 보유자 수 급감 — 직전 {old_n}명 → 이번 {new_n}명 (90% 미만). 기존 파일을 유지합니다(--force 로 강제).",
                    file=sys.stderr,
                )
                return 1

    payload_text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    thresholds_text = json.dumps(thresholds, ensure_ascii=False, separators=(",", ":"), allow_nan=False)

    wrote: list[str] = []
    if isinstance(old_payload, dict) and _strip_generated(old_payload) == _strip_generated(payload):
        if not args.quiet:
            print(f"[noop] player_badges_v2_1.json 변경 없음 — 보유자 {counts['badgeHolders']}명")
    else:
        _atomic_write(builder.out_path, payload_text)
        wrote.append("player_badges_v2_1.json")
    if isinstance(_old_thresholds, dict) and _strip_generated(_old_thresholds) == _strip_generated(thresholds):
        if not args.quiet:
            print("[noop] badge-v2.1-thresholds.json 변경 없음")
    else:
        _atomic_write(builder.thresholds_path, thresholds_text)
        wrote.append("badge-v2.1-thresholds.json")

    if not args.quiet:
        raw_kb = builder.out_path.stat().st_size / 1024 if builder.out_path.exists() else 0
        print(
            f"✅ {counts['series']}계열 · {counts['tokens']}토큰 · 보유자 {counts['badgeHolders']}명({counts['badgeHolders'] / max(1, builder.total_players) * 100:.2f}%) · "
            f"수여 {counts['tokensAwarded']}개 · 시즌 업적 {counts['seasonalRecords']}건/{counts['seasonalPlayers']}명 · "
            f"타이틀 {counts['titles']}건/{counts['titleHolders']}명 · 원본 {raw_kb:.1f}KB"
        )
        if wrote:
            print(f"  wrote: {', '.join(wrote)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
