#!/usr/bin/env python3
"""Shard large static JSON payloads for fast mobile loading (WONJU.GG).

Outputs (committed under public/data so GitHub Pages serves them statically):

1) Season bundles split per year
   - source: public/data/web/seasons_recent.json + public/data/web/seasons_archive.json
     (already-stripped records; the two legacy bundles are kept for old clients and
      scripts such as build_lineup_defense.py)
   - public/data/web/seasons/{year}.json   : {"year", "cutoffYear", "b": [...], "p": [...]}
   - public/data/web/seasons/index.json    : tiny manifest — years/latestYear/cutoffYear/counts
   - public/data/web/seasons/players.json  : lightweight directory — playerYears (id -> {B,P} years)
                                             + players rows for search/selection UI
     Row format: [id, name, type("B"|"P"), latestYear, latestTeam, backNumber|null, teams?]

2) Spray summary sharded by player id prefix (first 2 chars, lowercase)
   - source: public/data/games/spray_summary.json (kept as-is; produced by parse_boxscore_html.py)
   - public/data/games/spray/{prefix}.json : {"<playerId>": {"<season|career>": bucket, ...}, ...}

The website fetches only the shard(s) / year file(s) it actually needs, so opening a
profile no longer downloads the whole 8.5MB spray summary or the 9.4MB archive bundle.

Failure policy (Fail-Closed)
- 제외 시즌(EXCLUDED_SEASONS, 현재 없음) 혼입 / recent·archive 연도 겹침 / spray_summary 누락(기존 샤드 존재 시) /
  빈 spray_summary → 예외로 중단하고 기존 산출물을 깨지 않는다.
- 쓰기는 `write_if_changed_atomic()` — 내용이 같으면 건드리지 않고, 다르면 `.tmp → os.replace()`.
- 구형 파일 삭제는 새 파일 쓰기가 모두 끝난 뒤에만 수행한다.

Usage:
    python3 scripts/build_sharded_data.py
"""

from __future__ import annotations

