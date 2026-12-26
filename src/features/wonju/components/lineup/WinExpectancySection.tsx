import { Trophy } from 'lucide-react';
import type { GameMlInsightsData } from '../../math/mathData';

export type WinExpectancySectionProps = {
  gameMl: GameMlInsightsData | null;
  weInning: number;
  setWeInning: (inning: number) => void;
  weIsBottom: boolean;
  setWeIsBottom: (bottom: boolean) => void;
  weDiff: number;
  setWeDiff: (diff: number) => void;
};

/** 원주 7이닝 이닝별 승리 확률(Win Expectancy) & 역전 명경기 TOP 5 */
export function WinExpectancySection({
  gameMl,
  weInning,
  setWeInning,
  weIsBottom,
  setWeIsBottom,
  weDiff,
  setWeDiff
}: WinExpectancySectionProps) {
  return (
    <>
      {/* 원주 7이닝 이닝별 승리 확률(Win Expectancy) & 역전 명경기 */}
      {gameMl?.winExpectancy && (
        <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-bold text-white">원주 7이닝 상황별 승리 확률 (Win Expectancy)</h3>
            </div>
            {gameMl.winExpectancy.validation && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-ink-3">
                {gameMl.winExpectancy.mercyStats && (
                  <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-amber-200 font-bold">
                    콜드게임 {gameMl.winExpectancy.mercyStats.mercyPct}% (4회 {gameMl.winExpectancy.mercyStats.inn4} · 5회 {gameMl.winExpectancy.mercyStats.inn5} · 6회 {gameMl.winExpectancy.mercyStats.inn6})
                  </span>
                )}
                <span>
                  실측 검증 완료 · 테스트 {gameMl.winExpectancy.validation.testStates.toLocaleString()}구간
                </span>
              </div>
            )}
          </div>

          {(() => {
            const effectiveBottom = weInning === 7 ? false : weIsBottom;
            const halfIdx = String((weInning - 1) * 2 + (effectiveBottom ? 2 : 1));
            const homeWin = gameMl.winExpectancy.table?.[halfIdx]?.[String(weDiff)] ?? 0.5;
            const homePct = Math.round(homeWin * 100);
            const awayPct = 100 - homePct;
            const mercyLockLabel =
              weInning === 7 && weDiff >= 1
                ? '7회초 종료 홈 리드 · 후공 불필요 확정'
                : (weInning === 4 && weDiff >= 10) || (weInning === 5 && weDiff >= 8) || (weInning === 6 && weDiff >= 7)
                  ? `콜드게임 확정 (${weInning}회 ${weDiff}점+)`
                  : effectiveBottom && ((weInning === 4 && weDiff <= -10) || (weInning === 5 && weDiff <= -8) || (weInning === 6 && weDiff <= -7))
                    ? `원정 콜드게임 확정 (${weInning}회말 ${Math.abs(weDiff)}점+)`
                    : null;
            return (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                <div className="lg:col-span-6 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex bg-card-2/70 border border-line/70 rounded-xl p-1 gap-0.5">
                      {[1, 2, 3, 4, 5, 6, 7].map((inn) => (
                        <button
                          key={inn}
                          type="button"
                          onClick={() => {
                            setWeInning(inn);
                            if (inn === 7 && weIsBottom) setWeIsBottom(false);
                          }}
                          className={`px-2 py-1 rounded text-xs font-bold font-mono transition-colors ${
                            weInning === inn ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                          }`}
                        >
                          {inn}회
                        </button>
                      ))}
                    </div>
                    <div className="inline-flex bg-card-2/70 border border-line/70 rounded-xl p-1 gap-0.5">
                      <button
                        type="button"
                        onClick={() => setWeIsBottom(false)}
                        className={`px-2.5 py-1 rounded text-xs font-bold transition-colors ${
                          !effectiveBottom ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        초 종료
                      </button>
                      <button
                        type="button"
                        disabled={weInning === 7}
                        onClick={() => setWeIsBottom(true)}
                        className={`px-2.5 py-1 rounded text-xs font-bold transition-colors ${
                          weInning === 7
                            ? 'text-ink-3/40 cursor-not-allowed'
                            : effectiveBottom
                              ? 'bg-slate-100 text-slate-900 shadow-sm'
                              : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        말 종료
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-ink-2">
                      <span>홈(후공) 기준 점수차 (-10~+10 · 콜드 반영)</span>
                      <div className="flex items-center gap-1.5">
                        {mercyLockLabel && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 font-bold text-[10px]">
                            {mercyLockLabel}
                          </span>
                        )}
                        <span className="font-mono font-bold text-white">
                          {weDiff > 0 ? `홈 +${weDiff}점 리드` : weDiff < 0 ? `원정 +${Math.abs(weDiff)}점 리드` : '동점'}
                        </span>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={-10}
                      max={10}
                      step={1}
                      value={weDiff}
                      onChange={(e) => setWeDiff(Number(e.target.value))}
                      className="w-full accent-sky-400"
                    />
                  </div>

                  <div className="bg-canvas/85 border border-line/70 rounded-lg p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="text-sky-300 font-mono">홈(후공) {homePct}%</span>
                      <span className="text-[11px] text-ink-3">
                        {weInning}회{weIsBottom ? '말' : '초'} 종료 시점
                      </span>
                      <span className="text-rose-400 font-mono">원정(선공) {awayPct}%</span>
                    </div>
                    <div className="h-3 w-full rounded-full overflow-hidden flex bg-card-2">
                      <div className="h-full bg-gradient-to-r from-brand to-sky-400 transition-all duration-300" style={{ width: `${homePct}%` }} />
                      <div className="h-full bg-gradient-to-r from-rose-500 to-amber-500 transition-all duration-300" style={{ width: `${awayPct}%` }} />
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-6 space-y-1.5">
                  <p className="text-[11px] font-bold text-amber-300">원주 역대 대역전 명경기 TOP 5 (모델 추출)</p>
                  <div className="space-y-1.5">
                    {gameMl.winExpectancy.comebackTop.slice(0, 5).map((cb) => (
                      <div
                        key={cb.game_idx}
                        className="flex items-center justify-between gap-2 bg-canvas/75 border border-line/60 rounded-lg px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-white">{cb.winner}</span>
                          <span className="text-ink-3"> vs {cb.loser}</span>
                          <span className="text-ink-3 ml-1.5 font-mono">({cb.date})</span>
                        </div>
                        <div className="shrink-0 font-mono text-right">
                          <span className="text-amber-300 font-bold">{cb.score}</span>
                          <span className="text-rose-300 ml-1.5">
                            {cb.worstSpot} {cb.worstDeficit}점차 극복
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}
        </section>
      )}
    </>
  );
}
