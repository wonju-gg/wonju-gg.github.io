import { ChevronDown, Gauge, ShieldCheck, AlertTriangle } from 'lucide-react';
import { HelpTip } from './Shared';
import { getDexBarColor, getDexValueColor } from '../domain';
import {
  savantBarGradient,
  savantColor,
  topPercentText,
  type WrappedMetric,
  type WrappedPlayerEntry,
  type WrappedTool,
} from '../wrapped2026';

function toolTooltip(tool: WrappedTool, entry: WrappedPlayerEntry): string {
  const base = `${tool.label} · ${tool.metric} — ${tool.desc}`;
  if (tool.pct == null) {
    return `${base}\n${tool.raw}\n※ 표본이 부족해 백분위를 산출하지 않았습니다.`;
  }
  return `${base}\n실제 기록: ${tool.raw}\n같은 리그 ${entry.season}시즌 표본 중 백분위 ${tool.pct} (${topPercentText(tool.pct)})`;
}

/**
 * 백분위 한 줄 (프로필 재배치 2차) — 0~100 고정 스케일, 50 중앙선,
 * 오른쪽 끝에 `97 · 타율 .609`처럼 백분위 + 실제값을 병기한다.
 * 막대 색은 기존 Savant 스케일(슬레이트 → 샴페인 골드)을 그대로 살린다.
 */
function PctRow({
  label,
  pct,
  valueText,
  tooltip,
  tooltipLabel,
  testId
}: {
  label: string;
  pct: number | null;
  valueText: string;
  tooltip?: string;
  tooltipLabel?: string;
  testId?: string;
}) {
  const color = pct != null ? savantColor(pct) : '#475569';
  return (
    <div className="space-y-1.5" data-testid={testId || 'pct-row'}>
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="flex items-center gap-1 min-w-0">
          <span className="text-xs sm:text-sm font-extrabold text-white whitespace-nowrap">{label}</span>
          {tooltip && <HelpTip text={tooltip} label={tooltipLabel || `${label} 지표 설명`} align="left" />}
        </span>
        <span className="font-mono text-xs sm:text-[13px] font-bold tabular-nums whitespace-nowrap text-right">
          <span className={pct != null ? 'font-black text-white' : 'text-ink-3'}>{pct != null ? pct : '—'}</span>
          <span className="text-ink-3"> · </span>
          <span className="text-ink-2 font-semibold">{valueText}</span>
        </span>
      </div>
      <div className="relative h-2.5 rounded-full bg-[#141c2c] border border-line/50">
        <div className="absolute inset-0 rounded-full overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: pct != null ? `${Math.max(2, Math.min(100, pct))}%` : '0%',
              background: pct != null ? savantBarGradient(pct) : 'transparent',
              boxShadow: pct != null ? `0 0 8px ${color}66` : undefined,
            }}
          />
        </div>
        {/* 50 중앙선 = 리그 중앙값 */}
        <span
          data-testid="pct-center-line"
          className="absolute inset-y-[-3px] left-1/2 w-px bg-white/70 pointer-events-none"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}

