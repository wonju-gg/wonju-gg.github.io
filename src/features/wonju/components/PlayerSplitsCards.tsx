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

function HandChip({ hand }: { hand: string }) {
  if (!hand) return null;
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap bg-canvas border-line text-ink-2">
      {hand === 'L' ? '좌' : '우'}
    </span>
  );
}

function SubCard({
  icon,
  title,
  right,
  children,
  className = ''
}: {
  icon: React.ReactNode;
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`bg-canvas/70 border border-line/80 rounded-xl p-3.5 sm:p-4 min-w-0 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-3">
        <h3 className="text-xs sm:text-sm font-extrabold text-white flex items-start gap-1.5 min-w-0 leading-snug">
          <span className="shrink-0 text-gold mt-0.5">{icon}</span>
          <span className="min-w-0 break-keep">{title}</span>
        </h3>
        {right && <span className="text-[11px] font-semibold text-ink-3 leading-snug break-keep">{right}</span>}
      </div>
      {children}
    </div>
  );
}

/**
 * 발산형 막대 한 줄 (프로필 재배치 2차) — 전체 기록을 0 기준선으로 두고 차이만 그린다.
 * 오른쪽 골드 = 기준보다 좋음, 왼쪽 뮤트 = 기준보다 나쁨. 표본이 적으면 투명도를 낮춘다.
 */
function DivergingRow({
  label,
  value,
  baseline,
  maxDiff,
  lowerBetter = false,
  sample,
  sampleUnit,
  valueText,
  subText,
  title
}: {
  label: React.ReactNode;
  value: number | null;
  baseline: number | null;
  maxDiff: number;
  lowerBetter?: boolean;
  sample: number;
  sampleUnit: string;
  valueText: string;
  subText?: string;
  title?: string;
}) {
  const diff = value != null && baseline != null ? (lowerBetter ? baseline - value : value - baseline) : null;
  const widthPct = diff == null || maxDiff <= 0 ? 0 : Math.min(50, (Math.abs(diff) / maxDiff) * 50);
  const good = diff != null && diff >= 0;
  const opacity = sample <= 0 ? 0.35 : sample < 10 ? 0.45 : sample < 25 ? 0.65 : 1;
  return (
    <div className="space-y-1" title={title} style={{ opacity }}>
      <div className="flex items-center justify-between gap-2 text-xs min-w-0">
        <span className="flex items-center gap-1.5 font-extrabold text-slate-100 whitespace-nowrap min-w-0">{label}</span>
        <span className="font-mono tabular-nums whitespace-nowrap text-right">
          <span className={`font-black ${good && diff !== 0 ? 'text-gold-soft' : 'text-slate-100'}`}>{valueText}</span>
          {subText && <span className="text-ink-3 font-semibold"> · {subText}</span>}
          <span className="text-ink-3"> · {sample > 0 ? `${sample}${sampleUnit}` : '표본 없음'}</span>
        </span>
      </div>
      <div className="relative h-2.5 w-full rounded-full bg-card-2 border border-line/60" aria-hidden="true">
        <span className="absolute inset-y-[-3px] left-1/2 w-px bg-ink-3/90 z-10" />
        {diff != null && widthPct > 0 && (
          <span
            className={`absolute inset-y-0 rounded-full ${good ? 'bg-gradient-to-r from-gold-deep to-gold' : 'bg-slate-500/80'}`}
            style={good ? { left: '50%', width: `${widthPct}%` } : { right: '50%', width: `${widthPct}%` }}
          />
        )}
      </div>
    </div>
  );
}

function maxDiffOf(values: (number | null | undefined)[], baseline: number | null): number {
  if (baseline == null) return 0;
  return Math.max(0.001, ...values.map((v) => (v == null ? 0 : Math.abs(v - baseline))));
}

const baselineNote = (label: string, value: number | null, digits = 3) =>
  value == null ? '전체 기준선 없음' : `기준선 = 전체 ${label} ${value.toFixed(digits)}`;

// ===========================================================================
// 타자 스플릿 카드들 — 전체 OPS 기준선 발산형
// ===========================================================================
function BatStadiumCard({ stadiums, baseline }: { stadiums?: BatSplits['stadiums']; baseline: number | null }) {
  const rows = STADIUMS.map((sk) => ({ key: sk, row: stadiums?.[sk] as BatStadiumStats | undefined }));
  const maxDiff = maxDiffOf(rows.map((r) => r.row?.OPS), baseline);
  return (
    <SubCard icon={<MapPin className="w-3.5 h-3.5" />} title="태장 1~4구장" right={baselineNote('OPS', baseline)}>
      <div className="space-y-3">
        {rows.map(({ key, row }) => (
          <DivergingRow
            key={key}
            label={key}
            value={row ? row.OPS : null}
            baseline={baseline}
            maxDiff={maxDiff}
            sample={row?.PA || 0}
            sampleUnit="타석"
            valueText={row ? `OPS ${row.OPS.toFixed(3)}` : '—'}
            subText={row ? `AVG ${formatRate(row.AVG)}` : undefined}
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
    { key: 'morning', label: '아침', icon: <Sunrise className="w-3.5 h-3.5 text-gold-soft" />, row: timeSplits?.morning },
    { key: 'afternoon', label: '오후', icon: <Sun className="w-3.5 h-3.5 text-gold-soft" />, row: timeSplits?.afternoon }
  ];
  const maxDiff = maxDiffOf(rows.map((r) => r.row?.OPS), baseline);
  return (
    <SubCard icon={<Sun className="w-3.5 h-3.5" />} title="아침 vs 오후" right={baselineNote('OPS', baseline)}>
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
            sampleUnit="타석"
            valueText={row ? `OPS ${row.OPS.toFixed(3)}` : '—'}
            subText={row ? `AVG ${formatRate(row.AVG)} · ${row.G}경기` : undefined}
          />
        ))}
      </div>
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">아침 10시 전 첫 경기 · 오후 10~17시 · 저녁(17시 이후) 경기는 제외.</p>
    </SubCard>
  );
}

function BatInningCard({ inningSplits, baseline }: { inningSplits?: BatSplits['inningSplits']; baseline: number | null }) {
  const rows = INNING_META.map((m) => ({ ...m, row: inningSplits?.[m.key] }));
  const maxDiff = maxDiffOf(rows.map((r) => r.row?.OPS), baseline);
  return (
    <SubCard icon={<Timer className="w-3.5 h-3.5" />} title="이닝 3구간" right={baselineNote('OPS', baseline)}>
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
            sampleUnit="타석"
            valueText={row ? `OPS ${row.OPS.toFixed(3)}` : '—'}
            subText={row ? `출루 ${formatRate(row.OBP)}` : undefined}
            title={
              row
                ? `${label}(${sub}) · ${row.PA}타석 ${row.AB}타수 ${row.H}안타 · 볼넷 ${row.BB} · 사구 ${row.HBP} · 삼진 ${row.SO} · AVG ${formatRate(row.AVG)} · OBP ${formatRate(row.OBP)} · OPS ${row.OPS.toFixed(3)}`
                : `${label}(${sub}) · 표본 없음`
            }
          />
        ))}
      </div>
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">
        타석별 이닝 번호(1~12회)를 초반(1~2)·중반(3~4)·후반(5회+)으로 묶음.
      </p>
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
      icon={<Trophy className="w-3.5 h-3.5" />}
      title="정규리그 vs 가을야구(PO)"
      right={baselineNote(isBatter ? 'OPS' : 'ERA', baseline, isBatter ? 3 : 2)}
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
            sample={isBatter ? row.PA || 0 : row.outs || 0}
            sampleUnit={isBatter ? '타석' : '아웃'}
            valueText={isBatter ? `OPS ${row.OPS.toFixed(3)}` : `ERA ${row.ERA7.toFixed(2)}`}
            subText={
              isBatter
                ? `AVG ${formatRate(row.AVG)} · ${row.G}경기`
                : `${row.SO}K · ${formatInnings(row.outs)}이닝 · ${row.G}경기`
            }
          />
        ))}
      </div>
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">
        정규리그 = 2011~2026 정규시즌 누적 · 가을야구 = 포스트시즌 박스스코어 누적(출전 선수만 표시).
      </p>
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
  const hasAny = rows.some((r) => r.row && r.row.PA > 0);
  return (
    <SubCard
      icon={<Swords className="w-3.5 h-3.5" />}
      title={isBatter ? '투타 상성 (vs 우투 / vs 좌투)' : '타자 상성 (vs 우타 / vs 좌타)'}
      right={baselineNote('OPS', baseline)}
    >
      {hasAny ? (
        <div className="space-y-3">
          {rows.map(({ hand, label, row }) => (
            <DivergingRow
              key={hand}
              label={
                <>
                  <HandChip hand={hand} />
                  {label}
                </>
              }
              value={row && row.PA > 0 ? row.OPS : null}
              baseline={baseline}
              maxDiff={maxDiff}
              lowerBetter={!isBatter}
              sample={row?.PA || 0}
              sampleUnit="타석"
              valueText={row && row.PA > 0 ? `OPS ${row.OPS.toFixed(3)}` : '—'}
              subText={row && row.PA > 0 ? `AVG ${formatRate(row.AVG)} · SLG ${formatRate(row.SLG)}` : undefined}
            />
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-2 leading-relaxed">
          상대 투수가 확정된 경기(완투 + 투수교체 BF·기록 100% 일치)에서 {isBatter ? '상대 투수 유형' : '상대 타자 유형'}이 확인된 표본이 아직 없어요.
        </p>
      )}
      <p className="mt-3 text-[11px] text-ink-2 leading-relaxed bg-gold/[0.07] border border-gold/25 rounded-lg px-2.5 py-2">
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
      title="6타석 이상 맞대결 (상대 투수 확정 경기 기준)"
      right={`상위 ${h2h.length}명 · 최소 6PA`}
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
                <span className="text-gold-soft font-black">OPS {row.OPS.toFixed(3)}</span>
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
      ? 'bg-gold/20 border-gold/45 text-gold-soft'
      : 'bg-slate-600/30 border-line text-slate-200';
  return (
    <div className="bg-gradient-to-br from-gold/[0.12] via-canvas/80 to-canvas/80 border border-gold/35 rounded-xl p-3.5 sm:p-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <h3 className="text-xs sm:text-sm font-extrabold text-gold-soft flex items-center gap-1.5">
          <span aria-hidden="true">⭐</span> 인생 등판
        </h3>
        <span className="px-2 py-0.5 rounded-full bg-gold/15 border border-gold/40 text-[11px] font-mono font-black text-gold-soft tabular-nums whitespace-nowrap">
          경기점수 {best.score}점
        </span>
      </div>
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
        <span className="text-xs font-mono font-bold text-gold-soft tabular-nums whitespace-nowrap">{best.so}탈삼진</span>
      </div>
      <div className="mt-3 grid grid-cols-5 gap-1.5 text-center">
        {[
          { label: '피안타', value: best.h },
          { label: '자책', value: best.er },
          { label: '볼넷', value: best.bb },
          { label: '삼진', value: best.so, tone: 'text-gold-soft' },
          { label: '투구수', value: best.np == null ? '—' : best.np }
        ].map((item) => (
          <div key={item.label} className="bg-canvas/80 border border-line/70 rounded-lg py-1.5 px-0.5">
            <p className="text-[11px] text-ink-3 leading-none">{item.label}</p>
            <p className={`text-sm font-black font-mono tabular-nums mt-1 ${item.tone || 'text-slate-100'}`}>{item.value}</p>
          </div>
        ))}
      </div>
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">
        2011~2026 정규시즌 통산 중 경기점수(Game Score) 최고 1경기 · 구버전 기록은 자체 계산식(아웃×3+삼진×2−피안타−자책×2−볼넷).
      </p>
    </div>
  );
}

// ===========================================================================
// 투수: 스타일 칩
// ===========================================================================
function PitcherStyleCard({ style }: { style?: string[] }) {
  return (
    <SubCard icon={<Zap className="w-3.5 h-3.5" />} title="투수 스타일 칩" right="2011~2026 통산 실측 분위수">
      {style && style.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {style.map((chip) => (
            <span
              key={chip}
              className="inline-flex items-center px-2.5 py-1 rounded-full bg-card-2 border border-gold/35 text-xs font-extrabold text-slate-100 whitespace-nowrap"
            >
              {chip}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-2 leading-relaxed">표본이 적어(10이닝·3경기 미만) 스타일 칩을 만들지 않았어요.</p>
      )}
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">
        같은 기간 10이닝·3경기 이상 투수들의 K/7 · BB/7 · P/IP · Game Score · HR/7 실측 분포에서 뽑은 참고 칩입니다.
      </p>
    </SubCard>
  );
}

// ===========================================================================
// 투수 스플릿 카드들 — 전체 ERA 기준선 발산형 (낮을수록 오른쪽)
// ===========================================================================
function PitStadiumCard({ stadiums, baseline }: { stadiums?: PitSplits['stadiums']; baseline: number | null }) {
  const rows = STADIUMS.map((sk) => ({ key: sk, row: stadiums?.[sk] as PitStadiumStats | undefined }));
  const maxDiff = maxDiffOf(rows.map((r) => r.row?.ERA7), baseline);
  const hasAny = rows.some((r) => r.row);
  return (
    <SubCard icon={<MapPin className="w-3.5 h-3.5" />} title="태장 1~4구장" right={baselineNote('ERA', baseline, 2)}>
      <div className="space-y-3">
        {rows.map(({ key, row }) => (
          <DivergingRow
            key={key}
            label={key}
            value={row ? row.ERA7 : null}
            baseline={baseline}
            maxDiff={maxDiff}
            lowerBetter
            sample={row?.outs || 0}
            sampleUnit="아웃"
            valueText={row ? `ERA ${row.ERA7.toFixed(2)}` : '—'}
            subText={row ? `${row.SO}K · ${formatInnings(row.outs)}이닝 · ${row.G}G` : undefined}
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
    { key: 'morning', label: '아침', icon: <Sunrise className="w-3.5 h-3.5 text-gold-soft" />, row: timeSplits?.morning },
    { key: 'afternoon', label: '오후', icon: <Sun className="w-3.5 h-3.5 text-gold-soft" />, row: timeSplits?.afternoon }
  ];
  const maxDiff = maxDiffOf(rows.map((r) => r.row?.ERA7), baseline);
  return (
    <SubCard icon={<Sun className="w-3.5 h-3.5" />} title="아침 vs 오후" right={baselineNote('ERA', baseline, 2)}>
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
            sample={row?.outs || 0}
            sampleUnit="아웃"
            valueText={row ? `ERA ${row.ERA7.toFixed(2)}` : '—'}
            subText={row ? `${row.SO}K · ${formatInnings(row.outs)}이닝 · ${row.G}경기` : undefined}
          />
        ))}
      </div>
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">아침 10시 전 첫 경기 · 오후 10~17시 · 저녁(17시 이후) 경기는 제외.</p>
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
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-4">
      <div>
        <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
          <Footprints className="w-4 h-4 text-gold" />
          구장 · 시간대 · 이닝 · 투타 상성 스플릿
        </h2>
        <p className="mt-1 text-[11px] text-ink-3 leading-relaxed">
          {periodNote || '2011~2026 원주 리그 통산(정규리그) 기준'} · 막대는 전체 OPS 기준선 대비 차이(오른쪽 골드 = 기준보다 좋음) · 표본 적은 구간은 흐리게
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
  /** 전체 평균자책(7이닝) 기준선 */
  baselineEra?: number | null;
  /** 상대 타자 전체 OPS 기준선 (타자 상성 카드용, 없으면 기준선 없이 표시) */
  baselineOps?: number | null;
}) {
  const hasAnything =
    splits.vsBats || splits.stadiums || splits.timeSplits || splits.regularVsPo || splits.h2h || splits.pitcherBest || splits.pitcherStyle;
  if (!hasAnything) return null;
  const eraBaseline = baselineEra ?? null;
  return (
    <section className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-4">
      <div>
        <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
          <Award className="w-4 h-4 text-gold" />
          인생 등판 · 스타일 · 구장 · 투타 상성
        </h2>
        <p className="mt-1 text-[11px] text-ink-3 leading-relaxed">
          {periodNote || '2011~2026 원주 리그 통산(정규리그) 기준'} · 막대는 전체 기록 기준선 대비 차이(오른쪽 골드 = 기준보다 좋음) · 표본 적은 구간은 흐리게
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
