#!/usr/bin/env python3
"""공개 batter_seasons.json 으로 wRC+ 환산 상수(runsPerWoba)를 재산출한다.

- 입력: public/data/batter_seasons.json (공개 데이터만 사용, data/raw 원본 HTML 미사용)
- 방법: 팀-시즌 단위 득점/타석 을 가중출루율(wOBA)에 타석가중 선형회귀
- 출력: 기본은 결과만 출력. --write 를 주면 config/saber-rules.json 을 갱신한다.
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data" / "batter_seasons.json"
CONFIG = ROOT / "config" / "saber-rules.json"
MIN_TEAM_PA = 150


def woba_parts(record: dict, w: dict) -> tuple[float, int]:
    singles = record["h"] - record["d2"] - record["d3"] - record["hr"]
    ubb = record["bb"] - record.get("ibb", 0)
    numerator = (
        w["uBB"] * ubb
        + w["hbp"] * record["hbp"]
        + w["single"] * singles
        + w["double"] * record["d2"]
        + w["triple"] * record["d3"]
        + w["hr"] * record["hr"]
    )
    denominator = record["ab"] + ubb + record["sf"] + record["hbp"]
    return numerator, denominator


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="config/saber-rules.json 갱신")
    args = parser.parse_args()

    config = json.loads(CONFIG.read_text(encoding="utf-8"))
    weights = config["wobaWeights"]
    records = json.loads(DATA.read_text(encoding="utf-8"))

    teams: dict[tuple, dict[str, float]] = defaultdict(lambda: {"num": 0.0, "den": 0, "r": 0, "pa": 0})
    for record in records:
        key = (record["season"], record["league_name"], record["club_id"])
        num, den = woba_parts(record, weights)
        team = teams[key]
        team["num"] += num
        team["den"] += den
        team["r"] += record["r"]
        team["pa"] += record["pa"]

    points = [
        (t["num"] / t["den"], t["r"] / t["pa"], t["pa"])
        for t in teams.values()
        if t["den"] > 0 and t["pa"] >= MIN_TEAM_PA
    ]
    if len(points) < 100:
        raise SystemExit(f"팀-시즌 표본이 부족합니다: {len(points)}")

    total_pa = sum(p[2] for p in points)
    mean_x = sum(p[0] * p[2] for p in points) / total_pa
    mean_y = sum(p[1] * p[2] for p in points) / total_pa
    sxy = sum(p[2] * (p[0] - mean_x) * (p[1] - mean_y) for p in points)
    sxx = sum(p[2] * (p[0] - mean_x) ** 2 for p in points)
    slope = sxy / sxx
    ss_res = sum(p[2] * (p[1] - (mean_y + slope * (p[0] - mean_x))) ** 2 for p in points)
    ss_tot = sum(p[2] * (p[1] - mean_y) ** 2 for p in points)
    r2 = 1 - ss_res / ss_tot

    print(f"팀-시즌 {len(points)}건, runsPerWoba={slope:.3f}, R²={r2:.3f}")

    if args.write:
        config["runsPerWoba"] = round(slope, 3)
        config["calibration"]["teamSeasons"] = len(points)
        config["calibration"]["r2"] = round(r2, 3)
        CONFIG.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"갱신 완료: {CONFIG}")


if __name__ == "__main__":
    main()
