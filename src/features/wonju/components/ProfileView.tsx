import { lazy, startTransition, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, UserX } from 'lucide-react';
import { type BatterBaselines, type PitcherBaselines } from '../domain';
import { getPlayerTitleAwards } from '../records';
import { computePlayerBadges, computePlayerMilestones } from '../milestones';
import { loadGameMlInsights, loadMathForecasts, loadPlayersMeta, type GameMlInsightsData, type MathForecastsData, type PlayerBoxMeta, type Wrapped2026RawData } from '../math/mathData';
import { decodeWrappedPlayer, shouldShowSavantCard } from '../wrapped2026';
import { TopListCard } from './Chrome';
import { PlayerSearchSelect } from './Shared';
import { SavantPercentileCard } from './SavantPercentileCard';
import { PlayerBadgesBar } from './PlayerBadgesBar';
import { Wrapped2026Modal } from './Wrapped2026Modal';
import type { PlayerSplits } from '../playerSplits';
import { getPlayerSplit, getPlayerTraitsMap, getWrapped2026 } from '../dataClient';
import { getPlayerGymStatus, filterGymStatusByRole, useGymLeaders } from '../gymLeaders';
import { FALLBACK_LATEST_SEASON } from '../season';
import { ProfileToolbar } from './profile/ProfileToolbar';
import { ProfileTabBar } from './profile/ProfileTabBar';
import { profileTabBarStickyTop, resolveProfileScroll } from './profile/profileScroll';
import { ProfileHeroCard } from './profile/ProfileHeroCard';
import { ProfileCareerSummary, ProfileCareerTrend } from './profile/ProfileCareerTrend';
import { ProfileSplitsBlock } from './profile/ProfileSplitsBlock';
import { ProfileStatBars } from './profile/ProfileStatBars';
import { ProfileGrowthCard } from './profile/ProfileGrowthCard';
import { ProfileRecentFormCard } from './profile/ProfileRecentFormCard';
import { useTierSnapshot } from './TierChangeBadge';
import { computeTierChange } from '../tierSnapshot';
import type { ProfileRivalInfo } from './profile/ProfileHeroCard';
import { computeProfileRank } from '../profileRank';
import SkyBackdrop from './SkyBackdrop';
import { skyScrimTone, useSkyAtmosphere } from '../skyAtmosphere';

import { ProfileSkeleton, Skeleton } from './Skeleton';

// ── 탭 lazy 분할 (2026-12-31 · UI 감사 1차) ─────────────────────────────
// · 스카우팅 탭(SprayChartCard 1,001줄 + ProfileMathLabCard 1,087줄 + ML 인사이트)과
//   시즌 기록 탭(ProfileSeasonTable 805줄 + 마일스톤 + 출전 자격)을 별도 청크로 분리.
// · 프로필 첫 진입(요약 탭)은 ProfileView 청크만 받고, 다른 두 탭 청크는
//   탭 버튼에 손을 대는 순간(intent) + 유휴 시간(requestIdleCallback)에 미리 받아
//   탭을 눌렀을 때 네트워크 대기·깜짝빔 없이 즉시 전환된다. 실패는 조용히 삼킨다(다음에 재시도).
const loadScoutTab = () => import('./profile/ProfileScoutTab');
const loadRecordsTab = () => import('./profile/ProfileRecordsTab');
const ProfileScoutTab = lazy(loadScoutTab);
const ProfileRecordsTab = lazy(loadRecordsTab);
const prefetchProfileTab = (tab: 'summary' | 'scout' | 'records') => {
  if (tab === 'scout') void loadScoutTab().catch(() => undefined);
  else if (tab === 'records') void loadRecordsTab().catch(() => undefined);
};

/** 탭 청크 로딩 중 스켈레톤 — 직전 탭 높이 유지(min-height) 위에 잠시 보이고 내용으로 바로 바뀐다 */
function ProfileTabFallback() {
  return (
    <div data-testid="profile-tab-loading" aria-busy="true" className="space-y-4 sm:space-y-5">
      <div className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-3">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-9 w-full" />
      </div>
      <div className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-2.5">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-20 w-full" />
      </div>
    </div>
  );
}
const POS_LABEL_MAP: Record<string, string> = {
  투: '투수',
  포: '포수',
  一: '1루수',
  일: '1루수',
  二: '2루수',
  이: '2루수',
  三: '3루수',
  삼: '3루수',
  유: '유격수',
  좌: '좌익수',
  중: '중견수',
  우: '우익수',
  지: '지명타자',
};

