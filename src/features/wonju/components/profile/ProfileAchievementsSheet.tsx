/**
 * 프로필 「칭호·업적」 바텀시트 — 배지 V2.1 4탭 (칭호 | 통산 | 시즌 | 한경기)
 *
 * - 공용 `Dialog`(components/Dialog.tsx) 기반: aria-modal · 포커스 트랩 · Escape 닫기 · 배경 클릭 닫기.
 * - 탭 순서 고정: ① 칭호 ② 통산 ③ 시즌 ④ 한경기 (role=tablist / role=tab / role=tabpanel, 좌우 방향키 이동)
 * - 터치 타깃: 탭 4개 · 닫기 · 등급 필터 · 연도 선택 · 연도 접기 summary 모두 최소 44px.
 * - 등급 칩: ◆ 신화(골드 채움) / ★ 전설(골드 아웃라인) / ▲ 정예(스틸 미스트) / ● 도전(웜화이트 중립)
 *   접두 기호 + 등급 라벨 병기 · 최소 12px(text-caption) · tabular-nums.
 * - 이 파일은 `ProfileAchievements` 가 `React.lazy` 로 불러온다(ProfileView 첫 진입 청크 제외).
 */
import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Award, ChevronDown, X } from 'lucide-react';
import { Dialog } from '../Dialog';
import { TierBadgeV21 } from '../badgeV21Ui';
import {
  CAREER_SECTIONS_V21,
  SECTION_LABEL_V21,
  TIER_CLASS_V21,
  TIER_ORDER_V21,
  TIER_PREFIX_V21,
  TIER_RANK_V21,
  formatBadgeValue,
  type BadgesV21Meta,
  type DecodedSeasonalRecord,
  type DecodedToken,
  type PlayerBadgesV21,
  type TierV21
} from '../../badgesV2';

export type ProfileAchievementsSheetProps = {
  open: boolean;
  onClose: () => void;
  data: PlayerBadgesV21;
  meta: BadgesV21Meta;
  playerName?: string;
};

type SheetTab = 'titles' | 'career' | 'season' | 'game';
type TierFilter = 'all' | TierV21;

/** 고정 탭 순서 — 칭호 | 통산 | 시즌 | 한경기 */
const SHEET_TABS: { id: SheetTab; label: string }[] = [
  { id: 'titles', label: '칭호' },
  { id: 'career', label: '통산' },
  { id: 'season', label: '시즌' },
  { id: 'game', label: '한경기' }
];

/** 명예의 전당 헌액 현황 — hall_of_fame.json: 타자 10 + 투수 10 = 20인(고유 17명, 투타 중복 헌액 3명) */
export const HOF_SUMMARY_LABEL = '20인(고유 17명)';

/** 칭호 탭 각주 1줄 (§3.5 확정 문구) */
export const TITLES_FOOTNOTE =
  '※ 칭호·골든글러브는 2008~2026 북원·영서 35개 리그시즌(2011 토요리그 제외, 2014 영서 클래식·챌린저 분리 / 골든글러브 34리그시즌) 자체 산정이며, 2010은 북원리그만 있어 영서 수상자가 없고, 지명타자(DH)는 후보 미달 시 공백입니다.';

export const ONE_GAME_NOTICE_DEFAULT = '한 경기 특수 배지는 2026 시즌 정규리그부터 집계됩니다.';

function isTier(v: unknown): v is TierV21 {
  return v === '신화' || v === '전설' || v === '정예' || v === '도전';
}

function sortTokensByTier(tokens: DecodedToken[]): DecodedToken[] {
  return tokens
    .map((t, i) => ({ t, i }))
    .sort((a, b) => {
      const tier = (TIER_RANK_V21[a.t.tier] ?? 9) - (TIER_RANK_V21[b.t.tier] ?? 9);
      if (tier !== 0) return tier;
      const pa = Number.isFinite(Number(a.t.token.cumPct)) ? Number(a.t.token.cumPct) : 999;
      const pb = Number.isFinite(Number(b.t.token.cumPct)) ? Number(b.t.token.cumPct) : 999;
      if (pa !== pb) return pa - pb;
      return a.i - b.i;
    })
    .map((x) => x.t);
}

