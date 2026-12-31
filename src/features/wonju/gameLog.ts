/**
 * V3 E-02 — 경기 박스스코어 · 개인 게임로그 디코더·헬퍼 (2026-12-31).
 *
 * 데이터: `public/data/games/boxscores_{연도}.json` (scripts/build_game_logs.py · 2026+ 시즌만)
 *   · 시즌마다 1개 경량 샤드 — 경기 요약 + 선수별 타격·투구 라인(행은 배열 인코딩, meta.fields 순서).
 *   · 프로필 「기록」 탭의 경기별 로그(게임로그)와 경기 박스스코어 시트가 함께 쓴다.
 *   · 선수 경기 로그는 같은 파일의 bat/pit 행을 player_id 로 걸러 파생한다(추가 요청 0).
 *
 * 표기 규칙
 *   · 이닝은 반드시 outs 기반 야구 표기 `outs//3 . outs%3` (0~2) — `.3` 금지.
 *   · side 0 = 원정(초공 · 3루) / 1 = 홈(말공 · 1루) — 사이트 전체 더그아웃 기준과 동일.
 *   · 몰수 경기(ff=1)도 포함한다 — 화면에서 `몰수` 배지로 표시.
 */

export type GameBoxscoresFile = {
  meta: {
    version?: number;
    season: number;
    generatedAt?: string | null;
    minSeason?: number;
    scope?: string;
    source?: string;
    note?: string;
    fields?: { game?: string[]; player?: string[]; bat?: string[]; pit?: string[] };
    counts?: { games?: number; players?: number; bat?: number; pit?: number };
  };
  players: [string, string, string][];
  games: unknown[][];
  bat: Record<string, unknown[][]>;
  pit: Record<string, unknown[][]>;
};

/** 경량 박스스코어 샤드의 최소 시즌 — 이 이상만 파일을 요청한다(19시즌 전체 미공개). */
export const MIN_BOXSCORE_SEASON = 2026;

export type GameSide = 'away' | 'home';

export type GameSummary = {
  gameId: number;
  date: string; // YYYY-MM-DD
  time: string;
  league: string;
  stadium: string;
  awayClub: string;
  away: string;
  homeClub: string;
  home: string;
  awayScore: number | null;
  homeScore: number | null;
  awayInnings: (number | null)[];
  homeInnings: (number | null)[];
  awayE: number | null;
  homeE: number | null;
  forfeit: boolean;
};

export type BatterLine = {
  gameId: number;
  side: GameSide;
  pid: string;
  name: string;
  num: string;
  pos: string;
  slot: number;
  sub: number;
  starter: boolean;
  ab: number;
  pa: number;
  h: number;
  hr: number;
  rbi: number;
  r: number;
  bb: number;
  so: number;
  sb: number;
  hbp: number;
};

export type PitcherLine = {
  gameId: number;
  side: GameSide;
  pid: string;
  name: string;
  num: string;
  starter: boolean;
  order: number;
  outs: number;
  ipText: string;
  er: number | null;
  r: number | null;
  h: number | null;
  bb: number | null;
  so: number | null;
  np: number | null;
  bf: number | null;
  dec: string;
};

export type GameBoxscore = {
  game: GameSummary;
  awayBat: BatterLine[];
  homeBat: BatterLine[];
  awayPit: PitcherLine[];
  homePit: PitcherLine[];
};

export type DecodedGameLogs = {
  season: number;
  games: GameSummary[];
  gameById: Map<number, GameSummary>;
  batByGame: Map<number, BatterLine[]>;
  pitByGame: Map<number, PitcherLine[]>;
  /** 선수별 타격 라인 — 파일 순서(경기 정렬과 무관) */
  playerBat: Map<string, BatterLine[]>;
  playerPit: Map<string, PitcherLine[]>;
};

export type PlayerGameLogEntry = {
  role: 'b' | 'p';
  game: GameSummary;
  side: GameSide;
  teamName: string;
  oppName: string;
  teamScore: number | null;
  oppScore: number | null;
  result: '승' | '패' | '무' | '';
  dateText: string; // '07.26'
  weekday: string; // '일'
  bat?: BatterLine;
  pit?: PitcherLine;
};

