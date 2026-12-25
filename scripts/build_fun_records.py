#!/usr/bin/env python3
"""WONJU.GG '재미 기록' 빌더 — 원주 스코리가미 (public/data/games/scorigami.json).

무엇을 만드나
- 2008~2026 정규리그(북원 2부 · 영서 3부) 전체 경기의 스코어 조합(W-L) 지도를 만든다.
  · W = 승팀 점수, L = 패팀 점수 (W >= L, 무승부는 W == L)
  · 제외: 2010 시즌(공식 기록 없음) · 몰수/기권 경기(is_forfeit_candidate)
          · 북원/영서 외 리그(2011 토요리그 등)
- 산출물 구조
  meta       : totalGames / uniqueScores / maxScore / seasonRange / updatedAt / excludedNote (+ byLeague)
  scores     : "W-L" -> { w, l, count, byLeague{bukwon,yeongseo}, first, last, leagueFirst, leagueLast }
  highlights : { mostCommon(TOP5), highestScoring, biggestBlowout, latestUnique }

실행: python3 scripts/build_fun_records.py
"""

from __future__ import annotations

import gzip
import json
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from core.loader import (
    DATA,
    EXCLUDED_SEASONS,
    ROOT,
    is_forfeit_game,
)

OUT_PATH = DATA / "games" / "scorigami.json"

SEASON_START = 2008
SEASON_END = 2026
#: WONJU.GG 가 다루는 정규리그 (2부 북원 / 3부 영서)
INCLUDED_LEAGUES = ("북원", "영서")
LEAGUE_KEY = {"북원": "bukwon", "영서": "yeongseo"}
KST = timezone(timedelta(hours=9))


def _season_years() -> list[int]:
    return [y for y in range(SEASON_START, SEASON_END + 1) if y not in EXCLUDED_SEASONS]


def load_regular_games() -> tuple[list[dict[str, Any]], dict[str, int]]:
    """정규리그 경기(몰수·2010·비(非)북원/영서 제외)를 모은다.

    반환: (경기 목록, 제외 사유별 건수)
    """
    games: list[dict[str, Any]] = []
    skipped = {"excludedSeason": 0, "forfeit": 0, "otherLeague": 0, "missingScore": 0}
    for year in range(SEASON_START, SEASON_END + 1):
        if year in EXCLUDED_SEASONS:
            raw = _read_raw_season(year)
            skipped["excludedSeason"] += len(raw)
            continue
        raw = _read_raw_season(year)
        for g in raw:
            if is_forfeit_game(g):
                skipped["forfeit"] += 1
                continue
            if str(g.get("league_norm") or "").strip() not in INCLUDED_LEAGUES:
                skipped["otherLeague"] += 1
                continue
            hs, as_ = g.get("home_score"), g.get("away_score")
            if not isinstance(hs, (int, float)) or not isinstance(as_, (int, float)):
                skipped["missingScore"] += 1
                continue
            games.append(g)
    return games, skipped


_RAW_CACHE: dict[int, list[dict[str, Any]]] = {}


def _read_raw_season(year: int) -> list[dict[str, Any]]:
    """연도별 박스스코어 경기 원본(data/out/games/games_{연도}.json) — 제외 건수 집계용."""
    if year not in _RAW_CACHE:
        path = ROOT / "data" / "out" / "games" / f"games_{year}.json"
        if path.exists():
            with path.open(encoding="utf-8") as fp:
                rows = json.load(fp)
            _RAW_CACHE[year] = rows if isinstance(rows, list) else []
        else:
            _RAW_CACHE[year] = []
    return _RAW_CACHE[year]


def split_score(game: dict[str, Any]) -> tuple[int, int]:
    """(승팀 점수, 패팀 점수) — 무승부는 같다."""
    hs = int(game["home_score"])
    as_ = int(game["away_score"])
    return (hs, as_) if hs >= as_ else (as_, hs)


