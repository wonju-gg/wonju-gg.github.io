import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Award, BarChart3, Check, Link2, Swords } from 'lucide-react';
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
  swapComparePlayers: (currentA?: string, currentB?: string) => void;
  eraBasis: number;
  setEraBasis?: (basis: number) => void;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  mlInsights?: any;
  batters?: any[];
  pitchers?: any[];
  /** 분할 로딩: 미로드 연도 선수 포함 풀(디렉터리)과 선수별 시즌 로더 */
  allBatters?: any[];
  allPitchers?: any[];
  ensurePlayerYears?: (id: string) => void | Promise<void>;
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
  swapComparePlayers,
  eraBasis,
  setEraBasis,
  openPlayerProfile,
  mlInsights,
  batters = [],
  pitchers = [],
  allBatters,
  allPitchers,
  ensurePlayerYears
}: CompareViewProps) {
  const [copied, setCopied] = useState(false);
  const [crossMode, setCrossMode] = useState(false);
  const [matchBatterId, setMatchBatterId] = useState('');
  const [matchPitcherId, setMatchPitcherId] = useState('');

  const allBatterPool = allBatters && allBatters.length > 0 ? allBatters : batters;
  const allPitcherPool = allPitchers && allPitchers.length > 0 ? allPitchers : pitchers;

  // 검색 선택 목록은 디렉터리 포함 풀을 쓰고, 매치업 계산은 실제 로드된 풀에서 찾는다
  const matchBatterRow = useMemo(
    () => allBatterPool.find((p) => p.id === matchBatterId) || batters[0] || allBatterPool[0] || null,
    [allBatterPool, batters, matchBatterId]
  );
  const matchPitcherRow = useMemo(
    () => allPitcherPool.find((p) => p.id === matchPitcherId) || pitchers[0] || allPitcherPool[0] || null,
    [allPitcherPool, pitchers, matchPitcherId]
  );
  const matchBatter = useMemo(
    () => (matchBatterRow ? batters.find((p) => p.id === matchBatterRow.id) || null : null),
    [batters, matchBatterRow]
  );
  const matchPitcher = useMemo(
    () => (matchPitcherRow ? pitchers.find((p) => p.id === matchPitcherRow.id) || null : null),
    [pitchers, matchPitcherRow]
  );

  // 투타 맞대결 선택 선수의 전체 시즌 로드 보장
  useEffect(() => {
    if (!crossMode) return;
    if (matchBatterRow) void ensurePlayerYears?.(matchBatterRow.id);
    if (matchPitcherRow) void ensurePlayerYears?.(matchPitcherRow.id);
  }, [crossMode, matchBatterRow, matchPitcherRow, ensurePlayerYears]);

  const handleCopy = async () => {
    const { copyShareUrl } = await import('../shareCard');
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
                    <p className="text-[11px] text-ink-2">누가 실제로 더 잘 치고 잘 던지는지 확률과 기록으로 한눈에 비교합니다</p>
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

                  {!crossMode && compareType === 'PITCHER' && setEraBasis && (
                    <div className="inline-flex items-center gap-1 bg-canvas p-1 rounded-lg">
                      <span className="text-[11px] text-ink-2 px-1.5 font-semibold whitespace-nowrap">기준</span>
                      {[7, 9].map((basis) => (
                        <button
                          key={basis}
                          type="button"
                          onClick={() => setEraBasis(basis)}
                          className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                            eraBasis === basis ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                          }`}
                        >
                          {basis}이닝
                        </button>
                      ))}
                    </div>
                  )}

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
                        {matchBatterRow && (
                          <button
                            onClick={() => openPlayerProfile(matchBatterRow.id, 'BATTER')}
                            className="text-xs font-semibold text-brand-soft hover:underline cursor-pointer"
                          >
                            도감 상세 →
                          </button>
                        )}
                      </div>
                      <PlayerSearchSelect
                        players={allBatterPool}
                        selectedId={matchBatterRow?.id || ''}
                        onSelect={setMatchBatterId}
                        accent="blue"
                        placeholder="타자 이름, 등번호, 팀명 검색..."
                      />
                    </div>

                    <div className="bg-card border-2 border-rose-500/50 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-rose-400">투수 선택</span>
                        {matchPitcherRow && (
                          <button
                            onClick={() => openPlayerProfile(matchPitcherRow.id, 'PITCHER')}
                            className="text-xs font-semibold text-rose-400 hover:underline cursor-pointer"
                          >
                            도감 상세 →
                          </button>
                        )}
                      </div>
                      <PlayerSearchSelect
                        players={allPitcherPool}
                        selectedId={matchPitcherRow?.id || ''}
                        onSelect={setMatchPitcherId}
                        accent="rose"
                        placeholder="투수 이름, 등번호, 팀명 검색..."
                      />
                    </div>
                  </section>

                  {matchBatter && matchPitcher ? (
                    <CrossMatchupPanel batter={matchBatter} pitcher={matchPitcher} period={comparePeriod} mlInsights={mlInsights} onOpenPlayer={openPlayerProfile} />
                  ) : (
                    <section className="bg-card rounded-xl py-10 px-4 text-center text-sm text-ink-2">
                      선수 시즌 기록을 불러오는 중...
                    </section>
                  )}
                </>
              ) : (
              <>
              <section className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                <div className="bg-card border-2 border-brand/50 rounded-xl p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-brand-soft">선수 A</span>
                    {compareData.a && (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-slate-300">종합 스탯 {compareData.a.totalPower}</span>
                        <TierBadge tier={compareData.a.tier} size="sm" />
                      </div>
                    )}
                  </div>
                  <PlayerSearchSelect
                    players={compareData.pool}
                    selectedId={compareData.a?.player.id || compareData.aId || ''}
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
                        className="text-xs font-semibold text-brand-soft hover:underline cursor-pointer"
                      >
                        도감 상세 보기 →
                      </button>
                    </div>
                  ) : compareData.aId ? (
                    <p className="text-[11px] text-ink-3 pt-1">선수 시즌 기록을 불러오는 중...</p>
                  ) : (
                    <p className="text-[11px] text-ink-3 pt-1">비교할 첫 번째 선수를 검색해 선택하세요.</p>
                  )}
                </div>

                {compareData.a && compareData.b && (
                  <div className="md:order-3 md:col-span-2 flex justify-center -my-1.5 md:my-0">
                    <button
                      type="button"
                      onClick={() => {
                        const aId = compareData.a.player.id;
                        const bId = compareData.b.player.id;
                        swapComparePlayers(aId, bId);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-card-2 border border-line text-xs font-bold text-slate-200 hover:text-white shadow"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5 text-brand-soft" />
                      선수 A ⇄ B 자리 바꾸기
                    </button>
                  </div>
                )}

                <div className="md:order-2 bg-card border-2 border-rose-500/50 rounded-xl p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-rose-400">선수 B</span>
                    {compareData.b && (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-slate-300">종합 스탯 {compareData.b.totalPower}</span>
                        <TierBadge tier={compareData.b.tier} size="sm" />
                      </div>
                    )}
                  </div>
                  <PlayerSearchSelect
                    players={compareData.pool}
                    selectedId={compareData.b?.player.id || compareData.bId || ''}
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
                        className="text-xs font-semibold text-rose-400 hover:underline cursor-pointer"
                      >
                        도감 상세 보기 →
                      </button>
                    </div>
                  ) : compareData.bId ? (
                    <p className="text-[11px] text-ink-3 pt-1">선수 시즌 기록을 불러오는 중...</p>
                  ) : (
                    <p className="text-[11px] text-ink-3 pt-1">비교할 두 번째 선수를 검색해 선택하세요.</p>
                  )}
                </div>
              </section>

              {!compareData.a || !compareData.b ? (
                (compareData.aId && !compareData.a) || (compareData.bId && !compareData.b) ? (
                  <section className="bg-card rounded-xl py-12 px-4 text-center">
                    <p className="text-sm font-bold text-white">선수 시즌 기록을 불러오는 중...</p>
                    <p className="mt-1.5 text-xs text-ink-2">선택한 선수의 전체 시즌 기록을 준비하고 있습니다.</p>
                  </section>
                ) : (
                  <section className="bg-card rounded-xl py-12 px-4 text-center">
                    <p className="text-sm font-bold text-white">선수 A와 선수 B를 모두 선택해 주세요</p>
                    <p className="mt-1.5 text-xs text-ink-2">
                      이름을 입력하면 가장 최신 시즌 기록과 소속팀이 함께 표시되며, 기본적으로 <strong className="text-slate-200">역대 통산</strong> 기록으로 비교합니다.
                    </p>
                  </section>
                )
              ) : (
              <>
              <BayesianSameRolePanel
                compareType={compareType}
                playerA={compareData.a.player}
                playerB={compareData.b.player}
                statsA={compareData.a.stats}
                statsB={compareData.b.stats}
                period={comparePeriod}
                eraBasis={eraBasis}
                mlInsights={mlInsights}
                onOpenPlayer={openPlayerProfile}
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
                    <strong>서로 다른 부리그 비교 안내:</strong>{' '}
                    <button
                      type="button"
                      onClick={() => openPlayerProfile(compareData.a.player.id, compareType)}
                      className="cursor-pointer font-bold hover:text-white hover:underline"
                    >
                      {compareData.a.player.name}
                    </button>
                    ({divA}) vs{' '}
                    <button
                      type="button"
                      onClick={() => openPlayerProfile(compareData.b.player.id, compareType)}
                      className="cursor-pointer font-bold hover:text-white hover:underline"
                    >
                      {compareData.b.player.name}
                    </button>
                    ({divB}).
                    {conv && compareType === 'BATTER' && ` 동일 선수 ${conv.pairCount}쌍 실측 기준 북원 OPS는 영서의 약 ${Math.round(conv.opsRatioBukwonOverYeongseo * 100)}% 수준입니다.`}
                    {conv && compareType === 'PITCHER' && ` 동일 선수 ${conv.pairCount}쌍 실측 기준 북원 ERA는 영서의 약 ${conv.eraRatioBukwonOverYeongseo}배 수준입니다.`}
                  </div>
                );
              })()}
              <section className="bg-card rounded-xl p-5 sm:p-6 space-y-5">
                <div className="flex items-center justify-between text-xs font-extrabold border-b border-line pb-3">
                  <button
                    type="button"
                    onClick={() => openPlayerProfile(compareData.a.player.id, compareType)}
                    className="cursor-pointer text-brand-soft hover:text-white hover:underline"
                    title={`${compareData.a.player.name} 선수 도감 보기`}
                  >
                    {compareData.a.player.name}
                  </button>
                  <span className="text-ink-2">
                    항목별 우위 비교 ({comparePeriod === 'ALL' ? '통산' : `${comparePeriod} 시즌`})
                  </span>
                  <button
                    type="button"
                    onClick={() => openPlayerProfile(compareData.b.player.id, compareType)}
                    className="cursor-pointer text-rose-400 hover:text-white hover:underline"
                    title={`${compareData.b.player.name} 선수 도감 보기`}
                  >
                    {compareData.b.player.name}
                  </button>
                </div>

                {(compareType === 'BATTER'
                  ? [
                      { label: '타율 (안타 확률)', a: compareData.a.stats.avg, b: compareData.b.stats.avg, fmt: formatRate, lowerBetter: false },
                      { label: '출루율 (살아나간 비율)', a: compareData.a.stats.obp, b: compareData.b.stats.obp, fmt: formatRate, lowerBetter: false },
                      { label: '장타율 (장타 능력)', a: compareData.a.stats.slg, b: compareData.b.stats.slg, fmt: formatRate, lowerBetter: false },
                      { label: '출루+장타 (OPS)', a: compareData.a.stats.ops, b: compareData.b.stats.ops, fmt: (v: number) => v.toFixed(3), lowerBetter: false },
                      { label: '통합 홈런', a: compareData.a.stats.hr, b: compareData.b.stats.hr, fmt: (v: number) => `${v}개`, lowerBetter: false },
                      ...(compareData.a.stats.hrOtf != null && compareData.b.stats.hrOtf != null
                        ? [
                            { label: '장외홈런 (담장넘김)', a: compareData.a.stats.hrOtf, b: compareData.b.stats.hrOtf, fmt: (v: number) => `${v}개`, lowerBetter: false },
                            { label: 'G홈런 (그라운드)', a: compareData.a.stats.hrG ?? 0, b: compareData.b.stats.hrG ?? 0, fmt: (v: number) => `${v}개`, lowerBetter: false },
                            ...(compareData.a.stats.hrUnclassified > 0 || compareData.b.stats.hrUnclassified > 0
                              ? [{ label: '미분류 홈런 (스코어북 미수록)', a: compareData.a.stats.hrUnclassified, b: compareData.b.stats.hrUnclassified, fmt: (v: number) => `${v}개`, lowerBetter: false }]
                              : [])
                          ]
                        : []),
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
            </div>
  );
}
