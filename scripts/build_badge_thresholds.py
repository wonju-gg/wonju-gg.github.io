#!/usr/bin/env python3
"""WONJU.GG 통계 기반 배지 컷오프 산출·검증 스크립트.

`src/features/wonju/badgeEngine.ts` 가 읽는 `config/badge-thresholds.json` 을
2008~2026 실측 데이터에서 산출하고, 각 배지의 발급률이 등급 밴드
(rare ≤ 1% · elite ≤ 5% · top ≤ 10%) 안에 드는지 검증한다.

원천 데이터
  · public/data/games/players_meta.json — 전체 추적 선수 N=3,554.
      통산 장외홈런(hr_otf) · 그라운드홈런(hr_g) · 박스스코어 MVP(mvp_count).
      (분모 "전체 선수"는 `player_badges.json` 의 meta.totalPlayers 와 같은 3,554명)
  · public/data/web/seasons/{2008..2026}.json — 배지 엔진이 실제로 평가하는 시즌별 기록
      (팀·리그·규정타석/규정이닝 여부). 커리어 배지의 인원은 이 데이터로 엔진과 같은 규칙을 재현해 센다.

사용
  python3 scripts/build_badge_thresholds.py            # 검증 리포트 출력 (파일 쓰지 않음)
  python3 scripts/build_badge_thresholds.py --write     # config/badge-thresholds.json 갱신
  python3 scripts/build_badge_thresholds.py --check     # 설정 파일이 실측과 다르면 exit 1
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
META_PATH = ROOT / "public" / "data" / "games" / "players_meta.json"
SEASONS_DIR = ROOT / "public" / "data" / "web" / "seasons"
MANIFEST_PATH = ROOT / "public" / "data" / "manifest.json"
OUT_PATH = ROOT / "config" / "badge-thresholds.json"

SEASONS_LABEL = "2008-2026"
YEARS = range(2008, 2027)

# 등급 밴드 — 발급률(전체 3,554명 대비 %) 상한
TIER_BANDS = [("rare", 1.0), ("elite", 5.0), ("top", 10.0)]

# 배지 컷오프 정의 — badgeEngine.ts 와 같은 ID·family 를 쓴다.
#   · hr_otf / hr_g 는 가장 높은 단계 하나만 발급 (엔진이 내림차순 검사)
#   · one_club / ten_years / both_leagues / era_eligible / two_way 는 불리언 조건
BADGE_RULES = [
    {"id": "hr_otf_5", "family": "hr_otf", "min": 5, "label": "장외홈런 5+"},
    {"id": "hr_otf_2", "family": "hr_otf", "min": 2, "label": "장외홈런 2+"},
    {"id": "hr_g_15", "family": "hr_g", "min": 15, "label": "G홈런 15+"},
    {"id": "hr_g_5", "family": "hr_g", "min": 5, "label": "G홈런 5+"},
    {"id": "hr_g_3", "family": "hr_g", "min": 3, "label": "G홈런 3+"},
    {"id": "iron_arm", "family": "era_eligible", "min": 1, "label": "철완 · 규정이닝"},
    {"id": "two_way", "family": "two_way", "min": 1, "label": "투타 겸업"},
    {"id": "one_club", "family": "one_club", "min": 8, "label": "원클럽맨 8시즌+"},
    {"id": "ten_years", "family": "ten_years", "min": 10, "label": "10시즌 출전+"},
    {"id": "both_leagues", "family": "both_leagues", "min": 3, "label": "양대리그 3시즌+"},
    {"id": "box_mvp", "family": "box_mvp", "min": 1, "label": "경기 MVP N회"},
]

# 참고용 후보 분포 — 왜 이 컷오프인지 리포트에 함께 남긴다.
CANDIDATES = {
    "hr_otf": [1, 2, 3, 4, 5, 10],
    "hr_g": [1, 3, 5, 10, 15, 20],
    "one_club": [5, 6, 7, 8, 10],
    "ten_years": [7, 8, 9, 10, 12],
    "both_leagues": [1, 2, 3, 5],
}


def league_family(league: str) -> str:
    """domain.ts 의 leagueFamily 와 같은 규칙."""
    if "북원" in league:
        return "북원"
    if "영서" in league:
        return "영서"
    return league or "기타"


def load_seasons() -> tuple[dict[str, list[dict]], dict[str, list[dict]]]:
    batters: dict[str, list[dict]] = defaultdict(list)
    pitchers: dict[str, list[dict]] = defaultdict(list)
    for year in YEARS:
        path = SEASONS_DIR / f"{year}.json"
        if not path.exists():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        for row in data.get("b", []):
            batters[row["player_id"]].append(row)
        for row in data.get("p", []):
            pitchers[row["player_id"]].append(row)
    return batters, pitchers


def _is_qualified(row: dict) -> bool:
    return bool((row.get("qualification") or {}).get("qualified"))


def is_two_way(bat_seasons: list[dict], pit_seasons: list[dict]) -> bool:
    """엔진과 같은 규칙 — 같은 시즌에 타자·투수 모두 규정(규정타석·규정이닝)을 채워야 한다."""
    if not bat_seasons or not pit_seasons:
        return False
    bat_qual: dict[str, bool] = defaultdict(bool)
    pit_qual: dict[str, bool] = defaultdict(bool)
    for s in bat_seasons:
        y = str(s.get("season"))
        bat_qual[y] = bat_qual[y] or _is_qualified(s)
    for s in pit_seasons:
        y = str(s.get("season"))
        pit_qual[y] = pit_qual[y] or _is_qualified(s)
    return any(q and pit_qual.get(y, False) for y, q in bat_qual.items())


def collect_awarded(
    family: str,
    min_value: int,
    meta: dict[str, dict],
    batters: dict[str, list[dict]],
    pitchers: dict[str, list[dict]],
) -> set[str]:
    """조건을 만족하는 선수 ID 집합 — 엔진(evaluatePlayerBadges)과 같은 판정."""
    if family == "hr_otf":
        return {pid for pid, m in meta.items() if int(m.get("hr_otf") or 0) >= min_value}
    if family == "hr_g":
        return {pid for pid, m in meta.items() if int(m.get("hr_g") or 0) >= min_value}
    if family == "box_mvp":
        return {pid for pid, m in meta.items() if int(m.get("mvp_count") or 0) >= min_value}
    if family == "era_eligible":
        return {pid for pid, ss in pitchers.items() if any(s.get("era_eligible") is True for s in ss)}
    if family == "two_way":
        return {
            pid
            for pid in set(batters) | set(pitchers)
            if is_two_way(batters.get(pid, []), pitchers.get(pid, []))
        }
    if family == "one_club":
        awarded: set[str] = set()
        for pool in (batters, pitchers):
            for pid, ss in pool.items():
                team_years: dict[str, set[str]] = defaultdict(set)
                for s in ss:
                    team = s.get("team") or ""
                    if team and team != "팀 정보 없음":
                        team_years[team].add(str(s.get("season")))
                if max((len(v) for v in team_years.values()), default=0) >= min_value:
                    awarded.add(pid)
        return awarded
    if family == "ten_years":
        awarded = set()
        for pool in (batters, pitchers):
            for pid, ss in pool.items():
                if len({str(s.get("season")) for s in ss}) >= min_value:
                    awarded.add(pid)
        return awarded
    if family == "both_leagues":
        awarded = set()
        for pool in (batters, pitchers):
            for pid, ss in pool.items():
                family_years: dict[str, set[str]] = defaultdict(set)
                for s in ss:
                    fam = league_family(s.get("league_name") or "")
                    if fam in ("북원", "영서"):
                        family_years[fam].add(str(s.get("season")))
                if len(family_years.get("북원", set())) >= min_value and len(
                    family_years.get("영서", set())
                ) >= min_value:
                    awarded.add(pid)
        return awarded
    raise ValueError(f"알 수 없는 배지 family: {family}")


def tier_for(top_pct: float | None) -> str | None:
    if top_pct is None:
        return None
    for name, bound in TIER_BANDS:
        if top_pct <= bound:
            return name
    return None  # 10% 초과 — 컷오프를 조정해야 한다.


def measured_at() -> str:
    try:
        manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        stamp = str(manifest.get("generated_at") or "")
        if stamp:
            return stamp[:10]
    except (OSError, ValueError):
        pass
    return date.today().isoformat()


def build_config(meta, batters, pitchers) -> tuple[dict, list[dict]]:
    total = len(meta)
    badges: dict[str, dict] = {}
    rows: list[dict] = []
    for rule in BADGE_RULES:
        awarded = collect_awarded(rule["family"], rule["min"], meta, batters, pitchers)
        count = len(awarded)
        # box_mvp: 현재 원천(mvp_count)이 전원 0이라 '측정 불가(발급 0명)'로 둔다.
        unmeasured = rule["family"] == "box_mvp" and count == 0
        top_pct = None if unmeasured else round(count / total * 100, 1)
        badges[rule["id"]] = {
            "family": rule["family"],
            "min": rule["min"],
            "count": count,
            "topPct": top_pct,
            "tier": tier_for(top_pct),
        }
        rows.append({"rule": rule, "count": count, "topPct": top_pct, "unmeasured": unmeasured})

    config = {
        "version": 1,
        "measuredAt": measured_at(),
        "seasons": SEASONS_LABEL,
        "totalPlayers": total,
        "tierBands": {name: bound for name, bound in TIER_BANDS},
        "badges": badges,
    }
    return config, rows


def print_report(meta, batters, pitchers, rows) -> bool:
    total = len(meta)
    shard_players = len(set(batters) | set(pitchers))
    print(f"전체 추적 선수 N = {total}명  (시즌 기록 보유 {shard_players}명 · seasons {SEASONS_LABEL})")
    print()
    print(f"{'id':<13} {'label':<18} {'기준':>6} {'인원':>6} {'상위%':>7}  {'tier':<6} 검증")
    print("-" * 78)
    ok = True
    for row in rows:
        r = row["rule"]
        pct = "-" if row["topPct"] is None else f"{row['topPct']:.1f}%"
        tier = "미측정" if row["unmeasured"] else (tier_for(row["topPct"]) or "밴드밖")
        if row["unmeasured"]:
            verdict = "skip (원천 mvp_count 전원 0)"
        elif tier is None:
            verdict = "FAIL — 상위 10% 밖"
            ok = False
        elif row["count"] == 0:
            verdict = "FAIL — 발급 0명"
            ok = False
        else:
            verdict = "OK"
        print(
            f"{r['id']:<13} {r['label']:<18} {r['min']:>6} {row['count']:>6} {pct:>7}  {tier:<6} {verdict}"
        )

    print()
    print("참고 — 후보 컷오프 분포 (인원 / 상위%):")
    for family, candidates in CANDIDATES.items():
        parts = []
        for t in candidates:
            n = len(collect_awarded(family, t, meta, batters, pitchers))
            parts.append(f">={t}: {n} ({n / total * 100:.1f}%)")
        print(f"  {family:<13} " + " · ".join(parts))
    return ok


def main() -> int:
    parser = argparse.ArgumentParser(description="WONJU.GG 배지 컷오프 산출·검증")
    parser.add_argument("--write", action="store_true", help="config/badge-thresholds.json 갱신")
    parser.add_argument("--check", action="store_true", help="설정 파일이 실측과 다르면 exit 1")
    args = parser.parse_args()

    meta = json.loads(META_PATH.read_text(encoding="utf-8"))
    batters, pitchers = load_seasons()
    config, rows = build_config(meta, batters, pitchers)
    ok = print_report(meta, batters, pitchers, rows)
    text = json.dumps(config, ensure_ascii=False, indent=2) + "\n"

    if args.write:
        OUT_PATH.write_text(text, encoding="utf-8")
        print(f"\n[written] {OUT_PATH.relative_to(ROOT)}")
    elif args.check:
        current = OUT_PATH.read_text(encoding="utf-8") if OUT_PATH.exists() else ""
        if current != text:
            print(f"\n[drift] {OUT_PATH.relative_to(ROOT)} 이 실측 데이터와 다릅니다 — --write 로 갱신하세요.")
            return 1
        print(f"\n[ok] {OUT_PATH.relative_to(ROOT)} 이 실측 데이터와 일치합니다.")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