/** 아웃카운트 → 야구 이닝 표기 `정수.잔여아웃(0~2)` — `.3` 을 절대 만들지 않는다. */
export function formatIp(outs: number | null | undefined): string {
  const n = Number(outs) || 0;
  const safe = n < 0 ? 0 : Math.floor(n);
  return `${Math.floor(safe / 3)}.${safe % 3}`;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** 'YYYY-MM-DD' → 요일 한 글자. 파싱 실패 시 ''. */
export function weekdayOf(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return '';
  return WEEKDAYS[d.getUTCDay()];
}

/** 'YYYY-MM-DD' → 'MM.DD' (게임로그 날짜 표기). */
export function shortDateText(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  return m ? `${m[2]}.${m[3]}` : String(date || '');
}

/** 'YYYY-MM-DD' → 'YYYY.MM.DD (토)' (박스스코어 헤더). */
export function fullDateText(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  const wd = weekdayOf(date);
  if (!m) return String(date || '');
  return `${m[1]}.${m[2]}.${m[3]}${wd ? ` (${wd})` : ''}`;
}

const DEFAULT_GAME_FIELDS = [
  'game_id', 'date', 'time', 'league', 'stadium',
  'away_club', 'away', 'home_club', 'home',
  'away_score', 'home_score', 'away_innings', 'home_innings',
  'away_e', 'home_e', 'ff'
];
const DEFAULT_PLAYER_FIELDS = ['player_id', 'name', 'num'];
const DEFAULT_BAT_FIELDS = [
  'side', 'p', 'pos', 'slot', 'sub', 'starter',
  'ab', 'pa', 'h', 'hr', 'rbi', 'r', 'bb', 'so', 'sb', 'hbp'
];
const DEFAULT_PIT_FIELDS = [
  'side', 'p', 'starter', 'order', 'outs', 'ip_str',
  'er', 'r', 'h', 'bb', 'so', 'np', 'bf', 'dec'
];

function indexOfFields(fields: string[] | undefined, fallback: string[]): Record<string, number> {
  const list = Array.isArray(fields) && fields.length > 0 ? fields : fallback;
  const out: Record<string, number> = {};
  list.forEach((name, i) => {
    out[String(name)] = i;
  });
  // 필드 정의가 예상과 달라도 최소한의 기본 이름은 fallback 인덱스로 보완
  fallback.forEach((name, i) => {
    if (!(name in out)) out[name] = i;
  });
  return out;
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0;
}

function optNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

const decodeCache = new WeakMap<GameBoxscoresFile, DecodedGameLogs>();

/** 원본 JSON 객체를 화면용 구조로 디코드한다(같은 객체는 1회만 — WeakMap 캐시). */
export function decodeGameBoxscores(file: GameBoxscoresFile): DecodedGameLogs {
  const cached = decodeCache.get(file);
  if (cached) return cached;

  const fields = file.meta?.fields || {};
  const gi = indexOfFields(fields.game, DEFAULT_GAME_FIELDS);
  const bi = indexOfFields(fields.bat, DEFAULT_BAT_FIELDS);
  const pi = indexOfFields(fields.pit, DEFAULT_PIT_FIELDS);

  const players = Array.isArray(file.players) ? file.players : [];
  const playerOf = (ref: unknown): { pid: string; name: string; num: string } => {
    const p = players[num(ref)];
    if (!Array.isArray(p)) return { pid: '', name: '', num: '' };
    return { pid: str(p[0]), name: str(p[1]), num: str(p[2]) };
  };

  const games: GameSummary[] = [];
  const gameById = new Map<number, GameSummary>();
  for (const row of Array.isArray(file.games) ? file.games : []) {
    if (!Array.isArray(row)) continue;
    const g: GameSummary = {
      gameId: num(row[gi.game_id]),
      date: str(row[gi.date]),
      time: str(row[gi.time]),
      league: str(row[gi.league]),
      stadium: str(row[gi.stadium]),
      awayClub: str(row[gi.away_club]),
      away: str(row[gi.away]),
      homeClub: str(row[gi.home_club]),
      home: str(row[gi.home]),
      awayScore: optNum(row[gi.away_score]),
      homeScore: optNum(row[gi.home_score]),
      awayInnings: Array.isArray(row[gi.away_innings])
        ? (row[gi.away_innings] as unknown[]).map((v) => optNum(v))
        : [],
      homeInnings: Array.isArray(row[gi.home_innings])
        ? (row[gi.home_innings] as unknown[]).map((v) => optNum(v))
        : [],
      awayE: optNum(row[gi.away_e]),
      homeE: optNum(row[gi.home_e]),
      forfeit: num(row[gi.ff]) === 1
    };
    games.push(g);
    gameById.set(g.gameId, g);
  }

  const batByGame = new Map<number, BatterLine[]>();
  const playerBat = new Map<string, BatterLine[]>();
  for (const [gidText, rows] of Object.entries(file.bat || {})) {
    const gid = Number(gidText);
    const list: BatterLine[] = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!Array.isArray(row)) continue;
      const pl = playerOf(row[bi.p]);
      const line: BatterLine = {
        gameId: gid,
        side: num(row[bi.side]) === 1 ? 'home' : 'away',
        pid: pl.pid,
        name: pl.name,
        num: pl.num,
        pos: str(row[bi.pos]),
        slot: num(row[bi.slot]),
        sub: num(row[bi.sub]),
        starter: num(row[bi.starter]) === 1,
        ab: num(row[bi.ab]),
        pa: num(row[bi.pa]),
        h: num(row[bi.h]),
        hr: num(row[bi.hr]),
        rbi: num(row[bi.rbi]),
        r: num(row[bi.r]),
        bb: num(row[bi.bb]),
        so: num(row[bi.so]),
        sb: num(row[bi.sb]),
        hbp: num(row[bi.hbp])
      };
      list.push(line);
      if (pl.pid) {
        const arr = playerBat.get(pl.pid);
        if (arr) arr.push(line);
        else playerBat.set(pl.pid, [line]);
      }
    }
    batByGame.set(gid, list);
  }

  const pitByGame = new Map<number, PitcherLine[]>();
  const playerPit = new Map<string, PitcherLine[]>();
  for (const [gidText, rows] of Object.entries(file.pit || {})) {
    const gid = Number(gidText);
    const list: PitcherLine[] = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!Array.isArray(row)) continue;
      const pl = playerOf(row[pi.p]);
      const outs = num(row[pi.outs]);
      const line: PitcherLine = {
        gameId: gid,
        side: num(row[pi.side]) === 1 ? 'home' : 'away',
        pid: pl.pid,
        name: pl.name,
        num: pl.num,
        starter: num(row[pi.starter]) === 1,
        order: num(row[pi.order]),
        outs,
        ipText: formatIp(outs),
        er: optNum(row[pi.er]),
        r: optNum(row[pi.r]),
        h: optNum(row[pi.h]),
        bb: optNum(row[pi.bb]),
        so: optNum(row[pi.so]),
        np: optNum(row[pi.np]),
        bf: optNum(row[pi.bf]),
        dec: str(row[pi.dec])
      };
      list.push(line);
      if (pl.pid) {
        const arr = playerPit.get(pl.pid);
        if (arr) arr.push(line);
        else playerPit.set(pl.pid, [line]);
      }
    }
    pitByGame.set(gid, list);
  }

  const decoded: DecodedGameLogs = {
    season: num(file.meta?.season),
    games,
    gameById,
    batByGame,
    pitByGame,
    playerBat,
    playerPit
  };
  decodeCache.set(file, decoded);
  return decoded;
}

