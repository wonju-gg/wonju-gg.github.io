import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, ListChecks } from 'lucide-react';
import { loadGameBoxscoresSeason } from '../../dataClient';
import {
  decodeGameBoxscores,
  getPlayerGameLog,
  MIN_BOXSCORE_SEASON,
  type GameBoxscoresFile,
  type PlayerGameLogEntry
} from '../../gameLog';
import { Skeleton, SkeletonStatus } from '../Skeleton';

// ============================================================================
// V3 E-02 — 프로필 「시즌 기록」 탭의 「경기별 로그 (게임로그)」 카드 (2026-12-31)
//   · 선택 시즌이 2026(또는 추후 경량 샤드가 있는 시즌 >= MIN_BOXSCORE_SEASON)일 때만 렌더한다.
//   · 데이터: games/boxscores_{연도}.json — 기록 탭을 실제로 열 때(이 카드가 마운트될 때) 1회 lazy 로드.
//   · 경기 행 클릭 → 상위(ProfileRecordsTab)가 박스스코어 시트(GameBoxscoreSheet)를 연다.
//   · 4대 상태: 로딩 스켈레톤 / 빈 상태 1줄 / 소표본 안내(해당 시만) / 오류 + 다시 시도.
//   · 절대 프로필 첫 진입(요약 탭) 청크·요청에 넣지 않는다 — ProfileRecordsTab lazy 청크 안 전용.
// ============================================================================

export type PlayerGameLogCardProps = {
  playerId: string;
  role: 'b' | 'p';
  /** 프로필 조회 기간(시즌) — YYYY 또는 ALL */
  season: string;
  onOpenGame: (gameId: number) => void;
};

const INITIAL_VISIBLE = 10;
const NUMBER_RE = /^\d{4}$/;

export function isGameLogSeason(season: string | null | undefined): boolean {
  const s = String(season || '');
  return NUMBER_RE.test(s) && Number(s) >= MIN_BOXSCORE_SEASON;
}

function resultTone(res: string): string {
  if (res === '승') return 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300';
  if (res === '패') return 'border-rose-400/40 bg-rose-500/15 text-rose-300';
  return 'border-line/80 bg-card-2/80 text-ink-2';
}

function Stat({ label, value, strong = false }: { label: string; value: string | number; strong?: boolean }) {
  return (
    <span className="whitespace-nowrap">
      <span className="text-ink-3">{label} </span>
      <span className={`font-mono font-bold tabular-nums ${strong ? 'text-white' : 'text-slate-200'}`}>
        {value}
      </span>
    </span>
  );
}

