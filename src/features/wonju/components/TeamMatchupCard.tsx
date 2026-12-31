import { useEffect, useRef } from 'react';
import { Swords } from 'lucide-react';
import { formatRate } from '../domain';
import type { EmblemManifest } from '../schedule';
import {
  formatH2HDate,
  formatH2HRecord,
  formatH2HScore,
  H2H_RESULT_LABEL,
  type H2HResultCode,
  type MatchupKeyBatter,
  type MatchupKeyPitcher,
  type MatchupOpponent,
  type MatchupRecord
} from '../matchup';
import { CustomSelectSheet } from './CustomSelectSheet';
import { TeamEmblem } from './ScheduleGameCard';

export type MatchupSideStats = {
  elo: number | null;
  ops: number | null;
  era: number | null;
};

export type TeamMatchupCardProps = {
  /** 보고 있는 팀(현재 팀명) */
  team: string;
  teamClubId?: string;
  /** 선택된 상대(기준 팀명) */
  opponent: string | null;
  opponents: MatchupOpponent[];
  record: MatchupRecord | null;
  teamStats: MatchupSideStats | null;
  opponentStats: MatchupSideStats | null;
  keyPlayers: { batters: MatchupKeyBatter[]; pitchers: MatchupKeyPitcher[] };
  seasonLabel: string;
  /** 상대가 선택 시즌에 로스터·기록이 있는지 — 옛/타 시즌 팀이면 비교값 없음을 알린다 */
  opponentSeasonAvailable?: boolean;
  loading?: boolean;
  emblemManifest?: EmblemManifest | null;
  onSelectOpponent: (opponent: string) => void;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  /** 카드가 화면에 들어올 때만 team_h2h.json 을 불러오도록 알린다(lazy · 팀 전력 첫 진입 비용 0). */
  onNeedData?: () => void;
};

const RESULT_BADGE: Record<H2HResultCode, string> = {
  W: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300',
  L: 'bg-rose-500/20 border-rose-500/40 text-rose-300',
  D: 'bg-slate-500/20 border-slate-500/40 text-ink-2'
};

function fmtOps(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '—' : formatRate(v);
}

function fmtEra(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '—' : v.toFixed(2);
}

function fmtElo(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '—' : String(Math.round(v));
}

/** 값이 더 좋은 쪽 강조 — 높을수록 좋음(elo·ops) / 낮을수록 좋음(era). 같거나 없으면 강조 없음. */
function betterSide(
  mine: number | null | undefined,
  theirs: number | null | undefined,
  higherIsBetter: boolean
): 'mine' | 'theirs' | null {
  if (mine == null || theirs == null || !Number.isFinite(mine) || !Number.isFinite(theirs)) return null;
  if (Math.abs(mine - theirs) < 1e-9) return null;
  const mineBetter = higherIsBetter ? mine > theirs : mine < theirs;
  return mineBetter ? 'mine' : 'theirs';
}

/**
 * 매치업 프리뷰(상대 팀 비교) 카드 — 팀 전력 탭 안에 들어가는 같은 톤(다크 네이비·골드) 카드.
 * · 역대 상대전적 · 최근 5경기 · 양 팀 시즌 전력 비교 · 상대 주의 선수.
 * · 확률·예측 수치는 표시하지 않는다(사실 집계만).
 */
