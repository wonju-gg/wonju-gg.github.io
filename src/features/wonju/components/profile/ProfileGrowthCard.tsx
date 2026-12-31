import { useMemo } from 'react';
import { TrendingUp } from 'lucide-react';
import {
  computeGrowthReport,
  formatGrowthDelta,
  type GrowthMetricRow,
  type GrowthRole,
  type GrowthSide
} from '../../growthReport';

// ============================================================================
// V3 E-06 — 프로필 요약 탭 「성장 리포트」 카드 (2026-12-31)
//   · Savant 백분위 카드 바로 아래 — "지금 내 위치" 다음에 "어디서 왔나"(시즌 간 변화).
//   · 직전 시즌(연도 - 1)과 현재 시즌의 같은 리그 규정 충족자 대비 백분위 0~99 를
//     지표별로 나란히 놓고 Δ(%p)를 보여준다. (예: OPS 91 → 99 +8%p ↑)
//   · 데이터는 이미 앱이 들고 있는 시즌 레코드뿐 — 새 요청 0 · 지어낸 숫자 0.
//   · 4대 상태: 준비(계산 완료) / 빈 상태 1줄(직전 시즌 기록 없음) / 소표본 '참고용' 배지 /
//     계산 불가(시즌 합산 ALL · 풀 없음)는 조용히 숨김.
//   · 딥 네이비 · 골드 토큰만 사용(새 hex 0) · 12px 하한 · tabular-nums · 색만으로 구분하지 않고
//     ▲/▼ 기호와 부호(+/−)를 함께 쓴다.
// ============================================================================

export type ProfileGrowthCardProps = {
  role: GrowthRole;
  /** 프로필 조회 기간(시즌 연도 'YYYY' · 'ALL') */
  season: string;
  /** 선택한 선수의 전체 시즌 레코드 (selectedPlayer.seasons) */
  playerSeasons: any[];
  /** 같은 역할 전체 선수 (batters 또는 pitchers) — 이미 로드된 시즌 레코드에서 풀을 만든다 */
  allPlayers: any[];
};

const CHIP_TONE = {
  up: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300',
  down: 'border-rose-400/40 bg-rose-500/15 text-rose-300',
  flat: 'border-line/70 bg-card-2/70 text-ink-2'
} as const;

function GrowthRow({
  metric,
  previous,
  current,
  muted
}: {
  metric: GrowthMetricRow;
  previous: GrowthSide;
  current: GrowthSide;
  muted: boolean;
}) {
  const { key, label, desc, beforePct, afterPct, delta, beforeValueText, afterValueText } = metric;
  const dir: keyof typeof CHIP_TONE = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  const moveText = delta === 0 ? '변화 없음' : `${Math.abs(delta)} ${delta > 0 ? '상승' : '하락'}`;
  const aria = `${label}: ${previous.year}년 백분위 ${beforePct}에서 ${current.year}년 ${afterPct}로 ${moveText}`;
  const title = `${label} (${desc})\n${previous.year}: ${beforeValueText} · 백분위 ${beforePct}\n${current.year}: ${afterValueText} · 백분위 ${afterPct}`;
  // 소표본(참고용)이면 델타 칩을 회색으로 낮춘다 — 숫자는 그대로 보여 준다
  const chip = muted ? CHIP_TONE.flat : CHIP_TONE[dir];
  return (
    <div
      data-testid="growth-row"
      data-metric={key}
      data-dir={dir}
      data-before={beforePct}
      data-after={afterPct}
      role="group"
      aria-label={aria}
      title={title}
      className="space-y-1.5"
    >
      <div className="flex items-center justify-between gap-x-2 gap-y-0.5 min-w-0">
        <span className="flex flex-wrap items-baseline gap-x-1.5 min-w-0">
          <span className="text-[13px] font-extrabold text-white whitespace-nowrap">{label}</span>
          <span className="font-mono text-[12px] text-ink-3 tabular-nums whitespace-nowrap">
            {beforeValueText} → {afterValueText}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className="font-mono text-xs sm:text-[13px] font-bold tabular-nums whitespace-nowrap">
            <span className="text-ink-2">{beforePct}</span>
            <span className="mx-1 text-ink-3" aria-hidden="true">
              →
            </span>
            <span className="font-black text-white">{afterPct}</span>
          </span>
          <span
            data-testid="growth-delta"
            className={`inline-flex min-w-[64px] justify-center rounded-md border px-1.5 py-0.5 font-mono text-[12px] font-extrabold leading-none whitespace-nowrap tabular-nums ${chip}`}
          >
            {formatGrowthDelta(delta)}
          </span>
        </span>
      </div>
      <div
        className="relative h-4 rounded-full bg-card-2 border border-line/60 overflow-hidden"
        aria-hidden="true"
      >
        {/* 위 가는 막대 = 직전 시즌 · 아래 골드 막대 = 현재 시즌 (둘 다 항상 보이게 2겹 · 사이 2px 간격) */}
        <div
          data-testid="growth-bar-before"
          className="absolute left-0 top-[2px] h-1 rounded-full bg-white/35"
          style={{ width: `${beforePct}%` }}
        />
        <div
          data-testid="growth-bar-after"
          className="absolute left-0 bottom-[2px] h-1 rounded-full bg-gold"
          style={{ width: `${afterPct}%` }}
        />
        <span
          data-testid="growth-center-line"
          className="absolute inset-y-0 left-1/2 w-px bg-white/30 pointer-events-none"
        />
      </div>
    </div>
  );
}

