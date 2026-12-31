// ============================================================================
// 매치업 프리뷰(상대 팀 비교) 순수 헬퍼 — V3 Phase A · E-03
//   · public/data/games/team_h2h.json (build_team_h2h.py) 를 화면용으로 해석만 한다.
//   · 팀 쌍 키는 "팀A|팀B"(가나다순) · 수치는 왼쪽 팀(A) 기준 →
//     보고 있는 팀이 오른쪽(B)이면 승↔패·득점↔실점·스코어/결과를 반전해 돌려준다.
//   · 확률·예측 계산 없음 — 사실 집계(전적·최근 5경기·시즌 전력·주의 선수)만.
// ============================================================================
import { formatRate } from './domain';
import { isSmallSampleBatter, isSmallSamplePitcher, MIN_BATTER_SAMPLE_PA, MIN_PITCHER_SAMPLE_OUTS } from './teamAnalysis';

export type H2HResultCode = 'W' | 'L' | 'D';

export type H2HRecentGame = {
  date: string;
  score: string;
  result: H2HResultCode;
  stadium: string | null;
};

export type H2HPairRecord = {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  runs_for: number;
  runs_against: number;
  last_meeting_date: string;
  recent_5: H2HRecentGame[];
};

export type TeamH2HTeam = {
  clubId: string;
  aliases: string[];
  firstSeason: number | null;
  lastSeason: number | null;
  league: string;
};

export type TeamH2HData = {
  meta?: Record<string, unknown>;
  teams: Record<string, TeamH2HTeam>;
  pairs: Record<string, H2HPairRecord>;
};

/** 보고 있는 팀 관점으로 반전한 맞대결 기록 */
export type MatchupRecord = {
  opponent: string;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  runsFor: number;
  runsAgainst: number;
  lastMeetingDate: string;
  recent5: H2HRecentGame[];
};

export type MatchupOpponent = {
  /** 팀 별칭 맵의 기준 팀명(현재 팀명) */
  opponent: string;
  clubId: string;
  league: string;
  games: number;
  lastMeetingDate: string;
  sameLeague: boolean;
};

const RESULT_FLIP: Record<H2HResultCode, H2HResultCode> = { W: 'L', L: 'W', D: 'D' };

export const H2H_RESULT_LABEL: Record<H2HResultCode, string> = { W: '승', L: '패', D: '무' };

/** "팀A|팀B" 키 — 가나다순(JS 코드 유닛 순서 · 빌드 스크립트의 정렬과 일치) */
export function h2hPairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * 팀 이름 → team_h2h 의 기준 팀명.
 * · 현재 팀명이 그대로 키면 그대로 반환(별칭 충돌보다 우선).
 * · 아니면 별칭 목록에서 유일하게 일치하는 팀을 찾는다 — 여러 팀에 걸린 별칭은 추측하지 않는다.
 */
export function resolveCanonicalTeam(h2h: TeamH2HData | null | undefined, name: string | null | undefined): string | null {
  const raw = String(name || '').trim();
  if (!h2h || !raw) return null;
  const teams = h2h.teams || {};
  if (Object.prototype.hasOwnProperty.call(teams, raw)) return raw;
  const hits = Object.keys(teams).filter((key) => (teams[key].aliases || []).includes(raw));
  return hits.length === 1 ? hits[0] : null;
}

function flipScore(score: string): string {
  const m = /^(\d+)-(\d+)$/.exec(String(score || '').trim());
  if (!m) return score;
  return `${m[2]}-${m[1]}`;
}

function flipGame(game: H2HRecentGame): H2HRecentGame {
  return {
    date: game.date,
    score: flipScore(game.score),
    result: RESULT_FLIP[game.result] || game.result,
    stadium: game.stadium ?? null
  };
}

