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

function barWidth(value: number, max: number) {
  if (!Number.isFinite(value) || max <= 0) return 0;
  return Math.max(6, Math.min(100, (value / max) * 100));
}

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
          <span className="shrink-0 text-brand-soft mt-0.5">{icon}</span>
          <span className="min-w-0 break-keep">{title}</span>
        </h3>
        {right && <span className="text-[11px] font-semibold text-ink-3 leading-snug break-keep">{right}</span>}
      </div>
      {children}
    </div>
  );
}

// ===========================================================================
// 타자: 태장 1~4구장 미니 막대
// ===========================================================================
function BatStadiumCard({ stadiums }: { stadiums?: BatSplits['stadiums'] }) {
  const rows = STADIUMS.map((sk) => ({ key: sk, row: stadiums?.[sk] as BatStadiumStats | undefined }));
  const maxOps = Math.max(1.5, ...rows.map((r) => r.row?.OPS || 0));
  return (
    <SubCard icon={<MapPin className="w-3.5 h-3.5" />} title="태장 1~4구장" right="막대 = OPS · 2011~2026">
      <div className="grid grid-cols-4 gap-2">
        {rows.map(({ key, row }) => (
          <div
            key={key}
            className="flex flex-col items-center gap-1 min-w-0"
            title={
              row
                ? `${key} · ${row.G}경기 ${row.PA}타석 · 타율 ${formatRate(row.AVG)} · 출루 ${formatRate(row.OBP)} · 장타 ${formatRate(row.SLG)} · OPS ${row.OPS.toFixed(3)}`
                : `${key} · 출장 기록 없음`
            }
          >
            <span className={`text-[11px] font-mono font-black tabular-nums ${row ? 'text-amber-300' : 'text-ink-3'}`}>
              {row ? row.OPS.toFixed(3) : '—'}
            </span>
            <div className="w-full h-20 bg-card-2/80 rounded-lg overflow-hidden flex items-end border border-line/60">
              {row ? (
                <div
                  className="w-full rounded-t-md bg-gradient-to-t from-brand to-amber-300 transition-all duration-500"
                  style={{ height: `${barWidth(row.OPS, maxOps)}%` }}
                />
              ) : (
                <div className="w-full h-full bg-[repeating-linear-gradient(135deg,rgba(148,148,168,0.12)_0_4px,transparent_4px_8px)]" />
              )}
            </div>
            <span className="text-[11px] font-bold text-slate-200 whitespace-nowrap">{key}</span>
            <span className="text-[11px] font-mono text-ink-3 tabular-nums whitespace-nowrap">
              {row ? `${row.PA}타석` : '출장 없음'}
            </span>
            <span className="text-[11px] font-mono text-ink-3 tabular-nums whitespace-nowrap">
              {row ? `AVG ${formatRate(row.AVG)}` : '\u00A0'}
            </span>
          </div>
        ))}
      </div>
    </SubCard>
  );
}

