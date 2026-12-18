#!/usr/bin/env python3
"""Generate lightweight ML/statistical insights (similarity, division conversion, expected stats) from public JSON."""

from __future__ import annotations

import json
import math
import statistics
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_DIR = ROOT / "public" / "data"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"
PLAYER_ALIASES: dict[str, str] = (
    json.loads(ALIAS_PATH.read_text(encoding="utf-8")).get("aliases", {})
    if ALIAS_PATH.exists()
    else {}
)


def resolve_player_id(player_id: str) -> str:
    return PLAYER_ALIASES.get(player_id, player_id)


def z_standardize(vectors: list[list[float]]) -> list[list[float]]:
    if not vectors:
        return []
    dims = len(vectors[0])
    means = [sum(v[d] for v in vectors) / len(vectors) for d in range(dims)]
    stds = []
    for d in range(dims):
        var = sum((v[d] - means[d]) ** 2 for v in vectors) / max(1, len(vectors))
        stds.append(math.sqrt(var) or 1.0)
    return [[(v[d] - means[d]) / stds[d] for d in range(dims)] for v in vectors]


def cosine_sim(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


def league_family(league_name: str, group_code: str | int | None) -> str:
    code = str(group_code or "").strip()
    if code == "37" or "북원" in league_name:
        return "북원"
    if code == "38" or "영서" in league_name:
        return "영서"
    return "기타"


def compute_batter_insights(batter_seasons: list[dict]):
    by_player: dict[str, list[dict]] = {}
    for r in batter_seasons:
        by_player.setdefault(resolve_player_id(r["player_id"]), []).append(r)

    # 1. Paired division conversion (same player in both 북원(2부) and 영서(3부))
    ops_ratios: list[float] = []
    avg_diffs: list[float] = []
    for recs in by_player.values():
        bw = [r for r in recs if league_family(r.get("league_name", ""), r.get("league_group_code")) == "북원"]
        ys = [r for r in recs if league_family(r.get("league_name", ""), r.get("league_group_code")) == "영서"]
        bw_pa = sum(r["pa"] for r in bw)
        ys_pa = sum(r["pa"] for r in ys)
        if bw_pa < 30 or ys_pa < 30:
            continue
        def agg(arr):
            ab = sum(r["ab"] for r in arr)
            h = sum(r["h"] for r in arr)
            d2 = sum(r["d2"] for r in arr)
            d3 = sum(r["d3"] for r in arr)
            hr = sum(r["hr"] for r in arr)
            bb = sum(r["bb"] for r in arr)
            hbp = sum(r["hbp"] for r in arr)
            sf = sum(r.get("sf", 0) for r in arr)
            tb = h + d2 + 2 * d3 + 3 * hr
            avg = h / ab if ab > 0 else 0.0
            obp = (h + bb + hbp) / (ab + bb + hbp + sf) if (ab + bb + hbp + sf) > 0 else 0.0
            slg = tb / ab if ab > 0 else 0.0
            return avg, obp + slg

        bw_avg, bw_ops = agg(bw)
        ys_avg, ys_ops = agg(ys)
        if ys_ops > 0.3 and bw_ops > 0.2:
            ops_ratios.append(bw_ops / ys_ops)
            avg_diffs.append(bw_avg - ys_avg)

    # 2. Qualified career batters for similarity & Empirical Bayes expected stats
    pool = []
    all_ops = []
    all_avg = []
    for pid, recs in by_player.items():
        recs_sorted = sorted(recs, key=lambda x: (-x["season"], -x.get("g", 0), -x.get("pa", x.get("outs", 0))))
        pa = sum(r["pa"] for r in recs)
        ab = sum(r["ab"] for r in recs)
        h = sum(r["h"] for r in recs)
        d2 = sum(r["d2"] for r in recs)
        d3 = sum(r["d3"] for r in recs)
        hr = sum(r["hr"] for r in recs)
        bb = sum(r["bb"] for r in recs)
        hbp = sum(r["hbp"] for r in recs)
        so = sum(r["so"] for r in recs)
        sb = sum(r["sb"] for r in recs)
        sf = sum(r.get("sf", 0) for r in recs)
        g = sum(r["g"] for r in recs)
        if ab <= 0 or pa <= 0:
            continue
        tb = h + d2 + 2 * d3 + 3 * hr
        avg = h / ab
        obp_d = ab + bb + hbp + sf
        obp = (h + bb + hbp) / obp_d if obp_d > 0 else 0.0
        slg = tb / ab
        ops = obp + slg
        isop = slg - avg
        bb_rate = bb / pa
        k_rate = so / pa
        sb_per_g = sb / max(1, g)
        if pa >= 50:
            all_ops.append(ops)
            all_avg.append(avg)
        pool.append({
            "id": pid,
            "name": recs_sorted[0]["name"],
            "team": recs_sorted[0]["team"],
            "pa": pa,
            "avg": avg,
            "ops": ops,
            "vec": [avg, isop, bb_rate, k_rate, sb_per_g],
        })

    prior_ops = statistics.median(all_ops) if all_ops else 0.85
    prior_avg = statistics.median(all_avg) if all_avg else 0.31

    expected = {}
    for p in pool:
        if p["pa"] < 15:
            continue
        w = p["pa"] / (p["pa"] + 50.0)
        expected[p["id"]] = {
            "ops": round(w * p["ops"] + (1.0 - w) * prior_ops, 3),
            "avg": round(w * p["avg"] + (1.0 - w) * prior_avg, 3),
        }

    qual = [p for p in pool if p["pa"] >= 80]
    z_vecs = z_standardize([p["vec"] for p in qual])
    similar = {}
    for i, p in enumerate(qual):
        sims = []
        vi = z_vecs[i]
        for j, q in enumerate(qual):
            if i == j:
                continue
            sim = cosine_sim(vi, z_vecs[j])
            sims.append((sim, q))
        sims.sort(key=lambda x: x[0], reverse=True)
        similar[p["id"]] = [
            {
                "id": q["id"],
                "name": q["name"],
                "team": q["team"],
                "similarity": max(50, min(99, round((sim + 1.0) * 50.0))),
            }
            for sim, q in sims[:3]
        ]

    conv = {
        "pairCount": len(ops_ratios),
        "opsRatioBukwonOverYeongseo": round(statistics.median(ops_ratios), 3) if ops_ratios else 0.92,
        "avgDiffBukwonMinusYeongseo": round(statistics.median(avg_diffs), 3) if avg_diffs else -0.02,
    }
    return conv, expected, similar


def compute_pitcher_insights(pitcher_seasons: list[dict]):
    by_player: dict[str, list[dict]] = {}
    for r in pitcher_seasons:
        by_player.setdefault(resolve_player_id(r["player_id"]), []).append(r)

    era_ratios: list[float] = []
    for recs in by_player.values():
        bw = [r for r in recs if league_family(r.get("league_name", ""), r.get("league_group_code")) == "북원"]
        ys = [r for r in recs if league_family(r.get("league_name", ""), r.get("league_group_code")) == "영서"]
        bw_outs = sum(r["outs"] for r in bw)
        ys_outs = sum(r["outs"] for r in ys)
        if bw_outs < 45 or ys_outs < 45:
            continue
        bw_era = (sum(r["er"] for r in bw) * 21.0) / bw_outs
        ys_era = (sum(r["er"] for r in ys) * 21.0) / ys_outs
        if ys_era >= 1.5 and bw_era >= 1.0:
            era_ratios.append(bw_era / ys_era)

    pool = []
    all_era = []
    for pid, recs in by_player.items():
        recs_sorted = sorted(recs, key=lambda x: (-x["season"], -x.get("g", 0), -x.get("pa", x.get("outs", 0))))
        outs = sum(r["outs"] for r in recs)
        if outs <= 0:
            continue
        er = sum(r["er"] for r in recs)
        h = sum(r["h"] for r in recs)
        hr = sum(r["hr"] for r in recs)
        bb = sum(r["bb"] for r in recs)
        so = sum(r["so"] for r in recs)
        ip = outs / 3.0
        era7 = (er * 7.0) / ip
        whip = (h + bb) / ip
        k9 = (so * 9.0) / ip
        bb9 = (bb * 9.0) / ip
        hr9 = (hr * 9.0) / ip
        if outs >= 60:
            all_era.append(era7)
        pool.append({
            "id": pid,
            "name": recs_sorted[0]["name"],
            "team": recs_sorted[0]["team"],
            "outs": outs,
            "era7": era7,
            "vec": [k9, bb9, whip, hr9, era7],
        })

    prior_era = statistics.median(all_era) if all_era else 6.8
    expected = {}
    for p in pool:
        if p["outs"] < 21:
            continue
        w = p["outs"] / (p["outs"] + 75.0)
        expected[p["id"]] = {
            "era7": round(w * p["era7"] + (1.0 - w) * prior_era, 2),
        }

    qual = [p for p in pool if p["outs"] >= 120]
    z_vecs = z_standardize([p["vec"] for p in qual])
    similar = {}
    for i, p in enumerate(qual):
        sims = []
        vi = z_vecs[i]
        for j, q in enumerate(qual):
            if i == j:
                continue
            sim = cosine_sim(vi, z_vecs[j])
            sims.append((sim, q))
        sims.sort(key=lambda x: x[0], reverse=True)
        similar[p["id"]] = [
            {
                "id": q["id"],
                "name": q["name"],
                "team": q["team"],
                "similarity": max(50, min(99, round((sim + 1.0) * 50.0))),
            }
            for sim, q in sims[:3]
        ]

    conv = {
        "pairCount": len(era_ratios),
        "eraRatioBukwonOverYeongseo": round(statistics.median(era_ratios), 3) if era_ratios else 1.1,
    }
    return conv, expected, similar


def main() -> int:
    batters = json.loads((PUBLIC_DIR / "batter_seasons.json").read_text(encoding="utf-8"))
    pitchers = json.loads((PUBLIC_DIR / "pitcher_seasons.json").read_text(encoding="utf-8"))

    b_conv, b_exp, b_sim = compute_batter_insights(batters)
    p_conv, p_exp, p_sim = compute_pitcher_insights(pitchers)

    out = {
        "divisionConversion": {
            "batter": b_conv,
            "pitcher": p_conv,
        },
        "batterExpected": b_exp,
        "pitcherExpected": p_exp,
        "batterSimilar": b_sim,
        "pitcherSimilar": p_sim,
    }
    out_path = PUBLIC_DIR / "ml_insights.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_kb = out_path.stat().st_size / 1024
    print(f"Wrote {out_path} ({size_kb:.1f} KB)")
    print("Batter conv:", b_conv, "expected:", len(b_exp), "similar:", len(b_sim))
    print("Pitcher conv:", p_conv, "expected:", len(p_exp), "similar:", len(p_sim))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
