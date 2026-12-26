import { TrendingUp, Trophy } from 'lucide-react';
import { formatRate } from '../../domain';
import { formatBasisDate } from '../../basis';

export type ProfileCareerTrendProps = {
  selectedPlayer: { type: string };
  profileData: any;
  eraBasis: number;
  basisDate?: string | null;
};

/** 원주 공식 통산 기록 요약 & 최근 폼(시즌별 추이) */
export function ProfileCareerTrend({ selectedPlayer, profileData, eraBasis, basisDate }: ProfileCareerTrendProps) {
  const basisDateText = formatBasisDate(basisDate);
  return (
    <>
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 bg-card rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-amber-400" />
                    원주 공식 통산 기록 요약
                    <span className="px-1.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/35 text-[10px] font-extrabold text-amber-200 whitespace-nowrap">
                      원주 공식 통산
                    </span>
                  </h2>
                  <span className="text-[11px] font-mono text-ink-3 tabular-nums">
                    {profileData.uniqueYears[profileData.uniqueYears.length - 1]}–{profileData.uniqueYears[0]} · {profileData.uniqueYears.length}시즌
                  </span>
                </div>

                {selectedPlayer.type === 'BATTER' ? (
                  <>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {[
                        { label: '경기', value: profileData.careerStats.g },
                        { label: '타석', value: profileData.careerStats.pa },
                        { label: '타율', value: formatRate(profileData.careerStats.avg) },
                        { label: 'OPS', value: profileData.careerStats.ops.toFixed(3), tone: 'text-amber-300' },
                        { label: '홈런', value: profileData.careerStats.hr, tone: 'text-emerald-300' },
                        { label: '타점', value: profileData.careerStats.rbi },
                        { label: '도루', value: profileData.careerStats.sb },
                        { label: '볼삼비', value: profileData.careerStats.bbk.toFixed(2), tone: 'text-brand-soft' }
                      ].map((item) => (
                        <div key={item.label} className="bg-canvas/80 border border-line/70 rounded-lg py-2 px-1">
                          <p className="text-[11px] text-ink-3">{item.label}</p>
                          <p className={`text-sm font-black font-mono tabular-nums mt-0.5 ${item.tone || 'text-white'}`}>
                            {item.value}
                          </p>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-ink-2 tabular-nums leading-relaxed">
                      안타 {profileData.careerStats.h} (2루타 {profileData.careerStats.d2} · 3루타 {profileData.careerStats.d3} · 홈런 {profileData.careerStats.hr}) · 볼넷 {profileData.careerStats.bb} · 사구 {profileData.careerStats.hbp} · 삼진 {profileData.careerStats.so}
                    </p>
                  </>
                ) : (
                  <>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {[
                        { label: '경기', value: profileData.careerStats.g },
                        { label: '이닝', value: profileData.careerStats.ipDisplay },
                        { label: `평균자책`, value: profileData.careerStats.eraSafe == null ? '—' : profileData.careerStats.eraSafe.toFixed(2), tone: 'text-brand-soft' },
                        { label: '이닝당 주자', value: profileData.careerStats.whipSafe == null ? '—' : profileData.careerStats.whipSafe.toFixed(2) },
                        { label: '탈삼진', value: profileData.careerStats.so, tone: 'text-amber-300' },
                        { label: '승-패-세', value: `${profileData.careerStats.w}-${profileData.careerStats.l}-${profileData.careerStats.sv}` },
                        { label: '볼넷', value: profileData.careerStats.bb },
                        { label: 'FIP', value: profileData.careerStats.fip == null ? '—' : profileData.careerStats.fip.toFixed(2) }
                      ].map((item) => (
                        <div key={item.label} className="bg-canvas/80 border border-line/70 rounded-lg py-2 px-1">
                          <p className="text-[11px] text-ink-3">{item.label}</p>
                          <p className={`text-sm font-black font-mono tabular-nums mt-0.5 ${item.tone || 'text-white'}`}>
                            {item.value}
                          </p>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-ink-2 tabular-nums leading-relaxed">
                      피안타 {profileData.careerStats.h} · 피홈런 {profileData.careerStats.hr} · 사구 {profileData.careerStats.hbp} · 홀드 {profileData.careerStats.hld} · 7이닝 삼진 {profileData.careerStats.k9Safe == null ? '—' : profileData.careerStats.k9Safe.toFixed(1)}
                    </p>
                  </>
                )}
                <p className="text-[11px] text-ink-3 leading-relaxed">
                  ※ 원주 공식 통산 = 정규리그·2010 제외·몰수 제외 — 조회 기간 선택과 관계없이 전 시즌·전팀 공식 기록을 모두 합산한 누계입니다.
                  {basisDateText ? ` 기준일 ${basisDateText}` : ''}
                </p>
              </div>

              <div className="lg:col-span-7 bg-card rounded-xl p-5 flex flex-col justify-between">
                <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-emerald-400" />
                      최근 폼 · 시즌별 {selectedPlayer.type === 'BATTER' ? '출루+장타(OPS)' : `평균자책 (${eraBasis}이닝)`} 추이
                    </h2>
                    <p className="text-[11px] text-ink-3 mt-1">최근 최대 6개 시즌 성적 변화</p>
                  </div>
                  {(() => {
                    const latest = profileData.trendRows[0];
                    if (!latest) return null;
                    const isBatter = selectedPlayer.type === 'BATTER';
                    const latestVal = isBatter ? latest.computed.ops : latest.computed.era;
                    const careerVal = isBatter ? profileData.careerStats.ops : profileData.careerStats.eraSafe;
                    const diff = careerVal != null ? latestVal - careerVal : null;
                    return (
                      <span className="text-[11px] px-2.5 py-1 rounded-lg bg-canvas border border-line font-mono tabular-nums whitespace-nowrap">
                        최근 {latest.year}년 {isBatter ? latestVal.toFixed(3) : latestVal.toFixed(2)}
                        {diff != null && (
                          <span
                            className={`ml-1.5 font-bold ${
                              isBatter
                                ? diff >= 0 ? 'text-emerald-300' : 'text-sky-300'
                                : diff <= 0 ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {diff >= 0 ? '+' : ''}{isBatter ? diff.toFixed(3) : diff.toFixed(2)} vs 원주 공식 통산
                          </span>
                        )}
                      </span>
                    );
                  })()}
                </div>

                <div className="flex items-end justify-around gap-2.5 h-48 pt-4 pb-2 px-3 bg-canvas/75 rounded-xl border border-line/80">
                  {[...profileData.trendRows].reverse().map((s) => {
                    const isBatter = selectedPlayer.type === 'BATTER';
                    const val = isBatter ? s.computed.ops : s.computed.era;
                    const maxRef = isBatter ? 1.4 : 6.5 * (eraBasis / 7);
                    const pct = isBatter
                      ? Math.min(100, Math.max(12, (val / maxRef) * 100))
                      : Math.min(100, Math.max(12, (1 - val / maxRef) * 100));

                    return (
                      <div key={s.year} className="flex flex-col items-center gap-1.5 flex-1 h-full justify-end">
                        <span className="text-[11px] font-mono font-bold text-slate-200 tabular-nums">
                          {isBatter ? val.toFixed(3) : val.toFixed(2)}
                        </span>
                        <div className="w-full max-w-[38px] bg-slate-800/60 rounded-t-lg overflow-hidden h-28 flex items-end">
                          <div
                            className={`w-full rounded-t-lg transition-all duration-500 ${
                              s.year === profileData.uniqueYears[0]
                                ? 'bg-gradient-to-t from-brand to-cyan-400'
                                : 'bg-slate-600/80'
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="text-[11px] font-bold text-ink-2">{s.year.slice(2)}년</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
    </>
  );
}
