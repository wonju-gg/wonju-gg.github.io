#!/usr/bin/env python3
"""티어 변동 스냅샷 빌더 — public/data/tier_snapshot_prev.json (2026-12-26).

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

Usage:
    python3 scripts/build_tier_snapshot.py            # 스냅샷 저장 (덮어쓰기 전에 실행)
    python3 scripts/build_tier_snapshot.py --print    # 파일 저장 없이 계산 결과만 출력

주간 배치: 새 경기 파싱·빌드 **이전**에 실행한다. (`pipeline.py --all` 에는 넣지 않는다 —
`--all` 은 새 데이터 빌드 후라서, 그때 실행하면 '직전 스냅샷'이 새 데이터로 덮인다.)
"""

from __future__ import annotations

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
    data = json.loads(raw)
    if not isinstance(data, dict) or not data.get("season") or not isinstance(data.get("leagues"), dict):
        raise RuntimeError("build_tier_snapshot.mjs 출력 형식이 올바르지 않습니다.")
    return data


def main(argv: list[str] | None = None) -> int:
    args = argv if argv is not None else sys.argv[1:]
    print_only = "--print" in args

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

    now = datetime.now(KST).isoformat(timespec="seconds")
    season = str(computed.get("season"))
    payload = {
        "meta": {
            "version": 1,
            "generatedAt": now,
            "season": season,
            "basisDate": read_basis_date(),
            "scope": f"최신 시즌({season}) 정규리그 규정 충족자 티어·점수·순위 (2010 제외 · 몰수 제외)",
            "rankRule": "타자 OPS 내림차순 · 투수 ERA(7이닝) 오름차순 · 리그·포지션별 (랭킹 홈 기본 정렬과 동일)",
            "note": (
                "새 경기 데이터를 덮어쓰기 전에 scripts/build_tier_snapshot.py 로 직전 상태를 저장한다. "
                "화면은 현재 티어·순위와 이 파일을 비교해 실제 변동이 있을 때만 ▲/▼ 배지를 표시한다 "
                "(같거나 변동이 없으면 배지 없음 · 시즌이 다르면 비교하지 않음)."
            ),
        },
        "season": season,
        "leagues": computed["leagues"],
    }

    counts: dict[str, int] = {}
    for league, roles in payload["leagues"].items():
        for role, rows in roles.items():
            if isinstance(rows, dict):
                counts[f"{league} {role}"] = len(rows)

    if print_only:
        print(json.dumps(payload, ensure_ascii=False, indent=1)[:4000])
        print(f"… (총 {sum(counts.values())}명)")
        return 0

    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    OUT_PATH.write_text(text + "\n", encoding="utf-8")
    print(
        f"✅ 티어 스냅샷 저장: public/data/tier_snapshot_prev.json "
        f"({season} 시즌 · {sum(counts.values())}명 · {OUT_PATH.stat().st_size / 1024:.1f}KB)"
    )
    for key, n in counts.items():
        print(f"  · {key}: {n}명")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