function OfficialTile({ m, big = false }: { m: WrappedMetric; big?: boolean }) {
  const pct = m.pct;
  const color = pct != null ? savantColor(pct) : '#475569';
  return (
    <div
      data-testid="savant-official-tile"
      className={`rounded-lg bg-card-2/70 border border-line/60 ${
        big ? 'px-3 py-2.5' : 'px-2 py-2'
      } flex flex-col justify-between gap-1 min-w-0`}
    >
      <div className="flex items-center justify-between gap-1">
        <p className={`${big ? 'text-[11px]' : 'text-[10px]'} font-semibold text-ink-2 leading-tight break-keep min-w-0`}>{m.label}</p>
        {pct != null && (
          <span
            className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md border whitespace-nowrap tabular-nums`}
            style={{
              backgroundColor: `${color}2e`,
              borderColor: `${color}88`,
              color: '#f8fafc',
            }}
          >
            {pct}
          </span>
        )}
      </div>
      <p
        className={`${
          big ? 'text-lg sm:text-xl' : 'text-sm'
        } w-full text-center font-black font-mono text-white tabular-nums leading-none`}
      >
        {m.valueText}
      </p>
      {big && (
        <p className="w-full text-center text-[10px] text-ink-3 min-h-[12px]">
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
 * 백분위 카드 (프로필 재배치 2차) — 5툴 백분위가 본문이고,
 * 공식 시즌 지표 백분위와 능력치 종합은 같은 카드 안 접힘(아코디언)으로 흡수해
 * 같은 평가를 세 번 반복하지 않는다(정보는 접힘으로 보존).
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
  const boxSource = isBatter ? '박스스코어' : '경기별 투구 기록';
  const minSample = isBatter ? '15타석+' : '10아웃+';
  const roleName = isBatter ? '타자' : '투수';

  return (
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-4">
      {/* 헤더 — 제목 + 범위 한 줄(기간 · 리그 · 표본 수 · 모집단) */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
            <Gauge className="w-4 h-4 text-sky-400 shrink-0" />
            {season} Savant 백분위
            <HelpTip
              label="Savant 백분위 설명"
              align="left"
              text={`Baseball Savant 스타일 리그 내 상대 순위입니다. 백분위는 0~99이며 높을수록 우수합니다(99 = 리그 최상위).\n· 공식 시즌 지표: 같은 리그 규정 충족자(${isBatter ? '규정 타석' : '규정 이닝'} 이상) 기준\n· Savant ${isBatter ? '5툴' : '4툴'}: 최소 ${isBatter ? '15타석' : '10아웃'} 이상 표본 기준(규정 미달 시 '표본 주의' 표시)\n· ${isBatter ? '수비안정성은 선발 수비 3경기 이상만 산출' : '모든 수치는 몰수·기권 경기를 제외'}합니다.`}
            />
          </h2>
          <p data-testid="savant-population-basis" className="mt-1 text-[11px] text-ink-3 leading-relaxed break-keep">
            {season} 공식 시즌 + {boxSource} · {sampleText} · {officialBasisLabel} · 모집단: {season} {leagueFamily} 공식+{boxSource}{' '}
            {minSample} 전체 {roleName}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {entry.qualified ? (
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 font-bold whitespace-nowrap">
              <ShieldCheck className="w-3 h-3" /> 규정 충족
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-200 font-bold whitespace-nowrap">
              <AlertTriangle className="w-3 h-3" /> 표본 주의
            </span>
          )}
        </div>
      </div>

      {/* Savant 툴 백분위 — 0~100 고정 스케일 · 50 중앙선 · 백분위 + 실제값 */}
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
        {/* 눈금 — 막대가 카드 전체 폭이라 0·50·100 위치가 막대와 정확히 맞는다 */}
        <div className="relative h-4 text-[10px] font-mono text-ink-3 tabular-nums" aria-hidden="true">
          <span className="absolute left-0">0</span>
          <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">중앙값 50</span>
          <span className="absolute right-0">100</span>
        </div>
        <p className="text-[10px] text-ink-3 leading-relaxed">
          세로선 = 리그 중앙값(50) · 높을수록 우수 · 오른쪽 끝 숫자 = 백분위 · 실제 기록
        </p>
      </div>

      {/* 공식 시즌 지표 백분위 + 능력치 종합 — 같은 카드 안 접힘(기본 닫힘) */}
      <details className="group rounded-xl bg-canvas/60 border border-line/70" data-testid="savant-official-details">
        <summary className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 sm:px-4 py-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
          <span className="text-xs sm:text-sm font-extrabold text-slate-100 min-w-0">
            {season} {leagueFamily} 공식 시즌 지표
            <span className="ml-1.5 text-[11px] font-semibold text-ink-3">
              {entry.league} 규정 충족자 기준 리그 내 백분위
            </span>
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-ink-2 whitespace-nowrap shrink-0">
            펼쳐 보기
            <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          </span>
        </summary>
        <div className="px-3 sm:px-4 pb-3 sm:pb-4 space-y-3">
          <p className="text-[11px] text-ink-3 leading-relaxed">몰수·기권 제외 공식 기록 · 위 Savant 백분위와 ±1~2 다를 수 있음</p>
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
            <p className="text-[11px] text-amber-200/90 leading-relaxed">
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
                <h3 className="text-xs sm:text-sm font-extrabold text-slate-100 flex items-center gap-1.5">
                  능력치 종합 분석
                  <span className="text-[11px] font-semibold text-ink-3">리그 기준 0~100점 · {statBars.basisLabel} 기준</span>
                </h3>
                <span className="text-[11px] font-semibold text-ink-3 tabular-nums whitespace-nowrap">
                  종합 스탯 <span className="font-mono font-black text-cyan-300">{statBars.totalPower}</span>
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5">
                {statBars.bars.map((bar) => (
                  <div key={bar.code} className="grid grid-cols-12 items-center gap-2.5" data-testid="stat-bar-row">
                    <div className="col-span-4 flex items-center gap-1.5 min-w-0" title={bar.label}>
                      <span className="text-[11px] font-extrabold px-1.5 py-0.5 rounded bg-card-2 text-slate-200 border border-line shrink-0">
                        {bar.code}
                      </span>
                      <span className="text-[10.5px] sm:text-[11px] text-ink-3 leading-tight break-keep min-w-0">
                        {bar.label.split(' ')[0]}
                      </span>
                    </div>
                    <div className="relative col-span-6 h-2.5 bg-card-2 rounded-full border border-line/80">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${getDexBarColor(bar.value)}`}
                        style={{ width: `${bar.value}%` }}
                      />
                      <span
                        className="absolute inset-y-[-3px] left-1/2 w-px bg-white/70 pointer-events-none"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="col-span-2 flex items-center justify-end">
                      <span className={`font-mono text-sm font-black w-7 text-right tabular-nums ${getDexValueColor(bar.value)}`}>
                        {bar.value}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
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
