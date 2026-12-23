import { Sparkles } from 'lucide-react';
import { getDexBarColor, getDexValueColor } from '../../domain';

export type ProfileStatBarsProps = {
  profileData: { totalPower: number; statBars: { code: string; label: string; value: number }[] };
  profileBasisLabel: string;
};

/** 능력치 종합 분석(6스탯) 막대 */
export function ProfileStatBars({ profileData, profileBasisLabel }: ProfileStatBarsProps) {
  return (
    <>
            {/* 능력치 종합(6스탯) — 통산표·핵심 타일과 겹치던 원시 수치(raw) 열은 제거해 슬림화 */}
            <section className="bg-card rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-brand" />
                  능력치 종합 분석 ({profileBasisLabel})
                </h2>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-canvas border border-line text-xs">
                  <span className="text-ink-2 font-semibold">종합 스탯</span>
                  <span className="font-mono font-black text-cyan-300 tabular-nums">{profileData.totalPower}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
                {profileData.statBars.map((bar: { code: string; label: string; value: number }) => (
                  <div key={bar.code} className="grid grid-cols-12 items-center gap-2.5">
                    <div className="col-span-4 flex items-center gap-1.5" title={bar.label}>
                      <span className="text-[11px] font-extrabold px-1.5 py-0.5 rounded bg-canvas text-slate-200 border border-line shrink-0">
                        {bar.code}
                      </span>
                      <span className="text-[11px] text-ink-2 truncate hidden sm:inline">
                        {bar.label.split(' ')[0]}
                      </span>
                    </div>
                    <div className="col-span-6 h-2.5 bg-canvas rounded-full overflow-hidden border border-line/80">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${getDexBarColor(bar.value)}`}
                        style={{ width: `${bar.value}%` }}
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
    </>
  );
}
