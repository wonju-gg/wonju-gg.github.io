import { formatRate } from '../../domain';
import { DivisionChip, TeamBadge } from '../Shared';

export type ProfileSeasonTableProps = {
  selectedPlayer: { type: string };
  profileData: any;
  eraBasis: number;
};

/** 연도별 상세 한글 기록 테이블 & 통산 합계 */
export function ProfileSeasonTable({ selectedPlayer, profileData, eraBasis }: ProfileSeasonTableProps) {
  return (
    <>
            {/* 연도별 상세 한글 기록 테이블 */}
            <section className="bg-card rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-line flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-sm font-extrabold text-white">연도별 상세 기록 & 원주 공식 통산 합계</h2>
                <span className="text-[11px] text-ink-2">총 {profileData.seasonRows.length}개 리그 기록 · 좌우 스크롤 가능</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm whitespace-nowrap tabular-nums">
                  <thead>
                    <tr className="bg-card-2 border-b border-line text-[11px] text-slate-300">
                      <th className="py-2.5 px-4">시즌</th>
                      <th className="py-2.5 px-4">소속팀</th>
                      <th className="py-2.5 px-3">리그</th>
                      <th className="py-2.5 px-2.5 text-right">경기</th>
                      {selectedPlayer.type === 'BATTER' ? (
                        <>
                          <th className="py-2.5 px-2.5 text-right">타석</th>
                          <th className="py-2.5 px-2.5 text-right">타수</th>
                          <th className="py-2.5 px-2.5 text-right">안타</th>
                          <th className="py-2.5 px-2.5 text-right">2루타</th>
                          <th className="py-2.5 px-2.5 text-right">3루타</th>
                          <th className="py-2.5 px-2.5 text-right">홈런</th>
                          <th className="py-2.5 px-2.5 text-right">총루타</th>
                          <th className="py-2.5 px-2.5 text-right">타점</th>
                          <th className="py-2.5 px-2.5 text-right">득점</th>
                          <th className="py-2.5 px-2.5 text-right">볼넷</th>
                          <th className="py-2.5 px-2.5 text-right">사구</th>
                          <th className="py-2.5 px-2.5 text-right">삼진</th>
                          <th className="py-2.5 px-2.5 text-right">도루</th>
                          <th className="py-2.5 px-2.5 text-right" title="타수 대비 안타 비율">타율</th>
                          <th className="py-2.5 px-2.5 text-right" title="안타·볼넷·사구로 출루한 비율">출루율</th>
                          <th className="py-2.5 px-2.5 text-right" title="타수당 평균 진루 베이스(장타력)">장타율</th>
                          <th className="py-2.5 px-3 text-right" title="출루율 + 장타율 (OPS, 높을수록 강한 타자)">출루+장타</th>
                          <th className="py-2.5 px-2.5 text-right" title="장타율 − 타율">순장타율</th>
                          <th className="py-2.5 px-2.5 text-right" title="인플레이 타구의 안타 비율">인플레이 타율</th>
                          <th className="py-2.5 px-2.5 text-right" title="리그 기록 기반 추정치">가중출루율<span className="text-[11px] text-ink-3">(추정)</span></th>
                          <th className="py-2.5 px-4 text-right" title="100 = 연도·리그 평균 · 리그 기록 기반 추정치">조정득점창출력<span className="text-[11px] text-ink-3">(추정)</span></th>
                        </>
                      ) : (
                        <>
                          <th className="py-2.5 px-2.5 text-center">승-패-세</th>
                          <th className="py-2.5 px-2.5 text-right">홀드</th>
                          <th className="py-2.5 px-2.5 text-right">이닝</th>
                          <th className="py-2.5 px-2.5 text-right">피안타</th>
                          <th className="py-2.5 px-2.5 text-right">피홈런</th>
                          <th className="py-2.5 px-2.5 text-right">실점</th>
                          <th className="py-2.5 px-2.5 text-right">자책</th>
                          <th className="py-2.5 px-2.5 text-right">볼넷</th>
                          <th className="py-2.5 px-2.5 text-right">사구</th>
                          <th className="py-2.5 px-2.5 text-right">탈삼진</th>
                          <th className="py-2.5 px-3 text-right" title={`${eraBasis}이닝 기준 평균 자책점 (낮을수록 좋음)`}>평균자책({eraBasis}회)</th>
                          <th className="py-2.5 px-3 text-right" title="1이닝당 안타+볼넷 허용 주자 수 (WHIP, 낮을수록 좋음)">이닝당 주자</th>
                          <th className="py-2.5 px-3 text-right" title="7이닝으로 환산한 탈삼진 수 (K/7)">7이닝 삼진</th>
                          <th className="py-2.5 px-2.5 text-right">투구수</th>
                          <th className="py-2.5 px-2.5 text-right" title="홈런·볼넷·사구·탈삼진만으로 계산한 수비 무관 투구 실력 (낮을수록 좋음)">FIP<span className="text-[11px] text-ink-3">(참고)</span></th>
                          <th className="py-2.5 px-2.5 text-right" title="연도·리그 평균을 100으로 놓고 비교한 평균자책 (낮을수록 좋음)">ERA−</th>
                          <th className="py-2.5 px-2.5 text-right" title="삼진율에서 볼넷율을 뺀 값 — 높을수록 선구안이 좋음">K%−BB%</th>
                          <th className="py-2.5 px-4 text-right" title="1이닝당 평균 투구 수">이닝당 투구</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/65 font-mono tabular-nums">
                    {profileData.seasonRows.map((s: any, idx: number) => (
                      <tr key={`${s.year}-${s.league}-${s.team}-${idx}`} className="hover:bg-white/[0.04]">
                        <td className="py-3 px-4 font-bold text-white font-sans">{s.year}년</td>
                        <td className="py-3 px-4 font-sans"><TeamBadge team={s.team} /></td>
                        <td className="py-3 px-3 font-sans"><DivisionChip league={s.league} groupCode={s.leagueGroupCode} /></td>
                        <td className="py-3 px-2.5 text-right text-slate-300">{s.g}</td>
                        {selectedPlayer.type === 'BATTER' ? (
                          <>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.pa}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.ab}</td>
                            <td className="py-3 px-2.5 text-right text-slate-100 font-semibold">{s.h}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.d2}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.d3}</td>
                            <td className="py-3 px-2.5 text-right text-amber-200 font-bold">
                              <span>{s.hr}</span>
                              {(s.computed.hrOtf != null || s.computed.hrG != null) && s.hr > 0 && (
                                <span className="block text-[11px] font-normal text-ink-3 whitespace-nowrap">
                                  장외{s.computed.hrOtf ?? 0}·G{s.computed.hrG ?? 0}
                                  {s.computed.hrUnclassified > 0 ? `·미분류${s.computed.hrUnclassified}` : ''}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-2.5 text-right text-sky-300 font-semibold">{s.computed.tb}</td>
                            <td className="py-3 px-2.5 text-right text-slate-200">{s.rbi}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.r}</td>
                            <td className="py-3 px-2.5 text-right text-emerald-300">{s.bb}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.hbp}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.so}</td>
                            <td className="py-3 px-2.5 text-right text-cyan-300">{s.sb}</td>
                            <td className="py-3 px-2.5 text-right text-white font-semibold">{formatRate(s.computed.avg)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{formatRate(s.computed.obp)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{formatRate(s.computed.slg)}</td>
                            <td className="py-3 px-3 text-right text-amber-300 font-bold">{s.computed.ops.toFixed(3)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.computed.isop == null ? '—' : formatRate(s.computed.isop)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.computed.babip == null ? '—' : formatRate(s.computed.babip)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.computed.woba == null ? '—' : formatRate(s.computed.woba)}</td>
                            <td className="py-3 px-4 text-right text-brand-soft font-bold">{s.computed.wrcPlus == null ? '—' : Math.round(s.computed.wrcPlus)}</td>
                          </>
                        ) : (
                          <>
                            <td className="py-3 px-2.5 text-center text-slate-200">{s.w}-{s.l}-{s.sv}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.hld}</td>
                            <td className="py-3 px-2.5 text-right text-white font-semibold">{s.computed.ipDisplay}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.h}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.hr}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.r}</td>
                            <td className="py-3 px-2.5 text-right text-slate-200">{s.er}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.bb}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.hbp}</td>
                            <td className="py-3 px-2.5 text-right text-amber-200 font-bold">{s.so}</td>
                            <td className="py-3 px-3 text-right text-brand-soft font-bold">{s.computed.eraSafe == null ? '—' : s.computed.eraSafe.toFixed(2)}</td>
                            <td className="py-3 px-3 text-right text-slate-300">{s.computed.whipSafe == null ? '—' : s.computed.whipSafe.toFixed(2)}</td>
                            <td className="py-3 px-3 text-right text-slate-300">{s.computed.k9Safe == null ? '—' : s.computed.k9Safe.toFixed(1)}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.computed.npTotal == null ? '—' : s.computed.npTotal}</td>
                            <td className="py-3 px-2.5 text-right text-amber-300">{s.computed.fip == null ? '—' : s.computed.fip.toFixed(2)}</td>
                            <td className="py-3 px-2.5 text-right text-cyan-300">{s.computed.eraMinus == null ? '—' : Math.round(s.computed.eraMinus)}</td>
                            <td className="py-3 px-2.5 text-right text-emerald-300">{s.computed.kPctMinusBbPct == null ? '—' : `${s.computed.kPctMinusBbPct >= 0 ? '+' : ''}${s.computed.kPctMinusBbPct.toFixed(1)}%`}</td>
                            <td className="py-3 px-4 text-right text-slate-300">{s.computed.pPerIp == null ? '—' : s.computed.pPerIp.toFixed(1)}</td>
                          </>
                        )}
                      </tr>
                    ))}

                    <tr className="bg-brand/12 border-t-2 border-brand/55 font-bold">
                      <td colSpan={3} className="py-3.5 px-4 font-sans text-white">
                        원주 공식 통산 합계 ({profileData.uniqueYears.length}시즌)
                      </td>
                      <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.g}</td>
                      {selectedPlayer.type === 'BATTER' ? (
                        <>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.pa}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.ab}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.h}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.d2}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.d3}</td>
                          <td className="py-3.5 px-2.5 text-right text-amber-300">
                            <span>{profileData.careerStats.hr}</span>
                            {(profileData.careerStats.hrOtf != null || profileData.careerStats.hrG != null) && profileData.careerStats.hr > 0 && (
                              <span className="block text-[11px] font-normal text-ink-3 whitespace-nowrap">
                                장외{profileData.careerStats.hrOtf ?? 0}·G{profileData.careerStats.hrG ?? 0}
                                {profileData.careerStats.hrUnclassified > 0 ? `·미분류${profileData.careerStats.hrUnclassified}` : ''}
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-2.5 text-right text-sky-300">{profileData.careerStats.tb}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.rbi}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.r}</td>
                          <td className="py-3.5 px-2.5 text-right text-emerald-300">{profileData.careerStats.bb}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.hbp}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-300">{profileData.careerStats.so}</td>
                          <td className="py-3.5 px-2.5 text-right text-cyan-300">{profileData.careerStats.sb}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{formatRate(profileData.careerStats.avg)}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{formatRate(profileData.careerStats.obp)}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{formatRate(profileData.careerStats.slg)}</td>
                          <td className="py-3.5 px-3 text-right text-amber-300 font-black">{profileData.careerStats.ops.toFixed(3)}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-300">{profileData.careerStats.isop == null ? '—' : formatRate(profileData.careerStats.isop)}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-300">{profileData.careerStats.babip == null ? '—' : formatRate(profileData.careerStats.babip)}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-300">{profileData.careerStats.woba == null ? '—' : formatRate(profileData.careerStats.woba)}</td>
                          <td className="py-3.5 px-4 text-right text-brand-soft font-bold">{profileData.careerStats.wrcPlus == null ? '—' : Math.round(profileData.careerStats.wrcPlus)}</td>
                        </>
                      ) : (
                        <>
                          <td className="py-3.5 px-2.5 text-center text-white">
                            {profileData.careerStats.w}-{profileData.careerStats.l}-{profileData.careerStats.sv}
                          </td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.hld}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.ipDisplay}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.h}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.hr}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.r}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.er}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.bb}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.hbp}</td>
                          <td className="py-3.5 px-2.5 text-right text-amber-300">{profileData.careerStats.so}</td>
                          <td className="py-3.5 px-3 text-right text-brand-soft font-black">{profileData.careerStats.eraSafe == null ? '—' : profileData.careerStats.eraSafe.toFixed(2)}</td>
                          <td className="py-3.5 px-3 text-right text-white">{profileData.careerStats.whipSafe == null ? '—' : profileData.careerStats.whipSafe.toFixed(2)}</td>
                          <td className="py-3.5 px-3 text-right text-white">{profileData.careerStats.k9Safe == null ? '—' : profileData.careerStats.k9Safe.toFixed(1)}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.npTotal == null ? '—' : profileData.careerStats.npTotal}</td>
                          <td className="py-3.5 px-2.5 text-right text-amber-300">{profileData.careerStats.fip == null ? '—' : profileData.careerStats.fip.toFixed(2)}</td>
                          <td className="py-3.5 px-2.5 text-right text-cyan-300">{profileData.careerStats.eraMinus == null ? '—' : Math.round(profileData.careerStats.eraMinus)}</td>
                          <td className="py-3.5 px-2.5 text-right text-emerald-300">{profileData.careerStats.kPctMinusBbPct == null ? '—' : `${profileData.careerStats.kPctMinusBbPct >= 0 ? '+' : ''}${profileData.careerStats.kPctMinusBbPct.toFixed(1)}%`}</td>
                          <td className="py-3.5 px-4 text-right text-white">{profileData.careerStats.pPerIp == null ? '—' : profileData.careerStats.pPerIp.toFixed(1)}</td>
                        </>
                      )}
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
    </>
  );
}
