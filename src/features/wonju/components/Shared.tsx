import { useEffect, useMemo, useRef, useState } from 'react';
import LEAGUE_RULES from '../../../../config/league-rules.json';
import { computeArchetype } from '../domain';
import {
  ArrowUpDown,
  Award,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Crown,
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
  { term: '홈런', abbr: 'HR', desc: '담장을 넘기거나 한 번에 홈까지 들어오는 가장 큰 한 방입니다.' },
  { term: '총루타', abbr: 'TB', desc: '1루타=1, 2루타=2, 3루타=3, 홈런=4점으로 합산한 장타 총량입니다.' },
  { term: '타점', abbr: 'RBI', desc: '내 타격으로 주자가 홈을 밟아 점수가 난 횟수입니다.' },
  { term: '득점', abbr: 'R', desc: '내가 직접 베이스를 돌아 홈을 밟은 점수입니다.' },
  { term: '볼넷', abbr: 'BB', desc: '볼 4개를 골라내 공을 치지 않고 1루로 걸어나간 횟수입니다.' },
  { term: '사구', abbr: 'HBP', desc: '투수가 던진 공에 몸을 맞아 1루로 걸어나간 횟수입니다.' },
  { term: '삼진', abbr: 'SO', desc: '스트라이크 3개를 당해 아웃된 횟수입니다. (낮을수록 좋아요)' },
  { term: '도루', abbr: 'SB', desc: '다음 베이스를 재빨리 훔쳐 진루에 성공한 횟수입니다.' },
  { term: '타율', abbr: 'AVG', desc: '타수 대비 안타 비율입니다. (예: .300 = 10번 쳐서 3안타, 3할)' },
  { term: '출루율', abbr: 'OBP', desc: '안타·볼넷·사구로 아웃되지 않고 살아 나간 비율입니다.' },
  { term: '장타율', abbr: 'SLG', desc: '타수당 평균 몇 루를 나가는지 보여주는 장타력 지표입니다.' },
  { term: '출루+장타', abbr: 'OPS', desc: '출루율 + 장타율을 합친 종합 공격력! 높을수록 무서운 타자입니다.' },
  { term: '볼삼비', abbr: 'BB/K', desc: '삼진 1개당 골라낸 볼넷 수입니다. 1.0 이상이면 뛰어난 눈야구!' },
  { term: '순장타율', abbr: 'IsoP', desc: '장타율에서 타율을 뺀 값. 안타가 얼마나 멀리 나갔는지(순수 장타력)를 보여줍니다.' },
  { term: '인플레이 타율', abbr: 'BABIP', desc: '홈런·삼진을 뺀, 그라운드 안에 들어간 타구가 안타가 된 비율입니다. 평균(약 .300~.330)보다 크게 높으면 운이 따랐을 수 있습니다.' },
  { term: '가중출루율 (추정)', abbr: 'wOBA', desc: '안타 종류(단타·2루타·3루타·홈런)와 볼넷·사구에 가중치를 둔 출루 지표입니다. 가중치는 MLB 표준값을 쓴 추정치입니다.' },
  { term: '조정득점창출력 (추정)', abbr: 'wRC+', desc: '연도·리그(북원/영서) 평균을 100으로 놓고 득점 생산력을 비교합니다. 120이면 평균보다 20% 더 생산적. 리그 기록 기반 추정치이며 수비·주루 상황은 반영하지 않습니다.' }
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
  { term: '9이닝 볼넷', abbr: 'BB/9', desc: '9이닝당 내주는 볼넷 수입니다. 낮을수록 제구가 좋습니다.' }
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
// 4. 공통 UI 컴포넌트 (배지, 정렬 헤더, 용어 모달, 고속 검색 피커)
// ============================================================================

export function TierBadge({ tier, size = 'md' }: { tier: string; size?: 'sm' | 'md' | 'lg' }) {
  const sizeClass =
    size === 'lg'
      ? 'px-3 py-1 text-xs font-black tracking-wide'
      : size === 'sm'
      ? 'px-2 py-0.5 text-[10px] font-black tracking-wide'
      : 'px-2.5 py-0.5 text-[11px] font-black tracking-wide';

  if (tier === 'S') {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-300 via-yellow-400 to-orange-400 text-canvas shadow-md shadow-amber-500/25 whitespace-nowrap ${sizeClass}`}
        title="S티어: 최상위권"
      >
        <Crown className={size === 'lg' ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
        S 티어
      </span>
    );
  }
  if (tier === 'A') {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full bg-brand/15 text-brand-soft border border-brand/45 whitespace-nowrap ${sizeClass}`}
        title="A티어: 상위권"
      >
        A 티어
      </span>
    );
  }
  if (tier === 'B') {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/40 whitespace-nowrap ${sizeClass}`}
        title="B티어: 중상위권"
      >
        B 티어
      </span>
    );
  }
  if (tier === 'C') {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full bg-slate-700/45 text-slate-300 border border-slate-600/50 whitespace-nowrap ${sizeClass}`}
        title="C티어: 일반"
      >
        C 티어
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full bg-slate-900/75 text-slate-500 border border-line whitespace-nowrap ${sizeClass}`}
      title="규정 타석/이닝 미달"
    >
      규정 미달
    </span>
  );
}

export function ArchetypeChip({ type, stats }: { type: 'BATTER' | 'PITCHER'; stats: any }) {
  const { label, cls } = computeArchetype(type, stats);
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap ${cls}`}>
      {label}
    </span>
  );
}

