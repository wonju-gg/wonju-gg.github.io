#!/usr/bin/env python3
"""C1 몰수경기(is_forfeit_candidate) 일괄 보정 스크립트.

`parse_boxscore_html.py` 의 규칙(0:7/7:0 승자 1~7회 각 1점·패자 0점, 양 팀 타격 0행,
'몰수/기권' 문구, 0이닝 무타격)과 동일한 판정을 이미 파싱된
`data/out/games/games_*.json` 에 적용한다. (원문 HTML 이 일부 연도만 보관 중이라
전체 재파싱 대신 플래그만 보정)

Usage:
    python3 scripts/patch_forfeit_flags.py [--check]
"""
from __future__ import annotations

import glob
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_GAMES = ROOT / "data" / "out" / "games"


def compact_write(path: Path, payload) -> None:
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def _winner_scores_one_each_inning(away_inn, home_inn, away_r, home_r) -> bool:
    """0:7/7:0 — 승자가 1~7회 각 1점, 패자가 7이닝 0점이면 몰수 패턴."""
    if (away_r, home_r) not in ((0, 7), (7, 0)):
        return False
    if not away_inn or not home_inn:
        return False
    win_inn = home_inn if home_r == 7 else away_inn
    lose_inn = away_inn if home_r == 7 else home_inn
    w7 = [int(x or 0) for x in win_inn[:7]]
    l7 = [int(x or 0) for x in lose_inn[:7]]
    if len(w7) < 7:  # 7이닝 데이터가 없으면 판정하지 않음
        return False
    return w7 == [1] * 7 and sum(l7) == 0


def compute_flags() -> tuple[dict[int, bool], dict[int, str]]:
    bat_rows: Counter[int] = Counter()
    for fp in sorted(OUT_GAMES.glob("game_bat_*.json")):
        for r in json.loads(fp.read_text(encoding="utf-8")):
            bat_rows[int(r.get("game_idx") or 0)] += 1

    flags: dict[int, bool] = {}
    reasons: dict[int, str] = {}
    for fp in sorted(OUT_GAMES.glob("games_*.json")):
        for g in json.loads(fp.read_text(encoding="utf-8")):
            gid = int(g["game_idx"])
            if g.get("is_forfeit_candidate"):
                flags[gid] = True
                reasons[gid] = "existing"
                continue
            if _winner_scores_one_each_inning(
                g.get("away_inn"), g.get("home_inn"), g.get("away_score"), g.get("home_score")
            ):
                flags[gid] = True
                reasons[gid] = "score_0_7_pattern"
                continue
            if bat_rows.get(gid, 0) == 0:
                flags[gid] = True
                reasons[gid] = "zero_bat_rows"
    return flags, reasons


def main() -> int:
    check = "--check" in sys.argv
    flags, reasons = compute_flags()
    print("candidate forfeits:", sum(1 for v in flags.values() if v), dict(Counter(reasons.values())))

    before = 0
    changed = 0
    for fp in sorted(OUT_GAMES.glob("games_*.json")):
        games = json.loads(fp.read_text(encoding="utf-8"))
        for g in games:
            gid = int(g["game_idx"])
            if g.get("is_forfeit_candidate"):
                before += 1
            want = bool(flags.get(gid))
            if bool(g.get("is_forfeit_candidate")) != want:
                changed += 1
                if not check:
                    g["is_forfeit_candidate"] = want
        if not check and changed:
            compact_write(fp, games)
    print(f"before true={before}, changed={changed}")

    # season breakdown
    by_season = Counter()
    for fp in sorted(OUT_GAMES.glob("games_*.json")):
        for g in json.loads(fp.read_text(encoding="utf-8")):
            if g.get("is_forfeit_candidate"):
                by_season[g["season"]] += 1
    print("by season:", dict(sorted(by_season.items())))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
