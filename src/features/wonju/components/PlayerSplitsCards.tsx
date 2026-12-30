import { Award, Footprints, MapPin, Swords, Sun, Sunrise, Target, Timer, Trophy, Zap } from 'lucide-react';
import { formatInnings, formatRate } from '../domain';
import type { BatSplits, BatStadiumStats, BatTimeStats, H2hStats, PitSplits, PitStadiumStats, PitTimeStats, VsStats } from '../playerSplits';

type OpenPlayer = (id: string, type?: 'BATTER' | 'PITCHER') => void;

const STADIUMS = ['태장1', '태장2', '태장3', '태장4'] as const;
const INNING_META = [
  { key: 'early', label: '초반', sub: '1~2회' },
  { key: 'mid', label: '중반', sub: '3~4회' },
  { key: 'late', label: '후반', sub: '5회+' }
] as const;

/** 발산형 막대 색 — 기준보다 좋음(양수) = 틸/에메랄드 우측, 나쁨(음수) = 로즈 좌측 */
const POS_BAR = 'bg-gradient-to-r from-teal-500 to-emerald-400';
const NEG_BAR = 'bg-gradient-to-l from-rose-600 to-rose-400';

function HandChip({ hand }: { hand: string }) {
  if (!hand) return null;
  const isLeft = hand === 'L';
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap ${
        isLeft ? 'bg-sky-500/15 border-sky-400/40 text-sky-200' : 'bg-rose-500/15 border-rose-400/40 text-rose-200'
      }`}
    >
      {isLeft ? '좌' : '우'}
    </span>
  );
}

function SubCard({
  icon,
  title,
  scope,
  children,
  className = ''
}: {
  icon: React.ReactNode;
  title: string;
  /** 카드 제목 아래 범위 한 줄 — 기간 · 리그 · 기준선 · 표본 */
  scope: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`bg-canvas/70 border border-line/80 rounded-xl p-3.5 sm:p-4 min-w-0 ${className}`}>
      <div className="mb-3">
        <h3 className="text-xs sm:text-sm font-extrabold text-white flex items-start gap-1.5 min-w-0 leading-snug">
          <span className="shrink-0 text-brand-soft mt-0.5">{icon}</span>
          <span className="min-w-0 break-keep">{title}</span>
        </h3>
        <p className="mt-1 text-[11px] text-ink-3 leading-relaxed break-keep">{scope}</p>
      </div>
      {children}
    </div>
  );
}

/**
 * 발산형 막대 한 줄 (프로필 재배치 2차) — 전체 기록(OPS·ERA7)을 0 기준선(가운데 세로선)으로 두고
 * 차이만 그린다. 기준보다 좋으면 오른쪽 틸/에메랄드, 나쁘면 왼쪽 로즈. 표본이 적으면 투명도를 낮춘다.
 */
export function DivergingRow({
  label,
  value,
  baseline,
  maxDiff,
  lowerBetter = false,
  sample,
  sampleText,
  valueText,
  subText,
  diffDigits = 3,
  title
}: {
  label: React.ReactNode;
  value: number | null;
  baseline: number | null;
  maxDiff: number;
  lowerBetter?: boolean;
  sample: number;
  sampleText: string;
  valueText: string;
  subText?: string;
  diffDigits?: number;
  title?: string;
}) {
  const diff = value != null && baseline != null ? (lowerBetter ? baseline - value : value - baseline) : null;
  const widthPct = diff == null || maxDiff <= 0 ? 0 : Math.min(48, Math.max(2, (Math.abs(diff) / maxDiff) * 48));
  const good = diff != null && diff >= 0;
  const opacity = sample <= 0 ? 0.45 : sample < 10 ? 0.55 : sample < 25 ? 0.75 : 1;
  const diffText =
    diff == null || Math.abs(diff) < 0.0005
      ? diff == null
        ? null
        : '±0'
      : `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(diffDigits)}`;
  return (
    <div className="space-y-1" title={title} style={{ opacity }}>
      <div className="flex items-center justify-between gap-x-2 min-w-0 text-xs">
        <span className="flex items-center gap-1.5 font-extrabold text-slate-100 whitespace-nowrap min-w-0">{label}</span>
        <span className="font-mono tabular-nums whitespace-nowrap text-right text-[11px] sm:text-xs shrink-0">
          <span className="font-black text-slate-100">{valueText}</span>
          <span className="text-ink-3 font-semibold"> · {sample > 0 ? sampleText : '표본 없음'}</span>
        </span>
      </div>
      <div className="relative h-2.5 w-full rounded-full bg-card-2 border border-line/60" aria-hidden="true">
        <span className="absolute inset-y-[-3px] left-1/2 w-px bg-white/70 z-10" />
        {diff != null && widthPct > 0 && (
          <span
            data-testid="diverging-fill"
            className={`absolute inset-y-0 rounded-full ${good ? POS_BAR : NEG_BAR}`}
            style={good ? { left: '50%', width: `${widthPct}%` } : { right: '50%', width: `${widthPct}%` }}
          />
        )}
      </div>
      {(subText || diffText) && (
        <div className="flex items-center justify-between gap-x-2 text-[10px] font-mono text-ink-3 tabular-nums min-w-0">
          <span className="min-w-0 truncate">{subText || ''}</span>
          {diffText && (
            <span
              className={`font-bold whitespace-nowrap shrink-0 ${
                diffText === '±0' ? 'text-ink-3' : good ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {diff == null ? '' : `${diff > 0 ? '기준 +' : diff < 0 ? '기준 −' : '기준 ±'}${Math.abs(diff).toFixed(diffDigits)}`}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function maxDiffOf(values: (number | null | undefined)[], baseline: number | null): number {
  if (baseline == null) return 0;
  return Math.max(0.001, ...values.map((v) => (v == null ? 0 : Math.abs(v - baseline))));
}

const baselineNote = (label: string, value: number | null, digits = 3) =>
  value == null ? '기준선 없음' : `기준선 = 전체 ${label} ${value.toFixed(digits)}`;

// ===========================================================================
// 타자 스플릿 카드들 — 전체 OPS 기준선 발산형
// ===========================================================================
function BatStadiumCard({ stadiums, baseline }: { stadiums?: BatSplits['stadiums']; baseline: number | null }) {
  const rows = STADIUMS.map((sk) => ({ key: sk, row: stadiums?.[sk] as BatStadiumStats | undefined }));
  const maxDiff = maxDiffOf(rows.map((r) => r.row?.OPS), baseline);
  return (
    <SubCard
      icon={<MapPin className="w-3.5 h-3.5" />}
      title="태장 1~4구장"
      scope={`2011~2026 원주 정규리그 통산 · ${baselineNote('OPS', baseline)} · 구장별 출전 표본`}
    >
      <div className="space-y-3">
        {rows.map(({ key, row }) => (
          <DivergingRow
            key={key}
            label={key}
            value={row ? row.OPS : null}
            baseline={baseline}
            maxDiff={maxDiff}
            sample={row?.PA || 0}
            sampleText={`${row?.PA || 0}타석`}
            valueText={row ? `OPS ${row.OPS.toFixed(3)}` : '—'}
            subText={row ? `${row.G}경기 · AVG ${formatRate(row.AVG)} · OBP ${formatRate(row.OBP)}` : '출장 기록 없음'}
            title={
              row
                ? `${key} · ${row.G}경기 ${row.PA}타석 · 타율 ${formatRate(row.AVG)} · 출루 ${formatRate(row.OBP)} · 장타 ${formatRate(row.SLG)} · OPS ${row.OPS.toFixed(3)}`
                : `${key} · 출장 기록 없음`
            }
          />
        ))}
      </div>
    </SubCard>
  );
}

function BatTimeCard({ timeSplits, baseline }: { timeSplits?: BatSplits['timeSplits']; baseline: number | null }) {
  const rows: { key: 'morning' | 'afternoon'; label: string; icon: React.ReactNode; row?: BatTimeStats }[] = [
    { key: 'morning', label: '아침', icon: <Sunrise className="w-3.5 h-3.5 text-amber-300" />, row: timeSplits?.morning },
    { key: 'afternoon', label: '오후', icon: <Sun className="w-3.5 h-3.5 text-orange-300" />, row: timeSplits?.afternoon }
  ];
  const maxDiff = maxDiffOf(rows.map((r) => r.row?.OPS), baseline);
  return (
    <SubCard
      icon={<Sun className="w-3.5 h-3.5" />}
      title="아침 vs 오후"
      scope={`2011~2026 원주 정규리그 통산 · ${baselineNote('OPS', baseline)} · 아침 10시 전 / 오후 10~17시(저녁 제외)`}
    >
      <div className="space-y-3">
        {rows.map(({ key, label, icon, row }) => (
          <DivergingRow
            key={key}
            label={
              <>
                {icon}
                {label}
              </>
            }
            value={row ? row.OPS : null}
            baseline={baseline}
            maxDiff={maxDiff}
            sample={row?.PA || 0}
            sampleText={`${row?.PA || 0}타석`}
            valueText={row ? `OPS ${row.OPS.toFixed(3)}` : '—'}
            subText={row ? `${row.G}경기 · AVG ${formatRate(row.AVG)}` : '기록 없음'}
          />
        ))}
      </div>
    </SubCard>
  );
}

function BatInningCard({ inningSplits, baseline }: { inningSplits?: BatSplits['inningSplits']; baseline: number | null }) {
  const rows = INNING_META.map((m) => ({ ...m, row: inningSplits?.[m.key] }));
  const maxDiff = maxDiffOf(rows.map((r) => r.row?.OPS), baseline);
  return (
    <SubCard
      icon={<Timer className="w-3.5 h-3.5" />}
      title="이닝 3구간"
      scope={`2011~2026 원주 정규리그 통산 · ${baselineNote('OPS', baseline)} · 타석 이닝 기준 초반(1~2)·중반(3~4)·후반(5회+)`}
    >
      <div className="space-y-3">
        {rows.map(({ key, label, sub, row }) => (
          <DivergingRow
            key={key}
            label={
              <>
                {label} <span className="text-ink-3 font-semibold">{sub}</span>
              </>
            }
            value={row ? row.OPS : null}
            baseline={baseline}
            maxDiff={maxDiff}
            sample={row?.PA || 0}
            sampleText={`${row?.PA || 0}타석`}
            valueText={row ? `OPS ${row.OPS.toFixed(3)}` : '—'}
            subText={row ? `출루 ${formatRate(row.OBP)} · ${row.H}안타` : '표본 없음'}
            title={
              row
                ? `${label}(${sub}) · ${row.PA}타석 ${row.AB}타수 ${row.H}안타 · 볼넷 ${row.BB} · 사구 ${row.HBP} · 삼진 ${row.SO} · AVG ${formatRate(row.AVG)} · OBP ${formatRate(row.OBP)} · OPS ${row.OPS.toFixed(3)}`
                : `${label}(${sub}) · 표본 없음`
            }
          />
        ))}
      </div>
    </SubCard>
  );
}

// ===========================================================================
// 정규 vs 가을야구(PO) — 타자/투수 공용
// ===========================================================================
function RegularVsPoCard({
  regularVsPo,
  type,
  baseline
}: {
  regularVsPo?: { regular: BatStadiumStats | PitStadiumStats; po: BatStadiumStats | PitStadiumStats };
  type: 'BATTER' | 'PITCHER';
  baseline: number | null;
}) {
  if (!regularVsPo) return null;
  const isBatter = type === 'BATTER';
  const rows = [
    { key: 'regular', label: '정규리그', row: regularVsPo.regular as any },
    { key: 'po', label: '가을야구(PO)', row: regularVsPo.po as any }
  ];
  const metric = (row: any) => (isBatter ? row.OPS : row.ERA7);
  const maxDiff = maxDiffOf(rows.map((r) => metric(r.row)), baseline);
  return (
    <SubCard
      icon={<Trophy className="w-3.5 h-3.5 text-amber-300" />}
      title="정규리그 vs 가을야구(PO)"
      scope={`정규 = 2011~2026 정규시즌 누적 / 가을야구 = 포스트시즌 박스스코어 누적 · ${baselineNote(
        isBatter ? 'OPS' : 'ERA',
        baseline,
        isBatter ? 3 : 2
      )}${isBatter ? '' : ' · 낮을수록 우수'}`}
    >
      <div className="space-y-3">
        {rows.map(({ key, label, row }) => (
          <DivergingRow
            key={key}
            label={label}
            value={metric(row)}
            baseline={baseline}
            maxDiff={maxDiff}
            lowerBetter={!isBatter}
            diffDigits={isBatter ? 3 : 2}
            sample={isBatter ? row.PA || 0 : row.outs || 0}
            sampleText={isBatter ? `${row.PA}타석` : `${formatInnings(row.outs)}이닝`}
            valueText={isBatter ? `OPS ${row.OPS.toFixed(3)}` : `ERA ${row.ERA7.toFixed(2)}`}
            subText={isBatter ? `${row.G}경기 · AVG ${formatRate(row.AVG)}` : `${row.G}경기 · ${row.SO}K · ERA7`}
          />
        ))}
      </div>
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">가을야구는 출전 선수만 표시됩니다.</p>
    </SubCard>
  );
}

// ===========================================================================
// 완투 경기 기준 투타 상성 (vs 우투/좌투 · vs 우타/좌타)
// ===========================================================================
function VsHandednessCard({
  vs,
  kind,
  baseline
}: {
  vs?: { R?: VsStats; L?: VsStats };
  kind: 'throws' | 'bats';
  baseline: number | null;
}) {
  const isBatter = kind === 'throws';
  const labels: Record<'R' | 'L', string> = isBatter ? { R: 'vs 우투', L: 'vs 좌투' } : { R: 'vs 우타', L: 'vs 좌타' };
  const rows = (['R', 'L'] as const).map((h) => ({ hand: h, label: labels[h], row: vs?.[h] }));
  const maxDiff = maxDiffOf(rows.map((r) => (r.row && r.row.PA > 0 ? r.row.OPS : null)), baseline);
  // 타자(vs 투수)는 OPS가 높을수록 강점, 투수(vs 타자)는 상대 피성적이므로 OPS가 낮을수록 강점.
  const scoredRows = rows.filter((r) => r.row && r.row.PA > 0);
  const bestHand = (() => {
    if (scoredRows.length === 0) return '';
    let best = scoredRows[0];
    for (const r of scoredRows.slice(1)) {
      const a = r.row as VsStats;
      const b = best.row as VsStats;
      if (isBatter ? a.OPS > b.OPS : a.OPS < b.OPS) best = r;
    }
    if (scoredRows.length > 1 && new Set(scoredRows.map((r) => (r.row as VsStats).OPS)).size === 1) return '';
    return best.hand;
  })();
  const hasAny = rows.some((r) => r.row && r.row.PA > 0);
  return (
    <SubCard
      icon={<Swords className="w-3.5 h-3.5" />}
      title={isBatter ? '투타 상성 (vs 우투 / vs 좌투)' : '타자 상성 (vs 우타 / vs 좌타)'}
      scope={`완투 + BF 100% 일치 경기 기준 · ${isBatter ? baselineNote('OPS', baseline) : baselineNote('상대 OPS 가중 평균', baseline)}${
        isBatter ? '' : ' · 상대 타자 피성적(낮을수록 우수)'
      } · 표본 적은 구간은 흐리게`}
    >
      {hasAny ? (
        <div className="space-y-3">
          {rows.map(({ hand, label, row }) => {
            const isBest = !!row && row.PA > 0 && hand === bestHand;
            return (
              <DivergingRow
                key={hand}
                label={
                  <>
                    <HandChip hand={hand} />
                    {label}
                    {isBest && (
                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[11px] font-bold text-emerald-300">
                        강점
                      </span>
                    )}
                  </>
                }
                value={row && row.PA > 0 ? row.OPS : null}
                baseline={baseline}
                maxDiff={maxDiff}
                lowerBetter={!isBatter}
                sample={row?.PA || 0}
                sampleText={`${row?.PA || 0}타석`}
                valueText={row && row.PA > 0 ? `OPS ${row.OPS.toFixed(3)}` : '—'}
                subText={row && row.PA > 0 ? `AVG ${formatRate(row.AVG)} · SLG ${formatRate(row.SLG)}` : '표본 없음'}
              />
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-ink-2 leading-relaxed">
          상대 투수가 확정된 경기(완투 + 투수교체 BF·기록 100% 일치)에서 {isBatter ? '상대 투수 유형' : '상대 타자 유형'}이 확인된 표본이 아직 없어요.
        </p>
      )}
      <p className="mt-3 text-[11px] text-ink-2 leading-relaxed bg-brand/8 border border-brand/25 rounded-lg px-2.5 py-2">
        ※ 상대 투수 확정 경기 기준(완투 + 투수교체 BF·기록 100% 일치) · 불일치 경기 제외
        {!isBatter && ' · 표시 수치는 상대 타자들이 이 투수를 상대로 기록한 성적입니다(낮을수록 좋아요).'}
      </p>
    </SubCard>
  );
}

// ===========================================================================
// 6PA+ 맞대결 (완투 경기 기준)
// ===========================================================================
function H2hCard({ h2h, opponentType, onOpenPlayer }: { h2h?: H2hStats[]; opponentType: 'BATTER' | 'PITCHER'; onOpenPlayer?: OpenPlayer }) {
  if (!h2h || h2h.length === 0) return null;
  const isOpponentPitcher = opponentType === 'PITCHER';
  return (
    <SubCard
      icon={<Target className="w-3.5 h-3.5" />}
      title="6타석 이상 맞대결"
      scope={`상대 투수 확정 경기 기준 · (타자, 투수) 누적 6타석 이상 · 상위 ${h2h.length}명`}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {h2h.map((row) => {
          const content = (
            <>
              <span className="flex items-center gap-1.5 min-w-0">
                <HandChip hand={row.hand} />
                <span className="font-extrabold text-slate-100 truncate">{row.name || '이름 미상'}</span>
                <span className="text-[11px] font-semibold text-ink-3 whitespace-nowrap shrink-0">
                  {isOpponentPitcher ? '투수' : '타자'}
                </span>
              </span>
              <span className="font-mono text-[11px] sm:text-xs text-ink-2 tabular-nums whitespace-nowrap shrink-0">
                <span className="text-slate-200 font-black">{row.PA}타석</span> · AVG {formatRate(row.AVG)} ·{' '}
                <span className="text-amber-300 font-black">OPS {row.OPS.toFixed(3)}</span>
              </span>
            </>
          );
          return onOpenPlayer && row.id ? (
            <button
              key={row.id}
              type="button"
              onClick={() => onOpenPlayer(row.id, opponentType)}
              className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2.5 py-2 rounded-lg bg-card-2/70 hover:bg-white/[0.08] border border-line/60 text-left transition-colors min-w-0"
              title={`${row.name} 선수 도감 보기`}
            >
              {content}
            </button>
          ) : (
            <div key={row.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2.5 py-2 rounded-lg bg-card-2/70 border border-line/60 min-w-0">
              {content}
            </div>
          );
        })}
      </div>
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">
        ※ 타석 시퀀스 복원 + BF 체크섬으로 상대 투수가 확정된 경기(완투 + 투수교체 BF·기록 100% 일치, 불일치 경기 제외)에서 (타자, 투수) 누적 타석이 6 이상인 맞대결.
      </p>
    </SubCard>
  );
}

// ===========================================================================
// 투수: 인생 등판 카드
// ===========================================================================
function PitcherBestCard({ best }: { best?: PitSplits['pitcherBest'] }) {
  if (!best) return null;
  const resultTone =
    best.result === '승'
      ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
      : best.result === '패'
        ? 'bg-rose-500/15 border-rose-400/40 text-rose-200'
        : 'bg-slate-600/30 border-line text-slate-200';
  return (
    <div className="bg-gradient-to-br from-amber-400/15 via-canvas/80 to-canvas/80 border border-amber-400/40 rounded-xl p-3.5 sm:p-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <h3 className="text-xs sm:text-sm font-extrabold text-amber-100 flex items-center gap-1.5">
          <span aria-hidden="true">⭐</span> 인생 등판
        </h3>
        <span className="px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/45 text-[11px] font-mono font-black text-amber-200 tabular-nums whitespace-nowrap">
          경기점수 {best.score}점
        </span>
      </div>
      <p className="text-[11px] text-ink-3 leading-relaxed mb-2.5">
        2011~2026 정규시즌 통산 · 1경기 최고 경기점수(Game Score) · 구버전 기록은 자체 계산식(아웃×3+삼진×2−피안타−자책×2−볼넷)
      </p>
      <p className="text-[11px] sm:text-xs font-mono text-ink-2 tabular-nums leading-relaxed">
        {best.date} · vs {best.opp} · {best.stadium}
      </p>
      <div className="mt-2 flex flex-wrap items-end gap-x-2.5 gap-y-1">
        <span className="text-2xl sm:text-3xl font-black font-mono text-white tabular-nums leading-none">{best.ip_str}이닝</span>
        {(best.result === '승' || best.result === '패' || best.result === '세' || best.result === '홀') && (
          <span className={`px-2 py-0.5 rounded-md border text-xs font-black whitespace-nowrap ${resultTone}`}>
            {best.result === '세' ? '세이브' : best.result === '홀' ? '홀드' : best.result}
          </span>
        )}
        <span className="text-xs font-mono font-bold text-amber-200 tabular-nums whitespace-nowrap">{best.so}탈삼진</span>
      </div>
      <div className="mt-3 grid grid-cols-5 gap-1.5 text-center">
        {[
          { label: '피안타', value: best.h },
          { label: '자책', value: best.er },
          { label: '볼넷', value: best.bb },
          { label: '삼진', value: best.so, tone: 'text-amber-300' },
          { label: '투구수', value: best.np == null ? '—' : best.np }
        ].map((item) => (
          <div key={item.label} className="bg-canvas/80 border border-line/70 rounded-lg py-1.5 px-0.5">
            <p className="text-[11px] text-ink-3 leading-none">{item.label}</p>
            <p className={`text-sm font-black font-mono tabular-nums mt-1 ${item.tone || 'text-slate-100'}`}>{item.value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ===========================================================================
// 투수: 스타일 칩
// ===========================================================================
function PitcherStyleCard({ style }: { style?: string[] }) {
  return (
    <SubCard
      icon={<Zap className="w-3.5 h-3.5" />}
      title="투수 스타일 칩"
      scope="2011~2026 원주 리그 통산 실측 분위수 · 10이닝·3경기 이상 투수 기준"
    >
      {style && style.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {style.map((chip) => (
            <span
              key={chip}
              className="inline-flex items-center px-2.5 py-1 rounded-full bg-card-2 border border-brand/40 text-xs font-extrabold text-slate-100 whitespace-nowrap"
            >
              {chip}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-2 leading-relaxed">표본이 적어(10이닝·3경기 미만) 스타일 칩을 만들지 않았어요.</p>
      )}
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">
        K/7 · BB/7 · P/IP · Game Score · HR/7 실측 분포에서 뽑은 참고 칩입니다.
      </p>
    </SubCard>
  );
}

// ===========================================================================
// 투수 스플릿 카드들 — 전체 ERA7 기준선 발산형 (낮을수록 오른쪽 = 우수)
// ===========================================================================
function PitStadiumCard({ stadiums, baseline }: { stadiums?: PitSplits['stadiums']; baseline: number | null }) {
  const rows = STADIUMS.map((sk) => ({ key: sk, row: stadiums?.[sk] as PitStadiumStats | undefined }));
  const maxDiff = maxDiffOf(rows.map((r) => r.row?.ERA7), baseline);
  const hasAny = rows.some((r) => r.row);
  return (
    <SubCard
      icon={<MapPin className="w-3.5 h-3.5" />}
      title="태장 1~4구장"
      scope={`2011~2026 원주 정규리그 통산 · ${baselineNote('ERA7', baseline, 2)} · 낮을수록 우수 · 구장별 등판 표본`}
    >
      <div className="space-y-3">
        {rows.map(({ key, row }) => (
          <DivergingRow
            key={key}
            label={key}
            value={row ? row.ERA7 : null}
            baseline={baseline}
            maxDiff={maxDiff}
            lowerBetter
            diffDigits={2}
            sample={row?.outs || 0}
            sampleText={`${row ? formatInnings(row.outs) : '0.0'}이닝`}
            valueText={row ? `ERA ${row.ERA7.toFixed(2)}` : '—'}
            subText={row ? `${row.G}경기 · ${row.SO}K · 자책 ${row.ER}` : '등판 기록 없음'}
            title={row ? `${key} · ${row.G}경기 ${formatInnings(row.outs)}이닝 · 자책 ${row.ER} · ERA7 ${row.ERA7.toFixed(2)} · 삼진 ${row.SO}` : `${key} · 등판 기록 없음`}
          />
        ))}
      </div>
      {!hasAny && <p className="mt-2 text-[11px] text-ink-3">태장 1~4구장 등판 표본이 아직 없어요.</p>}
    </SubCard>
  );
}

function PitTimeCard({ timeSplits, baseline }: { timeSplits?: PitSplits['timeSplits']; baseline: number | null }) {
  const rows: { key: 'morning' | 'afternoon'; label: string; icon: React.ReactNode; row?: PitTimeStats }[] = [
    { key: 'morning', label: '아침', icon: <Sunrise className="w-3.5 h-3.5 text-amber-300" />, row: timeSplits?.morning },
    { key: 'afternoon', label: '오후', icon: <Sun className="w-3.5 h-3.5 text-orange-300" />, row: timeSplits?.afternoon }
  ];
  const maxDiff = maxDiffOf(rows.map((r) => r.row?.ERA7), baseline);
  return (
    <SubCard
      icon={<Sun className="w-3.5 h-3.5" />}
      title="아침 vs 오후"
      scope={`2011~2026 원주 정규리그 통산 · ${baselineNote('ERA7', baseline, 2)} · 낮을수록 우수 · 저녁(17시 이후) 제외`}
    >
      <div className="space-y-3">
        {rows.map(({ key, label, icon, row }) => (
          <DivergingRow
            key={key}
            label={
              <>
                {icon}
                {label}
              </>
            }
            value={row ? row.ERA7 : null}
            baseline={baseline}
            maxDiff={maxDiff}
            lowerBetter
            diffDigits={2}
            sample={row?.outs || 0}
            sampleText={`${row ? formatInnings(row.outs) : '0.0'}이닝`}
            valueText={row ? `ERA ${row.ERA7.toFixed(2)}` : '—'}
            subText={row ? `${row.G}경기 · ${row.SO}K` : '기록 없음'}
          />
        ))}
      </div>
    </SubCard>
  );
}

// ===========================================================================
// 타자 스플릿 섹션
// ===========================================================================
export function BatterSplitsSection({
  splits,
  periodNote,
  onOpenPlayer,
  baselineOps
}: {
  splits: BatSplits;
  periodNote?: string;
  onOpenPlayer?: OpenPlayer;
  /** 전체 OPS 기준선 (발산형 막대 0점) */
  baselineOps?: number | null;
}) {
  const hasAnything =
    splits.vsThrows || splits.stadiums || splits.timeSplits || splits.inningSplits || splits.regularVsPo || splits.h2h;
  if (!hasAnything) return null;
  const baseline = baselineOps ?? null;
  return (
    <section className="bg-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div>
        <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
          <Footprints className="w-4 h-4 text-brand" />
          구장 · 시간대 · 이닝 · 투타 상성 스플릿
        </h2>
        <p className="mt-1 text-[11px] text-ink-3 leading-relaxed">
          {periodNote || '2011~2026 원주 리그 통산(정규리그) 기준'} · {baselineNote('OPS', baseline)} ·{' '}
          <span className="text-emerald-300 font-semibold">오른쪽 초록 = 기준보다 좋음</span> /{' '}
          <span className="text-rose-300 font-semibold">왼쪽 로즈 = 기준보다 나쁨</span> · 표본 적은 구간은 흐리게
        </p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
        <BatStadiumCard stadiums={splits.stadiums} baseline={baseline} />
        <BatTimeCard timeSplits={splits.timeSplits} baseline={baseline} />
        <BatInningCard inningSplits={splits.inningSplits} baseline={baseline} />
        <RegularVsPoCard regularVsPo={splits.regularVsPo} type="BATTER" baseline={baseline} />
      </div>
      <VsHandednessCard vs={splits.vsThrows} kind="throws" baseline={baseline} />
      <H2hCard h2h={splits.h2h} opponentType="PITCHER" onOpenPlayer={onOpenPlayer} />
    </section>
  );
}

// ===========================================================================
// 투수 스플릿 섹션
// ===========================================================================
export function PitcherSplitsSection({
  splits,
  periodNote,
  onOpenPlayer,
  baselineEra,
  baselineOps
}: {
  splits: PitSplits;
  periodNote?: string;
  onOpenPlayer?: OpenPlayer;
  /** 전체 평균자책 ERA7 기준선 */
  baselineEra?: number | null;
  /** 상대 타자 상성 기준선 (vs 우타/좌타 OPS 가중 평균) */
  baselineOps?: number | null;
}) {
  const hasAnything =
    splits.vsBats || splits.stadiums || splits.timeSplits || splits.regularVsPo || splits.h2h || splits.pitcherBest || splits.pitcherStyle;
  if (!hasAnything) return null;
  const eraBaseline = baselineEra ?? null;
  return (
    <section className="bg-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div>
        <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
          <Award className="w-4 h-4 text-amber-400" />
          인생 등판 · 스타일 · 구장 · 투타 상성
        </h2>
        <p className="mt-1 text-[11px] text-ink-3 leading-relaxed">
          {periodNote || '2011~2026 원주 리그 통산(정규리그) 기준'} · {baselineNote('ERA7', eraBaseline, 2)} ·{' '}
          <span className="text-emerald-300 font-semibold">오른쪽 초록 = 기준보다 좋음</span> /{' '}
          <span className="text-rose-300 font-semibold">왼쪽 로즈 = 기준보다 나쁨</span> · 표본 적은 구간은 흐리게
        </p>
      </div>
      {(splits.pitcherBest || splits.pitcherStyle) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
          <PitcherBestCard best={splits.pitcherBest} />
          <PitcherStyleCard style={splits.pitcherStyle} />
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
        <PitStadiumCard stadiums={splits.stadiums} baseline={eraBaseline} />
        <PitTimeCard timeSplits={splits.timeSplits} baseline={eraBaseline} />
        <RegularVsPoCard regularVsPo={splits.regularVsPo} type="PITCHER" baseline={eraBaseline} />
      </div>
      <VsHandednessCard vs={splits.vsBats} kind="bats" baseline={baselineOps ?? null} />
      <H2hCard h2h={splits.h2h} opponentType="BATTER" onOpenPlayer={onOpenPlayer} />
    </section>
  );
}