def game_brief(game: dict[str, Any]) -> dict[str, Any]:
    """최초·최근 경기 카드에 쓰는 최소 경기 요약 (score = 홈:원정)."""
    hs = int(game["home_score"])
    as_ = int(game["away_score"])
    return {
        "date": str(game.get("game_date") or ""),
        "season": int(game.get("season") or 0),
        "league": str(game.get("league_norm") or ""),
        "home": str(game.get("home_name") or ""),
        "away": str(game.get("away_name") or ""),
        "score": f"{hs}:{as_}",
    }


def league_brief_tuple(game: dict[str, Any]) -> list[Any]:
    """리그별 최초·최근 경기 — 리그·점수 기록은 이미 밖에서 알므로 [날짜, 시즌, 홈, 원정, 홈:원정] 로 줄인다."""
    hs = int(game["home_score"])
    as_ = int(game["away_score"])
    return [
        str(game.get("game_date") or ""),
        int(game.get("season") or 0),
        str(game.get("home_name") or ""),
        str(game.get("away_name") or ""),
        f"{hs}:{as_}",
    ]


def _chrono_key(game: dict[str, Any]) -> tuple[str, int]:
    return (str(game.get("game_date") or ""), int(game.get("game_idx") or 0))


def build_scorigami() -> dict[str, Any]:
    games, skipped = load_regular_games()
    games.sort(key=_chrono_key)

    buckets: dict[tuple[int, int], list[dict[str, Any]]] = defaultdict(list)
    for g in games:
        buckets[split_score(g)].append(g)

    scores: dict[str, dict[str, Any]] = {}
    league_totals = {"bukwon": 0, "yeongseo": 0}
    for (w, l) in sorted(buckets.keys(), key=lambda k: (-k[0], k[1])):
        rows = buckets[(w, l)]  # 이미 시간순
        by_league = {"bukwon": 0, "yeongseo": 0}
        league_first: dict[str, list[Any]] = {}
        league_last: dict[str, list[Any]] = {}
        for g in rows:
            lk = LEAGUE_KEY.get(str(g.get("league_norm") or ""))
            if not lk:
                continue
            by_league[lk] += 1
            league_totals[lk] += 1
            league_first.setdefault(lk, league_brief_tuple(g))
            league_last[lk] = league_brief_tuple(g)
        first_brief = game_brief(rows[0])
        last_brief = game_brief(rows[-1])
        # 전체 first/last 와 같은 리그·경기는 생략한다 — 프론트는 없으면 first/last 로 되돌아간다 (gzip 절약)
        def _only_diff(extents: dict[str, list[Any]], overall: dict[str, Any]) -> dict[str, list[Any]]:
            same = [overall["date"], overall["season"], overall["home"], overall["away"], overall["score"]]
            return {lk: tup for lk, tup in extents.items() if tup != same}

        scores[f"{w}-{l}"] = {
            "w": w,
            "l": l,
            "count": len(rows),
            "byLeague": by_league,
            "first": first_brief,
            "last": last_brief,
            "leagueFirst": _only_diff(league_first, first_brief),
            "leagueLast": _only_diff(league_last, last_brief),
        }

    # ── 하이라이트 (전체 기준) ────────────────────────────────────────────
    most_common_keys = sorted(
        scores.keys(),
        key=lambda k: (-scores[k]["count"], -scores[k]["w"], scores[k]["l"]),
    )[:5]
    most_common = [
        {
            "key": k,
            "w": scores[k]["w"],
            "l": scores[k]["l"],
            "count": scores[k]["count"],
            "byLeague": scores[k]["byLeague"],
        }
        for k in most_common_keys
    ]

    def _top_game(metric) -> dict[str, Any]:
        best = max(games, key=lambda g: (metric(g), _chrono_key(g)))
        w, l = split_score(best)
        return {
            "key": f"{w}-{l}",
            "w": w,
            "l": l,
            "total": w + l,
            "margin": w - l,
            **game_brief(best),
        }

    highest_scoring = _top_game(lambda g: int(g["home_score"]) + int(g["away_score"]))
    biggest_blowout = _top_game(lambda g: abs(int(g["home_score"]) - int(g["away_score"])))

    # 가장 최근에 '처음이자 유일하게' 나온 스코어 = count 1 중 마지막 경기가 가장 늦은 것
    unique_keys = [k for k, v in scores.items() if v["count"] == 1]
    latest_unique_key = max(unique_keys, key=lambda k: _chrono_key(buckets[(scores[k]["w"], scores[k]["l"])][-1])) \
        if unique_keys else None
    latest_unique: dict[str, Any] | None = None
    if latest_unique_key:
        v = scores[latest_unique_key]
        latest_unique = {
            "key": latest_unique_key,
            "w": v["w"],
            "l": v["l"],
            "count": 1,
            **v["last"],
        }

    max_w = max(v["w"] for v in scores.values())
    max_l = max(v["l"] for v in scores.values())
    seasons_played = sorted({int(g["season"]) for g in games})
    meta = {
        "title": "원주 스코리가미",
        "description": "2008~2026 정규리그(북원 2부 · 영서 3부) 승-패 스코어 조합 지도 — 승팀 점수 >= 패팀 점수, 무승부 포함",
        "totalGames": len(games),
        "uniqueScores": len(scores),
        "maxScore": max_w,
        "maxLosingScore": max_l,
        "seasonRange": f"{seasons_played[0]}~{seasons_played[-1]}" if seasons_played else f"{SEASON_START}~{SEASON_END}",
        "seasons": seasons_played,
        "byLeague": league_totals,
        "excludedNote": "2010 시즌(공식 기록 없음) · 몰수/기권 경기(is_forfeit_candidate) · 2011 토요리그 등 북원/영서 외 리그 제외",
        "skipped": skipped,
        "updatedAt": datetime.now(KST).replace(microsecond=0).isoformat(),
        "generatedBy": "scripts/build_fun_records.py",
    }
    return {
        "meta": meta,
        "scores": scores,
        "highlights": {
            "mostCommon": most_common,
            "highestScoring": highest_scoring,
            "biggestBlowout": biggest_blowout,
            "latestUnique": latest_unique,
        },
    }


