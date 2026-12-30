#!/usr/bin/env python3
"""WONJU.GG — 내 팀 경기 일정 알림(Web Push) 발송 템플릿.

  · 알림은 오직 '내 팀 경기 일정 안내'만 보냅니다(경기 결과 알림 없음).
  · 기본 발송: 매주 화·금 09:00 (KST · cron '0 0 * * 2,5') — 다가오는 토요일 영서 · 일요일 북원 내 팀 경기 일정.
      기준 날짜(화요일이든 금요일이든)와 무관하게 다음 토·일요일을 찾는다(화 3/9 → 토 3/13 · 일 3/14).
      날짜 · 시간 · 태장 2·3·4구장 · 1루(홈)/3루(원정) · 상대 팀
  · 시즌 중(3~12월) 휴식 주: 이번 주말 예정 경기가 0건이거나 내 팀 경기만 0건이면
      `⚾ {팀명} 이번 주 경기 없음` 안내를 보냅니다.
  · 비시즌(1~2월): 발송 0건으로 조용히 종료합니다.
      시즌 판정은 기준일(실행일)이 아니라 **대상 주말(토·일)의 월만** 봅니다
      (예: 화 2026-12-29 실행 → 대상 주말 2027-01-02·01-03 → 비시즌 · 발송 0건).
  · 더그아웃 기준(확정): 홈팀(말공) = 1루 · 원정팀(초공) = 3루.
  · 비밀키는 환경변수에서만 읽습니다(코드·문서·깃에 절대 하드코딩하지 않습니다).
      SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
      VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
  · 예시:
      python3 scripts/send_web_push.py --dry-run
      python3 scripts/send_web_push.py            # 화·금 09:00 배치 실행
      python3 scripts/send_web_push.py --friday 2027-03-12   # 기준 날짜 지정(화요일이어도 OK · --date 별칭)
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
SCHEDULE_PATH = ROOT / "public" / "data" / "games" / "schedule_upcoming.json"
TEAM_RANKINGS_PATH = ROOT / "public" / "data" / "team_rankings_official.json"
CLUBS_PATH = ROOT / "public" / "data" / "games" / "clubs.json"
SITE_URL = "https://wonju-gg.github.io/"
SCHEDULE_URL = f"{SITE_URL}?view=schedule"
# 시즌 중(3~12월) · 비시즌(1~2월)
SEASON_MONTHS = range(3, 13)
NO_TEAM_NAME = "내 팀"

# Web Push 표준 푸시 서비스 호스트 화이트리스트 (SSRF · VAPID sub 유출 · tarpit DoS 방지)
ALLOWED_PUSH_EXACT_HOSTS = frozenset({
    "fcm.googleapis.com",
    "android.googleapis.com",
    "updates.push.services.mozilla.com",
    "push.services.mozilla.com",
})
ALLOWED_PUSH_HOST_SUFFIXES = (
    ".push.apple.com",
    ".notify.windows.com",
    ".push.services.mozilla.com",
    ".push.samsungosp.com",
)


def is_allowed_push_endpoint(endpoint: str) -> bool:
    """https:// 스킴 + 알려진 브라우저 Web Push 호스트만 허용한다."""
    ep = str(endpoint or "").strip()
    if len(ep) < 20 or len(ep) > 1000 or any(ch.isspace() for ch in ep):
        return False
    try:
        parsed = urlparse(ep)
    except ValueError:
        return False
    if parsed.scheme.lower() != "https":
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    if parsed.port not in (None, 443):
        return False
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        return False
    if host in ALLOWED_PUSH_EXACT_HOSTS:
        return True
    return any(host.endswith(suffix) and len(host) > len(suffix) for suffix in ALLOWED_PUSH_HOST_SUFFIXES)

STADIUM_LABEL = {
    "태장2구장": "태장 2구장",
    "태장3구장": "태장 3구장",
    "태장4구장": "태장 4구장",
}
WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"]

# 더그아웃 기준(확정): 홈팀(말공) = 1루 · 원정팀(초공) = 3루
DUGOUT_HOME = "1루(홈)"
DUGOUT_AWAY = "3루(원정)"


def env(name: str) -> str:
    value = (os.environ.get(name) or "").strip()
    if not value:
        raise SystemExit(
            f"환경변수 {name} 가 비어 있습니다. docs/web-push-supabase-setup.md 2단계를 확인하세요."
        )
    return value


