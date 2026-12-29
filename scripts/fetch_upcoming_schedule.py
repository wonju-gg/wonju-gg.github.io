#!/usr/bin/env python3
"""WONJU.GG 2027 경기일정·결과 수집 — 게임원 경기일정 게시판(북원 1032 · 영서 1038) + 공식 일정/결과 페이지.

매주 월요일 08:30 배치에서 실행하는 것을 전제로 한 가벼운 CLI다.

  python3 scripts/fetch_upcoming_schedule.py --check     # 로컬 JSON 스키마만 검사 (네트워크 0)
  python3 scripts/fetch_upcoming_schedule.py --dry-run   # 확인·파싱만, 파일은 쓰지 않음
  python3 scripts/fetch_upcoming_schedule.py             # 2027 일정·결과가 있으면 JSON 갱신, 없으면 유지

동작 원칙
  · 요청은 한 번에 하나씩, 게시판/글/박스스코어 사이 1.2초 간격으로 천천히 보낸다 (동시 요청 금지).
  · 1차: 리그 공식 '일정과결과 > 전체보기' 페이지
    (/league/schedule/content/all?lig_idx=146&season=YYYY) — 비로그인으로 열린다.
    예정/종료/몰수/취소 상태 · 홈·원정 점수 · club_id(게임원 club_idx)를 파싱한다.
    · 공식 페이지 team1(좌측) = 원정(초공·3루) · team2(우측) = 홈(말공·1루)  [2026 실측 확정]
    · 컵대회/친선/교류/시범 키워드 행은 제외 · 태장 2~4구장 외 행은 제외.
  · 2차(보완): 북원(1032) · 영서(1038) 경기일정 게시판 글/표 — 공식 페이지에 없는
    **미등재 미래 일정만** 보완 병합한다 (공식 일정 페이지를 우선).
  · 종료 경기는 박스스코어(BOX SCORE)를 받아 수훈 타자(자체 산정)·승리 투수를
    계산해 카드용 필드(mvp_batter · winning_pitcher · highlights)로 붙인다.
    기존 파일의 동일 종료 경기(id·status·양 팀 점수 동일)는 이월(reuse_cached_enrichment)하고,
    아직 보강되지 않은 종료 경기는 최신 날짜 역순으로 최대 --max-boxscores 건 수집한다.
  · 변경이 없으면(기존 games 와 완전히 동일) updatedAt 도 건드리지 않고 noop(exit 0).
  · 게시판이 비로그인 손님에게 열려 있지 않으면(권한안내) 아무것도 바꾸지 않고 안내만 출력한다.
  · 시즌 정규 일정 글/표가 없으면 기존 public/data/games/schedule_upcoming.json 을 그대로 둔다 (깨짐 0).
  · 구장은 현재 운영 중인 태장 2~4구장만 허용한다 (태장 1구장·우산구장 등 다른 구장 행은 파싱 단계에서 버린다).
  · **2027 시즌(기본값) 외의 연도는 절대 파일을 쓰지 않는다** — 2026 결과를 2027 일정 파일에 쓰지 않기 위한 가드.
    (다른 연도 확인은 --dry-run 으로만)

종료 코드
  0  성공 (갱신 또는 변경 없음)
  1  로컬 파일 검증 실패 / 잘못된 인자
  2  네트워크·HTTP 오류 (기존 파일 유지)
  3  게시판·일정 페이지 모두 읽지 못함(로그인 필요 등) — 기존 파일 유지
  4  Fail-Closed 가드 — 기존에 유효 경기가 있었는데 갑자기 0건(비정상 빈 응답 의심) · 기존 파일 유지
"""

from __future__ import annotations

import argparse
import copy
import json
import re
import ssl
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import game_mvp  # noqa: E402  (같은 scripts/ — 수훈 타자 · 승리 투수 순수 함수)

try:
    from bs4 import BeautifulSoup
except ImportError:  # pragma: no cover
    print("beautifulsoup4 패키지가 필요합니다: pip install beautifulsoup4", file=sys.stderr)
    raise SystemExit(1)

ROOT = Path(__file__).resolve().parents[1]
OUT_PATH = ROOT / "public" / "data" / "games" / "schedule_upcoming.json"

BASE = "https://www.gameone.kr"
LIG_IDX = 146
DEFAULT_SEASON = 2027
SOURCE_URL = f"{BASE}/league/?lig_idx={LIG_IDX}"
LIST_URL = BASE + "/league/board/list?lig_idx={lig_idx}&board_idx={board_idx}"
VIEW_URL = BASE + "/league/board/view?lig_idx={lig_idx}&board_idx={board_idx}&post_idx={post_idx}"
#: 공개 일정 페이지(비로그인 OK) — '일정과결과 > 전체보기' 내용 프레임 (page 당 30경기)
SCHEDULE_PAGE_URL = BASE + "/league/schedule/content/all?lig_idx={lig_idx}&season={season}&month=all&year={season}&page={page}"
#: 공개 박스스코어(비로그인 OK) — 종료 경기의 수훈 타자·승리 투수 산정용
BOXSCORE_URL = BASE + "/league/schedule/content/boxscore?lig_idx={lig_idx}&game_idx={game_idx}&group_code=0&outside="

#: (리그 코드, 게시판 번호) — 북원 경기일정 1032 · 영서 경기일정 1038
BOARDS: tuple[tuple[str, int], ...] = (("bukwon", 1032), ("yeongseo", 1038))
LEAGUE_DEFAULT_DAY = {"bukwon": "일", "yeongseo": "토"}
STADIUMS = ("태장2구장", "태장3구장", "태장4구장")
STATUSES = ("scheduled", "completed", "forfeit", "cancelled")
#: 이전 버전 파일(또는 옛 파서 출력)과의 하위 호환 — 읽을 때만 새 값으로 정규화
LEGACY_STATUS_ALIASES = {"canceled": "cancelled", "done": "completed"}

KST = timezone(timedelta(hours=9))
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
REQUEST_DELAY_SEC = 1.2

EXIT_OK = 0
EXIT_CHECK_FAILED = 1
EXIT_NETWORK = 2
EXIT_LOGIN_REQUIRED = 3
EXIT_PARSE = 4

#: HTTP 200 이어도 정상 페이지가 아닌 응답(오류 페이지·로그인 벽)을 찾는 마커
ERROR_HTML_MARKERS = (
    "500 internal server error",
    "502 bad gateway",
    "503 service unavailable",
    "504 gateway",
    "404 not found",
    "bbs-auth-box",
    "손님(비로그인)",
)

WEEKDAYS_KO = ("월", "화", "수", "목", "금", "토", "일")

DATE_RE = re.compile(r"(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?")
MD_RE = re.compile(r"(?<!\d)(\d{1,2})\s*월\s*(\d{1,2})\s*일")
TIME_RE = re.compile(r"(?<!\d)(\d{1,2})\s*(?:[:]|시(?!즌))\s*(\d{2})?(?!\d)")
STADIUM_RE = re.compile(r"태장\s*([2-4])\s*(?:야구장\s*)?구장")
#: 공식 일정 페이지에서 제외하는 대회 키워드 (정규리그만 수집 · core/loader.CUP_KEYWORDS 동기화)
EXCLUDED_EVENT_KEYWORDS = ("컵대회", "시장기", "협회장기", "연합회장기", "친선", "교류", "시범")


