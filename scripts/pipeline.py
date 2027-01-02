#!/usr/bin/env python3
"""WONJU.GG 데이터 파이프라인 진입점.

  python3 scripts/pipeline.py --check     # 파일 수정 없이 무결성+계약+manifest 해시 검사 (exit 0/1)
  python3 scripts/pipeline.py --manifest  # public/data/manifest.json 생성/갱신
  python3 scripts/pipeline.py --all       # 의존성 순서대로 전체 빌드 → 검사 → manifest
  python3 scripts/pipeline.py --all --include-wrapped  # 2026 Wrapped 도 강제 재빌드
  python3 scripts/pipeline.py --all --skip-officers    # 네트워크 없이(임원 크롤러 건너뜀)

`--all` 의존성 순서
  build_web_bundles.py → build_extras.py → build_game_ml.py → build_lineup_defense.py
  → build_gold_glove.py → build_badges.py
  → build_gym_leaders.py → build_monthly_mvp.py → build_player_splits.py
  → build_recent_form.py → build_game_logs.py → build_hall_of_fame.py
  → build_badges_v2_1.py
  → (옵트인) build_wrapped_2026.py
  → check_data_integrity.py + contracts → build_manifest() → _check_manifest()

  · build_game_logs.py — V3 E-02 경기 박스스코어·개인 게임로그 경량 샤드
    (public/data/games/boxscores_{연도}.json · 2026+ 시즌만 · SHARD_CONTRACTS 로 계약·manifest 추적)

참고
- `build_badges.py`(수비 `def` 배지)와 `build_wrapped_2026.py` 가 `lineup_defense.json` 을
  읽으므로 `build_lineup_defense.py` 는 반드시 `build_badges.py` 보다 먼저 실행한다.
- `build_wrapped_2026.py` 는 2026 시즌 고정 자산이라 기본 `--all` 에서는 돌리지 않는다.
  `--include-wrapped` 를 주거나, `data/out/games/games_2026.json` 이 기존
  `public/data/games/wrapped_2026.json` 보다 최신이면 자동으로 실행한다.
- `build_tier_snapshot.py`(티어 변동 스냅샷 → public/data/tier_snapshot_prev.json)는
  `--all` 에 넣지 않는다 — 새 경기 데이터를 덮어쓰기 **전에** 실행해 직전 상태를 저장해야
  하므로 주간 배치에서 파싱 전에 따로 호출한다.
- 인자 없이 호출하면 사용법을 출력하고 exit 2.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.contracts import (  # noqa: E402
    CONTRACTS,
    SHARD_CONTRACTS,
    SHARD_CONTRACT_BY_KEY,
    contract_counts,
    contract_violations,
    file_schema_version,
    get_path,
    shard_contract_relpaths,
)
from core.loader import DATA, EXCLUDED_SEASONS  # noqa: E402

MANIFEST_PATH = DATA / "manifest.json"
KST = timezone(timedelta(hours=9))
SCRIPT_TIMEOUT_SEC = 300

#: `--all` 의존성 순서 — web_bundles(시즌·선수 샤드) · extras(계보·PO요약·traits) → game_ml
#: → lineup_defense(수비) → gold_glove → badges(def 배지가 lineup_defense 를 읽음)
#: → gym_leaders(시즌 타이틀) → monthly_mvp → player_splits → recent_form → hall_of_fame
BUILD_ORDER: tuple[str, ...] = (
    "build_web_bundles.py",
    "build_extras.py",
    "build_game_ml.py",
    "build_lineup_defense.py",
    "build_gold_glove.py",
    "build_badges.py",
    "build_gym_leaders.py",
    "build_monthly_mvp.py",
    "build_player_splits.py",
    "build_recent_form.py",
    "build_game_logs.py",
    "build_hall_of_fame.py",
    "build_badges_v2_1.py",
)

#: 수학 엔진 (numpy/scipy/scikit-learn 필요) — `--include-math` 옵트인으로 build_game_ml 직전 실행
MATH_SCRIPT = "build_math_lab.py"

#: 2026 시즌 고정 자산 — 옵트인 또는 2026 원천이 더 최신일 때만 실행
WRAPPED_SCRIPT = "build_wrapped_2026.py"

#: 게임원 락커룸 구단 임원(감독·단장) 크롤러 — 비필수(best-effort).
#: 실패·타임아웃이어도 기존 public/data/team_officers.json 을 보존하고 배치를 절대 깨뜨리지 않는다.
OFFICERS_SCRIPT = "crawl_team_officers.py"
WRAPPED_SOURCE = ROOT / "data" / "out" / "games" / "games_2026.json"
WRAPPED_SOURCES: tuple[Path, ...] = (
    WRAPPED_SOURCE,
    DATA / "games" / "lineup_defense.json",
    DATA / "batter_seasons.json",
    DATA / "pitcher_seasons.json",
)
WRAPPED_TARGET = DATA / "games" / "wrapped_2026.json"


def _reject_non_finite(value: str) -> Any:
    raise ValueError(f"비유한 JSON 리터럴({value})은 허용되지 않습니다")


def _loads_strict(text: str) -> Any:
    return json.loads(text, parse_constant=_reject_non_finite)


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fp:
        for chunk in iter(lambda: fp.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _atomic_write_text(path: Path, text: str) -> None:
    """`.tmp` 에 먼저 쓰고 `os.replace()` 로 원자적 교체(중간 깨진 JSON 방지)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def _manifest_files(now: str) -> tuple[dict[str, Any] | None, list[str], int]:
    """계약 대상 파일들을 읽어 manifest `files` 항목을 계산한다."""
    files: dict[str, Any] = {}
    total_bytes = 0
    missing: list[str] = []

    for contract in CONTRACTS:
        if not contract.in_manifest:
            continue  # 별도 배치가 수시로 갱신하는 파일(예: schedule_upcoming) — 계약 검사만 하고 manifest 해시 제외
        path = DATA / contract.path
        if not path.exists():
            missing.append(contract.path)
            continue
        data = _loads_strict(path.read_text(encoding="utf-8"))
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
    # 시즌 샤드 계약(SCHEMA: SHARD_CONTRACTS) — 연도별로 늘어나는 파일을 각각 manifest 항목으로 추적한다.
    # (예: games/boxscores_2026.json · games/boxscores_2027.json — 새 시즌이 생기면 자동 포함)
    for shard_contract in SHARD_CONTRACTS:
        if not shard_contract.in_manifest:
            continue
        for year, rel, path in shard_contract_relpaths(DATA, shard_contract):
            data = _loads_strict(path.read_text(encoding="utf-8"))
            size = path.stat().st_size
            sha = _sha256(path)
            total_bytes += size
            counts: dict[str, int | None] = {}
            for dotted, _minimum in shard_contract.min_counts:
                value = get_path(data, dotted)
                counts[dotted] = len(value) if isinstance(value, (dict, list, tuple, set, str)) else None
            files[rel] = {
                "contract": shard_contract.key,
                "path": f"public/data/{rel}",
                "season": year,
                "size_bytes": size,
                "sha256": sha,
                "schema_version": file_schema_version(shard_contract, data),
                "verified_at": now,
                "excluded_seasons": [],
                "exclusion_rule": shard_contract.exclusion_rule,
                "counts": counts,
            }
    if missing:
        return None, missing, total_bytes
    return files, [], total_bytes


