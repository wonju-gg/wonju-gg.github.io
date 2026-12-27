import LEAGUE_RULES from '../../../../../config/league-rules.json';

export type ProfileEligibilityCardProps = {
  selectedPlayer: { type: string; seasons: any[] };
  profileData: any;
  profilePeriod: string;
};

/** 시즌 규정 · 7강(PO) 출전 자격 체크 (단일 시즌 + 팀 정식경기 정보 존재 시) */
export function ProfileEligibilityCard({ selectedPlayer, profileData, profilePeriod }: ProfileEligibilityCardProps) {
  return (
    <>
            {/* 시즌 규정 · 7강(PO) 출전 자격 체크 (단일 시즌 + 팀 정식경기 정보 존재 시) */}
            {profilePeriod !== 'ALL' && (() => {
              const yrRecs = (selectedPlayer.seasons || []).filter((s: any) => String(s.year) === String(profilePeriod));
              const gamesVals = yrRecs.map((s: any) => s.teamGames).filter((v: any): v is number => typeof v === 'number' && v > 0);
              if (gamesVals.length === 0) return null;
              const isMultiTeam = yrRecs.length > 1;
              const officialGames = Math.max(...gamesVals);
              const poDiv = LEAGUE_RULES.gameRules.playoffMinGameDivisor || 3;
              const poFloor = Math.floor(officialGames / poDiv);
              const poCeil = Math.ceil(officialGames / poDiv);
              const poHasGap = officialGames % poDiv !== 0;
              const curG = Number(profileData.activeStats.g || 0);
              const poRemain = Math.max(0, poCeil - curG);
              const poPct = Math.min(100, Math.round((curG / Math.max(1, poCeil)) * 100));

              const mult = LEAGUE_RULES.gameRules.qualifiedMultiplier || 2;
              const reqPa = profileData.activeStats.requiredPa != null ? Number(profileData.activeStats.requiredPa) : officialGames * mult;
              const curPa = Number(profileData.activeStats.pa || 0);
              const paRemain = Math.max(0, reqPa - curPa);
              const paPct = Math.min(100, Math.round((curPa / Math.max(1, reqPa)) * 100));

              const reqOuts = officialGames * mult * 3;
              const curOuts = Number(profileData.activeStats.outs || 0);
              const outsRemain = Math.max(0, reqOuts - curOuts);
              const ipPct = Math.min(100, Math.round((curOuts / Math.max(1, reqOuts)) * 100));
              const reqEraG = Math.floor(officialGames * (LEAGUE_RULES.gameRules.eraMinAppearanceRatio || 0.5));
              const eraGRemain = Math.max(0, reqEraG - curG);
              const eraGPct = Math.min(100, Math.round((curG / Math.max(1, reqEraG)) * 100));

              const fmtRemOuts = (o: number) => `${Math.floor(o / 3)}${o % 3 === 1 ? '.1' : o % 3 === 2 ? '.2' : '.0'}`;

              // 요강 개정 연도(현재 2026-02-28)를 과거 시즌 화면에 그대로 붙이면
              // "2012 시즌인데 2026 요강"처럼 보이므로, 현행 개정 연도 시즌에만 개정일을 표기하고
              // 과거 시즌은 '당해 시즌 요강 기준'으로 정리한다.
              const rulesRevision = String(LEAGUE_RULES.gameRules.rulesRevision || '');
              const rulesYear = /^\d{4}/.test(rulesRevision) ? rulesRevision.slice(0, 4) : '';
              const rulesNote =
                rulesYear && String(profilePeriod) === rulesYear
                  ? `WBSA 요강(${rulesRevision})`
                  : '당해 시즌 요강 기준';

              return (
                <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-white">
                      {profilePeriod} 시즌 규정 · 7강(PO) 출전 자격 체크
                    </h2>
                    <span
                      data-testid="profile-eligibility-rules"
                      className="text-[11px] font-mono text-ink-2 tabular-nums"
                    >
                      정식경기 {officialGames}경기 기준 · {rulesNote}
                    </span>
                  </div>
                  <div className={`grid grid-cols-1 gap-2.5 ${selectedPlayer.type === 'PITCHER' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                    <div className="bg-canvas/85 border border-line/70 rounded-xl p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-cyan-200">PO(7강) 최소 출전 (제9조)</span>
                        <span className={`font-mono font-bold tabular-nums ${poRemain === 0 ? 'text-emerald-300' : 'text-cyan-300'}`}>
                          {poRemain === 0 ? '안전 기준 충족' : `${poRemain}경기 더 필요`}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-card-2 overflow-hidden">
                        <div className={`h-full rounded-full ${poRemain === 0 ? 'bg-emerald-400' : 'bg-cyan-400'}`} style={{ width: `${poPct}%` }} />
                      </div>
                      <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                        현재 {curG}경기 / {poHasGap ? `${poFloor}~${poCeil}경기 (안전 ${poCeil})` : `${poCeil}경기`}
                      </p>
                    </div>

                    {selectedPlayer.type === 'BATTER' ? (
                      <div className="bg-canvas/85 border border-line/70 rounded-xl p-3 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-amber-200">타자 규정타석 (제10조)</span>
                          <span className={`font-mono font-bold tabular-nums ${paRemain === 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                            {paRemain === 0 ? '충족' : `${paRemain}타석 남음`}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-card-2 overflow-hidden">
                          <div className={`h-full rounded-full ${paRemain === 0 ? 'bg-emerald-400' : 'bg-amber-400'}`} style={{ width: `${paPct}%` }} />
                        </div>
                        <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                          현재 {curPa}타석 / {reqPa}타석
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="bg-canvas/85 border border-line/70 rounded-xl p-3 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-amber-200">투수 규정이닝 (제10조)</span>
                            <span className={`font-mono font-bold tabular-nums ${outsRemain === 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                              {outsRemain === 0 ? '충족' : `${fmtRemOuts(outsRemain)}이닝 남음`}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-card-2 overflow-hidden">
                            <div className={`h-full rounded-full ${outsRemain === 0 ? 'bg-emerald-400' : 'bg-amber-400'}`} style={{ width: `${ipPct}%` }} />
                          </div>
                          <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                            현재 {profileData.activeStats.ipDisplay}이닝 / {officialGames * mult}.0이닝
                          </p>
                        </div>
                        <div className="bg-canvas/85 border border-line/70 rounded-xl p-3 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-emerald-200">평균자책 1위 등판 1/2+ (버림)</span>
                            <span className={`font-mono font-bold tabular-nums ${eraGRemain === 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                              {eraGRemain === 0 ? '충족' : `${eraGRemain}경기 더 등판`}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-card-2 overflow-hidden">
                            <div className={`h-full rounded-full ${eraGRemain === 0 ? 'bg-emerald-400' : 'bg-brand'}`} style={{ width: `${eraGPct}%` }} />
                          </div>
                          <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                            현재 {curG}경기 / {reqEraG}경기 이상
                          </p>
                        </div>
                      </>
                    )}
                  </div>
                  {isMultiTeam && (
                    <p className="text-[11px] text-ink-3 leading-relaxed">
                      ※ 해당 시즌 복수 팀/리그 기록이 있어 소속 팀별 분리 확인이 필요합니다.
                    </p>
                  )}
                </section>
              );
            })()}
    </>
  );
}
