// ============================================================================
// 2027 경기일정 — 데이터 타입 · 미리보기(예시) 일정 · 캘린더(.ics) · 지도 링크
//   · 실제 데이터: public/data/games/schedule_upcoming.json (월요일 08:30 배치가 갱신)
//   · 구장은 태장 1~4구장만 사용한다 (우산구장 등 다른 구장은 데이터·화면 모두 제외)
//   · 미리보기 모드(?view=schedule&demo=1)의 일정은 실제 2027 일정이 아닌 예시다.
// ============================================================================

export type ScheduleLeague = 'bukwon' | 'yeongseo';
export type ScheduleStatus = 'scheduled' | 'canceled' | 'done';
export type ScheduleStadium = '태장1구장' | '태장2구장' | '태장3구장' | '태장4구장';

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
  '태장1구장',
  '태장2구장',
  '태장3구장',
  '태장4구장'
];

export const SCHEDULE_LEAGUES: readonly ScheduleLeague[] = ['bukwon', 'yeongseo'];
export const SCHEDULE_STATUSES: readonly ScheduleStatus[] = ['scheduled', 'canceled', 'done'];

export const SCHEDULE_LEAGUE_META: Record<ScheduleLeague, { badge: string; full: string }> = {
  bukwon: { badge: '북원', full: '북원 2부' },
  yeongseo: { badge: '영서', full: '영서 3부' }
};

export type ScheduleLeagueTab = 'all' | ScheduleLeague;

export const SCHEDULE_LEAGUE_TABS: { id: ScheduleLeagueTab; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'bukwon', label: '북원(2부)' },
  { id: 'yeongseo', label: '영서(3부)' }
];

