#!/usr/bin/env python3
"""WONJU.GG — 내 팀 경기 알림(Web Push) 발송 템플릿.

  · 저장된 구독(public.push_subscriptions)을 service_role 로 읽어,
    각 구독의 team_ids(북원 1 · 영서 1 · 최대 2팀)에 해당하는 2027 경기일정만 골라 알림을 보냅니다.
  · 비밀키는 환경변수에서만 읽습니다(코드·문서·깃에 절대 하드코딩하지 않습니다).
      SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
      VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
  · 예시:
      python3 scripts/send_web_push.py --dry-run
      python3 scripts/send_web_push.py --mode evening    # 전날 저녁 20:00 예약용
      python3 scripts/send_web_push.py --mode morning    # 당일 아침 07:30 예약용
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
SCHEDULE_PATH = ROOT / "public" / "data" / "games" / "schedule_upcoming.json"
SITE_URL = "https://wonju-gg.github.io/"
SCHEDULE_URL = f"{SITE_URL}?view=schedule"

STADIUM_LABEL = {
    "태장2구장": "태장 2구장",
    "태장3구장": "태장 3구장",
    "태장4구장": "태장 4구장",
}
WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"]


def env(name: str) -> str:
    value = (os.environ.get(name) or "").strip()
    if not value:
        raise SystemExit(f"환경변수 {name} 가 비어 있습니다. docs/web-push-supabase-setup.md 2단계를 확인하세요.")
    return value


def load_games() -> list[dict[str, Any]]:
    if not SCHEDULE_PATH.exists():
        return []
    try:
        data = json.loads(SCHEDULE_PATH.read_text(encoding="utf-8"))
    except Exception:
        return []
    games = data.get("games") if isinstance(data, dict) else []
    return [g for g in games if isinstance(g, dict) and g.get("status", "scheduled") == "scheduled"]


def date_label(date_str: str) -> str:
    try:
        y, m, d = (int(x) for x in date_str.split("-"))
        dt = datetime(y, m, d, tzinfo=KST)
        return f"{m}월 {d}일 ({WEEKDAYS[dt.weekday()]})"
    except Exception:
        return date_str


def game_matches_team(game: dict[str, Any], team_ids: list[str]) -> bool:
    ids = {str(t).strip() for t in team_ids if str(t).strip()}
    if not ids:
        return False
    home_id = str(game.get("home_club_id") or "").strip()
    away_id = str(game.get("away_club_id") or "").strip()
    home = str(game.get("home") or "").strip()
    away = str(game.get("away") or "").strip()
    return bool(ids & {home_id, away_id, home, away})


def team_name(game: dict[str, Any], team_id: str) -> str:
    if team_id == str(game.get("home_club_id") or "") or team_id == str(game.get("home") or ""):
        return str(game.get("home") or team_id)
    return str(game.get("away") or team_id)


def build_message(game: dict[str, Any], team_id: str, mode: str) -> dict[str, str]:
    home = str(game.get("home") or "")
    away = str(game.get("away") or "")
    my_name = team_name(game, team_id)
    opponent = away if home == my_name else home
    venue = home if home == my_name else away  # noqa: F841 (향후 홈/원정 표기용)
    time_str = str(game.get("time") or "")
    stadium = STADIUM_LABEL.get(str(game.get("stadium") or ""), str(game.get("stadium") or ""))
    when = date_label(str(game.get("date") or ""))
    day_word = "내일" if mode == "evening" else "오늘"
    title = f"⚾ {day_word} {my_name} 경기"
    body = f"{when} {time_str} · vs {opponent} · {stadium}"
    return {
        "title": title,
        "body": body,
        "url": SCHEDULE_URL,
        "tag": f"wonju-gg-{game.get('id') or game.get('date')}-{team_id}",
        "icon": "/icons/icon-192.png",
    }


def pick_target_date(today: datetime, mode: str) -> str:
    target = today if mode == "morning" else today + timedelta(days=1)
    return target.strftime("%Y-%m-%d")


def fetch_subscriptions(base_url: str, service_key: str) -> list[dict[str, Any]]:
    import requests

    res = requests.get(
        f"{base_url}/rest/v1/push_subscriptions",
        params={"select": "endpoint,p256dh,auth,team_ids"},
        headers={"apikey": service_key, "Authorization": f"Bearer {service_key}"},
        timeout=20,
    )
    if res.status_code == 404:
        return []
    res.raise_for_status()
    rows = res.json()
    return rows if isinstance(rows, list) else []


def delete_stale(endpoint: str, base_url: str, service_key: str) -> None:
    import requests

    try:
        requests.post(
            f"{base_url}/rest/v1/rpc/push_sub_delete",
            headers={
                "apikey": service_key,
                "Authorization": f"Bearer {service_key}",
                "Content-Type": "application/json",
            },
            json={"p_endpoint": endpoint},
            timeout=10,
        )
    except Exception:
        pass


def send_one(subscription_info: dict[str, Any], payload: dict[str, str], vapid_private_key: str, subject: str) -> bool:
    """pywebpush 로 1건 발송. 성공 True · 만료(404/410) False."""
    from pywebpush import WebPushException, webpush

    try:
        webpush(
            subscription_info=subscription_info,
            data=json.dumps(payload, ensure_ascii=False),
            vapid_private_key=vapid_private_key,
            vapid_claims={"sub": subject},
            ttl=6 * 60 * 60,
            timeout=15,
        )
        return True
    except WebPushException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (404, 410):
            return False
        print(f"  · 발송 실패({status}): {exc}", file=sys.stderr)
        return True  # 일시 오류 — 구독은 유지
    except Exception as exc:  # noqa: BLE001
        print(f"  · 발송 오류: {exc}", file=sys.stderr)
        return True


def main() -> int:
    parser = argparse.ArgumentParser(description="WONJU.GG 내 팀 경기 Web Push 발송")
    parser.add_argument("--mode", choices=["evening", "morning"], default="evening")
    parser.add_argument("--date", default="", help="대상 경기 날짜 YYYY-MM-DD (기본: 자동 계산)")
    parser.add_argument("--dry-run", action="store_true", help="발송 없이 대상만 출력")
    args = parser.parse_args()

    now = datetime.now(KST)
    target_date = args.date or pick_target_date(now, args.mode)
    games = [g for g in load_games() if str(g.get("date") or "") == target_date]

    if args.dry_run:
        print(f"[dry-run] mode={args.mode} · 대상 날짜 {target_date} · 예정 경기 {len(games)}건")
        for g in games:
            for team_id in (g.get("home_club_id"), g.get("away_club_id")):
                if team_id:
                    msg = build_message(g, str(team_id), args.mode)
                    print(f"  - {msg['title']} | {msg['body']}")
        if not games:
            print("  (대상 날짜에 예정 경기가 없습니다 — 실제 배치에서는 발송 0건으로 조용히 종료)")
        return 0

    if not games:
        print(f"대상 날짜 {target_date} 예정 경기 0건 → 발송 없음")
        return 0

    base_url = env("SUPABASE_URL").rstrip("/")
    service_key = env("SUPABASE_SERVICE_ROLE_KEY")
    vapid_private_key = env("VAPID_PRIVATE_KEY")
    subject = env("VAPID_SUBJECT")

    subscriptions = fetch_subscriptions(base_url, service_key)
    sent = 0
    skipped = 0
    for row in subscriptions:
        endpoint = str(row.get("endpoint") or "")
        p256dh = str(row.get("p256dh") or "")
        auth = str(row.get("auth") or "")
        team_ids = row.get("team_ids") or []
        if not endpoint or not p256dh or not auth or not isinstance(team_ids, list):
            skipped += 1
            continue
        mine_games = [g for g in games if game_matches_team(g, [str(t) for t in team_ids])]
        if not mine_games:
            skipped += 1
            continue
        my_team = next((str(t) for t in team_ids if game_matches_team(mine_games[0], [str(t)])), str(team_ids[0]))
        payload = build_message(mine_games[0], my_team, args.mode)
        ok = send_one({"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}}, payload, vapid_private_key, subject)
        if ok:
            sent += 1
        else:
            delete_stale(endpoint, base_url, service_key)
    print(f"발송 완료: {sent}건 · 대상 아님/만료 정리: {skipped}건 (구독 {len(subscriptions)}개)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
