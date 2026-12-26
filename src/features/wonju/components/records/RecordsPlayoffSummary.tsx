import { useRef, useState } from 'react';
import { Trophy } from 'lucide-react';
import { rowActivateProps } from '../Shared';
import { AccordionSection } from '../AccordionSection';
import { RecordPagination } from './recordColumns';

const PO_PAGE_SIZE = 8;

export type RecordsPlayoffSummaryProps = {
  playoffSummary: any;
  onOpenPlayer: (playerId: string, type?: 'BATTER' | 'PITCHER') => void;
};

type PlayoffLeagues = '북원' | '영서';

const PO_TABS: { key: PlayoffLeagues; label: string }[] = [
  { key: '북원', label: '북원 (2부)' },
  { key: '영서', label: '영서 (3부)' }
];

/** 리그 배지 색상 — 북원(하늘)·영서(초록)·북원·영서(보라)·토요(회색) */
function lgBadgeCls(lg: string): string {
  if (lg.includes('·') || (lg.includes('북원') && lg.includes('영서'))) {
    return 'border-violet-500/40 bg-violet-500/15 text-violet-200';
  }
  if (lg.includes('북원')) return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
  if (lg.includes('영서')) return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  if (lg.includes('토요')) return 'border-slate-500/40 bg-slate-500/15 text-slate-300';
  return 'border-line/60 bg-card-2 text-ink-2';
}

/** 우승·준우승 행의 리그 계열 (데이터에 없으면 라벨에서 판정) */
function championFamily(c: any): string {
  if (c?.league_family) return String(c.league_family);
  const norm = String(c?.league_norm || '');
  const label = String(c?.league_label || '');
  if (norm.includes('북원') || label.includes('북원')) return '북원';
  if (norm.includes('영서') || label.includes('영서') || norm.includes('클래식') || norm.includes('챌린저')) return '영서';
  if (norm.includes('토요') || label.includes('토요')) return '토요';
  return norm || '기타';
}

/** 우승·준우승 행의 리그 칩 (2014~2015 영서 클래식/챌린저부는 영서 계열로 구분 표기) */
function championChip(c: any): string {
  const fam = championFamily(c);
  const label = String(c?.league_label || '');
  if (label.includes('챌린저') || label.includes('첼린저')) return `${fam} 챌린저`;
  if (label.includes('클래식')) return `${fam} 클래식`;
  return fam;
}

/** 행의 기록이 실제로 나온 리그(복수면 '북원·영서'). 데이터가 없으면 출전 리그로 폴백 */
function statLeagues(row: any, statKey: string): string[] {
  const split = Array.isArray(row?.lgSplit) ? row.lgSplit : [];
  const withStat = split.filter((s: any) => Number(s?.[statKey] || 0) > 0).map((s: any) => String(s.lg));
  if (withStat.length > 0) return withStat;
  return Array.isArray(row?.lg) ? row.lg.map(String) : [];
}

