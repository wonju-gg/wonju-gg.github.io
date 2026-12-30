#!/usr/bin/env python3
"""Build lightweight split JSON bundles for fast initial page boot on GitHub Pages.

Reads cleaned public/data/batter_seasons.json & pitcher_seasons.json.
Writes compact stripped bundles into public/data/web/:
  - seasons_recent.json   (latest 2 seasons: cutoffYear = maxSeason - 1 .. maxSeason)
  - seasons_archive.json  (every remaining season < cutoffYear, 2008~2026 연속 19시즌)

Then runs build_sharded_data.main() (per-year season files · players directory · spray shards).
`build_sharded_data` 실패 시 전체를 실패(exit 1)로 처리한다 (Fail-Closed, 무음 무시 금지).
"""

from __future__ import annotations

import gzip
import json
import os
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
PUB_DATA = ROOT / "public" / "data"
OUT_GAMES = ROOT / "data" / "out" / "games"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"
WEB_DIR = PUB_DATA / "web"
GAME_INDEX_PATH = ROOT / "data" / "raw" / "schedule" / "game_index.json"
OUT_INDEX_PATH = OUT_GAMES / "index.json"

#: 제외 시즌 — 2008~2026 19개 시즌은 모두 공식 기록이 있어 현재 제외 시즌이 없다.
EXCLUDED_SEASONS: frozenset[str] = frozenset()

#: 기본 박스스코어 완비 시즌 (game_index / index.json 이 없을 때만 사용하는 폴백)
BASE_FULL_HR_SEASONS: frozenset[str] = frozenset(
    {"2008", "2009", "2010", "2011", "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"}
)


def resolve_full_hr_seasons(
    game_index_path: Path | None = None,
    out_index_path: Path | None = None,
) -> set[str]:
    """박스스코어 파싱이 완비된 시즌 집합."""
    gi_path = game_index_path or GAME_INDEX_PATH
    oi_path = out_index_path or OUT_INDEX_PATH
    base = set(BASE_FULL_HR_SEASONS)
    if not gi_path.exists() or not oi_path.exists():
        return base - EXCLUDED_SEASONS
    try:
        sched = json.loads(gi_path.read_text(encoding="utf-8")).get("seasons", {})
        parsed = json.loads(oi_path.read_text(encoding="utf-8")).get("game_counts", {})
    except (ValueError, OSError):
        return base - EXCLUDED_SEASONS
    full: set[str] = set()
    for yr, s_info in (sched or {}).items():
        if str(yr) in EXCLUDED_SEASONS:
            continue
        s_cnt = len(s_info.get("game_ids") or s_info.get("games") or {})
        try:
            p_cnt = int(parsed.get(yr) or 0)
        except (TypeError, ValueError):
            p_cnt = 0
        if s_cnt > 0 and p_cnt >= s_cnt:
            full.add(str(yr))
    return (full or base) - EXCLUDED_SEASONS


def load_hr_breakdown() -> dict[tuple[str, str, str], tuple[int, int]]:
    fp = OUT_GAMES / "hr_breakdown.json"
    if not fp.exists():
        return {}
    aliases: dict[str, str] = {}
    if ALIAS_PATH.exists():
        aliases = json.loads(ALIAS_PATH.read_text(encoding="utf-8")).get("aliases", {}) or {}
    raw = json.loads(fp.read_text(encoding="utf-8"))
    out: dict[tuple[str, str, str], list[int]] = {}
    for k, val in raw.items():
        parts = k.split("|", 2)
        if len(parts) != 3:
            continue
        pid, yr, fam = parts
        if yr in EXCLUDED_SEASONS:
            continue
        rpid = aliases.get(pid, pid)
        cur = out.setdefault((rpid, yr, fam), [0, 0])
        cur[0] += int(val.get("otf") or 0)
        cur[1] += int(val.get("g") or 0)
    return {k: (v[0], v[1]) for k, v in out.items()}


def _fam_of(league_name: str) -> str:
    lg = str(league_name or "")
    if "북원" in lg:
        return "북원"
    if "영서" in lg:
        return "영서"
    if "토요" in lg:
        return "토요"
    return lg


def strip_batter(
    r: dict[str, Any],
    hr_map: dict[tuple[str, str, str], tuple[int, int]],
    aliases: dict[str, str],
    full_hr_seasons: set[str] | frozenset[str] = BASE_FULL_HR_SEASONS,
) -> dict[str, Any]:
    out = {k: v for k, v in r.items() if k not in ("source_files", "league_id", "target_league_id")}
    q = out.get("qualification")
    if isinstance(q, dict):
        out["qualification"] = {
            "required_pa": q.get("required_pa"),
            "qualified": q.get("qualified"),
        }
    raw_hr = out.get("hr")
    if raw_hr is None:
        # null → 0 치환 금지: 홈런 원천이 결측이면 장외/그라운드 분리도 기록하지 않는다.
        return out
    try:
        hr_total = int(raw_hr)
    except (TypeError, ValueError):
        return out

    yr = str(out.get("season") or "")
    pid = aliases.get(str(out.get("player_id") or ""), str(out.get("player_id") or ""))
    fam = _fam_of(str(out.get("league_name") or ""))
    key = (pid, yr, fam)
    if key in hr_map:
        otf, g_cnt = hr_map[key]
        total = otf + g_cnt
        if total == 0:
            if hr_total == 0 and yr in full_hr_seasons:
                out["hr_otf"] = 0
                out["hr_g"] = 0
        elif total <= hr_total:
            # 분리 집계가 시즌 홈런 합계 안이면 그대로 기록
            out["hr_otf"] = otf
            out["hr_g"] = g_cnt
        # total > hr_total: 이적·포스트시즌 혼입 등으로 불일치 — 잘못 클램핑하지 않고 기록 보류
    elif hr_total == 0 and yr in full_hr_seasons:
        out["hr_otf"] = 0
        out["hr_g"] = 0
    return out


