import { useMemo, useState } from 'react';
import { RefreshCw, Search, Shield, Sparkles, UserCheck } from 'lucide-react';
import { formatInnings, formatRate } from '../domain';
import type { GameMlInsightsData, PlayerBoxMeta } from '../math/mathData';
import { TierBadge } from './Shared';

export type FieldPosCode = 'P' | 'C' | '1B' | '2B' | '3B' | 'SS' | 'LF' | 'CF' | 'RF' | 'DH';
export type GroundSlotKey = FieldPosCode | 'RP';

export const FIELD_POS_META: Record<
  GroundSlotKey,
  { short: string; label: string; rawKeys: string[]; xPct: number; yPct: number; isPitcher?: boolean }
> = {
  CF: { short: '중', label: '중견수', rawKeys: ['중'], xPct: 50, yPct: 16 },
  LF: { short: '좌', label: '좌익수', rawKeys: ['좌'], xPct: 20, yPct: 28 },
  RF: { short: '우', label: '우익수', rawKeys: ['우'], xPct: 80, yPct: 28 },
  SS: { short: '유', label: '유격수', rawKeys: ['유'], xPct: 34, yPct: 45 },
  '2B': { short: '2루', label: '2루수', rawKeys: ['二', '이'], xPct: 66, yPct: 45 },
  '3B': { short: '3루', label: '3루수', rawKeys: ['三', '삼'], xPct: 21, yPct: 63 },
  '1B': { short: '1루', label: '1루수', rawKeys: ['一', '일'], xPct: 79, yPct: 63 },
  P: { short: '선발', label: '선발 투수', rawKeys: ['투'], xPct: 50, yPct: 61, isPitcher: true },
  C: { short: '포', label: '포수', rawKeys: ['포'], xPct: 50, yPct: 85 },
  DH: { short: '지명', label: '지명타자', rawKeys: ['지'], xPct: 17, yPct: 85 },
  RP: { short: '계투', label: '중간 계투', rawKeys: ['투'], xPct: 83, yPct: 85, isPitcher: true },
};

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
  onAssignFieldBatter,
  onAssignPitcher,
  onSwapFieldPositions,
  onAutoAssignAll,
}: FieldLineupBoardProps) {
  const [selectedPos, setSelectedPos] = useState<GroundSlotKey>('SS');
  const [pickedPlayer, setPickedPlayer] = useState<{ id: string; kind: 'BATTER' | 'PITCHER' } | null>(null);
  const [searchText, setSearchText] = useState('');
  const [dragPos, setDragPos] = useState<GroundSlotKey | null>(null);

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

  const starterPit = pitcherMap.get(starterPitcherId) || null;
  const reliefPit = pitcherMap.get(reliefPitcherId) || null;

  const isPitcherSlot = selectedPos === 'P' || selectedPos === 'RP';
  const selectedMeta = FIELD_POS_META[selectedPos];

  // Candidate list for the right-side quick picker
  const candidateBatters = useMemo(() => {
    if (isPitcherSlot) return [];
    const q = searchText.trim().toLowerCase();
    const list = roster.filter((r) => {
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
  }, [isPitcherSlot, playersMetaMap, roster, searchText, selectedPos]);

  const candidatePitchers = useMemo(() => {
    if (!isPitcherSlot) return [];
    const q = searchText.trim().toLowerCase();
    return pitcherRoster.filter((r) => {
      if (!q) return true;
      const nm = String(r.player.name || '').toLowerCase();
      const bn = r.player.backNumber != null ? String(r.player.backNumber) : '';
      return nm.includes(q) || bn.includes(q);
    });
  }, [isPitcherSlot, pitcherRoster, searchText]);

  const handleFieldNodeClick = (pos: GroundSlotKey) => {
    if (pickedPlayer) {
      if (pos === 'P' || pos === 'RP') {
        onAssignPitcher(pos, pickedPlayer.id);
        setPickedPlayer(null);
        setSelectedPos(pos);
        return;
      }
      if (pickedPlayer.kind === 'BATTER') {
        onAssignFieldBatter(pos, pickedPlayer.id);
        setPickedPlayer(null);
        setSelectedPos(pos);
        return;
      }
    }
    setSelectedPos(pos);
    setPickedPlayer(null);
  };

  const renderNode = (pos: GroundSlotKey) => {
    const meta = FIELD_POS_META[pos];
    const isSelected = selectedPos === pos;
    const isP = pos === 'P';
    const isRP = pos === 'RP';
    const pitEntry = isP ? starterPit : isRP ? reliefPit : null;
    const batEntry = !isP && !isRP ? posToBatter.get(pos) : pos === 'P' ? posToBatter.get('P') : null;

    const displayName = isP
      ? pitEntry?.player.name || batEntry?.row.player.name || '선발 미정'
      : isRP
        ? pitEntry?.player.name || '계투 미정'
        : batEntry?.row.player.name || '빈 포지션';

    const subText = isP
      ? pitEntry
        ? pitEntry.stats.outs > 0
          ? `${formatInnings(pitEntry.stats.outs)}회 · ${pitEntry.stats.eraSafe != null ? pitEntry.stats.eraSafe.toFixed(2) : '—'}`
          : '야수 등판'
        : '선수 선택'
      : isRP
        ? pitEntry
          ? pitEntry.stats.outs > 0
            ? `${formatInnings(pitEntry.stats.outs)}회 · ${pitEntry.stats.eraSafe != null ? pitEntry.stats.eraSafe.toFixed(2) : '—'}`
            : '야수 등판'
          : '선수 선택'
        : batEntry
          ? `${batEntry.order}번 · ${batEntry.row.stats.ops.toFixed(3)}`
          : '터치해 배치';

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
        className={`absolute z-10 ${isP || isRP ? 'w-[88px] sm:w-[106px]' : 'w-[82px] sm:w-[98px]'} rounded-xl px-1.5 py-1 text-center transition-all shadow-lg border backdrop-blur-sm ${
          isSelected
            ? 'bg-amber-400 text-canvas border-white ring-2 ring-amber-300/70 scale-105'
            : canDropHere
              ? 'bg-emerald-500/25 text-white border-emerald-400 ring-2 ring-emerald-400/50 animate-pulse'
              : isP
                ? 'bg-sky-950/90 text-white border-sky-400/70 hover:border-sky-300'
                : isRP
                  ? 'bg-emerald-950/90 text-white border-emerald-400/70 hover:border-emerald-300'
                  : pos === 'DH'
                    ? 'bg-violet-950/90 text-white border-violet-400/60 hover:border-violet-300'
                    : batEntry
                      ? 'bg-[#111827]/90 text-white border-slate-400/45 hover:border-amber-300'
                      : 'bg-canvas/75 text-slate-300 border-dashed border-slate-500/60 hover:border-amber-300'
        }`}
      >
        <div className="flex items-center justify-center gap-1">
          <span
            className={`px-1 py-0.2 rounded text-[10px] font-black leading-tight ${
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
          <span className="text-[11px] sm:text-xs font-extrabold truncate max-w-[54px] sm:max-w-[64px]">
            {displayName}
          </span>
        </div>
        <div
          className={`text-[10px] font-mono tabular-nums truncate mt-0.5 ${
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
      <div className="lg:col-span-7 bg-canvas/85 border border-line/70 rounded-xl p-3 sm:p-4 flex flex-col justify-between space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="text-xs sm:text-sm font-extrabold text-white">그라운드 선발 오더지</span>
            <span className="text-[11px] text-ink-3 hidden sm:inline">· 포지션을 누르거나 선수를 끌어다 놓으세요</span>
          </div>

          <button
            type="button"
            onClick={onAutoAssignAll}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-[11px] font-bold text-emerald-200 transition-colors"
          >
            <RefreshCw className="w-3 h-3" />
            자동 포지션 배정
          </button>
        </div>

        {/* Baseball Diamond Canvas */}
        <div className="relative w-full aspect-[4/3] sm:aspect-[16/11] rounded-2xl overflow-hidden border border-emerald-500/25 bg-[#0a1b14] select-none">
          <svg viewBox="0 0 400 300" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
            <defs>
              <radialGradient id="fieldGrass" cx="50%" cy="84%" r="82%">
                <stop offset="0%" stopColor="#14532d" stopOpacity="0.95" />
                <stop offset="65%" stopColor="#0f3f24" stopOpacity="0.92" />
                <stop offset="100%" stopColor="#071a11" stopOpacity="1" />
              </radialGradient>
            </defs>
            <rect width="400" height="300" fill="url(#fieldGrass)" />

            {/* Outfield warning track arc */}
            <path
              d="M 28 240 Q 200 -28 372 240"
              fill="none"
              stroke="rgba(217, 119, 6, 0.25)"
              strokeWidth="12"
            />
            <path
              d="M 32 242 Q 200 -20 368 242"
              fill="none"
              stroke="rgba(148, 163, 184, 0.25)"
              strokeWidth="1.5"
            />

            {/* Foul lines */}
            <line x1="200" y1="262" x2="36" y2="112" stroke="rgba(255,255,255,0.18)" strokeWidth="1.2" />
            <line x1="200" y1="262" x2="364" y2="112" stroke="rgba(255,255,255,0.18)" strokeWidth="1.2" />

            {/* Infield dirt arc & diamond */}
            <path
              d="M 102 186 Q 200 100 298 186 L 200 264 Z"
              fill="rgba(146, 64, 14, 0.35)"
              stroke="rgba(217, 119, 6, 0.35)"
              strokeWidth="1"
            />
            <polygon
              points="200,130 282,194 200,256 118,194"
              fill="rgba(16, 85, 48, 0.55)"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="1.2"
            />

            {/* Bases + Mound */}
            <rect x="195" y="125" width="10" height="10" fill="#f8fafc" opacity="0.85" transform="rotate(45 200 130)" />
            <rect x="277" y="189" width="10" height="10" fill="#f8fafc" opacity="0.85" transform="rotate(45 282 194)" />
            <rect x="113" y="189" width="10" height="10" fill="#f8fafc" opacity="0.85" transform="rotate(45 118 194)" />
            <polygon points="200,262 194,256 194,251 206,251 206,256" fill="#f8fafc" opacity="0.9" />
            <circle cx="200" cy="193" r="13" fill="rgba(146, 64, 14, 0.55)" stroke="rgba(255,255,255,0.25)" strokeWidth="1" />
          </svg>

          {visibleFieldKeys.map((k) => renderNode(k))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-3 px-0.5">
          <span>
            선택된 포지션:{' '}
            <strong className="text-amber-300">{selectedMeta.label}</strong>
            {pickedPlayer && (
              <span className="ml-2 text-emerald-300 font-bold">
                · 그라운드에서 넣을 자리를 클릭하세요!
              </span>
            )}
          </span>
          <span className="hidden sm:inline">노드 드래그로 포지션 맞바꾸기 가능</span>
        </div>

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
                <span className="font-mono text-rose-300 font-bold shrink-0">
                  {activeStadiumName} 평균 실책 {stadiumErrorPerGame.toFixed(1)}개/G
                </span>
              )}
            </div>
          );
        })()}
      </div>

      {/* 우측: 선택한 포지션에 바로 선수 꽂아넣기 */}
      <div className="lg:col-span-5 bg-canvas/85 border border-line/70 rounded-xl p-3 sm:p-4 flex flex-col space-y-2.5">
        <div className="flex items-center justify-between gap-2 border-b border-line/60 pb-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-400/40 text-[11px] font-black text-amber-300">
                {selectedMeta.label}
              </span>
              <h3 className="text-xs sm:text-sm font-extrabold text-white truncate">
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
                        <span className="text-xs font-extrabold text-white truncate">{p.player.name}</span>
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
                          ? `${formatInnings(p.stats.outs)}이닝 · ERA(${eraBasis}회) ${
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
                      <span className="text-xs font-extrabold text-white truncate">{cand.player.name}</span>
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
