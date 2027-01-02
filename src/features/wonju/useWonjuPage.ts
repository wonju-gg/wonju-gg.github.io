import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import TIER_RULES from '../../../config/tier-rules.json';
import {
  MOCK_BATTERS,
  batterLeagueAvgOps,
  buildBatterBaselines,
  buildPitcherBaselines,
  pitcherLeagueAvgEra,
  compareWithTieBreakers,
  computeBatterStats,
  TIER_LIST,
  type TierGrade,
  computeBatterComposite,
  computeBatterTier,
  computePitcherComposite,
  computePitcherStats,
  computePitcherTier,
  computePkmnStatBars,
  matchesLeagueFilter,
  rankLeagueTop4Batters,
  rankLeagueTop4Pitchers,
  resolvePlayerId
} from './domain';
import { LEAGUE_FILTER_OPTIONS } from './constants';
import { getLatestSeason } from './season';
import { isKnownQueryKey, isValidSeasonValue, isValidSortKey, LOCAL_QUERY_KEYS, normalizePathname, VIEW_LOCAL_QUERY_KEYS } from './urlParams';
import { setAnalyticsView, trackPlayerView, trackSearch, trackTabView } from './analytics';
import { loadPopularPlayers, mergeFeaturedSearchChips, type PopularPlayer } from './popularPlayers';
import { useWonjuData } from './useWonjuData';
import { getMyTeams } from './myTeams';
import { SCHEDULE_SEASON } from './schedule';
import { isSeason2027Released } from './releaseGate';
import {
  buildRelatedSearchChips,
  clearAllRecentSearches,
  loadPinnedTeam,
  loadRecentSearches,
  loadRecentTeams,
  removeRecentSearchItem,
  savePinnedTeam,
  searchPlayers,
  saveRecentSearch,
  saveRecentTeam,
  type SearchChipItem
} from './searchSuggestions';

type AppView = 'leaderboard' | 'records' | 'goldglove' | 'team' | 'profile' | 'compare' | 'schedule';
const VALID_VIEWS = new Set<AppView>(['leaderboard', 'records', 'goldglove', 'team', 'profile', 'compare', 'schedule']);

/**
 * URL 의 `?view=` 값을 검증하고, 2027 시즌 경기일정 오픈 게이트(2027-03-02 00:00 KST) 전에는
 * `schedule` 직접 접근을 조용히 기본 홈(`leaderboard`)으로 폴백한다.
 * (깨진 화면·빈 화면 없이 랭킹 홈이 그대로 보인다)
 */
export function resolveInitialView(rawView: string | null, now: number | Date = Date.now()): AppView {
  const view = rawView && VALID_VIEWS.has(rawView as AppView) ? (rawView as AppView) : 'leaderboard';
  if (view === 'schedule' && !isSeason2027Released(now)) return 'leaderboard';
  return view;
}
type LeaderboardPos = 'BATTER' | 'PITCHER';
type TableModeId = 'basic' | 'full' | 'saber';
type ProfileTabId = 'summary' | 'scout' | 'records';

// 리그 필터 옵션은 항상 같으므로 모듈 상수로 두어 매 렌더 새 배열을 만들지 않는다 (React.memo 비교에도 유리).
const LEAGUE_OPTIONS = LEAGUE_FILTER_OPTIONS.filter((lg) => lg !== '전체 리그');

// 선수×기간×기록집합 단위로 스탯·종합점수·티어를 한 번만 계산해 공유한다.
// (baseRows · topHighlights · dashboardTop4 · 초반 폴백 카운트가 같은 선수를 반복 계산하지 않도록)
type PlayerBundle = { stats: any; score: number; scout2080: number; tier: TierGrade };

/** 선수 도감 첫 진입 시 홈 랭킹과 같은 최신 시즌을 기본 조회 기간으로 사용한다. */
function latestSeasonForPlayer(player: any): string {
  const seasons = player?.seasons || [];
  let latest = 0;
  for (const season of seasons) {
    const year = Number(season?.year);
    if (Number.isFinite(year) && year > latest) latest = year;
  }
  return latest > 0 ? String(latest) : 'ALL';
}

// ── URL 상태 동기화 (2026-12-26) ──────────────────────────────────────────────
//   새로고침(F5)해도 현재 화면(view)·필터·탭이 유지되도록 핵심 상태를 쿼리에 반영한다.
//   · leaderboard : season · league · pos · tier · detail · qual · sort · dir
//   · profile     : player · type · tab(요약/스타일/기록) · pperiod(조회 기간)
//   · compare     : a · b · cseason(비교 기간, 최신 시즌이 아닐 때만)
//   · team        : team · year
//   화면 안 로컬 상태(기록실 rtab·골든글러브 gleague 등)는 각 컴포넌트가 별도 키로
//   replaceState 하고, 여기서는 그 키들을 건드리지 않는다.
const PAGE_URL_KEYS = [
  'view',
  'player',
  'type',
  'a',
  'b',
  'team',
  'year',
  'season',
  'league',
  'pos',
  'tier',
  'mode',
  'detail',
  'qual',
  'sort',
  'dir',
  'tab',
  'pperiod',
  'cseason'
] as const;

type UrlState = {
  view: AppView;
  player: string | null;
  type: 'BATTER' | 'PITCHER' | null;
  a: string | null;
  b: string | null;
  /** 1:1 비교 화면의 투타 맞대결 모드 (?view=compare&mode=cross&a=타자&b=투수) */
  mode: 'cross' | null;
  team: string | null;
  year: string | null;
  season: string | null;
  league: string | null;
  pos: LeaderboardPos | null;
  tier: string | null;
  detail: TableModeId | null;
  qual: boolean | null;
  sort: string | null;
  dir: 'asc' | 'desc' | null;
  tab: ProfileTabId | null;
  pperiod: string | null;
  cseason: string | null;
};

type UrlSnapshot = {
  view: AppView;
  player: string;
  type: 'BATTER' | 'PITCHER';
  a: string;
  b: string;
  mode: '' | 'cross';
  team: string;
  year: string;
  season: string;
  league: string;
  pos: LeaderboardPos;
  tier: string;
  detail: TableModeId;
  qual: boolean;
  sort: string;
  dir: 'asc' | 'desc';
  tab: ProfileTabId;
  pperiod: string;
  cseason: string;
};

function isValidSeasonParam(value: string | null | undefined): value is string {
  return isValidSeasonValue(value);
}

export function defaultSortFor(pos: LeaderboardPos): { key: string; dir: 'asc' | 'desc' } {
  // 랭킹 홈 기본 정렬 (타자 타율 내림차순 · 투수 ERA 오름차순) — 2026-12-31 타자 기본을 타율로 변경
  return pos === 'PITCHER' ? { key: 'eraSafe', dir: 'asc' } : { key: 'avg', dir: 'desc' };
}

/** URL의 sort/dir 로 정렬 상태를 정한다 — ?sort= 가 있으면 URL 우선, 없으면 포지션 기본 정렬(타자 타율↓ · 투수 ERA↑).
 *  ?sort= 없이 ?dir= 만 있는 경우(기본 지표의 방향만 뒤집은 링크)도 기본 지표에 그 방향을 적용한다. */
export function sortStateFromUrl(url: Pick<UrlState, 'sort' | 'dir' | 'pos'>): { key: string; dir: 'asc' | 'desc' } {
  const pos = url.pos || 'BATTER';
  if (url.sort) return { key: url.sort, dir: url.dir || defaultDirForKey(url.sort, pos) };
  const def = defaultSortFor(pos);
  return { key: def.key, dir: url.dir || def.dir };
}

/** 값이 낮을수록 좋은 지표 — ?sort= 만 있고 ?dir= 이 없을 때도 올바른 방향으로 정렬한다. */
function isLowerBetterKey(key: string, pos: LeaderboardPos): boolean {
  if (
    key === 'era' ||
    key === 'eraSafe' ||
    key === 'whip' ||
    key === 'whipSafe' ||
    key === 'bb9' ||
    key === 'bb9Safe' ||
    key === 'name'
  ) {
    return true;
  }
  return (
    pos === 'PITCHER' &&
    [
      'l',
      'er',
      'r',
      'h',
      'hr',
      'bb',
      'hbp',
      'wp',
      'wpTotal',
      'wpPerBasis',
      'fip',
      'eraMinus',
      'pPerIp',
      'pPerBf',
      'oba',
      'baa',
      'pBabip',
      'babipAgainst',
      'unearnedRatio'
    ].includes(key)
  );
}

function defaultDirForKey(key: string, pos: LeaderboardPos): 'asc' | 'desc' {
  return isLowerBetterKey(key, pos) ? 'asc' : 'desc';
}

function readUrlState(): UrlState {
  const empty: UrlState = {
    view: 'leaderboard',
    player: null,
    type: null,
    a: null,
    b: null,
    mode: null,
    team: null,
    year: null,
    season: null,
    league: null,
    pos: null,
    tier: null,
    detail: null,
    qual: null,
    sort: null,
    dir: null,
    tab: null,
    pperiod: null,
    cseason: null
  };
  if (typeof window === 'undefined') return empty;
  const params = new URLSearchParams(window.location.search);
  const rawView = params.get('view');
  const view = resolveInitialView(rawView);
  const rawType = params.get('type');
  const type = rawType === 'PITCHER' || rawType === 'BATTER' ? rawType : null;
  const rawPos = params.get('pos');
  const pos = rawPos === 'PITCHER' || rawPos === 'BATTER' ? rawPos : null;
  const rawDetail = params.get('detail');
  const detail = rawDetail === 'basic' || rawDetail === 'full' || rawDetail === 'saber' ? rawDetail : null;
  const rawQual = params.get('qual');
  const qual = rawQual === '0' ? false : rawQual === '1' ? true : null;
  // 정렬 키는 현재 포지션(타자/투수)에서 실제로 쓰는 지표만 허용 — ?sort=INVALID 는 기본 정렬로 되돌린다
  const rawSort = params.get('sort');
  const sort = isValidSortKey(rawSort, pos || 'BATTER') ? rawSort : null;
  const rawDir = params.get('dir');
  const dir = rawDir === 'asc' || rawDir === 'desc' ? rawDir : null;
  const rawTab = params.get('tab');
  const tab = rawTab === 'summary' || rawTab === 'scout' || rawTab === 'records' ? rawTab : null;
  const rawPperiod = params.get('pperiod');
  const pperiod = isValidSeasonParam(rawPperiod) ? rawPperiod : null;
  const rawCseason = params.get('cseason');
  const cseason = isValidSeasonParam(rawCseason) ? rawCseason : null;
  const rawSeason = params.get('season');
  const season = isValidSeasonParam(rawSeason) ? rawSeason : null;
  return {
    view,
    player: params.get('player'),
    type,
    a: params.get('a'),
    b: params.get('b'),
    mode: params.get('mode') === 'cross' ? ('cross' as const) : null,
    team: params.get('team'),
    year: params.get('year'),
    season,
    league: params.get('league'),
    pos,
    tier: params.get('tier'),
    detail,
    qual,
    sort,
    dir,
    tab,
    pperiod,
    cseason
  };
}

