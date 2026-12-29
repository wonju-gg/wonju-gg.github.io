#!/usr/bin/env python3
"""WONJU.GG 2027+ 월간 MVP 자동 집계 빌더.

`public/data/games/monthly_mvp.json` (lazy 로드, 경량)을 만든다.
**2027 시즌(3월 개막)부터**를 대상으로 하며, 그 이전 시즌(2026 이하)은 절대 채우지 않는다.
아직 2027 데이터가 없으면 `months: []` 대기 상태로 깔끔하게 저장한다.

입력
  · `data/out/games/games_{YYYY}.json`      — 경기 일정·리그·날짜 (몰수/기권 경기·2010 시즌 제외)
  · `data/out/games/game_bat_{YYYY}.json`   — 경기별 타자 박스스코어 행
  · `data/out/games/game_pit_{YYYY}.json`   — 경기별 투수 박스스코어 행

규칙 (2027 시즌부터 매월 자동 선정)
  · 리그: 북원리그(2부) / 영서리그(3부) 분리 — 각 월(`YYYY-MM`)마다 리그별
    타자 MVP 1명 + 투수 MVP 1명 (총 4명).
  · 최소 표본 — 해당 월·해당 리그 **평균 팀 경기 수(`avgTeamGames`)** 기반 유동 공식:
      - `avgTeamGames` = 그 달 그 리그에서 1경기 이상 치른 팀들의 평균 경기 수 (정규·몰수 제외)
      - 타자 최소 타석 = `max(3, round(avgTeamGames × 2.5))`   (1G→3, 2G→5, 3G→8, 4G→10)
        지표 OPS (높을수록 우수), 동률 시 안타 → 타수
      - 투수 최소 아웃 = `max(6, round(avgTeamGames × 1.5) × 3)` (1G→2.0IP, 2G→3.0IP, 3G→5.0IP, 4G→6.0IP)
        지표 7이닝 환산 ERA (`자책점 × 21 ÷ 아웃`), 낮을수록 우수, 동률 시 탈삼진 → 아웃
      - 반올림은 모두 0.5 올림(`int(x + 0.5)`).
  · 각 월/리그 객체에 그 달 실제 적용한 `avgTeamGames` · `minPa` · `minOuts` 를 기록한다.
  · OPS 계산식은 시즌 타이틀(`build_gym_leaders.py`)과 동일:
      OBP = (안타 + 볼넷 + 사구) / (타수 + 볼넷 + 사구 + 희생플라이)
      SLG = 루타 / 타수,  루타 = 단타 + 2×2루타 + 3×3루타 + 4×홈런
      OPS = OBP + SLG
  · 몰수/기권 경기(`core.loader.is_forfeit_game`)와 제외 시즌(2010)은 자동으로 빠진다.
  · 선수 집계: 같은 월·리그의 경기 행을 합산하고, 소속팀/이름은 출전이 가장 많은 행 기준.

Usage
  python3 scripts/build_monthly_mvp.py                    # 실제 저장 (2027 이상 시즌만 — 지금은 months: [])
  python3 scripts/build_monthly_mvp.py --dry-run          # 파일 저장 없이 결과만 출력
  python3 scripts/build_monthly_mvp.py --test-season 2026 # 2026 임시 테스트(메모리 내, 절대 저장 안 함)
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import (  # noqa: E402
    DATA,
    OUT_GAMES,
    is_excluded_season,
    is_forfeit_game,
    is_regular_league_game,
)

OUT_PATH = DATA / "games" / "monthly_mvp.json"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"
KST = timezone(timedelta(hours=9))

#: 월간 MVP 대상 최소 시즌 — 2027년 3월 개막부터 (2026 이하 과거 데이터로 채우지 않는다)
MIN_SEASON = 2027

#: 최소 표본 유동 공식 상수 — 해당 월·리그 평균 팀 경기 수(avgTeamGames) 기준
BATTER_PA_MULTIPLIER = 2.5
BATTER_MIN_PA_FLOOR = 3
PITCHER_INNINGS_MULTIPLIER = 1.5
PITCHER_MIN_OUTS_FLOOR = 6  # 2.0이닝
ERA_INNINGS = 7
ERA_OUTS = ERA_INNINGS * 3  # 21아웃 = 7이닝

#: 리그 정의: (id, 이름, 라벨, 계열 매칭 키)
LEAGUES: tuple[tuple[str, str, str, str], ...] = (
    ("bukwon", "북원", "북원리그", "북원"),
    ("yeongseo", "영서", "영서리그", "영서"),
)

CRITERIA_LINES: tuple[str, ...] = (
    "타자 · 월 평균 팀 경기×2.5타석+ (최소 3타석) OPS 1위",
    "투수 · 월 평균 팀 경기×1.5이닝+ (최소 2이닝) ERA(7이닝) 1위",
)

#: UI 선정 기준 2줄 카드용 — 제목(지표) + 공식 설명
CRITERIA_RULES: tuple[dict[str, str], ...] = (
    {"playerType": "BATTER", "title": "타자 · OPS 1위", "detail": "월 평균 팀 경기×2.5타석+ (최소 3타석)"},
    {"playerType": "PITCHER", "title": "투수 · ERA(7이닝) 1위", "detail": "월 평균 팀 경기×1.5이닝+ (최소 2이닝)"},
)

#: 공식 예시 (문서·UI 안내용) — avgTeamGames → (minPa, minOuts)
CRITERIA_EXAMPLES: tuple[dict[str, int], ...] = (
    {"avgTeamGames": 1, "minPa": 3, "minOuts": 6},
    {"avgTeamGames": 2, "minPa": 5, "minOuts": 9},
    {"avgTeamGames": 3, "minPa": 8, "minOuts": 15},
    {"avgTeamGames": 4, "minPa": 10, "minOuts": 18},
)

SEASON_FILE_RE = re.compile(r"^games_(\d{4})\.json$")


#: 판정 키워드/함수는 core.loader SSOT(is_regular_league_game · CUP_KEYWORDS)를 사용한다.


def _round_half_up(x: float) -> int:
    """직관적 반올림 — 0.5 올림 (Python 기본 banker's rounding 과 다름).

    2.4999999999999996 같은 부동소수 오차가 2.5 미만으로 떨어져 2가 되지 않도록 +1e-12 보정.
    """
    return int(x + 0.5 + 1e-12)


def _round_half_up_2(x: float) -> float:
    """소수 둘째 자리까지 0.5 올림 — 저장·표시용 avgTeamGames."""
    return int(x * 100 + 0.5 + 1e-12) / 100


def batter_min_pa(avg_team_games: float) -> int:
    """타자 최소 타석 = max(3, round(avgTeamGames × 2.5))."""
    return max(BATTER_MIN_PA_FLOOR, _round_half_up(avg_team_games * BATTER_PA_MULTIPLIER))


def pitcher_min_outs(avg_team_games: float) -> int:
    """투수 최소 아웃 = max(6, round(avgTeamGames × 1.5) × 3)."""
    return max(
        PITCHER_MIN_OUTS_FLOOR,
        _round_half_up(avg_team_games * PITCHER_INNINGS_MULTIPLIER) * 3,
    )


def _read_json(path: Path) -> Any:
    with path.open(encoding="utf-8") as fp:
        return json.load(fp)


def _fam(label: Any) -> str:
    """리그명 → 계열(북원/영서). 2015 영서 클래식·챌린저, 2011 북원리그 포함."""
    raw = str(label or "")
    if "북원" in raw:
        return "북원"
    if "영서" in raw or "클래식" in raw or "챌린저" in raw or "챌린지" in raw:
        return "영서"
    return raw


def _round(v: float | None, nd: int = 3) -> float | None:
    if v is None or not math.isfinite(v):
        return None
    return round(v, nd)


def _ip_str(outs: int) -> str:
    """아웃 카운트 → 야구 이닝 표기 (예: 15아웃 = 5.0, 16아웃 = 5.1)."""
    return f"{outs // 3}.{outs % 3}"


def _discover_seasons(min_season: int) -> list[int]:
    """`data/out/games/games_YYYY.json` 중 대상 시즌(>= min_season, 2010 제외)을 찾는다."""
    years: list[int] = []
    if not OUT_GAMES.exists():
        return years
    for fp in sorted(OUT_GAMES.glob("games_*.json")):
        m = SEASON_FILE_RE.match(fp.name)
        if not m:
            continue
        yr = int(m.group(1))
        if yr < min_season or is_excluded_season(yr):
            continue
        years.append(yr)
    return sorted(set(years))


def _load_games(season: int) -> list[dict[str, Any]]:
    """박스스코어 경기 목록 — 제외 시즌(2010)은 빈 리스트, 몰수/기권 경기는 제외."""
    if is_excluded_season(season):
        return []
    path = OUT_GAMES / f"games_{season}.json"
    if not path.exists():
        return []
    rows = _read_json(path)
    if not isinstance(rows, list):
        return []
    return [
        g
        for g in rows
        if isinstance(g, dict)
        and not is_forfeit_game(g)
        and not is_excluded_season(g.get("season"))
        and is_regular_league_game(g)
    ]


def _load_rows(prefix: str, season: int) -> list[dict[str, Any]]:
    path = OUT_GAMES / f"{prefix}_{season}.json"
    if not path.exists():
        return []
    rows = _read_json(path)
    if not isinstance(rows, list):
        return []
    return [r for r in rows if isinstance(r, dict)]


def _month_of(game: dict[str, Any], season: int) -> tuple[int, int] | None:
    """경기 → (연도, 월). `game_date` 우선, 없으면 `month` 사용.

    연도는 반드시 시즌과 일치해야 한다 (다른 해 날짜가 섞였을 때 월간 버킷 오염 방지).
    """
    gd = str(game.get("game_date") or "").strip()
    if len(gd) >= 7 and gd[4] == "-":
        try:
            yr, mo = int(gd[:4]), int(gd[5:7])
            if 1 <= mo <= 12 and yr == season:
                return yr, mo
        except ValueError:
            pass
    mo_raw = game.get("month")
    try:
        mo = int(mo_raw)
    except (TypeError, ValueError):
        return None
    if not 1 <= mo <= 12:
        return None
    return season, mo


def _to_int(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


class MonthlyMvpBuilder:
    """월간 MVP 집계기 — 대상 시즌 목록만 받아 메모리에서 계산한다."""

    def __init__(self, seasons: list[int]) -> None:
        aliases_doc = _read_json(ALIAS_PATH) if ALIAS_PATH.exists() else {}
        self.aliases: dict[str, str] = (aliases_doc or {}).get("aliases") or {}
        self.seasons = [s for s in seasons if not is_excluded_season(s)]

    def rid(self, pid: Any) -> str:
        raw = str(pid or "").strip()
        return self.aliases.get(raw, raw)

    # ── 수집 ──────────────────────────────────────────────────────────────
    def _collect(
        self,
    ) -> tuple[
        dict[tuple[str, str, str], dict[str, Any]],
        dict[tuple[str, str, str], dict[str, Any]],
        dict[tuple[str, str], dict[str, int]],
    ]:
        """(월, 계열, 선수) 단위로 타자·투수 기록을 합산하고, (월, 계열)별 팀 경기 수를 센다."""
        bat: dict[tuple[str, str, str], dict[str, Any]] = {}
        pit: dict[tuple[str, str, str], dict[str, Any]] = {}
        #: (월, 계열) → {club_id: 그 달 그 리그 경기 수}
        team_games: dict[tuple[str, str], dict[str, set[int]]] = defaultdict(lambda: defaultdict(set))

        for season in self.seasons:
            games = _load_games(season)
            if not games:
                continue

            # game_idx → (month_key, 계열, 클럽명 맵)
            game_meta: dict[int, tuple[str, str, dict[str, str]]] = {}
            for g in games:
                # 정규리그 전용 — 포스트시즌/스테이지 경기·컵대회 제외 (core.loader SSOT)
                if not is_regular_league_game(g):
                    continue
                league_label = g.get("league_norm") or g.get("league_label")
                ym = _month_of(g, season)
                if ym is None:
                    continue
                fam = _fam(league_label)
                if fam not in ("북원", "영서"):
                    continue
                gid = _to_int(g.get("game_idx"))
                if gid <= 0:
                    continue
                home_cid = str(g.get("home_club_id") or "").strip()
                away_cid = str(g.get("away_club_id") or "").strip()
                home_nm = str(g.get("home_name") or "").strip()
                away_nm = str(g.get("away_name") or "").strip()
                # 빈 club_id 는 서로 충돌하지 않도록 side 폴백 키를 함께 둔다
                clubs: dict[str, str] = {"side:home": home_nm, "side:away": away_nm}
                if home_cid:
                    clubs[home_cid] = home_nm
                if away_cid:
                    clubs[away_cid] = away_nm
                month_key = f"{ym[0]:04d}-{ym[1]:02d}"
                game_meta[gid] = (month_key, fam, clubs)
                # avgTeamGames: 그 달 그 리그에서 1경기 이상 치른 팀들의 경기 수
                # club_id 가 비면 팀명 키로 대체해 빈 키 하나로 합쳐지지 않게 한다.
                for cid_raw, nm in ((home_cid, home_nm), (away_cid, away_nm)):
                    team_key = cid_raw or f"name:{nm}"
                    if team_key:
                        team_games[(month_key, fam)][team_key].add(gid)

            for r in _load_rows("game_bat", season):
                meta = game_meta.get(_to_int(r.get("game_idx")))
                if meta is None:
                    continue
                month_key, fam, clubs = meta
                pid = self.rid(r.get("player_id"))
                if not pid:
                    continue
                key = (month_key, fam, pid)
                acc = bat.get(key)
                if acc is None:
                    acc = {
                        "playerId": pid,
                        "pa": 0,
                        "ab": 0,
                        "h": 0,
                        "d2": 0,
                        "d3": 0,
                        "hr": 0,
                        "bb": 0,
                        "hbp": 0,
                        "sf": 0,
                        "rbi": 0,
                        "r": 0,
                        "sb": 0,
                        "games": set(),
                        "names": Counter(),
                        "team_names": Counter(),
                    }
                    bat[key] = acc
                acc["pa"] += _to_int(r.get("pa"))
                acc["ab"] += _to_int(r.get("ab"))
                acc["h"] += _to_int(r.get("h"))
                acc["d2"] += _to_int(r.get("d2"))
                acc["d3"] += _to_int(r.get("d3"))
                acc["hr"] += _to_int(r.get("hr"))
                acc["bb"] += _to_int(r.get("bb"))
                acc["hbp"] += _to_int(r.get("hbp"))
                acc["sf"] += _to_int(r.get("sf"))
                acc["rbi"] += _to_int(r.get("rbi"))
                acc["r"] += _to_int(r.get("r"))
                acc["sb"] += _to_int(r.get("sb"))
                acc["games"].add(_to_int(r.get("game_idx")))
                name = str(r.get("name") or "").strip()
                if name:
                    acc["names"][name] += 1
                # 팀명은 경기 메타의 클럽명(club_id → side 폴백)을 합산
                club_id = str(r.get("club_id") or "").strip()
                team_name = clubs.get(club_id, "") if club_id else ""
                if not team_name:
                    team_name = clubs.get(f"side:{r.get('side')}", "")
                if team_name:
                    acc["team_names"][team_name] += 1

            for r in _load_rows("game_pit", season):
                meta = game_meta.get(_to_int(r.get("game_idx")))
                if meta is None:
                    continue
                month_key, fam, clubs = meta
                pid = self.rid(r.get("player_id"))
                if not pid:
                    continue
                key = (month_key, fam, pid)
                acc = pit.get(key)
                if acc is None:
                    acc = {
                        "playerId": pid,
                        "outs": 0,
                        "er": 0,
                        "er_outs": 0,
                        "er_missing": 0,
                        "r": 0,
                        "h": 0,
                        "hr": 0,
                        "bb": 0,
                        "hbp": 0,
                        "so": 0,
                        "bf": 0,
                        "games": set(),
                        "names": Counter(),
                        "team_names": Counter(),
                    }
                    pit[key] = acc
                row_outs = _to_int(r.get("outs"))
                acc["outs"] += row_outs
                # er 가 None 인 등판은 0 으로 치환하지 않는다 — 별도 누적하고 ERA 산출에서 제외한다.
                if r.get("er") is None:
                    acc["er_missing"] += 1
                else:
                    acc["er"] += _to_int(r.get("er"))
                    acc["er_outs"] += row_outs
                acc["r"] += _to_int(r.get("r"))
                acc["h"] += _to_int(r.get("h"))
                acc["hr"] += _to_int(r.get("hr"))
                acc["bb"] += _to_int(r.get("bb"))
                acc["hbp"] += _to_int(r.get("hbp"))
                acc["so"] += _to_int(r.get("so"))
                acc["bf"] += _to_int(r.get("bf"))
                acc["games"].add(_to_int(r.get("game_idx")))
                name = str(r.get("name") or "").strip()
                if name:
                    acc["names"][name] += 1
                club_id = str(r.get("club_id") or "").strip()
                team_name = clubs.get(club_id, "") if club_id else ""
                if not team_name:
                    team_name = clubs.get(f"side:{r.get('side')}", "")
                if team_name:
                    acc["team_names"][team_name] += 1

        return bat, pit, {k: {cid: len(gids) for cid, gids in v.items()} for k, v in team_games.items()}

    @staticmethod
    def _avg_team_games(
        team_games: dict[tuple[str, str], dict[str, int]], month_key: str, fam: str
    ) -> float:
        """해당 월·해당 리그에서 1경기 이상 치른 팀들의 평균 경기 수 (정규·몰수 제외)."""
        counts = [n for n in (team_games.get((month_key, fam)) or {}).values() if n > 0]
        if not counts:
            return 0.0
        return sum(counts) / len(counts)

    # ── 선정 ──────────────────────────────────────────────────────────────
    @staticmethod
    def _top_name(counter: Counter, fallback: str = "") -> str:
        if not counter:
            return fallback
        # 출전이 가장 많은 값, 동률이면 가나다순
        return sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]

    def _batter_metrics(self, acc: dict[str, Any]) -> dict[str, float | int | None]:
        ab, h, d2, d3, hr = acc["ab"], acc["h"], acc["d2"], acc["d3"], acc["hr"]
        bb, hbp, sf = acc["bb"], acc["hbp"], acc["sf"]
        tb = max(0, h - d2 - d3 - hr) + 2 * d2 + 3 * d3 + 4 * hr
        avg = (h / ab) if ab > 0 else None
        slg = (tb / ab) if ab > 0 else None
        obp_den = ab + bb + hbp + sf
        obp = ((h + bb + hbp) / obp_den) if obp_den > 0 else None
        ops = (obp + slg) if (obp is not None and slg is not None) else None
        return {
            "tb": tb,
            "avg": avg,
            "obp": obp,
            "slg": slg,
            "ops": ops,
        }

    def _pick_batter(
        self, month_key: str, fam: str, bat: dict[tuple[str, str, str], dict[str, Any]], min_pa: int
    ) -> dict[str, Any] | None:
        cands: list[tuple[tuple[Any, ...], dict[str, Any], dict[str, float | int | None]]] = []
        for (m_key, m_fam, _pid), acc in bat.items():
            if m_key != month_key or m_fam != fam:
                continue
            if acc["pa"] < min_pa:
                continue
            m = self._batter_metrics(acc)
            if m["ops"] is None or not math.isfinite(float(m["ops"])):
                continue
            name = self._top_name(acc["names"], "이름 미상")
            team = self._top_name(acc["team_names"], "팀 정보 없음")
            # OPS 내림차순 → 안타 → 타수 → 이름·ID (완전 동률 시 결정적 순서)
            sort_key = (-round(float(m["ops"]), 6), -acc["h"], -acc["ab"], name, acc["playerId"])
            cands.append((sort_key, {**acc, "name": name, "team": team}, m))
        if not cands:
            return None
        cands.sort(key=lambda t: t[0])
        _key, acc, m = cands[0]
        ops = float(m["ops"])
        return {
            "playerId": acc["playerId"],
            "name": acc["name"],
            "team": acc["team"],
            "playerType": "BATTER",
            "value": _round(ops, 3),
            "displayValue": f"{ops:.3f}",
            "games": len(acc["games"]),
            "month": month_key,
            "stats": {
                "pa": acc["pa"],
                "ab": acc["ab"],
                "h": acc["h"],
                "d2": acc["d2"],
                "d3": acc["d3"],
                "hr": acc["hr"],
                "bb": acc["bb"],
                "hbp": acc["hbp"],
                "sf": acc["sf"],
                "tb": int(m["tb"]),
                "rbi": acc["rbi"],
                "r": acc["r"],
                "sb": acc["sb"],
                "avg": _round(m["avg"], 3),
                "obp": _round(m["obp"], 3),
                "slg": _round(m["slg"], 3),
                "ops": _round(ops, 3),
            },
        }

    def _pick_pitcher(
        self, month_key: str, fam: str, pit: dict[tuple[str, str, str], dict[str, Any]], min_outs: int
    ) -> dict[str, Any] | None:
        cands: list[tuple[tuple[Any, ...], dict[str, Any], float]] = []
        for (m_key, m_fam, _pid), acc in pit.items():
            if m_key != month_key or m_fam != fam:
                continue
            if acc["outs"] < min_outs:
                continue
            # er 결측 등판이 있으면 0 치환하지 말고 ERA 산출에서 제외한다 (자격 불가).
            if acc.get("er_missing", 0) > 0 or acc.get("er_outs", 0) != acc["outs"] or acc["outs"] <= 0:
                continue
            era7 = acc["er"] * ERA_OUTS / acc["outs"]
            if not math.isfinite(era7):
                continue
            name = self._top_name(acc["names"], "이름 미상")
            team = self._top_name(acc["team_names"], "팀 정보 없음")
            # 7이닝 ERA 오름차순 → 탈삼진 → 아웃 → 이름·ID
            sort_key = (round(era7, 6), -acc["so"], -acc["outs"], name, acc["playerId"])
            cands.append((sort_key, {**acc, "name": name, "team": team}, era7))
        if not cands:
            return None
        cands.sort(key=lambda t: t[0])
        _key, acc, era7 = cands[0]
        return {
            "playerId": acc["playerId"],
            "name": acc["name"],
            "team": acc["team"],
            "playerType": "PITCHER",
            "value": _round(era7, 2),
            "displayValue": f"{era7:.2f}",
            "games": len(acc["games"]),
            "month": month_key,
            "stats": {
                "outs": acc["outs"],
                "ip": _ip_str(acc["outs"]),
                "er": acc["er"],
                "r": acc["r"],
                "h": acc["h"],
                "hr": acc["hr"],
                "bb": acc["bb"],
                "hbp": acc["hbp"],
                "so": acc["so"],
                "bf": acc["bf"],
                "era7": _round(era7, 2),
            },
        }

    # ── 전체 빌드 ──────────────────────────────────────────────────────────
    def build_months(self) -> list[dict[str, Any]]:
        bat, pit, team_games = self._collect()
        month_keys = sorted({k[0] for k in bat} | {k[0] for k in pit})
        months: list[dict[str, Any]] = []
        for month_key in month_keys:
            year_s, mo_s = month_key.split("-", 1)
            year, mo = int(year_s), int(mo_s)
            leagues: dict[str, Any] = {}
            for league_id, name, label, fam in LEAGUES:
                avg_tg = self._avg_team_games(team_games, month_key, fam)
                min_pa = batter_min_pa(avg_tg)
                min_outs = pitcher_min_outs(avg_tg)
                leagues[league_id] = {
                    "id": league_id,
                    "name": name,
                    "label": label,
                    "avgTeamGames": _round_half_up_2(avg_tg),
                    "minPa": min_pa,
                    "minOuts": min_outs,
                    "batter": self._pick_batter(month_key, fam, bat, min_pa),
                    "pitcher": self._pick_pitcher(month_key, fam, pit, min_outs),
                }
            if not any(
                lg["batter"] is not None or lg["pitcher"] is not None for lg in leagues.values()
            ):
                continue
            months.append(
                {
                    "month": month_key,
                    "label": f"{year}년 {mo}월",
                    "year": year,
                    "monthNumber": mo,
                    "leagues": leagues,
                }
            )
        return months

    def build(self) -> dict[str, Any]:
        now = datetime.now(KST).isoformat(timespec="seconds")
        months = self.build_months()
        return {
            "schemaVersion": 1,
            "minSeason": MIN_SEASON,
            "generatedAt": now,
            "generatedBy": "scripts/build_monthly_mvp.py",
            "criteria": {
                "batter": {
                    "playerType": "BATTER",
                    "metric": "OPS",
                    "metricLabel": "OPS",
                    "direction": "desc",
                    "tieBreakers": ["H", "AB"],
                    "minPaFormula": "max(3, round(avgTeamGames * 2.5))",
                    "minPaMultiplier": BATTER_PA_MULTIPLIER,
                    "minPaFloor": BATTER_MIN_PA_FLOOR,
                    "label": CRITERIA_LINES[0],
                },
                "pitcher": {
                    "playerType": "PITCHER",
                    "metric": "ERA7",
                    "metricLabel": "ERA(7이닝)",
                    "eraInnings": ERA_INNINGS,
                    "direction": "asc",
                    "tieBreakers": ["SO", "OUTS"],
                    "minOutsFormula": "max(6, round(avgTeamGames * 1.5) * 3)",
                    "minOutsMultiplier": PITCHER_INNINGS_MULTIPLIER,
                    "minOutsFloor": PITCHER_MIN_OUTS_FLOOR,
                    "label": CRITERIA_LINES[1],
                },
                "leagues": [{"id": lid, "name": name} for lid, name, _label, _fam in LEAGUES],
                "excluded": ["2010 시즌", "몰수/기권 경기"],
                "lines": list(CRITERIA_LINES),
                "rules": [dict(r) for r in CRITERIA_RULES],
                "examples": [dict(e) for e in CRITERIA_EXAMPLES],
                "note": (
                    "avgTeamGames = 해당 월·해당 리그에서 1경기 이상 치른 팀들의 평균 경기 수(정규·몰수 제외) · "
                    "반올림 0.5 올림 · 2027년 3월 개막 후 매월 자동 집계 (2026 이하 시즌 미포함)"
                ),
            },
            "months": months,
        }


def summary_lines(data: dict[str, Any], seasons: list[int]) -> list[str]:
    months = data.get("months") or []
    lines: list[str] = []
    if seasons:
        lines.append(f"대상 시즌: {', '.join(str(s) for s in seasons)}")
    else:
        lines.append(f"대상 시즌 없음 — minSeason {data['minSeason']} (2027년 3월 개막 후 자동 채워짐)")
    lines.append(f"월간 MVP {len(months)}개월")
    for m in months:
        for league_id, _name, _label, _fam in LEAGUES:
            lg = (m.get("leagues") or {}).get(league_id) or {}
            b, p = lg.get("batter"), lg.get("pitcher")
            b_txt = (
                f"{b['name']}({b['team']}) {b['displayValue']} · {b['games']}G {b['stats']['pa']}타석 {b['stats']['h']}안타"
                if b
                else "자격자 없음"
            )
            p_txt = (
                f"{p['name']}({p['team']}) {p['displayValue']} · {p['games']}G {p['stats']['ip']}이닝 {p['stats']['so']}K"
                if p
                else "자격자 없음"
            )
            lines.append(
                f"[{m['label']} · {lg.get('name', league_id)} / 평균 {lg.get('avgTeamGames', 0):.1f}G"
                f" · 타자 {lg.get('minPa', 0)}타석+ · 투수 {_ip_str(int(lg.get('minOuts', 0)))}이닝+] "
                f"타자 MVP: {b_txt} / 투수 MVP: {p_txt}"
            )
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WONJU.GG 2027+ 월간 MVP 자동 집계 빌더")
    parser.add_argument("--dry-run", action="store_true", help="파일을 저장하지 않고 결과만 출력")
    parser.add_argument(
        "--test-season",
        type=int,
        default=None,
        help="메모리 내 로직 검증용 시즌 (예: 2026) — 결과를 파일로 저장하지 않음",
    )
    parser.add_argument("--force", action="store_true", help="기존 months 수가 줄어도 강제로 덮어쓴다")
    args = parser.parse_args(argv)

    test_mode = args.test_season is not None
    if test_mode:
        season = int(args.test_season)
        if is_excluded_season(season):
            print(f"❌ 제외 시즌({season})은 테스트 대상이 아닙니다.", file=sys.stderr)
            return 2
        seasons = [season]
    else:
        seasons = _discover_seasons(MIN_SEASON)

    builder = MonthlyMvpBuilder(seasons)
    data = builder.build()

    for line in summary_lines(data, seasons):
        print(line)

    if test_mode:
        print(f"🧪 --test-season {args.test_season}: 메모리 내 로직 검증 전용 — 파일을 저장하지 않았습니다.")
        return 0
    if args.dry_run:
        print("🧪 --dry-run: 파일을 저장하지 않았습니다.")
        return 0

    out_text = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)

    # 기존 months 보다 줄어드는 재빌드는 중단 (원천 일시 결손으로 과거 월간 MVP 유실 방지) — --force 로 허용
    existing: Any = None
    if OUT_PATH.exists():
        try:
            existing = _read_json(OUT_PATH)
        except Exception:  # noqa: BLE001
            existing = None
    existing_months = existing.get("months") if isinstance(existing, dict) else None
    if isinstance(existing_months, list) and len(data["months"]) < len(existing_months) and not args.force:
        print(
            f"❌ 월간 MVP months 감소 ({len(existing_months)} → {len(data['months'])}) — 기존 파일을 보존하고 중단합니다 "
            "(의도한 재구성이면 --force).",
            file=sys.stderr,
        )
        return 1
    if (
        isinstance(existing, dict)
        and existing.get("months") == data["months"]
        and existing.get("criteria") == data["criteria"]
        and existing.get("minSeason") == data["minSeason"]
    ):
        print(f"[noop] 월간 MVP 변경 없음 — months {len(data['months'])}개 · minSeason {data['minSeason']}")
        return 0

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUT_PATH.with_name(OUT_PATH.name + ".tmp")
    tmp.write_text(out_text, encoding="utf-8")
    os.replace(tmp, OUT_PATH)
    size = OUT_PATH.stat().st_size
    print(
        f"✅ {OUT_PATH.relative_to(ROOT)} ({size / 1024:.1f}KB) — "
        f"minSeason {data['minSeason']} · months {len(data['months'])}개"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
