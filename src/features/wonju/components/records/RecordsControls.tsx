import { PITCHER_RECORD_CATEGORIES, RECORD_CATEGORIES, RECORD_FAMILIES, type PitcherRecordCategory, type RecordCategory, type RecordFamily } from '../../records';
import { FAMILY_META, MODES, initialRows, type Mode } from './recordsMeta';
import { CustomSelectSheet } from '../CustomSelectSheet';

export type RecordsControlsProps = {
  hasPitchers: boolean;
  position: 'BATTER' | 'PITCHER';
  setPosition: (p: 'BATTER' | 'PITCHER') => void;
  mode: Mode;
  changeMode: (next: Mode) => void;
  years: string[];
  year: string;
  setYearChoice: (y: string) => void;
  leaderFamily: RecordFamily;
  setLeaderFamily: (f: RecordFamily) => void;
  category: RecordCategory;
  setCategoryKey: (key: RecordCategory['key']) => void;
  pitcherCategory: PitcherRecordCategory;
  setPitcherCatKey: (key: PitcherRecordCategory['key']) => void;
  setLimit: (n: number) => void;
};

/** 기록실 컨트롤: 타자/투수 · 연도별/역대 1위/통산 · 연도 · 리그 · 부문 선택 */
export function RecordsControls({
  hasPitchers,
  position,
  setPosition,
  mode,
  changeMode,
  years,
  year,
  setYearChoice,
  leaderFamily,
  setLeaderFamily,
  category,
  setCategoryKey,
  pitcherCategory,
  setPitcherCatKey,
  setLimit
}: RecordsControlsProps) {
  return (
    <>
        {/* 컨트롤 */}
        <section className="bg-card rounded-xl p-4 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center gap-3 flex-wrap">
            {hasPitchers && (
              <div className="inline-flex h-10 rounded-lg bg-canvas/60 p-1 shrink-0">
                {(['BATTER', 'PITCHER'] as const).map((pos) => (
                  <button
                    key={pos}
                    onClick={() => {
                      setPosition(pos);
                      setLimit(initialRows(pos, mode));
                    }}
                    className={`px-3 rounded-md text-sm font-bold transition-colors ${
                      position === pos
                        ? pos === 'BATTER'
                          ? 'bg-amber-400 text-canvas'
                          : 'bg-emerald-400 text-canvas'
                        : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {pos === 'BATTER' ? '타자' : '투수'}
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-3 h-10 rounded-lg bg-canvas/60 p-1 md:w-[340px]" role="tablist">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  role="tab"
                  aria-selected={mode === m.id}
                  onClick={() => changeMode(m.id)}
                  className={`rounded-md text-sm font-medium transition-colors ${
                    mode === m.id ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {mode === 'year' && (
              <CustomSelectSheet
                value={year}
                onChange={(v) => {
                  setYearChoice(v);
                  setLimit(initialRows(position, mode));
                }}
                ariaLabel="연도 선택"
                sheetTitle="연도 선택"
                options={years.map((y) => ({ value: y, label: `${y}년` }))}
                className="h-10 rounded-lg bg-card-2 px-3 text-sm font-medium text-white hover:bg-card-2/80"
              />
            )}

            {mode === 'leaders' && (
              <div className="grid grid-cols-2 h-10 rounded-lg bg-canvas/60 p-1 md:w-[300px]">
                {RECORD_FAMILIES.map((f) => (
                  <button
                    key={f}
                    onClick={() => setLeaderFamily(f)}
                    className={`rounded-md text-sm font-medium transition-colors ${
                      leaderFamily === f ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {FAMILY_META[f].league} ({FAMILY_META[f].division})
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {position === 'BATTER'
              ? RECORD_CATEGORIES.map((c) => (
                  <button
                    key={c.key}
                    onClick={() => {
                      setCategoryKey(c.key);
                      setLimit(initialRows(position, mode));
                    }}
                    className={`h-8 px-3 rounded-lg text-sm transition-colors ${
                      c.key === category.key
                        ? 'bg-brand/25 text-blue-300 font-semibold'
                        : 'bg-card-2 text-ink-2 hover:text-white'
                    }`}
                  >
                    {c.label}
                  </button>
                ))
              : PITCHER_RECORD_CATEGORIES.map((c) => (
                  <button
                    key={c.key}
                    onClick={() => {
                      setPitcherCatKey(c.key);
                      setLimit(initialRows(position, mode));
                    }}
                    className={`h-8 px-3 rounded-lg text-sm transition-colors ${
                      c.key === pitcherCategory.key
                        ? 'bg-brand/25 text-blue-300 font-semibold'
                        : 'bg-card-2 text-ink-2 hover:text-white'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
          </div>
        </section>
    </>
  );
}
