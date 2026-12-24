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
import { MODES, type Mode } from './records/recordsMeta';
import { buildEnvTimeline } from './records/envTimeline';
import { RecordsEnvTimeline } from './records/RecordsEnvTimeline';
import { RecordsControls } from './records/RecordsControls';
import { RecordsBatterBoards } from './records/RecordsBatterBoards';
import { RecordsPitcherBoards } from './records/RecordsPitcherBoards';
import { RecordsTeamTitlesBoard } from './records/RecordsTeamTitlesBoard';
import { RecordsPlayoffSummary } from './records/RecordsPlayoffSummary';
import { HallOfFamePanel } from './HallOfFamePanel';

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
  ensureAllYears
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
}) {
  const allYearsLoaded = archiveLoaded ?? true;
  const loadedYearSet = useMemo(() => new Set((loadedYears || []).map(Number)), [loadedYears]);
  const [position, setPosition] = useState<'BATTER' | 'PITCHER'>('BATTER');
  const [mode, setMode] = useState<Mode>('year');
  const [categoryKey, setCategoryKey] = useState<RecordCategory['key']>('avg');
  const [pitcherCatKey, setPitcherCatKey] = useState<PitcherRecordCategory['key']>('eraSafe');
  const [yearChoice, setYearChoice] = useState('');
  // 역대 1위 보드와 구단 수비·타이틀 보드는 서로 다른 리그를 볼 수 있게 상태를 분리한다
  const [leaderFamily, setLeaderFamily] = useState<RecordFamily>('북원');
  const [titleFamily, setTitleFamily] = useState<RecordFamily>('북원');
  const [limit, setLimit] = useState(20);
  const [envOpen, setEnvOpen] = useState(false);
  const [recordsTab, setRecordsTab] = useState<'boards' | 'hof'>('boards');
  const [mathPriors, setMathPriors] = useState<MathPriorsData | null>(null);
  const [gameMl, setGameMl] = useState<GameMlInsightsData | null>(null);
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
    let alive = true;
    loadGameMlInsights().then((d) => {
      if (alive && d) setGameMl(d);
    });
    return () => {
      alive = false;
    };
  }, []);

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
  const careerEntries = useMemo(
    () => (position === 'BATTER' && mode === 'career' ? buildCareerEntries(batters, baselines) : []),
    [position, mode, batters, baselines]
  );
  const pitcherSeasonEntries = useMemo(
    () =>
      position === 'PITCHER' && mode !== 'career'
        ? buildPitcherSeasonEntries(pitchers, eraBasis, pitcherBaselines)
        : [],
    [position, mode, pitchers, eraBasis, pitcherBaselines]
  );
  const pitcherCareerEntries = useMemo(
    () =>
      position === 'PITCHER' && mode === 'career'
        ? buildPitcherCareerEntries(pitchers, eraBasis, pitcherBaselines)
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
    setLimit(next === 'career' ? 50 : 20);
  };

  const careerRows = useMemo(
    () => (position === 'BATTER' ? rankEntries(careerEntries, category) : []),
    [position, careerEntries, category]
  );
  const leaderRows = useMemo(
    () => (position === 'BATTER' && mode === 'leaders' ? getYearLeaders(seasonEntries, leaderFamily, category) : []),
    [position, mode, seasonEntries, leaderFamily, category]
  );
  const pitcherCareerRows = useMemo(
    () => (position === 'PITCHER' ? rankPitcherEntries(pitcherCareerEntries, pitcherCategory) : []),
    [position, pitcherCareerEntries, pitcherCategory]
  );
  const pitcherLeaderRows = useMemo(
    () =>
      position === 'PITCHER' && mode === 'leaders'
        ? getPitcherYearLeaders(pitcherSeasonEntries, leaderFamily, pitcherCategory)
        : [],
    [position, mode, pitcherSeasonEntries, leaderFamily, pitcherCategory]
  );

  return (
    <>
      <PageHero
        title="역대 기록실"
        subtitle="연도별 순위, 역대 1위, 통산 기록을 북원리그(2부)와 영서리그(3부)로 나눠 확인하세요. 행을 누르면 선수 도감으로 이동합니다. 명예의 전당에서 2008~2026 통산 레전드와 구단별 프랜차이즈 스타도 만날 수 있습니다."
      >
        <Pill tone="brand">원주시 사회인야구</Pill>
        <Pill>2008~2026</Pill>
      </PageHero>

      <main className="flex-1 max-w-[1240px] w-full mx-auto px-3 py-4 sm:px-4 sm:py-6 space-y-4">
        {/* 기록실 서브 탭: 기록실 보드 / 명예의 전당 */}
        <div className="grid grid-cols-2 gap-1.5 bg-card p-1.5 rounded-xl border border-line/70" role="tablist" aria-label="기록실 구분">
          <button
            type="button"
            role="tab"
            aria-selected={recordsTab === 'boards'}
            onClick={() => setRecordsTab('boards')}
            className={`h-10 rounded-lg text-[13px] font-black inline-flex items-center justify-center gap-1.5 transition-colors ${
              recordsTab === 'boards' ? 'bg-coral text-white shadow-sm' : 'text-ink-2 hover:text-white'
            }`}
          >
            📊 기록실 보드
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={recordsTab === 'hof'}
            onClick={() => setRecordsTab('hof')}
            className={`h-10 rounded-lg text-[13px] font-black inline-flex items-center justify-center gap-1.5 transition-colors ${
              recordsTab === 'hof'
                ? 'bg-gradient-to-r from-amber-300 to-amber-200 text-[#1a1408] shadow-sm'
                : 'text-amber-200/80 hover:text-amber-100'
            }`}
          >
            🏛️ 명예의 전당
          </button>
        </div>

        {recordsTab === 'hof' ? (
          <HallOfFamePanel onOpenPlayer={onOpenPlayer} />
        ) : (
          <>
        {/* 18시즌 타고투저 · 득점 환경 연대기 */}
        <RecordsEnvTimeline
          envOpen={envOpen}
          onToggle={() => setEnvOpen((v) => !v)}
          envSeasonCount={envSeasonCount}
          allYearsLoaded={allYearsLoaded}
          availableYears={availableYears}
          envTimeline={envTimeline}
        />

        <p className="text-[11px] text-ink-3 leading-relaxed px-1">
          ※ 역대 기록실의 리그 보드는 협회 공식 리그 구분(북원 2부·영서 3부)을 따릅니다. 2011시즌에만 별도 운영된 '토요리그'는 북원·영서 어느 부에도 속하지 않아 순위 보드에서 제외되고, 통산 기록에는 포함됩니다.
        </p>

        {/* 컨트롤 */}
        <RecordsControls
          hasPitchers={pitchers.length > 0}
          position={position}
          setPosition={setPosition}
          mode={mode}
          changeMode={changeMode}
          years={years}
          year={year}
          setYearChoice={setYearChoice}
          leaderFamily={leaderFamily}
          setLeaderFamily={setLeaderFamily}
          category={category}
          setCategoryKey={setCategoryKey}
          pitcherCategory={pitcherCategory}
          setPitcherCatKey={setPitcherCatKey}
          setLimit={setLimit}
        />

        {mode !== 'year' && !allYearsLoaded && archiveLoading ? (
          <section className="bg-card rounded-xl py-12 px-4 text-center">
            <p className="text-sm font-bold text-white">역대 시즌 기록을 불러오는 중...</p>
            <p className="mt-1.5 text-xs text-ink-2">2008~2026 전체 시즌 데이터를 준비하고 있습니다.</p>
          </section>
        ) : position === 'BATTER' ? (
          <RecordsBatterBoards
            mode={mode}
            year={year}
            yearLoaded={yearLoaded}
            seasonEntries={seasonEntries}
            category={category}
            limit={limit}
            setLimit={setLimit}
            leaderFamily={leaderFamily}
            leaderRows={leaderRows}
            careerRows={careerRows}
            onOpenPlayer={onOpenPlayer}
          />
        ) : (
          <RecordsPitcherBoards
            mode={mode}
            year={year}
            yearLoaded={yearLoaded}
            pitcherSeasonEntries={pitcherSeasonEntries}
            pitcherCategory={pitcherCategory}
            limit={limit}
            setLimit={setLimit}
            leaderFamily={leaderFamily}
            pitcherLeaderRows={pitcherLeaderRows}
            pitcherCareerRows={pitcherCareerRows}
            onOpenPlayer={onOpenPlayer}
          />
        )}

        {/* 구단 수비 · 팀워크 타이틀 보드 (시즌 5관왕 스포트라이트 + 다관왕 명예의 전당 + 연도 매트릭스) */}
        <RecordsTeamTitlesBoard gameMl={gameMl} />
        <RecordsPlayoffSummary playoffSummary={playoffSummary} onOpenPlayer={onOpenPlayer} />
          </>
        )}
      </main>
    </>
  );
}
