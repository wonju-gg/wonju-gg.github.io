import type { ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { formatInnings, formatRate } from '../../domain';
import type {
  PitcherRecordCategory,
  RankedEntry,
  RankedPitcherEntry,
  RecordCategory
} from '../../records';
import { RankNumber } from '../Chrome';
import { rowActivateProps } from '../Shared';
import type { Mode } from './recordsMeta';

export type Column = {
  key: string;
  label: string;
  align?: 'left' | 'right';
  className?: string;
  render: (row: RankedEntry) => ReactNode;
};

const num = (value: number) => <span className="tabular-nums">{value}</span>;

export function buildColumns(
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

export function buildPitcherColumns(mode: Mode, category: PitcherRecordCategory, showYear: boolean): {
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

export function RecordTable({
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
      <table className="w-full border-collapse min-w-[520px] sm:min-w-0 tabular-nums">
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

export function ShowMore({
  shown,
  total,
  step,
  onMore,
  onCollapse
}: {
  shown: number;
  total: number;
  step: number;
  onMore: () => void;
  /** 펼침이 끝났을 때 '접기' 버튼을 노출하려면 전달 */
  onCollapse?: () => void;
}) {
  if (shown >= total) {
    if (!onCollapse) return null;
    return (
      <button
        type="button"
        onClick={onCollapse}
        aria-expanded="true"
        className="mt-2 w-full min-h-[44px] rounded-xl border border-line/70 bg-card-2/80 hover:bg-white/[0.07] text-[13px] font-bold text-ink-2 hover:text-white inline-flex items-center justify-center gap-1.5 transition-colors"
      >
        <ChevronUp className="w-4 h-4" />
        접기
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onMore}
      aria-expanded="false"
      className="group mt-2 w-full min-h-[44px] rounded-xl border border-brand/35 bg-gradient-to-r from-brand/15 via-sky-500/10 to-transparent hover:from-brand/25 hover:border-brand/60 text-[13px] font-bold text-brand-soft hover:text-white inline-flex items-center justify-center gap-1.5 transition-colors"
    >
      <ChevronDown className="w-4 h-4 transition-transform group-hover:translate-y-0.5" />
      더보기 (+{Math.min(step, total - shown).toLocaleString()}명)
    </button>
  );
}
