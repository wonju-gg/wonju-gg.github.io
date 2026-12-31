import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Award, BarChart3, BookOpen, CalendarDays, Clock, Eye, Flame, Medal, MessageSquarePlus, Search, Sparkles, Star, Swords, Trash2, Users, X } from 'lucide-react';
import { computeBatterStats, computePitcherStats, formatInnings, formatRate } from '../domain';
import type { SearchChipItem } from '../searchSuggestions';
import { useSkyAtmosphere } from '../skyAtmosphere';
import { prefetchView } from '../prefetchViews';
import { SCHEDULE_SEASON } from '../schedule';
import { isSeason2027Released } from '../releaseGate';
import SkyBackdrop from './SkyBackdrop';
import { HelpTip, TeamBadge, TierBadge, useDialogA11y } from './Shared';

// ============================================================================
// 공통 크롬: 3단 헤더(상단 스트립 · 검색 행 · 코랄 밑줄 탭) + 히어로 배너 + TOP 리스트 카드
// OP.GG 포켓몬 챔피언스의 레이아웃 문법을 참고해 WONJU.GG 용으로 재구성
// ============================================================================

// 'schedule' 은 하단 내비 5칸(NAV_TABS)에 넣지 않는 독립 화면(A안) — 헤더·홈 카드로만 진입한다
export type AppView = 'leaderboard' | 'records' | 'goldglove' | 'team' | 'profile' | 'compare' | 'schedule';

const NAV_TABS: { id: AppView; label: string; shortLabel: string; icon: typeof BarChart3; emoji?: string }[] = [
  { id: 'leaderboard', label: '티어 랭킹', shortLabel: '랭킹', icon: BarChart3 },
  { id: 'records', label: '역대 기록', shortLabel: '기록', icon: Medal },
  { id: 'goldglove', label: '골든글러브', shortLabel: '골든글러브', icon: Award, emoji: '🥇' },
  { id: 'team', label: '팀 전력', shortLabel: '팀전력', icon: Users },
  { id: 'compare', label: '1:1 비교', shortLabel: '1:1비교', icon: Swords }
];

const HITS_BADGE_URL =
  'https://hits.sh/wonju-gg.github.io.svg?view=today-total&style=flat&label=TODAY%2FALL&color=2E4668&labelColor=121A2B';
const HITS_DASHBOARD_URL = 'https://hits.sh/wonju-gg.github.io/';
// 인기 칩 스트립 오른쪽 끝 페이드 폭(px) — 끝 여백 스페이서(w-7 = 28px)와 같은 폭으로 맞춰
// 끝까지 스크롤하면 마지막 칩이 온전히 보이게 한다.
const FEATURED_CHIPS_EDGE_FADE_PX = 28;
const FEATURED_CHIPS_MASK = `linear-gradient(to right, #000 0, #000 calc(100% - ${FEATURED_CHIPS_EDGE_FADE_PX}px), transparent 100%)`;

