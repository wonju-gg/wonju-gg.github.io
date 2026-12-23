#!/usr/bin/env python3
"""Build lightweight split JSON bundles for fast initial page boot on GitHub Pages.

Reads cleaned public/data/batter_seasons.json & pitcher_seasons.json.
Writes compact stripped bundles into public/data/web/:
  - seasons_recent.json (2025-2026 seasons for instant boot)
  - seasons_archive.json (2008-2024 seasons streamed immediately after first paint)
"""

from __future__ import annotations

import gzip
import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
PUB_DATA = ROOT / "public" / "data"
OUT_GAMES = ROOT / "data" / "out" / "games"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"
WEB_DIR = PUB_DATA / "web"
RECENT_CUTOFF_YEAR = 2025
GAME_INDEX_PATH = ROOT / "data" / "raw" / "schedule" / "game_index.json"
OUT_INDEX_PATH = OUT_GAMES / "index.json"


def resolve_full_hr_seasons() -> set[str]:
    base = {"2008", "2009", "2010", "2011", "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"}
    if not GAME_INDEX_PATH.exists() or not OUT_INDEX_PATH.exists():
        return base
    sched = json.loads(GAME_INDEX_PATH.read_text(encoding="utf-8")).get("seasons", {})
    parsed = json.loads(OUT_INDEX_PATH.read_text(encoding="utf-8")).get("game_counts", {})
    full: set[str] = set()
    for yr, s_info in sched.items():
        s_cnt = len(s_info.get("game_ids") or s_info.get("games") or {})
        p_cnt = int(parsed.get(yr) or 0)
        if s_cnt > 0 and p_cnt >= s_cnt:
            full.add(str(yr))
    return full or base


FULL_HR_BOXSCORE_SEASONS = resolve_full_hr_seasons()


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
        rpid = aliases.get(pid, pid)
        cur = out.setdefault((rpid, yr, fam), [0, 0])
        cur[0] += int(val.get("otf") or 0)
        cur[1] += int(val.get("g") or 0)
    return {k: (v[0], v[1]) for k, v in out.items()}


def strip_batter(
    r: dict[str, Any],
    hr_map: dict[tuple[str, str, str], tuple[int, int]],
    aliases: dict[str, str],
) -> dict[str, Any]:
    out = {k: v for k, v in r.items() if k not in ("source_files", "league_id", "target_league_id")}
    q = out.get("qualification")
    if isinstance(q, dict):
        out["qualification"] = {
            "required_pa": q.get("required_pa"),
            "qualified": q.get("qualified"),
        }
    hr_total = int(out.get("hr") or 0)
    yr = str(out.get("season") or "")
    pid = aliases.get(str(out.get("player_id") or ""), str(out.get("player_id") or ""))
    lg = str(out.get("league_name") or "")
    fam = "북원" if "북원" in lg else ("영서" if "영서" in lg else ("토요" if "토요" in lg else lg))
    if (pid, yr, fam) in hr_map:
        otf, g_cnt = hr_map[(pid, yr, fam)]
        if 0 < otf + g_cnt <= hr_total:
            out["hr_otf"] = otf
            out["hr_g"] = g_cnt
        elif hr_total == 0 and otf + g_cnt == 0 and yr in FULL_HR_BOXSCORE_SEASONS:
            out["hr_otf"] = 0
            out["hr_g"] = 0
    elif hr_total == 0 and yr in FULL_HR_BOXSCORE_SEASONS:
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
        }
    return out


def main() -> int:
    batters = json.loads((PUB_DATA / "batter_seasons.json").read_text(encoding="utf-8"))
    pitchers = json.loads((PUB_DATA / "pitcher_seasons.json").read_text(encoding="utf-8"))
    hr_map = load_hr_breakdown()
    aliases: dict[str, str] = {}
    if ALIAS_PATH.exists():
        aliases = json.loads(ALIAS_PATH.read_text(encoding="utf-8")).get("aliases", {}) or {}

    recent_payload = {
        "cutoffYear": RECENT_CUTOFF_YEAR,
        "b": [strip_batter(r, hr_map, aliases) for r in batters if int(r.get("season") or 0) >= RECENT_CUTOFF_YEAR],
        "p": [strip_pitcher(r) for r in pitchers if int(r.get("season") or 0) >= RECENT_CUTOFF_YEAR],
    }
    archive_payload = {
        "cutoffYear": RECENT_CUTOFF_YEAR,
        "b": [strip_batter(r, hr_map, aliases) for r in batters if int(r.get("season") or 0) < RECENT_CUTOFF_YEAR],
        "p": [strip_pitcher(r) for r in pitchers if int(r.get("season") or 0) < RECENT_CUTOFF_YEAR],
    }

    WEB_DIR.mkdir(parents=True, exist_ok=True)
    rec_txt = json.dumps(recent_payload, ensure_ascii=False, separators=(",", ":"))
    arc_txt = json.dumps(archive_payload, ensure_ascii=False, separators=(",", ":"))
    (WEB_DIR / "seasons_recent.json").write_text(rec_txt, encoding="utf-8")
    (WEB_DIR / "seasons_archive.json").write_text(arc_txt, encoding="utf-8")

    rec_gz = len(gzip.compress(rec_txt.encode("utf-8")))
    arc_gz = len(gzip.compress(arc_txt.encode("utf-8")))
    print(
        f"Web bundles ready: seasons_recent={len(rec_txt)/1024:.1f}KB (gzip {rec_gz/1024:.1f}KB, "
        f"b={len(recent_payload['b'])}, p={len(recent_payload['p'])}), "
        f"seasons_archive={len(arc_txt)/1024:.1f}KB (gzip {arc_gz/1024:.1f}KB, "
        f"b={len(archive_payload['b'])}, p={len(archive_payload['p'])})"
    )

    # 연도별 시즌 번들 · 선수 디렉터리 · 타구 샤드도 함께 갱신해 둔다
    try:
        import build_sharded_data  # same scripts/ directory

        build_sharded_data.main()
    except Exception as exc:  # noqa: BLE001 - 샤드 갱신 실패는 경고만 남기고 번들 빌드는 성공 처리
        print(f"WARN: build_sharded_data 단계를 건너뛰었습니다: {exc}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
