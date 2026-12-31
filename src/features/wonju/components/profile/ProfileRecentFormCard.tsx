import { useEffect, useMemo, useState } from 'react';
import { Flame } from 'lucide-react';
import { loadRecentFormSeason } from '../../dataClient';
import {
  pickRecentFormGroup,
  recentBatterGameCells,
  recentBatterSummaryCells,
  recentFormSummaryText,
  recentPitcherGameCells,
  recentPitcherSummaryCells,
  summarizeBatterGames,
  summarizePitcherGames,
  type RecentFormBatterRow,
  type RecentFormCell,
  type RecentFormPitcherRow,
  type RecentFormRole,
  type RecentFormSeasonFile
} from '../../recentForm';

export type ProfileRecentFormCardProps = {
  playerId: string;
  role: RecentFormRole;
  /** 선수의 최신 시즌 주 소속 레코드 (seasons[0]) — season/league/team 표시용 */
  seasonRecord?: { year?: string | number; league?: string; team?: string } | null;
  fallbackSeason?: string;
  /** 그 시즌 선수가 기록을 가진 리그 목록 — 범위 줄에 다른 리그(영서 등) 포함 여부를 적는다 */
  seasonLeagues?: string[];
};

function fmtIp(outs: number): string {
  return `${Math.floor(outs / 3)}.${outs % 3}`;
}

function resultTone(res: string): string {
  if (res === '승') return 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300';
  if (res === '패') return 'border-rose-400/40 bg-rose-500/15 text-rose-300';
  return 'border-line/80 bg-card-2/80 text-ink-2';
}

const fmtBb = (bb: number, so: number): string => (so > 0 ? (bb / so).toFixed(2) : String(bb));

/**
 * 프로필 `최근 N경기 폼` 카드 (OP.GG 최근 전적 스타일 · 2026-12-26 / 2026-12-31 시안 반영).
 *
 * · 데이터: `public/data/games/recent_form/{최신 시즌}.json` (scripts/build_recent_form.py)
 *   — 정규리그 · 몰수/기권 제외 · 최신 시즌 주 소속의 최근 최대 5경기
 * · 5경기 합산 지표 그리드 — 타석(pa) · 타수 · 안타 · 타점 · 도루 · 홈런 · 볼넷 · 삼진
 *   (원본 박스스코어 game_bat_{연도}.json 의 공식 pa 까지 그대로 싣는다 · 없는 값은 지어내지 않음)
 * · 각 줄: 날짜 · 상대 · 팀 결과(승/패 + 점수) · 경기별 지표 줄
 * · 데이터가 없거나 로드 실패 시 아무것도 렌더하지 않는다.
 */
