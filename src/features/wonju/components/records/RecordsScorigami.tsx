import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  CalendarDays,
  Flag,
  Flame,
  History,
  LayoutGrid,
  Map as MapIcon,
  MousePointerClick,
  RefreshCw,
  Sparkles,
  Target
} from 'lucide-react';
import { loadScorigamiData } from '../../dataClient';
import {
  SCORIGAMI_LEAGUE_LABEL,
  formatScorigamiDate,
  leagueCount,
  leagueEdgeDate,
  leagueEdgeGame,
  scoreKey,
  splitHomeAwayScore,
  type ScorigamiData,
  type ScorigamiGameRef,
  type ScorigamiHighlightGame,
  type ScorigamiLeagueFilter,
  type ScorigamiScoreRecord
} from '../../scorigami';
import { HelpTip, MethodologyDetails } from '../Shared';

// ============================================================================
// 🗺️ 원주 스코리가미 (Scorigami)
//   승팀 점수 × 패팀 점수 조합 지도 — 2008~2026 정규리그(북원 2부 · 영서 3부)
//   · 2010 시즌(공식 기록 없음) · 몰수/기권 · 2011 토요리그 제외
//   · '스코리가미' 탭을 열 때만 scorigami.json 지연 로드(홈 초기 번들 0KB)
//   · 승팀 점수 >= 패팀 점수 삼각형만 — 칸을 누르면 최초·최근 경기 카드
// ============================================================================

const FILTERS: { id: ScorigamiLeagueFilter; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'bukwon', label: '북원 (2부)' },
  { id: 'yeongseo', label: '영서 (3부)' }
];

type HighlightCard = {
  id: string;
  label: string;
  key: string;
  w: number;
  l: number;
  caption: string;
  note: string;
};

const CARD_ICON: Record<string, ReactNode> = {
  highest: <Flame className="w-3.5 h-3.5 text-gold-soft" aria-hidden="true" />,
  blowout: <Target className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />,
  latest: <Sparkles className="w-3.5 h-3.5 text-brand-soft" aria-hidden="true" />
};

/** 격자판 셀 색상 — 미출현(어두운 슬레이트) / 1회(골드 림) / 2~9회(에메랄드 중) / 10~49회(에메랄드 진) / 50회+(골드-시안) */
function cellVisual(count: number, selected: boolean): { className: string; style?: CSSProperties } {
  let className = '';
  let style: CSSProperties | undefined;
  if (count <= 0) {
    className = 'bg-[#151f33] text-transparent hover:bg-[#1d2c47]';
  } else if (count === 1) {
    className =
      'bg-[rgba(229,184,75,0.16)] text-[#f1d58c] shadow-[inset_0_0_0_1px_#e5b84b] hover:bg-[rgba(229,184,75,0.24)]';
  } else if (count <= 9) {
    className = 'bg-[rgba(79,148,120,0.46)] text-[#d8ece3] hover:bg-[rgba(79,148,120,0.62)]';
  } else if (count <= 49) {
    className = 'bg-[#3b7560] text-white hover:bg-[#458a70]';
  } else {
    className = 'text-[#0b1120] hover:brightness-110';
    style = { background: 'linear-gradient(135deg,#f5e7bf 0%,#e5b84b 48%,#8cc3ca 100%)' };
  }
  if (selected) {
    style = {
      ...(style ?? {}),
      boxShadow:
        count === 1
          ? 'inset 0 0 0 1px #e5b84b, 0 0 0 2px #ffffff, 0 0 0 4px rgba(229,184,75,0.85)'
          : '0 0 0 2px #ffffff, 0 0 0 4px rgba(229,184,75,0.85)'
    };
  }
  return { className, style };
}

