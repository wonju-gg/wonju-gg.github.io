#!/usr/bin/env python3
"""Build lightweight boxscore-based lineup/defense summary.

Reads `data/out/games/game_bat_<year>.json` (already-parsed boxscore batting rows)
and writes `public/data/games/lineup_defense.json` — a compact, gzip-friendly
summary used by the team "7이닝 타순 최적화" ground board:

  1. Actual starting lineup defaults per club/season (is_starter=True + position +
     slot, normalized 포/一/二/三/유/좌/중/우/투/지 -> C/1B/2B/3B/SS/LF/CF/RF/P/DH).
  2. Player x position estimated errors: a batter's ROE (실책출루) PA tuple carries
     the defensive position (zone) that made the error; we attribute it to the
     opposing team's *starting* fielder at that position in the same game.
     Outputs per player-position { g, estE, errFreeG } and league averages
     `lgPos` (estimated errors per starting game by position).

Only the recent seasons are emitted (default: latest 3 parsed seasons) and full
player ids are stored once per club (`p`), referenced by index elsewhere so the
file stays small (~<200KB).  Older seasons simply fall back to players_meta in
the frontend.

Usage:
  python3 scripts/build_lineup_defense.py                 # last 3 seasons
  python3 scripts/build_lineup_defense.py --seasons 2024,2025,2026
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_GAMES = ROOT / "data" / "out" / "games"
PUB_GAMES = ROOT / "public" / "data" / "games"
WEB_DIR = ROOT / "public" / "data" / "web"
OUT_PATH = PUB_GAMES / "lineup_defense.json"

# 포지션 코드 순서 (프런트엔드와 반드시 동일하게 유지)
POSITIONS = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "P", "DH"]
POS_INDEX = {p: i for i, p in enumerate(POSITIONS)}
# 실책(ROE) 귀속이 가능한 수비 포지션 (지명타자 제외)
DEF_POS = {"C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "P"}

RAW_TO_POS = {
    "포": "C",
    "一": "1B",
    "일": "1B",
    "二": "2B",
    "이": "2B",
    "三": "3B",
    "삼": "3B",
    "유": "SS",
    "좌": "LF",
    "중": "CF",
    "우": "RF",
    "투": "P",
    "지": "DH",
}

FIELD_POSITIONS = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF"]  # 8 수비 포지션


def available_seasons() -> list[int]:
    years: list[int] = []
    for fp in OUT_GAMES.glob("game_bat_*.json"):
        m = re.match(r"game_bat_(\d{4})\.json$", fp.name)
        if m:
            years.append(int(m.group(1)))
    return sorted(years)


def load_team_names() -> dict[str, dict[str, str]]:
    """season -> team name -> club_id (frontend `summary.team` 문자열과 동일한 출처)."""
    out: dict[str, dict[str, str]] = {}
    for fp in (WEB_DIR / "seasons_recent.json", WEB_DIR / "seasons_archive.json"):
        if not fp.exists():
            continue
        data = json.loads(fp.read_text(encoding="utf-8"))
        for row in data.get("b", []) + data.get("p", []):
            season = str(row.get("season") or "")
            club = str(row.get("club_id") or "")
            team = str(row.get("team") or "").strip()
            if not season or not club or not team:
                continue
            out.setdefault(season, {}).setdefault(team, club)
    return out


def choose_starter_for_position(rows: list[dict]) -> dict[str, dict]:
    """game-team starters: position -> starter row (sub_order=0, lowest slot wins duplicates)."""
    by_pos: dict[str, dict] = {}
    for r in rows:
        pos = RAW_TO_POS.get(r.get("position"))
        if not pos:
            continue
        cur = by_pos.get(pos)
        if cur is None or (r.get("sub_order") or 0, r.get("slot") or 99) < (
            cur.get("sub_order") or 0,
            cur.get("slot") or 99,
        ):
            by_pos[pos] = r
    return by_pos


def is_error_event(pa) -> bool:
    if not pa or len(pa) < 4:
        return False
    outcome = pa[1]
    raw = pa[8] if len(pa) > 8 else ""
    if outcome == "ROE":
        return True
    return isinstance(raw, str) and "실" in raw


def assign_positions(starts: dict[tuple[str, str], int], players: list[str], positions: list[str]) -> dict[str, str]:
    """Exact max-total-starts assignment of distinct players to positions (DP over subsets).

    starts[(player_id, pos)] = number of starts.  Positions without any candidate
    are still filled (0 weight) with remaining players so a lineup is complete.
    """
    k = len(positions)
    if k == 0 or not players:
        return {}
    # All players are kept in the DP (a club-season has at most ~30 starters).
    sorted_players = sorted(players, key=lambda pid: (-sum(starts.get((pid, p), 0) for p in positions), pid))
    n = len(sorted_players)
    if n == 0:
        return {}

    # w[i][j] = starts of player i at position j
    # (+0.01 tie-break for the player's most-started position so equal-total
    #  assignments keep a player at his natural/primary spot)
    w = [[starts.get((sorted_players[i], positions[j]), 0) for j in range(k)] for i in range(n)]
    for i in range(n):
        mx = max(w[i]) if k else 0
        if mx > 0:
            for j in range(k):
                if w[i][j] == mx:
                    w[i][j] += 0.01

    if k <= 20:
        # DP over subsets of positions assigned to the first i players
        NEG = -1e9
        dp = [NEG] * (1 << k)
        dp[0] = 0.0
        choice: list[list[tuple[int, int] | None]] = []  # per player: (prev_mask -> (pos, assigned?))
        # store parent for reconstruction: par[i][mask] = (prev_mask, pos_or_-1)
        par: list[list[tuple[int, int] | None]] = [[None] * (1 << k) for _ in range(n)]
        for i in range(n):
            ndp = dp[:]
            for mask in range(1 << k):
                if dp[mask] <= NEG / 2:
                    continue
                base = dp[mask]
                for j in range(k):
                    if mask & (1 << j):
                        continue
                    nm = mask | (1 << j)
                    v = base + w[i][j]
                    # also allow skipping the player (ndp already copied dp)
                    if v > ndp[nm]:
                        ndp[nm] = v
                        par[i][nm] = (mask, j)
                    # record skip parent lazily: None means skipped
            dp = ndp
        # find best mask with as many positions as possible: add tiny bonus so all positions filled
        target = (1 << k) - 1
        best_mask = max(range(1 << k), key=lambda m: (dp[m], bin(m).count("1")))
        # If some positions couldn't be filled with candidates, target mask best effort
        if dp[target] > NEG / 2 and bin(target).count("1") == k:
            best_mask = target
        # Reconstruct
        assigned: dict[str, str] = {}
        mask = best_mask
        for i in range(n - 1, -1, -1):
            p = par[i][mask]
            if p is not None and p[0] != mask:
                prev_mask, j = p
                assigned[sorted_players[i]] = positions[j]
                mask = prev_mask
        return assigned

    # Fallback greedy for large position sets (not expected in practice)
    pairs = sorted(
        ((starts.get((pid, p), 0), pid, p) for pid in sorted_players for p in positions),
        reverse=True,
    )
    assigned: dict[str, str] = {}
    used_pos: set[str] = set()
    for _, pid, p in pairs:
        if pid in assigned or p in used_pos:
            continue
        assigned[pid] = p
        used_pos.add(p)
    for pid in sorted_players:
        if pid in assigned:
            continue
        for p in positions:
            if p not in used_pos:
                assigned[pid] = p
                used_pos.add(p)
                break
    return assigned


def build_season(year: int):
    fp = OUT_GAMES / f"game_bat_{year}.json"
    rows = json.loads(fp.read_text(encoding="utf-8"))
    games: dict[int, list[dict]] = defaultdict(list)
    for r in rows:
        games[r["game_idx"]].append(r)

    starts_count: Counter[tuple[str, str, str]] = Counter()  # (club, pid, pos) -> starter games
    err_count: Counter[tuple[str, str, str]] = Counter()  # (club, pid, pos) -> est errors
    err_games: dict[tuple[str, str, str], set[int]] = defaultdict(set)
    slot_sum = defaultdict(lambda: [0.0, 0])
    slot_hist: dict[tuple[str, str], Counter] = defaultdict(Counter)
    player_name: dict[str, str] = {}
    names_by_club: dict[str, dict[str, str]] = defaultdict(dict)
    lg_attr = Counter()  # attributed errors by pos
    lg_den = Counter()  # starter-games by pos (denominator)
    dh_games: Counter[str] = Counter()
    p_games: Counter[str] = Counter()
    club_players: dict[str, set[str]] = defaultdict(set)

    for gid, gr in games.items():
        clubs = list({r["club_id"] for r in gr})
        starters: dict[str, dict[str, dict]] = {}
        for c in clubs:
            starters[c] = choose_starter_for_position([r for r in gr if r["club_id"] == c and r.get("is_starter")])
        for c, smap in starters.items():
            has_dh = "DH" in smap
            has_p = "P" in smap
            if has_dh:
                dh_games[c] += 1
            if has_p:
                p_games[c] += 1
            for pos, r in smap.items():
                pid = r["player_id"]
                starts_count[(c, pid, pos)] += 1
                slot_sum[(c, pid)][0] += r.get("slot") or 0
                slot_sum[(c, pid)][1] += 1
                slot_hist[(c, pid)][r.get("slot") or 0] += 1
                player_name[pid] = r.get("name") or player_name.get(pid, "")
                names_by_club[c][pid] = player_name[pid]
                club_players[c].add(pid)
                if pos in DEF_POS:
                    lg_den[pos] += 1
        # errors from opposing batters' ROE events
        if len(clubs) == 2:
            for r in gr:
                c = r["club_id"]
                opp = clubs[0] if clubs[1] == c else clubs[1]
                smap = starters.get(opp, {})
                for pa in r.get("pas") or []:
                    if not is_error_event(pa):
                        continue
                    zone = pa[3] if len(pa) > 3 else None
                    if zone not in DEF_POS:
                        continue
                    if zone in smap:
                        pid = smap[zone]["player_id"]
                        err_count[(opp, pid, zone)] += 1
                        err_games[(opp, pid, zone)].add(gid)
                        lg_attr[zone] += 1

    lg_pos = {}
    for pos in POSITIONS:
        if pos == "DH":
            lg_pos[pos] = 0.0
            continue
        den = lg_den[pos]
        lg_pos[pos] = round(lg_attr[pos] / den, 3) if den else 0.0

    return {
        "starts_count": starts_count,
        "err_count": err_count,
        "err_games": err_games,
        "slot_sum": slot_sum,
        "slot_hist": slot_hist,
        "player_name": player_name,
        "names_by_club": names_by_club,
        "club_players": club_players,
        "lg_pos": lg_pos,
        "dh_games": dh_games,
        "p_games": p_games,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seasons", default="", help="comma separated seasons (default: latest 3 available)")
    args = ap.parse_args()

    avail = available_seasons()
    if not avail:
        raise SystemExit("game_bat_*.json 파일이 없습니다.")
    if args.seasons:
        seasons = [int(s) for s in args.seasons.split(",") if s.strip()]
    else:
        seasons = avail[-3:]
    seasons = [s for s in seasons if s in avail]
    season_strs = [str(s) for s in seasons]

    per_year = {str(y): build_season(y) for y in seasons}
    team_names = load_team_names()

    # club_id -> latest display name (clubs.json 우선, 없으면 시즌 팀명)
    clubs_meta_path = PUB_GAMES / "clubs.json"
    clubs_meta = json.loads(clubs_meta_path.read_text(encoding="utf-8")) if clubs_meta_path.exists() else {}

    # collect clubs across seasons
    all_clubs: set[str] = set()
    for s in season_strs:
        all_clubs |= set(per_year[s]["club_players"].keys())

    clubs_out: dict[str, dict] = {}
    for club in sorted(all_clubs, key=lambda c: (clubs_meta.get(c, {}).get("latest_name") or "", c)):
        club_seasons = [s for s in season_strs if club in per_year[s]["club_players"]]
        if not club_seasons:
            continue
        # player index list: recent season order first, then remaining
        p_list: list[str] = []
        p_index: dict[str, int] = {}
        for s in reversed(club_seasons):
            for pid in sorted(per_year[s]["club_players"][club]):
                if pid not in p_index:
                    p_index[pid] = len(p_list)
                    p_list.append(pid)

        ps: dict[str, list] = {}
        ds: dict[str, list] = {}
        sl: dict[str, list] = {}
        fmt: dict[str, int] = {}
        for s in club_seasons:
            sc = per_year[s]["starts_count"]
            ec = per_year[s]["err_count"]
            eg = per_year[s]["err_games"]
            players = sorted(per_year[s]["club_players"][club])

            # player x position stats: [pidx, [[posIdx, g, estE, errFreeG], ...]]
            season_ps = []
            for pid in players:
                entries = []
                for pos in POSITIONS:
                    g = sc.get((club, pid, pos), 0)
                    if g <= 0:
                        continue
                    e = ec.get((club, pid, pos), 0)
                    z = g - len(eg.get((club, pid, pos), ()))
                    entries.append([POS_INDEX[pos], g, e, z])
                if entries:
                    season_ps.append([p_index[pid], entries])
            ps[s] = season_ps

            # 평균/최반 타순 (선발 출전 기준)
            season_sl = []
            for (cc, pid), hist in per_year[s]["slot_hist"].items():
                if cc != club or pid not in p_index or not hist:
                    continue
                tot = sum(hist.values())
                avg = round(sum(k * v for k, v in hist.items()) / tot, 1)
                mode = hist.most_common(1)[0][0]
                season_sl.append([p_index[pid], avg, mode])
            season_sl.sort()
            sl[s] = season_sl

            # default starters: 8 fielders + P + DH (distinct players, max starts)
            smap = {}
            for (c, pid, pos), n in sc.items():
                if c == club:
                    smap[(pid, pos)] = n
            dh_dominant = per_year[s]["dh_games"].get(club, 0) >= per_year[s]["p_games"].get(club, 0)
            fmt[s] = 1 if dh_dominant else 0
            positions_full = FIELD_POSITIONS + ["P", "DH"]
            assigned = assign_positions(smap, players, positions_full)
            # batting order key: average slot
            slot_avg = {}
            for (cc, pid), (ssum, cnt) in per_year[s]["slot_sum"].items():
                if cc == club and pid in assigned and cnt:
                    slot_avg[pid] = ssum / cnt
            entries = sorted(assigned.items(), key=lambda kv: (slot_avg.get(kv[0], 99), -smap.get((kv[0], kv[1]), 0), kv[0]))
            ds[s] = [[p_index[pid], POS_INDEX[pos]] for pid, pos in entries]

        name = (
            clubs_meta.get(club, {}).get("latest_name")
            or next((team_names.get(s, {}).get(p_list[i]) for s in reversed(club_seasons) for i in range(len(p_list))), None)
            or club
        )
        clubs_out[club] = {"name": name, "p": p_list, "ps": ps, "ds": ds, "sl": sl, "fmt": fmt}

    team_map: dict[str, dict[str, str]] = {}
    for s in season_strs:
        m = {team: cid for team, cid in (team_names.get(s) or {}).items() if cid in clubs_out}
        if m:
            team_map[s] = m

    out = {
        "meta": {
            "version": 1,
            "generatedAt": date.today().isoformat(),
            "seasons": season_strs,
            "positions": POSITIONS,
            "description": (
                "박스스코어(game_bat_*) 선발 라인업 및 ROE(실책출루) 수비 포지션 기반 추정 실책 요약. "
                "실책은 해당 경기 상대 타자 ROE 이벤트의 수비 포지션을 그 경기 선발 수비수에게 귀속한 추정치이며, "
                "대수비 교체 이닝의 실책도 선발자에게 귀속될 수 있습니다."
            ),
            "fields": {
                "lgPos[season][posIdx]": "리그 평균 추정 실책/선발경기 (positions 순서)",
                "teamMap[season][teamName]": "club_id",
                "clubs[club].p[pidx]": "player_id",
                "clubs[club].ps[season]": "[[pidx, [[posIdx, g, estE, errFreeG], ...]], ...]",
                "clubs[club].ds[season]": "[[pidx, posIdx], ...] 실제 주전 기본 라인업 (타순 순)",
                "clubs[club].sl[season]": "[[pidx, avgSlot, modeSlot], ...] 선발 출전 기준 평균·최반 타순",
                "clubs[club].fmt[season]": "1=지명타자(DH) 주력, 0=투수 타격(P) 주력",
            },
        },
        "lgPos": {s: [per_year[s]["lg_pos"][p] for p in POSITIONS] for s in season_strs},
        "teamMap": team_map,
        "clubs": clubs_out,
    }

    PUB_GAMES.mkdir(parents=True, exist_ok=True)
    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    OUT_PATH.write_text(text, encoding="utf-8")
    size = OUT_PATH.stat().st_size
    print(f"wrote {OUT_PATH.relative_to(ROOT)} ({size/1024:.1f} KB, seasons={season_strs})")
    print("lgPos:")
    for s in season_strs:
        print(" ", s, {p: per_year[s]["lg_pos"][p] for p in POSITIONS})
    print(f"clubs={len(clubs_out)} teamMap seasons={list(team_map)}")


if __name__ == "__main__":
    main()
