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
  | { kind: 'season'; year: string; val: number; sample: number; leagueAvg: number | null }
  | { kind: 'gap'; label: string };

/** 달력 연도 연속 축 슬롯 — 출전 없는 해는 빈 구간으로 끊는다 (여러 해면 한 슬롯으로 압축) */
export function buildTrendSlots(rows: any[], isBatter: boolean): TrendSlot[] {
  const sorted = [...rows].sort((a, b) => Number(a.year) - Number(b.year));
  const slots: TrendSlot[] = [];
  let prevYear: number | null = null;
  for (const s of sorted) {
    const year = Number(s.year);
    if (prevYear != null && year > prevYear + 1) {
      const gapStart = prevYear + 1;
      const gapEnd = year - 1;
      slots.push({
        kind: 'gap',
        label: gapStart === gapEnd ? `${String(gapStart).slice(2)}년` : `${String(gapStart).slice(2)}–${String(gapEnd).slice(2)}년`
      });
    }
    slots.push({
      kind: 'season',
      year: String(s.year),
      val: isBatter ? s.computed.ops : s.computed.era,
      sample: isBatter ? s.computed.pa : s.computed.outs,
      leagueAvg: typeof s.leagueAvg === 'number' ? s.leagueAvg : null
    });
    prevYear = year;
  }
  return slots;
}

