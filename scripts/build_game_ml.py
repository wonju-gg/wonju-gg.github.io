#!/usr/bin/env python3
"""Stage 2 ML & Mathematical Optimization Engine using parsed Gameone schedules & boxscores.

Reads ONLY cleaned JSONs from data/out/games/ and public/data/.
Outputs compact web artifact to public/data/math/game_ml_insights.json
and indented report copy to data/out/math/game_ml_insights.json.
"""

from __future__ import annotations

import gzip
import json
import math
import re
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path
from typing import Any

import numpy as np
from scipy.sparse import lil_matrix
from scipy.sparse.linalg import lsqr
from scipy.stats import norm
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.mixture import GaussianMixture
from sklearn.preprocessing import StandardScaler

from core.loader import EXCLUDED_SEASONS, is_excluded_season

ROOT = Path(__file__).resolve().parents[1]
OUT_GAMES = ROOT / "data" / "out" / "games"
PUB_DATA = ROOT / "public" / "data"
PUB_GAMES = PUB_DATA / "games"
OUT_MATH = ROOT / "data" / "out" / "math"
PUB_MATH = PUB_DATA / "math"

ALIAS_PATH = ROOT / "config" / "player-aliases.json"
PLAYER_ALIASES: dict[str, str] = (
    json.loads(ALIAS_PATH.read_text(encoding="utf-8")).get("aliases", {})
    if ALIAS_PATH.exists()
    else {}
)

SABER_RULES_PATH = ROOT / "config" / "saber-rules.json"
_SABER_W = (
    json.loads(SABER_RULES_PATH.read_text(encoding="utf-8")).get("wobaWeights", {})
    if SABER_RULES_PATH.exists()
    else {}
)
WOBA_W = {
    "uBB": float(_SABER_W.get("uBB", 0.69)),
    "HBP": float(_SABER_W.get("hbp", 0.72)),
    "1B": float(_SABER_W.get("single", 0.89)),
    "2B": float(_SABER_W.get("double", 1.27)),
    "3B": float(_SABER_W.get("triple", 1.62)),
    "HR": float(_SABER_W.get("hr", 2.10)),
}
MIN_LATEST_BOX_PA = 15


def resolve_pid(pid: str | None) -> str:
    if not pid:
        return ""
    return PLAYER_ALIASES.get(pid, pid)


def norm_club_key(cid: str | None, name: str | None) -> str:
    c = (cid or "").strip()
    if c and c != "0":
        return f"C:{c}"
    n = re.sub(r"\s+", "", name or "").strip()
    return f"N:{n}" if n else ""


#: 현재 운영 중인 구장 — bestPark·파크팩터 집계는 태장 2·3·4구장만 쓴다(태장 1구장은 운영 종료 · 원본 기록 보존).
ACTIVE_STADIUMS = {"태장2구장", "태장3구장", "태장4구장"}


def norm_stadium_alias(s: str | None) -> str:
    raw = re.sub(r"\s+", "", s or "").strip()
    aliases = {
        "제1구장": "태장1구장",
        "1구장": "태장1구장",
        "제2구장": "태장2구장",
        "2구장": "태장2구장",
        "제3구장": "태장3구장",
        "3구장": "태장3구장",
        "제4구장": "태장4구장",
        "4구장": "태장4구장",
        "치악야구장": "치악",
        "원주중학교": "원중",
        "우산1구장": "우산동1구장",
        "우산2구장": "우산동2구장",
    }
    return aliases.get(raw, raw)


def iter_boxscore_files(prefix: str) -> list[tuple[str, Path]]:
    """`{prefix}_{연도}.json` 박스스코어 파일을 (연도, 경로) 정렬 목록으로 돌려준다.

    제외 시즌(EXCLUDED_SEASONS, 현재 없음) 파일은 읽지 않는다(core.loader 단일 규칙).
    """
    out: list[tuple[str, Path]] = []
    for fp in sorted(OUT_GAMES.glob(f"{prefix}_*.json")):
        m = re.match(rf"{re.escape(prefix)}_(\d{{4}})\.json$", fp.name)
        if not m:
            continue
        yr = m.group(1)
        if is_excluded_season(yr):
            continue
        out.append((yr, fp))
    return out


# ----------------------------------------------------------------------------
# 1. Time-Varying Margin-of-Victory Team Elo + Ridge SRS (2008-2026)
# ----------------------------------------------------------------------------
def build_team_elo_and_srs(
    schedule_games: list[dict[str, Any]],
) -> tuple[dict[str, Any], dict[int, dict[str, float]]]:
    ordered = sorted(
        schedule_games,
        key=lambda g: (g["season"], g.get("game_date") or "", g.get("time") or "", g["game_idx"]),
    )

    elos: dict[str, float] = {}
    last_season: dict[str, int] = {}
    latest_name: dict[str, str] = {}
    latest_div: dict[str, str] = {}
    season_rec: dict[tuple[int, str], list[int]] = defaultdict(lambda: [0, 0, 0, 0])  # g, w, l, t
    recent_form: dict[str, list[str]] = defaultdict(list)
    season_form: dict[tuple[int, str], list[str]] = defaultdict(list)
    season_name: dict[tuple[int, str], str] = {}
    season_end_elo: dict[tuple[int, str], float] = {}

    eval_sq_err: list[float] = []
    eval_logloss: list[float] = []
    eval_acc: list[int] = []
    pregame_elo_by_gid: dict[int, dict[str, float]] = {}

    K = 24.0
    for g in ordered:
        yr = int(g["season"])
        if g.get("is_forfeit") or g.get("team1_score") is None or g.get("team2_score") is None:
            continue

        k1 = norm_club_key(g.get("team1_club_id"), g.get("team1_name"))
        k2 = norm_club_key(g.get("team2_club_id"), g.get("team2_name"))
        if not k1 or not k2 or k1 == k2:
            continue

        lg = g.get("league_norm") or ""
        for k, nm in ((k1, g.get("team1_name")), (k2, g.get("team2_name"))):
            if nm:
                latest_name[k] = nm
                season_name[(yr, k)] = nm
            if lg in ("북원", "영서"):
                latest_div[k] = lg
            if k not in elos:
                anchor = 1520.0 if lg == "북원" else (1485.0 if lg == "영서" else 1500.0)
                elos[k] = anchor
                last_season[k] = yr
            elif last_season[k] < yr:
                gap = yr - last_season[k]
                anchor = (
                    1520.0
                    if latest_div.get(k) == "북원"
                    else (1485.0 if latest_div.get(k) == "영서" else 1500.0)
                )
                keep = max(0.35, 0.78 ** gap)
                elos[k] = keep * elos[k] + (1.0 - keep) * anchor
                last_season[k] = yr

        r1, r2 = elos[k1], elos[k2]
        pregame_elo_by_gid[int(g["game_idx"])] = {k1: r1, k2: r2}
        p1 = 1.0 / (1.0 + 10.0 ** ((r2 - r1) / 400.0))
        s1 = int(g["team1_score"])
        s2 = int(g["team2_score"])
        margin = s1 - s2
        actual = 1.0 if margin > 0 else (0.0 if margin < 0 else 0.5)

        if yr >= 2009 and margin != 0:
            p_clip = min(1.0 - 1e-6, max(1e-6, p1))
            eval_sq_err.append((p1 - actual) ** 2)
            eval_logloss.append(-(actual * math.log(p_clip) + (1.0 - actual) * math.log(1.0 - p_clip)))
            eval_acc.append(1 if ((p1 >= 0.5 and actual == 1.0) or (p1 < 0.5 and actual == 0.0)) else 0)

        elo_diff_fav = (
            abs(r1 - r2)
            if (margin > 0 and r1 >= r2) or (margin < 0 and r2 >= r1)
            else -abs(r1 - r2)
        )
        mov_mult = math.log(abs(margin) + 1.0, 2.0) * (2.2 / (elo_diff_fav * 0.001 + 2.2))
        mov_mult = max(0.75, min(2.4, mov_mult))
        delta = K * mov_mult * (actual - p1)
        elos[k1] = r1 + delta
        elos[k2] = r2 - delta
        season_end_elo[(yr, k1)] = elos[k1]
        season_end_elo[(yr, k2)] = elos[k2]

        season_rec[(yr, k1)][0] += 1
        season_rec[(yr, k2)][0] += 1
        if margin > 0:
            season_rec[(yr, k1)][1] += 1
            season_rec[(yr, k2)][2] += 1
            recent_form[k1].append("W")
            recent_form[k2].append("L")
            season_form[(yr, k1)].append("W")
            season_form[(yr, k2)].append("L")
        elif margin < 0:
            season_rec[(yr, k1)][2] += 1
            season_rec[(yr, k2)][1] += 1
            recent_form[k1].append("L")
            recent_form[k2].append("W")
            season_form[(yr, k1)].append("L")
            season_form[(yr, k2)].append("W")
        else:
            season_rec[(yr, k1)][3] += 1
            season_rec[(yr, k2)][3] += 1
            recent_form[k1].append("T")
            recent_form[k2].append("T")
            season_form[(yr, k1)].append("T")
            season_form[(yr, k2)].append("T")

    max_yr = max(int(g["season"]) for g in ordered)
    recent_games = [
        g
        for g in ordered
        if int(g["season"]) >= max_yr - 2
        and not g.get("is_forfeit")
        and g.get("team1_score") is not None
        and g.get("team2_score") is not None
    ]
    club_keys = sorted(
        {norm_club_key(g.get("team1_club_id"), g.get("team1_name")) for g in recent_games}
        | {norm_club_key(g.get("team2_club_id"), g.get("team2_name")) for g in recent_games}
        - {""}
    )
    c_idx = {c: i for i, c in enumerate(club_keys)}
    n_clubs = len(club_keys)
    srs_map: dict[str, dict[str, float]] = {}

    if n_clubs >= 4 and len(recent_games) >= 20:
        n_rows = len(recent_games) * 2
        A = lil_matrix((n_rows, 2 * n_clubs + 1), dtype=np.float64)
        b = np.zeros(n_rows, dtype=np.float64)
        for idx, g in enumerate(recent_games):
            k1 = norm_club_key(g.get("team1_club_id"), g.get("team1_name"))
            k2 = norm_club_key(g.get("team2_club_id"), g.get("team2_name"))
            if k1 not in c_idx or k2 not in c_idx:
                continue
            w = math.sqrt(0.65 ** (max_yr - int(g["season"])))
            r_a, r_b = 2 * idx, 2 * idx + 1
            A[r_a, c_idx[k1]] = w
            A[r_a, n_clubs + c_idx[k2]] = -w
            A[r_a, 2 * n_clubs] = w
            b[r_a] = w * float(g["team1_score"])

            A[r_b, c_idx[k2]] = w
            A[r_b, n_clubs + c_idx[k1]] = -w
            A[r_b, 2 * n_clubs] = w
            b[r_b] = w * float(g["team2_score"])

        res = lsqr(A.tocsr(), b, damp=4.0)
        x = res[0]
        off_mean = float(np.mean(x[:n_clubs]))
        def_mean = float(np.mean(x[n_clubs : 2 * n_clubs]))
        for c, i in c_idx.items():
            off_v = float(x[i] - off_mean)
            def_v = float(x[n_clubs + i] - def_mean)
            srs_map[c] = {
                "srs": round(off_v + def_v, 2),
                "offSrs": round(off_v, 2),
                "defSrs": round(def_v, 2),
            }

    # Prevent duplicate team-name overwrite: prioritize latest active season, current-season games, then Elo
    active_clubs = {k for k, yr in last_season.items() if yr >= max_yr - 1}
    sorted_active = sorted(
        active_clubs,
        key=lambda x: (-last_season[x], -season_rec.get((max_yr, x), [0])[0], -elos[x]),
    )
    team_power: dict[str, Any] = {}
    club_to_team: dict[str, str] = {}
    for k in sorted_active:
        nm = latest_name.get(k, k)
        club_tag = k.replace("C:", "").replace("N:", "")
        key_out = nm
        if key_out in team_power:
            div_tag = latest_div.get(k) or club_tag
            alt_key = f"{nm} ({div_tag})"
            key_out = alt_key if alt_key not in team_power else f"{nm} ({club_tag})"

        rec_cur = season_rec.get((max_yr, k), [0, 0, 0, 0])
        form = "".join(recent_form[k][-5:])
        srs_entry = srs_map.get(k, {"srs": 0.0, "offSrs": 0.0, "defSrs": 0.0})
        team_power[key_out] = {
            "club": club_tag,
            "div": latest_div.get(k, ""),
            "elo": round(elos[k], 1),
            "srs": srs_entry["srs"],
            "offSrs": srs_entry["offSrs"],
            "defSrs": srs_entry["defSrs"],
            "g": rec_cur[0],
            "w": rec_cur[1],
            "l": rec_cur[2],
            "t": rec_cur[3],
            "lastSeason": last_season[k],
            "form5": form,
        }
        if k.startswith("C:"):
            club_to_team[club_tag] = key_out

    team_power = dict(sorted(team_power.items(), key=lambda kv: -kv[1]["elo"]))

    season_team_power: dict[str, dict[str, Any]] = defaultdict(dict)
    for (yr, k), f_list in season_form.items():
        if is_excluded_season(yr):
            continue
        nm = season_name.get((yr, k))
        if not nm:
            continue
        season_team_power[str(yr)][nm] = {
            "elo": round(season_end_elo.get((yr, k), 1500.0), 1),
            "form5": "".join(f_list[-5:]),
        }

    return (
        {
            "eloValidation": {
                "gamesEvaluated": len(eval_sq_err),
                "accuracy": round(float(np.mean(eval_acc)) * 100.0, 2) if eval_acc else None,
                "brier": round(float(np.mean(eval_sq_err)), 4) if eval_sq_err else None,
                "logLoss": round(float(np.mean(eval_logloss)), 4) if eval_logloss else None,
                "naiveBrier": 0.25,
                "naiveLogLoss": 0.6931,
            },
            "teamPower": team_power,
            "clubToTeam": club_to_team,
            "seasonTeamPower": dict(sorted(season_team_power.items())),
        },
        pregame_elo_by_gid,
    )


# ----------------------------------------------------------------------------
# 2. League-Adjusted Park & Time-of-Day Factors (2008-2026)
# ----------------------------------------------------------------------------
def build_park_and_time_factors(schedule_games: list[dict[str, Any]]) -> dict[str, Any]:
    season_totals: dict[int, list[float]] = defaultdict(lambda: [0.0, 0.0])  # runs, games
    season_lg_totals: dict[tuple[int, str], list[float]] = defaultdict(lambda: [0.0, 0.0])
    valid: list[tuple[int, str, str | None, str, float]] = []

    for g in schedule_games:
        if g.get("is_forfeit") or g.get("team1_score") is None or g.get("team2_score") is None:
            continue
        yr = int(g["season"])
        lg = (g.get("league_norm") or "").strip()
        tot = float(g["team1_score"] + g["team2_score"])
        season_totals[yr][0] += tot
        season_totals[yr][1] += 1.0
        if lg:
            season_lg_totals[(yr, lg)][0] += tot
            season_lg_totals[(yr, lg)][1] += 1.0
        valid.append((yr, norm_stadium_alias(g.get("stadium")), g.get("time_bucket"), lg, tot))

    season_avg = {yr: (v[0] / v[1]) for yr, v in season_totals.items() if v[1] > 0}
    season_lg_avg = {k: (v[0] / v[1]) for k, v in season_lg_totals.items() if v[1] >= 10}

    park_acc: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0])  # obs_r, exp_r, games
    time_acc: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0])

    for yr, stad, tb, lg, tot in valid:
        exp = season_lg_avg.get((yr, lg)) or season_avg.get(yr)
        if not exp or exp <= 0:
            continue
        if stad:
            park_acc[stad][0] += tot
            park_acc[stad][1] += exp
            park_acc[stad][2] += 1.0
        if tb:
            time_acc[tb][0] += tot
            time_acc[tb][1] += exp
            time_acc[tb][2] += 1.0

    # Empirical Bayes shrinkage toward 100 (prior = 40 games)
    PRIOR_G = 40.0
    stadiums = {}
    for stad, (obs, exp, cnt) in sorted(park_acc.items(), key=lambda x: -x[1][2]):
        if cnt < 25 or stad not in ACTIVE_STADIUMS:
            continue
        avg_exp = exp / cnt
        pf = ((obs + PRIOR_G * avg_exp) / (exp + PRIOR_G * avg_exp)) * 100.0
        stadiums[stad] = {
            "games": int(cnt),
            "avgRuns": round(obs / cnt, 2),
            "parkFactor": round(pf, 1),
        }

    time_factors = {}
    for tb, (obs, exp, cnt) in sorted(time_acc.items(), key=lambda x: -x[1][2]):
        avg_exp = exp / max(1.0, cnt)
        tf = ((obs + PRIOR_G * avg_exp) / (exp + PRIOR_G * avg_exp)) * 100.0
        time_factors[tb] = {
            "games": int(cnt),
            "avgRuns": round(obs / cnt, 2),
            "runFactor": round(tf, 1),
        }

    return {"stadiums": stadiums, "timeBuckets": time_factors}


