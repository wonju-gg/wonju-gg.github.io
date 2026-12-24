import { formatInnings } from '../../domain';
import { CAREER_PITCHER_MIN_OUTS, RECORD_FAMILIES, getPitcherYearBoards, type PitcherRecordCategory, type PitcherRecordEntry, type RankedPitcherEntry, type RecordFamily } from '../../records';
import { Pill } from '../Chrome';
import { buildPitcherColumns, RecordTable, ShowMore } from './recordColumns';
import { FAMILY_META, type Mode } from './recordsMeta';

import { TableSkeleton } from '../Skeleton';
export type RecordsPitcherBoardsProps = {
  mode: Mode;
  year: string;
  yearLoaded: boolean;
  pitcherSeasonEntries: PitcherRecordEntry[];
  pitcherCategory: PitcherRecordCategory;
  limit: number;
  setLimit: (updater: (n: number) => number) => void;
  leaderFamily: RecordFamily;
  pitcherLeaderRows: RankedPitcherEntry[];
  pitcherCareerRows: RankedPitcherEntry[];
  onOpenPlayer: (playerId: string, type?: 'BATTER' | 'PITCHER') => void;
};

/** 투수 순위 보드: 연도별(북원·영서 분리) / 역대 1위 / 통산 순위 */
export function RecordsPitcherBoards({
  mode,
  year,
  yearLoaded,
  pitcherSeasonEntries,
  pitcherCategory,
  limit,
  setLimit,
  leaderFamily,
  pitcherLeaderRows,
  pitcherCareerRows,
  onOpenPlayer
}: RecordsPitcherBoardsProps) {
  return (
    <>
          <>
            {mode === 'year' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                {RECORD_FAMILIES.map((f) => {
                  const boards = getPitcherYearBoards(pitcherSeasonEntries, year, f, pitcherCategory, limit);
                  const allBoards = getPitcherYearBoards(pitcherSeasonEntries, year, f, pitcherCategory, 99999);
                  const meta = FAMILY_META[f];
                  const totalForMore = Math.max(0, ...allBoards.map((b) => b.rows.length));
                  const shownForMore = Math.max(0, ...boards.map((b) => b.rows.length));
                  return (
                    <section key={f} className="bg-card rounded-xl p-4 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <h2 className="text-lg font-semibold text-white tracking-tight">
                          {year}년 {meta.league}
                        </h2>
                        <div className="flex items-center gap-1.5">
                          <Pill tone={meta.tone}>{meta.division}</Pill>
                          <Pill>{pitcherCategory.label} 순위</Pill>
                        </div>
                      </div>
                      {boards.length === 0 ? (
                        !yearLoaded ? (
                          <div role="status" className="space-y-2 py-1">
                            <span className="sr-only">{`${year}년 기록을 불러오는 중...`}</span>
                            <TableSkeleton rows={8} cols={5} showHeader={false} />
                          </div>
                        ) : (
                          <p className="py-10 text-center text-sm text-ink-3">
                            {`${year}년에는 ${meta.league} 투수 기록이 없습니다.`}
                          </p>
                        )
                      ) : (
                        boards.map((board) => (
                          <div key={board.competition} className="mb-2 last:mb-0">
                            {boards.length > 1 && (
                              <p className="mb-1.5 text-xs font-semibold text-brand-soft">{board.competition}</p>
                            )}
                            <RecordTable
                              columns={buildPitcherColumns('year', pitcherCategory, false)}
                              rows={board.rows}
                              onOpen={(id) => onOpenPlayer(id, 'PITCHER')}
                              emptyText="조건을 충족한 투수가 없습니다."
                            />
                          </div>
                        ))
                      )}
                      {boards.length > 0 && totalForMore > shownForMore && (
                        <ShowMore
                          shown={shownForMore}
                          total={totalForMore}
                          step={20}
                          onMore={() => setLimit((n) => n + 20)}
                        />
                      )}
                    </section>
                  );
                })}
              </div>
            )}

            {mode === 'leaders' && (
              <section className="bg-card rounded-xl p-4">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h2 className="text-lg font-semibold text-white tracking-tight">
                    {FAMILY_META[leaderFamily].league} 역대 연도별 {pitcherCategory.label} 1위
                  </h2>
                  <Pill tone={FAMILY_META[leaderFamily].tone}>{FAMILY_META[leaderFamily].division}</Pill>
                </div>
                <RecordTable
                  columns={buildPitcherColumns('leaders', pitcherCategory, true)}
                  rows={pitcherLeaderRows}
                  onOpen={(id) => onOpenPlayer(id, 'PITCHER')}
                  emptyText="해당 리그 기록이 없습니다."
                />
              </section>
            )}

            {mode === 'career' && (
              <section className="bg-card rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="text-lg font-semibold text-white tracking-tight">
                    통산 {pitcherCategory.label} 순위
                  </h2>
                  <div className="flex items-center gap-1.5">
                    {pitcherCategory.isRate && (
                      <Pill>통산 {formatInnings(CAREER_PITCHER_MIN_OUTS)}이닝 이상</Pill>
                    )}
                    <Pill tone="brand">{pitcherCareerRows.length.toLocaleString()}명</Pill>
                  </div>
                </div>
                <RecordTable
                  columns={buildPitcherColumns('career', pitcherCategory, false)}
                  rows={pitcherCareerRows.slice(0, limit)}
                  onOpen={(id) => onOpenPlayer(id, 'PITCHER')}
                  emptyText="조건을 충족한 투수가 없습니다."
                />
                <ShowMore
                  shown={Math.min(limit, pitcherCareerRows.length)}
                  total={pitcherCareerRows.length}
                  step={50}
                  onMore={() => setLimit((n) => n + 50)}
                />
              </section>
            )}
          </>
    </>
  );
}
