import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Flame, Shield, Sparkles, TrendingUp, Users, Zap } from 'lucide-react';
import {
  formatInnings,
  formatRate,
  type BatterBaselines,
  type PitcherBaselines
} from '../domain';
import { buildTeamLeaderboard, buildTeamSummary, getTeamDirectory, getTeamYears, getYearLeagues } from '../team';
import {
  buildDefenseLeak,
  buildLeagueMetricStats,
  buildMountUsage,
  buildPositionErrorChips,
  buildRegulationNearMap,
  buildTeamEdgeReport,
  buildTeamMetricsFromSummary,
  buildTeamSeasonStrip,
  buildTop3Dependency,
  formatRegulationBatterChip,
  formatRegulationPitcherChip,
  formatTeamRecord,
  formatWinPct,
  isSmallSampleBatter,
  isSmallSamplePitcher,
  MIN_BATTER_SAMPLE_PA,
  MIN_PITCHER_SAMPLE_OUTS,
  sortBatterRoster,
  sortPitcherRoster,
  type BatterSortMode,
  type PitcherSortMode
} from '../teamAnalysis';
import { TeamFilterBar } from './TeamFilterBar';
import { TeamEmblem } from './ScheduleGameCard';
import { loadGameMlInsights, loadTeamRankingsOfficial, type GameMlInsightsData } from '../math/mathData';
import { getEmblemManifest, getTeamH2H, getTeamLineage } from '../dataClient';
import {
  buildMatchupKeyPlayers,
  getMatchupRecord,
  listMatchupOpponents,
  pickDefaultOpponent,
  resolveCanonicalTeam,
  resolveTeamNameForYear,
  type TeamH2HData
} from '../matchup';
import { TeamMatchupCard, type MatchupSideStats } from './TeamMatchupCard';
import { sameTeam, useMyTeams } from '../myTeams';
import { useOfficerState, type OfficerApplication } from '../officerAuth';
import { getLatestSeason } from '../season';
import { trackTeamView } from '../analytics';
import type { EmblemManifest } from '../schedule';
import { PageHero, Pill } from './Chrome';
import { TeamSkeleton } from './Skeleton';
import { DivisionChip, HelpTip, MethodologyDetails, TierBadge, rowActivateProps } from './Shared';
import { AccordionSection } from './AccordionSection';

/** 로스터 기본 표시 인원 — 나머지는 「더보기」로 펼친다 (중첩 스크롤 제거) */
const ROSTER_PREVIEW = 10;

/** 팀 전력 화면은 이닝 토글을 제거하고 7이닝 고정으로 동작한다. */
const TEAM_ERA_BASIS = 7;

/** URL ?league= 값을 북원/영서로 정규화한다. (all 등 기타 값은 기본 북원 → 연도별 자동 보정) */
function normalizeTeamLeagueFromUrl(): '북원리그' | '영서리그' {
  if (typeof window === 'undefined') return '북원리그';
  const raw = (new URLSearchParams(window.location.search).get('league') || '').trim().toLowerCase();
  if (['영서리그', '영서', 'west', 'yeongseo'].includes(raw)) return '영서리그';
  return '북원리그';
}