# ----------------------------------------------------------------------------
# 3. Leakage-Free Contact Quality xwOBA/xBA + Causal Per-Year Snapshots
# ----------------------------------------------------------------------------
def build_batted_ball_xwoba(
    games_lookup: dict[int, dict[str, Any]],
) -> tuple[dict[str, Any], dict[tuple[str, int], dict[str, float]]]:
    by_player_season: dict[tuple[str, str], dict[str, float]] = defaultdict(
        lambda: defaultdict(float)
    )
    by_player_career: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    game_logs: dict[str, list[tuple[str, float, int]]] = defaultdict(list)

    bip_total = 0.0
    bip_hits_non_hr = 0.0
    bip_woba_non_hr = 0.0
    bip_tb_non_hr = 0.0
    tot_s1 = 0.0
    tot_d2 = 0.0
    tot_d3 = 0.0

    bat_files = iter_boxscore_files("game_bat")
    all_rows: list[tuple[str, dict[str, Any]]] = []
    for yr, fp in bat_files:
        rows = json.loads(fp.read_text(encoding="utf-8"))
        for r in rows:
            all_rows.append((yr, r))
            ab = float(r.get("ab") or 0)
            so = float(r.get("so") or 0)
            hr = float(r.get("hr") or 0)
            sf = float(r.get("sf") or 0)
            s1 = float(r.get("s1") or 0)
            d2 = float(r.get("d2") or 0)
            d3 = float(r.get("d3") or 0)
            bip = max(0.0, ab - so - hr + sf)
            bip_total += bip
            tot_s1 += s1
            tot_d2 += d2
            tot_d3 += d3
            bip_hits_non_hr += s1 + d2 + d3
            bip_tb_non_hr += s1 + 2.0 * d2 + 3.0 * d3
            bip_woba_non_hr += (
                WOBA_W["1B"] * s1 + WOBA_W["2B"] * d2 + WOBA_W["3B"] * d3
            )

    lg_babip_non_hr = (bip_hits_non_hr / bip_total) if bip_total > 0 else 0.36
    lg_bip_woba = (bip_woba_non_hr / bip_total) if bip_total > 0 else 0.38
    lg_bip_tb = (bip_tb_non_hr / bip_total) if bip_total > 0 else 0.48
    if bip_total > 0:
        tot_bip_out = max(0.0, bip_total - (tot_s1 + tot_d2 + tot_d3))
        var_bip = (
            tot_s1 * (WOBA_W["1B"] - lg_bip_woba) ** 2
            + tot_d2 * (WOBA_W["2B"] - lg_bip_woba) ** 2
            + tot_d3 * (WOBA_W["3B"] - lg_bip_woba) ** 2
            + tot_bip_out * (0.0 - lg_bip_woba) ** 2
        ) / bip_total
        sigma_bip = math.sqrt(max(0.04, var_bip))
    else:
        sigma_bip = 0.48

    # Accumulate player contact features
    for yr, r in all_rows:
        pid = resolve_pid(r.get("player_id"))
        if not pid:
            continue
        pa = float(r.get("pa") or 0)
        ab = float(r.get("ab") or 0)
        h = float(r.get("h") or 0)
        s1 = float(r.get("s1") or 0)
        d2 = float(r.get("d2") or 0)
        d3 = float(r.get("d3") or 0)
        hr = float(r.get("hr") or 0)
        bb = float(r.get("bb") or 0)
        ibb = float(r.get("ibb") or 0)
        hbp = float(r.get("hbp") or 0)
        so = float(r.get("so") or 0)
        sf = float(r.get("sf") or 0)
        roe = float(r.get("roe") or 0)
        pu = float(r.get("pu") or 0)
        ld = float(r.get("ld") or 0)
        fb = float(r.get("fb") or 0)
        gb = float(r.get("gb") or 0)
        dc = r.get("dir_cnt") or {}
        of_dir = float(dc.get("LF", 0) + dc.get("LC", 0) + dc.get("CF", 0) + dc.get("RC", 0) + dc.get("RF", 0))
        gap_dir = float(dc.get("LC", 0) + dc.get("RC", 0))
        if_dir = float(dc.get("IF", 0))

        for target in (by_player_season[(pid, yr)], by_player_career[pid]):
            target["pa"] += pa
            target["ab"] += ab
            target["h"] += h
            target["s1"] += s1
            target["d2"] += d2
            target["d3"] += d3
            target["hr"] += hr
            target["bb"] += bb
            target["ibb"] += ibb
            target["hbp"] += hbp
            target["so"] += so
            target["sf"] += sf
            target["roe"] += roe
            target["pu"] += pu
            target["ld"] += ld
            target["fb"] += fb
            target["gb"] += gb
            target["of_dir"] += of_dir
            target["gap_dir"] += gap_dir
            target["if_dir"] += if_dir

        gmeta = games_lookup.get(int(r["game_idx"]))
        gdate = (gmeta.get("game_date") if gmeta else None) or f"{yr}-00-00"
        if pa > 0:
            obp_g = (h + bb + hbp) / max(1.0, ab + bb + hbp + sf)
            slg_g = (s1 + 2 * d2 + 3 * d3 + 4 * hr) / max(1.0, ab) if ab > 0 else 0.0
            game_logs[pid].append((gdate, obp_g + slg_g, int(pa)))

    def contact_vec(d: dict[str, float]) -> tuple[list[float], float, float] | None:
        ab = d["ab"]
        bip = max(0.0, ab - d["so"] - d["hr"] + d["sf"])
        if bip <= 0:
            return None
        dir_tot = d["of_dir"] + d["if_dir"]
        traj_tot = d["gb"] + d["ld"] + d["fb"] + d["pu"]
        of_rate = (d["of_dir"] + 6.0 * 0.45) / (dir_tot + 6.0)
        gap_rate = (d["gap_dir"] + 4.0 * 0.25) / (d["of_dir"] + 4.0)
        ld_rate = (d["ld"] + 4.0 * 0.03) / (traj_tot + 4.0)
        fb_rate = (d["fb"] + 4.0 * 0.32) / (traj_tot + 4.0)
        gb_rate = (d["gb"] + 4.0 * 0.47) / (traj_tot + 4.0)
        pu_rate = (d["pu"] + 4.0 * 0.18) / (traj_tot + 4.0)
        return [of_rate, gap_rate, ld_rate, fb_rate, gb_rate, pu_rate], bip, of_rate

    def fit_contact_models(max_train_yr: str | None = None):
        X_c, y_w_c, y_b_c, y_t_c, w_c = [], [], [], [], []
        for (pid, yr), d_prev in by_player_season.items():
            if max_train_yr is not None and yr > max_train_yr:
                continue
            if d_prev["pa"] < 12:
                continue
            cv = contact_vec(d_prev)
            if cv is None:
                continue
            ab = d_prev["ab"]
            bip = max(1.0, ab - d_prev["so"] - d_prev["hr"] + d_prev["sf"])
            bip_woba = (WOBA_W["1B"] * d_prev["s1"] + WOBA_W["2B"] * d_prev["d2"] + WOBA_W["3B"] * d_prev["d3"]) / bip
            bip_babip = (d_prev["s1"] + d_prev["d2"] + d_prev["d3"]) / bip
            bip_tb = (d_prev["s1"] + 2.0 * d_prev["d2"] + 3.0 * d_prev["d3"]) / bip
            X_c.append(cv[0])
            y_w_c.append(bip_woba)
            y_b_c.append(bip_babip)
            y_t_c.append(bip_tb)
            w_c.append(min(bip, 60.0))
        if len(X_c) < 40:
            return None
        Xa = np.array(X_c, dtype=np.float64)
        wa = np.array(w_c, dtype=np.float64)
        m_w = Ridge(alpha=25.0).fit(Xa, np.array(y_w_c), sample_weight=wa)
        m_b = Ridge(alpha=25.0).fit(Xa, np.array(y_b_c), sample_weight=wa)
        m_t = Ridge(alpha=25.0).fit(Xa, np.array(y_t_c), sample_weight=wa)
        return m_w, m_b, m_t

    def calc_xwoba(d: dict[str, float], models=None) -> dict[str, float] | None:
        ab = d["ab"]
        ubb = max(0.0, d["bb"] - d["ibb"])
        den = ab + ubb + d["hbp"] + d["sf"]
        if den < 5:
            return None
        actual_woba = (
            WOBA_W["uBB"] * ubb
            + WOBA_W["HBP"] * d["hbp"]
            + WOBA_W["1B"] * d["s1"]
            + WOBA_W["2B"] * d["d2"]
            + WOBA_W["3B"] * d["d3"]
            + WOBA_W["HR"] * d["hr"]
        ) / den

        cv = contact_vec(d)
        if cv is None:
            return None
        feat, bip, of_rate = cv

        if models is not None:
            m_w, m_b, m_t = models
            x_arr = np.array([feat], dtype=np.float64)
            prior_bip_woba = float(np.clip(m_w.predict(x_arr)[0], 0.15, 0.70))
            prior_babip = float(np.clip(m_b.predict(x_arr)[0], 0.15, 0.60))
            prior_tb = float(np.clip(m_t.predict(x_arr)[0], 0.15, 0.90))
        else:
            prior_bip_woba = lg_bip_woba
            prior_babip = lg_babip_non_hr
            prior_tb = lg_bip_tb

        raw_bip_woba = (WOBA_W["1B"] * d["s1"] + WOBA_W["2B"] * d["d2"] + WOBA_W["3B"] * d["d3"]) / bip
        PRIOR_BIP = 45.0
        exp_bip_woba = (bip * raw_bip_woba + PRIOR_BIP * prior_bip_woba) / (bip + PRIOR_BIP)

        xwoba = (
            WOBA_W["uBB"] * ubb
            + WOBA_W["HBP"] * d["hbp"]
            + WOBA_W["HR"] * d["hr"]
            + bip * exp_bip_woba
        ) / den

        raw_babip = (d["s1"] + d["d2"] + d["d3"]) / bip
        exp_babip = (bip * raw_babip + PRIOR_BIP * prior_babip) / (bip + PRIOR_BIP)
        xba = (d["hr"] + bip * exp_babip) / max(1.0, ab)

        raw_tb_bip = (d["s1"] + 2.0 * d["d2"] + 3.0 * d["d3"]) / bip
        exp_tb_bip = (bip * raw_tb_bip + PRIOR_BIP * prior_tb) / (bip + PRIOR_BIP)
        xslg = (4.0 * d["hr"] + bip * exp_tb_bip) / max(1.0, ab)

        gap_woba = actual_woba - xwoba
        shrink_fac = (bip / max(1.0, den)) * (PRIOR_BIP / (bip + PRIOR_BIP))
        se_gap = shrink_fac * (sigma_bip / math.sqrt(max(1.0, bip)))
        luck_z = gap_woba / max(1e-4, se_gap)

        return {
            "pa": int(d["pa"]),
            "woba": round(actual_woba, 3),
            "xwoba": round(xwoba, 3),
            "xba": round(xba, 3),
            "xslg": round(xslg, 3),
            "babip": round(raw_babip, 3),
            "xbabip": round(exp_babip, 3),
            "babipGap": round(raw_babip - exp_babip, 3),
            "ofPct": round(of_rate * 100.0, 1),
            "luckGap": round(gap_woba, 3),
            "luckZ": round(luck_z, 2),
        }

    # Strictly causal rolling-origin CV on consecutive boxscore seasons
    avail_yrs = sorted({yr for _, yr in by_player_season.keys()})
    pairs = [(y1, y2) for y1, y2 in zip(avail_yrs, avail_yrs[1:]) if int(y2) - int(y1) == 1]
    err_raw: list[float] = []
    err_xwoba: list[float] = []
    weights_cv: list[float] = []
    for y_prev, y_next in pairs:
        fold_models = fit_contact_models(max_train_yr=y_prev)
        for (pid, yr), d_prev in by_player_season.items():
            if yr != y_prev or d_prev["pa"] < 12:
                continue
            d_next = by_player_season.get((pid, y_next))
            if not d_next or d_next["pa"] < 15:
                continue
            prev_m = calc_xwoba(d_prev, fold_models)
            next_m = calc_xwoba(d_next, fold_models)
            if not prev_m or not next_m:
                continue
            err_raw.append(abs(prev_m["woba"] - next_m["woba"]))
            err_xwoba.append(abs(prev_m["xwoba"] - next_m["woba"]))
            weights_cv.append(min(d_next["pa"], 50.0))

    raw_wmae = float(np.average(err_raw, weights=weights_cv)) if err_raw else None
    xwoba_wmae = float(np.average(err_xwoba, weights=weights_cv)) if err_xwoba else None

    # Causal per-year snapshots (only stats up to year `yr`) for Conformal GBDT features
    batter_quality_by_year: dict[tuple[str, int], dict[str, float]] = {}
    models_by_yr = {yr: fit_contact_models(max_train_yr=yr) for yr in avail_yrs}
    pids_all = {pid for pid, _ in by_player_season.keys()}
    for pid in pids_all:
        cum: dict[str, float] = defaultdict(float)
        for yr in avail_yrs:
            d_yr = by_player_season.get((pid, yr))
            if d_yr:
                for k_f, v_f in d_yr.items():
                    cum[k_f] += v_f
            if cum.get("pa", 0.0) >= 8:
                snap = calc_xwoba(cum, models_by_yr.get(yr))
                if snap:
                    batter_quality_by_year[(pid, int(yr))] = {
                        "xwoba": snap["xwoba"],
                        "xba": snap["xba"],
                        "xslg": snap["xslg"],
                        "luckGap": snap["luckGap"],
                        "ofPct": snap["ofPct"],
                    }

    full_contact_models = fit_contact_models(max_train_yr=None)
    latest_box_yr = max(yr for _, yr in by_player_season.keys())
    player_quality: dict[str, Any] = {}
    for pid, d in by_player_career.items():
        m_car = calc_xwoba(d, full_contact_models)
        if not m_car or m_car["pa"] < 10:
            continue
        logs = sorted(game_logs.get(pid, []), key=lambda x: x[0])[-5:]
        ewma_ops = None
        if logs:
            num, den = 0.0, 0.0
            for i, (_, ops_v, pa_v) in enumerate(reversed(logs)):
                w = (0.72 ** i) * math.sqrt(max(1, pa_v))
                num += w * ops_v
                den += w
            ewma_ops = round(num / max(1e-6, den), 3)

        m_lat = (
            calc_xwoba(by_player_season[(pid, latest_box_yr)], full_contact_models)
            if (pid, latest_box_yr) in by_player_season
            else None
        )
        chosen = m_lat if (m_lat and m_lat["pa"] >= MIN_LATEST_BOX_PA) else m_car
        player_quality[pid] = {
            "xwoba": chosen["xwoba"],
            "woba": chosen["woba"],
            "xba": chosen["xba"],
            "xslg": chosen["xslg"],
            "babip": chosen["babip"],
            "xbabip": chosen["xbabip"],
            "babipGap": chosen["babipGap"],
            "luckGap": chosen["luckGap"],
            "luckZ": chosen["luckZ"],
            "ofPct": chosen["ofPct"],
            "ewma5Ops": ewma_ops,
            "boxPa": m_car["pa"],
        }

    # Add league-wide percentile rank for xwOBA among boxscore batters
    if player_quality:
        all_xw = sorted(v["xwoba"] for v in player_quality.values() if v.get("xwoba") is not None)
        n_xw = max(1, len(all_xw) - 1)
        for v in player_quality.values():
            xw = v.get("xwoba")
            if xw is not None and all_xw:
                idx = int(np.searchsorted(all_xw, xw, side="right")) - 1
                v["xwobaPct"] = round(max(0.0, min(100.0, (idx / n_xw) * 100.0)), 0)

    return (
        {
            "xwobaCv": {
                "pairsTested": pairs,
                "nObs": len(err_raw),
                "rawWobaWmae": round(raw_wmae, 4) if raw_wmae is not None else None,
                "xwobaWmae": round(xwoba_wmae, 4) if xwoba_wmae is not None else None,
                "improved": bool(raw_wmae and xwoba_wmae and xwoba_wmae < raw_wmae),
            },
            "batterQuality": player_quality,
        },
        batter_quality_by_year,
    )