/** 시즌별 OPS(타자)/평균자책(투수) 추이 — 막대는 0부터, y축 눈금 + 리그 평균 점선 */
export function ProfileCareerTrend({ selectedPlayer, profileData, eraBasis }: ProfileCareerTrendProps) {
  const isBatter = selectedPlayer.type === 'BATTER';
  const slots = buildTrendSlots(profileData.trendRows || [], isBatter);
  if (slots.length === 0) return null;

  const seasonSlots = slots.filter((s): s is Extract<TrendSlot, { kind: 'season' }> => s.kind === 'season');
  const latest = seasonSlots[seasonSlots.length - 1];
  const careerVal = isBatter ? profileData.careerStats.ops : profileData.careerStats.eraSafe;
  const diff = latest && careerVal != null ? latest.val - careerVal : null;

  // y축 상한: 값·리그 평균 중 최대값 위로 눈금 단위 올림 (막대는 반드시 0부터)
  const rawMax = Math.max(
    0.1,
    ...seasonSlots.map((s) => s.val || 0),
    ...seasonSlots.map((s) => s.leagueAvg || 0)
  );
  const step = isBatter ? 0.6 : 2;
  const yMax = Math.ceil((rawMax * 1.12) / step) * step;
  const ticks = [yMax, yMax / 2, 0];
  const fmt = (v: number) => (isBatter ? v.toFixed(3) : v.toFixed(2));
  const fmtTick = (v: number) => (isBatter ? v.toFixed(1) : v.toFixed(0));
  const latestYear = profileData.uniqueYears?.[0];

  return (
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-gold shrink-0" />
            시즌별 {isBatter ? 'OPS' : `평균자책 (${eraBasis}이닝)`} 추이
          </h2>
          <p className="mt-1 text-[11px] text-ink-3 leading-relaxed">
            원주 리그 정규리그 · 최근 {seasonSlots.length}시즌 · 막대 위 숫자 = {isBatter ? '타석' : '아웃'}
            {isBatter ? '' : ' · 낮을수록 우수'}
          </p>
        </div>
        {latest && (
          <span className="text-[11px] px-2.5 py-1 rounded-lg bg-canvas border border-line font-mono tabular-nums whitespace-nowrap">
            최근 {latest.year}년 {fmt(latest.val)}
            {diff != null && (
              <span className={`ml-1.5 font-bold ${isBatter ? diff >= 0 : diff <= 0 ? 'text-gold-soft' : 'text-ink-2'}`}>
                {diff >= 0 ? '+' : ''}
                {fmt(diff)} vs 원주 리그 통산
              </span>
            )}
          </span>
        )}
      </div>

      <div className="mt-4 flex gap-2" data-testid="profile-trend-chart">
        {/* y축 눈금 */}
        <div className="relative w-8 shrink-0 h-44" aria-hidden="true">
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-0 -translate-y-1/2 text-[10px] font-mono text-ink-3 tabular-nums"
              style={{ top: `${100 - (t / yMax) * 72}%` }}
            >
              {fmtTick(t)}
            </span>
          ))}
        </div>
        <div className="relative flex-1 min-w-0">
          {/* 눈금선 */}
          <div className="relative h-44">
            {ticks.map((t) => (
              <div
                key={t}
                className="absolute inset-x-0 border-t border-line/50"
                style={{ top: `${100 - (t / yMax) * 72}%` }}
                aria-hidden="true"
              />
            ))}
            {/* 리그 평균 점선 — 시즌별 평균이 다르면 구간별로 잇는다 */}
            <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {slots.map((slot, i) => {
                if (slot.kind !== 'season' || slot.leagueAvg == null) return null;
                const x1 = (i / slots.length) * 100;
                const x2 = ((i + 1) / slots.length) * 100;
                const y = 100 - (slot.leagueAvg / yMax) * 72;
                return (
                  <line
                    key={slot.year}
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
            <div className="absolute inset-0 flex items-end gap-1.5 sm:gap-2.5 px-1">
              {slots.map((slot) =>
                slot.kind === 'gap' ? (
                  <div key={`gap-${slot.label}`} className="flex flex-1 flex-col items-center justify-end h-full min-w-0">
                    <span className="text-[10px] font-semibold text-ink-3 whitespace-nowrap">미출전</span>
                    <div className="mt-1 w-full max-w-[38px] border-t-2 border-dashed border-line" aria-hidden="true" />
                  </div>
                ) : (
                  <div
                    key={slot.year}
                    className="flex flex-1 flex-col items-center justify-end h-full min-w-0"
                    title={`${slot.year}년 ${isBatter ? 'OPS' : '평균자책'} ${fmt(slot.val)} · ${slot.sample}${isBatter ? '타석' : '아웃'}${slot.leagueAvg != null ? ` · 리그 평균 ${fmt(slot.leagueAvg)}` : ''}`}
                  >
                    <span className="text-[10px] font-mono text-ink-3 tabular-nums">{slot.sample}</span>
                    <span
                      className={`text-[11px] font-mono font-bold tabular-nums whitespace-nowrap ${
                        slot.year === latestYear ? 'text-gold-soft' : 'text-slate-200'
                      }`}
                    >
                      {fmt(slot.val)}
                    </span>
                    <div
                      className={`mt-1 w-full max-w-[38px] rounded-t-md ${
                        slot.year === latestYear ? 'bg-gradient-to-t from-gold-deep to-gold' : 'bg-slate-500/70'
                      }`}
                      style={{ height: `${Math.max(1.5, (slot.val / yMax) * 72)}%` }}
                    />
                  </div>
                )
              )}
            </div>
          </div>
          {/* 연도 라벨 */}
          <div className="mt-1.5 flex gap-1.5 sm:gap-2.5 px-1">
            {slots.map((slot) => (
              <span
                key={slot.kind === 'gap' ? `gap-${slot.label}` : slot.year}
                className="flex-1 min-w-0 text-center text-[11px] font-bold text-ink-2 whitespace-nowrap"
              >
                {slot.kind === 'gap' ? slot.label : `${slot.year.slice(2)}년`}
              </span>
            ))}
          </div>
        </div>
      </div>
      <p className="mt-2 text-[10px] text-ink-3">
        점선 = 시즌·리그 평균 {isBatter ? 'OPS' : '평균자책'}
        {latest?.leagueAvg != null ? ` (최근 ${latest.year}년 ${fmt(latest.leagueAvg)})` : ''} · 막대는 0부터 시작
      </p>
    </section>
  );
}

/** 원주 리그 통산 기록 요약 — 접힌 한 줄 (펼치면 기존 타일 전체) */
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
          <Trophy className="w-4 h-4 text-gold shrink-0" />
          원주 리그 통산
        </span>
        <span className="text-[11px] font-mono text-ink-3 tabular-nums whitespace-nowrap">
          {years[years.length - 1]}–{years[0]} · {years.length}시즌
        </span>
        <span className="text-xs font-mono font-bold text-gold-soft tabular-nums whitespace-nowrap">{headline}</span>
        <ChevronDown
          className="ml-auto w-4 h-4 text-ink-2 transition-transform group-open:rotate-180 shrink-0"
          aria-hidden="true"
        />
      </summary>
      <div className="px-4 sm:px-5 pb-4 sm:pb-5 space-y-3">
        {isBatter ? (
          <>
            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                { label: '경기', value: profileData.careerStats.g },
                { label: '타석', value: profileData.careerStats.pa },
                { label: '타율', value: formatRate(profileData.careerStats.avg) },
                { label: 'OPS', value: profileData.careerStats.ops.toFixed(3), tone: 'text-gold-soft' },
                { label: '홈런', value: profileData.careerStats.hr, tone: 'text-gold-soft' },
                { label: '타점', value: profileData.careerStats.rbi },
                { label: '도루', value: profileData.careerStats.sb },
                { label: '볼삼비', value: profileData.careerStats.bbk.toFixed(2) }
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
                { label: '평균자책', value: profileData.careerStats.eraSafe == null ? '—' : profileData.careerStats.eraSafe.toFixed(2), tone: 'text-gold-soft' },
                { label: '이닝당 주자', value: profileData.careerStats.whipSafe == null ? '—' : profileData.careerStats.whipSafe.toFixed(2) },
                { label: '탈삼진', value: profileData.careerStats.so, tone: 'text-gold-soft' },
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
