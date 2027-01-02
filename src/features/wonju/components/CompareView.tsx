import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, Award, BarChart3, Check, Link2, Swords } from 'lucide-react';
import { formatInnings, formatRate } from '../domain';
import { ArchetypeChip, PlayerSearchSelect, TeamBadge, TierBadge } from './Shared';
import { crossEmptyGuide, resolveCrossSelection } from '../crossMatchup';
import { CustomSelectSheet } from './CustomSelectSheet';
import { CompareSkeleton } from './Skeleton';
import { BayesianSameRolePanel, CrossMatchupPanel } from './BayesianComparePanel';
import SkyBackdrop from './SkyBackdrop';
import { skyScrimTone } from '../skyAtmosphere';
import { useSkyAtmosphere } from '../skyAtmosphere';
import { vsSummary, type BatSplits, type PitSplits, type PlayerSplits } from '../playerSplits';
import { getPlayerSplit, getPlayerTraitsMap } from '../dataClient';

// 팀 컬러 포인트(결정적 해시) — 스포츠 중계 VS 헤더용
const TEAM_ACCENTS = ['#38bdf8', '#818cf8', '#34d399', '#fbbf24', '#fb7185', '#a78bfa', '#22d3ee', '#fb923c'];
// 1:1 비교 '종합' 점수 = 능력치 6개(computePkmnStatBars)의 합산. 각 능력치는 clamp(10~99) 이라 만점 = 6 × 99 = 594.
const STAT_BAR_COUNT = 6;
const STAT_BAR_MAX = 99;
const TOTAL_POWER_MAX = STAT_BAR_COUNT * STAT_BAR_MAX;
function teamAccent(team: string) {
  let hash = 0;
  const text = String(team || '');
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return TEAM_ACCENTS[hash % TEAM_ACCENTS.length];
}

export function CompareVsHeader({
  a,
  b,
  compareType,
  eraBasis,
  handA,
  handB,
  onOpenPlayer,
  onSwap,
  skyCard = false
}: {
  a: any;
  b: any;
  compareType: 'BATTER' | 'PITCHER';
  eraBasis: number;
  handA?: string | null;
  handB?: string | null;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  onSwap: () => void;
  /** 시간대별 하늘 배경 위 반투명 카드(compare-sky-card) — 하늘 배경이 깔릴 때만 true */
  skyCard?: boolean;
}) {
  const accentA = teamAccent(a.team);
  const accentB = teamAccent(b.team);
  const compareLabel = compareType === 'BATTER' ? '타자 대결' : '투수 대결';
  // 투타 칩 공통 스타일 — 좌·우 대칭을 위해 높이·여백을 고정한다
  const handChipBase =
    'items-center px-1.5 py-0.5 rounded-md bg-slate-700/70 border border-line text-[11px] font-bold text-slate-100 whitespace-nowrap leading-[1.2]';

  const side = (bundle: any, accent: string, hand: string | null | undefined, align: 'left' | 'right') => {
    const right = align === 'right';
    const alignRow = right ? 'justify-end' : 'justify-start';
    return (
      <div
        data-testid={`compare-vs-side-${align}`}
        className={`flex items-center gap-1.5 sm:gap-3 min-w-0 ${right ? 'flex-row-reverse' : ''}`}
      >
        <div
          data-testid={`compare-vs-number-${align}`}
          className="w-8 h-8 sm:w-16 sm:h-16 rounded-lg sm:rounded-xl flex flex-col items-center justify-center shrink-0 border-2 bg-canvas/85"
          style={{ borderColor: accent, boxShadow: `0 0 20px ${accent}33` }}
        >
          <span className="hidden sm:block text-[11px] font-bold leading-none text-ink-3">#</span>
          <span className="text-[11px] sm:text-2xl font-black font-mono leading-tight tabular-nums" style={{ color: accent }}>
            {bundle.player.backNumber != null ? bundle.player.backNumber : '—'}
          </span>
        </div>
        {/* 좌·우 행 높이를 고정해 한쪽에만 투타 칩이 있어도 이름·등번호·종합의 Y좌표가 어긋나지 않게 한다 */}
        <div className={`min-w-0 flex-1 ${right ? 'text-right' : 'text-left'}`}>
          <div
            data-testid={`compare-vs-name-row-${align}`}
            className={`h-[24px] sm:h-[34px] flex items-center gap-1.5 min-w-0 ${alignRow}`}
          >
            <button
              type="button"
              onClick={() => onOpenPlayer(bundle.player.id, compareType)}
              title={`${bundle.player.name} 선수 도감 보기`}
              className="min-w-0 text-[15px] sm:text-2xl font-black text-white tracking-tight hover:underline truncate cursor-pointer leading-tight"
            >
              {bundle.player.name}
            </button>
            <span className="inline-flex shrink-0">
              <TierBadge tier={bundle.tier} size="sm" type={compareType} />
            </span>
          </div>
          <div className={`mt-0.5 sm:mt-1 h-[23px] sm:h-[26px] flex items-center gap-1.5 min-w-0 ${alignRow}`}>
            <TeamBadge team={bundle.team} />
            {hand && (
              <span className={`hidden sm:inline-flex ${handChipBase}`} title="라커룸 등록 투타 유형">
                {hand}
              </span>
            )}
          </div>
          {/* 모바일(<sm): 투타 칩 전용 슬롯 — 칩이 없어도 같은 높이를 차지해 종합 줄 위치를 맞춘다 */}
          <div
            data-testid={`compare-vs-hand-row-${align}`}
            className={`mt-0.5 h-[23px] sm:hidden flex items-center ${alignRow}`}
          >
            {hand && (
              <span className={`inline-flex ${handChipBase}`} title="라커룸 등록 투타 유형">
                {hand}
              </span>
            )}
          </div>
          <div className={`mt-0.5 h-[17px] flex items-center ${alignRow}`}>
            <span
              data-testid={`compare-vs-total-${align}`}
              className="text-[10.5px] sm:text-[11px] font-mono text-ink-3 tabular-nums whitespace-nowrap"
            >
              종합 {bundle.totalPower}/{TOTAL_POWER_MAX}
            </span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      className={`relative overflow-hidden rounded-2xl border border-line/70 ${skyCard ? 'compare-sky-glass compare-sky-card sky-header-text-shadow' : 'bg-card'}`}
      aria-label={`${a.player.name} vs ${b.player.name} VS 헤더`}
    >
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: `linear-gradient(90deg, ${accentA}24 0%, rgba(28,28,31,0) 42%, rgba(28,28,31,0) 58%, ${accentB}24 100%)` }}
      />
      <div className="absolute -left-10 top-1/2 -translate-y-1/2 w-36 h-36 rounded-full blur-2xl opacity-25 pointer-events-none" style={{ background: accentA }} />
      <div className="absolute -right-10 top-1/2 -translate-y-1/2 w-36 h-36 rounded-full blur-2xl opacity-25 pointer-events-none" style={{ background: accentB }} />

      <div className="relative grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 sm:gap-4 px-2.5 py-2 sm:px-6 sm:py-4">
        {side(a, accentA, handA, 'left')}

        <div className="flex flex-col items-center gap-1 sm:gap-1.5 shrink-0">
          <div className="relative flex items-center justify-center">
            <div className="absolute inset-0 rounded-full blur-md opacity-50" style={{ background: `linear-gradient(135deg, ${accentA}, ${accentB})` }} />
            <div
              className="relative w-8 h-8 sm:w-16 sm:h-16 rounded-full flex items-center justify-center border-2 border-white/25 bg-canvas"
              style={{ boxShadow: `inset 0 0 18px ${accentA}33` }}
            >
              <span className="text-xs sm:text-2xl font-bold italic tracking-tight bg-gradient-to-r from-gold-soft via-white to-gold bg-clip-text text-transparent">
                VS
              </span>
            </div>
          </div>
          <span
            data-testid="compare-vs-format"
            className="text-[10px] sm:text-[11px] font-bold text-ink-2 text-center leading-tight max-w-[64px] sm:max-w-none"
          >
            <span className="sm:hidden whitespace-nowrap">
              {compareLabel}
              <br />
              {eraBasis}이닝
            </span>
            <span className="hidden sm:inline whitespace-nowrap">
              {compareLabel} · {eraBasis}이닝
            </span>
          </span>
          <button
            type="button"
            onClick={onSwap}
            aria-label="선수 A와 B 자리 바꾸기"
            title="선수 A ⇄ B 자리 바꾸기"
            className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-full bg-card-2/90 border border-line text-[11px] font-bold text-slate-200 hover:text-white whitespace-nowrap transition-colors"
          >
            <ArrowLeftRight className="w-3 h-3 text-brand-soft" />
            <span className="hidden min-[380px]:inline">자리 바꾸기</span>
          </button>
        </div>

        {side(b, accentB, handB, 'right')}
      </div>

      {/* 종합 점수 척도 1줄 — 능력치 6개 합산·만점 594 임을 명확히 */}
      <p
        data-testid="compare-power-scale"
        className="relative px-2.5 sm:px-6 pb-1 sm:pt-1 sm:pb-2 text-center text-[10px] sm:text-[11px] font-semibold text-ink-3 leading-snug sm:whitespace-nowrap"
      >
        종합 = 6개 능력치 합산 · 능력치당 최대 99점 (만점 {TOTAL_POWER_MAX})
      </p>

      <div className="relative grid grid-cols-2 h-1">
        <div style={{ background: `linear-gradient(90deg, ${accentA}, transparent)` }} />
        <div style={{ background: `linear-gradient(270deg, ${accentB}, transparent)` }} />
      </div>
    </section>
  );
}

