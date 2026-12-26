#!/usr/bin/env python3
"""WONJU.GG 데이터 파이프라인 진입점.

  python3 scripts/pipeline.py --check     # 파일 수정 없이 무결성+계약+manifest 해시 검사 (exit 0/1)
  python3 scripts/pipeline.py --manifest  # public/data/manifest.json 생성/갱신
  python3 scripts/pipeline.py --all       # 의존성 순서대로 전체 빌드 → 검사 → manifest

`--all` 의존성 순서
  build_game_ml.py → build_gold_glove.py → build_badges.py → build_lineup_defense.py
  → build_wrapped_2026.py → build_player_splits.py → build_recent_form.py
  → build_hall_of_fame.py → check_data_integrity.py → --manifest

참고: `build_tier_snapshot.py`(티어 변동 스냅샷 → public/data/tier_snapshot_prev.json)는
  `--all` 에 넣지 않는다 — 새 경기 데이터를 덮어쓰기 **전에** 실행해 직전 상태를 저장해야
  하므로 주간 배치에서 파싱 전에 따로 호출한다.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.contracts import (  # noqa: E402
    CONTRACTS,
    contract_counts,
    contract_violations,
    file_schema_version,
    get_path,
)
from core.loader import DATA, EXCLUDED_SEASONS  # noqa: E402

MANIFEST_PATH = DATA / "manifest.json"
KST = timezone(timedelta(hours=9))

#: `--all` 의존성 순서 (build_game_ml → gold_glove → badges → lineup_defense → wrapped → splits → recent_form → hall_of_fame)
BUILD_ORDER: tuple[str, ...] = (
    "build_game_ml.py",
    "build_gold_glove.py",
    "build_badges.py",
    "build_lineup_defense.py",
    "build_wrapped_2026.py",
    "build_player_splits.py",
    "build_recent_form.py",
    "build_hall_of_fame.py",
)


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fp:
        for chunk in iter(lambda: fp.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def build_manifest() -> int:
    """public/data/manifest.json 생성/갱신."""
    now = datetime.now(KST).isoformat(timespec="seconds")
    files: dict[str, Any] = {}
    total_bytes = 0
    missing: list[str] = []

    for contract in CONTRACTS:
        path = DATA / contract.path
        if not path.exists():
            missing.append(contract.path)
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        size = path.stat().st_size
        sha = _sha256(path)
        total_bytes += size
        counts: dict[str, int | None] = {}
        for dotted, _minimum in contract.min_counts:
            value = get_path(data, dotted)
            counts[dotted] = len(value) if isinstance(value, (dict, list, tuple, set, str)) else None
        files[contract.path] = {
            "contract": contract.key,
            "path": f"public/data/{contract.path}",
            "size_bytes": size,
            "sha256": sha,
            "schema_version": file_schema_version(contract, data),
            "verified_at": now,
            "excluded_seasons": sorted(contract.excluded_seasons),
            "exclusion_rule": contract.exclusion_rule,
            "counts": counts,
        }

    if missing:
        print(f"❌ manifest 생성 중단 — 파일 없음: {missing}", file=sys.stderr)
        return 1

    manifest = {
        "schema_version": 1,
        "generated_at": now,
        "generated_by": "scripts/pipeline.py --manifest",
        "excluded_seasons": sorted(EXCLUDED_SEASONS),
        "contract_version": "2026-12-24",
        "files": files,
        "summary": {
            "file_count": len(files),
            "total_bytes": total_bytes,
            "counts": contract_counts(DATA),
        },
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        f"✅ manifest 갱신: public/data/manifest.json "
        f"({len(files)}개 파일 · {total_bytes / 1024:.1f}KB · excluded_seasons={sorted(EXCLUDED_SEASONS)})"
    )
    return 0


def _run_integrity() -> tuple[bool, list[str], str]:
    """check_data_integrity.py 를 별도 프로세스로 실행(파일 수정 없음)."""
    proc = subprocess.run(
        [sys.executable, str(SCRIPTS / "check_data_integrity.py")],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
    )
    if proc.returncode == 0:
        return True, [], proc.stdout.strip()
    lines = [ln.strip() for ln in (proc.stderr or proc.stdout or "").splitlines() if ln.strip()]
    # 헤더(❌ …) 와 상세 목록만 남긴다
    errors = [ln.lstrip("- ").strip() for ln in lines if ln.lstrip().startswith("- ") or "❌" in ln]
    return False, errors or lines[-10:], proc.stderr.strip()


def _check_manifest() -> list[str]:
    """manifest.json 의 sha256·size·excluded_seasons 를 현재 파일과 대조한다."""
    errors: list[str] = []
    if not MANIFEST_PATH.exists():
        return ["[manifest] public/data/manifest.json 이 없습니다 — `python3 scripts/pipeline.py --manifest` 필요"]
    try:
        manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        return [f"[manifest] JSON 파싱 실패: {exc}"]

    if sorted(manifest.get("excluded_seasons") or []) != sorted(EXCLUDED_SEASONS):
        errors.append(
            f"[manifest] excluded_seasons 가 {sorted(EXCLUDED_SEASONS)} 가 아닙니다: "
            f"{manifest.get('excluded_seasons')}"
        )

    files = manifest.get("files") if isinstance(manifest.get("files"), dict) else {}
    for contract in CONTRACTS:
        entry = files.get(contract.path)
        label = f"[manifest:{contract.key}]"
        if not isinstance(entry, dict):
            errors.append(f"{label} 항목이 manifest 에 없습니다")
            continue
        path = DATA / contract.path
        if not path.exists():
            errors.append(f"{label} 파일이 없습니다: {contract.path}")
            continue
        size = path.stat().st_size
        if entry.get("size_bytes") != size:
            errors.append(f"{label} size_bytes 불일치 ({entry.get('size_bytes')} → {size}) — manifest 갱신 필요")
        sha = _sha256(path)
        if entry.get("sha256") != sha:
            errors.append(f"{label} sha256 불일치 — 파일 변경 후 manifest 갱신 필요")
        if sorted(entry.get("excluded_seasons") or []) != sorted(contract.excluded_seasons):
            errors.append(
                f"{label} excluded_seasons 불일치 ({entry.get('excluded_seasons')} ≠ {list(contract.excluded_seasons)})"
            )
    return errors


def _failure_labels(errors: list[str]) -> str:
    labels: list[str] = []
    for err in errors:
        if err.startswith("[") and "]" in err:
            label = err[1 : err.index("]")]
        else:
            label = err.split(" ")[0] if err else "unknown"
        if label not in labels:
            labels.append(label)
    return ", ".join(labels) if labels else "unknown"


def run_check() -> int:
    """파일 수정 없이 ① 무결성 ② 계약 ③ manifest 해시를 검사한다."""
    print("▶ pipeline --check (읽기 전용)")

    integrity_ok, integrity_errors, integrity_out = _run_integrity()
    if integrity_ok:
        last = integrity_out.splitlines()[-1].strip() if integrity_out else ""
        print(f"  [1/3] check_data_integrity.py : PASS — {last}")
    else:
        print(f"  [1/3] check_data_integrity.py : FAIL ({len(integrity_errors)}건)")

    contract_errors = contract_violations()
    if contract_errors:
        print(f"  [2/3] contracts ({len(CONTRACTS)}종) : FAIL ({len(contract_errors)}건)")
    else:
        print(f"  [2/3] contracts ({len(CONTRACTS)}종) : PASS")

    manifest_errors = _check_manifest()
    if manifest_errors:
        print(f"  [3/3] manifest.json 해시 대조 : FAIL ({len(manifest_errors)}건)")
    else:
        print("  [3/3] manifest.json 해시 대조 : PASS")

    all_errors = integrity_errors + contract_errors + manifest_errors
    if all_errors:
        print()
        for err in all_errors:
            print(f"  - {err}")
        print()
        print(f"FAIL ❌ pipeline --check — 깨진 계약: {_failure_labels(all_errors)}")
        return 1

    print()
    print(
        f"PASS ✅ pipeline --check — 계약 {len(CONTRACTS)}종 · 무결성 · manifest sha256 일치 "
        f"(excluded_seasons={sorted(EXCLUDED_SEASONS)})"
    )
    return 0


def _run_script(script_name: str) -> bool:
    print(f"▶ {script_name}")
    proc = subprocess.run([sys.executable, str(SCRIPTS / script_name)], cwd=str(ROOT))
    if proc.returncode != 0:
        print(f"❌ {script_name} 실패 (exit {proc.returncode})", file=sys.stderr)
        return False
    return True


def run_all() -> int:
    for script_name in BUILD_ORDER:
        if not _run_script(script_name):
            return 1
    if not _run_script("check_data_integrity.py"):
        return 1
    if build_manifest() != 0:
        return 1
    return run_check()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WONJU.GG 데이터 파이프라인")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--check", action="store_true", help="읽기 전용 검사 (무결성+계약+manifest 해시)")
    group.add_argument("--manifest", action="store_true", help="public/data/manifest.json 생성/갱신")
    group.add_argument("--all", action="store_true", help="의존성 순서대로 전체 빌드 후 검사·manifest")
    args = parser.parse_args(argv)

    if args.check:
        return run_check()
    if args.manifest:
        return build_manifest()
    if args.all:
        return run_all()
    parser.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
