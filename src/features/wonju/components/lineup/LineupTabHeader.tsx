export type LineupTabHeaderProps = {
  panelTab: 'lineup' | 'briefing';
  setPanelTab: (tab: 'lineup' | 'briefing') => void;
};

/** 하위 탭: 7이닝 타순 / 경기 브리핑·스카우팅 */
export function LineupTabHeader({ panelTab, setPanelTab }: LineupTabHeaderProps) {
  return (
    <div className="space-y-1.5 sm:space-y-0 sm:flex sm:items-center sm:justify-between sm:gap-2">
      <div
        className="grid grid-cols-2 gap-1 w-full sm:w-auto sm:inline-flex min-h-[52px] items-stretch bg-card-2/70 border border-line/70 p-1 rounded-xl"
        role="tablist"
        aria-label="7이닝 타순 및 경기 브리핑 하위 탭"
      >
        <button
          type="button"
          role="tab"
          aria-selected={panelTab === 'lineup'}
          onClick={() => setPanelTab('lineup')}
          className={`min-h-[44px] px-3 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
            panelTab === 'lineup' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
          }`}
        >
          7이닝 타순
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={panelTab === 'briefing'}
          onClick={() => setPanelTab('briefing')}
          className={`min-h-[44px] px-3 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
            panelTab === 'briefing' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
          }`}
        >
          경기 브리핑·스카우팅
        </button>
      </div>
      <span className="block text-[11px] text-ink-3">
        {panelTab === 'lineup'
          ? '포지션 배치·타순 편성·기대 득점 탐색'
          : '상대 팀 맞대결·스카우팅·구장 팩터·승리 확률'}
      </span>
    </div>
  );
}
