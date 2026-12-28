#!/usr/bin/env python3
"""게임원 공식 팀 로고 → WONJU.GG 자체 저장 (public/emblems/*.webp + manifest.json).

배경
  · CSP(`img-src 'self'`) 때문에 외부 file.gameone.kr 를 hotlink 하지 않는다.
  · `public/data/games/clubs.json` 의 최신 팀 로고 URL(latest_emblem_url)을 내려받아
    디자인은 그대로 두고 96×96 WebP 로만 가볍게 줄여 `public/emblems/{club_id}.webp` 로 저장한다.
  · 빈 이미지(blank_symbol) · 다운로드 실패 · 깨진 이미지는 건너뛰고 매핑하지 않는다.
  · 로고가 없는 팀은 UI 가 팀 이니셜 원형 배지로 자동 폴백한다.

사용
  python3 scripts/sync_team_emblems.py                 # 2026 활성 팀 기준 (기본)
  python3 scripts/sync_team_emblems.py --seasons 2026,2027
  python3 scripts/sync_team_emblems.py --dry-run       # 다운로드·검증만, 파일 쓰지 않음

주간 배치에서 2027 신생 팀이 clubs.json 에 새로 생기면 이 스크립트를 다시 실행한다.
"""

from __future__ import annotations

import argparse
import io
import json
import re
import ssl
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    print("Pillow 패키지가 필요합니다: pip install Pillow", file=sys.stderr)
    raise SystemExit(1)

ROOT = Path(__file__).resolve().parents[1]
CLUBS_PATH = ROOT / "public" / "data" / "games" / "clubs.json"
EMBLEM_DIR = ROOT / "public" / "emblems"
MANIFEST_PATH = EMBLEM_DIR / "manifest.json"

DEFAULT_SEASONS = (2026,)
SOURCE_URL = "https://www.gameone.kr/league/?lig_idx=146"
EMBLEM_SIZE = 96
REQUEST_DELAY_SEC = 0.4
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
KST = timezone(timedelta(hours=9))

PLACEHOLDER_URL_MARKERS = ("blank_symbol", "noimage", "no_image", "default_symbol")


def make_ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    try:
        ctx.set_ciphers("DEFAULT@SECLEVEL=1")
    except ssl.SSLError:
        pass
    return ctx


def normalize_team_key(name: str) -> str:
    """팀명 매칭용 키 — 소문자 + 공백·문장부호 제거."""
    return re.sub(r"[\s\-_.·()/]+", "", str(name or "").strip().lower())


def fetch_bytes(url: str, timeout: float) -> tuple[bytes, str]:
    if url.startswith("//"):
        url = "https:" + url
    elif url.startswith("/"):
        url = "https://www.gameone.kr" + url
    req = Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            "Referer": SOURCE_URL,
        },
    )
    with urlopen(req, context=make_ssl_context(), timeout=timeout) as res:
        return res.read(), str(res.headers.get("Content-Type") or "")


