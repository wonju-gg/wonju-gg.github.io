import { useEffect, useState } from 'react';
import {
  SCHEDULE_LEAGUE_LABEL,
  forfeitSideLabel,
  gameHighlightTags,
  gameScore,
  gameStatusBadgeText,
  gameWinner,
  isForfeitGame,
  resolveEmblemSrc,
  shouldShowMvpBatter,
  shouldShowWinningPitcher,
  stadiumLabel,
  teamInitials,
  type EmblemManifest,
  type ScheduleGame,
  type ScheduleLeague
} from '../schedule';
import { formatWeatherChip, type WeatherSnapshot } from '../weather';
import { isMyTeamGame, sameTeam, type MyTeam } from '../myTeams';
import { dugoutLabel } from '../webPush';

// ============================================================================
// 2027 통합 '일정 → 결과' 카드
//   · 예정(scheduled): 11:00 · 태장 2구장 · 양 팀 엠블럼 VS 팀명 · 태장동 날씨
//   · 종료(completed): 같은 카드가 스코어(골드/그레이) + 종료 배지 + 수훈(자체 산정)/승리 투수로 전환
//   · 몰수(forfeit): 몰수승/몰수패 앰버 배지 + 스코어 (수훈·승리 줄 자동 숨김)
//   · 취소(cancelled): 우천 취소 배지
//   · 토글 탭 · 게임원 상세 링크 · 결과 카드 저장 버튼 없음 (단일 타임라인)
// ============================================================================

export type GameWeather = WeatherSnapshot | 'none' | null;

const STATUS_BADGE_CLS: Record<ScheduleGame['status'], string> = {
  scheduled: 'bg-white/[0.06] text-ink-2 ring-1 ring-white/10',
  completed: 'bg-white/[0.06] text-ink-2 ring-1 ring-white/10',
  forfeit: 'bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/40',
  cancelled: 'bg-rose-500/15 text-rose-200 ring-1 ring-rose-400/30'
};

