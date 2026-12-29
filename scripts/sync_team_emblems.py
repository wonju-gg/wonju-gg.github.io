#!/usr/bin/env python3
"""게임원 공식 팀 로고 → WONJU.GG 자체 저장 (public/emblems/*.webp + manifest.json).

배경
  · CSP(`img-src 'self'`) 때문에 외부 file.gameone.kr 를 hotlink 하지 않는다.
  · `public/data/games/clubs.json` 의 최신 팀 로고 URL(latest_emblem_url)을 내려받아
    디자인은 그대로 두고 96×96 WebP 로만 가볍게 줄여 `public/emblems/{club_id}.webp` 로 저장한다.
  · 빈 이미지(blank_symbol) · 다운로드 실패 · 깨진 이미지는 건너뛰고 매핑하지 않는다.
  · 로고가 없는 팀은 UI 가 팀 이니셜 원형 배지로 자동 폴백한다.

하드닝 (2026-12-29)
  · 다운로드 실패 시 기존 정상 `.webp`·manifest 항목을 **보존**한다 (삭제하던 버그 차단).
  · 유효 로고가 0건이면 Fail-Closed — 기존 파일·manifest 를 건드리지 않고 exit 1.
  · `sourceUrl`이 기존 manifest 항목과 같고 파일이 있으면 재다운로드 없이 캐시 재사용.
  · 내용이 동일하면 manifest.json 을 다시 쓰지 않는다(noop · updatedAt 유지) · 원자적 쓰기(.tmp → os.replace).
  · `--prune` 를 명시했을 때만 더 이상 활성 시즌에 없는 팀의 오래된 .webp 를 정리한다 (기본 실행은 삭제 0).
  · 투명 배경 위 단색·소수 색 로고는 정상 로고로 인정한다 (단색 자리표시 오탐 방지).

사용
  python3 scripts/sync_team_emblems.py                 # 2026 활성 팀 기준 (기본)
  python3 scripts/sync_team_emblems.py --seasons 2026,2027
  python3 scripts/sync_team_emblems.py --dry-run       # 다운로드·검증만, 파일 쓰지 않음
  python3 scripts/sync_team_emblems.py --prune         # + 비활성 팀의 오래된 .webp 정리(옵트인)

주간 배치에서 2027 신생 팀이 clubs.json 에 새로 생기면 이 스크립트를 다시 실행한다.
"""

from __future__ import annotations

