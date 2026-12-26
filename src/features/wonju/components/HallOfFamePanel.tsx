import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Crown, Landmark, Medal, RefreshCw, Shield, Swords, Trophy } from 'lucide-react';
import {
  formatRate3,
  loadHallOfFame,
  type HallOfFameData,
  type HofBatterLegend,
  type HofClub,
  type HofPitcherLegend
} from '../hallOfFame';
import { HelpTip, MethodologyDetails, rowActivateProps } from './Shared';
import { formatBasisDate, HALL_OF_FAME_SCOPE } from '../basis';

type Props = {
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  /** 데이터 기준일(meta.json lastUpdated) */
  basisDate?: string | null;
};

type MainTab = 'legends' | 'clubs';
type LegendKind = 'batters' | 'pitchers';
type ClubGroup = 'bukwon' | 'yeongseo' | 'legacy';

const CLUB_GROUP_TABS: { id: ClubGroup; label: string }[] = [
  { id: 'bukwon', label: '북원' },
  { id: 'yeongseo', label: '영서' },
  { id: 'legacy', label: '명문' }
];

function formatSigned(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const fixed = value.toFixed(digits);
  return value > 0 ? `+${fixed}` : fixed;
}

export function HallOfFamePanel({ onOpenPlayer, basisDate }: Props) {
  const [data, setData] = useState<HallOfFameData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [tab, setTab] = useState<MainTab>('legends');
  const [legendKind, setLegendKind] = useState<LegendKind>('batters');
  const [clubGroup, setClubGroup] = useState<ClubGroup>('bukwon');

  const load = useCallback(() => {
    let alive = true;
    setStatus('loading');
    loadHallOfFame()
      .then((d) => {
        if (!alive) return;
        setData(d);
        setStatus('ready');
      })
      .catch(() => {
        if (alive) setStatus('error');
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => load(), [load]);

  const clubsByGroup = useMemo(() => {
    const clubs = data?.clubs ?? [];
    return {
      bukwon: clubs.filter((c) => c.active2026 && c.league === '북원'),
      yeongseo: clubs.filter((c) => c.active2026 && c.league === '영서'),
      legacy: clubs.filter((c) => c.group === 'legacy')
    } satisfies Record<ClubGroup, HofClub[]>;
  }, [data]);

  if (status === 'error' || !data) {
    if (status === 'error') {
      return (
        <section className="rounded-2xl border border-line bg-card p-6 text-center space-y-3">
          <p className="text-sm font-bold text-white">명예의 전당 데이터를 불러오지 못했습니다.</p>
          <p className="text-xs text-ink-2">잠시 후 다시 시도해 주세요.</p>
          <button
            type="button"
            onClick={() => load()}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-card-2 border border-line text-xs font-bold text-white hover:border-amber-300/50"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 다시 불러오기
          </button>
        </section>
      );
    }
    return (
      <section className="space-y-3" aria-busy="true">
        <div className="h-32 rounded-2xl bg-card animate-pulse" />
        <div className="space-y-2.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl bg-card animate-pulse" />
          ))}
        </div>
      </section>
    );
  }

  const meta = data.meta;
  const basisDateText = formatBasisDate(basisDate);
  const clubList = clubsByGroup[clubGroup];
  const legends = legendKind === 'batters' ? data.legends.batters : data.legends.pitchers;

  return (
    <section className="space-y-3" aria-label="원주 야구 명예의 전당">
      {/* 딥 네이비 + 샴페인 골드 헤더 */}
      <div className="relative overflow-hidden rounded-2xl border border-amber-300/25 bg-gradient-to-br from-[#0d1428] via-[#141d38] to-[#1b2036] p-4 sm:p-5">
        <div
          className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-amber-300/10 blur-2xl"
          aria-hidden="true"
        />
        <div className="relative">
          <p className="text-[10px] font-black tracking-[0.22em] text-amber-300/80">WONJU BASEBALL HALL OF FAME</p>
          <h2 className="mt-1 text-xl sm:text-2xl font-black text-white leading-tight inline-flex items-center gap-2">
            <Landmark className="w-6 h-6 text-amber-300 shrink-0" />
            원주 야구 명예의 전당
          </h2>
          <p className="mt-1.5 text-[12px] font-bold text-amber-100/90" data-testid="hof-scope-note">
            명예의 전당만 정규리그 {meta.seasonRange[0]}~{meta.seasonRange[1]} + 포스트시즌{' '}
            {meta.playoffSeasons[meta.playoffSeasons.length - 1]}~{meta.playoffSeasons[0]} 합산
            <span className="ml-1 font-medium text-ink-3">(2010 · 몰수 제외 · 일반 기록은 포스트시즌 별도)</span>
          </p>
          <p className="mt-0.5 text-[11px] text-ink-3">
            골든글러브 2008~2026 · 자격 통산 {meta.qualification.batterMinPa}타석 / {meta.qualification.pitcherMinOuts}아웃({meta.qualification.pitcherMinIp}이닝)
            {basisDateText ? ` · 기준일 ${basisDateText}` : ''}
          </p>

          {/* 서브 탭: 통산 레전드 / 구단별 프랜차이즈 스타 */}
          <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl bg-black/30 p-1" role="tablist" aria-label="명예의 전당 구분">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'legends'}
              onClick={() => setTab('legends')}
              className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                tab === 'legends'
                  ? 'bg-gradient-to-r from-amber-300 to-amber-200 text-[#1a1408] shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Crown className="w-3.5 h-3.5" /> 통산 레전드
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'clubs'}
              onClick={() => setTab('clubs')}
              className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                tab === 'clubs'
                  ? 'bg-gradient-to-r from-amber-300 to-amber-200 text-[#1a1408] shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Shield className="w-3.5 h-3.5" /> 구단별 프랜차이즈 스타
            </button>
          </div>
        </div>
      </div>

      {tab === 'legends' ? (
        <>
          {/* 타자 / 투수 전환 */}
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex h-9 items-center bg-card border border-line/70 p-1 rounded-lg" role="tablist" aria-label="타자/투수">
              {(
                [
                  { id: 'batters', label: '타자 TOP 10' },
                  { id: 'pitchers', label: '투수 TOP 10' }
                ] as { id: LegendKind; label: string }[]
              ).map((k) => (
                <button
                  key={k.id}
                  type="button"
                  role="tab"
                  aria-selected={legendKind === k.id}
                  onClick={() => setLegendKind(k.id)}
                  className={`h-7 px-2.5 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                    legendKind === k.id ? 'bg-amber-300 text-[#1a1408]' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {k.label}
                </button>
              ))}
            </div>
            <span className="text-[10px] text-ink-3 tabular-nums">
              자격 풀 {data.legends.pools[legendKind].count.toLocaleString()}명
            </span>
          </div>

          {/* 초보자용 용어 한줄 안내 */}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-ink-2 px-1 leading-snug">
            <span className="inline-flex items-center gap-1">
              <b className="text-amber-200">명예 지수</b>
              <HelpTip
                text="명예의 전당 순위를 가르는 0~100점입니다. 통산 누적 가치 · 통산 효율 · 수상(골든글러브·타이틀)을 합쳐 계산하며 높을수록 위대한 선수입니다."
                label="명예 지수 설명"
                align="left"
              />
              <span className="text-ink-3">= 누적 가치·효율·수상 0~100점</span>
            </span>
            {legendKind === 'batters' ? (
              <span className="inline-flex items-center gap-1">
                <b className="text-amber-200">EB-wOBA</b>
                <HelpTip
                  text="출루·장타·선구안을 한 점수로 합친 공격 종합 지표입니다. 연도·리그 평균을 맞추고 표본이 적으면 평균 쪽으로 보정합니다. 높을수록 강한 타자입니다."
                  label="EB-wOBA 설명"
                  align="left"
                />
                <span className="text-ink-3">= 공격 종합 점수(출루·장타·선구안)</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1">
                <b className="text-amber-200">FIP7</b>
                <HelpTip
                  text="7이닝 기준 수비 무관 평균자책점입니다. 홈런·볼넷·사구·탈삼진만으로 계산해 수비·실책 운을 뺀 투수 실력을 보여줍니다. 낮을수록 좋습니다."
                  label="FIP7 설명"
                  align="left"
                />
                <span className="text-ink-3">= 7이닝 기준 수비 무관 자책(낮을수록 좋음)</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <b className="text-amber-200">누적 가치</b>
              <HelpTip
                text="통산 성적을 점수로 환산한 값입니다. 타자는 평균 대비 출루·장타 생산을 타석 수만큼, 투수는 평균 대비 아낀 실점을 합산했습니다. +가 클수록 팀에 기여가 큽니다."
                label="누적 가치 설명"
                align="left"
              />
            </span>
          </p>

          <ol className="space-y-2.5">
            {legendKind === 'batters'
              ? data.legends.batters.map((b) => (
                  <BatterLegendCard key={b.playerId} b={b} onOpenPlayer={onOpenPlayer} />
                ))
              : data.legends.pitchers.map((p) => (
                  <PitcherLegendCard key={p.playerId} p={p} onOpenPlayer={onOpenPlayer} />
                ))}
          </ol>
        </>
      ) : (
        <>
          {/* 구단 그룹 전환 */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="inline-flex h-9 items-center bg-card border border-line/70 p-1 rounded-lg" role="tablist" aria-label="구단 그룹">
              {CLUB_GROUP_TABS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={clubGroup === g.id}
                  onClick={() => setClubGroup(g.id)}
                  className={`h-7 px-2.5 rounded-md text-xs font-bold whitespace-nowrap transition-colors inline-flex items-center gap-1 ${
                    clubGroup === g.id ? 'bg-amber-300 text-[#1a1408]' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  {g.label}
                  <span className={`text-[10px] font-medium tabular-nums ${clubGroup === g.id ? 'text-[#1a1408]/70' : 'text-ink-3'}`}>
                    {clubsByGroup[g.id].length}
                  </span>
                </button>
              ))}
            </div>
            <span className="text-[10px] text-ink-3">
              {clubGroup === 'legacy' ? '역대 우승 명문 구단' : `2026 ${clubGroup === 'bukwon' ? '북원' : '영서'}리그 참가 구단`}
            </span>
          </div>

          {clubGroup === 'legacy' && (
            <p className="text-[11px] text-ink-2 leading-relaxed px-1">
              지금은 리그에 없지만 우승 트로피를 남긴 역대 명문 구단입니다. 구단명은 마지막으로 쓰인 이름(계보 병합) 기준입니다.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {clubList.map((club) => (
              <ClubLegendCard key={club.clubId} club={club} onOpenPlayer={onOpenPlayer} />
            ))}
          </div>
        </>
      )}

      <MethodologyDetails summary="명예의 전당 산정 기준 · 방법론">
        <p>
          <strong className="text-slate-200">기간</strong> — {HALL_OF_FAME_SCOPE}. 공식 시즌표가 0행인 2010
          시즌과 몰수·기권 경기는 제외했습니다. 골든글러브는 2008~2026(2010 없음), 포스트시즌은 2011~2026 기록을 모두 합산해
          명예 지수·누적 가치에 반영했습니다(일반 프로필·랭킹의 '원주 리그 통산'은 정규리그 기준이며 포스트시즌은 별도).
        </p>
        <p>
          <strong className="text-slate-200">자격</strong> — 타자 통산 {meta.qualification.batterMinPa}타석 이상(
          {data.legends.pools.batters.count.toLocaleString()}명), 투수 통산 {meta.qualification.pitcherMinOuts}아웃 ={' '}
          {meta.qualification.pitcherMinIp}이닝 이상({data.legends.pools.pitchers.count.toLocaleString()}명). 사이트 통산 티어 기준과
          같은 문턱입니다.
        </p>
        <p>
          <strong className="text-slate-200">명예 지수(0~100)</strong> = {Math.round((meta.score.weights.value ?? 0) * 100)}% 누적 가치 +{' '}
          {Math.round((meta.score.weights.rate ?? 0) * 100)}% 통산 효율 + {Math.round((meta.score.weights.awards ?? 0) * 100)}% 수상.
          각 항목을 자격 풀 안에서 z-score(이상치는 winsorize)로 바꿔 합산한 뒤 로지스틱 0~100으로 환산했습니다.
        </p>
        <p>
          <strong className="text-slate-200">누적 가치(추정)</strong> — 타자는 연도·리그 평균 wOBA를 원주 전체 평균(
          {meta.constants.wobaRef})으로 보정한 뒤 (보정 wOBA − 평균) × 타석 × {meta.constants.runsPerWoba} (RAA), 투수는 (해당
          시즌·리그 규정 투수 평균 ERA7 − FIP7) × 아웃/21 (절약 실점)을 정규시즌 + 포스트시즌으로 합산했습니다.
        </p>
        <p>
          <strong className="text-slate-200">EB-wOBA · FIP7</strong> — 타자 EB-wOBA는 통산 보정 wOBA를 통산 평균(
          {meta.constants.ebWobaCareerMean})으로 타석/(타석+{meta.constants.ebWobaCareerShrinkK}) 수축한 값(도감 EB-wOBA와 동일 공식),
          FIP7 = (13·HR + 3·(BB−IBB+HBP) − 2·SO)/IP × (7/9) + cFIP7(시즌·리그 규정 투수 풀 실측)입니다.
        </p>
        <p>
          <strong className="text-slate-200">수상</strong> — 골든글러브 1회 × {meta.score.ggWeight} + 타이틀 1회 × {meta.score.titleWeight}.
          타이틀은 연도×리그(북원·영서 계열, 2011 토요리그 제외) 규정 충족 1위이며 동률은 모두 인정했습니다. 타자 타율·안타·홈런·타점·득점·도루·출루율·OPS,
          투수 평균자책·WHIP·승률·다승·이닝·탈삼진·세이브·홀드 8개 부문입니다.
        </p>
        <p>
          <strong className="text-slate-200">포스트시즌(2011~2026)</strong> — 통산 기록과 분리해 카드에 표시하고 누적 가치에만 합산했습니다.
        </p>
        <p>
          <strong className="text-slate-200">구단별 프랜차이즈 스타</strong> — team_lineage.json 의 club_id 계보(개명 병합) 기준으로
          구단에 남긴 누적 가치(정규+포스트시즌)가 가장 큰 타자 1명·투수 1명입니다. 활성 구단은 2026 참가 32개 구단, 명문 구단은
          역대 우승 경력이 있는 비활성 구단입니다. 구단 최소 기준은 {meta.qualification.clubBatterMinPa}타석 /{' '}
          {meta.qualification.clubPitcherMinOuts}아웃(미달 시 구단 내 최다값).
        </p>
        <p className="text-ink-3">
          한계: 수비 위치별 세부 지표·주루 가치·부상 결장은 반영하지 않았고, 2011 토요리그와 2015 영서 클래식/챌린저부는 계열(북원·영서)로
          묶어 집계했습니다.
        </p>
      </MethodologyDetails>
    </section>
  );
}

// ── 통산 레전드 카드 (타자) ──────────────────────────────────────────────────
function BatterLegendCard({
  b,
  onOpenPlayer
}: {
  b: HofBatterLegend;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}) {
  const isTop3 = b.rank <= 3;
  const open = () => onOpenPlayer(b.playerId, 'BATTER');
  return (
    <li
      className={`rounded-xl border p-3 sm:p-3.5 transition-colors ${
        isTop3
          ? 'border-amber-300/40 bg-gradient-to-br from-[#17203c] via-[#141b31] to-[#12172a] hover:border-amber-300/70'
          : 'border-line bg-card hover:border-amber-300/40'
      }`}
    >
      {/* 프로필 이동 영역과 '수상 내역' <details> 를 형제로 분리 — 중첩 인터랙티브 요소 제거 */}
      <div
        {...rowActivateProps(open, `${b.name} 선수 도감 보기`)}
        data-testid="hof-legend-open"
        className="cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70"
      >
      <div className="flex items-center gap-2.5">
        <span
          className={`inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-lg text-sm font-black tabular-nums ${
            isTop3
              ? 'bg-gradient-to-br from-amber-200 to-amber-400 text-[#1a1408] shadow-sm'
              : 'bg-card-2 border border-line/70 text-ink-2'
          }`}
        >
          {b.rank}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[15px] font-black text-white truncate">{b.name}</span>
            {b.ggCount > 0 && (
              <span className="shrink-0 inline-flex items-center gap-0.5 rounded-md border border-amber-300/35 bg-amber-300/10 px-1.5 py-0.5 text-[10px] font-black text-amber-200 leading-none">
                <Trophy className="w-3 h-3" /> GG {b.ggCount}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-ink-2 truncate">
            {b.team} · {b.firstSeason}~{b.lastSeason} ({b.seasonsCount}시즌)
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[11px] font-bold text-amber-300/80 leading-none">명예 지수</p>
          <p className="mt-0.5 text-lg font-black text-amber-200 tabular-nums leading-none">{b.hofScore.toFixed(1)}</p>
        </div>
      </div>

      <div className="mt-2.5 grid grid-cols-4 gap-1.5 text-center">
        <StatCell label="EB-wOBA" value={b.ebWoba == null ? '—' : b.ebWoba.toFixed(3)} accent />
        <StatCell label="누적 가치" value={formatSigned(b.value)} accent />
        <StatCell label="타율" value={formatRate3(b.avg)} />
        <StatCell label="OPS" value={b.ops == null ? '—' : b.ops.toFixed(3)} />
      </div>

      <p className="mt-1.5 text-[10px] text-ink-2 tabular-nums">
        {b.pa}타석 · {b.h}안타 · {b.hr}홈런 · {b.rbi}타점 · {b.r}득점 · {b.sb}도루
      </p>
      <p className="mt-0.5 text-[10px] text-ink-3 tabular-nums">
        가을야구(2011~2026): {b.po.g}경기 {b.po.pa}타석 · 타율 {formatRate3(b.po.avg)} · OPS{' '}
        {b.po.ops == null ? '—' : b.po.ops.toFixed(3)} · {b.po.hr}홈런 {b.po.rbi}타점
      </p>
      </div>

      {(b.gg.length > 0 || b.titles.length > 0) && (
        <details data-testid="hof-awards-details" className="mt-1.5 text-[10px] text-ink-2">
          <summary className="cursor-pointer select-none list-none inline-flex items-center gap-1 font-bold text-amber-200/80 hover:text-amber-200">
            <Medal className="w-3 h-3" /> 수상 내역 — 골든글러브 {b.ggCount}회 · 타이틀 {b.titleCount}회
          </summary>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {b.gg.map((g) => (
              <span
                key={g}
                className="rounded-md border border-amber-300/35 bg-amber-300/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-100"
              >
                🏆 {g}
              </span>
            ))}
            {b.titles.map((t) => (
              <span key={t} className="rounded-md border border-line bg-card-2 px-1.5 py-0.5 text-[10px] text-slate-200">
                🎖 {t}
              </span>
            ))}
          </div>
        </details>
      )}
    </li>
  );
}

// ── 통산 레전드 카드 (투수) ──────────────────────────────────────────────────
function PitcherLegendCard({
  p,
  onOpenPlayer
}: {
  p: HofPitcherLegend;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}) {
  const isTop3 = p.rank <= 3;
  const open = () => onOpenPlayer(p.playerId, 'PITCHER');
  return (
    <li
      className={`rounded-xl border p-3 sm:p-3.5 transition-colors ${
        isTop3
          ? 'border-amber-300/40 bg-gradient-to-br from-[#17203c] via-[#141b31] to-[#12172a] hover:border-amber-300/70'
          : 'border-line bg-card hover:border-amber-300/40'
      }`}
    >
      {/* 프로필 이동 영역과 '수상 내역' <details> 를 형제로 분리 — 중첩 인터랙티브 요소 제거 */}
      <div
        {...rowActivateProps(open, `${p.name} 선수 도감 보기`)}
        data-testid="hof-legend-open"
        className="cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70"
      >
      <div className="flex items-center gap-2.5">
        <span
          className={`inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-lg text-sm font-black tabular-nums ${
            isTop3
              ? 'bg-gradient-to-br from-amber-200 to-amber-400 text-[#1a1408] shadow-sm'
              : 'bg-card-2 border border-line/70 text-ink-2'
          }`}
        >
          {p.rank}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[15px] font-black text-white truncate">{p.name}</span>
            {p.ggCount > 0 && (
              <span className="shrink-0 inline-flex items-center gap-0.5 rounded-md border border-amber-300/35 bg-amber-300/10 px-1.5 py-0.5 text-[10px] font-black text-amber-200 leading-none">
                <Trophy className="w-3 h-3" /> GG {p.ggCount}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-ink-2 truncate">
            {p.team} · {p.firstSeason}~{p.lastSeason} ({p.seasonsCount}시즌)
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[11px] font-bold text-amber-300/80 leading-none">명예 지수</p>
          <p className="mt-0.5 text-lg font-black text-amber-200 tabular-nums leading-none">{p.hofScore.toFixed(1)}</p>
        </div>
      </div>

      <div className="mt-2.5 grid grid-cols-4 gap-1.5 text-center">
        <StatCell label="FIP7" value={p.fip7 == null ? '—' : p.fip7.toFixed(2)} accent />
        <StatCell label="ERA7" value={p.era7 == null ? '—' : p.era7.toFixed(2)} />
        <StatCell label="이닝" value={p.ip} />
        <StatCell label="누적 가치" value={formatSigned(p.value)} accent />
      </div>

      <p className="mt-1.5 text-[10px] text-ink-2 tabular-nums">
        {p.w}승 {p.l}패 {p.sv}세이브 · {p.so}탈삼진 · WHIP {p.whip == null ? '—' : p.whip.toFixed(2)} · {p.g}경기
      </p>
      <p className="mt-0.5 text-[10px] text-ink-3 tabular-nums">
        가을야구(2011~2026): {p.po.g}경기 {p.po.ip}이닝 · ERA {p.po.era7 == null ? '—' : p.po.era7.toFixed(2)} · {p.po.so}K ·{' '}
        {p.po.w}승 {p.po.l}패 {p.po.sv}세이브
      </p>
      </div>

      {(p.gg.length > 0 || p.titles.length > 0) && (
        <details data-testid="hof-awards-details" className="mt-1.5 text-[10px] text-ink-2">
          <summary className="cursor-pointer select-none list-none inline-flex items-center gap-1 font-bold text-amber-200/80 hover:text-amber-200">
            <Medal className="w-3 h-3" /> 수상 내역 — 골든글러브 {p.ggCount}회 · 타이틀 {p.titleCount}회
          </summary>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {p.gg.map((g) => (
              <span
                key={g}
                className="rounded-md border border-amber-300/35 bg-amber-300/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-100"
              >
                🏆 {g}
              </span>
            ))}
            {p.titles.map((t) => (
              <span key={t} className="rounded-md border border-line bg-card-2 px-1.5 py-0.5 text-[10px] text-slate-200">
                🎖 {t}
              </span>
            ))}
          </div>
        </details>
      )}
    </li>
  );
}

// ── 구단별 프랜차이즈 스타 카드 ──────────────────────────────────────────────
function ClubLegendCard({
  club,
  onOpenPlayer
}: {
  club: HofClub;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}) {
  const bt = club.batter;
  const pt = club.pitcher;
  const samePlayer = Boolean(bt && pt && bt.playerId === pt.playerId);
  return (
    <article className="rounded-xl border border-line bg-gradient-to-b from-[#141c33] to-card p-3 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <h4 className="text-[13px] font-black text-white truncate">{club.name}</h4>
            {club.group === 'legacy' && (
              <span className="shrink-0 rounded px-1 py-0.5 text-[11px] font-bold bg-amber-300/15 border border-amber-300/30 text-amber-200 leading-none">
                명문
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[10px] text-ink-3 truncate">
            {club.league ? `${club.league}리그` : '리그 미상'} · {club.firstSeason}~{club.lastSeason}
            {club.renamed ? ' · 계보 병합' : ''}
          </p>
        </div>
        {club.champCount > 0 && (
          <span className="shrink-0 inline-flex items-center gap-1 rounded-md border border-amber-300/40 bg-amber-300/10 px-1.5 py-0.5 text-[10px] font-black text-amber-200 whitespace-nowrap leading-none">
            <Trophy className="w-3 h-3" /> 우승 {club.champCount}회
          </span>
        )}
      </div>

      {club.renamed && club.names.length > 1 && (
        <p className="-mt-1 text-[10px] text-ink-3 truncate" title={club.names.join(' → ')}>
          {club.names.join(' → ')}
        </p>
      )}

      {samePlayer && bt && (
        <p className="-mt-1 rounded-md border border-amber-300/25 bg-amber-300/10 px-2 py-1 text-[10px] font-bold text-amber-100/90">
          ↳ 투타 겸업 — {bt.name} 선수가 구단 타자·투수 기여도 모두 1위
        </p>
      )}

      <div className="grid grid-cols-2 gap-1.5">
        {bt ? (
          <button
            type="button"
            onClick={() => onOpenPlayer(bt.playerId, 'BATTER')}
            aria-label={`${club.name} 프랜차이즈 타자 ${bt.name} 선수 도감 보기`}
            className="rounded-lg border border-line/70 bg-card-2/60 p-2 text-left hover:border-amber-300/50 transition-colors min-w-0"
          >
            <p className="text-[10px] font-bold text-amber-300/85 inline-flex items-center gap-1">
              <Swords className="w-3 h-3" /> 프랜차이즈 타자
            </p>
            <p className="mt-0.5 inline-flex items-center gap-0.5 text-[13px] font-black text-white hover:text-amber-200 max-w-full">
              <span className="truncate">{bt.name}</span>
              <ChevronRight className="w-3 h-3 text-ink-3 shrink-0" />
            </p>
            <p
              className="mt-0.5 text-[10px] text-ink-2 tabular-nums leading-snug break-keep"
              title={`OPS ${bt.ops == null ? '—' : bt.ops.toFixed(3)} · ${bt.hr}홈런 ${bt.rbi}타점`}
            >
              OPS {bt.ops == null ? '—' : bt.ops.toFixed(3)} · {bt.hr}홈런 {bt.rbi}타점
            </p>
            <p
              className="text-[10px] text-ink-3 tabular-nums leading-snug break-keep"
              title={`${bt.seasons} · ${bt.pa}타석 · 가치 ${formatSigned(bt.value)}`}
            >
              {bt.seasons} · 가치 {formatSigned(bt.value)}
            </p>
          </button>
        ) : (
          <div className="rounded-lg border border-line/70 bg-card-2/40 p-2 text-[10px] text-ink-3">타자 기록 없음</div>
        )}

        {pt ? (
          <button
            type="button"
            onClick={() => onOpenPlayer(pt.playerId, 'PITCHER')}
            aria-label={`${club.name} 프랜차이즈 투수 ${pt.name} 선수 도감 보기`}
            className="rounded-lg border border-line/70 bg-card-2/60 p-2 text-left hover:border-amber-300/50 transition-colors min-w-0"
          >
            <p className="text-[10px] font-bold text-emerald-300/85 inline-flex items-center gap-1">
              <Shield className="w-3 h-3" /> 프랜차이즈 투수
            </p>
            <p className="mt-0.5 inline-flex items-center gap-0.5 text-[13px] font-black text-white hover:text-amber-200 max-w-full">
              <span className="truncate">{pt.name}</span>
              <ChevronRight className="w-3 h-3 text-ink-3 shrink-0" />
            </p>
            <p
              className="mt-0.5 text-[10px] text-ink-2 tabular-nums leading-snug break-keep"
              title={`ERA ${pt.era7 == null ? '—' : pt.era7.toFixed(2)} · ${pt.so}K · ${pt.w}승`}
            >
              ERA {pt.era7 == null ? '—' : pt.era7.toFixed(2)} · {pt.so}K · {pt.w}승
            </p>
            <p
              className="text-[10px] text-ink-3 tabular-nums leading-snug break-keep"
              title={`${pt.seasons} · ${pt.ip}이닝 · 가치 ${formatSigned(pt.value)}`}
            >
              {pt.seasons} · 가치 {formatSigned(pt.value)}
            </p>
          </button>
        ) : (
          <div className="rounded-lg border border-line/70 bg-card-2/40 p-2 text-[10px] text-ink-3">투수 기록 없음</div>
        )}
      </div>
    </article>
  );
}

function StatCell({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-lg bg-canvas/70 border border-line/50 px-1 py-1.5">
      <p className="text-[11px] text-ink-3 font-bold leading-none">{label}</p>
      <p className={`mt-1 text-[13px] font-black tabular-nums leading-none ${accent ? 'text-amber-200' : 'text-white'}`}>
        {value}
      </p>
    </div>
  );
}

export default HallOfFamePanel;
