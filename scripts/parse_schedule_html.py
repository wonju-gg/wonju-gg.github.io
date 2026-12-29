#!/usr/bin/env python3
"""Offline parser for Gameone 2008-2026 schedule/result HTML pages.

Reads ONLY local files (data/raw/schedule/result_*.html and game_index.json).
Outputs full deduplicated 7,384-game dataset to data/out/games/schedule_games.json
and a compact aggregate summary to public/data/games/schedule_summary.json.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

try:
    from bs4 import BeautifulSoup
except ImportError:
    print("beautifulsoup4 패키지가 필요합니다: pip install beautifulsoup4", file=sys.stderr)
    sys.exit(1)

ROOT = Path(__file__).resolve().parents[1]
RAW_SCHEDULE_DIR = ROOT / "data" / "raw" / "schedule"
GAME_INDEX_PATH = RAW_SCHEDULE_DIR / "game_index.json"
OUT_GAMES_DIR = ROOT / "data" / "out" / "games"
PUB_GAMES_DIR = ROOT / "public" / "data" / "games"


def decode_html(raw: bytes) -> str:
    for enc in ("utf-8-sig", "cp949", "euc-kr"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def extract_q(href: str | None, key: str) -> str:
    if not href:
        return ""
    q = {k.lower(): v for k, v in parse_qs(urlparse(href).query).items()}
    vals = q.get(key.lower())
    return vals[0].strip() if vals and vals[0].strip() else ""


def _atomic_write_text(path: Path, text: str) -> None:
    """`.tmp` → `os.replace()` 원자적 저장 (중간 깨진 JSON 방지)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def normalize_league(label: str) -> tuple[str, str | None]:
    """리그 라벨 → (league_norm, stage).

    컵대회(시장기·협회장기·연합회장기)를 북원/영서보다 **우선** 판별한다
    (예: "북원리그 시장기 대회" 는 컵대회). stage 키워드에 7강 · PO · PS 토큰 포함.
    """
    raw = re.sub(r"\s+", " ", label or "").strip()
    if "시장기" in raw:
        lg = "원주시장기"
    elif "연합회장기" in raw:
        lg = "연합회장기"
    elif "협회장기" in raw:
        lg = "협회장기"
    elif "북원" in raw:
        lg = "북원"
    elif "영서" in raw:
        lg = "영서"
    elif "부분류" in raw or "미분류" in raw:
        lg = "부분류"
    else:
        lg = raw or "기타"

    stage = _detect_stage(raw)
    return lg, stage


def _detect_stage(raw: str) -> str | None:
    for kw, st in (
        ("준결승", "준결승"), ("4강", "준결승"), ("결승", "결승"),
        ("8강", "8강"), ("16강", "16강"), ("7강", "7강"),
        ("와일드카드", "와일드카드"), ("플레이오프", "PO"),
        ("토너먼트", "토너먼트"), ("포스트시즌", "PS"),
        ("결정전", "결정전"), ("친선", "친선"), ("교류", "교류"), ("시범", "시범"),
    ):
        if kw in raw:
            return st
    # 영문 약어 토큰 — 앞뒤가 영문자가 아닐 때만 (예: "2021 PO", "PS 1차전")
    if re.search(r"(?<![A-Za-z])PO(?![A-Za-z])", raw):
        return "PO"
    if re.search(r"(?<![A-Za-z])PS(?![A-Za-z])", raw):
        return "PS"
    return None


def normalize_stadium(raw: str) -> str:
    return re.sub(r"\s+", "", raw or "").strip()


def time_bucket(time_str: str | None) -> str | None:
    """시간대 버킷 — **단일 기준은 `parse_boxscore_html.build_date_fields()`**.

    박스스코어와 같은 경계를 쓴다: <10 아침 · <12 오전 · <17 오후 · >=17 저녁.
    """
    if not time_str or ":" not in time_str:
        return None
    try:
        hr = int(time_str.split(":")[0])
    except ValueError:
        return None
    if hr < 10:
        return "아침"
    if hr < 12:
        return "오전"
    if hr < 17:
        return "오후"
    return "저녁"


