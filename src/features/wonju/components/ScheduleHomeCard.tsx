import { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  SCHEDULE_SEASON,
  compareGames,
  formatScheduleDateKo,
  stadiumLabel,
  todayKstIso,
  type ScheduleGame,
  type ScheduleUpcomingData
} from '../schedule';
import { MY_TEAMS_MAX, pickNextGameForMyTeams, useMyTeams, type MyTeam } from '../myTeams';
import { getScheduleUpcoming } from '../dataClient';
import { isSeason2027Released } from '../releaseGate';

// ============================================================================
// 홈 TOP 4 바로 아래 1줄 진입 카드 (A안) — 📅 일정 버튼 + 2027 시즌 경기일정 요약
//   탭하면 ?view=schedule 독립 화면으로 이동한다 (하단 내비 5칸 유지).
//   ★ 내 팀은 신규 저장 키(wgg_my_teams_v1 · useMyTeams)에서 읽는다 — 최대 2팀이면
//   가장 빠른 내 팀 다음 경기 하나를 요약 줄에 보여 준다.
// ============================================================================

/**
 * 일정 진입 카드 요약 줄(순수 함수).
 * · 일정 데이터 0건 → 공지 대기 문구
 * · 내 팀(0~2팀) 다음 예정 경기 있음 → 가장 빠른 내 팀 경기 (예: `내 팀 WOLVES 다음 경기 · 3월 14일 (일) 09:00 · 태장 2구장`)
 * · 내 팀 0팀이거나 내 팀 다음 경기 없음 → 전체 다음 예정 경기 → 그것도 없으면 등록 경기 수
 */
export function buildScheduleHomeSummary(
  data: ScheduleUpcomingData | null,
  myTeams: MyTeam[],
  today: string = todayKstIso()
): string {
  if (!data || data.games.length === 0) {
    return `${data?.season ?? SCHEDULE_SEASON} 시즌 경기일정 공지 대기 중`;
  }
  const games = data.games;

  const mine = pickNextGameForMyTeams(games, myTeams.slice(0, MY_TEAMS_MAX), today);
  if (mine) {
    return `내 팀 ${mine.team.name} 다음 경기 · ${formatScheduleDateKo(mine.game.date, mine.game.dayLabel)} ${mine.game.time} · ${stadiumLabel(mine.game.stadium)}`;
  }

  const upcoming = [...games]
    .filter((g) => g.status === 'scheduled' && g.date >= today)
    .sort(compareGames)[0];
  if (upcoming) {
    return `다음 경기 · ${formatScheduleDateKo(upcoming.date, upcoming.dayLabel)} ${upcoming.time} · ${stadiumLabel(upcoming.stadium)} · ${upcoming.home} vs ${upcoming.away}`;
  }

  return `${data.season} 시즌 일정 ${data.games.length}경기 등록됨`;
}

function ScheduleHomeCardInner({ onOpenSchedule }: { onOpenSchedule: () => void }) {
  const [data, setData] = useState<ScheduleUpcomingData | null>(null);
  const myTeams = useMyTeams();

  useEffect(() => {
    let alive = true;
    getScheduleUpcoming()
      .then((d) => {
        if (alive) setData(d);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const summary = useMemo(() => buildScheduleHomeSummary(data, myTeams, todayKstIso()), [data, myTeams]);
  // 시즌 연도는 로드된 일정 JSON 의 season 우선 · 로딩 전에는 SCHEDULE_SEASON 폴백
  const season = data?.season ?? SCHEDULE_SEASON;

  return (
    <button
      type="button"
      onClick={onOpenSchedule}
      data-testid="schedule-home-card"
      aria-label={`${season} 시즌 경기일정 화면 열기`}
      className="w-full bg-card border border-line/70 hover:border-gold/45 hover:bg-white/[0.03] rounded-2xl px-3 py-2.5 sm:px-4 sm:py-3 flex items-center gap-2.5 sm:gap-3 text-left transition-colors"
    >
      <span className="shrink-0 inline-flex items-center gap-1.5 h-9 px-2.5 rounded-xl bg-gold/12 border border-gold/30 text-gold-soft text-xs font-extrabold whitespace-nowrap">
        <span className="text-sm leading-none" aria-hidden="true">
          📅
        </span>
        일정
      </span>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-1.5 min-w-0">
          <span className="text-sm font-extrabold text-white tracking-tight whitespace-nowrap">{season} 시즌 경기일정</span>
          <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-white/[0.06] border border-line text-[10px] font-bold text-ink-2 whitespace-nowrap">
            태장 2~4구장
          </span>
        </span>
        <span className="block mt-0.5 text-[11px] text-ink-2 truncate">{summary}</span>
      </span>
      <span className="shrink-0 inline-flex items-center gap-0.5 text-xs font-extrabold text-gold-soft whitespace-nowrap">
        보기
        <ChevronRight className="w-4 h-4" aria-hidden="true" />
      </span>
    </button>
  );
}

/**
 * 📅 2027 시즌 경기일정 홈 진입 카드 — 오픈 게이트 래퍼.
 * 2027-03-02 00:00 KST 이전에는 `null` 을 반환해 카드·데이터 요청 모두 0건이다.
 */
export default function ScheduleHomeCard(props: { onOpenSchedule: () => void }) {
  if (!isSeason2027Released()) return null;
  return <ScheduleHomeCardInner {...props} />;
}
