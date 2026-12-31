import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Award, ChevronDown, Flame, ShieldCheck, Sparkles, Target, TrendingUp } from 'lucide-react';
import {
  loadGameMlInsights,
  loadMathForecasts,
  loadMathPriors,
  type GameMlInsightsData,
  type MathForecastsData,
  type MathPriorsData,
} from '../math/mathData';
import { computeBatterStats, formatRate } from '../domain';
import { HelpTip, MethodologyDetails } from './Shared';

interface ProfileMathLabCardProps {
  playerId: string;
  playerType: 'BATTER' | 'PITCHER';
  batters: any[];
  pitchers?: any[];
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  /** 분할 로딩: 해당 선수의 보유 연도가 전부 로드됐는지 */
  isPlayerYearsComplete?: (id: string) => boolean;
  /** 디렉터리 선수 최신 정보(이름·최신팀) — 아직 다 로드되지 않은 “닮은 레전드”의 표시용 */
  playerDirectoryInfo?: (id: string) => { name?: string; team?: string; latestYear?: number } | null;
  /** 예상 성적 바로 아래에 이어 붙일 슬롯 — 표본 보정 기대 성적·닮은꼴 선수(ProfileMlInsightsSection) */
  afterExpected?: ReactNode;
}

function getPeakBatterSeason(seasons: any[] | undefined): { year: string; ops: number } | null {
  if (!seasons?.length) return null;
  const qualified = seasons.filter((s) => (s.pa || 0) >= 12);
  const candidates = qualified.length > 0 ? qualified : seasons;
  let best: { year: string; ops: number } | null = null;
  for (const s of candidates) {
    const st = computeBatterStats([s]);
    if (!best || st.ops > best.ops) {
      best = { year: String(s.year), ops: st.ops };
    }
  }
  return best;
}

