import { Award, Trophy } from 'lucide-react';
import { TIER_META, type TierGrade, formatRate } from '../../domain';
import { ArchetypeChip, DivisionChip, HelpTip, TeamBadge, TierBadge } from '../Shared';

export type ProfileHeroCardProps = {
  selectedPlayer: any;
  profileData: any;
  tierBasisLabel: string;
  profileBasisLabel: string;
  boxMeta: any;
  traitsMap: any;
  titleAwards: { year: string | number; competition: string; label: string }[];
  playerBadges: { id: string; label: string; desc?: string; tone?: string }[];
  showAllBadges: boolean;
  setShowAllBadges: (v: boolean) => void;
  openTeamView: (team: string, year?: string) => void;
  eraBasis: number;
};

/** 히어로 도감 카드: 티어·칭호·업적·소속 이력 + 4개 핵심 수치 타일 */
export function ProfileHeroCard({
  selectedPlayer,
  profileData,
  tierBasisLabel,
  profileBasisLabel,
  boxMeta,
  traitsMap,
  titleAwards,
  playerBadges,
  showAllBadges,
  setShowAllBadges,
  openTeamView,
  eraBasis
}: ProfileHeroCardProps) {
  return (
    <>
            <section className={`dex-card-${profileData.tier} border rounded-xl p-4 sm:p-6`}>
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 sm:gap-6">
                <div className="flex items-start gap-3 sm:gap-4 min-w-0">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl bg-canvas/90 border border-line/80 flex flex-col items-center justify-center shrink-0 ring-1 ring-white/10">
                    <span className="text-xl sm:text-2xl font-black text-white">
                      {selectedPlayer.backNumber != null ? selectedPlayer.backNumber : selectedPlayer.name.slice(0, 1)}
                    </span>
                    <span className="text-[11px] font-extrabold text-brand-soft mt-0.5">
                      {selectedPlayer.type === 'BATTER' ? '타자' : '투수'}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
                        {selectedPlayer.name}
                      </h1>
                      <TierBadge tier={profileData.tier} size="lg" />
                      {profileData.tier !== 'UNRANKED' && (
                        <>
                          <span
                            className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono font-bold text-amber-200 bg-canvas/85 px-2.5 py-1 rounded-xl sm:rounded-full border border-amber-400/30"
                            title={`${TIER_META[profileData.tier as TierGrade]?.desc || ""} (표본 반영률 ${profileData.reliability}%, ${tierBasisLabel} 기준)`}
                          >
                            <span className="whitespace-nowrap">티어 점수 {profileData.tierScore}점</span>
                            <span className="text-ink-3">·</span>
                            <span className="text-brand-soft whitespace-nowrap">스카우팅 {profileData.scout2080}/80</span>
                            <span className="hidden sm:inline text-ink-3">·</span>
                            <span className="hidden sm:inline text-ink-2 font-sans whitespace-nowrap">신뢰도 {profileData.reliability}%</span>
                          </span>
                          <HelpTip
                            text={`${TIER_META[profileData.tier as TierGrade]?.desc || ''} · 티어 점수(W-Score)는 0~100점이며 표본 반영률 ${profileData.reliability}%를 반영합니다.`}
                            label="티어 점수 설명"
                            align="left"
                          />
                        </>
                      )}
                      <ArchetypeChip type={selectedPlayer.type} stats={profileData.activeStats} />
                      {(() => {
                        const tr = traitsMap?.players?.[selectedPlayer.id];
                        if (!tr) return null;
                        return (
                          <>
                            {tr.hand && (
                              <span
                                className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-700/70 border border-line text-[11px] font-bold text-slate-100 whitespace-nowrap"
                                title={`라커룸 등록 투타 유형 (우투우타 등) · ${tr.c ?? 0}개 구단 소속 이력`}
                              >
                                {tr.hand}
                              </span>
                            )}
                            {tr.c > 0 && (
                              <span className="text-[11px] text-ink-3 whitespace-nowrap" title="이 선수가 거쳐간 구단(club_id) 수">
                                소속팀 {tr.c}개
                              </span>
                            )}
                          </>
                        );
                      })()}
                      <span
                        className="inline-flex items-center px-2 py-0.5 rounded-md bg-brand/15 border border-brand/40 text-[11px] font-extrabold text-brand-soft whitespace-nowrap"
                        title="표시된 티어·티어 점수의 기준 기록입니다. 핵심 수치 타일에는 각 타일의 기록 기준이 따로 표시됩니다."
                      >
                        티어 기준 · {tierBasisLabel}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-ink-2">
                      <DivisionChip
                        league={selectedPlayer.seasons[0]?.league || '원주 리그'}
                        groupCode={selectedPlayer.seasons[0]?.leagueGroupCode}
                      />
                      <span className="text-slate-300 font-semibold">
                        활동 {profileData.uniqueYears.length}시즌 ({profileData.uniqueYears[profileData.uniqueYears.length - 1]}–{profileData.uniqueYears[0]})
                      </span>
                      {boxMeta?.mainPos && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[11px] font-bold text-emerald-300 whitespace-nowrap">
                          주포지션 {boxMeta.mainPos}{boxMeta.subPos ? ` · ${boxMeta.subPos}` : ''}
                        </span>
                      )}
                      {boxMeta?.mainSlot && (
                        <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/35 text-[11px] font-bold text-sky-200 whitespace-nowrap">
                          {boxMeta.mainSlot}
                        </span>
                      )}
                      {boxMeta?.isTwoWay && (
                        <span className="px-2 py-0.5 rounded-md bg-violet-500/15 border border-violet-400/35 text-[11px] font-bold text-violet-200 whitespace-nowrap">
                          투타 겸업
                        </span>
                      )}
                      {boxMeta && boxMeta.mvpCount > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-[11px] font-bold text-amber-200 whitespace-nowrap">
                          경기 MVP {boxMeta.mvpCount}회
                        </span>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-ink-3 mr-1">소속 이력:</span>
                      {profileData.uniqueTeams.map((t: string, i: number) => (
                        <button
                          key={t}
                          onClick={() => openTeamView(t)}
                          className="inline-flex items-center gap-1 max-w-full hover:opacity-85 transition-opacity"
                          title={`${t} 팀 전력·로스터 보기`}
                        >
                          <TeamBadge team={t} />
                          {i === 0 && <span className="text-[11px] text-emerald-400 font-bold shrink-0">(최근)</span>}
                        </button>
                      ))}
                    </div>

                    {titleAwards.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-amber-300 font-bold inline-flex items-center gap-1 mr-0.5 shrink-0">
                          <Trophy className="w-3.5 h-3.5" /> 타이틀:
                        </span>
                        {titleAwards.slice(0, 8).map((aw, idx) => (
                          <span
                            key={`${aw.year}-${aw.competition}-${aw.label}-${idx}`}
                            className={`${
                              !showAllBadges && idx >= 3 ? 'hidden sm:inline-flex' : 'inline-flex'
                            } flex-wrap items-center gap-x-1 px-2 py-0.5 rounded-lg sm:rounded-full bg-amber-400/15 border border-amber-400/35 text-[11px] font-bold text-amber-200 leading-snug`}
                          >
                            <span>{aw.year} {aw.competition}</span>
                            <span className="whitespace-nowrap">{aw.label} 1위</span>
                          </span>
                        ))}
                        {!showAllBadges && titleAwards.length > 3 && (
                          <button
                            type="button"
                            onClick={() => setShowAllBadges(true)}
                            className="sm:hidden px-2 py-0.5 rounded-lg bg-card-2 border border-line text-[11px] font-bold text-amber-200"
                          >
                            +{titleAwards.length - 3}개 더보기
                          </button>
                        )}
                        {titleAwards.length > 8 && (
                          <span className="hidden sm:inline text-[11px] text-ink-3 font-semibold">외 {titleAwards.length - 8}회</span>
                        )}
                      </div>
                    )}

                    {playerBadges.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-sky-300 font-bold inline-flex items-center gap-1 mr-0.5 shrink-0">
                          <Award className="w-3.5 h-3.5" /> 도감 업적:
                        </span>
                        {playerBadges.map((b, idx) => {
                          const toneCls =
                            b.tone === 'rose'
                              ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                              : b.tone === 'emerald'
                              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                              : b.tone === 'amber'
                              ? 'bg-amber-400/15 border-amber-400/35 text-amber-200'
                              : b.tone === 'violet'
                              ? 'bg-violet-500/15 border-violet-400/35 text-violet-200'
                              : b.tone === 'cyan'
                              ? 'bg-cyan-500/15 border-cyan-400/35 text-cyan-200'
                              : 'bg-sky-500/15 border-sky-400/35 text-sky-200';
                          return (
                            <span
                              key={b.id}
                              title={b.desc}
                              className={`${
                                !showAllBadges && idx >= 3 ? 'hidden sm:inline-flex' : 'inline-flex'
                              } items-center px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap ${toneCls}`}
                            >
                              {b.label}
                            </span>
                          );
                        })}
                        {!showAllBadges && playerBadges.length > 3 && (
                          <button
                            type="button"
                            onClick={() => setShowAllBadges(true)}
                            className="sm:hidden px-2 py-0.5 rounded-md bg-card-2 border border-line text-[11px] font-bold text-sky-200"
                          >
                            +{playerBadges.length - 3}개 더보기
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

              </div>

              {/* 4개 핵심 수치 타일 */}
              <div className="mt-5 sm:mt-6 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
                {selectedPlayer.type === 'BATTER' ? (
                  <>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">
                          출루+장타 <span className="text-slate-600 font-mono">OPS</span>
                        </p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-amber-300 mt-1 tabular-nums">
                        {profileData.activeStats.ops.toFixed(3)}
                      </p>
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">타율 (안타 확률)</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-white mt-1 tabular-nums">
                        {formatRate(profileData.activeStats.avg)}
                      </p>
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">홈런 / 타점 / 총루타</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-lg sm:text-2xl font-black font-mono text-emerald-300 mt-1 tabular-nums flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        <span className="whitespace-nowrap">
                          {profileData.activeStats.hr}
                          <span className="text-xs text-ink-3 font-normal mx-1">/</span>
                          {profileData.activeStats.rbi}
                        </span>
                        <span className="text-xs text-sky-300 font-semibold whitespace-nowrap">({profileData.activeStats.tb}루타)</span>
                      </p>
                      {(profileData.activeStats.hrOtf != null || profileData.activeStats.hrG != null) && profileData.activeStats.hr > 0 && (
                        <p className="text-[11px] font-mono text-ink-3 mt-1">
                          <span className="text-rose-300 font-semibold">장외 {profileData.activeStats.hrOtf ?? 0}</span>
                          {' · '}
                          <span className="text-teal-300 font-semibold">G홈 {profileData.activeStats.hrG ?? 0}</span>
                          {profileData.activeStats.hrUnclassified > 0 && (
                            <span> · 미분류 {profileData.activeStats.hrUnclassified}</span>
                          )}
                        </p>
                      )}
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">출루율 / 볼삼비</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-brand-soft mt-1 tabular-nums flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        <span>{formatRate(profileData.activeStats.obp)}</span>
                        <span className="text-xs text-ink-2 font-normal whitespace-nowrap">({profileData.activeStats.bbk.toFixed(2)})</span>
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">평균자책 ({eraBasis}이닝)</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-brand-soft mt-1 tabular-nums">
                        {profileData.activeStats.era.toFixed(2)}
                      </p>
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">
                          이닝당 주자 <span className="text-slate-600 font-mono">WHIP</span>
                        </p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-white mt-1 tabular-nums">
                        {profileData.activeStats.whip.toFixed(2)}
                      </p>
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">승 - 패 - 세이브</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-emerald-300 mt-1 tabular-nums whitespace-nowrap">
                        {profileData.activeStats.w}-{profileData.activeStats.l}-{profileData.activeStats.sv}
                      </p>
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">소화 이닝 / 탈삼진</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-amber-300 mt-1 tabular-nums flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        <span>{profileData.activeStats.ipDisplay}</span>
                        <span className="text-xs text-ink-2 font-normal whitespace-nowrap">({profileData.activeStats.so}삼진)</span>
                      </p>
                    </div>
                  </>
                )}
              </div>
            </section>
    </>
  );
}