def load_games(*, strict: bool = True) -> list[dict[str, Any]]:
    """schedule_upcoming.json 의 '예정(scheduled)' 경기만 — 결과 알림은 보내지 않는다.

    Fail-Closed(strict=True): 파일 누락 · JSON 손상 · 최상위/`games` 배열 누락이면
    빈 목록([])으로 폴백하지 않고 SystemExit(1) 로 중단한다 — 거짓 '경기 없음' 알림 오발송 차단.
    """

    def _fail(message: str) -> list[dict[str, Any]]:
        if strict:
            print(f"[fail-closed] {message} — 거짓 '경기 없음' 오발송을 막기 위해 중단합니다.", file=sys.stderr)
            raise SystemExit(1)
        return []

    if not SCHEDULE_PATH.exists():
        return _fail(f"일정 파일이 없습니다: {SCHEDULE_PATH}")
    try:
        data = json.loads(SCHEDULE_PATH.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        return _fail(f"일정 파일 JSON 파싱 실패: {exc}")
    if not isinstance(data, dict):
        return _fail("일정 파일 최상위가 객체가 아닙니다")
    games = data.get("games")
    if not isinstance(games, list):
        return _fail("일정 파일에 games 배열이 없습니다")
    out: list[dict[str, Any]] = []
    for g in games:
        if not isinstance(g, dict):
            continue
        if str(g.get("status") or "scheduled") != "scheduled":
            continue
        if g.get("home_score") is not None or g.get("away_score") is not None:
            continue
        out.append(g)
    return out


def parse_iso_date(value: str) -> date | None:
    try:
        y, m, d = (int(x) for x in value.split("-"))
        return date(y, m, d)
    except Exception:
        return None


def date_label(date_str: str) -> str:
    dt = parse_iso_date(date_str)
    if not dt:
        return date_str
    return f"{dt.month}월 {dt.day}일 ({WEEKDAYS[dt.weekday()]})"


def stadium_label(stadium: str) -> str:
    return STADIUM_LABEL.get(stadium, stadium)


def weekend_dates(base_date: date) -> tuple[str, str]:
    """기준 날짜(화·금 등 어느 요일이든) → 다가오는 토요일(영서) · 일요일(북원) 날짜.

    · 화~금 실행: 이번 주 토·일 (예: 화 2027-03-09 → 토 03-13 · 일 03-14)
    · 토요일 실행: 그날 토 · 다음 날 일
    · 일요일 실행: 다음 주 토요일 · 그 다음 날 일요일
    (기존 `base_date + 1일/2일` 방식은 화요일 실행 시 수·목요일을 가리키는 버그가 있었다.)
    """
    days_until_sat = (5 - base_date.weekday()) % 7  # 월=0 … 토=5
    sat = base_date + timedelta(days=days_until_sat)
    sun = sat + timedelta(days=1)
    return sat.strftime("%Y-%m-%d"), sun.strftime("%Y-%m-%d")


def weekend_in_season(base_date: date) -> bool:
    """대상 주말(토·일) 중 하나라도 3~12월이면 시즌 중 — 기준일(실행일)의 월은 보지 않는다.

    · 화 2026-12-29 실행 → 대상 주말 2027-01-02(토)·01-03(일) → False(비시즌 · 발송 0건)
    · 금 2026-12-25 실행 → 대상 주말 2026-12-26(토)·12-27(일) → True(시즌 중)
    """
    sat_s, sun_s = weekend_dates(base_date)
    sat = parse_iso_date(sat_s)
    sun = parse_iso_date(sun_s)
    return any(d is not None and d.month in SEASON_MONTHS for d in (sat, sun))


def load_team_names() -> dict[str, str]:
    """구독 team_ids(club_id 또는 팀명) → 표시 팀명 매핑.

    1) 최신 시즌 공식 팀 랭킹(`team_rankings_official.json`)의 팀명을 우선 사용한다
       (사이트 표기와 동일 — 예: 3085 → WOLVES).
    2) `clubs.json`의 club_id · latest_name · names_seen 별칭을 보조 매핑으로 더한다.
    3) 어느 쪽에도 없으면 호출부에서 `"내 팀"`으로 폴백한다.
    """
    index: dict[str, str] = {}
    try:
        ranks = json.loads(TEAM_RANKINGS_PATH.read_text(encoding="utf-8"))
        rows = ranks.get("offense") if isinstance(ranks, dict) else None
        if isinstance(rows, list):
            seasons = [int(r.get("season") or 0) for r in rows if isinstance(r, dict)]
            latest = max(seasons, default=0)
            for r in rows:
                if not isinstance(r, dict) or int(r.get("season") or 0) != latest:
                    continue
                cid = str(r.get("club_id") or "").strip()
                name = str(r.get("team") or "").strip()
                if cid and name:
                    index[cid] = name
    except Exception:
        pass
    try:
        clubs = json.loads(CLUBS_PATH.read_text(encoding="utf-8"))
        items = clubs.items() if isinstance(clubs, dict) else []
        for key, info in items:
            if not isinstance(info, dict):
                continue
            cid = str(info.get("club_id") or key).strip()
            latest = str(info.get("latest_name") or "").strip()
            display = index.get(cid) or latest
            if not display:
                continue
            if cid:
                index.setdefault(cid, display)
            for alias in [latest, *(info.get("names_seen") or [])]:
                a = str(alias or "").strip()
                if a:
                    index.setdefault(a, display)
    except Exception:
        pass
    return index


def resolve_team_name(team_id: str, team_names: dict[str, str] | None) -> str | None:
    tid = str(team_id or "").strip()
    if not tid or not team_names:
        return None
    name = team_names.get(tid)
    return name if name else None


def build_no_game_notification(
    team_ids: list[str],
    sat: str,
    sun: str,
    team_names: dict[str, str] | None = None,
) -> dict[str, str]:
    """시즌 중 휴식 주 '이번 주 경기 없음' 알림 1건.

    · 단일 팀: `⚾ {팀명} 이번 주 경기 없음` (매핑 불가면 `⚾ 내 팀 이번 주 경기 없음`)
    · 복수 팀: `⚾ 이번 주 내 팀 경기 없음`
    · 본문: `3월 13일 (토)·3월 14일 (일) 예정된 경기가 없어요. 푹 쉬세요!`
    """
    names: list[str] = []
    for tid in team_ids:
        name = resolve_team_name(tid, team_names) or NO_TEAM_NAME
        if name not in names:
            names.append(name)
    if len(names) == 1:
        title = f"⚾ {names[0]} 이번 주 경기 없음"
    else:
        title = "⚾ 이번 주 내 팀 경기 없음"
    return {
        "title": title,
        "body": f"{date_label(sat)}·{date_label(sun)} 예정된 경기가 없어요. 푹 쉬세요!",
        "url": SCHEDULE_URL,
        "tag": f"wonju-gg-weekend-none-{sat}",
        "icon": "/icons/icon-192.png",
    }


def is_weekend_target(game: dict[str, Any], sat: str, sun: str) -> bool:
    league = str(game.get("league") or "").strip()
    day = str(game.get("date") or "").strip()
    # 토·일 주말에 있으면 리그와 무관하게 대상 (우천 순연·연휴 요일 변경으로 토/일이 바뀌어도 놓치지 않는다)
    return league in ("yeongseo", "bukwon") and day in (sat, sun)


def _norm_team_key(name: str) -> str:
    return re.sub(r"[\s\-_.·()/]+", "", str(name or "").strip().lower())


def team_side_in_game(
    game: dict[str, Any],
    team_id: str,
    team_names: dict[str, str] | None = None,
) -> tuple[str, str, str] | None:
    """구독 team_id(club_id 또는 팀명)가 그 경기에 있으면 (팀명, 상대팀, 1루(홈)|3루(원정)) 반환.

    게시판 보완 일정처럼 home_club_id/away_club_id 가 비어 있는 경기에서도
    team_names(club_id→팀명) 폴백 + 정규화 팀명 비교로 오누락('경기 없음' 오발송)을 차단한다.
    """
    tid = str(team_id or "").strip()
    if not tid:
        return None
    home = str(game.get("home") or "").strip()
    away = str(game.get("away") or "").strip()
    home_id = str(game.get("home_club_id") or "").strip()
    away_id = str(game.get("away_club_id") or "").strip()
    if tid in (home, home_id):
        return home, away, DUGOUT_HOME
    if tid in (away, away_id):
        return away, home, DUGOUT_AWAY

    # 폴백: team_id 를 표시 팀명으로 환산 + 정규화 키 비교 (게시판 보완 경기 club_id 누락 대응)
    resolved = resolve_team_name(tid, team_names) or tid
    key = _norm_team_key(resolved)
    if key:
        if key == _norm_team_key(home):
            return home, away, DUGOUT_HOME
        if key == _norm_team_key(away):
            return away, home, DUGOUT_AWAY
    return None


def game_line(game: dict[str, Any], team_name: str, opponent: str, dugout: str) -> str:
    when = date_label(str(game.get("date") or ""))
    time_str = str(game.get("time") or "")
    stadium = stadium_label(str(game.get("stadium") or ""))
    return f"{when} {time_str} · {stadium} · {dugout} vs {opponent}"


def build_notification(
    games: list[dict[str, Any]],
    team_ids: list[str],
    sat: str,
    team_names: dict[str, str] | None = None,
) -> dict[str, str] | None:
    """구독 1개(팀 최대 2개)에 보낼 일정 알림 1건을 만든다. 해당 경기가 없으면 None.

    · 같은 (game_idx · 팀명 · 경기 줄) 중복은 1줄로 합친다 (club_id·팀명 이중 등록 대비).
    · tag 는 target 주말 토요일 기준 `wonju-gg-weekend-{sat}` 으로 통일.
    """
    entries: list[tuple[str, str]] = []  # (팀명, 경기 줄)
    seen_keys: set[tuple[Any, str, str]] = set()
    matched_names: list[str] = []
    for tid in team_ids:
        for game in games:
            hit = team_side_in_game(game, tid, team_names)
            if not hit:
                continue
            name, opponent, dugout = hit
            line = game_line(game, name, opponent, dugout)
            key = (game.get("game_idx"), name, line)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            if name not in matched_names:
                matched_names.append(name)
            entries.append((name, line))
    if not entries:
        return None
    multi = len(matched_names) > 1
    title = f"⚾ 이번 주말 {' · '.join(matched_names)} 경기 일정"
    lines = [f"{name} · {line}" if multi else line for name, line in entries]
    return {
        "title": title,
        "body": "\n".join(lines),
        "url": SCHEDULE_URL,
        "tag": f"wonju-gg-weekend-{sat}",
        "icon": "/icons/icon-192.png",
    }


def fetch_subscriptions(base_url: str, service_key: str, page_size: int = 1000) -> list[dict[str, Any]]:
    """구독 목록 조회 — requests.Session 재사용 + Range 헤더 페이지네이션 (1,000건 초과 대응)."""
    import requests

    headers = {"apikey": service_key, "Authorization": f"Bearer {service_key}"}
    session = requests.Session()
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    start = 0
    while True:
        end = start + page_size - 1
        res = session.get(
            f"{base_url}/rest/v1/push_subscriptions",
            params={"select": "endpoint,p256dh,auth,team_ids"},
            headers={**headers, "Range": f"{start}-{end}", "Range-Unit": "items"},
            timeout=20,
        )
        if res.status_code == 404:
            return []
        res.raise_for_status()
        batch = res.json()
        if not isinstance(batch, list):
            break
        added = 0
        for row in batch:
            if not isinstance(row, dict):
                continue
            ep = str(row.get("endpoint") or "")
            if ep and ep in seen:
                continue  # 서버가 Range 를 무시해도 중복 없이 안전하게 멈춘다
            if ep:
                seen.add(ep)
            rows.append(row)
            added += 1
        if len(batch) < page_size or added == 0:
            break
        start += page_size
    return rows


def delete_stale(endpoint: str, base_url: str, service_key: str) -> bool:
    """만료(404/410) 구독을 service_role 테이블 DELETE 로 직접 삭제한다.

    (push_sub_delete RPC 는 anon/authenticated 전용 GRANT 만 있어 service_role 호출 시
    403 permission denied 위험이 있으므로, service_role 이 직접 권한을 가진 테이블에 DELETE 한다.)
    """
    import requests

    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
    }
    try:
        res = requests.delete(
            f"{base_url}/rest/v1/push_subscriptions",
            params={"endpoint": f"eq.{endpoint}"},
            headers=headers,
            timeout=10,
        )
        status = getattr(res, "status_code", 200)
        if isinstance(status, int) and status >= 400:
            print(f"  · 만료 구독 삭제 실패(HTTP {status})", file=sys.stderr)
            return False
        return True
    except Exception as exc:  # noqa: BLE001
        print(f"  · 만료 구독 삭제 오류({type(exc).__name__})", file=sys.stderr)
        return False


