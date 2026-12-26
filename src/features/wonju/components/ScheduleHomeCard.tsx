import { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  DEMO_SCHEDULE_GAMES,
  formatScheduleDateKo,
  loadMyTeam,
  pickNextGame,
  stadiumLabel,
  todayKstIso,
  compareGames,
  type ScheduleGame,
  type ScheduleUpcomingData
} from '../schedule';
import { getScheduleUpcoming } from '../dataClient';

// ============================================================================
// 홈 TOP 4 바로 아래 1줄 진입 카드 (A안) — 📅 일정 버튼 + 2027 경기일정 요약
//   탭하면 ?view=schedule 독립 화면으로 이동한다 (하단 내비 5칸 유지).
// ============================================================================

export default function ScheduleHomeCard({ onOpenSchedule }: { onOpenSchedule: () => void }) {
  const [data, setData] = useState<ScheduleUpcomingData | null>(null);
  const [myTeam] = useState(() => loadMyTeam());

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

  const summary = useMemo(() => {
    if (!data) return '2027 시즌 일정 공지 대기 중';
    const today = todayKstIso();
    const isDemoShown = data.games.length === 0;
    const games: ScheduleGame[] = isDemoShown ? DEMO_SCHEDULE_GAMES : data.games;

    if (myTeam) {
      const mine = pickNextGame(games, myTeam, today);
      if (mine) {
        return `내 팀 ${myTeam} 다음 경기 · ${formatScheduleDateKo(mine.date, mine.dayLabel)} ${mine.time} · ${stadiumLabel(mine.stadium)}`;
      }
    }

    if (!isDemoShown) {
      const upcoming = [...games]
        .filter((g) => g.status === 'scheduled' && g.date >= today)
        .sort(compareGames)[0];
      if (upcoming) {
        return `다음 경기 · ${formatScheduleDateKo(upcoming.date, upcoming.dayLabel)} ${upcoming.time} · ${stadiumLabel(upcoming.stadium)} · ${upcoming.home} vs ${upcoming.away}`;
      }
    }

    return isDemoShown
      ? '일정 공지 대기 중 · 예시로 미리보기'
      : `${data.season} 시즌 일정 ${data.games.length}경기 등록됨`;
  }, [data, myTeam]);

  return (
    <button
      type="button"
      onClick={onOpenSchedule}
      data-testid="schedule-home-card"
      aria-label="2027 경기일정 화면 열기"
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
          <span className="text-sm font-extrabold text-white tracking-tight whitespace-nowrap">2027 경기일정</span>
          <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-white/[0.06] border border-line text-[10px] font-bold text-ink-2 whitespace-nowrap">
            태장 1~4구장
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