export type ProfileViewProps = {
  allPlayers: any[];
  selectedPlayer: any;
  profileData: any;
  profileType: 'BATTER' | 'PITCHER';
  setProfileType: (t: 'BATTER' | 'PITCHER') => void;
  hasBatterProfile: boolean;
  hasPitcherProfile: boolean;
  profilePeriod: string;
  setProfilePeriod: (p: string) => void;
  /** 데이터의 최신 시즌(예: 2026 → 2027 자동 추적) */
  latestSeason?: string;
  setSelectedPlayerId: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  eraBasis: number;
  setEraBasis: (b: number) => void;
  setActiveView: (v: 'leaderboard' | 'records' | 'team' | 'profile' | 'compare') => void;
  openCompareWithPlayer: (p: any) => void;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  openTeamView: (team: string, year?: string) => void;
  topHighlights: { topBatters: any[]; topPitchers: any[] };
  mlInsights: any;
  batters: any[];
  pitchers: any[];
  batterBaselines: BatterBaselines;
  pitcherBaselines: PitcherBaselines;
  selectedPlayerLoading?: boolean;
  isPlayerYearsComplete?: (id: string) => boolean;
  playerDirectoryInfo?: (id: string) => { name?: string; team?: string; latestYear?: number } | null;
  /** 주소(?player=...)의 선수 ID를 데이터에서 찾지 못했을 때 — "선수 없음" 카드 표시 */
  playerNotFound?: boolean;
  /** 찾지 못한 선수 ID(안내 카드에 표시) */
  lookupPlayerId?: string;
  /** 데이터 기준일(meta.json lastUpdated) */
  basisDate?: string | null;
  /** 데이터 연도 범위 라벨 (예: 2008~2026) */
  seasonSpanLabel?: string;
  /** 프로필 세부 탭(요약/타구·스카우팅/시즌 기록) — useWonjuPage 에서 URL(tab)로 유지 */
  profileTab?: 'summary' | 'scout' | 'records';
  setProfileTab?: (tab: 'summary' | 'scout' | 'records') => void;
  /** 라이벌 자동 추천 (같은 리그·포지션·최신 시즌 기본 정렬 기준) — 티어 변동 배지 계산에만 쓴다 */
  profileRivalInfo?: ProfileRivalInfo | null;
  /** (2026-12-31 시안 반영) 히어로 라이벌 비교 버튼 제거 — 호환용으로만 남겨둔다 */
  openCompareWithRival?: (rivalId: string) => void;
};

