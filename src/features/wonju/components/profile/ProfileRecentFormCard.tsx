import { useEffect, useMemo, useState } from 'react';
import { Flame } from 'lucide-react';
import { loadRecentFormSeason } from '../../dataClient';
import { formatBasisDate } from '../../basis';
import {
  batterGameChip,
  pickRecentFormGroup,
  pitcherGameChip,
  recentFormDetailText,
  recentFormSummaryText,
  type RecentFormBatterRow,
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
  /** 데이터 기준일 (meta.json lastUpdated) — 카드 하단 `정규리그 기준 · 기준일 YYYY. MM. DD.` */
  basisDate?: string | null;
};

function resultTone(res: string): string {
  if (res === '승') return 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300';
  if (res === '패') return 'border-rose-400/40 bg-rose-500/15 text-rose-300';
  return 'border-line/80 bg-card-2/80 text-ink-2';
}

/**
 * 프로필 `최근 N경기 폼` 카드 (OP.GG 최근 전적 스타일 · 2026-12-26).
 *
 * · 데이터: `public/data/games/recent_form/{최신 시즌}.json` (scripts/build_recent_form.py)
 *   — 정규리그 · 몰수/기권 제외 · 최신 시즌 주 소속의 최근 최대 5경기
 * · 각 줄: 날짜 · 상대 · 팀 결과(승/패 + 점수) · 주요 결과 1줄 칩
 * · 필수 표기(하단 1줄): `정규리그 기준 · 기준일 YYYY. MM. DD.` (basis.ts formatBasisDate 재사용)
 * · 데이터가 없거나 로드 실패 시 아무것도 렌더하지 않는다.
 */
export function ProfileRecentFormCard({
  playerId,
  role,
  seasonRecord,
  fallbackSeason = '2026',
  basisDate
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
  const detailText =
    role === 'b'
      ? recentFormDetailText('b', games as RecentFormBatterRow[])
      : recentFormDetailText('p', games as RecentFormPitcherRow[]);
  const basisText = formatBasisDate(basisDate);
  const league = group.lg || seasonRecord?.league || '';
  const team = group.team || seasonRecord?.team || '';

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
          <p className="mt-1 text-xs sm:text-[13px] font-semibold text-slate-200 tabular-nums">
            {summaryText}
            {/* 모바일(<sm): `·` 없이 다음 줄로 내려 별도 표시 — 줄 앞에 `·` 가 매달리지 않는다 */}
            <span className="block sm:inline sm:ml-1.5 font-normal text-ink-3">
              <span aria-hidden="true" className="hidden sm:inline">· </span>
              {detailText}
            </span>
          </p>
        </div>
      </div>

      <ul className="divide-y divide-line/50">
        {games.map((row, idx) => {
          const [date, opp, ts, os, res] = row as unknown as [string, string, number | null, number | null, string];
          const chip = role === 'b' ? batterGameChip(row as RecentFormBatterRow) : pitcherGameChip(row as RecentFormPitcherRow);
          const scoreText = ts != null && os != null ? `${ts}-${os}` : '';
          return (
            <li
              key={`${date}-${opp}-${idx}`}
              data-testid="recent-form-row"
              className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-2 text-xs sm:text-sm"
            >
              <span className="w-11 shrink-0 font-mono font-semibold text-ink-2 tabular-nums">{date}</span>
              <span className="min-w-0 flex-1 truncate font-bold text-slate-100" title={opp}>
                {opp}
              </span>
              <span
                className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] font-bold tabular-nums whitespace-nowrap ${resultTone(res)}`}
              >
                {res ? `${res} ` : ''}
                {scoreText}
              </span>
              <span className="w-full pl-[52px] sm:w-auto sm:pl-0 font-mono text-[12px] font-semibold text-ink-2 tabular-nums whitespace-nowrap">
                {chip}
              </span>
            </li>
          );
        })}
      </ul>

      <p data-testid="recent-form-basis" className="text-[11px] leading-snug text-ink-3">
        정규리그 기준 · 기준일 {basisText ?? '—'}
      </p>
    </section>
  );
}

export default ProfileRecentFormCard;
