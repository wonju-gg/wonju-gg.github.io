import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Camera,
  ChevronsUpDown,
  Copy,
  Download,
  GripVertical,
  MapPin,
  Play,
  RotateCcw,
  Shield,
  ShieldAlert,
  Sparkles,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import {
  buildBatterOutcomeProbs,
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
import {
  computeBatterComposite,
  computeBatterStats,
  computeBatterTier,
  computePitcherStats,
  formatInnings,
  formatRate,
  matchesLeagueFilter,
  type BatterBaselines,
} from '../domain';
import type { GeneratedShareCard } from '../shareCard';
import {
  BATTING_POS_CODES,
  FIELD_POS_META,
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
  buildDefaultStarters,
  buildDefenseContext,
  type DefenseAssignmentResult,
} from '../lineupDefense';
import { MethodologyDetails, TierBadge } from './Shared';
import { ShareCardPreviewModal } from './ShareCardPreviewModal';

interface LineupResult {
  baselineRuns: number;
  bestRuns: number;
  gainRuns: number;
  bestOrder: number[];
  history: number[];
}

const TIER_RANK: Record<string, number> = {
  'S+': 8,
  S: 7,
  'A+': 6,
  A: 5,
  'B+': 4,
  B: 3,
  C: 2,
  UNRANKED: 1,
};

function scaleBatterRec(r: any, w: number) {
  return {
    ...r,
    g: (r.g || 0) * w,
    pa: (r.pa || 0) * w,
    ab: (r.ab || 0) * w,
    h: (r.h || 0) * w,
    d2: (r.d2 || 0) * w,
    d3: (r.d3 || 0) * w,
    hr: (r.hr || 0) * w,
    rbi: (r.rbi || 0) * w,
    r: (r.r || 0) * w,
    bb: (r.bb || 0) * w,
    hbp: (r.hbp || 0) * w,
    so: (r.so || 0) * w,
    sb: (r.sb || 0) * w,
    cs: (r.cs || 0) * w,
    sf: (r.sf || 0) * w,
    ibb: (r.ibb || 0) * w,
  };
}

const LINEUP_STORAGE_PREFIX = 'wonju-lineup-v1';

type SavedLineup = {
  lineupIds: string[];
  fieldPositions: Record<string, FieldPosCode>;
  absentIds: string[];
  slotCount: number;
  starterPitcherId?: string;
  reliefPitcherId?: string;
  savedAt?: number;
};

/** 팀·연도·타순 인원별 자동 저장 키 (예외 안전) */
function lineupStorageKey(team: string, year: string, slotCount: number) {
  return `${LINEUP_STORAGE_PREFIX}::${team}::${year}::${slotCount}`;
}

function readSavedLineup(key: string): SavedLineup | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.lineupIds)) return null;
    return parsed as SavedLineup;
  } catch {
    return null;
  }
}

function writeSavedLineup(key: string, value: SavedLineup) {
  try {
    window.localStorage.setItem(key, JSON.stringify({ ...value, savedAt: Date.now() }));
  } catch {
    // 저장소 용량/차단 환경에서도 앱 동작에는 영향이 없도록 무시
  }
}

