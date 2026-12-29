#!/usr/bin/env python3
"""원주시야구소프트볼협회(gameone lig_idx=146) 플레이오프 2008~2026 수집/파싱.

수집 대상
- 플레이오프 대진 목록: /league/schedule/content/playoff?lig_idx=146&...&season=YYYY&page=N
- 각 플레이오프 경기 박스스코어: /league/schedule/content/boxscore?lig_idx=146&game_idx=...&group_code=0

원칙
- 단일 스레드 순차 요청 (병렬 금지)
- 목록 요청 간 1.2~1.5초, 박스스코어 요청 간 1.0~1.5초 지터 슬립
- 429 / 403 발생 시 즉시 중단(exit 2), 진행 상황은 캐시 파일로 체크포인트됨
- 캐시: scripts/cache/playoffs/  (list_YYYY_pN.html / box_GID.html)
- 결과:
  - public/data/playoff_champions.json  (연도·리그별 우승/준우승/결승/전체 대진)
  - public/data/playoff_boxscores.json  (각 플레이오프 경기 박스스코어,
    games_*.json / game_bat_*.json / game_pit_*.json 과 같은 필드명 + is_playoff/game_type)

사용
  python3 scripts/crawl_playoffs.py --listings --max-seconds 240
  python3 scripts/crawl_playoffs.py --parse-listings
  python3 scripts/crawl_playoffs.py --boxscores --max-seconds 240
  python3 scripts/crawl_playoffs.py --build
  python3 scripts/crawl_playoffs.py --status
"""
from __future__ import annotations

import argparse
import json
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
from requests.adapters import HTTPAdapter
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / "scripts" / "cache" / "playoffs"
OUT_DIR = ROOT / "public" / "data"
LIST_INDEX_PATH = CACHE_DIR / "playoff_games.json"
STATE_PATH = CACHE_DIR / "crawl_state.json"
CHAMPIONS_OUT = OUT_DIR / "playoff_champions.json"
BOXSCORES_OUT = OUT_DIR / "playoff_boxscores.json"

LIG_IDX = 146
BASE = "https://www.gameone.kr"
LIST_URL = (
    BASE
    + "/league/schedule/content/playoff?lig_idx=146&group_code=0&part_code=0&club_idx=0"
    + "&season={season}&page={page}"
)
BOX_URL = BASE + "/league/schedule/content/boxscore?lig_idx=146&game_idx={game_idx}&group_code=0&outside="
KST = timezone(timedelta(hours=9))
DEFAULT_END_SEASON = max(2027, datetime.now(KST).year)
SEASONS = list(range(2008, DEFAULT_END_SEASON + 1))
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
WEEKDAYS_KO = ("월", "화", "수", "목", "금", "토", "일")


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


