#!/usr/bin/env python3
"""WONJU.GG 시즌 타이틀(1위·2위 배지) 빌더.

`public/data/games/gym_leaders.json` (lazy 로드, 경량)을 만든다.

규칙
  · 기준 시즌: 공식 시즌표(`public/data/batter_seasons.json` · `pitcher_seasons.json`)에
    실제 기록이 있는 **가장 최신 시즌**(현재 2026 → 2027 데이터가 들어오면 자동으로 2027).
    제외 시즌(현재 없음)과 몰수/기권 경기(공식 시즌표에 미반영)는 자동으로 빠진다.
  · 리그: 북원리그(2부) · 영서리그(3부) 각각 SSOT 15부문(현재 자격자 보유 부문) — config/title-rules.json.
      타자 8 — 타율·안타·홈런(총)·타점·득점·도루·출루율·OPS / 투수 7 — 평균자책·다승·이닝·탈삼진·세이브·WHIP·승률
      `featuredGymLeader: true` 8부문(타율·홈런·타점·도루·OPS / 평균자책·다승·탈삼진)이 히어로 배너용(8×2리그=16).
  · 홈런은 총 홈런(`hr`) 1부문으로 단일화(장외/그라운드 분리 폐기 — V2.1 SSOT).
  · 자격(기존 리그 타이틀 규칙 `build_hall_of_fame.py` 와 동일):
      - 타율 · 출루율 · OPS : 규정타석(`qualification.qualified`) 충족자
      - 평균자책 · WHIP · 승률 : 규정이닝(`qualification.qualified` and `era_eligible`) 충족자
      - 안타 · 홈런 · 타점 · 득점 · 도루 · 이닝 · 탈삼진 · 다승 · 세이브 : 누적 부문 — 기록 보유자 전체(값 > 0)
  · 선수 집계: 같은 시즌·리그에 여러 행이 있으면 합산하고, 소속팀/이름은 출전이 가장 많은 행 기준.
  · 1위 = 1위(동률이면 공동 1위 `coChampions`), 2위 = 1위 다음 순위(엄격히 낮은 첫 값).
  · 2위가 없는 경우(자격자 1명 = 단독 선두 · 전원 동률 = 공동 선두)는 challenger: null 로 카드를 살린다.
  · ERA(asc)는 0.00(무자책)도 정상 포함한다(v < 0 만 제외). desc 지표는 v <= 0 제외.
  · 격차(`gap`) = 1위가 2위보다 앞선 크기(항상 양수), `gapDisplay` 는 사람이 읽는 한글 표기.
  · 위협도(`dangerLevel`): tight(초접전) / close(접전) / safe(선두 유지) — 종목별 절대 격차 기준.
  · 한 줄 히스토리: 직전 시즌 같은 리그·같은 부문 1위와 비교해
      같은 선수가 1위면 "N연속 1위", 바뀌었으면 "전년 1위: ○○",
      비교할 직전 시즌이 없으면 "전년 기록 없음".

Usage
  python3 scripts/build_gym_leaders.py
  python3 scripts/build_gym_leaders.py --quiet
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import DATA  # noqa: E402

OUT_PATH = DATA / "games" / "gym_leaders.json"
HR_BREAKDOWN_PATH = ROOT / "data" / "out" / "games" / "hr_breakdown.json"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"
KST = timezone(timedelta(hours=9))

# ── 타이틀 정의 (SSOT: config/title-rules.json — 15부문) ─────────────────────
TITLE_RULES_PATH = ROOT / "config" / "title-rules.json"
LEAGUES: tuple[tuple[str, str, str, str], ...] = (
    # (id, 이름, 전체 라벨, 리그명 매칭 키)
    ("bukwon", "북원", "북원리그 (2부)", "북원"),
    ("yeongseo", "영서", "영서리그 (3부)", "영서"),
)

#: title-rules.json 부문 id → 시즌 타이틀(왕) 이름
GYM_TITLE_BY_ID: dict[str, str] = {
    "avg": "타율왕", "h": "안타왕", "hr": "홈런왕", "rbi": "타점왕", "r": "득점왕",
    "sb": "도루왕", "obp": "출루율왕", "ops": "OPS왕",
    "era": "방어율왕", "w": "다승왕", "outs": "이닝왕", "so": "탈삼진왕",
    "sv": "세이브왕", "whip": "WHIP왕", "winpct": "승률왕",
}


def build_gym_defs(rules: dict[str, Any]) -> list[dict[str, Any]]:
    """config/title-rules.json 15부문 → 히어로 시즌 타이틀 정의(전량 수록)."""
    out: list[dict[str, Any]] = []
    for c in rules.get("categories") or []:
        cid = str(c.get("id") or "")
        out.append(
            {
                "id": cid,
                "statKey": c.get("statKey"),
                "title": GYM_TITLE_BY_ID.get(cid, f"{c.get('label')}왕"),
                "statLabel": c.get("label"),
                "playerType": c.get("side"),
                "rate": bool(c.get("rate")),
                "direction": c.get("direction") or "desc",
                "icon": c.get("icon") or "",
                "featuredGymLeader": bool(c.get("featuredGymLeader")),
            }
        )
    return out


def _load_title_rules() -> dict[str, Any]:
    return _read_json(TITLE_RULES_PATH)


#: 기본값(모듈 import 시점, 아래 _read_json 정의 뒤에 채운다) — Builder 는 실행 시 config/title-rules.json 을 우선 읽는다.
GYM_DEFS: tuple[dict[str, Any], ...] = ()

#: 종목별 위협도 기준(1위 − 2위 격차, 종목 단위)
DANGER_THRESHOLDS: dict[str, dict[str, float]] = {
    "avg": {"tight": 0.010, "close": 0.030},
    "obp": {"tight": 0.010, "close": 0.030},
    "ops": {"tight": 0.020, "close": 0.060},
    "era7": {"tight": 0.30, "close": 0.80},
    "whip": {"tight": 0.05, "close": 0.15},
    "winPct": {"tight": 0.050, "close": 0.150},
    "hr": {"tight": 1, "close": 2},
    "h": {"tight": 2, "close": 5},
    "rbi": {"tight": 2, "close": 5},
    "r": {"tight": 2, "close": 5},
    "sb": {"tight": 1, "close": 3},
    "outs": {"tight": 3, "close": 9},
    "sv": {"tight": 1, "close": 2},
    "so": {"tight": 3, "close": 8},
    "w": {"tight": 1, "close": 2},
}
DANGER_LABELS = {"tight": "초접전", "close": "접전", "safe": "선두 유지"}

RULES_NOTE = (
    "타율·출루율·OPS는 규정타석, 평균자책·WHIP·승률은 규정이닝·최소등판 충족자 기준 · "
    "안타·홈런·타점·득점·도루·이닝·탈삼진·다승·세이브 누적 부문은 리그 기록 보유자 전체 기준 "
    "(몰수/기권 경기 제외) · 타이틀 15부문은 config/title-rules.json SSOT. "
    "격차 = 1위 기록에서 2위 기록을 뺀 크기(평균자책·WHIP은 2위−1위)."
)


def _read_json(path: Path) -> Any:
    with path.open(encoding="utf-8") as fp:
        return json.load(fp)


#: 모듈 import 시점 기본값 — config/title-rules.json 이 있으면 15부문으로 채운다.
if TITLE_RULES_PATH.exists():
    GYM_DEFS = tuple(build_gym_defs(_load_title_rules()))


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


def _rate_str(v: float) -> str:
    fixed = f"{v:.3f}"
    return fixed[1:] if fixed.startswith("0.") else fixed


def _ip_text(outs_gap: float) -> str:
    n = int(round(outs_gap))
    return f"{n // 3}.{n % 3}"


def _display_value(stat_key: str, v: float) -> str:
    if stat_key in ("avg", "obp", "winPct"):
        return _rate_str(v)
    if stat_key in ("ops",):
        return f"{v:.3f}"
    if stat_key in ("era7", "whip"):
        return f"{v:.2f}"
    if stat_key in ("hr", "h", "sb", "sv"):
        return f"{int(round(v))}개"
    if stat_key in ("rbi", "r"):
        return f"{int(round(v))}점"
    if stat_key == "outs":
        return f"{_ip_text(v)}이닝"
    if stat_key == "so":
        return f"{int(round(v))}K"
    if stat_key == "w":
        return f"{int(round(v))}승"
    return str(v)


def _gap_display(stat_key: str, gap: float) -> str:
    if stat_key in ("avg", "obp", "winPct"):
        return f"{_rate_str(gap)}차"
    if stat_key == "ops":
        return f"{gap:.3f}차"
    if stat_key in ("era7", "whip"):
        return f"{gap:.2f}차"
    if stat_key in ("hr", "h", "sb", "sv"):
        return f"{int(round(gap))}개차"
    if stat_key in ("rbi", "r"):
        return f"{int(round(gap))}점차"
    if stat_key == "outs":
        return f"{_ip_text(gap)}이닝차"
    if stat_key == "so":
        return f"{int(round(gap))}K차"
    if stat_key == "w":
        return f"{int(round(gap))}승차"
    return f"{gap}차"


def _danger_level(stat_key: str, gap: float) -> str:
    th = DANGER_THRESHOLDS.get(stat_key) or {"tight": 0, "close": 0}
    if gap <= float(th["tight"]) + 1e-9:
        return "tight"
    if gap <= float(th["close"]) + 1e-9:
        return "close"
    return "safe"


class Builder:
    def __init__(self, quiet: bool = False) -> None:
        self.quiet = quiet
        aliases_doc = _read_json(ALIAS_PATH) if ALIAS_PATH.exists() else {}
        self.aliases: dict[str, str] = (aliases_doc or {}).get("aliases") or {}
        # 타이틀 SSOT — config/title-rules.json 15부문(부문 구성·자격·방향·featured 플래그)
        rules_path = TITLE_RULES_PATH if TITLE_RULES_PATH.exists() else (ROOT / "config" / "title-rules.json")
        self.title_rules: dict[str, Any] = _read_json(rules_path)
        self.gym_defs: list[dict[str, Any]] = build_gym_defs(self.title_rules)

        raw_b = _read_json(DATA / "batter_seasons.json") or []
        raw_p = _read_json(DATA / "pitcher_seasons.json") or []
        # 홈런은 SSOT 15부문의 총 홈런(hr) 한 부문 — 장외/그라운드 분리 집계는 사용하지 않는다.
        # 2008~2026 19개 시즌 모두 공식 기록을 보유한다(2010 북원리그 포함)
        self.batter_rows = [r for r in raw_b if isinstance(r, dict)]
        self.pitcher_rows = [r for r in raw_p if isinstance(r, dict)]

        years: set[int] = set()
        for r in self.batter_rows + self.pitcher_rows:
            try:
                years.add(int(r.get("season")))
            except (TypeError, ValueError):
                continue
        self.seasons: list[int] = sorted(years, reverse=True)
        if not self.seasons:
            raise RuntimeError("공식 시즌표(batter_seasons.json · pitcher_seasons.json)에 유효한 시즌이 없습니다.")
        self.latest_season: int = self.seasons[0]
        self.prev_season: int | None = self.seasons[1] if len(self.seasons) > 1 else None

        self.batter_pools = self._aggregate_batters()
        self.pitcher_pools = self._aggregate_pitchers()

    # ── helpers ────────────────────────────────────────────────────────────
    def rid(self, pid: Any) -> str:
        raw = str(pid or "")
        return self.aliases.get(raw, raw)

    # ── 집계 ───────────────────────────────────────────────────────────────
    def _aggregate_batters(self) -> dict[int, dict[str, list[dict[str, Any]]]]:
        """{season: {fam: [선수 record...]}} — 같은 시즌·리그의 여러 행은 합산."""
        grouped: dict[tuple[int, str, str], dict[str, Any]] = {}
        team_rows: dict[tuple[int, str, str], list[dict[str, Any]]] = defaultdict(list)
        sum_fields = ("g", "pa", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "sf", "ibb")
        for r in self.batter_rows:
            try:
                yr = int(r.get("season"))
            except (TypeError, ValueError):
                continue
            fam = _fam(r.get("league_name"))
            if fam not in ("북원", "영서"):
                continue
            pid = self.rid(r.get("player_id"))
            if not pid:
                continue
            key = (yr, fam, pid)
            acc = grouped.get(key)
            if acc is None:
                acc = {"playerId": pid, "qualified": False, **{f: 0 for f in sum_fields}}
                grouped[key] = acc
            for f in sum_fields:
                acc[f] += r.get(f, 0) or 0
            if (r.get("qualification") or {}).get("qualified"):
                acc["qualified"] = True
            team_rows[key].append(r)

        out: dict[int, dict[str, list[dict[str, Any]]]] = defaultdict(lambda: defaultdict(list))
        for key, acc in grouped.items():
            yr, fam, _pid = key
            rows = sorted(
                team_rows[key],
                key=lambda r: (int(r.get("g") or 0), int(r.get("pa") or 0)),
                reverse=True,
            )
            top = rows[0] if rows else {}
            ab = acc["ab"]
            h, d2, d3, hr = acc["h"], acc["d2"], acc["d3"], acc["hr"]
            avg = h / ab if ab > 0 else None
            obp_den = ab + acc["bb"] + acc["hbp"] + acc["sf"]
            obp = (h + acc["bb"] + acc["hbp"]) / obp_den if obp_den > 0 else None
            tb = max(0, h - d2 - d3 - hr) + 2 * d2 + 3 * d3 + 4 * hr
            slg = tb / ab if ab > 0 else None
            ops = (obp + slg) if (obp is not None and slg is not None) else None
            acc.update(
                {
                    "name": str(top.get("name") or "").strip() or "이름 미상",
                    "team": str(top.get("team") or "").strip() or "팀 정보 없음",
                    "avg": avg,
                    "obp": obp,
                    "ops": ops,
                    "h": float(h),
                    "hr": float(hr),
                    "rbi": float(acc["rbi"]),
                    "r": float(acc["r"]),
                    "sb": float(acc["sb"]),
                }
            )
            out[yr][fam].append(acc)
        return {yr: dict(fams) for yr, fams in out.items()}

    def _aggregate_pitchers(self) -> dict[int, dict[str, list[dict[str, Any]]]]:
        grouped: dict[tuple[int, str, str], dict[str, Any]] = {}
        team_rows: dict[tuple[int, str, str], list[dict[str, Any]]] = defaultdict(list)
        sum_fields = ("g", "outs", "er", "r", "h", "hr", "bb", "ibb", "hbp", "so", "w", "l", "sv", "hld")
        for r in self.pitcher_rows:
            try:
                yr = int(r.get("season"))
            except (TypeError, ValueError):
                continue
            fam = _fam(r.get("league_name"))
            if fam not in ("북원", "영서"):
                continue
            pid = self.rid(r.get("player_id"))
            if not pid:
                continue
            key = (yr, fam, pid)
            acc = grouped.get(key)
            if acc is None:
                acc = {"playerId": pid, "qualified": False, **{f: 0 for f in sum_fields}}
                grouped[key] = acc
            for f in sum_fields:
                acc[f] += r.get(f, 0) or 0
            q = r.get("qualification") or {}
            if q.get("qualified") and r.get("era_eligible"):
                acc["qualified"] = True
            team_rows[key].append(r)

        out: dict[int, dict[str, list[dict[str, Any]]]] = defaultdict(lambda: defaultdict(list))
        for key, acc in grouped.items():
            yr, fam, _pid = key
            rows = sorted(
                team_rows[key],
                key=lambda r: (int(r.get("g") or 0), int(r.get("outs") or 0)),
                reverse=True,
            )
            top = rows[0] if rows else {}
            outs = acc["outs"]
            era7 = (acc["er"] * 21.0 / outs) if outs > 0 else None
            whip = ((acc["h"] + acc["bb"]) * 3.0 / outs) if outs > 0 else None
            wl = acc["w"] + acc["l"]
            win_pct = (acc["w"] / wl) if wl > 0 else None
            acc.update(
                {
                    "name": str(top.get("name") or "").strip() or "이름 미상",
                    "team": str(top.get("team") or "").strip() or "팀 정보 없음",
                    "era7": era7,
                    "whip": whip,
                    "winPct": win_pct,
                    "outs": float(outs),
                    "sv": float(acc["sv"]),
                    "so": float(acc["so"]),
                    "w": float(acc["w"]),
                }
            )
            out[yr][fam].append(acc)
        return {yr: dict(fams) for yr, fams in out.items()}

    # ── 순위 계산 ──────────────────────────────────────────────────────────
    def _pool(self, season: int, fam: str, player_type: str) -> list[dict[str, Any]]:
        src = self.batter_pools if player_type == "BATTER" else self.pitcher_pools
        return list((src.get(season) or {}).get(fam) or [])

    def _ranked(self, season: int, fam: str, gym: dict[str, Any]) -> list[dict[str, Any]]:
        """해당 시즌·리그·종목의 자격자 목록(1위부터, 동률은 tie-break 순)."""
        key = gym["statKey"]
        is_rate = bool(gym["rate"])
        direction = gym["direction"]
        elig: list[dict[str, Any]] = []
        for p in self._pool(season, fam, gym["playerType"]):
            v = p.get(key)
            if v is None or not math.isfinite(v):
                continue
            # ERA 등 낮을수록 좋은 지표(asc)는 0.00(무자책)을 정상 포함 — v < 0 만 제외.
            # 그 외(desc) 지표는 기존대로 v <= 0 제외.
            if v < 0 if direction == "asc" else v <= 0:
                continue
            if is_rate and not p.get("qualified"):
                continue
            elig.append(p)

        # 값 우선 + (동률) 규정충족 → 출전 많은 순 → 이름 순
        def sort_key(p: dict[str, Any]):
            v = float(p[key])
            primary = v if direction == "asc" else -v
            return (primary, 0 if p.get("qualified") else 1, -int(p.get("g") or 0), p.get("name") or "")

        elig.sort(key=sort_key)
        return elig

    def _player_entry(self, p: dict[str, Any], gym: dict[str, Any]) -> dict[str, Any]:
        key = gym["statKey"]
        v = float(p[key])
        nd = 3 if key in ("avg", "obp", "ops", "winPct") else (2 if key in ("era7", "whip") else 0)
        return {
            "playerId": p["playerId"],
            "name": p["name"],
            "team": p["team"],
            "value": _round(v, nd),
            "displayValue": _display_value(key, v),
            "playerType": gym["playerType"],
            "qualified": bool(p.get("qualified")),
            "games": int(p.get("g") or 0),
            "season": None,
        }

    def _split_ties(self, ranked: list[dict[str, Any]], key: str) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
        """1위 동률 묶음과 그다음 순위(2위)를 돌려준다."""
        if not ranked:
            return [], None
        best = float(ranked[0][key])
        tops: list[dict[str, Any]] = []
        rest: list[dict[str, Any]] = []
        for p in ranked:
            v = float(p[key])
            if abs(v - best) < 1e-9:
                tops.append(p)
            elif not rest:
                rest.append(p)
        challenger = rest[0] if rest else None
        return tops, challenger

    def _champion_ids(self, season: int, fam: str, gym: dict[str, Any]) -> list[str]:
        ranked = self._ranked(season, fam, gym)
        tops, _ = self._split_ties(ranked, gym["statKey"])
        return [p["playerId"] for p in tops]

    def _build_gym(self, league_id: str, fam: str, gym: dict[str, Any]) -> dict[str, Any] | None:
        season = self.latest_season
        key = gym["statKey"]
        direction = gym["direction"]
        ranked = self._ranked(season, fam, gym)
        tops, challenger_row = self._split_ties(ranked, key)
        if not tops:
            return None

        champion = self._player_entry(tops[0], gym)
        champion["season"] = str(season)
        co_champions = [self._player_entry(p, gym) for p in tops]
        for c in co_champions:
            c["season"] = str(season)

        if challenger_row is None:
            # 단독 선두(자격자 1명) 또는 전원 동률(2위 없음) — 2위 없는 카드도 살린다.
            challenger = None
            gap_raw = 0.0
            gap = 0.0
            gap_display = "공동 선두" if len(tops) > 1 else "단독 선두"
            danger = "safe"
            danger_label = gap_display
        else:
            challenger = self._player_entry(challenger_row, gym)
            challenger["season"] = str(season)
            best_v = float(tops[0][key])
            chall_v = float(challenger_row[key])
            gap_raw = (chall_v - best_v) if direction == "asc" else (best_v - chall_v)
            gap_raw = max(0.0, gap_raw)
            nd = 3 if key in ("avg", "obp", "ops", "winPct") else (2 if key in ("era7", "whip") else 0)
            gap = _round(gap_raw, nd) or 0.0
            gap_display = _gap_display(key, gap_raw)
            if gap == 0.0 and gap_raw > 0:
                # 표시 반올림으로 0이 되어 '.000차' 가 되는 격차 방어
                gap_display = "미세 차"
            danger = _danger_level(key, gap_raw)
            danger_label = DANGER_LABELS[danger]

        # ── 이전 시즌과 비교한 한 줄 히스토리 ──
        history_line = "전년 기록 없음"
        prev_champion_name: str | None = None
        prev_champion_id: str | None = None
        prev_ids: list[str] = []
        defended = False
        streak = 1
        current_ids = [p["playerId"] for p in tops]
        if self.prev_season is not None:
            prev_ranked = self._ranked(self.prev_season, fam, gym)
            prev_tops, _ = self._split_ties(prev_ranked, key)
            prev_ids = [p["playerId"] for p in prev_tops]
            if prev_tops:
                prev_champion_id = prev_tops[0]["playerId"]
                prev_champion_name = prev_tops[0]["name"]
                common = [pid for pid in current_ids if pid in prev_ids]
                if common:
                    defended = True
                    # 연속 1위 횟수: 직전 시즌부터 거슬러 올라가며 같은 선수가 1위인 시즌 수를 센다
                    holder = common[0]
                    streak = 1
                    for yr in self.seasons[1:]:
                        ids = self._champion_ids(yr, fam, gym)
                        if holder in ids:
                            streak += 1
                        else:
                            break
                    holder_name = next((p["name"] for p in tops if p["playerId"] == holder), holder)
                    if holder == current_ids[0]:
                        history_line = f"{max(2, streak)}연속 1위"
                    else:
                        # 공동 1위 중 직전 시즌 1위가 연속 1위인 경우 — 누구의 연속 1위인지 이름을 붙인다
                        history_line = f"{holder_name} {max(2, streak)}연속 1위"
                else:
                    names = "·".join(p["name"] for p in prev_tops)
                    history_line = f"전년 1위: {names}"

        return {
            "gymId": f"{league_id}-{key}",
            "league": league_id,
            "leagueLabel": f"{fam}리그",
            "statKey": key,
            "title": gym["title"],
            "statLabel": gym["statLabel"],
            "icon": gym["icon"],
            "featuredGymLeader": bool(gym.get("featuredGymLeader")),
            "champion": champion,
            "coChampions": co_champions,
            "isTie": len(co_champions) > 1,
            "challenger": challenger,
            "gap": gap,
            "gapDisplay": gap_display,
            "dangerLevel": danger,
            "dangerLabel": danger_label,
            "historyLine": history_line,
            "prevChampionName": prev_champion_name,
            "prevChampionId": prev_champion_id,
            "defended": defended,
            "streak": streak if defended else 1,
        }

    # ── 전체 빌드 ──────────────────────────────────────────────────────────
    def build(self) -> dict[str, Any]:
        now = datetime.now(KST).isoformat(timespec="seconds")
        leagues_out: dict[str, Any] = {}
        total_gyms = 0
        for league_id, name, label, fam in LEAGUES:
            gyms: list[dict[str, Any]] = []
            for gym in self.gym_defs:
                rec = self._build_gym(league_id, fam, gym)
                if rec is not None:
                    gyms.append(rec)
            total_gyms += len(gyms)
            leagues_out[league_id] = {
                "id": league_id,
                "name": name,
                "label": label,
                "leagueLabel": f"{fam}리그",
                "gyms": gyms,
            }

        meta = {
            "version": 1,
            "generatedAt": now,
            "generatedBy": "scripts/build_gym_leaders.py",
            "title": "원주 야구 시즌 타이틀",
            "season": str(self.latest_season),
            "prevSeason": str(self.prev_season) if self.prev_season is not None else None,
            "updatedAt": now,
            "totalGyms": total_gyms,
            "leagues": [lg[1] for lg in LEAGUES],
            "gymDefs": [
                {
                    "id": g["id"],
                    "statKey": g["statKey"],
                    "title": g["title"],
                    "statLabel": g["statLabel"],
                    "playerType": g["playerType"],
                    "icon": g["icon"],
                    "rate": g["rate"],
                    "direction": g["direction"],
                    "featuredGymLeader": g["featuredGymLeader"],
                }
                for g in self.gym_defs
            ],
            "dangerThresholds": DANGER_THRESHOLDS,
            "dangerLabels": DANGER_LABELS,
            "excludedSeasons": [],
            "forfeitExcluded": True,
            "rulesNote": RULES_NOTE,
            "basisLabel": (
                f"{self.latest_season} 정규리그 기준 (공식 시즌표 · 몰수 제외) · "
                "타율·OPS 규정타석 / 평균자책 규정이닝 충족"
            ),
            "previousSeasonBasisLabel": (
                f"직전 시즌 = {self.prev_season} 정규리그" if self.prev_season is not None else "직전 시즌 없음"
            ),
        }
        return {"meta": meta, "leagues": leagues_out}

    def summary_lines(self, data: dict[str, Any]) -> list[str]:
        lines: list[str] = []
        meta = data["meta"]
        lines.append(
            f"타이틀 {meta['totalGyms']}개 · {meta['season']} 정규리그 (직전 시즌 {meta['prevSeason']})"
        )
        for league in data["leagues"].values():
            for g in league["gyms"]:
                ch, cl = g["champion"], g.get("challenger")
                tie = f" (공동 1위 {len(g['coChampions'])}명)" if g.get("isTie") else ""
                if cl is None:
                    rival = f"2위 없음 ({g['gapDisplay']})"
                else:
                    rival = f"vs 2위 {cl['name']}({cl['team']}) {cl['displayValue']} · 격차 {g['gapDisplay']}"
                lines.append(
                    f"[{league['name']}] {g['icon']} {g['title']}: 👑 {ch['name']}({ch['team']}) {ch['displayValue']}"
                    f"{tie} {rival} · {g['dangerLabel']} · {g['historyLine']}"
                )
        return lines


def main() -> int:
    parser = argparse.ArgumentParser(description="WONJU.GG 시즌 타이틀(1위·2위 배지) JSON 빌더")
    parser.add_argument("--quiet", action="store_true", help="요약 출력 생략")
    parser.add_argument(
        "--allow-empty",
        action="store_true",
        help="개막 초반 타이틀 0개일 때 실패(exit 1) 대신 기존 파일을 보존하고 정상 스킵(exit 0)",
    )
    args = parser.parse_args()

    try:
        builder = Builder(quiet=args.quiet)
    except RuntimeError as exc:
        print(f"❌ 시즌 타이틀 빌드 중단: {exc}", file=sys.stderr)
        return 1
    data = builder.build()

    # Fail-Closed: 타이틀 0개면 기존 파일을 덮어쓰지 않는다.
    if int(data["meta"].get("totalGyms") or 0) <= 0:
        kept = "기존 파일 유지" if OUT_PATH.exists() else "저장 안 함"
        if args.allow_empty:
            print(f"[skip] 시즌 타이틀 0개 — 개막 초반 자격자 없음 ({kept})")
            return 0
        print(f"❌ 시즌 타이틀 0개 — 덮어쓰지 않습니다 ({kept})", file=sys.stderr)
        return 1

    # 변경 없음(leagues·meta.season 동일) → noop (Git churn 방지)
    existing: Any = None
    if OUT_PATH.exists():
        try:
            existing = _read_json(OUT_PATH)
        except Exception:  # noqa: BLE001
            existing = None
    if (
        isinstance(existing, dict)
        and existing.get("leagues") == data["leagues"]
        and isinstance(existing.get("meta"), dict)
        and str(existing["meta"].get("season")) == str(data["meta"]["season"])
    ):
        if not args.quiet:
            print(f"[noop] 시즌 타이틀 변경 없음 — {data['meta']['season']} · 총 {data['meta']['totalGyms']}개 타이틀")
        return 0

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUT_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    os.replace(tmp, OUT_PATH)

    if not args.quiet:
        for line in builder.summary_lines(data):
            print(line)
        size = OUT_PATH.stat().st_size
        print(f"✅ {OUT_PATH.relative_to(ROOT)} ({size / 1024:.1f}KB) — 총 {data['meta']['totalGyms']}개 타이틀")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