function CrossH2hBonus({
  batterId,
  pitcherId,
  batterSplit,
  pitcherSplit
}: {
  batterId: string;
  pitcherId: string;
  batterSplit?: BatSplits | null;
  pitcherSplit?: PitSplits | null;
}) {
  const h2h =
    batterSplit?.h2h?.find((row) => row.id === pitcherId) || pitcherSplit?.h2h?.find((row) => row.id === batterId);
  const batterVsLine = vsSummary(batterSplit?.vsThrows, 'throws');
  const pitcherVsLine = vsSummary(pitcherSplit?.vsBats, 'bats');
  if (!h2h && !batterVsLine && !pitcherVsLine) return null;
  return (
    <div className="bg-card border border-gold/25 rounded-xl px-3.5 py-3 space-y-1 text-xs sm:text-sm">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="font-extrabold text-amber-200">⚔️ 상대 투수 확정 경기 기준 맞대결 · 상성 한 줄</span>
        <span className="text-ink-3 leading-relaxed">완투 + 투수교체 BF·기록 100% 일치 · 불일치 경기 제외</span>
      </div>
      {h2h ? (
        <p className="font-mono text-slate-100 tabular-nums leading-relaxed">
          <span className="font-sans font-bold text-amber-200">6PA+ 맞대결</span> {h2h.PA}타석 · AVG {formatRate(h2h.AVG)} · SLG{' '}
          {formatRate(h2h.SLG)} · <span className="font-black text-amber-300">OPS {h2h.OPS.toFixed(3)}</span>
          <span className="text-ink-3 font-sans"> (홈런 {h2h.HR} · 볼넷 {h2h.BB} · 삼진 {h2h.SO})</span>
        </p>
      ) : (
        <p className="text-ink-2 leading-relaxed">상대 투수 확정 경기 기준 6타석 이상 맞대결 표본은 아직 없어요.</p>
      )}
      {(batterVsLine || pitcherVsLine) && (
        <p className="font-mono text-ink-2 tabular-nums leading-relaxed">
          {batterVsLine && (
            <span>
              <span className="font-sans font-bold text-brand-soft">타자</span> {batterVsLine}
            </span>
          )}
          {batterVsLine && pitcherVsLine && <span className="text-ink-3"> · </span>}
          {pitcherVsLine && (
            <span>
              <span className="font-sans font-bold text-rose-300">투수</span> {pitcherVsLine}
            </span>
          )}
        </p>
      )}
    </div>
  );
}