def make_session() -> requests.Session:
    s = requests.Session()
    s.mount("https://", _LegacySSLAdapter(pool_connections=1, pool_maxsize=1))
    s.headers.update(
        {
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
            "Referer": "https://www.gameone.kr/league/schedule/playoff?lig_idx=146",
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


def now_kst() -> str:
    return datetime.now(KST).isoformat(timespec="seconds")


def _atomic_write_text(path: Path, text: str) -> None:
    import os
    import tempfile

    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, path)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def write_state(**kw: Any) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    state = {}
    if STATE_PATH.exists():
        try:
            state = json.loads(STATE_PATH.read_text(encoding="utf-8"))
        except ValueError:
            state = {}
    state.update(kw)
    state["updated_at"] = now_kst()
    _atomic_write_text(STATE_PATH, json.dumps(state, ensure_ascii=False, indent=2, allow_nan=False) + "\n")


def fetch(session: requests.Session, url: str) -> bytes:
    try:
        r = session.get(url, timeout=30)
    except requests.RequestException as exc:
        raise _StopCrawl("network_error", f"{url} -> {exc}") from exc
    if r.status_code in (429, 403):
        raise _StopCrawl(f"http_{r.status_code}", f"{url} -> HTTP {r.status_code}")
    if r.status_code != 200:
        raise _StopCrawl(f"http_{r.status_code}", f"{url} -> HTTP {r.status_code}")
    return r.content


# ---------------------------------------------------------------- listing parsing
def parse_last_page(soup: BeautifulSoup) -> int:
    a = soup.select_one("div.pager ul.pbtns a.last[href]")
    if a:
        q = parse_qs(urlparse(a["href"]).query)
        vals = q.get("page")
        if vals and vals[0].isdigit():
            return max(1, int(vals[0]))
    pages = [int(li.get_text(strip=True)) for li in soup.select("div.pager ol.page li") if li.get_text(strip=True).isdigit()]
    return max(pages) if pages else 1


def _parse_team_div(div: Any) -> dict[str, Any]:
    if div is None:
        return {"club_id": "", "name": "", "score": None, "note": None, "winner_mark": False}
    a = div.find("a", href=True)
    cid = ""
    if a:
        cid = parse_qs(urlparse(a["href"]).query).get("club_idx", [""])[0]
    name_el = div.select_one(".team_name")
    name = re.sub(r"\s+", " ", name_el.get_text(" ", strip=True)).strip() if name_el else ""
    score_el = div.select_one(".score")
    score = None
    if score_el:
        txt = re.sub(r"[^\d]", "", score_el.get_text(strip=True))
        if txt:
            score = int(txt)
    note_el = div.select_one(".exp_win")
    note = note_el.get_text(strip=True) if note_el else None
    cls = div.get("class") or []
    return {
        "club_id": cid,
        "name": name,
        "score": score,
        "note": note,
        "winner_mark": "exp" in cls,
    }


def parse_listing(html_text: str, season: int, page: int) -> tuple[list[dict[str, Any]], int]:
    soup = BeautifulSoup(html_text, "html.parser")
    last_page = parse_last_page(soup)
    games: list[dict[str, Any]] = []
    tbl = soup.select_one("table.game_table")
    if tbl is None:
        return games, last_page

    for tr in tbl.find_all("tr"):
        tds = tr.find_all("td", recursive=False)
        if len(tds) < 6:
            continue

        date_txt = re.sub(r"\s+", " ", tds[0].get_text(" ", strip=True)).strip()
        m_dt = re.search(r"(\d{1,2})월\s*(\d{1,2})일\s*\(([^)]+)\)\s*(?:(\d{1,2}):(\d{2}))?", date_txt)
        if not m_dt:
            continue
        month, day = int(m_dt.group(1)), int(m_dt.group(2))
        dow = m_dt.group(3).strip()
        time_str = f"{int(m_dt.group(4)):02d}:{m_dt.group(5)}" if m_dt.group(4) else None
        game_date = f"{season:04d}-{month:02d}-{day:02d}"

        league_label = re.sub(r"\s+", " ", tds[1].get_text(" ", strip=True)).strip()
        stadium = re.sub(r"\s+", " ", tds[2].get_text(" ", strip=True)).strip()
        order_txt = tds[3].get_text(" ", strip=True)
        m_ord = re.search(r"(\d+)", order_txt)
        game_order = int(m_ord.group(1)) if m_ord else None

        gdiv = tds[4].select_one("div.game") or tds[4]
        winner_side = None
        for c in gdiv.get("class") or []:
            if c in ("team1", "team2"):
                winner_side = c
        child_divs = [
            d for d in gdiv.find_all("div", recursive=False)
            if ("team1" in (d.get("class") or [])) or ("team2" in (d.get("class") or []))
        ]
        t1_div = next((d for d in child_divs if "team1" in (d.get("class") or [])), None)
        t2_div = next((d for d in child_divs if "team2" in (d.get("class") or [])), None)
        t1 = _parse_team_div(t1_div)
        t2 = _parse_team_div(t2_div)
        if not t1["name"] and not t2["name"]:
            continue

        # 승자 보정: class 우선, 없으면 점수 비교
        if winner_side is None:
            if t1["score"] is not None and t2["score"] is not None and t1["score"] != t2["score"]:
                winner_side = "team1" if t1["score"] > t2["score"] else "team2"
            elif t1["winner_mark"] and not t2["winner_mark"]:
                winner_side = "team1"
            elif t2["winner_mark"] and not t1["winner_mark"]:
                winner_side = "team2"
        winner_name = t1["name"] if winner_side == "team1" else (t2["name"] if winner_side == "team2" else None)
        loser_name = t2["name"] if winner_side == "team1" else (t1["name"] if winner_side == "team2" else None)
        ws = t1["score"] if winner_side == "team1" else (t2["score"] if winner_side == "team2" else None)
        ls = t2["score"] if winner_side == "team1" else (t1["score"] if winner_side == "team2" else None)

        game_idx = None
        box_href = None
        for a in tds[5].find_all("a", href=True):
            if "game_idx=" in a["href"]:
                v = parse_qs(urlparse(a["href"]).query).get("game_idx", [""])[0]
                if v.isdigit():
                    game_idx = int(v)
                    box_href = a["href"]
                    break
        if game_idx is None:
            # 결과 링크가 없는 행(미진행/취소 등)은 건너뛴다
            continue

        games.append(
            {
                "game_idx": game_idx,
                "season": season,
                "league_label": league_label,
                "game_date": game_date,
                "month": month,
                "dow": dow,
                "time": time_str,
                "stadium": stadium,
                "game_order": game_order,
                "team1": {"club_id": t1["club_id"], "name": t1["name"], "score": t1["score"], "note": t1["note"]},
                "team2": {"club_id": t2["club_id"], "name": t2["name"], "score": t2["score"], "note": t2["note"]},
                "winner_side": winner_side,
                "winner_name": winner_name,
                "loser_name": loser_name,
                "winner_score": ws,
                "loser_score": ls,
                "score_text": (
                    f"{t1['score']}:{t2['score']}"
                    if t1["score"] is not None and t2["score"] is not None
                    else None
                ),
                "boxscore_url": box_href,
                "listing_page": page,
                "is_playoff": True,
                "game_type": "playoff",
            }
        )
    return games, last_page


# ---------------------------------------------------------------- crawl: listings
def crawl_listings(max_seconds: float = 0) -> int:
    session = make_session()
    t0 = time.monotonic()
    req = 0
    try:
        for season in SEASONS:
            page = 1
            while True:
                fp = CACHE_DIR / f"list_{season}_p{page}.html"
                if not fp.exists():
                    if max_seconds and time.monotonic() - t0 > max_seconds:
                        print(f"[listings] time limit reached (requests={req})")
                        write_state(last_action="listings", listings_requests=req, listings_status="time_limit")
                        return 0
                    url = LIST_URL.format(season=season, page=page)
                    raw = fetch(session, url)
                    fp.write_bytes(raw)
                    req += 1
                    print(f"[listings] fetched season={season} page={page} ({len(raw)} bytes)", flush=True)
                    time.sleep(random.uniform(1.2, 1.5))
                soup = BeautifulSoup(decode_html(fp.read_bytes()), "html.parser")
                last_page = parse_last_page(soup)
                if page >= last_page:
                    break
                page += 1
        write_state(last_action="listings", listings_requests=req, listings_status="done")
        print(f"[listings] done. requests={req}")
        return 0
    except _StopCrawl as stop:
        write_state(last_action="listings", listings_requests=req, listings_status="stopped", stop_reason=stop.code, stop_url=stop.message)
        print(f"[listings] STOPPED ({stop.code}): {stop.message}", flush=True)
        return 2


# ---------------------------------------------------------------- parse listings
def league_norm(label: str) -> str:
    raw = re.sub(r"\s+", " ", label or "").strip()
    if "북원" in raw:
        return "북원"
    if "영서" in raw:
        return "영서"
    if "토요" in raw:
        return "토요"
    if "일요" in raw:
        return "일요"
    if "시장기" in raw:
        return "원주시장기"
    if "연합회장기" in raw:
        return "연합회장기"
    if "협회장기" in raw:
        return "협회장기"
    if "부분류" in raw or "미분류" in raw:
        return "부분류"
    return raw or "기타"


def parse_all_listings() -> list[dict[str, Any]]:
    by_gid: dict[int, dict[str, Any]] = {}
    for fp in sorted(CACHE_DIR.glob("list_*_p*.html")):
        m = re.match(r"list_(\d{4})_p(\d+)\.html$", fp.name)
        if not m:
            continue
        season, page = int(m.group(1)), int(m.group(2))
        games, _ = parse_listing(decode_html(fp.read_bytes()), season, page)
        for g in games:
            g["league_norm"] = league_norm(g["league_label"])
            by_gid[g["game_idx"]] = g
    games = sorted(
        by_gid.values(),
        key=lambda g: (g["season"], g["game_date"], g["time"] or "", g["game_order"] or 0, g["game_idx"]),
    )
    _atomic_write_text(LIST_INDEX_PATH, json.dumps(games, ensure_ascii=False, indent=1, allow_nan=False))
    return games


# ---------------------------------------------------------------- crawl: boxscores
def crawl_boxscores(max_seconds: float = 0, limit: int = 0) -> int:
    if not LIST_INDEX_PATH.exists():
        print("playoff_games.json 없음: 먼저 --parse-listings 실행", file=sys.stderr)
        return 1
    games = json.loads(LIST_INDEX_PATH.read_text(encoding="utf-8"))
    gids = sorted({int(g["game_idx"]) for g in games})
    session = make_session()
    t0 = time.monotonic()
    req = 0
    pending = [gid for gid in gids if not (CACHE_DIR / f"box_{gid}.html").exists()]
    prev_total = 0
    if STATE_PATH.exists():
        try:
            prev_total = int(json.loads(STATE_PATH.read_text(encoding="utf-8")).get("box_requests_total") or 0)
        except (ValueError, OSError):
            prev_total = 0
    print(f"[boxscores] total={len(gids)} cached={len(gids) - len(pending)} pending={len(pending)}", flush=True)
    try:
        for gid in pending:
            if limit and req >= limit:
                print(f"[boxscores] limit reached (fetched={req})")
                write_state(last_action="boxscores", box_requests=req, box_requests_total=prev_total + req, box_status="limit")
                return 0
            if max_seconds and time.monotonic() - t0 > max_seconds:
                print(f"[boxscores] time limit reached (fetched={req})")
                write_state(last_action="boxscores", box_requests=req, box_requests_total=prev_total + req, box_status="time_limit")
                return 0
            url = BOX_URL.format(game_idx=gid)
            raw = fetch(session, url)
            (CACHE_DIR / f"box_{gid}.html").write_bytes(raw)
            req += 1
            print(f"[boxscores] fetched game_idx={gid} ({len(raw)} bytes) [{req}/{len(pending)}]", flush=True)
            time.sleep(random.uniform(1.0, 1.5))
        write_state(last_action="boxscores", box_requests=req, box_requests_total=prev_total + req, box_status="done")
        print(f"[boxscores] done. requests={req}")
        return 0
    except _StopCrawl as stop:
        write_state(last_action="boxscores", box_requests=req, box_requests_total=prev_total + req, box_status="stopped", stop_reason=stop.code, stop_url=stop.message)
        print(f"[boxscores] STOPPED ({stop.code}): {stop.message}", flush=True)
        return 2


# ---------------------------------------------------------------- champion detection
def _pair_key(g: dict[str, Any]) -> tuple[str, str]:
    return tuple(sorted([g["team1"]["name"], g["team2"]["name"]]))  # type: ignore[return-value]


def detect_champions(games: list[dict[str, Any]]) -> dict[str, Any]:
    by_sl: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    for g in games:
        by_sl[(g["season"], g["league_label"])].append(g)

    seasons_out: dict[str, Any] = {}
    for season in sorted({g["season"] for g in games}):
        season_leagues: dict[str, Any] = {}
        for (s, label), glist in sorted(by_sl.items()):
            if s != season:
                continue
            glist = sorted(
                glist,
                key=lambda x: (x["game_date"], x["time"] or "", x["game_order"] or 0, x["game_idx"]),
            )
            last = glist[-1]
            max_dt = (last["game_date"], last["time"] or "")
            same_slot = [g for g in glist if (g["game_date"], g["time"] or "") == max_dt]

            notes: list[str] = []
            confidence = "high"
            if len(same_slot) > 1:
                confidence = "needs_check"
                notes.append(f"마지막 날짜·시간대에 {len(same_slot)}경기가 동시에 있어 결승 특정이 모호함")
            if len(glist) >= 2 and _pair_key(glist[-2]) == _pair_key(last):
                notes.append("직전 경기와 동일한 두 팀이 연속으로 맞붙음(더블엘리미네이션 결승 1·2차전 가능성)")
                if confidence == "high":
                    confidence = "needs_check"
            if last["winner_name"] is None:
                confidence = "needs_check"
                if last["team1"]["score"] is not None and last["team1"]["score"] == last["team2"]["score"]:
                    notes.append(
                        f"마지막 경기 {last['score_text']} 무승부(승자 클래스·추첨승 표기 없음) — 우승팀이 사이트에 표기되지 않아 양 팀 모두 후보"
                    )
                else:
                    notes.append("마지막 경기 승자 판별 불가(점수/클래스 없음)")

            cands = [
                {
                    "game_idx": g["game_idx"],
                    "game_date": g["game_date"],
                    "time": g["time"],
                    "stadium": g["stadium"],
                    "game_order": g["game_order"],
                    "matchup": f"{g['team1']['name']} vs {g['team2']['name']}",
                    "score": g["score_text"],
                    "winner": g["winner_name"],
                    "note": g["team1"]["note"] or g["team2"]["note"],
                }
                for g in same_slot
            ]
            final = {
                "game_idx": last["game_idx"],
                "game_date": last["game_date"],
                "dow": last["dow"],
                "time": last["time"],
                "stadium": last["stadium"],
                "game_order": last["game_order"],
                "team1": {"club_id": last["team1"]["club_id"], "name": last["team1"]["name"], "score": last["team1"]["score"]},
                "team2": {"club_id": last["team2"]["club_id"], "name": last["team2"]["name"], "score": last["team2"]["score"]},
                "score": last["score_text"],
                "score_note": "team1:team2 순(리스팅 순서)",
                "winner_score": last["winner_score"],
                "loser_score": last["loser_score"],
                "winner_side": last["winner_side"],
                "note": last["team1"]["note"] or last["team2"]["note"],
                "is_cold": bool("콜드" in ((last["team1"]["note"] or "") + (last["team2"]["note"] or ""))),
                "is_forfeit": bool("몰수" in ((last["team1"]["note"] or "") + (last["team2"]["note"] or ""))),
            }
            winner_team = last["team1"] if last["winner_side"] == "team1" else (last["team2"] if last["winner_side"] == "team2" else None)
            loser_team = last["team2"] if last["winner_side"] == "team1" else (last["team1"] if last["winner_side"] == "team2" else None)
            league_games = [
                {
                    "game_idx": g["game_idx"],
                    "season": g["season"],
                    "league_label": label,
                    "league_norm": league_norm(label),
                    "game_date": g["game_date"],
                    "dow": g["dow"],
                    "time": g["time"],
                    "stadium": g["stadium"],
                    "game_order": g["game_order"],
                    "team1": g["team1"],
                    "team2": g["team2"],
                    "winner_side": g["winner_side"],
                    "winner_name": g["winner_name"],
                    "loser_name": g["loser_name"],
                    "winner_score": g["winner_score"],
                    "loser_score": g["loser_score"],
                    "score": g["score_text"],
                    "boxscore_url": g["boxscore_url"],
                    "listing_page": g.get("listing_page"),
                    "is_playoff": True,
                    "game_type": "playoff",
                }
                for g in glist
            ]
            season_leagues[label] = {
                "league_label": label,
                "league_norm": league_norm(label),
                "games_count": len(glist),
                "champion": (
                    {"club_id": winner_team["club_id"], "name": winner_team["name"], "score": winner_team["score"]}
                    if winner_team
                    else None
                ),
                "runner_up": (
                    {"club_id": loser_team["club_id"], "name": loser_team["name"], "score": loser_team["score"]}
                    if loser_team
                    else None
                ),
                "final": final,
                "final_score": last["score_text"],
                "final_confidence": confidence,
                "notes": notes,
                "candidates": cands,
                "games": league_games,
            }
        seasons_out[str(season)] = {"season": season, "leagues": season_leagues}
    return seasons_out


def build_outputs() -> int:
    games = parse_all_listings()
    seasons = detect_champions(games)
    summary_rows = []
    for y in sorted(seasons):
        for label, lg in seasons[y]["leagues"].items():
            ch = lg["champion"] or {}
            ru = lg["runner_up"] or {}
            summary_rows.append(
                {
                    "season": int(y),
                    "league_label": label,
                    "league_norm": lg["league_norm"],
                    "champion": ch.get("name"),
                    "champion_club_id": ch.get("club_id"),
                    "runner_up": ru.get("name"),
                    "runner_up_club_id": ru.get("club_id"),
                    "final_score": lg["final_score"],
                    "final_winner_score": lg["final"].get("winner_score"),
                    "final_loser_score": lg["final"].get("loser_score"),
                    "final_date": lg["final"]["game_date"],
                    "final_time": lg["final"]["time"],
                    "final_stadium": lg["final"]["stadium"],
                    "final_game_idx": lg["final"]["game_idx"],
                    "final_confidence": lg["final_confidence"],
                }
            )
    all_games = [
        gm
        for y in sorted(seasons)
        for _label, lg in sorted(seasons[y]["leagues"].items())
        for gm in lg["games"]
    ]
    payload = {
        "meta": {
            "source": "https://www.gameone.kr/league/schedule/playoff?lig_idx=146",
            "content_url_template": LIST_URL,
            "league": "원주시야구소프트볼협회",
            "lig_idx": LIG_IDX,
            "generated_at": now_kst(),
            "seasons_with_playoffs": sorted({g["season"] for g in games}),
            "seasons_without_playoffs": [y for y in SEASONS if y not in {g["season"] for g in games}],
            "total_games": len(games),
            "notes": [
                "각 연도·리그의 결승은 해당 리그 마지막 경기(날짜→시간→게임순서)로 판정했다.",
                "결승 당일에는 동일 리그의 준결승이 같은 날 이른 시간에 열리고 마지막 시간 경기가 결승인 패턴이 전 시즌에서 확인된다.",
                "final_confidence가 needs_check인 연도·리그는 candidates의 후보 경기를 함께 확인해야 한다.",
                "모든 경기에 is_playoff=true, game_type=playoff를 포함했다.",
                "score/final_score는 리스팅의 team1:team2 순이며, 우승팀 점수는 final.winner_score/final_winner_score를 보면 된다.",
                "2008~2010 시즌은 플레이오프 경기가 한 건도 없다(사이트 표가 빈 표).",
                "리그 라벨은 사이트 원문 그대로다(예: 2014·2015 영서리그 클래식/첼린저[사이트 표기 '첼린저'], 2015 클래식부/챌린저부, 2011 북원리그/2011 토요리그).",
            ],
        },
        "summary": summary_rows,
        "seasons": seasons,
        "games": all_games,
    }
    _atomic_write_text(CHAMPIONS_OUT, json.dumps(payload, ensure_ascii=False, indent=1, allow_nan=False) + "\n")

    box_payload = build_boxscore_payload(games, seasons)
    _atomic_write_text(BOXSCORES_OUT, json.dumps(box_payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n")
    print(f"[build] champions={CHAMPIONS_OUT} ({CHAMPIONS_OUT.stat().st_size} bytes)")
    print(f"[build] boxscores={BOXSCORES_OUT} ({BOXSCORES_OUT.stat().st_size} bytes)")
    return 0


def build_boxscore_payload(games: list[dict[str, Any]], seasons: dict[str, Any]) -> dict[str, Any]:
    """crawl 해 둔 box_GID.html을 정규리그 boxscore 파서와 동일한 필드로 변환한다.

    - games_*.json / game_bat_*.json / game_pit_*.json 과 같은 필드명을 사용한다.
    - 모든 레코드에 is_playoff=True, game_type="playoff" 를 추가한다.
    - 정규리그 공식 파일은 건드리지 않는다(통산 합산은 추후 별도 승인 후).
    """
    sys.path.insert(0, str(ROOT / "scripts"))
    import parse_boxscore_html as P  # noqa: E402

    by_year_club, by_year_player, player_clubs, by_scn, aliases = P.load_reference_seasons()

    gmap = {int(g["game_idx"]): g for g in games}
    final_gids: set[int] = set()
    for y in seasons.values():
        for lg in y["leagues"].values():
            fg = (lg.get("final") or {}).get("game_idx")
            if fg is not None:
                final_gids.add(int(fg))

    def resolve_pid(raw_pid: str | None, yr_int: int | None, cid: str, name: str) -> str | None:
        if raw_pid:
            return aliases.get(raw_pid, raw_pid)
        if yr_int is not None and cid and name:
            cands = by_scn.get((yr_int, cid, name.strip()))
            if cands and len(cands) == 1:
                return next(iter(cands))
        return None

    out_games: list[dict[str, Any]] = []
    out_bat: list[dict[str, Any]] = []
    out_pit: list[dict[str, Any]] = []
    missing: list[int] = []
    parse_errors: list[dict[str, Any]] = []
    date_mismatch: list[dict[str, Any]] = []
    team_mismatch: list[dict[str, Any]] = []
    score_mismatch: list[dict[str, Any]] = []
    empty_boxscores: list[int] = []

    for gid in sorted(gmap):
        g = gmap[gid]
        season = int(g["season"])
        fp = CACHE_DIR / f"box_{gid}.html"
        if not fp.exists():
            missing.append(gid)
            continue
        try:
            raw_html = decode_html(fp.read_bytes())
            raw_for_soup = re.sub(
                r'<ul[^>]*class="[^"]*sticker_list[^"]*"[^>]*>.*?</ul>',
                "", raw_html, flags=re.S | re.I,
            )
            soup = BeautifulSoup(raw_for_soup, "html.parser")
            score_table = soup.select_one("table.score_teble, table.score_table")
            if score_table is None:
                parse_errors.append({"game_idx": gid, "reason": "no_score_table"})
                continue

            prev_idx, next_idx = P.parse_nav_links(soup)
            away_hdr = P.parse_team_header(soup.select_one("dl.team.left"))
            home_hdr = P.parse_team_header(soup.select_one("dl.team.right"))
            linescore = P.parse_linescore(score_table)
            # 구형(2011 등) 박스스코어는 꼬리 이닝을 “x”로 채워 9이닝처럼 보이는 경우가 있어,
            # 뒤쪽의 None(미진행) 이닝을 잘라 실제 진행 이닝을 재계산한다.
            _aw_inn = list((linescore.get("away") or {}).get("innings") or [])
            _hm_inn = list((linescore.get("home") or {}).get("innings") or [])
            _last = 0
            for _i in range(max(len(_aw_inn), len(_hm_inn))):
                if (_i < len(_aw_inn) and _aw_inn[_i] is not None) or (_i < len(_hm_inn) and _hm_inn[_i] is not None):
                    _last = _i + 1
            if 0 < _last < (linescore.get("innings_played") or 0):
                linescore["innings_played"] = _last
                if isinstance(linescore.get("away"), dict):
                    linescore["away"]["innings"] = _aw_inn[:_last]
                if isinstance(linescore.get("home"), dict):
                    linescore["home"]["innings"] = _hm_inn[:_last]
            away_sum, home_sum = P.parse_team_summary(soup)
            game_sum = P.parse_game_sum(soup)
            mvp_pid, assess_pids, media = P.parse_game_assess_and_media(soup, raw_html)

            bat_tables = soup.select('table[summary*="타자"]')
            pit_tables = soup.select('table[summary*="투수"]')
            bat_away, foot_away = P.parse_batting_table(bat_tables[0], "away") if len(bat_tables) >= 1 else ([], {})
            bat_home, foot_home = P.parse_batting_table(bat_tables[1], "home") if len(bat_tables) >= 2 else ([], {})
            pit_away = P.parse_pitching_table(pit_tables[0], "away") if len(pit_tables) >= 1 else []
            pit_home = P.parse_pitching_table(pit_tables[1], "home") if len(pit_tables) >= 2 else []
            if not bat_away and not bat_home and not pit_away and not pit_home:
                empty_boxscores.append(gid)

            away_cid, away_csrc, home_cid, home_csrc, _season2, _src2, _dtmm, _vote = P.resolve_club_and_season(
                {"season": season, "season_source": "playoff_listing"},
                away_hdr, home_hdr, bat_away, bat_home, by_year_club, by_year_player, player_clubs,
            )
            # 리스팅의 club_idx를 우선 보정값으로 사용(팀1=어웨이, 팀2=홈)
            if not away_cid:
                away_cid, away_csrc = g["team1"]["club_id"], "listing"
            if not home_cid:
                home_cid, home_csrc = g["team2"]["club_id"], "listing"

            lg_norm = league_norm(g["league_label"])
            game_date = g["game_date"]
            month = g["month"]
            dow = g["dow"]
            time_str = g["time"]
            _gd2, _m2, _dow2, time_bucket = P.build_date_fields(season, linescore.get("date_mmdd") or "", time_str or "")
            stadium_disp, stadium_norm = P.normalize_stadium(g["stadium"])

            # 라인스코어와 리스팅 교차검증
            if linescore.get("date_mmdd"):
                mm, dd = [int(x) for x in linescore["date_mmdd"].split(".")]
                if f"{season:04d}-{mm:02d}-{dd:02d}" != game_date or (linescore.get("time") or None) != time_str:
                    date_mismatch.append({
                        "game_idx": gid, "listing": f"{game_date} {time_str}",
                        "boxscore": f"{season:04d}-{mm:02d}-{dd:02d} {linescore.get('time')}",
                    })
            ls_away_name = (linescore.get("away") or {}).get("team_name") or away_hdr["name"]
            ls_home_name = (linescore.get("home") or {}).get("team_name") or home_hdr["name"]
            if ls_away_name != g["team1"]["name"] or ls_home_name != g["team2"]["name"]:
                team_mismatch.append({
                    "game_idx": gid,
                    "listing": [g["team1"]["name"], g["team2"]["name"]],
                    "boxscore": [ls_away_name, ls_home_name],
                })

            away_r = linescore["away"].get("r") if linescore["away"] else away_hdr["score"]
            home_r = linescore["home"].get("r") if linescore["home"] else home_hdr["score"]
            away_inn = linescore["away"].get("innings", [])
            home_inn = linescore["home"].get("innings", [])
            inn_played = linescore["innings_played"]
            if (away_r, home_r) != (g["team1"]["score"], g["team2"]["score"]):
                score_mismatch.append({"game_idx": gid, "listing": [g["team1"]["score"], g["team2"]["score"]], "boxscore": [away_r, home_r]})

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
                    fb_h = tsum.get("h") if tsum.get("h") is not None else (sum_h if rows else None)
                    fb_e = tsum.get("e")
                    eff_hebs[side] = ([fb_h, fb_e, None], "score_sum_fallback")
                else:
                    eff_hebs[side] = ([raw_h, raw_e, raw_b], "linescore")

            flow = P.compute_game_flow(away_inn, home_inn, away_r, home_r, inn_played, linescore["home_bottom_skipped"])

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
            )

            away_name = away_hdr["name"] or ls_away_name
            home_name = home_hdr["name"] or ls_home_name
            if mvp_pid:
                mvp_pid = aliases.get(mvp_pid, mvp_pid)
            if assess_pids:
                assess_pids = [aliases.get(ap, ap) for ap in assess_pids]

            away_heb_eff, away_heb_src = eff_hebs["away"]
            home_heb_eff, home_heb_src = eff_hebs["home"]

            game_rec = {
                "game_idx": gid,
                "season": season,
                "season_source": "playoff_listing",
                "group_code_raw": "0",
                "league_label": g["league_label"],
                "league_norm": lg_norm,
                "stage": None,
                "date_mmdd": linescore.get("date_mmdd") or f"{month:02d}.{int(game_date[8:10]):02d}",
                "game_date": game_date,
                "month": month,
                "dow": dow,
                "time": time_str,
                "time_bucket": time_bucket,
                "stadium": stadium_disp or g["stadium"],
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
                "is_playoff": True,
                "game_type": "playoff",
                "is_playoff_final": gid in final_gids,
                "playoff_winner_side": g.get("winner_side"),
                "playoff_listing_note": g["team1"].get("note") or g["team2"].get("note"),
                "caption_league_label": linescore.get("league_label", ""),
                "source_url": f"https://www.gameone.kr/league/schedule/content/boxscore?lig_idx=146&game_idx={gid}&group_code=0&outside=",
            }
            out_games.append(game_rec)

            # 타자 기록
            for side, cid, rows in (("away", away_cid, bat_away), ("home", home_cid, bat_home)):
                for r in rows:
                    pid = resolve_pid(r["player_id"], season, cid, r["name"])
                    r["player_id"] = pid
                    compact_pas = []
                    for pa in r["pas_full"]:
                        compact_pas.append([
                            pa["inning"], pa["outcome"], pa["dir"], pa["zone"],
                            pa["bb_type"], pa["error_code"], pa["flags"], pa["events"], pa["raw"],
                        ])
                    out_bat.append({
                        "game_idx": gid, "club_id": cid, "side": side,
                        "player_id": pid, "name": r["name"], "back_num": r["back_num"],
                        "slot": r["slot"], "sub_order": r["sub_order"], "is_starter": r["is_starter"],
                        "position": r["position"],
                        "ab": r["ab"], "h": r["h"], "rbi": r["rbi"], "r": r["r"], "sb": r["sb"],
                        "game_avg": r["game_avg"], "season_avg_snap": r["season_avg_snap"],
                        "pa": r["pa"], "pa_ab_match": r["pa_ab_match"],
                        "s1": r["s1"], "d2": r["d2"], "d3": r["d3"], "hr": r["hr"], "tb": r["tb"],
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
                        "is_playoff": True, "game_type": "playoff",
                    })

            # 투수 기록
            for side, cid, rows, opp_bat, opp_team_e in (
                ("away", away_cid, pit_away, bat_home, away_heb_eff[1]),
                ("home", home_cid, pit_home, bat_away, home_heb_eff[1]),
            ):
                is_solo_cg_team = (len(rows) == 1 and inn_played >= 4 and (rows[0]["outs"] or 0) >= 9)
                for r in rows:
                    is_solo_cg = is_solo_cg_team
                    is_sho = is_solo_cg and (r["r"] == 0)
                    is_no_hit = is_solo_cg and (r["h"] == 0)
                    is_perfect = (
                        is_solo_cg
                        and r["h"] == 0 and r["bb"] == 0 and r["hbp"] == 0
                        and opp_team_e == 0
                    )
                    pid = resolve_pid(r["player_id"], season, cid, r["name"])
                    r["player_id"] = pid
                    out_pit.append({
                        "game_idx": gid, "club_id": cid, "side": side,
                        "is_solo_cg": is_solo_cg, "is_cg": is_solo_cg,
                        "is_sho": is_sho, "is_no_hit_candidate": is_no_hit,
                        "is_perfect_candidate": is_perfect,
                        "days_rest": None, "is_doubleheader_g2": False,
                        "prev_game_np": None, "prev_game_outs": None,
                        **{k: v for k, v in r.items() if k != "side"},
                        "is_playoff": True, "game_type": "playoff",
                    })
        except Exception as exc:  # noqa: BLE001
            parse_errors.append({"game_idx": gid, "reason": str(exc)})

    out_games.sort(key=lambda x: (x["season"], x["game_date"], x["time"] or "", x["game_idx"]))
    out_bat.sort(key=lambda x: (x["game_idx"], x["side"] == "home", x["slot"] if x["slot"] is not None else 99, x["sub_order"]))
    out_pit.sort(key=lambda x: (x["game_idx"], x["side"] == "home", x.get("order_idx") or 99))

    # 투수 등판 간격(같은 플레이오프 표본 내에서만 계산; 정규리그와의 결합은 추후 합산 시 재계산 필요)
    pit_app: dict[tuple[str, str], list[tuple[tuple[str, str, int], dict[str, Any]]]] = defaultdict(list)
    game_by_gid = {g["game_idx"]: g for g in out_games}
    for r in out_pit:
        pid = r.get("player_id")
        g = game_by_gid.get(r["game_idx"])
        if not pid or not g or not g.get("game_date"):
            continue
        pit_app[(pid, str(g["season"]))].append(((g["game_date"], g.get("time") or "00:00", r["game_idx"]), r))
    from datetime import date as _date
    for items in pit_app.values():
        items.sort(key=lambda x: x[0])
        prev_d = None
        prev_np = None
        prev_outs = None
        for (gd_str, _t, _gid), r in items:
            cur_d = _date.fromisoformat(gd_str)
            if prev_d is not None:
                diff = (cur_d - prev_d).days
                if 0 <= diff <= 180:
                    r["days_rest"] = diff
                    r["is_doubleheader_g2"] = (diff == 0)
                    r["prev_game_np"] = prev_np
                    r["prev_game_outs"] = prev_outs
            prev_d = cur_d
            prev_np = r.get("np")
            prev_outs = r.get("outs")

    per_season = Counter_int(out_games)

    return {
        "meta": {
            "source": "https://www.gameone.kr/league/schedule/playoff?lig_idx=146",
            "league": "원주시야구소프트볼협회",
            "lig_idx": LIG_IDX,
            "generated_at": now_kst(),
            "seasons": sorted({g["season"] for g in out_games}),
            "total_games": len(out_games),
            "total_bat_rows": len(out_bat),
            "total_pit_rows": len(out_pit),
            "games_per_season": per_season,
            "schema": "games_*.json / game_bat_*.json / game_pit_*.json 과 동일 필드명 + is_playoff=true, game_type='playoff'. 정규리그 데이터와 분리 저장(미합산).",
            "missing_boxscores": missing,
            "empty_boxscores": empty_boxscores,
            "empty_boxscore_note": "박스스코어 페이지에 타자/투수 표가 없는 경기(예: 몰수승 처리된 879309)는 게임 헤더만 기록하고 타격·투구 행은 생략",
            "parse_errors": parse_errors,
        },
        "validation": {
            "date_or_time_mismatch": date_mismatch,
            "team_name_mismatch": team_mismatch,
            "score_mismatch": score_mismatch,
            "missing_count": len(missing),
            "parse_error_count": len(parse_errors),
            "empty_boxscore_count": len(empty_boxscores),
            "date_mismatch_count": len(date_mismatch),
            "team_mismatch_count": len(team_mismatch),
            "score_mismatch_count": len(score_mismatch),
        },
        "games": out_games,
        "batting": out_bat,
        "pitching": out_pit,
    }


def Counter_int(games: list[dict[str, Any]]) -> dict[str, int]:
    c: dict[str, int] = defaultdict(int)
    for g in games:
        c[str(g["season"])] += 1
    return dict(sorted(c.items()))


# ---------------------------------------------------------------- status
def status() -> int:
    lists = sorted(CACHE_DIR.glob("list_*_p*.html"))
    boxes = sorted(CACHE_DIR.glob("box_*.html"))
    total_gids = 0
    if LIST_INDEX_PATH.exists():
        try:
            total_gids = len(json.loads(LIST_INDEX_PATH.read_text(encoding="utf-8")))
        except ValueError:
            total_gids = 0
    print(f"list files: {len(lists)}, box files: {len(boxes)}, parsed games: {total_gids}")
    if STATE_PATH.exists():
        print(STATE_PATH.read_text(encoding="utf-8"))
    return 0


# ---------------------------------------------------------------- main
def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--listings", action="store_true")
    ap.add_argument("--parse-listings", action="store_true")
    ap.add_argument("--boxscores", action="store_true")
    ap.add_argument("--build", action="store_true")
    ap.add_argument("--status", action="store_true")
    ap.add_argument("--max-seconds", type=float, default=0)
    ap.add_argument("--limit", type=int, default=0, help="--boxscores 이번 실행에서 최대 N건만 수집")
    args = ap.parse_args()

    if args.listings:
        return crawl_listings(args.max_seconds)
    if args.parse_listings:
        games = parse_all_listings()
        print(f"[parse-listings] games={len(games)} seasons={sorted({g['season'] for g in games})}")
        return 0
    if args.boxscores:
        return crawl_boxscores(args.max_seconds, args.limit)
    if args.build:
        return build_outputs()
    if args.status:
        return status()
    ap.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