/** 리그 배지 — 북원 = 로얄 골드 · 영서 = 블루 */
export function LeagueBadge({ league }: { league: ScheduleLeague }) {
  const cls =
    league === 'bukwon'
      ? 'bg-gold/15 text-gold-soft ring-1 ring-gold/40'
      : 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-400/35';
  return (
    <span
      data-testid="schedule-league-badge"
      data-league={league}
      className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-extrabold leading-none whitespace-nowrap ${cls}`}
    >
      {SCHEDULE_LEAGUE_LABEL[league]}
    </span>
  );
}

export function WeatherChip({
  snap,
  testId = 'schedule-weather-chip'
}: {
  snap: WeatherSnapshot;
  testId?: string;
}) {
  const riskCls =
    snap.riskKind === 'snow'
      ? 'bg-sky-500/15 text-sky-100 ring-1 ring-sky-400/45'
      : 'bg-amber-400/15 text-amber-100 ring-1 ring-amber-400/45';
  return (
    <span
      data-testid={testId}
      data-rain-risk={snap.rainRisk ? 'true' : 'false'}
      data-weather-code={snap.code}
      className={`inline-flex items-center px-2 py-1 rounded-lg text-[11px] sm:text-[11.5px] leading-none whitespace-nowrap tabular-nums ${
        snap.rainRisk
          ? `${riskCls} font-extrabold`
          : 'bg-white/[0.05] text-slate-200 ring-1 ring-white/10 font-bold'
      }`}
    >
      {formatWeatherChip(snap)}
    </span>
  );
}

export function WeatherCell({ weather, testId = 'schedule-weather-chip' }: { weather: GameWeather; testId?: string }) {
  if (weather === 'none') {
    return (
      <span
        data-testid="schedule-weather-none"
        className="inline-flex items-center text-[11px] font-bold text-ink-3 whitespace-nowrap"
      >
        예보 전
      </span>
    );
  }
  if (!weather) {
    return (
      <span aria-hidden="true" className="inline-flex items-center text-[11px] font-bold text-ink-3">
        –
      </span>
    );
  }
  return <WeatherChip snap={weather} testId={testId} />;
}

/**
 * 팀 엠블럼 — 게임원 공식 로고를 자체 저장(/emblems/*.webp)한 이미지.
 * 매핑이 없거나 이미지 로드가 실패하면 팀 이니셜 원형 배지로 자동 폴백한다.
 */
export function TeamEmblem({
  name,
  clubId,
  manifest,
  size = 34
}: {
  name: string;
  clubId?: string;
  manifest: EmblemManifest | null;
  size?: number;
}) {
  const src = resolveEmblemSrc(manifest, name, clubId);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <span
        data-testid="schedule-team-emblem"
        data-emblem-src={src}
        className="shrink-0 inline-flex items-center justify-center rounded-full bg-white/[0.04] ring-1 ring-white/10 overflow-hidden"
        style={{ width: size, height: size }}
      >
        <img
          src={src}
          alt={`${name} 로고`}
          width={size - 4}
          height={size - 4}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-contain"
          onError={() => setFailed(true)}
        />
      </span>
    );
  }

  // 2026-12-29: 매니페스트에 없는 신생/개명 팀 · 이미지 로드 실패 → 깨진 이미지 대신
  // 단색 방패 + 야구공 실밥 SVG + 팀 이니셜 폴백 배지.
  return (
    <span
      data-testid="schedule-team-initials"
      data-emblem-fallback="shield-svg"
      aria-label={`${name} 이니셜 배지`}
      className="relative shrink-0 inline-flex items-center justify-center leading-none bg-white/[0.04] rounded-full ring-1 ring-line/70 overflow-hidden"
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 40 40"
        className="absolute inset-0 w-full h-full"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M20 2.5 34.5 7.5V19c0 9.4-6 15.4-14.5 18.5C11.5 34.4 5.5 28.4 5.5 19V7.5L20 2.5Z"
          fill="rgba(229,184,75,0.12)"
          stroke="rgba(229,184,75,0.45)"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <circle cx="20" cy="17.5" r="7.4" fill="none" stroke="rgba(241,213,140,0.30)" strokeWidth="1" />
        <path
          d="M14.9 13.4c2.5 2.1 2.5 6.3 0 8.4M25.1 13.4c-2.5 2.1-2.5 6.3 0 8.4"
          fill="none"
          stroke="rgba(241,213,140,0.30)"
          strokeWidth="1"
          strokeLinecap="round"
        />
      </svg>
      <span
        className="relative z-[1] font-extrabold leading-none text-gold-soft"
        style={{ fontSize: size <= 28 ? 9 : size <= 40 ? 11 : 13 }}
      >
        {teamInitials(name)}
      </span>
    </span>
  );
}

function TeamSide({
  side,
  game,
  manifest,
  mine
}: {
  side: 'home' | 'away';
  game: ScheduleGame;
  manifest: EmblemManifest | null;
  mine: boolean;
}) {
  const name = side === 'home' ? game.home : game.away;
  const clubId = side === 'home' ? game.homeClubId : game.awayClubId;
  const isMine = mine;
  const cancelled = game.status === 'cancelled';
  const forfeitTag = forfeitSideLabel(game, side);
  return (
    <div className="flex flex-col items-center gap-1.5 min-w-0">
      <TeamEmblem name={name} clubId={clubId} manifest={manifest} />
      <span
        data-testid="schedule-team-name"
        className={`w-full text-center text-[13px] sm:text-sm font-extrabold leading-snug break-words ${
          isMine ? 'text-gold-soft' : cancelled ? 'text-ink-2 line-through' : 'text-white'
        }`}
      >
        {name}
      </span>
      {forfeitTag && (
        <span
          data-testid="schedule-forfeit-side"
          className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-extrabold leading-none whitespace-nowrap ring-1 ${
            forfeitTag === '몰수승'
              ? 'bg-amber-400/20 text-amber-100 ring-amber-400/45'
              : 'bg-white/[0.04] text-ink-3 ring-white/10'
          }`}
        >
          {forfeitTag}
        </span>
      )}
      {/* 더그아웃 기준(확정): 홈팀(말공) = 1루 · 원정팀(초공) = 3루 — 예정 경기 카드에 표시 */}
      {game.status === 'scheduled' && (
        <span
          data-testid={`schedule-dugout-${side}`}
          className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-extrabold leading-none whitespace-nowrap ring-1 ${
            side === 'home'
              ? 'bg-gold/12 text-gold-soft ring-gold/35'
              : 'bg-sky-500/12 text-sky-200 ring-sky-400/35'
          }`}
        >
          {dugoutLabel(side)}
        </span>
      )}
    </div>
  );
}

function HighlightTag({ tag }: { tag: string }) {
  const isCycle = tag.includes('사이클링');
  return (
    <span
      data-testid={isCycle ? 'schedule-highlight-cycle' : 'schedule-highlight-homerun'}
      className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-extrabold leading-none whitespace-nowrap ring-1 ${
        isCycle
          ? 'bg-amber-400/20 text-amber-100 ring-amber-400/50'
          : 'bg-gold/12 text-gold-soft ring-gold/35'
      }`}
    >
      {tag}
    </span>
  );
}