def main() -> int:
    data = build_scorigami()
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    OUT_PATH.write_text(raw, encoding="utf-8")
    gz = gzip.compress(raw.encode("utf-8"), compresslevel=9)
    meta = data["meta"]
    print("✅ 원주 스코리가미 생성 완료 →", OUT_PATH.relative_to(ROOT))
    print(f"  · 정규리그 경기: {meta['totalGames']:,}경기 (북원 {meta['byLeague']['bukwon']:,} · 영서 {meta['byLeague']['yeongseo']:,})")
    print(f"  · 등장한 스코어: {meta['uniqueScores']}종 · 최고 승팀 점수: {meta['maxScore']} · 최고 패팀 점수: {meta['maxLosingScore']}")
    print(f"  · 파일 크기: {len(raw.encode('utf-8')):,} bytes · gzip {len(gz):,} bytes")
    mc = data["highlights"]["mostCommon"]
    print("  · 가장 흔한 스코어 TOP 5:", ", ".join(f"{m['w']}-{m['l']}({m['count']}회)" for m in mc))
    hs = data["highlights"]["highestScoring"]
    print(f"  · 최다 득점: {hs['w']}-{hs['l']} ({hs['total']}점 합작, {hs['date']} {hs['home']} {hs['score']} {hs['away']})")
    bb = data["highlights"]["biggestBlowout"]
    print(f"  · 최대 점수차: {bb['w']}-{bb['l']} (+{bb['margin']}점, {bb['date']} {bb['home']} {bb['score']} {bb['away']})")
    lu = data["highlights"]["latestUnique"]
    if lu:
        print(f"  · 최근 유일 스코어: {lu['w']}-{lu['l']} ({lu['date']} {lu['home']} {lu['score']} {lu['away']})")
    print(f"  · 제외: {meta['skipped']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
