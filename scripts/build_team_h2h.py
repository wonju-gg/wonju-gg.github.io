#!/usr/bin/env python3
"""팀 쌍별 역대 상대전적(team_h2h) 빌더 — V3 Phase A · 매치업 프리뷰(E-03).

  입력
    · data/out/games/games_{연도}.json — 박스스코어 경기 목록(실제 공개 데이터 원천)
  출력
    · public/data/games/team_h2h.json — 팀 쌍별 역대 맞대결 전적 + 최근 5경기 + 팀 별칭 맵

  규칙 (단일 규칙은 core.loader)
    · 정규리그만(is_regular_league_game) · 몰수/기권(is_forfeit_game) 제외 · 0행 경기 제외
    · 제외 시즌(EXCLUDED_SEASONS)은 읽지 않는다 — 현재 비어 있음(2010 북원리그 공식 기록 포함)
    · 구단 식별은 club_id 기준, 표시 팀명은 그 구단이 마지막으로 쓴 이름(현재 팀명)이다.
      과거 팀명은 teams[팀명].aliases 로 남겨 개명 구단도 같은 팀으로 묶는다.
    · 구장은 현재 운영 중인 태장 2·3·4구장만 노출한다(그 외·옛 태장1구장은 null) — 원본 기록은 불변.
    · 승·패·무·득점·실점·최근 5경기(recent_5)는 키 왼쪽 팀(A) 기준.
      키는 "팀A|팀B"(가나다순 정렬) — 오른쪽 팀(B) 관점 값은 승↔패·득점↔실점·스코어/결과 반전으로 얻는다.
    · 확률·예측 수치는 만들지 않는다(사실 집계만).

  Fail-Closed
    · 유효 경기 0건이면 기존 파일을 덮어쓰지 않고 exit 1
    · 내용이 같으면 `[noop]`, 다르면 `.tmp → os.replace()` 원자적 저장

Usage:
    python3 scripts/build_team_h2h.py
"""

from __future__ import annotations

import json
import os
import re
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import (  # noqa: E402
    EXCLUDED_SEASONS,
    OUT_GAMES,
    is_excluded_season,
    is_forfeit_game,
    is_regular_league_game,
    load_team_lineage,
)

PUB_GAMES = ROOT / "public" / "data" / "games"
TARGET = PUB_GAMES / "team_h2h.json"
KST = timezone(timedelta(hours=9))

#: 현재 운영 중인 구장 — 이 3곳만 노출·집계한다(태장 1구장은 운영 종료 · 원본 기록은 보존).
ACTIVE_STADIUMS: tuple[str, ...] = ("태장2구장", "태장3구장", "태장4구장")

#: 구장 표기 별칭 → 정규화(공백 제거 후). 운영 구장이 아닌 값은 노출하지 않는다.
STADIUM_ALIAS: dict[str, str] = {
    "제1구장": "태장1구장",
    "1구장": "태장1구장",
    "태장1": "태장1구장",
    "제2구장": "태장2구장",
    "2구장": "태장2구장",
    "태장2": "태장2구장",
    "제3구장": "태장3구장",
    "3구장": "태장3구장",
    "태장3": "태장3구장",
    "제4구장": "태장4구장",
    "4구장": "태장4구장",
    "태장4": "태장4구장",
    "치악야구장": "치악",
    "원주중학교": "원중",
    "우산1구장": "우산동1구장",
    "우산2구장": "우산동2구장",
}

MAX_RECENT = 5
RESULT_CODE = {"승": "W", "패": "L", "무": "D", "W": "W", "L": "L", "D": "D", "T": "D"}


# ---------------------------------------------------------------------------
# 순수 함수 — 경기 선별·정규화·집계 (테스트·무결성 검사에서 재사용)
# ---------------------------------------------------------------------------
def list_season_files() -> list[tuple[int, Path]]:
    """data/out/games/games_{연도}.json — 제외 시즌은 건너뛴 파일 목록(연도 오름차순)."""
    out: list[tuple[int, Path]] = []
    for fp in sorted(OUT_GAMES.glob("games_*.json")):
        m = re.match(r"^games_(\d{4})\.json$", fp.name)
        if not m:
            continue
        year = int(m.group(1))
        if is_excluded_season(year):
            continue
        out.append((year, fp))
    return out


