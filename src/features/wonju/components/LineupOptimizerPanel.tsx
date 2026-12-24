import { useEffect, useMemo, useRef, useState } from 'react';
import {
  loadGameMlInsights,
  loadMathForecasts,
  loadMathGraph,
  loadMathPriors,
  loadPlayersMeta,
  loadSprayForPlayers,
  loadStadiums,
  resolveStratumKey,
  type GameMlInsightsData,
  type LineupDefenseData,
  type MathForecastsData,
  type MathGraphData,
  type MathPriorsData,
  type PlayerBoxMeta,
  type SprayBucket,
  type StadiumSummary,
} from '../math/mathData';
import { getLineupDefense } from '../dataClient';
import { formatInnings, matchesLeagueFilter, type BatterBaselines } from '../domain';
import type { GeneratedShareCard } from '../shareCard';
import {
  FieldLineupBoard,
  autoAssignBattingPositions,
  type FieldPosCode,
} from './FieldLineupBoard';
import {
  buildLineupShareText,
  downloadLineupBoardPng,
  type LineupBoardExportPayload,
} from '../lineupBoardExport';
import {
  autoAssignDefense,
  buildDefenseContext,
  type DefenseAssignmentResult,
} from '../lineupDefense';
import { MethodologyDetails } from './Shared';
import { ShareCardPreviewModal } from './ShareCardPreviewModal';
import {
  ACTIVE_STADIUMS,
  lineupStorageKey,
  writeSavedLineup,
  removeSavedLineup,
  type LineupResult,
} from './lineup/lineupTypes';
import { buildWeightedRoster, buildPitcherRoster } from './lineup/lineupRoster';
import { buildOpponentScouting } from './lineup/lineupScouting';
import { useLineupAutoReset } from './lineup/useLineupAutoReset';
import { useLineupActions } from './lineup/useLineupActions';
import { LineupTabHeader } from './lineup/LineupTabHeader';
import { LineupOrderHeader } from './lineup/LineupOrderHeader';
import { LineupShareGuide } from './lineup/LineupShareGuide';
import { LineupAttendeeList } from './lineup/LineupAttendeeList';
import { LineupOrderTable } from './lineup/LineupOrderTable';
import { LineupGainCurve } from './lineup/LineupGainCurve';
import { TeamPowerCompareSection } from './lineup/TeamPowerCompareSection';
import { OpponentScoutingSection } from './lineup/OpponentScoutingSection';
import { WinExpectancySection } from './lineup/WinExpectancySection';