export function ProfileMathLabCard({
  playerId,
  playerType,
  batters,
  pitchers,
  onOpenPlayer,
  isPlayerYearsComplete,
  playerDirectoryInfo,
  afterExpected,
}: ProfileMathLabCardProps) {
  const [priors, setPriors] = useState<MathPriorsData | null>(null);
  const [forecasts, setForecasts] = useState<MathForecastsData | null>(null);
  const [gameMl, setGameMl] = useState<GameMlInsightsData | null>(null);

  useEffect(() => {
    let alive = true;
    loadMathPriors().then((d) => alive && d && setPriors(d));
    loadMathForecasts().then((d) => alive && d && setForecasts(d));
    loadGameMlInsights().then((d) => alive && d && setGameMl(d));
    return () => {
      alive = false;
    };
  }, []);

  const batterLookup = useMemo(() => {
    const m = new Map<string, any>();
    for (const b of batters) m.set(b.id, b);
    return m;
  }, [batters]);

  const pitcherLookup = useMemo(() => {
    const m = new Map<string, any>();
    for (const p of pitchers || []) m.set(p.id, p);
    return m;
  }, [pitchers]);

  const selfBatter = playerType === 'BATTER' ? batterLookup.get(playerId) : null;
  const selfStats = useMemo(
    () => (selfBatter?.seasons?.length ? computeBatterStats(selfBatter.seasons) : null),
    [selfBatter]
  );

  const selfPitcher = playerType === 'PITCHER' ? pitcherLookup.get(playerId) : null;
  const selfPitcherStats = useMemo(() => {
    if (!selfPitcher?.seasons?.length) return null;
    let bf = 0;
    let so = 0;
    let bb = 0;
    let hbp = 0;
    let outs = 0;
    for (const s of selfPitcher.seasons) {
      outs += Number(s.outs) || 0;
      bf += Number(s.bf) || 0;
      so += Number(s.so) || 0;
      bb += Number(s.bb) || 0;
      hbp += Number(s.hbp) || 0;
    }
    return { bf, so, bb, hbp, outs };
  }, [selfPitcher]);

  const fc = playerType === 'BATTER' ? forecasts?.ops?.forecasts?.[playerId] : null;
  const cf = playerType === 'BATTER' ? gameMl?.conformalOps?.forecasts?.[playerId] : null;
  const beatsBaseline = Boolean(gameMl?.conformalOps?.beatsBaseline);
  const useUnifiedCf = Boolean(cf);
  const mip = playerType === 'BATTER' ? forecasts?.mipPassed?.[playerId] : null;
  const dtwList = playerType === 'BATTER' ? forecasts?.dtwLegends?.[playerId] : null;
  const batterQ = playerType === 'BATTER' ? gameMl?.batterQuality?.[playerId] : null;
  const batterS = playerType === 'BATTER' ? gameMl?.batterScouting?.batters?.[playerId] : null;
  const batterRoe = playerType === 'BATTER' ? gameMl?.errorAnalytics?.batterRoe?.[playerId] : null;
  const oppAdj = playerType === 'BATTER' ? gameMl?.oppAdj?.[playerId] : null;
  const pitcherL = playerType === 'PITCHER' ? gameMl?.pitcherLoad?.[playerId] : null;
  const pitcherLuck = playerType === 'PITCHER' ? gameMl?.errorAnalytics?.pitcherLuck?.[playerId] : null;
  const ttopCurve = playerType === 'PITCHER' ? gameMl?.ttopCurve : null;

  // 화면에 표시하는 공식 지표(경기 수·도루/성공률·출루율)는 공식 통산 기록(selfStats)을 우선한다.
  // (박스스코어 파생 스카우팅과 공식 통산표는 집계 범위·이벤트 파싱 차이로 미세하게 어긋날 수 있다)
  const officialS = useMemo(() => {
    const off = selfStats as any;
    if (!off) return null;
    const multiHit = batterS?.multiHit
      ? (() => {
          const games = off.g > 0 ? off.g : batterS.multiHit.games;
          return {
            ...batterS.multiHit,
            games,
            pct: games > 0 ? Math.round((batterS.multiHit.cnt / games) * 1000) / 10 : batterS.multiHit.pct,
            rbiPerG: games > 0 ? Math.round((off.rbi / games) * 100) / 100 : batterS.multiHit.rbiPerG
          };
        })()
      : null;
    const speedOps = batterS?.speedOps
      ? (() => {
          const sbAtt = (off.sb || 0) + (off.cs || 0);
          return {
            ...batterS.speedOps,
            sb: off.sb || 0,
            cs: off.cs || 0,
            sbPct: sbAtt >= 3 ? Math.round(((off.sb || 0) / sbAtt) * 1000) / 10 : null
          };
        })()
      : null;
    const roe = batterRoe
      ? (() => {
          const den = (off.ab || 0) + (off.bb || 0) + (off.hbp || 0) + (off.sf || 0);
          const obpOff = off.obp;
          const obpEff = den > 0 ? Math.min(1, (off.h + off.bb + off.hbp + batterRoe.roe) / den) : batterRoe.obpEff;
          return {
            ...batterRoe,
            obpOff: Math.round(obpOff * 1000) / 1000,
            obpEff: Math.round(obpEff * 1000) / 1000,
            obpGain: Math.round((obpEff - obpOff) * 1000) / 1000
          };
        })()
      : null;
    return { multiHit, speedOps, roe };
  }, [batterS, batterRoe, selfStats]);
  const scoutMultiHit = officialS?.multiHit ?? null;
  const scoutSpeedOps = officialS?.speedOps ?? null;
  const scoutRoe = officialS?.roe ?? null;

  const reliabilityItems = useMemo(() => {
    const stab = priors?.stabilization;
    if (!stab) return [];
    const buildItem = (
      label: string,
      k: number,
      n: number,
      stat: { m: number; mean: number; trueSd: number } | undefined,
      isPct: boolean
    ) => {
      if (!stat || n <= 0) return null;
      const w = n / (n + stat.m);
      const obs = k / n;
      const est = w * obs + (1 - w) * stat.mean;
      const se = Math.sqrt(Math.max(1e-7, (stat.mean * (1 - stat.mean)) / (n + stat.m)));
      const lo = Math.max(0, est - 1.96 * se);
      const hi = Math.min(1, est + 1.96 * se);
      const relPct = Math.round(w * 100);
      return {
        label,
        relPct,
        m: Math.round(stat.m),
        n: Math.round(n),
        estText: isPct ? `${(est * 100).toFixed(1)}%` : formatRate(est),
        ciText: isPct
          ? `${(lo * 100).toFixed(1)}~${(hi * 100).toFixed(1)}%`
          : `${formatRate(lo)}~${formatRate(hi)}`,
      };
    };

    if (playerType === 'BATTER' && selfStats && (selfStats.pa || 0) >= 5) {
      const sb = stab.batter;
      const sf = (selfStats as any).sf || 0;
      const obpN = selfStats.ab + selfStats.bb + selfStats.hbp + sf;
      return [
        buildItem('삼진율 K%', selfStats.so, selfStats.pa, sb.kPct, true),
        buildItem('선구안 BB+%', selfStats.bb + selfStats.hbp, selfStats.pa, sb.bbPct, true),
        buildItem('타율 AVG', selfStats.h, selfStats.ab, sb.avg, false),
        buildItem('출루율 OBP', selfStats.h + selfStats.bb + selfStats.hbp, obpN, sb.obp, false),
      ].filter(Boolean) as NonNullable<ReturnType<typeof buildItem>>[];
    }
    if (playerType === 'PITCHER' && selfPitcherStats && selfPitcherStats.bf >= 10) {
      const sp = stab.pitcher;
      return [
        buildItem('탈삼진율 K%', selfPitcherStats.so, selfPitcherStats.bf, sp.kPct, true),
        buildItem('볼넷·사구 BB%', selfPitcherStats.bb + selfPitcherStats.hbp, selfPitcherStats.bf, sp.bbPct, true),
      ].filter(Boolean) as NonNullable<ReturnType<typeof buildItem>>[];
    }
    return [];
  }, [priors?.stabilization, playerType, selfStats, selfPitcherStats]);

  if (
    !fc &&
    !cf &&
    !mip &&
    !batterQ &&
    !batterS &&
    !batterRoe &&
    !oppAdj &&
    !pitcherL &&
    !pitcherLuck &&
    (!dtwList || dtwList.length === 0) &&
    reliabilityItems.length === 0
  ) {
    // 수리통계 데이터가 없어도 뒤따르는 슬롯(닮은꼴·표본 보정 기대 성적)은 그대로 보여준다
    return <>{afterExpected}</>;
  }

  // Unified next-season (2027) target & band points
  const trendPts = fc?.trend || [];
  const nextYear = cf?.targetYear || (trendPts.length > 0 ? trendPts[trendPts.length - 1][0] + 1 : 2027);
  // 예상 OPS 단일 출처: 통합 예측(cf)이 있으면 항상 cf.mu 사용 (1.497 vs 1.509 혼선 제거)
  const nextMu = cf?.mu ?? fc?.mu ?? null;
  const nextLo =
    beatsBaseline && cf
      ? cf.lo90
      : fc
        ? Math.max(0.2, fc.mu - 1.645 * fc.sd)
        : cf?.lo90 ?? null;
  const nextHi =
    beatsBaseline && cf
      ? cf.hi90
      : fc
        ? Math.min(2.2, fc.mu + 1.645 * fc.sd)
        : cf?.hi90 ?? null;

  const allBandPts = [
    ...trendPts.map((t) => ({
      year: t[0],
      mu: t[1],
      lo: t[1] - 1.645 * t[2],
      hi: t[1] + 1.645 * t[2],
      raw: t.length >= 4 ? t[3] : null,
      isNext: false,
    })),
    ...(nextMu != null && nextLo != null && nextHi != null
      ? [{ year: nextYear, mu: nextMu, lo: nextLo, hi: nextHi, raw: null, isNext: true }]
      : []),
  ];

  // SVG coordinates for OU-Kalman + 2027 Conformal band
  // (3차) 점 라벨·y축 단위를 넣고 위아래 여백을 줄여 빈 공간을 없앴다
  const svgW = 460;
  const svgH = 150;
  const padL = 34;
  const padR = 14;
  const padT = 26;
  const padB = 22;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const valsForScale = allBandPts.flatMap((p) => [
    p.lo,
    p.hi,
    p.mu,
    ...(p.raw != null ? [p.raw] : []),
  ]);
  const minVal = valsForScale.length ? Math.max(0.2, Math.min(...valsForScale) - 0.06) : 0.5;
  const maxVal = valsForScale.length ? Math.min(2.3, Math.max(...valsForScale) + 0.06) : 1.3;

  // x축을 연도 간격 기준으로 배치해 미출전 시즌 구간(예: '18→'23)을 공백으로 보여준다.
  const yearMin = allBandPts.length ? Math.min(...allBandPts.map((p) => Number(p.year))) : 0;
  const yearMax = allBandPts.length ? Math.max(...allBandPts.map((p) => Number(p.year))) : 0;
  const mapX = (i: number) => {
    if (allBandPts.length <= 1) return padL + plotW / 2;
    if (yearMax > yearMin) {
      return padL + ((Number(allBandPts[i].year) - yearMin) / (yearMax - yearMin)) * plotW;
    }
    return padL + (i / (allBandPts.length - 1)) * plotW;
  };
  const mapY = (v: number) => padT + plotH - ((v - minVal) / Math.max(0.05, maxVal - minVal)) * plotH;

  const bandPolygon =
    allBandPts.length >= 2
      ? [
          ...allBandPts.map((p, i) => `${mapX(i).toFixed(1)},${mapY(p.hi).toFixed(1)}`),
          ...[...allBandPts]
            .reverse()
            .map((p, idx) => {
              const i = allBandPts.length - 1 - idx;
              return `${mapX(i).toFixed(1)},${mapY(p.lo).toFixed(1)}`;
            }),
        ].join(' ')
      : '';

  const cvMain = gameMl?.conformalOps?.cv;
  const cvKalman = forecasts?.ops?.cv?.kalman;

  const confBadge =
    cf?.confTier === 'high'
      ? { text: '표본 충분 · 신뢰도 높음', cls: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300' }
      : cf?.confTier === 'mid'
        ? { text: '표본 보통', cls: 'bg-sky-500/15 border-sky-500/35 text-sky-300' }
        : { text: '소표본 · 변동폭 주의', cls: 'bg-amber-500/15 border-amber-500/35 text-amber-300' };

  return (
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-brand/15 border border-brand/35 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-brand-soft" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-black text-white">AI 스카우팅 리포트</h2>
            <p className="text-[11px] text-ink-3">
              {playerType === 'PITCHER'
                ? '투구 부하 · 경기 지배력 · 수비 실책 피해(비자책) · 다른 이닝 바퀴 피로도'
                : '내년 예상 성적 · 진짜 실력 추세 · 타구 방향 · 몰아치기 · 타구 품질 · 표본 신뢰도'}
            </p>
          </div>
        </div>

        {/* 통계적으로 유의미한 급성장 시즌에만 노출되는 배지 */}
        {mip && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-amber-500/20 to-rose-500/20 border border-amber-400/50 text-xs font-black text-amber-200 whitespace-nowrap">
            <Award className="w-3.5 h-3.5 text-amber-300" />
            올 시즌 급성장 선정 ({mip.year} · 전년 대비 +{mip.delta.toFixed(3)})
            <HelpTip
              text={`전년(${mip.prevYear}) 대비 OPS가 통계적으로 유의하게 상승한 선수입니다. 우연이 아닌 성장인지 검증했으며, 상세 수치는 아래 '분석 방법론'에서 확인할 수 있습니다.`}
              label="급성장 선정 기준 설명"
              align="right"
            />
          </span>
        )}
      </div>

      {/* 0. 통합 2027 시즌 AI 스카우팅 예상 성적표 */}
      {useUnifiedCf && cf && (
        <div
          data-testid="mathlab-expected-card"
          className="bg-gradient-to-br from-brand/10 via-canvas/90 to-emerald-500/10 border border-brand/35 rounded-xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-black text-white">
                <Target className="w-4 h-4 text-amber-400" />
                {cf.targetYear || 2027} 시즌 AI 예상 성적표
              </span>
              {cf.div && (
                <span className="text-[11px] px-2 py-0.5 rounded-md bg-card-2 border border-line text-ink-2 font-bold">
                  {cf.div} 기준
                </span>
              )}
              {cf.pctRank != null && (
                <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-300 font-bold tabular-nums">
                  {cf.div || '리그'} 상위 {Math.max(1, Math.round(100 - cf.pctRank))}%
                </span>
              )}
            </div>
            <span className={`text-[11px] px-2.5 py-0.5 rounded-full border font-bold ${confBadge.cls}`}>
              {confBadge.text}
            </span>
          </div>

          {/* 타일 제목이 1줄이든 2줄이든(예: `예상 OPS (안정 예측 범위)`) 제목 영역 높이를 같게 잡아
              뒤따르는 큰 숫자의 베이스라인이 한 줄로 수평 정렬된다. */}
          <div
            data-testid="mathlab-expected-tiles"
            className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-stretch"
          >
            <div className="bg-canvas/85 border border-line/60 rounded-lg p-3 text-center flex flex-col">
              <p className="text-[11px] text-ink-3 leading-tight flex items-center justify-center min-h-[2.8em]">
                예상 타율 (AVG)
              </p>
              <p className="text-lg sm:text-xl font-black font-mono text-white tabular-nums mt-1 leading-none">
                {cf.avg != null ? formatRate(cf.avg) : '—'}
              </p>
              <p className="text-[11px] font-mono text-ink-3 mt-1 leading-tight min-h-[15px]">
                {cf.kPct != null ? `예상 삼진율 ${cf.kPct.toFixed(1)}%` : '\u00A0'}
              </p>
            </div>
            <div className="bg-canvas/85 border border-line/60 rounded-lg p-3 text-center flex flex-col">
              <p className="text-[11px] text-ink-3 leading-tight flex items-center justify-center min-h-[2.8em]">
                예상 출루율 (OBP)
              </p>
              <p className="text-lg sm:text-xl font-black font-mono text-brand-soft tabular-nums mt-1 leading-none">
                {cf.obp != null ? formatRate(cf.obp) : '—'}
              </p>
              <p className="text-[11px] font-mono text-ink-3 mt-1 leading-tight min-h-[15px]">
                {cf.bbPct != null ? `볼넷·사구율 ${cf.bbPct.toFixed(1)}%` : '\u00A0'}
              </p>
            </div>
            <div className="bg-canvas/85 border border-line/60 rounded-lg p-3 text-center flex flex-col">
              <p className="text-[11px] text-ink-3 leading-tight flex items-center justify-center min-h-[2.8em]">
                예상 장타율 (SLG)
              </p>
              <p className="text-lg sm:text-xl font-black font-mono text-emerald-300 tabular-nums mt-1 leading-none">
                {cf.slg != null ? formatRate(cf.slg) : '—'}
              </p>
              <p className="text-[11px] font-mono text-ink-3 mt-1 leading-tight min-h-[15px]">
                {cf.iso != null ? `순수장타 ${formatRate(cf.iso)}` : '\u00A0'}
              </p>
            </div>
            <div className="bg-canvas/85 border border-amber-400/35 rounded-lg p-3 text-center flex flex-col">
              <p className="text-[11px] text-amber-200 font-semibold leading-tight flex items-center justify-center min-h-[2.8em]">
                예상 OPS (안정 예측 범위)
              </p>
              <p className="text-lg sm:text-xl font-black font-mono text-amber-300 tabular-nums mt-1 leading-none">
                {cf.mu.toFixed(3)}
              </p>
              <p className="text-[11px] font-mono text-ink-3 mt-1 leading-tight min-h-[15px] tabular-nums">
                {cf.lo90.toFixed(3)} ~ {cf.hi90.toFixed(3)}
              </p>
            </div>
          </div>

          {cf.exp50 && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-canvas/75 border border-line/60 rounded-lg px-3 py-2 text-xs">
              <span className="font-bold text-slate-200">50타석(1시즌 기준) 기대 성적</span>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums text-[11px] sm:text-xs">
                <span className="text-ink-2">타수 <strong className="text-white">{cf.exp50.ab}</strong></span>
                <span className="text-ink-2">안타 <strong className="text-amber-300">{cf.exp50.h}</strong></span>
                <span className="text-ink-2">총루타 <strong className="text-sky-300">{cf.exp50.tb}</strong></span>
                <span className="text-ink-2">홈런 <strong className="text-rose-300">{cf.exp50.hr}</strong></span>
                <span className="text-ink-2">볼넷·사구 <strong className="text-emerald-300">{cf.exp50.bb}</strong></span>
                <span className="text-ink-2">삼진 <strong className="text-slate-300">{cf.exp50.so}</strong></span>
              </div>
            </div>
          )}

          {cvMain && (
            <div className="text-[11px] text-ink-3 leading-relaxed space-y-1">
              <p>
                원주리그 타자 {cvMain.n}명의 실제 시즌으로 검증한 결과,{' '}
                <strong className="text-white">{(cvMain.cov90 * 100).toFixed(1)}%</strong>가 AI 예상 범위 안에 적중했습니다.
              </p>
            </div>
          )}
        </div>
      )}

      {/* 0-2. 예상 성적 바로 아래 슬롯 — 표본 보정 기대 성적 · 닮은꼴 선수 TOP 3
          (2026-12-31 3차: 예상 성적·닮은꼴을 앞에 두고, 상세 진단·신뢰도는 뒤/접힘으로) */}
      {afterExpected}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* 1. 좌측: 잠재 기량 추세 + 스카우팅 진단 요약 + 박스스코어 실전 ML */}
        {(allBandPts.length >= 2 || batterS) && (
          <div className="lg:col-span-7 space-y-3">
            {allBandPts.length >= 2 && (
              <div className="bg-canvas/80 border border-line/70 rounded-xl p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-extrabold text-white inline-flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-cyan-400" />
                    잠재 기량 추세 및 {nextYear} {beatsBaseline && cf ? '실측 예측' : '추세 연장'} 범위
                  </span>
                  {nextMu != null && nextLo != null && nextHi != null && (
                    <span className="text-[11px] font-mono text-cyan-300 tabular-nums">
                      {nextYear} {beatsBaseline && cf ? '예측' : '추세'} {nextMu.toFixed(3)} ({nextLo.toFixed(3)} ~ {nextHi.toFixed(3)})
                    </span>
                  )}
                </div>

                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  className="w-full h-auto overflow-visible"
                  data-testid="trend-band-chart"
                >
                  <text x="4" y="13" fill="#9e9eb1" fontSize="11" fontWeight="bold" fontFamily="ui-monospace, monospace">
                    OPS
                  </text>
                  {[0, 0.5, 1].map((t) => {
                    const v = minVal + t * (maxVal - minVal);
                    const y = mapY(v);
                    return (
                      <g key={t}>
                        <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#2e2e3a" strokeDasharray="2 3" />
                        <text
                          x={padL - 6}
                          y={y + 3}
                          textAnchor="end"
                          fill="#9e9eb1"
                          fontSize="12"
                          fontFamily="ui-monospace, monospace"
                          data-testid="trend-band-y-tick"
                        >
                          {v.toFixed(2)}
                        </text>
                      </g>
                    );
                  })}

                  {bandPolygon && <polygon points={bandPolygon} fill="rgba(56, 189, 248, 0.16)" />}

                  {allBandPts.slice(1).map((p, idx) => {
                    const i = idx + 1;
                    const prev = allBandPts[i - 1];
                    const gap = Number(p.year) - Number(prev.year) > 1;
                    return (
                      <line
                        key={`seg-${p.year}`}
                        x1={mapX(i - 1).toFixed(1)}
                        y1={mapY(prev.mu).toFixed(1)}
                        x2={mapX(i).toFixed(1)}
                        y2={mapY(p.mu).toFixed(1)}
                        stroke="#38bdf8"
                        strokeWidth="2.4"
                        strokeDasharray={gap ? '5 4' : undefined}
                        opacity={gap ? 0.65 : 1}
                      >
                        {gap && <title>{`${prev.year}→${p.year} 미출전 구간(점선)`}</title>}
                      </line>
                    );
                  })}

                  {allBandPts.map((p, i) => {
                    const cx = mapX(i);
                    const cy = mapY(p.mu);
                    return (
                      <g key={p.year}>
                        {p.raw != null && (
                          <circle cx={cx} cy={mapY(p.raw)} r="3.2" fill="#f59e0b" opacity="0.85">
                            <title>{`${p.year} 실제 시즌 OPS: ${p.raw.toFixed(3)}`}</title>
                          </circle>
                        )}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={p.isNext ? 5.0 : 3.8}
                          fill={p.isNext ? '#fbbf24' : '#38bdf8'}
                          stroke="#131418"
                          strokeWidth="1.5"
                        >
                          <title>{`${p.year} ${p.isNext ? (beatsBaseline && cf ? 'AI 다음 시즌 예측 OPS (90% 실측 구간)' : '잠재 기량 기반 예측') : '잠재 기량 추세(기복 보정)'}: ${p.mu.toFixed(3)} (범위 ${p.lo.toFixed(3)}~${p.hi.toFixed(3)})`}</title>
                        </circle>
                        <text x={cx} y={svgH - 5} textAnchor="middle" fill={p.isNext ? '#fbbf24' : '#9e9eb1'} fontSize="12" fontWeight={p.isNext ? 'bold' : 'normal'}>
                          {p.isNext ? `${String(p.year).slice(2)}예상` : `${String(p.year).slice(2)}년`}
                        </text>
                        {(() => {
                          // 점 라벨 — 추세/예측값(mu). 실제 시즌 점이 더 위에 있으면 그 위에 붙인다.
                          const anchorY = Math.min(cy, p.raw != null ? mapY(p.raw) : cy);
                          const labelY = anchorY - 8 < 15 ? anchorY + 17 : anchorY - 8;
                          return (
                            <text
                              x={cx}
                              y={labelY}
                              textAnchor="middle"
                              fill={p.isNext ? '#fbbf24' : '#e2e8f0'}
                              fontSize="12"
                              fontWeight={p.isNext ? 'bold' : '600'}
                              stroke="#0b1120"
                              strokeWidth="3"
                              paintOrder="stroke"
                              fontFamily="ui-monospace, monospace"
                              data-testid="trend-point-label"
                            >
                              {p.mu.toFixed(2)}
                            </text>
                          );
                        })()}
                      </g>
                    );
                  })}
                </svg>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-3">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-sky-400 inline-block" /> 잠재 기량 추세선 (과거 시즌 기복 제거)
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" /> 실제 시즌 기록 / {nextYear} 예측치
                  </span>
                  <span>
                    음영: 과거는 잠재 기량 90% 구간 ·{' '}
                    {beatsBaseline && cf
                      ? `${nextYear}년은 다음 시즌 90% 실측 예측 구간`
                      : `${nextYear}년은 잠재 기량 추세 연장 90% 구간`}
                  </span>
                </div>

                {/* 하단 3종 실전 스카우팅 진단 요약 스트립 (중복됐던 '선구안·50타석' 카드는 제거) */}
                {(() => {
                  const lastObserved = [...allBandPts].reverse().find((p) => !p.isNext);
                  const latestSeason = selfBatter?.seasons?.[0] || null;
                  const latestSeasonOps = latestSeason ? computeBatterStats([latestSeason]).ops : null;
                  const peakSeason = getPeakBatterSeason(selfBatter?.seasons);
                  const rawRef = latestSeasonOps ?? lastObserved?.raw ?? null;
                  const gapTrend = rawRef != null && lastObserved ? rawRef - lastObserved.mu : null;
                  const bandHalf = nextHi != null && nextLo != null ? (nextHi - nextLo) / 2 : null;

                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2.5 border-t border-line/60 text-center">
                      <div className="bg-card-2 rounded-lg p-2">
                        <p className="text-[11px] text-ink-3">최근 실력 흐름</p>
                        <p
                          className={`text-xs font-extrabold mt-0.5 ${
                            gapTrend == null
                              ? 'text-ink-2'
                              : gapTrend >= 0.08
                                ? 'text-emerald-300'
                                : gapTrend <= -0.08
                                  ? 'text-sky-300'
                                  : 'text-white'
                          }`}
                        >
                          {gapTrend == null
                            ? '추세 추적중'
                            : gapTrend >= 0.08
                              ? '상승세 · 평균 이상'
                              : gapTrend <= -0.08
                                ? '저평가 · 반등 여지↑'
                                : '기복 없이 꾸준함'}
                        </p>
                        <p className="text-[11px] font-mono text-ink-3 mt-0.5 tabular-nums">
                          {rawRef != null ? `최근 ${rawRef.toFixed(3)}` : '—'}
                        </p>
                      </div>

                      <div className="bg-card-2 rounded-lg p-2">
                        <p className="text-[11px] text-ink-3">최고 전성기 시즌</p>
                        <p className="text-sm font-black font-mono text-amber-300 mt-0.5 tabular-nums">
                          {peakSeason ? peakSeason.ops.toFixed(3) : '—'}
                        </p>
                        <p className="text-[11px] font-mono text-ink-3 mt-0.5 tabular-nums">
                          {peakSeason ? `'${peakSeason.year.slice(2)} 시즌 최고` : '—'}
                        </p>
                      </div>

                      <div className="bg-card-2 rounded-lg p-2">
                        <p className="text-[11px] text-ink-3">기량 안정도</p>
                        <p className="text-sm font-black font-mono text-cyan-300 mt-0.5 tabular-nums">
                          {bandHalf != null ? `±${bandHalf.toFixed(3)}` : '—'}
                        </p>
                        <p className="text-[11px] text-ink-3 mt-0.5">
                          {bandHalf == null ? '—' : bandHalf <= 0.22 ? '기복 적은 안정형' : bandHalf <= 0.34 ? '표준 변동폭' : '소표본·고변동'}
                        </p>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* 실전 박스스코어 타격 스타일 · 상황 궁합 */}
            {batterS && (
              <div className="bg-canvas/80 border border-line/70 rounded-xl p-3.5 sm:p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-white inline-flex items-center gap-1.5">
                    <Flame className="w-3.5 h-3.5 text-amber-400" />
                    실전 박스스코어 타격 스타일 · 상황 궁합
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {batterS.dnaTag && (
                      <span className="text-[11px] px-2 py-0.5 rounded-md bg-brand/20 border border-brand/40 text-brand-soft font-bold">
                        {batterS.dnaTag}
                      </span>
                    )}
                    {batterS.bestRole && (
                      <span className="text-[11px] px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 font-bold">
                        {batterS.bestRole}
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {batterS.clutchTag && batterS.earlyWoba != null && batterS.lateWoba != null && (
                    <div className="bg-card-2 rounded-lg p-2.5 space-y-0.5">
                      <p className="text-[11px] text-ink-3">이닝별 집중력</p>
                      <p className="text-xs font-extrabold text-amber-200">{batterS.clutchTag}</p>
                      <p className="text-[11px] font-mono text-ink-2 tabular-nums">
                        초반(1~3이닝) {formatRate(batterS.earlyWoba)} · 후반(4~7이닝) {formatRate(batterS.lateWoba)}
                      </p>
                    </div>
                  )}

                  {/* 수정: 구장·시간대 타일은 요약 탭 스플릿으로 이관(2026-12-31 2차) — 스카우팅 탭과 중복 방지 */}

                  {batterS.sprayStyle && (
                    <div className="bg-card-2 rounded-lg p-2.5 space-y-1">
                      <p className="text-[11px] text-ink-3">타구 방향 · 스윙 성향</p>
                      <p className="text-xs font-extrabold text-emerald-200">{batterS.sprayStyle.tag}</p>
                      <div className="h-1.5 rounded-full overflow-hidden flex bg-canvas/80">
                        <div className="bg-sky-400" style={{ width: `${batterS.sprayStyle.leftPct}%` }} />
                        <div className="bg-emerald-400" style={{ width: `${batterS.sprayStyle.centerPct}%` }} />
                        <div className="bg-amber-400" style={{ width: `${batterS.sprayStyle.rightPct}%` }} />
                      </div>
                      <p className="text-[11px] font-mono text-ink-2 tabular-nums">
                        좌 {batterS.sprayStyle.leftPct}% · 중 {batterS.sprayStyle.centerPct}% · 우 {batterS.sprayStyle.rightPct}%
                      </p>
                    </div>
                  )}
                </div>

                {(scoutMultiHit || scoutSpeedOps) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {scoutMultiHit && (
                      <div className="bg-card-2 rounded-lg p-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] text-ink-3">멀티히트 · 해결사 폭발력</p>
                          <p className="text-xs font-extrabold text-rose-200 leading-snug break-keep">{scoutMultiHit.tag}</p>
                        </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <p className="text-xs font-black text-white">2안타+ {scoutMultiHit.pct}%</p>
                          <p className="text-[10px] text-ink-3">
                            {scoutMultiHit.cnt}/{scoutMultiHit.games}G · 경기당 {scoutMultiHit.rbiPerG.toFixed(2)}타점
                          </p>
                        </div>
                      </div>
                    )}

                    {scoutSpeedOps && (
                      <div className="bg-card-2 rounded-lg p-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] text-ink-3">기동력 · 작전 기여</p>
                          <p className="text-xs font-extrabold text-cyan-200 leading-snug break-keep">{scoutSpeedOps.tag}</p>
                        </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <p className="text-xs font-black text-white">
                            도루 {scoutSpeedOps.sb}회
                            {scoutSpeedOps.sbPct != null ? ` (${scoutSpeedOps.sbPct}%)` : ''}
                          </p>
                          <p className="text-[10px] text-ink-3">
                            내야안타 {scoutSpeedOps.ifh} · 번트·희생 {scoutSpeedOps.bunt + scoutSpeedOps.sac}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}

              </div>
            )}
          </div>
        )}

        {/* 2. 우측: 성장 그래프 닮은 레전드 + 타구 품질 진단 / 투구부하 */}
        <div className={`${allBandPts.length >= 2 || batterS ? 'lg:col-span-5' : 'lg:col-span-12'} space-y-3`}>


          {reliabilityItems.length > 0 && (
            <details
              data-testid="mathlab-reliability-details"
              className="group bg-canvas/80 border border-line/70 rounded-xl text-xs"
            >
              <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden px-3.5 py-2.5">
                <span className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-extrabold text-white min-w-0">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate">표본 신뢰도 · 95% 진짜 실력 구간</span>
                  </span>
                  <span className="inline-flex items-center gap-1 shrink-0 text-[11px] text-ink-3">
                    상세
                    <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
                  </span>
                </span>
                <span
                  data-testid="mathlab-reliability-summary"
                  className="mt-1 block font-mono text-[11px] text-ink-2 tabular-nums leading-snug"
                >
                  {reliabilityItems
                    .map((it) => `${it.label.replace(/\s.*$/, '')} 신뢰 ${it.relPct}%`)
                    .join(' · ')}
                </span>
              </summary>
              <div className="px-3.5 pb-3.5 pt-2.5 border-t border-line/50 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-ink-2">
                    지금 기록이 진짜 실력을 얼마나 보여주는지 (표본 안정화 기준 반영)
                  </span>
                  <span className="text-[11px] font-mono text-ink-3">원주 KR-21 기준</span>
                </div>
                <div
                  className={`grid gap-2 ${
                    reliabilityItems.length === 2
                      ? 'grid-cols-1 sm:grid-cols-2'
                      : 'grid-cols-2'
                  }`}
                >
                  {reliabilityItems.map((it) => {
                    const barCls =
                      it.relPct >= 75
                        ? 'bg-emerald-400 text-emerald-300'
                        : it.relPct >= 50
                          ? 'bg-sky-400 text-sky-300'
                          : 'bg-amber-400 text-amber-300';
                    return (
                      <div key={it.label} className="bg-card-2 rounded-lg p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          <span className="text-ink-2 font-bold whitespace-nowrap">{it.label}</span>
                          <span
                            className={`font-mono font-black tabular-nums whitespace-nowrap shrink-0 ${barCls.split(' ')[1]}`}
                          >
                            신뢰 {it.relPct}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-canvas overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barCls.split(' ')[0]}`}
                            style={{ width: `${it.relPct}%` }}
                          />
                        </div>
                        <div className="flex flex-wrap items-baseline justify-between gap-x-1 gap-y-0.5 font-mono tabular-nums">
                          <span className="text-xs font-black text-white">{it.estText}</span>
                          <span className="text-[10px] text-ink-3 whitespace-nowrap">95% {it.ciText}</span>
                        </div>
                        <p className="text-[10px] font-mono text-ink-3">
                          누적 {it.n} / 기준 M={it.m}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </details>
          )}

          {batterQ && (
            <div className="bg-canvas/80 border border-line/70 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xs font-extrabold text-white">타구 품질 진단 · 운 vs 실력 비교</h3>
                  {batterQ.xwobaPct != null && (
                    <span className="text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 font-bold tabular-nums">
                      상위 {Math.max(1, Math.round(100 - batterQ.xwobaPct))}%
                    </span>
                  )}
                  {oppAdj && (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-sky-200 font-bold tabular-nums">
                      상대 투수력 보정 {oppAdj.delta >= 0 ? '+' : ''}
                      {oppAdj.delta.toFixed(3)} wOBA
                      <HelpTip
                        text={`최근 2년 동안 상대한 투수진의 난이도를 반영해 보정한 값입니다 (${oppAdj.den}타수+출루 기준). 상대 투수가 평균보다 강했으면 보정값이 플러스로 나타납니다.`}
                        label="상대 투수력 보정 설명"
                      />
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-mono text-ink-3">{batterQ.boxPa}타석 실측</span>
              </div>

              {batterQ.luckGap != null && (
                <div>
                  <span
                    className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                      (batterQ.luckZ ?? 0) <= -0.9 || batterQ.luckGap <= -0.025
                        ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                        : (batterQ.luckZ ?? 0) >= 0.9 || batterQ.luckGap >= 0.025
                          ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                          : 'bg-card-2 border-line text-ink-2'
                    }`}
                  >
                    {(batterQ.luckZ ?? 0) <= -0.9 || batterQ.luckGap <= -0.025
                      ? `잘 맞은 타구 대비 불운 (${batterQ.luckGap.toFixed(3)}) · 반등 유력`
                      : (batterQ.luckZ ?? 0) >= 0.9 || batterQ.luckGap >= 0.025
                        ? `타구질 대비 고효율 (+${batterQ.luckGap.toFixed(3)}) · 행운 동반`
                        : `타구 품질과 실제 성적 일치 (${batterQ.luckGap >= 0 ? '+' : ''}${batterQ.luckGap.toFixed(3)})`}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-center">
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">타구질 기대 wOBA</p>
                  <p className="text-sm font-black font-mono text-amber-300 tabular-nums">{formatRate(batterQ.xwoba)}</p>
                  <p className="text-[11px] font-mono text-ink-3">실제 {formatRate(batterQ.woba)}</p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">타구질 기대 타율</p>
                  <p className="text-sm font-black font-mono text-white tabular-nums">{formatRate(batterQ.xba)}</p>
                  {batterQ.xslg != null && (
                    <p className="text-[11px] font-mono text-ink-3">기대장타 {formatRate(batterQ.xslg)}</p>
                  )}
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3 inline-flex items-center gap-1">
                    기대 xBABIP
                    <HelpTip
                      text="순수 타구 궤적·방향만으로 추정한 기대 인플레이 타율입니다."
                      label="기대 xBABIP 설명"
                    />
                  </p>
                  <p className="text-sm font-black font-mono text-emerald-300 tabular-nums">
                    {batterQ.xbabip != null ? formatRate(batterQ.xbabip) : '—'}
                  </p>
                  {batterQ.babip != null && (
                    <p className="text-[11px] font-mono text-ink-3">실제 {formatRate(batterQ.babip)}</p>
                  )}
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">외야 타구율</p>
                  <p className="text-sm font-black font-mono text-sky-300 tabular-nums">{batterQ.ofPct}%</p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">최근 5G OPS</p>
                  <p className="text-sm font-black font-mono text-emerald-300 tabular-nums">
                    {batterQ.ewma5Ops != null ? batterQ.ewma5Ops.toFixed(3) : '—'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {scoutRoe && (
            <div className="bg-canvas/80 border border-line/70 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold text-white">수비 압박 · 체감 출루율 (실책유발)</h3>
                <span className="text-[11px] font-mono text-emerald-300 font-bold">
                  상대 실책유발 {scoutRoe.roe}회 ({scoutRoe.roePct}%)
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">공식 출루율</p>
                  <p className="text-sm font-black font-mono text-slate-200 tabular-nums">
                    {formatRate(scoutRoe.obpOff)}
                  </p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">체감 출루율(ROE+)</p>
                  <p className="text-sm font-black font-mono text-amber-300 tabular-nums">
                    {formatRate(scoutRoe.obpEff)}
                  </p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">숨은 출루 보너스</p>
                  <p className="text-sm font-black font-mono text-emerald-300 tabular-nums">
                    +{formatRate(scoutRoe.obpGain)}
                  </p>
                </div>
              </div>
            </div>
          )}

          {pitcherL && (
            <div className="bg-canvas/80 border border-line/70 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold text-white">박스스코어 투구 부하 · 경기 지배력</h3>
                <span className="text-[11px] font-mono text-ink-3">{pitcherL.g}경기 등판 기준</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">평균 투구수</p>
                  <p className="text-sm font-black font-mono text-white tabular-nums">
                    {pitcherL.avgNp != null ? `${pitcherL.avgNp}구` : '—'}
                  </p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">최다 투구수</p>
                  <p className="text-sm font-black font-mono text-amber-300 tabular-nums">
                    {pitcherL.maxNp != null ? `${pitcherL.maxNp}구` : '—'}
                  </p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">평균 게임스코어</p>
                  <p className="text-sm font-black font-mono text-brand-soft tabular-nums">
                    {pitcherL.avgGsc != null ? `${pitcherL.avgGsc}점` : '—'}
                  </p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">단축휴식 등판</p>
                  <p className="text-sm font-black font-mono text-rose-300 tabular-nums">
                    {pitcherL.shortRestPct != null ? `${pitcherL.shortRestPct}%` : '—'}
                  </p>
                </div>
              </div>
              {ttopCurve && ttopCurve.length === 3 && (
                <div className="pt-2.5 border-t border-line/60 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-bold text-slate-200">
                      원주 리그 타순 바퀴 피로 효과
                      <HelpTip
                        text="같은 경기 안에서 타순이 1바퀴·2바퀴·3바퀴로 돌수록 상대 타자 공략이 얼마나 달라지는지 비교한 값입니다."
                        label="타순 바퀴 피로 효과 설명"
                      />
                    </span>
                    <span className="font-mono text-ink-3">
                      동일 완투 {ttopCurve[0].starts.toLocaleString()}경기 내 페어링
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    {ttopCurve.map((row) => (
                      <div key={row.tto} className="bg-card-2/80 border border-line/50 rounded-lg p-2">
                        <p className="text-[10px] text-ink-3">{row.label}</p>
                        <p
                          className={`text-xs font-black font-mono tabular-nums mt-0.5 ${
                            row.tto === 3 ? 'text-rose-300' : row.tto === 2 ? 'text-emerald-300' : 'text-white'
                          }`}
                        >
                          피OPS {row.ops.toFixed(3)}
                        </p>
                        <p className="text-[10px] font-mono text-ink-3 tabular-nums">
                          삼진 {row.kPct.toFixed(1)}% · 볼넷 {row.bbPct.toFixed(1)}%
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {pitcherLuck && (
            <div className="bg-canvas/80 border border-line/70 rounded-xl p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold text-white">수비 실책 피해 지수 (비자책 불운 보정)</h3>
                <span
                  className={`text-[11px] px-2 py-0.5 rounded-full border font-bold ${
                    pitcherLuck.unearnedPct >= 30
                      ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
                      : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                  }`}
                >
                  {pitcherLuck.unearnedPct >= 30 ? '수비 도움 부족 · 실력 대비 불운' : '수비 호흡 양호'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">비자책 실점 비중</p>
                  <p className="text-sm font-black font-mono text-sky-300 tabular-nums">
                    {pitcherLuck.unearnedPct.toFixed(1)}%
                  </p>
                  <p className="text-[11px] font-mono text-ink-3">
                    야수들이 날린 점수 {pitcherLuck.unearned}점 / 총 {pitcherLuck.r}실점
                  </p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">7이닝 환산 총실점</p>
                  <p className="text-sm font-black font-mono text-rose-300 tabular-nums">
                    {pitcherLuck.ra7.toFixed(2)}
                  </p>
                </div>
                <div className="bg-card-2 rounded-lg p-2">
                  <p className="text-[11px] text-ink-3">7이닝 환산 ERA</p>
                  <p className="text-sm font-black font-mono text-emerald-300 tabular-nums">
                    {pitcherLuck.era7.toFixed(2)}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <MethodologyDetails>
        {playerType === 'BATTER' ? (
          <>
            <p>
              • 2027 시즌 예상 성적: 다변량 컴포넌트 GBDT 예측에 Conformal(CQR) 적응형 90% 구간을 적용했습니다.
              {cvMain ? (
                <>
                  {' '}실측 검증(타자 {cvMain.n}명) wMAE {cvMain.wMAE.toFixed(3)} · wRMSE {cvMain.wRMSE.toFixed(3)} ·
                  구간 적중률 {(cvMain.cov90 * 100).toFixed(1)}%{cvKalman ? ` · 비교 모형 OU-Kalman 평균 회귀 필터 wMAE ${cvKalman.wMAE.toFixed(3)}` : ''}.
                </>
              ) : null}
            </p>
            <p>• 잠재 기량 추세: 시즌별 성적을 OU-Kalman(평균 회귀 칼만 필터)으로 평활해 기량 추세선과 90% 범위를 추정합니다.</p>
            <p>
              • 급성장 선정: 전년 대비 OPS 상승을 z-통계량으로 검증한 뒤 BH-FDR로 다중검정을 보정합니다(mip z={mip?.z ?? '—'}, q={mip?.q ?? '—'}).
            </p>
            <p>• 상대 투수력 보정은 최근 2년 상대 투수진 난이도를 Ridge 회귀(리지 보정)로 보정한 값입니다.</p>
            <p>• 타순 바퀴 피로도는 Within-Start TTOP(같은 경기 안 1·2·3번째 바퀴 피OPS 비교)로 계산합니다.</p>
            <p>• 표본 신뢰도는 원주 KR-21 안정화 기준(50% 신뢰 타석 M 반영)으로 계산합니다.</p>
          </>
        ) : (
          <>
            <p>• 표본 신뢰도 &amp; 95% 구간: 투수의 탈삼진율(K%)·볼넷·사구(BB%)를 원주 KR-21 안정화 기준(50% 신뢰 표본 M 반영)으로 수축해 추정합니다.</p>
            <p>• 박스스코어 투구 부하 · 경기 지배력: 경기별 투구수·게임스코어와 단축휴식 등판 비율을 박스스코어 기준으로 집계합니다.</p>
            <p>• 타순 바퀴 피로도는 Within-Start TTOP(같은 경기 안 1·2·3번째 바퀴 피OPS 비교)로 계산합니다.</p>
            <p>• 수비 실책 피해 지수는 비자책 실점 비중과 7이닝 환산 실점을 박스스코어에서 집계합니다.</p>
          </>
        )}
      </MethodologyDetails>
    </section>
  );
}