export const SCHEDULE_STATUS_LABEL: Record<ScheduleStatus, string> = {
  scheduled: '예정',
  canceled: '취소',
  done: '종료'
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isStadium(value: unknown): value is ScheduleStadium {
  return typeof value === 'string' && (SCHEDULE_STADIUMS as readonly string[]).includes(value);
}

/** 공개 JSON 을 화면용 타입으로 정규화한다. 규칙(구장·리그·날짜·시간)에 맞지 않는 행은 버린다. */
export function normalizeScheduleData(raw: unknown): ScheduleUpcomingData | null {
  if (!isRecord(raw)) return null;
  const gamesRaw = Array.isArray(raw.games) ? raw.games : [];
  const games: ScheduleGame[] = [];
  const seen = new Set<string>();
  for (const item of gamesRaw) {
    if (!isRecord(item)) continue;
    const { id, league, date, dayLabel, time, stadium, home, away, status, note } = item;
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    if (league !== 'bukwon' && league !== 'yeongseo') continue;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (dayLabel !== '토' && dayLabel !== '일') continue;
    if (typeof time !== 'string' || !/^\d{2}:\d{2}$/.test(time)) continue;
    if (!isStadium(stadium)) continue;
    if (typeof home !== 'string' || !home.trim() || typeof away !== 'string' || !away.trim()) continue;
    if (status !== 'scheduled' && status !== 'canceled' && status !== 'done') continue;
    seen.add(id);
    games.push({
      id,
      league,
      date,
      dayLabel,
      time,
      stadium,
      home: home.trim(),
      away: away.trim(),
      status,
      ...(typeof note === 'string' && note.trim() ? { note: note.trim() } : {})
    });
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

/** 네이버지도 검색 링크 — '태장야구장 N구장 원주' */
export function stadiumMapUrl(stadium: string): string {
  const n = /(\d)/.exec(stadium)?.[1] ?? '';
  const query = n ? `태장야구장 ${n}구장 원주` : `태장야구장 원주`;
  return `https://map.naver.com/p/search/${encodeURIComponent(query)}`;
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

/** 리그 필터를 적용한 뒤 날짜별로 묶어 정렬한다. */
export function groupScheduleGames(games: ScheduleGame[], league: ScheduleLeagueTab): ScheduleDateGroup[] {
  const filtered = league === 'all' ? games : games.filter((g) => g.league === league);
  const sorted = [...filtered].sort(compareGames);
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

/** 내 팀의 다음 예정 경기(오늘 이후 · 취소·종료 제외) — 없으면 null */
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
    .map(([name, league]) => ({ value: name, label: `${name} · ${SCHEDULE_LEAGUE_META[league].badge}` }));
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

// ── 캘린더(.ics) ──────────────────────────────────────────────────────────

function icsEscape(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/** RFC 5545 75옥텟 줄바꿈(멀티바이트 문자를 자르지 않음) */
function foldIcsLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of line) {
    const bytes = enc.encode(ch).length;
    if (curBytes + bytes > 75) {
      parts.push(cur);
      cur = ' ';
      curBytes = 1;
    }
    cur += ch;
    curBytes += bytes;
  }
  if (cur) parts.push(cur);
  return parts.join('\r\n');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseDateParts(date: string): { y: number; m: number; d: number } {
  const [y, m, d] = date.split('-').map(Number);
  return { y: y || 2027, m: m || 1, d: d || 1 };
}

function parseTimeParts(time: string): { h: number; min: number } {
  const [h, min] = time.split(':').map(Number);
  return { h: Number.isFinite(h) ? h : 0, min: Number.isFinite(min) ? min : 0 };
}

function kstStamp(date: string, addHours: number, time: string): string {
  const { y, m, d } = parseDateParts(date);
  const { h, min } = parseTimeParts(time);
  const dt = new Date(Date.UTC(y, m - 1, d, h + addHours, min, 0));
  return `${dt.getUTCFullYear()}${pad2(dt.getUTCMonth() + 1)}${pad2(dt.getUTCDate())}T${pad2(
    dt.getUTCHours()
  )}${pad2(dt.getUTCMinutes())}00`;
}

/** 표준 .ics(VCALENDAR) 문자열 — 경기 길이 2시간, 시작 60분 전 알림(VALARM) 포함 */
export function buildGameIcs(game: ScheduleGame, now: Date = new Date()): string {
  const leagueFull = SCHEDULE_LEAGUE_META[game.league].full;
  const stadium = stadiumLabel(game.stadium);
  const mapUrl = stadiumMapUrl(game.stadium);
  const dtStart = kstStamp(game.date, 0, game.time);
  const dtEnd = kstStamp(game.date, 2, game.time);
  const dtStamp = `${now.getUTCFullYear()}${pad2(now.getUTCMonth() + 1)}${pad2(
    now.getUTCDate()
  )}T${pad2(now.getUTCHours())}${pad2(now.getUTCMinutes())}${pad2(now.getUTCSeconds())}Z`;

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//WONJU.GG//2027 Schedule//KO',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:WONJU.GG 2027 경기일정',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Seoul',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0900',
    'TZOFFSETTO:+0900',
    'TZNAME:KST',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${icsEscape(game.id)}@wonju-gg.github.io`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART;TZID=Asia/Seoul:${dtStart}`,
    `DTEND;TZID=Asia/Seoul:${dtEnd}`,
    `SUMMARY:${icsEscape(`⚾ [${leagueFull}] ${game.home} vs ${game.away}`)}`,
    `LOCATION:${icsEscape(stadium)}`,
    `DESCRIPTION:${icsEscape(
      `2027 시즌 원주시 사회인야구 경기 일정\n${leagueFull} · ${game.home} vs ${game.away}\n구장: ${stadium}\n지도: ${mapUrl}\n일정 출처: WONJU.GG`
    )}`,
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(`⚾ ${game.home} vs ${game.away} · 60분 후 경기 시작 (${stadium})`)}`,
    'TRIGGER:-PT60M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  ];
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

export function scheduleIcsFilename(game: ScheduleGame): string {
  const safe = `${game.date}-${game.home}-vs-${game.away}`
    .replace(/[^\w가-힣.-]+/g, '_')
    .replace(/_+/g, '_');
  return `wonju-gg-schedule-${safe}.ics`;
}

/** 1탭 다운로드 — Blob + <a download> */
export function downloadScheduleIcs(game: ScheduleGame): void {
  if (typeof document === 'undefined') return;
  try {
    const ics = buildGameIcs(game);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = scheduleIcsFilename(game);
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch {
    // 다운로드가 막힌 환경에서도 화면 오류 없이 조용히 넘긴다
  }
}

// ── 미리보기(예시) 일정 — 실제 2027 일정 아님 ──────────────────────────────

export const DEMO_SCHEDULE_GAMES: ScheduleGame[] = [
  {
    id: 'demo-2027-03-13-01',
    league: 'yeongseo',
    date: '2027-03-13',
    dayLabel: '토',
    time: '09:00',
    stadium: '태장3구장',
    home: '원주다저스',
    away: '명성S',
    status: 'scheduled'
  },
  {
    id: 'demo-2027-03-13-02',
    league: 'yeongseo',
    date: '2027-03-13',
    dayLabel: '토',
    time: '11:00',
    stadium: '태장4구장',
    home: '원야회S',
    away: 'ROTC 다이아몬즈',
    status: 'scheduled'
  },
  {
    id: 'demo-2027-03-13-03',
    league: 'yeongseo',
    date: '2027-03-13',
    dayLabel: '토',
    time: '13:00',
    stadium: '태장1구장',
    home: '스트라이크',
    away: '원주다저스',
    status: 'scheduled'
  },
  {
    id: 'demo-2027-03-14-01',
    league: 'bukwon',
    date: '2027-03-14',
    dayLabel: '일',
    time: '09:00',
    stadium: '태장3구장',
    home: 'WOLVES',
    away: '명성',
    status: 'scheduled'
  },
  {
    id: 'demo-2027-03-14-02',
    league: 'bukwon',
    date: '2027-03-14',
    dayLabel: '일',
    time: '11:00',
    stadium: '태장2구장',
    home: '노블레스',
    away: '청춘야구단A',
    status: 'scheduled'
  },
  {
    id: 'demo-2027-03-14-03',
    league: 'bukwon',
    date: '2027-03-14',
    dayLabel: '일',
    time: '13:00',
    stadium: '태장4구장',
    home: 'SexyGuys',
    away: '명성',
    status: 'scheduled'
  },
  {
    id: 'demo-2027-03-20-01',
    league: 'yeongseo',
    date: '2027-03-20',
    dayLabel: '토',
    time: '09:00',
    stadium: '태장2구장',
    home: '명성S',
    away: '원야회S',
    status: 'scheduled'
  },
  {
    id: 'demo-2027-03-20-02',
    league: 'yeongseo',
    date: '2027-03-20',
    dayLabel: '토',
    time: '11:00',
    stadium: '태장3구장',
    home: 'ROTC 다이아몬즈',
    away: '스트라이크',
    status: 'scheduled'
  },
  {
    id: 'demo-2027-03-21-01',
    league: 'bukwon',
    date: '2027-03-21',
    dayLabel: '일',
    time: '09:00',
    stadium: '태장4구장',
    home: 'WOLVES',
    away: '노블레스',
    status: 'scheduled'
  },
  {
    id: 'demo-2027-03-21-02',
    league: 'bukwon',
    date: '2027-03-21',
    dayLabel: '일',
    time: '11:00',
    stadium: '태장1구장',
    home: '청춘야구단A',
    away: 'SexyGuys',
    status: 'scheduled'
  }
];

export const DEMO_SCHEDULE: ScheduleUpcomingData = {
  season: SCHEDULE_SEASON,
  updatedAt: null,
  sourceUrl: SCHEDULE_SOURCE_URL,
  games: DEMO_SCHEDULE_GAMES
};
