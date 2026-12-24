import { Calendar, MapPin, Shield, ShieldAlert } from 'lucide-react';
import { formatInnings } from '../../domain';
import type { GameMlInsightsData, SprayBucket, StadiumSummary } from '../../math/mathData';
import { ACTIVE_STADIUMS, type LineupPlayerRef } from './lineupTypes';
import { CustomSelectSheet } from '../CustomSelectSheet';

export type OpponentScoutingSectionProps = {
  oppBoardRow: any | null;
  opponentScouting: any;
  sprayAll: Record<string, Record<string, SprayBucket>> | null;
  sprayLoading: boolean;
  onRequestSpray: () => void;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  stadiums: Record<string, StadiumSummary> | null;
  selectedStadium: string;
  setSelectedStadium: (stadium: string) => void;
  selectedTimeBucket: '아침' | '낮' | '오후';
  setSelectedTimeBucket: (bucket: '아침' | '낮' | '오후') => void;
  gameMl: GameMlInsightsData | null;
};

/** 상대 스카우팅 리포트 & 구장·시간대 경기 프리뷰 */
export function OpponentScoutingSection({
  oppBoardRow,
  opponentScouting,
  sprayAll,
  sprayLoading,
  onRequestSpray,
  onOpenPlayer,
  stadiums,
  selectedStadium,
  setSelectedStadium,
  selectedTimeBucket,
  setSelectedTimeBucket,
  gameMl
}: OpponentScoutingSectionProps) {
  return (
    <>
      {/* 상대 스카우팅 리포트 & 구장·시간대 경기 프리뷰 */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 상대 핵심 요주의 선수 & 공략 포인트 */}
        <div className="lg:col-span-6 bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
              상대 스카우팅 &amp; 공략 포인트
            </h3>
            {oppBoardRow && (
              <span className="text-[11px] font-bold text-rose-300 truncate max-w-[140px]">
                {oppBoardRow.team}
              </span>
            )}
          </div>

          {opponentScouting ? (
            <div className="space-y-3">
              {!sprayAll && (
                <div className="flex items-center justify-between gap-2 bg-canvas/60 border border-line/60 rounded-lg px-3 py-1.5">
                  <span className="text-[11px] text-ink-3">경계 타자 타구 방향 시프트 팁</span>
                  <button
                    type="button"
                    disabled={sprayLoading}
                    onClick={onRequestSpray}
                    className="text-[11px] font-bold text-sky-300 hover:text-sky-200 disabled:opacity-50 whitespace-nowrap"
                  >
                    {sprayLoading ? '불러오는 중...' : '타구 데이터 불러오기'}
                  </button>
                </div>
              )}
              <div className="space-y-2">
                {opponentScouting.topBat.map(({ player, stats, sprayTip }: { player: LineupPlayerRef; stats: any; sprayTip: string | null }) => (
                  <button
                    key={player.id}
                    type="button"
                    onClick={() => onOpenPlayer(player.id, 'BATTER')}
                    className="w-full text-left bg-canvas/75 hover:bg-card-2 border border-line/60 rounded-lg px-3 py-2 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold">경계 타자</span>
                        <span className="text-xs font-extrabold text-white truncate">{player.name}</span>
                      </div>
                      <span className="text-xs font-mono font-bold text-amber-300 tabular-nums shrink-0">
                        OPS {stats.ops.toFixed(3)} ({stats.pa}타석)
                      </span>
                    </div>
                    {sprayTip && <p className="text-[11px] text-sky-300 mt-1">{sprayTip}</p>}
                  </button>
                ))}

                {opponentScouting.acePitcher && (
                  <button
                    type="button"
                    onClick={() => onOpenPlayer(opponentScouting.acePitcher!.player.id, 'PITCHER')}
                    className="w-full text-left bg-canvas/75 hover:bg-card-2 border border-line/60 rounded-lg px-3 py-2 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-bold">주력 투수</span>
                        <span className="text-xs font-extrabold text-white truncate">{opponentScouting.acePitcher.player.name}</span>
                      </div>
                      <span className="text-xs font-mono font-bold text-emerald-300 tabular-nums shrink-0">
                        {formatInnings(opponentScouting.acePitcher.stats.outs)}이닝 · ERA {opponentScouting.acePitcher.stats.eraSafe?.toFixed(2) ?? '—'}
                      </span>
                    </div>
                    {opponentScouting.aceLoad && (opponentScouting.aceLoad.avgNp != null || opponentScouting.aceLoad.shortRestPct != null) && (
                      <p className="text-[11px] text-ink-2 mt-1 font-mono">
                        {opponentScouting.aceLoad.avgNp != null
                          ? `경기당 평균 ${opponentScouting.aceLoad.avgNp.toFixed(0)}구 (최대 ${opponentScouting.aceLoad.maxNp ?? '—'}구)`
                          : '투구수 집계 전'}
                        {opponentScouting.aceLoad.shortRestPct != null
                          ? ` · 단기등판 비율 ${opponentScouting.aceLoad.shortRestPct.toFixed(0)}%`
                          : ''}
                      </p>
                    )}
                  </button>
                )}
              </div>

              {opponentScouting.oppDef && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-canvas/75 border border-line/60 rounded-lg px-3 py-2 text-[11px]">
                  <span className="text-ink-2">
                    상대 수비 프로필: 경기당 <strong className="text-white">{opponentScouting.oppDef.ePerG.toFixed(2)}실책</strong>
                    {opponentScouting.oppDef.weakPos.length > 0 ? ` · 주요 구멍 ${opponentScouting.oppDef.weakPos.join('·')}` : ''}
                  </span>
                  <span className="font-mono text-ink-3">
                    무실책 승률 {opponentScouting.oppDef.zeroErrWinPct != null ? `${opponentScouting.oppDef.zeroErrWinPct.toFixed(0)}%` : '—'} · 병살 {opponentScouting.oppDef.dpPerG.toFixed(2)}/G
                  </span>
                </div>
              )}

              <div className="bg-amber-500/5 border border-amber-500/25 rounded-lg p-3 space-y-1">
                <div className="text-[11px] font-bold text-amber-300">팀 공략 핵심 요약</div>
                {opponentScouting.tips.map((t: string, i: number) => (
                  <p key={i} className="text-[11px] text-ink-2 leading-relaxed">• {t}</p>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-ink-3 py-8 text-center">
              좌측 &lsquo;팀 vs 팀 맞대결 비교&rsquo;에서 상대 팀을 선택하면 상대 핵심 타자·투수 및 타구 시프트 공략법이 자동으로 분석됩니다.
            </p>
          )}
        </div>

        {/* 구장 · 시간대 경기 프리뷰 */}
        <div className="lg:col-span-6 bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-emerald-400" />
              구장 · 시간대 경기 프리뷰
            </h3>
            <span className="text-[11px] text-ink-3">1,459경기 박스스코어 실측 기반</span>
          </div>

          {(() => {
            const stadiumList = stadiums
              ? ACTIVE_STADIUMS.map((name) => stadiums[name]).filter(Boolean)
              : [];
            const activeStadium =
              (ACTIVE_STADIUMS.includes(selectedStadium as (typeof ACTIVE_STADIUMS)[number])
                ? stadiums?.[selectedStadium]
                : undefined) ||
              stadiumList[0] ||
              null;
            const activeName = activeStadium?.stadium_norm || activeStadium?.stadium || selectedStadium;
            const parkInfo = gameMl?.parkFactors?.stadiums?.[activeName];
            const timeInfo = gameMl?.parkFactors?.timeBuckets?.[selectedTimeBucket];
            const combinedPf =
              parkInfo && timeInfo
                ? ((parkInfo.parkFactor / 100) * (timeInfo.runFactor / 100) * 100).toFixed(1)
                : parkInfo
                  ? parkInfo.parkFactor.toFixed(1)
                  : null;
            const shortRest = gameMl?.restCurve?.find((r) => r.key === '1_5');
            const fullRest = gameMl?.restCurve?.find((r) => r.key === '6_8');

            return (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <CustomSelectSheet
                    value={activeName || ''}
                    onChange={setSelectedStadium}
                    ariaLabel="구장 선택"
                    sheetTitle="구장 선택"
                    placeholder="구장 선택"
                    options={stadiumList.map((s) => ({
                      value: s.stadium_norm || s.stadium,
                      label: `${s.stadium_norm || s.stadium} (${s.games}경기)`
                    }))}
                    className="bg-card-2/70 border border-line rounded-xl px-2.5 py-2 text-xs font-semibold text-white hover:border-white/25"
                  />

                  <div className="inline-flex bg-card-2/70 border border-line/70 rounded-xl p-1 gap-1">
                    {(['아침', '낮', '오후'] as const).map((tb) => (
                      <button
                        key={tb}
                        type="button"
                        onClick={() => setSelectedTimeBucket(tb)}
                        className={`flex-1 py-1 rounded-md text-xs font-bold transition-colors ${
                          selectedTimeBucket === tb ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {tb}
                      </button>
                    ))}
                  </div>
                </div>

                {activeStadium ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    <div className="bg-canvas/75 rounded-lg p-2.5">
                      <div className="text-[11px] text-ink-3">7이닝 환산 득점</div>
                      <div className="text-sm font-black font-mono text-amber-300 tabular-nums mt-0.5">
                        {activeStadium.avg_r_per_7 != null ? `${activeStadium.avg_r_per_7.toFixed(1)}점` : '—'}
                      </div>
                    </div>
                    <div className="bg-canvas/75 rounded-lg p-2.5">
                      <div className="text-[11px] text-ink-3">경기당 실책</div>
                      <div className="text-sm font-black font-mono text-rose-300 tabular-nums mt-0.5">
                        {activeStadium.e_per_game != null ? `${activeStadium.e_per_game.toFixed(1)}개` : '—'}
                      </div>
                    </div>
                    <div className="bg-canvas/75 rounded-lg p-2.5">
                      <div className="text-[11px] text-ink-3">콜드게임 비율</div>
                      <div className="text-sm font-black font-mono text-sky-300 tabular-nums mt-0.5">
                        {activeStadium.cold_pct != null ? `${activeStadium.cold_pct.toFixed(1)}%` : '—'}
                      </div>
                    </div>
                    <div className="bg-canvas/75 rounded-lg p-2.5">
                      <div className="text-[11px] text-ink-3">구장·시간 득점지수</div>
                      <div className="text-sm font-black font-mono text-emerald-300 tabular-nums mt-0.5">
                        {combinedPf ?? '100.0'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-ink-3 py-4 text-center">구장 데이터 로딩 중...</p>
                )}

                <div className="bg-canvas/75 border border-line/60 rounded-lg p-3 space-y-1.5 text-[11px] text-ink-2">
                  {activeStadium && (
                    <p>
                      <strong className="text-white">{activeName}</strong> ({selectedTimeBucket})은{' '}
                      {timeInfo ? `${selectedTimeBucket} 평균 득점 ${timeInfo.avgRuns.toFixed(1)}점(지수 ${timeInfo.runFactor.toFixed(1)})` : '표준 환경'}이며,{' '}
                      경기당 홈런 <span className="font-mono text-white">{activeStadium.hr_per_game?.toFixed(2) ?? '—'}개</span> · 비자책 비율{' '}
                      <span className="font-mono text-white">{activeStadium.unearned_pct?.toFixed(1) ?? '—'}%</span>입니다.
                    </p>
                  )}
                  {shortRest?.era7 != null && fullRest?.era7 != null && (
                    <p className="text-ink-3">
                      <Calendar className="w-3 h-3 inline mr-1 text-sky-400" />
                      투수 휴식 참고: 단기(1~5일) 휴식 등판 시 ERA <span className="font-mono text-rose-300">{shortRest.era7.toFixed(2)}</span> vs 정상(6~8일) 휴식{' '}
                      <span className="font-mono text-emerald-300">{fullRest.era7.toFixed(2)}</span>
                    </p>
                  )}
                  {gameMl?.errorAnalytics?.leagueCurve && gameMl.errorAnalytics.leagueCurve.length >= 4 && (
                    <p className="text-ink-3">
                      <Shield className="w-3 h-3 inline mr-1 text-amber-400" />
                      실책 승률 영향: 무실책 승률{' '}
                      <span className="font-mono text-emerald-300">
                        {gameMl.errorAnalytics.leagueCurve[0].winPct}%
                      </span>{' '}
                      vs 3실책+{' '}
                      <span className="font-mono text-rose-300">
                        {gameMl.errorAnalytics.leagueCurve[3].winPct}%
                      </span>
                    </p>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      </section>
    </>
  );
}
