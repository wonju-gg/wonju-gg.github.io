import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUpDown,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crown,
  Flag,
  HelpCircle,
  Info,
  LayoutGrid,
  Search,
  SlidersHorizontal,
  Table2,
  X
} from 'lucide-react';
import {
  TIER_LIST,
  type TierGrade,
  computePkmnStatBars,
  formatInnings,
  formatRate,
  getDexBarColor,
  getDexValueColor
} from '../domain';
import { buildUpcomingMilestonesBoard } from '../milestones';
import { Pill, RankNumber, TopListCard } from './Chrome';
import { AccordionSection } from './AccordionSection';
import GymLeadersHomeCard from './GymLeadersHomeCard';
import MonthlyMvpCard from './MonthlyMvpCard';
import { TierChangeBadge, useTierSnapshot } from './TierChangeBadge';
import { computeTierChange } from '../tierSnapshot';
import ScheduleHomeCard from './ScheduleHomeCard';
import MyTeamsHomeSection from './MyTeamsHomeSection';
import { isSeason2027Released } from '../releaseGate';
import {
  crownLeagueFromFilter,
  crownTooltip,
  getCrownLeaguesByPlayer,
  useGymLeaders,
  type GymLeagueId
} from '../gymLeaders';
import { CustomSelectSheet } from './CustomSelectSheet';
import {
  ArchetypeChip,
  DivisionChip,
  EraAwardBadge,
  HelpTip,
  StatTh,
  TeamBadge,
  TierBadge,
  getLeagueDivisionBadge,
  rowActivateProps
} from './Shared';

/** 화면 폭 미디어쿼리 — 모바일 통합 TOP 4 카드 vs PC 2열 카드 분기 */
function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() =>
    typeof window === 'undefined' ? true : window.matchMedia(query).matches
  );
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else mq.addListener(onChange);
    return () => {
      if (typeof mq.removeEventListener === 'function') mq.removeEventListener('change', onChange);
      else mq.removeListener(onChange);
    };
  }, [query]);
  return matches;
}

export type LeaderboardViewProps = {
  batters: any[];
  pitchers: any[];
  period: string;
  setPeriod: (p: string) => void;
  positionTab: 'BATTER' | 'PITCHER';
  handlePositionTabChange: (pos: 'BATTER' | 'PITCHER') => void;
  leagueFilter: string;
  setLeagueFilter: (l: string) => void;
  leagueOptions: string[];
  tierFilter: 'ALL' | TierGrade;
  setTierFilter: (v: any) => void;
  tableQuery: string;
  setTableQuery: (q: string) => void;
  qualifiedOnly: boolean;
  setQualifiedOnly: (v: boolean) => void;
  eraBasis: number;
  setEraBasis: (b: number) => void;
  viewMode: 'table' | 'cards';
  setViewMode: (m: 'table' | 'cards') => void;
  tableDetailMode: 'basic' | 'full' | 'saber';
  setTableDetailMode: (m: 'basic' | 'full' | 'saber') => void;
  sortConfig: { key: string; dir: string };
  handleSort: (k: string) => void;
  showTierInfo?: boolean;
  setShowTierInfo?: (v: any) => void;
  setShowGlossary: (v: boolean) => void;
  setShowTierGuide: (v: boolean) => void;
  seasonOptions: string[];
  seasonSpanLabel: string;
  quickSeasons: string[];
  tierDistribution: { counts: Record<string, number>; total: number };
  topHighlights: { topBatters: any[]; topPitchers: any[] };
  dashboardTop4?: {
    season: string;
    /** 하단 필터가 통산(ALL) — 이때 TOP 4 는 최신 시즌 기준으로 유지된다 */
    isCareerSelection?: boolean;
    batters: Record<'북원' | '영서', any[]>;
    pitchers: Record<'북원' | '영서', any[]>;
  };
  leaderboardRows: any[];
  pagedRows: any[];
  pageSize: number;
  safePage: number;
  totalPages: number;
  setPage: (v: any) => void;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  /** 2027 경기일정(A안) 화면 열기 — 홈 1줄 진입 카드 */
  onOpenSchedule?: () => void;
  /** ★ 내 팀 요약 카드 클릭 — 해당 팀 팀 전력 탭으로 이동 */
  onOpenMyTeam?: (team: string) => void;
  /** ★ 내 팀 선택 모달 열기 (홈 카드의 변경 · 알림 안내) */
  onOpenMyTeams?: () => void;
  /** 감독·단장·총무 권한 신청 모달 열기 — 팀명을 넘기면 그 팀이 기본 선택된 상태로 열린다 (★ 내 팀 카드 안 팀별 운영진 영역) */
  onOpenOfficerApply?: (teamName?: string) => void;
  /** 승인된 운영진 오더지 관리 화면 열기 */
  onOpenOfficerLineup?: (
    app: import('../officerAuth').OfficerApplication,
    initialTab?: 'lineup' | 'members'
  ) => void;
  /** 팀원용 발송 오더지 보기 모달 열기 */
  onOpenMemberLineup?: (lineup: import('../teamLineup').TeamLineupRecord) => void;
  /** 데이터 기준일(meta.json lastUpdated) */
  basisDate?: string | null;
};

/** 검색창이 '세부 필터' 버튼과 한 줄을 나눠 쓰는 좁은 모바일(≤389px)에서만 짧은 안내문을 쓴다.
 *  모바일 input 은 iOS 자동확대 방지를 위해 16px 로 고정되어 있어, 360px 에서는 전체 문구가 잘린다. */
function useNarrowSearchPlaceholder() {
  const [narrow, setNarrow] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia('(max-width: 389px)').matches
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 389px)');
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

type MobileStatGroup = 'core' | 'g1' | 'g2';

type MobileStatCol = {
  label: string;
  tip: string;
  sortKey: string;
  tdClass: string;
  render: (row: any) => ReactNode;
};

/** 현재 정렬 기준 열의 표시 이름 — 표 위 `정렬: {열 이름}` 1줄에 쓴다. */
function sortLabelFor(key: string, positionTab: 'BATTER' | 'PITCHER', eraBasis: number): string {
  const labels: Record<string, string> = {
    name: '선수 이름',
    tier: '티어 점수 (W-Score)',
    g: '경기',
    pa: '타석',
    ab: '타수',
    h: positionTab === 'PITCHER' ? '피안타' : '안타',
    d2: '2루타',
    d3: '3루타',
    hr: positionTab === 'PITCHER' ? '피홈런' : '홈런',
    hrOtf: '장외홈런',
    hrG: 'G홈런',
    rbi: '타점',
    r: positionTab === 'PITCHER' ? '실점' : '득점',
    sb: '도루',
    bb: '볼넷',
    hbp: '사구',
    so: '탈삼진',
    tb: '총루타',
    avg: '타율',
    obp: '출루율',
    slg: '장타율',
    ops: '출루+장타 (OPS)',
    isop: '순장타율 (IsoP)',
    babip: '인플레이 타율 (BABIP)',
    woba: '가중출루율 (wOBA)',
    wrcPlus: '조정득점창출력 (wRC+)',
    bbk: '볼삼비 (BB/K)',
    w: '승',
    l: '패',
    sv: '세이브',
    hld: '홀드',
    outs: '이닝',
    bfTotal: '상대타자 (BF)',
    npTotal: '투구수 (NP)',
    er: '자책',
    wpTotal: '폭투',
    baa: '피안타율 (BAA)',
    eraSafe: `평균자책 (${eraBasis}이닝) · ERA`,
    whipSafe: '이닝당 주자 (WHIP)',
    k7: '7이닝 삼진 (K/7)',
    k9Safe: '9이닝 삼진 (K/9)',
    bb9Safe: '볼넷/9 (BB/9)',
    fip: 'FIP (참고)',
    eraMinus: 'ERA− (참고)',
    kPctMinusBbPct: '삼진−볼넷% (K%−BB%)',
    kbbSafe: '삼진/볼넷 (K/BB)',
    pPerIp: '이닝당 투구수 (P/IP)',
    pPerBf: '타자당 투구수 (P/BF)',
    oba: '피출루율 (OBA)',
    babipAgainst: '인플레이 피안타율 (피BABIP)',
    unearnedRatio: '비자책 비율 (비자책%)',
    wpPerBasis: `${eraBasis}이닝당 폭투 (WP/${eraBasis})`
  };
  return labels[key] || key;
}

/** 모바일(sm 미만) 컴팩트 통계 헤더 — 정렬 클릭 + HelpTip ? 를 좁은 3열에도 살린다 */
function MobileStatTh({
  label,
  tip,
  sortKey,
  sortConfig,
  onSort
}: {
  label: string;
  tip: string;
  sortKey: string;
  sortConfig: { key: string; dir: string };
  onSort: (key: string) => void;
}) {
  const isActive = sortConfig.key === sortKey;
  // transition-colors 없음 — 색 페이드 중 두 열이 동시에 골드로 보이는 문제 방지(2026-12-31). 활성 1열만 골드.
  return (
    <th
      {...rowActivateProps(() => onSort(sortKey), `${label} 정렬 · ${tip}`)}
      title={tip}
      aria-sort={isActive ? (sortConfig.dir === 'desc' ? 'descending' : 'ascending') : 'none'}
      className={`px-0.5 py-2 cursor-pointer select-none whitespace-nowrap text-right focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-gold ${
        isActive ? 'text-white bg-gold/10 shadow-[inset_0_-2px_0_0_#e5b84b]' : 'text-slate-300 bg-transparent'
      }`}
    >
      {/* 정렬 클릭 영역 ↔ ? 도움말 영역 분리(2026-12-27):
          · 64px 좁은 열에서 폭 증가 0 — ? 버튼(24px)을 왼쪽 -8px 마진으로 당기고 동그라미를 오른쪽 정렬(ml-auto)해
            글자 끝(X)부터 도트(X..X+16)까지가 도움말, 글자·화살표는 relative z-10 으로 항상 정렬로 동작한다. */}
      <div className="inline-flex items-center justify-end gap-0">
        <span className={`relative z-10 text-[10px] font-bold ${tip ? 'border-b border-dotted border-slate-600' : ''}`}>
          {label}
        </span>
        <HelpTip
          text={tip}
          label={`${label} 지표 설명`}
          buttonClassName="-my-2 -ml-2 w-6 h-7"
          dotClassName="w-4 h-4 text-[10px] ml-auto"
        />
        {isActive ? (
          sortConfig.dir === 'desc' ? (
            <ChevronDown className="relative z-10 w-2 h-2 text-gold shrink-0" />
          ) : (
            <ChevronUp className="relative z-10 w-2 h-2 text-gold shrink-0" />
          )
        ) : (
          <ArrowUpDown className="relative z-10 w-2 h-2 text-slate-600 shrink-0" />
        )}
      </div>
    </th>
  );
}

