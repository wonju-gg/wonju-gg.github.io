import { ChevronRight, Flag } from 'lucide-react';
import type { RecordFamily } from '../../records';
import type { RecordsMilestoneEntry } from '../../milestones';
import { Pill } from '../Chrome';
import { FAMILY_META } from './recordsMeta';

/**
 * 기록실 「통산 이정표 임박」 카드 (2026-12-29)
 * · RecordsView 통산 순위 모드에서 전체 시즌이 로드되면 보여준다.
 * · 현재 리그(북원 | 영서) · 포지션(타자 | 투수) 필터를 그대로 따른다.
 * · 다음 이정표까지 1~5개 남은 선수만 — 클릭하면 해당 선수 도감(프로필)으로 이동.
 */
export function RecordsMilestonesCard({
  entries,
  family,
  type,
  latestYear,
  onOpenPlayer
}: {
  entries: RecordsMilestoneEntry[];
  family: RecordFamily;
  type: 'BATTER' | 'PITCHER';
  latestYear: number;
  onOpenPlayer: (playerId: string, type?: 'BATTER' | 'PITCHER') => void;
}) {
  const meta = FAMILY_META[family];
  const positionLabel = type === 'BATTER' ? '타자' : '투수';
  return (
    <section
      data-testid="records-milestones-card"
      data-family={family}
      data-position={type}
      className="bg-card rounded-2xl p-3 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="flex items-center gap-2 min-w-0">
          <Flag className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
          <h2 className="text-[17px] sm:text-lg font-bold text-white tracking-tight truncate">
            통산 이정표 임박
          </h2>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Pill tone={meta.tone}>{meta.division}</Pill>
          <Pill>{positionLabel}</Pill>
        </div>
      </div>
      <p className="text-[11.5px] text-ink-3 leading-relaxed mb-2.5" data-testid="records-milestones-basis">
        {latestYear} 시즌 활동 선수 우선 · {family} 통산 {positionLabel} · 1~5개 남음
      </p>

      {entries.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {entries.map((m) => (
            <button
              key={`${m.playerId}-${m.statKey}-${m.target}`}
              type="button"
              data-testid="records-milestone-item"
              data-player-id={m.playerId}
              data-remaining={m.remaining}
              data-target={m.target}
              data-stat={m.statKey}
              onClick={() => onOpenPlayer(m.playerId, m.type)}
              className="bg-canvas/80 hover:bg-card-2 border border-line/70 hover:border-gold/40 rounded-xl px-3 py-2 text-left transition-colors flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[13px] font-black text-white truncate">{m.playerName}</span>
                  <span className="text-[11px] text-ink-3 truncate">{m.team}</span>
                </div>
                <p className="text-[11px] text-ink-2 mt-0.5 truncate tabular-nums">{m.currentText}</p>
              </div>
              <div className="shrink-0 flex items-center gap-1">
                <span className="inline-block px-2 py-0.5 rounded-md bg-gold/15 border border-gold/35 text-[11px] font-bold text-gold-soft tabular-nums whitespace-nowrap">
                  {m.badgeText}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-ink-3" aria-hidden="true" />
              </div>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-3 py-1">
          지금은 다음 이정표까지 1~5개 남은 {positionLabel} 선수가 없어요.
        </p>
      )}
      {/* 2026-12-29: 통산 집계 기준 1줄 고지 — 2010 시즌 원천 기록 미수록 */}
      <p
        data-testid="records-milestones-2010-note"
        className="mt-2.5 text-[11px] text-ink-3 leading-snug"
      >
        ※ 2010년 데이터 제외 기준
      </p>
    </section>
  );
}
