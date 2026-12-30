import { ChevronDown, Gauge, ShieldCheck, AlertTriangle } from 'lucide-react';
import { HelpTip } from './Shared';
import { topPercentText, type WrappedMetric, type WrappedPlayerEntry, type WrappedTool } from '../wrapped2026';

function toolTooltip(tool: WrappedTool, entry: WrappedPlayerEntry): string {
  const base = `${tool.label} · ${tool.metric} — ${tool.desc}`;
  if (tool.pct == null) {
    return `${base}\n${tool.raw}\n※ 표본이 부족해 백분위를 산출하지 않았습니다.`;
  }
  return `${base}\n실제 기록: ${tool.raw}\n같은 리그 ${entry.season}시즌 표본 중 백분위 ${tool.pct} (${topPercentText(tool.pct)})`;
}

/**
 * 백분위 한 줄 — 0~100 고정 스케일, 50 중앙선, 막대 끝에 `백분위 · 실제값`.
 * 색은 골드 하나로 통일한다 (프로필 재배치 2차).
 */
function PctRow({
  label,
  pct,
  valueText,
  tooltip,
  tooltipLabel
}: {
  label: string;
  pct: number | null;
  valueText: string;
  tooltip?: string;
  tooltipLabel?: string;
}) {
  return (
    <div className="grid grid-cols-[64px_1fr_auto] sm:grid-cols-[84px_1fr_auto] items-center gap-2.5 min-w-0">
      <span className="flex items-center gap-1 min-w-0">
        <span className="text-xs sm:text-sm font-extrabold text-white whitespace-nowrap">{label}</span>
        {tooltip && <HelpTip text={tooltip} label={tooltipLabel || `${label} 지표 설명`} align="left" />}
      </span>
      <span className="relative block h-2.5 rounded-full bg-[#141c2c] border border-line/50" aria-hidden="true">
        {pct != null && (
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-gold-deep to-gold"
            style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
          />
        )}
        {/* 50 중앙선 = 리그 중앙값 */}
        <span className="absolute inset-y-[-3px] left-1/2 w-px bg-ink-3/80" />
      </span>
      <span className="font-mono text-xs sm:text-sm font-black text-white tabular-nums whitespace-nowrap text-right">
        {pct != null ? pct : '—'}
        <span className="ml-1.5 font-semibold text-ink-2">{valueText}</span>
      </span>
    </div>
  );
}

function OfficialTile({ m, big = false }: { m: WrappedMetric; big?: boolean }) {
  const pct = m.pct;
  return (
    <div
      className={`rounded-lg bg-card-2/70 border border-line/60 ${
        big ? 'px-3 py-2.5' : 'px-2 py-2'
      } flex flex-col justify-between gap-1 min-w-0`}
    >
      <div className="flex items-center justify-between gap-1">
        <p className={`${big ? 'text-[11px]' : 'text-[10px]'} font-semibold text-ink-2 leading-tight break-keep min-w-0`}>{m.label}</p>
        {pct != null && (
          <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md border whitespace-nowrap tabular-nums bg-gold/15 border-gold/40 text-gold-soft">
            {pct}
          </span>
        )}
      </div>
      <p
        className={`${
          big ? 'text-lg sm:text-xl' : 'text-sm'
        } font-black font-mono text-white tabular-nums leading-none`}
      >
        {m.valueText}
      </p>
      {big && (
        <p className="text-[10px] text-ink-3 min-h-[12px]">
          {pct != null ? topPercentText(pct) : '규정 미달'}
        </p>
      )}
    </div>
  );
}

export type SavantStatBars = {
  bars: { code: string; label: string; value: number }[];
  totalPower: number;
  basisLabel: string;
};

/**
 * 백분위 카드 (프로필 재배치 2차) — 5툴 백분위가 본문, 공식 지표 백분위와
 * 능력치 종합은 같은 카드 안 펼침으로 흡수해 같은 평가를 세 번 반복하지 않는다.
 */
