#!/usr/bin/env python3
"""Optionally download one batter HTML page into data/raw for local parsing."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "data" / "raw" / "batter_remote.html"
MAX_BYTES = 15 * 1024 * 1024


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", help="HTML URL; defaults to GAMEONE_BATTER_URL")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    url = args.url or os.environ.get("GAMEONE_BATTER_URL")
    if not url:
        print("GAMEONE_BATTER_URL is unset; no download performed. Local HTML files remain usable.")
        return 0
    if urlparse(url).scheme not in {"http", "https"}:
        parser.error("URL must use http or https.")

    request = Request(url, headers={"User-Agent": "won-hope.github.io local data importer"})
    try:
        with urlopen(request, timeout=30) as response:
            content = response.read(MAX_BYTES + 1)
    except (OSError, URLError) as error:
        print(f"Download failed: {error}", file=sys.stderr)
        return 1

    if len(content) > MAX_BYTES:
        print(f"Download exceeds the {MAX_BYTES}-byte limit.", file=sys.stderr)
        return 1

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(content)
    print(f"Saved HTML: {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
