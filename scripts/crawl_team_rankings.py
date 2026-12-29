#!/usr/bin/env python3
"""gameone.kr 원주시야구소프트볼협회(lig_idx=146) 공식 팀 공격·수비 랭킹 2008~2026 수집.

공식 페이지
- 팀 공격: https://www.gameone.kr/league/record/offense?lig_idx=146
- 팀 수비: https://www.gameone.kr/league/record/defense?lig_idx=146
- 실제 데이터 iframe: /league/record/content/{offense|defense}?lig_idx=146&season=YYYY&group_code=G&part_code=P
- 조리그(부) 목록 AJAX: POST /league/state/exec/part  (lig_idx, season, group_code) -> {"result":true,"partList":[{jocode,joname},...]}

수집 범위
- 2008~2026 시즌마다 존재하는 모든 부분류리그(group_code)를 시즌별 HTML select 에서 발견
- part_code 가 있는 리그(2010 원주북원리그, 2015 영서리그)는 각 부(part_code)를 개별 수집
- 각 리그·부마다 팀 공격랭킹 + 팀 수비랭킹을 모두 수집

원칙
- 단일 스레드 순차 요청 (병렬 금지)
- 요청 간 1.2~1.5초 지터 슬립
- 429 / 403 발생 시 즉시 중단 (exit 2)
- 캐시: scripts/cache/team_rankings/  (중단 후 재실행 시 이어받음)
- 결과: public/data/team_rankings_official.json

사용
  python3 scripts/crawl_team_rankings.py --discover
  python3 scripts/crawl_team_rankings.py --crawl --max-seconds 240
  python3 scripts/crawl_team_rankings.py --build
  python3 scripts/crawl_team_rankings.py --verify
  python3 scripts/crawl_team_rankings.py --status
"""
from __future__ import annotations

import argparse
import gzip
import html as html_lib
import json
import os
import random
import re
import ssl
import sys
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import requests
from bs4 import BeautifulSoup
from requests.adapters import HTTPAdapter

ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / "scripts" / "cache" / "team_rankings"
OUT_PATH = ROOT / "public" / "data" / "team_rankings_official.json"
STATE_PATH = CACHE_DIR / "crawl_state.json"
KST = timezone(timedelta(hours=9))
DEFAULT_END_SEASON = max(2027, datetime.now(KST).year)
SEASONS = list(range(2008, DEFAULT_END_SEASON + 1))
KINDS = ("offense", "defense")

LIG_IDX = 146
BASE = "https://www.gameone.kr"
DISCOVER_URL = BASE + "/league/record/content/offense?lig_idx=146&season={season}"
CONTENT_URL = (
    BASE
    + "/league/record/content/{kind}?lig_idx=146&season={season}"
    + "&group_code={group_code}&part_code={part_code}"
)
PART_URL = BASE + "/league/state/exec/part"
REFERER = {
    "offense": BASE + "/league/record/offense?lig_idx=146",
    "defense": BASE + "/league/record/defense?lig_idx=146",
}
KST = timezone(timedelta(hours=9))
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
SLEEP_MIN, SLEEP_MAX = 1.2, 1.5

# 게임 컬럼: 예 "16(2)" -> 정식 16경기 중 몰수 2경기
GAMES_HEADER = "게임"

# 원문 헤더 -> 정규화 키 (공백 제거 후 매칭)
OFFENSE_COLUMNS: list[tuple[str, str]] = [
    ("avg", "타율"),
    ("pa", "타석"),
    ("ab", "타수"),
    ("r", "득점"),
    ("h", "총안타"),
    ("b1", "1루타"),
    ("d2", "2루타"),
    ("d3", "3루타"),
    ("hr", "홈런"),
    ("tb", "루타"),
    ("rbi", "타점"),
    ("sb", "도루"),
    ("sh", "희타"),
    ("sf", "희비"),
    ("bb", "볼넷"),
    ("ibb", "고의4구"),
    ("hbp", "사구"),
    ("so", "삼진"),
    ("gdp", "병살"),
    ("slg", "장타율"),
    ("obp", "출루율"),
    ("multi_hit", "멀티히트"),
    ("ops", "OPS"),
]
DEFENSE_COLUMNS: list[tuple[str, str]] = [
    ("era", "방어율"),
    ("w", "승"),
    ("l", "패"),
    ("sv", "세이브"),
    ("hld", "홀드"),
    ("win_pct", "승률"),
    ("bf", "타자"),
    ("np", "투구수"),
    ("ip", "이닝"),
    ("h", "피안타"),
    ("hr", "홈런"),
    ("sh", "희타"),
    ("sf", "희비"),
    ("bb", "볼넷"),
    ("ibb", "고의4구"),
    ("hbp", "사구"),
    ("so", "탈삼진"),
    ("wp", "폭투"),
    ("bk", "보크"),
    ("r", "실점"),
    ("er", "자책점"),
    ("whip", "WHIP"),
    ("oavg", "피안타율"),
]
COLUMN_MAPS: dict[str, dict[str, str]] = {
    "offense": {re.sub(r"\s+", "", label): key for key, label in OFFENSE_COLUMNS},
    "defense": {re.sub(r"\s+", "", label): key for key, label in DEFENSE_COLUMNS},
}
COLUMN_LABELS: dict[str, dict[str, str]] = {
    "offense": {key: label for key, label in OFFENSE_COLUMNS},
    "defense": {key: label for key, label in DEFENSE_COLUMNS},
}


# ---------------------------------------------------------------- session
class _LegacySSLAdapter(HTTPAdapter):
    """gameone.kr (Apache 2.2 / OpenSSL 1.0.x) 는 DH 키가 작아 기본 보안레벨에서 TLS 실패."""

    def __init__(self, *args, **kwargs):
        self._ctx = ssl.create_default_context()
        self._ctx.set_ciphers("DEFAULT@SECLEVEL=1")
        super().__init__(*args, **kwargs)

    def init_poolmanager(self, *args, **kwargs):
        kwargs["ssl_context"] = self._ctx
        return super().init_poolmanager(*args, **kwargs)