/** team 관점의 역대 맞대결 기록. 기록이 없으면 null. */
export function getMatchupRecord(
  h2h: TeamH2HData | null | undefined,
  team: string | null | undefined,
  opponent: string | null | undefined
): MatchupRecord | null {
  if (!h2h) return null;
  const a = resolveCanonicalTeam(h2h, team);
  const b = resolveCanonicalTeam(h2h, opponent);
  if (!a || !b || a === b) return null;
  const rec = h2h.pairs?.[h2hPairKey(a, b)];
  if (!rec || !(Number(rec.games) > 0)) return null;
  const flipped = a > b;
  const recent = Array.isArray(rec.recent_5) ? rec.recent_5 : [];
  return {
    opponent: b,
    games: Number(rec.games) || 0,
    wins: flipped ? Number(rec.losses) || 0 : Number(rec.wins) || 0,
    losses: flipped ? Number(rec.wins) || 0 : Number(rec.losses) || 0,
    draws: Number(rec.draws) || 0,
    runsFor: flipped ? Number(rec.runs_against) || 0 : Number(rec.runs_for) || 0,
    runsAgainst: flipped ? Number(rec.runs_for) || 0 : Number(rec.runs_against) || 0,
    lastMeetingDate: String(rec.last_meeting_date || ''),
    recent5: flipped ? recent.map(flipGame) : recent.map((g) => ({ ...g, stadium: g.stadium ?? null }))
  };
}

/** team 기준 역대 상대 목록 — 같은 리그 우선 → 최근 만남 최신순 → 경기 수 많은 순 → 이름순 */
export function listMatchupOpponents(
  h2h: TeamH2HData | null | undefined,
  team: string | null | undefined
): MatchupOpponent[] {
  if (!h2h) return [];
  const me = resolveCanonicalTeam(h2h, team);
  if (!me) return [];
  const teams = h2h.teams || {};
  const myLeague = teams[me]?.league || '';
  const out: MatchupOpponent[] = [];
  for (const [key, rec] of Object.entries(h2h.pairs || {})) {
    const parts = key.split('|');
    if (parts.length !== 2) continue;
    const [a, b] = parts;
    if (a !== me && b !== me) continue;
    const other = a === me ? b : a;
    if (!other || !(Number(rec?.games) > 0)) continue;
    const otherLeague = teams[other]?.league || '';
    out.push({
      opponent: other,
      clubId: teams[other]?.clubId || '',
      league: otherLeague,
      games: Number(rec.games) || 0,
      lastMeetingDate: String(rec.last_meeting_date || ''),
      sameLeague: Boolean(myLeague) && otherLeague === myLeague
    });
  }
  out.sort(
    (x, y) =>
      Number(y.sameLeague) - Number(x.sameLeague) ||
      y.lastMeetingDate.localeCompare(x.lastMeetingDate) ||
      y.games - x.games ||
      x.opponent.localeCompare(y.opponent, 'ko')
  );
  return out;
}

/**
 * team_h2h 의 최신 시즌(마지막 기록 연도) — 이 시즌에 마지막으로 뛴 팀을 "현역"으로 본다.
 * · 비어 있으면 meta.seasons 의 최댓값으로 대체 · 둘 다 없으면 null.
 */
export function latestMatchupSeason(h2h: TeamH2HData | null | undefined): number | null {
  if (!h2h) return null;
  let latest = 0;
  for (const t of Object.values(h2h.teams || {})) {
    const y = Number(t?.lastSeason);
    if (Number.isFinite(y) && y > latest) latest = y;
  }
  if (latest > 0) return latest;
  const seasons = Array.isArray((h2h.meta as any)?.seasons) ? ((h2h.meta as any).seasons as unknown[]) : [];
  for (const s of seasons) {
    const y = Number(s);
    if (Number.isFinite(y) && y > latest) latest = y;
  }
  return latest > 0 ? latest : null;
}

/**
 * 같은 리그 "현역" 상대 목록 — 보고 있는 팀과 같은 리그의 현역 팀만(과거 해체 팀·다른 리그 팀 제외).
 * · 현역 = team_h2h 최신 시즌(lastSeason === 최신 시즌)에 뛴 팀 → 2026 기준 북원 17팀·영서 15팀.
 * · 본인 제외 · 맞대결 기록이 없는 같은 리그 현역 팀도 games 0 으로 포함한다(예: WOLVES ↔ 레드베릴).
 * · 정렬: 기록 있는 팀 먼저 → 최근 만남 최신순 → 경기 수 많은 순 → 이름순(기본 상대는 그대로 최근 만남 1위).
 * · 선택 팀의 리그 정보가 없거나 후보가 0인 특수 케이스는 기존 전체 목록으로 안전하게 폴백(빈 목록 금지).
 */
