import { useMemo, useState } from 'react';
import { Award, BarChart3, Check, Link2, Swords } from 'lucide-react';
import { copyShareUrl } from '../shareCard';
import { formatInnings, formatRate } from '../domain';
import { ArchetypeChip, PlayerSearchSelect, TeamBadge, TierBadge } from './Shared';
import { BayesianSameRolePanel, CrossMatchupPanel } from './BayesianComparePanel';

export type CompareViewProps = {
  compareType: 'BATTER' | 'PITCHER';
  handleCompareTypeChange: (t: 'BATTER' | 'PITCHER') => void;
  comparePeriod: string;
  setComparePeriod: (p: string) => void;
  seasonOptions: string[];
  seasonSpanLabel: string;
  compareData: any;
  setComparePlayerA: (id: string) => void;
  setComparePlayerB: (id: string) => void;
  eraBasis: number;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  mlInsights?: any;
  batters?: any[];
  pitchers?: any[];
};

export default function CompareView({
  compareType,
  handleCompareTypeChange,
  comparePeriod,
  setComparePeriod,
  seasonOptions,
  seasonSpanLabel,
  compareData,
  setComparePlayerA,
  setComparePlayerB,
  eraBasis,
  openPlayerProfile,
  mlInsights,
  batters = [],
  pitchers = [],
}: CompareViewProps) {
  const [copied, setCopied] = useState(false);
  const [crossMode, setCrossMode] = useState(false);
  const [matchBatterId, setMatchBatterId] = useState('');
  const [matchPitcherId, setMatchPitcherId] = useState('');
  const [convDir, setConvDir] = useState<'Y2B' | 'B2Y'>('Y2B');
  const [convOps, setConvOps] = useState('1.200');
  const [convAvg, setConvAvg] = useState('0.400');
  const [convEra, setConvEra] = useState('5.00');

  const matchBatter = useMemo(
    () => batters.find((p) => p.id === matchBatterId) || batters[0] || null,
    [batters, matchBatterId],
  );
  const matchPitcher = useMemo(
    () => pitchers.find((p) => p.id === matchPitcherId) || pitchers[0] || null,
    [pitchers, matchPitcherId],
  );

  const handleCopy = async () => {
    const ok = await copyShareUrl();
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };
  return compareData.pool.length === 0 ? (
            <section className="bg-card rounded-xl py-16 text-center">
              <h1 className="text-lg font-black text-white">해당 포지션의 기록이 없습니다</h1>
              <p className="mt-2 text-sm text-ink-2">선수별 시즌 기록 JSON이 준비되면 비교할 수 있습니다.</p>
            </section>
          ) : (
            <div className="space-y-5">
              <section className="bg-card rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-brand/15 border border-brand/35 flex items-center justify-center shrink-0">
                    <Swords className="w-4 h-4 text-brand-soft" />
                  </div>
                  <div>
                    <h1 className="text-sm sm:text-base font-black text-white">1:1 능력치 & 확률 비교</h1>
                    <p className="text-[11px] text-ink-2">베이지안 사후분포, ROPE 판정, 투타 가상 맞대결까지 한눈에 비교합니다</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex bg-canvas p-1 rounded-lg">
                    {(['BATTER', 'PITCHER'] as const).map((t) => (
                      <button
                        key={t}
                        onClick={() => {
                          setCrossMode(false);
                          handleCompareTypeChange(t);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                          !crossMode && compareType === t ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {t === 'BATTER' ? '타자 비교' : '투수 비교'}
                      </button>
                    ))}
                    {batters.length > 0 && pitchers.length > 0 && (
                      <button
                        onClick={() => setCrossMode(true)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                          crossMode ? 'bg-amber-400 text-canvas' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        투타 맞대결
                      </button>
                    )}
                  </div>

                  <select
                    value={comparePeriod}
                    onChange={(e) => setComparePeriod(e.target.value)}
                    className="bg-canvas rounded-lg px-3 py-2 text-xs font-bold text-slate-200 outline-none focus:border-brand"
                  >
                    {seasonOptions.map((s) => (
                      <option key={s} value={s} className="bg-card">
                        {s === 'ALL' ? '역대 통산' : `${s} 시즌`}
                      </option>
                    ))}
                  </select>

                  <button
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-canvas hover:bg-white/[0.06] text-xs font-bold text-slate-200 transition-colors"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Link2 className="w-3.5 h-3.5 text-brand-soft" />}
                    {copied ? '복사됨!' : '링크 복사'}
                  </button>
                </div>
              </section>

              {crossMode ? (
                <>
                  <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="bg-card border-2 border-brand/50 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-brand-soft">타자 선택</span>
                        {matchBatter && (
                          <button
                            onClick={() => openPlayerProfile(matchBatter.id, 'BATTER')}
                            className="text-xs font-semibold text-brand-soft hover:underline"
                          >
                            도감 상세 →
                          </button>
                        )}
                      </div>
                      <PlayerSearchSelect
                        players={batters}
                        selectedId={matchBatter?.id || ''}
                        onSelect={setMatchBatterId}
                        accent="blue"
                        placeholder="타자 이름, 등번호, 팀명 검색..."
                      />
                    </div>

                    <div className="bg-card border-2 border-rose-500/50 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-rose-400">투수 선택</span>
                        {matchPitcher && (
                          <button
                            onClick={() => openPlayerProfile(matchPitcher.id, 'PITCHER')}
                            className="text-xs font-semibold text-rose-400 hover:underline"
                          >
                            도감 상세 →
                          </button>
                        )}
                      </div>
                      <PlayerSearchSelect
                        players={pitchers}
                        selectedId={matchPitcher?.id || ''}
                        onSelect={setMatchPitcherId}
                        accent="rose"
                        placeholder="투수 이름, 등번호, 팀명 검색..."
                      />
                    </div>
                  </section>

                  {matchBatter && matchPitcher && (
                    <CrossMatchupPanel batter={matchBatter} pitcher={matchPitcher} period={comparePeriod} />
                  )}
                </>
              ) : (
              <>
              <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-card border-2 border-brand/50 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-brand-soft">선수 A</span>
                    {compareData.a && (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-slate-300">종합 {compareData.a.totalPower}</span>
                        <TierBadge tier={compareData.a.tier} size="sm" />
                      </div>
                    )}
                  </div>
                  <PlayerSearchSelect
                    players={compareData.pool}
                    selectedId={compareData.a?.player.id || ''}
                    onSelect={setComparePlayerA}
                    accent="blue"
                    placeholder="선수 A 이름, 등번호, 팀명 검색..."
                  />
                  {compareData.a ? (
                    <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                      <div className="flex items-center gap-1.5">
                        <TeamBadge team={compareData.a.team} />
                        <ArchetypeChip type={compareType} stats={compareData.a.stats} />
                      </div>
                      <button
                        onClick={() => openPlayerProfile(compareData.a.player.id, compareType)}
                        className="text-xs font-semibold text-brand-soft hover:underline"
                      >
                        도감 상세 보기 →
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11px] text-ink-3 pt-1">비교할 첫 번째 선수를 검색해 선택하세요.</p>
                  )}
                </div>

                <div className="bg-card border-2 border-rose-500/50 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-rose-400">선수 B</span>
                    {compareData.b && (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-slate-300">종합 {compareData.b.totalPower}</span>
                        <TierBadge tier={compareData.b.tier} size="sm" />
                      </div>
                    )}
                  </div>
                  <PlayerSearchSelect
                    players={compareData.pool}
                    selectedId={compareData.b?.player.id || ''}
                    onSelect={setComparePlayerB}
                    accent="rose"
                    placeholder="선수 B 이름, 등번호, 팀명 검색..."
                  />
                  {compareData.b ? (
                    <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                      <div className="flex items-center gap-1.5">
                        <TeamBadge team={compareData.b.team} />
                        <ArchetypeChip type={compareType} stats={compareData.b.stats} />
                      </div>
                      <button
                        onClick={() => openPlayerProfile(compareData.b.player.id, compareType)}
                        className="text-xs font-semibold text-rose-400 hover:underline"
                      >
                        도감 상세 보기 →
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11px] text-ink-3 pt-1">비교할 두 번째 선수를 검색해 선택하세요.</p>
                  )}
                </div>
              </section>

              {!compareData.a || !compareData.b ? (
                <section className="bg-card rounded-xl py-12 px-4 text-center">
                  <p className="text-sm font-bold text-white">선수 A와 선수 B를 모두 선택해 주세요</p>
                  <p className="mt-1.5 text-xs text-ink-2">
                    이름을 입력하면 가장 최신 시즌 기록과 소속팀이 함께 표시되며, 기본적으로 <strong className="text-slate-200">역대 통산</strong> 기록으로 비교합니다.
                  </p>
                </section>
              ) : (
              <>
              <BayesianSameRolePanel
                compareType={compareType}
                playerA={compareData.a.player}
                playerB={compareData.b.player}
                statsA={compareData.a.stats}
                statsB={compareData.b.stats}
                period={comparePeriod}
              />

              {(() => {
                const lgA = compareData.a.player.seasons[0]?.league || '';
                const lgB = compareData.b.player.seasons[0]?.league || '';
                const divA = lgA.includes('북원') ? '북원(2부)' : lgA.includes('영서') ? '영서(3부)' : '';
                const divB = lgB.includes('북원') ? '북원(2부)' : lgB.includes('영서') ? '영서(3부)' : '';
                if (!divA || !divB || divA === divB) return null;
                const conv = compareType === 'BATTER' ? mlInsights?.divisionConversion?.batter : mlInsights?.divisionConversion?.pitcher;
                return (
                  <div className="bg-amber-500/10 border border-amber-400/30 rounded-xl px-4 py-2.5 text-xs text-amber-200">
                    <strong>서로 다른 부리그 비교 안내:</strong> {compareData.a.player.name}({divA}) vs {compareData.b.player.name}({divB}).
                    {conv && compareType === 'BATTER' && ` 동일 선수 ${conv.pairCount}쌍 실측 기준 북원 OPS는 영서의 약 ${Math.round(conv.opsRatioBukwonOverYeongseo * 100)}% 수준입니다.`}
                    {conv && compareType === 'PITCHER' && ` 동일 선수 ${conv.pairCount}쌍 실측 기준 북원 ERA는 영서의 약 ${conv.eraRatioBukwonOverYeongseo}배 수준입니다.`}
                  </div>
                );
              })()}
              <section className="bg-card rounded-xl p-5 sm:p-6 space-y-5">
                <div className="flex items-center justify-between text-xs font-extrabold border-b border-line pb-3">
                  <span className="text-brand-soft">{compareData.a.player.name}</span>
                  <span className="text-ink-2">
                    항목별 우위 비교 ({comparePeriod === 'ALL' ? '통산' : `${comparePeriod} 시즌`})
                  </span>
                  <span className="text-rose-400">{compareData.b.player.name}</span>
                </div>

                {(compareType === 'BATTER'
                  ? [
                      { label: '타율 (안타 확률)', a: compareData.a.stats.avg, b: compareData.b.stats.avg, fmt: formatRate, lowerBetter: false },
                      { label: '출루율 (살아나간 비율)', a: compareData.a.stats.obp, b: compareData.b.stats.obp, fmt: formatRate, lowerBetter: false },
                      { label: '장타율 (장타 능력)', a: compareData.a.stats.slg, b: compareData.b.stats.slg, fmt: formatRate, lowerBetter: false },
                      { label: '출루+장타 (OPS)', a: compareData.a.stats.ops, b: compareData.b.stats.ops, fmt: (v: number) => v.toFixed(3), lowerBetter: false },
                      { label: '홈런', a: compareData.a.stats.hr, b: compareData.b.stats.hr, fmt: (v: number) => `${v}개`, lowerBetter: false },
                      { label: '총루타', a: compareData.a.stats.tb, b: compareData.b.stats.tb, fmt: (v: number) => `${v}루타`, lowerBetter: false },
                      { label: '타점', a: compareData.a.stats.rbi, b: compareData.b.stats.rbi, fmt: (v: number) => `${v}점`, lowerBetter: false },
                      { label: '득점', a: compareData.a.stats.r, b: compareData.b.stats.r, fmt: (v: number) => `${v}점`, lowerBetter: false },
                      { label: '도루', a: compareData.a.stats.sb, b: compareData.b.stats.sb, fmt: (v: number) => `${v}개`, lowerBetter: false }
                    ]
                  : [
                      { label: `평균자책점 (${eraBasis}이닝)`, a: compareData.a.stats.era, b: compareData.b.stats.era, fmt: (v: number) => v.toFixed(2), lowerBetter: true },
                      { label: '이닝당 주자 (WHIP)', a: compareData.a.stats.whip, b: compareData.b.stats.whip, fmt: (v: number) => v.toFixed(2), lowerBetter: true },
                      { label: '승리', a: compareData.a.stats.w, b: compareData.b.stats.w, fmt: (v: number) => `${v}승`, lowerBetter: false },
                      { label: '소화 이닝', a: compareData.a.stats.outs, b: compareData.b.stats.outs, fmt: (v: number) => `${formatInnings(v)}이닝`, lowerBetter: false },
                      { label: '탈삼진', a: compareData.a.stats.so, b: compareData.b.stats.so, fmt: (v: number) => `${v}개`, lowerBetter: false },
                      { label: '9이닝당 삼진', a: compareData.a.stats.k9, b: compareData.b.stats.k9, fmt: (v: number) => `${v.toFixed(1)}개`, lowerBetter: false },
                      { label: '9이닝당 볼넷 (낮을수록 우수)', a: compareData.a.stats.bb9, b: compareData.b.stats.bb9, fmt: (v: number) => `${v.toFixed(1)}개`, lowerBetter: true }
                    ]
                ).map((m) => {
                  const aWins = m.lowerBetter ? m.a < m.b : m.a > m.b;
                  const bWins = m.lowerBetter ? m.b < m.a : m.b > m.a;
                  const maxVal = Math.max(m.a, m.b, 0.001);
                  const pctA = Math.max(8, (m.a / maxVal) * 100);
                  const pctB = Math.max(8, (m.b / maxVal) * 100);

                  return (
                    <div key={m.label} className="space-y-1.5">
                      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1fr)] items-center gap-1 text-xs sm:text-sm">
                        <div className={`font-mono font-black flex items-center gap-1 tabular-nums whitespace-nowrap ${aWins ? 'text-brand-soft' : 'text-ink-3'}`}>
                          {m.fmt(m.a)}
                          {aWins && <Award className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                        </div>
                        <div className="text-center text-[11px] sm:text-xs font-bold text-slate-300 leading-snug">{m.label}</div>
                        <div className={`font-mono font-black flex items-center justify-end gap-1 tabular-nums whitespace-nowrap ${bWins ? 'text-rose-400' : 'text-ink-3'}`}>
                          {bWins && <Award className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                          {m.fmt(m.b)}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="h-2.5 bg-canvas rounded-l-full overflow-hidden flex justify-end">
                          <div
                            className={`h-full rounded-l-full transition-all duration-500 ${
                              aWins ? 'bg-gradient-to-l from-brand to-cyan-400' : 'bg-brand/30'
                            }`}
                            style={{ width: `${pctA}%` }}
                          />
                        </div>
                        <div className="h-2.5 bg-canvas rounded-r-full overflow-hidden flex justify-start">
                          <div
                            className={`h-full rounded-r-full transition-all duration-500 ${
                              bWins ? 'bg-gradient-to-r from-rose-500 to-orange-400' : 'bg-rose-500/30'
                            }`}
                            style={{ width: `${pctB}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </section>
              </>
              )}
              </>
              )}

              {/* 북원(2부) ↔ 영서(3부) 리그 성적 환산기 */}
              {(() => {
                const dc = mlInsights?.divisionConversion;
                const opsRatio = dc?.batter?.opsRatioBukwonOverYeongseo ?? 0.931;
                const avgDiff = dc?.batter?.avgDiffBukwonMinusYeongseo ?? -0.027;
                const eraRatio = dc?.pitcher?.eraRatioBukwonOverYeongseo ?? 1.041;
                const bPairs = dc?.batter?.pairCount ?? 458;
                const pPairs = dc?.pitcher?.pairCount ?? 124;

                const opsIn = Math.max(0, Number(convOps) || 0);
                const avgIn = Math.max(0, Math.min(1, Number(convAvg) || 0));
                const eraIn = Math.max(0, Number(convEra) || 0);

                const opsOut = convDir === 'Y2B' ? opsIn * opsRatio : opsIn / opsRatio;
                const avgOut = Math.max(0, Math.min(1, convDir === 'Y2B' ? avgIn + avgDiff : avgIn - avgDiff));
                const eraOut = convDir === 'Y2B' ? eraIn * eraRatio : eraIn / eraRatio;

                return (
                  <section className="bg-card rounded-xl p-4 sm:p-5 space-y-3 border border-line/70">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm sm:text-base font-black text-white">북원(2부) ↔ 영서(3부) 리그 성적 환산기</h2>
                        <p className="text-[11px] text-ink-2">
                          양 리그 이중 출전자 실측 비교(타자 {bPairs}쌍 · 투수 {pPairs}쌍) 기반 2부·3부 수준 보정
                        </p>
                      </div>
                      <div className="inline-flex bg-canvas p-1 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setConvDir('Y2B')}
                          className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                            convDir === 'Y2B' ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                          }`}
                        >
                          영서(3부) → 북원(2부)
                        </button>
                        <button
                          type="button"
                          onClick={() => setConvDir('B2Y')}
                          className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                            convDir === 'B2Y' ? 'bg-emerald-500 text-canvas' : 'text-ink-2 hover:text-white'
                          }`}
                        >
                          북원(2부) → 영서(3부)
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="bg-canvas rounded-xl p-3 border border-line/60 flex items-center justify-between gap-3">
                        <label className="min-w-0">
                          <span className="block text-[11px] text-ink-3 mb-1">{convDir === 'Y2B' ? '영서 OPS' : '북원 OPS'}</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="4"
                            value={convOps}
                            onChange={(e) => setConvOps(e.target.value)}
                            className="w-24 bg-card border border-line rounded px-2 py-1 text-sm font-mono font-bold text-white outline-none focus:border-brand"
                          />
                        </label>
                        <div className="text-right">
                          <span className="block text-[11px] text-brand-soft">{convDir === 'Y2B' ? '북원 환산' : '영서 환산'}</span>
                          <span className="text-lg font-black font-mono text-white tabular-nums">{opsOut.toFixed(3)}</span>
                        </div>
                      </div>

                      <div className="bg-canvas rounded-xl p-3 border border-line/60 flex items-center justify-between gap-3">
                        <label className="min-w-0">
                          <span className="block text-[11px] text-ink-3 mb-1">{convDir === 'Y2B' ? '영서 타율' : '북원 타율'}</span>
                          <input
                            type="number"
                            step="0.005"
                            min="0"
                            max="1"
                            value={convAvg}
                            onChange={(e) => setConvAvg(e.target.value)}
                            className="w-24 bg-card border border-line rounded px-2 py-1 text-sm font-mono font-bold text-white outline-none focus:border-brand"
                          />
                        </label>
                        <div className="text-right">
                          <span className="block text-[11px] text-brand-soft">{convDir === 'Y2B' ? '북원 환산' : '영서 환산'}</span>
                          <span className="text-lg font-black font-mono text-white tabular-nums">{formatRate(avgOut)}</span>
                        </div>
                      </div>

                      <div className="bg-canvas rounded-xl p-3 border border-line/60 flex items-center justify-between gap-3">
                        <label className="min-w-0">
                          <span className="block text-[11px] text-ink-3 mb-1">{convDir === 'Y2B' ? '영서 ERA(7회)' : '북원 ERA(7회)'}</span>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="30"
                            value={convEra}
                            onChange={(e) => setConvEra(e.target.value)}
                            className="w-24 bg-card border border-line rounded px-2 py-1 text-sm font-mono font-bold text-white outline-none focus:border-brand"
                          />
                        </label>
                        <div className="text-right">
                          <span className="block text-[11px] text-emerald-300">{convDir === 'Y2B' ? '북원 환산' : '영서 환산'}</span>
                          <span className="text-lg font-black font-mono text-white tabular-nums">{eraOut.toFixed(2)}</span>
                        </div>
                      </div>
                    </div>

                    {compareData?.a && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-ink-3">
                        <span>
                          참고 계수: 북원/영서 OPS ×{opsRatio.toFixed(3)} · 타율 {avgDiff >= 0 ? `+${avgDiff.toFixed(3)}` : avgDiff.toFixed(3)} · ERA ×{eraRatio.toFixed(3)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (compareType === 'BATTER') {
                              setConvOps(compareData.a.stats.ops.toFixed(3));
                              setConvAvg(compareData.a.stats.avg.toFixed(3));
                            } else {
                              setConvEra(compareData.a.stats.era.toFixed(2));
                            }
                          }}
                          className="text-brand-soft hover:underline font-bold"
                        >
                          선수 A({compareData.a.player.name}) 기록으로 채우기 →
                        </button>
                      </div>
                    )}
                  </section>
                );
              })()}
            </div>
  );
}
