#!/usr/bin/env python3
"""2027 경기 결과 — 자체 산정 수훈 타자 · 승리 투수 · 하이라이트 (순수 함수).

schedule_upcoming.json 의 completed 경기 카드에 들어가는
`mvp_batter` · `winning_pitcher` · `highlights` 를 자체 산정한다.
네트워크·파일 I/O 없이 dict 만 다루므로 단위 테스트가 쉽다.

수훈 타자 공식 (단순·투명)
  점수 = 단타×1 + 2루타×2 + 3루타×3 + 장외홈런×4
        + 타점×1.5 + 득점×1.0 + (볼넷+사구)×0.8 + 도루×0.5 − (타수−안타)×0.5
  · 대상: 승리 팀 타자 (무승부는 양 팀)
  · 동점 타이브레이커: 타점 DESC → 장타(2루타+3루타+장외홈런) DESC → 타수 ASC
  · 최고점 3.0 미만(투수전 등)이면 mvp_batter = null (승리 투수만 강조)
  · 몰수 경기(forfeit)는 mvp_batter = null, winning_pitcher = null

그라운드 홈런(인사이드 더 파크 홈런) 제외 규칙
  · 기존 저장소 `parse_boxscore_html.py` 의 PA flags 와 동일하게
    `ITPHR`(그라운드·런닝·인사이드·G홈) 는 그라운드 홈런, `OTF_HR` 는 장외 홈런이다.
  · 홈런 표기·배지·공식의 '홈런' 항은 **장외 홈런만** 센다 (그라운드 홈런 제외).
  · 사이클링 히트 = 단타 ≥ 1 · 2루타 ≥ 1 · 3루타 ≥ 1 · 장외 홈런 ≥ 1
    (그라운드 홈런만으로는 사이클링 히트로 표기하지 않는다).
"""

from __future__ import annotations

from typing import Any, Iterable

MVP_MIN_SCORE = 3.0
CYCLE_HIGHLIGHT = "사이클링 히트"

GROUND_HR_FLAGS = ("ITPHR", "LEGACY_4G")


