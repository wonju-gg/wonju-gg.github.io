import { Sparkles } from 'lucide-react';
import { getDexBarColor, getDexValueColor } from '../../domain';
import { HelpTip } from '../Shared';

export type ProfileStatBarsProps = {
  profileData: { totalPower: number; statBars: { code: string; label: string; value: number }[] };
  profileBasisLabel: string;
  /** 현재 포지션 — 능력치 설명 툴팁을 타자/투수 문구로 나눈다 */
  type?: 'BATTER' | 'PITCHER';
};

/**
 * 능력치 종합 분석(6스탯) 막대 — Savant 백분위 카드가 없는 기간(과거 시즌·통산 등)에
 * 백분위 자리를 대신하는 폴백 카드. 0~100 고정 스케일 · 50 중앙선 · 기존 색감 유지.
 */
export function ProfileStatBars({ profileData, profileBasisLabel, type = 'BATTER' }: ProfileStatBarsProps) {
  return (
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5" data-testid="profile-stat-bars">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm sm:text-base font-black text-white flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <Sparkles className="w-4 h-4 text-brand shrink-0" />
          능력치 종합 분석
          <HelpTip
            text={
              type === 'PITCHER'
                ? '여섯 가지 능력을 리그 기준으로 0~100점으로 바꾼 막대 그래프입니다. 구위=9이닝당 삼진, 제구=9이닝당 볼넷, 억제=평균자책(7이닝), 안정=이닝당 주자(WHIP), 체력=소화 이닝, 기여=승리·세이브.'
                : '여섯 가지 능력을 리그 기준으로 0~100점으로 바꾼 막대 그래프입니다. 컨택=타율, 장타=장타율, 출루=출루율, 선구=볼삼비(볼넷/삼진), 해결=타점, 주루=도루.'
            }
            label="능력치 종합 분석 설명"
            align="left"
          />
        </h2>
        <div className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-canvas border border-line text-xs">
          <span className="text-ink-2 font-semibold">종합 스탯</span>
          <span className="font-mono font-black text-cyan-300 tabular-nums">{profileData.totalPower}</span>
          <HelpTip
            text="여섯 개 능력치 점수를 모두 더한 종합 점수입니다. 높을수록 여러 능력이 고루 뛰어납니다."
            label="종합 스탯 설명"
            align="right"
          />
        </div>
      </div>
      {/* 범위 한 줄 — 기간 · 기준 · 척도 */}
      <p className="mt-1 text-[11px] text-ink-3 leading-relaxed">
        {profileBasisLabel} 기준 · 리그 기준 0~100점 · 세로선 = 중앙값(50) · 높을수록 우수
      </p>

      <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
        {profileData.statBars.map((bar: { code: string; label: string; value: number }) => (
          <div key={bar.code} className="grid grid-cols-12 items-center gap-2.5" data-testid="stat-bar-row">
            <div className="col-span-4 flex items-center gap-1.5" title={bar.label}>
              <span className="text-[11px] font-extrabold px-1.5 py-0.5 rounded bg-canvas text-slate-200 border border-line shrink-0">
                {bar.code}
              </span>
              <span className="text-[10.5px] sm:text-[11px] text-ink-3 leading-tight break-keep min-w-0">
                {bar.label.split(' ')[0]}
              </span>
            </div>
            <div className="relative col-span-6 h-2.5 bg-canvas rounded-full border border-line/80">
              <div
                className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${getDexBarColor(bar.value)}`}
                style={{ width: `${bar.value}%` }}
              />
              <span
                data-testid="pct-center-line"
                className="absolute inset-y-[-3px] left-1/2 w-px bg-white/70 pointer-events-none"
                aria-hidden="true"
              />
            </div>
            <div className="col-span-2 flex items-center justify-end">
              <span className={`font-mono text-sm font-black w-7 text-right tabular-nums ${getDexValueColor(bar.value)}`}>
                {bar.value}
              </span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
