import { LineChart } from 'lucide-react';
import { AccordionSection } from '../AccordionSection';
import type { EnvTimelineRow } from './envTimeline';

export type RecordsEnvTimelineProps = {
  envOpen: boolean;
  onToggle: () => void;
  envSeasonCount: number;
  allYearsLoaded: boolean;
  availableYears?: string[];
  envTimeline: EnvTimelineRow[];
};

/** 18시즌 타고투저 · 득점 환경 연대기 접이식 섹션 (공용 AccordionSection) */
export function RecordsEnvTimeline({
  envOpen,
  onToggle,
  envSeasonCount,
  allYearsLoaded,
  availableYears,
  envTimeline
}: RecordsEnvTimelineProps) {
  return (
    <AccordionSection
      title={`원주 ${envSeasonCount}개 시즌 득점 환경 연대기`}
      icon={<LineChart className="w-4 h-4 text-brand-soft" />}
      summary="북원 2부 vs 영서 3부 · 7이닝 득점·실책출루·ERA"
      open={envOpen}
      onOpenChange={(next) => {
        if (next !== envOpen) onToggle();
      }}
      ariaLabel="원주 시즌별 득점 환경 연대기"
      testId="env-timeline"
    >
      <div className="space-y-3">
        <p className="text-[11px] text-ink-2">
          시대별 타고투저 변화를 비교해 보세요 (2010 시즌 원천 기록 미수록). 7이닝 기대득점과 실책 출루율은
          마르코프 체인 보정치 기준입니다.
        </p>
        {!allYearsLoaded && availableYears && availableYears.length > 0 && (
          <p className="text-[11px] font-bold text-amber-200">과거 시즌 데이터를 불러오는 중입니다...</p>
        )}
        <div className="overflow-x-auto rounded-lg border border-line/60 bg-canvas max-h-80">
          <table className="w-full min-w-[620px] text-xs text-left border-collapse tabular-nums">
            <thead className="sticky top-0 bg-card-2 text-[11px] text-ink-2 border-b border-line/70">
              <tr>
                <th className="py-2 px-3">시즌</th>
                <th className="py-2 px-3 text-right">북원 7이닝 R</th>
                <th className="py-2 px-3 text-right">영서 7이닝 R</th>
                <th className="py-2 px-3 text-right">북원 실책출루</th>
                <th className="py-2 px-3 text-right">영서 실책출루</th>
                <th className="py-2 px-3 text-right">북원 평균 ERA(7)</th>
                <th className="py-2 px-3 text-right">영서 평균 ERA(7)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/50 font-mono tabular-nums">
              {envTimeline.map((row) => (
                <tr key={row.year} className="hover:bg-white/[0.03]">
                  <td className="py-1.5 px-3 font-bold text-white">{row.year}</td>
                  <td className="py-1.5 px-3 text-right text-brand-soft">{row.bwR7 != null ? row.bwR7.toFixed(2) : '—'}</td>
                  <td className="py-1.5 px-3 text-right text-emerald-300">{row.ysR7 != null ? row.ysR7.toFixed(2) : '—'}</td>
                  <td className="py-1.5 px-3 text-right text-slate-300">{row.bwRoe != null ? `${(row.bwRoe * 100).toFixed(1)}%` : '—'}</td>
                  <td className="py-1.5 px-3 text-right text-slate-300">{row.ysRoe != null ? `${(row.ysRoe * 100).toFixed(1)}%` : '—'}</td>
                  <td className="py-1.5 px-3 text-right text-slate-200">{row.bwEra != null ? row.bwEra.toFixed(2) : '—'}</td>
                  <td className="py-1.5 px-3 text-right text-slate-200">{row.ysEra != null ? row.ysEra.toFixed(2) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AccordionSection>
  );
}
