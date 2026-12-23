#!/usr/bin/env python3
"""Build the compact 2026 Savant percentile + 2026 Wrapped data bundle.

Reads 2026 official season tables and boxscore-level game rows, then writes
`public/data/games/wrapped_2026.json` — one compact, gzip-friendly JSON file
used by the player profile "Savant 백분위" card and the "🎁 2026 결산" modal.

Inputs
  data/out/batter_seasons.json / pitcher_seasons.json   (2026 공식 시즌, 몰수·기권 제외)
  data/out/games/game_bat_2026.json / game_pit_2026.json (경기별 박스스코어)
  data/out/games/games_2026.json                         (날짜·구장·시간대·상대)
  data/out/games/hr_breakdown.json                       (장외홈런)
  public/data/games/lineup_defense.json                  (선발 추정 실책)
  config/player-aliases.json

Output
  public/data/games/wrapped_2026.json  (배열 인덱스 스키마 — meta.schema 참고)

Usage
  python3 scripts/build_wrapped_2026.py
  python3 scripts/build_wrapped_2026.py --name 원영식 --team WOLVES
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from datetime import date
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
OUT_GAMES = ROOT / "data" / "out" / "games"
PUB_GAMES = ROOT / "public" / "data" / "games"
OUT_PATH = PUB_GAMES / "wrapped_2026.json"
ALIAS_PATH = ROOT / "config" / "player-aliases.json"

SEASON = 2026
SEASON_STR = str(SEASON)

# ── 기준값 ──────────────────────────────────────────────────────────────────
MIN_PA = 5                 # Wrapped/파일 수록 최소 타석
SAVANT_MIN_PA = 15         # Savant 5툴 백분위 모집단 최소 타석
DEF_MIN_G = 3              # 수비안정성 백분위 최소 수비 선발 경기
DEF_SHRINK = 3.0           # 베이지안 수축 사전 경기 수 (lineupDefense.ts 와 동일)
PITCHER_MIN_OUTS = 10      # 투수 수록/Savant 백분위 최소 아웃(3.1이닝)
BEST_STADIUM_MIN_G = 3     # 최애 구장 최소 경기
FAVORITE_MIN_G = 2         # 강했던 상대팀 최소 경기
FAVORITE_MIN_PA = 6        # 또는 최소 타석 (1경기 5타석 이하 소표본 제외)
PITCHER_STADIUM_MIN_G = 2
PITCHER_FAV_MIN_G = 2
PITCHER_FAV_MIN_OUTS = 10

LEAGUE_CODES = ["37", "38"]
LEAGUE_LABELS = ["북원리그", "영서리그"]
LEAGUE_INDEX = {code: i for i, code in enumerate(LEAGUE_CODES)}

# Wrapped 시간대 태그 코드
TS_TAG_CODES = ["아침형", "오후형", "전천후"]

# 공식 시즌 검증 지표 (순서 고정, 프런트엔드 BATTER_OFFICIAL_KEYS 와 동일)
OFFICIAL_BATTER_METRICS: list[tuple[str, str, bool]] = [
    ("avg", "타율", True),
    ("obp", "출루율", True),
    ("slg", "장타율", True),
    ("ops", "OPS", True),
    ("ab", "타수", True),
    ("h", "안타", True),
    ("hr", "홈런", True),
    ("rbi", "타점", True),
    ("bb", "볼넷", True),
    ("so", "삼진", False),   # 적을수록 좋음 (역방향)
    ("sb", "도루", True),
]

# Savant 5툴 지표 (순서 고정)
BATTER_TOOLS = ["contact", "power", "eye", "speed", "defense"]

OFFICIAL_PITCHER_METRICS: list[tuple[str, str, bool]] = [
    ("era7", "평균자책(7이닝)", False),
    ("whip", "이닝당 주자(WHIP)", False),
    ("so", "탈삼진", True),
    ("bb", "볼넷", False),
    ("outs", "소화 아웃", True),
    ("w", "승리", True),
    ("sv", "세이브", True),
    ("hr", "피홈런", False),
]

PITCHER_TOOLS = ["stuff", "control", "innings", "runs"]


# ── 유틸 ────────────────────────────────────────────────────────────────────


def load_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def round3(v: float | None) -> float | None:
    if v is None:
        return None
    return round(float(v) + 1e-12, 3)


def percentile_rank(values: list[float], x: float) -> int | None:
    """0~99 백분위 (높을수록 우수). 표본 1명 이하면 None."""
    n = len(values)
    if n < 2:
        return None
    eps = 1e-9
    below = 0
    tied = 0
    for v in values:
        if v < x - eps:
            below += 1
        elif abs(v - x) <= eps:
            tied += 1
    # 평균 순위(1=최하, n=최상) → 0~99 스케일
    rank_avg = below + (tied + 1) / 2.0
    p = round(100.0 * (rank_avg - 1) / (n - 1))
    return max(0, min(99, int(p)))


def fixed_percentile(
    values: list[float], x: float, higher_is_better: bool
) -> int | None:
    if higher_is_better:
        return percentile_rank(values, x)
    return percentile_rank(values, -x)


def top_percent_text(pct: int) -> str:
    """99 백분위 → '상위 1%'"""
    return f"상위 {max(1, 100 - pct)}%"


def fmt_outs(outs: int) -> str:
    return f"{outs // 3}.{outs % 3}"


def league_family(league_name: str) -> str:
    return "북원" if "북원" in league_name else ("영서" if "영서" in league_name else league_name)


def bat_game_line(row: dict[str, Any]) -> dict[str, float]:
    ab = int(row.get("ab") or 0)
    h = int(row.get("h") or 0)
    d2 = int(row.get("d2") or 0)
    d3 = int(row.get("d3") or 0)
    hr = int(row.get("hr") or 0)
    bb = int(row.get("bb") or 0)
    hbp = int(row.get("hbp") or 0)
    sf = int(row.get("sf") or 0)
    tb = h + d2 + 2 * d3 + 3 * hr
    obp_den = ab + bb + hbp + sf
    obp = (h + bb + hbp) / obp_den if obp_den > 0 else 0.0
    slg = tb / ab if ab > 0 else 0.0
    return {
        "ab": ab,
        "h": h,
        "d2": d2,
        "d3": d3,
        "hr": hr,
        "rbi": int(row.get("rbi") or 0),
        "r": int(row.get("r") or 0),
        "bb": bb,
        "hbp": hbp,
        "so": int(row.get("so") or 0),
        "sb": int(row.get("sb") or 0),
        "tb": tb,
        "avg": (h / ab) if ab > 0 else 0.0,
        "obp": obp,
        "slg": slg,
        "ops": obp + slg,
    }


def agg_bat_lines(rows: list[dict[str, Any]]) -> dict[str, Any]:
    ab = sum(int(r.get("ab") or 0) for r in rows)
    h = sum(int(r.get("h") or 0) for r in rows)
    d2 = sum(int(r.get("d2") or 0) for r in rows)
    d3 = sum(int(r.get("d3") or 0) for r in rows)
    hr = sum(int(r.get("hr") or 0) for r in rows)
    bb = sum(int(r.get("bb") or 0) for r in rows)
    hbp = sum(int(r.get("hbp") or 0) for r in rows)
    sf = sum(int(r.get("sf") or 0) for r in rows)
    tb = h + d2 + 2 * d3 + 3 * hr
    obp_den = ab + bb + hbp + sf
    obp = (h + bb + hbp) / obp_den if obp_den > 0 else 0.0
    slg = tb / ab if ab > 0 else 0.0
    return {
        "g": len(rows),
        "pa": sum(int(r.get("pa") or 0) for r in rows),
        "ab": ab,
        "h": h,
        "hr": hr,
        "tb": tb,
        "avg": round3(h / ab if ab > 0 else 0.0),
        "obp": round3(obp),
        "slg": round3(slg),
        "ops": round3(obp + slg),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Build wrapped_2026.json")
    parser.add_argument("--out", default=str(OUT_PATH))
    parser.add_argument("--name", default="원영식", help="샘플 출력 선수명")
    parser.add_argument("--team", default="WOLVES", help="샘플 출력 팀명(선택)")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()

    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = ROOT / out_path

    aliases: dict[str, str] = (load_json(ALIAS_PATH, {}) or {}).get("aliases", {}) or {}

    def resolve(pid: str) -> str:
        return aliases.get(pid, pid)

    batter_seasons = load_json(ROOT / "data" / "out" / "batter_seasons.json", [])
    pitcher_seasons = load_json(ROOT / "data" / "out" / "pitcher_seasons.json", [])
    game_bat = load_json(OUT_GAMES / f"game_bat_{SEASON}.json", [])
    game_pit = load_json(OUT_GAMES / f"game_pit_{SEASON}.json", [])
    games = load_json(OUT_GAMES / f"games_{SEASON}.json", [])
    hr_breakdown = load_json(OUT_GAMES / "hr_breakdown.json", {})
    lineup_defense = load_json(PUB_GAMES / "lineup_defense.json", {})

    game_map: dict[int, dict[str, Any]] = {}
    for g in games:
        gi = g.get("game_idx")
        if gi is None:
            continue
        game_map[int(gi)] = g

    # ── 장외홈런: (pid, family) → otf ────────────────────────────────────
    hr_otf_map: dict[tuple[str, str], int] = {}
    for key, val in (hr_breakdown or {}).items():
        parts = str(key).split("|")
        if len(parts) != 3:
            continue
        pid_raw, yr, fam = parts
        if yr != SEASON_STR:
            continue
        pid = resolve(pid_raw)
        hr_otf_map[(pid, fam)] = hr_otf_map.get((pid, fam), 0) + int((val or {}).get("otf") or 0)

    # ── 수비 추정 실책 (lineup_defense 2026) ─────────────────────────────
    # (player_id, club_id) -> { g, e, lg, shrunk }
    positions = (lineup_defense or {}).get("meta", {}).get("positions") or [
        "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "P", "DH",
    ]
    p_idx = {p: i for i, p in enumerate(positions)}
    lg_pos = ((lineup_defense or {}).get("lgPos") or {}).get(SEASON_STR) or []
    field_pos_ids = {p_idx[p] for p in ("C", "1B", "2B", "3B", "SS", "LF", "CF", "RF") if p in p_idx}
    def_map: dict[tuple[str, str], dict[str, Any]] = {}
    for club_id, club in ((lineup_defense or {}).get("clubs") or {}).items():
        p_list = club.get("p") or []
        ps = (club.get("ps") or {}).get(SEASON_STR) or []
        for entry in ps:
            if not entry or len(entry) < 2:
                continue
            pidx, pos_entries = entry
            if pidx < 0 or pidx >= len(p_list):
                continue
            pid = resolve(str(p_list[pidx]))
            dg = 0
            de = 0
            lg_weighted = 0.0
            for pe in pos_entries:
                if not pe or len(pe) < 3:
                    continue
                pos_i, g_cnt, est_e = int(pe[0]), int(pe[1]), float(pe[2])
                if pos_i not in field_pos_ids or g_cnt <= 0:
                    continue
                dg += g_cnt
                de += est_e
                lg_v = float(lg_pos[pos_i]) if pos_i < len(lg_pos) else 0.0
                lg_weighted += lg_v * g_cnt
            if dg <= 0:
                continue
            lg_avg = lg_weighted / dg
            shrunk = (de + DEF_SHRINK * lg_avg) / (dg + DEF_SHRINK)
            def_map[(pid, str(club_id))] = {
                "g": dg,
                "e": round(de, 2),
                "lg": round(lg_avg, 3),
                "shrunk": round(shrunk, 3),
            }

    # ── 박스스코어 인덱스 ────────────────────────────────────────────────
    box_by_key: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for row in game_bat:
        pid = resolve(str(row.get("player_id") or ""))
        cid = str(row.get("club_id") or "")
        box_by_key[(pid, cid)].append(row)

    ifh_by_key: dict[tuple[str, str], int] = {}
    for key, rows in box_by_key.items():
        ifh_by_key[key] = sum(int(r.get("ifh") or 0) for r in rows)

    pit_box_by_key: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for row in game_pit:
        pid = resolve(str(row.get("player_id") or ""))
        cid = str(row.get("club_id") or "")
        pit_box_by_key[(pid, cid)].append(row)

    # ── 팀/구장 사전 ──────────────────────────────────────────────────────
    team_names: list[str] = []
    team_idx: dict[str, int] = {}

    def get_team_idx(name: str | None) -> int | None:
        if not name:
            return None
        if name not in team_idx:
            team_idx[name] = len(team_names)
            team_names.append(name)
        return team_idx[name]

    stadium_names: list[str] = []
    stadium_idx: dict[str, int] = {}

    def get_stadium_idx(name: str | None) -> int | None:
        if not name:
            return None
        if name not in stadium_idx:
            stadium_idx[name] = len(stadium_names)
            stadium_names.append(name)
        return stadium_idx[name]

    # ── 2026 타자 공식 시즌 행 준비 ──────────────────────────────────────
    bat_rows26: list[dict[str, Any]] = []
    for r in batter_seasons:
        if int(r.get("season") or 0) != SEASON:
            continue
        row = dict(r)
        row["_pid"] = resolve(str(r.get("player_id") or ""))
        row["_lg"] = str(r.get("league_group_code") or "")
        row["_fam"] = league_family(str(r.get("league_name") or ""))
        row["_team"] = str(r.get("team") or "")
        bat_rows26.append(row)

    for row in bat_rows26:
        key = (row["_pid"], str(row.get("club_id") or ""))
        pa = int(row.get("pa") or 0)
        g = int(row.get("g") or 0)
        bb = int(row.get("bb") or 0)
        so = int(row.get("so") or 0)
        sb = int(row.get("sb") or 0)
        avg = float(row.get("avg") or 0.0)
        slg = float(row.get("slg") or 0.0)
        iso = slg - avg
        eye = (bb / pa - so / pa) if pa > 0 else 0.0
        ifh = ifh_by_key.get(key, 0)
        speed = (sb + ifh) / g if g > 0 else 0.0
        dstat = def_map.get(key)
        row["_iso"] = round3(iso)
        row["_eye"] = round3(eye)
        row["_ifh"] = ifh
        row["_speed"] = round3(speed)
        row["_def_g"] = dstat["g"] if dstat else 0
        row["_def_e"] = dstat["e"] if dstat else 0
        row["_def_lg"] = dstat["lg"] if dstat else None
        row["_def_shrunk"] = dstat["shrunk"] if dstat else None

    # 백분위 모집단 (리그별)
    official_bat_pool: dict[str, list[dict[str, Any]]] = defaultdict(list)
    savant_bat_pool: dict[str, list[dict[str, Any]]] = defaultdict(list)
    def_bat_pool: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in bat_rows26:
        lg = row["_lg"]
        if (row.get("qualification") or {}).get("qualified"):
            official_bat_pool[lg].append(row)
        if int(row.get("pa") or 0) >= SAVANT_MIN_PA:
            savant_bat_pool[lg].append(row)
        if row["_def_g"] >= DEF_MIN_G and row["_def_shrunk"] is not None and int(row.get("pa") or 0) >= MIN_PA:
            def_bat_pool[lg].append(row)

    official_bat_vals: dict[str, dict[str, list[float]]] = {}
    for lg, pool in official_bat_pool.items():
        vals: dict[str, list[float]] = {}
        for key, _label, higher in OFFICIAL_BATTER_METRICS:
            arr = [float(r.get(key) or 0) for r in pool]
            vals[key] = arr if higher else [-v for v in arr]
        official_bat_vals[lg] = vals

    savant_bat_vals: dict[str, dict[str, list[float]]] = {}
    for lg, pool in savant_bat_pool.items():
        savant_bat_vals[lg] = {
            "contact": [float(r.get("avg") or 0) for r in pool],
            "power": [float(r["_iso"]) for r in pool],
            "eye": [float(r["_eye"]) for r in pool],
            "speed": [float(r["_speed"]) for r in pool],
        }
    def_bat_vals: dict[str, list[float]] = {}
    for lg, pool in def_bat_pool.items():
        # 낮은 수축 실책률이 우수 → 음수화
        def_bat_vals[lg] = [-float(r["_def_shrunk"]) for r in pool]

    def batter_official_pcts(row: dict[str, Any]) -> list[int | None] | None:
        lg = row["_lg"]
        qualified = bool((row.get("qualification") or {}).get("qualified"))
        if not qualified or lg not in official_bat_vals:
            return None
        out: list[int | None] = []
        for key, _label, higher in OFFICIAL_BATTER_METRICS:
            arr = official_bat_vals[lg][key]
            x = float(row.get(key) or 0)
            out.append(fixed_percentile(arr, x, higher))
        return out

    def batter_tool_pcts(row: dict[str, Any]) -> list[int]:
        # 최소 타석(SAVANT_MIN_PA) 미만은 백분위를 산출하지 않고 표본 부족(-1) 처리
        if int(row.get("pa") or 0) < SAVANT_MIN_PA:
            return [-1, -1, -1, -1, -1]
        lg = row["_lg"]
        vals = savant_bat_vals.get(lg, {})
        pct_contact = percentile_rank(vals.get("contact", []), float(row.get("avg") or 0))
        pct_power = percentile_rank(vals.get("power", []), float(row["_iso"]))
        pct_eye = percentile_rank(vals.get("eye", []), float(row["_eye"]))
        pct_speed = percentile_rank(vals.get("speed", []), float(row["_speed"]))
        pct_def = -1
        if row["_def_g"] >= DEF_MIN_G and row["_def_shrunk"] is not None and lg in def_bat_vals:
            p = percentile_rank(def_bat_vals[lg], -float(row["_def_shrunk"]))
            if p is not None:
                pct_def = p
        return [
            pct_contact if pct_contact is not None else -1,
            pct_power if pct_power is not None else -1,
            pct_eye if pct_eye is not None else -1,
            pct_speed if pct_speed is not None else -1,
            pct_def,
        ]

    bat_by_pid: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in bat_rows26:
        bat_by_pid[row["_pid"]].append(row)

    def pick_primary(rows: list[dict[str, Any]], stat_key: str) -> dict[str, Any]:
        return max(
            rows,
            key=lambda r: (
                int(r.get(stat_key) or 0),
                1 if (r.get("qualification") or {}).get("qualified") else 0,
                int(r.get("g") or 0),
            ),
        )

    # ── 타자별 Wrapped 계산 (컴팩트 배열 반환) ───────────────────────────
    def build_batter_wrapped(
        row: dict[str, Any], official_pcts: list[int | None] | None
    ) -> list[Any] | None:
        pid = row["_pid"]
        cid = str(row.get("club_id") or "")
        total_pa = sum(int(r.get("pa") or 0) for r in bat_by_pid[pid])
        if total_pa < MIN_PA:
            return None

        box_rows = box_by_key.get((pid, cid), [])

        # 실제 경기(몰수 제외 + 타석 1회 이상)만
        game_rows: list[tuple[dict[str, Any], dict[str, Any]]] = []
        for br in box_rows:
            ginfo = game_map.get(int(br.get("game_idx") or -1))
            if not ginfo:
                continue
            if ginfo.get("is_forfeit_candidate"):
                continue
            if int(br.get("pa") or 0) <= 0:
                continue
            game_rows.append((br, ginfo))

        # [0] 인생 경기: [gi,d,op,st,ab,h,d2,d3,hr,rbi,r,bb,hbp,sb,res]
        best_game = None
        best_score = None
        for br, ginfo in game_rows:
            line = bat_game_line(br)
            score = (
                line["h"] * 1.5
                + line["hr"] * 3.0
                + line["rbi"] * 1.2
                + (line["tb"] - line["h"]) * 0.5
                + line["ops"] * 1.5
                + line["sb"] * 0.3
            )
            if best_score is None or score > best_score + 1e-9:
                best_score = score
                side = str(br.get("side") or "")
                opp_name = ginfo.get("home_name") if side == "away" else ginfo.get("away_name")
                res = ginfo.get(f"{side}_result") if side else None
                d = str(ginfo.get("date_mmdd") or str(ginfo.get("game_date") or "")[5:].replace("-", "."))
                best_game = [
                    int(br.get("game_idx")),
                    d,
                    get_team_idx(str(opp_name or "")),
                    get_stadium_idx(str(ginfo.get("stadium_norm") or ginfo.get("stadium") or "")),
                    line["ab"],
                    line["h"],
                    line["d2"],
                    line["d3"],
                    line["hr"],
                    line["rbi"],
                    line["r"],
                    line["bb"],
                    line["hbp"],
                    line["sb"],
                    res,
                ]

        # [1] 최애 구장 (최소 3경기): [st,g,ab,h,ops]
        by_stadium: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for br, ginfo in game_rows:
            st = str(ginfo.get("stadium_norm") or ginfo.get("stadium") or "")
            by_stadium[st].append(br)
        best_stadium = None
        best_st_ops = None
        for st, rows in by_stadium.items():
            if len(rows) < BEST_STADIUM_MIN_G:
                continue
            agg = agg_bat_lines(rows)
            if best_st_ops is None or (agg["ops"] or 0) > best_st_ops + 1e-9:
                best_st_ops = agg["ops"] or 0
                best_stadium = [
                    get_stadium_idx(st),
                    agg["g"],
                    agg["ab"],
                    agg["h"],
                    agg["ops"],
                ]

        # [2] 아침형 vs 오후형: [am, pm, tag] / am·pm = [g,ab,h,ops]
        am_rows = [br for br, gi in game_rows if str(gi.get("time_bucket") or "") == "아침"]
        pm_rows = [
            br for br, gi in game_rows if str(gi.get("time_bucket") or "") in ("오전", "오후")
        ]
        am_agg = agg_bat_lines(am_rows)
        pm_agg = agg_bat_lines(pm_rows)

        def ts_entry(agg: dict[str, Any]) -> list[Any]:
            return [agg["g"], agg["ab"], agg["h"], agg["ops"]]

        tag_idx = 2
        if am_agg["g"] == 0 and pm_agg["g"] > 0:
            tag_idx = 1
        elif pm_agg["g"] == 0 and am_agg["g"] > 0:
            tag_idx = 0
        elif am_agg["g"] > 0 and pm_agg["g"] > 0:
            diff = (am_agg["ops"] or 0) - (pm_agg["ops"] or 0)
            if abs(diff) >= 0.1:
                leader_am = diff > 0
                leader_g = am_agg["g"] if leader_am else pm_agg["g"]
                if leader_g >= 2:
                    tag_idx = 0 if leader_am else 1
        time_split = [ts_entry(am_agg), ts_entry(pm_agg), tag_idx]

        # [3] 강했던 상대팀: [op,g,pa,ab,h,ops]
        by_opp: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for br, ginfo in game_rows:
            side = str(br.get("side") or "")
            opp = ginfo.get("home_name") if side == "away" else ginfo.get("away_name")
            by_opp[str(opp or "")].append(br)
        favorite = None
        best_opp_ops = None
        for opp, rows in by_opp.items():
            agg = agg_bat_lines(rows)
            if agg["g"] < FAVORITE_MIN_G and agg["pa"] < FAVORITE_MIN_PA:
                continue
            if best_opp_ops is None or (agg["ops"] or 0) > best_opp_ops + 1e-9:
                best_opp_ops = agg["ops"] or 0
                favorite = [
                    get_team_idx(opp),
                    agg["g"],
                    agg["pa"],
                    agg["ab"],
                    agg["h"],
                    agg["ops"],
                ]

        # [4] 한 줄 칭호/배지
        candidates: list[tuple[int, str]] = []
        ops_pct = official_pcts[3] if official_pcts and len(official_pcts) > 3 else None
        if ops_pct is not None and ops_pct >= 90:
            candidates.append((100, f"리그 OPS {top_percent_text(ops_pct)}"))
        hr_otf = hr_otf_map.get((pid, row["_fam"]), 0)
        if hr_otf > 0:
            candidates.append((85, f"장외홈런 {hr_otf}개"))
        multi_hit = sum(1 for br, _ in game_rows if int(br.get("h") or 0) >= 2)
        if multi_hit >= 3:
            candidates.append((70, f"멀티히트 {multi_hit}회"))
        roe_ifh = sum(int(br.get("roe") or 0) + int(br.get("ifh") or 0) for br, _ in game_rows)
        if roe_ifh >= 2:
            candidates.append((60, f"실책출루+내야안타 {roe_ifh}회"))
        if ops_pct is not None and 80 <= ops_pct < 90:
            candidates.append((65, f"리그 OPS {top_percent_text(ops_pct)}"))
        hr_total = int(row.get("hr") or 0)
        if hr_total >= 2 and not any("홈런" in c[1] for c in candidates):
            candidates.append((50, f"홈런 {hr_total}개"))
        three_hit = sum(1 for br, _ in game_rows if int(br.get("h") or 0) >= 3)
        if three_hit >= 1 and not candidates:
            candidates.append((40, f"3안타 경기 {three_hit}회"))
        candidates.sort(key=lambda x: -x[0])
        if not candidates:
            if (row.get("qualification") or {}).get("qualified"):
                candidates.append((10, f"규정 타석 충족 ({row.get('pa')}타석)"))
            else:
                candidates.append((10, f"{row.get('g')}경기 {row.get('pa')}타석 출전"))

        # [5] 박스스코어 반영 경기 수
        return [
            best_game,
            best_stadium,
            time_split,
            favorite,
            [c[1] for c in candidates[:2]],
            len(game_rows),
        ]

    # ── 타자 엔트리 조립 (배열 스키마) ────────────────────────────────────
    # [n, tm, lg, bn, q, s, r, p, t5, def, ifh, ls, w]
    batters_out: dict[str, list[Any]] = {}
    for pid, rows in bat_by_pid.items():
        total_pa = sum(int(r.get("pa") or 0) for r in rows)
        if total_pa < MIN_PA:
            continue
        row = pick_primary(rows, "pa")
        official_pcts = batter_official_pcts(row)
        tool_pcts = batter_tool_pcts(row)
        wrapped = build_batter_wrapped(row, official_pcts)
        if wrapped is None:
            continue

        team_i = get_team_idx(row["_team"])
        def_arr = [
            int(row["_def_g"]),
            int(round(float(row["_def_e"]))),
            int(round(float(row["_def_shrunk"]) * 1000)) if row["_def_shrunk"] is not None else -1,
        ]
        entry = [
            row.get("name") or "",
            team_i,
            LEAGUE_INDEX.get(row["_lg"], 0),
            int(row.get("back_number") or 0) or None,
            1 if (row.get("qualification") or {}).get("qualified") else 0,
            [
                int(row.get("g") or 0),
                int(row.get("pa") or 0),
                int(row.get("ab") or 0),
                int(row.get("h") or 0),
                int(row.get("d2") or 0),
                int(row.get("d3") or 0),
                int(row.get("hr") or 0),
                int(row.get("rbi") or 0),
                int(row.get("r") or 0),
                int(row.get("bb") or 0),
                int(row.get("hbp") or 0),
                int(row.get("so") or 0),
                int(row.get("sb") or 0),
            ],
            [
                round3(float(row.get("avg") or 0)),
                round3(float(row.get("obp") or 0)),
                round3(float(row.get("slg") or 0)),
                round3(float(row.get("ops") or 0)),
            ],
            official_pcts,
            tool_pcts,
            def_arr,
            int(row["_ifh"]),
            0 if (row.get("qualification") or {}).get("qualified") else 1,
            wrapped,
        ]
        batters_out[pid] = entry

    # ── 2026 투수 공식 시즌 행 준비 ──────────────────────────────────────
    pit_rows26: list[dict[str, Any]] = []
    for r in pitcher_seasons:
        if int(r.get("season") or 0) != SEASON:
            continue
        row = dict(r)
        row["_pid"] = resolve(str(r.get("player_id") or ""))
        row["_lg"] = str(r.get("league_group_code") or "")
        row["_fam"] = league_family(str(r.get("league_name") or ""))
        row["_team"] = str(r.get("team") or "")
        pit_rows26.append(row)

    for row in pit_rows26:
        outs = int(row.get("outs") or 0)
        so = int(row.get("so") or 0)
        bb = int(row.get("bb") or 0)
        era7 = row.get("era_7")
        if era7 is None:
            era7 = row.get("era")
        era7 = float(era7 or 0.0)
        row["_era7"] = era7
        row["_whip"] = float(row.get("whip") or 0.0)
        row["_k7"] = round3(so * 21 / outs) if outs > 0 else 0.0
        row["_bb7"] = round3(bb * 21 / outs) if outs > 0 else 0.0

    official_pit_pool: dict[str, list[dict[str, Any]]] = defaultdict(list)
    savant_pit_pool: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in pit_rows26:
        lg = row["_lg"]
        if (row.get("qualification") or {}).get("qualified"):
            official_pit_pool[lg].append(row)
        if int(row.get("outs") or 0) >= PITCHER_MIN_OUTS:
            savant_pit_pool[lg].append(row)

    official_pit_vals: dict[str, dict[str, list[float]]] = {}
    for lg, pool in official_pit_pool.items():
        vals: dict[str, list[float]] = {}
        for key, _label, higher in OFFICIAL_PITCHER_METRICS:
            if key == "era7":
                arr = [float(r["_era7"]) for r in pool]
            elif key == "whip":
                arr = [float(r["_whip"]) for r in pool]
            else:
                arr = [float(r.get(key) or 0) for r in pool]
            vals[key] = arr if higher else [-v for v in arr]
        official_pit_vals[lg] = vals

    savant_pit_vals: dict[str, dict[str, list[float]]] = {}
    for lg, pool in savant_pit_pool.items():
        savant_pit_vals[lg] = {
            "stuff": [float(r["_k7"]) for r in pool],
            "control": [-float(r["_bb7"]) for r in pool],
            "innings": [float(r.get("outs") or 0) for r in pool],
            "runs": [-float(r["_era7"]) for r in pool],
        }

    def pitcher_official_pcts(row: dict[str, Any]) -> list[int | None] | None:
        lg = row["_lg"]
        qualified = bool((row.get("qualification") or {}).get("qualified"))
        if not qualified or lg not in official_pit_vals:
            return None
        out: list[int | None] = []
        for key, _label, higher in OFFICIAL_PITCHER_METRICS:
            if key == "era7":
                x = float(row["_era7"])
            elif key == "whip":
                x = float(row["_whip"])
            else:
                x = float(row.get(key) or 0)
            out.append(fixed_percentile(official_pit_vals[lg][key], x, higher))
        return out

    def pitcher_tool_pcts(row: dict[str, Any]) -> list[int]:
        lg = row["_lg"]
        vals = savant_pit_vals.get(lg, {})
        res = [
            percentile_rank(vals.get("stuff", []), float(row["_k7"])),
            percentile_rank(vals.get("control", []), -float(row["_bb7"])),
            percentile_rank(vals.get("innings", []), float(row.get("outs") or 0)),
            percentile_rank(vals.get("runs", []), -float(row["_era7"])),
        ]
        return [p if p is not None else -1 for p in res]

    pit_by_pid: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in pit_rows26:
        pit_by_pid[row["_pid"]].append(row)

    def pitcher_game_logs(pid: str, cid: str) -> list[dict[str, Any]]:
        """game_pit 중복 행(같은 경기 같은 투수) 합산."""
        grouped: dict[int, dict[str, Any]] = {}
        for r in pit_box_by_key.get((pid, cid), []):
            gi = int(r.get("game_idx") or -1)
            ginfo = game_map.get(gi)
            if not ginfo or ginfo.get("is_forfeit_candidate"):
                continue
            outs = int(r.get("outs") or 0)
            if outs <= 0:
                continue
            cur = grouped.get(gi)
            side = str(r.get("side") or "")
            row_obj = {
                "gi": gi,
                "side": side,
                "outs": outs,
                "bf": int(r.get("bf") or 0),
                "h": int(r.get("h") or 0),
                "hr": int(r.get("hr") or 0),
                "bb": int(r.get("bb") or 0),
                "hbp": int(r.get("hbp") or 0),
                "so": int(r.get("so") or 0),
                "r": int(r.get("r") or 0),
                "er": int(r.get("er") or 0),
                "np": int(r.get("np") or 0),
                "is_starter": bool(r.get("is_starter")),
                "result": r.get("result"),
            }
            if cur is None:
                grouped[gi] = row_obj
            else:
                for k in ("outs", "bf", "h", "hr", "bb", "hbp", "so", "r", "er", "np"):
                    cur[k] += row_obj[k]
                cur["is_starter"] = cur["is_starter"] or row_obj["is_starter"]
                cur["result"] = cur["result"] or row_obj["result"]
        logs: list[dict[str, Any]] = []
        for gi, row_obj in grouped.items():
            row_obj["_game"] = game_map[gi]
            logs.append(row_obj)
        return logs

    def agg_pit_logs(logs: list[dict[str, Any]]) -> dict[str, Any]:
        outs = sum(l["outs"] for l in logs)
        er = sum(l["er"] for l in logs)
        return {
            "g": len(logs),
            "outs": outs,
            "er": er,
            "so": sum(l["so"] for l in logs),
            "era7": round(er * 21 / outs, 2) if outs > 0 else None,
        }

    def build_pitcher_wrapped(row: dict[str, Any]) -> list[Any] | None:
        pid = row["_pid"]
        cid = str(row.get("club_id") or "")
        logs = pitcher_game_logs(pid, cid)

        # [0] 인생 경기: [gi,d,op,st,outs,so,bb,h,er,r,res]
        best_game = None
        best_score = None
        for l in logs:
            score = (
                l["outs"] * 0.55
                + l["so"] * 1.4
                - l["er"] * 1.6
                - l["bb"] * 0.45
                - l["h"] * 0.25
            )
            if best_score is None or score > best_score + 1e-9:
                best_score = score
                ginfo = l["_game"]
                side = l["side"]
                opp_name = ginfo.get("home_name") if side == "away" else ginfo.get("away_name")
                res = ginfo.get(f"{side}_result") if side else None
                d = str(ginfo.get("date_mmdd") or str(ginfo.get("game_date") or "")[5:].replace("-", "."))
                best_game = [
                    l["gi"],
                    d,
                    get_team_idx(str(opp_name or "")),
                    get_stadium_idx(str(ginfo.get("stadium_norm") or ginfo.get("stadium") or "")),
                    l["outs"],
                    l["so"],
                    l["bb"],
                    l["h"],
                    l["er"],
                    l["r"],
                    res or l.get("result"),
                ]

        # [1] 최애 구장: [st,g,outs,er,era7]
        by_stadium: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for l in logs:
            st = str(l["_game"].get("stadium_norm") or l["_game"].get("stadium") or "")
            by_stadium[st].append(l)
        best_stadium = None
        best_st_era = None
        for st, items in by_stadium.items():
            if len(items) < PITCHER_STADIUM_MIN_G:
                continue
            agg = agg_pit_logs(items)
            if agg["era7"] is None:
                continue
            if best_st_era is None or agg["era7"] < best_st_era - 1e-9:
                best_st_era = agg["era7"]
                best_stadium = [get_stadium_idx(st), agg["g"], agg["outs"], agg["er"], agg["era7"]]

        # [2] 아침형 vs 오후형: [am, pm, tag] / am·pm = [g,outs,er,era7]
        am_logs = [l for l in logs if str(l["_game"].get("time_bucket") or "") == "아침"]
        pm_logs = [
            l for l in logs if str(l["_game"].get("time_bucket") or "") in ("오전", "오후")
        ]
        am_agg = agg_pit_logs(am_logs)
        pm_agg = agg_pit_logs(pm_logs)

        def ts_entry(agg: dict[str, Any]) -> list[Any]:
            return [agg["g"], agg["outs"], agg["er"], agg["era7"]]

        tag_idx = 2
        if am_agg["g"] == 0 and pm_agg["g"] > 0:
            tag_idx = 1
        elif pm_agg["g"] == 0 and am_agg["g"] > 0:
            tag_idx = 0
        elif (
            am_agg["g"] > 0
            and pm_agg["g"] > 0
            and am_agg["era7"] is not None
            and pm_agg["era7"] is not None
        ):
            diff = pm_agg["era7"] - am_agg["era7"]  # 양수면 아침 ERA 가 더 낮음(우수)
            if abs(diff) >= 2.0:
                leader_am = diff > 0
                leader_g = am_agg["g"] if leader_am else pm_agg["g"]
                if leader_g >= 2:
                    tag_idx = 0 if leader_am else 1
        time_split = [ts_entry(am_agg), ts_entry(pm_agg), tag_idx]

        # [3] 강했던 상대팀: [op,g,outs,er,era7]
        by_opp: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for l in logs:
            side = l["side"]
            ginfo = l["_game"]
            opp = ginfo.get("home_name") if side == "away" else ginfo.get("away_name")
            by_opp[str(opp or "")].append(l)
        favorite = None
        best_era = None
        for opp, items in by_opp.items():
            agg = agg_pit_logs(items)
            if agg["g"] < PITCHER_FAV_MIN_G and agg["outs"] < PITCHER_FAV_MIN_OUTS:
                continue
            if agg["era7"] is None:
                continue
            if best_era is None or agg["era7"] < best_era - 1e-9:
                best_era = agg["era7"]
                favorite = [get_team_idx(opp), agg["g"], agg["outs"], agg["er"], agg["era7"]]

        # [4] 칭호/배지
        official_pcts = pitcher_official_pcts(row)
        era_pct = official_pcts[0] if official_pcts else None
        candidates: list[tuple[int, str]] = []
        if era_pct is not None and era_pct >= 80:
            candidates.append((100 if era_pct >= 90 else 65, f"리그 ERA {top_percent_text(era_pct)}"))
        so_total = int(row.get("so") or 0)
        if so_total >= 15:
            candidates.append((80, f"탈삼진 {so_total}개"))
        five_plus = sum(1 for l in logs if l["outs"] >= 15 and l["is_starter"])
        if five_plus >= 2:
            candidates.append((70, f"5이닝+ 선발 {five_plus}회"))
        clean_games = sum(1 for l in logs if l["er"] == 0 and l["outs"] >= 9)
        if clean_games >= 2:
            candidates.append((60, f"무자책 {clean_games}경기"))
        candidates.sort(key=lambda x: -x[0])
        if not candidates:
            if (row.get("qualification") or {}).get("qualified"):
                candidates.append((10, f"규정 이닝 소화 ({fmt_outs(int(row.get('outs') or 0))}이닝)"))
            else:
                candidates.append((10, f"{row.get('g')}경기 {fmt_outs(int(row.get('outs') or 0))}이닝 등판"))

        return [
            best_game,
            best_stadium,
            time_split,
            favorite,
            [c[1] for c in candidates[:2]],
            len(logs),
        ]

    # ── 투수 엔트리 조립 (배열 스키마) ────────────────────────────────────
    # [n, tm, lg, bn, q, s, r, p, t4, k7, bb7, ls, w]
    pitchers_out: dict[str, list[Any]] = {}
    for pid, rows in pit_by_pid.items():
        primary = pick_primary(rows, "outs")
        if int(primary.get("outs") or 0) < PITCHER_MIN_OUTS:
            continue
        official_pcts = pitcher_official_pcts(primary)
        tool_pcts = pitcher_tool_pcts(primary)
        wrapped = build_pitcher_wrapped(primary)
        if wrapped is None:
            continue
        team_i = get_team_idx(primary["_team"])
        pitchers_out[pid] = [
            primary.get("name") or "",
            team_i,
            LEAGUE_INDEX.get(primary["_lg"], 0),
            int(primary.get("back_number") or 0) or None,
            1 if (primary.get("qualification") or {}).get("qualified") else 0,
            [
                int(primary.get("g") or 0),
                int(primary.get("w") or 0),
                int(primary.get("l") or 0),
                int(primary.get("sv") or 0),
                int(primary.get("outs") or 0),
                int(primary.get("h") or 0),
                int(primary.get("hr") or 0),
                int(primary.get("r") or 0),
                int(primary.get("er") or 0),
                int(primary.get("bb") or 0),
                int(primary.get("hbp") or 0),
                int(primary.get("so") or 0),
            ],
            [round3(float(primary["_era7"])), round3(float(primary["_whip"]))],
            official_pcts,
            tool_pcts,
            round3(float(primary["_k7"])),
            round3(float(primary["_bb7"])),
            0 if (primary.get("qualification") or {}).get("qualified") else 1,
            wrapped,
        ]

    meta = {
        "version": 1,
        "season": SEASON,
        "generatedAt": date.today().isoformat(),
        "minPa": MIN_PA,
        "savantMinPa": SAVANT_MIN_PA,
        "defMinG": DEF_MIN_G,
        "defShrink": DEF_SHRINK,
        "pitcherMinOuts": PITCHER_MIN_OUTS,
        "teams": team_names,
        "stadiums": stadium_names,
        "leagues": LEAGUE_LABELS,
        "leagueCodes": LEAGUE_CODES,
        "timeTags": TS_TAG_CODES,
        "officialBatterMetrics": [
            {"key": k, "label": l, "higherIsBetter": h} for k, l, h in OFFICIAL_BATTER_METRICS
        ],
        "savantBatterTools": [
            {"key": "contact", "label": "컨택", "metric": "타율(AVG)", "desc": "안타를 만들어내는 능력 — 시즌 타율 기준"},
            {"key": "power", "label": "파워", "metric": "ISO(장타율−타율)", "desc": "단타를 넘어 2루타·홈런으로 이어지는 장타력"},
            {"key": "eye", "label": "선구안", "metric": "BB%−K%", "desc": "볼넷 비율에서 삼진 비율을 뺀 값 — 공을 골라내는 능력"},
            {"key": "speed", "label": "주루", "metric": "(도루+내야안타)/경기", "desc": "도루와 내야안타로 만드는 발야구 기여도"},
            {"key": "defense", "label": "수비안정성", "metric": "추정 실책률(낮을수록 우수)", "desc": "박스스코어 ROE 이벤트 기반 선발 수비 추정 실책/경기 — 표본 3경기 이상만"},
        ],
        "savantPitcherTools": [
            {"key": "stuff", "label": "구위", "metric": "K/7", "desc": "7이닝당 탈삼진 — 공의 위력"},
            {"key": "control", "label": "제구", "metric": "BB/7(낮을수록 우수)", "desc": "7이닝당 볼넷 — 적을수록 제구가 좋음"},
            {"key": "innings", "label": "이닝소화", "metric": "시즌 소화 아웃", "desc": "시즌 동안 책임진 총 아웃 수"},
            {"key": "runs", "label": "실점억제", "metric": "평균자책(7이닝, 낮을수록 우수)", "desc": "7이닝 환산 평균자책 — 낮을수록 실점 억제가 좋음"},
        ],
        "schema": {
            "batters[pid]": "[n,tm,lg,bn,q,s,r,p,t5,def,ifh,ls,w]",
            "batters.s": "[g,pa,ab,h,d2,d3,hr,rbi,r,bb,hbp,so,sb]",
            "batters.r": "[avg,obp,slg,ops]",
            "batters.p": "공식 규정 백분위 11개(규정 미달 시 null) — officialBatterMetrics 순서",
            "batters.t5": "Savant 5툴 백분위 [contact,power,eye,speed,defense] (-1=표본 부족)",
            "batters.def": "[defG,estE,shrunkErrRate×1000] (-1=표본 부족)",
            "batters.w": "[bg,bs,ts,fv,hl,boxG]",
            "batters.w.bg": "[gameIdx,'MM.DD',oppTeamIdx,stadiumIdx,ab,h,d2,d3,hr,rbi,r,bb,hbp,sb,result]",
            "batters.w.bs": "[stadiumIdx,g,ab,h,ops]",
            "batters.w.ts": "[[g,ab,h,ops](아침),[g,ab,h,ops](낮·오후),tagIdx] — timeTags 순서",
            "batters.w.fv": "[oppTeamIdx,g,pa,ab,h,ops]",
            "pitchers[pid]": "[n,tm,lg,bn,q,s,r,p,t4,k7,bb7,ls,w]",
            "pitchers.s": "[g,w,l,sv,outs,h,hr,r,er,bb,hbp,so]",
            "pitchers.r": "[era7,whip]",
            "pitchers.p": "공식 규정 백분위 8개(규정 미달 시 null) — officialPitcherMetrics 순서",
            "pitchers.t4": "Savant 4툴 백분위 [stuff,control,innings,runs]",
            "pitchers.w": "[bg,bs,ts,fv,hl,boxG]",
            "pitchers.w.bg": "[gameIdx,'MM.DD',oppTeamIdx,stadiumIdx,outs,so,bb,h,er,r,result]",
            "pitchers.w.bs": "[stadiumIdx,g,outs,er,era7]",
            "pitchers.w.ts": "[[g,outs,er,era7](아침),[g,outs,er,era7](낮·오후),tagIdx]",
            "pitchers.w.fv": "[oppTeamIdx,g,outs,er,era7]",
        },
        "officialPitcherMetrics": [
            {"key": k, "label": l, "higherIsBetter": h} for k, l, h in OFFICIAL_PITCHER_METRICS
        ],
        "description": (
            "2026 시즌 공식 기록(몰수·기권 제외)과 경기별 박스스코어를 합산한 Savant 백분위·Wrapped 요약. "
            "백분위는 같은 리그(북원/영서) 안에서의 상대 순위(0~99, 높을수록 우수)이며 "
            "공식 시즌 지표는 규정 충족자, Savant 5툴은 최소 15타석 이상만 산출(규정 미달은 소표본 표시), "
            "투수 4툴은 최소 10아웃 이상만 산출합니다. 강했던 상대팀은 최소 2경기 이상 또는 6타석 이상만 산출합니다."
        ),
    }

    payload = {"meta": meta, "batters": batters_out, "pitchers": pitchers_out}

    out_path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    out_path.write_text(text, encoding="utf-8")
    size = out_path.stat().st_size

    try:
        rel = out_path.relative_to(ROOT)
    except ValueError:
        rel = out_path
    print(
        f"wrote {rel} ({size / 1024:.1f} KB) — batters={len(batters_out)}, pitchers={len(pitchers_out)}, "
        f"teams={len(team_names)}, stadiums={len(stadium_names)}"
    )
    for i, lg in enumerate(LEAGUE_CODES):
        print(
            f"  {lg} {LEAGUE_LABELS[i]}: batters={sum(1 for e in batters_out.values() if e[2] == i)}, "
            f"qualified={sum(1 for e in batters_out.values() if e[2] == i and e[4] == 1)}, "
            f"officialPool={len(official_bat_pool.get(lg, []))}, savantPool={len(savant_bat_pool.get(lg, []))}, "
            f"defPool={len(def_bat_pool.get(lg, []))}, pitchers={sum(1 for e in pitchers_out.values() if e[2] == i)}"
        )

    if not args.quiet:
        print_sample(payload, args.name, args.team)

    return 0


def print_sample(payload: dict[str, Any], name: str, team_hint: str) -> None:
    meta = payload["meta"]
    teams = meta["teams"]
    stadiums = meta["stadiums"]
    batters = payload["batters"]

    matches = []
    for pid, e in batters.items():
        team = teams[e[1]]
        if e[0] == name and (not team_hint or team_hint.lower() in team.lower()):
            matches.append((pid, e, team))
    if not matches:
        print(f"[sample] '{name}' ({team_hint}) 2026 batter entry not found")
        return

    pid, e, team = matches[0]
    n, tm, lg_i, bn, q, s, r, p, t5, df, ifh, ls, w = e
    lg = meta["leagues"][lg_i]
    bn_txt = f"#{bn}" if bn else ""
    print(f"\n=== SAMPLE: {n} {bn_txt} · {team} · 2026 {lg} ({pid}) ===")
    print(
        f"공식 시즌: G {s[0]} · PA {s[1]} · AB {s[2]} · H {s[3]} (2B {s[4]}, 3B {s[5]}, HR {s[6]}) · "
        f"RBI {s[7]} · R {s[8]} · BB {s[9]} · HBP {s[10]} · SO {s[11]} · SB {s[12]}"
    )
    print(
        f"  AVG {r[0]:.3f} · OBP {r[1]:.3f} · SLG {r[2]:.3f} · OPS {r[3]:.3f} · "
        f"규정 {'충족' if q else '미달'} · 소표본 {'예' if ls else '아니오'}"
    )
    labels = [m["label"] for m in meta["officialBatterMetrics"]]
    pct_text = "—" if p is None else ", ".join(f"{lab} {v}" for lab, v in zip(labels, p))
    print("  공식 규정 백분위(0~99):", pct_text)

    iso = round(r[2] - r[0], 3)
    eye = round((s[9] / s[1] - s[11] / s[1]), 3) if s[1] else 0
    spd = round((s[12] + ifh) / s[0], 3) if s[0] else 0
    raw_map = {
        "contact": f"AVG {r[0]:.3f}",
        "power": f"ISO {iso:.3f} (SLG {r[2]:.3f})",
        "eye": f"BB%−K% {eye:+.3f}",
        "speed": f"(SB+IFH)/G {spd:.2f} (IFH {ifh})",
        "defense": (
            f"추정실책 {df[1]}/{df[0]}G · 수축률 {df[2] / 1000:.3f}"
            if df[2] >= 0
            else "표본 부족"
        ),
    }
    print("  Savant 5툴 백분위:")
    for t, v in zip(meta["savantBatterTools"], t5):
        print(f"    - {t['label']:<6} {v if v >= 0 else '—':>3}  ({raw_map[t['key']]})")

    bg, bs, ts, fv, hl, boxg = w
    print("  Wrapped:")
    if bg:
        gi, d, op, st, ab, h, d2, d3, hr, rbi, runs, bb, hbp, sb, res = bg
        print(
            f"    [인생 경기] {d} vs {teams[op]} @ {stadiums[st]} — "
            f"{ab}타수 {h}안타(2루타 {d2}·{hr}홈런) {rbi}타점 {runs}득점 · 결과 {res}"
        )
    else:
        print("    [인생 경기] —")
    if bs:
        st, g, ab, h, ops = bs
        avg = h / ab if ab else 0
        print(f"    [최애 구장] {stadiums[st]} — {g}경기 {ab}타수 {h}안타 AVG {avg:.3f} OPS {ops:.3f}")
    else:
        print("    [최애 구장] — (3경기 이상 구장 없음)")
    am, pm, tag_i = ts
    am_avg = am[2] / am[1] if am[1] else 0
    pm_avg = pm[2] / pm[1] if pm[1] else 0
    print(
        f"    [아침 vs 오후] 아침 {am[0]}경기 AVG {am_avg:.3f}/OPS {am[3]:.3f} · "
        f"낮·오후 {pm[0]}경기 AVG {pm_avg:.3f}/OPS {pm[3]:.3f} → 태그 {meta['timeTags'][tag_i]}"
    )
    if fv:
        op, g, pa, ab, h, ops = fv
        avg = h / ab if ab else 0
        print(f"    [강했던 상대] {teams[op]} — {g}경기 {pa}타석 AVG {avg:.3f} OPS {ops:.3f}")
    else:
        print("    [강했던 상대] —")
    print("    [칭호 배지]", " / ".join(hl) or "—")
    print(f"    (박스스코어 반영 경기 {boxg}경기)")
    print("\n  raw entry array:")
    print(json.dumps(e, ensure_ascii=False))


if __name__ == "__main__":
    raise SystemExit(main())
