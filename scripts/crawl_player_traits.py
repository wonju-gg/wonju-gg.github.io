#!/usr/bin/env python3
"""
gameone.kr 라커룸에서 선수의 (투타 유형 + 소속팀 이력)만 순차/안전하게 수집한다.

원칙
- 단일 스레드 순차 요청 (병렬 금지)
- 요청 간 0.6~1.0초 지터 슬립
- 429 / 403 발생 시 즉시 중단 (exit 2)
- 5xx / 네트워크 오류가 연속 5회 이상이면 즉시 중단 (exit 2)
- 체크포인트: scripts/cache/player_traits.jsonl 에 매 건 append+flush,
  status 가 ok / not_found 인 player_id 는 다음 실행에서 건너뜀
- 저장 금지 필드: 선수출신 구분(비선출/선출/고출이상), 생년월일, 나이, 출신학교, 키, 몸무게 등
  -> 이름/투타/소속팀/상태 외에는 아무것도 저장하지 않는다.

사용
  python3 scripts/crawl_player_traits.py --limit 250 --max-seconds 250
  python3 scripts/crawl_player_traits.py --build
  python3 scripts/crawl_player_traits.py --stats
"""
from __future__ import annotations

import argparse
import html as html_lib
import json
import os
import random
import re
import ssl
import sys
import time
from pathlib import Path

import requests
from requests.adapters import HTTPAdapter

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "public" / "data"
CACHE_DIR = ROOT / "scripts" / "cache"
CACHE_PATH = CACHE_DIR / "player_traits.jsonl"
OUT_PATH = DATA_DIR / "player_traits.json"
STATS_PATH = CACHE_DIR / "player_traits_stats.json"

BASE_URL = "https://www.gameone.kr/locker/?group_code={}"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
HAND_MAP = {"우": "R", "좌": "L", "양": "S"}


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
            "Referer": "https://www.gameone.kr/",
        }
    )
    return s


# ---------------------------------------------------------------- parsing

def _strip_tags(s: str) -> str:
    s = re.sub(r"<[^>]+>", "", s)
    return html_lib.unescape(s).strip()


def _parse_hand_parts(hand_raw: str | None):
    """'우투좌타' -> ('R','L'), '우투' -> ('R', None), '우타' -> (None,'R')."""
    if not hand_raw:
        return None, None
    raw = hand_raw.strip()
    m = re.match(r"^([우좌양])투([우좌양])타$", raw)
    if m:
        return HAND_MAP[m.group(1)], HAND_MAP[m.group(2)]
    m = re.match(r"^([우좌양])투$", raw)
    if m:
        return HAND_MAP[m.group(1)], None
    m = re.match(r"^([우좌양])타$", raw)
    if m:
        return None, HAND_MAP[m.group(1)]
    return None, None


def _pick_hand_chip(chips: list[str]) -> str | None:
    for c in chips:
        t = c.strip()
        if re.match(r"^[우좌양]\s*투\s*([우좌양]\s*타)?$", t) or re.match(r"^[우좌양]\s*타$", t):
            return t
    return None


def _norm_date(s: str) -> str | None:
    m = re.search(r"(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})", s)
    if not m:
        return None
    return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"


