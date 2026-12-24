import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Crown, Flame, RefreshCw, Target } from 'lucide-react';
import {
  SIM_LEAGUE_TABS,
  loadSeasonSim2027,
  type Sim2027Data,
  type Sim2027LeagueId,
  type Sim2027Team
} from '../seasonSim2027';
import { MethodologyDetails } from './Shared';

type Props = {
  /** 팀명 클릭 → 해당 팀의 2026 팀 전력(로스터) 화면으로 이동 */
  onPickTeam: (team: string, leagueId: Sim2027LeagueId) => void;
};

function formatPct(value: number, digits = 1): string {
  return `${value.toFixed(digits)}%`;
}

function formatWinPct(value: number): string {
  const fixed = value.toFixed(3);
  return fixed.startsWith('0.') ? fixed.slice(1) : fixed;
}

const MEDALS = ['🥇', '🥈', '🥉'];

export function SeasonSim2027Panel({ onPickTeam }: Props) {
  const [data, setData] = useState<Sim2027Data | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [leagueId, setLeagueId] = useState<Sim2027LeagueId>('bukwon');

  const load = useCallback(() => {
    let alive = true;
    setStatus('loading');
    loadSeasonSim2027()
      .then((d) => {
        if (!alive) return;
        setData(d);
        setStatus('ready');
      })
      .catch(() => {
        if (alive) setStatus('error');
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => load(), [load]);

  const league = data?.leagues[leagueId] ?? null;
  const teams = league?.teamList ?? [];
  const maxChamp = useMemo(
    () => teams.reduce((m, t) => Math.max(m, t.champProb), 0) || 1,
    [teams]
  );
  const podium = teams.slice(0, 3);

  if (status === 'loading' || !data) {
    if (status === 'error') {
      return (
        <section className="rounded-2xl border border-line bg-card p-6 text-center space-y-3">
          <p className="text-sm font-bold text-white">2027 시뮬레이션 데이터를 불러오지 못했습니다.</p>
          <p className="text-xs text-ink-2">잠시 후 다시 시도해 주세요.</p>
          <button
            type="button"
            onClick={() => load()}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-card-2 border border-line text-xs font-bold text-white hover:border-amber-300/50"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 다시 불러오기
          </button>
        </section>
      );
    }
    return (
      <section className="space-y-3" aria-busy="true">
        <div className="h-36 rounded-2xl bg-card animate-pulse" />
        <div className="rounded-2xl bg-card p-3 space-y-2.5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-12 rounded-lg bg-card-2 animate-pulse" />
          ))}
        </div>
      </section>
    );
  }

  const meta = data.meta;
  const model = meta.model;

  return (
    <section className="space-y-3" aria-label="2027 우승 확률 시뮬레이터">
      {/* 헤더 + 리그 전환 + 우승 유력 TOP 3 */}
      <div className="rounded-2xl border border-amber-400/25 bg-gradient-to-br from-[#151d36] via-card to-card p-3.5 sm:p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-black tracking-[0.18em] text-amber-300/80">2027 PRESEASON PROJECTION</p>
            <h2 className="mt-0.5 text-lg sm:text-xl font-black text-white leading-tight inline-flex items-center gap-1.5">
              <Flame className="w-5 h-5 text-amber-400 shrink-0" />
              2027 우승 확률 · 예상 순위
            </h2>
            <p className="mt-1 text-[11px] text-ink-2 leading-snug">
              <span className="font-bold text-amber-200/90">{meta.basisLabel}</span> · {meta.simulations.toLocaleString()}회 몬테카를로 · 고정 시드 {meta.seed}
            </p>
          </div>
          <span className="shrink-0 mt-0.5 rounded-md border border-amber-300/30 bg-amber-300/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 whitespace-nowrap">
            2027 편성 확정 전
          </span>
        </div>

        {/* 북원(2부) / 영서(3부) 전환 */}
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-canvas/80 p-1" role="tablist" aria-label="리그 선택">
          {SIM_LEAGUE_TABS.map((tab) => {
            const active = tab.id === leagueId;
            const count = data.leagues[tab.id]?.teams ?? 0;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setLeagueId(tab.id)}
                className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-amber-400 text-[#1a1a1f] shadow-sm'
                    : 'text-ink-2 hover:text-white'
                }`}
              >
                <span>{tab.name}</span>
                <span className={`text-[10px] font-medium ${active ? 'text-[#1a1a1f]/70' : 'text-ink-3'}`}>
                  {tab.division} · {count}팀
                </span>
              </button>
            );
          })}
        </div>

        {/* 우승 유력 TOP 3 */}
        {league && podium.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {podium.map((t, idx) => (
              <button
                key={t.clubId}
                type="button"
                onClick={() => onPickTeam(t.team, leagueId)}
                aria-label={`${t.team} 2026 팀 전력 보기`}
                title={`${t.team} 2026 팀 전력으로 이동`}
                className={`group rounded-xl border p-2.5 text-left transition-colors ${
                  idx === 0
                    ? 'border-amber-300/45 bg-gradient-to-br from-amber-400/15 to-transparent hover:border-amber-300/80'
                    : 'border-line bg-card-2/60 hover:border-amber-300/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-base leading-none">{MEDALS[idx]}</span>
                  <span className="text-[10px] font-bold text-ink-3 tabular-nums">파워 #{t.powerRank}</span>
                </div>
                <p className="mt-1.5 text-[13px] font-black text-white truncate group-hover:text-amber-100">{t.team}</p>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span className="text-lg font-black text-amber-300 tabular-nums leading-none">{formatPct(t.champProb)}</span>
                  <span className="text-[10px] text-ink-3">우승 확률</span>
                </div>
                <p className="mt-1 text-[10px] text-ink-2 tabular-nums">
                  PO {formatPct(t.poProb)} · 예상 {t.expW.toFixed(1)}승 {t.expL.toFixed(1)}패
                </p>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 팀별 표 (우승 확률 막대 + PO 확률 + 예상 승패) */}
      {league && (
        <div className="rounded-2xl border border-line bg-card overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-card-2/60 border-b border-line/70">
            <div className="flex items-center gap-1.5 min-w-0">
              <Crown className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <h3 className="text-[13px] font-black text-white truncate">
                {league.name} <span className="text-ink-3 font-bold">({league.division})</span> 예상 순위
              </h3>
            </div>
            <span className="shrink-0 text-[10px] text-ink-3 tabular-nums">
              {league.teams}팀 · 팀당 {league.gamesPerTeam}경기 · PO {league.playoffTeams}팀
            </span>
          </div>

          {/* 데스크톱 헤더 */}
          <div className="hidden sm:grid grid-cols-[34px_minmax(0,1fr)_112px_92px_104px] gap-2 px-3 py-1.5 text-[10px] font-bold text-ink-3 border-b border-line/50">
            <span>순위</span>
            <span>팀 (클릭 → 팀 전력)</span>
            <span className="text-right">예상 승-패 · 승률</span>
            <span className="text-right">PO 진출</span>
            <span className="text-right">우승 확률</span>
          </div>

          <ul>
            {teams.map((t, idx) => (
              <TeamSimRow
                key={t.clubId}
                rank={idx + 1}
                team={t}
                maxChamp={maxChamp}
                onPick={() => onPickTeam(t.team, leagueId)}
              />
            ))}
          </ul>

          <p className="px-3 py-2 text-[10px] text-ink-3 border-t border-line/50 leading-relaxed">
            ※ 우승 확률 막대는 1위 팀 대비 상대 길이입니다. 팀명을 누르면 해당 팀의 2026 팀 전력 화면으로 이동합니다.
          </p>
        </div>
      )}

      <MethodologyDetails summary="2027 시뮬레이션 방법론 · 가정">
        <p>
          <strong className="text-slate-200">{meta.basisLabel}</strong> — 2027 참가 팀·리그 편성은 아직 확정 전이라 2026 시즌
          참가 팀(북원 {data.leagues.bukwon.teams}팀 · 영서 {data.leagues.yeongseo.teams}팀)을 그대로 기준으로 계산했습니다.
        </p>
        <p>
          <strong className="text-slate-200">팀 전력 레이팅</strong> = {model.eloWeight} × Elo(club_id, 2008~2026 전체) +{' '}
          {model.recentWeight} × 최근 3시즌 환산 Elo. 최근 3시즌은 2026·2025·2024 정규시즌 득실점 피타고리안(지수{' '}
          {model.pythagoreanExponent})을 {model.recentSeasonWeights['2026']}/{model.recentSeasonWeights['2025']}/
          {model.recentSeasonWeights['2024']} 가중 평균한 기대 승률을 Elo 스케일(1500 + 400·log10(p/(1−p)))로 환산했습니다.
        </p>
        <p>
          <strong className="text-slate-200">몬테카를로 {meta.simulations.toLocaleString()}회 (고정 시드 {meta.seed})</strong> — 리그 내 단일
          라운드 로빈(북원 팀당 16경기 · 영서 팀당 14경기)을 돌린 뒤 상위 7팀이 2026 협회 플레이오프 포맷으로 겨룹니다:{' '}
          {model.playoffFormat}
        </p>
        <p>
          <strong className="text-slate-200">경기 승률</strong> = {model.winProbability}. 무승부는 없고, 순위 동률은 전력 레이팅
          상위 팀을 우선했습니다. 원천은 2008~2026 정규시즌(2010·몰수 제외)과 기존 Elo(<code className="text-[10px]">game_ml_insights.json</code>)
          입니다.
        </p>
        <p className="text-ink-3">
          한계: 부상·이적·신규 팀·전력 변동, 홈·원정 이점, 무승부 가능성은 반영하지 않은 사전 추정치입니다. 2027 참가팀이 확정되면
          다시 산출해야 합니다.
        </p>
      </MethodologyDetails>
    </section>
  );
}

function TeamSimRow({
  rank,
  team,
  maxChamp,
  onPick
}: {
  rank: number;
  team: Sim2027Team;
  maxChamp: number;
  onPick: () => void;
}) {
  const champWidth = Math.max(2, Math.min(100, (team.champProb / maxChamp) * 100));
  const poWidth = Math.max(0, Math.min(100, team.poProb));
  const isTop3 = rank <= 3;

  return (
    <li className="border-t border-line/50 first:border-t-0">
      <div className="grid grid-cols-[26px_minmax(0,1fr)] sm:grid-cols-[34px_minmax(0,1fr)_112px_92px_104px] gap-x-2 gap-y-1 items-center px-3 py-2.5">
        {/* 순위 */}
        <span
          className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-[11px] font-black tabular-nums ${
            isTop3
              ? 'bg-amber-400/20 border border-amber-300/40 text-amber-200'
              : 'bg-canvas text-ink-2 border border-line/60'
          }`}
        >
          {rank}
        </span>

        {/* 팀명 + 모바일 요약 + 막대 */}
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onPick}
              aria-label={`${team.team} 2026 팀 전력 보기`}
              title={`${team.team} 2026 팀 전력으로 이동`}
              className="min-w-0 inline-flex items-center gap-0.5 text-left text-[13px] font-black text-white hover:text-amber-200 transition-colors"
            >
              <span className="truncate">{team.team}</span>
              <ChevronRight className="w-3.5 h-3.5 text-ink-3 shrink-0" />
            </button>
            <span className="sm:hidden shrink-0 text-[13px] font-black text-amber-300 tabular-nums">
              {formatPct(team.champProb)}
            </span>
          </div>

          <div className="mt-1 space-y-1">
            <div
              className="h-1.5 rounded-full bg-canvas overflow-hidden"
              title={`우승 확률 ${formatPct(team.champProb)} (1위 팀 대비 막대)`}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300"
                style={{ width: `${champWidth}%` }}
              />
            </div>
            <div
              className="h-1 rounded-full bg-canvas overflow-hidden"
              title={`플레이오프 진출 확률 ${formatPct(team.poProb)}`}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-300"
                style={{ width: `${poWidth}%` }}
              />
            </div>
          </div>

          {/* 모바일 상세 */}
          <p className="sm:hidden mt-1 text-[10px] text-ink-2 tabular-nums flex items-center justify-between gap-2">
            <span>
              예상 <b className="text-slate-200">{team.expW.toFixed(1)}승 {team.expL.toFixed(1)}패</b> · 승률 {formatWinPct(team.expWinPct)}
            </span>
            <span className="shrink-0 text-emerald-300 font-bold inline-flex items-center gap-0.5">
              <Target className="w-3 h-3" /> PO {formatPct(team.poProb)}
            </span>
          </p>
          <p className="hidden sm:block mt-1 text-[10px] text-ink-3 tabular-nums">
            파워 #{team.powerRank} · 레이팅 {team.rating.toFixed(1)} · 최근 3시즌 피타고리안 {Math.round(team.pyth3 * 100)}%
          </p>
        </div>

        {/* 데스크톱: 예상 승-패 */}
        <span className="hidden sm:block text-right text-[11px] text-ink-2 tabular-nums leading-tight">
          <b className="block text-slate-100">
            {team.expW.toFixed(1)}승 {team.expL.toFixed(1)}패
          </b>
          승률 {formatWinPct(team.expWinPct)}
        </span>

        {/* 데스크톱: PO 확률 */}
        <span className="hidden sm:block text-right text-[12px] font-black text-emerald-300 tabular-nums">
          {formatPct(team.poProb)}
        </span>

        {/* 데스크톱: 우승 확률 */}
        <span className="hidden sm:block text-right text-[13px] font-black text-amber-300 tabular-nums">
          {formatPct(team.champProb)}
        </span>
      </div>
    </li>
  );
}

export default SeasonSim2027Panel;
