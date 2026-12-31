import { formatRate } from '../../domain';

export type ProfileMlInsightsSectionProps = {
  selectedPlayer: { id: string; type: 'BATTER' | 'PITCHER'; seasons: { league?: string }[] };
  mlInsights: any;
  gameMlForPrediction: any;
  predictionSourceChecked: boolean;
  profileData: any;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
};

/** Python 경량 ML 인사이트: 표본 보정 기대 성적 & 플레이 스타일 닮은꼴 TOP 3 */
export function ProfileMlInsightsSection({
  selectedPlayer,
  mlInsights,
  gameMlForPrediction,
  predictionSourceChecked,
  profileData,
  openPlayerProfile
}: ProfileMlInsightsSectionProps) {
  return (
    <>
            {/* Python 경량 ML 인사이트: 기대 성적 & 닮은꼴 선수 TOP 3 */}
            {mlInsights && (() => {
              const isBatter = selectedPlayer.type === 'BATTER';
              const exp = isBatter
                ? mlInsights.batterExpected?.[selectedPlayer.id]
                : mlInsights.pitcherExpected?.[selectedPlayer.id];
              const sims = isBatter
                ? mlInsights.batterSimilar?.[selectedPlayer.id]
                : mlInsights.pitcherSimilar?.[selectedPlayer.id];
              const conv = isBatter ? mlInsights.divisionConversion?.batter : mlInsights.divisionConversion?.pitcher;
              const latestLeague = selectedPlayer.seasons[0]?.league || '';
              const isYeongseo = latestLeague.includes('영서');
              const has2027AiForecast =
                isBatter && Boolean(gameMlForPrediction?.conformalOps?.forecasts?.[selectedPlayer.id]);
              // 2027 AI 예상이 있는 선수는 그것만 메인으로 보여주고, 없는 선수만 표본 보정 기대를 대체 노출한다.
              const showFallbackExpected =
                Boolean(exp) && (!isBatter || (predictionSourceChecked && !has2027AiForecast));
              if (!showFallbackExpected && (!sims || sims.length === 0)) return null;
              return (
                <section
                  data-testid="ml-insights-section"
                  className="grid grid-cols-1 lg:grid-cols-12 gap-3"
                >
                  {showFallbackExpected && (
                    <div
                      data-testid="ml-expected-card"
                      className="lg:col-span-5 bg-canvas/85 border border-line/70 rounded-xl p-3.5 sm:p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-extrabold text-white">표본 보정 기대 성적 · 리그 환산</h2>
                        <span className="text-[11px] px-2 py-0.5 rounded bg-brand/20 text-brand-soft font-bold whitespace-nowrap shrink-0">Empirical Bayes</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5 items-stretch">
                        {isBatter ? (
                          <>
                            <div className="bg-card-2 rounded-lg p-3 text-center flex flex-col">
                              <p className="text-[11px] text-ink-3 leading-tight flex items-center justify-center min-h-[2.8em]">기대 OPS (보정)</p>
                              <p className="text-lg font-black font-mono text-amber-300 tabular-nums mt-1 leading-none">{exp.ops.toFixed(3)}</p>
                            </div>
                            <div className="bg-card-2 rounded-lg p-3 text-center flex flex-col">
                              <p className="text-[11px] text-ink-3 leading-tight flex items-center justify-center min-h-[2.8em]">기대 타율 (보정)</p>
                              <p className="text-lg font-black font-mono text-white tabular-nums mt-1 leading-none">{formatRate(exp.avg)}</p>
                            </div>
                          </>
                        ) : (
                          <div className="col-span-2 bg-card-2 rounded-lg p-3 text-center flex flex-col">
                            <p className="text-[11px] text-ink-3 leading-tight flex items-center justify-center min-h-[2.8em]">기대 평균자책 (7이닝·보정)</p>
                            <p className="text-lg font-black font-mono text-brand-soft tabular-nums mt-1 leading-none">{exp.era7.toFixed(2)}</p>
                          </div>
                        )}
                      </div>
                      {conv && (
                        <p className="text-[11px] text-ink-2 leading-relaxed">
                          {isBatter
                            ? isYeongseo
                              ? `북원(2부) 환산 참고 OPS: ${(profileData.activeStats.ops * conv.opsRatioBukwonOverYeongseo).toFixed(3)} (동일 선수 ${conv.pairCount}쌍 실측 비율 ×${conv.opsRatioBukwonOverYeongseo})`
                              : `동일 선수 ${conv.pairCount}쌍 실측 기준 북원(2부) OPS는 영서(3부)의 약 ${Math.round(conv.opsRatioBukwonOverYeongseo * 100)}% 수준입니다.`
                            : isYeongseo
                            ? `북원(2부) 환산 참고 ERA: ${(profileData.activeStats.era * conv.eraRatioBukwonOverYeongseo).toFixed(2)} (동일 선수 ${conv.pairCount}쌍 실측 ×${conv.eraRatioBukwonOverYeongseo})`
                            : `동일 선수 ${conv.pairCount}쌍 실측 기준 북원(2부) ERA는 영서(3부) 대비 약 ${conv.eraRatioBukwonOverYeongseo}배입니다.`}
                        </p>
                      )}
                    </div>
                  )}

                  {sims && sims.length > 0 && (
                    <div
                      data-testid="ml-similar-card"
                      className={`${showFallbackExpected ? 'lg:col-span-7' : 'lg:col-span-12'} bg-canvas/85 border border-line/70 rounded-xl p-3.5 sm:p-4 space-y-3`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-extrabold text-white">플레이 스타일 닮은꼴 TOP 3</h2>
                        <span className="text-[11px] text-ink-3 whitespace-nowrap shrink-0">코사인 유사도 기반</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {sims.map((sim: any) => (
                          <button
                            key={sim.id}
                            onClick={() => openPlayerProfile(sim.id, selectedPlayer.type)}
                            className="bg-card-2 hover:bg-white/[0.06] rounded-xl p-3 text-left transition-colors"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-bold text-sm text-white truncate">{sim.name}</span>
                              <span className="text-xs font-mono font-black text-emerald-300">{sim.similarity}%</span>
                            </div>
                            <p className="mt-1 text-[11px] text-ink-2 truncate">{sim.team}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              );
            })()}
    </>
  );
}
