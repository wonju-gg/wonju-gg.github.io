import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatRate } from '../../domain';
import { DivisionChip, TeamBadge } from '../Shared';

export type ProfileSeasonTableProps = {
  selectedPlayer: { type: string };
  profileData: any;
  eraBasis: number;
};

type Align = 'left' | 'right' | 'center';

interface SeasonCol {
  key: string;
  label: string;
  sub?: string;
  tip?: string;
  width: number;
  align: Align;
  /** 첫 화면에 오는 핵심 열 */
  core?: boolean;
  /** `시즌` 열 — 가로 스크롤 시 왼쪽 고정 */
  sticky?: boolean;
  headCls?: string;
  cell: (s: any) => ReactNode;
  career: (cs: any) => ReactNode;
}

/**
 * 연도별 상세 기록 표 (2026-12-31 프로필 고도화 3차)
 *
 * ① 첫 화면 핵심 열: 타자 `시즌 · 팀 · 경기 · 타석 · 타율 · OPS · 홈런 · 타점`
 *    투수 `시즌 · 팀 · 경기 · 이닝 · ERA · WHIP · 승 · 탈삼진` — 나머지는 뒤쪽 그룹(가로 스크롤).
 * ② `시즌` 열은 가로 스크롤에도 왼쪽 고정(sticky left).
 * ③ `<thead>`는 페이지 스크롤에도 상단 고정(sticky) — 가로 스크롤과 같은 px 폭·같은
 *    colgroup 을 쓰는 헤더 표를 따로 두고, 본문 표의 scrollLeft 를 transform 으로 동기화한다.
 *    (표 래퍼에 overflow-x:auto 를 걸면 그 래퍼가 세로 스크롤 컨테이너가 돼 thead sticky 가
 *     페이지 스크롤에서 동작하지 않으므로, 헤더는 스크롤 래퍼 밖에 둔다.)
 * ④ `통산` 행은 표 하단에 고정(항상 마지막 행), 얇은 골드 구분선으로 분리.
 */