def normalize_stadium(value: Any) -> str | None:
    """구장 표기 → 운영 중인 태장 2·3·4구장만 반환. 그 외/옛 구장은 None."""
    raw = re.sub(r"\s+", "", str(value or ""))
    if not raw:
        return None
    name = STADIUM_ALIAS.get(raw, raw)
    return name if name in ACTIVE_STADIUMS else None


def is_zero_row(game: dict[str, Any]) -> bool:
    """0행 경기 — 점수 미표기 · 이닝 0 · 라인스코어 없이 0-0 인 빈 경기."""
    away = game.get("away_score")
    home = game.get("home_score")
    if away is None or home is None:
        return True
    if not isinstance(away, (int, float)) or not isinstance(home, (int, float)):
        return True
    if game.get("innings_played") == 0:
        return True
    if not (game.get("away_inn") or game.get("home_inn")) and away == 0 and home == 0:
        return True
    return False


def load_valid_games() -> tuple[list[dict[str, Any]], dict[str, int]]:
    """유효 경기(정규리그 · 몰수 제외 · 0행 제외)와 제외 카운트."""
    games: list[dict[str, Any]] = []
    stats = {"considered": 0, "forfeit": 0, "zeroRow": 0, "cupOrStage": 0}
    for _year, fp in list_season_files():
        rows = json.loads(fp.read_text(encoding="utf-8"))
        if not isinstance(rows, list):
            continue
        for g in rows:
            if not isinstance(g, dict):
                continue
            stats["considered"] += 1
            if is_forfeit_game(g):
                stats["forfeit"] += 1
                continue
            if not is_regular_league_game(g):
                stats["cupOrStage"] += 1
                continue
            if is_zero_row(g):
                stats["zeroRow"] += 1
                continue
            games.append(g)
    return games, stats


def _side_result(game: dict[str, Any], side: str) -> str:
    """그 팀 관점 결과 코드(W/L/D) — 원천 결과 표기를 우선하고 없으면 점수로 판정."""
    key = "away_result" if side == "away" else "home_result"
    raw = str(game.get(key) or "").strip()
    code = RESULT_CODE.get(raw)
    if code:
        return code
    mine = game.get(f"{side}_score")
    other = game.get("home_score" if side == "away" else "away_score")
    if mine == other:
        return "D"
    return "W" if mine > other else "L"


def _canonical_team_names(games: list[dict[str, Any]]) -> dict[str, str]:
    """club_id → 현재 팀명(그 구단이 유효 경기에서 가장 최근에 쓴 이름)."""
    latest: dict[str, tuple[tuple[str, int], str]] = {}
    for g in games:
        date = str(g.get("game_date") or "")
        idx = int(g.get("game_idx") or 0)
        for side in ("away", "home"):
            cid = str(g.get(f"{side}_club_id") or "").strip()
            name = str(g.get(f"{side}_name") or "").strip()
            if not cid or not name:
                continue
            stamp = (date, idx)
            cur = latest.get(cid)
            if cur is None or stamp > cur[0]:
                latest[cid] = (stamp, name)
    return {cid: name for cid, (_stamp, name) in latest.items()}


