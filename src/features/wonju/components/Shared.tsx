import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject
} from 'react';
import LEAGUE_RULES from '../../../../config/league-rules.json';
import { TIER_RULE_SUMMARY } from '../constants';
import { OFFICIAL_CAREER_SCOPE, formatBasisDate } from '../basis';
import {
  TIER_META,
  computeArchetype,
  computeBatterStats,
  computePitcherStats,
  formatInnings,
  formatRate,
  type TierGrade
} from '../domain';
import {
  ArrowUpDown,
  Award,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Crown,
  Flame,
  Search,
  X
} from 'lucide-react';

export const TEAM_PALETTE = [
  'bg-sky-500/12 text-sky-300 border-sky-400/30',
  'bg-indigo-500/12 text-indigo-300 border-indigo-400/30',
  'bg-emerald-500/12 text-emerald-300 border-emerald-400/30',
  'bg-amber-500/12 text-amber-300 border-amber-400/30',
  'bg-rose-500/12 text-rose-300 border-rose-400/30',
  'bg-violet-500/12 text-violet-300 border-violet-400/30',
  'bg-cyan-500/12 text-cyan-300 border-cyan-400/30',
  'bg-orange-500/12 text-orange-300 border-orange-400/30'
];

export const LEAGUES_CONFIG = (LEAGUE_RULES.leagues || {}) as Record<
  string,
  { name: string; division: string; playoffTop: number; maxProPlayers: number; excludeProFromAwards: boolean }
>;

export const BATTER_GLOSSARY = [
  { term: '경기', abbr: 'G', desc: '선수가 출전한 총 경기 수입니다.' },
  { term: '타석', abbr: 'PA', desc: '타격하러 들어선 모든 횟수입니다. (볼넷·사구·희생 포함)' },
  { term: '타수', abbr: 'AB', desc: '볼넷·사구·희생타를 빼고 실제 방망이를 휘두른 공식 횟수입니다.' },
  { term: '안타', abbr: 'H', desc: '1루타, 2루타, 3루타, 홈런을 모두 합친 안타 수입니다.' },
  { term: '2루타', abbr: '2B', desc: '한 번의 타격으로 2루까지 진루한 안타입니다.' },
  { term: '3루타', abbr: '3B', desc: '한 번의 타격으로 3루까지 진루한 안타입니다.' },
  { term: '통합 홈런', abbr: 'HR', desc: '장외홈런과 G홈런(그라운드 홈런)을 모두 합산한 공식 시즌·통산 홈런 수입니다.' },
  { term: '장외홈런', abbr: 'OTF HR', desc: '좌월홈·우월홈·중월홈 등 타구가 외야 담장을 직접 넘긴 홈런입니다. (스코어북 실측 연도 구분)' },
  { term: 'G홈런 (그라운드 홈런)', abbr: 'ITPHR', desc: '담장을 넘기지 않고 수비가 공을 처리하는 사이 타자가 홈까지 돌아 득점한 인사이드 더 파크 홈런입니다. (스코어북 G홈·중월G홈·4G)' },
  { term: '총루타', abbr: 'TB', desc: '1루타=1루, 2루타=2루, 3루타=3루, 홈런=4루로 계산해 합친 루타 수입니다. 안타마다 몇 개의 베이스를 밟았는지 점수처럼 더한 값입니다.' },
  { term: '타점', abbr: 'RBI', desc: '내 타격으로 주자가 홈을 밟아 점수가 난 횟수입니다.' },
  { term: '득점', abbr: 'R', desc: '내가 직접 베이스를 돌아 홈을 밟은 점수입니다.' },
  { term: '볼넷', abbr: 'BB', desc: '볼 4개를 골라내 공을 치지 않고 1루로 걸어나간 횟수입니다.' },
  { term: '사구', abbr: 'HBP', desc: '투수가 던진 공에 몸을 맞아 1루로 걸어나간 횟수입니다.' },
  { term: '삼진', abbr: 'SO', desc: '스트라이크 3개를 당해 아웃된 횟수입니다. (낮을수록 좋아요)' },
  { term: '도루', abbr: 'SB', desc: '다음 베이스를 재빨리 훔쳐 진루에 성공한 횟수입니다.' },
  { term: '타율', abbr: 'AVG', desc: '타수 대비 안타 비율입니다. (예: .300 = 10번 쳐서 3안타, 3할)' },
  { term: '출루율', abbr: 'OBP', desc: '안타·볼넷·사구로 살아 나간 비율입니다. (안타+볼넷+사구) ÷ (타수+볼넷+사구+희생플라이)' },
  { term: '장타율', abbr: 'SLG', desc: '타수당 평균 몇 루를 나가는지 보여주는 장타력 지표입니다.' },
  { term: '출루+장타', abbr: 'OPS', desc: '출루율 + 장타율을 합친 종합 공격력! 높을수록 무서운 타자입니다.' },
  { term: '볼삼비', abbr: 'BB/K', desc: '삼진 1개당 골라낸 볼넷 수입니다. 원주 리그 통산 평균은 약 1.1입니다. 1.5 이상이면 눈야구가 좋은 편!' },
  { term: '순장타율', abbr: 'IsoP', desc: '장타율에서 타율을 뺀 값. 안타가 얼마나 멀리 나갔는지(순수 장타력)를 보여줍니다.' },
  { term: '인플레이 타율', abbr: 'BABIP', desc: '홈런·삼진을 제외하고, 그라운드 안에 들어간 타구(땅볼·뜬공·라이너)가 안타가 된 비율입니다. 원주 리그 평균은 약 .436으로 프로 야구(.300~.330)보다 높습니다. 이 평균보다 크게 높으면 운이 따랐을 수 있습니다.' },
  { term: '가중출루율 (추정)', abbr: 'wOBA', desc: '안타 종류(단타·2루타·3루타·홈런)와 볼넷·사구에 서로 다른 가중치를 둔 출루 지표입니다. 원주 리그는 MLB 표준 가중치를 빌려 쓴 추정치입니다.' },
  { term: '조정득점창출력 (추정)', abbr: 'wRC+', desc: '연도·리그(북원/영서) 평균을 100으로 놓고 득점 생산력을 비교합니다. 120이면 평균보다 20% 더 생산적입니다. 리그 기록 기반 추정치이며 수비·주루 상황은 반영하지 않습니다.' },
  { term: 'EB-wOBA (티어 점수 기준)', abbr: 'EB-wOBA', desc: '연도·리그 평균을 보정한 가중출루율(wOBA)을 표본 수로 한 번 더 보정(수축)한 값입니다. 타자 티어 점수(W-Score)는 이 값만으로 매기며, 타점·도루 같은 팀 상황 지표는 제외합니다.' }
];

