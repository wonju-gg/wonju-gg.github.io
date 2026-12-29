#!/usr/bin/env python3
"""Build lightweight boxscore-based lineup/defense summary.

Reads `data/out/games/game_bat_<year>.json` (already-parsed boxscore batting rows)
and writes `public/data/games/lineup_defense.json` — a compact, gzip-friendly
summary used by the team ground board ("7이닝 타순 최적화"):

  1. Actual starting lineup defaults per club/season (is_starter=True + position +
     slot, normalized 포/一/二/三/유/좌/중/우/투/지 -> C/1B/2B/3B/SS/LF/CF/RF/P/DH).
     The default lineup (`ds`) is now chosen by **recency-weighted P(start)**
     (exponential decay on `games_<year>.json` `game_date`, half-life H=120 days —
     a full season is ~6-7 months and the league has a 2-month summer gap, so a
     30-day half-life would let the last 3 games dominate).  The top 10 recent
     starters are then assigned to positions by a bitmask DP using season
     starts experience + Empirical-Bayes error rate + EDRS (expected runs saved).
     Each ds entry also stores the player's recent-weighted start rate (`wStart`).
  2. Player x position estimated errors (ROE 귀속) and defensive chances:
     a batter's ROE (실책출루) PA tuple carries the defensive position (zone) that
     made the error; we attribute it to the opposing team's *starting* fielder at
     that position in the same game.  Every ball-in-play PA tuple `pa[3]` is a
     defensive chance at that position, attributed the same way.  Outputs per
     player-position [g, estE, errFreeG, chances] and league averages
     `lgPos` (estimated errors per starting game by position), `muCh`
     (estimated errors per chance by position) and `lgCh` (chances per starting
     game by position).
  3. Empirical-Bayes / expected-runs meta:
     - `kPos[pos]`: Gamma-Poisson marginal MLE prior games K per position
       (pooled over the emitted seasons, stabilized to [10, 80]);
     - `rPerE`: runs allowed per opponent error (team-game OLS, per season and
       pooled 3-year with year fixed effects);
     - `scoring`: experience stabilizer weight used by the position DP.

Only the recent seasons are emitted (default: latest 3 parsed seasons) and full
player ids are stored once per club (`p`), referenced by index elsewhere so the
file stays small (~<250KB).  Older seasons simply fall back to players_meta in
the frontend.

Usage:
  python3 scripts/build_lineup_defense.py                 # last 3 seasons
  python3 scripts/build_lineup_defense.py --seasons 2024,2025,2026
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import tempfile
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import is_excluded_season, load_games  # noqa: E402

OUT_GAMES = ROOT / "data" / "out" / "games"
PUB_GAMES = ROOT / "public" / "data" / "games"
WEB_DIR = ROOT / "public" / "data" / "web"
OUT_PATH = PUB_GAMES / "lineup_defense.json"

# 포지션 코드 순서 (프런트엔드와 반드시 동일하게 유지)
POSITIONS = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "P", "DH"]
POS_INDEX = {p: i for i, p in enumerate(POSITIONS)}
# 실책(ROE) 귀속이 가능한 수비 포지션 (지명타자 제외)
DEF_POS = {"C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "P"}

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

FIELD_POSITIONS = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF"]  # 8 수비 포지션
FULL_POSITIONS = FIELD_POSITIONS + ["P", "DH"]

# --- 모델 상수 (프런트엔드 lineupDefense.ts 와 동일하게 유지) -----------------
# 최근성 지수 감쇠 반감기(일): w_g = 0.5 ^ (Δdays / H), Δdays = 팀 마지막 경기일 - 경기일
# 한 시즌이 약 6~7개월이고 7~8월 혹서기 공백이 2달 이상이라 H=120일을 사용한다.
RECENCY_HALF_LIFE_DAYS = 120.0
# Gamma-Poisson 사전 경기수 K_pos 안정화 범위
K_POS_MIN = 10.0
K_POS_MAX = 80.0
# 수비 배정 목적함수: EDRS(실점) + 경험 안정화 항
EXPERIENCE_WEIGHT = 0.8  # 경험 안정화 항 가중 (실점 단위)
EXPERIENCE_CAP = 8.0  # 경험 항 포화 선발 경기 수
PRIMARY_BONUS = 0.02  # 주 포지션 미세 보너스 (실점 단위)


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, path)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def available_seasons() -> list[int]:
    years: list[int] = []
    for fp in OUT_GAMES.glob("game_bat_*.json"):
        m = re.match(r"game_bat_(\d{4})\.json$", fp.name)
        if m:
            yr = int(m.group(1))
            if not is_excluded_season(yr):
                years.append(yr)
    return sorted(years)


def load_team_names() -> dict[str, dict[str, str]]:
    """season -> team name -> club_id (frontend `summary.team` 문자열과 동일한 출처)."""
    out: dict[str, dict[str, str]] = {}
    for fp in (WEB_DIR / "seasons_recent.json", WEB_DIR / "seasons_archive.json"):
        if not fp.exists():
            continue
        data = json.loads(fp.read_text(encoding="utf-8"))
        for row in data.get("b", []) + data.get("p", []):
            season = str(row.get("season") or "")
            club = str(row.get("club_id") or "")
            team = str(row.get("team") or "").strip()
            if not season or not club or not team:
                continue
            out.setdefault(season, {}).setdefault(team, club)
    return out


def load_game_dates(year: int) -> dict[int, date]:
    """game_idx -> game_date (games_<year>.json). 파일이 없으면 빈 dict."""
    fp = OUT_GAMES / f"games_{year}.json"
    if not fp.exists():
        return {}
    out: dict[int, date] = {}
    try:
        rows = json.loads(fp.read_text(encoding="utf-8"))
    except Exception:
        return {}
    for g in rows:
        gid = g.get("game_idx")
        ds = g.get("game_date")
        if gid is None or not ds:
            continue
        try:
            out[int(gid)] = date.fromisoformat(str(ds)[:10])
        except ValueError:
            continue
    return out


def choose_starter_for_position(rows: list[dict]) -> dict[str, dict]:
    """game-team starters: position -> starter row (sub_order=0, lowest slot wins duplicates)."""
    by_pos: dict[str, dict] = {}
    for r in rows:
        pos = RAW_TO_POS.get(r.get("position"))
        if not pos:
            continue
        cur = by_pos.get(pos)
        if cur is None or (r.get("sub_order") or 0, r.get("slot") or 99) < (
            cur.get("sub_order") or 0,
            cur.get("slot") or 99,
        ):
            by_pos[pos] = r
    return by_pos


def is_error_event(pa) -> bool:
    """build_gold_glove.is_error_event 와 동일 기준 — 도루실패/도실 오탐 차단 및 ^E[1-9] 코드 반영."""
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


def build_season(year: int):
    fp = OUT_GAMES / f"game_bat_{year}.json"
    rows = json.loads(fp.read_text(encoding="utf-8"))
    valid_games = load_games(year, include_forfeits=False, regular_only=True)
    valid_gids = {g["game_idx"] for g in valid_games} if valid_games else None
    game_dates = load_game_dates(year)
    games: dict[int, list[dict]] = defaultdict(list)
    for r in rows:
        if valid_gids is not None and r["game_idx"] not in valid_gids:
            continue
        games[r["game_idx"]].append(r)

    starts_count: Counter[tuple[str, str, str]] = Counter()  # (club, pid, pos) -> starter games
    err_count: Counter[tuple[str, str, str]] = Counter()  # (club, pid, pos) -> est errors
    chance_count: Counter[tuple[str, str, str]] = Counter()  # (club, pid, pos) -> defensive chances
    unmapped_count: Counter[tuple[str, str]] = Counter()  # (club, pid) -> starter rows with no fixed position
    err_games: dict[tuple[str, str, str], set[int]] = defaultdict(set)
    starter_games: dict[str, dict[str, set[int]]] = defaultdict(lambda: defaultdict(set))
    club_games: dict[str, set[int]] = defaultdict(set)
    slot_sum = defaultdict(lambda: [0.0, 0])
    slot_hist: dict[tuple[str, str], Counter] = defaultdict(Counter)
    player_name: dict[str, str] = {}
    names_by_club: dict[str, dict[str, str]] = defaultdict(dict)
    lg_attr = Counter()  # attributed errors by pos
    lg_den = Counter()  # starter-games by pos (denominator)
    ch_total = Counter()  # all defensive chances by pos
    dh_games: Counter[str] = Counter()
    p_games: Counter[str] = Counter()
    club_players: dict[str, set[str]] = defaultdict(set)

    for gid, gr in games.items():
        clubs = list({r["club_id"] for r in gr})
        for c in clubs:
            club_games[c].add(gid)
        starter_rows_by_club: dict[str, list[dict]] = {}
        starters: dict[str, dict[str, dict]] = {}
        for c in clubs:
            srows = [r for r in gr if r["club_id"] == c and r.get("is_starter")]
            starter_rows_by_club[c] = srows
            starters[c] = choose_starter_for_position(srows)
            chosen = {id(r) for r in starters[c].values()}
            for r in srows:
                pid = r["player_id"]
                starter_games[c][pid].add(gid)
                club_players[c].add(pid)
                if r.get("name"):
                    player_name[pid] = r["name"]
                    names_by_club[c][pid] = r["name"]
                # position=None 이거나 같은 포지션 중복 선발로 대표에서 밀린 선발행도
                # 로스터/club.p 에서 사라지지 않도록 unmapped 선발 횟수로 남긴다.
                if id(r) not in chosen:
                    unmapped_count[(c, pid)] += 1
        for c, smap in starters.items():
            has_dh = "DH" in smap
            has_p = "P" in smap
            if has_dh:
                dh_games[c] += 1
            if has_p:
                p_games[c] += 1
            for pos, r in smap.items():
                pid = r["player_id"]
                starts_count[(c, pid, pos)] += 1
                slot_sum[(c, pid)][0] += r.get("slot") or 0
                slot_sum[(c, pid)][1] += 1
                slot_hist[(c, pid)][r.get("slot") or 0] += 1
                if r.get("name"):
                    player_name[pid] = r["name"]
                    names_by_club[c][pid] = r["name"]
                if pos in DEF_POS:
                    lg_den[pos] += 1
        # errors and chances from opposing batters' PA events (pa[3] = 수비 포지션)
        if len(clubs) == 2:
            for r in gr:
                c = r["club_id"]
                opp = clubs[0] if clubs[1] == c else clubs[1]
                smap = starters.get(opp, {})
                for pa in r.get("pas") or []:
                    zone = pa[3] if len(pa) > 3 else None
                    if zone not in DEF_POS:
                        continue
                    ch_total[zone] += 1
                    if zone not in smap:
                        continue
                    pid = smap[zone]["player_id"]
                    chance_count[(opp, pid, zone)] += 1
                    if is_error_event(pa):
                        err_count[(opp, pid, zone)] += 1
                        err_games[(opp, pid, zone)].add(gid)
                        lg_attr[zone] += 1

    lg_pos = {}
    lg_ch = {}
    mu_ch = {}
    for pos in POSITIONS:
        if pos == "DH":
            lg_pos[pos] = 0.0
            lg_ch[pos] = 0.0
            mu_ch[pos] = 0.0
            continue
        den = lg_den[pos]
        lg_pos[pos] = round(lg_attr[pos] / den, 3) if den else 0.0
        lg_ch[pos] = round(ch_total[pos] / den, 2) if den else 0.0
        mu_ch[pos] = round(lg_attr[pos] / ch_total[pos], 4) if ch_total[pos] else 0.0

    # 최근성 가중 선발 점수: w_g = 0.5 ^ (Δdays / H), 팀 마지막 경기일 기준
    weighted_starts: dict[tuple[str, str], float] = {}
    wstart: dict[tuple[str, str], float] = {}
    for c, gids in club_games.items():
        if gids and all(g in game_dates for g in gids):
            latest = max(game_dates[g] for g in gids)
            gw = {
                g: 0.5 ** ((latest - game_dates[g]).days / RECENCY_HALF_LIFE_DAYS)
                for g in gids
            }
        else:
            gw = {g: 1.0 for g in gids}
        total_w = sum(gw.values()) or 1.0
        for pid, sgs in starter_games[c].items():
            ws = sum(gw.get(g, 0.0) for g in sgs)
            weighted_starts[(c, pid)] = ws
            wstart[(c, pid)] = ws / total_w

    return {
        "starts_count": starts_count,
        "err_count": err_count,
        "chance_count": chance_count,
        "unmapped_count": unmapped_count,
        "err_games": err_games,
        "weighted_starts": weighted_starts,
        "wstart": wstart,
        "starter_games": starter_games,
        "slot_sum": slot_sum,
        "slot_hist": slot_hist,
        "player_name": player_name,
        "names_by_club": names_by_club,
        "club_players": club_players,
        "lg_pos": lg_pos,
        "lg_ch": lg_ch,
        "mu_ch": mu_ch,
        "dh_games": dh_games,
        "p_games": p_games,
        "num_games": len(games),
    }


def estimate_k_mle(cells: list[tuple[float, float, float]]) -> float:
    """Gamma-Poisson marginal MLE of the prior "games" K (shape = K*mu, rate = K).

    cells: (exposure_games, errors, mu_pos).  Marginal likelihood of
    e ~ Poisson(λ·g), λ ~ Gamma(shape=K·mu, rate=K) is Negative Binomial:
      logL = lgamma(e+a) - lgamma(a) - lgamma(e+1)
             + a·log(K/(K+g)) + e·log(g/(K+g)),  a = K·mu
    """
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
    # golden-section refinement around the grid optimum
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


def compute_k_pos(per_year: dict[str, dict], season_strs: list[str]) -> tuple[dict[str, float], dict[str, float]]:
    """Pooled (all emitted seasons) per-position Gamma-Poisson marginal MLE, clipped to [10, 80]."""
    k_mle: dict[str, float] = {}
    k_pos: dict[str, float] = {}
    for pos in POSITIONS:
        if pos == "DH":
            k_mle[pos] = K_POS_MAX
            k_pos[pos] = K_POS_MAX
            continue
        cells: list[tuple[float, float, float]] = []
        for s in season_strs:
            mu = per_year[s]["lg_pos"].get(pos, 0.0)
            if mu <= 0:
                continue
            sc = per_year[s]["starts_count"]
            ec = per_year[s]["err_count"]
            # 같은 선수가 한 시즌에 두 팀에 등록된 경우(이중 등록)는 (pid, pos) 로 합산한다.
            merged: dict[str, list[float]] = {}
            for (c, pid, p), g in sc.items():
                if p != pos or g <= 0:
                    continue
                cur = merged.setdefault(pid, [0.0, 0.0])
                cur[0] += float(g)
                cur[1] += float(ec.get((c, pid, p), 0))
            for g, e in merged.values():
                cells.append((g, e, mu))
        k = estimate_k_mle(cells)
        k_mle[pos] = round(k, 1)
        k_pos[pos] = round(min(K_POS_MAX, max(K_POS_MIN, k)), 1)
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


def compute_r_per_e(seasons: list[int]) -> dict:
    """Runs allowed per opponent error (team-game OLS): RS_team = a + b * E_opp."""
    seasons_out: dict[str, float] = {}
    pooled_x: list[float] = []
    pooled_y: list[float] = []
    pooled_yr: list[int] = []
    for yr in seasons:
        fp = OUT_GAMES / f"games_{yr}.json"
        if not fp.exists():
            continue
        rows = json.loads(fp.read_text(encoding="utf-8"))
        xs: list[float] = []
        ys: list[float] = []
        for g in rows:
            hs = g.get("home_sum") or {}
            as_ = g.get("away_sum") or {}
            if g.get("home_score") is None or g.get("away_score") is None:
                continue
            if not hs or not as_:
                continue
            xs.append(float(as_.get("e", 0) or 0))
            ys.append(float(g["home_score"]))
            xs.append(float(hs.get("e", 0) or 0))
            ys.append(float(g["away_score"]))
        b, _se, _n = ols_slope(xs, ys)
        seasons_out[str(yr)] = round(b, 3)
        pooled_x.extend(xs)
        pooled_y.extend(ys)
        pooled_yr.extend([yr] * len(xs))
    # pooled slope with year fixed effects (within-year demeaning)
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
    return {"pooled": round(b, 3), "seasons": seasons_out}


# --- 수비 배정 (프런트엔드 defensePosScore 와 동일한 목적함수) ----------------
def make_position_score(
    club: str,
    season: dict,
    k_pos: dict[str, float],
    r_per_e: float,
):
    sc = season["starts_count"]
    ec = season["err_count"]
    cc = season["chance_count"]
    lg_pos = season["lg_pos"]
    lg_ch = season["lg_ch"]

    def score(pid: str, pos: str) -> float:
        g = sc.get((club, pid, pos), 0)
        e = ec.get((club, pid, pos), 0)
        ch = cc.get((club, pid, pos), 0)
        mu = lg_pos.get(pos, 0.0)
        k = k_pos.get(pos, 15.0)
        total = 0.0
        if pos != "DH" and g > 0 and mu > 0:
            lam = (e + k * mu) / (g + k)
            lgc = lg_ch.get(pos, 0.0)
            expo = (ch / lgc) if (ch > 0 and lgc > 0) else float(g)
            total += -(lam - mu) * r_per_e * expo  # EDRS (기대실점 절감, runs)
        if g > 0:
            total += EXPERIENCE_WEIGHT * min(1.0, g / EXPERIENCE_CAP)
            mx = 0
            for p in POSITIONS:
                mx = max(mx, sc.get((club, pid, p), 0))
            if g == mx:
                total += PRIMARY_BONUS
        return total

    return score


def assign_positions_dp(
    players: list[str],
    positions: list[str],
    score_fn,
) -> dict[str, str]:
    """Max-total-score assignment of distinct players to distinct positions (bitmask DP)."""
    k = len(positions)
    n = len(players)
    if k == 0 or n == 0:
        return {}
    w = [[score_fn(pid, positions[j]) for j in range(k)] for pid in players]
    size = 1 << k
    NEG = -1e18
    dp = [NEG] * size
    dp[0] = 0.0
    par: list[list[tuple[int, int] | None]] = [[None] * size for _ in range(n)]
    for i in range(n):
        ndp = dp[:]
        for mask in range(size):
            base = dp[mask]
            if base <= NEG / 2:
                continue
            wrow = w[i]
            for j in range(k):
                if mask & (1 << j):
                    continue
                nm = mask | (1 << j)
                v = base + wrow[j]
                if v > ndp[nm]:
                    ndp[nm] = v
                    par[i][nm] = (mask, j)
        dp = ndp
    want = min(n, k)
    best_mask = max(
        (m for m in range(size) if bin(m).count("1") == want),
        key=lambda m: dp[m],
    )
    out: dict[str, str] = {}
    mask = best_mask
    for i in range(n - 1, -1, -1):
        p = par[i][mask]
        if p is not None:
            prev_mask, j = p
            out[players[i]] = positions[j]
            mask = prev_mask
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seasons", default="", help="comma separated seasons (default: latest 3 available)")
    args = ap.parse_args()

    avail = available_seasons()
    if not avail:
        raise SystemExit("game_bat_*.json 파일이 없습니다.")
    if args.seasons:
        seasons = [int(s) for s in args.seasons.split(",") if s.strip()]
    else:
        seasons = avail[-3:]
    seasons = [s for s in seasons if s in avail]
    season_strs = [str(s) for s in seasons]

    per_year = {str(y): build_season(y) for y in seasons}
    team_names = load_team_names()

    # Empirical-Bayes K_pos (pooled across emitted seasons) + R_per_E
    k_pos, k_mle = compute_k_pos(per_year, season_strs)
    r_per_e = compute_r_per_e(seasons)

    # club_id -> latest display name (clubs.json 우선, 없으면 시즌 팀명)
    clubs_meta_path = PUB_GAMES / "clubs.json"
    clubs_meta = json.loads(clubs_meta_path.read_text(encoding="utf-8")) if clubs_meta_path.exists() else {}

    # collect clubs across seasons
    all_clubs: set[str] = set()
    for s in season_strs:
        all_clubs |= set(per_year[s]["club_players"].keys())

    clubs_out: dict[str, dict] = {}
    for club in sorted(all_clubs, key=lambda c: (clubs_meta.get(c, {}).get("latest_name") or "", c)):
        club_seasons = [s for s in season_strs if club in per_year[s]["club_players"]]
        if not club_seasons:
            continue
        # player index list: recent season order first, then remaining
        p_list: list[str] = []
        p_index: dict[str, int] = {}
        for s in reversed(club_seasons):
            for pid in sorted(per_year[s]["club_players"][club]):
                if pid not in p_index:
                    p_index[pid] = len(p_list)
                    p_list.append(pid)

        ps: dict[str, list] = {}
        ds: dict[str, list] = {}
        sl: dict[str, list] = {}
        fmt: dict[str, int] = {}
        um: dict[str, list] = {}
        for s in club_seasons:
            sc = per_year[s]["starts_count"]
            ec = per_year[s]["err_count"]
            eg = per_year[s]["err_games"]
            cc = per_year[s]["chance_count"]
            umc = per_year[s]["unmapped_count"]
            wst = per_year[s]["starts_count"]
            ws = per_year[s]["weighted_starts"]
            wstart = per_year[s]["wstart"]
            players = sorted(per_year[s]["club_players"][club])

            # player x position stats: [pidx, [[posIdx, g, estE, errFreeG, chances], ...]]
            season_ps = []
            for pid in players:
                entries = []
                for pos in POSITIONS:
                    g = sc.get((club, pid, pos), 0)
                    if g <= 0:
                        continue
                    e = ec.get((club, pid, pos), 0)
                    z = g - len(eg.get((club, pid, pos), ()))
                    ch = cc.get((club, pid, pos), 0)
                    entries.append([POS_INDEX[pos], g, e, z, ch])
                if entries:
                    season_ps.append([p_index[pid], entries])
            ps[s] = season_ps

            # unmapped (position=None 또는 중복 선발로 대표에서 밀린 선발 횟수)
            season_um = []
            for pid in players:
                n = umc.get((club, pid), 0)
                if n > 0:
                    season_um.append([p_index[pid], n])
            if season_um:
                um[s] = season_um

            # 평균/최반 타순 (선발 출전 기준)
            season_sl = []
            for (c2, pid), hist in per_year[s]["slot_hist"].items():
                if c2 != club or pid not in p_index or not hist:
                    continue
                tot = sum(hist.values())
                avg = round(sum(k * v for k, v in hist.items()) / tot, 1)
                mode = hist.most_common(1)[0][0]
                season_sl.append([p_index[pid], avg, mode])
            season_sl.sort()
            sl[s] = season_sl

            # recent-weighted P(start) 상위 10명 → 포지션 DP (EDRS + 경험 안정화)
            ranked = sorted(
                players,
                key=lambda pid: (
                    -ws.get((club, pid), 0.0),
                    -sum(sc.get((club, pid, p), 0) for p in POSITIONS),
                    pid,
                ),
            )
            selected = ranked[: len(FULL_POSITIONS)]
            score_fn = make_position_score(club, per_year[s], k_pos, r_per_e["pooled"])
            assigned = assign_positions_dp(selected, FULL_POSITIONS, score_fn)

            # batting order key: average slot (해당 시즌 전체 선발 기준)
            slot_avg = {}
            for (c2, pid), (ssum, cnt) in per_year[s]["slot_sum"].items():
                if c2 == club and pid in assigned and cnt:
                    slot_avg[pid] = ssum / cnt
            entries = sorted(
                assigned.items(),
                key=lambda kv: (slot_avg.get(kv[0], 99), -sc.get((club, kv[0], kv[1]), 0), kv[0]),
            )
            ds[s] = [
                [p_index[pid], POS_INDEX[pos], round(wstart.get((club, pid), 0.0), 3)]
                for pid, pos in entries
            ]

            dh_dominant = per_year[s]["dh_games"].get(club, 0) >= per_year[s]["p_games"].get(club, 0)
            fmt[s] = 1 if dh_dominant else 0

        name = (
            clubs_meta.get(club, {}).get("latest_name")
            or next((team_names.get(s, {}).get(p_list[i]) for s in reversed(club_seasons) for i in range(len(p_list))), None)
            or club
        )
        clubs_out[club] = {"name": name, "p": p_list, "ps": ps, "ds": ds, "sl": sl, "fmt": fmt}
        if um:
            clubs_out[club]["um"] = um

    team_map: dict[str, dict[str, str]] = {}
    for s in season_strs:
        m = {team: cid for team, cid in (team_names.get(s) or {}).items() if cid in clubs_out}
        if m:
            team_map[s] = m

    out = {
        "meta": {
            "version": 2,
            "generatedAt": date.today().isoformat(),
            "seasons": season_strs,
            "positions": POSITIONS,
            "description": (
                "박스스코어(game_bat_*) 선발 라인업 및 ROE(실책출루) 수비 포지션 기반 추정 실책 요약. "
                "실책은 해당 경기 상대 타자 ROE 이벤트의 수비 포지션(pa[3])을 그 경기 선발 수비수에게 귀속한 추정치이며, "
                "타구 기회(chances)는 모든 인플레이 타자의 pa[3] 수비 포지션으로 집계합니다. "
                "기본 라인업(ds)은 game_date 기반 지수감쇠(반감기 H=120일) 최근성 가중 P(start) 상위 10명을 "
                "Gamma-Poisson EB 실책율 기반 EDRS(기대실점) + 경험 안정화 목적함수로 포지션 배정한 결과입니다."
            ),
            "recency": {
                "halfLifeDays": RECENCY_HALF_LIFE_DAYS,
                "anchor": "club last game date of the season",
            },
            "scoring": {
                "expWeight": EXPERIENCE_WEIGHT,
                "expCap": EXPERIENCE_CAP,
                "primaryBonus": PRIMARY_BONUS,
            },
            "kPos": k_pos,
            "kPosMle": k_mle,
            "rPerE": r_per_e,
            "fields": {
                "lgPos[season][posIdx]": "리그 평균 추정 실책/선발경기 (positions 순서)",
                "lgCh[season][posIdx]": "리그 평균 타구 기회/선발경기 (positions 순서)",
                "muCh[season][posIdx]": "리그 평균 추정 실책/타구 기회 (positions 순서)",
                "kPos[pos]": "Gamma-Poisson EB 사전 경기수 K_pos (pooled marginal MLE, [10,80] 안정화)",
                "rPerE": "실책 1개당 실점 R_per_E (연도별·3년 pooled 연도고정효과 OLS)",
                "teamMap[season][teamName]": "club_id",
                "clubs[club].p[pidx]": "player_id",
                "clubs[club].ps[season]": "[[pidx, [[posIdx, g, estE, errFreeG, chances], ...]], ...]",
                "clubs[club].ds[season]": "[[pidx, posIdx, wStart], ...] 최근성 가중 P(start) 상위 10인 기본 라인업 (타순 순)",
                "clubs[club].sl[season]": "[[pidx, avgSlot, modeSlot], ...] 선발 출전 기준 평균·최빈 타순",
                "clubs[club].fmt[season]": "1=지명타자(DH) 주력, 0=투수 타격(P) 주력",
                "clubs[club].um[season]": "[[pidx, n], ...] 포지션=None 또는 같은 포지션 중복 선발로 포지션이 확정되지 않은 선발 횟수",
            },
        },
        "lgPos": {s: [per_year[s]["lg_pos"][p] for p in POSITIONS] for s in season_strs},
        "lgCh": {s: [per_year[s]["lg_ch"][p] for p in POSITIONS] for s in season_strs},
        "muCh": {s: [per_year[s]["mu_ch"][p] for p in POSITIONS] for s in season_strs},
        "teamMap": team_map,
        "clubs": clubs_out,
    }

    if not clubs_out:
        print("❌ lineup_defense 결과 구단 0건 — 기존 파일을 덮어쓰지 않습니다.", file=sys.stderr)
        raise SystemExit(1)

    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    _atomic_write_text(OUT_PATH, text)
    size = OUT_PATH.stat().st_size
    print(f"wrote {OUT_PATH.relative_to(ROOT)} ({size/1024:.1f} KB, seasons={season_strs})")
    print("lgPos:")
    for s in season_strs:
        print(" ", s, {p: per_year[s]["lg_pos"][p] for p in POSITIONS})
    print("kPos (clipped):", k_pos)
    print("kPosMle (raw):", k_mle)
    print("rPerE:", r_per_e)
    print(f"clubs={len(clubs_out)} teamMap seasons={list(team_map)}")


if __name__ == "__main__":
    main()
