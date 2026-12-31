#!/usr/bin/env python3
"""V3 E-02 — 경기 박스스코어 · 개인 게임로그 경량 JSON 빌더 (2026+ 시즌 전용, 2026-12-31).

프로필 「기록」 탭의 **경기별 로그(게임로그)** 와 **경기 박스스코어 시트** 가 쓰는
경량 경기 데이터를 만든다. 19시즌 전체(40~60MB)는 공개하지 않고 **2026 시즌부터**
(향후 2027 시즌이 열리면 자동으로) 시즌별 1개 경량 샤드로만 생성한다.

  입력
    · data/out/games/games_{연도}.json     — 경기 날짜·시간·리그·구장·양 팀·점수·이닝 스코어·실책·몰수
    · data/out/games/game_bat_{연도}.json  — 타자 경기별 기록 (공식 pa 포함)
    · data/out/games/game_pit_{연도}.json  — 투수 경기별 기록 (outs·result 포함)
    · config/player-aliases.json           — 프론트 선수 ID 와 맞추는 별칭 매핑

  출력
    · public/data/games/boxscores_{연도}.json  (연도별 1개 — 시즌 >= 2026, 게임이 있는 해만)
      {
        "meta": {"version":1,"season":2026,"generatedAt":...,"minSeason":2026,
                 "scope":..., "source":..., "counts":{...},
                 "fields":{"game":[...],"player":[...],"bat":[...],"pit":[...]}},
        "players": [[player_id, name, back_num], ...],       # 선수 인덱스(행에서 p 인덱스로 참조)
        "games":   [[game_id, date, time, league, stadium, away_club, away, home_club, home,
                     away_score, home_score, away_innings, home_innings, away_e, home_e, ff], ...],
        "bat":     {"<game_id>": [[side, p, pos, slot, sub, starter,
                                   ab, pa, h, hr, rbi, r, bb, so, sb, hbp], ...]},
        "pit":     {"<game_id>": [[side, p, starter, order, outs, ip_str,
                                   er, r, h, bb, so, np, bf, dec], ...]}
      }
      · side 0=원정(초공·3루) / 1=홈(말공·1루), 행은 원정 먼저 → 홈 순.
      · ip_str 은 반드시 outs 기반 야구 표기 `outs//3 . outs%3` (0~2) — `.3` 금지.
      · 몰수 경기도 포함하고 ff=1 로 표시한다(점수·이닝 스코어는 원천 그대로).
      · 컵대회·스테이지 경기(core.loader.is_regular_league_game False)는 제외한다.

  Fail-Closed
    · 생성 시즌 0개 / 시즌 게임 0개면 기존 파일을 삭제·덮어쓰지 않고 exit 1
    · 내용이 같으면 `[noop]` (generatedAt·파일 mtime 유지), 다르면 `.tmp → os.replace()` 원자적 저장
    · 생성 목록에 없는 `boxscores_{연도}.json`(더 이상 만들지 않는 연도)만 정리한다.

Usage:
    python3 scripts/build_game_logs.py
"""

from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import is_excluded_season, is_forfeit_game, is_regular_league_game  # noqa: E402

OUT_GAMES_DIR = ROOT / "data" / "out" / "games"
PUB_GAMES_DIR = ROOT / "public" / "data" / "games"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"

#: 경량 박스스코어 샤드를 생성할 최소 시즌 — 19시즌 전체(40~60MB) 공개 금지 · 직전 완료 2026 + 향후 2027+
MIN_SEASON = 2026
OUT_PREFIX = "boxscores_"
KST = timezone(timedelta(hours=9))

GAME_FIELDS = [
    "game_id", "date", "time", "league", "stadium",
    "away_club", "away", "home_club", "home",
    "away_score", "home_score", "away_innings", "home_innings",
    "away_e", "home_e", "ff",
]
PLAYER_FIELDS = ["player_id", "name", "num"]
BAT_FIELDS = [
    "side", "p", "pos", "slot", "sub", "starter",
    "ab", "pa", "h", "hr", "rbi", "r", "bb", "so", "sb", "hbp",
]
PIT_FIELDS = [
    "side", "p", "starter", "order", "outs", "ip_str",
    "er", "r", "h", "bb", "so", "np", "bf", "dec",
]

BAT_KEYS = ["ab", "pa", "h", "hr", "rbi", "r", "bb", "so", "sb", "hbp"]
PIT_KEYS = ["er", "r", "h", "bb", "so", "np", "bf"]


def ip_str(outs: Any) -> str:
    """아웃카운트 → 야구 이닝 표기. `outs//3`.`outs%3`(0~2) — `.3` 을 절대 만들지 않는다."""
    n = int(outs or 0)
    if n < 0:
        raise ValueError(f"outs must be >= 0: {outs!r}")
    return f"{n // 3}.{n % 3}"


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