function LeaderboardView({
  batters,
  pitchers,
  period,
  setPeriod,
  positionTab,
  handlePositionTabChange,
  leagueFilter,
  setLeagueFilter,
  leagueOptions,
  tierFilter,
  setTierFilter,
  tableQuery,
  setTableQuery,
  qualifiedOnly,
  setQualifiedOnly,
  eraBasis,
  setEraBasis,
  viewMode,
  setViewMode,
  tableDetailMode,
  setTableDetailMode,
  sortConfig,
  handleSort,
  setShowGlossary,
  setShowTierGuide,
  seasonOptions,
  seasonSpanLabel,
  quickSeasons,
  tierDistribution,
  topHighlights,
  dashboardTop4,
  leaderboardRows,
  pagedRows,
  pageSize,
  safePage,
  totalPages,
  setPage,
  openPlayerProfile,
  onOpenSchedule,
  onOpenMyTeam,
  onOpenMyTeams,
  onOpenOfficerApply,
  onOpenOfficerLineup,
  onOpenMemberLineup,
  basisDate
}: LeaderboardViewProps) {
  // TOP 4 카드 리그 — 하단 필터바 리그(leagueFilter: 북원리그/영서리그)와 하나의 상태를 공유한다.
  // 2026-12-26: 필터를 영서로 바꿔도 TOP 4 가 북원에 남던 문제 수정 (카드 탭 ↔ 필터 바 양방향 동기화)
  const topLeague: '북원' | '영서' = leagueFilter === '영서리그' ? '영서' : '북원';
  const changeTopLeague = (id: string) => setLeagueFilter(id === '영서' ? '영서리그' : '북원리그');
  const [milestoneTab, setMilestoneTab] = useState<'북원' | '영서'>('북원');
  const [milestoneOpen, setMilestoneOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  // 모바일 표 지표 칩 그룹 — core(핵심) / g1 / g2 (타자·투수 공통 3그룹 인덱스)
  const [mobileStatGroup, setMobileStatGroup] = useState<MobileStatGroup>('core');
  // 모바일(<1024px) TOP 4 — [타자 TOP 4 | 투수 TOP 4] 탭 1장으로 통합 (PC는 기존 2열 유지)
  const isLgViewport = useMediaQuery('(min-width: 1024px)');
  // 하단 필터바 타자/투수(positionTab)와 같은 값을 써서 모바일 TOP 4 탭이 어긋나지 않게 한다
  const [topKind, setTopKind] = useState<'BATTER' | 'PITCHER'>(positionTab);
  useEffect(() => {
    setTopKind(positionTab);
  }, [positionTab]);
  // 직전 티어 스냅샷(tier_snapshot_prev.json) 대비 변동 배지 — 실제 변동이 있을 때만 표시된다(없으면 null 렌더)
  const tierSnapshot = useTierSnapshot();
  const tierChangeFor = (playerId: string, tier: string) =>
    computeTierChange(tierSnapshot, {
      playerId,
      role: positionTab,
      league: leagueFilter,
      season: String(period),
      currentTier: tier,
      currentRank: null
    });
  // 랭킹 표 — 내부 68vh 스크롤 제거(자연 스크롤)에 따라 페이지 이동 시 표 시작점으로 올라간다
  const tableSectionRef = useRef<HTMLElement | null>(null);
  const narrowSearch = useNarrowSearchPlaceholder();
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const tableScrollResetArmedRef = useRef(false);
  // PC 가로 스크롤 안내문은 실제로 표가 넘칠 때만 표시한다 (1440px 상세 표는 0px → 안내문 미노출)
  const [tableOverflow, setTableOverflow] = useState(false);

  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const measure = () => {
      const next = el.scrollWidth > el.clientWidth + 1;
      setTableOverflow((prev) => (prev === next ? prev : next));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [safePage, positionTab, period, leagueFilter, tierFilter, qualifiedOnly, sortConfig.key, sortConfig.dir, tableQuery, tableDetailMode, viewMode, eraBasis]);

  useEffect(() => {
    // 마운트 직후에는 표가 항상 맨 위(scrollTop 0)이고, 이 시점에 scrollTop 을 "읽기만 해도"
    // 방금 그린 50행 큰 표의 동기 레이아웃이 강제된다(실측 4x CPU 에서 60~120ms).
    // 첫 실행은 건너뛰고, 페이지·필터·정렬이 바뀌 때만 스크롤을 맨 위로 되돌린다.
    if (!tableScrollResetArmedRef.current) {
      tableScrollResetArmedRef.current = true;
      return;
    }
    const el = tableScrollRef.current;
    if (el && el.scrollTop !== 0) el.scrollTop = 0;
  }, [safePage, positionTab, period, leagueFilter, tierFilter, qualifiedOnly, sortConfig.key, sortConfig.dir, tableQuery, tableDetailMode]);

  const prevPageRef = useRef(safePage);
  useEffect(() => {
    // 페이지가 바뀐 순간에만 표 섹션 맨 위로 이동한다 (필터·정렬 변경 때는 화면을 튀지 않게 그대로)
    if (prevPageRef.current === safePage) return;
    prevPageRef.current = safePage;
    tableSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [safePage]);

  const activeSecondaryFilterCount =
    (tierFilter !== 'ALL' ? 1 : 0) +
    (!qualifiedOnly ? 1 : 0);

  const topTabs = [
    { id: '북원', label: '북원 (2부)' },
    { id: '영서', label: '영서 (3부)' }
  ];

  const topBatterRows = dashboardTop4?.batters?.[topLeague] ?? topHighlights.topBatters.slice(0, 4);
  const topPitcherRows = dashboardTop4?.pitchers?.[topLeague] ?? topHighlights.topPitchers.slice(0, 4);
  const topSeasonLabel = dashboardTop4?.season || '2026';
  // 타이틀에 선택 리그와 선택 시즌을 명확히 표시 (예: `2025 영서 타자 TOP 4`)
  // · 통산(ALL) 조회 중에는 TOP 4 가 최신 시즌 기준임을 카드 안에 1줄로 명시한다
  const batterTopTitle = `${topSeasonLabel} ${topLeague} 타자 TOP 4`;
  const pitcherTopTitle = `${topSeasonLabel} ${topLeague} 투수 TOP 4`;
  const top4CareerNote = dashboardTop4?.isCareerSelection
    ? `통산 보기 선택 중 · TOP 4는 ${topSeasonLabel} 시즌 기준`
    : undefined;

  const batterBadgeTip =
    'W-Score(티어 점수)는 타자의 경우 EB-wOBA(출루·장타·선구안 종합), 투수의 경우 FIP7·ERA7·WHIP·이닝을 연도·리그 평균에 맞춰 0~100점으로 바꾼 값입니다. 50점이 평균입니다.';
  const pitcherBadgeTip =
    'W-Score(티어 점수)는 투수의 경우 FIP7(수비 무관 자책)·ERA7·WHIP·이닝 소화를 연도·리그 평균에 맞춰 0~100점으로 바꾼 값입니다. 50점이 평균이고 승패 운은 뺐습니다.';
  const batterTopRows = topBatterRows.map((r: any) => ({
    player: r.player,
    team: r.team,
    tier: r.tier,
    value: `${(r.score100 ?? r.tierScore).toFixed(1)}점`,
    subValue: `OPS ${r.stats.ops.toFixed(3)}`,
    note: r.league
  }));
  const pitcherTopRows = topPitcherRows.map((r: any) => ({
    player: r.player,
    team: r.team,
    tier: r.tier,
    value: `${(r.score100 ?? r.tierScore).toFixed(1)}점`,
    subValue: `ERA ${r.stats.era.toFixed(2)}`,
    note: r.league
  }));

  // 타이틀 홀더(1위) 왕관 — 최신 시즌을 보고 있을 때만 표시한다.
  // · 선택 리그(북원/영서)의 타이틀만 그린다(영서 전용 홀더가 북원 필터에 뜨지 않게).
  // · 북원 = 로얄 골드 왕관 / 영서 = 아이스 블루 왕관 · 통합('all') 뷰는 보유 리그별로 나란히.
  const { data: gymLeadersData } = useGymLeaders();
  const crownLeague = crownLeagueFromFilter(leagueFilter);
  const crownLeaguesByPlayer = useMemo(() => {
    const filtered = new Map<string, GymLeagueId[]>();
    if (!gymLeadersData || period !== topSeasonLabel) return filtered;
    for (const [playerId, leagues] of getCrownLeaguesByPlayer(gymLeadersData)) {
      const keep = crownLeague === 'all' ? leagues : leagues.filter((lg) => lg === crownLeague);
      if (keep.length > 0) filtered.set(playerId, keep);
    }
    return filtered;
  }, [gymLeadersData, period, topSeasonLabel, crownLeague, leagueFilter]);
  const crownMark = (playerId: string, size: 'sm' | 'md' = 'sm') => {
    const leagues = crownLeaguesByPlayer.get(playerId);
    if (!leagues || leagues.length === 0) return null;
    const iconClass = size === 'md' ? 'w-3.5 h-3.5' : 'w-3 h-3';
    return (
      <span
        data-testid="title-crowns"
        data-crown-leagues={leagues.join(' ')}
        className="inline-flex items-center gap-0.5 shrink-0 align-middle"
      >
        {leagues.map((lg) =>
          lg === 'bukwon' ? (
            <span
              key={lg}
              data-crown-league="bukwon"
              title={crownTooltip(topSeasonLabel, 'bukwon')}
              aria-label={`${topSeasonLabel} 북원 타이틀 홀더 (1위)`}
              role="img"
              className="inline-flex text-[#FACC15]"
            >
              <Crown className={`${iconClass} fill-[#FACC15]/25`} strokeWidth={2.25} aria-hidden="true" />
            </span>
          ) : (
            <span
              key={lg}
              data-crown-league="yeongseo"
              title={crownTooltip(topSeasonLabel, 'yeongseo')}
              aria-label={`${topSeasonLabel} 영서 타이틀 홀더 (1위)`}
              role="img"
              className="inline-flex text-[#38BDF8]"
            >
              <Crown className={`${iconClass} fill-[#38BDF8]/25`} strokeWidth={2.25} aria-hidden="true" />
            </span>
          )
        )}
      </span>
    );
  };

  // 평균자책 1위 배지(2026-12-27): 예전에는 era_eligible(규정이닝 + 1/2 이상 등판) 투수 전원에게 붙어
  // 영서 투수 8명이 모두 수상자처럼 보였다. 실제 방어율상은 '요건을 채운 투수 중 정규리그 평균자책 1위'이므로
  // 현재 시즌·리그 목록에서 규정 충족(era_eligible) 투수 중 평균자책이 가장 낮은 선수(동률 포함)에게만
  // 붙인다. 통산(ALL) 화면은 공식 시상 범위가 아니어서 배지를 달지 않는다.
  const eraLeaderIds = useMemo(() => {
    const ids = new Set<string>();
    if (positionTab !== 'PITCHER' || period === 'ALL') return ids;
    const eligible = (leaderboardRows || []).filter(
      (r: any) => r?.era_eligible === true && r?.stats && (r.stats.outs || 0) > 0 && Number.isFinite(r.stats.era)
    );
    if (eligible.length === 0) return ids;
    const bestEra = Math.min(...eligible.map((r: any) => r.stats.era));
    for (const r of eligible) {
      if (Math.abs(r.stats.era - bestEra) < 0.005) ids.add(r.player.id);
    }
    return ids;
  }, [leaderboardRows, positionTab, period]);
  const eraBadgeTip =
    period === 'ALL'
      ? undefined
      : `${period} 시즌 정규리그 규정이닝·등판 요건을 채운 투수 중 평균자책 1위 — 원주시야구소프트볼협회 방어율상(제10조 4항 ③) 기준`;

  // 통산 기록 달성 임박 보드는 지금 보고 있는 포지션(타자/투수)으로 맞춰 계산한다.
  // 2026-12-27: ?pos=PITCHER 직접 접속 시에도 타자 마일스톤(안타/득점 등)이 남던 문제 수정
  const positionLabel = positionTab === 'PITCHER' ? '투수' : '타자';
  const upcomingMilestones = useMemo(
    () => buildUpcomingMilestonesBoard(batters, pitchers, Number(topSeasonLabel) || 2026, positionTab),
    [batters, pitchers, topSeasonLabel, positionTab]
  );

  // 접힌 요약 스트립 (1줄 고정)
  //  · 모바일: "북원 투수 6명 임박 — 박건우·최호진·김민범 외 3명"
  //  · PC(sm+): "북원 투수 6명 임박 — 박건우 통산 탈삼진 4K 남음 · 최호진 통산 투구이닝 4.1이닝 남음"
  const milestoneList = upcomingMilestones[milestoneTab] ?? [];
  const milestoneTop3 = milestoneList.slice(0, 3);
  const milestoneSummary =
    milestoneList.length > 0 ? (
      <>
        <span className="sm:hidden">
          {`${milestoneTab} ${positionLabel} ${milestoneList.length}명 임박 — ${milestoneTop3.map((m) => m.playerName).join('·')}`}
          {milestoneList.length > 3 ? ` 외 ${milestoneList.length - 3}명` : ''}
        </span>
        <span className="hidden sm:inline">
          {`${milestoneTab} ${positionLabel} ${milestoneList.length}명 임박 — ${milestoneTop3
            .map((m) => `${m.playerName} ${m.milestoneLabel} ${m.remainingDisplay} 남음`)
            .join(' · ')}`}
        </span>
      </>
    ) : (
      `${milestoneTab} ${positionLabel} 근접 마일스톤 후보 없음`
    );

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of leaderboardRows) {
      const n = row?.player?.name;
      if (n) counts.set(n, (counts.get(n) || 0) + 1);
    }
    const dups = new Set<string>();
    for (const [n, c] of counts) {
      if (c > 1) dups.add(n);
    }
    return dups;
  }, [leaderboardRows]);

  const getPlayerSpanLabel = (player: any) => {
    const years = (player?.seasons || []).map((s: any) => Number(s.year)).filter((y: number) => Number.isFinite(y));
    if (years.length === 0) return '';
    const minY = String(Math.min(...years)).slice(-2);
    const maxY = String(Math.max(...years)).slice(-2);
    return minY === maxY ? `'${minY}` : `'${minY}~'${maxY}`;
  };

  // 모바일 지표 칩 3그룹 — 타자 [핵심 | 안타·장타 | 출루·경기], 투수 [핵심 | 삼진·제구 | 경기·세이버]
  const mobileGroupTabs: { key: MobileStatGroup; label: string }[] =
    positionTab === 'BATTER'
      ? [
          { key: 'core', label: '핵심' },
          { key: 'g1', label: '안타·장타' },
          { key: 'g2', label: '출루·경기' }
        ]
      : [
          { key: 'core', label: '핵심' },
          { key: 'g1', label: '삼진·제구' },
          { key: 'g2', label: '경기·세이버' }
        ];

  const mobileScoreCol: MobileStatCol = {
    label: '점수',
    tip: '티어 점수(W-Score) · 50이 평균',
    sortKey: 'tier',
    tdClass: 'text-right font-mono font-bold text-white',
    render: (row) => (row.tier === 'UNRANKED' ? '—' : row.tierScore)
  };

  const mobileCols: Record<MobileStatGroup, MobileStatCol[]> =
    positionTab === 'BATTER'
      ? {
          core: [
            mobileScoreCol,
            {
              label: '타율',
              tip: '타수 대비 안타 비율 (.300 = 3할)',
              sortKey: 'avg',
              tdClass: 'text-right font-mono font-semibold text-white',
              render: (row) => formatRate(row.stats.avg)
            },
            {
              label: 'OPS',
              tip: '출루율 + 장타율! 타자의 종합 공격력 지표',
              sortKey: 'ops',
              tdClass: 'text-right font-mono font-bold text-slate-50',
              render: (row) => row.stats.ops.toFixed(3)
            }
          ],
          g1: [
            {
              label: '안타',
              tip: '1루타~홈런을 모두 합친 안타 수',
              sortKey: 'h',
              tdClass: 'text-right font-mono font-semibold text-slate-200',
              render: (row) => row.stats.h
            },
            {
              label: '홈런',
              tip: '장외홈런 + G홈런 합산 총 홈런 수',
              sortKey: 'hr',
              tdClass: 'text-right font-mono font-bold text-slate-200',
              render: (row) => (
                <>
                  <span>{row.stats.hr}</span>
                  {(row.stats.hrOtf ?? 0) >= 1 && (
                    <span className="block text-[11px] leading-none font-medium text-[#E5B84B]/85 mt-0.5 tabular-nums whitespace-nowrap">
                      장외 {row.stats.hrOtf}
                    </span>
                  )}
                </>
              )
            },
            {
              label: '타점',
              tip: '내 타격으로 주자가 득점한 수',
              sortKey: 'rbi',
              tdClass: 'text-right font-mono font-semibold text-slate-200',
              render: (row) => row.stats.rbi
            }
          ],
          g2: [
            {
              label: '타석',
              tip: '타격하러 들어선 모든 횟수 (볼넷·사구 포함)',
              sortKey: 'pa',
              tdClass: 'text-right font-mono text-slate-200',
              render: (row) => row.stats.pa
            },
            {
              label: '출루율',
              tip: '안타·볼넷·사구로 살아 나간 비율',
              sortKey: 'obp',
              tdClass: 'text-right font-mono text-slate-200',
              render: (row) => formatRate(row.stats.obp)
            },
            {
              label: '장타율',
              tip: '타수당 평균 진루한 베이스 수',
              sortKey: 'slg',
              tdClass: 'text-right font-mono text-slate-200',
              render: (row) => formatRate(row.stats.slg)
            }
          ]
        }
      : {
          core: [
            mobileScoreCol,
            {
              label: 'ERA',
              tip: `${eraBasis}이닝 기준 평균 내주는 자책점 (낮을수록 우수)`,
              sortKey: 'eraSafe',
              tdClass: 'text-right font-mono font-bold text-gold-soft',
              render: (row) => (row.stats.eraSafe == null ? '—' : row.stats.eraSafe.toFixed(2))
            },
            {
              label: 'WHIP',
              tip: '1이닝당 안타+볼넷 허용 수 (낮을수록 안정적)',
              sortKey: 'whipSafe',
              tdClass: 'text-right font-mono text-slate-200',
              render: (row) => (row.stats.whipSafe == null ? '—' : row.stats.whipSafe.toFixed(2))
            }
          ],
          g1: [
            {
              label: '이닝',
              tip: '던진 이닝 수 (.1=1/3, .2=2/3)',
              sortKey: 'outs',
              tdClass: 'text-right font-mono font-semibold text-white',
              render: (row) => row.stats.ipDisplay
            },
            {
              label: '삼진',
              tip: '삼진으로 잡은 아웃 수',
              sortKey: 'so',
              tdClass: 'text-right font-mono font-bold text-slate-200',
              render: (row) => row.stats.so
            },
            {
              label: '볼넷',
              tip: '허용한 볼넷 수',
              sortKey: 'bb',
              tdClass: 'text-right font-mono text-slate-200',
              render: (row) => row.stats.bb
            }
          ],
          g2: [
            {
              label: '경기',
              tip: '출전한 총 경기 수',
              sortKey: 'g',
              tdClass: 'text-right font-mono text-slate-200',
              render: (row) => row.stats.g
            },
            {
              label: '피안타',
              tip: '허용한 안타 수',
              sortKey: 'h',
              tdClass: 'text-right font-mono text-slate-200',
              render: (row) => row.stats.h
            },
            {
              label: 'FIP7',
              tip: '수비·실책 운을 뺀 7이닝 환산 참고 지표 (홈런·볼넷·사구·삼진 기반)',
              sortKey: 'fip',
              tdClass: 'text-right font-mono text-slate-200',
              render: (row) =>
                row.stats.fip == null
                  ? '—'
                  : (eraBasis === 7 ? row.stats.fip : (row.stats.fip * 7) / eraBasis).toFixed(2)
            }
          ]
        };

  // 홈 하단 페이지네이션(2026-12-31) — 표 보기는 랭킹 표 카드 하단에 밀착(슬림 1줄 바), 카드 도감은 그리드 아래 카드
  const pagination =
    leaderboardRows.length > pageSize ? (
      <RankingPagination
        page={safePage}
        totalPages={totalPages}
        total={leaderboardRows.length}
        pageSize={pageSize}
        onChange={(next: number) => setPage(next)}
      />
    ) : null;

  return (
          <>
            {/* ★ 내 팀 — 선택한 사용자에게만 홈 최상단 요약 카드(0팀이면 null → 라이브 홈 UI 100% 유지) */}
            {onOpenMyTeam && onOpenMyTeams && (
              <MyTeamsHomeSection
                onOpenTeam={onOpenMyTeam}
                onOpenModal={onOpenMyTeams}
                onOpenOfficerApply={onOpenOfficerApply}
                onOpenOfficerLineup={onOpenOfficerLineup}
                onOpenMemberLineup={onOpenMemberLineup}
                onOpenPlayer={openPlayerProfile}
              />
            )}

            {/* 📅 2027 경기일정 — 모바일 전용 1줄 진입 카드 (PC(sm+)는 상단 메뉴의 '일정' 버튼으로만 — 중복 제거)
                · 2027-03-02 00:00 KST 오픈 게이트: 그 전에는 카드 자체를 렌더하지 않는다 */}
            {onOpenSchedule && isSeason2027Released() && (
              <div className="sm:hidden">
                <ScheduleHomeCard onOpenSchedule={onOpenSchedule} />
              </div>
            )}

            {/* 타자/투수 TOP 4 → 티어 분포 (열자마자 TOP 4가 첫 화면에 바로 보이도록)
                · PC(lg+): 타자·투수 2열 카드 그대로 / 모바일: [타자 TOP 4 | 투수 TOP 4] 탭 1장으로 통합 */}
            <section className={`grid grid-cols-1 gap-4 ${pitchers.length > 0 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
              {isLgViewport ? (
                <>
                  <TopListCard
                    title={batterTopTitle}
                    badge="W-Score · 자체규정"
                    badgeTip={batterBadgeTip}
                    valueLabel="티어 · W-Score"
                    tabs={topTabs}
                    activeTab={topLeague}
                    onTabChange={changeTopLeague}
                    onOpen={openPlayerProfile}
                    rows={batterTopRows}
                    note={top4CareerNote}
                  />

                  {pitchers.length > 0 && (
                    <TopListCard
                      title={pitcherTopTitle}
                      badge="W-Score · 자체규정"
                      badgeTip={pitcherBadgeTip}
                      valueLabel="티어 · W-Score"
                      tabs={topTabs}
                      activeTab={topLeague}
                      onTabChange={changeTopLeague}
                      onOpen={openPlayerProfile}
                      rows={pitcherTopRows}
                      note={top4CareerNote}
                    />
                  )}
                </>
              ) : (
                <TopListCard
                  title={
                    topKind === 'BATTER' || pitchers.length === 0 ? batterTopTitle : pitcherTopTitle
                  }
                  badge="W-Score · 자체규정"
                  badgeTip={topKind === 'BATTER' || pitchers.length === 0 ? batterBadgeTip : pitcherBadgeTip}
                  valueLabel="티어 · W-Score"
                  note={top4CareerNote}
                  kindTabs={
                    pitchers.length > 0
                      ? [
                          { id: 'BATTER', label: '타자 TOP 4' },
                          { id: 'PITCHER', label: '투수 TOP 4' }
                        ]
                      : undefined
                  }
                  activeKind={topKind}
                  onKindChange={(id) => {
                    const next = id as 'BATTER' | 'PITCHER';
                    if (next !== positionTab) handlePositionTabChange(next);
                    setTopKind(next);
                  }}
                  tabs={topTabs}
                  activeTab={topLeague}
                  onTabChange={changeTopLeague}
                  onOpen={openPlayerProfile}
                  rows={topKind === 'BATTER' || pitchers.length === 0 ? batterTopRows : pitcherTopRows}
                />
              )}

              <div className="bg-card rounded-2xl p-4 sm:p-5 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h2 className="text-[17px] sm:text-lg font-bold text-white tracking-tight">티어 분포</h2>
                    <HelpTip
                      text="티어를 누르면 아래 표가 해당 티어만 필터링됩니다. '전체 등록 타자·투수'는 리그·시즌 필터와 무관한 전체 인원이고, 티어 분포와 '현재 조회'는 선택한 리그·시즌 기준입니다."
                      label="티어 분포 설명"
                      align="left"
                    />
                  </div>
                  <Pill tone={leagueFilter === '영서리그' ? 'emerald' : leagueFilter === '북원리그' ? 'brand' : 'neutral'}>
                    {period === 'ALL' ? '원주 리그 통산' : `${period} 시즌`} ·{' '}
                    {leagueFilter === '영서리그' ? '영서 3부' : leagueFilter === '북원리그' ? '북원 2부' : '전체 리그'}
                  </Pill>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="bg-card-2/80 border border-line/70 rounded-xl py-3 px-2" title="리그·시즌 필터와 무관한 전체 등록 타자 수(최근 2시즌 기준, 과거 시즌을 불러오면 전체 기간)">
                    <p className="text-xs text-ink-3">전체 등록 타자</p>
                    <p className="mt-1 text-2xl font-bold text-white tabular-nums tracking-tight leading-none">{batters.length.toLocaleString()}</p>
                  </div>
                  <div className="bg-card-2/80 border border-line/70 rounded-xl py-3 px-2" title="리그·시즌 필터와 무관한 전체 등록 투수 수(최근 2시즌 기준, 과거 시즌을 불러오면 전체 기간)">
                    <p className="text-xs text-ink-3">전체 등록 투수</p>
                    <p className="mt-1 text-2xl font-bold text-white tabular-nums tracking-tight leading-none">{pitchers.length.toLocaleString()}</p>
                  </div>
                  <div className="bg-card-2/80 border border-line/70 rounded-xl py-3 px-2">
                    <p className="text-xs text-ink-3">현재 조회</p>
                    <p className="mt-1 text-2xl font-bold text-gold-soft tabular-nums tracking-tight leading-none">{leaderboardRows.length.toLocaleString()}</p>
                  </div>
                </div>
                <div className="mt-4 space-y-2">
                  <div className="flex h-2.5 w-full rounded-full overflow-hidden bg-card-2">
                    <div className="bg-gold transition-all" style={{ width: `${((tierDistribution.counts['S+'] || 0) / Math.max(1, tierDistribution.total)) * 100}%` }} />
                    <div className="bg-amber-200 transition-all" style={{ width: `${((tierDistribution.counts.S || 0) / Math.max(1, tierDistribution.total)) * 100}%` }} />
                    <div className="bg-cyan-400 transition-all" style={{ width: `${((tierDistribution.counts['A+'] || 0) / Math.max(1, tierDistribution.total)) * 100}%` }} />
                    <div className="bg-sky-400 transition-all" style={{ width: `${((tierDistribution.counts.A || 0) / Math.max(1, tierDistribution.total)) * 100}%` }} />
                    <div className="bg-emerald-400 transition-all" style={{ width: `${((tierDistribution.counts['B+'] || 0) / Math.max(1, tierDistribution.total)) * 100}%` }} />
                    <div className="bg-teal-400 transition-all" style={{ width: `${((tierDistribution.counts.B || 0) / Math.max(1, tierDistribution.total)) * 100}%` }} />
                    <div className="bg-slate-600 transition-all" style={{ width: `${((tierDistribution.counts.C || 0) / Math.max(1, tierDistribution.total)) * 100}%` }} />
                  </div>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {TIER_LIST.map((t) => {
                      const active = tierFilter === t;
                      const color =
                        t === 'S+' ? 'text-gold' :
                        t === 'S' ? 'text-gold-soft' :
                        t === 'A+' ? 'text-cyan-300' :
                        t === 'A' ? 'text-sky-300' :
                        t === 'B+' ? 'text-emerald-300' :
                        t === 'B' ? 'text-teal-300' : 'text-ink-2';
                      return (
                        <button
                          key={t}
                          onClick={() => setTierFilter((prev: any) => (prev === t ? 'ALL' : t))}
                          className={`h-11 sm:h-10 w-[calc(25%-0.28125rem)] shrink-0 rounded-xl text-xs font-semibold transition-colors tabular-nums ${
                            active ? 'bg-slate-100 text-slate-900 shadow-sm' : `bg-card-2/70 hover:bg-white/[0.07] ${color}`
                          }`}
                        >
                          {t} {tierDistribution.counts[t] || 0}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* 시즌 타이틀 — TOP 4 바로 아래 슬림 카드 (북원/영서 · 16개 타이틀) */}
            <GymLeadersHomeCard openPlayerProfile={openPlayerProfile} />

            {/* 🏅 2027+ 월간 MVP — 시즌 타이틀 바로 아래 접이식 스트립 (2027년 3월 개막 전에는 대기 상태)
                · 2027-03-02 00:00 KST 오픈 게이트: 그 전에는 카드 자체를 렌더하지 않아 노출 0건 */}
            {isSeason2027Released() && (
              <MonthlyMvpCard openPlayerProfile={openPlayerProfile} basisDate={basisDate} />
            )}


            {/* 현역 통산 마일스톤 달성 임박 보드 (북원 2부 / 영서 3부 분리) — 기본 접힘 요약 스트립 */}
            {(upcomingMilestones['북원'].length > 0 || upcomingMilestones['영서'].length > 0) && (
              <AccordionSection
                title="리그 통산 기록 달성 임박"
                icon={<Flag className="w-4 h-4 text-emerald-400" />}
                summary={milestoneSummary}
                open={milestoneOpen}
                onOpenChange={setMilestoneOpen}
                ariaLabel="리그 통산 기록 달성 임박"
                testId="milestones-board"
                bodyClassName="px-3.5 sm:px-4 pt-3 pb-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-ink-3" data-testid="milestones-basis">
                    최근 2시즌 활동 기준 · {positionLabel} 기록 · 다음 기록까지 남은 수치
                  </span>
                  <div
                    className="inline-flex bg-card-2/70 border border-line/70 p-1 rounded-xl shrink-0"
                    role="tablist"
                    aria-label="마일스톤 리그 선택"
                  >
                    {topTabs.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={milestoneTab === t.id}
                        onClick={() => setMilestoneTab(t.id as '북원' | '영서')}
                        className={`h-10 px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                          milestoneTab === t.id ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-3 hover:text-white'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                {upcomingMilestones[milestoneTab].length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {upcomingMilestones[milestoneTab].map((m) => (
                      <button
                        key={`${m.playerId}-${m.type}-${m.milestoneLabel}`}
                        type="button"
                        onClick={() => openPlayerProfile(m.playerId, m.type)}
                        className="bg-canvas/80 hover:bg-card-2 border border-line/70 rounded-xl px-3 py-2 text-left transition-colors flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-black text-white truncate">{m.playerName}</span>
                            <span className="text-[11px] text-ink-3 truncate">{m.team}</span>
                          </div>
                          <p className="text-[11px] text-ink-2 mt-0.5 truncate">
                            {m.milestoneLabel} <strong className="text-emerald-300">{m.target}{m.unit}</strong>까지
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="inline-block px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/35 text-[11px] font-mono font-black text-amber-300 tabular-nums">
                            {m.remainingDisplay} 남음
                          </span>
                          <p className="text-[11px] font-mono text-ink-3 mt-0.5 tabular-nums">현재 {m.currentDisplay}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-ink-3 py-1">현재 선택된 리그에 근접한 {positionLabel} 마일스톤 후보가 없습니다.</p>
                )}
              </AccordionSection>
            )}

            {/* 필터 툴바 */}
            <section className="bg-card rounded-2xl p-4 sm:p-5 space-y-4">
              {/* 1행: 포지션 + 리그 + 통합 시즌 스텝퍼 + 뷰 모드 */}
              <div className="flex flex-wrap gap-2 sm:flex-col sm:flex-nowrap sm:gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-2">
                  {/* 타자/투수 탭 */}
                  <div className="order-1 grid w-full grid-cols-2 bg-card-2/70 border border-line/70 p-1 rounded-xl sm:order-none sm:inline-flex sm:w-auto">
                    <button
                      onClick={() => handlePositionTabChange('BATTER')}
                      className={`h-11 flex-1 sm:flex-initial px-4 rounded-lg text-sm font-semibold transition-all ${
                        positionTab === 'BATTER' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                      }`}
                    >
                      타자
                    </button>
                    <button
                      onClick={() => handlePositionTabChange('PITCHER')}
                      className={`h-11 flex-1 sm:flex-initial px-4 rounded-lg text-sm font-semibold transition-all ${
                        positionTab === 'PITCHER' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                      }`}
                    >
                      투수
                    </button>
                  </div>

                  {/* 북원(2부) / 영서(3부) 리그 전환 (항상 표시) */}
                  <div className="order-2 grid w-full grid-cols-2 items-center gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl sm:order-none sm:inline-flex sm:w-auto">
                    {leagueOptions.map((lg) => {
                      const div = getLeagueDivisionBadge(lg);
                      const active = leagueFilter === lg;
                      return (
                        <button
                          key={lg}
                          type="button"
                          onClick={() => setLeagueFilter(lg)}
                          className={`h-11 flex-1 sm:flex-initial px-3.5 rounded-lg text-sm font-semibold transition-all whitespace-nowrap ${
                            active
                              ? 'bg-slate-100 text-slate-900 shadow-sm'
                              : 'text-ink-2 hover:text-white'
                          }`}
                        >
                          {lg.replace('리그', '')} ({div})
                        </button>
                      );
                    })}
                  </div>

                  {/* 통합 시즌 선택: [통산] [◀] [시즌별/연도 ▾] [▶] */}
                  {(() => {
                    const yearOptions = seasonOptions.filter((s) => s !== 'ALL');
                    const curIdx = yearOptions.indexOf(period);
                    const olderTarget =
                      period === 'ALL'
                        ? (yearOptions[0] ?? null)
                        : curIdx >= 0 && curIdx < yearOptions.length - 1
                          ? yearOptions[curIdx + 1]
                          : null;
                    const newerTarget = period !== 'ALL' && curIdx > 0 ? yearOptions[curIdx - 1] : null;
                    return (
                      <div
                        className="order-3 flex w-full items-center gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl sm:order-none sm:inline-flex sm:w-auto"
                        role="group"
                        aria-label="시즌 기간 선택"
                      >
                        <button
                          type="button"
                          onClick={() => setPeriod('ALL')}
                          title={seasonSpanLabel ? `리그 통산 (${seasonSpanLabel})` : '리그 통산'}
                          className={`h-11 px-3 sm:px-3.5 rounded-lg text-sm font-semibold transition-all whitespace-nowrap ${
                            period === 'ALL'
                              ? 'bg-slate-100 text-slate-900 shadow-sm'
                              : 'text-ink-2 hover:text-white hover:bg-white/[0.06]'
                          }`}
                        >
                          리그 통산
                        </button>
                        <span className="h-5 w-px bg-white/10 mx-0.5" aria-hidden="true" />
                        <button
                          type="button"
                          onClick={() => olderTarget && setPeriod(olderTarget)}
                          disabled={!olderTarget}
                          aria-label="이전 시즌"
                          title={olderTarget ? `${olderTarget} 시즌으로` : '가장 오래된 시즌'}
                          className={`inline-flex items-center justify-center w-9 h-11 rounded-lg transition-colors ${
                            olderTarget
                              ? 'text-ink-2 hover:text-white hover:bg-white/[0.06]'
                              : 'text-ink-3/40 cursor-not-allowed'
                          }`}
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <CustomSelectSheet
                          value={period}
                          onChange={setPeriod}
                          ariaLabel="연도별 시즌 선택"
                          sheetTitle="시즌 선택"
                          align="center"
                          options={seasonOptions.map((s) => ({
                            value: s,
                            label: s === 'ALL' ? '시즌별' : `${s}`
                          }))}
                          className={`h-11 flex-1 min-w-0 px-2.5 sm:px-3 rounded-lg text-sm font-semibold cursor-pointer transition-colors sm:flex-initial ${
                            period !== 'ALL'
                              ? 'bg-slate-100 text-slate-900 shadow-sm'
                              : 'bg-card-2 text-ink-2 hover:text-white'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => newerTarget && setPeriod(newerTarget)}
                          disabled={!newerTarget}
                          aria-label="다음 시즌"
                          title={newerTarget ? `${newerTarget} 시즌으로` : '최신 시즌'}
                          className={`inline-flex items-center justify-center w-9 h-11 rounded-lg transition-colors ${
                            newerTarget
                              ? 'text-ink-2 hover:text-white hover:bg-white/[0.06]'
                              : 'text-ink-3/40 cursor-not-allowed'
                          }`}
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })()}

                  <button
                    type="button"
                    onClick={() => setMobileFiltersOpen((v) => !v)}
                    className={`sm:hidden order-5 inline-flex shrink-0 items-center justify-center gap-1.5 h-11 min-h-[44px] px-3 rounded-xl text-sm font-semibold border transition-colors ${
                      activeSecondaryFilterCount > 0 || mobileFiltersOpen
                        ? 'bg-white/10 text-white border-white/25'
                        : 'bg-card-2/70 text-slate-200 border-line'
                    }`}
                  >
                    <SlidersHorizontal className="w-4 h-4 text-ink-2" />
                    세부 필터
                    {activeSecondaryFilterCount > 0 && (
                      <span className="px-1.5 rounded-full bg-gold text-slate-950 text-[11px] font-bold leading-4">
                        {activeSecondaryFilterCount}
                      </span>
                    )}
                    {mobileFiltersOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>
                </div>

                {/* 우측: 검색(1벌) + 간단/상세 + 테이블/도감카드 */}
                <div className="contents sm:flex sm:w-full sm:flex-wrap sm:items-center sm:justify-end sm:gap-2 lg:w-auto">
                  <div className="relative order-4 min-w-0 flex-1 sm:order-none sm:flex-initial sm:w-48 lg:w-52">
                    <Search className="w-3.5 h-3.5 text-ink-3 absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={tableQuery ?? ''}
                      onChange={(e) => setTableQuery(e.target.value)}
                      placeholder={narrowSearch ? '이름·팀 찾기...' : '목록 내 이름·팀 찾기...'}
                      aria-label="목록 내 이름·팀 검색"
                      className="w-full h-11 bg-card-2/70 border border-line focus:border-gold/60 focus:ring-2 focus:ring-gold/10 rounded-xl pl-7 pr-8 sm:pl-9 text-sm text-white placeholder:text-ink-3 outline-none transition-colors"
                    />
                    {tableQuery && (
                      <button
                        type="button"
                        onClick={() => setTableQuery('')}
                        aria-label="목록 검색어 지우기"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-ink-3 hover:text-slate-300"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {viewMode === 'table' && (
                    <div className="hidden sm:inline-flex sm:w-auto bg-card-2/70 border border-line/70 p-1 rounded-xl" role="group" aria-label="표 보기 범위">
                      {([
                        ['basic', '기본'],
                        ['full', '상세'],
                        ['saber', '세이버']
                      ] as [string, string][]).map(([mode, label]) => {
                        const active = tableDetailMode === mode;
                        return (
                          <button
                            key={mode}
                            onClick={() => setTableDetailMode(mode as 'basic' | 'full' | 'saber')}
                            className={`h-10 sm:h-11 flex-1 sm:flex-initial px-3 rounded-lg text-sm font-semibold transition-colors ${
                              active ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="order-7 grid w-full grid-cols-2 bg-card-2/70 border border-line/70 p-1 rounded-xl sm:order-none sm:inline-flex sm:w-auto">
                    <button
                      onClick={() => setViewMode('table')}
                      className={`inline-flex items-center justify-center gap-1.5 h-10 sm:h-11 flex-1 sm:flex-initial px-3 rounded-lg text-sm font-semibold transition-colors ${
                        viewMode === 'table' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-3 hover:text-slate-100'
                      }`}
                    >
                      <Table2 className="w-4 h-4" />
                      표 보기
                    </button>
                    <button
                      onClick={() => setViewMode('cards')}
                      className={`inline-flex items-center justify-center gap-1.5 h-10 sm:h-11 flex-1 sm:flex-initial px-3 rounded-lg text-sm font-semibold transition-colors ${
                        viewMode === 'cards' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-3 hover:text-slate-100'
                      }`}
                    >
                      <LayoutGrid className="w-4 h-4" />
                      카드 도감
                    </button>
                  </div>
                </div>
              </div>

              {/* 2행: 티어 + 규정 충족 + 이닝 기준 + 안내 */}
              <div className={`${mobileFiltersOpen ? 'flex' : 'hidden sm:flex'} flex-wrap items-center justify-between gap-3 pt-3 border-t border-line/80`}>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex flex-wrap items-center gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl">
                    {(['ALL', ...TIER_LIST] as const).map((t) => (
                      <button
                        key={t}
                        onClick={() => setTierFilter(t)}
                        className={`h-10 px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                          tierFilter === t
                            ? 'bg-slate-100 text-slate-900 shadow-sm'
                            : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {t === 'ALL' ? '전체' : t}
                      </button>
                    ))}
                  </div>

                  <label
                    className="inline-flex items-center gap-2 cursor-pointer select-none min-h-[44px] bg-card-2/70 border border-line/70 px-3 rounded-xl"
                    title={
                      period === 'ALL'
                        ? positionTab === 'BATTER'
                          ? '역대 기록실과 동일한 통산 최소 300타석 이상 타자만 표시'
                          : '역대 기록실과 동일한 통산 최소 60.0이닝(180아웃) 이상 투수만 표시'
                        : positionTab === 'BATTER'
                          ? '협회 규정타석(팀 정식경기 × 2) 충족자만 표시'
                          : '협회 규정이닝(팀 정식경기 × 2) 및 정식경기 1/2 이상 등판 충족자만 표시'
                    }
                  >
                    <input
                      type="checkbox"
                      checked={qualifiedOnly}
                      onChange={(e) => setQualifiedOnly(e.target.checked)}
                      className="accent-gold w-4 h-4 rounded"
                    />
                    <span className="text-xs text-slate-200 font-semibold">
                      {period === 'ALL'
                        ? positionTab === 'BATTER'
                          ? '원주 리그 통산 300타석+만'
                          : '원주 리그 통산 60이닝+만'
                        : positionTab === 'BATTER'
                          ? '규정 타석 충족만'
                          : '규정 이닝·등판만'}
                    </span>
                  </label>

                  {positionTab === 'PITCHER' && (
                    <div className="inline-flex items-center gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl">
                      <span className="text-xs text-ink-2 px-2 font-semibold">자책 기준</span>
                      {[7, 9].map((basis) => (
                        <button
                          key={basis}
                          onClick={() => setEraBasis(basis)}
                          className={`h-9 px-3 rounded-lg text-xs font-semibold transition-colors ${
                            eraBasis === basis ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                          }`}
                        >
                          {basis}이닝
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-4">
                  <button
                    onClick={() => setShowGlossary(true)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-200 hover:text-gold-soft transition-colors"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    용어가 헷갈리나요?
                  </button>
                  <button
                    onClick={() => setShowTierGuide(true)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-ink-2 hover:text-white transition-colors"
                  >
                    <Info className="w-3.5 h-3.5" />
                    티어·규정 기준
                  </button>
                </div>
              </div>
            </section>

            {/* 표 보기 vs 카드 도감 */}
            {viewMode === 'table' ? (
              <section ref={tableSectionRef} className="bg-card rounded-2xl overflow-hidden scroll-mt-2">
                {/* 현재 정렬 기준 1줄 — 활성 열 헤더(골드 밑줄)와 함께 어떤 지표로 줄 세우는지 명확히 보여준다 */}
                <div className="px-3 sm:px-4 py-1.5 bg-gold/[0.07] border-b border-line/70 flex items-center justify-between gap-2 text-[11px] sm:text-xs">
                  <span data-testid="sort-indicator" className="font-bold text-gold-soft whitespace-nowrap">
                    정렬: {sortLabelFor(sortConfig.key, positionTab, eraBasis)} ·{' '}
                    {sortConfig.dir === 'asc' ? '낮은 순 ↑' : '높은 순 ↓'}
                  </span>
                  <span className="hidden sm:inline text-ink-3 truncate">열 머리글을 누르면 그 지표로 정렬</span>
                </div>
                <div className="px-3 sm:px-4 py-2.5 bg-card-2/80 border-b border-line/80 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
                  <span className="sm:hidden">항목 칩으로 지표 전환 · 선수 탭 시 상세</span>
                  <div className="hidden sm:flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>
                      {tableDetailMode === 'basic'
                        ? positionTab === 'BATTER'
                          ? '기본 핵심 지표만 표시 중입니다. 2루타·3루타·득점·볼넷·도루 등은 [상세]에서 볼 수 있습니다.'
                          : '기본 핵심 지표만 표시 중입니다. 볼넷·피안타·FIP·ERA− 등은 [상세]에서 볼 수 있습니다.'
                        : tableDetailMode === 'saber' && positionTab === 'BATTER'
                        ? '세이버 지표 보기입니다. 가중출루율·조정득점창출력은 리그 기록 기반 추정치이며 연도·리그 평균으로 보정했습니다.'
                        : tableOverflow
                        ? '전체 세부 한글 기록을 표시 중입니다. 좌우로 스크롤해 확인하세요.'
                        : '전체 세부 한글 기록을 표시 중입니다.'}
                    </span>
                    {period === 'ALL' && positionTab === 'BATTER' && (
                      <span className="text-ink-3">
                        · 홈런 구분(장외/G)은 박스스코어 스코어북 기준이며, 2014·2018년 홈런 3건은 미분류입니다.
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="hidden lg:inline text-ink-3">위 TOP 4는 W-Score 순 · 표는 선택한 열 기준</span>
                    {sortConfig.key !== 'tier' ? (
                      <button
                        type="button"
                        onClick={() => handleSort('tier')}
                        className="text-[11px] font-semibold text-brand-soft hover:text-white transition-colors"
                        title="위 TOP 4 카드와 같은 W-Score(티어 점수) 순으로 아래 표를 정렬합니다"
                      >
                        점수순으로 보기
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSort(positionTab === 'PITCHER' ? 'eraSafe' : 'avg')}
                        className="text-[11px] font-semibold text-brand-soft hover:text-white transition-colors"
                        title={`기본 정렬(${positionTab === 'PITCHER' ? '평균자책 낮은 순' : '타율 높은 순'})로 되돌립니다`}
                      >
                        {positionTab === 'PITCHER' ? 'ERA순으로 보기' : '타율순으로 보기'}
                      </button>
                    )}
                    <span className="hidden sm:inline text-ink-3">행 클릭 → 선수 도감 상세</span>
                    <button
                      type="button"
                      onClick={() => tableSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                      className="text-[11px] font-semibold text-brand-soft hover:text-white transition-colors"
                      title="표 맨 위로 이동"
                    >
                      맨 위로 ↑
                    </button>
                  </div>
                </div>
                {/* 모바일(sm 미만) — 표 바로 위 핵심 지표 칩 3개 (가로 스와이프 대신 지표 전환) */}
                <div className="sm:hidden px-3 py-2 border-b border-line/70 bg-card-2/40">
                  <div
                    className="grid grid-cols-3 w-full gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl"
                    role="group"
                    aria-label="모바일 지표 전환"
                  >
                    {mobileGroupTabs.map((t) => {
                      const active = mobileStatGroup === t.key;
                      return (
                        <button
                          key={t.key}
                          type="button"
                          data-testid={`mobile-stat-chip-${t.key}`}
                          aria-pressed={active}
                          onClick={() => setMobileStatGroup(t.key)}
                          className={`h-9 rounded-lg text-xs font-extrabold whitespace-nowrap transition-colors ${
                            active ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                          }`}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {/* 내부 68vh 스크롤 제거 → 페이지 자연 스크롤. 페이지당 20명이라 "1–20명 표시" 안내와 실제 행 수가 일치한다 */}
                <div ref={tableScrollRef} className="overflow-x-auto overscroll-x-contain">
                  {/* 모바일(sm 미만) — 칩 그룹 3열 컴팩트 표: 360/390px에 가로 스크롤 0 */}
                  <table
                    data-testid="mobile-ranking-table"
                    className="w-full table-fixed text-left border-collapse tabular-nums sm:hidden"
                  >
                    <colgroup>
                      <col className="w-[28px]" />
                      <col />
                      {mobileCols[mobileStatGroup].map((c) => (
                        <col key={c.sortKey} className="w-[64px]" />
                      ))}
                    </colgroup>
                    <thead className="sticky top-0 z-20 bg-card-2 shadow-[0_2px_10px_rgba(0,0,0,0.45)]">
                      <tr className="bg-card-2 border-b border-line">
                        <th className="py-2 px-0.5 text-center text-[11px] font-bold text-ink-2">순위</th>
                        <StatTh
                          label="선수 · 팀"
                          sortKey="name"
                          sortConfig={sortConfig}
                          onSort={handleSort}
                          align="left"
                          className="!px-1.5"
                        />
                        {mobileCols[mobileStatGroup].map((c) => (
                          <MobileStatTh
                            key={c.sortKey}
                            label={c.label}
                            tip={c.tip}
                            sortKey={c.sortKey}
                            sortConfig={sortConfig}
                            onSort={handleSort}
                          />
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/65 text-[12px]">
                      {pagedRows.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-14 text-center text-ink-2">
                            선택한 조건에 해당하는 기록이 없습니다.
                          </td>
                        </tr>
                      ) : (
                        pagedRows.map((row: any, idx: number) => {
                          const { player, team, stats, tier } = row;
                          const rank = (safePage - 1) * pageSize + idx + 1;
                          return (
                            <tr
                              key={player.id}
                              {...rowActivateProps(
                                () => openPlayerProfile(player.id, positionTab),
                                `${player.name} 선수 도감 열기`
                              )}
                              className={`hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-brand transition-colors cursor-pointer group${
                                rank === 1 ? ' rank-one-row' : ''
                              }`}
                            >
                              <td className="py-2.5 px-0.5 text-center">
                                <RankNumber rank={rank} />
                              </td>
                              <td className="py-2.5 px-1.5 min-w-0">
                                <div className="flex items-center gap-1 flex-wrap min-w-0">
                                  <span className="text-[13px] font-bold text-white group-hover:text-brand-soft transition-colors whitespace-nowrap">
                                    {player.name}
                                  </span>
                                  {crownMark(player.id)}
                                  <span className="inline-flex items-center gap-1 shrink-0">
                                    <TierBadge tier={tier} size="sm" type={positionTab} />
                                    <TierChangeBadge change={tierChangeFor(player.id, tier)} />
                                  </span>
                                  {duplicateNames.has(player.name) && (
                                    <span className="text-[10px] font-mono px-1 py-0.5 rounded bg-slate-700/80 text-slate-300">
                                      {getPlayerSpanLabel(player)}
                                    </span>
                                  )}
                                  {eraLeaderIds.has(player.id) && <EraAwardBadge tip={eraBadgeTip} />}
                                </div>
                                <div className="mt-1 flex items-center gap-1 min-w-0 overflow-hidden">
                                  <TeamBadge team={team} />
                                </div>
                              </td>
                              {mobileCols[mobileStatGroup].map((c) => (
                                <td key={c.sortKey} className={`py-2.5 px-1.5 tabular-nums ${c.tdClass}`}>
                                  {c.render(row)}
                                </td>
                              ))}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>

                  <table className="hidden sm:table w-full text-left border-collapse tabular-nums">
                    <thead className="sticky top-0 z-20 bg-card-2 shadow-[0_2px_10px_rgba(0,0,0,0.45)]">
                      <tr className="bg-card-2 border-b border-line">
                        <th className="sticky-col left-0 py-2 sm:py-2.5 px-1 text-center text-[11px] font-bold text-ink-2 w-[38px] min-w-[38px] sm:w-[52px] sm:min-w-[52px]">순위</th>
                        <StatTh label="선수 · 팀" sortKey="name" sortConfig={sortConfig} onSort={handleSort} align="left" className="sticky-col sticky-col-edge left-[38px] sm:left-[52px] w-[140px] min-w-[140px] max-w-[156px] sm:w-auto sm:min-w-[196px] sm:max-w-none" dense />
                        <StatTh label="티어" sortKey="tier" sortConfig={sortConfig} onSort={handleSort} align="center" className="hidden sm:table-cell w-12" dense />
                        <StatTh label="경기" sub="G" tip="출전한 총 경기 수" sortKey="g" sortConfig={sortConfig} onSort={handleSort} dense />

                        {positionTab === 'BATTER' ? (
                          tableDetailMode === 'basic' ? (
                            <>
                              <StatTh label="타석" sub="PA" tip="타격하러 들어선 모든 횟수 (볼넷·사구 포함)" sortKey="pa" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="안타" sub="H" tip="1루타~홈런을 모두 합친 안타 수" sortKey="h" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="홈런" sub="HR" tip="장외홈런 + G홈런 합산 총 홈런 수" sortKey="hr" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="타점" sub="RBI" tip="내 타격으로 주자가 득점한 수" sortKey="rbi" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="타율" sub="AVG" tip="타수 대비 안타 비율 (.300 = 3할)" sortKey="avg" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="출루율" sub="OBP" tip="안타·볼넷·사구로 살아 나간 비율" sortKey="obp" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="장타율" sub="SLG" tip="타수당 평균 진루한 베이스 수" sortKey="slg" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="출루+장타" sub="OPS" tip="출루율 + 장타율! 타자의 종합 공격력 지표" sortKey="ops" sortConfig={sortConfig} onSort={handleSort} className="min-w-[130px] px-4" dense />
                            </>
                          ) : tableDetailMode === 'saber' ? (
                            <>
                              <StatTh label="타석" sub="PA" tip="타격하러 들어선 모든 횟수" sortKey="pa" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="타율" sub="AVG" tip="타수 대비 안타 비율" sortKey="avg" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="출루율" sub="OBP" tip="살아 나간 비율" sortKey="obp" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="장타율" sub="SLG" tip="장타력 지표" sortKey="slg" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="출루+장타" sub="OPS" tip="출루율 + 장타율" sortKey="ops" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="순장타율" sub="IsoP" tip="장타율 − 타율. 안타가 얼마나 멀리 갔는지(순수 장타력)" sortKey="isop" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="인플레이 타율" sub="BABIP" tip="홈런·삼진 제외, 인플레이된 타구가 안타가 된 비율. 높으면 운이 좋았을 수 있음" sortKey="babip" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="가중출루율(추정)" sub="wOBA" tip="안타 종류·볼넷에 가중치를 둔 출루 지표. 리그 기록 기반 추정치" sortKey="woba" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="조정득점창출력(추정)" sub="wRC+" tip="연도·리그 평균 대비 득점 생산력. 100 = 평균. 리그 기록 기반 추정치" sortKey="wrcPlus" sortConfig={sortConfig} onSort={handleSort} className="min-w-[110px]" dense />
                              <StatTh label="볼삼비" sub="BB/K" tip="삼진 1개당 볼넷 수" sortKey="bbk" sortConfig={sortConfig} onSort={handleSort} dense />
                            </>
                          ) : (
                            <>
                              <StatTh label="타수" sub="AB" tip="볼넷·사구·희생을 뺀 실제 타격 횟수" sortKey="ab" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="안타" sub="H" tip="모든 안타 합계" sortKey="h" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="2루타" sub="2B" tip="2루까지 진루한 안타" sortKey="d2" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="3루타" sub="3B" tip="3루까지 진루한 안타" sortKey="d3" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="통합홈런" sub="HR" tip="장외홈런 + G홈런 합계" sortKey="hr" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="장외홈런" sub="OTF" tip="담장을 넘긴 장외홈런 (스코어북 실측 연도 구분)" sortKey="hrOtf" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="G홈런" sub="ITPHR" tip="그라운드 홈런 (스코어북 G홈·4G 실측 연도 구분)" sortKey="hrG" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="타점" sub="RBI" tip="내 타격으로 들어온 점수" sortKey="rbi" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="득점" sub="R" tip="내가 직접 홈을 밟은 점수" sortKey="r" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="도루" sub="SB" tip="도루 성공 수" sortKey="sb" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="볼넷" sub="BB" tip="볼 4개로 1루 진출" sortKey="bb" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="사구" sub="HBP" tip="몸에 맞는 공으로 진출" sortKey="hbp" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="삼진" sub="SO" tip="삼진 아웃 수" sortKey="so" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="타율" sub="AVG" tip="타수 대비 안타 비율" sortKey="avg" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="출루율" sub="OBP" tip="살아 나간 비율" sortKey="obp" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="장타율" sub="SLG" tip="장타력 지표" sortKey="slg" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="출루+장타" sub="OPS" tip="출루율 + 장타율" sortKey="ops" sortConfig={sortConfig} onSort={handleSort} className="min-w-[100px] px-3" dense />
                              <StatTh label="타석" sub="PA" tip="타격하러 들어선 모든 횟수" sortKey="pa" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="총루타" sub="TB" tip="1루=1, 2루=2, 3루=3, 홈런=4 합산 루타" sortKey="tb" sortConfig={sortConfig} onSort={handleSort} dense />
                              <StatTh label="볼삼비" sub="BB/K" tip="삼진 1개당 볼넷 수" sortKey="bbk" sortConfig={sortConfig} onSort={handleSort} dense />
                            </>
                          )
                        ) : tableDetailMode === 'basic' ? (
                          <>
                            <StatTh label="승-패-세" sub="W-L-SV" tip="승리 - 패배 - 세이브" sortKey="w" sortConfig={sortConfig} onSort={handleSort} align="center" dense />
                            <StatTh label="이닝" sub="IP" tip="던진 이닝 수 (.1=1/3, .2=2/3)" sortKey="outs" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="탈삼진" sub="SO" tip="삼진으로 잡은 아웃 수" sortKey="so" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label={`평균자책(${eraBasis}이닝)`} sub="ERA" tip={`${eraBasis}이닝 기준 평균 내주는 자책점 (낮을수록 우수)`} sortKey="eraSafe" sortConfig={sortConfig} onSort={handleSort} className="min-w-[135px] px-4" dense />
                            <StatTh label="이닝당 주자" sub="WHIP" tip="1이닝당 안타+볼넷 허용 수 (낮을수록 안정적)" sortKey="whipSafe" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="7이닝 삼진" sub="K/7" tip="원주 7이닝 환산 탈삼진 수" sortKey="k7" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="9이닝 삼진" sub="K/9" tip="9이닝 환산 탈삼진 수" sortKey="k9Safe" sortConfig={sortConfig} onSort={handleSort} dense />
                          </>
                        ) : tableDetailMode === 'saber' ? (
                          <>
                            <StatTh label="이닝" sub="IP" tip="던진 이닝 수" sortKey="outs" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label={`평균자책(${eraBasis}이닝)`} sub="ERA" tip={`${eraBasis}이닝 기준 자책점`} sortKey="eraSafe" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="FIP(참고)" sub="FIP" tip="홈런·볼넷·사구·탈삼진 기반 참고 지표 (MLB 상수·리그 평균 ERA 보정, 안타·장타 허용 미반영)" sortKey="fip" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="ERA−(참고)" sub="ERA−" tip="연도·리그 평균(100) 대비 실점 비율. 낮을수록 우수 (통산은 이닝 가중 기대자책 기준)" sortKey="eraMinus" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="삼진−볼넷%" sub="K%−BB%" tip="상대 타자 대비 탈삼진율에서 볼넷율을 뺀 지표" sortKey="kPctMinusBbPct" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="삼진/볼넷" sub="K/BB" tip="볼넷 1개당 탈삼진 수 (볼넷 0이면 —)" sortKey="kbbSafe" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="이닝당 투구수" sub="P/IP" tip="1이닝당 평균 투구 수 (투구수 미기록 시 —)" sortKey="pPerIp" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="타자당 투구수" sub="P/BF" tip="상대 타자 1명당 평균 투구 수" sortKey="pPerBf" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="피출루율" sub="OBA" tip="피안타·볼넷·사구 허용 비율 (원천 희비 미포함 시 희비 미반영 근사)" sortKey="oba" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="피안타율" sub="BAA" tip="피타수 대비 피안타 비율" sortKey="baa" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="인플레이 피안타율" sub="피BABIP" tip="홈런·삼진 제외 인플레이 타구가 안타로 연결된 비율 (희비 미포함 시 희비 미반영)" sortKey="babipAgainst" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="비자책 비율" sub="비자책%" tip="총 실점 중 자책점을 제외한 비율 (실점 0이면 —)" sortKey="unearnedRatio" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label={`${eraBasis}이닝당 폭투`} sub={`WP/${eraBasis}`} tip={`${eraBasis}이닝 환산 폭투 수`} sortKey="wpPerBasis" sortConfig={sortConfig} onSort={handleSort} dense />
                          </>
                        ) : (
                          <>
                            <StatTh label="승" sub="W" tip="승리 횟수" sortKey="w" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="패" sub="L" tip="패배 횟수" sortKey="l" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="세이브" sub="SV" tip="경기 마무리 성공" sortKey="sv" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="홀드" sub="HLD" tip="리드를 지키고 마운드 인계" sortKey="hld" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="이닝" sub="IP" tip="던진 이닝 수" sortKey="outs" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="상대타자" sub="BF" tip="상대한 총 타자 수" sortKey="bfTotal" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="투구수" sub="NP" tip="던진 총 투구 수" sortKey="npTotal" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="피안타" sub="H" tip="허용한 안타 수" sortKey="h" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="피홈런" sub="HR" tip="허용한 홈런 수" sortKey="hr" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="실점" sub="R" tip="실책 포함 총 실점" sortKey="r" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="자책" sub="ER" tip="투수 책임 실점" sortKey="er" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="볼넷" sub="BB" tip="허용한 볼넷 수" sortKey="bb" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="사구" sub="HBP" tip="몸에 맞는 공 허용 수" sortKey="hbp" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="탈삼진" sub="SO" tip="삼진 아웃 수" sortKey="so" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="폭투" sub="WP" tip="포수가 잡지 못한 공" sortKey="wpTotal" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="피안타율" sub="BAA" tip="피타수 대비 피안타 비율" sortKey="baa" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="평균자책" sub={`ERA · ${eraBasis}이닝`} tip={`${eraBasis}이닝 기준 평균자책점`} sortKey="eraSafe" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="이닝당 주자" sub="WHIP" tip="1이닝당 안타+볼넷 허용 수" sortKey="whipSafe" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="삼진/7" sub="K/7" tip="7이닝 환산 탈삼진" sortKey="k7" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="삼진/9" sub="K/9" tip="9이닝 환산 탈삼진" sortKey="k9Safe" sortConfig={sortConfig} onSort={handleSort} dense />
                            <StatTh label="볼넷/9" sub="BB/9" tip="9이닝 환산 볼넷 (낮을수록 제구 우수)" sortKey="bb9Safe" sortConfig={sortConfig} onSort={handleSort} dense />
                          </>
                        )}
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-line/65 text-sm">
                      {pagedRows.length === 0 ? (
                        <tr>
                          <td colSpan={24} className="py-14 text-center text-ink-2">
                            선택한 조건에 해당하는 기록이 없습니다.
                          </td>
                        </tr>
                      ) : (
                        pagedRows.map((row: any, idx: number) => {
                          const { player, team, league, leagueGroupCode, stats, tier, tierScore } = row;
                          const rank = (safePage - 1) * pageSize + idx + 1;
                          return (
                            <tr
                              key={player.id}
                              {...rowActivateProps(
                                () => openPlayerProfile(player.id, positionTab),
                                `${player.name} 선수 도감 열기`
                              )}
                              className={`hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-brand transition-colors cursor-pointer group${
                                rank === 1 ? ' rank-one-row' : ''
                              }`}
                            >
                              <td className="sticky-col left-0 py-2.5 sm:py-3 px-1 text-center w-[38px] min-w-[38px] sm:w-[52px] sm:min-w-[52px]">
                                <RankNumber rank={rank} />
                              </td>

                              <td className="sticky-col sticky-col-edge left-[38px] sm:left-[52px] py-2.5 sm:py-3 px-1 sm:px-2 w-[140px] min-w-[140px] max-w-[156px] sm:w-auto sm:min-w-[196px] sm:max-w-none">
                                <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
                                  <span className="font-bold text-white group-hover:text-brand-soft transition-colors whitespace-nowrap">
                                    {player.name}
                                  </span>
                                  {crownMark(player.id)}
                                  <span className="sm:hidden inline-flex items-center gap-1 shrink-0">
                                    <TierBadge tier={tier} size="sm" type={positionTab} />
                                    <TierChangeBadge change={tierChangeFor(player.id, tier)} />
                                  </span>
                                  {duplicateNames.has(player.name) && (
                                    <span
                                      title="동명이인/분리 기록 구분용 활동 기간"
                                      className="text-[11px] font-mono px-1 sm:px-1.5 py-0.5 rounded bg-slate-700/80 text-slate-300"
                                    >
                                      {getPlayerSpanLabel(player)}
                                    </span>
                                  )}
                                  {player.backNumber != null && (
                                    <span className="hidden sm:inline text-[11px] font-mono text-ink-3">#{player.backNumber}</span>
                                  )}
                                  <span className="hidden sm:inline-flex">
                                    <ArchetypeChip type={positionTab} stats={stats} />
                                  </span>
                                  {eraLeaderIds.has(player.id) && <EraAwardBadge tip={eraBadgeTip} />}
                                  {stats.officialQualified && (
                                    <span
                                      title={
                                        positionTab === 'PITCHER'
                                          ? '협회 규정이닝(팀 정식경기 × 2) 및 정식경기 1/2 이상 등판 충족'
                                          : '리그 규정(정식경기 × 2) 타석 충족'
                                      }
                                      className="hidden sm:inline-flex text-[11px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300"
                                    >
                                      규정충족
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1 sm:gap-1.5 max-w-full overflow-hidden">
                                  <TeamBadge team={team} />
                                  <span className="hidden sm:inline-flex">
                                    <DivisionChip league={league} groupCode={leagueGroupCode} />
                                  </span>
                                </div>
                              </td>

                              <td className="hidden sm:table-cell py-3 px-1 text-center">
                                <div className="inline-flex flex-col items-center gap-0.5" title={`W-Score ${tierScore} / 100`}>
                                  <TierBadge tier={tier} size="sm" type={positionTab} />
                                  <TierChangeBadge change={tierChangeFor(player.id, tier)} />
                                  {tier !== 'UNRANKED' && (
                                    <span className="text-[11px] font-mono text-ink-3 tabular-nums">{tierScore}점</span>
                                  )}
                                </div>
                              </td>

                              <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.g}</td>

                              {positionTab === 'BATTER' ? (
                                tableDetailMode === 'basic' ? (
                                  <>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.pa}</td>
                                    <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.h}</td>
                                    <td className="py-3 px-1 text-right font-mono font-bold text-slate-200 tabular-nums">
                                      <span>{stats.hr}</span>
                                      {/* 장외홈런이 1개 이상일 때만 무테 슬림 골드 텍스트 — 0이면 숫자만 깔끔하게 */}
                                      {(stats.hrOtf ?? 0) >= 1 && (
                                        <span className="block text-[11px] leading-none font-medium text-[#E5B84B]/85 mt-0.5 tabular-nums whitespace-nowrap">
                                          장외 {stats.hrOtf}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.rbi}</td>
                                    <td className="py-3 px-1 text-right font-mono font-semibold text-white tabular-nums">{formatRate(stats.avg)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{formatRate(stats.obp)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{formatRate(stats.slg)}</td>
                                    <td className="py-3 px-1 text-right">
                                      <div className="flex flex-col items-end gap-1">
                                        <span className="font-mono font-bold text-slate-50 tabular-nums">{stats.ops.toFixed(3)}</span>
                                        <div className="w-20 h-1.5 bg-card-2 rounded-full overflow-hidden">
                                          <div className="h-full bg-brand rounded-full" style={{ width: `${Math.min(100, (stats.ops / 1.35) * 100)}%` }} />
                                        </div>
                                      </div>
                                    </td>
                                  </>
                                ) : tableDetailMode === 'saber' ? (
                                  <>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.pa}</td>
                                    <td className="py-3 px-1 text-right font-mono font-semibold text-white tabular-nums">{formatRate(stats.avg)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{formatRate(stats.obp)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{formatRate(stats.slg)}</td>
                                    <td className="py-3 px-1 text-right font-mono font-bold text-slate-50 tabular-nums">{stats.ops.toFixed(3)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.isop == null ? '—' : formatRate(stats.isop)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.babip == null ? '—' : formatRate(stats.babip)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.woba == null ? '—' : formatRate(stats.woba)}</td>
                                    <td className="py-3 px-1 text-right font-mono font-black text-brand-soft tabular-nums">{stats.wrcPlus == null ? '—' : Math.round(stats.wrcPlus)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.bbk.toFixed(2)}</td>
                                  </>
                                ) : (
                                  <>
                                    <td className="py-3 px-1 text-right font-mono text-ink-3 tabular-nums">{stats.ab}</td>
                                    <td className="py-3 px-1 text-right font-mono font-semibold text-slate-100 tabular-nums">{stats.h}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.d2}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.d3}</td>
                                    <td className="py-3 px-1 text-right font-mono font-bold text-amber-200 tabular-nums">{stats.hr}</td>
                                    <td className="py-3 px-1 text-right font-mono text-rose-300 tabular-nums">{stats.hrOtf == null ? '—' : stats.hrOtf}</td>
                                    <td className="py-3 px-1 text-right font-mono text-teal-300 tabular-nums">{stats.hrG == null ? '—' : stats.hrG}</td>
                                    <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.rbi}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.r}</td>
                                    <td className="py-3 px-1 text-right font-mono text-cyan-300 tabular-nums">{stats.sb}</td>
                                    <td className="py-3 px-1 text-right font-mono text-emerald-300 tabular-nums">{stats.bb}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-3 tabular-nums">{stats.hbp}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-3 tabular-nums">{stats.so}</td>
                                    <td className="py-3 px-1 text-right font-mono font-semibold text-white tabular-nums">{formatRate(stats.avg)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{formatRate(stats.obp)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{formatRate(stats.slg)}</td>
                                    <td className="py-3 px-1 text-right font-mono font-bold text-slate-50 tabular-nums">{stats.ops.toFixed(3)}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.pa}</td>
                                    <td className="py-3 px-1 text-right font-mono text-sky-300 tabular-nums">{stats.tb}</td>
                                    <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.bbk.toFixed(2)}</td>
                                  </>
                                )
                              ) : tableDetailMode === 'basic' ? (
                                <>
                                  <td className="py-3 px-1 text-center font-mono whitespace-nowrap tabular-nums">
                                    <span className="text-emerald-400 font-bold">{stats.w}</span>-
                                    <span className="text-rose-400">{stats.l}</span>-
                                    <span className="text-sky-400">{stats.sv}</span>
                                  </td>
                                  <td className="py-3 px-1 text-right font-mono font-semibold text-white tabular-nums">{stats.ipDisplay}</td>
                                  <td className="py-3 px-1 text-right font-mono font-bold text-slate-200 tabular-nums">{stats.so}</td>
                                  <td className="py-3 px-1 text-right">
                                    <div className="flex flex-col items-end gap-1">
                                      <span className="font-mono font-bold text-gold-soft tabular-nums">{stats.eraSafe == null ? '—' : stats.eraSafe.toFixed(2)}</span>
                                      {stats.eraSafe != null && (
                                        <div className="w-20 h-1.5 bg-card-2 rounded-full overflow-hidden">
                                          <div
                                            className="h-full bg-gradient-to-r from-emerald-400 to-brand rounded-full"
                                            style={{ width: `${Math.max(12, Math.min(100, (1 - stats.eraSafe / (7 * (eraBasis / 7))) * 100))}%` }}
                                          />
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-300 tabular-nums">{stats.whipSafe == null ? '—' : stats.whipSafe.toFixed(2)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-300 tabular-nums">{stats.k7 == null ? '—' : stats.k7.toFixed(1)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.k9Safe == null ? '—' : stats.k9Safe.toFixed(1)}</td>
                                </>
                              ) : tableDetailMode === 'saber' ? (
                                <>
                                  <td className="py-3 px-1 text-right font-mono font-semibold text-white tabular-nums">{stats.ipDisplay}</td>
                                  <td className="py-3 px-1 text-right font-mono font-bold text-brand-soft tabular-nums">{stats.eraSafe == null ? '—' : stats.eraSafe.toFixed(2)}</td>
                                  <td className="py-3 px-1 text-right font-mono font-bold text-amber-300 tabular-nums">{stats.fip == null ? '—' : stats.fip.toFixed(2)}</td>
                                  <td className="py-3 px-1 text-right font-mono font-black text-cyan-300 tabular-nums">{stats.eraMinus == null ? '—' : Math.round(stats.eraMinus)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-emerald-300 tabular-nums">{stats.kPctMinusBbPct == null ? '—' : `${stats.kPctMinusBbPct >= 0 ? '+' : ''}${stats.kPctMinusBbPct.toFixed(1)}%`}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.kbbSafe == null ? '—' : stats.kbbSafe.toFixed(2)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.pPerIp == null ? '—' : stats.pPerIp.toFixed(1)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.pPerBf == null ? '—' : stats.pPerBf.toFixed(2)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.oba == null ? '—' : formatRate(stats.oba)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.baa == null ? '—' : formatRate(stats.baa)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-300 tabular-nums">{stats.babipAgainst == null ? '—' : formatRate(stats.babipAgainst)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.unearnedRatio == null ? '—' : `${(stats.unearnedRatio * 100).toFixed(1)}%`}</td>
                                  <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.wpPerBasis == null ? '—' : stats.wpPerBasis.toFixed(2)}</td>
                                </>
                              ) : (
                                <>
                                  <td className="py-3 px-1 text-right font-mono font-bold text-emerald-400 tabular-nums">{stats.w}</td>
                                  <td className="py-3 px-1 text-right font-mono text-rose-400 tabular-nums">{stats.l}</td>
                                  <td className="py-3 px-1 text-right font-mono text-sky-400 tabular-nums">{stats.sv}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-300 tabular-nums">{stats.hld}</td>
                                  <td className="py-3 px-1 text-right font-mono font-semibold text-white tabular-nums">{stats.ipDisplay}</td>
                                  <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.bfTotal == null ? '—' : stats.bfTotal}</td>
                                  <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.npTotal == null ? '—' : stats.npTotal}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-300 tabular-nums">{stats.h}</td>
                                  <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.hr}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-300 tabular-nums">{stats.r}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.er}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-300 tabular-nums">{stats.bb}</td>
                                  <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.hbp}</td>
                                  <td className="py-3 px-1 text-right font-mono font-bold text-amber-200 tabular-nums">{stats.so}</td>
                                  <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.wpTotal == null ? '—' : stats.wpTotal}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-200 tabular-nums">{stats.baa == null ? '—' : formatRate(stats.baa)}</td>
                                  <td className="py-3 px-1 text-right font-mono font-black text-brand-soft tabular-nums">{stats.eraSafe == null ? '—' : stats.eraSafe.toFixed(2)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-300 tabular-nums">{stats.whipSafe == null ? '—' : stats.whipSafe.toFixed(2)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-300 tabular-nums">{stats.k7 == null ? '—' : stats.k7.toFixed(1)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-slate-300 tabular-nums">{stats.k9Safe == null ? '—' : stats.k9Safe.toFixed(1)}</td>
                                  <td className="py-3 px-1 text-right font-mono text-ink-2 tabular-nums">{stats.bb9Safe == null ? '—' : stats.bb9Safe.toFixed(1)}</td>
                                </>
                              )}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                {pagination && (
                  <div className="border-t border-line/80 bg-card-2/50">{pagination}</div>
                )}
              </section>
            ) : (
              /* 수집형 도감 카드 그리드 */
              <div className="space-y-3">
                <div className="bg-card border border-line/70 rounded-2xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink-2">카드 정렬 기준</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(positionTab === 'BATTER'
                      ? [
                          ['ops', 'OPS'],
                          ['avg', '타율'],
                          ['hr', '홈런'],
                          ['tier', '티어'],
                          ['pa', '타석'],
                        ]
                      : [
                          ['eraSafe', 'ERA'],
                          ['w', '승리'],
                          ['so', '탈삼진'],
                          ['outs', '이닝'],
                          ['tier', '티어'],
                        ]
                    ).map(([key, label]) => {
                      const active = sortConfig.key === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleSort(key)}
                          className={`h-10 px-3 rounded-xl text-xs font-semibold whitespace-nowrap ${
                            active
                              ? 'bg-slate-100 text-slate-900 shadow-sm'
                              : 'bg-card-2/70 text-ink-2 hover:text-white border border-line'
                          }`}
                        >
                          {label} {active ? (sortConfig.dir === 'asc' ? '↑' : '↓') : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
                {pagedRows.length === 0 ? (
                  <div className="col-span-full bg-card rounded-2xl py-16 text-center text-ink-2 text-sm">
                    선택한 조건에 해당하는 기록이 없습니다.
                  </div>
                ) : (
                  pagedRows.map((row: any, idx: number) => {
                    const { player, team, league, leagueGroupCode, stats, tier, tierScore } = row;
                    const rank = (safePage - 1) * pageSize + idx + 1;
                    const allBars = computePkmnStatBars(player, stats, eraBasis);
                    const miniBars = allBars.slice(0, 3);
                    const totalPower = allBars.reduce((a, b) => a + b.value, 0);

                    return (
                      <div
                        key={player.id}
                        {...rowActivateProps(
                          () => openPlayerProfile(player.id, positionTab),
                          `${player.name} 선수 도감 열기`
                        )}
                        className={`group dex-card-${tier} border rounded-2xl p-4 sm:p-5 cursor-pointer transition-all hover:-translate-y-1 focus-visible:outline focus-visible:outline-1 focus-visible:outline-gold flex flex-col justify-between`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-3">
                            <span className="text-[11px] font-mono font-black text-ink-2">
                              {rank}위 <span className="text-slate-600 font-normal">· 종합 스탯 {totalPower}</span>
                            </span>
                            <span className="inline-flex items-center gap-1 shrink-0">
                              <TierBadge tier={tier} size="sm" type={positionTab} />
                              <TierChangeBadge change={tierChangeFor(player.id, tier)} />
                            </span>
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-xl bg-canvas/90 border border-line/80 flex flex-col items-center justify-center shrink-0 ring-1 ring-white/5">
                              <span className="text-base font-black text-white leading-none">
                                {player.backNumber != null ? player.backNumber : '—'}
                              </span>
                              <span className="text-[11px] font-bold text-brand-soft mt-0.5">
                                {positionTab === 'BATTER' ? '타자' : '투수'}
                              </span>
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-base font-black text-white group-hover:text-brand-soft truncate transition-colors">
                                {player.name}
                                {crownMark(player.id, 'md')}
                              </h3>
                              <div className="mt-1 flex flex-wrap items-center gap-1">
                                <ArchetypeChip type={positionTab} stats={stats} />
                                {eraLeaderIds.has(player.id) && <EraAwardBadge tip={eraBadgeTip} />}
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                            <TeamBadge team={team} />
                            {positionTab === 'PITCHER' && (
                              <span className="font-mono text-ink-2">
                                {stats.ipDisplay}이닝
                              </span>
                            )}
                          </div>
                          <div className="mt-1.5">
                            <DivisionChip league={league} groupCode={leagueGroupCode} />
                          </div>
                          {positionTab === 'BATTER' && (
                            <p className="mt-1.5 font-mono text-[11px] text-ink-2 whitespace-nowrap tabular-nums">
                              {stats.pa}타석 · {stats.ab}타수 · {stats.h}안타
                            </p>
                          )}
                        </div>

                        {/* 미니 종족값 스탯 바 */}
                        <div className="mt-3.5 pt-3 border-t border-line/80 space-y-1.5">
                          {miniBars.map((b) => (
                            <div key={b.code} className="flex items-center gap-2 text-[11px]">
                              <span className="w-8 font-bold text-ink-2">{b.code}</span>
                              <div className="flex-1 h-1.5 bg-canvas rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full bg-gradient-to-r ${getDexBarColor(b.value)}`}
                                  style={{ width: `${b.value}%` }}
                                />
                              </div>
                              <span className={`w-11 text-right font-mono font-bold tabular-nums ${getDexValueColor(b.value)}`}>
                                {b.raw}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="mt-3 pt-2.5 border-t border-line/60 flex items-center justify-between text-xs">
                          <span className="text-ink-2 font-semibold">
                            {positionTab === 'BATTER' ? '출루+장타 (OPS)' : `평균자책 (${eraBasis}이닝)`}
                          </span>
                          <span
                            className={`font-mono font-bold text-lg tabular-nums ${
                              positionTab === 'BATTER' ? 'text-gold-soft' : 'text-gold-soft'
                            }`}
                          >
                            {positionTab === 'BATTER' ? stats.ops.toFixed(3) : stats.era.toFixed(2)}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
                </section>
              </div>
            )}

            {/* 카드 도감 — 페이지네이션은 그리드 아래 별도 카드(표 보기는 표 카드 하단에 밀착) */}
            {viewMode !== 'table' && pagination && (
              <div className="bg-card rounded-2xl overflow-hidden">{pagination}</div>
            )}
          </>
  );
}

/**
 * 랭킹 하단 슬림 1줄 페이지네이션(2026-12-31)
 *  · [‹ 이전]  1 / 13 · 1–10 / 122명  [다음 ›] — 높이 ≈52px(h-10 버튼 + py-1.5)
 *  · 표 보기는 랭킹 표 카드 하단에 border-t 로 밀착, 카드 도감은 그리드 아래 별도 카드
 *  · 360px에서도 줄바꿈·겹침 0 (grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] + whitespace-nowrap)
 */
function RankingPagination({
  page,
  totalPages,
  total,
  pageSize,
  onChange
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onChange: (next: number) => void;
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const btnCls =
    'inline-flex items-center justify-center gap-1 h-10 px-3 sm:px-3.5 rounded-xl border border-line bg-card-2 text-[13px] font-semibold text-slate-200 whitespace-nowrap transition-colors hover:bg-white/[0.08] hover:border-white/20 active:bg-white/[0.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-card-2 disabled:hover:border-line';
  return (
    <div
      data-testid="leaderboard-pagination"
      data-page={page}
      data-total-pages={totalPages}
      className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-2.5 sm:px-4 py-1.5"
    >
      <button
        type="button"
        onClick={() => onChange(Math.max(1, page - 1))}
        disabled={page <= 1}
        aria-label="이전 페이지"
        className={`${btnCls} justify-self-start`}
      >
        <ChevronLeft className="w-4 h-4 shrink-0" aria-hidden="true" /> 이전
      </button>
      <div
        className="min-w-0 flex items-baseline justify-center gap-1.5 whitespace-nowrap leading-none tabular-nums"
        aria-live="polite"
        aria-label={`총 ${total.toLocaleString()}명 중 ${from}–${to}명 표시`}
      >
        <span className="font-mono text-sm font-bold text-white">
          {page} / {totalPages}
        </span>
        <span aria-hidden="true" className="text-ink-3/60">·</span>
        <span className="text-[11px] sm:text-xs text-ink-2">
          {from}–{to} / {total.toLocaleString()}명
        </span>
      </div>
      <button
        type="button"
        onClick={() => onChange(Math.min(totalPages, page + 1))}
        disabled={page >= totalPages}
        aria-label="다음 페이지"
        className={`${btnCls} justify-self-end`}
      >
        다음 <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
      </button>
    </div>
  );
}

// App 재렌더(헤더 검색어 입력·모달 토글 등)에서 표·TOP4 등 무거운 홈 UI 재렌더를 막는다.
// LeaderboardView 에 넘기는 콜백은 useWonjuPage 에서 useCallback/안정 setter 로 고정되어 있다.
export default memo(LeaderboardView);