def build_teams(games: list[dict[str, Any]]) -> tuple[dict[str, dict[str, Any]], dict[str, str]]:
    """teams 메타(현재 팀명 키 · 별칭 · 시즌 범위 · 리그)와 club_id → 현재 팀명 맵."""
    canon = _canonical_team_names(games)
    lineage_aliases: dict[str, set[str]] = defaultdict(set)
    for club in load_team_lineage().get("clubs") or []:
        if not isinstance(club, dict):
            continue
        cid = str(club.get("club_id") or "").strip()
        for nm in club.get("names") or []:
            if str(nm or "").strip():
                lineage_aliases[cid].add(str(nm).strip())
        if str(club.get("name") or "").strip():
            lineage_aliases[cid].add(str(club.get("name")).strip())

    aliases: dict[str, set[str]] = defaultdict(set)
    first_season: dict[str, int] = {}
    last_season: dict[str, int] = {}
    latest_league: dict[str, tuple[tuple[str, int], str]] = {}
    for g in games:
        season = int(g.get("season") or 0)
        date = str(g.get("game_date") or "")
        idx = int(g.get("game_idx") or 0)
        league = str(g.get("league_norm") or "").strip()
        for side in ("away", "home"):
            cid = str(g.get(f"{side}_club_id") or "").strip()
            name = str(g.get(f"{side}_name") or "").strip()
            if not cid or cid not in canon or not name:
                continue
            aliases[cid].add(name)
            if cid not in first_season or season < first_season[cid]:
                first_season[cid] = season
            if cid not in last_season or season > last_season[cid]:
                last_season[cid] = season
            if league:
                stamp = (date, idx)
                cur = latest_league.get(cid)
                if cur is None or stamp > cur[0]:
                    latest_league[cid] = (stamp, league)

    teams: dict[str, dict[str, Any]] = {}
    for cid, name in sorted(canon.items(), key=lambda kv: kv[1]):
        names = set(aliases.get(cid) or set()) | set(lineage_aliases.get(cid) or set()) | {name}
        teams[name] = {
            "clubId": cid,
            "aliases": sorted(names),
            "firstSeason": first_season.get(cid),
            "lastSeason": last_season.get(cid),
            "league": (latest_league.get(cid) or (("", 0), ""))[1],
        }
    return teams, canon


def aggregate_pairs(
    games: list[dict[str, Any]], canon: dict[str, str]
) -> dict[str, dict[str, Any]]:
    """팀 쌍별 역대 전적 집계 — 키 "팀A|팀B"(가나다순), 수치는 왼쪽 팀(A) 기준."""
    collected: dict[tuple[str, str], list[tuple[str, int, int, int, str, str | None]]] = defaultdict(list)
    for g in games:
        cid_a = str(g.get("away_club_id") or "").strip()
        cid_h = str(g.get("home_club_id") or "").strip()
        if cid_a not in canon or cid_h not in canon:
            continue
        away = canon[cid_a]
        home = canon[cid_h]
        if away == home:
            continue
        away_score = int(g.get("away_score") or 0)
        home_score = int(g.get("home_score") or 0)
        stadium = normalize_stadium(g.get("stadium_norm") or g.get("stadium"))
        date = str(g.get("game_date") or "")
        idx = int(g.get("game_idx") or 0)
        if away <= home:
            key, a_score, b_score, result = (away, home), away_score, home_score, _side_result(g, "away")
        else:
            key, a_score, b_score, result = (home, away), home_score, away_score, _side_result(g, "home")
        collected[key].append((date, idx, a_score, b_score, result, stadium))

    pairs: dict[str, dict[str, Any]] = {}
    for (team_a, team_b) in sorted(collected):
        rows = sorted(collected[(team_a, team_b)], key=lambda r: (r[0], r[1]))
        wins = losses = draws = runs_for = runs_against = 0
        for _date, _idx, a_score, b_score, result, _stad in rows:
            runs_for += a_score
            runs_against += b_score
            if result == "W":
                wins += 1
            elif result == "L":
                losses += 1
            else:
                draws += 1
        recent: list[dict[str, Any]] = []
        for date, _idx, a_score, b_score, result, stadium in reversed(rows[-MAX_RECENT:]):
            recent.append(
                {
                    "date": date,
                    "score": f"{a_score}-{b_score}",
                    "result": result,
                    "stadium": stadium,
                }
            )
        pairs[f"{team_a}|{team_b}"] = {
            "games": len(rows),
            "wins": wins,
            "losses": losses,
            "draws": draws,
            "runs_for": runs_for,
            "runs_against": runs_against,
            "last_meeting_date": rows[-1][0],
            "recent_5": recent,
        }
    return pairs


