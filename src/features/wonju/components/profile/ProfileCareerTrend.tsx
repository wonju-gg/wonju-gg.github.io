import { ChevronDown, TrendingUp, Trophy } from 'lucide-react';
import { formatRate } from '../../domain';
import { formatBasisDate } from '../../basis';

export type ProfileCareerTrendProps = {
  selectedPlayer: { type: string };
  profileData: any;
  eraBasis: number;
  basisDate?: string | null;
};

type TrendSlot =
  | { kind: 'season'; year: string; val: number; sampleText: string; leagueAvg: number | null }
  | { kind: 'gap'; label: string; title: string };

/** 막대 높이가 쓰는 차트 영역 비율(%) — 위쪽 26%는 값·표본 라벨 자리로 비워 둔다 */
const CHART_PCT = 74;

/** 달력 연도 연속 축 슬롯 — 출전 없는 해는 빈 구간(미출전)으로 끊는다 (여러 해면 한 슬롯으로 압축) */
export function buildTrendSlots(rows: any[], isBatter: boolean): TrendSlot[] {
  const sorted = [...(rows || [])].sort((a, b) => Number(a.year) - Number(b.year));
  const slots: TrendSlot[] = [];
  let prevYear: number | null = null;
  for (const s of sorted) {
    const year = Number(s.year);
    if (prevYear != null && year > prevYear + 1) {
      const gapStart = prevYear + 1;
      const gapEnd = year - 1;
      slots.push({
        kind: 'gap',
        label: gapStart === gapEnd ? `${String(gapStart).slice(2)}년` : `${String(gapStart).slice(2)}–${String(gapEnd).slice(2)}년`,
        title: gapStart === gapEnd ? `${gapStart}년` : `${gapStart}–${gapEnd}년`
      });
    }
    const computed = s.computed || {};
    slots.push({
      kind: 'season',
      year: String(s.year),
      val: isBatter ? Number(computed.ops || 0) : Number(computed.era || 0),
      sampleText: isBatter ? `${computed.pa ?? 0}타석` : `${computed.ipDisplay ?? '0.0'}이닝`,
      leagueAvg: typeof s.leagueAvg === 'number' && Number.isFinite(s.leagueAvg) ? s.leagueAvg : null
    });
    prevYear = year;
  }
  return slots;
}

/** 0부터 시작하는 y축 상한·눈금 — 실제 최대값(값·리그 평균) 기준으로 눈금 단위를 고른다 */
export function trendAxis(maxValue: number, isBatter: boolean): { yMax: number; ticks: number[] } {
  const candidates = isBatter ? [0.3, 0.6, 0.9, 1.2, 1.5] : [1, 2, 3, 5, 10, 20];
  const safeMax = Math.max(0.1, maxValue * 1.05);
  const step = candidates.find((c) => safeMax / c <= 4.5) ?? candidates[candidates.length - 1];
  const steps = Math.max(1, Math.ceil(safeMax / step - 1e-9));
  const yMax = Number((steps * step).toFixed(4));
  const ticks: number[] = [];
  for (let i = 0; i <= steps; i += 1) ticks.push(Number((i * step).toFixed(4)));
  return { yMax, ticks };
}

