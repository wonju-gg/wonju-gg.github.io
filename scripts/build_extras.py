#!/usr/bin/env python3
"""C3 구단 개명 계보(team_lineage) · 포스트시즌 요약 · 선수 투타 traits 맵 빌드.

Outputs:
  - public/data/games/team_lineage.json
      28개 개명 구단(club_id)의 이름 이력 + 우승/준우승 횟수(playoff_champions 기준,
      2021 영서 needs_check 는 '미확정'으로 그대로 보류)
  - public/data/playoff_summary.json
      playoff_champions 요약 + playoff_boxscores 기반 통산 포스트시즌 타격·투구 리더
  - public/data/games/player_traits_map.json
      3,317명 라커룸 투타 유형(우투우타 등) + 소속팀 수(경량 조회용)
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
PUB = ROOT / "public" / "data"
GAMES = PUB / "games"


def dump(path: Path, payload: Any, compact: bool = True) -> None:
    if compact:
        path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    else:
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# 1) team_lineage
# ---------------------------------------------------------------------------
def build_team_lineage() -> None:
    clubs = json.loads((GAMES / "clubs.json").read_text(encoding="utf-8"))
    bs = json.loads((PUB / "batter_seasons.json").read_text(encoding="utf-8"))
    ps = json.loads((PUB / "pitcher_seasons.json").read_text(encoding="utf-8"))
    try:
        champs = json.loads((PUB / "playoff_champions.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        champs = {}

    # club_id -> season -> name
    name_by_season: dict[str, dict[str, str]] = defaultdict(dict)
    for r in bs:
        cid = str(r.get("club_id") or "")
        nm = (r.get("team") or "").strip()
        if cid and nm and r.get("season") is not None:
            name_by_season[cid][str(r["season"])] = nm
    for r in ps:
        cid = str(r.get("club_id") or "")
        nm = (r.get("team") or "").strip()
        if cid and nm and r.get("season") is not None:
            name_by_season[cid].setdefault(str(r["season"]), nm)

    champ_by_club: dict[str, list[dict[str, Any]]] = defaultdict(list)
    runner_by_club: dict[str, list[dict[str, Any]]] = defaultdict(list)
    pending: list[dict[str, Any]] = []
    for s in champs.get("summary") or []:
        if s.get("final_confidence") == "needs_check" or not s.get("champion_club_id"):
            pending.append({
                "season": s.get("season"),
                "league_label": s.get("league_label"),
                "final_score": s.get("final_score"),
                "status": "미확정(무승부 · 협회 미표기 보류)",
            })
            continue
        champ_by_club[str(s["champion_club_id"])].append({
            "season": s["season"], "league": s.get("league_norm"), "label": s.get("league_label")
        })
        if s.get("runner_up_club_id"):
            runner_by_club[str(s["runner_up_club_id"])].append({
                "season": s["season"], "league": s.get("league_norm"), "label": s.get("league_label")
            })

    lineages: list[dict[str, Any]] = []
    for cid, by_season in name_by_season.items():
        names = sorted({nm for nm in by_season.values() if nm})
        if len(names) <= 1 and cid not in champ_by_club and cid not in runner_by_club:
            continue
        seasons = sorted(by_season.keys())
        # name runs in season order
        runs: list[dict[str, Any]] = []
        for yr in seasons:
            nm = by_season[yr]
            if runs and runs[-1]["name"] == nm:
                runs[-1]["last"] = yr
            else:
                runs.append({"name": nm, "first": yr, "last": yr})
        latest_club = clubs.get(cid) or {}
        latest_name = latest_club.get("latest_name") or (runs[-1]["name"] if runs else cid)
        lineages.append({
            "club_id": cid,
            "name": latest_name,
            "names": [r["name"] for r in runs],
            "runs": runs,
            "firstSeason": seasons[0] if seasons else None,
            "lastSeason": seasons[-1] if seasons else None,
            "championships": sorted(champ_by_club.get(cid, []), key=lambda x: x["season"]),
            "runnerUps": sorted(runner_by_club.get(cid, []), key=lambda x: x["season"]),
            "champCount": len(champ_by_club.get(cid, [])),
            "runnerUpCount": len(runner_by_club.get(cid, [])),
            "renamed": len(names) > 1,
        })
    lineages.sort(key=lambda x: (-x["champCount"], -x["runnerUpCount"], x["name"]))
    payload = {
        "meta": {
            "description": "club_id 기준 구단 개명 계보 · 우승/준우승(playoff_champions)",
            "clubs": len(lineages),
            "renamed": sum(1 for x in lineages if x["renamed"]),
            "pending": pending,
            "note": "2021 영서리그 결승(원주다저스 5:5 명성S)은 협회 미표기로 '미확정' 보류 유지",
        },
        "clubs": lineages,
    }
    dump(GAMES / "team_lineage.json", payload)
    print(f"team_lineage: {len(lineages)} clubs ({payload['meta']['renamed']} renamed), pending={len(pending)}")


# ---------------------------------------------------------------------------
# 2) playoff_summary
# ---------------------------------------------------------------------------
def build_playoff_summary() -> None:
    champs = json.loads((PUB / "playoff_champions.json").read_text(encoding="utf-8"))
    box = json.loads((PUB / "playoff_boxscores.json").read_text(encoding="utf-8"))
    summary = champs.get("summary") or []
    games = box.get("games") or []
    bat = box.get("batting") or []
    pit = box.get("pitching") or []

    # 통산 포스트시즌 타격 합계 (player_id 기준)
    b_acc: dict[str, dict[str, Any]] = {}
    for r in bat:
        pid = r.get("player_id")
        if not pid:
            continue
        d = b_acc.setdefault(pid, {"id": pid, "n": r.get("name") or "", "g": set(), "pa": 0, "ab": 0, "h": 0, "d2": 0, "d3": 0, "hr": 0, "rbi": 0, "r": 0, "bb": 0, "hbp": 0, "so": 0, "sb": 0, "sf": 0})
        d["g"].add(r.get("game_idx"))
        for k in ("pa", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "sf"):
            d[k] += int(r.get(k) or 0)
        if r.get("name"):
            d["n"] = r["name"]
    b_rows = []
    for d in b_acc.values():
        g = len(d.pop("g"))
        pa = d["pa"]
        if pa < 10:
            continue
        ab = d["ab"]
        obp_den = ab + d["bb"] + d["hbp"] + d["sf"]
        obp = (d["h"] + d["bb"] + d["hbp"]) / obp_den if obp_den > 0 else 0.0
        slg = (d["h"] + d["d2"] + 2 * d["d3"] + 3 * d["hr"]) / ab if ab > 0 else 0.0
        d.update({"g": g, "avg": round(d["h"] / ab, 3) if ab > 0 else 0.0, "obp": round(obp, 3), "slg": round(slg, 3), "ops": round(obp + slg, 3)})
        b_rows.append(d)
    b_top_hr = sorted(b_rows, key=lambda x: (-x["hr"], -x["rbi"], -x["pa"]))[:10]
    b_top_ops = sorted([x for x in b_rows if x["pa"] >= 30], key=lambda x: -x["ops"])[:10]

    p_acc: dict[str, dict[str, Any]] = {}
    for r in pit:
        nm = r.get("name") or ""
        pid = r.get("player_id") or f"N:{nm}"
        if not pid:
            continue
        d = p_acc.setdefault(pid, {"id": pid, "n": nm, "g": set(), "outs": 0, "er": 0, "r": 0, "h": 0, "hr": 0, "bb": 0, "hbp": 0, "so": 0, "w": 0, "l": 0, "sv": 0})
        d["g"].add(r.get("game_idx"))
        for k in ("outs", "er", "r", "h", "hr", "bb", "hbp", "so"):
            d[k] += int(r.get(k) or 0)
        res = r.get("result")
        if res == "승":
            d["w"] += 1
        elif res == "패":
            d["l"] += 1
        elif res == "세":
            d["sv"] += 1
        if nm:
            d["n"] = nm
    p_rows = []
    for d in p_acc.values():
        g = len(d.pop("g"))
        outs = d["outs"]
        if outs < 12:
            continue
        d.update({
            "g": g,
            "ip": round(outs / 3, 1),
            "era7": round(d["er"] * 21 / outs, 2) if outs > 0 else None,
            "whip": round((d["h"] + d["bb"]) * 3 / outs, 2) if outs > 0 else None,
            "k7": round(d["so"] * 21 / outs, 2) if outs > 0 else None,
        })
        p_rows.append(d)
    p_top_so = sorted(p_rows, key=lambda x: (-x["so"], -x["outs"]))[:10]
    p_top_era = sorted([x for x in p_rows if x["outs"] >= 30], key=lambda x: (x["era7"] if x["era7"] is not None else 99))[:10]

    payload = {
        "meta": {
            "description": "포스트시즌(가을야구) 통산 요약 — 정규리그 공식 기록과 분리. 2011~2026 192경기(2011 토요리그 포함).",
            "games": len(games),
            "champSeasons": len(summary),
            "needsCheck": [
                {"season": s.get("season"), "league_label": s.get("league_label"), "final_score": s.get("final_score")}
                for s in summary if s.get("final_confidence") == "needs_check"
            ],
        },
        "champions": summary,
        "battingTopHr": b_top_hr,
        "battingTopOps": b_top_ops,
        "pitchingTopSo": p_top_so,
        "pitchingTopEra": p_top_era,
    }
    dump(PUB / "playoff_summary.json", payload)
    print(f"playoff_summary: champions={len(summary)}, bat={len(b_rows)}, pit={len(p_rows)}")


# ---------------------------------------------------------------------------
# 3) player_traits_map (경량 투타 배지)
# ---------------------------------------------------------------------------
def build_player_traits_map() -> None:
    src = PUB / "player_traits.json"
    if not src.exists():
        print("player_traits.json 없음 — skip")
        return
    traits = json.loads(src.read_text(encoding="utf-8"))
    out: dict[str, Any] = {}
    for r in traits:
        pid = r.get("player_id")
        if not pid:
            continue
        clubs = r.get("clubs") or []
        out[pid] = {
            "hand": r.get("hand_raw"),
            "t": r.get("throws"),
            "b": r.get("bats"),
            "c": len({str(c.get("club_id")) for c in clubs if c.get("club_id")}),
            "n": r.get("name") or "",
        }
    dump(GAMES / "player_traits_map.json", {"meta": {"count": len(out)}, "players": out})
    print(f"player_traits_map: {len(out)} players")


if __name__ == "__main__":
    build_team_lineage()
    build_playoff_summary()
    build_player_traits_map()
