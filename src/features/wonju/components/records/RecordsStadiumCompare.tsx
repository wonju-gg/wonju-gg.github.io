import { useEffect, useMemo, useState } from 'react';
import { MapPin } from 'lucide-react';
import { loadStadiums, type StadiumSummary } from '../../math/mathData';
import { AccordionSection } from '../AccordionSection';

/** 비교 대상은 현재 운영 중인 태장 2~4구장만 — 우산·민사고·옛 구장·운영하지 않는 태장 1구장 표기는 절대 섞지 않는다 */
const STADIUM_KEYS = [
  { key: '태장2구장', label: '태장 2구장' },
  { key: '태장3구장', label: '태장 3구장' },
  { key: '태장4구장', label: '태장 4구장' }
] as const;

type MetricKey = 'games' | 'runs7' | 'hr' | 'hits' | 'err' | 'cold' | 'otf';
type BadgeTone = 'gold' | 'blue' | 'rose' | 'teal';

type StadiumBadge = { text: string; tone: BadgeTone };

type StadiumCompareRow = {
  key: string;
  label: string;
  games: number;
  pf: number | null;
  isTop: boolean;
  smallSample: boolean;
  badges: StadiumBadge[];
  metrics: { key: MetricKey; label: string; sublabel?: string; display: string; leader: boolean }[];
};

