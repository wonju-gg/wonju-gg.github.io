import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, Sparkles, Star, X } from 'lucide-react';
import type { YearLeagueAvailability } from '../team';
import { CustomSelectSheet } from './CustomSelectSheet';

type LeagueFilter = '전체 리그' | '북원리그' | '영서리그';

export interface TeamDirectoryItem {
  team: string;
  league: string;
  players: number;
}

function leagueBadge(league: string): string {
  const raw = String(league || '');
  if (raw.includes('영서')) return '영서';
  if (raw.includes('북원')) return '북원';
  if (raw.includes('토요')) return '토요';
  return '';
}

/** 검색 + 팀 목록을 한 번에 여는 커스텀 다크 테마 팀 드롭다운 (네이티브 select 대체) */
function TeamCombobox({
  directory,
  value,
  onSelect
}: {
  directory: TeamDirectoryItem[];
  value: string;
  onSelect: (team: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const active = directory.find((d) => d.team === value) || null;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(t);
  }, [open]);

  // 목록이 바뀌어 현재 선택 팀이 사라지면 드롭다운을 닫는다
  useEffect(() => {
    if (open && directory.length > 0 && value && !directory.some((d) => d.team === value)) {
      setOpen(false);
    }
  }, [directory, open, value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return directory;
    return directory.filter((d) => d.team.toLowerCase().includes(q));
  }, [directory, query]);

  return (
    <div ref={wrapRef} className="relative flex-1 min-w-0 sm:flex-none sm:w-full">
      <button
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label="팀 선택"
        onClick={() => setOpen((o) => !o)}
        className="w-full h-11 sm:h-10 inline-flex items-center justify-between gap-2 rounded-xl bg-card-2/70 border border-line pl-3 pr-2.5 text-sm font-semibold text-white outline-none focus:ring-2 focus:ring-gold/25 focus:border-gold/60 hover:border-white/20"
      >
        <span className="truncate">{active ? active.team : directory[0]?.team || '팀 선택'}</span>
        <span className="flex items-center gap-1.5 shrink-0">
          {active && (
            <span
              className="text-[11px] font-mono font-medium text-ink-3 tabular-nums"
              title={`고유 선수 ${active.players}명 (타자·투수 겸업은 한 명으로 셈)`}
            >
              {active.players}명
            </span>
          )}
          <ChevronDown className={`w-4 h-4 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 sm:right-auto sm:w-[288px] top-[calc(100%+6px)] z-40 rounded-xl border border-line bg-card shadow-2xl shadow-black/50 p-2 space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-ink-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="팀 검색..."
              aria-label="팀 검색"
              className="w-full h-9 pl-8 pr-8 rounded-lg bg-canvas border border-line/70 text-xs text-white placeholder:text-ink-3 outline-none focus:border-brand"
            />
            {query && (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-3 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div role="listbox" aria-label="팀 목록" className="max-h-72 overflow-y-auto space-y-0.5 pr-0.5">
            {filtered.length === 0 ? (
              <p className="py-6 text-center text-xs text-ink-3">검색 조건에 맞는 팀이 없습니다.</p>
            ) : (
              filtered.slice(0, 200).map((d) => {
                const selected = d.team === value;
                const badge = leagueBadge(d.league);
                return (
                  <button
                    key={d.team}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onSelect(d.team);
                      setOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${
                      selected ? 'bg-brand/20 text-white' : 'text-ink-2 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {selected && <Check className="w-3.5 h-3.5 text-brand-soft shrink-0" />}
                      <span className={`truncate font-bold ${selected ? 'text-white' : 'text-slate-200'}`}>{d.team}</span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {badge && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            badge === '북원'
                              ? 'bg-brand/20 text-brand-soft'
                              : badge === '영서'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-slate-700/60 text-ink-2'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                      <span className="text-[10px] font-mono text-ink-3 tabular-nums">{d.players}명</span>
                    </span>
                  </button>
                );
              })
            )}
            {filtered.length > 200 && (
              <p className="py-2 text-center text-[10px] text-ink-3">검색어로 더 좁혀 보세요 ({filtered.length}개 중 200개 표시)</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function TeamFilterBar({
  years,
  activeYear,
  onSelectYear,
  leagueFilter,
  onSelectLeague,
  yearLeagues,
  directory,
  activeTeam,
  onSelectTeam,
  pinnedTeam,
  onTogglePinTeam,
  teamSubTab,
  onSelectSubTab
}: {
  years: string[];
  activeYear: string;
  onSelectYear: (year: string) => void;
  leagueFilter: LeagueFilter;
  onSelectLeague: (league: LeagueFilter) => void;
  yearLeagues: YearLeagueAvailability;
  directory: TeamDirectoryItem[];
  activeTeam: string;
  onSelectTeam: (team: string) => void;
  pinnedTeam?: string | null;
  onTogglePinTeam?: (team: string) => void;
  teamSubTab: 'roster' | 'lineup';
  onSelectSubTab: (tab: 'roster' | 'lineup') => void;
}) {
  const missingLeagues = [
    !yearLeagues.north ? '북원리그' : null,
    !yearLeagues.west ? '영서리그' : null
  ].filter(Boolean) as string[];

  // 전체 버튼은 제거 — 북원 / 영서 두 개만 노출한다
  const leagueItems: { val: LeagueFilter; label: string }[] = [
    { val: '북원리그', label: '북원' },
    { val: '영서리그', label: '영서' }
  ];

  return (
    <section className="bg-card rounded-2xl p-3 sm:p-4 space-y-2.5">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
        {/* 모바일 1줄: 연도 선택 | 리그 토글 */}
        <div className="grid grid-cols-2 gap-2 w-full sm:contents">
          <CustomSelectSheet
            value={activeYear}
            onChange={onSelectYear}
            ariaLabel="팀 시즌 선택"
            sheetTitle="팀 시즌 선택"
            options={[
              { value: 'ALL', label: '원주 리그 통산' },
              ...years.map((y) => ({ value: y, label: `${y}년` }))
            ]}
            className="h-11 sm:h-10 w-full sm:w-auto shrink-0 rounded-lg bg-card-2 border border-line/70 pl-3 pr-2.5 text-sm font-bold text-white hover:border-line"
          />

          {/* 북원 / 영서 (연도에 없는 리그는 비활성) */}
          <div
            className="grid grid-cols-2 min-h-[50px] sm:inline-flex shrink-0 items-stretch bg-card-2/70 border border-line/70 p-1 rounded-xl"
            role="group"
            aria-label="리그 필터"
          >
            {leagueItems.map(({ val, label }) => {
              const disabled = val === '북원리그' ? !yearLeagues.north : val === '영서리그' ? !yearLeagues.west : false;
              const active = leagueFilter === val;
              return (
                <button
                  key={val}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  title={disabled ? `${activeYear}년에는 ${label}리그 기록이 없습니다` : `${label}리그`}
                  onClick={() => !disabled && onSelectLeague(val)}
                  className={`min-h-[40px] px-2 sm:px-3 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-slate-100 text-slate-900 shadow-sm'
                      : disabled
                        ? 'text-ink-3/45 cursor-not-allowed'
                        : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 모바일 2줄: 팀 검색 드롭다운 + 내 팀 고정 */}
        <div className="flex items-center gap-2 w-full sm:contents">
          <div className="flex-1 min-w-0 sm:flex-none sm:w-[230px]">
            <TeamCombobox directory={directory} value={activeTeam} onSelect={onSelectTeam} />
          </div>
          {onTogglePinTeam && activeTeam && (
            <button
              type="button"
              onClick={() => onTogglePinTeam(activeTeam)}
              title={pinnedTeam === activeTeam ? '내 팀 고정 해제' : '이 팀을 내 팀으로 고정 (다음 방문 시 기본 선택)'}
              className={`h-11 sm:h-10 min-w-[68px] px-2.5 rounded-lg border inline-flex items-center justify-center gap-1 text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                pinnedTeam === activeTeam
                  ? 'bg-amber-400/20 border-amber-400/50 text-amber-200'
                  : 'bg-canvas border-line text-ink-2 hover:text-white hover:border-amber-400/40'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${pinnedTeam === activeTeam ? 'fill-amber-300 text-amber-300' : ''}`} />
              <span>{pinnedTeam === activeTeam ? '내 팀' : '고정'}</span>
            </button>
          )}
        </div>

        {/* 모바일 3줄: 보기 탭 (전력 · 로스터 | 7이닝 타순) — 풀폭 2열 */}
        <div className="grid grid-cols-2 gap-1 w-full sm:w-auto sm:inline-flex min-h-[52px] items-stretch bg-card-2/70 border border-line/70 p-1 rounded-xl sm:ml-auto">
          <button
            type="button"
            role="tab"
            aria-selected={teamSubTab === 'roster'}
            onClick={() => onSelectSubTab('roster')}
            className={`min-h-[44px] px-2.5 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
              teamSubTab === 'roster' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
            }`}
          >
            전력 · 로스터
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={teamSubTab === 'lineup'}
            onClick={() => onSelectSubTab('lineup')}
            className={`min-h-[44px] inline-flex items-center justify-center gap-1 px-2.5 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
              teamSubTab === 'lineup' ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            7이닝 타순
          </button>
        </div>
      </div>

      {activeYear !== 'ALL' && missingLeagues.length > 0 && (
        <p className="text-[10px] text-ink-3 leading-tight">
          {activeYear}년 기록에는 {missingLeagues.join('·')} 데이터가 없어 해당 리그는 선택할 수 없어요.
        </p>
      )}
    </section>
  );
}