/** 현재 URL 에서 이 모듈이 관리하는 키만 빼고, 스냅샷 값으로 다시 쓴 후 history 에 반영 */
function applyUrlSnapshot(snapshot: UrlSnapshot, latestSeason: string, mode: 'push' | 'replace') {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  for (const key of PAGE_URL_KEYS) params.delete(key);
  // 다른 탭으로 이동할 때 이전 탭 전용 파라미터(rtab·rmode·gleague 등)가 주소에 누적되지 않도록 정리한다.
  const allowedLocalKeys = VIEW_LOCAL_QUERY_KEYS[snapshot.view] || [];
  for (const key of LOCAL_QUERY_KEYS) {
    if (!allowedLocalKeys.includes(key)) params.delete(key);
  }

  if (snapshot.view !== 'leaderboard') params.set('view', snapshot.view);

  if (snapshot.view === 'leaderboard') {
    if (snapshot.season && snapshot.season !== latestSeason) params.set('season', snapshot.season);
    if (snapshot.league && snapshot.league !== '북원리그') params.set('league', snapshot.league);
    if (snapshot.pos === 'PITCHER') params.set('pos', 'PITCHER');
    if (snapshot.tier && snapshot.tier !== 'ALL') params.set('tier', snapshot.tier);
    if (snapshot.detail !== 'basic') params.set('detail', snapshot.detail);
    if (!snapshot.qual) params.set('qual', '0');
    const def = defaultSortFor(snapshot.pos);
    if (snapshot.sort && snapshot.sort !== def.key) params.set('sort', snapshot.sort);
    if (snapshot.dir && snapshot.dir !== def.dir) params.set('dir', snapshot.dir);
  }

  if (snapshot.view === 'profile') {
    if (snapshot.player) {
      params.set('player', snapshot.player);
      if (snapshot.type === 'PITCHER') params.set('type', 'PITCHER');
    }
    if (snapshot.tab && snapshot.tab !== 'summary') params.set('tab', snapshot.tab);
    if (snapshot.pperiod) params.set('pperiod', snapshot.pperiod);
  }

  if (snapshot.view === 'compare') {
    // 투타 맞대결 딥링크 — ?mode=cross&a=타자&b=투수 (공유 링크로 들어온 대상은 그대로 유지)
    if (snapshot.mode === 'cross') params.set('mode', 'cross');
    if (snapshot.a) params.set('a', snapshot.a);
    if (snapshot.b) params.set('b', snapshot.b);
    if (snapshot.cseason && snapshot.cseason !== latestSeason) params.set('cseason', snapshot.cseason);
  }

  if (snapshot.view === 'team') {
    if (snapshot.team) params.set('team', snapshot.team);
    if (snapshot.year) params.set('year', snapshot.year);
  }

  // 앱이 모르는 잘못된 파라미터(예: ?period=9999)는 남기지 않고 조용히 제거한다.
  for (const key of Array.from(params.keys())) {
    if (!isKnownQueryKey(key)) params.delete(key);
  }

  const qs = params.toString();
  // `//` pathname 은 상대 URL 이 프로토콜 상대 URL 로 해석돼 SecurityError — 선행 슬래시를 1개로 접는다.
  const pathname = normalizePathname(window.location.pathname);
  const url = qs ? `${pathname}?${qs}` : pathname;
  const current = `${window.location.pathname}${window.location.search}`;
  if (url === current) return;
  try {
    window.history[mode === 'push' ? 'pushState' : 'replaceState'](null, '', url);
  } catch {
    // URL 조작이 막힌 환경(예: 교차 출처 상대 경로)에서도 필터·탭 전환은 그대로 동작한다.
  }
}

