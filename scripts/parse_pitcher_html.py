#!/usr/bin/env python3
"""Parse local pitcher leaderboard HTML into season and career JSON datasets."""

from __future__ import annotations

import argparse
import html
import json
import math
import re
import shutil
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, urlparse


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CONFIG = ROOT / "config" / "league-rules.json"
DEFAULT_INPUT_DIR = ROOT / "data" / "raw"
DEFAULT_OUT_DIR = ROOT / "data" / "out"
DEFAULT_PUBLIC_DIR = ROOT / "public" / "data"

STAT_FIELDS = (
    "g", "w", "l", "sv", "hld", "bsv", "cg", "sho",
    "bf", "ab", "h", "hr", "r", "er",
    "sh", "sf", "bb", "ibb", "hbp", "so", "wp", "bk", "np",
)
RATE_FIELDS = ("era", "whip", "win_pct")
HEADER_ALIASES = {
    "name": {"선수명", "선수", "이름", "투수명", "투수", "player", "name"},
    "team": {"팀명", "팀", "구단명", "구단", "team", "club"},
    "season": {"시즌", "연도", "년도", "year", "season"},
    "league_id": {"리그id", "리그번호", "leagueid", "leagueidx"},
    "team_games": {"팀경기수", "정식경기수", "리그경기수", "팀게임", "teamgames"},
    "g": {"경기", "경기수", "등판", "등판수", "선수게임", "게임", "g"},
    "w": {"승", "승리", "w"},
    "l": {"패", "패배", "l"},
    "sv": {"세", "세이브", "sv", "s"},
    "hld": {"홀", "홀드", "hld", "hd"},
    "bsv": {"블론", "블론세이브", "bsv", "bs"},
    "cg": {"완투", "cg"},
    "sho": {"완봉", "sho"},
    "outs": {"이닝", "투구이닝", "ip", "inn"},
    "bf": {"타자", "상대타자", "타자수", "bf", "tbf"},
    "ab": {"타수", "ab"},
    "h": {"피안타", "안타", "h"},
    "hr": {"피홈런", "홈런", "hr"},
    "r": {"실점", "r"},
    "er": {"자책", "자책점", "er"},
    "sh": {"희타", "희생타", "희생번트", "sh"},
    "sf": {"희비", "희생플라이", "sf"},
    "bb": {"볼넷", "bb"},
    "ibb": {"고4", "고의4구", "고의사구", "ibb"},
    "hbp": {"사구", "몸에맞는볼", "몸에맞는공", "hbp"},
    "so": {"탈삼진", "삼진", "so", "k"},
    "wp": {"폭투", "wp"},
    "bk": {"보크", "bk"},
    "np": {"투구수", "투구", "np", "pc"},
    "era": {"평균자책점", "평균자책", "방어율", "자책율", "자책률", "era"},
    "whip": {"whip", "이닝당출루허용", "이닝당출루허용률"},
    "win_pct": {"승률", "winpct", "wpct", "pct"},
}
IDENTIFIER_KEYS = {
    "player_id": ("group_code",),
    "club_id": ("club_idx",),
    "league_id": ("lig_idx", "league_id", "league_idx"),
}


def normalize_header(value: str) -> str:
    return re.sub(r"[\s_\-()/·.]", "", value).lower()


NORMALIZED_ALIASES = {
    normalize_header(alias): field
    for field, aliases in HEADER_ALIASES.items()
    for alias in aliases
}


