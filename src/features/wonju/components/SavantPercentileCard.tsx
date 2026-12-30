import { Gauge, ShieldCheck, AlertTriangle } from 'lucide-react';
import { HelpTip } from './Shared';
import {
  savantBarGradient,
  savantColor,
  savantInkColor,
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

function PctBadge({ pct, size = 'md' }: { pct: number | null; size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'w-8 h-8 text-xs' : 'w-11 h-11 text-base';
  if (pct == null) {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full ${dim} font-black border-2 border-dashed border-line bg-canvas text-ink-3 shrink-0`}
        title="표본 부족"
      >
        —
      </span>
    );
  }
  const color = savantColor(pct);
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full ${dim} font-black tabular-nums shrink-0 border-2`}
      style={{
        backgroundColor: color,
        color: savantInkColor(pct),
        borderColor: 'rgba(255,255,255,0.22)',
        boxShadow: `0 0 14px ${color}55`,
      }}
      title={`백분위 ${pct} · ${topPercentText(pct)}`}
    >
      {pct}
    </span>
  );
}

function OfficialTile({ m, big = false }: { m: WrappedMetric; big?: boolean }) {
  const pct = m.pct;
  const color = pct != null ? savantColor(pct) : '#475569';
  return (
    <div
      className={`rounded-lg bg-card-2/70 border border-line/60 ${
        big ? 'px-3 py-2.5' : 'px-2 py-2'
      } flex flex-col justify-between gap-1 min-w-0`}
    >
      <div className="flex items-center justify-between gap-1">
        <p className={`${big ? 'text-[11px]' : 'text-[10px]'} font-semibold text-ink-2 leading-tight break-keep min-w-0`}>{m.label}</p>
        {pct != null && (
          <span
            className={`${big ? 'text-[10px]' : 'text-[10px]'} font-mono font-bold px-1.5 py-0.5 rounded-md border whitespace-nowrap tabular-nums`}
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

export function SavantPercentileCard({ entry }: { entry: WrappedPlayerEntry }) {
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
      {/* 헤더 */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
              <Gauge className="w-4 h-4 text-sky-400 shrink-0" />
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
              className="text-[11px] px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/35 text-amber-200 font-extrabold whitespace-nowrap"
              title={`${entry.team} 소속 ${entry.league} ${season} 공식 시즌 기록 기준`}
            >
              {officialBasisLabel}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-ink-3">
            {sampleText} · {`${season} 공식 시즌 + ${isBatter ? '박스스코어' : '경기별 투구 기록'}`}
          </p>
          <p data-testid="savant-population-basis" className="mt-0.5 text-[11px] text-ink-3 leading-relaxed">
            모집단: {season} {leagueFamily} 공식+{isBatter ? '박스스코어' : '경기별 투구 기록'} {isBatter ? '15타석+' : '10아웃+'} 전체 {isBatter ? '타자' : '투수'} ·
            위 공식 시즌 지표(규정 충족자 기준)와 백분위가 ±1~2 다를 수 있음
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

      {/* Savant 5툴 게이지 */}
      <div className="space-y-2">
        {entry.tools.map((tool) => {
          const pct = tool.pct;
          const color = pct != null ? savantColor(pct) : '#475569';
          return (
            <div
              key={tool.key}
              className="rounded-xl bg-canvas/70 border border-line/60 px-3 py-2.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <span className="text-xs sm:text-sm font-extrabold text-white shrink-0">
                    {tool.label}
                  </span>
                  <HelpTip text={toolTooltip(tool, entry)} label={`${tool.label} 지표 설명`} align="left" />
                  <span className="text-[11px] text-ink-2 font-mono min-w-0 leading-tight break-keep">{tool.rawShort}</span>
                </div>
                <PctBadge pct={pct} />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-ink-3 w-3 text-right tabular-nums">0</span>
                <div className="relative flex-1 h-2.5 rounded-full bg-[#141c2c] border border-line/50 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: pct != null ? `${Math.max(2, pct)}%` : '0%',
                      background: pct != null ? savantBarGradient(pct) : 'transparent',
                      boxShadow: pct != null ? `0 0 8px ${color}66` : undefined,
                    }}
                  />
                </div>
                <span className="text-[10px] text-ink-3 w-5 text-right tabular-nums">99</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* 범례 */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-ink-3 whitespace-nowrap">리그 하위</span>
        <div
          className="h-1.5 flex-1 rounded-full"
          style={{ background: 'linear-gradient(90deg,#64748b 0%,#e5b84b 100%)' }}
        />
        <span className="text-[10px] text-ink-3 whitespace-nowrap">리그 최상위</span>
      </div>

      {/* 공식 시즌 검증 지표 */}
      <div className="rounded-xl bg-canvas/60 border border-line/70 p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <h3 className="text-xs sm:text-sm font-extrabold text-slate-100">
            {season} {leagueFamily} 공식 시즌 지표
            <span className="ml-1.5 text-[11px] font-semibold text-ink-3">
              {entry.league} 규정 충족자 기준 리그 내 백분위
            </span>
          </h3>
          <span className="text-[11px] text-ink-3">몰수·기권 제외 공식 기록</span>
        </div>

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
      </div>
    </section>
  );
}
