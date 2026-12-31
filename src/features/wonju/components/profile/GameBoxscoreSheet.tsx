import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { loadGameBoxscoresSeason } from '../../dataClient';
import {
  decodeGameBoxscores,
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

function NumCell({ value, dim = false }: { value: number | string; dim?: boolean }) {
  return (
    <td
      className={`h-11 px-2 text-center font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
        dim ? 'text-ink-3' : 'text-slate-100'
      }`}
    >
      {value}
    </td>
  );
}

function HeadCell({ children, sticky = false }: { children: React.ReactNode; sticky?: boolean }) {
  return (
    <th
      scope="col"
      className={`sticky top-0 z-10 h-9 bg-card-2 px-2 text-center text-[12px] font-bold text-ink-3 whitespace-nowrap ${
        sticky ? 'left-0 z-20 text-left' : ''
      }`}
    >
      {children}
    </th>
  );
}

function PlayerCell({
  line,
  highlight,
  small,
  onOpenPlayer,
  tag
}: {
  line: BatterLine | PitcherLine;
  highlight: boolean;
  small: boolean;
  onOpenPlayer: (id: string) => void;
  tag?: React.ReactNode;
}) {
  const batt = line as BatterLine;
  const pich = line as PitcherLine;
  const pos = 'pos' in line ? batt.pos : '';
  return (
    <th
      scope="row"
      className={`sticky left-0 z-10 h-11 px-2 text-left font-normal whitespace-nowrap ${
        highlight ? 'bg-gold/[0.10]' : 'bg-card'
      }`}
    >
      <span className="flex items-center gap-1.5">
        {'slot' in line ? (
          <span className="w-4 shrink-0 font-mono text-[12px] font-bold text-ink-3 tabular-nums">
            {batt.slot}
            {batt.sub > 0 ? <span className="ml-0.5 text-[12px] text-ink-3">교</span> : null}
          </span>
        ) : (
          <span className="shrink-0 font-mono text-[12px] font-bold text-ink-3 tabular-nums">
            {pich.starter ? '선발' : '구원'}
          </span>
        )}
        {line.pid ? (
          <button
            type="button"
            data-testid="boxscore-player"
            data-pid={line.pid}
            onClick={() => onOpenPlayer(line.pid)}
            aria-label={`${line.name} 프로필 보기`}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-md text-xs font-bold text-slate-100 underline decoration-line/70 underline-offset-2 hover:text-gold-soft hover:decoration-gold/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60 cursor-pointer"
          >
            <span>{line.name}</span>
            {line.num && <span className="font-mono text-[12px] font-semibold text-ink-3">#{line.num}</span>}
          </button>
        ) : (
          <span className="text-xs font-bold text-slate-100">{line.name}</span>
        )}
        {pos && <span className="rounded border border-line/70 px-1 text-[12px] text-ink-3">{pos}</span>}
        {tag}
        {small && <span className="text-[12px] font-semibold text-ink-3 whitespace-nowrap">표본 적음</span>}
      </span>
    </th>
  );
}

function BattingTable({
  lines,
  teamName,
  highlightPlayerId,
  onOpenPlayer
}: {
  lines: BatterLine[];
  teamName: string;
  highlightPlayerId?: string;
  onOpenPlayer: (id: string) => void;
}) {
  const totals = sumBatterLines(lines);
  const hasSmall = lines.some(isSmallSampleBatter);
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" data-testid="boxscore-bat-scroll">
      <table
        data-testid="boxscore-bat-table"
        className="w-full min-w-max border-separate border-spacing-0 text-xs tabular-nums"
      >
        <caption className="sr-only">
          {teamName} 타자 박스스코어 — 타수 타석 안타 홈런 타점 득점 볼넷 삼진 도루 사구
        </caption>
        <thead>
          <tr>
            <HeadCell sticky>선수</HeadCell>
            <HeadCell>타수</HeadCell>
            <HeadCell>타석</HeadCell>
            <HeadCell>안타</HeadCell>
            <HeadCell>홈런</HeadCell>
            <HeadCell>타점</HeadCell>
            <HeadCell>득점</HeadCell>
            <HeadCell>볼넷</HeadCell>
            <HeadCell>삼진</HeadCell>
            <HeadCell>도루</HeadCell>
            <HeadCell>사구</HeadCell>
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 ? (
            <tr>
              <td colSpan={11} className="px-3 py-4 text-center text-xs text-ink-2">
                타자 기록이 없어요.
              </td>
            </tr>
          ) : (
            lines.map((l, idx) => {
              const small = isSmallSampleBatter(l);
              return (
                <tr
                  key={`${l.pid}-${l.slot}-${l.sub}-${idx}`}
                  data-testid="boxscore-bat-row"
                  data-pid={l.pid}
                  data-small={small ? '1' : '0'}
                  className={`border-t border-line/50 ${l.pid === highlightPlayerId ? 'outline-none' : ''}`}
                >
                  <PlayerCell
                    line={l}
                    highlight={Boolean(highlightPlayerId && l.pid === highlightPlayerId)}
                    small={small}
                    onOpenPlayer={onOpenPlayer}
                  />
                  <NumCell value={l.ab} dim={small} />
                  <NumCell value={l.pa} dim={small} />
                  <NumCell value={l.h} dim={small} />
                  <NumCell value={l.hr} dim={small} />
                  <NumCell value={l.rbi} dim={small} />
                  <NumCell value={l.r} dim={small} />
                  <NumCell value={l.bb} dim={small} />
                  <NumCell value={l.so} dim={small} />
                  <NumCell value={l.sb} dim={small} />
                  <NumCell value={l.hbp} dim={small} />
                </tr>
              );
            })
          )}
        </tbody>
        {lines.length > 0 && (
          <tfoot>
            <tr data-testid="boxscore-bat-total" className="border-t-2 border-gold/40">
              <th
                scope="row"
                className="sticky left-0 z-10 h-11 bg-card px-2 text-left text-xs font-black text-gold-soft whitespace-nowrap"
              >
                합계 {hasSmall ? <span className="text-[12px] font-semibold text-ink-3">(표본 적음 포함)</span> : null}
              </th>
              <NumCell value={totals.ab} />
              <NumCell value={totals.pa} />
              <NumCell value={totals.h} />
              <NumCell value={totals.hr} />
              <NumCell value={totals.rbi} />
              <NumCell value={totals.r} />
              <NumCell value={totals.bb} />
              <NumCell value={totals.so} />
              <NumCell value={totals.sb} />
              <NumCell value={totals.hbp} />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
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
  const hasSmall = lines.some(isSmallSamplePitcher);
  const dash = (v: number | null) => (v == null ? '—' : v);
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" data-testid="boxscore-pit-scroll">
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
              return (
                <tr
                  key={`${l.pid}-${l.order}-${idx}`}
                  data-testid="boxscore-pit-row"
                  data-pid={l.pid}
                  data-small={small ? '1' : '0'}
                  className="border-t border-line/50"
                >
                  <PlayerCell
                    line={l}
                    highlight={Boolean(highlightPlayerId && l.pid === highlightPlayerId)}
                    small={small}
                    onOpenPlayer={onOpenPlayer}
                  />
                  <NumCell value={`${l.ipText}이닝`} dim={small} />
                  <NumCell value={dash(l.h)} dim={small} />
                  <NumCell value={dash(l.r)} dim={small} />
                  <NumCell value={dash(l.er)} dim={small} />
                  <NumCell value={dash(l.bb)} dim={small} />
                  <NumCell value={dash(l.so)} dim={small} />
                  <NumCell value={dash(l.np)} dim={small} />
                  <td className="h-11 px-2 text-center whitespace-nowrap">
                    {l.dec ? <ResultChip res={l.dec} /> : <span className="text-ink-3">—</span>}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
        {lines.length > 0 && (
          <tfoot>
            <tr data-testid="boxscore-pit-total" className="border-t-2 border-gold/40">
              <th
                scope="row"
                className="sticky left-0 z-10 h-11 bg-card px-2 text-left text-xs font-black text-gold-soft whitespace-nowrap"
              >
                합계
              </th>
              <NumCell value={`${totals.ipText}이닝`} />
              <NumCell value={totals.h} />
              <NumCell value={totals.r} />
              <NumCell value={totals.er} />
              <NumCell value={totals.bb} />
              <NumCell value={totals.so} />
              <NumCell value={totals.np == null ? '—' : totals.np} />
              <td className="h-11 px-2 text-center text-ink-3">—</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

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
            <HeadCell sticky>팀</HeadCell>
            {Array.from({ length: cols }, (_, i) => (
              <HeadCell key={i}>{i + 1}</HeadCell>
            ))}
            <HeadCell>R</HeadCell>
            <HeadCell>H</HeadCell>
            <HeadCell>E</HeadCell>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const isWinner = winner === row.side;
            return (
              <tr key={row.side} data-testid={`boxscore-linescore-${row.side}`} className="border-t border-line/50">
                <th
                  scope="row"
                  className={`sticky left-0 z-10 h-11 bg-card px-2 text-left whitespace-nowrap ${
                    isWinner ? 'text-gold-soft' : 'text-slate-100'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <span className="rounded border border-line/70 px-1 text-[12px] font-bold text-ink-2">
                      {DUGOUT[row.side]}
                    </span>
                    <span className="max-w-[128px] truncate text-xs font-bold sm:max-w-[220px]">{row.name}</span>
                  </span>
                </th>
                {Array.from({ length: cols }, (_, i) => {
                  const v = row.inn[i];
                  return (
                    <td
                      key={i}
                      className={`h-11 px-2 text-center font-mono text-xs tabular-nums ${
                        v == null ? 'text-ink-3' : 'text-slate-100'
                      }`}
                    >
                      {v == null ? '–' : v}
                    </td>
                  );
                })}
                <td
                  className={`h-11 px-2 text-center font-mono text-sm font-black tabular-nums ${
                    isWinner ? 'text-gold-soft' : 'text-slate-100'
                  }`}
                >
                  {row.r == null ? '—' : row.r}
                </td>
                <td className="h-11 px-2 text-center font-mono text-xs font-semibold tabular-nums text-slate-100">
                  {row.h}
                </td>
                <td className="h-11 px-2 text-center font-mono text-xs font-semibold tabular-nums text-slate-100">
                  {row.e == null ? '—' : row.e}
                </td>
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
  highlightPlayerId,
  onOpenPlayer
}: {
  box: GameBoxscore;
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
  const hasSmall =
    cat === 'bat'
      ? batLines.some(isSmallSampleBatter)
      : pitLines.some(isSmallSamplePitcher);

  return (
    <div className="space-y-3.5">
      {/* 최종 스코어 — 원정(초공)=3루 · 홈(말공)=1루 */}
      <div
        data-testid="boxscore-scoreboard"
        className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-2xl border border-line/70 bg-card-2/60 px-3 py-3"
      >
        <div className="min-w-0 text-left">
          <div className="flex justify-start">
            <span className="inline-flex items-center rounded-md border border-sky-400/35 bg-sky-500/12 px-1.5 py-0.5 text-[12px] font-bold leading-none text-sky-200">
              {DUGOUT.away}
            </span>
          </div>
          <p
            className={`mt-1.5 text-sm font-extrabold leading-snug break-words ${
              winner === 'away' ? 'text-gold-soft' : 'text-white'
            }`}
          >
            {game.away}
          </p>
          <p
            data-testid="boxscore-score-away"
            className={`mt-0.5 font-mono text-3xl font-black tabular-nums leading-none ${
              winner === 'away' ? 'text-gold-soft' : 'text-slate-100'
            }`}
          >
            {game.awayScore == null ? '—' : game.awayScore}
          </p>
        </div>
        <span aria-hidden="true" className="text-lg font-black text-ink-3">
          :
        </span>
        <div className="min-w-0 text-right">
          <div className="flex justify-end">
            <span className="inline-flex items-center rounded-md border border-gold/35 bg-gold/12 px-1.5 py-0.5 text-[12px] font-bold leading-none text-gold-soft">
              {DUGOUT.home}
            </span>
          </div>
          <p
            className={`mt-1.5 text-sm font-extrabold leading-snug break-words ${
              winner === 'home' ? 'text-gold-soft' : 'text-white'
            }`}
          >
            {game.home}
          </p>
          <p
            data-testid="boxscore-score-home"
            className={`mt-0.5 font-mono text-3xl font-black tabular-nums leading-none ${
              winner === 'home' ? 'text-gold-soft' : 'text-slate-100'
            }`}
          >
            {game.homeScore == null ? '—' : game.homeScore}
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
                lines={batLines}
                teamName={teamName}
                highlightPlayerId={highlightPlayerId}
                onOpenPlayer={onOpenPlayer}
              />
            ) : (
              <PitchingTable
                lines={pitLines}
                teamName={teamName}
                highlightPlayerId={highlightPlayerId}
                onOpenPlayer={onOpenPlayer}
              />
            )}
          </div>

          {hasSmall && (
            <p data-testid="boxscore-small-sample" className="text-[12px] text-ink-3 leading-relaxed break-keep">
              표본 적음 = 타석 2 이하(타자) · 1이닝 미만(투수) — 참고용 수치입니다.
            </p>
          )}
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
            <BoxscoreContent box={box} highlightPlayerId={highlightPlayerId} onOpenPlayer={onOpenPlayer} />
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
