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
from pathlib import Path
from typing import Any

import numpy as np
from scipy.sparse import lil_matrix
from scipy.sparse.linalg import lsqr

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

WOBA_W = {"BB_HBP": 0.72, "1B": 0.89, "2B": 1.27, "3B": 1.62, "HR": 2.10}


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


# ----------------------------------------------------------------------------
# 1. Time-Varying Margin-of-Victory Team Elo + Ridge SRS (2008-2026 7,384 games)
# ----------------------------------------------------------------------------
def build_team_elo_and_srs(schedule_games: list[dict[str, Any]]) -> dict[str, Any]:
    # Sort strictly chronologically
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

    eval_sq_err: list[float] = []
    eval_logloss: list[float] = []
    eval_acc: list[int] = []
    cur_yr = None

    K = 24.0
    for g in ordered:
        yr = int(g["season"])
        if cur_yr != yr:
            cur_yr = yr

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
            if lg in ("북원", "영서"):
                latest_div[k] = lg
            if k not in elos:
                anchor = 1520.0 if lg == "북원" else (1485.0 if lg == "영서" else 1500.0)
                elos[k] = anchor
                last_season[k] = yr
            elif last_season[k] < yr:
                gap = yr - last_season[k]
                anchor = 1520.0 if latest_div.get(k) == "북원" else (1485.0 if latest_div.get(k) == "영서" else 1500.0)
                keep = max(0.35, 0.78 ** gap)
                elos[k] = keep * elos[k] + (1.0 - keep) * anchor
                last_season[k] = yr

        r1, r2 = elos[k1], elos[k2]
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

        # MOV multiplier (FiveThirtyEight baseball style adapted for higher-scoring amateur games)
        elo_diff_fav = abs(r1 - r2) if (margin > 0 and r1 >= r2) or (margin < 0 and r2 >= r1) else -abs(r1 - r2)
        mov_mult = math.log(abs(margin) + 1.0, 2.0) * (2.2 / (elo_diff_fav * 0.001 + 2.2))
        mov_mult = max(0.75, min(2.4, mov_mult))
        delta = K * mov_mult * (actual - p1)
        elos[k1] = r1 + delta
        elos[k2] = r2 - delta

        season_rec[(yr, k1)][0] += 1
        season_rec[(yr, k2)][0] += 1
        if margin > 0:
            season_rec[(yr, k1)][1] += 1
            season_rec[(yr, k2)][2] += 1
            recent_form[k1].append("W")
            recent_form[k2].append("L")
        elif margin < 0:
            season_rec[(yr, k1)][2] += 1
            season_rec[(yr, k2)][1] += 1
            recent_form[k1].append("L")
            recent_form[k2].append("W")
        else:
            season_rec[(yr, k1)][3] += 1
            season_rec[(yr, k2)][3] += 1
            recent_form[k1].append("T")
            recent_form[k2].append("T")

    # Ridge SRS over recent 2024-2026 seasons (time-weighted run differential adjusted for opponent)
    max_yr = max(g["season"] for g in ordered)
    recent_games = [
        g for g in ordered
        if g["season"] >= max_yr - 2
        and not g.get("is_forfeit")
        and g.get("team1_score") is not None
        and g.get("team2_score") is not None
    ]
    club_keys = sorted({
        norm_club_key(g.get("team1_club_id"), g.get("team1_name")) for g in recent_games
    } | {
        norm_club_key(g.get("team2_club_id"), g.get("team2_name")) for g in recent_games
    } - {""})
    c_idx = {c: i for i, c in enumerate(club_keys)}
    n_clubs = len(club_keys)
    srs_map: dict[str, dict[str, float]] = {}

    if n_clubs >= 4 and len(recent_games) >= 20:
        # Unknowns: off_i (0..n-1), def_i (n..2n-1), intercept (2n)
        # Equation per game side:
        #   score_1 = intercept + off_1 - def_2
        #   score_2 = intercept + off_2 - def_1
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
        def_mean = float(np.mean(x[n_clubs:2 * n_clubs]))
        for c, i in c_idx.items():
            off_v = float(x[i] - off_mean)
            def_v = float(x[n_clubs + i] - def_mean)
            srs_map[c] = {
                "srs": round(off_v + def_v, 2),
                "offSrs": round(off_v, 2),
                "defSrs": round(def_v, 2),
            }

    # Export active teams (seen in max_yr or max_yr - 1) keyed by team_name
    active_clubs = {
        k for k, yr in last_season.items() if yr >= max_yr - 1
    }
    team_power: dict[str, Any] = {}
    for k in sorted(active_clubs, key=lambda x: -elos[x]):
        nm = latest_name.get(k, k)
        rec_cur = season_rec.get((max_yr, k), [0, 0, 0, 0])
        form = "".join(recent_form[k][-5:])
        srs_entry = srs_map.get(k, {"srs": 0.0, "offSrs": 0.0, "defSrs": 0.0})
        team_power[nm] = {
            "club": k.replace("C:", "").replace("N:", ""),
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

    return {
        "eloValidation": {
            "gamesEvaluated": len(eval_sq_err),
            "accuracy": round(float(np.mean(eval_acc)) * 100.0, 2) if eval_acc else None,
            "brier": round(float(np.mean(eval_sq_err)), 4) if eval_sq_err else None,
            "logLoss": round(float(np.mean(eval_logloss)), 4) if eval_logloss else None,
            "naiveBrier": 0.25,
            "naiveLogLoss": 0.6931,
        },
        "teamPower": team_power,
    }


# ----------------------------------------------------------------------------
# 2. Park & Time-of-Day Factors (2008-2026 7,384 games + stadiums.json)
# ----------------------------------------------------------------------------
def build_park_and_time_factors(schedule_games: list[dict[str, Any]]) -> dict[str, Any]:
    season_totals: dict[int, list[float]] = defaultdict(lambda: [0.0, 0.0])  # runs, games
    valid = []
    for g in schedule_games:
        if g.get("is_forfeit") or g.get("team1_score") is None or g.get("team2_score") is None:
            continue
        yr = int(g["season"])
        tot = float(g["team1_score"] + g["team2_score"])
        season_totals[yr][0] += tot
        season_totals[yr][1] += 1.0
        valid.append((yr, norm_stadium_alias(g.get("stadium")), g.get("time_bucket"), g.get("league_norm"), tot))

    season_avg = {yr: (v[0] / v[1]) for yr, v in season_totals.items() if v[1] > 0}

    park_acc: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0])  # obs_r, exp_r, games
    time_acc: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0])

    for yr, stad, tb, lg, tot in valid:
        exp = season_avg.get(yr)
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
        if cnt < 25:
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
# 3. Batted-Ball Contact Quality xwOBA/xBA + EWMA Recent Form + Rolling-Origin CV
# ----------------------------------------------------------------------------
def build_batted_ball_xwoba(
    games_lookup: dict[int, dict[str, Any]],
) -> dict[str, Any]:
    # Aggregate batter game logs across all parsed boxscore seasons
    by_player_season: dict[tuple[str, str], dict[str, float]] = defaultdict(
        lambda: defaultdict(float)
    )
    by_player_career: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    game_logs: dict[str, list[tuple[str, float, int]]] = defaultdict(list)

    # First pass: compute league-average non-HR/non-ROE BIP hit rates & wOBA weights across 89k PAs
    bip_total = 0.0
    bip_hits_non_hr = 0.0
    bip_woba_non_hr = 0.0

    bat_files = sorted(OUT_GAMES.glob("game_bat_*.json"))
    all_rows: list[tuple[str, dict[str, Any]]] = []
    for fp in bat_files:
        m = re.match(r"game_bat_(\d{4})\.json$", fp.name)
        if not m:
            continue
        yr = m.group(1)
        rows = json.loads(fp.read_text(encoding="utf-8"))
        for r in rows:
            all_rows.append((yr, r))
            ab = float(r.get("ab") or 0)
            so = float(r.get("so") or 0)
            hr = float(r.get("hr") or 0)
            sf = float(r.get("sf") or 0)
            roe = float(r.get("roe") or 0)
            s1 = float(r.get("s1") or 0)
            d2 = float(r.get("d2") or 0)
            d3 = float(r.get("d3") or 0)
            bip = max(0.0, ab - so - hr + sf)
            bip_total += bip
            bip_hits_non_hr += (s1 + d2 + d3)
            bip_woba_non_hr += (
                WOBA_W["1B"] * s1 + WOBA_W["2B"] * d2 + WOBA_W["3B"] * d3 + 0.04 * roe
            )

    lg_babip_non_hr = (bip_hits_non_hr / bip_total) if bip_total > 0 else 0.36
    lg_bip_woba = (bip_woba_non_hr / bip_total) if bip_total > 0 else 0.38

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
        ow = float(r.get("over_wall") or 0)
        lh = float(r.get("line_hit") or 0)
        ifh = float(r.get("ifh") or 0)
        dc = r.get("dir_cnt") or {}
        of_dir = float(dc.get("LF", 0) + dc.get("LC", 0) + dc.get("CF", 0) + dc.get("RC", 0) + dc.get("RF", 0))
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
            target["ow"] += ow
            target["lh"] += lh
            target["ifh"] += ifh
            target["of_dir"] += of_dir
            target["if_dir"] += if_dir

        gmeta = games_lookup.get(int(r["game_idx"]))
        gdate = (gmeta.get("game_date") if gmeta else None) or f"{yr}-00-00"
        if pa > 0:
            ubb = max(0.0, bb - ibb)
            den_w = ab + ubb + hbp + sf
            obp_g = (h + bb + hbp) / max(1.0, ab + bb + hbp + sf)
            slg_g = (s1 + 2 * d2 + 3 * d3 + 4 * hr) / max(1.0, ab) if ab > 0 else 0.0
            game_logs[pid].append((gdate, obp_g + slg_g, int(pa)))

    def calc_xwoba(d: dict[str, float]) -> dict[str, float] | None:
        ab = d["ab"]
        ubb = max(0.0, d["bb"] - d["ibb"])
        den = ab + ubb + d["hbp"] + d["sf"]
        if den < 5:
            return None
        actual_woba = (
            WOBA_W["BB_HBP"] * (ubb + d["hbp"])
            + WOBA_W["1B"] * d["s1"]
            + WOBA_W["2B"] * d["d2"]
            + WOBA_W["3B"] * d["d3"]
            + WOBA_W["HR"] * d["hr"]
        ) / den

        bip = max(0.0, ab - d["so"] - d["hr"] + d["sf"])
        if bip <= 0:
            return None

        # Contact-quality adjustment on non-HR BIP:
        # 1) Remove ROE luck (ROE adds base hit illusion; true expected BIP excludes ROE boost)
        # 2) Empirical-Bayes regress BABIP toward league + contact quality (OF ratio, LD+OW+LH, minus PU penalty)
        dir_tot = d["of_dir"] + d["if_dir"]
        of_rate = (d["of_dir"] + 6.0 * 0.45) / (dir_tot + 6.0)
        pu_rate = (d["pu"] + 4.0 * 0.09) / (bip + 4.0)
        hard_xbh = (d["d2"] + d["d3"] + d["ow"] + d["lh"] + 3.0 * 0.14) / (bip + 3.0)
        contact_adj = 0.08 * (of_rate - 0.45) + 0.35 * (hard_xbh - 0.14) - 0.18 * (pu_rate - 0.09)

        raw_bip_woba = (
            WOBA_W["1B"] * d["s1"] + WOBA_W["2B"] * d["d2"] + WOBA_W["3B"] * d["d3"]
        ) / bip
        # Shrink BIP wOBA with prior weight 45 BIPs around contact-adjusted league BIP wOBA
        PRIOR_BIP = 45.0
        exp_bip_woba = (bip * raw_bip_woba + PRIOR_BIP * (lg_bip_woba + contact_adj)) / (bip + PRIOR_BIP)

        xwoba = (
            WOBA_W["BB_HBP"] * (ubb + d["hbp"])
            + WOBA_W["HR"] * d["hr"]
            + bip * exp_bip_woba
        ) / den

        raw_babip = (d["s1"] + d["d2"] + d["d3"]) / bip
        exp_babip = (bip * raw_babip + PRIOR_BIP * (lg_babip_non_hr + contact_adj * 0.6)) / (bip + PRIOR_BIP)
        xba = (d["hr"] + bip * exp_babip) / max(1.0, ab)

        return {
            "pa": int(d["pa"]),
            "woba": round(actual_woba, 3),
            "xwoba": round(xwoba, 3),
            "xba": round(xba, 3),
            "ofPct": round(of_rate * 100.0, 1),
            "luckGap": round(actual_woba - xwoba, 3),
        }

    # Rolling-origin CV on consecutive boxscore seasons: 2008->2009, 2009->2010, 2010->2011, 2020->2021
    pairs = [("2008", "2009"), ("2009", "2010"), ("2010", "2011"), ("2020", "2021")]
    err_raw: list[float] = []
    err_xwoba: list[float] = []
    weights_cv: list[float] = []
    for y_prev, y_next in pairs:
        for (pid, yr), d_prev in by_player_season.items():
            if yr != y_prev or d_prev["pa"] < 12:
                continue
            d_next = by_player_season.get((pid, y_next))
            if not d_next or d_next["pa"] < 15:
                continue
            prev_m = calc_xwoba(d_prev)
            next_m = calc_xwoba(d_next)
            if not prev_m or not next_m:
                continue
            err_raw.append(abs(prev_m["woba"] - next_m["woba"]))
            err_xwoba.append(abs(prev_m["xwoba"] - next_m["woba"]))
            weights_cv.append(min(d_next["pa"], 50.0))

    raw_wmae = float(np.average(err_raw, weights=weights_cv)) if err_raw else None
    xwoba_wmae = float(np.average(err_xwoba, weights=weights_cv)) if err_xwoba else None

    # Per-player compact export (career boxscore + 2026 recent EWMA form)
    latest_box_yr = max(yr for _, yr in by_player_season.keys())
    player_quality: dict[str, Any] = {}
    for pid, d in by_player_career.items():
        m_car = calc_xwoba(d)
        if not m_car or m_car["pa"] < 10:
            continue
        # Recent 5-game EWMA OPS
        logs = sorted(game_logs.get(pid, []), key=lambda x: x[0])[-5:]
        ewma_ops = None
        if logs:
            num, den = 0.0, 0.0
            for i, (_, ops_v, pa_v) in enumerate(reversed(logs)):
                w = (0.72 ** i) * math.sqrt(max(1, pa_v))
                num += w * ops_v
                den += w
            ewma_ops = round(num / max(1e-6, den), 3)

        m_lat = calc_xwoba(by_player_season[(pid, latest_box_yr)]) if (pid, latest_box_yr) in by_player_season else None
        player_quality[pid] = {
            "xwoba": (m_lat or m_car)["xwoba"],
            "woba": (m_lat or m_car)["woba"],
            "xba": (m_lat or m_car)["xba"],
            "luckGap": (m_lat or m_car)["luckGap"],
            "ofPct": (m_lat or m_car)["ofPct"],
            "ewma5Ops": ewma_ops,
            "boxPa": m_car["pa"],
        }

    return {
        "xwobaCv": {
            "pairsTested": pairs,
            "nObs": len(err_raw),
            "rawWobaWmae": round(raw_wmae, 4) if raw_wmae is not None else None,
            "xwobaWmae": round(xwoba_wmae, 4) if xwoba_wmae is not None else None,
            "improved": bool(raw_wmae and xwoba_wmae and xwoba_wmae < raw_wmae),
        },
        "batterQuality": player_quality,
    }