export function listSameLeagueActiveOpponents(
  h2h: TeamH2HData | null | undefined,
  team: string | null | undefined
): MatchupOpponent[] {
  const all = listMatchupOpponents(h2h, team);
  if (!h2h) return [];
  const me = resolveCanonicalTeam(h2h, team);
  if (!me) return all;
  const teams = h2h.teams || {};
  const myLeague = String(teams[me]?.league || '').trim();
  const latest = latestMatchupSeason(h2h);
  if (!myLeague || latest == null) return all;
  const withRecord = new Map(all.map((o) => [o.opponent, o]));
  const out: MatchupOpponent[] = [];
  for (const [name, t] of Object.entries(teams)) {
    if (name === me) continue;
    if (String(t?.league || '').trim() !== myLeague) continue;
    if (Number(t?.lastSeason) !== latest) continue;
    out.push(
      withRecord.get(name) ?? {
        opponent: name,
        clubId: t?.clubId || '',
        league: myLeague,
        games: 0,
        lastMeetingDate: '',
        sameLeague: true
      }
    );
  }
  if (out.length === 0) return all;
  out.sort(
    (x, y) =>
      Number(y.games > 0) - Number(x.games > 0) ||
      y.lastMeetingDate.localeCompare(x.lastMeetingDate) ||
      y.games - x.games ||
      x.opponent.localeCompare(y.opponent, 'ko')
  );
  return out;
}

/**
 * 기본 상대 — 2027 일정이 열리면 넘겨줄 `opponentClubId` 가 있으면 그 상대,
 * 없으면 같은 리그에서 가장 최근에 맞붙은 상대(목록 정렬 첫 번째).
 */
export function pickDefaultOpponent(
  opponents: MatchupOpponent[],
  opts?: { clubId?: string | null }
): string | null {
  if (!opponents || opponents.length === 0) return null;
  const cid = String(opts?.clubId || '').trim();
  if (cid) {
    const byClub = opponents.find((o) => o.clubId === cid);
    if (byClub) return byClub.opponent;
  }
  return opponents[0].opponent;
}

/**
 * 연도별 시즌 데이터에서 그 팀이 쓰는 이름 찾기 — 개명 구단은 그 해에 쓰던 이름(별칭)으로 조회한다.
 * (예: 2015년 WOLVES 는 '원주만도사회인야구단')
 */
export function resolveTeamNameForYear(
  h2h: TeamH2HData | null | undefined,
  canonical: string | null | undefined,
  namesInYear: Set<string> | null | undefined
): string {
  const key = String(canonical || '').trim();
  if (!key) return '';
  if (!namesInYear || namesInYear.size === 0) return key;
  if (namesInYear.has(key)) return key;
  const aliases = h2h?.teams?.[key]?.aliases || [];
  return aliases.find((alias) => namesInYear.has(alias)) || key;
}

/** "2026-10-11" → "2026.10.11" */
export function formatH2HDate(date: string | null | undefined): string {
  const raw = String(date || '').trim();
  return raw ? raw.replace(/-/g, '.') : '';
}

/** 역대 상대전적 한 줄 — "18승 1패 0무" */
export function formatH2HRecord(rec: Pick<MatchupRecord, 'wins' | 'losses' | 'draws'> | null | undefined): string {
  if (!rec) return '—';
  return `${rec.wins}승 ${rec.losses}패 ${rec.draws}무`;
}

/** "12-4" → "12 - 4" (UI 표시용 · 데이터는 변경하지 않음) */
export function formatH2HScore(score: string | null | undefined): string {
  const m = /^(\d+)-(\d+)$/.exec(String(score || '').trim());
  return m ? `${m[1]} - ${m[2]}` : String(score || '');
}

// ── 주의 선수 (상대 핵심 타자·투수) ───────────────────────────────────────────

export type MatchupKeyBatter = {
  id: string;
  name: string;
  ops: number;
  avg: number;
  pa: number;
  hr: number;
  tier: string;
};

export type MatchupKeyPitcher = {
  id: string;
  name: string;
  era: number | null;
  so: number;
  outs: number;
  tier: string;
};

