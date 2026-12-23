#!/usr/bin/env python3
"""WONJU.GG 공개 데이터 무결성 자동 검증 (외부 패키지 불필요).

CI(`.github/workflows/deploy.yml`)에서 `npm run build` 전에 실행하며,
아래 항목을 깨치면(exit 1) 배포를 멈춘다.

1. 골든글러브·칭호 배지·라인업 수비·2026 Wrapped JSON 파싱 및 핵심 키 존재
2. 제외 시즌(2010)이 공식 시즌/배지/골든글러브/라인업 수비 데이터에 혼입되지 않았는지
3. 모든 배지 표시 이름이 8자 이하인지
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
GAMES = DATA / "games"

GG_POSITIONS = ("P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH")
MAX_BADGE_LABEL_LEN = 8
EXCLUDED_SEASON = "2010"

errors: list[str] = []
checked: list[str] = []


def fail(message: str) -> None:
    errors.append(message)


def load_json(path: Path, label: str):
    if not path.exists():
        fail(f"[{label}] 파일이 없습니다: {path.relative_to(ROOT)}")
        return None
    try:
        with path.open(encoding="utf-8") as fp:
            return json.load(fp)
    except Exception as exc:  # noqa: BLE001 - JSONDecodeError 등 전부 검증 실패로 처리
        fail(f"[{label}] JSON 파싱 실패: {exc}")
        return None


# ---------------------------------------------------------------------------
# 1) 골든글러브 (gold_glove.json)
# ---------------------------------------------------------------------------
def check_gold_glove() -> None:
    label = "gold_glove.json"
    data = load_json(GAMES / "gold_glove.json", label)
    if not isinstance(data, dict):
        if data is not None:
            fail(f"[{label}] 최상위가 객체가 아닙니다")
        return

    meta = data.get("meta")
    leagues = data.get("leagues")
    if not isinstance(meta, dict):
        fail(f"[{label}] meta 객체가 없습니다")
        meta = {}
    if not isinstance(leagues, dict):
        fail(f"[{label}] leagues 객체가 없습니다")
        leagues = {}

    seasons = meta.get("seasons")
    if not isinstance(seasons, list) or not seasons:
        fail(f"[{label}] meta.seasons 가 비어 있습니다")
        seasons = []
    season_strs = {str(s) for s in seasons}
    if EXCLUDED_SEASON in season_strs:
        fail(f"[{label}] meta.seasons 에 제외 시즌 {EXCLUDED_SEASON} 이 포함되어 있습니다")

    positions = meta.get("positions")
    if not isinstance(positions, list) or not positions:
        fail(f"[{label}] meta.positions 가 비어 있습니다")
    else:
        missing = [p for p in GG_POSITIONS if p not in positions]
        if missing:
            fail(f"[{label}] meta.positions 에 누락된 포지션이 있습니다: {missing}")

    rules = meta.get("rules")
    if not isinstance(rules, dict) or not rules.get("revision"):
        fail(f"[{label}] meta.rules.revision 이 없습니다")
    else:
        excluded = rules.get("excludedSeasons")
        if not isinstance(excluded, list) or int(EXCLUDED_SEASON) not in excluded:
            fail(f"[{label}] meta.rules.excludedSeasons 에 {EXCLUDED_SEASON} 이 없습니다")

    weights = meta.get("weights")
    if not isinstance(weights, dict) or not weights:
        fail(f"[{label}] meta.weights 가 비어 있습니다")

    for league_id in ("bukwon", "yeongseo"):
        league = leagues.get(league_id)
        if not isinstance(league, dict):
            fail(f"[{label}] leagues.{league_id} 리그 객체가 없습니다")
            continue
        if not league.get("name"):
            fail(f"[{label}] leagues.{league_id}.name 이 없습니다")
        league_seasons = league.get("seasons")
        if not isinstance(league_seasons, dict) or not league_seasons:
            fail(f"[{label}] leagues.{league_id}.seasons 가 비어 있습니다")
            continue
        for year, season in league_seasons.items():
            if str(year) == EXCLUDED_SEASON:
                fail(f"[{label}] leagues.{league_id}.seasons 에 제외 시즌 {EXCLUDED_SEASON} 이 있습니다")
            if not isinstance(season, dict):
                fail(f"[{label}] {league_id}/{year} 시즌 데이터가 객체가 아닙니다")
                continue
            pos_map = season.get("pos")
            if not isinstance(pos_map, dict) or not pos_map:
                fail(f"[{label}] {league_id}/{year} pos 데이터가 비어 있습니다")
                continue
            for pos, cands in pos_map.items():
                if pos not in GG_POSITIONS:
                    fail(f"[{label}] {league_id}/{year} 알 수 없는 포지션: {pos}")
                if not isinstance(cands, list):
                    fail(f"[{label}] {league_id}/{year}/{pos} 후보 목록이 배열이 아닙니다")
                    continue
                if len(cands) > 3:
                    fail(f"[{label}] {league_id}/{year}/{pos} 후보가 3명을 초과합니다 ({len(cands)}명)")
                scores = []
                for idx, cand in enumerate(cands):
                    if not isinstance(cand, dict):
                        fail(f"[{label}] {league_id}/{year}/{pos}[{idx}] 후보가 객체가 아닙니다")
                        continue
                    for key in ("id", "n", "t", "gg"):
                        if key not in cand:
                            fail(f"[{label}] {league_id}/{year}/{pos}[{idx}] 필수 키 '{key}' 누락")
                    if isinstance(cand.get("gg"), (int, float)):
                        scores.append(float(cand["gg"]))
                    else:
                        fail(f"[{label}] {league_id}/{year}/{pos}[{idx}] gg 점수가 숫자가 아닙니다")
                if len(scores) >= 2 and any(scores[i] < scores[i + 1] for i in range(len(scores) - 1)):
                    fail(f"[{label}] {league_id}/{year}/{pos} 후보가 GG-Score 내림차순이 아닙니다: {scores}")

    if not errors:
        checked.append(f"{label}: 시즌 {len(season_strs)}개 · 리그 {len(leagues)}개")


# ---------------------------------------------------------------------------
# 2) 칭호·업적 배지 (player_badges.json)
# ---------------------------------------------------------------------------
def check_player_badges() -> None:
    label = "player_badges.json"
    data = load_json(GAMES / "player_badges.json", label)
    if not isinstance(data, dict):
        if data is not None:
            fail(f"[{label}] 최상위가 객체가 아닙니다")
        return

    meta = data.get("meta")
    players = data.get("players")
    if not isinstance(meta, dict):
        fail(f"[{label}] meta 객체가 없습니다")
        meta = {}
    if not isinstance(players, dict) or not players:
        fail(f"[{label}] players 객체가 비어 있습니다")
        players = {}

    catalog = meta.get("catalog")
    if not isinstance(catalog, list) or not catalog:
        fail(f"[{label}] meta.catalog 가 비어 있습니다")
        catalog = []

    excluded = meta.get("excludedSeasons")
    if not isinstance(excluded, list) or int(EXCLUDED_SEASON) not in excluded:
        fail(f"[{label}] meta.excludedSeasons 에 {EXCLUDED_SEASON} 이 없습니다")

    total_players = meta.get("totalPlayers")
    if not isinstance(total_players, int) or total_players <= 0:
        fail(f"[{label}] meta.totalPlayers 가 올바른 양수가 아닙니다: {total_players!r}")

    valid_ids: set[str] = set()
    for entry in catalog:
        if not isinstance(entry, dict):
            fail(f"[{label}] catalog 항목이 객체가 아닙니다")
            continue
        badge_id = entry.get("id")
        if not badge_id or badge_id in valid_ids:
            fail(f"[{label}] catalog badge id 가 없거나 중복입니다: {badge_id!r}")
            continue
        valid_ids.add(badge_id)
        for key in ("label", "emoji", "tier", "cat", "desc", "vt"):
            if not entry.get(key):
                fail(f"[{label}] 배지 '{badge_id}' 필수 키 '{key}' 누락")
        name = str(entry.get("label", ""))
        if not name:
            fail(f"[{label}] 배지 '{badge_id}' 표시 이름이 비어 있습니다")
        elif len(name) > MAX_BADGE_LABEL_LEN:
            fail(
                f"[{label}] 배지 '{badge_id}' 표시 이름이 {MAX_BADGE_LABEL_LEN}자를 초과합니다: "
                f"'{name}' ({len(name)}자)"
            )
        if EXCLUDED_SEASON in json.dumps(entry, ensure_ascii=False):
            fail(f"[{label}] 배지 '{badge_id}' 정의에 제외 시즌 {EXCLUDED_SEASON} 이 언급됩니다")
        if entry.get("tier") not in ("legend", "rare", "common"):
            fail(f"[{label}] 배지 '{badge_id}' tier 값이 올바르지 않습니다: {entry.get('tier')!r}")

    for player_id, pairs in players.items():
        if not isinstance(pairs, list) or not pairs:
            fail(f"[{label}] players[{player_id}] 배지 목록이 비어 있거나 배열이 아닙니다")
            continue
        for pair in pairs:
            if not isinstance(pair, list) or len(pair) < 2:
                fail(f"[{label}] players[{player_id}] 배지 항목 형식이 잘못되었습니다: {pair!r}")
                continue
            badge_id, value = pair[0], pair[1]
            if badge_id not in valid_ids:
                fail(f"[{label}] players[{player_id}] 가 catalog 에 없는 배지 '{badge_id}' 를 참조합니다")
            if EXCLUDED_SEASON in str(value):
                fail(f"[{label}] players[{player_id}] 배지 '{badge_id}' 값에 제외 시즌 {EXCLUDED_SEASON} 이 있습니다")

    if not any(e.startswith(f"[{label}]") for e in errors):
        checked.append(f"{label}: 배지 {len(valid_ids)}종 · 선수 {len(players)}명")


# ---------------------------------------------------------------------------
# 3) 라인업 수비 (lineup_defense.json)
# ---------------------------------------------------------------------------
def check_lineup_defense() -> None:
    label = "lineup_defense.json"
    data = load_json(GAMES / "lineup_defense.json", label)
    if not isinstance(data, dict):
        if data is not None:
            fail(f"[{label}] 최상위가 객체가 아닙니다")
        return

    for key in ("meta", "lgPos", "lgCh", "muCh", "teamMap", "clubs"):
        if key not in data:
            fail(f"[{label}] 최상위 키 '{key}' 누락")

    meta = data.get("meta")
    if isinstance(meta, dict):
        seasons = meta.get("seasons")
        if not isinstance(seasons, list) or not seasons:
            fail(f"[{label}] meta.seasons 가 비어 있습니다")
        elif EXCLUDED_SEASON in {str(s) for s in seasons}:
            fail(f"[{label}] meta.seasons 에 제외 시즌 {EXCLUDED_SEASON} 이 있습니다")
        positions = meta.get("positions")
        if not isinstance(positions, list) or not positions:
            fail(f"[{label}] meta.positions 가 비어 있습니다")
    else:
        fail(f"[{label}] meta 객체가 없습니다")

    clubs = data.get("clubs")
    if not isinstance(clubs, dict) or not clubs:
        fail(f"[{label}] clubs 가 비어 있습니다")

    if not any(e.startswith(f"[{label}]") for e in errors):
        checked.append(f"{label}: 클럽 {len(clubs)}개")


# ---------------------------------------------------------------------------
# 4) 2026 Wrapped (wrapped_2026.json)
# ---------------------------------------------------------------------------
def check_wrapped_2026() -> None:
    label = "wrapped_2026.json"
    data = load_json(GAMES / "wrapped_2026.json", label)
    if not isinstance(data, dict):
        if data is not None:
            fail(f"[{label}] 최상위가 객체가 아닙니다")
        return

    meta = data.get("meta")
    if not isinstance(meta, dict):
        fail(f"[{label}] meta 객체가 없습니다")
        meta = {}
    if str(meta.get("season")) != "2026":
        fail(f"[{label}] meta.season 이 2026 이 아닙니다: {meta.get('season')!r}")
    if not meta.get("generatedAt"):
        fail(f"[{label}] meta.generatedAt 이 없습니다")
    leagues = meta.get("leagues")
    if not isinstance(leagues, list) or not leagues:
        fail(f"[{label}] meta.leagues 가 비어 있습니다")

    for key in ("batters", "pitchers"):
        group = data.get(key)
        if not isinstance(group, dict) or not group:
            fail(f"[{label}] {key} 객체가 비어 있습니다")
            continue
        first_key = next(iter(group))
        if not isinstance(group[first_key], (dict, list)):
            fail(f"[{label}] {key}[{first_key}] 항목 형식이 올바르지 않습니다")

    if not any(e.startswith(f"[{label}]") for e in errors):
        checked.append(
            f"{label}: 타자 {len(data.get('batters', {}))}명 · 투수 {len(data.get('pitchers', {}))}명"
        )


# ---------------------------------------------------------------------------
# 5) 공식 시즌 번들에 제외 시즌(2010) 혼입 여부
# ---------------------------------------------------------------------------
def check_official_seasons() -> None:
    bundle_files = [
        ("web/seasons_recent.json", DATA / "web" / "seasons_recent.json"),
        ("web/seasons_archive.json", DATA / "web" / "seasons_archive.json"),
    ]
    for label, path in bundle_files:
        data = load_json(path, label)
        if not isinstance(data, dict):
            if data is not None:
                fail(f"[{label}] 최상위가 객체가 아닙니다")
            continue
        for key in ("b", "p"):
            rows = data.get(key)
            if not isinstance(rows, list) or not rows:
                fail(f"[{label}] '{key}' 레코드 배열이 비어 있습니다")
                continue
            leaked = [r for r in rows if isinstance(r, dict) and str(r.get("season")) == EXCLUDED_SEASON]
            if leaked:
                fail(f"[{label}] '{key}' 레코드에 제외 시즌 {EXCLUDED_SEASON} 이 {len(leaked)}건 있습니다")
        if "cutoffYear" in data and not isinstance(data.get("cutoffYear"), (int, float)):
            fail(f"[{label}] cutoffYear 가 숫자가 아닙니다")
        if not any(e.startswith(f"[{label}]") for e in errors):
            checked.append(f"{label}: 타자 {len(data.get('b', []))}행 · 투수 {len(data.get('p', []))}행")

    for label, path in [
        ("batter_seasons.json", DATA / "batter_seasons.json"),
        ("pitcher_seasons.json", DATA / "pitcher_seasons.json"),
    ]:
        if not path.exists():
            continue
        rows = load_json(path, label)
        if not isinstance(rows, list):
            if rows is not None:
                fail(f"[{label}] 최상위가 배열이 아닙니다")
            continue
        leaked = [r for r in rows if isinstance(r, dict) and str(r.get("season")) == EXCLUDED_SEASON]
        if leaked:
            fail(f"[{label}] 레코드에 제외 시즌 {EXCLUDED_SEASON} 이 {len(leaked)}건 있습니다")
        if not any(e.startswith(f"[{label}]") for e in errors):
            checked.append(f"{label}: {len(rows)}행")


def main() -> int:
    check_gold_glove()
    check_player_badges()
    check_lineup_defense()
    check_wrapped_2026()
    check_official_seasons()

    if errors:
        print(f"❌ 데이터 무결성 검증 실패 ({len(errors)}건)", file=sys.stderr)
        for item in errors:
            print(f"  - {item}", file=sys.stderr)
        return 1

    print("✅ 데이터 무결성 검증 통과")
    for item in checked:
        print(f"  · {item}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