# ----------------------------------------------------------------------------
# 4. Pitcher Fatigue & Rest-Day Curve (5,754 appearances)
# ----------------------------------------------------------------------------
def build_pitcher_fatigue() -> dict[str, Any]:
    buckets = {
        "0_DH": {"label": "당일 연속(더블헤더 2차)", "g": 0, "outs": 0, "er": 0, "bb": 0, "hbp": 0, "so": 0, "bf": 0, "np": 0},
        "1_5": {"label": "1~5일 단축 휴식", "g": 0, "outs": 0, "er": 0, "bb": 0, "hbp": 0, "so": 0, "bf": 0, "np": 0},
        "6_8": {"label": "6~8일 (주 1회 정상)", "g": 0, "outs": 0, "er": 0, "bb": 0, "hbp": 0, "so": 0, "bf": 0, "np": 0},
        "9_plus": {"label": "9일 이상 충분 휴식", "g": 0, "outs": 0, "er": 0, "bb": 0, "hbp": 0, "so": 0, "bf": 0, "np": 0},
    }
    heavy_prev = {"under70": [0, 0, 0, 0], "over70": [0, 0, 0, 0]}  # g, outs, er, bb+hbp
    pit_meta: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))

    for fp in sorted(OUT_GAMES.glob("game_pit_*.json")):
        rows = json.loads(fp.read_text(encoding="utf-8"))
        for r in rows:
            outs = int(r.get("outs") or 0)
            er = int(r.get("er") or 0)
            bb = int(r.get("bb") or 0)
            hbp = int(r.get("hbp") or 0)
            so = int(r.get("so") or 0)
            bf = int(r.get("bf") or 0)
            np_cnt = int(r.get("np") or 0)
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
                b["np"] += np_cnt

            if prev_np is not None and outs > 0:
                hk = "over70" if prev_np >= 70 else "under70"
                heavy_prev[hk][0] += 1
                heavy_prev[hk][1] += outs
                heavy_prev[hk][2] += er
                heavy_prev[hk][3] += (bb + hbp)

            pid = resolve_pid(r.get("player_id"))
            if pid and outs > 0:
                pm = pit_meta[pid]
                pm["g"] += 1
                pm["outs"] += outs
                pm["np_sum"] += np_cnt
                pm["np_max"] = max(pm["np_max"], float(np_cnt))
                pm["gsc_sum"] += float(r.get("gsc") or 50)
                if dr is not None and dr <= 5:
                    pm["short_rest_g"] += 1

    rest_curve = []
    for k in ("0_DH", "1_5", "6_8", "9_plus"):
        b = buckets[k]
        outs = max(1, b["outs"])
        bf = max(1, b["bf"])
        rest_curve.append({
            "key": k,
            "label": b["label"],
            "g": b["g"],
            "era7": round((b["er"] * 21.0) / outs, 2),
            "bbPct": round(((b["bb"] + b["hbp"]) * 100.0) / bf, 1),
            "kPct": round((b["so"] * 100.0) / bf, 1),
            "avgNp": round(b["np"] / max(1, b["g"]), 1),
        })

    prev_load = {}
    for hk, vals in heavy_prev.items():
        outs = max(1, vals[1])
        prev_load[hk] = {
            "g": vals[0],
            "era7": round((vals[2] * 21.0) / outs, 2),
            "bb7": round((vals[3] * 21.0) / outs, 2),
        }

    pitcher_profiles = {}
    for pid, pm in pit_meta.items():
        if pm["g"] < 2:
            continue
        pitcher_profiles[pid] = {
            "g": int(pm["g"]),
            "avgNp": round(pm["np_sum"] / pm["g"], 1),
            "maxNp": int(pm["np_max"]),
            "avgGsc": round(pm["gsc_sum"] / pm["g"], 1),
            "shortRestPct": round((pm["short_rest_g"] / pm["g"]) * 100.0, 1),
        }

    return {
        "restCurve": rest_curve,
        "prevPitchLoad": prev_load,
        "pitcherLoad": pitcher_profiles,
    }


