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
    · 정규리그만 · 몰수/기권(is_forfeit_game) 경기 제외 · 컵대회/스테이지 경기 제외
    · 각 선수·역할(타자/투수)의 **최신 시즌 주 소속** + 주 소속 리그와 같은 리그 경기만, 최근 날짜순 최대 5경기
    · 투수 결측치(np·bf·er·hbp 등)는 0 이 아닌 null 로 보존
    · player-aliases.json 을 원천 레코드·경기 레코드 양쪽에 적용해 프론트 선수 ID와 맞춘다.

  Fail-Closed
    · 결과 선수 0명이면 기존 파일을 삭제/덮어쓰지 않고 exit 1
    · 내용이 같으면 `[noop]`, 다르면 `.tmp → os.replace()` 원자적 저장

Usage:
    python3 scripts/build_recent_form.py
"""

from __future__ import annotations

import json
import os
import sys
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

SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import is_excluded_season, is_forfeit_game, is_regular_league_game  # noqa: E402

KST = timezone(timedelta(hours=9))
#: 제외 시즌 — 2008~2026 19개 시즌 연속 공식 기록이 있어 현재 제외 시즌이 없다.
EXCLUDED_SEASONS: set[int] = set()
MAX_GAMES = 5

# 2026-12-31: 타석(pa)을 맨 뒤에 추가 — 원본 game_bat_{연도}.json 의 공식 타석(pa) 값을 그대로 싣는다(0 으로 지어내지 않음).
BAT_FIELDS = ["date", "opp", "ts", "os", "res", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "pa"]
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


def _league_fam(label: Any) -> str:
    """리그 라벨 → 계열 (북원/영서/토요/기타)."""
    raw = str(label or "")
    if "북원" in raw:
        return "북원"
    if "영서" in raw or "클래식" in raw or "챌린저" in raw or "챌린지" in raw or "첼린저" in raw:
        return "영서"
    if "토요" in raw:
        return "토요"
    return raw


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


def _sort_date_key(g: dict[str, Any], year: int) -> tuple[str, str, int]:
    """경기 정렬 키 — game_date(YYYY-MM-DD) 우선, 없으면 date_mmdd(MM.DD) 를 시즌과 합쳐 정규화."""
    gd = str(g.get("game_date") or "").strip()
    if len(gd) < 10 and str(g.get("date_mmdd") or "").strip():
        mmdd = str(g.get("date_mmdd")).strip().replace(".", "-")
        parts = mmdd.split("-")
        if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
            gd = f"{year:04d}-{int(parts[0]):02d}-{int(parts[1]):02d}"
    if len(gd) >= 10:
        gd = gd[:10]
    return (gd, str(g.get("time") or ""), int(g.get("game_idx") or 0))


def _opt_int(v: Any) -> int | None:
    """결측(None·빈값)은 None 으로 보존, 값이 있으면 int 로 변환."""
    if v is None or v == "":
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _game_result_fallback(g: dict[str, Any], is_home: bool) -> str:
    """팀 결과(res) — 기록 값 우선, 없으면 점수로 승/패/무 폴백."""
    res = str((g.get("home_result") if is_home else g.get("away_result")) or "").strip()
    if res:
        return res
    hs, as_ = g.get("home_score"), g.get("away_score")
    if hs is None or as_ is None:
        return ""
    own, opp = (hs, as_) if is_home else (as_, hs)
    try:
        own_i, opp_i = int(own), int(opp)
    except (TypeError, ValueError):
        return ""
    if own_i > opp_i:
        return "승"
    if own_i < opp_i:
        return "패"
    return "무"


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
    # (year, role) → club_id → pid → [(game, row, is_home)] — 연도별 1회 인덱싱
    index_cache: dict[tuple[int, str], dict[str, dict[str, list[tuple[dict[str, Any], dict[str, Any], bool]]]]] = {}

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

    def get_index(year: int, role: str) -> dict[str, dict[str, list[tuple[dict[str, Any], dict[str, Any], bool]]]]:
        key = (year, role)
        if key in index_cache:
            return index_cache[key]
        games = get_games(year)
        rows = get_rows(year, role)
        idx: dict[str, dict[str, list[tuple[dict[str, Any], dict[str, Any], bool]]]] = defaultdict(
            lambda: defaultdict(list)
        )
        for r in rows:
            g = games.get(int(r.get("game_idx") or 0))
            if not g:
                continue
            if is_forfeit_game(g) or is_excluded_season(g.get("season") or year):
                continue
            # 정규리그 전용 — 스테이지(stage)·컵대회 제외
            if not is_regular_league_game(g):
                continue
            row_club = str(r.get("club_id") or "").strip()
            if not row_club:
                continue  # 빈 club_id 차단
            is_home = r.get("side") == "home"
            own_club = str((g.get("home_club_id") if is_home else g.get("away_club_id")) or "").strip()
            if not own_club or own_club != row_club:
                continue
            pid = resolve(r.get("player_id"))
            if not pid:
                continue
            idx[row_club][pid].append((g, r, is_home))
        index_cache[key] = idx
        return idx

    def build_role(role: str, primary_map: dict[str, dict[str, Any]], keys: list[str]) -> None:
        by_year_club: dict[tuple[int, str], list[tuple[str, str, str]]] = defaultdict(list)
        for pid, rec in primary_map.items():
            year = int(rec.get("season") or 0)
            if not year or year in EXCLUDED_SEASONS or year not in available_years:
                continue
            club = str(rec.get("club_id") or "").strip()
            if not club:
                continue  # 빈 club_id 차단
            by_year_club[(year, club)].append(
                (pid, str(rec.get("league_name") or ""), str(rec.get("team") or ""))
            )

        assigned: dict[int, dict[str, dict[str, Any]]] = defaultdict(dict)
        for (year, club), targets in by_year_club.items():
            idx = get_index(year, role)
            by_pid = idx.get(club) or {}
            for pid, league, team in targets:
                items = by_pid.get(pid) or []
                if not items:
                    continue
                # 선수 주 소속 리그와 경기 리그 일치 필터
                want_fam = _league_fam(league)
                if want_fam in ("북원", "영서", "토요"):
                    items = [
                        t
                        for t in items
                        if _league_fam(t[0].get("league_norm") or t[0].get("league_label")) == want_fam
                    ]
                    if not items:
                        continue
                items = sorted(items, key=lambda t: _sort_date_key(t[0], year))
                recent = list(reversed(items[-MAX_GAMES:]))
                g_rows: list[list[Any]] = []
                for g, r, is_home in recent:
                    date_raw = str(g.get("game_date") or "")
                    date_txt = date_raw[5:].replace("-", ".") if len(date_raw) >= 10 else str(g.get("date_mmdd") or "")
                    home_score = g.get("home_score")
                    away_score = g.get("away_score")
                    if home_score is not None and away_score is not None:
                        ts: int | None = int(home_score if is_home else away_score)
                        os_: int | None = int(away_score if is_home else home_score)
                    else:
                        ts = None
                        os_ = None
                    opp = str((g.get("away_name") if is_home else g.get("home_name")) or "")
                    res = _game_result_fallback(g, is_home)
                    if role == "p":
                        # 투수 결측치(np·bf·er·hbp 등)는 0 으로 치환하지 않고 null 로 보존
                        stats: list[Any] = [_opt_int(r.get(k)) for k in PIT_KEYS]
                    else:
                        stats = [int(r.get(k) or 0) for k in keys]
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


def _write_if_changed_atomic(path: Path, text: str) -> bool:
    if path.exists():
        try:
            if path.read_text(encoding="utf-8") == text:
                return False
        except (OSError, UnicodeDecodeError):
            pass
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)
    return True


def main() -> int:
    try:
        players_by_year = build()
    except Exception as exc:  # noqa: BLE001
        print(f"❌ recent_form 빌드 중단: {exc}", file=sys.stderr)
        return 1
    total_players = sum(len(p) for p in players_by_year.values())
    if total_players <= 0:
        print("❌ recent_form 결과 선수 0명 — 기존 파일을 삭제/덮어쓰지 않습니다.", file=sys.stderr)
        return 1

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    produced: set[int] = set()
    changed = 0
    now = datetime.now(KST).isoformat(timespec="seconds")
    total_bytes = 0
    for year in sorted(players_by_year):
        players = players_by_year[year]
        if not players:
            continue
        fp = OUT_DIR / f"{year}.json"
        meta = {
            "version": 1,
            "generatedAt": now,
            "season": year,
            "maxGames": MAX_GAMES,
            "scope": "정규리그 최근 최대 5경기 · 몰수/기권 경기 제외 · 컵대회/포스트시즌 제외",
            "fields": {"b": BAT_FIELDS, "p": PIT_FIELDS},
            "teams": sorted({e["team"] for p in players.values() for e in p.values() if e.get("team")}),
        }
        # noop 판정: 기존 파일의 players·fields 가 같으면 generatedAt/scope 문구만 바뀐 재저장을 하지 않는다.
        if fp.exists():
            try:
                old = load_json(fp)
                if (
                    isinstance(old, dict)
                    and old.get("players") == players
                    and old.get("meta", {}).get("fields") == meta["fields"]
                ):
                    produced.add(year)
                    total_bytes += fp.stat().st_size
                    continue
            except (ValueError, OSError):
                pass
        payload = {"meta": meta, "players": players}
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if _write_if_changed_atomic(fp, text):
            changed += 1
        produced.add(year)
        total_bytes += fp.stat().st_size
        nb = sum(1 for p in players.values() if "b" in p)
        np_ = sum(1 for p in players.values() if "p" in p)
        print(f"  · recent_form/{year}.json — {len(players)}명 (타자 {nb} · 투수 {np_}) · {fp.stat().st_size / 1024:.1f}KB")

    # 쓰기 완료 후에만 잔여 연도 파일 삭제
    for fp in OUT_DIR.glob("*.json"):
        if fp.stem.isdigit() and int(fp.stem) not in produced:
            fp.unlink()

    if changed == 0:
        print(f"[noop] 최근 5경기 폼 변경 없음 — {len(produced)}개 연도 · {total_players}명")
    else:
        print(
            f"✅ 최근 5경기 폼 JSON {len(produced)}개 연도({changed}개 갱신) · {total_bytes / 1024:.1f}KB "
            f"(정규리그 · 몰수 제외 · 최대 {MAX_GAMES}경기)"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
