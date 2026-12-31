import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CornerDownRight, X } from 'lucide-react';
import { loadGameBoxscoresSeason } from '../../dataClient';
import {
  buildCumulativeAvgMap,
  decodeGameBoxscores,
  formatSeasonAvg,
  fullDateText,
  getGameBoxscore,
  inningColumns,
  isSmallSampleBatter,
  isSmallSamplePitcher,
  sumBatterLines,
  sumPitcherLines,
  teamHits,
  winnerSide,
  type BatterLine,
  type GameBoxscore,
  type GameBoxscoresFile,
  type GameSide,
  type PitcherLine
} from '../../gameLog';
import { useDialogA11y } from '../Shared';
import { openFeedbackModal } from '../FeedbackFab';
import { Skeleton, SkeletonStatus } from '../Skeleton';

// ============================================================================
// V3 E-02 — 경기 박스스코어 시트 (모바일 바텀시트 · PC 중앙 다이얼로그) · lazy 청크
//   · 프로필 「기록」 탭 게임로그 행 클릭 → 이 시트가 열린다(ProfileRecordsTab 이 React.lazy 로 로드).
//   · 데이터: ProfileRecordsTab 이 이미 받아 캐시한 games/boxscores_{연도}.json 을 그대로 재사용 — 추가 요청 0.
//   · 라인스코어(R H E) · 양 팀 타자/투수 기록표(tabular-nums · 표만 내부 가로 스크롤) ·
//     선수 이름 클릭 → 프로필 이동 · 4대 상태(로딩/빈/소표본/오류).
//   · 더그아웃 기준: 원정(초공)=3루 · 홈(말공)=1루 (사이트 전체 규칙과 동일).
// ============================================================================

export type GameBoxscoreSheetProps = {
  season: string;
  gameId: number;
  /** 게임로그에서 눌러 들어온 선수 — 해당 행 강조 + 기본 팀/종류 선택 */
  highlightPlayerId?: string;
  onClose: () => void;
  onOpenPlayer: (playerId: string) => void;
};

const DUGOUT: Record<GameSide, string> = { away: '3루(원정)', home: '1루(홈)' };