const BADGE_TONE_CLS: Record<BadgeTone, string> = {
  gold: 'border-amber-400/50 bg-amber-400/15 text-amber-200',
  blue: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
  rose: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  teal: 'border-teal-500/40 bg-teal-500/10 text-teal-300'
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 3구장(운영 중) 중 최댓값을 가진 구장 키 (실측 1위만 배지·강조) */
function leaderOf(rows: { key: string; value: number | null }[]): string | null {
  let best: string | null = null;
  let bestVal = -Infinity;
  for (const r of rows) {
    if (!isNum(r.value)) continue;
    if (r.value > bestVal) {
      bestVal = r.value;
      best = r.key;
    }
  }
  return best;
}

const fmtSigned = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;

/** 역대 기록실 — 태장 2~4구장 비교 (파크 팩터) 보드 — 기본 접힘 요약 스트립 */
export function RecordsStadiumCompare() {
  const [stadiums, setStadiums] = useState<Record<string, StadiumSummary> | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [stadiumOpen, setStadiumOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    loadStadiums().then((data) => {
      if (!alive) return;
      setStadiums(data);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const rows = useMemo<StadiumCompareRow[]>(() => {
    if (!stadiums) return [];
    const base = STADIUM_KEYS.map(({ key, label }) => {
      const s = stadiums[key];
      if (!s || !isNum(s.games) || s.games <= 0) return null;
      return {
        key,
        label,
        games: s.games,
        runs7: isNum(s.avg_r_per_7) ? s.avg_r_per_7 : null,
        hr: isNum(s.hr_per_game) ? s.hr_per_game : null,
        hits: isNum(s.h_per_game) ? s.h_per_game : null,
        err: isNum(s.e_per_game) ? s.e_per_game : null,
        cold: isNum(s.cold_pct) ? s.cold_pct : null,
        otf: isNum(s.hr_otf_pct) ? s.hr_otf_pct : null
      };
    }).filter((v): v is NonNullable<typeof v> => v !== null);
    if (base.length < 2) return [];

    // 파크 팩터: 운영 중인 3구장(태장 2~4구장) 평균 7이닝 환산 득점 = 100 (이닝이 짧은 콜드 경기 왜곡을 걷어낸 비교)
    const runsVals = base.map((b) => b.runs7).filter(isNum);
    const meanRuns = runsVals.length > 0 ? runsVals.reduce((a, b) => a + b, 0) / runsVals.length : null;

    const leaders: Record<Exclude<MetricKey, 'games'>, string | null> = {
      runs7: leaderOf(base.map((b) => ({ key: b.key, value: b.runs7 }))),
      hr: leaderOf(base.map((b) => ({ key: b.key, value: b.hr }))),
      hits: leaderOf(base.map((b) => ({ key: b.key, value: b.hits }))),
      err: leaderOf(base.map((b) => ({ key: b.key, value: b.err }))),
      cold: leaderOf(base.map((b) => ({ key: b.key, value: b.cold }))),
      otf: leaderOf(base.map((b) => ({ key: b.key, value: b.otf })))
    };

    // 1줄 요약 배지 후보 (우선순위 순 · 실측 1위만, 카드당 최대 2개)
    const badgeDefs: { metric: Exclude<MetricKey, 'games'>; text: string; tone: BadgeTone }[] = [
      { metric: 'runs7', text: '가장 타자 친화', tone: 'gold' },
      { metric: 'hr', text: '홈런 최다', tone: 'blue' },
      { metric: 'err', text: '실책 최다', tone: 'rose' },
      { metric: 'otf', text: '장외홈런 비율 1위', tone: 'teal' },
      { metric: 'hits', text: '안타 최다', tone: 'blue' },
      { metric: 'cold', text: '콜드 최다', tone: 'blue' }
    ];

    return base.map((b) => {
      const pf = meanRuns && isNum(b.runs7) && meanRuns > 0 ? (b.runs7 / meanRuns) * 100 : null;
      const badges = badgeDefs
        .filter((def) => leaders[def.metric] === b.key)
        .slice(0, 2)
        .map((def) => ({ text: def.text, tone: def.tone }));
      return {
        key: b.key,
        label: b.label,
        games: b.games,
        pf,
        isTop: leaders.runs7 === b.key,
        // 표본이 적은 구장(400경기 미만)은 정직하게 참고 표시
        smallSample: b.games < 400,
        badges,
        metrics: [
          {
            key: 'games' as MetricKey,
            label: '경기 수',
            display: `${b.games.toLocaleString('ko-KR')}경기`,
            leader: false
          },
          {
            key: 'runs7' as MetricKey,
            label: '경기당 득점',
            sublabel: '(7이닝 기준)',
            display: isNum(b.runs7) ? b.runs7.toFixed(2) : '—',
            leader: leaders.runs7 === b.key
          },
          {
            key: 'hr' as MetricKey,
            label: '경기당 홈런',
            display: isNum(b.hr) ? b.hr.toFixed(2) : '—',
            leader: leaders.hr === b.key
          },
          {
            key: 'otf' as MetricKey,
            label: '장외홈런 비율',
            display: isNum(b.otf) ? `${b.otf.toFixed(1)}%` : '—',
            leader: leaders.otf === b.key
          },
          {
            key: 'hits' as MetricKey,
            label: '경기당 안타',
            display: isNum(b.hits) ? b.hits.toFixed(2) : '—',
            leader: leaders.hits === b.key
          },
          {
            key: 'err' as MetricKey,
            label: '경기당 실책',
            display: isNum(b.err) ? b.err.toFixed(2) : '—',
            leader: leaders.err === b.key
          },
          {
            key: 'cold' as MetricKey,
            label: '콜드 비율',
            display: isNum(b.cold) ? `${b.cold.toFixed(1)}%` : '—',
            leader: leaders.cold === b.key
          }
        ]
      };
    });
  }, [stadiums]);

  if (loaded && rows.length === 0) return null;

  // 접혀 있어도 3구장 파크 팩터가 한눈에: "PF 99·105·97 · 3구장 타자 친화"
  const topStadium = rows.find((r) => r.isTop)?.label.replace('태장 ', '') || '';
  const pfSummary = !loaded
    ? '구장별 기록을 불러오는 중...'
    : rows.length > 0
      ? `PF ${rows.map((r) => (r.pf != null ? Math.round(r.pf) : '—')).join('·')}${topStadium ? ` · ${topStadium} 타자 친화` : ''}`
      : '';

  return (
    <AccordionSection
      title="태장 2~4구장 비교 (파크 팩터)"
      icon={<MapPin className="w-4 h-4 text-amber-300" />}
      summary={pfSummary}
      open={stadiumOpen}
      onOpenChange={setStadiumOpen}
      ariaLabel="태장 2~4구장 비교 (파크 팩터)"
      testId="stadium-compare"
    >
      <p className="pb-3 text-[11px] sm:text-xs text-ink-3">파크 팩터 100 = 태장 2~4구장 평균 · 높을수록 타자에게 유리</p>

      {!loaded ? (
        <div className="h-40 rounded-xl border border-line/60 bg-canvas/60 flex items-center justify-center text-xs text-ink-3">
          구장별 기록을 불러오는 중...
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
            {rows.map((r) => {
              const pfPct = r.pf != null ? Math.min(100, Math.max(0, ((r.pf - 80) / 30) * 100)) : 0;
              const tickPct = ((100 - 80) / 30) * 100; // 기준선 100 위치
              return (
                <article
                  key={r.key}
                  className={`min-w-0 bg-canvas/60 border rounded-xl p-2.5 sm:p-3 flex flex-col gap-2 ${
                    r.isTop ? 'border-amber-400/40' : 'border-line/60'
                  }`}
                >
                  <h3 className="text-sm sm:text-[15px] font-extrabold text-white tracking-tight whitespace-nowrap">
                    {r.label}
                  </h3>

                  {/* 배지 영역 높이 고정 — 배지 0·1·2개 구장이 섞여도 파크 팩터 박스 top 이 칼같이 맞는다 */}
                  <div className="flex flex-wrap gap-1 min-h-[50px] sm:min-h-[24px] items-start content-start">
                    {r.badges.map((b) => (
                      <span
                        key={b.text}
                        className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] sm:text-[11px] font-bold leading-none whitespace-nowrap ${BADGE_TONE_CLS[b.tone]}`}
                      >
                        {b.text}
                      </span>
                    ))}
                    {r.smallSample && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-md border border-line/60 bg-card-2 text-[10px] sm:text-[11px] font-semibold leading-none text-ink-3 whitespace-nowrap">
                        표본 {r.games.toLocaleString('ko-KR')}경기 참고
                      </span>
                    )}
                  </div>

                  {/* 파크 팩터 지수 — 가로 막대 + 숫자 */}
                  <div className="rounded-lg bg-card-2/70 border border-line/50 px-2.5 py-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-ink-3 whitespace-nowrap">파크 팩터</span>
                      <span className="text-[20px] sm:text-[22px] leading-none font-black tabular-nums text-white">
                        {r.pf != null ? Math.round(r.pf) : '—'}
                      </span>
                    </div>
                    <div className="relative h-2 rounded-full bg-canvas overflow-hidden" aria-hidden="true">
                      <div
                        className="absolute inset-y-0 left-0 rounded-full"
                        style={{
                          width: `${pfPct}%`,
                          background: r.isTop
                            ? 'linear-gradient(90deg, #b8892b, #E5B84B)'
                            : 'linear-gradient(90deg, #2e4668, #7198bf)'
                        }}
                      />
                      <div className="absolute inset-y-0 w-px bg-white/40" style={{ left: `${tickPct}%` }} />
                    </div>
                    <div className="text-[11px] leading-none text-ink-3">
                      {r.pf != null ? (
                        <>
                          평균보다{' '}
                          <span className={`font-bold tabular-nums ${r.pf >= 100 ? 'text-amber-200' : 'text-ink-2'}`}>
                            {fmtSigned(r.pf - 100)}
                          </span>
                        </>
                      ) : (
                        '—'
                      )}
                    </div>
                  </div>

                  <dl className="divide-y divide-line/40 text-[12px] sm:text-[13px]">
                    {r.metrics.map((m) => (
                      <div key={m.key} className="flex items-baseline justify-between gap-1.5 py-[5px]">
                        <dt className="text-ink-3 leading-tight">
                          {m.label}
                          {m.sublabel && (
                            <span className="block text-[11px] text-ink-3/80 leading-tight">{m.sublabel}</span>
                          )}
                        </dt>
                        <dd
                          className={`shrink-0 whitespace-nowrap font-bold tabular-nums ${
                            m.leader
                              ? m.key === 'err'
                                ? 'text-rose-200'
                                : 'text-amber-200'
                              : 'text-slate-100'
                          }`}
                        >
                          {m.display}
                          {m.leader && (
                            <span
                              className={`ml-1 text-[10px] font-extrabold ${
                                m.key === 'err' ? 'text-rose-300' : 'text-amber-300'
                              }`}
                            >
                              1위
                            </span>
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </article>
              );
            })}
          </div>

          <p className="pt-3 text-[11px] text-ink-3 leading-snug">
            현재 운영 태장 2~4구장 기준 · 2010·몰수 경기 제외 · 파크 팩터는 3구장 평균 7이닝 득점 = 100
          </p>
        </>
      )}
    </AccordionSection>
  );
}
