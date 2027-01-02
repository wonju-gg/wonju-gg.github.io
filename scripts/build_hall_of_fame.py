#!/usr/bin/env python3
"""원주 야구 명예의 전당(Hall of Fame) 빌드.

**2008~2026 전체 시즌** 공식 시즌표(`batter_seasons.json` · `pitcher_seasons.json`)를
집계한다(2010 북원리그 포함, 2010 영서리그 없음). **몰수/기권 경기**는 제외한다.
골든글러브 수상(2008~2026 19시즌)과 포스트시즌 기록(2011~2026)은 존재하는 연도만
자연 합산한다.

산출물 `public/data/games/hall_of_fame.json` (lazy 로드, 경량)

  1) legends.batters / legends.pitchers — 통산 레전드 TOP 10 (타자 / 투수)
     · 자격: 통산 300타석(타자) · 통산 180아웃=60이닝(투수) 이상 — 사이트 통산 티어 기준과 동일
     · 종합 지수(hoFScore, 0~100) =
           55% × 누적 가치(정규시즌 + 포스트시즌)
         + 25% × 통산 효율(타자 EB-wOBA / 투수 FIP7)
         + 20% × 수상(골든글러브 ×1.0 + 타이틀 ×0.35)
       각 항목은 자격 풀 내 z-score(이상치 winsorize) → 로지스틱 0~100 환산.
     · 누적 가치
         타자: Σ (연도·리그 보정 wOBA − 원주 전체 평균 wOBA) × 타석 × runsPerWoba (RAA 추정)
         투수: Σ (해당 시즌·리그 규정 투수 평균 ERA7 − FIP7) × 아웃/21 (절약 실점 추정)
     · EB-wOBA: 통산 보정 wOBA 를 통산 평균(0.45435)으로 타석/(타석+60) 수축 — domain.ts 와 동일 공식
     · FIP7  : (13·HR + 3·(BB−IBB+HBP) − 2·SO) / IP × (7/9) + cFIP7(시즌·리그 규정 투수 풀 실측)
     · 타이틀: 연도×리그(북원·영서 계열, 2011 토요리그 제외) 규정 충족 1위
         **config/title-rules.json SSOT 15부문**(hld·hr_otf·hr_g 제외)
         타자 타율·안타·홈런·타점·득점·도루·출루율·OPS / 투수 평균자책·WHIP·승률·다승·이닝·탈삼진·세이브
     · 포스트시즌(2011~2026): 통산 기록을 따로 표시하고 누적 가치에 합산.

  2) clubs — 구단별 프랜차이즈 스타 (활성 2026 참가 32구단 + 역대 우승 명문 구단)
     · team_lineage.json 의 club_id 계보(개명 병합) 기준
     · 구단 기여도 = 그 구단 소속으로 쌓은 누적 가치(정규시즌 + 포스트시즌)
     · 구단별 최다 기여 타자 1명 · 투수 1명 (최소 100타석 / 90아웃, 미달 시 최다값)

Inputs
  public/data/batter_seasons.json · pitcher_seasons.json     (공식 시즌표 2008~2026 19시즌)
  public/data/games/gold_glove.json                          (골든글러브 수상자)
  public/data/playoff_boxscores.json                         (포스트시즌 2011~2026)
  public/data/games/team_lineage.json · clubs.json           (구단 계보·표기)
  public/data/games/players_meta.json                        (표시 선수명)
  data/out/games/schedule_games.json                         (2026 참가 구단 판별)
  config/player-aliases.json · config/saber-rules.json

Usage
  python3 scripts/build_hall_of_fame.py
  python3 scripts/build_hall_of_fame.py --quiet
"""

from __future__ import annotations

import argparse
import json
import math
import os
import statistics
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import DATA, EXCLUDED_SEASONS, OUT_GAMES, is_excluded_season, is_forfeit_game  # noqa: E402

OUT_PATH = DATA / "games" / "hall_of_fame.json"
TITLE_RULES_PATH = ROOT / "config" / "title-rules.json"
KST = timezone(timedelta(hours=9))

#: title-rules.json 부문 id → 명전 내부 statKey (era=era7, winpct=winpct)
_HOF_BATTER_KEYS = {"avg": "avg", "h": "h", "hr": "hr", "rbi": "rbi", "r": "r", "sb": "sb", "obp": "obp", "ops": "ops"}
_HOF_PITCHER_KEYS = {"era": "era7", "w": "w", "outs": "outs", "so": "so", "sv": "sv", "whip": "whip", "winpct": "winpct"}


def _load_title_rules() -> dict[str, Any]:
    """공식 타이틀 SSOT(config/title-rules.json)를 읽는다 — 소비처 3곳+records.ts 공용."""
    return _read_json(TITLE_RULES_PATH)

# ── 자격 · 범위 ──────────────────────────────────────────────────────────────
SEASON_RANGE = (2008, 2026)
SEASONS: list[int] = [y for y in range(SEASON_RANGE[0], SEASON_RANGE[1] + 1) if not is_excluded_season(y)]
PO_SEASON_RANGE = (2011, 2026)


def discover_season_years() -> list[int]:
    """공식 시즌표(batter/pitcher_seasons)에서 시즌을 동적으로 탐색."""
    years: set[int] = set()
    for name in ("batter_seasons.json", "pitcher_seasons.json"):
        fp = DATA / name
        if not fp.exists():
            continue
        try:
            rows = _read_json(fp)
        except Exception:  # noqa: BLE001
            continue
        for r in rows if isinstance(rows, list) else []:
            if not isinstance(r, dict):
                continue
            try:
                yr = int(r.get("season"))
            except (TypeError, ValueError):
                continue
            if not is_excluded_season(yr) and yr >= 2000:
                years.add(yr)
    if not years:
        years = set(range(SEASON_RANGE[0], SEASON_RANGE[1] + 1))
    return sorted(years)


def completed_max_season(years: list[int], now: datetime | None = None) -> int:
    """완료된 최대 시즌 — 진행 중 시즌(현재 연도 11월 이전)은 제외해
    2027 개막 직후 조기 가짜 타이틀/레전드(1~10월 소표본)가 생기는 것을 방지한다."""
    if not years:
        return SEASON_RANGE[1]
    cur = now or datetime.now(KST)
    valid = [y for y in years if y <= cur.year and not (y == cur.year and cur.month < 11)]
    return max(valid) if valid else min(years)

BATTER_MIN_PA = 300      # site 통산 티어 기준 (minPaCareer)
PITCHER_MIN_OUTS = 180   # site 통산 티어 기준 (60이닝 = minOutsCareer)
CLUB_BATTER_MIN_PA = 100
CLUB_PITCHER_MIN_OUTS = 90

# ── 세이버 상수 (domain.ts / config 와 동일) ─────────────────────────────────
EB_WOBA_CAREER_MEAN = 0.45435      # domain.ts EB_WOBA_POP.career.mean
EB_WOBA_CAREER_SD = 0.06919
EB_WOBA_SHRINK_K_CAREER = 60       # tier-rules.json batter.shrinkageK.career

# ── 명예의 전당 지수 가중치 ─────────────────────────────────────────────────
HOF_WEIGHTS = {"value": 0.55, "rate": 0.25, "awards": 0.20}
GG_WEIGHT = 1.0
TITLE_WEIGHT = 0.35
TOP_N = 10

GG_POS_LABEL = {
    "P": "투수", "C": "포수", "1B": "1루수", "2B": "2루수", "3B": "3루수",
    "SS": "유격수", "LF": "좌익수", "CF": "중견수", "RF": "우익수", "DH": "지명타자",
}


def _reject_non_finite(value: str) -> Any:
    raise ValueError(f"비유한 JSON 리터럴({value})은 허용되지 않습니다")


