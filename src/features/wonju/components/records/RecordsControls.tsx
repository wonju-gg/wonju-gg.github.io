import { PITCHER_RECORD_CATEGORIES, RECORD_CATEGORIES, RECORD_FAMILIES, type PitcherRecordCategory, type RecordCategory, type RecordFamily } from '../../records';
import { FAMILY_META, MODES, type Mode } from './recordsMeta';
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
  /** 현재 표시 중인 리그 (연도에 해당 리그 기록이 없으면 자동 보정된 값) */
  family: RecordFamily;
  setFamily: (f: RecordFamily) => void;
  /** 연도별 모드에서만 전달: 해당 연도에 리그 기록이 있는지 */
  familyAvailability?: Record<RecordFamily, boolean>;
  category: RecordCategory;
  setCategoryKey: (key: RecordCategory['key']) => void;
  pitcherCategory: PitcherRecordCategory;
  setPitcherCatKey: (key: PitcherRecordCategory['key']) => void;
};

/** 기록실 컨트롤: 리그(북원·영서) · 타자/투수 · 연도별/역대 1위/통산 · 연도 · 부문 선택 */
export function RecordsControls({
  hasPitchers,
  position,
  setPosition,
  mode,
  changeMode,
  years,
  year,
  setYearChoice,
  family,
  setFamily,
  familyAvailability,
  category,
  setCategoryKey,
  pitcherCategory,
  setPitcherCatKey
}: RecordsControlsProps) {
  return (
    <section className="bg-card rounded-xl p-3 sm:p-4 space-y-3">
      {/* 리그 선택: 북원 (2부) | 영서 (3부) — 한 번에 한 리그만 노출 */}
      <div
        className="grid grid-cols-2 gap-1.5 rounded-xl bg-canvas/70 p-1.5 border border-line/60"
        role="tablist"
        aria-label="리그 선택"
      >
        {RECORD_FAMILIES.map((f) => {
          const meta = FAMILY_META[f];
          const available = familyAvailability ? familyAvailability[f] : true;
          const active = family === f && available;
          return (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={!available}
              title={!available ? `${year}년에는 ${meta.league} 기록이 없습니다` : undefined}
              onClick={() => {
                if (available) setFamily(f);
              }}
              className={`min-h-[46px] rounded-lg px-3 text-[15px] font-black inline-flex items-center justify-center gap-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand ${
                active
                  ? f === '북원'
                    ? 'bg-brand text-white shadow-sm'
                    : 'bg-emerald-400 text-[#04231a] shadow-sm'
                  : available
                    ? 'text-ink-2 hover:text-white hover:bg-white/[0.05]'
                    : 'text-ink-3/45 cursor-not-allowed'
              }`}
            >
              {meta.league.replace('리그', '')} ({meta.division})
            </button>
          );
        })}
      </div>

      <div className="flex flex-col md:flex-row md:items-center gap-3 flex-wrap">
        {hasPitchers && (
          <div className="grid grid-cols-2 h-11 rounded-lg bg-canvas/60 p-1 md:w-[150px] shrink-0" role="tablist" aria-label="타자·투수 선택">
            {(['BATTER', 'PITCHER'] as const).map((pos) => (
              <button
                key={pos}
                type="button"
                role="tab"
                aria-selected={position === pos}
                onClick={() => setPosition(pos)}
                className={`rounded-md text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300 ${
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
        <div className="grid grid-cols-3 h-11 rounded-lg bg-canvas/60 p-1 md:w-[340px]" role="tablist" aria-label="기록 구분 선택">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => changeMode(m.id)}
              className={`rounded-md text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-coral ${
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
            onChange={(v) => setYearChoice(v)}
            ariaLabel="연도 선택"
            sheetTitle="연도 선택"
            options={years.map((y) => ({ value: y, label: `${y}년` }))}
            className="h-11 rounded-lg bg-card-2 px-3 text-sm font-semibold text-white hover:bg-card-2/80 md:w-[150px]"
          />
        )}
      </div>

      <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-none md:flex md:flex-wrap gap-2">
        {position === 'BATTER'
          ? RECORD_CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setCategoryKey(c.key)}
                className={`min-h-[40px] px-2 rounded-lg text-[13px] leading-tight transition-colors ${
                  c.key === category.key
                    ? 'bg-brand/25 text-blue-300 font-bold ring-1 ring-brand/50'
                    : 'bg-card-2 text-ink-2 hover:text-white'
                }`}
              >
                {c.label}
              </button>
            ))
          : PITCHER_RECORD_CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setPitcherCatKey(c.key)}
                className={`min-h-[40px] px-2 rounded-lg text-[13px] leading-tight transition-colors ${
                  c.key === pitcherCategory.key
                    ? 'bg-brand/25 text-blue-300 font-bold ring-1 ring-brand/50'
                    : 'bg-card-2 text-ink-2 hover:text-white'
                }`}
              >
                {c.label}
              </button>
            ))}
      </div>
    </section>
  );
}
