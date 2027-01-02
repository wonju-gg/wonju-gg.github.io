import { Star, Users } from 'lucide-react';
import type { EmblemManifest } from '../schedule';
import type { TeamDirectoryEntry, TeamLeagueFilter } from '../teamDefault';
import { TeamEmblem } from './ScheduleGameCard';

/**
 * 팀 전력 → 로스터 «팀 선택 안내» — ★ 내 팀도 없고 직접 고른 팀도 없을 때
 * 임의의 팀(예: 정렬 첫 팀)을 자동으로 열지 않고, 팀을 바로 고를 수 있게 보여 주는 카드.
 * 360px 모바일 2열 · 데스크톱 4열 그리드, 다크 네이비 + 로얄 골드 톤 유지.
 */
export function TeamSelectGuide({
  directory,
  activeYear,
  leagueFilter,
  emblemManifest,
  onSelectTeam,
  onOpenMyTeams
}: {
  directory: TeamDirectoryEntry[];
  activeYear: string;
  leagueFilter: TeamLeagueFilter;
  emblemManifest?: EmblemManifest | null;
  onSelectTeam: (team: string) => void;
  onOpenMyTeams?: () => void;
}) {
  const leagueLabel =
    leagueFilter === '영서리그' ? '영서리그' : leagueFilter === '북원리그' ? '북원리그' : '전체 리그';
  const seasonLabel = activeYear === 'ALL' ? '원주 리그 통산' : `${activeYear} 시즌`;

  return (
    <section
      data-testid="team-select-empty"
      className="bg-card border border-line rounded-2xl p-3.5 sm:p-6 space-y-3.5 sm:space-y-4"
    >
      <div className="flex items-start gap-2.5 sm:gap-3">
        <div className="w-10 h-10 rounded-xl bg-gold/10 border border-gold/40 flex items-center justify-center shrink-0">
          <Users className="w-5 h-5 text-gold" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-1">
          <h2 className="text-[15px] sm:text-lg font-black text-white leading-tight">
            어느 팀의 로스터를 볼까요?
          </h2>
          <p className="text-[12px] sm:text-[13px] text-ink-2 leading-relaxed break-keep">
            {seasonLabel} · {leagueLabel} {directory.length}개 팀 중 하나를 고르면 팀 전력과 로스터가 바로 열려요.
          </p>
        </div>
      </div>

      <div
        role="group"
        aria-label="팀 선택"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2"
      >
        {directory.map((d) => (
          <button
            key={d.team}
            type="button"
            data-testid="team-select-empty-option"
            data-team={d.team}
            onClick={() => onSelectTeam(d.team)}
            className="min-h-[52px] min-w-0 flex items-center gap-2 rounded-xl border border-line/70 bg-card-2/70 px-2.5 py-2 text-left touch-manipulation transition-colors hover:border-gold/60 hover:bg-gold/10 active:scale-[0.98] motion-reduce:active:scale-100"
          >
            <TeamEmblem name={d.team} manifest={emblemManifest ?? null} size={28} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-bold text-white" title={d.team}>
                {d.team}
              </span>
              <span className="block text-[11px] text-ink-3 font-mono tabular-nums">{d.players}명</span>
            </span>
          </button>
        ))}
      </div>

      {onOpenMyTeams && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl border border-line/70 bg-canvas/60 px-3 py-2.5">
          <p className="text-[12px] text-ink-2 leading-snug break-keep">
            <span className="font-bold text-gold">★ 내 팀</span>을 저장해 두면 다음부터 팀 전력에 들어오자마자 내 팀
            로스터가 열려요.
          </p>
          <button
            type="button"
            data-testid="team-select-empty-myteam"
            onClick={onOpenMyTeams}
            className="shrink-0 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-gold/50 bg-gold/10 px-3 text-[12.5px] font-bold text-gold whitespace-nowrap touch-manipulation transition-colors hover:bg-gold/20 active:scale-[0.98] motion-reduce:active:scale-100"
          >
            <Star className="w-3.5 h-3.5" aria-hidden="true" />
            내 팀 선택
          </button>
        </div>
      )}
    </section>
  );
}
