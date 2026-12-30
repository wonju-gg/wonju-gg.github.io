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

/** 세부 탭 바(요약 / 타구·스카우팅 / 시즌 기록) + 공통 조회 기간·자책 기준 선택 */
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
    <>
            <div
              data-testid="profile-tab-bar"
              className="sticky top-0 sm:top-[51px] z-30 flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-3 bg-card rounded-2xl px-3 py-2 sm:px-4 sm:py-3 shadow-[0_10px_24px_rgba(0,0,0,0.45)]"
            >
              <div
                className="inline-flex bg-card-2/70 border border-line/70 p-1 rounded-xl self-start"
                role="tablist"
                aria-label="선수 도감 세부 탭"
              >
                {([
                  ['summary', '요약'],
                  ['scout', '타구·스카우팅'],
                  ['records', '시즌 기록']
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={profileTab === id}
                    onClick={() => setProfileTab(id)}
                    className={`h-10 sm:h-11 px-3.5 sm:px-4 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                      profileTab === id ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-ink-2 whitespace-nowrap">조회 기간</span>
                  <CustomSelectSheet
                    value={profilePeriod}
                    onChange={setProfilePeriod}
                    ariaLabel="조회 기간 선택"
                    sheetTitle="조회 기간"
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
                </div>
                {selectedPlayer.type === 'PITCHER' && (
                  <div className="inline-flex items-center gap-1 bg-card-2/70 border border-line/70 p-1 rounded-xl">
                    <span className="text-xs text-ink-2 px-2 whitespace-nowrap">자책 기준</span>
                    {[7, 9].map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setEraBasis(b)}
                        className={`h-9 px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                          eraBasis === b ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {b}이닝
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
    </>
  );
}
