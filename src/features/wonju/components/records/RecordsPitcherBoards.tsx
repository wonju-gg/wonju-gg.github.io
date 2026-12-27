import { formatInnings } from '../../domain';
import { CAREER_PITCHER_MIN_OUTS, getPitcherYearBoards, type PitcherRecordCategory, type PitcherRecordEntry, type RankedPitcherEntry, type RecordFamily } from '../../records';
import { Pill } from '../Chrome';
import { buildPitcherColumns, cleanCategoryLabel, PaginatedRecordTable, RecordSortBasis } from './recordColumns';
import { FAMILY_META, RECORDS_PAGE_SIZE, type Mode } from './recordsMeta';

import { TableSkeleton } from '../Skeleton';
export type RecordsPitcherBoardsProps = {
  mode: Mode;
  year: string;
  yearLoaded: boolean;
  family: RecordFamily;
  autoSwitchedNote?: string | null;
  pitcherSeasonEntries: PitcherRecordEntry[];
  pitcherCategory: PitcherRecordCategory;
  pitcherLeaderRows: RankedPitcherEntry[];
  pitcherCareerRows: RankedPitcherEntry[];
  onOpenPlayer: (playerId: string, type?: 'BATTER' | 'PITCHER') => void;
};

/** 투수 순위 보드: 연도별(선택한 리그 1개) / 역대 1위 / 통산 순위 — 10명 단위 페이지네이션 */
export function RecordsPitcherBoards({
  mode,
  year,
  yearLoaded,
  family,
  autoSwitchedNote,
  pitcherSeasonEntries,
  pitcherCategory,
  pitcherLeaderRows,
  pitcherCareerRows,
  onOpenPlayer
}: RecordsPitcherBoardsProps) {
  const meta = FAMILY_META[family];
  // 표 상단 1줄 — 평균자책·WHIP은 낮을수록 상위(↑ 낮은 순), 나머지는 높을수록 상위
  const sortBasisEligibility = pitcherCategory.isRate
    ? mode === 'career'
      ? `원주 리그 통산 ${formatInnings(CAREER_PITCHER_MIN_OUTS)}이닝 이상`
      : '협회 규정이닝(팀 정식경기 × 2) 충족'
    : `${cleanCategoryLabel(pitcherCategory.label)} 1개 이상 기록`;
  return (
    <>
      {mode === 'year' && (
        <>
          {autoSwitchedNote && (
            <p
              role="status"
              className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-[11.5px] leading-relaxed text-amber-100"
            >
              {autoSwitchedNote}
            </p>
          )}
          <section className="bg-card rounded-2xl p-3 sm:p-5 min-w-0 scroll-mt-3 sm:scroll-mt-[64px]" data-records-card>
            <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
              <h2 className="text-[17px] sm:text-lg font-bold text-white tracking-tight">
                {year}년 {meta.league}
              </h2>
              <div className="flex items-center gap-1.5 shrink-0">
                <Pill tone={meta.tone}>{meta.division}</Pill>
                <Pill>{pitcherCategory.label} 순위</Pill>
              </div>
            </div>
            <RecordSortBasis dir={pitcherCategory.dir} eligibility={sortBasisEligibility} />
            {(() => {
              const boards = getPitcherYearBoards(
                pitcherSeasonEntries,
                year,
                family,
                pitcherCategory,
                Number.MAX_SAFE_INTEGER
              );
              if (boards.length === 0) {
                return !yearLoaded ? (
                  <div role="status" className="space-y-2 py-1">
                    <span className="sr-only">{`${year}년 기록을 불러오는 중...`}</span>
                    <TableSkeleton rows={8} cols={5} showHeader={false} />
                  </div>
                ) : (
                  <p className="py-10 text-center text-sm text-ink-3">
                    {`${year}년에는 ${meta.league} 투수 기록이 없습니다.`}
                  </p>
                );
              }
              return boards.map((board) => (
                <div key={board.competition} className="mb-3 last:mb-0">
                  {boards.length > 1 && (
                    <p className="mb-1.5 text-xs font-semibold text-brand-soft">{board.competition}</p>
                  )}
                  <PaginatedRecordTable
                    columns={buildPitcherColumns('year', pitcherCategory, false)}
                    rows={board.rows}
                    onOpen={(id) => onOpenPlayer(id, 'PITCHER')}
                    emptyText="조건을 충족한 투수가 없습니다."
                    primaryKey={pitcherCategory.key}
                    resetKey={`year|PITCHER|${family}|${year}|${pitcherCategory.key}|${board.competition}`}
                    pageSize={RECORDS_PAGE_SIZE}
                  />
                </div>
              ));
            })()}
          </section>
        </>
      )}

      {mode === 'leaders' && (
        <section className="bg-card rounded-2xl p-3 sm:p-5 scroll-mt-3 sm:scroll-mt-[64px]" data-records-card>
          <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
            <h2 className="text-[17px] sm:text-lg font-bold text-white tracking-tight">
              {meta.league} 역대 연도별 {pitcherCategory.label} 1위
            </h2>
            <Pill tone={meta.tone}>{meta.division}</Pill>
          </div>
          <RecordSortBasis dir={pitcherCategory.dir} eligibility={sortBasisEligibility} />
          <PaginatedRecordTable
            columns={buildPitcherColumns('leaders', pitcherCategory, true)}
            rows={pitcherLeaderRows}
            onOpen={(id) => onOpenPlayer(id, 'PITCHER')}
            emptyText="해당 리그 기록이 없습니다."
            primaryKey={pitcherCategory.key}
            resetKey={`leaders|PITCHER|${family}|${pitcherCategory.key}`}
            pageSize={RECORDS_PAGE_SIZE}
            subLabelBuilder={(from, to, total) => `${from}–${to}번째 · 총 ${total}개 연도`}
          />
        </section>
      )}

      {mode === 'career' && (
        <section className="bg-card rounded-2xl p-3 sm:p-5 scroll-mt-3 sm:scroll-mt-[64px]" data-records-card>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2 sm:mb-3">
            <h2 className="text-[17px] sm:text-lg font-bold text-white tracking-tight">
              {meta.league} 원주 리그 통산 {pitcherCategory.label} 순위
            </h2>
            <div className="flex items-center gap-1.5">
              <Pill tone={meta.tone}>{meta.division}</Pill>
              {pitcherCategory.isRate && (
                <Pill>원주 리그 통산 {formatInnings(CAREER_PITCHER_MIN_OUTS)}이닝 이상</Pill>
              )}
              <Pill tone="brand">{pitcherCareerRows.length.toLocaleString()}명</Pill>
            </div>
          </div>
          <RecordSortBasis dir={pitcherCategory.dir} eligibility={sortBasisEligibility} />
          <PaginatedRecordTable
            columns={buildPitcherColumns('career', pitcherCategory, false)}
            rows={pitcherCareerRows}
            onOpen={(id) => onOpenPlayer(id, 'PITCHER')}
            emptyText="조건을 충족한 투수가 없습니다."
            primaryKey={pitcherCategory.key}
            resetKey={`career|PITCHER|${family}|${pitcherCategory.key}`}
            pageSize={RECORDS_PAGE_SIZE}
          />
        </section>
      )}
    </>
  );
}