export function SavantPercentileCard({
  entry,
  statBars
}: {
  entry: WrappedPlayerEntry;
  statBars?: SavantStatBars | null;
}) {
  const isBatter = entry.kind === 'BATTER';
  const primaryOfficial = entry.official.slice(0, 4);
  const secondaryOfficial = entry.official.slice(4);
  const leagueFamily = entry.league.includes('북원')
    ? '북원'
    : entry.league.includes('영서')
      ? '영서'
      : entry.league.replace(/리그$/, '').trim() || '리그';
  // 시즌 연도는 wrapped 데이터(entry.season)의 실제 대상 시즌을 그대로 사용한다 (하드코딩 금지)
  const season = entry.season;
  const officialBasisLabel = `${season} ${leagueFamily} 공식`;
  const sampleText = isBatter
    ? `${entry.stats.g}경기 · ${entry.stats.pa}타석`
    : `${entry.stats.g}경기 · ${entry.stats.ipDisplay}이닝`;

  return (
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-4">
      {/* 헤더 — 제목 + 범위 한 줄 */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
              <Gauge className="w-4 h-4 text-gold shrink-0" />
              {season} Savant 백분위
            </h2>
            <HelpTip
              label="Savant 백분위 설명"
              align="left"
              text={`Baseball Savant 스타일 리그 내 상대 순위입니다. 백분위는 0~99이며 높을수록 우수합니다(99 = 리그 최상위).
· 공식 시즌 지표: 같은 리그 규정 충족자(${isBatter ? '규정 타석' : '규정 이닝'} 이상) 기준
· Savant ${isBatter ? '5툴' : '4툴'}: 최소 ${isBatter ? '15타석' : '10아웃'} 이상 표본 기준(규정 미달 시 '표본 주의' 표시)
· ${isBatter ? '수비안정성은 선발 수비 3경기 이상만 산출' : '모든 수치는 몰수·기권 경기를 제외'}합니다.`}
            />
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-canvas border border-line text-ink-2 font-semibold whitespace-nowrap">
              {entry.league} · {entry.team}
            </span>
            <span
              className="text-[11px] px-2 py-0.5 rounded-md bg-gold/15 border border-gold/35 text-gold-soft font-extrabold whitespace-nowrap"
              title={`${entry.team} 소속 ${entry.league} ${season} 공식 시즌 기록 기준`}
            >
              {officialBasisLabel}
            </span>
          </div>
          <p data-testid="savant-population-basis" className="mt-1 text-[11px] text-ink-3 leading-relaxed">
            {sampleText} · {`${season} 공식 시즌 + ${isBatter ? '박스스코어' : '경기별 투구 기록'}`} · 모집단: {season} {leagueFamily} 공식+{isBatter ? '박스스코어' : '경기별 투구 기록'} {isBatter ? '15타석+' : '10아웃+'} 전체 {isBatter ? '타자' : '투수'} ·
            위 공식 시즌 지표(규정 충족자 기준)와 백분위가 ±1~2 다를 수 있음
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {entry.qualified ? (
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-gold/15 border border-gold/35 text-gold-soft font-bold whitespace-nowrap">
              <ShieldCheck className="w-3 h-3" /> 규정 충족
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-canvas border border-line text-ink-2 font-bold whitespace-nowrap">
              <AlertTriangle className="w-3 h-3" /> 표본 주의
            </span>
          )}
        </div>
      </div>

      {/* Savant 툴 백분위 — 0~100 고정, 50 중앙선, 끝에 백분위·실제값 */}
      <div className="space-y-2.5" data-testid="savant-tool-rows">
        {entry.tools.map((tool) => (
          <PctRow
            key={tool.key}
            label={tool.label}
            pct={tool.pct}
            valueText={tool.rawShort}
            tooltip={toolTooltip(tool, entry)}
            tooltipLabel={`${tool.label} 지표 설명`}
          />
        ))}
        <p className="text-[10px] text-ink-3">세로선 = 리그 중앙값(50) · 막대 끝 숫자 = 백분위 · 실제 기록</p>
      </div>

      {/* 공식 시즌 검증 지표 + 능력치 종합 — 펼침으로 흡수 */}
      <details className="group rounded-xl bg-canvas/60 border border-line/70" data-testid="savant-official-details">
        <summary className="flex flex-wrap items-center justify-between gap-1.5 px-3 sm:px-4 py-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
          <span className="text-xs sm:text-sm font-extrabold text-slate-100">
            {season} {leagueFamily} 공식 시즌 지표
            <span className="ml-1.5 text-[11px] font-semibold text-ink-3">
              {entry.league} 규정 충족자 기준 리그 내 백분위
            </span>
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-ink-2 whitespace-nowrap">
            몰수·기권 제외 공식 기록
            <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          </span>
        </summary>
        <div className="px-3 sm:px-4 pb-3 sm:pb-4 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {primaryOfficial.map((m) => (
              <OfficialTile key={m.key} m={m} big />
            ))}
          </div>
          <div
            className={`grid gap-1.5 ${
              secondaryOfficial.length >= 7 ? 'grid-cols-3 sm:grid-cols-7' : 'grid-cols-2 sm:grid-cols-4'
            }`}
          >
            {secondaryOfficial.map((m) => (
              <OfficialTile key={m.key} m={m} />
            ))}
          </div>

          {!entry.qualified && (
            <p className="text-[11px] text-gold-soft/90 leading-relaxed">
              ※ {season}시즌 {entry.league} 규정 {isBatter ? '타석' : '이닝'}에 미달해 공식 시즌 백분위는 표시되지 않습니다.
              {entry.tools.every((t) => t.pct == null)
                ? ` Savant 백분위는 최소 ${isBatter ? '15타석' : '10아웃'} 이상부터 산출됩니다.`
                : ` 위 Savant ${isBatter ? '5툴' : '4툴'} 백분위는 최소 표본(${isBatter ? '15타석' : '10아웃'}) 이상을 기준으로 한 참고치입니다.`}
            </p>
          )}
          {isBatter && !entry.qualified && entry.stats.pa > 0 && (
            <p className="text-[11px] text-ink-3 leading-relaxed">
              규정 미달 선수의 공식 지표(타율·출루율·장타율·OPS 등)는 카드 상단 실제 기록으로만 확인할 수 있습니다.
            </p>
          )}

          {statBars && statBars.bars.length > 0 && (
            <div className="border-t border-line/60 pt-3 space-y-2.5" data-testid="savant-stat-bars">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <h3 className="text-xs sm:text-sm font-extrabold text-slate-100">
                  능력치 종합 분석 ({statBars.basisLabel})
                </h3>
                <span className="text-[11px] font-semibold text-ink-3 tabular-nums">
                  종합 스탯 <span className="font-mono font-black text-gold-soft">{statBars.totalPower}</span>
                </span>
              </div>
              {statBars.bars.map((bar) => (
                <PctRow key={bar.code} label={bar.label.split(' ')[0]} pct={bar.value} valueText={bar.code} />
              ))}
              <p className="text-[10px] text-ink-3 leading-relaxed">
                {isBatter
                  ? '여섯 가지 능력을 리그 기준으로 0~100점으로 바꾼 값입니다. 컨택=타율, 장타=장타율, 출루=출루율, 선구=볼삼비(볼넷/삼진), 해결=타점, 주루=도루.'
                  : '여섯 가지 능력을 리그 기준으로 0~100점으로 바꾼 값입니다. 구위=9이닝당 삼진, 제구=9이닝당 볼넷, 억제=평균자책(7이닝), 안정=이닝당 주자(WHIP), 체력=소화 이닝, 기여=승리·세이브.'}
              </p>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