export const PITCHER_GLOSSARY = [
  { term: '경기', abbr: 'G', desc: '마운드에 올라 공을 던진 등판 횟수입니다.' },
  { term: '승 / 패 / 세 / 홀', abbr: 'W / L / SV / HLD', desc: '승리, 패배, 경기 마무리(세이브), 리드 지키기(홀드) 횟수입니다.' },
  { term: '이닝', abbr: 'IP', desc: '던진 이닝 수입니다. 소수점 .1은 1/3이닝(아웃 1개), .2는 2/3이닝(아웃 2개)입니다.' },
  { term: '피안타', abbr: 'H', desc: '상대 타자에게 맞은 안타 수입니다.' },
  { term: '피홈런', abbr: 'HR', desc: '상대 타자에게 내준 홈런 수입니다.' },
  { term: '실점', abbr: 'R', desc: '수비 실책 등을 모두 포함해 내준 총 점수입니다.' },
  { term: '자책', abbr: 'ER', desc: '수비 실책을 뺀 순수 투수 책임 실점입니다. 평균자책점의 기준이 됩니다.' },
  { term: '볼넷 / 사구', abbr: 'BB / HBP', desc: '볼 4개 또는 몸에 맞는 공으로 타자를 내보낸 횟수입니다.' },
  { term: '탈삼진', abbr: 'SO', desc: '투수가 삼진으로 직접 잡아낸 아웃 수입니다.' },
  { term: '평균자책', abbr: 'ERA', desc: '7이닝(또는 9이닝) 기준 평균 내주는 자책점입니다. 낮을수록 에이스!' },
  { term: '이닝당 주자', abbr: 'WHIP', desc: '1이닝당 안타+볼넷으로 내보낸 평균 주자 수입니다. 낮을수록 안정적!' },
  { term: '9이닝 삼진', abbr: 'K/9', desc: '9이닝을 던진다고 가정했을 때 잡아내는 삼진 개수입니다. (구위 지표)' },
  { term: '7이닝 / 9이닝 삼진', abbr: 'K/7 · K/9', desc: '원주 기본 7이닝 또는 9이닝 기준으로 환산한 탈삼진 수입니다.' },
  { term: '9이닝 볼넷', abbr: 'BB/9', desc: '9이닝당 내주는 볼넷 수입니다. 낮을수록 제구가 좋습니다.' },
  { term: 'FIP (참고)', abbr: 'FIP', desc: '홈런·볼넷·사구·탈삼진만 반영해 연도·리그 평균 ERA로 보정한 참고 지표입니다. 안타·장타 허용은 반영하지 않습니다.' },
  { term: 'ERA− (참고)', abbr: 'ERA−', desc: '연도·리그 평균을 100으로 놓고 내 평균자책을 비교합니다. 70이면 리그 평균보다 실점이 30% 적은 수준입니다.' },
  { term: '삼진−볼넷%', abbr: 'K%−BB%', desc: '상대 타자 대비 탈삼진 비율에서 볼넷 비율을 뺀 값입니다.' },
  { term: '이닝당 / 타자당 투구수', abbr: 'P/IP · P/BF', desc: '1이닝당 또는 상대 타자 1명당 던진 공 개수입니다. 적을수록 투구 효율이 높습니다.' },
  { term: '피안타율 / 피출루율', abbr: 'BAA · OBA', desc: '상대 타자에게 맞은 안타 비율과 출루 허용 비율입니다. 원천 데이터에 희비(SF)가 없으면 희비 미반영 근사치로 표시됩니다.' },
  { term: '인플레이 피안타율', abbr: '피BABIP', desc: '홈런·삼진을 뺀 인플레이 타구가 안타가 된 비율입니다.' },
  { term: '비자책 비율', abbr: '비자책%', desc: '총 실점 중 투수 자책점이 아닌 실점의 비율입니다.' }
];

export const TEAM_GLOSSARY = [
  { term: '티어 점수', abbr: 'W-Score', desc: '타자·투수의 실력을 0~100점으로 바꾼 종합 점수입니다. 50점이 원주 규정 충족 선수 평균이고 높을수록 강합니다. 타자는 EB-wOBA, 투수는 FIP7·ERA7·WHIP·이닝으로 계산합니다.' },
  { term: '보정 가중출루율', abbr: 'EB-wOBA', desc: '연도·리그 평균을 맞춘 가중출루율(wOBA)을 표본 수로 한 번 더 보정한 공격 종합 지표입니다. 타자 티어 점수(W-Score)는 이 값만으로 매기고 타점·도루는 뺍니다.' },
  { term: '골든글러브 점수', abbr: 'GG-Score', desc: '골든글러브 수상자를 가리는 0~100점 종합 점수입니다. 공격(투수는 투구) 점수와 수비 점수(EDRS)를 포지션별 가중치로 합칩니다. 높을수록 좋습니다.' },
  { term: '기대실점 방지 (수비)', abbr: 'EDRS', desc: '그 선수의 수비 덕분에 팀이 아낀 기대 실점입니다. 실책률과 타구 기회를 포지션 평균과 비교해 계산하며, 높을수록 수비가 좋습니다.' },
  { term: '팀 실력 점수', abbr: 'Elo', desc: '체스에서 온 팀 전력 점수입니다. 경기 승패와 상대 팀 수준을 반영해 팀 실력을 하나의 숫자로 나타냅니다. 원주 리그 상위권은 대략 1700대입니다.' },
  { term: '전력 보정 득실', abbr: 'SRS', desc: '경기당 평균 득점−실점을 상대 팀 전력과 경기 수까지 보정한 값입니다. +이면 상대보다 평균적으로 더 많이 이겼다는 뜻입니다.' },
  { term: '피타고리안 기대승률', abbr: '득점^1.83 공식', desc: '득점과 실점만으로 계산한 기대 승률입니다(득점^1.83 ÷ (득점^1.83 + 실점^1.83)). 실제 승률보다 높으면 운이 나빴다고 봅니다.' },
  { term: '리그 백분위', abbr: 'Savant 백분위', desc: '같은 리그 선수들 사이에서의 상대 순위(0~99)입니다. 99가 최상위이며 50이 리그 중간입니다.' },
  { term: '기대 OPS · 기대 타율', abbr: 'xOPS · xAVG', desc: '안타 종류와 타구 질을 반영해 운을 걷어낸 기대 성적입니다. 실제 OPS보다 높으면 다음 시즌 반등을 기대할 수 있습니다.' },
  { term: '머신러닝 예측', abbr: 'ML 전망', desc: '과거 추세·나이·표본을 반영한 통계 모델이 다음 시즌 성적을 예상한 값입니다. 어디까지나 참고용입니다.' },
  { term: '명예 지수', abbr: 'Hall of Fame 0~100', desc: '명예의 전당 순위를 가르는 0~100점입니다. 통산 누적 가치·통산 효율·수상(골든글러브·타이틀)을 합쳐 계산합니다.' },
  { term: '7이닝 기준 수비무관 자책 / 평균자책', abbr: 'FIP7 · ERA7', desc: '원주 리그는 7이닝 경기가 기본이라 모든 투수 지표를 7이닝 기준으로 환산합니다. FIP7은 수비·실책 운을 뺀 실력, ERA7은 실제 자책점입니다.' },
  { term: '실책 출루', abbr: 'ROE', desc: '상대 수비 실책으로 1루에 나간 횟수입니다. 안타로는 인정되지 않습니다.' },
  { term: '삼진율−볼넷율', abbr: 'K%−BB%', desc: '타석에서 삼진을 당한 비율에서 볼넷으로 나간 비율을 뺀 값입니다. +일수록 공을 골라내고 덜 헛치는 선구안이 좋은 타자입니다.' }
];

