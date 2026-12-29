import { useEffect, useMemo, useState } from 'react';
import { type BatterBaselines, type PitcherBaselines } from '../domain';
import { loadGameMlInsights, loadMathPriors, loadPlayoffSummary, type GameMlInsightsData, type MathPriorsData } from '../math/mathData';
import {
  PITCHER_RECORD_CATEGORIES,
  RECORD_CATEGORIES,
  buildCareerEntries,
  buildPitcherCareerEntries,
  buildPitcherSeasonEntries,
  buildSeasonEntries,
  getPitcherRecordYears,
  getPitcherYearLeaders,
  getRecordYears,
  getYearLeaders,
  rankEntries,
  rankPitcherEntries,
  type PitcherRecordCategory,
  type RecordCategory,
  type RecordFamily
} from '../records';
import { PageHero, Pill } from './Chrome';
import { OfficialBasisNote } from './Shared';
import { FAMILY_META, type Mode } from './records/recordsMeta';
import { buildEnvTimeline } from './records/envTimeline';
import { RecordsEnvTimeline } from './records/RecordsEnvTimeline';
import { RecordsControls } from './records/RecordsControls';
import { RecordsBatterBoards } from './records/RecordsBatterBoards';
import { RecordsPitcherBoards } from './records/RecordsPitcherBoards';
import { RecordsTeamTitlesBoard } from './records/RecordsTeamTitlesBoard';
import { RecordsStadiumCompare } from './records/RecordsStadiumCompare';
import { RecordsPlayoffSummary } from './records/RecordsPlayoffSummary';
import { HallOfFamePanel } from './HallOfFamePanel';
import { RecordsMilestonesCard } from './records/RecordsMilestonesCard';
import { RecordsSkeleton } from './Skeleton';
import { buildRecordsMilestones } from '../milestones';
import { readQueryParam, readQueryParamEnum, writeQueryParam } from '../urlParams';

// ============================================================================
// 역대 기록실: KBO 기록실처럼 [연도 · 선수 · 소속 · 타수 · 안타 · 타율] 중심으로
//   1) 연도별 순위  2) 역대 1위(연도별 챔피언)  3) 통산 순위
// 북원(2부)·영서(3부)는 항상 분리해서 보여준다.
// ============================================================================