export function DailyHitsBadge({ className = 'inline-flex' }: { className?: string } = {}) {
  const [hidden, setHidden] = useState(false);
  const isLocal =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  if (hidden) return null;

  if (isLocal) {
    return (
      <span
        title="배포 환경(wonju-gg.github.io)에서 일별/누적 조회수가 자동 집계됩니다"
        className={`${className} items-center gap-1 px-1.5 py-0.5 rounded bg-card-2 border border-line/70 text-[11px] font-mono text-ink-2 whitespace-nowrap shrink-0`}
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
      className={`${className} items-center shrink-0 hover:opacity-90 transition-opacity`}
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

/** ISO 시각 → KST 'YYYY. MM. DD.' — Intl.toLocaleDateString 은 첫 호출 시 ICU/타임존 초기화로
 *  홈 첫 렌더를 수십 ms 막아서 UTC+9 산술로 같은 형식을 만든다 (한국은 DST 가 없다). */
function formatUpdated(iso: string | null) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const kst = new Date(t + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  return `${y}. ${m}. ${d}.`;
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
  /** 「기록 정정·의견 보내기」 열기 — PC(sm+)는 상단 고정 메뉴, 모바일(<640px)은 최상단 스트립 우측 💬 아이콘 버튼 */
  onOpenFeedback?: () => void;
  /** ★ 내 팀 선택 모달 열기 — 조용한 진입 버튼 1개(선택 팀이 있으면 개수 표시) */
  onOpenMyTeams?: () => void;
  /** 저장된 내 팀 개수(0이면 기본 모습 · 1+이면 골드 강조 + 개수) */
  myTeamCount?: number;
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
  onOpenTeam,
  onOpenFeedback,
  onOpenMyTeams,
  myTeamCount = 0
}: AppHeaderProps) {
  const updated = formatUpdated(lastUpdated);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const suppressSearchOpenRef = useRef(false);

  // 야구장 하늘 배경(2026-12-28) — 티어 랭킹(홈) 활성 시에만 헤더 뒤에 현재 시각 단계 1장 + 비 빗줄기.
  // 다른 탭에서는 조회·렌더하지 않는다(기존 bg 그대로 유지).
  const skyEnabled = activeView === 'leaderboard';
  const sky = useSkyAtmosphere(skyEnabled);
  const showSky = skyEnabled && sky !== null;

  // 모바일(<640px)은 우측 ★ 내 팀 버튼 때문에 검색창이 좁아져 긴 플레이스홀더가 .GG 배지와 겹친다.
  // 640px 미만에서는 짧은 플레이스홀더('선수·팀 검색')를 쓰고 .GG 배지는 숨긴다 — sm+ 는 기존 그대로.
  const [searchIsNarrow, setSearchIsNarrow] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(max-width: 639px)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = () => setSearchIsNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // 검색 패널(드롭다운)이 열려 있을 때 Escape 로 즉시 닫고 검색창으로 포커스를 돌려준다.
  // (다른 모달의 Escape 닫기와 키보드 동작을 맞춘다 — Esc 후 포커스 복귀가 다시 패널을 열지 않도록 1회 억제)
  useEffect(() => {
    if (!searchOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onSearchOpenChange(false);
      const input = searchInputRef.current;
      if (input && document.activeElement !== input) {
        suppressSearchOpenRef.current = true;
        input.focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, onSearchOpenChange]);

  // 2027 시즌 경기일정 자동 오픈 게이트(2027-03-02 00:00 KST) — 오픈 전에는 헤더 `일정` 버튼을 숨긴다
  const scheduleReleased = isSeason2027Released();

  const searchResultRows = useMemo(
    () =>
      searchResults.map((p) => {
        const latest = p.seasons[0];
        let latestSummary = '';
        if (latest && p._directory) {
          // 아직 시즌 파일을 로드하지 않은 디렉터리 선수 — 가짜 .000 스탯 대신 최신 연도만 표기
          latestSummary = String(latest.year);
        } else if (latest) {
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
      {/* 홈 활성 시 1·2단 헤더 뒤에 하늘 배경(이미지 + 다크 페이드 + 빗줄기).
          PC 고정 nav(sm:sticky)는 overflow-hidden 안에 들어가면 sticky 가 깨지므로 이 블록 밖에 그대로 둔다.
          2026-12-29: overflow-hidden 은 헤더 래퍼가 아니라 SkyBackdrop 자체에만 둔다 — 래퍼에 있으면
          검색 드롭다운이 헤더 하단(모바일 152px·PC 158px)에서 잘려 45px만 보였던 P1 버그.
          2026-12-29 (2): `isolate` 만 있고 z-index 가 없어 검색 드롭다운(z-[85])이 이 블록의 쌓임 맥락
          (z-auto)에 갇혀 `★ 내 팀` 카드·하단 5탭 내비(z-40) 뒤로 파묻히던 P0 버그 → `relative z-[60] isolate`.
          본문 카드·하단 내비보다 위, 모달(z-[90]+)보다는 아래. */}
      <div
        data-testid="header-sky-block"
        data-sky-header={showSky ? 'true' : 'false'}
        className={showSky ? 'relative z-[60] isolate sky-header-text-shadow' : undefined}
      >
      {showSky && <SkyBackdrop phase={sky.phase} raining={sky.raining} variant="header" />}
      {/* 1단: 상단 스트립 (iOS standalone black-translucent 상태바·노치 겹침 방지용 safe-top) */}
      <div className={showSky ? 'safe-top border-b border-line/70' : 'safe-top bg-canvas/90 border-b border-line/70'}>
        <div className="max-w-[1500px] mx-auto px-3 sm:px-4 h-11 flex items-center justify-between gap-2 sm:gap-3 text-xs">
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            {/* 치악산 세 봉우리 W 마크(2026-12-30) — 상단 스트립 브랜드 로고. 360px 에서 우측 메뉴와 겹치지 않게 h-5 w-5 + 13.5px 워드마크 */}
            <img
              src="/favicon.svg"
              alt=""
              aria-hidden="true"
              width={24}
              height={24}
              data-testid="header-brand-mark"
              className="h-5 w-5 sm:h-6 sm:w-6 shrink-0 rounded-[5px] sm:rounded-md"
            />
            <span className="text-[13.5px] sm:text-[15px] font-extrabold tracking-tight text-white shrink-0 whitespace-nowrap">
              WONJU<span className="text-gold">.GG</span>
            </span>
            <span className="hidden sm:inline text-ink-3/50">|</span>
            <span className="hidden sm:inline text-ink-2 truncate">원주시 사회인야구 기록실</span>
            <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-md bg-white/[0.06] border border-line text-[11px] font-semibold text-slate-200 shrink-0">
              북원 2부 · 영서 3부
            </span>
          </div>
          <div className="flex items-center gap-1 sm:gap-3 shrink-0 text-ink-3">
            {updated && <span className="hidden sm:inline tabular-nums">데이터 기준 {updated}</span>}
            {/* 모바일(<640px)에서는 헤더 폭이 부족해 로고와 겹치므로 숨기고 푸터에 표시한다 */}
            <DailyHitsBadge className="hidden sm:inline-flex" />
            {scheduleReleased && (
              <button
                id="header-schedule-button"
                onClick={() => onChangeView('schedule')}
                aria-label={`${SCHEDULE_SEASON} 시즌 경기일정 보기`}
                onPointerDown={() => prefetchView('schedule')}
                className={`sm:hidden inline-flex items-center gap-1 min-h-[40px] px-1 sm:px-1.5 touch-manipulation transition-colors whitespace-nowrap ${
                  activeView === 'schedule' ? 'text-gold' : 'text-white/95 hover:text-white'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5 text-gold-soft" aria-hidden="true" />
                일정
              </button>
            )}
            <button
              onClick={onOpenTierGuide}
              className="sm:hidden inline-flex items-center gap-1 min-h-[40px] px-1 sm:px-1.5 text-white/95 hover:text-white touch-manipulation transition-colors whitespace-nowrap"
            >
              <Award className="w-3.5 h-3.5 text-gold-soft" />
              티어 기준
            </button>
            <button
              onClick={onOpenGlossary}
              className="sm:hidden inline-flex items-center gap-1 min-h-[40px] px-1 sm:px-1.5 text-white/95 hover:text-white touch-manipulation transition-colors whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5 text-gold-soft" />
              용어
            </button>
            {/* 모바일(<640px): 플로팅 FAB 대신 최상단 스트립 우측에 작은 💬 아이콘 버튼을 둔다 —
                모든 탭 첫 화면에서 바로 보이고 본문을 가리지 않는다. 360px 폭에서도 넘치지 않게 아이콘 전용(40×40 터치 영역). */}
            {onOpenFeedback && (
              <button
                type="button"
                id="header-feedback-button-mobile"
                data-testid="header-feedback-button-mobile"
                onClick={onOpenFeedback}
                aria-label="기록 정정·의견 보내기"
                title="기록 정정·의견 보내기"
                className="sm:hidden inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-1 text-white/95 hover:text-white touch-manipulation transition-colors"
              >
                <MessageSquarePlus className="w-4 h-4 text-gold-soft" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2단: 로고 + 검색 (+ 인기 검색어 A안: 검색창 아래 상시 1줄 칩) */}
      <div className={showSky ? 'border-b border-line/70' : 'bg-card/80 border-b border-line/70'}>
        <div className="max-w-[1500px] mx-auto px-3 sm:px-4 py-2.5 sm:py-3">
          <div className="relative flex items-center gap-2.5 sm:gap-3">
          <button
            onClick={() => onChangeView('leaderboard')}
            aria-label="WONJU.GG 홈"
            data-testid="header-home-logo"
            className="shrink-0 w-10 h-10 sm:w-11 sm:h-11 rounded-xl overflow-hidden ring-1 ring-white/20 shadow-[0_2px_12px_rgba(216,168,60,0.28)] hover:brightness-110 transition"
          >
            {/* 홈 로고 버튼 = 새 치악산 W 앱 아이콘 (기존 금색 트로피 버튼 교체, 2026-12-30) */}
            <img src="/favicon.svg" alt="" aria-hidden="true" width={44} height={44} className="block w-full h-full" />
          </button>

          {/* 헤더 검색창 균형(2026-12-26): PC 에서 로고 | 검색창(최대 680px) | 우측 버튼을 3단으로 정렬.
              · sm~lg: 남는 공간의 가운데(mx-auto) · xl+: 뷰포트 정중앙에 고정(left-1/2 + translate)
              · 모바일(<640px): 기존 flex 그대로 */}
          {/* z-index(2026-12-27): xl 의 translate 가 쌓임 맥락을 만들어 드롭다운(z-50)이 하단 내비(z-40) 뒤로 가려지던 P0 버그 수정.
              검색 영역을 z-[80] 으로 올려 내비(z-40)보다 위, 모달(z-[90])보다는 아래에 둔다.
              2026-12-29 (2): 모바일(<640px) 검색 드롭다운 풀폭 — 검색 영역은 `sm:relative`(모바일은 static)라서
              드롭다운(absolute)이 한 단계 위 `relative flex` 행 컨테이너 기준으로 펼쳐진다(화면 폭 - 좌우 12px).
              검색 아이콘·지우기 X·.GG 배지는 안쪽 `relative` 래퍼를 기준으로 그대로 배치한다. */}
          <div
            className="z-[80] flex-1 max-w-[520px] sm:relative sm:max-w-[680px] sm:mx-auto xl:absolute xl:left-1/2 xl:top-1/2 xl:mx-0 xl:w-[680px] xl:max-w-[calc(100%-600px)] xl:-translate-x-1/2 xl:-translate-y-1/2"
            ref={searchRef}
          >
            <div className="relative">
            <Search className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-ink-3 absolute left-3.5 sm:left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onFocus={() => {
                if (suppressSearchOpenRef.current) {
                  suppressSearchOpenRef.current = false;
                  return;
                }
                onSearchOpenChange(true);
              }}
              onClick={() => onSearchOpenChange(true)}
              onChange={(e) => {
                onSearchQueryChange(e.target.value);
                onSearchOpenChange(true);
              }}
              onKeyDown={(e) => {
                // Enter → 첫 번째 검색 결과로 바로 이동 (한글 조합 중 Enter 는 무시)
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                const first = searchResults[0];
                if (!first) return;
                e.preventDefault();
                onOpenPlayer(first.id, first.type);
                onSearchOpenChange(false);
              }}
              placeholder={searchIsNarrow ? '선수·팀 검색' : '선수 이름, 팀 검색...'}
              className="w-full h-11 sm:h-12 bg-card-2 border border-line/80 focus:border-gold/70 focus:ring-2 focus:ring-gold/15 rounded-xl pl-10 sm:pl-11 pr-10 sm:pr-20 text-sm text-white placeholder:text-ink-3 outline-none transition-colors"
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
              <span className="hidden sm:block absolute right-3.5 sm:right-4 top-1/2 -translate-y-1/2 text-xs sm:text-sm font-bold text-gold/90 pointer-events-none tracking-tight">
                .GG
              </span>
            )}
            </div>

            {/* 드롭다운 패널 — 모바일(<640px): 행 컨테이너 기준 풀폭(`left-0 right-0 top-full mt-2`) + 화면 높이에 맞춘
                내부 스크롤(`max-h-[calc(100dvh-230px)] overflow-y-auto overscroll-contain`)로 하단 5탭 내비 위에서 잘림 0.
                sm+ : 검색창 기준(`sm:top-auto` = 입력창 바로 아래) · 원래 폭·`overflow-hidden` 그대로. */}
            {searchOpen &&
              searchQuery.trim().length === 0 &&
              (pinnedTeam || recentSearches.length > 0 || featuredSearchChips.length > 0) && (
              <div
                data-testid="search-dropdown-empty"
                className="absolute left-0 right-0 top-full mt-2 sm:top-auto bg-card-2 border border-line rounded-xl shadow-2xl z-[85] divide-y divide-line/60 max-h-[calc(100dvh-230px)] overflow-y-auto overscroll-contain sm:max-h-none sm:overflow-hidden"
              >
                {pinnedTeam && onOpenTeam && (
                  <div className="p-3.5 space-y-2">
                    <span className="text-[11px] font-bold text-amber-300 inline-flex items-center gap-1.5">
                      <Star className="w-3.5 h-3.5 fill-amber-300 text-amber-300" />
                      내 팀
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenTeam(pinnedTeam)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-400/15 border border-amber-400/45 text-xs font-bold text-amber-200 hover:bg-amber-400/25 transition-colors"
                      >
                        <Star className="w-3 h-3 fill-amber-300 text-amber-300" />
                        <span>{pinnedTeam}</span>
                      </button>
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
              <div
                data-testid="search-dropdown-results"
                className="absolute left-0 right-0 top-full mt-2 sm:top-auto bg-card-2 border border-line rounded-xl shadow-2xl z-[85] max-h-[calc(100dvh-230px)] overflow-y-auto overscroll-contain sm:max-h-none sm:overflow-hidden"
              >
                {searchResults.length === 0 ? (
                  <div className="p-4 text-center text-xs text-ink-2">일치하는 선수 또는 팀이 없습니다.</div>
                ) : (
                  <>
                    <div className="divide-y divide-line/70 max-h-80 overflow-y-auto overscroll-contain">
                      {searchResultRows.map(({ p, latest, latestSummary }) => (
                          <button
                            key={`${p.id}-${p.type}`}
                            data-testid="search-result-row"
                            onClick={() => onOpenPlayer(p.id, p.type)}
                            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-white/5 transition-colors text-left"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                                <span className="font-bold text-sm text-white whitespace-nowrap">{p.name}</span>
                                {p.backNumber != null && (
                                  <span className="text-[11px] font-mono text-ink-2 whitespace-nowrap">#{p.backNumber}</span>
                                )}
                                {latestSummary && (
                                  <span className="text-[11px] font-mono text-brand-soft tabular-nums min-w-0 max-w-full break-words">
                                    {latestSummary}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex items-center gap-1.5 min-w-0 max-w-full">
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

          {/* 모바일(<640px): 검색창 오른쪽에 작은 ★ 내 팀 진입 버튼 1개 — 0팀이면 조용한 기본 톤 */}
          {onOpenMyTeams && (
            <button
              type="button"
              id="header-my-teams-button"
              data-testid="header-my-teams-button"
              onClick={onOpenMyTeams}
              aria-label={myTeamCount > 0 ? `내 팀 관리 (${myTeamCount}팀 선택됨)` : '내 팀 선택'}
              className={`sm:hidden shrink-0 inline-flex items-center gap-1 h-11 px-2.5 rounded-xl border text-xs font-extrabold whitespace-nowrap touch-manipulation transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                myTeamCount > 0
                  ? 'border-gold/50 bg-gold/10 text-gold'
                  : 'bg-card-2 border-line/80 text-white hover:border-gold/45 hover:text-white'
              }`}
            >
              <span aria-hidden="true" className={myTeamCount > 0 ? 'text-gold' : 'text-gold-soft'}>★</span>
              내 팀
              {myTeamCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-gold text-[10px] font-black text-slate-950 tabular-nums leading-none">
                  {myTeamCount}
                </span>
              )}
            </button>
          )}

          <div className="hidden sm:flex items-center gap-2 shrink-0 sm:ml-auto">
            {onOpenMyTeams && (
              <button
                type="button"
                id="header-my-teams-button-desktop"
                data-testid="header-my-teams-button-desktop"
                onClick={onOpenMyTeams}
                aria-label={myTeamCount > 0 ? `내 팀 관리 (${myTeamCount}팀 선택됨)` : '내 팀 선택'}
                className={`inline-flex h-11 items-center gap-1.5 px-3 rounded-xl border text-[13px] font-bold whitespace-nowrap transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                  myTeamCount > 0
                    ? 'bg-gold/10 border-gold/50 text-gold'
                    : 'bg-white/[0.05] border-line text-slate-100 hover:bg-white/[0.1] hover:border-gold/45'
                }`}
              >
                <span aria-hidden="true" className={myTeamCount > 0 ? 'text-gold' : 'text-gold-soft'}>★</span>
                내 팀
                {myTeamCount > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-gold text-[10px] font-black text-slate-950 tabular-nums leading-none">
                    {myTeamCount}
                  </span>
                )}
              </button>
            )}
            <button
              onClick={onOpenTierGuide}
              className="inline-flex h-11 items-center gap-1.5 px-4 rounded-xl bg-white/[0.05] border border-line hover:bg-white/[0.1] hover:border-white/20 text-sm font-semibold text-slate-100 transition-colors"
            >
              <Award className="w-4 h-4 text-gold-soft" />
              티어·점수 기준
            </button>
            <button
              onClick={onOpenGlossary}
              className="inline-flex h-11 items-center gap-1.5 px-4 rounded-xl bg-gold hover:brightness-105 text-sm font-bold text-slate-950 shadow-[0_2px_14px_rgba(229,184,75,0.25)] transition"
            >
              <BookOpen className="w-4 h-4" />
              용어 가이드
            </button>
          </div>
          </div>

          {/* 인기 검색어 A안 — 랭킹 홈(leaderboard)에서만 검색창 아래 1줄 가로 스크롤 칩 상시 노출.
              다른 탭(기록·골든글러브·팀 전력·비교·프로필·일정)에서는 숨겨 첫 화면을 +50px 확보한다. */}
          {activeView === 'leaderboard' && featuredSearchChips.length > 0 && (
            <div
              data-testid="featured-search-chips"
              aria-label="인기 검색어"
              // 360px 모바일에서 마지막 칩이 반쯤 잘려 보이지 않게: 오른쪽 끝 28px 페이드 + 끝 여백 스페이서.
              // (스페이서 28px 와 페이드 28px 를 맞춰 끝까지 스크롤하면 마지막 칩은 온전히 보인다)
              style={{ maskImage: FEATURED_CHIPS_MASK, WebkitMaskImage: FEATURED_CHIPS_MASK }}
              className="mt-1.5 sm:mt-2 pl-0 sm:pl-[56px] xl:justify-center xl:pl-0 flex items-center gap-1.5 min-h-[36px] overflow-x-auto no-scrollbar whitespace-nowrap"
            >
              <span className="inline-flex items-center gap-1 shrink-0 text-[11px] font-bold text-gold whitespace-nowrap">
                <Flame className="w-3 h-3" aria-hidden="true" />
                인기
              </span>
              {featuredSearchChips.slice(0, 6).map((item) => (
                <button
                  key={`chip-${item.id}-${item.type}`}
                  type="button"
                  onClick={() => onOpenPlayer(item.id, item.type)}
                  className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-full bg-card-2/70 border border-line hover:border-white/25 hover:bg-white/[0.06] text-[11px] transition-colors whitespace-nowrap shrink-0"
                >
                  <span className="font-semibold text-slate-100">{item.name}</span>
                  {item.tag && <span className="text-[10px] font-mono text-ink-3">{item.tag}</span>}
                </button>
              ))}
              <span aria-hidden="true" data-testid="featured-search-chips-end" className="shrink-0 w-7 h-1" />
            </div>
          )}
        </div>
      </div>
      </div>

      {/* 3단: 메뉴 탭 (선택 탭 골드 2px 인디케이터) — 데스크톱 상단 고정, 모바일은 하단 고정 독만 표시 */}
      <nav className="hidden sm:block sm:sticky sm:top-0 z-40 bg-canvas/95 border-b border-line/80">
        <div className="max-w-[1500px] mx-auto px-4 flex items-stretch gap-6">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeView === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => onChangeView(tab.id)}
                onMouseEnter={() => prefetchView(tab.id)}
                onPointerDown={() => prefetchView(tab.id)}
                className={`relative h-[50px] shrink-0 inline-flex items-center justify-center gap-1.5 px-1 text-sm font-semibold whitespace-nowrap touch-manipulation transition-colors ${
                  active ? 'text-white' : 'text-ink-3 hover:text-slate-100'
                }`}
              >
                {tab.emoji ? (
                  <span className="text-base leading-none shrink-0">{tab.emoji}</span>
                ) : (
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-gold' : ''}`} />
                )}
                <span className="hidden sm:inline">{tab.label}</span>
                {active && <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-gold rounded-t-full" />}
              </button>
            );
          })}
          {/* PC(sm+): 상단 고정 메뉴에 「의견 보내기」를 둔다 (본문·버튼 가림 0 · 모바일은 최상단 스트립 아이콘 버튼) */}
          {onOpenFeedback && (
            <button
              type="button"
              id="header-feedback-button-desktop"
              onClick={onOpenFeedback}
              aria-label="기록 정정·의견 보내기"
              className="ml-auto relative h-[50px] shrink-0 inline-flex items-center justify-center gap-1.5 px-1 text-sm font-semibold whitespace-nowrap transition-colors text-ink-3 hover:text-slate-100"
            >
              <MessageSquarePlus className="w-4 h-4 shrink-0 text-gold-soft" aria-hidden="true" />
              <span>의견 보내기</span>
            </button>
          )}
          {/* A안: 하단 내비 5칸은 그대로, 일정은 데스크톱 상단 메뉴 오른쪽에 컴팩트 버튼으로 진입
              (2027 시즌 경기일정 오픈 게이트: 2027-03-02 00:00 KST 전에는 버튼 자체를 렌더하지 않는다) */}
          {scheduleReleased && (
            <button
              type="button"
              id="header-schedule-button-desktop"
              onClick={() => onChangeView('schedule')}
              onMouseEnter={() => prefetchView('schedule')}
              onPointerDown={() => prefetchView('schedule')}
              aria-label={`${SCHEDULE_SEASON} 시즌 경기일정 보기`}
              className={`${onOpenFeedback ? '' : 'ml-auto '}relative h-[50px] shrink-0 inline-flex items-center justify-center gap-1.5 px-1 text-sm font-semibold whitespace-nowrap transition-colors ${
                activeView === 'schedule' ? 'text-white' : 'text-ink-3 hover:text-slate-100'
              }`}
            >
              <CalendarDays className={`w-4 h-4 shrink-0 ${activeView === 'schedule' ? 'text-gold' : 'text-gold-soft'}`} aria-hidden="true" />
              <span>일정</span>
              {activeView === 'schedule' && (
                <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-gold rounded-t-full" />
              )}
            </button>
          )}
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
  // 플로팅 글래스 내비 (2026-12-24): 바닥에 붙은 풀폭 바 대신 하단 여백 + 둥근 모서리 +
  // 반투명 딥 네이비(rgba(15,23,42,0.88)) + backdrop-blur + 미세 화이트 보더로 네이티브 앱 느낌.
  return (
    <nav
      aria-label="모바일 하단 내비게이션"
      style={{ bottom: 'calc(0.5rem + env(safe-area-inset-bottom, 0px))' }}
      className="sm:hidden fixed left-3 right-3 z-40 rounded-2xl bg-[rgba(15,23,42,0.88)] backdrop-blur-md border border-white/10 shadow-[0_10px_30px_rgba(0,0,0,0.5)] overflow-hidden"
    >
      <div className="grid grid-cols-5 px-1">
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
              onPointerDown={() => prefetchView(tab.id)}
              onMouseEnter={() => prefetchView(tab.id)}
              onTouchStart={() => prefetchView(tab.id)}
              className={`relative h-[56px] inline-flex flex-col items-center justify-center gap-1 text-[11px] font-semibold whitespace-nowrap touch-manipulation transition-colors ${
                active ? 'text-white' : 'text-ink-3 hover:text-slate-100'
              }`}
            >
              {active && <span className="absolute top-0 left-3 right-3 h-[2px] bg-gold rounded-b-full shadow-[0_0_8px_rgba(229,184,75,0.55)]" />}
              {tab.emoji ? (
                <span className={`text-[16px] leading-none ${active ? '' : 'opacity-70 grayscale'}`}>{tab.emoji}</span>
              ) : (
                <Icon className={`w-[18px] h-[18px] ${active ? 'text-gold' : 'text-ink-3'}`} />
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
  subtitleMobile,
  children,
  hideChildrenOnMobile = false,
  compactOnMobile = false,
  compactOnDesktop = false,
  sky = false,
  testId
}: {
  title: string;
  subtitle: string;
  /** 모바일(<640px)에서만 쓰는 짧은 부제(1줄) — 생략하면 subtitle 그대로 */
  subtitleMobile?: string;
  children?: ReactNode;
  /** 모바일(<640px)에서 하단 배지를 숨겨 히어로를 더 슬림하게 (예: 팀 전력) */
  hideChildrenOnMobile?: boolean;
  /** 모바일(<640px)에서 상하 여백을 더 조여 히어로 높이를 줄인다 (기록실 첫 화면 순위 노출용) */
  compactOnMobile?: boolean;
  /** PC(sm+)에서도 상하 여백을 슬림하게 (기록실 등 콘텐츠가 더 빨리 보이게) */
  compactOnDesktop?: boolean;
  /** 히어로 뒤에 실시간 야구장 하늘·빗줄기 배경 (팀 전력) — 100% 실시간 API · 끈 화면은 조회 0 */
  sky?: boolean;
  /** section 에 붙일 data-testid (예: team-sky-banner) */
  testId?: string;
}) {
  // 하늘 배경은 sky 를 켠 화면에서만 조회·렌더한다(다른 화면은 기존 hero-banner 그대로).
  // overflow-hidden 은 이 section 에 두지 않는다 — 내부 드롭다운이 잘리지 않도록 SkyBackdrop 자체에만 건다.
  const skyAtmosphere = useSkyAtmosphere(sky);
  const heroSky = sky ? skyAtmosphere : null;
  return (
    <section
      data-testid={testId}
      data-sky-phase={heroSky?.phase}
      data-sky-rain={heroSky ? (heroSky.raining ? 'true' : 'false') : undefined}
      className={
        heroSky
          ? 'relative isolate sky-header-text-shadow border-b border-line/70 bg-canvas'
          : 'hero-banner border-b border-line/70'
      }
    >
      {heroSky && <SkyBackdrop phase={heroSky.phase} raining={heroSky.raining} variant="banner" compact />}
      {/* 모바일 히어로 슬림화 (2026-12-24): 상하 여백·제목·부제를 컴팩트하게 줄여 첫 화면에 핵심 지표가 더 빨리 올라온다 */}
      <div
        className={`relative max-w-[1500px] mx-auto px-4 ${
          compactOnDesktop ? 'sm:pt-5 sm:pb-6' : 'sm:pt-14 sm:pb-16'
        } ${compactOnMobile ? 'pt-2 pb-2' : 'pt-4 pb-4'}`}
      >
        <h1 className="text-[21px] sm:text-[32px] font-bold text-white tracking-tight leading-tight">{title}</h1>
        {subtitleMobile ? (
          <>
            <p className="sm:hidden mt-1 text-xs text-ink-2 leading-snug">{subtitleMobile}</p>
            <p className="hidden sm:block mt-2.5 text-[15px] text-ink-2 max-w-xl leading-relaxed">{subtitle}</p>
          </>
        ) : (
          <p className="mt-1.5 text-xs sm:text-[15px] sm:mt-2.5 text-ink-2 max-w-xl leading-snug sm:leading-relaxed">{subtitle}</p>
        )}
        {children && (
          <div className={`${hideChildrenOnMobile ? 'hidden sm:flex' : 'flex'} mt-2.5 sm:mt-4 flex-wrap items-center gap-2`}>
            {children}
          </div>
        )}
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
    brand: 'bg-white/[0.07] text-slate-200 ring-1 ring-white/10',
    neutral: 'bg-card-2 text-ink-2 ring-1 ring-white/[0.06]',
    coral: 'bg-gold/15 text-gold-soft ring-1 ring-gold/30',
    emerald: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/25',
    amber: 'bg-gold/15 text-gold-soft ring-1 ring-gold/30'
  }[tone];
  return (
    <span className={`inline-flex items-center h-[22px] px-2.5 rounded-md text-xs font-medium leading-none ${toneCls}`}>
      {children}
    </span>
  );
}

// 랭킹 숫자: 1위만 로얄 골드, 2~3위는 화이트, 이후는 차분한 슬레이트
export function RankNumber({ rank }: { rank: number }) {
  const cls = rank === 1 ? 'text-gold' : rank <= 3 ? 'text-slate-100' : 'text-ink-3';
  return <span className={`inline-block w-7 sm:w-8 text-center text-sm font-bold tabular-nums ${cls}`}>{rank}</span>;
}

export function PlayerAvatar({ player, size = 'md' }: { player: any; size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'w-16 h-16 text-2xl' : 'w-10 h-10 text-sm';
  return (
    <div
      className={`${box} shrink-0 rounded-xl bg-card-2 border border-line flex items-center justify-center font-bold text-slate-100 tabular-nums`}
    >
      {player.backNumber != null ? player.backNumber : '—'}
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
  badgeTip,
  valueLabel,
  rows,
  onOpen,
  tabs,
  activeTab,
  onTabChange,
  kindTabs,
  activeKind,
  onKindChange,
  note
}: {
  title: string;
  badge?: string;
  badgeTip?: string;
  valueLabel: string;
  rows: TopListRow[];
  onOpen: (playerId: string, type?: 'BATTER' | 'PITCHER') => void;
  tabs?: { id: string; label: string }[];
  activeTab?: string;
  onTabChange?: (id: any) => void;
  /** 모바일 통합 카드용 — 타자 TOP 4 | 투수 TOP 4 전환 탭 */
  kindTabs?: { id: string; label: string }[];
  activeKind?: string;
  onKindChange?: (id: string) => void;
  /** 제목 아래 1줄 보조 안내 (예: 통산 보기 선택 중 · TOP 4는 최신 시즌 기준) */
  note?: string;
}) {
  // TOP 카드에서 선수를 탭하면 바로 페이지를 이탈하지 않고 제자리 요약 팝업을 먼저 띄운다.
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const previewRow = previewIndex != null ? rows[previewIndex] ?? null : null;
  const panelRef = useRef<HTMLDivElement>(null);
  const closePreview = () => setPreviewIndex(null);
  useDialogA11y(previewRow !== null, closePreview, panelRef);
  // 티어 배지가 없는 목록(선수 도감 TOP 5 등)은 모바일에서 수치 열을 좁혀 팀명이 잘리지 않게 한다
  const valueColClass = rows.some((r) => r.tier) ? 'w-24 sm:w-28' : 'w-[68px] sm:w-28';

  return (
    <>
      <section className="bg-card rounded-2xl p-4 sm:p-5 flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <h2 className="text-base sm:text-[17px] font-bold text-white tracking-tight whitespace-nowrap">{title}</h2>
          <div className="flex items-center gap-1 shrink-0">
            {badge && (
              <span className="[&>span]:h-5 [&>span]:px-2 [&>span]:text-[12px]">
                <Pill tone="brand">{badge}</Pill>
              </span>
            )}
            {badgeTip && <HelpTip text={badgeTip} label={`${badge || '기준'} 설명`} align="right" />}
          </div>
        </div>

        {note && (
          <p
            data-testid="top4-career-note"
            className="mt-1.5 text-[11px] font-semibold leading-snug text-gold-soft/90"
          >
            {note}
          </p>
        )}

        {kindTabs && kindTabs.length > 0 && onKindChange && (
          <div
            role="tablist"
            aria-label="타자·투수 TOP 4 선택"
            className={`mt-3 grid ${kindTabs.length === 2 ? 'grid-cols-2' : 'grid-cols-3'} bg-card-2/70 border border-line/70 p-1 rounded-xl gap-1`}
          >
            {kindTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeKind === t.id}
                onClick={() => onKindChange(t.id)}
                className={`h-11 px-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                  activeKind === t.id ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        {tabs && tabs.length > 0 && onTabChange && (
          <div className={`${kindTabs ? 'mt-2' : 'mt-3'} grid ${tabs.length === 2 ? 'grid-cols-2' : 'grid-cols-3'} bg-card-2/70 border border-line/70 p-1 rounded-xl gap-1`}>
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onTabChange(t.id)}
                className={`h-11 sm:h-10 px-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                  activeTab === t.id ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        <div className="mt-3 flex items-center h-9 px-3 rounded-lg bg-card-2/70 text-xs text-ink-3">
          <span className="w-7 sm:w-9">순위</span>
          <span className="flex-1">선수</span>
          <span className={`${valueColClass} text-right`}>{valueLabel}</span>
        </div>
        {rows.length === 0 ? (
          <p className="py-8 text-center text-xs text-ink-3">조건에 맞는 기록이 없습니다.</p>
        ) : (
          <ul>
            {rows.map((row, idx) => (
              <li
                key={row.player.id}
                className={
                  idx === 0
                    ? 'gg-row rounded-xl border border-[rgba(229,184,75,0.45)] bg-[rgba(229,184,75,0.06)]'
                    : 'gg-row'
                }
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setPreviewIndex(idx)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setPreviewIndex(idx);
                    }
                  }}
                  className="w-full flex items-center gap-2 px-2 sm:px-3 py-2.5 rounded-md hover:bg-white/[0.04] transition-colors text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60"
                >
                  <RankNumber rank={idx + 1} />
                  <PlayerAvatar player={row.player} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="min-w-0 max-w-full truncate text-sm font-semibold text-white sm:max-w-[104px]">{row.player.name}</span>
                      {row.note && <span className="hidden sm:inline shrink-0 text-[11px] text-ink-3 truncate">{row.note}</span>}
                    </div>
                    <div className="mt-0.5 flex items-center min-w-0">
                      <TeamBadge team={row.team} />
                    </div>
                  </div>
                  <div className={`${valueColClass} shrink-0 flex flex-col items-end justify-center`}>
                    <div className="inline-flex items-center gap-1.5">
                      {row.tier && (
                        <TierBadge tier={row.tier} size="sm" type={row.player?.type === 'PITCHER' ? 'PITCHER' : 'BATTER'} />
                      )}
                      <span className="text-[15px] font-bold text-white tabular-nums">{row.value}</span>
                    </div>
                    {row.subValue && (
                      <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-mono text-ink-3 tabular-nums">
                        {row.subValue}
                        {row.subValue.startsWith('OPS') && (
                          <HelpTip text="OPS = 출루율 + 장타율. 출루와 장타를 한 번에 보여주는 공격력 지표로 높을수록 강한 타자입니다." label="OPS 설명" align="right" />
                        )}
                        {row.subValue.startsWith('ERA') && (
                          <HelpTip text="ERA = 7이닝 기준 평균 자책점. 낮을수록 실점을 적게 내주는 좋은 투수입니다." label="ERA 설명" align="right" />
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {previewRow &&
        (() => {
          const p = previewRow.player;
          const isPitcher = p.type === 'PITCHER';
          const secondaryLabel = previewRow.subValue?.startsWith('ERA') ? 'ERA' : 'OPS';
          const secondaryValue = previewRow.subValue?.replace(/^(OPS|ERA)\s*/, '');
          return (
            <div
              role="presentation"
              onClick={closePreview}
              className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 wgg-fade-in"
            >
              <div
                ref={panelRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-label={`${p.name} 선수 요약`}
                data-testid="top4-preview-modal"
                onClick={(e) => e.stopPropagation()}
                className="bg-card border border-line/80 rounded-2xl w-full max-w-sm p-5 shadow-2xl outline-none space-y-4 wgg-pop-in"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <PlayerAvatar player={p} size="lg" />
                    <div className="min-w-0">
                      <h3 className="text-xl font-bold text-white flex items-baseline gap-1.5 min-w-0">
                        <span className="truncate">{p.name}</span>
                        {p.backNumber != null && (
                          <span className="text-xs font-mono font-semibold text-ink-3 shrink-0">#{p.backNumber}</span>
                        )}
                      </h3>
                      <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                        <TeamBadge team={previewRow.team} />
                        {previewRow.note && (
                          <span className="text-[11px] font-bold text-ink-2">{previewRow.note}</span>
                        )}
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-canvas border border-line text-ink-2">
                          {isPitcher ? '투수' : '타자'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closePreview}
                    aria-label="닫기"
                    className="shrink-0 p-1.5 rounded-lg bg-canvas border border-line hover:bg-white/[0.08] text-ink-2 hover:text-white transition-colors active:scale-[0.98] motion-reduce:active:scale-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {previewRow.tier && (
                    <div className="rounded-xl bg-card-2/80 border border-line/70 px-3 py-3">
                      <p className="text-xs text-ink-3">티어</p>
                      <div className="mt-1.5">
                        <TierBadge tier={previewRow.tier} size="md" type={p.type === 'PITCHER' ? 'PITCHER' : 'BATTER'} />
                      </div>
                    </div>
                  )}
                  <div
                    className={`rounded-xl bg-card-2/80 border border-line/70 px-3 py-3 ${
                      previewRow.tier ? '' : 'col-span-2'
                    }`}
                  >
                    <p className="text-xs text-ink-3">{previewRow.subValue ? 'W-Score' : valueLabel}</p>
                    <p className="mt-1 text-2xl font-bold text-white tabular-nums leading-none tracking-tight">{previewRow.value}</p>
                  </div>
                  {previewRow.subValue && (
                    <div
                      className={`rounded-xl bg-card-2/80 border border-line/70 px-3 py-3 ${
                        previewRow.tier ? 'col-span-2' : ''
                      }`}
                    >
                      <p className="text-xs text-ink-3">{secondaryLabel}</p>
                      <p className="mt-1 text-2xl font-bold text-slate-100 tabular-nums leading-none tracking-tight">
                        {secondaryValue}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    data-testid="top4-preview-open"
                    onClick={() => {
                      const r = previewRow;
                      closePreview();
                      onOpen(r.player.id, r.player.type);
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1 h-11 rounded-xl bg-gold hover:brightness-105 text-sm font-bold text-slate-950 transition cursor-pointer"
                  >
                    선수 도감 보기 →
                  </button>
                  <button
                    type="button"
                    onClick={closePreview}
                    className="h-11 px-4 rounded-xl bg-white/[0.06] border border-line hover:bg-white/[0.1] text-sm font-semibold text-slate-200 hover:text-white transition-colors"
                  >
                    닫기
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </>
  );
}