import json
import math
import os
import re
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
PUB_DATA = ROOT / "public" / "data"
WEB_DIR = PUB_DATA / "web"
SEASONS_DIR = WEB_DIR / "seasons"
GAMES_DIR = PUB_DATA / "games"
SPRAY_SRC = GAMES_DIR / "spray_summary.json"
SPRAY_DIR = GAMES_DIR / "spray"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"
DEFAULT_CUTOFF_YEAR = 2025
SPRAY_PREFIX_LEN = 2
#: 제외 시즌 — 2008~2026 19개 시즌 연속 공식 기록이 있어 현재 제외 시즌이 없다.
EXCLUDED_YEARS: frozenset[int] = frozenset()


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def dump_compact(payload: Any) -> str:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def write_if_changed_atomic(path: Path, text: str) -> bool:
    """내용이 기존 파일과 같으면 아무것도 하지 않고 False, 갱신 시 원자적 교체 후 True."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        try:
            if path.read_text(encoding="utf-8") == text:
                return False
        except (OSError, UnicodeDecodeError):
            pass
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)
    return True


def normalize_back_number(value: Any) -> int | float | None:
    """domain.ts normalizeBackNumber 와 동일: 유한수 & 0 초과만 인정, 그 외 null.

    bool(True/False)은 숫자로 취급하지 않는다 (float(True) == 1.0 오탐 차단).
    """
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(n) or n <= 0:
        return None
    return int(n) if n.is_integer() else n


def _safe_spray_prefix(player_id: Any) -> str:
    """타구 샤드 파일명 방어 — 소문자 a-z0-9_ 만 허용하고 2자로 패딩."""
    raw = str(player_id)[:SPRAY_PREFIX_LEN].lower()
    prefix = re.sub(r"[^a-z0-9_]", "_", raw)
    if len(prefix) < SPRAY_PREFIX_LEN:
        prefix = prefix.ljust(SPRAY_PREFIX_LEN, "_")
    return prefix


# ---------------------------------------------------------------------------
# 1) 연도별 시즌 번들 + 인덱스 + 선수 디렉터리
# ---------------------------------------------------------------------------
def build_seasons() -> tuple[dict[str, Any], dict[int, dict[str, list[Any]]]]:
    recent = load_json(WEB_DIR / "seasons_recent.json")
    archive = load_json(WEB_DIR / "seasons_archive.json")
    if not isinstance(recent, dict) or not isinstance(archive, dict):
        raise RuntimeError("seasons_recent.json / seasons_archive.json 최상위가 객체가 아닙니다.")

    cutoff_raw = recent.get("cutoffYear", archive.get("cutoffYear", DEFAULT_CUTOFF_YEAR))
    cutoff = int(cutoff_raw) if isinstance(cutoff_raw, (int, float)) and not isinstance(cutoff_raw, bool) else DEFAULT_CUTOFF_YEAR

    recent_rows = {
        "b": recent.get("b") or [],
        "p": recent.get("p") or [],
    }
    archive_rows = {
        "b": archive.get("b") or [],
        "p": archive.get("p") or [],
    }

    def years_of(rows_by_key: dict[str, list[Any]]) -> set[int]:
        yrs: set[int] = set()
        for rows in rows_by_key.values():
            for row in rows:
                if not isinstance(row, dict) or row.get("season") is None:
                    continue
                try:
                    yrs.add(int(row.get("season")))
                except (TypeError, ValueError):
                    continue
        return yrs

    recent_years = years_of(recent_rows)
    archive_years = years_of(archive_rows)
    overlap = sorted(recent_years & archive_years)
    if overlap:
        raise RuntimeError(
            f"seasons_recent.json 과 seasons_archive.json 의 연도가 겹칩니다: {overlap} — 한 시즌은 한쪽에만 있어야 합니다."
        )
    excluded_hit = sorted((recent_years | archive_years) & EXCLUDED_YEARS)
    if excluded_hit:
        raise RuntimeError(f"제외 시즌 {excluded_hit} 이(가) 시즌 번들에 섞여 있습니다.")

    buckets: dict[int, dict[str, list[Any]]] = {}

    def push(key: str, rows: list[Any]) -> None:
        for row in rows:
            if not isinstance(row, dict) or row.get("season") is None:
                continue
            try:
                year = int(row.get("season"))
            except (TypeError, ValueError):
                continue
            if year in EXCLUDED_YEARS:
                continue
            bucket = buckets.setdefault(year, {"b": [], "p": []})
            bucket[key].append(row)

    # recent(latest 2 seasons) 먼저, archive(나머지) 나중 — 각 연도 내부 레코드 순서는 원본 유지
    push("b", recent_rows["b"])
    push("p", recent_rows["p"])
    push("b", archive_rows["b"])
    push("p", archive_rows["p"])

    if not buckets:
        raise RuntimeError("시즌 번들에 레코드가 없습니다.")

    SEASONS_DIR.mkdir(parents=True, exist_ok=True)
    years = sorted(buckets.keys(), reverse=True)
    counts: dict[str, list[int]] = {}
    written: set[str] = {"index.json", "players.json"}

    for year in years:
        payload = {
            "year": year,
            "cutoffYear": cutoff,
            "b": buckets[year]["b"],
            "p": buckets[year]["p"],
        }
        fname = f"{year}.json"
        write_if_changed_atomic(SEASONS_DIR / fname, dump_compact(payload))
        written.add(fname)
        counts[str(year)] = [len(payload["b"]), len(payload["p"])]

    index = {
        "version": 1,
        "cutoffYear": cutoff,
        "latestYear": years[0],
        "years": years,
        "counts": counts,
    }
    write_if_changed_atomic(SEASONS_DIR / "index.json", dump_compact(index))

    # 새 파일을 모두 쓴 뒤에만 잔여 구형 연도 파일을 정리한다 (선삭제 금지)
    for old in SEASONS_DIR.glob("*.json"):
        if old.name not in written:
            old.unlink()

    return index, buckets


def build_players(index: dict[str, Any], buckets: dict[int, dict[str, list[Any]]]) -> dict[str, Any]:
    aliases: dict[str, str] = {}
    if ALIAS_PATH.exists():
        aliases = load_json(ALIAS_PATH).get("aliases", {}) or {}

    def resolve(player_id: str) -> str:
        return aliases.get(player_id, player_id)

    player_years: dict[str, dict[str, set[int]]] = {}
    entries: dict[tuple[str, str], list[dict[str, Any]]] = {}
    teams_by_key: dict[tuple[str, str], set[str]] = {}

    for year in sorted(buckets.keys()):
        for type_key, field in (("B", "b"), ("P", "p")):
            for row in buckets[year][field]:
                pid_raw = row.get("player_id")
                if not pid_raw:
                    continue
                pid = resolve(str(pid_raw))
                py = player_years.setdefault(pid, {})
                py.setdefault(type_key, set()).add(year)
                entries.setdefault((type_key, pid), []).append(row)
                team = str(row.get("team") or "").strip()
                if team:
                    teams_by_key.setdefault((type_key, pid), set()).add(team)

    player_years_out: dict[str, dict[str, list[int]]] = {}
    for pid in sorted(player_years.keys()):
        by_type = player_years[pid]
        player_years_out[pid] = {
            type_key: sorted(set(by_type[type_key]), reverse=True) for type_key in sorted(by_type.keys())
        }

    players: list[list[Any]] = []
    for (type_key, pid), records in sorted(entries.items()):
        volume_key = "pa" if type_key == "B" else "outs"

        def sort_key(r: dict[str, Any]) -> tuple[int, int, int]:
            return (
                -int(r.get("season") or 0),
                -int(r.get("g") or 0),
                -int(r.get(volume_key) or 0),
            )

        ordered = sorted(records, key=sort_key)
        top = ordered[0]
        name = str(top.get("name") or "")
        team = str(top.get("team") or top.get("club_id") or "팀 정보 없음")

        back_number: int | float | None = None
        for r in ordered:
            back_number = normalize_back_number(r.get("back_number"))
            if back_number is not None:
                break
        if back_number is None:
            # domain.ts group*Seasons: seasons 에 번호가 없으면 첫 레코드의 번호로 폴백
            back_number = normalize_back_number(records[0].get("back_number"))

        latest_year = int(top.get("season") or 0)
        row: list[Any] = [pid, name, type_key, latest_year, team, back_number]
        teams = sorted(teams_by_key.get((type_key, pid), set()))
        if len(teams) > 1:
            # 검색에서 과거 소속팀 이름도 찾을 수 있도록 team 히스토리(2개 이상일 때만) 포함
            row.append(teams)
        players.append(row)

    # 결정적 정렬: 최신 연도 desc → 이름 → 역할(B/P) → pid
    players.sort(key=lambda r: (-int(r[3]), str(r[1] or ""), str(r[2] or ""), str(r[0] or "")))

    payload = {
        "version": 1,
        "cutoffYear": index["cutoffYear"],
        "playerYears": player_years_out,
        "players": players,
    }
    write_if_changed_atomic(SEASONS_DIR / "players.json", dump_compact(payload))
    return payload


# ---------------------------------------------------------------------------
# 2) 타구 방향(스프레이) 요약 — 선수 ID 첫 2자 샤드
# ---------------------------------------------------------------------------
def build_spray_shards() -> dict[str, Any]:
    existing_shards = sorted(SPRAY_DIR.glob("*.json")) if SPRAY_DIR.exists() else []
    if not SPRAY_SRC.exists():
        if existing_shards:
            raise RuntimeError(
                f"spray_summary.json 이 없는데 기존 샤드 {len(existing_shards)}개가 있습니다 — "
                "깨진 원천으로 샤드를 덮어쓰지 않도록 중단합니다."
            )
        print(f"spray_summary.json 없음 — 기존 샤드도 없어 샤드 생성을 건너뜁니다: {SPRAY_SRC}")
        return {"shards": 0, "players": 0, "bytes": 0}

    spray = load_json(SPRAY_SRC)
    if not isinstance(spray, dict):
        raise RuntimeError("spray_summary.json 최상위가 객체가 아닙니다.")
    if not spray:
        raise RuntimeError("spray_summary.json 이 비어 있습니다 ({}) — 기존 샤드를 덮어쓰지 않습니다.")

    shards: dict[str, dict[str, Any]] = {}
    for player_id, value in spray.items():
        prefix = _safe_spray_prefix(player_id)
        shards.setdefault(prefix, {})[player_id] = value

    SPRAY_DIR.mkdir(parents=True, exist_ok=True)
    total_bytes = 0
    written: set[str] = set()
    for prefix in sorted(shards.keys()):
        text = dump_compact(shards[prefix])
        fname = f"{prefix}.json"
        write_if_changed_atomic(SPRAY_DIR / fname, text)
        written.add(fname)
        total_bytes += len(text.encode("utf-8"))

    # 쓰기 완료 후에만 잔여 구형 샤드 정리
    for old in SPRAY_DIR.glob("*.json"):
        if old.name not in written:
            old.unlink()

    return {"shards": len(shards), "players": len(spray), "bytes": total_bytes}


def main() -> int:
    try:
        index, buckets = build_seasons()
        players = build_players(index, buckets)
        spray_stats = build_spray_shards()
    except Exception as exc:  # noqa: BLE001 - Fail-Closed: 기존 산출물 유지하고 exit 1
        print(f"❌ build_sharded_data 중단: {exc}", file=sys.stderr)
        return 1

    season_bytes = sum((SEASONS_DIR / f"{y}.json").stat().st_size for y in index["years"])
    index_bytes = (SEASONS_DIR / "index.json").stat().st_size
    players_bytes = (SEASONS_DIR / "players.json").stat().st_size
    latest_year = index["latestYear"]
    latest_bytes = (SEASONS_DIR / f"{latest_year}.json").stat().st_size
    print(
        f"Seasons split: {len(index['years'])} files ({season_bytes/1024:.1f}KB), "
        f"latest={latest_year} ({latest_bytes/1024:.1f}KB), "
        f"index={index_bytes/1024:.1f}KB, players={players_bytes/1024:.1f}KB ({len(players['players'])} entries)"
    )
    print(
        f"Spray shards: {spray_stats['shards']} files, {spray_stats['players']} players, "
        f"{spray_stats['bytes']/1024:.1f}KB"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
