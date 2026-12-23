import type { Dispatch, RefObject, SetStateAction } from 'react';
import { buildBatterOutcomeProbs, type MarkovStratum, type MathForecastsData, type PlayerBoxMeta } from '../../math/mathData';
import { autoAssignBattingPositions, type FieldPosCode } from '../FieldLineupBoard';
import { autoAssignDefense, type DefenseAssignmentResult, type DefenseContext } from '../../lineupDefense';
import type { LineupBatterRow, LineupPitcherRow, LineupResult } from './lineupTypes';

export type LineupActionsParams = {
  slotCount: 9 | 10;
  lineupIds: string[];
  fieldPositions: Record<string, FieldPosCode>;
  starterPitcherId: string;
  reliefPitcherId: string;
  swapSlotIdx: number | null;
  absentIds: string[];
  result: LineupResult | null;
  roster: LineupBatterRow[];
  rosterMap: Map<string, LineupBatterRow>;
  pitcherRoster: LineupPitcherRow[];
  lineupRows: LineupBatterRow[];
  markovInfo: MarkovStratum | undefined;
  dirAlpha: number[] | undefined;
  forecasts: MathForecastsData | null;
  defenseCtx: DefenseContext | null;
  playersMetaMap: Record<string, PlayerBoxMeta> | null;
  nameOfDefensePlayer: (id: string) => string;
  computeDefensePositions: (
    ids: string[],
    spId: string | null,
    prevPos?: Record<string, FieldPosCode>
  ) => Record<string, FieldPosCode>;
  workerRef: RefObject<Worker | null>;
  workerReqIdRef: RefObject<number>;
  setLineupIds: Dispatch<SetStateAction<string[]>>;
  setFieldPositions: Dispatch<SetStateAction<Record<string, FieldPosCode>>>;
  setStarterPitcherId: Dispatch<SetStateAction<string>>;
  setReliefPitcherId: Dispatch<SetStateAction<string>>;
  setSwapSlotIdx: Dispatch<SetStateAction<number | null>>;
  setAbsentIds: Dispatch<SetStateAction<string[]>>;
  setResult: Dispatch<SetStateAction<LineupResult | null>>;
  setAssignSummary: Dispatch<SetStateAction<DefenseAssignmentResult | null>>;
  setRunning: Dispatch<SetStateAction<boolean>>;
  setWorkerError: Dispatch<SetStateAction<string | null>>;
};

/**
 * 타순·수비 편집 동작 모음: 자리 이동/교체·포지션 배정·결석 처리·자동 배정·최적 타순 탐색(워커).
 * 상태는 부모(LineupOptimizerPanel)가 소유하고, 이 훅은 동작만 돌려준다.
 */
export function useLineupActions({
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
}: LineupActionsParams) {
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

  const sortRosterForFill = (rows: LineupBatterRow[]) =>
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
    const availableRoster = roster.filter((r) => !nextAbsent.includes(r.player.id));
    const target = Math.min(slotCount, availableRoster.length);
    const nextIds = lineupIds
      .filter((id) => id !== playerId && rosterMap.has(id) && !nextAbsent.includes(id))
      .slice(0, target);
    if (isAbsent && nextIds.length < target && rosterMap.has(playerId)) {
      nextIds.push(playerId);
    }
    if (nextIds.length < target) {
      const fillPool = sortRosterForFill(availableRoster.filter((r) => !nextIds.includes(r.player.id)));
      for (const r of fillPool) {
        if (nextIds.length >= target) break;
        nextIds.push(r.player.id);
      }
    }
    const basePos: Record<string, FieldPosCode> = {};
    for (const id of nextIds) if (fieldPositions[id]) basePos[id] = fieldPositions[id];
    let spId = starterPitcherId || pitcherRoster[0]?.player?.id || '';
    if (spId === playerId) {
      spId = pitcherRoster.find((p) => p.player.id !== playerId)?.player?.id || '';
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

    const probs = lineupRows.map((r) => {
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

    const sbRates = lineupRows.map((r) => {
      const onb = Math.max(0, (r.stats.h || 0) - (r.stats.hr || 0) + (r.stats.bb || 0) + (r.stats.hbp || 0));
      return Math.min(0.65, ((r.stats.sb || 0) + sbLg * 25) / (onb + 25));
    });
    const csRates = lineupRows.map((r) => {
      const onb = Math.max(0, (r.stats.h || 0) - (r.stats.hr || 0) + (r.stats.bb || 0) + (r.stats.hbp || 0));
      return Math.min(0.12, ((r.stats.cs || 0) + csPrior * 25) / (onb + 25));
    });
    const obps = lineupRows.map((r) => r.stats.obp || 0);
    const opss = lineupRows.map((r) => r.stats.ops || 0);

    try {
      let worker = workerRef.current;
      if (!worker) {
        worker = new Worker(new URL('../../math/markovLineupWorker.ts', import.meta.url), { type: 'module' });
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

  return {
    moveSlot,
    replaceSlot,
    setBatterFieldPos,
    assignFieldBatter,
    assignPitcher,
    swapFieldPositions,
    swapSlots,
    handleSlotTap,
    sortRosterForFill,
    toggleAbsent,
    autoAssignAll,
    runOptimizer,
    applyBestOrder
  };
}