export type CompareViewProps = {
  compareType: 'BATTER' | 'PITCHER';
  /** 비교 모드 — BATTER(타자 비교) · PITCHER(투수 비교) · CROSS(투타 맞대결). 모드별 선택은 useWonjuPage 가 기억한다 */
  compareCrossMode: boolean;
  handleCompareTypeChange: (t: 'BATTER' | 'PITCHER' | 'CROSS') => void;
  /** 투타 맞대결 선택 (useWonjuPage 보관 — 모드를 오가도 선택 유지) */
  matchBatterId: string;
  setMatchBatterId: (id: string) => void;
  matchPitcherId: string;
  setMatchPitcherId: (id: string) => void;
  comparePeriod: string;
  setComparePeriod: (p: string) => void;
  seasonOptions: string[];
  seasonSpanLabel: string;
  compareData: any;
  setComparePlayerA: (id: string) => void;
  setComparePlayerB: (id: string) => void;
  swapComparePlayers: (currentA?: string, currentB?: string) => void;
  eraBasis: number;
  setEraBasis?: (basis: number) => void;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  mlInsights?: any;
  batters?: any[];
  pitchers?: any[];
  /** 분할 로딩: 미로드 연도 선수 포함 풀(디렉터리)과 선수별 시즌 로더 */
  allBatters?: any[];
  allPitchers?: any[];
  ensurePlayerYears?: (id: string) => void | Promise<void>;
  /** 데이터 기준일(meta.json lastUpdated) */
  basisDate?: string | null;
};