export function ProfileSeasonTable({ selectedPlayer, profileData, eraBasis }: ProfileSeasonTableProps) {
  const isBatter = selectedPlayer.type === 'BATTER';
  const scrollRef = useRef<HTMLDivElement>(null);
  const headTableRef = useRef<HTMLTableElement>(null);
  const headSeasonRef = useRef<HTMLTableCellElement>(null);
  // 우측 스크롤 페이드 — 아직 오른쪽에 더 볼 열이 있을 때만 표시. 끝까지 밀면 사라진다.
  const [canScrollRight, setCanScrollRight] = useState(true);

  const syncHeader = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const x = el.scrollLeft;
    if (headTableRef.current) headTableRef.current.style.transform = `translate3d(${-x}px,0,0)`;
    if (headSeasonRef.current) headSeasonRef.current.style.transform = `translate3d(${x}px,0,0)`;
    setCanScrollRight(el.scrollWidth - el.clientWidth - x > 1);
  }, []);

  useEffect(() => {
    syncHeader();
    if (typeof window === 'undefined') return;
    const onResize = () => syncHeader();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [syncHeader]);

  const cols = useMemo<SeasonCol[]>(() => {
    const seasonCol: SeasonCol = {
      key: 'year',
      label: '시즌',
      width: 56,
      align: 'left',
      sticky: true,
      core: true,
      headCls: 'pl-2.5 pr-1',
      cell: (s) => <span className="font-sans font-bold text-white">{s.year}년</span>,
      career: () => (
        <span className="font-sans font-black text-amber-300">
          통산
        </span>
      )
    };
    const teamCol: SeasonCol = {
      key: 'team',
      label: '팀',
      width: 98,
      align: 'left',
      core: true,
      cell: (s) => (
        <span className="font-sans block max-w-full">
          <TeamBadge team={s.team} />
        </span>
      ),
      career: (cs) => (
        <span className="font-sans text-[11px] font-bold text-amber-200/90 whitespace-nowrap">
          {cs.uniqueYears.length}시즌 합계
        </span>
      )
    };

    if (isBatter) {
      const core: SeasonCol[] = [
        seasonCol,
        teamCol,
        {
          key: 'g',
          label: '경기',
          width: 34,
          align: 'right',
          core: true,
          cell: (s) => s.g,
          career: (cs) => cs.g
        },
        {
          key: 'pa',
          label: '타석',
          width: 34,
          align: 'right',
          core: true,
          cell: (s) => s.pa,
          career: (cs) => cs.pa
        },
        {
          key: 'avg',
          label: '타율',
          width: 44,
          align: 'right',
          core: true,
          tip: '타수 대비 안타 비율',
          cell: (s) => (
            <span className="text-white font-semibold">{formatRate(s.computed.avg)}</span>
          ),
          career: (cs) => <span className="text-white">{formatRate(cs.avg)}</span>
        },
        {
          key: 'ops',
          label: 'OPS',
          width: 50,
          align: 'right',
          core: true,
          tip: '출루율 + 장타율 (OPS, 높을수록 강한 타자)',
          cell: (s) => (
            <span className="text-amber-300 font-bold">{s.computed.ops.toFixed(3)}</span>
          ),
          career: (cs) => (
            <span className="text-amber-300 font-black">{cs.ops.toFixed(3)}</span>
          )
        },
        {
          key: 'hr',
          label: '홈런',
          width: 62,
          align: 'right',
          core: true,
          cell: (s) => (
            <span className="text-amber-200 font-bold">
              <span>{s.hr}</span>
              {(s.computed.hrOtf != null || s.computed.hrG != null) && s.hr > 0 && (
                <span className="block max-w-full overflow-hidden text-ellipsis text-[10px] font-normal text-ink-3 leading-tight whitespace-nowrap">
                  장외{s.computed.hrOtf ?? 0}·G{s.computed.hrG ?? 0}
                  {s.computed.hrUnclassified > 0 ? `·미분류${s.computed.hrUnclassified}` : ''}
                </span>
              )}
            </span>
          ),
          career: (cs) => (
            <span className="text-amber-300 font-black">
              <span>{cs.hr}</span>
              {(cs.hrOtf != null || cs.hrG != null) && cs.hr > 0 && (
                <span className="block max-w-full overflow-hidden text-ellipsis text-[10px] font-normal text-ink-3 leading-tight whitespace-nowrap">
                  장외{cs.hrOtf ?? 0}·G{cs.hrG ?? 0}
                  {cs.hrUnclassified > 0 ? `·미분류${cs.hrUnclassified}` : ''}
                </span>
              )}
            </span>
          )
        },
        {
          key: 'rbi',
          label: '타점',
          width: 36,
          align: 'right',
          core: true,
          cell: (s) => <span className="text-slate-200">{s.rbi}</span>,
          career: (cs) => <span className="text-white">{cs.rbi}</span>
        }
      ];

      const extras: SeasonCol[] = [
        {
          key: 'league',
          label: '리그',
          width: 112,
          align: 'left',
          cell: (s) => (
            <span className="font-sans inline-flex max-w-full">
              <DivisionChip league={s.league} groupCode={s.leagueGroupCode} />
            </span>
          ),
          career: () => <span className="font-sans text-ink-3">—</span>
        },
        {
          key: 'ab',
          label: '타수',
          width: 46,
          align: 'right',
          cell: (s) => <span className="text-ink-2">{s.ab}</span>,
          career: (cs) => <span className="text-slate-200">{cs.ab}</span>
        },
        {
          key: 'h',
          label: '안타',
          width: 46,
          align: 'right',
          cell: (s) => <span className="text-slate-100 font-semibold">{s.h}</span>,
          career: (cs) => <span className="text-white">{cs.h}</span>
        },
        {
          key: 'd2',
          label: '2루타',
          width: 46,
          align: 'right',
          cell: (s) => <span className="text-slate-300">{s.d2}</span>,
          career: (cs) => <span className="text-white">{cs.d2}</span>
        },
        {
          key: 'd3',
          label: '3루타',
          width: 46,
          align: 'right',
          cell: (s) => <span className="text-slate-300">{s.d3}</span>,
          career: (cs) => <span className="text-white">{cs.d3}</span>
        },
        {
          key: 'tb',
          label: '총루타',
          width: 50,
          align: 'right',
          cell: (s) => <span className="text-sky-300 font-semibold">{s.computed.tb}</span>,
          career: (cs) => <span className="text-sky-300">{cs.tb}</span>
        },
        {
          key: 'r',
          label: '득점',
          width: 46,
          align: 'right',
          cell: (s) => <span className="text-slate-300">{s.r}</span>,
          career: (cs) => <span className="text-white">{cs.r}</span>
        },
        {
          key: 'bb',
          label: '볼넷',
          width: 46,
          align: 'right',
          cell: (s) => <span className="text-emerald-300">{s.bb}</span>,
          career: (cs) => <span className="text-emerald-300">{cs.bb}</span>
        },
        {
          key: 'hbp',
          label: '사구',
          width: 46,
          align: 'right',
          cell: (s) => <span className="text-ink-2">{s.hbp}</span>,
          career: (cs) => <span className="text-slate-200">{cs.hbp}</span>
        },
        {
          key: 'so',
          label: '삼진',
          width: 46,
          align: 'right',
          cell: (s) => <span className="text-ink-2">{s.so}</span>,
          career: (cs) => <span className="text-slate-300">{cs.so}</span>
        },
        {
          key: 'sb',
          label: '도루',
          width: 46,
          align: 'right',
          cell: (s) => <span className="text-cyan-300">{s.sb}</span>,
          career: (cs) => <span className="text-cyan-300">{cs.sb}</span>
        },
        {
          key: 'obp',
          label: '출루율',
          width: 50,
          align: 'right',
          tip: '안타·볼넷·사구로 출루한 비율',
          cell: (s) => <span className="text-slate-300">{formatRate(s.computed.obp)}</span>,
          career: (cs) => <span className="text-white">{formatRate(cs.obp)}</span>
        },
        {
          key: 'slg',
          label: '장타율',
          width: 50,
          align: 'right',
          tip: '타수당 평균 진루 베이스(장타력)',
          cell: (s) => <span className="text-slate-300">{formatRate(s.computed.slg)}</span>,
          career: (cs) => <span className="text-white">{formatRate(cs.slg)}</span>
        },
        {
          key: 'isop',
          label: '순장타율',
          width: 60,
          align: 'right',
          tip: '장타율 − 타율',
          cell: (s) => (
            <span className="text-slate-300">
              {s.computed.isop == null ? '—' : formatRate(s.computed.isop)}
            </span>
          ),
          career: (cs) => (
            <span className="text-slate-300">
              {cs.isop == null ? '—' : formatRate(cs.isop)}
            </span>
          )
        },
        {
          key: 'babip',
          label: '인플레이 타율',
          width: 66,
          align: 'right',
          tip: '인플레이 타구의 안타 비율',
          cell: (s) => (
            <span className="text-slate-300">
              {s.computed.babip == null ? '—' : formatRate(s.computed.babip)}
            </span>
          ),
          career: (cs) => (
            <span className="text-slate-300">
              {cs.babip == null ? '—' : formatRate(cs.babip)}
            </span>
          )
        },
        {
          key: 'woba',
          label: '가중출루율',
          sub: '(추정)',
          width: 68,
          align: 'right',
          tip: '리그 기록 기반 추정치',
          cell: (s) => (
            <span className="text-slate-300">
              {s.computed.woba == null ? '—' : formatRate(s.computed.woba)}
            </span>
          ),
          career: (cs) => (
            <span className="text-slate-300">
              {cs.woba == null ? '—' : formatRate(cs.woba)}
            </span>
          )
        },
        {
          key: 'wrcPlus',
          label: '조정득점창출력',
          sub: '(추정)',
          width: 72,
          align: 'right',
          tip: '100 = 연도·리그 평균 · 리그 기록 기반 추정치',
          cell: (s) => (
            <span className="text-brand-soft font-bold">
              {s.computed.wrcPlus == null ? '—' : Math.round(s.computed.wrcPlus)}
            </span>
          ),
          career: (cs) => (
            <span className="text-brand-soft font-bold">
              {cs.wrcPlus == null ? '—' : Math.round(cs.wrcPlus)}
            </span>
          )
        }
      ];
      return [...core, ...extras];
    }

    // ── 투수 ──
    const core: SeasonCol[] = [
      seasonCol,
      teamCol,
      {
        key: 'g',
        label: '경기',
        width: 34,
        align: 'right',
        core: true,
        cell: (s) => s.g,
        career: (cs) => cs.g
      },
      {
        key: 'ip',
        label: '이닝',
        width: 44,
        align: 'right',
        core: true,
        cell: (s) => <span className="text-white font-semibold">{s.computed.ipDisplay}</span>,
        career: (cs) => <span className="text-white">{cs.ipDisplay}</span>
      },
      {
        key: 'era',
        label: 'ERA',
        sub: `${eraBasis}이닝`,
        width: 46,
        align: 'right',
        core: true,
        tip: `${eraBasis}이닝 기준 평균 자책점 (낮을수록 좋음)`,
        cell: (s) => (
          <span className="text-brand-soft font-bold">
            {s.computed.eraSafe == null ? '—' : s.computed.eraSafe.toFixed(2)}
          </span>
        ),
        career: (cs) => (
          <span className="text-brand-soft font-black">
            {cs.eraSafe == null ? '—' : cs.eraSafe.toFixed(2)}
          </span>
        )
      },
      {
        key: 'whip',
        label: 'WHIP',
        sub: '이닝당 주자',
        width: 50,
        align: 'right',
        core: true,
        tip: '1이닝당 안타+볼넷 허용 주자 수 (WHIP, 낮을수록 좋음)',
        cell: (s) => (
          <span className="text-slate-300">
            {s.computed.whipSafe == null ? '—' : s.computed.whipSafe.toFixed(2)}
          </span>
        ),
        career: (cs) => (
          <span className="text-white">
            {cs.whipSafe == null ? '—' : cs.whipSafe.toFixed(2)}
          </span>
        )
      },
      {
        key: 'w',
        label: '승',
        width: 30,
        align: 'right',
        core: true,
        tip: '승리 수',
        cell: (s) => <span className="text-amber-200 font-bold">{s.w}</span>,
        career: (cs) => <span className="text-amber-300">{cs.w}</span>
      },
      {
        key: 'so',
        label: '탈삼진',
        width: 46,
        align: 'right',
        core: true,
        cell: (s) => <span className="text-amber-200 font-bold">{s.so}</span>,
        career: (cs) => <span className="text-amber-300">{cs.so}</span>
      }
    ];

    const extras: SeasonCol[] = [
      {
        key: 'league',
        label: '리그',
        width: 112,
        align: 'left',
        cell: (s) => (
          <span className="font-sans inline-flex max-w-full">
            <DivisionChip league={s.league} groupCode={s.leagueGroupCode} />
          </span>
        ),
        career: () => <span className="font-sans text-ink-3">—</span>
      },
      {
        key: 'wls',
        label: '승-패-세',
        width: 76,
        align: 'center',
        cell: (s) => (
          <span className="text-slate-200">
            {s.w}-{s.l}-{s.sv}
          </span>
        ),
        career: (cs) => (
          <span className="text-white">
            {cs.w}-{cs.l}-{cs.sv}
          </span>
        )
      },
      {
        key: 'hld',
        label: '홀드',
        width: 46,
        align: 'right',
        cell: (s) => <span className="text-slate-300">{s.hld}</span>,
        career: (cs) => <span className="text-white">{cs.hld}</span>
      },
      {
        key: 'h',
        label: '피안타',
        width: 50,
        align: 'right',
        cell: (s) => <span className="text-slate-300">{s.h}</span>,
        career: (cs) => <span className="text-white">{cs.h}</span>
      },
      {
        key: 'hr',
        label: '피홈런',
        width: 50,
        align: 'right',
        cell: (s) => <span className="text-ink-2">{s.hr}</span>,
        career: (cs) => <span className="text-slate-200">{cs.hr}</span>
      },
      {
        key: 'r',
        label: '실점',
        width: 46,
        align: 'right',
        cell: (s) => <span className="text-slate-300">{s.r}</span>,
        career: (cs) => <span className="text-white">{cs.r}</span>
      },
      {
        key: 'er',
        label: '자책',
        width: 46,
        align: 'right',
        cell: (s) => <span className="text-slate-200">{s.er}</span>,
        career: (cs) => <span className="text-white">{cs.er}</span>
      },
      {
        key: 'bb',
        label: '볼넷',
        width: 46,
        align: 'right',
        cell: (s) => <span className="text-slate-300">{s.bb}</span>,
        career: (cs) => <span className="text-white">{cs.bb}</span>
      },
      {
        key: 'hbp',
        label: '사구',
        width: 46,
        align: 'right',
        cell: (s) => <span className="text-ink-2">{s.hbp}</span>,
        career: (cs) => <span className="text-slate-200">{cs.hbp}</span>
      },
      {
        key: 'k7',
        label: '7이닝 삼진',
        width: 62,
        align: 'right',
        tip: '7이닝으로 환산한 탈삼진 수 (K/7)',
        cell: (s) => (
          <span className="text-slate-300">
            {s.computed.k7 == null ? '—' : s.computed.k7.toFixed(2)}
          </span>
        ),
        career: (cs) => (
          <span className="text-white">
            {cs.k7 == null ? '—' : cs.k7.toFixed(2)}
          </span>
        )
      },
      {
        key: 'np',
        label: '투구수',
        width: 54,
        align: 'right',
        cell: (s) => (
          <span className="text-ink-2">
            {s.computed.npTotal == null ? '—' : s.computed.npTotal}
          </span>
        ),
        career: (cs) => (
          <span className="text-slate-200">
            {cs.npTotal == null ? '—' : cs.npTotal}
          </span>
        )
      },
      {
        key: 'fip',
        label: 'FIP',
        sub: '(참고)',
        width: 56,
        align: 'right',
        tip: '홈런·볼넷·사구·탈삼진만으로 계산한 수비 무관 투구 실력 (낮을수록 좋음)',
        cell: (s) => (
          <span className="text-amber-300">
            {s.computed.fip == null ? '—' : s.computed.fip.toFixed(2)}
          </span>
        ),
        career: (cs) => (
          <span className="text-amber-300">
            {cs.fip == null ? '—' : cs.fip.toFixed(2)}
          </span>
        )
      },
      {
        key: 'eraMinus',
        label: 'ERA−',
        width: 52,
        align: 'right',
        tip: '연도·리그 평균을 100으로 놓고 비교한 평균자책 (낮을수록 좋음)',
        cell: (s) => (
          <span className="text-cyan-300">
            {s.computed.eraMinus == null ? '—' : Math.round(s.computed.eraMinus)}
          </span>
        ),
        career: (cs) => (
          <span className="text-cyan-300">
            {cs.eraMinus == null ? '—' : Math.round(cs.eraMinus)}
          </span>
        )
      },
      {
        key: 'kMinusBb',
        label: 'K%−BB%',
        width: 70,
        align: 'right',
        tip: '삼진율에서 볼넷율을 뺀 값 — 높을수록 삼진이 많고 볼넷이 적음',
        cell: (s) => (
          <span className="text-emerald-300">
            {s.computed.kPctMinusBbPct == null
              ? '—'
              : `${s.computed.kPctMinusBbPct >= 0 ? '+' : ''}${s.computed.kPctMinusBbPct.toFixed(1)}%`}
          </span>
        ),
        career: (cs) => (
          <span className="text-emerald-300">
            {cs.kPctMinusBbPct == null
              ? '—'
              : `${cs.kPctMinusBbPct >= 0 ? '+' : ''}${cs.kPctMinusBbPct.toFixed(1)}%`}
          </span>
        )
      },
      {
        key: 'pPerIp',
        label: '이닝당 투구',
        width: 66,
        align: 'right',
        tip: '1이닝당 평균 투구 수',
        cell: (s) => (
          <span className="text-slate-300">
            {s.computed.pPerIp == null ? '—' : s.computed.pPerIp.toFixed(1)}
          </span>
        ),
        career: (cs) => (
          <span className="text-white">
            {cs.pPerIp == null ? '—' : cs.pPerIp.toFixed(1)}
          </span>
        )
      }
    ];
    return [...core, ...extras];
  }, [eraBasis, isBatter]);

  const totalWidth = useMemo(() => cols.reduce((s, c) => s + c.width, 0), [cols]);
  const rows: any[] = profileData.seasonRows || [];
  const cs = profileData.careerStats;
  const seasonsCount = (profileData.uniqueYears || []).length;

  const alignCls = (a: Align) =>
    a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left';

  return (
    <section
      data-testid="profile-season-table"
      className="bg-card border border-line/70 rounded-2xl"
    >
      <div className="px-4 sm:px-5 py-3.5 border-b border-line space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-white">연도별 상세 기록 &amp; 원주 리그 통산 합계</h2>
          <span className="text-[11px] text-ink-2" data-testid="season-table-hint">
            ← 좌우로 밀면 전체 지표 · 시즌 열 고정
          </span>
        </div>
        <p className="text-[11px] text-ink-3 leading-snug" data-testid="season-table-scope">
          정규리그 2008~2026 · 몰수 제외 · 포스트시즌 별도 · 총 {rows.length}개 리그 기록 · 통산{' '}
          {seasonsCount}시즌 합산
        </p>
      </div>

      {/* 상단 고정 헤더 — 가로 스크롤과 같은 px 폭/같은 colgroup, scrollLeft 를 transform 으로 동기화.
          bg-card-2 불투명 배경 + shadow 로 스크롤 중 행이 헤더 밑을 지나갈 때 경계를 분명히 한다.
          sticky top 은 슬림해진 모바일 탭바 높이(52px) · sm 탭바(51px+68px=119px)에 맞춘다. */}
      <div
        data-testid="season-table-head"
        className="sticky top-[52px] sm:top-[119px] z-30 overflow-hidden bg-card-2 border-b border-line shadow-[0_6px_12px_rgba(0,0,0,0.35)]"
      >
        <table
          ref={headTableRef}
          className="border-collapse text-[11px] whitespace-nowrap tabular-nums text-slate-300"
          style={{ width: totalWidth, tableLayout: 'fixed' }}
          aria-hidden="true"
        >
          <colgroup>
            {cols.map((c) => (
              <col key={c.key} style={{ width: c.width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {cols.map((c, i) => (
                <th
                  key={c.key}
                  ref={i === 0 ? headSeasonRef : undefined}
                  data-testid={`season-th-${c.key}`}
                  title={c.tip}
                  scope="col"
                  className={`py-2 px-1.5 font-bold align-middle leading-tight whitespace-normal break-keep ${alignCls(
                    c.align
                  )} ${c.core ? 'text-slate-100' : 'text-slate-300/90'} ${
                    i === 0 ? 'sticky left-0 z-10 bg-card-2 pl-2.5 pr-1' : ''
                  } ${c.headCls || ''}`}
                >
                  {c.label}
                  {c.sub && (
                    <span className="block text-[10px] font-normal text-ink-3">{c.sub}</span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
        </table>
        {canScrollRight && (
          <div
            aria-hidden="true"
            data-testid="season-table-head-fade"
            className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-card-2 to-transparent"
          />
        )}
      </div>

      {/* 본문 — 가로 스크롤 · 시즌 열 sticky left · 오른쪽 끝 페이드로 더 볼 열이 있음을 알린다 */}
      <div className="relative">
      <div
        ref={scrollRef}
        onScroll={syncHeader}
        data-testid="season-table-scroll"
        className="overflow-x-auto rounded-b-2xl [-ms-overflow-style:none] [scrollbar-width:thin]"
      >
        <table
          data-testid="season-table-body"
          aria-label="연도별 상세 기록과 원주 리그 통산 합계"
          className="border-collapse text-xs whitespace-nowrap tabular-nums"
          style={{ width: totalWidth, tableLayout: 'fixed' }}
        >
          <colgroup>
            {cols.map((c) => (
              <col key={c.key} style={{ width: c.width }} />
            ))}
          </colgroup>
          <tbody className="divide-y divide-line/65 font-mono tabular-nums">
            {rows.map((s: any, idx: number) => (
              <tr
                key={`${s.year}-${s.league}-${s.team}-${idx}`}
                data-testid="season-row"
                className="group hover:bg-white/[0.04]"
              >
                {cols.map((c) => (
                  <td
                    key={c.key}
                    data-col={c.key}
                    className={`py-2.5 px-1.5 ${alignCls(c.align)} ${
                      c.sticky
                        ? 'sticky left-0 z-10 bg-card group-hover:bg-[#161f33] border-r border-line/70 pl-2.5 pr-1'
                        : ''
                    }`}
                  >
                    {c.cell(s)}
                  </td>
                ))}
              </tr>
            ))}

            {/* 통산 행 — 표 하단 고정, 얇은 골드 구분선 */}
            <tr
              data-testid="season-career-row"
              className="bg-brand/15 font-bold [&>td]:border-t [&>td]:border-amber-300/70"
            >
              {cols.map((c) => (
                <td
                  key={c.key}
                  data-col={c.key}
                  className={`py-3 px-1.5 ${alignCls(c.align)} ${
                    c.sticky
                      ? 'sticky left-0 z-10 bg-[#162034] border-r border-line/70 pl-2.5 pr-1'
                      : 'bg-card'
                  }`}
                  style={
                    c.sticky
                      ? undefined
                      : { backgroundColor: 'rgba(46, 70, 104, 0.16)' }
                  }
                >
                  {c.career({ ...cs, uniqueYears: profileData.uniqueYears })}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {canScrollRight && (
        <div
          aria-hidden="true"
          data-testid="season-table-fade"
          className="pointer-events-none absolute inset-y-0 right-0 w-10 rounded-br-2xl bg-gradient-to-l from-card via-card/70 to-transparent"
        />
      )}
      </div>
    </section>
  );
}