/** 시즌별 OPS(투수는 평균자책) 추이 — 막대는 0부터, y축 눈금 · 달력 연도 연속 축 · 리그 평균 점선 */
export function ProfileCareerTrend({ selectedPlayer, profileData, eraBasis }: ProfileCareerTrendProps) {
  const isBatter = selectedPlayer.type === 'BATTER';
  const slots = buildTrendSlots(profileData.trendRows || [], isBatter);
  if (slots.length === 0) return null;

  const seasonSlots = slots.filter((s): s is Extract<TrendSlot, { kind: 'season' }> => s.kind === 'season');
  const latest = seasonSlots[seasonSlots.length - 1];
  const first = seasonSlots[0];
  const careerVal = isBatter ? profileData.careerStats.ops : profileData.careerStats.eraSafe;
  const diff = latest && careerVal != null ? latest.val - careerVal : null;

  const rawMax = Math.max(
    0.1,
    ...seasonSlots.map((s) => (Number.isFinite(s.val) ? s.val : 0)),
    ...seasonSlots.map((s) => (s.leagueAvg != null ? s.leagueAvg : 0))
  );
  const { yMax, ticks } = trendAxis(rawMax, isBatter);
  const fmt = (v: number) => (isBatter ? v.toFixed(3) : v.toFixed(2));
  const fmtTick = (v: number) => (isBatter ? v.toFixed(1) : String(Number.isInteger(v) ? v : v.toFixed(1)));
  const latestYear = profileData.uniqueYears?.[0];
  const latestAvg = latest?.leagueAvg ?? null;

  return (
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5" data-testid="profile-trend-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
            시즌별 {isBatter ? 'OPS' : `평균자책 (${eraBasis}이닝)`} 추이
          </h2>
          {/* 범위 한 줄 — 기간 · 리그 · 표본 */}
          <p className="mt-1 text-[11px] text-ink-3 leading-relaxed">
            원주 리그 정규리그(북원+영서 합산) · {first.year}–{latest.year} 최근 {seasonSlots.length}시즌 · 막대 ={' '}
            {isBatter ? 'OPS(0부터)' : '평균자책(0부터 · 낮을수록 우수)'}
          </p>
        </div>
        {latest && (
          <span className="text-[11px] px-2.5 py-1 rounded-lg bg-canvas border border-line font-mono tabular-nums whitespace-nowrap shrink-0">
            최근 {latest.year}년 {fmt(latest.val)}
            {diff != null && (
              <span
                className={`ml-1.5 font-bold ${
                  isBatter ? (diff >= 0 ? 'text-emerald-300' : 'text-sky-300') : diff <= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {diff >= 0 ? '+' : ''}
                {fmt(diff)} vs 원주 리그 통산
              </span>
            )}
          </span>
        )}
      </div>

      <div className="mt-4 flex gap-1.5 sm:gap-2" data-testid="profile-trend-chart">
        {/* y축 눈금 — 0부터 실제 최대값 기준 */}
        <div className="relative w-7 sm:w-8 shrink-0 h-44" aria-hidden="true">
          {ticks.map((t) => (
            <span
              key={t}
              data-testid="trend-y-tick"
              className="absolute right-0 -translate-y-1/2 text-[10px] font-mono text-ink-3 tabular-nums leading-none"
              style={{ top: `${100 - (t / yMax) * CHART_PCT}%` }}
            >
              {fmtTick(t)}
            </span>
          ))}
        </div>

        <div className="relative flex-1 min-w-0">
          <div className="relative h-44" data-testid="trend-plot">
            {/* 눈금선 */}
            {ticks.map((t) => (
              <div
                key={`grid-${t}`}
                className={`absolute inset-x-0 border-t ${t === 0 ? 'border-line' : 'border-line/45'}`}
                style={{ top: `${100 - (t / yMax) * CHART_PCT}%` }}
                aria-hidden="true"
              />
            ))}
            {/* 리그 평균 점선 — 시즌별 평균을 그 시즌 막대 위에만 긋는다(출전 없는 해에서 끊김) */}
            <svg className="absolute inset-0 h-full w-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {slots.map((slot, i) => {
                if (slot.kind !== 'season' || slot.leagueAvg == null) return null;
                const x1 = ((i + 0.2) / slots.length) * 100;
                const x2 = ((i + 0.8) / slots.length) * 100;
                const y = 100 - (slot.leagueAvg / yMax) * CHART_PCT;
                return (
                  <line
                    key={slot.year}
                    data-testid="trend-league-line"
                    x1={x1}
                    x2={x2}
                    y1={y}
                    y2={y}
                    stroke="#f1d58c"
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </svg>

            {/* 막대 — 0부터 시작 */}
            <div className="absolute inset-0 flex items-end gap-1.5 sm:gap-2.5 px-0.5">
              {slots.map((slot) =>
                slot.kind === 'gap' ? (
                  <div
                    key={`gap-${slot.label}`}
                    data-testid="trend-gap"
                    className="flex flex-1 flex-col items-center justify-end h-full min-w-0"
                    aria-hidden="true"
                  >
                    <div className="h-full w-0 border-l border-dashed border-line/70" />
                  </div>
                ) : (
                  <div
                    key={slot.year}
                    data-testid="trend-bar"
                    className="flex flex-1 flex-col items-center justify-end h-full min-w-0"
                    title={`${slot.year}년 ${isBatter ? 'OPS' : '평균자책'} ${fmt(slot.val)} · ${slot.sampleText}${
                      slot.leagueAvg != null ? ` · 리그 평균 ${fmt(slot.leagueAvg)}` : ''
                    }`}
                  >
                    <span className="text-[9px] sm:text-[10px] font-mono text-ink-3 tabular-nums leading-none whitespace-nowrap">
                      {slot.sampleText}
                    </span>
                    <span
                      className={`mt-0.5 text-[10px] sm:text-[11px] font-mono font-bold tabular-nums leading-none whitespace-nowrap ${
                        slot.year === latestYear ? 'text-emerald-300' : 'text-slate-200'
                      }`}
                    >
                      {fmt(slot.val)}
                    </span>
                    <div
                      data-testid="trend-bar-fill"
                      className={`mt-1 w-full max-w-[34px] rounded-t-md transition-all duration-500 ${
                        slot.year === latestYear
                          ? 'bg-gradient-to-t from-brand to-cyan-400'
                          : 'bg-gradient-to-t from-slate-600 to-slate-500'
                      }`}
                      style={{ height: `${Math.max(1.5, Math.min(100, (slot.val / yMax) * CHART_PCT))}%` }}
                    />
                  </div>
                )
              )}
            </div>
          </div>

          {/* 연도 라벨 행 — `미출전` 은 막대 영역 밖(차트 아래) pill 로 띄워 점선과 겹치지 않게 한다 */}
          <div className="mt-1.5 flex items-end gap-1.5 sm:gap-2.5 px-0.5">
            {slots.map((slot) =>
              slot.kind === 'gap' ? (
                <div
                  key={`gaplabel-${slot.label}`}
                  data-testid="trend-gap-label"
                  className="flex flex-1 flex-col items-center gap-0.5 min-w-0"
                  title={`${slot.title} 출전 기록 없음`}
                >
                  <span className="text-[10px] font-bold text-ink-3 whitespace-nowrap leading-none">{slot.label}</span>
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-card-2 border border-line text-[9px] font-extrabold text-ink-2 whitespace-nowrap leading-none">
                    미출전
                  </span>
                </div>
              ) : (
                <span
                  key={`year-${slot.year}`}
                  className={`flex-1 min-w-0 text-center text-[11px] font-bold whitespace-nowrap leading-tight ${
                    slot.year === latestYear ? 'text-white' : 'text-ink-2'
                  }`}
                >
                  {slot.year.slice(2)}년
                </span>
              )
            )}
          </div>
        </div>
      </div>

      <p className="mt-2 text-[10px] text-ink-3 leading-relaxed">
        <span className="inline-flex items-center gap-1 align-middle">
          <span aria-hidden="true" className="inline-block w-4 border-t-2 border-dashed border-[#f1d58c]" />
          리그 평균 {isBatter ? 'OPS' : '평균자책'}
          {latestAvg != null ? ` (최근 ${latest.year}년 ${fmt(latestAvg)})` : ''}
        </span>{' '}
        · 막대 위 = {isBatter ? '타석 수' : '소화 이닝'} · 점선·막대는 출전 없는 해(미출전)에서 끊김
      </p>
    </section>
  );
}

/** 원주 리그 통산 기록 요약 — 요약 탭 맨 아래 접힌 한 줄 (펼치면 기존 통산 타일 전체) */
export function ProfileCareerSummary({ selectedPlayer, profileData, basisDate }: ProfileCareerTrendProps) {
  const basisDateText = formatBasisDate(basisDate);
  const years = profileData.uniqueYears || [];
  const isBatter = selectedPlayer.type === 'BATTER';
  const headline = isBatter
    ? `타율 ${formatRate(profileData.careerStats.avg)} · OPS ${profileData.careerStats.ops.toFixed(3)} · 홈런 ${profileData.careerStats.hr}`
    : `평균자책 ${profileData.careerStats.eraSafe == null ? '—' : profileData.careerStats.eraSafe.toFixed(2)} · ${profileData.careerStats.ipDisplay}이닝 · 탈삼진 ${profileData.careerStats.so}`;

  return (
    <details className="group bg-card border border-line/70 rounded-2xl" data-testid="profile-career-summary">
      <summary className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 sm:px-5 py-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-2 text-sm font-extrabold text-white whitespace-nowrap">
          <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
          원주 리그 통산
        </span>
        <span className="text-[11px] font-mono text-ink-3 tabular-nums whitespace-nowrap">
          {years[years.length - 1]}–{years[0]} · {years.length}시즌
        </span>
        <span className="text-xs font-mono font-bold text-amber-300 tabular-nums whitespace-nowrap">{headline}</span>
        <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-bold text-ink-2 whitespace-nowrap shrink-0">
          펼쳐 보기
          <ChevronDown className="w-4 h-4 transition-transform group-open:rotate-180" aria-hidden="true" />
        </span>
      </summary>
      <div className="px-4 sm:px-5 pb-4 sm:pb-5 pt-1 space-y-3">
        <p className="text-[11px] text-ink-3 leading-relaxed">
          원주 리그 통산 · 정규리그 {years[years.length - 1]}–{years[0]} · 몰수 제외 · {profileData.careerStats.g}경기
        </p>
        {isBatter ? (
          <>
            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                { label: '경기', value: profileData.careerStats.g },
                { label: '타석', value: profileData.careerStats.pa },
                { label: '타율', value: formatRate(profileData.careerStats.avg) },
                { label: 'OPS', value: profileData.careerStats.ops.toFixed(3), tone: 'text-amber-300' },
                { label: '홈런', value: profileData.careerStats.hr, tone: 'text-emerald-300' },
                { label: '타점', value: profileData.careerStats.rbi },
                { label: '도루', value: profileData.careerStats.sb },
                { label: '볼삼비', value: profileData.careerStats.bbk.toFixed(2), tone: 'text-brand-soft' }
              ].map((item) => (
                <div key={item.label} className="bg-canvas/80 border border-line/70 rounded-lg py-2 px-1">
                  <p className="text-[11px] text-ink-3">{item.label}</p>
                  <p className={`text-sm font-black font-mono tabular-nums mt-0.5 ${item.tone || 'text-white'}`}>
                    {item.value}
                  </p>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-ink-2 tabular-nums leading-relaxed">
              안타 {profileData.careerStats.h} (2루타 {profileData.careerStats.d2} · 3루타 {profileData.careerStats.d3} · 홈런 {profileData.careerStats.hr}) · 볼넷 {profileData.careerStats.bb} · 사구 {profileData.careerStats.hbp} · 삼진 {profileData.careerStats.so}
            </p>
          </>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                { label: '경기', value: profileData.careerStats.g },
                { label: '이닝', value: profileData.careerStats.ipDisplay },
                { label: '평균자책', value: profileData.careerStats.eraSafe == null ? '—' : profileData.careerStats.eraSafe.toFixed(2), tone: 'text-brand-soft' },
                { label: '이닝당 주자', value: profileData.careerStats.whipSafe == null ? '—' : profileData.careerStats.whipSafe.toFixed(2) },
                { label: '탈삼진', value: profileData.careerStats.so, tone: 'text-amber-300' },
                { label: '승-패-세', value: `${profileData.careerStats.w}-${profileData.careerStats.l}-${profileData.careerStats.sv}` },
                { label: '볼넷', value: profileData.careerStats.bb },
                { label: 'FIP', value: profileData.careerStats.fip == null ? '—' : profileData.careerStats.fip.toFixed(2) }
              ].map((item) => (
                <div key={item.label} className="bg-canvas/80 border border-line/70 rounded-lg py-2 px-1">
                  <p className="text-[11px] text-ink-3">{item.label}</p>
                  <p className={`text-sm font-black font-mono tabular-nums mt-0.5 ${item.tone || 'text-white'}`}>
                    {item.value}
                  </p>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-ink-2 tabular-nums leading-relaxed">
              피안타 {profileData.careerStats.h} · 피홈런 {profileData.careerStats.hr} · 사구 {profileData.careerStats.hbp} · 홀드 {profileData.careerStats.hld} · 7이닝 삼진 {profileData.careerStats.k7 == null ? '—' : profileData.careerStats.k7.toFixed(2)}
            </p>
          </>
        )}
        <p className="text-[11px] text-ink-3 leading-relaxed">
          ※ 원주 리그 통산 = 정규리그·몰수 제외 — 조회 기간 선택과 관계없이 전 시즌·전팀 공식 기록을 모두 합산한 누계입니다.
          {basisDateText ? ` 기준일 ${basisDateText}` : ''}
        </p>
      </div>
    </details>
  );
}
