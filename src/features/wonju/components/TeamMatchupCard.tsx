import { useEffect, useRef } from 'react';
import { BarChart3, ShieldAlert, Swords, Target } from 'lucide-react';
import { formatRate } from '../domain';
import type { EmblemManifest } from '../schedule';
import {
  formatH2HDate,
  formatH2HRecord,
  type MatchupKeyBatter,
  type MatchupKeyPitcher,
  type MatchupOpponent,
  type MatchupRecord
} from '../matchup';
import type { OpponentScouting } from '../teamAnalysis';
import { CustomSelectSheet } from './CustomSelectSheet';
import { TeamEmblem } from './ScheduleGameCard';

export type TeamMatchupCardProps = {
  /** 보고 있는 팀(현재 팀명) */
  team: string;
  teamClubId?: string;
  /** 선택된 상대(기준 팀명) */
  opponent: string | null;
  opponents: MatchupOpponent[];
  record: MatchupRecord | null;
  /** 상대 팀 분석(리그 평균 대비 강점·약점 · 수비 누수 · 타선 의존도) — 실데이터만 */
  scouting: OpponentScouting | null;
  keyPlayers: { batters: MatchupKeyBatter[]; pitchers: MatchupKeyPitcher[] };
  seasonLabel: string;
  /** 예: "북원 리그 평균 대비" */
  leagueLabel?: string;
  /** 상대가 선택 시즌에 로스터·기록이 있는지 — 옛/타 시즌 팀이면 분석 없음을 알린다 */
  opponentSeasonAvailable?: boolean;
  loading?: boolean;
  emblemManifest?: EmblemManifest | null;
  onSelectOpponent: (opponent: string) => void;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  /** 카드가 화면에 들어올 때만 team_h2h.json 을 불러오도록 알린다(lazy · 팀 전력 첫 진입 비용 0). */
  onNeedData?: () => void;
};

/**
 * 매치업 프리뷰(상대 팀 비교) 카드 — 팀 전력 탭 안에 들어가는 같은 톤(다크 네이비·골드) 카드.
 * · 역대 상대전적 한 줄 요약 · 상대 팀 분석(조심할 점·공략 포인트) · 상대 주의 선수.
 * · 최근 5경기·Elo/OPS/ERA 같은 단순 전력 수치·확률 예측은 표시하지 않는다(사실 기반 분석만).
 */
