#!/usr/bin/env python3
"""게임원 락커룸(구단 선수단 페이지)에서 구단 공식 임원(감독·단장)만 수집한다.

원칙
- 공개 페이지 `https://www.gameone.kr/club/info/player?club_idx={club_id}` 를 로그인 없이 순차 조회한다.
- 직책은 `감독` · `단장` 2개만 노출한다 (2026-12-30 사용자 지시: 총무 제거).
  페이지에는 총무·주장·마스터 등도 `<strong class="staff">` 로 있지만 저장하지 않는다.
- 저장 필드 화이트리스트: `role`(원문 그대로) · `name`(순수 이름) · `back_number`(있으면 문자열).
  전화번호·이메일·개인 ID·group_code·생년월일 등 민감정보는 절대 저장하지 않는다.
- 요청 간 0.2~0.35초 지터 슬립 · 429/403 이면 남은 팀 요청을 즉시 중단한다.
- 실패한 팀은 경고 로그만 남기고, 기존 `public/data/team_officers.json` 에 그 팀 데이터가 있으면 보존한다.
  (전체 배치를 깨뜨리지 않는 non-fatal 종료 — 기존 데이터가 있으면 일부 실패여도 exit 0)
- `MANUAL_OVERRIDES` 에 지정된 팀은 크롤링 결과와 무관하게 지정 임원만 노출한다 (2027 기준 수동 오버라이드).
  · WOLVES(3085): 2026-12-30 사용자 지시(감독 이준석 · 단장 김원섭)
  · 13팀: 2027 공식 참가신청 공지(post_idx=861235) 댓글 대조 결과(2026-12-31) — 락커룸 구데이터와 달라
    주간 배치가 재크롤링해도 되돌리지 않도록 보호한다.

사용
  python3 scripts/crawl_team_officers.py                # 최신 활성 시즌 전체 팀 갱신
  python3 scripts/crawl_team_officers.py --season 2027
  python3 scripts/crawl_team_officers.py --dry-run      # 파일 쓰지 않고 결과 요약만
  python3 scripts/crawl_team_officers.py --stats        # 기존 파일 집계만
  python3 scripts/crawl_team_officers.py --no-overrides # 수동 오버라이드 끄고 원문 그대로 (디버그)

출력
  - data/out/team_officers.json     (pretty)
  - public/data/team_officers.json  (compact)

  구조 예:
  {
    "updated_at": "2026-12-30T17:40:00+09:00",
    "season": 2026,
    "teams": {
      "3085": {
        "team_name": "WOLVES",
        "source": "manual_override_2027",
        "staff": [
          {"role": "감독", "name": "이준석", "back_number": "1"},
          {"role": "단장", "name": "김원섭", "back_number": "52"}
        ]
      }
    }
  }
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
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests
from requests.adapters import HTTPAdapter

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_DATA = ROOT / "public" / "data"
OUT_DIR = ROOT / "data" / "out"
OUT_PATH = OUT_DIR / "team_officers.json"
PUB_PATH = PUBLIC_DATA / "team_officers.json"
RANKINGS_PATH = PUBLIC_DATA / "team_rankings_official.json"
SCHEDULE_UPCOMING_PATH = PUBLIC_DATA / "games" / "schedule_upcoming.json"
EMBLEM_MANIFEST_PATH = ROOT / "public" / "emblems" / "manifest.json"

CLUB_PLAYER_URL = "https://www.gameone.kr/club/info/player?club_idx={club_id}"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
KST = timezone(timedelta(hours=9))

#: 요청 사이 대기(초) — 게임원 서버 rate-limit 예의
SLEEP_MIN_SEC = 0.2
SLEEP_MAX_SEC = 0.35
REQUEST_TIMEOUT_SEC = 25
#: 중단 트리거 HTTP 코드 (즉시 중단 후 기존 데이터 보존)
STOP_HTTP_CODES = (429, 403)

#: 저장·노출 대상 직책 (2026-12-30 사용자 확정: 총무 제거)
DISPLAY_ROLES: tuple[str, ...] = ("감독", "단장")
#: 저장 허용 필드 — 이 화이트리스트 외의 값은 절대 내보내지 않는다
ALLOWED_STAFF_KEYS = ("role", "name", "back_number")
#: 직책 정렬 우선순위 (앞일수록 위)
ROLE_PRIORITY = {"감독": 0, "단장": 1}
MAX_ROLE_LEN = 20
MAX_NAME_LEN = 30
SOURCE_CRAWL = "gameone_locker_room"

#: 2027 기준 수동 오버라이드
#:  ① WOLVES(3085) — 사용자 지시(2026-12-30):
#:     "2026년 기준인데 27년도 지금 울브스는 내가 알거든 감독 이준석, 단장 김원섭만 할 수 있게 해주세요 총무 제거"
#:     → 감독 이준석 · 단장 김원섭 2명만 노출.
#:  ② 13팀 — 사용자 지시(2026-12-31): "기존 락커룸 데이터하고 댓글 내용 확인해서 대조해서 일치하면 기존으로,
#:     변경 있으면 변경해서 넣어줘" → 2027 공식 참가신청 공지(post_idx=861235) 댓글의 단장·감독과
#:     락커룸 크롤링이 달랐던/비어 있던 13팀을 2027 공식 값으로 고정한다. 나머지 9팀(댓글=락커룸 일치)과
#:     미댓글 10팀은 기존 락커룸 데이터를 그대로 둔다.
#:     · 직책은 감독·단장만(총무 제외). 이름·직책만 저장하고 전화번호는 절대 저장하지 않는다.
#:     · back_number: 락커룸에 같은 이름이 이미 있으면 기존 등번호 유지, 새 이름은 2026 로스터
#:       `public/data/web/seasons/2026.json` 에서 같은 club_id + 같은 이름이 정확히 일치할 때만 그 값.
#:   게임원 락커룸이 2027 기준으로 정리되면 이 항목을 지우면 크롤링 원문으로 자동 복귀한다.
MANUAL_OVERRIDES: dict[str, dict[str, Any]] = {
    "3085": {
        "source": "manual_override_2027",
        "team_name": "WOLVES",
        "staff": [
            {"role": "감독", "name": "이준석", "back_number": "1"},
            {"role": "단장", "name": "김원섭", "back_number": "52"},
        ],
    },
    # ── 2027 참가신청 공식 댓글(post_idx=861235) 반영 13팀 ─────────────────────────
    "7990": {  # 영서 · 강원 풀베이스 (락커룸: 감독 김성호#55 · 단장 없음)
        "source": "manual_override_2027",
        "team_name": "강원 풀베이스",
        "staff": [
            {"role": "감독", "name": "정해창", "back_number": "5"},
            {"role": "단장", "name": "정해창", "back_number": "5"},
        ],
    },
    "3427": {  # 영서 · MSC 의대 (락커룸: 비어 있음)
        "source": "manual_override_2027",
        "team_name": "MSC 의대",
        "staff": [
            {"role": "감독", "name": "오창기", "back_number": "97"},
            {"role": "단장", "name": "오창기", "back_number": "97"},
        ],
    },
    "16776": {  # 영서 · 싹쓰리 야구단 (락커룸: 감독 이성모#11 · 단장 없음)
        "source": "manual_override_2027",
        "team_name": "싹쓰리 야구단",
        "staff": [
            {"role": "감독", "name": "이성주", "back_number": "10"},
            {"role": "단장", "name": "김태현", "back_number": "22"},
        ],
    },
    "42267": {  # 영서 · 파파특공대 (락커룸: 감독 김동민#25 · 단장 박혁순#16 유지)
        "source": "manual_override_2027",
        "team_name": "파파특공대",
        "staff": [
            {"role": "감독", "name": "조성신", "back_number": "74"},
            {"role": "단장", "name": "박혁순", "back_number": "16"},
        ],
    },
    "3290": {  # 북원 · 평창쉬리야구단 (락커룸: 비어 있음)
        "source": "manual_override_2027",
        "team_name": "평창쉬리야구단",
        "staff": [
            {"role": "감독", "name": "함호식", "back_number": "16"},
            {"role": "단장", "name": "김형규", "back_number": "33"},
        ],
    },
    "42133": {  # 북원 · 원주크레인스 (락커룸: 감독 박종윤#1 · 단장 임영민#2 유지)
        "source": "manual_override_2027",
        "team_name": "원주크레인스",
        "staff": [
            {"role": "감독", "name": "김진원", "back_number": "46"},
            {"role": "단장", "name": "임영민", "back_number": "2"},
        ],
    },
    "42204": {  # 북원 · SexyGuys (락커룸: 감독 구본웅#0 유지 · 단장 없음)
        "source": "manual_override_2027",
        "team_name": "SexyGuys",
        "staff": [
            {"role": "감독", "name": "구본웅", "back_number": "0"},
            {"role": "단장", "name": "최광준", "back_number": "2"},
        ],
    },
    "8091": {  # 영서 · ROTC 다이아몬즈 (락커룸: 단장 이창기#24 유지 · 감독 없음)
        "source": "manual_override_2027",
        "team_name": "ROTC 다이아몬즈",
        "staff": [
            {"role": "감독", "name": "황희중", "back_number": "7"},
            {"role": "단장", "name": "이창기", "back_number": "24"},
        ],
    },
    "39876": {  # 북원 · 노블레스 (락커룸: 감독 이장희#18 유지 · 단장 없음)
        "source": "manual_override_2027",
        "team_name": "노블레스",
        "staff": [
            {"role": "감독", "name": "이장희", "back_number": "18"},
            {"role": "단장", "name": "이석희", "back_number": "17"},
        ],
    },
    "19215": {  # 영서 · 명성S 야구단 (락커룸: 감독 김두산#17 · 단장 없음)
        "source": "manual_override_2027",
        "team_name": "명성S 야구단",
        "staff": [
            {"role": "감독", "name": "유웅선", "back_number": "2"},
            {"role": "단장", "name": "홍선호", "back_number": "41"},
        ],
    },
    "1435": {  # 북원 · 명성 야구단 (락커룸: 감독 김두산#17 · 단장 없음)
        "source": "manual_override_2027",
        "team_name": "명성 야구단",
        "staff": [
            {"role": "감독", "name": "임병선", "back_number": "47"},
            {"role": "단장", "name": "김형일", "back_number": "33"},
        ],
    },
    "37216": {  # 영서 · 원주 가디언즈 (락커룸: 감독 윤석영#22 유지 · 단장 곽경돈#17)
        "source": "manual_override_2027",
        "team_name": "원주 가디언즈",
        "staff": [
            {"role": "감독", "name": "윤석영", "back_number": "22"},
            {"role": "단장", "name": "이학수", "back_number": "63"},
        ],
    },
    "32698": {  # 북원 · GF로얄스 (락커룸: 감독 심정석#63 · 단장 김용근#47 유지)
        "source": "manual_override_2027",
        "team_name": "GF로얄스",
        "staff": [
            {"role": "감독", "name": "임성수", "back_number": "22"},
            {"role": "단장", "name": "김용근", "back_number": "47"},
        ],
    },
}


# ---------------------------------------------------------------- session

class _LegacySSLAdapter(HTTPAdapter):
    """gameone.kr 은 TLS 보안레벨 1이 필요하다 (기존 crawl_team_rankings.py 와 동일)."""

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


class CrawlError(RuntimeError):
    """팀 1곳 수집 실패 (status: HTTP 코드, 네트워크 오류면 0)."""

    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- parsing

def _strip_tags(raw: str) -> str:
    return re.sub(r"\s+", " ", html_lib.unescape(re.sub(r"<[^>]+>", " ", raw))).strip()


def _clean_text(raw: str, max_len: int) -> str:
    text = re.sub(r"\s+", " ", html_lib.unescape(str(raw or ""))).strip()
    return text[:max_len].strip()


def _role_priority(role: str) -> int:
    return ROLE_PRIORITY.get(role, len(ROLE_PRIORITY))


def sort_staff(staff: list[dict[str, str]]) -> list[dict[str, str]]:
    """감독 → 단장 순 (같은 직책은 원문 순서 유지)."""
    return sorted(staff, key=lambda o: _role_priority(o.get("role", "")))


def _whitelist_staff(officer: dict[str, Any]) -> dict[str, str] | None:
    """저장 허용 필드만 남긴다 — role·name 은 필수, back_number 는 숫자일 때만."""
    role = _clean_text(officer.get("role", ""), MAX_ROLE_LEN)
    name = _clean_text(officer.get("name", ""), MAX_NAME_LEN)
    if not role or not name:
        return None
    out: dict[str, str] = {"role": role, "name": name}
    num = str(officer.get("back_number") or "").strip()
    if num and re.fullmatch(r"\d{1,3}", num):
        out["back_number"] = num
    return out


def _parse_name_and_number(history_raw: str, info_dt_raw: str) -> tuple[str, str]:
    """`김원섭(52)` 형태(선수단 카드) 또는 `52.김원섭`(dl.info dt)에서 이름·등번호를 뽑는다."""
    # dl.history 안에는 dd 가 여러 개(이름·점수·WAR) — 첫 dd(순위 배지 + 이름)만 본다.
    first_dd = re.search(r'<dd[^>]*>(.*?)</dd>', history_raw, flags=re.S)
    target = first_dd.group(1) if first_dd else history_raw
    hist = re.sub(r'<span class="rank"[^>]*>.*?</span>', " ", target, flags=re.S)
    hist_text = _strip_tags(hist)
    m = re.search(r"^(.*?)\s*\(([^()]{1,4})\)\s*$", hist_text)
    if m and m.group(1).strip():
        name = m.group(1).strip()
        num = m.group(2).strip()
        return name, num if num.isdigit() else ""
    if hist_text:
        return hist_text, ""
    dt = _strip_tags(info_dt_raw)
    m = re.match(r"^(\d{1,3})\s*[.\s]\s*(.+)$", dt)
    if m:
        return m.group(2).strip(), m.group(1)
    return dt, ""


#: 선수 카드 한 장 = `<li>...</li>` 1블록. 정규식이 카드 경계를 넘어 다른 선수의 이름을 물지 않도록
#: `<li>` 안에서만 임원 태그와 이름을 찾는다. 선수 카드가 아닌 내비게이션 `<li>` 는 아래에서 거른다.
_LI_BLOCK_RE = re.compile(r"<li\b[^>]*>(.*?)</li>", re.S | re.I)
#: 선수 카드 판별 — `<div class="player ...">` 를 가진 `<li>` 만 선수 카드다.
_PLAYER_DIV_RE = re.compile(r'<div\b[^>]*\bclass\s*=\s*"[^"]*\bplayer\b[^"]*"', re.I)
#: 임원 직책 배지. 한 선수 카드 안에 직책이 **여러 개** 붙을 수 있다(예: 코치+감독, 단장+감독).
#: 기존처럼 첫 번째 `<strong class="staff">` 만 읽으면 뒤의 `감독` 이 통째로 누락된다(2026-12-30 버그).
_STAFF_RE = re.compile(
    r'<strong\b[^>]*\bclass\s*=\s*"[^"]*\bstaff\b[^"]*"[^>]*>(.*?)</strong>', re.S | re.I
)
_HISTORY_RE = re.compile(r'<dl class="history"[^>]*>(.*?)</dl>', re.S)
_INFO_DT_RE = re.compile(r'<dl class="info"[^>]*>.*?<dt[^>]*>(.*?)</dt>', re.S)
_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.S | re.I)


def parse_club_officers(page: str) -> dict[str, Any]:
    """구단 선수단 HTML → {team_name, staff:[{role,name,back_number?}]}.

    `<li>...</li>` 선수 카드 블록 단위로 파싱한다. 각 카드 안의 `<strong class="staff">` **전부**를
    읽어, 그 카드 안의 선수 이름·등번호(`dl.history` 첫 dd, 없으면 `dl.info dt`)에 1:1 로 붙인다.
    한 카드에 직책이 여러 개면(코치+감독, 단장+감독 등) 직책마다 항목을 하나씩 만든다.
    직책은 원문 그대로 보존한다(감독·단장만 남기는 필터는 `filter_display_roles` 에서 따로 한다).
    """
    page = page or ""
    m = _TITLE_RE.search(page)
    team_name = _clean_text(_strip_tags(m.group(1)), 60) if m else ""
    staff: list[dict[str, str]] = []
    seen: set[tuple[str, str, str]] = set()
    for item in _LI_BLOCK_RE.finditer(page):
        block = item.group(1)
        if not _PLAYER_DIV_RE.search(block):
            continue  # 내비게이션·탭 등 선수 카드가 아닌 <li>
        roles: list[str] = []
        for raw_role in _STAFF_RE.findall(block):
            role = _clean_text(_strip_tags(raw_role), MAX_ROLE_LEN)
            if role and role not in roles:
                roles.append(role)
        if not roles:
            continue
        hist_m = _HISTORY_RE.search(block)
        info_m = _INFO_DT_RE.search(block)
        name, num = _parse_name_and_number(
            hist_m.group(1) if hist_m else "", info_m.group(1) if info_m else ""
        )
        for role in roles:
            officer = _whitelist_staff({"role": role, "name": name, "back_number": num})
            if not officer:
                continue
            key = (officer["role"], officer["name"], officer.get("back_number", ""))
            if key in seen:
                continue
            seen.add(key)
            staff.append(officer)
    return {"team_name": team_name, "staff": staff}


def filter_display_roles(
    staff: list[dict[str, str]], roles: tuple[str, ...] = DISPLAY_ROLES
) -> list[dict[str, str]]:
    """노출 대상 직책(기본: 감독·단장)만 남기고 정렬한다."""
    allowed = set(roles)
    out: list[dict[str, str]] = []
    for raw in staff:
        clean = _whitelist_staff(raw)
        if clean and clean["role"] in allowed:
            out.append(clean)
    return sort_staff(out)


# ---------------------------------------------------------------- teams

def _latest_ranking_season(rankings: dict[str, Any]) -> int | None:
    seasons = [int(s) for s in (rankings.get("meta") or {}).get("seasons") or [] if str(s).isdigit()]
    return max(seasons) if seasons else None


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001 - 없거나 깨졌으면 없는 것으로 본다
        return None


def resolve_active_season(season: int | None = None) -> int:
    """대상 시즌 — 명시값이 없으면 공식 랭킹·일정·엠블럼 manifest 중 가장 최근 시즌(없으면 2026)."""
    if season:
        return int(season)
    candidates: list[int] = []
    rankings = _read_json(RANKINGS_PATH)
    if isinstance(rankings, dict):
        latest = _latest_ranking_season(rankings)
        if latest:
            candidates.append(latest)
    # 새 시즌 일정이 실제로 들어와 있으면(경기 1건 이상) 그 시즌을 최신 활성 시즌으로 본다.
    # (schedule_upcoming 은 비시즌에도 빈 games 로 미리 생성되므로 빈 일정은 후보에서 제외)
    sched = _read_json(SCHEDULE_UPCOMING_PATH)
    if (
        isinstance(sched, dict)
        and sched.get("games")
        and str(sched.get("season") or "").isdigit()
    ):
        candidates.append(int(sched["season"]))
    if not candidates:
        manifest = _read_json(EMBLEM_MANIFEST_PATH)
        if isinstance(manifest, dict):
            if str(manifest.get("season") or "").isdigit():
                candidates.append(int(manifest["season"]))
            for s in manifest.get("seasons") or []:
                if str(s).isdigit():
                    candidates.append(int(s))
    return max(candidates) if candidates else 2026


def resolve_active_teams(season: int) -> dict[str, str]:
    """활성 팀 목록(club_id → 팀명).

    출처(우선순위): ① 공식 팀 랭킹 해당 시즌 행 ② 일정(schedule_upcoming) 경기의 club_id
    ③ 팀 엠블럼 manifest(해당 시즌 포함 시).
    """
    teams: dict[str, str] = {}

    rankings = _read_json(RANKINGS_PATH)
    if isinstance(rankings, dict):
        for category in ("offense", "defense"):
            for row in rankings.get(category) or []:
                try:
                    if int(row.get("season")) != season:
                        continue
                except (TypeError, ValueError):
                    continue
                cid = str(row.get("club_id") or "").strip()
                name = str(row.get("team") or "").strip()
                if cid.isdigit() and cid not in teams:
                    teams[cid] = name

    sched = _read_json(SCHEDULE_UPCOMING_PATH)
    if isinstance(sched, dict) and str(sched.get("season")) == str(season):
        for game in sched.get("games") or []:
            for id_key, name_key in (
                ("home_club_id", "home_team"),
                ("away_club_id", "away_team"),
            ):
                cid = str(game.get(id_key) or "").strip()
                if not cid.isdigit():
                    continue
                name = str(game.get(name_key) or game.get(id_key.replace("_id", "")) or "").strip()
                if cid not in teams:
                    teams[cid] = name

    manifest = _read_json(EMBLEM_MANIFEST_PATH)
    if isinstance(manifest, dict):
        seasons = {str(s) for s in manifest.get("seasons") or []}
        if str(manifest.get("season")) == str(season) or str(season) in seasons:
            clubs = manifest.get("clubs") if isinstance(manifest.get("clubs"), dict) else {}
            for cid, info in clubs.items():
                cid_s = str(cid).strip()
                if cid_s.isdigit() and cid_s not in teams:
                    teams[cid_s] = str((info or {}).get("name") or "").strip()

    return teams


# ---------------------------------------------------------------- crawl

def crawl_team(session: requests.Session, club_id: str) -> dict[str, Any]:
    """한 팀 선수단 페이지를 조회·파싱한다. 실패 시 CrawlError 를 던진다."""
    try:
        res = session.get(CLUB_PLAYER_URL.format(club_id=club_id), timeout=REQUEST_TIMEOUT_SEC)
    except requests.RequestException as exc:
        raise CrawlError(f"network {type(exc).__name__}") from exc
    if res.status_code != 200:
        raise CrawlError(f"HTTP {res.status_code}", res.status_code)
    res.encoding = res.encoding or "utf-8"
    return parse_club_officers(res.text)


def _team_entry(team_name: str, staff: list[dict[str, str]], source: str) -> dict[str, Any]:
    return {"team_name": team_name, "source": source, "staff": sort_staff(staff)}


def _normalize_existing(payload: Any) -> dict[str, Any]:
    """기존 파일에서 {팀: entry} 만 읽어 보존용으로 정리한다(손상된 항목·비노출 직책 무시)."""
    if not isinstance(payload, dict):
        return {}
    teams = payload.get("teams")
    if not isinstance(teams, dict):
        return {}
    out: dict[str, Any] = {}
    for cid, entry in teams.items():
        if not isinstance(entry, dict):
            continue
        staff = filter_display_roles([raw for raw in entry.get("staff") or [] if isinstance(raw, dict)])
        out[str(cid)] = _team_entry(
            str(entry.get("team_name") or "").strip(),
            staff,
            str(entry.get("source") or SOURCE_CRAWL),
        )
    return out


def apply_manual_overrides(
    teams: dict[str, Any],
    team_names: dict[str, str] | None = None,
    overrides: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """`MANUAL_OVERRIDES` 에 지정된 팀은 크롤링 결과를 무시하고 지정 임원만 남긴다."""
    table = MANUAL_OVERRIDES if overrides is None else overrides
    for cid, spec in table.items():
        if cid not in teams and team_names is not None and cid not in team_names:
            continue  # 이번 활성 팀 목록에 없는 팀에는 오버라이드를 만들지 않는다
        staff = filter_display_roles([x for x in spec.get("staff") or [] if isinstance(x, dict)])
        existing = teams.get(cid) if isinstance(teams.get(cid), dict) else {}
        name = (
            str(spec.get("team_name") or "").strip()
            or str(existing.get("team_name") or "").strip()
            or str((team_names or {}).get(cid) or "").strip()
        )
        teams[cid] = _team_entry(name or "WOLVES", staff, str(spec.get("source") or "manual_override"))
    return teams


def build_payload(
    season: int,
    teams: dict[str, Any],
    updated_at: str | None = None,
) -> dict[str, Any]:
    ordered = {cid: teams[cid] for cid in sorted(teams, key=lambda x: (len(x), x))}
    return {
        "updated_at": updated_at or datetime.now(KST).isoformat(timespec="seconds"),
        "season": int(season),
        "teams": ordered,
    }


def summarize(payload: dict[str, Any]) -> dict[str, Any]:
    teams = payload.get("teams") if isinstance(payload.get("teams"), dict) else {}
    counts = {role: 0 for role in DISPLAY_ROLES}
    with_any = 0
    for entry in teams.values():
        roles = {str(o.get("role")) for o in (entry or {}).get("staff") or [] if isinstance(o, dict)}
        hit = False
        for role in counts:
            if role in roles:
                counts[role] += 1
                hit = True
        if hit:
            with_any += 1
    out: dict[str, Any] = {"teams": len(teams)}
    out.update(counts)
    out["any"] = with_any
    return out


def crawl_all(
    season: int | None = None,
    *,
    session: requests.Session | None = None,
    use_overrides: bool = True,
    log: Any = None,
) -> tuple[dict[str, Any], dict[str, int]]:
    """전체 팀 순차 크롤링 → payload 와 통계(성공·실패·보존·중단)."""
    say = log or (lambda msg: print(msg, flush=True))
    target_season = resolve_active_season(season)
    team_names = resolve_active_teams(target_season)
    existing = _normalize_existing(_read_json(PUB_PATH) or _read_json(OUT_PATH))

    sess = session or make_session()
    teams: dict[str, Any] = {}
    stats = {"total": len(team_names), "ok": 0, "fail": 0, "preserved": 0, "aborted": 0}
    failures: list[str] = []
    aborted = False

    for idx, (cid, registry_name) in enumerate(sorted(team_names.items(), key=lambda kv: int(kv[0]))):
        if aborted:
            stats["fail"] += 1
            stats["aborted"] += 1
            if cid in existing:
                teams[cid] = existing[cid]
                stats["preserved"] += 1
            continue
        if idx > 0:
            time.sleep(random.uniform(SLEEP_MIN_SEC, SLEEP_MAX_SEC))
        try:
            parsed = crawl_team(sess, cid)
            staff = filter_display_roles(parsed["staff"])
            team_name = parsed["team_name"] or registry_name or cid
            teams[cid] = _team_entry(team_name, staff, SOURCE_CRAWL)
            stats["ok"] += 1
        except Exception as exc:  # noqa: BLE001 - 팀 하나 실패가 전체를 깨지 않게
            stats["fail"] += 1
            failures.append(f"{cid} {exc}")
            say(f"⚠️ [club_idx={cid}] 수집 실패: {exc}")
            if getattr(exc, "status", 0) in STOP_HTTP_CODES:
                aborted = True
                say(f"⚠️ HTTP {getattr(exc, 'status', 0)} 감지 — 남은 팀 요청 중단(기존 데이터 보존)")
            if cid in existing:
                teams[cid] = existing[cid]
                stats["preserved"] += 1

    if use_overrides:
        teams = apply_manual_overrides(teams, team_names)

    if failures:
        say(
            f"⚠️ 실패 {stats['fail']}팀(보존 {stats['preserved']}): {', '.join(failures[:8])}"
            + (" …" if len(failures) > 8 else "")
        )

    if not teams and existing:
        teams = existing  # 전멸 시 기존 데이터 보존
    payload = build_payload(target_season, teams)
    return payload, stats


def save_payload(payload: dict[str, Any]) -> bool:
    """변경이 없으면 noop(파일 유지, updated_at 도 보존). 있으면 pretty + compact 원자적 저장."""
    existing = _read_json(PUB_PATH)
    if (
        isinstance(existing, dict)
        and str(existing.get("season")) == str(payload.get("season"))
        and existing.get("teams") == payload.get("teams")
        and PUB_PATH.exists()
        and OUT_PATH.exists()
    ):
        return False
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    PUBLIC_DATA.mkdir(parents=True, exist_ok=True)
    pretty = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    compact = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    for path, text in ((OUT_PATH, pretty), (PUB_PATH, compact)):
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, path)
    return True


def print_summary(payload: dict[str, Any], stats: dict[str, int] | None = None) -> None:
    s = summarize(payload)
    extra = ""
    if stats:
        extra = f" · 성공 {stats['ok']} · 실패 {stats['fail']}(보존 {stats['preserved']})"
    print(
        f"✅ team_officers: 시즌 {payload['season']} · 총 {s['teams']}팀{extra}"
        f" · 감독 {s['감독']}팀 · 단장 {s['단장']}팀 (감독·단장 보유 {s['any']}팀)",
        flush=True,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="게임원 락커룸 구단 임원(감독·단장) 크롤러")
    parser.add_argument("--season", type=int, default=None, help="대상 시즌(기본: 최신 활성 시즌)")
    parser.add_argument("--dry-run", action="store_true", help="파일 쓰지 않고 요약만")
    parser.add_argument("--stats", action="store_true", help="기존 team_officers.json 집계만")
    parser.add_argument("--no-overrides", action="store_true", help="MANUAL_OVERRIDES 무시(디버그)")
    args = parser.parse_args(argv)

    if args.stats:
        doc = _read_json(PUB_PATH) or _read_json(OUT_PATH)
        if not isinstance(doc, dict):
            print("team_officers.json 없음", file=sys.stderr)
            return 1
        print_summary(doc)
        for cid, entry in (doc.get("teams") or {}).items():
            names = ", ".join(
                f"{o.get('role')} {o.get('name')}"
                + (f"({o.get('back_number')})" if o.get("back_number") else "")
                for o in entry.get("staff") or []
            )
            print(f"  {cid} {entry.get('team_name')}: {names or '(없음)'}")
        return 0

    payload, stats = crawl_all(args.season, use_overrides=not args.no_overrides)
    print_summary(payload, stats)
    if args.dry_run:
        print("[dry-run] 파일 쓰지 않음")
        return 0
    if not payload.get("teams"):
        if _read_json(PUB_PATH) is None:
            print("❌ 수집된 팀이 없고 기존 데이터도 없습니다.", file=sys.stderr)
            return 1
        print("⚠️ 수집된 팀이 없어 기존 team_officers.json 을 그대로 유지합니다.")
        return 0
    changed = save_payload(payload)
    print(
        "✅ 저장 완료: data/out/team_officers.json · public/data/team_officers.json"
        if changed
        else "[noop] 변경 없음 — 기존 파일 유지"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