export function getTeamBadgeClass(team: string) {
  let hash = 0;
  for (let i = 0; i < team.length; i += 1) {
    hash = (hash * 31 + team.charCodeAt(i)) >>> 0;
  }
  return TEAM_PALETTE[hash % TEAM_PALETTE.length];
}

export function getLeagueDivisionBadge(leagueName: string, groupCode?: string) {
  if (groupCode && LEAGUES_CONFIG[groupCode]) {
    return LEAGUES_CONFIG[groupCode].division;
  }
  if (leagueName.includes('북원')) return LEAGUES_CONFIG['37']?.division || '2부';
  if (leagueName.includes('영서')) return LEAGUES_CONFIG['38']?.division || '3부';
  return null;
}

// ============================================================================
// 3-1. 접근성(A11y) · 모바일 터치 공통 유틸
// ============================================================================

/** 모달 공통 동작: 배경 스크롤 잠금(닫힐 때 복원) · Escape 닫기 · 포커스 트랩 · 닫힐 때 포커스 복귀 */
export function useDialogA11y(open: boolean, onClose: () => void, panelRef: RefObject<HTMLElement | null>) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    const prevActive = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';

    const panel = panelRef.current;
    if (panel) {
      panel.focus({ preventScroll: true });
    }

    const focusablesOf = (el: HTMLElement) =>
      Array.from(
        el.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((node) => node.offsetParent !== null);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && panelRef.current) {
        const nodes = focusablesOf(panelRef.current);
        if (nodes.length === 0) {
          e.preventDefault();
          return;
        }
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || active === panelRef.current) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      if (prevActive && typeof prevActive.focus === 'function' && document.contains(prevActive)) {
        prevActive.focus({ preventScroll: true });
      }
    };
  }, [open, panelRef]);
}

/**
 * 마우스 호버 전용 title 툴팁을 모바일(터치)에서도 확인할 수 있게 하는 "?" 버튼 + 팝오버.
 * 팝오버는 position: fixed 로 띄워 표/스크롤 컨테이너 안에서도 잘리지 않게 합니다.
 */
export function HelpTip({
  text,
  label = '설명 보기',
  align = 'center',
  className = '',
  buttonClassName = 'w-7 h-7 -m-1.5',
  dotClassName = 'w-4 h-4 text-[10px]'
}: {
  text: string;
  label?: string;
  align?: 'left' | 'center' | 'right';
  className?: string;
  /** 터치 히트박스(기본 28×28px, -m-1.5로 레이아웃 변동 없음) */
  buttonClassName?: string;
  /** 보이는 원 크기·글자 (기본 16×16px) */
  dotClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);

  // 툴팁·팝오버는 히트박스가 아니라 보이는 동그라미(첫 자식) 기준으로 붙인다.
  const anchorRect = () => {
    const btn = btnRef.current;
    if (!btn) return null;
    const dot = btn.firstElementChild as HTMLElement | null;
    return (dot || btn).getBoundingClientRect();
  };

  const place = () => {
    const r = anchorRect();
    if (!r) return;
    const width = Math.min(260, window.innerWidth - 16);
    let left = r.left + r.width / 2 - width / 2;
    if (align === 'left') left = r.left - 8;
    if (align === 'right') left = r.right - width + 8;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    // 실제 높이는 렌더 직후 useLayoutEffect에서 측정해 위/아래를 다시 결정한다.
    const top = Math.max(8, r.bottom + 6);
    setPos({ top, left, width });
  };

  // 팝오버 실제 높이를 기준으로 하단이 좁으면 위로 반전하고, 화면 밖으로 나가지 않게 보정한다.
  useLayoutEffect(() => {
    if (!open || !pos) return;
    const pop = popRef.current;
    const r = anchorRect();
    if (!r || !pop) return;
    const height = pop.offsetHeight;
    const gap = 6;
    const margin = 8;
    const spaceBelow = window.innerHeight - r.bottom - gap - margin;
    const spaceAbove = r.top - gap - margin;
    let top: number;
    if (spaceBelow >= height) top = r.bottom + gap;
    else if (spaceAbove >= height) top = r.top - gap - height;
    else if (spaceBelow >= spaceAbove) top = window.innerHeight - margin - height;
    else top = margin;
    const maxTop = Math.max(margin, window.innerHeight - margin - height);
    top = Math.max(margin, Math.min(top, maxTop));
    if (Math.abs(top - pos.top) > 0.5) {
      setPos((prev) => (prev ? { ...prev, top } : prev));
    }
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus({ preventScroll: true });
      }
    };
    const close = () => setOpen(false);
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  return (
    <span ref={wrapRef} className={`relative inline-flex align-middle ${className}`}>
      <button
        ref={btnRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        title={text}
        // 정렬 헤더(th)·행(tr) 안에 들어간 ? 버튼: 포인터·키 이벤트를 부모 클릭 핸들러로 절대 전파하지 않는다.
        onClick={(e) => {
          e.stopPropagation();
          if (!open) place();
          setOpen((v) => !v);
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // 부모 th/tr/div 의 Enter·Space 핸들러로 전파되지 않게 막는다
          if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
        }}
        className={`group/tip inline-flex items-center justify-center rounded-full shrink-0 transition-colors ${buttonClassName}`}
      >
        <span
          aria-hidden="true"
          className={`inline-flex items-center justify-center rounded-full bg-card-2 group-hover/tip:bg-white/10 border border-line/80 font-black text-ink-2 group-hover/tip:text-white leading-none pointer-events-none transition-colors ${dotClassName}`}
        >
          ?
        </span>
      </button>
      {open && pos && (
        <span
          ref={popRef}
          role="tooltip"
          style={{ position: 'fixed', top: pos.top, left: pos.left, width: pos.width }}
          className="z-[70] rounded-lg bg-card-2 border border-line px-2.5 py-2 text-[11px] font-medium text-slate-200 shadow-2xl leading-relaxed normal-case tracking-normal whitespace-normal text-left"
        >
          {text}
        </span>
      )}
    </span>
  );
}

/** 학술·모델 검증 용어를 접어 두는 "분석 방법론" <details> 영역 */
export function MethodologyDetails({
  children,
  summary = '분석 방법론',
  className = ''
}: {
  children: ReactNode;
  summary?: string;
  className?: string;
}) {
  return (
    <details className={`group rounded-xl border border-line/70 bg-canvas/60 text-[11px] text-ink-2 ${className}`}>
      <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden px-3 py-2 inline-flex items-center gap-1.5 font-bold text-ink-2 hover:text-white transition-colors">
        <BookOpen className="w-3.5 h-3.5 text-brand-soft shrink-0" />
        {summary}
        <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
      </summary>
      <div className="px-3.5 pb-3 pt-2 border-t border-line/50 space-y-1.5 leading-relaxed">{children}</div>
    </details>
  );
}

/**
 * 원주 리그 통산 범위 · 기준일 1줄 각주.
 * 긴 사설 없이 "무엇을 합산했는지(정규리그/PO)"와 "언제 기준인지"만 초슬림으로 표시한다.
 *
 * 구분자 `·` 줄바꿈 처리(2026-12-27):
 *   · 모바일(<md): `·` 를 숨기고 덩어리마다 한 줄로 쌓아 — 줄 앞/줄 끝에 `·` 가 매달리지 않는다.
 *   · md+      : 한 줄에 `·` 구분자로 이어 붙이고, 폭이 모자라면 덩어리 단위로만 줄바꿈한다.
 */
export function OfficialBasisNote({
  scope = OFFICIAL_CAREER_SCOPE,
  label = '원주 리그 통산',
  extra,
  basisDate,
  className = ''
}: {
  scope?: string;
  /** 앞머리 기준 이름 — 기본 '원주 리그 통산'. 특정 시즌 화면에선 '2026 시즌' 처럼 바꿔 통산 배너가 섞이지 않게 한다 */
  label?: string;
  extra?: string;
  basisDate?: string | null;
  className?: string;
}) {
  const date = formatBasisDate(basisDate);
  const split = (s: string) => s.split('·').map((part) => part.trim()).filter(Boolean);
  const parts = split(scope);
  const [first, ...rest] = parts.length ? parts : [scope];
  const tail = [...rest, ...(extra ? split(extra) : []), ...(date ? [`기준일 ${date}`] : [])];
  return (
    <p
      data-testid="official-basis-note"
      className={`rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-2.5 py-1.5 text-[11px] leading-snug text-ink-2 ${className}`}
    >
      <span className="block md:inline">
        <strong className="font-extrabold text-amber-200">{label}</strong> = {first}
      </span>
      {tail.map((part, i) => (
        <Fragment key={i}>
          <span aria-hidden="true" className="hidden md:inline text-ink-3/60"> · </span>
          <span className="block md:inline">{part}</span>
        </Fragment>
      ))}
    </p>
  );
}

/** 클릭 가능한 <tr>/<div>/<th> 에 붙이는 키보드(Enter·Space) + role="button" 공통 props */
export function rowActivateProps(onActivate: () => void, ariaLabel?: string) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    'aria-label': ariaLabel,
    onClick: onActivate,
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onActivate();
      }
    }
  };
}