class NetworkError(RuntimeError):
    pass


# ── HTTP ────────────────────────────────────────────────────────────────────


def make_ssl_context() -> ssl.SSLContext:
    """gameone.kr (구형 OpenSSL) 대응 — 기본 보안등급에서 TLS 핸드셰이크가 막히는 경우를 푼다."""
    ctx = ssl.create_default_context()
    try:
        ctx.set_ciphers("DEFAULT@SECLEVEL=1")
    except ssl.SSLError:
        pass
    return ctx


def fetch_html(url: str, timeout: float) -> str:
    req = Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
            "Referer": SOURCE_URL,
        },
    )
    try:
        with urlopen(req, context=make_ssl_context(), timeout=timeout) as res:
            raw = res.read()
        for enc in ("utf-8-sig", "cp949", "euc-kr"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", errors="replace")
    except HTTPError as exc:
        raise NetworkError(f"HTTP {exc.code} · {url}") from exc
    except URLError as exc:
        raise NetworkError(f"연결 실패({exc.reason}) · {url}") from exc
    except TimeoutError as exc:
        raise NetworkError(f"시간 초과 · {url}") from exc
    except OSError as exc:
        # ssl.SSLError · ConnectionResetError 등 (URLError/TimeoutError 는 위에서 이미 처리)
        raise NetworkError(f"연결 오류({type(exc).__name__}: {exc}) · {url}") from exc


# ── 검증 ────────────────────────────────────────────────────────────────────


def _is_int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _validate_mvp_batter(mvp: Any, where: str, errors: list[str]) -> None:
    if not isinstance(mvp, dict):
        errors.append(f"{where} mvp_batter 는 객체 또는 null 이어야 합니다")
        return
    if not isinstance(mvp.get("name"), str) or not mvp["name"].strip():
        errors.append(f"{where} mvp_batter.name 이 비어 있습니다")
    if not isinstance(mvp.get("summary"), str) or not mvp["summary"].strip():
        errors.append(f"{where} mvp_batter.summary 가 비어 있습니다")
    if "back_number" in mvp and mvp["back_number"] is not None and not isinstance(mvp["back_number"], str):
        errors.append(f"{where} mvp_batter.back_number 는 문자열이어야 합니다")
    if "score" in mvp and mvp["score"] is not None and (isinstance(mvp["score"], bool) or not isinstance(mvp["score"], (int, float))):
        errors.append(f"{where} mvp_batter.score 는 숫자여야 합니다")
    _validate_highlight_list(mvp.get("highlights"), f"{where} mvp_batter.highlights", errors, optional=True)


def _validate_highlight_list(value: Any, where: str, errors: list[str], optional: bool = False) -> None:
    if value is None:
        if not optional:
            errors.append(f"{where} 가 없습니다")
        return
    if not isinstance(value, list) or not all(isinstance(x, str) and x.strip() for x in value):
        errors.append(f"{where} 는 비어 있지 않은 문자열 배열이어야 합니다")


def _validate_winning_pitcher(p: Any, where: str, errors: list[str]) -> None:
    if not isinstance(p, dict):
        errors.append(f"{where} winning_pitcher 는 객체 또는 null 이어야 합니다")
        return
    for key in ("name", "summary"):
        if not isinstance(p.get(key), str) or not p[key].strip():
            errors.append(f"{where} winning_pitcher.{key} 가 비어 있습니다")


def validate_payload(data: Any, season: int = DEFAULT_SEASON) -> list[str]:
    """schedule_upcoming.json 규칙 — scripts/check_data_integrity.py 와 같은 기준."""
    errors: list[str] = []
    if not isinstance(data, dict):
        return ["최상위가 객체가 아닙니다"]
    if data.get("season") != season:
        errors.append(f"season 이 {season} 이 아닙니다: {data.get('season')!r}")
    if "updatedAt" not in data:
        errors.append("updatedAt 키가 없습니다")
    elif data.get("updatedAt") is not None and not isinstance(data.get("updatedAt"), str):
        errors.append("updatedAt 은 null 또는 ISO 문자열이어야 합니다")
    if not isinstance(data.get("sourceUrl"), str) or "gameone.kr" not in str(data.get("sourceUrl")):
        errors.append("sourceUrl 이 게임원 주소가 아닙니다")
    games = data.get("games")
    if not isinstance(games, list):
        errors.append("games 가 배열이 아닙니다")
        return errors
    if "우산" in json.dumps(data, ensure_ascii=False):
        errors.append("'우산' 구장 관련 내용이 포함되어 있습니다")
    seen: set[str] = set()
    prev_key: tuple[str, str] | None = None
    for idx, g in enumerate(games):
        if not isinstance(g, dict):
            errors.append(f"games[{idx}] 객체가 아닙니다")
            continue
        where = f"games[{idx}]"
        gid = g.get("id")
        if not isinstance(gid, str) or not gid:
            errors.append(f"{where} id 없음")
        elif gid in seen:
            errors.append(f"{where} id 중복: {gid}")
        else:
            seen.add(gid)
        if g.get("league") not in ("bukwon", "yeongseo"):
            errors.append(f"{where} league 오류: {g.get('league')!r}")
        date_str = g.get("date")
        if not isinstance(date_str, str) or not re.match(rf"^{season}-\d{{2}}-\d{{2}}$", date_str):
            errors.append(f"{where} date 오류: {date_str!r}")
        if g.get("dayLabel") not in ("토", "일"):
            errors.append(f"{where} dayLabel 오류: {g.get('dayLabel')!r}")
        time_str = g.get("time")
        if not isinstance(time_str, str) or not re.match(r"^\d{2}:\d{2}$", time_str):
            errors.append(f"{where} time 오류: {time_str!r}")
        if g.get("stadium") not in STADIUMS:
            errors.append(f"{where} stadium 오류: {g.get('stadium')!r}")
        for key in ("home", "away"):
            if not isinstance(g.get(key), str) or not str(g.get(key)).strip():
                errors.append(f"{where} {key} 비어 있음")
        raw_status = g.get("status")
        status = LEGACY_STATUS_ALIASES.get(raw_status, raw_status) if isinstance(raw_status, str) else raw_status
        if status not in STATUSES:
            errors.append(f"{where} status 오류: {g.get('status')!r}")
        if "note" in g and g["note"] is not None and not isinstance(g.get("note"), str):
            errors.append(f"{where} note 는 문자열이어야 합니다")
        if "highlights" in g:
            _validate_highlight_list(g.get("highlights"), f"{where} highlights", errors, optional=True)
        for key in ("away_club_id", "home_club_id"):
            val = g.get(key)
            if val is not None and (not isinstance(val, str) or not val.strip().isdigit()):
                errors.append(f"{where} {key} 는 게임원 club_id 숫자 문자열이어야 합니다: {val!r}")
        for key in ("away_score", "home_score"):
            val = g.get(key)
            if val is not None and (not _is_int(val) or val < 0):
                errors.append(f"{where} {key} 는 0 이상의 정수여야 합니다: {val!r}")
        for key in ("away_record", "home_record"):
            val = g.get(key)
            if val is not None and (not isinstance(val, str) or not val.strip()):
                errors.append(f"{where} {key} 는 비어 있지 않은 문자열이어야 합니다")
        has_home_score = g.get("home_score") is not None
        has_away_score = g.get("away_score") is not None
        if status == "completed" and not (has_home_score and has_away_score):
            errors.append(f"{where} completed 경기는 home_score·away_score 가 모두 있어야 합니다")
        # forfeit(몰수)은 점수 미표기(None)를 허용한다 (게시판·공식 페이지에 점수 없이 '몰수'만 있는 경우)
        if status == "scheduled" and (has_home_score or has_away_score):
            errors.append(f"{where} scheduled 경기에 점수가 들어 있습니다")
        mvp = g.get("mvp_batter")
        pitcher = g.get("winning_pitcher")
        if mvp is not None and status not in ("completed",):
            errors.append(f"{where} {status} 경기에는 mvp_batter 를 넣을 수 없습니다")
        if pitcher is not None and status not in ("completed",):
            errors.append(f"{where} {status} 경기에는 winning_pitcher 를 넣을 수 없습니다")
        if mvp is not None:
            _validate_mvp_batter(mvp, where, errors)
        if pitcher is not None:
            _validate_winning_pitcher(pitcher, where, errors)
        if isinstance(date_str, str) and isinstance(time_str, str):
            key = (date_str, time_str)
            if prev_key is not None and key < prev_key:
                errors.append(f"games[{idx}] 날짜·시간 정렬이 어긋났습니다")
            prev_key = key
    return errors


def empty_payload(season: int = DEFAULT_SEASON) -> dict[str, Any]:
    return {"season": season, "updatedAt": None, "sourceUrl": SOURCE_URL, "games": []}


def looks_like_error_html(html: str) -> bool:
    """HTTP 200 으로 받았어도 비정상 HTML(빈 응답 · 오류 페이지 · 로그인 벽)이면 True."""
    if not isinstance(html, str):
        return True
    stripped = html.strip()
    if len(stripped) < 200:
        return True
    lowered = stripped.lower()
    if "<html" not in lowered and "<!doctype" not in lowered and "<body" not in lowered:
        return True
    return any(marker in lowered for marker in ERROR_HTML_MARKERS)


def fail_closed_decision(
    existing_count: int, fetched_count: int, *, parse_anomaly: bool
) -> tuple[int, str]:
    """Fail-Closed 가드 — 비정상 수집 결과면 기존 schedule_upcoming.json 을 덮어쓰지 않고 안전 중단.

    · 정상적인 비시즌 0건(existing 0 · fetched 0 · 이상 없음) → (EXIT_OK, '') 그대로 정상 처리
    · HTTP/파싱 오류(parse_anomaly)로 0건 → EXIT_NETWORK 경고
    · 기존에 유효 경기가 있었는데 갑자기 0건 → EXIT_PARSE 경고 (비정상 빈 응답 의심)
    · 페이지 수집 중 오류로 기존보다 경기가 줄었다면(부분 파싱) → EXIT_NETWORK 경고
    """
    if fetched_count == 0:
        if parse_anomaly:
            return (
                EXIT_NETWORK,
                f"[guard] 수집 오류(HTTP/파싱)로 0건 — 기존 파일 유지({existing_count}경기) · 안전 중단",
            )
        if existing_count > 0:
            return (
                EXIT_PARSE,
                f"[guard] 기존 {existing_count}경기 → 갑자기 0건(비정상 빈 응답 의심) — 기존 파일 유지 · 안전 중단",
            )
        return EXIT_OK, ""
    if parse_anomaly and fetched_count < existing_count:
        return (
            EXIT_NETWORK,
            f"[guard] 수집 오류로 {fetched_count}경기만 파싱(기존 {existing_count}경기) — 기존 파일 유지 · 안전 중단",
        )
    return EXIT_OK, ""


# ── 게시판 파싱 ─────────────────────────────────────────────────────────────


def is_login_wall(html: str) -> bool:
    """비로그인 손님에게 게시판 목록이 가려진 상태인지."""
    return "bbs-auth-box" in html or "손님(비로그인)" in html


def list_board_posts(html: str, board_idx: int) -> list[dict[str, Any]]:
    """목록 페이지에서 글 링크(post_idx)와 제목을 순서대로 추출한다."""
    soup = BeautifulSoup(html, "html.parser")
    posts: list[dict[str, Any]] = []
    seen: set[str] = set()
    for a in soup.find_all("a", href=True):
        href = str(a.get("href") or "")
        if "/league/board/view" not in href or f"board_idx={board_idx}" not in href:
            continue
        m = re.search(r"post_idx=(\d+)", href)
        if not m:
            continue
        pid = m.group(1)
        if pid in seen:
            continue
        title = re.sub(r"\s+", " ", a.get_text(" ", strip=True)).strip()
        seen.add(pid)
        posts.append({"post_idx": pid, "title": title})
    return posts


def pick_candidate_posts(posts: list[dict[str, Any]], season: int, max_posts: int) -> list[dict[str, Any]]:
    """제목에 연도(2027)·일정·대진이 들어간 글만 앞에서부터 고른다."""
    season_str = str(season)
    out: list[dict[str, Any]] = []
    for p in posts:
        title = p.get("title", "")
        if season_str in title or "일정" in title or "대진" in title:
            out.append(p)
        if len(out) >= max_posts:
            break
    return out


def _clean_cell(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("\xa0", " ")).strip()


def _parse_date_token(text: str, default_year: int) -> str | None:
    m = DATE_RE.search(text)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        try:
            return date(y, mo, d).isoformat()
        except ValueError:
            return None
    m = MD_RE.search(text)
    if m:
        mo, d = int(m.group(1)), int(m.group(2))
        try:
            return date(default_year, mo, d).isoformat()
        except ValueError:
            return None
    return None


def _parse_time_token(text: str) -> str | None:
    m = TIME_RE.search(text)
    if not m:
        return None
    hour = int(m.group(1))
    minute = int(m.group(2) or 0)
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        return None
    return f"{hour:02d}:{minute:02d}"


def _parse_stadium_token(text: str) -> str | None:
    m = STADIUM_RE.search(text)
    if not m:
        return None
    return f"태장{int(m.group(1))}구장"


def _day_label(date_iso: str, league: str) -> str:
    try:
        wd = date.fromisoformat(date_iso).weekday()  # 월=0 … 일=6
    except ValueError:
        return LEAGUE_DEFAULT_DAY[league]
    if wd == 5:
        return "토"
    if wd == 6:
        return "일"
    return LEAGUE_DEFAULT_DAY[league]


HEADER_WORDS = {
    "팀명", "팀", "대진", "시간", "구장", "경기장", "날짜", "일자", "비고",
    "홈", "원정", "홈팀", "원정팀", "경기", "번호", "순번", "결과", "요일",
}


def _team_tokens(cells: list[str]) -> list[str]:
    teams: list[str] = []
    for cell in cells:
        t = _clean_cell(cell)
        if not t or t in HEADER_WORDS:
            continue
        if DATE_RE.search(t) or MD_RE.search(t) or STADIUM_RE.search(t) or TIME_RE.search(t):
            continue
        t = re.sub(r"^(vs|V\.?S\.?|대)\s*", "", t, flags=re.I)
        t = re.sub(r"\s*(vs|V\.?S\.?)$", "", t, flags=re.I)
        t = re.sub(r"\s+\d+\s*$", "", t)  # 뒤에 붙은 점수 제거
        t = t.strip(" -·:_")
        if not t or t in HEADER_WORDS or len(t) < 2:
            continue
        teams.append(t)
    return teams


def parse_schedule_table(html: str, board_idx: int, league: str, post_idx: str, season: int) -> list[dict[str, Any]]:
    """글 본문의 표에서 [날짜 · 시간 · 구장 · 홈/원정] 행을 뽑는다."""
    soup = BeautifulSoup(html, "html.parser")
    games: list[dict[str, Any]] = []
    current_date: str | None = None
    seq = 0
    for tr in soup.find_all("tr"):
        cells = [_clean_cell(td.get_text(" ", strip=True)) for td in tr.find_all(["td", "th"])]
        if not cells:
            continue
        row_text = " ".join(cells)
        if row_text in HEADER_WORDS or all(c in HEADER_WORDS or not c for c in cells):
            continue
        row_date = _parse_date_token(row_text, season)
        if row_date:
            current_date = row_date
        date_iso = row_date or current_date
        time_str = _parse_time_token(row_text)
        stadium = _parse_stadium_token(row_text)
        if not date_iso or not time_str or not stadium:
            continue
        if not date_iso.startswith(f"{season}-"):
            continue
        if cell_has_other_stadium(row_text):
            continue  # 태장 2~4구장 외 구장 행은 버린다
        teams = _team_tokens(cells)
        if len(teams) < 2:
            continue
        home, away = teams[0], teams[1]
        if home == away:
            continue
        seq += 1
        status = "scheduled"
        note = None
        if "취소" in row_text or "우천" in row_text:
            status = "cancelled"
            note = "우천 취소" if "우천" in row_text else "취소"
        elif "몰수" in row_text:
            status = "forfeit"
            note = "몰수"
        elif "종료" in row_text or "완료" in row_text:
            # 게시판의 '종료' 행은 점수 열이 없어 completed 스키마(점수 필수)를 만족하지 못한다.
            # 결과는 공식 일정 페이지가 담당하므로 게시판에서는 건너뛴다 (전체 갱신 차단 방지).
            continue
        game: dict[str, Any] = {
            "id": f"gameone-{post_idx}-{seq:02d}",
            "league": league,
            "date": date_iso,
            "dayLabel": _day_label(date_iso, league),
            "time": time_str,
            "stadium": stadium,
            "home": home,
            "away": away,
            "status": status,
        }
        if note:
            game["note"] = note
        games.append(game)
    return games


def cell_has_other_stadium(row_text: str) -> bool:
    """'우산' 등 태장 2~4구장이 아닌 구장 이름이 있으면 True."""
    if "우산" in row_text:
        return True
    for name in re.findall(r"[가-힣]{1,4}\s*\d?\s*구장", row_text):
        if "태장" not in name and "야구장" not in name:
            return True
    return False


def parse_schedule_lines(html: str, board_idx: int, league: str, post_idx: str, season: int) -> list[dict[str, Any]]:
    """표가 아닌 줄글 일정(예: '3월 14일(일) 09:00 태장3구장 WOLVES vs 명성')용 보조 파서."""
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style"]):
        tag.decompose()
    root = soup.select_one(".bbs-view-con, .board-view-con, #board_view, .bbs-view") or soup.body or soup
    text = root.get_text("\n", strip=True)
    games: list[dict[str, Any]] = []
    seq = 0
    for raw_line in text.splitlines():
        line = _clean_cell(raw_line)
        if not line or len(line) > 200:
            continue
        date_iso = _parse_date_token(line, season)
        time_str = _parse_time_token(line)
        stadium = _parse_stadium_token(line)
        if not date_iso or not time_str or not stadium:
            continue
        if not date_iso.startswith(f"{season}-") or cell_has_other_stadium(line):
            continue
        rest = DATE_RE.sub(" ", line)
        rest = MD_RE.sub(" ", rest)
        rest = STADIUM_RE.sub(" ", rest)
        rest = TIME_RE.sub(" ", rest)
        rest = re.sub(r"\([월화수목금토일]\)", " ", rest)
        parts = [p.strip(" -·:_") for p in re.split(r"\bvs\b|\bV\.?S\.?\b|:|vs", rest, flags=re.I)]
        parts = [p for p in parts if p and p not in HEADER_WORDS and not p.isdigit()]
        if len(parts) < 2:
            continue
        seq += 1
        line_status = "scheduled"
        line_note = None
        if "취소" in line or "우천" in line:
            line_status = "cancelled"
            line_note = "우천 취소" if "우천" in line else "취소"
        elif "몰수" in line:
            line_status = "forfeit"
            line_note = "몰수"
        elif "종료" in line:
            # 점수 없는 게시판 '종료' 줄은 completed 스키마를 만족하지 못하므로 건너뛴다.
            continue
        game: dict[str, Any] = {
            "id": f"gameone-{post_idx}-{seq:02d}",
            "league": league,
            "date": date_iso,
            "dayLabel": _day_label(date_iso, league),
            "time": time_str,
            "stadium": stadium,
            "home": parts[0][:40],
            "away": parts[1][:40],
            "status": line_status,
        }
        if line_note:
            game["note"] = line_note
        games.append(game)
    return games


def parse_schedule_post(html: str, board_idx: int, league: str, post_idx: str, season: int) -> list[dict[str, Any]]:
    games = parse_schedule_table(html, board_idx, league, post_idx, season)
    if not games:
        games = parse_schedule_lines(html, board_idx, league, post_idx, season)
    return games


def _parse_team_block(block: Any) -> dict[str, Any]:
    """공식 일정 페이지 경기 열의 team1/team2 블록 → 이름 · 점수 · club_id."""
    name_el = block.select_one(".team_name")
    name = _clean_cell(name_el.get_text(" ", strip=True)) if name_el else ""
    score_el = block.select_one(".score")
    score_txt = _clean_cell(score_el.get_text(" ", strip=True)) if score_el else ""
    score = int(score_txt) if re.fullmatch(r"\d{1,3}", score_txt) else None
    club_id = None
    for a in block.find_all("a", href=True):
        m = re.search(r"club_idx=(\d+)", str(a.get("href") or ""))
        if m:
            club_id = m.group(1)
            break
    exp_el = block.select_one(".exp_win")
    exp_txt = _clean_cell(exp_el.get_text(" ", strip=True)) if exp_el else ""
    is_exp = bool(exp_el) or "exp" in (block.get("class") or [])
    return {"name": name, "score": score, "club_id": club_id, "exp_win": exp_txt, "is_exp": is_exp}


def parse_schedule_page(html: str, season: int) -> list[dict[str, Any]]:
    """공식 일정과결과 페이지(table.game_table)의 경기 행을 뽑는다. 비로그인 공개 페이지.

    예정(scheduled) · 종료(completed) · 몰수(forfeit) · 취소(cancelled) 상태와
    홈·원정 점수 · club_id(게임원 club_idx) · 박스스코어 game_idx 를 함께 파싱한다.
    game_idx 는 내부 키 `_game_idx` 로만 담고 최종 출력 전에 제거한다.

    [실측 확정 2026-12-29] 공식 일정 페이지의 team1(좌측) = **원정(초공·3루)**,
    team2(우측) = **홈(말공·1루)** 이다 — 박스스코어 `dl.team.left`(초공) · `dl.team.right`(말공)
    및 `data/out/games/games_2026.json` 의 home/away 와 2026시즌 49경기 전부 1:1 교차 검증
    (예: game_idx 1702754 MSC 의대 13 : 14 머스틴스 — team1 MSC 의대 = away, team2 머스틴스 = home).
    `div.game.team1/team2` 클래스는 승리팀 표시용(이긴 팀에 team1 또는 team2)일 뿐 위치와 무관하다.
    """
    soup = BeautifulSoup(html, "html.parser")
    table = soup.select_one("table.game_table")
    if table is None:
        return []
    games: list[dict[str, Any]] = []
    seq = 0
    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 5:
            continue
        row_text = _clean_cell(tr.get_text(" ", strip=True))
        if "우산" in row_text:
            continue
        # 컵대회·친선·교류·시범 경기는 정규리그가 아니므로 선적용 필터
        if any(kw in row_text for kw in EXCLUDED_EVENT_KEYWORDS):
            continue
        date_cell = _clean_cell(tds[0].get_text(" ", strip=True))
        date_iso = _parse_date_token(date_cell, season)
        time_str = _parse_time_token(date_cell)
        if not date_iso or not time_str or not date_iso.startswith(f"{season}-"):
            continue
        league_text = _clean_cell(tds[1].get_text(" ", strip=True))
        if "북원" in league_text:
            league = "bukwon"
        elif "영서" in league_text:
            league = "yeongseo"
        else:
            continue
        stadium = _parse_stadium_token(_clean_cell(tds[2].get_text(" ", strip=True)))
        if not stadium:
            continue  # 태장 2~4구장이 아닌 행은 버린다

        game_cell = tds[4]
        game_div = game_cell.select_one("div.game") or game_cell
        blocks = game_div.find_all("div", recursive=False)
        team_blocks = [b for b in blocks if "team1" in (b.get("class") or []) or "team2" in (b.get("class") or [])]
        # `div.game.team1` 처럼 wrapper 자체가 team1 클래스를 가질 때도 있어 직접 자식을 우선한다.
        team_blocks = [b for b in team_blocks if "game" not in (b.get("class") or [])]
        parsed = [_parse_team_block(b) for b in team_blocks]
        if len(parsed) < 2:
            # 폴백: .team_name 스팬에서 순서대로
            names = [_clean_cell(sp.get_text(" ", strip=True)) for sp in game_cell.select(".team_name")]
            names = [t for t in names if t]
            if len(names) < 2:
                continue
            parsed = [{"name": names[0], "score": None, "club_id": None, "exp_win": "", "is_exp": False}, {"name": names[1], "score": None, "club_id": None, "exp_win": "", "is_exp": False}]
        # team1(좌측) = 원정(3루·초공) · team2(우측) = 홈(1루·말공) — 2026 실측 교차검증 완료
        away_tb, home_tb = parsed[0], parsed[1]
        home, away = home_tb["name"], away_tb["name"]
        if not home or not away or home == away:
            continue

        has_score = bool(game_cell.select(".score")) or "BOX SCORE" in row_text.upper()
        has_boxscore = bool(tds[5].select("a.boxscore, a[href*='boxscore']")) if len(tds) > 5 else False
        note: str | None = None
        if "취소" in row_text or "우천" in row_text:
            status = "cancelled"
            note = "우천 취소" if "우천" in row_text else "취소"
        elif "몰수" in row_text or home_tb["exp_win"] or away_tb["exp_win"] or home_tb["is_exp"] or away_tb["is_exp"]:
            status = "forfeit"
            exp_txt = home_tb["exp_win"] or away_tb["exp_win"] or "몰수"
            note = "몰수승" if ("승" in exp_txt or (home_tb["is_exp"] or away_tb["is_exp"])) else "몰수"
        elif has_score and home_tb["score"] is not None and away_tb["score"] is not None and (has_boxscore or "BOX SCORE" in row_text.upper()):
            status = "completed"
            if "콜드" in row_text:
                note = "콜드게임"
        else:
            status = "scheduled"

        seq += 1
        m = re.search(r"game_idx=(\d+)", str(tds[5])) if len(tds) > 5 else None
        gid = f"gameone-schedule-{m.group(1)}" if m else f"gameone-schedule-{date_iso}-{seq:02d}"
        game: dict[str, Any] = {
            "id": gid,
            "league": league,
            "date": date_iso,
            "dayLabel": _day_label(date_iso, league),
            "time": time_str,
            "stadium": stadium,
            "home": home,
            "away": away,
            "status": status,
        }
        if home_tb["club_id"]:
            game["home_club_id"] = home_tb["club_id"]
        if away_tb["club_id"]:
            game["away_club_id"] = away_tb["club_id"]
        if status in ("completed", "forfeit") and home_tb["score"] is not None and away_tb["score"] is not None:
            game["home_score"] = int(home_tb["score"])
            game["away_score"] = int(away_tb["score"])
        if note:
            game["note"] = note
        if m:
            game["_game_idx"] = m.group(1)
        games.append(game)
    return games


def _norm_team_name(name: str) -> str:
    return re.sub(r"[\s\-_.·()/]+", "", str(name or "")).lower()


def parse_boxscore_result(
    html: str,
    *,
    home_name: str,
    away_name: str,
    home_score: int | None,
    away_score: int | None,
    forfeit: bool = False,
) -> dict[str, Any]:
    """박스스코어 HTML → 수훈 타자 · 승리 투수 (완패 시 {}).

    기존 `parse_boxscore_html.py` 의 표 파서를 그대로 재사용해 PA 분류(그라운드 홈런 ITPHR 구분 등)를
    저장소 기준과 똑같이 맞춘다. boxscore 좌측(`dl.team.left`) = 초공·원정(3루),
    우측(`dl.team.right`) = 말공·홈(1루) 이며, 공식 일정 페이지의 team1(첫 번째 팀)=원정과 같다.
    (2026 실측: game_idx 1702754 left=MSC 의대(패·초공·away) / right=머스틴스(승·5회말 생략·home))
    """
    if forfeit:
        return {}
    try:
        from parse_boxscore_html import parse_batting_table, parse_pitching_table
    except Exception as exc:  # noqa: BLE001
        print(f"[warn] 박스스코어 파서를 불러오지 못했습니다: {exc}", file=sys.stderr)
        return {}
    soup = BeautifulSoup(html, "html.parser")
    bat_tables = [t for t in soup.select("table.record_table") if "inc_round" in (t.get("class") or [])]
    pit_tables = [t for t in soup.select("table.record_table") if "inc_round" not in (t.get("class") or [])]
    if len(bat_tables) < 2 or len(pit_tables) < 2:
        return {}
    bat_away, _ = parse_batting_table(bat_tables[0], "away")
    bat_home, _ = parse_batting_table(bat_tables[1], "home")
    pit_away = parse_pitching_table(pit_tables[0], "away")
    pit_home = parse_pitching_table(pit_tables[1], "home")

    left_dt = soup.select_one("dl.team.left dt")
    left_name = _clean_cell(left_dt.get_text(" ", strip=True)) if left_dt else ""
    # 기본: 박스스코어 좌측 = 초공 = 원정(3루). 이름으로 확인되면 그에 맞춰 뒤집는다.
    left_is_home = False
    if left_name:
        n_left = _norm_team_name(left_name)
        n_home = _norm_team_name(home_name)
        n_away = _norm_team_name(away_name)
        if n_home != n_away:
            if n_left == n_home:
                left_is_home = True
            elif n_left == n_away:
                left_is_home = False
            else:
                left_is_home = False  # 이름 불일치 시에도 기본(좌측=원정) 유지

    side_home = "away" if left_is_home else "home"  # parse_boxscore_html 의 side 라벨(좌측=away)
    side_away = "home" if left_is_home else "away"
    batters_by_side = {"away": bat_away, "home": bat_home}
    pitchers_by_side = {"away": pit_away, "home": pit_home}

    if home_score is None or away_score is None:
        lscore = soup.select_one("dl.team.left dd.score")
        rscore = soup.select_one("dl.team.right dd.score")
        lv = to_int_safe(lscore.get_text(strip=True) if lscore else None)
        rv = to_int_safe(rscore.get_text(strip=True) if rscore else None)
        if lv is not None and rv is not None:
            home_score, away_score = (lv, rv) if left_is_home else (rv, lv)
    if home_score is None or away_score is None:
        return {}

    if home_score > away_score:
        winner_sides = [side_home]
    elif away_score > home_score:
        winner_sides = [side_away]
    else:
        winner_sides = [side_home, side_away]
    batters = [row for s in winner_sides for row in batters_by_side[s]]
    pitchers = [row for s in winner_sides for row in pitchers_by_side[s]]
    return game_mvp.build_game_result(batters, pitchers, forfeit=forfeit)


def to_int_safe(text: Any) -> int | None:
    m = re.search(r"\d+", str(text or ""))
    return int(m.group(0)) if m else None


def reuse_cached_enrichment(games: list[dict[str, Any]], existing_games: Any) -> int:
    """기존 schedule_upcoming.json 의 동일 종료 경기에서 수훈타자·승리투수·하이라이트를 이월한다.

    키 = (id, status, home_score, away_score) 가 모두 같은 completed 경기만.
    이월된 경기는 박스스코어 재수집 대상에서 빠진다 (--max-boxscores 를 새 경기에 쓴다).
    """
    if not isinstance(existing_games, list):
        return 0
    cache: dict[tuple[Any, Any, Any, Any], dict[str, Any]] = {}
    for g in existing_games:
        if not isinstance(g, dict) or g.get("status") != "completed":
            continue
        key = (g.get("id"), g.get("status"), g.get("home_score"), g.get("away_score"))
        cache[key] = g
    reused = 0
    for g in games:
        if g.get("status") != "completed":
            continue
        key = (g.get("id"), g.get("status"), g.get("home_score"), g.get("away_score"))
        src = cache.get(key)
        if not src:
            continue
        carried = False
        for field in ("mvp_batter", "winning_pitcher", "highlights"):
            if field in g or src.get(field) is None:
                continue
            g[field] = copy.deepcopy(src[field])
            carried = True
        if carried:
            reused += 1
    return reused


def enrich_completed_games(games: list[dict[str, Any]], args: argparse.Namespace) -> None:
    """종료 경기에 박스스코어를 받아 수훈 타자 · 승리 투수를 붙인다.

    아직 보강되지 않은 종료 경기를 **최신 날짜 역순**으로 최대 --max-boxscores 건 수집한다.
    """
    if args.max_boxscores <= 0:
        return
    done = [g for g in games if g.get("status") == "completed" and g.get("_game_idx")]
    if not done:
        return
    done.sort(key=lambda g: (str(g.get("date") or ""), str(g.get("time") or ""), str(g.get("id") or "")), reverse=True)
    fetched = 0
    for g in done:
        if fetched >= args.max_boxscores:
            break
        if g.get("mvp_batter") or g.get("winning_pitcher"):
            continue
        time.sleep(REQUEST_DELAY_SEC)
        url = BOXSCORE_URL.format(lig_idx=LIG_IDX, game_idx=g["_game_idx"])
        try:
            html = fetch_html(url, args.timeout)
        except NetworkError as exc:
            print(f"[network] 박스스코어 {g['_game_idx']} 실패: {exc}", file=sys.stderr)
            continue
        fetched += 1
        result = parse_boxscore_result(
            html,
            home_name=g.get("home", ""),
            away_name=g.get("away", ""),
            home_score=g.get("home_score"),
            away_score=g.get("away_score"),
            forfeit=False,
        )
        if result:
            g.update(result)
        tags = []
        if g.get("mvp_batter"):
            tags.append(f"수훈 {g['mvp_batter']['name']} ({g['mvp_batter'].get('score')})")
        if g.get("winning_pitcher"):
            tags.append(f"승리 {g['winning_pitcher']['name']}")
        print(f"[boxscore] {g['_game_idx']} {g.get('home')} {g.get('home_score')}:{g.get('away_score')} {g.get('away')} → {', '.join(tags) or '수훈 없음'}")


CLUBS_PATH = ROOT / "public" / "data" / "games" / "clubs.json"


def enrich_club_ids_from_clubs(games: list[dict[str, Any]], clubs_path: Path = CLUBS_PATH) -> int:
    """게시판 보완 경기처럼 home_club_id/away_club_id 가 비어 있으면 clubs.json 의 유일 팀명으로 보강한다."""
    if not games or not clubs_path.exists():
        return 0
    try:
        clubs = json.loads(clubs_path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return 0
    if not isinstance(clubs, dict):
        return 0

    name_to_ids: dict[str, set[str]] = {}
    for cid_key, info in clubs.items():
        if not isinstance(info, dict):
            continue
        cid = str(info.get("club_id") or cid_key).strip()
        if not cid:
            continue
        names = [info.get("latest_name"), *(info.get("names_seen") or [])]
        for nm in names:
            k = _norm_team_name(str(nm or ""))
            if k:
                name_to_ids.setdefault(k, set()).add(cid)
    unique_map = {k: next(iter(ids)) for k, ids in name_to_ids.items() if len(ids) == 1}

    filled = 0
    for g in games:
        for side in ("home", "away"):
            id_key = f"{side}_club_id"
            if g.get(id_key):
                continue
            k = _norm_team_name(str(g.get(side) or ""))
            cid = unique_map.get(k)
            if cid:
                g[id_key] = cid
                filled += 1
    return filled


def merge_board_supplement(
    official_games: list[dict[str, Any]], board_games: list[dict[str, Any]], today_iso: str
) -> tuple[list[dict[str, Any]], int]:
    """공식 일정 페이지를 우선하고, 게시판은 '공식에 미등재된 미래 일정'만 보완 병합한다."""

    def slot(g: dict[str, Any]) -> tuple[Any, Any, Any]:
        return (g.get("date"), g.get("time"), g.get("stadium"))

    official_slots = {slot(g) for g in official_games}
    official_pairs: set[tuple[Any, str, str]] = set()
    for g in official_games:
        h, a = _norm_team_name(g.get("home")), _norm_team_name(g.get("away"))
        official_pairs.add((g.get("date"), h, a))
        official_pairs.add((g.get("date"), a, h))

    merged = list(official_games)
    added = 0
    for g in board_games:
        if g.get("league") not in ("bukwon", "yeongseo"):
            continue
        if g.get("status") not in ("scheduled", "cancelled"):
            continue  # 게시판 보완은 미래 일정만 (결과·몰수는 공식 페이지 담당)
        d = g.get("date")
        if not isinstance(d, str) or d < today_iso:
            continue  # 지난 일정은 보완하지 않는다
        h, a = _norm_team_name(g.get("home")), _norm_team_name(g.get("away"))
        if (d, h, a) in official_pairs:
            continue
        if slot(g) in official_slots:
            continue
        merged.append(g)
        added += 1
    return merged, added


def strip_internal_fields(games: list[dict[str, Any]]) -> list[dict[str, Any]]:
    for g in games:
        g.pop("_game_idx", None)
    return games


def sort_and_dedupe(games: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[tuple[str, str, str, str, str]] = set()
    out: list[dict[str, Any]] = []
    for g in sorted(games, key=lambda x: (x["date"], x["time"], x["stadium"], x["id"])):
        key = (g["date"], g["time"], g["stadium"], g["home"], g["away"])
        if key in seen:
            continue
        seen.add(key)
        out.append(g)
    return out


# ── CLI ─────────────────────────────────────────────────────────────────────


def cmd_check(path: Path, season: int) -> int:
    if not path.exists():
        print(f"[check] 파일이 없습니다: {path}", file=sys.stderr)
        return EXIT_CHECK_FAILED
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        print(f"[check] JSON 파싱 실패: {exc}", file=sys.stderr)
        return EXIT_CHECK_FAILED
    errors = validate_payload(data, season)
    if errors:
        print(f"[check] 실패 ({len(errors)}건)", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return EXIT_CHECK_FAILED
    games = data.get("games") or []
    state = f"{len(games)}경기" if games else "공지 대기(0경기)"
    print(f"[check] OK · {path.relative_to(ROOT)} · season={data.get('season')} · {state} · 구장=태장 2~4구장")
    return EXIT_OK


def run_fetch(args: argparse.Namespace, path: Path) -> int:
    existing: dict[str, Any] = empty_payload(args.season)
    if path.exists():
        try:
            existing = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:  # noqa: BLE001
            print(f"[warn] 기존 파일을 읽지 못해 빈 구조로 취급합니다: {exc}", file=sys.stderr)
            existing = empty_payload(args.season)
    existing_games = existing.get("games") if isinstance(existing, dict) else None
    existing_count = len(existing_games) if isinstance(existing_games, list) else 0

    board_status: dict[str, str] = {}
    all_board_games: list[dict[str, Any]] = []
    login_blocked = 0
    board_anomaly = False  # 게시판: HTTP 오류 · 깨진 HTML · 파서 예외
    page_anomaly = False  # 공식 일정 페이지: HTTP 오류 · 깨진 HTML · 파서 예외

    # 1차: 공식 일정과결과 페이지(비로그인 공개) — 항상 먼저 수집한다.
    #     게시판 1건이 있어도 공식 일정 페이지(영서 등)가 증발하지 않도록 배타 분기를 없앤다.
    page_ok = False
    page_games_all: list[dict[str, Any]] = []
    for page_no in range(1, max(1, args.max_pages) + 1):
        time.sleep(REQUEST_DELAY_SEC)
        page_url = SCHEDULE_PAGE_URL.format(lig_idx=LIG_IDX, season=args.season, page=page_no)
        try:
            page_html = fetch_html(page_url, args.timeout)
            page_ok = True
        except NetworkError as exc:
            print(f"[network] 공식 일정 페이지 p{page_no} 실패: {exc}", file=sys.stderr)
            page_anomaly = True
            break
        if looks_like_error_html(page_html):
            print(f"[parse] 공식 일정 페이지 p{page_no} 비정상 HTML(빈 응답·오류 페이지·로그인 벽) 의심", file=sys.stderr)
            page_anomaly = True
            break
        try:
            page_games = parse_schedule_page(page_html, args.season)
        except Exception as exc:  # noqa: BLE001
            print(f"[parse] 공식 일정 페이지 p{page_no} 파싱 예외: {exc}", file=sys.stderr)
            page_anomaly = True
            break
        page_games_all.extend(page_games)
        print(f"[page] 공식 일정 페이지 p{page_no} → {len(page_games)}경기")
        has_next = bool(re.search(rf"[?&]page={page_no + 1}\b", page_html))
        if not has_next:
            break
        # 필터(다른 구장·리그·컵대회 등) 후 이 페이지가 0경기여도 다음 페이지가 있으면 계속 탐색한다.
    board_status["schedule_page"] = f"games={len(page_games_all)}"

    # 2차: 게시판(북원 1032 · 영서 1038) — 공식 페이지에 미등재된 미래 일정만 보완.
    first_board = True
    for league, board_idx in BOARDS:
        if not first_board:
            time.sleep(REQUEST_DELAY_SEC)
        first_board = False
        list_url = LIST_URL.format(lig_idx=LIG_IDX, board_idx=board_idx)
        try:
            html = fetch_html(list_url, args.timeout)
        except NetworkError as exc:
            print(f"[network] {league}({board_idx}) 목록 실패: {exc}", file=sys.stderr)
            board_status[league] = "network_error"
            board_anomaly = True
            continue

        if is_login_wall(html):
            board_status[league] = "login_required"
            login_blocked += 1
            print(f"[login] {league}({board_idx}) 게시판은 비로그인 손님에게 열려 있지 않습니다 — 건너뜀")
            continue

        posts = list_board_posts(html, board_idx)
        candidates = pick_candidate_posts(posts, args.season, args.max_posts)
        board_status[league] = f"posts={len(posts)} candidates={len(candidates)}"
        print(f"[list] {league}({board_idx}) 글 {len(posts)}개 · 후보 {len(candidates)}개")
        for post in candidates:
            time.sleep(REQUEST_DELAY_SEC)
            view_url = VIEW_URL.format(lig_idx=LIG_IDX, board_idx=board_idx, post_idx=post["post_idx"])
            try:
                view_html = fetch_html(view_url, args.timeout)
            except NetworkError as exc:
                print(f"[network] {league} post {post['post_idx']} 실패: {exc}", file=sys.stderr)
                board_anomaly = True
                continue
            if is_login_wall(view_html):
                print(f"[login] {league} post {post['post_idx']} 본문도 로그인 필요 — 건너뜀")
                continue
            try:
                games = parse_schedule_post(view_html, board_idx, league, post["post_idx"], args.season)
            except Exception as exc:  # noqa: BLE001
                print(f"[parse] {league} #{post['post_idx']} 파싱 예외: {exc}", file=sys.stderr)
                board_anomaly = True
                continue
            if not games and looks_like_error_html(view_html):
                print(f"[parse] {league} #{post['post_idx']} 비정상 HTML(짧음·오류 페이지) 의심", file=sys.stderr)
                board_anomaly = True
            print(f"[post] {league} #{post['post_idx']} '{post['title'][:40]}' → {len(games)}경기")
            all_board_games.extend(games)

    official = sort_and_dedupe(page_games_all)
    board_games = sort_and_dedupe(all_board_games)
    today_iso = datetime.now(KST).date().isoformat()
    games, board_added = merge_board_supplement(official, board_games, today_iso)
    games = sort_and_dedupe(games)
    club_filled = enrich_club_ids_from_clubs(games)
    if club_filled:
        print(f"[clubs] 게시판/미기재 경기 club_id {club_filled}건 보강 (clubs.json 매핑)")
    if board_added:
        print(f"[merge] 게시판 미등재 미래 일정 {board_added}경기 보완 병합 (공식 {len(official)}경기)")
    board_status["board_supplement"] = f"added={board_added}"
    parse_anomaly = page_anomaly or board_anomaly

    if not games:
        if login_blocked == len(BOARDS) and not page_ok:
            print(
                f"[result] {args.season} 정규 일정 글이나 표가 없습니다 — 기존 파일 유지 "
                f"({existing_count}경기) · 상태 {board_status}")
            return EXIT_LOGIN_REQUIRED
        blocked_code, guard_msg = fail_closed_decision(existing_count, 0, parse_anomaly=parse_anomaly)
        if guard_msg:
            print(guard_msg, file=sys.stderr)
        if blocked_code != EXIT_OK:
            return blocked_code
        print(
            f"[result] {args.season} 정규 일정 글이나 표가 없습니다 — 기존 파일 유지 "
            f"({existing_count}경기) · 상태 {board_status}")
        return EXIT_OK

    # Fail-Closed 가드(2026-12-29) — 비정상 수집(HTTP/파싱 오류로 경기가 줄거나 0건)이면 기존 파일 보존
    blocked_code, guard_msg = fail_closed_decision(existing_count, len(games), parse_anomaly=parse_anomaly)
    if guard_msg:
        print(guard_msg, file=sys.stderr)
    if blocked_code != EXIT_OK:
        return blocked_code
    if existing_count > 0 and len(games) < existing_count:
        print(
            f"[warn] 경기 수가 기존 {existing_count}경기 → {len(games)}경기로 줄었습니다(정상 응답 기준).",
            file=sys.stderr,
        )

    # 기존 파일의 동일 종료 경기(id·status·점수 동일)에서 수훈 타자·승리 투수·하이라이트를 먼저 이월
    reused = reuse_cached_enrichment(games, existing_games)
    if reused:
        print(f"[cache] 기존 파일에서 {reused}경기 수훈·승리투수 이월")

    # 종료 경기 박스스코어 보강 — 수훈 타자(자체 산정) · 승리 투수 (몰수 경기는 제외) · 최신 날짜 역순
    enrich_completed_games(games, args)
    strip_internal_fields(games)

    payload = {
        "season": args.season,
        "updatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "sourceUrl": SOURCE_URL,
        "games": games,
    }
    errors = validate_payload(payload, args.season)
    if errors:
        print(f"[invalid] 파싱 결과가 규칙에 맞지 않아 쓰지 않습니다 ({len(errors)}건)", file=sys.stderr)
        for e in errors[:10]:
            print(f"  - {e}", file=sys.stderr)
        return EXIT_CHECK_FAILED

    if args.dry_run:
        print(f"[dry-run] {len(games)}경기 파싱됨 — 파일은 쓰지 않았습니다.")
        for g in games[:8]:
            score = ""
            if g.get("home_score") is not None and g.get("away_score") is not None:
                score = f" {g['home_score']}:{g['away_score']}"
            extra = ""
            if g.get("mvp_batter"):
                hl = ",".join(g["mvp_batter"].get("highlights") or [])
                extra += f" · 수훈 {g['mvp_batter']['name']}({g['mvp_batter'].get('score')}){(' ['+hl+']') if hl else ''}"
            if g.get("winning_pitcher"):
                extra += f" · 승리 {g['winning_pitcher']['name']}"
            note = f" ({g['note']})" if g.get("note") else ""
            print(
                f"  · {g['date']} ({g['dayLabel']}) {g['time']} {g['stadium']} "
                f"{g['home']}{score} vs {g['away']} [{g['status']}]{note}{extra}")
        if len(games) > 8:
            print(f"  … 외 {len(games) - 8}경기")
        print("  상태 분포: " + ", ".join(f"{s}={sum(1 for g in games if g['status'] == s)}" for s in STATUSES))
        return EXIT_OK

    if args.season != DEFAULT_SEASON:
        print(
            f"[guard] {args.season} 시즌 데이터는 {OUT_PATH.name} 에 쓰지 않습니다 "
            f"(2027 시즌 전용 · 다른 연도 확인은 --dry-run).")
        return EXIT_OK

    # 변경이 없으면 updatedAt 도 건드리지 않고 noop (Git churn 방지)
    if (
        isinstance(existing, dict)
        and existing.get("season") == args.season
        and isinstance(existing_games, list)
        and existing_games == games
    ):
        print(f"[noop] 변경 없음 — {len(games)}경기 · updatedAt 유지")
        return EXIT_OK

    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    tmp.replace(path)
    try:
        shown = path.relative_to(ROOT)
    except ValueError:
        shown = path
    print(f"[write] {shown} 갱신 — {len(games)}경기 · updatedAt={payload['updatedAt']}")
    return EXIT_OK


def main() -> int:
    parser = argparse.ArgumentParser(description="게임원 경기일정 게시판(1032/1038) → 2027 schedule_upcoming.json")
    parser.add_argument("--check", action="store_true", help="로컬 schedule_upcoming.json 스키마만 검사 (네트워크 0)")
    parser.add_argument("--dry-run", action="store_true", help="확인·파싱만 하고 파일은 쓰지 않음")
    parser.add_argument("--season", type=int, default=DEFAULT_SEASON, help="시즌 연도 (기본 2027)")
    parser.add_argument("--max-posts", type=int, default=3, help="게시판별로 확인할 후보 글 수 (기본 3)")
    parser.add_argument("--max-pages", type=int, default=12, help="공식 일정 페이지 최대 페이지 수 (기본 12 · 30경기/페이지)")
    parser.add_argument("--max-boxscores", type=int, default=24, help="한 번에 받을 종료 경기 박스스코어 최대 건수 (기본 24 · 0이면 건너뜀)")
    parser.add_argument("--timeout", type=float, default=20.0, help="요청 타임아웃 초 (기본 20)")
    parser.add_argument("--path", type=Path, default=OUT_PATH, help="대상 JSON 경로 (기본 public/data/games/schedule_upcoming.json)")
    args = parser.parse_args()

    path = args.path if args.path.is_absolute() else (ROOT / args.path)
    if args.check:
        return cmd_check(path, args.season)
    try:
        return run_fetch(args, path)
    except NetworkError as exc:
        print(f"[network] {exc}", file=sys.stderr)
        return EXIT_NETWORK


if __name__ == "__main__":
    raise SystemExit(main())