def parse_team_block(div: Any) -> dict[str, Any]:
    if div is None:
        return {"club_id": "", "name": "", "score": None, "forfeit_tag": None}
    a = div.find("a")
    href = a.get("href", "") if a else ""
    club_id = extract_q(href, "club_idx")
    name_el = div.select_one(".team_name")
    name = re.sub(r"\s+", " ", name_el.get_text(" ", strip=True)).strip() if name_el else ""
    score_el = div.select_one(".score")
    score: int | None = None
    if score_el:
        txt = re.sub(r"[^\d-]", "", score_el.get_text(strip=True))
        if txt and txt != "-":
            try:
                score = int(txt)
            except ValueError:
                score = None
            # 음수 점수 방지 — 잘못 읽힌 음수는 결측(None)으로 둔다
            if score is not None and score < 0:
                score = None
    full_txt = div.get_text(" ", strip=True)
    forfeit_tag = "몰수승" if "몰수승" in full_txt else ("몰수패" if "몰수패" in full_txt else ("몰수" if "몰수" in full_txt else None))
    return {"club_id": club_id, "name": name, "score": score, "forfeit_tag": forfeit_tag}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="게임원 일정/결과 HTML → schedule_games.json · schedule_summary.json")
    parser.add_argument("--force", action="store_true", help="레코드 수 10%% 이상 급감해도 강제로 덮어쓴다")
    args = parser.parse_args(argv)

    index_meta: dict[str, str] = {}
    if GAME_INDEX_PATH.exists():
        gi = json.loads(GAME_INDEX_PATH.read_text(encoding="utf-8"))
        for yr, info in (gi.get("seasons") or {}).items():
            for g in info.get("games") or []:
                gid = str(g.get("game_idx") or "").strip()
                if gid:
                    index_meta[gid] = str(g.get("group_code") or "")

    files = sorted(RAW_SCHEDULE_DIR.glob("result_*.html"))
    if not files:
        print(f"No schedule HTML files in {RAW_SCHEDULE_DIR}", file=sys.stderr)
        return 1

    games_by_id: dict[int, dict[str, Any]] = {}
    parse_errors = 0

    for fp in files:
        m_yr = re.match(r"result_(\d{4})(?:_p\d+)?\.html$", fp.name)
        if not m_yr:
            continue
        season = int(m_yr.group(1))
        html = decode_html(fp.read_bytes())
        soup = BeautifulSoup(html, "html.parser")

        for tr in soup.select("table tr"):
            tds = tr.find_all("td")
            if len(tds) < 6:
                continue

            # Boxscore link gives unique game_idx
            gid: int | None = None
            group_code_url = ""
            for a in tr.find_all("a"):
                href = a.get("href", "")
                if "game_idx=" in href:
                    g_str = extract_q(href, "game_idx")
                    if g_str.isdigit():
                        gid = int(g_str)
                        group_code_url = extract_q(href, "group_code")
                        break
            if gid is None:
                continue

            dt_txt = re.sub(r"\s+", " ", tds[0].get_text(" ", strip=True)).strip()
            m_dt = re.search(r"(\d{1,2})월\s*(\d{1,2})일\s*\(([^)]+)\)\s*(\d{1,2}:\d{2})?", dt_txt)
            month = int(m_dt.group(1)) if m_dt else None
            day = int(m_dt.group(2)) if m_dt else None
            dow = m_dt.group(3).strip() if m_dt else None
            t_str = m_dt.group(4).strip() if (m_dt and m_dt.group(4)) else None
            if t_str and len(t_str) == 4:
                t_str = "0" + t_str
            game_date = f"{season:04d}-{month:02d}-{day:02d}" if (month and day) else None

            league_label = re.sub(r"\s+", " ", tds[1].get_text(" ", strip=True)).strip()
            lg_norm, stage = normalize_league(league_label)
            stadium_disp = re.sub(r"\s+", " ", tds[2].get_text(" ", strip=True)).strip()
            stadium_norm = normalize_stadium(stadium_disp)
            order_txt = tds[3].get_text(" ", strip=True)
            m_ord = re.search(r"(\d+)", order_txt)
            game_order = int(m_ord.group(1)) if m_ord else None

            game_cell = tds[4]
            game_div = game_cell.select_one(".game") or game_cell
            child_divs = game_div.find_all("div", recursive=False)
            t1 = parse_team_block(child_divs[0] if len(child_divs) >= 1 else None)
            t2 = parse_team_block(child_divs[1] if len(child_divs) >= 2 else None)
            if not t1["name"] and not t2["name"]:
                parse_errors += 1
                continue

            is_forfeit = bool(t1["forfeit_tag"] or t2["forfeit_tag"])
            # tds[5] 상태 열 — 몰수 · 우천취소 · 노게임 표기 검사
            status_txt = re.sub(r"\s+", " ", tds[5].get_text(" ", strip=True)) if len(tds) > 5 else ""
            if not is_forfeit and "몰수" in status_txt:
                is_forfeit = True
            is_cancelled = ("우천" in status_txt) or ("취소" in status_txt)
            is_no_game = "노게임" in status_txt
            s1, s2 = t1["score"], t2["score"]
            winner: str | None = None
            if not is_cancelled and not is_no_game and s1 is not None and s2 is not None:
                if s1 > s2:
                    winner = "team1"
                elif s2 > s1:
                    winner = "team2"
                else:
                    winner = "tie"

            games_by_id[gid] = {
                "game_idx": gid,
                "season": season,
                "game_date": game_date,
                "month": month,
                "dow": dow,
                "time": t_str,
                "time_bucket": time_bucket(t_str),
                "league_label": league_label,
                "league_norm": lg_norm,
                "stage": stage,
                "group_code": index_meta.get(str(gid)) or group_code_url,
                "stadium": stadium_disp,
                "stadium_norm": stadium_norm,
                "game_order": game_order,
                "team1_club_id": t1["club_id"],
                "team1_name": t1["name"],
                "team1_score": s1,
                "team2_club_id": t2["club_id"],
                "team2_name": t2["name"],
                "team2_score": s2,
                "winner": winner,
                "is_forfeit": is_forfeit,
            }
            if is_cancelled:
                games_by_id[gid]["status"] = "cancelled"
                if status_txt:
                    games_by_id[gid]["status_note"] = status_txt
            elif is_no_game:
                games_by_id[gid]["status"] = "no_game"
                if status_txt:
                    games_by_id[gid]["status_note"] = status_txt

    games = sorted(
        games_by_id.values(),
        key=lambda x: (x["season"], x.get("game_date") or "", x.get("time") or "", x["game_idx"]),
    )

    by_season: dict[str, Counter[str]] = defaultdict(Counter)
    by_league: Counter[str] = Counter()
    by_stadium: Counter[str] = Counter()
    by_time: Counter[str] = Counter()
    for g in games:
        yk = str(g["season"])
        by_season[yk]["games"] += 1
        if g["is_forfeit"]:
            by_season[yk]["forfeits"] += 1
        elif g.get("status") == "cancelled":
            by_season[yk]["cancelled"] += 1
        elif g.get("status") == "no_game":
            by_season[yk]["no_game"] += 1
        elif g["team1_score"] is not None and g["team2_score"] is not None:
            by_season[yk]["played"] += 1
            by_season[yk]["runs"] += g["team1_score"] + g["team2_score"]
        by_league[g["league_norm"]] += 1
        if g["stadium_norm"]:
            by_stadium[g["stadium_norm"]] += 1
        if g["time_bucket"]:
            by_time[g["time_bucket"]] += 1

    season_summary = {}
    for yk, c in sorted(by_season.items()):
        played = c["played"]
        season_summary[yk] = {
            "games": c["games"],
            "played": played,
            "forfeits": c["forfeits"],
            "avg_runs_per_game": round(c["runs"] / played, 2) if played > 0 else None,
        }
        if c["cancelled"]:
            season_summary[yk]["cancelled"] = c["cancelled"]
        if c["no_game"]:
            season_summary[yk]["no_game"] = c["no_game"]

    summary_payload = {
        "total_games": len(games),
        "seasons": sorted(by_season.keys()),
        "parse_errors": parse_errors,
        "by_league": dict(by_league.most_common()),
        "by_stadium_top20": dict(by_stadium.most_common(20)),
        "by_time_bucket": dict(by_time),
        "by_season": season_summary,
    }

    OUT_GAMES_DIR.mkdir(parents=True, exist_ok=True)
    PUB_GAMES_DIR.mkdir(parents=True, exist_ok=True)

    # Fail-Closed: 0건 또는 기존 대비 10% 이상 급감이면 기존 파일을 덮어쓰지 않는다 (--force 로 허용)
    prev_total: int | None = None
    prev_path = OUT_GAMES_DIR / "schedule_games.json"
    if prev_path.exists():
        try:
            prev_rows = json.loads(prev_path.read_text(encoding="utf-8"))
            if isinstance(prev_rows, list):
                prev_total = len(prev_rows)
        except (ValueError, OSError):
            prev_total = None
    if not games:
        print("❌ 일정 파싱 결과 0건 — 기존 일정 산출물을 덮어쓰지 않습니다.", file=sys.stderr)
        return 1
    if prev_total and len(games) < prev_total * 0.9 and not args.force:
        print(
            f"❌ 일정 레코드 급감 ({prev_total} → {len(games)}, {(1 - len(games) / prev_total) * 100:.1f}% 감소) — "
            "기존 파일을 보존하고 중단합니다 (의도한 축소면 --force).",
            file=sys.stderr,
        )
        return 1

    _atomic_write_text(
        OUT_GAMES_DIR / "schedule_games.json",
        json.dumps(games, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
    )
    _atomic_write_text(
        OUT_GAMES_DIR / "schedule_summary.json",
        json.dumps(summary_payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
    )
    _atomic_write_text(
        PUB_GAMES_DIR / "schedule_summary.json",
        json.dumps(summary_payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
    )
    print(
        f"Parsed {len(games)} unique schedule games across {len(by_season)} seasons (errors={parse_errors})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