/** 팀 결과(승/패/무) — 점수 기반. 무승부 표시 포함. */
export function resultOf(teamScore: number | null, oppScore: number | null): '승' | '패' | '무' | '' {
  if (teamScore == null || oppScore == null) return '';
  if (teamScore > oppScore) return '승';
  if (teamScore < oppScore) return '패';
  return '무';
}

/** 경기 승리 팀 — 무승부·점수 없음이면 null. */
export function winnerSide(game: GameSummary): GameSide | null {
  if (game.awayScore == null || game.homeScore == null) return null;
  if (game.awayScore > game.homeScore) return 'away';
  if (game.homeScore > game.awayScore) return 'home';
  return null;
}

/** 라인스코어 이닝 열 수 — 양 팀 이닝 배열 중 가장 긴 길이(최소 1). */
export function inningColumns(game: GameSummary): number {
  return Math.max(1, game.awayInnings.length, game.homeInnings.length);
}

/** 경기 1개의 박스스코어(양 팀 타격·투구 라인). 경기가 없으면 null. */
export function getGameBoxscore(decoded: DecodedGameLogs, gameId: number): GameBoxscore | null {
  const game = decoded.gameById.get(gameId);
  if (!game) return null;
  const bat = decoded.batByGame.get(gameId) || [];
  const pit = decoded.pitByGame.get(gameId) || [];
  return {
    game,
    awayBat: bat.filter((r) => r.side === 'away'),
    homeBat: bat.filter((r) => r.side === 'home'),
    awayPit: pit.filter((r) => r.side === 'away'),
    homePit: pit.filter((r) => r.side === 'home')
  };
}

