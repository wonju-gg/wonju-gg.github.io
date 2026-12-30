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
import os
import sys
import tempfile
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import is_excluded_season, is_forfeit_game  # noqa: E402

PUB = ROOT / "public" / "data"
GAMES = PUB / "games"


def dump(path: Path, payload: Any, compact: bool = True) -> None:
    text = (
        json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if compact
        else json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    )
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
PLAYOFF_LEAGUE_ORDER = ("북원", "영서", "토요")


def _playoff_league_family(g: dict[str, Any]) -> str:
    """포스트시즌 경기 → 리그 계열. 2014~2015 영서리그 클래식·챌린저부는 영서 계열로 묶는다."""
    norm = str(g.get("league_norm") or "")
    label = str(g.get("league_label") or "")
    cap = str(g.get("caption_league_label") or "")
    if "북원" in norm or "북원" in label:
        return "북원"
    if "영서" in norm or "영서" in label or "영서" in cap:
        return "영서"
    if "토요" in norm or "토요" in label:
        return "토요"
    return norm or "기타"


def _lg_list(lgs: set[str]) -> list[str]:
    known = [f for f in PLAYOFF_LEAGUE_ORDER if f in lgs]
    return known + sorted(f for f in lgs if f not in PLAYOFF_LEAGUE_ORDER)


def _lg_sort_key(lg: str) -> tuple[int, str]:
    return (PLAYOFF_LEAGUE_ORDER.index(lg) if lg in PLAYOFF_LEAGUE_ORDER else 99, lg)