// ============================================================================
// 4. 공통 UI 컴포넌트 (배지, 정렬 헤더, 용어 모달, 고속 검색 피커)
// ============================================================================

export function TierBadge({
  tier,
  size = 'md',
  type
}: {
  tier: string;
  size?: 'sm' | 'md' | 'lg';
  /** 현재 화면의 포지션(타자/투수) — 지정하면 툴팁 설명을 그 포지션 문구로 맞춘다. */
  type?: 'BATTER' | 'PITCHER';
}) {
  const sizeClass =
    size === 'lg'
      ? 'px-3 py-1 text-sm font-extrabold tracking-wide'
      : size === 'sm'
      ? 'px-2 py-0.5 text-[11px] font-extrabold tracking-wide'
      : 'px-2.5 py-0.5 text-xs font-extrabold tracking-wide';

  const meta = TIER_META[(tier as TierGrade) || 'UNRANKED'] || TIER_META.UNRANKED;
  const desc =
    type === 'PITCHER'
      ? meta.descPitcher ?? meta.desc
      : type === 'BATTER'
      ? meta.descBatter ?? meta.desc
      : meta.desc;
  const tip = `${tier} (${meta.title}) · ${desc}`;

  if (tier === 'S+') {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#F3DA96] via-[#E5B84B] to-[#C49637] text-slate-950 ring-1 ring-white/25 shadow-[0_0_14px_rgba(229,184,75,0.28)] whitespace-nowrap ${sizeClass}`}
        title={tip}
      >
        <Flame className={size === 'lg' ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
        S+
      </span>
    );
  }
  if (tier === 'S') {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full bg-gold/15 text-gold-soft border border-gold/40 whitespace-nowrap ${sizeClass}`}
        title={tip}
      >
        <Crown className={size === 'lg' ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
        S
      </span>
    );
  }
  if (tier === 'A+') {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full bg-cyan-400/10 text-cyan-300 border border-cyan-400/30 whitespace-nowrap ${sizeClass}`}
        title={tip}
      >
        A+
      </span>
    );
  }
  if (tier === 'A') {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full bg-white/[0.06] text-slate-200 border border-white/15 whitespace-nowrap ${sizeClass}`}
        title={tip}
      >
        A
      </span>
    );
  }
  if (tier === 'B+') {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-400/30 whitespace-nowrap ${sizeClass}`}
        title={tip}
      >
        B+
      </span>
    );
  }
  if (tier === 'B') {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full bg-teal-500/10 text-teal-300 border border-teal-400/25 whitespace-nowrap ${sizeClass}`}
        title={tip}
      >
        B
      </span>
    );
  }
  if (tier === 'C') {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full bg-white/[0.04] text-ink-3 border border-white/10 whitespace-nowrap ${sizeClass}`}
        title={tip}
      >
        C
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full bg-slate-900/75 text-slate-400 border border-line whitespace-nowrap ${sizeClass}`}
      title={tip}
    >
      미달
    </span>
  );
}

export function ArchetypeChip({ type, stats }: { type: 'BATTER' | 'PITCHER'; stats: any }) {
  const { label, cls } = computeArchetype(type, stats);
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold border whitespace-nowrap ${cls}`}>
      {label}
    </span>
  );
}

export function TeamBadge({ team }: { team: string }) {
  return (
    <span
      title={team}
      className={`inline-flex items-center max-w-full min-w-0 px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${getTeamBadgeClass(team)}`}
    >
      <span className="truncate">{team}</span>
    </span>
  );
}

export function EraAwardBadge({ tip }: { tip?: string } = {}) {
  return (
    <span
      title={
        tip ||
        '정규리그 규정이닝(팀 정식경기×2) 및 리그 정식경기 1/2 이상 등판 요건을 채운 투수 중 평균자책 1위 — 원주시야구소프트볼협회 방어율상(제10조 4항 ③) 기준'
      }
      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-400/12 text-amber-300 border border-amber-400/30 text-[11px] font-bold whitespace-nowrap"
    >
      <Award className="w-2.5 h-2.5" />
      평균자책 1위
    </span>
  );
}

