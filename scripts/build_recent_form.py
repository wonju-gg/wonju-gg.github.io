#!/usr/bin/env python3
"""선수 프로필 `최근 5경기 폼` 경량 JSON 빌더 (2026-12-26).

프로필의 `최근 5경기 폼` 카드가 쓰는 **최신 시즌 최근 최대 5경기** 데이터를 만든다.

  입력
    · public/data/web/seasons/{연도}.json  — 선수의 최신 시즌·주 소속(club_id·리그·팀) 판정
        (프론트 `groupBatterSeasons` / `groupPitcherSeasons` 와 같은 정렬:
         연도 내림차순 → 경기 수(g) 내림차순 → 타석(pa) / 아웃(outs) 내림차순)
    · data/out/games/games_{연도}.json     — 경기 날짜·상대·점수·팀 결과
    · data/out/games/game_bat_{연도}.json  — 타자 경기별 기록
    · data/out/games/game_pit_{연도}.json  — 투수 경기별 기록

  출력
    · public/data/games/recent_form/{연도}.json
      {"meta": {...}, "players": {"<선수ID>": {"b": {"lg","team","g":[[...],...]},
                                               "p": {"lg","team","g":[[...],...]}}}}

  규칙
    · 정규리그만 · 2010 시즌 제외 · 몰수/기권(is_forfeit_candidate) 경기 제외 (사이트 공통 기준)
    · 각 선수·역할(타자/투수)의 **최신 시즌 주 소속** 경기만, 최근 날짜순 최대 5경기
    · 기존 수치·계산식은 전혀 바꾸지 않는다(새 파일만 추가).
    · player-aliases.json 을 원천 레코드·경기 레코드 양쪽에 적용해 프론트 선수 ID와 맞춘다.

Usage:
    python3 scripts/build_recent_form.py
"""

from __future__ import annotations

import json
import os
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
WEB_SEASONS_DIR = ROOT / "public" / "data" / "web" / "seasons"
OUT_GAMES_DIR = ROOT / "data" / "out" / "games"
PUB_GAMES_DIR = ROOT / "public" / "data" / "games"
OUT_DIR = PUB_GAMES_DIR / "recent_form"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"

KST = timezone(timedelta(hours=9))
EXCLUDED_SEASONS = {2010}
MAX_GAMES = 5

