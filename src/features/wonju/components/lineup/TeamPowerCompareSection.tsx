import { Camera, Swords, Users } from 'lucide-react';
import { computeBatterStats, computePitcherStats, formatInnings, formatRate, type BatterBaselines } from '../../domain';
import type { GameMlInsightsData, StadiumSummary } from '../../math/mathData';
import type { GeneratedShareCard } from '../../shareCard';
import type { PlayerWithSeasons, SeasonLike } from './lineupTypes';
import { CustomSelectSheet } from '../CustomSelectSheet';
import { HelpTip } from '../Shared';

export type TeamPowerCompareSectionProps = {
  oppLeague: string;
  setOppLeague: (league: string) => void;
  opponentTeam: string;
  setOpponentTeam: (team: string) => void;
  onRequestExtras: () => void;
  oppCandidates: any[];
  myBoardRow: any | null;
  oppBoardRow: any | null;
  activeYear: string;
  batters: PlayerWithSeasons[];
  pitchers: PlayerWithSeasons[];
  batterBaselines?: BatterBaselines;
  eraBasis: number;
  gameMl: GameMlInsightsData | null;
  stadiums: Record<string, StadiumSummary> | null;
  selectedStadium: string;
  selectedTimeBucket: '아침' | '낮' | '오후';
  summary: any;
  teamContinuity: any;
  diversifiedOneClub: any[];
  playerNameMap: Map<string, string>;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  onPreviewCard: (card: GeneratedShareCard) => void;
};

