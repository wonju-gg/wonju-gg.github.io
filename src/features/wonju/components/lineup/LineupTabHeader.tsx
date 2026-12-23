export type LineupTabHeaderProps = {
  panelTab: 'lineup' | 'briefing';
  setPanelTab: (tab: 'lineup' | 'briefing') => void;
};

/** 하위 탭: 7이닝 타순 / 경기 브리핑·스카우팅 */
export function LineupTabHeader({ panelTab, setPanelTab }: LineupTabHeaderProps) {
  return (
    <>
      {/* 하위 탭: 7이닝 타순 / 경기 브리핑·스카우팅 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex bg-canvas p-1 rounded-lg"
          role="tablist"
          aria-label="7이닝 타순 및 경기 브리핑 하위 탭"
        >
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'lineup'}
            onClick={() => setPanelTab('lineup')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-extrabold whitespace-nowrap transition-colors ${
              panelTab === 'lineup' ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
            }`}
          >
            7이닝 타순
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'briefing'}
            onClick={() => setPanelTab('briefing')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-extrabold whitespace-nowrap transition-colors ${
              panelTab === 'briefing' ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
            }`}
          >
            경기 브리핑·스카우팅
          </button>
        </div>
        <span className="text-[11px] text-ink-3">
          {panelTab === 'lineup'
            ? '포지션 배치·타순 편성·기대 득점 탐색'
            : '상대 팀 맞대결·스카우팅·구장 팩터·승리 확률'}
        </span>
      </div>
    </>
  );
}