def parse_locker(page: str):
    """라커룸 HTML -> dict(found, name, hand_raw, throws, bats, clubs)."""
    name = None
    m = re.search(r'class="lk-name"[^>]*>(.*?)<h2[^>]*>(.*?)</h2>', page, re.S)
    if m:
        name = _strip_tags(m.group(2))
    if not name:
        return None

    hand_raw = None
    m = re.search(r'<ul[^>]*class="lk-chips"[^>]*>(.*?)</ul>', page, re.S)
    if m:
        chips = [_strip_tags(x) for x in re.findall(r"<li[^>]*>(.*?)</li>", m.group(1), re.S)]
        chips = [c for c in chips if c]
        hand_raw = _pick_hand_chip(chips)
    throws, bats = _parse_hand_parts(hand_raw)

    clubs = []
    m = re.search(r'<ul[^>]*id="lkClubList"[^>]*>(.*?)</ul>', page, re.S)
    if m:
        for li in re.findall(r"<li[^>]*>(.*?)</li>", m.group(1), re.S):
            mid = re.search(r'/club/\?club_idx=(\d+)', li)
            if not mid:
                continue
            mname = re.search(r"<strong[^>]*>(.*?)</strong>", li, re.S)
            mreg = re.search(r"<em[^>]*>(.*?)</em>", li, re.S)
            clubs.append(
                {
                    "name": _strip_tags(mname.group(1)) if mname else "",
                    "club_id": mid.group(1),
                    "registered_at": _norm_date(_strip_tags(mreg.group(1))) if mreg else None,
                }
            )

    return {
        "found": True,
        "name": name,
        "hand_raw": hand_raw,
        "throws": throws,
        "bats": bats,
        "clubs": clubs,
    }


# ---------------------------------------------------------------- inputs

def load_players():
    """batter/pitcher seasons 에서 고유 player_id 목록을 뽑고 우선순위(2026 -> 과거)로 정렬."""
    players = {}
    for fn in ("batter_seasons.json", "pitcher_seasons.json"):
        with open(DATA_DIR / fn, encoding="utf-8") as f:
            rows = json.load(f)
        for r in rows:
            pid = r.get("player_id")
            if not pid:
                continue
            season = int(r.get("season") or 0)
            p = players.get(pid)
            if p is None:
                players[pid] = {
                    "player_id": pid,
                    "source_name": r.get("name"),
                    "max_season": season,
                    "seasons": {season},
                }
            else:
                if season >= p["max_season"]:
                    p["max_season"] = season
                    p["source_name"] = r.get("name") or p["source_name"]
                p["seasons"].add(season)
    order = sorted(
        players.values(),
        key=lambda p: (-p["max_season"], -len(p["seasons"]), p["source_name"] or "", p["player_id"]),
    )
    return order