/** 경기 1행 — 날짜 · 홈/원정 · 상대 · 결과(점수) · 지표 2줄. 클릭하면 박스스코어. */
function GameLogRow({
  entry,
  onOpenGame
}: {
  entry: PlayerGameLogEntry;
  onOpenGame: (gameId: number) => void;
}) {
  const { game } = entry;
  const scoreText =
    entry.teamScore != null && entry.oppScore != null ? `${entry.teamScore}-${entry.oppScore}` : '';
  const bat = entry.bat;
  const pit = entry.pit;
  return (
    <li className="border-b border-line/50 last:border-b-0">
      <button
        type="button"
        data-testid="game-log-row"
        data-gid={game.gameId}
        data-date={game.date}
        data-result={entry.result || 'none'}
        aria-label={`${game.date} vs ${entry.oppName} 박스스코어 보기`}
        onClick={() => onOpenGame(game.gameId)}
        className="flex min-h-[44px] w-full flex-col gap-1.5 px-1 py-2.5 text-left transition-colors hover:bg-white/[0.03] active:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60 rounded-lg cursor-pointer"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="w-[42px] shrink-0 font-mono text-xs font-semibold text-ink-2 tabular-nums">
            {entry.dateText}
          </span>
          <span className="shrink-0 rounded-md border border-line/70 bg-card-2/70 px-1.5 py-0.5 text-[12px] font-bold leading-none text-ink-2">
            {entry.side === 'away' ? '원정' : '홈'}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-bold text-slate-100" title={entry.oppName}>
            vs {entry.oppName}
          </span>
          {game.forfeit && (
            <span className="shrink-0 rounded-md border border-amber-400/40 bg-amber-400/15 px-1.5 py-0.5 text-[12px] font-extrabold leading-none text-amber-200">
              몰수
            </span>
          )}
          {pit && pit.dec && (
            <span
              className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[12px] font-bold leading-none ${resultTone(
                pit.dec
              )}`}
            >
              {pit.dec}
            </span>
          )}
          <span
            className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[12px] font-bold tabular-nums leading-none whitespace-nowrap ${resultTone(
              entry.result
            )}`}
          >
            {entry.result ? `${entry.result} ` : ''}
            {scoreText}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
        </div>

        {bat && (
          <div className="pl-0 sm:pl-[48px] space-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-200 tabular-nums">
              <Stat label="타석" value={bat.pa} strong />
              <Stat label="안타" value={bat.h} strong />
              <Stat label="타점" value={bat.rbi} strong />
              <Stat label="홈런" value={bat.hr} strong />
            </div>
            {/* 360px 마감(2026-12-31): 둘째 줄 6지표가 `사구`만 3번째 줄로 떨어지지 않도록
                모바일은 들여쓰기를 풀고 간격을 gap-x-2 로 줄여 한 줄에 담는다(2줄 유지). */}
            <div className="flex flex-wrap items-center gap-x-2 sm:gap-x-2.5 gap-y-0.5 text-[12px] text-ink-3 tabular-nums">
              <Stat label="타수" value={bat.ab} />
              <Stat label="득점" value={bat.r} />
              <Stat label="볼넷" value={bat.bb} />
              <Stat label="삼진" value={bat.so} />
              <Stat label="도루" value={bat.sb} />
              <Stat label="사구" value={bat.hbp} />
            </div>
          </div>
        )}
        {pit && (
          <div className="pl-0 sm:pl-[48px] space-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-200 tabular-nums">
              <Stat label="이닝" value={`${pit.ipText}이닝`} strong />
              <Stat label="실점" value={pit.r ?? '—'} strong />
              <Stat label="삼진" value={pit.so ?? '—'} strong />
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-ink-3 tabular-nums">
              <Stat label="자책" value={pit.er ?? '—'} />
              <Stat label="피안타" value={pit.h ?? '—'} />
              <Stat label="볼넷" value={pit.bb ?? '—'} />
              <Stat label="투구수" value={pit.np ?? '—'} />
            </div>
          </div>
        )}
      </button>
    </li>
  );
}

/** 경기 목록(준비 완료 상태) — SSR 테스트에서도 그대로 렌더 가능한 표시 전용 컴포넌트. */
export function GameLogList({
  entries,
  expanded,
  onToggleExpand,
  onOpenGame
}: {
  entries: PlayerGameLogEntry[];
  expanded: boolean;
  onToggleExpand: () => void;
  onOpenGame: (gameId: number) => void;
}) {
  if (entries.length === 0) return null;
  const visible = expanded ? entries : entries.slice(0, INITIAL_VISIBLE);
  const hidden = entries.length - visible.length;
  const smallSample = entries.length <= 2;
  return (
    <div className="space-y-2.5">
      {smallSample && (
        <p
          data-testid="game-log-small-sample"
          className="rounded-lg border border-line/70 bg-card-2/60 px-2.5 py-1.5 text-[12px] text-ink-2 leading-relaxed break-keep"
        >
          표본 적음 · {entries.length}경기 — 참고용으로만 봐 주세요.
        </p>
      )}
      <ul data-testid="game-log-list" className="rounded-xl border border-line/70 bg-card-2/40 px-2 sm:px-3">
        {visible.map((entry) => (
          <GameLogRow key={`${entry.role}-${entry.game.gameId}`} entry={entry} onOpenGame={onOpenGame} />
        ))}
      </ul>
      {(hidden > 0 || (expanded && entries.length > INITIAL_VISIBLE)) && (
        <button
          type="button"
          data-testid="game-log-more"
          onClick={onToggleExpand}
          className="flex h-11 w-full items-center justify-center gap-1 rounded-xl border border-line/70 bg-card-2/60 text-xs font-bold text-slate-200 transition-colors hover:bg-white/[0.06] cursor-pointer"
        >
          {hidden > 0 ? `더보기 (+${hidden}경기)` : '접기'}
        </button>
      )}
    </div>
  );
}

export function GameLogSkeleton() {
  return (
    <div data-testid="game-log-loading" aria-busy="true" className="space-y-2.5">
      <SkeletonStatus text="경기별 로그를 불러오는 중..." />
      <div className="rounded-xl border border-line/70 bg-card-2/40 p-3 space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Skeleton className="h-3.5 w-10" />
              <Skeleton className="h-3.5 w-8" />
              <Skeleton className="h-3.5 flex-1" />
              <Skeleton className="h-3.5 w-14" />
            </div>
            <Skeleton className="h-3 w-2/3 ml-[48px]" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function GameLogError({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      data-testid="game-log-error"
      role="alert"
      className="rounded-xl border border-rose-400/30 bg-rose-500/[0.07] px-3 py-3 flex flex-wrap items-center justify-between gap-2"
    >
      <p className="text-xs font-semibold text-rose-200 break-keep">경기 기록을 불러오지 못했어요.</p>
      <button
        type="button"
        data-testid="game-log-retry"
        onClick={onRetry}
        className="h-11 px-3.5 rounded-xl border border-line/70 bg-card-2/70 text-xs font-bold text-slate-100 hover:bg-white/[0.08] cursor-pointer"
      >
        다시 시도
      </button>
    </div>
  );
}

export function GameLogEmpty({ season }: { season: string }) {
  return (
    <p
      data-testid="game-log-empty"
      className="rounded-xl border border-line/70 bg-card-2/40 px-3 py-4 text-center text-xs text-ink-2 break-keep"
    >
      {season} 시즌 경기별 기록이 없어요.
    </p>
  );
}

export function PlayerGameLogCard({ playerId, role, season, onOpenGame }: PlayerGameLogCardProps) {
  const eligible = Boolean(playerId) && isGameLogSeason(season);
  const seasonYear = eligible ? Number(season) : 0;
  const [file, setFile] = useState<GameBoxscoresFile | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [playerId, season, role]);

  useEffect(() => {
    if (!eligible) {
      setFile(null);
      setStatus('idle');
      return;
    }
    let alive = true;
    setStatus('loading');
    setFile(null);
    loadGameBoxscoresSeason<GameBoxscoresFile>(String(seasonYear))
      .then((data) => {
        if (!alive) return;
        if (data && Array.isArray(data.games) && Number(data.meta?.season) === seasonYear) {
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
  }, [eligible, seasonYear, attempt]);

  const entries = useMemo(() => {
    if (!file) return [];
    return getPlayerGameLog(decodeGameBoxscores(file), playerId, role);
  }, [file, playerId, role]);

  if (!eligible) return null;

  return (
    <section
      data-testid="player-game-log"
      aria-label="경기별 로그"
      className="bg-card border border-line/70 rounded-2xl p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-black text-white flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <ListChecks className="w-4 h-4 text-gold-soft shrink-0" aria-hidden="true" />
            <span>경기별 로그 (게임로그)</span>
            {status === 'ready' && entries.length > 0 && (
              <span data-testid="game-log-count" className="text-xs font-bold text-gold-soft tabular-nums">
                {entries.length}경기
              </span>
            )}
          </h2>
          <p className="mt-1 text-[12px] text-ink-3 leading-relaxed break-keep">
            {season} 정규리그 · {role === 'p' ? '투구' : '타격'} 기록 · 최신 경기부터 · 경기를 누르면 박스스코어가 열려요
          </p>
        </div>
      </div>

      {status === 'loading' && <GameLogSkeleton />}
      {status === 'error' && <GameLogError onRetry={() => setAttempt((n) => n + 1)} />}
      {status === 'ready' &&
        (entries.length === 0 ? (
          <GameLogEmpty season={season} />
        ) : (
          <GameLogList
            entries={entries}
            expanded={expanded}
            onToggleExpand={() => setExpanded((v) => !v)}
            onOpenGame={onOpenGame}
          />
        ))}
      {status === 'ready' && entries.length > 0 && (
        <p className="text-[12px] text-ink-3 leading-relaxed break-keep">
          점수는 팀 순 · {role === 'p' ? '이닝은 아웃카운트 기준 야구 표기(예: 6.0 · 5.2이닝)' : '타석·안타·타점·홈런은 게임원 공식 박스스코어 기준'}
        </p>
      )}
    </section>
  );
}

export default PlayerGameLogCard;
