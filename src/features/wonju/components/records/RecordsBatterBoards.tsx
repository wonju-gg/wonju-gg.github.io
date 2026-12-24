import { CAREER_RATE_MIN_PA, RECORD_FAMILIES, getYearBoards, type RankedEntry, type RecordCategory, type RecordEntry, type RecordFamily } from '../../records';
import { Pill } from '../Chrome';
import { buildColumns, RecordTable, ShowMore } from './recordColumns';
import { BATTER_INITIAL_ROWS, FAMILY_META, type Mode } from './recordsMeta';

import { TableSkeleton } from '../Skeleton';
export type RecordsBatterBoardsProps = {
  mode: Mode;
  year: string;
  yearLoaded: boolean;
  seasonEntries: RecordEntry[];
  category: RecordCategory;
  limit: number;
  setLimit: (updater: (n: number) => number) => void;
  leaderFamily: RecordFamily;
  leaderRows: RankedEntry[];
  careerRows: RankedEntry[];
  onOpenPlayer: (playerId: string, type?: 'BATTER' | 'PITCHER') => void;
};

/** 타자 순위 보드: 연도별(북원·영서 분리) / 역대 1위 / 통산 순위 */
export function RecordsBatterBoards({
  mode,
  year,
  yearLoaded,
  seasonEntries,
  category,
  limit,
  setLimit,
  leaderFamily,
  leaderRows,
  careerRows,
  onOpenPlayer
}: RecordsBatterBoardsProps) {
  return (
    <>
          <>
            {mode === 'year' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                {RECORD_FAMILIES.map((f) => {
                  const boards = getYearBoards(seasonEntries, year, f, category, limit);
                  const allBoards = getYearBoards(seasonEntries, year, f, category, 99999);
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
                          <Pill>{category.label} 순위</Pill>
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
                            {`${year}년에는 ${meta.league} 기록이 없습니다.`}
                          </p>
                        )
                      ) : (
                        boards.map((board) => (
                          <div key={board.competition} className="mb-2 last:mb-0">
                            {boards.length > 1 && (
                              <p className="mb-1.5 text-xs font-semibold text-brand-soft">{board.competition}</p>
                            )}
                            <RecordTable
                              columns={buildColumns('year', category, false)}
                              rows={board.rows}
                              onOpen={(id) => onOpenPlayer(id, 'BATTER')}
                              emptyText="조건을 충족한 선수가 없습니다."
                            />
                          </div>
                        ))
                      )}
                      {boards.length > 0 && totalForMore > BATTER_INITIAL_ROWS && (
                        <ShowMore
                          shown={shownForMore}
                          total={totalForMore}
                          step={totalForMore - shownForMore}
                          onMore={() => setLimit(() => 99999)}
                          onCollapse={() => setLimit(() => BATTER_INITIAL_ROWS)}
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
                    {FAMILY_META[leaderFamily].league} 역대 연도별 {category.label} 1위
                  </h2>
                  <Pill tone={FAMILY_META[leaderFamily].tone}>{FAMILY_META[leaderFamily].division}</Pill>
                </div>
                <RecordTable
                  columns={buildColumns('leaders', category, true)}
                  rows={leaderRows}
                  onOpen={(id) => onOpenPlayer(id, 'BATTER')}
                  emptyText="해당 리그 기록이 없습니다."
                />
              </section>
            )}

            {mode === 'career' && (
              <section className="bg-card rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="text-lg font-semibold text-white tracking-tight">
                    통산 {category.label} 순위
                  </h2>
                  <div className="flex items-center gap-1.5">
                    {category.isRate && <Pill>통산 {CAREER_RATE_MIN_PA}타석 이상</Pill>}
                    <Pill tone="brand">{careerRows.length.toLocaleString()}명</Pill>
                  </div>
                </div>
                <RecordTable
                  columns={buildColumns('career', category, false)}
                  rows={careerRows.slice(0, limit)}
                  onOpen={(id) => onOpenPlayer(id, 'BATTER')}
                  emptyText="조건을 충족한 선수가 없습니다."
                />
                {careerRows.length > BATTER_INITIAL_ROWS && (
                  <ShowMore
                    shown={Math.min(limit, careerRows.length)}
                    total={careerRows.length}
                    step={careerRows.length - Math.min(limit, careerRows.length)}
                    onMore={() => setLimit(() => 99999)}
                    onCollapse={() => setLimit(() => BATTER_INITIAL_ROWS)}
                  />
                )}
              </section>
            )}
          </>
    </>
  );
}