export default function TeamView({
  batters,
  pitchers,
  batterBaselines,
  pitcherBaselines,
  selectedTeam,
  selectedYear,
  onSelectTeam,
  onSelectYear,
  onOpenPlayer,
  pinnedTeam,
  recentTeams = [],
  onTogglePinTeam,
  archiveLoading = false,
  availableYears,
  loadedYears,
  archiveLoaded,
  ensureYears,
  ensureAllYears,
  onOpenOfficerApply,
  onOpenOfficerLineup,
  opponentClubId
}: {
  batters: any[];
  pitchers: any[];
  batterBaselines: BatterBaselines;
  pitcherBaselines: PitcherBaselines;
  selectedTeam: string;
  selectedYear: string;
  onSelectTeam: (team: string) => void;
  onSelectYear: (year: string) => void;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  pinnedTeam?: string | null;
  recentTeams?: string[];
  onTogglePinTeam?: (team: string) => void;
  archiveLoading?: boolean;
  /** 전체 시즌 연도(내림차순) — 분할 로딩 시에도 연도 드롭다운을 완전하게 유지 */
  availableYears?: string[];
  loadedYears?: number[];
  archiveLoaded?: boolean;
  ensureYears?: (years: number[]) => Promise<void> | void;
  ensureAllYears?: () => Promise<void> | void;
  /** 팀 운영진(감독·총무·단장) 권한 신청 모달 열기 — 현재 선택 팀 자동 세팅 */
  onOpenOfficerApply?: (teamName?: string) => void;
  /** 이미 이 팀의 승인된 운영진이면 바로 오더지 관리 화면 열기 */
  onOpenOfficerLineup?: (app: OfficerApplication, initialTab?: 'lineup' | 'members') => void;
  /** 2027 일정 연동 준비 — 다음 경기 상대 club_id 를 넘기면 매치업 프리뷰 상대를 자동 선택한다(현재 미연결 · 일정 게이트 유지) */
  opponentClubId?: string | null;
}) {
  const eraBasis = TEAM_ERA_BASIS;
  const officer = useOfficerState();
  const [leagueFilter, setLeagueFilter] = useState<'전체 리그' | '북원리그' | '영서리그'>(normalizeTeamLeagueFromUrl);
  const [boardLeague, setBoardLeague] = useState<'북원리그' | '영서리그'>(() =>
    normalizeTeamLeagueFromUrl() === '영서리그' ? '영서리그' : '북원리그'
  );
  const [teamSort, setTeamSort] = useState<'elo' | 'ops' | 'era' | 'highTier'>('elo');
  const [showAllBatters, setShowAllBatters] = useState(false);
  const [showAllPitchers, setShowAllPitchers] = useState(false);
  // 로스터 정렬 토글 — 타자 [티어순|타석순|OPS순] · 투수 [티어순|이닝순|ERA순]
  const [batterSort, setBatterSort] = useState<BatterSortMode>('tier');
  const [pitcherSort, setPitcherSort] = useState<PitcherSortMode>('tier');
  // 팀 전력 v2 — 팀 진단 리포트 기본 접기(헤더 1줄 요약만, 탭하면 상세 리포트 펼침)
  const [diagnosisOpen, setDiagnosisOpen] = useState(false);
  // 팀 전력 v2 — 모바일 로스터 [타자 N명 | 투수 M명] 1카드 탭 전환(데스크톱 lg 이상은 좌우 2열 그대로)
  const [rosterTab, setRosterTab] = useState<'batter' | 'pitcher'>('batter');
  const [gameMl, setGameMl] = useState<GameMlInsightsData | null>(null);
  const [lineage, setLineage] = useState<any | null>(null);
  const [officialRanks, setOfficialRanks] = useState<any | null>(null);
  // 팀 로고(게임원 엠블럼) — 팀 선택 드롭다운·시즌 요약 헤더에 사용. 실패 시 TeamEmblem 이 이니셜 배지로 폴백.
  const [emblemManifest, setEmblemManifest] = useState<EmblemManifest | null>(null);
  // 매치업 프리뷰(상대 팀 비교) — team_h2h.json 은 매치업 카드가 화면에 들어올 때(IntersectionObserver) 1회만 lazy 로드
  const [h2h, setH2h] = useState<TeamH2HData | null>(null);
  const [h2hLoading, setH2hLoading] = useState(false);
  const [h2hFailed, setH2hFailed] = useState(false);
  const h2hStartedRef = useRef(false);
  // 상대 선택은 (보고 있는 팀, 상대) 쌍으로 기억 — 팀을 바꾸면 그 팀의 기본 상대로 돌아간다
  const [matchupPick, setMatchupPick] = useState<{ team: string; opponent: string } | null>(null);
  // 연도 목록은 인덱스(availableYears)로 완전하게 보여 주고, 실제 시즌 데이터는 선택 연도만 받는다.
  const years = useMemo(() => {
    const fromData = getTeamYears(batters, pitchers);
    if (!availableYears || availableYears.length === 0) return fromData;
    const set = new Set<string>([...availableYears, ...fromData]);
    return [...set].sort((a, b) => Number(b) - Number(a));
  }, [batters, pitchers, availableYears]);
  const activeYear =
    selectedYear && (selectedYear === 'ALL' || years.includes(selectedYear))
      ? selectedYear
      : getLatestSeason(years);
  const yearLeagues = useMemo(
    () => getYearLeagues(batters, pitchers, activeYear),
    [batters, pitchers, activeYear]
  );
  const loadedYearSet = useMemo(() => new Set((loadedYears || []).map(Number)), [loadedYears]);
  const yearReady =
    availableYears === undefined
      ? true
      : activeYear === 'ALL'
        ? archiveLoaded ?? true
        : loadedYearSet.has(Number(activeYear));

  // 선택 연도 온디맨드 로딩 — 기본(최신 시즌)은 부트에서 이미 받은 파일만 쓰고,
  // 과거 연도·통산(ALL)을 고를 때만 해당 시즌 파일을 받는다.
  useEffect(() => {
    if (!availableYears || availableYears.length === 0) return;
    if (activeYear === 'ALL') {
      if (!archiveLoaded) void ensureAllYears?.();
      return;
    }
    const yNum = Number(activeYear);
    if (!Number.isFinite(yNum)) return;
    if (!loadedYearSet.has(yNum)) void ensureYears?.([yNum]);
  }, [activeYear, archiveLoaded, availableYears, ensureAllYears, ensureYears, loadedYearSet]);

  // game_ml_insights(약 634KB gz) · 공식 팀 순위(약 89KB)는 최상단 「팀 시즌 성적 요약 스트립」
  // (리그 내 Elo 순위·최근 5경기·승-패-무)부터 쓰인다 → 팀 데이터가 준비되는 즉시 1회만 받는다.
  // (mathData Promise 캐시 → 다른 탭에서 이미 받았으면 즉시 반환)
  const healthRef = useRef<HTMLElement | null>(null);
  // 하단 비교표에서 팀을 누르면 선택 팀 상세(시즌 요약 스트립 · 상단)로 이동
  const detailRef = useRef<HTMLElement | null>(null);
  // 시즌 요약 스트립의 「전체 비교 ↓」 버튼이 탭 맨 아래 비교표로 1탭 점프하는 대상
  const compareRef = useRef<HTMLElement | null>(null);
  const heavyRequestedRef = useRef(false);
  const requestHeavyData = useCallback(() => {
    if (heavyRequestedRef.current) return;
    heavyRequestedRef.current = true;
    loadGameMlInsights().then((d) => d && setGameMl(d));
    loadTeamRankingsOfficial().then((d) => d && setOfficialRanks(d));
  }, []);

  useEffect(() => {
    getTeamLineage().then((d) => {
      if (d) setLineage(d);
    });
  }, []);

  useEffect(() => {
    let alive = true;
    getEmblemManifest()
      .then((m) => {
        if (alive) setEmblemManifest(m);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const divOfLeague = leagueFilter === '영서리그' ? '영서' : leagueFilter === '북원리그' ? '북원' : null;

  const findClubLineage = (teamName: string) => {
    const clubs = lineage?.clubs || [];
    return (
      clubs.find((c: any) => c.name === teamName) ||
      clubs.find((c: any) => (c.names || []).includes(teamName)) ||
      null
    );
  };

  // 선택한 연도에 실제로 존재하는 리그만 활성화한다 (예: 2008~2011년은 영서리그 없음)
  // 기본 북원 → 북원이 없으면 영서 → 둘 다 없으면 기존 전체 목록으로 안전하게 되돌린다.
  // 해당 연도 파일이 아직 로드 전이면 건너뛴다 (빈 목록 때문에 필터가 흔들리지 않게).
  useEffect(() => {
    if (!yearReady) return;
    if (activeYear === 'ALL') {
      if (leagueFilter === '전체 리그') setLeagueFilter('북원리그');
      return;
    }
    const { north, west } = yearLeagues;
    if (leagueFilter === '영서리그' && !west) {
      setLeagueFilter(north ? '북원리그' : '전체 리그');
    } else if (leagueFilter === '북원리그' && !north) {
      setLeagueFilter(west ? '영서리그' : '전체 리그');
    } else if (leagueFilter === '전체 리그' && (north || west)) {
      setLeagueFilter(north ? '북원리그' : '영서리그');
    }
  }, [activeYear, yearLeagues, leagueFilter, yearReady]);

  useEffect(() => {
    if (leagueFilter === '북원리그' || leagueFilter === '영서리그') {
      setBoardLeague(leagueFilter);
    }
  }, [leagueFilter]);

  const directory = useMemo(
    () => getTeamDirectory(batters, pitchers, activeYear, leagueFilter),
    [batters, pitchers, activeYear, leagueFilter]
  );

  // ★ 내 팀 기본 선택 — URL·수동 선택이 없으면 첫 번째 내 팀을 기본 팀으로, 내 팀 리그가 다르면 리그도 맞춘다
  const myTeams = useMyTeams();
  const selectedInDirectory = Boolean(selectedTeam) && directory.some((d) => d.team === selectedTeam);
  const myTeamForSelected = selectedTeam
    ? myTeams.find((t) => sameTeam(t, { name: selectedTeam }))
    : undefined;
  const defaultMyTeam = !selectedTeam ? myTeams[0] : undefined;
  const preferredMyTeam = myTeamForSelected || defaultMyTeam;
  const preferredInDirectory = preferredMyTeam
    ? directory.some((d) => d.team === preferredMyTeam.name)
    : false;
  const canSwitchToPreferredLeague =
    Boolean(preferredMyTeam) &&
    !preferredInDirectory &&
    yearReady &&
    ((preferredMyTeam!.league === '영서' && yearLeagues.west) ||
      (preferredMyTeam!.league === '북원' && yearLeagues.north));

  const activeTeam = selectedInDirectory
    ? selectedTeam
    : preferredMyTeam && (preferredInDirectory || canSwitchToPreferredLeague)
      ? preferredMyTeam.name
      : directory[0]?.team || '';

  // 내 팀이 지금 리그 목록에 없으면 내 팀의 리그로 한 번만 안전하게 전환한다(그 해 데이터가 없으면 그대로)
  const myLeagueSwitchRef = useRef('');
  useEffect(() => {
    const target = preferredMyTeam;
    if (!target || !yearReady) return;
    if (directory.some((d) => d.team === target.name)) return;
    const want = target.league === '영서' ? '영서리그' : target.league === '북원' ? '북원리그' : null;
    if (!want || want === leagueFilter) return;
    if ((want === '영서리그' && !yearLeagues.west) || (want === '북원리그' && !yearLeagues.north)) return;
    const key = `${target.name}|${want}`;
    if (myLeagueSwitchRef.current === key) return;
    myLeagueSwitchRef.current = key;
    setLeagueFilter(want);
  }, [preferredMyTeam, directory, leagueFilter, yearLeagues, yearReady]);

  // 리그/연도 전환으로 현재 선택 팀이 목록에 없으면 안전하게 첫 팀으로 이동한다
  useEffect(() => {
    if (directory.length > 0 && activeTeam && activeTeam !== selectedTeam) {
      onSelectTeam(activeTeam);
    }
  }, [directory, activeTeam, selectedTeam, onSelectTeam]);

  // 조용한 방문 통계(관리자 전용) — 팀 전력에서 특정 팀을 선택/조회할 때 1회 기록
  const activeTeamLeague = directory.find((d) => d.team === activeTeam)?.league || '';
  useEffect(() => {
    if (!activeTeam) return;
    trackTeamView(activeTeam, activeTeamLeague || undefined);
  }, [activeTeam, activeTeamLeague]);

  // 팀·연도를 바꾸면 로스터 「더보기」 상태와 정렬 토글, 진단 접기·로스터 탭을 초기화한다
  useEffect(() => {
    setShowAllBatters(false);
    setShowAllPitchers(false);
    setBatterSort('tier');
    setPitcherSort('tier');
    setDiagnosisOpen(false);
    setRosterTab('batter');
  }, [activeTeam, activeYear]);

  const resolveTeamPower = (teamName: string) => {
    const base = gameMl?.teamPower?.[teamName] || null;
    const yrStr = activeYear && activeYear !== 'ALL' ? String(activeYear) : null;
    const seasonEntry = yrStr ? gameMl?.seasonTeamPower?.[yrStr]?.[teamName] : null;
    if (!base && !seasonEntry) return null;
    return {
      elo: seasonEntry?.elo ?? base?.elo ?? 1500,
      srs: base?.srs ?? null,
      offSrs: base?.offSrs ?? null,
      defSrs: base?.defSrs ?? null,
      form5: seasonEntry?.form5 || base?.form5 || '',
    };
  };

  const resolveTeamDefense = (teamName: string) => {
    const ea = gameMl?.errorAnalytics;
    if (!ea) return null;
    const bySeason = ea.teamDefenseBySeason || {};
    const yrStr = activeYear && activeYear !== 'ALL' ? String(activeYear) : null;
    const cl = findClubLineage(teamName);
    const suffixed = divOfLeague ? `${teamName} (${divOfLeague})` : null;
    const lookup = (y: string) => bySeason[y]?.[teamName] || (suffixed ? bySeason[y]?.[suffixed] : null) || null;
    let entry = yrStr ? lookup(yrStr) : null;
    if (!entry && !yrStr) {
      const yrs = Object.keys(bySeason).sort((a, b) => Number(b) - Number(a));
      for (const y of yrs) {
        const hit = lookup(y);
        if (hit) {
          entry = hit;
          break;
        }
      }
    }
    const allTeamTitles = (ea.teamTitlesHall || []).filter(
      (t: any) =>
        t.team === teamName ||
        (suffixed && t.team === suffixed) ||
        (cl && t.club && String(t.club) === String(cl.club_id))
    );
    const activeTitles = yrStr
      ? allTeamTitles.filter((t) => String(t.season) === yrStr).map((t) => `${t.emoji} ${t.season} ${t.div} ${t.award}`)
      : allTeamTitles.slice(0, 4).map((t) => `${t.emoji} ${t.season} ${t.div} ${t.award}`);
    if (!entry && activeTitles.length === 0) return null;
    return {
      entry,
      titles: entry?.titles?.length ? entry.titles : activeTitles,
      totalTitleCount: allTeamTitles.length,
    };
  };

  const resolveTeamReliance = (teamName: string) => {
    const tr = gameMl?.teamReliance;
    if (!tr) return null;
    if (tr[teamName]) return tr[teamName];
    const norm = teamName.replace(/\s*\([^)]+\)\s*$/, '');
    return tr[norm] || null;
  };

  const renderForm5 = (form5?: string | null) => {
    const f = (form5 || '').trim();
    if (!f) return <span className="text-ink-3 font-mono">—</span>;
    const map: Record<string, { label: string; cls: string }> = {
      W: { label: '승', cls: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300' },
      L: { label: '패', cls: 'bg-rose-500/20 border-rose-500/40 text-rose-300' },
      T: { label: '무', cls: 'bg-slate-500/20 border-slate-500/40 text-ink-2' },
    };
    return (
      <span
        className="inline-flex items-center justify-center gap-0.5 whitespace-nowrap"
        title={`최근 ${f.length}경기 흐름 (과거 → 최근: ${f})`}
      >
        {f.split('').map((ch, idx) => {
          const item = map[ch] || { label: ch, cls: 'bg-card-2 border-line text-ink-2' };
          return (
            <span
              key={idx}
              className={`inline-flex items-center justify-center w-4 h-4 rounded-[4px] border text-[10px] font-bold leading-none ${item.cls}`}
            >
              {item.label}
            </span>
          );
        })}
      </span>
    );
  };

  const sortBoardRows = useMemo(() => {
    return (rows: ReturnType<typeof buildTeamLeaderboard>) => {
      const sorted = [...rows];
      sorted.sort((a, b) => {
        if (teamSort === 'elo') {
          const yrStr = activeYear && activeYear !== 'ALL' ? String(activeYear) : null;
          const ea = (yrStr ? gameMl?.seasonTeamPower?.[yrStr]?.[a.team]?.elo : undefined) ?? gameMl?.teamPower?.[a.team]?.elo ?? -1;
          const eb = (yrStr ? gameMl?.seasonTeamPower?.[yrStr]?.[b.team]?.elo : undefined) ?? gameMl?.teamPower?.[b.team]?.elo ?? -1;
          if (ea !== eb) return eb - ea;
          return b.teamOps - a.teamOps;
        }
        if (teamSort === 'era') {
          if ((a.teamEra == null) !== (b.teamEra == null)) return a.teamEra == null ? 1 : -1;
          return (a.teamEra ?? 999) - (b.teamEra ?? 999);
        }
        if (teamSort === 'highTier') {
          return b.highTierCount - a.highTierCount || b.teamOps - a.teamOps;
        }
        return b.teamOps - a.teamOps;
      });
      return sorted;
    };
  }, [gameMl, teamSort, activeYear]);

  const allTeamBoard = useMemo(
    () =>
      sortBoardRows(
        buildTeamLeaderboard({
          batters,
          pitchers,
          batterBaselines,
          pitcherBaselines,
          year: activeYear,
          eraBasis
        })
      ),
    [batters, pitchers, batterBaselines, pitcherBaselines, activeYear, eraBasis, sortBoardRows]
  );

  const divisionBoards = useMemo(
    () => ({
      북원리그: sortBoardRows(
        buildTeamLeaderboard({
          batters,
          pitchers,
          batterBaselines,
          pitcherBaselines,
          year: activeYear,
          eraBasis,
          leagueFilter: '북원리그'
        })
      ),
      영서리그: sortBoardRows(
        buildTeamLeaderboard({
          batters,
          pitchers,
          batterBaselines,
          pitcherBaselines,
          year: activeYear,
          eraBasis,
          leagueFilter: '영서리그'
        })
      )
    }),
    [batters, pitchers, batterBaselines, pitcherBaselines, activeYear, eraBasis, sortBoardRows]
  );

  const teamBoard = useMemo(() => {
    if (leagueFilter === '전체 리그') return allTeamBoard;
    if (leagueFilter === '북원리그' || leagueFilter === '영서리그') return divisionBoards[leagueFilter];
    return sortBoardRows(
      buildTeamLeaderboard({
        batters,
        pitchers,
        batterBaselines,
        pitcherBaselines,
        year: activeYear,
        eraBasis,
        leagueFilter
      })
    );
  }, [allTeamBoard, divisionBoards, batters, pitchers, batterBaselines, pitcherBaselines, activeYear, eraBasis, leagueFilter, sortBoardRows]);
  const activeDivisionRows = divisionBoards[boardLeague];

  // 팀 전력 비교표: 모바일에서 가로 스크롤이 남을 때만(예: 360px 이하) 오른쪽 미세 페이드 힌트를 띄운다.
  // 390px 은 좌우 패딩 미세 조정으로 0px 잘림이지만, 더 좁은 화면·글꼴 차이에 대비한 안전장치.
  const [teamTableBox, setTeamTableBox] = useState<HTMLDivElement | null>(null);
  const [teamTableScrollHint, setTeamTableScrollHint] = useState(false);
  useEffect(() => {
    if (!teamTableBox) return;
    const update = () => {
      const overflow = teamTableBox.scrollWidth - teamTableBox.clientWidth > 1;
      const atEnd = teamTableBox.scrollLeft + teamTableBox.clientWidth >= teamTableBox.scrollWidth - 1;
      setTeamTableScrollHint(overflow && !atEnd);
    };
    update();
    teamTableBox.addEventListener('scroll', update, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(update);
      ro.observe(teamTableBox);
    }
    window.addEventListener('resize', update);
    const raf = requestAnimationFrame(update);
    return () => {
      teamTableBox.removeEventListener('scroll', update);
      ro?.disconnect();
      window.removeEventListener('resize', update);
      cancelAnimationFrame(raf);
    };
  }, [teamTableBox, activeDivisionRows.length, boardLeague, teamSort, activeYear]);

  const summary = useMemo(
    () =>
      activeTeam
        ? buildTeamSummary({
            batters,
            pitchers,
            batterBaselines,
            pitcherBaselines,
            team: activeTeam,
            year: activeYear,
            eraBasis,
            leagueFilter
          })
        : null,
    [activeTeam, activeYear, batters, pitchers, batterBaselines, pitcherBaselines, eraBasis, leagueFilter]
  );

  // 요약 스트립(Elo 순위·최근 5경기·승-패-무)이 game_ml_insights · 공식 팀 순위를 쓰므로
  // 팀 데이터가 준비되는 즉시 1회 요청한다(heavyRequestedRef 가드).
  useEffect(() => {
    if (summary) requestHeavyData();
  }, [requestHeavyData, summary, activeYear, yearReady]);

  // ── 현역 전력분석 파생값 (2026-12-29) ──────────────────────────────────
  const activeDefense = summary ? resolveTeamDefense(summary.team) : null;
  const activePower = summary ? resolveTeamPower(summary.team) : null;
  const divisionKey: '북원리그' | '영서리그' = summary?.league === '영서리그' ? '영서리그' : '북원리그';
  const divisionNorm = divisionKey === '영서리그' ? '영서' : '북원';
  const divisionRows = divisionBoards[divisionKey] || [];
  const yearNum = activeYear !== 'ALL' && /^\d+$/.test(activeYear) ? Number(activeYear) : null;

  // 협회 공식 팀 순위(공격·수비) 행 — club_id(계보) 우선, 없으면 팀명
  const matchOfficialRow = useCallback(
    (rows: any[] | undefined, year: number | null, lgNorm: string | null, teamName: string) => {
      if (!rows || year == null || !lgNorm) return null;
      const list = rows.filter((r: any) => r.season === year && r.league_norm === lgNorm);
      const cl = findClubLineage(teamName);
      return (
        list.find((r: any) => (cl ? String(r.club_id) === String(cl.club_id) : r.team === teamName)) ||
        list.find((r: any) => r.team === teamName) ||
        null
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lineage]
  );
  const officialOff = useMemo(
    () => (summary ? matchOfficialRow(officialRanks?.offense, yearNum, divisionNorm, summary.team) : null),
    [officialRanks, yearNum, divisionNorm, summary, matchOfficialRow]
  );
  const officialDef = useMemo(
    () => (summary ? matchOfficialRow(officialRanks?.defense, yearNum, divisionNorm, summary.team) : null),
    [officialRanks, yearNum, divisionNorm, summary, matchOfficialRow]
  );

  // 최상단 요약 스트립 — 승-패-무·승률 / 리그 내 Elo 순위·점수 / 최근 5경기 / 경기당 득점·실점
  const seasonStrip = useMemo(() => {
    if (!summary) return null;
    const stp = yearNum != null ? gameMl?.seasonTeamPower?.[String(yearNum)] : null;
    const peers = divisionRows.map((row: any) => ({ team: row.team, elo: stp?.[row.team]?.elo ?? null }));
    const power = gameMl?.teamPower?.[summary.team] || null;
    const fallbackPower = power && yearNum != null && Number(power.lastSeason) === yearNum ? power : null;
    const form5 = yearNum != null ? stp?.[summary.team]?.form5 ?? '' : '';
    return buildTeamSeasonStrip({
      year: activeYear,
      team: summary.team,
      summary,
      officialOffense: officialOff,
      officialDefense: officialDef,
      fallbackPower,
      divisionPeers: peers,
      form5
    });
  }, [summary, activeYear, yearNum, divisionRows, gameMl, officialOff, officialDef]);

  // 같은 리그 평균 대비 강점·약점 (z-score) — 3줄 스카우팅 + 팀 진단 리포트
  const edgeReport = useMemo(() => {
    if (!summary) return { strengths: [], weaknesses: [], weapon: null, weakness: null, all: [] };
    return buildTeamEdgeReport(buildTeamMetricsFromSummary(summary), buildLeagueMetricStats(divisionRows));
  }, [summary, divisionRows]);
  const top3Dependency = useMemo(() => (summary ? buildTop3Dependency(summary) : null), [summary]);
  const mountUsage = useMemo(() => (summary ? buildMountUsage(summary) : null), [summary]);
  const defenseLeak = useMemo(() => (summary ? buildDefenseLeak(summary) : null), [summary]);
  const regulationNear = useMemo(
    () => (summary ? buildRegulationNearMap(summary, activeYear) : { batter: {}, pitcher: {} }),
    [summary, activeYear]
  );
  const sortedBatters = useMemo(
    () => (summary ? sortBatterRoster(summary.batterRoster, batterSort) : []),
    [summary, batterSort]
  );
  const sortedPitchers = useMemo(
    () => (summary ? sortPitcherRoster(summary.pitcherRoster, pitcherSort, summary.teamGames) : []),
    [summary, pitcherSort]
  );

  // ── 매치업 프리뷰 (상대 팀 비교) — V3 Phase A ─────────────────────────────
  // team_h2h.json(약 584KB raw · gzip 약 65KB)은 카드가 화면에 들어올 때 한 번만 받는다.
  // → 팀 전력 탭 첫 진입(첫 화면) 부트 비용은 그대로(요청 0).
  const requestMatchupData = useCallback(() => {
    if (h2hStartedRef.current) return;
    h2hStartedRef.current = true;
    setH2hLoading(true);
    getTeamH2H()
      .then((d) => {
        if (d) setH2h(d);
        else setH2hFailed(true);
      })
      .catch(() => setH2hFailed(true))
      .finally(() => setH2hLoading(false));
  }, []);

  const matchupTeamKey = useMemo(() => resolveCanonicalTeam(h2h, activeTeam), [h2h, activeTeam]);
  const matchupOpponents = useMemo(
    () => listMatchupOpponents(h2h, matchupTeamKey),
    [h2h, matchupTeamKey]
  );
  const matchupOpponent = useMemo(() => {
    if (!matchupTeamKey) return null;
    if (
      matchupPick &&
      matchupPick.team === matchupTeamKey &&
      matchupOpponents.some((o) => o.opponent === matchupPick.opponent)
    ) {
      return matchupPick.opponent;
    }
    // 2027 일정이 열리면 다음 경기 상대 clubId(opponentClubId)로 자동 선택 — 지금은 아무도 넘기지 않는다.
    return pickDefaultOpponent(matchupOpponents, { clubId: opponentClubId });
  }, [matchupTeamKey, matchupPick, matchupOpponents, opponentClubId]);
  const matchupRecord = useMemo(
    () => (matchupOpponent ? getMatchupRecord(h2h, activeTeam, matchupOpponent) : null),
    [h2h, activeTeam, matchupOpponent]
  );
  // 선택한 연도에 실제로 기록이 있는 팀 이름 집합 — 개명 구단은 그 해에 쓰던 이름으로 조회한다.
  const teamNamesInYear = useMemo(() => {
    if (activeYear === 'ALL') return null;
    const names = new Set<string>();
    for (const p of batters) {
      for (const s of p.seasons || []) {
        if (String(s.year) === activeYear && s.team) names.add(String(s.team));
      }
    }
    for (const p of pitchers) {
      for (const s of p.seasons || []) {
        if (String(s.year) === activeYear && s.team) names.add(String(s.team));
      }
    }
    return names;
  }, [batters, pitchers, activeYear]);
  const opponentSeasonName = useMemo(
    () => (matchupOpponent ? resolveTeamNameForYear(h2h, matchupOpponent, teamNamesInYear) : ''),
    [h2h, matchupOpponent, teamNamesInYear]
  );
  const opponentInCurrentLeague = Boolean(
    opponentSeasonName && directory.some((d) => d.team === opponentSeasonName)
  );
  const opponentSummary = useMemo(() => {
    if (!opponentSeasonName) return null;
    const os = buildTeamSummary({
      batters,
      pitchers,
      batterBaselines,
      pitcherBaselines,
      team: opponentSeasonName,
      year: activeYear,
      eraBasis,
      leagueFilter: opponentInCurrentLeague ? leagueFilter : '전체 리그'
    });
    if (os.batterRoster.length === 0 && os.pitcherRoster.length === 0) return null;
    return os;
  }, [
    opponentSeasonName,
    opponentInCurrentLeague,
    leagueFilter,
    batters,
    pitchers,
    batterBaselines,
    pitcherBaselines,
    activeYear,
    eraBasis
  ]);
  const eloOfTeam = useCallback(
    (seasonName: string, canonical: string): number | null => {
      const yr = activeYear !== 'ALL' ? String(activeYear) : null;
      const seasonElo = yr ? gameMl?.seasonTeamPower?.[yr]?.[seasonName]?.elo : undefined;
      const baseElo = gameMl?.teamPower?.[canonical]?.elo ?? gameMl?.teamPower?.[seasonName]?.elo;
      const v = seasonElo ?? baseElo;
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    },
    [gameMl, activeYear]
  );
  const teamMatchupStats = useMemo<MatchupSideStats | null>(() => {
    if (!summary) return null;
    return {
      elo: eloOfTeam(summary.team, matchupTeamKey || summary.team),
      ops: Number.isFinite(Number(summary.teamBatting?.ops)) ? Number(summary.teamBatting.ops) : null,
      era:
        summary.teamPitching?.eraSafe != null && Number.isFinite(Number(summary.teamPitching.eraSafe))
          ? Number(summary.teamPitching.eraSafe)
          : null
    };
  }, [summary, matchupTeamKey, eloOfTeam]);
  const opponentMatchupStats = useMemo<MatchupSideStats | null>(() => {
    if (!opponentSummary) return null;
    return {
      elo: matchupOpponent
        ? eloOfTeam(opponentSummary.team, matchupOpponent)
        : eloOfTeam(opponentSummary.team, opponentSummary.team),
      ops: Number.isFinite(Number(opponentSummary.teamBatting?.ops))
        ? Number(opponentSummary.teamBatting.ops)
        : null,
      era:
        opponentSummary.teamPitching?.eraSafe != null &&
        Number.isFinite(Number(opponentSummary.teamPitching.eraSafe))
          ? Number(opponentSummary.teamPitching.eraSafe)
          : null
    };
  }, [opponentSummary, matchupOpponent, eloOfTeam]);
  const matchupKeyPlayers = useMemo(() => buildMatchupKeyPlayers(opponentSummary), [opponentSummary]);

  return (
    <>
      <PageHero
        title="팀 전력 · 로스터"
        subtitle="팀 공격력·마운드·팀 대결 한눈에."
        hideChildrenOnMobile
        sky
        testId="team-sky-banner"
      >
        <Pill tone="brand">{activeYear === 'ALL' ? '원주 리그 통산' : `${activeYear} 시즌`}</Pill>
        {leagueFilter !== '전체 리그' && (
          <Pill tone="emerald">{leagueFilter === '북원리그' ? '북원 (2부)' : '영서 (3부)'}</Pill>
        )}
        <Pill>{directory.length}개 팀</Pill>
      </PageHero>

      <main className="flex-1 max-w-[1500px] w-full mx-auto px-3 py-4 sm:px-4 sm:py-6 space-y-5">
        {(archiveLoading && (!yearReady || directory.length === 0)) ? (
          <TeamSkeleton label="팀 전력 데이터를 불러오는 중..." />
        ) : (
        <>
        {/* 팀 & 시즌 선택 */}
        <TeamFilterBar
          years={years}
          activeYear={activeYear}
          onSelectYear={onSelectYear}
          leagueFilter={leagueFilter}
          onSelectLeague={setLeagueFilter}
          yearLeagues={yearLeagues}
          directory={directory}
          activeTeam={activeTeam}
          onSelectTeam={onSelectTeam}
          pinnedTeam={pinnedTeam}
          onTogglePinTeam={onTogglePinTeam}
          emblemManifest={emblemManifest}
        />

        {summary && (
          <>
            {/* 선택 팀 시즌 요약 스트립 + 팀 타이틀 배지 스트립 */}
            <section
              ref={detailRef}
              data-testid="team-season-strip"
              className="bg-card border border-line rounded-2xl p-3 sm:p-4 space-y-2.5 scroll-mt-4 sm:scroll-mt-14"
            >
              {/* 시즌 요약 헤더 — 선택 팀 로고 + 팀명 + 리그 부제 / 오른쪽 전체 비교 점프(32팀 비교표는 로스터 아래·탭 맨 하단) */}
              <div className="flex items-center justify-between gap-2" data-testid="team-summary-header">
                <div className="flex items-center gap-2.5 min-w-0">
                  <TeamEmblem name={summary.team} manifest={emblemManifest} size={36} />
                  <div className="min-w-0">
                    <h2
                      data-testid="team-summary-name"
                      className="text-[15px] sm:text-base font-black text-white leading-tight truncate"
                      title={summary.team}
                    >
                      {summary.team}
                    </h2>
                    <p data-testid="team-summary-sub" className="text-[11px] font-bold text-ink-3 leading-tight truncate">
                      {divisionKey} · 시즌 요약
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="team-power-jump-compare"
                  aria-label="전체 팀 비교표로 바로가기"
                  onClick={() =>
                    compareRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                  className="shrink-0 inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-line/70 bg-card-2 px-2.5 text-[11px] font-bold text-brand-soft whitespace-nowrap touch-manipulation transition-colors hover:bg-white/[0.06] hover:text-white active:scale-[0.98] motion-reduce:active:scale-100"
                >
                  전체 비교 ↓
                </button>
              </div>

              {/* 이 팀의 승인된 운영진이면 최상단에 큰 2버튼 퀵바(오더지 쓰기 · 팀원 초대) 바로 노출 */}
              {activeTeam && onOpenOfficerLineup && (() => {
                const matchedOfficer = officer.applications.find(
                  (a) => a.status === 'approved' && sameTeam({ name: a.teamName }, { name: activeTeam })
                );
                if (!matchedOfficer) return null;
                return (
                  <div
                    data-testid="team-view-officer-lineup"
                    className="space-y-2 rounded-xl border border-gold/55 bg-gold/10 p-2.5"
                  >
                    <p className="text-[13px] font-black text-gold">
                      ⚾ {activeTeam} 운영진 전용 메뉴
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenOfficerLineup(matchedOfficer, 'lineup')}
                        className="inline-flex min-h-[46px] items-center justify-center gap-1 rounded-xl bg-gold px-3 text-[14.5px] font-black text-[#0B1120] transition-[filter] hover:brightness-105 active:scale-[0.98]"
                      >
                        ⚾ 오더지 쓰기
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenOfficerLineup(matchedOfficer, 'members')}
                        className="inline-flex min-h-[46px] items-center justify-center gap-1 rounded-xl border border-gold/55 bg-[#0B1120]/70 px-3 text-[14.5px] font-black text-gold transition-colors hover:bg-gold/15 active:scale-[0.98]"
                      >
                        👥 팀원 초대
                      </button>
                    </div>
                  </div>
                );
              })()}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {/* 1. 승-패-무 · 승률 */}
                <div className="bg-card-2 rounded-xl px-2.5 py-2 min-w-0">
                  <p className="text-[11px] text-ink-3">시즌 성적</p>
                  <p
                    data-testid="team-strip-record"
                    className="text-sm sm:text-base font-black font-mono text-white tabular-nums whitespace-nowrap"
                  >
                    {formatTeamRecord(seasonStrip?.record)}
                  </p>
                  <p className="text-[11px] text-ink-2 tabular-nums whitespace-nowrap">
                    승률{' '}
                    <strong className="font-mono text-gold-soft">{formatWinPct(seasonStrip?.record?.winPct)}</strong>
                  </p>
                </div>
                {/* 2. 리그 내 Elo 순위 · 점수 (북원/영서 분리) */}
                <div className="bg-card-2 rounded-xl px-2.5 py-2 min-w-0">
                  <p className="text-[11px] text-ink-3 whitespace-nowrap">{divisionNorm} Elo 순위</p>
                  <p
                    data-testid="team-strip-elo"
                    className="text-sm sm:text-base font-black font-mono text-sky-300 tabular-nums whitespace-nowrap"
                  >
                    {seasonStrip?.elo ? `${seasonStrip.elo.rank}위` : '—'}
                    {seasonStrip?.elo && (
                      <span className="text-[11px] font-bold text-ink-3"> / {seasonStrip.elo.total}팀</span>
                    )}
                  </p>
                  <p className="text-[11px] text-ink-2 tabular-nums whitespace-nowrap">
                    Elo{' '}
                    <strong className="font-mono text-white">
                      {seasonStrip?.elo ? Math.round(seasonStrip.elo.elo) : '—'}
                    </strong>
                  </p>
                </div>
                {/* 3. 최근 5경기 흐름 */}
                <div className="bg-card-2 rounded-xl px-2.5 py-2 min-w-0">
                  <p className="text-[11px] text-ink-3">최근 5경기</p>
                  <div className="h-6 flex items-center">{renderForm5(seasonStrip?.form5)}</div>
                  <p className="text-[11px] text-ink-3 whitespace-nowrap">
                    {seasonStrip?.form5 ? `최근 ${seasonStrip.form5.length}경기` : '기록 없음'}
                  </p>
                </div>
                {/* 4. 경기당 평균 득점 / 실점 */}
                <div className="bg-card-2 rounded-xl px-2.5 py-2 min-w-0">
                  <p className="text-[11px] text-ink-3 whitespace-nowrap">경기당 득점 / 실점</p>
                  <p
                    data-testid="team-strip-runs"
                    className="text-sm sm:text-base font-black font-mono text-white tabular-nums whitespace-nowrap"
                  >
                    {seasonStrip?.runs
                      ? `${seasonStrip.runs.rsPerG.toFixed(1)} / ${seasonStrip.runs.raPerG.toFixed(1)}`
                      : '—'}
                  </p>
                  <p className="text-[11px] text-ink-2 tabular-nums whitespace-nowrap">
                    {seasonStrip?.runs ? `${seasonStrip.runs.games}경기 기준` : '시즌 데이터 없음'}
                  </p>
                </div>
              </div>

              {/* 팀 타이틀 배지 스트립 — 수비 안정도 아코디언에서 승격 */}
              {activeDefense && activeDefense.titles.length > 0 && (
                <div
                  data-testid="team-title-strip"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <span className="text-[11px] font-bold text-amber-300 whitespace-nowrap">🏅 팀 타이틀</span>
                  {activeDefense.titles.map((tl: string) => (
                    <span
                      key={tl}
                      className="inline-flex min-h-[28px] items-center px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-400/35 text-[11px] font-bold text-amber-200 leading-tight whitespace-nowrap"
                    >
                      {tl}
                    </span>
                  ))}
                  {activeDefense.totalTitleCount > activeDefense.titles.length && (
                    <span className="inline-flex min-h-[28px] items-center px-2 py-1 rounded-lg bg-card-2 border border-line/70 text-[11px] font-bold text-ink-3 tabular-nums whitespace-nowrap">
                      외 역대 {activeDefense.totalTitleCount - activeDefense.titles.length}회
                    </span>
                  )}
                </div>
              )}

              {/* 미승인 사용자에게만 조용한 권한 신청 1줄 안내 (이미 승인된 운영진에게는 숨김) */}
              {activeTeam && onOpenOfficerApply && !officer.approved && (
                <div className="pt-1 border-t border-line/60">
                  <button
                    type="button"
                    data-testid="team-view-officer-apply"
                    onClick={() => onOpenOfficerApply(activeTeam)}
                    className="inline-flex min-h-[38px] w-full items-center justify-center rounded-lg px-2 text-center text-[12px] leading-snug font-bold text-ink-3 transition-colors hover:text-slate-200"
                  >
                    이 팀의 감독·단장이신가요? · 오더지·알림 권한 신청 →
                  </button>
                </div>
              )}
            </section>

            {/* 3줄 스카우팅 카드 — 무기 1 · 약점 1 · 핵심 선수 TOP 2 */}
            <section
              data-testid="team-scouting-card"
              className="bg-card border border-line rounded-2xl p-3 sm:p-4 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
                  <h2 className="text-sm font-extrabold text-white">3줄 스카우팅</h2>
                </div>
                <span className="text-[11px] text-ink-3 whitespace-nowrap">{divisionNorm} 리그 평균 대비</span>
              </div>
              <ul className="space-y-1.5">
                <li className="flex items-start gap-2 text-xs" data-testid="scout-weapon">
                  <span className="shrink-0 inline-flex items-center h-5 px-1.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10.5px] font-bold text-emerald-300 leading-none">
                    무기
                  </span>
                  {edgeReport.weapon ? (
                    <span className="text-ink-2 leading-relaxed tabular-nums">
                      <strong className="text-white">
                        {edgeReport.weapon.label} {edgeReport.weapon.valueText}
                      </strong>{' '}
                      · 리그 평균 {edgeReport.weapon.avgText} 대비{' '}
                      <strong className={edgeReport.weapon.z >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                        {edgeReport.weapon.gapText}
                      </strong>
                    </span>
                  ) : (
                    <span className="text-ink-3">비교할 지표 데이터가 없습니다</span>
                  )}
                </li>
                <li className="flex items-start gap-2 text-xs" data-testid="scout-weakness">
                  {edgeReport.weakness ? (
                    <>
                      <span className="shrink-0 inline-flex items-center h-5 px-1.5 rounded bg-rose-500/15 border border-rose-500/35 text-[10.5px] font-bold text-rose-300 leading-none">
                        약점
                      </span>
                      <span className="text-ink-2 leading-relaxed tabular-nums">
                        <strong className="text-white">
                          {edgeReport.weakness.label} {edgeReport.weakness.valueText}
                        </strong>{' '}
                        · 리그 평균 {edgeReport.weakness.avgText} 대비{' '}
                        <strong className={edgeReport.weakness.z <= 0 ? 'text-rose-300' : 'text-emerald-300'}>
                          {edgeReport.weakness.gapText}
                        </strong>
                      </span>
                    </>
                  ) : edgeReport.all.length > 0 ? (
                    <>
                      <span className="shrink-0 inline-flex items-center h-5 px-1.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10.5px] font-bold text-emerald-200/80 leading-none">
                        안정
                      </span>
                      <span className="text-ink-2 leading-relaxed" data-testid="scout-no-weakness">
                        뚜렷한 약점 없음 · 리그 평균을 밑도는 지표가 없습니다
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="shrink-0 inline-flex items-center h-5 px-1.5 rounded bg-rose-500/15 border border-rose-500/35 text-[10.5px] font-bold text-rose-300 leading-none">
                        약점
                      </span>
                      <span className="text-ink-3">비교할 지표 데이터가 없습니다</span>
                    </>
                  )}
                </li>
                <li className="flex items-start gap-2 text-xs" data-testid="scout-targets">
                  <span className="shrink-0 inline-flex items-center h-5 px-1.5 rounded bg-amber-500/15 border border-amber-400/35 text-[10.5px] font-bold text-amber-300 leading-none">
                    핵심
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 tabular-nums">
                    {summary.topBatter ? (
                      <button
                        type="button"
                        onClick={() => onOpenPlayer(summary.topBatter.player.id, 'BATTER')}
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-amber-300 transition-colors cursor-pointer"
                      >
                        <span className="text-[11px] text-ink-3">타자</span>
                        <strong className="text-white">{summary.topBatter.player.name}</strong>
                        <span className="font-mono text-[11px] text-ink-2">OPS {formatRate(summary.topBatter.stats.ops)}</span>
                      </button>
                    ) : (
                      <span className="text-ink-3">타자 —</span>
                    )}
                    <span aria-hidden="true" className="text-ink-3/60">·</span>
                    {summary.topPitcher ? (
                      <button
                        type="button"
                        onClick={() => onOpenPlayer(summary.topPitcher.player.id, 'PITCHER')}
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-amber-300 transition-colors cursor-pointer"
                      >
                        <span className="text-[11px] text-ink-3">투수</span>
                        <strong className="text-white">{summary.topPitcher.player.name}</strong>
                        <span className="font-mono text-[11px] text-ink-2">
                          ERA {summary.topPitcher.stats.eraSafe == null ? '—' : summary.topPitcher.stats.eraSafe.toFixed(2)}
                        </span>
                      </button>
                    ) : (
                      <span className="text-ink-3">투수 —</span>
                    )}
                  </span>
                </li>
              </ul>
            </section>

            {/* 매치업 프리뷰 (상대 팀 비교) — 역대 상대전적·최근 5경기·시즌 전력 비교·상대 주의 선수 */}
            <TeamMatchupCard
              team={summary.team}
              teamClubId={matchupTeamKey ? h2h?.teams?.[matchupTeamKey]?.clubId : undefined}
              opponent={matchupOpponent}
              opponents={matchupOpponents}
              record={matchupRecord}
              teamStats={teamMatchupStats}
              opponentStats={opponentMatchupStats}
              keyPlayers={matchupKeyPlayers}
              seasonLabel={activeYear === 'ALL' ? '원주 리그 통산' : `${activeYear} 시즌`}
              opponentSeasonAvailable={Boolean(opponentSummary)}
              loading={h2hLoading || (!h2h && !h2hFailed)}
              emblemManifest={emblemManifest}
              onSelectOpponent={(opponent) => {
                if (matchupTeamKey) setMatchupPick({ team: matchupTeamKey, opponent });
              }}
              onOpenPlayer={onOpenPlayer}
              onNeedData={requestMatchupData}
            />

            {/* 팀 헤더 & 2열 대칭 요약 — 공격력 | 팀 마운드 (v2) */}
            <section data-testid="team-power-duo" className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
              {/* 공격력 */}
              <div className="bg-card rounded-2xl p-3 sm:p-5 space-y-2.5 sm:space-y-3 min-w-0">
                <div className="flex items-start sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Flame className="w-4 h-4 text-amber-400 shrink-0" />
                    <h2 className="text-base font-bold text-white leading-snug">
                      {summary.team} <span className="whitespace-nowrap">공격력</span>
                    </h2>
                  </div>
                  <div className="shrink-0">
                    <DivisionChip league={summary.league} groupCode={summary.leagueGroupCode} />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-card-2 rounded-lg p-2 sm:p-2.5">
                    <p className="text-[11px] text-ink-3">팀 타율</p>
                    <p className="text-base font-black font-mono text-white tabular-nums">
                      {formatRate(summary.teamBatting.avg)}
                    </p>
                  </div>
                  <div className="bg-card-2 rounded-lg p-2 sm:p-2.5">
                    <p className="text-[11px] text-ink-3 inline-flex items-center justify-center gap-1">
                      팀 OPS
                      <HelpTip text="팀 타자들의 출루율 + 장타율을 합친 종합 공격력입니다. 높을수록 점수를 많이 냅니다." label="팀 OPS 설명" />
                    </p>
                    <p className="text-base font-black font-mono text-amber-300 tabular-nums">
                      {summary.teamBatting.ops.toFixed(3)}
                    </p>
                  </div>
                  <div className="bg-card-2 rounded-lg p-2 sm:p-2.5">
                    <p className="text-[11px] text-ink-3 inline-flex items-center justify-center gap-1">
                      wRC+<span className="hidden sm:inline">(추정)</span>
                      <HelpTip text="연도·리그 평균을 100으로 놓고 팀 타선의 득점 생산력을 비교한 추정치입니다. 121이면 리그 평균보다 21% 더 많이 생산했습니다." label="wRC+ 설명" />
                    </p>
                    <p className="text-base font-black font-mono text-brand-soft tabular-nums">
                      {summary.teamBatting.wrcPlus == null ? '—' : Math.round(summary.teamBatting.wrcPlus)}
                    </p>
                  </div>
                </div>
                {(() => {
                  const bat = summary.teamBatting;
                  const hasHrSplit = (bat.hrOtf != null || bat.hrG != null) && bat.hr > 0;
                  const hrDetail = hasHrSplit
                    ? ` (장외 ${bat.hrOtf ?? 0} · G ${bat.hrG ?? 0}${
                        bat.hrUnclassified > 0 ? ` · 미분류 ${bat.hrUnclassified}` : ''
                      })`
                    : '';
                  return (
                    <div className="space-y-1">
                      <p
                        data-testid="team-attack-baseline"
                        className="text-[11px] text-ink-2 tabular-nums flex flex-wrap items-center gap-x-1 gap-y-0.5"
                      >
                        <span className="whitespace-nowrap">안타 {bat.h.toLocaleString()}</span>
                        <span aria-hidden="true" className="text-ink-3/60">·</span>
                        <span className="whitespace-nowrap">홈런 {bat.hr}{hrDetail}</span>
                        <span aria-hidden="true" className="text-ink-3/60">·</span>
                        <span className="whitespace-nowrap">득점 {bat.r.toLocaleString()}</span>
                        <span aria-hidden="true" className="text-ink-3/60">·</span>
                        <span className="whitespace-nowrap">도루 {bat.sb}</span>
                        {summary.teamGames ? (
                          <>
                            <span aria-hidden="true" className="text-ink-3/60">·</span>
                            <span className="whitespace-nowrap">팀 경기 {summary.teamGames}</span>
                          </>
                        ) : null}
                      </p>
                      {top3Dependency && (
                        <div data-testid="team-top3-dependency" className="text-[11px] text-ink-2 tabular-nums space-y-0.5">
                          <p className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
                            <span className="font-bold text-brand-soft whitespace-nowrap">타선 상위 3인 의존도</span>
                            <span className="whitespace-nowrap">
                              안타{' '}
                              <strong className="text-white">
                                {top3Dependency.hitsShare == null
                                  ? '—'
                                  : `${(top3Dependency.hitsShare * 100).toFixed(1)}%`}
                              </strong>
                            </span>
                            <span aria-hidden="true" className="text-ink-3/60">·</span>
                            <span className="whitespace-nowrap">
                              타점{' '}
                              <strong className="text-white">
                                {top3Dependency.rbiShare == null
                                  ? '—'
                                  : `${(top3Dependency.rbiShare * 100).toFixed(1)}%`}
                              </strong>
                            </span>
                            <span className="inline-flex items-center h-4 px-1.5 rounded bg-card-2 border border-line/70 text-[10px] font-bold text-amber-300 whitespace-nowrap">
                              {top3Dependency.tag}
                            </span>
                            <HelpTip
                              text="팀 전체 안타·타점 중 안타 상위 3명의 점유율입니다. 안타 점유율 40% 이상은 상위 3인 의존형, 33% 이하는 분산형으로 표시합니다."
                              label="타선 상위 3인 의존도 설명"
                              align="left"
                            />
                          </p>
                          {top3Dependency.top.length > 0 && (
                            <p className="text-[11px] text-ink-3 whitespace-nowrap overflow-hidden text-ellipsis">
                              {top3Dependency.top.map((p, i) => `#${i + 1} ${p.name}`).join(' · ')}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* 마운드 */}
              <div className="bg-card rounded-2xl p-3 sm:p-5 space-y-2.5 sm:space-y-3 min-w-0">
                <div className="flex items-start sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
                    <h2 className="text-base font-bold text-white leading-snug whitespace-nowrap">팀 마운드</h2>
                  </div>
                  <div className="shrink-0">
                    <Pill>{summary.pitcherRoster.length}명 등판</Pill>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-card-2 rounded-lg p-2 sm:p-2.5">
                    <p className="text-[11px] text-ink-3 inline-flex items-center justify-center gap-1">
                      ERA({eraBasis}이닝)
                      <HelpTip text={`${eraBasis}이닝 기준 평균 자책점입니다. 낮을수록 실점을 적게 내주는 좋은 마운드입니다.`} label="ERA 설명" />
                    </p>
                    <p className="text-base font-black font-mono text-brand-soft tabular-nums">
                      {summary.teamPitching.eraSafe == null ? '—' : summary.teamPitching.eraSafe.toFixed(2)}
                    </p>
                  </div>
                  <div className="bg-card-2 rounded-lg p-2 sm:p-2.5">
                    <p className="text-[11px] text-ink-3 inline-flex items-center justify-center gap-1">
                      WHIP
                      <HelpTip text="1이닝당 안타와 볼넷으로 내보낸 주자 수입니다. 낮을수록 주자를 적게 쌓아 안정적입니다." label="WHIP 설명" />
                    </p>
                    <p className="text-base font-black font-mono text-white tabular-nums">
                      {summary.teamPitching.whipSafe == null ? '—' : summary.teamPitching.whipSafe.toFixed(2)}
                    </p>
                  </div>
                  <div className="bg-card-2 rounded-lg p-2 sm:p-2.5">
                    <p className="text-[11px] text-ink-3 inline-flex items-center justify-center gap-1">
                      FIP(참고)
                      <HelpTip text="홈런·볼넷·사구·탈삼진만으로 계산한 수비 무관 투구 실력입니다. 수비·실책 운을 뺀 값으로 낮을수록 좋습니다." label="FIP 설명" />
                    </p>
                    <p className="text-base font-black font-mono text-amber-300 tabular-nums">
                      {summary.teamPitching.fip == null ? '—' : summary.teamPitching.fip.toFixed(2)}
                    </p>
                  </div>
                </div>
                {(() => {
                  const tp = summary.teamPitching;
                  return (
                    <div className="space-y-1">
                      <p
                        data-testid="team-mound-usage"
                        className="text-[11px] text-ink-2 tabular-nums flex flex-wrap items-center gap-x-1 gap-y-0.5"
                      >
                        <span className="whitespace-nowrap">총 {tp.ipDisplay}이닝</span>
                        <span aria-hidden="true" className="text-ink-3/60">·</span>
                        <span className="whitespace-nowrap">탈삼진 {tp.so}</span>
                        <span aria-hidden="true" className="text-ink-3/60">·</span>
                        <span className="whitespace-nowrap">볼넷 {tp.bb}</span>
                        {mountUsage?.top3Share != null && (
                          <>
                            <span aria-hidden="true" className="text-ink-3/60">·</span>
                            <span className="whitespace-nowrap">
                              상위 3인 이닝 <strong className="text-white">{(mountUsage.top3Share * 100).toFixed(1)}%</strong>
                            </span>
                          </>
                        )}
                        <span aria-hidden="true" className="text-ink-3/60">·</span>
                        <span className="whitespace-nowrap">
                          팀 K/BB <strong className="text-white">{mountUsage?.kbbText ?? '—'}</strong>
                        </span>
                      </p>
                      {defenseLeak && (
                        <p
                          data-testid="team-defense-leak"
                          className="text-[11px] text-ink-2 tabular-nums flex flex-wrap items-center gap-x-1 gap-y-0.5"
                        >
                          <span className="font-bold whitespace-nowrap text-ink-3">수비 누수</span>
                          <span className="whitespace-nowrap">
                            <strong
                              className={
                                defenseLeak.level === 'high'
                                  ? 'text-rose-300'
                                  : defenseLeak.level === 'low'
                                    ? 'text-emerald-300'
                                    : 'text-amber-300'
                              }
                            >
                              {defenseLeak.leak >= 0 ? '+' : '−'}
                              {Math.abs(defenseLeak.leak).toFixed(2)}
                            </strong>
                          </span>
                          <span className="whitespace-nowrap text-ink-3">
                            RA {defenseLeak.ra7.toFixed(2)} vs ERA {defenseLeak.era.toFixed(2)}
                          </span>
                          <span aria-hidden="true" className="text-ink-3/60">·</span>
                          <span className="whitespace-nowrap text-ink-3">비자책 {defenseLeak.unearned}점</span>
                          <HelpTip
                            text="수비 누수 = 7이닝 환산 실점(RA) − ERA. 마운드 ERA 는 좋은데 실책·비자책으로 실점이 더 큰 정도를 보여줍니다. +1.0 이상이면 수비 누수가 큰 편입니다."
                            label="수비 누수 설명"
                            align="left"
                          />
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>
            </section>

            {/* 팀 진단 리포트 & 스페셜리스트 */}
            {(() => {
              const qualBat = summary.batterRoster.filter((r: any) => r.stats.pa >= 10);
              const batPool = qualBat.length > 0 ? qualBat : summary.batterRoster;
              const obpKing = [...batPool].sort((a, b) => b.stats.obp - a.stats.obp || b.stats.pa - a.stats.pa)[0];
              const slgKing = [...batPool].sort((a, b) => b.stats.slg - a.stats.slg || b.stats.pa - a.stats.pa)[0];
              const sbKing = [...summary.batterRoster]
                .filter((r: any) => (r.stats.sb || 0) > 0)
                .sort((a, b) => b.stats.sb - a.stats.sb || b.stats.pa - a.stats.pa)[0];
              const ipKing = [...summary.pitcherRoster]
                .filter((r: any) => r.stats.outs > 0)
                .sort((a, b) => b.stats.outs - a.stats.outs)[0];

              const specialists = [
                obpKing && {
                  role: '출루왕',
                  player: obpKing.player,
                  type: 'BATTER' as const,
                  metric: `출루율 ${formatRate(obpKing.stats.obp)}`,
                  sub: `${obpKing.stats.pa}타석`
                },
                slgKing && {
                  role: '장타왕',
                  player: slgKing.player,
                  type: 'BATTER' as const,
                  metric: `장타율 ${formatRate(slgKing.stats.slg)}`,
                  sub: `${slgKing.stats.hr}홈런 · ${slgKing.stats.d2} 2루타`
                },
                sbKing && {
                  role: '도루왕',
                  player: sbKing.player,
                  type: 'BATTER' as const,
                  metric: `${sbKing.stats.sb}도루`,
                  sub: `${sbKing.stats.pa}타석`
                },
                ipKing && {
                  role: '이닝이터',
                  player: ipKing.player,
                  type: 'PITCHER' as const,
                  metric: `${formatInnings(ipKing.stats.outs)}이닝`,
                  sub: ipKing.stats.eraSafe != null ? `ERA ${ipKing.stats.eraSafe.toFixed(2)}` : `${ipKing.stats.g}경기`
                }
              ].filter(Boolean) as {
                role: string;
                player: any;
                type: 'BATTER' | 'PITCHER';
                metric: string;
                sub: string;
              }[];

              const specialistsSummary = `${specialists
                .slice(0, 2)
                .map((sp) => `${sp.role} ${sp.player.name}`)
                .join(' · ')}${specialists.length > 2 ? ` 외 ${specialists.length - 2}명` : ''}`;

              const diagOfficial = [
                officialOff ? `공식 공격 ${officialOff.rank}위` : null,
                officialDef ? `수비 ${officialDef.rank}위` : null
              ].filter(Boolean);
              const diagSummary = diagOfficial.length > 0 ? diagOfficial.join(' · ') : '상세 지표 보기';

              return (
                <section ref={healthRef} data-testid="team-diagnosis-section" className="bg-card border border-line rounded-2xl p-2.5 sm:p-5 sm:space-y-4">
                  {/* 헤더 1줄 — 기본 접힘. 탭하면 상세 리포트 펼침 */}
                  <button
                    type="button"
                    data-testid="team-diagnosis-toggle"
                    aria-expanded={diagnosisOpen}
                    aria-controls="team-diagnosis-body"
                    onClick={() => setDiagnosisOpen((v) => !v)}
                    className="w-full min-h-[44px] flex items-center justify-between gap-2 rounded-xl px-1.5 sm:px-0 text-left touch-manipulation transition-colors hover:bg-white/[0.03] active:scale-[0.995] motion-reduce:active:scale-100"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <TrendingUp className="w-4 h-4 text-sky-400 shrink-0" />
                      <span className="text-sm font-extrabold text-white whitespace-nowrap">팀 진단 리포트</span>
                    </span>{' '}
                    <span className="flex items-center gap-1 min-w-0">
                      <span
                        data-testid="team-diagnosis-summary"
                        className="text-[11.5px] font-bold text-ink-2 truncate tabular-nums"
                      >
                        {diagSummary}
                      </span>
                      <ChevronDown
                        data-testid="team-diagnosis-chevron"
                        className={`w-4 h-4 shrink-0 text-ink-3 transition-transform duration-200 ${diagnosisOpen ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </span>
                  </button>

                  {diagnosisOpen && (
                  <div id="team-diagnosis-body" data-testid="team-diagnosis-body" className="mt-2.5 sm:mt-0 space-y-3 sm:space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-bold text-ink-3">리그 평균 대비 강점 · 보완 지표</p>
                    {activePower && activePower.srs != null && (
                      <span className="flex min-h-[30px] items-center gap-1 rounded-lg bg-card-2 border border-line px-2 text-[11px] text-ink-2 font-mono tabular-nums whitespace-nowrap">
                        SRS {activePower.srs >= 0 ? `+${activePower.srs.toFixed(2)}` : activePower.srs.toFixed(2)}
                        <HelpTip text="전력 보정 득실(SRS)입니다. 경기당 득점−실점을 상대 팀 전력과 경기 수까지 보정한 값으로, +이면 상대보다 평균적으로 더 많이 이겼다는 뜻입니다." label="SRS 전력 보정 득실 설명" align="left" />
                      </span>
                    )}
                  </div>

                  {/* 통합 팀 진단 리포트 — 강점 / 보완 (지표 수치·리그 평균 격차만, 일반론 조언 없음) */}
                  <div data-testid="team-diagnosis-report" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-card-2 rounded-xl p-3 space-y-2 min-w-0">
                      <p className="text-[11px] font-bold text-emerald-300 inline-flex items-center gap-1">
                        <Zap className="w-3.5 h-3.5" />강점
                      </p>
                      {edgeReport.strengths.length > 0 ? (
                        <ul className="space-y-1.5">
                          {edgeReport.strengths.slice(0, 2).map((e) => (
                            <li key={e.key} className="text-xs" data-testid="diagnosis-strength-item">
                              <span className="font-bold text-white">{e.title}</span>
                              <p className="text-[11px] text-ink-2 mt-0.5 leading-relaxed tabular-nums">{e.detail}</p>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[11px] text-ink-3">리그 평균을 뚜렷하게 웃도는 지표가 없습니다.</p>
                      )}
                    </div>
                    <div className="bg-card-2 rounded-xl p-3 space-y-2 min-w-0">
                      <p className="text-[11px] font-bold text-rose-300 inline-flex items-center gap-1">
                        <Shield className="w-3.5 h-3.5" />보완
                      </p>
                      {edgeReport.weaknesses.length > 0 ? (
                        <ul className="space-y-1.5">
                          {edgeReport.weaknesses.slice(0, 2).map((e) => (
                            <li key={e.key} className="text-xs" data-testid="diagnosis-weakness-item">
                              <span className="font-bold text-white">{e.title}</span>
                              <p className="text-[11px] text-ink-2 mt-0.5 leading-relaxed tabular-nums">{e.detail}</p>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[11px] text-ink-3">리그 평균을 밑도는 뚜렷한 지표가 없습니다.</p>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const yrNum = Number(activeYear);
                    if (!officialRanks || !Number.isFinite(yrNum) || !divOfLeague) return null;
                    const lgNorm = divOfLeague;
                    const offRows = (officialRanks.offense || []).filter((r: any) => r.season === yrNum && r.league_norm === lgNorm);
                    const defRows = (officialRanks.defense || []).filter((r: any) => r.season === yrNum && r.league_norm === lgNorm);
                    const cl = findClubLineage(summary.team);
                    const match = (rows: any[]) =>
                      rows.find((r: any) => (cl ? String(r.club_id) === String(cl.club_id) : r.team === summary.team)) ||
                      rows.find((r: any) => r.team === summary.team) ||
                      null;
                    const off = match(offRows);
                    const def = match(defRows);
                    if (!off && !def) return null;
                    const rs = off?.stats?.r;
                    const ra = def?.stats?.r;
                    const pyth = rs > 0 && ra > 0 ? Math.pow(rs, 1.83) / (Math.pow(rs, 1.83) + Math.pow(ra, 1.83)) : null;
                    const champs = cl?.championships || [];
                    const runners = cl?.runnerUps || [];
                    return (
                      <div className="grid grid-cols-2 gap-2 text-[11.5px]" data-team-title-grid>
                        {off && (
                          <div className="flex min-h-[44px] items-center justify-between gap-1.5 rounded-lg bg-amber-500/10 border border-amber-400/30 px-2.5 py-1.5">
                            <span className="text-[10.5px] font-bold text-amber-200/80 whitespace-nowrap">공식 공격</span>
                            <span className="font-mono font-black text-amber-200 tabular-nums whitespace-nowrap">
                              {off.rank}위<span className="text-[10px] font-bold opacity-75"> / {offRows.length}팀</span>
                            </span>
                          </div>
                        )}
                        {def && (
                          <div className="flex min-h-[44px] items-center justify-between gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-400/30 px-2.5 py-1.5">
                            <span className="text-[10.5px] font-bold text-emerald-200/80 whitespace-nowrap">공식 수비</span>
                            <span className="font-mono font-black text-emerald-200 tabular-nums whitespace-nowrap">
                              {def.rank}위<span className="text-[10px] font-bold opacity-75"> / {defRows.length}팀</span>
                            </span>
                          </div>
                        )}
                        {pyth != null && (
                          <div
                            className="flex min-h-[44px] items-center justify-between gap-1.5 rounded-lg bg-sky-500/10 border border-sky-400/30 px-2.5 py-1.5"
                            title={`득점 ${rs} · 실점 ${ra} → 득점^1.83 / (득점^1.83 + 실점^1.83)`}
                          >
                            <span className="text-[10.5px] font-bold text-sky-200/80 whitespace-nowrap inline-flex items-center gap-1">
                              피타고리안
                              <HelpTip text="득점과 실점만으로 계산한 기대 승률입니다(득점^1.83 ÷ (득점^1.83 + 실점^1.83)). 실제 승률보다 높으면 운이 나빴다고 봅니다." label="피타고리안 기대승률 설명" align="left" />
                            </span>
                            <span className="font-mono font-black text-sky-200 tabular-nums whitespace-nowrap">{(pyth * 100).toFixed(1)}%</span>
                          </div>
                        )}
                        {(champs.length > 0 || runners.length > 0) && (
                          <div
                            className="flex min-h-[44px] min-w-0 flex-wrap items-center justify-between gap-x-1.5 gap-y-0.5 rounded-lg bg-amber-400/15 border border-amber-400/40 px-2 sm:px-2.5 py-1.5"
                            title={
                              (champs.length ? `우승: ${champs.map((c: any) => `${c.season} ${c.label}`).join(', ')}` : '') +
                              (runners.length ? ` / 준우승: ${runners.map((c: any) => `${c.season} ${c.label}`).join(', ')}` : '')
                            }
                          >
                            <span className="text-[10.5px] font-bold text-amber-100/85 whitespace-nowrap">🏆 우승·준우승</span>
                            <span className="font-mono text-xs sm:text-sm font-black text-amber-100 tabular-nums whitespace-nowrap ml-auto">
                              {champs.length}회 · {runners.length}회
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {(() => {
                    const myDef = activeDefense;
                    if (!myDef) return null;
                    const de = myDef.entry;
                    const lgZero = gameMl?.errorAnalytics?.leagueCurve?.find((c) => c.key === '0');
                    const lgThree = gameMl?.errorAnalytics?.leagueCurve?.find((c) => c.key === '3+');
                    const defSummary =
                      [
                        de ? `경기당 실책 ${de.ePerG.toFixed(2)}` : null,
                        de?.zeroErrWinPct != null ? `무실책 승률 ${de.zeroErrWinPct.toFixed(0)}%` : null
                      ]
                        .filter(Boolean)
                        .join(' · ') || myDef.titles[0] || '실책 추이 보기';
                    return (
                      <AccordionSection
                        title="수비 안정도 · 실책 승률 민감도"
                        icon={<Shield className="w-3.5 h-3.5 text-emerald-400" />}
                        summary={defSummary}
                        size="sm"
                        tone="canvas"
                        testId="team-defense-accordion"
                        bodyClassName="px-3 sm:px-4 pt-3 pb-3.5 space-y-3"
                      >
                        {de && (
                          <div className="space-y-2.5">
                            {lgZero && lgThree && (
                              <p className="text-[11px] text-ink-3">
                                원주 평균: 무실책 승률 <strong className="text-emerald-300">{lgZero.winPct}%</strong> vs 3실책+{' '}
                                <strong className="text-rose-300">{lgThree.winPct}%</strong>
                              </p>
                            )}

                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                              <div className="bg-card-2 rounded-lg p-2">
                                <p className="text-[11px] text-ink-3">경기당 실책</p>
                                <p className="text-sm font-black font-mono text-white tabular-nums">{de.ePerG.toFixed(2)}</p>
                                <p className="text-[11px] font-mono text-ink-3">{de.g}경기 총 {de.e}개</p>
                              </div>
                              <div className="bg-card-2 rounded-lg p-2">
                                <p className="text-[11px] text-ink-3">무실책 경기 승률</p>
                                <p className="text-sm font-black font-mono text-emerald-300 tabular-nums">
                                  {de.zeroErrWinPct != null ? `${de.zeroErrWinPct.toFixed(0)}%` : '—'}
                                </p>
                                <p className="text-[11px] font-mono text-ink-3">
                                  {de.zeroErrW}승 {de.zeroErrG - de.zeroErrW}패 ({de.zeroErrG}G)
                                </p>
                              </div>
                              <div className="bg-card-2 rounded-lg p-2">
                                <p className="text-[11px] text-ink-3">상대 실책 유발</p>
                                <p className="text-sm font-black font-mono text-amber-300 tabular-nums">
                                  {de.roeForcedPerG.toFixed(2)}/G
                                </p>
                                <p className="text-[11px] font-mono text-ink-3">총 {de.roeForced}회 출루</p>
                              </div>
                              <div className="bg-card-2 rounded-lg p-2">
                                <p className="text-[11px] text-ink-3">병살타 처리</p>
                                <p className="text-sm font-black font-mono text-sky-300 tabular-nums">
                                  {de.dpPerG.toFixed(2)}/G
                                </p>
                                <p className="text-[11px] font-mono text-ink-3">총 {de.dpTurned}개</p>
                              </div>
                              <div className="bg-card-2 rounded-lg p-2 col-span-2 sm:col-span-1">
                                <p className="text-[11px] text-ink-3">비자책 실점 비중</p>
                                <p className="text-sm font-black font-mono text-brand-soft tabular-nums">
                                  {de.unearnedPct != null ? `${de.unearnedPct.toFixed(1)}%` : '—'}
                                </p>
                                <p className="text-[11px] font-mono text-ink-3">
                                  {de.throwPct != null ? `송구실책 ${de.throwPct.toFixed(0)}%` : '투수 실점 기준'}
                                </p>
                              </div>
                            </div>

                                                        {(() => {
                              const posCounts = (de as any).posCountsKo ?? de.posCounts;
                              const chips = buildPositionErrorChips(posCounts);
                              if (chips.length === 0) return null;
                              return (
                                <div data-testid="team-position-error-chips" className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-2">
                                  <span className="text-ink-3">포지션별 실책</span>
                                  {chips.map((c) => (
                                    <span
                                      key={c.pos}
                                      data-state={c.state}
                                      className={`px-2 py-0.5 rounded border font-mono text-[11px] ${
                                        c.state === 'zero'
                                          ? 'opacity-40 bg-card-2 border-line/60'
                                          : c.state === 'max'
                                            ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                                            : 'bg-card-2 border-line/60'
                                      }`}
                                    >
                                      {c.pos} <strong className={c.state === 'max' ? 'text-amber-100' : 'text-white'}>{c.count}</strong>
                                    </span>
                                  ))}
                                </div>
                              );
                            })()}                          </div>
                        )}
                      </AccordionSection>
                    );
                  })()}

                  {(() => {
                    const myRel = resolveTeamReliance(summary.team);
                    if (!myRel) return null;
                    const relSummary =
                      [myRel.balanceTag, `균형도 ${myRel.entropyPct.toFixed(1)}%`, myRel.topCore?.[0] ? myRel.topCore[0].name : null]
                        .filter(Boolean)
                        .join(' · ');
                    return (
                      <AccordionSection
                        title={`${activeYear} 핵심 전력 기여 · 타선 분산도`}
                        icon={<Sparkles className="w-3.5 h-3.5 text-brand-soft" />}
                        summary={relSummary}
                        size="sm"
                        tone="canvas"
                        testId="team-reliance-accordion"
                        bodyClassName="px-3 sm:px-4 pt-3 pb-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-ink-2 tabular-nums">
                            타선 분산 균형도 <strong className="text-white">{myRel.entropyPct.toFixed(1)}%</strong> ({myRel.g}경기)
                            <HelpTip
                              text="타석을 타순별로 얼마나 고르게 배분했는지 보여주는 지표입니다. 100%에 가까울수록 모든 타선이 균등하게 타석을 가집니다."
                              label="타선 분산 균형도 설명"
                              align="right"
                            />
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {myRel.topCore.map((c, idx) => (
                            <button
                              key={c.pid}
                              type="button"
                              onClick={() => onOpenPlayer(c.pid, 'BATTER')}
                              className="text-left bg-card-2 hover:bg-white/[0.06] border border-line/60 rounded-lg p-2.5 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-xs font-extrabold text-white truncate">
                                  #{idx + 1} {c.name}
                                </span>
                                <span className="text-[11px] font-mono font-bold text-emerald-300 shrink-0 tabular-nums">
                                  +{c.deltaR7.toFixed(2)}득점/G
                                </span>
                              </div>
                              <p className="text-[11px] font-mono text-ink-3 mt-0.5 tabular-nums">
                                합류 시 팀 7이닝 기여 · 출석률 {c.attPct}% ({c.pa}PA)
                              </p>
                            </button>
                          ))}
                        </div>
                        {gameMl?.teamReliance && (
                          <MethodologyDetails>
                            <p>
                              • 타선 분산 균형도: {activeYear} 시즌 정규 타순의 타석 비중을 Shannon 정규화 엔트로피(0~100%)로 나타냈습니다.
                              100%에 가까울수록 전 타선이 균등하게 타석을 가집니다.
                            </p>
                            <p>
                              • 합류 시 7이닝 기여: 해당 선수가 합류할 때 팀 7이닝 기대 득점이 얼마나 늘어나는지 마르코프 체인으로 계산한 값입니다.
                            </p>
                          </MethodologyDetails>
                        )}
                      </AccordionSection>
                    );
                  })()}

                    {specialists.length > 0 && (
                      <AccordionSection
                        title="스페셜리스트"
                        icon={<Users className="w-3.5 h-3.5 text-sky-300" />}
                        summary={specialistsSummary}
                        size="sm"
                        tone="canvas"
                        testId="team-specialists-accordion"
                      >
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                          {specialists.map((sp) => (
                            <button
                              key={sp.role}
                              type="button"
                              onClick={() => onOpenPlayer(sp.player.id, sp.type)}
                              className="text-left bg-card-2 hover:bg-white/[0.06] border border-line/70 rounded-xl p-3 transition-colors cursor-pointer"
                            >
                              <div className="text-[11px] font-bold text-sky-300">{sp.role}</div>
                              <div className="text-sm font-black text-white truncate mt-0.5">{sp.player.name}</div>
                              <div className="text-xs font-mono font-bold text-amber-300 tabular-nums mt-1">{sp.metric}</div>
                              <div className="text-[11px] text-ink-3 font-mono">{sp.sub}</div>
                            </button>
                          ))}
                        </div>
                      </AccordionSection>
                    )}
                  </div>
                  )}
                </section>
              );
            })()}

            {/* 타자 / 투수 로스터 — 모바일 [타자 N명 | 투수 M명] 1카드 탭 전환 · 데스크톱 lg 좌우 2열 */}
            <section data-testid="team-roster-section" className="space-y-2">
              {/* 모바일 세그먼트 탭 (lg 이상은 숨김) */}
              <div
                role="tablist"
                aria-label="로스터 선택"
                className="lg:hidden grid grid-cols-2 gap-1 rounded-xl border border-line/70 bg-card p-1"
              >
                <button
                  type="button"
                  role="tab"
                  id="roster-tab-batter"
                  aria-selected={rosterTab === 'batter'}
                  aria-controls="roster-panel-batter"
                  data-testid="roster-tab-batter"
                  onClick={() => setRosterTab('batter')}
                  className={`min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg text-[13px] font-bold touch-manipulation transition-colors ${
                    rosterTab === 'batter' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  타자 <strong className="font-mono tabular-nums">{summary.batterRoster.length}명</strong>
                </button>
                <button
                  type="button"
                  role="tab"
                  id="roster-tab-pitcher"
                  aria-selected={rosterTab === 'pitcher'}
                  aria-controls="roster-panel-pitcher"
                  data-testid="roster-tab-pitcher"
                  onClick={() => setRosterTab('pitcher')}
                  className={`min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg text-[13px] font-bold touch-manipulation transition-colors ${
                    rosterTab === 'pitcher' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  투수 <strong className="font-mono tabular-nums">{summary.pitcherRoster.length}명</strong>
                </button>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
              <div
                id="roster-panel-batter"
                role="tabpanel"
                aria-labelledby="roster-tab-batter"
                data-testid="roster-panel-batter"
                className={`bg-card rounded-xl overflow-hidden min-w-0 ${rosterTab === 'batter' ? '' : 'hidden lg:block'}`}
              >
                <div className="px-3 sm:px-4 py-2.5 bg-card-2 border-b border-line/70 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-white whitespace-nowrap">소속 타자 로스터</h3>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <div
                      role="group"
                      aria-label="타자 로스터 정렬"
                      className="inline-flex bg-card/70 border border-line/70 p-0.5 rounded-lg"
                    >
                      {([
                        ['tier', '티어순'],
                        ['pa', '타석순'],
                        ['ops', 'OPS순']
                      ] as const).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={batterSort === key}
                          data-testid={`batter-sort-${key}`}
                          onClick={() => setBatterSort(key)}
                          className={`h-7 px-2 rounded-md text-[11px] font-semibold whitespace-nowrap touch-manipulation transition-colors ${
                            batterSort === key ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <span className="text-xs text-ink-3 whitespace-nowrap">{summary.batterRoster.length}명</span>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm tabular-nums">
                    <thead className="sticky top-0 z-20 bg-card-2 border-b border-line text-[11px] text-ink-2 whitespace-nowrap">
                      <tr>
                        <th className="sticky-col left-0 py-2 px-2.5 sm:px-3">선수</th>
                        <th className="py-2 px-1.5 sm:px-2 text-center">티어</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">타석</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">타율</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">홈런</th>
                        <th className="py-2 px-2.5 sm:px-3 text-right">
                          <span className="inline-flex items-center gap-1">
                            OPS
                            <HelpTip text="출루율 + 장타율. 높을수록 강한 타자입니다." label="OPS 설명" align="right" />
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-canvas">
                      {(showAllBatters ? sortedBatters : sortedBatters.slice(0, ROSTER_PREVIEW)).map((r) => (
                        <tr
                          key={r.player.id}
                          {...rowActivateProps(() => onOpenPlayer(r.player.id, 'BATTER'), `${r.player.name} 선수 도감 열기`)}
                          className="hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-brand cursor-pointer transition-colors"
                        >
                          <td className="sticky-col sticky-col-edge left-0 py-2.5 px-2.5 sm:px-3 font-semibold text-white">
                            <span className="flex flex-col items-start gap-0.5">
                              <span className="block whitespace-nowrap" title={r.player.name}>{r.player.name}</span>
                              {regulationNear.batter[r.player.id] != null ? (
                                <span
                                  data-testid="regulation-near-batter"
                                  className="inline-flex items-center h-4 px-1 rounded bg-amber-500/15 border border-amber-400/40 text-[10px] font-bold text-amber-300 leading-none whitespace-nowrap tabular-nums"
                                >
                                  {formatRegulationBatterChip(regulationNear.batter[r.player.id])}
                                </span>
                              ) : (
                                isSmallSampleBatter(r) && (
                                  <span
                                    data-testid="small-sample-batter"
                                    title={`표본 부족 — 타자 ${MIN_BATTER_SAMPLE_PA}타석 미만은 대표·티어순 정렬에서 후순위로 둡니다.`}
                                    className="inline-flex items-center h-4 px-1 rounded bg-slate-700/40 border border-slate-600/70 text-[10px] font-semibold text-slate-300 leading-none whitespace-nowrap"
                                  >
                                    표본 부족
                                  </span>
                                )
                              )}
                            </span>
                          </td>
                          <td className="py-2.5 px-1.5 sm:px-2 text-center whitespace-nowrap"><TierBadge tier={r.tier} size="sm" /></td>
                          <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-ink-2 tabular-nums whitespace-nowrap">{r.stats.pa}</td>
                          <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-white tabular-nums whitespace-nowrap">{formatRate(r.stats.avg)}</td>
                          <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-amber-200 tabular-nums whitespace-nowrap">{r.stats.hr}</td>
                          <td className="py-2.5 px-2.5 sm:px-3 text-right font-mono font-bold text-amber-300 tabular-nums whitespace-nowrap">{r.stats.ops.toFixed(3)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {summary.batterRoster.length > ROSTER_PREVIEW && (
                  <button
                    type="button"
                    data-testid="team-batter-roster-more"
                    aria-expanded={showAllBatters}
                    onClick={() => setShowAllBatters((v) => !v)}
                    className="w-full h-11 border-t border-line/70 text-xs font-bold text-brand-soft hover:text-white hover:bg-white/[0.04] transition-colors"
                  >
                    {showAllBatters
                      ? '접기'
                      : `더보기 (+${summary.batterRoster.length - ROSTER_PREVIEW}명)`}
                  </button>
                )}
              </div>

              <div
                id="roster-panel-pitcher"
                role="tabpanel"
                aria-labelledby="roster-tab-pitcher"
                data-testid="roster-panel-pitcher"
                className={`bg-card rounded-xl overflow-hidden min-w-0 ${rosterTab === 'pitcher' ? '' : 'hidden lg:block'}`}
              >
                <div className="px-3 sm:px-4 py-2.5 bg-card-2 border-b border-line/70 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-white whitespace-nowrap">소속 투수 로스터</h3>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <div
                      role="group"
                      aria-label="투수 로스터 정렬"
                      className="inline-flex bg-card/70 border border-line/70 p-0.5 rounded-lg"
                    >
                      {([
                        ['tier', '티어순'],
                        ['ip', '이닝순'],
                        ['era', 'ERA순']
                      ] as const).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={pitcherSort === key}
                          data-testid={`pitcher-sort-${key}`}
                          onClick={() => setPitcherSort(key)}
                          className={`h-7 px-2 rounded-md text-[11px] font-semibold whitespace-nowrap touch-manipulation transition-colors ${
                            pitcherSort === key ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <span className="text-xs text-ink-3 whitespace-nowrap">{summary.pitcherRoster.length}명</span>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm tabular-nums">
                    <thead className="sticky top-0 z-20 bg-card-2 border-b border-line text-[11px] text-ink-2 whitespace-nowrap">
                      <tr>
                        <th className="sticky-col left-0 py-2 px-2.5 sm:px-3">선수</th>
                        <th className="py-2 px-1.5 sm:px-2 text-center">티어</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">이닝</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">승-패</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">탈삼진</th>
                        <th className="py-2 px-2.5 sm:px-3 text-right">
                          <span className="inline-flex items-center gap-1">
                            ERA
                            <HelpTip text={`${eraBasis}이닝 기준 평균 자책점. 낮을수록 좋습니다.`} label="ERA 설명" align="right" />
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-canvas">
                      {summary.pitcherRoster.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-xs text-ink-3">등판 투수 기록이 없습니다.</td>
                        </tr>
                      ) : (
                        (showAllPitchers ? sortedPitchers : sortedPitchers.slice(0, ROSTER_PREVIEW)).map((r) => (
                          <tr
                            key={r.player.id}
                            {...rowActivateProps(() => onOpenPlayer(r.player.id, 'PITCHER'), `${r.player.name} 선수 도감 열기`)}
                            className="hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-brand cursor-pointer transition-colors"
                          >
                            <td className="sticky-col sticky-col-edge left-0 py-2.5 px-2.5 sm:px-3 font-semibold text-white">
                              <span className="flex flex-col items-start gap-0.5">
                                <span className="block whitespace-nowrap" title={r.player.name}>{r.player.name}</span>
                                {regulationNear.pitcher[r.player.id] != null ? (
                                  <span
                                    data-testid="regulation-near-pitcher"
                                    className="inline-flex items-center h-4 px-1 rounded bg-amber-500/15 border border-amber-400/40 text-[10px] font-bold text-amber-300 leading-none whitespace-nowrap tabular-nums"
                                  >
                                    {formatRegulationPitcherChip(regulationNear.pitcher[r.player.id])}
                                  </span>
                                ) : (
                                  isSmallSamplePitcher(r) && (
                                    <span
                                      data-testid="small-sample-pitcher"
                                      title={`표본 부족 — 투수 ${formatInnings(MIN_PITCHER_SAMPLE_OUTS)}이닝 미만은 대표·티어순 정렬에서 후순위로 둡니다.`}
                                      className="inline-flex items-center h-4 px-1 rounded bg-slate-700/40 border border-slate-600/70 text-[10px] font-semibold text-slate-300 leading-none whitespace-nowrap"
                                    >
                                      표본 부족
                                    </span>
                                  )
                                )}
                              </span>
                            </td>
                            <td className="py-2.5 px-1.5 sm:px-2 text-center whitespace-nowrap"><TierBadge tier={r.tier} size="sm" /></td>
                            <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-white tabular-nums whitespace-nowrap">{formatInnings(r.stats.outs)}</td>
                            <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-ink-2 tabular-nums whitespace-nowrap">{r.stats.w}-{r.stats.l}</td>
                            <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-amber-200 tabular-nums whitespace-nowrap">{r.stats.so}</td>
                            <td className="py-2.5 px-2.5 sm:px-3 text-right font-mono font-bold text-brand-soft tabular-nums whitespace-nowrap">
                              {r.stats.eraSafe == null ? '—' : r.stats.eraSafe.toFixed(2)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {summary.pitcherRoster.length > ROSTER_PREVIEW && (
                  <button
                    type="button"
                    data-testid="team-pitcher-roster-more"
                    aria-expanded={showAllPitchers}
                    onClick={() => setShowAllPitchers((v) => !v)}
                    className="w-full h-11 border-t border-line/70 text-xs font-bold text-brand-soft hover:text-white hover:bg-white/[0.04] transition-colors"
                  >
                    {showAllPitchers
                      ? '접기'
                      : `더보기 (+${summary.pitcherRoster.length - ROSTER_PREVIEW}명)`}
                  </button>
                )}
              </div>
              </div>
            </section>

            {/* 북원 · 영서 팀 순위 비교표 */}
            <section
              ref={compareRef}
              id="team-power-compare"
              data-testid="team-power-compare"
              className="bg-card rounded-xl overflow-hidden scroll-mt-4 sm:scroll-mt-16"
            >
              <div className="px-4 py-3 bg-card-2 border-b border-line/70 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-sm font-bold text-white whitespace-nowrap">북원 · 영서 팀 전력 비교표</h3>
                    {/* 모바일 360px(S24)에서 열 ? 아이콘 3개가 폭을 잡아먹어 S+·S 열이 잘리는 문제 → 지표 설명은 제목 옆 ? 1개로 통합 */}
                    <HelpTip
                      text="표 지표 설명 — Elo: 팀 실력 점수(승패·상대 수준 반영, 높을수록 강함) · SRS: 전력 보정 득실 · 팀 OPS: 출루율 + 장타율 · wRC+: 리그 평균 100 기준 득점 생산력 · ERA: 7이닝 기준 평균 자책점(낮을수록 좋음) · S+·S: 최상위 티어 보유 선수 수"
                      label="팀 전력 비교표 지표 설명"
                      align="left"
                    />
                  </div>
                  <p className="text-[11px] text-ink-3">팀을 누르면 상세 전력이 열려요.</p>
                </div>
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
                  {/* 리그 탭: 모바일 360px에서도 1줄 [북원 (17) | 영서 (15)] — 이중 괄호 제거 */}
                  <div className="grid grid-cols-2 gap-0.5 w-full sm:inline-flex sm:w-auto bg-card-2/70 border border-line/70 p-1 rounded-xl" role="tablist" aria-label="리그 디비전 선택">
                    {([
                      ['북원리그', '북원', '북원리그 2부', divisionBoards['북원리그'].length],
                      ['영서리그', '영서', '영서리그 3부', divisionBoards['영서리그'].length]
                    ] as const).map(([lgKey, label, fullName, count]) => (
                      <button
                        key={lgKey}
                        type="button"
                        role="tab"
                        aria-selected={boardLeague === lgKey}
                        aria-label={`${fullName} ${count}팀`}
                        onClick={() => setBoardLeague(lgKey)}
                        className={`min-h-[38px] h-10 inline-flex items-center justify-center px-2 sm:px-3 rounded-lg text-xs font-extrabold whitespace-nowrap touch-manipulation transition-colors ${
                          boardLeague === lgKey ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {label} <span className="font-mono opacity-80">({count})</span>
                      </button>
                    ))}
                  </div>

                  {/* 정렬 4버튼: 모바일 360px에서도 1줄 4칸 [Elo | OPS | ERA | S+·S] — 짧은 라벨 + aria-label에 전체 설명 */}
                  <div className="grid grid-cols-4 gap-1 sm:gap-0.5 w-full sm:inline-grid sm:w-auto bg-card-2/70 border border-line/70 p-1 rounded-xl">
                    {([
                      ['elo', 'Elo', 'Elo 파워 순 정렬'],
                      ['ops', 'OPS', '팀 OPS 순 정렬'],
                      ['era', 'ERA', '팀 ERA 순 정렬'],
                      ['highTier', 'S+·S', 'S+·S 보유 순 정렬']
                    ] as const).map(([key, label, ariaLabel]) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={teamSort === key}
                        aria-label={ariaLabel}
                        data-testid={`team-sort-${key}`}
                        onClick={() => setTeamSort(key)}
                        className={`min-h-[38px] h-10 px-1 sm:px-3 inline-flex items-center justify-center rounded-lg text-xs font-extrabold whitespace-nowrap touch-manipulation transition-colors ${
                          teamSort === key ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="relative">
              <div
                ref={setTeamTableBox}
                data-testid="team-table-scroll"
                className="overflow-x-auto max-h-[420px]"
              >
                <table className="w-full text-left border-collapse text-xs sm:text-sm tabular-nums">
                  <thead className="sticky top-0 z-20 bg-card-2 border-b border-line text-[11px] text-ink-2 whitespace-nowrap">
                    <tr>
                      <th className="sticky-col left-0 py-2 px-1 sm:px-3 w-8 sm:w-10">순위</th>
                      <th className="sticky-col sticky-col-edge left-8 sm:left-10 py-2 px-1 sm:px-3">팀</th>
                      <th className="py-2 px-0.5 sm:px-2 text-right" aria-sort={teamSort === 'elo' ? 'descending' : 'none'}>
                        <span className="inline-flex items-center gap-1">
                          Elo
                          {teamSort === 'elo' && (
                            <span aria-hidden="true" className="text-gold text-[10px] leading-none">▼</span>
                          )}
                          <span className="hidden sm:inline-flex">
                            <HelpTip text="팀 실력 점수입니다. 승패와 상대 팀 수준을 반영해 높을수록 강한 팀입니다." label="Elo 설명" align="right" />
                          </span>
                        </span>
                      </th>
                      <th className="py-2 px-2 text-right hidden md:table-cell">
                        <span className="inline-flex items-center gap-1">
                          SRS
                          <HelpTip text="전력 보정 득실. 경기당 득점−실점을 상대 전력까지 보정한 값으로 +일수록 강합니다." label="SRS 설명" align="right" />
                        </span>
                      </th>
                      <th className="py-2 px-2 text-center hidden md:table-cell">최근5G</th>
                      <th className="py-2 px-1 sm:px-2 text-right hidden sm:table-cell">타율</th>
                      <th className="py-2 px-0.5 sm:px-2 text-right" aria-sort={teamSort === 'ops' ? 'descending' : 'none'}>
                        <span className="inline-flex items-center gap-1">
                          <span><span className="hidden sm:inline">팀 </span>OPS</span>
                          {teamSort === 'ops' && (
                            <span aria-hidden="true" className="text-gold text-[10px] leading-none">▼</span>
                          )}
                          <span className="hidden sm:inline-flex">
                            <HelpTip text="팀 타선의 출루율 + 장타율. 높을수록 공격력이 좋습니다." label="팀 OPS 설명" align="right" />
                          </span>
                        </span>
                      </th>
                      <th className="py-2 px-2 text-right hidden lg:table-cell">
                        <span className="inline-flex items-center gap-1">
                          wRC+
                          <HelpTip text="리그 평균을 100으로 놓은 득점 생산력. 120이면 평균보다 20% 더 생산적입니다." label="wRC+ 설명" align="right" />
                        </span>
                      </th>
                      <th className="py-2 px-0.5 sm:px-2 text-right" aria-sort={teamSort === 'era' ? 'ascending' : 'none'}>
                        <span className="inline-flex items-center gap-1">
                          <span>ERA<span className="hidden sm:inline">({eraBasis}이닝)</span></span>
                          {teamSort === 'era' && (
                            <span aria-hidden="true" className="text-gold text-[10px] leading-none">▲</span>
                          )}
                          <span className="hidden sm:inline-flex">
                            <HelpTip text={`${eraBasis}이닝 기준 평균 자책점. 낮을수록 좋습니다.`} label="ERA 설명" align="right" />
                          </span>
                        </span>
                      </th>
                      <th className="py-2 px-2 text-right hidden xl:table-cell">실책/G</th>
                      <th className="py-2 px-1 sm:px-3 text-right" aria-sort={teamSort === 'highTier' ? 'descending' : 'none'}>
                        <span className="inline-flex items-center gap-1">
                          S+·S
                          {teamSort === 'highTier' && (
                            <span aria-hidden="true" className="text-gold text-[10px] leading-none">▼</span>
                          )}
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-canvas">
                    {activeDivisionRows.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="py-10 text-center text-xs text-ink-3">
                          선택한 시즌에 해당 리그 팀 기록이 없습니다.
                        </td>
                      </tr>
                    ) : (
                      activeDivisionRows.map((row, idx) => {
                        const pwr = resolveTeamPower(row.team);
                        const defInfo = resolveTeamDefense(row.team);
                        const defEntry = defInfo?.entry;
                        const titleBadges = defInfo?.titles?.slice(0, 2) || [];
                        return (
                          <tr
                            key={`${boardLeague}-${row.team}`}
                            {...rowActivateProps(() => {
                              if (leagueFilter !== '전체 리그' && leagueFilter !== boardLeague) {
                                setLeagueFilter(boardLeague);
                              }
                              onSelectTeam(row.team);
                              window.scrollTo({ top: 0, behavior: 'auto' });
                              window.setTimeout(() => {
                                detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }, 40);
                            }, `${row.team} 팀 전력 보기`)}
                            data-selected={row.team === activeTeam ? 'true' : undefined}
                            className={`focus-visible:bg-white/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-brand cursor-pointer transition-colors ${
                              row.team === activeTeam
                                ? 'bg-gold/10 hover:bg-gold/[0.16]'
                                : 'hover:bg-white/[0.04]'
                            }`}
                          >
                            <td className="sticky-col left-0 py-2.5 px-1 sm:px-3 font-mono font-bold text-ink-2 tabular-nums whitespace-nowrap">{idx + 1}</td>
                            <td className="sticky-col sticky-col-edge left-8 sm:left-10 py-2.5 px-1 sm:px-3 font-semibold text-white">
                              <div className="flex items-center gap-1 min-w-0">
                                <span className="block max-w-[132px] sm:max-w-none truncate" title={row.team}>{row.team}</span>
                                {titleBadges.map((tl) => (
                                  <span key={tl} title={tl} className="text-xs leading-none shrink-0">
                                    {tl.split(' ')[0]}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="py-2.5 px-0.5 sm:px-2 text-right font-mono font-bold text-sky-300 tabular-nums whitespace-nowrap">
                              {pwr ? Math.round(pwr.elo) : '—'}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono text-ink-2 hidden md:table-cell tabular-nums whitespace-nowrap">
                              {pwr?.srs != null ? (pwr.srs >= 0 ? `+${pwr.srs.toFixed(1)}` : pwr.srs.toFixed(1)) : '—'}
                            </td>
                            <td className="py-2.5 px-2 text-center hidden md:table-cell whitespace-nowrap">
                              {renderForm5(pwr?.form5)}
                            </td>
                            <td className="py-2.5 px-1 sm:px-2 text-right font-mono text-white hidden sm:table-cell tabular-nums whitespace-nowrap">{formatRate(row.teamAvg)}</td>
                            <td className="py-2.5 px-0.5 sm:px-2 text-right font-mono font-bold text-amber-300 tabular-nums whitespace-nowrap">{row.teamOps.toFixed(3)}</td>
                            <td className="py-2.5 px-2 text-right font-mono text-brand-soft hidden lg:table-cell tabular-nums whitespace-nowrap">
                              {row.wrcPlus == null ? '—' : Math.round(row.wrcPlus)}
                            </td>
                            <td className="py-2.5 px-0.5 sm:px-2 text-right font-mono text-brand-soft tabular-nums whitespace-nowrap">
                              {row.teamEra == null ? '—' : row.teamEra.toFixed(2)}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono text-ink-2 hidden xl:table-cell tabular-nums whitespace-nowrap">
                              {defEntry ? defEntry.ePerG.toFixed(2) : '—'}
                            </td>
                            <td className="py-2.5 px-1 sm:px-3 text-right font-mono font-bold text-rose-300 tabular-nums whitespace-nowrap">{row.highTierCount}명</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {teamTableScrollHint && (
                <div
                  data-testid="team-table-scroll-hint"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-card via-card/70 to-transparent sm:hidden"
                />
              )}
              </div>
            </section>

          </>
        )}
        </>
        )}
      </main>
    </>
  );
}
