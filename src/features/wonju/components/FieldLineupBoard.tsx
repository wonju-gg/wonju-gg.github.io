import { useMemo, useState } from 'react';
import { LayoutGrid, Map as MapIcon, RefreshCw, Search, Shield, Sparkles, UserCheck } from 'lucide-react';
import { formatInnings, formatRate } from '../domain';
import type { GameMlInsightsData, PlayerBoxMeta } from '../math/mathData';
import {
  buildDefenseRiskHints,
  type DefenseAssignmentResult,
  type DefenseContext,
  type DefenseRiskHint,
} from '../lineupDefense';
import { HelpTip, TierBadge } from './Shared';

export type FieldPosCode = 'P' | 'C' | '1B' | '2B' | '3B' | 'SS' | 'LF' | 'CF' | 'RF' | 'DH';
export type GroundSlotKey = FieldPosCode | 'RP';

export const FIELD_POS_META: Record<
  GroundSlotKey,
  { short: string; label: string; rawKeys: string[]; xPct: number; yPct: number; isPitcher?: boolean }
> = {
  CF: { short: '중', label: '중견수', rawKeys: ['중'], xPct: 50, yPct: 12 },
  LF: { short: '좌', label: '좌익수', rawKeys: ['좌'], xPct: 19, yPct: 26 },
  RF: { short: '우', label: '우익수', rawKeys: ['우'], xPct: 81, yPct: 26 },
  SS: { short: '유', label: '유격수', rawKeys: ['유'], xPct: 32, yPct: 43 },
  '2B': { short: '2루', label: '2루수', rawKeys: ['二', '이'], xPct: 68, yPct: 43 },
  '3B': { short: '3루', label: '3루수', rawKeys: ['三', '삼'], xPct: 16, yPct: 61 },
  P: { short: '선발', label: '선발 투수', rawKeys: ['투'], xPct: 50, yPct: 58, isPitcher: true },
  '1B': { short: '1루', label: '1루수', rawKeys: ['一', '일'], xPct: 84, yPct: 61 },
  C: { short: '포', label: '포수', rawKeys: ['포'], xPct: 50, yPct: 76 },
  DH: { short: '지명', label: '지명타자', rawKeys: ['지'], xPct: 22, yPct: 90 },
  RP: { short: '계투', label: '중간 계투', rawKeys: ['투'], xPct: 78, yPct: 90, isPitcher: true },
};

function formatCompactIp(outs: number): string {
  return formatInnings(outs).replace(' 1/3', '⅓').replace(' 2/3', '⅔');
}

export const BATTING_POS_CODES: FieldPosCode[] = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH', 'P'];

const RAW_TO_POS: Record<string, FieldPosCode> = {
  포: 'C',
  一: '1B',
  일: '1B',
  二: '2B',
  이: '2B',
  三: '3B',
  삼: '3B',
  유: 'SS',
  좌: 'LF',
  중: 'CF',
  우: 'RF',
  지: 'DH',
  투: 'P',
};

export function getPlayerPosCount(meta: PlayerBoxMeta | undefined, pos: GroundSlotKey): number {
  if (!meta) return 0;
  const src = meta.pos_starts || meta.pos_all || {};
  const keys = FIELD_POS_META[pos].rawKeys;
  let total = 0;
  for (const k of keys) total += Number(src[k] || 0);
  return total;
}

export function getPlayerTopPosLabel(meta: PlayerBoxMeta | undefined): string | null {
  if (!meta) return null;
  const src = meta.pos_starts || meta.pos_all || {};
  const entries = Object.entries(src).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return null;
  const code = RAW_TO_POS[entries[0][0]];
  return code ? `${FIELD_POS_META[code].short}(${entries[0][1]})` : null;
}

export function autoAssignBattingPositions(
  lineupIds: string[],
  playersMetaMap: Record<string, PlayerBoxMeta> | null,
  slotCount: 9 | 10,
  starterPitcherId: string | null
): Record<string, FieldPosCode> {
  const poolOrder: FieldPosCode[] =
    slotCount === 10
      ? ['C', 'SS', '2B', '3B', '1B', 'CF', 'LF', 'RF', 'DH', 'P']
      : starterPitcherId && lineupIds.includes(starterPitcherId)
        ? ['P', 'C', 'SS', '2B', '3B', '1B', 'CF', 'LF', 'RF']
        : ['C', 'SS', '2B', '3B', '1B', 'CF', 'LF', 'RF', 'DH'];

  const assigned: Record<string, FieldPosCode> = {};
  const usedPos = new Set<FieldPosCode>();

  if (starterPitcherId && lineupIds.includes(starterPitcherId)) {
    assigned[starterPitcherId] = 'P';
    usedPos.add('P');
  }

  // Score (player, pos) pairs from boxscore defensive starts
  const pairs: { id: string; pos: FieldPosCode; score: number }[] = [];
  for (const id of lineupIds) {
    if (assigned[id]) continue;
    const meta = playersMetaMap?.[id];
    for (const pos of poolOrder) {
      if (usedPos.has(pos)) continue;
      const cnt = getPlayerPosCount(meta, pos);
      if (cnt > 0) pairs.push({ id, pos, score: cnt });
    }
  }
  pairs.sort((a, b) => b.score - a.score);

  for (const p of pairs) {
    if (assigned[p.id] || usedPos.has(p.pos)) continue;
    assigned[p.id] = p.pos;
    usedPos.add(p.pos);
  }

  // Fill remaining batters cleanly
  for (const id of lineupIds) {
    if (assigned[id]) continue;
    const fallback = poolOrder.find((p) => !usedPos.has(p)) || 'DH';
    assigned[id] = fallback;
    usedPos.add(fallback);
  }

  return assigned;
}