function RecordCard({ label, game, icon }: { label: string; game: ScorigamiGameRef; icon: ReactNode }) {
  const { hs, as } = splitHomeAwayScore(game.score);
  const homeWin = hs > as;
  const awayWin = as > hs;
  return (
    <div className="rounded-lg border border-line/70 bg-card px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-bold text-gold-soft inline-flex items-center gap-1">
          {icon}
          {label}
        </p>
        <p className="text-[11px] text-ink-3 tabular-nums inline-flex items-center gap-1">
          <CalendarDays className="w-3 h-3" aria-hidden="true" />
          {formatScorigamiDate(game.date)}
        </p>
      </div>
      <p className="mt-0.5 text-[10px] text-ink-3">
        {game.season}시즌 ·{' '}
        {game.league === '북원' ? '북원리그 (2부)' : game.league === '영서' ? '영서리그 (3부)' : game.league}
      </p>
      <div className="mt-1.5 flex items-center gap-2">
        <span
          className={`flex-1 min-w-0 text-right text-[12px] leading-snug break-keep ${
            homeWin ? 'font-bold text-white' : 'text-ink-2'
          }`}
        >
          {game.home}
        </span>
        <span className="shrink-0 inline-flex items-center rounded-md bg-card-2 px-2 py-1 text-[15px] font-black tabular-nums leading-none">
          <span className={homeWin ? 'text-gold-soft' : 'text-white'}>{hs}</span>
          <span className="mx-0.5 text-ink-3">:</span>
          <span className={awayWin ? 'text-gold-soft' : 'text-white'}>{as}</span>
        </span>
        <span
          className={`flex-1 min-w-0 text-left text-[12px] leading-snug break-keep ${
            awayWin ? 'font-bold text-white' : 'text-ink-2'
          }`}
        >
          {game.away}
        </span>
      </div>
      <p className="mt-1 text-[10px] text-ink-3">왼쪽 홈 · 오른쪽 원정</p>
    </div>
  );
}