def compute_ttl(sun: str, now: datetime | None = None) -> int:
    """동적 TTL — 대상 일요일 20:00 KST 까지 남은 초 (1시간 ~ 120시간으로 제한)."""
    now_dt = now or datetime.now(KST)
    sun_dt = parse_iso_date(sun)
    if sun_dt is None:
        return 120 * 3600
    end = datetime(sun_dt.year, sun_dt.month, sun_dt.day, 20, 0, 0, tzinfo=KST)
    ttl = int((end - now_dt).total_seconds())
    return max(3600, min(120 * 3600, ttl))


def send_one(
    subscription_info: dict[str, Any],
    payload: dict[str, str],
    vapid_private_key: str,
    subject: str,
    *,
    ttl: int = 120 * 60 * 60,
    topic: str | None = None,
) -> str:
    """pywebpush 로 1건 발송 — 3상태 반환: 'ok' | 'expired'(404/410 만료) | 'error'(그 외 실패)."""
    endpoint = str((subscription_info or {}).get("endpoint") or "")
    if not is_allowed_push_endpoint(endpoint):
        print("  · 허용되지 않은 푸시 endpoint 차단", file=sys.stderr)
        return "error"

    from pywebpush import WebPushException, webpush

    headers: dict[str, str] = {"Urgency": "high"}
    if topic:
        headers["Topic"] = topic[:32]
    try:
        webpush(
            subscription_info=subscription_info,
            data=json.dumps(payload, ensure_ascii=False),
            vapid_private_key=vapid_private_key,
            vapid_claims={"sub": subject},
            ttl=ttl,
            timeout=15,
            headers=headers,
        )
        return "ok"
    except WebPushException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (404, 410):
            return "expired"
        # 공개 GitHub Actions 로그에 구독자 endpoint URL 이 노출되지 않도록 상태 코드·예외 클래스만 기록
        print(f"  · 발송 실패(HTTP {status}, {type(exc).__name__})", file=sys.stderr)
        return "error"
    except Exception as exc:  # noqa: BLE001
        print(f"  · 발송 오류({type(exc).__name__})", file=sys.stderr)
        return "error"


