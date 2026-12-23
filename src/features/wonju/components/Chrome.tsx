import { useMemo, useState, type ReactNode, type RefObject } from 'react';
import { Award, BarChart3, BookOpen, Clock, Eye, Flame, Medal, Search, Sparkles, Star, Swords, Trash2, Trophy, User, Users, X } from 'lucide-react';
import { computeBatterStats, computePitcherStats, formatInnings, formatRate } from '../domain';
import type { SearchChipItem } from '../searchSuggestions';
import { TeamBadge, TierBadge } from './Shared';

// ============================================================================
// 공통 크롬: 3단 헤더(상단 스트립 · 검색 행 · 코랄 밑줄 탭) + 히어로 배너 + TOP 리스트 카드
// OP.GG 포켓몬 챔피언스의 레이아웃 문법을 참고해 WONJU.GG 용으로 재구성
// ============================================================================

export type AppView = 'leaderboard' | 'records' | 'goldglove' | 'team' | 'profile' | 'compare';

const NAV_TABS: { id: AppView; label: string; shortLabel: string; icon: typeof BarChart3; emoji?: string }[] = [
  { id: 'leaderboard', label: '티어 랭킹', shortLabel: '랭킹', icon: BarChart3 },
  { id: 'records', label: '역대 기록', shortLabel: '기록', icon: Medal },
  { id: 'goldglove', label: '골든글러브', shortLabel: '골든글러브', icon: Award, emoji: '🥇' },
  { id: 'team', label: '팀 전력', shortLabel: '팀전력', icon: Users },
  { id: 'profile', label: '선수 도감', shortLabel: '도감', icon: User },
  { id: 'compare', label: '1:1 비교', shortLabel: '1:1비교', icon: Swords }
];

const HITS_BADGE_URL =
  'https://hits.sh/wonju-gg.github.io.svg?view=today-total&style=flat&label=TODAY%2FALL&color=5383e8&labelColor=282830';
const HITS_DASHBOARD_URL = 'https://hits.sh/wonju-gg.github.io/';

function DailyHitsBadge() {
  const [hidden, setHidden] = useState(false);
  const isLocal =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  if (hidden) return null;

  if (isLocal) {
    return (
      <span
        title="배포 환경(wonju-gg.github.io)에서 일별/누적 조회수가 자동 집계됩니다"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-card-2 border border-line/70 text-[11px] font-mono text-ink-2 whitespace-nowrap shrink-0"
      >
        <Eye className="w-3 h-3 text-brand-soft" />
        오늘/누적
      </span>
    );
  }

  return (
    <a
      href={HITS_DASHBOARD_URL}
      target="_blank"
      rel="noopener noreferrer"
      title="오늘 / 누적 조회수 (클릭하면 일별·월별 방문 통계 대시보드 확인)"
      className="inline-flex items-center shrink-0 hover:opacity-90 transition-opacity"
    >
      <img
        src={HITS_BADGE_URL}
        alt="오늘 / 누적 조회수"
        loading="lazy"
        onError={() => setHidden(true)}
        className="h-[18px] w-auto rounded-[4px] block"
      />
    </a>
  );
}

function formatUpdated(iso: string | null) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
}

type AppHeaderProps = {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  lastUpdated: string | null;
  onOpenGlossary: () => void;
  onOpenTierGuide: () => void;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  searchRef: RefObject<HTMLDivElement | null>;
  searchResults: any[];
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  recentSearches?: SearchChipItem[];
  onRemoveRecentSearch?: (id: string, type: 'BATTER' | 'PITCHER') => void;
  onClearRecentSearches?: () => void;
  featuredSearchChips?: SearchChipItem[];
  relatedSearchChips?: SearchChipItem[];
  pinnedTeam?: string | null;
  recentTeams?: string[];
  onOpenTeam?: (team: string) => void;
};

