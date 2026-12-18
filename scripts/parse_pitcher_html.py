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
from datetime import datetime, timezone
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
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tables: list[list[list[dict[str, object]]]] = []
        self.table: list[list[dict[str, object]]] | None = None
        self.row: list[dict[str, object]] | None = None
        self.cell: dict[str, object] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        if tag == "table":
            self.table = []
            self.tables.append(self.table)
        elif tag == "tr" and self.table is not None:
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
        elif tag == "tr" and self.row is not None and self.table is not None:
            if self.row:
                self.table.append(self.row)
            self.row = None
        elif tag == "table":
            self.table = None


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
    return int(number) if number.is_integer() else number


def parse_innings_to_outs(value: str) -> int:
    """'12 1/3', '12⅓', '12.1', '2/3' 등을 아웃카운트 정수로 변환."""
    cleaned = value.replace(",", "").replace("\u00a0", " ").strip()
    if not cleaned or cleaned in {"-", "—", "N/A"}:
        return 0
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
    try:
        return int(round(float(cleaned) * 3))
    except ValueError:
        return 0


def format_innings(outs: int) -> str:
    return f"{outs // 3}.{outs % 3}"


def calc_era(er: int, outs: int, basis_innings: int) -> float | None:
    return round((er * basis_innings * 3) / outs, 2) if outs > 0 else None


def calc_rate_per_outs(numerator: float, outs: int, multiplier: int, digits: int = 2) -> float | None:
    return round((numerator * multiplier) / outs, digits) if outs > 0 else None


def season_from_file(path: Path, configured_seasons: set[int]) -> int | None:
    matches = re.findall(r"(?<!\d)(20\d{2})(?!\d)", path.stem)
    for match in matches:
        year = int(match)
        if year in configured_seasons:
            return year
    return None


def league_context(document: str, path: Path, config: dict) -> tuple[str, str]:
    match = re.search(r"^pitcher_20\d{2}_(.+)$", path.stem)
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
    configured_seasons = set(
        range(config["seasonRange"]["start"], config["seasonRange"]["end"] + 1)
    )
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
            hrefs: list[str] = []
            anchor_text = ""
            for index, cell in enumerate(row):
                hrefs.extend(cell["hrefs"])
                if cell["hrefs"] and not anchor_text:
                    anchor_text = str(cell["text"]).strip()
                field = field_by_column.get(index)
                if field:
                    values[field] = str(cell["text"]).strip()

            player_id = query_value(hrefs, IDENTIFIER_KEYS["player_id"])
            club_id = query_value(hrefs, IDENTIFIER_KEYS["club_id"])
            if not player_id or not club_id:
                continue

            season_value = parse_number(values.get("season", ""))
            season = int(season_value) if season_value is not None else file_season
            if season not in configured_seasons:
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

            source_league_id = query_value(hrefs, IDENTIFIER_KEYS["league_id"])
            source_league_id = source_league_id or values.get("league_id")
            try:
                league_id = int(source_league_id) if source_league_id else config["targetLeagueId"]
            except ValueError:
                league_id = config["targetLeagueId"]

            outs = parse_innings_to_outs(values.get("outs", ""))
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

            if outs > 0:
                record.setdefault("era", calc_era(int(record["er"]), outs, default_innings))
                record["era_7"] = calc_era(int(record["er"]), outs, 7)
                record["era_9"] = calc_era(int(record["er"]), outs, 9)
                record.setdefault("whip", calc_rate_per_outs(int(record["h"]) + int(record["bb"]), outs, 3))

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
            qualified_innings = outs >= required_outs if required_outs is not None else None
            qualified_appearances = (
                int(record["g"]) >= min_appearances if min_appearances is not None else None
            )
            era_eligible = (
                bool(qualified_innings and qualified_appearances)
                if qualified_innings is not None and qualified_appearances is not None
                else False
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
        era_eligible = (
            bool(qualified_innings and int(career["g"]) >= min_appearances)
            if qualified_innings is not None and min_appearances is not None
            else False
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
        content = json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n"
    else:
        content = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    write_text(path, content)


def write_meta(path: Path, config: dict) -> None:
    start = config["seasonRange"]["start"]
    end = config["seasonRange"]["end"]
    meta = {
        "leagueId": config["targetLeagueId"],
        "seasons": list(range(start, end + 1)),
        "defaultEraInnings": config["gameRules"]["defaultEraInnings"],
        "tieBreakers": config["tieBreakers"],
        "lastUpdated": datetime.now(timezone.utc).isoformat(timespec="seconds").replace(
            "+00:00", "Z"
        ),
    }
    write_json(path, meta, compact=True)


def main() -> int:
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
    args = argument_parser.parse_args()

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
    if not records:
        print("No pitcher records found; existing JSON outputs were left unchanged.")
        return 2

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
    write_meta(args.public_dir / "meta.json", config)
    print(f"Updated metadata: {args.public_dir / 'meta.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())