export function TeamMatchupCard({
  team,
  teamClubId,
  opponent,
  opponents,
  record,
  teamStats,
  opponentStats,
  keyPlayers,
  seasonLabel,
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
    label: `${o.opponent} · 통산 ${o.games}경기${o.sameLeague ? '' : ' (타 리그)'}`
  }));

  const compareRows: {
    key: string;
    label: string;
    mine: number | null;
    theirs: number | null;
    higherIsBetter: boolean;
    fmt: (v: number | null) => string;
  }[] = [
    { key: 'elo', label: 'Elo', mine: teamStats?.elo ?? null, theirs: opponentStats?.elo ?? null, higherIsBetter: true, fmt: fmtElo },
    { key: 'ops', label: '공격력 OPS', mine: teamStats?.ops ?? null, theirs: opponentStats?.ops ?? null, higherIsBetter: true, fmt: fmtOps },
    { key: 'era', label: '수비력 ERA', mine: teamStats?.era ?? null, theirs: opponentStats?.era ?? null, higherIsBetter: false, fmt: fmtEra }
  ];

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
          <span className="text-[11px] font-bold text-ink-3 truncate">상대 팀 비교</span>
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

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start min-w-0">
            {/* ① 역대 상대전적 + 최근 5경기 */}
            <div className="rounded-xl bg-card-2/60 border border-line/60 p-3 space-y-2.5 min-w-0">
              <div data-testid="team-matchup-record-text" className="min-w-0">
                {record ? (
                  <>
                    <div className="flex items-end justify-between gap-2 flex-wrap">
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-ink-3">역대 상대전적</p>
                        <p className="text-lg sm:text-xl font-black text-white font-mono tabular-nums whitespace-nowrap leading-tight">
                          {formatH2HRecord(record)}
                        </p>
                      </div>
                      <p className="text-[11px] font-bold text-ink-2 tabular-nums text-right whitespace-nowrap">
                        통산 {record.games}경기 · 득점 {record.runsFor} / 실점 {record.runsAgainst}
                      </p>
                    </div>
                    <p className="text-[11px] text-ink-3 mt-1">
                      최근 만남 <span className="font-mono tabular-nums">{formatH2HDate(record.lastMeetingDate)}</span>
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-ink-3 py-1">아직 맞대결 기록이 없어요.</p>
                )}
              </div>

              {record && record.recent5.length > 0 && (
                <div data-testid="team-matchup-recent" className="min-w-0">
                  <p className="text-[11px] font-bold text-ink-3">
                    최근 5경기 <span className="font-normal text-ink-3/80">· 최신순</span>
                  </p>
                  <ul className="mt-1 divide-y divide-line/50">
                    {record.recent5.map((g, idx) => (
                      <li
                        key={`${g.date}-${idx}`}
                        data-result={g.result}
                        className="flex items-center gap-2 py-1.5 min-w-0 text-[12px] sm:text-[13px] tabular-nums"
                      >
                        <span
                          className={`shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-[4px] border text-[10.5px] font-bold leading-none ${RESULT_BADGE[g.result] || RESULT_BADGE.D}`}
                        >
                          {H2H_RESULT_LABEL[g.result] || g.result}
                        </span>
                        <span className="shrink-0 font-mono text-ink-2 whitespace-nowrap">{formatH2HDate(g.date)}</span>
                        <span className="shrink-0 font-mono font-bold text-white whitespace-nowrap">{formatH2HScore(g.score)}</span>
                        <span className="ml-auto min-w-0 truncate text-right text-[11px] text-ink-3">
                          {g.stadium || ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* ② 시즌 전력 비교 + ③ 주의 선수 */}
            <div className="space-y-3 min-w-0">
              <div data-testid="team-matchup-compare" className="rounded-xl bg-card-2/60 border border-line/60 p-3 min-w-0">
                <p className="text-[11px] font-bold text-ink-3">
                  시즌 전력 비교 <span className="font-normal text-ink-3/80">· {seasonLabel}</span>
                </p>
                <div className="mt-2 grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5">
                  <span aria-hidden="true" />
                  <span
                    className="text-[11px] font-bold text-gold-soft text-right truncate"
                    title={team}
                  >
                    {team}
                  </span>
                  <span
                    className="text-[11px] font-bold text-sky-300 text-right truncate"
                    title={opponent || ''}
                  >
                    {opponent}
                  </span>
                  {compareRows.map((row) => {
                    const better = betterSide(row.mine, row.theirs, row.higherIsBetter);
                    const mineText = row.fmt(row.mine);
                    const theirsText = row.fmt(row.theirs);
                    return (
                      <div key={row.key} data-metric={row.key} className="contents">
                        <span className="text-[11px] text-ink-3 whitespace-nowrap pr-1">{row.label}</span>
                        <span
                          data-testid={`team-matchup-compare-mine-${row.key}`}
                          className={`text-right font-mono text-[13px] sm:text-sm font-black tabular-nums whitespace-nowrap ${
                            better === 'mine' ? 'text-gold-soft' : 'text-ink-2'
                          }`}
                        >
                          {mineText}
                        </span>
                        <span
                          data-testid={`team-matchup-compare-theirs-${row.key}`}
                          className={`text-right font-mono text-[13px] sm:text-sm font-black tabular-nums whitespace-nowrap ${
                            better === 'theirs' ? 'text-gold-soft' : 'text-ink-2'
                          }`}
                        >
                          {theirsText}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {!opponentSeasonAvailable && (
                  <p className="mt-2 text-[10.5px] text-ink-3 leading-relaxed" data-testid="team-matchup-compare-empty">
                    {opponent}은(는) {seasonLabel} 기록이 없어 이번 시즌 비교값이 비어 있어요.
                  </p>
                )}
              </div>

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
            </div>
          </div>

          <p className="text-[10.5px] text-ink-3 leading-relaxed">
            지난 기록만 비교합니다 · 예측 수치 없음 · 몰수 경기 제외
          </p>
        </>
      )}
    </section>
  );
}

export default TeamMatchupCard;
