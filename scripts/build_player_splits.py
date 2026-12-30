#!/usr/bin/env python3
"""WONJU.GG 선수 스플릿 경량 JSON 생성 (public/data/games/player_splits.json).

원천 박스스코어(`data/out/games/game_bat_*.json` · `game_pit_*.json` · `games_*.json`)와
`public/data/games/player_traits_map.json`(투타 유형), `public/data/playoff_boxscores.json`을 읽어
선수 도감 · 1:1 비교에서 lazy-load 할 경량 집계 JSON을 만든다.

집계 규칙
- 대상: 2010~2026 정규리그 중 몰수경기(`is_forfeit_candidate=True`) 제외 (2010 시즌 공식 기록 포함)
- 방법 A(완투 경기 기준 투타 상성): 경기의 한 side(팀)에 등판한 투수가 정확히 1명인 경우만
  상대 투수가 100% 확정된다. 그 경기의 타자 기록을 상대 투수의 투구 손(`t`), 타자의 타격 손(`b`)으로 나눠 집계.
  - 타자: `vsThrows.R` / `vsThrows.L`
  - 투수: `vsBats.R` / `vsBats.L`
  - 맞대결: 같은 완투 경기에서 (타자, 투수) 쌍의 누적 타석이 6 이상이면 `h2h`에 저장(각 선수 상위 5명)
- 태장 1~4구장 스플릿(`stadiums`), 아침 vs 오후(`timeSplits`), 이닝 3구간(`inningSplits`, 타자 `pas` 이닝 번호 기준)
- 정규 vs 포스트시즌(`regularVsPo`): PO는 `playoff_boxscores.json`에서 PO 출전이 있는 선수만
- 투수 인생 등판(`pitcherBest`), 투수 스타일 칩(`pitcherStyle`, 분위수 기반)

출력은 용량을 줄이기 위해 각 스플릿 값을 배열로 저장하고 필드 순서는 `meta.fields`에 명시한다.
표본이 없는 키는 생략한다.
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import os
import re
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from core.loader import is_excluded_season, is_forfeit_game, is_regular_league_game  # noqa: E402

OUT_GAMES = ROOT / "data" / "out" / "games"
PUB_GAMES = ROOT / "public" / "data" / "games"
PO_PATH = ROOT / "public" / "data" / "playoff_boxscores.json"
TRAITS_PATH = PUB_GAMES / "player_traits_map.json"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"
OUT_PATH = PUB_GAMES / "player_splits.json"
# 선수 ID 앞 2자(소문자) 샤드 — 프로필·비교 화면은 필요한 샤드 1개만 받는다
SPLITS_DIR = PUB_GAMES / "splits"
SHARD_PREFIX_LEN = 2

MIN_SEASON = 2010
#: 시즌 최대값 — `data/out/games/games_*.json` 을 동적으로 탐색한다 (2027+ 자동 반영)
MAX_SEASON = 2026
#: 제외 시즌 — 2008~2026 19개 시즌 연속 공식 기록이 있어 현재 제외 시즌이 없다.
EXCLUDED_SEASONS: set[int] = set()
SEASON_FILE_RE = re.compile(r"^games_(\d{4})\.json$")

H2H_MIN_PA = 6
H2H_TOP_N = 5

# 투수 스타일 칩 최소 표본 (10이닝 · 3경기)
STYLE_MIN_OUTS = 30
STYLE_MIN_G = 3

KST = timezone(timedelta(hours=9))

STADIUM_KEYS = {
    "태장1구장": "태장1",
    "태장2구장": "태장2",
    "태장3구장": "태장3",
    "태장4구장": "태장4",
}

# time_bucket(첫 경기 아침 <10시, 오전 10~11시, 오후 12~16시, 저녁 17시+) 기준.
# 기존 Wrapped 2026 '아침형 vs 오후형'과 같은 정의: 아침=아침(첫 경기), 오후=오전+오후(낮·오후), 저녁 제외.
TIME_MORNING = {"아침"}
TIME_AFTERNOON = {"오전", "오후"}
TIME_EXCLUDED = {"저녁"}

INNING_BUCKETS = ("early", "mid", "late")

# 배열 필드 순서 (meta.fields 에 그대로 기록)
FIELDS = {
    "vs": ["PA", "AB", "H", "2B", "3B", "HR", "BB", "HBP", "SO", "AVG", "OBP", "SLG", "OPS"],
    "batStadium": ["G", "PA", "AB", "H", "HR", "AVG", "OBP", "SLG", "OPS"],
    "pitStadium": ["G", "outs", "ER", "ERA7", "SO"],
    "batTime": ["G", "PA", "AVG", "OPS"],
    "pitTime": ["G", "outs", "ERA7", "SO"],
    "batInning": ["PA", "AB", "H", "BB", "HBP", "SO", "AVG", "OBP", "OPS"],
    "poBat": ["G", "PA", "AB", "H", "HR", "AVG", "OBP", "SLG", "OPS"],
    "poPit": ["G", "outs", "ER", "ERA7", "SO"],
    "h2h": ["PA", "AB", "H", "2B", "3B", "HR", "BB", "HBP", "SO", "AVG", "OBP", "SLG", "OPS"],
    "h2hEntry": ["id", "name", "hand"],
}
H2H_STAT_OFFSET = len(FIELDS["h2hEntry"])

NON_AB_CODES = {"BB", "IBB", "HBP", "SH", "SF", "CI"}
NON_PA_CODES = {"SUB", "BR_ONLY", "EMPTY", "UNKNOWN"}


def discover_max_season() -> int:
    """`data/out/games/games_*.json` 중 제외 시즌·결손 연도를 제외한 최대 시즌 (없으면 MAX_SEASON)."""
    years: list[int] = []
    if OUT_GAMES.exists():
        for fp in OUT_GAMES.glob("games_*.json"):
            m = SEASON_FILE_RE.match(fp.name)
            if not m:
                continue
            yr = int(m.group(1))
            if yr in EXCLUDED_SEASONS:
                continue
            years.append(yr)
    return max(years) if years else MAX_SEASON


def load_json_strict(path: Path, label: str, allow_missing: bool = True) -> Any:
    """엄격 JSON 로드 — 깨진 JSON/NaN 은 Fail-Closed(예외)로 중단한다."""
    if not path.exists():
        if allow_missing:
            return None
        raise RuntimeError(f"{label} 없음: {path}")

    def _reject(value: str) -> Any:
        raise ValueError(f"비유한 JSON 리터럴({value})")

    return json.loads(path.read_text(encoding="utf-8"), parse_constant=_reject)


# ---------------------------------------------------------------------------
# 집계 도우미
# ---------------------------------------------------------------------------
def new_bat() -> dict[str, int]:
    return {
        "g": 0,
        "pa": 0,
        "ab": 0,
        "h": 0,
        "d2": 0,
        "d3": 0,
        "hr": 0,
        "bb": 0,
        "hbp": 0,
        "so": 0,
        "sf": 0,
    }


def add_bat_row(acc: dict[str, int], row: dict[str, Any]) -> None:
    """game_bat 행(또는 playoff batting 행)을 누적한다. BB는 고의볼넷 포함."""
    acc["g"] += 1
    acc["pa"] += int(row.get("pa") or 0)
    acc["ab"] += int(row.get("ab") or 0)
    acc["h"] += int(row.get("h") or 0)
    acc["d2"] += int(row.get("d2") or 0)
    acc["d3"] += int(row.get("d3") or 0)
    acc["hr"] += int(row.get("hr") or 0)
    acc["bb"] += int(row.get("bb") or 0) + int(row.get("ibb") or 0)
    acc["hbp"] += int(row.get("hbp") or 0)
    acc["so"] += int(row.get("so") or 0)
    acc["sf"] += int(row.get("sf") or 0)


def add_pa_code(acc: dict[str, int], code: str) -> None:
    """타석 결과 코드 1개를 누적한다 (타석 시퀀스 복원 후 투수별 배정에 사용)."""
    acc["pa"] += 1
    if code not in NON_AB_CODES:
        acc["ab"] += 1
    if code == "1B":
        acc["h"] += 1
    elif code == "2B":
        acc["h"] += 1
        acc["d2"] += 1
    elif code == "3B":
        acc["h"] += 1
        acc["d3"] += 1
    elif code == "HR":
        acc["h"] += 1
        acc["hr"] += 1
    elif code in ("BB", "IBB"):
        acc["bb"] += 1
    elif code == "HBP":
        acc["hbp"] += 1
    elif code == "SO":
        acc["so"] += 1
    elif code == "SF":
        acc["sf"] += 1


def pa_segment_stats(codes: list[str]) -> tuple[int, int, int, int, int]:
    """체크섬 검증융 (H, HR, BB(IBB 포함), HBP, SO)."""
    return (
        sum(1 for c in codes if c in ("1B", "2B", "3B", "HR")),
        sum(1 for c in codes if c == "HR"),
        sum(1 for c in codes if c in ("BB", "IBB")),
        sum(1 for c in codes if c == "HBP"),
        sum(1 for c in codes if c == "SO"),
    )


def build_pa_sequence(bat_rows: list[dict[str, Any]]) -> list[tuple[dict[str, Any], str]] | None:
    """한 팀의 타석을 실제 타순 순서대로 복원한다.

    - 이닝 안에서는 타순이 사이클(1→2→…→끝→1…)로 돈다. 이닝의 첫 타자는 야구 타순 규칙상
      이전 이닝 마지막 타자의 다음 타순이므로, `(inning, 타순 사이클, sub_order, 원본 순서)` 로 소비한다.
    - SUB/BR_ONLY/EMPTY/UNKNOWN 는 타석이 아니므로 제외한다.
    - slot 이 없는 행에 유효 타석이 있으면 타순을 복원할 수 없으므로 None (Fail-Closed).
    """
    for r in bat_rows:
        if r.get("slot") is None:
            for pa in r.get("pas") or []:
                if pa and len(pa) >= 2 and str(pa[1]) not in NON_PA_CODES:
                    return None
    slots = sorted({int(r["slot"]) for r in bat_rows if r.get("slot") is not None})
    if not slots:
        return None
    slot_pos = {s: i for i, s in enumerate(slots)}
    by_inning: dict[int, dict[int, list[tuple[int, int, str, dict[str, Any]]]]] = defaultdict(lambda: defaultdict(list))
    for r in bat_rows:
        if r.get("slot") is None:
            continue
        slot = int(r["slot"])
        sub_order = int(r.get("sub_order") or 0)
        for idx, pa in enumerate(r.get("pas") or []):
            if not pa or len(pa) < 2:
                continue
            code = str(pa[1])
            if code in NON_PA_CODES:
                continue
            try:
                inning = int(pa[0])
            except Exception:  # noqa: BLE001
                return None
            by_inning[inning][slot].append((sub_order, idx, code, r))

    seq: list[tuple[dict[str, Any], str]] = []
    start = slots[0]
    for inning in sorted(by_inning):
        queues = {s: sorted(v, key=lambda e: (e[0], e[1])) for s, v in by_inning[inning].items()}
        remaining = sum(len(v) for v in queues.values())
        cur_idx = slot_pos[start]
        last_idx = None
        guard = 0
        while remaining > 0:
            guard += 1
            if guard > 10000:
                return None
            slot = slots[cur_idx]
            q = queues.get(slot)
            if q:
                _, _, code, row = q.pop(0)
                seq.append((row, code))
                remaining -= 1
                last_idx = cur_idx
            cur_idx = (cur_idx + 1) % len(slots)
        if last_idx is not None:
            start = slots[(last_idx + 1) % len(slots)]
    return seq


def verify_pitcher_segments(
    seq: list[tuple[dict[str, Any], str]], pitchers: list[dict[str, Any]]
) -> tuple[list[tuple[dict[str, Any], list[tuple[dict[str, Any], str]]]] | None, str]:
    """BF 역추적 100% 체크섬 검증 게이트.

    - sum(bf) == len(seq) 여야 한다 (bf_mismatch).
    - order_idx 오름차순으로 bf 명씩 잘라낸 구간의 (H, HR, BB, HBP, SO) 합계가
      game_pit 공식 값과 100% 일치할 때만 채택한다 (stat_mismatch 는 제외).
    """
    order = sorted(pitchers, key=lambda p: (p.get("order_idx") if p.get("order_idx") is not None else 0))
    want_bf = sum(int(p.get("bf") or 0) for p in order)
    if want_bf <= 0 or len(seq) != want_bf:
        return None, "bf_mismatch"
    segments: list[tuple[dict[str, Any], list[tuple[dict[str, Any], str]]]] = []
    pos = 0
    for p in order:
        bf = int(p.get("bf") or 0)
        chunk = seq[pos : pos + bf]
        pos += bf
        got = pa_segment_stats([c for _, c in chunk])
        want = (
            int(p.get("h") or 0),
            int(p.get("hr") or 0),
            int(p.get("bb") or 0) + int(p.get("ibb") or 0),
            int(p.get("hbp") or 0),
            int(p.get("so") or 0),
        )
        if got != want:
            return None, "stat_mismatch"
        segments.append((p, chunk))
    return segments, "ok"


RATE_SCALE = 1000


def r_int(v: float) -> int:
    """3자리 비율 지표를 1000배 정수로 저장한다(용량 절감, meta.rateScale=1000)."""
    return int(round(v * RATE_SCALE))


def rates(a: dict[str, int]) -> dict[str, int]:
    ab = a.get("ab", 0)
    h = a.get("h", 0)
    d2 = a.get("d2", 0)
    d3 = a.get("d3", 0)
    hr = a.get("hr", 0)
    bb = a.get("bb", 0)
    hbp = a.get("hbp", 0)
    sf = a.get("sf", 0)
    tb = max(0, h - d2 - d3 - hr) + 2 * d2 + 3 * d3 + 4 * hr
    obp_den = ab + bb + hbp + sf
    avg = h / ab if ab > 0 else 0.0
    obp = (h + bb + hbp) / obp_den if obp_den > 0 else 0.0
    slg = tb / ab if ab > 0 else 0.0
    ops = obp + slg if obp_den > 0 or ab > 0 else 0.0
    return {"AVG": r_int(avg), "OBP": r_int(obp), "SLG": r_int(slg), "OPS": r_int(ops)}


def vs_tuple(a: dict[str, int]) -> list[Any]:
    r = rates(a)
    return [
        a["pa"],
        a["ab"],
        a["h"],
        a["d2"],
        a["d3"],
        a["hr"],
        a["bb"],
        a["hbp"],
        a["so"],
        r["AVG"],
        r["OBP"],
        r["SLG"],
        r["OPS"],
    ]


def bat_stadium_tuple(a: dict[str, int]) -> list[Any]:
    r = rates(a)
    return [a["g"], a["pa"], a["ab"], a["h"], a["hr"], r["AVG"], r["OBP"], r["SLG"], r["OPS"]]


def bat_time_tuple(a: dict[str, int]) -> list[Any]:
    r = rates(a)
    return [a["g"], a["pa"], r["AVG"], r["OPS"]]


def bat_inning_tuple(a: dict[str, int]) -> list[Any]:
    r = rates(a)
    return [a["pa"], a["ab"], a["h"], a["bb"], a["hbp"], a["so"], r["AVG"], r["OBP"], r["OPS"]]


def era7(er: int, outs: int) -> int:
    return r_int(er * 21 / outs) if outs > 0 else 0


def new_pit() -> dict[str, int]:
    return {"g": 0, "outs": 0, "er": 0, "er_outs": 0, "so": 0, "h": 0, "hr": 0, "bb": 0}


def add_pit_row(acc: dict[str, int], row: dict[str, Any]) -> None:
    acc["g"] += 1
    outs_i = int(row.get("outs") or 0)
    acc["outs"] += outs_i
    # er 결측(None)은 0 으로 치환하지 않는다 — er 가 있는 등판의 아웃 수만 er_outs 로 따로 누적
    if row.get("er") is not None:
        acc["er"] += int(row.get("er") or 0)
        acc["er_outs"] = acc.get("er_outs", 0) + outs_i
    acc["so"] += int(row.get("so") or 0)
    acc["h"] += int(row.get("h") or 0)
    acc["hr"] += int(row.get("hr") or 0)
    acc["bb"] += int(row.get("bb") or 0) + int(row.get("ibb") or 0)


def pit_stadium_tuple(a: dict[str, int]) -> list[Any]:
    return [a["g"], a["outs"], a["er"], era7(a["er"], a.get("er_outs", a["outs"])), a["so"]]


def pit_time_tuple(a: dict[str, int]) -> list[Any]:
    return [a["g"], a["outs"], era7(a["er"], a.get("er_outs", a["outs"])), a["so"]]


def other_side(side: str) -> str:
    return "home" if side == "away" else "away"


def is_ghost_pitcher(p: dict[str, Any]) -> bool:
    """기록표에 등판하지 않은 0행(bf·outs·모든 기록 0, 투구수 없음)은 제외한다."""
    return all(
        int(p.get(k) or 0) == 0 for k in ("bf", "outs", "h", "hr", "bb", "ibb", "hbp", "so", "np")
    )


def find_unique_partition(
    seq: list[tuple[dict[str, Any], str]], wants: list[tuple[int, int, int, int, int]]
) -> list[list[tuple[dict[str, Any], str]]] | None:
    """동적 분할(DP)로 공식 (H, HR, BB, HBP, SO) 5종을 만족하는 구간 분할을 찾는다.

    - order_idx 순서대로 각 투수의 공식 (H, HR, BB, HBP, SO) 와 100% 일치하는 연속 구간으로
      전체 타석 시퀀스를 빈틈없이 나눈다.
    - 해가 정확히 1개(유일해)일 때만 반환하고, 0개 또는 2개 이상(모호)이면 None.
    """
    n = len(seq)
    k = len(wants)
    if n == 0 or k == 0:
        return None
    pref: list[tuple[int, int, int, int, int]] = [(0, 0, 0, 0, 0)]
    h = hr = bb = hbp = so = 0
    for _, code in seq:
        if code in ("1B", "2B", "3B", "HR"):
            h += 1
        if code == "HR":
            hr += 1
        if code in ("BB", "IBB"):
            bb += 1
        if code == "HBP":
            hbp += 1
        if code == "SO":
            so += 1
        pref.append((h, hr, bb, hbp, so))

    dp = [[0] * (n + 1) for _ in range(k + 1)]
    back = [[-1] * (n + 1) for _ in range(k + 1)]
    dp[0][0] = 1
    for i in range(1, k + 1):
        want = wants[i - 1]
        for start in range(n):
            if dp[i - 1][start] == 0:
                continue
            p0 = pref[start]
            for end in range(start + 1, n + 1):
                pe = pref[end]
                if (pe[0] - p0[0], pe[1] - p0[1], pe[2] - p0[2], pe[3] - p0[3], pe[4] - p0[4]) == want:
                    if dp[i][end] == 0:
                        back[i][end] = start
                    dp[i][end] = min(2, dp[i][end] + dp[i - 1][start])
    if dp[k][n] != 1:
        return None
    bounds: list[tuple[int, int]] = []
    end = n
    for i in range(k, 0, -1):
        start = back[i][end]
        if start < 0:
            return None
        bounds.append((start, end))
        end = start
    if end != 0:
        return None
    bounds.reverse()
    return [seq[a:b] for a, b in bounds]


def load_json(path: Path, default: Any = None) -> Any:
    try:
        return load_json_strict(path, str(path))
    except Exception:  # noqa: BLE001
        return default


# ---------------------------------------------------------------------------
# 메인 빌드
# ---------------------------------------------------------------------------
def build() -> dict[str, Any]:
    max_season = discover_max_season()
    try:
        traits_doc = load_json_strict(TRAITS_PATH, "player_traits_map.json") or {}
    except Exception as exc:  # noqa: BLE001 - 깨진 JSON 은 Fail-Closed
        raise RuntimeError(f"player_traits_map.json 읽기 실패: {exc}") from exc
    traits = traits_doc.get("players", {}) or {}
    try:
        alias_doc = load_json_strict(ALIAS_PATH, "player-aliases.json") or {}
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(f"player-aliases.json 읽기 실패: {exc}") from exc
    aliases: dict[str, str] = {str(k): str(v) for k, v in (alias_doc.get("aliases") or {}).items()}

    def resolve(pid: Any) -> str:
        key = str(pid or "")
        return aliases.get(key, key)

    def hand_of(pid: str, key: str) -> str | None:
        t = traits.get(pid)
        if not isinstance(t, dict):
            return None
        v = t.get(key)
        return v if v in ("R", "L") else None

    def name_of(pid: str) -> str:
        t = traits.get(pid)
        if isinstance(t, dict) and t.get("n"):
            return str(t["n"])
        return names_seen.get(pid, "")

    names_seen: dict[str, str] = {}

    # 1) 정규리그 게임 메타 + 포스트시즌 game_idx(정규 집계에서 제외)
    po_doc_pre = load_json_strict(PO_PATH, "playoff_boxscores.json") or {}
    po_game_ids: set[int] = {
        int(g["game_idx"]) for g in (po_doc_pre.get("games") or []) if isinstance(g, dict) and g.get("game_idx") is not None
    }
    games_by_idx: dict[int, dict[str, Any]] = {}
    for fp in sorted(OUT_GAMES.glob("games_*.json")):
        try:
            rows = load_json_strict(fp, fp.name, allow_missing=False) or []
        except Exception as exc:  # noqa: BLE001 - 깨진 원천은 Fail-Closed
            raise RuntimeError(f"{fp.name} 읽기 실패: {exc}") from exc
        for g in rows:
            games_by_idx[int(g["game_idx"])] = g

    selected: dict[int, dict[str, Any]] = {}
    excluded_forfeit = 0
    excluded_old = 0
    excluded_non_regular = 0
    excluded_po = 0
    for gid, g in games_by_idx.items():
        try:
            season = int(g.get("season") or 0)
        except Exception:  # noqa: BLE001
            continue
        if season < MIN_SEASON or season > max_season or season in EXCLUDED_SEASONS or is_excluded_season(season):
            excluded_old += 1
            continue
        if is_forfeit_game(g):
            excluded_forfeit += 1
            continue
        # 정규리그 전용 — stage 경기 · 컵대회(시장기/협회장기/연합회장기) · 포스트시즌 game_idx 제외
        if not is_regular_league_game(g):
            excluded_non_regular += 1
            continue
        if gid in po_game_ids:
            excluded_po += 1
            continue
        selected[gid] = g

    # 2) game_bat / game_pit (정규리그 선별 게임만)
    bat_by_game_side: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    pit_by_game_side: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    bat_rows_total = 0
    bat_rows_no_pid = 0
    pit_rows_total = 0
    pit_rows_no_pid = 0

    for yr in range(MIN_SEASON, max_season + 1):
        if yr in EXCLUDED_SEASONS:
            continue
        try:
            bat_rows_year = load_json_strict(OUT_GAMES / f"game_bat_{yr}.json", f"game_bat_{yr}.json") or []
            pit_rows_year = load_json_strict(OUT_GAMES / f"game_pit_{yr}.json", f"game_pit_{yr}.json") or []
        except Exception as exc:  # noqa: BLE001 - 깨진 원천은 Fail-Closed
            raise RuntimeError(f"game_bat/pit {yr} 읽기 실패: {exc}") from exc
        for r in bat_rows_year:
            gid = int(r.get("game_idx") or 0)
            if gid not in selected:
                continue
            if r.get("player_id"):
                r["player_id"] = resolve(r.get("player_id"))
            side = str(r.get("side") or "")
            bat_by_game_side[(gid, side)].append(r)
            bat_rows_total += 1
            pid = r.get("player_id")
            if not pid:
                bat_rows_no_pid += 1
            elif r.get("name"):
                names_seen[pid] = str(r["name"])
        for r in pit_rows_year:
            gid = int(r.get("game_idx") or 0)
            if gid not in selected:
                continue
            if r.get("player_id"):
                r["player_id"] = resolve(r.get("player_id"))
            side = str(r.get("side") or "")
            pit_by_game_side[(gid, side)].append(r)
            pit_rows_total += 1
            pid = r.get("player_id")
            if not pid:
                pit_rows_no_pid += 1
            elif r.get("name"):
                names_seen[pid] = str(r["name"])

    # 3) 완투(상대 팀 투수 1명 등판) 판정 — 팀-경기 기준
    cg_team_games = 0
    cg_game_ids: set[int] = set()
    for gid in selected:
        for side in ("away", "home"):
            pits = pit_by_game_side.get((gid, side), [])
            if len(pits) == 1 and pits[0].get("player_id"):
                cg_team_games += 1
                cg_game_ids.add(gid)
    total_team_games = len(selected) * 2

    # 4) 누적기
    # 일반 스플릿
    reg_bat: dict[str, dict[str, int]] = defaultdict(new_bat)  # regularVsPo.regular
    reg_pit: dict[str, dict[str, int]] = defaultdict(new_pit)
    bat_stadium: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(new_bat))
    pit_stadium: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(new_pit))
    bat_time: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(new_bat))
    pit_time: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(new_pit))
    bat_inning: dict[str, dict[str, dict[str, int]]] = defaultdict(
        lambda: {b: new_bat() for b in INNING_BUCKETS}
    )
    # 방법 A
    vs_throws: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(new_bat))
    vs_bats: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(new_bat))
    h2h_pairs: dict[tuple[str, str], dict[str, int]] = defaultdict(new_bat)  # (batter, pitcher)
    # 투수 최고 경기
    best_games: dict[str, dict[str, Any]] = {}
    # 스타일 산출용 투수 누적
    style_acc: dict[str, dict[str, float]] = defaultdict(
        lambda: {"g": 0, "outs": 0, "so": 0, "hr": 0, "bb": 0, "np": 0, "np_outs": 0, "gsc_sum": 0.0, "gsc_n": 0}
    )

    bat_players: set[str] = set()
    pit_players: set[str] = set()

    verified_team_games = 0
    verified_single = 0
    verified_multi = 0
    verified_by_bf = 0
    verified_by_dp = 0
    verified_pas = 0
    rejected_bf = 0
    rejected_stat = 0
    rejected_seq = 0
    rejected_ghost = 0

    for gid, g in selected.items():
        stadium_key = STADIUM_KEYS.get(str(g.get("stadium_norm") or g.get("stadium") or ""))
        time_bucket = str(g.get("time_bucket") or "")
        time_key = (
            "morning" if time_bucket in TIME_MORNING else "afternoon" if time_bucket in TIME_AFTERNOON else None
        )

        # ---- 1) 일반 스플릿 (구장 · 시간대 · 이닝 · 정규리그 누계) ----
        for side in ("away", "home"):
            # 타자
            for r in bat_by_game_side.get((gid, side), []):
                pid = r.get("player_id")
                if not pid:
                    continue
                bat_players.add(pid)

                add_bat_row(reg_bat[pid], r)
                if stadium_key:
                    add_bat_row(bat_stadium[pid][stadium_key], r)
                if time_key:
                    add_bat_row(bat_time[pid][time_key], r)

                # 이닝 3구간: pas[0] 이닝 번호. SUB/BR_ONLY 는 타석이 아니므로 제외.
                for pa in r.get("pas") or []:
                    if not pa or len(pa) < 2:
                        continue
                    code = pa[1]
                    if code in NON_PA_CODES:
                        continue
                    try:
                        inning = int(pa[0])
                    except Exception:  # noqa: BLE001
                        continue
                    bkey = "early" if inning <= 2 else "mid" if inning <= 4 else "late"
                    add_pa_code(bat_inning[pid][bkey], code)

            # 투수
            for r in pit_by_game_side.get((gid, side), []):
                pid = r.get("player_id")
                if not pid:
                    continue
                pit_players.add(pid)

                add_pit_row(reg_pit[pid], r)
                if stadium_key:
                    add_pit_row(pit_stadium[pid][stadium_key], r)
                if time_key:
                    add_pit_row(pit_time[pid][time_key], r)

                # 인생 등판 점수
                outs = int(r.get("outs") or 0)
                so = int(r.get("so") or 0)
                h = int(r.get("h") or 0)
                er = int(r.get("er") or 0)
                bb = int(r.get("bb") or 0)
                if r.get("gsc2") is not None:
                    score = float(r["gsc2"])
                elif r.get("gsc") is not None:
                    score = float(r["gsc"])
                else:
                    score = float(outs * 3 + so * 2 - h - er * 2 - bb)
                cand = {
                    "date": str(g.get("game_date") or ""),
                    "opp": str(g.get("home_name") if side == "away" else g.get("away_name")),
                    "stadium": str(g.get("stadium_norm") or g.get("stadium") or ""),
                    "result": str(r.get("result") or (g.get(f"{side}_result") or "")),
                    "ip_str": str(r.get("ip_str") or ""),
                    "h": h,
                    "er": er,
                    "bb": bb + int(r.get("ibb") or 0),
                    "so": so,
                    "np": int(r.get("np") or 0) if r.get("np") is not None else None,
                    "score": int(round(score)),
                }
                prev = best_games.get(pid)
                if prev is None or (
                    cand["score"],
                    outs,
                    cand["date"],
                ) > (prev["score"], prev.get("_outs", 0), prev["date"]):
                    cand["_outs"] = outs
                    best_games[pid] = cand

                # 스타일 지표 누적
                sa = style_acc[pid]
                sa["g"] += 1
                sa["outs"] += outs
                sa["so"] += so
                sa["hr"] += int(r.get("hr") or 0)
                sa["bb"] += bb + int(r.get("ibb") or 0)
                if r.get("np") is not None and outs > 0:
                    sa["np"] += int(r["np"])
                    sa["np_outs"] += outs
                sa["gsc_sum"] += score
                sa["gsc_n"] += 1

        # ---- 2) 상대 투수 확정(방법 A+) : 타석 시퀀스 복원 + BF 역추적 100% 체크섬 게이트 ----
        # 완투(투수 1명)뿐 아니라 투수 교체 경기도 bf 로 구간을 잘라
        # (H, HR, BB, HBP, SO) 가 100% 일치하는 경기만 채택한다. 불일치 경기는 자동 제외.
        for pside in ("away", "home"):
            all_pitchers = pit_by_game_side.get((gid, pside), [])
            if not all_pitchers:
                continue
            pitchers = sorted(
                [p for p in all_pitchers if not is_ghost_pitcher(p)],
                key=lambda p: (p.get("order_idx") if p.get("order_idx") is not None else 0),
            )
            if not pitchers:
                rejected_ghost += 1
                continue
            bside = other_side(pside)
            bat_rows = bat_by_game_side.get((gid, bside), [])
            seq = build_pa_sequence(bat_rows)
            if seq is None:
                rejected_seq += 1
                continue

            # 1차: bf 명씩 슬라이싱 + (H, HR, BB, HBP, SO) 100% 일치 체크섬
            segments, reason = verify_pitcher_segments(seq, pitchers)
            via = "bf"
            if segments is None:
                # 2차: 실패 시 DP 동적 분할 — 공식 5종 기록과 100% 일치하는 '유일해'가 있을 때만 채택
                wants = [
                    (
                        int(p.get("h") or 0),
                        int(p.get("hr") or 0),
                        int(p.get("bb") or 0) + int(p.get("ibb") or 0),
                        int(p.get("hbp") or 0),
                        int(p.get("so") or 0),
                    )
                    for p in pitchers
                ]
                chunks = find_unique_partition(seq, wants)
                if chunks is not None:
                    segments = list(zip(pitchers, chunks))
                    via = "dp_unique"
                else:
                    if reason == "bf_mismatch":
                        rejected_bf += 1
                    else:
                        rejected_stat += 1
                    continue

            verified_team_games += 1
            if via == "bf":
                verified_by_bf += 1
            else:
                verified_by_dp += 1
            if len(pitchers) == 1:
                verified_single += 1
            else:
                verified_multi += 1
            verified_pas += len(seq)

            for p_row, chunk in segments:
                p_pid = p_row.get("player_id")
                p_hand = hand_of(p_pid, "t") if p_pid else None
                for b_row, code in chunk:
                    b_pid = b_row.get("player_id")
                    if not b_pid:
                        continue
                    # 타자 vs 투수 손잡이
                    if p_hand:
                        add_pa_code(vs_throws[b_pid][p_hand], code)
                    if p_pid:
                        # 투타 맞대결 H2H (타석 단위 귀속)
                        add_pa_code(h2h_pairs[(b_pid, p_pid)], code)
                        # 투수 vs 타자 손잡이
                        b_hand = hand_of(b_pid, "b")
                        if b_hand:
                            add_pa_code(vs_bats[p_pid][b_hand], code)

    # 5) 포스트시즌 (playoff_boxscores.json) — PO 출전 선수만 regularVsPo 표시
    po_doc = po_doc_pre
    po_games = {int(g["game_idx"]): g for g in (po_doc.get("games") or []) if g.get("game_idx") is not None}
    po_forfeit = {gid for gid, g in po_games.items() if is_forfeit_game(g)}
    po_bat: dict[str, dict[str, int]] = defaultdict(new_bat)
    po_pit: dict[str, dict[str, int]] = defaultdict(new_pit)
    po_bat_rows = 0
    po_pit_rows = 0
    po_rows_no_pid = 0
    for r in po_doc.get("batting") or []:
        gid = int(r.get("game_idx") or 0)
        if gid in po_forfeit:
            continue
        pid = r.get("player_id")
        if not pid:
            po_rows_no_pid += 1
            continue
        if gid not in po_games:
            continue  # 경기 메타가 없는 행은 제외
        pid = resolve(pid)
        r["player_id"] = pid
        add_bat_row(po_bat[pid], r)
        po_bat_rows += 1
        if r.get("name"):
            names_seen.setdefault(pid, str(r["name"]))
    for r in po_doc.get("pitching") or []:
        gid = int(r.get("game_idx") or 0)
        if gid in po_forfeit:
            continue
        pid = r.get("player_id")
        if not pid:
            po_rows_no_pid += 1
            continue
        if gid not in po_games:
            continue
        pid = resolve(pid)
        r["player_id"] = pid
        add_pit_row(po_pit[pid], r)
        po_pit_rows += 1

    # 5-2) 포스트시즌(192경기) 동일 기준 복원 가능률 진단(참고) — PO는 regularVsPo 에만 반영한다.
    po_bat_side: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    po_pit_side: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    for r in po_doc.get("batting") or []:
        po_bat_side[(int(r.get("game_idx") or 0), str(r.get("side") or ""))].append(r)
    for r in po_doc.get("pitching") or []:
        po_pit_side[(int(r.get("game_idx") or 0), str(r.get("side") or ""))].append(r)

    po_stats: dict[str, Any] = {
        "games": len(po_games),
        "sides": 0,
        "verifiedByBf": 0,
        "verifiedByDpUnique": 0,
        "verifiedSingle": 0,
        "verifiedMulti": 0,
        "rejected": 0,
        "noPitRows": 0,
        "allGhost": 0,
    }
    for gid in po_games:
        if gid in po_forfeit:
            continue
        for pside in ("away", "home"):
            all_ps = po_pit_side.get((gid, pside), [])
            if not all_ps:
                po_stats["noPitRows"] += 1
                continue
            psx = sorted(
                [p for p in all_ps if not is_ghost_pitcher(p)],
                key=lambda p: (p.get("order_idx") if p.get("order_idx") is not None else 0),
            )
            if not psx:
                po_stats["allGhost"] += 1
                continue
            po_stats["sides"] += 1
            seq = build_pa_sequence(po_bat_side.get((gid, other_side(pside)), []))
            via = None
            if seq is not None:
                segs, _reason = verify_pitcher_segments(seq, psx)
                if segs is not None:
                    via = "bf"
                else:
                    wants = [
                        (
                            int(p.get("h") or 0),
                            int(p.get("hr") or 0),
                            int(p.get("bb") or 0) + int(p.get("ibb") or 0),
                            int(p.get("hbp") or 0),
                            int(p.get("so") or 0),
                        )
                        for p in psx
                    ]
                    if find_unique_partition(seq, wants) is not None:
                        via = "dp"
            if via == "bf":
                po_stats["verifiedByBf"] += 1
            elif via == "dp":
                po_stats["verifiedByDpUnique"] += 1
            else:
                po_stats["rejected"] += 1
                continue
            if len(psx) == 1:
                po_stats["verifiedSingle"] += 1
            else:
                po_stats["verifiedMulti"] += 1
    po_stats["verified"] = po_stats["verifiedByBf"] + po_stats["verifiedByDpUnique"]
    po_stats["verifiedPct"] = round(po_stats["verified"] / po_stats["sides"] * 100, 1) if po_stats["sides"] else 0
    po_stats["appliedToSplits"] = False
    po_stats["note"] = "포스트시즌은 regularVsPo(정규 vs 가을야구)에만 반영 · 동일 기준 복원 가능률은 참고 진단"

    # 6) 방법 A 전체(투수 확정 경기) 룰: h2h PA >= 6, 상위 5쌍
    h2h_by_batter: dict[str, list[tuple[str, dict[str, int]]]] = defaultdict(list)
    h2h_by_pitcher: dict[str, list[tuple[str, dict[str, int]]]] = defaultdict(list)
    h2h_pairs_kept = 0
    for (b_pid, p_pid), acc in h2h_pairs.items():
        if acc["pa"] < H2H_MIN_PA:
            continue
        h2h_pairs_kept += 1
        h2h_by_batter[b_pid].append((p_pid, acc))
        h2h_by_pitcher[p_pid].append((b_pid, acc))

    def h2h_entry(other_pid: str, acc: dict[str, int], hand: str | None) -> list[Any]:
        out: list[Any] = [other_pid, name_of(other_pid), hand or ""]
        out.extend(vs_tuple(acc))
        return out

    def top_h2h(items: list[tuple[str, dict[str, int]]], hand_key: str) -> list[list[Any]]:
        items_sorted = sorted(items, key=lambda kv: (-kv[1]["pa"], -rates(kv[1])["OPS"], kv[0]))
        return [h2h_entry(pid, acc, hand_of(pid, hand_key)) for pid, acc in items_sorted[:H2H_TOP_N]]

    # 7) 투수 스타일 칩: 분위수 기반
    def pctile(sorted_vals: list[float], v: float) -> float:
        """경험적 백분위(0~1, 동일값은 중간 처리)."""
        n = len(sorted_vals)
        if n == 0:
            return 0.5
        lo = 0
        hi = 0
        for x in sorted_vals:
            if x < v:
                lo += 1
            if x <= v:
                hi += 1
        return ((lo + hi) / 2) / n

    qual: list[tuple[str, dict[str, float]]] = []
    metrics: dict[str, dict[str, float]] = {}
    for pid, sa in style_acc.items():
        if sa["outs"] < STYLE_MIN_OUTS or sa["g"] < STYLE_MIN_G or sa["outs"] <= 0:
            continue
        m = {
            "k7": sa["so"] * 21 / sa["outs"],
            "bb7": sa["bb"] * 21 / sa["outs"],
            "hr7": sa["hr"] * 21 / sa["outs"],
            "ppg": (sa["np"] / sa["np_outs"]) * 3 if sa["np_outs"] > 0 else math.nan,  # P/IP
            "gsc": sa["gsc_sum"] / sa["gsc_n"] if sa["gsc_n"] > 0 else math.nan,
            "ipg": sa["outs"] / sa["g"] if sa["g"] > 0 else math.nan,  # 경기당 아웃카운트
        }
        metrics[pid] = m
        qual.append((pid, m))

    def sorted_vals(key: str) -> list[float]:
        vals = [m[key] for _, m in qual if not math.isnan(m[key])]
        return sorted(vals)

    dist = {key: sorted_vals(key) for key in ("k7", "bb7", "hr7", "ppg", "gsc", "ipg")}
    q_meta = {}
    for key, vals in dist.items():
        if vals:
            q_meta[key] = {
                "n": len(vals),
                "q20": round(vals[min(len(vals) - 1, int(0.2 * (len(vals) - 1)))], 3),
                "q50": round(vals[min(len(vals) - 1, int(0.5 * (len(vals) - 1)))], 3),
                "q80": round(vals[min(len(vals) - 1, int(0.8 * (len(vals) - 1)))], 3),
            }

    pitcher_style: dict[str, list[str]] = {}
    for pid, m in qual:
        # 각 지표의 '잘하는 방향' 백분위 (1에 가까울수록 리그 상위)
        cands: list[tuple[float, str]] = []
        if not math.isnan(m["k7"]):
            cands.append((pctile(dist["k7"], m["k7"]), "⚡ 탈삼진형"))
        if not math.isnan(m["bb7"]):
            cands.append((1 - pctile(dist["bb7"], m["bb7"]), "🎯 제구 안정형"))
        if not math.isnan(m["hr7"]):
            cands.append((1 - pctile(dist["hr7"], m["hr7"]), "💣 장타 억제형"))
        if not math.isnan(m["gsc"]):
            cands.append((pctile(dist["gsc"], m["gsc"]), "🧱 위기 관리형"))
        if not math.isnan(m["ipg"]):
            # 이닝 이터: 경기당 소화 아웃카운트가 많을수록(꾸준히 긴 이닝) + 투구 효율(P/IP 낮음) 보조
            ip_score = pctile(dist["ipg"], m["ipg"])
            if not math.isnan(m["ppg"]):
                ip_score = 0.75 * ip_score + 0.25 * (1 - pctile(dist["ppg"], m["ppg"]))
            cands.append((ip_score, "🏃 이닝 이터"))
        cands.sort(key=lambda c: (-c[0], c[1]))
        chips: list[str] = []
        if cands and cands[0][0] >= 0.72:
            chips.append(cands[0][1])
            if len(cands) > 1 and cands[1][0] >= 0.80:
                chips.append(cands[1][1])
        if chips:
            pitcher_style[pid] = chips

    # 8) players 페이로드 조립 — 투타 겸업 선수가 많아 역할별로 b(타자)/p(투수) 하위 객체에 분리한다.
    #    (같은 선수가 타자·투수 양쪽 모두로 스플릿을 가질 수 있어 최상위에 두면 키가 충돌한다)
    players: dict[str, dict[str, Any]] = {}

    def out_player(pid: str) -> dict[str, Any]:
        d = players.get(pid)
        if d is None:
            d = {}
            players[pid] = d
        return d

    # 8-1) 타자 스플릿
    for pid in sorted(bat_players):
        d = out_player(pid)
        rb: dict[str, Any] = {}
        # 방법 A: vs 우투/좌투
        vt: dict[str, list[Any]] = {}
        for hand in ("R", "L"):
            a = vs_throws.get(pid, {}).get(hand)
            if a and a["pa"] > 0:
                vt[hand] = vs_tuple(a)
        if vt:
            rb["vsThrows"] = vt
        # 태장 1~4구장
        st = {}
        for sk in ("태장1", "태장2", "태장3", "태장4"):
            a = bat_stadium.get(pid, {}).get(sk)
            if a and a["g"] > 0:
                st[sk] = bat_stadium_tuple(a)
        if st:
            rb["stadiums"] = st
        # 아침/오후
        ts = {}
        for tk in ("morning", "afternoon"):
            a = bat_time.get(pid, {}).get(tk)
            if a and a["g"] > 0:
                ts[tk] = bat_time_tuple(a)
        if ts:
            rb["timeSplits"] = ts
        # 이닝 3구간
        inn = {}
        for bk in INNING_BUCKETS:
            a = bat_inning.get(pid, {}).get(bk)
            if a and a["pa"] > 0:
                inn[bk] = bat_inning_tuple(a)
        if inn:
            rb["inningSplits"] = inn
        # 정규 vs PO
        po_a = po_bat.get(pid)
        if po_a and po_a["g"] > 0:
            reg_a = reg_bat.get(pid) or new_bat()
            rb["regularVsPo"] = {
                "regular": bat_stadium_tuple(reg_a),
                "po": bat_stadium_tuple(po_a),
            }
        # H2H
        h2h = h2h_by_batter.get(pid)
        if h2h:
            rb["h2h"] = top_h2h(h2h, "t")
        if rb:
            d["b"] = rb

    # 8-2) 투수 스플릿
    for pid in sorted(pit_players):
        d = out_player(pid)
        rp: dict[str, Any] = {}
        vb: dict[str, list[Any]] = {}
        for hand in ("R", "L"):
            a = vs_bats.get(pid, {}).get(hand)
            if a and a["pa"] > 0:
                vb[hand] = vs_tuple(a)
        if vb:
            rp["vsBats"] = vb
        st = {}
        for sk in ("태장1", "태장2", "태장3", "태장4"):
            a = pit_stadium.get(pid, {}).get(sk)
            if a and a["g"] > 0:
                st[sk] = pit_stadium_tuple(a)
        if st:
            rp["stadiums"] = st
        ts = {}
        for tk in ("morning", "afternoon"):
            a = pit_time.get(pid, {}).get(tk)
            if a and a["g"] > 0:
                ts[tk] = pit_time_tuple(a)
        if ts:
            rp["timeSplits"] = ts
        po_a = po_pit.get(pid)
        if po_a and po_a["g"] > 0:
            reg_a = reg_pit.get(pid) or new_pit()
            rp["regularVsPo"] = {
                "regular": pit_stadium_tuple(reg_a),
                "po": pit_stadium_tuple(po_a),
            }
        h2h = h2h_by_pitcher.get(pid)
        if h2h:
            rp["h2h"] = top_h2h(h2h, "b")
        best = best_games.get(pid)
        if best:
            best = {k: v for k, v in best.items() if not k.startswith("_")}
            rp["pitcherBest"] = best
        style = pitcher_style.get(pid)
        if style:
            rp["pitcherStyle"] = style
        if rp:
            d["p"] = rp

    # 비출전/유령 키 제거 + 선수 ID 정렬(재현성)
    players = {pid: players[pid] for pid in sorted(players) if players[pid]}

    meta = {
        "generatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "rateScale": RATE_SCALE,
        "roleKeys": {"b": "타자 스플릿", "p": "투수 스플릿"},
        "seasonRange": [MIN_SEASON, max_season],
        "excludedSeasons": sorted(EXCLUDED_SEASONS),
        "forfeitExcluded": True,
        "method": "상대 투수 확정 경기 기준(완투 + 투수교체 BF·기록 100% 일치) · 불일치 경기 제외",
        "counts": {
            "players": len(players),
            "batters": len(bat_players),
            "pitchers": len(pit_players),
            "regularGames": len(selected),
            "excludedNonRegularGames": excluded_non_regular,
            "excludedPoGames": excluded_po,
            "teamGames": total_team_games,
            "cgGames": len(cg_game_ids),
            "cgTeamGames": cg_team_games,
            "cgPct": round(cg_team_games / total_team_games * 100, 1) if total_team_games else 0,
            "verifiedTeamGames": verified_team_games,
            "verifiedPct": round(verified_team_games / total_team_games * 100, 1) if total_team_games else 0,
            "verifiedSingle": verified_single,
            "verifiedMulti": verified_multi,
            "verifiedByBf": verified_by_bf,
            "verifiedByDpUnique": verified_by_dp,
            "verifiedPas": verified_pas,
            "rejectedBfMismatch": rejected_bf,
            "rejectedStatMismatch": rejected_stat,
            "rejectedSequence": rejected_seq,
            "rejectedGhost": rejected_ghost,
            "po": po_stats,
            "h2hPairs": h2h_pairs_kept,
            "poBatRows": po_bat_rows,
            "poPitRows": po_pit_rows,
            "batRowsNoPid": bat_rows_no_pid,
            "pitRowsNoPid": pit_rows_no_pid,
            "poRowsNoPid": po_rows_no_pid,
        },
        "thresholds": {
            "h2hMinPa": H2H_MIN_PA,
            "h2hTopN": H2H_TOP_N,
            "styleMinOuts": STYLE_MIN_OUTS,
            "styleMinG": STYLE_MIN_G,
            "styleQuantiles": q_meta,
        },
        "timeBuckets": {
            "morning": "아침(10시 전 첫 경기)",
            "afternoon": "오전·오후(10:00~16:59, 낮·오후)",
            "excluded": "저녁(17시 이후) 제외",
        },
        "fields": FIELDS,
        "notes": [
            f"{MIN_SEASON}~{max_season} 정규리그 · 몰수경기 · 스테이지/컵대회 경기 · 포스트시즌 game_idx 제외",
            "players[선수ID].b = 타자 스플릿, .p = 투수 스플릿 (투타 겸업 분리)",
            "각 스플릿 값은 배열이며 필드 순서는 meta.fields 참고. AVG/OBP/SLG/OPS/ERA7 은 ×1000 정수(meta.rateScale)",
            "상대 투수 확정 경기 기준(완투 + 투수교체 BF·기록 100% 일치) · 불일치 경기 제외",
            "vsThrows/vsBats/h2h 는 타석 시퀀스를 타순 규칙(이전 이닝 마지막 타자의 다음 타순부터 · 같은 타순 대타는 sub_order 순 · SUB/BR_ONLY 제외)으로 복원한다.",
            "1차로 order_idx 순 bf 명 슬라이싱 후 각 투수의 공식 (H, HR, BB, HBP, SO) 100% 일치를 검증하고,",
            "실패한 경기는 DP 동적 분할로 같은 5종 기록과 100% 일치하는 유일해가 있을 때만 추가 채택한다(bf_mismatch·stat_mismatch·모호해는 제외).",
            "투수 공식 outs 는 타석 기록(pas)만으로 재현되지 않아(검증 경기에서도 일치율 약 77%) 경성 제약으로 쓰지 않았다.",
            "BB는 고의볼넷(IBB) 포함, OBP = (H+BB+HBP)/(AB+BB+HBP+SF), SLG = 총루타/AB",
            "투수 스타일 칩은 2010~2026 정규리그 통산(10이닝·3경기 이상) 실측 분위수 기반 참고 지표",
            "포스트시즌(regularVsPo.po)은 playoff_boxscores.json의 PO 출전 선수만 표시",
        ],
    }
    return {"meta": meta, "players": players}


def _safe_prefix(player_id: Any) -> str:
    """샤드 파일명 방어 — 소문자 a-z0-9_ 만 허용하고 2자로 패딩."""
    raw = str(player_id)[:SHARD_PREFIX_LEN].lower()
    prefix = re.sub(r"[^a-z0-9_]", "_", raw)
    if len(prefix) < SHARD_PREFIX_LEN:
        prefix = prefix.ljust(SHARD_PREFIX_LEN, "_")
    return prefix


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


def write_split_shards(doc: dict[str, Any]) -> dict[str, Any]:
    """player_splits.json 의 players 를 player_id 앞 2자(소문자) 샤드로 분할한다.

    - public/data/games/splits/{prefix}.json : {"<playerId>": <players[playerId]>, ...}
    - public/data/games/splits/index.json    : {"meta": <원본 meta>, "shards": {prefix: 선수 수}, ...}
    전체 2.2MB(player_splits.json) 대신 필요한 선수의 샤드 1개(수 KB)만 받게 한다.
    - 쓰기 완료 후에만 잔여 구형 샤드 삭제 · 내용 같으면 무저장 · allow_nan=False
    """
    players = doc.get("players") or {}
    shards: dict[str, dict[str, Any]] = {}
    for player_id, entry in players.items():
        prefix = _safe_prefix(player_id)
        shards.setdefault(prefix, {})[player_id] = entry

    SPLITS_DIR.mkdir(parents=True, exist_ok=True)
    total_bytes = 0
    max_shard = (0, "")
    changed = 0
    written: set[str] = {"index.json"}
    for prefix in sorted(shards):
        text = json.dumps(shards[prefix], ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        fname = f"{prefix}.json"
        if _write_if_changed_atomic(SPLITS_DIR / fname, text):
            changed += 1
        written.add(fname)
        size = len(text.encode("utf-8"))
        total_bytes += size
        if size > max_shard[0]:
            max_shard = (size, prefix)

    # 쓰기 완료 후에만 잔여 구형 샤드 정리
    for old in SPLITS_DIR.glob("*.json"):
        if old.name not in written:
            old.unlink()

    index = {
        "version": 1,
        "generatedAt": doc["meta"].get("generatedAt"),
        "prefixLen": SHARD_PREFIX_LEN,
        "playerCount": len(players),
        "shards": {prefix: len(shards[prefix]) for prefix in sorted(shards)},
        "meta": doc["meta"],
    }
    index_text = json.dumps(index, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    if _write_if_changed_atomic(SPLITS_DIR / "index.json", index_text):
        changed += 1
    return {
        "shards": len(shards),
        "players": len(players),
        "bytes": total_bytes,
        "maxShard": max_shard,
        "indexBytes": len(index_text.encode("utf-8")),
        "changedFiles": changed,
    }


def _strip_generated_at(meta: Any) -> Any:
    if not isinstance(meta, dict):
        return meta
    return {k: v for k, v in meta.items() if k != "generatedAt"}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WONJU.GG 선수 스플릿 경량 JSON 생성")
    parser.add_argument("--force", action="store_true", help="선수 수가 기존 대비 10%% 이상 줄어도 강제로 덮어쓴다")
    args = parser.parse_args(argv)

    try:
        doc = build()
    except Exception as exc:  # noqa: BLE001 - Fail-Closed
        print(f"❌ player_splits 빌드 중단: {exc}", file=sys.stderr)
        return 1

    meta = doc["meta"]
    players = doc["players"]
    if not players:
        print("❌ player_splits 결과 선수 0명 — 기존 파일을 덮어쓰지 않습니다.", file=sys.stderr)
        return 1

    # Fail-Closed: 선수 수 10% 이상 급감 시 기존 파일 보호
    existing_doc: Any = None
    if OUT_PATH.exists():
        try:
            existing_doc = load_json_strict(OUT_PATH, "player_splits.json")
        except Exception:  # noqa: BLE001
            existing_doc = None
    if isinstance(existing_doc, dict):
        old_players = existing_doc.get("players") or {}
        if (
            isinstance(old_players, dict)
            and len(old_players) > 0
            and len(players) < len(old_players) * 0.9
            and not args.force
        ):
            print(
                f"❌ player_splits 선수 수 급감 ({len(old_players)} → {len(players)}) — 기존 파일을 보존하고 중단합니다 "
                "(의도한 재구성이면 --force).",
                file=sys.stderr,
            )
            return 1
        if old_players == players and _strip_generated_at(existing_doc.get("meta")) == _strip_generated_at(meta):
            # players·meta 가 같으면 generatedAt 만 다른 재저장을 하지 않는다.
            doc = {"meta": existing_doc.get("meta") or {}, "players": players}
            shard_stats = write_split_shards(doc)
            print(
                f"[noop] player_splits 변경 없음 — players {len(players):,}명 · "
                f"샤드 {shard_stats['shards']}개 (갱신 {shard_stats['changedFiles']}파일)"
            )
            return 0

    payload = json.dumps(doc, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    _write_if_changed_atomic(OUT_PATH, payload)
    shard_stats = write_split_shards(doc)
    gz = len(gzip.compress(payload.encode("utf-8"), compresslevel=9))
    raw = len(payload.encode("utf-8"))
    print(f"✅ {OUT_PATH.relative_to(ROOT)} 생성 완료")
    print(f"   players {meta['counts']['players']:,}명 (타자 {meta['counts']['batters']:,} · 투수 {meta['counts']['pitchers']:,})")
    c = meta["counts"]
    po = c["po"]
    print(
        f"   상대 투수 확정 {c['verifiedTeamGames']:,}/{c['teamGames']:,} ({c['verifiedPct']}%) "
        f"= 완투 {c['verifiedSingle']:,} + 투수교체 {c['verifiedMulti']:,} "
        f"[BF슬라이싱 {c['verifiedByBf']:,} · DP유일해 {c['verifiedByDpUnique']:,}] "
        f"(제외 bf {c['rejectedBfMismatch']:,} · stat {c['rejectedStatMismatch']:,} · seq {c['rejectedSequence']:,} · ghost {c['rejectedGhost']:,})"
    )
    print(
        f"   PO 진단 {po['games']}경기 {po['verified']}/{po['sides']} ({po['verifiedPct']}%) "
        f"= BF {po['verifiedByBf']} + DP유일해 {po['verifiedByDpUnique']} (splits 미반영)"
    )
    print(f"   h2h 페어 {c['h2hPairs']:,} · PO 타자 {c['poBatRows']:,}행 · 검증 타석 {c['verifiedPas']:,}")
    print(f"   raw {raw / 1024:.1f}KB · gzip {gz / 1024:.1f}KB")
    print(
        f"   샤드 {shard_stats['shards']}개 · {shard_stats['bytes'] / 1024:.1f}KB "
        f"(최대 {shard_stats['maxShard'][1]}.json {shard_stats['maxShard'][0] / 1024:.1f}KB) · "
        f"index {shard_stats['indexBytes'] / 1024:.1f}KB"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
