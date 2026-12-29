#!/usr/bin/env python3
"""Comprehensive offline parser for Gameone boxscore HTML files.

Reads ONLY local files (data/raw/schedule, data/raw/boxscore, optional public/data/batter_seasons.json).
Makes ZERO network requests.
Intentionally excludes PII/noise: scorekeeper/umpire names, comments, stickers, default avatars.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

try:
    from bs4 import BeautifulSoup, Tag
except ImportError:
    print("beautifulsoup4 패키지가 필요합니다: pip install beautifulsoup4", file=sys.stderr)
    sys.exit(1)

ROOT = Path(__file__).resolve().parents[1]
RAW_SCHEDULE_DIR = ROOT / "data" / "raw" / "schedule"
RAW_BOXSCORE_DIR = ROOT / "data" / "raw" / "boxscore"
GAME_INDEX_PATH = RAW_SCHEDULE_DIR / "game_index.json"
CHAIN_MANIFEST_PATH = RAW_BOXSCORE_DIR / "chain_manifest.json"
BATTER_SEASONS_PATH = ROOT / "public" / "data" / "batter_seasons.json"
PITCHER_SEASONS_PATH = ROOT / "public" / "data" / "pitcher_seasons.json"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"

OUT_DIR = ROOT / "data" / "out" / "games"
PUB_DIR = ROOT / "public" / "data" / "games"
BASE_URL = "https://www.gameone.kr"

WEEKDAYS_KO = ("월", "화", "수", "목", "금", "토", "일")
VALID_POSITIONS = {"투", "포", "一", "二", "三", "유", "좌", "중", "우", "지", "일", "이", "삼"}
POS_NORMALIZE = {"일": "一", "이": "二", "삼": "三"}
POS_DIGIT_MAP = {
    "1": "P", "2": "C", "3": "1B", "4": "2B", "5": "3B",
    "6": "SS", "7": "LF", "8": "CF", "9": "RF",
}
OUTFIELD_ZONES = {"LF", "LC", "CF", "RC", "RF"}
INFIELD_ZONES = {"P", "C", "1B", "2B", "3B", "SS", "IF"}

# (prefix, dir, zone, over_wall, line_hit) - 반드시 긴 패턴 우선
DIR_PREFIXES: list[tuple[str, str, str, bool, bool]] = [
    ("좌중월", "LC", "LC", True, False),
    ("우중월", "RC", "RC", True, False),
    ("좌월", "LF", "LF", True, False),
    ("중월", "CF", "CF", True, False),
    ("우월", "RF", "RF", True, False),
    ("좌선", "LF", "LF", False, True),
    ("우선", "RF", "RF", False, True),
    ("중선", "CF", "CF", False, False),
    ("좌중", "LC", "LC", False, False),
    ("우중", "RC", "RC", False, False),
    ("좌전", "LF", "LF", False, False),
    ("중전", "CF", "CF", False, False),
    ("우전", "RF", "RF", False, False),
    ("좌", "LF", "LF", False, False),
    ("중", "CF", "CF", False, False),
    ("우", "RF", "RF", False, False),
    ("투", "IF", "P", False, False),
    ("포", "IF", "C", False, False),
    ("유", "IF", "SS", False, False),
    ("내", "IF", "IF", False, False),
    ("1", "IF", "1B", False, False),
    ("2", "IF", "2B", False, False),
    ("3", "IF", "3B", False, False),
    ("일", "IF", "1B", False, False),
    ("이", "IF", "2B", False, False),
    ("삼", "IF", "3B", False, False),
]

EVENT_NORM = {
    "도루": "SB", "더블스틸": "SB", "2도": "SB", "3도": "SB", "홈도": "SB",
    "도루실패": "CS", "도실": "CS", "도루사": "CS",
    "견제사": "PK", "견제아웃": "PK",
    "주자아웃": "BR_OUT", "주자사": "BR_OUT", "주루사": "BR_OUT",
    "홈아웃": "BR_OUT", "홈사": "BR_OUT", "태그사": "BR_OUT", "런다운": "BR_OUT",
    "폭투": "WP", "포일": "PB", "보크": "BK", "진루": "ADV", "홈인": "SCORE",
}
NON_PA_EVENT_KEYS = set(EVENT_NORM.keys())
SUB_MARKERS = {"대수비": "DEF_SUB", "대주자": "PR"}

AB_OUTCOMES = {"1B", "2B", "3B", "HR", "ROE", "SO", "GB", "LD", "FB", "PU", "DP", "FC", "OUT_OTHER"}
HIT_OUTCOMES = {"1B", "2B", "3B", "HR"}
NON_PA_OUTCOMES = {"EMPTY", "BR_ONLY", "SUB", "UNKNOWN"}
PA_TUPLE_SCHEMA = ["inning", "outcome", "dir", "zone", "bb_type", "err_code", "flags", "events", "raw"]

TEAM_SUM_KEY_MAP = {
    "안타": "h",
    "홈런": "hr",
    "도루": "sb",
    "삼진": "so",
    "실책": "e",
    "사사구": "bb_hbp",
}
GAME_SUM_KEY_MAP = {
    "홈런": "hr",
    "3루타": "t3",
    "2루타": "d2",
    "도루": "sb",
    "병살타": "dp",
    "폭투": "wp",
    "실책": "e",
    "희생플라이": "sf",
    "희생타": "sh",
    "보크": "bk",
    "포일": "pb",
    "견제사": "pk",
    "주루사": "br_out",
    "결승타": "gwrbi",
}


# ----------------------------------------------------------------------------
# Utilities
# ----------------------------------------------------------------------------
def decode_html(raw: bytes) -> str:
    for enc in ("utf-8-sig", "cp949", "euc-kr"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def write_json_pair(name: str, payload: Any, out_only: bool = False, compact_out: bool = False) -> None:
    """`.tmp → os.replace()` 원자적 저장 + allow_nan=False (NaN/Infinity 영구 기록 차단)."""
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_text = (
        json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if compact_out
        else json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    )
    tmp_out = OUT_DIR / (name + ".tmp")
    tmp_out.write_text(out_text, encoding="utf-8")
    os.replace(tmp_out, OUT_DIR / name)
    if not out_only:
        PUB_DIR.mkdir(parents=True, exist_ok=True)
        pub_text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        tmp_pub = PUB_DIR / (name + ".tmp")
        tmp_pub.write_text(pub_text, encoding="utf-8")
        os.replace(tmp_pub, PUB_DIR / name)


def to_int(text: str | None, default: int | None = None) -> int | None:
    if text is None:
        return default
    cleaned = re.sub(r"[^\d-]", "", text.strip())
    if not cleaned or cleaned == "-":
        return default
    try:
        value = int(cleaned)
    except ValueError:
        return default
    # 음수 방지 — "-" 가 섞여 잘못 읽힐 음수는 결측(default)으로 둔다.
    if value < 0:
        return default
    return value


def to_float(text: str | None, default: float | None = None) -> float | None:
    if text is None:
        return default
    cleaned = text.strip().replace(",", "")
    if not cleaned or cleaned in ("-", "--", "."):
        return default
    try:
        return round(float(cleaned), 4)
    except ValueError:
        return default


def safe_div(num: float | None, den: float | None, ndigits: int = 3) -> float | None:
    if num is None or den is None or den <= 0:
        return None
    return round(num / den, ndigits)


def parse_innings_to_outs(text: str) -> int:
    s = (text or "").strip().replace("\xa0", " ")
    if not s or s == "-":
        return 0
    s = s.replace("⅓", " 1/3").replace("⅔", " 2/3")
    s = re.sub(r"\s+", " ", s).strip()
    m_frac = re.fullmatch(r"(?:(\d+)\s+)?(\d+)/3", s)
    if m_frac:
        return int(m_frac.group(1) or 0) * 3 + int(m_frac.group(2))
    m_dec = re.fullmatch(r"(\d+)\.(\d)", s)
    if m_dec:
        whole, frac = int(m_dec.group(1)), int(m_dec.group(2))
        return whole * 3 + (frac if frac in (0, 1, 2) else 0)
    if s.isdigit():
        return int(s) * 3
    return 0


def outs_to_ip_str(outs: int) -> str:
    w, r = divmod(max(0, outs), 3)
    if r == 0:
        return str(w)
    return f"{w} {r}/3" if w > 0 else f"{r}/3"


def extract_query_param(href: str | None, keys: tuple[str, ...]) -> str:
    if not href:
        return ""
    parsed = urlparse(href)
    q = {k.lower(): v for k, v in parse_qs(parsed.query).items()}
    for k in keys:
        vals = q.get(k.lower())
        if vals and vals[0].strip():
            return vals[0].strip()
    return ""


def normalize_emblem_url(src: str | None) -> str:
    if not src:
        return ""
    s = src.strip()
    if not s or "member_default" in s:
        return ""
    if s.startswith("//"):
        return f"https:{s}"
    if s.startswith("/"):
        return f"{BASE_URL}{s}"
    return s


def normalize_league(league_label: str) -> tuple[str, str | None]:
    """리그 라벨 → (league_norm, stage).

    컵대회(시장기·협회장기·연합회장기)를 북원/영서보다 **우선** 판별한다
    (parse_schedule_html.normalize_league 와 동일 규칙). stage 에 7강 · PO · PS 포함.
    """
    raw = re.sub(r"\s+", " ", league_label or "").strip()
    if "시장기" in raw:
        lg = "원주시장기"
    elif "연합회장기" in raw:
        lg = "연합회장기"
    elif "협회장기" in raw:
        lg = "협회장기"
    elif "북원" in raw:
        lg = "북원"
    elif "영서" in raw:
        lg = "영서"
    elif "부분류" in raw or "미분류" in raw:
        lg = "부분류"
    else:
        lg = raw or "기타"

    stage = None
    for kw, st in (
        ("준결승", "준결승"), ("4강", "준결승"), ("결승", "결승"),
        ("8강", "8강"), ("16강", "16강"), ("7강", "7강"),
        ("와일드카드", "와일드카드"), ("플레이오프", "PO"),
        ("토너먼트", "토너먼트"), ("포스트시즌", "PS"),
        ("결정전", "결정전"), ("친선", "친선"), ("교류", "교류"), ("시범", "시범"),
    ):
        if kw in raw:
            stage = st
            break
    if stage is None:
        if re.search(r"(?<![A-Za-z])PO(?![A-Za-z])", raw):
            stage = "PO"
        elif re.search(r"(?<![A-Za-z])PS(?![A-Za-z])", raw):
            stage = "PS"
    return lg, stage


def normalize_stadium(stadium_raw: str) -> tuple[str, str]:
    disp = re.sub(r"\s+", " ", stadium_raw or "").strip()
    norm = re.sub(r"\s+", "", disp)
    return disp, norm


def build_date_fields(
    season: int | None,
    date_mmdd: str,
    time_str: str,
) -> tuple[str | None, int | None, str | None, str | None]:
    game_date = None
    month = None
    dow = None
    if date_mmdd:
        m = re.fullmatch(r"(\d{1,2})\.(\d{1,2})", date_mmdd.strip())
        if m:
            mm, dd = int(m.group(1)), int(m.group(2))
            month = mm
            if season is not None:
                try:
                    d = date(season, mm, dd)
                    game_date = d.isoformat()
                    dow = WEEKDAYS_KO[d.weekday()]
                except ValueError:
                    pass

    time_bucket = None
    if time_str:
        tm = re.match(r"(\d{1,2}):(\d{2})", time_str)
        if tm:
            hr = int(tm.group(1))
            if hr < 10:
                time_bucket = "아침"
            elif hr < 12:
                time_bucket = "오전"
            elif hr < 17:
                time_bucket = "오후"
            else:
                time_bucket = "저녁"
    return game_date, month, dow, time_bucket


# ----------------------------------------------------------------------------
# PA Token Parser
# ----------------------------------------------------------------------------
def parse_error_code(error_code: str | None) -> tuple[str | None, str | None, str | None]:
    if not error_code:
        return None, None, None
    m = re.match(r"(?i)^e([1-9])(?:-([1-9]))?", error_code.strip())
    if not m:
        return None, None, "unknown"
    epos = POS_DIGIT_MAP.get(m.group(1))
    etgt = POS_DIGIT_MAP.get(m.group(2)) if m.group(2) else None
    etype = "throw" if m.group(2) else "field"
    return epos, etgt, etype


def normalize_events(raw_events: list[str]) -> list[str]:
    out: list[str] = []
    for ev in raw_events:
        ev_clean = re.sub(r"\s+", "", ev)
        if ev_clean:
            out.append(EVENT_NORM.get(ev_clean, ev_clean))
    return out


def parse_single_pa(raw_token: str) -> dict[str, Any]:
    parts = [p.strip() for p in raw_token.split(",") if p.strip()]
    if not parts:
        return {
            "raw": raw_token, "outcome": "EMPTY", "is_pa": False, "is_ab": False, "is_h": False,
            "dir": None, "zone": None, "bb_type": None, "error_code": None,
            "err_pos": None, "err_target": None, "err_type": None,
            "r_flag": False, "flags": [], "events": [], "matched": True,
        }

    flags: list[str] = []
    head_ns = re.sub(r"\s+", "", parts[0])

    # 대타 접두어 처리 (예: 대타,삼진 / 대타,우안,도루)
    if head_ns == "대타":
        flags.append("PH")
        if len(parts) == 1:
            return {
                "raw": raw_token, "core": parts[0], "outcome": "SUB",
                "is_pa": False, "is_ab": False, "is_h": False,
                "dir": None, "zone": None, "bb_type": None, "error_code": None,
                "err_pos": None, "err_target": None, "err_type": None,
                "r_flag": False, "flags": flags, "events": [], "matched": True,
            }
        parts = parts[1:]
        head_ns = re.sub(r"\s+", "", parts[0])

    # 비타석 교체 표기 (대수비 / 대주자 / 대주자,도루)
    if head_ns in SUB_MARKERS:
        flags.append(SUB_MARKERS[head_ns])
        return {
            "raw": raw_token, "core": parts[0], "outcome": "SUB",
            "is_pa": False, "is_ab": False, "is_h": False,
            "dir": None, "zone": None, "bb_type": None, "error_code": None,
            "err_pos": None, "err_target": None, "err_type": None,
            "r_flag": False, "flags": sorted(set(flags)),
            "events": normalize_events(parts[1:]), "matched": True,
        }

    core = parts[0]
    events = normalize_events(parts[1:])

    # 단독 '포일' 셀: 2008 실측에서 타수(AB=1, H=0)로 집계됨 (낫아웃 포일 출루 추정)
    if head_ns == "포일" and not events:
        return {
            "raw": raw_token, "core": core, "outcome": "OUT_OTHER",
            "is_pa": True, "is_ab": True, "is_h": False,
            "dir": None, "zone": None, "bb_type": None, "error_code": None,
            "err_pos": None, "err_target": None, "err_type": None,
            "r_flag": False, "flags": sorted(set([*flags, "PB_REACH"])),
            "events": ["PB"], "matched": True,
        }

    # 단독 주루 이벤트
    if head_ns in NON_PA_EVENT_KEYS:
        return {
            "raw": raw_token, "core": core, "outcome": "BR_ONLY",
            "is_pa": False, "is_ab": False, "is_h": False,
            "dir": None, "zone": None, "bb_type": None, "error_code": None,
            "err_pos": None, "err_target": None, "err_type": None,
            "r_flag": False, "flags": sorted(set(flags)),
            "events": [EVENT_NORM[head_ns], *events], "matched": True,
        }

    error_code = None
    err_m = re.search(r"\[([^\]]+)\]", core)
    if err_m:
        error_code = err_m.group(1).strip()
        core = re.sub(r"\[[^\]]+\]", "", core).strip()
    err_pos, err_target, err_type = parse_error_code(error_code)

    r_flag = False
    r_m = re.search(r"R(\d*)$", core)
    if r_m and not core.upper().endswith("HR"):
        r_flag = True
        flags.append(f"R{r_m.group(1)}" if r_m.group(1) else "R")
        core = re.sub(r"R\d*$", "", core).strip()

    outcome = "UNKNOWN"
    direction: str | None = None
    zone: str | None = None
    bb_type: str | None = None
    over_wall = False
    line_hit = False
    matched_rule = True

    core_u = core.upper()
    num_seq = re.fullmatch(r"([1-9])((?:-[1-9])+)", core)

    if core_u == "4G":
        # 구형 연도(2009-2010 등) game_sum["hr"]와 일치하는 그라운드 홈런 약어
        outcome = "HR"
        bb_type = "FB"
        flags.extend(["LEGACY_4G", "ITPHR"])
    elif "삼중살" in core:
        # DIR_PREFIXES의 "삼"(3루)이 앞글자를 잘라먹지 않도록 선처리
        outcome = "DP"
        bb_type = "GB"
        flags.append("TP")
    elif "수비방해" in core:
        # 실측(gid=51680)에서 AB에 포함되어 OUT_OTHER로 기록
        outcome = "OUT_OTHER"
        flags.append("OBS")
    elif any(k in core for k in ("고4", "고의")) or core_u == "IBB":
        outcome = "IBB"
    elif core in ("4구", "볼넷", "사사구") or core_u == "BB":
        outcome = "BB"
    elif any(k in core for k in ("사구", "몸에", "몸맞", "데드")) or core_u == "HBP":
        outcome = "HBP"
    elif any(k in core for k in ("타격방해", "타격방", "타방")) or core_u == "CI":
        outcome = "CI"
    elif any(k in core for k in ("삼진", "헛삼", "룩삼", "스탠딩", "낫아웃", "낫아", "스트라이크아웃")) or core_u in ("SO", "KK", "K"):
        outcome = "SO"
        if "낫아" in core or "낫아웃" in core:
            flags.append("DTK")
    elif num_seq:
        direction = "IF"
        zone = POS_DIGIT_MAP.get(num_seq.group(1), "IF")
        bb_type = "GB"
        outcome = "DP" if num_seq.group(2).count("-") >= 2 else "GB"
    elif (
        any(k in core for k in ("홈런", "만루홈", "솔로홈", "투런", "쓰리런", "장외홈", "그라운드홈", "런닝홈", "러닝홈"))
        or core_u == "HR"
        or (core.endswith("홈") and not any(bad in core for bad in ("홈인", "홈아", "홈사", "홈승", "홈도", "홈태")))
    ):
        outcome = "HR"
        bb_type = "FB"
        is_itphr = (
            "G홈" in core
            or "G홈런" in core
            or any(k in core for k in ("그라운드", "런닝", "러닝", "인사이드"))
        )
        prefix = re.sub(r"(만루|솔로|투런|쓰리런)?(장외|그라운드|런닝|러닝|인사이드)?G?(홈런|홈)$", "", core)
        for p, d, z, ow, lh in DIR_PREFIXES:
            if prefix.startswith(p):
                direction, zone, over_wall, line_hit = d, z, ow, lh
                break
        if is_itphr:
            flags.append("ITPHR")
            over_wall = False
        else:
            flags.append("OTF_HR")
    elif "3루타" in core or core_u == "3B":
        outcome = "3B"
    elif "2루타" in core or core_u == "2B":
        outcome = "2B"
    elif "1루타" in core or core == "단타" or core_u == "1B":
        outcome = "1B"
    elif core in ("부정타격",):
        outcome = "OUT_OTHER"
        flags.append("ILLEGAL_BAT")
    elif core in ("타자타구",):
        outcome = "OUT_OTHER"
        flags.append("HIT_BY_BALL")
    else:
        body = core
        # 인정 2루타 접두 '인' 처리 (예: 인좌월2, 인좌중2, 인좌선2, 인우월2, 인우선2)
        if body.startswith("인") and len(body) >= 4 and body.endswith("2"):
            sub_body = body[1:]
            if any(sub_body.startswith(p) for p, *_ in DIR_PREFIXES):
                flags.append("GRD")
                body = sub_body
        for p, d, z, ow, lh in DIR_PREFIXES:
            if body.startswith(p) and len(body) > len(p):
                direction, zone, over_wall, line_hit = d, z, ow, lh
                body = body[len(p):]
                break

        if any(k in body for k in ("희플", "희비", "희생플")):
            outcome = "SF"
            bb_type = "FB"
        elif any(k in body for k in ("희번", "희타", "희생번", "스퀴즈")):
            outcome = "SH"
            bb_type = "BNT"
            flags.append("BNT")
        elif "병살" in body or "삼중살" in body or "더블" in body:
            outcome = "DP"
            bb_type = "GB"
        elif "야선" in body or "선택" in body or body.upper() == "FC":
            outcome = "FC"
        elif "실" in body:
            outcome = "ROE"
            if err_pos is None and zone in POS_DIGIT_MAP.values():
                err_pos = zone
                if err_type is None:
                    err_type = "field"
        elif (direction is not None and body == "3") or body == "3안" or body.endswith("안3"):
            outcome = "3B"
        elif (direction is not None and body == "2") or body == "2안" or body.endswith("안2"):
            outcome = "2B"
            if "GRD" in flags:
                over_wall = False
                bb_type = "LD" if line_hit else "FB"
        elif "번안" in body:
            outcome = "1B"
            bb_type = "BNT"
            flags.extend(["BNT", "IFH"])
        elif "내안" in body:
            outcome = "1B"
            flags.append("IFH")
        elif "안" in body:
            outcome = "1B"
            if zone in INFIELD_ZONES:
                flags.append("IFH")
        elif "직" in body or "라이너" in body:
            outcome = "LD"
            bb_type = "LD"
        elif any(k in body for k in ("인플", "내플")):
            outcome = "PU"
            bb_type = "PU"
            flags.append("IF_FLY")
        elif "파플" in body or (direction is not None and body == "파"):
            flags.append("FOUL")
            if zone in OUTFIELD_ZONES:
                outcome = "FB"
                bb_type = "FB"
            else:
                outcome = "PU"
                bb_type = "PU"
        elif any(k in body for k in ("플", "뜬")):
            if zone in INFIELD_ZONES:
                outcome = "PU"
                bb_type = "PU"
            else:
                outcome = "FB"
                bb_type = "FB"
        elif "땅" in body or "굴" in body or (zone == "P" and body == "앞"):
            outcome = "GB"
            bb_type = "GB"
        elif "번트" in body or body == "번":
            outcome = "GB"
            bb_type = "BNT"
            flags.append("BNT")
        elif "아웃" in body:
            outcome = "OUT_OTHER"
        else:
            matched_rule = False

    if over_wall:
        flags.append("OW")
        if bb_type is None:
            bb_type = "FB"
    if line_hit:
        flags.append("LH")

    return {
        "raw": raw_token,
        "core": core,
        "outcome": outcome,
        "is_pa": outcome not in NON_PA_OUTCOMES,
        "is_ab": outcome in AB_OUTCOMES,
        "is_h": outcome in HIT_OUTCOMES,
        "dir": direction,
        "zone": zone,
        "bb_type": bb_type,
        "error_code": error_code,
        "err_pos": err_pos,
        "err_target": err_target,
        "err_type": err_type,
        "r_flag": r_flag,
        "flags": sorted(set(flags)),
        "events": events,
        "matched": matched_rule,
    }


def parse_pa_cell(text: str) -> list[dict[str, Any]]:
    cleaned = (text or "").strip().replace("\xa0", " ")
    if not cleaned:
        return []
    # 구형 표기 '유/유내안/', '1/유내안/', '2/유내안//좌플', '3/유내안//4구', '대타,유/유내안' 정규화
    cleaned = re.sub(
        r"(^|/|,)\s*(투|포|유|1|2|3|일|이|삼)\s*/\s*유내안(?=/|,|$)",
        r"\1\2내안",
        cleaned,
    )
    return [parse_single_pa(tok.strip()) for tok in cleaned.split("/") if tok.strip()]


# ----------------------------------------------------------------------------
# HTML Section Parsers
# ----------------------------------------------------------------------------
def parse_nav_links(soup: BeautifulSoup) -> tuple[int | None, int | None]:
    def grab(cls: str) -> int | None:
        a = soup.select_one(f"div.scon_top a.{cls}[href]")
        if not a:
            return None
        v = extract_query_param(a.get("href"), ("game_idx",))
        return int(v) if v.isdigit() else None
    return grab("btn_prev"), grab("btn_next")


def parse_team_header(dl: Tag | None) -> dict[str, Any]:
    if dl is None:
        return {
            "name": "", "dt_club_id": "", "emblem_club_id": "", "club_id": "",
            "emblem_url": "", "club_id_header_mismatch": False, "result": "", "score": None,
        }
    dt = dl.select_one("dt")
    dt_link = dl.select_one("dt a[href]")
    emblem_link = dl.select_one("dd.emblem a[href]")
    emblem_img = dl.select_one("dd.emblem img[src]")
    result_el = dl.select_one("dd.result")
    score_el = dl.select_one("dd.score")

    dt_cid = extract_query_param(dt_link.get("href") if dt_link else None, ("club_idx",))
    emb_cid = extract_query_param(emblem_link.get("href") if emblem_link else None, ("club_idx",))
    chosen_cid = emb_cid or dt_cid
    return {
        "name": dt.get_text(strip=True) if dt else "",
        "dt_club_id": dt_cid,
        "emblem_club_id": emb_cid,
        "club_id": chosen_cid,
        "emblem_url": normalize_emblem_url(emblem_img.get("src") if emblem_img else None),
        "club_id_header_mismatch": bool(emb_cid and dt_cid and emb_cid != dt_cid),
        "result": result_el.get_text(strip=True) if result_el else "",
        "score": to_int(score_el.get_text(strip=True)) if score_el else None,
    }


def parse_caption_parts(caption: str) -> tuple[str, str, str]:
    """Splits caption safely even when league name contains internal slashes like (원주북원리그/일요리그)."""
    parts = [p.strip() for p in re.split(r"\s+/\s+", caption) if p.strip()]
    if len(parts) <= 1 and "/" in caption:
        parts = [p.strip() for p in caption.split("/") if p.strip()]

    dt_idx = None
    for i in range(len(parts) - 1, -1, -1):
        if re.search(r"\d{1,2}\.\d{1,2}", parts[i]):
            dt_idx = i
            break

    if dt_idx is not None:
        league_label = " / ".join(parts[:dt_idx]).strip()
        dt_part = parts[dt_idx]
        stadium = " / ".join(parts[dt_idx + 1:]).strip()
    else:
        league_label = parts[0] if len(parts) >= 1 else ""
        dt_part = parts[1] if len(parts) >= 2 else caption
        stadium = parts[2] if len(parts) >= 3 else ""
    return league_label, dt_part, stadium


def parse_linescore(score_table: Tag | None) -> dict[str, Any]:
    if score_table is None:
        return {
            "caption": "", "league_label": "", "date_mmdd": "", "time": "",
            "stadium": "", "innings_played": 0, "home_bottom_skipped": False, "away": {}, "home": {},
        }

    cap_el = score_table.select_one("caption")
    caption = re.sub(r"\s+", " ", cap_el.get_text(" ", strip=True)) if cap_el else ""
    league_label, dt_part, stadium = parse_caption_parts(caption)

    mmdd_m = re.search(r"(\d{1,2}\.\d{1,2})", dt_part)
    time_m = re.search(r"\((\d{1,2}:\d{2})\)", dt_part)

    rows = score_table.select("tbody tr")
    parsed_rows = []
    max_inn = 0
    home_bottom_skipped = False

    for r_idx, tr in enumerate(rows[:2]):
        th = tr.find("th")
        tds = tr.find_all("td")
        round_tds = [td for td in tds if "round" in (td.get("class") or [])]
        stat_tds = [td for td in tds if "round" not in (td.get("class") or [])]
        inn_vals: list[int | None] = []
        raw_texts: list[str] = []
        for idx, td in enumerate(round_tds, 1):
            raw = td.get_text(strip=True)
            raw_texts.append(raw)
            if raw.upper() in ("X", "-"):
                inn_vals.append(None)
                max_inn = max(max_inn, idx)
                if r_idx == 1:
                    home_bottom_skipped = True
            else:
                v = to_int(raw)
                inn_vals.append(v)
                if v is not None:
                    max_inn = max(max_inn, idx)

        parsed_rows.append({
            "team_name": th.get_text(strip=True) if th else "",
            "innings": inn_vals,
            "raw_innings": raw_texts,
            "r": to_int(stat_tds[0].get_text(strip=True)) if len(stat_tds) >= 1 else None,
            "h": to_int(stat_tds[1].get_text(strip=True)) if len(stat_tds) >= 2 else None,
            "e": to_int(stat_tds[2].get_text(strip=True)) if len(stat_tds) >= 3 else None,
            "b": to_int(stat_tds[3].get_text(strip=True)) if len(stat_tds) >= 4 else None,
        })

    for pr in parsed_rows:
        pr["innings"] = pr["innings"][:max_inn] + [None] * max(0, max_inn - len(pr["innings"]))

    if (
        len(parsed_rows) == 2
        and max_inn >= 1
        and parsed_rows[1]["innings"][-1] is None
        and parsed_rows[0]["innings"][-1] is not None
        and (parsed_rows[1]["r"] or 0) > (parsed_rows[0]["r"] or 0)
    ):
        home_bottom_skipped = True

    return {
        "caption": caption,
        "league_label": league_label,
        "date_mmdd": mmdd_m.group(1) if mmdd_m else "",
        "time": time_m.group(1) if time_m else "",
        "stadium": stadium,
        "innings_played": max_inn,
        "home_bottom_skipped": home_bottom_skipped,
        "away": parsed_rows[0] if len(parsed_rows) >= 1 else {},
        "home": parsed_rows[1] if len(parsed_rows) >= 2 else {},
    }


def parse_team_summary(soup: BeautifulSoup) -> tuple[dict[str, int | None], dict[str, int | None]]:
    out = []
    for side in ("left", "right"):
        box = soup.select_one(f"div.score_sum div.team.{side} dl")
        d: dict[str, int | None] = {}
        if box:
            for dt, dd in zip(box.find_all("dt"), box.find_all("dd")):
                k = TEAM_SUM_KEY_MAP.get(dt.get_text(strip=True))
                if k:
                    d[k] = to_int(dd.get_text(strip=True))
        out.append(d)
    return out[0], out[1]


def parse_game_sum(soup: BeautifulSoup) -> dict[str, list[dict[str, Any]]]:
    result: dict[str, list[dict[str, Any]]] = {}
    for li in soup.select("ul.game_sum li"):
        strong = li.find("strong")
        if not strong:
            continue
        label_raw = strong.get_text(strip=True).strip("[] ")
        key = GAME_SUM_KEY_MAP.get(label_raw, label_raw)
        strong_txt = strong.get_text()
        full_txt = li.get_text(" ", strip=True)
        body = full_txt.replace(strong_txt, "", 1).strip()
        if not body:
            result[key] = []
            continue
        entries: list[dict[str, Any]] = []
        for name, paren in re.findall(r"([^\s()]+)\(([^)]+)\)", body):
            inns = [int(x) for x in re.findall(r"(\d+)\s*회", paren)]
            if not inns:
                inns = [int(x) for x in re.findall(r"\b\d+\b", paren)]
            entries.append({"name": name.strip(), "innings": inns})
        if not entries and body:
            entries = [{"name": tok.strip(), "innings": []} for tok in body.split() if tok.strip()]
        result[key] = entries
    return result


def parse_game_assess_and_media(soup: BeautifulSoup, raw_html: str) -> tuple[str | None, list[str], dict[str, Any]]:
    articles: dict[str, Tag] = {}
    for div in soup.find_all("div", class_="article"):
        key = (div.get("to") or "").strip()
        if key and key not in articles:
            articles[key] = div

    mvp_pid = None
    assess_pids: list[str] = []
    assess_div = articles.get("game_assess")
    if assess_div:
        mvp_div = assess_div.find("div", class_="mvp")
        mvp_a = mvp_div.find("a", href=True) if mvp_div else None
        if mvp_a:
            pid = extract_query_param(mvp_a.get("href"), ("group_code", "player_id"))
            if pid:
                mvp_pid = pid
        rank_div = assess_div.find("div", class_="assess_ranking")
        if rank_div:
            for ol in rank_div.find_all("ol", class_="rank"):
                for a in ol.find_all("a", href=True):
                    pid = extract_query_param(a.get("href"), ("group_code", "player_id"))
                    if pid and pid not in assess_pids:
                        assess_pids.append(pid)

    sms_li = soup.find("li", attrs={"go": "game_sms"})
    has_sms = bool(sms_li and "none" not in (sms_li.get("class") or []))

    photo_count = 0
    mov_div = articles.get("game_mov")
    mov_h3 = mov_div.find("h3") if mov_div else None
    if mov_h3:
        m = re.search(r"\((\d+)\)", mov_h3.get_text())
        if m:
            photo_count = int(m.group(1))

    m_pl = re.search(r"var\s+oPlayList\s*=\s*\[(.*?)\]", raw_html, re.S)
    has_video = bool(m_pl and m_pl.group(1).strip())
    if not has_video:
        for art_key in ("game_mov", "game_play"):
            art_div = articles.get(art_key)
            if art_div and art_div.find("iframe", src=re.compile(r"youtube", re.I)):
                has_video = True
                break

    news_div = articles.get("game_news")
    news_body = news_div.find("div", class_="news_article") if news_div else None
    news_txt = news_body.get_text(" ", strip=True) if news_body else ""
    has_news = bool(news_txt and "작성된 게임뉴스가 없습니다" not in news_txt)

    media = {
        "has_sms": has_sms,
        "photo_count": photo_count,
        "has_video": has_video,
        "has_news": has_news,
        "has_assess_mvp": bool(mvp_pid),
    }
    return mvp_pid, assess_pids, media


def parse_player_cell(th: Tag) -> dict[str, Any]:
    num_tag = th.select_one("span.num")
    pos_tag = th.select_one("span.position")
    link = th.select_one("a[href]")
    strong = th.select_one("strong")

    slot = to_int(num_tag.get_text(strip=True)) if num_tag else None
    raw_pos = pos_tag.get_text(strip=True) if pos_tag else ""
    pos_norm = POS_NORMALIZE.get(raw_pos, raw_pos)
    position = pos_norm if pos_norm in VALID_POSITIONS else None

    player_id = extract_query_param(link.get("href") if link else None, ("group_code", "player_id"))
    name = strong.get_text(strip=True) if strong else (link.get_text(strip=True) if link else th.get_text(strip=True))

    full_txt = th.get_text(" ", strip=True)
    back_num_m = re.search(r"\((\d+)\)", full_txt)
    back_num = back_num_m.group(1) if back_num_m else None

    return {
        "player_id": player_id or None,
        "name": name,
        "back_num": back_num,
        "slot": slot,
        "raw_position": raw_pos,
        "position": position,
    }


def is_forfeit_score_pattern(away_inn, home_inn, away_r, home_r) -> bool:
    """C1: 0:7/7:0 이면서 승자가 1~7회 각 1점·패자가 7이닝 0점이면 몰수 패턴.

    사회인야구 게임원 기록에서 몰수승은 승자 1~7회 1점씩·패자 0점으로 표기된다.
    (우연히도 이 배열을 만족하지 않는 0:7 경기는 판정하지 않는다)
    """
    if (away_r, home_r) not in ((0, 7), (7, 0)):
        return False
    if not away_inn or not home_inn:
        return False
    win_inn = home_inn if home_r == 7 else away_inn
    lose_inn = away_inn if home_r == 7 else home_inn
    w7 = [int(x or 0) for x in win_inn[:7]]
    l7 = [int(x or 0) for x in lose_inn[:7]]
    if len(w7) < 7:
        return False
    return w7 == [1] * 7 and sum(l7) == 0


def parse_batting_table(table: Tag, side: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    rows_out: list[dict[str, Any]] = []
    slot_counts: Counter[int] = Counter()

    for tr in table.select("tbody tr"):
        th = tr.find("th")
        tds = tr.find_all("td")
        if th is None or not tds:
            continue
        pinfo = parse_player_cell(th)
        slot = pinfo["slot"]
        if slot is not None:
            sub_order = slot_counts[slot]
            is_starter = sub_order == 0
            slot_counts[slot] += 1
        else:
            sub_order = 0
            is_starter = False

        round_tds = [td for td in tds if "round" in (td.get("class") or [])]
        stat_tds = [td for td in tds if "round" not in (td.get("class") or [])]
        if len(stat_tds) < 5:
            continue

        pa_list: list[dict[str, Any]] = []
        for inn_idx, td in enumerate(round_tds, 1):
            for pa in parse_pa_cell(td.get_text(" ", strip=True)):
                pa["inning"] = inn_idx
                pa_list.append(pa)

        ab = to_int(stat_tds[0].get_text(strip=True), 0) or 0
        h = to_int(stat_tds[1].get_text(strip=True), 0) or 0
        rbi = to_int(stat_tds[2].get_text(strip=True), 0) or 0
        r = to_int(stat_tds[3].get_text(strip=True), 0) or 0
        sb = to_int(stat_tds[4].get_text(strip=True), 0) or 0
        game_avg = to_float(stat_tds[5].get_text(strip=True)) if len(stat_tds) >= 6 else None
        season_avg_snap = to_float(stat_tds[6].get_text(strip=True)) if len(stat_tds) >= 7 else None

        oc: Counter[str] = Counter()
        dc: Counter[str] = Counter()
        bbt: Counter[str] = Counter()
        evc: Counter[str] = Counter()
        over_wall = line_hit = ifh = bunt = foul_out = 0
        for pa in pa_list:
            oc[pa["outcome"]] += 1
            if pa["dir"]:
                dc[pa["dir"]] += 1
            if pa["bb_type"]:
                bbt[pa["bb_type"]] += 1
            for ev in pa["events"]:
                evc[ev] += 1
            fs = set(pa["flags"])
            if "OW" in fs:
                over_wall += 1
            if "LH" in fs:
                line_hit += 1
            if "IFH" in fs:
                ifh += 1
            if "BNT" in fs:
                bunt += 1
            if "FOUL" in fs:
                foul_out += 1

        s1, d2, d3, hr = oc["1B"], oc["2B"], oc["3B"], oc["HR"]
        # 장외/그라운드 홈런 분리 — 그라운드 홈런(ITPHR/LEGACY_4G)은 사이클링 히트에서 제외한다.
        hr_otf = sum(1 for pa in pa_list if pa["outcome"] == "HR" and "ITPHR" not in (pa.get("flags") or []))
        hr_g = hr - hr_otf
        tb = s1 + 2 * d2 + 3 * d3 + 4 * hr
        derived_pa = sum(1 for pa in pa_list if pa["is_pa"])
        derived_ab = sum(1 for pa in pa_list if pa["is_ab"])
        derived_h = s1 + d2 + d3 + hr

        rows_out.append({
            "side": side,
            **pinfo,
            "sub_order": sub_order,
            "is_starter": is_starter,
            "ab": ab,
            "h": h,
            "rbi": rbi,
            "r": r,
            "sb": sb,
            "game_avg": game_avg,
            "season_avg_snap": season_avg_snap,
            "pa": derived_pa,
            "derived_ab": derived_ab,
            "derived_h": derived_h,
            "pa_ab_match": (derived_ab == ab and derived_h == h),
            "s1": s1,
            "d2": d2,
            "d3": d3,
            "hr": hr,
            "hr_otf": hr_otf,
            "hr_g": hr_g,
            "tb": tb,
            "bb": oc["BB"],
            "ibb": oc["IBB"],
            "hbp": oc["HBP"],
            "so": oc["SO"],
            "sh": oc["SH"],
            "sf": oc["SF"],
            "roe": oc["ROE"],
            "fc": oc["FC"],
            "dp": oc["DP"],
            "ci": oc["CI"],
            "gb": bbt["GB"],
            "ld": bbt["LD"],
            "fb": bbt["FB"],
            "pu": bbt["PU"],
            "bunt": bunt,
            "ifh": ifh,
            "over_wall": over_wall,
            "line_hit": line_hit,
            "foul_out": foul_out,
            "sb_ev": evc["SB"],
            "cs_ev": evc["CS"],
            "pk_ev": evc["PK"],
            "br_out": evc["BR_OUT"],
            "dir_cnt": dict(dc),
            "is_multi_hit": h >= 2,
            "is_multi_rbi": rbi >= 2,
            "is_cycle": (s1 >= 1 and d2 >= 1 and d3 >= 1 and hr_otf >= 1),
            "is_golden_sombrero": oc["SO"] >= 4,
            "pas_full": pa_list,
        })

    footer: dict[str, Any] = {}
    ft_tr = table.select_one("tfoot tr")
    if ft_tr:
        ft_tds = ft_tr.find_all("td")
        if len(ft_tds) >= 5:
            footer = {
                "ab": to_int(ft_tds[0].get_text(strip=True)),
                "h": to_int(ft_tds[1].get_text(strip=True)),
                "rbi": to_int(ft_tds[2].get_text(strip=True)),
                "r": to_int(ft_tds[3].get_text(strip=True)),
                "sb": to_int(ft_tds[4].get_text(strip=True)),
                "game_avg": to_float(ft_tds[5].get_text(strip=True)) if len(ft_tds) >= 6 else None,
                "season_avg_snap": to_float(ft_tds[6].get_text(strip=True)) if len(ft_tds) >= 7 else None,
            }
    return rows_out, footer


def parse_pitching_table(table: Tag, side: str) -> list[dict[str, Any]]:
    rows_out: list[dict[str, Any]] = []
    trs = table.select("tbody tr")
    n_p = len(trs)
    for idx, tr in enumerate(trs, 1):
        th = tr.find("th")
        tds = tr.find_all("td")
        if th is None or len(tds) < 16:
            continue
        pinfo = parse_player_cell(th)
        res_txt = tds[0].get_text(strip=True)
        outs = parse_innings_to_outs(tds[1].get_text(" ", strip=True))
        bf = to_int(tds[2].get_text(strip=True))
        ab = to_int(tds[3].get_text(strip=True))
        h = to_int(tds[4].get_text(strip=True))
        hr = to_int(tds[5].get_text(strip=True))
        sh = to_int(tds[6].get_text(strip=True))
        sf = to_int(tds[7].get_text(strip=True))
        bb = to_int(tds[8].get_text(strip=True))
        hbp = to_int(tds[9].get_text(strip=True))
        so = to_int(tds[10].get_text(strip=True))
        wp = to_int(tds[11].get_text(strip=True))
        bk = to_int(tds[12].get_text(strip=True))
        r = to_int(tds[13].get_text(strip=True))
        er = to_int(tds[14].get_text(strip=True))
        np_val = to_int(tds[15].get_text(strip=True))
        game_era7 = to_float(tds[16].get_text(strip=True)) if len(tds) >= 17 else None
        season_era_snap = to_float(tds[17].get_text(strip=True)) if len(tds) >= 18 else None

        ip = outs / 3.0 if outs > 0 else None
        unearned_r = (r - er) if (r is not None and er is not None) else None

        gsc_v1 = None
        gsc_v2 = None
        if idx == 1 and outs > 0 and all(x is not None for x in (h, er, r, bb, so)):
            assert h is not None and er is not None and r is not None and bb is not None and so is not None
            gsc_v1 = 50 + outs + 2 * max(0, (outs // 3) - 4) + so - 2 * h - 4 * er - 2 * max(0, r - er) - bb
            if hr is not None:
                gsc_v2 = 40 + 2 * outs + so - 2 * bb - 2 * h - 3 * r - 6 * hr

        rows_out.append({
            "side": side,
            "order_idx": idx,
            "is_starter": idx == 1,
            "is_reliever": idx > 1,
            "is_finisher": (n_p >= 2 and idx == n_p),
            "player_id": pinfo["player_id"],
            "name": pinfo["name"],
            "back_num": pinfo["back_num"],
            "result": res_txt if res_txt and res_txt != "-" else None,
            "outs": outs,
            "ip_str": outs_to_ip_str(outs),
            "bf": bf,
            "ab": ab,
            "h": h,
            "hr": hr,
            "sh": sh,
            "sf": sf,
            "bb": bb,
            "hbp": hbp,
            "so": so,
            "wp": wp,
            "bk": bk,
            "r": r,
            "er": er,
            "unearned_r": unearned_r,
            "np": np_val,
            "ibb": None,
            "game_era7": game_era7,
            "season_era_snap": season_era_snap,
            "p_per_ip": safe_div(np_val, ip, 2),
            "p_per_bf": safe_div(np_val, bf, 2),
            "k_pct": safe_div(so, bf, 3),
            "bb_pct": safe_div((bb or 0) + (hbp or 0) if (bb is not None or hbp is not None) else None, bf, 3),
            "whip": safe_div((h or 0) + (bb or 0) if (h is not None and bb is not None) else None, ip, 2),
            "gsc": gsc_v1,
            "gsc2": gsc_v2,
        })
    return rows_out


# ----------------------------------------------------------------------------
# Game Flow & Context Helpers
# ----------------------------------------------------------------------------
def compute_game_flow(
    away_inn: list[int | None],
    home_inn: list[int | None],
    away_score: int | None,
    home_score: int | None,
    innings_played: int,
    home_bottom_skipped: bool,
) -> dict[str, Any]:
    if innings_played <= 0 or away_score is None or home_score is None:
        return {
            "margin": abs(away_score - home_score) if (away_score is not None and home_score is not None) else None,
            "max_lead_away": 0, "max_lead_home": 0, "lead_changes": 0, "ties": 0,
            "big_inn_away": 0, "big_inn_home": 0,
            "is_one_run_game": False, "is_blowout": False, "is_shutout": False,
            "is_extra_innings": False, "is_short_game": False, "is_cold_candidate": False,
            "is_comeback_win": False, "is_wire_to_wire": False, "is_walkoff_candidate": False,
        }

    a = h = 0
    max_lead_a = max_lead_h = 0
    ties = lead_changes = 0
    last_leader = 0
    away_trailed = home_trailed = False
    win_sign = 1 if away_score > home_score else (-1 if home_score > away_score else 0)
    end_inn1_leader = 0

    for i in range(innings_played):
        a += away_inn[i] or 0
        diff = a - h
        if diff > 0:
            max_lead_a = max(max_lead_a, diff)
            home_trailed = True
            if last_leader == -1:
                lead_changes += 1
            last_leader = 1
        elif diff < 0:
            max_lead_h = max(max_lead_h, -diff)
            away_trailed = True
            if last_leader == 1:
                lead_changes += 1
            last_leader = -1
        elif (a + h) > 0:
            ties += 1

        if i < len(home_inn) and home_inn[i] is not None:
            h += home_inn[i] or 0
            diff = a - h
            if diff > 0:
                max_lead_a = max(max_lead_a, diff)
                home_trailed = True
                if last_leader == -1:
                    lead_changes += 1
                last_leader = 1
            elif diff < 0:
                max_lead_h = max(max_lead_h, -diff)
                away_trailed = True
                if last_leader == 1:
                    lead_changes += 1
                last_leader = -1
            elif (a + h) > 0:
                ties += 1
        if i == 0:
            end_inn1_leader = 1 if a > h else (-1 if h > a else 0)

    margin = abs(away_score - home_score)
    is_cold = innings_played < 7 and (
        (innings_played == 4 and margin >= 10)
        or (innings_played == 5 and margin >= 8)
        or (innings_played == 6 and margin >= 7)
    )
    is_comeback = (win_sign == 1 and away_trailed) or (win_sign == -1 and home_trailed)
    is_wire = (win_sign != 0) and (end_inn1_leader == win_sign) and (not is_comeback)

    is_walkoff = False
    if win_sign == -1 and not home_bottom_skipped and home_inn and home_inn[-1] is not None and home_inn[-1] > 0:
        cum_away_final = sum(x or 0 for x in away_inn)
        cum_home_before = sum(x or 0 for x in home_inn[:-1])
        if cum_home_before <= cum_away_final:
            is_walkoff = True

    return {
        "margin": margin,
        "max_lead_away": max_lead_a,
        "max_lead_home": max_lead_h,
        "lead_changes": lead_changes,
        "ties": ties,
        "big_inn_away": sum(1 for x in away_inn if (x or 0) >= 5),
        "big_inn_home": sum(1 for x in home_inn if (x or 0) >= 5),
        "is_one_run_game": margin == 1,
        "is_blowout": margin >= 7,
        "is_shutout": (away_score == 0 or home_score == 0) and innings_played >= 4,
        "is_extra_innings": innings_played > 7,
        "is_short_game": 0 < innings_played < 7,
        "is_cold_candidate": is_cold,
        "is_comeback_win": is_comeback,
        "is_wire_to_wire": is_wire,
        "is_walkoff_candidate": is_walkoff,
    }


# ----------------------------------------------------------------------------
# Source Discovery & Cross-Validation Lookups
# ----------------------------------------------------------------------------
def load_player_aliases() -> dict[str, str]:
    if not ALIAS_PATH.is_file():
        return {}
    try:
        raw = json.loads(ALIAS_PATH.read_text(encoding="utf-8"))
        return dict(raw.get("aliases") or {})
    except (ValueError, OSError):
        return {}


def load_reference_seasons() -> tuple[
    dict[tuple[int, str], set[str]],
    dict[tuple[int, str], Counter[str]],
    dict[str, Counter[str]],
    dict[tuple[int, str, str], set[str]],
    dict[str, str],
]:
    aliases = load_player_aliases()
    by_year_club: dict[tuple[int, str], set[str]] = defaultdict(set)
    by_year_player: dict[tuple[int, str], Counter[str]] = defaultdict(Counter)
    player_clubs: dict[str, Counter[str]] = defaultdict(Counter)
    by_scn: dict[tuple[int, str, str], set[str]] = defaultdict(set)
    for src_path in (BATTER_SEASONS_PATH, PITCHER_SEASONS_PATH):
        if not src_path.is_file():
            continue
        try:
            rows = json.loads(src_path.read_text(encoding="utf-8"))
            for r in rows:
                raw_pid = str(r.get("player_id") or "")
                pid = aliases.get(raw_pid, raw_pid)
                cid = str(r.get("club_id") or "")
                name = str(r.get("name") or "").strip()
                yr = r.get("season")
                if pid and cid and yr is not None:
                    yr_i = int(yr)
                    by_year_club[(yr_i, cid)].add(pid)
                    by_year_player[(yr_i, pid)][cid] += 1
                    player_clubs[pid][cid] += 1
                    if name:
                        by_scn[(yr_i, cid, name)].add(pid)
        except (ValueError, OSError):
            pass
    return by_year_club, by_year_player, player_clubs, by_scn, aliases


def discover_sources() -> list[dict[str, Any]]:
    by_gid: dict[str, dict[str, Any]] = {}

    if GAME_INDEX_PATH.is_file():
        try:
            gi = json.loads(decode_html(GAME_INDEX_PATH.read_bytes()))
            for season_str, info in (gi.get("seasons") or {}).items():
                if not str(season_str).isdigit():
                    continue
                for g in info.get("games") or []:
                    gid = str(g.get("game_idx") or "")
                    if not gid.isdigit():
                        continue
                    fp = ROOT / str(g.get("boxscore_file") or "")
                    if fp.is_file():
                        by_gid[gid] = {
                            "game_idx": int(gid),
                            "path": fp,
                            "season": int(season_str),
                            "season_source": "game_index",
                            "group_code_raw": str(g.get("group_code") or ""),
                        }
        except (ValueError, OSError):
            pass

    chain_seeds: dict[str, str] = {}
    if CHAIN_MANIFEST_PATH.is_file():
        try:
            cm = json.loads(decode_html(CHAIN_MANIFEST_PATH.read_bytes()))
            for gid, meta in (cm.get("games") or {}).items():
                if not str(gid).isdigit():
                    continue
                seed_lbl = str(meta.get("seed_label") or "")
                if seed_lbl:
                    chain_seeds[str(gid)] = seed_lbl
                if str(gid) in by_gid:
                    continue
                fp = ROOT / str(meta.get("file") or "")
                if fp.is_file():
                    by_gid[str(gid)] = {
                        "game_idx": int(gid),
                        "path": fp,
                        "season": int(seed_lbl[:4]) if seed_lbl[:4].isdigit() else None,
                        "season_source": "chain_seed",
                        "group_code_raw": "",
                    }
        except (ValueError, OSError):
            pass

    if RAW_BOXSCORE_DIR.is_dir():
        for fp in sorted(RAW_BOXSCORE_DIR.glob("boxscore_*.html")):
            m_sy = re.fullmatch(r"boxscore_(\d{4})_(\d+)\.html", fp.name)
            m_id = re.fullmatch(r"boxscore_(\d+)\.html", fp.name)
            if m_sy:
                season, gid = int(m_sy.group(1)), m_sy.group(2)
                if gid not in by_gid or by_gid[gid]["season_source"] != "game_index":
                    by_gid[gid] = {
                        "game_idx": int(gid),
                        "path": fp,
                        "season": season,
                        "season_source": "filename",
                        "group_code_raw": by_gid.get(gid, {}).get("group_code_raw", ""),
                    }
            elif m_id:
                gid = m_id.group(1)
                if gid not in by_gid:
                    seed_lbl = chain_seeds.get(gid, "")
                    by_gid[gid] = {
                        "game_idx": int(gid),
                        "path": fp,
                        "season": int(seed_lbl[:4]) if seed_lbl[:4].isdigit() else None,
                        "season_source": "chain_seed" if seed_lbl[:4].isdigit() else "unknown",
                        "group_code_raw": "",
                    }

    return sorted(by_gid.values(), key=lambda x: x["game_idx"])


def resolve_club_and_season(
    entry: dict[str, Any],
    away_hdr: dict[str, Any],
    home_hdr: dict[str, Any],
    bat_away: list[dict[str, Any]],
    bat_home: list[dict[str, Any]],
    by_year_club: dict[tuple[int, str], set[str]],
    by_year_player: dict[tuple[int, str], Counter[str]],
    player_clubs: dict[str, Counter[str]],
) -> tuple[str, str, str, str, int | None, str, bool, bool]:
    """Trusts emblem_club_id (then dt_club_id); falls back to player vote ONLY when both are missing."""
    def resolve_side(bat_rows: list[dict[str, Any]], hdr: dict[str, Any]) -> tuple[str, str, bool]:
        if hdr["emblem_club_id"]:
            return hdr["emblem_club_id"], "emblem", False
        if hdr["dt_club_id"]:
            return hdr["dt_club_id"], "dt", False

        votes_same_yr: Counter[str] = Counter()
        votes_all: Counter[str] = Counter()
        yr_hint = entry["season"]
        for r in bat_rows:
            pid = r.get("player_id")
            if not pid:
                continue
            if yr_hint is not None:
                c_map = by_year_player.get((yr_hint, pid))
                if c_map:
                    top_cid, _ = c_map.most_common(1)[0]
                    votes_same_yr[top_cid] += 1
            if pid in player_clubs:
                top_cid, _ = player_clubs[pid].most_common(1)[0]
                votes_all[top_cid] += 1

        chosen = votes_same_yr or votes_all
        if chosen:
            best_cid, cnt = chosen.most_common(1)[0]
            if cnt >= 3:
                return best_cid, "player_vote_fallback", True
        return "", "none", False

    away_cid, away_src, a_vote = resolve_side(bat_away, away_hdr)
    home_cid, home_src, h_vote = resolve_side(bat_home, home_hdr)

    season = entry["season"]
    source = entry["season_source"]

    if source in ("chain_seed", "unknown") and by_year_club:
        away_pids = {r["player_id"] for r in bat_away if r.get("player_id")}
        home_pids = {r["player_id"] for r in bat_home if r.get("player_id")}
        all_years = sorted({y for y, _ in by_year_club})
        if season is not None:
            candidates = [y for y in (season, season - 1, season + 1) if y in all_years]
            rest = [y for y in all_years if y not in candidates]
        else:
            candidates, rest = [], all_years

        def score_year(yr: int) -> int:
            return len(away_pids & by_year_club.get((yr, away_cid), set())) + len(
                home_pids & by_year_club.get((yr, home_cid), set())
            )

        best_y, best_s = None, -1
        for y in candidates:
            sc = score_year(y)
            if sc > best_s:
                best_y, best_s = y, sc
        if best_s < 4:
            for y in rest:
                sc = score_year(y)
                if sc > best_s:
                    best_y, best_s = y, sc
        if best_y is not None and best_s >= 4:
            season = best_y
            source = "batter_seasons_match"

    dt_emblem_mismatch = bool(away_hdr["club_id_header_mismatch"] or home_hdr["club_id_header_mismatch"])
    used_vote_fallback = a_vote or h_vote
    return away_cid, away_src, home_cid, home_src, season, source, dt_emblem_mismatch, used_vote_fallback


# ----------------------------------------------------------------------------
# Main Pipeline
# ----------------------------------------------------------------------------
def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=0, help="테스트용 최대 파싱 경기 수(0=전체) — 1 이상이면 산출물을 저장하지 않음")
    parser.add_argument("--include-public-raw", action="store_true", help="public/data/games에도 거대 경기별 상세 JSON(game_bat/game_pit/games) 출력")
    parser.add_argument("--force", action="store_true", help="총 경기 수가 기존 대비 10%% 이상 줄어도 강제로 저장")
    args = parser.parse_args()

    sources = discover_sources()
    if args.limit > 0:
        sources = sources[: args.limit]
    if not sources:
        print(f"파싱할 boxscore HTML이 없습니다: {RAW_BOXSCORE_DIR}", file=sys.stderr)
        return 1

    by_year_club, by_year_player, player_clubs, by_scn, aliases = load_reference_seasons()
    print(f"Found {len(sources)} HTML files (batter_seasons ref loaded: {bool(by_year_club)}, aliases: {len(aliases)})", flush=True)

    def resolve_pid(raw_pid: str | None, yr_int: int | None, cid: str, name: str) -> str | None:
        if raw_pid:
            return aliases.get(raw_pid, raw_pid)
        if yr_int is not None and cid and name:
            cands = by_scn.get((yr_int, cid, name.strip()))
            if cands and len(cands) == 1:
                return next(iter(cands))
        return None

    games_by_year: dict[str, list[dict[str, Any]]] = defaultdict(list)
    bat_by_year: dict[str, list[dict[str, Any]]] = defaultdict(list)
    pit_by_year: dict[str, list[dict[str, Any]]] = defaultdict(list)
    game_lookup: dict[int, dict[str, Any]] = {}

    clubs_acc: dict[str, dict[str, Any]] = {}
    players_acc: dict[str, dict[str, Any]] = {}
    spray_acc: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    pitcher_bip_acc: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    error_acc: dict[str, Counter[str]] = {
        "by_season": Counter(), "by_league": Counter(), "by_stadium": Counter(),
        "by_pos": Counter(), "by_type": Counter(), "by_inning": Counter(),
    }
    stadium_acc: dict[str, dict[str, Any]] = {}
    # 구장별 홈런 분류 [장외홈런, 그라운드홈런] — 태장 1~4구장 비교 보드의 '장외홈런 비율' 실측용
    stadium_hr_acc: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    field_avail: dict[str, Counter[str]] = defaultdict(Counter)
    hr_breakdown_acc: dict[tuple[str, str, str], list[int]] = defaultdict(lambda: [0, 0])

    unknown_tokens: Counter[str] = Counter()
    total_pa = matched_pa = 0
    dt_emblem_mismatch_games: list[int] = []
    vote_fallback_games: list[int] = []
    linescore_heb_blank_games = 0
    ab_h_mismatch_games: list[dict[str, Any]] = []
    pa_ab_mismatch_rows: list[dict[str, Any]] = []
    sum_mismatch_games: list[dict[str, Any]] = []
    unverified_seasons: list[int] = []
    parse_errors: list[dict[str, str]] = []
    league_counts: Counter[str] = Counter()
    stage_counts: Counter[str] = Counter()

    def touch_club(cid: str, name: str, yr_key: str, emblem: str, latest_key: tuple[int, str, int] | None = None) -> None:
        if not cid:
            return
        c = clubs_acc.setdefault(
            cid,
            {
                "club_id": cid, "names": Counter(), "seasons": set(), "emblems": [],
                "latest_key": None, "latest_name": "", "latest_emblem": "",
            },
        )
        if name:
            c["names"][name] += 1
        if yr_key != "unknown":
            c["seasons"].add(yr_key)
        if emblem and emblem not in c["emblems"]:
            c["emblems"].append(emblem)
        # 최신 경기 기준(season, game_date, game_idx) 팀명·엠블럼 추적 (최다 등장이 아님)
        if latest_key is not None and (c["latest_key"] is None or latest_key > c["latest_key"]):
            c["latest_key"] = latest_key
            if name:
                c["latest_name"] = name
            if emblem:
                c["latest_emblem"] = emblem

    def touch_player(pid: str, name: str, cid: str, yr_key: str, back_num: str | None, game_date: str | None) -> dict[str, Any]:
        p = players_acc.setdefault(pid, {
            "names": Counter(),
            "clubs": defaultdict(set),
            "back_nums": defaultdict(set),
            "pos_starts": Counter(),
            "pos_all": Counter(),
            "slots": Counter(),
            "g_bat": 0, "g_pit": 0, "gs_pit": 0, "gr_pit": 0, "cg_pit": 0, "sho_pit": 0, "mvp": 0,
            "hr_otf": 0, "hr_g": 0,
            "first_date": None, "last_date": None,
        })
        if name:
            p["names"][name] += 1
        if cid and yr_key != "unknown":
            p["clubs"][yr_key].add(cid)
        if back_num and yr_key != "unknown":
            p["back_nums"][yr_key].add(back_num)
        if game_date:
            if p["first_date"] is None or game_date < p["first_date"]:
                p["first_date"] = game_date
            if p["last_date"] is None or game_date > p["last_date"]:
                p["last_date"] = game_date
        return p

    def add_spray(bucket_map: dict[str, dict[str, Any]], scope: str, pa: dict[str, Any]) -> None:
        oc = pa["outcome"]
        if oc in ("EMPTY", "BR_ONLY", "SUB") and not pa["events"]:
            return
        b = bucket_map.setdefault(scope, {
            "pa": 0, "dir": Counter(), "zone": Counter(),
            "hit_dir": Counter(), "out_dir": Counter(), "xbh_dir": Counter(), "hr_dir": Counter(),
            "bb_type": Counter(), "out": Counter(), "events": Counter(), "bips": Counter(),
            "ow": 0, "lh": 0, "ifh": 0, "bnt": 0, "foul": 0,
            "hr_otf": 0, "hr_g": 0,
        })
        if oc not in ("EMPTY", "BR_ONLY", "SUB"):
            b["pa"] += 1
            b["out"][oc] += 1
        fs = set(pa["flags"])
        if oc == "HR":
            if "ITPHR" in fs:
                b["hr_g"] += 1
            else:
                b["hr_otf"] += 1
        bip_oc = ("HR_G" if "ITPHR" in fs else "HR_OTF") if oc == "HR" else (
            oc if oc in ("1B", "2B", "3B") else (
                "OUT" if oc in ("GB", "LD", "FB", "PU", "SF", "ROE", "FC", "DP") else None
            )
        )
        if bip_oc is not None:
            z = pa["zone"] or pa["dir"] or "UNK"
            b["bips"][f"{bip_oc}:{z}"] += 1
        if pa["dir"]:
            b["dir"][pa["dir"]] += 1
            if oc in HIT_OUTCOMES:
                b["hit_dir"][pa["dir"]] += 1
            elif oc in ("GB", "LD", "FB", "PU", "SF", "OUT_OTHER"):
                b["out_dir"][pa["dir"]] += 1
            if oc in ("2B", "3B", "HR"):
                b["xbh_dir"][pa["dir"]] += 1
            if oc == "HR":
                b["hr_dir"][pa["dir"]] += 1
        if pa["zone"]:
            b["zone"][pa["zone"]] += 1
        if pa["bb_type"]:
            b["bb_type"][pa["bb_type"]] += 1
        for ev in pa["events"]:
            b["events"][ev] += 1
        if "OW" in fs:
            b["ow"] += 1
        if "LH" in fs:
            b["lh"] += 1
        if "IFH" in fs:
            b["ifh"] += 1
        if "BNT" in fs:
            b["bnt"] += 1
        if "FOUL" in fs:
            b["foul"] += 1

    t0 = time.monotonic()
    for idx, entry in enumerate(sources, 1):
        gid = entry["game_idx"]
        fp: Path = entry["path"]
        try:
            raw_html = decode_html(fp.read_bytes())
            raw_for_soup = re.sub(
                r'<ul[^>]*class="[^"]*sticker_list[^"]*"[^>]*>.*?</ul>',
                "",
                raw_html,
                flags=re.S | re.I,
            )
            soup = BeautifulSoup(raw_for_soup, "html.parser")
            if idx == 1 or idx % 50 == 0 or idx == len(sources):
                print(
                    f"  [{idx}/{len(sources)}] parsing game_idx={gid} (elapsed={time.monotonic() - t0:.1f}s)",
                    flush=True,
                )

            score_table = soup.select_one("table.score_teble, table.score_table")
            if score_table is None:
                parse_errors.append({"game_idx": str(gid), "reason": "no_score_table"})
                continue

            prev_idx, next_idx = parse_nav_links(soup)
            away_hdr = parse_team_header(soup.select_one("dl.team.left"))
            home_hdr = parse_team_header(soup.select_one("dl.team.right"))
            linescore = parse_linescore(score_table)
            away_sum, home_sum = parse_team_summary(soup)
            game_sum = parse_game_sum(soup)
            mvp_pid, assess_pids, media = parse_game_assess_and_media(soup, raw_html)

            bat_tables = soup.select('table[summary*="타자"]')
            pit_tables = soup.select('table[summary*="투수"]')
            bat_away, foot_away = parse_batting_table(bat_tables[0], "away") if len(bat_tables) >= 1 else ([], {})
            bat_home, foot_home = parse_batting_table(bat_tables[1], "home") if len(bat_tables) >= 2 else ([], {})
            pit_away = parse_pitching_table(pit_tables[0], "away") if len(pit_tables) >= 1 else []
            pit_home = parse_pitching_table(pit_tables[1], "home") if len(pit_tables) >= 2 else []

            away_cid, away_csrc, home_cid, home_csrc, season, season_source, dt_emb_mm, used_vote = resolve_club_and_season(
                entry, away_hdr, home_hdr, bat_away, bat_home, by_year_club, by_year_player, player_clubs
            )
            if dt_emb_mm:
                dt_emblem_mismatch_games.append(gid)
            if used_vote:
                vote_fallback_games.append(gid)
            if season is None or season_source in ("chain_seed", "unknown"):
                unverified_seasons.append(gid)

            yr_key = str(season) if season is not None else "unknown"
            lg_norm, stage = normalize_league(linescore["league_label"])
            league_counts[lg_norm] += 1
            if stage:
                stage_counts[stage] += 1

            stadium_disp, stadium_norm = normalize_stadium(linescore["stadium"])
            game_date, month, dow, time_bucket = build_date_fields(season, linescore["date_mmdd"], linescore["time"])

            away_r = linescore["away"].get("r") if linescore["away"] else away_hdr["score"]
            home_r = linescore["home"].get("r") if linescore["home"] else home_hdr["score"]
            away_inn = linescore["away"].get("innings", [])
            home_inn = linescore["home"].get("innings", [])
            inn_played = linescore["innings_played"]

            # 구형 연도(2008-2010 등) 스코어보드 H/E/B가 모두 0으로 비어 있는 경우 score_sum/bat_h로 보정
            eff_hebs: dict[str, tuple[list[int | None], str]] = {}
            for side, rows, ls_row, tsum in (
                ("away", bat_away, linescore["away"], away_sum),
                ("home", bat_home, linescore["home"], home_sum),
            ):
                sum_h = sum(r["h"] for r in rows)
                raw_h, raw_e, raw_b = ls_row.get("h"), ls_row.get("e"), ls_row.get("b")
                is_blank_heb = (
                    raw_h == 0 and raw_e == 0 and raw_b == 0
                    and ((tsum.get("h") or 0) > 0 or sum_h > 0 or (tsum.get("e") or 0) > 0)
                )
                if is_blank_heb:
                    linescore_heb_blank_games += 1
                    fb_h = tsum.get("h") if tsum.get("h") is not None else (sum_h if rows else None)
                    fb_e = tsum.get("e")
                    eff_hebs[side] = ([fb_h, fb_e, None], "score_sum_fallback")
                else:
                    eff_hebs[side] = ([raw_h, raw_e, raw_b], "linescore")

            flow = compute_game_flow(away_inn, home_inn, away_r, home_r, inn_played, linescore["home_bottom_skipped"])

            sec_txt = ""
            sec_sc = soup.select_one("div.section_score")
            sec_gr = soup.select_one('div.article[to="game_result"]')
            if sec_sc:
                sec_txt += sec_sc.get_text(" ", strip=True)
            if sec_gr:
                sec_txt += " " + sec_gr.get_text(" ", strip=True)
            is_forfeit_cand = (
                ("몰수" in sec_txt or "기권" in sec_txt)
                or (inn_played == 0 and not bat_away and not bat_home)
                or (not bat_away and not bat_home)  # C1: 타격 0행 경기(몰수/기권)
                or is_forfeit_score_pattern(away_inn, home_inn, away_r, home_r)  # C1: 0:7/7:0 승자 1~7회 각 1점
            )

            away_name = away_hdr["name"] or linescore["away"].get("team_name", "")
            home_name = home_hdr["name"] or linescore["home"].get("team_name", "")
            latest_key = (season if season is not None else 0, game_date or "", gid)
            touch_club(away_cid, away_name, yr_key, away_hdr["emblem_url"], latest_key)
            touch_club(home_cid, home_name, yr_key, home_hdr["emblem_url"], latest_key)

            # 공개 집계 버킷의 누수 차단 기준: 2010 아님 · 몰수 아님 · 스테이지/컵대회 아님
            # (원본 games_*.json 레코드는 그대로 보존한다)
            lg_blob = f"{lg_norm or ''} {linescore.get('league_label') or ''}"
            is_cup_game = any(kw in lg_blob for kw in ("시장기", "협회장기", "연합회장기"))
            is_official_regular = (yr_key != "2010") and (not is_forfeit_cand) and (stage is None) and (not is_cup_game)

            if mvp_pid:
                mvp_pid = aliases.get(mvp_pid, mvp_pid)
                p_mvp = touch_player(mvp_pid, "", "", yr_key, None, game_date)
                p_mvp["mvp"] += 1
            if assess_pids:
                assess_pids = [aliases.get(ap, ap) for ap in assess_pids]

            away_heb_eff, away_heb_src = eff_hebs["away"]
            home_heb_eff, home_heb_src = eff_hebs["home"]

            game_rec = {
                "game_idx": gid,
                "season": season,
                "season_source": season_source,
                "group_code_raw": entry["group_code_raw"],
                "league_label": linescore["league_label"],
                "league_norm": lg_norm,
                "stage": stage,
                "date_mmdd": linescore["date_mmdd"],
                "game_date": game_date,
                "month": month,
                "dow": dow,
                "time": linescore["time"],
                "time_bucket": time_bucket,
                "stadium": stadium_disp,
                "stadium_norm": stadium_norm,
                "innings_played": inn_played,
                "home_bottom_skipped": linescore["home_bottom_skipped"],
                "is_forfeit_candidate": is_forfeit_cand,
                "prev_idx": prev_idx,
                "next_idx": next_idx,
                "away_club_id": away_cid,
                "away_club_src": away_csrc,
                "away_name": away_name,
                "away_result": away_hdr["result"],
                "away_score": away_r,
                "away_heb": away_heb_eff,
                "away_heb_src": away_heb_src,
                "away_inn": away_inn,
                "away_sum": away_sum,
                "home_club_id": home_cid,
                "home_club_src": home_csrc,
                "home_name": home_name,
                "home_result": home_hdr["result"],
                "home_score": home_r,
                "home_heb": home_heb_eff,
                "home_heb_src": home_heb_src,
                "home_inn": home_inn,
                "home_sum": home_sum,
                "game_sum": game_sum,
                "flow": flow,
                "mvp_player_id": mvp_pid,
                "assess_player_ids": assess_pids,
                **media,
            }
            games_by_year[yr_key].append(game_rec)
            game_lookup[gid] = game_rec

            # 필드 보유율 집계
            fa = field_avail[yr_key]
            fa["games"] += 1
            if linescore["time"]:
                fa["has_time"] += 1
            if stadium_disp:
                fa["has_stadium"] += 1
            if inn_played > 0:
                fa["has_linescore"] += 1
            if away_heb_src == "linescore" and home_heb_src == "linescore":
                fa["has_linescore_heb"] += 1
            if game_sum:
                fa["has_game_sum"] += 1
            if bat_away or bat_home:
                fa["has_batting"] += 1
            if pit_away or pit_home:
                fa["has_pitching"] += 1
            if any(r.get("position") for r in bat_away + bat_home):
                fa["has_positions"] += 1
            if any(r.get("pas_full") for r in bat_away + bat_home):
                fa["has_pa_tokens"] += 1
            if any(r.get("season_avg_snap") is not None for r in bat_away + bat_home):
                fa["has_season_avg_snap"] += 1
            if any(r.get("np") is not None for r in pit_away + pit_home):
                fa["has_pit_np"] += 1
            if any(r.get("er") is not None for r in pit_away + pit_home):
                fa["has_pit_er"] += 1
            if any(r.get("bf") is not None for r in pit_away + pit_home):
                fa["has_pit_bf"] += 1
            if any(r.get("season_era_snap") is not None for r in pit_away + pit_home):
                fa["has_pit_season_era_snap"] += 1
            if mvp_pid:
                fa["has_assess_mvp"] += 1
            if media["has_sms"]:
                fa["has_sms"] += 1
            if media["has_video"]:
                fa["has_video"] += 1

            # 구장 통계 누적 (결측 H/E/B는 분모에서 분리 · 2010/몰수/스테이지 제외)
            if stadium_norm and is_official_regular and inn_played > 0 and away_r is not None and home_r is not None:
                st = stadium_acc.setdefault(stadium_norm, {
                    "stadium": stadium_disp, "stadium_norm": stadium_norm,
                    "seasons": set(), "games": 0, "innings": 0,
                    "h_games": 0, "e_games": 0, "b_games": 0,
                    "r": 0, "h": 0, "e": 0, "b": 0, "hr": 0, "d2": 0, "d3": 0, "sb": 0, "so": 0,
                    "pit_r": 0, "pit_er": 0, "cold": 0, "extra": 0,
                    "time_buckets": Counter(),
                })
                st["seasons"].add(yr_key)
                st["games"] += 1
                st["innings"] += inn_played
                st["r"] += (away_r + home_r)
                if away_heb_eff[0] is not None and home_heb_eff[0] is not None:
                    st["h_games"] += 1
                    st["h"] += away_heb_eff[0] + home_heb_eff[0]
                if away_heb_eff[1] is not None and home_heb_eff[1] is not None:
                    st["e_games"] += 1
                    st["e"] += away_heb_eff[1] + home_heb_eff[1]
                if away_heb_eff[2] is not None and home_heb_eff[2] is not None:
                    st["b_games"] += 1
                    st["b"] += away_heb_eff[2] + home_heb_eff[2]
                st["hr"] += (away_sum.get("hr") or 0) + (home_sum.get("hr") or 0)
                st["sb"] += (away_sum.get("sb") or 0) + (home_sum.get("sb") or 0)
                st["so"] += (away_sum.get("so") or 0) + (home_sum.get("so") or 0)
                st["d2"] += sum(
                    max(1, len(x.get("innings") or [])) for x in (game_sum.get("d2") or []) if isinstance(x, dict)
                )
                st["d3"] += sum(
                    max(1, len(x.get("innings") or [])) for x in (game_sum.get("t3") or []) if isinstance(x, dict)
                )
                if flow["is_cold_candidate"]:
                    st["cold"] += 1
                if flow["is_extra_innings"]:
                    st["extra"] += 1
                if time_bucket:
                    st["time_buckets"][time_bucket] += 1
                for pr in pit_away + pit_home:
                    if pr["r"] is not None and pr["er"] is not None:
                        st["pit_r"] += pr["r"]
                        st["pit_er"] += pr["er"]

            # 타자 기록 저장 + 교차검증 + 스프레이/실책 집계
            parsed_hr = 0
            for side, cid, rows, foot, tsum, (eff_heb, heb_src) in (
                ("away", away_cid, bat_away, foot_away, away_sum, eff_hebs["away"]),
                ("home", home_cid, bat_home, foot_home, home_sum, eff_hebs["home"]),
            ):
                sum_ab = sum(r["ab"] for r in rows)
                sum_h = sum(r["h"] for r in rows)
                if foot and (
                    (foot.get("ab") is not None and foot["ab"] != sum_ab)
                    or (foot.get("h") is not None and foot["h"] != sum_h)
                ):
                    ab_h_mismatch_games.append({
                        "game_idx": gid, "side": side,
                        "sum_ab": sum_ab, "foot_ab": foot.get("ab"),
                        "sum_h": sum_h, "foot_h": foot.get("h"),
                    })
                if heb_src == "linescore" and eff_heb[0] is not None and rows and eff_heb[0] != sum_h:
                    sum_mismatch_games.append({"game_idx": gid, "side": side, "check": "linescore_h", "a": eff_heb[0], "b": sum_h})
                if tsum.get("h") is not None and rows and tsum["h"] != sum_h:
                    sum_mismatch_games.append({"game_idx": gid, "side": side, "check": "score_sum_h", "a": tsum["h"], "b": sum_h})

                for r in rows:
                    parsed_hr += r["hr"]
                    if not r["pa_ab_match"]:
                        pa_ab_mismatch_rows.append({
                            "game_idx": gid, "season": season, "side": side,
                            "name": r["name"], "ab": r["ab"], "d_ab": r["derived_ab"],
                            "h": r["h"], "d_h": r["derived_h"],
                            "raws": [p["raw"] for p in r["pas_full"]],
                        })

                    pid = resolve_pid(r["player_id"], season, cid, r["name"])
                    r["player_id"] = pid
                    if pid:
                        pm = touch_player(pid, r["name"], cid, yr_key, r["back_num"], game_date)
                        pm["g_bat"] += 1
                        if r["position"]:
                            pm["pos_all"][r["position"]] += 1
                            if r["is_starter"]:
                                pm["pos_starts"][r["position"]] += 1
                        if r["is_starter"] and r["slot"] is not None:
                            pm["slots"][str(r["slot"])] += 1

                    compact_pas = []
                    for pa in r["pas_full"]:
                        total_pa += 1
                        if pa.get("matched", True):
                            matched_pa += 1
                        else:
                            unknown_tokens[pa["raw"]] += 1

                        if pa["outcome"] == "ROE" and is_official_regular:
                            error_acc["by_season"][yr_key] += 1
                            error_acc["by_league"][lg_norm] += 1
                            if stadium_norm:
                                error_acc["by_stadium"][stadium_norm] += 1
                            if pa["err_pos"]:
                                error_acc["by_pos"][pa["err_pos"]] += 1
                            if pa["err_type"]:
                                error_acc["by_type"][pa["err_type"]] += 1
                            error_acc["by_inning"][str(pa["inning"])] += 1

                        if pa["outcome"] == "HR" and stadium_norm and is_official_regular:
                            stadium_hr_acc[stadium_norm][1 if "ITPHR" in pa["flags"] else 0] += 1

                        if pid and is_official_regular:
                            add_spray(spray_acc[pid], yr_key, pa)
                            add_spray(spray_acc[pid], "career", pa)
                            if pa["outcome"] == "HR":
                                fam_key = "북원" if "북원" in lg_norm else ("영서" if "영서" in lg_norm else ("토요" if "토요" in lg_norm else lg_norm))
                                is_g_hr = "ITPHR" in pa["flags"]
                                hr_breakdown_acc[(pid, yr_key, fam_key)][1 if is_g_hr else 0] += 1
                                if is_g_hr:
                                    pm["hr_g"] += 1
                                else:
                                    pm["hr_otf"] += 1

                        compact_pas.append([
                            pa["inning"], pa["outcome"], pa["dir"], pa["zone"],
                            pa["bb_type"], pa["error_code"], pa["flags"], pa["events"], pa["raw"],
                        ])

                    bat_by_year[yr_key].append({
                        "game_idx": gid, "club_id": cid, "side": side,
                        "player_id": pid, "name": r["name"], "back_num": r["back_num"],
                        "slot": r["slot"], "sub_order": r["sub_order"], "is_starter": r["is_starter"],
                        "position": r["position"],
                        "ab": r["ab"], "h": r["h"], "rbi": r["rbi"], "r": r["r"], "sb": r["sb"],
                        "game_avg": r["game_avg"], "season_avg_snap": r["season_avg_snap"],
                        "pa": r["pa"], "pa_ab_match": r["pa_ab_match"],
                        "s1": r["s1"], "d2": r["d2"], "d3": r["d3"], "hr": r["hr"],
                        "hr_otf": r["hr_otf"], "hr_g": r["hr_g"], "tb": r["tb"],
                        "bb": r["bb"], "ibb": r["ibb"], "hbp": r["hbp"], "so": r["so"],
                        "sh": r["sh"], "sf": r["sf"], "roe": r["roe"], "fc": r["fc"], "dp": r["dp"], "ci": r["ci"],
                        "gb": r["gb"], "ld": r["ld"], "fb": r["fb"], "pu": r["pu"],
                        "bunt": r["bunt"], "ifh": r["ifh"], "over_wall": r["over_wall"],
                        "line_hit": r["line_hit"], "foul_out": r["foul_out"],
                        "sb_ev": r["sb_ev"], "cs_ev": r["cs_ev"], "pk_ev": r["pk_ev"], "br_out": r["br_out"],
                        "dir_cnt": r["dir_cnt"],
                        "is_multi_hit": r["is_multi_hit"], "is_multi_rbi": r["is_multi_rbi"],
                        "is_cycle": r["is_cycle"], "is_golden_sombrero": r["is_golden_sombrero"],
                        "pas": compact_pas,
                    })

            if game_sum.get("hr") is not None:
                gs_hr = sum(max(1, len(x["innings"])) for x in game_sum["hr"])
                if gs_hr != parsed_hr:
                    sum_mismatch_games.append({"game_idx": gid, "side": "both", "check": "game_sum_hr", "a": gs_hr, "b": parsed_hr})

            # 투수 기록 저장 + 1인 완투 상대 피타구 집계
            # 실제 팀 수비 이어닝(outs) — 초공/말공 라인스코어의 non-None 이어닝 수로 계산
            home_inn_cnt = sum(1 for x in home_inn if x is not None)
            away_bat_outs = sum(1 for x in away_inn if x is not None) * 3
            home_bat_outs = home_inn_cnt * 3
            if away_bat_outs == 0 and inn_played > 0:
                away_bat_outs = inn_played * 3
            if home_bat_outs == 0 and inn_played > 0:
                home_inn_cnt = max(0, inn_played - 1) if linescore["home_bottom_skipped"] else inn_played
                home_bat_outs = home_inn_cnt * 3
            is_home_walkoff = (
                home_r is not None
                and away_r is not None
                and home_r > away_r
                and not linescore["home_bottom_skipped"]
                and home_inn_cnt >= 5
            )
            for side, cid, rows, opp_bat, opp_team_e in (
                ("away", away_cid, pit_away, bat_home, away_heb_eff[1]),
                ("home", home_cid, pit_home, bat_away, home_heb_eff[1]),
            ):
                # 원정 투수는 말공(홈 타격 이닝), 홈 투수는 초공(원정 타격 이닝)을 책임진다.
                # 말공 끝내기 패배 시 마지막 회는 0~2아웃만 기록되므로 (말공이닝-1)*3 이상이면 완투 인정.
                expected_outs = (
                    (home_inn_cnt - 1) * 3
                    if (side == "away" and is_home_walkoff)
                    else (home_bat_outs if side == "away" else away_bat_outs)
                )
                is_solo_cg_team = (
                    len(rows) == 1
                    and expected_outs >= 12  # 최소 4이닝(12아웃) — 콜드/서스펜디드 방어
                    and (rows[0]["outs"] or 0) >= expected_outs
                )
                cg_official = is_solo_cg_team and is_official_regular
                for r in rows:
                    is_solo_cg = is_solo_cg_team
                    is_sho = is_solo_cg and (r["r"] == 0)
                    is_no_hit = is_solo_cg and (r["h"] == 0)
                    is_perfect = (
                        is_solo_cg
                        and r["h"] == 0 and r["bb"] == 0 and r["hbp"] == 0
                        and opp_team_e == 0
                        and r["bf"] is not None and r["outs"] is not None
                        and r["bf"] == r["outs"]  # 퍼펙트: 타자수 == 상대 아웃 수
                    )
                    pid = resolve_pid(r["player_id"], season, cid, r["name"])
                    r["player_id"] = pid
                    if pid:
                        pm = touch_player(pid, r["name"], cid, yr_key, r["back_num"], game_date)
                        pm["g_pit"] += 1
                        if r["is_starter"]:
                            pm["gs_pit"] += 1
                        else:
                            pm["gr_pit"] += 1
                        if cg_official:
                            pm["cg_pit"] += 1
                        if cg_official and is_sho:
                            pm["sho_pit"] += 1

                    if cg_official and pid:
                        for scope in (yr_key, "career"):
                            pb = pitcher_bip_acc[pid].setdefault(scope, {
                                "games": 0, "bf": 0, "dir": Counter(), "bb_type": Counter(), "out": Counter(), "bips": Counter(),
                            })
                            pb["games"] += 1
                            pb["bf"] += (r["bf"] or 0)
                        for obr in opp_bat:
                            for pa in obr["pas_full"]:
                                oc = pa["outcome"]
                                fs = set(pa["flags"])
                                bip_oc = ("HR_G" if "ITPHR" in fs else "HR_OTF") if oc == "HR" else (
                                    oc if oc in ("1B", "2B", "3B") else (
                                        "OUT" if oc in ("GB", "LD", "FB", "PU", "SF", "ROE", "FC", "DP") else None
                                    )
                                )
                                for scope in (yr_key, "career"):
                                    pb = pitcher_bip_acc[pid][scope]
                                    if oc not in ("EMPTY", "BR_ONLY", "SUB"):
                                        pb["out"][oc] += 1
                                    if pa["dir"]:
                                        pb["dir"][pa["dir"]] += 1
                                    if pa["bb_type"]:
                                        pb["bb_type"][pa["bb_type"]] += 1
                                    if bip_oc is not None:
                                        z = pa["zone"] or pa["dir"] or "UNK"
                                        pb["bips"][f"{bip_oc}:{z}"] += 1

                    pit_by_year[yr_key].append({
                        "game_idx": gid, "club_id": cid, "side": side,
                        "is_solo_cg": is_solo_cg, "is_cg": is_solo_cg,
                        "is_sho": is_sho, "is_no_hit_candidate": is_no_hit,
                        "is_perfect_candidate": is_perfect,
                        "days_rest": None, "is_doubleheader_g2": False,
                        "prev_game_np": None, "prev_game_outs": None,
                        **{k: v for k, v in r.items() if k != "side"},
                    })

        except Exception as exc:
            parse_errors.append({"game_idx": str(gid), "reason": str(exc)})

    # 투수 등판 간격(days_rest) 및 직전 등판 투구수 계산
    pit_appearances: dict[tuple[str, str], list[tuple[tuple[str, str, int], dict[str, Any]]]] = defaultdict(list)
    for yr_key, rows in pit_by_year.items():
        if yr_key == "unknown":
            continue
        for r in rows:
            pid = r.get("player_id")
            g = game_lookup.get(r["game_idx"])
            if not pid or not g or not g.get("game_date"):
                continue
            sort_k = (g["game_date"], g.get("time") or "00:00", r["game_idx"])
            pit_appearances[(pid, yr_key)].append((sort_k, r))
    for _, items in pit_appearances.items():
        items.sort(key=lambda x: x[0])
        prev_date_obj: date | None = None
        prev_np: int | None = None
        prev_outs: int | None = None
        for (gd_str, _, _), r in items:
            cur_d = date.fromisoformat(gd_str)
            if prev_date_obj is not None:
                diff = (cur_d - prev_date_obj).days
                if 0 <= diff <= 180:
                    r["days_rest"] = diff
                    r["is_doubleheader_g2"] = (diff == 0)
                    r["prev_game_np"] = prev_np
                    r["prev_game_outs"] = prev_outs
            prev_date_obj = cur_d
            prev_np = r.get("np")
            prev_outs = r.get("outs")

    # --limit > 0 부분 파싱 모드: public/data/games/ · data/out/games/ 를 절대 덮어쓰지 않는다.
    if args.limit > 0:
        print(
            f"🧪 --limit {args.limit} 부분 파싱 모드 — 산출물을 저장하지 않았습니다 "
            f"(parsed games={sum(len(v) for v in games_by_year.values())}, errors={len(parse_errors)})."
        )
        return 0

    # Fail-Closed: 0경기 또는 기존 총 경기 수 대비 10% 이상 급감이면 기존 산출물을 보존하고 중단한다.
    new_total = sum(len(v) for v in games_by_year.values())
    if new_total <= 0:
        print("❌ 박스스코어 파싱 결과 0경기 — 기존 산출물을 덮어쓰지 않습니다.", file=sys.stderr)
        return 1
    prev_total: int | None = None
    prev_index = OUT_DIR / "index.json"
    if prev_index.exists():
        try:
            pi = json.loads(prev_index.read_text(encoding="utf-8"))
            if isinstance(pi, dict) and pi.get("total_games") is not None:
                prev_total = int(pi.get("total_games"))
        except (ValueError, OSError, TypeError):
            prev_total = None
    if prev_total and new_total < prev_total * 0.9 and not args.force:
        print(
            f"❌ 박스스코어 경기 수 급감 ({prev_total} → {new_total}) — 기존 산출물을 보존하고 중단합니다 "
            "(의도한 축소면 --force).",
            file=sys.stderr,
        )
        return 1

    # 연도별 상세 JSON 저장 (기본: 오프라인 학습용 data/out/games에만 경량 compact 저장, public은 요약 파일만 배포)
    if not args.include_public_raw and PUB_DIR.exists():
        for pattern in ("games_*.json", "game_bat_*.json", "game_pit_*.json"):
            for old_fp in PUB_DIR.glob(pattern):
                old_fp.unlink()

    seasons_sorted = sorted(games_by_year.keys())
    for yk in seasons_sorted:
        games_by_year[yk].sort(key=lambda x: (x.get("game_date") or x.get("date_mmdd") or "", x.get("time") or "", x["game_idx"]))
        write_json_pair(f"games_{yk}.json", games_by_year[yk], out_only=not args.include_public_raw, compact_out=True)
        write_json_pair(f"game_bat_{yk}.json", bat_by_year[yk], out_only=not args.include_public_raw, compact_out=True)
        write_json_pair(f"game_pit_{yk}.json", pit_by_year[yk], out_only=not args.include_public_raw, compact_out=True)

    # clubs.json (동명 구단 club_idx 재등록 추적용 same_name_club_ids 포함)
    # latest_name / latest_emblem_url 은 최다 등장이 아닌 (season, game_date, game_idx) 최신 경기 기준.
    name_to_cids: dict[str, list[str]] = defaultdict(list)
    for cid, c in clubs_acc.items():
        ln = c.get("latest_name") or (c["names"].most_common(1)[0][0] if c["names"] else cid)
        name_to_cids[ln].append(cid)

    clubs_out = {}
    for cid, c in sorted(clubs_acc.items()):
        latest_name = c.get("latest_name") or (c["names"].most_common(1)[0][0] if c["names"] else cid)
        latest_emblem = c.get("latest_emblem") or (c["emblems"][-1] if c["emblems"] else "")
        clubs_out[cid] = {
            "club_id": cid,
            "latest_name": latest_name,
            "names_seen": [n for n, _ in c["names"].most_common()],
            "seasons_seen": sorted(c["seasons"]),
            "latest_emblem_url": latest_emblem,
            "emblems": c["emblems"],
            "same_name_club_ids": sorted(x for x in name_to_cids.get(latest_name, []) if x != cid),
        }
    write_json_pair("clubs.json", clubs_out)

    # players_meta.json
    players_out = {}
    for pid, p in sorted(players_acc.items()):
        players_out[pid] = {
            "name": p["names"].most_common(1)[0][0] if p["names"] else "",
            "names_seen": [n for n, _ in p["names"].most_common()],
            "clubs_by_season": {y: sorted(cs) for y, cs in sorted(p["clubs"].items())},
            "back_nums_by_season": {y: sorted(bs) for y, bs in sorted(p["back_nums"].items())},
            "pos_starts": dict(p["pos_starts"]),
            "pos_all": dict(p["pos_all"]),
            "slots": dict(p["slots"]),
            "g_bat": p["g_bat"],
            "g_pit": p["g_pit"],
            "gs_pit": p["gs_pit"],
            "gr_pit": p["gr_pit"],
            "cg_pit": p["cg_pit"],
            "sho_pit": p["sho_pit"],
            "mvp_count": p["mvp"],
            "hr_otf": p["hr_otf"],
            "hr_g": p["hr_g"],
            "is_two_way": (p["g_bat"] >= 1 and p["g_pit"] >= 1),
            "first_date": p["first_date"],
            "last_date": p["last_date"],
        }
    write_json_pair("players_meta.json", players_out)

    hr_breakdown_out = {
        f"{pid}|{yr}|{fam}": {"otf": vals[0], "g": vals[1]}
        for (pid, yr, fam), vals in sorted(hr_breakdown_acc.items())
    }
    write_json_pair("hr_breakdown.json", hr_breakdown_out, out_only=True, compact_out=True)

    def serialize_buckets(raw_map: dict[str, dict[str, dict[str, Any]]]) -> dict[str, dict[str, Any]]:
        out = {}
        for pid, scopes in raw_map.items():
            out[pid] = {}
            for sc, b in scopes.items():
                out[pid][sc] = {k: (dict(v) if isinstance(v, Counter) else v) for k, v in b.items()}
        return out

    write_json_pair("spray_summary.json", serialize_buckets(spray_acc))
    write_json_pair("pitcher_bip_solo.json", serialize_buckets(pitcher_bip_acc))
    write_json_pair("error_summary.json", {k: dict(v) for k, v in error_acc.items()})

    # stadiums.json (결측 제외 분모 사용)
    stadiums_out = {}
    for sk, s in sorted(stadium_acc.items()):
        g_cnt = s["games"]
        inn_cnt = s["innings"]
        hr_otf, hr_ground = stadium_hr_acc.get(sk, [0, 0])
        stadiums_out[sk] = {
            "stadium": s["stadium"],
            "stadium_norm": sk,
            "seasons": sorted(s["seasons"]),
            "games": g_cnt,
            "h_games": s["h_games"],
            "e_games": s["e_games"],
            "b_games": s["b_games"],
            "avg_r_per_game": safe_div(s["r"], g_cnt, 2),
            "avg_r_per_7": safe_div(s["r"] * 7.0, inn_cnt, 2),
            "h_per_game": safe_div(s["h"], s["h_games"], 2),
            "hr_per_game": safe_div(s["hr"], g_cnt, 3),
            "d2_per_game": safe_div(s["d2"], g_cnt, 2),
            "d3_per_game": safe_div(s["d3"], g_cnt, 3),
            "e_per_game": safe_div(s["e"], s["e_games"], 2),
            "b_per_game": safe_div(s["b"], s["b_games"], 2),
            "sb_per_game": safe_div(s["sb"], g_cnt, 2),
            "so_per_game": safe_div(s["so"], g_cnt, 2),
            "cold_pct": safe_div(s["cold"] * 100.0, g_cnt, 1),
            "extra_pct": safe_div(s["extra"] * 100.0, g_cnt, 1),
            "unearned_pct": safe_div((s["pit_r"] - s["pit_er"]) * 100.0, s["pit_r"], 1) if s["pit_r"] > 0 else None,
            "time_buckets": dict(s["time_buckets"]),
            "hr_otf": hr_otf,
            "hr_ground": hr_ground,
            "hr_otf_pct": safe_div(hr_otf * 100.0, hr_otf + hr_ground, 1) if (hr_otf + hr_ground) > 0 else None,
        }
    write_json_pair("stadiums.json", stadiums_out)

    coverage = round((matched_pa / total_pa) * 100, 2) if total_pa else 0.0
    index_payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "pa_tuple_schema": PA_TUPLE_SCHEMA,
        "seasons": [yk for yk in seasons_sorted if yk != "unknown"],
        "has_unknown_season": "unknown" in seasons_sorted,
        "total_games": sum(len(v) for v in games_by_year.values()),
        "game_counts": {yk: len(games_by_year[yk]) for yk in seasons_sorted},
        "league_counts": dict(league_counts),
        "stage_counts": dict(stage_counts),
        "stadium_count": len(stadiums_out),
        "club_count": len(clubs_out),
        "player_count": len(players_out),
        "pa_token_coverage_pct": coverage,
        "field_availability_by_year": {yk: dict(c) for yk, c in sorted(field_avail.items())},
    }
    write_json_pair("index.json", index_payload)

    report = {
        **index_payload,
        "total_pa_parsed": total_pa,
        "unknown_pa_tokens_top80": unknown_tokens.most_common(80),
        "club_dt_emblem_mismatch_count": len(dt_emblem_mismatch_games),
        "club_player_vote_fallback_count": len(vote_fallback_games),
        "club_player_vote_fallback_sample": vote_fallback_games[:20],
        "linescore_heb_blank_legacy_count": linescore_heb_blank_games,
        "unverified_season_count": len(unverified_seasons),
        "ab_h_mismatch_count": len(ab_h_mismatch_games),
        "ab_h_mismatch_sample": ab_h_mismatch_games[:20],
        "pa_ab_mismatch_count": len(pa_ab_mismatch_rows),
        "pa_ab_mismatch_sample": pa_ab_mismatch_rows[:25],
        "sum_mismatch_count": len(sum_mismatch_games),
        "sum_mismatch_sample": sum_mismatch_games[:30],
        "parse_error_count": len(parse_errors),
        "parse_errors_sample": parse_errors[:20],
    }
    write_json_pair("validation_report.json", report, out_only=True)

    print(
        f"Done. games={index_payload['total_games']}, seasons={index_payload['seasons']}, "
        f"PA={total_pa} (coverage={coverage}%), leagues={dict(league_counts)}, "
        f"dt_emb_mm={len(dt_emblem_mismatch_games)}, vote_fb={len(vote_fallback_games)}, "
        f"heb_legacy_fb={linescore_heb_blank_games}, ab_h_mm={len(ab_h_mismatch_games)}, "
        f"pa_ab_mm={len(pa_ab_mismatch_rows)}, sum_mm={len(sum_mismatch_games)}, errors={len(parse_errors)}"
    )
    if unknown_tokens:
        print(f"Top unknown PA tokens: {unknown_tokens.most_common(12)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())