def is_blank_image(img: Image.Image) -> bool:
    """단색·거의 빈 이미지인지 판정한다 (로고 대신 빈 자리표시 이미지 거르기)."""
    small = img.convert("RGBA").resize((16, 16))
    pixels = list(getattr(small, "get_flattened_data", small.getdata)())
    total = len(pixels)
    opaque = [(r, g, b) for r, g, b, a in pixels if a > 16]
    if len(opaque) / total < 0.02:
        return True
    buckets: dict[tuple[int, int, int], int] = {}
    for r, g, b in opaque:
        key = (r // 16, g // 16, b // 16)
        buckets[key] = buckets.get(key, 0) + 1
    dominant = max(buckets.values())
    if dominant / len(opaque) >= 0.985:
        return True
    # 흰색·검은색 한 가지로만 채워진 자리표시 이미지
    white_like = sum(1 for r, g, b in opaque if r >= 245 and g >= 245 and b >= 245)
    if white_like / len(opaque) >= 0.985:
        return True
    black_like = sum(1 for r, g, b in opaque if r <= 10 and g <= 10 and b <= 10)
    return black_like / len(opaque) >= 0.985


def to_webp(img: Image.Image, size: int = EMBLEM_SIZE, quality: int = 82) -> bytes:
    """원본 디자인 유지 — 비율 유지 리사이즈 후 투명 캔버스 중앙 배치."""
    rgba = img.convert("RGBA")
    rgba.thumbnail((size, size), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    offset = ((size - rgba.width) // 2, (size - rgba.height) // 2)
    canvas.paste(rgba, offset, rgba)
    buf = io.BytesIO()
    canvas.save(buf, format="WEBP", quality=quality, method=6)
    return buf.getvalue()


def active_clubs(clubs: dict[str, Any], seasons: tuple[int, ...]) -> list[dict[str, Any]]:
    season_strs = {str(s) for s in seasons}
    out: list[dict[str, Any]] = []
    for club_id, club in clubs.items():
        seen = {str(s) for s in (club.get("seasons_seen") or [])}
        if not (seen & season_strs):
            continue
        out.append(
            {
                "clubId": str(club.get("club_id") or club_id),
                "name": str(club.get("latest_name") or "").strip(),
                "names": [str(n).strip() for n in (club.get("names_seen") or []) if str(n).strip()],
                "url": str(club.get("latest_emblem_url") or "").strip(),
            }
        )
    out.sort(key=lambda c: (c["name"], c["clubId"]))
    return out


def build_manifest(
    downloaded: list[dict[str, Any]],
    skipped: list[dict[str, Any]],
    seasons: tuple[int, ...],
) -> dict[str, Any]:
    clubs_map: dict[str, Any] = {}
    name_buckets: dict[str, list[str]] = {}
    for entry in downloaded:
        cid = entry["clubId"]
        clubs_map[cid] = {
            "clubId": cid,
            "name": entry["name"],
            "names": entry["names"],
            "src": f"/emblems/{cid}.webp",
            "width": EMBLEM_SIZE,
            "height": EMBLEM_SIZE,
            "bytes": entry["bytes"],
        }
        for nm in [entry["name"], *entry["names"]]:
            key = normalize_team_key(nm)
            if not key:
                continue
            bucket = name_buckets.setdefault(key, [])
            if cid not in bucket:
                bucket.append(cid)
    name_index: dict[str, str] = {}
    ambiguous: dict[str, list[str]] = {}
    for key, ids in name_buckets.items():
        if len(ids) == 1:
            name_index[key] = ids[0]
        else:
            ambiguous[key] = ids
    return {
        "version": 1,
        "season": seasons[-1] if seasons else None,
        "seasons": list(seasons),
        "updatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "size": EMBLEM_SIZE,
        "source": "gameone.kr clubs.json latest_emblem_url → 96x96 webp (원본 디자인 유지)",
        "count": len(clubs_map),
        "clubs": clubs_map,
        "nameIndex": name_index,
        "ambiguousNames": ambiguous,
        "skipped": skipped,
    }


def run(seasons: tuple[int, ...], dry_run: bool, timeout: float) -> int:
    if not CLUBS_PATH.exists():
        print(f"[error] clubs.json 이 없습니다: {CLUBS_PATH}", file=sys.stderr)
        return 1
    clubs = json.loads(CLUBS_PATH.read_text(encoding="utf-8"))
    targets = active_clubs(clubs, seasons)
    print(f"[target] 시즌 {','.join(map(str, seasons))} 활성 팀 {len(targets)}개")

    downloaded: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    total_bytes = 0

    for idx, club in enumerate(targets):
        cid, name, url = club["clubId"], club["name"], club["url"]
        if not url:
            skipped.append({"clubId": cid, "name": name, "reason": "no_url"})
            print(f"  · skip {cid} {name} — 로고 URL 없음")
            continue
        if any(marker in url.lower() for marker in PLACEHOLDER_URL_MARKERS):
            skipped.append({"clubId": cid, "name": name, "reason": "blank_symbol", "url": url})
            print(f"  · skip {cid} {name} — blank_symbol")
            continue
        if idx > 0:
            time.sleep(REQUEST_DELAY_SEC)
        try:
            raw, content_type = fetch_bytes(url, timeout)
        except (HTTPError, URLError, TimeoutError, OSError) as exc:
            skipped.append({"clubId": cid, "name": name, "reason": "download_failed", "url": url})
            print(f"  · skip {cid} {name} — 다운로드 실패 ({exc})")
            continue
        if len(raw) < 64:
            skipped.append({"clubId": cid, "name": name, "reason": "too_small", "url": url})
            print(f"  · skip {cid} {name} — 파일이 너무 작음 ({len(raw)}B)")
            continue
        try:
            img = Image.open(io.BytesIO(raw))
            img.load()
        except Exception as exc:  # noqa: BLE001
            skipped.append({"clubId": cid, "name": name, "reason": "broken_image", "url": url})
            print(f"  · skip {cid} {name} — 이미지 깨짐 ({exc})")
            continue
        if min(img.width, img.height) < 8:
            skipped.append({"clubId": cid, "name": name, "reason": "too_small_image", "url": url})
            print(f"  · skip {cid} {name} — 이미지 크기 {img.width}x{img.height}")
            continue
        if is_blank_image(img):
            skipped.append({"clubId": cid, "name": name, "reason": "blank_image", "url": url})
            print(f"  · skip {cid} {name} — 빈 이미지")
            continue
        webp = to_webp(img)
        out_path = EMBLEM_DIR / f"{cid}.webp"
        if not dry_run:
            EMBLEM_DIR.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(webp)
        total_bytes += len(webp)
        downloaded.append(
            {
                "clubId": cid,
                "name": name,
                "names": club["names"],
                "bytes": len(webp),
                "sourceType": content_type,
            }
        )
        print(f"  ✓ {cid} {name} — {img.width}x{img.height} {img.format} → {len(webp):,}B webp")

    manifest = build_manifest(downloaded, skipped, seasons)
    if dry_run:
        print(
            f"[dry-run] 저장 가능 {len(downloaded)}개 · 건너뜀 {len(skipped)}개 · 총 {total_bytes:,}B (파일 미기록)"
        )
        return 0

    EMBLEM_DIR.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 더 이상 활성 시즌에 없는 팀의 오래된 파일 정리 (manifest 에 없는 *.webp)
    keep = {f"{cid}.webp" for cid in manifest["clubs"]}
    removed = 0
    for path in EMBLEM_DIR.glob("*.webp"):
        if path.name not in keep:
            path.unlink()
            removed += 1

    print(
        f"[write] public/emblems — 로고 {len(downloaded)}개 · 총 {total_bytes:,}B · "
        f"건너뜀 {len(skipped)}개 · 정리 {removed}개 · manifest.json 갱신"
    )
    if manifest["ambiguousNames"]:
        print(f"[note] 이름이 겹치는 팀(자동 매칭 제외, club_id 필드로만 매칭): {manifest['ambiguousNames']}")
    if skipped:
        print("[skipped] " + ", ".join(f"{s['clubId']}({s['name']}) {s['reason']}" for s in skipped))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="게임원 팀 로고를 96×96 WebP 로 자체 저장 (public/emblems)")
    parser.add_argument(
        "--seasons",
        default=",".join(map(str, DEFAULT_SEASONS)),
        help="활성 팀 기준 시즌 목록 (쉼표 구분 · 기본 2026)",
    )
    parser.add_argument("--dry-run", action="store_true", help="다운로드·검증만 하고 파일을 쓰지 않음")
    parser.add_argument("--timeout", type=float, default=20.0, help="요청 타임아웃 초 (기본 20)")
    args = parser.parse_args()
    try:
        seasons = tuple(int(s.strip()) for s in args.seasons.split(",") if s.strip())
    except ValueError:
        parser.error("--seasons 는 쉼표로 구분한 연도 숫자여야 합니다")
    if not seasons:
        parser.error("--seasons 가 비어 있습니다")
    return run(seasons, args.dry_run, args.timeout)


if __name__ == "__main__":
    raise SystemExit(main())
