#!/usr/bin/env python3
"""WONJU.GG 공개 데이터 무결성 자동 검증 (외부 패키지 불필요).

CI(`.github/workflows/deploy.yml`)에서 `npm run build` 전에 실행하며,
아래 항목을 깨치면(exit 1) 배포를 멈춘다.

1. 골든글러브·칭호 배지·라인업 수비·2026 Wrapped JSON 파싱 및 핵심 키 존재
2. 2008~2026 연속 19시즌(2010 북원리그 포함) 공식 시즌 데이터·계약 정합성 확인
3. 모든 배지 표시 이름이 8자 이하인지
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from core.loader import EXCLUDED_SEASONS, is_excluded_season, is_forfeit_game

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = Path(__file__).resolve().parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
DATA = ROOT / "public" / "data"
GAMES = DATA / "games"

GG_POSITIONS = ("P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH")
MAX_BADGE_LABEL_LEN = 8
#: 제외 시즌 문자열 집합 — 2008~2026 19시즌 연속 공식 기록이 있어 현재 비어 있다.
EXCLUDED_YEAR_STRS = frozenset(str(s) for s in EXCLUDED_SEASONS)
#: 2010 시즌은 북원리그(일요리그) 공식 기록만 존재한다(영서리그 기록 없음).
RESTORED_SEASON = "2010"


def _player_years(prefix: str) -> dict[str, set[str]]:
    """박스스코어 `{prefix}_{연도}.json` 에서 {해석된 player_id: {연도…}} 를 만든다."""
    aliases: dict[str, str] = {}
    alias_path = ROOT / "config" / "player-aliases.json"
    if alias_path.exists():
        try:
            aliases = json.loads(alias_path.read_text(encoding="utf-8")).get("aliases", {}) or {}
        except Exception:  # noqa: BLE001
            aliases = {}
    out: dict[str, set[str]] = {}
    games_dir = ROOT / "data" / "out" / "games"
    for fp in sorted(games_dir.glob(f"{prefix}_*.json")):
        m = re.match(rf"{re.escape(prefix)}_(\d{{4}})\.json$", fp.name)
        if not m:
            continue
        yr = m.group(1)
        for r in json.loads(fp.read_text(encoding="utf-8")):
            pid = str(r.get("player_id") or "")
            pid = aliases.get(pid, pid)
            if pid:
                out.setdefault(pid, set()).add(yr)
    return out

errors: list[str] = []
checked: list[str] = []


def fail(message: str) -> None:
    errors.append(message)


def _mentions_excluded_season(value: str) -> bool:
    """문자열 값에 제외 시즌(EXCLUDED_SEASONS)이 숫자 경계로 등장하는지 — '12010' 같은 부분문자열 오탐 방지."""
    return any(
        re.search(rf"(?<!\d){re.escape(season)}(?!\d)", value) is not None
        for season in EXCLUDED_YEAR_STRS
    )


def _reject_non_finite(token: str):
    """NaN · Infinity · -Infinity 리터럴을 JSON 파싱 단계에서 원천 차단한다."""
    raise ValueError(f"비유한 숫자 리터럴({token})은 허용되지 않습니다")


def load_json(path: Path, label: str):
    if not path.exists():
        fail(f"[{label}] 파일이 없습니다: {path.relative_to(ROOT)}")
        return None
    try:
        with path.open(encoding="utf-8") as fp:
            return json.load(fp, parse_constant=_reject_non_finite)
    except Exception as exc:  # noqa: BLE001 - JSONDecodeError · 비유한 숫자 등 전부 검증 실패로 처리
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
    excluded_hits = sorted(season_strs & EXCLUDED_YEAR_STRS)
    if excluded_hits:
        fail(f"[{label}] meta.seasons 에 제외 시즌 {excluded_hits} 이 포함되어 있습니다")
    if RESTORED_SEASON not in season_strs:
        fail(f"[{label}] meta.seasons 에 2010 시즌이 없습니다 — 2008~2026 19시즌 연속이어야 합니다")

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
        if not isinstance(excluded, list) or RESTORED_SEASON in {str(x) for x in excluded}:
            fail(f"[{label}] meta.rules.excludedSeasons 에 2010 이 제외 시즌으로 남아 있습니다")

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
            if str(year) in EXCLUDED_YEAR_STRS:
                fail(f"[{label}] leagues.{league_id}.seasons 에 제외 시즌 {year} 이 있습니다")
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

    bukwon_seasons = (leagues.get("bukwon") or {}).get("seasons") or {}
    if RESTORED_SEASON not in bukwon_seasons:
        fail(f"[{label}] leagues.bukwon.seasons 에 2010 시즌(북원리그·일요리그)이 없습니다")
    yeongseo_seasons = (leagues.get("yeongseo") or {}).get("seasons") or {}
    if RESTORED_SEASON in yeongseo_seasons:
        fail(f"[{label}] leagues.yeongseo.seasons 에 2010 시즌이 있습니다 — 2010 영서리그 기록은 없습니다")

    if not any(e.startswith(f"[{label}]") for e in errors):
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
    if not isinstance(excluded, list) or RESTORED_SEASON in {str(x) for x in excluded}:
        fail(f"[{label}] meta.excludedSeasons 에 2010 이 제외 시즌으로 남아 있습니다")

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
        if _mentions_excluded_season(json.dumps(entry, ensure_ascii=False)):
            fail(f"[{label}] 배지 '{badge_id}' 정의에 제외 시즌이 언급됩니다")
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
            # 문자열 값 한정 · 숫자 경계 검사 — '12010' 같은 문자열 오탐은 피한다
            if isinstance(value, str) and _mentions_excluded_season(value):
                fail(f"[{label}] players[{player_id}] 배지 '{badge_id}' 값에 제외 시즌이 있습니다")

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
        elif {str(s) for s in seasons} & EXCLUDED_YEAR_STRS:
            fail(f"[{label}] meta.seasons 에 제외 시즌이 있습니다")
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
            leaked = [r for r in rows if isinstance(r, dict) and str(r.get("season")) in EXCLUDED_YEAR_STRS]
            if leaked:
                fail(f"[{label}] '{key}' 레코드에 제외 시즌이 {len(leaked)}건 있습니다")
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
        leaked = [r for r in rows if isinstance(r, dict) and str(r.get("season")) in EXCLUDED_YEAR_STRS]
        if leaked:
            fail(f"[{label}] 레코드에 제외 시즌이 {len(leaked)}건 있습니다")
        restored = [r for r in rows if isinstance(r, dict) and str(r.get("season")) == RESTORED_SEASON]
        if not restored:
            fail(f"[{label}] 2010 시즌 레코드가 없습니다 — 2008~2026 19시즌 연속이어야 합니다")
        if not any(e.startswith(f"[{label}]") for e in errors):
            checked.append(f"{label}: {len(rows)}행 (2010 {len(restored)}행 포함)")


# ---------------------------------------------------------------------------
# 6) 분할 데이터(연도별 시즌 번들 · 선수 디렉터리 · 타구 샤드) 정합성
# ---------------------------------------------------------------------------
def check_sharded_data() -> None:
    seasons_dir = DATA / "web" / "seasons"
    spray_dir = GAMES / "spray"
    al_path = ROOT / "config" / "player-aliases.json"
    aliases: dict[str, str] = {}
    if al_path.exists():
        try:
            aliases = json.loads(al_path.read_text(encoding="utf-8")).get("aliases", {}) or {}
        except Exception:  # noqa: BLE001
            aliases = {}

    # 6-1) 연도별 시즌 번들 + index.json
    index = load_json(seasons_dir / "index.json", "web/seasons/index.json")
    year_files: dict[int, dict] = {}
    expected_counts: dict[str, list[int]] = {}
    if not isinstance(index, dict):
        if index is not None:
            fail("[web/seasons/index.json] 최상위가 객체가 아닙니다")
    else:
        years = index.get("years")
        if not isinstance(years, list) or not years:
            fail("[web/seasons/index.json] years 가 비어 있습니다")
            years = []
        for key in ("cutoffYear", "latestYear"):
            if not isinstance(index.get(key), (int, float)):
                fail(f"[web/seasons/index.json] {key} 가 숫자가 아닙니다")
        if years and index.get("latestYear") != max(int(y) for y in years):
            fail("[web/seasons/index.json] latestYear 가 최신 연도와 다릅니다")
        if years:
            year_set = {int(y) for y in years}
            holes = [y for y in range(2008, max(year_set) + 1) if y not in year_set]
            if holes:
                fail(f"[web/seasons/index.json] 2008~{max(year_set)} 연속 시즌 중 빠진 시즌이 있습니다: {holes}")

        for y in years:
            if str(y) in EXCLUDED_YEAR_STRS:
                fail(f"[web/seasons/index.json] 제외 시즌 {y} 이 포함되어 있습니다")
            label = f"web/seasons/{y}.json"
            payload = load_json(seasons_dir / f"{y}.json", label)
            if not isinstance(payload, dict):
                if payload is not None:
                    fail(f"[{label}] 최상위가 객체가 아닙니다")
                continue
            rows_b = payload.get("b")
            rows_p = payload.get("p")
            if not isinstance(rows_b, list) or not isinstance(rows_p, list):
                fail(f"[{label}] b/p 레코드 배열이 없습니다")
                continue
            if not rows_b and not rows_p:
                fail(f"[{label}] 레코드가 비어 있습니다")
                continue
            for key, rows in (("b", rows_b), ("p", rows_p)):
                wrong = [r for r in rows if not isinstance(r, dict) or str(r.get("season")) != str(y)]
                if wrong:
                    fail(f"[{label}] '{key}' 레코드에 다른 시즌({len(wrong)}건)이 섞여 있습니다")
            year_files[int(y)] = payload
            expected_counts[str(y)] = [len(rows_b), len(rows_p)]

        declared = index.get("counts")
        if isinstance(declared, dict):
            for y_key, cnt in expected_counts.items():
                if declared.get(y_key) != cnt:
                    fail(
                        f"[web/seasons/index.json] counts[{y_key}]={declared.get(y_key)!r} 가 "
                        f"실제 {cnt} 와 다릅니다"
                    )
        else:
            fail("[web/seasons/index.json] counts 객체가 없습니다")

    # 원본 웹 번들(seasons_recent / seasons_archive)과의 연도별 행 수 일치 확인
    source_counts: dict[str, list[int]] = {}
    for label, path in (
        ("web/seasons_recent.json", DATA / "web" / "seasons_recent.json"),
        ("web/seasons_archive.json", DATA / "web" / "seasons_archive.json"),
    ):
        if not path.exists():
            continue
        bundle = load_json(path, label)
        if not isinstance(bundle, dict):
            continue
        for key in ("b", "p"):
            for r in bundle.get(key) or []:
                if not isinstance(r, dict):
                    continue
                yr = str(r.get("season"))
                bucket = source_counts.setdefault(yr, [0, 0])
                bucket[0 if key == "b" else 1] += 1
    if year_files and source_counts:
        for yr in sorted(set(expected_counts) | set(source_counts)):
            got = expected_counts.get(yr, [0, 0])
            want = source_counts.get(yr, [0, 0])
            if got != want:
                fail(f"[web/seasons/{yr}.json] 행 수 {got} 가 원본 웹 번들 {want} 와 다릅니다")

    # 6-2) 선수 디렉터리(players.json)
    players_doc = load_json(seasons_dir / "players.json", "web/seasons/players.json")
    if isinstance(players_doc, dict) and year_files:
        player_years = players_doc.get("playerYears")
        players_rows = players_doc.get("players")
        if not isinstance(player_years, dict) or not player_years:
            fail("[web/seasons/players.json] playerYears 가 비어 있습니다")
        if not isinstance(players_rows, list) or not players_rows:
            fail("[web/seasons/players.json] players 가 비어 있습니다")
        else:
            # 연도 파일에서 기대되는 (선수, 연도) 매핑을 직접 재계산해 비교
            expected_py: dict[str, dict[str, set[int]]] = {}
            expected_pairs: set[tuple[str, str]] = set()
            for yr, payload in year_files.items():
                for type_key, field in (("B", "b"), ("P", "p")):
                    for r in payload.get(field) or []:
                        pid_raw = r.get("player_id")
                        if not pid_raw:
                            continue
                        pid = aliases.get(str(pid_raw), str(pid_raw))
                        expected_py.setdefault(pid, {}).setdefault(type_key, set()).add(yr)
                        expected_pairs.add((type_key, pid))
            actual_py: dict[str, dict[str, set[int]]] = {}
            for pid, by_type in player_years.items():
                if not isinstance(by_type, dict):
                    fail(f"[web/seasons/players.json] playerYears[{pid}] 형식이 잘못되었습니다")
                    continue
                for type_key, ys in by_type.items():
                    if not isinstance(ys, list):
                        fail(f"[web/seasons/players.json] playerYears[{pid}].{type_key} 가 배열이 아닙니다")
                        continue
                    actual_py.setdefault(pid, {})[type_key] = {int(y) for y in ys}
            if actual_py != expected_py:
                fail("[web/seasons/players.json] playerYears 가 연도 파일과 일치하지 않습니다")
            row_pairs: set[tuple[str, str]] = set()
            for row in players_rows:
                if not isinstance(row, list) or len(row) < 6:
                    fail("[web/seasons/players.json] players 행 형식이 잘못되었습니다")
                    continue
                pid, _name, type_char, latest_year = row[0], row[1], row[2], row[3]
                type_key = "B" if type_char == "B" else "P" if type_char == "P" else None
                if type_key is None:
                    fail(f"[web/seasons/players.json] players[{pid}] type 이 올바르지 않습니다: {type_char!r}")
                    continue
                if latest_year not in expected_py.get(pid, {}).get(type_key, set()):
                    fail(f"[web/seasons/players.json] players[{pid}] latestYear {latest_year} 가 playerYears 와 다릅니다")
                row_pairs.add((type_key, str(pid)))
            missing_rows = expected_pairs - row_pairs
            if missing_rows:
                fail(f"[web/seasons/players.json] players 목록에 누락된 선수-유형 {len(missing_rows)}건")
            if not any(e.startswith("[web/seasons/players.json]") for e in errors):
                checked.append(
                    f"web/seasons: {len(year_files)}개 연도 · players {len(players_rows)}행 / "
                    f"playerYears {len(player_years)}명"
                )

    # 6-3) 타구 샤드(games/spray/*.json) — spray_summary.json 과 정확히 일치해야 한다
    spray_src = GAMES / "spray_summary.json"
    if spray_src.exists():
        source = load_json(spray_src, "games/spray_summary.json")
        if isinstance(source, dict):
            if not spray_dir.is_dir():
                fail("[games/spray] 샤드 폴더가 없습니다 — scripts/build_sharded_data.py 를 실행하세요")
            else:
                merged: dict[str, object] = {}
                shard_count = 0
                for fp in sorted(spray_dir.glob("*.json")):
                    shard_count += 1
                    label = f"games/spray/{fp.name}"
                    shard = load_json(fp, label)
                    if not isinstance(shard, dict):
                        if shard is not None:
                            fail(f"[{label}] 최상위가 객체가 아닙니다")
                        continue
                    prefix = fp.stem
                    bad_keys = [k for k in shard if str(k)[:2].lower() != prefix]
                    if bad_keys:
                        fail(f"[{label}] 샤드 접두사와 다른 선수 키 {len(bad_keys)}건")
                    for k, v in shard.items():
                        if k in merged:
                            fail(f"[{label}] 선수 키 중복: {k}")
                        merged[k] = v
                if merged != source:
                    missing = len(set(source) - set(merged))
                    extra = len(set(merged) - set(source))
                    changed = sum(1 for k in set(source) & set(merged) if source[k] != merged[k])
                    fail(
                        "[games/spray] 샤드 합계가 spray_summary.json 과 다릅니다 "
                        f"(누락 {missing}, 추가 {extra}, 내용 불일치 {changed})"
                    )
                elif not any(e.startswith("[games/spray") for e in errors):
                    checked.append(
                        f"games/spray: 샤드 {shard_count}개 · 선수 {len(source)}명 (spray_summary 일치)"
                    )


def check_player_split_shards(players: dict, meta: dict) -> None:
    """선수 스플릿 앞 2자 샤드(games/splits/) — index·샤드 합계가 player_splits.json 과 정확히 일치해야 한다."""
    label = "games/splits"
    splits_dir = GAMES / "splits"
    index = load_json(splits_dir / "index.json", f"{label}/index.json")
    if not isinstance(index, dict):
        if index is not None:
            fail(f"[{label}/index.json] 최상위가 객체가 아닙니다")
        return

    if index.get("meta") != meta:
        fail(f"[{label}/index.json] meta 가 player_splits.json 과 다릅니다")
    if index.get("playerCount") != len(players):
        fail(f"[{label}/index.json] playerCount={index.get('playerCount')!r} 가 실제 {len(players)}명과 다릅니다")
    if index.get("prefixLen") != 2:
        fail(f"[{label}/index.json] prefixLen 이 2 가 아닙니다: {index.get('prefixLen')!r}")

    def split_prefix(player_id: str) -> str:
        prefix = str(player_id)[:2].lower()
        return prefix if len(prefix) >= 2 else prefix.ljust(2, "_")

    expected: dict[str, int] = {}
    for pid in players:
        prefix = split_prefix(pid)
        expected[prefix] = expected.get(prefix, 0) + 1

    declared = index.get("shards") if isinstance(index.get("shards"), dict) else None
    if not isinstance(declared, dict) or not declared:
        fail(f"[{label}/index.json] shards 객체가 비어 있습니다")
        declared = {}
    if set(declared) != set(expected):
        missing_prefix = sorted(set(expected) - set(declared))
        extra_prefix = sorted(set(declared) - set(expected))
        fail(
            f"[{label}/index.json] shards 접두사가 선수 ID 와 다릅니다 "
            f"(누락 {len(missing_prefix)}: {missing_prefix[:4]}, 추가 {len(extra_prefix)}: {extra_prefix[:4]})"
        )
    bad_counts = [p for p in set(declared) & set(expected) if declared[p] != expected[p]]
    if bad_counts:
        fail(f"[{label}/index.json] shards 선수 수가 다른 접두사 {len(bad_counts)}개: {bad_counts[:5]}")

    present = {fp.stem: fp for fp in sorted(splits_dir.glob("*.json")) if fp.name != "index.json"}
    extra_files = sorted(set(present) - set(expected))
    missing_files = sorted(set(expected) - set(present))
    if extra_files:
        fail(f"[{label}] 기대하지 않는 샤드 파일 {len(extra_files)}개: {extra_files[:5]}")
    if missing_files:
        fail(f"[{label}] 빠진 샤드 파일 {len(missing_files)}개: {missing_files[:5]}")

    merged: dict[str, object] = {}
    dup_keys: list[str] = []
    for prefix in sorted(set(expected) & set(present)):
        shard = load_json(present[prefix], f"{label}/{prefix}.json")
        if not isinstance(shard, dict):
            if shard is not None:
                fail(f"[{label}/{prefix}.json] 최상위가 객체가 아닙니다")
            continue
        bad_keys = [k for k in shard if split_prefix(str(k)) != prefix]
        if bad_keys:
            fail(f"[{label}/{prefix}.json] 샤드 접두사와 다른 선수 키 {len(bad_keys)}건")
        for k, v in shard.items():
            if k in merged:
                dup_keys.append(str(k))
            merged[k] = v
    if dup_keys:
        fail(f"[{label}] 샤드 사이에 중복된 선수 키 {len(dup_keys)}건: {dup_keys[:5]}")
    if merged != players:
        missing = len(set(players) - set(merged))
        extra = len(set(merged) - set(players))
        changed = sum(1 for k in set(players) & set(merged) if players[k] != merged[k])
        fail(
            f"[{label}] 샤드 합계가 player_splits.json 과 다릅니다 "
            f"(누락 {missing}, 추가 {extra}, 내용 불일치 {changed})"
        )
    elif not any(e.startswith(f"[{label}") for e in errors):
        checked.append(
            f"games/splits: 샤드 {len(present)}개 · 선수 {len(merged)}명 (player_splits 일치)"
        )


def check_player_splits() -> None:
    """선수 스플릿 경량 JSON(games/player_splits.json) 존재·구조·표본 규칙 검증."""
    label = "games/player_splits.json"
    path = GAMES / "player_splits.json"
    if not path.exists():
        fail(f"[{label}] 파일이 없습니다 — scripts/build_player_splits.py 를 실행하세요")
        return
    data = load_json(path, label)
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
        return

    sr = meta.get("seasonRange")
    if not (isinstance(sr, list) and len(sr) == 2 and sr[0] == 2010 and isinstance(sr[1], int) and not isinstance(sr[1], bool) and sr[1] >= 2026):
        fail(f"[{label}] meta.seasonRange 가 [2010, 2026+] 가 아닙니다: {sr!r}")
    if RESTORED_SEASON in {str(x) for x in (meta.get("excludedSeasons") or [])}:
        fail(f"[{label}] meta.excludedSeasons 에 2010 이 제외 시즌으로 남아 있습니다")
    if meta.get("forfeitExcluded") is not True:
        fail(f"[{label}] meta.forfeitExcluded 가 true 가 아닙니다")
    scale = meta.get("rateScale")
    if not isinstance(scale, (int, float)) or scale <= 0:
        fail(f"[{label}] meta.rateScale 이 올바르지 않습니다")
        scale = 1000

    fields = meta.get("fields") or {}
    required_fields = (
        "vs",
        "batStadium",
        "pitStadium",
        "batTime",
        "pitTime",
        "batInning",
        "poBat",
        "poPit",
        "h2h",
        "h2hEntry",
    )
    missing_fields = [key for key in required_fields if not isinstance(fields.get(key), list) or not fields.get(key)]
    if missing_fields:
        fail(f"[{label}] meta.fields 누락: {missing_fields}")
        return

    thresholds = meta.get("thresholds") or {}
    if thresholds.get("h2hMinPa") != 6:
        fail(f"[{label}] thresholds.h2hMinPa 가 6 이 아닙니다")

    counts = meta.get("counts") or {}
    if counts.get("players") != len(players):
        fail(f"[{label}] meta.counts.players={counts.get('players')!r} 가 실제 {len(players)} 명과 다릅니다")
    verified = counts.get("verifiedTeamGames")
    if not isinstance(verified, int) or verified <= 0:
        fail(f"[{label}] meta.counts.verifiedTeamGames 가 올바르지 않습니다")
    elif counts.get("teamGames") and verified / counts["teamGames"] < 0.8:
        fail(f"[{label}] 상대 투수 확정 복원율이 80% 미만입니다 ({verified}/{counts['teamGames']})")
    elif counts.get("verifiedByBf") is not None and counts.get("verifiedByDpUnique") is not None:
        if counts.get("verifiedByBf", 0) + counts.get("verifiedByDpUnique", 0) != verified:
            fail(f"[{label}] verifiedByBf + verifiedByDpUnique 가 verifiedTeamGames 와 다릅니다")

    rate_keys = {"AVG", "OBP", "SLG", "OPS"}
    bad_rows = 0
    bad_rates = 0
    bad_h2h = 0
    role_count = {"b": 0, "p": 0}

    def check_array(arr, field_key: str, where: str) -> bool:
        nonlocal bad_rows, bad_rates
        names = fields[field_key]
        if not isinstance(arr, list) or len(arr) != len(names):
            bad_rows += 1
            return False
        for name, value in zip(names, arr):
            if not isinstance(value, (int, float)) or isinstance(value, bool) or value < 0:
                bad_rows += 1
                return False
            if name in rate_keys and isinstance(scale, (int, float)):
                # 비율 지표는 ×1000 정수(최대 9.999 수준)로 저장된다
                if value > 10 * scale:
                    bad_rates += 1
                    return False
        return True

    for pid, entry in players.items():
        if not isinstance(entry, dict):
            bad_rows += 1
            continue
        unknown_roles = [k for k in entry if k not in ("b", "p")]
        if unknown_roles:
            fail(f"[{label}] players[{pid}] 알 수 없는 역할 키: {unknown_roles}")
            break
        for role_key, role in entry.items():
            if role_key not in ("b", "p") or not isinstance(role, dict):
                continue
            role_count[role_key] += 1
            is_pit = role_key == "p"
            for key, arr in role.items():
                where = f"{pid}.{role_key}.{key}"
                if key in ("vsThrows", "vsBats"):
                    if not isinstance(arr, dict):
                        bad_rows += 1
                        continue
                    for hand, bucket in arr.items():
                        if hand not in ("R", "L") or not check_array(bucket, "vs", where):
                            bad_rows += 1
                elif key in ("stadiums", "timeSplits", "inningSplits"):
                    if not isinstance(arr, dict):
                        bad_rows += 1
                        continue
                    if key == "stadiums":
                        fkey = "pitStadium" if is_pit else "batStadium"
                    elif key == "timeSplits":
                        fkey = "pitTime" if is_pit else "batTime"
                    else:
                        fkey = "batInning"
                    for _, bucket in arr.items():
                        check_array(bucket, fkey, where)
                elif key == "regularVsPo":
                    if not isinstance(arr, dict):
                        bad_rows += 1
                        continue
                    fkey = "poPit" if is_pit else "poBat"
                    for _, bucket in arr.items():
                        check_array(bucket, fkey, where)
                elif key == "h2h":
                    if not isinstance(arr, list):
                        bad_rows += 1
                        continue
                    for item in arr:
                        if not isinstance(item, list) or len(item) != len(fields["h2hEntry"]) + len(fields["h2h"]):
                            bad_rows += 1
                            continue
                        stats = item[len(fields["h2hEntry"]):]
                        if not check_array(stats, "h2h", where):
                            continue
                        pa_val = stats[fields["h2h"].index("PA")] if "PA" in fields["h2h"] else 0
                        if pa_val < 6:
                            bad_h2h += 1
                elif key == "pitcherBest":
                    if not isinstance(arr, dict) or "date" not in arr or "score" not in arr:
                        bad_rows += 1
                elif key == "pitcherStyle":
                    if not isinstance(arr, list) or not arr or len(arr) > 2:
                        bad_rows += 1
                else:
                    bad_rows += 1

    if bad_rows:
        fail(f"[{label}] 잘못된 스플릿 행이 {bad_rows}건 있습니다")
    if bad_rates:
        fail(f"[{label}] 비율 지표 스케일이 이상한 행이 {bad_rates}건 있습니다 (rateScale={scale})")
    if bad_h2h:
        fail(f"[{label}] h2h 최소 타석(6PA) 미달 항목이 {bad_h2h}건 있습니다")

    # 대표 표본 회귀 방지: 원영식(타자) · 김민범(투수)
    won = players.get("1VI4ULP7M2BG000000U840Y", {})
    won_b = won.get("b") if isinstance(won, dict) else None
    if not isinstance(won_b, dict) or not all(k in won_b for k in ("vsThrows", "stadiums", "timeSplits", "inningSplits")):
        fail(f"[{label}] 원영식 타자 스플릿(vsThrows·stadiums·timeSplits·inningSplits)이 없습니다")
    ace = players.get("BF9857BD7FA8DEFCB7DCA4FB2930758C", {})
    ace_p = ace.get("p") if isinstance(ace, dict) else None
    if not isinstance(ace_p, dict) or not all(k in ace_p for k in ("pitcherBest", "pitcherStyle", "vsBats", "stadiums")):
        fail(f"[{label}] 김민범 투수 스플릿(pitcherBest·pitcherStyle·vsBats·stadiums)이 없습니다")

    # 앞 2자 샤드(games/splits/)가 단건 프로필·비교 로딩의 원본이므로 항상 대조한다
    check_player_split_shards(players, meta)

    if not errors or all(not e.startswith((f"[{label}]", "[games/splits")) for e in errors):
        checked.append(
            f"games/player_splits.json: {len(players)}명 (타자 {role_count['b']} · 투수 {role_count['p']}) · h2h {counts.get('h2hPairs', 0)}쌍"
        )


def check_game_ml_fixes() -> None:
    """C1 몰수경기 · C2 팀키 · 2010 시즌 포함 · C3 계보 · 포스트시즌 보류 규칙 회귀 방지."""
    label = "math/game_ml_insights.json"
    data = load_json(DATA / "math" / "game_ml_insights.json", label)
    if not isinstance(data, dict):
        return
    ea = data.get("errorAnalytics") or {}
    tds = ea.get("teamDefenseBySeason") or {}
    if RESTORED_SEASON not in tds:
        fail(f"[{label}] errorAnalytics.teamDefenseBySeason 에 2010 시즌이 없습니다")
    for yr in ("2014", "2016"):
        if yr not in tds:
            fail(f"[{label}] errorAnalytics.teamDefenseBySeason 에 {yr} 시즌이 없습니다")

    # --- 2010 시즌 포함 4곳 회귀 검증 ---------------------------------------
    # (1) batterQuality: 2010 단독 선수 포함(표본 10타석 이상)
    bat_years = _player_years("game_bat")
    only_2010_bat = {pid for pid, yrs in bat_years.items() if yrs == {RESTORED_SEASON}}
    bq = data.get("batterQuality") or {}
    bq_2010 = sorted(only_2010_bat & set(bq))
    if only_2010_bat and not bq_2010:
        fail(f"[{label}] batterQuality 에 2010 단독 선수가 한 명도 없습니다 (전체 {len(only_2010_bat)}명)")
    # (2) pitcherLoad: 2010 단독 선수 포함(등판 2경기 이상)
    pit_years = _player_years("game_pit")
    only_2010_pit = {pid for pid, yrs in pit_years.items() if yrs == {RESTORED_SEASON}}
    pl = data.get("pitcherLoad") or {}
    pl_2010 = sorted(only_2010_pit & set(pl))
    if only_2010_pit and not pl_2010:
        fail(f"[{label}] pitcherLoad 에 2010 단독 선수가 한 명도 없습니다 (전체 {len(only_2010_pit)}명)")
    # (3) seasonTeamPower: 2010 키 포함
    stp = data.get("seasonTeamPower") or {}
    if RESTORED_SEASON not in stp:
        fail(f"[{label}] seasonTeamPower 에 2010 시즌 키가 없습니다")
    # (4) xwobaCv.pairsTested: 2010 쌍 포함
    pairs = ((data.get("xwobaCv") or {}).get("pairsTested")) or []
    pairs_2010 = [
        pair
        for pair in pairs
        if any(str(v) == RESTORED_SEASON for v in (pair if isinstance(pair, list) else [pair]))
    ]
    if not pairs_2010:
        fail(f"[{label}] xwobaCv.pairsTested 에 2010 쌍이 없습니다")
    hall = ea.get("teamTitlesHall") or []
    north_years = sorted({t.get("season") for t in hall if t.get("div") == "북원"})
    if len(north_years) < 18:
        fail(f"[{label}] 북원 팀 타이틀 보드 시즌이 {len(north_years)}개뿐입니다 (18개 시즌 필요)")
    for yr in (2014, 2016):
        if not any(t.get("season") == yr and t.get("div") == "북원" for t in hall):
            fail(f"[{label}] {yr} 북원 팀 타이틀이 누락되었습니다 (C2 동명 팀 키 회귀)")
    wolf = (tds.get("2026") or {}).get("WOLVES") or {}
    pos_ko = wolf.get("posCountsKo") or {}
    if len(pos_ko) < 9:
        fail(f"[{label}] posCountsKo 9개 포지션 전수 집계가 없습니다")

    games_dir = ROOT / "data" / "out" / "games"
    flag_true = 0
    for fp in sorted(games_dir.glob("games_*.json")):
        try:
            for g in json.loads(fp.read_text(encoding="utf-8")):
                if is_forfeit_game(g):
                    flag_true += 1
        except Exception as exc:  # noqa: BLE001
            fail(f"[games/{fp.name}] JSON 파싱 실패: {exc}")
    if flag_true < 300:
        fail(f"[games] is_forfeit_candidate 가 {flag_true}경기뿐입니다 (C1 몰수 필터 회귀, 기대 334)")

    lineage = load_json(GAMES / "team_lineage.json", "games/team_lineage.json")
    if isinstance(lineage, dict):
        meta = lineage.get("meta") or {}
        if (meta.get("renamed") or 0) < 28:
            fail(f"[team_lineage] 개명 구단 계보가 {meta.get('renamed')}개뿐입니다 (28개 필요)")
        pending = meta.get("pending") or []
        if not any(p.get("season") == 2021 for p in pending):
            fail("[team_lineage] 2021 영서리그 결승 미확정(보류) 표기가 사라졌습니다")

    ps = load_json(DATA / "playoff_summary.json", "playoff_summary.json")
    if isinstance(ps, dict):
        champs = ps.get("champions") or []
        pending = [c for c in champs if c.get("final_confidence") == "needs_check"]
        if not pending:
            fail("[playoff_summary] 2021 영서 needs_check 결승이 '미확정'으로 남아있지 않습니다")
        if len(champs) < 34:
            fail(f"[playoff_summary] 결승 시즌-리그가 {len(champs)}개뿐입니다 (34개 필요)")
        # 2026-12-31: 가을야구 칩 전환형 TOP 5 — 기준별 리더 7종이 전체·리그별 모두 5명 이상 있어야 한다
        po_top_keys = (
            "battingTopHits",
            "battingTopRbi",
            "battingTopOps",
            "battingTopHr",
            "pitchingTopSo",
            "pitchingTopWins",
            "pitchingTopEra",
        )
        po_blocks = [("전체", ps), ("북원", (ps.get("byLeague") or {}).get("북원") or {}), ("영서", (ps.get("byLeague") or {}).get("영서") or {})]
        for po_label, po_block in po_blocks:
            for po_key in po_top_keys:
                po_rows = po_block.get(po_key)
                if not isinstance(po_rows, list) or len(po_rows) < 5:
                    fail(f"[playoff_summary] {po_label} {po_key} 리더가 5명 미만입니다 (기준별 전체 풀 집계 필요)")
            for po_row in (po_block.get("pitchingTopSo") or [])[:5]:
                if not isinstance(po_row.get("outs"), int):
                    fail(f"[playoff_summary] {po_label} 탈삼진 리더 {po_row.get('n')} 에 outs(아웃카운트)가 없습니다 (이닝 표기 69.1 계산용)")

    for rel in ("games/player_traits_map.json", "team_rankings_official.json"):
        if not (DATA / rel).exists():
            fail(f"[{rel}] 파일이 없습니다")
    if not errors or all(not e.startswith(("[math/game_ml", "[games", "[team_lineage", "[playoff_summary", "[games/player_traits_map", "[team_rankings_official")) for e in errors):
        checked.append(
            f"game_ml_fixes: 몰수 {flag_true}경기 · 북원 타이틀 {len(north_years)}시즌 · 2010 포함(4섹션: "
            f"batterQuality 2010단독 {len(bq_2010)}/{len(only_2010_bat)}명 · pitcherLoad 2010단독 {len(pl_2010)}/{len(only_2010_pit)}명 · "
            f"seasonTeamPower 2010 키 · xwobaCv 2010 쌍 {len(pairs_2010)}개) · 계보/포스트시즌/투타맵 OK"
        )


def _latest_official_season() -> int:
    """원천 공식 시즌표(batter/pitcher_seasons.json)의 최신 시즌."""
    latest = 0
    for name in ("batter_seasons.json", "pitcher_seasons.json"):
        path = DATA / name
        if not path.exists():
            continue
        try:
            rows = json.loads(path.read_text(encoding="utf-8"), parse_constant=_reject_non_finite)
        except Exception:  # noqa: BLE001
            continue
        if not isinstance(rows, list):
            continue
        for r in rows:
            if not isinstance(r, dict) or is_excluded_season(r.get("season")):
                continue
            try:
                latest = max(latest, int(r.get("season")))
            except (TypeError, ValueError):
                continue
    return latest


def _completed_hall_of_fame_season() -> int:
    """build_hall_of_fame.completed_max_season 과 동일 기준 — 11월 이전 진행 중 시즌(2027 3~10월 등)은 제외."""
    from datetime import datetime, timedelta, timezone

    kst = timezone(timedelta(hours=9))
    now = datetime.now(kst)
    years: set[int] = set()
    for name in ("batter_seasons.json", "pitcher_seasons.json"):
        rows = load_json(DATA / name, name)
        if not isinstance(rows, list):
            continue
        for r in rows:
            if not isinstance(r, dict) or is_excluded_season(r.get("season")):
                continue
            try:
                yr = int(r.get("season"))
                if yr >= 2000:
                    years.add(yr)
            except (TypeError, ValueError):
                continue
    if not years:
        return 0
    valid = [y for y in years if y <= now.year and not (y == now.year and now.month < 11)]
    return max(valid) if valid else min(years)


def check_hall_of_fame() -> None:
    """원주 야구 명예의 전당 (games/hall_of_fame.json) — 2008~완료된 최신 시즌, 19시즌 연속."""
    label = "hall_of_fame.json"
    data = load_json(GAMES / "hall_of_fame.json", label)
    if not isinstance(data, dict):
        if data is not None:
            fail(f"[{label}] 최상위가 객체가 아닙니다")
        return
    meta = data.get("meta") or {}
    seasons = [str(s) for s in (meta.get("seasons") or [])]
    excluded_hits = sorted({s for s in seasons} & EXCLUDED_YEAR_STRS)
    if excluded_hits:
        fail(f"[{label}] meta.seasons 에 제외 시즌 {excluded_hits} 이 있습니다")
    if RESTORED_SEASON not in seasons:
        fail(f"[{label}] meta.seasons 에 2010 시즌이 없습니다")
    # 완료된 최대 시즌 기준(build_hall_of_fame.completed_max_season SSOT) — 2027 3~10월 진행 중 시즌으로 배포가 막히지 않게 일치
    latest_hof = _completed_hall_of_fame_season()
    if not latest_hof:
        latest_hof = max((int(x) for x in seasons if str(x).isdigit()), default=2026)
    expected_span = f"2008~{latest_hof}"
    if "2008" not in seasons or str(latest_hof) not in seasons:
        fail(f"[{label}] meta.seasons 가 {expected_span} 전체 기간을 포함하지 않습니다")
    excluded = meta.get("excludedSeasons") or []
    if RESTORED_SEASON in {str(x) for x in excluded}:
        fail(f"[{label}] meta.excludedSeasons 에 2010 이 제외 시즌으로 남아 있습니다")
    if expected_span not in str(meta.get("basisLabel") or ""):
        fail(f"[{label}] meta.basisLabel 이 {expected_span} 기준으로 표기되지 않았습니다: {meta.get('basisLabel')!r}")
    legends = data.get("legends") if isinstance(data.get("legends"), dict) else {}
    for group, extra_keys in (
        ("batters", ("ebWoba", "value", "pa")),
        ("pitchers", ("fip7", "era7", "value", "outs")),
    ):
        rows = legends.get(group) or []
        if len(rows) < 10:
            fail(f"[{label}] legends.{group} 가 {len(rows)}명뿐입니다 (TOP 10 필요)")
            continue
        scores = []
        for i, r in enumerate(rows):
            if int(r.get("rank") or 0) != i + 1:
                fail(f"[{label}] legends.{group}[{i}] rank 가 순번과 다릅니다: {r.get('rank')!r}")
            for key in ("playerId", "name", "team", "firstSeason", "lastSeason", "hofScore", "ggCount", "titleCount"):
                if key not in r or r.get(key) in (None, ""):
                    fail(f"[{label}] legends.{group}[{i}] ('{r.get('name')}') 필수 키 '{key}' 누락")
            for key in extra_keys:
                if key not in r or r.get(key) is None:
                    fail(f"[{label}] legends.{group}[{i}] ('{r.get('name')}') 필수 키 '{key}' 누락")
            if str(r.get("firstSeason")) in EXCLUDED_YEAR_STRS or str(r.get("lastSeason")) in EXCLUDED_YEAR_STRS:
                fail(f"[{label}] legends.{group}[{i}] '{r.get('name')}' 시즌에 제외 시즌이 있습니다")
            for tag in (r.get("gg") or []) + (r.get("titles") or []):
                if _mentions_excluded_season(str(tag)):
                    fail(f"[{label}] legends.{group}[{i}] '{r.get('name')}' 수상에 제외 시즌이 있습니다: {tag}")
            scores.append(float(r.get("hofScore") or 0))
        if any(scores[i] < scores[i + 1] for i in range(len(scores) - 1)):
            fail(f"[{label}] legends.{group} 가 명예 지수 내림차순이 아닙니다: {scores}")
    clubs = data.get("clubs") or []
    if len(clubs) < 28:
        fail(f"[{label}] clubs 가 {len(clubs)}개뿐입니다 (활성 28개 이상 + 명문 필요)")
    active = [c for c in clubs if any(k.startswith("active") and v for k, v in c.items())]
    if len(active) < 28:
        fail(f"[{label}] 활성 구단이 {len(active)}개뿐입니다 (28개 이상 필요)")
    for c in clubs:
        for key in ("clubId", "name", "league", "batter", "pitcher"):
            if key not in c or (key in ("clubId", "name", "league") and not c.get(key)):
                fail(f"[{label}] clubs '{c.get('name') or c.get('clubId')}' 필수 키 '{key}' 누락")
        if not c.get("batter") or not c.get("pitcher"):
            fail(f"[{label}] clubs '{c.get('name')}' 에 타자/투수 프랜차이즈 스타가 없습니다")
    if not any(e.startswith(f"[{label}]") for e in errors):
        checked.append(
            f"{label}: {expected_span}(19시즌) · 타자/투수 레전드 TOP 10 · 구단 {len(clubs)}개(활성 {len(active)})"
        )


TITLE_RULES_PATH = Path(__file__).resolve().parent.parent / "config" / "title-rules.json"


def _title_rules() -> dict | None:
    """공식 타이틀 SSOT(config/title-rules.json)."""
    if not TITLE_RULES_PATH.exists():
        fail("[title-rules.json] 파일이 없습니다")
        return None
    try:
        with TITLE_RULES_PATH.open(encoding="utf-8") as fp:
            doc = json.load(fp, parse_constant=_reject_non_finite)
    except Exception as exc:  # noqa: BLE001
        fail(f"[title-rules.json] JSON 파싱 실패: {exc}")
        return None
    return doc if isinstance(doc, dict) else None


def _gym_expected_stats(rules: dict) -> dict[str, tuple[str, str, bool, bool]]:
    """rules.categories → {statKey: (playerType, direction, is_rate, featured)}."""
    return {
        str(c.get("statKey")): (
            str(c.get("side")),
            str(c.get("direction") or "desc"),
            bool(c.get("rate")),
            bool(c.get("featuredGymLeader")),
        )
        for c in (rules.get("categories") or [])
    }


def _site_fam(label: str) -> str:
    if "북원" in label:
        return "북원"
    if "영서" in label or "클래식" in label or "챌린저" in label or "첼린저" in label or "챌린지" in label:
        return "영서"
    return label


def _season_pools(season: str, b_rows: list, p_rows: list, resolve) -> tuple[dict, dict]:
    """시즌·계열별 원천 집계(qualification 포함) — check_gym_leaders 값 교차검증용."""
    bg: dict[tuple[str, str], dict[str, float]] = {}
    pg: dict[tuple[str, str], dict[str, float]] = {}
    bq: dict[tuple[str, str], bool] = {}
    pq: dict[tuple[str, str], bool] = {}
    for r in b_rows:
        if not isinstance(r, dict) or str(r.get("season")) != season:
            continue
        fam = _site_fam(str(r.get("league_name") or ""))
        if fam not in ("북원", "영서"):
            continue
        pid = resolve(r.get("player_id"))
        d = bg.setdefault((fam, pid), {f: 0.0 for f in ("ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "sf", "pa")})
        for f in d:
            d[f] += r.get(f, 0) or 0
        if (r.get("qualification") or {}).get("qualified"):
            bq[(fam, pid)] = True
    for r in p_rows:
        if not isinstance(r, dict) or str(r.get("season")) != season:
            continue
        fam = _site_fam(str(r.get("league_name") or ""))
        if fam not in ("북원", "영서"):
            continue
        pid = resolve(r.get("player_id"))
        d = pg.setdefault((fam, pid), {f: 0.0 for f in ("outs", "er", "h", "bb", "so", "w", "l", "sv")})
        for f in d:
            d[f] += r.get(f, 0) or 0
        q = r.get("qualification") or {}
        if q.get("qualified") and r.get("era_eligible"):
            pq[(fam, pid)] = True
    return (bg, bq), (pg, pq)


def _pool_value(d: dict, stat: str) -> float | None:
    if stat == "avg":
        return d["h"] / d["ab"] if d["ab"] else None
    if stat == "obp":
        den = d["ab"] + d["bb"] + d["hbp"] + d["sf"]
        return (d["h"] + d["bb"] + d["hbp"]) / den if den else None
    if stat == "ops":
        if not d["ab"]:
            return None
        den = d["ab"] + d["bb"] + d["hbp"] + d["sf"]
        obp = (d["h"] + d["bb"] + d["hbp"]) / den if den else 0.0
        tb = (d["h"] - d["d2"] - d["d3"] - d["hr"]) + 2 * d["d2"] + 3 * d["d3"] + 4 * d["hr"]
        return obp + tb / d["ab"]
    if stat == "era7":
        return d["er"] * 21.0 / d["outs"] if d["outs"] else None
    if stat == "whip":
        return (d["h"] + d["bb"]) * 3.0 / d["outs"] if d["outs"] else None
    if stat == "winPct":
        wl = d["w"] + d["l"]
        return d["w"] / wl if wl else None
    return float(d.get(stat, 0.0))


def check_gym_leaders() -> None:
    """시즌 타이틀(1위·2위 배지) (games/gym_leaders.json) — SSOT 15부문 · 최신 시즌 정규리그."""
    label = "gym_leaders.json"
    data = load_json(GAMES / "gym_leaders.json", label)
    if not isinstance(data, dict):
        if data is not None:
            fail(f"[{label}] 최상위가 객체가 아닙니다")
        return
    rules = _title_rules()
    if not rules:
        return
    cats = rules.get("categories") or []
    if len(cats) != 15:
        fail(f"[title-rules.json] categories 가 {len(cats)}개입니다 (15부문 필요)")
        return
    removed_ids = {str(x.get("id")) for x in (rules.get("removed") or [])}
    for rid_ in ("hld", "hr_otf", "hr_g"):
        if rid_ not in removed_ids:
            fail(f"[title-rules.json] removed 에 '{rid_}' 사유가 없습니다")
    cat_ids = {str(c.get("id")) for c in cats}
    for rid_ in removed_ids & cat_ids:
        fail(f"[title-rules.json] 제거 부문 '{rid_}' 이 categories 에 남아 있습니다")
    expected_stats = _gym_expected_stats(rules)
    featured_ids = {str(c.get("statKey")) for c in cats if c.get("featuredGymLeader")}
    if len(featured_ids) != 8:
        fail(f"[title-rules.json] featuredGymLeader 가 {len(featured_ids)}부문입니다 (8부문 필요)")

    meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
    for key in ("season", "updatedAt", "generatedBy", "rulesNote", "basisLabel"):
        if meta.get(key) in (None, ""):
            fail(f"[{label}] meta.'{key}' 누락")
    if RESTORED_SEASON in {str(s) for s in (meta.get("excludedSeasons") or [])}:
        fail(f"[{label}] meta.excludedSeasons 에 2010 이 제외 시즌으로 남아 있습니다")
    if str(meta.get("season")) in EXCLUDED_YEAR_STRS:
        fail(f"[{label}] meta.season 이 제외 시즌입니다")

    # 원천 공식 시즌표의 최신 시즌과 비교한다 (2027 데이터가 들어오면 자동으로 2027이어야 함)
    latest = 0
    season_rows: dict[str, list] = {}
    for name in ("batter_seasons.json", "pitcher_seasons.json"):
        rows = load_json(DATA / name, name)
        season_rows[name] = rows if isinstance(rows, list) else []
        if not isinstance(rows, list):
            continue
        for r in rows:
            if not isinstance(r, dict) or is_excluded_season(r.get("season")):
                continue
            try:
                latest = max(latest, int(r.get("season")))
            except (TypeError, ValueError):
                continue
    if latest and str(meta.get("season")) != str(latest):
        fail(f"[{label}] meta.season {meta.get('season')!r} 이 원천 데이터 최신 시즌 {latest} 과 다릅니다")

    aliases: dict[str, str] = {}
    alias_path = Path(__file__).resolve().parent.parent / "config" / "player-aliases.json"
    if alias_path.exists():
        try:
            aliases = json.loads(alias_path.read_text(encoding="utf-8")).get("aliases", {}) or {}
        except Exception:  # noqa: BLE001
            aliases = {}

    def resolve(pid: Any) -> str:
        raw = str(pid or "")
        return aliases.get(raw, raw)

    season = str(meta.get("season") or "")
    (bg, bq), (pg, pq) = _season_pools(season, season_rows["batter_seasons.json"], season_rows["pitcher_seasons.json"], resolve)
    # 소스 자격으로 이 시즌에 실제 존재하는 부문(자격자 ≥1명) — 부문 누락/잉여 검사 기준
    expected_present: dict[str, set[str]] = {"북원": set(), "영서": set()}
    for stat, (ptype, direction, is_rate, _feat) in expected_stats.items():
        for fam in ("북원", "영서"):
            ok = False
            if ptype == "BATTER":
                for (f, pid), d in bg.items():
                    if f != fam:
                        continue
                    if is_rate and not bq.get((fam, pid)):
                        continue
                    v = _pool_value(d, stat)
                    if v is None:
                        continue
                    if direction == "asc" and v < 0:
                        continue
                    if direction != "asc" and v <= 0:
                        continue
                    ok = True
                    break
            else:
                for (f, pid), d in pg.items():
                    if f != fam:
                        continue
                    if is_rate and not pq.get((fam, pid)):
                        continue
                    v = _pool_value(d, stat)
                    if v is None:
                        continue
                    if direction == "asc" and v < 0:
                        continue
                    if direction != "asc" and v <= 0:
                        continue
                    ok = True
                    break
            if ok:
                expected_present[fam].add(stat)

    leagues = data.get("leagues") if isinstance(data.get("leagues"), dict) else {}
    danger_levels = {"tight", "close", "safe"}
    season_text = str(meta.get("season") or "")
    try:
        season_int = int(season_text)
    except ValueError:
        season_int = 0
    small_sample = season_int >= 2027
    total = 0
    seen_keys: list[str] = []
    for lid, fam in (("bukwon", "북원"), ("yeongseo", "영서")):
        lg = leagues.get(lid)
        if not isinstance(lg, dict):
            fail(f"[{label}] leagues.{lid} 가 없습니다")
            continue
        gyms = lg.get("gyms") or []
        if small_sample:
            if len(gyms) > len(expected_stats):
                fail(f"[{label}] leagues.{lid}.gyms 가 {len(gyms)}개입니다 (2027 소표본 시즌은 최대 {len(expected_stats)}개)")
        else:
            need = expected_present[fam]
            if len(gyms) != len(need):
                fail(f"[{label}] leagues.{lid}.gyms 가 {len(gyms)}개입니다 ({len(need)}개 필요)")
        got_stats = set()
        dup_stats: list[str] = []
        for g in gyms:
            if not isinstance(g, dict):
                fail(f"[{label}] leagues.{lid} 타이틀 항목이 객체가 아닙니다")
                continue
            total += 1
            stat = str(g.get("statKey") or "")
            if stat in got_stats:
                dup_stats.append(stat)
            got_stats.add(stat)
            if g.get("league") != lid:
                fail(f"[{label}] {lid} 타이틀 '{g.get('gymId')}' 의 league 이 '{g.get('league')}' 입니다")
            for key in ("gymId", "title", "icon", "gapDisplay", "dangerLevel", "dangerLabel", "historyLine"):
                if g.get(key) in (None, ""):
                    fail(f"[{label}] {lid}/'{stat}' 필수 키 '{key}' 누락")
            if g.get("dangerLevel") not in danger_levels:
                fail(f"[{label}] {lid}/'{stat}' dangerLevel 값이 잘못됐습니다: {g.get('dangerLevel')!r}")
            if stat in expected_stats and not str(g.get("gymId") or "").startswith(f"{lid}-"):
                fail(f"[{label}] {lid}/'{stat}' gymId 접두사가 리그와 다릅니다: {g.get('gymId')!r}")
            if stat in expected_stats and not isinstance(g.get("featuredGymLeader"), bool):
                fail(f"[{label}] {lid}/'{stat}' featuredGymLeader 불리언 누락")
            if stat in expected_stats and bool(g.get("featuredGymLeader")) != (stat in featured_ids):
                fail(f"[{label}] {lid}/'{stat}' featuredGymLeader 가 title-rules.json 과 다릅니다")
            seen_keys.append(f"{lid}-{stat}")
            ch = g.get("champion") if isinstance(g.get("champion"), dict) else {}
            raw_cl = g.get("challenger")
            cl = raw_cl if isinstance(raw_cl, dict) else None  # null = 단독 선두 / 전원 동률(2위 없음)
            for key in ("playerId", "name", "team", "value", "displayValue", "playerType"):
                if ch.get(key) in (None, ""):
                    fail(f"[{label}] {lid}/'{stat}'.champion 필수 키 '{key}' 누락")
            if cl is not None:
                for key in ("playerId", "name", "team", "value", "displayValue", "playerType"):
                    if cl.get(key) in (None, ""):
                        fail(f"[{label}] {lid}/'{stat}'.challenger 필수 키 '{key}' 누락")
            if not ch:
                continue
            if stat in expected_stats:
                ptype, direction, is_rate, _feat = expected_stats[stat]
                if ch.get("playerType") != ptype or (cl is not None and cl.get("playerType") != ptype):
                    fail(f"[{label}] {lid}/'{stat}' playerType 이 {ptype} 이 아닙니다")
                try:
                    cv = float(ch.get("value"))
                except (TypeError, ValueError):
                    fail(f"[{label}] {lid}/'{stat}' value 가 숫자가 아닙니다")
                    continue
                lv: float | None = None
                if cl is not None:
                    try:
                        lv = float(cl.get("value"))
                    except (TypeError, ValueError):
                        fail(f"[{label}] {lid}/'{stat}' 2위 value 가 숫자가 아닙니다")
                        lv = None
                if lv is not None:
                    if direction == "asc":
                        if not (cv < lv):
                            fail(f"[{label}] {lid}/'{stat}' 1위({cv}) 가 2위({lv}) 보다 앞서지 않습니다(낮을수록 좋음)")
                        gap_ok = abs((lv - cv) - float(g.get("gap") or 0)) <= 0.011
                    else:
                        if not (cv > lv):
                            fail(f"[{label}] {lid}/'{stat}' 1위({cv}) 가 2위({lv}) 보다 높지 않습니다")
                        gap_ok = abs((cv - lv) - float(g.get("gap") or 0)) <= 0.011
                    if not gap_ok:
                        fail(f"[{label}] {lid}/'{stat}' gap {g.get('gap')!r} 이 1위−2위 차이와 다릅니다")
                elif g.get("gapDisplay") not in ("단독 선두", "공동 선두"):
                    fail(f"[{label}] {lid}/'{stat}' 2위 없는 카드의 gapDisplay 가 단독 선두/공동 선두가 아닙니다: {g.get('gapDisplay')!r}")
                if is_rate and not ch.get("qualified"):
                    fail(f"[{label}] {lid}/'{stat}' 1위가 규정 미달입니다")
                co = g.get("coChampions") or [ch]
                if not any(abs(float(c.get("value") or 0) - cv) < 1e-9 for c in co):
                    fail(f"[{label}] {lid}/'{stat}' coChampions 에 1위 기록이 없습니다")
        if dup_stats:
            fail(f"[{label}] leagues.{lid} statKey 가 중복됩니다: {dup_stats}")
        if small_sample:
            if not got_stats <= set(expected_stats):
                fail(f"[{label}] leagues.{lid} statKey 에 알 수 없는 값이 있습니다: {sorted(got_stats - set(expected_stats))}")
        else:
            need = expected_present[fam]
            if got_stats != need:
                fail(
                    f"[{label}] leagues.{lid}.gyms statKey 구성이 다릅니다 — {len(need)}개 필요: "
                    f"누락 {sorted(need - got_stats)} · 잉여 {sorted(got_stats - need)}"
                )

    if len(set(seen_keys)) != len(seen_keys):
        fail(f"[{label}] gymId 가 중복됩니다: {seen_keys}")
    total_expected = sum(len(v) for v in expected_present.values())
    if small_sample:
        if int(meta.get("totalGyms") or 0) != total or total > len(expected_stats) * 2:
            fail(f"[{label}] totalGyms {meta.get('totalGyms')!r} · 실제 {total}개 (2027 소표본 시즌은 최대 {len(expected_stats) * 2}개)")
    elif int(meta.get("totalGyms") or 0) != total or total != total_expected:
        fail(f"[{label}] totalGyms {meta.get('totalGyms')!r} · 실제 {total}개 ({total_expected}개 필요)")

    # 대표 값 교차 검증: 1위/2위 value 가 공식 시즌표에서 다시 계산한 값과 일치하는지
    def recompute(pid: str, fam: str, stat: str) -> float | None:
        ptype = expected_stats[stat][0]
        src, qmap = (bg, bq) if ptype == "BATTER" else (pg, pq)
        d = src.get((fam, pid))
        if d is None:
            return None
        return _pool_value(d, stat)

    for lid, fam in (("bukwon", "북원"), ("yeongseo", "영서")):
        lg = leagues.get(lid)
        if not isinstance(lg, dict):
            continue
        for g in lg.get("gyms") or []:
            stat = str(g.get("statKey") or "")
            if stat not in expected_stats:
                continue
            ptype, _direction, is_rate, _feat = expected_stats[stat]
            tol = 0.0006 if stat in ("avg", "obp", "ops", "winPct") else (0.0051 if stat in ("era7", "whip") else 1e-6)
            entries: list[tuple[str, dict[str, Any]]] = []
            if isinstance(g.get("champion"), dict) and g.get("champion"):
                entries.append(("champion", g["champion"]))
            if isinstance(g.get("challenger"), dict) and g.get("challenger"):
                entries.append(("challenger", g["challenger"]))
            for i, co in enumerate(g.get("coChampions") or []):
                if isinstance(co, dict) and co:
                    entries.append((f"coChampions[{i}]", co))
            for who, rec in entries:
                pid = resolve(rec.get("playerId"))
                val = recompute(pid, fam, stat)
                if val is None:
                    fail(f"[{label}] {lid}/'{stat}'.{who} '{rec.get('name')}' 의 {season} {fam} 기록을 원천에서 찾을 수 없습니다")
                    continue
                if abs(val - float(rec.get("value") or 0)) > tol:
                    fail(f"[{label}] {lid}/'{stat}'.{who} '{rec.get('name')}' value {rec.get('value')!r} ≠ 원천 계산 {val:.4f}")
                if is_rate:
                    qmap = bq if ptype == "BATTER" else pq
                    if not qmap.get((fam, pid)):
                        fail(f"[{label}] {lid}/'{stat}'.{who} '{rec.get('name')}' 가 원천 규정 자격이 없습니다")

    if not any(e.startswith(f"[{label}]") for e in errors):
        checked.append(
            f"{label}: {season} 정규리그(직전 {meta.get('prevSeason')}) · SSOT 15부문(title-rules.json) "
            f"· 북원/영서 {total}개 타이틀({total_expected} 기대) · 1위·2위 value 원천 교차검증 OK"
        )


# ---------------------------------------------------------------------------
# SSOT 타이틀 교차 검사 — build_hall_of_fame · build_gym_leaders · build_badges_v2_1 100% 일치
# ---------------------------------------------------------------------------
def _compute_canonical_titles(rules: dict, b_rows: list, p_rows: list, resolve) -> list[tuple[str, int, str, str, str]]:
    """title-rules.json 15부문으로 공식 시즌표에서 타이틀을 재계산 — (pid, year, fam, category, label)."""
    cats = rules.get("categories") or []
    max_season = int((rules.get("seasons") or {}).get("completedMax") or 9999)
    groups_b: dict[tuple[int, str], dict[str, dict[str, float]]] = {}
    groups_p: dict[tuple[int, str], dict[str, dict[str, float]]] = {}
    qual_b: dict[tuple[int, str, str], bool] = {}
    qual_p: dict[tuple[int, str, str], bool] = {}
    for r in b_rows:
        if not isinstance(r, dict):
            continue
        try:
            y = int(r.get("season"))
        except (TypeError, ValueError):
            continue
        if y > max_season:
            continue
        lg = str(r.get("league_name") or "")
        fam = _site_fam(lg)
        if fam not in ("북원", "영서"):
            continue
        pid = resolve(r.get("player_id"))
        d = groups_b.setdefault((y, lg), {}).setdefault(pid, {f: 0.0 for f in ("ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "sf")})
        for f in d:
            d[f] += r.get(f, 0) or 0
        if (r.get("qualification") or {}).get("qualified"):
            qual_b[(y, lg, pid)] = True
    for r in p_rows:
        if not isinstance(r, dict):
            continue
        try:
            y = int(r.get("season"))
        except (TypeError, ValueError):
            continue
        if y > max_season:
            continue
        lg = str(r.get("league_name") or "")
        fam = _site_fam(lg)
        if fam not in ("북원", "영서"):
            continue
        pid = resolve(r.get("player_id"))
        d = groups_p.setdefault((y, lg), {}).setdefault(pid, {f: 0.0 for f in ("outs", "er", "h", "bb", "so", "w", "l", "sv")})
        for f in d:
            d[f] += r.get(f, 0) or 0
        q = r.get("qualification") or {}
        if q.get("qualified") and r.get("era_eligible"):
            qual_p[(y, lg, pid)] = True
    out: list[tuple[str, int, str, str, str]] = []
    for c in cats:
        cid = str(c.get("id"))
        sk = str(c.get("statKey") or cid)
        sk = "winpct" if sk == "winPct" else sk
        direction = c.get("direction") or "desc"
        is_rate = bool(c.get("rate"))
        if c.get("side") == "BATTER":
            for (y, lg), players in groups_b.items():
                fam = _site_fam(lg)
                elig = []
                for pid, d in players.items():
                    if is_rate and not qual_b.get((y, lg, pid)):
                        continue
                    if sk == "avg":
                        v = d["h"] / d["ab"] if d["ab"] else 0.0
                    elif sk == "obp":
                        den = d["ab"] + d["bb"] + d["hbp"] + d["sf"]
                        v = (d["h"] + d["bb"] + d["hbp"]) / den if den else 0.0
                    elif sk == "ops":
                        den = d["ab"] + d["bb"] + d["hbp"] + d["sf"]
                        obp = (d["h"] + d["bb"] + d["hbp"]) / den if den else 0.0
                        tb = (d["h"] - d["d2"] - d["d3"] - d["hr"]) + 2 * d["d2"] + 3 * d["d3"] + 4 * d["hr"]
                        v = obp + (tb / d["ab"] if d["ab"] else 0.0)
                    else:
                        v = d.get(sk, 0.0)
                    if direction == "asc":
                        if v < 0:
                            continue
                    elif v <= 0:
                        continue
                    elig.append((v, pid))
                if not elig:
                    continue
                best = min(v for v, _ in elig) if direction == "asc" else max(v for v, _ in elig)
                for v, pid in elig:
                    if abs(v - best) < 1e-9:
                        out.append((pid, y, fam, cid, str(c.get("label"))))
        else:
            for (y, lg), players in groups_p.items():
                fam = _site_fam(lg)
                elig = []
                for pid, d in players.items():
                    if is_rate and not qual_p.get((y, lg, pid)):
                        continue
                    if sk == "era7":
                        v = d["er"] * 21.0 / d["outs"] if d["outs"] else None
                    elif sk == "whip":
                        v = (d["h"] + d["bb"]) * 3.0 / d["outs"] if d["outs"] else None
                    elif sk == "winpct":
                        wl = d["w"] + d["l"]
                        v = d["w"] / wl if wl else None
                    else:
                        v = d.get(sk, 0.0)
                    if v is None:
                        continue
                    if direction == "asc":
                        if v < 0:
                            continue
                    elif v <= 0:
                        continue
                    elig.append((v, pid))
                if not elig:
                    continue
                best = min(v for v, _ in elig) if direction == "asc" else max(v for v, _ in elig)
                for v, pid in elig:
                    if abs(v - best) < 1e-9:
                        out.append((pid, y, fam, cid, str(c.get("label"))))
    return out


def _check_ssot_titles(rules: dict, b_rows: list, p_rows: list, resolve) -> None:
    """타이틀 SSOT(config 15부문) ↔ player_badges_v2_1.json ↔ hall_of_fame.json ↔ gym_leaders.json 일치."""
    label = "ssot_titles"
    canonical = _compute_canonical_titles(rules, b_rows, p_rows, resolve)
    canon_set = {(pid, y, fam, cid) for pid, y, fam, cid, _lbl in canonical}
    labels = {cid: lbl for _p, _y, _f, cid, lbl in canonical}
    canon_by_pid: dict[str, set[str]] = {}
    side_by_cat = {str(c.get("id")): ("batters" if c.get("side") == "BATTER" else "pitchers") for c in (rules.get("categories") or [])}
    canon_by_pid_side: dict[tuple[str, str], set[str]] = {}
    for pid, y, fam, cid in canon_set:
        s_ = f"{y} {fam} {labels[cid]}"
        canon_by_pid.setdefault(pid, set()).add(s_)
        canon_by_pid_side.setdefault((pid, side_by_cat.get(cid, "batters")), set()).add(s_)

    # 1) player_badges_v2_1.json titles
    pb = load_json(GAMES / "player_badges_v2_1.json", "player_badges_v2_1.json")
    players_meta = load_json(GAMES / "players_meta.json", "players_meta.json")
    if isinstance(pb, dict) and isinstance(players_meta, dict):
        meta = pb.get("meta") if isinstance(pb.get("meta"), dict) else {}
        titles = pb.get("titles") if isinstance(pb.get("titles"), dict) else {}
        cat_ids = {str(c.get("id")) for c in (rules.get("categories") or [])}
        pids = list(players_meta.keys())
        decoded: set[tuple[str, int, str, str]] = set()
        bad_rows = 0
        for key, rows in titles.items():
            try:
                idx = int(key)
                pid = pids[idx]
            except (ValueError, IndexError):
                bad_rows += 1
                continue
            if not isinstance(rows, list):
                bad_rows += 1
                continue
            for r in rows:
                if not isinstance(r, list) or len(r) < 3:
                    bad_rows += 1
                    continue
                y, lg, cat = int(r[0]), str(r[1]), str(r[2])
                if cat not in cat_ids:
                    bad_rows += 1
                    continue
                decoded.add((pid, y, lg, cat))
        if bad_rows:
            fail(f"[{label}] player_badges_v2_1.json titles 형식 오류 {bad_rows}건")
        if decoded != canon_set:
            fail(
                f"[{label}] player_badges_v2_1 titles {len(decoded)}건 ≠ SSOT 재계산 {len(canon_set)}건 "
                f"(누락 {len(canon_set - decoded)} · 잉여 {len(decoded - canon_set)})"
            )
        seasons_meta = meta.get("seasons") if isinstance(meta.get("seasons"), dict) else {}
        if str(seasons_meta.get("completedMax")) != str((rules.get("seasons") or {}).get("completedMax")):
            fail(f"[{label}] badges meta.seasons.completedMax {seasons_meta.get('completedMax')!r} ≠ title-rules {(rules.get('seasons') or {}).get('completedMax')!r}")

    # 2) hall_of_fame.json legends titles
    hof = load_json(GAMES / "hall_of_fame.json", "hall_of_fame.json")
    if isinstance(hof, dict):
        legends = hof.get("legends") if isinstance(hof.get("legends"), dict) else {}
        for side in ("batters", "pitchers"):
            for entry in legends.get(side) or []:
                if not isinstance(entry, dict):
                    continue
                pid = resolve(entry.get("playerId"))
                got = set(str(t) for t in (entry.get("titles") or []))
                need = canon_by_pid_side.get((pid, side), set())
                if got != need:
                    fail(
                        f"[{label}] hall_of_fame {side} '{entry.get('name')}' 타이틀 불일치 — "
                        f"파일 {len(got)} vs SSOT {len(need)} (차이 {sorted(got ^ need)[:3]})"
                    )
                if int(entry.get("titleCount") or 0) != len(got):
                    fail(f"[{label}] hall_of_fame {side} '{entry.get('name')}' titleCount {entry.get('titleCount')} ≠ titles {len(got)}")
                if any("홀드" in str(t) for t in got):
                    fail(f"[{label}] hall_of_fame {side} '{entry.get('name')}' 에 제거된 홀드 타이틀이 있습니다")

    # 3) gym_leaders.json (최신 시즌) ↔ canonical
    gym = load_json(GAMES / "gym_leaders.json", "gym_leaders.json")
    if isinstance(gym, dict):
        try:
            season = int((gym.get("meta") or {}).get("season"))
        except (TypeError, ValueError):
            season = 0
        for lid, fam in (("bukwon", "북원"), ("yeongseo", "영서")):
            lg = (gym.get("leagues") or {}).get(lid) if isinstance(gym.get("leagues"), dict) else None
            if not isinstance(lg, dict):
                continue
            seen_stats = set()
            for g in lg.get("gyms") or []:
                if not isinstance(g, dict):
                    continue
                stat = str(g.get("statKey"))
                seen_stats.add(stat)
                cat_id = next((str(c.get("id")) for c in (rules.get("categories") or []) if str(c.get("statKey")) == stat), None)
                if cat_id is None:
                    fail(f"[{label}] gym_leaders {lid}/'{stat}' 가 title-rules.json 부문에 없습니다")
                    continue
                need_pids = {pid for pid, y, f, cid in canon_set if y == season and f == fam and cid == cat_id}
                got_pids = set()
                for holder in [g.get("champion")] + list(g.get("coChampions") or []):
                    if isinstance(holder, dict) and holder.get("playerId"):
                        got_pids.add(resolve(holder.get("playerId")))
                if got_pids != need_pids:
                    fail(
                        f"[{label}] gym_leaders {season} {lid}/'{stat}' 1위 집합 불일치 — "
                        f"파일 {sorted(got_pids)} vs SSOT {sorted(need_pids)}"
                    )
            expected_cats = {cid for pid, y, f, cid in canon_set if y == season and f == fam}
            expected_stats = {
                str(c.get("statKey")) for c in (rules.get("categories") or []) if str(c.get("id")) in expected_cats
            }
            if seen_stats != expected_stats:
                fail(f"[{label}] gym_leaders {season} {lid} 부문 구성 불일치 — 누락 {sorted(expected_stats - seen_stats)} · 잉여 {sorted(seen_stats - expected_stats)}")

    if not any(e.startswith(f"[{label}]") for e in errors):
        checked.append(
            f"{label}: SSOT 15부문 {len(canon_set)}건/{len(canon_by_pid)}명 — "
            "hall_of_fame.json · gym_leaders.json · player_badges_v2_1.json 100% 일치"
        )


def check_player_badges_v2_1() -> None:
    """V2.1 배지 데이터(games/player_badges_v2_1.json) 구조·불변식·크기 검사."""
    label = "player_badges_v2_1.json"
    data = load_json(GAMES / "player_badges_v2_1.json", label)
    if not isinstance(data, dict):
        if data is not None:
            fail(f"[{label}] 최상위가 객체가 아닙니다")
        return
    for key in ("meta", "players", "seasonal", "titles", "authority"):
        if key not in data:
            fail(f"[{label}] 필수 키 '{key}' 누락")
    meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
    catalog = meta.get("catalog") if isinstance(meta.get("catalog"), list) else []
    if len(catalog) != 141:
        fail(f"[{label}] meta.catalog 가 {len(catalog)}토큰입니다 (141토큰 필요)")
    series_ids = []
    for c in catalog:
        if isinstance(c, dict) and c.get("seriesId") not in series_ids:
            series_ids.append(c.get("seriesId"))
    if len(series_ids) != 69:
        fail(f"[{label}] 계열 수가 {len(series_ids)}개입니다 (69계열 필요)")
    bands = {"신화": 0.5, "전설": 2.0, "정예": 5.0, "도전": 10.0}
    tiers_by_series: dict[str, list[str]] = {}
    frozen_n = 0
    for i, c in enumerate(catalog):
        if not isinstance(c, dict):
            fail(f"[{label}] catalog[{i}] 가 객체가 아닙니다")
            continue
        for key in ("id", "seriesId", "series", "section", "step", "label", "tier", "cat", "desc", "vt", "cumCount", "cumPct", "actualCount", "frozen"):
            if key not in c:
                fail(f"[{label}] catalog[{i}] 필수 키 '{key}' 누락")
        tier = str(c.get("tier"))
        if tier not in bands:
            fail(f"[{label}] catalog[{i}] 알 수 없는 등급 {tier!r}")
            continue
        cum = int(c.get("cumCount") or 0)
        pct = float(c.get("cumPct") or 0)
        if cum <= 0:
            fail(f"[{label}] catalog[{i}] {c.get('seriesId')}/{c.get('step')} cumCount 0명")
        if pct > bands[tier] + 1e-9:
            fail(f"[{label}] catalog[{i}] {c.get('seriesId')}/{c.get('step')} {tier} 밴드 초과 {pct}%")
        if c.get("frozen"):
            frozen_n += 1
        tiers_by_series.setdefault(str(c.get("seriesId")), []).append(tier)
    for sid, tiers in tiers_by_series.items():
        for a, b in zip(tiers, tiers[1:]):
            if a == b:
                fail(f"[{label}] {sid} 사다리 내 동일 등급 연속 배치: {a}")
    if frozen_n != 19:
        fail(f"[{label}] frozen 토큰이 {frozen_n}개입니다 (한 경기 19토큰 필요)")
    seasons_meta = meta.get("seasons") if isinstance(meta.get("seasons"), dict) else {}
    pm = load_json(GAMES / "players_meta.json", "players_meta.json")
    if isinstance(pm, dict):
        if int(meta.get("totalPlayers") or 0) != len(pm):
            fail(f"[{label}] meta.totalPlayers {meta.get('totalPlayers')} ≠ players_meta {len(pm)}명")
        import hashlib as _hashlib

        order_hash = _hashlib.sha256("|".join(pm.keys()).encode("utf-8")).hexdigest()
        pi = meta.get("playerIndex") if isinstance(meta.get("playerIndex"), dict) else {}
        if pi.get("orderHash") != order_hash:
            fail(f"[{label}] meta.playerIndex.orderHash 가 players_meta.json 키 순서와 다릅니다 — 재빌드 필요")
        max_idx = len(pm)
    else:
        max_idx = int(meta.get("totalPlayers") or 0)
    if int(seasons_meta.get("completedMax") or 0) != 2026:
        fail(f"[{label}] meta.seasons.completedMax 가 2026 이 아닙니다: {seasons_meta.get('completedMax')!r}")
    if int(seasons_meta.get("current") or 0) < int(seasons_meta.get("completedMax") or 0):
        fail(f"[{label}] meta.seasons.current 가 completedMax 보다 작습니다")
    # players: [tokenIdx, value] · 계열당 최고 등급 1개 · 등급 내림차순
    tier_by_token = [str(c.get("tier")) for c in catalog if isinstance(c, dict)]
    rank = {"도전": 0, "정예": 1, "전설": 2, "신화": 3}
    players = data.get("players") if isinstance(data.get("players"), dict) else {}
    awarded = 0
    for key, rows in players.items():
        try:
            idx = int(key)
        except (TypeError, ValueError):
            fail(f"[{label}] players 키 '{key}' 가 정수가 아닙니다")
            continue
        if not (0 <= idx < max_idx):
            fail(f"[{label}] players 키 {idx} 가 players_meta 범위 밖입니다")
            continue
        if not isinstance(rows, list):
            fail(f"[{label}] players[{key}] 가 배열이 아닙니다")
            continue
        seen_series = set()
        prev_rank = 99
        for tok in rows:
            if not isinstance(tok, list) or len(tok) != 2:
                fail(f"[{label}] players[{key}] 토큰 형식 오류")
                continue
            ti = int(tok[0])
            if not (0 <= ti < len(catalog)):
                fail(f"[{label}] players[{key}] tokenIdx {ti} 범위 밖")
                continue
            sid = str(catalog[ti].get("seriesId"))
            if sid in seen_series:
                fail(f"[{label}] players[{key}] 계열 '{sid}' 에 토큰 2개")
            seen_series.add(sid)
            r = rank.get(tier_by_token[ti], -1)
            if r > prev_rank:
                fail(f"[{label}] players[{key}] 토큰이 등급 내림차순이 아닙니다")
            prev_rank = r
            awarded += 1
    counts = meta.get("counts") if isinstance(meta.get("counts"), dict) else {}
    if int(counts.get("badgeHolders") or 0) != len(players):
        fail(f"[{label}] meta.counts.badgeHolders {counts.get('badgeHolders')} ≠ players {len(players)}")
    if int(counts.get("tokensAwarded") or 0) != awarded:
        fail(f"[{label}] meta.counts.tokensAwarded {counts.get('tokensAwarded')} ≠ 실제 {awarded}")
    # seasonal
    seasonal = data.get("seasonal") if isinstance(data.get("seasonal"), dict) else {}
    scat = meta.get("seasonalCatalog") if isinstance(meta.get("seasonalCatalog"), list) else []
    league_names = meta.get("leagueNames") if isinstance(meta.get("leagueNames"), list) else []
    if len(scat) != 24:
        fail(f"[{label}] meta.seasonalCatalog 가 {len(scat)}토큰입니다 (24토큰 필요)")
    if any("토요" in str(n) for n in league_names):
        fail(f"[{label}] meta.leagueNames 에 토요리그가 있습니다")
    s_records = 0
    for key, rows in seasonal.items():
        if not isinstance(rows, list):
            fail(f"[{label}] seasonal[{key}] 가 배열이 아닙니다")
            continue
        for r in rows:
            if not isinstance(r, list) or len(r) != 4:
                fail(f"[{label}] seasonal[{key}] 행 형식 오류")
                continue
            y, li, si, _v = r
            if int(y) > 2026:
                fail(f"[{label}] seasonal[{key}] 에 진행 중 시즌 {y} 업적이 있습니다")
            if not (0 <= int(li) < len(league_names)):
                fail(f"[{label}] seasonal[{key}] leagueIdx {li} 범위 밖")
            if not (0 <= int(si) < len(scat)):
                fail(f"[{label}] seasonal[{key}] seasonalTokenIdx {si} 범위 밖")
            s_records += 1
    if int(counts.get("seasonalRecords") or 0) != s_records:
        fail(f"[{label}] meta.counts.seasonalRecords {counts.get('seasonalRecords')} ≠ 실제 {s_records}")
    if s_records != 1573:
        fail(f"[{label}] 시즌 업적 {s_records}건 (1,573건 필요)")
    # titles
    titles = data.get("titles") if isinstance(data.get("titles"), dict) else {}
    title_cat = {str(c.get("id")) for c in (meta.get("titleCatalog") or []) if isinstance(c, dict)}
    if len(title_cat) != 15:
        fail(f"[{label}] meta.titleCatalog 가 {len(title_cat)}부문입니다 (15부문 필요)")
    for bad in ("hld", "hr_otf", "hr_g"):
        if bad in title_cat:
            fail(f"[{label}] meta.titleCatalog 에 제거 부문 '{bad}' 이 있습니다")
    t_records = 0
    years_seen = set()
    for key, rows in titles.items():
        if not isinstance(rows, list):
            fail(f"[{label}] titles[{key}] 가 배열이 아닙니다")
            continue
        for r in rows:
            if not isinstance(r, list) or len(r) != 3:
                fail(f"[{label}] titles[{key}] 행 형식 오류")
                continue
            y, lg, cat = int(r[0]), str(r[1]), str(r[2])
            if lg not in ("북원", "영서"):
                fail(f"[{label}] titles[{key}] 리그 {lg!r} 가 북원/영서가 아닙니다")
            if cat not in title_cat:
                fail(f"[{label}] titles[{key}] 부문 {cat!r} 이 titleCatalog 에 없습니다")
            if y > 2026:
                fail(f"[{label}] titles[{key}] 에 진행 중 시즌 {y} 타이틀이 있습니다")
            years_seen.add(y)
            t_records += 1
    if int(counts.get("titles") or 0) != t_records or t_records != 542:
        fail(f"[{label}] 타이틀 {t_records}건 (542건 필요 · meta.counts {counts.get('titles')})")
    if 2010 not in years_seen:
        fail(f"[{label}] titles 에 2010 북원 타이틀이 없습니다")
    if 2011 not in years_seen:
        pass
    # authority
    authority = data.get("authority") if isinstance(data.get("authority"), dict) else {}
    multi_hof = 0
    for key, a in authority.items():
        if not isinstance(a, dict):
            fail(f"[{label}] authority[{key}] 가 객체가 아닙니다")
            continue
        hof = a.get("hof")
        if not isinstance(hof, list):
            fail(f"[{label}] authority[{key}].hof 가 배열이 아닙니다")
            continue
        for h in hof:
            if not isinstance(h, dict) or h.get("side") not in ("bat", "pit") or not isinstance(h.get("rank"), int):
                fail(f"[{label}] authority[{key}].hof 항목 형식 오류")
        if len(hof) > 1:
            multi_hof += 1
        if not isinstance(a.get("gg"), int) or not isinstance(a.get("tripleCrown"), bool):
            fail(f"[{label}] authority[{key}] gg/tripleCrown 형식 오류")
    if sum(len(a.get("hof") or []) for a in authority.values() if isinstance(a, dict)) != 20:
        fail(f"[{label}] authority.hof 헌액 20인 합계 불일치")
    if multi_hof != 3:
        fail(f"[{label}] authority.hof 중복 헌액(길이 2) {multi_hof}명 (3명 필요)")
    # 크기 예산(원본 ≤200KB)
    try:
        size = (GAMES / "player_badges_v2_1.json").stat().st_size
        if size > 200 * 1024:
            fail(f"[{label}] 원본 크기 {size / 1024:.1f}KB > 200KB 예산")
    except OSError:
        pass
    if not any(e.startswith(f"[{label}]") for e in errors):
        checked.append(
            f"{label}: V2.1 69계열·141토큰(동결 19) · 보유자 {len(players)}명 · 수여 {awarded}개 · "
            f"시즌 업적 {s_records}건 · 타이틀 {t_records}건 · authority {len(authority)}명"
        )
    # SSOT 타이틀 교차 검사 — build_hall_of_fame · build_gym_leaders · build_badges_v2_1 100% 일치
    rules = _title_rules()
    if rules:
        aliases: dict[str, str] = {}
        alias_path = Path(__file__).resolve().parent.parent / "config" / "player-aliases.json"
        if alias_path.exists():
            try:
                aliases = json.loads(alias_path.read_text(encoding="utf-8")).get("aliases", {}) or {}
            except Exception:  # noqa: BLE001
                aliases = {}

        def _resolve(pid: Any) -> str:
            raw = str(pid or "")
            return aliases.get(raw, raw)

        b_rows = load_json(DATA / "batter_seasons.json", "batter_seasons.json") or []
        p_rows = load_json(DATA / "pitcher_seasons.json", "pitcher_seasons.json") or []
        _check_ssot_titles(rules, b_rows if isinstance(b_rows, list) else [], p_rows if isinstance(p_rows, list) else [], _resolve)


# ---------------------------------------------------------------------------
# 2027 경기일정 (games/schedule_upcoming.json)
#   · 공개 전 초기 상태(games: [])도 정상 통과한다.
#   · 구장은 현재 운영 중인 태장 2~4구장만 허용 — 태장 1구장·우산구장 등은 즉시 실패.
# ---------------------------------------------------------------------------
SCHEDULE_SEASON = 2027


def check_schedule_upcoming() -> None:
    """2027 경기일정 (games/schedule_upcoming.json) — SSOT 는 fetch_upcoming_schedule.validate_payload.

    · 공개 전 초기 상태(games: [])도 정상 통과한다.
    · 구장은 현재 운영 중인 태장 2~4구장만 허용 — 태장 1구장·우산구장 등은 즉시 실패.
    · forfeit(몰수)은 점수 미표기(None) 허용 · completed 는 양 팀 점수 필수.
    """
    label = "games/schedule_upcoming.json"
    data = load_json(GAMES / "schedule_upcoming.json", label)
    if data is None:
        return
    if not isinstance(data, dict):
        fail(f"[{label}] 최상위가 객체가 아닙니다")
        return

    import fetch_upcoming_schedule as schedule_fetch  # 같은 scripts/ — SSOT 검증기

    for err in schedule_fetch.validate_payload(data, SCHEDULE_SEASON):
        fail(f"[{label}] {err}")

    if not any(e.startswith(f"[{label}]") for e in errors):
        games = data.get("games") or []
        if games:
            checked.append(
                f"{label}: {SCHEDULE_SEASON} 일정 {len(games)}경기 · 태장 2~4구장 전용 · 스키마 OK"
            )
        else:
            checked.append(f"{label}: {SCHEDULE_SEASON} 일정 공지 대기(0경기) · 스키마 OK")



# ---------------------------------------------------------------------------
# 경기 박스스코어 · 개인 게임로그 경량 샤드 (games/boxscores_{연도}.json) — V3 E-02
#   · 2026+ 시즌만(19시즌 전체 공개 금지) · 시즌별 1개 파일.
#   · schema(필드 배열 길이) · meta.season == 파일 연도 · 선수 인덱스 · 사이드 0/1 ·
#     점수 == 이닝 스코어 합 · ip_str == outs//3 . outs%3(.3 금지) · 원천 재집계(build_game_logs) 완전 일치.
# ---------------------------------------------------------------------------
GAME_BOXSCORE_MIN_SEASON = 2026


def check_game_boxscores() -> None:
    paths = sorted(GAMES.glob("boxscores_*.json"))
    if not paths:
        fail(
            "[games/boxscores] 시즌 샤드 파일이 없습니다 — scripts/build_game_logs.py 를 실행하세요"
        )
        return

    import build_game_logs as bgl

    for path in paths:
        label = f"games/{path.name}"
        m = re.match(r"^boxscores_(\d{4})\.json$", path.name)
        if not m:
            fail(f"[{label}] 파일 이름이 boxscores_YYYY.json 형식이 아닙니다")
            continue
        year = int(m.group(1))
        if year < GAME_BOXSCORE_MIN_SEASON:
            fail(
                f"[{label}] 시즌 {year} 은 최소 시즌 {GAME_BOXSCORE_MIN_SEASON} 미만입니다 (19시즌 전체 공개 금지)"
            )
        if is_excluded_season(year):
            fail(f"[{label}] 제외 시즌 {year} 샤드가 남아 있습니다")

        data = load_json(path, label)
        if not isinstance(data, dict):
            if data is not None:
                fail(f"[{label}] 최상위가 객체가 아닙니다")
            continue
        meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
        if str(meta.get("season")) != str(year):
            fail(f"[{label}] meta.season 이 파일 연도({year})와 다릅니다: {meta.get('season')!r}")
        fields = meta.get("fields") if isinstance(meta.get("fields"), dict) else {}
        for key in ("game", "player", "bat", "pit"):
            if not isinstance(fields.get(key), list) or not fields.get(key):
                fail(f"[{label}] meta.fields.{key} 가 비어 있습니다")
        if any(e.startswith(f"[{label}]") for e in errors):
            continue

        game_fields = [str(x) for x in fields["game"]]
        player_fields = [str(x) for x in fields["player"]]
        bat_fields = [str(x) for x in fields["bat"]]
        pit_fields = [str(x) for x in fields["pit"]]
        gi = {name: i for i, name in enumerate(game_fields)}
        bi = {name: i for i, name in enumerate(bat_fields)}
        pi = {name: i for i, name in enumerate(pit_fields)}
        need_game = {"game_id", "date", "league", "stadium", "away", "home", "away_score", "home_score", "away_innings", "home_innings", "ff"}
        need_bat = {"side", "p", "ab", "pa", "h", "hr", "rbi", "r", "bb", "so", "sb", "hbp"}
        need_pit = {"side", "p", "outs", "ip_str", "er", "r", "h", "bb", "so", "dec"}
        if not need_game <= set(gi):
            fail(f"[{label}] game 필드 누락: {sorted(need_game - set(gi))}")
            continue
        if not need_bat <= set(bi):
            fail(f"[{label}] bat 필드 누락: {sorted(need_bat - set(bi))}")
            continue
        if not need_pit <= set(pi):
            fail(f"[{label}] pit 필드 누락: {sorted(need_pit - set(pi))}")
            continue

        players = data.get("players") if isinstance(data.get("players"), list) else []
        games = data.get("games") if isinstance(data.get("games"), list) else []
        bat = data.get("bat") if isinstance(data.get("bat"), dict) else {}
        pit = data.get("pit") if isinstance(data.get("pit"), dict) else {}
        if not players or not games:
            fail(f"[{label}] players/games 가 비어 있습니다")
            continue

        pids: set[str] = set()
        for p in players:
            if not isinstance(p, list) or len(p) != len(player_fields) or not str(p[0] or "").strip():
                fail(f"[{label}] players 항목 형식이 올바르지 않습니다: {p!r}")
                break
            if str(p[0]) in pids:
                fail(f"[{label}] players 에 중복 player_id: {p[0]}")
                break
            pids.add(str(p[0]))

        game_map: dict[str, list] = {}
        for row in games:
            if not isinstance(row, list) or len(row) != len(game_fields):
                fail(f"[{label}] games 행 길이가 필드 수({len(game_fields)})와 다릅니다")
                break
            gid = str(row[gi["game_id"]])
            if gid in game_map:
                fail(f"[{label}] games 에 중복 game_id: {gid}")
                break
            game_map[gid] = row
            if not str(row[gi["date"]] or ""):
                fail(f"[{label}] {gid} date 가 비어 있습니다")
            if not str(row[gi["away"]] or "") or not str(row[gi["home"]] or ""):
                fail(f"[{label}] {gid} 양 팀 이름이 비어 있습니다")
            if int(row[gi["ff"]] or 0) not in (0, 1):
                fail(f"[{label}] {gid} ff 값이 0/1 이 아닙니다: {row[gi['ff']]!r}")
            for side_key, score_key, inn_key in (
                ("away", "away_score", "away_innings"),
                ("home", "home_score", "home_innings"),
            ):
                inn = row[gi[inn_key]]
                if not isinstance(inn, list):
                    fail(f"[{label}] {gid} {inn_key} 가 배열이 아닙니다")
                    continue
                score = row[gi[score_key]]
                if score is not None and int(score) != sum(int(x) for x in inn if x is not None):
                    fail(
                        f"[{label}] {gid} {side_key} 점수({score}) ≠ 이닝 스코어 합"
                        f"({sum(int(x) for x in inn if x is not None)})"
                    )
                if any(x is not None and not isinstance(x, int) for x in inn):
                    fail(f"[{label}] {gid} {inn_key} 에 정수가 아닌 값이 있습니다")

        def check_rows(group: dict, kind: str, fields_list: list[str], idx: dict[str, int], need: set[str]) -> int:
            total = 0
            for gid, rows in group.items():
                if gid not in game_map:
                    fail(f"[{label}] {kind}[{gid}] 가 games 에 없는 game_id 입니다")
                    continue
                if not isinstance(rows, list):
                    fail(f"[{label}] {kind}[{gid}] 가 배열이 아닙니다")
                    continue
                for row in rows:
                    total += 1
                    if not isinstance(row, list) or len(row) != len(fields_list):
                        fail(f"[{label}] {kind}[{gid}] 행 길이가 필드 수({len(fields_list)})와 다릅니다")
                        return total
                    if row[idx["side"]] not in (0, 1):
                        fail(f"[{label}] {kind}[{gid}] side 값이 0/1 이 아닙니다: {row[idx['side']]!r}")
                    p = row[idx["p"]]
                    if not isinstance(p, int) or not (0 <= p < len(players)):
                        fail(f"[{label}] {kind}[{gid}] 선수 인덱스가 범위 밖입니다: {p!r}")
                    for key in ("ab", "pa", "h", "hr", "rbi", "r", "bb", "so", "sb", "hbp") if kind == "bat" else ("outs", "er", "r", "h", "bb", "so"):
                        val = row[idx[key]]
                        if val is not None and (not isinstance(val, int) or val < 0):
                            fail(f"[{label}] {kind}[{gid}] {key} 값이 음수·비정수입니다: {val!r}")
                    if kind == "pit":
                        outs = row[idx["outs"]]
                        ip_text = str(row[idx["ip_str"]])
                        expect = f"{int(outs) // 3}.{int(outs) % 3}"
                        if ip_text != expect or ip_text.endswith(".3"):
                            fail(
                                f"[{label}] pit[{gid}] ip_str({ip_text!r}) 가 outs({outs}) 기반 표기 {expect!r} 와 다릅니다"
                            )
            return total

        bat_n = check_rows(bat, "bat", bat_fields, bi, need_bat)
        pit_n = check_rows(pit, "pit", pit_fields, pi, need_pit)

        counts = meta.get("counts") if isinstance(meta.get("counts"), dict) else {}
        expect_counts = {"games": len(games), "players": len(players), "bat": bat_n, "pit": pit_n}
        if counts and any(counts.get(k) != v for k, v in expect_counts.items()):
            fail(f"[{label}] meta.counts 가 실제와 다릅니다: {counts} ≠ {expect_counts}")

        # 원천(data/out/games) 재집계 결과와 완전 일치 — 파생 데이터가 원천과 어긋나면 실패.
        try:
            src = bgl.build_season(year)
        except Exception as exc:  # noqa: BLE001
            fail(f"[{label}] 원천 재집계 실패: {exc}")
            continue
        for key in ("players", "games", "bat", "pit"):
            if data.get(key) != src.get(key):
                fail(f"[{label}] {key} 가 원천 재집계 결과와 다릅니다")

        if not any(e.startswith(f"[{label}]") for e in errors):
            checked.append(
                f"{label}: {year} 시즌 {len(games)}경기 · {len(players)}명 · "
                f"타자 {bat_n}행 · 투수 {pit_n}행 · 원천 재집계 일치 · ip_str OK(0~2)"
            )


def main() -> int:
    check_schedule_upcoming()
    check_gold_glove()
    check_player_badges()
    check_lineup_defense()
    check_wrapped_2026()
    check_official_seasons()
    check_sharded_data()
    check_player_splits()
    check_game_ml_fixes()
    check_hall_of_fame()
    check_gym_leaders()
    check_player_badges_v2_1()
    check_game_boxscores()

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
