#!/usr/bin/env python3
"""WONJU.GG 2027 경기일정 수집 — 게임원 경기일정 게시판(북원 1032 · 영서 1038).

매주 월요일 08:30 배치에서 실행하는 것을 전제로 한 가벼운 CLI다.

  python3 scripts/fetch_upcoming_schedule.py --check     # 로컬 JSON 스키마만 검사 (네트워크 0)
  python3 scripts/fetch_upcoming_schedule.py --dry-run   # 게시판 확인·파싱만, 파일은 쓰지 않음
  python3 scripts/fetch_upcoming_schedule.py             # 2027 일정이 있으면 JSON 갱신, 없으면 유지

동작 원칙
  · 요청은 한 번에 하나씩, 게시판/글 사이 1.2초 간격으로 천천히 보낸다 (동시 요청 금지).
  · 1차: 북원(1032) · 영서(1038) 경기일정 게시판 글/표.
  · 2차(공개 보강): 리그 공식 '일정과결과 > 전체보기' 페이지
    (/league/schedule/content/all?lig_idx=146&season=YYYY) — 비로그인으로 열리므로
    게시판이 로그인 벽으로 막혀 있어도 공식 일정이 등록되면 이 경로로 채운다.
  · 게시판이 비로그인 손님에게 열려 있지 않으면(권한안내) 아무것도 바꾸지 않고 안내만 출력한다.
  · 시즌 정규 일정 글/표가 없으면 기존 public/data/games/schedule_upcoming.json 을 그대로 둔다 (깨짐 0).
  · 구장은 태장 1~4구장만 허용한다. 우산구장 등 다른 구장 행은 파싱 단계에서 버린다.

종료 코드
  0  성공 (갱신 또는 변경 없음)
  1  로컬 파일 검증 실패 / 잘못된 인자
  2  네트워크·HTTP 오류 (기존 파일 유지)
  3  게시판·일정 페이지 모두 읽지 못함(로그인 필요 등) — 기존 파일 유지
"""

from __future__ import annotations

import argparse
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

#: (리그 코드, 게시판 번호) — 북원 경기일정 1032 · 영서 경기일정 1038
BOARDS: tuple[tuple[str, int], ...] = (("bukwon", 1032), ("yeongseo", 1038))
LEAGUE_DEFAULT_DAY = {"bukwon": "일", "yeongseo": "토"}
STADIUMS = ("태장1구장", "태장2구장", "태장3구장", "태장4구장")
STATUSES = ("scheduled", "canceled", "done")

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

WEEKDAYS_KO = ("월", "화", "수", "목", "금", "토", "일")

DATE_RE = re.compile(r"(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?")
MD_RE = re.compile(r"(?<!\d)(\d{1,2})\s*월\s*(\d{1,2})\s*일")
TIME_RE = re.compile(r"(?<!\d)(\d{1,2})\s*[:시]\s*(\d{2})?(?!\d)")
STADIUM_RE = re.compile(r"태장\s*([1-4])\s*(?:야구장\s*)?구장")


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