interface FieldLineupBoardProps {
  roster: any[];
  pitcherRoster: any[];
  lineupIds: string[];
  lineupRows: any[];
  slotCount: 9 | 10;
  fieldPositions: Record<string, FieldPosCode>;
  starterPitcherId: string;
  reliefPitcherId: string;
  playersMetaMap: Record<string, PlayerBoxMeta> | null;
  activeYear: string;
  statWindow: '2yr' | '1yr';
  eraBasis: number;
  errorAnalytics?: GameMlInsightsData['errorAnalytics'] | null;
  activeStadiumName?: string;
  stadiumErrorPerGame?: number | null;
  defenseCtx?: DefenseContext | null;
  assignSummary?: DefenseAssignmentResult | null;
  absentIds?: string[];
  onAssignFieldBatter: (pos: FieldPosCode, playerId: string) => void;
  onAssignPitcher: (role: 'P' | 'RP', playerId: string) => void;
  onSwapFieldPositions: (posA: FieldPosCode, posB: FieldPosCode) => void;
  onAutoAssignAll: () => void;
  onOpenPlayer?: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}

export function FieldLineupBoard({
  roster,
  pitcherRoster,
  lineupIds,
  lineupRows,
  slotCount,
  fieldPositions,
  starterPitcherId,
  reliefPitcherId,
  playersMetaMap,
  activeYear,
  statWindow,
  eraBasis,
  errorAnalytics,
  activeStadiumName,
  stadiumErrorPerGame,
  defenseCtx,
  assignSummary,
  absentIds = [],
  onAssignFieldBatter,
  onAssignPitcher,
  onSwapFieldPositions,
  onAutoAssignAll,
  onOpenPlayer,
}: FieldLineupBoardProps) {
  const [selectedPos, setSelectedPos] = useState<GroundSlotKey>('SS');
  const [pickedPlayer, setPickedPlayer] = useState<{ id: string; kind: 'BATTER' | 'PITCHER' } | null>(null);
  const [searchText, setSearchText] = useState('');
  const [dragPos, setDragPos] = useState<GroundSlotKey | null>(null);
  /** 탭→탭 자동 맞바꾸기: 먼저 탭한 포지션 */
  const [swapPos, setSwapPos] = useState<GroundSlotKey | null>(null);
  const [boardView, setBoardView] = useState<'ground' | 'cards'>('ground');

  const lineupIdxMap = useMemo(() => {
    const m = new Map<string, number>();
    lineupIds.forEach((id, i) => m.set(id, i));
    return m;
  }, [lineupIds]);

  const posToBatter = useMemo(() => {
    const m = new Map<FieldPosCode, { row: any; order: number }>();
    lineupRows.forEach((row, idx) => {
      const pos = fieldPositions[row.player.id];
      if (pos && !m.has(pos)) m.set(pos, { row, order: idx + 1 });
    });
    return m;
  }, [fieldPositions, lineupRows]);

  const pitcherMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const p of pitcherRoster) m.set(p.player.id, p);
    return m;
  }, [pitcherRoster]);

  const defenseNameOf = (id: string) => {
    const row = lineupRows.find((r: any) => r.player.id === id);
    if (row?.player?.name) return row.player.name;
    const r2 = roster.find((r: any) => r.player.id === id);
    return r2?.player?.name || id;
  };

  const defenseRiskHints = useMemo(
    () => buildDefenseRiskHints(lineupIds, fieldPositions, defenseCtx, defenseNameOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lineupIds, fieldPositions, defenseCtx, lineupRows, roster],
  );

  // 선택한 포지션의 선수를 추천 목록 맨 위로
  const selectedPosPlayerId =
    selectedPos === 'P' || selectedPos === 'RP' ? null : posToBatter.get(selectedPos)?.row?.player?.id || null;
  const orderedRiskHints = selectedPosPlayerId
    ? [...defenseRiskHints].sort(
        (a, b) => Number(b.id === selectedPosPlayerId) - Number(a.id === selectedPosPlayerId),
      )
    : defenseRiskHints;
  const riskHintByPos = useMemo(() => {
    const m = new Map<string, DefenseRiskHint>();
    for (const h of defenseRiskHints) m.set(h.pos, h);
    return m;
  }, [defenseRiskHints]);

  const starterPit = pitcherMap.get(starterPitcherId) || null;
  const reliefPit = pitcherMap.get(reliefPitcherId) || null;

  const isPitcherSlot = selectedPos === 'P' || selectedPos === 'RP';
  const selectedMeta = FIELD_POS_META[selectedPos];
  const selectedCurrentAssignee = useMemo(() => {
    if (selectedPos === 'P') return starterPit?.player.name || posToBatter.get('P')?.row.player.name || '선발 미정';
    if (selectedPos === 'RP') return reliefPit?.player.name || '계투 미정';
    return posToBatter.get(selectedPos)?.row.player.name || '빈 포지션';
  }, [selectedPos, starterPit, reliefPit, posToBatter]);

  // Candidate list for the right-side quick picker
  const candidateBatters = useMemo(() => {
    if (isPitcherSlot) return [];
    const q = searchText.trim().toLowerCase();
    const list = roster.filter((r) => {
      if (absentIds.includes(r.player.id)) return false;
      if (!q) return true;
      const nm = String(r.player.name || '').toLowerCase();
      const bn = r.player.backNumber != null ? String(r.player.backNumber) : '';
      return nm.includes(q) || bn.includes(q);
    });
    return [...list].sort((a, b) => {
      const expA = getPlayerPosCount(playersMetaMap?.[a.player.id], selectedPos);
      const expB = getPlayerPosCount(playersMetaMap?.[b.player.id], selectedPos);
      if ((expB > 0 ? 1 : 0) !== (expA > 0 ? 1 : 0)) return expB > 0 ? 1 : -1;
      if (expB !== expA) return expB - expA;
      return b.stats.ops - a.stats.ops;
    });
  }, [absentIds, isPitcherSlot, playersMetaMap, roster, searchText, selectedPos]);

  const candidatePitchers = useMemo(() => {
    if (!isPitcherSlot) return [];
    const q = searchText.trim().toLowerCase();
    return pitcherRoster.filter((r) => {
      if (absentIds.includes(r.player.id)) return false;
      if (!q) return true;
      const nm = String(r.player.name || '').toLowerCase();
      const bn = r.player.backNumber != null ? String(r.player.backNumber) : '';
      return nm.includes(q) || bn.includes(q);
    });
  }, [absentIds, isPitcherSlot, pitcherRoster, searchText]);

  const isBatterFieldPos = (pos: GroundSlotKey): pos is FieldPosCode => pos !== 'P' && pos !== 'RP';

  const handleFieldNodeClick = (pos: GroundSlotKey) => {
    if (pickedPlayer) {
      if (pos === 'P' || pos === 'RP') {
        onAssignPitcher(pos, pickedPlayer.id);
        setPickedPlayer(null);
        setSwapPos(null);
        setSelectedPos(pos);
        return;
      }
      if (pickedPlayer.kind === 'BATTER') {
        onAssignFieldBatter(pos, pickedPlayer.id);
        setPickedPlayer(null);
        setSwapPos(null);
        setSelectedPos(pos);
        return;
      }
    }
    // 탭 → 탭 자동 맞바꾸기 (그라운드 선수 두 명)
    if (swapPos !== null && swapPos !== pos) {
      if (isBatterFieldPos(swapPos) && isBatterFieldPos(pos)) {
        onSwapFieldPositions(swapPos, pos);
        setSwapPos(null);
        setSelectedPos(pos);
        return;
      }
      // 투수 자리는 선택만 한다
      setSwapPos(null);
      setSelectedPos(pos);
      return;
    }
    if (swapPos === pos) {
      setSwapPos(null);
      setSelectedPos(pos);
      return;
    }
    const hasBatter = isBatterFieldPos(pos) && posToBatter.has(pos);
    setSelectedPos(pos);
    setPickedPlayer(null);
    if (hasBatter) setSwapPos(pos);
  };

  const getSlotDisplay = (pos: GroundSlotKey) => {
    const meta = FIELD_POS_META[pos];
    const isP = pos === 'P';
    const isRP = pos === 'RP';
    const pitEntry = isP ? starterPit : isRP ? reliefPit : null;
    const batEntry = !isP && !isRP ? posToBatter.get(pos) : pos === 'P' ? posToBatter.get('P') : null;

    const displayName = isP
      ? pitEntry?.player.name || batEntry?.row.player.name || '미정'
      : isRP
        ? pitEntry?.player.name || '미정'
        : batEntry?.row.player.name || '빈 자리';

    const subText = isP
      ? pitEntry
        ? pitEntry.stats.outs > 0
          ? `${formatCompactIp(pitEntry.stats.outs)}회 · ${pitEntry.stats.eraSafe != null ? pitEntry.stats.eraSafe.toFixed(2) : '—'}`
          : '야수 등판'
        : '터치 선택'
      : isRP
        ? pitEntry
          ? pitEntry.stats.outs > 0
            ? `${formatCompactIp(pitEntry.stats.outs)}회 · ${pitEntry.stats.eraSafe != null ? pitEntry.stats.eraSafe.toFixed(2) : '—'}`
            : '야수 등판'
          : '터치 선택'
        : batEntry
          ? `${batEntry.order}번 · ${batEntry.row.stats.ops.toFixed(3)}`
          : '터치 배치';

    return { meta, isP, isRP, pitEntry, batEntry, displayName, subText };
  };

  const renderNode = (pos: GroundSlotKey) => {
    const isSelected = selectedPos === pos;
    const isSwapSource = swapPos === pos;
    const isSwapTarget = swapPos !== null && swapPos !== pos && isBatterFieldPos(pos);
    const { meta, isP, isRP, batEntry, displayName, subText } = getSlotDisplay(pos);
    const riskHint = riskHintByPos.get(pos);

    const canDropHere =
      pickedPlayer &&
      (isP || isRP || pickedPlayer.kind === 'BATTER');

    return (
      <button
        key={pos}
        type="button"
        draggable={pos !== 'RP'}
        onDragStart={() => setDragPos(pos)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const droppedId = e.dataTransfer.getData('text/wonju-player-id');
          const droppedKind = e.dataTransfer.getData('text/wonju-player-kind');
          if (droppedId) {
            if (pos === 'P' || pos === 'RP') {
              onAssignPitcher(pos, droppedId);
            } else if (droppedKind !== 'PITCHER') {
              onAssignFieldBatter(pos as FieldPosCode, droppedId);
            }
            setDragPos(null);
            return;
          }
          if (dragPos && dragPos !== pos && dragPos !== 'RP' && pos !== 'RP') {
            onSwapFieldPositions(dragPos as FieldPosCode, pos as FieldPosCode);
          }
          setDragPos(null);
        }}
        onClick={() => handleFieldNodeClick(pos)}
        style={{ left: `${meta.xPct}%`, top: `${meta.yPct}%`, transform: 'translate(-50%, -50%)' }}
        className={`absolute z-10 min-w-[78px] sm:min-w-[100px] rounded-xl px-2 py-1 text-center transition-all shadow-lg border backdrop-blur-sm ${
          isSwapSource
            ? 'z-20 bg-amber-400 text-canvas border-white ring-2 ring-amber-300/80 scale-105'
            : isSelected
              ? 'z-20 bg-amber-400 text-canvas border-white ring-2 ring-amber-300/70 scale-105'
              : canDropHere || isSwapTarget
                ? 'bg-emerald-500/25 text-white border-emerald-400 ring-2 ring-emerald-400/50 animate-pulse'
                : isP
                  ? 'bg-sky-950/92 text-white border-sky-400/70 hover:border-sky-300'
                  : isRP
                    ? 'bg-emerald-950/92 text-white border-emerald-400/70 hover:border-emerald-300'
                    : pos === 'DH'
                      ? 'bg-violet-950/92 text-white border-violet-400/60 hover:border-violet-300'
                      : batEntry
                        ? 'bg-[#111827]/92 text-white border-slate-400/45 hover:border-amber-300'
                        : 'bg-canvas/80 text-slate-300 border-dashed border-slate-500/60 hover:border-amber-300'
        }`}
      >
        <div className="flex items-center justify-center gap-1 whitespace-nowrap">
          <span
            className={`px-1 py-0.2 rounded text-[9px] sm:text-[10px] font-black leading-tight shrink-0 ${
              isSelected
                ? 'bg-canvas text-amber-300'
                : isP
                  ? 'bg-sky-500/25 text-sky-300'
                  : isRP
                    ? 'bg-emerald-500/25 text-emerald-300'
                    : pos === 'DH'
                      ? 'bg-violet-500/25 text-violet-300'
                      : 'bg-amber-400/20 text-amber-300'
            }`}
          >
            {meta.short}
          </span>
          <span className="text-[11px] sm:text-xs font-extrabold whitespace-nowrap">
            {displayName}
          </span>
          {riskHint && (
            <span
              title={`추정 실책 ${riskHint.ePerG.toFixed(2)}/G (리그 ${riskHint.lg.toFixed(2)}) · P(λ>μ) ${(riskHint.postProb * 100).toFixed(0)}% · p=${riskHint.pValue.toFixed(3)}`}
              className={`px-1 rounded text-[9px] font-black leading-tight shrink-0 ${
                riskHint.level === 'high' ? 'bg-rose-500/35 text-rose-100' : 'bg-amber-500/30 text-amber-100'
              }`}
            >
              ⚠
            </span>
          )}
        </div>
        <div
          className={`text-[9.5px] sm:text-[10px] font-mono tabular-nums whitespace-nowrap mt-0.5 ${
            isSelected ? 'text-canvas/85 font-bold' : 'text-slate-300'
          }`}
        >
          {subText}
        </div>
      </button>
    );
  };

  const visibleFieldKeys: GroundSlotKey[] = [
    'CF',
    'LF',
    'RF',
    'SS',
    '2B',
    '3B',
    '1B',
    'P',
    'C',
    ...(slotCount === 10 || posToBatter.has('DH') ? (['DH'] as GroundSlotKey[]) : []),
    'RP',
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      {/* 좌측: 인터랙티브 야구 그라운드 오더지 */}
      <div className="lg:col-span-7 bg-canvas/85 border border-line/70 rounded-xl p-2.5 sm:p-4 flex flex-col justify-between space-y-2.5">
        <div className="space-y-2 sm:flex sm:items-center sm:justify-between sm:gap-2 sm:space-y-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="text-xs sm:text-sm font-extrabold text-white whitespace-nowrap">그라운드 선발 오더지</span>
            <span className="text-[11px] text-ink-3 hidden sm:inline whitespace-nowrap" title="선수 두 명을 차례로 탭하면 자리를 바꿔요">
              · 두 명 탭해 자리 바꾸기
            </span>
          </div>

          <div className="w-full sm:w-auto space-y-2 sm:space-y-0 sm:flex sm:items-center sm:gap-1.5">
            <div
              className="grid grid-cols-2 gap-1 sm:inline-flex sm:gap-1 bg-card-2/70 border border-line/70 rounded-xl p-1 w-full sm:w-auto shrink-0"
              role="tablist"
              aria-label="오더지 보기 방식"
            >
              <button
                type="button"
                role="tab"
                aria-selected={boardView === 'ground'}
                onClick={() => setBoardView('ground')}
                className={`min-h-[44px] sm:min-h-0 sm:py-1.5 inline-flex items-center justify-center gap-1 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  boardView === 'ground' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5 shrink-0" />
                그라운드
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={boardView === 'cards'}
                onClick={() => setBoardView('cards')}
                className={`min-h-[44px] sm:min-h-0 sm:py-1.5 inline-flex items-center justify-center gap-1 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  boardView === 'cards' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                포지션 표
              </button>
            </div>

            <div className="flex w-full sm:w-auto items-center gap-2 sm:gap-1.5">
              <button
                type="button"
                onClick={onAutoAssignAll}
                className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 sm:py-1 inline-flex items-center justify-center gap-1 px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-xs font-bold text-emerald-200 whitespace-nowrap transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                {defenseCtx ? '실책 최소화 자동 배정' : '자동 배정'}
              </button>
              <HelpTip
                align="right"
                className="shrink-0"
                buttonClassName="w-10 h-10 sm:w-7 sm:h-7 sm:-m-1.5"
                dotClassName="w-10 h-10 text-sm sm:w-4 sm:h-4 sm:text-[10px]"
                text="박스스코어 포지션 선발 경험 + ROE(실책출루)에서 귀속한 추정 실책율을 함께 점수화해 9/10개 포지션을 최적으로 다시 배정합니다. 실책율은 포지션별 Gamma-Poisson EB(사전 경기수 K_pos)로 수축하고, 목적함수는 EDRS(기대 실점 절감, 실점 단위) = −R_per_E × (λ̂ − μ_pos) × 기회 기반 노출량 + 약한 경험 안정화 항입니다."
              />
            </div>
          </div>
        </div>

        {boardView === 'ground' ? (
          /* Baseball Diamond Canvas — taller 10/11 aspect on mobile so names never truncate */
          <div className="relative w-full aspect-[10/11] sm:aspect-[16/11] rounded-2xl overflow-hidden border border-emerald-500/25 bg-[#0a1b14] select-none">
            <svg viewBox="0 0 400 330" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
              <defs>
                <radialGradient id="fieldGrass" cx="50%" cy="80%" r="82%">
                  <stop offset="0%" stopColor="#14532d" stopOpacity="0.95" />
                  <stop offset="65%" stopColor="#0f3f24" stopOpacity="0.92" />
                  <stop offset="100%" stopColor="#071a11" stopOpacity="1" />
                </radialGradient>
              </defs>
              <rect width="400" height="330" fill="url(#fieldGrass)" />

              {/* Outfield warning track arc */}
              <path
                d="M 24 248 Q 200 -24 376 248"
                fill="none"
                stroke="rgba(217, 119, 6, 0.25)"
                strokeWidth="12"
              />
              <path
                d="M 28 250 Q 200 -16 372 250"
                fill="none"
                stroke="rgba(148, 163, 184, 0.25)"
                strokeWidth="1.5"
              />

              {/* Foul lines */}
              <line x1="200" y1="264" x2="32" y2="110" stroke="rgba(255,255,255,0.18)" strokeWidth="1.2" />
              <line x1="200" y1="264" x2="368" y2="110" stroke="rgba(255,255,255,0.18)" strokeWidth="1.2" />

              {/* Infield dirt arc & diamond */}
              <path
                d="M 98 188 Q 200 98 302 188 L 200 266 Z"
                fill="rgba(146, 64, 14, 0.35)"
                stroke="rgba(217, 119, 6, 0.35)"
                strokeWidth="1"
              />
              <polygon
                points="200,132 284,196 200,258 116,196"
                fill="rgba(16, 85, 48, 0.55)"
                stroke="rgba(255,255,255,0.28)"
                strokeWidth="1.2"
              />

              {/* Bases + Mound */}
              <rect x="195" y="127" width="10" height="10" fill="#f8fafc" opacity="0.85" transform="rotate(45 200 132)" />
              <rect x="279" y="191" width="10" height="10" fill="#f8fafc" opacity="0.85" transform="rotate(45 284 196)" />
              <rect x="111" y="191" width="10" height="10" fill="#f8fafc" opacity="0.85" transform="rotate(45 116 196)" />
              <polygon points="200,264 194,258 194,253 206,253 206,258" fill="#f8fafc" opacity="0.9" />
              <circle cx="200" cy="195" r="13" fill="rgba(146, 64, 14, 0.55)" stroke="rgba(255,255,255,0.25)" strokeWidth="1" />
            </svg>

            {visibleFieldKeys.map((k) => renderNode(k))}
          </div>
        ) : (
          /* Mobile-friendly Position Card Grid (zero clipping, full info) */
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {visibleFieldKeys.map((pos) => {
              const isSelected = selectedPos === pos;
              const isSwapSource = swapPos === pos;
              const isSwapTarget = swapPos !== null && swapPos !== pos && isBatterFieldPos(pos);
              const { meta, isP, isRP, pitEntry, batEntry, displayName } = getSlotDisplay(pos);
              const tier = isP || isRP ? pitEntry?.tier : batEntry?.row.tier;
              const cardRisk = riskHintByPos.get(pos);
              const detailText = isP || isRP
                ? pitEntry
                  ? pitEntry.stats.outs > 0
                    ? `${formatCompactIp(pitEntry.stats.outs)}이닝 · ERA ${pitEntry.stats.eraSafe != null ? pitEntry.stats.eraSafe.toFixed(2) : '—'}`
                    : '야수 등판'
                  : '미배정 · 터치해 선택'
                : batEntry
                  ? `${batEntry.order}번 타자 · OPS ${batEntry.row.stats.ops.toFixed(3)}`
                  : '빈 포지션 · 터치해 배치';

              return (
                <button
                  key={pos}
                  type="button"
                  onClick={() => handleFieldNodeClick(pos)}
                  className={`rounded-xl p-2.5 text-left border transition-all ${
                    isSwapSource
                      ? 'bg-amber-400/25 border-amber-300 ring-2 ring-amber-300/70'
                      : isSwapTarget
                        ? 'bg-emerald-500/15 border-emerald-400 ring-1 ring-emerald-400/60'
                        : isSelected
                          ? 'bg-amber-400/15 border-amber-400 ring-1 ring-amber-400/60'
                          : cardRisk
                            ? 'bg-rose-500/10 border-rose-400/45 hover:border-amber-400/50'
                            : 'bg-card border-line/70 hover:border-amber-400/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-black whitespace-nowrap ${
                        isP
                          ? 'bg-sky-500/20 text-sky-300'
                          : isRP
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : pos === 'DH'
                              ? 'bg-violet-500/20 text-violet-300'
                              : 'bg-amber-400/20 text-amber-300'
                      }`}
                    >
                      {meta.label}
                    </span>
                    {tier && <TierBadge tier={tier} size="sm" />}
                  </div>
                  <p className="text-sm font-black text-white mt-1.5 whitespace-nowrap">
                    {displayName}
                    {cardRisk && (
                      <span
                        title={`추정 실책 ${cardRisk.ePerG.toFixed(2)}/G (리그 ${cardRisk.lg.toFixed(2)}) · P(λ>μ) ${(cardRisk.postProb * 100).toFixed(0)}% · p=${cardRisk.pValue.toFixed(3)}`}
                        className="ml-1 text-amber-300 text-xs align-middle"
                      >
                        ⚠
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] font-mono text-ink-2 mt-0.5 tabular-nums">
                    {detailText}
                  </p>
                </button>
              );
            })}
          </div>
        )}

        {swapPos && isBatterFieldPos(swapPos) ? (
          <div
            role="status"
            data-ground-swap-banner
            className="flex items-center justify-between gap-2 rounded-lg border border-amber-400/70 bg-amber-400/15 px-3 py-2 text-xs"
          >
            <span className="min-w-0 truncate font-black text-amber-100">
              <span className="text-amber-300">{posToBatter.get(swapPos)?.row.player.name || '선수'}</span> 선택됨 · 바꿀 선수를 탭하세요
            </span>
            <button
              type="button"
              onClick={() => setSwapPos(null)}
              className="shrink-0 min-h-[36px] px-3 rounded-lg bg-card-2 border border-line/70 text-xs font-bold text-white"
            >
              취소
            </button>
          </div>
        ) : pickedPlayer ? (
          <div
            role="status"
            data-ground-swap-banner
            className="flex items-center justify-between gap-2 rounded-lg border border-amber-400/70 bg-amber-400/15 px-3 py-2 text-xs"
          >
            <span className="min-w-0 truncate font-black text-amber-100">
              <span className="text-amber-300">
                {[...(roster || []), ...(pitcherRoster || [])].find((x: any) => x.player?.id === pickedPlayer.id)?.player?.name || '선수'}
              </span>{' '}
              선택됨 · 넣을 자리를 탭하세요
            </span>
            <button
              type="button"
              onClick={() => setPickedPlayer(null)}
              className="shrink-0 min-h-[36px] px-3 rounded-lg bg-card-2 border border-line/70 text-xs font-bold text-white"
            >
              취소
            </button>
          </div>
        ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-card/70 border border-line/60 rounded-lg px-2.5 py-1.5">
          <span className="text-ink-2">
            선택됨: <strong className="text-amber-300">{selectedMeta.label}</strong>
            <span className="text-ink-3 mx-1">→</span>
            <strong className="text-white">{selectedCurrentAssignee}</strong>
            <span className="ml-1.5 text-ink-3 lg:hidden">· 아래에서 교체 선수 선택 ↓</span>
          </span>
          <div className="flex items-center gap-2">
            {onOpenPlayer && (() => {
              const target =
                selectedPos === 'P'
                  ? starterPit
                    ? { id: starterPit.player.id, type: 'PITCHER' as const }
                    : posToBatter.get('P')
                      ? { id: posToBatter.get('P')!.row.player.id, type: 'BATTER' as const }
                      : null
                  : selectedPos === 'RP'
                    ? reliefPit
                      ? { id: reliefPit.player.id, type: 'PITCHER' as const }
                      : null
                    : posToBatter.get(selectedPos)
                      ? { id: posToBatter.get(selectedPos)!.row.player.id, type: 'BATTER' as const }
                      : null;
              if (!target) return null;
              return (
                <button
                  type="button"
                  onClick={() => onOpenPlayer(target.id, target.type)}
                  className="text-[11px] font-bold text-brand-soft hover:text-white hover:underline whitespace-nowrap"
                >
                  도감 보기 →
                </button>
              );
            })()}
            <span className="hidden sm:inline text-ink-3">선수 두 명을 차례로 탭해도 맞바꾸기</span>
          </div>
        </div>
        )}

        {(() => {
          const posKey = selectedPos === 'RP' ? 'P' : selectedPos;
          const posStat = errorAnalytics?.posBreakdown?.find((p) => p.pos === posKey);
          const isHotInfield = posKey === 'SS' || posKey === '3B' || posKey === '2B';
          if (!posStat && stadiumErrorPerGame == null) return null;
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-canvas/75 border border-line/60 rounded-lg px-2.5 py-1.5 text-[11px]">
              <span className="text-ink-2">
                {posStat ? (
                  <>
                    원주 리그 <strong className="text-white">{selectedMeta.label}</strong> 실책 비중{' '}
                    <strong className={isHotInfield ? 'text-amber-300' : 'text-sky-300'}>{posStat.pct}%</strong>
                    {posKey === 'SS' || posKey === '3B'
                      ? ' · 좌측 내야 포구·송구 안정 최우선'
                      : posKey === '2B' || posKey === '1B'
                        ? ' · 병살 연결·1루 포구 집중 구역'
                        : ' · 외야 중계 및 홈 송구 백업 구역'}
                  </>
                ) : (
                  `${selectedMeta.label} 수비 배치`
                )}
              </span>
              {activeStadiumName && stadiumErrorPerGame != null && (
                <span className="font-mono text-slate-300/90 font-semibold shrink-0 border-l border-line/60 pl-2">
                  {activeStadiumName} 평균 실책 {stadiumErrorPerGame.toFixed(1)}개/G
                </span>
              )}
            </div>
          );
        })()}

        {/* 실책 최소화 추천 + 자동 배정 결과 요약 (선발 기준 추정) */}
        {assignSummary && (
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/30 px-2.5 py-1.5 text-[11px] text-emerald-100 leading-relaxed">
            <span className="font-black text-emerald-300">실책 최소화 자동 배정</span>{' '}
            {assignSummary.changes.length === 0 ? (
              <span>— 현재 배치가 이미 최적입니다.</span>
            ) : (
              assignSummary.changes.map((c, idx) => (
                <span key={c.id} className="whitespace-nowrap">
                  {idx > 0 ? ' · ' : ''}
                  {onOpenPlayer ? (
                    <button
                      type="button"
                      onClick={() => onOpenPlayer(c.id)}
                      title={`${c.name} 선수 도감 보기`}
                      className="cursor-pointer font-bold text-white hover:text-amber-200 hover:underline"
                    >
                      {c.name}
                    </button>
                  ) : (
                    <strong className="text-white">{c.name}</strong>
                  )}{' '}
                  {c.from ? `${FIELD_POS_META[c.from].short}→` : ''}
                  {FIELD_POS_META[c.to].short}
                  <span className="text-emerald-300/80"> ({c.reason})</span>
                </span>
              ))
            )}
          </div>
        )}

        {defenseCtx && orderedRiskHints.length > 0 && (
          <div className="rounded-lg bg-amber-400/10 border border-amber-400/30 px-2.5 py-1.5 text-[11px] leading-relaxed space-y-0.5">
            <p className="font-black text-amber-200 flex items-center gap-1">
              💡 실책 최소화 추천
              <HelpTip
                align="left"
                text="해당 경기 상대 타자 ROE(실책출루)의 수비 포지션을 그 경기 선발 수비수에게 귀속한 '선발 기준 추정' 실책율입니다. 포지션별 Gamma-Poisson 경험베이즈 사전경기수 K_pos로 수축하며, 사후확률 P(λ>μ_pos) ≥ 80%이면서 Poisson 단측 p < 0.10인 경우에만 표시합니다(높음: P ≥ 90% 또는 p < 0.05)."
              />
              <span className="font-normal text-ink-3 ml-0.5">선발 기준 추정</span>
            </p>
            {orderedRiskHints.slice(0, 3).map((h) => (
              <p key={h.id} className="text-slate-200">
                {onOpenPlayer ? (
                  <button
                    type="button"
                    onClick={() => onOpenPlayer(h.id)}
                    title={`${h.name} 선수 도감 보기`}
                    className="cursor-pointer font-bold text-white hover:text-amber-200 hover:underline"
                  >
                    {h.name}
                  </button>
                ) : (
                  <strong className="text-white">{h.name}</strong>
                )}{' '}
                · {FIELD_POS_META[h.pos].label} 추정 실책{' '}
                <span className={h.level === 'high' ? 'text-rose-300 font-bold' : 'text-amber-200 font-bold'}>
                  {h.level === 'high' ? '높음' : '주의'}
                </span>{' '}
                ({h.ePerG.toFixed(2)}개/G, 리그 {h.lg.toFixed(2)} · {'P(λ>μ)'} {(h.postProb * 100).toFixed(0)}%, p={h.pValue.toFixed(3)})
                {h.targets.length > 0 && (
                  <>
                    {' '}
                    → {h.targets.map((t) => FIELD_POS_META[t].label).join('·')} 이동 추천
                  </>
                )}
              </p>
            ))}
          </div>
        )}
      </div>

      {/* 우측: 선택한 포지션에 바로 선수 꽂아넣기 */}
      <div className="lg:col-span-5 bg-canvas/85 border border-line/70 rounded-xl p-3 sm:p-4 flex flex-col space-y-2.5">
        <div className="flex items-center justify-between gap-2 border-b border-line/60 pb-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-400/40 text-[11px] font-black text-amber-300 whitespace-nowrap">
                {selectedMeta.label}
              </span>
              <h3 className="text-xs sm:text-sm font-extrabold text-white">
                {isPitcherSlot ? '팀 전체 로스터에서 선택' : '타자 로스터에서 선택'}
              </h3>
            </div>
            <p className="text-[11px] text-ink-3 mt-0.5">
              {isPitcherSlot
                ? `투수 기록 보유자가 상단에 표시되며, 로스터 전체 선수 누구나 '${selectedMeta.label}'로 배치할 수 있습니다.`
                : `해당 포지션 경험 선수가 상단에 표시됩니다. 클릭하면 즉시 '${selectedMeta.label}'에 배치됩니다.`}
            </p>
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-ink-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={isPitcherSlot ? '선수 이름/등번호 검색 (로스터 전체)...' : '선수 이름/등번호 검색...'}
            className="w-full h-8 pl-8 pr-3 rounded-lg bg-card text-xs text-white placeholder:text-ink-3 border border-line/70 outline-none focus:border-brand"
          />
        </div>

        <div className="flex-1 space-y-1.5 max-h-[300px] sm:max-h-[340px] overflow-y-auto pr-1">
          {isPitcherSlot ? (
            candidatePitchers.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-3">검색 조건에 맞는 팀 선수가 없습니다.</p>
            ) : (
              candidatePitchers.map((p: any) => {
                const isCurRole =
                  (selectedPos === 'P' && p.player.id === starterPitcherId) ||
                  (selectedPos === 'RP' && p.player.id === reliefPitcherId);
                const otherRole =
                  selectedPos === 'P' && p.player.id === reliefPitcherId
                    ? '계투 배정'
                    : selectedPos === 'RP' && p.player.id === starterPitcherId
                      ? '선발 배정'
                      : null;
                const hasPit = (p.stats?.outs || 0) > 0;

                return (
                  <button
                    key={p.player.id}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/wonju-player-id', p.player.id);
                      e.dataTransfer.setData('text/wonju-player-kind', 'PITCHER');
                    }}
                    onClick={() => onAssignPitcher(selectedPos as 'P' | 'RP', p.player.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-left transition-colors ${
                      isCurRole
                        ? 'bg-sky-500/20 border-sky-400/60'
                        : 'bg-card border-line/60 hover:border-sky-400/50 hover:bg-sky-500/10'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-extrabold text-white whitespace-nowrap">{p.player.name}</span>
                        <TierBadge tier={hasPit ? p.tier : p.batterTier || 'UNRANKED'} size="sm" />
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            hasPit
                              ? 'bg-sky-500/15 border border-sky-400/35 text-sky-300'
                              : 'bg-slate-800 text-ink-3'
                          }`}
                        >
                          {hasPit ? '투수 경력' : '야수 로스터'}
                        </span>
                        {otherRole && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-700 text-[10px] font-bold text-slate-200">
                            {otherRole}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-ink-3 tabular-nums mt-0.5">
                        {hasPit
                          ? `${formatInnings(p.stats.outs)}이닝 · ERA(${eraBasis}이닝) ${
                              p.stats.eraSafe != null ? p.stats.eraSafe.toFixed(2) : '—'
                            } · 탈삼진 ${p.stats.so}`
                          : p.batterOps != null
                            ? `투수 등판 기록 없음 · 타자 OPS ${Number(p.batterOps).toFixed(3)}`
                            : '투수 등판 기록 없음'}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded text-[11px] font-bold whitespace-nowrap ${
                        isCurRole ? 'bg-sky-500 text-canvas' : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {isCurRole ? '배정됨' : `+ ${selectedMeta.short} 배치`}
                    </span>
                  </button>
                );
              })
            )
          ) : candidateBatters.length === 0 ? (
            <p className="py-8 text-center text-xs text-ink-3">검색 조건에 맞는 타자가 없습니다.</p>
          ) : (
            candidateBatters.map((cand: any) => {
              const expCnt = getPlayerPosCount(playersMetaMap?.[cand.player.id], selectedPos);
              const mainPos = getPlayerTopPosLabel(playersMetaMap?.[cand.player.id]);
              const orderIdx = lineupIdxMap.get(cand.player.id);
              const curAssignedPos = fieldPositions[cand.player.id];
              const isInSelectedPos = orderIdx !== undefined && curAssignedPos === selectedPos;
              const isPicked = pickedPlayer?.id === cand.player.id;

              return (
                <div
                  key={cand.player.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/wonju-player-id', cand.player.id);
                    e.dataTransfer.setData('text/wonju-player-kind', 'BATTER');
                  }}
                  className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border transition-colors ${
                    isInSelectedPos
                      ? 'bg-amber-500/15 border-amber-400/60'
                      : isPicked
                        ? 'bg-emerald-500/20 border-emerald-400'
                        : 'bg-card border-line/60 hover:border-amber-400/50 hover:bg-white/[0.03]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onAssignFieldBatter(selectedPos as FieldPosCode, cand.player.id)}
                    className="flex-1 min-w-0 text-left"
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-extrabold text-white whitespace-nowrap">{cand.player.name}</span>
                      <TierBadge tier={cand.tier} size="sm" />
                      {expCnt > 0 && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-[10px] font-bold text-emerald-300">
                          <Sparkles className="w-2.5 h-2.5" />
                          {selectedMeta.short} {expCnt}경기
                        </span>
                      )}
                      {expCnt === 0 && mainPos && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-semibold text-ink-3">
                          주 {mainPos}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono text-ink-3 tabular-nums mt-0.5">
                      OPS {cand.stats.ops.toFixed(3)} · 타율 {formatRate(cand.stats.avg)} ·{' '}
                      {activeYear !== 'ALL' && statWindow === '2yr' && cand.prevPa > 0
                        ? `${cand.currPa}+${cand.prevPa}타석`
                        : `${cand.rawPa}타석`}
                    </p>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    {orderIdx !== undefined && curAssignedPos && (
                      <span className="px-1.5 py-0.5 rounded bg-brand/20 text-[10px] font-bold text-brand-soft whitespace-nowrap">
                        {orderIdx + 1}번·{FIELD_POS_META[curAssignedPos].short}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onAssignFieldBatter(selectedPos as FieldPosCode, cand.player.id)}
                      className={`px-2 py-1 rounded text-[11px] font-bold whitespace-nowrap transition-colors ${
                        isInSelectedPos
                          ? 'bg-amber-400 text-canvas'
                          : 'bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-300'
                      }`}
                    >
                      {isInSelectedPos ? '주전중' : `${selectedMeta.short} 배치`}
                    </button>
                    <button
                      type="button"
                      title="손에 들고 그라운드 아무 포지션 클릭해 배치"
                      onClick={() =>
                        setPickedPlayer((prev) =>
                          prev?.id === cand.player.id ? null : { id: cand.player.id, kind: 'BATTER' }
                        )
                      }
                      className={`p-1 rounded border text-[11px] transition-colors ${
                        isPicked
                          ? 'bg-emerald-400 text-canvas border-emerald-300'
                          : 'bg-canvas text-ink-3 border-line/70 hover:text-white'
                      }`}
                    >
                      <UserCheck className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
