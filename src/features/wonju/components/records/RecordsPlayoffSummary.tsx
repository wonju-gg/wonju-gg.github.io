import { rowActivateProps } from '../Shared';

export type RecordsPlayoffSummaryProps = {
  playoffSummary: any;
  onOpenPlayer: (playerId: string, type?: 'BATTER' | 'PITCHER') => void;
};

/** 포스트시즌(가을야구): 역대 우승·준우승 · 통산 홈런/탈삼진 순위 */
export function RecordsPlayoffSummary({ playoffSummary, onOpenPlayer }: RecordsPlayoffSummaryProps) {
  if (!playoffSummary) return null;
  return (
    <>
          <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">🏆 포스트시즌(가을야구)</h2>
              <span className="text-[11px] text-ink-3">
                2011~2026 · {playoffSummary.meta?.games ?? 0}경기 · 정규리그 공식 기록과 분리해 집계
              </span>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-bold text-amber-300 mb-1.5">역대 우승 · 준우승</p>
                <div className="max-h-72 overflow-y-auto rounded-lg border border-line/60 divide-y divide-line/40">
                  {(playoffSummary.champions || []).map((c: any, i: number) => (
                    <div key={i} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11.5px]">
                      <span className="text-ink-3 font-mono tabular-nums shrink-0">{c.season} {c.league_norm}</span>
                      {c.final_confidence === 'needs_check' ? (
                        <span className="text-amber-200 font-bold">미확정(보류) · {c.final_score}</span>
                      ) : (
                        <span className="text-white font-bold truncate">
                          🏆 {c.champion} <span className="text-ink-3 font-normal">vs</span> {c.runner_up}{' '}
                          <span className="text-brand-soft font-mono tabular-nums">{c.final_score}</span>
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div className="space-y-3">
                <div>
                  <p className="text-xs font-bold text-amber-300 mb-1.5">가을야구 통산 홈런 TOP 5</p>
                  <div className="rounded-lg border border-line/60 divide-y divide-line/40">
                    {(playoffSummary.battingTopHr || []).slice(0, 5).map((r: any, i: number) => (
                      <button
                        key={r.id}
                        type="button"
                        {...rowActivateProps(() => onOpenPlayer(r.id, 'BATTER'), `${r.n} 선수 프로필 열기`)}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11.5px] hover:bg-white/[0.04]"
                      >
                        <span className="text-amber-300 font-mono font-bold w-5 text-left">{i + 1}</span>
                        <span className="text-white font-bold flex-1 text-left truncate">{r.n}</span>
                        <span className="text-ink-3 font-mono tabular-nums">{r.g}G · OPS {Number(r.ops).toFixed(3)}</span>
                        <span className="text-amber-300 font-mono font-black tabular-nums">{r.hr}홈런</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-bold text-emerald-300 mb-1.5">가을야구 통산 탈삼진 TOP 3</p>
                  <div className="rounded-lg border border-line/60 divide-y divide-line/40">
                    {(playoffSummary.pitchingTopSo || []).slice(0, 3).map((r: any, i: number) => (
                      <button
                        key={r.id}
                        type="button"
                        {...rowActivateProps(() => onOpenPlayer(r.id, 'PITCHER'), `${r.n} 선수 프로필 열기`)}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11.5px] hover:bg-white/[0.04]"
                      >
                        <span className="text-emerald-300 font-mono font-bold w-5 text-left">{i + 1}</span>
                        <span className="text-white font-bold flex-1 text-left truncate">{r.n}</span>
                        <span className="text-ink-3 font-mono tabular-nums">{r.g}G · {r.ip}이닝</span>
                        <span className="text-emerald-300 font-mono font-black tabular-nums">{r.so}K</span>
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-[11px] text-ink-3 leading-relaxed">
                  ※ 2021 영서리그 결승(원주다저스 5:5 명성S)은 협회 미표기로 우승이 확정되지 않아 '미확정(보류)'로 두었습니다. 정규리그 티어·골든글러브·규정타석 기록에는 포스트시즌 경기를 합산하지 않습니다.
                </p>
              </div>
            </div>
          </section>
    </>
  );
}
