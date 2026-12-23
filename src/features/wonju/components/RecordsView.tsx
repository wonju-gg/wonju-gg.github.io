import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Info, Shield, Trophy } from 'lucide-react';
import { formatInnings, formatRate, leagueFamily, type BatterBaselines, type PitcherBaselines } from '../domain';
import { loadGameMlInsights, loadMathPriors, loadPlayoffSummary, type GameMlInsightsData, type MathPriorsData } from '../math/mathData';
import {
  CAREER_PITCHER_MIN_OUTS,
  CAREER_RATE_MIN_PA,
  PITCHER_RECORD_CATEGORIES,
  RECORD_CATEGORIES,
  RECORD_FAMILIES,
  buildCareerEntries,
  buildPitcherCareerEntries,
  buildPitcherSeasonEntries,
  buildSeasonEntries,
  getPitcherRecordYears,
  getPitcherYearBoards,
  getPitcherYearLeaders,
  getRecordYears,
  getYearBoards,
  getYearLeaders,
  rankEntries,
  rankPitcherEntries,
  type PitcherRecordCategory,
  type RankedEntry,
  type RankedPitcherEntry,
  type RecordCategory,
  type RecordFamily
} from '../records';
import { LEAGUES_CONFIG, rowActivateProps } from './Shared';
import { PageHero, Pill, RankNumber } from './Chrome';

// ============================================================================
// 역대 기록실: KBO 기록실처럼 [연도 · 선수 · 소속 · 타수 · 안타 · 타율] 중심으로
//   1) 연도별 순위  2) 역대 1위(연도별 챔피언)  3) 통산 순위
// 북원(2부)·영서(3부)는 항상 분리해서 보여준다.
// ============================================================================

type Mode = 'year' | 'leaders' | 'career';

const MODES: { id: Mode; label: string }[] = [
  { id: 'year', label: '연도별 순위' },
  { id: 'leaders', label: '역대 1위' },
  { id: 'career', label: '통산 순위' }
];

const FAMILY_META: Record<RecordFamily, { league: string; division: string; tone: 'brand' | 'emerald' }> = {
  북원: { league: '북원리그', division: LEAGUES_CONFIG['37']?.division || '2부', tone: 'brand' },
  영서: { league: '영서리그', division: LEAGUES_CONFIG['38']?.division || '3부', tone: 'emerald' }
};

type Column = {
  key: string;
  label: string;
  align?: 'left' | 'right';
  className?: string;
  render: (row: RankedEntry) => ReactNode;
};

const num = (value: number) => <span className="tabular-nums">{value}</span>;

function buildColumns(
  mode: Mode,
  category: RecordCategory,
  showCompetition: boolean
): Column[] {
  const hl = (key: string) => (key === category.key ? 'text-amber-300 font-bold' : 'text-slate-200');

  const lead: Column[] =
    mode === 'leaders'
      ? [
          {
            key: 'year',
            label: '연도',
            align: 'left',
            className: 'w-24',
            render: (r) => (
              <div className="flex flex-col items-start gap-1">
                <span className="text-sm font-bold text-white tabular-nums">{r.year}</span>
                {showCompetition && r.competition.replace(/^\d{4}\s*/, '') !== `${r.family}리그` && (
                  <span className="text-[11px] text-ink-3 leading-none">{r.competition}</span>
                )}
              </div>
            )
          }
        ]
      : [
          {
            key: 'rank',
            label: '순위',
            align: 'left',
            className: 'w-9',
            render: (r) => <RankNumber rank={r.rank} />
          }
        ];

  const middle: Column[] = [
    {
      key: 'player',
      label: '선수',
      align: 'left',
      className: '',
      render: (r) => (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold text-white whitespace-nowrap" title={r.player.name}>{r.player.name}</span>
            {r.ties > 0 && <span className="text-[11px] text-ink-3 whitespace-nowrap">외 {r.ties}명</span>}
          </div>
          <span
            className="sm:hidden block text-[11px] text-ink-3 truncate max-w-[140px]"
            title={mode === 'career' && r.period ? `${r.team} (${r.period})` : r.team}
          >
            {mode === 'career' && r.period ? `${r.team} · ${r.period}` : r.team}
          </span>
        </div>
      )
    },
    {
      key: 'team',
      label: '소속',
      align: 'left',
      className: 'hidden sm:table-cell',
      render: (r) => (
        <span className="block max-w-[128px] truncate text-xs text-ink-2" title={r.team}>
          {r.team}
        </span>
      )
    }
  ];

  const period: Column[] =
    mode === 'career'
      ? [
          {
            key: 'period',
            label: '기간',
            align: 'left',
            className: 'hidden sm:table-cell w-24',
            render: (r) => <span className="text-xs text-ink-2 tabular-nums whitespace-nowrap">{r.period}</span>
          }
        ]
      : [];

  const stats: Column[] = [
    {
      key: 'ab',
      label: '타수',
      align: 'right',
      render: (r) => <span className={hl('ab')}>{num(r.stats.ab)}</span>
    },
    {
      key: 'h',
      label: '안타',
      align: 'right',
      render: (r) => <span className={hl('h')}>{num(r.stats.h)}</span>
    },
    {
      key: 'avg',
      label: '타율',
      align: 'right',
      render: (r) => <span className={`${hl('avg')} tabular-nums`}>{formatRate(r.stats.avg)}</span>
    }
  ];

  // 부문이 타율·안타가 아니면 해당 부문 값을 마지막 열로 추가
  const extra: Column[] =
    category.key === 'avg' || category.key === 'h'
      ? []
      : [
          {
            key: category.key,
            label: category.label,
            align: 'right',
            render: (r) => {
              const hasSplit = r.stats.hrOtf != null || r.stats.hrG != null;
              const isHrCat = category.key === 'hr';
              return (
                <div className="inline-flex flex-col items-end">
                  <span className="text-amber-300 font-bold tabular-nums">
                    {category.format((r.stats as any)[category.key] as number)}
                  </span>
                  {isHrCat && hasSplit && (
                    <span className="text-[11px] font-mono text-ink-3 whitespace-nowrap">
                      장외{r.stats.hrOtf ?? 0} · G{r.stats.hrG ?? 0}
                      {r.stats.hrUnclassified > 0 ? ` · 미분류${r.stats.hrUnclassified}` : ''}
                    </span>
                  )}
                </div>
              );
            }
          }
        ];

  return [...lead, ...middle, ...period, ...stats, ...extra];
}


