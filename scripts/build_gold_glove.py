#!/usr/bin/env python3
"""Build the season × league × position Golden Glove bundle (GG-Score).

Reads official season tables (2008~2026, **2010 제외**) + boxscore game rows and
writes `public/data/games/gold_glove.json` — one compact, lazy-loaded JSON file
used by the "🥇 골든글러브" tab.

원주시야구소프트볼협회 공식 규정 (config/league-rules.json, 2026-02-28 개정, lig_idx=146)
  · 리그 구분: 북원리그(2부, group 37) / 영서리그(3부, group 38) — 각 리그 내 경기만 산정
    (2011시즌 별도 운영된 '토요리그'는 북원/영서 어느 리그에도 속하지 않아 제외)
  · 규정타석: 해당 시즌 해당 리그 팀 정식경기 수 × 2.0 (`qualifiedMultiplier: 2`)
  · 규정이닝: 팀 정식경기 수 × 2.0 이닝(× 6아웃) AND
              등판 ≥ floor(팀 경기 수 × 0.5) (`eraMinAppearanceRatio: 0.5`, 제10조 4항 ③)
  · 리그 경기만 산정: 2010 시즌(공식 시즌표 없음), 몰수/0행 경기 제외
  · 동률 타이브레이커: `tieBreakers` (타자 pa_desc/ab_desc/g_desc, 투수 outs_desc/w_desc/so_desc)
  · 영서리그 프로 출신 수상 제외(`excludeProFromAwards: true`)는 원천 데이터에
    프로 경력 플래그(`is_pro_background`)가 전무해 적용 불가 → UI 각주로 명시.

GG-Score (0~100, 수리통계 모형 — 골든글러브는 협회 공식 요강에 없어 자체 산정)
  Off (타자): 시즌·리그(부) 평균 대비 OPS+ 꼴의 정규화 OPS
       X_i = OBP_i/OBP_league + SLG_i/SLG_league (리그 평균 = 2.0)
       Normal-Normal Empirical Bayes: d_i ~ N(0, τ_s² + c/PA_i)
       λ_i = PA_i/(PA_i + K_s),  x̂_i = 2 + λ_i·d_i,  z_rate_i = λ_i·d_i/τ_s
       누적 기여: cum_i = (x̂_i−2) × PA_i → z_cum (시즌 규정타석 후보 표준화)
       z_off = 0.65·z_rate + 0.35·z_cum,  Off = 50 + 50·tanh(0.6·z_off)
  Def (야수): build_lineup_defense.py 의 포지션별 Gamma-Poisson EB 실책률
       λ̂ = (e + K_pos·μ_pos)/(g + K_pos),  EDRS = −(λ̂ − μ_pos)·R_per_E·exposure
       (exposure = 타구 기회/리그 평균 기회; 2008~2026 전체 박스스코어 `pas` ROE 파싱)
       z_def = (EDRS − 포지션 후보 평균)/SD,  Def = 50 + 50·tanh(0.55·z_def)
  P (투수): ERA7·FIP7·K−BB% 를 각각 EB 수축(λ = n/(n+K_m)) 한 뒤 규정 후보 표준화
       + 이닝(outs) 기여 → z_pitch = 0.35·z_era + 0.30·z_fip + 0.15·z_kbb + 0.20·z_ip
       Pitch = 50 + 50·tanh(0.6·z_pitch);  GG = 0.85·Pitch + 0.15·Def_P
  포지션 가중 (공격:수비)
       DH 100:0 · 1B/LF/CF/RF 70:30 · C/2B/3B/SS 60:40 · P 투구 85 : 수비 15

선수-시즌-리그당 대표 포지션 1개만 인정(싹쓸이 방지): 박스스코어 선발 출전 최다 포지션
(투수는 game_pit 선발 등판), 최다 출전이 동률이면 GG-Score 가 높은 포지션 우선.
규정 충족자가 0명인 포지션은 억지로 채우지 않고 빈 배열([])로 저장한다.

Usage
  python3 scripts/build_gold_glove.py
  python3 scripts/build_gold_glove.py --quiet
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import is_excluded_season, is_forfeit_game, is_regular_league_game  # noqa: E402

OUT = ROOT / "data" / "out"
OUT_GAMES = OUT / "games"
PUB_GAMES = ROOT / "public" / "data" / "games"
OUT_PATH = PUB_GAMES / "gold_glove.json"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"
RULES_PATH = ROOT / "config" / "league-rules.json"

EXCLUDED_SEASONS = {2010}
SEASON_FILE_RE = re.compile(r"^games_(\d{4})\.json$")
KST = timezone(timedelta(hours=9))


def discover_seasons() -> list[int]:
    """`data/out/games/games_*.json` 에서 시즌을 동적으로 탐색한다 (2027+ 자동 반영, 2010 제외)."""
    years: set[int] = set()
    if OUT_GAMES.exists():
        for fp in OUT_GAMES.glob("games_*.json"):
            m = SEASON_FILE_RE.match(fp.name)
            if not m:
                continue
            yr = int(m.group(1))
            if yr in EXCLUDED_SEASONS or is_excluded_season(yr):
                continue
            years.add(yr)
    return sorted(years) or [y for y in range(2008, 2027) if y not in EXCLUDED_SEASONS]


SEASONS = discover_seasons()

# 리그 정의 (config/league-rules.json 의 37/38 과 동일)
LEAGUES = [
    {"id": "bukwon", "name": "북원리그", "division": "2부", "groupCode": "37", "key": "북원"},
    {"id": "yeongseo", "name": "영서리그", "division": "3부", "groupCode": "38", "key": "영서"},
]
LEAGUE_BY_KEY = {lg["key"]: lg for lg in LEAGUES}

# 표시·저장 순서 (프런트엔드 GoldGloveView 와 동일)
POSITIONS = ["P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"]
POS_INDEX = {p: i for i, p in enumerate(POSITIONS)}
BATTING_POSITIONS = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"]
DEF_POS = {"C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "P"}

# 포지션별 공격:수비 가중치 (P 는 투구:수비 안정성)
WEIGHTS: dict[str, tuple[float, float]] = {
    "P": (0.85, 0.15),
    "C": (0.60, 0.40),
    "1B": (0.70, 0.30),
    "2B": (0.60, 0.40),
    "3B": (0.60, 0.40),
    "SS": (0.60, 0.40),
    "LF": (0.70, 0.30),
    "CF": (0.70, 0.30),
    "RF": (0.70, 0.30),
    "DH": (1.00, 0.00),
}

TOP_N = 3  # 수상자 + 2명 후보
# 포지션 자격 최소 선발 출전(규정타석·규정이닝은 협회 공식 규정 그대로 적용)
POS_MIN_STARTS = {"DH": 2}
DEFAULT_MIN_STARTS = 3

# 수비 EB 상수 (build_lineup_defense.py 와 동일)
K_POS_MIN = 10.0
K_POS_MAX = 80.0

# GG-Score 스케일 상수
SCALE_OFF = 0.60
SCALE_DEF = 0.55
SCALE_PIT = 0.60

RAW_TO_POS = {
    "포": "C",
    "一": "1B",
    "일": "1B",
    "二": "2B",
    "이": "2B",
    "三": "3B",
    "삼": "3B",
    "유": "SS",
    "좌": "LF",
    "중": "CF",
    "우": "RF",
    "투": "P",
    "지": "DH",
}


# ── 유틸 ────────────────────────────────────────────────────────────────────
def load_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def r1(x: float) -> float:
    return round(float(x) + 1e-12, 1)


def r2(x: float) -> float:
    return round(float(x) + 1e-12, 2)


def r3(x: float) -> float:
    return round(float(x) + 1e-12, 3)


def clip(x: float, lo: float, hi: float) -> float:
    return lo if x < lo else hi if x > hi else x


def league_of_text(text: str | None) -> str | None:
    """리그 라벨 → 계열 id. 영서의 클래식/챌린저/챌린지(첼린저 포함)를 하나로 통일한다."""
    n = text or ""
    if "북원" in n:
        return "bukwon"
    if "영서" in n or "클래식" in n or "챌린저" in n or "챌린지" in n or "첼린저" in n:
        return "yeongseo"
    return None


def league_of_row(r: dict) -> str | None:
    return league_of_text(r.get("league_name"))


def league_of_game(g: dict) -> str | None:
    return league_of_text(str(g.get("league_label") or "") + "|" + str(g.get("league_norm") or ""))


def fmt_ip(outs: int) -> str:
    return f"{outs // 3}.{outs % 3}"


def resolve_factory(aliases: dict[str, str]):
    def resolve(pid: Any) -> str:
        p = str(pid or "")
        return aliases.get(p, p)

    return resolve


def is_error_event(pa: Any) -> bool:
    """ROE(실책출루) 이벤트 여부.

    - `pa[1] == "ROE"` 이면 실책 이벤트.
    - `pa[5]` 대괄호 코드는 **실제 실책 코드 `^E[1-9]`** (예: `E5-3`, `E6-3`, `E2`) 만 허용한다.
      비실책 대괄호 토큰(`W`·`P`·`p`·`w` 낫아웃, `1루공과`·`포스아웃`, 주루 토큰 등)은 제외
      (2026-12-29 이전 `bool(pa[5])` 조건이 비실책 토큰 51건을 실책으로 오탐).
    - raw 첫 콤마 앞 토큰(outcome)에 '실' 이 있고, 도루실패/도실 같은 주루 이벤트가 아니면 실책.
      (도루실패·도실 이벤트의 '실' 글자가 실책으로 오판되지 않게 차단)
    """
    if not pa or len(pa) < 4:
        return False
    if pa[1] == "ROE":
        return True
    code = pa[5] if len(pa) > 5 else None
    if code and re.match(r"^E[1-9]", str(code).strip()):
        return True
    raw = pa[8] if len(pa) > 8 else ""
    if not isinstance(raw, str):
        return False
    head = raw.split(",", 1)[0]
    if "도루" in head or "도실" in head:
        return False
    return "실" in head


# ── 수비 집계 (리그별, 2008~2026, 2010·몰수·0행 경기 제외) ───────────────────
def defense_season(year: int, league_id: str, resolve) -> dict[str, Any] | None:
    """박스스코어(game_bat_*) 선발 수비수 기준 추정 실책·기회·선발 횟수 집계 (리그 내 경기만).

    - 정규리그만(스테이지·컵대회 제외) · 몰수/기권 제외 · 2010 제외
    - team 분리는 club_id 가 아니라 side(away/home) 기준 — 빈 club_id 충돌 방지
    """
    if year in EXCLUDED_SEASONS or is_excluded_season(year):
        return None
    games = load_json(OUT_GAMES / f"games_{year}.json", []) or []
    league_games = [
        g
        for g in games
        if league_of_game(g) == league_id and is_regular_league_game(g) and not is_forfeit_game(g)
    ]
    if not league_games:
        return None
    forfeit = {int(g["game_idx"]) for g in league_games if is_forfeit_game(g)}
    league_gids = {int(g["game_idx"]) for g in league_games}
    gb = load_json(OUT_GAMES / f"game_bat_{year}.json", []) or []
    gp = load_json(OUT_GAMES / f"game_pit_{year}.json", []) or []

    byg: dict[int, list[dict]] = defaultdict(list)
    for r in gb:
        gid = int(r.get("game_idx") or 0)
        if gid in league_gids:
            byg[gid].append(r)
    pitg: dict[int, list[dict]] = defaultdict(list)
    for r in gp:
        gid = int(r.get("game_idx") or 0)
        if gid in league_gids:
            pitg[gid].append(r)

    starts: Counter = Counter()  # (pid, pos) -> 선발 출전 수
    errc: Counter = Counter()  # (pid, pos) -> 추정 실책
    chc: Counter = Counter()  # (pid, pos) -> 수비 기회
    errgames: dict[tuple[str, str], set[int]] = defaultdict(set)
    lg_den: Counter = Counter()  # pos -> 포지션 선발 경기 수
    lg_attr: Counter = Counter()  # pos -> 귀속 실책
    ch_total: Counter = Counter()  # pos -> 전체 타구 기회
    clubs_seen: set[str] = set()
    valid_games = 0
    skipped_forfeit = 0
    skipped_zero = 0

    for gid, rows in byg.items():
        if gid in forfeit:
            skipped_forfeit += 1
            continue
        sides = ("away", "home")
        rows_by_side: dict[str, list[dict]] = {s: [r for r in rows if str(r.get("side") or "") == s] for s in sides}
        if any(not rows_by_side[s] for s in sides):
            skipped_zero += 1
            continue
        pa_by_side: Counter = Counter()
        for r in rows:
            pa_by_side[str(r.get("side") or "")] += int(r.get("pa") or 0)
        if any(pa_by_side[s] <= 0 for s in sides):
            skipped_zero += 1
            continue
        valid_games += 1
        for r in rows:
            cid = str(r.get("club_id") or "").strip()
            if cid:
                clubs_seen.add(cid)

        starters: dict[str, dict[str, dict]] = {}
        for s in sides:
            smap: dict[str, dict] = {}
            for r in rows_by_side[s]:
                if not r.get("is_starter"):
                    continue
                pos = RAW_TO_POS.get(r.get("position"))
                if not pos or pos == "P":
                    # 투수 선발은 game_pit 에서 별도로 취합(지명타자 경기 포함)
                    continue
                cur = smap.get(pos)
                key = (r.get("sub_order") or 0, r.get("slot") or 99)
                if cur is None or key < (cur.get("sub_order") or 0, cur.get("slot") or 99):
                    smap[pos] = r
            if "P" not in smap:
                prows = [
                    r
                    for r in pitg.get(gid, [])
                    if str(r.get("side") or "") == s and r.get("is_starter")
                ]
                if prows:
                    smap["P"] = min(prows, key=lambda r: (r.get("order_idx") or 99))
            starters[s] = smap

        for s, smap in starters.items():
            for pos, r in smap.items():
                pid = resolve(r.get("player_id"))
                if not pid:
                    continue
                starts[(pid, pos)] += 1
                if pos in DEF_POS:
                    lg_den[pos] += 1

        for r in rows:
            s = str(r.get("side") or "")
            opp = "home" if s == "away" else "away"
            smap = starters.get(opp, {})
            for pa in r.get("pas") or []:
                zone = pa[3] if len(pa) > 3 else None
                if zone not in DEF_POS:
                    continue
                ch_total[zone] += 1
                if zone not in smap:
                    continue
                pid = resolve(smap[zone].get("player_id"))
                if not pid:
                    continue
                chc[(pid, zone)] += 1
                if is_error_event(pa):
                    errc[(pid, zone)] += 1
                    errgames[(pid, zone)].add(gid)
                    lg_attr[zone] += 1

    lg_pos: dict[str, float] = {}
    lg_ch: dict[str, float] = {}
    mu_ch: dict[str, float] = {}
    for pos in POSITIONS:
        if pos == "DH":
            lg_pos[pos] = 0.0
            lg_ch[pos] = 0.0
            mu_ch[pos] = 0.0
            continue
        den = lg_den[pos]
        lg_pos[pos] = (lg_attr[pos] / den) if den else 0.0
        lg_ch[pos] = (ch_total[pos] / den) if den else 0.0
        mu_ch[pos] = (lg_attr[pos] / ch_total[pos]) if ch_total[pos] else 0.0

    return {
        "league": league_id,
        "starts": starts,
        "errc": errc,
        "chc": chc,
        "errgames": errgames,
        "lg_den": lg_den,
        "lg_attr": lg_attr,
        "ch_total": ch_total,
        "lg_pos": lg_pos,
        "lg_ch": lg_ch,
        "mu_ch": mu_ch,
        "clubs": clubs_seen,
        "valid_games": valid_games,
        "skipped_forfeit": skipped_forfeit,
        "skipped_zero": skipped_zero,
    }


def estimate_k_mle(cells: list[tuple[float, float, float]]) -> float:
    """Gamma-Poisson marginal MLE of prior "games" K — build_lineup_defense.py 와 동일."""
    if not cells:
        return K_POS_MAX

    def loglik(k: float) -> float:
        ll = 0.0
        for g, e, mu in cells:
            a = k * mu
            if a <= 0:
                a = 1e-8
            ll += math.lgamma(e + a) - math.lgamma(a) - math.lgamma(e + 1)
            ll += a * math.log(k / (k + g))
            if e > 0:
                ll += e * math.log(g / (k + g))
        return ll

    lo, hi = math.log(0.5), math.log(5000.0)
    best_x = (lo + hi) / 2
    best_v = -1e18
    for i in range(241):
        x = lo + (hi - lo) * i / 240.0
        v = loglik(math.exp(x))
        if v > best_v:
            best_v = v
            best_x = x
    a = max(lo, best_x - (hi - lo) / 240.0)
    b = min(hi, best_x + (hi - lo) / 240.0)
    gr = (math.sqrt(5) - 1) / 2
    c = b - gr * (b - a)
    d = a + gr * (b - a)
    for _ in range(60):
        if loglik(math.exp(c)) > loglik(math.exp(d)):
            b = d
        else:
            a = c
        c = b - gr * (b - a)
        d = a + gr * (b - a)
    return math.exp((a + b) / 2)


def compute_k_pos(def_by: dict[tuple[str, int], dict[str, Any]]) -> tuple[dict[str, float], dict[str, float]]:
    """포지션별 Gamma-Poisson EB 사전 경기수 K_pos (리그·시즌 전체 pooled MLE, [10,80] 안정화)."""
    k_mle: dict[str, float] = {}
    k_pos: dict[str, float] = {}
    for pos in POSITIONS:
        if pos == "DH":
            k_mle[pos] = K_POS_MAX
            k_pos[pos] = K_POS_MAX
            continue
        cells: list[tuple[float, float, float]] = []
        for key, d in def_by.items():
            mu = d["lg_pos"].get(pos, 0.0)
            if mu <= 0:
                continue
            for (pid, p), g in d["starts"].items():
                if p != pos or g <= 0:
                    continue
                cells.append((float(g), float(d["errc"].get((pid, p), 0)), mu))
        k = estimate_k_mle(cells)
        k_mle[pos] = r1(k)
        k_pos[pos] = r1(min(K_POS_MAX, max(K_POS_MIN, k)))
    return k_pos, k_mle


def ols_slope(xs: list[float], ys: list[float]) -> tuple[float, float, int]:
    n = len(xs)
    if n < 3:
        return 0.0, 0.0, n
    mx = sum(xs) / n
    my = sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs)
    if sxx <= 0:
        return 0.0, 0.0, n
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    b = sxy / sxx
    a = my - b * mx
    resid = [y - (a + b * x) for x, y in zip(xs, ys)]
    s2 = sum(r * r for r in resid) / max(1, n - 2)
    se = math.sqrt(s2 / sxx)
    return b, se, n


def compute_r_per_e(league_id: str) -> dict[str, Any]:
    """Runs allowed per opponent error (team-game OLS, 연도 고정효과 pooled) — 리그 내 경기만."""
    seasons_out: dict[str, float] = {}
    pooled_x: list[float] = []
    pooled_y: list[float] = []
    pooled_yr: list[int] = []
    for yr in SEASONS:
        rows = load_json(OUT_GAMES / f"games_{yr}.json", []) or []
        xs: list[float] = []
        ys: list[float] = []
        for g in rows:
            if league_of_game(g) != league_id:
                continue
            if g.get("is_forfeit_candidate"):
                continue
            if g.get("home_score") is None or g.get("away_score") is None:
                continue
            hs = g.get("home_sum") or {}
            as_ = g.get("away_sum") or {}
            if not hs or not as_:
                continue
            xs.append(float(as_.get("e", 0) or 0))
            ys.append(float(g["home_score"]))
            xs.append(float(hs.get("e", 0) or 0))
            ys.append(float(g["away_score"]))
        if xs:
            b, _se, _n = ols_slope(xs, ys)
            seasons_out[str(yr)] = r3(b)
            pooled_x.extend(xs)
            pooled_y.extend(ys)
            pooled_yr.extend([yr] * len(xs))
    dx: list[float] = []
    dy: list[float] = []
    for yr in sorted(set(pooled_yr)):
        idx = [i for i, y in enumerate(pooled_yr) if y == yr]
        if not idx:
            continue
        mx = sum(pooled_x[i] for i in idx) / len(idx)
        my = sum(pooled_y[i] for i in idx) / len(idx)
        for i in idx:
            dx.append(pooled_x[i] - mx)
            dy.append(pooled_y[i] - my)
    b, _se, _n = ols_slope(dx, dy)
    return {"pooled": r3(b), "seasons": seasons_out}


# ── Empirical Bayes 도우미 ──────────────────────────────────────────────────
def bin_variance_components(
    points: list[tuple[float, float]], bins: int = 5, d_clip: float = 3.0
) -> tuple[float, float]:
    """(n_i, d_i) 로부터 y_i = d_i² ~ τ² + c/n_i 를 분위수 구간 WLS 로 적합."""
    pts = [(n, clip(d, -d_clip, d_clip)) for n, d in points if n and n > 0]
    if len(pts) < bins * 2:
        return 0.0, 0.0
    pts.sort(key=lambda t: t[0])
    binned: list[list[tuple[float, float]]] = [[] for _ in range(bins)]
    for i, (n, d) in enumerate(pts):
        binned[min(bins - 1, i * bins // len(pts))].append((n, d))
    xs: list[float] = []
    ys: list[float] = []
    ws: list[float] = []
    for b in binned:
        if not b:
            continue
        xs.append(sum(1.0 / n for n, _ in b) / len(b))
        ys.append(sum(d * d for _, d in b) / len(b))
        ws.append(float(len(b)))
    W = sum(ws)
    if W <= 0:
        return 0.0, 0.0
    mx = sum(w * x for w, x in zip(ws, xs)) / W
    my = sum(w * y for w, y in zip(ws, ys)) / W
    sxx = sum(w * (x - mx) ** 2 for w, x in zip(ws, xs))
    sxy = sum(w * (x - mx) * (y - my) for w, x, y in zip(ws, xs, ys))
    if sxx <= 0:
        return 0.0, 0.0
    c = sxy / sxx
    tau2 = my - c * mx
    return c, tau2


# ── 공격(Off) 유틸: 시즌·리그(부) 기준선 ─────────────────────────────────────
def league_bat_baselines(rows: list[dict]) -> dict[str, tuple[float, float]]:
    """league_group_code 별 OBP·SLG 리그 평균 (공식 시즌표 전체 행 합산)."""
    t: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in rows:
        k = str(r.get("league_group_code") or "")
        d = t[k]
        for f in ("ab", "h", "bb", "hbp", "sf", "d2", "d3", "hr"):
            d[f] += float(r.get(f) or 0)
    out: dict[str, tuple[float, float]] = {}
    for k, d in t.items():
        den = d["ab"] + d["bb"] + d["hbp"] + d["sf"]
        tb = d["h"] + d["d2"] + 2 * d["d3"] + 3 * d["hr"]
        out[k] = (
            (d["h"] + d["bb"] + d["hbp"]) / den if den > 0 else 0.30,
            tb / d["ab"] if d["ab"] > 0 else 0.35,
        )
    return out


def merge_batter_season(rows: list[dict], lg_bat: dict[str, tuple[float, float]]) -> dict[str, dict]:
    """리그(부) 공식 타격표를 선수 단위로 합산하고 리그 보정 OPS 지표 생성."""
    by: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        by[str(r.get("player_id") or "")].append(r)
    out: dict[str, dict] = {}
    for pid, rs in by.items():
        if not pid:
            continue
        d: dict[str, float] = defaultdict(float)
        for r in rs:
            for f in (
                "g", "pa", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "sf", "sh", "cs", "ibb", "gdp",
            ):
                d[f] += float(r.get(f) or 0)
        wpa = sum(float(r.get("pa") or 0) for r in rs)
        wpa = wpa if wpa > 0 else 1.0

        def base_of(r: dict) -> tuple[float, float]:
            b = lg_bat.get(str(r.get("league_group_code") or ""))
            if b is None:
                b = next(iter(lg_bat.values()), (0.30, 0.35))
            return b

        lobp = sum(float(r.get("pa") or 0) * base_of(r)[0] for r in rs) / wpa
        lslg = sum(float(r.get("pa") or 0) * base_of(r)[1] for r in rs) / wpa
        obp_den = d["ab"] + d["bb"] + d["hbp"] + d["sf"]
        obp = (d["h"] + d["bb"] + d["hbp"]) / obp_den if obp_den > 0 else 0.0
        tb = d["h"] + d["d2"] + 2 * d["d3"] + 3 * d["hr"]
        slg = tb / d["ab"] if d["ab"] > 0 else 0.0
        x = (obp / lobp if lobp > 0 else 0.0) + (slg / lslg if lslg > 0 else 0.0)
        primary = max(rs, key=lambda r: (float(r.get("pa") or 0), float(r.get("g") or 0), str(r.get("team") or "")))
        q = primary.get("qualification") or {}
        req_pa = q.get("required_pa")
        if req_pa is None:
            tg = primary.get("team_games")
            req_pa = int(tg) * 2 if tg is not None else None
        out[pid] = {
            "id": pid,
            "name": str(primary.get("name") or ""),
            "team": str(primary.get("team") or ""),
            "g": d["g"],
            "pa": d["pa"],
            "ab": d["ab"],
            "h": d["h"],
            "d2": d["d2"],
            "d3": d["d3"],
            "hr": d["hr"],
            "rbi": d["rbi"],
            "sb": d["sb"],
            "bb": d["bb"],
            "hbp": d["hbp"],
            "so": d["so"],
            "sf": d["sf"],
            "avg": (d["h"] / d["ab"]) if d["ab"] > 0 else 0.0,
            "obp": obp,
            "slg": slg,
            "ops": obp + slg,
            "lobp": lobp,
            "lslg": lslg,
            "x": x,
            "req_pa": int(req_pa) if req_pa is not None else 0,
            "qualified": bool(req_pa is not None and float(req_pa) > 0 and d["pa"] >= float(req_pa)),
        }
    return out


# ── 투수(P) 기준선·병합 ────────────────────────────────────────────────────
def pitcher_league_baselines(rows: list[dict]) -> dict[str, dict[str, float]]:
    """(시즌·리그 내부) league_group_code 별 ERA7·FIP 상수·K−BB% 기준선."""
    grp: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        grp[str(r.get("league_group_code") or "")].append(r)
    out: dict[str, dict[str, float]] = {}
    for gcode, rs in grp.items():
        pool = [r for r in rs if (r.get("qualification") or {}).get("qualified")]
        if not pool:
            pool = [r for r in rs if float(r.get("outs") or 0) > 0]
        outs = sum(float(r.get("outs") or 0) for r in pool)
        if outs <= 0:
            continue
        er = sum(float(r.get("er") or 0) for r in pool)
        hr = sum(float(r.get("hr") or 0) for r in pool)
        bb = sum(float(r.get("bb") or 0) for r in pool)
        ibb = sum(float(r.get("ibb") or 0) for r in pool)
        hbp = sum(float(r.get("hbp") or 0) for r in pool)
        so = sum(float(r.get("so") or 0) for r in pool)
        bf = sum(float(r.get("bf") or 0) for r in pool)
        avg_era7 = 21.0 * er / outs
        core7 = ((13.0 * hr + 3.0 * (bb - ibb + hbp) - 2.0 * so) / (outs / 3.0)) * (7.0 / 9.0)
        c_fip7 = avg_era7 - core7
        avg_kbb = 100.0 * (so - bb) / bf if bf > 0 else 0.0
        out[gcode] = {"avgEra7": avg_era7, "cFip7": c_fip7, "avgKbb": avg_kbb}
    return out


def merge_pitcher_season(rows: list[dict], base: dict[str, dict[str, float]]) -> dict[str, dict]:
    by: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        by[str(r.get("player_id") or "")].append(r)
    out: dict[str, dict] = {}
    for pid, rs in by.items():
        if not pid:
            continue
        outs = sum(float(r.get("outs") or 0) for r in rs)
        if outs <= 0:
            continue
        d: dict[str, float] = defaultdict(float)
        for r in rs:
            for f in ("g", "w", "l", "sv", "hld", "outs", "bf", "ab", "h", "hr", "r", "er", "bb", "ibb", "hbp", "so", "sf"):
                d[f] += float(r.get(f) or 0)
        fip_num = 0.0
        wsum = 0.0
        lg_era_weighted = 0.0
        lg_kbb_weighted = 0.0
        bf_weighted = 0.0
        for r in rs:
            o = float(r.get("outs") or 0)
            b = base.get(str(r.get("league_group_code") or ""))
            if o > 0 and b:
                core = (
                    (13.0 * float(r.get("hr") or 0) + 3.0 * (float(r.get("bb") or 0) - float(r.get("ibb") or 0) + float(r.get("hbp") or 0)) - 2.0 * float(r.get("so") or 0))
                    / (o / 3.0)
                ) * (7.0 / 9.0)
                fip_num += (core + b["cFip7"]) * o
                wsum += o
                lg_era_weighted += b["avgEra7"] * o
            bf = float(r.get("bf") or 0)
            if bf > 0 and b:
                lg_kbb_weighted += b["avgKbb"] * bf
                bf_weighted += bf
        era7 = 21.0 * d["er"] / outs
        fip7 = (fip_num / wsum) if wsum > 0 else era7
        lg_era = (lg_era_weighted / wsum) if wsum > 0 else era7
        bf = d["bf"]
        if bf <= 0:
            bf = d["ab"] + d["bb"] + d["hbp"] + d["sf"]
        kbb = 100.0 * (d["so"] - d["bb"]) / bf if bf > 0 else 0.0
        lg_kbb = (lg_kbb_weighted / bf_weighted) if bf_weighted > 0 else kbb
        primary = max(rs, key=lambda r: (float(r.get("outs") or 0), float(r.get("g") or 0), str(r.get("team") or "")))
        q = primary.get("qualification") or {}
        req_outs = q.get("required_outs")
        if req_outs is None:
            tg = primary.get("team_games")
            req_outs = int(tg) * 6 if tg is not None else None
        min_app = q.get("min_appearances")
        if min_app is None:
            tg = primary.get("team_games")
            min_app = int(tg) // 2 if tg is not None else None
        qualified = (
            req_outs is not None
            and float(req_outs) > 0
            and d["outs"] >= float(req_outs)
            and (min_app is None or d["g"] >= float(min_app))
        )
        out[pid] = {
            "id": pid,
            "name": str(primary.get("name") or ""),
            "team": str(primary.get("team") or ""),
            "g": d["g"],
            "w": d["w"],
            "l": d["l"],
            "sv": d["sv"],
            "outs": d["outs"],
            "bf": bf,
            "er": d["er"],
            "hr": d["hr"],
            "bb": d["bb"],
            "hbp": d["hbp"],
            "so": d["so"],
            "era7": era7,
            "fip7": fip7,
            "lgEra7": lg_era,
            "kbb": kbb,
            "lgKbb": lg_kbb,
            "reqOuts": int(req_outs) if req_outs is not None else 0,
            "minApp": int(min_app) if min_app is not None else 0,
            "qualified": bool(qualified),
        }
    return out


# ── 본 빌드 ────────────────────────────────────────────────────────────────
def build(quiet: bool = False) -> dict[str, Any]:
    t0 = time.time()
    rules = load_json(RULES_PATH, {}) or {}
    game_rules = rules.get("gameRules") or {}
    tie_rules = rules.get("tieBreakers") or {}
    aliases = (load_json(ALIAS_PATH, {}) or {}).get("aliases", {}) or {}
    resolve = resolve_factory(aliases)

    batter_rows_all = load_json(OUT / "batter_seasons.json", []) or []
    pitcher_rows_all = load_json(OUT / "pitcher_seasons.json", []) or []

    # 시즌 → 리그 → 행
    b_rows_by: dict[str, dict[int, list[dict]]] = {lg["id"]: defaultdict(list) for lg in LEAGUES}
    for r in batter_rows_all:
        yr = int(r.get("season") or 0)
        if yr in EXCLUDED_SEASONS or yr not in SEASONS:
            continue
        lid = league_of_row(r)
        if lid not in b_rows_by:
            continue
        rr = dict(r)
        rr["player_id"] = resolve(r.get("player_id"))
        b_rows_by[lid][yr].append(rr)
    p_rows_by: dict[str, dict[int, list[dict]]] = {lg["id"]: defaultdict(list) for lg in LEAGUES}
    for r in pitcher_rows_all:
        yr = int(r.get("season") or 0)
        if yr in EXCLUDED_SEASONS or yr not in SEASONS:
            continue
        lid = league_of_row(r)
        if lid not in p_rows_by:
            continue
        rr = dict(r)
        rr["player_id"] = resolve(r.get("player_id"))
        p_rows_by[lid][yr].append(rr)

    # 1) 수비 집계: (리그, 시즌) 쌍 — 리그 내 경기만
    def_by: dict[tuple[str, int], dict[str, Any]] = {}
    for lg in LEAGUES:
        for yr in SEASONS:
            d = defense_season(yr, lg["id"], resolve)
            if d is not None and d["valid_games"] > 0:
                def_by[(lg["id"], yr)] = d
    k_pos, k_pos_mle = compute_k_pos(def_by)
    r_per_e_by = {lg["id"]: compute_r_per_e(lg["id"]) for lg in LEAGUES}
    rpe_by = {lid: float(v["pooled"]) for lid, v in r_per_e_by.items()}

    # 2) 시즌·리그 컨텍스트 + 공격/투구 EB 분산 성분용 1차 패스
    ctx_by: dict[tuple[str, int], dict[str, Any]] = {}
    off_points: list[tuple[tuple[str, int], float, float]] = []
    pit_points: dict[str, list[tuple[float, float]]] = {"era": [], "fip": [], "kbb": []}

    for lg in LEAGUES:
        lid = lg["id"]
        for yr in SEASONS:
            b_rows = b_rows_by[lid].get(yr) or []
            p_rows = p_rows_by[lid].get(yr) or []
            drec = def_by.get((lid, yr))
            if not b_rows and not p_rows and drec is None:
                continue
            lg_bat = league_bat_baselines(b_rows)
            batters = merge_batter_season(b_rows, lg_bat)
            p_base = pitcher_league_baselines(p_rows)
            pitchers = merge_pitcher_season(p_rows, p_base)
            ctx_by[(lid, yr)] = {
                "batters": batters,
                "pitchers": pitchers,
                "def": drec,
                "lgBat": lg_bat,
            }
            for b in batters.values():
                if b["pa"] >= 12:
                    off_points.append(((lid, yr), 1.0 / b["pa"], b["x"] - 2.0))
            for p in pitchers.values():
                if p["outs"] >= 30:
                    pit_points["era"].append((p["outs"], p["era7"] - p["lgEra7"]))
                    pit_points["fip"].append((p["outs"], p["fip7"] - p["lgEra7"]))
                    if p["bf"] > 0:
                        pit_points["kbb"].append((p["bf"], p["kbb"] - p["lgKbb"]))

    # 2a) 타자: 시즌·리그 고정효과 pooled slope c → (리그, 시즌)별 τ², K
    by_group_pts: dict[tuple[str, int], list[tuple[float, float]]] = defaultdict(list)
    for key, x, d in off_points:
        by_group_pts[key].append((x, clip(d, -3.0, 3.0)))
    season_mean: dict[tuple[str, int], tuple[float, float]] = {}
    for key, pts in by_group_pts.items():
        n = len(pts)
        season_mean[key] = (sum(x for x, _ in pts) / n, sum(d * d for _, d in pts) / n)
    num = 0.0
    den = 0.0
    for key, pts in by_group_pts.items():
        mx, my = season_mean[key]
        for x, d in pts:
            num += (x - mx) * (d * d - my)
            den += (x - mx) ** 2
    c_off = (num / den) if den > 0 else 6.0
    if c_off <= 0:
        c_off = 6.0
    off_params: dict[tuple[str, int], dict[str, float]] = {}
    for key in ctx_by:
        if key not in season_mean:
            off_params[key] = {"tau2": 0.20, "tau": math.sqrt(0.20), "kOff": 35.0}
            continue
        mx, my = season_mean[key]
        tau2 = max(my - c_off * mx, 0.02)
        k_off = clip(c_off / tau2, 15.0, 60.0)
        off_params[key] = {"tau2": tau2, "tau": math.sqrt(tau2), "kOff": k_off}

    # 2b) 투수: bin 기반 분산 성분 → K_era(out), K_fip(out), K_kbb(BF)
    c_era, tau2_era = bin_variance_components(pit_points["era"], bins=5, d_clip=6.0)
    c_fip, tau2_fip = bin_variance_components(pit_points["fip"], bins=5, d_clip=4.0)
    c_kbb, tau2_kbb = bin_variance_components(pit_points["kbb"], bins=5, d_clip=20.0)
    k_era = clip(c_era / tau2_era, 15.0, 90.0) if (c_era > 0 and tau2_era > 0) else 45.0
    k_fip = clip(c_fip / tau2_fip, 15.0, 90.0) if (c_fip > 0 and tau2_fip > 0) else 45.0
    k_kbb = clip(c_kbb / tau2_kbb, 30.0, 300.0) if (c_kbb > 0 and tau2_kbb > 0) else 120.0

    # 3) (리그, 시즌)별 후보 산정
    league_out: dict[str, Any] = {}
    watch: list[dict[str, Any]] = []
    watch_names = {"원영식"}
    diagnostics: dict[str, Any] = {}

    for lg in LEAGUES:
        lid = lg["id"]
        rpe = rpe_by[lid]
        seasons_out: dict[str, Any] = {}
        for yr in SEASONS:
            key = (lid, yr)
            if key not in ctx_by:
                continue
            ctx = ctx_by[key]
            batters = ctx["batters"]
            pitchers = ctx["pitchers"]
            d = ctx["def"]
            if d is None:
                # 경기 박스스코어가 없는 리그-시즌은 산정하지 않는다.
                continue
            starts = d["starts"]
            params = off_params[key]
            tau = params["tau"]
            k_off = params["kOff"]

            # --- 공격 EB + 누적 기여
            q_batters = [b for b in batters.values() if b["qualified"]]
            for b in batters.values():
                lam = b["pa"] / (b["pa"] + k_off) if b["pa"] > 0 else 0.0
                d_hat = lam * (b["x"] - 2.0)
                b["lamOff"] = lam
                b["dHat"] = d_hat
                b["zRate"] = d_hat / tau if tau > 0 else 0.0
                b["cum"] = d_hat * b["pa"]
            if len(q_batters) >= 3:
                mc = sum(b["cum"] for b in q_batters) / len(q_batters)
                sc = math.sqrt(sum((b["cum"] - mc) ** 2 for b in q_batters) / len(q_batters))
                sc = max(sc, 0.5)
            else:
                mc, sc = 0.0, 1.0
            for b in batters.values():
                z_cum = (b["cum"] - mc) / sc
                z_off = clip(0.65 * b["zRate"] + 0.35 * z_cum, -3.5, 3.5)
                b["zOff"] = z_off
                b["offScore"] = 50.0 + 50.0 * math.tanh(SCALE_OFF * z_off)

            # --- 투수 EB 수축 + 표준화
            for p in pitchers.values():
                p["eraHat"] = p["lgEra7"] + (p["outs"] / (p["outs"] + k_era)) * (p["era7"] - p["lgEra7"])
                p["fipHat"] = p["lgEra7"] + (p["outs"] / (p["outs"] + k_fip)) * (p["fip7"] - p["lgEra7"])
                bf = p["bf"] if p["bf"] > 0 else 1.0
                p["kbbHat"] = p["lgKbb"] + (bf / (bf + k_kbb)) * (p["kbb"] - p["lgKbb"])
            q_pitchers = [p for p in pitchers.values() if p["qualified"]]
            if q_pitchers:
                def ms(vals: list[float], floor_sd: float) -> tuple[float, float]:
                    m = sum(vals) / len(vals)
                    sd = math.sqrt(sum((v - m) ** 2 for v in vals) / len(vals))
                    return m, max(sd, floor_sd)

                m_era, sd_era = ms([p["eraHat"] for p in q_pitchers], 0.5)
                m_fip, sd_fip = ms([p["fipHat"] for p in q_pitchers], 0.5)
                m_kbb, sd_kbb = ms([p["kbbHat"] for p in q_pitchers], 5.0)
                m_out, sd_out = ms([p["outs"] for p in q_pitchers], 15.0)
                for p in q_pitchers:
                    p["zEra"] = clip(-(p["eraHat"] - m_era) / sd_era, -3.0, 3.0)
                    p["zFip"] = clip(-(p["fipHat"] - m_fip) / sd_fip, -3.0, 3.0)
                    p["zKbb"] = clip((p["kbbHat"] - m_kbb) / sd_kbb, -3.0, 3.0)
                    p["zOut"] = clip((p["outs"] - m_out) / sd_out, -3.0, 3.0)
                    z_pitch = clip(
                        0.35 * p["zEra"] + 0.30 * p["zFip"] + 0.15 * p["zKbb"] + 0.20 * p["zOut"], -3.5, 3.5
                    )
                    p["zPitch"] = z_pitch
                    p["pitchScore"] = 50.0 + 50.0 * math.tanh(SCALE_PIT * z_pitch)

            # --- 수비 EDRS (리그 내 pos 평균 μ_pos, K_pos, 리그 R_per_E)
            def edrs_of(pid: str, pos: str) -> float:
                g = float(starts.get((pid, pos), 0))
                mu = d["lg_pos"].get(pos, 0.0)
                if g <= 0 or mu <= 0:
                    return 0.0
                e = float(d["errc"].get((pid, pos), 0))
                ch = float(d["chc"].get((pid, pos), 0))
                k = k_pos.get(pos, 15.0)
                lgc = d["lg_ch"].get(pos, 0.0)
                lam = (e + k * mu) / (g + k)
                expo = (ch / lgc) if (ch > 0 and lgc > 0) else g
                return -(lam - mu) * rpe * expo

            pool: dict[str, list[dict[str, Any]]] = {pos: [] for pos in POSITIONS}

            for b in batters.values():
                pid = b["id"]
                if not b["qualified"]:
                    continue
                for pos in BATTING_POSITIONS:
                    st = int(starts.get((pid, pos), 0))
                    need = POS_MIN_STARTS.get(pos, DEFAULT_MIN_STARTS)
                    if st < need:
                        continue
                    pool[pos].append(
                        {
                            "kind": "B",
                            "pid": pid,
                            "pos": pos,
                            "starts": st,
                            "edrs": edrs_of(pid, pos),
                            "off": b["offScore"],
                            "batter": b,
                        }
                    )

            for p in pitchers.values():
                pid = p["id"]
                if not p["qualified"]:
                    continue
                st = int(starts.get((pid, "P"), 0))
                if st < 1:
                    continue
                pool["P"].append(
                    {
                        "kind": "P",
                        "pid": pid,
                        "pos": "P",
                        "starts": st,
                        "edrs": edrs_of(pid, "P"),
                        "off": p["pitchScore"],
                        "pitcher": p,
                    }
                )

            # 수비 점수 표준화 (포지션 후보 풀 기준)
            for pos in POSITIONS:
                entries = pool[pos]
                if not entries:
                    continue
                if pos == "DH":
                    for e in entries:
                        e["defScore"] = 0.0
                        e["defZ"] = 0.0
                    continue
                eds = [e["edrs"] for e in entries]
                m = sum(eds) / len(eds)
                sd = math.sqrt(sum((v - m) ** 2 for v in eds) / len(eds))
                sd = max(sd, 0.25)
                for e in entries:
                    z = clip((e["edrs"] - m) / sd, -3.0, 3.0)
                    e["defZ"] = z
                    e["defScore"] = 50.0 + 50.0 * math.tanh(SCALE_DEF * z)

            for pos in POSITIONS:
                w_off, w_def = WEIGHTS[pos]
                for e in pool[pos]:
                    e["gg"] = w_off * e["off"] + w_def * e.get("defScore", 0.0)

            # 대표 포지션 배정 (선수-시즌-리그당 1개)
            by_pid: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for pos in POSITIONS:
                for e in pool[pos]:
                    by_pid[e["pid"]].append(e)
            primary_of: dict[str, dict[str, Any]] = {}
            for pid, entries in by_pid.items():
                primary_of[pid] = sorted(entries, key=lambda e: (-e["starts"], -e["gg"], -POS_INDEX[e["pos"]]))[0]

            season_pos_out: dict[str, list[dict[str, Any]]] = {}
            for pos in POSITIONS:
                cands = [e for e in pool[pos] if primary_of.get(e["pid"]) is e]
                is_p = pos == "P"

                def tie_key(e: dict[str, Any]):
                    bc = e.get("batter") or e.get("pitcher")
                    if is_p:
                        return (
                            -r1(e["gg"]),
                            -float(bc.get("outs", 0)),
                            -float(bc.get("w", 0)),
                            -float(bc.get("so", 0)),
                            str(bc.get("name") or ""),
                        )
                    return (
                        -r1(e["gg"]),
                        -float(bc.get("pa", 0)),
                        -float(bc.get("ab", 0)),
                        -float(bc.get("g", 0)),
                        str(bc.get("name") or ""),
                    )

                cands.sort(key=tie_key)

                # 관심 선수 순위 진단
                for rank, e in enumerate(cands, start=1):
                    bc = e.get("batter") or e.get("pitcher")
                    if bc and bc.get("name") in watch_names:
                        watch.append(
                            {
                                "league": lid,
                                "year": str(yr),
                                "pos": pos,
                                "rank": rank,
                                "pool": len(cands),
                                "name": bc.get("name"),
                                "team": bc.get("team"),
                                "gg": r1(e["gg"]),
                                "off": r1(e["off"]),
                                "def": r1(e.get("defScore", 0.0)),
                                "starts": int(e["starts"]),
                                "pa": int(bc.get("pa", 0)) if not is_p else None,
                                "outs": int(bc.get("outs", 0)) if is_p else None,
                            }
                        )

                top = cands[:TOP_N]
                rows_out: list[dict[str, Any]] = []
                for e in top:
                    if is_p:
                        p = e["pitcher"]
                        rows_out.append(
                            {
                                "id": p["id"],
                                "n": p["name"],
                                "t": p["team"],
                                "gg": r1(e["gg"]),
                                "off": r1(e["off"]),
                                "def": r1(e.get("defScore", 0.0)),
                                "era": r2(p["era7"]),
                                "fip": r2(p["fip7"]),
                                "w": int(p["w"]),
                                "so": int(p["so"]),
                                "ip": fmt_ip(int(p["outs"])),
                                "outs": int(p["outs"]),
                                "kbb": r1(p["kbb"]),
                                "g": int(p["g"]),
                                "e": int(d["errc"].get((p["id"], "P"), 0)),
                                "ch": int(d["chc"].get((p["id"], "P"), 0)),
                                "st": int(e["starts"]),
                            }
                        )
                    else:
                        b = e["batter"]
                        rows_out.append(
                            {
                                "id": b["id"],
                                "n": b["name"],
                                "t": b["team"],
                                "gg": r1(e["gg"]),
                                "off": r1(e["off"]),
                                "def": r1(e.get("defScore", 0.0)),
                                "avg": r3(b["avg"]),
                                "ops": r3(b["ops"]),
                                "hr": int(b["hr"]),
                                "rbi": int(b["rbi"]),
                                "sb": int(b["sb"]),
                                "pa": int(b["pa"]),
                                "g": int(b["g"]),
                                "e": int(d["errc"].get((b["id"], pos), 0)),
                                "ch": int(d["chc"].get((b["id"], pos), 0)),
                                "st": int(e["starts"]),
                            }
                        )
                season_pos_out[pos] = rows_out

            # 시즌-리그 요약
            divisions = sorted(
                {str(r.get("league_name") or "") for r in (b_rows_by[lid].get(yr) or []) if r.get("league_name")}
            )
            seasons_out[str(yr)] = {
                "games": d["valid_games"],
                "teams": len(d["clubs"]),
                "batters": sum(1 for b in batters.values() if b["pa"] > 0),
                "pitchers": sum(1 for p in pitchers.values() if p["outs"] > 0),
                "qualifiedBatters": len(q_batters),
                "qualifiedPitchers": len(q_pitchers),
                "divisions": divisions,
                "pos": season_pos_out,
            }
            diagnostics[f"{lid}:{yr}"] = {
                "kOff": r1(k_off),
                "tau": r3(tau),
                "pools": {pos: len([e for e in pool[pos] if primary_of.get(e["pid"]) is e]) for pos in POSITIONS},
                "games": d["valid_games"],
                "skippedForfeit": d["skipped_forfeit"],
                "skippedZero": d["skipped_zero"],
            }

        league_out[lid] = {
            "id": lid,
            "name": lg["name"],
            "division": lg["division"],
            "groupCode": lg["groupCode"],
            "seasons": seasons_out,
        }

    # 4) 메타
    seasons = discover_seasons()
    meta = {
        "version": 2,
        "generatedAt": datetime.now(KST).date().isoformat(),
        "seasons": [str(y) for y in sorted(seasons, reverse=True)],
        "positions": POSITIONS,
        "leagues": [
            {"id": lg["id"], "name": lg["name"], "division": lg["division"], "groupCode": lg["groupCode"]}
            for lg in LEAGUES
        ],
        "weights": {pos: {"off": WEIGHTS[pos][0], "def": WEIGHTS[pos][1]} for pos in POSITIONS},
        "rules": {
            "authority": "원주시야구소프트볼협회 (lig_idx=146)",
            "revision": str(game_rules.get("rulesRevision") or "2026-02-28"),
            "qualifiedMultiplier": float(game_rules.get("qualifiedMultiplier") or 2.0),
            "eraMinAppearanceRatio": float(game_rules.get("eraMinAppearanceRatio") or 0.5),
            "defaultEraInnings": int(game_rules.get("defaultEraInnings") or 7),
            "excludedSeasons": sorted(EXCLUDED_SEASONS),
            "proExclusionApplicable": False,
            "proExclusionNote": (
                "config/league-rules.json 의 영서리그 프로 출신 수상 제외(excludeProFromAwards=true) 규정은 "
                "원천 데이터에 프로 경력 플래그(is_pro_background)가 전무하여 적용하지 못했습니다."
            ),
            "otherLeagueNote": (
                "2011시즌 별도 운영된 '토요리그'는 북원리그·영서리그 어느 쪽에도 속하지 않아 두 리그 산정에서 제외했습니다."
            ),
            "tieBreakers": tie_rules,
        },
        "params": {
            "off": {
                "cPooled": r3(c_off),
                "kOff": {f"{lid}:{yr}": r1(off_params[(lid, yr)]["kOff"]) for (lid, yr) in ctx_by},
                "tau": {f"{lid}:{yr}": r3(off_params[(lid, yr)]["tau"]) for (lid, yr) in ctx_by},
                "scale": SCALE_OFF,
            },
            "def": {
                "kPos": k_pos,
                "kPosMle": k_pos_mle,
                "kPosMin": K_POS_MIN,
                "kPosMax": K_POS_MAX,
                "rPerE": r_per_e_by,
                "scale": SCALE_DEF,
            },
            "pit": {
                "kEra": r1(k_era),
                "kFip": r1(k_fip),
                "kKbb": r1(k_kbb),
                "cEra": r2(c_era),
                "cFip": r2(c_fip),
                "cKbb": r2(c_kbb),
                "scale": SCALE_PIT,
                "componentWeights": {"era": 0.35, "fip": 0.30, "kbb": 0.15, "outs": 0.20},
            },
            "minStarts": {**{pos: DEFAULT_MIN_STARTS for pos in POSITIONS if pos != "DH"}, "DH": POS_MIN_STARTS["DH"]},
            "topN": TOP_N,
        },
        "fields": {
            "leagues.<id>.seasons.<year>.pos.<pos>": "[{id,n,t,gg,off,def, stats...}] GG-Score 상위 3명 (0번이 수상자)",
            "gg": "GG-Score 0~100 = 포지션 가중(공격·투구 : 수비)",
            "off": "타자: EB 수축 OPS+ z + 누적 기여(PA) 점수 / 투수: ERA·FIP·K-BB%·이닝 EB 점수 (0~100)",
            "def": "수비 EDRS EB 수축 z 점수 (50 = 해당 포지션 규정 후보 평균, DH는 미적용)",
            "e/ch/st": "박스스코어 ROE 이벤트 기반 추정 실책 / 타구 기회 / 해당 포지션 선발 출전 수",
        },
    }

    payload = {"meta": meta, "leagues": league_out}

    # Fail-Closed: 유효 league-seasons 가 0 이면 기존 파일을 덮어쓰지 않는다.
    if not ctx_by:
        raise RuntimeError("gold_glove 유효 league-seasons 0건 — 기존 파일을 덮어쓰지 않습니다.")

    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    # noop: leagues·meta(생성시각 제외) 가 기존 파일과 같으면 무저장
    def _meta_cmp(m: Any) -> Any:
        if not isinstance(m, dict):
            return m
        return {k: v for k, v in m.items() if k != "generatedAt"}

    if OUT_PATH.exists():
        try:
            old = json.loads(OUT_PATH.read_text(encoding="utf-8"))
        except (ValueError, OSError):
            old = None
        if (
            isinstance(old, dict)
            and old.get("leagues") == league_out
            and _meta_cmp(old.get("meta")) == _meta_cmp(meta)
        ):
            if not quiet:
                print(f"[noop] gold_glove 변경 없음 — {OUT_PATH.relative_to(ROOT)} (league-seasons={len(ctx_by)})")
            return payload

    tmp = OUT_PATH.with_name(OUT_PATH.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, OUT_PATH)

    if not quiet:
        import gzip

        size_kb = OUT_PATH.stat().st_size / 1024.0
        gz_kb = len(gzip.compress(text.encode("utf-8"))) / 1024.0
        print(f"wrote {OUT_PATH.relative_to(ROOT)} ({size_kb:.1f} KB, gzip {gz_kb:.1f} KB, league-seasons={len(ctx_by)})")
        print(f"elapsed {time.time() - t0:.1f}s")
        print(f"kPos={k_pos}")
        print(f"rPerE={rpe_by}")
        print(f"pit EB: kEra={k_era:.1f} kFip={k_fip:.1f} kKbb={k_kbb:.1f} (c: {c_era:.2f}/{c_fip:.2f}/{c_kbb:.2f})")

        for yr in ["2026", "2025", "2024"]:
            for lg in LEAGUES:
                s = league_out[lg["id"]]["seasons"].get(yr)
                if s:
                    print(
                        f" {yr} {lg['name']}: games={s['games']} teams={s['teams']} qualifiedBatters={s['qualifiedBatters']} qualifiedPitchers={s['qualifiedPitchers']}"
                    )

        for lid in ["bukwon", "yeongseo"]:
            lg = league_out[lid]
            print(f"\n[2026 {lg['name']} 포지션별 수상자]")
            s = lg["seasons"].get("2026")
            if not s:
                print("  데이터 없음")
                continue
            for pos in POSITIONS:
                lst = s["pos"][pos]
                if not lst:
                    print(f" {pos:>2}: 자격 충족자 없음")
                    continue
                w = lst[0]
                stat = (
                    f"ERA {w['era']:.2f} W{w['w']} SO{w['so']} IP{w['ip']} KBB {w['kbb']:.1f}"
                    if pos == "P"
                    else f"AVG {w['avg']:.3f} OPS {w['ops']:.3f} HR {w['hr']} RBI {w['rbi']} PA {w['pa']}"
                )
                print(
                    f" {pos:>2}: {w['n']} ({w['t']}) GG {w['gg']:.1f} [공격 {w['off']:.1f}/수비 {w['def']:.1f}] | {stat} | e{w['e']}/ch{w['ch']}/st{w['st']}"
                )
                for i, c in enumerate(lst[1:], start=2):
                    print(f"      {i}위 {c['n']} ({c['t']}) GG {c['gg']:.1f} [공격 {c['off']:.1f}/수비 {c['def']:.1f}]")

        # 역대 다관왕 TOP 3 (리그별)
        for lid in ["bukwon", "yeongseo"]:
            lg = league_out[lid]
            champs: dict[str, dict[str, Any]] = {}
            for yr_s, s in lg["seasons"].items():
                for pos in POSITIONS:
                    lst = s["pos"][pos]
                    if not lst:
                        continue
                    w = lst[0]
                    rec = champs.setdefault(w["id"], {"name": w["n"], "team": w["t"], "count": 0, "titles": []})
                    rec["count"] += 1
                    rec["titles"].append(f"{yr_s} {pos}")
                    rec["team"] = w["t"]
            top = sorted(champs.values(), key=lambda r: (-r["count"], r["name"]))[:5]
            print(f"\n[{lg['name']} 역대 최다 수상 TOP 5]")
            for i, r in enumerate(top, start=1):
                print(f"  {i}. {r['name']} ({r['team']}) {r['count']}회 — {' · '.join(sorted(r['titles'], reverse=True))}")

        print("\n[관심 선수(원영식) 진단]")
        for w in sorted(watch, key=lambda w: (w["league"], w["year"], w["pos"])):
            print(" ", w)

        print("\n[연도별 후보 수 (북원/영서)]")
        for yr in [str(y) for y in sorted(seasons, reverse=True)]:
            for lid in ["bukwon", "yeongseo"]:
                dg = diagnostics.get(f"{lid}:{yr}")
                if dg:
                    print(f" {yr} {lid}: K_off={dg['kOff']} tau={dg['tau']} pools={dg['pools']}")

    return payload


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Build gold_glove.json (league-split)")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args(argv)
    try:
        build(quiet=args.quiet)
    except Exception as exc:  # noqa: BLE001 - Fail-Closed
        print(f"❌ gold_glove 빌드 중단: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
