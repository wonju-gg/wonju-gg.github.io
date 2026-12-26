import { Camera, Play, Sparkles } from 'lucide-react';
import { formatRate } from '../../domain';
import type { LineupDefenseData } from '../../math/mathData';
import type { GeneratedShareCard } from '../../shareCard';
import { FIELD_POS_META, type FieldPosCode } from '../FieldLineupBoard';
import type { LineupPitcherRow, LineupBatterRow, LineupResult } from './lineupTypes';
import type { DefenseContext } from '../../lineupDefense';

export type LineupOrderHeaderProps = {
  summary: any;
  activeYear: string;
  statWindow: '2yr' | '1yr';
  setStatWindow: (w: '2yr' | '1yr') => void;
  slotCount: 9 | 10;
  setSlotCount: (n: 9 | 10) => void;
  runOptimizer: () => void;
  running: boolean;
  lineupRows: LineupBatterRow[];
  result: LineupResult | null;
  starterPitcherObj: LineupPitcherRow | null;
  reliefPitcherObj: LineupPitcherRow | null;
  formatPitCardInfo: (p: LineupPitcherRow) => string;
  fieldPositions: Record<string, FieldPosCode>;
  onPreviewCard: (card: GeneratedShareCard) => void;
  defenseCtx: DefenseContext | null;
  lineupDefense: LineupDefenseData | null;
};

/** 7이닝 타순 최적화 헤더: 기간 가중/타순 인원 토글 · 최적 타순 탐색 · 오더 카드 캡처 */
export function LineupOrderHeader({
  summary,
  activeYear,
  statWindow,
  setStatWindow,
  slotCount,
  setSlotCount,
  runOptimizer,
  running,
  lineupRows,
  result,
  starterPitcherObj,
  reliefPitcherObj,
  formatPitCardInfo,
  fieldPositions,
  onPreviewCard,
  defenseCtx,
  lineupDefense
}: LineupOrderHeaderProps) {
  return (
    <>
        <div className="border-b border-line/70 pb-3 space-y-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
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

          <div className="grid grid-cols-2 gap-2 w-full" data-lineup-controls>
            {activeYear !== 'ALL' && (
              <div
                className="col-span-2 grid grid-cols-2 gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl"
                role="tablist"
                aria-label="기간 가중 선택"
              >
                {([
                  ['2yr', '최근 2시즌 가중'],
                  ['1yr', `${activeYear}만`]
                ] as const).map(([mode, lbl]) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={statWindow === mode}
                    onClick={() => setStatWindow(mode)}
                    className={`min-h-[44px] w-full rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                      statWindow === mode ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}

            <div
              className="col-span-2 grid grid-cols-2 gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl"
              role="tablist"
              aria-label="타순 인원 선택"
            >
              {([9, 10] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  role="tab"
                  aria-selected={slotCount === n}
                  onClick={() => setSlotCount(n)}
                  className={`min-h-[44px] w-full rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                    slotCount === n ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {n}인 타순
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={runOptimizer}
              disabled={running || lineupRows.length < 3}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-1.5 px-3 rounded-xl bg-gold hover:brightness-105 disabled:opacity-40 text-sm font-bold text-slate-950 shadow-[0_2px_12px_rgba(229,184,75,0.22)] whitespace-nowrap transition"
            >
              <Play className="w-4 h-4 shrink-0" />
              {running ? '탐색 중...' : '최적 타순 탐색'}
            </button>

            <button
              type="button"
              disabled={lineupRows.length === 0}
              onClick={async () => {
                const { renderLineupShareCard } = await import('../../shareCard');
                const orderedRows =
                  result?.bestOrder && result.bestOrder.length === lineupRows.length
                    ? result.bestOrder.map((idx) => lineupRows[idx]).filter((x): x is LineupBatterRow => Boolean(x))
                    : lineupRows;
                const card = renderLineupShareCard({
                  team: summary?.team || '팀 미상',
                  league: summary?.league || '원주 리그',
                  seasonLabel: activeYear === 'ALL' ? '원주 리그 통산' : `${activeYear} 시즌`,
                  statWindowLabel:
                    activeYear === 'ALL' || statWindow === '1yr'
                      ? `${activeYear === 'ALL' ? '원주 리그 통산' : activeYear} 기록 기준`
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
                  rows: orderedRows.map((r, idx: number) => {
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
                if (card) onPreviewCard(card);
              }}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-1.5 px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 border border-line text-sm font-semibold text-slate-100 whitespace-nowrap transition"
            >
              <Camera className="w-4 h-4 text-amber-300 shrink-0" />
              오더 카드
            </button>
          </div>
        </div>
    </>
  );
}
