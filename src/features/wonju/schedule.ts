// ============================================================================
// 2027 경기일정 · 결과 — 데이터 타입 · 정규화 · 그룹핑 · 엠블럼 매칭
//   · 실제 데이터: public/data/games/schedule_upcoming.json (월요일 08:30 배치가 갱신)
//   · 구장은 현재 운영 중인 태장 2~4구장만 사용한다 (태장 1구장 없음 · 우산구장 등 다른 구장은 데이터·화면 모두 제외)
//   · 리그 표기는 '북원' / '영서'만 사용한다 (2부·3부 표기 없음)
//   · 2027 시즌부터 '일정 → 결과' 가 같은 카드에서 전환된다
//       scheduled(예정) → completed(종료 · 스코어 · 수훈/승리 투수)
//       → forfeit(몰수승/몰수패 · 수훈/승리 숨김) → cancelled(우천취소 등)
//   · 팀 로고는 /emblems/manifest.json 매핑(자체 저장 웹p)으로 찾고,
//     없으면 팀 이니셜 원형 배지로 자동 폴백한다.
// ============================================================================

export type ScheduleLeague = 'bukwon' | 'yeongseo';
export type ScheduleStatus = 'scheduled' | 'completed' | 'forfeit' | 'cancelled';
export type ScheduleStadium = '태장2구장' | '태장3구장' | '태장4구장';

export interface ScheduleMvpBatter {
  name: string;
  backNumber?: string;
  summary: string;
  score?: number;
  highlights?: string[];
}

export interface ScheduleWinningPitcher {
  name: string;
  summary: string;
}

export interface ScheduleGame {
  id: string;
  league: ScheduleLeague;
  date: string; // YYYY-MM-DD
  dayLabel: '토' | '일';
  time: string; // HH:MM
  stadium: ScheduleStadium;
  home: string;
  away: string;
  status: ScheduleStatus;
  homeClubId?: string;
  awayClubId?: string;
  homeScore?: number;
  awayScore?: number;
  homeRecord?: string;
  awayRecord?: string;
  mvpBatter?: ScheduleMvpBatter;
  winningPitcher?: ScheduleWinningPitcher;
  highlights?: string[];
  note?: string;
}

export interface ScheduleUpcomingData {
  season: number;
  updatedAt: string | null;
  sourceUrl: string;
  games: ScheduleGame[];
}

export const SCHEDULE_SEASON = 2027;
export const SCHEDULE_SOURCE_URL = 'https://www.gameone.kr/league/?lig_idx=146';
export const SCHEDULE_MY_TEAM_KEY = 'wonju-gg-schedule-my-team';

export const SCHEDULE_STADIUMS: readonly ScheduleStadium[] = [
  '태장2구장',
  '태장3구장',
  '태장4구장'
];

export const SCHEDULE_LEAGUES: readonly ScheduleLeague[] = ['bukwon', 'yeongseo'];
export const SCHEDULE_STATUSES: readonly ScheduleStatus[] = [
  'scheduled',
  'completed',
  'forfeit',
  'cancelled'
];

/** 옛 값(하위 호환 100%): canceled → cancelled · done → completed */
export const SCHEDULE_LEGACY_STATUS: Readonly<Record<string, ScheduleStatus>> = {
  canceled: 'cancelled',
  done: 'completed'
};

export const SCHEDULE_LEAGUE_LABEL: Record<ScheduleLeague, string> = {
  bukwon: '북원',
  yeongseo: '영서'
};

/** 리그 필터는 북원 | 영서 2개 탭만 — 기본 선택은 북원 */
export type ScheduleLeagueTab = ScheduleLeague;

export const SCHEDULE_LEAGUE_TABS: { id: ScheduleLeagueTab; label: string }[] = [
  { id: 'bukwon', label: '북원' },
  { id: 'yeongseo', label: '영서' }
];

export const SCHEDULE_DEFAULT_LEAGUE_TAB: ScheduleLeagueTab = 'bukwon';

