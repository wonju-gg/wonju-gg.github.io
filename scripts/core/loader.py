#!/usr/bin/env python3
"""WONJU.GG 데이터 로딩 단일 규칙 정의소 (single source of truth).

여기 정의된 규칙을 모든 스크립트가 공유한다.

1. 제외 시즌: `EXCLUDED_SEASONS = frozenset()`
   2008~2026 19개 시즌이 모두 공식 기록을 보유한다(2010년 북원리그·일요리그 포함, 2010 영서리그는 없음).
   제외 시즌 규칙은 후일 다른 시즌을 제외할 때만 이 집합에 추가한다.
2. 몰수/기권 경기: `is_forfeit_game(g)`
   박스스코어 스키마의 `is_forfeit_candidate` 와 일정 스키마의 `is_forfeit` 를 모두 인식한다.
3. 박스스코어 경기 로드: `load_games(season, include_forfeits=False, regular_only=False)`
   `data/out/games/games_{season}.json` 을 읽는다. 제외 시즌(현재 없음)은 항상 빈 리스트,
   기본값은 몰수/기권 경기를 뺀다. `regular_only=True` 면 정규리그가 아닌 경기
   (`stage` 있음 · 컵대회 시장기/협회장기/연합회장기)도 뺀다.
4. 정규리그 판별: `is_regular_league_game(game)` — `stage` 없음 + 컵대회 라벨 아님.
5. 구단 계보: `load_team_lineage()` · `canonical_club_id(club_id)`
   이름이 바뀐 구단을 같은 club_id 로 묶는다.

새 스크립트 사용 예::

    from core.loader import load_games, is_excluded_season

    games = load_games(2026)            # 몰수경기 자동 제외
    all_2026 = load_games(2026, include_forfeits=True)
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "public" / "data"
GAMES = DATA / "games"
OUT_GAMES = ROOT / "data" / "out" / "games"
LINEAGE_PATH = GAMES / "team_lineage.json"

#: 제외 시즌 — 2008~2026 은 19개 시즌 연속 공식 기록이 있어 현재 제외 시즌이 없다.
EXCLUDED_SEASONS: frozenset[int] = frozenset()

#: 컵대회(정규리그 아님) 라벨 키워드 — 시장기 · 협회장기 · 연합회장기
CUP_KEYWORDS: tuple[str, ...] = ("시장기", "협회장기", "연합회장기")


def _to_int_year(value: Any) -> int | None:
    """'2010', 2010, ' 2010 ' 같은 입력을 정수 연도로 정규화한다."""
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return None


def is_excluded_season(year: Any) -> bool:
    """제외 시즌(EXCLUDED_SEASONS)이면 True. 문자열 '2010' 과 정수 2010 모두 허용."""
    yr = _to_int_year(year)
    return yr in EXCLUDED_SEASONS if yr is not None else False


def is_forfeit_game(game: dict[str, Any]) -> bool:
    """몰수/기권 경기 여부. 박스스코어·일정 두 스키마의 플래그를 모두 대응한다."""
    if not isinstance(game, dict):
        return False
    if game.get("is_forfeit_candidate") or game.get("is_forfeit"):
        return True
    # 2027 일정 스키마(schedule_upcoming): status == "forfeit"
    return str(game.get("status") or "").strip().lower() == "forfeit"


def is_regular_league_game(game: dict[str, Any]) -> bool:
    """정규리그 경기 여부 (SSOT) — 스테이지(stage) 경기·컵대회(시장기/협회장기/연합회장기) 제외."""
    if not isinstance(game, dict):
        return False
    if game.get("stage"):
        return False
    blob = f"{game.get('league_norm') or ''} {game.get('league_label') or ''}"
    return not any(kw in blob for kw in CUP_KEYWORDS)


def _reject_non_finite(value: str) -> Any:
    """JSON NaN/Infinity 리터럴 차단 — 유한수 계약 위반을 파싱 단계에서 거부한다."""
    raise ValueError(f"비유한 JSON 리터럴({value})은 허용되지 않습니다")


def _read_json(path: Path) -> Any:
    with path.open(encoding="utf-8") as fp:
        return json.load(fp, parse_constant=_reject_non_finite)


def load_games(
    season: Any,
    include_forfeits: bool = False,
    regular_only: bool = False,
) -> list[dict[str, Any]]:
    """`data/out/games/games_{season}.json` 박스스코어 경기 목록을 로드한다.

    - 제외 시즌(EXCLUDED_SEASONS)이면 파일을 읽지 않고 항상 `[]` 를 돌려준다.
    - `include_forfeits=False`(기본)이면 몰수/기권 경기(`is_forfeit_game`)를 제외한다.
    - `regular_only=True` 면 정규리그가 아닌 경기(`is_regular_league_game` False — stage·컵대회)를 제외한다.
    """
    if is_excluded_season(season):
        return []
    yr = _to_int_year(season)
    if yr is None:
        raise ValueError(f"season must be a year: {season!r}")
    path = OUT_GAMES / f"games_{yr}.json"
    if not path.exists():
        return []
    rows = _read_json(path)
    if not isinstance(rows, list):
        return []
    out = rows if include_forfeits else [g for g in rows if not is_forfeit_game(g)]
    if regular_only:
        out = [g for g in out if is_regular_league_game(g)]
    return out


@lru_cache(maxsize=1)
def _load_lineage_raw() -> dict[str, Any]:
    if not LINEAGE_PATH.exists():
        return {"meta": {}, "clubs": []}
    data = _read_json(LINEAGE_PATH)
    if not isinstance(data, dict):
        return {"meta": {}, "clubs": []}
    return data


def load_team_lineage() -> dict[str, Any]:
    """`public/data/games/team_lineage.json` (구단 개명 계보) 로드 — 읽기 전용 캐시."""
    return _load_lineage_raw()


@lru_cache(maxsize=1)
def _club_id_index() -> dict[str, str]:
    index: dict[str, str] = {}
    for club in load_team_lineage().get("clubs") or []:
        if not isinstance(club, dict):
            continue
        cid = str(club.get("club_id") or "").strip()
        if cid:
            index[cid] = cid
    return index


def canonical_club_id(club_id: Any) -> str:
    """구단 식별자를 계보의 정규 club_id 로 정규화한다.

    - `'C:1435'` 같은 접두사와 공백을 제거한다.
    - 계보에 등록된 club_id 면 그 id 를, 없으면 정규화한 원본을 돌려준다.
    - 빈 값·`'0'` 은 빈 문자열.
    """
    raw = str(club_id if club_id is not None else "").strip()
    if raw.startswith("C:"):
        raw = raw[2:].strip()
    if not raw or raw == "0":
        return ""
    return _club_id_index().get(raw, raw)