export function AppHeader({
  activeView,
  onChangeView,
  lastUpdated,
  onOpenGlossary,
  onOpenTierGuide,
  searchQuery,
  onSearchQueryChange,
  searchOpen,
  onSearchOpenChange,
  searchRef,
  searchResults,
  onOpenPlayer,
  recentSearches = [],
  onRemoveRecentSearch,
  onClearRecentSearches,
  featuredSearchChips = [],
  relatedSearchChips = [],
  pinnedTeam,
  recentTeams = [],
  onOpenTeam
}: AppHeaderProps) {
  const updated = formatUpdated(lastUpdated);

  const searchResultRows = useMemo(
    () =>
      searchResults.map((p) => {
        const latest = p.seasons[0];
        let latestSummary = '';
        if (latest) {
          if (p.type === 'BATTER') {
            const st = computeBatterStats([latest]);
            latestSummary = `${latest.year} · 타율 ${formatRate(st.avg)} · OPS ${st.ops.toFixed(3)}`;
          } else {
            const st = computePitcherStats([latest]);
            latestSummary = `${latest.year} · ERA ${st.era.toFixed(2)} · ${formatInnings(st.outs)}이닝`;
          }
        }
        return { p, latest, latestSummary };
      }),
    [searchResults]
  );

  return (
    <>
      {/* 1단: 상단 스트립 */}
      <div className="bg-black/35 border-b border-line/60">
        <div className="max-w-[1240px] mx-auto px-3 sm:px-4 h-10 flex items-center justify-between gap-2 sm:gap-3 text-xs">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <span className="text-sm font-black tracking-tight text-white shrink-0">
              WONJU<span className="text-coral">.GG</span>
            </span>
            <span className="hidden sm:inline text-line">|</span>
            <span className="hidden sm:inline text-ink-2 truncate">원주시 사회인야구 기록실</span>
            <span className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded bg-brand/90 text-[11px] font-bold text-white shrink-0">
              북원 2부 · 영서 3부
            </span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0 text-ink-3">
            {updated && <span className="hidden sm:inline tabular-nums">데이터 기준 {updated}</span>}
            <DailyHitsBadge />
            <button
              onClick={onOpenTierGuide}
              className="sm:hidden inline-flex items-center gap-1 min-h-[36px] px-1.5 text-rose-300 hover:text-white transition-colors whitespace-nowrap"
            >
              <Award className="w-3.5 h-3.5" />
              티어 기준
            </button>
            <button
              onClick={onOpenGlossary}
              className="sm:hidden inline-flex items-center gap-1 min-h-[36px] px-1.5 text-ink-2 hover:text-white transition-colors whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5" />
              용어
            </button>
          </div>
        </div>
      </div>

      {/* 2단: 로고 + 검색 */}
      <div className="bg-card/70 border-b border-line/50">
        <div className="max-w-[1240px] mx-auto px-3 sm:px-4 py-2.5 sm:py-3 flex items-center gap-2.5 sm:gap-3">
          <button
            onClick={() => onChangeView('leaderboard')}
            aria-label="WONJU.GG 홈"
            className="shrink-0 w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-coral via-rose-500 to-brand flex items-center justify-center shadow-lg shadow-coral/20 hover:scale-105 transition-transform"
          >
            <Trophy className="w-5 h-5 text-white" />
          </button>

          <div className="relative flex-1" ref={searchRef}>
            <Search className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-ink-3 absolute left-3.5 sm:left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => onSearchOpenChange(true)}
              onChange={(e) => {
                onSearchQueryChange(e.target.value);
                onSearchOpenChange(true);
              }}
              placeholder="선수 이름, 팀 검색..."
              className="w-full h-11 sm:h-12 bg-card-2 border border-transparent focus:border-brand rounded-lg pl-10 sm:pl-11 pr-16 sm:pr-20 text-sm text-white placeholder:text-ink-3 outline-none transition-colors"
            />
            {searchQuery ? (
              <button
                onClick={() => onSearchQueryChange('')}
                aria-label="검색어 지우기"
                className="absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2 p-1.5 text-ink-3 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <span className="absolute right-3.5 sm:right-4 top-1/2 -translate-y-1/2 text-xs sm:text-sm font-black text-coral/90 pointer-events-none">
                .GG
              </span>
            )}

            {searchOpen &&
              searchQuery.trim().length === 0 &&
              (pinnedTeam || recentTeams.length > 0 || recentSearches.length > 0 || featuredSearchChips.length > 0) && (
              <div className="absolute left-0 right-0 mt-2 bg-card-2 border border-line rounded-xl shadow-2xl overflow-hidden z-50 divide-y divide-line/60">
                {(pinnedTeam || recentTeams.length > 0) && onOpenTeam && (
                  <div className="p-3.5 space-y-2">
                    <span className="text-[11px] font-bold text-amber-300 inline-flex items-center gap-1.5">
                      <Star className="w-3.5 h-3.5 fill-amber-300 text-amber-300" />
                      내 팀 · 최근 본 팀
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {pinnedTeam && (
                        <button
                          type="button"
                          onClick={() => onOpenTeam(pinnedTeam)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-400/15 border border-amber-400/45 text-xs font-bold text-amber-200 hover:bg-amber-400/25 transition-colors"
                        >
                          <Star className="w-3 h-3 fill-amber-300 text-amber-300" />
                          <span>{pinnedTeam}</span>
                        </button>
                      )}
                      {recentTeams
                        .filter((t) => t !== pinnedTeam)
                        .map((t) => (
                          <button
                            key={`header-team-${t}`}
                            type="button"
                            onClick={() => onOpenTeam(t)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-canvas border border-line/80 hover:border-brand/60 text-xs font-bold text-slate-200 hover:text-white transition-colors"
                          >
                            <Users className="w-3 h-3 text-brand-soft" />
                            <span>{t}</span>
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                {recentSearches.length > 0 && (
                  <div className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-ink-2 inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-brand-soft" />
                        최근 검색한 선수
                      </span>
                      {onClearRecentSearches && (
                        <button
                          type="button"
                          onClick={onClearRecentSearches}
                          className="text-[11px] text-ink-3 hover:text-white inline-flex items-center gap-1 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                          전체 삭제
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {recentSearches.map((item) => (
                        <div
                          key={`recent-${item.id}-${item.type}`}
                          className="inline-flex items-center rounded-lg bg-canvas border border-line/80 hover:border-brand/60 transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenPlayer(item.id, item.type)}
                            className="pl-2.5 pr-1.5 py-1.5 text-xs font-bold text-white inline-flex items-center gap-1.5"
                          >
                            <span>{item.name}</span>
                            <span className="text-[11px] font-normal text-ink-3">{item.type === 'BATTER' ? '타' : '투'}</span>
                          </button>
                          {onRemoveRecentSearch && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onRemoveRecentSearch(item.id, item.type);
                              }}
                              aria-label={`${item.name} 최근 검색 삭제`}
                              className="pr-2 pl-1 py-1.5 text-ink-3 hover:text-white"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {featuredSearchChips.length > 0 && (
                  <div className="p-3.5 space-y-2">
                    <span className="text-[11px] font-bold text-amber-300 inline-flex items-center gap-1.5">
                      <Flame className="w-3.5 h-3.5 text-coral" />
                      오늘의 주목 선수
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {featuredSearchChips.map((item) => (
                        <button
                          key={`feat-${item.id}-${item.type}`}
                          type="button"
                          onClick={() => onOpenPlayer(item.id, item.type)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-canvas hover:bg-white/[0.06] border border-line/70 hover:border-coral/50 text-xs transition-colors"
                        >
                          <span className="font-bold text-white">{item.name}</span>
                          {item.tag && <span className="text-[11px] font-mono text-brand-soft">{item.tag}</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {searchOpen && searchQuery.trim().length > 0 && (
              <div className="absolute left-0 right-0 mt-2 bg-card-2 border border-line rounded-xl shadow-2xl overflow-hidden z-50">
                {searchResults.length === 0 ? (
                  <div className="p-4 text-center text-xs text-ink-2">일치하는 선수 또는 팀이 없습니다.</div>
                ) : (
                  <>
                    <div className="divide-y divide-line/70 max-h-80 overflow-y-auto">
                      {searchResultRows.map(({ p, latest, latestSummary }) => (
                          <button
                            key={`${p.id}-${p.type}`}
                            onClick={() => onOpenPlayer(p.id, p.type)}
                            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-white/5 transition-colors text-left"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-sm text-white">{p.name}</span>
                                {p.backNumber != null && (
                                  <span className="text-[11px] font-mono text-ink-2">#{p.backNumber}</span>
                                )}
                                {latestSummary && (
                                  <span className="text-[11px] font-mono text-brand-soft tabular-nums">{latestSummary}</span>
                                )}
                              </div>
                              <div className="mt-1 flex items-center gap-1.5">
                                <TeamBadge team={latest?.team || '팀 미상'} />
                              </div>
                            </div>
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-canvas text-ink-2 border border-line shrink-0">
                              {p.type === 'BATTER' ? '타자' : '투수'}
                            </span>
                          </button>
                      ))}
                    </div>

                    {relatedSearchChips.length > 0 && (
                      <div className="px-4 py-3 bg-canvas/75 border-t border-line/80 space-y-2">
                        <span className="text-[11px] font-bold text-ink-2 inline-flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                          <strong className="text-white">{searchResults[0].name}</strong> 연관 검색어 (닮은꼴 · 같은 팀)
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {relatedSearchChips.map((item) => (
                            <button
                              key={`rel-${item.id}-${item.type}`}
                              type="button"
                              onClick={() => onOpenPlayer(item.id, item.type)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-card-2 hover:bg-white/[0.08] border border-line/70 text-xs transition-colors"
                            >
                              <span className="font-bold text-white">{item.name}</span>
                              {item.tag && <span className="text-[11px] text-cyan-300 font-semibold">{item.tag}</span>}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <button
              onClick={onOpenTierGuide}
              className="inline-flex h-12 items-center gap-1.5 px-4 rounded-lg bg-card-2 border border-line hover:border-coral/60 text-sm font-bold text-white transition"
            >
              <Award className="w-4 h-4 text-coral" />
              티어·점수 기준
            </button>
            <button
              onClick={onOpenGlossary}
              className="inline-flex h-12 items-center gap-1.5 px-4 rounded-lg bg-brand hover:brightness-110 text-sm font-bold text-white transition"
            >
              <BookOpen className="w-4 h-4" />
              용어 가이드
            </button>
          </div>
        </div>
      </div>

      {/* 3단: 메뉴 탭 (코랄 밑줄) — 데스크톱 상단 고정, 모바일은 하단 고정 독만 표시 */}
      <nav className="hidden sm:block sm:sticky sm:top-0 z-40 bg-card border-b border-line/70">
        <div className="max-w-[1240px] mx-auto px-4 flex items-stretch gap-5">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeView === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => onChangeView(tab.id)}
                className={`relative h-[50px] sm:h-[52px] shrink-0 inline-flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 px-0.5 sm:px-1 text-[11px] sm:text-[15px] font-medium whitespace-nowrap transition-colors ${
                  active ? 'text-white' : 'text-ink-2 hover:text-white'
                }`}
              >
                {tab.emoji ? (
                  <span className="text-base leading-none shrink-0">{tab.emoji}</span>
                ) : (
                  <Icon className="w-4 h-4 shrink-0" />
                )}
                <span className="sm:hidden">{tab.shortLabel}</span>
                <span className="hidden sm:inline">{tab.label}</span>
                {active && <span className="absolute left-1.5 right-1.5 sm:left-0 sm:right-0 bottom-0 h-[3px] bg-coral rounded-t" />}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}

export function MobileBottomNav({
  activeView,
  onChangeView
}: {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
}) {
  return (
    <nav
      aria-label="모바일 하단 내비게이션"
      className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-card/95 backdrop-blur-md border-t border-line/80 safe-bottom shadow-[0_-4px_20px_rgba(0,0,0,0.45)]"
    >
      <div className="grid grid-cols-6">
        {NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeView === tab.id;
          return (
            <button
              key={`bottom-${tab.id}`}
              type="button"
              onClick={() => {
                onChangeView(tab.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`relative h-14 inline-flex flex-col items-center justify-center gap-0.5 text-[10px] min-[380px]:text-[11px] font-semibold whitespace-nowrap transition-colors ${
                active ? 'text-white' : 'text-ink-2 hover:text-white'
              }`}
            >
              {active && <span className="absolute top-0 left-2 right-2 h-[2.5px] bg-coral rounded-b" />}
              {tab.emoji ? (
                <span className={`text-[15px] leading-none ${active ? '' : 'opacity-80 grayscale'}`}>{tab.emoji}</span>
              ) : (
                <Icon className={`w-4 h-4 ${active ? 'text-coral' : 'text-ink-2'}`} />
              )}
              <span>{tab.shortLabel}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export function PageHero({
  title,
  subtitle,
  children
}: {
  title: string;
  subtitle: string;
  children?: ReactNode;
}) {
  return (
    <section className="hero-banner border-b border-line/40">
      <div className="max-w-[1240px] mx-auto px-4 pt-9 pb-11 sm:pt-12 sm:pb-14">
        <h1 className="text-2xl sm:text-[28px] font-black text-white tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-ink-2 max-w-xl leading-relaxed">{subtitle}</p>
        {children && <div className="mt-4 flex flex-wrap items-center gap-2">{children}</div>}
      </div>
    </section>
  );
}

export function Pill({
  tone = 'neutral',
  children
}: {
  tone?: 'brand' | 'neutral' | 'coral' | 'emerald' | 'amber';
  children: ReactNode;
}) {
  const toneCls = {
    brand: 'bg-brand/25 text-blue-300',
    neutral: 'bg-card-2 text-ink-2',
    coral: 'bg-coral/20 text-rose-300',
    emerald: 'bg-emerald-500/20 text-emerald-300',
    amber: 'bg-amber-500/20 text-amber-300'
  }[tone];
  return (
    <span className={`inline-flex items-center h-5 px-2 rounded-md text-xs font-medium leading-none ${toneCls}`}>
      {children}
    </span>
  );
}

// OP.GG 순위 숫자: 1~3위는 앰버, 이후는 블루
export function RankNumber({ rank }: { rank: number }) {
  const cls = rank <= 3 ? 'text-amber-400' : 'text-brand-soft';
  return <span className={`inline-block w-8 text-center text-sm font-bold tabular-nums ${cls}`}>{rank}</span>;
}

export function PlayerAvatar({ player, size = 'md' }: { player: any; size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'w-16 h-16 text-xl' : 'w-10 h-10 text-sm';
  return (
    <div
      className={`${box} shrink-0 rounded-md bg-card-2 border border-line/60 flex items-center justify-center font-black text-white`}
    >
      {player.backNumber != null ? player.backNumber : player.name.slice(0, 1)}
    </div>
  );
}

export type TopListRow = {
  player: any;
  team: string;
  value: string;
  subValue?: string;
  tier?: string;
  note?: string;
};

export function TopListCard({
  title,
  badge,
  valueLabel,
  rows,
  onOpen,
  tabs,
  activeTab,
  onTabChange,
  onOpenGuide
}: {
  title: string;
  badge?: string;
  valueLabel: string;
  rows: TopListRow[];
  onOpen: (playerId: string, type?: 'BATTER' | 'PITCHER') => void;
  tabs?: { id: string; label: string }[];
  activeTab?: string;
  onTabChange?: (id: any) => void;
  onOpenGuide?: () => void;
}) {
  return (
    <section className="bg-card rounded-xl p-4 flex flex-col">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-white tracking-tight">{title}</h2>
        <div className="flex items-center gap-1.5 shrink-0">
          {badge && <Pill tone="brand">{badge}</Pill>}
          {onOpenGuide && (
            <button
              type="button"
              onClick={onOpenGuide}
              className="inline-flex items-center gap-1 h-6 px-2 rounded-md bg-card-2 hover:bg-white/[0.08] border border-line/80 text-[11px] font-bold text-ink-2 hover:text-white transition-colors whitespace-nowrap"
            >
              <Award className="w-3 h-3 text-coral" />
              기준표
            </button>
          )}
        </div>
      </div>

      {tabs && tabs.length > 0 && onTabChange && (
        <div className={`mt-2.5 grid ${tabs.length === 2 ? 'grid-cols-2' : 'grid-cols-3'} bg-canvas p-1 rounded-lg gap-1`}>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={`py-1.5 px-2 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                activeTab === t.id ? 'bg-brand text-white shadow-sm' : 'text-ink-2 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      <div className="mt-3 flex items-center h-[30px] px-2 sm:px-3 rounded bg-black/25 text-xs text-ink-2">
        <span className="w-7 sm:w-9">순위</span>
        <span className="flex-1">선수</span>
        <span className="w-24 sm:w-28 text-right">{valueLabel}</span>
      </div>
      {rows.length === 0 ? (
        <p className="py-8 text-center text-xs text-ink-3">조건에 맞는 기록이 없습니다.</p>
      ) : (
        <ul>
          {rows.map((row, idx) => (
            <li key={row.player.id} className="gg-row">
              <button
                onClick={() => onOpen(row.player.id, row.player.type)}
                className="w-full flex items-center gap-2 px-2 sm:px-3 py-2.5 rounded-md hover:bg-white/[0.04] transition-colors text-left"
              >
                <RankNumber rank={idx + 1} />
                <PlayerAvatar player={row.player} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-sm font-semibold text-white shrink-0 max-w-[104px] truncate">{row.player.name}</span>
                    {row.note && <span className="text-[11px] text-ink-3 min-w-0 truncate">{row.note}</span>}
                  </div>
                  <div className="mt-0.5 flex items-center min-w-0">
                    <TeamBadge team={row.team} />
                  </div>
                </div>
                <div className="w-24 sm:w-28 shrink-0 flex flex-col items-end justify-center">
                  <div className="inline-flex items-center gap-1.5">
                    {row.tier && <TierBadge tier={row.tier} size="sm" />}
                    <span className="text-sm font-extrabold text-white tabular-nums">{row.value}</span>
                  </div>
                  {row.subValue && (
                    <span className="mt-0.5 text-[11px] font-mono text-ink-3 tabular-nums">{row.subValue}</span>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