/** 가을야구(포스트시즌): 북원/영서 탭 · 역대 우승·준우승(최신순·페이지네이션) · 통산 홈런/탈삼진 순위 — 기본 접힘 요약 스트립 */
export function RecordsPlayoffSummary({ playoffSummary, onOpenPlayer }: RecordsPlayoffSummaryProps) {
  const [poLeague, setPoLeague] = useState<PlayoffLeagues>('북원');
  const [poPage, setPoPage] = useState(1);
  const [poOpen, setPoOpen] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  if (!playoffSummary) return null;

  const byLeague = playoffSummary.byLeague || {};
  const leagueData = byLeague[poLeague];
  const battingTopHr = leagueData?.battingTopHr || [];
  const pitchingTopSo = leagueData?.pitchingTopSo || [];
  const allChampions = (playoffSummary.champions || []) as any[];
  // 최신순 (2026 → 2025 → … → 2011). 같은 해 복수 리그(클래식·첼린저)는 라벨순 유지.
  const champions = allChampions
    .filter((c) => championFamily(c) === poLeague)
    .slice()
    .sort(
      (a, b) =>
        Number(b.season) - Number(a.season) ||
        String(a.league_label || '').localeCompare(String(b.league_label || ''), 'ko')
    );
  const totalChampPages = Math.max(1, Math.ceil(champions.length / PO_PAGE_SIZE));
  const safePoPage = Math.min(Math.max(1, poPage), totalChampPages);
  const poStart = (safePoPage - 1) * PO_PAGE_SIZE;
  const pageChampions = champions.slice(poStart, poStart + PO_PAGE_SIZE);
  const games = leagueData?.games;

  // 접힌 요약: "2026 우승 원주크레인스 · 가을야구 결승 16회" (값은 데이터에서 동적)
  const latestChampion = champions[0];
  const playoffSummaryLine = latestChampion
    ? `${latestChampion.season} 우승 ${latestChampion.champion} · 가을야구 결승 ${champions.length}회`
    : `${poLeague} 가을야구 결승 ${champions.length}회`;

  const changePoLeague = (next: PlayoffLeagues) => {
    setPoLeague(next);
    setPoPage(1);
  };

  const changePoPage = (next: number) => {
    const clamped = Math.min(Math.max(1, next), totalChampPages);
    if (clamped === safePoPage) return;
    setPoPage(clamped);
    requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  return (
    <AccordionSection
      title="포스트시즌(가을야구)"
      icon={<Trophy className="w-4 h-4 text-amber-300" />}
      summary={playoffSummaryLine}
      open={poOpen}
      onOpenChange={setPoOpen}
      ariaLabel="포스트시즌(가을야구)"
      testId="playoff-summary"
      sectionRef={sectionRef}
      className="scroll-mt-3 sm:scroll-mt-[64px]"
      bodyClassName="px-3.5 sm:px-5 pt-3.5 pb-4 sm:pb-5 space-y-3"
    >
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center rounded-xl bg-card-2 p-1 border border-line/60"
              role="tablist"
              aria-label="포스트시즌 리그 구분"
            >
              {PO_TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={poLeague === t.key}
                  onClick={() => changePoLeague(t.key)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-bold transition-colors ${
                    poLeague === t.key ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-3 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <span className="text-[11px] text-ink-3">
            2011~2026 · {games ?? 0}경기 · 결승 {champions.length}회 · 정규리그 공식 기록과 분리
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div>
            <p className="text-xs font-bold text-amber-300 mb-1.5">
              역대 우승 · 준우승
              <span className="ml-1.5 text-[11px] font-normal text-ink-3">
                {`${poLeague} ${leagueData?.games ?? 0}경기 · 결승 ${champions.length}회`}
              </span>
            </p>
            <div className="rounded-lg border border-line/60 divide-y divide-line/40">
              {champions.length === 0 && (
                <p className="px-2.5 py-6 text-center text-[11.5px] text-ink-3">우승·준우승 기록이 없습니다.</p>
              )}
              {pageChampions.map((c: any, i: number) => {
                const fam = championFamily(c);
                return (
                  <div key={`${c.season}-${c.league_label || i}`} className="px-2.5 py-1.5 text-[11.5px] space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-ink-3 font-mono tabular-nums shrink-0">{c.season}</span>
                      <span className={`shrink-0 px-1.5 rounded border text-[10px] font-bold leading-5 ${lgBadgeCls(fam)}`}>
                        {championChip(c)}
                      </span>
                      <span className="ml-auto text-brand-soft font-mono tabular-nums shrink-0">{c.final_score}</span>
                    </div>
                    {c.final_confidence === 'needs_check' ? (
                      <div className="text-amber-200 font-bold">미확정(보류) · {c.final_score}</div>
                    ) : (
                      <div className="text-white font-bold leading-snug break-words">
                        🏆 {c.champion} <span className="text-ink-3 font-normal">vs</span> {c.runner_up}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {champions.length > 0 && (
              <RecordPagination
                page={safePoPage}
                totalPages={totalChampPages}
                total={champions.length}
                pageSize={PO_PAGE_SIZE}
                onChange={changePoPage}
                subLabel={`최신순 ${poStart + 1}–${Math.min(poStart + PO_PAGE_SIZE, champions.length)} · 총 ${champions.length}회`}
              />
            )}
          </div>

          <div className="space-y-3">
            <div>
              <p className="text-xs font-bold text-amber-300 mb-1.5">
                가을야구 통산 홈런 TOP 5
                <span className="ml-1.5 text-[11px] font-normal text-ink-3">
                  {`${poLeague} 리그 경기만 · 배지 = 기록이 나온 리그`}
                </span>
              </p>
              <div className="rounded-lg border border-line/60 divide-y divide-line/40">
                {battingTopHr.slice(0, 5).map((r: any, i: number) => {
                  const lgs = statLeagues(r, 'hr');
                  const badge = lgs.join('·') || '—';
                  const split = Array.isArray(r.lgSplit) ? r.lgSplit : [];
                  return (
                    <button
                      key={r.id}
                      type="button"
                      {...rowActivateProps(() => onOpenPlayer(r.id, 'BATTER'), `${r.n} 선수 프로필 열기`)}
                      className="w-full px-2.5 py-1.5 text-[11.5px] hover:bg-white/[0.04] text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-amber-300 font-mono font-bold w-4 text-left shrink-0">{i + 1}</span>
                        <span className="text-white font-bold truncate min-w-0 flex-1">{r.n}</span>
                        <span className={`shrink-0 px-1.5 rounded border text-[10px] font-bold leading-5 ${lgBadgeCls(badge)}`}>
                          {badge}
                        </span>
                        <span className="text-amber-300 font-mono font-black tabular-nums shrink-0">{r.hr}홈런</span>
                      </div>
                      <div className="pl-[22px] mt-0.5 text-[10px] text-ink-3 font-mono tabular-nums leading-relaxed">
                        {r.g}G · {r.h}안타 · {r.rbi}타점 · OPS {Number(r.ops).toFixed(3)}
                        {lgs.length > 1
                          ? ` · 홈런 ${split
                              .filter((s: any) => Number(s.hr || 0) > 0 || lgs.includes(s.lg))
                              .map((s: any) => `${s.lg} ${s.hr}`)
                              .join(' / ')}`
                          : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="text-xs font-bold text-emerald-300 mb-1.5">
                가을야구 통산 탈삼진 TOP 3
                <span className="ml-1.5 text-[11px] font-normal text-ink-3">
                  {`${poLeague} 리그 경기만 · 배지 = 기록이 나온 리그`}
                </span>
              </p>
              <div className="rounded-lg border border-line/60 divide-y divide-line/40">
                {pitchingTopSo.slice(0, 3).map((r: any, i: number) => {
                  const lgs = statLeagues(r, 'so');
                  const badge = lgs.join('·') || '—';
                  const split = Array.isArray(r.lgSplit) ? r.lgSplit : [];
                  return (
                    <button
                      key={r.id}
                      type="button"
                      {...rowActivateProps(() => onOpenPlayer(r.id, 'PITCHER'), `${r.n} 선수 프로필 열기`)}
                      className="w-full px-2.5 py-1.5 text-[11.5px] hover:bg-white/[0.04] text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-emerald-300 font-mono font-bold w-4 text-left shrink-0">{i + 1}</span>
                        <span className="text-white font-bold truncate min-w-0 flex-1">{r.n}</span>
                        <span className={`shrink-0 px-1.5 rounded border text-[10px] font-bold leading-5 ${lgBadgeCls(badge)}`}>
                          {badge}
                        </span>
                        <span className="text-emerald-300 font-mono font-black tabular-nums shrink-0">{r.so}K</span>
                      </div>
                      <div className="pl-[22px] mt-0.5 text-[10px] text-ink-3 font-mono tabular-nums leading-relaxed">
                        {r.g}G · {r.ip}이닝 · ERA {r.era7 == null ? '—' : Number(r.era7).toFixed(2)}
                        {lgs.length > 1
                          ? ` · 탈삼진 ${split
                              .filter((s: any) => Number(s.so || 0) > 0 || lgs.includes(s.lg))
                              .map((s: any) => `${s.lg} ${s.so}`)
                              .join(' / ')}`
                          : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="text-[11px] text-ink-3 leading-relaxed">
              정규리그 별도 집계 · 2021 영서 결승(5:5) 미확정
            </p>
          </div>
        </div>
    </AccordionSection>
  );
}