export function LineupOptimizerPanel({
  summary,
  teamBoard,
  allTeamBoard,
  batters = [],
  pitchers = [],
  batterBaselines,
  activeYear,
  leagueFilter = '전체 리그',
  eraBasis,
  onOpenPlayer,
}: {
  summary: any;
  teamBoard: any[];
  allTeamBoard?: any[];
  batters?: any[];
  pitchers?: any[];
  batterBaselines?: BatterBaselines;
  activeYear: string;
  leagueFilter?: string;
  eraBasis: number;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}) {


  const [priors, setPriors] = useState<MathPriorsData | null>(null);
  const [graph, setGraph] = useState<MathGraphData | null>(null);
  const [forecasts, setForecasts] = useState<MathForecastsData | null>(null);
  const [gameMl, setGameMl] = useState<GameMlInsightsData | null>(null);
  const [stadiums, setStadiums] = useState<Record<string, StadiumSummary> | null>(null);
  const [sprayAll, setSprayAll] = useState<Record<string, Record<string, SprayBucket>> | null>(null);
  const [playersMetaMap, setPlayersMetaMap] = useState<Record<string, PlayerBoxMeta> | null>(null);
  const [selectedStadium, setSelectedStadium] = useState<string>('태장1구장');
  const [selectedTimeBucket, setSelectedTimeBucket] = useState<'아침' | '낮' | '오후'>('낮');
  const [weInning, setWeInning] = useState<number>(5);
  const [weIsBottom, setWeIsBottom] = useState<boolean>(true);
  const [weDiff, setWeDiff] = useState<number>(0);
  const [slotCount, setSlotCount] = useState<9 | 10>(9);
  const [statWindow, setStatWindow] = useState<'2yr' | '1yr'>('2yr');
  const [lineupIds, setLineupIds] = useState<string[]>([]);
  const [fieldPositions, setFieldPositions] = useState<Record<string, FieldPosCode>>({});
  const [starterPitcherId, setStarterPitcherId] = useState<string>('');
  const [reliefPitcherId, setReliefPitcherId] = useState<string>('');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [absentIds, setAbsentIds] = useState<string[]>([]);
  const [swapSlotIdx, setSwapSlotIdx] = useState<number | null>(null);
  const [shareStatus, setShareStatus] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [copyFallback, setCopyFallback] = useState<string | null>(null);
  const [resetNonce, setResetNonce] = useState(0);
  const [lineupCtx, setLineupCtx] = useState('');
  const skipSaveSigRef = useRef<string | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<LineupResult | null>(null);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [oppLeague, setOppLeague] = useState<string>(leagueFilter);
  const [opponentTeam, setOpponentTeam] = useState('');
  const [previewCard, setPreviewCard] = useState<GeneratedShareCard | null>(null);
  const [extrasRequested, setExtrasRequested] = useState(false);
  const [extrasLoading, setExtrasLoading] = useState(false);
  const [sprayRequested, setSprayRequested] = useState(false);
  const [sprayLoading, setSprayLoading] = useState(false);
  const [panelTab, setPanelTab] = useState<'lineup' | 'briefing'>('lineup');
  // 박스스코어 선발 라인업·추정 실책 요약 (경량, 진입 시 1회 로드)
  const [lineupDefense, setLineupDefense] = useState<LineupDefenseData | null>(null);
  const [defenseLoaded, setDefenseLoaded] = useState(false);
  const [assignSummary, setAssignSummary] = useState<DefenseAssignmentResult | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerReqIdRef = useRef(0);
  const sprayAttemptedRef = useRef<Set<string>>(new Set());

  // Entry mount: load only lightweight priors (24KB), stadiums (9KB), lineup defense (~110KB)
  useEffect(() => {
    let alive = true;
    loadMathPriors().then((d) => alive && d && setPriors(d));
    loadStadiums().then((d) => {
      if (!alive || !d) return;
      setStadiums(d);
      const firstActive = ACTIVE_STADIUMS.find((name) => Boolean(d[name]));
      if (firstActive) setSelectedStadium(firstActive);
    });
    getLineupDefense().then((d) => {
      if (!alive) return;
      setLineupDefense(d);
      setDefenseLoaded(true);
    });
    return () => {
      alive = false;
      workerRef.current?.terminate();
    };
  }, []);

  // Lazy-load ML insights (3.1MB), players_meta (1.9MB), forecasts (354KB), graph (52KB) on demand
  useEffect(() => {
    if (!extrasRequested) return;
    let alive = true;
    setExtrasLoading(true);
    Promise.all([
      loadMathGraph().then((d) => alive && d && setGraph(d)),
      loadMathForecasts().then((d) => alive && d && setForecasts(d)),
      loadGameMlInsights().then((d) => alive && d && setGameMl(d)),
      loadPlayersMeta().then((d) => alive && d && setPlayersMetaMap(d)),
    ]).finally(() => {
      if (alive) setExtrasLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [extrasRequested]);

  // 경기 브리핑·스카우팅 하위 탭을 열면 상세 분석 데이터를 자동으로 불러온다
  useEffect(() => {
    if (panelTab === 'briefing' && !extrasRequested) setExtrasRequested(true);
  }, [panelTab, extrasRequested]);

  // Lazy-load spray shards: 전체 8.5MB 대신 상대 상위 타자(2명)의 ID 샤드만 받는다
  // (opponentScouting 계산 뒤에 선언된 효과에서 요청)
  useEffect(() => {
    if (leagueFilter !== '전체 리그') {
      setOppLeague(leagueFilter);
    } else if (summary?.league?.includes('북원')) {
      setOppLeague('북원리그');
    } else if (summary?.league?.includes('영서')) {
      setOppLeague('영서리그');
    } else {
      setOppLeague('전체 리그');
    }
  }, [leagueFilter, summary?.league, summary?.team]);

  const playerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of batters) map.set(p.id, p.name);
    for (const p of pitchers) if (!map.has(p.id)) map.set(p.id, p.name);
    return map;
  }, [batters, pitchers]);


  // Build either single-season or time-decay 2-season weighted roster (curr x1.0 + prev x0.6)
  const roster = useMemo(
    () => buildWeightedRoster({ summary, batters, activeYear, statWindow, leagueFilter, batterBaselines }),
    [activeYear, batterBaselines, batters, leagueFilter, statWindow, summary?.batterRoster, summary?.team],
  );


  const rosterMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const r of roster) m.set(r.player.id, r);
    return m;
  }, [roster]);

  // 팀·시즌 가중 추정 실책/수비 컨텍스트 (박스스코어 선발 데이터가 없으면 null → 기존 배정 폴백)
  const defenseCtx = useMemo(
    () => buildDefenseContext(lineupDefense, summary?.team, activeYear, statWindow),
    [lineupDefense, summary?.team, activeYear, statWindow],
  );
  const nameOfDefensePlayer = (id: string) => playerNameMap.get(id) || rosterMap.get(id)?.player?.name || id;

  const computeDefensePositions = (
    ids: string[],
    spId: string | null,
    prevPos?: Record<string, FieldPosCode>,
  ): Record<string, FieldPosCode> => {
    if (ids.length === 0) return {};
    if (defenseCtx) {
      return autoAssignDefense(
        ids,
        slotCount,
        spId,
        defenseCtx,
        playersMetaMap,
        prevPos || {},
        nameOfDefensePlayer,
      ).positions;
    }
    return autoAssignBattingPositions(ids, playersMetaMap, slotCount, spId);
  };

  // Reset lineup when team/year/slotCount changes; restore saved manager lineup if any; preserve custom selections when toggling 1yr<->2yr

  // 감독님이 수정한 오더지(결석·타순·수비)를 팀·연도별로 자동 저장 (localStorage, 예외 안전)
  const lineupCtxBase = `${summary?.team || ''}::${activeYear}`;
  useEffect(() => {
    if (!lineupCtx || lineupCtx !== lineupCtxBase) return;
    if (lineupIds.length === 0) return;
    const sig = JSON.stringify({
      c: lineupCtx,
      s: slotCount,
      ids: lineupIds,
      pos: fieldPositions,
      absent: absentIds,
      sp: starterPitcherId,
      rp: reliefPitcherId,
    });
    if (skipSaveSigRef.current === sig) return;
    skipSaveSigRef.current = null;
    writeSavedLineup(lineupStorageKey(summary?.team || '', activeYear, slotCount), {
      lineupIds,
      fieldPositions,
      absentIds,
      slotCount,
      starterPitcherId,
      reliefPitcherId,
    });
  }, [
    lineupIds,
    fieldPositions,
    absentIds,
    starterPitcherId,
    reliefPitcherId,
    lineupCtx,
    lineupCtxBase,
    summary?.team,
    activeYear,
    slotCount,
  ]);


  const pitcherRoster = useMemo(
    () => buildPitcherRoster({ summary, pitchers, roster, activeYear, eraBasis, leagueFilter }),
    [activeYear, eraBasis, leagueFilter, pitchers, roster, summary?.pitcherRoster, summary?.team],
  );


  useEffect(() => {
    if (pitcherRoster.length === 0) return;
    if (!starterPitcherId || !pitcherRoster.some((p: any) => p.player.id === starterPitcherId)) {
      setStarterPitcherId(pitcherRoster[0].player.id);
    }
    if (!reliefPitcherId || !pitcherRoster.some((p: any) => p.player.id === reliefPitcherId)) {
      setReliefPitcherId(pitcherRoster[1]?.player.id || '');
    }
  }, [pitcherRoster, reliefPitcherId, starterPitcherId]);

  const boardPool = allTeamBoard && allTeamBoard.length > 0 ? allTeamBoard : teamBoard;
  const oppCandidates = useMemo(
    () =>
      boardPool.filter(
        (t) =>
          t.team !== summary?.team &&
          (oppLeague === '전체 리그' || matchesLeagueFilter({ league: t.league, leagueGroupCode: t.leagueGroupCode }, oppLeague)),
      ),
    [boardPool, oppLeague, summary?.team],
  );

  useEffect(() => {
    if (!opponentTeam || !oppCandidates.some((t) => t.team === opponentTeam)) {
      setOpponentTeam(oppCandidates[0]?.team || '');
    }
  }, [oppCandidates, opponentTeam]);

  const lineupRows = useMemo(
    () => lineupIds.map((id) => rosterMap.get(id)).filter(Boolean),
    [lineupIds, rosterMap],
  );

  const stratumKey = useMemo(
    () =>
      resolveStratumKey(priors, {
        year: activeYear === 'ALL' ? priors?.meta.latestYear : activeYear,
        league: summary?.league,
        leagueGroupCode: summary?.leagueGroupCode,
      }),
    [activeYear, priors, summary?.league, summary?.leagueGroupCode],
  );

  const markovInfo = priors?.markov?.[stratumKey];
  const dirAlpha = priors?.batterPriors?.[stratumKey]?.dirAlpha;


  useLineupAutoReset({
    summary,
    activeYear,
    slotCount,
    defenseLoaded,
    resetNonce,
    roster,
    rosterMap,
    lineupDefense,
    playersMetaMap,
    lineupIds,
    starterPitcherId,
    computeDefensePositions,
    skipSaveSigRef,
    setLineupIds,
    setFieldPositions,
    setStarterPitcherId,
    setReliefPitcherId,
    setAbsentIds,
    setLineupCtx,
    setResult,
    setAssignSummary,
    setSwapSlotIdx
  });


  const {
    moveSlot,
    replaceSlot,
    assignFieldBatter,
    assignPitcher,
    swapFieldPositions,
    handleSlotTap,
    toggleAbsent,
    autoAssignAll,
    runOptimizer,
    applyBestOrder
  } = useLineupActions({
    slotCount,
    lineupIds,
    fieldPositions,
    starterPitcherId,
    reliefPitcherId,
    swapSlotIdx,
    absentIds,
    result,
    roster,
    rosterMap,
    pitcherRoster,
    lineupRows,
    markovInfo,
    dirAlpha,
    forecasts,
    defenseCtx,
    playersMetaMap,
    nameOfDefensePlayer,
    computeDefensePositions,
    workerRef,
    workerReqIdRef,
    setLineupIds,
    setFieldPositions,
    setStarterPitcherId,
    setReliefPitcherId,
    setSwapSlotIdx,
    setAbsentIds,
    setResult,
    setAssignSummary,
    setRunning,
    setWorkerError
  });

  // Team continuity & diversified oneClubTop (1 representative per club, current team prioritized)
  const teamContinuity = useMemo(() => {
    if (!graph || !summary?.team) return null;
    const entry = Object.values(graph.continuity).find((c) => c.team === summary.team);
    return entry || null;
  }, [graph, summary?.team]);

  const diversifiedOneClub = useMemo(() => {
    if (!graph?.oneClubTop) return [];
    const byClub = new Map<string, typeof graph.oneClubTop[number]>();
    for (const oc of graph.oneClubTop) {
      const clubKey = oc.club || oc.team || oc.id;
      if (!byClub.has(clubKey)) byClub.set(clubKey, oc);
    }
    const list = [...byClub.values()];
    if (summary?.team) {
      list.sort((a, b) => {
        const aCur = a.team === summary.team ? 0 : 1;
        const bCur = b.team === summary.team ? 0 : 1;
        return aCur - bCur || b.seasons - a.seasons;
      });
    }
    return list.slice(0, 6);
  }, [graph?.oneClubTop, summary?.team]);

  const myBoardRow = useMemo(() => boardPool.find((t) => t.team === summary?.team) || null, [boardPool, summary?.team]);
  const oppBoardRow = useMemo(() => oppCandidates.find((t) => t.team === opponentTeam) || null, [oppCandidates, opponentTeam]);


  const opponentScouting = useMemo(
    () =>
      buildOpponentScouting({ oppBoardRow, batters, pitchers, activeYear, batterBaselines, eraBasis, gameMl, sprayAll }),
    [activeYear, batterBaselines, batters, eraBasis, gameMl, oppBoardRow, pitchers, sprayAll],
  );


  useEffect(() => {
    if (!sprayRequested || !opponentScouting) return;
    const ids = opponentScouting.topBat.map((item) => item.player.id);
    const missing = ids.filter((id) => !sprayAll?.[id] && !sprayAttemptedRef.current.has(id));
    if (missing.length === 0) return;
    missing.forEach((id) => sprayAttemptedRef.current.add(id));
    let alive = true;
    setSprayLoading(true);
    loadSprayForPlayers(missing)
      .then((d) => {
        if (!alive) return;
        // 실패했더라도 버튼이 반복해서 뜨지 않도록 빈 객체로 마감한다
        setSprayAll((prev) => ({ ...(prev || {}), ...(d || {}) }));
      })
      .finally(() => {
        if (alive) setSprayLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [opponentScouting, sprayAll, sprayRequested]);

  // SVG convergence curve helper
  const history = result?.history || [];
  const histMin = history.length ? Math.min(...history) - 0.02 : 0;
  const histMax = history.length ? Math.max(...history) + 0.02 : 1;

  const starterPitcherObj = pitcherRoster.find((p: any) => p.player.id === starterPitcherId) || null;
  const reliefPitcherObj = pitcherRoster.find((p: any) => p.player.id === reliefPitcherId) || null;

  const formatPitCardInfo = (p: any) =>
    p.stats?.outs > 0
      ? `${formatInnings(p.stats.outs)}이닝 · ERA ${p.stats.eraSafe != null ? p.stats.eraSafe.toFixed(2) : '—'}`
      : p.batterOps != null
        ? `야수 등판 · OPS ${Number(p.batterOps).toFixed(3)}`
        : '등판 기록 없음';

  /** 공유용 PNG·텍스트 페이로드 (현재 그라운드 수비 배치 + 타순 기준) */
  const buildExportPayload = (): LineupBoardExportPayload | null => {
    if (lineupRows.length === 0) return null;
    const rows = lineupRows.map((r: any, idx: number) => ({
      order: idx + 1,
      name: r.player.name,
      code: (fieldPositions[r.player.id] || 'DH') as FieldPosCode,
    }));
    const positions: Partial<Record<FieldPosCode, string>> = {};
    for (const [pid, code] of Object.entries(fieldPositions)) {
      const nm = rosterMap.get(pid)?.player?.name || playerNameMap.get(pid) || '';
      if (nm && !positions[code as FieldPosCode]) positions[code as FieldPosCode] = nm;
    }
    return {
      team: summary?.team || '팀',
      yearLabel: activeYear === 'ALL' ? '역대 통산' : activeYear,
      leagueLabel: summary?.league || '',
      rows,
      positions,
      starterName: starterPitcherObj?.player?.name || positions.P || null,
      reliefName: reliefPitcherObj?.player?.name || null,
    };
  };

  const handleResetLineup = () => {
    removeSavedLineup(lineupStorageKey(summary?.team || '', activeYear, slotCount));
    setResetNonce((n) => n + 1);
    setCopyFallback(null);
    setShareStatus({ kind: 'info', text: '원래 주전 라인업으로 초기화했습니다.' });
  };

  const handleDownloadPng = async () => {
    const payload = buildExportPayload();
    if (!payload) return;
    try {
      const res = await downloadLineupBoardPng(payload);
      setShareStatus(
        res
          ? { kind: 'ok', text: `오더지 PNG를 저장했습니다 (${res.filename})` }
          : { kind: 'error', text: 'PNG를 저장하지 못했습니다. 다시 시도해 주세요.' },
      );
    } catch {
      setShareStatus({ kind: 'error', text: 'PNG 저장 중 오류가 발생했습니다.' });
    }
  };

  const handleCopyText = async () => {
    const payload = buildExportPayload();
    if (!payload) return;
    const text = buildLineupShareText(payload);
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopyFallback(null);
      setShareStatus({ kind: 'ok', text: '카톡 공유용 텍스트를 클립보드에 복사했습니다.' });
    } else {
      setCopyFallback(text);
      setShareStatus({ kind: 'info', text: '클립보드 복사가 차단되어 아래 미리보기에서 직접 복사할 수 있어요.' });
    }
  };


  return (
    <div className="space-y-5">
      <LineupTabHeader panelTab={panelTab} setPanelTab={setPanelTab} />

      {panelTab === 'lineup' && (
      /* 1. 7이닝 타순 최적화기 */
      <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-4">
        <LineupOrderHeader
          summary={summary}
          activeYear={activeYear}
          statWindow={statWindow}
          setStatWindow={setStatWindow}
          slotCount={slotCount}
          setSlotCount={setSlotCount}
          runOptimizer={runOptimizer}
          running={running}
          lineupRows={lineupRows}
          result={result}
          starterPitcherObj={starterPitcherObj}
          reliefPitcherObj={reliefPitcherObj}
          formatPitCardInfo={formatPitCardInfo}
          fieldPositions={fieldPositions}
          onPreviewCard={setPreviewCard}
          defenseCtx={defenseCtx}
          lineupDefense={lineupDefense}
        />

        <LineupShareGuide
          lineupRows={lineupRows}
          handleResetLineup={handleResetLineup}
          handleDownloadPng={handleDownloadPng}
          handleCopyText={handleCopyText}
          shareStatus={shareStatus}
          copyFallback={copyFallback}
          workerError={workerError}
        />

        {/* 인터랙티브 야구 그라운드 오더지 + 포지션별/투수 즉시 배치 */}
        <FieldLineupBoard
          roster={roster}
          pitcherRoster={pitcherRoster}
          lineupIds={lineupIds}
          lineupRows={lineupRows}
          slotCount={slotCount}
          fieldPositions={fieldPositions}
          starterPitcherId={starterPitcherId}
          reliefPitcherId={reliefPitcherId}
          playersMetaMap={playersMetaMap}
          activeYear={activeYear}
          statWindow={statWindow}
          eraBasis={eraBasis}
          errorAnalytics={gameMl?.errorAnalytics}
          activeStadiumName={selectedStadium}
          stadiumErrorPerGame={stadiums?.[selectedStadium]?.e_per_game ?? null}
          onAssignFieldBatter={assignFieldBatter}
          onAssignPitcher={assignPitcher}
          onSwapFieldPositions={swapFieldPositions}
          onAutoAssignAll={autoAssignAll}
          onOpenPlayer={onOpenPlayer}
          defenseCtx={defenseCtx}
          assignSummary={assignSummary}
          absentIds={absentIds}
        />

        <LineupAttendeeList
          roster={roster}
          absentIds={absentIds}
          lineupIds={lineupIds}
          onOpenPlayer={onOpenPlayer}
          toggleAbsent={toggleAbsent}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <LineupOrderTable
            pitcherRoster={pitcherRoster}
            starterPitcherId={starterPitcherId}
            reliefPitcherId={reliefPitcherId}
            assignPitcher={assignPitcher}
            lineupRows={lineupRows}
            fieldPositions={fieldPositions}
            dragIdx={dragIdx}
            setDragIdx={setDragIdx}
            swapSlotIdx={swapSlotIdx}
            moveSlot={moveSlot}
            handleSlotTap={handleSlotTap}
            replaceSlot={replaceSlot}
            roster={roster}
            activeYear={activeYear}
            statWindow={statWindow}
          />
          <LineupGainCurve
            result={result}
            applyBestOrder={applyBestOrder}
            history={history}
            histMin={histMin}
            histMax={histMax}
            lineupRows={lineupRows}
            onOpenPlayer={onOpenPlayer}
            markovInfo={markovInfo}
          />
        </div>

        <MethodologyDetails>
          <p>
            • 타순 탐색: 여러 출발 타순에서 2-opt(두 자리 맞바꾸기) 지역 탐색을 반복하는
            Multi-start 2-opt로 기대 득점이 가장 높은 순서를 찾습니다. 수렴 곡선은 탐색 단계별 기대 득점 변화입니다.
          </p>
          <p>
            • 기대 득점: 타순 × 주자·아웃 상태(24상태)의 7이닝 마르코프 체인으로 계산하며,
            원주 리그 7이닝 실측 wOBA(안타 종류·볼넷의 득점 가치) 가중치·실책출루·도루/폭투 진루를 반영합니다.
          </p>
          <p>
            • 실책 최소화 수비 배정(EDRS): 같은 경기 상대 타자 ROE(실책출루) 이벤트의 수비 포지션을 그 경기 선발 수비수에게 귀속해
            선수×포지션별 추정 실책을 계산하고, 인플레이 타구의 수비 포지션을 타구 기회(chances)로 집계합니다.
            ① 포지션별 Gamma-Poisson 경험베이즈: 사전 λ ~ Gamma(shape=K_pos·μ_pos, rate=K_pos), 사후평균 λ̂ = (실책 + K_pos·μ_pos) ÷ (선발 경기 + K_pos).
            K_pos는 2024~2026 pooled marginal MLE를 [10, 80]으로 안정화한 포지션별 값이고, μ_pos는 리그 평균 추정 실책/선발경기입니다(고정 K=3 폐기).
            ② 목적함수는 기대실점(EDRS) 단일 통화입니다: EDRS = −R_per_E × (λ̂ − μ_pos) × 노출량.
            노출량은 경기 수 대신 타구 기회 기반 경기-등가(ch ÷ 리그 평균 기회·선발경기), R_per_E(실책 1개당 실점, 3년 pooled OLS ≈ 1.61)는 원주 리그 실측값입니다.
            여기에 약한 경험 안정화 항(해당 포지션 선발 경험, 0.8×min(1, g/8))을 더합니다.
            {'③ 수비 난이도(부담)는 3시즌 pooled 실책/기회 실측 순서(3B > 1B ≈ SS > 2B > C ≈ P > RF > LF > CF)로 교정했고,'}
            {'실책 위험 힌트 ⚠는 사후확률 P(λ > μ_pos) ≥ 80% 및 Poisson 단측 p < 0.10을 모두 만족할 때만 표시합니다(높음: P ≥ 90% 또는 p < 0.05).'}
          </p>
          <p>
            • 기본 라인업(ds): game_date 기반 반감기 H=120일 지수감쇠(한 시즌 약 6~7개월 기준, 혹서기 공백 왜곡 방지)로
            최근성 가중 선발률 P(start)를 계산해 상위 10명(멀티포지션 유틸리티 포함)을 선발한 뒤, 위 EDRS+경험 목적함수로
            비트마스크 DP 최적 포지션 배정을 합니다. 9인 타순은 10인 중 P·DH 배정 2명 중 최근성 가중 선발률이 낮은 1명만 제외해
            8수비+투수 또는 8수비+지명의 유효한 9인을 유지합니다.
          </p>
          <p>
            • 한계: 실책 포지션은 기록상 수비 위치(zone) 기준 추정이며, 대수비 교체 이닝에 발생한 실책도 그 경기 선발 수비수에게 귀속될 수 있습니다.
            박스스코어 선발·실책 요약은 2024~2026 시즌만 제공되며(그 이전 시즌은 통산 players_meta 기반 자동 배정으로 폴백), 초기 라인업·실책율은
            선택한 기간(1시즌 또는 최근 2시즌 가중)의 선발 기준 추정치입니다.
          </p>
        </MethodologyDetails>
      </section>
      )}

      {panelTab === 'briefing' && (
        <>
      {extrasLoading && (
        <div className="bg-card/70 border border-brand/30 rounded-xl px-4 py-2 text-xs text-brand-soft">
          경기 브리핑·스카우팅 데이터(상대 전력·구장 팩터·승리확률)를 불러오는 중입니다...
        </div>
      )}

        <TeamPowerCompareSection
          oppLeague={oppLeague}
          setOppLeague={setOppLeague}
          opponentTeam={opponentTeam}
          setOpponentTeam={setOpponentTeam}
          onRequestExtras={() => setExtrasRequested(true)}
          oppCandidates={oppCandidates}
          myBoardRow={myBoardRow}
          oppBoardRow={oppBoardRow}
          activeYear={activeYear}
          batters={batters}
          pitchers={pitchers}
          batterBaselines={batterBaselines}
          eraBasis={eraBasis}
          gameMl={gameMl}
          stadiums={stadiums}
          selectedStadium={selectedStadium}
          selectedTimeBucket={selectedTimeBucket}
          summary={summary}
          teamContinuity={teamContinuity}
          diversifiedOneClub={diversifiedOneClub}
          playerNameMap={playerNameMap}
          onOpenPlayer={onOpenPlayer}
          onPreviewCard={setPreviewCard}
        />

        <OpponentScoutingSection
          oppBoardRow={oppBoardRow}
          opponentScouting={opponentScouting}
          sprayAll={sprayAll}
          sprayLoading={sprayLoading}
          onRequestSpray={() => setSprayRequested(true)}
          onOpenPlayer={onOpenPlayer}
          stadiums={stadiums}
          selectedStadium={selectedStadium}
          setSelectedStadium={setSelectedStadium}
          selectedTimeBucket={selectedTimeBucket}
          setSelectedTimeBucket={setSelectedTimeBucket}
          gameMl={gameMl}
        />

        <WinExpectancySection
          gameMl={gameMl}
          weInning={weInning}
          setWeInning={setWeInning}
          weIsBottom={weIsBottom}
          setWeIsBottom={setWeIsBottom}
          weDiff={weDiff}
          setWeDiff={setWeDiff}
        />

        <MethodologyDetails>
          <p>
            • 팀 전력: Elo 레이팅과 SRS(상대 전력 보정 득실점)로 팀 파워를 평가하며, 2008~2026 경기 기준 적중률은 {gameMl?.eloValidation?.accuracy ?? 74.3}%입니다.
          </p>
          <p>
            • 구단 로스터 연속성(왕조 지수): 직전 시즌과 현 시즌 로스터의 Jaccard 유사도(교집합/합집합)로 계산합니다.
          </p>
          <p>
            • 승리 확률 모델: 7이닝 상태(이닝·초말·점수차 등)를 HistGB 그래디언트 부스팅으로 학습했습니다.
            테스트 {gameMl?.winExpectancy?.validation?.testStates?.toLocaleString?.() ?? '—'}구간(2025~2026)에서
            LogLoss {gameMl?.winExpectancy?.validation?.logLoss?.toFixed?.(3) ?? '—'}(낮을수록 정확, 로지스틱 기준선 {' '}
            {gameMl?.winExpectancy?.validation?.lrLogLoss?.toFixed?.(3) ?? '—'} 대비 개선)을 기록했습니다.
          </p>
        </MethodologyDetails>
        </>
      )}
      <ShareCardPreviewModal card={previewCard} onClose={() => setPreviewCard(null)} />
    </div>
  );
}