export function TeamMatchupCard({
  team,
  teamClubId,
  opponent,
  opponents,
  record,
  scouting,
  keyPlayers,
  seasonLabel,
  leagueLabel = '',
  opponentSeasonAvailable = true,
  loading = false,
  emblemManifest = null,
  onSelectOpponent,
  onOpenPlayer,
  onNeedData
}: TeamMatchupCardProps) {
  const cardRef = useRef<HTMLElement | null>(null);

  // lazy 로드 — 이 카드가 실제로 화면에 들어올 때(IntersectionObserver) 한 번만 데이터를 요청한다.
  // · 팀 전력 탭 첫 진입(첫 화면)에서는 team_h2h.json 요청 0 → 첫 로딩 비용 증가 없음.
  // · IntersectionObserver 가 없는 환경(구형·SSR)은 바로 요청한다.
  useEffect(() => {
    if (!onNeedData) return;
    const el = cardRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      onNeedData();
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          onNeedData();
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px', threshold: 0 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [onNeedData]);

  const hasOpponent = Boolean(opponent);
  const options = opponents.map((o) => ({
    value: o.opponent,
    label:
      o.games > 0
        ? `${o.opponent} · 통산 ${o.games}경기${o.sameLeague ? '' : ' (타 리그)'}`
        : `${o.opponent} · 맞대결 기록 없음`
  }));

  const hasScoutingData = Boolean(scouting && scouting.metricCount > 0);
  const strengths = scouting?.strengths || [];
  const weaknesses = scouting?.weaknesses || [];

  return (
    <section
      ref={cardRef}
      data-testid="team-matchup-preview"
      aria-labelledby="team-matchup-title"
      className="bg-card border border-line rounded-2xl p-3 sm:p-4 space-y-3 min-w-0"
    >
      {/* 헤더 — 제목 + 상대 팀 선택 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Swords className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
          <h2 id="team-matchup-title" className="text-sm font-extrabold text-white whitespace-nowrap">
            매치업 프리뷰
          </h2>
          <span className="text-[11px] font-bold text-ink-3 truncate">상대 팀 분석</span>
        </div>
        {hasOpponent && opponents.length > 0 && (
          <div className="min-w-0 w-full sm:w-[250px] shrink-0">
            <CustomSelectSheet
              value={opponent || ''}
              onChange={onSelectOpponent}
              options={options}
              ariaLabel="상대 팀 선택"
              sheetTitle="상대 팀 선택"
              testId="team-matchup-opponent-select"
              triggerDataKind="matchup-opponent"
              className="h-11 w-full rounded-xl bg-card-2 border border-line/70 px-3 text-sm font-bold text-white hover:border-gold/50"
              triggerContent={
                <span className="flex items-center gap-1.5 min-w-0">
                  <TeamEmblem
                    name={opponent || ''}
                    clubId={opponents.find((o) => o.opponent === opponent)?.clubId}
                    manifest={emblemManifest}
                    size={20}
                  />
                  <span className="min-w-0 truncate" title={opponent || ''}>
                    {opponent}
                  </span>
                </span>
              }
            />
          </div>
        )}
      </div>

      {loading && !hasOpponent ? (
        <div
          data-testid="team-matchup-loading"
          className="min-h-[180px] sm:min-h-[220px] flex items-center justify-center rounded-xl bg-card-2/50 border border-line/50"
        >
          <p className="text-xs text-ink-3">매치업 데이터를 불러오는 중...</p>
        </div>
      ) : !hasOpponent ? (
        <p className="text-xs text-ink-3 py-3 text-center">역대 상대 기록이 아직 없어요.</p>
      ) : (
        <>
          {/* 우리 팀 VS 상대 팀 */}
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-xl bg-card-2/70 border border-line/60 px-2.5 sm:px-3 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <TeamEmblem name={team} clubId={teamClubId} manifest={emblemManifest} size={28} />
              <div className="min-w-0">
                <p className="text-[10.5px] font-bold text-ink-3 leading-none">우리 팀</p>
                <p
                  data-testid="team-matchup-team-name"
                  className="text-[13px] sm:text-sm font-black text-white leading-tight truncate mt-1"
                  title={team}
                >
                  {team}
                </p>
              </div>
            </div>
            <span className="text-[11px] font-black text-gold px-0.5 whitespace-nowrap" aria-hidden="true">
              VS
            </span>
            <div className="flex items-center gap-2 justify-end min-w-0 text-right">
              <div className="min-w-0">
                <p className="text-[10.5px] font-bold text-ink-3 leading-none">상대 팀</p>
                <p
                  data-testid="team-matchup-opponent-name"
                  className="text-[13px] sm:text-sm font-black text-white leading-tight truncate mt-1"
                  title={opponent || ''}
                >
                  {opponent}
                </p>
              </div>
              <TeamEmblem
                name={opponent || ''}
                clubId={opponents.find((o) => o.opponent === opponent)?.clubId}
                manifest={emblemManifest}
                size={28}
              />
            </div>
          </div>

          {/* 역대 상대전적 — 한 줄 요약 */}
          <div
            data-testid="team-matchup-record-text"
            className="rounded-xl bg-card-2/60 border border-line/60 px-3 py-2.5 min-w-0"
          >
            {record ? (
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0">
                <span className="text-[11px] font-bold text-ink-3">역대 상대전적</span>
                <span className="text-base sm:text-lg font-black text-white font-mono tabular-nums whitespace-nowrap leading-tight">
                  {formatH2HRecord(record)}
                </span>
                <span className="text-[11px] font-bold text-ink-2 tabular-nums">
                  통산 {record.games}경기 · 득점 {record.runsFor} / 실점 {record.runsAgainst}
                </span>
                <span className="text-[11px] text-ink-3">
                  최근 만남 <span className="font-mono tabular-nums">{formatH2HDate(record.lastMeetingDate)}</span>
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0">
                <span className="text-[11px] font-bold text-ink-3">역대 상대전적</span>
                <span className="text-xs text-ink-3">아직 맞대결 기록이 없어요.</span>
              </div>
            )}
          </div>

          {/* 상대 팀 분석 — 조심할 점(강점) · 공략 포인트(약점) */}
          <div
            data-testid="team-matchup-analysis"
            className="rounded-xl bg-card-2/60 border border-line/60 p-3 space-y-2.5 min-w-0"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <BarChart3 className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
                <h3 className="text-[13px] font-extrabold text-white whitespace-nowrap">상대 팀 분석</h3>
              </div>
              <span className="text-[11px] text-ink-3 leading-tight">
                {seasonLabel}
                {leagueLabel ? ` · ${leagueLabel}` : ''}
              </span>
            </div>

            {!opponentSeasonAvailable || !scouting ? (
              <p className="text-xs text-ink-3 leading-relaxed" data-testid="team-matchup-analysis-empty">
                {opponent}은(는) {seasonLabel} 기록이 없어 이번 시즌 분석을 비워 둘게요.
              </p>
            ) : !hasScoutingData ? (
              <p className="text-xs text-ink-3 leading-relaxed" data-testid="team-matchup-analysis-empty">
                리그 평균과 비교할 지표가 아직 없어요.
              </p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start min-w-0">
                {/* 조심할 점 — 상대 강점 */}
                <div data-testid="team-matchup-strengths" className="rounded-xl bg-card border border-line/60 p-2.5 space-y-2 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-300 shrink-0" aria-hidden="true" />
                    <p className="text-[12px] font-extrabold text-rose-200">조심할 점</p>
                    <span className="text-[10.5px] font-bold text-ink-3">상대 강점 · 리그 평균 대비</span>
                  </div>
                  {strengths.length > 0 ? (
                    <ul className="space-y-1.5">
                      {strengths.map((p) => (
                        <li
                          key={p.key}
                          data-testid="team-matchup-strength-item"
                          data-key={p.key}
                          className="rounded-lg bg-card-2/70 border border-line/50 px-2.5 py-2 min-w-0"
                        >
                          <p className="text-[12.5px] font-extrabold text-white leading-snug break-words">{p.title}</p>
                          <p className="text-[11px] text-ink-2 tabular-nums leading-relaxed break-words">{p.detail}</p>
                          <p className="text-[11px] text-rose-200/90 leading-relaxed break-words">{p.note}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-ink-3 leading-relaxed" data-testid="team-matchup-strengths-empty">
                      리그 평균을 뚜렷이 웃도는 지표가 없어요.
                    </p>
                  )}
                </div>

                {/* 공략 포인트 — 상대 약점 */}
                <div data-testid="team-matchup-weaknesses" className="rounded-xl bg-card border border-line/60 p-2.5 space-y-2 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Target className="w-3.5 h-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
                    <p className="text-[12px] font-extrabold text-emerald-200">공략 포인트</p>
                    <span className="text-[10.5px] font-bold text-ink-3">상대 약점 · 리그 평균 대비</span>
                  </div>
                  {weaknesses.length > 0 ? (
                    <ul className="space-y-1.5">
                      {weaknesses.map((p) => (
                        <li
                          key={p.key}
                          data-testid="team-matchup-weakness-item"
                          data-key={p.key}
                          className="rounded-lg bg-card-2/70 border border-line/50 px-2.5 py-2 min-w-0"
                        >
                          <p className="text-[12.5px] font-extrabold text-white leading-snug break-words">{p.title}</p>
                          <p className="text-[11px] text-ink-2 tabular-nums leading-relaxed break-words">{p.detail}</p>
                          <p className="text-[11px] text-emerald-200/90 leading-relaxed break-words">{p.note}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-ink-3 leading-relaxed" data-testid="team-matchup-weaknesses-empty">
                      리그 평균을 뚜렷이 밑도는 지표가 없어요 — 안정적인 팀이에요.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 주의 선수 — 상대 핵심 타자 TOP 3 · 투수 TOP 2 (클릭 → 프로필) */}
          <div data-testid="team-matchup-keyplayers" className="rounded-xl bg-card-2/60 border border-line/60 p-3 min-w-0">
            <p className="text-[11px] font-bold text-ink-3">
              주의 선수 <span className="font-normal text-ink-3/80">· {opponent} 핵심</span>
            </p>
            {keyPlayers.batters.length === 0 && keyPlayers.pitchers.length === 0 ? (
              <p className="mt-2 text-xs text-ink-3">이 시즌 핵심 선수 표본이 아직 없어요.</p>
            ) : (
              <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
                {keyPlayers.batters.length > 0 && (
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-amber-300">타자 TOP {keyPlayers.batters.length}</p>
                    <ul className="mt-1 space-y-1">
                      {keyPlayers.batters.map((p, idx) => (
                        <li key={p.id} className="min-w-0">
                          <button
                            type="button"
                            data-testid="team-matchup-keyplayer"
                            onClick={() => onOpenPlayer(p.id, 'BATTER')}
                            className="w-full min-h-[38px] flex items-center justify-between gap-2 rounded-lg bg-card border border-line/60 px-2 py-1.5 text-left touch-manipulation transition-colors hover:border-gold/45 hover:bg-white/[0.04] active:scale-[0.99] motion-reduce:active:scale-100"
                          >
                            <span className="flex items-center gap-1 min-w-0">
                              <span className="text-[10px] font-mono font-bold text-ink-3 w-3 shrink-0">{idx + 1}</span>
                              <span className="text-[13px] font-bold text-white truncate" title={p.name}>
                                {p.name}
                              </span>
                            </span>
                            <span className="shrink-0 font-mono text-[11px] text-ink-2 tabular-nums whitespace-nowrap">
                              OPS {formatRate(p.ops)} · AVG {formatRate(p.avg)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {keyPlayers.pitchers.length > 0 && (
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-sky-300">투수 TOP {keyPlayers.pitchers.length}</p>
                    <ul className="mt-1 space-y-1">
                      {keyPlayers.pitchers.map((p, idx) => (
                        <li key={p.id} className="min-w-0">
                          <button
                            type="button"
                            data-testid="team-matchup-keyplayer"
                            onClick={() => onOpenPlayer(p.id, 'PITCHER')}
                            className="w-full min-h-[38px] flex items-center justify-between gap-2 rounded-lg bg-card border border-line/60 px-2 py-1.5 text-left touch-manipulation transition-colors hover:border-gold/45 hover:bg-white/[0.04] active:scale-[0.99] motion-reduce:active:scale-100"
                          >
                            <span className="flex items-center gap-1 min-w-0">
                              <span className="text-[10px] font-mono font-bold text-ink-3 w-3 shrink-0">{idx + 1}</span>
                              <span className="text-[13px] font-bold text-white truncate" title={p.name}>
                                {p.name}
                              </span>
                            </span>
                            <span className="shrink-0 font-mono text-[11px] text-ink-2 tabular-nums whitespace-nowrap">
                              ERA {p.era == null ? '—' : p.era.toFixed(2)} · {p.so}K
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          <p className="text-[10.5px] text-ink-3 leading-relaxed">
            지난 기록 기반 분석 · 리그 평균은 같은 리그 팀 평균 · 예측 수치 없음 · 몰수 경기 제외
          </p>
        </>
      )}
    </section>
  );
}

export default TeamMatchupCard;