/** 팀 vs 팀 전력 비교 & 구단 로스터 연속성(왕조 그래프) */
export function TeamPowerCompareSection({
  oppLeague,
  setOppLeague,
  opponentTeam,
  setOpponentTeam,
  onRequestExtras,
  oppCandidates,
  myBoardRow,
  oppBoardRow,
  activeYear,
  batters,
  pitchers,
  batterBaselines,
  eraBasis,
  gameMl,
  stadiums,
  selectedStadium,
  selectedTimeBucket,
  summary,
  teamContinuity,
  diversifiedOneClub,
  playerNameMap,
  onOpenPlayer,
  onPreviewCard
}: TeamPowerCompareSectionProps) {
  return (
    <>
      {/* 2. 팀 vs 팀 전력 비교 & 구단 로스터 연속성(왕조 그래프) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 bg-card rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Swords className="w-4 h-4 text-brand-soft" />
              팀 vs 팀 맞대결 비교
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex bg-card-2/70 border border-line/70 p-1 rounded-xl">
                {([
                  ['북원리그', '북원'],
                  ['영서리그', '영서'],
                  ['전체 리그', '전체'],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setOppLeague(val)}
                    className={`h-9 px-3 rounded-lg text-xs font-semibold transition-colors ${
                      oppLeague === val ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-3 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <CustomSelectSheet
                value={opponentTeam}
                onChange={(v) => {
                  setOpponentTeam(v);
                  onRequestExtras();
                }}
                ariaLabel="상대 팀 선택"
                sheetTitle="상대 팀 선택"
                options={oppCandidates.map((t) => ({ value: t.team, label: `vs ${t.team}` }))}
                className="h-8 rounded-lg bg-canvas px-2.5 text-xs font-bold text-white border border-line max-w-[170px]"
              />
              {myBoardRow && oppBoardRow && (
                <button
                  type="button"
                  onClick={async () => {
                    const { renderMatchupPreviewCard } = await import('../../shareCard');
                    const isCareer = activeYear === 'ALL';
                    const pickKeyBat = (teamName: string) => {
                      const cand = (batters || [])
                        .map((p: PlayerWithSeasons) => {
                          const recs = (p.seasons || []).filter(
                            (s: SeasonLike) => s.team === teamName && (isCareer || String(s.year) === activeYear)
                          );
                          if (recs.length === 0) return null;
                          const st = computeBatterStats(recs, batterBaselines);
                          return st && st.pa > 0 ? { name: p.name, st } : null;
                        })
                        .filter(Boolean) as { name: string; st: any }[];
                      cand.sort((a, b) => (b.st.pa >= 8 ? 1 : 0) - (a.st.pa >= 8 ? 1 : 0) || b.st.ops - a.st.ops);
                      return cand[0] ? `${cand[0].name} (OPS ${cand[0].st.ops.toFixed(3)})` : null;
                    };
                    const pickKeyPit = (teamName: string) => {
                      const cand = (pitchers || [])
                        .map((p: PlayerWithSeasons) => {
                          const recs = (p.seasons || []).filter(
                            (s: SeasonLike) => s.team === teamName && (isCareer || String(s.year) === activeYear)
                          );
                          if (recs.length === 0) return null;
                          const st = computePitcherStats(recs, eraBasis);
                          return st && st.outs > 0 ? { name: p.name, st } : null;
                        })
                        .filter(Boolean) as { name: string; st: any }[];
                      cand.sort((a, b) => b.st.outs - a.st.outs || (a.st.eraSafe ?? 99) - (b.st.eraSafe ?? 99));
                      return cand[0]
                        ? `${cand[0].name} (${formatInnings(cand[0].st.outs)}이닝 · ERA ${
                            cand[0].st.eraSafe != null ? cand[0].st.eraSafe.toFixed(2) : '—'
                          })`
                        : null;
                    };
                    const myPwr = gameMl?.teamPower?.[myBoardRow.team];
                    const oppPwr = gameMl?.teamPower?.[oppBoardRow.team];
                    const winA =
                      myPwr && oppPwr
                        ? Math.round((1 / (1 + Math.pow(10, (oppPwr.elo - myPwr.elo) / 400))) * 100)
                        : null;
                    const winB = winA != null ? Math.max(0, 100 - winA) : null;
                    const stInfo = stadiums?.[selectedStadium];
                    const park = gameMl?.parkFactors?.stadiums?.[selectedStadium];
                    const stadNote = stInfo
                      ? `${selectedStadium} · ${selectedTimeBucket}${
                          park ? ` · 득점팩터 ${park.parkFactor.toFixed(1)}` : ''
                        }`
                      : null;

                    const card = renderMatchupPreviewCard({
                      seasonLabel: activeYear === 'ALL' ? '원주 리그 통산' : `${activeYear} 시즌`,
                      teamA: myBoardRow.team,
                      leagueA: myBoardRow.league || summary?.league || '원주 리그',
                      teamB: oppBoardRow.team,
                      leagueB: oppBoardRow.league || '원주 리그',
                      eloA: myPwr?.elo ?? null,
                      eloB: oppPwr?.elo ?? null,
                      winProbA: winA,
                      winProbB: winB,
                      srsA: myPwr?.srs ?? null,
                      srsB: oppPwr?.srs ?? null,
                      opsA: myBoardRow.teamOps ?? null,
                      opsB: oppBoardRow.teamOps ?? null,
                      eraA: myBoardRow.teamEra ?? null,
                      eraB: oppBoardRow.teamEra ?? null,
                      eraBasis,
                      keyBatterA: pickKeyBat(myBoardRow.team),
                      keyPitcherA: pickKeyPit(myBoardRow.team),
                      keyBatterB: pickKeyBat(oppBoardRow.team),
                      keyPitcherB: pickKeyPit(oppBoardRow.team),
                      stadiumNote: stadNote,
                    });
                    if (card) onPreviewCard(card);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand/15 hover:bg-brand/25 border border-brand/35 text-[11px] font-bold text-brand-soft whitespace-nowrap transition-colors"
                >
                  <Camera className="w-3 h-3" />
                  프리뷰 카드
                </button>
              )}
            </div>
          </div>

          {myBoardRow && oppBoardRow ? (() => {
            const myPwr = gameMl?.teamPower?.[myBoardRow.team];
            const oppPwr = gameMl?.teamPower?.[oppBoardRow.team];
            const eloWinA = myPwr && oppPwr ? Math.round((1 / (1 + Math.pow(10, (oppPwr.elo - myPwr.elo) / 400))) * 100) : null;
            const eloWinB = eloWinA != null ? Math.max(0, 100 - eloWinA) : null;

            return (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-extrabold border-b border-line/60 pb-2">
                  <span className="text-brand-soft truncate max-w-[44%]">{myBoardRow.team}</span>
                  <span className="text-ink-3">VS</span>
                  <span className="text-rose-400 truncate max-w-[44%] text-right">{oppBoardRow.team}</span>
                </div>

                {eloWinA != null && eloWinB != null && (
                  <div className="bg-canvas/85 border border-line/60 rounded-lg p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="text-brand-soft font-mono">예상 승률 {eloWinA}%</span>
                      <span className="text-ink-3 inline-flex items-center gap-1">
                        2008~2026 Elo (적중률 {gameMl?.eloValidation?.accuracy ?? 74.3}%)
                        <HelpTip text="Elo는 팀 실력 점수입니다. 두 팀의 Elo 차이로 이 경기의 예상 승률을 계산하며, 지난 2008~2026 경기에서 이 예상이 맞은 비율이 적중률입니다." label="Elo 예상 승률 설명" align="right" />
                      </span>
                      <span className="text-rose-400 font-mono">{eloWinB}%</span>
                    </div>
                    <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-card-2">
                      <div className="h-full bg-gradient-to-r from-brand to-sky-400 transition-all duration-500" style={{ width: `${eloWinA}%` }} />
                      <div className="h-full bg-gradient-to-r from-rose-500 to-amber-500 transition-all duration-500" style={{ width: `${eloWinB}%` }} />
                    </div>
                  </div>
                )}

                {[
                  ...(myPwr && oppPwr
                    ? [
                        { label: 'Elo 레이팅', a: myPwr.elo, b: oppPwr.elo, fmt: (v: number) => `${Math.round(v)}`, lower: false },
                        { label: '전력 보정 득실(SRS)', a: myPwr.srs, b: oppPwr.srs, fmt: (v: number) => (v >= 0 ? `+${v.toFixed(1)}` : v.toFixed(1)), lower: false },
                      ]
                    : []),
                  { label: '팀 타율', a: myBoardRow.teamAvg, b: oppBoardRow.teamAvg, fmt: formatRate, lower: false },
                  { label: '팀 OPS', a: myBoardRow.teamOps, b: oppBoardRow.teamOps, fmt: (v: number) => v.toFixed(3), lower: false },
                  {
                    label: `팀 ERA(${eraBasis}이닝)`,
                    a: myBoardRow.teamEra ?? 99,
                    b: oppBoardRow.teamEra ?? 99,
                    fmt: (v: number) => (v >= 90 ? '—' : v.toFixed(2)),
                    lower: true,
                  },
                  { label: 'S+·S 보유', a: myBoardRow.highTierCount, b: oppBoardRow.highTierCount, fmt: (v: number) => `${v}명`, lower: false },
                ].map((m) => {
                  const aWin = m.lower ? m.a < m.b : m.a > m.b;
                  const bWin = m.lower ? m.b < m.a : m.b > m.a;
                  return (
                    <div key={m.label} className="grid grid-cols-3 items-center text-xs bg-canvas/70 rounded-lg px-3 py-2">
                      <span className={`font-mono font-black tabular-nums ${aWin ? 'text-brand-soft' : 'text-ink-3'}`}>
                        {m.fmt(m.a)}
                      </span>
                      <span className="text-center text-[11px] text-ink-2 font-semibold inline-flex items-center justify-center gap-1">
                        <span>{m.label}</span>
                        {m.label.includes('Elo') && (
                          <HelpTip text="팀 실력 점수. 승패와 상대 수준을 반영하며 높을수록 강한 팀입니다." label="Elo 설명" align="center" />
                        )}
                        {m.label.includes('SRS') && (
                          <HelpTip text="전력 보정 득실. 경기당 득점−실점을 상대 전력까지 보정한 값으로 +일수록 강합니다." label="SRS 설명" align="center" />
                        )}
                        {m.label === '팀 OPS' && (
                          <HelpTip text="팀 타선의 출루율 + 장타율. 높을수록 공격력이 좋습니다." label="팀 OPS 설명" align="center" />
                        )}
                        {m.label.startsWith('팀 ERA') && (
                          <HelpTip text="7이닝 기준 평균 자책점. 낮을수록 좋은 마운드입니다." label="팀 ERA 설명" align="center" />
                        )}
                      </span>
                      <span className={`font-mono font-black text-right tabular-nums ${bWin ? 'text-rose-400' : 'text-ink-3'}`}>
                        {m.fmt(m.b)}
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })() : (
            <p className="text-xs text-ink-3 py-6 text-center">비교할 상대 팀을 선택해 주세요.</p>
          )}
        </div>

        {/* 구단 연속성(Jaccard) & 원클럽 레전드 */}
        <div className="lg:col-span-6 bg-card rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Users className="w-4 h-4 text-emerald-400" />
              구단 로스터 연속성 (왕조 지수)
            </h3>
            <span className="text-[11px] text-ink-3">이분 그래프 분석</span>
          </div>

          {teamContinuity && teamContinuity.series.length > 0 ? (
            <div className="space-y-2">
              <p className="text-[11px] text-ink-2">
                <strong className="text-white">{teamContinuity.team}</strong> 직전 시즌 대비 로스터 유지율 (최근 {Math.min(6, teamContinuity.series.length)}시즌)
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {teamContinuity.series.slice(-6).map(([yr, jacc, cnt]: [number, number, number]) => (
                  <div key={yr} className="bg-canvas/85 border border-line/60 rounded-lg p-2 text-center">
                    <p className="text-[11px] text-ink-3">{yr}년</p>
                    <p className="text-xs font-mono font-black text-emerald-300 tabular-nums">{Math.round(jacc * 100)}%</p>
                    <p className="text-[11px] text-ink-3">{cnt}명</p>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-ink-3">해당 팀의 연속 시즌 기록이 2년 미만입니다.</p>
          )}

          {diversifiedOneClub.length > 0 && (
            <div className="pt-2 border-t border-line/60 space-y-1.5">
              <p className="text-[11px] font-bold text-slate-300">원주 리그 대표 원클럽맨 (구단별 단일팀 최다 시즌)</p>
              <div className="flex flex-wrap gap-1.5">
                {diversifiedOneClub.map((oc) => (
                  <button
                    key={oc.id}
                    onClick={() => onOpenPlayer(oc.id, 'BATTER')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-card-2 hover:bg-white/[0.08] text-[11px] text-slate-200 transition-colors"
                  >
                    <span className="font-bold text-white">{playerNameMap.get(oc.id) || oc.id.slice(0, 6)}</span>
                    <span className="font-bold text-amber-300">{oc.seasons}시즌</span>
                    <span className="text-ink-2 truncate max-w-[100px]">{oc.team || oc.club}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
