import { Users } from 'lucide-react';
import type { LineupBatterRow } from './lineupTypes';

export type LineupAttendeeListProps = {
  roster: LineupBatterRow[];
  absentIds: string[];
  lineupIds: string[];
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  toggleAbsent: (playerId: string) => void;
  /** 명단 기준 보조 라벨 — 예: 최근 2시즌(2026·2025) 가중 명단. 팀 전력의 '타자 22명'과 수가 다른 이유를 밝힌다 */
  rosterNote?: string;
};

/** 출전 명단 — 1탭 결석 제외 */
export function LineupAttendeeList({ roster, absentIds, lineupIds, onOpenPlayer, toggleAbsent, rosterNote }: LineupAttendeeListProps) {
  return (
    <>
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
              {rosterNote && <span className="text-ink-3/80"> · {rosterNote}</span>}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {roster.map((r) => {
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
    </>
  );
}
