#!/usr/bin/env python3
"""핵심 공개 데이터 JSON 15종 + 연도별 시즌 샤드(2026+ 경기 박스스코어)의 계약(contract) 명세와 검사기.

`scripts/pipeline.py --check` 와 `--manifest` 가 이 명세를 그대로 사용한다.
각 계약은 ① 경로 ② 필수 최상위 키 ③ 최소 행/키 수 ④ 시즌 범위 규칙을 담는다.
연도별로 늘어나는 샤드(`games/boxscores_{연도}.json` — V3 E-02)는 `SHARD_CONTRACTS` 가
패턴에 맞는 모든 파일을 자동으로 검사·manifest 추적한다(2027 시즌이 열리면 코드 수정 0).

시즌 범위 규칙 요약
- 2008~2026 은 19개 시즌 연속 공식 기록을 보유한다(2010 북원리그·일요리그 포함).
- 2010 시즌은 영서리그 기록이 없어 `gold_glove.leagues.yeongseo.seasons` 에만 2010 이 없다.
- 제외 시즌(`core.loader.EXCLUDED_SEASONS`)은 현재 비어 있다.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from core.loader import DATA, EXCLUDED_SEASONS, ROOT  # noqa: F401  (ROOT 재노출)

#: 계약 위반 메시지 prefix
CONTRACT_PREFIX = "contract"


@dataclass(frozen=True)
class CoreContract:
    """핵심 데이터 JSON 1종의 계약 명세."""

    key: str
    path: str  # public/data 기준 상대 경로
    required_keys: tuple[str, ...]
    min_counts: tuple[tuple[str, int], ...] = ()
    schema_version: int = 1
    excluded_seasons: tuple[int, ...] = ()
    exclusion_rule: str = ""
    #: manifest.json 해시 추적 여부 — 별도 배치(fetch_upcoming_schedule.py 등)가 수시로 갱신하는
    #: 파일(schedule_upcoming)은 계약(구조·시즌 규칙)만 검사하고 manifest 해시에서는 뺸다.
    in_manifest: bool = True


CONTRACTS: tuple[CoreContract, ...] = (
    CoreContract(
        key="gold_glove",
        path="games/gold_glove.json",
        required_keys=("meta", "leagues"),
        min_counts=(("leagues", 2), ("meta.seasons", 19)),
        schema_version=2,
        exclusion_rule="meta.seasons 2008~2026 19시즌(2010 포함) · leagues.bukwon.seasons 에 2010 포함 · 영서에 2010 없음 · excludedSeasons 에 2010 없음",
    ),
    CoreContract(
        key="player_badges",
        path="games/player_badges.json",
        required_keys=("meta", "players"),
        min_counts=(("players", 1000), ("meta.catalog", 20)),
        schema_version=1,
        exclusion_rule="meta.excludedSeasons 에 2010 없음 · 2010 시즌 배지 포함",
    ),
    CoreContract(
        key="player_splits",
        path="games/player_splits.json",
        required_keys=("meta", "players"),
        min_counts=(("players", 3000),),
        schema_version=1,
        exclusion_rule="meta.excludedSeasons 에 2010 없음 · meta.seasonRange 시작 <= 2010",
    ),
    CoreContract(
        key="lineup_defense",
        path="games/lineup_defense.json",
        required_keys=("meta", "lgPos", "lgCh", "muCh", "teamMap", "clubs"),
        min_counts=(("clubs", 30),),
        schema_version=2,
        exclusion_rule="meta.seasons(최근 3시즌) 에 제외 시즌 없음",
    ),
    CoreContract(
        key="wrapped_2026",
        path="games/wrapped_2026.json",
        required_keys=("meta", "batters", "pitchers"),
        min_counts=(("batters", 400), ("pitchers", 100)),
        schema_version=1,
        exclusion_rule="meta.season == 2026",
    ),
    CoreContract(
        key="team_lineage",
        path="games/team_lineage.json",
        required_keys=("meta", "clubs"),
        min_counts=(("clubs", 35),),
        schema_version=1,
        exclusion_rule="championships · runnerUps 는 2011~2026 포스트시즌 기준 (2010 포스트시즌 없음)",
    ),
    CoreContract(
        key="player_traits_map",
        path="games/player_traits_map.json",
        required_keys=("meta", "players"),
        min_counts=(("players", 3000),),
        schema_version=1,
        exclusion_rule="선수 정적 속성 맵(시즌 집계 아님) — 시즌 범위 규칙 해당 없음",
    ),
    CoreContract(
        key="playoff_summary",
        path="playoff_summary.json",
        required_keys=("meta", "champions"),
        min_counts=(("champions", 30),),
        schema_version=1,
        exclusion_rule="champions 시즌에 2010 없음 (2011~2026 포스트시즌)",
    ),
    CoreContract(
        key="team_rankings_official",
        path="team_rankings_official.json",
        required_keys=("meta", "offense", "defense"),
        min_counts=(("offense", 600), ("defense", 600)),
        schema_version=1,
        exclusion_rule="협회 공식 팀 순위 원문 — 2008~2026 19시즌(2010 원주북원리그 일요리그 포함) 보존",
    ),
    CoreContract(
        key="game_ml_insights",
        path="math/game_ml_insights.json",
        required_keys=(
            "meta",
            "teamPower",
            "seasonTeamPower",
            "xwobaCv",
            "batterQuality",
            "pitcherLoad",
        ),
        min_counts=(
            ("batterQuality", 2600),
            ("pitcherLoad", 950),
            ("seasonTeamPower", 19),
            ("xwobaCv.pairsTested", 15),
        ),
        schema_version=1,
        exclusion_rule=(
            "seasonTeamPower 에 '2010' 키 포함 · xwobaCv.pairsTested 에 2010 쌍 포함 · "
            "2010 단독 선수도 batterQuality/pitcherLoad 에 포함"
        ),
    ),
    CoreContract(
        key="hall_of_fame",
        path="games/hall_of_fame.json",
        required_keys=("meta", "legends", "clubs"),
        min_counts=(("legends.batters", 10), ("legends.pitchers", 10), ("clubs", 30)),
        schema_version=1,
        exclusion_rule="meta.seasons 에 2010 포함(2008~2026 19시즌) · meta.excludedSeasons 에 2010 없음",
    ),
    CoreContract(
        key="gym_leaders",
        path="games/gym_leaders.json",
        required_keys=("meta", "leagues"),
        min_counts=(("leagues", 2),),
        schema_version=1,
        exclusion_rule="meta.season·prevSeason 은 최신 시즌(2010 아님) · meta.excludedSeasons 에 2010 없음",
    ),
    CoreContract(
        key="player_badges_v2_1",
        path="games/player_badges_v2_1.json",
        required_keys=("meta", "players", "seasonal", "titles", "authority"),
        min_counts=(
            ("meta.catalog", 141),
            ("meta.seasonalCatalog", 24),
            ("players", 800),
            ("seasonal", 400),
            ("titles", 150),
            ("authority", 150),
        ),
        schema_version=1,
        exclusion_rule=(
            "meta.seasons.completedMax == config/title-rules.json seasons.completedMax(2026) · "
            "titles·seasonal 은 2008~2026 북원·영서(2011 토요리그 제외, 2014 영서 클래식·첼린저 2분할, 2010 북원 포함) · "
            "한 경기 19토큰 frozen:true(19시즌 2008~2026 보정)"
        ),
    ),
    CoreContract(
        key="monthly_mvp",
        path="games/monthly_mvp.json",
        required_keys=("schemaVersion", "minSeason", "criteria", "months"),
        min_counts=(),
        schema_version=1,
        exclusion_rule="minSeason >= 2011 (2027+ 월간 MVP) · months[*].month 에 2010- 없음",
    ),
    CoreContract(
        key="schedule_upcoming",
        path="games/schedule_upcoming.json",
        required_keys=("season", "updatedAt", "sourceUrl", "games"),
        min_counts=(),
        schema_version=1,
        exclusion_rule="season != 2010 (2027 시즌 일정) · games[*].date 에 2010 없음",
        in_manifest=False,  # fetch_upcoming_schedule.py 가 별도 갱신 — manifest 해시 추적 제외
    ),
)

CONTRACT_BY_KEY: dict[str, CoreContract] = {c.key: c for c in CONTRACTS}
CONTRACT_BY_PATH: dict[str, CoreContract] = {c.path: c for c in CONTRACTS}


@dataclass(frozen=True)
class ShardContract:
    """연도별로 늘어나는 경량 샤드 계약 — `{prefix}{연도}{suffix}` 파일 전부를 검사한다.

    예: `games/boxscores_2026.json` · `games/boxscores_2027.json` (V3 E-02 경기 박스스코어·게임로그).
    새 시즌 파일이 생기면 계약 코드를 고치지 않고도 자동으로 검증·manifest 추적 대상이 된다.
    """

    key: str
    prefix: str  # public/data 기준 상대 경로 접두사 (예: "games/boxscores_")
    suffix: str = ".json"
    required_keys: tuple[str, ...] = ()
    min_counts: tuple[tuple[str, int], ...] = ()
    schema_version: int = 1
    min_season: int = 2026
    in_manifest: bool = True
    exclusion_rule: str = ""


SHARD_CONTRACTS: tuple[ShardContract, ...] = (
    ShardContract(
        key="game_boxscores",
        prefix="games/boxscores_",
        suffix=".json",
        required_keys=("meta", "players", "games", "bat", "pit"),
        min_counts=(("games", 100), ("players", 100)),
        schema_version=1,
        min_season=2026,
        exclusion_rule=(
            "2026+ 시즌별 경량 박스스코어(games/boxscores_{연도}.json) — 정규리그만 · 몰수 경기 포함(ff=1) · "
            "컵대회/스테이지 제외 · meta.season == 파일 연도 · ip_str 은 outs%3(0~2)만"
        ),
    ),
)
SHARD_CONTRACT_BY_KEY: dict[str, ShardContract] = {c.key: c for c in SHARD_CONTRACTS}


def shard_contract_relpaths(data_dir: Path, contract: ShardContract) -> list[tuple[int, str, Path]]:
    """`{prefix}{연도}{suffix}` 패턴에 맞는 샤드 파일을 (연도, data_dir 상대 경로, 절대 경로) 로 돌려준다."""
    folder_rel, _, file_prefix = contract.prefix.rpartition("/")
    folder = data_dir / folder_rel if folder_rel else data_dir
    if not folder.exists():
        return []
    pat = re.compile(rf"^{re.escape(file_prefix)}(\d{{4}}){re.escape(contract.suffix)}$")
    out: list[tuple[int, str, Path]] = []
    for fp in folder.iterdir():
        if not fp.is_file():
            continue
        m = pat.match(fp.name)
        if not m:
            continue
        rel = f"{folder_rel}/{fp.name}" if folder_rel else fp.name
        out.append((int(m.group(1)), rel, fp))
    out.sort(key=lambda t: t[0])
    return out


def _shard_contract_violations(base: Path, contract: ShardContract) -> list[str]:
    """시즌 샤드 계약 — 파일 존재·필수 키·최소 건수·meta.season 일치·최소 시즌·제외 시즌 규칙."""
    errs: list[str] = []
    label = f"[{contract.key}]"
    files = shard_contract_relpaths(base, contract)
    if not files:
        return [
            f"{label} 파일이 없습니다: {contract.prefix}YYYY{contract.suffix} — "
            "scripts/build_game_logs.py 를 실행하세요"
        ]
    for year, rel, path in files:
        try:
            data = _read_json(path)
        except Exception as exc:  # noqa: BLE001 - 파싱 실패도 계약 위반
            errs.append(f"{label} {rel} JSON 파싱 실패: {exc}")
            continue
        if not isinstance(data, dict):
            errs.append(f"{label} {rel} 최상위가 객체가 아닙니다")
            continue
        if year < contract.min_season:
            errs.append(f"{label} {rel} — 시즌 {year} 은 최소 시즌 {contract.min_season} 미만입니다 (19시즌 전체 공개 금지)")
        if year in EXCLUDED_SEASONS:
            errs.append(f"{label} {rel} — 제외 시즌 {year} 입니다")
        for key in contract.required_keys:
            if key not in data:
                errs.append(f"{label} {rel} 필수 키 '{key}' 누락")
        for dotted, minimum in contract.min_counts:
            value = get_path(data, dotted)
            if value is None:
                errs.append(f"{label} {rel} 계약 경로 '{dotted}' 없음")
                continue
            count = _len_of(value)
            if count < minimum:
                errs.append(f"{label} {rel} '{dotted}' {count}건 — 최소 {minimum}건 미달")
        meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
        if str(meta.get("season")) != str(year):
            errs.append(
                f"{label} {rel} meta.season({meta.get('season')!r}) 이 파일 연도({year})와 다릅니다"
            )
        fields = meta.get("fields") if isinstance(meta.get("fields"), dict) else {}
        for fkey in ("game", "player", "bat", "pit"):
            if not isinstance(fields.get(fkey), list) or not fields.get(fkey):
                errs.append(f"{label} {rel} meta.fields.{fkey} 가 비어 있습니다")
    return errs


def get_path(data: Any, dotted: str) -> Any:
    """`a.b.c` 점 표기 경로로 중첩 값을 꺼낸다. 없으면 None."""
    cur = data
    for part in dotted.split("."):
        if isinstance(cur, dict):
            cur = cur.get(part)
        elif isinstance(cur, list) and part.isdigit():
            idx = int(part)
            cur = cur[idx] if 0 <= idx < len(cur) else None
        else:
            return None
        if cur is None:
            return None
    return cur


def _reject_non_finite(value: str) -> Any:
    """JSON NaN/Infinity 리터럴 차단 — 유한수 계약 위반을 파싱 단계에서 거부한다."""
    raise ValueError(f"비유한 JSON 리터럴({value})은 허용되지 않습니다")


def _read_json(path: Path) -> Any:
    with path.open(encoding="utf-8") as fp:
        return json.load(fp, parse_constant=_reject_non_finite)


def _len_of(value: Any) -> int:
    if isinstance(value, (dict, list, tuple, set, str)):
        return len(value)
    return 0


def _ints(values: Any) -> set[int]:
    out: set[int] = set()
    if isinstance(values, (list, tuple, set)):
        for v in values:
            try:
                out.add(int(v))
            except (TypeError, ValueError):
                continue
    return out


def _check_2010_rule(contract: CoreContract, data: Any) -> list[str]:
    """계약별 시즌 범위(2008~2026 19시즌 연속 · 2010 북원리그 포함) 규칙을 검사한다."""
    errs: list[str] = []
    label = f"[{contract.key}]"
    if not isinstance(data, dict):
        return errs
    meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
    key = contract.key
    excluded_strs = {str(s) for s in EXCLUDED_SEASONS}
    restored = "2010"

    if key == "gold_glove":
        seasons = {str(s) for s in (meta.get("seasons") or [])}
        if restored not in seasons:
            errs.append(f"{label} meta.seasons 에 2010 이 없습니다")
        if seasons & excluded_strs:
            errs.append(f"{label} meta.seasons 에 제외 시즌이 있습니다")
        rules = meta.get("rules") if isinstance(meta.get("rules"), dict) else {}
        if restored in {str(x) for x in (rules.get("excludedSeasons") or [])}:
            errs.append(f"{label} meta.rules.excludedSeasons 에 2010 이 남아 있습니다")
        leagues = data.get("leagues") if isinstance(data.get("leagues"), dict) else {}
        bukwon = leagues.get("bukwon") if isinstance(leagues.get("bukwon"), dict) else {}
        yeongseo = leagues.get("yeongseo") if isinstance(leagues.get("yeongseo"), dict) else {}
        if restored not in (bukwon.get("seasons") or {}):
            errs.append(f"{label} leagues.bukwon.seasons 에 2010 이 없습니다")
        if restored in (yeongseo.get("seasons") or {}):
            errs.append(f"{label} leagues.yeongseo.seasons 에 2010 이 있습니다 (2010 영서리그 기록 없음)")
    elif key == "player_badges":
        if restored in {str(x) for x in (meta.get("excludedSeasons") or [])}:
            errs.append(f"{label} meta.excludedSeasons 에 2010 이 남아 있습니다")
    elif key == "player_splits":
        if restored in {str(x) for x in (meta.get("excludedSeasons") or [])}:
            errs.append(f"{label} meta.excludedSeasons 에 2010 이 남아 있습니다")
        rng = meta.get("seasonRange")
        if isinstance(rng, (list, tuple)) and rng:
            try:
                if int(rng[0]) > 2010:
                    errs.append(f"{label} meta.seasonRange 시작이 2010 보다 큽니다: {rng}")
            except (TypeError, ValueError):
                errs.append(f"{label} meta.seasonRange 형식이 이상합니다: {rng}")
    elif key == "lineup_defense":
        seasons = {str(s) for s in (meta.get("seasons") or [])}
        if seasons & excluded_strs:
            errs.append(f"{label} meta.seasons 에 제외 시즌이 있습니다")
    elif key == "wrapped_2026":
        if str(meta.get("season")) != "2026":
            errs.append(f"{label} meta.season 이 2026 이 아닙니다: {meta.get('season')!r}")
    elif key in ("team_lineage", "playoff_summary", "player_traits_map", "team_rankings_official"):
        pass  # 2010 포스트시즌 없음 · 정적 속성 맵 · 공식 원문(2010 포함 보존)
    elif key == "game_ml_insights":
        stp = data.get("seasonTeamPower")
        if isinstance(stp, dict) and restored not in stp:
            errs.append(f"{label} seasonTeamPower 에 2010 시즌 키가 없습니다")
        pairs = (data.get("xwobaCv") or {}).get("pairsTested") if isinstance(data.get("xwobaCv"), dict) else None
        if isinstance(pairs, list):
            has_2010 = any(
                any(str(v) == restored for v in (pair if isinstance(pair, (list, tuple)) else [pair]))
                for pair in pairs
            )
            if not has_2010:
                errs.append(f"{label} xwobaCv.pairsTested 에 2010 쌍이 없습니다")
    elif key == "hall_of_fame":
        seasons = {str(s) for s in (meta.get("seasons") or [])}
        if restored not in seasons:
            errs.append(f"{label} meta.seasons 에 2010 이 없습니다")
        if seasons & excluded_strs:
            errs.append(f"{label} meta.seasons 에 제외 시즌이 있습니다")
        if restored in {str(x) for x in (meta.get("excludedSeasons") or [])}:
            errs.append(f"{label} meta.excludedSeasons 에 2010 이 남아 있습니다")
    elif key == "gym_leaders":
        if restored in {str(x) for x in (meta.get("excludedSeasons") or [])}:
            errs.append(f"{label} meta.excludedSeasons 에 2010 이 남아 있습니다")
        if str(meta.get("season")) == restored or str(meta.get("prevSeason")) == restored:
            errs.append(f"{label} meta.season/prevSeason 이 제외 시즌 2010 입니다")
    elif key == "player_badges_v2_1":
        seasons = meta.get("seasons") if isinstance(meta.get("seasons"), dict) else {}
        try:
            if int(seasons.get("completedMax")) != 2026:
                errs.append(f"{label} meta.seasons.completedMax 가 2026 이 아닙니다: {seasons.get('completedMax')!r}")
        except (TypeError, ValueError):
            errs.append(f"{label} meta.seasons.completedMax 형식이 이상합니다: {seasons.get('completedMax')!r}")
        titles = data.get("titles") if isinstance(data.get("titles"), dict) else {}
        has_2010 = any(
            isinstance(rows, list) and any(isinstance(r, list) and len(r) >= 3 and str(r[0]) == restored and r[1] == "북원" for r in rows)
            for rows in titles.values()
        )
        if not has_2010:
            errs.append(f"{label} titles 에 2010 북원 타이틀이 없습니다")
        if any(
            isinstance(rows, list) and any(isinstance(r, list) and len(r) >= 3 and "토요" in str(r[1]) for r in rows)
            for rows in titles.values()
        ):
            errs.append(f"{label} titles 에 2011 토요리그 타이틀이 있습니다")
        seasonal = data.get("seasonal") if isinstance(data.get("seasonal"), dict) else {}
        league_names = meta.get("leagueNames") if isinstance(meta.get("leagueNames"), list) else []
        if any("토요" in str(nm) for nm in league_names):
            errs.append(f"{label} meta.leagueNames 에 토요리그가 있습니다: {league_names}")
        if any(
            isinstance(rows, list) and any(isinstance(r, list) and len(r) >= 2 and int(r[0]) > 2026 for r in rows)
            for rows in seasonal.values()
        ):
            errs.append(f"{label} seasonal 에 2027+ 진행 중 시즌 업적이 있습니다")
    elif key == "monthly_mvp":
        try:
            if int(data.get("minSeason")) <= 2010:
                errs.append(f"{label} minSeason 이 2010 이하입니다: {data.get('minSeason')!r}")
        except (TypeError, ValueError):
            errs.append(f"{label} minSeason 형식이 이상합니다: {data.get('minSeason')!r}")
    elif key == "schedule_upcoming":
        if str(data.get("season")) == restored:
            errs.append(f"{label} season 이 제외 시즌 2010 입니다")

    return errs


SPLITS_DIR_NAME = "splits"
SPLITS_PREFIX_LEN = 2


def _split_prefix(player_id: str) -> str:
    """build_player_splits._safe_prefix 와 동일: 소문자 a-z0-9_ 만 허용하고 2자로 '_' 패딩."""
    raw = str(player_id)[:SPLITS_PREFIX_LEN].lower()
    prefix = re.sub(r"[^a-z0-9_]", "_", raw)
    return prefix.ljust(SPLITS_PREFIX_LEN, "_") if len(prefix) < SPLITS_PREFIX_LEN else prefix


def _player_split_shard_violations(data_dir: Path, players: Any) -> list[str]:
    """player_splits.json 앞 2자 샤드(games/splits/)의 계약 검사.

    - splits/index.json 이 meta(제외 시즌 2010 · seasonRange)와 샤드 목록을 갖춘다.
    - index.shards 키 집합과 선수 ID 접두사에서 기대되는 접두사 집합이 일치한다.
    - 선언된 샤드 파일이 모두 있고, 각 파일의 선수 키 접두사·수량이 index 와 맞는다.
    (값 단위의 정확한 일치 비교는 check_data_integrity.py 가 담당한다)
    """
    errs: list[str] = []
    label = "[player_splits_shards]"
    if not isinstance(players, dict) or not players:
        return errs
    splits_dir = data_dir / "games" / SPLITS_DIR_NAME
    index_path = splits_dir / "index.json"
    if not index_path.exists():
        return [f"{label} 파일이 없습니다: games/{SPLITS_DIR_NAME}/index.json — scripts/build_player_splits.py 를 실행하세요"]
    try:
        index = _read_json(index_path)
    except Exception as exc:  # noqa: BLE001
        return [f"{label} games/{SPLITS_DIR_NAME}/index.json JSON 파싱 실패: {exc}"]
    if not isinstance(index, dict):
        return [f"{label} games/{SPLITS_DIR_NAME}/index.json 최상위가 객체가 아닙니다"]

    if index.get("prefixLen") != SPLITS_PREFIX_LEN:
        errs.append(f"{label} index.prefixLen 이 {SPLITS_PREFIX_LEN} 이 아닙니다: {index.get('prefixLen')!r}")

    meta = index.get("meta") if isinstance(index.get("meta"), dict) else {}
    if 2010 in _ints(meta.get("excludedSeasons")):
        errs.append(f"{label} index.meta.excludedSeasons 에 2010 이 남아 있습니다")
    rng = meta.get("seasonRange")
    if isinstance(rng, (list, tuple)) and rng:
        try:
            if int(rng[0]) > 2010:
                errs.append(f"{label} index.meta.seasonRange 시작이 2010 보다 큽니다: {rng}")
        except (TypeError, ValueError):
            errs.append(f"{label} index.meta.seasonRange 형식이 이상합니다: {rng}")

    shards = index.get("shards")
    if not isinstance(shards, dict) or not shards:
        errs.append(f"{label} index.shards 가 비어 있습니다")
        return errs

    expected: dict[str, int] = {}
    for pid in players:
        prefix = _split_prefix(str(pid))
        expected[prefix] = expected.get(prefix, 0) + 1
    if index.get("playerCount") != len(players):
        errs.append(f"{label} index.playerCount={index.get('playerCount')!r} 가 실제 {len(players)}명과 다릅니다")
    missing = sorted(set(expected) - set(shards))
    extra = sorted(set(shards) - set(expected))
    if missing:
        errs.append(f"{label} index.shards 에 빠진 접두사 {len(missing)}개: {missing[:5]}")
    if extra:
        errs.append(f"{label} index.shards 에 불필요한 접두사 {len(extra)}개: {extra[:5]}")

    for prefix in sorted(set(expected) & set(shards)):
        if shards[prefix] != expected[prefix]:
            errs.append(
                f"{label} index.shards[{prefix}]={shards[prefix]!r} 가 실제 {expected[prefix]}명과 다릅니다"
            )
        path = splits_dir / f"{prefix}.json"
        if not path.exists():
            errs.append(f"{label} 샤드 파일이 없습니다: games/{SPLITS_DIR_NAME}/{prefix}.json")
            continue
        try:
            shard = _read_json(path)
        except Exception as exc:  # noqa: BLE001
            errs.append(f"{label} games/{SPLITS_DIR_NAME}/{prefix}.json JSON 파싱 실패: {exc}")
            continue
        if not isinstance(shard, dict):
            errs.append(f"{label} games/{SPLITS_DIR_NAME}/{prefix}.json 최상위가 객체가 아닙니다")
            continue
        if len(shard) != expected[prefix]:
            errs.append(
                f"{label} games/{SPLITS_DIR_NAME}/{prefix}.json 선수 {len(shard)}명이 기대 {expected[prefix]}명과 다릅니다"
            )
        bad_prefix = [k for k in shard if _split_prefix(str(k)) != prefix]
        if bad_prefix:
            errs.append(f"{label} games/{SPLITS_DIR_NAME}/{prefix}.json 접두사와 다른 선수 키 {len(bad_prefix)}건")
    return errs


def contract_violations(data_dir: Path | None = None) -> list[str]:
    """핵심 데이터 JSON(CONTRACTS 전종 + 시즌 샤드 SHARD_CONTRACTS)을 읽어 계약 위반 목록을 돌려준다(파일 수정 없음)."""
    base = data_dir or DATA
    errors: list[str] = []
    for contract in CONTRACTS:
        path = base / contract.path
        if not path.exists():
            errors.append(f"[{contract.key}] 파일이 없습니다: {contract.path}")
            continue
        try:
            data = _read_json(path)
        except Exception as exc:  # noqa: BLE001 - 파싱 실패도 계약 위반
            errors.append(f"[{contract.key}] JSON 파싱 실패: {exc}")
            continue
        if not isinstance(data, dict):
            errors.append(f"[{contract.key}] 최상위가 객체가 아닙니다")
            continue

        for key in contract.required_keys:
            if key not in data:
                errors.append(f"[{contract.key}] 필수 키 '{key}' 누락")

        for dotted, minimum in contract.min_counts:
            value = get_path(data, dotted)
            if value is None:
                errors.append(f"[{contract.key}] 계약 경로 '{dotted}' 없음")
                continue
            count = _len_of(value)
            if count < minimum:
                errors.append(
                    f"[{contract.key}] '{dotted}' {count}건 — 최소 {minimum}건 미달"
                )

        errors.extend(_check_2010_rule(contract, data))
        if contract.key == "player_splits":
            errors.extend(_player_split_shard_violations(base, data.get("players")))
    for shard_contract in SHARD_CONTRACTS:
        errors.extend(_shard_contract_violations(base, shard_contract))
    return errors


def contract_counts(data_dir: Path | None = None) -> dict[str, int | None]:
    """manifest 요약용 계약 카운트(`contract.field` → 건수). 시즌 샤드는 시즌 합계."""
    base = data_dir or DATA
    summary: dict[str, int | None] = {}
    for contract in CONTRACTS:
        path = base / contract.path
        try:
            data = _read_json(path)
        except Exception:  # noqa: BLE001
            data = None
        for dotted, _minimum in contract.min_counts:
            value = get_path(data, dotted) if data is not None else None
            summary[f"{contract.key}.{dotted}"] = _len_of(value) if value is not None else None
    for shard_contract in SHARD_CONTRACTS:
        files = shard_contract_relpaths(base, shard_contract)
        loaded: list[Any] = []
        for _year, _rel, path in files:
            try:
                loaded.append(_read_json(path))
            except Exception:  # noqa: BLE001
                loaded.append(None)
        for dotted, _minimum in shard_contract.min_counts:
            total = 0
            for data in loaded:
                value = get_path(data, dotted) if data is not None else None
                total += _len_of(value) if value is not None else 0
            summary[f"{shard_contract.key}.{dotted}"] = total
        summary[f"{shard_contract.key}.seasons"] = len(files)
    return summary


def file_schema_version(contract: CoreContract | ShardContract, data: Any) -> int:
    """파일 meta.version 이 있으면 그 값을, 없으면 계약 기본값을 쓴다."""
    if isinstance(data, dict):
        meta = data.get("meta")
        if isinstance(meta, dict):
            v = meta.get("version")
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                return int(v)
    return contract.schema_version
