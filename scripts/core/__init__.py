"""WONJU.GG 데이터 파이프라인 공용 코어 패키지.

- `core.loader`   : 제외 시즌(현재 없음)·몰수경기·구단 계보 같은 단일 규칙 정의소
- `core.contracts`: 핵심 데이터 JSON 14종의 경로·필수 키·최소 행 수·시즌 범위 계약 명세

새 스크립트에서 바로 재사용하는 예:

    from core.loader import (
        EXCLUDED_SEASONS,
        is_excluded_season,
        is_forfeit_game,
        load_games,
        load_team_lineage,
        canonical_club_id,
    )

    for g in load_games(2026):          # 몰수경기 자동 제외
        ...
    if is_excluded_season(year):
        continue
"""

from .loader import (  # noqa: F401
    DATA,
    EXCLUDED_SEASONS,
    GAMES,
    OUT_GAMES,
    ROOT,
    canonical_club_id,
    is_excluded_season,
    is_forfeit_game,
    load_games,
    load_team_lineage,
)

__all__ = [
    "ROOT",
    "DATA",
    "GAMES",
    "OUT_GAMES",
    "EXCLUDED_SEASONS",
    "is_excluded_season",
    "is_forfeit_game",
    "load_games",
    "load_team_lineage",
    "canonical_club_id",
]