export function useWonjuPage() {
  const {
    batters,
    pitchers,
    dataStatus,
    archiveLoaded,
    archiveLoading,
    availableYears,
    loadedYears,
    playersIndex,
    playersIndexLoaded,
    ensureArchiveLoaded,
    ensureYearsLoaded,
    ensurePlayerYearsLoaded,
    ensurePlayersIndexLoaded,
    ensureMlInsightsLoaded,
    lastUpdated,
    mlInsights,
    loadWarning
  } = useWonjuData();
  const batterById = useMemo(() => {
    const map = new Map<string, any>();
    for (const p of batters) map.set(p.id, p);
    return map;
  }, [batters]);
  const pitcherById = useMemo(() => {
    const map = new Map<string, any>();
    for (const p of pitchers) map.set(p.id, p);
    return map;
  }, [pitchers]);

  // 아직 로드되지 않은 연도의 선수는 players.json 디렉터리(경량)로 검색·선택만 가능하게 한다.
  // 선택하면 ensurePlayerYearsLoaded 가 해당 선수의 연도 파일만 받아온다.
  const directoryPlayers = useMemo(() => {
    if (!playersIndex) return [];
    const loadedKeys = new Set<string>();
    for (const p of batters) loadedKeys.add(`${p.id}|${p.type}`);
    for (const p of pitchers) loadedKeys.add(`${p.id}|${p.type}`);
    const out: any[] = [];
    for (const row of playersIndex.players || []) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const id = String(row[0] || '');
      const name = String(row[1] || '이름 미상');
      const type: 'BATTER' | 'PITCHER' = row[2] === 'P' ? 'PITCHER' : 'BATTER';
      const latestYear = row[3];
      const team = String(row[4] || '팀 정보 없음');
      const backNumber = row[5] ?? null;
      const teams = Array.isArray(row[6]) ? row[6] : undefined;
      if (!id || loadedKeys.has(`${id}|${type}`)) continue;
      out.push({
        id,
        name,
        backNumber,
        type,
        position: type === 'PITCHER' ? '투수' : '타자',
        batsThrows: '원주시 사회인야구 기록',
        seasons: [
          {
            year: String(latestYear),
            name,
            team,
            league: '',
            backNumber
          }
        ],
        _directory: true,
        _teams: teams
      });
    }
    return out;
  }, [playersIndex, batters, pitchers]);
  const allPlayers = useMemo(
    () => [...batters, ...pitchers, ...directoryPlayers],
    [batters, pitchers, directoryPlayers]
  );
  const directoryBatters = useMemo(
    () => directoryPlayers.filter((p) => p.type === 'BATTER'),
    [directoryPlayers]
  );
  const directoryPitchers = useMemo(
    () => directoryPlayers.filter((p) => p.type === 'PITCHER'),
    [directoryPlayers]
  );
  const allBatters = useMemo(() => [...batters, ...directoryBatters], [batters, directoryBatters]);
  const allPitchers = useMemo(() => [...pitchers, ...directoryPitchers], [pitchers, directoryPitchers]);
  const hasKnownPlayer = useCallback(
    (id: string | null) =>
      Boolean(id && (batterById.has(id) || pitcherById.has(id) || directoryPlayers.some((p) => p.id === id))),
    [batterById, pitcherById, directoryPlayers]
  );
  const resolveKnownPlayerType = useCallback(
    (id: string, preferredType?: 'BATTER' | 'PITCHER'): 'BATTER' | 'PITCHER' => {
      const hasBatter = batterById.has(id) || directoryPlayers.some((p) => p.id === id && p.type === 'BATTER');
      const hasPitcher = pitcherById.has(id) || directoryPlayers.some((p) => p.id === id && p.type === 'PITCHER');
      return preferredType === 'PITCHER' && hasPitcher
        ? 'PITCHER'
        : preferredType === 'BATTER' && hasBatter
        ? 'BATTER'
        : hasBatter
        ? 'BATTER'
        : 'PITCHER';
    },
    [batterById, pitcherById, directoryPlayers]
  );
  const findKnownPlayer = useCallback(
    (id: string, preferredType?: 'BATTER' | 'PITCHER'): any => {
      if (preferredType === 'PITCHER') {
        return pitcherById.get(id) || directoryPlayers.find((p) => p.id === id && p.type === 'PITCHER') || null;
      }
      if (preferredType === 'BATTER') {
        return batterById.get(id) || directoryPlayers.find((p) => p.id === id && p.type === 'BATTER') || null;
      }
      return batterById.get(id) || pitcherById.get(id) || directoryPlayers.find((p) => p.id === id) || null;
    },
    [batterById, pitcherById, directoryPlayers]
  );
  // 디렉터리의 선수 최신 정보(이름·최신팀) — 부분 로드된 다른 선수의 표시용
  const playerDirectoryById = useMemo(() => {
    const map = new Map<string, { name: string; type: 'BATTER' | 'PITCHER'; latestYear: number; team: string; backNumber: any }>();
    if (!playersIndex) return map;
    for (const row of playersIndex.players || []) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const id = String(row[0] || '');
      if (!id) continue;
      const entry = {
        name: String(row[1] || ''),
        type: (row[2] === 'P' ? 'PITCHER' : 'BATTER') as 'BATTER' | 'PITCHER',
        latestYear: Number(row[3]) || 0,
        team: String(row[4] || ''),
        backNumber: row[5] ?? null
      };
      const prev = map.get(id);
      if (!prev || (prev.type !== 'BATTER' && entry.type === 'BATTER')) map.set(id, entry);
    }
    return map;
  }, [playersIndex]);
  const getPlayerDirectoryInfo = useCallback(
    (id: string) => playerDirectoryById.get(id) || null,
    [playerDirectoryById]
  );
  // 연도 × 리그 계열별 기준선 (wRC+ 추정용). 타자 데이터가 바뀔 때만 1회 계산
  const baselines = useMemo(() => buildBatterBaselines(batters), [batters]);
  const pitcherBaselines = useMemo(() => buildPitcherBaselines(pitchers), [pitchers]);

  // 연도 목록은 매니페스트(또는 레거시 로드 데이터) 기준으로 모든 시즌을 먼저 보여준다
  const seasonOptions = useMemo(() => {
    const yearSet = new Set<string>();
    for (const y of availableYears) yearSet.add(String(y));
    for (const player of allPlayers) {
      for (const season of player.seasons || []) yearSet.add(String(season.year));
    }
    return ['ALL', ...Array.from(yearSet).sort((a, b) => Number(b) - Number(a))];
  }, [availableYears, allPlayers]);

  const seasonSpanLabel = useMemo(() => {
    const years = seasonOptions.filter((s) => s !== 'ALL').map(Number);
    if (years.length === 0) return '2008~2026';
    return `${Math.min(...years)}~${Math.max(...years)}`;
  }, [seasonOptions]);

  // 최신 시즌 — 데이터 매니페스트의 가장 최근 연도(현재 2026, 2027 개막 즉시 2027).
  // 랭킹 기본 시즌 · 1:1 비교 기본 시즌 · TOP 4 배지가 모두 이 값을 따른다.
  const latestSeason = useMemo(() => getLatestSeason(seasonOptions), [seasonOptions]);

  // 네비게이션, 뷰 모드, 모달
  const initialUrl = useRef(readUrlState());
  const urlHydratedRef = useRef({ player: false, compare: false });
  // 프로필 세부 탭은 선수가 바뀔 때만 '요약'으로 리셋한다(URL 로 들어온 첫 선수는 유지).
  const profileTabPlayerRef = useRef(initialUrl.current.player || '');
  const [rawActiveView, setActiveViewState] = useState<AppView>(initialUrl.current.view);
  // 2027 시즌 경기일정 오픈 게이트: 오픈 전에는 `schedule` 상태로 전환되어도 항상 기본 홈으로 보인다.
  const activeView: AppView = rawActiveView === 'schedule' && !isSeason2027Released() ? 'leaderboard' : rawActiveView;
  const [tableDetailMode, setTableDetailMode] = useState<TableModeId>(() => initialUrl.current.detail || 'basic');
  const [showGlossary, setShowGlossary] = useState(false);
  const [showTierGuide, setShowTierGuide] = useState(false);

  // 랭킹 필터 상태 (초기 랜딩은 최신 시즌으로 시작해 9.2MB 아카이브 즉시 다운로드를 피한다)
  // URL ?season=(또는 랭킹의 레거시 ?year=) 가 있으면 그 시즌, 없으면 항상 최신 시즌(latestSeason)을 따른다.
  // 2027 개막 후 1~2경기만 들어와도 초반 폴백 없이 즉시 2027 시즌이 기본 화면·순위·배지로 노출된다.
  const [periodChoice, setPeriodChoice] = useState(() => {
    const y = initialUrl.current.view === 'leaderboard' ? initialUrl.current.season || initialUrl.current.year : initialUrl.current.season;
    return isValidSeasonParam(y) ? y : '';
  });
  const period = periodChoice || latestSeason;
  const setPeriod = useCallback((p: string) => setPeriodChoice(p), []);
  const [positionTab, setPositionTab] = useState<LeaderboardPos>(() => initialUrl.current.pos || 'BATTER');
  const [leagueFilter, setLeagueFilter] = useState(() =>
    initialUrl.current.league && LEAGUE_OPTIONS.includes(initialUrl.current.league) ? initialUrl.current.league : '북원리그'
  );
  const [tierFilter, setTierFilter] = useState<'ALL' | TierGrade>(() => {
    const t = initialUrl.current.tier;
    return t && (TIER_LIST as readonly string[]).includes(t) ? (t as TierGrade) : 'ALL';
  });
  const [tableQuery, setTableQuery] = useState('');
  const [qualifiedOnly, setQualifiedOnly] = useState(() => initialUrl.current.qual ?? true);
  const [eraBasis, setEraBasis] = useState(7);

  // 한 렌더 패스 안에서 동일 (선수, 기간, 기록 집합)의 스탯·종합점수·티어를 재사용하는 캐시.
  // 데이터·기준선·자책 기준이 바뀌면 새 WeakMap 이 만들어져 자동으로 비워진다.
  const bundleCache = useMemo(
    () => new WeakMap<any, Map<string, PlayerBundle>>(),
    [batters, pitchers, baselines, pitcherBaselines, eraBasis]
  );
  const getPlayerBundle = useCallback(
    (player: any, type: 'BATTER' | 'PITCHER', recs: any[], periodKey: string): PlayerBundle => {
      // 같은 선수·기간에서 필터된 기록 집합이 같으면 키가 같도록 기록의 구성(연도·리그코드·리그명)으로 서명한다.
      let sig = '';
      for (const r of recs) sig += `${r.year ?? ''}:${r.leagueGroupCode ?? ''}:${r.league ?? ''}|`;
      const key = `${type}|${periodKey}|${recs.length}|${sig}`;
      let map = bundleCache.get(player);
      if (!map) {
        map = new Map();
        bundleCache.set(player, map);
      }
      const hit = map.get(key);
      if (hit) return hit;
      const isCareer = periodKey === 'ALL';
      const stats =
        type === 'BATTER' ? computeBatterStats(recs, baselines) : computePitcherStats(recs, eraBasis, pitcherBaselines);
      const composite =
        type === 'BATTER' ? computeBatterComposite(stats, isCareer) : computePitcherComposite(stats, isCareer, eraBasis);
      const tier =
        type === 'BATTER'
          ? computeBatterTier(stats, isCareer, composite.score)
          : computePitcherTier(stats, isCareer, eraBasis, composite.score);
      const bundle: PlayerBundle = { stats, score: composite.score, scout2080: composite.scout2080, tier };
      map.set(key, bundle);
      return bundle;
    },
    [bundleCache, baselines, pitcherBaselines, eraBasis]
  );

  const [sortConfig, setSortConfig] = useState(() => sortStateFromUrl(initialUrl.current));
  const [showTierInfo, setShowTierInfo] = useState(false);
  const [page, setPage] = useState(1);

  // 프로필 상태 (직접 선수를 고르기 전에는 비워 두고 도감 검색 허브를 띄운다)
  const [selectedPlayerId, setSelectedPlayerIdState] = useState(initialUrl.current.player || '');
  const [profileType, setProfileTypeState] = useState<'BATTER' | 'PITCHER'>(initialUrl.current.type || 'BATTER');
  // 기본값은 최신 시즌(예: 2026). 선수가 정해지면 해당 선수의 최신 보유 연도로 맞춘다.
  // URL pperiod(조회 기간)로 들어오면 그 값을 한 번만 적용해 새로고침(F5)에도 유지한다.
  const pendingInitialProfilePeriodRef = useRef<string | null>(initialUrl.current.pperiod || null);
  const [profilePeriod, setProfilePeriod] = useState<string>(() => initialUrl.current.pperiod || latestSeason);
  // 프로필 세부 탭(요약 · 타구·스카우팅 · 시즌 기록) — URL tab 으로 유지
  const [profileTab, setProfileTabState] = useState<ProfileTabId>(() => initialUrl.current.tab || 'summary');
  const setProfileTab = useCallback((tab: ProfileTabId) => setProfileTabState(tab), []);
  const [pinnedTeam, setPinnedTeamState] = useState<string | null>(() => loadPinnedTeam());
  const [recentTeams, setRecentTeams] = useState<string[]>(() => loadRecentTeams());
  // 「🔥 인기」 실시간 인기 선수 — Supabase 공개 집계 RPC(최근 14일 TOP 6 · sessionStorage 60초 캐시).
  // 성적 기반 고정 폴백 없음 — 실패·미설정·DEV·클릭 0건이면 [] 라서 칩 줄·검색 드롭다운 섹션은 통째로 숨겨진다.
  // 마운트 시 + 홈(랭킹)으로 돌아올 때마다 다시 읽는다(60초 캐시 안이면 RPC 추가 호출 0 · 지나면 새로 집계).
  const [popularPlayers, setPopularPlayers] = useState<PopularPlayer[]>([]);
  useEffect(() => {
    let alive = true;
    void loadPopularPlayers().then((list) => {
      if (alive) setPopularPlayers(list);
    });
    return () => {
      alive = false;
    };
  }, [activeView]);
  // 팀 전력 기본 선택: URL 팀 → 고정(★) 팀 → ★ 내 팀 첫 번째 팀(사용자가 따로 고르지 않았을 때)
  const [selectedTeam, setSelectedTeamState] = useState(
    initialUrl.current.team || loadPinnedTeam() || getMyTeams()[0]?.name || ''
  );
  const [teamYear, setTeamYearState] = useState(initialUrl.current.year || '');

  // 1:1 비교 상태 — 기본 비교 기간은 최신 시즌(latestSeason). 사용자가 드롭다운에서 고르기 전까지는
  // 데이터의 최신 시즌을 따라가므로 2027 개막 직후에도 바로 2027 시즌 기록으로 비교한다.
  // 투타 맞대결 딥링크(?view=compare&mode=cross&a=타자&b=투수)로 들어오면 그 대상으로 바로 연다.
  const initialCrossMode = initialUrl.current.view === 'compare' && initialUrl.current.mode === 'cross';
  const [compareType, setCompareType] = useState<'BATTER' | 'PITCHER'>('BATTER');
  const [comparePeriodChoice, setComparePeriodChoice] = useState<string | null>(initialUrl.current.cseason || null);
  const comparePeriod = comparePeriodChoice ?? latestSeason;
  const setComparePeriod = useCallback((p: string) => setComparePeriodChoice(p), []);
  const [comparePlayerA, setComparePlayerAState] = useState(initialCrossMode ? '' : initialUrl.current.a || '');
  const [comparePlayerB, setComparePlayerBState] = useState(initialCrossMode ? '' : initialUrl.current.b || '');
  // 1:1 비교 모드별 선택 기억 — 타자 비교 · 투수 비교 · 투타 맞대결을 오가도 이미 고른 선수가 초기화되지 않는다.
  const [compareCrossMode, setCompareCrossModeState] = useState(initialCrossMode);
  const [compareMatchBatterId, setCompareMatchBatterIdState] = useState(initialCrossMode ? initialUrl.current.a || '' : '');
  const [compareMatchPitcherId, setCompareMatchPitcherIdState] = useState(initialCrossMode ? initialUrl.current.b || '' : '');
  const compareModeMemoryRef = useRef<{
    BATTER: { a: string; b: string };
    PITCHER: { a: string; b: string };
    CROSS: { batter: string; pitcher: string };
  }>({
    BATTER: { a: '', b: '' },
    PITCHER: { a: '', b: '' },
    CROSS: { batter: '', pitcher: '' }
  });

  // 글로벌 검색 상태
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [recentSearches, setRecentSearches] = useState<SearchChipItem[]>(() => loadRecentSearches());
  const searchRef = useRef<HTMLDivElement>(null);

  const leagueOptions = LEAGUE_OPTIONS;

  // 뷰·연도·선수 단위 지연 로딩 오케스트레이션 (9.4MB 아카이브를 통째로 받지 않는다)
  useEffect(() => {
    if (dataStatus !== 'live') return;
    if (activeView === 'leaderboard') {
      if (period === 'ALL') {
        if (!archiveLoaded) void ensureArchiveLoaded();
      } else if (period) {
        void ensureYearsLoaded([Number(period)]);
      }
      return;
    }
    if (activeView === 'team') {
      // 팀 전력은 선택 연도만 온디맨드로 받는다 → TeamView 가 연도별 ensureYears 호출
      // 통산(ALL) 선택은 TeamView 가 ensureAllYears 호출 (여기서는 URL 에 통산 연도가 있을 때만)
      if (teamYear === 'ALL') {
        if (!archiveLoaded) void ensureArchiveLoaded();
      } else if (teamYear) {
        void ensureYearsLoaded([Number(teamYear)]);
      }
      return;
    }
    if (activeView === 'profile') {
      void ensurePlayersIndexLoaded();
      if (!selectedPlayerId) {
        // 도감 검색 허브: TOP5는 period 연도만 있으면 된다
        if (period === 'ALL') {
          if (!archiveLoaded) void ensureArchiveLoaded();
        } else if (period) {
          void ensureYearsLoaded([Number(period)]);
        }
      }
      return;
    }
    if (activeView === 'compare') {
      void ensurePlayersIndexLoaded();
      if (comparePeriod === 'ALL') {
        if (comparePlayerA) void ensurePlayerYearsLoaded(comparePlayerA);
        if (comparePlayerB) void ensurePlayerYearsLoaded(comparePlayerB);
      } else if (comparePeriod) {
        void ensureYearsLoaded([Number(comparePeriod)]);
        if (comparePlayerA) void ensurePlayerYearsLoaded(comparePlayerA);
        if (comparePlayerB) void ensurePlayerYearsLoaded(comparePlayerB);
      }
    }
    // records 뷰는 RecordsView 가 선택 연도·모드에 맞춰 ensureYearsLoaded / ensureArchiveLoaded 를 직접 호출
  }, [activeView, archiveLoaded, comparePeriod, comparePlayerA, comparePlayerB, dataStatus, ensureArchiveLoaded, ensurePlayerYearsLoaded, ensurePlayersIndexLoaded, ensureYearsLoaded, period, selectedPlayerId, teamYear]);

  // 프로필에 선택된 선수의 전체 시즌(최근+과거) 연도 파일을 로드
  const [playerResolveDone, setPlayerResolveDone] = useState(false);
  useEffect(() => {
    if (dataStatus !== 'live' || activeView !== 'profile' || !selectedPlayerId) {
      setPlayerResolveDone(false);
      return;
    }
    let alive = true;
    setPlayerResolveDone(false);
    void Promise.resolve(ensurePlayerYearsLoaded(selectedPlayerId)).finally(() => {
      if (alive) setPlayerResolveDone(true);
    });
    return () => {
      alive = false;
    };
  }, [activeView, dataStatus, ensurePlayerYearsLoaded, selectedPlayerId]);

  // URL 로 들어온 시즌 값(?season=·year·cseason·pperiod)이 데이터셋에 없으면(예: 9999)
  // 기본값으로 조용히 되돌린다 → URL 스냅샷 효과가 replaceState 로 주소도 정리한다.
  useEffect(() => {
    if (dataStatus !== 'live' || seasonOptions.length <= 1) return;
    const valid = (y: string) => y === 'ALL' || seasonOptions.includes(y);
    if (periodChoice && !valid(periodChoice)) setPeriodChoice('');
    if (comparePeriodChoice && !valid(comparePeriodChoice)) setComparePeriodChoice(null);
    if (teamYear && !valid(teamYear)) setTeamYearState('');
    if (!selectedPlayerId && profilePeriod && !valid(profilePeriod)) setProfilePeriod(latestSeason);
  }, [dataStatus, seasonOptions, periodChoice, comparePeriodChoice, teamYear, selectedPlayerId, profilePeriod, latestSeason]);

  useEffect(() => {
    if (dataStatus !== 'live' || allPlayers.length === 0) return;

    const urlPlayer = initialUrl.current.player ? resolvePlayerId(initialUrl.current.player) : null;
    const urlA = initialUrl.current.a ? resolvePlayerId(initialUrl.current.a) : null;
    const urlB = initialUrl.current.b ? resolvePlayerId(initialUrl.current.b) : null;
    // 로드된 선수 + players.json 디렉터리(미로드 연도 선수) 모두 해석 가능
    const hasPlayer = (id: string | null) => hasKnownPlayer(id);
    const playerMetaHydrated = archiveLoaded || playersIndexLoaded;

    if (!urlHydratedRef.current.player) {
      if (hasPlayer(urlPlayer)) {
        setSelectedPlayerIdState(urlPlayer as string);
        profileTabPlayerRef.current = urlPlayer as string;
        urlHydratedRef.current.player = true;
      } else if (playerMetaHydrated) {
        // 이미 사용자가 선택한 선수가 있으면 ''로 덮어쓰지 않는다 (홈에서 선수 클릭 직후 아카이브가 도착해도 도감 상세 유지)
        if (!selectedPlayerId) setSelectedPlayerIdState('');
        urlHydratedRef.current.player = true;
      }
    }

    if (!urlHydratedRef.current.compare) {
      const readyA = !urlA || hasPlayer(urlA);
      const readyB = !urlB || hasPlayer(urlB);
      if ((readyA && readyB) || playerMetaHydrated) {
        const resolvedA = hasPlayer(urlA) ? (urlA as string) : '';
        const resolvedB = hasPlayer(urlB) ? (urlB as string) : '';
        if (initialUrl.current.mode === 'cross') {
          // 투타 맞대결 딥링크 — a=타자, b=투수. 사용자가 이미 직접 바꾼 값이 있으면 덮어쓰지 않는다.
          const rawA = initialUrl.current.a || '';
          const rawB = initialUrl.current.b || '';
          setCompareMatchBatterIdState((cur) => (cur === rawA ? resolvedA : cur));
          setCompareMatchPitcherIdState((cur) => (cur === rawB ? resolvedB : cur));
        } else {
          const playerAObj = resolvedA ? findKnownPlayer(resolvedA) : null;
          setCompareType(playerAObj?.type || (batters.length > 0 ? 'BATTER' : 'PITCHER'));
          setComparePlayerAState(resolvedA);
          setComparePlayerBState(resolvedB);
        }
        urlHydratedRef.current.compare = true;
      }
    }
  }, [allPlayers.length, archiveLoaded, batterById, batters.length, dataStatus, findKnownPlayer, hasKnownPlayer, pitcherById, playersIndexLoaded, selectedPlayerId]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setPage(1);
  }, [positionTab, period, leagueFilter, tierFilter, tableQuery, qualifiedOnly, sortConfig]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeView]);

  // ── URL 스냅샷: 현재 상태를 ref 에 담아 두고, 상태가 바뀔 때마다 replaceState 로 URL 에 반영 ──
  const latestSeasonRef = useRef(latestSeason);
  latestSeasonRef.current = latestSeason;
  const urlSnapshotRef = useRef<UrlSnapshot | null>(null);
  const currentUrlSnapshot: UrlSnapshot = {
    view: activeView,
    player: activeView === 'profile' ? selectedPlayerId : '',
    type: profileType,
    mode: activeView === 'compare' && compareCrossMode ? 'cross' : '',
    a:
      activeView === 'compare'
        ? compareCrossMode
          ? compareMatchBatterId
          : comparePlayerA
        : '',
    b:
      activeView === 'compare'
        ? compareCrossMode
          ? compareMatchPitcherId
          : comparePlayerB
        : '',
    team: selectedTeam || '',
    year: teamYear || '',
    season: period,
    league: leagueFilter,
    pos: positionTab,
    tier: tierFilter,
    detail: tableDetailMode,
    qual: qualifiedOnly,
    sort: sortConfig.key,
    dir: sortConfig.dir === 'asc' ? 'asc' : 'desc',
    tab: profileTab,
    pperiod: profilePeriod,
    cseason: activeView === 'compare' && comparePeriodChoice ? comparePeriodChoice : ''
  };
  urlSnapshotRef.current = currentUrlSnapshot;

  const pushUrl = useCallback((overrides: Partial<UrlSnapshot>, mode: 'push' | 'replace' = 'push') => {
    const base = urlSnapshotRef.current;
    if (!base) return;
    const next = { ...base, ...overrides };
    urlSnapshotRef.current = next;
    applyUrlSnapshot(next, latestSeasonRef.current, mode);
  }, []);

  useEffect(() => {
    applyUrlSnapshot(currentUrlSnapshot, latestSeason, 'replace');
    // currentUrlSnapshot 은 매 렌더 새 객체 — 아래 원시 상태값들이 바뀔 때만 동기화한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeView,
    selectedPlayerId,
    profileType,
    comparePlayerA,
    comparePlayerB,
    compareCrossMode,
    compareMatchBatterId,
    compareMatchPitcherId,
    comparePeriodChoice,
    selectedTeam,
    teamYear,
    period,
    leagueFilter,
    positionTab,
    tierFilter,
    tableDetailMode,
    qualifiedOnly,
    sortConfig.key,
    sortConfig.dir,
    profileTab,
    profilePeriod,
    latestSeason
  ]);

  useEffect(() => {
    const onPopState = () => {
      const next = readUrlState();
      urlHydratedRef.current.player = true;
      urlHydratedRef.current.compare = true;
      setActiveViewState(next.view);
      setSelectedPlayerIdState(next.player ? resolvePlayerId(next.player) : '');
      setProfileTypeState(next.type || 'BATTER');
      const nextCross = next.mode === 'cross';
      setCompareCrossModeState(nextCross);
      setCompareMatchBatterIdState(nextCross ? next.a || '' : '');
      setCompareMatchPitcherIdState(nextCross ? next.b || '' : '');
      setComparePlayerAState(nextCross ? '' : next.a || '');
      setComparePlayerBState(nextCross ? '' : next.b || '');
      if (!nextCross && next.a) {
        const pA = findKnownPlayer(resolvePlayerId(next.a));
        if (pA?.type) setCompareType(pA.type);
      }
      setSelectedTeamState(next.team || '');
      setTeamYearState(next.year || '');
      setPeriodChoice(next.season || (next.view === 'leaderboard' && next.year ? next.year : ''));
      setLeagueFilter(next.league && LEAGUE_OPTIONS.includes(next.league) ? next.league : '북원리그');
      setPositionTab(next.pos || 'BATTER');
      setTierFilter(next.tier && (TIER_LIST as readonly string[]).includes(next.tier) ? (next.tier as TierGrade) : 'ALL');
      setTableDetailMode(next.detail || 'basic');
      setQualifiedOnly(next.qual ?? true);
      setSortConfig(sortStateFromUrl(next));
      setProfileTabState(next.tab || 'summary');
      setComparePeriodChoice(next.cseason || null);
      if (next.pperiod) setProfilePeriod(next.pperiod);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [findKnownPlayer]);

  const setActiveView = (nextView: AppView) => {
    // 2027 시즌 경기일정 오픈 전에는 일정 화면 요청을 무시하고 기본 홈을 유지한다.
    if (nextView === 'schedule' && !isSeason2027Released()) {
      setActiveViewState('leaderboard');
      pushUrl({ view: 'leaderboard' });
      return;
    }
    setActiveViewState(nextView);
    if (nextView === 'profile') {
      setSelectedPlayerIdState('');
      pushUrl({ view: 'profile', player: '', tab: 'summary' });
      return;
    }
    if (nextView === 'compare') {
      // 비교 기간 기본값을 지금 보고 있던 시즌(통산 포함)과 맞춘다 — 랭킹에서 2025를 보다가 비교로 넘어오면 2025 기준.
      const nextPeriod = period === 'ALL' ? 'ALL' : period && period !== latestSeason ? period : null;
      setComparePeriodChoice(nextPeriod);
      setComparePlayerAState('');
      setComparePlayerBState('');
      setCompareCrossModeState(false);
      setCompareMatchBatterIdState('');
      setCompareMatchPitcherIdState('');
      pushUrl({ view: 'compare', mode: '', a: '', b: '', cseason: nextPeriod || '' });
      return;
    }
    pushUrl({ view: nextView });
  };

  // 경기일정(A안) — 홈 카드·헤더의 '일정' 버튼에서 호출 (LeaderboardView 는 memo 라 안정 콜백 유지)
  // 2027-03-02 00:00 KST 오픈 전에는 진입 자체를 막는다(기본 홈 유지).
  const openScheduleView = useCallback(() => {
    if (!isSeason2027Released()) return;
    setActiveViewState('schedule');
    pushUrl({ view: 'schedule' });
  }, [pushUrl]);

  const setProfileType = (nextType: 'BATTER' | 'PITCHER') => {
    setProfileTypeState(nextType);
    const nextPlayer = findKnownPlayer(selectedPlayerId, nextType);
    pendingInitialProfilePeriodRef.current = null;
    setProfilePeriod(latestSeasonForPlayer(nextPlayer));
    if (activeView === 'profile' && selectedPlayerId) {
      pushUrl(
        { view: 'profile', player: selectedPlayerId, type: nextType, pperiod: latestSeasonForPlayer(nextPlayer) },
        'replace'
      );
    }
  };

  const setSelectedPlayerId = (id: string, preferredType?: 'BATTER' | 'PITCHER') => {
    // 사용자가 직접 선수를 선택하면 초기 URL 하이드레이션이 나중에 선택을 지우지 않도록 표시한다
    urlHydratedRef.current.player = true;
    pendingInitialProfilePeriodRef.current = null;
    if (!id) {
      setSelectedPlayerIdState('');
      if (activeView === 'profile') {
        pushUrl({ view: 'profile', player: '', tab: 'summary' }, 'push');
      }
      return;
    }
    const nextType = resolveKnownPlayerType(id, preferredType);
    const nextPlayer = findKnownPlayer(id, nextType);
    setSelectedPlayerIdState(id);
    setProfileTypeState(nextType);
    const nextPeriod = latestSeasonForPlayer(nextPlayer);
    setProfilePeriod(nextPeriod);
    if (activeView === 'profile') {
      pushUrl({ view: 'profile', player: id, type: nextType, pperiod: nextPeriod, tab: 'summary' }, 'push');
    }
  };

  const setComparePlayerA = (id: string) => {
    if (id && id === comparePlayerB) return; // 서로 다른 선수만 비교할 수 있다 (같은 선수 선택 무시)
    setComparePlayerAState(id);
    if (activeView === 'compare') {
      pushUrl({ view: 'compare', a: id, b: comparePlayerB }, 'replace');
    }
  };

  const setComparePlayerB = (id: string) => {
    if (id && id === comparePlayerA) return; // 서로 다른 선수만 비교할 수 있다
    setComparePlayerBState(id);
    if (activeView === 'compare') {
      pushUrl({ view: 'compare', a: comparePlayerA, b: id }, 'replace');
    }
  };

  const swapComparePlayers = (currentA?: string, currentB?: string) => {
    const aId = currentA ?? comparePlayerA;
    const bId = currentB ?? comparePlayerB;
    setComparePlayerAState(bId);
    setComparePlayerBState(aId);
    if (activeView === 'compare') {
      pushUrl({ view: 'compare', a: bId, b: aId }, 'replace');
    }
  };

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const deferredTableQuery = useDeferredValue(tableQuery);

  // ml_insights.json(약 196KB gz)은 홈 초기 로드에서 받지 않고 1:1 비교·검색·프로필 '타구·스카우팅' 탭에서만 지연 로드한다.
  // 검색 시에는 선수 디렉터리(players.json)도 함께 로드해 과거 시즌만 뛴 선수까지 찾을 수 있게 한다.
  useEffect(() => {
    if (dataStatus !== 'live') return;
    const searching = searchOpen && deferredSearchQuery.trim().length > 0;
    const needsMlInsights =
      activeView === 'compare' ||
      searching ||
      (activeView === 'profile' && profileTab === 'scout');
    if (needsMlInsights) {
      void ensureMlInsightsLoaded();
    }
    if (searching) {
      void ensurePlayersIndexLoaded();
    }
  }, [activeView, dataStatus, deferredSearchQuery, ensureMlInsightsLoaded, ensurePlayersIndexLoaded, profileTab, searchOpen]);

  const setSelectedTeam = (team: string) => {
    setSelectedTeamState(team);
    if (team) setRecentTeams(saveRecentTeam(team));
    if (activeView === 'team') {
      pushUrl({ view: 'team', team, year: teamYear || '' }, 'replace');
    }
  };

  const setTeamYear = (year: string) => {
    setTeamYearState(year);
    if (activeView === 'team') {
      pushUrl({ view: 'team', team: selectedTeam || '', year }, 'replace');
    }
  };

  const openTeamView = (team: string, year?: string) => {
    setSelectedTeamState(team);
    if (team) setRecentTeams(saveRecentTeam(team));
    if (year) setTeamYearState(year);
    setActiveViewState('team');
    setSearchOpen(false);
    pushUrl({ view: 'team', team, year: year || teamYear || '' }, 'push');
  };

  const togglePinTeam = (team: string) => {
    const next = pinnedTeam === team ? savePinnedTeam(null) : savePinnedTeam(team);
    setPinnedTeamState(next);
  };

  const handlePositionTabChange = useCallback((nextPos: 'BATTER' | 'PITCHER') => {
    setPositionTab(nextPos);
    setTierFilter('ALL');
    setSortConfig(defaultSortFor(nextPos));
  }, []);

  // 1:1 비교 모드 전환 — 지금 모드에서 고른 선수를 기억해 두고, 새 모드에 기억된 선수를 되살린다.
  // 타자 비교 ↔ 투수 비교 ↔ 투타 맞대결 — 같은 포지션 선수는 그대로 이어서 비교한다.
  const handleCompareTypeChange = (next: 'BATTER' | 'PITCHER' | 'CROSS') => {
    const mem = compareModeMemoryRef.current;
    const curMode: 'BATTER' | 'PITCHER' | 'CROSS' = compareCrossMode ? 'CROSS' : compareType;
    if (curMode === 'CROSS') {
      mem.CROSS = { batter: compareMatchBatterId, pitcher: compareMatchPitcherId };
    } else {
      mem[curMode] = { a: comparePlayerA, b: comparePlayerB };
    }
    if (next === 'CROSS') {
      // 투타 맞대결 — 임의 기본 선수는 고르지 않는다. 지금 직접 고른 같은 포지션 선수가 있으면 그대로 이어 쓴다.
      const carryBatter = curMode === 'BATTER' ? comparePlayerA : '';
      const carryPitcher = curMode === 'PITCHER' ? comparePlayerA : '';
      const nextBatter = carryBatter || mem.CROSS.batter || mem.BATTER.a || mem.BATTER.b || '';
      const nextPitcher = carryPitcher || mem.CROSS.pitcher || mem.PITCHER.a || mem.PITCHER.b || '';
      setCompareCrossModeState(true);
      setCompareMatchBatterIdState(nextBatter);
      setCompareMatchPitcherIdState(nextPitcher);
      if (activeView === 'compare') {
        pushUrl({ view: 'compare', mode: 'cross', a: nextBatter, b: nextPitcher }, 'replace');
      }
      return;
    }
    // 타자 비교 · 투수 비교로 갈 때: 맞대결에서 고른 같은 포지션 선수를 그대로 가져온다.
    let picks = mem[next];
    if (curMode === 'CROSS') {
      const carried = next === 'BATTER' ? compareMatchBatterId : compareMatchPitcherId;
      if (carried) {
        const other = picks.b && picks.b !== carried ? picks.b : picks.a && picks.a !== carried ? picks.a : '';
        picks = { a: carried, b: other };
        mem[next] = picks;
      }
    }
    setCompareCrossModeState(false);
    setCompareType(next);
    setComparePlayerAState(picks.a);
    setComparePlayerBState(picks.b);
    if (activeView === 'compare') {
      pushUrl({ view: 'compare', mode: '', a: picks.a, b: picks.b }, 'replace');
    }
  };

  const openPlayerProfile = useCallback(
    (playerId: string, preferredType?: 'BATTER' | 'PITCHER') => {
      // 직접 진입한 선수 선택을 초기 URL 하이드레이션(아카이브 도착 시)이 덮어쓰지 않도록 표시
      urlHydratedRef.current.player = true;
      pendingInitialProfilePeriodRef.current = null;
      const nextType = resolveKnownPlayerType(playerId, preferredType);
      const targetObj = findKnownPlayer(playerId, nextType);
      if (targetObj) {
        setRecentSearches(
          saveRecentSearch({
            id: targetObj.id,
            name: targetObj.name,
            type: nextType,
            team: targetObj.seasons?.[0]?.team || ''
          })
        );
      }
      setSelectedPlayerIdState(playerId);
      setProfileTypeState(nextType);
      const nextPeriod = latestSeasonForPlayer(targetObj);
      setProfilePeriod(nextPeriod);
      setActiveViewState('profile');
      pushUrl({ view: 'profile', player: playerId, type: nextType, pperiod: nextPeriod, tab: 'summary' }, 'push');
      setSearchOpen(false);
      setSearchQuery('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [resolveKnownPlayerType, findKnownPlayer, pushUrl]
  );

  const removeRecentSearch = (id: string, type: 'BATTER' | 'PITCHER') => {
    setRecentSearches(removeRecentSearchItem(id, type));
  };

  const clearRecentSearches = () => {
    setRecentSearches(clearAllRecentSearches());
  };

  const openCompareWithPlayer = (player: any) => {
    const pool = player.type === 'BATTER' ? batters : pitchers;
    setCompareType(player.type);
    setCompareCrossModeState(false);
    setCompareMatchBatterIdState('');
    setCompareMatchPitcherIdState('');
    setComparePlayerAState(player.id);
    const opponent = pool.find((p) => p.id !== player.id) || null;
    setComparePlayerBState(opponent ? opponent.id : '');
    setComparePeriodChoice(null);
    setActiveViewState('compare');
    pushUrl({ view: 'compare', mode: '', a: player.id, b: opponent ? opponent.id : '', cseason: '' }, 'push');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };


  // 글로벌 검색 결과 — 선수명·ID 는 전체 기간, 팀명은 최신 시즌 소속팀만 매칭한다.
  // (과거 소속팀 히스토리·_teams 로 타 팀 선수가 섞이지 않게 하고, 최신 시즌 이중등록 선수는 양쪽 팀 모두 매칭)
  const searchResults = useMemo(
    () => searchPlayers(allPlayers, deferredSearchQuery),
    [allPlayers, deferredSearchQuery]
  );

  // 3단계: 새 시즌 개막 초반 폴백은 제거(2027 즉시 노출 정책) —
  // 새 시즌 데이터가 1경기라도 들어오면 규정 충족자가 적어도 폴백/배너 없이 해당 시즌을 그대로 보여준다.

  // 티어 필터 적용 전 기본 목록 (티어 분포 계산용)
  const baseRows = useMemo(() => {
    if (activeView !== 'leaderboard') return [];
    const source = positionTab === 'BATTER' ? batters : pitchers;
    const isCareer = period === 'ALL';
    const q = deferredTableQuery.trim().toLowerCase();

    return source
      .map((player) => {
        let targetRecords = isCareer
          ? player.seasons
          : player.seasons.filter((s: any) => s.year === period);

        if (leagueFilter !== '전체 리그') {
          targetRecords = targetRecords.filter((s: any) => matchesLeagueFilter(s, leagueFilter));
        }
        if (targetRecords.length === 0) return null;

        if (q) {
          const hit =
            player.name.toLowerCase().includes(q) ||
            player.id.toLowerCase().includes(q) ||
            targetRecords.some((r: any) => r.team.toLowerCase().includes(q));
          if (!hit) return null;
        }

        const latestRecord = targetRecords[0];
        const bundle = getPlayerBundle(player, positionTab, targetRecords, isCareer ? 'ALL' : period);

        return {
          player,
          team: latestRecord.team,
          league: latestRecord.league,
          leagueGroupCode: latestRecord.leagueGroupCode,
          era_eligible:
            player.type === 'PITCHER' &&
            targetRecords.some((record: any) => record.era_eligible === true),
          stats: bundle.stats,
          tier: bundle.tier,
          tierScore: bundle.score,
          scout2080: bundle.scout2080
        };
      })
      .filter(Boolean)
      .filter((row: any) => {
        if (!qualifiedOnly) {
          // 규정 미충족 선수까지 볼 때는 최소 1타석 / 1아웃 이상만 노출 (EB 신뢰도 보정은 점수 산정에서 이미 적용)
          return positionTab === 'BATTER' ? (row.stats.pa || 0) >= 1 : (row.stats.outs || 0) >= 1;
        }
        return row.tier !== 'UNRANKED';
      });
  }, [activeView, batters, pitchers, getPlayerBundle, positionTab, period, leagueFilter, deferredTableQuery, qualifiedOnly]);

  // 티어 분포 통계
  const tierDistribution = useMemo(() => {
    const counts: Record<string, number> = Object.fromEntries(TIER_LIST.map((t) => [t, 0]));
    for (const row of baseRows as any[]) {
      if (row.tier in counts) counts[row.tier] += 1;
    }
    const total = Math.max(
      1,
      TIER_LIST.reduce((sum, t) => sum + (counts[t] || 0), 0)
    );
    return { counts, total };
  }, [baseRows]);

  // 최종 정렬된 랭킹 행
  const leaderboardRows = useMemo(() => {
    const filtered = baseRows.filter((row: any) => (tierFilter === 'ALL' ? true : row.tier === tierFilter));
    filtered.sort((a: any, b: any) => compareWithTieBreakers(a, b, sortConfig.key, sortConfig.dir));
    return filtered;
  }, [baseRows, tierFilter, sortConfig]);

  // 페이지네이션
  // 표는 페이지당 10명 — 내부 68vh 스크롤을 없앤 뒤 "총 N명 · 1–10명 표시" 안내와 실제 렌더 행 수를 일치시키고,
  // 모바일 한 화면 흐름(스크롤 높이)을 줄인다.
  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(leaderboardRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(
    () => leaderboardRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [leaderboardRows, safePage, pageSize]
  );

  // 상단 스포트라이트 (최고의 타자 / 최고의 투수)
  const topHighlights = useMemo(() => {
    const emptyHighlights = { topBatters: [], topPitchers: [] };
    // 도감 검색 허브(선수 미선택)는 TOP 5를 계속 쓰지만, 실제 프로필·다른 뷰에서는
    // 아카이브 도착 시 3,310명 전수 스캔을 반복하지 않는다.
    const needsTopHighlights = activeView === 'leaderboard' || (activeView === 'profile' && !selectedPlayerId);
    if (!needsTopHighlights) return emptyHighlights;
    const isCareer = period === 'ALL';
    const periodKey = isCareer ? 'ALL' : period;
    const topBatters = batters
      .map((p) => {
        const recs = isCareer ? p.seasons : p.seasons.filter((s: any) => s.year === period);
        if (recs.length === 0) return null;
        const bundle = getPlayerBundle(p, 'BATTER', recs, periodKey);
        return {
          player: p,
          stats: bundle.stats,
          tier: bundle.tier,
          team: recs[0].team,
          league: recs[0].league,
          leagueGroupCode: recs[0].leagueGroupCode
        };
      })
      .filter((x: any) => x && x.tier !== 'UNRANKED')
      .sort((a: any, b: any) => b.stats.ops - a.stats.ops);

    const topPitchers = pitchers
      .map((p) => {
        const recs = isCareer ? p.seasons : p.seasons.filter((s: any) => s.year === period);
        if (recs.length === 0) return null;
        const bundle = getPlayerBundle(p, 'PITCHER', recs, periodKey);
        return {
          player: p,
          stats: bundle.stats,
          tier: bundle.tier,
          team: recs[0].team,
          league: recs[0].league,
          leagueGroupCode: recs[0].leagueGroupCode,
          era_eligible: recs.some((record: any) => record.era_eligible === true)
        };
      })
      .filter((x: any) => x && x.tier !== 'UNRANKED')
      .sort((a: any, b: any) => a.stats.era - b.stats.era);

    return {
      topBatters: topBatters.slice(0, 5),
      topPitchers: topPitchers.slice(0, 5)
    };
  }, [activeView, selectedPlayerId, batters, pitchers, getPlayerBundle, period]);

  // 대시보드 TOP 4 (북원/영서 리그 분리 · 규정 충족자 중 리그 내 Z-score + 소표본 보정 100점 순)
  // 2026-12-26: 하단 필터에서 고른 시즌(2008~2026)과 상단 TOP 4 제목·데이터를 동기화한다.
  // 통산(ALL)을 고르면 TOP 4는 최신 시즌(latestSeason) 기준으로 유지하고, 화면에서 그 사실을 명시한다.
  const dashboardTop4 = useMemo(() => {
    const isCareerSelection = period === 'ALL';
    const targetYear = isCareerSelection ? latestSeason : period || latestSeason;
    if (activeView !== 'leaderboard') {
      return {
        season: targetYear,
        isCareerSelection,
        batters: { 북원: [], 영서: [] },
        pitchers: { 북원: [], 영서: [] }
      };
    }

    const buildBatters = (fam: '북원' | '영서') => {
      const qualified = batters
        .map((p) => {
          const recs = p.seasons.filter((s: any) => String(s.year) === targetYear && matchesLeagueFilter(s, `${fam}리그`));
          if (recs.length === 0) return null;
          const bundle = getPlayerBundle(p, 'BATTER', recs, targetYear);
          if (bundle.tier === 'UNRANKED') return null;
          return {
            player: p,
            stats: bundle.stats,
            tier: bundle.tier,
            tierScore: bundle.score,
            scout2080: bundle.scout2080,
            team: recs[0].team,
            league: recs[0].league,
            leagueGroupCode: recs[0].leagueGroupCode
          };
        })
        .filter(Boolean) as any[];
      return rankLeagueTop4Batters(qualified);
    };

    const buildPitchers = (fam: '북원' | '영서') => {
      const qualified = pitchers
        .map((p) => {
          const recs = p.seasons.filter((s: any) => String(s.year) === targetYear && matchesLeagueFilter(s, `${fam}리그`));
          if (recs.length === 0) return null;
          const bundle = getPlayerBundle(p, 'PITCHER', recs, targetYear);
          if (bundle.tier === 'UNRANKED') return null;
          return {
            player: p,
            stats: bundle.stats,
            tier: bundle.tier,
            tierScore: bundle.score,
            scout2080: bundle.scout2080,
            team: recs[0].team,
            league: recs[0].league,
            leagueGroupCode: recs[0].leagueGroupCode
          };
        })
        .filter(Boolean) as any[];
      return rankLeagueTop4Pitchers(qualified, eraBasis);
    };

    return {
      season: targetYear,
      isCareerSelection,
      batters: {
        북원: buildBatters('북원'),
        영서: buildBatters('영서')
      },
      pitchers: {
        북원: buildPitchers('북원'),
        영서: buildPitchers('영서')
      }
    };
  }, [activeView, batters, pitchers, getPlayerBundle, latestSeason, period, eraBasis]);

  const handleSort = useCallback((key: string) => {
    setSortConfig((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' };
      }
      return { key, dir: defaultDirForKey(key, positionTab) };
    });
  }, [positionTab]);

  // ==========================================================================
  // 선수 상세 프로필 데이터
  // ==========================================================================
  const selectedPlayer = useMemo(() => {
    if (!selectedPlayerId) return null;
    const batterMatch = batterById.get(selectedPlayerId);
    const pitcherMatch = pitcherById.get(selectedPlayerId);
    if (profileType === 'PITCHER') {
      return pitcherMatch || batterMatch || null;
    }
    return batterMatch || pitcherMatch || null;
  }, [batterById, pitcherById, profileType, selectedPlayerId]);

  /** 라이벌 원탭 비교 — 내 ID(a) vs 라이벌 ID(b) 로 1:1 비교 화면을 바로 연다 */
  const openCompareWithRival = useCallback(
    (rivalId: string) => {
      if (!selectedPlayer || !rivalId) return;
      const player = selectedPlayer;
      const latestYear = latestSeasonForPlayer(player);
      setCompareType(player.type === 'PITCHER' ? 'PITCHER' : 'BATTER');
      setCompareCrossModeState(false);
      setCompareMatchBatterIdState('');
      setCompareMatchPitcherIdState('');
      setComparePlayerAState(player.id);
      setComparePlayerBState(rivalId);
      // 선수의 최신 시즌이 사이트 최신 시즌과 다르면 그 시즌으로 비교한다.
      const cseason = latestYear && latestYear !== 'ALL' && latestYear !== latestSeasonRef.current ? latestYear : null;
      setComparePeriodChoice(cseason);
      setActiveViewState('compare');
      pushUrl({ view: 'compare', mode: '', a: player.id, b: rivalId, cseason: cseason || '' }, 'push');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [selectedPlayer, pushUrl]
  );


  // 동적 브라우저 탭 제목 — 현재 화면(프로필은 선수명·소속팀)에 맞춰 document.title 을 갱신한다.
  useEffect(() => {
    let title = 'WONJU.GG · 원주시 사회인야구 기록실';
    if (activeView === 'profile') {
      if (selectedPlayer?.name) {
        const seasons = selectedPlayer.seasons || [];
        // 선택 기간(시즌)을 보고 있으면 그 시즌 주 소속팀, 아니면 최신 시즌 주 소속팀으로 탭 제목을 맞춘다.
        const periodRec =
          profilePeriod && profilePeriod !== 'ALL'
            ? seasons.find((s: any) => String(s.year) === String(profilePeriod))
            : null;
        const team = (periodRec || seasons[0])?.team || '';
        title = team ? `${selectedPlayer.name} (${team}) · WONJU.GG` : `${selectedPlayer.name} · WONJU.GG`;
      } else {
        title = '선수 도감 · WONJU.GG';
      }
    } else if (activeView === 'records') {
      title = '역대 기록실 · WONJU.GG';
    } else if (activeView === 'goldglove') {
      title = '골든글러브 · WONJU.GG';
    } else if (activeView === 'compare') {
      title = '1:1 비교 · WONJU.GG';
    } else if (activeView === 'team') {
      title = '팀 전력 · WONJU.GG';
    } else if (activeView === 'schedule') {
      title = `${SCHEDULE_SEASON} 시즌 경기일정 · WONJU.GG`;
    }
    document.title = title;
  }, [activeView, selectedPlayer, profilePeriod]);

  // ==========================================================================
  // 조용한 방문 통계 — 관리자 전용(일반 화면에는 아무것도 표시하지 않는다)
  //   실패해도 화면·콘솔에 영향이 없고, 로컬 개발/Supabase 미설정 시 전송하지 않는다.
  // ==========================================================================
  useEffect(() => {
    setAnalyticsView(activeView);
    // 프로필은 탭이 아니라 '선수 조회' 이벤트로 따로 집계한다
    if (activeView === 'profile') return;
    trackTabView(activeView);
  }, [activeView]);

  const trackedPlayerId = selectedPlayer?.id || '';
  const trackedPlayerName = selectedPlayer?.name || '';
  const trackedPlayerLeague = selectedPlayer?.seasons?.[0]?.league || '';
  useEffect(() => {
    if (activeView !== 'profile' || !trackedPlayerId) return;
    trackPlayerView(trackedPlayerId, trackedPlayerName, trackedPlayerLeague || undefined);
  }, [activeView, trackedPlayerId]);

  // 헤더 검색 — 1.2초 디바운스는 analytics.ts 안에서 처리(2글자 미만·같은 검색어 무시)
  const lastHeaderSearchRef = useRef('');
  useEffect(() => {
    const q = deferredSearchQuery.trim();
    const prev = lastHeaderSearchRef.current;
    lastHeaderSearchRef.current = q;
    if (!q) {
      // 입력을 지우면 대기 중인 검색 디바운스를 취소한다(마운트·탭 이동 때는 건드리지 않음)
      if (prev) trackSearch('', false);
      return;
    }
    trackSearch(deferredSearchQuery, searchResults.length > 0);
  }, [deferredSearchQuery, searchResults.length]);

  // 랭킹 표 검색 — 헤더 검색과 같은 이벤트(search)로 집계
  const lastTableSearchRef = useRef('');
  useEffect(() => {
    if (activeView !== 'leaderboard') return;
    const q = deferredTableQuery.trim();
    const prev = lastTableSearchRef.current;
    lastTableSearchRef.current = q;
    if (!q) {
      if (prev) trackSearch('', false);
      return;
    }
    trackSearch(deferredTableQuery, leaderboardRows.length > 0);
  }, [activeView, deferredTableQuery, leaderboardRows.length]);

  const hasBatterProfile = useMemo(
    () => Boolean(selectedPlayer && batterById.has(selectedPlayer.id)),
    [batterById, selectedPlayer]
  );
  const hasPitcherProfile = useMemo(
    () => Boolean(selectedPlayer && pitcherById.has(selectedPlayer.id)),
    [pitcherById, selectedPlayer]
  );

  // 특정 선수의 보유 연도가 전부 로드됐는지 (players.json 인덱스 기준, 레거시 폴백은 archiveLoaded)
  const playerYearsReady = useCallback(
    (id: string): boolean => {
      if (!id) return false;
      if (playersIndex) {
        const rec = playersIndex.playerYears?.[id];
        if (!rec) return true; // 인덱스에 없는 ID — 대기하지 않고 기존 폴백 동작
        const loaded = new Set(loadedYears.map(Number));
        const yrs = [...(rec.B || []), ...(rec.P || [])].map(Number).filter(Number.isFinite);
        return yrs.every((y) => loaded.has(y));
      }
      return archiveLoaded;
    },
    [playersIndex, loadedYears, archiveLoaded]
  );

  // 선택한 선수의 보유 연도가 전부 로드되기 전까지는 부분 통산 수치를 보여주지 않는다
  const selectedPlayerYearsReady = useMemo(
    () => playerYearsReady(selectedPlayerId),
    [playerYearsReady, selectedPlayerId]
  );

  const selectedPlayerLoading =
    activeView === 'profile' &&
    Boolean(selectedPlayerId) &&
    !selectedPlayerYearsReady &&
    !playerResolveDone;

  // 존재하지 않는 선수 주소(?view=profile&player=없는ID) 판별 —
  // 데이터/디렉터리 로드가 끝난 뒤에도 그 ID를 어디에서도 찾을 수 없을 때만 true (로딩 중 오판 금지)
  const playerNotFound = useMemo(
    () =>
      activeView === 'profile' &&
      Boolean(selectedPlayerId) &&
      !selectedPlayer &&
      !selectedPlayerLoading &&
      playerResolveDone &&
      (archiveLoaded || playersIndexLoaded) &&
      !hasKnownPlayer(selectedPlayerId),
    [
      activeView,
      selectedPlayerId,
      selectedPlayer,
      selectedPlayerLoading,
      playerResolveDone,
      archiveLoaded,
      playersIndexLoaded,
      hasKnownPlayer
    ]
  );

  // 선수가 바뀌면 해당 선수의 최신 보유 시즌을 기본값으로 맞춘다(수동 기간 선택·URL pperiod 는 유지).
  useEffect(() => {
    if (!selectedPlayer) return;
    const pending = pendingInitialProfilePeriodRef.current;
    if (pending) {
      pendingInitialProfilePeriodRef.current = null;
      const valid = pending === 'ALL' || (selectedPlayer.seasons || []).some((s: any) => String(s.year) === pending);
      if (valid) {
        setProfilePeriod(pending);
        return;
      }
    }
    setProfilePeriod(latestSeasonForPlayer(selectedPlayer));
  }, [selectedPlayer?.id, profileType]);

  // 다른 선수로 이동하면 프로필 세부 탭을 '요약'으로 되돌린다(첫 진입·URL 의 tab 은 유지).
  useEffect(() => {
    if (selectedPlayerId === profileTabPlayerRef.current) return;
    profileTabPlayerRef.current = selectedPlayerId;
    setProfileTabState('summary');
  }, [selectedPlayerId]);

  const profileData = useMemo(() => {
    if (activeView !== 'profile' || !selectedPlayer) return null;
    const isCareer = profilePeriod === 'ALL';
    const targetRecords = isCareer
      ? selectedPlayer.seasons
      : selectedPlayer.seasons.filter((s: any) => s.year === profilePeriod);

    const careerStats =
      selectedPlayer.type === 'BATTER'
        ? computeBatterStats(selectedPlayer.seasons, baselines)
        : computePitcherStats(selectedPlayer.seasons, eraBasis, pitcherBaselines);

    const activeStats =
      selectedPlayer.type === 'BATTER'
        ? computeBatterStats(targetRecords, baselines)
        : computePitcherStats(targetRecords, eraBasis, pitcherBaselines);

    // 단일 시즌에 이중 등록(복수 리그/팀)한 선수는 홈 랭킹과 같은 주 소속(primary) 리그의
    // 공식 시즌 기록으로 티어를 계산한다. 표시용 핵심 수치는 전팀 합산(activeStats)을 유지한다.
    const tierRecords = !isCareer && targetRecords.length > 1 ? [targetRecords[0]] : targetRecords;
    const tierStats =
      selectedPlayer.type === 'BATTER'
        ? computeBatterStats(tierRecords, baselines)
        : computePitcherStats(tierRecords, eraBasis, pitcherBaselines);

    const composite =
      selectedPlayer.type === 'BATTER'
        ? computeBatterComposite(tierStats, isCareer)
        : computePitcherComposite(tierStats, isCareer, eraBasis);
    const tier =
      selectedPlayer.type === 'BATTER'
        ? computeBatterTier(tierStats, isCareer, composite.score)
        : computePitcherTier(tierStats, isCareer, eraBasis, composite.score);

    const statBars = computePkmnStatBars(selectedPlayer, activeStats, eraBasis);
    const totalPower = statBars.reduce((acc, b) => acc + b.value, 0);
    const uniqueTeams = Array.from(new Set(selectedPlayer.seasons.map((s: any) => s.team))) as string[];
    const uniqueYears = Array.from(new Set(selectedPlayer.seasons.map((s: any) => s.year))).sort(
      (a: any, b: any) => Number(b) - Number(a)
    ) as string[];

    const seasonRows = selectedPlayer.seasons.map((s: any) => ({
      ...s,
      computed:
        selectedPlayer.type === 'BATTER'
          ? computeBatterStats([s], baselines)
          : computePitcherStats([s], eraBasis, pitcherBaselines)
    }));

    const trendRows = uniqueYears.slice(0, 6).map((year) => {
      const records = selectedPlayer.seasons.filter((season: any) => season.year === year);
      return {
        year,
        computed:
          selectedPlayer.type === 'BATTER'
            ? computeBatterStats(records, baselines)
            : computePitcherStats(records, eraBasis, pitcherBaselines),
        // 시즌별 추이 차트 리그 평균 점선 (타자 OPS / 투수 평균자책)
        leagueAvg:
          selectedPlayer.type === 'BATTER'
            ? batterLeagueAvgOps(records, baselines)
            : pitcherLeagueAvgEra(records, pitcherBaselines, eraBasis)
      };
    });

    return { careerStats, activeStats, tier, tierScore: composite.score, scout2080: composite.scout2080, reliability: composite.reliability, statBars, totalPower, uniqueTeams, uniqueYears, seasonRows, trendRows };
  }, [activeView, selectedPlayer, profilePeriod, eraBasis, baselines, pitcherBaselines]);

  // ==========================================================================
  // 프로필 라이벌 자동 추천 (2026-12-26)
  //   같은 리그 · 같은 포지션(타자/투수) · 선수의 최신 시즌 기준.
  //   프로필 라이벌 순위 기준(타자 OPS 내림차순 · 투수 ERA 오름차순)에서 규정 충족자만 모아
  //   내 바로 위 선수(내가 1위면 바로 아래 2위)를 찾는다.
  //   ※ 순위·목록 계산은 랭킹 홈(getPlayerBundle + compareWithTieBreakers)과 같은 코드를 쓴다.
  // ==========================================================================
  const profileRivalInfo = useMemo(() => {
    if (activeView !== 'profile' || !selectedPlayer) return null;
    const seasons = selectedPlayer.seasons || [];
    if (seasons.length === 0) return null;
    const primary = seasons[0];
    const year = String(primary.year || '');
    const league = String(primary.league || '');
    if (!year || !league) return null;
    const role: 'BATTER' | 'PITCHER' = selectedPlayer.type === 'PITCHER' ? 'PITCHER' : 'BATTER';
    const source = role === 'BATTER' ? batters : pitchers;
    const rows = source
      .map((p: any) => {
        const recs = (p.seasons || []).filter(
          (s: any) => String(s.year) === year && matchesLeagueFilter(s, league)
        );
        if (recs.length === 0) return null;
        const bundle = getPlayerBundle(p, role, recs, year);
        if (bundle.tier === 'UNRANKED') return null;
        return {
          player: p,
          stats: bundle.stats,
          tier: bundle.tier,
          tierScore: bundle.score,
          team: recs[0].team
        };
      })
      .filter(Boolean) as any[];
    rows.sort((a, b) =>
      role === 'BATTER'
        ? compareWithTieBreakers(a, b, 'ops', 'desc')
        : compareWithTieBreakers(a, b, 'eraSafe', 'asc')
    );
    const idx = rows.findIndex((r) => r.player.id === selectedPlayer.id);
    if (idx < 0) return null;
    const rivalRow = idx > 0 ? rows[idx - 1] : rows[idx + 1];
    const metricLabel = role === 'BATTER' ? 'OPS' : 'ERA7';
    const fmtMetric = (stats: any) =>
      role === 'BATTER' ? Number(stats.ops || 0).toFixed(3) : Number(stats.eraSafe ?? stats.era ?? 0).toFixed(2);
    return {
      rank: idx + 1,
      total: rows.length,
      season: year,
      league,
      metricLabel,
      myMetric: fmtMetric(rows[idx].stats),
      rival: rivalRow
        ? {
            id: rivalRow.player.id as string,
            name: rivalRow.player.name as string,
            team: rivalRow.team as string,
            rank: idx > 0 ? idx : idx + 2,
            metric: fmtMetric(rivalRow.stats),
            tier: rivalRow.tier as string
          }
        : null
    };
  }, [activeView, selectedPlayer, batters, pitchers, getPlayerBundle]);

  // ==========================================================================
  // 1:1 매치업 데이터
  // ==========================================================================
  const compareData = useMemo(() => {
    if (activeView !== 'compare') return { pool: [], a: null, b: null, aId: '', bId: '' };
    const allPool = compareType === 'BATTER' ? allBatters : allPitchers;
    const loadedPool = compareType === 'BATTER' ? batters : pitchers;
    const pA = comparePlayerA ? loadedPool.find((p) => p.id === comparePlayerA) || null : null;
    const pB = comparePlayerB ? loadedPool.find((p) => p.id === comparePlayerB) || null : null;
    // 2026-12-27: 후보 목록을 선택한 비교 기간의 기록이 있는 선수로 좁힌다
    // (2024 시즌을 골랐는데 후보가 2026 기록·2026 스탯을 보여 주던 기간 불일치 수정).
    const pool =
      comparePeriod === 'ALL'
        ? allPool
        : allPool.filter((p: any) =>
            (p.seasons || []).some((s: any) => String(s.year) === comparePeriod)
          );
    if (allPool.length === 0) return { pool, a: null, b: null, aId: comparePlayerA, bId: comparePlayerB };
    const isCareer = comparePeriod === 'ALL';
    // 비교할 두 선수의 시즌(또는 선택 연도)이 전부 로드되기 전에는 부분 스탯을 보여주지 않는다
    const loadedYearSet = new Set(loadedYears.map(Number));
    const periodYearReady = isCareer || loadedYearSet.has(Number(comparePeriod));
    const readyA = Boolean(pA) && periodYearReady && playerYearsReady(comparePlayerA);
    const readyB = Boolean(pB) && periodYearReady && playerYearsReady(comparePlayerB);

    const getBundle = (p: any) => {
      const recs = isCareer ? p.seasons : p.seasons.filter((s: any) => s.year === comparePeriod);
      const stats =
        compareType === 'BATTER'
          ? computeBatterStats(recs, baselines)
          : computePitcherStats(recs, eraBasis, pitcherBaselines);
      const tier =
        compareType === 'BATTER'
          ? computeBatterTier(stats, isCareer)
          : computePitcherTier(stats, isCareer, eraBasis);
      const bars = computePkmnStatBars(p, stats, eraBasis);
      const totalPower = bars.reduce((acc, b) => acc + b.value, 0);
      // recs 를 함께 돌려줘 비교 화면이 '북원+영서 합산' 같은 합산 범위를 명시할 수 있게 한다.
      return { player: p, stats, tier, totalPower, recs, team: p.seasons[0]?.team || '팀 미상' };
    };

    return {
      pool,
      a: readyA && pA ? getBundle(pA) : null,
      b: readyB && pB ? getBundle(pB) : null,
      aId: comparePlayerA,
      bId: comparePlayerB
    };
  }, [activeView, allBatters, allPitchers, batters, pitchers, baselines, pitcherBaselines, compareType, comparePeriod, comparePlayerA, comparePlayerB, eraBasis, loadedYears, playerYearsReady]);

  const quickSeasons = useMemo(() => seasonOptions.slice(0, 4), [seasonOptions]);

  // 「🔥 인기」 검색어 칩 — 실제 클릭 집계(popularPlayers)만 최대 6개. 성적 기반 고정 폴백 없음(0건 → [] → UI 숨김).
  const featuredSearchChips = useMemo(
    () => mergeFeaturedSearchChips(popularPlayers, allPlayers),
    [popularPlayers, allPlayers]
  );

  return {
    batters,
    pitchers,
    baselines,
    pitcherBaselines,
    mlInsights,
    selectedTeam,
    setSelectedTeam,
    teamYear,
    setTeamYear,
    openTeamView,
    dataStatus,
    archiveLoaded,
    archiveLoading,
    loadWarning,
    lastUpdated,
    allPlayers,
    seasonOptions,
    seasonSpanLabel,
    activeView,
    setActiveView,
    openScheduleView,
    tableDetailMode,
    setTableDetailMode,
    showGlossary,
    setShowGlossary,
    showTierGuide,
    setShowTierGuide,
    period,
    setPeriod,
    positionTab,
    leagueFilter,
    setLeagueFilter,
    tierFilter,
    setTierFilter,
    tableQuery,
    setTableQuery,
    qualifiedOnly,
    setQualifiedOnly,
    eraBasis,
    setEraBasis,
    sortConfig,
    showTierInfo,
    setShowTierInfo,
    setPage,
    latestSeason,
    profilePeriod,
    setProfilePeriod,
    profileTab,
    setProfileTab,
    profileRivalInfo,
    setSelectedPlayerId,
    compareType,
    compareCrossMode,
    compareMatchBatterId,
    setCompareMatchBatterId: setCompareMatchBatterIdState,
    compareMatchPitcherId,
    setCompareMatchPitcherId: setCompareMatchPitcherIdState,
    comparePeriod,
    setComparePeriod,
    setComparePlayerA,
    setComparePlayerB,
    swapComparePlayers,
    searchQuery,
    setSearchQuery,
    searchOpen,
    setSearchOpen,
    searchRef,
    recentSearches,
    removeRecentSearch,
    clearRecentSearches,
    pinnedTeam,
    recentTeams,
    togglePinTeam,
    featuredSearchChips,
    relatedSearchChips: useMemo(
      () => buildRelatedSearchChips(searchResults[0] || selectedPlayer || null, allPlayers, mlInsights),
      [searchResults, selectedPlayer, allPlayers, mlInsights]
    ),
    leagueOptions,
    handlePositionTabChange,
    handleCompareTypeChange,
    openPlayerProfile,
    openCompareWithPlayer,
    openCompareWithRival,
    searchResults,
    tierDistribution,
    leaderboardRows,
    pageSize,
    totalPages,
    safePage,
    pagedRows,
    topHighlights,
    dashboardTop4,
    handleSort,
    selectedPlayer,
    selectedPlayerId,
    selectedPlayerLoading,
    playerNotFound,
    playerYearsReady,
    getPlayerDirectoryInfo,
    profileType,
    setProfileType,
    hasBatterProfile,
    hasPitcherProfile,
    profileData,
    compareData,
    allBatters,
    allPitchers,
    loadedYears,
    ensureYearsLoaded,
    ensureArchiveLoaded,
    ensurePlayerYearsLoaded,
    quickSeasons,
  };
}