export function TeamBadge({ team }: { team: string }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${getTeamBadgeClass(team)}`}
    >
      {team}
    </span>
  );
}

export function EraAwardBadge() {
  return (
    <span
      title="규정이닝 충족 및 리그 1/2 이상 등판으로 공식 방어율상 수상 자격이 있습니다"
      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-400/12 text-amber-300 border border-amber-400/30 text-[10px] font-bold whitespace-nowrap"
    >
      <Award className="w-2.5 h-2.5" />
      방어율상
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
      {division && <span className="opacity-80 text-[10px]">· {division}</span>}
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
  className = ''
}: {
  label: string;
  sub?: string;
  tip?: string;
  sortKey: string;
  sortConfig: { key: string; dir: string };
  onSort: (key: string) => void;
  align?: 'left' | 'center' | 'right';
  className?: string;
}) {
  const alignCls =
    align === 'center' ? 'text-center' : align === 'left' ? 'text-left' : 'text-right';
  const flexAlign =
    align === 'center' ? 'justify-center' : align === 'left' ? 'justify-start' : 'justify-end';
  const isActive = sortConfig.key === sortKey;

  return (
    <th
      onClick={() => onSort(sortKey)}
      title={tip}
      className={`py-2.5 px-2.5 cursor-pointer hover:text-white transition-colors select-none whitespace-nowrap ${alignCls} ${
        isActive ? 'text-white bg-brand/10' : 'text-slate-300'
      } ${className}`}
    >
      <div className={`inline-flex items-center gap-1 ${flexAlign}`}>
        <span className={`text-[11px] font-bold ${tip ? 'border-b border-dotted border-slate-600' : ''}`}>
          {label}
        </span>
        {isActive ? (
          sortConfig.dir === 'desc' ? (
            <ChevronDown className="w-3.5 h-3.5 text-brand-soft" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5 text-brand-soft" />
          )
        ) : (
          <ArrowUpDown className="w-2.5 h-2.5 text-slate-600" />
        )}
      </div>
      {sub && <div className="text-[9px] font-mono text-slate-500 font-medium leading-tight mt-0.5">{sub}</div>}
    </th>
  );
}

// 초보 야구인을 위한 용어 사전 모달
export function GlossaryModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<'BATTER' | 'PITCHER'>('BATTER');
  if (!open) return null;

  const list = tab === 'BATTER' ? BATTER_GLOSSARY : PITCHER_GLOSSARY;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[85vh] bg-card border border-line/80 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-line flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-brand/15 border border-brand/35 flex items-center justify-center">
              <BookOpen className="w-4 h-4 text-brand-soft" />
            </div>
            <div>
              <h2 className="text-base font-black text-white">초보자 야구 기록 용어 가이드</h2>
              <p className="text-[11px] text-slate-400">어려운 영어 약어 없이 쉽게 읽는 스탯 설명입니다.</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-card-2 transition-colors"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 pb-2 border-b border-line/70 flex items-center gap-2">
          <button
            onClick={() => setTab('BATTER')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-colors ${
              tab === 'BATTER' ? 'bg-amber-400 text-canvas' : 'bg-canvas text-slate-400 hover:text-white'
            }`}
          >
            타자 기록 용어
          </button>
          <button
            onClick={() => setTab('PITCHER')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-colors ${
              tab === 'PITCHER' ? 'bg-emerald-400 text-canvas' : 'bg-canvas text-slate-400 hover:text-white'
            }`}
          >
            투수 기록 용어
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {list.map((item) => (
            <div key={item.term} className="bg-canvas/80 border border-line/90 rounded-xl p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-extrabold text-white">{item.term}</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-card-2 text-slate-400">
                  {item.abbr}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">{item.desc}</p>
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
  placeholder = '선수 이름 또는 팀 검색...'
}: {
  players: any[];
  selectedId: string;
  onSelect: (id: string) => void;
  accent?: 'blue' | 'rose';
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(() => players.find((p) => p.id === selectedId) || players[0], [players, selectedId]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return players.slice(0, 20);
    return players
      .filter((p) => {
        const team = p.seasons[0]?.team || '';
        return (
          p.name.toLowerCase().includes(q) ||
          team.toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q) ||
          (p.backNumber != null && String(p.backNumber) === q)
        );
      })
      .slice(0, 20);
  }, [players, query]);

  const borderFocus = accent === 'rose' ? 'focus-within:border-rose-400' : 'focus-within:border-brand';

  return (
    <div ref={wrapperRef} className="relative">
      <div
        onClick={() => setOpen(true)}
        className={`flex items-center gap-2 bg-canvas border border-line ${borderFocus} rounded-xl px-3 py-2.5 cursor-text transition-colors`}
      >
        <Search className="w-4 h-4 text-slate-500 shrink-0" />
        <input
          type="text"
          value={open ? query : selected ? `${selected.name} — ${selected.seasons[0]?.team || ''}` : ''}
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full bg-transparent text-sm font-bold text-white placeholder:text-slate-500 outline-none"
        />
        <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
      </div>

      {open && (
        <div className="absolute left-0 right-0 mt-2 max-h-72 overflow-y-auto bg-card-2 border border-line/80 rounded-xl shadow-2xl z-50 divide-y divide-line/70">
          {filtered.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-400">검색 결과가 없습니다.</div>
          ) : (
            filtered.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onSelect(p.id);
                  setOpen(false);
                  setQuery('');
                }}
                className="w-full px-3.5 py-2.5 flex items-center justify-between hover:bg-slate-800/70 transition-colors text-left"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-white">{p.name}</span>
                    {p.backNumber != null && (
                      <span className="text-[11px] font-mono text-slate-400">등번호 {p.backNumber}</span>
                    )}
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-canvas text-slate-300 border border-line">
                      {p.type === 'BATTER' ? '타자' : '투수'}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <TeamBadge team={p.seasons[0]?.team || '팀 미상'} />
                    <span className="text-[11px] text-slate-500">{p.seasons[0]?.year}</span>
                  </div>
                </div>
                <span className="text-[10px] font-mono text-slate-500">#{p.id.slice(0, 6)}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