class TableParser(HTMLParser):
    """중첩 <table> 안전 파서 — 테이블 스택 + 행/셀 컨텍스트 스택으로 안쪽/바깥쪽을 섞지 않는다."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tables: list[list[list[dict[str, object]]]] = []
        self.stack: list[list[list[dict[str, object]]]] = []
        self.row: list[dict[str, object]] | None = None
        self.cell: dict[str, object] | None = None
        self.row_ctx: list[list[dict[str, object]] | None] = []
        self.cell_ctx: list[dict[str, object] | None] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        if tag == "table":
            table: list[list[dict[str, object]]] = []
            self.tables.append(table)
            self.stack.append(table)
            # 바깥 행/셀 컨텍스트는 보관하고 안쪽 테이블용으로 새로 연다
            self.row_ctx.append(self.row)
            self.cell_ctx.append(self.cell)
            self.row = None
            self.cell = None
        elif tag == "tr" and self.stack:
            self.row = []
        elif tag in {"td", "th"} and self.row is not None:
            self.cell = {"text": [], "hrefs": []}
        elif tag == "a" and self.cell is not None and attributes.get("href"):
            self.cell["hrefs"].append(attributes["href"])

    def handle_data(self, data: str) -> None:
        if self.cell is not None:
            self.cell["text"].append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag in {"td", "th"} and self.cell is not None and self.row is not None:
            text = html.unescape(" ".join(self.cell["text"])).strip()
            self.row.append({"text": text, "hrefs": self.cell["hrefs"]})
            self.cell = None
        elif tag == "tr" and self.row is not None and self.stack:
            if self.row:
                self.stack[-1].append(self.row)
            self.row = None
        elif tag == "table":
            if self.stack:
                self.stack.pop()
            if self.row_ctx:
                self.row = self.row_ctx.pop()
            if self.cell_ctx:
                self.cell = self.cell_ctx.pop()


class GroupSelectParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.in_group_select = False
        self.current_option: dict[str, object] | None = None
        self.options: dict[str, str] = {}
        self.selected_code: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        if tag == "select":
            self.in_group_select = attributes.get("id") == "group_code"
        elif tag == "option" and self.in_group_select:
            code = (attributes.get("value") or "").strip()
            self.current_option = {
                "code": code,
                "text": [],
                "selected": "selected" in attributes,
            }

    def handle_data(self, data: str) -> None:
        if self.current_option is not None:
            self.current_option["text"].append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "option" and self.current_option is not None:
            code = str(self.current_option["code"])
            label = " ".join(self.current_option["text"]).strip()
            if code and code != "-1":
                self.options[code] = label
                if self.current_option["selected"]:
                    self.selected_code = code
            self.current_option = None
        elif tag == "select":
            self.in_group_select = False


def read_html(path: Path) -> str:
    raw = path.read_bytes()
    for encoding in ("utf-8-sig", "cp949", "euc-kr"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise UnicodeError(f"Unable to decode HTML file: {path}")


def query_value(hrefs: list[str], keys: tuple[str, ...]) -> str | None:
    for href in hrefs:
        query = parse_qs(urlparse(html.unescape(href)).query, keep_blank_values=False)
        lowered = {key.lower(): values for key, values in query.items()}
        for key in keys:
            values = lowered.get(key.lower())
            if values and values[0].strip():
                return values[0].strip()
    return None


def parse_number(value: str) -> int | float | None:
    cleaned = re.sub(r"\([^)]*\)", "", value).replace(",", "").replace("%", "").strip()
    if not cleaned or cleaned in {"-", "—", "N/A"}:
        return None
    try:
        number = float(cleaned)
    except ValueError:
        return None
    if not math.isfinite(number):
        return None
    return int(number) if number.is_integer() else number


def parse_innings_to_outs(value: str | None) -> int | None:
    """'12 1/3', '12⅓', '12.1', '2/3' 등을 아웃카운트 정수로 변환.

    결측('-', 'N/A', 빈값)이거나 '12.3' 같은 비정상 소수(소수 자리가 0/1/2 가 아님),
    해석 불가 문자열이면 `None` 을 돌려준다 (0 이닝으로 뭉개지 않는다).
    """
    if value is None:
        return None
    cleaned = str(value).replace(",", "").replace("\u00a0", " ").strip()
    if not cleaned or cleaned in {"-", "—", "–", "N/A"}:
        return None
    cleaned = cleaned.replace("⅓", " 1/3").replace("⅔", " 2/3").strip()

    match = re.fullmatch(r"(\d+)\s+([012])\s*/\s*3", cleaned)
    if match:
        return int(match.group(1)) * 3 + int(match.group(2))
    match = re.fullmatch(r"([012])\s*/\s*3", cleaned)
    if match:
        return int(match.group(1))
    match = re.fullmatch(r"(\d+)\.([012])", cleaned)
    if match:
        return int(match.group(1)) * 3 + int(match.group(2))
    if re.fullmatch(r"\d+", cleaned):
        return int(cleaned) * 3
    return None


def format_innings(outs: int) -> str:
    return f"{outs // 3}.{outs % 3}"


def calc_era(er: int, outs: int, basis_innings: int) -> float | None:
    return round((er * basis_innings * 3) / outs, 2) if outs > 0 else None


def calc_rate_per_outs(numerator: float, outs: int, multiplier: int, digits: int = 2) -> float | None:
    return round((numerator * multiplier) / outs, digits) if outs > 0 else None


def season_from_file(path: Path, configured_seasons: set[int]) -> int | None:
    # 페이지네이션 접미사(_p2 등)가 붙어도 연도 토큰만 정확히 잡는다 (예: pitcher_2026_p2 → 2026)
    matches = re.findall(r"(?<![0-9])((?:19|20)\d{2})(?![0-9])", path.stem)
    for match in reversed(matches):
        year = int(match)
        if year in configured_seasons:
            return year
    return None


def league_context(document: str, path: Path, config: dict) -> tuple[str, str]:
    # 페이지네이션 접미사(_p2 등) 제거 후 그룹코드 추출 (예: pitcher_2026_37_p2 → 37, pitcher_2026_p2 → None)
    stem_clean = re.sub(r"_p\d+$", "", path.stem)
    match = re.search(r"^pitcher_20\d{2}_(.+)$", stem_clean)
    file_group_code = match.group(1) if match else None
    group_parser = GroupSelectParser()
    group_parser.feed(document)
    group_code = file_group_code or group_parser.selected_code or "0"

    configured = config.get("leagues", {}).get(group_code)
    if configured:
        return group_code, configured["name"]
    if group_code == "0":
        return group_code, "단일리그"
    label = group_parser.options.get(group_code)
    if label:
        return group_code, label
    if group_parser.selected_code == group_code:
        label = group_parser.options.get(group_parser.selected_code)
        if label:
            return group_code, label
    return group_code, f"기타 리그 ({group_code})"


def extract_rows(path: Path, config: dict) -> list[dict]:
    document = read_html(path)
    parser = TableParser()
    parser.feed(document)
    league_group_code, league_name = league_context(document, path, config)
    kst_year = datetime.now(timezone(timedelta(hours=9))).year
    end_year = max(int(config["seasonRange"]["end"]), kst_year)
    configured_seasons = {
        s for s in range(config["seasonRange"]["start"], end_year + 1) if s != 2010
    }
    file_season = season_from_file(path, configured_seasons)
    multiplier = config["gameRules"]["qualifiedMultiplier"]
    era_min_ratio = config["gameRules"].get("eraMinAppearanceRatio", 0.5)
    default_innings = config["gameRules"].get("defaultEraInnings", 7)
    parsed: list[dict] = []

    for table in parser.tables:
        header_index = None
        field_by_column: dict[int, str] = {}
        for row_index, row in enumerate(table):
            candidate = {
                index: NORMALIZED_ALIASES[normalize_header(str(cell["text"]))]
                for index, cell in enumerate(row)
                if normalize_header(str(cell["text"])) in NORMALIZED_ALIASES
            }
            if len(candidate) >= 3 and "name" in candidate.values() and (
                "outs" in candidate.values() or "era" in candidate.values()
            ):
                header_index = row_index
                field_by_column = candidate
                break
        if header_index is None:
            continue

        for row in table[header_index + 1:]:
            values: dict[str, str] = {}
            cell_hrefs: dict[int, list[str]] = {}
            hrefs: list[str] = []
            anchor_text = ""
            for index, cell in enumerate(row):
                ch = [str(h) for h in (cell.get("hrefs") or [])]
                cell_hrefs[index] = ch
                hrefs.extend(ch)
                if ch and not anchor_text:
                    anchor_text = str(cell["text"]).strip()
                field = field_by_column.get(index)
                if field:
                    values[field] = str(cell["text"]).strip()

            # 컬럼별 href 우선 — 이름 컬럼에서 선수 링크, 그 다음 전체 href 폴백
            field_index = {field: idx for idx, field in field_by_column.items()}
            name_hrefs = cell_hrefs.get(field_index.get("name", -1), [])
            team_hrefs = cell_hrefs.get(field_index.get("team", -1), [])
            league_hrefs = cell_hrefs.get(field_index.get("league_id", -1), [])
            player_id = query_value(name_hrefs, IDENTIFIER_KEYS["player_id"]) or query_value(
                hrefs, IDENTIFIER_KEYS["player_id"]
            )
            club_id = (
                query_value(team_hrefs, IDENTIFIER_KEYS["club_id"])
                or query_value(name_hrefs, IDENTIFIER_KEYS["club_id"])
                or query_value(hrefs, IDENTIFIER_KEYS["club_id"])
            )
            if not player_id or not club_id:
                continue

            season_value = parse_number(values.get("season", ""))
            season = int(season_value) if season_value is not None else file_season
            if season not in configured_seasons or season == 2010:
                continue

            raw_name = values.get("name") or anchor_text
            if not raw_name:
                continue

            name_match = re.fullmatch(r"\s*(.*?)\s*\((\d*)\)\s*", raw_name)
            if name_match:
                name = name_match.group(1).strip()
                back_number = int(name_match.group(2)) if name_match.group(2) else None
            else:
                name = raw_name.strip()
                back_number = None

            source_league_id = query_value(league_hrefs, IDENTIFIER_KEYS["league_id"]) or query_value(
                hrefs, IDENTIFIER_KEYS["league_id"]
            )
            source_league_id = source_league_id or values.get("league_id")
            try:
                league_id = int(source_league_id) if source_league_id else config["targetLeagueId"]
            except ValueError:
                league_id = config["targetLeagueId"]

            outs_parsed = parse_innings_to_outs(values.get("outs", ""))
            outs = outs_parsed if outs_parsed is not None else 0
            record: dict[str, object] = {
                "player_id": player_id,
                "club_id": club_id,
                "name": name,
                "back_number": back_number,
                "season": season,
                "league_id": league_id,
                "target_league_id": config["targetLeagueId"],
                "league_group_code": league_group_code,
                "league_name": league_name,
                "team": values.get("team") or club_id,
                "outs": outs,
                "ip": format_innings(outs),
                "is_pro_background": None,
            }
            for field in STAT_FIELDS:
                number = parse_number(values.get(field, ""))
                record[field] = int(number) if number is not None else 0
            for field in RATE_FIELDS:
                number = parse_number(values.get(field, ""))
                if number is not None:
                    record[field] = round(float(number), 3 if field == "win_pct" else 2)

            # outs 기반 ERA/WHIP 재계산 검증 — 스크랩 값과 0.02 초과로 어긋나면 계산값을 채택한다.
            era_calc = calc_era(int(record["er"]), outs, default_innings)
            whip_calc = calc_rate_per_outs(int(record["h"]) + int(record["bb"]), outs, 3)
            if outs > 0:
                if record.get("era") is None or abs(float(record["era"]) - float(era_calc)) > 0.02:
                    record["era"] = era_calc
                if record.get("whip") is None or abs(float(record["whip"]) - float(whip_calc)) > 0.02:
                    record["whip"] = whip_calc
                record["era_7"] = calc_era(int(record["er"]), outs, 7)
                record["era_9"] = calc_era(int(record["er"]), outs, 9)
            else:
                # outs == 0 키 통일 — 모든 레코드에 era/whip/era_7/era_9 키를 동일하게 둔다 (값은 None)
                record["era"] = None
                record["whip"] = None
                record["era_7"] = None
                record["era_9"] = None

            team_games_match = re.fullmatch(
                r"\s*(\d+)\s*(?:\(\s*(\d+)\s*\))?\s*",
                values.get("team_games", ""),
            )
            total_team_games = int(team_games_match.group(1)) if team_games_match else None
            forfeit_games = int(team_games_match.group(2) or 0) if team_games_match else None
            team_games = (
                total_team_games - forfeit_games
                if total_team_games is not None and forfeit_games is not None
                else None
            )

            required_outs = team_games * multiplier * 3 if team_games is not None else None
            min_appearances = math.floor(team_games * era_min_ratio) if team_games is not None else None
            qualified_innings = (
                bool(team_games > 0 and outs > 0 and outs >= required_outs)
                if (team_games is not None and required_outs is not None)
                else None
            )
            qualified_appearances = (
                int(record["g"]) >= min_appearances if min_appearances is not None else None
            )
            # team_games == 0 이면 required_outs == 0 이 되어 0이닝 투수가 규정 충족(era_eligible=True)이 되던 버그 차단.
            era_eligible = bool(
                team_games is not None
                and team_games > 0
                and outs > 0
                and qualified_innings
                and qualified_appearances
            )

            record["total_team_games"] = total_team_games
            record["forfeit_games"] = forfeit_games
            record["team_games"] = team_games
            record["era_eligible"] = era_eligible
            record["qualification"] = {
                "basis": "team_games",
                "multiplier": multiplier,
                "required_outs": required_outs,
                "required_ip": format_innings(required_outs) if required_outs is not None else None,
                "min_appearances": min_appearances,
                "qualified": qualified_innings,
                "era_eligible": era_eligible,
            }
            record["source_files"] = [path.name]
            parsed.append(record)

    return parsed


def deduplicate(records: list[dict]) -> list[dict]:
    unique: dict[tuple, dict] = {}
    for record in records:
        key = (
            record["season"],
            record["player_id"],
            record["club_id"],
            record["league_id"],
            record["league_group_code"],
        )
        current = unique.get(key)
        if current is None:
            unique[key] = record
            continue
        files = sorted(set(current["source_files"] + record["source_files"]))
        selected = (
            record if (record["outs"], record["g"]) > (current["outs"], current["g"]) else current
        )
        selected["source_files"] = files
        unique[key] = selected
    return sorted(
        unique.values(),
        key=lambda row: (row["season"], row["league_id"], row["player_id"], row["club_id"]),
    )


def aggregate_career(records: list[dict], config: dict) -> list[dict]:
    grouped: dict[str, list[dict]] = defaultdict(list)
    for record in records:
        grouped[record["player_id"]].append(record)

    multiplier = config["gameRules"]["qualifiedMultiplier"]
    era_min_ratio = config["gameRules"].get("eraMinAppearanceRatio", 0.5)
    default_innings = config["gameRules"].get("defaultEraInnings", 7)

    careers = []
    for player_id, seasons in sorted(grouped.items()):
        seasons.sort(key=lambda row: (row["season"], row["league_id"], row["club_id"]))
        outs = sum(int(row["outs"]) for row in seasons)
        career: dict[str, object] = {
            "player_id": player_id,
            "club_id": seasons[-1]["club_id"],
            "club_ids": sorted({row["club_id"] for row in seasons}),
            "teams": sorted({row["team"] for row in seasons}),
            "league_names": sorted({row["league_name"] for row in seasons}),
            "name": seasons[-1]["name"],
            "back_number": seasons[-1]["back_number"],
            "season": "CAREER",
            "seasons": sorted({row["season"] for row in seasons}),
            "league_ids": sorted({row["league_id"] for row in seasons}),
            "target_league_id": config["targetLeagueId"],
            "team": seasons[-1]["team"],
            "outs": outs,
            "ip": format_innings(outs),
            "is_pro_background": None,
        }
        for field in STAT_FIELDS:
            career[field] = sum(int(row[field]) for row in seasons)

        er = int(career["er"])
        h = int(career["h"])
        bb = int(career["bb"])
        so = int(career["so"])
        w = int(career["w"])
        l = int(career["l"])

        career["era"] = calc_era(er, outs, default_innings)
        career["era_7"] = calc_era(er, outs, 7)
        career["era_9"] = calc_era(er, outs, 9)
        career["whip"] = calc_rate_per_outs(h + bb, outs, 3)
        career["k9"] = calc_rate_per_outs(so, outs, 27)
        career["bb9"] = calc_rate_per_outs(bb, outs, 27)
        career["win_pct"] = round(w / (w + l), 3) if (w + l) > 0 else None

        team_games_known = all(row["team_games"] is not None for row in seasons)
        total_games_known = all(row["total_team_games"] is not None for row in seasons)
        forfeits_known = all(row["forfeit_games"] is not None for row in seasons)

        career["total_team_games"] = (
            sum(row["total_team_games"] for row in seasons) if total_games_known else None
        )
        career["forfeit_games"] = (
            sum(row["forfeit_games"] for row in seasons) if forfeits_known else None
        )
        career["team_games"] = (
            sum(row["team_games"] for row in seasons) if team_games_known else None
        )

        required_outs = int(career["team_games"]) * multiplier * 3 if team_games_known else None
        min_appearances = math.floor(int(career["team_games"]) * era_min_ratio) if team_games_known else None
        qualified_innings = outs >= required_outs if required_outs is not None else None
        era_eligible = bool(
            team_games_known
            and int(career["team_games"] or 0) > 0
            and outs > 0
            and qualified_innings
            and min_appearances is not None
            and int(career["g"]) >= min_appearances
        )

        career["era_eligible"] = era_eligible
        career["qualification"] = {
            "basis": "team_games",
            "multiplier": multiplier,
            "required_outs": required_outs,
            "required_ip": format_innings(required_outs) if required_outs is not None else None,
            "min_appearances": min_appearances,
            "qualified": qualified_innings,
            "era_eligible": era_eligible,
        }
        careers.append(career)
    return careers


def write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(content, encoding="utf-8")
    try:
        temporary.replace(path)
    except PermissionError:
        print(
            f"Atomic replacement was denied; updating the open file in place: {path}",
            file=sys.stderr,
        )
        shutil.copyfile(temporary, path)
        temporary.unlink()


def write_json(path: Path, value: object, compact: bool = False) -> None:
    if compact:
        content = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n"
    else:
        content = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    write_text(path, content)


def write_meta(path: Path, config: dict, seasons: list[int] | None = None) -> None:
    if seasons is None:
        start = config["seasonRange"]["start"]
        end = config["seasonRange"]["end"]
        seasons = [s for s in range(start, end + 1) if s != 2010]
    meta = {
        "leagueId": config["targetLeagueId"],
        "seasons": sorted(set(int(s) for s in seasons if int(s) != 2010)),
        "defaultEraInnings": config["gameRules"]["defaultEraInnings"],
        "tieBreakers": config["tieBreakers"],
        "lastUpdated": datetime.now(timezone.utc).isoformat(timespec="seconds").replace(
            "+00:00", "Z"
        ),
    }
    write_json(path, meta, compact=True)


def _season_counts(records: list[dict]) -> dict[int, int]:
    counts: dict[int, int] = {}
    for r in records:
        yr = int(r.get("season"))
        counts[yr] = counts.get(yr, 0) + 1
    return counts


def _drop_season_drops(
    new_counts: dict[int, int], existing_path: Path, label: str
) -> list[str]:
    drops: list[str] = []
    if not existing_path.exists():
        return drops
    try:
        old = json.loads(existing_path.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return drops
    if not isinstance(old, list):
        return drops
    old_counts = _season_counts([r for r in old if isinstance(r, dict) and r.get("season") is not None])
    for yr, old_n in sorted(old_counts.items()):
        if yr == 2010:
            continue
        new_n = new_counts.get(yr, 0)
        if old_n > 0 and new_n < old_n * 0.9:
            drops.append(f"{label} {yr}: {old_n} → {new_n}건 ({(1 - new_n / old_n) * 100:.1f}% 감소)")
    return drops


def main(argv: list[str] | None = None) -> int:
    argument_parser = argparse.ArgumentParser(description=__doc__)
    argument_parser.add_argument(
        "--input",
        nargs="*",
        type=Path,
        help="HTML files; default: data/raw/pitcher_*.html and *.htm",
    )
    argument_parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    argument_parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    argument_parser.add_argument("--public-dir", type=Path, default=DEFAULT_PUBLIC_DIR)
    argument_parser.add_argument("--force", action="store_true", help="연도별 레코드 10%% 이상 급감해도 강제로 덮어쓴다")
    args = argument_parser.parse_args(argv)

    config = json.loads(args.config.read_text(encoding="utf-8"))
    inputs = args.input if args.input is not None else sorted(
        list(DEFAULT_INPUT_DIR.glob("pitcher_*.html"))
        + list(DEFAULT_INPUT_DIR.glob("pitcher_*.htm"))
    )
    missing = [path for path in inputs if not path.is_file()]
    if missing:
        argument_parser.error("Input file(s) not found: " + ", ".join(map(str, missing)))

    records = deduplicate(
        [record for path in inputs for record in extract_rows(path, config)]
    )
    # 2010 명시 제외
    records = [r for r in records if int(r.get("season", 0)) != 2010]
    if not records:
        print("No pitcher records found; existing JSON outputs were left unchanged.", file=sys.stderr)
        return 2

    # Fail-Closed: 연도별 레코드가 기존 대비 10% 이상 급감하면 기존 JSON 을 덮어쓰지 않는다
    drops = _drop_season_drops(_season_counts(records), args.public_dir / "pitcher_seasons.json", "pitcher")
    if drops and not args.force:
        print("❌ 연도별 레코드 급감 — 기존 pitcher JSON 을 보존하고 중단합니다 (의도한 축소면 --force):", file=sys.stderr)
        for line in drops:
            print(f"  - {line}", file=sys.stderr)
        return 1

    careers = aggregate_career(records, config)
    outputs = [
        (args.out_dir / "pitcher_seasons.json", records, False),
        (args.out_dir / "pitcher_career.json", careers, False),
        (args.public_dir / "pitcher_seasons.json", records, True),
        (args.public_dir / "pitcher_career.json", careers, True),
    ]
    for path, data, compact in outputs:
        write_json(path, data, compact=compact)
        print(f"Wrote {len(data)} records: {path}")
    write_meta(args.public_dir / "meta.json", config, seasons=sorted({int(r["season"]) for r in records}))
    print(f"Updated metadata: {args.public_dir / 'meta.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())