// ===========================================================================
// 타자: 아침 vs 오후 2줄 비교
// ===========================================================================
function BatTimeCard({ timeSplits }: { timeSplits?: BatSplits['timeSplits'] }) {
  const rows: { key: 'morning' | 'afternoon'; label: string; icon: React.ReactNode; row?: BatTimeStats }[] = [
    { key: 'morning', label: '아침', icon: <Sunrise className="w-3.5 h-3.5 text-amber-300" />, row: timeSplits?.morning },
    { key: 'afternoon', label: '오후', icon: <Sun className="w-3.5 h-3.5 text-orange-300" />, row: timeSplits?.afternoon }
  ];
  const maxOps = Math.max(1.5, ...rows.map((r) => r.row?.OPS || 0));
  const best = rows.reduce((acc, r) => ((r.row?.OPS || 0) > (acc?.row?.OPS || 0) ? r : acc), null as (typeof rows)[number] | null);
  return (
    <SubCard
      icon={<Sun className="w-3.5 h-3.5" />}
      title="아침 vs 오후"
      right="아침 10시 전 첫 경기 · 오후 10~17시"
    >
      <div className="space-y-3">
        {rows.map(({ key, label, icon, row }) => {
          const isBest = !!row && best?.key === key && (rows[0].row?.OPS || 0) !== (rows[1].row?.OPS || 0);
          return (
            <div key={key} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-extrabold text-slate-100 whitespace-nowrap">
                  {icon}
                  {label}
                  {isBest && (
                    <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[11px] font-bold text-emerald-300">
                      강점
                    </span>
                  )}
                </span>
                <span className="font-mono text-ink-2 tabular-nums whitespace-nowrap">
                  {row ? `${row.G}경기 · ${row.PA}타석` : '기록 없음'}
                </span>
              </div>
              <div className="h-2.5 w-full bg-card-2 rounded-full overflow-hidden border border-line/60">
                {row && (
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      isBest ? 'bg-gradient-to-r from-amber-400 to-orange-400' : 'bg-gradient-to-r from-brand to-cyan-400'
                    }`}
                    style={{ width: `${barWidth(row.OPS, maxOps)}%` }}
                  />
                )}
              </div>
              <div className="flex items-center justify-end gap-1 font-mono text-xs font-black tabular-nums whitespace-nowrap">
                {row ? (
                  <>
                    <span className={isBest ? 'text-amber-300' : 'text-slate-200'}>OPS {row.OPS.toFixed(3)}</span>
                    <span className="text-ink-3 font-semibold"> · AVG {formatRate(row.AVG)}</span>
                  </>
                ) : (
                  <span className="text-ink-3">—</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">수치 = OPS · AVG(타율). 저녁(17시 이후) 경기는 제외.</p>
    </SubCard>
  );
}

// ===========================================================================
// 타자: 이닝 3구간 미니 막대
// ===========================================================================
function BatInningCard({ inningSplits }: { inningSplits?: BatSplits['inningSplits'] }) {
  const rows = INNING_META.map((m) => ({ ...m, row: inningSplits?.[m.key] }));
  const maxOps = Math.max(1.5, ...rows.map((r) => r.row?.OPS || 0));
  const bestKey = rows.reduce(
    (acc, r) => ((r.row?.OPS || 0) > (acc.val || 0) ? { key: r.key, val: r.row?.OPS || 0 } : acc),
    { key: '', val: 0 }
  ).key;
  return (
    <SubCard icon={<Timer className="w-3.5 h-3.5" />} title="이닝 3구간" right="막대 = OPS · 수치 = 출루율(OBP)/OPS">
      <div className="grid grid-cols-3 gap-2">
        {rows.map(({ key, label, sub, row }) => {
          const isBest = row && key === bestKey;
          return (
            <div
              key={key}
              className="flex flex-col items-center gap-1 min-w-0"
              title={
                row
                  ? `${label}(${sub}) · ${row.PA}타석 ${row.AB}타수 ${row.H}안타 · 볼넷 ${row.BB} · 사구 ${row.HBP} · 삼진 ${row.SO} · AVG ${formatRate(row.AVG)} · OBP ${formatRate(row.OBP)} · OPS ${row.OPS.toFixed(3)}`
                  : `${label}(${sub}) · 표본 없음`
              }
            >
              <span className={`text-[11px] font-mono font-black tabular-nums ${isBest ? 'text-amber-300' : row ? 'text-slate-200' : 'text-ink-3'}`}>
                {row ? row.OPS.toFixed(3) : '—'}
              </span>
              <div className="w-full h-20 bg-card-2/80 rounded-lg overflow-hidden flex items-end border border-line/60">
                {row && (
                  <div
                    className={`w-full rounded-t-md transition-all duration-500 ${
                      isBest ? 'bg-gradient-to-t from-amber-500 to-yellow-300' : 'bg-gradient-to-t from-brand to-cyan-400'
                    }`}
                    style={{ height: `${barWidth(row.OPS, maxOps)}%` }}
                  />
                )}
              </div>
              <span className="text-[11px] font-bold text-slate-200 whitespace-nowrap">
                {label} <span className="text-ink-3 font-semibold">{sub}</span>
              </span>
              <span className="text-[11px] font-mono text-ink-2 tabular-nums whitespace-nowrap">
                {row ? `출루 ${formatRate(row.OBP)}` : '표본 없음'}
              </span>
              <span className="text-[11px] font-mono text-ink-3 tabular-nums whitespace-nowrap">
                {row ? `${row.PA}타석` : '\u00A0'}
              </span>
            </div>
          );
        })}
      </div>
      <p className="mt-2.5 text-[11px] text-ink-3 leading-relaxed">
        기준 라벨: <span className="text-slate-200 font-semibold">출루율(OBP) / OPS</span> · 타석별 이닝 번호(1~12회)를 초반(1~2)·중반(3~4)·후반(5회+)으로 묶음.
      </p>
    </SubCard>
  );
}

// ===========================================================================
// 정규 vs 가을야구(PO) — 타자/투수 공용
// ===========================================================================
function RegularVsPoCard({
  regularVsPo,
  type
}: {
  regularVsPo?: { regular: BatStadiumStats | PitStadiumStats; po: BatStadiumStats | PitStadiumStats };
  type: 'BATTER' | 'PITCHER';
}) {
  if (!regularVsPo) return null;
  const isBatter = type === 'BATTER';
  const rows = [
    { key: 'regular', label: '정규리그', row: regularVsPo.regular as any, tone: 'from-brand to-cyan-400' },
    { key: 'po', label: '가을야구(PO)', row: regularVsPo.po as any, tone: 'from-amber-400 to-rose-400' }
  ];
  const metric = (row: any) => (isBatter ? row.OPS : row.ERA7);
  const maxMetric = isBatter ? Math.max(1.5, ...rows.map((r) => metric(r.row) || 0)) : Math.max(8, ...rows.map((r) => metric(r.row) || 0));

  return (
    <SubCard
      icon={<Trophy className="w-3.5 h-3.5 text-amber-300" />}
      title="정규리그 vs 가을야구(PO)"
      right={isBatter ? '막대 = OPS' : '막대 = ERA7 (낮을수록 우수)'}
    >
      <div className="space-y-3">
        {rows.map(({ key, label, row, tone }) => {
          const pct = isBatter ? barWidth(row.OPS, maxMetric) : Math.max(6, Math.min(100, 100 - barWidth(row.ERA7, maxMetric) + 6));
          return (
            <div key={key} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={`font-extrabold whitespace-nowrap ${key === 'po' ? 'text-amber-200' : 'text-brand-soft'}`}>{label}</span>
                <span className="font-mono text-ink-2 tabular-nums whitespace-nowrap">
                  {row.G}경기 · {isBatter ? `${row.PA}타석` : `${formatInnings(row.outs)}이닝`}
                </span>
              </div>
              <div className="h-2.5 w-full bg-card-2 rounded-full overflow-hidden border border-line/60">
                <div className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${tone}`} style={{ width: `${pct}%` }} />
              </div>
              <div className="flex items-center justify-end gap-1 font-mono text-xs font-black text-slate-100 tabular-nums whitespace-nowrap">
                {isBatter ? (
                  <>
                    <span>OPS {row.OPS.toFixed(3)}</span>
                    <span className="text-ink-3 font-semibold"> · AVG {formatRate(row.AVG)}</span>
                  </>
                ) : (
                  <>
                    <span>ERA {row.ERA7.toFixed(2)}</span>
                    <span className="text-ink-3 font-semibold"> · {row.SO}K</span>
                  </>
                )}
              </div>
            </div>
          );
        })}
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
  kind
}: {
  vs?: { R?: VsStats; L?: VsStats };
  kind: 'throws' | 'bats';
}) {
  const isBatter = kind === 'throws';
  const labels: Record<'R' | 'L', string> = isBatter ? { R: 'vs 우투', L: 'vs 좌투' } : { R: 'vs 우타', L: 'vs 좌타' };
  const rows = (['R', 'L'] as const).map((h) => ({ hand: h, label: labels[h], row: vs?.[h] }));
  const maxOps = Math.max(1.5, ...rows.map((r) => r.row?.OPS || 0));
  // 타자(vs 투수)는 OPS가 높을수록 강점, 투수(vs 타자)는 상대 피성적이므로 OPS가 낮을수록 강점.
  // (2026-12-27: 투수 카드에서도 OPS가 높은 쪽에 '강점'이 붙던 반대 판정 수정 — 김한글 vs 좌타 OPS .891 > vs 우타 .700)
  const scoredRows = rows.filter((r) => r.row && r.row.PA > 0);
  const bestHand = (() => {
    if (scoredRows.length === 0) return '';
    const first = scoredRows[0];
    let best = first;
    for (const r of scoredRows.slice(1)) {
      const a = r.row as VsStats;
      const b = best.row as VsStats;
      if (isBatter ? a.OPS > b.OPS : a.OPS < b.OPS) best = r;
    }
    // 두 손의 OPS가 같으면 한쪽에 '강점' 라벨을 붙이지 않는다
    if (scoredRows.length > 1 && new Set(scoredRows.map((r) => (r.row as VsStats).OPS)).size === 1) return '';
    return best.hand;
  })();
  const hasAny = rows.some((r) => r.row && r.row.PA > 0);
  return (
    <SubCard
      icon={<Swords className="w-3.5 h-3.5" />}
      title={isBatter ? '투타 상성 (vs 우투 / vs 좌투)' : '타자 상성 (vs 우타 / vs 좌타)'}
      right={isBatter ? '막대 = OPS' : '상대 타자 성적 · 낮을수록 우수'}
    >
      {hasAny ? (
        <div className="space-y-3">
          {rows.map(({ hand, label, row }) => {
            const isBest = !!row && row.PA > 0 && hand === bestHand;
            return (
              <div key={hand} className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                  <span className="flex items-center gap-1.5 font-extrabold text-slate-100 whitespace-nowrap">
                    <HandChip hand={hand} />
                    {label}
                    {isBest && (
                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[11px] font-bold text-emerald-300">
                        강점
                      </span>
                    )}
                  </span>
                  <span className="font-mono text-ink-2 tabular-nums whitespace-nowrap">
                    {row && row.PA > 0 ? `${row.PA}타석 · AVG ${formatRate(row.AVG)}` : '표본 없음'}
                  </span>
                </div>
                <div className="h-2.5 w-full bg-card-2 rounded-full overflow-hidden border border-line/60">
                  {row && row.PA > 0 && (
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        isBest ? 'bg-gradient-to-r from-emerald-400 to-cyan-400' : 'bg-gradient-to-r from-slate-500 to-slate-400'
                      }`}
                      style={{ width: `${barWidth(row.OPS, maxOps)}%` }}
                    />
                  )}
                </div>
                <div className={`flex items-center justify-end gap-1 font-mono text-xs font-black tabular-nums whitespace-nowrap ${isBest ? 'text-emerald-300' : row && row.PA > 0 ? 'text-slate-200' : 'text-ink-3'}`}>
                  {row && row.PA > 0 ? (
                    <>
                      <span>OPS {row.OPS.toFixed(3)}</span>
                      <span className="text-ink-3 font-semibold"> · SLG {formatRate(row.SLG)}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </div>
              </div>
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
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <h3 className="text-xs sm:text-sm font-extrabold text-amber-100 flex items-center gap-1.5">
          <span aria-hidden="true">⭐</span> 인생 등판
        </h3>
        <span className="px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/45 text-[11px] font-mono font-black text-amber-200 tabular-nums whitespace-nowrap">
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
        같은 기간 10이닝·3경기 이상 투수들의 K/7 · BB/7 · P/IP · Game Score · HR/7 실측 분포에서 뽑은 참고 칩입니다.
      </p>
    </SubCard>
  );
}

// ===========================================================================
// 투수: 태장 1~4구장 (ERA7 · SO)
// ===========================================================================
function PitStadiumCard({ stadiums }: { stadiums?: PitSplits['stadiums'] }) {
  const rows = STADIUMS.map((sk) => ({ key: sk, row: stadiums?.[sk] as PitStadiumStats | undefined }));
  const maxEra = Math.max(8, ...rows.map((r) => r.row?.ERA7 || 0));
  const hasAny = rows.some((r) => r.row);
  return (
    <SubCard icon={<MapPin className="w-3.5 h-3.5" />} title="태장 1~4구장" right="7이닝 ERA · 막대 길수록 우수">
      <div className="grid grid-cols-4 gap-2">
        {rows.map(({ key, row }) => (
          <div
            key={key}
            className="flex flex-col items-center gap-1 min-w-0"
            title={row ? `${key} · ${row.G}경기 ${formatInnings(row.outs)}이닝 · 자책 ${row.ER} · ERA7 ${row.ERA7.toFixed(2)} · 삼진 ${row.SO}` : `${key} · 등판 기록 없음`}
          >
            <span className={`text-[11px] font-mono font-black tabular-nums ${row ? 'text-brand-soft' : 'text-ink-3'}`}>
              {row ? row.ERA7.toFixed(2) : '—'}
            </span>
            <div className="w-full h-20 bg-card-2/80 rounded-lg overflow-hidden flex items-end border border-line/60">
              {row ? (
                <div
                  className="w-full rounded-t-md bg-gradient-to-t from-brand to-emerald-300 transition-all duration-500"
                  style={{ height: `${Math.max(8, Math.min(100, 100 - (row.ERA7 / maxEra) * 100))}%` }}
                />
              ) : (
                <div className="w-full h-full bg-[repeating-linear-gradient(135deg,rgba(148,148,168,0.12)_0_4px,transparent_4px_8px)]" />
              )}
            </div>
            <span className="text-[11px] font-bold text-slate-200 whitespace-nowrap">{key}</span>
            <span className="text-[11px] font-mono text-ink-3 tabular-nums whitespace-nowrap">{row ? `${formatInnings(row.outs)}이닝` : '등판 없음'}</span>
            <span className="text-[11px] font-mono text-ink-3 tabular-nums whitespace-nowrap">{row ? `${row.SO}K · ${row.G}G` : '\u00A0'}</span>
          </div>
        ))}
      </div>
      {!hasAny && <p className="mt-2 text-[11px] text-ink-3">태장 1~4구장 등판 표본이 아직 없어요.</p>}
    </SubCard>
  );
}

// ===========================================================================
// 투수: 아침 vs 오후 (ERA7 · SO)
// ===========================================================================
function PitTimeCard({ timeSplits }: { timeSplits?: PitSplits['timeSplits'] }) {
  const rows: { key: 'morning' | 'afternoon'; label: string; icon: React.ReactNode; row?: PitTimeStats }[] = [
    { key: 'morning', label: '아침', icon: <Sunrise className="w-3.5 h-3.5 text-amber-300" />, row: timeSplits?.morning },
    { key: 'afternoon', label: '오후', icon: <Sun className="w-3.5 h-3.5 text-orange-300" />, row: timeSplits?.afternoon }
  ];
  const maxEra = Math.max(8, ...rows.map((r) => r.row?.ERA7 || 0));
  return (
    <SubCard icon={<Sun className="w-3.5 h-3.5" />} title="아침 vs 오후" right="7이닝 ERA · 막대 길수록 우수">
      <div className="space-y-3">
        {rows.map(({ key, label, icon, row }) => (
          <div key={key} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-extrabold text-slate-100 whitespace-nowrap">
                {icon}
                {label}
              </span>
              <span className="font-mono text-ink-2 tabular-nums whitespace-nowrap">
                {row ? `${row.G}경기 · ${formatInnings(row.outs)}이닝` : '기록 없음'}
              </span>
            </div>
            <div className="h-2.5 w-full bg-card-2 rounded-full overflow-hidden border border-line/60">
              {row && (
                <div
                  className="h-full rounded-full bg-gradient-to-r from-brand to-emerald-400 transition-all duration-500"
                  style={{ width: `${Math.max(6, Math.min(100, 100 - (row.ERA7 / maxEra) * 100))}%` }}
                />
              )}
            </div>
            <div className="flex items-center justify-end gap-1 font-mono text-xs font-black text-slate-100 tabular-nums whitespace-nowrap">
              {row ? (
                <>
                  <span>ERA {row.ERA7.toFixed(2)}</span>
                  <span className="text-ink-3 font-semibold"> · {row.SO}K</span>
                </>
              ) : (
                <span className="text-ink-3">—</span>
              )}
            </div>
          </div>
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
  onOpenPlayer
}: {
  splits: BatSplits;
  periodNote?: string;
  onOpenPlayer?: OpenPlayer;
}) {
  const hasAnything =
    splits.vsThrows || splits.stadiums || splits.timeSplits || splits.inningSplits || splits.regularVsPo || splits.h2h;
  if (!hasAnything) return null;
  return (
    <section className="bg-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
          <Footprints className="w-4 h-4 text-brand" />
          구장 · 시간대 · 이닝 · 투타 상성 스플릿
        </h2>
        <span className="text-[11px] font-semibold text-ink-3">{periodNote || '2011~2026 원주 리그 통산(정규리그) 기준'}</span>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
        <BatStadiumCard stadiums={splits.stadiums} />
        <BatTimeCard timeSplits={splits.timeSplits} />
        <BatInningCard inningSplits={splits.inningSplits} />
        <RegularVsPoCard regularVsPo={splits.regularVsPo} type="BATTER" />
      </div>
      <VsHandednessCard vs={splits.vsThrows} kind="throws" />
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
  onOpenPlayer
}: {
  splits: PitSplits;
  periodNote?: string;
  onOpenPlayer?: OpenPlayer;
}) {
  const hasAnything =
    splits.vsBats || splits.stadiums || splits.timeSplits || splits.regularVsPo || splits.h2h || splits.pitcherBest || splits.pitcherStyle;
  if (!hasAnything) return null;
  return (
    <section className="bg-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
          <Award className="w-4 h-4 text-amber-400" />
          인생 등판 · 스타일 · 구장 · 투타 상성
        </h2>
        <span className="text-[11px] font-semibold text-ink-3">{periodNote || '2011~2026 원주 리그 통산(정규리그) 기준'}</span>
      </div>
      {(splits.pitcherBest || splits.pitcherStyle) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
          <PitcherBestCard best={splits.pitcherBest} />
          <PitcherStyleCard style={splits.pitcherStyle} />
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
        <PitStadiumCard stadiums={splits.stadiums} />
        <PitTimeCard timeSplits={splits.timeSplits} />
        <RegularVsPoCard regularVsPo={splits.regularVsPo} type="PITCHER" />
      </div>
      <VsHandednessCard vs={splits.vsBats} kind="bats" />
      <H2hCard h2h={splits.h2h} opponentType="BATTER" onOpenPlayer={onOpenPlayer} />
    </section>
  );
}