function sortSeasonalByTier(records: DecodedSeasonalRecord[]): DecodedSeasonalRecord[] {
  return [...records].sort((a, b) => (TIER_RANK_V21[a.tier] ?? 9) - (TIER_RANK_V21[b.tier] ?? 9));
}

// ── 토큰 카드 (통산 · 시즌 업적 · 연속·타이틀 · 한경기 공용) ──────────────────────────

function TokenCard({ item, totalPlayers }: { item: DecodedToken; totalPlayers: number }) {
  const { token, value, label, tier } = item;
  const pct = Number(token.cumPct);
  const desc = String(token.desc || '').trim();
  return (
    <article
      data-testid="sheet-token-card"
      data-token-id={token.id}
      data-tier={tier}
      data-section={item.section}
      aria-label={`${label}, ${tier}, 전체 ${token.actualCount}명`}
      className="min-w-0 rounded-xl border border-line/80 bg-card-2/60 p-2.5 flex flex-col gap-1"
    >
      <div className="flex items-start justify-between gap-1.5 min-w-0 flex-wrap">
        <TierBadgeV21 tier={tier} />
        <span className="text-caption font-mono font-bold text-gold-soft tabular-nums whitespace-nowrap">
          내 기록 {formatBadgeValue(token.seriesId, value)}
        </span>
      </div>
      <h4 className="text-[13px] font-extrabold text-white leading-snug break-keep">{label}</h4>
      {desc && desc !== label && (
        <p className="text-caption text-ink-2 leading-relaxed break-keep">{desc}</p>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 pt-1 border-t border-line/50 text-caption text-ink-3 tabular-nums">
        <span className="whitespace-nowrap">
          전체 {totalPlayers.toLocaleString()}명 중{' '}
          <span className="font-bold text-slate-200">{Number(token.actualCount).toLocaleString()}명</span>
        </span>
        <span className="font-mono font-bold text-slate-300 whitespace-nowrap">
          상위 {Number.isFinite(pct) ? pct.toFixed(2) : '—'}%
        </span>
      </div>
    </article>
  );
}

function TokenGrid({ items, totalPlayers }: { items: DecodedToken[]; totalPlayers: number }) {
  return (
    <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2">
      {items.map((t) => (
        <TokenCard key={t.token.id} item={t} totalPlayers={totalPlayers} />
      ))}
    </div>
  );
}

function SectionTitle({
  title,
  right,
  testId
}: {
  title: string;
  right?: string;
  testId?: string;
}) {
  return (
    <div data-testid={testId} className="flex items-baseline justify-between gap-2">
      <h3 className="text-[13px] font-black text-white tracking-tight">{title}</h3>
      {right ? <span className="text-caption text-ink-3 tabular-nums whitespace-nowrap">{right}</span> : null}
    </div>
  );
}

// ── ① 칭호 탭 ────────────────────────────────────────────────────────────────

export function TitlesTab({ data, meta }: { data: PlayerBadgesV21; meta: BadgesV21Meta }) {
  const { authority, titles } = data;
  const ggMultiMin = Number(meta.hero?.authority?.ggMultiMin ?? 3);
  const streakTitles = sortTokensByTier(
    data.tokens.filter((t) => t.section === 'streak' && t.token.seriesId === 'streak_title')
  );

  // 연도 내림차순 그룹(연도별 접기 — 최신 연도만 펼침)
  const byYear = new Map<number, typeof titles>();
  for (const t of titles) {
    const list = byYear.get(t.year) || [];
    list.push(t);
    byYear.set(t.year, list);
  }
  const years = Array.from(byYear.keys()).sort((a, b) => b - a);
  const latestYear = years[0];

  return (
    <div className="space-y-3">
      {/* 최상단: 명예의 전당 권위 카드 */}
      <section
        data-testid="sheet-hof-card"
        className="rounded-2xl border border-gold/40 bg-gold/[0.06] p-3.5 space-y-1.5"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-black text-gold-soft tracking-tight">명예의 전당</h3>
          <span className="text-caption text-ink-2 font-bold tabular-nums whitespace-nowrap">
            {HOF_SUMMARY_LABEL}
          </span>
        </div>
        <p className="text-caption text-ink-3 leading-relaxed">
          타자 10인 · 투수 10인 — WONJU.GG 자체 명예 지수 산정(투·타 중복 헌액 3명)
        </p>
        {authority.hof.length > 0 ? (
          <div data-testid="sheet-hof-entries" className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {authority.hof.map((h) => (
              <span
                key={`hof-${h.side}`}
                data-testid={`sheet-hof-entry-${h.side}`}
                className="v21-badge v21-badge-authority"
              >
                <span className="font-black">{h.side === 'pit' ? '투수' : '타자'} 부문</span>
                <span className="font-mono tabular-nums">{h.rank}위 헌액</span>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-caption text-ink-3 pt-0.5">아직 명예의 전당에 헌액되지 않았습니다.</p>
        )}
      </section>

      {/* 골든글러브 */}
      {authority.gg > 0 && (
        <section
          data-testid="sheet-gg-card"
          className="rounded-2xl border border-line/80 bg-card-2/60 p-3.5 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-black text-white tracking-tight">골든글러브</h3>
            <span
              data-testid="sheet-gg-count"
              className="v21-badge v21-badge-authority"
            >
              골든글러브 {authority.gg}회
            </span>
          </div>
          <p className="text-caption text-ink-3 leading-relaxed">
            WONJU.GG 자체 산정 시즌·포지션별 GG-Score 1위 수상
            {authority.gg >= ggMultiMin ? ' · GG 다관왕(3회+)' : ''}
          </p>
        </section>
      )}

      {/* 트리플크라운 */}
      {authority.tripleCrown && (
        <section
          data-testid="sheet-tc-card"
          className="rounded-2xl border border-line/80 bg-card-2/60 p-3.5 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-black text-white tracking-tight">트리플크라운</h3>
            <span className="v21-badge v21-badge-authority">트리플크라운</span>
          </div>
          <p className="text-caption text-ink-3 leading-relaxed break-keep">
            한 시즌 타율·홈런·타점 1위(타자) 또는 평균자책·다승·탈삼진 1위(투수) 동시 달성
          </p>
        </section>
      )}

      {/* 연속 타이틀 */}
      {streakTitles.length > 0 && (
        <section data-testid="sheet-streak-title-section" className="space-y-1.5">
          <SectionTitle title="연속 타이틀" right={`${streakTitles.length}개`} />
          <div className="flex flex-wrap items-center gap-1.5">
            {streakTitles.map((t) => (
              <span key={t.token.id} className={`v21-badge v21-badge-${TIER_CLASS_V21[t.tier] || 'legend'}`}>
                <span aria-hidden="true">{TIER_PREFIX_V21[t.tier]}</span>
                <span className="font-black shrink-0">{t.tier}</span>
                <span className="min-w-0">{t.label}</span>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* 공식 시즌 타이틀 (SSOT 15부문) — 연도별 접기 */}
      <section data-testid="sheet-titles-section" className="space-y-1.5">
        <SectionTitle
          title="공식 시즌 타이틀"
          right={`${titles.length}개 · 15부문`}
          testId="sheet-titles-heading"
        />
        {titles.length === 0 ? (
          <p className="text-caption text-ink-3 leading-relaxed py-1">
            아직 공식 시즌 타이틀이 없습니다.
          </p>
        ) : (
          <div className="space-y-1.5">
            {years.map((year) => {
              const list = byYear.get(year) || [];
              return (
                <details
                  key={year}
                  data-testid={`title-year-${year}`}
                  open={year === latestYear}
                  className="group rounded-xl border border-line/80 bg-card-2/50 overflow-hidden"
                >
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
                    <span className="text-[13px] font-extrabold text-white tabular-nums">
                      {year}년
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-caption text-ink-3 tabular-nums whitespace-nowrap">
                      {list.length}개
                      <ChevronDown
                        className="w-3.5 h-3.5 transition-transform group-open:rotate-180"
                        aria-hidden="true"
                      />
                    </span>
                  </summary>
                  <ul className="flex flex-wrap items-center gap-1.5 px-3 pb-2.5">
                    {list.map((t) => (
                      <li
                        key={`${year}-${t.league}-${t.category}`}
                        title={`${year} ${t.league} ${t.label} 1위`}
                        className="v21-badge v21-badge-legend"
                      >
                        <span className="min-w-0">
                          {t.league} {t.label} 1위
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              );
            })}
          </div>
        )}
      </section>

      <p
        data-testid="sheet-titles-footnote"
        className="text-caption text-ink-3 leading-relaxed break-keep pt-1"
      >
        {TITLES_FOOTNOTE}
      </p>
    </div>
  );
}

// ── ② 통산 탭 ────────────────────────────────────────────────────────────────

export function CareerTab({
  data,
  meta,
  tierFilter
}: {
  data: PlayerBadgesV21;
  meta: BadgesV21Meta;
  tierFilter: TierFilter;
}) {
  const totalPlayers = meta.totalPlayers || 0;
  const sections = CAREER_SECTIONS_V21.map((sec) => {
    const all = data.tokens.filter((t) => t.section === sec);
    const items = sortTokensByTier(
      tierFilter === 'all' ? all : all.filter((t) => t.tier === tierFilter)
    );
    return { sec, all, items };
  });
  const hasAnyCareer = sections.some((s) => s.all.length > 0);

  if (!hasAnyCareer) {
    return (
      <p data-testid="sheet-career-empty" className="py-8 text-center text-xs text-ink-3">
        아직 통산 배지가 없습니다.
      </p>
    );
  }
  const visible = sections.filter((s) => s.items.length > 0);
  if (visible.length === 0) {
    return (
      <p data-testid="sheet-career-empty" className="py-8 text-center text-xs text-ink-3">
        선택한 등급의 통산 배지가 없습니다.
      </p>
    );
  }
  return (
    <div className="space-y-3.5">
      {visible.map(({ sec, items }) => (
        <section key={sec} data-testid={`sheet-section-${sec}`} className="space-y-1.5">
          <SectionTitle title={SECTION_LABEL_V21[sec] || sec} right={`${items.length}개`} />
          <TokenGrid items={items} totalPlayers={totalPlayers} />
        </section>
      ))}
    </div>
  );
}

// ── ③ 시즌 탭 ────────────────────────────────────────────────────────────────

function SeasonalRecordCard({ record }: { record: DecodedSeasonalRecord }) {
  return (
    <article
      data-testid="sheet-seasonal-card"
      data-tier={record.tier}
      data-seasonal-id={record.token.id}
      aria-label={`${record.year} ${record.league} ${record.label}, ${record.tier}`}
      className="min-w-0 rounded-xl border border-line/80 bg-card-2/60 p-2 flex items-center justify-between gap-2"
    >
      <div className="min-w-0 flex flex-col gap-1">
        <TierBadgeV21 tier={record.tier} className="self-start" />
        <span className="text-caption font-extrabold text-white leading-snug break-keep">
          {record.label}
        </span>
      </div>
      <span className="text-caption font-mono font-bold text-gold-soft tabular-nums whitespace-nowrap shrink-0">
        {formatBadgeValue(record.token.seriesId, record.value)}
      </span>
    </article>
  );
}

export function SeasonTab({
  data,
  meta,
  tierFilter,
  seasonYear,
  setSeasonYear
}: {
  data: PlayerBadgesV21;
  meta: BadgesV21Meta;
  tierFilter: TierFilter;
  seasonYear: number;
  setSeasonYear: (y: number) => void;
}) {
  const totalPlayers = meta.totalPlayers || 0;
  const completedMax = Number(meta.seasons?.completedMax ?? meta.seasons?.current ?? 2026);
  const current = Number(meta.seasons?.current ?? completedMax);
  const guardSeason = current > completedMax ? current : completedMax + 1;

  const filterByTier = (list: DecodedToken[]) =>
    tierFilter === 'all' ? list : list.filter((t) => t.tier === tierFilter);

  const seasonTokens = sortTokensByTier(filterByTier(data.tokens.filter((t) => t.section === 'season')));
  const streakTokens = sortTokensByTier(filterByTier(data.tokens.filter((t) => t.section === 'streak')));
  const seasonalFiltered = sortSeasonalByTier(
    tierFilter === 'all' ? data.seasonal : data.seasonal.filter((r) => r.tier === tierFilter)
  );
  const years = Array.from(new Set(seasonalFiltered.map((r) => r.year))).sort((a, b) => b - a);
  const selectedYear = years.includes(seasonYear)
    ? seasonYear
    : years.includes(completedMax)
      ? completedMax
      : years[0];

  const yearRecords = selectedYear != null ? seasonalFiltered.filter((r) => r.year === selectedYear) : [];
  const leagueGroups: { league: string; records: DecodedSeasonalRecord[] }[] = [];
  for (const r of yearRecords) {
    const g = leagueGroups.find((x) => x.league === r.league);
    if (g) g.records.push(r);
    else leagueGroups.push({ league: r.league, records: [r] });
  }
  leagueGroups.sort((a, b) => a.league.localeCompare(b.league, 'ko'));

  return (
    <div className="space-y-3.5">
      <section data-testid="sheet-season-tokens" className="space-y-1.5">
        <SectionTitle title="시즌 업적" right={`${seasonTokens.length}개`} />
        {seasonTokens.length > 0 ? (
          <TokenGrid items={seasonTokens} totalPlayers={totalPlayers} />
        ) : (
          <p className="text-caption text-ink-3 leading-relaxed py-1">
            {data.tokens.some((t) => t.section === 'season')
              ? '선택한 등급의 시즌 업적이 없습니다.'
              : '아직 시즌 업적이 없습니다.'}
          </p>
        )}
      </section>

      <section data-testid="sheet-streak-section" className="space-y-1.5">
        <SectionTitle title="연속·타이틀" right={`${streakTokens.length}개`} />
        {streakTokens.length > 0 ? (
          <TokenGrid items={streakTokens} totalPlayers={totalPlayers} />
        ) : (
          <p className="text-caption text-ink-3 leading-relaxed py-1">
            {data.tokens.some((t) => t.section === 'streak')
              ? '선택한 등급의 연속·타이틀 배지가 없습니다.'
              : '아직 연속·타이틀 배지가 없습니다.'}
          </p>
        )}
      </section>

      <section data-testid="sheet-seasonal-section" className="space-y-2">
        <SectionTitle
          title="시즌별 업적"
          right={
            tierFilter === 'all'
              ? `역대 ${data.seasonal.length}건`
              : `역대 ${data.seasonal.length}건 · 표시 ${seasonalFiltered.length}건`
          }
          testId="sheet-seasonal-total"
        />
        {seasonalFiltered.length === 0 ? (
          <p data-testid="sheet-seasonal-empty" className="text-caption text-ink-3 leading-relaxed py-1">
            {data.seasonal.length > 0
              ? '선택한 등급의 시즌별 업적이 없습니다.'
              : '완료 시즌 업적이 없습니다.'}
          </p>
        ) : (
          <>
            <div
              role="group"
              aria-label="시즌 선택"
              className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar -mx-0.5 px-0.5"
            >
              {years.map((y) => {
                const active = y === selectedYear;
                return (
                  <button
                    key={y}
                    type="button"
                    data-testid={`sheet-season-year-${y}`}
                    aria-pressed={active}
                    onClick={() => setSeasonYear(y)}
                    className={`h-11 min-w-11 shrink-0 rounded-lg px-3 text-caption font-extrabold tabular-nums whitespace-nowrap ${
                      active ? 'bg-slate-100 text-slate-900 shadow-sm' : 'bg-card-2 border border-line text-ink-2 hover:text-white'
                    }`}
                  >
                    {y}
                  </button>
                );
              })}
            </div>
            {selectedYear != null && (
              <div data-testid={`sheet-season-${selectedYear}`} className="space-y-2">
                {leagueGroups.map((g) => (
                  <div key={g.league} className="space-y-1.5">
                    <p className="text-caption font-extrabold text-gold-soft tabular-nums">
                      {selectedYear} {g.league}
                    </p>
                    <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2">
                      {g.records.map((r) => (
                        <SeasonalRecordCard key={`${r.year}-${r.league}-${r.token.id}`} record={r} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>

      <p
        data-testid="sheet-season-guard"
        className="text-caption text-ink-3 leading-relaxed break-keep pt-1"
      >
        완료 시즌(2008~{completedMax}) 업적만 표시 · {guardSeason} 시즌 업적·확정 칭호는 시즌 종료 후
        발급됩니다.
      </p>
    </div>
  );
}

// ── ④ 한경기 탭 ──────────────────────────────────────────────────────────────

export function GameTab({
  data,
  meta,
  tierFilter
}: {
  data: PlayerBadgesV21;
  meta: BadgesV21Meta;
  tierFilter: TierFilter;
}) {
  const totalPlayers = meta.totalPlayers || 0;
  const all = data.tokens.filter((t) => t.section === 'game');
  const items = sortTokensByTier(tierFilter === 'all' ? all : all.filter((t) => t.tier === tierFilter));
  const notice = meta.oneGameNotice || ONE_GAME_NOTICE_DEFAULT;
  return (
    <div className="space-y-2.5">
      <p
        data-testid="sheet-onegame-notice"
        className="text-caption text-ink-3 leading-relaxed break-keep"
      >
        {notice}
      </p>
      {items.length > 0 ? (
        <div data-testid="sheet-game-list">
          <TokenGrid items={items} totalPlayers={totalPlayers} />
        </div>
      ) : (
        <p data-testid="sheet-game-empty" className="py-6 text-center text-xs text-ink-3">
          {all.length > 0 ? '선택한 등급의 한 경기 배지가 없습니다.' : '아직 한 경기 특수 배지가 없습니다.'}
        </p>
      )}
      <p className="text-caption text-ink-3 leading-relaxed break-keep">
        2026 시즌 정규리그 박스스코어(몰수 경기 제외) 기준 · 등급·문턱은 19시즌 실측 비율로 동결
      </p>
    </div>
  );
}

// ── 등급 필터 ────────────────────────────────────────────────────────────────

function TierFilterRow({
  tierCounts,
  tierFilter,
  setTierFilter,
  total
}: {
  tierCounts: Record<TierV21, number>;
  tierFilter: TierFilter;
  setTierFilter: (t: TierFilter) => void;
  total: number;
}) {
  const options: { key: TierFilter; label: string; prefix: string; count: number; disabled: boolean }[] = [
    { key: 'all', label: '전체', prefix: '', count: total, disabled: false },
    ...TIER_ORDER_V21.map((t) => ({
      key: t as TierFilter,
      label: t,
      prefix: TIER_PREFIX_V21[t],
      count: tierCounts[t] || 0,
      disabled: (tierCounts[t] || 0) === 0
    }))
  ];
  return (
    <div
      role="group"
      aria-label="등급 필터"
      data-testid="sheet-tier-filter"
      className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar px-3 py-1.5 border-b border-line/60 bg-card shrink-0"
    >
      {options.map((opt) => {
        const active = tierFilter === opt.key;
        const testIdKey = opt.key === 'all' ? 'all' : isTier(opt.key) ? opt.key : 'all';
        return (
          <button
            key={opt.key}
            type="button"
            data-testid={`sheet-tier-filter-${testIdKey}`}
            data-tier={opt.key}
            aria-pressed={active}
            disabled={opt.disabled}
            onClick={() => setTierFilter(opt.key)}
            className={`inline-flex h-11 shrink-0 items-center gap-1 rounded-full border px-2.5 text-caption font-bold tabular-nums whitespace-nowrap ${
              active
                ? 'bg-white/[0.14] border-white/45 text-white'
                : 'bg-canvas border-line text-ink-2 hover:text-white'
            } ${opt.disabled ? 'opacity-35 cursor-not-allowed' : ''}`}
          >
            {opt.prefix ? (
              <span aria-hidden="true" className="text-caption">
                {opt.prefix}
              </span>
            ) : null}
            <span>{opt.label}</span>
            <span className="font-mono opacity-75">{opt.count}</span>
          </button>
        );
      })}
    </div>
  );
}

// ── 시트 본체 ────────────────────────────────────────────────────────────────

export default function ProfileAchievementsSheet({
  open,
  onClose,
  data,
  meta,
  playerName
}: ProfileAchievementsSheetProps) {
  const [tab, setTab] = useState<SheetTab>('titles');
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [seasonYear, setSeasonYear] = useState<number>(() =>
    Number(meta.seasons?.completedMax ?? meta.seasons?.current ?? 2026)
  );
  const tabRefs = useRef<Record<SheetTab, HTMLButtonElement | null>>({
    titles: null,
    career: null,
    season: null,
    game: null
  });
  // 열릴 때 활성 탭(초기 = 칭호)으로 초기 포커스 — Dialog 가 패널 포커스 다음 틱에 옮긴다
  const focusTargetRef = useRef<HTMLElement | null>(null);

  const onTabKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % SHEET_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + SHEET_TABS.length) % SHEET_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = SHEET_TABS.length - 1;
    else return;
    e.preventDefault();
    const nextTab = SHEET_TABS[nextIdx].id;
    setTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  const tierCounts = data.tierCounts;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      labelledBy="achievements-sheet-title"
      initialFocusRef={focusTargetRef}
      variant="sheet"
      testId="achievements-sheet"
      className="sm:max-w-2xl"
    >
      {/* 헤더 */}
      <header className="flex items-start justify-between gap-2 px-4 py-3 border-b border-line/70 bg-card shrink-0">
        <div className="min-w-0">
          <h2
            id="achievements-sheet-title"
            className="text-sm sm:text-base font-black text-white flex items-center gap-1.5 min-w-0"
          >
            <Award className="w-4 h-4 text-gold-soft shrink-0" aria-hidden="true" />
            <span className="truncate">{playerName ? `${playerName} 칭호·업적` : '칭호·업적'}</span>
          </h2>
          <p
            data-testid="achievements-sheet-summary"
            className="mt-0.5 text-caption text-ink-3 tabular-nums leading-snug flex flex-wrap items-center gap-x-1.5"
          >
            <span>
              총 <span className="text-slate-200 font-bold">{data.total}개</span>
            </span>
            {TIER_ORDER_V21.map((t) => (
              <span key={t} className="whitespace-nowrap">
                <span aria-hidden="true">{TIER_PREFIX_V21[t]}</span> {t}{' '}
                <span className="font-mono font-bold text-ink-2">{tierCounts[t]}</span>
              </span>
            ))}
          </p>
        </div>
        <button
          type="button"
          data-testid="achievements-sheet-close"
          onClick={onClose}
          aria-label="닫기"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-card-2 border border-line text-ink-2 hover:text-white active:scale-[0.98] motion-reduce:active:scale-100"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </header>

      {/* 4탭 — 칭호 | 통산 | 시즌 | 한경기 (순서 고정 · 44px · 색 전환 transition 없음) */}
      <div className="px-3 pt-2 bg-card shrink-0">
        <div
          role="tablist"
          aria-label="칭호·업적 분류"
          data-testid="achievements-tablist"
          className="grid grid-cols-4 gap-1 w-full bg-card-2/70 border border-line/70 p-1 rounded-xl"
        >
          {SHEET_TABS.map((t, idx) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`achievements-tab-${t.id}`}
                data-testid={`achievements-tab-${t.id}`}
                aria-selected={active}
                aria-controls={`achievements-panel-${t.id}`}
                tabIndex={active ? 0 : -1}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                  if (active) focusTargetRef.current = el;
                }}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => onTabKeyDown(e, idx)}
                className={`h-11 min-w-11 rounded-lg px-1.5 text-sm font-extrabold whitespace-nowrap ${
                  active ? 'bg-slate-100 text-slate-900 shadow-sm' : 'text-ink-2 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 등급 필터 — 칭호 탭에는 적용하지 않는다 */}
      {tab !== 'titles' && (
        <TierFilterRow
          tierCounts={tierCounts}
          tierFilter={tierFilter}
          setTierFilter={setTierFilter}
          total={data.total}
        />
      )}

      {/* 본문 (내부 스크롤) */}
      <div
        className="flex-1 min-h-0 max-h-[68vh] overflow-y-auto overscroll-contain px-3 sm:px-4 py-3 bg-card"
        data-testid="achievements-sheet-scroll"
      >
        <div
          role="tabpanel"
          id={`achievements-panel-${tab}`}
          aria-labelledby={`achievements-tab-${tab}`}
          data-testid={`achievements-panel-${tab}`}
        >
          {tab === 'titles' && <TitlesTab data={data} meta={meta} />}
          {tab === 'career' && <CareerTab data={data} meta={meta} tierFilter={tierFilter} />}
          {tab === 'season' && (
            <SeasonTab
              data={data}
              meta={meta}
              tierFilter={tierFilter}
              seasonYear={seasonYear}
              setSeasonYear={setSeasonYear}
            />
          )}
          {tab === 'game' && <GameTab data={data} meta={meta} tierFilter={tierFilter} />}
        </div>
      </div>
    </Dialog>
  );
}