function ResultChip({ res }: { res: string }) {
  const cls =
    res === '승'
      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
      : res === '패'
        ? 'border-rose-400/40 bg-rose-500/15 text-rose-300'
        : 'border-line/70 bg-card-2/70 text-ink-2';
  return (
    <span
      data-testid="boxscore-dec"
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[12px] font-bold leading-none whitespace-nowrap ${cls}`}
    >
      {res}
    </span>
  );
}

// ── 표 공통 치수 ─────────────────────────────────────────────────────────────
//   · 첫 열(선수)은 고정 폭 136px — 타순(또는 ↳ 교체 화살표)·이름·등번호·포지션(또는 교체 배지) 1줄(긴 이름만 말줄임).
//   · 숫자 열은 최소 42px · 360px 첫 화면에 「선수 · 타수 · 안타 · 홈런 · 타점」 5열이 온전히 들어온다.
//   · 모든 sticky 셀은 100% 불투명 배경(bg-card / bg-row-hi / bg-card-2) + sticky-col-edge(구분선·그림자).
//   · 선수 셀은 왼쪽 여백 8px(다른 열·헤더와 정렬 유지) · 오른쪽 여백 2px — 교체 배지까지 136px 안에 들어오게.
const PLAYER_COL = 'w-[136px] min-w-[136px] max-w-[136px]';
const PLAYER_TH_PAD = 'pl-2 pr-0.5';
const NUM_COL = 'min-w-[42px]';

/** 가로 스크롤 상태 — 우측 페이드 · 안내 1줄 표시용 */
function useHScroll(dep: string | number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState({ scrollable: false, atEnd: true });
  const sync = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const scrollable = el.scrollWidth > el.clientWidth + 1;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
    setState((prev) => (prev.scrollable === scrollable && prev.atEnd === atEnd ? prev : { scrollable, atEnd }));
  }, []);
  useEffect(() => {
    sync();
    const el = ref.current;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener('resize', sync);
    const t = window.setTimeout(sync, 300); // 웹 폰트 적용 후 폭 재측정
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', sync);
      window.clearTimeout(t);
    };
  }, [sync, dep]);
  return { ref, state, sync };
}

/** 표만 내부 가로 스크롤 — 우측 페이드 + 「좌우로 밀어 전체 기록 보기」 안내 */
function ScrollWrap({ testId, dep, children }: { testId: string; dep: string | number; children: React.ReactNode }) {
  const { ref, state, sync } = useHScroll(dep);
  return (
    // 스크롤 컨테이너는 px-0 · 바깥 여백 없이 표 영역(카드 안쪽)과 정확히 겹치게 둔다.
    //   · 이전에는 -mx-4 + px-4 였는데, Chrome 은 sticky left-0 을 "내용 상자(패딩 안쪽)"에 붙이고
    //     스크롤 내용은 패딩 영역까지 그려서, sticky 선수 열 왼쪽에 16px 틈이 생겨 뒷열 글자가 비쳤다.
    //   · 패딩 0 이면 sticky left-0 == 스크롤 컨테이너 왼쪽 경계 == 클리핑 경계 → 왼쪽 바깥 틈 0px.
    //     (여백이 필요하면 sticky 셀 내부 pl-* 로만 준다 — PlayerCell 의 PLAYER_TH_PAD)
    <div className="relative">
      {state.scrollable && (
        <p
          data-testid={`${testId}-scroll-hint`}
          className="mb-1.5 flex items-center justify-end gap-1 text-[12px] font-semibold text-ink-3"
        >
          좌우로 밀어 전체 기록 보기 <span aria-hidden="true" className="text-gold-soft">›</span>
        </p>
      )}
      <div
        ref={ref}
        onScroll={sync}
        data-testid={`${testId}-scroll`}
        className="overflow-x-auto overscroll-x-contain"
      >
        {children}
      </div>
      {state.scrollable && !state.atEnd && (
        <span
          data-testid={`${testId}-fade`}
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-card via-card/70 to-transparent"
        />
      )}
    </div>
  );
}

function NumCell({
  value,
  highlight = false,
  total = false
}: {
  value: number | string;
  highlight?: boolean;
  total?: boolean;
}) {
  return (
    <td
      className={`h-12 px-2 py-2.5 text-center align-middle font-mono text-xs font-semibold tabular-nums whitespace-nowrap text-slate-100 ${NUM_COL} ${
        total ? 'border-t-2 border-gold/40 bg-card-2' : `border-b border-line/50 ${highlight ? 'bg-row-hi' : 'bg-card'}`
      }`}
    >
      {value}
    </td>
  );
}

// 타자 표 맨 끝 「타율」(그 경기까지 누적) — 경기 후 누적 타수가 0이거나 기록이 없으면 `—` · 강조 행은 불투명 bg-row-hi 유지
function AvgCell({ value, highlight = false, total = false }: { value: string; highlight?: boolean; total?: boolean }) {
  const missing = value === '—';
  return (
    <td
      data-testid="boxscore-cum-avg"
      data-missing={missing ? '1' : undefined}
      className={`h-12 px-2 py-2.5 text-center align-middle font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${NUM_COL} ${
        total
          ? 'border-t-2 border-gold/40 bg-card-2 text-ink-3'
          : `border-b border-line/50 ${highlight ? 'bg-row-hi' : 'bg-card'} ${missing ? 'text-ink-3' : highlight ? 'text-gold-soft' : 'text-slate-100'}`
      }`}
    >
      {value}
    </td>
  );
}

function HeadCell({ children, sticky = false, title }: { children: React.ReactNode; sticky?: boolean; title?: string }) {
  return (
    <th
      scope="col"
      title={title}
      className={`sticky top-0 h-10 bg-card-2 px-2 py-2 text-center align-middle text-[12px] font-bold text-ink-3 whitespace-nowrap ${
        sticky ? 'left-0 z-30 text-left sticky-col-edge' : 'z-20'
      }`}
    >
      {children}
    </th>
  );
}

// 교체 출전 표기 — KBO·네이버 스포츠 스타일
//   · 타순 열: 타순 숫자 대신 들여쓴 화살표(↳) — title 「교체 출전」 · aria-label 「N번 타순 교체 출전」
//   · 이름 옆: 포지션이 없으면 「교체」 배지 · 포지션이 있으면 포지션+「교」 를 한 배지로 묶어 136px 안에 들어오게 한다.
function SubArrow({ slot }: { slot: number }) {
  return (
    <span
      data-testid="boxscore-sub-arrow"
      role="img"
      aria-label={`${slot}번 타순 교체 출전`}
      title="교체 출전"
      className="flex w-[26px] shrink-0 items-center justify-end self-center"
    >
      <CornerDownRight aria-hidden="true" className="h-3.5 w-3.5 text-ink-3" />
    </span>
  );
}

function SubBadge({ pos }: { pos: string }) {
  return (
    <span
      data-testid="boxscore-sub-badge"
      className="inline-flex shrink-0 items-center gap-0.5 rounded border border-white/15 bg-white/5 px-0.5 text-[12px] leading-snug whitespace-nowrap text-ink-3"
    >
      {pos ? (
        <>
          <span className="font-semibold text-ink-2">{pos}</span>
          <span>교</span>
        </>
      ) : (
        '교체'
      )}
    </span>
  );
}

function PlayerCell({
  line,
  highlight,
  onOpenPlayer
}: {
  line: BatterLine | PitcherLine;
  highlight: boolean;
  onOpenPlayer: (id: string) => void;
}) {
  const batt = line as BatterLine;
  const pich = line as PitcherLine;
  const pos = 'pos' in line ? batt.pos : '';
  const sub = 'slot' in line ? batt.sub : 0;
  const isSub = sub > 0;
  return (
    <th
      scope="row"
      data-sub={isSub ? String(sub) : undefined}
      className={`sticky left-0 z-10 h-12 py-2.5 text-left align-middle font-normal whitespace-nowrap sticky-col-edge border-b ${PLAYER_TH_PAD} ${PLAYER_COL} ${
        highlight ? 'border-gold/30 bg-row-hi' : 'border-line/50 bg-card'
      }`}
    >
      <span className="flex items-center gap-1 overflow-hidden">
        {'slot' in line ? (
          isSub ? (
            <SubArrow slot={batt.slot} />
          ) : (
            <span className="flex w-[26px] shrink-0 items-baseline font-mono text-[12px] font-bold leading-none text-ink-3 tabular-nums">
              {batt.slot}
            </span>
          )
        ) : (
          <span className="flex w-[26px] shrink-0 items-baseline gap-0 font-mono text-[12px] font-bold leading-none text-ink-3 tabular-nums">
            <span>{pich.starter ? '선발' : '구원'}</span>
          </span>
        )}
        {line.pid ? (
          <button
            type="button"
            data-testid="boxscore-player"
            data-pid={line.pid}
            onClick={() => onOpenPlayer(line.pid)}
            aria-label={`${line.name} 프로필 보기`}
            className={`inline-flex min-h-[36px] min-w-0 items-center gap-1 rounded-md text-xs font-bold underline decoration-line/70 underline-offset-2 hover:text-gold-soft hover:decoration-gold/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60 cursor-pointer ${
              highlight ? 'text-gold-soft' : 'text-slate-100'
            }`}
          >
            <span className="truncate">{line.name}</span>
            {line.num && (
              <span className="shrink-0 font-mono text-[12px] font-semibold text-ink-3">#{line.num}</span>
            )}
          </button>
        ) : (
          <span className={`truncate text-xs font-bold ${highlight ? 'text-gold-soft' : 'text-slate-100'}`}>
            {line.name}
          </span>
        )}
        {isSub ? (
          <SubBadge pos={pos} />
        ) : pos ? (
          <span className="shrink-0 rounded border border-line/70 px-1 text-[12px] leading-snug text-ink-3">
            {pos}
          </span>
        ) : null}
      </span>
    </th>
  );
}

function BattingTable({
  lines,
  teamName,
  cumulativeAvg,
  highlightPlayerId,
  onOpenPlayer
}: {
  lines: BatterLine[];
  teamName: string;
  /** player_id → 그 경기 종료 시점까지의 누적 타율 (없으면 `—`) */
  cumulativeAvg?: Map<string, number> | null;
  highlightPlayerId?: string;
  onOpenPlayer: (id: string) => void;
}) {
  const totals = sumBatterLines(lines);
  return (
    <ScrollWrap testId="boxscore-bat" dep={lines.length}>
      <table
        data-testid="boxscore-bat-table"
        className="w-full min-w-max border-separate border-spacing-0 text-xs tabular-nums"
      >
        <caption className="sr-only">
          {teamName} 타자 박스스코어 — 타수 안타 홈런 타점 득점 볼넷 삼진 도루 사구 타석 타율
        </caption>
        <thead>
          <tr>
            <HeadCell sticky>선수</HeadCell>
            <HeadCell>타수</HeadCell>
            <HeadCell>안타</HeadCell>
            <HeadCell>홈런</HeadCell>
            <HeadCell>타점</HeadCell>
            <HeadCell>득점</HeadCell>
            <HeadCell>볼넷</HeadCell>
            <HeadCell>삼진</HeadCell>
            <HeadCell>도루</HeadCell>
            <HeadCell>사구</HeadCell>
            <HeadCell>타석</HeadCell>
            <HeadCell title="해당 경기까지의 시즌 누적 타율">타율</HeadCell>
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 ? (
            <tr>
              <td colSpan={12} className="px-3 py-4 text-center text-xs text-ink-2">
                타자 기록이 없어요.
              </td>
            </tr>
          ) : (
            lines.map((l, idx) => {
              const small = isSmallSampleBatter(l);
              const highlight = Boolean(highlightPlayerId && l.pid === highlightPlayerId);
              const avg = cumulativeAvg && l.pid ? cumulativeAvg.get(l.pid) : undefined;
              return (
                <tr
                  key={`${l.pid}-${l.slot}-${l.sub}-${idx}`}
                  data-testid="boxscore-bat-row"
                  data-pid={l.pid}
                  data-small={small ? '1' : '0'}
                  data-highlight={highlight ? '1' : undefined}
                  className="outline-none"
                >
                  <PlayerCell line={l} highlight={highlight} onOpenPlayer={onOpenPlayer} />
                  <NumCell value={l.ab} highlight={highlight} />
                  <NumCell value={l.h} highlight={highlight} />
                  <NumCell value={l.hr} highlight={highlight} />
                  <NumCell value={l.rbi} highlight={highlight} />
                  <NumCell value={l.r} highlight={highlight} />
                  <NumCell value={l.bb} highlight={highlight} />
                  <NumCell value={l.so} highlight={highlight} />
                  <NumCell value={l.sb} highlight={highlight} />
                  <NumCell value={l.hbp} highlight={highlight} />
                  <NumCell value={l.pa} highlight={highlight} />
                  <AvgCell value={formatSeasonAvg(avg)} highlight={highlight} />
                </tr>
              );
            })
          )}
        </tbody>
        {lines.length > 0 && (
          <tfoot>
            <tr data-testid="boxscore-bat-total">
              <th
                scope="row"
                className={`sticky left-0 z-10 h-12 border-t-2 border-gold/40 bg-card-2 px-2 py-2.5 text-left align-middle text-xs font-black text-gold-soft whitespace-nowrap sticky-col-edge ${PLAYER_COL}`}
              >
                합계
              </th>
              <NumCell value={totals.ab} total />
              <NumCell value={totals.h} total />
              <NumCell value={totals.hr} total />
              <NumCell value={totals.rbi} total />
              <NumCell value={totals.r} total />
              <NumCell value={totals.bb} total />
              <NumCell value={totals.so} total />
              <NumCell value={totals.sb} total />
              <NumCell value={totals.hbp} total />
              <NumCell value={totals.pa} total />
              <AvgCell value="—" total />
            </tr>
          </tfoot>
        )}
      </table>
    </ScrollWrap>
  );
}

function PitchingTable({
  lines,
  teamName,
  highlightPlayerId,
  onOpenPlayer
}: {
  lines: PitcherLine[];
  teamName: string;
  highlightPlayerId?: string;
  onOpenPlayer: (id: string) => void;
}) {
  const totals = sumPitcherLines(lines);
  const dash = (v: number | null) => (v == null ? '—' : v);
  return (
    <ScrollWrap testId="boxscore-pit" dep={lines.length}>
      <table
        data-testid="boxscore-pit-table"
        className="w-full min-w-max border-separate border-spacing-0 text-xs tabular-nums"
      >
        <caption className="sr-only">
          {teamName} 투수 박스스코어 — 이닝 피안타 실점 자책 볼넷 탈삼진 투구수 결정
        </caption>
        <thead>
          <tr>
            <HeadCell sticky>선수</HeadCell>
            <HeadCell>이닝</HeadCell>
            <HeadCell>피안타</HeadCell>
            <HeadCell>실점</HeadCell>
            <HeadCell>자책</HeadCell>
            <HeadCell>볼넷</HeadCell>
            <HeadCell>탈삼진</HeadCell>
            <HeadCell>투구수</HeadCell>
            <HeadCell>결정</HeadCell>
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 ? (
            <tr>
              <td colSpan={9} className="px-3 py-4 text-center text-xs text-ink-2">
                투수 기록이 없어요.
              </td>
            </tr>
          ) : (
            lines.map((l, idx) => {
              const small = isSmallSamplePitcher(l);
              const highlight = Boolean(highlightPlayerId && l.pid === highlightPlayerId);
              return (
                <tr
                  key={`${l.pid}-${l.order}-${idx}`}
                  data-testid="boxscore-pit-row"
                  data-pid={l.pid}
                  data-small={small ? '1' : '0'}
                  data-highlight={highlight ? '1' : undefined}
                  className="outline-none"
                >
                  <PlayerCell line={l} highlight={highlight} onOpenPlayer={onOpenPlayer} />
                  <NumCell value={`${l.ipText}이닝`} highlight={highlight} />
                  <NumCell value={dash(l.h)} highlight={highlight} />
                  <NumCell value={dash(l.r)} highlight={highlight} />
                  <NumCell value={dash(l.er)} highlight={highlight} />
                  <NumCell value={dash(l.bb)} highlight={highlight} />
                  <NumCell value={dash(l.so)} highlight={highlight} />
                  <NumCell value={dash(l.np)} highlight={highlight} />
                  <td
                    className={`h-12 border-b border-line/50 px-2 py-2.5 text-center align-middle whitespace-nowrap ${NUM_COL} ${
                      highlight ? 'bg-row-hi' : 'bg-card'
                    }`}
                  >
                    {l.dec ? <ResultChip res={l.dec} /> : <span className="text-ink-3">—</span>}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
        {lines.length > 0 && (
          <tfoot>
            <tr data-testid="boxscore-pit-total">
              <th
                scope="row"
                className={`sticky left-0 z-10 h-12 border-t-2 border-gold/40 bg-card-2 px-2 py-2.5 text-left align-middle text-xs font-black text-gold-soft whitespace-nowrap sticky-col-edge ${PLAYER_COL}`}
              >
                합계
              </th>
              <NumCell value={`${totals.ipText}이닝`} total />
              <NumCell value={totals.h} total />
              <NumCell value={totals.r} total />
              <NumCell value={totals.er} total />
              <NumCell value={totals.bb} total />
              <NumCell value={totals.so} total />
              <NumCell value={totals.np == null ? '—' : totals.np} total />
              <td className="h-12 border-t-2 border-gold/40 bg-card-2 px-2 py-2.5 text-center align-middle text-ink-3 whitespace-nowrap min-w-[42px]">
                —
              </td>
            </tr>
          </tfoot>
        )}
      </table>
    </ScrollWrap>
  );
}

// 이닝 점수표 — 360px 에서도 5~7이닝 + R H E 가 한 화면에 들어오도록 셀을 조립한다(2026-12-31).
//   · 이닝표 안의 배지는 「원정」/「홈」으로 줄이고(상단 스코어보드는 3루(원정) · 1루(홈) 그대로),
//     숫자 셀은 min-w 22px · px-1 — 이닝 숫자 뒤 E 가 빡빡하거나 불필요한 가로 스크롤이 생기지 않게.
const LS_NUM_TH = 'sticky top-0 z-20 h-9 min-w-[22px] bg-card-2 px-1 py-1.5 text-center align-middle text-[12px] font-bold text-ink-3 whitespace-nowrap';
const LS_NUM_TD = 'h-11 min-w-[22px] px-1 text-center font-mono text-xs tabular-nums';

function LinescoreTable({ box }: { box: GameBoxscore }) {
  const { game } = box;
  const hasInnings = game.awayInnings.length > 0 || game.homeInnings.length > 0;
  const cols = hasInnings ? inningColumns(game) : 0;
  const winner = winnerSide(game);
  const rows: { side: GameSide; name: string; inn: (number | null)[]; r: number | null; h: number; e: number | null }[] = [
    { side: 'away', name: game.away, inn: game.awayInnings, r: game.awayScore, h: teamHits(box, 'away'), e: game.awayE },
    { side: 'home', name: game.home, inn: game.homeInnings, r: game.homeScore, h: teamHits(box, 'home'), e: game.homeE }
  ];
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <table
        data-testid="boxscore-linescore"
        className="w-full min-w-max border-separate border-spacing-0 text-xs tabular-nums"
      >
        <caption className="sr-only">
          {fullDateText(game.date)} {game.away} vs {game.home} 이닝별 라인스코어 — R H E
        </caption>
        <thead>
          <tr>
            <th
              scope="col"
              className="sticky top-0 left-0 z-30 h-9 bg-card-2 px-1.5 py-1.5 text-left align-middle text-[12px] font-bold text-ink-3 whitespace-nowrap sticky-col-edge"
            >
              팀
            </th>
            {Array.from({ length: cols }, (_, i) => (
              <th key={i} scope="col" className={LS_NUM_TH}>
                {i + 1}
              </th>
            ))}
            <th scope="col" className={LS_NUM_TH}>
              R
            </th>
            <th scope="col" className={LS_NUM_TH}>
              H
            </th>
            <th scope="col" className={LS_NUM_TH}>
              E
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const isWinner = winner === row.side;
            return (
              <tr key={row.side} data-testid={`boxscore-linescore-${row.side}`} className="border-t border-line/50">
                <th
                  scope="row"
                  title={`${DUGOUT[row.side]} ${row.name}`}
                  className={`sticky left-0 z-10 h-11 bg-card px-1.5 py-1 text-left align-middle whitespace-nowrap sticky-col-edge ${
                    isWinner ? 'text-gold-soft' : 'text-slate-100'
                  }`}
                >
                  <span className="inline-flex items-center gap-1">
                    <span className="shrink-0 rounded border border-line/70 px-1 text-[12px] font-bold leading-snug text-ink-2">
                      {row.side === 'away' ? '원정' : '홈'}
                    </span>
                    <span className="max-w-[56px] truncate text-[12px] font-bold sm:max-w-[220px]">{row.name}</span>
                  </span>
                </th>
                {Array.from({ length: cols }, (_, i) => {
                  const v = row.inn[i];
                  return (
                    <td
                      key={i}
                      className={`${LS_NUM_TD} ${v == null ? 'text-ink-3' : 'text-slate-100'}`}
                    >
                      {v == null ? '–' : v}
                    </td>
                  );
                })}
                <td
                  className={`${LS_NUM_TD} text-sm font-black ${
                    isWinner ? 'text-gold-soft' : 'text-slate-100'
                  }`}
                >
                  {row.r == null ? '—' : row.r}
                </td>
                <td className={`${LS_NUM_TD} font-semibold text-slate-100`}>{row.h}</td>
                <td className={`${LS_NUM_TD} font-semibold text-slate-100`}>{row.e == null ? '—' : row.e}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 시트 내부 — 상태별 표시는 부모가 결정한다. SSR 테스트용으로도 export. */
export function BoxscoreContent({
  box,
  cumulativeAvg,
  highlightPlayerId,
  onOpenPlayer
}: {
  box: GameBoxscore;
  /** player_id → 그 경기 종료 시점까지의 누적 타율 (없으면 `—`) */
  cumulativeAvg?: Map<string, number> | null;
  highlightPlayerId?: string;
  onOpenPlayer: (id: string) => void;
}) {
  const { game } = box;
  const winner = winnerSide(game);
  const hasAnyRows = box.awayBat.length + box.homeBat.length + box.awayPit.length + box.homePit.length > 0;

  // 기본 선택 — 게임로그에서 눌러 들어온 선수의 팀·기록 종류
  const initial = useMemo(() => {
    if (highlightPlayerId) {
      const hitBat = [...box.awayBat, ...box.homeBat].find((l) => l.pid === highlightPlayerId);
      if (hitBat) return { team: hitBat.side, cat: 'bat' as const };
      const hitPit = [...box.awayPit, ...box.homePit].find((l) => l.pid === highlightPlayerId);
      if (hitPit) return { team: hitPit.side, cat: 'pit' as const };
    }
    return { team: 'away' as GameSide, cat: 'bat' as 'bat' | 'pit' };
  }, [box, highlightPlayerId]);
  const [team, setTeam] = useState<GameSide>(initial.team);
  const [cat, setCat] = useState<'bat' | 'pit'>(initial.cat);
  useEffect(() => {
    setTeam(initial.team);
    setCat(initial.cat);
  }, [initial.team, initial.cat]);

  const batLines = team === 'away' ? box.awayBat : box.homeBat;
  const pitLines = team === 'away' ? box.awayPit : box.homePit;
  const teamName = team === 'away' ? game.away : game.home;

  return (
    <div className="space-y-3.5">
      {/* 최종 스코어 — 3열 대칭(팀 | 점수 | 팀) · 위=팀명(중앙 정렬) · 가운데 `7 : 13` 크게 */}
      <div
        data-testid="boxscore-scoreboard"
        className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2 rounded-2xl border border-line/70 bg-card-2/60 px-3 py-3"
      >
        <div className="flex min-w-0 flex-col items-center text-center">
          <span className="inline-flex items-center rounded-md border border-sky-400/35 bg-sky-500/12 px-1.5 py-0.5 text-[12px] font-bold leading-none whitespace-nowrap text-sky-200">
            {DUGOUT.away}
          </span>
          <p
            title={game.away}
            className={`mt-1.5 w-full truncate text-[13px] font-extrabold leading-snug sm:text-sm ${
              winner === 'away' ? 'text-gold-soft' : 'text-white'
            }`}
          >
            {game.away}
          </p>
        </div>
        <div
          data-testid="boxscore-score"
          className="flex items-center justify-center gap-1 font-mono font-black leading-none tabular-nums"
        >
          <span
            data-testid="boxscore-score-away"
            className={`text-3xl sm:text-4xl ${winner === 'away' ? 'text-gold-soft' : 'text-slate-100'}`}
          >
            {game.awayScore == null ? '—' : game.awayScore}
          </span>
          <span aria-hidden="true" className="text-xl text-ink-3 sm:text-2xl">
            :
          </span>
          <span
            data-testid="boxscore-score-home"
            className={`text-3xl sm:text-4xl ${winner === 'home' ? 'text-gold-soft' : 'text-slate-100'}`}
          >
            {game.homeScore == null ? '—' : game.homeScore}
          </span>
        </div>
        <div className="flex min-w-0 flex-col items-center text-center">
          <span className="inline-flex items-center rounded-md border border-gold/35 bg-gold/12 px-1.5 py-0.5 text-[12px] font-bold leading-none whitespace-nowrap text-gold-soft">
            {DUGOUT.home}
          </span>
          <p
            title={game.home}
            className={`mt-1.5 w-full truncate text-[13px] font-extrabold leading-snug sm:text-sm ${
              winner === 'home' ? 'text-gold-soft' : 'text-white'
            }`}
          >
            {game.home}
          </p>
        </div>
      </div>

      <LinescoreTable box={box} />

      {!hasAnyRows ? (
        <p
          data-testid="boxscore-empty"
          className="rounded-xl border border-line/70 bg-card-2/40 px-3 py-5 text-center text-xs text-ink-2 break-keep"
        >
          이 경기는 선수 박스스코어가 없어요. <span className="text-ink-3">(몰수 경기 · 기록 미입력)</span>
        </p>
      ) : (
        <>
          {/* 기록 종류(타자|투수) · 팀 선택 */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="기록 종류"
              className="grid w-full grid-cols-2 gap-1 rounded-xl border border-line/70 bg-card-2/70 p-1 sm:w-56"
            >
              {(
                [
                  ['bat', '타자'],
                  ['pit', '투수']
                ] as const
              ).map(([id, label]) => {
                const active = cat === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    id={`boxscore-cat-${id}`}
                    data-testid={`boxscore-cat-${id}`}
                    aria-selected={active}
                    onClick={() => setCat(id)}
                    className={`h-11 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                      active
                        ? 'bg-gold text-slate-950'
                        : 'text-ink-2 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div
              role="tablist"
              aria-label="팀 선택"
              className="grid w-full grid-cols-2 gap-1 rounded-xl border border-line/70 bg-card-2/70 p-1 sm:w-auto sm:min-w-[260px] sm:flex-1"
            >
              {(['away', 'home'] as GameSide[]).map((side) => {
                const active = team === side;
                const name = side === 'away' ? game.away : game.home;
                return (
                  <button
                    key={side}
                    type="button"
                    role="tab"
                    id={`boxscore-team-${side}`}
                    data-testid={`boxscore-team-${side}`}
                    aria-selected={active}
                    title={`${DUGOUT[side]} ${name}`}
                    onClick={() => setTeam(side)}
                    className={`flex h-11 min-w-0 items-center justify-center gap-1 rounded-lg px-2 text-xs font-extrabold transition-colors cursor-pointer ${
                      active
                        ? 'bg-white/[0.10] text-white ring-1 ring-gold/45'
                        : 'text-ink-2 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <span className="shrink-0 text-[12px] font-bold text-ink-3">
                      {side === 'away' ? '원정' : '홈'}
                    </span>
                    <span className="min-w-0 truncate">{name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div data-testid="boxscore-table-wrap" className="rounded-xl border border-line/70 bg-card overflow-hidden p-2 sm:p-3">
            {cat === 'bat' ? (
              <BattingTable
                key={`bat-${team}`}
                lines={batLines}
                teamName={teamName}
                cumulativeAvg={cumulativeAvg}
                highlightPlayerId={highlightPlayerId}
                onOpenPlayer={onOpenPlayer}
              />
            ) : (
              <PitchingTable
                key={`pit-${team}`}
                lines={pitLines}
                teamName={teamName}
                highlightPlayerId={highlightPlayerId}
                onOpenPlayer={onOpenPlayer}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default function GameBoxscoreSheet({
  season,
  gameId,
  highlightPlayerId,
  onClose,
  onOpenPlayer
}: GameBoxscoreSheetProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useDialogA11y(true, onClose, panelRef);

  const [file, setFile] = useState<GameBoxscoresFile | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setStatus('loading');
    setFile(null);
    loadGameBoxscoresSeason<GameBoxscoresFile>(season)
      .then((data) => {
        if (!alive) return;
        if (data && Array.isArray(data.games)) {
          setFile(data);
          setStatus('ready');
        } else {
          setStatus('error');
        }
      })
      .catch(() => {
        if (alive) setStatus('error');
      });
    return () => {
      alive = false;
    };
  }, [season, attempt]);

  const box = useMemo(() => {
    if (!file) return null;
    return getGameBoxscore(decodeGameBoxscores(file), gameId);
  }, [file, gameId]);

  // 타자 표 「타율」 — 이미 로드된 박스스코어 샤드 전체 경기를 시간순으로 누적해 그 경기 종료 시점 타율을 구한다(추가 요청 0).
  const cumulativeAvg = useMemo(() => {
    if (!file || !box) return null;
    return buildCumulativeAvgMap(file, gameId);
  }, [file, box, gameId]);

  const gameForHeader = box?.game || null;
  const titleMeta = gameForHeader
    ? `${fullDateText(gameForHeader.date)}${gameForHeader.time ? ` ${gameForHeader.time}` : ''} · ${
        gameForHeader.stadium
      } · ${gameForHeader.league}`
    : `${season} 시즌 경기`;

  const content = (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center overflow-y-auto overscroll-contain bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-5 wgg-fade-in"
      onClick={onClose}
      data-testid="boxscore-sheet-overlay"
    >
      <div
        ref={panelRef}
        id="game-boxscore-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="game-boxscore-sheet-title"
        tabIndex={-1}
        data-testid="boxscore-sheet"
        className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-gold/20 bg-card shadow-2xl outline-none sm:max-h-[88dvh] sm:rounded-2xl wgg-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="flex items-start justify-between gap-2 border-b border-line bg-gradient-to-b from-gold/[0.09] to-transparent px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 id="game-boxscore-sheet-title" className="text-base font-black tracking-tight text-white sm:text-lg">
                박스스코어
              </h2>
              {gameForHeader && (
                <span
                  data-testid="boxscore-status-badge"
                  className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[12px] font-extrabold leading-none ring-1 ${
                    gameForHeader.forfeit
                      ? 'bg-amber-400/15 text-amber-200 ring-amber-400/40'
                      : 'bg-white/[0.06] text-ink-2 ring-white/10'
                  }`}
                >
                  {gameForHeader.forfeit ? '몰수' : '종료'}
                </span>
              )}
            </div>
            <p data-testid="boxscore-meta" className="mt-0.5 text-[12px] leading-snug text-ink-2 break-keep">
              {titleMeta}
            </p>
          </div>
          <button
            type="button"
            data-testid="boxscore-close"
            onClick={onClose}
            aria-label="박스스코어 닫기"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-2 transition-colors hover:bg-white/[0.07] hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* 본문 */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3.5 sm:px-5">
          {status === 'loading' && (
            <div data-testid="boxscore-loading" aria-busy="true" className="space-y-3">
              <SkeletonStatus text="박스스코어를 불러오는 중..." />
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-2xl border border-line/70 bg-card-2/60 px-3 py-4">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-4 w-3" />
                <Skeleton className="h-14 w-full" />
              </div>
              <Skeleton className="h-20 w-full" />
              <div className="rounded-xl border border-line/70 bg-card-2/40 p-3 space-y-2.5">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} className="h-4 w-full" />
                ))}
              </div>
            </div>
          )}

          {status === 'error' && (
            <div
              data-testid="boxscore-error"
              role="alert"
              className="rounded-xl border border-rose-400/30 bg-rose-500/[0.07] px-3 py-4 text-center space-y-2.5"
            >
              <p className="text-xs font-semibold text-rose-200 break-keep">박스스코어를 불러오지 못했어요.</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  data-testid="boxscore-retry"
                  onClick={() => setAttempt((n) => n + 1)}
                  className="h-11 px-4 rounded-xl bg-gold text-slate-950 text-xs font-extrabold hover:brightness-105 cursor-pointer"
                >
                  다시 시도
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-11 px-4 rounded-xl border border-line/70 bg-card-2/70 text-xs font-bold text-slate-100 hover:bg-white/[0.08] cursor-pointer"
                >
                  닫기
                </button>
              </div>
            </div>
          )}

          {status === 'ready' && !box && (
            <div
              data-testid="boxscore-empty"
              role="status"
              className="rounded-xl border border-line/70 bg-card-2/40 px-3 py-6 text-center space-y-2.5"
            >
              <p className="text-sm font-bold text-slate-100">경기 정보를 찾을 수 없어요.</p>
              <p className="text-xs text-ink-2 break-keep">주소의 경기 번호가 이 시즌 박스스코어에 없습니다.</p>
              <button
                type="button"
                onClick={onClose}
                className="h-11 px-4 rounded-xl border border-line/70 bg-card-2/70 text-xs font-bold text-slate-100 hover:bg-white/[0.08] cursor-pointer"
              >
                닫기
              </button>
            </div>
          )}

          {status === 'ready' && box && (
            <BoxscoreContent
              box={box}
              cumulativeAvg={cumulativeAvg}
              highlightPlayerId={highlightPlayerId}
              onOpenPlayer={onOpenPlayer}
            />
          )}
        </div>

        {/* 푸터 */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line/70 bg-card-2/40 px-4 py-2.5 sm:px-5">
          <p className="text-[12px] text-ink-3 leading-relaxed break-keep">
            출처: 게임원 공식 박스스코어 · 점수는 팀 순 · 이닝은 야구 표기(0~2)
          </p>
          <button
            type="button"
            onClick={() => openFeedbackModal()}
            className="text-[12px] font-bold text-brand-soft underline underline-offset-2 decoration-brand/70 hover:text-white cursor-pointer"
          >
            기록 정정·의견
          </button>
        </div>
      </div>
    </div>
  );

  // 프로필 루트(relative isolate) 안은 새 스택 컨텍스트라 하단 내비(z-40) 아래로 가려질 수 있다 —
  // body 포털로 띄워 시트(z-[90])가 항상 최상단에 오게 한다.
  if (typeof document === 'undefined') return null;
  return createPortal(content, document.body);
}