def _playoff_rows(
    bat: list[dict[str, Any]],
    pit: list[dict[str, Any]],
    fam_by_game: dict[Any, str],
    keep: set[str] | None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """포스트시즌 통산 타격·투구 합계 (player_id 기준). keep=None 이면 전체 리그 합산.

    각 행에는 실제 출전 경기(game_idx) 기준 리그 목록 lg 와 리그별 내역 lgSplit 을 붙인다.
    """
    BAT_KEYS = ("pa", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "sf")
    PIT_KEYS = ("outs", "er", "r", "h", "hr", "bb", "hbp", "so")

    # 통산 포스트시즌 타격 합계 (player_id 기준)
    b_acc: dict[str, dict[str, Any]] = {}
    for r in bat:
        pid = r.get("player_id")
        if not pid:
            continue
        fam = fam_by_game.get(r.get("game_idx")) or "기타"
        if keep is not None and fam not in keep:
            continue
        d = b_acc.setdefault(pid, {"id": pid, "n": r.get("name") or "", "g": set(), "fams": {}})
        f = d["fams"].setdefault(fam, {"g": set(), **{k: 0 for k in BAT_KEYS}})
        d["g"].add(r.get("game_idx"))
        f["g"].add(r.get("game_idx"))
        for k in BAT_KEYS:
            f[k] += int(r.get(k) or 0)
        if r.get("name"):
            d["n"] = r["name"]
    b_rows = []
    for d in b_acc.values():
        g = len(d.pop("g"))
        fams = d.pop("fams")
        for k in BAT_KEYS:
            d[k] = sum(f[k] for f in fams.values())
        played = {fam: f for fam, f in fams.items() if f["pa"] > 0}
        d["lg"] = _lg_list(set(played))
        d["lgSplit"] = [
            {"lg": fam, "g": len(f["g"]), "pa": f["pa"], "hr": f["hr"], "h": f["h"], "rbi": f["rbi"]}
            for fam, f in sorted(played.items(), key=lambda kv: _lg_sort_key(kv[0]))
        ]
        pa = d["pa"]
        if pa < 10:
            continue
        ab = d["ab"]
        obp_den = ab + d["bb"] + d["hbp"] + d["sf"]
        obp = (d["h"] + d["bb"] + d["hbp"]) / obp_den if obp_den > 0 else 0.0
        slg = (d["h"] + d["d2"] + 2 * d["d3"] + 3 * d["hr"]) / ab if ab > 0 else 0.0
        d.update({"g": g, "avg": round(d["h"] / ab, 3) if ab > 0 else 0.0, "obp": round(obp, 3), "slg": round(slg, 3), "ops": round(obp + slg, 3)})
        b_rows.append(d)

    p_acc: dict[str, dict[str, Any]] = {}
    for r in pit:
        nm = r.get("name") or ""
        pid = r.get("player_id") or f"N:{nm}"
        if not pid:
            continue
        fam = fam_by_game.get(r.get("game_idx")) or "기타"
        if keep is not None and fam not in keep:
            continue
        d = p_acc.setdefault(pid, {"id": pid, "n": nm, "g": set(), "fams": {}})
        f = d["fams"].setdefault(fam, {"g": set(), "w": 0, "l": 0, "sv": 0, **{k: 0 for k in PIT_KEYS}})
        d["g"].add(r.get("game_idx"))
        f["g"].add(r.get("game_idx"))
        for k in PIT_KEYS:
            f[k] += int(r.get(k) or 0)
        res = r.get("result")
        if res == "승":
            f["w"] += 1
        elif res == "패":
            f["l"] += 1
        elif res == "세":
            f["sv"] += 1
        if nm:
            d["n"] = nm
    p_rows = []
    for d in p_acc.values():
        g = len(d.pop("g"))
        fams = d.pop("fams")
        for k in (*PIT_KEYS, "w", "l", "sv"):
            d[k] = sum(f[k] for f in fams.values())
        pitched = {fam: f for fam, f in fams.items() if f["outs"] > 0}
        d["lg"] = _lg_list(set(pitched))
        d["lgSplit"] = [
            {
                "lg": fam,
                "g": len(f["g"]),
                "so": f["so"],
                "w": f["w"],
                "outs": f["outs"],
                "ip": round(f["outs"] / 3, 1),
                "era7": round(f["er"] * 21 / f["outs"], 2) if f["outs"] > 0 else None,
            }
            for fam, f in sorted(pitched.items(), key=lambda kv: _lg_sort_key(kv[0]))
        ]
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
    return b_rows, p_rows


def _playoff_tops(b_rows: list[dict[str, Any]], p_rows: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """포스트시즌 통산 리더 TOP 10 — 타격 4종(안타·타점·OPS·홈런) · 투구 3종(탈삼진·다승·ERA).

    · 각 기준은 그 기준에 맞는 풀을 쓴다 (OPS = 30타석 이상 · ERA = 30아웃 이상).
    · 동률은 다음 키(출전·OPS·ERA·탈삼진·아웃카운트·id)로 안정 정렬해 실행마다 순위가 흔들리지 않게 한다.
    · jq 호환을 위해 player_id(id)까지 동률 키에 넣는다.
    """
    era_key = lambda x: (x["era7"] if x["era7"] is not None else 99.0, -x["outs"], x["id"])
    return {
        "battingTopHits": sorted(b_rows, key=lambda x: (-x["h"], -x["pa"], x["id"]))[:10],
        "battingTopRbi": sorted(b_rows, key=lambda x: (-x["rbi"], -x["hr"], -x["pa"], x["id"]))[:10],
        "battingTopOps": sorted([x for x in b_rows if x["pa"] >= 30], key=lambda x: (-x["ops"], -x["pa"], x["id"]))[:10],
        "battingTopHr": sorted(b_rows, key=lambda x: (-x["hr"], -x["rbi"], -x["pa"], x["id"]))[:10],
        "pitchingTopSo": sorted(p_rows, key=lambda x: (-x["so"], -x["outs"], x["id"]))[:10],
        "pitchingTopWins": sorted(p_rows, key=lambda x: (-x["w"], *era_key(x)))[:10],
        "pitchingTopEra": sorted([x for x in p_rows if x["outs"] >= 30], key=era_key)[:10],
    }


def build_playoff_summary() -> None:
    champs = json.loads((PUB / "playoff_champions.json").read_text(encoding="utf-8"))
    box = json.loads((PUB / "playoff_boxscores.json").read_text(encoding="utf-8"))
    summary = [s for s in (champs.get("summary") or []) if not is_excluded_season(s.get("season"))]
    raw_games = box.get("games") or []
    games = [g for g in raw_games if not is_excluded_season(g.get("season")) and not is_forfeit_game(g)]
    valid_gids = {g.get("game_idx") for g in games}
    bat = [r for r in (box.get("batting") or []) if r.get("game_idx") in valid_gids]
    pit = [r for r in (box.get("pitching") or []) if r.get("game_idx") in valid_gids]

    fam_by_game: dict[Any, str] = {g.get("game_idx"): _playoff_league_family(g) for g in games}
    league_games: dict[str, int] = defaultdict(int)
    for g in games:
        league_games[fam_by_game.get(g.get("game_idx")) or "기타"] += 1

    # 결승(우승·준우승) 행에도 실제 결승 경기의 리그 계열을 붙인다 (2015 클래식부/챌린저부 → 영서)
    champs_out: list[dict[str, Any]] = []
    for s in summary:
        row = dict(s)
        fam = fam_by_game.get(s.get("final_game_idx"))
        if not fam:
            lab = str(s.get("league_label") or s.get("league_norm") or "")
            fam = "북원" if "북원" in lab else "영서" if "영서" in lab else "토요" if "토요" in lab else (s.get("league_norm") or "기타")
        row["league_family"] = fam
        champs_out.append(row)

    b_rows, p_rows = _playoff_rows(bat, pit, fam_by_game, None)
    tops = _playoff_tops(b_rows, p_rows)

    by_league: dict[str, Any] = {}
    for fam in ("북원", "영서"):
        lb, lp = _playoff_rows(bat, pit, fam_by_game, {fam})
        by_league[fam] = {
            "games": league_games.get(fam, 0),
            "batters": len(lb),
            "pitchers": len(lp),
            **_playoff_tops(lb, lp),
        }

    po_years = sorted({int(g["season"]) for g in games if g.get("season") is not None})
    span_str = f"{po_years[0]}~{po_years[-1]}" if po_years else "2011~"
    payload = {
        "meta": {
            "description": f"포스트시즌(가을야구) 통산 요약 — 정규리그 공식 기록과 분리. {span_str} {len(games)}경기(2011 토요리그 포함).",
            "games": len(games),
            "champSeasons": len(summary),
            "leagueGames": {k: league_games.get(k, 0) for k in (*PLAYOFF_LEAGUE_ORDER, "기타") if league_games.get(k) or k != "기타"},
            "leagueNote": "리그 계열은 playoff_boxscores 게임의 league_norm 기준 — 북원 / 영서(2014~2015 영서리그 클래식·챌린저부 포함) / 토요(2011 토요리그). 각 선수의 lg는 실제 가을야구 출전 경기(game_idx)로 산출했습니다.",
            "needsCheck": [
                {"season": s.get("season"), "league_label": s.get("league_label"), "final_score": s.get("final_score")}
                for s in summary if s.get("final_confidence") == "needs_check"
            ],
        },
        "champions": champs_out,
        **tops,
        "byLeague": by_league,
    }
    dump(PUB / "playoff_summary.json", payload)
    print(f"playoff_summary: champions={len(summary)}, bat={len(b_rows)}, pit={len(p_rows)}, byLeague={ {k: v['games'] for k, v in by_league.items()} }")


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