export default function CompareView({
  compareType,
  compareCrossMode,
  handleCompareTypeChange,
  matchBatterId,
  setMatchBatterId,
  matchPitcherId,
  setMatchPitcherId,
  comparePeriod,
  setComparePeriod,
  seasonOptions,
  compareData,
  setComparePlayerA,
  setComparePlayerB,
  swapComparePlayers,
  eraBasis,
  setEraBasis,
  openPlayerProfile,
  mlInsights,
  batters = [],
  pitchers = [],
  allBatters,
  allPitchers,
  ensurePlayerYears
}: CompareViewProps) {
  const [copied, setCopied] = useState(false);
  const crossMode = compareCrossMode;
  // 2026-12-31: 프로필·기록실과 같은 시간대별 태장3구장 하늘 배경 (헤더·카드 뒤로 깔린다)
  const sky = useSkyAtmosphere();
  const [traitsMap, setTraitsMap] = useState<any | null>(null);
  // 반대편에 이미 선택된 선수를 골랐을 때의 인라인 안내 (해당 선택칸 바로 아래에 표시)
  const [pickWarning, setPickWarning] = useState<{ side: 'A' | 'B'; message: string } | null>(null);
  // 이 화면에서 필요한 선수(비교 A·B 또는 투타 맞대결 타자·투수)의 스플릿만 ID별로 로드
  const [splitsById, setSplitsById] = useState<Record<string, PlayerSplits | null>>({});

  // 투타 유형 배지 — 비교 화면에서만 lazy 로드
  useEffect(() => {
    let alive = true;
    getPlayerTraitsMap().then((d) => {
      if (alive && d) setTraitsMap(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  const allBatterPool = allBatters && allBatters.length > 0 ? allBatters : batters;
  const allPitcherPool = allPitchers && allPitchers.length > 0 ? allPitchers : pitchers;

  // 검색 선택 목록은 디렉터리 포함 풀을 쓰고, 매치업 계산은 실제 로드된 풀에서 찾는다
  // 2027-01-02: 투타 맞대결은 임의 기본 선수(풀 첫 번째 타자·투수)를 자동 선택하지 않는다.
  //   사용자가 직접 고른 선수(또는 공유 링크 ?mode=cross&a=타자&b=투수)만 표시하고,
  //   아무도 고르지 않았으면 빈 선택 시작 UI(안내 카드)를 보여 준다.
  const crossPicks = useMemo(
    () => resolveCrossSelection(matchBatterId, allBatterPool, matchPitcherId, allPitcherPool),
    [matchBatterId, allBatterPool, matchPitcherId, allPitcherPool]
  );
  const matchBatterRow = crossPicks.batterRow;
  const matchPitcherRow = crossPicks.pitcherRow;
  const crossGuide = crossEmptyGuide(Boolean(matchBatterRow), Boolean(matchPitcherRow));
  const matchBatter = useMemo(
    () => (matchBatterRow ? batters.find((p) => p.id === matchBatterRow.id) || null : null),
    [batters, matchBatterRow]
  );
  const matchPitcher = useMemo(
    () => (matchPitcherRow ? pitchers.find((p) => p.id === matchPitcherRow.id) || null : null),
    [pitchers, matchPitcherRow]
  );

  // 투타 맞대결 선택 선수의 전체 시즌 로드 보장
  useEffect(() => {
    if (!crossMode) return;
    if (matchBatterRow) void ensurePlayerYears?.(matchBatterRow.id);
    if (matchPitcherRow) void ensurePlayerYears?.(matchPitcherRow.id);
  }, [crossMode, matchBatterRow, matchPitcherRow, ensurePlayerYears]);

  // 스플릿(완투 상성·6PA+ 맞대결) — 비교 대상 2명의 샤드만 병렬 로드 (전체 player_splits.json 미사용)
  const splitAId: string | undefined = crossMode ? matchBatter?.id : compareData.a?.player.id;
  const splitBId: string | undefined = crossMode ? matchPitcher?.id : compareData.b?.player.id;
  useEffect(() => {
    const ids = [splitAId, splitBId].filter((v): v is string => Boolean(v));
    if (ids.length === 0) return;
    let alive = true;
    Promise.all(ids.map((id) => getPlayerSplit(id))).then((list) => {
      if (!alive) return;
      setSplitsById((prev) => {
        const next = { ...prev };
        ids.forEach((id, idx) => {
          next[id] = list[idx];
        });
        return next;
      });
    });
    return () => {
      alive = false;
    };
  }, [splitAId, splitBId]);

  const handleCopy = async () => {
    const { copyShareUrl } = await import('../shareCard');
    const ok = await copyShareUrl();
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  // 같은 선수를 A·B 양쪽에 둘 수 없다 — URL(?a=X&b=X)로 직접 들어온 경우도 안내 배너로 알린다.
  const samePlayer = Boolean(compareData.aId && compareData.bId && compareData.aId === compareData.bId);

  const handlePickA = (id: string) => {
    if (!id) {
      setPickWarning(null);
      setComparePlayerA(id);
      return;
    }
    if (id === compareData.bId) {
      setPickWarning({
        side: 'A',
        message: '서로 다른 선수를 선택해 주세요. 선수 B에 이미 선택된 선수는 선수 A로 고를 수 없습니다.'
      });
      return;
    }
    setPickWarning(null);
    setComparePlayerA(id);
  };

  const handlePickB = (id: string) => {
    if (!id) {
      setPickWarning(null);
      setComparePlayerB(id);
      return;
    }
    if (id === compareData.aId) {
      setPickWarning({
        side: 'B',
        message: '서로 다른 선수를 선택해 주세요. 선수 A에 이미 선택된 선수는 선수 B로 고를 수 없습니다.'
      });
      return;
    }
    setPickWarning(null);
    setComparePlayerB(id);
  };

  useEffect(() => {
    setPickWarning(null);
  }, [compareType]);
  // 1:1 비교는 7이닝(원주 리그 공식 기준)으로 고정 — 7/9 토글 제거
  useEffect(() => {
    if (setEraBasis && eraBasis !== 7) setEraBasis(7);
  }, [eraBasis, setEraBasis]);

  // A·B 모두 선택된 상태 — 중복 헤더(이름·점수)를 줄이고 VS 판정 카드가 첫 화면에 바로 보이게 슬림화한다.
  const bothReady = Boolean(compareData.a && compareData.b && !samePlayer);

  return (
    <div
      className="relative isolate"
      data-testid="compare-sky-root"
      data-sky-phase={sky?.phase ?? ''}
    >
      {/* ① 시간대별 태장3구장 하늘 배경 — 프로필과 같은 rounded-2xl 안쪽 클리핑 패널(상단 가독성 스크림 포함).
            overflow-hidden 은 루트·콘텐츠 래퍼가 아니라 이 배경 패널에만 건다 — 선수 A/B 검색 드롭다운이
            잘리지 않도록(Chrome.tsx 규칙). 하단은 SkyBackdrop 자체 그라데이션으로 #0B1120 에 녹아든다. */}
      {sky && (
        <div
          aria-hidden="true"
          data-testid="compare-sky-backdrop"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 overflow-hidden rounded-2xl h-[520px] sm:h-[640px]"
        >
          <SkyBackdrop phase={sky.phase} raining={sky.raining} variant="banner" />
          {/* 상단 글자 대비를 위한 스크림 (하늘 감성은 유지) — 프로필과 같은 토큰 값 */}
          <div
            data-testid="compare-sky-scrim"
            data-sky-scrim={skyScrimTone(sky.phase)}
            className="sky-hero-text-scrim"
          />
        </div>
      )}
      {compareData.pool.length === 0 ? (
            <section className="bg-card rounded-xl py-16 text-center">
              <h1 className="text-lg font-black text-white">해당 포지션의 기록이 없습니다</h1>
              <p className="mt-2 text-sm text-ink-2">선수별 시즌 기록 JSON이 준비되면 비교할 수 있습니다.</p>
            </section>
          ) : (
            <div className={bothReady ? 'space-y-3 sm:space-y-4' : 'space-y-5'}>
              <section
                className={
                  `${bothReady ? 'rounded-2xl p-3.5 sm:p-4 space-y-2' : 'rounded-2xl p-4 sm:p-5 space-y-3'} ${
                    sky ? 'compare-sky-glass border border-line/70' : 'bg-card'
                  }`
                }
              >
                {bothReady ? (
                  <h1 className="sr-only">1:1 능력치 & 확률 비교</h1>
                ) : (
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-white/[0.05] border border-line flex items-center justify-center shrink-0">
                      <Swords className="w-4 h-4 text-gold-soft" />
                    </div>
                    <div>
                      <h1 className="text-base sm:text-lg font-bold text-white">1:1 능력치 & 확률 비교</h1>
                      <p className="text-[11px] text-ink-2">누가 실제로 더 잘 치고 잘 던지는지 확률과 기록으로 한눈에 비교합니다</p>
                    </div>
                  </div>
                )}

                <div
                  className={`grid ${
                    batters.length > 0 && pitchers.length > 0 ? 'grid-cols-3' : 'grid-cols-2'
                  } gap-1 w-full bg-card-2/70 border border-line/70 p-1 rounded-xl`}
                >
                  {/* 2027-01-02 대비 버그 수정: 활성(밝은 필 + 어두운 글자) → 비활성 전환 시 `transition-colors` 가
                      글자색을 150ms 동안 어둡게 남겨 다크 배경에서 비활성 `타자 비교` 가 안 보였다.
                      색 페이드(transition-colors)를 제거하고 비활성 글자색을 `text-ink-2`(#cbd5e1) 하나로 통일한다
                      (#cbd5e1 on #182235 = 10.72:1 · 유리 배경 #202b3d 위 ≈9.6:1 → WCAG AA 통과). */}
                  {(['BATTER', 'PITCHER'] as const).map((t) => {
                    const active = !crossMode && compareType === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        data-testid={t === 'BATTER' ? 'compare-tab-batter' : 'compare-tab-pitcher'}
                        aria-pressed={active}
                        onClick={() => handleCompareTypeChange(t)}
                        className={`h-11 rounded-lg px-2 text-sm font-semibold whitespace-nowrap ${
                          active ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {t === 'BATTER' ? '타자 비교' : '투수 비교'}
                      </button>
                    );
                  })}
                  {batters.length > 0 && pitchers.length > 0 && (
                    <button
                      type="button"
                      data-testid="compare-tab-cross"
                      aria-pressed={crossMode}
                      onClick={() => handleCompareTypeChange('CROSS')}
                      className={`h-11 rounded-lg px-2 text-sm font-semibold whitespace-nowrap ${
                        crossMode ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                      }`}
                    >
                      투타 맞대결
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 w-full">
                  <CustomSelectSheet
                    value={comparePeriod}
                    onChange={setComparePeriod}
                    ariaLabel="비교 기간 선택"
                    sheetTitle="비교 기간"
                    options={seasonOptions.map((s) => ({
                      value: s,
                      label: s === 'ALL' ? '원주 리그 통산' : `${s} 시즌`
                    }))}
                    className="h-11 w-full min-w-0 justify-between bg-card-2/70 border border-line rounded-xl px-3 text-sm font-semibold text-slate-100 hover:border-white/25"
                  />

                  <button
                    onClick={handleCopy}
                    className="inline-flex items-center justify-center gap-1.5 h-11 w-full min-w-0 rounded-xl bg-white/[0.04] border border-line hover:bg-white/[0.1] text-sm font-semibold text-slate-100 whitespace-nowrap transition-colors"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Link2 className="w-3.5 h-3.5 text-brand-soft" />}
                    {copied ? '복사됨!' : '링크 복사'}
                  </button>
                </div>

              </section>

              {crossMode ? (
                <>
                  <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className={`${sky ? 'compare-sky-glass border border-line' : 'bg-card border border-line'} rounded-2xl p-5 space-y-3`}>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-brand-soft">타자 선택</span>
                        {matchBatterRow && (
                          <button
                            onClick={() => openPlayerProfile(matchBatterRow.id, 'BATTER')}
                            className="text-xs font-semibold text-brand-soft hover:underline cursor-pointer"
                          >
                            도감 상세 →
                          </button>
                        )}
                      </div>
                      <PlayerSearchSelect
                        players={allBatterPool}
                        selectedId={matchBatterRow?.id || ''}
                        onSelect={setMatchBatterId}
                        accent="blue"
                        period={comparePeriod}
                        placeholder="타자 이름, 등번호, 팀명 검색..."
                      />
                    </div>

                    <div className={`${sky ? 'compare-sky-glass' : 'bg-card'} border-2 border-rose-500/50 rounded-xl p-5 space-y-3`}>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-rose-400">투수 선택</span>
                        {matchPitcherRow && (
                          <button
                            onClick={() => openPlayerProfile(matchPitcherRow.id, 'PITCHER')}
                            className="text-xs font-semibold text-rose-400 hover:underline cursor-pointer"
                          >
                            도감 상세 →
                          </button>
                        )}
                      </div>
                      <PlayerSearchSelect
                        players={allPitcherPool}
                        selectedId={matchPitcherRow?.id || ''}
                        onSelect={setMatchPitcherId}
                        accent="rose"
                        period={comparePeriod}
                        placeholder="투수 이름, 등번호, 팀명 검색..."
                      />
                    </div>
                  </section>

                  {matchBatterRow && matchPitcherRow ? (
                    matchBatter && matchPitcher ? (
                      <>
                        <CrossH2hBonus
                          batterId={matchBatter.id}
                          pitcherId={matchPitcher.id}
                          batterSplit={splitsById[matchBatter.id]?.b}
                          pitcherSplit={splitsById[matchPitcher.id]?.p}
                        />
                        <CrossMatchupPanel batter={matchBatter} pitcher={matchPitcher} period={comparePeriod} mlInsights={mlInsights} onOpenPlayer={openPlayerProfile} />
                      </>
                    ) : (
                      <CompareSkeleton label="선수 시즌 기록을 불러오는 중..." />
                    )
                  ) : crossGuide ? (
                    // 2027-01-02: 임의 기본 선수 없이 빈 선택으로 시작 — 직접 고를 때까지 안내 카드만 보여 준다
                    <section
                      data-testid="cross-empty-guide"
                      data-next={crossGuide.next}
                      className={`${sky ? 'compare-sky-glass border border-line' : 'bg-card border border-line'} rounded-2xl px-4 py-8 sm:py-10 text-center space-y-2`}
                    >
                      <p className="text-sm sm:text-base font-extrabold text-white leading-snug">{crossGuide.title}</p>
                      <p className="text-xs sm:text-[13px] text-ink-2 leading-relaxed break-keep">{crossGuide.body}</p>
                    </section>
                  ) : null}
                </>
              ) : (
              <>
              <section className={`grid grid-cols-1 md:grid-cols-2 ${bothReady ? 'gap-2' : 'gap-3 sm:gap-4'}`}>
                <div
                  className={
                    bothReady
                      ? `border rounded-xl px-2.5 py-1.5 space-y-1.5 ${sky ? 'compare-sky-glass' : 'bg-card border-line'}`
                      : `border rounded-2xl p-4 sm:p-5 space-y-3 ${sky ? 'compare-sky-glass' : 'bg-card border-line'}`
                  }
                >
                  {bothReady ? (
                    // A·B 모두 선택된 뒤에는 라벨을 왼쪽에 인라인으로 눕혀 세로 높이를 줄인다
                    // → 판정 % 카드가 모바일 첫 화면 안에 들어오게
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black text-brand-soft shrink-0">선수 A</span>
                      <div className="flex-1 min-w-0">
                        <PlayerSearchSelect
                          players={compareData.pool}
                          selectedId={compareData.a?.player.id || compareData.aId || ''}
                          onSelect={handlePickA}
                          accent="blue"
                          period={comparePeriod}
                          placeholder="선수 A 이름, 등번호, 팀명 검색..."
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-brand-soft">선수 A</span>
                        {compareData.a && (
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-mono text-slate-300">종합 스탯 {compareData.a.totalPower} / {TOTAL_POWER_MAX}</span>
                            <TierBadge tier={compareData.a.tier} size="sm" type={compareType} />
                          </div>
                        )}
                      </div>
                      <PlayerSearchSelect
                        players={compareData.pool}
                        selectedId={compareData.a?.player.id || compareData.aId || ''}
                        onSelect={handlePickA}
                        accent="blue"
                        period={comparePeriod}
                        placeholder="선수 A 이름, 등번호, 팀명 검색..."
                      />
                    </>
                  )}
                  {pickWarning?.side === 'A' && (
                    <p
                      role="alert"
                      data-testid="compare-pick-warning"
                      className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-2.5 py-2 text-xs font-bold text-rose-200 leading-snug"
                    >
                      {pickWarning.message}
                    </p>
                  )}
                  {compareData.a ? (
                    bothReady ? null : (
                      <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                        <div className="flex items-center gap-1.5">
                          <TeamBadge team={compareData.a.team} />
                          <ArchetypeChip type={compareType} stats={compareData.a.stats} />
                        </div>
                        <button
                          onClick={() => openPlayerProfile(compareData.a.player.id, compareType)}
                          className="text-xs font-semibold text-brand-soft hover:underline cursor-pointer"
                        >
                          도감 상세 보기 →
                        </button>
                      </div>
                    )
                  ) : compareData.aId ? (
                    <p className="text-[11px] text-ink-3 pt-1">선수 시즌 기록을 불러오는 중...</p>
                  ) : (
                    <p className="text-[11px] text-ink-3 pt-1">비교할 첫 번째 선수를 검색해 선택하세요.</p>
                  )}
                </div>

                <div
                  className={
                    bothReady
                      ? `md:order-2 border rounded-xl px-2.5 py-1.5 space-y-1.5 ${sky ? 'compare-sky-glass' : 'bg-card border-line'}`
                      : `md:order-2 border rounded-2xl p-4 sm:p-5 space-y-3 ${sky ? 'compare-sky-glass' : 'bg-card border-line'}`
                  }
                >
                  {bothReady ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black text-rose-400 shrink-0">선수 B</span>
                      <div className="flex-1 min-w-0">
                        <PlayerSearchSelect
                          players={compareData.pool}
                          selectedId={compareData.b?.player.id || compareData.bId || ''}
                          onSelect={handlePickB}
                          accent="rose"
                          period={comparePeriod}
                          placeholder="선수 B 이름, 등번호, 팀명 검색..."
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-rose-400">선수 B</span>
                        {compareData.b && (
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-mono text-slate-300">종합 스탯 {compareData.b.totalPower} / {TOTAL_POWER_MAX}</span>
                            <TierBadge tier={compareData.b.tier} size="sm" type={compareType} />
                          </div>
                        )}
                      </div>
                      <PlayerSearchSelect
                        players={compareData.pool}
                        selectedId={compareData.b?.player.id || compareData.bId || ''}
                        onSelect={handlePickB}
                        accent="rose"
                        period={comparePeriod}
                        placeholder="선수 B 이름, 등번호, 팀명 검색..."
                      />
                    </>
                  )}
                  {pickWarning?.side === 'B' && (
                    <p
                      role="alert"
                      data-testid="compare-pick-warning"
                      className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-2.5 py-2 text-xs font-bold text-rose-200 leading-snug"
                    >
                      {pickWarning.message}
                    </p>
                  )}
                  {compareData.b ? (
                    bothReady ? null : (
                      <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                        <div className="flex items-center gap-1.5">
                          <TeamBadge team={compareData.b.team} />
                          <ArchetypeChip type={compareType} stats={compareData.b.stats} />
                        </div>
                        <button
                          onClick={() => openPlayerProfile(compareData.b.player.id, compareType)}
                          className="text-xs font-semibold text-rose-400 hover:underline cursor-pointer"
                        >
                          도감 상세 보기 →
                        </button>
                      </div>
                    )
                  ) : compareData.bId ? (
                    <p className="text-[11px] text-ink-3 pt-1">선수 시즌 기록을 불러오는 중...</p>
                  ) : (
                    <p className="text-[11px] text-ink-3 pt-1">비교할 두 번째 선수를 검색해 선택하세요.</p>
                  )}
                </div>
              </section>

              {samePlayer && (
                <section
                  role="alert"
                  data-testid="compare-same-player-notice"
                  className="bg-rose-500/10 border border-rose-400/40 rounded-2xl px-4 py-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-rose-100"
                >
                  <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5 text-rose-300 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0 space-y-1">
                    <p className="font-extrabold text-rose-200">서로 다른 선수를 선택해 주세요.</p>
                    <p className="text-ink-2 leading-relaxed break-keep">
                      선수 A와 선수 B에 같은 선수가 선택되어 있어 비교를 표시하지 않습니다. 한쪽 선수를 다른 선수로 바꿔 주세요.
                    </p>
                  </div>
                </section>
              )}

              {!samePlayer && compareData.a && compareData.b && (
                <CompareVsHeader
                  a={compareData.a}
                  b={compareData.b}
                  compareType={compareType}
                  eraBasis={eraBasis}
                  handA={traitsMap?.players?.[compareData.a.player.id]?.hand}
                  handB={traitsMap?.players?.[compareData.b.player.id]?.hand}
                  onOpenPlayer={openPlayerProfile}
                  onSwap={() => swapComparePlayers(compareData.a.player.id, compareData.b.player.id)}
                  skyCard={Boolean(sky)}
                />
              )}

              {samePlayer ? null : !compareData.a || !compareData.b ? (
                (compareData.aId && !compareData.a) || (compareData.bId && !compareData.b) ? (
                  <CompareSkeleton label="선수 시즌 기록을 불러오는 중..." />
                ) : (
                  <section className="bg-card rounded-xl py-12 px-4 text-center">
                    <p className="text-sm font-bold text-white">선수 A와 선수 B를 모두 선택해 주세요</p>
                    <p className="mt-1.5 text-xs text-ink-2">
                      이름을 입력하면 <strong className="text-slate-200">선택한 기간</strong>의 기록과 소속팀이 함께 표시되며, 선택한 기간 기록으로 비교합니다. 위에서 원주 리그 통산으로 바꿀 수도 있어요.
                    </p>
                  </section>
                )
              ) : (
              <>
              <BayesianSameRolePanel
                compareType={compareType}
                playerA={compareData.a.player}
                playerB={compareData.b.player}
                statsA={compareData.a.stats}
                statsB={compareData.b.stats}
                period={comparePeriod}
                eraBasis={eraBasis}
                mlInsights={mlInsights}
                onOpenPlayer={openPlayerProfile}
              />

              {(() => {
                const lgA = compareData.a.player.seasons[0]?.league || '';
                const lgB = compareData.b.player.seasons[0]?.league || '';
                const divA = lgA.includes('북원') ? '북원(2부)' : lgA.includes('영서') ? '영서(3부)' : '';
                const divB = lgB.includes('북원') ? '북원(2부)' : lgB.includes('영서') ? '영서(3부)' : '';
                if (!divA || !divB || divA === divB) return null;
                const conv = compareType === 'BATTER' ? mlInsights?.divisionConversion?.batter : mlInsights?.divisionConversion?.pitcher;
                return (
                  <div className="bg-amber-500/10 border border-amber-400/30 rounded-xl px-4 py-2.5 text-xs text-amber-200">
                    <strong>서로 다른 부리그 비교 안내:</strong>{' '}
                    <button
                      type="button"
                      onClick={() => openPlayerProfile(compareData.a.player.id, compareType)}
                      className="cursor-pointer font-bold hover:text-white hover:underline"
                    >
                      {compareData.a.player.name}
                    </button>
                    ({divA}) vs{' '}
                    <button
                      type="button"
                      onClick={() => openPlayerProfile(compareData.b.player.id, compareType)}
                      className="cursor-pointer font-bold hover:text-white hover:underline"
                    >
                      {compareData.b.player.name}
                    </button>
                    ({divB}).
                    {conv && compareType === 'BATTER' && ` 동일 선수 ${conv.pairCount}쌍 실측 기준 북원 OPS는 영서의 약 ${Math.round(conv.opsRatioBukwonOverYeongseo * 100)}% 수준입니다.`}
                    {conv && compareType === 'PITCHER' && ` 동일 선수 ${conv.pairCount}쌍 실측 기준 북원 ERA는 영서의 약 ${conv.eraRatioBukwonOverYeongseo}배 수준입니다.`}
                  </div>
                );
              })()}
              <section className="bg-card rounded-xl p-5 sm:p-6 space-y-5">
                <div className="flex items-center justify-between text-xs font-extrabold border-b border-line pb-3">
                  <button
                    type="button"
                    onClick={() => openPlayerProfile(compareData.a.player.id, compareType)}
                    className="cursor-pointer text-brand-soft hover:text-white hover:underline"
                    title={`${compareData.a.player.name} 선수 도감 보기`}
                  >
                    {compareData.a.player.name}
                  </button>
                  <span className="text-ink-2">
                    항목별 우위 비교 ({comparePeriod === 'ALL' ? '원주 리그 통산' : `${comparePeriod} 시즌`})
                  </span>
                  <button
                    type="button"
                    onClick={() => openPlayerProfile(compareData.b.player.id, compareType)}
                    className="cursor-pointer text-rose-400 hover:text-white hover:underline"
                    title={`${compareData.b.player.name} 선수 도감 보기`}
                  >
                    {compareData.b.player.name}
                  </button>
                </div>

                {/* 완투 경기 기준 상성 보너스 한 줄 (vs 우투/좌투 · vs 우타/좌타) */}
                {(() => {
                  const role = compareType === 'BATTER' ? 'b' : 'p';
                  const sa: any = splitsById[compareData.a.player.id]?.[role];
                  const sb: any = splitsById[compareData.b.player.id]?.[role];
                  const lineA = compareType === 'BATTER' ? vsSummary(sa?.vsThrows, 'throws') : vsSummary(sa?.vsBats, 'bats');
                  const lineB = compareType === 'BATTER' ? vsSummary(sb?.vsThrows, 'throws') : vsSummary(sb?.vsBats, 'bats');
                  if (!lineA && !lineB) return null;
                  return (
                    <div className="rounded-lg bg-canvas/80 border border-line/70 px-3 py-2 text-[11px] sm:text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-extrabold text-emerald-300">⚔️ 상대 투수 확정 경기 기준 상성 보너스</span>
                        <span className="text-ink-3 leading-relaxed">
                          {compareType === 'BATTER' ? '투수' : '타자'} 확정 경기(완투 + 투수교체 BF 100% 일치) · 불일치 제외 · 2011~2026 원주 리그 통산(정규리그)
                        </span>
                      </div>
                      <p className="font-mono text-slate-100 tabular-nums leading-relaxed">
                        <span className="font-sans font-bold text-brand-soft">{compareData.a.player.name}</span>{' '}
                        {lineA || <span className="text-ink-3 font-sans">완투 상성 표본 없음</span>}
                      </p>
                      <p className="font-mono text-slate-100 tabular-nums leading-relaxed">
                        <span className="font-sans font-bold text-rose-300">{compareData.b.player.name}</span>{' '}
                        {lineB || <span className="text-ink-3 font-sans">완투 상성 표본 없음</span>}
                      </p>
                      {compareType === 'PITCHER' && (
                        <p className="text-[11px] text-ink-3 leading-relaxed">※ 투수 상성 수치는 상대 타자들이 기록한 성적입니다(낮을수록 좋아요).</p>
                      )}
                    </div>
                  );
                })()}

                {(compareType === 'BATTER'
                  ? [
                      { label: '타율 (안타 확률)', a: compareData.a.stats.avg, b: compareData.b.stats.avg, fmt: formatRate, lowerBetter: false },
                      { label: '출루율 (살아나간 비율)', a: compareData.a.stats.obp, b: compareData.b.stats.obp, fmt: formatRate, lowerBetter: false },
                      { label: '장타율 (장타 능력)', a: compareData.a.stats.slg, b: compareData.b.stats.slg, fmt: formatRate, lowerBetter: false },
                      { label: '출루+장타 (OPS)', a: compareData.a.stats.ops, b: compareData.b.stats.ops, fmt: (v: number) => v.toFixed(3), lowerBetter: false },
                      { label: '통합 홈런', a: compareData.a.stats.hr, b: compareData.b.stats.hr, fmt: (v: number) => `${v}개`, lowerBetter: false },
                      ...(compareData.a.stats.hrOtf != null && compareData.b.stats.hrOtf != null
                        ? [
                            { label: '장외홈런 (담장넘김)', a: compareData.a.stats.hrOtf, b: compareData.b.stats.hrOtf, fmt: (v: number) => `${v}개`, lowerBetter: false },
                            { label: 'G홈런 (그라운드)', a: compareData.a.stats.hrG ?? 0, b: compareData.b.stats.hrG ?? 0, fmt: (v: number) => `${v}개`, lowerBetter: false },
                            ...(compareData.a.stats.hrUnclassified > 0 || compareData.b.stats.hrUnclassified > 0
                              ? [{ label: '미분류 홈런 (스코어북 미수록)', a: compareData.a.stats.hrUnclassified, b: compareData.b.stats.hrUnclassified, fmt: (v: number) => `${v}개`, lowerBetter: false }]
                              : [])
                          ]
                        : []),
                      { label: '총루타', a: compareData.a.stats.tb, b: compareData.b.stats.tb, fmt: (v: number) => `${v}루타`, lowerBetter: false },
                      { label: '타점', a: compareData.a.stats.rbi, b: compareData.b.stats.rbi, fmt: (v: number) => `${v}점`, lowerBetter: false },
                      { label: '득점', a: compareData.a.stats.r, b: compareData.b.stats.r, fmt: (v: number) => `${v}점`, lowerBetter: false },
                      { label: '도루', a: compareData.a.stats.sb, b: compareData.b.stats.sb, fmt: (v: number) => `${v}개`, lowerBetter: false }
                    ]
                  : [
                      { label: `평균자책점 (${eraBasis}이닝)`, a: compareData.a.stats.era, b: compareData.b.stats.era, fmt: (v: number) => v.toFixed(2), lowerBetter: true },
                      { label: '이닝당 주자 (WHIP)', a: compareData.a.stats.whip, b: compareData.b.stats.whip, fmt: (v: number) => v.toFixed(2), lowerBetter: true },
                      { label: '승리', a: compareData.a.stats.w, b: compareData.b.stats.w, fmt: (v: number) => `${v}승`, lowerBetter: false },
                      { label: '소화 이닝', a: compareData.a.stats.outs, b: compareData.b.stats.outs, fmt: (v: number) => `${formatInnings(v)}이닝`, lowerBetter: false },
                      { label: '탈삼진', a: compareData.a.stats.so, b: compareData.b.stats.so, fmt: (v: number) => `${v}개`, lowerBetter: false },
                      { label: '7이닝당 삼진', a: compareData.a.stats.k7 ?? (compareData.a.stats.k9 * 7) / 9, b: compareData.b.stats.k7 ?? (compareData.b.stats.k9 * 7) / 9, fmt: (v: number) => `${v.toFixed(1)}개`, lowerBetter: false },
                      { label: '7이닝당 볼넷 (낮을수록 우수)', a: (compareData.a.stats.bb9 * 7) / 9, b: (compareData.b.stats.bb9 * 7) / 9, fmt: (v: number) => `${v.toFixed(1)}개`, lowerBetter: true }
                    ]
                ).map((m) => {
                  const tied = m.a === m.b;
                  const aWins = !tied && (m.lowerBetter ? m.a < m.b : m.a > m.b);
                  const bWins = !tied && (m.lowerBetter ? m.b < m.a : m.b > m.a);
                  // 대칭 줄다리기 막대: 두 값의 우열 강도를 합 100%로 나눠 가운데에서 좌/우로 길어지게
                  const strengthA = m.lowerBetter ? Math.max(0, m.b) : Math.max(0, m.a);
                  const strengthB = m.lowerBetter ? Math.max(0, m.a) : Math.max(0, m.b);
                  const totalStrength = strengthA + strengthB;
                  const rawShareA = tied || totalStrength <= 0 ? 50 : (strengthA / totalStrength) * 100;
                  const shareA = Math.max(8, Math.min(92, rawShareA));
                  const shareB = 100 - shareA;

                  return (
                    <div key={m.label} className="space-y-1.5">
                      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1fr)] items-center gap-1 text-xs sm:text-sm">
                        <div className={`font-mono font-black flex items-center gap-1 tabular-nums whitespace-nowrap ${aWins ? 'text-brand-soft' : tied ? 'text-slate-200' : 'text-ink-3'}`}>
                          {m.fmt(m.a)}
                          {aWins && <Award className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                        </div>
                        <div className="text-center text-[11px] sm:text-xs font-bold text-slate-300 leading-snug">{m.label}</div>
                        <div className={`font-mono font-black flex items-center justify-end gap-1 tabular-nums whitespace-nowrap ${bWins ? 'text-rose-400' : tied ? 'text-slate-200' : 'text-ink-3'}`}>
                          {bWins && <Award className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                          {m.fmt(m.b)}
                        </div>
                      </div>

                      <div className="relative h-3 w-full rounded-full overflow-hidden flex bg-canvas border border-line/70">
                        <div
                          className={`h-full transition-all duration-500 ${
                            aWins ? 'bg-gradient-to-r from-brand to-cyan-400' : 'bg-brand/30'
                          }`}
                          style={{ width: `${shareA}%` }}
                        />
                        <div
                          className={`h-full transition-all duration-500 ${
                            bWins ? 'bg-gradient-to-r from-orange-400 to-rose-500' : 'bg-rose-500/30'
                          }`}
                          style={{ width: `${shareB}%` }}
                        />
                        <div className="absolute inset-y-0 left-1/2 w-px bg-white/30 pointer-events-none" />
                      </div>
                    </div>
                  );
                })}
              </section>
              </>
              )}
              </>
              )}
            </div>
          )}
    </div>
  );
}
