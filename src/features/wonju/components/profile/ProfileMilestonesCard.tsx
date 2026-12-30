import { Flag } from 'lucide-react';
import type { MathForecastsData } from '../../math/mathData';
import type { MilestoneProgress, computePlayerMilestones } from '../../milestones';

export type ProfileMilestonesCardProps = {
  milestones: ReturnType<typeof computePlayerMilestones> | null;
  mathForecasts: MathForecastsData | null;
  selectedPlayer: { id: string };
};

/**
 * 통산 마일스톤 카운트다운 (2026-12-31 3차)
 * — 남은 개수를 크게 강조하고, 진행 바에 현재/목표 눈금을 붙여 직관적으로 보여준다.
 */
export function ProfileMilestonesCard({ milestones, mathForecasts, selectedPlayer }: ProfileMilestonesCardProps) {
  return (
    <>
      {milestones && milestones.upcoming.length > 0 && (() => {
        const msPred = mathForecasts?.milestoneForecasts?.[selectedPlayer.id];
        const kmSurv = mathForecasts?.careerDynamics?.kmSurvival;
        return (
          <section
            data-testid="profile-milestones-card"
            className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Flag className="w-4 h-4 text-emerald-400 shrink-0" />
                <h2 className="text-sm font-extrabold text-white">원주 리그 통산 마일스톤 카운트다운</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {milestones.achievedCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/35 text-amber-200 font-bold tabular-nums">
                    달성 완료 {milestones.achievedCount}건
                  </span>
                )}
                {kmSurv?.['5'] != null && (
                  <span
                    title={
                      mathForecasts?.careerDynamics?.rulesNote ||
                      '19년 원주 리그 Kaplan-Meier 커리어 생존율 기준'
                    }
                    className="px-2 py-0.5 rounded-full bg-card-2 border border-line text-ink-2 font-mono tabular-nums"
                  >
                    원주 활동 유지율 5년차 {kmSurv['5']}% · 10년차 {kmSurv['10'] ?? '—'}%
                  </span>
                )}
                <span className="text-ink-3">원주 리그 통산 · 2008~2026 정규리그 기준</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {milestones.upcoming.slice(0, 4).map((m: MilestoneProgress) => {
                const hasPred = msPred && msPred.key === m.key;
                return (
                  <div
                    key={m.key}
                    data-testid="milestone-tile"
                    className="bg-canvas/80 border border-line/70 rounded-xl p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-1 text-xs">
                      <span className="font-bold text-slate-200 truncate">{m.label}</span>
                      <span className="font-mono text-[11px] font-black text-emerald-300 tabular-nums shrink-0">
                        {m.pct}%
                      </span>
                    </div>

                    {/* 남은 개수 크게 — remainingDisplay 에 단위가 이미 들어 있다(예: 27개 · 31점 · 12.1이닝) */}
                    <div className="flex items-baseline gap-1.5">
                      <span
                        data-testid="milestone-remaining"
                        className="font-mono text-2xl font-black text-amber-300 tabular-nums leading-none"
                      >
                        {m.remainingDisplay ?? '—'}
                      </span>
                      <span className="text-xs font-bold text-amber-200/90">남음</span>
                    </div>

                    {/* 진행 바 — 현재 / 목표 */}
                    <div
                      role="progressbar"
                      aria-label={`${m.label} 진행률`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={m.pct}
                      className="h-2.5 w-full rounded-full bg-card-2 overflow-hidden"
                    >
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-brand to-emerald-400 transition-all duration-500"
                        style={{ width: `${Math.max(0, Math.min(100, m.pct))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums">
                      <span className="text-ink-2">
                        현재 {m.currentDisplay}
                        {m.unit}
                      </span>
                      <span className="text-ink-3">
                        목표 {m.nextTarget}
                        {m.unit}
                      </span>
                    </div>

                    {hasPred && (
                      <div
                        title={`최근 3년 가중 페이스(연 ${msPred.pacePerYr}${msPred.unit}) × 19년 생존율(연 이탈 11~14%) 반영 · 약 ${msPred.estYears}시즌은 이탈 미반영 페이스 기준`}
                        className="pt-1.5 border-t border-line/50 flex items-center justify-between text-[11px] font-mono tabular-nums"
                      >
                        <span className="text-sky-300 font-bold">달성 예측 {msPred.probPct}%</span>
                        <span className="text-ink-3">약 {msPred.estYears}시즌</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}
    </>
  );
}