function entryFromLine(
  role: 'b' | 'p',
  game: GameSummary,
  line: BatterLine | PitcherLine
): PlayerGameLogEntry {
  const side = line.side;
  const isAway = side === 'away';
  const teamName = isAway ? game.away : game.home;
  const oppName = isAway ? game.home : game.away;
  const teamScore = isAway ? game.awayScore : game.homeScore;
  const oppScore = isAway ? game.homeScore : game.awayScore;
  return {
    role,
    game,
    side,
    teamName,
    oppName,
    teamScore,
    oppScore,
    result: resultOf(teamScore, oppScore),
    dateText: shortDateText(game.date),
    weekday: weekdayOf(game.date),
    ...(role === 'b' ? { bat: line as BatterLine } : { pit: line as PitcherLine })
  };
}

/**
 * 선수 1명의 시즌 경기별 로그 — 최신 경기부터(날짜 내림 → 시간 내림 → gameId 내림).
 * role 'b' = 타격 라인만, 'p' = 투구 라인만. 데이터 없으면 [].
 */
export function getPlayerGameLog(
  decoded: DecodedGameLogs,
  playerId: string,
  role: 'b' | 'p'
): PlayerGameLogEntry[] {
  if (!playerId) return [];
  const lines = role === 'b' ? decoded.playerBat.get(playerId) : decoded.playerPit.get(playerId);
  if (!lines || lines.length === 0) return [];
  const entries: PlayerGameLogEntry[] = [];
  for (const line of lines as (BatterLine | PitcherLine)[]) {
    const game = decoded.gameById.get(line.gameId);
    if (!game) continue;
    entries.push(entryFromLine(role, game, line));
  }
  entries.sort((a, b) => {
    const d = String(b.game.date).localeCompare(String(a.game.date));
    if (d !== 0) return d;
    const t = String(b.game.time || '').localeCompare(String(a.game.time || ''));
    if (t !== 0) return t;
    return b.game.gameId - a.game.gameId;
  });
  return entries;
}

/** 팀 타격 합계 — 박스스코어 합계 행용. */
export function sumBatterLines(lines: BatterLine[]) {
  const total = { ab: 0, pa: 0, h: 0, hr: 0, rbi: 0, r: 0, bb: 0, so: 0, sb: 0, hbp: 0 };
  for (const l of lines) {
    total.ab += l.ab;
    total.pa += l.pa;
    total.h += l.h;
    total.hr += l.hr;
    total.rbi += l.rbi;
    total.r += l.r;
    total.bb += l.bb;
    total.so += l.so;
    total.sb += l.sb;
    total.hbp += l.hbp;
  }
  return total;
}

/** 팀 투구 합계 — 박스스코어 합계 행용. */
export function sumPitcherLines(lines: PitcherLine[]) {
  let outs = 0;
  let h = 0;
  let r = 0;
  let er = 0;
  let bb = 0;
  let so = 0;
  let np = 0;
  let hasNp = false;
  for (const l of lines) {
    outs += l.outs;
    h += l.h ?? 0;
    r += l.r ?? 0;
    er += l.er ?? 0;
    bb += l.bb ?? 0;
    so += l.so ?? 0;
    if (l.np != null) {
      np += l.np;
      hasNp = true;
    }
  }
  return { outs, ipText: formatIp(outs), h, r, er, bb, so, np: hasNp ? np : null };
}

/** 팀 타격 안타 합 — 라인스코어 R H E 의 H (데이터에 없는 경기는 0). */
export function teamHits(box: GameBoxscore, side: GameSide): number {
  return sumBatterLines(side === 'away' ? box.awayBat : box.homeBat).h;
}

/** 소표본 행 — 타자: 타석 1~2, 투수: 0아웃 초과 1이닝 미만. 참고용 라벨용. */
export function isSmallSampleBatter(line: BatterLine): boolean {
  return line.pa >= 1 && line.pa <= 2;
}
export function isSmallSamplePitcher(line: PitcherLine): boolean {
  return line.outs > 0 && line.outs < 3;
}