export function ProfileRecentFormCard({
  playerId,
  role,
  seasonRecord,
  fallbackSeason = '2026',
  seasonLeagues
}: ProfileRecentFormCardProps) {
  const season = String(seasonRecord?.year || fallbackSeason || '');
  const [file, setFile] = useState<RecentFormSeasonFile | null>(null);
  const [loadedSeason, setLoadedSeason] = useState<string>('');

  useEffect(() => {
    if (!season || !/^\d{4}$/.test(season)) return;
    let alive = true;
    setFile(null);
    loadRecentFormSeason<RecentFormSeasonFile>(season).then((data) => {
      if (!alive) return;
      setFile(data);
      setLoadedSeason(season);
    });
    return () => {
      alive = false;
    };
  }, [season]);

  const group = useMemo(() => {
    if (!file || loadedSeason !== season) return null;
    return pickRecentFormGroup(file, playerId, role);
  }, [file, loadedSeason, season, playerId, role]);

  if (!group) return null;
  const games = group.g;
  const summaryText =
    role === 'b'
      ? recentFormSummaryText('b', games as RecentFormBatterRow[])
      : recentFormSummaryText('p', games as RecentFormPitcherRow[]);
  const league = group.lg || seasonRecord?.league || '';
  const team = group.team || seasonRecord?.team || '';
  const otherLeagues = (seasonLeagues || []).filter((l) => l && l !== league);
  const leagueScopeNote = otherLeagues.length > 0 ? `${otherLeagues.join('·')} 기록은 미포함` : '단일 리그 기준';

  // 5경기 합산 지표 그리드 + 보조 줄 — 실제 JSON 값만 사용
  const batterSummary = role === 'b' ? summarizeBatterGames(games as RecentFormBatterRow[]) : null;
  const pitcherSummary = role === 'p' ? summarizePitcherGames(games as RecentFormPitcherRow[]) : null;
  const summaryCells: RecentFormCell[] = batterSummary
    ? recentBatterSummaryCells(batterSummary)
    : recentPitcherSummaryCells(pitcherSummary!);
  const subText = batterSummary
    ? `득점 ${batterSummary.r} · 2루타 ${batterSummary.d2} · 3루타 ${batterSummary.d3} · 사구 ${batterSummary.hbp} · 볼삼비 ${fmtBb(batterSummary.bb, batterSummary.so)}`
    : `실점 ${pitcherSummary!.r} · 타자 ${pitcherSummary!.bf != null ? pitcherSummary!.bf : '—'} · 투구수 ${pitcherSummary!.np != null ? pitcherSummary!.np : '—'}`;

  // 경기별 막대 — 타자는 경기별 OPS, 투수는 소화 이닝(자책 병기). 오래된 경기부터 왼쪽 → 최근 경기 오른쪽.
  const barRows = [...games].reverse().map((row) => {
    if (role === 'b') {
      const s = summarizeBatterGames([row as RecentFormBatterRow]);
      return { value: s.ops, label: s.ops == null ? '—' : s.ops.toFixed(3), sub: '', sortVal: s.ops ?? 0, date: String(row[0] || '') };
    }
    const r = row as RecentFormPitcherRow;
    const outs = r[5];
    return { value: outs > 0 ? outs / 3 : null, label: outs > 0 ? `${fmtIp(outs)}이닝` : '—', sub: `자책 ${r[8]}`, sortVal: outs > 0 ? outs / 3 : 0, date: String(row[0] || '') };
  });
  const barMax = role === 'b' ? Math.max(1.5, ...barRows.map((b) => b.sortVal)) : Math.max(7, ...barRows.map((b) => b.sortVal));

  return (
    <section
      data-testid="profile-recent-form"
      className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-3"
      aria-label={`최근 ${games.length}경기 폼`}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-black text-white flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <Flame className="w-4 h-4 text-coral shrink-0" aria-hidden="true" />
            <span>최근 {games.length}경기 폼</span>
            <span className="text-[11px] font-bold text-brand-soft">
              {season} {league} · {team}
            </span>
          </h2>
          {/* 범위 한 줄 — 기간 · 리그(다른 리그 포함 여부) · 표본 */}
          <p className="mt-1 text-[11px] text-ink-3 leading-relaxed break-keep">
            {season} 정규리그 · {league} {team} 주 소속 최근 {games.length}경기 · {leagueScopeNote} · 막대 = 경기별{' '}
            {role === 'b' ? 'OPS' : '이닝'}
          </p>
        </div>
      </div>

      {/* 5경기 합산 — 핵심 요약 1줄 + 4열×2행 지표 그리드 + 보조 줄 */}
      <div className="space-y-2">
        <p data-testid="recent-form-summary" className="text-xs sm:text-[13px] font-semibold text-slate-200 tabular-nums">
          {summaryText}
        </p>
        <div
          data-testid="recent-form-grid"
          className="grid grid-cols-4 gap-px rounded-xl border border-line/70 bg-line/60 overflow-hidden tabular-nums"
        >
          {summaryCells.map((cell) => (
            <div
              key={cell.label}
              data-testid={`recent-form-cell-${cell.label}`}
              className="bg-card-2/60 min-w-0 px-1 py-2 text-center"
            >
              <p className="text-[11px] sm:text-xs font-semibold text-ink-3 leading-none whitespace-nowrap">{cell.label}</p>
              <p className="mt-1.5 text-[16px] sm:text-lg font-extrabold font-mono text-white leading-none whitespace-nowrap">
                {cell.value}
              </p>
            </div>
          ))}
        </div>
        <p data-testid="recent-form-subline" className="text-[11px] sm:text-xs text-ink-3 tabular-nums leading-relaxed break-keep">
          {subText}
        </p>
      </div>

      {/* 경기별 막대 — 값 라벨 병기, 최근 경기 강조 */}
      <div className="flex items-end gap-1.5 sm:gap-2.5 px-0.5" data-testid="recent-form-bars" aria-hidden="true">
        {barRows.map((b, idx) => {
          const isLatest = idx === barRows.length - 1;
          const pct = b.value == null ? 0 : Math.min(100, (b.sortVal / barMax) * 100);
          return (
            <div key={`bar-${idx}`} className="flex flex-1 flex-col items-center justify-end gap-0.5 min-w-0">
              <span className={`text-[10px] sm:text-[11px] font-mono font-bold tabular-nums whitespace-nowrap leading-none ${isLatest ? 'text-brand-soft' : 'text-ink-2'}`}>
                {b.label}
              </span>
              {b.sub && (
                <span className="text-[9px] font-mono text-ink-3 tabular-nums whitespace-nowrap leading-none">{b.sub}</span>
              )}
              <div className="mt-0.5 flex h-14 w-full max-w-[44px] items-end rounded-t-md bg-canvas/70 border border-line/50 overflow-hidden">
                <div
                  data-testid="recent-form-bar"
                  className={`w-full rounded-t-md transition-all duration-500 ${
                    isLatest ? 'bg-gradient-to-t from-brand to-cyan-400' : 'bg-gradient-to-t from-slate-600 to-slate-500'
                  }`}
                  style={{ height: `${Math.max(3, pct)}%` }}
                />
              </div>
              <span className="text-[10px] font-mono text-ink-3 tabular-nums whitespace-nowrap leading-none">{b.date}</span>
            </div>
          );
        })}
      </div>

      <ul className="divide-y divide-line/50">
        {games.map((row, idx) => {
          const [date, opp, ts, os, res] = row as unknown as [string, string, number | null, number | null, string];
          const scoreText = ts != null && os != null ? `${ts}-${os}` : '';
          const gameCells = role === 'b' ? recentBatterGameCells(row as RecentFormBatterRow) : recentPitcherGameCells(row as RecentFormPitcherRow);
          const presult = role === 'p' ? String((row as RecentFormPitcherRow)[15] || '') : '';
          return (
            <li key={`${date}-${opp}-${idx}`} data-testid="recent-form-row" className="py-2.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm">
                <span className="w-11 shrink-0 font-mono font-semibold text-ink-2 tabular-nums">{date}</span>
                <span className="min-w-0 flex-1 truncate font-bold text-slate-100" title={opp}>
                  {opp}
                </span>
                {presult && (
                  <span className="shrink-0 rounded-md border border-gold/40 bg-gold/15 px-1.5 py-0.5 text-[11px] font-bold text-gold-soft whitespace-nowrap">
                    {presult}
                  </span>
                )}
                <span
                  className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] font-bold tabular-nums whitespace-nowrap ${resultTone(res)}`}
                >
                  {res ? `${res} ` : ''}
                  {scoreText}
                </span>
              </div>
              <div
                data-testid="recent-form-row-stats"
                className="mt-1.5 pl-[52px] flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] sm:text-xs text-ink-3 tabular-nums"
              >
                {gameCells.map((cell) => (
                  <span key={cell.label} className="whitespace-nowrap">
                    {cell.label} <span className="font-mono font-bold text-slate-200">{cell.value}</span>
                  </span>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default ProfileRecentFormCard;