export default function RecordsView({
  batters,
  pitchers,
  baselines,
  pitcherBaselines,
  eraBasis = 7,
  onOpenPlayer,
  availableYears,
  loadedYears,
  archiveLoaded,
  archiveLoading,
  ensureYears,
  ensureAllYears,
  basisDate
}: {
  batters: any[];
  pitchers: any[];
  baselines: BatterBaselines;
  pitcherBaselines: PitcherBaselines;
  eraBasis?: number;
  onOpenPlayer: (playerId: string, type?: 'BATTER' | 'PITCHER') => void;
  /** 매니페스트 기준 전체 시즌 연도(내림차순) — 분할 로딩 시에도 연도 드롭다운을 완전하게 유지 */
  availableYears?: string[];
  loadedYears?: number[];
  archiveLoaded?: boolean;
  archiveLoading?: boolean;
  ensureYears?: (years: number[]) => Promise<void> | void;
  ensureAllYears?: () => Promise<void> | void;
  /** 데이터 기준일(meta.json lastUpdated) */
  basisDate?: string | null;
}) {
  const allYearsLoaded = archiveLoaded ?? true;
  const loadedYearSet = useMemo(() => new Set((loadedYears || []).map(Number)), [loadedYears]);
  // 핵심 탭/필터는 URL 쿼리로 유지해 새로고침(F5)해도 같은 화면이 열린다.
  const [position, setPosition] = useState<'BATTER' | 'PITCHER'>(() =>
    readQueryParamEnum('rpos', ['BATTER', 'PITCHER'] as const, 'BATTER')
  );
  const [mode, setMode] = useState<Mode>(() => readQueryParamEnum('rmode', ['year', 'leaders', 'career'] as const, 'year'));
  const [categoryKey, setCategoryKey] = useState<RecordCategory['key']>('avg');
  const [pitcherCatKey, setPitcherCatKey] = useState<PitcherRecordCategory['key']>('eraSafe');
  const [yearChoice, setYearChoice] = useState(() => readQueryParam('ryear') || '');
  // 리그 선택은 연도별·역대 1위·통산 순위 모두에서 공통으로 쓴다 (기본 북원 2부)
  const [family, setFamily] = useState<RecordFamily>(() => readQueryParamEnum('rleague', ['북원', '영서'] as const, '북원'));
  const [envOpen, setEnvOpen] = useState(false);
  const [recordsTab, setRecordsTab] = useState<'boards' | 'hof'>(() =>
    readQueryParamEnum('rtab', ['boards', 'hof'] as const, 'boards')
  );

  useEffect(() => {
    writeQueryParam('rtab', recordsTab === 'boards' ? null : recordsTab);
  }, [recordsTab]);
  useEffect(() => {
    writeQueryParam('rleague', family === '북원' ? null : family);
  }, [family]);
  useEffect(() => {
    writeQueryParam('rpos', position === 'BATTER' ? null : position);
  }, [position]);
  useEffect(() => {
    writeQueryParam('rmode', mode === 'year' ? null : mode);
  }, [mode]);
  useEffect(() => {
    writeQueryParam('ryear', yearChoice || null);
  }, [yearChoice]);
  const [mathPriors, setMathPriors] = useState<MathPriorsData | null>(null);
  const [gameMl, setGameMl] = useState<GameMlInsightsData | null>(null);
  // game_ml_insights.json(약 634KB gz)은 접힌 「구단 수비 · 팀워크 타이틀 보드」에서만 쓰므로
  // 기록실 진입 시 미리 받지 않고, 그 보드를 펼칠 때만 온디맨드로 불러온다.
  const [gameMlRequested, setGameMlRequested] = useState(false);
  const [gameMlLoaded, setGameMlLoaded] = useState(false);
  const [playoffSummary, setPlayoffSummary] = useState<any | null>(null);

  useEffect(() => {
    let alive = true;
    loadPlayoffSummary().then((d) => {
      if (alive && d) setPlayoffSummary(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!gameMlRequested || gameMl) return;
    let alive = true;
    loadGameMlInsights()
      .then((d) => {
        if (!alive) return;
        if (d) setGameMl(d);
      })
      .finally(() => {
        if (alive) setGameMlLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [gameMlRequested, gameMl]);

  useEffect(() => {
    if (!envOpen || mathPriors) return;
    let alive = true;
    loadMathPriors().then((data) => {
      if (alive && data) setMathPriors(data);
    });
    return () => {
      alive = false;
    };
  }, [envOpen, mathPriors]);

  const envTimeline = useMemo(
    () => buildEnvTimeline({ baselines, pitcherBaselines, batters, pitchers, mathPriors }),
    [baselines, pitcherBaselines, batters, pitchers, mathPriors]
  );

  const category = RECORD_CATEGORIES.find((c) => c.key === categoryKey) || RECORD_CATEGORIES[0];
  const pitcherCategory = PITCHER_RECORD_CATEGORIES.find((c) => c.key === pitcherCatKey) || PITCHER_RECORD_CATEGORIES[0];

  // 무거운 집계는 필요한 탭에서만 계산
  const seasonEntries = useMemo(
    () => (position === 'BATTER' && mode !== 'career' ? buildSeasonEntries(batters, baselines) : []),
    [position, mode, batters, baselines]
  );
  const pitcherSeasonEntries = useMemo(
    () =>
      position === 'PITCHER' && mode !== 'career'
        ? buildPitcherSeasonEntries(pitchers, eraBasis, pitcherBaselines)
        : [],
    [position, mode, pitchers, eraBasis, pitcherBaselines]
  );

  const years = useMemo(() => {
    const computed = position === 'BATTER' ? getRecordYears(seasonEntries) : getPitcherRecordYears(pitcherSeasonEntries);
    const available = (availableYears || []).filter((y) => /^\d{4}$/.test(String(y)));
    if (available.length === 0) return computed;
    return Array.from(new Set([...computed, ...available])).sort((a, b) => Number(b) - Number(a));
  }, [position, seasonEntries, pitcherSeasonEntries, availableYears]);
  const year = yearChoice && years.includes(yearChoice) ? yearChoice : years[0] || '';
  const yearLoaded = !availableYears || availableYears.length === 0 || loadedYearSet.has(Number(year));
  const envSeasonCount = availableYears && availableYears.length > 0 ? availableYears.length : envTimeline.length;

  // 연도별 모드: 선택 연도에 각 리그 기록이 있는지 확인해 없는 리그(예: 2011 영서)는 비활성·자동 보정한다
  const familyAvailability = useMemo(() => {
    if (mode !== 'year' || !yearLoaded) return undefined;
    const entries = position === 'BATTER' ? seasonEntries : pitcherSeasonEntries;
    const has: Record<RecordFamily, boolean> = { 북원: false, 영서: false };
    for (const e of entries) {
      if (e.year !== year) continue;
      if (e.family === '북원' || e.family === '영서') has[e.family] = true;
    }
    return has;
  }, [mode, yearLoaded, position, seasonEntries, pitcherSeasonEntries, year]);
  const otherFamily = (f: RecordFamily): RecordFamily => (f === '북원' ? '영서' : '북원');
  const effectiveFamily: RecordFamily =
    familyAvailability && !familyAvailability[family] && familyAvailability[otherFamily(family)]
      ? otherFamily(family)
      : family;
  const autoSwitchedNote =
    mode === 'year' && yearLoaded && effectiveFamily !== family
      ? `${year}년에는 ${FAMILY_META[family].league} 기록이 없어 ${FAMILY_META[effectiveFamily].league} 순위를 보여드립니다.`
      : null;

  // 통산 순위도 선택한 리그(북원 2부·영서 3부)의 시즌 기록만 합산한다.
  const careerEntries = useMemo(
    () => (position === 'BATTER' && mode === 'career' ? buildCareerEntries(batters, baselines, family) : []),
    [position, mode, batters, baselines, family]
  );
  const pitcherCareerEntries = useMemo(
    () =>
      position === 'PITCHER' && mode === 'career'
        ? buildPitcherCareerEntries(pitchers, eraBasis, pitcherBaselines, family)
        : [],
    [position, mode, pitchers, eraBasis, pitcherBaselines, family]
  );

  // 선택 연도(시즌 모드) 또는 전체 연도(역대 1위·통산·연대기)를 지연 로딩한다
  useEffect(() => {
    if (availableYears === undefined) return; // 분할 로딩 미사용(기존 호출 호환)
    if (mode === 'year') {
      const yNum = Number(year);
      if (Number.isFinite(yNum) && availableYears.includes(String(yNum)) && !loadedYearSet.has(yNum)) {
        void ensureYears?.([yNum]);
      }
      if (envOpen && !allYearsLoaded) void ensureAllYears?.();
      return;
    }
    if (!allYearsLoaded) void ensureAllYears?.();
  }, [availableYears, mode, year, envOpen, allYearsLoaded, loadedYearSet, ensureYears, ensureAllYears]);

  const changeMode = (next: Mode) => {
    setMode(next);
  };

  // 데이터의 최신 시즌 연도(가용 연도 내림차순 상단) — 이정표 카드의 「올해 활동 선수」 판정용
  const latestDataYear = useMemo(() => {
    const ys = (availableYears || []).map(Number).filter((y) => Number.isFinite(y));
    if (ys.length > 0) return Math.max(...ys);
    let max = 0;
    for (const p of [...batters, ...pitchers]) {
      for (const s of p.seasons || []) {
        const y = Number(s.year);
        if (Number.isFinite(y) && y > max) max = y;
      }
    }
    return max;
  }, [availableYears, batters, pitchers]);

  // 통산 이정표 임박 — 통산 순위 모드에서 전체 시즌이 로드됐을 때만 계산한다(추가 요청 0 · 통산 순위와 같은 합산 기준)
  const recordMilestones = useMemo(
    () =>
      mode === 'career' && allYearsLoaded && latestDataYear > 0
        ? buildRecordsMilestones({
            batters,
            pitchers,
            family: effectiveFamily,
            type: position,
            latestYear: latestDataYear
          })
        : [],
    [mode, allYearsLoaded, latestDataYear, batters, pitchers, effectiveFamily, position]
  );

  const careerRows = useMemo(
    () => (position === 'BATTER' ? rankEntries(careerEntries, category) : []),
    [position, careerEntries, category]
  );
  const leaderRows = useMemo(
    () => (position === 'BATTER' && mode === 'leaders' ? getYearLeaders(seasonEntries, family, category) : []),
    [position, mode, seasonEntries, family, category]
  );
  const pitcherCareerRows = useMemo(
    () => (position === 'PITCHER' ? rankPitcherEntries(pitcherCareerEntries, pitcherCategory) : []),
    [position, pitcherCareerEntries, pitcherCategory]
  );
  const pitcherLeaderRows = useMemo(
    () =>
      position === 'PITCHER' && mode === 'leaders'
        ? getPitcherYearLeaders(pitcherSeasonEntries, family, pitcherCategory)
        : [],
    [position, mode, pitcherSeasonEntries, family, pitcherCategory]
  );

  return (
    <>
      <PageHero
        title="역대 기록실"
        subtitle="연도별 순위 · 역대 1위 · 통산 기록 — 이름을 누르면 선수 도감으로 이동합니다."
        subtitleMobile="연도별 순위 · 역대 1위 · 통산 기록"
        hideChildrenOnMobile
        compactOnMobile
        compactOnDesktop
      >
        <Pill tone="brand">원주시 사회인야구</Pill>
        <Pill>2008~2026</Pill>
      </PageHero>

      <main className="flex-1 max-w-[1500px] w-full mx-auto px-3 py-2.5 sm:px-4 sm:py-6 space-y-2.5 sm:space-y-4">
        {/* 기록실 서브 탭: 기록실 보드 / 명예의 전당 */}
        <div className="grid grid-cols-2 gap-1.5 bg-card p-1 sm:p-1.5 rounded-xl border border-line/70" role="tablist" aria-label="기록실 구분">
          <button
            type="button"
            role="tab"
            aria-selected={recordsTab === 'boards'}
            onClick={() => setRecordsTab('boards')}
            className={`h-11 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              recordsTab === 'boards' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
            }`}
          >
            📊 기록실 보드
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={recordsTab === 'hof'}
            onClick={() => setRecordsTab('hof')}
            className={`h-11 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              recordsTab === 'hof'
                ? 'bg-gradient-to-r from-[#F3DA96] via-[#E5B84B] to-[#C49637] text-slate-950 shadow-[0_0_14px_rgba(229,184,75,0.25)]'
                : 'text-gold-soft/80 hover:text-gold-soft'
            }`}
          >
            🏛️ 명예의 전당
          </button>
        </div>

        {recordsTab === 'hof' ? (
          <HallOfFamePanel onOpenPlayer={onOpenPlayer} basisDate={basisDate} />
        ) : (
          <>
        {/* 집계 범위·기준일 1줄 각주 — 시즌 화면은 '2026 시즌', 역대 1위는 '역대 1위', 통산 순위일 때만 '원주 리그 통산' 배너 */}
        <OfficialBasisNote
          label={mode === 'year' && year ? `${year} 시즌` : mode === 'leaders' ? '역대 1위' : '원주 리그 통산'}
          scope={
            mode === 'year' && year
              ? `정규리그 ${year} · 몰수 제외 · 포스트시즌은 가을야구 섹션 별도`
              : '정규리그 2008~2026 · 2010 제외 · 몰수 제외 · 포스트시즌은 가을야구 섹션 별도'
          }
          basisDate={basisDate}
        />
        {/* 컨트롤 · 순위 보드 (첫 화면에 바로 노출) */}
        <RecordsControls
          hasPitchers={pitchers.length > 0}
          position={position}
          setPosition={setPosition}
          mode={mode}
          changeMode={changeMode}
          years={years}
          year={year}
          setYearChoice={setYearChoice}
          family={effectiveFamily}
          setFamily={setFamily}
          familyAvailability={familyAvailability}
          category={category}
          setCategoryKey={setCategoryKey}
          pitcherCategory={pitcherCategory}
          setPitcherCatKey={setPitcherCatKey}
        />

        {/* 통산 이정표 임박 — 통산 순위(전체 시즌 로드) 에서 현재 리그·포지션 필터에 맞춰 표시 */}
        {mode === 'career' && allYearsLoaded && latestDataYear > 0 && (
          <RecordsMilestonesCard
            entries={recordMilestones}
            family={effectiveFamily}
            type={position}
            latestYear={latestDataYear}
            onOpenPlayer={onOpenPlayer}
          />
        )}

        {mode !== 'year' && !allYearsLoaded && archiveLoading ? (
          <RecordsSkeleton label="역대 시즌 기록을 불러오는 중..." />
        ) : position === 'BATTER' ? (
          <RecordsBatterBoards
            mode={mode}
            year={year}
            yearLoaded={yearLoaded}
            family={effectiveFamily}
            autoSwitchedNote={autoSwitchedNote}
            seasonEntries={seasonEntries}
            category={category}
            leaderRows={leaderRows}
            careerRows={careerRows}
            onOpenPlayer={onOpenPlayer}
          />
        ) : (
          <RecordsPitcherBoards
            mode={mode}
            year={year}
            yearLoaded={yearLoaded}
            family={effectiveFamily}
            autoSwitchedNote={autoSwitchedNote}
            pitcherSeasonEntries={pitcherSeasonEntries}
            pitcherCategory={pitcherCategory}
            pitcherLeaderRows={pitcherLeaderRows}
            pitcherCareerRows={pitcherCareerRows}
            onOpenPlayer={onOpenPlayer}
          />
        )}

        {/* 18시즌 타고투저 · 득점 환경 연대기 → 태장 1~4구장 비교(파크 팩터) — 순위 보드 아래 '환경' 접힘 묶음 */}
        <RecordsEnvTimeline
          envOpen={envOpen}
          onToggle={() => setEnvOpen((v) => !v)}
          envSeasonCount={envSeasonCount}
          allYearsLoaded={allYearsLoaded}
          availableYears={availableYears}
          envTimeline={envTimeline}
        />

        {/* 태장 1~4구장 비교 (파크 팩터) — 구장별 득점·홈런·안타·실책·콜드·장외홈런 비율 (기본 접힘 요약 스트립) */}
        <RecordsStadiumCompare />

        {/* 구단 수비 · 팀워크 타이틀 보드 (시즌 5관왕 스포트라이트 + 다관왕 명예의 전당 + 연도 매트릭스) — 기본 접힘 요약 스트립 · 펼칠 때 game_ml_insights 지연 로드 */}
        <RecordsTeamTitlesBoard
          gameMl={gameMl}
          loading={gameMlRequested && !gameMlLoaded}
          onRequestLoad={() => setGameMlRequested(true)}
        />
        {/* 포스트시즌(가을야구) — 기본 접힘 요약 스트립 */}
        <RecordsPlayoffSummary playoffSummary={playoffSummary} onOpenPlayer={onOpenPlayer} />
          </>
        )}
      </main>
    </>
  );
}
