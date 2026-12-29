#!/usr/bin/env python3
"""티어 변동 스냅샷 빌더 — public/data/tier_snapshot_prev.json (2026-12-26 · 2026-12-29 하드닝).

매주 새 경기 기록으로 데이터를 덮어쓰기 **전에** 실행해 "직전 상태의 티어·점수·순위"를
저장한다. 화면은 현재 계산값과 이 파일을 비교해 실제 변동이 있을 때만 ▲/▼ 배지를
표시한다(변동 0이거나 같으면 아무 배지도 표시하지 않는다).

  · 대상: 최신 시즌(현재 2026) 정규리그 · 리그(북원/영서) · 포지션(타자/투수)별 **규정 충족자**
  · 값: 티어(tier) · 티어 점수(score, W-Score) · 순위(rank) · 팀 · 경기(g) · 타석/아웃
  · 순위 기준(랭킹 홈 기본 정렬과 동일): 타자 OPS 내림차순 · 투수 ERA(7이닝) 오름차순
    (동률 시 league-rules tieBreakers — 프론트 compareWithTieBreakers 와 같은 코드 사용)
  · 계산식은 파이썬에 중복 구현하지 않는다 — scripts/build_tier_snapshot.mjs 가
    src/features/wonju/domain.ts 를 esbuild 로 즉석 번들해 프론트와 100% 같은 값을 낸다.
    (따라서 이 스크립트는 node + node_modules(esbuild) 가 있는 환경에서 실행한다)

야구 주간 1회 앵커(anchorWeek) 가드 (2026-12-29)
  · 금요일 00:00 KST ~ 다음 주 목요일 23:59 KST 를 같은 `anchorWeek`(그 주 금요일 ISO 날짜)로 본다.
  · 토 21:00 저장 후 일 21:00 · 월 08:30 에 다시 실행돼도 `prev.meta.anchorWeek == anchorWeek` 이고
    `--force` 가 없으면 덮어쓰지 않고 스킵(return 0) → ▲/▼ 변동 배지가 주간 내내 유지된다.
  · 새 주(금요일)가 되거나 `--force` 를 주면 새 스냅샷으로 갱신한다.

Fail-Closed / 안정성
  · 계산 결과 0명(total_players == 0)이면 기존 파일을 덮어쓰지 않고 return 1.
  · 내용이 동일하면(같은 anchorWeek · 같은 leagues) `noop` — generatedAt 도 건드리지 않는다.
  · 원자적 쓰기(.tmp → os.replace) + 부모 디렉터리 자동 생성.
  · subprocess.run(..., encoding="utf-8") — Linux cron / Windows 한글 깨짐 방지.

Usage:
    python3 scripts/build_tier_snapshot.py            # 스냅샷 저장 (덮어쓰기 전에 실행)
    python3 scripts/build_tier_snapshot.py --print    # 파일 저장 없이 계산 결과만 출력
    python3 scripts/build_tier_snapshot.py --force    # 같은 anchorWeek 여도 강제 갱신

주간 배치: 새 경기 파싱·빌드 **이전**에 실행한다. (`pipeline.py --all` 에는 넣지 않는다 —
`--all` 은 새 데이터 빌드 후라서, 그때 실행하면 '직전 스냅샷'이 새 데이터로 덮인다.)
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
HELPER = ROOT / "scripts" / "build_tier_snapshot.mjs"
WEB_SEASONS_DIR = ROOT / "public" / "data" / "web" / "seasons"
META_PATH = ROOT / "public" / "data" / "meta.json"
OUT_PATH = ROOT / "public" / "data" / "tier_snapshot_prev.json"

KST = timezone(timedelta(hours=9))


def _now_kst() -> datetime:
    """테스트에서 고정 시각으로 패치할 수 있게 분리."""
    return datetime.now(KST)


def anchor_week(now: datetime) -> str:
    """금요일 00:00 KST ~ 다음 주 목요일 23:59 KST → 같은 anchorWeek(그 주 금요일 ISO 날짜).

    월=0 … 금=4 … 일=6.  예) 금 2026-12-25 · 토 12-26 · 일 12-27 · 월 12-28 · 목 12-31 → 모두 '2026-12-25'.
    """
    d = now.astimezone(KST).date() if now.tzinfo else now.date()
    days_since_friday = (d.weekday() - 4) % 7
    friday = d - timedelta(days=days_since_friday)
    return friday.isoformat()


def should_skip_for_anchor(prev_doc: Any, anchor: str, force: bool) -> bool:
    """같은 anchorWeek 이고 --force 가 없으면 덮어쓰지 않는다."""
    if force or not isinstance(prev_doc, dict):
        return False
    meta = prev_doc.get("meta")
    if not isinstance(meta, dict):
        return False
    return str(meta.get("anchorWeek") or "") == anchor


def find_node() -> str | None:
    env_node = os.environ.get("NODE_BIN")
    if env_node and Path(env_node).exists():
        return env_node
    found = shutil.which("node")
    if found:
        return found
    candidates = [
        ROOT.parent / "node-v22.14.0-linux-x64" / "bin" / "node",
        ROOT / "node-v22.14.0-linux-x64" / "bin" / "node",
        Path("/usr/local/bin/node"),
        Path("/usr/bin/node"),
    ]
    for cand in candidates:
        if cand.exists():
            return str(cand)
    return None


def read_basis_date() -> str | None:
    if not META_PATH.exists():
        return None
    try:
        meta = json.loads(META_PATH.read_text(encoding="utf-8"))
        return meta.get("lastUpdated")
    except Exception:  # noqa: BLE001
        return None


def compute_snapshot(node: str) -> dict[str, Any]:
    proc = subprocess.run(
        [node, str(HELPER), "--web-dir", str(WEB_SEASONS_DIR)],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=180,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            "build_tier_snapshot.mjs 실패 (exit %s)\n%s\n%s"
            % (proc.returncode, (proc.stderr or "").strip()[-1500:], (proc.stdout or "").strip()[-500:])
        )
    raw = (proc.stdout or "").strip()
    if not raw:
        raise RuntimeError("build_tier_snapshot.mjs 출력이 비어 있습니다.")
    try:
        data = json.loads(raw)
    except ValueError as exc:
        raise RuntimeError(f"build_tier_snapshot.mjs 출력이 JSON 이 아닙니다: {exc}") from exc
    if not isinstance(data, dict) or not data.get("season") or not isinstance(data.get("leagues"), dict):
        raise RuntimeError("build_tier_snapshot.mjs 출력 형식이 올바르지 않습니다.")
    return data


def count_players(leagues: dict[str, Any]) -> tuple[int, dict[str, int]]:
    counts: dict[str, int] = {}
    for league, roles in leagues.items():
        if not isinstance(roles, dict):
            continue
        for role, rows in roles.items():
            if isinstance(rows, dict):
                counts[f"{league} {role}"] = len(rows)
    return sum(counts.values()), counts


def load_prev_doc(path: Path) -> Any:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return None


def write_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="티어 변동 스냅샷 → public/data/tier_snapshot_prev.json")
    parser.add_argument("--print", dest="print_only", action="store_true", help="파일 저장 없이 계산 결과만 출력")
    parser.add_argument("--force", action="store_true", help="같은 anchorWeek 이어도 강제로 덮어쓴다")
    parser.add_argument(
        "--allow-empty-season",
        action="store_true",
        help="개막 초반 규정 충족자 0명일 때 실패(exit 1) 대신 기존 파일을 보존하고 정상 스킵(exit 0)",
    )
    args = parser.parse_args(argv)

    now_dt = _now_kst()
    anchor = anchor_week(now_dt)
    prev_doc = load_prev_doc(OUT_PATH)

    if not args.print_only and should_skip_for_anchor(prev_doc, anchor, args.force):
        print(f"[skip] anchorWeek={anchor} — 이번 주 스냅샷은 이미 저장됨 (강제 갱신은 --force)")
        return 0

    node = find_node()
    if not node:
        print(
            "❌ node 실행 파일을 찾지 못했습니다. NODE_BIN=<node 경로> 를 지정하거나 PATH 에 node 를 추가하세요.",
            file=sys.stderr,
        )
        return 1

    try:
        computed = compute_snapshot(node)
    except Exception as exc:  # noqa: BLE001
        print(f"❌ 티어 스냅샷 계산 실패: {exc}", file=sys.stderr)
        return 1

    now = now_dt.isoformat(timespec="seconds")
    season = str(computed.get("season"))
    total_players, counts = count_players(computed["leagues"])

    payload = {
        "meta": {
            "version": 1,
            "generatedAt": now,
            "season": season,
            "anchorWeek": anchor,
            "basisDate": read_basis_date(),
            "scope": f"최신 시즌({season}) 정규리그 규정 충족자 티어·점수·순위 (2010 제외 · 몰수 제외)",
            "rankRule": "타자 OPS 내림차순 · 투수 ERA(7이닝) 오름차순 · 리그·포지션별 (랭킹 홈 기본 정렬과 동일)",
            "note": (
                "새 경기 데이터를 덮어쓰기 전에 scripts/build_tier_snapshot.py 로 직전 상태를 저장한다. "
                "화면은 현재 티어·순위와 이 파일을 비교해 실제 변동이 있을 때만 ▲/▼ 배지를 표시한다 "
                "(같거나 변동이 없으면 배지 없음 · 시즌이 다르면 비교하지 않음). "
                "anchorWeek = 금요일 00:00 KST ~ 다음 주 목요일 23:59 KST 를 묶는 그 주 금요일 날짜 — "
                "같은 주에는 --force 없이 다시 실행해도 덮어쓰지 않는다."
            ),
        },
        "season": season,
        "leagues": computed["leagues"],
    }

    if args.print_only:
        print(json.dumps(payload, ensure_ascii=False, indent=1, allow_nan=False)[:4000])
        print(f"… (총 {total_players}명 · anchorWeek={anchor})")
        return 0

    # Fail-Closed: 0명이면 기존 파일을 절대 덮어쓰지 않는다.
    if total_players <= 0:
        kept = "기존 파일 유지" if OUT_PATH.exists() else "저장 안 함"
        if args.allow_empty_season:
            print(f"[skip] 티어 스냅샷 0명 — {season} 시즌 초반 규정 충족자 없음 ({kept})")
            return 0
        print(
            f"❌ 티어 스냅샷 0명 — {season} 시즌 규정 충족자가 없어 덮어쓰지 않습니다 ({kept})",
            file=sys.stderr,
        )
        return 1

    # 내용 동일(같은 anchorWeek · 같은 leagues · 같은 season) → noop (generatedAt 도 유지)
    if isinstance(prev_doc, dict):
        prev_leagues = prev_doc.get("leagues")
        prev_meta = prev_doc.get("meta") if isinstance(prev_doc.get("meta"), dict) else {}
        if (
            str(prev_doc.get("season")) == season
            and prev_leagues == computed["leagues"]
            and str(prev_meta.get("anchorWeek") or "") == anchor
        ):
            print(f"[noop] 티어 스냅샷 변경 없음 — {season} 시즌 · {total_players}명 · anchorWeek={anchor}")
            return 0

    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    write_atomic(OUT_PATH, text + "\n")
    print(
        f"✅ 티어 스냅샷 저장: public/data/tier_snapshot_prev.json "
        f"({season} 시즌 · {total_players}명 · anchorWeek={anchor} · {OUT_PATH.stat().st_size / 1024:.1f}KB)"
    )
    for key, n in counts.items():
        print(f"  · {key}: {n}명")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