BAT_FIELDS = ["date", "opp", "ts", "os", "res", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb"]
BAT_KEYS = BAT_FIELDS[5:]
PIT_FIELDS = ["date", "opp", "ts", "os", "res", "outs", "h", "r", "er", "bb", "hbp", "so", "hr", "bf", "np", "presult"]
PIT_KEYS = PIT_FIELDS[5:15]


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def load_aliases() -> dict[str, str]:
    if not ALIAS_PATH.exists():
        return {}
    try:
        data = load_json(ALIAS_PATH)
        return {str(k): str(v) for k, v in (data.get("aliases") or {}).items()}
    except Exception:  # noqa: BLE001
        return {}


def web_season_files() -> list[tuple[int, Path]]:
    out: list[tuple[int, Path]] = []
    if not WEB_SEASONS_DIR.exists():
        return out
    for fp in sorted(WEB_SEASONS_DIR.glob("*.json")):
        stem = fp.stem
        if len(stem) == 4 and stem.isdigit():
            year = int(stem)
            if year in EXCLUDED_SEASONS:
                continue
            out.append((year, fp))
    return out


def primary_season_records(
    records_by_player: dict[str, list[dict[str, Any]]], volume_key: str
) -> dict[str, dict[str, Any]]:
    """선수별 최신 시즌 주 소속 레코드 1개 (프론트 seasons[0] 과 같은 정렬)."""
    out: dict[str, dict[str, Any]] = {}
    for pid, recs in records_by_player.items():
        ordered = sorted(
            recs,
            key=lambda r: (
                -int(r.get("season") or 0),
                -int(r.get("g") or 0),
                -int(r.get(volume_key) or 0),
            ),
        )
        if ordered:
            out[pid] = ordered[0]
    return out


def build() -> dict[int, dict[str, Any]]:
    aliases = load_aliases()

    def resolve(pid: Any) -> str:
        key = str(pid or "")
        return aliases.get(key, key)

    season_files = web_season_files()
    if not season_files:
        raise RuntimeError("public/data/web/seasons/{연도}.json 이 없습니다 — build_web_bundles.py 를 먼저 실행하세요.")

    b_records_by_player: dict[str, list[dict[str, Any]]] = defaultdict(list)
    p_records_by_player: dict[str, list[dict[str, Any]]] = defaultdict(list)
    available_years: set[int] = set()
    for year, fp in season_files:
        payload = load_json(fp)
        for rec in payload.get("b") or []:
            pid = resolve(rec.get("player_id"))
            if not pid:
                continue
            b_records_by_player[pid].append(rec)
        for rec in payload.get("p") or []:
            pid = resolve(rec.get("player_id"))
            if not pid:
                continue
            p_records_by_player[pid].append(rec)
        available_years.add(year)

    b_primary = primary_season_records(b_records_by_player, "pa")
    p_primary = primary_season_records(p_records_by_player, "outs")

    # 연도별 결과: players[year][pid][role] = {"lg","team","g":[...]}
    players: dict[int, dict[str, dict[str, Any]]] = defaultdict(dict)

    games_cache: dict[int, dict[int, dict[str, Any]]] = {}
    rows_cache: dict[tuple[int, str], list[dict[str, Any]]] = {}

    def get_games(year: int) -> dict[int, dict[str, Any]]:
        if year not in games_cache:
            fp = OUT_GAMES_DIR / f"games_{year}.json"
            games_cache[year] = {int(g["game_idx"]): g for g in load_json(fp)} if fp.exists() else {}
        return games_cache[year]

    def get_rows(year: int, role: str) -> list[dict[str, Any]]:
        key = (year, role)
        if key not in rows_cache:
            prefix = "bat" if role == "b" else "pit"
            fp = OUT_GAMES_DIR / f"game_{prefix}_{year}.json"
            rows_cache[key] = load_json(fp) if fp.exists() else []
        return rows_cache[key]

    def build_role(role: str, primary_map: dict[str, dict[str, Any]], keys: list[str]) -> None:
        by_year_club: dict[tuple[int, str], list[tuple[str, str]]] = defaultdict(list)
        for pid, rec in primary_map.items():
            year = int(rec.get("season") or 0)
            if not year or year in EXCLUDED_SEASONS or year not in available_years:
                continue
            club = str(rec.get("club_id") or "")
            by_year_club[(year, club)].append((pid, str(rec.get("league_name") or ""), str(rec.get("team") or "")))

        assigned: dict[int, dict[str, dict[str, Any]]] = defaultdict(dict)
        for (year, club), targets in by_year_club.items():
            games = get_games(year)
            rows = get_rows(year, role)
            by_pid: dict[str, list[tuple[dict[str, Any], dict[str, Any], bool]]] = defaultdict(list)
            for r in rows:
                g = games.get(int(r.get("game_idx") or 0))
                if not g or g.get("is_forfeit_candidate"):
                    continue
                is_home = r.get("side") == "home"
                own_club = str(g.get("home_club_id") if is_home else g.get("away_club_id"))
                if own_club != club or str(r.get("club_id") or "") != club:
                    continue
                by_pid[resolve(r.get("player_id"))].append((g, r, is_home))

            for pid, league, team in targets:
                items = by_pid.get(pid) or []
                if not items:
                    continue
                items.sort(
                    key=lambda t: (
                        str(t[0].get("game_date") or t[0].get("date_mmdd") or ""),
                        str(t[0].get("time") or ""),
                        int(t[0].get("game_idx") or 0),
                    )
                )
                recent = list(reversed(items[-MAX_GAMES:]))
                g_rows: list[list[Any]] = []
                for g, r, is_home in recent:
                    date_raw = str(g.get("game_date") or "")
                    date_txt = date_raw[5:].replace("-", ".") if len(date_raw) >= 10 else str(g.get("date_mmdd") or "")
                    home_score = g.get("home_score")
                    away_score = g.get("away_score")
                    if home_score is not None and away_score is not None:
                        ts = int(home_score if is_home else away_score)
                        os_ = int(away_score if is_home else home_score)
                    else:
                        ts = None
                        os_ = None
                    opp = str((g.get("away_name") if is_home else g.get("home_name")) or "")
                    res = str((g.get("home_result") if is_home else g.get("away_result")) or "")
                    stats = [int(r.get(k) or 0) for k in PIT_KEYS] if role == "p" else [int(r.get(k) or 0) for k in keys]
                    row: list[Any] = [date_txt, opp, ts, os_, res, *stats]
                    if role == "p":
                        row.append(str(r.get("result") or ""))
                    g_rows.append(row)
                assigned[year][pid] = {"lg": league, "team": team, "g": g_rows}

        for year, entries in assigned.items():
            for pid, entry in entries.items():
                players[year].setdefault(pid, {})[role] = entry

    build_role("b", b_primary, BAT_KEYS)
    build_role("p", p_primary, PIT_KEYS)
    return players


def main() -> int:
    players_by_year = build()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # 이전에 만들어진 연도 파일 중 더 이상 없는 연도는 제거(같은 폴더는 이 스크립트 전용)
    produced: set[int] = set()
    now = datetime.now(KST).isoformat(timespec="seconds")
    total_bytes = 0
    for year in sorted(players_by_year):
        players = players_by_year[year]
        if not players:
            continue
        payload = {
            "meta": {
                "version": 1,
                "generatedAt": now,
                "season": year,
                "maxGames": MAX_GAMES,
                "scope": "정규리그 최근 최대 5경기 · 몰수/기권 경기 제외 · 2010 시즌 제외",
                "fields": {"b": BAT_FIELDS, "p": PIT_FIELDS},
                "teams": sorted({e["team"] for p in players.values() for e in p.values() if e.get("team")}),
            },
            "players": players,
        }
        fp = OUT_DIR / f"{year}.json"
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        fp.write_text(text, encoding="utf-8")
        produced.add(year)
        total_bytes += fp.stat().st_size
        nb = sum(1 for p in players.values() if "b" in p)
        np_ = sum(1 for p in players.values() if "p" in p)
        print(f"  · recent_form/{year}.json — {len(players)}명 (타자 {nb} · 투수 {np_}) · {fp.stat().st_size / 1024:.1f}KB")

    for fp in OUT_DIR.glob("*.json"):
        if fp.stem.isdigit() and int(fp.stem) not in produced:
            fp.unlink()

    print(
        f"✅ 최근 5경기 폼 JSON {len(produced)}개 연도 · {total_bytes / 1024:.1f}KB "
        f"(정규리그 · 몰수 제외 · 최대 {MAX_GAMES}경기)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