export default function ProfileView({
  allPlayers,
  selectedPlayer,
  profileData,
  profileType,
  setProfileType,
  hasBatterProfile,
  hasPitcherProfile,
  profilePeriod,
  setProfilePeriod,
  latestSeason,
  setSelectedPlayerId,
  eraBasis,
  setEraBasis,
  setActiveView,
  openCompareWithPlayer,
  openPlayerProfile,
  openTeamView,
  topHighlights,
  mlInsights,
  batters,
  pitchers,
  batterBaselines,
  pitcherBaselines,
  selectedPlayerLoading = false,
  isPlayerYearsComplete,
  playerDirectoryInfo,
  playerNotFound = false,
  lookupPlayerId,
  basisDate,
  profileTab: profileTabProp,
  setProfileTab: setProfileTabProp,
  profileRivalInfo = null
}: ProfileViewProps) {
  // 야구장 하늘 배경 — 지금 시각·날씨의 태장3구장 하늘(새벽·낮·노을·밤)을
  // 프로필 레이아웃 전체(히어로·탭바·모든 탭) 뒤에 깔아 둔다. 어느 탭을 눌러도 그대로 유지된다.
  const sky = useSkyAtmosphere();
  const [copied, setCopied] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [playersMetaMap, setPlayersMetaMap] = useState<Record<string, PlayerBoxMeta> | null>(null);
  const [mathForecasts, setMathForecasts] = useState<MathForecastsData | null>(null);
  const [localProfileTab, setLocalProfileTab] = useState<'summary' | 'scout' | 'records'>('summary');
  const profileTab = profileTabProp ?? localProfileTab;
  const setProfileTab = setProfileTabProp ?? setLocalProfileTab;
  // 히어로 `···` 더보기 메뉴 — 다른 선수로 이동하면 접힌 상태로 시작
  useEffect(() => {
    setMoreOpen(false);
  }, [selectedPlayer?.id]);
  // 탭 청크 조용한 예열 — 첫 렌더(요약 탭) 뒤 유휴 시간에 스카우팅·기록 탭 청크를 미리 받아 둔다.
  // · 첫 진입 청크(ProfileView) 경량화는 그대로 · 탭 전환 시 네트워크 대기·깜짝빔 없음.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const warm = () => {
      prefetchProfileTab('scout');
      prefetchProfileTab('records');
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(warm, { timeout: 3000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(warm, 1200);
    return () => window.clearTimeout(timer);
  }, []);
  // 스크롤 규칙 (2026-12-31 1차 재배치):
  // · 다른 선수 진입 · 타자/투수 전환 시에만 맨 위(top 0)로 리셋한다.
  // · 같은 선수·같은 타입에서 탭만 바뀌면 히어로로 튕기지 않는다.
  //   탭바가 스티키 위치에 걸려 화면 위에 붙어 있을 때만 탭바 상단에 맞추고, 아니면 현재 스크롤 유지.
  const profileIdentityKeyRef = useRef(`${selectedPlayer?.id ?? ''}:${profileType}`);
  const profileTabKeyRef = useRef(profileTab);
  useEffect(() => {
    const identity = `${selectedPlayer?.id ?? ''}:${profileType}`;
    let tabBarRectTop: number | null = null;
    let contentDocTop: number | null = null;
    let barHeight: number | null = null;
    let gap: number | null = null;
    if (typeof document !== 'undefined') {
      const bar = document.querySelector('[data-testid="profile-tab-bar"]') as HTMLElement | null;
      tabBarRectTop = bar && typeof bar.getBoundingClientRect === 'function' ? bar.getBoundingClientRect().top : null;
      if (bar) barHeight = bar.getBoundingClientRect().height;
      const wrap = contentWrapRef.current;
      if (wrap && typeof window !== 'undefined') {
        contentDocTop = wrap.getBoundingClientRect().top + window.scrollY;
      }
      const parent = bar?.parentElement;
      if (parent && typeof getComputedStyle === 'function') {
        const rg = parseFloat(getComputedStyle(parent).rowGap || '') ;
        gap = Number.isFinite(rg) ? rg : 0;
      }
    }
    const action = resolveProfileScroll({
      prevIdentity: profileIdentityKeyRef.current,
      prevTab: profileTabKeyRef.current,
      identity,
      tab: profileTab,
      tabBarRectTop,
      stickyTop: typeof window !== 'undefined' ? profileTabBarStickyTop(window.innerWidth) : 0,
      contentDocTop,
      barHeight,
      gap
    });
    profileIdentityKeyRef.current = identity;
    profileTabKeyRef.current = profileTab;
    if (!action || typeof window === 'undefined') return;
    if (action.kind === 'top') {
      if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (action.kind === 'toTabTop') {
      // 새 탭 첫 제목이 고정 바 바로 아래에 오도록 즉시 이동(히어로로 튕기지 않음)
      if (typeof window.scrollTo === 'function' && Math.abs(window.scrollY - action.top) > 1) {
        window.scrollTo({ top: action.top, behavior: 'instant' as ScrollBehavior });
      }
    } else if (action.delta !== 0 && typeof window.scrollBy === 'function') {
      window.scrollBy({ top: action.delta, behavior: 'smooth' });
    }
  }, [selectedPlayer?.id, profileType, profileTab]);
  // 탭 전환 직후 새 탭 내용(스카우팅 등)이 데이터를 불러오는 동안 잠깐 짧아져
  // 브라우저가 스크롤을 위로 당기는 현상을 막는다 — 직전 탭 내용 높이를 최소 높이로 잡아 두고,
  // 새 내용이 그만큼 자라면 바로 풀어 준다 (최대 1.5초 안전 해제).
  const contentWrapRef = useRef<HTMLDivElement | null>(null);
  const contentInnerRef = useRef<HTMLDivElement | null>(null);
  const [heldContentHeight, setHeldContentHeight] = useState(0);
  useEffect(() => {
    if (!heldContentHeight) return;
    const inner = contentInnerRef.current;
    if (!inner) return;
    const release = () => {
      if (inner.getBoundingClientRect().height >= heldContentHeight - 2) setHeldContentHeight(0);
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(release) : null;
    ro?.observe(inner);
    release();
    const timer = setTimeout(() => setHeldContentHeight(0), 1500);
    return () => {
      ro?.disconnect();
      clearTimeout(timer);
    };
  }, [heldContentHeight, profileTab]);
  useEffect(() => {
    setHeldContentHeight(0);
  }, [selectedPlayer?.id, profileType]);
  const handleProfileTabChange = (id: 'summary' | 'scout' | 'records') => {
    if (id === profileTab) return;
    const wrap = contentWrapRef.current;
    if (wrap) setHeldContentHeight(Math.round(wrap.getBoundingClientRect().height));
    // 탭 청크(lazy)가 처음 쓰일 때 React.lazy 가 한 틱 suspend 한다 — startTransition 으로 감싸면
    // 준비되는 동안 직전 탭 화면을 그대로 유지하고(스켈레톤 깜빡임 0) 준비된 순간 바꾼다.
    startTransition(() => setProfileTab(id));
  };
  const [wrappedRaw, setWrappedRaw] = useState<Wrapped2026RawData | null>(null);
  const [wrappedOpen, setWrappedOpen] = useState(false);
  const [gameMlForPrediction, setGameMlForPrediction] = useState<GameMlInsightsData | null>(null);
  const [traitsMap, setTraitsMap] = useState<any | null>(null);
  const [playerSplit, setPlayerSplit] = useState<PlayerSplits | null>(null);
  const [predictionSourceChecked, setPredictionSourceChecked] = useState(false);

  useEffect(() => {
    let alive = true;
    getPlayerTraitsMap().then((d) => {
      if (alive && d) setTraitsMap(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  // 선수 스플릿 — 그 선수 ID 앞 2자 샤드 1개만 lazy-load (홈 초기 로드·전체 2.2MB 파일 영향 0)
  useEffect(() => {
    setPlayerSplit(null);
    const id = selectedPlayer?.id;
    if (!id) return;
    let alive = true;
    getPlayerSplit(id).then((d) => {
      if (alive) setPlayerSplit(d);
    });
    return () => {
      alive = false;
    };
  }, [selectedPlayer?.id]);

  useEffect(() => {
    setWrappedOpen(false);
    setGameMlForPrediction(null);
    setPredictionSourceChecked(false);
    if (!selectedPlayer) return;
    let alive = true;
    loadPlayersMeta().then((d) => alive && d && setPlayersMetaMap(d));
    getWrapped2026().then((d) => alive && d && setWrappedRaw(d));
    return () => {
      alive = false;
    };
  }, [selectedPlayer?.id]);

  // math_forecasts(약 80KB gz) 는 '시즌 기록' 탭의 마일스톤 예측과 '타구·스카우팅' 탭에서만 쓰므로
  // 요약 탭 기본 진입 때는 받지 않고 해당 탭을 열 때만 로드한다.
  useEffect(() => {
    if (!selectedPlayer || profileTab === 'summary' || mathForecasts) return;
    let alive = true;
    loadMathForecasts().then((d) => alive && d && setMathForecasts(d));
    return () => {
      alive = false;
    };
  }, [selectedPlayer?.id, profileTab, mathForecasts]);

  // 2027 AI 예상(conformal) 보유 여부는 스카우팅 탭에서만 확인해
  // 표본 보정 기대 성적과 같은 선수 페이지에 이중 노출되지 않게 한다.
  useEffect(() => {
    if (!selectedPlayer || profileTab !== 'scout') return;
    if (selectedPlayer.type !== 'BATTER') {
      setGameMlForPrediction(null);
      setPredictionSourceChecked(true);
      return;
    }
    let alive = true;
    setPredictionSourceChecked(false);
    loadGameMlInsights()
      .then((d) => {
        if (!alive) return;
        setGameMlForPrediction(d);
        setPredictionSourceChecked(true);
      })
      .catch(() => {
        if (alive) setPredictionSourceChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [selectedPlayer?.id, selectedPlayer?.type, profileTab]);

  const wrappedEntry = useMemo(() => {
    if (!selectedPlayer) return null;
    return decodeWrappedPlayer(
      wrappedRaw,
      selectedPlayer.id,
      selectedPlayer.type === 'PITCHER' ? 'PITCHER' : 'BATTER'
    );
  }, [wrappedRaw, selectedPlayer]);

  const boxMeta = useMemo(() => {
    if (!selectedPlayer || !playersMetaMap) return null;
    const pm = playersMetaMap[selectedPlayer.id];
    if (!pm) return null;
    const posEntries = Object.entries(pm.pos_starts || pm.pos_all || {}).sort((a, b) => b[1] - a[1]);
    const mainPos = posEntries[0] ? `${POS_LABEL_MAP[posEntries[0][0]] || posEntries[0][0]} (${posEntries[0][1]}선발)` : null;
    const subPos = posEntries[1] ? `${POS_LABEL_MAP[posEntries[1][0]] || posEntries[1][0]}(${posEntries[1][1]})` : null;
    const starterSlots = Object.entries(pm.slots || {})
      .filter(([s]) => Number(s) >= 1 && Number(s) <= 10)
      .sort((a, b) => b[1] - a[1]);
    const mainSlot = starterSlots[0] ? `주 ${starterSlots[0][0]}번타자` : null;
    return {
      mainPos,
      subPos,
      mainSlot,
      mvpCount: pm.mvp_count || 0,
      isTwoWay: pm.is_two_way,
    };
  }, [playersMetaMap, selectedPlayer]);

  const titleAwards = useMemo(() => {
    if (!selectedPlayer) return [];
    return getPlayerTitleAwards({
      playerId: selectedPlayer.id,
      type: selectedPlayer.type,
      batters,
      pitchers,
      batterBaselines,
      pitcherBaselines,
      eraBasis
    });
  }, [selectedPlayer, batters, pitchers, batterBaselines, pitcherBaselines, eraBasis]);

  // 👑 1위 / 2위 배지 — gym_leaders.json 지연 로드(공유 캐시)
  const { data: gymLeadersData } = useGymLeaders();
  const gymStatus = useMemo(
    () => getPlayerGymStatus(gymLeadersData, selectedPlayer?.id),
    [gymLeadersData, selectedPlayer?.id]
  );
  // 시즌 타이틀(gym_leaders.json)은 meta.season(현재 2026) 단일 시즌 기준이다.
  // 과거 시즌(예: 2025)을 보고 있을 때 최신 시즌 타이틀 배지가 그대로 뜨지 않도록 숨기고,
  // 통산(ALL) 조회에서는 '2026 시즌 기준' 라벨을 붙여 기준을 분명히 한다.
  const gymSeason = String((gymLeadersData?.meta as any)?.season || latestSeason || '');
  const gymStatusForPeriod = useMemo(() => {
    if (!gymStatus) return null;
    // 시즌 타이틀 16종에는 타격·투수 부문이 섞여 있다 — 현재 포지션 부문만 남긴다
    // (투수 프로필 배너에 '영서 도루왕' 같은 타격 타이틀이 뜨지 않게).
    const role = selectedPlayer?.type === 'PITCHER' ? 'PITCHER' : 'BATTER';
    const filtered = filterGymStatusByRole(gymStatus, role);
    if (filtered.crowns.length === 0 && filtered.challenges.length === 0) return null;
    if (profilePeriod === 'ALL') return filtered;
    return String(profilePeriod) === gymSeason ? filtered : null;
  }, [gymStatus, profilePeriod, gymSeason, selectedPlayer?.type]);
  const gymScopeNote = profilePeriod === 'ALL' && gymSeason ? `${gymSeason} 시즌 기준` : '';
  // OPS(타자)·ERA(투수) 현재 순위 + 바로 위 순위까지 거리 — 실제 시즌·리그 데이터에서 계산.
  // 통산(ALL) · 규정 타석/이닝 미달 · 기록 없음 → null(표시 안 함).
  // 같은 풀에서 W-Score(티어 점수) 백분위도 함께 계산한다 — 히어로에 표시 중인 점수(wScore)를
  // 그대로 넘겨 '보이는 점수'와 '상위 X%'가 같은 숫자를 가리키게 한다.
  const profileRank = useMemo(() => {
    if (!selectedPlayer || profilePeriod === 'ALL') return null;
    return computeProfileRank({
      playerId: selectedPlayer.id,
      role: selectedPlayer.type === 'PITCHER' ? 'PITCHER' : 'BATTER',
      season: String(profilePeriod),
      records: selectedPlayer.seasons || [],
      batters,
      pitchers,
      batterBaselines,
      pitcherBaselines,
      eraBasis,
      wScore: profileData?.tierScore ?? null
    });
  }, [selectedPlayer, profilePeriod, batters, pitchers, batterBaselines, pitcherBaselines, eraBasis, profileData?.tierScore]);

  // 선택 기간(시즌)의 주 소속 기록 — 그 시즌에 복수 팀/리그 기록이 있으면 홈 랭킹·티어와 같은 기준(경기 많은 순)의 첫 기록.
  // 과거 시즌 조회 시 히어로 소속팀·리그·공유 카드·탭 제목이 최신 시즌 팀으로 남지 않도록 이 기록을 기준으로 맞춘다.
  const periodPrimaryRecord = useMemo(() => {
    if (!selectedPlayer || profilePeriod === 'ALL') return null;
    const recs = (selectedPlayer.seasons || []).filter(
      (season: any) => String(season.year) === String(profilePeriod)
    );
    return recs[0] || null;
  }, [selectedPlayer, profilePeriod]);

  const milestones = useMemo(() => {
    if (!selectedPlayer) return null;
    return computePlayerMilestones(selectedPlayer.type, selectedPlayer.seasons);
  }, [selectedPlayer]);

  const playerBadges = useMemo(() => {
    if (!selectedPlayer) return [];
    return computePlayerBadges({
      playerId: selectedPlayer.id,
      type: selectedPlayer.type,
      seasons: selectedPlayer.seasons,
      batters,
      pitchers,
      mvpCount: boxMeta?.mvpCount || 0,
      isTwoWayMeta: Boolean(boxMeta?.isTwoWay),
    });
  }, [selectedPlayer, batters, pitchers, boxMeta]);

  // 화면에 함께 보이는 숫자가 '리그 공식'인지 '전팀 합산'인지 '통산'인지 짧게 표기한다.
  const profileBasisLabel = useMemo(() => {
    if (!selectedPlayer) return '';
    if (profilePeriod === 'ALL') return '원주 리그 통산';
    const targetRecords = (selectedPlayer.seasons || []).filter(
      (season: any) => String(season.year) === String(profilePeriod)
    );
    if (targetRecords.length === 0) return `${profilePeriod} 기록`;
    const leagues = new Set(targetRecords.map((season: any) => String(season.league || '')).filter(Boolean));
    const teams = new Set(targetRecords.map((season: any) => String(season.team || '')).filter(Boolean));
    if (targetRecords.length > 1 || leagues.size > 1 || teams.size > 1) {
      // 여러 리그·팀 기록을 합산한 값 — 원주 리그 안의 어느 리그를 합쳤는지 한눈에 보이게 표기한다
      // (예: 2026 북원리그 + 영서리그 → "2026 북원+영서 합산" · 2011 북원리그 + 토요리그 → "2011 북원+토요 합산").
      const familySet = new Set<string>();
      for (const season of targetRecords) {
        const lg = String(season.league || '');
        if (lg.includes('북원')) familySet.add('북원');
        else if (lg.includes('영서')) familySet.add('영서');
        else if (lg.includes('토요')) familySet.add('토요');
      }
      const familyOrder = ['북원', '영서', '토요'].filter((f) => familySet.has(f));
      const scopeLabel = familyOrder.length > 0 ? familyOrder.join('+') : '원주 리그';
      return `${profilePeriod} ${scopeLabel} 합산`;
    }
    const league = String(targetRecords[0].league || '');
    const family = league.includes('북원')
      ? '북원'
      : league.includes('영서')
        ? '영서'
        : league.replace(/리그$/, '').trim() || '리그';
    return `${profilePeriod} ${family} 공식`;
  }, [selectedPlayer, profilePeriod]);

  // 티어·점수는 홈 랭킹과 동일하게 단일 시즌의 주 소속(primary) 리그 공식 기록을 기준으로 한다.
  const tierBasisLabel = useMemo(() => {
    if (!selectedPlayer) return '';
    if (profilePeriod === 'ALL') return '원주 리그 통산';
    const targetRecords = (selectedPlayer.seasons || []).filter(
      (season: any) => String(season.year) === String(profilePeriod)
    );
    if (targetRecords.length === 0) return `${profilePeriod} 기록`;
    const primary = targetRecords[0];
    const league = String(primary.league || '');
    const family = league.includes('북원')
      ? '북원'
      : league.includes('영서')
        ? '영서'
        : league.replace(/리그$/, '').trim() || '리그';
    return `${profilePeriod} ${family} 공식`;
  }, [selectedPlayer, profilePeriod]);

  // 티어 변동 스냅샷(직전 상태) 대비 배지 — 변동이 없으면 null 이라 아무것도 표시되지 않는다.
  // 스냅샷은 최신 시즌(예: 2026) 전용이므로 선택 기간의 주 소속 기록 시즌으로만 비교한다(통산·과거 시즌은 null).
  const tierSnapshot = useTierSnapshot();
  const primarySeasonRecord = selectedPlayer?.seasons?.[0] || null;
  const tierChange = useMemo(() => {
    if (!selectedPlayer || !profileData || !periodPrimaryRecord) return null;
    const rankMatchesPeriod =
      profileRivalInfo && String(profileRivalInfo.season) === String(periodPrimaryRecord.year)
        ? profileRivalInfo.rank
        : null;
    return computeTierChange(tierSnapshot, {
      playerId: selectedPlayer.id,
      role: selectedPlayer.type === 'PITCHER' ? 'PITCHER' : 'BATTER',
      league: String(periodPrimaryRecord.league || ''),
      season: String(periodPrimaryRecord.year || ''),
      currentTier: profileData.tier,
      currentRank: rankMatchesPeriod
    });
  }, [tierSnapshot, selectedPlayer, profileData, periodPrimaryRecord, profileRivalInfo]);

  const handleCopy = async () => {
    const { copyShareUrl } = await import('../shareCard');
    const ok = await copyShareUrl();
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };
  if (selectedPlayerLoading) {
    return (
      <div className="space-y-5">
        <ProfileSkeleton label="선수 시즌 기록 불러오는 중..." />
      </div>
    );
  }
  if (playerNotFound) {
    return (
      <div className="space-y-5">
        <section
          data-testid="profile-not-found"
          role="status"
          className="bg-card border border-line/80 rounded-2xl px-5 py-10 sm:py-12 text-center space-y-3.5"
        >
          <div className="w-12 h-12 rounded-xl bg-white/[0.05] border border-line flex items-center justify-center mx-auto">
            <UserX className="w-6 h-6 text-ink-2" aria-hidden="true" />
          </div>
          <h1 className="text-lg sm:text-xl font-black text-white tracking-tight">해당 선수를 찾을 수 없습니다.</h1>
          <p className="text-xs sm:text-sm text-ink-2 leading-relaxed break-keep">
            주소에 적힌 선수 ID
            {lookupPlayerId ? (
              <>
                {' '}
                <code className="font-mono text-slate-300 break-all">{lookupPlayerId}</code>
              </>
            ) : null}
            가 원주 공식 기록에 없습니다.
            <br className="hidden sm:inline" /> 선수 도감에서 이름·등번호·팀으로 다시 찾아보세요.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1.5">
            <button
              type="button"
              data-testid="profile-not-found-home"
              onClick={() => setActiveView('leaderboard')}
              className="inline-flex items-center justify-center gap-1.5 h-11 px-4 rounded-xl bg-gold hover:brightness-105 text-sm font-bold text-slate-950 transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              랭킹 홈으로 돌아가기
            </button>
            <button
              type="button"
              data-testid="profile-not-found-search"
              onClick={() => setSelectedPlayerId('')}
              className="inline-flex items-center justify-center gap-1.5 h-11 px-4 rounded-xl bg-white/[0.06] border border-line hover:bg-white/[0.1] text-sm font-semibold text-slate-200 hover:text-white transition-colors cursor-pointer"
            >
              선수 도감에서 검색
            </button>
          </div>
        </section>
      </div>
    );
  }
  if (!selectedPlayer || !profileData) {
    return (
      <div className="space-y-5">
        <section className="bg-card rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-black text-white tracking-tight">선수 도감 검색</h1>
              <p className="mt-1 text-xs text-ink-2">
                원하는 선수 이름, 등번호, 팀명을 입력하거나 아래 TOP 5에서 선수를 선택해 상세 능력치를 확인하세요.
              </p>
            </div>
            <button
              onClick={() => setActiveView('leaderboard')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-card-2 hover:bg-white/[0.06] text-xs font-bold text-slate-300 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              티어 랭킹
            </button>
          </div>

          <div className="max-w-xl">
            <PlayerSearchSelect
              players={allPlayers}
              selectedId=""
              onSelect={(id, type) => openPlayerProfile(id, type)}
              placeholder="이름, 등번호, 팀명 검색..."
            />
          </div>
        </section>

        <section className={`grid grid-cols-1 gap-4 ${topHighlights.topPitchers.length > 0 ? 'lg:grid-cols-2' : ''}`}>
          <TopListCard
            title="타자 TOP 5"
            badge="OPS 기준"
            valueLabel="OPS"
            onOpen={openPlayerProfile}
            rows={topHighlights.topBatters.map((r: any) => ({
              player: r.player,
              team: r.team,
              value: r.stats.ops.toFixed(3),
              note: r.league
            }))}
          />
          {topHighlights.topPitchers.length > 0 && (
            <TopListCard
              title="투수 TOP 5"
              badge={`방어율 (${eraBasis}이닝)`}
              valueLabel="방어율"
              onOpen={openPlayerProfile}
              rows={topHighlights.topPitchers.map((r: any) => ({
                player: r.player,
                team: r.team,
                value: r.stats.era.toFixed(2),
                note: r.league
              }))}
            />
          )}
        </section>
      </div>
    );
  }

  return (
    <div
      className="relative isolate"
      data-testid="profile-sky-root"
      data-sky-phase={sky?.phase ?? ''}
    >
      {/* ① 시간대별 태장3구장 하늘 배경 — 히어로 뒤에서 시작해 아래로 네이비에 자연스럽게 녹아든다.
          프로필 레이아웃(히어로·탭바)은 탭과 무관하게 하나이므로 요약·스카우팅·기록 탭 모두 같은 배경을 유지한다. */}
      {sky && (
        <div
          aria-hidden="true"
          data-testid="profile-sky-backdrop"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 overflow-hidden rounded-2xl h-[520px] sm:h-[640px]"
        >
          <SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" />
          {/* 히어로 상단 글자 대비를 위한 스크림 (하늘 감성은 유지) — day·dawn 강 / sunset 중 / night 기존값 · style.css 토큰 */}
          <div
            data-testid="profile-sky-scrim"
            data-sky-scrim={skyScrimTone(sky.phase)}
            className="sky-hero-text-scrim"
          />
        </div>
      )}

      <div className="space-y-2 sm:space-y-5 [&>*]:scroll-mt-[72px] sm:[&>*]:scroll-mt-[124px]">

            {/* ① 프로필 헤더 — 정체성 → 스탯 스트립 → 순위 프로그레스 → 카운팅 그리드 → 업적 → `···` 더보기 메뉴 */}
            <ProfileHeroCard
              selectedPlayer={selectedPlayer}
              profileData={profileData}
              tierBasisLabel={tierBasisLabel}
              profileBasisLabel={profileBasisLabel}
              boxMeta={boxMeta}
              traitsMap={traitsMap}
              titleAwards={titleAwards}
              playerBadges={playerBadges}
              gymStatus={gymStatusForPeriod}
              gymScopeNote={gymScopeNote}
              periodRecord={periodPrimaryRecord}
              openTeamView={openTeamView}
              eraBasis={eraBasis}
              rankInfo={profileRank}
              skyBackdrop={Boolean(sky)}
              tierChange={tierChange}
              moreOpen={moreOpen}
              onToggleMore={() => setMoreOpen((v) => !v)}
              moreMenu={
                <ProfileToolbar
                  allPlayers={allPlayers}
                  selectedPlayer={selectedPlayer}
                  profileType={profileType}
                  setProfileType={setProfileType}
                  hasBatterProfile={hasBatterProfile}
                  hasPitcherProfile={hasPitcherProfile}
                  hasWrapped={Boolean(wrappedEntry)}
                  copied={copied}
                  onCopy={handleCopy}
                  onOpenWrapped={() => setWrappedOpen(true)}
                  setActiveView={setActiveView}
                  setSelectedPlayerId={setSelectedPlayerId}
                  openCompareWithPlayer={openCompareWithPlayer}
                  otherTeams={(profileData.uniqueTeams || []).filter(
                    (t: string) =>
                      t !== String(periodPrimaryRecord?.team || selectedPlayer.seasons?.[0]?.team || '')
                  )}
                  openTeamView={openTeamView}
                />
              }
            />

            {/* ② 세부 탭 + 조회 기간 한 줄 고정 바 */}
            <ProfileTabBar
              profileTab={profileTab}
              setProfileTab={handleProfileTabChange}
              profilePeriod={profilePeriod}
              setProfilePeriod={setProfilePeriod}
              profileData={profileData}
              selectedPlayer={selectedPlayer}
              eraBasis={eraBasis}
              setEraBasis={setEraBasis}
              onPrefetchTab={prefetchProfileTab}
            />

            <div
              ref={contentWrapRef}
              style={heldContentHeight ? { minHeight: `${heldContentHeight}px` } : undefined}
            >
              <div ref={contentInnerRef} className="space-y-4 sm:space-y-5 [&>*]:scroll-mt-[72px] sm:[&>*]:scroll-mt-[124px]">
                {/* 탭 콘텐츠 Suspense 경계 1개(탭 분기 바깥) — 탭 전환은 startTransition 이라 새 탭 청크(lazy)가
                    준비되는 동안 직전 탭 화면을 그대로 유지한다(스켈레톤 깜빡임 0).
                    직접 URL 진입(tab=scout·records)은 이 경계의 ProfileTabFallback 스켈레톤을 잠깐 보여 준다. */}
                <Suspense fallback={<ProfileTabFallback />}>
                {profileTab === 'summary' && (
                  <>
                    {/* ① 백분위 — 5툴 백분위가 본문, 공식 지표 백분위·능력치 종합은 카드 안 펼침으로 흡수.
                        조회 기간이 wrapped 데이터의 실제 시즌과 일치할 때만 표시하고,
                        일치하지 않으면 능력치 종합 카드가 폴백으로 같은 자리에 선다. */}
                    {wrappedEntry && shouldShowSavantCard(profilePeriod, wrappedEntry.season) && (
                      <SavantPercentileCard
                        entry={wrappedEntry}
                        statBars={{
                          bars: profileData.statBars,
                          totalPower: profileData.totalPower,
                          basisLabel: profileBasisLabel
                        }}
                      />
                    )}
                    {!(wrappedEntry && shouldShowSavantCard(profilePeriod, wrappedEntry.season)) && (
                      <ProfileStatBars
                        profileData={profileData}
                        profileBasisLabel={profileBasisLabel}
                        type={selectedPlayer.type === 'PITCHER' ? 'PITCHER' : 'BATTER'}
                      />
                    )}

                    {/* ①-2 V3 E-06 성장 리포트 — 직전 시즌 → 이번 시즌 같은 리그 백분위 변화(Δ).
                        이미 들고 있는 시즌 레코드로만 계산(새 요청 0) · 직전 시즌 기록이 없으면 빈 상태 1줄 · ALL 이면 숨김.
                        요약 탭 1:1 규칙 — 이 카드가 들어온 만큼 스플릿(ProfileSplitsBlock)은 접힘 기본으로 내려간다. */}
                    <ProfileGrowthCard
                      role={selectedPlayer.type === 'PITCHER' ? 'PITCHER' : 'BATTER'}
                      season={profilePeriod}
                      playerSeasons={selectedPlayer.seasons || []}
                      allPlayers={selectedPlayer.type === 'PITCHER' ? pitchers : batters}
                    />

                    {/* ② 시즌별 OPS(투수는 평균자책·이닝) 추이 — 0부터 시작하는 막대 · 달력 연도 연속 축 · 미출전 구간 · 리그 평균 점선 */}
                    <ProfileCareerTrend selectedPlayer={selectedPlayer} profileData={profileData} eraBasis={eraBasis} basisDate={basisDate} />

                    {/* ③ 최근 5경기 폼 — 5경기 합산 지표 그리드(타석·타수·안타·타점·도루·홈런·볼넷·삼진) + 경기별 막대·목록 */}
                    <ProfileRecentFormCard
                      playerId={selectedPlayer.id}
                      role={selectedPlayer.type === 'PITCHER' ? 'p' : 'b'}
                      seasonRecord={profilePeriod === 'ALL' ? primarySeasonRecord : periodPrimaryRecord || primarySeasonRecord}
                      fallbackSeason={latestSeason || FALLBACK_LATEST_SEASON}
                      seasonLeagues={Array.from(
                        new Set(
                          (selectedPlayer.seasons || [])
                            .filter(
                              (s: any) =>
                                String(s.year) === String((profilePeriod === 'ALL' ? primarySeasonRecord : periodPrimaryRecord || primarySeasonRecord)?.year || '')
                            )
                            .map((s: any) => String(s.league || ''))
                            .filter(Boolean)
                        )
                      ) as string[]}
                    />

                    {/* ④ 스플릿 — 전체 기록(OPS·ERA)을 0 기준선으로 둔 발산형 막대 */}
                    <ProfileSplitsBlock
                      selectedPlayer={selectedPlayer}
                      playerSplit={playerSplit}
                      openPlayerProfile={openPlayerProfile}
                      careerOps={selectedPlayer.type === 'BATTER' ? profileData.careerStats.ops : null}
                      careerEra={selectedPlayer.type === 'PITCHER' ? profileData.careerStats.eraSafe : null}
                      eraBasis={eraBasis}
                    />

                    {/* ⑤ 칭호 배지 바 · 통산 요약 — 요약 탭 맨 아래 접힌 한 줄 (탭하면 전체 펼침, 정보 삭제 없음) */}
                    <PlayerBadgesBar playerId={selectedPlayer.id} playerName={selectedPlayer.name} collapsible />
                    <ProfileCareerSummary selectedPlayer={selectedPlayer} profileData={profileData} eraBasis={eraBasis} basisDate={basisDate} />
                  </>
                )}

                {profileTab === 'scout' && (
                  <ProfileScoutTab
                    selectedPlayer={selectedPlayer}
                    profileData={profileData}
                    profilePeriod={profilePeriod}
                    batters={batters}
                    pitchers={pitchers}
                    mlInsights={mlInsights}
                    gameMlForPrediction={gameMlForPrediction}
                    predictionSourceChecked={predictionSourceChecked}
                    openPlayerProfile={openPlayerProfile}
                    isPlayerYearsComplete={isPlayerYearsComplete}
                    playerDirectoryInfo={playerDirectoryInfo}
                  />
                )}

                {profileTab === 'records' && (
                  <ProfileRecordsTab
                    selectedPlayer={selectedPlayer}
                    profileData={profileData}
                    eraBasis={eraBasis}
                    profilePeriod={profilePeriod}
                    milestones={milestones}
                    mathForecasts={mathForecasts}
                    batters={batters}
                    openPlayerProfile={openPlayerProfile}
                  />
                )}
                </Suspense>
              </div>
            </div>
            {wrappedEntry && (
              <Wrapped2026Modal open={wrappedOpen} entry={wrappedEntry} onClose={() => setWrappedOpen(false)} />
            )}
      </div>
    </div>
  );
}