def _manifest_comparable(manifest: Any) -> dict[str, Any] | None:
    """noop 비교용 정규화 — 타임스탬프(verified_at·generated_at)와 summary.counts 등은 제외."""
    if not isinstance(manifest, dict):
        return None
    files = manifest.get("files")
    if not isinstance(files, dict):
        return None
    norm: dict[str, Any] = {}
    for path, entry in sorted(files.items()):
        if not isinstance(entry, dict):
            return None
        norm[path] = {
            "contract": entry.get("contract"),
            "size_bytes": entry.get("size_bytes"),
            "sha256": entry.get("sha256"),
            "schema_version": entry.get("schema_version"),
            "excluded_seasons": sorted(entry.get("excluded_seasons") or []),
            "counts": entry.get("counts"),
        }
    return norm


def build_manifest() -> int:
    """public/data/manifest.json 생성/갱신.

    - 모든 계약 파일의 sha256·size_bytes·counts·schema_version 이 기존 manifest 와 같으면
      `[noop]` (파일 미변경 — Git churn 방지).
    - 갱신 시 `.tmp → os.replace()` 원자적 저장.
    """
    now = datetime.now(KST).isoformat(timespec="seconds")
    files, missing, total_bytes = _manifest_files(now)
    if missing or files is None:
        print(f"❌ manifest 생성 중단 — 파일 없음: {missing}", file=sys.stderr)
        return 1

    existing: Any = None
    if MANIFEST_PATH.exists():
        try:
            existing = _loads_strict(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001 - 깨진 manifest 는 noop 비교 불가 → 재생성
            existing = None

    new_norm = _manifest_comparable({"files": files})
    old_norm = _manifest_comparable(existing)
    excluded_ok = isinstance(existing, dict) and sorted(existing.get("excluded_seasons") or []) == sorted(
        EXCLUDED_SEASONS
    )
    if old_norm is not None and old_norm == new_norm and excluded_ok:
        print(
            f"[noop] manifest 변경 없음: public/data/manifest.json "
            f"({len(files)}개 파일 · {total_bytes / 1024:.1f}KB · excluded_seasons={sorted(EXCLUDED_SEASONS)})"
        )
        return 0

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
    _atomic_write_text(
        MANIFEST_PATH,
        json.dumps(manifest, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
    )
    print(
        f"✅ manifest 갱신: public/data/manifest.json "
        f"({len(files)}개 파일 · {total_bytes / 1024:.1f}KB · excluded_seasons={sorted(EXCLUDED_SEASONS)})"
    )
    return 0


def _run_integrity() -> tuple[bool, list[str], str]:
    """check_data_integrity.py 를 별도 프로세스로 실행(파일 수정 없음)."""
    try:
        proc = subprocess.run(
            [sys.executable, str(SCRIPTS / "check_data_integrity.py")],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            timeout=SCRIPT_TIMEOUT_SEC,
        )
    except subprocess.TimeoutExpired:
        return False, [f"[integrity] check_data_integrity.py 시간 초과({SCRIPT_TIMEOUT_SEC}s)"], ""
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
        manifest = _loads_strict(MANIFEST_PATH.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        return [f"[manifest] JSON 파싱 실패: {exc}"]

    if sorted(manifest.get("excluded_seasons") or []) != sorted(EXCLUDED_SEASONS):
        errors.append(
            f"[manifest] excluded_seasons 가 {sorted(EXCLUDED_SEASONS)} 가 아닙니다: "
            f"{manifest.get('excluded_seasons')}"
        )

    files = manifest.get("files") if isinstance(manifest.get("files"), dict) else {}
    for contract in CONTRACTS:
        if not contract.in_manifest:
            continue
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

    # 시즌 샤드 계약 — 디스크의 모든 샤드가 manifest 에 같은 size·sha256 으로 있어야 한다.
    shard_rels: set[str] = set()
    for shard_contract in SHARD_CONTRACTS:
        if not shard_contract.in_manifest:
            continue
        for year, rel, path in shard_contract_relpaths(DATA, shard_contract):
            shard_rels.add(rel)
            label = f"[manifest:{shard_contract.key}:{year}]"
            entry = files.get(rel)
            if not isinstance(entry, dict):
                errors.append(f"{label} 항목이 manifest 에 없습니다 ({rel}) — manifest 갱신 필요")
                continue
            size = path.stat().st_size
            if entry.get("size_bytes") != size:
                errors.append(f"{label} size_bytes 불일치 ({entry.get('size_bytes')} → {size}) — manifest 갱신 필요")
            sha = _sha256(path)
            if entry.get("sha256") != sha:
                errors.append(f"{label} sha256 불일치 — 파일 변경 후 manifest 갱신 필요")
            if sorted(entry.get("excluded_seasons") or []) != []:
                errors.append(f"{label} excluded_seasons 는 빈 배열이어야 합니다: {entry.get('excluded_seasons')}")
    for rel, entry in files.items():
        if (
            isinstance(entry, dict)
            and entry.get("contract") in SHARD_CONTRACT_BY_KEY
            and rel not in shard_rels
        ):
            errors.append(f"[manifest:{entry.get('contract')}] 파일이 없는데 manifest 에 남아 있습니다: {rel}")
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
        print(f"  [2/3] contracts ({len(CONTRACTS)}종 + 시즌 샤드 {len(SHARD_CONTRACTS)}종) : FAIL ({len(contract_errors)}건)")
    else:
        print(f"  [2/3] contracts ({len(CONTRACTS)}종 + 시즌 샤드 {len(SHARD_CONTRACTS)}종) : PASS")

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
        f"PASS ✅ pipeline --check — 계약 {len(CONTRACTS)}종 + 시즌 샤드 {len(SHARD_CONTRACTS)}종 · 무결성 · manifest sha256 일치 "
        f"(excluded_seasons={sorted(EXCLUDED_SEASONS)})"
    )
    return 0


def _run_script(script_name: str) -> bool:
    """단일 스크립트 실행 — 300초 타임아웃 · 소요시간 로깅 · 실패 시 stdout/stderr/Traceback 보존."""
    print(f"▶ {script_name}", flush=True)
    started = time.monotonic()
    try:
        proc = subprocess.run(
            [sys.executable, str(SCRIPTS / script_name)],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            timeout=SCRIPT_TIMEOUT_SEC,
        )
    except subprocess.TimeoutExpired as exc:
        elapsed = time.monotonic() - started
        print(f"❌ {script_name} 시간 초과 ({SCRIPT_TIMEOUT_SEC}s, elapsed {elapsed:.1f}s)", file=sys.stderr)
        out = exc.stdout if isinstance(exc.stdout, str) else (exc.stdout or b"").decode("utf-8", "replace")
        err = exc.stderr if isinstance(exc.stderr, str) else (exc.stderr or b"").decode("utf-8", "replace")
        if out.strip():
            print(out.strip()[-4000:], file=sys.stderr)
        if err.strip():
            print(err.strip()[-4000:], file=sys.stderr)
        return False
    except Exception as exc:  # noqa: BLE001 - 실행 자체 실패도 Traceback 보존
        elapsed = time.monotonic() - started
        print(f"❌ {script_name} 실행 실패 ({elapsed:.1f}s): {exc}", file=sys.stderr)
        print(traceback.format_exc(), file=sys.stderr)
        return False

    elapsed = time.monotonic() - started
    if proc.stdout:
        print(proc.stdout.rstrip(), flush=True)
    if proc.returncode != 0:
        print(f"❌ {script_name} 실패 (exit {proc.returncode}, {elapsed:.1f}s)", file=sys.stderr)
        if proc.stderr and proc.stderr.strip():
            print("--- stderr ---", file=sys.stderr)
            print(proc.stderr.strip()[-4000:], file=sys.stderr)
            if "Traceback (most recent call last)" in proc.stderr:
                print("--- traceback preserved above ---", file=sys.stderr)
        return False
    print(f"  ⏱ {script_name} 완료 ({elapsed:.1f}s)", flush=True)
    if proc.stderr and proc.stderr.strip():
        # 경고성 stderr 도 보존(실패는 아님)
        print(proc.stderr.strip()[-2000:], file=sys.stderr)
    return True


def _wrapped_needed() -> bool:
    """2026 Wrapped 재빌드 필요 여부 — 대상이 없거나 2026 관련 원천 중 하나라도 더 최신일 때."""
    if not WRAPPED_TARGET.exists():
        return True
    target_mtime = WRAPPED_TARGET.stat().st_mtime
    return any(src.exists() and src.stat().st_mtime > target_mtime for src in WRAPPED_SOURCES)


def run_all(
    include_wrapped: bool = False, include_math: bool = False, include_officers: bool = True
) -> int:
    """BUILD_ORDER 실행 → (best-effort) 임원 크롤러 → 무결성+계약 선통과 → manifest → manifest 해시 대조."""
    scripts_to_run: list[str] = []
    for script_name in BUILD_ORDER:
        if include_math and script_name == "build_game_ml.py":
            scripts_to_run.append(MATH_SCRIPT)
        scripts_to_run.append(script_name)

    for script_name in scripts_to_run:
        if not _run_script(script_name):
            return 1

    if include_wrapped or _wrapped_needed():
        if not _run_script(WRAPPED_SCRIPT):
            return 1

    # 게임원 락커룸 임원(감독·단장) 갱신 — 실패해도 배치를 깨지 않는다(기존 파일 보존 · 경고만).
    if include_officers:
        if not _run_script(OFFICERS_SCRIPT):
            print(
                f"⚠️ {OFFICERS_SCRIPT} 실패 — 기존 team_officers.json 유지, 나머지 배치는 계속 진행합니다.",
                file=sys.stderr,
            )

    # 선통과 검사: 무결성(PASS) + 계약 위반 0건 — 둘 다 통과해야 manifest 를 갱신한다.
    integrity_ok, integrity_errors, integrity_out = _run_integrity()
    if not integrity_ok:
        print(f"❌ check_data_integrity.py 실패 ({len(integrity_errors)}건)", file=sys.stderr)
        for err in integrity_errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    last = integrity_out.splitlines()[-1].strip() if integrity_out else ""
    print(f"  [integrity] PASS — {last}")

    contract_errors = contract_violations()
    if contract_errors:
        print(f"❌ contracts 위반 ({len(contract_errors)}건)", file=sys.stderr)
        for err in contract_errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    print(f"  [contracts] PASS ({len(CONTRACTS)}종 + 시즌 샤드 {len(SHARD_CONTRACTS)}종)")

    if build_manifest() != 0:
        return 1

    manifest_errors = _check_manifest()
    if manifest_errors:
        print(f"FAIL ❌ manifest 검증 — 깨진 계약: {_failure_labels(manifest_errors)}", file=sys.stderr)
        for err in manifest_errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    print(f"PASS ✅ pipeline --all — 계약 {len(CONTRACTS)}종 + 시즌 샤드 {len(SHARD_CONTRACTS)}종 · 무결성 · manifest sha256 일치")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WONJU.GG 데이터 파이프라인")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--check", action="store_true", help="읽기 전용 검사 (무결성+계약+manifest 해시)")
    group.add_argument("--manifest", action="store_true", help="public/data/manifest.json 생성/갱신")
    group.add_argument("--all", action="store_true", help="의존성 순서대로 전체 빌드 후 검사·manifest")
    parser.add_argument(
        "--include-wrapped",
        action="store_true",
        help="--all 과 함께: build_wrapped_2026.py 도 항상 실행 (기본은 2026 원천이 더 최신일 때만)",
    )
    parser.add_argument(
        "--include-math",
        action="store_true",
        help="--all 과 함께: build_math_lab.py 도 build_game_ml 직전 실행 (numpy/scipy/sklearn 필요)",
    )
    parser.add_argument(
        "--skip-officers",
        action="store_true",
        help="--all 과 함께: 게임원 락커룸 임원 크롤러(crawl_team_officers.py, 네트워크) 건너뛰기",
    )
    args = parser.parse_args(argv)

    if args.check:
        return run_check()
    if args.manifest:
        return build_manifest()
    if args.all:
        return run_all(
            include_wrapped=args.include_wrapped,
            include_math=args.include_math,
            include_officers=not args.skip_officers,
        )
    parser.print_help()
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