def _int(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def _num(v: Any) -> float:
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def is_ground_hr_pa(pa: dict[str, Any]) -> bool:
    """PA flag 기준 그라운드 홈런 여부 (parse_boxscore_html.py 와 동일 기준)."""
    flags = pa.get("flags") or []
    return any(f in GROUND_HR_FLAGS for f in flags)


def count_home_runs(pas: Iterable[dict[str, Any]] | None) -> tuple[int, int]:
    """PA 목록에서 (장외 홈런, 그라운드 홈런) 개수를 센다."""
    otf = ground = 0
    for pa in pas or []:
        if not isinstance(pa, dict) or pa.get("outcome") != "HR":
            continue
        if is_ground_hr_pa(pa):
            ground += 1
        else:
            otf += 1
    return otf, ground


def batter_line(row: dict[str, Any]) -> dict[str, Any]:
    """parse_batting_table() 행(또는 동일 필드 dict)을 공식용 라인으로 정규화한다."""
    if not isinstance(row, dict):
        return {
            "name": "", "back_number": None, "s1": 0, "d2": 0, "d3": 0,
            "hr_otf": 0, "hr_ground": 0, "hr_total": 0, "ab": 0, "h": 0,
            "rbi": 0, "r": 0, "bb": 0, "hbp": 0, "sb": 0,
        }
    s1 = _int(row.get("s1"))
    d2 = _int(row.get("d2"))
    d3 = _int(row.get("d3"))
    hr_total = _int(row.get("hr"))
    pas = row.get("pas_full") if row.get("pas_full") is not None else row.get("pas")
    if any(k in row for k in ("hr_otf", "hr_ground", "hr_g")):
        hr_otf = _int(row.get("hr_otf"))
        hr_ground = _int(row.get("hr_ground") if "hr_ground" in row else row.get("hr_g"))
        # 원천 총계가 있으면 그 합을 넘을 때 "그라운드 홈런을 우선 보호"하고 장외 쪽만 줄인다.
        if hr_total <= 0:
            hr_total = hr_otf + hr_ground
        elif hr_otf + hr_ground > hr_total:
            hr_ground = max(0, min(hr_ground, hr_total))
            hr_otf = max(0, hr_total - hr_ground)
    elif pas:
        hr_otf, hr_ground = count_home_runs(pas)
        if hr_total <= 0:
            hr_total = hr_otf + hr_ground
        # PA 파싱이 일부만 잡힌 경우 총 홈런과 어긋나면: 그라운드 홈런은 그대로 보존하고
        # 장외 홈런만 총계 − 그라운드 로 줄인다 (그라운드가 장외로 역전 클램핑되지 않도록).
        elif hr_otf + hr_ground > hr_total:
            hr_ground = max(0, min(hr_ground, hr_total))
            hr_otf = max(0, hr_total - hr_ground)
    else:
        hr_otf, hr_ground = hr_total, 0
    ab = _int(row.get("ab"))
    h = _int(row.get("h"))
    if h == 0 and (s1 + d2 + d3 + hr_otf + hr_ground) > 0:
        h = s1 + d2 + d3 + hr_otf + hr_ground
    bn = str(row.get("back_number") or row.get("back_num") or "").strip()
    if bn in ("", "0", "-"):
        bn = None
    return {
        "name": str(row.get("name") or "").strip(),
        "back_number": bn,
        "s1": s1,
        "d2": d2,
        "d3": d3,
        "hr_otf": hr_otf,
        "hr_ground": hr_ground,
        "hr_total": hr_otf + hr_ground,
        "ab": ab,
        "h": h,
        "rbi": _int(row.get("rbi")),
        "r": _int(row.get("r")),
        "bb": _int(row.get("bb")),
        "hbp": _int(row.get("hbp")),
        "sb": _int(row.get("sb")),
    }


def batter_score(line: dict[str, Any]) -> float:
    """수훈 타자 점수 (장외 홈런만 홈런 항에 반영 · 그라운드 홈런 제외)."""
    outs = max(0, _int(line.get("ab")) - _int(line.get("h")))
    raw = (
        _int(line.get("s1")) * 1.0
        + _int(line.get("d2")) * 2.0
        + _int(line.get("d3")) * 3.0
        + _int(line.get("hr_otf")) * 4.0
        + _int(line.get("rbi")) * 1.5
        + _int(line.get("r")) * 1.0
        + (_int(line.get("bb")) + _int(line.get("hbp"))) * 0.8
        + _int(line.get("sb")) * 0.5
        - outs * 0.5
    )
    return round(raw, 2)


def extra_base_hits(line: dict[str, Any]) -> int:
    """장타 = 2루타 + 3루타 + 장외 홈런 (그라운드 홈런 제외)."""
    return _int(line.get("d2")) + _int(line.get("d3")) + _int(line.get("hr_otf"))


def is_cycle(line: dict[str, Any]) -> bool:
    """사이클링 히트 — 단타·2루타·3루타·장외 홈런 각 1개 이상 (그라운드 홈런 제외)."""
    return (
        _int(line.get("s1")) >= 1
        and _int(line.get("d2")) >= 1
        and _int(line.get("d3")) >= 1
        and _int(line.get("hr_otf")) >= 1
    )


def highlight_tags(line: dict[str, Any]) -> list[str]:
    """수훈 줄 강조 태그 — 사이클링 히트 최우선 → 장외 홈런 개수.

    그라운드 홈런은 어떤 태그로도 표기하지 않는다.
    """
    tags: list[str] = []
    if is_cycle(line):
        tags.append(CYCLE_HIGHLIGHT)
    hr_otf = _int(line.get("hr_otf"))
    if hr_otf > 0:
        tags.append(f"홈런 {hr_otf}")
    return tags


def batter_summary(line: dict[str, Any]) -> str:
    """카드용 한 줄 요약 — 예: `4타수 3안타(2루타 1·3루타 1) 사사구 1 4타점 2득점 도루 1`.

    사사구(볼넷+사구)가 있으면 누락하지 않는다 — 볼넷만 있고 안타가 없는 경기가
    `0타수 0안타 0타점 0득점` 으로만 보이지 않게 한다.
    """
    extras: list[str] = []
    if _int(line.get("d2")) > 0:
        extras.append(f"2루타 {_int(line.get('d2'))}")
    if _int(line.get("d3")) > 0:
        extras.append(f"3루타 {_int(line.get('d3'))}")
    hit_txt = f"{_int(line.get('h'))}안타"
    if extras:
        hit_txt += f"({ '·'.join(extras) })"
    bbhp = _int(line.get("bb")) + _int(line.get("hbp"))
    bbhp_txt = f" 사사구 {bbhp}" if bbhp > 0 else ""
    sb = _int(line.get("sb"))
    sb_txt = f" 도루 {sb}" if sb > 0 else ""
    return (
        f"{_int(line.get('ab'))}타수 {hit_txt}"
        f"{bbhp_txt} {_int(line.get('rbi'))}타점 {_int(line.get('r'))}득점{sb_txt}"
    )


def _as_line(row: Any) -> dict[str, Any]:
    """이미 정규화된 라인인지 판별해 안전하게 라인으로 만든다 (raw 행이면 batter_line)."""
    if isinstance(row, dict) and "hr_ground" in row and "hr_otf" in row and "hr_total" in row:
        return row
    return batter_line(row)


def pick_mvp_batter(batters: Iterable[dict[str, Any]]) -> dict[str, Any] | None:
    """수훈 타자 1명 선정 — 3.0 미만이면 None."""
    candidates: list[tuple[dict[str, Any], float]] = []
    for row in batters or []:
        if not isinstance(row, dict):
            continue
        line = _as_line(row)
        if not line.get("name"):
            continue
        score = batter_score(line)
        if score >= MVP_MIN_SCORE:
            candidates.append((line, score))
    if not candidates:
        return None
    candidates.sort(
        key=lambda item: (
            -item[1],
            -_int(item[0].get("rbi")),
            -extra_base_hits(item[0]),
            _int(item[0].get("ab")),
            str(item[0].get("name") or ""),
        )
    )
    best, score = candidates[0]
    out: dict[str, Any] = {
        "name": best["name"],
        "summary": batter_summary(best),
        "score": score,
    }
    if best.get("back_number"):
        out["back_number"] = str(best["back_number"])
    tags = highlight_tags(best)
    if tags:
        out["highlights"] = tags
    return out


def _pitcher_ip_str(row: dict[str, Any]) -> str:
    """투수 표기 이닝 — `ip_str` 우선, 없으면 `outs`(아웃 수)에서 환산, 그래도 없으면 `0`."""
    ip_str = str(row.get("ip_str") or "").strip()
    if ip_str:
        return ip_str
    outs_raw = row.get("outs")
    if outs_raw is not None and not isinstance(outs_raw, bool):
        try:
            outs = int(outs_raw)
        except (TypeError, ValueError):
            outs = None
        if outs is not None and outs >= 0:
            w, r = divmod(outs, 3)
            return f"{w}.{r}" if r else str(w)
    return "0"


def pick_winning_pitcher(pitchers: Iterable[dict[str, Any]]) -> dict[str, Any] | None:
    """승리 투수 — boxscore 투수 표의 결과 '승'·'완투승'·'완봉승' 행. 없으면 None."""
    for row in pitchers or []:
        if not isinstance(row, dict):
            continue
        name = str(row.get("name") or "").strip()
        result = str(row.get("result") or "").strip()
        if name and result in ("승", "완투승", "완봉승"):
            ip_str = _pitcher_ip_str(row)
            summary = (
                f"{ip_str}이닝 {_int(row.get('h'))}피안타 "
                f"{_int(row.get('so'))}삼진 {_int(row.get('r'))}실점"
            )
            out: dict[str, Any] = {"name": name, "summary": summary}
            bn = str(row.get("back_number") or row.get("back_num") or "").strip()
            if bn in ("", "0", "-"):
                bn = ""
            if bn:
                out["back_number"] = bn
            if result != "승":
                out["result"] = result
            return out
    return None


def build_game_result(
    batters: Iterable[dict[str, Any]],
    pitchers: Iterable[dict[str, Any]],
    *,
    forfeit: bool = False,
) -> dict[str, Any]:
    """경기 결과 카드용 필드 묶음.

    batters / pitchers 는 수훈 대상(승리 팀 — 무승부면 양 팀) 선수 행만 넘긴다.
    몰수 경기는 수훈 타자·승리 투수를 아예 만들지 않는다.
    """
    if forfeit:
        return {}
    out: dict[str, Any] = {}
    mvp = pick_mvp_batter(batters)
    if mvp:
        out["mvp_batter"] = mvp
    pitcher = pick_winning_pitcher(pitchers)
    if pitcher:
        out["winning_pitcher"] = pitcher
    return out


if __name__ == "__main__":  # pragma: no cover — 수동 확인용
    sample = {
        "name": "홍길동",
        "back_num": "17",
        "s1": 1,
        "d2": 1,
        "d3": 1,
        "hr": 1,
        "ab": 4,
        "h": 4,
        "rbi": 3,
        "r": 3,
        "bb": 0,
        "hbp": 0,
        "sb": 0,
        "pas_full": [
            {"outcome": "1B", "flags": []},
            {"outcome": "2B", "flags": []},
            {"outcome": "3B", "flags": []},
            {"outcome": "HR", "flags": ["OTF_HR"]},
        ],
    }
    print(pick_mvp_batter([sample]))
