#!/usr/bin/env python3
"""2027 시즌 우승 확률 · 예상 순위 사전 시뮬레이터 빌드.

`2026` 시즌 참가 팀(북원 17 · 영서 15)을 기준으로 2027 시즌을 **고정 시드 몬테카를로
10,000회** 시뮬레이션해 리그별 우승 확률·PO 진출 확률·예상 승패를 산출한다.
(`2027` 참가 팀·리그 편성은 아직 확정 전이라는 전제의 "사전 시뮬레이션")

전력 레이팅
  rating = 0.60 × Elo + 0.40 × 최근 3시즌 환산 Elo
  · Elo            : public/data/math/game_ml_insights.json `teamPower` 의 club_id Elo(2008~2026 전체)
  · 최근 3시즌 환산 Elo: 2026/2025/2024 정규시즌 득실점 피타고리안(지수 1.83)을 가중(0.55/0.30/0.15) 평균한
                       기대 승률 p 를 1500 + 400·log10(p/(1−p)) 로 Elo 스케일 변환

시뮬레이션 규칙
  · 정규시즌: 리그 내 단일 라운드 로빈(팀당 16경기 / 영서 14경기)
  · 경기 승률: p = 1 / (1 + 10^((R_상대 − R_우리) / 400)), 무승부 없음
  · 순위 동률: 전력 레이팅 상위 팀 우선
  · 플레이오프(2026 협회 포맷, 상위 7팀):
      R1 5위 vs 6위, 4위 vs 7위 → R2 (2위 vs 5·6 승자, 3위 vs 4·7 승자)
      → 준결승 → 결승 (1위는 결승 직행)
  · 고정 시드(SEED = 2027)로 항상 같은 결과. 2010 시즌·몰수경기 제외.

Inputs
  data/out/games/schedule_games.json                (2008~2026 정규시즌 일정·스코어)
  public/data/math/game_ml_insights.json            (teamPower Elo · clubToTeam)
  public/data/games/team_lineage.json               (구단 개명 계보 — 표시명)
  public/data/games/clubs.json                      (구단 최신 표기)

Output
  public/data/games/sim_2027.json

Usage
  python3 scripts/build_season_sim_2027.py
  python3 scripts/build_season_sim_2027.py --quiet
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import DATA, OUT_GAMES, is_excluded_season, is_forfeit_game  # noqa: E402

OUT_PATH = DATA / "games" / "sim_2027.json"
ML_INSIGHTS_PATH = DATA / "math" / "game_ml_insights.json"
LINEAGE_PATH = DATA / "games" / "team_lineage.json"

KST = timezone(timedelta(hours=9))

TARGET_SEASON = 2027
BASE_SEASON = 2026
RELEVANT_SEASON_WEIGHTS: dict[int, float] = {2026: 0.55, 2025: 0.30, 2024: 0.15}

ELO_WEIGHT = 0.60
RECENT_WEIGHT = 0.40
PYTHAGOREAN_EXPONENT = 1.83
ELO_SCALE = 400.0
ELO_NEUTRAL = 1500.0

SIMULATIONS = 10_000
SEED = 2027
PO_TEAMS = 7

LEAGUES: list[dict[str, str]] = [
    {"id": "bukwon", "name": "북원리그", "division": "2부", "leagueNorm": "북원"},
    {"id": "yeongseo", "name": "영서리그", "division": "3부", "leagueNorm": "영서"},
]


def _read_json(path: Path) -> Any:
    with path.open(encoding="utf-8") as fp:
        return json.load(fp)


def _club_id(value: Any) -> str:
    raw = str(value if value is not None else "").strip()
    if raw.startswith("C:"):
        raw = raw[2:].strip()
    return "" if raw in ("", "0") else raw


def load_schedule_games() -> list[dict[str, Any]]:
    return _read_json(OUT_GAMES / "schedule_games.json")


def collect_base_season_teams(
    schedule: list[dict[str, Any]],
) -> dict[str, dict[str, dict[str, Any]]]:
    """2026 정규시즌(몰수 제외) 참가 팀을 리그별로 모은다 → {leagueNorm: {club_id: {...}}}."""
    out: dict[str, dict[str, dict[str, Any]]] = {lg["leagueNorm"]: {} for lg in LEAGUES}
    for g in schedule:
        try:
            yr = int(g.get("season"))
        except (TypeError, ValueError):
            continue
        if yr != BASE_SEASON or is_forfeit_game(g):
            continue
        lg = g.get("league_norm")
        if lg not in out:
            continue
        for side in ("1", "2"):
            cid = _club_id(g.get(f"team{side}_club_id"))
            name = (g.get(f"team{side}_name") or "").strip()
            if not cid or not name:
                continue
            out[lg].setdefault(cid, {"clubId": cid, "team": name})
    # 같은 club_id 가 한 리그 안에 서로 다른 이름으로 나오면 마지막(최신) 이름 유지
    return out


def build_power_ratings(
    schedule: list[dict[str, Any]],
    teams_by_league: dict[str, dict[str, dict[str, Any]]],
    ml_insights: dict[str, Any],
) -> dict[str, list[dict[str, Any]]]:
    """리그별 2027 사전 전력 레이팅(Elo + 최근 3시즌 피타고리안)."""
    team_power = ml_insights.get("teamPower") or {}
    elo_by_club: dict[str, dict[str, Any]] = {}
    for team_name, entry in team_power.items():
        if not isinstance(entry, dict):
            continue
        cid = _club_id(entry.get("club"))
        if cid and cid not in elo_by_club:
            elo_by_club[cid] = {"elo": float(entry.get("elo") or ELO_NEUTRAL), "team": team_name}

    # (club_id, season) → [RS, RA, G] — 정규시즌(몰수 제외)만
    season_runs: dict[str, dict[int, list[int]]] = defaultdict(lambda: defaultdict(lambda: [0, 0, 0]))
    for g in schedule:
        try:
            yr = int(g.get("season"))
        except (TypeError, ValueError):
            continue
        if yr not in RELEVANT_SEASON_WEIGHTS or is_excluded_season(yr) or is_forfeit_game(g):
            continue
        s1, s2 = g.get("team1_score"), g.get("team2_score")
        if s1 is None or s2 is None:
            continue
        for side, other in (("1", "2"), ("2", "1")):
            cid = _club_id(g.get(f"team{side}_club_id"))
            if not cid:
                continue
            slot = season_runs[cid][yr]
            slot[0] += int(g.get(f"team{side}_score") or 0)
            slot[1] += int(g.get(f"team{other}_score") or 0)
            slot[2] += 1

    def pythagorean(rs: int, ra: int) -> float:
        if rs + ra <= 0:
            return 0.5
        a = rs**PYTHAGOREAN_EXPONENT
        b = ra**PYTHAGOREAN_EXPONENT
        return a / (a + b) if a + b > 0 else 0.5

    def pythagorean_to_elo(p: float) -> float:
        p = min(0.98, max(0.02, p))
        return ELO_NEUTRAL + ELO_SCALE * math.log10(p / (1.0 - p))

    out: dict[str, list[dict[str, Any]]] = {}
    for league in LEAGUES:
        lg_norm = league["leagueNorm"]
        rows: list[dict[str, Any]] = []
        for cid, info in teams_by_league[lg_norm].items():
            elo_entry = elo_by_club.get(cid)
            elo = elo_entry["elo"] if elo_entry else ELO_NEUTRAL
            num = 0.0
            den = 0.0
            parts: list[dict[str, Any]] = []
            for yr in (2026, 2025, 2024):
                stat = season_runs.get(cid, {}).get(yr)
                if not stat or stat[2] < 5:
                    continue
                p = pythagorean(stat[0], stat[1])
                w = RELEVANT_SEASON_WEIGHTS[yr]
                num += p * w
                den += w
                parts.append({"season": str(yr), "pyth": round(p, 4), "g": stat[2]})
            recent_pyth = (num / den) if den > 0 else 0.5
            recent_elo = pythagorean_to_elo(recent_pyth)
            rating = ELO_WEIGHT * elo + RECENT_WEIGHT * recent_elo
            rows.append(
                {
                    "clubId": cid,
                    "team": info["team"],
                    "rating": round(rating, 1),
                    "elo": round(elo, 1),
                    "recent3Elo": round(recent_elo, 1),
                    "pyth3": round(recent_pyth, 3),
                    "pythParts": parts,
                }
            )
        rows.sort(key=lambda r: (-r["rating"], r["team"]))
        for i, row in enumerate(rows, start=1):
            row["powerRank"] = i
        out[league["id"]] = rows
    return out


def simulate_league(ratings: list[dict[str, Any]], seed: int, n_sim: int) -> dict[str, Any]:
    """단일 라운드 로빈 + 7팀 플레이오프 몬테카를로 시뮬레이션."""
    n = len(ratings)
    rng = random.Random(seed)
    strength = [r["rating"] for r in ratings]
    games_per_team = n - 1

    # 쌍별 승률 행렬(p[i][j] = i 가 j 를 이길 확률) — 시뮬레이션 동안 고정
    pmat = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i != j:
                pmat[i][j] = 1.0 / (1.0 + 10.0 ** ((strength[j] - strength[i]) / ELO_SCALE))

    pairs: list[tuple[int, int]] = [(i, j) for i in range(n) for j in range(i + 1, n)]

    total_w = [0] * n
    po_hits = [0] * n
    champ_hits = [0] * n

    def play(i: int, j: int) -> int:
        # i 가 이기면 i, 아니면 j
        return i if rng.random() < pmat[i][j] else j

    for _ in range(n_sim):
        wins = [0] * n
        for i, j in pairs:
            winner = play(i, j)
            wins[winner] += 1
        # 순위: 승수 내림차순 → 전력 레이팅 내림차순(동률 tiebreak)
        order = sorted(range(n), key=lambda k: (-wins[k], -strength[k], k))
        for k in range(n):
            total_w[k] += wins[k]
        top7 = order[:PO_TEAMS]
        for k in top7:
            po_hits[k] += 1
        seed1, seed2, seed3, seed4, seed5, seed6, seed7 = top7
        # R1: 5위 vs 6위, 4위 vs 7위
        r1a = play(seed5, seed6)
        r1b = play(seed4, seed7)
        # R2: 2위 vs (5·6 승자), 3위 vs (4·7 승자)
        r2a = play(seed2, r1a)
        r2b = play(seed3, r1b)
        # 준결승 → 결승(1위 직행)
        sf = play(r2a, r2b)
        champ = play(seed1, sf)
        champ_hits[champ] += 1

    out_rows: list[dict[str, Any]] = []
    for i, r in enumerate(ratings):
        exp_w = total_w[i] / n_sim
        exp_l = games_per_team - exp_w
        out_rows.append(
            {
                "clubId": r["clubId"],
                "team": r["team"],
                "powerRank": r["powerRank"],
                "rating": r["rating"],
                "elo": r["elo"],
                "recent3Elo": r["recent3Elo"],
                "pyth3": r["pyth3"],
                "pythParts": r["pythParts"],
                "expW": round(exp_w, 1),
                "expL": round(exp_l, 1),
                "expWinPct": round(exp_w / games_per_team, 3) if games_per_team > 0 else 0.0,
                "poProb": round(po_hits[i] / n_sim * 100.0, 1),
                "champProb": round(champ_hits[i] / n_sim * 100.0, 1),
            }
        )
    # 표 순서: 우승 확률 내림차순 → PO 확률 → 전력 레이팅
    out_rows.sort(key=lambda r: (-r["champProb"], -r["poProb"], -r["rating"]))
    return {
        "gamesPerTeam": games_per_team,
        "playoffTeams": PO_TEAMS,
        "teams": out_rows,
    }


def build(quiet: bool = False) -> dict[str, Any]:
    schedule = load_schedule_games()
    ml_insights = _read_json(ML_INSIGHTS_PATH)
    teams_by_league = collect_base_season_teams(schedule)
    ratings = build_power_ratings(schedule, teams_by_league, ml_insights)

    leagues_out: dict[str, Any] = {}
    for league in LEAGUES:
        lid = league["id"]
        rows = ratings[lid]
        sim = simulate_league(rows, SEED, SIMULATIONS)
        leagues_out[lid] = {
            "id": lid,
            "name": league["name"],
            "division": league["division"],
            "teams": len(rows),
            "gamesPerTeam": sim["gamesPerTeam"],
            "playoffTeams": sim["playoffTeams"],
            "teamList": sim["teams"],
        }
        if not quiet:
            print(f"\n[{league['name']} · {league['division']}] 2026 참가 {len(rows)}팀 · 팀당 {sim['gamesPerTeam']}경기")
            print(f"  {'#':>2} {'팀':<20}{'파워':>7} {'Elo':>7} {'우승%':>7} {'PO%':>7} {'예상W-L':>9} {'승률':>7}")
            for rank, t in enumerate(sim["teams"], start=1):
                print(
                    f"  {rank:>2} {t['team']:<20}{t['rating']:>7.1f} {t['elo']:>7.1f} "
                    f"{t['champProb']:>6.1f}% {t['poProb']:>6.1f}% "
                    f"{t['expW']:>4.1f}-{t['expL']:<4.1f} {t['expWinPct']:>6.3f}"
                )

    now = datetime.now(KST).isoformat(timespec="seconds")
    payload = {
        "meta": {
            "version": 1,
            "generatedAt": now,
            "generatedBy": "scripts/build_season_sim_2027.py",
            "title": "2027 우승 확률 · 예상 순위 시뮬레이터",
            "targetSeason": TARGET_SEASON,
            "baseSeason": BASE_SEASON,
            "basisLabel": "2026 참가 팀 기준 사전 시뮬레이션",
            "note": "2027 참가 팀·리그 편성 확정 전 사전 예측입니다. 2026 시즌 참가 팀(북원 17 · 영서 15)을 기준으로 계산했습니다.",
            "simulations": SIMULATIONS,
            "seed": SEED,
            "excludedSeasons": [2010],
            "forfeitExcluded": True,
            "model": {
                "ratingFormula": "0.60 × Elo + 0.40 × 최근 3시즌 환산 Elo",
                "eloWeight": ELO_WEIGHT,
                "recentWeight": RECENT_WEIGHT,
                "recentSeasonWeights": {str(k): v for k, v in RELEVANT_SEASON_WEIGHTS.items()},
                "pythagoreanExponent": PYTHAGOREAN_EXPONENT,
                "eloScale": ELO_SCALE,
                "regularSeason": "리그 내 단일 라운드 로빈 (팀당 N−1경기)",
                "winProbability": "1 / (1 + 10^((상대 레이팅 − 우리 레이팅)/400))",
                "tieBreak": "동률 시 전력 레이팅 상위 팀 우선 (무승부 없음)",
                "playoffFormat": "상위 7팀 — R1 5위 vs 6위 · 4위 vs 7위 → R2 2위 vs 5·6 승자 · 3위 vs 4·7 승자 → 준결승 → 결승(1위 직행)",
                "playoffFormatSource": "2026 원주시야구소프트볼협회 포스트시즌 대진",
            },
            "sources": [
                "data/out/games/schedule_games.json (2008~2026 정규시즌, 2010·몰수 제외)",
                "public/data/math/game_ml_insights.json (teamPower Elo)",
                "public/data/games/team_lineage.json · clubs.json",
            ],
        },
        "leagues": leagues_out,
    }
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Build public/data/games/sim_2027.json")
    parser.add_argument("--out", default=str(OUT_PATH))
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()

    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = ROOT / out_path

    payload = build(quiet=args.quiet)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    out_path.write_text(text, encoding="utf-8")
    print(f"wrote {out_path.relative_to(ROOT)} ({len(text.encode('utf-8')) / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