def load_cache():
    """player_id 별 마지막 레코드."""
    cache = {}
    if CACHE_PATH.exists():
        with open(CACHE_PATH, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except json.JSONDecodeError:
                    continue
                pid = rec.get("player_id")
                if pid:
                    cache[pid] = rec
    return cache


def append_cache(rec: dict):
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    with open(CACHE_PATH, "a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        f.flush()


def record_from_parse(pid: str, parsed: dict) -> dict:
    return {
        "player_id": pid,
        "name": parsed["name"],
        "hand_raw": parsed["hand_raw"],
        "throws": parsed["throws"],
        "bats": parsed["bats"],
        "clubs": parsed["clubs"],
        "status": "ok",
        "http_status": 200,
    }


def not_found_record(pid: str, http_status: int) -> dict:
    return {
        "player_id": pid,
        "name": None,
        "hand_raw": None,
        "throws": None,
        "bats": None,
        "clubs": [],
        "status": "not_found",
        "http_status": http_status,
    }


# ---------------------------------------------------------------- crawl

class AbortCrawl(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def fetch_one(session: requests.Session, pid: str, sleep_lo: float, sleep_hi: float, log=print):
    """한 명 수집. 반환: rec (ok/not_found/error). 차단/연속실패는 AbortCrawl."""
    url = BASE_URL.format(pid)
    consecutive = 0
    last_status = None
    for attempt in range(3):
        try:
            r = session.get(url, timeout=25, allow_redirects=True)
        except requests.RequestException as e:
            consecutive += 1
            last_status = None
            log(f"[net_error] {pid} attempt {attempt + 1}: {type(e).__name__}: {str(e)[:120]}")
            if consecutive >= 5:
                raise AbortCrawl(f"네트워크 오류 연속 {consecutive}회: {e}")
            time.sleep(1.5 * (attempt + 1))
            continue

        code = r.status_code
        last_status = code
        if code in (403, 429):
            raise AbortCrawl(f"HTTP {code} 차단 응답 감지 (player_id={pid})")
        if 500 <= code < 600:
            consecutive += 1
            log(f"[http_{code}] {pid} attempt {attempt + 1}")
            if consecutive >= 5:
                raise AbortCrawl(f"5xx 연속 {consecutive}회 (마지막 HTTP {code})")
            time.sleep(1.5 * (attempt + 1))
            continue
        if code != 200:
            # 404 등: 미노출 처리 가능한 건은 not_found, 그 외 4xx 는 error
            if code == 404:
                return not_found_record(pid, code)
            return {
                "player_id": pid,
                "name": None,
                "hand_raw": None,
                "throws": None,
                "bats": None,
                "clubs": [],
                "status": "error",
                "http_status": code,
            }

        page = r.text
        parsed = parse_locker(page)
        if parsed is not None:
            return record_from_parse(pid, parsed)

        # 선수 정보 없음 -> 존재하지 않는 라커룸인지 확인
        if "라커룸이 존재하지 않습니다" in page or len(page) < 2000:
            return not_found_record(pid, code)
        # 예상치 못한 페이지 (점검 페이지 등)
        return {
            "player_id": pid,
            "name": None,
            "hand_raw": None,
            "throws": None,
            "bats": None,
            "clubs": [],
            "status": "error",
            "http_status": code,
        }

    return {
        "player_id": pid,
        "name": None,
        "hand_raw": None,
        "throws": None,
        "bats": None,
        "clubs": [],
        "status": "error",
        "http_status": last_status,
    }


def cmd_crawl(args):
    players = load_players()
    cache = load_cache()
    done = {pid for pid, rec in cache.items() if rec.get("status") in ("ok", "not_found")}
    todo = [p for p in players if p["player_id"] not in done]

    total = len(players)
    print(f"[start] unique players={total} cached_done={len(done)} todo={len(todo)}", flush=True)
    if not todo:
        print("[done] nothing to crawl", flush=True)
        return 0

    session = make_session()
    start = time.monotonic()
    processed = 0
    counts = {"ok": 0, "not_found": 0, "error": 0}
    last_pid = None

    try:
        for p in todo:
            if processed >= args.limit:
                break
            if time.monotonic() - start >= args.max_seconds:
                break
            pid = p["player_id"]
            rec = fetch_one(session, pid, args.sleep_lo, args.sleep_hi)
            append_cache(rec)
            processed += 1
            counts[rec["status"]] = counts.get(rec["status"], 0) + 1
            last_pid = pid
            if processed % 25 == 0:
                done_now = len(done) + sum(1 for _ in ())  # placeholder
                print(
                    f"[progress] this_run={processed} ok={counts['ok']} nf={counts['not_found']} err={counts['error']} "
                    f"elapsed={time.monotonic() - start:.0f}s last={pid[:10]}…",
                    flush=True,
                )
            time.sleep(random.uniform(args.sleep_lo, args.sleep_hi))
    except AbortCrawl as e:
        elapsed = time.monotonic() - start
        print(f"[ABORT] {e.reason} | this_run={processed} ok={counts['ok']} nf={counts['not_found']} err={counts['error']} elapsed={elapsed:.0f}s", flush=True)
        return 2

    elapsed = time.monotonic() - start
    cache2 = load_cache()
    done2 = sum(1 for rec in cache2.values() if rec.get("status") in ("ok", "not_found"))
    print(
        f"[batch_end] this_run={processed} ok={counts['ok']} nf={counts['not_found']} err={counts['error']} "
        f"elapsed={elapsed:.0f}s | cumulative_done={done2}/{total} remaining={total - done2} last={last_pid}",
        flush=True,
    )
    return 0


# ---------------------------------------------------------------- build / stats

def _order_index():
    return {p["player_id"]: i for i, p in enumerate(load_players())}


def build_final():
    players = load_players()
    cache = load_cache()
    order = {p["player_id"]: i for i, p in enumerate(players)}
    out = []
    for p in sorted(players, key=lambda x: order[x["player_id"]]):
        pid = p["player_id"]
        rec = cache.get(pid)
        if rec is None:
            continue
        item = {
            "player_id": pid,
            "name": rec.get("name"),
            "hand_raw": rec.get("hand_raw"),
            "throws": rec.get("throws"),
            "bats": rec.get("bats"),
            "clubs": rec.get("clubs") or [],
            "status": rec.get("status"),
        }
        if rec.get("status") != "ok" and rec.get("http_status") is not None:
            item["http_status"] = rec.get("http_status")
        out.append(item)
    return players, cache, out


def cmd_build(args):
    players, cache, out = build_final()
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    raw = OUT_PATH.stat().st_size
    import gzip

    gz = len(gzip.compress(open(OUT_PATH, "rb").read(), compresslevel=9))
    print(f"[build] wrote {OUT_PATH} records={len(out)}/{len(players)} bytes={raw} gzip_bytes={gz}")
    return 0


def compute_stats():
    players, cache, out = build_final()
    total = len(players)
    status_counts = {}
    hand_counts = {}
    throws_counts = {}
    bats_counts = {}
    club_players = {}
    club_names = {}
    multi_club = 0
    club_count_hist = {}
    for item in out:
        st = item["status"]
        status_counts[st] = status_counts.get(st, 0) + 1
        if st != "ok":
            continue
        h = item["hand_raw"] or "미기재"
        hand_counts[h] = hand_counts.get(h, 0) + 1
        t = item["throws"] or "null"
        b = item["bats"] or "null"
        throws_counts[t] = throws_counts.get(t, 0) + 1
        bats_counts[b] = bats_counts.get(b, 0) + 1
        clubs = item["clubs"]
        club_count_hist[len(clubs)] = club_count_hist.get(len(clubs), 0) + 1
        if len(clubs) >= 2:
            multi_club += 1
        for c in clubs:
            cid = c["club_id"]
            club_players[cid] = club_players.get(cid, 0) + 1
            club_names[cid] = c["name"]

    by_club = sorted(
        [{"club_id": cid, "name": club_names[cid], "players": n} for cid, n in club_players.items()],
        key=lambda x: (-x["players"], x["name"]),
    )
    missing = [p["player_id"] for p in players if p["player_id"] not in cache]
    stats = {
        "total_players": total,
        "records_in_final": len(out),
        "status": status_counts,
        "hand_raw_distribution": dict(sorted(hand_counts.items(), key=lambda x: -x[1])),
        "throws_distribution": throws_counts,
        "bats_distribution": bats_counts,
        "club_count_histogram": {str(k): v for k, v in sorted(club_count_hist.items())},
        "players_with_2plus_clubs": multi_club,
        "distinct_clubs": len(club_players),
        "clubs": by_club,
        "missing_players": len(missing),
    }
    return stats


def cmd_stats(args):
    stats = compute_stats()
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    with open(STATS_PATH, "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=2)
    print(json.dumps({k: v for k, v in stats.items() if k != "clubs"}, ensure_ascii=False, indent=2))
    print(f"[stats] wrote {STATS_PATH} (clubs={len(stats['clubs'])})")
    return 0


def cmd_validate(args):
    """검증 대상 2명 확인."""
    cache = load_cache()
    for pid in ("0LC8QKMP3NDB1ZJ5H92VGAYEOSTWI7X6", "62A4F5029B8E1699254D1EE0A650808A"):
        rec = cache.get(pid)
        print(pid, json.dumps(rec, ensure_ascii=False))
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=250)
    ap.add_argument("--max-seconds", type=float, default=250)
    ap.add_argument("--sleep-lo", type=float, default=0.6)
    ap.add_argument("--sleep-hi", type=float, default=1.0)
    ap.add_argument("--build", action="store_true")
    ap.add_argument("--stats", action="store_true")
    ap.add_argument("--validate", action="store_true")
    args = ap.parse_args()

    if args.build:
        sys.exit(cmd_build(args))
    if args.stats:
        sys.exit(cmd_stats(args))
    if args.validate:
        sys.exit(cmd_validate(args))
    sys.exit(cmd_crawl(args))


if __name__ == "__main__":
    main()
