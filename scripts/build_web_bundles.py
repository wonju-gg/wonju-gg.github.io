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
WEB_DIR = PUB_DATA / "web"
RECENT_CUTOFF_YEAR = 2025


def strip_batter(r: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in r.items() if k not in ("source_files", "league_id", "target_league_id")}
    q = out.get("qualification")
    if isinstance(q, dict):
        out["qualification"] = {
            "required_pa": q.get("required_pa"),
            "qualified": q.get("qualified"),
        }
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

    recent_payload = {
        "cutoffYear": RECENT_CUTOFF_YEAR,
        "b": [strip_batter(r) for r in batters if int(r.get("season") or 0) >= RECENT_CUTOFF_YEAR],
        "p": [strip_pitcher(r) for r in pitchers if int(r.get("season") or 0) >= RECENT_CUTOFF_YEAR],
    }
    archive_payload = {
        "cutoffYear": RECENT_CUTOFF_YEAR,
        "b": [strip_batter(r) for r in batters if int(r.get("season") or 0) < RECENT_CUTOFF_YEAR],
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
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