export function DivisionChip({ league, groupCode }: { league: string; groupCode?: string }) {
  const division = getLeagueDivisionBadge(league, groupCode);
  const isBukwon = league.includes('북원') || groupCode === '37';
  const isYeongseo = league.includes('영서') || groupCode === '38';

  const style = isBukwon
    ? 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30'
    : isYeongseo
    ? 'bg-teal-500/15 text-teal-300 border-teal-400/30'
    : 'bg-slate-800/70 text-slate-400 border-line/60';

  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${style}`}>
      <span>{league}</span>
      {division && <span className="opacity-80 text-[11px]">· {division}</span>}
    </span>
  );
}

// 초보자 친화적 2단 테이블 헤더 (한글 메인 + 아주 작은 영문 보조 + 호버 설명)
export function StatTh({
  label,
  sub,
  tip,
  sortKey,
  sortConfig,
  onSort,
  align = 'right',
  className = '',
  dense = false
}: {
  label: string;
  sub?: string;
  tip?: string;
  sortKey: string;
  sortConfig: { key: string; dir: string };
  onSort: (key: string) => void;
  align?: 'left' | 'center' | 'right';
  className?: string;
  /** PC 넓은 표(상세·세이버)용 촘촘 모드 — 셀 좌우 여백·도움말·정렬 화살표를 줄여 1440px 가로 스크롤을 없앤다 */
  dense?: boolean;
}) {
  const alignCls =
    align === 'center' ? 'text-center' : align === 'left' ? 'text-left' : 'text-right';
  const flexAlign =
    align === 'center' ? 'justify-center' : align === 'left' ? 'justify-start' : 'justify-end';
  const isActive = sortConfig.key === sortKey;
  // 정렬 전환은 즉시(transition-colors 없음): 150ms 색 페이드 중에는 방금 누른 열과 이전 열이
  // 동시에 골드로 물들어 "두 열이 섞여 보이는" 버그가 있었다(2026-12-31). 활성 1열만 골드, 나머지는 투명.
  return (
    <th
      {...rowActivateProps(() => onSort(sortKey), tip ? `${label} 정렬 · ${tip}` : `${label} 정렬`)}
      title={tip}
      aria-sort={isActive ? (sortConfig.dir === 'desc' ? 'descending' : 'ascending') : 'none'}
      className={`py-2 px-2 sm:py-2.5 cursor-pointer hover:text-white select-none whitespace-nowrap focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-gold ${alignCls} ${
        dense ? 'sm:px-1 sm:py-2' : 'sm:px-2.5'
      } ${
        isActive ? 'text-white bg-gold/10 shadow-[inset_0_-2px_0_0_#e5b84b]' : 'text-slate-300 bg-transparent'
      } ${className}`}
    >
      {/* 정렬 클릭 영역 ↔ ? 도움말 영역 분리(2026-12-27):
          · ? 버튼은 왼쪽 음수 마진(-ml-2) 대신 보이는 동그라미를 오른쪽 정렬(ml-auto)해 글자·화살표와 겹치지 않는다.
          · 글자(span)와 정렬 화살표에 relative z-10 → 겹치는 몇 px 구간도 항상 '정렬'로 동작한다. */}
      <div className={`inline-flex items-center ${dense ? 'gap-0' : 'gap-1'} ${flexAlign}`}>
        <span className={`relative z-10 text-[11px] font-bold ${tip ? 'border-b border-dotted border-slate-600' : ''}`}>
          {label}
        </span>
        {tip &&
          (dense ? (
            <HelpTip
              text={tip}
              label={`${label} 지표 설명`}
              buttonClassName="w-5 h-5 -my-1 -ml-2"
              dotClassName="w-3 h-3 text-[9px] ml-auto"
            />
          ) : (
            <HelpTip
              text={tip}
              label={`${label} 지표 설명`}
              buttonClassName="w-7 h-7 -my-1.5 -ml-2"
              dotClassName="w-4 h-4 text-[10px] ml-auto"
            />
          ))}
        {isActive ? (
          sortConfig.dir === 'desc' ? (
            <ChevronDown className="relative z-10 w-3.5 h-3.5 text-gold" />
          ) : (
            <ChevronUp className="relative z-10 w-3.5 h-3.5 text-gold" />
          )
        ) : dense ? null : (
          <ArrowUpDown className="relative z-10 w-2.5 h-2.5 text-slate-600" />
        )}
      </div>
      {sub && <div className="text-[11px] font-mono text-slate-400 font-medium leading-tight mt-0.5">{sub}</div>}
    </th>
  );
}

// 초보 야구인을 위한 용어 사전 모달
export function GlossaryModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<'BATTER' | 'PITCHER' | 'TEAM'>('BATTER');
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogA11y(open, onClose, panelRef);
  if (!open) return null;

  const list = tab === 'BATTER' ? BATTER_GLOSSARY : tab === 'PITCHER' ? PITCHER_GLOSSARY : TEAM_GLOSSARY;

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 wgg-fade-in"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="glossary-modal-title"
        tabIndex={-1}
        className="w-full max-w-2xl max-h-[85vh] bg-card border border-line/80 rounded-2xl shadow-2xl flex flex-col overflow-hidden outline-none wgg-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-line flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/[0.05] border border-line flex items-center justify-center">
              <BookOpen className="w-4 h-4 text-gold-soft" />
            </div>
            <div>
              <h2 id="glossary-modal-title" className="text-base font-bold text-white">초보자 야구 기록 용어 가이드</h2>
              <p className="text-[11px] text-slate-400">어려운 영어 약어 없이 쉽게 읽는 스탯 설명입니다.</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-card-2 transition-colors active:scale-[0.98] motion-reduce:active:scale-100"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 pb-3 border-b border-line/70 flex flex-wrap items-center gap-2">
          <button
            onClick={() => setTab('BATTER')}
            className={`h-10 px-3.5 rounded-xl text-sm font-semibold whitespace-nowrap transition-colors ${
              tab === 'BATTER' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'bg-card-2 text-slate-400 hover:text-white'
            }`}
          >
            타자 기록 용어
          </button>
          <button
            onClick={() => setTab('PITCHER')}
            className={`h-10 px-3.5 rounded-xl text-sm font-semibold whitespace-nowrap transition-colors ${
              tab === 'PITCHER' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'bg-card-2 text-slate-400 hover:text-white'
            }`}
          >
            투수 기록 용어
          </button>
          <button
            onClick={() => setTab('TEAM')}
            className={`h-10 px-3.5 rounded-xl text-sm font-semibold whitespace-nowrap transition-colors ${
              tab === 'TEAM' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'bg-card-2 text-slate-400 hover:text-white'
            }`}
          >
            팀·수상·예측 용어
          </button>
        </div>

        <div className="p-5 overflow-y-auto overscroll-contain grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {list.map((item) => (
            <div key={item.term} className="bg-card-2/70 border border-line/70 rounded-xl p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white">{item.term}</span>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-ink-3">
                  {item.abbr}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-ink-2 leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// 대용량 선수 목록용 고속 검색 콤보박스
export function PlayerSearchSelect({
  players,
  selectedId,
  onSelect,
  accent = 'blue',
  placeholder = '선수 이름 또는 팀 검색...',
  period
}: {
  players: any[];
  selectedId: string;
  onSelect: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  accent?: 'blue' | 'rose';
  placeholder?: string;
  /** 비교 기간('2026' | 'ALL') — 주면 그 기간 기록이 있는 선수만 후보로 보여주고 요약도 그 기간 기준으로 쓴다 */
  period?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);

  const seasonFor = (p: any) => {
    if (period && period !== 'ALL') {
      return (p.seasons || []).find((s: any) => String(s.year) === period) || p.seasons?.[0] || null;
    }
    return p.seasons?.[0] || null;
  };
  const hasPeriodSeason = (p: any) =>
    !period || period === 'ALL' ? true : (p.seasons || []).some((s: any) => String(s.year) === period);

  const selected = useMemo(
    () => (selectedId ? players.find((p) => p.id === selectedId) || null : null),
    [players, selectedId]
  );

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  // 후보 드롭다운이 열려 있을 때 Esc 로 즉시 닫기 (1:1 비교 선수 A/B 후보 등)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = period && period !== 'ALL' ? players.filter(hasPeriodSeason) : players;
    if (!q) return pool.slice(0, 20);
    return pool
      .filter((p) => {
        const team = seasonFor(p)?.team || '';
        return (
          p.name.toLowerCase().includes(q) ||
          team.toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q) ||
          (p.backNumber != null && String(p.backNumber) === q)
        );
      })
      .slice(0, 20);
  }, [players, query, period]);

  const borderFocus = accent === 'rose' ? 'focus-within:border-rose-400' : 'focus-within:border-brand';

  return (
    <div ref={wrapperRef} className="relative">
      <div
        onClick={() => setOpen(true)}
        className={`flex items-center gap-2 bg-canvas border border-line ${borderFocus} rounded-xl px-3 py-2.5 cursor-text transition-colors`}
      >
        <Search className="w-4 h-4 text-slate-400 shrink-0" />
        <input
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-label={placeholder}
          value={open ? query : selected ? `${selected.name} — ${seasonFor(selected)?.team || ''}` : ''}
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full min-w-0 bg-transparent text-xs sm:text-sm font-bold text-white placeholder:text-slate-400 outline-none truncate"
        />
        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
      </div>

      {open && (
        <div className="absolute left-0 right-0 mt-2 max-h-72 overflow-y-auto overscroll-contain bg-card-2 border border-line/80 rounded-xl shadow-2xl z-50 divide-y divide-line/70">
          {filtered.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-400">검색 결과가 없습니다.</div>
          ) : (
            filtered.map((p) => {
              const latest = seasonFor(p);
              let latestSummary = '';
              // 디렉터리 항목(아직 시즌 파일을 로드하지 않은 선수)은 가짜 .000 스탯을 보여주지 않는다
              if (latest && !p._directory) {
                if (p.type === 'BATTER') {
                  const st = computeBatterStats([latest]);
                  latestSummary = `${latest.year} · 타율 ${formatRate(st.avg)} · OPS ${st.ops.toFixed(3)}`;
                } else {
                  const st = computePitcherStats([latest]);
                  latestSummary = `${latest.year} · ERA ${st.era.toFixed(2)} · ${formatInnings(st.outs)}이닝`;
                }
              }
              return (
                <button
                  key={`${p.id}-${p.type}`}
                  type="button"
                  data-testid="player-search-row"
                  onClick={() => {
                    onSelect(p.id, p.type);
                    setOpen(false);
                    setQuery('');
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-800/70 transition-colors text-left"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                      <span className="text-sm font-bold text-white whitespace-nowrap">{p.name}</span>
                      {p.backNumber != null && (
                        <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap">#{p.backNumber}</span>
                      )}
                      <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-canvas text-slate-300 border border-line whitespace-nowrap">
                        {p.type === 'BATTER' ? '타자' : '투수'}
                      </span>
                      {latestSummary && (
                        <span className="text-[11px] font-mono text-brand-soft tabular-nums min-w-0 max-w-full break-words">
                          {latestSummary}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 min-w-0 max-w-full">
                      <TeamBadge team={latest?.team || '팀 미상'} />
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

export function TierGuideModal({
  open,
  onClose,
  position
}: {
  open: boolean;
  onClose: () => void;
  /** 지금 보고 있는 포지션 — 지정하면 그 포지션 설명을 먼저 보여 준다. */
  position?: 'BATTER' | 'PITCHER';
}) {
  const [totalGames, setTotalGames] = useState(16);
  const [forfeitGames, setForfeitGames] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogA11y(open, onClose, panelRef);
  if (!open) return null;

  const bt = TIER_RULE_SUMMARY.batter.thresholds as Record<string, number>;
  const pt = TIER_RULE_SUMMARY.pitcher as unknown as Record<string, number>;
  const ptT = TIER_RULE_SUMMARY.pitcher.thresholds as Record<string, number>;

  const safeTotal = Math.max(1, Math.min(40, Number(totalGames) || 0));
  const safeForfeit = Math.max(0, Math.min(safeTotal - 1, Number(forfeitGames) || 0));
  const officialGames = safeTotal - safeForfeit;
  const reqPa = officialGames * (LEAGUE_RULES.gameRules.qualifiedMultiplier || 2);
  const reqIp = officialGames * (LEAGUE_RULES.gameRules.qualifiedMultiplier || 2);
  const minPitchAppearances = Math.floor(officialGames * (LEAGUE_RULES.gameRules.eraMinAppearanceRatio || 0.5));
  const playoffDivisor = LEAGUE_RULES.gameRules.playoffMinGameDivisor || 3;
  const minPlayoffGamesCeil = Math.ceil(officialGames / playoffDivisor);
  const minPlayoffGamesFloor = Math.floor(officialGames / playoffDivisor);
  const hasPlayoffRoundingGap = officialGames % playoffDivisor !== 0;

  const batterWeights = [
    {
      name: 'EB-wOBA (개인 득점 기여도)',
      weight: '100%',
      avg: '시즌 .464 · 통산 .454',
      desc: '단타·2루타·3루타·홈런·볼넷·사구에 실제 득점 가치를 매긴 wOBA(출루·장타·선구안)를 연도·리그 평균으로 보정하고, 표본이 적으면 평균으로 수축한 값'
    },
    {
      name: 'wOBA 선형 가중치',
      weight: '원주 실측',
      avg: '1B .89 · 2B 1.27 · 3B 1.62 · HR 2.10 · BB .69 · HBP .72',
      desc: '안타 종류와 볼넷·사구마다 득점 가치를 다르게 주는 정석 가중치 (분모 = 타수+볼넷−고의사구+희생플라이+사구)'
    },
    {
      name: '연도·리그 보정',
      weight: '보정',
      avg: '2008~2026 전체 평균 wOBA .439',
      desc: '매 시즌·북원/영서 평균 wOBA와의 차이를 원주 전체 평균 기준으로 환산해 시대·리그 차이를 맞춥니다.'
    },
    {
      name: '제외: 타점(RBI) · 도루(SB)',
      weight: '0%',
      avg: '팀 상황 지표',
      desc: '타점은 앞 타자 출루 운, 도루는 팀 전술·상대 투수 운이 섞입니다. 순수 개인 득점 기여도에서 빼고 참고 지표로만 표시합니다.'
    }
  ];

  const pitcherWeights = [
    { name: '수비무관 자책 (FIP7)', weight: '45%', avg: '시즌 7.67 · 통산 8.35', desc: '홈런·볼넷·사구·삼진만으로 계산한 7이닝 환산 실력 (수비·실책 운 제거)' },
    { name: '평균자책 (ERA7)', weight: '30%', avg: '시즌 7.75 · 통산 9.46', desc: '7이닝 기준 실제 자책점 (낮을수록 우수)' },
    { name: '이닝당 주자 (WHIP)', weight: '15%', avg: '시즌 2.36 · 통산 2.70', desc: '이닝당 안타+볼넷 허용 억제력 (낮을수록 우수)' },
    { name: '이닝 소화', weight: '10%', avg: '시즌 3.58 · 통산 2.74이닝/경기', desc: '경기당 투구 이닝 — 경기를 길게 책임지는 체력' },
    { name: '제외: 승패(승률·세이브·홀드)', weight: '0%', avg: '팀 타선 운', desc: '잘 던져도 팀이 못 치면 패전이라 승패는 뺍니다. K/9·BB/9는 FIP7 안에 이미 들어 있어 중복 채점하지 않습니다.' }
  ];

  const tierRows = [
    { tier: 'S+' as TierGrade, cut: `${bt['S+']}점+`, cutP: `${ptT['S+']}점+`, cls: 'text-rose-300' },
    { tier: 'S' as TierGrade, cut: `${bt.S}점+`, cutP: `${ptT.S}점+`, cls: 'text-amber-300' },
    { tier: 'A+' as TierGrade, cut: `${bt['A+']}점+`, cutP: `${ptT['A+']}점+`, cls: 'text-cyan-300' },
    { tier: 'A' as TierGrade, cut: `${bt.A}점+`, cutP: `${ptT.A}점+`, cls: 'text-brand-soft' },
    { tier: 'B+' as TierGrade, cut: `${bt['B+']}점+`, cutP: `${ptT['B+']}점+`, cls: 'text-emerald-300' },
    { tier: 'B' as TierGrade, cut: `${bt.B}점+`, cutP: `${ptT.B}점+`, cls: 'text-teal-300' },
    { tier: 'C' as TierGrade, cut: `${bt.B}점 미만`, cutP: `${ptT.B}점 미만`, cls: 'text-slate-300' }
  ];

  const detailWeightRows = [
    { key: 'batter', title: '타자 상세 — EB-wOBA (100%)', tone: 'text-amber-300', rows: batterWeights },
    { key: 'pitcher', title: '투수 상세 — 정석 투수 공식', tone: 'text-emerald-300', rows: pitcherWeights }
  ];

  // 지금 보는 포지션(타자/투수) 설명을 앞에 배치 — 투수 화면에서 안내를 열었을 때 타자 설명이 먼저 나오지 않게
  const batterScoreCard = (
    <div key="score-batter" className="bg-card rounded-lg p-3 border border-amber-400/25">
      <p className="text-[12px] font-bold text-amber-300">타자 · 개인 타격 실력</p>
      <p className="text-[11px] text-ink-2 leading-relaxed mt-1">
        안타·장타·볼넷·사구로 만든 <strong className="text-white">순수 출루·장타력(EB-wOBA)</strong>만 봅니다.
      </p>
      <p className="text-[11px] text-ink-3 leading-relaxed mt-0.5">타점·도루 같은 팀 상황 기록은 빼요.</p>
    </div>
  );
  const pitcherScoreCard = (
    <div key="score-pitcher" className="bg-card rounded-lg p-3 border border-emerald-400/25">
      <p className="text-[12px] font-bold text-emerald-300">투수 · 순수 투구 실력</p>
      <p className="text-[11px] text-ink-2 leading-relaxed mt-1">
        <strong className="text-white">수비무관 자책(FIP7) 45% · 평균자책 30% · 이닝당 주자 15% · 이닝 10%</strong>로 봅니다.
      </p>
      <p className="text-[11px] text-ink-3 leading-relaxed mt-0.5">승패 운은 빼요.</p>
    </div>
  );
  const scoreCards = position === 'PITCHER' ? [pitcherScoreCard, batterScoreCard] : [batterScoreCard, pitcherScoreCard];

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 wgg-fade-in"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tier-guide-modal-title"
        tabIndex={-1}
        className="w-full max-w-3xl max-h-[88vh] bg-card border border-line/80 rounded-2xl shadow-2xl flex flex-col overflow-hidden outline-none wgg-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-line flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gold/10 border border-gold/30 flex items-center justify-center">
              <Award className="w-4 h-4 text-gold" />
            </div>
            <div>
              <h2 id="tier-guide-modal-title" className="text-base font-bold text-white">티어 점수 &amp; 규정 안내</h2>
              <p className="text-[11px] text-slate-400">
                2008~2026 원주 기록 기준 · 50점이 평균
                {position ? ` · 지금 보는 화면: ${position === 'PITCHER' ? '투수' : '타자'}` : ''}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-card-2 active:scale-[0.98] motion-reduce:active:scale-100"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto overscroll-contain space-y-5 text-xs">
          {/* 1. 점수는 어떻게 매기나요? */}
          <div className="bg-canvas rounded-xl p-4 border border-line/70 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-white">1. 점수는 어떻게 매기나요?</h3>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-brand/20 text-brand-soft">50점이 평균</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{scoreCards}</div>
            <p className="text-[11px] text-ink-2 bg-card rounded-lg border border-line/60 px-3 py-2 leading-relaxed">
              경기가 적을수록 과대·과소평가를 막기 위해 평균 쪽으로 살짝 보정합니다.
            </p>
            <p className="text-[11px] text-ink-3 leading-relaxed">
              시즌·통산·프로필·TOP 4 모두 같은 기준이고, <strong className="text-slate-200">최신 시즌 TOP 4</strong>는{' '}
              <strong className="text-slate-200">북원(2부) · 영서(3부)</strong>를 나눠 뽑습니다. 점수와 티어는 협회 공식 시상이 아닌
              데이터 분석 참고 지표입니다.
            </p>
          </div>

          {/* 2. 티어 등급 기준표 */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-white">2. 티어 등급 기준표</h3>
              <span className="text-[11px] text-ink-3">
                시즌 = 팀 경기 수(몰수 제외) × 2타석 · 투수 팀 경기 수 × 2이닝 + 팀 경기의 1/2 이상 등판 · 통산 = {TIER_RULE_SUMMARY.batter.minPaCareer}
                타석/{formatInnings(TIER_RULE_SUMMARY.pitcher.minOutsCareer)}이닝
              </span>
            </div>
            <p className="sm:hidden text-[11px] text-ink-3 text-right">좌우로 스크롤하여 전체 표를 확인하세요</p>
            <div className="overflow-x-auto rounded-xl border border-line/70 bg-canvas">
              <table className="w-full min-w-[540px] text-left border-collapse tabular-nums">
                <thead>
                  <tr className="bg-black/30 text-[11px] text-ink-2 border-b border-line/70 whitespace-nowrap">
                    <th className="py-2 px-3">티어</th>
                    <th className="py-2 px-3">등급 · 비율</th>
                    <th className="py-2 px-3 text-right">타자 점수</th>
                    <th className="py-2 px-3 text-right">투수 점수</th>
                    <th className="py-2 px-3 min-w-[180px]">한 줄 설명</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/50">
                  {tierRows.map((row) => {
                    const m = TIER_META[row.tier];
                    return (
                      <tr key={row.tier} className="hover:bg-white/[0.03]">
                        <td className="py-2.5 px-3 whitespace-nowrap"><TierBadge tier={row.tier} size="sm" /></td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className={`font-bold ${row.cls}`}>{m.title}</span>
                          <span className="ml-1.5 text-[11px] text-ink-3">{m.badge}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-amber-200 tabular-nums whitespace-nowrap">{row.cut}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-emerald-200 tabular-nums whitespace-nowrap">{row.cutP}</td>
                        <td className="py-2.5 px-3 text-ink-2 min-w-[180px]">{m.desc}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 3. 규정타석 · 규정이닝 계산기 */}
          <div className="bg-canvas rounded-xl p-4 border border-line/70 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-white">3. 규정타석 · 규정이닝 계산기</h3>
              <span className="text-[11px] text-ink-3">정식경기 = 총경기 − 몰수경기 · 경기당 {pt.basisInnings}이닝 기본</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 items-center">
              <label className="bg-card rounded-lg p-2.5 border border-line/70">
                <span className="block text-[11px] text-ink-3 mb-1">팀 총경기</span>
                <input
                  type="number"
                  min={1}
                  max={40}
                  value={totalGames}
                  onChange={(e) => setTotalGames(Number(e.target.value))}
                  className="w-full bg-canvas border border-line rounded px-2 py-1 text-sm font-mono font-bold text-white outline-none focus:border-brand"
                />
              </label>
              <label className="bg-card rounded-lg p-2.5 border border-line/70">
                <span className="block text-[11px] text-ink-3 mb-1">몰수경기</span>
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, safeTotal - 1)}
                  value={forfeitGames}
                  onChange={(e) => setForfeitGames(Number(e.target.value))}
                  className="w-full bg-canvas border border-line rounded px-2 py-1 text-sm font-mono font-bold text-white outline-none focus:border-brand"
                />
              </label>
              <div className="bg-card rounded-lg p-2.5 text-center border border-line/60">
                <p className="text-[11px] text-ink-3">정식경기</p>
                <p className="text-base font-black text-white font-mono tabular-nums mt-0.5">{officialGames}경기</p>
              </div>
              <div className="bg-card rounded-lg p-2.5 text-center border border-cyan-400/25">
                <p className="text-[11px] text-cyan-200">PO(7강) 최소</p>
                <p className="text-base font-black text-cyan-300 font-mono tabular-nums mt-0.5">
                  {hasPlayoffRoundingGap ? `${minPlayoffGamesFloor}~${minPlayoffGamesCeil}G` : `${minPlayoffGamesCeil}경기`}
                </p>
              </div>
              <div className="bg-card rounded-lg p-2.5 text-center border border-amber-400/25">
                <p className="text-[11px] text-amber-200">타자 규정타석</p>
                <p className="text-base font-black text-amber-300 font-mono tabular-nums mt-0.5">{reqPa} 타석</p>
              </div>
              <div className="bg-card rounded-lg p-2.5 text-center border border-emerald-400/25">
                <p className="text-[11px] text-emerald-200">투수 규정 / 등판</p>
                <p className="text-sm font-black text-emerald-300 font-mono tabular-nums mt-0.5">
                  {reqIp}이닝 · {minPitchAppearances}G+
                </p>
              </div>
            </div>
            <div className="space-y-1 text-[11px] text-ink-3 leading-relaxed">
              <p>
                • <strong className="text-cyan-300">플레이오프(7강) 출전(제9조 1항 ④)</strong>: 북원·영서 모두 정식경기의 1/3 이상 출전기록 필요
                {hasPlayoffRoundingGap
                  ? <> (소수점 처리 방식에 따라 <strong className="text-slate-200">{minPlayoffGamesFloor}경기 또는 {minPlayoffGamesCeil}경기</strong>로 달라질 수 있습니다).</>
                  : <> (<strong className="text-slate-200">{minPlayoffGamesCeil}경기 이상</strong>).</>}
              </p>
              <p>
                • <strong className="text-emerald-300">평균자책 1위(방어율상 · 제10조 4항 ③)</strong>: 규정이닝(<strong className="text-slate-300">{reqIp}.0이닝</strong>) 충족 + 리그 정식경기 1/2 이상(<strong className="text-slate-300">{minPitchAppearances}경기 이상</strong>, 소수점 버림) 등판한 투수 중 정규리그 평균자책 1위.
              </p>
              <p>
                • 정식경기 성립 전 몰수승 당일 출전 자격 선수는 출전으로 인정(제10조 4항 ⑩), 기록실 오더 제출 후 교체 선수는 미인정(제7조 5항) · 기준: 원주시야구소프트볼협회 대회요강({LEAGUE_RULES.gameRules.rulesRevision} 개정).
              </p>
            </div>
          </div>

          {/* 접이식: 자세한 계산 기준 */}
          <details className="group bg-canvas rounded-xl border border-line/70">
            <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden px-4 py-3 flex items-center justify-between gap-2 text-sm font-bold text-ink-2 hover:text-white transition-colors">
              <span className="inline-flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-brand-soft shrink-0" />
                자세한 계산 기준 보기
              </span>
              <ChevronDown className="w-4 h-4 text-ink-3 transition-transform group-open:rotate-180" />
            </summary>
            <div className="px-4 pb-4 pt-3 border-t border-line/60 space-y-4 text-[11px] text-ink-2 leading-relaxed">
              <div className="space-y-1.5">
                <p className="font-bold text-slate-200">점수 계산 (W-Score 100)</p>
                <p>
                  원주시 2008~2026 규정 충족 선수 분포를 기준으로, 타자·투수 모두 <strong className="text-white">규정 풀 평균 = 50.0점</strong>이
                  되도록 표준화한 <strong className="text-white">0~100점 단일 척도(W-Score)</strong>입니다. 점수가 높을수록 같은 시즌·리그에서
                  더 위이고, 선수 도감에는 그 풀에서의 자리를 <strong className="text-white">상위 X.X%</strong>로 함께 적습니다
                  (예: 규정 타자 122명 중 3위 → 상위 2.5%).
                </p>
                <p>
                  <strong className="text-slate-300">반짝 성적 거품 방지(표본 수축)</strong>: 타자 PA/(PA+25·통산 60), 투수 아웃/(아웃+36·통산 90)으로
                  표본이 적을수록 평균(50.0점)으로 수축합니다.
                </p>
              </div>

              {detailWeightRows.map((group) => (
                <div key={group.key} className="space-y-1.5">
                  <p className={`font-bold ${group.tone}`}>{group.title}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {group.rows.map((item) => (
                      <div key={item.name} className="bg-card border border-line/70 rounded-lg p-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-bold text-white">{item.name}</span>
                          <span className="shrink-0 px-2 py-0.5 rounded-md bg-brand/20 text-brand-soft font-mono font-black text-[11px]">
                            {item.weight}
                          </span>
                        </div>
                        <p className="text-[11px] text-ink-2 mt-0.5">{item.desc}</p>
                        <p className="text-[11px] text-ink-3 mt-1">원주 평균: <span className="font-mono text-slate-300">{item.avg}</span></p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              <div className="space-y-1">
                <p className="font-bold text-slate-200">티어 커트라인 기준</p>
                <p>
                  커트라인은 2008~2026 규정 충족 시즌 기록(4,584타자행 · 450투수행)의 상위 3 / 8 / 18 / 32 / 50 / 72% 분위수를 기준으로 정했습니다.
                  타자(EB-wOBA)와 투수(FIP7·ERA7·WHIP·이닝)는 점수 분포가 달라 컷을 따로 둡니다.
                </p>
              </div>
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
