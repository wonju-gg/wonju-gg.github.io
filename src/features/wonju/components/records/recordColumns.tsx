import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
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

type ColumnDef = {
  key: string;
  label: string;
  align?: 'left' | 'right';
  className?: string;
  render: (row: any) => ReactNode;
};

const num = (value: number) => <span className="tabular-nums">{value}</span>;

/** 모바일 컴팩트 목록에서 쓰는 짧은 열 이름 */
const SHORT_LABEL: Record<string, string> = {
  rank: '순위',
  year: '연도',
  player: '선수',
  team: '소속',
  period: '기간',
  ab: '타수',
  h: '안타',
  avg: '타율',
  hr: '홈런',
  hrOtf: '장외홈런',
  hrG: '그라운드홈런',
  rbi: '타점',
  r: '득점',
  sb: '도루',
  obp: '출루율',
  ops: 'OPS',
  outs: '이닝',
  w: '승',
  so: '탈삼진',
  eraSafe: 'ERA',
  sv: '세이브',
  hld: '홀드',
  npTotal: '투구수',
  whipSafe: 'WHIP',
  winPctSafe: '승률'
};

const shortLabel = (col: ColumnDef) => SHORT_LABEL[col.key] || col.label;

/** 부문 라벨에서 장식 이모지를 떼어 문장에 쓴다 (예: '🚀 장외홈런' → '장외홈런') */
export function cleanCategoryLabel(label: string) {
  return String(label || '').replace(/^[^\uAC00-\uD7A3a-zA-Z0-9]+/, '').trim();
}

/**
 * 기록실 랭킹 표 상단 1줄 — 현재 정렬 방향(↓ 높은 순 / ↑ 낮은 순) + 이 부문의 자격 기준.
 * 지표·계산식은 바꾸지 않고 표 머리 위에서 딱 한 줄로 안내한다.
 */
export function RecordSortBasis({ dir, eligibility }: { dir: 'asc' | 'desc'; eligibility: string }) {
  return (
    <p
      data-testid="records-sort-basis"
      className="mb-1.5 sm:mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-tight text-ink-2"
    >
      <span
        className={`inline-flex items-center rounded-md px-1.5 py-0.5 border text-[11px] font-bold whitespace-nowrap ${
          dir === 'asc'
            ? 'bg-sky-500/10 border-sky-400/30 text-sky-200'
            : 'bg-amber-500/10 border-amber-400/30 text-amber-200'
        }`}
      >
        {dir === 'asc' ? '↑ 낮은 순' : '↓ 높은 순'}
      </span>
      <span aria-hidden="true" className="text-ink-3">
        ·
      </span>
      <span className="font-semibold break-keep">자격: {eligibility}</span>
    </p>
  );
}