/** 게임로그에서 박스스코어 시트로 넘기는 최소 식별자. */
export type GameLogSelection = { season: string; gameId: number; playerId?: string; role?: 'b' | 'p' };

// ============================================================================
// 박스스코어 타자 표 「타율」 열 — 그 경기 종료 시점까지의 누적 타율 (2026-12-31)
//   · 새 네트워크 요청 0 · JSON 변경 0 — 이미 로드된 boxscores_{연도}.json 전체 경기를
//     시간순(date asc → time asc → game_id asc)으로 훑어 (리그, 선수)별 누적 (H, AB)를 구한다.
//   · 같은 날 두 경기(더블헤더 등)도 time → game_id 순으로 그 경기까지 차례로 누적.
//   · 같은 해 다른 리그(북원/영서) 기록은 섞지 않는다 — 그 경기가 열린 리그만.
//   · 경기 종료 시점까지 타수 0(또는 기록 없음)이면 맵에 넣지 않는다(표시 `—`).
// ============================================================================

/** 타율 표기 — `.531` · `1.000` · `.000` (선행 0 생략). 값이 없으면 `—`. */
export function formatSeasonAvg(avg: number | null | undefined): string {
  if (avg == null || !Number.isFinite(avg)) return '—';
  const fixed = avg.toFixed(3);
  return fixed.startsWith('0.') ? fixed.slice(1) : fixed;
}

/** 경기 시간순 비교 — date asc → time asc → game_id asc. */
function compareGamesChrono(a: GameSummary, b: GameSummary): number {
  const d = String(a.date || '').localeCompare(String(b.date || ''));
  if (d !== 0) return d;
  const t = String(a.time || '').localeCompare(String(b.time || ''));
  if (t !== 0) return t;
  return a.gameId - b.gameId;
}

// decoded(원본 파일 1개당 1개) 별 리그 → 경기ID → (player_id → 그 경기 후 누적 타율) 캐시
const leagueCumAvgCache = new WeakMap<DecodedGameLogs, Map<string, Map<number, Map<string, number>>>>();

/** 리그 1개의 경기별 「그 경기 종료 시점 누적 타율」 스냅샷 — decoded 당 1회 계산 후 캐시. */
function leagueCumulativeAvgByGame(decoded: DecodedGameLogs, league: string): Map<number, Map<string, number>> {
  let byLeague = leagueCumAvgCache.get(decoded);
  if (!byLeague) {
    byLeague = new Map();
    leagueCumAvgCache.set(decoded, byLeague);
  }
  const cached = byLeague.get(league);
  if (cached) return cached;

  const games = decoded.games.filter((g) => g.league === league).sort(compareGamesChrono);
  const cumH = new Map<string, number>();
  const cumAB = new Map<string, number>();
  const byGame = new Map<number, Map<string, number>>();
  for (const game of games) {
    const lines = decoded.batByGame.get(game.gameId) || [];
    const pids: string[] = [];
    for (const line of lines) {
      if (!line.pid) continue;
      cumH.set(line.pid, (cumH.get(line.pid) || 0) + line.h);
      cumAB.set(line.pid, (cumAB.get(line.pid) || 0) + line.ab);
      pids.push(line.pid);
    }
    const snapshot = new Map<string, number>();
    for (const pid of pids) {
      if (snapshot.has(pid)) continue;
      const ab = cumAB.get(pid) || 0;
      if (ab <= 0) continue;
      snapshot.set(pid, (cumH.get(pid) || 0) / ab);
    }
    byGame.set(game.gameId, snapshot);
  }
  byLeague.set(league, byGame);
  return byGame;
}

/**
 * 그 경기 종료 시점까지의 누적 타율 맵(player_id → 경기 후 누적 타율).
 * 대상 경기가 속한 리그의 경기만 시간순으로 누적해 대상 경기까지의 스냅샷을 돌려준다.
 * 경기를 찾지 못하면 빈 맵 · 타수 0 이거나 기록이 없으면 맵에 없다(표시 `—`).
 */
export function buildCumulativeAvgMap(file: GameBoxscoresFile, targetGameId: number): Map<string, number> {
  const decoded = decodeGameBoxscores(file);
  const target = decoded.gameById.get(targetGameId);
  if (!target) return new Map();
  return leagueCumulativeAvgByGame(decoded, target.league).get(targetGameId) || new Map();
}