# ── 검증 ────────────────────────────────────────────────────────────────────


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
        gid = g.get("id")
        if not isinstance(gid, str) or not gid:
            errors.append(f"games[{idx}] id 없음")
        elif gid in seen:
            errors.append(f"games[{idx}] id 중복: {gid}")
        else:
            seen.add(gid)
        if g.get("league") not in ("bukwon", "yeongseo"):
            errors.append(f"games[{idx}] league 오류: {g.get('league')!r}")
        date_str = g.get("date")
        if not isinstance(date_str, str) or not re.match(rf"^{season}-\d{{2}}-\d{{2}}$", date_str):
            errors.append(f"games[{idx}] date 오류: {date_str!r}")
        if g.get("dayLabel") not in ("토", "일"):
            errors.append(f"games[{idx}] dayLabel 오류: {g.get('dayLabel')!r}")
        time_str = g.get("time")
        if not isinstance(time_str, str) or not re.match(r"^\d{2}:\d{2}$", time_str):
            errors.append(f"games[{idx}] time 오류: {time_str!r}")
        if g.get("stadium") not in STADIUMS:
            errors.append(f"games[{idx}] stadium 오류: {g.get('stadium')!r}")
        for key in ("home", "away"):
            if not isinstance(g.get(key), str) or not str(g.get(key)).strip():
                errors.append(f"games[{idx}] {key} 비어 있음")
        if g.get("status") not in STATUSES:
            errors.append(f"games[{idx}] status 오류: {g.get('status')!r}")
        if "note" in g and g["note"] is not None and not isinstance(g.get("note"), str):
            errors.append(f"games[{idx}] note 는 문자열이어야 합니다")
        if isinstance(date_str, str) and isinstance(time_str, str):
            key = (date_str, time_str)
            if prev_key is not None and key < prev_key:
                errors.append(f"games[{idx}] 날짜·시간 정렬이 어긋났습니다")
            prev_key = key
    return errors


def empty_payload(season: int = DEFAULT_SEASON) -> dict[str, Any]:
    return {"season": season, "updatedAt": None, "sourceUrl": SOURCE_URL, "games": []}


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
            continue  # 태장 1~4구장 외 구장 행은 버린다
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
            status = "canceled"
            note = "우천 취소" if "우천" in row_text else "취소"
        elif "종료" in row_text or "완료" in row_text:
            status = "done"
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
    """'우산' 등 태장 1~4구장이 아닌 구장 이름이 있으면 True."""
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
        game: dict[str, Any] = {
            "id": f"gameone-{post_idx}-{seq:02d}",
            "league": league,
            "date": date_iso,
            "dayLabel": _day_label(date_iso, league),
            "time": time_str,
            "stadium": stadium,
            "home": parts[0][:40],
            "away": parts[1][:40],
            "status": "canceled" if ("취소" in line or "우천" in line) else ("done" if "종료" in line else "scheduled"),
        }
        if "우천" in line or "취소" in line:
            game["note"] = "우천 취소" if "우천" in line else "취소"
        games.append(game)
    return games


def parse_schedule_post(html: str, board_idx: int, league: str, post_idx: str, season: int) -> list[dict[str, Any]]:
    games = parse_schedule_table(html, board_idx, league, post_idx, season)
    if not games:
        games = parse_schedule_lines(html, board_idx, league, post_idx, season)
    return games


def parse_schedule_page(html: str, season: int) -> list[dict[str, Any]]:
    """공식 일정과결과 페이지(table.game_table)의 경기 행을 뽑는다. 비로그인 공개 페이지."""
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
            continue  # 태장 1~4구장이 아닌 행은 버린다
        team_names = [
            _clean_cell(span.get_text(" ", strip=True))
            for span in tds[4].select(".team_name")
        ]
        team_names = [t for t in team_names if t]
        if len(team_names) < 2:
            continue
        home, away = team_names[0], team_names[1]
        if home == away:
            continue
        has_score = bool(tds[4].select(".score")) or "BOX SCORE" in row_text.upper()
        if "취소" in row_text or "우천" in row_text:
            status = "canceled"
            note = "우천 취소" if "우천" in row_text else "취소"
        elif has_score or "몰수" in row_text:
            status = "done"
            note = None
        else:
            status = "scheduled"
            note = None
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
        if note:
            game["note"] = note
        games.append(game)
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
    print(f"[check] OK · {path.relative_to(ROOT)} · season={data.get('season')} · {state} · 구장=태장 1~4구장")
    return EXIT_OK