function buildPitcherColumns(mode: Mode, category: PitcherRecordCategory, showYear: boolean): {
  key: string;
  label: string;
  align?: 'left' | 'right';
  className?: string;
  render: (row: RankedPitcherEntry) => ReactNode;
}[] {
  const num = (v: number) => v.toLocaleString();
  const hl = (key: string) => (category.key === key ? 'text-amber-300 font-bold' : 'text-ink-2');

  const lead: {
    key: string;
    label: string;
    align?: 'left' | 'right';
    className?: string;
    render: (row: RankedPitcherEntry) => ReactNode;
  }[] = showYear
    ? [
        {
          key: 'year',
          label: '연도',
          align: 'left',
          className: 'w-20',
          render: (r) => (
            <div className="leading-tight">
              <span className="text-sm font-semibold text-white tabular-nums">{r.year}</span>
              <span className="block text-[11px] text-ink-3 truncate max-w-[84px]">{r.competition}</span>
            </div>
          )
        }
      ]
    : [
        {
          key: 'rank',
          label: '순위',
          align: 'left',
          className: 'w-9',
          render: (r) => <RankNumber rank={r.rank} />
        }
      ];

  const middle = [
    {
      key: 'player',
      label: '선수',
      align: 'left' as const,
      className: '',
      render: (r: RankedPitcherEntry) => (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold text-white whitespace-nowrap" title={r.player.name}>{r.player.name}</span>
            {r.ties > 0 && <span className="text-[11px] text-ink-3 whitespace-nowrap">외 {r.ties}명</span>}
          </div>
          <span
            className="sm:hidden block text-[11px] text-ink-3 truncate max-w-[140px]"
            title={mode === 'career' && r.period ? `${r.team} (${r.period})` : r.team}
          >
            {mode === 'career' && r.period ? `${r.team} · ${r.period}` : r.team}
          </span>
        </div>
      )
    },
    {
      key: 'team',
      label: '소속',
      align: 'left' as const,
      className: 'hidden sm:table-cell',
      render: (r: RankedPitcherEntry) => (
        <span className="block max-w-[128px] truncate text-xs text-ink-2" title={r.team}>
          {r.team}
        </span>
      )
    }
  ];

  const period =
    mode === 'career'
      ? [
          {
            key: 'period',
            label: '기간',
            align: 'left' as const,
            className: 'hidden sm:table-cell w-24',
            render: (r: RankedPitcherEntry) => <span className="text-xs text-ink-2 tabular-nums whitespace-nowrap">{r.period}</span>
          }
        ]
      : [];

  const stats = [
    {
      key: 'outs',
      label: '이닝',
      align: 'right' as const,
      render: (r: RankedPitcherEntry) => <span className={`${hl('outs')} tabular-nums`}>{formatInnings(r.stats.outs)}</span>
    },
    {
      key: 'w',
      label: '승',
      align: 'right' as const,
      render: (r: RankedPitcherEntry) => <span className={`${hl('w')} tabular-nums`}>{num(r.stats.w)}</span>
    },
    {
      key: 'so',
      label: '탈삼진',
      align: 'right' as const,
      render: (r: RankedPitcherEntry) => <span className={`${hl('so')} tabular-nums`}>{num(r.stats.so)}</span>
    },
    {
      key: 'eraSafe',
      label: '평균자책 (7이닝 기준)',
      align: 'right' as const,
      render: (r: RankedPitcherEntry) => (
        <span className={`${hl('eraSafe')} tabular-nums`}>
          {r.stats.eraSafe == null ? '—' : r.stats.eraSafe.toFixed(2)}
        </span>
      )
    }
  ];

  const baseKeys = new Set(['outs', 'w', 'so', 'eraSafe']);
  const extra = baseKeys.has(category.key)
    ? []
    : [
        {
          key: category.key,
          label: category.label,
          align: 'right' as const,
          render: (r: RankedPitcherEntry) => {
            const val = (r.stats as any)[category.key] as number | null;
            return (
              <span className="text-amber-300 font-bold tabular-nums">
                {val == null ? '—' : category.format(val)}
              </span>
            );
          }
        }
      ];

  return [...lead, ...middle, ...period, ...stats, ...extra];
}