export function RecordsScorigami() {
  const [data, setData] = useState<ScorigamiData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [filter, setFilter] = useState<ScorigamiLeagueFilter>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const cellElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());

  const load = useCallback(() => {
    let alive = true;
    setStatus('loading');
    loadScorigamiData()
      .then((d) => {
        if (!alive) return;
        if (!d || !d.scores || !d.meta) {
          setStatus('error');
          return;
        }
        setData(d);
        setStatus('ready');
        setSelectedKey((cur) => cur ?? d.highlights?.mostCommon?.[0]?.key ?? Object.keys(d.scores)[0] ?? null);
      })
      .catch(() => {
        if (alive) setStatus('error');
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => load(), [load]);

  const entries = useMemo(() => {
    if (!data) return [] as { key: string; rec: ScorigamiScoreRecord }[];
    return Object.keys(data.scores).map((key) => ({ key, rec: data.scores[key] }));
  }, [data]);

  const filtered = useMemo(
    () => entries.filter(({ rec }) => leagueCount(rec, filter) > 0),
    [entries, filter]
  );

  const kpis = useMemo(() => {
    if (!data) return null;
    const total = filter === 'all' ? data.meta.totalGames : data.meta.byLeague[filter];
    let top: { key: string; w: number; l: number; total: number } | null = null;
    for (const { key, rec } of filtered) {
      const t = rec.w + rec.l;
      if (!top || t > top.total || (t === top.total && rec.w - rec.l > top.w - top.l)) {
        top = { key, w: rec.w, l: rec.l, total: t };
      }
    }
    return { total, unique: filtered.length, top };
  }, [data, filter, filtered]);

  const top5 = useMemo(
    () =>
      [...filtered]
        .sort(
          (a, b) =>
            leagueCount(b.rec, filter) - leagueCount(a.rec, filter) ||
            b.rec.w - a.rec.w ||
            a.rec.l - b.rec.l
        )
        .slice(0, 5)
        .map(({ key, rec }) => ({ key, w: rec.w, l: rec.l, count: leagueCount(rec, filter) })),
    [filtered, filter]
  );

  const cards = useMemo<HighlightCard[]>(() => {
    if (!data) return [];
    if (filter === 'all') {
      const toCard = (id: string, label: string, g: ScorigamiHighlightGame, caption: string): HighlightCard => ({
        id,
        label,
        key: g.key,
        w: g.w,
        l: g.l,
        caption,
        note: `${formatScorigamiDate(g.date)} · ${g.home} ${g.score} ${g.away}`
      });
      const hs = data.highlights.highestScoring;
      const bb = data.highlights.biggestBlowout;
      const lu = data.highlights.latestUnique;
      const out: HighlightCard[] = [
        toCard('highest', '최다 득점 경기', hs, `합작 ${hs.total}점`),
        toCard('blowout', '최대 점수차 경기', bb, `${bb.margin}점 차`)
      ];
      if (lu) out.push(toCard('latest', '최근 처음 나온 스코어', lu, '딱 1번뿐인 스코어'));
      return out;
    }
    const lk = filter;
    const noteFor = (rec: ScorigamiScoreRecord) => {
      const g = leagueEdgeGame(rec, lk, 'last');
      return g ? `${formatScorigamiDate(g.date)} · ${g.home} ${g.score} ${g.away}` : SCORIGAMI_LEAGUE_LABEL[lk];
    };
    const topTotal = [...filtered].sort(
      (a, b) =>
        b.rec.w + b.rec.l - (a.rec.w + a.rec.l) ||
        b.rec.w - b.rec.l - (a.rec.w - a.rec.l) ||
        leagueCount(b.rec, lk) - leagueCount(a.rec, lk)
    )[0];
    const topMargin = [...filtered].sort(
      (a, b) =>
        b.rec.w - b.rec.l - (a.rec.w - a.rec.l) ||
        b.rec.w + b.rec.l - (a.rec.w + a.rec.l) ||
        leagueCount(b.rec, lk) - leagueCount(a.rec, lk)
    )[0];
    const latestUnique = [...filtered]
      .filter(({ rec }) => leagueCount(rec, lk) === 1)
      .sort((a, b) => leagueEdgeDate(b.rec, lk, 'last').localeCompare(leagueEdgeDate(a.rec, lk, 'last')))[0];
    const out: HighlightCard[] = [];
    if (topTotal) {
      const r = topTotal.rec;
      out.push({
        id: 'highest',
        label: '최다 득점 스코어',
        key: topTotal.key,
        w: r.w,
        l: r.l,
        caption: `합작 ${r.w + r.l}점 · ${leagueCount(r, lk)}회`,
        note: noteFor(r)
      });
    }
    if (topMargin) {
      const r = topMargin.rec;
      out.push({
        id: 'blowout',
        label: '최대 점수차 스코어',
        key: topMargin.key,
        w: r.w,
        l: r.l,
        caption: `${r.w - r.l}점 차 · ${leagueCount(r, lk)}회`,
        note: noteFor(r)
      });
    }
    if (latestUnique) {
      const r = latestUnique.rec;
      out.push({
        id: 'latest',
        label: '최근 처음 나온 스코어',
        key: latestUnique.key,
        w: r.w,
        l: r.l,
        caption: '딱 1번뿐인 스코어',
        note: noteFor(r)
      });
    }
    return out;
  }, [data, filter, filtered]);

  const detail = useMemo(() => {
    if (!data || !selectedKey) return null;
    const rec = data.scores[selectedKey];
    const [wRaw, lRaw] = selectedKey.split('-').map((n) => Number(n));
    const w = rec ? rec.w : Number.isFinite(wRaw) ? wRaw : 0;
    const l = rec ? rec.l : Number.isFinite(lRaw) ? lRaw : 0;
    const byLeague = rec ? rec.byLeague : { bukwon: 0, yeongseo: 0 };
    const count = rec ? leagueCount(rec, filter) : 0;
    const lk = filter === 'all' ? null : filter;
    return {
      key: selectedKey,
      w,
      l,
      count,
      totalCount: rec ? rec.count : 0,
      byLeague,
      first: rec ? (lk ? leagueEdgeGame(rec, lk, 'first') : rec.first) : null,
      last: rec ? (lk ? leagueEdgeGame(rec, lk, 'last') : rec.last) : null
    };
  }, [data, selectedKey, filter]);

  const selectKey = useCallback((key: string, opts?: { scrollGrid?: boolean; scrollDetail?: boolean }) => {
    setSelectedKey(key);
    if (opts?.scrollGrid) {
      window.requestAnimationFrame(() => {
        const box = gridRef.current;
        const cell = cellElsRef.current.get(key);
        if (!box || !cell) return;
        const cr = cell.getBoundingClientRect();
        const br = box.getBoundingClientRect();
        box.scrollTo({
          left: box.scrollLeft + (cr.left - br.left) - box.clientWidth / 2 + cr.width / 2,
          top: box.scrollTop + (cr.top - br.top) - box.clientHeight / 2 + cr.height / 2,
          behavior: 'smooth'
        });
      });
    }
    if (opts?.scrollDetail) {
      window.requestAnimationFrame(() => detailRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }
  }, []);

  if (status === 'error' || (status === 'ready' && !data)) {
    return (
      <section className="rounded-2xl border border-line bg-card p-6 text-center space-y-3">
        <p className="text-sm font-bold text-white">스코리가미 데이터를 불러오지 못했습니다.</p>
        <p className="text-xs text-ink-2">잠시 후 다시 시도해 주세요.</p>
        <button
          type="button"
          onClick={() => load()}
          className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg bg-card-2 border border-line text-xs font-bold text-white hover:border-amber-300/50"
        >
          <RefreshCw className="w-3.5 h-3.5" /> 다시 불러오기
        </button>
      </section>
    );
  }

  if (!data || !kpis) {
    return (
      <section className="space-y-3" aria-busy="true" aria-label="스코리가미 불러오는 중">
        <div className="h-24 rounded-2xl bg-card animate-pulse" />
        <div className="grid grid-cols-3 gap-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-20 rounded-xl bg-card animate-pulse" />
          ))}
        </div>
        <div className="h-72 rounded-2xl bg-card animate-pulse" />
      </section>
    );
  }

  const meta = data.meta;
  const maxW = meta.maxScore;
  const maxL = meta.maxLosingScore ?? maxW;
  const gridStyle = {
    gridTemplateColumns: `var(--sg-label) repeat(${maxW + 1}, var(--sg-cell))`
  } as CSSProperties;

  return (
    <section className="space-y-3" aria-label="원주 스코리가미">
      {/* 헤더 — 딥 네이비 + 샴페인 골드 */}
      <div className="relative overflow-hidden rounded-2xl border border-amber-300/25 bg-gradient-to-br from-[#0d1428] via-[#141d38] to-[#1b2036] p-4 sm:p-5">
        <div
          className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-amber-300/10 blur-2xl"
          aria-hidden="true"
        />
        <div className="relative">
          <p className="text-[10px] font-black tracking-[0.22em] text-amber-300/80">WONJU SCORIGAMI</p>
          <div className="mt-1 flex items-center gap-2">
            <h2 className="text-xl sm:text-2xl font-black text-white leading-tight inline-flex items-center gap-2">
              <MapIcon className="w-6 h-6 text-amber-300 shrink-0" aria-hidden="true" />
              원주 스코리가미
            </h2>
            <HelpTip
              text="스코리가미는 '승팀 점수 × 패팀 점수' 조합 지도예요. 9:8처럼 자주 나오는 스코어부터 49:0처럼 한 번뿐인 스코어까지, 원주 사회인야구 18시즌 정규리그의 모든 스코어를 한눈에 볼 수 있어요. 칸을 누르면 그 스코어가 처음·최근에 나온 경기를 보여드려요."
              label="스코리가미 설명"
            />
          </div>
          <p className="mt-1.5 text-[12px] font-bold text-amber-100/90">
            {meta.seasonRange} 정규리그 · {meta.totalGames.toLocaleString()}경기
            <span className="ml-1 font-medium text-ink-3">(공식 기록 없는 2010 · 몰수/기권 제외)</span>
          </p>
        </div>
      </div>

      {/* 요약 KPI 3칸 */}
      <div className="grid grid-cols-3 gap-2" aria-label="스코리가미 요약">
        <div className="rounded-xl bg-card border border-line/70 px-2.5 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[10px] sm:text-xs font-semibold text-ink-3 leading-tight">총 경기 수</p>
          <p className="mt-1 text-[17px] sm:text-2xl font-black text-white tabular-nums leading-none">
            {kpis.total.toLocaleString()}
            <span className="ml-0.5 text-[11px] sm:text-xs font-bold text-ink-3">경기</span>
          </p>
          <p className="mt-1 text-[10px] sm:text-[11px] text-ink-3 leading-tight">
            {filter === 'all'
              ? `북원 ${meta.byLeague.bukwon.toLocaleString()} · 영서 ${meta.byLeague.yeongseo.toLocaleString()}`
              : SCORIGAMI_LEAGUE_LABEL[filter]}
          </p>
        </div>
        <div className="rounded-xl bg-card border border-line/70 px-2.5 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[10px] sm:text-xs font-semibold text-ink-3 leading-tight">등장한 스코어</p>
          <p className="mt-1 text-[17px] sm:text-2xl font-black text-white tabular-nums leading-none">
            {kpis.unique.toLocaleString()}
            <span className="ml-0.5 text-[11px] sm:text-xs font-bold text-ink-3">종</span>
          </p>
          <p className="mt-1 text-[10px] sm:text-[11px] text-ink-3 leading-tight">
            최고 {maxW} : 0 · 무승부 포함
          </p>
        </div>
        <div className="rounded-xl bg-card border border-line/70 px-2.5 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[10px] sm:text-xs font-semibold text-ink-3 leading-tight">최고 득점 경기</p>
          <p className="mt-1 text-[17px] sm:text-2xl font-black text-gold-soft tabular-nums leading-none">
            {kpis.top ? `${kpis.top.w} : ${kpis.top.l}` : '—'}
          </p>
          <p className="mt-1 text-[10px] sm:text-[11px] text-ink-3 leading-tight">
            {kpis.top ? `합작 ${kpis.top.total}점` : ''}
          </p>
        </div>
      </div>

      {/* 리그 필터 — 40px 이상 터치 타깃 */}
      <div
        className="grid grid-cols-3 gap-1.5 rounded-xl bg-card p-1.5 border border-line/70"
        role="tablist"
        aria-label="리그 필터"
      >
        {FILTERS.map((f) => {
          const active = filter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(f.id)}
              className={`min-h-[44px] rounded-xl px-1 text-[13px] sm:text-sm font-bold inline-flex items-center justify-center whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
                active
                  ? 'bg-gradient-to-r from-[#F3DA96] via-[#E5B84B] to-[#C49637] text-slate-950 shadow-[0_0_14px_rgba(229,184,75,0.25)]'
                  : 'text-ink-2 hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* 하이라이트 — TOP 5 · 최다 득점 · 최대 점수차 · 최근 유일 스코어 */}
      <section className="bg-card rounded-2xl border border-line/70 p-3 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <h3 className="text-sm sm:text-base font-bold text-white inline-flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
            가장 흔한 스코어 TOP 5
          </h3>
          <span className="text-[11px] text-ink-3">누르면 격자판에서 그 칸을 골라요</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {top5.map((t, i) => {
            const active = selectedKey === t.key;
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={active}
                onClick={() => selectKey(t.key, { scrollGrid: true })}
                className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-2.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
                  active
                    ? 'border-gold bg-[rgba(229,184,75,0.16)]'
                    : 'border-line/70 bg-card-2 hover:border-gold/50'
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 items-center justify-center rounded-md text-[10px] font-black ${
                    i === 0 ? 'bg-gradient-to-br from-[#f5e7bf] to-[#e5b84b] text-slate-950' : 'bg-card text-ink-3'
                  }`}
                >
                  {i + 1}
                </span>
                <span className="text-[15px] font-black text-white tabular-nums leading-none">
                  {t.w}
                  <span className="mx-0.5 text-ink-3">:</span>
                  {t.l}
                </span>
                <span className="text-[11px] font-semibold text-ink-3 tabular-nums">{t.count}회</span>
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {cards.map((c) => {
            const active = selectedKey === c.key;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={active}
                title={c.note}
                onClick={() => selectKey(c.key, { scrollGrid: true })}
                className={`text-left rounded-xl border px-3 py-2.5 min-h-[64px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
                  active ? 'border-gold bg-[rgba(229,184,75,0.10)]' : 'border-line/70 bg-card-2 hover:border-gold/50'
                }`}
              >
                <p className="text-[11px] font-bold text-ink-3 inline-flex items-center gap-1">
                  {CARD_ICON[c.id]}
                  {c.label}
                </p>
                <p className="mt-1 flex items-baseline gap-2">
                  <span className="text-[19px] font-black text-white tabular-nums leading-none">
                    {c.w}
                    <span className="mx-0.5 text-ink-3">:</span>
                    {c.l}
                  </span>
                  <span className="text-[12px] font-bold text-gold-soft">{c.caption}</span>
                </p>
                <p className="mt-1 text-[11px] text-ink-3 truncate">{c.note}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 히트맵 격자판 + 상세 카드 */}
      <section className="bg-card rounded-2xl border border-line/70 p-3 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="text-sm sm:text-base font-bold text-white inline-flex items-center gap-1.5">
            <LayoutGrid className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
            스코어 지도
          </h3>
          <p className="text-[11px] text-ink-3">가로 = 승팀 점수 → · 세로 = 패팀 점수 ↓ · 칸을 누르면 아래에 최초·최근 경기가 나와요</p>
        </div>

        {/* 색상 범례 */}
        <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-[11px] text-ink-2" aria-label="색상 범례">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3.5 w-3.5 rounded-[3px] bg-[#151f33] border border-white/10" aria-hidden="true" />
            미출현
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-3.5 w-3.5 rounded-[3px] bg-[rgba(229,184,75,0.16)] shadow-[inset_0_0_0_1px_#e5b84b]"
              aria-hidden="true"
            />
            1회
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3.5 w-3.5 rounded-[3px] bg-[rgba(79,148,120,0.46)]" aria-hidden="true" />
            2~9회
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3.5 w-3.5 rounded-[3px] bg-[#3b7560]" aria-hidden="true" />
            10~49회
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-3.5 w-3.5 rounded-[3px]"
              style={{ background: 'linear-gradient(135deg,#f5e7bf 0%,#e5b84b 48%,#8cc3ca 100%)' }}
              aria-hidden="true"
            />
            50회+
          </span>
        </div>

        <div
          ref={gridRef}
          className="scorigami-grid grid gap-px overflow-auto overscroll-contain rounded-lg border border-line/70 bg-[#0b1120] p-1 max-h-[440px] sm:max-h-[660px]"
          style={gridStyle}
          role="group"
          aria-label={`스코어 히트맵 격자판 — 가로 승팀 점수 0~${maxW}, 세로 패팀 점수 0~${maxL}`}
        >
          {/* 열 헤더 (모서리 칸은 축 안내 문구로 대신한다) */}
          <span
            className="sticky top-0 left-0 z-30 flex h-[var(--sg-cell)] w-[var(--sg-label)] items-center justify-center rounded-[4px] bg-[#101a2e] text-[11px] font-bold leading-none text-ink-3"
            title="가로 = 승팀 점수 → · 세로 = 패팀 점수 ↓"
            aria-hidden="true"
          >
            ↘
          </span>
          {Array.from({ length: maxW + 1 }, (_, w) => (
            <span
              key={`h-${w}`}
              className="sticky top-0 z-20 flex h-[var(--sg-cell)] w-[var(--sg-cell)] items-center justify-center rounded-[4px] bg-[#101a2e] text-[10px] font-bold tabular-nums text-ink-2"
            >
              {w}
            </span>
          ))}
          {/* 본문 — 승팀 점수 >= 패팀 점수 삼각형만 */}
          {Array.from({ length: maxL + 1 }, (_, l) => (
            <Fragment key={`row-${l}`}>
              <span className="sticky left-0 z-10 flex h-[var(--sg-cell)] w-[var(--sg-label)] items-center justify-center rounded-[4px] bg-[#101a2e] text-[10px] font-bold tabular-nums text-ink-2">
                {l}
              </span>
              {Array.from({ length: maxW + 1 }, (_, w) => {
                if (w < l) {
                  return <span key={`x-${w}-${l}`} aria-hidden="true" className="h-[var(--sg-cell)] w-[var(--sg-cell)]" />;
                }
                const key = scoreKey(w, l);
                const rec = data.scores[key];
                const count = rec ? leagueCount(rec, filter) : 0;
                const isSelected = selectedKey === key;
                const vis = cellVisual(count, isSelected);
                return (
                  <button
                    key={key}
                    ref={(el) => {
                      if (el) cellElsRef.current.set(key, el);
                      else cellElsRef.current.delete(key);
                    }}
                    type="button"
                    aria-label={`승 ${w} 대 패 ${l}, ${count > 0 ? `${count}회 등장` : '기록 없음'}`}
                    aria-pressed={isSelected}
                    title={`${w} : ${l} · ${count > 0 ? `${count}회 등장` : '아직 나오지 않은 스코어'}`}
                    onClick={() => selectKey(key, { scrollDetail: true })}
                    className={`flex h-[var(--sg-cell)] w-[var(--sg-cell)] items-center justify-center rounded-[4px] text-[9px] font-black leading-none tabular-nums transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
                      vis.className
                    } ${isSelected ? 'relative z-[5]' : ''}`}
                    style={vis.style}
                  >
                    {count > 0 ? count : ''}
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>
        <p className="text-[11px] text-ink-3">
          격자판은 안에서만 가로·세로로 스크롤돼요. 숫자는 그 스코어가 나온 경기 수입니다.
        </p>

        {/* 선택한 칸 상세 카드 */}
        <div ref={detailRef} className="rounded-xl border border-line/70 bg-card-2 p-3 sm:p-4" aria-live="polite">
          {detail ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-ink-3 inline-flex items-center gap-1">
                  <MousePointerClick className="w-3.5 h-3.5" aria-hidden="true" />
                  선택한 칸
                </p>
                <p className="text-[11px] text-ink-3">
                  {filter === 'all' ? '전체 리그 (북원 + 영서)' : SCORIGAMI_LEAGUE_LABEL[filter]}
                </p>
              </div>
              <div className="mt-1 flex flex-wrap items-end gap-x-3 gap-y-1">
                <p className="flex items-baseline gap-1.5">
                  <span className="self-center text-[11px] font-bold text-ink-3">승</span>
                  <span className="text-[32px] sm:text-4xl font-black tabular-nums leading-none text-gold-soft">
                    {detail.w}
                  </span>
                  <span className="text-2xl font-black text-ink-3">:</span>
                  <span className="text-[32px] sm:text-4xl font-black tabular-nums leading-none text-white">
                    {detail.l}
                  </span>
                  <span className="self-center text-[11px] font-bold text-ink-3">패</span>
                </p>
                <p className="text-sm font-bold text-white">
                  {detail.count > 0
                    ? `총 ${detail.count.toLocaleString()}회 등장`
                    : filter === 'all'
                      ? '아직 나오지 않은 스코어'
                      : '이 리그에서는 아직 안 나온 스코어'}
                </p>
                {detail.w === detail.l && (
                  <span className="rounded-md border border-line bg-card px-1.5 py-0.5 text-[10px] font-bold text-ink-2">
                    무승부
                  </span>
                )}
              </div>
              {filter !== 'all' && (
                <p className="mt-1 text-[11px] text-ink-3 tabular-nums">
                  전체 {detail.totalCount.toLocaleString()}회 = 북원 {detail.byLeague.bukwon.toLocaleString()}회 · 영서{' '}
                  {detail.byLeague.yeongseo.toLocaleString()}회
                </p>
              )}
              {detail.count > 0 && detail.first && detail.last ? (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <RecordCard label="최초 기록" game={detail.first} icon={<Flag className="w-3.5 h-3.5" aria-hidden="true" />} />
                  <RecordCard label="최근 기록" game={detail.last} icon={<History className="w-3.5 h-3.5" aria-hidden="true" />} />
                </div>
              ) : (
                <div className="mt-2 rounded-lg border border-line/70 bg-card px-3 py-2.5 text-[12px] text-ink-2">
                  {filter === 'all'
                    ? `${meta.seasonRange} 정규리그에서 ${detail.w} : ${detail.l} 스코어는 아직 나온 적이 없어요.`
                    : `${SCORIGAMI_LEAGUE_LABEL[filter]}에서는 ${detail.w} : ${detail.l} 스코어가 아직 나오지 않았어요.`}
                  {filter !== 'all' && detail.totalCount > 0 && (
                    <span className="mt-1 block text-[11px] text-ink-3">
                      '전체'로 보면 전체 {detail.totalCount.toLocaleString()}회 중 처음 기록을 볼 수 있어요.
                    </span>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="text-xs text-ink-3">격자판에서 스코어 칸을 눌러 주세요.</p>
          )}
        </div>
      </section>

      <MethodologyDetails summary="스코리가미 기준 · 제외 데이터">
        <p>
          · {meta.seasonRange} 정규리그(북원 2부 · 영서 3부) {meta.totalGames.toLocaleString()}경기를 승팀 점수 ≥ 패팀
          점수로 정렬한 (승, 패) 조합으로 셉니다. 무승부는 승 = 패로 셉니다.
        </p>
        <p>
          · 제외: 2010 시즌(공식 기록 없음, {meta.skipped?.excludedSeason ?? 0}경기) · 몰수/기권
          (is_forfeit_candidate, {meta.skipped?.forfeit ?? 0}경기) · 2011 토요리그 등 북원/영서 외 리그(
          {meta.skipped?.otherLeague ?? 0}경기)
        </p>
        <p>· 최초/최근 기록은 경기 날짜 순이며, 같은 날 경기는 게임원 경기 번호 순입니다.</p>
        <p>· 최근 갱신: {meta.updatedAt}</p>
      </MethodologyDetails>
    </section>
  );
}
