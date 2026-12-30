import { Sparkles } from 'lucide-react';
import { HelpTip } from '../Shared';

export type ProfileStatBarsProps = {
  profileData: { totalPower: number; statBars: { code: string; label: string; value: number }[] };
  profileBasisLabel: string;
  /** 현재 포지션 — 능력치 설명 툴팁을 타자/투수 문구로 나눈다 */
  type?: 'BATTER' | 'PITCHER';
};

/** 능력치 종합 분석(6스탯) 막대 */
export function ProfileStatBars({ profileData, profileBasisLabel, type = 'BATTER' }: ProfileStatBarsProps) {
  return (
    <>
            {/* 능력치 종합(6스탯) — 통산표·핵심 타일과 겹치던 원시 수치(raw) 열은 제거해 슬림화 */}
            <section className="bg-card rounded-xl p-5">
              <div className="flex items-center justify-between gap-2 mb-4">
                <h2 className="text-sm font-extrabold text-white flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                  <Sparkles className="w-4 h-4 text-gold" />
                  능력치 종합 분석 ({profileBasisLabel})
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
                  <span className="font-mono font-black text-gold-soft tabular-nums">{profileData.totalPower}</span>
                  <HelpTip
                    text="여섯 개 능력치 점수를 모두 더한 종합 점수입니다. 높을수록 여러 능력이 고루 뛰어납니다."
                    label="종합 스탯 설명"
                    align="right"
                  />
                </div>
              </div>

              <p className="text-[11px] text-ink-3 -mt-2 mb-3">리그 기준 0~100점 · 세로선 = 중앙값(50) · {profileBasisLabel} 기준</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
                {profileData.statBars.map((bar: { code: string; label: string; value: number }) => (
                  <div key={bar.code} className="grid grid-cols-12 items-center gap-2.5">
                    <div className="col-span-4 flex items-center gap-1.5" title={bar.label}>
                      <span className="text-[11px] font-extrabold px-1.5 py-0.5 rounded bg-canvas text-slate-200 border border-line shrink-0">
                        {bar.code}
                      </span>
                      <span className="text-[10.5px] sm:text-[11px] text-ink-3 leading-tight break-keep min-w-0">
                        {bar.label.split(' ')[0]}
                      </span>
                    </div>
                    <div className="relative col-span-6 h-2.5 bg-canvas rounded-full border border-line/80">
                      <span className="absolute inset-y-[-3px] left-1/2 w-px bg-ink-3/80 z-10" aria-hidden="true" />
                      <div
                        className="relative h-full rounded-full bg-gradient-to-r from-gold-deep to-gold transition-all duration-500"
                        style={{ width: `${bar.value}%` }}
                      />
                    </div>
                    <div className="col-span-2 flex items-center justify-end">
                      <span className="font-mono text-sm font-black w-7 text-right tabular-nums text-white">
                        {bar.value}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
    </>
  );
}