def strip_pitcher(r: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in r.items() if k not in ("source_files", "league_id", "target_league_id")}
    q = out.get("qualification")
    if isinstance(q, dict):
        out["qualification"] = {
            "required_outs": q.get("required_outs"),
            "qualified": q.get("qualified"),
            "min_appearances": q.get("min_appearances"),
            "era_eligible": q.get("era_eligible"),
        }
    return out


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def _valid_year(row: Any) -> int | None:
    """행의 시즌이 유효한 정수이고 제외 시즌(EXCLUDED_SEASONS)이 아니면 그 해를 돌려준다."""
    if not isinstance(row, dict):
        return None
    raw = row.get("season")
    if raw is None or isinstance(raw, bool):
        return None
    try:
        yr = int(raw)
    except (TypeError, ValueError):
        return None
    if str(yr) in EXCLUDED_SEASONS or yr < 2000:
        return None
    return yr


def main() -> int:
    batters_raw = json.loads((PUB_DATA / "batter_seasons.json").read_text(encoding="utf-8"))
    pitchers_raw = json.loads((PUB_DATA / "pitcher_seasons.json").read_text(encoding="utf-8"))
    if not isinstance(batters_raw, list) or not isinstance(pitchers_raw, list):
        print("❌ seasons JSON 최상위가 배열이 아닙니다 — 번들 생성을 중단합니다.", file=sys.stderr)
        return 1

    batters = [r for r in batters_raw if _valid_year(r) is not None]
    pitchers = [r for r in pitchers_raw if _valid_year(r) is not None]
    dropped_b = len(batters_raw) - len(batters)
    dropped_p = len(pitchers_raw) - len(pitchers)
    if not batters or not pitchers:
        print(
            f"❌ 유효 레코드 0건 (batters={len(batters)}, pitchers={len(pitchers)}) — 기존 번들을 덮어쓰지 않습니다.",
            file=sys.stderr,
        )
        return 1

    max_season = max(int(r["season"]) for r in batters + pitchers)
    cutoff_year = max_season - 1  # 항상 최신 2개 시즌 (예: 2026 → 2025~2026)
    full_hr_seasons = resolve_full_hr_seasons()
    hr_map = load_hr_breakdown()
    aliases: dict[str, str] = {}
    if ALIAS_PATH.exists():
        aliases = json.loads(ALIAS_PATH.read_text(encoding="utf-8")).get("aliases", {}) or {}

    rec_b = [strip_batter(r, hr_map, aliases, full_hr_seasons) for r in batters if int(r["season"]) >= cutoff_year]
    rec_p = [strip_pitcher(r) for r in pitchers if int(r["season"]) >= cutoff_year]
    arc_b = [strip_batter(r, hr_map, aliases, full_hr_seasons) for r in batters if int(r["season"]) < cutoff_year]
    arc_p = [strip_pitcher(r) for r in pitchers if int(r["season"]) < cutoff_year]

    recent_payload = {"cutoffYear": cutoff_year, "b": rec_b, "p": rec_p}
    archive_payload = {"cutoffYear": cutoff_year, "b": arc_b, "p": arc_p}

    rec_txt = json.dumps(recent_payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    arc_txt = json.dumps(archive_payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    _atomic_write_text(WEB_DIR / "seasons_recent.json", rec_txt)
    _atomic_write_text(WEB_DIR / "seasons_archive.json", arc_txt)

    rec_gz = len(gzip.compress(rec_txt.encode("utf-8")))
    arc_gz = len(gzip.compress(arc_txt.encode("utf-8")))
    print(
        f"Web bundles ready (cutoffYear={cutoff_year}, maxSeason={max_season}, dropped rows b={dropped_b} p={dropped_p}): "
        f"seasons_recent={len(rec_txt)/1024:.1f}KB (gzip {rec_gz/1024:.1f}KB, b={len(rec_b)}, p={len(rec_p)}), "
        f"seasons_archive={len(arc_txt)/1024:.1f}KB (gzip {arc_gz/1024:.1f}KB, b={len(arc_b)}, p={len(arc_p)})"
    )

    # 연도별 시즌 번들 · 선수 디렉터리 · 타구 샤드도 함께 갱신 — 실패 시 Fail-Closed(return 1)
    try:
        scripts_dir = str(Path(__file__).resolve().parent)
        if scripts_dir not in sys.path:
            sys.path.insert(0, scripts_dir)
        import build_sharded_data  # same scripts/ directory

        rc = build_sharded_data.main()
    except Exception as exc:  # noqa: BLE001 - 샤드 갱신 실패를 무음 처리하지 않는다
        print(f"❌ build_sharded_data 단계 실패: {exc}", file=sys.stderr)
        return 1
    if rc not in (0, None):
        print(f"❌ build_sharded_data 단계 실패 (exit {rc})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
