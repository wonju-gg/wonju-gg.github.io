import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { LineupDefenseData, PlayerBoxMeta } from '../../math/mathData';
import { autoAssignBattingPositions, BATTING_POS_CODES, type FieldPosCode } from '../FieldLineupBoard';
import { buildDefaultStarters, type DefenseAssignmentResult } from '../../lineupDefense';
import { lineupStorageKey, readSavedLineup, type LineupBatterRow, type LineupPitcherRow, type LineupResult } from './lineupTypes';

export type LineupAutoResetParams = {
  summary: any;
  activeYear: string;
  slotCount: 9 | 10;
  defenseLoaded: boolean;
  resetNonce: number;
  roster: LineupBatterRow[];
  rosterMap: Map<string, LineupBatterRow>;
  lineupDefense: LineupDefenseData | null;
  playersMetaMap: Record<string, PlayerBoxMeta> | null;
  lineupIds: string[];
  starterPitcherId: string;
  computeDefensePositions: (
    ids: string[],
    spId: string | null,
    prevPos?: Record<string, FieldPosCode>
  ) => Record<string, FieldPosCode>;
  skipSaveSigRef: RefObject<string | null>;
  setLineupIds: Dispatch<SetStateAction<string[]>>;
  setFieldPositions: Dispatch<SetStateAction<Record<string, FieldPosCode>>>;
  setStarterPitcherId: Dispatch<SetStateAction<string>>;
  setReliefPitcherId: Dispatch<SetStateAction<string>>;
  setAbsentIds: Dispatch<SetStateAction<string[]>>;
  setLineupCtx: Dispatch<SetStateAction<string>>;
  setResult: Dispatch<SetStateAction<LineupResult | null>>;
  setAssignSummary: Dispatch<SetStateAction<DefenseAssignmentResult | null>>;
  setSwapSlotIdx: Dispatch<SetStateAction<number | null>>;
};

/**
 * 팀·연도·타순 인원이 바뀌면 오더지를 초기화한다.
 * ⓪ 저장해 둔 감독님 오더지 복원 → ① 박스스코어 주전 기본 라인업 → ② 기존 자동 배정 폴백.
 * 같은 팀·연도에서 기간(1yr↔2yr)만 바꿀 때는 사용자 수정을 유지한다.
 */
export function useLineupAutoReset({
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
}: LineupAutoResetParams): void {
  const prevCtxRef = useRef('');
  const prevResetRef = useRef(0);

  useEffect(() => {
    const ctxBase = `${summary?.team || ''}::${activeYear}`;
    const ctxKey = `${ctxBase}::${slotCount}::${defenseLoaded ? 'def' : 'nodef'}`;
    const ctxChanged = prevCtxRef.current !== ctxKey;
    prevCtxRef.current = ctxKey;
    const forceDefault = prevResetRef.current !== resetNonce;
    prevResetRef.current = resetNonce;

    const sorted = [...roster].sort(
      (a, b) =>
        (a.isPrevOnly ? 1 : 0) - (b.isPrevOnly ? 1 : 0) ||
        b.stats.pa - a.stats.pa ||
        b.stats.ops - a.stats.ops,
    );
    const count = Math.min(slotCount, sorted.length);

    const pitcherRoster: LineupPitcherRow[] = summary?.pitcherRoster || [];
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
        const available = sorted.filter((r) => !absentSet.has(r.player.id));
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
          saved.starterPitcherId && pitcherRoster.some((p) => p.player.id === saved.starterPitcherId)
            ? saved.starterPitcherId
            : defaultSpId;
        const rpId =
          saved.reliefPitcherId && pitcherRoster.some((p) => p.player.id === saved.reliefPitcherId)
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
        if (def.pitcherId && pitcherRoster.some((p) => p.player.id === def.pitcherId)) {
          spId = def.pitcherId;
        }
      } else {
        initIds = sorted.slice(0, count).map((r) => r.player.id);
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
}