export const SCHEDULE_STATUS_LABEL: Record<ScheduleStatus, string> = {
  scheduled: '예정',
  completed: '종료',
  forfeit: '몰수',
  cancelled: '우천취소'
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isStadium(value: unknown): value is ScheduleStadium {
  return typeof value === 'string' && (SCHEDULE_STADIUMS as readonly string[]).includes(value);
}

function normalizeStatus(value: unknown): ScheduleStatus | null {
  if (value === undefined || value === null || value === '') return 'scheduled';
  if (typeof value !== 'string') return null;
  if ((SCHEDULE_STATUSES as readonly string[]).includes(value)) return value as ScheduleStatus;
  return SCHEDULE_LEGACY_STATUS[value] ?? null;
}

function toScore(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function cleanText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** 강조 태그 정리 — '사이클링 히트' 최우선, 중복 제거, 그라운드 홈런 문구는 절대 남기지 않는다 */
export function normalizeHighlights(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const text = item.trim();
    if (!text || seen.includes(text)) continue;
    if (text.includes('그라운드')) continue; // 그라운드 홈런은 홈런 표기·배지에서 제외
    seen.push(text);
  }
  return [
    ...seen.filter((t) => t.includes('사이클링')),
    ...seen.filter((t) => !t.includes('사이클링'))
  ];
}

function normalizeMvpBatter(raw: unknown): ScheduleMvpBatter | undefined {
  if (!isRecord(raw)) return undefined;
  const name = cleanText(raw.name);
  const summary = cleanText(raw.summary);
  if (!name || !summary) return undefined;
  const out: ScheduleMvpBatter = { name, summary };
  const back = cleanText(raw.back_number) ?? cleanText(raw.backNumber);
  if (back && back !== '0') out.backNumber = back;
  if (typeof raw.score === 'number' && Number.isFinite(raw.score)) out.score = raw.score;
  const highlights = normalizeHighlights(raw.highlights);
  if (highlights.length) out.highlights = highlights;
  return out;
}

function normalizeWinningPitcher(raw: unknown): ScheduleWinningPitcher | undefined {
  if (!isRecord(raw)) return undefined;
  const name = cleanText(raw.name);
  const summary = cleanText(raw.summary);
  if (!name || !summary) return undefined;
  return { name, summary };
}

/** 공개 JSON 을 화면용 타입으로 정규화한다. 규칙(구장·리그·날짜·시간)에 맞지 않는 행은 버린다. */
export function normalizeScheduleData(raw: unknown): ScheduleUpcomingData | null {
  if (!isRecord(raw)) return null;
  const gamesRaw = Array.isArray(raw.games) ? raw.games : [];
  const games: ScheduleGame[] = [];
  const seen = new Set<string>();
  for (const item of gamesRaw) {
    if (!isRecord(item)) continue;
    const { id, league, date, dayLabel, time, stadium, home, away, note } = item;
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    if (league !== 'bukwon' && league !== 'yeongseo') continue;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (dayLabel !== '토' && dayLabel !== '일') continue;
    if (typeof time !== 'string' || !/^\d{2}:\d{2}$/.test(time)) continue;
    if (!isStadium(stadium)) continue;
    if (typeof home !== 'string' || !home.trim() || typeof away !== 'string' || !away.trim()) continue;
    const status = normalizeStatus(item.status);
    if (!status) continue;
    seen.add(id);

    const homeScore = status === 'scheduled' || status === 'cancelled' ? undefined : toScore(item.home_score);
    const awayScore = status === 'scheduled' || status === 'cancelled' ? undefined : toScore(item.away_score);
    const game: ScheduleGame = {
      id,
      league,
      date,
      dayLabel,
      time,
      stadium,
      home: home.trim(),
      away: away.trim(),
      status,
      ...(cleanText(item.home_club_id) ? { homeClubId: cleanText(item.home_club_id) as string } : {}),
      ...(cleanText(item.away_club_id) ? { awayClubId: cleanText(item.away_club_id) as string } : {}),
      ...(homeScore !== undefined && awayScore !== undefined ? { homeScore, awayScore } : {}),
      ...(cleanText(item.home_record) ? { homeRecord: cleanText(item.home_record) as string } : {}),
      ...(cleanText(item.away_record) ? { awayRecord: cleanText(item.away_record) as string } : {}),
      ...(cleanText(note) ? { note: cleanText(note) as string } : {})
    };
    const rawHighlights = normalizeHighlights(item.highlights);
    if (rawHighlights.length) game.highlights = rawHighlights;

    // 수훈 타자·승리 투수는 completed 경기에만 — 몰수(forfeit)·취소·예정에는 절대 남기지 않는다
    if (status === 'completed' && !isForfeitGame(game)) {
      const mvp = normalizeMvpBatter(item.mvp_batter);
      if (mvp) game.mvpBatter = mvp;
      const pitcher = normalizeWinningPitcher(item.winning_pitcher);
      if (pitcher) game.winningPitcher = pitcher;
    }
    games.push(game);
  }
  games.sort(compareGames);
  return {
    season: typeof raw.season === 'number' ? raw.season : SCHEDULE_SEASON,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    sourceUrl: typeof raw.sourceUrl === 'string' && raw.sourceUrl ? raw.sourceUrl : SCHEDULE_SOURCE_URL,
    games
  };
}

export function compareGames(a: ScheduleGame, b: ScheduleGame): number {
  return (
    a.date.localeCompare(b.date) ||
    a.time.localeCompare(b.time) ||
    a.stadium.localeCompare(b.stadium, 'ko') ||
    a.id.localeCompare(b.id)
  );
}

/** '태장3구장' → '태장 3구장' (화면 표기용) */
export function stadiumLabel(stadium: string): string {
  return stadium.replace(/^태장(\d)구장$/, '태장 $1구장');
}

const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

/** '2027-03-13' → '3월 13일 (토)' */
export function formatScheduleDateKo(date: string, dayLabel?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const utc = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const wd = dayLabel || WEEKDAYS_KO[utc.getUTCDay()];
  return `${Number(m[2])}월 ${Number(m[3])}일 (${wd})`;
}

export interface ScheduleDateGroup {
  date: string;
  label: string;
  games: ScheduleGame[];
}

/**
 * 리그(북원 | 영서) 필터를 적용한 뒤 날짜별로 묶어 정렬한다. 예정·종료·몰수·취소 모든 상태에 동일 적용.
 * preferMine(선택) — 내 팀 경기면 같은 날짜 안에서 가장 먼저(최상단) 표시한다. 날짜 순서는 그대로 유지.
 */
export function groupScheduleGames(
  games: ScheduleGame[],
  league: ScheduleLeagueTab,
  preferMine?: (game: ScheduleGame) => boolean
): ScheduleDateGroup[] {
  const filtered = games.filter((g) => g.league === league);
  const sorted = [...filtered].sort((a, b) => {
    const dateCmp = a.date.localeCompare(b.date);
    if (dateCmp !== 0) return dateCmp;
    if (preferMine) {
      const ma = preferMine(a) ? 0 : 1;
      const mb = preferMine(b) ? 0 : 1;
      if (ma !== mb) return ma - mb;
    }
    return compareGames(a, b);
  });
  const groups: ScheduleDateGroup[] = [];
  for (const g of sorted) {
    const last = groups[groups.length - 1];
    if (last && last.date === g.date) {
      last.games.push(g);
    } else {
      groups.push({ date: g.date, label: formatScheduleDateKo(g.date, g.dayLabel), games: [g] });
    }
  }
  return groups;
}

/** 현재 날짜(KST 기준) YYYY-MM-DD */
export function todayKstIso(now: Date = new Date()): string {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}-${String(
    kst.getUTCDate()
  ).padStart(2, '0')}`;
}

/** 내 팀의 다음 예정 경기(오늘 이후 · 취소·종료·몰수 제외) — 없으면 null */
export function pickNextGame(
  games: ScheduleGame[],
  team: string,
  today: string = todayKstIso()
): ScheduleGame | null {
  if (!team) return null;
  const mine = games
    .filter(
      (g) =>
        g.status === 'scheduled' &&
        g.date >= today &&
        (g.home === team || g.away === team)
    )
    .sort(compareGames);
  return mine[0] ?? null;
}

/** 경기에 등장하는 팀 이름 목록(리그 표시와 함께, 가나다순) */
export function collectScheduleTeams(games: ScheduleGame[]): { value: string; label: string }[] {
  const map = new Map<string, ScheduleLeague>();
  for (const g of games) {
    if (!map.has(g.home)) map.set(g.home, g.league);
    if (!map.has(g.away)) map.set(g.away, g.league);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'ko'))
    .map(([name, league]) => ({ value: name, label: `${name} · ${SCHEDULE_LEAGUE_LABEL[league]}` }));
}

// ── 결과 카드 표시 규칙 ────────────────────────────────────────────────────

export interface GameScorePair {
  home: number;
  away: number;
}

export function gameScore(game: ScheduleGame): GameScorePair | null {
  if (typeof game.homeScore !== 'number' || typeof game.awayScore !== 'number') return null;
  return { home: game.homeScore, away: game.awayScore };
}

/**
 * 몰수 경기 판정 — status === 'forfeit' 이거나 note 에 '몰수' 가 있거나,
 * 7:0(0:7) 스코어에 몰수 표기가 붙은 경기.
 * 몰수 경기는 수훈 타자·승리 투수를 절대 렌더링하지 않는다.
 */
export function isForfeitGame(game: ScheduleGame): boolean {
  if (game.status === 'forfeit') return true;
  const note = game.note ?? '';
  if (note.includes('몰수')) return true;
  // 7:0(0:7) 은 몰수 경기의 전형 스코어이지만, 몰수 표기(status · note)가 있을 때만 몰수로 본다 —
  // 정상 7:0 셧아웃 경기의 수훈·승리 줄을 숨기지 않기 위해서다.
  return false;
}

/** 승리 팀 — 'home' | 'away' | 'draw' | null(점수 없음) */
export function gameWinner(game: ScheduleGame): 'home' | 'away' | 'draw' | null {
  const score = gameScore(game);
  if (!score) return null;
  if (score.home > score.away) return 'home';
  if (score.away > score.home) return 'away';
  return 'draw';
}

/** 몰수 경기 팀별 표기 — 승리 팀 '몰수승', 패배 팀 '몰수패' */
export function forfeitSideLabel(game: ScheduleGame, side: 'home' | 'away'): string | null {
  if (!isForfeitGame(game)) return null;
  const winner = gameWinner(game);
  if (winner === 'draw' || winner === null) return null;
  return winner === side ? '몰수승' : '몰수패';
}

/** 수훈 타자 줄 표시 여부 — completed 이고 몰수가 아니며 이름·요약이 있을 때만 */
export function shouldShowMvpBatter(game: ScheduleGame): boolean {
  return game.status === 'completed' && !isForfeitGame(game) && Boolean(game.mvpBatter?.name);
}

/** 승리 투수 줄 표시 여부 — completed 이고 몰수가 아니며 이름이 있을 때만 */
export function shouldShowWinningPitcher(game: ScheduleGame): boolean {
  return game.status === 'completed' && !isForfeitGame(game) && Boolean(game.winningPitcher?.name);
}

/** 카드에 표시할 강조 태그 — 수훈 줄의 highlights(사이클링 히트 최우선) + 게임 highlights */
export function gameHighlightTags(game: ScheduleGame): string[] {
  if (isForfeitGame(game) || game.status !== 'completed') return [];
  return normalizeHighlights([...(game.mvpBatter?.highlights ?? []), ...(game.highlights ?? [])]);
}

/** 상태 배지 문구 — 취소는 note(예: 우천 취소) 우선, 몰수는 몰수승/몰수패 팀 표기를 별도 */
export function gameStatusBadgeText(game: ScheduleGame): string {
  if (game.status === 'cancelled') return game.note?.trim() || SCHEDULE_STATUS_LABEL.cancelled;
  if (game.status === 'completed') return SCHEDULE_STATUS_LABEL.completed;
  if (game.status === 'forfeit') return SCHEDULE_STATUS_LABEL.forfeit;
  return '';
}

// ── 게임원 팀 엠블럼(자체 저장) 매칭 ───────────────────────────────────────

export interface EmblemClubEntry {
  clubId: string;
  name: string;
  names: string[];
  src: string;
}

export interface EmblemManifest {
  count: number;
  clubs: Record<string, EmblemClubEntry>;
  nameIndex: Record<string, string>;
  ambiguousNames?: Record<string, string[]>;
}

export function normalizeTeamKey(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[\s\-_.·()/]+/g, '');
}

export function normalizeEmblemManifest(raw: unknown): EmblemManifest | null {
  if (!isRecord(raw) || !isRecord(raw.clubs)) return null;
  const clubs: Record<string, EmblemClubEntry> = {};
  for (const [cid, entry] of Object.entries(raw.clubs)) {
    if (!isRecord(entry)) continue;
    const src = cleanText(entry.src);
    if (!src) continue;
    const names = Array.isArray(entry.names)
      ? entry.names.filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
      : [];
    clubs[cid] = {
      clubId: cid,
      name: cleanText(entry.name) ?? '',
      names,
      src
    };
  }
  const nameIndex: Record<string, string> = {};
  if (isRecord(raw.nameIndex)) {
    for (const [key, cid] of Object.entries(raw.nameIndex)) {
      if (typeof cid === 'string' && clubs[cid]) nameIndex[key] = cid;
    }
  }
  const ambiguousNames: Record<string, string[]> = {};
  if (isRecord(raw.ambiguousNames)) {
    for (const [key, ids] of Object.entries(raw.ambiguousNames)) {
      if (Array.isArray(ids)) ambiguousNames[key] = ids.filter((v): v is string => typeof v === 'string');
    }
  }
  return { count: Object.keys(clubs).length, clubs, nameIndex, ambiguousNames };
}

/** 팀 로고 경로 — clubId 우선, 없으면 팀명(nameIndex) 매칭, 없으면 null(이니셜 배지 폴백) */
export function resolveEmblemSrc(
  manifest: EmblemManifest | null,
  teamName: string,
  clubId?: string
): string | null {
  if (!manifest) return null;
  if (clubId && manifest.clubs[clubId]) return manifest.clubs[clubId].src;
  const key = normalizeTeamKey(teamName);
  if (!key) return null;
  if (manifest.ambiguousNames && manifest.ambiguousNames[key]) return null;
  const matched = manifest.nameIndex[key];
  return matched && manifest.clubs[matched] ? manifest.clubs[matched].src : null;
}

/** 로고가 없을 때 원형 배지에 넣을 팀 이니셜 (영문 2글자 · 한글 2글자) */
export function teamInitials(name: string): string {
  const t = String(name || '').trim();
  if (!t) return '?';
  if (/^[A-Za-z]/.test(t)) {
    const letters = t.match(/[A-Za-z0-9]+/g)?.join('') ?? t;
    return letters.slice(0, 2).toUpperCase();
  }
  return t.replace(/\s+/g, '').slice(0, 2);
}

// ── 내 팀 고정(localStorage) ──────────────────────────────────────────────

export function loadMyTeam(): string {
  try {
    return (window.localStorage.getItem(SCHEDULE_MY_TEAM_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveMyTeam(team: string): void {
  try {
    if (team) window.localStorage.setItem(SCHEDULE_MY_TEAM_KEY, team);
    else window.localStorage.removeItem(SCHEDULE_MY_TEAM_KEY);
  } catch {
    // 사파리 시크릿 모드 등 저장이 막힌 환경에서는 조용히 무시
  }
}