export function ScheduleGameCard({
  game,
  myTeam = '',
  myTeams,
  manifest,
  weather = null
}: {
  game: ScheduleGame;
  /** 옛 단일 내 팀(호환 유지) */
  myTeam?: string;
  /** ★ 내 팀 복수 선택(북원 + 영서 이중 등) — 모든 내 팀 경기를 골드 강조 */
  myTeams?: MyTeam[];
  manifest: EmblemManifest | null;
  weather?: GameWeather;
}) {
  const multiMine = Boolean(myTeams && myTeams.length) && isMyTeamGame(game, myTeams || []);
  const isMine = multiMine || (Boolean(myTeam) && (game.home === myTeam || game.away === myTeam));
  const sideMine = (name: string, clubId?: string) =>
    Boolean(myTeam) && name === myTeam
      ? true
      : Boolean(myTeams && myTeams.length) &&
        (myTeams || []).some((t) => sameTeam(t, { clubId: clubId ?? '', name }));
  const scheduled = game.status === 'scheduled';
  const forfeit = isForfeitGame(game);
  const score = gameScore(game);
  const winner = gameWinner(game);
  const showMvp = shouldShowMvpBatter(game);
  const showPitcher = shouldShowWinningPitcher(game);
  const tags = gameHighlightTags(game);
  const statusText = gameStatusBadgeText(game);
  const mvp = showMvp ? game.mvpBatter : undefined;
  const pitcher = showPitcher ? game.winningPitcher : undefined;
  // 몰수·취소에는 수훈·승리 줄을 절대 표시하지 않는다
  const showResultLines = game.status === 'completed' && !forfeit && (showMvp || showPitcher || tags.length > 0);

  return (
    <article
      data-testid="schedule-game-card"
      data-game-id={game.id}
      data-status={game.status}
      data-league={game.league}
      data-stadium={game.stadium}
      data-mine={isMine ? 'true' : 'false'}
      className={`rounded-xl border px-3 py-3 sm:px-4 sm:py-3.5 transition-colors ${
        isMine
          ? 'border-gold/70 ring-1 ring-gold/25 bg-[rgba(229,184,75,0.08)]'
          : 'border-line/70 bg-card'
      }`}
    >
      {/* 1줄: 시간 · 리그 · 상태 배지 · 구장 */}
      <div className="flex items-center gap-1.5 min-w-0">
        {isMine && (
          <span
            data-testid="schedule-mine-chip"
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-gold/15 border border-gold/50 text-[10px] font-extrabold text-gold leading-none whitespace-nowrap shrink-0"
          >
            ★ 내 팀
          </span>
        )}
        <span className="text-[15px] sm:text-sm font-extrabold text-white tabular-nums whitespace-nowrap">
          {game.time}
        </span>
        <LeagueBadge league={game.league} />
        {!scheduled && statusText && (
          <span
            data-testid="schedule-status-badge"
            data-status={game.status}
            className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-extrabold leading-none whitespace-nowrap ${STATUS_BADGE_CLS[game.status]}`}
          >
            {statusText}
          </span>
        )}
        <span
          data-testid="schedule-stadium-badge"
          className="ml-auto inline-flex items-center text-[11px] font-bold text-ink-2 whitespace-nowrap"
        >
          {stadiumLabel(game.stadium)}
        </span>
      </div>

      {/* 2줄: 홈 엠블럼·팀명 — VS / 스코어 — 원정 엠블럼·팀명 */}
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 sm:gap-3">
        <TeamSide side="home" game={game} manifest={manifest} mine={sideMine(game.home, game.homeClubId)} />

        <div className="flex flex-col items-center justify-center self-center min-w-[64px] sm:min-w-[88px]">
          {scheduled ? (
            <span className="text-[12px] sm:text-sm font-black text-ink-3 tracking-widest leading-none">
              VS
            </span>
          ) : score ? (
            <div
              data-testid="schedule-score"
              className="flex items-baseline gap-1 sm:gap-1.5 font-black leading-none tabular-nums whitespace-nowrap"
            >
              <span
                className={`text-[24px] sm:text-[28px] ${
                  winner === 'home' ? 'text-gold' : winner === 'draw' ? 'text-slate-100' : 'text-ink-2'
                }`}
              >
                {score.home}
              </span>
              <span className="text-[14px] sm:text-base font-extrabold text-ink-3">:</span>
              <span
                className={`text-[24px] sm:text-[28px] ${
                  winner === 'away' ? 'text-gold' : winner === 'draw' ? 'text-slate-100' : 'text-ink-2'
                }`}
              >
                {score.away}
              </span>
            </div>
          ) : (
            <span className="text-base font-extrabold text-ink-3">–</span>
          )}
        </div>

        <TeamSide side="away" game={game} manifest={manifest} mine={sideMine(game.away, game.awayClubId)} />
      </div>

      {/* 3줄: 상태별 안내 */}
      {scheduled && (
        <div className="mt-2.5 flex items-center gap-2 min-w-0">
          <WeatherCell weather={weather} />
          {game.note && (
            <span className="min-w-0 text-[11px] text-amber-200 leading-snug">{game.note}</span>
          )}
        </div>
      )}

      {forfeit && (
        <p data-testid="schedule-forfeit-note" className="mt-2.5 text-[11px] text-amber-200/90 leading-snug">
          몰수 경기 · 수훈·승리 투수 표시 제외
        </p>
      )}

      {showResultLines && (
        <div className="mt-3 space-y-1.5 border-t border-line/60 pt-2.5">
          {mvp && (
            <div
              data-testid="schedule-mvp-line"
              className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-snug"
            >
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-gold/15 ring-1 ring-gold/35 text-[11px] font-extrabold text-gold-soft leading-none whitespace-nowrap">
                <span aria-hidden="true">🔥</span> 수훈
              </span>
              <span
                data-testid="schedule-mvp-self-tag"
                className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-white/[0.05] ring-1 ring-white/10 text-[10px] font-bold text-ink-3 leading-none whitespace-nowrap"
              >
                자체 산정
              </span>
              {tags.map((tag) => (
                <HighlightTag key={tag} tag={tag} />
              ))}
              <span className="font-extrabold text-white">{mvp.name}</span>
              {mvp.backNumber && (
                <span className="text-[11px] font-bold text-ink-3 tabular-nums">#{mvp.backNumber}</span>
              )}
              <span className="min-w-0 text-ink-2">{mvp.summary}</span>
              {typeof mvp.score === 'number' && (
                <span className="text-[11px] font-bold text-ink-3 tabular-nums whitespace-nowrap">
                  점수 {mvp.score}
                </span>
              )}
            </div>
          )}

          {!mvp && tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {tags.map((tag) => (
                <HighlightTag key={tag} tag={tag} />
              ))}
            </div>
          )}

          {pitcher && (
            <div
              data-testid="schedule-pitcher-line"
              className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-snug"
            >
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-sky-500/15 ring-1 ring-sky-400/35 text-[11px] font-extrabold text-sky-100 leading-none whitespace-nowrap">
                <span aria-hidden="true">⚾</span> 승리
              </span>
              <span className="font-extrabold text-white">{pitcher.name}</span>
              <span className="min-w-0 text-ink-2">{pitcher.summary}</span>
            </div>
          )}
        </div>
      )}

      {game.status === 'completed' && !showResultLines && game.note && (
        <p className="mt-2.5 text-[11px] text-amber-200 leading-snug">{game.note}</p>
      )}
    </article>
  );
}
