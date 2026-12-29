#!/usr/bin/env python3
"""Build the compact player title/achievement badge bundle.

Reads official season tables + boxscore-level game rows (2008~2026, **2010 제외**)
and writes `public/data/games/player_badges.json` — one compact, gzip-friendly
JSON file that the player profile loads lazily for the "칭호·업적 배지" bar/modal.

Inputs
  data/out/batter_seasons.json / pitcher_seasons.json    (공식 시즌, 2010 없음)
  data/out/games/game_bat_YYYY.json / game_pit_YYYY.json (경기별 박스스코어)
  data/out/games/games_YYYY.json                         (날짜·구장·시간대)
  data/out/games/hr_breakdown.json                       (장외홈런, 2010 키 제외)
  public/data/games/lineup_defense.json                  (2024~2026 수비 추정 실책)
  public/data/games/players_meta.json                    (표시용 선수명)
  config/player-aliases.json                             (레거시 gameone ID → 통합 ID)

Output
  public/data/games/player_badges.json
    meta.catalog[] : { id, label, emoji, tier, cat, desc, vt, count, topPct }
    players        : { playerId: [[badgeId, value], ...] }   (초경량 배열)
      · value 는 숫자/짧은 문자열이며, 표시 문구는 catalog[].vt 의 `{v}` 에 치환한다.

Rules
  · 2010 시즌은 공식 시즌표가 없으므로 박스스코어·장외홈런 집계에서 모두 제외.
  · 몰수/취소 경기(타격·투구 0행, is_forfeit_candidate)는 자동 제외.
  · 희귀도(상위 X%) = 획득 인원 / 전체 추적 선수(2008~2026 공식·박스 기록 보유).
  · tier: legend(전설) ≤ 3% / rare(희귀) ≤ 15% / common(일반) > 15%.

Usage
  python3 scripts/build_badges.py
  python3 scripts/build_badges.py --quiet
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "out"
OUT_GAMES = OUT / "games"
PUB = ROOT / "public" / "data"
PUB_GAMES = PUB / "games"
OUT_PATH = PUB_GAMES / "player_badges.json"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"
KST = timezone(timedelta(hours=9))
SEASON_FILE_RE = re.compile(r"^games_(\d{4})\.json$")


def discover_seasons() -> list[int]:
    """`data/out/games/games_*.json` 에서 시즌을 동적으로 탐색한다 (2027+ 자동 반영, 2010 포함 — 내부에서 제외)."""
    years: set[int] = set()
    if OUT_GAMES.exists():
        for fp in OUT_GAMES.glob("games_*.json"):
            m = SEASON_FILE_RE.match(fp.name)
            if m:
                years.add(int(m.group(1)))
    return sorted(years) if years else list(range(2008, 2027))


SEASONS = discover_seasons()
EXCLUDED_SEASONS = {2010}

TIER_LABELS = {"legend": "전설", "rare": "희귀", "common": "일반"}

# 구장 표기 통일 (build_game_ml.py norm_stadium_alias 와 동일 규칙)
STADIUM_ALIASES = {
    "제1구장": "태장1구장",
    "1구장": "태장1구장",
    "제2구장": "태장2구장",
    "2구장": "태장2구장",
    "제3구장": "태장3구장",
    "3구장": "태장3구장",
    "제4구장": "태장4구장",
    "4구장": "태장4구장",
    "치악야구장": "치악",
    "원주중학교": "원중",
    "우산1구장": "우산동1구장",
    "우산2구장": "우산동2구장",
}

# ── 배지 카탈로그 정의 (표시 이름은 공백 포함 8자 이내) ─────────────────────────
# cat: power | eye | contact | speed | vibe | humor | defense | pitching
# vt : 실제 수치 표시 템플릿. `{v}` 자리에 players[pid] 의 value 가 들어간다.
CATALOG_DEFS: list[dict[str, str]] = [
    # 파워 / 장타
    {
        "id": "otf",
        "label": "장외홈런 왕",
        "emoji": "🚀",
        "cat": "power",
        "vt": "통산 장외홈런 {v}개",
        "desc": "통산 장외홈런(담장 밖) 3개 이상",
    },
    {
        "id": "hr",
        "label": "담장 파괴자",
        "emoji": "💪",
        "cat": "power",
        "vt": "통산 홈런 {v}개",
        "desc": "통산 홈런 5개 이상",
    },
    {
        "id": "d2",
        "label": "2루타 공장",
        "emoji": "🏭",
        "cat": "power",
        "vt": "통산 2루타 {v}개",
        "desc": "통산 2루타 15개 이상",
    },
    # 선구안 / 출루
    {
        "id": "bb",
        "label": "볼넷 장인",
        "emoji": "👀",
        "cat": "eye",
        "vt": "통산 볼넷 {v}개",
        "desc": "통산 볼넷 50개 이상",
    },
    {
        "id": "obp",
        "label": "출루율 괴물",
        "emoji": "🧲",
        "cat": "eye",
        "vt": "통산 출루율 {v}",
        "desc": "타석 100 이상 · 통산 출루율 .600 이상",
    },
    {
        "id": "hbp",
        "label": "사구 자석",
        "emoji": "🩹",
        "cat": "humor",
        "vt": "통산 사구 {v}개",
        "desc": "통산 몸에 맞는 공(사구) 5개 이상 — 공짜 출루의 달인",
    },
    # 컨택 / 클러치 / 한 경기 인생작
    {
        "id": "mhr",
        "label": "멀티홈런",
        "emoji": "🦸",
        "cat": "contact",
        "vt": "{v}",
        "desc": "한 경기 2홈런 이상",
    },
    {
        "id": "cycle",
        "label": "사이클링 히트",
        "emoji": "🌈",
        "cat": "contact",
        "vt": "{v}",
        "desc": "한 경기에서 단타·2루타·3루타·홈런을 모두 기록",
    },
    {
        "id": "rbi6",
        "label": "6타점 폭격기",
        "emoji": "💣",
        "cat": "contact",
        "vt": "{v}",
        "desc": "한 경기 6타점 이상",
    },
    {
        "id": "hits",
        "label": "안타 제조기",
        "emoji": "🏏",
        "cat": "contact",
        "vt": "통산 안타 {v}개",
        "desc": "통산 안타 50개 이상",
    },
    # 스피드 / 주루
    {
        "id": "sb",
        "label": "대도",
        "emoji": "💨",
        "cat": "speed",
        "vt": "통산 도루 {v}개",
        "desc": "통산 도루 100개 이상",
    },
    {
        "id": "ifh",
        "label": "내야안타 달인",
        "emoji": "🎯",
        "cat": "speed",
        "vt": "통산 내야안타 {v}개",
        "desc": "통산 내야안타 10개 이상",
    },
    # 시간대 / 구장 / 개근
    {
        "id": "early",
        "label": "얼리버드",
        "emoji": "🌅",
        "cat": "vibe",
        "vt": "아침·오전 타율 {v}",
        "desc": "아침·오전(11시 이전) 경기 40타석 이상 · 타율 .480 이상",
    },
    {
        "id": "afternoon",
        "label": "오후 지배자",
        "emoji": "☀️",
        "cat": "vibe",
        "vt": "오후 타율 {v}",
        "desc": "오후 경기 60타석 이상 · 타율 .500 이상",
    },
    {
        "id": "stadium",
        "label": "태장 지박령",
        "emoji": "🏟️",
        "cat": "vibe",
        "vt": "{v}",
        "desc": "태장1~4구장 중 한 구장에서 75경기 이상 출전",
    },
    {
        "id": "ten",
        "label": "10년 개근",
        "emoji": "📅",
        "cat": "vibe",
        "vt": "{v}시즌 개근",
        "desc": "활동 시즌 10시즌 이상",
    },
    {
        "id": "iron",
        "label": "철인",
        "emoji": "🦾",
        "cat": "vibe",
        "vt": "통산 {v}경기",
        "desc": "통산 150경기 이상 출전",
    },
    # 웃긴 / 수비
    {
        "id": "golden",
        "label": "골든 솜브레로",
        "emoji": "🤠",
        "cat": "humor",
        "vt": "{v}",
        "desc": "한 경기 4삼진",
    },
    {
        "id": "speed",
        "label": "타격보다 주루",
        "emoji": "🏃",
        "cat": "humor",
        "vt": "{v}",
        "desc": "통산 도루 ≥ 통산 안타 (도루 10개 이상)",
    },
    {
        "id": "def",
        "label": "철벽 수비",
        "emoji": "🛡️",
        "cat": "defense",
        "vt": "{v}",
        "desc": "2024~2026 수비 20경기 이상 · 경기당 추정 실책 0.15개 이하",
    },
    # 투수
    {
        "id": "k",
        "label": "탈삼진 머신",
        "emoji": "🔥",
        "cat": "pitching",
        "vt": "통산 탈삼진 {v}개",
        "desc": "통산 탈삼진 100개 이상",
    },
    {
        "id": "ip",
        "label": "이닝이터",
        "emoji": "🏋️",
        "cat": "pitching",
        "vt": "통산 {v}이닝",
        "desc": "통산 400아웃(133.1이닝) 이상",
    },
    {
        "id": "sho",
        "label": "완봉의 사나이",
        "emoji": "🧊",
        "cat": "pitching",
        "vt": "완봉 {v}회",
        "desc": "완봉 1회 이상",
    },
    {
        "id": "control",
        "label": "제구 마스터",
        "emoji": "🎛️",
        "cat": "pitching",
        "vt": "{v}",
        "desc": "90아웃 이상 · BB/9 4.5 이하",
    },
    {
        "id": "closer",
        "label": "소방수",
        "emoji": "🚒",
        "cat": "pitching",
        "vt": "통산 세이브 {v}개",
        "desc": "통산 세이브 1개 이상",
    },
    {
        "id": "mound",
        "label": "마운드 일꾼",
        "emoji": "⚾",
        "cat": "pitching",
        "vt": "통산 {v}경기 등판",
        "desc": "공식 등판 10경기 이상",
    },
]

CATALOG_ORDER = {d["id"]: i for i, d in enumerate(CATALOG_DEFS)}

# 수비 집계 대상 포지션 (lineup_defense.meta.positions 인덱스 기준)
FIELD_POSITIONS = ("C", "1B", "2B", "3B", "SS", "LF", "CF", "RF")


# ── 유틸 ────────────────────────────────────────────────────────────────────


def load_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def resolve_factory(aliases: dict[str, str]):
    def resolve(pid: Any) -> str | None:
        if pid is None:
            return None
        s = str(pid).strip()
        if not s or s.lower() == "none":
            return None
        return aliases.get(s, s)

    return resolve


def norm_stadium(name: Any) -> str:
    s = re.sub(r"\s+", "", str(name or ""))
    return STADIUM_ALIASES.get(s, s)


def fmt_avg(v: float) -> str:
    """0.540 → '.540' (타율 표기 통일)"""
    return f"{v:.3f}".replace("0.", ".", 1) if v < 1 else f"{v:.3f}"


def fmt_ip(outs: int | float) -> str:
    o = int(outs)
    return f"{o // 3}.{o % 3}"


def game_date_text(ginfo: dict[str, Any] | None, year: int) -> str:
    gd = str((ginfo or {}).get("game_date") or "")
    if gd:
        return gd.replace("-", ".")
    md = str((ginfo or {}).get("date_mmdd") or "")
    return f"{year}.{md}" if md else str(year)


def display_value(vt: str, value: str) -> str:
    return vt.replace("{v}", str(value))


# ── 빌드 ────────────────────────────────────────────────────────────────────


def build(quiet: bool = False) -> dict[str, Any]:
    aliases: dict[str, str] = (load_json(ALIAS_PATH, {}) or {}).get("aliases", {}) or {}
    resolve = resolve_factory(aliases)

    batter_seasons = load_json(OUT / "batter_seasons.json", []) or []
    pitcher_seasons = load_json(OUT / "pitcher_seasons.json", []) or []
    players_meta = load_json(PUB_GAMES / "players_meta.json", {}) or {}
    hr_breakdown = load_json(OUT_GAMES / "hr_breakdown.json", {}) or {}
    lineup_defense = load_json(PUB_GAMES / "lineup_defense.json", {}) or {}

    # ── 경기 메타 (2010 제외, 몰수 후보 경기 제외) ─────────────────────────
    games: dict[int, dict[str, Any]] = {}
    forfeit_ids: set[int] = set()
    skipped_2010_games = 0
    for yr in SEASONS:
        if yr in EXCLUDED_SEASONS:
            rows = load_json(OUT_GAMES / f"games_{yr}.json", []) or []
            skipped_2010_games = len(rows)
            continue
        for g in load_json(OUT_GAMES / f"games_{yr}.json", []) or []:
            gid = g.get("game_idx")
            if gid is None:
                continue
            gid_i = int(gid)
            g = dict(g)
            g["_year"] = yr
            games[gid_i] = g
            if g.get("is_forfeit_candidate"):
                forfeit_ids.add(gid_i)

    # ── 공식 시즌 집계 (2010 행 존재 시 방어적 제외) ────────────────────────
    bat_off: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    pit_off: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    seasons_by_pid: dict[str, set[int]] = defaultdict(set)

    for r in batter_seasons:
        pid = resolve(r.get("player_id"))
        if not pid:
            continue
        yr = int(r.get("season") or 0)
        if yr in EXCLUDED_SEASONS or yr <= 0:
            continue
        d = bat_off[pid]
        for k in (
            "g", "pa", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp",
            "so", "sb", "cs", "sf", "sh", "ibb",
        ):
            d[k] += float(r.get(k) or 0)
        seasons_by_pid[pid].add(yr)

    for r in pitcher_seasons:
        pid = resolve(r.get("player_id"))
        if not pid:
            continue
        yr = int(r.get("season") or 0)
        if yr in EXCLUDED_SEASONS or yr <= 0:
            continue
        d = pit_off[pid]
        for k in (
            "g", "w", "l", "sv", "hld", "bsv", "cg", "sho", "outs", "bf", "ab",
            "h", "hr", "r", "er", "bb", "ibb", "hbp", "so", "wp", "bk", "np",
            "sh", "sf",
        ):
            d[k] += float(r.get(k) or 0)
        seasons_by_pid[pid].add(yr)

    # ── 박스스코어 집계 (2010 제외 · 몰수경기 제외) ─────────────────────────
    bx_bat: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    bx_bat_feats: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    bx_bat_time: dict[str, dict[str, list[float]]] = defaultdict(
        lambda: defaultdict(lambda: [0.0, 0.0, 0.0])  # bucket → [pa, ab, h]
    )
    bx_bat_stadium: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    bx_pit: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    bx_pit_feats: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))

    # 한 경기 인생작 후보: pid → {"mhr": (hr, rbi, date), "rbi6": (rbi, date), "cycle": date, "golden": date}
    best_feats: dict[str, dict[str, Any]] = defaultdict(dict)

    skipped_box_rows = 0
    zero_row_games = 0
    zero_row_pit_only = 0
    box_2010_rows = 0
    bat_games_seen: set[int] = set()
    pit_games_seen: set[int] = set()

    for yr in SEASONS:
        if yr in EXCLUDED_SEASONS:
            box_2010_rows += len(load_json(OUT_GAMES / f"game_bat_{yr}.json", []) or [])
            box_2010_rows += len(load_json(OUT_GAMES / f"game_pit_{yr}.json", []) or [])
            continue

        for r in load_json(OUT_GAMES / f"game_bat_{yr}.json", []) or []:
            gid = int(r.get("game_idx") or 0)
            if gid in forfeit_ids:
                skipped_box_rows += 1
                continue
            pid = resolve(r.get("player_id"))
            if not pid:
                skipped_box_rows += 1
                continue
            ginfo = games.get(gid)
            bat_games_seen.add(gid)
            d = bx_bat[pid]
            d["g"] += 1
            for k in ("pa", "ab", "h", "d2", "d3", "hr", "rbi", "r", "bb", "hbp", "so", "sb", "sh", "sf", "ifh", "over_wall", "roe"):
                d[k] += float(r.get(k) or 0)
            f = bx_bat_feats[pid]
            if r.get("is_cycle"):
                f["cycle"] += 1
                if "cycle" not in best_feats[pid]:
                    best_feats[pid]["cycle"] = game_date_text(ginfo, yr)
            if r.get("is_golden_sombrero") or int(r.get("so") or 0) >= 4:
                f["golden"] += 1
                date_txt = game_date_text(ginfo, yr)
                if "golden" not in best_feats[pid] or date_txt > best_feats[pid]["golden"]:
                    best_feats[pid]["golden"] = date_txt
            hr_v = int(r.get("hr") or 0)
            rbi_v = int(r.get("rbi") or 0)
            if hr_v >= 2:
                f["hr2"] += 1
                cand = (hr_v, rbi_v, game_date_text(ginfo, yr))
                if "mhr" not in best_feats[pid] or cand[:2] > best_feats[pid]["mhr"][:2] or (
                    cand[:2] == best_feats[pid]["mhr"][:2] and cand[2] > best_feats[pid]["mhr"][2]
                ):
                    best_feats[pid]["mhr"] = cand
            if rbi_v >= 6:
                f["rbi6"] += 1
                cand6 = (rbi_v, game_date_text(ginfo, yr))
                if "rbi6" not in best_feats[pid] or cand6[0] > best_feats[pid]["rbi6"][0] or (
                    cand6[0] == best_feats[pid]["rbi6"][0] and cand6[1] > best_feats[pid]["rbi6"][1]
                ):
                    best_feats[pid]["rbi6"] = cand6
            tb = str((ginfo or {}).get("time_bucket") or "")
            pa_v = int(r.get("pa") or 0)
            if tb and pa_v > 0:
                t = bx_bat_time[pid][tb]
                t[0] += pa_v
                t[1] += int(r.get("ab") or 0)
                t[2] += int(r.get("h") or 0)
            st = norm_stadium((ginfo or {}).get("stadium_norm") or (ginfo or {}).get("stadium"))
            if st:
                bx_bat_stadium[pid][st] += 1

        for r in load_json(OUT_GAMES / f"game_pit_{yr}.json", []) or []:
            gid = int(r.get("game_idx") or 0)
            if gid in forfeit_ids:
                skipped_box_rows += 1
                continue
            pid = resolve(r.get("player_id"))
            if not pid:
                skipped_box_rows += 1
                continue
            pit_games_seen.add(gid)
            d = bx_pit[pid]
            d["g"] += 1
            if r.get("is_starter"):
                d["gs"] += 1
            if r.get("is_reliever"):
                d["gr"] += 1
            if r.get("is_finisher"):
                d["fin"] += 1
            for k in ("outs", "bf", "ab", "h", "hr", "r", "er", "bb", "hbp", "so", "np", "wp", "bk", "sh", "sf"):
                d[k] += float(r.get(k) or 0)
            f = bx_pit_feats[pid]
            if r.get("is_sho"):
                f["sho"] += 1

    # 행이 하나도 없는 경기(몰수·취소) 카운트
    for gid in games:
        has_bat = gid in bat_games_seen
        has_pit = gid in pit_games_seen
        if not has_bat and not has_pit:
            zero_row_games += 1
        elif not has_bat and has_pit:
            zero_row_pit_only += 1

    # ── 장외홈런 (hr_breakdown, 2010 키 제외) ──────────────────────────────
    otf_by_pid: dict[str, int] = defaultdict(int)
    for key, val in hr_breakdown.items():
        parts = str(key).split("|")
        if len(parts) != 3:
            continue
        pid_raw, yr_s, _fam = parts
        try:
            yr = int(yr_s)
        except ValueError:
            continue
        if yr in EXCLUDED_SEASONS:
            continue
        pid = resolve(pid_raw)
        if not pid:
            continue
        otf_by_pid[pid] += int((val or {}).get("otf") or 0)

    # ── 수비 추정 실책 (lineup_defense 2024~2026) ───────────────────────────
    # lineup_defense.json 이 없어도 크래시하지 않는다 — 없으면 def 배지만 생략하고 경고.
    has_lineup_defense = bool((lineup_defense or {}).get("clubs")) if isinstance(lineup_defense, dict) else False
    if not has_lineup_defense:
        print(
            "⚠️ lineup_defense.json 이 없거나 비어 있어 'def' (수비 철벽) 배지를 생략합니다 — "
            "pipeline 순서(build_lineup_defense → build_badges)를 확인하세요.",
            file=sys.stderr,
        )
    positions = ((lineup_defense or {}).get("meta") or {}).get("positions") or [
        "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "P", "DH",
    ]
    pos_index = {p: i for i, p in enumerate(positions)}
    field_pos_ids = {pos_index[p] for p in FIELD_POSITIONS if p in pos_index}
    def_agg: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0])  # pid → [games, est_e]
    def_seasons = [str(s) for s in ((lineup_defense.get("meta") or {}).get("seasons") or [])]
    for _cid, club in (lineup_defense.get("clubs") or {}).items():
        plist = club.get("p") or []
        for yr_s, entries in (club.get("ps") or {}).items():
            if def_seasons and str(yr_s) not in def_seasons:
                continue
            for entry in entries or []:
                if not entry or len(entry) < 2:
                    continue
                pidx, poses = entry[0], entry[1]
                if not isinstance(pidx, int) or pidx < 0 or pidx >= len(plist):
                    continue
                pid = resolve(plist[pidx])
                if not pid:
                    continue
                for pe in poses or []:
                    if not pe or len(pe) < 3:
                        continue
                    pos_i, g_cnt, est_e = int(pe[0]), int(pe[1]), float(pe[2])
                    if pos_i not in field_pos_ids or g_cnt <= 0:
                        continue
                    def_agg[pid][0] += g_cnt
                    def_agg[pid][1] += est_e

    # ── 배지 부여 ──────────────────────────────────────────────────────────
    earned: dict[str, dict[str, str]] = defaultdict(dict)

    def give(pid: str | None, badge_id: str, value: Any) -> None:
        if pid and badge_id not in earned[pid]:
            earned[pid][badge_id] = str(value)

    # 1) 파워·선구안·컨택·주루 (공식 시즌 통산 + 장외홈런)
    for pid, d in bat_off.items():
        if d["hr"] >= 5:
            give(pid, "hr", int(d["hr"]))
        if d["d2"] >= 15:
            give(pid, "d2", int(d["d2"]))
        if d["bb"] >= 50:
            give(pid, "bb", int(d["bb"]))
        if d["h"] >= 50:
            give(pid, "hits", int(d["h"]))
        if d["sb"] >= 100:
            give(pid, "sb", int(d["sb"]))
        if d["hbp"] >= 5:
            give(pid, "hbp", int(d["hbp"]))
        if d["pa"] >= 100:
            den = d["ab"] + d["bb"] + d["hbp"] + d["sf"]
            if den > 0:
                obp = (d["h"] + d["bb"] + d["hbp"]) / den
                if obp >= 0.600:
                    give(pid, "obp", fmt_avg(obp))
        if d["sb"] >= 10 and d["sb"] >= d["h"]:
            give(pid, "speed", f"도루 {int(d['sb'])}개 · 안타 {int(d['h'])}개")
        if d["g"] >= 150:
            give(pid, "iron", int(d["g"]))

    for pid, v in otf_by_pid.items():
        if v >= 3:
            give(pid, "otf", v)

    for pid, yrs in seasons_by_pid.items():
        if len(yrs) >= 10:
            give(pid, "ten", len(yrs))

    # 2) 한 경기 인생작 · 웃긴 기록 (박스스코어)
    for pid, f in bx_bat_feats.items():
        if f.get("cycle"):
            give(pid, "cycle", f"{best_feats[pid].get('cycle', '')} 사이클링 히트".strip())
        if f.get("hr2"):
            hr_v, rbi_v, date_txt = best_feats[pid]["mhr"]
            give(pid, "mhr", f"{date_txt} {hr_v}홈런 {rbi_v}타점".strip())
        if f.get("rbi6"):
            rbi_v, date_txt = best_feats[pid]["rbi6"]
            give(pid, "rbi6", f"{date_txt} {rbi_v}타점".strip())
        if f.get("golden"):
            give(pid, "golden", f"{best_feats[pid].get('golden', '')} 4삼진".strip())

    for pid, d in bx_bat.items():
        if d.get("ifh", 0) >= 10:
            give(pid, "ifh", int(d["ifh"]))

    # 3) 시간대 · 구장
    for pid, tmap in bx_bat_time.items():
        am_pa = am_ab = am_h = 0.0
        for b in ("아침", "오전"):
            if b in tmap:
                am_pa += tmap[b][0]
                am_ab += tmap[b][1]
                am_h += tmap[b][2]
        if am_pa >= 40 and am_ab > 0:
            avg = am_h / am_ab
            if avg >= 0.480:
                give(pid, "early", f"{fmt_avg(avg)} ({int(am_pa)}타석)")
        if "오후" in tmap:
            pa_v, ab_v, h_v = tmap["오후"]
            if pa_v >= 60 and ab_v > 0:
                avg = h_v / ab_v
                if avg >= 0.500:
                    give(pid, "afternoon", f"{fmt_avg(avg)} ({int(pa_v)}타석)")

    for pid, counts in bx_bat_stadium.items():
        if not counts:
            continue
        # 태장 1~4구장 먼저 필터링한 뒤 최다 구장을 고른다 ('태장 지박령' 오판 방지)
        teajang = {k: v for k, v in counts.items() if str(k).startswith("태장")}
        if not teajang:
            continue
        st, n = max(teajang.items(), key=lambda kv: (kv[1], kv[0]))
        if n >= 75:
            give(pid, "stadium", f"{st} {n}경기")

    # 4) 수비 철벽
    for pid, (dg, est_e) in def_agg.items():
        if dg >= 20 and est_e / dg <= 0.15:
            give(pid, "def", f"수비 {int(dg)}경기 · 추정 실책 {est_e:.0f}개")

    # 5) 투수 (공식 시즌 + 박스스코어 완봉)
    for pid, d in pit_off.items():
        if d["so"] >= 100:
            give(pid, "k", int(d["so"]))
        if d["outs"] >= 400:
            give(pid, "ip", fmt_ip(d["outs"]))
        if d["sv"] >= 1:
            give(pid, "closer", int(d["sv"]))
        if d["g"] >= 10:
            give(pid, "mound", int(d["g"]))
        if d["outs"] >= 90 and d["outs"] > 0:
            bb9 = d["bb"] * 27.0 / d["outs"]
            if bb9 <= 4.5:
                give(pid, "control", f"BB/9 {bb9:.1f} · {fmt_ip(d['outs'])}이닝")

    for pid, f in bx_pit_feats.items():
        if f.get("sho", 0) >= 1:
            give(pid, "sho", int(f["sho"]))

    # ── 전체 추적 선수 수 (2008~2026 공식·박스 기록 보유, 2010 제외) ────────
    all_pids: set[str] = set(bat_off) | set(pit_off) | set(bx_bat) | set(bx_pit)
    total_players = len(all_pids)

    # ── 카탈로그 + 획득 인원/희귀도 ────────────────────────────────────────
    counts: dict[str, int] = defaultdict(int)
    for pid, bmap in earned.items():
        for bid in bmap:
            counts[bid] += 1

    catalog: list[dict[str, Any]] = []
    for meta_def in CATALOG_DEFS:
        bid = meta_def["id"]
        if bid == "def" and not has_lineup_defense:
            continue  # lineup_defense 부재 시 def 배지는 생략 (크래시 방지)
        if len(meta_def["label"]) > 8:
            raise SystemExit(f"[build_badges] 배지 '{bid}' 표시 이름 '{meta_def['label']}' 이 8자를 넘습니다.")
        cnt = counts.get(bid, 0)
        if cnt <= 0:
            raise SystemExit(f"[build_badges] 배지 '{bid}' 획득 인원이 0명입니다. 임계값을 조정하세요.")
        ratio = cnt / total_players if total_players else 0.0
        if ratio <= 0.03:
            tier = "legend"
        elif ratio <= 0.15:
            tier = "rare"
        else:
            tier = "common"
        top_pct = round(ratio * 100.0, 1)
        catalog.append(
            {
                "id": bid,
                "label": meta_def["label"],
                "emoji": meta_def["emoji"],
                "tier": tier,
                "cat": meta_def["cat"],
                "desc": meta_def["desc"],
                "vt": meta_def["vt"],
                "count": cnt,
                "topPct": top_pct,
            }
        )

    # ── players: 경량 배열 (catalog 순서로 정렬) ───────────────────────────
    players_out: dict[str, list[list[str]]] = {}
    for pid in sorted(earned):
        items = sorted(earned[pid].items(), key=lambda kv: CATALOG_ORDER.get(kv[0], 999))
        if items:
            players_out[pid] = [[bid, val] for bid, val in items]

    season_nums = sorted({int(y) for y in SEASONS if int(y) not in EXCLUDED_SEASONS})
    payload = {
        "meta": {
            "version": 1,
            "generatedAt": datetime.now(KST).isoformat(timespec="seconds"),
            "schema": {
                "players": "{playerId: [[badgeId, value], ...]} — 표시 문구는 catalog[].vt 의 {v} 치환",
                "catalog": "badgeId → {id,label,emoji,tier,cat,desc,vt,count,topPct}",
            },
            "seasons": f"{season_nums[0]}-{season_nums[-1]}" if season_nums else "",
            "excludedSeasons": sorted(EXCLUDED_SEASONS),
            "forfeitGamesExcluded": True,
            "totalPlayers": total_players,
            "tierRule": "legend ≤ 3% / rare ≤ 15% / common > 15% (전체 추적 선수 대비 획득 인원 비율)",
            "tierLabels": TIER_LABELS,
            "catalog": catalog,
        },
        "players": players_out,
    }

    if not quiet:
        print_report(payload, earned, players_meta, games, zero_row_games, zero_row_pit_only, skipped_box_rows, box_2010_rows, skipped_2010_games)

    return payload


# ── 리포트 ──────────────────────────────────────────────────────────────────


def _name_of(pid: str, players_meta: dict[str, Any]) -> str:
    return str((players_meta.get(pid) or {}).get("name") or "?")


def _sample_lines(pid: str, payload: dict[str, Any], players_meta: dict[str, Any], label_suffix: str = "") -> list[str]:
    meta = payload["meta"]
    cat = {c["id"]: c for c in meta["catalog"]}
    raw_badges = payload["players"].get(pid) or []
    tier_order = {"legend": 0, "rare": 1, "common": 2}
    badges = []
    for bid, val in raw_badges:
        c = cat.get(bid)
        if not c:
            continue
        badges.append((c, display_value(c["vt"], val)))
    badges.sort(key=lambda x: (tier_order[x[0]["tier"]], x[0]["topPct"], -x[0]["count"], x[0]["id"]))
    name = _name_of(pid, players_meta)
    lines = [f"--- {name}{label_suffix} ({pid}) — 총 {len(badges)}개 ---"]
    if not badges:
        lines.append("  (획득 배지 없음)")
        return lines
    for c, txt in badges:
        lines.append(
            f"  [{TIER_LABELS[c['tier']]}] {c['emoji']} {c['label']} — {txt}  (전체 {c['count']}명 · 상위 {c['topPct']}%)"
        )
    top3 = badges[:3]
    lines.append("  ▶ 대표 TOP 3: " + " / ".join(f"{c['emoji']} {c['label']}" for c, _ in top3))
    return lines


def print_report(
    payload: dict[str, Any],
    earned: dict[str, dict[str, str]],
    players_meta: dict[str, Any],
    games: dict[int, dict[str, Any]],
    zero_row_games: int,
    zero_row_pit_only: int,
    skipped_box_rows: int,
    box_2010_rows: int,
    skipped_2010_games: int,
) -> None:
    meta = payload["meta"]
    catalog = meta["catalog"]
    total = meta["totalPlayers"]
    print("=" * 96)
    print(f"배지 카탈로그 분포 — 전체 추적 선수 {total:,}명 (2008~2026, 2010 제외 / 몰수·0행 경기 제외)")
    print(f"  · 2010 제외: 경기 {skipped_2010_games}개, 박스 행 {box_2010_rows:,}개")
    print(f"  · 0행 경기(취소·몰수) {zero_row_games}개 (투구만 있는 경기 {zero_row_pit_only}개) · 무효 박스행 {skipped_box_rows:,}개")
    forfeit_games = sum(1 for g in games.values() if g.get("is_forfeit_candidate"))
    print(f"  · 몰수 후보 경기(is_forfeit_candidate) {forfeit_games}개 자동 제외 (모두 0행)")
    print("-" * 96)
    print(f"{'id':<10}{'tier':<7}{'cat':<10}{'label':<14}{'count':>7}{'topPct':>9}   desc")
    for c in catalog:
        print(
            f"{c['id']:<10}{TIER_LABELS[c['tier']]:<7}{c['cat']:<10}{c['label']:<14}{c['count']:>7}{c['topPct']:>8.1f}%   {c['desc']}"
        )
    tier_counts = defaultdict(int)
    for c in catalog:
        tier_counts[c["tier"]] += 1
    print("-" * 72)
    print(f"배지 {len(catalog)}개 (전설 {tier_counts['legend']} / 희귀 {tier_counts['rare']} / 일반 {tier_counts['common']})")
    n_earners = len(payload["players"])
    print(f"배지 보유 선수 {n_earners:,}명 / {total:,}명 ({n_earners / total * 100:.1f}%)")

    # 최다 보유 선수 TOP 5
    top_multi = sorted(payload["players"].items(), key=lambda kv: (-len(kv[1]), kv[0]))[:5]
    print("최다 보유 선수 TOP 5: " + ", ".join(f"{_name_of(p, players_meta)} {len(v)}개" for p, v in top_multi))

    # 샘플: 원영식 / 김기남 / 투수 1명 (통산 탈삼진 1위)
    print()
    sample_ids = [
        ("1VI4ULP7M2BG000000U840Y", " · WOLVES #17"),
        ("02B856B163FBF24480738751ADF2AFF9", ""),
    ]
    # 투수 1명: 통산 탈삼진 1위 (공식)
    k_best_pid = None
    k_best_val = -1
    for pid, bmap in earned.items():
        if "k" in bmap:
            try:
                v = int(bmap["k"])
            except ValueError:
                continue
            if v > k_best_val:
                k_best_val = v
                k_best_pid = pid
    if k_best_pid and k_best_pid not in {s[0] for s in sample_ids}:
        sample_ids.append((k_best_pid, " · 투수(통산 탈삼진 1위)"))
    for pid, suffix in sample_ids:
        print("\n".join(_sample_lines(pid, payload, players_meta, suffix)))
        print()

    size_bytes = len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    print(f"예상 JSON 크기: {size_bytes / 1024:.1f} KB (목표 ≤ 200KB)")


def _strip_ts(payload: Any) -> Any:
    if not isinstance(payload, dict):
        return payload
    q = dict(payload)
    m = dict(q.get("meta") or {})
    m.pop("generatedAt", None)
    q["meta"] = m
    return q


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build public/data/games/player_badges.json")
    parser.add_argument("--out", default=str(OUT_PATH))
    parser.add_argument("--quiet", action="store_true")
    parser.add_argument("--force", action="store_true", help="배지 보유 선수 수가 기존 대비 10%% 이상 줄어도 강제로 덮어쓴다")
    args = parser.parse_args(argv)

    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = ROOT / out_path

    try:
        payload = build(quiet=args.quiet)
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001 - Fail-Closed
        print(f"❌ player_badges 빌드 중단: {exc}", file=sys.stderr)
        return 1

    old_payload: Any = None
    if out_path.exists():
        try:
            old_payload = json.loads(out_path.read_text(encoding="utf-8"))
        except (ValueError, OSError):
            old_payload = None

    # Fail-Closed: 배지 보유 선수 수 10% 이상 급감 시 기존 파일 보호
    if isinstance(old_payload, dict):
        old_players = old_payload.get("players") or {}
        new_players = payload.get("players") or {}
        if (
            isinstance(old_players, dict)
            and len(old_players) > 0
            and len(new_players) < len(old_players) * 0.9
            and not args.force
        ):
            print(
                f"❌ player_badges 보유 선수 수 급감 ({len(old_players)} → {len(new_players)}) — "
                "기존 파일을 보존하고 중단합니다 (의도한 재구성이면 --force).",
                file=sys.stderr,
            )
            return 1
        if _strip_ts(old_payload) == _strip_ts(payload):
            print(f"[noop] player_badges 변경 없음 — {out_path.relative_to(ROOT)}")
            return 0

    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_name(out_path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, out_path)
    size_kb = out_path.stat().st_size / 1024
    print(f"wrote {out_path.relative_to(ROOT)} ({size_kb:.1f} KB)")
    if size_kb > 200:
        print(f"WARNING: 파일 크기가 200KB를 넘습니다 ({size_kb:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