def _read_json(path: Path) -> Any:
    with path.open(encoding="utf-8") as fp:
        return json.load(fp, parse_constant=_reject_non_finite)


def _fam(label: Any) -> str:
    """리그명 → 계열(북원/영서). 2015 영서 클래식·챌린저, 2011 북원리그 포함."""
    raw = str(label or "")
    if "북원" in raw:
        return "북원"
    if "영서" in raw or "클래식" in raw or "챌린저" in raw or "챌린지" in raw:
        return "영서"
    return raw or "기타"


def _round(v: float | None, nd: int = 3) -> float | None:
    if v is None or not math.isfinite(v):
        return None
    return round(v, nd)


def _ip_str(outs: int) -> str:
    return f"{outs // 3}.{outs % 3}"


def _innings(outs: int) -> float:
    return outs / 3.0


class Builder:
    def __init__(self, quiet: bool = False) -> None:
        self.quiet = quiet
        self.aliases: dict[str, str] = (_read_json(ROOT / "config" / "player-aliases.json") or {}).get("aliases") or {}
        self.title_rules: dict[str, Any] = _load_title_rules()
        saber = _read_json(ROOT / "config" / "saber-rules.json") or {}
        self.woba_w = saber.get("wobaWeights") or {"uBB": 0.69, "hbp": 0.72, "single": 0.89, "double": 1.27, "triple": 1.62, "hr": 2.1}
        self.runs_per_woba = float(saber.get("runsPerWoba") or 0.895)

        self.batter_rows: list[dict[str, Any]] = _read_json(DATA / "batter_seasons.json")
        self.pitcher_rows: list[dict[str, Any]] = _read_json(DATA / "pitcher_seasons.json")
        self.gold_glove: dict[str, Any] = _read_json(DATA / "games" / "gold_glove.json")
        self.playoff: dict[str, Any] = _read_json(DATA / "playoff_boxscores.json")
        self.lineage: dict[str, Any] = _read_json(DATA / "games" / "team_lineage.json")
        self.clubs_meta: dict[str, Any] = _read_json(DATA / "games" / "clubs.json")
        self.players_meta: dict[str, Any] = _read_json(DATA / "games" / "players_meta.json")
        self.schedule: list[dict[str, Any]] = _read_json(OUT_GAMES / "schedule_games.json")

        # 2008~2026 19시즌 모두 공식 시즌표를 보유한다(2010 북원리그 포함) — 제외 시즌 규칙은 core.loader SSOT
        self.batter_rows = [r for r in self.batter_rows if not is_excluded_season(r.get("season"))]
        self.pitcher_rows = [r for r in self.pitcher_rows if not is_excluded_season(r.get("season"))]

        # 동적 시즌 범위 + 진행 중 시즌(11월 이전) 제외
        # title-rules.json 의 seasons.completedMax 가 단일 기준 — 자동 추론값이 더 커도 이 값을 넘지 않는다
        # (2027 개막 1주차 오발급 원천 차단).
        self.all_seasons: list[int] = discover_season_years()
        self.max_season: int = completed_max_season(self.all_seasons)
        rules_max = (self.title_rules.get("seasons") or {}).get("completedMax")
        if rules_max is not None:
            try:
                self.max_season = min(self.max_season, int(rules_max))
            except (TypeError, ValueError):
                pass
        self.season_range: tuple[int, int] = (min(self.all_seasons), self.max_season)
        self.seasons: list[int] = [
            y for y in self.all_seasons if y <= self.max_season and not is_excluded_season(y)
        ]
        allowed = set(self.seasons)
        self.batter_rows = [r for r in self.batter_rows if int(r.get("season") or 0) in allowed]
        self.pitcher_rows = [r for r in self.pitcher_rows if int(r.get("season") or 0) in allowed]

        self.woba_ref = 0.0
        self.lg_woba: dict[tuple[Any, str], float] = {}
        self.lg_woba_family: dict[tuple[Any, str], float] = {}
        self.lg_woba_all: float = 0.0
        self.pitcher_base: dict[tuple[Any, str], tuple[float, float]] = {}
        self.pitcher_base_family: dict[tuple[Any, str], tuple[float, float]] = {}
        self.pitcher_base_all: tuple[float, float] | None = None
        self.po_games: dict[int, dict[str, Any]] = {g["game_idx"]: g for g in self.playoff.get("games") or []}
        self.po_seasons = sorted(
            {
                g["season"]
                for g in self.playoff.get("games") or []
                if g.get("season") and not is_excluded_season(g.get("season")) and int(g.get("season")) in allowed
            }
        )

        # 참가 구단(활성) — 최신 완료 시즌 기준. 개막 초반 극소 표본이면 직전 시즌과 합집합으로 방어.
        self.active_2026: dict[str, dict[str, str]] = self._active_clubs()
        self.lineage_by_id: dict[str, dict[str, Any]] = {
            str(c.get("club_id")): c for c in (self.lineage.get("clubs") or [])
        }

    def _active_clubs(self) -> dict[str, dict[str, str]]:
        by_season: dict[int, dict[str, dict[str, str]]] = defaultdict(dict)
        for g in self.schedule:
            try:
                yr = int(g.get("season"))
            except (TypeError, ValueError):
                continue
            if yr not in self.seasons:
                continue
            if is_forfeit_game(g) or g.get("stage"):
                continue
            lg = g.get("league_norm")
            if lg not in ("북원", "영서"):
                continue
            blob = f"{g.get('league_norm') or ''} {g.get('league_label') or ''}"
            if any(kw in blob for kw in ("시장기", "협회장기", "연합회장기")):
                continue  # 컵대회 제외
            for side in ("1", "2"):
                cid = str(g.get(f"team{side}_club_id") or "")
                nm = (g.get(f"team{side}_name") or "").strip()
                if cid and nm:
                    by_season[yr][cid] = {"name": nm, "league": lg}
        if not by_season:
            return {}
        latest = max(by_season)
        active = dict(by_season[latest])
        prev_candidates = [y for y in by_season if y < latest]
        if prev_candidates:
            prev = max(prev_candidates)
            prev_map = by_season[prev]
            # 최신 시즌 구단 수가 직전 시즌의 80% 미만이면 개막 초반으로 보고 직전 시즌과 합집합
            if len(prev_map) > 0 and len(active) < len(prev_map) * 0.8:
                merged = dict(prev_map)
                merged.update(active)
                active = merged
        return active

    def club_display(self, cid: str, fallback: str = "") -> str:
        cid = str(cid or "")
        if cid in self.active_2026:
            return self.active_2026[cid]["name"]
        c = self.lineage_by_id.get(cid)
        if c:
            runs = c.get("runs") or []
            if runs:
                return runs[-1]["name"]
            if c.get("name"):
                return str(c["name"])
        meta = self.clubs_meta.get(cid) or {}
        return str(meta.get("latest_name") or fallback or cid)

    # ── helpers ─────────────────────────────────────────────────────────────
    def rid(self, pid: Any) -> str:
        raw = str(pid or "")
        return self.aliases.get(raw, raw)

    def woba_parts(self, r: dict[str, Any]) -> tuple[float, float]:
        w = self.woba_w
        h = r.get("h", 0) or 0
        d2 = r.get("d2", 0) or 0
        d3 = r.get("d3", 0) or 0
        hr = r.get("hr", 0) or 0
        singles = max(0, h - d2 - d3 - hr)
        ubb = max(0, (r.get("bb", 0) or 0) - (r.get("ibb", 0) or 0))
        num = (
            w["uBB"] * ubb
            + w["hbp"] * (r.get("hbp", 0) or 0)
            + w["single"] * singles
            + w["double"] * d2
            + w["triple"] * d3
            + w["hr"] * hr
        )
        den = (r.get("ab", 0) or 0) + ubb + (r.get("sf", 0) or 0) + (r.get("hbp", 0) or 0)
        return float(num), float(den)

    # ── 1) 타자 wOBA 기준선 ─────────────────────────────────────────────────
    def build_woba_baselines(self) -> None:
        acc: dict[tuple[Any, str], list[float]] = defaultdict(lambda: [0.0, 0.0])
        acc_fam: dict[tuple[Any, str], list[float]] = defaultdict(lambda: [0.0, 0.0])
        tot = [0.0, 0.0]
        for r in self.batter_rows:
            num, den = self.woba_parts(r)
            if den <= 0:
                continue
            yr = r.get("season")
            lg = r.get("league_name")
            acc[(yr, lg)][0] += num
            acc[(yr, lg)][1] += den
            acc_fam[(yr, _fam(lg))][0] += num
            acc_fam[(yr, _fam(lg))][1] += den
            tot[0] += num
            tot[1] += den
        self.lg_woba = {k: v[0] / v[1] for k, v in acc.items() if v[1] > 0}
        self.lg_woba_family = {k: v[0] / v[1] for k, v in acc_fam.items() if v[1] > 0}
        self.lg_woba_all = tot[0] / tot[1] if tot[1] > 0 else 0.43946
        self.woba_ref = self.lg_woba_all

    def _adj_woba(self, r: dict[str, Any], league_label: Any, season: Any) -> tuple[float | None, float]:
        num, den = self.woba_parts(r)
        if den <= 0:
            return None, 0.0
        base = self.lg_woba.get((season, league_label))
        if base is None:
            base = self.lg_woba_family.get((season, _fam(league_label)))
        adj = num / den + (self.woba_ref - base if base is not None else 0.0)
        return adj, den

    # ── 2) 투수 FIP7 기준선 ─────────────────────────────────────────────────
    @staticmethod
    def _pit_acc_to_base(a: list[float]) -> tuple[float, float] | None:
        outs, er, hr, bbh, so = a
        if outs <= 0:
            return None
        avg_era7 = er * 21.0 / outs
        ip = outs / 3.0
        core7 = ((13.0 * hr + 3.0 * bbh - 2.0 * so) / ip) * (7.0 / 9.0)
        return avg_era7, avg_era7 - core7

    def build_pitcher_baselines(self) -> None:
        qual: dict[tuple[Any, str], list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0, 0.0, 0.0])
        allr: dict[tuple[Any, str], list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0, 0.0, 0.0])
        qf: dict[tuple[Any, str], list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0, 0.0, 0.0])
        af: dict[tuple[Any, str], list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0, 0.0, 0.0])
        tot = [0.0, 0.0, 0.0, 0.0, 0.0]
        for r in self.pitcher_rows:
            outs = r.get("outs", 0) or 0
            if outs <= 0:
                continue
            yr, lg = r.get("season"), r.get("league_name")
            fam = _fam(lg)
            hr = r.get("hr", 0) or 0
            bbh = (r.get("bb", 0) or 0) - (r.get("ibb", 0) or 0) + (r.get("hbp", 0) or 0)
            so = r.get("so", 0) or 0
            er = r.get("er", 0) or 0
            is_qual = bool((r.get("qualification") or {}).get("qualified"))
            for d, key in ((allr, (yr, lg)), (af, (yr, fam))):
                a = d[key]
                a[0] += outs; a[1] += er; a[2] += hr; a[3] += bbh; a[4] += so
            if is_qual:
                for d, key in ((qual, (yr, lg)), (qf, (yr, fam))):
                    a = d[key]
                    a[0] += outs; a[1] += er; a[2] += hr; a[3] += bbh; a[4] += so
            tot[0] += outs; tot[1] += er; tot[2] += hr; tot[3] += bbh; tot[4] += so

        # 규정 투수 풀 우선, 없으면 전체 투수 풀
        base: dict[tuple[Any, str], tuple[float, float]] = {}
        for k, v in allr.items():
            b = self._pit_acc_to_base(v)
            if b:
                base[k] = b
        for k, v in qual.items():
            b = self._pit_acc_to_base(v)
            if b:
                base[k] = b
        self.pitcher_base = base

        base_f: dict[tuple[Any, str], tuple[float, float]] = {}
        for k, v in af.items():
            b = self._pit_acc_to_base(v)
            if b:
                base_f[k] = b
        for k, v in qf.items():
            b = self._pit_acc_to_base(v)
            if b:
                base_f[k] = b
        self.pitcher_base_family = base_f
        self.pitcher_base_all = self._pit_acc_to_base(tot)

    @staticmethod
    def _fip7_core(r: dict[str, Any], outs: int) -> float:
        hr = r.get("hr", 0) or 0
        bbh = (r.get("bb", 0) or 0) - (r.get("ibb", 0) or 0) + (r.get("hbp", 0) or 0)
        so = r.get("so", 0) or 0
        ip = max(0.1, outs / 3.0)
        return ((13.0 * hr + 3.0 * bbh - 2.0 * so) / ip) * (7.0 / 9.0)

    def _fip7_with_base(self, r: dict[str, Any], base: tuple[float, float] | None) -> tuple[float, float] | None:
        outs = r.get("outs", 0) or 0
        if outs <= 0 or base is None:
            return None
        fip7 = self._fip7_core(r, outs) + base[1]
        return fip7, base[0]

    def _fip7_for_pitcher_row(self, r: dict[str, Any]) -> tuple[float, float] | None:
        base = self.pitcher_base.get((r.get("season"), r.get("league_name")))
        if base is None:
            base = self.pitcher_base_family.get((r.get("season"), _fam(r.get("league_name"))))
        return self._fip7_with_base(r, base or self.pitcher_base_all)

    def _fip7_for_po_row(self, r: dict[str, Any], g: dict[str, Any]) -> tuple[float, float] | None:
        label = g.get("league_label") or g.get("league_norm")
        fam = _fam(label)
        base = self.pitcher_base.get((g.get("season"), label))
        if base is None:
            base = self.pitcher_base_family.get((g.get("season"), fam))
        if base is None:
            base = self.pitcher_base.get((g.get("season"), {"북원": "북원리그", "영서": "영서리그"}.get(fam, "")))
        return self._fip7_with_base(r, base or self.pitcher_base_all)

    # ── 3) 수상 (골든글러브 · 타이틀) ─────────────────────────────────────────
    def build_gold_glove_wins(self) -> dict[str, list[str]]:
        wins: dict[str, list[str]] = defaultdict(list)
        allowed = set(self.seasons)
        for lid, league in (self.gold_glove.get("leagues") or {}).items():
            fam = "북원" if lid == "bukwon" else ("영서" if lid == "yeongseo" else lid)
            for yr, season in sorted((league.get("seasons") or {}).items()):
                try:
                    yr_int = int(yr)
                except (TypeError, ValueError):
                    continue
                if yr_int not in allowed or is_excluded_season(yr_int):
                    continue
                for pos, cands in (season.get("pos") or {}).items():
                    if not cands:
                        continue
                    w = cands[0]
                    pid = self.rid(w.get("id"))
                    if not pid:
                        continue
                    wins[pid].append(f"{yr} {fam} {GG_POS_LABEL.get(pos, pos)}")
        for pid in wins:
            wins[pid].sort(key=lambda s: (s.split(" ")[0], s), reverse=True)
        return dict(wins)

    def build_titles(self) -> tuple[dict[str, list[str]], dict[str, list[str]]]:
        """연도×리그 규정 충족 1위(동률 포함) 타이틀."""
        # ── 타자 ──
        g: dict[tuple[Any, Any, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
        qual: dict[tuple[Any, Any, str], bool] = defaultdict(bool)
        for r in self.batter_rows:
            pid = self.rid(r.get("player_id"))
            if not pid:
                continue
            k = (r.get("season"), r.get("league_name"), pid)
            s = g[k]
            for f in ("pa", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "sf", "ibb"):
                s[f] += r.get(f, 0) or 0
            if (r.get("qualification") or {}).get("qualified"):
                qual[k] = True
        pools: dict[tuple[Any, Any], list[tuple[str, dict[str, float], bool]]] = defaultdict(list)
        for (yr, lg, pid), s in g.items():
            ab = s["ab"]
            s["avg"] = s["h"] / ab if ab > 0 else 0.0
            obp_den = ab + s["bb"] + s["hbp"] + s["sf"]
            s["obp"] = (s["h"] + s["bb"] + s["hbp"]) / obp_den if obp_den > 0 else 0.0
            tb = max(0, s["h"] - s["d2"] - s["d3"] - s["hr"]) + 2 * s["d2"] + 3 * s["d3"] + 4 * s["hr"]
            s["slg"] = tb / ab if ab > 0 else 0.0
            s["ops"] = s["obp"] + s["slg"]
            pools[(yr, lg)].append((pid, s, qual[(yr, lg, pid)]))
        # 타이틀 SSOT(config/title-rules.json) — 15부문만 판정한다(hld·hr_otf·hr_g 제외).
        rules = getattr(self, "title_rules", None)
        if not isinstance(rules, dict):
            rules = _load_title_rules()
        rule_cats = rules.get("categories") or []
        b_cats = [
            (_HOF_BATTER_KEYS[c["id"]], c["label"], bool(c.get("rate")))
            for c in rule_cats
            if c.get("side") == "BATTER" and c.get("id") in _HOF_BATTER_KEYS
        ]
        b_titles: dict[str, list[str]] = defaultdict(list)
        for (yr, lg), lst in pools.items():
            fam = _fam(lg)
            if fam not in ("북원", "영서"):
                continue  # 2011 토요리그 등 제외
            for key, label, is_rate in b_cats:
                elig = [(p, s) for p, s, q in lst if (q if is_rate else True) and s[key] > 0]
                if not elig:
                    continue
                best = max(s[key] for _, s in elig)
                for p, s in elig:
                    if abs(s[key] - best) < 1e-9:
                        b_titles[p].append(f"{yr} {fam} {label}")

        # ── 투수 ──
        gp: dict[tuple[Any, Any, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
        pqual: dict[tuple[Any, Any, str], bool] = defaultdict(bool)
        for r in self.pitcher_rows:
            pid = self.rid(r.get("player_id"))
            if not pid:
                continue
            k = (r.get("season"), r.get("league_name"), pid)
            s = gp[k]
            for f in ("outs", "er", "r", "h", "hr", "bb", "ibb", "hbp", "so", "w", "l", "sv", "hld"):
                s[f] += r.get(f, 0) or 0
            if (r.get("qualification") or {}).get("qualified") and r.get("era_eligible"):
                pqual[k] = True
        p_pools: dict[tuple[Any, Any], list[tuple[str, dict[str, Any]]]] = defaultdict(list)
        for (yr, lg, pid), s in gp.items():
            o = s["outs"]
            s["era7"] = s["er"] * 21.0 / o if o > 0 else None
            s["whip"] = (s["h"] + s["bb"]) * 3.0 / o if o > 0 else None
            s["winpct"] = s["w"] / (s["w"] + s["l"]) if (s["w"] + s["l"]) > 0 else None
            s["_qual"] = pqual[(yr, lg, pid)]
            p_pools[(yr, lg)].append((pid, s))
        p_cats = [
            (_HOF_PITCHER_KEYS[c["id"]], c["label"], bool(c.get("rate")), c.get("direction") or "desc")
            for c in rule_cats
            if c.get("side") == "PITCHER" and c.get("id") in _HOF_PITCHER_KEYS
        ]
        p_titles: dict[str, list[str]] = defaultdict(list)
        for (yr, lg), lst in p_pools.items():
            fam = _fam(lg)
            if fam not in ("북원", "영서"):
                continue
            for key, label, is_rate, direction in p_cats:
                elig = [
                    (p, s)
                    for p, s in lst
                    if s.get(key) is not None
                    # asc 지표(평균자책·WHIP)는 0.00(무자책·무안타)도 정상 포함 — >= 0
                    and (s[key] >= 0 if direction == "asc" else s[key] > 0)
                    and (s["_qual"] if is_rate else True)
                ]
                if not elig:
                    continue
                best = (min if direction == "asc" else max)(s[key] for _, s in elig)
                for p, s in elig:
                    if abs(s[key] - best) < 1e-9:
                        p_titles[p].append(f"{yr} {fam} {label}")

        for d in (b_titles, p_titles):
            for pid in d:
                d[pid].sort(key=lambda s: (s.split(" ")[0], s), reverse=True)
        return dict(b_titles), dict(p_titles)

    # ── 4) 선수 집계 ────────────────────────────────────────────────────────
    def aggregate_batters(self) -> dict[str, dict[str, Any]]:
        agg: dict[str, dict[str, Any]] = {}
        fields = ("pa", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "sf", "ibb", "cs", "g")

        def ensure(pid: str) -> dict[str, Any]:
            if pid not in agg:
                agg[pid] = {
                    **{f: 0 for f in fields},
                    "seasons": set(),
                    "adj_num": 0.0,
                    "adj_den": 0.0,
                    "raa": 0.0,
                    "po_raa": 0.0,
                    "po": {"g": set(), "pa": 0, "ab": 0, "h": 0, "d2": 0, "d3": 0, "hr": 0, "rbi": 0, "r": 0, "sb": 0, "bb": 0, "hbp": 0, "so": 0, "sf": 0},
                    "latest": None,
                    "clubs": defaultdict(lambda: {"pa": 0, "adj_num": 0.0, "adj_den": 0.0, "value": 0.0, "seasons": set(), "fields": defaultdict(float)}),
                }
            return agg[pid]

        for r in self.batter_rows:
            pid = self.rid(r.get("player_id"))
            if not pid:
                continue
            a = ensure(pid)
            for f in fields:
                a[f] += r.get(f, 0) or 0
            yr = r.get("season")
            a["seasons"].add(int(yr))
            adj, den = self._adj_woba(r, r.get("league_name"), yr)
            pa = r.get("pa", 0) or 0
            val = 0.0
            if adj is not None and den > 0:
                a["adj_num"] += adj * den
                a["adj_den"] += den
                val = (adj - self.woba_ref) * pa * self.runs_per_woba
                a["raa"] += val
            cid = str(r.get("club_id") or "")
            if cid:
                c = a["clubs"][cid]
                c["pa"] += pa
                c["value"] += val
                c["seasons"].add(int(yr))
                cf = c["fields"]
                for f in fields:
                    cf[f] += r.get(f, 0) or 0
            latest = a["latest"]
            if latest is None or int(yr) > latest["season"] or (int(yr) == latest["season"] and pa > latest["pa"]):
                a["latest"] = {
                    "season": int(yr), "team": r.get("team") or "", "club_id": cid,
                    "name": r.get("name") or "", "pa": pa, "league": r.get("league_name") or "",
                }

        # 포스트시즌 타격 (몰수/기권 · 미종료 시즌 제외 · side 기반 club_id 폴백)
        allowed = set(self.seasons)
        for r in self.playoff.get("batting") or []:
            pid = self.rid(r.get("player_id"))
            g = self.po_games.get(r.get("game_idx"))
            if not pid or not g:
                continue
            g_season = g.get("season")
            try:
                g_yr = int(g_season)
            except (TypeError, ValueError):
                continue
            if g_yr not in allowed or is_excluded_season(g_yr) or is_forfeit_game(g):
                continue
            a = ensure(pid)
            p = a["po"]
            p["g"].add(r.get("game_idx"))
            for f in ("pa", "ab", "h", "d2", "d3", "hr", "rbi", "r", "sb", "bb", "hbp", "so", "sf"):
                p[f] += r.get(f, 0) or 0
            label = g.get("league_label") or g.get("league_norm")
            adj, den = self._adj_woba(r, label, g.get("season"))
            if adj is not None and den > 0:
                v = (adj - self.woba_ref) * (r.get("pa", 0) or 0) * self.runs_per_woba
                a["po_raa"] += v
                side = str(r.get("side") or "")
                fallback_cid = str(g.get(f"{side}_club_id") or "") if side in ("away", "home") else ""
                cid = str(r.get("club_id") or fallback_cid or "")
                if cid and cid in a["clubs"]:
                    a["clubs"][cid]["value"] += v
        return agg

    def aggregate_pitchers(self) -> dict[str, dict[str, Any]]:
        agg: dict[str, dict[str, Any]] = {}
        fields = ("outs", "er", "r", "h", "hr", "bb", "ibb", "hbp", "so", "w", "l", "sv", "hld", "g")

        def ensure(pid: str) -> dict[str, Any]:
            if pid not in agg:
                agg[pid] = {
                    **{f: 0 for f in fields},
                    "seasons": set(),
                    "fip_num": 0.0,
                    "fip_den": 0.0,
                    "rs": 0.0,
                    "po_rs": 0.0,
                    "po": {"g": set(), "outs": 0, "er": 0, "r": 0, "h": 0, "hr": 0, "bb": 0, "hbp": 0, "so": 0, "w": 0, "l": 0, "sv": 0},
                    "latest": None,
                    "clubs": defaultdict(lambda: {"outs": 0, "value": 0.0, "seasons": set(), "fields": defaultdict(float)}),
                }
            return agg[pid]

        for r in self.pitcher_rows:
            pid = self.rid(r.get("player_id"))
            if not pid:
                continue
            a = ensure(pid)
            for f in fields:
                a[f] += r.get(f, 0) or 0
            outs = r.get("outs", 0) or 0
            yr = r.get("season")
            a["seasons"].add(int(yr))
            fip = self._fip7_for_pitcher_row(r)
            val = 0.0
            if fip is not None and outs > 0:
                fip7, lg_era = fip
                a["fip_num"] += fip7 * outs
                a["fip_den"] += outs
                val = (lg_era - fip7) * outs / 21.0
                a["rs"] += val
            cid = str(r.get("club_id") or "")
            if cid:
                c = a["clubs"][cid]
                c["outs"] += outs
                c["value"] += val
                c["seasons"].add(int(yr))
                cf = c["fields"]
                for f in fields:
                    cf[f] += r.get(f, 0) or 0
            latest = a["latest"]
            if latest is None or int(yr) > latest["season"] or (int(yr) == latest["season"] and outs > latest["outs"]):
                a["latest"] = {
                    "season": int(yr), "team": r.get("team") or "", "club_id": cid,
                    "name": r.get("name") or "", "outs": outs, "league": r.get("league_name") or "",
                }

        # 포스트시즌 투구 (몰수/기권 · 미종료 시즌 제외 · side 기반 club_id 폴백)
        allowed = set(self.seasons)
        for r in self.playoff.get("pitching") or []:
            pid = self.rid(r.get("player_id"))
            g = self.po_games.get(r.get("game_idx"))
            if not pid or not g:
                continue
            try:
                g_yr = int(g.get("season"))
            except (TypeError, ValueError):
                continue
            if g_yr not in allowed or is_excluded_season(g_yr) or is_forfeit_game(g):
                continue
            a = ensure(pid)
            p = a["po"]
            p["g"].add(r.get("game_idx"))
            outs = r.get("outs", 0) or 0
            for f in ("outs", "er", "r", "h", "hr", "bb", "hbp", "so"):
                p[f] += r.get(f, 0) or 0
            res = r.get("result")
            if res == "승":
                p["w"] += 1
            elif res == "패":
                p["l"] += 1
            elif res == "세":
                p["sv"] += 1
            fip = self._fip7_for_po_row(r, g)
            if fip is not None and outs > 0:
                fip7, lg_era = fip
                v = (lg_era - fip7) * outs / 21.0
                a["po_rs"] += v
                side = str(r.get("side") or "")
                fallback_cid = str(g.get(f"{side}_club_id") or "") if side in ("away", "home") else ""
                cid = str(r.get("club_id") or fallback_cid or "")
                if cid and cid in a["clubs"]:
                    a["clubs"][cid]["value"] += v
        return agg

    # ── 5) 점수 ─────────────────────────────────────────────────────────────
    @staticmethod
    def _z(v: float, mean: float, sd: float, lo: float, hi: float) -> float:
        if sd <= 0:
            return 0.0
        return max(lo, min(hi, (v - mean) / sd))

    @staticmethod
    def _logistic100(raw: float) -> float:
        return round(100.0 / (1.0 + math.exp(-raw)), 1)

    def build_legends(
        self,
        bat_agg: dict[str, dict[str, Any]],
        pit_agg: dict[str, dict[str, Any]],
        gg_wins: dict[str, list[str]],
        b_titles: dict[str, list[str]],
        p_titles: dict[str, list[str]],
    ) -> dict[str, Any]:
        pm = self.players_meta

        def name_of(pid: str, latest: dict[str, Any] | None) -> str:
            return (pm.get(pid) or {}).get("name") or (latest or {}).get("name") or "이름 미상"

        # ── 타자 풀 ──
        b_pool: list[dict[str, Any]] = []
        for pid, a in bat_agg.items():
            if a["pa"] < BATTER_MIN_PA:
                continue
            adj = a["adj_num"] / a["adj_den"] if a["adj_den"] > 0 else self.woba_ref
            rel = a["pa"] / (a["pa"] + EB_WOBA_SHRINK_K_CAREER)
            eb = EB_WOBA_CAREER_MEAN + rel * (adj - EB_WOBA_CAREER_MEAN)
            gg = gg_wins.get(pid, [])
            titles = b_titles.get(pid, [])
            b_pool.append(
                {
                    "playerId": pid,
                    "a": a,
                    "ebWoba": eb,
                    "value": a["raa"] + a["po_raa"],
                    "gg": gg,
                    "titles": titles,
                    "awards": GG_WEIGHT * len(gg) + TITLE_WEIGHT * len(titles),
                }
            )
        b_vals = [x["value"] for x in b_pool]
        b_rates = [x["ebWoba"] for x in b_pool]
        b_aws = [x["awards"] for x in b_pool]
        bv = (statistics.mean(b_vals), statistics.pstdev(b_vals))
        br = (statistics.mean(b_rates), statistics.pstdev(b_rates))
        ba = (statistics.mean(b_aws), statistics.pstdev(b_aws))
        for x in b_pool:
            raw = (
                HOF_WEIGHTS["value"] * self._z(x["value"], *bv, -3.0, 4.5)
                + HOF_WEIGHTS["rate"] * self._z(x["ebWoba"], *br, -3.0, 3.5)
                + HOF_WEIGHTS["awards"] * self._z(x["awards"], *ba, -2.0, 5.0)
            )
            x["hofScore"] = self._logistic100(raw)
            x["raw"] = raw
        b_pool.sort(key=lambda x: (-x["hofScore"], -x["value"], x["playerId"]))
        b_top = b_pool[:TOP_N]

        def main_club(a: dict[str, Any], metric: str) -> tuple[str, str]:
            """주 소속 구단 = 통산 최다 출전(타석/아웃) 구단. 없으면 최근 소속."""
            clubs = a["clubs"]
            if clubs:
                cid = sorted(clubs.items(), key=lambda kv: (-(kv[1].get(metric) or 0), kv[0]))[0][0]
                if (clubs[cid].get(metric) or 0) > 0:
                    return cid, self.club_display(cid, (a["latest"] or {}).get("team") or "")
            latest = a["latest"] or {}
            cid = str(latest.get("club_id") or "")
            return cid, (self.club_display(cid, latest.get("team") or "") if cid else (latest.get("team") or ""))

        batters_out: list[dict[str, Any]] = []
        for rank, x in enumerate(b_top, start=1):
            a = x["a"]
            latest = a["latest"] or {}
            club_id, team_name = main_club(a, "pa")
            ab = a["ab"]
            obp_den = ab + a["bb"] + a["hbp"] + a["sf"]
            obp = (a["h"] + a["bb"] + a["hbp"]) / obp_den if obp_den > 0 else 0.0
            tb = max(0, a["h"] - a["d2"] - a["d3"] - a["hr"]) + 2 * a["d2"] + 3 * a["d3"] + 4 * a["hr"]
            slg = tb / ab if ab > 0 else 0.0
            po = a["po"]
            pab = po["ab"]
            p_obp_den = pab + po["bb"] + po["hbp"] + po["sf"]
            p_obp = (po["h"] + po["bb"] + po["hbp"]) / p_obp_den if p_obp_den > 0 else 0.0
            p_tb = max(0, po["h"] - po["d2"] - po["d3"] - po["hr"]) + 2 * po["d2"] + 3 * po["d3"] + 4 * po["hr"]
            p_slg = p_tb / pab if pab > 0 else 0.0
            seasons = sorted(a["seasons"])
            batters_out.append(
                {
                    "rank": rank,
                    "playerId": x["playerId"],
                    "name": name_of(x["playerId"], latest),
                    "team": team_name,
                    "clubId": club_id,
                    "lastTeam": latest.get("team") or "",
                    "lastClubId": latest.get("club_id") or "",
                    "firstSeason": seasons[0] if seasons else None,
                    "lastSeason": seasons[-1] if seasons else None,
                    "seasonsCount": len(seasons),
                    "g": a["g"],
                    "pa": a["pa"],
                    "ab": ab,
                    "h": a["h"],
                    "d2": a["d2"],
                    "d3": a["d3"],
                    "hr": a["hr"],
                    "rbi": a["rbi"],
                    "r": a["r"],
                    "bb": a["bb"],
                    "hbp": a["hbp"],
                    "so": a["so"],
                    "sb": a["sb"],
                    "avg": _round(a["h"] / ab if ab > 0 else 0.0),
                    "obp": _round(obp),
                    "slg": _round(slg),
                    "ops": _round(obp + slg),
                    "ebWoba": _round(x["ebWoba"]),
                    "raa": _round(a["raa"], 1),
                    "poRaa": _round(a["po_raa"], 1),
                    "value": _round(x["value"], 1),
                    "ggCount": len(x["gg"]),
                    "gg": x["gg"],
                    "titleCount": len(x["titles"]),
                    "titles": x["titles"],
                    "po": {
                        "g": len(po["g"]),
                        "pa": po["pa"],
                        "ab": po["ab"],
                        "h": po["h"],
                        "hr": po["hr"],
                        "rbi": po["rbi"],
                        "r": po["r"],
                        "sb": po["sb"],
                        "avg": _round(po["h"] / pab if pab > 0 else 0.0),
                        "ops": _round(p_obp + p_slg),
                    },
                    "hofScore": x["hofScore"],
                }
            )

        # ── 투수 풀 ──
        p_pool: list[dict[str, Any]] = []
        for pid, a in pit_agg.items():
            if a["outs"] < PITCHER_MIN_OUTS:
                continue
            era7 = a["er"] * 21.0 / a["outs"] if a["outs"] > 0 else 0.0
            # FIP 표본(fip_den)이 0 이면 0.00 이 아니라 ERA7 로 폴백 (허구의 완벽 수치 방지)
            fip7 = a["fip_num"] / a["fip_den"] if a["fip_den"] > 0 else era7
            gg = gg_wins.get(pid, [])
            titles = p_titles.get(pid, [])
            p_pool.append(
                {
                    "playerId": pid,
                    "a": a,
                    "fip7": fip7,
                    "era7": era7,
                    "value": a["rs"] + a["po_rs"],
                    "gg": gg,
                    "titles": titles,
                    "awards": GG_WEIGHT * len(gg) + TITLE_WEIGHT * len(titles),
                }
            )
        p_vals = [x["value"] for x in p_pool]
        p_rates = [x["fip7"] for x in p_pool]
        p_aws = [x["awards"] for x in p_pool]
        pv = (statistics.mean(p_vals), statistics.pstdev(p_vals))
        pr = (statistics.mean(p_rates), statistics.pstdev(p_rates))
        pa = (statistics.mean(p_aws), statistics.pstdev(p_aws))
        for x in p_pool:
            # FIP7 은 낮을수록 좋음 → 부호 반전 z
            z_rate = self._z(-x["fip7"], -pr[0], pr[1], -3.0, 3.5)
            raw = (
                HOF_WEIGHTS["value"] * self._z(x["value"], *pv, -3.0, 4.5)
                + HOF_WEIGHTS["rate"] * z_rate
                + HOF_WEIGHTS["awards"] * self._z(x["awards"], *pa, -2.0, 5.0)
            )
            x["hofScore"] = self._logistic100(raw)
            x["raw"] = raw
        p_pool.sort(key=lambda x: (-x["hofScore"], -x["value"], x["playerId"]))
        p_top = p_pool[:TOP_N]

        pitchers_out: list[dict[str, Any]] = []
        for rank, x in enumerate(p_top, start=1):
            a = x["a"]
            latest = a["latest"] or {}
            po = a["po"]
            seasons = sorted(a["seasons"])
            p_club_id, p_team_name = main_club(a, "outs")
            pitchers_out.append(
                {
                    "rank": rank,
                    "playerId": x["playerId"],
                    "name": name_of(x["playerId"], latest),
                    "team": p_team_name,
                    "clubId": p_club_id,
                    "lastTeam": latest.get("team") or "",
                    "lastClubId": latest.get("club_id") or "",
                    "firstSeason": seasons[0] if seasons else None,
                    "lastSeason": seasons[-1] if seasons else None,
                    "seasonsCount": len(seasons),
                    "g": a["g"],
                    "outs": a["outs"],
                    "ip": _ip_str(a["outs"]),
                    "era7": _round(x["era7"], 2),
                    "fip7": _round(x["fip7"], 2),
                    "whip": _round((a["h"] + a["bb"]) * 3.0 / a["outs"] if a["outs"] > 0 else None, 2),
                    "w": a["w"],
                    "l": a["l"],
                    "sv": a["sv"],
                    "hld": a["hld"],
                    "so": a["so"],
                    "bb": a["bb"],
                    "hr": a["hr"],
                    "rs": _round(a["rs"], 1),
                    "poRs": _round(a["po_rs"], 1),
                    "value": _round(x["value"], 1),
                    "ggCount": len(x["gg"]),
                    "gg": x["gg"],
                    "titleCount": len(x["titles"]),
                    "titles": x["titles"],
                    "po": {
                        "g": len(po["g"]),
                        "outs": po["outs"],
                        "ip": _ip_str(po["outs"]),
                        "era7": _round(po["er"] * 21.0 / po["outs"] if po["outs"] > 0 else None, 2),
                        "so": po["so"],
                        "bb": po["bb"],
                        "w": po["w"],
                        "l": po["l"],
                        "sv": po["sv"],
                    },
                    "hofScore": x["hofScore"],
                }
            )

        return {
            "batters": batters_out,
            "pitchers": pitchers_out,
            "pools": {
                "batters": {
                    "count": len(b_pool),
                    "valueMean": round(bv[0], 1),
                    "valueSd": round(bv[1], 1),
                    "rateMean": round(br[0], 4),
                    "rateSd": round(br[1], 4),
                    "awardsMean": round(ba[0], 2),
                    "awardsSd": round(ba[1], 2),
                },
                "pitchers": {
                    "count": len(p_pool),
                    "valueMean": round(pv[0], 1),
                    "valueSd": round(pv[1], 1),
                    "rateMean": round(pr[0], 2),
                    "rateSd": round(pr[1], 2),
                    "awardsMean": round(pa[0], 2),
                    "awardsSd": round(pa[1], 2),
                },
            },
        }

    # ── 6) 구단별 프랜차이즈 스타 ────────────────────────────────────────────
    def build_clubs(
        self,
        bat_agg: dict[str, dict[str, Any]],
        pit_agg: dict[str, dict[str, Any]],
        gg_wins: dict[str, list[str]],
        b_titles: dict[str, list[str]],
        p_titles: dict[str, list[str]],
    ) -> list[dict[str, Any]]:
        pm = self.players_meta

        # 2026 참가 구단 (리그별)
        active: dict[str, dict[str, str]] = self.active_2026
        lineage_by_id = self.lineage_by_id

        def lineage_league(cid: str) -> str:
            c = lineage_by_id.get(cid)
            if not c:
                return ""
            champs = c.get("championships") or []
            for ch in sorted(champs, key=lambda x: int(x.get("season") or 0), reverse=True):
                fam = _fam(ch.get("league") or ch.get("label"))
                if fam in ("북원", "영서"):
                    return fam
            return ""

        targets: dict[str, dict[str, Any]] = {}
        for cid, info in active.items():
            c = lineage_by_id.get(cid) or {}
            targets[cid] = {
                "clubId": cid,
                "name": info["name"],
                "league": info["league"],
                "group": "active",
                "active2026": True,
                "champCount": int(c.get("champCount") or 0),
                "runnerUpCount": int(c.get("runnerUpCount") or 0),
                "firstSeason": c.get("firstSeason"),
                "lastSeason": c.get("lastSeason") or "2026",
                "renamed": bool(c.get("renamed")),
                "names": c.get("names") or [info["name"]],
            }
        for cid, c in lineage_by_id.items():
            if cid in targets:
                continue
            if int(c.get("champCount") or 0) <= 0:
                continue  # 역대 우승 명문 구단만 추가
            runs = c.get("runs") or []
            nm = runs[-1]["name"] if runs else (c.get("name") or cid)
            targets[cid] = {
                "clubId": cid,
                "name": nm,
                "league": lineage_league(cid),
                "group": "legacy",
                "active2026": False,
                "champCount": int(c.get("champCount") or 0),
                "runnerUpCount": int(c.get("runnerUpCount") or 0),
                "firstSeason": c.get("firstSeason"),
                "lastSeason": c.get("lastSeason"),
                "renamed": bool(c.get("renamed")),
                "names": c.get("names") or [nm],
            }

        def name_of(pid: str) -> str:
            pm_name = (pm.get(pid) or {}).get("name")
            if pm_name:
                return str(pm_name)
            # players_meta 에 없는 선수는 시즌표 최신 이름으로 폴백
            b_latest = (bat_agg.get(pid) or {}).get("latest") or {}
            if b_latest.get("name"):
                return str(b_latest["name"])
            p_latest = (pit_agg.get(pid) or {}).get("latest") or {}
            if p_latest.get("name"):
                return str(p_latest["name"])
            return "이름 미상"

        # 구단별 후보 모으기 — 타자
        b_cands: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for pid, a in bat_agg.items():
            for cid, c in a["clubs"].items():
                if cid not in targets or c["pa"] <= 0:
                    continue
                ab = c["fields"]["ab"]
                h = c["fields"]["h"]
                bb = c["fields"]["bb"]
                hbp = c["fields"]["hbp"]
                sf = c["fields"]["sf"]
                tb = max(0, h - c["fields"]["d2"] - c["fields"]["d3"] - c["fields"]["hr"]) + 2 * c["fields"]["d2"] + 3 * c["fields"]["d3"] + 4 * c["fields"]["hr"]
                obp = (h + bb + hbp) / (ab + bb + hbp + sf) if (ab + bb + hbp + sf) > 0 else 0.0
                slg = tb / ab if ab > 0 else 0.0
                seasons = sorted(c["seasons"])
                b_cands[cid].append(
                    {
                        "playerId": pid,
                        "name": name_of(pid),
                        "type": "BATTER",
                        "seasons": f"{seasons[0]}–{seasons[-1]}" if seasons and seasons[0] != seasons[-1] else str(seasons[0]) if seasons else "",
                        "seasonsCount": len(seasons),
                        "pa": int(c["pa"]),
                        "avg": _round(h / ab if ab > 0 else 0.0),
                        "ops": _round(obp + slg),
                        "hr": int(c["fields"]["hr"]),
                        "rbi": int(c["fields"]["rbi"]),
                        "r": int(c["fields"]["r"]),
                        "sb": int(c["fields"]["sb"]),
                        "h": int(h),
                        "value": _round(c["value"], 1),
                        "ggCount": len(gg_wins.get(pid, [])),
                        "titleCount": len(b_titles.get(pid, [])),
                    }
                )

        # 구단별 후보 — 투수
        p_cands: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for pid, a in pit_agg.items():
            for cid, c in a["clubs"].items():
                if cid not in targets or c["outs"] <= 0:
                    continue
                outs = c["outs"]
                f = c["fields"]
                seasons = sorted(c["seasons"])
                era7 = f["er"] * 21.0 / outs if outs > 0 else None
                whip = (f["h"] + f["bb"]) * 3.0 / outs if outs > 0 else None
                p_cands[cid].append(
                    {
                        "playerId": pid,
                        "name": name_of(pid),
                        "type": "PITCHER",
                        "seasons": f"{seasons[0]}–{seasons[-1]}" if seasons and seasons[0] != seasons[-1] else str(seasons[0]) if seasons else "",
                        "seasonsCount": len(seasons),
                        "outs": int(outs),
                        "ip": _ip_str(int(outs)),
                        "era7": _round(era7, 2),
                        "whip": _round(whip, 2),
                        "so": int(f["so"]),
                        "w": int(f["w"]),
                        "l": int(f["l"]),
                        "sv": int(f["sv"]),
                        "g": int(f["g"]),
                        "value": _round(c["value"], 1),
                        "ggCount": len(gg_wins.get(pid, [])),
                        "titleCount": len(p_titles.get(pid, [])),
                    }
                )

        def pick(cands: list[dict[str, Any]], min_metric: str, min_val: int) -> dict[str, Any] | None:
            if not cands:
                return None
            qualified = [c for c in cands if c[min_metric] >= min_val]
            pool = qualified if qualified else cands
            return sorted(pool, key=lambda c: (-(c["value"] or 0), -c[min_metric], c["playerId"]))[0]

        out: list[dict[str, Any]] = []
        for cid, t in targets.items():
            batter = pick(b_cands.get(cid, []), "pa", CLUB_BATTER_MIN_PA)
            pitcher = pick(p_cands.get(cid, []), "outs", CLUB_PITCHER_MIN_OUTS)
            out.append(
                {
                    **t,
                    "batter": batter,
                    "pitcher": pitcher,
                }
            )
        # 정렬: 활성 → 리그(북원/영서) → 우승 횟수 → 최근 시즌 → 이름
        league_order = {"북원": 0, "영서": 1}
        out.sort(
            key=lambda c: (
                0 if c["group"] == "active" else 1,
                league_order.get(c["league"], 2),
                -(c["champCount"] or 0),
                -int(c.get("lastSeason") or 0),
                c["name"],
            )
        )
        return out

    # ── build ───────────────────────────────────────────────────────────────
    def build(self) -> dict[str, Any]:
        self.build_woba_baselines()
        self.build_pitcher_baselines()

        gg_wins = self.build_gold_glove_wins()
        b_titles, p_titles = self.build_titles()
        bat_agg = self.aggregate_batters()
        pit_agg = self.aggregate_pitchers()
        legends = self.build_legends(bat_agg, pit_agg, gg_wins, b_titles, p_titles)
        clubs = self.build_clubs(bat_agg, pit_agg, gg_wins, b_titles, p_titles)

        now = datetime.now(KST).isoformat(timespec="seconds")
        payload = {
            "meta": {
                "version": 1,
                "generatedAt": now,
                "generatedBy": "scripts/build_hall_of_fame.py",
                "title": "원주 야구 명예의 전당",
                "basisLabel": f"{self.season_range[0]}~{self.season_range[1]} 전체 시즌 기준 (몰수 제외)",
                "subBasisLabel": f"골든글러브 {self.season_range[0]}~{self.season_range[1]} 19시즌 · 포스트시즌 {self.po_seasons[0] if self.po_seasons else PO_SEASON_RANGE[0]}~{self.po_seasons[-1] if self.po_seasons else self.max_season} 합산",
                "seasonRange": list(self.season_range),
                "seasons": [str(y) for y in reversed(self.seasons)],
                "excludedSeasons": sorted(EXCLUDED_SEASONS),
                "forfeitExcluded": True,
                "playoffSeasons": [str(y) for y in reversed(self.po_seasons)] if self.po_seasons else [],
                "playoffSeasonRange": [PO_SEASON_RANGE[0], self.po_seasons[-1] if self.po_seasons else self.max_season],
                "qualification": {
                    "batterMinPa": BATTER_MIN_PA,
                    "pitcherMinOuts": PITCHER_MIN_OUTS,
                    "pitcherMinIp": _ip_str(PITCHER_MIN_OUTS),
                    "clubBatterMinPa": CLUB_BATTER_MIN_PA,
                    "clubPitcherMinOuts": CLUB_PITCHER_MIN_OUTS,
                },
                "score": {
                    "weights": dict(HOF_WEIGHTS),
                    "ggWeight": GG_WEIGHT,
                    "titleWeight": TITLE_WEIGHT,
                    "method": "55% 누적 가치 + 25% 통산 효율(EB-wOBA / FIP7) + 20% 수상(골든글러브·타이틀) → 자격 풀 z-score 합산 후 0~100 로지스틱",
                },
                "constants": {
                    "wobaRef": round(self.woba_ref, 5),
                    "runsPerWoba": self.runs_per_woba,
                    "ebWobaCareerMean": EB_WOBA_CAREER_MEAN,
                    "ebWobaCareerSd": EB_WOBA_CAREER_SD,
                    "ebWobaCareerShrinkK": EB_WOBA_SHRINK_K_CAREER,
                },
                "notes": [
                    "2010 시즌은 북원리그(일요리그) 공식 시즌표만 있어 그대로 집계했습니다(2010 영서리그 기록 없음).",
                    "몰수·기권 경기는 공식 시즌표에 반영되지 않으며 별도 집계에서도 제외했습니다.",
                    "2011시즌 별도 운영된 '토요리그'는 타이틀 산정(북원·영서 계열)에서 제외했습니다.",
                    "포스트시즌(2011~2026) 기록은 공식 시즌과 분리해 표시하고 누적 가치에만 합산했습니다.",
                    "구단별 프랜차이즈 스타는 team_lineage.json 의 club_id 계보(개명 병합) 기준입니다.",
                ],
            },
            "legends": legends,
            "clubs": clubs,
        }
        if not self.quiet:
            self._print_report(payload)
        return payload

    def _print_report(self, payload: dict[str, Any]) -> None:
        meta = payload["meta"]
        print("=" * 96)
        print(f"원주 야구 명예의 전당 — {meta['basisLabel']}")
        print(f"  · 자격 풀: 타자 {payload['legends']['pools']['batters']['count']}명(≥{BATTER_MIN_PA}타석) · 투수 {payload['legends']['pools']['pitchers']['count']}명(≥{PITCHER_MIN_OUTS}아웃)")
        print(f"  · wOBA 기준 {meta['constants']['wobaRef']} · 포스트시즌 {meta['playoffSeasons'][-1]}~{meta['playoffSeasons'][0]}")
        print("-" * 96)
        print("[타자 TOP 10]")
        for b in payload["legends"]["batters"]:
            print(
                f"  {b['rank']:>2}. {b['name']:<6} ({b['team']}) 지수 {b['hofScore']:>5.1f} | EB-wOBA {b['ebWoba']:.3f} · 가치 {b['value']:>6.1f}"
                f" · {b['pa']}타석 {b['hr']}홈런 {b['rbi']}타점 · GG {b['ggCount']} 타이틀 {b['titleCount']} · {b['firstSeason']}~{b['lastSeason']}"
            )
        print("[투수 TOP 10]")
        for p in payload["legends"]["pitchers"]:
            print(
                f"  {p['rank']:>2}. {p['name']:<6} ({p['team']}) 지수 {p['hofScore']:>5.1f} | FIP7 {p['fip7']:.2f} ERA7 {p['era7']:.2f}"
                f" · 가치 {p['value']:>6.1f} · {p['ip']}이닝 {p['so']}K {p['w']}승 · GG {p['ggCount']} 타이틀 {p['titleCount']}"
            )
        print("-" * 96)
        print(f"[구단별 프랜차이즈 스타] 활성 {sum(1 for c in payload['clubs'] if c['group'] == 'active')} · 명문 {sum(1 for c in payload['clubs'] if c['group'] == 'legacy')}")
        for c in payload["clubs"]:
            bt = c["batter"]
            pt = c["pitcher"]
            bt_s = f"{bt['name']} (가치 {bt['value']}, {bt['pa']}타석, OPS {bt['ops']})" if bt else "—"
            pt_s = f"{pt['name']} (가치 {pt['value']}, {pt['ip']}이닝, ERA {pt['era7']})" if pt else "—"
            print(f"  #{c['clubId']:<6} {c['name']:<16} [{c['league'] or '—'}|{'활성' if c['active2026'] else '명문'} 우승{c['champCount']}] 타자 {bt_s} / 투수 {pt_s}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build public/data/games/hall_of_fame.json")
    parser.add_argument("--out", default=str(OUT_PATH))
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()

    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = ROOT / out_path

    try:
        builder = Builder(quiet=args.quiet)
        payload = builder.build()
    except Exception as exc:  # noqa: BLE001 - Fail-Closed
        print(f"❌ hall_of_fame 빌드 중단: {exc}", file=sys.stderr)
        return 1

    # Fail-Closed: 레전드 · 구단이 비면 기존 파일을 덮어쓰지 않는다.
    legends = payload.get("legends") or {}
    if not (legends.get("batters") or []) or not (legends.get("pitchers") or []) or not (payload.get("clubs") or []):
        print("❌ hall_of_fame 결과 레전드/구단 0건 — 기존 파일을 덮어쓰지 않습니다.", file=sys.stderr)
        return 1

    out_path.parent.mkdir(parents=True, exist_ok=True)

    def _strip_ts(p: Any) -> Any:
        if not isinstance(p, dict):
            return p
        q = dict(p)
        m = dict(q.get("meta") or {})
        m.pop("generatedAt", None)
        q["meta"] = m
        return q

    if out_path.exists():
        try:
            old = json.loads(out_path.read_text(encoding="utf-8"))
        except (ValueError, OSError):
            old = None
        if old is not None and _strip_ts(old) == _strip_ts(payload):
            print(f"[noop] hall_of_fame 변경 없음 — {out_path.relative_to(ROOT)}")
            return 0

    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    tmp = out_path.with_name(out_path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, out_path)
    print(f"wrote {out_path.relative_to(ROOT)} ({len(text.encode('utf-8')) / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