export function buildColumns(
  mode: Mode,
  category: RecordCategory,
  showCompetition: boolean
): Column[] {
  const hl = (key: string) => (key === category.key ? 'text-white font-extrabold' : 'text-slate-200');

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
                <span className="text-sm font-bold text-white tabular-nums whitespace-nowrap">{r.year}</span>
                {showCompetition && r.competition.replace(/^\d{4}\s*/, '') !== `${r.family}리그` && (
                  <span className="text-[11px] text-ink-3 leading-none whitespace-nowrap">{r.competition}</span>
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
      className: 'w-[18%]',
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
      // PC(1440)에서 소속 열이 혼자 넓어지지 않게 비율 폭을 주고, 남는 폭은 수치 열들이 나눠 갖는다
      className: 'hidden sm:table-cell w-[16%]',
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
              <span className="text-sm font-semibold text-white tabular-nums whitespace-nowrap">{r.year}</span>
              <span className="block text-[11px] text-ink-3 truncate max-w-[84px] whitespace-nowrap">{r.competition}</span>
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
      className: 'w-[18%]',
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
      // PC(1440)에서 소속 열이 혼자 넓어지지 않게 비율 폭을 주고, 남는 폭은 수치 열들이 나눠 갖는다
      className: 'hidden sm:table-cell w-[16%]',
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

// ============================================================================
// 모바일(<640px) 컴팩트 목록 — 순위 | 선수·소속 | 핵심 수치 가 한 화면에
// ============================================================================
function MobileRecordList({
  columns,
  rows,
  onOpen,
  primaryKey
}: {
  columns: ColumnDef[];
  rows: any[];
  onOpen: (playerId: string) => void;
  primaryKey?: string;
}) {
  const leadCol = columns.find((c) => c.key === 'rank' || c.key === 'year') || columns[0];
  const primaryCol = columns.find((c) => c.key === primaryKey) || columns[columns.length - 1];
  const secondaryCols = columns.filter(
    (c) =>
      c.key !== leadCol.key &&
      c.key !== 'player' &&
      c.key !== 'team' &&
      c.key !== 'period' &&
      c.key !== primaryCol.key
  );

  return (
    <div className="sm:hidden" data-mobile-records>
      <div
        className={`grid ${
          leadCol.key === 'year' ? 'grid-cols-[42px_minmax(0,1fr)_auto]' : 'grid-cols-[34px_minmax(0,1fr)_auto]'
        } items-center gap-2 rounded-t-xl bg-card-2/70 px-2 py-1 text-xs font-semibold text-ink-3`}
      >
        <span className="text-center whitespace-nowrap">{leadCol.key === 'year' ? '연도' : '순위'}</span>
        <span>선수 · 소속</span>
        <span className="text-right">{shortLabel(primaryCol)}</span>
      </div>
      <ul className="divide-y divide-line/60">
        {rows.map((row) => {
          const baseTeam = row.year === '통산' && row.period ? `${row.team} · ${row.period}` : row.team;
          const comp = String(row.competition || '').replace(/^\d{4}\s*/, '');
          const showComp = !!comp && comp !== `${row.family}리그` && comp !== '전체';
          const teamLine = [baseTeam, showComp ? comp : null].filter(Boolean).join(' · ');
          return (
            <li key={`${row.player.id}-${row.year}-${row.competition}`}>
              <div
                {...rowActivateProps(() => onOpen(row.player.id), `${row.player.name} 선수 도감 열기`)}
                data-mobile-row
                data-rank={row.rank}
                className={`grid w-full ${
                  leadCol.key === 'year' ? 'grid-cols-[42px_minmax(0,1fr)_auto]' : 'grid-cols-[34px_minmax(0,1fr)_auto]'
                } items-center gap-2 px-1.5 py-2.5 cursor-pointer hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-gold transition-colors`}
              >
                <span className="text-center whitespace-nowrap">
                  {leadCol.key === 'year' ? (
                    <span className="font-mono text-[15px] font-bold text-white tabular-nums whitespace-nowrap">{row.year}</span>
                  ) : (
                    leadCol.render(row)
                  )}
                </span>
                <div className="min-w-0">
                  {/* 모바일 압축(2026-12-26): 이름과 소속을 한 줄에 두어 1~3위가 첫 화면에 들어오게 한다 */}
                  <div className="flex items-baseline gap-1.5 min-w-0">
                    <span className="shrink-0 max-w-[72%] truncate text-[15px] font-semibold leading-tight text-white">{row.player.name}</span>
                    <span className="min-w-0 flex-1 truncate text-xs leading-snug text-ink-2" title={teamLine}>
                      {teamLine}
                    </span>
                    {row.ties > 0 && <span className="shrink-0 text-[11px] text-ink-3">외 {row.ties}명</span>}
                  </div>
                  {secondaryCols.length > 0 && (
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] leading-tight text-ink-3 tabular-nums">
                      {secondaryCols.map((c) => (
                        <span key={c.key} className="whitespace-nowrap">
                          <span className="text-ink-3/80">{shortLabel(c)}</span> {c.render(row)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="shrink-0 text-right leading-none text-white [&_span]:font-bold">
                  <div className="text-[22px] font-bold leading-none tabular-nums tracking-tight">{primaryCol.render(row)}</div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function RecordTable({
  columns,
  rows,
  onOpen,
  emptyText,
  mobilePrimaryKey
}: {
  columns: ColumnDef[];
  rows: any[];
  onOpen: (playerId: string) => void;
  emptyText: string;
  mobilePrimaryKey?: string;
}) {
  if (rows.length === 0) {
    return <p className="py-10 text-center text-sm text-ink-3">{emptyText}</p>;
  }
  return (
    <>
      <MobileRecordList columns={columns} rows={rows} onOpen={onOpen} primaryKey={mobilePrimaryKey} />
      <div className="hidden sm:block overflow-x-auto overscroll-x-contain -mx-1 px-1">
        <table className="w-full border-collapse min-w-[520px] tabular-nums">
          <thead>
            <tr className="h-9 bg-card-2/70 text-xs text-ink-3">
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
          <tbody className="divide-y divide-line/60">
            {rows.map((row) => (
              <tr
                key={`${row.player.id}-${row.year}-${row.competition}`}
                {...rowActivateProps(() => onOpen(row.player.id), `${row.player.name} 선수 도감 열기`)}
                className="h-12 cursor-pointer hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:outline focus-visible:outline-1 focus-visible:outline-gold transition-colors"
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
    </>
  );
}

// ============================================================================
// 선배님 친화 페이지네이션 — ‹ 이전 | 1 / N | 다음 › (높이 44px+, 다크 네이비 + 시안)
// ============================================================================
export function RecordPagination({
  page,
  totalPages,
  total,
  pageSize,
  onChange,
  subLabel
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onChange: (next: number) => void;
  /** 중앙 보조 문구. 없으면 '1–10위 · 총 47명' */
  subLabel?: string;
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const prevDisabled = page <= 1;
  const nextDisabled = page >= totalPages;
  const btnCls =
    'inline-flex min-h-[46px] flex-1 sm:flex-none sm:min-w-[104px] items-center justify-center gap-1 rounded-xl border border-line bg-card-2 px-3 text-sm font-semibold text-slate-100 transition-colors hover:bg-white/[0.08] hover:border-white/20 active:bg-white/[0.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:border-white/5 disabled:bg-white/[0.02] disabled:text-ink-3/50';

  return (
    <div
      className="mt-4 flex items-center justify-between gap-1.5 rounded-2xl border border-line/70 bg-card-2/50 p-1.5 sm:p-2"
      data-records-pagination
      data-page={page}
      data-total-pages={totalPages}
    >
      <button
        type="button"
        onClick={() => onChange(page - 1)}
        disabled={prevDisabled}
        aria-label="이전 페이지"
        className={btnCls}
      >
        <ChevronLeft className="w-4 h-4 shrink-0" aria-hidden="true" /> 이전
      </button>
      <div className="min-w-0 px-1 text-center leading-tight" aria-live="polite">
        <div className="font-mono text-base font-bold tracking-tight text-white tabular-nums">
          {page} / {totalPages}
        </div>
        <div className="whitespace-nowrap text-[11px] font-medium text-ink-3 tabular-nums">
          {subLabel ?? `${from}–${to}위 · 총 ${total.toLocaleString()}명`}
        </div>
      </div>
      <button
        type="button"
        onClick={() => onChange(page + 1)}
        disabled={nextDisabled}
        aria-label="다음 페이지"
        className={btnCls}
      >
        다음 <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * 10명 단위로 잘라 보여주는 기록 표 + 페이지네이션.
 * - resetKey(리그·연도·부문·모드·선수/투수)가 바뀌면 자동으로 1페이지로 리셋
 * - 페이지를 넘기면 가장 가까운 순위 카드(section) 상단으로 부드럽게 스크롤
 */
export function PaginatedRecordTable({
  columns,
  rows,
  onOpen,
  emptyText,
  primaryKey,
  resetKey,
  pageSize = 10,
  subLabelBuilder
}: {
  columns: ColumnDef[];
  rows: any[];
  onOpen: (playerId: string) => void;
  emptyText: string;
  primaryKey: string;
  resetKey: string;
  pageSize?: number;
  subLabelBuilder?: (from: number, to: number, total: number) => string;
}) {
  const [page, setPage] = useState(1);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  const pageRows = rows.slice(start, start + pageSize);

  const handleChange = (next: number) => {
    const clamped = Math.min(Math.max(1, next), totalPages);
    if (clamped === safePage) return;
    setPage(clamped);
    requestAnimationFrame(() => {
      const card = wrapRef.current?.closest('section');
      card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  if (total === 0) {
    return <p className="py-10 text-center text-sm text-ink-3">{emptyText}</p>;
  }

  const from = start + 1;
  const to = Math.min(start + pageSize, total);

  return (
    <div ref={wrapRef}>
      <RecordTable
        columns={columns}
        rows={pageRows}
        onOpen={onOpen}
        emptyText={emptyText}
        mobilePrimaryKey={primaryKey}
      />
      <RecordPagination
        page={safePage}
        totalPages={totalPages}
        total={total}
        pageSize={pageSize}
        onChange={handleChange}
        subLabel={subLabelBuilder ? subLabelBuilder(from, to, total) : undefined}
      />
    </div>
  );
}