/**
 * 상대 핵심 타자·투수 — 실데이터만.
 * · 타자: 소표본(10타석 미만)은 뒤로 · OPS 내림차순 → 타석 많은 순. 기본 3명.
 * · 투수: 소표본(3.0이닝 = 9아웃 미만)은 뒤로 · ERA 낮은 순 → 아웃 많은 순. 기본 2명.
 * · 한 줄에 (id, 이름, 지표)가 없으면 그 선수는 건너뛴다(없는 수치를 지어내지 않는다).
 */
export function buildMatchupKeyPlayers(
  summary: any,
  opts?: { batters?: number; pitchers?: number }
): { batters: MatchupKeyBatter[]; pitchers: MatchupKeyPitcher[] } {
  const maxB = opts?.batters ?? 3;
  const maxP = opts?.pitchers ?? 2;
  const batterRows: any[] = Array.isArray(summary?.batterRoster) ? summary.batterRoster : [];
  const pitcherRows: any[] = Array.isArray(summary?.pitcherRoster) ? summary.pitcherRoster : [];

  const batValid = batterRows.filter(
    (r) =>
      r?.player?.id &&
      r?.player?.name &&
      Number.isFinite(Number(r?.stats?.pa)) &&
      Number(r?.stats?.pa) > 0 &&
      Number.isFinite(Number(r?.stats?.ops))
  );
  batValid.sort((a, b) => {
    const sa = isSmallSampleBatter(a) ? 1 : 0;
    const sb = isSmallSampleBatter(b) ? 1 : 0;
    if (sa !== sb) return sa - sb;
    return (
      Number(b.stats.ops) - Number(a.stats.ops) ||
      Number(b.stats.pa) - Number(a.stats.pa) ||
      String(a.player.id).localeCompare(String(b.player.id))
    );
  });
  const batters: MatchupKeyBatter[] = batValid.slice(0, Math.max(0, maxB)).map((r) => ({
    id: String(r.player.id),
    name: String(r.player.name),
    ops: Number(r.stats.ops),
    avg: Number(r.stats.avg) || 0,
    pa: Number(r.stats.pa) || 0,
    hr: Number(r.stats.hr) || 0,
    tier: String(r.tier || '')
  }));

  const pitValid = pitcherRows.filter(
    (r) => r?.player?.id && r?.player?.name && Number(r?.stats?.outs) > 0 && r?.stats?.eraSafe != null
  );
  pitValid.sort((a, b) => {
    const sa = isSmallSamplePitcher(a) ? 1 : 0;
    const sb = isSmallSamplePitcher(b) ? 1 : 0;
    if (sa !== sb) return sa - sb;
    const ea = Number(a.stats.eraSafe);
    const eb = Number(b.stats.eraSafe);
    if (ea !== eb) return ea - eb;
    return (
      Number(b.stats.outs) - Number(a.stats.outs) ||
      String(a.player.id).localeCompare(String(b.player.id))
    );
  });
  const pitchers: MatchupKeyPitcher[] = pitValid.slice(0, Math.max(0, maxP)).map((r) => ({
    id: String(r.player.id),
    name: String(r.player.name),
    era: Number.isFinite(Number(r.stats.eraSafe)) ? Number(r.stats.eraSafe) : null,
    so: Number(r.stats.so) || 0,
    outs: Number(r.stats.outs) || 0,
    tier: String(r.tier || '')
  }));

  return { batters, pitchers };
}

/** 주의 선수 카드의 타율/OPS/ERA 텍스트 */
export function formatKeyBatterLine(p: Pick<MatchupKeyBatter, 'ops' | 'avg'>): string {
  return `OPS ${formatRate(p.ops)} · AVG ${formatRate(p.avg)}`;
}

export function formatKeyPitcherLine(p: Pick<MatchupKeyPitcher, 'era' | 'so'>): string {
  return `ERA ${p.era == null ? '—' : p.era.toFixed(2)} · ${p.so}K`;
}

export const MATCHUP_MIN_BATTER_PA = MIN_BATTER_SAMPLE_PA;
export const MATCHUP_MIN_PITCHER_OUTS = MIN_PITCHER_SAMPLE_OUTS;