# ----------------------------------------------------------------------------
# 4. Pitcher Fatigue & Rest-Day Curve (null-safe np/gsc/restDays)
# ----------------------------------------------------------------------------
def build_pitcher_fatigue() -> dict[str, Any]:
    buckets = {
        "0_DH": {"label": "당일 연속(더블헤더 2차)", "g": 0, "outs": 0, "er": 0, "bb": 0, "hbp": 0, "so": 0, "bf": 0, "np": 0, "np_g": 0},
        "1_5": {"label": "1~5일 단축 휴식", "g": 0, "outs": 0, "er": 0, "bb": 0, "hbp": 0, "so": 0, "bf": 0, "np": 0, "np_g": 0},
        "6_8": {"label": "6~8일 (주 1회 정상)", "g": 0, "outs": 0, "er": 0, "bb": 0, "hbp": 0, "so": 0, "bf": 0, "np": 0, "np_g": 0},
        "9_plus": {"label": "9일 이상 충분 휴식", "g": 0, "outs": 0, "er": 0, "bb": 0, "hbp": 0, "so": 0, "bf": 0, "np": 0, "np_g": 0},
    }
    heavy_prev = {"under70": [0, 0, 0, 0], "over70": [0, 0, 0, 0]}  # g, outs, er, bb+hbp
    pit_meta: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))

    for _yr, fp in iter_boxscore_files("game_pit"):
        rows = json.loads(fp.read_text(encoding="utf-8"))
        for r in rows:
            outs = int(r.get("outs") or 0)
            er = int(r.get("er") or 0)
            bb = int(r.get("bb") or 0)
            hbp = int(r.get("hbp") or 0)
            so = int(r.get("so") or 0)
            bf = int(r.get("bf") or 0)
            raw_np = r.get("np")
            np_cnt = int(raw_np) if raw_np is not None and int(raw_np) > 0 else None
            raw_gsc = r.get("gsc")
            dr = r.get("days_rest")
            prev_np = r.get("prev_game_np")

            if dr is not None and outs > 0:
                bk = "0_DH" if dr == 0 else ("1_5" if dr <= 5 else ("6_8" if dr <= 8 else "9_plus"))
                b = buckets[bk]
                b["g"] += 1
                b["outs"] += outs
                b["er"] += er
                b["bb"] += bb
                b["hbp"] += hbp
                b["so"] += so
                b["bf"] += bf
                if np_cnt is not None:
                    b["np"] += np_cnt
                    b["np_g"] += 1

            if prev_np is not None and int(prev_np) > 0 and outs > 0:
                hk = "over70" if int(prev_np) >= 70 else "under70"
                heavy_prev[hk][0] += 1
                heavy_prev[hk][1] += outs
                heavy_prev[hk][2] += er
                heavy_prev[hk][3] += bb + hbp

            pid = resolve_pid(r.get("player_id"))
            if pid and outs > 0:
                pm = pit_meta[pid]
                pm["g"] += 1
                pm["outs"] += outs
                if np_cnt is not None:
                    pm["np_sum"] += np_cnt
                    pm["np_g"] += 1
                    pm["np_max"] = max(pm["np_max"], float(np_cnt))
                if raw_gsc is not None:
                    pm["gsc_sum"] += float(raw_gsc)
                    pm["gsc_g"] += 1
                if dr is not None:
                    pm["rest_g"] += 1
                    if dr <= 5:
                        pm["short_rest_g"] += 1

    rest_curve = []
    for k in ("0_DH", "1_5", "6_8", "9_plus"):
        b = buckets[k]
        outs = b["outs"]
        bf = b["bf"]
        rest_curve.append({
            "key": k,
            "label": b["label"],
            "g": b["g"],
            "era7": round((b["er"] * 21.0) / outs, 2) if outs > 0 else None,
            "bbPct": round(((b["bb"] + b["hbp"]) * 100.0) / bf, 1) if bf > 0 else None,
            "kPct": round((b["so"] * 100.0) / bf, 1) if bf > 0 else None,
            "avgNp": round(b["np"] / b["np_g"], 1) if b["np_g"] > 0 else None,
        })

    prev_load = {}
    for hk, vals in heavy_prev.items():
        outs = vals[1]
        prev_load[hk] = {
            "g": vals[0],
            "era7": round((vals[2] * 21.0) / outs, 2) if outs > 0 else None,
            "bb7": round((vals[3] * 21.0) / outs, 2) if outs > 0 else None,
        }

    pitcher_profiles = {}
    for pid, pm in pit_meta.items():
        if pm["g"] < 2:
            continue
        pitcher_profiles[pid] = {
            "g": int(pm["g"]),
            "avgNp": round(pm["np_sum"] / pm["np_g"], 1) if pm["np_g"] > 0 else None,
            "maxNp": int(pm["np_max"]) if pm["np_g"] > 0 else None,
            "avgGsc": round(pm["gsc_sum"] / pm["gsc_g"], 1) if pm["gsc_g"] > 0 else None,
            "shortRestPct": round((pm["short_rest_g"] / pm["rest_g"]) * 100.0, 1) if pm["rest_g"] > 0 else None,
        }

    # Survivorship-controlled Within-Start TTOP (paired across solo CG starts with BF >= 27)
    solo_cg_keys: set[tuple[int, str]] = set()
    for _yr, fp in iter_boxscore_files("game_pit"):
        for r in json.loads(fp.read_text(encoding="utf-8")):
            if r.get("is_solo_cg") and int(r.get("bf") or 0) >= 27:
                opp_side = "away" if r.get("side") == "home" else "home"
                solo_cg_keys.add((int(r["game_idx"]), opp_side))

    by_gs: dict[tuple[int, str], list[tuple[int, int, int, str]]] = defaultdict(list)
    for _yr, fp in iter_boxscore_files("game_bat"):
        for r in json.loads(fp.read_text(encoding="utf-8")):
            key = (int(r["game_idx"]), r.get("side") or "")
            if key not in solo_cg_keys:
                continue
            slot = int(r.get("slot") or 9)
            sub_ord = int(r.get("sub_order") or 0)
            for pa in r.get("pas") or []:
                out = pa[1]
                if out not in ("EMPTY", "BR_ONLY", "SUB", "UNKNOWN"):
                    by_gs[key].append((int(pa[0] or 1), slot, sub_ord, out))

    tto_acc = {
        1: defaultdict(int),
        2: defaultdict(int),
        3: defaultdict(int),
    }
    paired_starts = 0
    for key, pas in by_gs.items():
        pas.sort()
        if len(pas) < 27:
            continue
        paired_starts += 1
        for idx, (_, _, _, out) in enumerate(pas[:27]):
            d = tto_acc[idx // 9 + 1]
            d["pa"] += 1
            if out in ("BB", "HBP", "IBB"):
                d["bb"] += 1
            elif out == "SH":
                d["sh"] += 1
            elif out == "SF":
                d["sf"] += 1
            else:
                d["ab"] += 1
                if out == "1B":
                    d["h"] += 1
                    d["tb"] += 1
                elif out == "2B":
                    d["h"] += 1
                    d["tb"] += 2
                elif out == "3B":
                    d["h"] += 1
                    d["tb"] += 3
                elif out == "HR":
                    d["h"] += 1
                    d["tb"] += 4
                elif out == "SO":
                    d["so"] += 1

    ttop_curve = []
    tto_labels = {1: "1바퀴 (1~9번)", 2: "2바퀴 (10~18번)", 3: "3바퀴 (19~27번)"}
    for t in (1, 2, 3):
        d = tto_acc[t]
        pa = d["pa"]
        ab = max(1, d["ab"])
        obp_den = max(1, d["ab"] + d["bb"] + d["sf"])
        obp = (d["h"] + d["bb"]) / obp_den
        slg = d["tb"] / ab
        ttop_curve.append({
            "tto": t,
            "label": tto_labels[t],
            "starts": paired_starts,
            "pa": pa,
            "ops": round(obp + slg, 3),
            "obp": round(obp, 3),
            "slg": round(slg, 3),
            "avg": round(d["h"] / ab, 3),
            "kPct": round((d["so"] * 100.0) / max(1, pa), 1),
            "bbPct": round((d["bb"] * 100.0) / max(1, pa), 1),
        })

    return {
        "restCurve": rest_curve,
        "prevPitchLoad": prev_load,
        "pitcherLoad": pitcher_profiles,
        "ttopCurve": ttop_curve,
    }


# ----------------------------------------------------------------------------
# 5. 2026-Trend Multivariate GBDT + Heteroscedastic Conformal + 2027 Components
# ----------------------------------------------------------------------------
def build_conformal_gbdt_ops(
    batter_quality_by_year: dict[tuple[str, int], dict[str, float]],
) -> dict[str, Any]:
    priors_path = PUB_MATH / "math_priors.json"
    seasons_path = PUB_DATA / "batter_seasons.json"
    if not priors_path.exists() or not seasons_path.exists():
        return {"cv": None, "beatsBaseline": False, "forecasts": {}}

    priors = json.loads(priors_path.read_text(encoding="utf-8"))
    strata_eff = (priors.get("translation") or {}).get("batterOpsLmm", {}).get("strataEffects", {})
    batter_rows = json.loads(seasons_path.read_text(encoding="utf-8"))

    mf_path = PUB_MATH / "math_forecasts.json"
    mf_data = json.loads(mf_path.read_text(encoding="utf-8")) if mf_path.exists() else {}
    k_params = ((mf_data.get("ops") or {}).get("params") or {})
    q_kal = float(k_params.get("q", 0.002))
    sig_kal = float(k_params.get("sigmaObs", 1.4))
    th_kal = float(k_params.get("theta", 0.04))

    hr_split_map: dict[tuple[str, str, str], tuple[int, int]] = {}
    hb_path = OUT_GAMES / "hr_breakdown.json"
    if hb_path.exists():
        for k_s, v_s in json.loads(hb_path.read_text(encoding="utf-8")).items():
            parts = k_s.split("|", 2)
            if len(parts) == 3:
                rpid = resolve_pid(parts[0])
                cur = hr_split_map.get((rpid, parts[1], parts[2]), (0, 0))
                hr_split_map[(rpid, parts[1], parts[2])] = (
                    cur[0] + int(v_s.get("otf") or 0),
                    cur[1] + int(v_s.get("g") or 0),
                )

    # Collapse per (pid, year)
    by_py: dict[tuple[str, int], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    div_pa_by_py: dict[tuple[str, int], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in batter_rows:
        pa = float(r.get("pa") or 0)
        if pa <= 0 or r.get("season") is None:
            continue
        pid = resolve_pid(r.get("player_id"))
        if not pid:
            continue
        yr = int(r["season"])
        gc = str(r.get("league_group_code") or "").strip()
        sk = f"{yr}|{gc}"
        eff = float(strata_eff.get(sk, 0.0))
        d = by_py[(pid, yr)]
        ab = float(r.get("ab") or 0)
        h = float(r.get("h") or 0)
        d2 = float(r.get("d2") or 0)
        d3 = float(r.get("d3") or 0)
        hr = float(r.get("hr") or 0)
        bb = float(r.get("bb") or 0)
        hbp = float(r.get("hbp") or 0)
        so = float(r.get("so") or 0)
        sf = float(r.get("sf") or 0)
        ops_raw = float(r.get("ops") or 0)
        d["pa"] += pa
        d["ab"] += ab
        d["h"] += h
        d["d2"] += d2
        d["d3"] += d3
        d["hr"] += hr
        d["bb"] += bb
        d["hbp"] += hbp
        d["so"] += so
        d["sf"] += sf
        d["ops_adj_sum"] += (ops_raw - eff) * pa
        d["ops_raw_sum"] += ops_raw * pa
        d["eff_pa_sum"] += eff * pa
        if gc:
            div_pa_by_py[(pid, yr)][gc] += pa

        lg_name = str(r.get("league_name") or "")
        fam = "북원" if "북원" in lg_name else ("영서" if "영서" in lg_name else ("토요" if "토요" in lg_name else lg_name))
        if (pid, str(yr), fam) in hr_split_map:
            otf_c, g_c = hr_split_map[(pid, str(yr), fam)]
            if otf_c + g_c == int(hr):
                d["hr_otf"] += float(otf_c)
                d["hr_g"] += float(g_c)
                d["hr_split_pa"] += pa

    by_player: dict[str, list[dict[str, float]]] = defaultdict(list)
    for (pid, yr), d in by_py.items():
        pa = d["pa"]
        ab = d["ab"]
        obp_den = ab + d["bb"] + d["hbp"] + d["sf"]
        obp = (d["h"] + d["bb"] + d["hbp"]) / obp_den if obp_den > 0 else 0.0
        s1 = max(0.0, d["h"] - d["d2"] - d["d3"] - d["hr"])
        tb = s1 + 2.0 * d["d2"] + 3.0 * d["d3"] + 4.0 * d["hr"]
        slg = tb / ab if ab > 0 else 0.0
        avg = d["h"] / ab if ab > 0 else 0.0
        div_counts = div_pa_by_py.get((pid, yr))
        gc = max(div_counts.items(), key=lambda kv: kv[1])[0] if div_counts else ""
        by_player[pid].append({
            "year": float(yr),
            "pa": pa,
            "ab": ab,
            "h": d["h"],
            "hr": d["hr"],
            "ops_adj": d["ops_adj_sum"] / pa,
            "ops_raw": d["ops_raw_sum"] / pa,
            "eff": d["eff_pa_sum"] / pa,
            "avg": avg,
            "obp": obp,
            "slg": slg,
            "isop": slg - avg,
            "bb_pct": (d["bb"] + d["hbp"]) / pa,
            "k_pct": d["so"] / pa,
            "hr_otf_rate": (d["hr_otf"] / d["hr_split_pa"]) if d["hr_split_pa"] > 0 else float("nan"),
            "hr_g_rate": (d["hr_g"] / d["hr_split_pa"]) if d["hr_split_pa"] > 0 else float("nan"),
            "div": 1.0 if gc in ("37", "34", "35") else (2.0 if gc in ("38", "33", "36") else 0.0),
        })

    for pid in by_player:
        by_player[pid].sort(key=lambda x: x["year"])

    all_years = sorted({int(row["year"]) for seq in by_player.values() for row in seq})
    if len(all_years) < 5:
        return {"cv": None, "beatsBaseline": False, "forecasts": {}}
    latest_year = all_years[-1]
    lg_mean = float(np.mean([row["ops_adj"] for seq in by_player.values() for row in seq]))

    def causal_ou_kalman(past: list[dict[str, float]], target_yr: int) -> tuple[float, float]:
        m_f = lg_mean
        p_f = 0.025
        for t, r in enumerate(past):
            if t == 0:
                mp, pp = lg_mean, 0.025
            else:
                gap = max(1, int(r["year"] - past[t - 1]["year"]))
                phi = math.exp(-th_kal * gap) if th_kal > 0.0 else 1.0
                mp = phi * m_f + (1.0 - phi) * lg_mean
                pvar = (q_kal / max(2.0 * th_kal, 1e-6)) * (1.0 - phi ** 2) if th_kal > 0.0 else q_kal * gap
                pp = (phi ** 2) * p_f + pvar
            r_t = (sig_kal ** 2) / max(float(r["pa"]), 1.0)
            k_t = pp / (pp + r_t)
            m_f = mp + k_t * (r["ops_adj"] - mp)
            p_f = (1.0 - k_t) * pp
        gap_f = max(1, target_yr - int(past[-1]["year"]))
        phi_f = math.exp(-th_kal * gap_f) if th_kal > 0.0 else 1.0
        mu_f = phi_f * m_f + (1.0 - phi_f) * lg_mean
        pvar_f = (q_kal / max(2.0 * th_kal, 1e-6)) * (1.0 - phi_f ** 2) if th_kal > 0.0 else q_kal * gap_f
        sd_f = math.sqrt((phi_f ** 2) * p_f + pvar_f)
        return mu_f, sd_f

    def make_features(past: list[dict[str, float]], target_yr: int, pid: str) -> list[float]:
        last = past[-1]
        prev = past[-2] if len(past) >= 2 else None
        wt_map = {1: 5.0, 2: 4.0, 3: 3.0}
        m_keys = ("ops_adj", "avg", "obp", "slg", "bb_pct", "k_pct")
        m_num = {k: 0.0 for k in m_keys}
        den = 0.0
        for row in past:
            age = target_yr - int(row["year"])
            if age in wt_map:
                w = wt_map[age] * row["pa"]
                for k in m_keys:
                    m_num[k] += w * row[k]
                den += w
        marcel_ops = (m_num["ops_adj"] + 150.0 * lg_mean) / (den + 150.0) if den > 0 else lg_mean
        # 원주 리그 실측 리그 평균 사전값 (2008~2026 batter_seasons 실측: AVG .378 / OBP .480 / SLG .526 / BB+HBP 17.1% / K 13.0%)
        # 이전에는 MLB식 .28/.38/.38/.13/.18 을 써 소표본 예측을 과소평가했다.
        marcel_avg = (m_num["avg"] + 90.0 * 0.378) / (den + 90.0) if den > 0 else 0.378
        marcel_obp = (m_num["obp"] + 110.0 * 0.480) / (den + 110.0) if den > 0 else 0.480
        marcel_slg = (m_num["slg"] + 120.0 * 0.526) / (den + 120.0) if den > 0 else 0.526
        marcel_bb = (m_num["bb_pct"] + 60.0 * 0.171) / (den + 60.0) if den > 0 else 0.171
        marcel_k = (m_num["k_pct"] + 60.0 * 0.130) / (den + 60.0) if den > 0 else 0.130

        tot_pa = sum(r["pa"] for r in past)
        car_ops = sum(r["ops_adj"] * r["pa"] for r in past) / max(1.0, tot_pa)
        kal_mu, kal_sd = causal_ou_kalman(past, target_yr)
        d_ops = (last["ops_adj"] - prev["ops_adj"]) if prev else 0.0
        d_bb = (last["bb_pct"] - prev["bb_pct"]) if prev else 0.0
        d_k = (last["k_pct"] - prev["k_pct"]) if prev else 0.0

        bq = batter_quality_by_year.get((pid, int(last["year"])))
        return [
            kal_mu,
            kal_sd,
            last["ops_adj"],
            last["avg"],
            last["obp"],
            last["slg"],
            last["isop"],
            last["bb_pct"],
            last["k_pct"],
            last["pa"],
            marcel_ops,
            marcel_avg,
            marcel_obp,
            marcel_slg,
            marcel_bb,
            marcel_k,
            car_ops,
            tot_pa,
            float(len(past)),
            float(target_yr - int(last["year"])),
            d_ops,
            d_bb,
            d_k,
            last["div"],
            float(bq["xwoba"]) if bq and bq.get("xwoba") is not None else float("nan"),
            float(bq["xba"]) if bq and bq.get("xba") is not None else float("nan"),
            float(bq["xslg"]) if bq and bq.get("xslg") is not None else float("nan"),
            float(bq["ofPct"]) if bq and bq.get("ofPct") is not None else float("nan"),
            last["hr_otf_rate"],
            last["hr_g_rate"],
        ]

    def scale_proxy(past: list[dict[str, float]], target_yr: int) -> float:
        last_pa = max(8.0, float(past[-1]["pa"]))
        gap = min(3.0, float(max(1, target_yr - int(past[-1]["year"]))))
        return math.sqrt(22.0 / last_pa + 0.35 + 0.10 * gap)

    # Supervised pairs: (pid, target_year, X, y_dict, pa, scale_s)
    samples: list[tuple[str, int, list[float], dict[str, float], float, float]] = []
    for pid, seq in by_player.items():
        if len(seq) < 2:
            continue
        for idx in range(1, len(seq)):
            fut = seq[idx]
            if fut["pa"] < 20:
                continue
            past = seq[:idx]
            ty = int(fut["year"])
            y_d = {
                "ops_adj": fut["ops_adj"],
                "avg": fut["avg"],
                "obp": fut["obp"],
                "slg": fut["slg"],
                "bb_pct": fut["bb_pct"],
                "k_pct": fut["k_pct"],
            }
            samples.append((pid, ty, make_features(past, ty, pid), y_d, fut["pa"], scale_proxy(past, ty)))

    def eval_crps_norm(y_true: float, mu: float, sd: float) -> float:
        sd = max(sd, 1e-4)
        z = (y_true - mu) / sd
        return float(sd * (z * (2 * norm.cdf(z) - 1) + 2 * norm.pdf(z) - 1 / math.sqrt(math.pi)))

    def make_gbdt(loss: str = "squared_error", quantile: float | None = None):
        kw: dict[str, Any] = {
            "loss": loss,
            "max_depth": 3,
            "min_samples_leaf": 25,
            "l2_regularization": 3.0,
            "learning_rate": 0.04,
            "max_iter": 200,
            "random_state": 42,
        }
        if quantile is not None:
            kw["quantile"] = quantile
        return HistGradientBoostingRegressor(**kw)

    eval_years = all_years[-2:]
    cv_yt, cv_yp, cv_wt = [], [], []
    cv_lo_sc, cv_hi_sc, cv_sd_sc = [], [], []
    cv_lo_cq, cv_hi_cq, cv_sd_cq = [], [], []
    comp_cv_err: dict[str, list[tuple[float, float, float]]] = defaultdict(list)

    last_q_scaled = 0.35
    last_q_cqr = 0.04

    for ey in eval_years:
        tr_all = [s for s in samples if s[1] < ey]
        te = [s for s in samples if s[1] == ey]
        if len(tr_all) < 100 or not te:
            continue
        cal_yr = max(s[1] for s in tr_all)
        tr = [s for s in tr_all if s[1] < cal_yr]
        cal = [s for s in tr_all if s[1] == cal_yr]
        if len(tr) < 80 or len(cal) < 30:
            cut = int(len(tr_all) * 0.8)
            tr, cal = tr_all[:cut], tr_all[cut:]

        X_tr = np.array([s[2] for s in tr], dtype=np.float64)
        y_tr = np.array([s[3]["ops_adj"] for s in tr], dtype=np.float64)
        w_tr = np.sqrt(np.array([s[4] for s in tr], dtype=np.float64))

        m_pt = make_gbdt("squared_error").fit(X_tr, y_tr, sample_weight=w_tr)
        m_lo = make_gbdt("quantile", 0.05).fit(X_tr, y_tr, sample_weight=w_tr)
        m_hi = make_gbdt("quantile", 0.95).fit(X_tr, y_tr, sample_weight=w_tr)

        X_cal = np.array([s[2] for s in cal], dtype=np.float64)
        y_cal = np.array([s[3]["ops_adj"] for s in cal], dtype=np.float64)
        s_cal = np.array([s[5] for s in cal], dtype=np.float64)

        # 1) PA/gap-scaled nonconformity score (heteroscedastic split conformal)
        norm_res = np.abs(y_cal - m_pt.predict(X_cal)) / np.maximum(s_cal, 1e-4)
        n_c = len(norm_res)
        lvl_c = min(0.99, math.ceil((n_c + 1) * 0.90) / n_c)
        q_scaled = float(np.quantile(norm_res, lvl_c))
        last_q_scaled = q_scaled

        # 2) CQR score (Romano et al., 2019)
        cq_lo_cal = m_lo.predict(X_cal)
        cq_hi_cal = m_hi.predict(X_cal)
        cqr_scores = np.maximum(cq_lo_cal - y_cal, y_cal - cq_hi_cal)
        q_cqr = float(np.quantile(cqr_scores, lvl_c))
        last_q_cqr = q_cqr

        # Refit point & quantile models on full tr_all for test prediction
        X_full = np.array([s[2] for s in tr_all], dtype=np.float64)
        y_full = np.array([s[3]["ops_adj"] for s in tr_all], dtype=np.float64)
        w_full = np.sqrt(np.array([s[4] for s in tr_all], dtype=np.float64))
        m_full = make_gbdt("squared_error").fit(X_full, y_full, sample_weight=w_full)
        m_lo_full = make_gbdt("quantile", 0.05).fit(X_full, y_full, sample_weight=w_full)
        m_hi_full = make_gbdt("quantile", 0.95).fit(X_full, y_full, sample_weight=w_full)

        X_te = np.array([s[2] for s in te], dtype=np.float64)
        p_te = m_full.predict(X_te)
        lo_te_cq = m_lo_full.predict(X_te) - q_cqr
        hi_te_cq = m_hi_full.predict(X_te) + q_cqr

        for idx_s, (s, p, l_c, h_c) in enumerate(zip(te, p_te, lo_te_cq, hi_te_cq)):
            half_sc = q_scaled * s[5]
            lo_c_eff = min(float(l_c), float(p) - 0.04)
            hi_c_eff = max(float(h_c), float(p) + 0.04)
            cv_yt.append(s[3]["ops_adj"])
            cv_yp.append(float(p))
            cv_wt.append(s[4])
            cv_lo_sc.append(float(p) - half_sc)
            cv_hi_sc.append(float(p) + half_sc)
            cv_sd_sc.append(half_sc / 1.645)
            cv_lo_cq.append(lo_c_eff)
            cv_hi_cq.append(hi_c_eff)
            cv_sd_cq.append(max(0.04, (hi_c_eff - lo_c_eff) / (2.0 * 1.645)))

        # Component CV (AVG, OBP, SLG, BB%, K%)
        for ck in ("avg", "obp", "slg", "bb_pct", "k_pct"):
            yc_full = np.array([s[3][ck] for s in tr_all], dtype=np.float64)
            mc = make_gbdt("squared_error").fit(X_full, yc_full, sample_weight=w_full)
            pc = mc.predict(X_te)
            for s, p in zip(te, pc):
                comp_cv_err[ck].append((s[3][ck], float(p), s[4]))

    cv_summary = None
    cv_components: dict[str, Any] = {}
    beats_baseline = False
    chosen_interval_method = "cqr"

    if cv_yt:
        yt = np.array(cv_yt)
        yp = np.array(cv_yp)
        wt = np.array(cv_wt)
        lo_sc, hi_sc = np.array(cv_lo_sc), np.array(cv_hi_sc)
        lo_cq, hi_cq = np.array(cv_lo_cq), np.array(cv_hi_cq)
        cov_sc = float(np.mean((yt >= lo_sc) & (yt <= hi_sc)))
        cov_cq = float(np.mean((yt >= lo_cq) & (yt <= hi_cq)))
        w_sc = float(np.mean(hi_sc - lo_sc))
        w_cq = float(np.mean(hi_cq - lo_cq))

        # Select tighter valid heteroscedastic conformal method (cov90 >= 0.885)
        if cov_cq >= 0.885 and (cov_sc < 0.885 or w_cq <= w_sc):
            chosen_interval_method = "cqr"
            cov90, avg_w90, cv_sd = cov_cq, w_cq, cv_sd_cq
        else:
            chosen_interval_method = "pa_scaled"
            cov90, avg_w90, cv_sd = cov_sc, w_sc, cv_sd_sc

        mae = float(np.average(np.abs(yt - yp), weights=wt))
        rmse = float(math.sqrt(np.average((yt - yp) ** 2, weights=wt)))
        crps = float(np.average([eval_crps_norm(a, b, s) for a, b, s in zip(yt, yp, cv_sd)], weights=wt))

        cv_summary = {
            "n": len(cv_yt),
            "wMAE": round(mae, 4),
            "wRMSE": round(rmse, 4),
            "wCRPS": round(crps, 4),
            "cov90": round(cov90, 3),
            "avgWidth90": round(avg_w90, 3),
            "intervalMethod": chosen_interval_method,
            "cqrCov90": round(cov_cq, 3),
            "cqrWidth90": round(w_cq, 3),
            "scaledCov90": round(cov_sc, 3),
            "scaledWidth90": round(w_sc, 3),
        }
        base_cv = (mf_data.get("ops") or {}).get("cv") or {}
        if base_cv:
            best_base_mae = min(
                v["wMAE"] for k, v in base_cv.items() if k in ("kalman", "marcel") and "wMAE" in v
            )
            beats_baseline = mae < best_base_mae

        for ck, rows_c in comp_cv_err.items():
            yct = np.array([r[0] for r in rows_c])
            ycp = np.array([r[1] for r in rows_c])
            wc = np.array([r[2] for r in rows_c])
            cv_components[ck] = {
                "wMAE": round(float(np.average(np.abs(yct - ycp), weights=wc)), 4),
                "wRMSE": round(float(math.sqrt(np.average((yct - ycp) ** 2, weights=wc))), 4),
            }

    # Fit final models on ALL samples to forecast target_year + 1 (2027) for recently active batters
    forecasts_out: dict[str, Any] = {}
    if len(samples) >= 100:
        X_all = np.array([s[2] for s in samples], dtype=np.float64)
        w_all = np.sqrt(np.array([s[4] for s in samples], dtype=np.float64))
        m_ops_final = make_gbdt("squared_error").fit(
            X_all, np.array([s[3]["ops_adj"] for s in samples], dtype=np.float64), sample_weight=w_all
        )
        m_lo_final = make_gbdt("quantile", 0.05).fit(
            X_all, np.array([s[3]["ops_adj"] for s in samples], dtype=np.float64), sample_weight=w_all
        )
        m_hi_final = make_gbdt("quantile", 0.95).fit(
            X_all, np.array([s[3]["ops_adj"] for s in samples], dtype=np.float64), sample_weight=w_all
        )
        comp_models = {
            ck: make_gbdt("squared_error").fit(
                X_all, np.array([s[3][ck] for s in samples], dtype=np.float64), sample_weight=w_all
            )
            for ck in ("avg", "obp", "slg", "bb_pct", "k_pct")
        }

        active_items: list[tuple[str, list[dict[str, float]], list[float], float]] = []
        for pid, seq in by_player.items():
            if latest_year - int(seq[-1]["year"]) > 2:
                continue
            active_items.append((pid, seq, make_features(seq, latest_year + 1, pid), scale_proxy(seq, latest_year + 1)))

        if active_items:
            X_act = np.array([it[2] for it in active_items], dtype=np.float64)
            p_ops_adj = m_ops_final.predict(X_act)
            p_lo_adj = m_lo_final.predict(X_act) - last_q_cqr
            p_hi_adj = m_hi_final.predict(X_act) + last_q_cqr
            p_comps = {ck: mod.predict(X_act) for ck, mod in comp_models.items()}

            by_div_ops: dict[str, list[float]] = defaultdict(list)
            raw_fc: dict[str, dict[str, Any]] = {}

            for i, (pid, seq, _, sc_proxy) in enumerate(active_items):
                last = seq[-1]
                eff = float(last.get("eff") or 0.0)
                mu_ops = float(np.clip(p_ops_adj[i] + eff, 0.25, 2.05))
                if chosen_interval_method == "cqr":
                    lo90 = float(np.clip(min(p_lo_adj[i] + eff, mu_ops - 0.04), 0.15, mu_ops))
                    hi90 = float(np.clip(max(p_hi_adj[i] + eff, mu_ops + 0.04), mu_ops, 2.30))
                else:
                    half = last_q_scaled * sc_proxy
                    lo90 = float(np.clip(mu_ops - half, 0.15, mu_ops))
                    hi90 = float(np.clip(mu_ops + half, mu_ops, 2.30))

                avg_p = float(np.clip(p_comps["avg"][i], 0.08, 0.62))
                obp_p = float(np.clip(p_comps["obp"][i], 0.12, 0.68))
                slg_p = float(np.clip(p_comps["slg"][i], 0.10, 1.40))
                bb_p = float(np.clip(p_comps["bb_pct"][i], 0.02, 0.40))
                k_p = float(np.clip(p_comps["k_pct"][i], 0.02, 0.55))

                # Reconcile obp + slg === mu_ops cleanly
                diff = mu_ops - (obp_p + slg_p)
                obp_p = float(np.clip(obp_p + 0.42 * diff, 0.12, 0.72))
                slg_p = float(np.clip(mu_ops - obp_p, max(0.10, avg_p), 1.45))
                mu_ops = obp_p + slg_p
                avg_p = min(avg_p, slg_p, obp_p)
                iso_p = max(0.0, slg_p - avg_p)

                tot_pa = sum(r["pa"] for r in seq)
                tot_hr = sum(r["hr"] for r in seq)
                hr_rate = (tot_hr + 0.35) / (tot_pa + 25.0)
                ab50 = max(1.0, 50.0 * (1.0 - bb_p))
                h50 = ab50 * avg_p
                tb50 = ab50 * slg_p
                bb50 = 50.0 * bb_p
                so50 = 50.0 * k_p
                hr50 = 50.0 * hr_rate

                div_code = "북원" if last["div"] == 1.0 else ("영서" if last["div"] == 2.0 else "전체")
                by_div_ops[div_code].append(mu_ops)

                conf = "high" if (tot_pa >= 100 and int(last["year"]) >= latest_year - 1) else ("mid" if tot_pa >= 35 else "low")
                raw_fc[pid] = {
                    "targetYear": latest_year + 1,
                    "div": div_code,
                    "mu": round(mu_ops, 3),
                    "lo90": round(lo90, 3),
                    "hi90": round(hi90, 3),
                    "avg": round(avg_p, 3),
                    "obp": round(obp_p, 3),
                    "slg": round(slg_p, 3),
                    "iso": round(iso_p, 3),
                    "bbPct": round(bb_p * 100.0, 1),
                    "kPct": round(k_p * 100.0, 1),
                    "confTier": conf,
                    "exp50": {
                        "ab": round(ab50, 1),
                        "h": round(h50, 1),
                        "hr": round(hr50, 1),
                        "tb": round(tb50, 1),
                        "bb": round(bb50, 1),
                        "so": round(so50, 1),
                    },
                }

            for dv in by_div_ops:
                by_div_ops[dv].sort()
            for pid, obj in raw_fc.items():
                arr = by_div_ops[obj["div"]]
                idx_p = int(np.searchsorted(arr, obj["mu"], side="right")) - 1
                obj["pctRank"] = round(max(0.0, min(100.0, (idx_p / max(1, len(arr) - 1)) * 100.0)), 0)
            forecasts_out = raw_fc

    return {
        "cv": cv_summary,
        "cvComponents": cv_components,
        "beatsBaseline": beats_baseline,
        "forecasts": forecasts_out,
    }


# ----------------------------------------------------------------------------
# 6. Wonju 7-Inning Win Expectancy (Linescore States + Elo) & Comeback Top 5
# ----------------------------------------------------------------------------
def build_win_expectancy(
    games_lookup: dict[int, dict[str, Any]],
    pregame_elo_by_gid: dict[int, dict[str, float]],
) -> dict[str, Any]:
    states: list[tuple[int, int, float, float, int]] = []  # (season, half, diff_home, elo_diff_scaled, home_win)
    game_states_meta: list[tuple[dict[str, Any], list[tuple[int, int, float]]]] = []

    for gid, g in sorted(games_lookup.items()):
        if g.get("is_forfeit_candidate"):
            continue
        away_r = g.get("away_score")
        home_r = g.get("home_score")
        away_inn = g.get("away_inn") or []
        home_inn = g.get("home_inn") or []
        if away_r is None or home_r is None or away_r == home_r or len(away_inn) < 2:
            continue
        home_win = 1 if int(home_r) > int(away_r) else 0
        yr = int(g.get("season") or 0)

        elo_map = pregame_elo_by_gid.get(gid) or {}
        ak = norm_club_key(g.get("away_club_id"), g.get("away_name"))
        hk = norm_club_key(g.get("home_club_id"), g.get("home_name"))
        elo_a = elo_map.get(ak, 1500.0)
        elo_h = elo_map.get(hk, 1500.0)
        elo_scaled = (elo_h - elo_a) / 400.0

        cum_a = 0
        cum_h = 0
        n_inn = min(7, len(away_inn), len(home_inn))
        per_game_pts: list[tuple[int, int, float]] = []
        for i in range(n_inn):
            ar = away_inn[i]
            if ar is None:
                break
            cum_a += int(ar)
            h_top = i * 2 + 1
            if i < n_inn - 1 or home_inn[i] is not None:
                diff = cum_h - cum_a
                states.append((yr, h_top, diff, elo_scaled, home_win))
                per_game_pts.append((h_top, diff, elo_scaled))

            hr = home_inn[i]
            if hr is None or i >= n_inn - 1:
                break
            cum_h += int(hr)
            h_bot = i * 2 + 2
            diff = cum_h - cum_a
            states.append((yr, h_bot, diff, elo_scaled, home_win))
            per_game_pts.append((h_bot, diff, elo_scaled))

        if per_game_pts:
            game_states_meta.append((g, per_game_pts))

    if len(states) < 200:
        return {"validation": None, "table": {}, "comebackTop": []}

    # Temporal split: hold out recent boxscore seasons for honest out-of-time evaluation
    avail_we_yrs = sorted({s[0] for s in states})
    if len(avail_we_yrs) >= 5:
        split_cut = avail_we_yrs[-2]
        tr = [s for s in states if s[0] < split_cut]
        te = [s for s in states if s[0] >= split_cut]
    else:
        tr = [s for s in states if s[0] <= 2011]
        te = [s for s in states if s[0] >= 2020]
    if len(tr) < 100 or len(te) < 100:
        cut = int(len(states) * 0.7)
        tr, te = states[:cut], states[cut:]
    test_years = sorted({int(s[0]) for s in te})

    def feat(rows: list[tuple[int, int, float, float, int]]) -> tuple[np.ndarray, np.ndarray]:
        X = np.array(
            [[r[1], r[2], r[1] * r[2], r[3], 1.0 if r[1] % 2 == 1 else 0.0] for r in rows],
            dtype=np.float64,
        )
        y = np.array([r[4] for r in rows], dtype=np.int64)
        return X, y

    X_tr, y_tr = feat(tr)
    X_te, y_te = feat(te)

    lr = LogisticRegression(C=0.5, max_iter=500)
    lr.fit(X_tr, y_tr)
    p_lr = np.clip(lr.predict_proba(X_te)[:, 1], 1e-6, 1 - 1e-6)
    ll_lr = float(-np.mean(y_te * np.log(p_lr) + (1 - y_te) * np.log(1 - p_lr)))
    br_lr = float(np.mean((p_lr - y_te) ** 2))

    # Enforce monotonic win probability in score diff (idx 1) and Elo diff (idx 3)
    gb = HistGradientBoostingClassifier(
        max_depth=3,
        min_samples_leaf=45,
        l2_regularization=2.0,
        monotonic_cst=[0, 1, 0, 1, 0],
        random_state=42,
    )
    gb.fit(X_tr, y_tr)
    p_gb = np.clip(gb.predict_proba(X_te)[:, 1], 1e-6, 1 - 1e-6)
    ll_gb = float(-np.mean(y_te * np.log(p_gb) + (1 - y_te) * np.log(1 - p_gb)))
    br_gb = float(np.mean((p_gb - y_te) ** 2))

    use_gb = ll_gb < ll_lr
    X_all, y_all = feat(states)
    final_clf = (
        HistGradientBoostingClassifier(
            max_depth=3,
            min_samples_leaf=45,
            l2_regularization=2.0,
            monotonic_cst=[0, 1, 0, 1, 0],
            random_state=42,
        )
        if use_gb
        else LogisticRegression(C=0.5, max_iter=500)
    )
    final_clf.fit(X_all, y_all)

    # Compact WE table for halves 1..13 (1회초..7회초) and diff -10..+10 (neutral Elo=0)
    # Incorporates Wonju 7-inning mercy-rule absorbing boundaries (4회말>=10, 5회말>=8, 6회말>=7, 7회초+1)
    table: dict[str, dict[str, float]] = {}
    diffs_grid = np.arange(-10, 11, dtype=np.float64)
    for h in range(1, 14):
        grid_X = np.array(
            [[h, d, h * d, 0.0, 1.0 if h % 2 == 1 else 0.0] for d in range(-10, 11)],
            dtype=np.float64,
        )
        probs = final_clf.predict_proba(grid_X)[:, 1]
        probs = IsotonicRegression(increasing=True, out_of_bounds="clip").fit_transform(diffs_grid, probs)
        row_out: dict[str, float] = {}
        for d, p in zip(range(-10, 11), probs):
            pv = float(p)
            if (h in (7, 8) and d >= 10) or (h in (9, 10) and d >= 8) or (h in (11, 12) and d >= 7) or (h == 13 and d >= 1):
                pv = 1.0
            elif (h == 8 and d <= -10) or (h == 10 and d <= -8) or (h == 12 and d <= -7):
                pv = 0.0
            row_out[str(d)] = round(pv, 3)
        table[str(h)] = row_out

    valid_games = [
        g for g in games_lookup.values()
        if not g.get("is_forfeit_candidate")
        and g.get("away_score") is not None
        and g.get("home_score") is not None
    ]
    mercy_games = [g for g in valid_games if (g.get("flow") or {}).get("is_cold_candidate")]
    mercy_stats = {
        "validGames": len(valid_games),
        "mercyGames": len(mercy_games),
        "mercyPct": round((len(mercy_games) * 100.0) / max(1, len(valid_games)), 1),
        "inn4": sum(1 for g in mercy_games if int(g.get("innings_played") or 0) == 4),
        "inn5": sum(1 for g in mercy_games if int(g.get("innings_played") or 0) == 5),
        "inn6": sum(1 for g in mercy_games if int(g.get("innings_played") or 0) == 6),
    }

    # Top 5 lowest mid-game Win Expectancy comebacks in boxscore history
    comebacks = []
    for g, pts in game_states_meta:
        home_won = int(g["home_score"]) > int(g["away_score"])
        grid_X = np.array(
            [[h, d, h * d, e, 1.0 if h % 2 == 1 else 0.0] for h, d, e in pts],
            dtype=np.float64,
        )
        probs_home = final_clf.predict_proba(grid_X)[:, 1]
        winner_probs = probs_home if home_won else (1.0 - probs_home)
        winner_diffs = [d if home_won else -d for _, d, _ in pts]
        min_idx = int(np.argmin(winner_probs))
        min_wp = float(winner_probs[min_idx])
        worst_diff = int(winner_diffs[min_idx])
        worst_half = int(pts[min_idx][0])
        if worst_diff <= -2:
            inn_num = (worst_half + 1) // 2
            tb = "초" if worst_half % 2 == 1 else "말"
            comebacks.append({
                "game_idx": int(g["game_idx"]),
                "season": int(g["season"]),
                "date": g.get("game_date") or g.get("date_mmdd"),
                "stadium": g.get("stadium_norm") or g.get("stadium") or "",
                "winner": g["home_name"] if home_won else g["away_name"],
                "loser": g["away_name"] if home_won else g["home_name"],
                "score": f"{g['home_score']}:{g['away_score']}" if home_won else f"{g['away_score']}:{g['home_score']}",
                "worstDeficit": abs(worst_diff),
                "worstSpot": f"{inn_num}회{tb}",
                "minWinPct": round(min_wp * 100.0, 1),
            })

    comebacks.sort(key=lambda x: (x["minWinPct"], -x["worstDeficit"]))

    return {
        "validation": {
            "model": "HistGB" if use_gb else "Logistic",
            "nStates": len(states),
            "testStates": len(te),
            "testYears": test_years,
            "brier": round(br_gb if use_gb else br_lr, 4),
            "logLoss": round(ll_gb if use_gb else ll_lr, 4),
            "lrLogLoss": round(ll_lr, 4),
            "gbLogLoss": round(ll_gb, 4),
        },
        "table": table,
        "mercyStats": mercy_stats,
        "comebackTop": comebacks[:5],
    }


# ----------------------------------------------------------------------------
# 7. Boxscore Batter Scouting ML (GMM DNA + Peers, Inning/Slot, Park/Time, Rest)
# ----------------------------------------------------------------------------
PA_OUTCOME_WOBA = {
    "BB": 0.72,
    "HBP": 0.72,
    "1B": 0.89,
    "2B": 1.27,
    "3B": 1.62,
    "HR": 2.10,
}
NON_PA_OUTCOMES_SET = {"EMPTY", "BR_ONLY", "SUB", "UNKNOWN", "IBB", "SH"}


def load_official_batter_scope() -> tuple[set[tuple[str, int]], dict[str, dict[str, float]]]:
    """공식 시즌 기록(batter_seasons.json)의 (선수, 시즌) 범위와 통산 합계.

    선수 도감의 통산표는 공식 시즌 기록 합계이므로, 박스스코어 파생 스카우팅도 같은 시즌 범위로 맞춘다.
    (2008~2026 19시즌 모두 공식 시즌 기록을 보유한다 — 2010 북원리그 포함)
    """
    fp = PUB_DATA / "batter_seasons.json"
    if not fp.exists():
        return set(), {}
    scope: set[tuple[str, int]] = set()
    career: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in json.loads(fp.read_text(encoding="utf-8")):
        pid = resolve_pid(r.get("player_id"))
        if not pid or r.get("season") is None:
            continue
        yr = int(r["season"])
        scope.add((pid, yr))
        c = career[pid]
        for k in ("g", "pa", "ab", "h", "bb", "hbp", "sf", "rbi", "sb", "cs"):
            c[k] += float(r.get(k) or 0)
    return scope, {pid: dict(v) for pid, v in career.items()}


def build_boxscore_scouting_ml(games_lookup: dict[int, dict[str, Any]]) -> dict[str, Any]:
    official_scope, official_career = load_official_batter_scope()
    tot: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    inn_split: dict[str, dict[str, list[float]]] = defaultdict(
        lambda: {"early": [0.0, 0.0], "late": [0.0, 0.0]}
    )
    slot_split: dict[str, dict[str, list[float]]] = defaultdict(
        lambda: {"top": [0.0, 0.0], "mid": [0.0, 0.0], "bot": [0.0, 0.0]}
    )
    park_split: dict[tuple[str, str], list[float]] = defaultdict(lambda: [0.0, 0.0])
    time_split: dict[tuple[str, str], list[float]] = defaultdict(lambda: [0.0, 0.0])
    game_rows: list[tuple[str, int, str, float, float]] = []  # (game_date, gid, pid, wnum, wden)

    for fp in sorted(OUT_GAMES.glob("game_bat_*.json")):
        m_book = re.match(r"game_bat_(\d{4})\.json$", fp.name)
        book_yr = int(m_book.group(1)) if m_book else None
        rows = json.loads(fp.read_text(encoding="utf-8"))
        for r in rows:
            pid = resolve_pid(r.get("player_id"))
            if not pid:
                continue
            # 공식 시즌 기록(batter_seasons.json)에 없는 연도의 박스스코어는
            # 통산 스카우팅 수치에서 제외해 선수 도감 통산표와 범위를 맞춘다.
            if official_scope and book_yr is not None and (pid, book_yr) not in official_scope:
                continue
            d = tot[pid]
            d["g"] += 1.0  # 타석이 없어도(대주자·수비 교체 등) 출전 경기로 집계
            pa = float(r.get("pa") or 0)
            if pa <= 0:
                continue
            ab = float(r.get("ab") or 0)
            h = float(r.get("h") or 0)
            s1 = float(r.get("s1") or 0)
            d2 = float(r.get("d2") or 0)
            d3 = float(r.get("d3") or 0)
            hr = float(r.get("hr") or 0)
            bb = float(r.get("bb") or 0)
            ibb = float(r.get("ibb") or 0)
            hbp = float(r.get("hbp") or 0)
            so = float(r.get("so") or 0)
            sf = float(r.get("sf") or 0)
            ubb = max(0.0, bb - ibb)
            w_den = ab + ubb + hbp + sf
            w_num = (
                0.72 * (ubb + hbp)
                + 0.89 * s1
                + 1.27 * d2
                + 1.62 * d3
                + 2.10 * hr
            )

            d = tot[pid]
            d["pa"] += pa
            d["ab"] += ab
            d["h"] += h
            d["d2"] += d2
            d["d3"] += d3
            d["hr"] += hr
            d["rbi"] += float(r.get("rbi") or 0)
            d["bb_hbp"] += ubb + hbp
            d["so"] += so
            d["gb"] += float(r.get("gb") or 0)
            d["ld"] += float(r.get("ld") or 0)
            d["fb"] += float(r.get("fb") or 0)
            d["pu"] += float(r.get("pu") or 0)
            d["ifh"] += float(r.get("ifh") or 0)
            d["bunt"] += float(r.get("bunt") or 0)
            d["sh"] += float(r.get("sh") or 0)
            d["sf"] += sf
            d["ow"] += float(r.get("over_wall") or 0)
            d["lh"] += float(r.get("line_hit") or 0)
            d["sb"] += float(r.get("sb_ev") or r.get("sb") or 0)
            d["cs"] += float(r.get("cs_ev") or 0)
            if r.get("is_multi_hit") or h >= 2:
                d["multi_hit"] += 1.0
            dc = r.get("dir_cnt") or {}
            d["dir_left"] += float(dc.get("LF", 0) + dc.get("LC", 0))
            d["dir_center"] += float(dc.get("CF", 0))
            d["dir_right"] += float(dc.get("RF", 0) + dc.get("RC", 0))
            d["dir_if"] += float(dc.get("IF", 0))
            d["w_num"] += w_num
            d["w_den"] += w_den

            # 1) Inning splits from parsed PA tuples
            for p_item in r.get("pas") or []:
                if not isinstance(p_item, list) or len(p_item) < 2:
                    continue
                inn_v = p_item[0]
                oc = str(p_item[1] or "")
                if oc in NON_PA_OUTCOMES_SET or not isinstance(inn_v, int):
                    continue
                val = PA_OUTCOME_WOBA.get(oc, 0.0)
                bucket = "early" if inn_v <= 3 else "late"
                inn_split[pid][bucket][0] += val
                inn_split[pid][bucket][1] += 1.0

            # 2) Batting slot split
            slot = r.get("slot")
            if isinstance(slot, int) and 1 <= slot <= 9 and w_den > 0:
                s_bk = "top" if slot <= 2 else ("mid" if slot <= 5 else "bot")
                slot_split[pid][s_bk][0] += w_num
                slot_split[pid][s_bk][1] += w_den

            gid = int(r.get("game_idx") or 0)
            gmeta = games_lookup.get(gid)
            if gmeta and w_den > 0:
                stad = norm_stadium_alias(gmeta.get("stadium_norm") or gmeta.get("stadium"))
                if stad in ACTIVE_STADIUMS:
                    park_split[(pid, stad)][0] += w_num
                    park_split[(pid, stad)][1] += w_den
                tb = (gmeta.get("time_bucket") or "").strip()
                if tb:
                    time_split[(pid, tb)][0] += w_num
                    time_split[(pid, tb)][1] += w_den

    # 4) GMM DNA Clustering & Style Peers (batters with pa >= 20 & bb_known >= 8)
    dna_pids: list[str] = []
    dna_vecs: list[list[float]] = []
    dna_pas: list[float] = []
    for pid, d in sorted(tot.items()):
        pa = d["pa"]
        ab = max(1.0, d["ab"])
        bb_k = d["gb"] + d["ld"] + d["fb"] + d["pu"]
        if pa < 20 or bb_k < 8:
            continue
        vec = [
            (d["gb"] + 3.0 * 0.35) / (bb_k + 3.0),
            (d["ld"] + 3.0 * 0.08) / (bb_k + 3.0),
            (d["fb"] + 3.0 * 0.30) / (bb_k + 3.0),
            (d["d2"] + 2.0 * d["d3"] + 3.0 * d["hr"]) / ab,
            d["bb_hbp"] / pa,
            d["so"] / pa,
            (d["sb"] + d["ifh"]) / pa,
            (d["ow"] + d["lh"]) / pa,
        ]
        dna_pids.append(pid)
        dna_vecs.append(vec)
        dna_pas.append(pa)

    dna_tag_map: dict[str, str] = {}
    dna_peers_map: dict[str, list[list[Any]]] = {}
    cluster_summary: dict[str, int] = {}

    if len(dna_vecs) >= 40:
        X_dna = np.array(dna_vecs, dtype=np.float64)
        scaler = StandardScaler()
        Z_dna = scaler.fit_transform(X_dna)
        n_comp = min(5, max(3, len(dna_vecs) // 25))
        gmm = GaussianMixture(n_components=n_comp, covariance_type="diag", random_state=42)
        labels = gmm.fit_predict(Z_dna)

        # Assign distinct Korean archetype names to each GMM centroid greedily by z-score signature
        centroids = np.array([Z_dna[labels == c].mean(axis=0) for c in range(n_comp)])
        # Features: 0=gb, 1=ld, 2=fb, 3=iso, 4=bb, 5=k, 6=speed(sb+ifh), 7=ow+lh
        archetype_scores = [
            ("배럴 장타·거포형", lambda z: z[3] + 0.8 * z[7] + 0.5 * z[2] - 0.5 * z[0]),
            ("눈야구·출루 머신", lambda z: z[4] - 0.6 * z[5] + 0.2 * z[1]),
            ("라인드라이브 정교형", lambda z: z[1] + 0.4 * z[7] - 0.5 * z[5]),
            ("기동력·내야압박형", lambda z: z[6] + 0.7 * z[0] - 0.3 * z[3]),
            ("밸런스 컨택형", lambda z: -float(np.linalg.norm(z))),
        ]
        used_c: set[int] = set()
        cluster_names: dict[int, str] = {}
        for arch_name, scorer in archetype_scores:
            best_c = None
            best_s = -1e9
            for c in range(n_comp):
                if c in used_c:
                    continue
                sc_v = float(scorer(centroids[c]))
                if sc_v > best_s:
                    best_s = sc_v
                    best_c = c
            if best_c is not None:
                used_c.add(best_c)
                cluster_names[best_c] = arch_name
        for c in range(n_comp):
            if c not in cluster_names:
                cluster_names[c] = "밸런스 컨택형"

        # Unit-normalize Z_dna for fast cosine similarity peer matching among pa >= 30 batters
        norms = np.linalg.norm(Z_dna, axis=1, keepdims=True)
        Z_unit = Z_dna / np.maximum(norms, 1e-6)
        pool_idx = [i for i, pa_v in enumerate(dna_pas) if pa_v >= 30]
        Z_pool = Z_unit[pool_idx] if pool_idx else Z_unit

        for idx, pid in enumerate(dna_pids):
            c_id = int(labels[idx])
            tag = cluster_names[c_id]
            dna_tag_map[pid] = tag
            cluster_summary[tag] = cluster_summary.get(tag, 0) + 1

            sims = Z_pool @ Z_unit[idx]
            order = np.argsort(-sims)
            peers: list[list[Any]] = []
            for pos in order:
                orig_j = pool_idx[int(pos)] if pool_idx else int(pos)
                peer_pid = dna_pids[orig_j]
                if peer_pid == pid:
                    continue
                sim_val = float(sims[int(pos)])
                sim_pct = int(max(50, min(99, round((sim_val + 1.0) * 50.0))))
                peers.append([peer_pid, sim_pct])
                if len(peers) >= 2:
                    break
            if peers:
                dna_peers_map[pid] = peers

    # Assemble compact per-batter scouting payload
    scouting: dict[str, Any] = {}
    PRIOR_SPLIT = 15.0
    PRIOR_PARK = 18.0
    for pid, d in tot.items():
        if d["pa"] < 15 or d["w_den"] <= 0:
            continue
        p_woba = d["w_num"] / d["w_den"]
        off_c = official_career.get(pid)
        entry: dict[str, Any] = {}
        if pid in dna_tag_map:
            entry["dnaTag"] = dna_tag_map[pid]
        if pid in dna_peers_map:
            entry["dnaPeers"] = dna_peers_map[pid]

        # Inning split (early 1~3 vs late 4~7+)
        is_p = inn_split.get(pid)
        if is_p and is_p["early"][1] >= 8 and is_p["late"][1] >= 8:
            e_w = (is_p["early"][0] + PRIOR_SPLIT * p_woba) / (is_p["early"][1] + PRIOR_SPLIT)
            l_w = (is_p["late"][0] + PRIOR_SPLIT * p_woba) / (is_p["late"][1] + PRIOR_SPLIT)
            delta_il = l_w - e_w
            if delta_il >= 0.030:
                ctag = "후반 해결사형 (4~7회↑)"
            elif delta_il <= -0.030:
                ctag = "초반 기선제압형 (1~3회↑)"
            else:
                ctag = "전 이닝 꾸준형"
            entry["earlyWoba"] = round(e_w, 3)
            entry["lateWoba"] = round(l_w, 3)
            entry["clutchTag"] = ctag

        # Best batting slot role
        ab_v = max(1.0, d["ab"])
        iso_v = (d["d2"] + 2.0 * d["d3"] + 3.0 * d["hr"]) / ab_v
        obp_v = (d["h"] + d["bb_hbp"]) / max(1.0, d["pa"])
        spd_v = (d["sb"] + d["ifh"]) / max(1.0, d["pa"])
        if iso_v >= 0.175 and (d["hr"] >= 2 or d["ow"] >= 2 or (d["d2"] + d["d3"]) >= 4):
            entry["bestRole"] = "3~5번 중심 클린업"
        elif spd_v >= 0.18 or (obp_v >= 0.43 and d["bb_hbp"] / max(1.0, d["pa"]) >= 0.14):
            entry["bestRole"] = "1·2번 테이블세터"
        elif p_woba >= 0.41:
            entry["bestRole"] = "상위·중심 전천후"
        else:
            entry["bestRole"] = "6~9번 하위 연결형"

        # Best active Taejang stadium (pa >= 10)
        best_p = None
        for (p_pid, stad), (wn, wd) in park_split.items():
            if p_pid != pid or wd < 10:
                continue
            sw = (wn + PRIOR_PARK * p_woba) / (wd + PRIOR_PARK)
            dl = sw - p_woba
            if best_p is None or dl > best_p[1]:
                best_p = (stad, dl, int(wd))
        if best_p is not None:
            entry["bestPark"] = {"name": best_p[0], "delta": round(best_p[1], 3), "pa": best_p[2]}

        # Best time bucket (pa >= 10)
        best_t = None
        for (t_pid, tb), (wn, wd) in time_split.items():
            if t_pid != pid or wd < 10:
                continue
            sw = (wn + PRIOR_PARK * p_woba) / (wd + PRIOR_PARK)
            dl = sw - p_woba
            if best_t is None or dl > best_t[1]:
                best_t = (tb, dl, int(wd))
        if best_t is not None:
            entry["bestTime"] = {"name": best_t[0], "delta": round(best_t[1], 3), "pa": best_t[2]}

        # 3) Spray direction & hitting field propensity
        of_tot = d["dir_left"] + d["dir_center"] + d["dir_right"]
        if of_tot >= 6:
            lp = int(round((d["dir_left"] / of_tot) * 100.0))
            cp = int(round((d["dir_center"] / of_tot) * 100.0))
            rp = max(0, 100 - lp - cp)
            ofp = int(round((of_tot / max(1.0, of_tot + d["dir_if"])) * 100.0))
            if lp >= 48:
                stag = "좌측 집중 당겨치기형"
            elif rp >= 38:
                stag = "우측 밀어치기·반대타구형"
            elif cp >= 42:
                stag = "센터 라인 정타형"
            else:
                stag = "전방향 스프레이 히터"
            entry["sprayStyle"] = {
                "leftPct": lp,
                "centerPct": cp,
                "rightPct": rp,
                "ofPct": ofp,
                "tag": stag,
            }

        # 4) Multi-hit explosion & RBI production (minimum 5 games)
        # 통산 경기 수·타점·도루·도루 성공률은 공식 기록 합계가 있으면 공식 값을 쓴다.
        # (시즌 범위 차이와 이벤트 파싱 CS 누락으로 통산표와 어긋나던 값 보정)
        off_g = int(off_c["g"]) if off_c else 0
        g_v = off_g if off_g > 0 else int(d["g"])
        if g_v >= 5:
            mh_cnt = int(d["multi_hit"])
            mh_pct = round((mh_cnt / g_v) * 100.0, 1)
            rbi_g = round((off_c["rbi"] if off_c else d["rbi"]) / g_v, 2)
            if mh_pct >= 35.0 and rbi_g >= 1.0:
                mtag = "폭발적 몰아치기 해결사"
            elif mh_pct >= 30.0:
                mtag = "멀티히트 몰아치기형"
            elif rbi_g >= 0.9:
                mtag = "찬스에 강한 타점 머신"
            elif mh_pct >= 18.0:
                mtag = "꾸준한 안타 기여형"
            else:
                mtag = "출루·연결 우선형"
            entry["multiHit"] = {
                "games": g_v,
                "cnt": mh_cnt,
                "pct": mh_pct,
                "rbiPerG": rbi_g,
                "tag": mtag,
            }

            # 5) Speed & situational execution
            sb_c = int(off_c["sb"]) if off_c else int(d["sb"])
            cs_c = int(off_c["cs"]) if off_c else int(d["cs"])
            ifh_c = int(d["ifh"])
            bnt_c = int(d["bunt"])
            sac_c = int(d["sh"] + d["sf"])
            sb_att = sb_c + cs_c
            sb_pct = round((sb_c / sb_att) * 100.0, 1) if sb_att >= 3 else None
            if sb_c + cs_c + ifh_c + bnt_c + sac_c >= 2:
                if sb_c >= 8 and (sb_pct is None or sb_pct >= 75):
                    sptag = "주루로 흔드는 스피드스타"
                elif ifh_c >= 5 or bnt_c >= 3:
                    sptag = "내야 압박 · 번트 스페셜리스트"
                elif sac_c >= 4:
                    sptag = "팀 배팅 · 진루타 헌신형"
                elif sb_c >= 3:
                    sptag = "기회 노리는 기동력 주자"
                else:
                    sptag = "기동력 · 작전 병행형"
                entry["speedOps"] = {
                    "sb": sb_c,
                    "cs": cs_c,
                    "sbPct": sb_pct,
                    "ifh": ifh_c,
                    "sac": sac_c,
                    "bunt": bnt_c,
                    "tag": sptag,
                }

        if entry:
            scouting[pid] = entry

    return {
        "dnaClusters": cluster_summary,
        "batters": scouting,
    }


# ----------------------------------------------------------------------------
# 8. Defensive Error Analytics, Team Defense Titles & Positive Player Adjustments
# ----------------------------------------------------------------------------
def build_error_analytics(games_lookup: dict[int, dict[str, Any]]) -> dict[str, Any]:
    # M2: 제외 시즌 규칙은 core.loader.EXCLUDED_SEASONS 단일 정의소를 사용한다(2008~2026 19시즌 모두 포함).
    official_scope, official_career = load_official_batter_scope()
    err_win_buckets: dict[str, list[int]] = {
        "0": [0, 0],
        "1": [0, 0],
        "2": [0, 0],
        "3+": [0, 0],
    }
    # C2: 팀 키 = (시즌, 리그계열, club_id) — 동명 팀(원야회 북원/영서)이 같은 해에 겹쳐도 합산되지 않도록
    team_acc: dict[tuple[int, str, str], dict[str, Any]] = {}
    team_pos_err: dict[tuple[int, str, str], Counter] = defaultdict(Counter)
    team_type_err: dict[tuple[int, str, str], Counter] = defaultdict(Counter)
    team_pit_runs: dict[tuple[int, str, str], list[int]] = defaultdict(lambda: [0, 0])  # [r, er]

    def _fam(lg: str) -> str:
        s = (lg or "").strip()
        if "북원" in s:
            return "북원"
        if "영서" in s:
            return "영서"
        return s

    def _club_key(cid: Any, nm: str) -> str:
        c = str(cid or "").strip()
        return f"C:{c}" if c and c != "0" else f"N:{nm}"

    def _team_key(yr: int, nm: str, lg: str, cid: Any = None) -> tuple[int, str, str]:
        return (yr, _fam(lg), _club_key(cid, nm))

    def _get_t(yr: int, nm: str, lg: str, cid: Any = None) -> dict[str, Any]:
        fam = _fam(lg)
        key = _team_key(yr, nm, lg, cid)
        if key not in team_acc:
            team_acc[key] = {
                "season": yr,
                "team": nm,
                "div": fam,
                "club": str(cid or "").strip(),
                "g": 0,
                "w": 0,
                "l": 0,
                "e": 0,
                "zero_e_g": 0,
                "zero_e_w": 0,
                "two_plus_g": 0,
                "two_plus_w": 0,
                "roe_forced": 0,
                "dp_turned": 0,
            }
        elif not team_acc[key]["div"] and fam in ("북원", "영서"):
            team_acc[key]["div"] = fam
        return team_acc[key]

    # 1) Game-level error counts & win sensitivity
    for gid, g in games_lookup.items():
        if g.get("is_forfeit_candidate") or g.get("away_score") is None or g.get("home_score") is None:
            continue
        yr = int(g.get("season") or 0)
        lg = (g.get("league_norm") or "").strip()
        if yr <= 0 or is_excluded_season(yr):
            continue
        a_s = int(g["away_score"])
        h_s = int(g["home_score"])
        ae = int((g.get("away_heb") or [0, 0])[1] or 0)
        he = int((g.get("home_heb") or [0, 0])[1] or 0)

        for nm, cid, e_cnt, s_self, s_opp in (
            ((g.get("away_name") or "").strip(), g.get("away_club_id"), ae, a_s, h_s),
            ((g.get("home_name") or "").strip(), g.get("home_club_id"), he, h_s, a_s),
        ):
            if not nm:
                continue
            t = _get_t(yr, nm, lg, cid)
            t["g"] += 1
            t["e"] += e_cnt
            won = s_self > s_opp
            lost = s_self < s_opp
            if won:
                t["w"] += 1
            elif lost:
                t["l"] += 1
            if e_cnt == 0:
                t["zero_e_g"] += 1
                if won:
                    t["zero_e_w"] += 1
            elif e_cnt >= 2:
                t["two_plus_g"] += 1
                if won:
                    t["two_plus_w"] += 1

            if s_self != s_opp:
                bk = "0" if e_cnt == 0 else ("1" if e_cnt == 1 else ("2" if e_cnt == 2 else "3+"))
                err_win_buckets[bk][0] += 1
                if won:
                    err_win_buckets[bk][1] += 1

    # 2) Batting boxscores -> batter ROE effective OBP, team ROE forced, defending team DP & pos errors
    bat_acc: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for fp in sorted(OUT_GAMES.glob("game_bat_*.json")):
        for r in json.loads(fp.read_text(encoding="utf-8")):
            gid = int(r.get("game_idx") or 0)
            g = games_lookup.get(gid)
            if not g or g.get("is_forfeit_candidate"):
                continue
            yr = int(g.get("season") or 0)
            if yr <= 0 or is_excluded_season(yr):
                continue
            lg = (g.get("league_norm") or "").strip()
            bat_nm = (g.get("away_name") if r.get("side") == "away" else g.get("home_name") or "").strip()
            def_nm = (g.get("home_name") if r.get("side") == "away" else g.get("away_name") or "").strip()
            bat_cid = g.get("away_club_id") if r.get("side") == "away" else g.get("home_club_id")
            def_cid = g.get("home_club_id") if r.get("side") == "away" else g.get("away_club_id")
            tk = _team_key(yr, def_nm, lg, def_cid)

            roe_v = int(r.get("roe") or 0)
            dp_v = int(r.get("dp") or 0)
            if bat_nm and yr > 0 and roe_v > 0:
                _get_t(yr, bat_nm, lg, bat_cid)["roe_forced"] += roe_v
            if def_nm and yr > 0 and dp_v > 0:
                _get_t(yr, def_nm, lg, def_cid)["dp_turned"] += dp_v

            if def_nm and yr > 0:
                for p in r.get("pas") or []:
                    if isinstance(p, list) and len(p) >= 6 and p[1] == "ROE":
                        zone = str(p[3] or "UNK")
                        ec = str(p[5] or "")
                        if zone != "UNK":
                            team_pos_err[tk][zone] += 1
                        if ec:
                            team_type_err[tk]["throw" if "-" in ec else "field"] += 1
                        elif zone != "UNK":
                            team_type_err[tk]["field"] += 1

            pid = resolve_pid(r.get("player_id"))
            pa = float(r.get("pa") or 0)
            if pid and pa > 0 and (not official_scope or (pid, yr) in official_scope):
                b = bat_acc[pid]
                b["pa"] += pa
                b["ab"] += float(r.get("ab") or 0)
                b["h"] += float(r.get("h") or 0)
                b["bb"] += float(r.get("bb") or 0)
                b["hbp"] += float(r.get("hbp") or 0)
                b["sf"] += float(r.get("sf") or 0)
                b["roe"] += float(roe_v)
                b["ifh"] += float(r.get("ifh") or 0)

    # 3) Pitching boxscores -> pitcher unearned luck & team runs/ER
    pit_acc: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for fp in sorted(OUT_GAMES.glob("game_pit_*.json")):
        for r in json.loads(fp.read_text(encoding="utf-8")):
            gid = int(r.get("game_idx") or 0)
            g = games_lookup.get(gid)
            if not g or g.get("is_forfeit_candidate"):
                continue
            yr = int(g.get("season") or 0)
            if yr <= 0 or is_excluded_season(yr):
                continue
            lg = (g.get("league_norm") or "").strip()
            def_nm = (g.get("away_name") if r.get("side") == "away" else g.get("home_name") or "").strip()
            def_cid = g.get("away_club_id") if r.get("side") == "away" else g.get("home_club_id")
            tk = _team_key(yr, def_nm, lg, def_cid)
            outs = int(r.get("outs") or 0)
            runs = int(r.get("r") or 0)
            er = int(r.get("er") or 0)
            if def_nm and yr > 0:
                team_pit_runs[tk][0] += runs
                team_pit_runs[tk][1] += er
            pid = resolve_pid(r.get("player_id"))
            if pid and outs > 0:
                p = pit_acc[pid]
                p["outs"] += float(outs)
                p["r"] += float(runs)
                p["er"] += float(er)

    # Build league win-rate curve
    curve_labels = {
        "0": "무실책 (0E)",
        "1": "1실책",
        "2": "2실책",
        "3+": "3실책 이상",
    }
    league_curve = []
    for k in ("0", "1", "2", "3+"):
        gc, wc = err_win_buckets[k]
        league_curve.append({
            "key": k,
            "label": curve_labels[k],
            "g": gc,
            "w": wc,
            "winPct": round((wc / max(1, gc)) * 100.0, 1),
        })

    # Position & inning distributions from parsed error_summary.json if available
    err_sum_path = PUB_DATA / "games" / "error_summary.json"
    err_sum = json.loads(err_sum_path.read_text(encoding="utf-8")) if err_sum_path.exists() else {}
    pos_raw = err_sum.get("by_pos") or {}
    pos_tot = max(1, sum(int(v) for v in pos_raw.values()))
    pos_breakdown = [
        {"pos": pos, "count": int(cnt), "pct": round((int(cnt) / pos_tot) * 100.0, 1)}
        for pos, cnt in sorted(pos_raw.items(), key=lambda x: -int(x[1]))
    ]
    inn_raw = err_sum.get("by_inning") or {}
    inn_tot = max(1, sum(int(v) for v in inn_raw.values()))
    inning_risk = [
        {"inning": int(k), "count": int(inn_raw[k]), "pct": round((int(inn_raw[k]) / inn_tot) * 100.0, 1)}
        for k in sorted(inn_raw.keys(), key=lambda x: int(x))
        if int(k) <= 7
    ]
    type_raw = err_sum.get("by_type") or {}
    known_type_tot = max(1, int(type_raw.get("field", 0)) + int(type_raw.get("throw", 0)))
    type_share = {
        "fieldPct": round((int(type_raw.get("field", 0)) / known_type_tot) * 100.0, 1),
        "throwPct": round((int(type_raw.get("throw", 0)) / known_type_tot) * 100.0, 1),
    }

    # Team defense stats per (season, team) + automatic division titles
    team_def_by_season: dict[str, dict[str, Any]] = defaultdict(dict)
    max_g_by_sd: dict[tuple[int, str], int] = defaultdict(int)
    for (yr, _fam, _ck), t in team_acc.items():
        if t["g"] > max_g_by_sd[(yr, t["div"])]:
            max_g_by_sd[(yr, t["div"])] = t["g"]

    # 같은 해 동명 팀(예: 2014·2016 원야회 북원/영서)이 있으면 출력 키에 리그 계열을 붙인다.
    name_count_by_year: dict[tuple[int, str], int] = Counter(
        (t["season"], t["team"]) for t in team_acc.values()
    )
    out_key_by_tk: dict[tuple[int, str, str], str] = {}
    for tk, t in team_acc.items():
        nm = t["team"]
        out_key_by_tk[tk] = nm if name_count_by_year[(t["season"], nm)] == 1 else f"{nm} ({t['div']})"

    candidates_by_sd: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    for tk, t in team_acc.items():
        yr = t["season"]
        nm = out_key_by_tk[tk]
        g_cnt = t["g"]
        if g_cnt <= 0:
            continue
        r_tot, er_tot = team_pit_runs.get(tk, [0, 0])
        unearned_pct = round((max(0, r_tot - er_tot) / r_tot) * 100.0, 1) if r_tot > 0 else None
        pos_c = team_pos_err.get(tk, Counter())
        pos_known = sum(pos_c.values())
        weak_pos = [p for p, c in pos_c.most_common(2) if pos_known >= 3 and c >= 2]
        t_type = team_type_err.get(tk, Counter())
        t_known = t_type["field"] + t_type["throw"]
        throw_pct = round((t_type["throw"] / t_known) * 100.0, 1) if t_known >= 3 else None

        # 포지션별 실책 전수 집계 (9개 포지션 전부 — 투실/포실/1실/2실/3실/유실/좌실/중실/우실)
        POS_SHORT = {
            "P": "투실", "C": "포실", "1B": "1실", "2B": "2실", "3B": "3실",
            "SS": "유실", "LF": "좌실", "CF": "중실", "RF": "우실",
        }
        pos_counts_all = {k: int(pos_c.get(k, 0)) for k in ("P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF")}
        pos_counts_ko = {POS_SHORT[k]: int(pos_c.get(k, 0)) for k in ("P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF")}

        entry = {
            "div": t["div"],
            "club": t.get("club", ""),
            "g": g_cnt,
            "e": t["e"],
            "ePerG": round(t["e"] / g_cnt, 2),
            "zeroErrG": t["zero_e_g"],
            "zeroErrW": t["zero_e_w"],
            "zeroErrWinPct": round((t["zero_e_w"] / t["zero_e_g"]) * 100.0, 1) if t["zero_e_g"] > 0 else None,
            "twoPlusG": t["two_plus_g"],
            "twoPlusW": t["two_plus_w"],
            "twoPlusWinPct": round((t["two_plus_w"] / t["two_plus_g"]) * 100.0, 1) if t["two_plus_g"] > 0 else None,
            "roeForced": t["roe_forced"],
            "roeForcedPerG": round(t["roe_forced"] / g_cnt, 2),
            "dpTurned": t["dp_turned"],
            "dpPerG": round(t["dp_turned"] / g_cnt, 2),
            "unearnedPct": unearned_pct,
            "unearnedRuns": max(0, r_tot - er_tot),
            "weakPos": weak_pos,
            "throwPct": throw_pct,
            "posCounts": dict(pos_c.most_common(5)),
            "posCountsAll": pos_counts_all,
            "posCountsKo": pos_counts_ko,
            "titles": [],
        }
        team_def_by_season[str(yr)][nm] = entry
        if t["div"] in ("북원", "영서") and g_cnt >= max(5, max_g_by_sd[(yr, t["div"])] // 2):
            candidates_by_sd[(yr, t["div"])].append({"team": nm, "club": t.get("club", ""), "_tkey": tk, **entry})

    team_titles_hall: list[dict[str, Any]] = []
    for (yr, div), rows in sorted(candidates_by_sd.items(), key=lambda x: (-x[0][0], x[0][1])):
        if len(rows) < 3:
            continue
        # 1) 짠물 수비왕 (lowest ePerG)
        best_def = min(rows, key=lambda r: (r["ePerG"], -r["zeroErrG"], -r["g"]))
        t_lbl = "짠물 수비왕"
        team_def_by_season[str(yr)][best_def["team"]]["titles"].append(f"🛡️ {yr} {div} {t_lbl}")
        team_titles_hall.append({
            "season": yr,
            "div": div,
            "award": "짠물 수비왕",
            "emoji": "🛡️",
            "team": best_def["team"],
                "club": best_def.get("club", ""),
            "metric": f"경기당 {best_def['ePerG']:.2f}실책",
        })

        # 2) 무실책 필승 구단 (best zeroErrWinPct with >= 4 zero-error games, >= 75% win)
        zero_pool = [r for r in rows if r["zeroErrG"] >= 4 and (r["zeroErrWinPct"] or 0) >= 75.0]
        if zero_pool:
            best_z = max(zero_pool, key=lambda r: (r["zeroErrWinPct"] or 0, r["zeroErrW"], r["zeroErrG"]))
            z_tag = "무실책 전승" if best_z["zeroErrW"] == best_z["zeroErrG"] else "무실책 필승"
            team_def_by_season[str(yr)][best_z["team"]]["titles"].append(f"🏆 {yr} {div} {z_tag}")
            team_titles_hall.append({
                "season": yr,
                "div": div,
                "award": z_tag,
                "emoji": "🏆",
                "team": best_z["team"],
                "club": best_z.get("club", ""),
                "metric": f"{best_z['zeroErrW']}승 {best_z['zeroErrG'] - best_z['zeroErrW']}패 ({best_z['zeroErrWinPct']:.0f}%)",
            })

        # 3) 내야 압박 1위 (highest roeForcedPerG)
        best_roe = max(rows, key=lambda r: (r["roeForcedPerG"], r["roeForced"]))
        if best_roe["roeForced"] > 0:
            team_def_by_season[str(yr)][best_roe["team"]]["titles"].append(f"⚡ {yr} {div} 내야 압박 1위")
            team_titles_hall.append({
                "season": yr,
                "div": div,
                "award": "내야 압박 1위",
                "emoji": "⚡",
                "team": best_roe["team"],
                "club": best_roe.get("club", ""),
                "metric": f"경기당 {best_roe['roeForcedPerG']:.2f}회 유발",
            })

        # 4) 더블플레이 명가 (highest dpPerG)
        best_dp = max(rows, key=lambda r: (r["dpPerG"], r["dpTurned"]))
        if best_dp["dpTurned"] > 0:
            team_def_by_season[str(yr)][best_dp["team"]]["titles"].append(f"🔄 {yr} {div} 병살타 명가")
            team_titles_hall.append({
                "season": yr,
                "div": div,
                "award": "병살타 명가",
                "emoji": "🔄",
                "team": best_dp["team"],
                "club": best_dp.get("club", ""),
                "metric": f"경기당 {best_dp['dpPerG']:.2f}개 (총 {best_dp['dpTurned']}개)",
            })

        # 5) 투수 도우미 1위 (lowest unearnedPct)
        ue_pool = [r for r in rows if r["unearnedPct"] is not None]
        if ue_pool:
            best_ue = min(ue_pool, key=lambda r: (r["unearnedPct"], r["ePerG"]))
            team_def_by_season[str(yr)][best_ue["team"]]["titles"].append(f"🧤 {yr} {div} 투수 도우미")
            team_titles_hall.append({
                "season": yr,
                "div": div,
                "award": "투수 도우미",
                "emoji": "🧤",
                "team": best_ue["team"],
                "club": best_ue.get("club", ""),
                "metric": f"비자책 비중 {best_ue['unearnedPct']:.1f}%",
            })

    # Individual positive error metrics
    batter_roe: dict[str, Any] = {}
    for pid, b in bat_acc.items():
        pa = b["pa"]
        # 공식 통산 기록이 있으면 출루율 분자·분모를 공식 값으로 맞춰 통산표 OBP와 일치시긴다.
        off_c = official_career.get(pid)
        base_h = off_c["h"] if off_c else b["h"]
        base_bb = off_c["bb"] if off_c else b["bb"]
        base_hbp = off_c["hbp"] if off_c else b["hbp"]
        den = (
            off_c["ab"] + off_c["bb"] + off_c["hbp"] + off_c["sf"]
            if off_c
            else b["ab"] + b["bb"] + b["hbp"] + b["sf"]
        )
        if pa < 15 or den <= 0:
            continue
        obp_off = (base_h + base_bb + base_hbp) / den
        obp_eff = min(1.0, (base_h + base_bb + base_hbp + b["roe"]) / den)
        batter_roe[pid] = {
            "pa": int(pa),
            "roe": int(b["roe"]),
            "ifh": int(b["ifh"]),
            "roePct": round((b["roe"] / pa) * 100.0, 1),
            "obpOff": round(obp_off, 3),
            "obpEff": round(obp_eff, 3),
            "obpGain": round(obp_eff - obp_off, 3),
        }

    pitcher_luck: dict[str, Any] = {}
    for pid, p in pit_acc.items():
        outs = p["outs"]
        r_v = p["r"]
        er_v = p["er"]
        if outs < 15 or r_v <= 0:
            continue
        ue = max(0.0, r_v - er_v)
        pitcher_luck[pid] = {
            "ipOuts": int(outs),
            "r": int(r_v),
            "er": int(er_v),
            "unearned": int(ue),
            "unearnedPct": round((ue / r_v) * 100.0, 1),
            "era7": round((er_v * 21.0) / outs, 2),
            "ra7": round((r_v * 21.0) / outs, 2),
        }

    return {
        "leagueCurve": league_curve,
        "posBreakdown": pos_breakdown,
        "inningRisk": inning_risk,
        "typeShare": type_share,
        "teamDefenseBySeason": dict(sorted(team_def_by_season.items())),
        "teamTitlesHall": team_titles_hall,
        "batterRoe": batter_roe,
        "pitcherLuck": pitcher_luck,
    }


# ----------------------------------------------------------------------------
# 9. Latest-Season Team Core Reliance (Positive Tactical VORP) & Auxiliary Ridge RAPM oppAdj
# ----------------------------------------------------------------------------
def build_team_reliance_and_opp_adj(games_lookup: dict[int, dict[str, Any]]) -> dict[str, Any]:
    # --- A. Latest-Season Team Core Reliance (attendance-weighted VORP & lineup Shannon entropy)
    valid_seasons = [
        int(g.get("season") or 0)
        for g in games_lookup.values()
        if int(g.get("season") or 0) > 0
    ]
    latest_season = max(valid_seasons) if valid_seasons else 2026
    g26_map: dict[int, dict[str, Any]] = {
        gid: g
        for gid, g in games_lookup.items()
        if int(g.get("season") or 0) == latest_season
        and not g.get("is_forfeit_candidate")
        and not g.get("is_forfeit")
        and str(g.get("status") or "").strip().lower() != "forfeit"
    }
    team_games26: dict[str, set[int]] = defaultdict(set)
    for gid, g in g26_map.items():
        for side in ("away", "home"):
            nm = (g.get(f"{side}_name") or "").strip()
            if nm:
                team_games26[nm].add(gid)

    p_stats: dict[tuple[str, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    p_names: dict[tuple[str, str], str] = {}
    b26_path = OUT_GAMES / f"game_bat_{latest_season}.json"
    if b26_path.exists():
        for r in json.loads(b26_path.read_text(encoding="utf-8")):
            gid = int(r["game_idx"])
            g = g26_map.get(gid)
            if not g:
                continue
            side = r.get("side") or ""
            nm = (g.get(f"{side}_name") or "").strip()
            pid = resolve_pid(r.get("player_id"))
            if not nm or not pid:
                continue
            p_names[(nm, pid)] = (r.get("name") or "").strip()
            d = p_stats[(nm, pid)]
            d["g"] += 1.0
            d["pa"] += float(r.get("pa") or 0)
            d["ab"] += float(r.get("ab") or 0)
            d["s1"] += float(r.get("s1") or 0)
            d["d2"] += float(r.get("d2") or 0)
            d["d3"] += float(r.get("d3") or 0)
            d["hr"] += float(r.get("hr") or 0)
            d["bb"] += float(r.get("bb") or 0)
            d["hbp"] += float(r.get("hbp") or 0)
            d["sf"] += float(r.get("sf") or 0)

    tot_num, tot_den = 0.0, 0.0
    for d in p_stats.values():
        den = d["ab"] + d["bb"] + d["hbp"] + d["sf"]
        num = (
            WOBA_W["uBB"] * d["bb"]
            + WOBA_W["HBP"] * d["hbp"]
            + WOBA_W["1B"] * d["s1"]
            + WOBA_W["2B"] * d["d2"]
            + WOBA_W["3B"] * d["d3"]
            + WOBA_W["HR"] * d["hr"]
        )
        tot_num += num
        tot_den += den
    lg_woba26 = tot_num / max(1.0, tot_den) if tot_den > 0 else 0.370
    repl_woba26 = lg_woba26 - 0.085

    team_reliance: dict[str, Any] = {}
    for nm, gids in team_games26.items():
        tg = len(gids)
        if tg < 5:
            continue
        roster = [(pid, d) for (tnm, pid), d in p_stats.items() if tnm == nm and d["pa"] >= 5]
        if len(roster) < 3:
            continue
        tot_pa = sum(d["pa"] for _, d in roster)
        if tot_pa <= 0:
            continue
        probs = [d["pa"] / tot_pa for _, d in roster]
        shannon_h = -sum(p * math.log(p) for p in probs if p > 0)
        ent_pct = round((shannon_h / max(1e-9, math.log(len(probs)))) * 100.0, 1)
        balance_tag = (
            "분산 균형형" if ent_pct >= 96.5 else ("중심 타선 주도형" if ent_pct < 93.5 else "표준 밸런스형")
        )
        core_rows = []
        for pid, d in roster:
            den = d["ab"] + d["bb"] + d["hbp"] + d["sf"]
            if den < 8:
                continue
            num = (
                WOBA_W["uBB"] * d["bb"]
                + WOBA_W["HBP"] * d["hbp"]
                + WOBA_W["1B"] * d["s1"]
                + WOBA_W["2B"] * d["d2"]
                + WOBA_W["3B"] * d["d3"]
                + WOBA_W["HR"] * d["hr"]
            )
            woba_sh = (num + 15.0 * lg_woba26) / (den + 15.0)
            delta_r7 = ((woba_sh - repl_woba26) / 1.15) * (d["pa"] / max(1.0, d["g"]))
            if delta_r7 <= 0:
                continue
            att_pct = int(min(100, round((d["g"] * 100.0) / tg)))
            core_rows.append({
                "pid": pid,
                "name": p_names.get((nm, pid), ""),
                "pa": int(d["pa"]),
                "attPct": att_pct,
                "deltaR7": round(delta_r7, 2),
            })
        core_rows.sort(key=lambda x: (-x["deltaR7"], -x["pa"]))
        if core_rows:
            team_reliance[nm] = {
                "g": tg,
                "entropyPct": ent_pct,
                "balanceTag": balance_tag,
                "topCore": core_rows[:3],
            }

    # --- B. Auxiliary Ridge RAPM Opponent Pitching Adjustment (active 2025-2026 batters, |delta| >= 0.015)
    rows_obs: list[tuple[str, str, int, float, float]] = []
    b_ids: set[str] = set()
    opp_ids: set[str] = set()
    active_pids: set[str] = set()

    for fp in sorted(OUT_GAMES.glob("game_bat_*.json")):
        m = re.match(r"game_bat_(\d{4})\.json$", fp.name)
        if not m:
            continue
        yr = int(m.group(1))
        for r in json.loads(fp.read_text(encoding="utf-8")):
            g = games_lookup.get(int(r["game_idx"]))
            if not g or g.get("is_forfeit_candidate"):
                continue
            ab = float(r.get("ab") or 0)
            bb = float(r.get("bb") or 0)
            hbp = float(r.get("hbp") or 0)
            sf = float(r.get("sf") or 0)
            den = ab + bb + hbp + sf
            if den <= 0:
                continue
            pid = resolve_pid(r.get("player_id"))
            if not pid:
                continue
            opp_side = "home" if r.get("side") == "away" else "away"
            ocid = (g.get(f"{opp_side}_club_id") or "").strip()
            onm = (g.get(f"{opp_side}_name") or "").strip()
            if not onm:
                continue
            okey = f"{yr}:{ocid}" if ocid and ocid != "0" else f"{yr}:N:{onm}"
            num = (
                WOBA_W["uBB"] * bb
                + WOBA_W["HBP"] * hbp
                + WOBA_W["1B"] * float(r.get("s1") or 0)
                + WOBA_W["2B"] * float(r.get("d2") or 0)
                + WOBA_W["3B"] * float(r.get("d3") or 0)
                + WOBA_W["HR"] * float(r.get("hr") or 0)
            )
            rows_obs.append((pid, okey, yr, num / den, den))
            b_ids.add(pid)
            opp_ids.add(okey)
            if yr >= 2025:
                active_pids.add(pid)

    opp_adj: dict[str, dict[str, Any]] = {}
    if len(rows_obs) >= 500 and len(b_ids) >= 50 and len(opp_ids) >= 10:
        b_list = sorted(b_ids)
        o_list = sorted(opp_ids)
        b_idx = {k: i for i, k in enumerate(b_list)}
        o_idx = {k: i for i, k in enumerate(o_list)}
        nb, no = len(b_list), len(o_list)
        A = lil_matrix((len(rows_obs), nb + no + 1), dtype=np.float64)
        y = np.zeros(len(rows_obs), dtype=np.float64)
        tot_w = sum(x[4] for x in rows_obs)
        mean_woba = sum(x[3] * x[4] for x in rows_obs) / max(1.0, tot_w)
        for i, (pid, okey, _, woba_v, den) in enumerate(rows_obs):
            rtw = math.sqrt(den)
            A[i, b_idx[pid]] = rtw
            A[i, nb + o_idx[okey]] = rtw
            A[i, nb + no] = rtw
            y[i] = rtw * (woba_v - mean_woba)
        sol = lsqr(A.tocsr(), y, damp=25.0)[0]
        raw_opp_eff = {k: float(sol[nb + i]) for k, i in o_idx.items()}
        # Center opponent pitching effects within each season so schedule difficulty is zero-sum per year
        yr_opp_sum: dict[int, float] = defaultdict(float)
        yr_opp_w: dict[int, float] = defaultdict(float)
        for _, okey, yr, _, den in rows_obs:
            yr_opp_sum[yr] += raw_opp_eff[okey] * den
            yr_opp_w[yr] += den
        yr_opp_mean = {yr: yr_opp_sum[yr] / max(1.0, yr_opp_w[yr]) for yr in yr_opp_sum}

        p_opp_sum: dict[str, float] = defaultdict(float)
        p_opp_w: dict[str, float] = defaultdict(float)
        for pid, okey, yr, _, den in rows_obs:
            if pid in active_pids and yr >= 2025:
                centered_opp = raw_opp_eff[okey] - yr_opp_mean.get(yr, 0.0)
                p_opp_sum[pid] += (-centered_opp) * den
                p_opp_w[pid] += den
        for pid in sorted(active_pids):
            w = p_opp_w.get(pid, 0.0)
            if w < 30.0:
                continue
            delta = p_opp_sum[pid] / w
            if abs(delta) >= 0.015:
                opp_adj[pid] = {
                    "delta": round(delta, 3),
                    "den": int(w),
                }

    return {"teamReliance": team_reliance, "oppAdj": opp_adj}


def verify_payload_sanity(payload: dict[str, Any]) -> None:
    def _walk(obj: Any, path: str = "root") -> None:
        if isinstance(obj, float):
            if not math.isfinite(obj):
                raise ValueError(f"Non-finite float at {path}: {obj}")
        elif isinstance(obj, dict):
            for k, v in obj.items():
                _walk(v, f"{path}.{k}")
        elif isinstance(obj, list):
            for i, v in enumerate(obj):
                _walk(v, f"{path}[{i}]")

    _walk(payload)
    we_table = (payload.get("winExpectancy") or {}).get("table") or {}
    for h_str, row in we_table.items():
        vals = [row[str(d)] for d in range(-10, 11)]
        if any(a > b + 1e-6 for a, b in zip(vals, vals[1:])):
            raise ValueError(f"WE table not monotonic in score diff at half={h_str}: {vals}")
    if not payload.get("teamPower"):
        raise ValueError("teamPower is empty")


def main() -> int:
    sched_path = OUT_GAMES / "schedule_games.json"
    if not sched_path.exists():
        raise FileNotFoundError(f"Missing {sched_path}. Run scripts/parse_schedule_html.py first.")

    schedule_games = json.loads(sched_path.read_text(encoding="utf-8"))
    games_lookup: dict[int, dict[str, Any]] = {}
    for fp in sorted(OUT_GAMES.glob("games_*.json")):
        for g in json.loads(fp.read_text(encoding="utf-8")):
            games_lookup[int(g["game_idx"])] = g

    elo_res, pregame_elo_by_gid = build_team_elo_and_srs(schedule_games)
    park_res = build_park_and_time_factors(schedule_games)
    xwoba_res, batter_quality_by_year = build_batted_ball_xwoba(games_lookup)
    fatigue_res = build_pitcher_fatigue()
    conformal_res = build_conformal_gbdt_ops(batter_quality_by_year)
    we_res = build_win_expectancy(games_lookup, pregame_elo_by_gid)
    scouting_res = build_boxscore_scouting_ml(games_lookup)
    error_res = build_error_analytics(games_lookup)
    reliance_res = build_team_reliance_and_opp_adj(games_lookup)

    payload = {
        "meta": {
            "scheduleGames": len(schedule_games),
            "boxscoreGames": len(games_lookup),
        },
        **elo_res,
        "parkFactors": park_res,
        **xwoba_res,
        **fatigue_res,
        "conformalOps": conformal_res,
        "winExpectancy": we_res,
        "batterScouting": scouting_res,
        "errorAnalytics": error_res,
        "teamReliance": reliance_res["teamReliance"],
        "oppAdj": reliance_res["oppAdj"],
    }
    verify_payload_sanity(payload)

    import os
    import tempfile

    def _atomic_write(path: Path, text: str) -> None:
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

    pretty = json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    compact = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    _atomic_write(OUT_MATH / "game_ml_insights.json", pretty)
    pub_fp = PUB_MATH / "game_ml_insights.json"
    _atomic_write(pub_fp, compact)

    gz_size = len(gzip.compress(compact.encode("utf-8")))
    print(f"Elo Validation: {payload['eloValidation']}")
    print(f"xwOBA CV: {payload['xwobaCv']}")
    print(f"Conformal GBDT OPS CV: {conformal_res['cv']}, beatsBaseline={conformal_res['beatsBaseline']}")
    print(f"Win Expectancy Validation: {we_res['validation']}, mercyStats={we_res['mercyStats']}")
    print(f"Within-Start TTOP: {fatigue_res['ttopCurve']}")
    print(f"Team Reliance (2026): {len(reliance_res['teamReliance'])} teams, oppAdj badges={len(reliance_res['oppAdj'])}")
    print(f"Batter Scouting ML: batters={len(scouting_res['batters'])}, dnaClusters={scouting_res['dnaClusters']}")
    print(
        f"Error Analytics: teamTitles={len(error_res['teamTitlesHall'])}, "
        f"batterRoe={len(error_res['batterRoe'])}, pitcherLuck={len(error_res['pitcherLuck'])}"
    )
    print(f"Top Comebacks: {we_res['comebackTop']}")
    print(
        f"Saved game_ml_insights.json: raw={len(compact)/1024:.1f}KB, gzip={gz_size/1024:.1f}KB"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
