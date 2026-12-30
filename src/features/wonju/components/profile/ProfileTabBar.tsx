import { CustomSelectSheet } from '../CustomSelectSheet';

export type ProfileTabBarProps = {
  profileTab: 'summary' | 'scout' | 'records';
  setProfileTab: (tab: 'summary' | 'scout' | 'records') => void;
  profilePeriod: string;
  setProfilePeriod: (p: string) => void;
  profileData: { uniqueYears: string[] };
  selectedPlayer: { type: string };
  eraBasis: number;
  setEraBasis: (b: number) => void;
};

/**
 * 세부 탭 바 + 조회 기간 — 한 줄 고정 바 (1차 재배치)
 * 탭(요약/스카우팅/시즌 기록)과 기간 선택을 같은 줄에 둬 고정 영역 높이를 절반으로 줄인다.
 * 좁은 화면에서는 줄바꿈 대신 가로 스크롤로 한 줄을 유지한다.
 */
export function ProfileTabBar({
  profileTab,
  setProfileTab,
  profilePeriod,
  setProfilePeriod,
  profileData,
  selectedPlayer,
  eraBasis,
  setEraBasis
}: ProfileTabBarProps) {
  return (
    <div
      data-testid="profile-tab-bar"
      className="sticky top-0 sm:top-[51px] z-30 flex items-center gap-2 overflow-x-auto bg-card rounded-2xl px-2 py-2 sm:px-3 shadow-[0_10px_24px_rgba(0,0,0,0.45)] [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <div
        className="inline-flex shrink-0 bg-card-2/70 border border-line/70 p-1 rounded-xl"
        role="tablist"
        aria-label="선수 도감 세부 탭"
      >
        {([
          ['summary', '요약'],
          ['scout', '스카우팅'],
          ['records', '시즌 기록']
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={profileTab === id}
            onClick={() => setProfileTab(id)}
            className={`h-10 px-3 sm:px-4 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
              profileTab === id
                ? 'bg-gold text-slate-950 shadow-sm'
                : 'text-ink-2 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <span className="hidden md:inline text-xs font-semibold text-ink-2 whitespace-nowrap">
          조회 기간
        </span>
        <CustomSelectSheet
          value={profilePeriod}
          onChange={setProfilePeriod}
          ariaLabel="조회 기간 선택"
          sheetTitle="조회 기간"
          triggerContent={
            <span className="min-w-0 truncate tabular-nums">
              {profilePeriod === 'ALL' ? '전체 시즌' : `${profilePeriod}년`}
            </span>
          }
          options={[
            {
              value: 'ALL',
              label: `전체 시즌 합산 (${profileData.uniqueYears.length}시즌)`
            },
            ...profileData.uniqueYears.map((y: string) => ({
              value: y,
              label: `${y} 시즌만 보기`
            }))
          ]}
          className="h-11 bg-card-2/70 border border-line rounded-xl px-3 text-sm font-semibold text-slate-100 hover:border-white/25"
        />
        {selectedPlayer.type === 'PITCHER' && (
          <div className="inline-flex items-center gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl">
            <span className="hidden md:inline text-xs text-ink-2 px-2 whitespace-nowrap">
              자책 기준
            </span>
            {[7, 9].map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setEraBasis(b)}
                className={`h-9 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  eraBasis === b
                    ? 'bg-gold text-slate-950 shadow-sm'
                    : 'text-ink-2 hover:text-white'
                }`}
              >
                {b}이닝
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