import argparse
import io
import json
import os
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
#: 투명 비율이 이 값보다 낮으면(캔버스 대부분이 투명) '빈 이미지'로 본다.
EMPTY_OPAQUE_RATIO = 0.02
#: 이 값 이상 불투명하게 꽉 찬 이미지에서만 단색·흰색·검은색 자리표시 판정을 한다.
#: 그 미만이면 투명 배경 위 단색 로고(정상)로 인정한다.
SOLID_CANVAS_OPAQUE_RATIO = 0.95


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
    """단색·거의 빈 이미지인지 판정한다 (로고 대신 빈 자리표시 이미지 거르기).

    투명 배경 위에 단색/소수 색 마크만 있는 정상 로고는 빈 이미지로 보지 않는다 —
    캔버스가 거의 다 불투명하게 한 가지 색으로 꽉 찬 경우에만 자리표시로 판정한다.
    """
    small = img.convert("RGBA").resize((16, 16))
    pixels = list(getattr(small, "get_flattened_data", small.getdata)())
    total = len(pixels)
    if total == 0:
        return True
    opaque = [(r, g, b) for r, g, b, a in pixels if a > 16]
    opaque_ratio = len(opaque) / total
    if opaque_ratio < EMPTY_OPAQUE_RATIO:
        return True
    if opaque_ratio < SOLID_CANVAS_OPAQUE_RATIO:
        return False  # 투명 여백이 있는 로고(단색 포함) = 정상
    buckets: dict[tuple[int, int, int], int] = {}
    for r, g, b in opaque:
        key = (r // 16, g // 16, b // 16)
        buckets[key] = buckets.get(key, 0) + 1
    dominant = max(buckets.values())
    if dominant / len(opaque) >= 0.985:
        return True
    # 흰색·검은색 한 가지로만 캔버스를 꽉 채운 자리표시 이미지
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
        if not isinstance(club, dict):
            continue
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
    entries: list[dict[str, Any]],
    skipped: list[dict[str, Any]],
    seasons: tuple[int, ...],
) -> dict[str, Any]:
    clubs_map: dict[str, Any] = {}
    name_buckets: dict[str, list[str]] = {}
    for entry in entries:
        cid = entry["clubId"]
        clubs_map[cid] = {
            "clubId": cid,
            "name": entry["name"],
            "names": entry["names"],
            "src": f"/emblems/{cid}.webp",
            "width": EMBLEM_SIZE,
            "height": EMBLEM_SIZE,
            "bytes": entry["bytes"],
            "sourceUrl": entry.get("sourceUrl") or "",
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


def load_existing_manifest() -> dict[str, Any] | None:
    if not MANIFEST_PATH.exists():
        return None
    try:
        data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:  # noqa: BLE001
        return None


def write_bytes_atomic(path: Path, data: bytes) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def write_text_atomic(path: Path, text: str) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def _manifest_content(doc: dict[str, Any] | None) -> dict[str, Any] | None:
    """updatedAt 을 제외한 내용 비교용 사본."""
    if not isinstance(doc, dict):
        return None
    return {k: v for k, v in doc.items() if k != "updatedAt"}


def run(seasons: tuple[int, ...], dry_run: bool, timeout: float, prune: bool = False) -> int:
    if not CLUBS_PATH.exists():
        print(f"[error] clubs.json 이 없습니다: {CLUBS_PATH}", file=sys.stderr)
        return 1
    try:
        clubs = json.loads(CLUBS_PATH.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        print(f"[error] clubs.json 을 읽지 못했습니다: {exc}", file=sys.stderr)
        return 1
    if not isinstance(clubs, dict):
        print("[error] clubs.json 형식이 올바르지 않습니다.", file=sys.stderr)
        return 1
    targets = active_clubs(clubs, seasons)
    print(f"[target] 시즌 {','.join(map(str, seasons))} 활성 팀 {len(targets)}개")
    if not targets:
        print("[guard] 활성 팀 0개 — 기존 파일/manifest 를 건드리지 않습니다 (Fail-Closed)", file=sys.stderr)
        return 1

    existing_manifest = load_existing_manifest()
    existing_clubs = existing_manifest.get("clubs") if isinstance(existing_manifest, dict) else None
    if not isinstance(existing_clubs, dict):
        existing_clubs = {}

    entries: dict[str, dict[str, Any]] = {}
    skipped: list[dict[str, Any]] = []
    cached = 0
    downloaded_new = 0
    total_bytes = 0

    for idx, club in enumerate(targets):
        cid, name, url = club["clubId"], club["name"], club["url"]
        out_path = EMBLEM_DIR / f"{cid}.webp"
        prev = existing_clubs.get(cid) if isinstance(existing_clubs.get(cid), dict) else None
        prev_file_ok = out_path.exists() and out_path.stat().st_size > 0

        def keep_existing(reason: str, extra: dict[str, Any] | None = None) -> None:
            """실패/건너뜀 — 기존 정상 파일·manifest 항목이 있으면 그대로 보존한다."""
            rec: dict[str, Any] = {"clubId": cid, "name": name, "reason": reason}
            if extra:
                rec.update(extra)
            skipped.append(rec)
            if prev is not None and prev_file_ok:
                entries[cid] = {
                    "clubId": cid,
                    "name": str(prev.get("name") or name),
                    "names": prev.get("names") or club["names"],
                    "bytes": int(prev.get("bytes") or out_path.stat().st_size),
                    "sourceUrl": str(prev.get("sourceUrl") or ""),
                }
                print(f"  · keep {cid} {name} — {reason} (기존 파일 보존)")
            else:
                print(f"  · skip {cid} {name} — {reason}")

        if not url:
            keep_existing("no_url")
            continue
        if any(marker in url.lower() for marker in PLACEHOLDER_URL_MARKERS):
            keep_existing("blank_symbol", {"url": url})
            continue
        # sourceUrl 증분 캐시: 같은 URL + 정상 파일이면 재다운로드하지 않는다
        if prev is not None and prev_file_ok and str(prev.get("sourceUrl") or "") == url:
            cached += 1
            size = out_path.stat().st_size
            total_bytes += size
            entries[cid] = {
                "clubId": cid,
                "name": name or str(prev.get("name") or ""),
                "names": club["names"] or prev.get("names") or [],
                "bytes": size,
                "sourceUrl": url,
            }
            print(f"  · cache {cid} {name} — 변경 없음 ({size:,}B)")
            continue
        if idx > 0:
            time.sleep(REQUEST_DELAY_SEC)
        try:
            raw, content_type = fetch_bytes(url, timeout)
        except (HTTPError, URLError, TimeoutError, OSError) as exc:
            keep_existing("download_failed", {"url": url})
            print(f"      ({exc})")
            continue
        if len(raw) < 64:
            keep_existing("too_small", {"url": url})
            continue
        try:
            img = Image.open(io.BytesIO(raw))
            img.load()
        except Exception:  # noqa: BLE001
            keep_existing("broken_image", {"url": url})
            continue
        if min(img.width, img.height) < 8:
            keep_existing("too_small_image", {"url": url})
            continue
        if is_blank_image(img):
            keep_existing("blank_image", {"url": url})
            continue
        webp = to_webp(img)
        if not dry_run:
            EMBLEM_DIR.mkdir(parents=True, exist_ok=True)
            write_bytes_atomic(out_path, webp)
        total_bytes += len(webp)
        downloaded_new += 1
        entries[cid] = {
            "clubId": cid,
            "name": name,
            "names": club["names"],
            "bytes": len(webp),
            "sourceUrl": url,
        }
        print(f"  ✓ {cid} {name} — {img.width}x{img.height} {img.format} → {len(webp):,}B webp")

    if not entries or (downloaded_new == 0 and cached == 0):
        # 유효 로고 0건(신규 다운로드 0 · 캐시 재사용 0) → Fail-Closed: 기존 파일·manifest 절대 건드리지 않음
        print(
            f"[guard] 유효 로고 0건 (건너뜀/보존 {len(skipped)}개) — 기존 파일/manifest 보존 · Fail-Closed 종료",
            file=sys.stderr,
        )
        return 1

    manifest = build_manifest(list(entries.values()), skipped, seasons)
    same_as_existing = _manifest_content(existing_manifest) == _manifest_content(manifest)

    if dry_run:
        print(
            f"[dry-run] 저장 가능 {downloaded_new}개 · 캐시 {cached}개 · 건너뜀/보존 {len(skipped)}개 · "
            f"총 {total_bytes:,}B (파일 미기록)"
        )
        return 0

    removed = 0
    if prune:
        keep = {f"{cid}.webp" for cid in manifest["clubs"]}
        for path in EMBLEM_DIR.glob("*.webp"):
            if path.name not in keep:
                path.unlink()
                removed += 1
    elif any(p.name not in {f"{cid}.webp" for cid in manifest["clubs"]} for p in EMBLEM_DIR.glob("*.webp")):
        print("[note] 비활성 팀의 오래된 .webp 가 있습니다 — 정리는 --prune 를 명시했을 때만 수행")

    if same_as_existing:
        print(
            f"[noop] 변경 없음 — 로고 {len(entries)}개(신규 {downloaded_new} · 캐시 {cached}) · "
            f"건너뜀/보존 {len(skipped)}개 · manifest.json 무수정"
            + (f" · 정리 {removed}개" if prune else "")
        )
        return 0

    EMBLEM_DIR.mkdir(parents=True, exist_ok=True)
    write_text_atomic(MANIFEST_PATH, json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")

    print(
        f"[write] public/emblems — 로고 {len(entries)}개(신규 {downloaded_new} · 캐시 {cached}) · 총 {total_bytes:,}B · "
        f"건너뜀/보존 {len(skipped)}개 · 정리 {removed}개 · manifest.json 갱신"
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
    parser.add_argument("--prune", action="store_true", help="활성 시즌에 없는 오래된 .webp 정리 (옵트인 · 기본 삭제 0)")
    parser.add_argument("--timeout", type=float, default=20.0, help="요청 타임아웃 초 (기본 20)")
    args = parser.parse_args()
    try:
        seasons = tuple(int(s.strip()) for s in args.seasons.split(",") if s.strip())
    except ValueError:
        parser.error("--seasons 는 쉼표로 구분한 연도 숫자여야 합니다")
    if not seasons:
        parser.error("--seasons 가 비어 있습니다")
    return run(seasons, args.dry_run, args.timeout, prune=args.prune)


if __name__ == "__main__":
    raise SystemExit(main())