def make_session(kind: str = "offense") -> requests.Session:
    s = requests.Session()
    s.mount("https://", _LegacySSLAdapter(pool_connections=1, pool_maxsize=1))
    s.headers.update(
        {
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
            "Referer": REFERER[kind],
        }
    )
    return s


class _StopCrawl(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def decode_html(raw: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp949", "euc-kr"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def norm_ws(s: str) -> str:
    return re.sub(r"\s+", " ", html_lib.unescape(s or "")).strip()


def now_kst() -> str:
    return datetime.now(KST).isoformat(timespec="seconds")


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def _atomic_write_text(path: Path, text: str) -> None:
    _atomic_write_bytes(path, text.encode("utf-8"))


def _is_valid_html(raw: bytes, markers: tuple[str, ...] = ("<html",)) -> bool:
    """캐시에 저장하기 전 HTML 유효성 검증 — 빈 응답/에러 페이지/구조 변경 마커 소실 차단."""
    if not raw or len(raw.strip()) < 20:
        return False
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("cp949", errors="ignore")
    low = text.lower()
    if "<html" not in low and "<!doctype" not in low and "<table" not in low and "<select" not in low:
        return False
    return any(m.lower() in low for m in markers)


def _is_valid_parts_json(text: str) -> bool:
    """partList 응답 유효성 — JSON 객체이고 partList 키가 리스트로 존재해야 한다."""
    try:
        j = json.loads(text)
    except (ValueError, TypeError):
        return False
    return isinstance(j, dict) and isinstance(j.get("partList"), list)


def write_state(**kw: Any) -> None:
    state: dict[str, Any] = {}
    if STATE_PATH.exists():
        try:
            state = json.loads(STATE_PATH.read_text(encoding="utf-8"))
        except ValueError:
            state = {}
    state.update(kw)
    state["updated_at"] = now_kst()
    _atomic_write_text(STATE_PATH, json.dumps(state, ensure_ascii=False, indent=2) + "\n")


def polite_sleep() -> None:
    time.sleep(random.uniform(SLEEP_MIN, SLEEP_MAX))


def _check_status(r: requests.Response, url: str) -> None:
    if r.status_code in (429, 403):
        raise _StopCrawl(f"http_{r.status_code}", f"{url} -> HTTP {r.status_code}")
    if r.status_code == 404:
        raise _StopCrawl(
            "http_404",
            f"{url} -> HTTP 404 (URL/페이지 구조가 바뀌었을 수 있습니다 — 공식 페이지 개편 확인 필요)",
        )
    if r.status_code != 200:
        raise _StopCrawl(f"http_{r.status_code}", f"{url} -> HTTP {r.status_code}")
    # 의외 리다이렉트(다른 경로/도메인) 감지 — 로그인 페이지·이전 주소 등으로 튀는 경우
    history = getattr(r, "history", None) or []
    final_url = getattr(r, "url", "") or url
    if history:
        want = urlparse(url)
        got = urlparse(final_url)
        if got.netloc != want.netloc or got.path != want.path:
            raise _StopCrawl(
                "unexpected_redirect",
                f"{url} -> {final_url} 로 리다이렉트됨 (URL/구조 변경 의심 — 수집 중단)",
            )


def fetch_get(session: requests.Session, url: str) -> bytes:
    try:
        r = session.get(url, timeout=30)
    except requests.RequestException as exc:
        raise _StopCrawl("network_error", f"{url} -> {exc}") from exc
    _check_status(r, url)
    return r.content


def fetch_part(session: requests.Session, season: int, group_code: int) -> str:
    url = PART_URL
    try:
        r = session.post(
            url,
            data={"lig_idx": str(LIG_IDX), "season": str(season), "group_code": str(group_code)},
            headers={"X-Requested-With": "XMLHttpRequest"},
            timeout=30,
        )
    except requests.RequestException as exc:
        raise _StopCrawl("network_error", f"{url} season={season} group={group_code} -> {exc}") from exc
    _check_status(r, f"{url} season={season} group={group_code}")
    return r.content.decode("utf-8", errors="replace")


# ---------------------------------------------------------------- discovery
def parse_groups(html_text: str) -> list[dict[str, Any]]:
    """시즌 content 페이지의 부분류리그 select#group_code 옵션."""
    soup = BeautifulSoup(html_text, "html.parser")
    sel = soup.select_one("select#group_code")
    groups: list[dict[str, Any]] = []
    if sel is None:
        return groups
    for opt in sel.find_all("option"):
        val = (opt.get("value") or "").strip()
        if not re.fullmatch(r"\d+", val):
            continue
        groups.append(
            {
                "code": int(val),
                "name": norm_ws(opt.get_text(" ", strip=True)),
                "selected": bool(opt.has_attr("selected")),
            }
        )
    return groups


def parse_parts(text: str) -> list[dict[str, Any]]:
    """POST /league/state/exec/part 응답 -> partList."""
    try:
        j = json.loads(text)
    except ValueError:
        return []
    parts: list[dict[str, Any]] = []
    for p in j.get("partList") or []:
        code = str(p.get("jocode", "")).strip()
        name = norm_ws(str(p.get("joname", "")))
        if re.fullmatch(r"-?\d+", code) and name:
            parts.append({"code": int(code), "name": name})
    parts.sort(key=lambda x: x["code"])
    return parts


def discover_file(season: int) -> Path:
    return CACHE_DIR / f"discover_{season}.html"


def parts_file(season: int, group_code: int) -> Path:
    return CACHE_DIR / f"parts_{season}_g{group_code}.json"


def content_file(kind: str, season: int, group_code: int, part_code: int) -> Path:
    return CACHE_DIR / f"content_{kind}_{season}_g{group_code}_p{part_code}.html"


# ---------------------------------------------------------------- crawl
def crawl_discovery(session: requests.Session, t0: float, max_seconds: float, req: list[int], limit: int) -> bool:
    """누락된 시즌별 group_code 발견 페이지를 수집. 시간/건수 제한 도달 시 False."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    for season in SEASONS:
        fp = discover_file(season)
        if fp.exists():
            continue
        if limit and req[0] >= limit:
            return False
        if max_seconds and time.monotonic() - t0 > max_seconds:
            return False
        url = DISCOVER_URL.format(season=season)
        raw = fetch_get(session, url)
        if not _is_valid_html(raw, ("group_code", "select")):
            raise _StopCrawl(
                "invalid_html",
                f"{url} -> 발견 페이지에서 select#group_code 마커를 찾지 못했습니다 (구조 변경/에러 페이지 — 캐시 저장 안 함)",
            )
        if not parse_groups(decode_html(raw)):
            if season >= datetime.now(KST).year:
                print(
                    f"[discover] season={season} 아직 미개설(그룹 옵션 0건) — 캐시 저장 없이 건너뜀",
                    flush=True,
                )
                polite_sleep()
                continue
            raise _StopCrawl(
                "marker_missing",
                f"{url} -> select#group_code 옵션이 비어 있습니다 (페이지 구조 변경 의심 — 캐시 저장 안 함)",
            )
        _atomic_write_bytes(fp, raw)
        req[0] += 1
        print(f"[discover] season={season} fetched ({len(raw)} bytes)", flush=True)
        polite_sleep()
    return True


def crawl_parts(session: requests.Session, t0: float, max_seconds: float, req: list[int], limit: int) -> bool:
    """시즌×부분류리그별 조리그(part_code) 목록을 수집. 시간/건수 제한 도달 시 False."""
    for season in SEASONS:
        fp = discover_file(season)
        if not fp.exists():
            continue
        groups = parse_groups(decode_html(fp.read_bytes()))
        for g in groups:
            pfp = parts_file(season, g["code"])
            if pfp.exists():
                continue
            if limit and req[0] >= limit:
                return False
            if max_seconds and time.monotonic() - t0 > max_seconds:
                return False
            text = fetch_part(session, season, g["code"])
            if not _is_valid_parts_json(text):
                raise _StopCrawl(
                    "invalid_json",
                    f"{PART_URL} season={season} group={g['code']} -> partList 응답이 아닙니다 (구조 변경/에러 — 캐시 저장 안 함)",
                )
            _atomic_write_text(pfp, text)
            req[0] += 1
            parts = parse_parts(text)
            print(
                f"[parts] season={season} group={g['code']}({g['name']}) -> "
                + (", ".join(f"{p['code']}:{p['name']}" for p in parts) if parts else "no parts"),
                flush=True,
            )
            polite_sleep()
    return True


def build_plan() -> list[dict[str, Any]]:
    """수집 대상 (season, group_code, part_code) 목록."""
    plan: list[dict[str, Any]] = []
    for season in SEASONS:
        fp = discover_file(season)
        if not fp.exists():
            continue
        groups = parse_groups(decode_html(fp.read_bytes()))
        for g in groups:
            pfp = parts_file(season, g["code"])
            parts = parse_parts(pfp.read_text(encoding="utf-8")) if pfp.exists() else []
            if parts:
                for p in parts:
                    plan.append(
                        {
                            "season": season,
                            "group_code": g["code"],
                            "group_name": g["name"],
                            "part_code": p["code"],
                            "part_name": p["name"],
                        }
                    )
            else:
                plan.append(
                    {
                        "season": season,
                        "group_code": g["code"],
                        "group_name": g["name"],
                        "part_code": -1,
                        "part_name": None,
                    }
                )
    return plan


def crawl_content(t0: float, max_seconds: float, req: list[int], limit: int) -> bool:
    """모든 리그·부 × 공격/수비 content 페이지를 순차 수집. 제한 도달 시 False."""
    sessions = {kind: make_session(kind) for kind in KINDS}
    plan = build_plan()
    for d in plan:
        for kind in KINDS:
            fp = content_file(kind, d["season"], d["group_code"], d["part_code"])
            if fp.exists():
                continue
            if limit and req[0] >= limit:
                return False
            if max_seconds and time.monotonic() - t0 > max_seconds:
                return False
            url = CONTENT_URL.format(
                kind=kind,
                season=d["season"],
                group_code=d["group_code"],
                part_code=d["part_code"],
            )
            raw = fetch_get(sessions[kind], url)
            if not _is_valid_html(raw, ("ranking_table",)):
                raise _StopCrawl(
                    "invalid_html",
                    f"{url} -> ranking_table 마커가 없는 응답입니다 (구조 변경/에러 페이지 — 캐시 저장 안 함)",
                )
            _atomic_write_bytes(fp, raw)
            req[0] += 1
            label = d["group_name"] + (f" {d['part_name']}" if d["part_name"] else "")
            print(f"[content] {kind:7s} season={d['season']} {label} ({len(raw)} bytes)", flush=True)
            polite_sleep()
    return True


def crawl(max_seconds: float = 0, limit: int = 0) -> int:
    session = make_session("offense")
    t0 = time.monotonic()
    req = [0]
    try:
        if not crawl_discovery(session, t0, max_seconds, req, limit):
            write_state(last_action="crawl", requests=req[0], status="time_or_limit", phase="discover")
            print(f"[crawl] paused after discovery (requests={req[0]})")
            return 0
        if not crawl_parts(session, t0, max_seconds, req, limit):
            write_state(last_action="crawl", requests=req[0], status="time_or_limit", phase="parts")
            print(f"[crawl] paused after parts (requests={req[0]})")
            return 0
        if not crawl_content(t0, max_seconds, req, limit):
            write_state(last_action="crawl", requests=req[0], status="time_or_limit", phase="content")
            print(f"[crawl] paused during content (requests={req[0]})")
            return 0
        write_state(last_action="crawl", requests=req[0], status="done")
        print(f"[crawl] done. requests={req[0]}")
        return 0
    except _StopCrawl as stop:
        write_state(last_action="crawl", requests=req[0], status="stopped", stop_reason=stop.code, stop_url=stop.message)
        print(f"[crawl] STOPPED ({stop.code}): {stop.message}", flush=True)
        return 2


# ---------------------------------------------------------------- parsing
def parse_number(text: str) -> Any:
    """'0.456' -> 0.456, '469' -> 469, '-' -> None, 그 외 문자열은 그대로."""
    t = norm_ws(text).replace(",", "")
    if t == "" or t in ("-", "–", "—", "N/A", "n/a"):
        return None
    if re.fullmatch(r"[+-]?\d+", t):
        return int(t)
    if re.fullmatch(r"[+-]?(?:\d+\.\d*|\.\d+)", t):
        return float(t)
    return t


FRACTION_CHARS = {"½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3}
#: 야구 이닝 분수 → 아웃 수 (⅓=1아웃, ⅔=2아웃)
FRACTION_OUTS = {"⅓": 1, "⅔": 2}


def parse_innings_with_outs(text: str) -> tuple[Any, str | None, int | None]:
    """이닝 원문 → (소수 이닝, 원문표기, 아웃 정수).

    - '93 ⅓' -> (93.333, '93 ⅓', 280), '78' -> (78, None, 234)
    - 1이닝 미만 '⅓'/'⅔' 도 지원 (예: '⅓' -> (0.333, '⅓', 1), '⅔' -> (0.667, '⅔', 2))
    - 아웃을 정확히 셌 수 없는 표기(일반 소수 등)는 outs=None.
    """
    t = norm_ws(text)
    if re.fullmatch(r"[+-]?\d+", t):
        n = int(t)
        return n, None, n * 3
    if re.fullmatch(r"[+-]?(?:\d+\.\d*|\.\d+)", t):
        # 소수 표기는 그대로 소수 이닝으로 본다.
        return float(t), None, None
    # 1이닝 미만 분수 단독: '⅓' / '⅔' (가치 ½¾는 아웃 수 없음)
    if t in FRACTION_CHARS:
        return round(FRACTION_CHARS[t], 3), t, FRACTION_OUTS.get(t)
    m = re.fullmatch(r"(\d+)\s*([½¼¾⅓⅔])", t)
    if m:
        whole = int(m.group(1))
        frac_ch = m.group(2)
        val = round(whole + FRACTION_CHARS[frac_ch], 3)
        outs = whole * 3 + FRACTION_OUTS[frac_ch] if frac_ch in FRACTION_OUTS else None
        return val, t, outs
    m = re.fullmatch(r"(\d+)\s+(\d+)\s*/\s*(\d+)", t)
    if m:
        whole, num, denom = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if denom > 0:
            outs = whole * 3 + num if denom == 3 and num <= 2 else None
            return round(whole + num / denom, 3), t, outs
    m = re.fullmatch(r"([012])\s*/\s*(3)", t)
    if m:
        return round(int(m.group(1)) / 3, 3), t, int(m.group(1))
    return parse_number(text), t or None, None


def parse_innings(text: str) -> tuple[Any, str | None]:
    """이닝 원문 정규화. '93 ⅓' -> (93.333, '93 ⅓'), '78' -> (78, None).

    게임원 표는 부분 이닝을 유니코드 분수(⅓/⅔)로 표기한다. 소수 이닝으로 환산해 저장하고
    원문이 단순 숫자가 아니었던 경우만 원문 문자열을 함께 돌려준다.
    (1이닝 미만 '⅓'/'⅔' 포함 · 아웃 정수가 필요하면 parse_innings_with_outs 사용)
    """
    value, raw, _outs = parse_innings_with_outs(text)
    return value, raw


def parse_games(text: str) -> tuple[int | None, int | None]:
    """'16(2)' -> (16, 2), '15' -> (15, 0)."""
    t = norm_ws(text).replace(",", "")
    m = re.fullmatch(r"(\d+)\s*(?:\(\s*(\d+)\s*\))?", t)
    if m:
        return int(m.group(1)), int(m.group(2) or 0)
    m = re.search(r"(\d+)\s*\(\s*(\d+)\s*\)", t)
    if m:
        return int(m.group(1)), int(m.group(2))
    m = re.search(r"\d+", t)
    if m:
        return int(m.group(0)), 0
    return None, None


def league_label_of(group_name: str, part_name: str | None, season: int) -> str:
    """화면 표시용 리그 라벨. 부분류리그명 앞에 붙은 해당 연도 접두는 정리."""
    base = norm_ws(group_name)
    base = re.sub(rf"^{season}\s+", "", base).strip() or base
    if part_name:
        return f"{base} {norm_ws(part_name)}"
    return base


def league_norm_of(label: str) -> str:
    """리그 정규화 키 — 컵대회(시장기·협회장기·연합회장기)를 북원/영서보다 우선 판별."""
    raw = norm_ws(label)
    for key in ("시장기", "연합회장기", "협회장기", "북원", "영서", "토요", "일요", "야간"):
        if key in raw:
            return key
    return raw or "기타"


def parse_ranking_page(
    html_text: str,
    *,
    kind: str,
    season: int,
    group_code: int,
    group_name: str,
    part_code: int,
    part_name: str | None,
    source_file: str,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """ranking_table 1페이지를 정규화된 행 목록으로."""
    soup = BeautifulSoup(html_text, "html.parser")
    label = league_label_of(group_name, part_name, season)
    league_norm = league_norm_of(label)
    tbl = soup.select_one("table.ranking_table")
    meta: dict[str, Any] = {
        "season": season,
        "group_code": group_code,
        "group_name": norm_ws(group_name),
        "part_code": part_code,
        "part_name": norm_ws(part_name) if part_name else None,
        "league_label": label,
        "league_norm": league_norm,
        "declared_team_count": None,
        "row_count": 0,
        "headers": [],
        "parse_warnings": [],
    }
    if tbl is None:
        meta["parse_warnings"].append("ranking_table 없음")
        return [], meta

    m_cnt = re.search(r"참가팀\s*<strong>\s*(\d+)\s*</strong>", html_text)
    if m_cnt:
        meta["declared_team_count"] = int(m_cnt.group(1))

    headers = [norm_ws(th.get_text(" ", strip=True)) for th in tbl.select("thead th")]
    meta["headers"] = headers
    if not headers:
        meta["parse_warnings"].append("thead th 없음")
        return [], meta

    col_map = COLUMN_MAPS[kind]
    header_keys: list[str | None] = []
    unknown: list[str] = []
    for h in headers:
        hu = re.sub(r"\s+", "", h)
        if h in ("랭킹", "팀명") or hu in ("랭킹", "팀명"):
            header_keys.append(None)
        elif hu == GAMES_HEADER:
            header_keys.append("__games__")
        elif hu in col_map:
            header_keys.append(col_map[hu])
        else:
            safe = re.sub(r"[^0-9A-Za-z가-힣]+", "_", hu).strip("_") or "col"
            header_keys.append(f"extra_{safe}")
            unknown.append(h)
    if unknown:
        meta["parse_warnings"].append(f"미정의 헤더: {unknown}")

    rows_out: list[dict[str, Any]] = []
    for ridx, tr in enumerate(tbl.select("tbody tr")):
        cells = tr.find_all(["th", "td"], recursive=False)
        if len(cells) < 2:
            continue
        texts = [norm_ws(c.get_text(" ", strip=True)) for c in cells]
        if len(texts) != len(headers):
            meta["parse_warnings"].append(
                f"행 {ridx}: 셀 수 {len(texts)} != 헤더 수 {len(headers)} ({texts[:2]})"
            )

        # 랭킹
        m_rank = re.search(r"\d+", texts[0])
        rank = int(m_rank.group(0)) if m_rank else None

        # 팀명 / club_id
        team_cell = cells[1]
        a = team_cell.find("a", href=True)
        club_id = ""
        if a is not None:
            club_id = parse_qs(urlparse(a["href"]).query).get("club_idx", [""])[0]
        span_team = team_cell.select_one("span.team")
        team = norm_ws(span_team.get_text(" ", strip=True)) if span_team else norm_ws(team_cell.get_text(" ", strip=True))
        if not team:
            meta["parse_warnings"].append(f"행 {ridx}: 팀명 비어 있음")
        if not club_id:
            meta["parse_warnings"].append(f"행 {ridx}: club_idx 링크 없음 ({team})")

        games_raw = ""
        games_total: int | None = None
        games_forfeit: int | None = None
        stats: dict[str, Any] = {}
        stats_raw: dict[str, str] = {}

        for ci, txt in enumerate(texts):
            if ci < 2:
                continue
            key = header_keys[ci] if ci < len(header_keys) else None
            if key is None:
                continue
            if key == "__games__":
                games_raw = txt
                games_total, games_forfeit = parse_games(txt)
                continue
            if key == "ip":
                val, raw = parse_innings(txt)
                stats[key] = val
                if raw is not None:
                    stats_raw[key] = raw
                continue
            stats[key] = parse_number(txt)

        row: dict[str, Any] = {
            "season": season,
            "category": kind,
            "league_label": label,
            "league_norm": league_norm,
            "group_code": group_code,
            "group_name": norm_ws(group_name),
            "part_code": part_code,
            "part_name": norm_ws(part_name) if part_name else None,
            "rank": rank,
            "club_id": club_id,
            "team": team,
            "games_total": games_total,
            "games_forfeit": games_forfeit,
            "games_raw": games_raw,
            "stats": stats,
        }
        if stats_raw:
            row["stats_raw"] = stats_raw
        row["_row_order"] = ridx
        row["_source_file"] = source_file
        rows_out.append(row)

    meta["row_count"] = len(rows_out)
    if meta["declared_team_count"] is not None and meta["declared_team_count"] != len(rows_out):
        meta["parse_warnings"].append(
            f"참가팀 표기 {meta['declared_team_count']} != 파싱 행 {len(rows_out)}"
        )
    return rows_out, meta


# ---------------------------------------------------------------- build
def build_outputs() -> int:
    plan = build_plan()
    offense: list[dict[str, Any]] = []
    defense: list[dict[str, Any]] = []
    divisions: list[dict[str, Any]] = []
    missing_files: list[str] = []
    all_warnings: list[str] = []

    for d in plan:
        div_meta: dict[str, Any] = {
            "season": d["season"],
            "group_code": d["group_code"],
            "group_name": norm_ws(d["group_name"]),
            "part_code": d["part_code"],
            "part_name": norm_ws(d["part_name"]) if d["part_name"] else None,
            "league_label": league_label_of(d["group_name"], d["part_name"], d["season"]),
        }
        div_meta["league_norm"] = league_norm_of(div_meta["league_label"])
        for kind in KINDS:
            fp = content_file(kind, d["season"], d["group_code"], d["part_code"])
            if not fp.exists():
                missing_files.append(fp.name)
                div_meta[f"{kind}_rows"] = None
                continue
            rows, meta = parse_ranking_page(
                decode_html(fp.read_bytes()),
                kind=kind,
                season=d["season"],
                group_code=d["group_code"],
                group_name=d["group_name"],
                part_code=d["part_code"],
                part_name=d["part_name"],
                source_file=fp.name,
            )
            div_meta[f"{kind}_rows"] = len(rows)
            div_meta[f"{kind}_declared_team_count"] = meta["declared_team_count"]
            for w in meta["parse_warnings"]:
                all_warnings.append(f"{fp.name}: {w}")
            (offense if kind == "offense" else defense).extend(rows)
        divisions.append(div_meta)

    offense.sort(key=lambda r: (r["season"], r["group_code"], r["part_code"], r["_row_order"]))
    defense.sort(key=lambda r: (r["season"], r["group_code"], r["part_code"], r["_row_order"]))

    rows_per_season: dict[str, dict[str, int]] = {}
    for r in offense + defense:
        s = rows_per_season.setdefault(str(r["season"]), {"offense": 0, "defense": 0})
        s[r["category"]] += 1

    def strip_internal(r: dict[str, Any]) -> dict[str, Any]:
        out = {k: v for k, v in r.items() if not k.startswith("_")}
        return out

    offense_out = [strip_internal(r) for r in offense]
    defense_out = [strip_internal(r) for r in defense]

    seasons_present = sorted({r["season"] for r in offense_out + defense_out})
    out = {
        "meta": {
            "title": "원주시야구소프트볼협회 공식 팀 공격·수비 랭킹 2008~2026",
            "league": "원주시야구소프트볼협회",
            "lig_idx": LIG_IDX,
            "source": {
                "offense_page": REFERER["offense"],
                "defense_page": REFERER["defense"],
                "content_url_template": CONTENT_URL,
                "part_lookup": {
                    "url": PART_URL,
                    "method": "POST",
                    "params": ["lig_idx", "season", "group_code"],
                },
                "note": "공식 페이지의 iframe(/league/record/content/*) 원문 HTML 표를 파싱. "
                "게임원 구단링크(/club?club_idx=)에서 club_id 추출.",
            },
            "generated_at": now_kst(),
            "seasons": seasons_present,
            "categories": list(KINDS),
            "division_count": len(divisions),
            "row_counts": {
                "offense": len(offense_out),
                "defense": len(defense_out),
                "total": len(offense_out) + len(defense_out),
            },
            "rows_per_season": dict(sorted(rows_per_season.items())),
            "column_labels": COLUMN_LABELS,
            "column_order": {
                "offense": [key for key, _ in OFFENSE_COLUMNS],
                "defense": [key for key, _ in DEFENSE_COLUMNS],
            },
            "schema": {
                "top_level": {"meta": "수집 메타", "offense": "공격랭킹 행 배열", "defense": "수비랭킹 행 배열"},
                "row": {
                    "season": "시즌(2008~2026)",
                    "category": "'offense' | 'defense'",
                    "league_label": "리그·부 표시 라벨 (예 '북원리그', '영서리그 클래식부')",
                    "league_norm": "리그 정규화 키 (북원/영서/토요 등)",
                    "group_code": "부분류리그 코드",
                    "group_name": "부분류리그 원문명",
                    "part_code": "조리그(부) 코드, 없으면 -1",
                    "part_name": "조리그(부)명 또는 null",
                    "rank": "공식 랭킹(동률 중복 가능)",
                    "club_id": "구단 club_idx(문자열, 구단 링크)",
                    "team": "팀명",
                    "games_total": "게임 컬럼 정식 경기 수",
                    "games_forfeit": "몰수 경기 수(없으면 0)",
                    "games_raw": "게임 컬럼 원문",
                    "stats": "정규화된 수치 컬럼. 키 의미는 meta.column_labels[category]",
                    "stats_raw": "(선택) 원문 표기를 보존한 값. 예 defense ip '93 ⅓'",
                },
            },
            "column_notes": {
                "defense.ip": "이닝을 소수로 환산해 저장('93 ⅓' → 93.333, '91 ⅔' → 91.667). 원문 표기는 해당 행의 stats_raw.ip 에 보존.",
            },
            "games_columns": {
                "games_total": "게임 컬럼의 정식 경기 수 (예 '16(2)' → 16)",
                "games_forfeit": "괄호 안 몰수 경기 수 (예 '16(2)' → 2, 없으면 0)",
                "games_raw": "공식 표 원문 문자열",
            },
            "league_label_rule": "부분류리그명에서 시즌 접두('2011 ' 등)를 제거하고, 조리그(part)가 있으면 '리그명 부명'으로 합성.",
            "missing_files": missing_files,
            "parse_warnings": all_warnings,
            "divisions": divisions,
            "notes": [
                "시즌별 부분류리그(group_code)는 /league/record/content/offense?season=YYYY 페이지의 select#group_code 옵션에서 발견.",
                "조리그(part_code)는 POST /league/state/exec/part 응답의 partList 를 그대로 사용. partList 가 비어 있으면 part_code=-1 로 수집.",
                "part_code=-1(전체 보기)은 부가 있는 리그에서 각 부의 합산이므로 중복 집계를 피하기 위해 부별(part_code)만 저장.",
                "원주시장기·야간리그 등 2008~2026에 존재하는 모든 부분류리그를 포함.",
            ],
        },
        "offense": offense_out,
        "defense": defense_out,
    }

    # Fail-Closed: 캐시 누락 파일이 있거나 행이 0건이면 기존 산출물을 덮어쓰지 않는다.
    if missing_files:
        print(
            f"❌ 캐시 누락 파일 {len(missing_files)}개 (예: {missing_files[:5]}) — 기존 랭킹 JSON 을 보존하고 중단합니다. "
            "먼저 --crawl 로 수집을 마치세요.",
            file=sys.stderr,
        )
        return 1
    if not offense and not defense:
        print("❌ 랭킹 행이 0건입니다 — 기존 랭킹 JSON 을 덮어쓰지 않습니다.", file=sys.stderr)
        return 1

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    def _strip_ts(d: Any) -> Any:
        if not isinstance(d, dict):
            return d
        q = dict(d)
        m = dict(q.get("meta") or {})
        m.pop("generated_at", None)
        q["meta"] = m
        return q

    if OUT_PATH.exists():
        try:
            old = json.loads(OUT_PATH.read_text(encoding="utf-8"))
        except (ValueError, OSError):
            old = None
        if old is not None and _strip_ts(old) == _strip_ts(out):
            print(f"[noop] team_rankings_official.json 변경 없음 — rows={len(offense_out) + len(defense_out)}")
            return 0

    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    _atomic_write_text(OUT_PATH, text)

    raw_bytes = OUT_PATH.stat().st_size
    gz_bytes = len(gzip.compress(text.encode("utf-8"), compresslevel=9))
    print(f"[build] wrote {OUT_PATH}")
    print(
        f"[build] rows: offense={len(offense_out)} defense={len(defense_out)} total={len(offense_out) + len(defense_out)} "
        f"| divisions={len(divisions)} | seasons={seasons_present[0] if seasons_present else '-'}~{seasons_present[-1] if seasons_present else '-'}"
    )
    print(f"[build] size: raw={raw_bytes:,} bytes ({raw_bytes / 1024:.1f} KB), gzip={gz_bytes:,} bytes ({gz_bytes / 1024:.1f} KB)")
    if missing_files:
        print(f"[build] missing files: {len(missing_files)}")
    if all_warnings:
        print(f"[build] warnings: {len(all_warnings)}")
        for w in all_warnings[:20]:
            print("  -", w)
    return 0


# ---------------------------------------------------------------- verify
def verify() -> int:
    if not OUT_PATH.exists():
        print("team_rankings_official.json 없음: 먼저 --build 실행", file=sys.stderr)
        return 1
    data = json.loads(OUT_PATH.read_text(encoding="utf-8"))
    offense = data.get("offense", [])
    defense = data.get("defense", [])
    errors: list[str] = []

    required = ["season", "league_label", "club_id", "team", "rank", "games_total", "games_forfeit", "stats"]
    for r in offense + defense:
        for key in required:
            if key not in r or r[key] is None:
                errors.append(f"필드 누락 {key}: {r.get('season')} {r.get('league_label')} {r.get('team')}")
                break
        if not r.get("club_id"):
            errors.append(f"club_id 없음: {r.get('season')} {r.get('team')}")

    # 1) 2026 북원리그 교차검증 (공식: 공격 1위 WOLVES, 수비 1위 명성 야구단)
    checks: list[tuple[str, bool, str]] = []
    off26 = [r for r in offense if r["season"] == 2026 and "북원" in r["league_label"]]
    def26 = [r for r in defense if r["season"] == 2026 and "북원" in r["league_label"]]
    off1 = min(off26, key=lambda r: (r["rank"] is None, r["rank"] if r["rank"] is not None else 9999)) if off26 else None
    def1 = min(def26, key=lambda r: (r["rank"] is None, r["rank"] if r["rank"] is not None else 9999)) if def26 else None
    checks.append(("2026 북원리그 공격 1위 == WOLVES", bool(off1 and off1["rank"] == 1 and off1["team"] == "WOLVES"),
                   f"{off1['team'] if off1 else None} / rank {off1['rank'] if off1 else None} / avg {off1['stats'].get('avg') if off1 else None} / ops {off1['stats'].get('ops') if off1 else None}"))
    checks.append(("2026 북원리그 수비 1위 == 명성 야구단", bool(def1 and def1["rank"] == 1 and def1["team"] == "명성 야구단"),
                   f"{def1['team'] if def1 else None} / rank {def1['rank'] if def1 else None} / era {def1['stats'].get('era') if def1 else None} / w-l {def1['stats'].get('w') if def1 else None}-{def1['stats'].get('l') if def1 else None}"))

    # 2) 랭킹 순서 단조 확인 (동률 허용)
    by_div: dict[tuple, list[dict[str, Any]]] = defaultdict(list)
    for r in offense + defense:
        by_div[(r["category"], r["season"], r["group_code"], r["part_code"])].append(r)
    non_monotonic = 0
    dup_teams = 0
    for key, rows in by_div.items():
        ranks = [r["rank"] for r in rows if r["rank"] is not None]
        if any(b < a for a, b in zip(ranks, ranks[1:])):
            non_monotonic += 1
        seen: dict[str, int] = defaultdict(int)
        for r in rows:
            seen[r["club_id"]] += 1
        dup_teams += sum(1 for v in seen.values() if v > 1)
    checks.append(("랭킹 오름차순 정렬", non_monotonic == 0, f"non_monotonic_divisions={non_monotonic}"))
    checks.append(("같은 리그·부 안 club_id 중복 없음", dup_teams == 0, f"duplicate_club_ids={dup_teams}"))

    # 3) 선언 인원 vs 파싱 인원 (모든 division)
    mism = [d for d in data["meta"].get("divisions", []) if d.get("offense_rows") is not None and d.get("offense_declared_team_count") not in (None, d.get("offense_rows"))]
    mism2 = [d for d in data["meta"].get("divisions", []) if d.get("defense_rows") is not None and d.get("defense_declared_team_count") not in (None, d.get("defense_rows"))]
    checks.append(("참가팀 선언 수 == 파싱 행 수", not mism and not mism2, f"offense_mismatch={len(mism)} defense_mismatch={len(mism2)}"))

    # 4) 공식 games(정식/몰수) vs 기존 시즌 데이터(total_team_games/forfeit_games) 교차검증
    try:
        bs = json.loads((ROOT / "public" / "data" / "batter_seasons.json").read_text(encoding="utf-8"))
        ps = json.loads((ROOT / "public" / "data" / "pitcher_seasons.json").read_text(encoding="utf-8"))
        ref: dict[tuple[int, str, str], tuple[int, int]] = {}
        for rec in list(bs) + list(ps):
            s = rec.get("season")
            team = rec.get("team")
            tgl = rec.get("total_team_games")
            fg = rec.get("forfeit_games")
            if s is None or not team or tgl is None:
                continue
            lg = rec.get("league_name") or ""
            ref.setdefault((int(s), team, lg), (int(tgl), int(fg or 0)))
        # 팀명 기준(부가 있는 리그 등 league_name 차이를 흡수) 보조 인덱스
        ref_any: dict[tuple[int, str], set[tuple[int, int]]] = defaultdict(set)
        for (s, team, _lg), v in ref.items():
            ref_any[(s, team)].add(v)
        compared = matched = mismatched = 0
        samples: list[str] = []
        for r in offense + defense:
            g = (r["games_total"], r["games_forfeit"])
            cands = ref_any.get((r["season"], r["team"]))
            if not cands:
                continue
            compared += 1
            if g in cands:
                matched += 1
            else:
                mismatched += 1
                if len(samples) < 15:
                    samples.append(f"{r['season']} {r['league_label']} {r['team']}: official {g} vs data {sorted(cands)}")
        checks.append(("공식 게임(정식/몰수) vs 시즌데이터 교차", mismatched == 0,
                       f"compared={compared} matched={matched} mismatched={mismatched}"))
        if samples:
            for s in samples:
                print("   [mismatch sample]", s)
    except Exception as exc:  # noqa: BLE001
        checks.append(("공식 게임 vs 시즌데이터 교차", False, f"error: {exc}"))

    # 5) 캐시 누락 파일 없음 — missing_files 가 비어 있어야 완전한 산출물이다
    missing_files = data.get("meta", {}).get("missing_files") or []
    checks.append(("캐시 누락 파일 없음 (missing_files)", len(missing_files) == 0, f"missing_files={len(missing_files)}"))

    print("=== VERIFY team_rankings_official.json ===")
    print(f"rows: offense={len(offense)} defense={len(defense)} total={len(offense) + len(defense)}")
    print(f"seasons: {data['meta'].get('seasons')}")
    print(f"divisions: {len(data['meta'].get('divisions', []))}")
    print(f"field errors: {len(errors)}")
    for e in errors[:20]:
        print("  -", e)
    for name, ok, detail in checks:
        print(f"[{'PASS' if ok else 'FAIL'}] {name} — {detail}")
    ok_all = not errors and all(ok for _, ok, _ in checks)
    print("RESULT:", "PASS" if ok_all else "FAIL")
    return 0 if ok_all else 1


# ---------------------------------------------------------------- status
def status() -> int:
    disc = sorted(CACHE_DIR.glob("discover_*.html")) if CACHE_DIR.exists() else []
    parts = sorted(CACHE_DIR.glob("parts_*.json")) if CACHE_DIR.exists() else []
    content = sorted(CACHE_DIR.glob("content_*.html")) if CACHE_DIR.exists() else []
    print(f"cache: {CACHE_DIR}")
    print(f"discover files: {len(disc)}/{len(SEASONS)}, parts files: {len(parts)}, content files: {len(content)}")
    plan = build_plan()
    expected = len(plan) * len(KINDS)
    print(f"plan divisions: {len(plan)}, expected content files: {expected}")
    for d in plan:
        miss = [k for k in KINDS if not content_file(k, d["season"], d["group_code"], d["part_code"]).exists()]
        if miss:
            print(f"  pending season={d['season']} group={d['group_code']} part={d['part_code']} kinds={miss}")
    if STATE_PATH.exists():
        print("state:", STATE_PATH.read_text(encoding="utf-8").strip())
    if OUT_PATH.exists():
        raw = OUT_PATH.stat().st_size
        gz = len(gzip.compress(OUT_PATH.read_bytes(), compresslevel=9))
        print(f"output: {OUT_PATH} raw={raw:,} bytes gzip={gz:,} bytes")
    return 0


# ---------------------------------------------------------------- main
def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--discover", action="store_true", help="시즌별 group_code 발견 페이지만 수집")
    ap.add_argument("--crawl", action="store_true", help="발견+part+content 전체를 순차 수집")
    ap.add_argument("--build", action="store_true", help="캐시에서 team_rankings_official.json 생성")
    ap.add_argument("--verify", action="store_true", help="생성물 교차검증")
    ap.add_argument("--status", action="store_true", help="캐시/출력 상태 확인")
    ap.add_argument("--max-seconds", type=float, default=0, help="이번 실행 최대 소요 시간(초)")
    ap.add_argument("--limit", type=int, default=0, help="이번 실행 최대 요청 수")
    ap.add_argument(
        "--refresh-seasons",
        action="store_true",
        help="진행 중 시즌(현재 연도 이상) 캐시만 지우고 재수집 — 과거 시즌 캐시는 유지",
    )
    args = ap.parse_args(argv)

    if not (args.discover or args.crawl or args.build or args.verify or args.status):
        ap.print_help()
        return 2

    if args.refresh_seasons:
        cur_year = datetime.now(KST).year
        removed = 0
        for fp in CACHE_DIR.glob("*"):
            m = re.search(r"_(20\d{2})_", fp.name) or re.search(r"_(20\d{2})\.html$", fp.name)
            if not m:
                continue
            try:
                yr = int(m.group(1))
            except ValueError:
                continue
            if yr >= cur_year:
                fp.unlink(missing_ok=True)
                removed += 1
        print(f"[refresh-seasons] 진행 중 시즌(>= {cur_year}) 캐시 {removed}개 삭제 — 과거 캐시 유지", flush=True)

    if args.discover:
        session = make_session("offense")
        t0 = time.monotonic()
        req = [0]
        try:
            ok = crawl_discovery(session, t0, args.max_seconds, req, args.limit)
            print(f"[discover] {'done' if ok else 'paused'} requests={req[0]}")
            return 0
        except _StopCrawl as stop:
            print(f"[discover] STOPPED ({stop.code}): {stop.message}", flush=True)
            return 2
    if args.crawl:
        return crawl(args.max_seconds, args.limit)
    if args.build:
        return build_outputs()
    if args.verify:
        return verify()
    if args.status:
        return status()
    ap.print_help()
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