function RecordTable({
  columns,
  rows,
  onOpen,
  emptyText
}: {
  columns: { key: string; label: string; align?: 'left' | 'right'; className?: string; render: (row: any) => ReactNode }[];
  rows: any[];
  onOpen: (playerId: string) => void;
  emptyText: string;
}) {
  if (rows.length === 0) {
    return <p className="py-10 text-center text-sm text-ink-3">{emptyText}</p>;
  }
  return (
    <div className="overflow-x-auto overscroll-x-contain -mx-1 px-1">
      <table className="w-full border-collapse min-w-[520px] sm:min-w-0">
        <thead>
          <tr className="h-[30px] bg-black/25 text-[11px] sm:text-xs text-ink-2">
            {columns.map((col) => (
              <th
                key={col.key}
                className={`px-1.5 sm:px-2 font-medium whitespace-nowrap ${col.align === 'right' ? 'text-right' : 'text-left'} ${col.className || ''}`}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-canvas">
          {rows.map((row) => (
            <tr
              key={`${row.player.id}-${row.year}-${row.competition}`}
              {...rowActivateProps(() => onOpen(row.player.id), `${row.player.name} 선수 도감 열기`)}
              className="h-12 cursor-pointer hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-brand transition-colors"
            >
              {columns.map((col) => (
                <td key={col.key} className={`px-1.5 sm:px-2 ${col.align === 'right' ? 'text-right' : 'text-left'} text-xs sm:text-sm ${col.className || ''}`}>
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ShowMore({ shown, total, step, onMore }: { shown: number; total: number; step: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <button
      onClick={onMore}
      className="mt-2 w-full h-10 rounded-lg bg-card-2 hover:bg-white/10 text-xs font-bold text-ink-2 hover:text-white inline-flex items-center justify-center gap-1.5 transition-colors"
    >
      <ChevronDown className="w-3.5 h-3.5" />
      더 보기 (+{Math.min(step, total - shown)}명)
    </button>
  );
}

export default function RecordsView({
  batters,
  pitchers,
  baselines,
  pitcherBaselines,
  eraBasis = 7,
  onOpenPlayer,
  availableYears,
  loadedYears,
  archiveLoaded,
  archiveLoading,
  ensureYears,
  ensureAllYears
}: {
  batters: any[];
  pitchers: any[];
  baselines: BatterBaselines;
  pitcherBaselines: PitcherBaselines;
  eraBasis?: number;
  onOpenPlayer: (playerId: string, type?: 'BATTER' | 'PITCHER') => void;
  /** 매니페스트 기준 전체 시즌 연도(내림차순) — 분할 로딩 시에도 연도 드롭다운을 완전하게 유지 */
  availableYears?: string[];
  loadedYears?: number[];
  archiveLoaded?: boolean;
  archiveLoading?: boolean;
  ensureYears?: (years: number[]) => Promise<void> | void;
  ensureAllYears?: () => Promise<void> | void;
}) {
  const allYearsLoaded = archiveLoaded ?? true;
  const loadedYearSet = useMemo(() => new Set((loadedYears || []).map(Number)), [loadedYears]);
  const [position, setPosition] = useState<'BATTER' | 'PITCHER'>('BATTER');
  const [mode, setMode] = useState<Mode>('year');
  const [categoryKey, setCategoryKey] = useState<RecordCategory['key']>('avg');
  const [pitcherCatKey, setPitcherCatKey] = useState<PitcherRecordCategory['key']>('eraSafe');
  const [yearChoice, setYearChoice] = useState('');
  // 역대 1위 보드와 구단 수비·타이틀 보드는 서로 다른 리그를 볼 수 있게 상태를 분리한다
  const [leaderFamily, setLeaderFamily] = useState<RecordFamily>('북원');
  const [titleFamily, setTitleFamily] = useState<RecordFamily>('북원');
  const [limit, setLimit] = useState(20);
  const [envOpen, setEnvOpen] = useState(false);
  const [mathPriors, setMathPriors] = useState<MathPriorsData | null>(null);
  const [gameMl, setGameMl] = useState<GameMlInsightsData | null>(null);
  const [titleShowAll, setTitleShowAll] = useState(false);
  const [titleSeason, setTitleSeason] = useState<number | null>(null);
  const [titleFilterTeam, setTitleFilterTeam] = useState<string | null>(null);
  const [playoffSummary, setPlayoffSummary] = useState<any | null>(null);

  useEffect(() => {
    let alive = true;
    loadPlayoffSummary().then((d) => {
      if (alive && d) setPlayoffSummary(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    loadGameMlInsights().then((d) => {
      if (alive && d) setGameMl(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!envOpen || mathPriors) return;
    let alive = true;
    loadMathPriors().then((data) => {
      if (alive && data) setMathPriors(data);
    });
    return () => {
      alive = false;
    };
  }, [envOpen, mathPriors]);

  const envTimeline = useMemo(() => {
    const byYear = new Map<string, { year: string; bwR7?: number; ysR7?: number; bwRoe?: number; ysRoe?: number; bwWoba?: number; ysWoba?: number; bwEra?: number; ysEra?: number }>();
    for (const [key, b] of baselines) {
      const [y, fam] = key.split('|');
      if (!y || (fam !== '북원' && fam !== '영서')) continue;
      const cur = byYear.get(y) || { year: y };
      if (fam === '북원') cur.bwWoba = b.lgWoba;
      else cur.ysWoba = b.lgWoba;
      byYear.set(y, cur);
    }
    const pitBuckets = new Map<string, { qualOuts: number; qualEr: number; allOuts: number; allEr: number }>();
    for (const p of pitchers) {
      for (const s of p.seasons || []) {
        if ((s.outs || 0) <= 0) continue;
        const fam = leagueFamily(String(s.league || ''));
        if (fam !== '북원' && fam !== '영서') continue;
        const k = `${s.year}|${fam}`;
        const cur = pitBuckets.get(k) || { qualOuts: 0, qualEr: 0, allOuts: 0, allEr: 0 };
        cur.allOuts += s.outs || 0;
        cur.allEr += s.er || 0;
        if (s.officialQualified === true) {
          cur.qualOuts += s.outs || 0;
          cur.qualEr += s.er || 0;
        }
        pitBuckets.set(k, cur);
      }
    }
    for (const [k, agg] of pitBuckets) {
      const [y, fam] = k.split('|');
      const useOuts = agg.qualOuts > 0 ? agg.qualOuts : agg.allOuts;
      const useEr = agg.qualOuts > 0 ? agg.qualEr : agg.allEr;
      if (useOuts <= 0) continue;
      const era7 = (useEr * 21) / useOuts;
      const cur = byYear.get(y) || { year: y };
      if (fam === '북원') cur.bwEra = era7;
      else cur.ysEra = era7;
      byYear.set(y, cur);
    }

    if (pitBuckets.size === 0) {
      for (const [key, p] of pitcherBaselines) {
        const [y, grp] = key.split('|');
        const fam = grp === '37' || grp === '북원' ? '북원' : grp === '38' || grp === '영서' ? '영서' : null;
        if (!y || !fam) continue;
        const cur = byYear.get(y) || { year: y };
        if (fam === '북원') cur.bwEra = p.avgEra7;
        else cur.ysEra = p.avgEra7;
        byYear.set(y, cur);
      }
    }

    if (mathPriors?.markov) {
      const bwCodes = new Set<string>();
      const ysCodes = new Set<string>();
      for (const p of batters) {
        for (const s of p.seasons) {
          if (!s.leagueGroupCode) continue;
          if (String(s.league || '').includes('북원')) bwCodes.add(`${s.year}|${s.leagueGroupCode}`);
          if (String(s.league || '').includes('영서')) ysCodes.add(`${s.year}|${s.leagueGroupCode}`);
        }
      }
      for (const p of pitchers) {
        for (const s of p.seasons) {
          if (!s.leagueGroupCode) continue;
          if (String(s.league || '').includes('북원')) bwCodes.add(`${s.year}|${s.leagueGroupCode}`);
          if (String(s.league || '').includes('영서')) ysCodes.add(`${s.year}|${s.leagueGroupCode}`);
        }
      }
      for (const [k, m] of Object.entries(mathPriors.markov)) {
        const [y, code] = k.split('|');
        const cur = byYear.get(y) || { year: y };
        const isBw = bwCodes.has(k) || code === '37';
        const isYs = ysCodes.has(k) || code === '38';
        if (isBw && !cur.bwR7) {
          cur.bwR7 = m.actualR7;
          cur.bwRoe = m.pRoe;
        } else if (isYs && !cur.ysR7) {
          cur.ysR7 = m.actualR7;
          cur.ysRoe = m.pRoe;
        }
        byYear.set(y, cur);
      }
    }
    return [...byYear.values()].sort((a, b) => Number(b.year) - Number(a.year));
  }, [baselines, pitcherBaselines, batters, pitchers, mathPriors]);

  const category = RECORD_CATEGORIES.find((c) => c.key === categoryKey) || RECORD_CATEGORIES[0];
  const pitcherCategory = PITCHER_RECORD_CATEGORIES.find((c) => c.key === pitcherCatKey) || PITCHER_RECORD_CATEGORIES[0];

  // 무거운 집계는 필요한 탭에서만 계산
  const seasonEntries = useMemo(
    () => (position === 'BATTER' && mode !== 'career' ? buildSeasonEntries(batters, baselines) : []),
    [position, mode, batters, baselines]
  );
  const careerEntries = useMemo(
    () => (position === 'BATTER' && mode === 'career' ? buildCareerEntries(batters, baselines) : []),
    [position, mode, batters, baselines]
  );
  const pitcherSeasonEntries = useMemo(
    () =>
      position === 'PITCHER' && mode !== 'career'
        ? buildPitcherSeasonEntries(pitchers, eraBasis, pitcherBaselines)
        : [],
    [position, mode, pitchers, eraBasis, pitcherBaselines]
  );
  const pitcherCareerEntries = useMemo(
    () =>
      position === 'PITCHER' && mode === 'career'
        ? buildPitcherCareerEntries(pitchers, eraBasis, pitcherBaselines)
        : [],
    [position, mode, pitchers, eraBasis, pitcherBaselines]
  );

  const years = useMemo(() => {
    const computed = position === 'BATTER' ? getRecordYears(seasonEntries) : getPitcherRecordYears(pitcherSeasonEntries);
    const available = (availableYears || []).filter((y) => /^\d{4}$/.test(String(y)));
    if (available.length === 0) return computed;
    return Array.from(new Set([...computed, ...available])).sort((a, b) => Number(b) - Number(a));
  }, [position, seasonEntries, pitcherSeasonEntries, availableYears]);
  const year = yearChoice && years.includes(yearChoice) ? yearChoice : years[0] || '';
  const yearLoaded = !availableYears || availableYears.length === 0 || loadedYearSet.has(Number(year));
  const envSeasonCount = availableYears && availableYears.length > 0 ? availableYears.length : envTimeline.length;

  // 선택 연도(시즌 모드) 또는 전체 연도(역대 1위·통산·연대기)를 지연 로딩한다
  useEffect(() => {
    if (availableYears === undefined) return; // 분할 로딩 미사용(기존 호출 호환)
    if (mode === 'year') {
      const yNum = Number(year);
      if (Number.isFinite(yNum) && availableYears.includes(String(yNum)) && !loadedYearSet.has(yNum)) {
        void ensureYears?.([yNum]);
      }
      if (envOpen && !allYearsLoaded) void ensureAllYears?.();
      return;
    }
    if (!allYearsLoaded) void ensureAllYears?.();
  }, [availableYears, mode, year, envOpen, allYearsLoaded, loadedYearSet, ensureYears, ensureAllYears]);

  const changeMode = (next: Mode) => {
    setMode(next);
    setLimit(next === 'career' ? 50 : 20);
  };

  const careerRows = useMemo(
    () => (position === 'BATTER' ? rankEntries(careerEntries, category) : []),
    [position, careerEntries, category]
  );
  const leaderRows = useMemo(
    () => (position === 'BATTER' && mode === 'leaders' ? getYearLeaders(seasonEntries, leaderFamily, category) : []),
    [position, mode, seasonEntries, leaderFamily, category]
  );
  const pitcherCareerRows = useMemo(
    () => (position === 'PITCHER' ? rankPitcherEntries(pitcherCareerEntries, pitcherCategory) : []),
    [position, pitcherCareerEntries, pitcherCategory]
  );
  const pitcherLeaderRows = useMemo(
    () =>
      position === 'PITCHER' && mode === 'leaders'
        ? getPitcherYearLeaders(pitcherSeasonEntries, leaderFamily, pitcherCategory)
        : [],
    [position, mode, pitcherSeasonEntries, leaderFamily, pitcherCategory]
  );

  return (
    <>
      <PageHero
        title="역대 기록실"
        subtitle="연도별 순위, 역대 1위, 통산 기록을 북원리그(2부)와 영서리그(3부)로 나눠 확인하세요. 행을 누르면 선수 도감으로 이동합니다."
      >
        <Pill tone="brand">원주시 사회인야구</Pill>
        <Pill>2008~2026</Pill>
      </PageHero>

      <main className="flex-1 max-w-[1240px] w-full mx-auto px-3 py-4 sm:px-4 sm:py-6 space-y-4">
        {/* 18시즌 타고투저 · 득점 환경 연대기 */}
        <section className="bg-card rounded-xl border border-line/70 overflow-hidden">
          <button
            type="button"
            onClick={() => setEnvOpen((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-white/[0.03] transition-colors"
          >
            <div>
              <span className="text-xs sm:text-sm font-black text-white">
                원주 {envSeasonCount}개 시즌 득점 환경 연대기 (북원 2부 vs 영서 3부)
              </span>
              <span className="ml-2 text-[11px] text-ink-3 hidden sm:inline">연도별 7이닝 경기당 득점 · 실책 출루율 · 평균자책 비교</span>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-bold text-brand-soft shrink-0">
              {envOpen ? '접기' : '펼쳐보기'}
              <ChevronDown className={`w-4 h-4 transition-transform ${envOpen ? 'rotate-180' : ''}`} />
            </span>
          </button>

          {envOpen && (
            <div className="px-4 pb-4 pt-2 border-t border-line/70 space-y-3">
              <p className="text-[11px] text-ink-2">
                시대별 타고투저 변화를 비교해 보세요 (2010 시즌 원천 기록 미수록). 7이닝 기대득점과 실책 출루율은 마르코프 체인 보정치 기준입니다.
              </p>
              {!allYearsLoaded && availableYears && availableYears.length > 0 && (
                <p className="text-[11px] font-bold text-amber-200">과거 시즌 데이터를 불러오는 중입니다...</p>
              )}
              <div className="overflow-x-auto rounded-lg border border-line/60 bg-canvas max-h-80">
                <table className="w-full min-w-[620px] text-xs text-left border-collapse">
                  <thead className="sticky top-0 bg-card-2 text-[11px] text-ink-2 border-b border-line/70">
                    <tr>
                      <th className="py-2 px-3">시즌</th>
                      <th className="py-2 px-3 text-right">북원 7이닝 R</th>
                      <th className="py-2 px-3 text-right">영서 7이닝 R</th>
                      <th className="py-2 px-3 text-right">북원 실책출루</th>
                      <th className="py-2 px-3 text-right">영서 실책출루</th>
                      <th className="py-2 px-3 text-right">북원 평균 ERA(7)</th>
                      <th className="py-2 px-3 text-right">영서 평균 ERA(7)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/50 font-mono tabular-nums">
                    {envTimeline.map((row) => (
                      <tr key={row.year} className="hover:bg-white/[0.03]">
                        <td className="py-1.5 px-3 font-bold text-white">{row.year}</td>
                        <td className="py-1.5 px-3 text-right text-brand-soft">{row.bwR7 != null ? row.bwR7.toFixed(2) : '—'}</td>
                        <td className="py-1.5 px-3 text-right text-emerald-300">{row.ysR7 != null ? row.ysR7.toFixed(2) : '—'}</td>
                        <td className="py-1.5 px-3 text-right text-slate-300">{row.bwRoe != null ? `${(row.bwRoe * 100).toFixed(1)}%` : '—'}</td>
                        <td className="py-1.5 px-3 text-right text-slate-300">{row.ysRoe != null ? `${(row.ysRoe * 100).toFixed(1)}%` : '—'}</td>
                        <td className="py-1.5 px-3 text-right text-slate-200">{row.bwEra != null ? row.bwEra.toFixed(2) : '—'}</td>
                        <td className="py-1.5 px-3 text-right text-slate-200">{row.ysEra != null ? row.ysEra.toFixed(2) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        <p className="text-[11px] text-ink-3 leading-relaxed px-1">
          ※ 역대 기록실의 리그 보드는 협회 공식 리그 구분(북원 2부·영서 3부)을 따릅니다. 2011시즌에만 별도 운영된 '토요리그'는 북원·영서 어느 부에도 속하지 않아 순위 보드에서 제외되고, 통산 기록에는 포함됩니다.
        </p>

        {/* 컨트롤 */}
        <section className="bg-card rounded-xl p-4 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center gap-3 flex-wrap">
            {pitchers.length > 0 && (
              <div className="inline-flex h-10 rounded-lg bg-canvas/60 p-1 shrink-0">
                {(['BATTER', 'PITCHER'] as const).map((pos) => (
                  <button
                    key={pos}
                    onClick={() => {
                      setPosition(pos);
                      setLimit(mode === 'career' ? 50 : 20);
                    }}
                    className={`px-3 rounded-md text-sm font-bold transition-colors ${
                      position === pos
                        ? pos === 'BATTER'
                          ? 'bg-amber-400 text-canvas'
                          : 'bg-emerald-400 text-canvas'
                        : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {pos === 'BATTER' ? '타자' : '투수'}
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-3 h-10 rounded-lg bg-canvas/60 p-1 md:w-[340px]" role="tablist">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  role="tab"
                  aria-selected={mode === m.id}
                  onClick={() => changeMode(m.id)}
                  className={`rounded-md text-sm font-medium transition-colors ${
                    mode === m.id ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {mode === 'year' && (
              <select
                value={year}
                onChange={(e) => {
                  setYearChoice(e.target.value);
                  setLimit(20);
                }}
                className="h-10 rounded-lg bg-card-2 px-3 text-sm font-medium text-white outline-none focus:ring-1 focus:ring-brand cursor-pointer"
                aria-label="연도 선택"
              >
                {years.map((y) => (
                  <option key={y} value={y} className="bg-card-2">
                    {y}년
                  </option>
                ))}
              </select>
            )}

            {mode === 'leaders' && (
              <div className="grid grid-cols-2 h-10 rounded-lg bg-canvas/60 p-1 md:w-[300px]">
                {RECORD_FAMILIES.map((f) => (
                  <button
                    key={f}
                    onClick={() => setLeaderFamily(f)}
                    className={`rounded-md text-sm font-medium transition-colors ${
                      leaderFamily === f ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {FAMILY_META[f].league} ({FAMILY_META[f].division})
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {position === 'BATTER'
              ? RECORD_CATEGORIES.map((c) => (
                  <button
                    key={c.key}
                    onClick={() => {
                      setCategoryKey(c.key);
                      setLimit(mode === 'career' ? 50 : 20);
                    }}
                    className={`h-8 px-3 rounded-lg text-sm transition-colors ${
                      c.key === category.key
                        ? 'bg-brand/25 text-blue-300 font-semibold'
                        : 'bg-card-2 text-ink-2 hover:text-white'
                    }`}
                  >
                    {c.label}
                  </button>
                ))
              : PITCHER_RECORD_CATEGORIES.map((c) => (
                  <button
                    key={c.key}
                    onClick={() => {
                      setPitcherCatKey(c.key);
                      setLimit(mode === 'career' ? 50 : 20);
                    }}
                    className={`h-8 px-3 rounded-lg text-sm transition-colors ${
                      c.key === pitcherCategory.key
                        ? 'bg-brand/25 text-blue-300 font-semibold'
                        : 'bg-card-2 text-ink-2 hover:text-white'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
          </div>
        </section>

        {mode !== 'year' && !allYearsLoaded && archiveLoading ? (
          <section className="bg-card rounded-xl py-12 px-4 text-center">
            <p className="text-sm font-bold text-white">역대 시즌 기록을 불러오는 중...</p>
            <p className="mt-1.5 text-xs text-ink-2">2008~2026 전체 시즌 데이터를 준비하고 있습니다.</p>
          </section>
        ) : position === 'BATTER' ? (
          <>
            {mode === 'year' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                {RECORD_FAMILIES.map((f) => {
                  const boards = getYearBoards(seasonEntries, year, f, category, limit);
                  const allBoards = getYearBoards(seasonEntries, year, f, category, 99999);
                  const meta = FAMILY_META[f];
                  const totalForMore = Math.max(0, ...allBoards.map((b) => b.rows.length));
                  const shownForMore = Math.max(0, ...boards.map((b) => b.rows.length));
                  return (
                    <section key={f} className="bg-card rounded-xl p-4 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <h2 className="text-lg font-semibold text-white tracking-tight">
                          {year}년 {meta.league}
                        </h2>
                        <div className="flex items-center gap-1.5">
                          <Pill tone={meta.tone}>{meta.division}</Pill>
                          <Pill>{category.label} 순위</Pill>
                        </div>
                      </div>
                      {boards.length === 0 ? (
                        <p className="py-10 text-center text-sm text-ink-3">
                          {!yearLoaded ? `${year}년 기록을 불러오는 중...` : `${year}년에는 ${meta.league} 기록이 없습니다.`}
                        </p>
                      ) : (
                        boards.map((board) => (
                          <div key={board.competition} className="mb-2 last:mb-0">
                            {boards.length > 1 && (
                              <p className="mb-1.5 text-xs font-semibold text-brand-soft">{board.competition}</p>
                            )}
                            <RecordTable
                              columns={buildColumns('year', category, false)}
                              rows={board.rows}
                              onOpen={(id) => onOpenPlayer(id, 'BATTER')}
                              emptyText="조건을 충족한 선수가 없습니다."
                            />
                          </div>
                        ))
                      )}
                      {boards.length > 0 && totalForMore > shownForMore && (
                        <ShowMore
                          shown={shownForMore}
                          total={totalForMore}
                          step={20}
                          onMore={() => setLimit((n) => n + 20)}
                        />
                      )}
                    </section>
                  );
                })}
              </div>
            )}

            {mode === 'leaders' && (
              <section className="bg-card rounded-xl p-4">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h2 className="text-lg font-semibold text-white tracking-tight">
                    {FAMILY_META[leaderFamily].league} 역대 연도별 {category.label} 1위
                  </h2>
                  <Pill tone={FAMILY_META[leaderFamily].tone}>{FAMILY_META[leaderFamily].division}</Pill>
                </div>
                <RecordTable
                  columns={buildColumns('leaders', category, true)}
                  rows={leaderRows}
                  onOpen={(id) => onOpenPlayer(id, 'BATTER')}
                  emptyText="해당 리그 기록이 없습니다."
                />
              </section>
            )}

            {mode === 'career' && (
              <section className="bg-card rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="text-lg font-semibold text-white tracking-tight">
                    통산 {category.label} 순위
                  </h2>
                  <div className="flex items-center gap-1.5">
                    {category.isRate && <Pill>통산 {CAREER_RATE_MIN_PA}타석 이상</Pill>}
                    <Pill tone="brand">{careerRows.length.toLocaleString()}명</Pill>
                  </div>
                </div>
                <RecordTable
                  columns={buildColumns('career', category, false)}
                  rows={careerRows.slice(0, limit)}
                  onOpen={(id) => onOpenPlayer(id, 'BATTER')}
                  emptyText="조건을 충족한 선수가 없습니다."
                />
                <ShowMore
                  shown={Math.min(limit, careerRows.length)}
                  total={careerRows.length}
                  step={50}
                  onMore={() => setLimit((n) => n + 50)}
                />
              </section>
            )}
          </>
        ) : (
          <>
            {mode === 'year' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                {RECORD_FAMILIES.map((f) => {
                  const boards = getPitcherYearBoards(pitcherSeasonEntries, year, f, pitcherCategory, limit);
                  const allBoards = getPitcherYearBoards(pitcherSeasonEntries, year, f, pitcherCategory, 99999);
                  const meta = FAMILY_META[f];
                  const totalForMore = Math.max(0, ...allBoards.map((b) => b.rows.length));
                  const shownForMore = Math.max(0, ...boards.map((b) => b.rows.length));
                  return (
                    <section key={f} className="bg-card rounded-xl p-4 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <h2 className="text-lg font-semibold text-white tracking-tight">
                          {year}년 {meta.league}
                        </h2>
                        <div className="flex items-center gap-1.5">
                          <Pill tone={meta.tone}>{meta.division}</Pill>
                          <Pill>{pitcherCategory.label} 순위</Pill>
                        </div>
                      </div>
                      {boards.length === 0 ? (
                        <p className="py-10 text-center text-sm text-ink-3">
                          {!yearLoaded ? `${year}년 기록을 불러오는 중...` : `${year}년에는 ${meta.league} 투수 기록이 없습니다.`}
                        </p>
                      ) : (
                        boards.map((board) => (
                          <div key={board.competition} className="mb-2 last:mb-0">
                            {boards.length > 1 && (
                              <p className="mb-1.5 text-xs font-semibold text-brand-soft">{board.competition}</p>
                            )}
                            <RecordTable
                              columns={buildPitcherColumns('year', pitcherCategory, false)}
                              rows={board.rows}
                              onOpen={(id) => onOpenPlayer(id, 'PITCHER')}
                              emptyText="조건을 충족한 투수가 없습니다."
                            />
                          </div>
                        ))
                      )}
                      {boards.length > 0 && totalForMore > shownForMore && (
                        <ShowMore
                          shown={shownForMore}
                          total={totalForMore}
                          step={20}
                          onMore={() => setLimit((n) => n + 20)}
                        />
                      )}
                    </section>
                  );
                })}
              </div>
            )}

            {mode === 'leaders' && (
              <section className="bg-card rounded-xl p-4">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h2 className="text-lg font-semibold text-white tracking-tight">
                    {FAMILY_META[leaderFamily].league} 역대 연도별 {pitcherCategory.label} 1위
                  </h2>
                  <Pill tone={FAMILY_META[leaderFamily].tone}>{FAMILY_META[leaderFamily].division}</Pill>
                </div>
                <RecordTable
                  columns={buildPitcherColumns('leaders', pitcherCategory, true)}
                  rows={pitcherLeaderRows}
                  onOpen={(id) => onOpenPlayer(id, 'PITCHER')}
                  emptyText="해당 리그 기록이 없습니다."
                />
              </section>
            )}

            {mode === 'career' && (
              <section className="bg-card rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="text-lg font-semibold text-white tracking-tight">
                    통산 {pitcherCategory.label} 순위
                  </h2>
                  <div className="flex items-center gap-1.5">
                    {pitcherCategory.isRate && (
                      <Pill>통산 {formatInnings(CAREER_PITCHER_MIN_OUTS)}이닝 이상</Pill>
                    )}
                    <Pill tone="brand">{pitcherCareerRows.length.toLocaleString()}명</Pill>
                  </div>
                </div>
                <RecordTable
                  columns={buildPitcherColumns('career', pitcherCategory, false)}
                  rows={pitcherCareerRows.slice(0, limit)}
                  onOpen={(id) => onOpenPlayer(id, 'PITCHER')}
                  emptyText="조건을 충족한 투수가 없습니다."
                />
                <ShowMore
                  shown={Math.min(limit, pitcherCareerRows.length)}
                  total={pitcherCareerRows.length}
                  step={50}
                  onMore={() => setLimit((n) => n + 50)}
                />
              </section>
            )}
          </>
        )}

        {/* 구단 수비 · 팀워크 타이틀 보드 (시즌 5관왕 스포트라이트 + 다관왕 명예의 전당 + 연도 매트릭스) */}
        {gameMl?.errorAnalytics?.teamTitlesHall && gameMl.errorAnalytics.teamTitlesHall.length > 0 && (() => {
          const ea = gameMl.errorAnalytics!;
          const divKey = titleFamily === '영서' ? '영서' : '북원';
          const divFiltered = ea.teamTitlesHall.filter((t) => t.div === divKey);
          const availableSeasons = Array.from(new Set(divFiltered.map((t) => t.season))).sort((a, b) => b - a);
          const activeSeason =
            titleSeason != null && availableSeasons.includes(titleSeason)
              ? titleSeason
              : (availableSeasons[0] ?? 2026);

          const TITLE_SLOTS = [
            {
              id: 'defense',
              match: (award: string) => award === '짠물 수비왕',
              short: '짠물 수비왕',
              sub: '경기당 최소 실책',
              emoji: '🛡️',
              cardCls: 'border-emerald-500/40 bg-emerald-500/[0.06]',
              metricCls: 'text-emerald-300',
              labelCls: 'text-emerald-300',
            },
            {
              id: 'zeroErr',
              match: (award: string) => award === '무실책 전승' || award === '무실책 필승',
              short: '무실책 승률',
              sub: '0실책 경기 승률',
              emoji: '🏆',
              cardCls: 'border-amber-500/40 bg-amber-500/[0.06]',
              metricCls: 'text-amber-300',
              labelCls: 'text-amber-300',
            },
            {
              id: 'pressure',
              match: (award: string) => award === '내야 압박 1위',
              short: '내야 압박 1위',
              sub: '상대 실책 유발/G',
              emoji: '⚡',
              cardCls: 'border-violet-500/40 bg-violet-500/[0.06]',
              metricCls: 'text-violet-300',
              labelCls: 'text-violet-300',
            },
            {
              id: 'dp',
              match: (award: string) => award === '병살타 명가',
              short: '병살타 명가',
              sub: '경기당 병살 수비',
              emoji: '🔄',
              cardCls: 'border-sky-500/40 bg-sky-500/[0.06]',
              metricCls: 'text-sky-300',
              labelCls: 'text-sky-300',
            },
            {
              id: 'helper',
              match: (award: string) => award === '투수 도우미',
              short: '투수 도우미',
              sub: '최소 비자책 실점률',
              emoji: '🧤',
              cardCls: 'border-cyan-500/40 bg-cyan-500/[0.06]',
              metricCls: 'text-cyan-300',
              labelCls: 'text-cyan-300',
            },
          ] as const;

          const bySeason = new Map<number, typeof divFiltered>();
          // C3: 개명 구단(club_id) 단위로 누적 다관왕을 병합한다 — 모라치기→명성 야구단(#1435) 등
          const teamTally = new Map<string, { key: string; team: string; count: number; latest: number; emojis: string[] }>();
          for (const item of divFiltered) {
            const arr = bySeason.get(item.season) || [];
            arr.push(item);
            bySeason.set(item.season, arr);

            const clubKey = (item as any).club ? String((item as any).club) : item.team;
            const cur = teamTally.get(clubKey) || { key: clubKey, team: item.team, count: 0, latest: item.season, emojis: [] };
            cur.count += 1;
            if (item.season >= cur.latest) {
              cur.latest = item.season;
              cur.team = item.team;
            }
            if (!cur.emojis.includes(item.emoji)) cur.emojis.push(item.emoji);
            teamTally.set(clubKey, cur);
          }

          const dynastyTop = Array.from(teamTally.values())
            .sort((a, b) => b.count - a.count || b.latest - a.latest || a.team.localeCompare(b.team, 'ko'))
            .slice(0, 6);

          const seasonItems = bySeason.get(activeSeason) || [];
          const activeFilterWins = titleFilterTeam ? divFiltered.filter((t) => ((t as any).club ? String((t as any).club) : t.team) === titleFilterTeam) : [];
          const curveZero = ea.leagueCurve?.[0];
          const curveThreePlus = ea.leagueCurve?.[3];
          const winGap =
            curveZero && curveThreePlus
              ? (curveZero.winPct - curveThreePlus.winPct).toFixed(1)
              : null;

          const toggleTeamFilter = (teamName: string) => {
            setTitleFilterTeam((prev) => {
              const next = prev === teamName ? null : teamName;
              if (next) {
                const wins = divFiltered.filter((x) => ((x as any).club ? String((x as any).club) : x.team) === next);
                if (wins.length > 0 && !wins.some((x) => x.season === activeSeason)) {
                  setTitleSeason(wins[0].season);
                }
              }
              return next;
            });
          };

          return (
            <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-5 space-y-4">
              {/* 헤더 + 리그 전환 */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
                  <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                    구단 수비 · 팀워크 타이틀 보드
                  </h2>
                  <div className="inline-flex items-center rounded-lg bg-card-2 p-0.5 border border-line/60">
                    {(['북원', '영서'] as const).map((lg) => (
                      <button
                        key={lg}
                        type="button"
                        onClick={() => {
                          setTitleFamily(lg);
                          setTitleFilterTeam(null);
                          setTitleSeason(null);
                        }}
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-colors ${
                          divKey === lg
                            ? 'bg-brand text-white'
                            : 'text-ink-3 hover:text-white'
                        }`}
                      >
                        {lg} ({FAMILY_META[lg].division})
                      </button>
                    ))}
                  </div>
                </div>

                {curveZero && curveThreePlus && winGap && (
                  <span className="text-[11px] text-ink-2 bg-card-2/70 border border-line/60 rounded-lg px-3 py-1.5">
                    무실책 승률이 3실책+보다 <strong className="text-emerald-300 font-mono">+{winGap}%p</strong> 높습니다
                  </span>
                )}
              </div>

              {/* 리그 전체 실책별 승률 곡선 — 이 화면에서만 전체 곡선으로 단일화 */}
              {ea.leagueCurve && ea.leagueCurve.length >= 2 && (() => {
                const curve = ea.leagueCurve;
                const vals = curve.map((c) => c.winPct);
                const yMin = Math.max(0, Math.floor(Math.min(...vals) / 10) * 10 - 4);
                const yMax = Math.min(100, Math.ceil(Math.max(...vals) / 10) * 10 + 4);
                const cW = 440;
                const cH = 190;
                const cPadL = 38;
                const cPadR = 26;
                const cPadT = 26;
                const cPadB = 50;
                const pW = cW - cPadL - cPadR;
                const pH = cH - cPadT - cPadB;
                const xAt = (i: number) => cPadL + (i / Math.max(1, curve.length - 1)) * pW;
                const yAt = (v: number) => cPadT + pH - ((v - yMin) / Math.max(1, yMax - yMin)) * pH;
                const pts = curve.map((c, i) => `${xAt(i).toFixed(1)},${yAt(c.winPct).toFixed(1)}`).join(' ');
                const yMid = (yMin + yMax) / 2;
                return (
                  <div className="bg-canvas/75 border border-line/70 rounded-xl p-3 sm:p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-white">
                        <Shield className="w-3.5 h-3.5 text-emerald-400" />
                        원주 리그 실책별 승률 곡선
                        <span className="text-[11px] font-normal text-ink-3">(전체 리그 · 2008~2026 박스스코어 실측)</span>
                      </span>
                      <span className="text-[11px] text-ink-3">실책이 늘수록 승률이 어떻게 달라지는지 보여줍니다</span>
                    </div>
                    <svg
                      viewBox={`0 0 ${cW} ${cH}`}
                      className="w-full h-40 sm:h-44 overflow-visible"
                      role="img"
                      aria-label={`원주 리그 실책별 승률 곡선: ${curve.map((c) => `${c.label} ${c.winPct}%`).join(', ')}`}
                    >
                      {[yMin, yMid, yMax].map((v) => (
                        <g key={v}>
                          <line x1={cPadL} y1={yAt(v)} x2={cW - cPadR} y2={yAt(v)} stroke="#2e2e3a" strokeDasharray="2 3" />
                          <text x={cPadL - 6} y={yAt(v) + 4} textAnchor="end" fill="#a7a7bd" fontSize="11.5">
                            {Math.round(v)}%
                          </text>
                        </g>
                      ))}
                      <polyline fill="none" stroke="#34d399" strokeWidth="2.4" points={pts} />
                      {curve.map((c, i) => (
                        <g key={c.key}>
                          <circle
                            cx={xAt(i)}
                            cy={yAt(c.winPct)}
                            r="4.2"
                            fill={i === 0 ? '#34d399' : i === curve.length - 1 ? '#fb7185' : '#38bdf8'}
                            stroke="#131418"
                            strokeWidth="1.5"
                          />
                          <text x={xAt(i)} y={yAt(c.winPct) - 11} textAnchor="middle" fill="#e2e8f0" fontSize="12.5" fontWeight="bold">
                            {c.winPct}%
                          </text>
                          <text x={xAt(i)} y={cH - 20} textAnchor="middle" fill="#a7a7bd" fontSize="12.5">
                            {c.label.replace(' (0E)', '').replace(' 이상', '+')}
                          </text>
                          <text x={xAt(i)} y={cH - 5} textAnchor="middle" fill="#8b93a1" fontSize="10.5">
                            {c.g.toLocaleString()}경기
                          </text>
                        </g>
                      ))}
                    </svg>
                    <p className="text-[11px] text-ink-3 leading-relaxed">
                      실책별 리그 전체 승률 곡선은 이 화면에서만 자세히 볼 수 있고, 팀 전력·경기 브리핑 화면에는 핵심 요약 수치만 표시됩니다.
                    </p>
                  </div>
                );
              })()}

              {/* 역대 다관왕 구단 명예의 전당 스트립 */}
              {dynastyTop.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] font-bold text-ink-3 mr-1">
                    {divKey} 누적 다관왕
                  </span>
                  {dynastyTop.map((t, idx) => {
                    const active = titleFilterTeam === t.key;
                    const rankBadge = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}`;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => toggleTeamFilter(t.key)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all ${
                          active
                            ? 'bg-amber-400/20 border-amber-400 text-amber-200 ring-1 ring-amber-400/40'
                            : 'bg-card-2/80 border-line/60 text-ink-2 hover:border-white/30 hover:text-white'
                        }`}
                        title="클릭하여 이 구단의 수상 이력만 강조하기"
                      >
                        <span>{rankBadge}</span>
                        <span className="truncate max-w-[110px]">{t.team}</span>
                        <span className={`font-mono tabular-nums ${active ? 'text-amber-300' : 'text-brand-soft'}`}>
                          {t.count}회
                        </span>
                      </button>
                    );
                  })}
                  {titleFilterTeam && (
                    <button
                      type="button"
                      onClick={() => setTitleFilterTeam(null)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold bg-white/10 text-ink-2 hover:text-white transition-colors"
                    >
                      선택 해제 × ({activeFilterWins.length}건)
                    </button>
                  )}
                </div>
              )}

              {/* 연도 선택 필 + 선택 시즌 5대 타이틀 스포트라이트 */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 max-w-full">
                    {availableSeasons.map((yr) => {
                      const isSel = yr === activeSeason;
                      const hasTeamWin =
                        titleFilterTeam != null &&
                        (bySeason.get(yr) || []).some((x) => ((x as any).club ? String((x as any).club) : x.team) === titleFilterTeam);
                      return (
                        <button
                          key={yr}
                          type="button"
                          onClick={() => setTitleSeason(yr)}
                          className={`relative px-2.5 py-1 rounded-lg text-xs font-mono font-bold shrink-0 transition-colors ${
                            isSel
                              ? 'bg-coral text-white'
                              : hasTeamWin
                                ? 'bg-amber-400/15 text-amber-200 border border-amber-400/40 hover:bg-amber-400/25'
                                : 'bg-card-2/70 text-ink-3 hover:text-white'
                          }`}
                        >
                          {yr}
                          {hasTeamWin && !isSel && (
                            <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-amber-400 align-middle" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[11px] text-ink-3 shrink-0">
                    {activeSeason}시즌 {divKey}리그 5대 구단 타이틀
                  </span>
                </div>

                {/* 5열 스포트라이트 (연도 혼재 완전 방지) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  {TITLE_SLOTS.map((slot) => {
                    const hit = seasonItems.find((item) => slot.match(item.award));
                    const isMatchTeam = !titleFilterTeam || hit?.team === titleFilterTeam;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        disabled={!hit}
                        onClick={() => hit && toggleTeamFilter(hit.team)}
                        className={`text-left rounded-xl border p-3 transition-all flex flex-col justify-between gap-2 ${
                          hit ? slot.cardCls : 'border-line/40 bg-card-2/40 opacity-50'
                        } ${
                          hit && titleFilterTeam && isMatchTeam
                            ? 'ring-2 ring-amber-400/70'
                            : hit && titleFilterTeam && !isMatchTeam
                              ? 'opacity-40'
                              : 'hover:brightness-110'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            <div className={`text-xs font-extrabold flex items-center gap-1 ${slot.labelCls}`}>
                              <span>{hit?.emoji || slot.emoji}</span>
                              <span>{hit?.award || slot.short}</span>
                            </div>
                            <p className="text-[10px] text-ink-3 mt-0.5">{slot.sub}</p>
                          </div>
                        </div>

                        <div className="pt-1 border-t border-white/[0.06]">
                          <p className="text-sm font-black text-white truncate">
                            {hit ? hit.team : '—'}
                          </p>
                          <p className={`text-xs font-mono font-bold tabular-nums mt-0.5 ${slot.metricCls}`}>
                            {hit ? hit.metric : '집계 부족'}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 역대 시즌 × 5대 부문 매트릭스 토글 및 본문 */}
              {availableSeasons.length > 1 && (
                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setTitleShowAll((v) => !v)}
                    className="w-full h-9 rounded-lg bg-card-2 hover:bg-white/10 text-xs font-bold text-ink-2 hover:text-white inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${titleShowAll ? 'rotate-180' : ''}`} />
                    {titleShowAll
                      ? '역대 시즌 매트릭스 접기'
                      : `역대 ${availableSeasons.length}개 시즌(${availableSeasons[availableSeasons.length - 1]}~${availableSeasons[0]}) ${divKey}리그 타이틀 매트릭스 한눈에 보기`}
                  </button>

                  {titleShowAll && (
                    <>
                      {/* 데스크톱: 연도(행) × 5대 타이틀(열) 12줄 매트릭스 */}
                      <div className="hidden md:block overflow-x-auto rounded-xl border border-line/60 bg-canvas/35">
                        <table className="w-full border-collapse text-xs">
                          <thead>
                            <tr className="bg-black/30 text-ink-3 border-b border-line/60">
                              <th className="py-2 px-3 text-left font-bold whitespace-nowrap">시즌</th>
                              {TITLE_SLOTS.map((slot) => (
                                <th key={slot.id} className="py-2 px-2.5 text-left font-bold whitespace-nowrap">
                                  <span className="mr-1">{slot.emoji}</span>
                                  {slot.short}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line/40">
                            {availableSeasons.map((yr) => {
                              const rowItems = bySeason.get(yr) || [];
                              const isActiveRow = yr === activeSeason;
                              return (
                                <tr
                                  key={yr}
                                  {...rowActivateProps(() => setTitleSeason(yr), `${yr}시즌 타이틀 보기`)}
                                  className={`cursor-pointer transition-colors ${
                                    isActiveRow ? 'bg-brand/10' : 'hover:bg-white/[0.03]'
                                  }`}
                                >
                                  <td className="py-2 px-3 font-mono font-black text-white whitespace-nowrap">
                                    {yr}
                                    {isActiveRow && (
                                      <span className="ml-1.5 text-[10px] font-sans font-bold text-coral">선택</span>
                                    )}
                                  </td>
                                  {TITLE_SLOTS.map((slot) => {
                                    const hit = rowItems.find((x) => slot.match(x.award));
                                    const isHighlighted = titleFilterTeam != null && hit?.team === titleFilterTeam;
                                    const isDimmed = titleFilterTeam != null && hit?.team !== titleFilterTeam;
                                    return (
                                      <td
                                        key={slot.id}
                                        className={`py-2 px-2.5 align-top transition-opacity ${
                                          isDimmed ? 'opacity-35' : ''
                                        }`}
                                      >
                                        {hit ? (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setTitleSeason(yr);
                                              toggleTeamFilter(hit.team);
                                            }}
                                            className={`text-left rounded-md px-1.5 py-0.5 -mx-1.5 transition-colors w-full ${
                                              isHighlighted
                                                ? 'bg-amber-400/20 ring-1 ring-amber-400/50'
                                                : 'hover:bg-white/[0.06]'
                                            }`}
                                          >
                                            <div className="font-bold text-white truncate max-w-[135px]">
                                              {hit.team}
                                            </div>
                                            <div className={`text-[10px] font-mono tabular-nums ${slot.metricCls}`}>
                                              {hit.metric}
                                            </div>
                                          </button>
                                        ) : (
                                          <span className="text-ink-3">—</span>
                                        )}
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* 모바일: 연도별 그룹 컴팩트 카드 */}
                      <div className="md:hidden space-y-2.5">
                        {availableSeasons.map((yr) => {
                          const rowItems = bySeason.get(yr) || [];
                          return (
                            <div
                              key={yr}
                              className="rounded-xl border border-line/60 bg-card-2/60 p-3 space-y-2"
                            >
                              <div className="flex items-center justify-between">
                                <button
                                  type="button"
                                  onClick={() => setTitleSeason(yr)}
                                  className="text-xs font-mono font-black text-white flex items-center gap-1.5"
                                >
                                  <span>{yr} 시즌</span>
                                  <span className="text-[10px] font-sans text-brand-soft">{divKey}</span>
                                </button>
                                <span className="text-[10px] text-ink-3">{rowItems.length}종 타이틀</span>
                              </div>
                              <div className="divide-y divide-white/[0.05]">
                                {TITLE_SLOTS.map((slot) => {
                                  const hit = rowItems.find((x) => slot.match(x.award));
                                  if (!hit) return null;
                                  const isHighlighted = titleFilterTeam != null && hit.team === titleFilterTeam;
                                  const isDimmed = titleFilterTeam != null && hit.team !== titleFilterTeam;
                                  return (
                                    <button
                                      key={slot.id}
                                      type="button"
                                      onClick={() => toggleTeamFilter(hit.team)}
                                      className={`w-full py-1.5 flex items-center justify-between gap-2 text-left transition-opacity ${
                                        isDimmed ? 'opacity-35' : ''
                                      } ${isHighlighted ? 'text-amber-200' : ''}`}
                                    >
                                      <span className="text-[11px] text-ink-2 shrink-0">
                                        {hit.emoji} {hit.award}
                                      </span>
                                      <span className="text-xs font-bold text-white truncate flex-1 text-right">
                                        {hit.team}
                                      </span>
                                      <span className={`text-[10px] font-mono tabular-nums shrink-0 ${slot.metricCls}`}>
                                        {hit.metric}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </section>
          );
        })()}
        {playoffSummary && (
          <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">🏆 포스트시즌(가을야구)</h2>
              <span className="text-[11px] text-ink-3">
                2011~2026 · {playoffSummary.meta?.games ?? 0}경기 · 정규리그 공식 기록과 분리해 집계
              </span>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-bold text-amber-300 mb-1.5">역대 우승 · 준우승</p>
                <div className="max-h-72 overflow-y-auto rounded-lg border border-line/60 divide-y divide-line/40">
                  {(playoffSummary.champions || []).map((c: any, i: number) => (
                    <div key={i} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11.5px]">
                      <span className="text-ink-3 font-mono tabular-nums shrink-0">{c.season} {c.league_norm}</span>
                      {c.final_confidence === 'needs_check' ? (
                        <span className="text-amber-200 font-bold">미확정(보류) · {c.final_score}</span>
                      ) : (
                        <span className="text-white font-bold truncate">
                          🏆 {c.champion} <span className="text-ink-3 font-normal">vs</span> {c.runner_up}{' '}
                          <span className="text-brand-soft font-mono tabular-nums">{c.final_score}</span>
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div className="space-y-3">
                <div>
                  <p className="text-xs font-bold text-amber-300 mb-1.5">가을야구 통산 홈런 TOP 5</p>
                  <div className="rounded-lg border border-line/60 divide-y divide-line/40">
                    {(playoffSummary.battingTopHr || []).slice(0, 5).map((r: any, i: number) => (
                      <button
                        key={r.id}
                        type="button"
                        {...rowActivateProps(() => onOpenPlayer(r.id, 'BATTER'), `${r.n} 선수 프로필 열기`)}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11.5px] hover:bg-white/[0.04]"
                      >
                        <span className="text-amber-300 font-mono font-bold w-5 text-left">{i + 1}</span>
                        <span className="text-white font-bold flex-1 text-left truncate">{r.n}</span>
                        <span className="text-ink-3 font-mono tabular-nums">{r.g}G · OPS {Number(r.ops).toFixed(3)}</span>
                        <span className="text-amber-300 font-mono font-black tabular-nums">{r.hr}홈런</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-bold text-emerald-300 mb-1.5">가을야구 통산 탈삼진 TOP 3</p>
                  <div className="rounded-lg border border-line/60 divide-y divide-line/40">
                    {(playoffSummary.pitchingTopSo || []).slice(0, 3).map((r: any, i: number) => (
                      <button
                        key={r.id}
                        type="button"
                        {...rowActivateProps(() => onOpenPlayer(r.id, 'PITCHER'), `${r.n} 선수 프로필 열기`)}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11.5px] hover:bg-white/[0.04]"
                      >
                        <span className="text-emerald-300 font-mono font-bold w-5 text-left">{i + 1}</span>
                        <span className="text-white font-bold flex-1 text-left truncate">{r.n}</span>
                        <span className="text-ink-3 font-mono tabular-nums">{r.g}G · {r.ip}이닝</span>
                        <span className="text-emerald-300 font-mono font-black tabular-nums">{r.so}K</span>
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-[11px] text-ink-3 leading-relaxed">
                  ※ 2021 영서리그 결승(원주다저스 5:5 명성S)은 협회 미표기로 우승이 확정되지 않아 '미확정(보류)'로 두었습니다. 정규리그 티어·골든글러브·규정타석 기록에는 포스트시즌 경기를 합산하지 않습니다.
                </p>
              </div>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
