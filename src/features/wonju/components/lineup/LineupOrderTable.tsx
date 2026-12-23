import { ArrowDown, ArrowUp, ChevronsUpDown, GripVertical } from 'lucide-react';
import { formatInnings, formatRate } from '../../domain';
import { FIELD_POS_META, type FieldPosCode } from '../FieldLineupBoard';
import { TierBadge } from '../Shared';
import type { LineupBatterRow, LineupPitcherRow } from './lineupTypes';

export type LineupOrderTableProps = {
  pitcherRoster: LineupPitcherRow[];
  starterPitcherId: string;
  reliefPitcherId: string;
  assignPitcher: (role: 'P' | 'RP', playerId: string) => void;
  lineupRows: LineupBatterRow[];
  fieldPositions: Record<string, FieldPosCode>;
  dragIdx: number | null;
  setDragIdx: (idx: number | null) => void;
  swapSlotIdx: number | null;
  moveSlot: (from: number, to: number) => void;
  handleSlotTap: (idx: number) => void;
  replaceSlot: (idx: number, newId: string) => void;
  roster: LineupBatterRow[];
  activeYear: string;
  statWindow: '2yr' | '1yr';
};

/** 좌측 열: 선발·중간계투 배정 + 타순표(드래그·드롭, ↑/↓, 자리 맞바꾸기) */
export function LineupOrderTable({
  pitcherRoster,
  starterPitcherId,
  reliefPitcherId,
  assignPitcher,
  lineupRows,
  fieldPositions,
  dragIdx,
  setDragIdx,
  swapSlotIdx,
  moveSlot,
  handleSlotTap,
  replaceSlot,
  roster,
  activeYear,
  statWindow
}: LineupOrderTableProps) {
  return (
    <>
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
                    pitcherRoster.map((p) => (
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
                  {pitcherRoster.map((p) => (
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
              lineupRows.map((row, idx: number) => {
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
                            {roster.map((cand) => (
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
                        {activeYear !== 'ALL' && statWindow === '2yr' && (row.prevPa ?? 0) > 0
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
    </>
  );
}
