import { RotateCcw } from 'lucide-react';
import type { MarkovStratum } from '../../math/mathData';
import type { LineupBatterRow, LineupResult } from './lineupTypes';

export type LineupGainCurveProps = {
  result: LineupResult | null;
  applyBestOrder: () => void;
  history: number[];
  histMin: number;
  histMax: number;
  lineupRows: LineupBatterRow[];
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  markovInfo: MarkovStratum | undefined;
};

/** 우측 열: 7이닝 기대 득점 · 탐색 수렴 곡선 · 추천 타순 미리보기 · 원주 7이닝 wOBA 가중치 */
export function LineupGainCurve({
  result,
  applyBestOrder,
  history,
  histMin,
  histMax,
  lineupRows,
  onOpenPlayer,
  markovInfo
}: LineupGainCurveProps) {
  return (
    <>
          {/* 우측: 수렴 곡선 + 기대 득점 + 원주 7이닝 wOBA 가중치 */}
          <div className="lg:col-span-5 space-y-3">
            <div className="bg-canvas/85 border border-line/70 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold text-white">7이닝 기대 득점</h3>
                {result && (
                  <button
                    onClick={applyBestOrder}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[11px] font-bold text-emerald-300"
                  >
                    <RotateCcw className="w-3 h-3" />
                    최적 타순 반영
                  </button>
                )}
              </div>

              {result ? (
                <>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-card-2 rounded-lg p-2.5">
                      <p className="text-[11px] text-ink-3">현재 타순</p>
                      <p className="text-base font-black font-mono text-slate-200 tabular-nums">
                        {result.baselineRuns.toFixed(2)}점
                      </p>
                    </div>
                    <div className="bg-card-2 rounded-lg p-2.5">
                      <p className="text-[11px] text-ink-3">탐색 최적</p>
                      <p className="text-base font-black font-mono text-amber-300 tabular-nums">
                        {result.bestRuns.toFixed(2)}점
                      </p>
                    </div>
                    <div className="bg-card-2 rounded-lg p-2.5">
                      <p className="text-[11px] text-ink-3">기대 상승</p>
                      <p className="text-base font-black font-mono text-emerald-300 tabular-nums">
                        +{Math.max(0, result.gainRuns).toFixed(2)}
                      </p>
                    </div>
                  </div>

                  {history.length >= 2 && (
                    <div className="space-y-1">
                      <p className="text-[11px] text-ink-3">탐색 수렴 곡선 (기대 득점 변화)</p>
                      <svg viewBox="0 0 280 76" className="w-full h-20 bg-card rounded-lg border border-line/50">
                        <polyline
                          fill="none"
                          stroke="#fbbf24"
                          strokeWidth="2"
                          points={history
                            .map((v, i) => {
                              const x = 10 + (i / Math.max(1, history.length - 1)) * 260;
                              const y = 66 - ((v - histMin) / Math.max(1e-4, histMax - histMin)) * 54;
                              return `${x.toFixed(1)},${y.toFixed(1)}`;
                            })
                            .join(' ')}
                        />
                      </svg>
                    </div>
                  )}

                  <div className="space-y-1">
                    <p className="text-[11px] text-ink-3">추천 타순 미리보기</p>
                    <div className="flex flex-wrap gap-1">
                      {result.bestOrder.map((origIdx, pos) => {
                        const p = lineupRows[origIdx];
                        return p ? (
                          <span
                            key={`${p.player.id}-${pos}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-card-2 text-[11px] text-slate-200"
                          >
                            <span className="text-amber-300 font-bold">{pos + 1}</span>
                            <button
                              type="button"
                              onClick={() => onOpenPlayer(p.player.id, 'BATTER')}
                              title={`${p.player.name} 선수 도감 보기`}
                              className="cursor-pointer font-semibold text-slate-200 hover:text-amber-200 hover:underline transition-colors"
                            >
                              {p.player.name}
                            </button>
                          </span>
                        ) : null;
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-ink-3 py-3">
                  위 로스터에서 원하는 선수를 타순에 넣은 뒤 <strong className="text-slate-200">최적 타순 탐색</strong>을 누르면 7이닝 기대 득점을 계산합니다.
                </p>
              )}

              <p className="text-[11px] text-ink-3 leading-relaxed border-t border-line/50 pt-2">
                참고: 야구 통계학상 타순 재배치 효과는 보통 경기당 0.1~0.3점 내외의 소폭 차이입니다. 과장 없이 참고치로 활용하세요.
              </p>
            </div>

            {/* 원주 자체 7이닝 wOBA 가중치 */}
            {markovInfo && (
              <div className="bg-canvas/85 border border-line/70 rounded-xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h3 className="text-xs font-extrabold text-white">원주 리그 7이닝 wOBA 가중치</h3>
                  <span className="text-[11px] font-mono text-brand-soft">
                    실측 {markovInfo.actualR7}점 ≈ 보정 {markovInfo.calibratedR7}점
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5 text-center">
                  {([
                    ['볼넷·사구', markovInfo.wobaWeights.BB_HBP],
                    ['단타', markovInfo.wobaWeights['1B']],
                    ['2루타', markovInfo.wobaWeights['2B']],
                    ['3루타', markovInfo.wobaWeights['3B']],
                    ['홈런', markovInfo.wobaWeights.HR],
                  ] as const).map(([lbl, val]) => (
                    <div key={lbl} className="bg-card-2 rounded-lg py-2 px-1">
                      <p className="text-[11px] text-ink-3 whitespace-nowrap">{lbl}</p>
                      <p className="text-xs font-mono font-black text-white tabular-nums mt-0.5">{val.toFixed(2)}</p>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-ink-3">
                  사회인 실책출루({(markovInfo.pRoe * 100).toFixed(1)}%) · 도루/폭투 진루({((markovInfo.sbWp || 0) * 100).toFixed(1)}%) 보정 기준
                </p>
              </div>
            )}
          </div>
    </>
  );
}
