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
    <section className="bg-card rounded-2xl p-3 sm:p-5 space-y-3 sm:space-y-4">
      {/* 리그 선택: 북원 (2부) | 영서 (3부) — 한 번에 한 리그만 노출 */}
      <div
        className="grid grid-cols-2 gap-1.5 rounded-xl bg-card-2/70 p-1 border border-line/70"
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
              className={`min-h-[42px] rounded-xl px-3 text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
                active
                  ? 'bg-slate-100 text-slate-900 shadow-sm'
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

      <div className="flex flex-col md:flex-row md:items-center gap-2 sm:gap-3 flex-wrap">
        {hasPitchers && (
          <div className="grid grid-cols-2 min-h-[44px] rounded-xl bg-card-2/70 border border-line/70 p-1 md:w-[160px] shrink-0" role="tablist" aria-label="타자·투수 선택">
            {(['BATTER', 'PITCHER'] as const).map((pos) => (
              <button
                key={pos}
                type="button"
                role="tab"
                aria-selected={position === pos}
                onClick={() => setPosition(pos)}
                className={`min-h-[40px] rounded-lg text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
                  position === pos
                    ? 'bg-slate-100 text-slate-900 shadow-sm'
                    : 'text-ink-2 hover:text-white'
                }`}
              >
                {pos === 'BATTER' ? '타자' : '투수'}
              </button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-3 min-h-[44px] rounded-xl bg-card-2/70 border border-line/70 p-1 md:w-[340px]" role="tablist" aria-label="기록 구분 선택">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => changeMode(m.id)}
              className={`min-h-[40px] rounded-lg text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
                mode === m.id ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* 모바일: 연도·부문 선택을 한 줄 2칸으로(F5 유지·첫 화면 순위 노출) / PC: 기존 flex 배치 그대로 */}
        <div className={mode === 'year' ? 'grid grid-cols-2 gap-2 md:contents' : 'md:contents'}>
          {mode === 'year' && (
            <CustomSelectSheet
              value={year}
              onChange={(v) => setYearChoice(v)}
              ariaLabel="연도 선택"
              sheetTitle="연도 선택"
              options={years.map((y) => ({ value: y, label: `${y}년` }))}
              className="h-11 w-full rounded-xl bg-card-2/70 border border-line px-3.5 text-sm font-semibold text-white hover:bg-card-2 md:w-[150px]"
            />
          )}
          {/* 모바일(<768px): 부문 선택을 바텀시트 1칸으로 — 3줄(≈160px) 칩 → 44px 한 줄 */}
          <div className="md:hidden">
            <CustomSelectSheet
              value={position === 'BATTER' ? category.key : pitcherCategory.key}
              onChange={(v) => {
                if (position === 'BATTER') setCategoryKey(v as RecordCategory['key']);
                else setPitcherCatKey(v as PitcherRecordCategory['key']);
              }}
              options={
                position === 'BATTER'
                  ? RECORD_CATEGORIES.map((c) => ({ value: c.key, label: c.label }))
                  : PITCHER_RECORD_CATEGORIES.map((c) => ({ value: c.key, label: c.label }))
              }
              ariaLabel="기록 부문 선택"
              sheetTitle="기록 부문 선택"
              testId="records-category-select"
              className="w-full h-11 rounded-xl bg-card-2/70 border border-line px-3.5 text-sm font-semibold text-white hover:bg-card-2"
            />
          </div>
        </div>
      </div>

      <div className="hidden md:flex md:flex-wrap gap-1.5">
        {position === 'BATTER'
          ? RECORD_CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setCategoryKey(c.key)}
                className={`min-h-[40px] px-1.5 py-1 rounded-xl text-sm leading-tight transition-colors ${
                  c.key === category.key
                    ? 'bg-slate-100 text-slate-900 font-semibold shadow-sm'
                    : 'bg-card-2/70 border border-line text-ink-2 hover:text-white'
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
                className={`min-h-[40px] px-1.5 py-1 rounded-xl text-sm leading-tight transition-colors ${
                  c.key === pitcherCategory.key
                    ? 'bg-slate-100 text-slate-900 font-semibold shadow-sm'
                    : 'bg-card-2/70 border border-line text-ink-2 hover:text-white'
                }`}
              >
                {c.label}
              </button>
            ))}
      </div>
    </section>
  );
}