def main() -> int:
    sched_path = OUT_GAMES / "schedule_games.json"
    if not sched_path.exists():
        raise FileNotFoundError(f"Missing {sched_path}. Run scripts/parse_schedule_html.py first.")

    schedule_games = json.loads(sched_path.read_text(encoding="utf-8"))
    games_lookup: dict[int, dict[str, Any]] = {}
    for fp in sorted(OUT_GAMES.glob("games_*.json")):
        for g in json.loads(fp.read_text(encoding="utf-8")):
            games_lookup[int(g["game_idx"])] = g

    elo_res = build_team_elo_and_srs(schedule_games)
    park_res = build_park_and_time_factors(schedule_games)
    xwoba_res = build_batted_ball_xwoba(games_lookup)
    fatigue_res = build_pitcher_fatigue()

    payload = {
        "meta": {
            "scheduleGames": len(schedule_games),
            "boxscoreGames": len(games_lookup),
        },
        **elo_res,
        "parkFactors": park_res,
        **xwoba_res,
        **fatigue_res,
    }

    OUT_MATH.mkdir(parents=True, exist_ok=True)
    PUB_MATH.mkdir(parents=True, exist_ok=True)
    (OUT_MATH / "game_ml_insights.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    compact = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    pub_fp = PUB_MATH / "game_ml_insights.json"
    pub_fp.write_text(compact, encoding="utf-8")

    gz_size = len(gzip.compress(compact.encode("utf-8")))
    print(f"Elo Validation: {payload['eloValidation']}")
    print(f"xwOBA CV: {payload['xwobaCv']}")
    print(f"Rest Curve: {payload['restCurve']}")
    print(f"Prev Pitch Load: {payload['prevPitchLoad']}")
    print(f"Top 5 Park Factors: {list(payload['parkFactors']['stadiums'].items())[:5]}")
    print(f"Time Factors: {payload['parkFactors']['timeBuckets']}")
    print(
        f"Saved game_ml_insights.json: raw={len(compact)/1024:.1f}KB, gzip={gz_size/1024:.1f}KB, "
        f"teams={len(payload['teamPower'])}, batters={len(payload['batterQuality'])}, pitchers={len(payload['pitcherLoad'])}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