function removeSavedLineup(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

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
const ACTIVE_STADIUMS = ['태장1구장', '태장2구장', '태장3구장'] as const;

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
  const prevResetRef = useRef(0);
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
  const roster = useMemo(() => {
    const baseRoster = (summary?.batterRoster || []).map((r: any) => ({
      ...r,
      currPa: r.stats.pa || 0,
      prevPa: 0,
      rawPa: r.stats.pa || 0,
      rawSb: r.stats.sb || 0,
      isPrevOnly: false,
    }));

    if (activeYear === 'ALL' || statWindow === '1yr' || !summary?.team || batters.length === 0) {
      return baseRoster;
    }

    const prevYear = String(Number(activeYear) - 1);
    const rows: any[] = [];
    for (const player of batters) {
      const currRecs = player.seasons.filter(
        (s: any) => s.team === summary.team && String(s.year) === activeYear && matchesLeagueFilter(s, leagueFilter),
      );
      const prevRecs = player.seasons.filter(
        (s: any) => s.team === summary.team && String(s.year) === prevYear && matchesLeagueFilter(s, leagueFilter),
      );
      if (currRecs.length === 0 && prevRecs.length === 0) continue;

      const weightedRecs = [
        ...currRecs.map((r: any) => scaleBatterRec(r, 1.0)),
        ...prevRecs.map((r: any) => scaleBatterRec(r, 0.6)),
      ];
      const stats = computeBatterStats(weightedRecs, batterBaselines);
      const tier = computeBatterTier(stats, false);
      const comp = computeBatterComposite(stats, false);
      const currPa = currRecs.reduce((s: number, r: any) => s + (r.pa || 0), 0);
      const prevPa = prevRecs.reduce((s: number, r: any) => s + (r.pa || 0), 0);
      const rawSb =
        currRecs.reduce((s: number, r: any) => s + (r.sb || 0), 0) +
        prevRecs.reduce((s: number, r: any) => s + (r.sb || 0), 0);

      rows.push({
        player,
        stats,
        tier,
        tierScore: comp.score,
        scout2080: comp.scout2080,
        currPa,
        prevPa,
        rawPa: currPa + prevPa,
        rawSb,
        isPrevOnly: currPa === 0 && prevPa > 0,
      });
    }

    rows.sort(
      (a, b) =>
        (a.isPrevOnly ? 1 : 0) - (b.isPrevOnly ? 1 : 0) ||
        (TIER_RANK[b.tier] || 0) - (TIER_RANK[a.tier] || 0) ||
        b.tierScore - a.tierScore ||
        b.stats.ops - a.stats.ops ||
        b.rawPa - a.rawPa,
    );

    return rows.length > 0 ? rows : baseRoster;
  }, [activeYear, batterBaselines, batters, leagueFilter, statWindow, summary?.batterRoster, summary?.team]);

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
  const prevCtxRef = useRef('');
  useEffect(() => {
    const ctxBase = `${summary?.team || ''}::${activeYear}`;
    const ctxKey = `${ctxBase}::${slotCount}::${defenseLoaded ? 'def' : 'nodef'}`;
    const ctxChanged = prevCtxRef.current !== ctxKey;
    prevCtxRef.current = ctxKey;
    const forceDefault = prevResetRef.current !== resetNonce;
    prevResetRef.current = resetNonce;

    const sorted = [...roster].sort(
      (a: any, b: any) =>
        (a.isPrevOnly ? 1 : 0) - (b.isPrevOnly ? 1 : 0) ||
        b.stats.pa - a.stats.pa ||
        b.stats.ops - a.stats.ops,
    );
    const count = Math.min(slotCount, sorted.length);

    const pitcherRoster = summary?.pitcherRoster || [];
    const defaultSpId = pitcherRoster[0]?.player?.id || '';
    const defaultRpId = pitcherRoster[1]?.player?.id || '';

    const markSkipSave = (
      ids: string[],
      pos: Record<string, FieldPosCode>,
      absent: string[],
      sp: string,
      rp: string,
    ) => {
      skipSaveSigRef.current = JSON.stringify({
        c: ctxBase,
        s: slotCount,
        ids,
        pos,
        absent,
        sp,
        rp,
      });
    };

    if (ctxChanged || lineupIds.length === 0 || forceDefault) {
      // ⓪ 감독님이 저장해 둔 오더지(결석·타순·수비)가 있으면 우선 복원
      const storageKey = lineupStorageKey(summary?.team || '', activeYear, slotCount);
      const saved = ctxChanged && !forceDefault ? readSavedLineup(storageKey) : null;
      if (saved && saved.slotCount === slotCount) {
        const absent = (saved.absentIds || []).filter((id) => rosterMap.has(id));
        const absentSet = new Set(absent);
        const available = sorted.filter((r: any) => !absentSet.has(r.player.id));
        const target = Math.min(slotCount, available.length);
        const restored: string[] = [];
        const seen = new Set<string>();
        for (const id of saved.lineupIds || []) {
          if (restored.length >= target) break;
          if (seen.has(id) || absentSet.has(id) || !rosterMap.has(id)) continue;
          restored.push(id);
          seen.add(id);
        }
        for (const r of available) {
          if (restored.length >= target) break;
          if (seen.has(r.player.id)) continue;
          restored.push(r.player.id);
          seen.add(r.player.id);
        }
        const savedPos = saved.fieldPositions || {};
        const pos: Record<string, FieldPosCode> = {};
        const usedPos = new Set<string>();
        let positionsValid = restored.length > 0;
        for (const id of restored) {
          const pp = savedPos[id];
          if (!pp || !BATTING_POS_CODES.includes(pp) || usedPos.has(pp)) {
            positionsValid = false;
            break;
          }
          pos[id] = pp;
          usedPos.add(pp);
        }
        const spId =
          saved.starterPitcherId && pitcherRoster.some((p: any) => p.player.id === saved.starterPitcherId)
            ? saved.starterPitcherId
            : defaultSpId;
        const rpId =
          saved.reliefPitcherId && pitcherRoster.some((p: any) => p.player.id === saved.reliefPitcherId)
            ? saved.reliefPitcherId
            : defaultRpId;
        const finalPos = positionsValid ? pos : computeDefensePositions(restored, spId);
        setLineupIds(restored);
        setAbsentIds(absent);
        setStarterPitcherId(spId);
        setReliefPitcherId(rpId);
        setFieldPositions(finalPos);
        setLineupCtx(ctxBase);
        setResult(null);
        setAssignSummary(null);
        setSwapSlotIdx(null);
        markSkipSave(restored, finalPos, absent, spId, rpId);
        return;
      }

      // ① 박스스코어 실제 주전 기본 라인업이 있으면 포지션·타순을 그대로 세팅
      const def = buildDefaultStarters(lineupDefense, summary?.team, activeYear, slotCount, new Set(rosterMap.keys()));
      let initIds: string[];
      let initPos: Record<string, FieldPosCode>;
      let spId = defaultSpId;
      const rpId = defaultRpId;

      if (def && def.ids.length > 0) {
        initIds = def.ids.slice();
        initPos = { ...def.positions };
        if (initIds.length < count) {
          const used = new Set(initIds);
          for (const r of sorted) {
            if (used.has(r.player.id)) continue;
            initIds.push(r.player.id);
            used.add(r.player.id);
            if (initIds.length >= count) break;
          }
        }
        initIds = initIds.slice(0, count);
        const usedPos = new Set(Object.values(initPos));
        const fillPool: FieldPosCode[] =
          slotCount === 10
            ? ['C', 'SS', '2B', '3B', '1B', 'CF', 'LF', 'RF', 'DH', 'P']
            : usedPos.has('DH')
              ? ['C', 'SS', '2B', '3B', '1B', 'CF', 'LF', 'RF', 'DH']
              : ['P', 'C', 'SS', '2B', '3B', '1B', 'CF', 'LF', 'RF'];
        for (const id of initIds) {
          if (initPos[id]) continue;
          const free = fillPool.find((p) => !usedPos.has(p)) || 'DH';
          initPos[id] = free;
          usedPos.add(free);
        }
        if (def.pitcherId && pitcherRoster.some((p: any) => p.player.id === def.pitcherId)) {
          spId = def.pitcherId;
        }
      } else {
        initIds = sorted.slice(0, count).map((r: any) => r.player.id);
        initPos = autoAssignBattingPositions(initIds, playersMetaMap, slotCount, spId);
      }

      setLineupIds(initIds);
      setAbsentIds([]);
      setStarterPitcherId(spId);
      setReliefPitcherId(rpId);
      setFieldPositions(initPos);
      setLineupCtx(ctxBase);
      setResult(null);
      setAssignSummary(null);
      setSwapSlotIdx(null);
      markSkipSave(initIds, initPos, [], spId, rpId);
      return;
    }

    const kept = lineupIds.filter((id) => rosterMap.has(id)).slice(0, count);
    if (kept.length < count) {
      const used = new Set(kept);
      for (const r of sorted) {
        if (!used.has(r.player.id)) {
          kept.push(r.player.id);
          used.add(r.player.id);
          if (kept.length >= count) break;
        }
      }
    }
    setAbsentIds((prev) => prev.filter((id) => rosterMap.has(id)));
    setLineupIds(kept);
    setFieldPositions((prev) => {
      const valid = kept.every((id) => Boolean(prev[id]));
      if (valid) return prev;
      return autoAssignBattingPositions(kept, playersMetaMap, slotCount, starterPitcherId || null);
    });
    setResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary?.team, activeYear, slotCount, roster, defenseLoaded, resetNonce]);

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

  const pitcherRoster = useMemo(() => {
    let recorded: any[] = summary?.pitcherRoster || [];
    if (recorded.length === 0 && summary?.team && pitchers.length > 0) {
      const list: any[] = [];
      for (const player of pitchers) {
        const recs = (player.seasons || []).filter(
          (s: any) =>
            s.team === summary.team &&
            (activeYear === 'ALL' || String(s.year) === activeYear) &&
            matchesLeagueFilter(s, leagueFilter),
        );
        if (recs.length === 0) continue;
        const stats = computePitcherStats(recs, eraBasis);
        if (stats.outs <= 0) continue;
        list.push({ player, stats, tier: 'UNRANKED' });
      }
      list.sort((a, b) => b.stats.outs - a.stats.outs || (a.stats.eraSafe ?? 99) - (b.stats.eraSafe ?? 99));
      recorded = list;
    }

    const recordedIds = new Set<string>();
    const combined = recorded.map((p: any) => {
      recordedIds.add(p.player.id);
      return { ...p, hasPitchStats: (p.stats?.outs || 0) > 0 };
    });

    for (const r of roster) {
      if (recordedIds.has(r.player.id)) continue;
      recordedIds.add(r.player.id);
      combined.push({
        player: r.player,
        stats: { outs: 0, so: 0, eraSafe: null },
        tier: 'UNRANKED',
        batterTier: r.tier,
        batterOps: r.stats?.ops ?? null,
        hasPitchStats: false,
      });
    }

    return combined;
  }, [activeYear, eraBasis, leagueFilter, pitchers, roster, summary?.pitcherRoster, summary?.team]);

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

  const moveSlot = (from: number, to: number) => {
    if (to < 0 || to >= lineupIds.length || from === to) return;
    const next = [...lineupIds];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setLineupIds(next);
    setSwapSlotIdx(null);
    setResult(null);
    setAssignSummary(null);
  };

  const replaceSlot = (idx: number, newId: string) => {
    if (!newId || idx < 0 || idx >= lineupIds.length) return;
    const oldId = lineupIds[idx];
    const next = [...lineupIds];
    const existingIdx = next.indexOf(newId);
    if (existingIdx >= 0 && existingIdx !== idx) {
      next[existingIdx] = oldId;
      setFieldPositions((prev) => ({
        ...prev,
        [newId]: prev[oldId] || 'DH',
        [oldId]: prev[newId] || 'DH',
      }));
    } else {
      setFieldPositions((prev) => {
        const nextPos = { ...prev };
        nextPos[newId] = prev[oldId] || 'DH';
        return nextPos;
      });
    }
    next[idx] = newId;
    setLineupIds(next);
    setSwapSlotIdx(null);
    setResult(null);
    setAssignSummary(null);
  };

  const setBatterFieldPos = (playerId: string, newPos: FieldPosCode) => {
    setAssignSummary(null);
    setFieldPositions((prev) => {
      const next = { ...prev };
      const oldPos = prev[playerId];
      const currentHolder = lineupIds.find((id) => id !== playerId && prev[id] === newPos);
      if (currentHolder && oldPos) {
        next[currentHolder] = oldPos;
      }
      next[playerId] = newPos;
      return next;
    });
  };

  const assignFieldBatter = (pos: FieldPosCode, playerId: string) => {
    if (!playerId) return;
    const existingIdx = lineupIds.indexOf(playerId);
    if (existingIdx >= 0) {
      setBatterFieldPos(playerId, pos);
      return;
    }
    // Find current holder of `pos`, otherwise replace last batting slot
    const holderIdx = lineupIds.findIndex((id) => fieldPositions[id] === pos);
    const targetIdx = holderIdx >= 0 ? holderIdx : Math.max(0, lineupIds.length - 1);
    const nextIds = [...lineupIds];
    if (nextIds.length === 0) {
      nextIds.push(playerId);
    } else {
      nextIds[targetIdx] = playerId;
    }
    setLineupIds(nextIds);
    setFieldPositions((prev) => ({
      ...prev,
      [playerId]: pos,
    }));
    setResult(null);
    setAssignSummary(null);
  };

  const assignPitcher = (role: 'P' | 'RP', playerId: string) => {
    if (!playerId) return;
    if (role === 'P') {
      if (playerId === reliefPitcherId && starterPitcherId) {
        setReliefPitcherId(starterPitcherId);
      }
      setStarterPitcherId(playerId);
    } else {
      if (playerId === starterPitcherId && reliefPitcherId) {
        setStarterPitcherId(reliefPitcherId);
      }
      setReliefPitcherId(playerId);
    }
  };

  const swapFieldPositions = (posA: FieldPosCode, posB: FieldPosCode) => {
    if (posA === posB) return;
    const idA = lineupIds.find((id) => fieldPositions[id] === posA);
    const idB = lineupIds.find((id) => fieldPositions[id] === posB);
    if (!idA && !idB) return;
    setAssignSummary(null);
    setFieldPositions((prev) => {
      const next = { ...prev };
      if (idA) next[idA] = posB;
      if (idB) next[idB] = posA;
      return next;
    });
  };

  /** 타순 목록: 선수 한 명 탭 → 다른 선수 탭 시 자리 자동 스왑 */
  const swapSlots = (a: number, b: number) => {
    if (a === b || a < 0 || b < 0 || a >= lineupIds.length || b >= lineupIds.length) return;
    const next = [...lineupIds];
    [next[a], next[b]] = [next[b], next[a]];
    setLineupIds(next);
    setSwapSlotIdx(null);
    setResult(null);
    setAssignSummary(null);
  };

  const handleSlotTap = (idx: number) => {
    if (swapSlotIdx === null) {
      setSwapSlotIdx(idx);
      return;
    }
    if (swapSlotIdx === idx) {
      setSwapSlotIdx(null);
      return;
    }
    swapSlots(swapSlotIdx, idx);
  };

  const sortRosterForFill = (rows: any[]) =>
    [...rows].sort(
      (a, b) =>
        (a.isPrevOnly ? 1 : 0) - (b.isPrevOnly ? 1 : 0) ||
        (b.stats.pa || 0) - (a.stats.pa || 0) ||
        (b.stats.ops || 0) - (a.stats.ops || 0),
    );

  /** 1탭 결석 제외: 오늘 불참 토글 시 남은 인원으로 타순·수비를 즉시 재계산 */
  const toggleAbsent = (playerId: string) => {
    if (!playerId) return;
    const isAbsent = absentIds.includes(playerId);
    const nextAbsent = isAbsent ? absentIds.filter((id) => id !== playerId) : [...absentIds, playerId];
    const availableRoster = roster.filter((r: any) => !nextAbsent.includes(r.player.id));
    const target = Math.min(slotCount, availableRoster.length);
    const nextIds = lineupIds
      .filter((id) => id !== playerId && rosterMap.has(id) && !nextAbsent.includes(id))
      .slice(0, target);
    if (isAbsent && nextIds.length < target && rosterMap.has(playerId)) {
      nextIds.push(playerId);
    }
    if (nextIds.length < target) {
      const fillPool = sortRosterForFill(availableRoster.filter((r: any) => !nextIds.includes(r.player.id)));
      for (const r of fillPool) {
        if (nextIds.length >= target) break;
        nextIds.push(r.player.id);
      }
    }
    const basePos: Record<string, FieldPosCode> = {};
    for (const id of nextIds) if (fieldPositions[id]) basePos[id] = fieldPositions[id];
    let spId = starterPitcherId || pitcherRoster[0]?.player?.id || '';
    if (spId === playerId) {
      spId = pitcherRoster.find((p: any) => p.player.id !== playerId)?.player?.id || '';
    }
    const nextPos = computeDefensePositions(nextIds, spId || null, basePos);
    setAbsentIds(nextAbsent);
    setLineupIds(nextIds);
    setFieldPositions(nextPos);
    if (spId !== starterPitcherId) setStarterPitcherId(spId);
    setSwapSlotIdx(null);
    setResult(null);
    setAssignSummary(null);
  };

  const autoAssignAll = () => {
    if (defenseCtx && lineupIds.length > 0) {
      const spId = starterPitcherId || pitcherRoster[0]?.player?.id || '';
      if (!starterPitcherId) {
        setStarterPitcherId(spId);
        if (!reliefPitcherId) setReliefPitcherId(pitcherRoster[1]?.player?.id || '');
      }
      const res = autoAssignDefense(
        lineupIds,
        slotCount,
        spId || null,
        defenseCtx,
        playersMetaMap,
        fieldPositions,
        nameOfDefensePlayer,
      );
      setFieldPositions(res.positions);
      setAssignSummary(res);
      setResult(null);
      return;
    }
    // 박스스코어 선발 데이터가 없는 시즌: 기존 방식으로 폴백
    const spId = pitcherRoster[0]?.player?.id || starterPitcherId || '';
    const rpId = pitcherRoster[1]?.player?.id || reliefPitcherId || '';
    setStarterPitcherId(spId);
    setReliefPitcherId(rpId);
    setFieldPositions(autoAssignBattingPositions(lineupIds, playersMetaMap, slotCount, spId || null));
    setAssignSummary(null);
  };

  const runOptimizer = () => {
    if (lineupRows.length < 3) return;
    const reqId = ++workerReqIdRef.current;
    setRunning(true);
    setWorkerError(null);
    setResult(null);

    const adv = markovInfo?.adv ?? 0.42;
    const pRoe = markovInfo?.pRoe ?? 0.06;
    const sbLg = markovInfo?.sbWp ?? 0.28;
    const csPrior = 0.0121;

    const probs = lineupRows.map((r: any) => {
      const baseP = buildBatterOutcomeProbs(r.stats, dirAlpha);
      const fc = forecasts?.ops?.forecasts?.[r.player.id];
      if (!fc || (r.stats.pa || 0) >= 35 || r.stats.ops <= 0) return baseP;
      // Small-sample Kalman outlook blend: gently shift hit vs out weight
      const opsRatio = Math.max(0.85, Math.min(1.15, fc.mu / Math.max(0.5, r.stats.ops)));
      const wBlend = 0.25 * (1 - (r.stats.pa || 0) / 35);
      const mult = 1 + wBlend * (opsRatio - 1);
      const adj = [
        baseP[0] * mult,
        baseP[1] * mult,
        baseP[2] * mult,
        baseP[3] * mult,
        baseP[4],
        baseP[5],
        Math.max(0.05, baseP[6]),
      ];
      const s = adj.reduce((a, b) => a + b, 0) || 1;
      return adj.map((v) => v / s);
    });

    const sbRates = lineupRows.map((r: any) => {
      const onb = Math.max(0, (r.stats.h || 0) - (r.stats.hr || 0) + (r.stats.bb || 0) + (r.stats.hbp || 0));
      return Math.min(0.65, ((r.stats.sb || 0) + sbLg * 25) / (onb + 25));
    });
    const csRates = lineupRows.map((r: any) => {
      const onb = Math.max(0, (r.stats.h || 0) - (r.stats.hr || 0) + (r.stats.bb || 0) + (r.stats.hbp || 0));
      return Math.min(0.12, ((r.stats.cs || 0) + csPrior * 25) / (onb + 25));
    });
    const obps = lineupRows.map((r: any) => r.stats.obp || 0);
    const opss = lineupRows.map((r: any) => r.stats.ops || 0);

    try {
      let worker = workerRef.current;
      if (!worker) {
        worker = new Worker(new URL('../math/markovLineupWorker.ts', import.meta.url), { type: 'module' });
        workerRef.current = worker;
      }
      worker.onmessage = (ev: MessageEvent<LineupResult & { requestId?: number }>) => {
        if (ev.data?.requestId != null && ev.data.requestId !== workerReqIdRef.current) return;
        setResult(ev.data);
        setRunning(false);
      };
      worker.onerror = (err) => {
        console.warn('markovLineupWorker 실행 오류:', err);
        setWorkerError('타순 탐색 엔진 실행 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
        setRunning(false);
        worker?.terminate();
        workerRef.current = null;
      };
      worker.onmessageerror = () => {
        setWorkerError('타순 탐색 결과를 수신하지 못했습니다. 다시 시도해 주세요.');
        setRunning(false);
      };
      worker.postMessage({ requestId: reqId, probs, adv, pRoe, sbWp: sbLg, sbRates, csRates, obps, opss });
    } catch (err) {
      console.warn('markovLineupWorker 생성 실패:', err);
      setWorkerError('이 환경에서 타순 탐색 워커를 시작할 수 없습니다.');
      setRunning(false);
    }
  };

  const applyBestOrder = () => {
    if (!result) return;
    const reordered = result.bestOrder.map((idx) => lineupIds[idx]).filter(Boolean);
    if (reordered.length === lineupIds.length) {
      setLineupIds(reordered);
      setSwapSlotIdx(null);
    }
  };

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

  const opponentScouting = useMemo(() => {
    if (!oppBoardRow) return null;
    const isCareer = activeYear === 'ALL';
    const oppBatters = (batters || [])
      .map((p: any) => {
        const recs = (p.seasons || []).filter(
          (s: any) => s.team === oppBoardRow.team && (isCareer || String(s.year) === activeYear)
        );
        if (recs.length === 0) return null;
        const st = computeBatterStats(recs, batterBaselines);
        if (!st || st.pa <= 0) return null;
        return { player: p, stats: st };
      })
      .filter(Boolean) as { player: any; stats: any }[];

    oppBatters.sort(
      (a, b) =>
        (b.stats.pa >= 8 ? 1 : 0) - (a.stats.pa >= 8 ? 1 : 0) ||
        b.stats.ops - a.stats.ops ||
        b.stats.pa - a.stats.pa
    );
    const topBat = oppBatters.slice(0, 2);

    const oppPitchers = (pitchers || [])
      .map((p: any) => {
        const recs = (p.seasons || []).filter(
          (s: any) => s.team === oppBoardRow.team && (isCareer || String(s.year) === activeYear)
        );
        if (recs.length === 0) return null;
        const st = computePitcherStats(recs, eraBasis);
        if (!st || st.outs <= 0) return null;
        return { player: p, stats: st };
      })
      .filter(Boolean) as { player: any; stats: any }[];

    oppPitchers.sort(
      (a, b) =>
        b.stats.outs - a.stats.outs ||
        (a.stats.eraSafe ?? 99) - (b.stats.eraSafe ?? 99)
    );
    const acePitcher = oppPitchers[0] || null;
    const aceLoad = acePitcher ? gameMl?.pitcherLoad?.[acePitcher.player.id] : null;

    const getSprayTip = (pid: string): string | null => {
      const bucket = sprayAll?.[pid]?.career || sprayAll?.[pid]?.[activeYear];
      if (!bucket?.dir) return null;
      const lf = bucket.dir.LF || 0;
      const cf = bucket.dir.CF || 0;
      const rf = bucket.dir.RF || 0;
      const totalDir = lf + cf + rf;
      if (totalDir < 5) return null;
      const lfPct = Math.round((lf / totalDir) * 100);
      const rfPct = Math.round((rf / totalDir) * 100);
      if (lfPct >= 52) return `좌익수 방향 ${lfPct}% 집중 · 좌측 시프트 권장`;
      if (rfPct >= 52) return `우익수 방향 ${rfPct}% 집중 · 우측 갭 대비`;
      return `고른 스프레이 (좌 ${lfPct}% · 우 ${rfPct}%)`;
    };

    const oppSeasonLookup = activeYear && activeYear !== 'ALL' ? String(activeYear) : '2026';
    const oppDef =
      gameMl?.errorAnalytics?.teamDefenseBySeason?.[oppSeasonLookup]?.[oppBoardRow.team] ||
      gameMl?.errorAnalytics?.teamDefenseBySeason?.['2026']?.[oppBoardRow.team] ||
      gameMl?.errorAnalytics?.teamDefenseBySeason?.['2025']?.[oppBoardRow.team] ||
      null;

    const tips: string[] = [];
    if (acePitcher) {
      const bbRate = acePitcher.stats.outs > 0 ? (acePitcher.stats.bb * 21) / acePitcher.stats.outs : 0;
      if (bbRate >= 4.2) {
        tips.push(`상대 에이스 ${acePitcher.player.name} 선수의 ${eraBasis}이닝당 볼넷이 ${bbRate.toFixed(1)}개로 높은 편 — 초구부터 성급한 스윙보다 존 확인 유리`);
      } else {
        tips.push(`상대 에이스 ${acePitcher.player.name} (ERA ${acePitcher.stats.eraSafe?.toFixed(2) ?? '—'})의 제구가 안정적 — 1·2구 적극 공략 및 번트/기동력 흔들기 검토`);
      }
      if (aceLoad && aceLoad.avgNp != null && aceLoad.avgNp >= 75) {
        tips.push(`평균 투구 수 ${aceLoad.avgNp.toFixed(0)}구로 투구 부담이 큰 유형 — 커트와 공 고르기로 조기 강판 유도`);
      }
      const tto1 = gameMl?.ttopCurve?.[0];
      const tto3 = gameMl?.ttopCurve?.[2];
      if (tto1 && tto3) {
        tips.push(
          `원주 완투 기준 타순 3바퀴째(19타자~) 평균 피OPS ${tto3.ops.toFixed(3)} · 삼진율 ${tto3.kPct.toFixed(1)}%(1바퀴 ${tto1.kPct.toFixed(1)}%) — 중반 이후 재공략 노림수 유효`
        );
      }
    }
    if (oppDef && oppDef.weakPos.length > 0 && oppDef.ePerG >= 0.9) {
      tips.push(
        `상대 수비 실책(경기당 ${oppDef.ePerG.toFixed(2)}개)이 ${oppDef.weakPos.join('·')} 방면에 집중` +
          (oppDef.throwPct != null && oppDef.throwPct >= 45 ? ` (송구 실책 ${oppDef.throwPct.toFixed(0)}%)` : '') +
          ' — 해당 방향 강습 땅볼·번트 및 적극 주루 압박 유리'
      );
    }
    if ((oppBoardRow.teamEra ?? 0) >= 6.0) {
      tips.push(`상대 팀 ERA ${oppBoardRow.teamEra.toFixed(2)} — 장타 위주 빅이닝 공략 가능`);
    } else if (oppBoardRow.teamOps >= 0.9) {
      tips.push(`상대 팀 OPS ${oppBoardRow.teamOps.toFixed(3)} 강타선 — 주자 모으기 전 핵심 타자 1·2번과의 정면 승부 볼배합 집중`);
    }
    if (tips.length === 0) {
      tips.push('타선·마운드 지표가 균형 잡힌 상대입니다. 상위 타선 출루 후 클린업 연결에 초점을 맞추세요.');
    }

    return {
      topBat: topBat.map((item) => ({ ...item, sprayTip: getSprayTip(item.player.id) })),
      acePitcher,
      aceLoad,
      oppDef,
      tips: tips.slice(0, 3),
    };
  }, [activeYear, batterBaselines, batters, eraBasis, gameMl, oppBoardRow, pitchers, sprayAll]);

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
      {/* 하위 탭: 7이닝 타순 / 경기 브리핑·스카우팅 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex bg-canvas p-1 rounded-lg"
          role="tablist"
          aria-label="7이닝 타순 및 경기 브리핑 하위 탭"
        >
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'lineup'}
            onClick={() => setPanelTab('lineup')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-extrabold whitespace-nowrap transition-colors ${
              panelTab === 'lineup' ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
            }`}
          >
            7이닝 타순
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'briefing'}
            onClick={() => setPanelTab('briefing')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-extrabold whitespace-nowrap transition-colors ${
              panelTab === 'briefing' ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
            }`}
          >
            경기 브리핑·스카우팅
          </button>
        </div>
        <span className="text-[11px] text-ink-3">
          {panelTab === 'lineup'
            ? '포지션 배치·타순 편성·기대 득점 탐색'
            : '상대 팀 맞대결·스카우팅·구장 팩터·승리 확률'}
        </span>
      </div>

      {panelTab === 'lineup' && (
      /* 1. 7이닝 타순 최적화기 */
      <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 pb-3">
          <div>
            <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              7이닝 타순 최적화 ({summary?.team})
            </h2>
            <p className="text-[11px] text-ink-3 mt-0.5">
              {activeYear === 'ALL' || statWindow === '1yr'
                ? '그라운드 포지션별 타자·투수를 배치하고, 최적 타순 탐색으로 기대 득점을 계산하세요.'
                : `${activeYear}(×1.0) + ${Number(activeYear) - 1}(×0.6) 최근 2시즌 가중 성적으로 그라운드 선발 오더지를 작성합니다.`}
              {defenseCtx
                ? ' 초기 배치는 박스스코어 실제 주전 라인업 기준입니다.'
                : lineupDefense && activeYear !== 'ALL'
                  ? ' (박스스코어 선발·실책 요약은 2024~2026 시즌만 지원되어 기존 자동 배정을 사용합니다.)'
                  : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeYear !== 'ALL' && (
              <div className="inline-flex bg-canvas p-1 rounded-lg">
                {([
                  ['2yr', '최근 2시즌 가중'],
                  ['1yr', `${activeYear}만`],
                ] as const).map(([mode, lbl]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setStatWindow(mode)}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                      statWindow === mode ? 'bg-emerald-500 text-canvas' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}

            <div className="inline-flex bg-canvas p-1 rounded-lg">
              {([9, 10] as const).map((n) => (
                <button
                  key={n}
                  onClick={() => setSlotCount(n)}
                  className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap ${
                    slotCount === n ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {n}인 타순
                </button>
              ))}
            </div>

            <button
              onClick={runOptimizer}
              disabled={running || lineupRows.length < 3}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-coral hover:brightness-110 disabled:opacity-50 text-xs font-extrabold text-white whitespace-nowrap transition"
            >
              <Play className="w-3.5 h-3.5" />
              {running ? '최적 타순 탐색 중...' : '최적 타순 탐색'}
            </button>

            <button
              type="button"
              disabled={lineupRows.length === 0}
              onClick={async () => {
                const { renderLineupShareCard } = await import('../shareCard');
                const orderedRows =
                  result?.bestOrder && result.bestOrder.length === lineupRows.length
                    ? result.bestOrder.map((idx) => lineupRows[idx]).filter(Boolean)
                    : lineupRows;
                const card = renderLineupShareCard({
                  team: summary?.team || '팀 미상',
                  league: summary?.league || '원주 리그',
                  seasonLabel: activeYear === 'ALL' ? '역대 통산' : `${activeYear} 시즌`,
                  statWindowLabel:
                    activeYear === 'ALL' || statWindow === '1yr'
                      ? `${activeYear === 'ALL' ? '통산' : activeYear} 기록 기준`
                      : `${activeYear}+${Number(activeYear) - 1} 가중`,
                  slotCount,
                  baselineRuns: result?.baselineRuns ?? null,
                  bestRuns: result?.bestRuns ?? null,
                  starterPitcher: starterPitcherObj
                    ? {
                        name: starterPitcherObj.player.name,
                        backNumber: starterPitcherObj.player.backNumber,
                        info: formatPitCardInfo(starterPitcherObj),
                      }
                    : null,
                  reliefPitcher: reliefPitcherObj
                    ? {
                        name: reliefPitcherObj.player.name,
                        backNumber: reliefPitcherObj.player.backNumber,
                        info: formatPitCardInfo(reliefPitcherObj),
                      }
                    : null,
                  rows: orderedRows.map((r: any, idx: number) => {
                    const hrVal = Number(r.stats?.hr || 0);
                    const hrOtf = r.stats?.hrOtf != null ? Number(r.stats.hrOtf) : null;
                    const hrG = r.stats?.hrG != null ? Number(r.stats.hrG) : null;
                    const fmtHr = (v: number) => Number(v.toFixed(1)).toString();
                    const hrUnclass = Math.max(0, hrVal - ((hrOtf ?? 0) + (hrG ?? 0)));
                    const hrNote =
                      hrVal > 0
                        ? hrOtf != null || hrG != null
                          ? `${fmtHr(hrVal)}HR(장외${fmtHr(hrOtf ?? 0)}·G${fmtHr(hrG ?? 0)}${hrUnclass >= 0.05 ? `·미분류${fmtHr(hrUnclass)}` : ''})`
                          : `${fmtHr(hrVal)}HR`
                        : null;
                    const posCode = fieldPositions[r.player.id];
                    return {
                      order: idx + 1,
                      name: r.player.name,
                      backNumber: r.player.backNumber,
                      posLabel: posCode ? FIELD_POS_META[posCode]?.short || null : null,
                      tier: r.tier || 'UNRANKED',
                      avg: formatRate(r.stats?.avg ?? 0),
                      ops: (r.stats?.ops ?? 0).toFixed(3),
                      pa: Math.round(r.rawPa ?? r.stats?.pa ?? 0),
                      hrNote,
                    };
                  }),
                });
                if (card) setPreviewCard(card);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 disabled:opacity-50 border border-amber-400/40 text-xs font-extrabold text-amber-200 whitespace-nowrap transition"
            >
              <Camera className="w-3.5 h-3.5 text-amber-300" />
              오더 카드
            </button>
          </div>
        </div>

        {/* 조작 안내 + 자동 기억 초기화 + 단톡방 공유 2종 */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas/70 border border-line/70 px-3 py-2">
          <p className="text-[11px] text-ink-2 leading-snug">
            <span className="text-amber-300 font-bold">👆 선수 두 명을 차례로 탭하면 자리를 바꿀 수 있어요</span>
            <span className="text-ink-3"> · 타순은 ↑/↓로 바로 변경 · 출전 명단에서 오늘 불참 처리</span>
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleResetLineup}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-card-2 hover:bg-white/[0.08] border border-line/70 text-[11px] font-bold text-ink-2 hover:text-white whitespace-nowrap transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              원래 주전으로 초기화
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={lineupRows.length === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 disabled:opacity-50 border border-amber-400/40 text-[11px] font-extrabold text-amber-200 whitespace-nowrap transition-colors"
            >
              <Download className="w-3 h-3 text-amber-300" />
              한 장 PNG 저장
            </button>
            <button
              type="button"
              onClick={handleCopyText}
              disabled={lineupRows.length === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 border border-emerald-400/40 text-[11px] font-extrabold text-emerald-200 whitespace-nowrap transition-colors"
            >
              <Copy className="w-3 h-3 text-emerald-300" />
              카톡 텍스트 복사
            </button>
          </div>
        </div>

        {shareStatus && (
          <div
            role="status"
            className={`rounded-lg px-3 py-2 text-xs font-semibold ${
              shareStatus.kind === 'ok'
                ? 'bg-emerald-500/10 border border-emerald-400/35 text-emerald-200'
                : shareStatus.kind === 'error'
                  ? 'bg-rose-500/10 border border-rose-400/35 text-rose-200'
                  : 'bg-brand/10 border border-brand/35 text-brand-soft'
            }`}
          >
            {shareStatus.text}
          </div>
        )}

        {copyFallback && (
          <div className="space-y-1 rounded-lg bg-amber-400/10 border border-amber-400/30 px-3 py-2">
            <p className="text-[11px] text-amber-200 font-bold">카톡 공유용 텍스트 미리보기 (길게 눌러 전체 선택 후 복사)</p>
            <textarea
              readOnly
              value={copyFallback}
              onFocus={(e) => e.currentTarget.select()}
              rows={Math.min(12, copyFallback.split('\n').length)}
              aria-label="카톡 공유용 오더 텍스트"
              className="w-full rounded-lg bg-card-2 border border-line px-3 py-2 text-xs font-mono text-white outline-none focus:border-brand"
            />
          </div>
        )}

        {workerError && (
          <div role="alert" className="rounded-lg bg-rose-500/10 border border-rose-400/35 px-3 py-2 text-xs text-rose-200">
            {workerError}
          </div>
        )}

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

        {/* 출전 명단 — 1탭 결석 제외 */}
        <div className="rounded-xl bg-canvas/70 border border-line/70 px-3 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] sm:text-xs font-extrabold text-white flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-brand-soft" />
              출전 명단
              <span className="font-normal text-ink-3">· 오늘 불참 선수는 빼고 타순·수비를 바로 다시 짭니다</span>
            </p>
            <span className="text-[11px] text-ink-3 tabular-nums">
              출전 <strong className="text-white">{Math.max(0, roster.length - absentIds.length)}</strong>명 · 불참{' '}
              <strong className="text-rose-300">{absentIds.length}</strong>명
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {roster.map((r: any) => {
              const absent = absentIds.includes(r.player.id);
              const orderIdx = lineupIds.indexOf(r.player.id);
              return (
                <div
                  key={`att-${r.player.id}`}
                  className={`inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg border text-[11px] font-bold ${
                    absent
                      ? 'bg-rose-500/10 border-rose-400/30 text-ink-3'
                      : orderIdx >= 0
                        ? 'bg-brand/15 border-brand/40 text-white'
                        : 'bg-card border-line/60 text-ink-2'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onOpenPlayer(r.player.id, 'BATTER')}
                    title={`${r.player.name} 선수 도감 보기`}
                    className={`cursor-pointer hover:underline hover:text-amber-200 transition-colors ${absent ? 'line-through' : ''}`}
                  >
                    {r.player.name}
                  </button>
                  {!absent && orderIdx >= 0 && (
                    <span className="text-[10px] font-mono text-brand-soft tabular-nums">{orderIdx + 1}번</span>
                  )}
                  <button
                    type="button"
                    aria-pressed={absent}
                    aria-label={`${r.player.name} ${absent ? '오늘 불참 해제' : '오늘 불참 처리'}`}
                    onClick={() => toggleAbsent(r.player.id)}
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold whitespace-nowrap transition-colors ${
                      absent
                        ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                        : 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                    }`}
                  >
                    {absent ? '복귀' : '오늘 불참'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* 좌측: 타순표 (포지션 + 드래그·드롭 순서) & 마운드 투수 배정 */}
          <div className="lg:col-span-7 space-y-2">
            {/* 선발 & 중간계투 요약 바 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="bg-sky-500/10 border border-sky-400/35 rounded-lg px-3 py-2 flex items-center justify-between gap-2 min-w-0">
                <span className="text-[11px] font-black text-sky-300 shrink-0">선발 투수</span>
                <select
                  value={starterPitcherId}
                  onChange={(e) => assignPitcher('P', e.target.value)}
                  aria-label="선발 투수 선택"
                  className="min-w-0 flex-1 bg-transparent text-xs font-bold text-white outline-none cursor-pointer text-right"
                >
                  {pitcherRoster.length === 0 ? (
                    <option value="" className="bg-card">팀 로스터 없음</option>
                  ) : (
                    pitcherRoster.map((p: any) => (
                      <option key={p.player.id} value={p.player.id} className="bg-card text-white">
                        {p.stats.outs > 0
                          ? `${p.player.name} (${formatInnings(p.stats.outs)}이닝 · ERA ${p.stats.eraSafe?.toFixed(2) ?? '—'})`
                          : `${p.player.name} (야수 로스터 · 등판기록 없음)`}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="bg-emerald-500/10 border border-emerald-400/35 rounded-lg px-3 py-2 flex items-center justify-between gap-2 min-w-0">
                <span className="text-[11px] font-black text-emerald-300 shrink-0">중간 계투</span>
                <select
                  value={reliefPitcherId}
                  onChange={(e) => assignPitcher('RP', e.target.value)}
                  aria-label="중간 계투 선택"
                  className="min-w-0 flex-1 bg-transparent text-xs font-bold text-white outline-none cursor-pointer text-right"
                >
                  <option value="" className="bg-card text-ink-3">미배정</option>
                  {pitcherRoster.map((p: any) => (
                    <option key={p.player.id} value={p.player.id} className="bg-card text-white">
                      {p.stats.outs > 0
                        ? `${p.player.name} (${formatInnings(p.stats.outs)}이닝 · ERA ${p.stats.eraSafe?.toFixed(2) ?? '—'})`
                        : `${p.player.name} (야수 로스터 · 등판기록 없음)`}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {lineupRows.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-3">타자 로스터 기록이 부족합니다.</p>
            ) : (
              lineupRows.map((row: any, idx: number) => {
                const posCode = fieldPositions[row.player.id] || 'DH';
                return (
                  <div
                    key={`${row.player.id}-${idx}`}
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragIdx !== null) moveSlot(dragIdx, idx);
                      setDragIdx(null);
                    }}
                    onClick={(e) => {
                      const t = e.target as HTMLElement;
                      if (t.closest('select,button,input,a,textarea')) return;
                      handleSlotTap(idx);
                    }}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                      swapSlotIdx === idx
                        ? 'bg-amber-400/15 border-amber-400 ring-1 ring-amber-400/60'
                        : swapSlotIdx !== null
                          ? 'bg-canvas/85 border-emerald-400/50 hover:border-emerald-300'
                          : dragIdx === idx
                            ? 'bg-brand/15 border-brand'
                            : 'bg-canvas/85 border-line/70 hover:border-line'
                    }`}
                  >
                    <GripVertical className="w-4 h-4 text-ink-3 shrink-0 cursor-grab hidden sm:block" />
                    <span className="w-6 h-6 rounded-md bg-card-2 text-xs font-black text-amber-300 flex items-center justify-center shrink-0 tabular-nums">
                      {idx + 1}
                    </span>

                    {/* 수비 포지션 변경은 위 그라운드 오더지·포지션 표에서만 가능 (중복 셀렉트 제거) */}
                    <span
                      title={`수비 포지션: ${FIELD_POS_META[posCode]?.label || FIELD_POS_META[posCode]?.short}`}
                      className={`inline-flex items-center h-6 px-1.5 rounded text-[11px] font-black border shrink-0 ${
                        posCode === 'DH'
                          ? 'bg-violet-500/20 border-violet-400/40 text-violet-200'
                          : posCode === 'P'
                            ? 'bg-sky-500/20 border-sky-400/40 text-sky-200'
                            : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                      }`}
                    >
                      {FIELD_POS_META[posCode]?.short}
                    </span>

                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => handleSlotTap(idx)}
                          aria-pressed={swapSlotIdx === idx}
                          title="누른 뒤 다른 선수를 누르면 타순 자리를 맞바꿉니다"
                          className="min-w-0 max-w-full truncate text-left text-xs sm:text-sm font-bold text-white hover:text-amber-200"
                        >
                          {row.player.name}
                        </button>
                        <span
                          className="relative inline-flex items-center justify-center w-7 h-7 rounded-md bg-card-2 text-ink-3 hover:text-white shrink-0"
                          title="다른 선수로 교체"
                        >
                          <ChevronsUpDown className="w-3.5 h-3.5 pointer-events-none" />
                          <select
                            value={row.player.id}
                            onChange={(e) => replaceSlot(idx, e.target.value)}
                            aria-label={`${idx + 1}번 타자 선택`}
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                          >
                            {roster.map((cand: any) => (
                              <option key={cand.player.id} value={cand.player.id} className="bg-card text-white">
                                {cand.player.name} ({cand.stats.ops.toFixed(3)})
                              </option>
                            ))}
                          </select>
                        </span>
                        <TierBadge tier={row.tier} size="sm" />
                      </div>
                      <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                        타율 {formatRate(row.stats.avg)} · 출루 {formatRate(row.stats.obp)} · 장타 {formatRate(row.stats.slg)} ·{' '}
                        {activeYear !== 'ALL' && statWindow === '2yr' && row.prevPa > 0
                          ? `${row.currPa}+${row.prevPa}타석`
                          : `${row.rawPa}타석`} · {row.rawSb}도루
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => moveSlot(idx, idx - 1)}
                        disabled={idx === 0}
                        aria-label="위로 이동"
                        className="p-1.5 rounded-md bg-card-2 text-ink-2 hover:text-white disabled:opacity-30"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveSlot(idx, idx + 1)}
                        disabled={idx === lineupRows.length - 1}
                        aria-label="아래로 이동"
                        className="p-1.5 rounded-md bg-card-2 text-ink-2 hover:text-white disabled:opacity-30"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* 우측: 수렴 곡선 + 기대 득점 + 원주 7이닝 wOBA 가중치 */}
          <div className="lg:col-span-5 space-y-3">
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold text-white">7이닝 기대 득점</h3>
                {result && (
                  <button
                    onClick={applyBestOrder}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[11px] font-bold text-emerald-300"
                  >
                    <RotateCcw className="w-3 h-3" />
                    최적 타순 반영
                  </button>
                )}
              </div>

              {result ? (
                <>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-card-2 rounded-lg p-2.5">
                      <p className="text-[11px] text-ink-3">현재 타순</p>
                      <p className="text-base font-black font-mono text-slate-200 tabular-nums">
                        {result.baselineRuns.toFixed(2)}점
                      </p>
                    </div>
                    <div className="bg-card-2 rounded-lg p-2.5">
                      <p className="text-[11px] text-ink-3">탐색 최적</p>
                      <p className="text-base font-black font-mono text-amber-300 tabular-nums">
                        {result.bestRuns.toFixed(2)}점
                      </p>
                    </div>
                    <div className="bg-card-2 rounded-lg p-2.5">
                      <p className="text-[11px] text-ink-3">기대 상승</p>
                      <p className="text-base font-black font-mono text-emerald-300 tabular-nums">
                        +{Math.max(0, result.gainRuns).toFixed(2)}
                      </p>
                    </div>
                  </div>

                  {history.length >= 2 && (
                    <div className="space-y-1">
                      <p className="text-[11px] text-ink-3">탐색 수렴 곡선 (기대 득점 변화)</p>
                      <svg viewBox="0 0 280 76" className="w-full h-20 bg-card rounded-lg border border-line/50">
                        <polyline
                          fill="none"
                          stroke="#fbbf24"
                          strokeWidth="2"
                          points={history
                            .map((v, i) => {
                              const x = 10 + (i / Math.max(1, history.length - 1)) * 260;
                              const y = 66 - ((v - histMin) / Math.max(1e-4, histMax - histMin)) * 54;
                              return `${x.toFixed(1)},${y.toFixed(1)}`;
                            })
                            .join(' ')}
                        />
                      </svg>
                    </div>
                  )}

                  <div className="space-y-1">
                    <p className="text-[11px] text-ink-3">추천 타순 미리보기</p>
                    <div className="flex flex-wrap gap-1">
                      {result.bestOrder.map((origIdx, pos) => {
                        const p = lineupRows[origIdx];
                        return p ? (
                          <span
                            key={`${p.player.id}-${pos}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-card-2 text-[11px] text-slate-200"
                          >
                            <span className="text-amber-300 font-bold">{pos + 1}</span>
                            <button
                              type="button"
                              onClick={() => onOpenPlayer(p.player.id, 'BATTER')}
                              title={`${p.player.name} 선수 도감 보기`}
                              className="cursor-pointer font-semibold text-slate-200 hover:text-amber-200 hover:underline transition-colors"
                            >
                              {p.player.name}
                            </button>
                          </span>
                        ) : null;
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-ink-3 py-3">
                  위 로스터에서 원하는 선수를 타순에 넣은 뒤 <strong className="text-slate-200">최적 타순 탐색</strong>을 누르면 7이닝 기대 득점을 계산합니다.
                </p>
              )}

              <p className="text-[11px] text-ink-3 leading-relaxed border-t border-line/50 pt-2">
                참고: 야구 통계학상 타순 재배치 효과는 보통 경기당 0.1~0.3점 내외의 소폭 차이입니다. 과장 없이 참고치로 활용하세요.
              </p>
            </div>

            {/* 원주 자체 7이닝 wOBA 가중치 */}
            {markovInfo && (
              <div className="bg-canvas/85 border border-line/70 rounded-xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h3 className="text-xs font-extrabold text-white">원주 리그 7이닝 wOBA 가중치</h3>
                  <span className="text-[11px] font-mono text-brand-soft">
                    실측 {markovInfo.actualR7}점 ≈ 보정 {markovInfo.calibratedR7}점
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5 text-center">
                  {([
                    ['볼넷·사구', markovInfo.wobaWeights.BB_HBP],
                    ['단타', markovInfo.wobaWeights['1B']],
                    ['2루타', markovInfo.wobaWeights['2B']],
                    ['3루타', markovInfo.wobaWeights['3B']],
                    ['홈런', markovInfo.wobaWeights.HR],
                  ] as const).map(([lbl, val]) => (
                    <div key={lbl} className="bg-card-2 rounded-lg py-2 px-1">
                      <p className="text-[11px] text-ink-3 whitespace-nowrap">{lbl}</p>
                      <p className="text-xs font-mono font-black text-white tabular-nums mt-0.5">{val.toFixed(2)}</p>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-ink-3">
                  사회인 실책출루({(markovInfo.pRoe * 100).toFixed(1)}%) · 도루/폭투 진루({((markovInfo.sbWp || 0) * 100).toFixed(1)}%) 보정 기준
                </p>
              </div>
            )}
          </div>
        </div>

        <MethodologyDetails>
          <p>
            • 타순 탐색: 여러 출발 타순에서 2-opt(두 자리 맞바꾸기) 지역 탐색을 반복하는
            Multi-start 2-opt로 기대 득점이 가장 높은 순서를 찾습니다. 수렴 곡선은 탐색 단계별 기대 득점 변화입니다.
          </p>
          <p>
            • 기대 득점: 타순 × 주자·아웃 상태(24상태)의 7이닝 마르코프 체인으로 계산하며,
            원주 리그 7이닝 실측 wOBA 가중치·실책출루·도루/폭투 진루를 반영합니다.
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

      {/* 2. 팀 vs 팀 전력 비교 & 구단 로스터 연속성(왕조 그래프) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 bg-card border border-line/80 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Swords className="w-4 h-4 text-brand-soft" />
              팀 vs 팀 맞대결 비교
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex bg-canvas p-0.5 rounded-lg">
                {([
                  ['북원리그', '북원'],
                  ['영서리그', '영서'],
                  ['전체 리그', '전체'],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setOppLeague(val)}
                    className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors ${
                      oppLeague === val ? 'bg-brand text-white' : 'text-ink-3 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <select
                value={opponentTeam}
                onChange={(e) => {
                  setOpponentTeam(e.target.value);
                  setExtrasRequested(true);
                }}
                aria-label="상대 팀 선택"
                className="h-8 rounded-lg bg-canvas px-2.5 text-xs font-bold text-white border border-line outline-none max-w-[170px]"
              >
                {oppCandidates.map((t) => (
                  <option key={t.team} value={t.team} className="bg-card">
                    vs {t.team}
                  </option>
                ))}
              </select>
              {myBoardRow && oppBoardRow && (
                <button
                  type="button"
                  onClick={async () => {
                    const { renderMatchupPreviewCard } = await import('../shareCard');
                    const isCareer = activeYear === 'ALL';
                    const pickKeyBat = (teamName: string) => {
                      const cand = (batters || [])
                        .map((p: any) => {
                          const recs = (p.seasons || []).filter(
                            (s: any) => s.team === teamName && (isCareer || String(s.year) === activeYear)
                          );
                          if (recs.length === 0) return null;
                          const st = computeBatterStats(recs, batterBaselines);
                          return st && st.pa > 0 ? { name: p.name, st } : null;
                        })
                        .filter(Boolean) as { name: string; st: any }[];
                      cand.sort((a, b) => (b.st.pa >= 8 ? 1 : 0) - (a.st.pa >= 8 ? 1 : 0) || b.st.ops - a.st.ops);
                      return cand[0] ? `${cand[0].name} (OPS ${cand[0].st.ops.toFixed(3)})` : null;
                    };
                    const pickKeyPit = (teamName: string) => {
                      const cand = (pitchers || [])
                        .map((p: any) => {
                          const recs = (p.seasons || []).filter(
                            (s: any) => s.team === teamName && (isCareer || String(s.year) === activeYear)
                          );
                          if (recs.length === 0) return null;
                          const st = computePitcherStats(recs, eraBasis);
                          return st && st.outs > 0 ? { name: p.name, st } : null;
                        })
                        .filter(Boolean) as { name: string; st: any }[];
                      cand.sort((a, b) => b.st.outs - a.st.outs || (a.st.eraSafe ?? 99) - (b.st.eraSafe ?? 99));
                      return cand[0]
                        ? `${cand[0].name} (${formatInnings(cand[0].st.outs)}이닝 · ERA ${
                            cand[0].st.eraSafe != null ? cand[0].st.eraSafe.toFixed(2) : '—'
                          })`
                        : null;
                    };
                    const myPwr = gameMl?.teamPower?.[myBoardRow.team];
                    const oppPwr = gameMl?.teamPower?.[oppBoardRow.team];
                    const winA =
                      myPwr && oppPwr
                        ? Math.round((1 / (1 + Math.pow(10, (oppPwr.elo - myPwr.elo) / 400))) * 100)
                        : null;
                    const winB = winA != null ? Math.max(0, 100 - winA) : null;
                    const stInfo = stadiums?.[selectedStadium];
                    const park = gameMl?.parkFactors?.stadiums?.[selectedStadium];
                    const stadNote = stInfo
                      ? `${selectedStadium} · ${selectedTimeBucket}${
                          park ? ` · 득점팩터 ${park.parkFactor.toFixed(1)}` : ''
                        }`
                      : null;

                    const card = renderMatchupPreviewCard({
                      seasonLabel: activeYear === 'ALL' ? '역대 통산' : `${activeYear} 시즌`,
                      teamA: myBoardRow.team,
                      leagueA: myBoardRow.league || summary?.league || '원주 리그',
                      teamB: oppBoardRow.team,
                      leagueB: oppBoardRow.league || '원주 리그',
                      eloA: myPwr?.elo ?? null,
                      eloB: oppPwr?.elo ?? null,
                      winProbA: winA,
                      winProbB: winB,
                      srsA: myPwr?.srs ?? null,
                      srsB: oppPwr?.srs ?? null,
                      opsA: myBoardRow.teamOps ?? null,
                      opsB: oppBoardRow.teamOps ?? null,
                      eraA: myBoardRow.teamEra ?? null,
                      eraB: oppBoardRow.teamEra ?? null,
                      eraBasis,
                      keyBatterA: pickKeyBat(myBoardRow.team),
                      keyPitcherA: pickKeyPit(myBoardRow.team),
                      keyBatterB: pickKeyBat(oppBoardRow.team),
                      keyPitcherB: pickKeyPit(oppBoardRow.team),
                      stadiumNote: stadNote,
                    });
                    if (card) setPreviewCard(card);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand/15 hover:bg-brand/25 border border-brand/35 text-[11px] font-bold text-brand-soft whitespace-nowrap transition-colors"
                >
                  <Camera className="w-3 h-3" />
                  프리뷰 카드
                </button>
              )}
            </div>
          </div>

          {myBoardRow && oppBoardRow ? (() => {
            const myPwr = gameMl?.teamPower?.[myBoardRow.team];
            const oppPwr = gameMl?.teamPower?.[oppBoardRow.team];
            const eloWinA = myPwr && oppPwr ? Math.round((1 / (1 + Math.pow(10, (oppPwr.elo - myPwr.elo) / 400))) * 100) : null;
            const eloWinB = eloWinA != null ? Math.max(0, 100 - eloWinA) : null;

            return (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-extrabold border-b border-line/60 pb-2">
                  <span className="text-brand-soft truncate max-w-[44%]">{myBoardRow.team}</span>
                  <span className="text-ink-3">VS</span>
                  <span className="text-rose-400 truncate max-w-[44%] text-right">{oppBoardRow.team}</span>
                </div>

                {eloWinA != null && eloWinB != null && (
                  <div className="bg-canvas/85 border border-line/60 rounded-lg p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="text-brand-soft font-mono">예상 승률 {eloWinA}%</span>
                      <span className="text-ink-3">2008~2026 Elo (적중률 {gameMl?.eloValidation?.accuracy ?? 74.3}%)</span>
                      <span className="text-rose-400 font-mono">{eloWinB}%</span>
                    </div>
                    <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-card-2">
                      <div className="h-full bg-gradient-to-r from-brand to-sky-400 transition-all duration-500" style={{ width: `${eloWinA}%` }} />
                      <div className="h-full bg-gradient-to-r from-rose-500 to-amber-500 transition-all duration-500" style={{ width: `${eloWinB}%` }} />
                    </div>
                  </div>
                )}

                {[
                  ...(myPwr && oppPwr
                    ? [
                        { label: 'Elo 레이팅', a: myPwr.elo, b: oppPwr.elo, fmt: (v: number) => `${Math.round(v)}`, lower: false },
                        { label: '전력 보정 득실(SRS)', a: myPwr.srs, b: oppPwr.srs, fmt: (v: number) => (v >= 0 ? `+${v.toFixed(1)}` : v.toFixed(1)), lower: false },
                      ]
                    : []),
                  { label: '팀 타율', a: myBoardRow.teamAvg, b: oppBoardRow.teamAvg, fmt: formatRate, lower: false },
                  { label: '팀 OPS', a: myBoardRow.teamOps, b: oppBoardRow.teamOps, fmt: (v: number) => v.toFixed(3), lower: false },
                  {
                    label: `팀 ERA(${eraBasis}회)`,
                    a: myBoardRow.teamEra ?? 99,
                    b: oppBoardRow.teamEra ?? 99,
                    fmt: (v: number) => (v >= 90 ? '—' : v.toFixed(2)),
                    lower: true,
                  },
                  { label: 'S+·S 보유', a: myBoardRow.highTierCount, b: oppBoardRow.highTierCount, fmt: (v: number) => `${v}명`, lower: false },
                ].map((m) => {
                  const aWin = m.lower ? m.a < m.b : m.a > m.b;
                  const bWin = m.lower ? m.b < m.a : m.b > m.a;
                  return (
                    <div key={m.label} className="grid grid-cols-3 items-center text-xs bg-canvas/70 rounded-lg px-3 py-2">
                      <span className={`font-mono font-black tabular-nums ${aWin ? 'text-brand-soft' : 'text-ink-3'}`}>
                        {m.fmt(m.a)}
                      </span>
                      <span className="text-center text-[11px] text-ink-2 font-semibold">{m.label}</span>
                      <span className={`font-mono font-black text-right tabular-nums ${bWin ? 'text-rose-400' : 'text-ink-3'}`}>
                        {m.fmt(m.b)}
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })() : (
            <p className="text-xs text-ink-3 py-6 text-center">비교할 상대 팀을 선택해 주세요.</p>
          )}
        </div>

        {/* 구단 연속성(Jaccard) & 원클럽 레전드 */}
        <div className="lg:col-span-6 bg-card border border-line/80 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Users className="w-4 h-4 text-emerald-400" />
              구단 로스터 연속성 (왕조 지수)
            </h3>
            <span className="text-[11px] text-ink-3">이분 그래프 분석</span>
          </div>

          {teamContinuity && teamContinuity.series.length > 0 ? (
            <div className="space-y-2">
              <p className="text-[11px] text-ink-2">
                <strong className="text-white">{teamContinuity.team}</strong> 직전 시즌 대비 로스터 유지율 (최근 {Math.min(6, teamContinuity.series.length)}시즌)
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {teamContinuity.series.slice(-6).map(([yr, jacc, cnt]) => (
                  <div key={yr} className="bg-canvas/85 border border-line/60 rounded-lg p-2 text-center">
                    <p className="text-[11px] text-ink-3">{yr}년</p>
                    <p className="text-xs font-mono font-black text-emerald-300 tabular-nums">{Math.round(jacc * 100)}%</p>
                    <p className="text-[11px] text-ink-3">{cnt}명</p>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-ink-3">해당 팀의 연속 시즌 기록이 2년 미만입니다.</p>
          )}

          {diversifiedOneClub.length > 0 && (
            <div className="pt-2 border-t border-line/60 space-y-1.5">
              <p className="text-[11px] font-bold text-slate-300">원주 리그 대표 원클럽맨 (구단별 단일팀 최다 시즌)</p>
              <div className="flex flex-wrap gap-1.5">
                {diversifiedOneClub.map((oc) => (
                  <button
                    key={oc.id}
                    onClick={() => onOpenPlayer(oc.id, 'BATTER')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-card-2 hover:bg-white/[0.08] text-[11px] text-slate-200 transition-colors"
                  >
                    <span className="font-bold text-white">{playerNameMap.get(oc.id) || oc.id.slice(0, 6)}</span>
                    <span className="font-bold text-amber-300">{oc.seasons}시즌</span>
                    <span className="text-ink-2 truncate max-w-[100px]">{oc.team || oc.club}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 상대 스카우팅 리포트 & 구장·시간대 경기 프리뷰 */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 상대 핵심 요주의 선수 & 공략 포인트 */}
        <div className="lg:col-span-6 bg-card border border-line/80 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
              상대 스카우팅 &amp; 공략 포인트
            </h3>
            {oppBoardRow && (
              <span className="text-[11px] font-bold text-rose-300 truncate max-w-[140px]">
                {oppBoardRow.team}
              </span>
            )}
          </div>

          {opponentScouting ? (
            <div className="space-y-3">
              {!sprayAll && (
                <div className="flex items-center justify-between gap-2 bg-canvas/60 border border-line/60 rounded-lg px-3 py-1.5">
                  <span className="text-[11px] text-ink-3">경계 타자 타구 방향 시프트 팁</span>
                  <button
                    type="button"
                    disabled={sprayLoading}
                    onClick={() => setSprayRequested(true)}
                    className="text-[11px] font-bold text-sky-300 hover:text-sky-200 disabled:opacity-50 whitespace-nowrap"
                  >
                    {sprayLoading ? '불러오는 중...' : '타구 데이터 불러오기'}
                  </button>
                </div>
              )}
              <div className="space-y-2">
                {opponentScouting.topBat.map(({ player, stats, sprayTip }) => (
                  <button
                    key={player.id}
                    type="button"
                    onClick={() => onOpenPlayer(player.id, 'BATTER')}
                    className="w-full text-left bg-canvas/75 hover:bg-card-2 border border-line/60 rounded-lg px-3 py-2 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold">경계 타자</span>
                        <span className="text-xs font-extrabold text-white truncate">{player.name}</span>
                      </div>
                      <span className="text-xs font-mono font-bold text-amber-300 tabular-nums shrink-0">
                        OPS {stats.ops.toFixed(3)} ({stats.pa}타석)
                      </span>
                    </div>
                    {sprayTip && <p className="text-[11px] text-sky-300 mt-1">{sprayTip}</p>}
                  </button>
                ))}

                {opponentScouting.acePitcher && (
                  <button
                    type="button"
                    onClick={() => onOpenPlayer(opponentScouting.acePitcher!.player.id, 'PITCHER')}
                    className="w-full text-left bg-canvas/75 hover:bg-card-2 border border-line/60 rounded-lg px-3 py-2 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-bold">주력 투수</span>
                        <span className="text-xs font-extrabold text-white truncate">{opponentScouting.acePitcher.player.name}</span>
                      </div>
                      <span className="text-xs font-mono font-bold text-emerald-300 tabular-nums shrink-0">
                        {formatInnings(opponentScouting.acePitcher.stats.outs)}이닝 · ERA {opponentScouting.acePitcher.stats.eraSafe?.toFixed(2) ?? '—'}
                      </span>
                    </div>
                    {opponentScouting.aceLoad && (opponentScouting.aceLoad.avgNp != null || opponentScouting.aceLoad.shortRestPct != null) && (
                      <p className="text-[11px] text-ink-2 mt-1 font-mono">
                        {opponentScouting.aceLoad.avgNp != null
                          ? `경기당 평균 ${opponentScouting.aceLoad.avgNp.toFixed(0)}구 (최대 ${opponentScouting.aceLoad.maxNp ?? '—'}구)`
                          : '투구수 집계 전'}
                        {opponentScouting.aceLoad.shortRestPct != null
                          ? ` · 단기등판 비율 ${opponentScouting.aceLoad.shortRestPct.toFixed(0)}%`
                          : ''}
                      </p>
                    )}
                  </button>
                )}
              </div>

              {opponentScouting.oppDef && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-canvas/75 border border-line/60 rounded-lg px-3 py-2 text-[11px]">
                  <span className="text-ink-2">
                    상대 수비 프로필: 경기당 <strong className="text-white">{opponentScouting.oppDef.ePerG.toFixed(2)}실책</strong>
                    {opponentScouting.oppDef.weakPos.length > 0 ? ` · 주요 구멍 ${opponentScouting.oppDef.weakPos.join('·')}` : ''}
                  </span>
                  <span className="font-mono text-ink-3">
                    무실책 승률 {opponentScouting.oppDef.zeroErrWinPct != null ? `${opponentScouting.oppDef.zeroErrWinPct.toFixed(0)}%` : '—'} · 병살 {opponentScouting.oppDef.dpPerG.toFixed(2)}/G
                  </span>
                </div>
              )}

              <div className="bg-amber-500/5 border border-amber-500/25 rounded-lg p-3 space-y-1">
                <div className="text-[11px] font-bold text-amber-300">팀 공략 핵심 요약</div>
                {opponentScouting.tips.map((t, i) => (
                  <p key={i} className="text-[11px] text-ink-2 leading-relaxed">• {t}</p>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-ink-3 py-8 text-center">
              좌측 &lsquo;팀 vs 팀 맞대결 비교&rsquo;에서 상대 팀을 선택하면 상대 핵심 타자·투수 및 타구 시프트 공략법이 자동으로 분석됩니다.
            </p>
          )}
        </div>

        {/* 구장 · 시간대 경기 프리뷰 */}
        <div className="lg:col-span-6 bg-card border border-line/80 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-emerald-400" />
              구장 · 시간대 경기 프리뷰
            </h3>
            <span className="text-[11px] text-ink-3">1,459경기 박스스코어 실측 기반</span>
          </div>

          {(() => {
            const stadiumList = stadiums
              ? ACTIVE_STADIUMS.map((name) => stadiums[name]).filter(Boolean)
              : [];
            const activeStadium =
              (ACTIVE_STADIUMS.includes(selectedStadium as (typeof ACTIVE_STADIUMS)[number])
                ? stadiums?.[selectedStadium]
                : undefined) ||
              stadiumList[0] ||
              null;
            const activeName = activeStadium?.stadium_norm || activeStadium?.stadium || selectedStadium;
            const parkInfo = gameMl?.parkFactors?.stadiums?.[activeName];
            const timeInfo = gameMl?.parkFactors?.timeBuckets?.[selectedTimeBucket];
            const combinedPf =
              parkInfo && timeInfo
                ? ((parkInfo.parkFactor / 100) * (timeInfo.runFactor / 100) * 100).toFixed(1)
                : parkInfo
                  ? parkInfo.parkFactor.toFixed(1)
                  : null;
            const shortRest = gameMl?.restCurve?.find((r) => r.key === '1_5');
            const fullRest = gameMl?.restCurve?.find((r) => r.key === '6_8');

            return (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={activeName}
                    onChange={(e) => setSelectedStadium(e.target.value)}
                    className="bg-canvas border border-line rounded-lg px-2.5 py-2 text-xs text-white"
                  >
                    {stadiumList.map((s) => (
                      <option key={s.stadium_norm || s.stadium} value={s.stadium_norm || s.stadium}>
                        {s.stadium_norm || s.stadium} ({s.games}경기)
                      </option>
                    ))}
                  </select>

                  <div className="inline-flex bg-canvas border border-line rounded-lg p-1 gap-1">
                    {(['아침', '낮', '오후'] as const).map((tb) => (
                      <button
                        key={tb}
                        type="button"
                        onClick={() => setSelectedTimeBucket(tb)}
                        className={`flex-1 py-1 rounded-md text-xs font-bold transition-colors ${
                          selectedTimeBucket === tb ? 'bg-emerald-500 text-white' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {tb}
                      </button>
                    ))}
                  </div>
                </div>

                {activeStadium ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    <div className="bg-canvas/75 rounded-lg p-2.5">
                      <div className="text-[11px] text-ink-3">7이닝 환산 득점</div>
                      <div className="text-sm font-black font-mono text-amber-300 tabular-nums mt-0.5">
                        {activeStadium.avg_r_per_7 != null ? `${activeStadium.avg_r_per_7.toFixed(1)}점` : '—'}
                      </div>
                    </div>
                    <div className="bg-canvas/75 rounded-lg p-2.5">
                      <div className="text-[11px] text-ink-3">경기당 실책</div>
                      <div className="text-sm font-black font-mono text-rose-300 tabular-nums mt-0.5">
                        {activeStadium.e_per_game != null ? `${activeStadium.e_per_game.toFixed(1)}개` : '—'}
                      </div>
                    </div>
                    <div className="bg-canvas/75 rounded-lg p-2.5">
                      <div className="text-[11px] text-ink-3">콜드게임 비율</div>
                      <div className="text-sm font-black font-mono text-sky-300 tabular-nums mt-0.5">
                        {activeStadium.cold_pct != null ? `${activeStadium.cold_pct.toFixed(1)}%` : '—'}
                      </div>
                    </div>
                    <div className="bg-canvas/75 rounded-lg p-2.5">
                      <div className="text-[11px] text-ink-3">구장·시간 득점지수</div>
                      <div className="text-sm font-black font-mono text-emerald-300 tabular-nums mt-0.5">
                        {combinedPf ?? '100.0'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-ink-3 py-4 text-center">구장 데이터 로딩 중...</p>
                )}

                <div className="bg-canvas/75 border border-line/60 rounded-lg p-3 space-y-1.5 text-[11px] text-ink-2">
                  {activeStadium && (
                    <p>
                      <strong className="text-white">{activeName}</strong> ({selectedTimeBucket})은{' '}
                      {timeInfo ? `${selectedTimeBucket} 평균 득점 ${timeInfo.avgRuns.toFixed(1)}점(지수 ${timeInfo.runFactor.toFixed(1)})` : '표준 환경'}이며,{' '}
                      경기당 홈런 <span className="font-mono text-white">{activeStadium.hr_per_game?.toFixed(2) ?? '—'}개</span> · 비자책 비율{' '}
                      <span className="font-mono text-white">{activeStadium.unearned_pct?.toFixed(1) ?? '—'}%</span>입니다.
                    </p>
                  )}
                  {shortRest?.era7 != null && fullRest?.era7 != null && (
                    <p className="text-ink-3">
                      <Calendar className="w-3 h-3 inline mr-1 text-sky-400" />
                      투수 휴식 참고: 단기(1~5일) 휴식 등판 시 ERA <span className="font-mono text-rose-300">{shortRest.era7.toFixed(2)}</span> vs 정상(6~8일) 휴식{' '}
                      <span className="font-mono text-emerald-300">{fullRest.era7.toFixed(2)}</span>
                    </p>
                  )}
                  {gameMl?.errorAnalytics?.leagueCurve && gameMl.errorAnalytics.leagueCurve.length >= 4 && (
                    <p className="text-ink-3">
                      <Shield className="w-3 h-3 inline mr-1 text-amber-400" />
                      실책 승률 영향: 무실책 승률{' '}
                      <span className="font-mono text-emerald-300">
                        {gameMl.errorAnalytics.leagueCurve[0].winPct}%
                      </span>{' '}
                      vs 3실책+{' '}
                      <span className="font-mono text-rose-300">
                        {gameMl.errorAnalytics.leagueCurve[3].winPct}%
                      </span>
                    </p>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      </section>

      {/* 원주 7이닝 이닝별 승리 확률(Win Expectancy) & 역전 명경기 */}
      {gameMl?.winExpectancy && (
        <section className="bg-card border border-line/80 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-bold text-white">원주 7이닝 상황별 승리 확률 (Win Expectancy)</h3>
            </div>
            {gameMl.winExpectancy.validation && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-ink-3">
                {gameMl.winExpectancy.mercyStats && (
                  <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-amber-200 font-bold">
                    콜드게임 {gameMl.winExpectancy.mercyStats.mercyPct}% (4회 {gameMl.winExpectancy.mercyStats.inn4} · 5회 {gameMl.winExpectancy.mercyStats.inn5} · 6회 {gameMl.winExpectancy.mercyStats.inn6})
                  </span>
                )}
                <span>
                  실측 검증 완료 · 테스트 {gameMl.winExpectancy.validation.testStates.toLocaleString()}구간
                </span>
              </div>
            )}
          </div>

          {(() => {
            const effectiveBottom = weInning === 7 ? false : weIsBottom;
            const halfIdx = String((weInning - 1) * 2 + (effectiveBottom ? 2 : 1));
            const homeWin = gameMl.winExpectancy.table?.[halfIdx]?.[String(weDiff)] ?? 0.5;
            const homePct = Math.round(homeWin * 100);
            const awayPct = 100 - homePct;
            const mercyLockLabel =
              weInning === 7 && weDiff >= 1
                ? '7회초 종료 홈 리드 · 후공 불필요 확정'
                : (weInning === 4 && weDiff >= 10) || (weInning === 5 && weDiff >= 8) || (weInning === 6 && weDiff >= 7)
                  ? `콜드게임 확정 (${weInning}회 ${weDiff}점+)`
                  : effectiveBottom && ((weInning === 4 && weDiff <= -10) || (weInning === 5 && weDiff <= -8) || (weInning === 6 && weDiff <= -7))
                    ? `원정 콜드게임 확정 (${weInning}회말 ${Math.abs(weDiff)}점+)`
                    : null;
            return (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                <div className="lg:col-span-6 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex bg-canvas border border-line rounded-lg p-1 gap-0.5">
                      {[1, 2, 3, 4, 5, 6, 7].map((inn) => (
                        <button
                          key={inn}
                          type="button"
                          onClick={() => {
                            setWeInning(inn);
                            if (inn === 7 && weIsBottom) setWeIsBottom(false);
                          }}
                          className={`px-2 py-1 rounded text-xs font-bold font-mono transition-colors ${
                            weInning === inn ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                          }`}
                        >
                          {inn}회
                        </button>
                      ))}
                    </div>
                    <div className="inline-flex bg-canvas border border-line rounded-lg p-1 gap-0.5">
                      <button
                        type="button"
                        onClick={() => setWeIsBottom(false)}
                        className={`px-2.5 py-1 rounded text-xs font-bold transition-colors ${
                          !effectiveBottom ? 'bg-sky-500 text-white' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        초 종료
                      </button>
                      <button
                        type="button"
                        disabled={weInning === 7}
                        onClick={() => setWeIsBottom(true)}
                        className={`px-2.5 py-1 rounded text-xs font-bold transition-colors ${
                          weInning === 7
                            ? 'text-ink-3/40 cursor-not-allowed'
                            : effectiveBottom
                              ? 'bg-sky-500 text-white'
                              : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        말 종료
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-ink-2">
                      <span>홈(후공) 기준 점수차 (-10~+10 · 콜드 반영)</span>
                      <div className="flex items-center gap-1.5">
                        {mercyLockLabel && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 font-bold text-[10px]">
                            {mercyLockLabel}
                          </span>
                        )}
                        <span className="font-mono font-bold text-white">
                          {weDiff > 0 ? `홈 +${weDiff}점 리드` : weDiff < 0 ? `원정 +${Math.abs(weDiff)}점 리드` : '동점'}
                        </span>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={-10}
                      max={10}
                      step={1}
                      value={weDiff}
                      onChange={(e) => setWeDiff(Number(e.target.value))}
                      className="w-full accent-sky-400"
                    />
                  </div>

                  <div className="bg-canvas/85 border border-line/70 rounded-lg p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="text-sky-300 font-mono">홈(후공) {homePct}%</span>
                      <span className="text-[11px] text-ink-3">
                        {weInning}회{weIsBottom ? '말' : '초'} 종료 시점
                      </span>
                      <span className="text-rose-400 font-mono">원정(선공) {awayPct}%</span>
                    </div>
                    <div className="h-3 w-full rounded-full overflow-hidden flex bg-card-2">
                      <div className="h-full bg-gradient-to-r from-brand to-sky-400 transition-all duration-300" style={{ width: `${homePct}%` }} />
                      <div className="h-full bg-gradient-to-r from-rose-500 to-amber-500 transition-all duration-300" style={{ width: `${awayPct}%` }} />
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-6 space-y-1.5">
                  <p className="text-[11px] font-bold text-amber-300">원주 역대 대역전 명경기 TOP 5 (모델 추출)</p>
                  <div className="space-y-1.5">
                    {gameMl.winExpectancy.comebackTop.slice(0, 5).map((cb) => (
                      <div
                        key={cb.game_idx}
                        className="flex items-center justify-between gap-2 bg-canvas/75 border border-line/60 rounded-lg px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-white">{cb.winner}</span>
                          <span className="text-ink-3"> vs {cb.loser}</span>
                          <span className="text-ink-3 ml-1.5 font-mono">({cb.date})</span>
                        </div>
                        <div className="shrink-0 font-mono text-right">
                          <span className="text-amber-300 font-bold">{cb.score}</span>
                          <span className="text-rose-300 ml-1.5">
                            {cb.worstSpot} -{cb.worstDeficit}점 극복
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}
        </section>
      )}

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