export function ProfileGrowthCard({ role, season, playerSeasons, allPlayers }: ProfileGrowthCardProps) {
  const report = useMemo(
    () => computeGrowthReport({ role, season, playerSeasons, allPlayers }),
    [role, season, playerSeasons, allPlayers]
  );

  if (report.status === 'hidden') return null;

  if (report.status === 'no-prev') {
    return (
      <section
        data-testid="profile-growth-card"
        data-state="empty"
        aria-label="성장 리포트"
        className="bg-card border border-line/70 rounded-2xl px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
      >
        <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-gold-soft shrink-0" aria-hidden="true" />
          <span>성장 리포트</span>
        </h2>
        <p data-testid="growth-empty" className="text-[12px] text-ink-2 leading-relaxed break-keep">
          직전 시즌 기록이 없어 성장 비교는 다음 시즌부터 보여요
        </p>
      </section>
    );
  }

  const { previous, current, metrics, smallSample } = report;
  const sameLeague = previous.league === current.league;
  const basisPrefix = sameLeague
    ? `${previous.year}·${current.year} ${current.league} 규정 충족자 ${previous.poolSize}명 → ${current.poolSize}명 기준 ·`
    : `${previous.year} ${previous.league} 규정 충족자 ${previous.poolSize}명 → ${current.year} ${current.league} ${current.poolSize}명 기준 ·`;
  const sampleTitle = `${previous.year} ${previous.qualifiedText} (${previous.sampleText}) · ${current.year} ${current.qualifiedText} (${current.sampleText})`;

  return (
    <section
      data-testid="profile-growth-card"
      data-state="ready"
      aria-label="성장 리포트"
      className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <h2 className="text-sm sm:text-base font-black text-white flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <TrendingUp className="w-4 h-4 text-gold-soft shrink-0" aria-hidden="true" />
          <span>성장 리포트</span>
          {smallSample && (
            <span
              data-testid="growth-small-sample"
              title={sampleTitle}
              className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[12px] font-bold text-amber-200 whitespace-nowrap"
            >
              표본 적음 · 참고용
            </span>
          )}
        </h2>
        <span
          data-testid="growth-season-range"
          className="shrink-0 rounded-lg bg-canvas border border-line px-2.5 py-1 font-mono text-xs font-bold text-gold-soft tabular-nums whitespace-nowrap"
        >
          {previous.year} → {current.year}
        </span>
      </div>
      <p data-testid="growth-basis" className="text-[12px] text-ink-3 leading-relaxed break-keep">
        {basisPrefix}{' '}
        <span className="whitespace-nowrap">백분위 0~99(높을수록 우수)</span>
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2.5" data-testid="growth-rows">
        {metrics.map((metric) => (
          <GrowthRow
            key={metric.key}
            metric={metric}
            previous={previous}
            current={current}
            muted={smallSample}
          />
        ))}
      </div>

      {smallSample && (
        <p
          data-testid="growth-sample-note"
          className="text-[12px] text-amber-200/90 leading-relaxed break-keep"
        >
          ※ 규정 표본이 아닌 시즌은 참고용이에요 · {previous.year} {previous.qualifiedText} ({previous.sampleText}) ·{' '}
          {current.year} {current.qualifiedText} ({current.sampleText})
        </p>
      )}

      <p className="text-[12px] text-ink-3 leading-relaxed break-keep">
        위 가는 막대 = {previous.year} · 아래 골드 막대 = {current.year} · 가운데 선 = 리그 중앙값(50) · Δ =
        지난 시즌 대비 백분위 변화(%p)
      </p>
    </section>
  );
}

export default ProfileGrowthCard;