def available_seasons() -> list[int]:
    """`games_{연도}.json` 이 있는 MIN_SEASON 이상 연도를 오름차순으로 돌려준다."""
    out: list[int] = []
    if not OUT_GAMES_DIR.exists():
        return out
    for fp in sorted(OUT_GAMES_DIR.glob("games_*.json")):
        m = re.match(r"^games_(\d{4})\.json$", fp.name)
        if not m:
            continue
        year = int(m.group(1))
        if year < MIN_SEASON or is_excluded_season(year):
            continue
        out.append(year)
    return sorted(set(out))


def _opt_int(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _innings(value: Any) -> list[int | None]:
    if not isinstance(value, (list, tuple)):
        return []
    return [None if v is None else _opt_int(v) for v in value]


def build_season(year: int) -> dict[str, Any]:
    """시즌 1개분 경량 박스스코어 payload(generatedAt 제외)를 만든다."""
    games_fp = OUT_GAMES_DIR / f"games_{year}.json"
    bat_fp = OUT_GAMES_DIR / f"game_bat_{year}.json"
    pit_fp = OUT_GAMES_DIR / f"game_pit_{year}.json"
    if not games_fp.exists():
        raise RuntimeError(f"원천 경기 파일이 없습니다: {games_fp.name}")
    src_games = load_json(games_fp)
    if not isinstance(src_games, list):
        raise RuntimeError(f"{games_fp.name} 최상위가 배열이 아닙니다")
    src_bat = load_json(bat_fp) if bat_fp.exists() else []
    src_pit = load_json(pit_fp) if pit_fp.exists() else []
    if not isinstance(src_bat, list) or not isinstance(src_pit, list):
        raise RuntimeError(f"game_bat_{year}.json / game_pit_{year}.json 최상위가 배열이 아닙니다")

    aliases = load_aliases()

    # 정규리그 경기만 — 컵대회·스테이지 제외(stage 등). 몰수 경기는 포함(ff=1).
    kept = [g for g in src_games if isinstance(g, dict) and is_regular_league_game(g)]
    kept.sort(
        key=lambda g: (
            str(g.get("game_date") or ""),
            str(g.get("time") or ""),
            int(g.get("game_idx") or 0),
        )
    )
    kept_ids: set[int] = set()
    games: list[list[Any]] = []
    for g in kept:
        gid = int(g.get("game_idx") or 0)
        if not gid or gid in kept_ids:
            continue
        kept_ids.add(gid)
        games.append(
            [
                gid,
                str(g.get("game_date") or ""),
                str(g.get("time") or ""),
                str(g.get("league_label") or g.get("league_norm") or ""),
                str(g.get("stadium_norm") or g.get("stadium") or ""),
                str(g.get("away_club_id") or ""),
                str(g.get("away_name") or ""),
                str(g.get("home_club_id") or ""),
                str(g.get("home_name") or ""),
                _opt_int(g.get("away_score")),
                _opt_int(g.get("home_score")),
                _innings(g.get("away_inn")),
                _innings(g.get("home_inn")),
                _opt_int((g.get("away_sum") or {}).get("e")),
                _opt_int((g.get("home_sum") or {}).get("e")),
                1 if is_forfeit_game(g) else 0,
            ]
        )

    # 선수 인덱스 — 등장 순서 고정(정렬된 행 순회).
    players: list[list[str]] = []
    pidx: dict[str, int] = {}

    def player_ref(pid: Any, name: Any, num: Any) -> int:
        key = str(pid or "")
        resolved = aliases.get(key, key)
        if resolved not in pidx:
            pidx[resolved] = len(players)
            players.append([resolved, str(name or ""), str(num if num is not None else "")])
        return pidx[resolved]

    bat: dict[str, list[list[Any]]] = {}
    bat_rows = [r for r in src_bat if isinstance(r, dict) and int(r.get("game_idx") or 0) in kept_ids]
    bat_rows.sort(
        key=lambda r: (
            int(r.get("game_idx") or 0),
            0 if r.get("side") == "away" else 1 if r.get("side") == "home" else 2,
            int(r.get("slot") or 99),
            int(r.get("sub_order") or 0),
            0 if r.get("is_starter") else 1,
            str(r.get("player_id") or ""),
        )
    )
    for r in bat_rows:
        gid = str(int(r.get("game_idx") or 0))
        side = 0 if r.get("side") == "away" else 1
        ref = player_ref(r.get("player_id"), r.get("name"), r.get("back_num"))
        row: list[Any] = [
            side,
            ref,
            str(r.get("position") or ""),
            _opt_int(r.get("slot")) or 0,
            _opt_int(r.get("sub_order")) or 0,
            1 if r.get("is_starter") else 0,
        ]
        row.extend(_opt_int(r.get(k)) or 0 for k in BAT_KEYS)
        bat.setdefault(gid, []).append(row)

    pit: dict[str, list[list[Any]]] = {}
    pit_rows = [r for r in src_pit if isinstance(r, dict) and int(r.get("game_idx") or 0) in kept_ids]
    pit_rows.sort(
        key=lambda r: (
            int(r.get("game_idx") or 0),
            0 if r.get("side") == "away" else 1 if r.get("side") == "home" else 2,
            _opt_int(r.get("order_idx")) or 99,
            str(r.get("player_id") or ""),
        )
    )
    for r in pit_rows:
        gid = str(int(r.get("game_idx") or 0))
        side = 0 if r.get("side") == "away" else 1
        ref = player_ref(r.get("player_id"), r.get("name"), r.get("back_num"))
        outs = _opt_int(r.get("outs")) or 0
        row = [
            side,
            ref,
            1 if r.get("is_starter") else 0,
            _opt_int(r.get("order_idx")) or 0,
            outs,
            ip_str(outs),
        ]
        row.extend(_opt_int(r.get(k)) for k in PIT_KEYS)
        row.append(str(r.get("result") or ""))
        pit.setdefault(gid, []).append(row)

    counts = {
        "games": len(games),
        "players": len(players),
        "bat": sum(len(v) for v in bat.values()),
        "pit": sum(len(v) for v in pit.values()),
    }
    meta = {
        "version": 1,
        "season": year,
        "generatedAt": None,  # main() 에서 기록
        "minSeason": MIN_SEASON,
        "scope": (
            "정규리그 경기 박스스코어 · 몰수 경기 포함(ff=1) · 컵대회/스테이지 제외 · "
            "2026+ 시즌만 경량 생성(19시즌 전체 공개 없음)"
        ),
        "source": f"data/out/games/games_{year}.json · game_bat_{year}.json · game_pit_{year}.json",
        "note": "side 0=원정(초공·3루) / 1=홈(말공·1루) · ip_str = outs//3 . outs%3 (0~2, .3 금지)",
        "fields": {
            "game": GAME_FIELDS,
            "player": PLAYER_FIELDS,
            "bat": BAT_FIELDS,
            "pit": PIT_FIELDS,
        },
        "counts": counts,
    }
    return {"meta": meta, "players": players, "games": games, "bat": bat, "pit": pit}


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


def _same_content(old: Any, payload: dict[str, Any]) -> bool:
    if not isinstance(old, dict):
        return False
    old_meta = old.get("meta") if isinstance(old.get("meta"), dict) else {}
    return (
        old.get("players") == payload["players"]
        and old.get("games") == payload["games"]
        and old.get("bat") == payload["bat"]
        and old.get("pit") == payload["pit"]
        and old_meta.get("fields") == payload["meta"]["fields"]
        and old_meta.get("season") == payload["meta"]["season"]
    )


def main() -> int:
    seasons = available_seasons()
    if not seasons:
        print(
            f"❌ 경기 로그 빌드 중단 — 시즌 >= {MIN_SEASON} 의 games_{{연도}}.json 원천이 없습니다. "
            "기존 파일을 삭제/덮어쓰지 않습니다.",
            file=sys.stderr,
        )
        return 1

    payloads: dict[int, dict[str, Any]] = {}
    for year in seasons:
        try:
            payload = build_season(year)
        except Exception as exc:  # noqa: BLE001
            print(f"❌ 경기 로그 빌드 중단 ({year}): {exc}", file=sys.stderr)
            return 1
        if not payload["games"]:
            print(f"  · boxscores_{year}.json — 경기 0개(건너뜀)", file=sys.stderr)
            continue
        payloads[year] = payload

    if not payloads:
        print("❌ 경기 로그 결과 0경기 — 기존 파일을 삭제/덮어쓰지 않습니다.", file=sys.stderr)
        return 1

    PUB_GAMES_DIR.mkdir(parents=True, exist_ok=True)
    now = datetime.now(KST).isoformat(timespec="seconds")
    produced: set[int] = set()
    changed = 0
    total_bytes = 0
    for year in sorted(payloads):
        payload = payloads[year]
        fp = PUB_GAMES_DIR / f"{OUT_PREFIX}{year}.json"
        if fp.exists():
            try:
                if _same_content(load_json(fp), payload):
                    produced.add(year)
                    total_bytes += fp.stat().st_size
                    continue
            except (ValueError, OSError):
                pass
        payload["meta"]["generatedAt"] = now
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if _write_if_changed_atomic(fp, text):
            changed += 1
        produced.add(year)
        size = fp.stat().st_size
        total_bytes += size
        c = payload["meta"]["counts"]
        print(
            f"  · boxscores_{year}.json — {c['games']}경기 · {c['players']}명 · "
            f"타자 {c['bat']}행 · 투수 {c['pit']}행 · {size / 1024:.1f}KB raw"
        )

    # 쓰기 완료 후에만 생성 목록에 없는 잔여 박스스코어 샤드 정리
    for fp in PUB_GAMES_DIR.glob(f"{OUT_PREFIX}*.json"):
        m = re.match(rf"^{re.escape(OUT_PREFIX)}(\d{{4}})\.json$", fp.name)
        if m and int(m.group(1)) not in produced:
            fp.unlink()

    if changed == 0:
        print(f"[noop] 경기 박스스코어 로그 변경 없음 — {len(produced)}개 시즌 · {total_bytes / 1024:.1f}KB")
    else:
        print(
            f"✅ 경기 박스스코어 로그 JSON {len(produced)}개 시즌({changed}개 갱신) · "
            f"{total_bytes / 1024:.1f}KB (정규리그 · 2026+ · 몰수 포함 ff 표시)"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