# ---------------------------------------------------------------------------
# 빌드·저장
# ---------------------------------------------------------------------------
def build_payload(now: str) -> tuple[dict[str, Any], dict[str, int]]:
    games, stats = load_valid_games()
    teams, canon = build_teams(games)
    pairs = aggregate_pairs(games, canon)
    seasons = sorted({int(g.get("season") or 0) for g in games if g.get("season")})
    included_games = sum(p["games"] for p in pairs.values())
    meta = {
        "version": 1,
        "description": "팀 쌍별 역대 맞대결 전적 — games_* 정규리그에서 빌드(사실 집계만 · 확률 예측 없음).",
        "generatedAt": now,
        "generatedBy": "scripts/build_team_h2h.py",
        "seasons": seasons,
        "excludedSeasons": sorted(EXCLUDED_SEASONS),
        "exclusionRule": "정규리그만 · 몰수(is_forfeit_candidate) 제외 · 0행 경기(점수/이닝 없음) 제외 · EXCLUDED_SEASONS 제외(현재 없음 · 2010 북원 공식 기록 포함)",
        "stadiums": list(ACTIVE_STADIUMS),
        "orientation": "키 \"팀A|팀B\"(가나다순) · 수치·recent_5 는 왼쪽 팀(A) 기준 — 상대 관점은 승↔패·득점↔실점·스코어 반전",
        "gamesConsidered": stats["considered"],
        "gamesExcluded": {"forfeit": stats["forfeit"], "zeroRow": stats["zeroRow"], "cupOrStage": stats["cupOrStage"]},
        "gamesIncluded": included_games,
        "teams": len(teams),
        "pairs": len(pairs),
    }
    return {"meta": meta, "teams": teams, "pairs": pairs}, stats


def _write_if_changed_atomic(path: Path, text: str) -> bool:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)
    return True


def main() -> int:
    try:
        now = datetime.now(KST).isoformat(timespec="seconds")
        payload, stats = build_payload(now)
    except Exception as exc:  # noqa: BLE001
        print(f"❌ team_h2h 빌드 중단: {exc}", file=sys.stderr)
        return 1

    pairs = payload["pairs"]
    if not pairs or payload["meta"]["gamesIncluded"] <= 0:
        print("❌ team_h2h 유효 경기 0건 — 기존 파일을 삭제/덮어쓰지 않습니다.", file=sys.stderr)
        return 1

    # noop 판정: generatedAt 만 빼고 내용이 같으면 다시 저장하지 않는다(Git churn 방지).
    if TARGET.exists():
        try:
            old = json.loads(TARGET.read_text(encoding="utf-8"))
            old_meta = dict(old.get("meta") or {})
            new_meta = dict(payload["meta"])
            old_meta.pop("generatedAt", None)
            new_meta.pop("generatedAt", None)
            if old_meta == new_meta and old.get("teams") == payload["teams"] and old.get("pairs") == pairs:
                print(
                    f"[noop] team_h2h 변경 없음 — {len(payload['teams'])}개 팀 · {len(pairs)}쌍 · "
                    f"{payload['meta']['gamesIncluded']}경기"
                )
                return 0
        except (ValueError, OSError):
            pass

    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    _write_if_changed_atomic(TARGET, text)
    print(
        f"✅ team_h2h 저장: public/data/games/team_h2h.json — {len(payload['teams'])}개 팀 · "
        f"{len(pairs)}쌍 · {payload['meta']['gamesIncluded']}경기 · {len(text.encode('utf-8')) / 1024:.1f}KB "
        f"(제외: 몰수 {stats['forfeit']} · 0행 {stats['zeroRow']} · 컵/스테이지 {stats['cupOrStage']})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