def run_fetch(args: argparse.Namespace, path: Path) -> int:
    existing: dict[str, Any] = empty_payload(args.season)
    if path.exists():
        try:
            existing = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:  # noqa: BLE001
            print(f"[warn] 기존 파일을 읽지 못해 빈 구조로 취급합니다: {exc}", file=sys.stderr)
            existing = empty_payload(args.season)

    board_status: dict[str, str] = {}
    all_games: list[dict[str, Any]] = []
    login_blocked = 0
    first = True

    for league, board_idx in BOARDS:
        if not first:
            time.sleep(REQUEST_DELAY_SEC)
        first = False
        list_url = LIST_URL.format(lig_idx=LIG_IDX, board_idx=board_idx)
        try:
            html = fetch_html(list_url, args.timeout)
        except NetworkError as exc:
            print(f"[network] {league}({board_idx}) 목록 실패: {exc}", file=sys.stderr)
            board_status[league] = "network_error"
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
                continue
            if is_login_wall(view_html):
                print(f"[login] {league} post {post['post_idx']} 본문도 로그인 필요 — 건너뜀")
                continue
            games = parse_schedule_post(view_html, board_idx, league, post["post_idx"], args.season)
            print(f"[post] {league} #{post['post_idx']} '{post['title'][:40]}' → {len(games)}경기")
            all_games.extend(games)

    games = sort_and_dedupe(all_games)

    # 2차: 공식 일정 페이지(비로그인 공개) — 게시판이 막혀 있거나 비어 있어도 이 경로로 채운다.
    page_ok = False
    if not games:
        page_games_all: list[dict[str, Any]] = []
        for page_no in range(1, max(1, args.max_pages) + 1):
            time.sleep(REQUEST_DELAY_SEC)
            page_url = SCHEDULE_PAGE_URL.format(lig_idx=LIG_IDX, season=args.season, page=page_no)
            try:
                page_html = fetch_html(page_url, args.timeout)
                page_ok = True
            except NetworkError as exc:
                print(f"[network] 공식 일정 페이지 p{page_no} 실패: {exc}", file=sys.stderr)
                break
            page_games = parse_schedule_page(page_html, args.season)
            page_games_all.extend(page_games)
            print(f"[page] 공식 일정 페이지 p{page_no} → {len(page_games)}경기")
            has_next = bool(re.search(rf"[?&]page={page_no + 1}\b", page_html))
            if not page_games or not has_next:
                break
        board_status["schedule_page"] = f"games={len(page_games_all)}"
        games = sort_and_dedupe(page_games_all)

    if not games:
        print(
            f"[result] {args.season} 정규 일정 글이나 표가 없습니다 — 기존 파일 유지 "
            f"({len(existing.get('games') or [])}경기) · 상태 {board_status}")
        if login_blocked == len(BOARDS) and not page_ok:
            return EXIT_LOGIN_REQUIRED
        return EXIT_OK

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
        for g in games[:5]:
            print(f"  · {g['date']} ({g['dayLabel']}) {g['time']} {g['stadium']} {g['home']} vs {g['away']}")
        if len(games) > 5:
            print(f"  … 외 {len(games) - 5}경기")
        return EXIT_OK

    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)
    print(f"[write] {path.relative_to(ROOT)} 갱신 — {len(games)}경기 · updatedAt={payload['updatedAt']}")
    return EXIT_OK


def main() -> int:
    parser = argparse.ArgumentParser(description="게임원 경기일정 게시판(1032/1038) → 2027 schedule_upcoming.json")
    parser.add_argument("--check", action="store_true", help="로컬 schedule_upcoming.json 스키마만 검사 (네트워크 0)")
    parser.add_argument("--dry-run", action="store_true", help="확인·파싱만 하고 파일은 쓰지 않음")
    parser.add_argument("--season", type=int, default=DEFAULT_SEASON, help="시즌 연도 (기본 2027)")
    parser.add_argument("--max-posts", type=int, default=3, help="게시판별로 확인할 후보 글 수 (기본 3)")
    parser.add_argument("--max-pages", type=int, default=12, help="공식 일정 페이지 최대 페이지 수 (기본 12 · 30경기/페이지)")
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