def ping_supabase(base_url: str, service_key: str) -> bool:
    """비시즌(1~2월) Supabase 무료 프로젝트 7일 비활성 Pause 방지 — 1행 조회 1회 (실패 무시)."""
    try:
        import requests

        res = requests.get(
            f"{base_url}/rest/v1/push_subscriptions",
            params={"select": "endpoint", "limit": 1},
            headers={"apikey": service_key, "Authorization": f"Bearer {service_key}"},
            timeout=10,
        )
        print(f"[ping] 비시즌 Supabase 핑 — HTTP {getattr(res, 'status_code', '?')} (실패해도 무시)")
        return True
    except Exception as exc:  # noqa: BLE001
        print(f"[ping] 비시즌 Supabase 핑 실패(무시, {type(exc).__name__})", file=sys.stderr)
        return False


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WONJU.GG 내 팀 주말 경기 일정 Web Push (매주 화·금 09:00)")
    parser.add_argument(
        "--friday",
        "--date",
        dest="friday",
        default="",
        help="기준 날짜 YYYY-MM-DD (기본: 오늘 KST — 화·금 09:00 배치 · 어느 요일이든 다음 토·일요일 대상)",
    )
    parser.add_argument("--dry-run", action="store_true", help="발송 없이 대상만 출력")
    args = parser.parse_args(argv)

    now = datetime.now(KST)
    base_date = parse_iso_date(args.friday) if args.friday else now.date()
    if not base_date:
        raise SystemExit("--friday 날짜 형식은 YYYY-MM-DD 입니다.")
    sat, sun = weekend_dates(base_date)
    in_season = weekend_in_season(base_date)
    season_label = "시즌 중(3~12월)" if in_season else "비시즌(1~2월)"
    all_games = load_games()
    games = [g for g in all_games if is_weekend_target(g, sat, sun)]

    if args.dry_run:
        print(
            f"[dry-run] {base_date.isoformat()} ({WEEKDAYS[base_date.weekday()]}) 기준 · 화·금 09:00 배치 · 대상 주말 "
            f"토(영서) {sat} · 일(북원) {sun} · 예정 경기 {len(games)}건 · {season_label}"
        )
        if not in_season:
            print("  (비시즌 1~2월 — 실제 배치에서는 발송 0건으로 조용히 종료)")
            return 0
        for g in games:
            home_id = str(g.get("home_club_id") or g.get("home") or "")
            away_id = str(g.get("away_club_id") or g.get("away") or "")
            for tid in (home_id, away_id):
                hit = team_side_in_game(g, tid)
                if hit:
                    name, opponent, dugout = hit
                    print(f"  - {name}: {game_line(g, name, opponent, dugout)}")
        preview = build_no_game_notification([""], sat, sun)
        if not games:
            print("  (시즌 중 휴식 주 — 예정 경기 0건: 구독 기기 전체에 '이번 주 경기 없음' 알림 발송)")
            print(f"  · 알림 예시 — 제목: {preview['title']} / 본문: {preview['body']}")
        else:
            print("  · 이번 주말 경기가 없는 팀 구독자에게는 '이번 주 경기 없음' 안내가 발송됩니다")
            print(f"  · 경기 없음 알림 예시 — 제목: {preview['title']} / 본문: {preview['body']}")
        return 0

    if not in_season:
        # 비시즌(1~2월) Supabase 무료 프로젝트 7일 비활성 Pause 방지 — 환경변수가 있으면 가벼운 1회 핑 (실패 무시)
        ping_url = (os.environ.get("SUPABASE_URL") or "").strip()
        ping_key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
        if ping_url and ping_key:
            ping_supabase(ping_url.rstrip("/"), ping_key)
        print(f"비시즌(1~2월) 주말 {sat}(토·영서) / {sun}(일·북원) → 발송 0건 · 조용히 종료")
        return 0

    base_url = env("SUPABASE_URL").rstrip("/")
    service_key = env("SUPABASE_SERVICE_ROLE_KEY")
    vapid_private_key = env("VAPID_PRIVATE_KEY")
    subject = env("VAPID_SUBJECT")

    team_names = load_team_names()
    subscriptions = fetch_subscriptions(base_url, service_key)
    sent = 0
    no_game_sent = 0
    failed = 0
    skipped = 0
    expired_deleted = 0
    ttl = compute_ttl(sun, now)
    topic = f"wgg-{sat}"[:32]
    tasks: list[tuple[str, dict[str, Any], dict[str, str], bool]] = []
    for row in subscriptions:
        endpoint = str(row.get("endpoint") or "")
        p256dh = str(row.get("p256dh") or "")
        auth = str(row.get("auth") or "")
        team_ids = row.get("team_ids") or []
        if not endpoint or not p256dh or not auth or not isinstance(team_ids, list):
            skipped += 1
            continue
        if not is_allowed_push_endpoint(endpoint):
            skipped += 1
            continue
        tids = [str(t).strip() for t in team_ids if str(t or "").strip()]
        if not tids:
            skipped += 1
            continue
        payload = build_notification(games, tids, sat, team_names=team_names)
        is_no_game = False
        if not payload:
            payload = build_no_game_notification(tids, sat, sun, team_names)
            is_no_game = True
        sub_info = {"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}}
        tasks.append((endpoint, sub_info, payload, is_no_game))

    def _dispatch(item: tuple[str, dict[str, Any], dict[str, str], bool]) -> tuple[str, str, bool]:
        ep, sub_info, pl, no_game = item
        res = send_one(
            sub_info,
            pl,
            vapid_private_key,
            subject,
            ttl=ttl,
            topic=topic,
        )
        return ep, res, no_game

    if len(tasks) > 4:
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(_dispatch, tasks))
    else:
        results = [_dispatch(item) for item in tasks]

    for endpoint, result, is_no_game in results:
        if result == "ok":
            sent += 1
            if is_no_game:
                no_game_sent += 1
        elif result == "expired":
            # 404/410 Gone 만료 구독 → Supabase push_subscriptions 에서 자동 삭제
            if delete_stale(endpoint, base_url, service_key) is not False:
                expired_deleted += 1
        else:
            failed += 1
    print(
        f"일정 알림 발송 완료: {sent}건 (경기 없음 안내 {no_game_sent}건 포함) · 발송 실패 {failed}건 · "
        f"만료 삭제 {expired_deleted}건 · 대상 아님/만료 정리: {skipped}건 (구독 {len(subscriptions)}개)"
    )
    if sent == 0 and failed > 0:
        print(f"❌ 발송 성공 0건 · 실패 {failed}건 — 발송 실패로 종료합니다.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
