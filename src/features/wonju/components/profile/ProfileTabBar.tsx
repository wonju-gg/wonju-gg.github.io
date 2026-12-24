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
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 bg-card border border-line/80 rounded-xl px-3 py-2.5">
              <div
                className="inline-flex bg-canvas p-1 rounded-lg self-start"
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
                    className={`px-3.5 py-1.5 rounded-md text-xs font-extrabold whitespace-nowrap transition-colors ${
                      profileTab === id ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-ink-2 whitespace-nowrap">조회 기간</span>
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
                    className="bg-canvas border border-line rounded-lg px-3 py-1.5 text-xs font-bold text-slate-200 hover:border-slate-500"
                  />
                </div>
                {selectedPlayer.type === 'PITCHER' && (
                  <div className="inline-flex items-center gap-1 bg-canvas p-1 rounded-lg">
                    <span className="text-[11px] text-ink-2 px-2 whitespace-nowrap">자책 기준</span>
                    {[7, 9].map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setEraBasis(b)}
                        className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold whitespace-nowrap ${
                          eraBasis === b ? 'bg-brand text-white' : 'text-ink-2'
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
