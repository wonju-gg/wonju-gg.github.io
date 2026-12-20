import { useMemo, useState } from 'react';
import { Flame, Shield, Sparkles, Users } from 'lucide-react';
import {
  TIER_LIST,
  formatInnings,
  formatRate,
  type BatterBaselines,
  type PitcherBaselines
} from '../domain';
import { buildTeamLeaderboard, buildTeamSummary, getTeamDirectory, getTeamYears } from '../team';
import { PageHero, Pill } from './Chrome';
import { DivisionChip, TierBadge } from './Shared';
import { LineupOptimizerPanel } from './LineupOptimizerPanel';

export default function TeamView({
  batters,
  pitchers,
  batterBaselines,
  pitcherBaselines,
  eraBasis,
  setEraBasis,
  selectedTeam,
  selectedYear,
  onSelectTeam,
  onSelectYear,
  onOpenPlayer
}: {
  batters: any[];
  pitchers: any[];
  batterBaselines: BatterBaselines;
  pitcherBaselines: PitcherBaselines;
  eraBasis: number;
  setEraBasis: (b: number) => void;
  selectedTeam: string;
  selectedYear: string;
  onSelectTeam: (team: string) => void;
  onSelectYear: (year: string) => void;
  onOpenPlayer: (id: string, type?: 'BATTER' | 'PITCHER') => void;
}) {
  const [teamQuery, setTeamQuery] = useState('');
  const [leagueFilter, setLeagueFilter] = useState<'전체 리그' | '북원리그' | '영서리그'>('전체 리그');
  const [teamSort, setTeamSort] = useState<'ops' | 'era' | 'highTier'>('ops');
  const [teamSubTab, setTeamSubTab] = useState<'roster' | 'lineup'>('roster');
  const years = useMemo(() => getTeamYears(batters, pitchers), [batters, pitchers]);
  const activeYear = selectedYear || years[0] || '2026';

  const directory = useMemo(
    () => getTeamDirectory(batters, pitchers, activeYear, leagueFilter),
    [batters, pitchers, activeYear, leagueFilter]
  );

  const filteredDirectory = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    if (!q) return directory;
    return directory.filter((d) => d.team.toLowerCase().includes(q));
  }, [directory, teamQuery]);

  const activeTeam =
    selectedTeam && directory.some((d) => d.team === selectedTeam)
      ? selectedTeam
      : directory[0]?.team || '';

  const allTeamBoard = useMemo(() => {
    const rows = buildTeamLeaderboard({
      batters,
      pitchers,
      batterBaselines,
      pitcherBaselines,
      year: activeYear,
      eraBasis
    });
    rows.sort((a, b) => {
      if (teamSort === 'era') {
        if ((a.teamEra == null) !== (b.teamEra == null)) return a.teamEra == null ? 1 : -1;
        return (a.teamEra ?? 999) - (b.teamEra ?? 999);
      }
      if (teamSort === 'highTier') {
        return b.highTierCount - a.highTierCount || b.teamOps - a.teamOps;
      }
      return b.teamOps - a.teamOps;
    });
    return rows;
  }, [batters, pitchers, batterBaselines, pitcherBaselines, activeYear, eraBasis, teamSort]);

  const teamBoard = useMemo(() => {
    if (leagueFilter === '전체 리그') return allTeamBoard;
    const rows = buildTeamLeaderboard({
      batters,
      pitchers,
      batterBaselines,
      pitcherBaselines,
      year: activeYear,
      eraBasis,
      leagueFilter
    });
    rows.sort((a, b) => {
      if (teamSort === 'era') {
        if ((a.teamEra == null) !== (b.teamEra == null)) return a.teamEra == null ? 1 : -1;
        return (a.teamEra ?? 999) - (b.teamEra ?? 999);
      }
      if (teamSort === 'highTier') {
        return b.highTierCount - a.highTierCount || b.teamOps - a.teamOps;
      }
      return b.teamOps - a.teamOps;
    });
    return rows;
  }, [allTeamBoard, batters, pitchers, batterBaselines, pitcherBaselines, activeYear, eraBasis, leagueFilter, teamSort]);

  const summary = useMemo(
    () =>
      activeTeam
        ? buildTeamSummary({
            batters,
            pitchers,
            batterBaselines,
            pitcherBaselines,
            team: activeTeam,
            year: activeYear,
            eraBasis,
            leagueFilter
          })
        : null,
    [activeTeam, activeYear, batters, pitchers, batterBaselines, pitcherBaselines, eraBasis, leagueFilter]
  );

  return (
    <>
      <PageHero
        title="팀 전력 · 로스터"
        subtitle="소속 타자·투수 시즌 기록을 합산해 팀 공격력, 마운드 지표, 7이닝 타순 최적화와 팀 대결을 한눈에 확인합니다."
      >
        <Pill tone="brand">{activeYear === 'ALL' ? '역대 통산' : `${activeYear} 시즌`}</Pill>
        {leagueFilter !== '전체 리그' && (
          <Pill tone="emerald">{leagueFilter === '북원리그' ? '북원 (2부)' : '영서 (3부)'}</Pill>
        )}
        <Pill>{directory.length}개 팀</Pill>
      </PageHero>

      <main className="flex-1 max-w-[1240px] w-full mx-auto px-4 py-6 space-y-5">
        {/* 팀 & 시즌 선택 */}
        <section className="bg-card rounded-xl p-4 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeYear}
                onChange={(e) => onSelectYear(e.target.value)}
                className="h-10 rounded-lg bg-card-2 px-3 text-sm font-medium text-white outline-none focus:ring-1 focus:ring-brand cursor-pointer"
                aria-label="팀 시즌 선택"
              >
                <option value="ALL" className="bg-card-2">역대 통산</option>
                {years.map((y) => (
                  <option key={y} value={y} className="bg-card-2">{y}년</option>
                ))}
              </select>

              <div className="inline-flex h-10 items-center bg-canvas p-1 rounded-lg">
                {([
                  ['전체 리그', '전체'],
                  ['북원리그', '북원 (2부)'],
                  ['영서리그', '영서 (3부)']
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setLeagueFilter(val)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                      leagueFilter === val ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <select
                value={activeTeam}
                onChange={(e) => onSelectTeam(e.target.value)}
                className="h-10 rounded-lg bg-card-2 px-3 text-sm font-bold text-white outline-none focus:ring-1 focus:ring-brand cursor-pointer max-w-[240px]"
                aria-label="팀 선택"
              >
                {directory.map((d) => (
                  <option key={d.team} value={d.team} className="bg-card-2">
                    {d.team} ({d.players}명)
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={teamQuery}
                onChange={(e) => setTeamQuery(e.target.value)}
                placeholder="팀 빠른 필터..."
                className="h-10 w-40 rounded-lg bg-canvas px-3 text-xs text-white placeholder:text-ink-3 outline-none focus:ring-1 focus:ring-brand"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
              <div className="inline-flex bg-canvas p-1 rounded-lg">
                <button
                  onClick={() => setTeamSubTab('roster')}
                  className={`px-3 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                    teamSubTab === 'roster' ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  전력 · 로스터
                </button>
                <button
                  onClick={() => setTeamSubTab('lineup')}
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                    teamSubTab === 'lineup' ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  7이닝 타순 최적화
                </button>
              </div>

              <div className="inline-flex items-center gap-1 bg-canvas p-1 rounded-lg">
                <span className="text-[11px] text-ink-2 px-1.5 font-semibold whitespace-nowrap">투수 기준</span>
                {[7, 9].map((basis) => (
                  <button
                    key={basis}
                    onClick={() => setEraBasis(basis)}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                      eraBasis === basis ? 'bg-brand text-white' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {basis}이닝
                  </button>
                ))}
              </div>
            </div>
          </div>

          {teamQuery.trim() && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {filteredDirectory.slice(0, 12).map((d) => (
                <button
                  key={d.team}
                  onClick={() => {
                    onSelectTeam(d.team);
                    setTeamQuery('');
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    d.team === activeTeam ? 'bg-brand text-white' : 'bg-card-2 text-ink-2 hover:text-white'
                  }`}
                >
                  {d.team}
                </button>
              ))}
            </div>
          )}
        </section>

        {summary && teamSubTab === 'lineup' && (
          <LineupOptimizerPanel
            summary={summary}
            teamBoard={teamBoard}
            allTeamBoard={allTeamBoard}
            batters={batters}
            pitchers={pitchers}
            batterBaselines={batterBaselines}
            activeYear={activeYear}
            leagueFilter={leagueFilter}
            eraBasis={eraBasis}
            onOpenPlayer={onOpenPlayer}
          />
        )}

        {summary && teamSubTab === 'roster' && (
          <>
            {/* 팀 헤더 & 3단 요약 */}
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* 공격력 */}
              <div className="bg-card rounded-xl p-4 space-y-3 min-w-0">
                <div className="flex items-start sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Flame className="w-4 h-4 text-amber-400 shrink-0" />
                    <h2 className="text-base font-bold text-white leading-snug">
                      {summary.team} <span className="whitespace-nowrap">공격력</span>
                    </h2>
                  </div>
                  <div className="shrink-0">
                    <DivisionChip league={summary.league} groupCode={summary.leagueGroupCode} />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-card-2 rounded-lg p-2.5">
                    <p className="text-[11px] text-ink-3">팀 타율</p>
                    <p className="text-base font-black font-mono text-white tabular-nums">
                      {formatRate(summary.teamBatting.avg)}
                    </p>
                  </div>
                  <div className="bg-card-2 rounded-lg p-2.5">
                    <p className="text-[11px] text-ink-3">팀 OPS</p>
                    <p className="text-base font-black font-mono text-amber-300 tabular-nums">
                      {summary.teamBatting.ops.toFixed(3)}
                    </p>
                  </div>
                  <div className="bg-card-2 rounded-lg p-2.5">
                    <p className="text-[11px] text-ink-3">wRC+(추정)</p>
                    <p className="text-base font-black font-mono text-brand-soft tabular-nums">
                      {summary.teamBatting.wrcPlus == null ? '—' : Math.round(summary.teamBatting.wrcPlus)}
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-ink-2 tabular-nums">
                  안타 {summary.teamBatting.h.toLocaleString()} · 홈런 {summary.teamBatting.hr} · 득점 {summary.teamBatting.r.toLocaleString()} · 도루 {summary.teamBatting.sb}
                  {summary.teamGames ? ` · 팀 경기 ${summary.teamGames}` : ''}
                </p>
              </div>

              {/* 마운드 */}
              <div className="bg-card rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-emerald-400" />
                    <h2 className="text-base font-bold text-white">팀 마운드</h2>
                  </div>
                  <Pill>{summary.pitcherRoster.length}명 등판</Pill>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-card-2 rounded-lg p-2.5">
                    <p className="text-[11px] text-ink-3">ERA({eraBasis}회)</p>
                    <p className="text-base font-black font-mono text-brand-soft tabular-nums">
                      {summary.teamPitching.eraSafe == null ? '—' : summary.teamPitching.eraSafe.toFixed(2)}
                    </p>
                  </div>
                  <div className="bg-card-2 rounded-lg p-2.5">
                    <p className="text-[11px] text-ink-3">WHIP</p>
                    <p className="text-base font-black font-mono text-white tabular-nums">
                      {summary.teamPitching.whipSafe == null ? '—' : summary.teamPitching.whipSafe.toFixed(2)}
                    </p>
                  </div>
                  <div className="bg-card-2 rounded-lg p-2.5">
                    <p className="text-[11px] text-ink-3">FIP(참고)</p>
                    <p className="text-base font-black font-mono text-amber-300 tabular-nums">
                      {summary.teamPitching.fip == null ? '—' : summary.teamPitching.fip.toFixed(2)}
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-ink-2 tabular-nums">
                  총 {summary.teamPitching.ipDisplay}이닝 · 탈삼진 {summary.teamPitching.so} · 볼넷 {summary.teamPitching.bb}
                </p>
              </div>

              {/* 팀 티어 분포 & 간판 선수 */}
              <div className="bg-card rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-brand-soft" />
                    <h2 className="text-base font-bold text-white">팀 티어 분포</h2>
                  </div>
                  <span className="text-[11px] text-ink-3">타자 {summary.batterRoster.length} · 투수 {summary.pitcherRoster.length}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {TIER_LIST.map((t) => {
                    const cnt = summary.tierDistribution.counts[t] || 0;
                    if (cnt === 0) return null;
                    return (
                      <span key={t} className="inline-flex items-center gap-1 bg-card-2 px-2 py-1 rounded-md text-[11px] font-bold text-slate-200 tabular-nums">
                        {t} <strong className="text-brand-soft">{cnt}</strong>
                      </span>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {summary.topBatter && (
                    <button
                      onClick={() => onOpenPlayer(summary.topBatter.player.id, 'BATTER')}
                      className="bg-card-2 hover:bg-white/[0.06] rounded-lg p-2.5 text-left transition-colors"
                    >
                      <p className="text-[11px] text-amber-300 font-bold">간판 타자</p>
                      <p className="font-bold text-white truncate">{summary.topBatter.player.name}</p>
                      <p className="text-[11px] font-mono text-ink-2">OPS {summary.topBatter.stats.ops.toFixed(3)}</p>
                    </button>
                  )}
                  {summary.topPitcher && (
                    <button
                      onClick={() => onOpenPlayer(summary.topPitcher.player.id, 'PITCHER')}
                      className="bg-card-2 hover:bg-white/[0.06] rounded-lg p-2.5 text-left transition-colors"
                    >
                      <p className="text-[11px] text-emerald-300 font-bold">팀 에이스</p>
                      <p className="font-bold text-white truncate">{summary.topPitcher.player.name}</p>
                      <p className="text-[11px] font-mono text-ink-2">
                        ERA {summary.topPitcher.stats.eraSafe == null ? '—' : summary.topPitcher.stats.eraSafe.toFixed(2)}
                      </p>
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* 타자 / 투수 로스터 */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
              <div className="bg-card rounded-xl overflow-hidden min-w-0">
                <div className="px-4 py-3 bg-card-2 border-b border-line/70 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">소속 타자 로스터 <span className="text-[11px] font-normal text-ink-3">· 티어순</span></h3>
                  <span className="text-xs text-ink-3">{summary.batterRoster.length}명</span>
                </div>
                <div className="overflow-x-auto max-h-[540px]">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead className="sticky top-0 bg-card-2 border-b border-line text-[11px] text-ink-2 whitespace-nowrap">
                      <tr>
                        <th className="py-2 px-2.5 sm:px-3">선수</th>
                        <th className="py-2 px-1.5 sm:px-2 text-center">티어</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">타석</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">타율</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">홈런</th>
                        <th className="py-2 px-2.5 sm:px-3 text-right">OPS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-canvas">
                      {summary.batterRoster.map((r) => (
                        <tr
                          key={r.player.id}
                          onClick={() => onOpenPlayer(r.player.id, 'BATTER')}
                          className="hover:bg-white/[0.04] cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-2.5 sm:px-3 font-semibold text-white">
                            <span className="block max-w-[84px] sm:max-w-none truncate" title={r.player.name}>{r.player.name}</span>
                          </td>
                          <td className="py-2.5 px-1.5 sm:px-2 text-center whitespace-nowrap"><TierBadge tier={r.tier} size="sm" /></td>
                          <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-ink-2 tabular-nums whitespace-nowrap">{r.stats.pa}</td>
                          <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-white tabular-nums whitespace-nowrap">{formatRate(r.stats.avg)}</td>
                          <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-amber-200 tabular-nums whitespace-nowrap">{r.stats.hr}</td>
                          <td className="py-2.5 px-2.5 sm:px-3 text-right font-mono font-bold text-amber-300 tabular-nums whitespace-nowrap">{r.stats.ops.toFixed(3)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-card rounded-xl overflow-hidden min-w-0">
                <div className="px-4 py-3 bg-card-2 border-b border-line/70 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">소속 투수 로스터 <span className="text-[11px] font-normal text-ink-3">· 티어순</span></h3>
                  <span className="text-xs text-ink-3">{summary.pitcherRoster.length}명</span>
                </div>
                <div className="overflow-x-auto max-h-[540px]">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead className="sticky top-0 bg-card-2 border-b border-line text-[11px] text-ink-2 whitespace-nowrap">
                      <tr>
                        <th className="py-2 px-2.5 sm:px-3">선수</th>
                        <th className="py-2 px-1.5 sm:px-2 text-center">티어</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">이닝</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">승-패</th>
                        <th className="py-2 px-1.5 sm:px-2 text-right">탈삼진</th>
                        <th className="py-2 px-2.5 sm:px-3 text-right">ERA</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-canvas">
                      {summary.pitcherRoster.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-xs text-ink-3">등판 투수 기록이 없습니다.</td>
                        </tr>
                      ) : (
                        summary.pitcherRoster.map((r) => (
                          <tr
                            key={r.player.id}
                            onClick={() => onOpenPlayer(r.player.id, 'PITCHER')}
                            className="hover:bg-white/[0.04] cursor-pointer transition-colors"
                          >
                            <td className="py-2.5 px-2.5 sm:px-3 font-semibold text-white">
                              <span className="block max-w-[84px] sm:max-w-none truncate" title={r.player.name}>{r.player.name}</span>
                            </td>
                            <td className="py-2.5 px-1.5 sm:px-2 text-center whitespace-nowrap"><TierBadge tier={r.tier} size="sm" /></td>
                            <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-white tabular-nums whitespace-nowrap">{formatInnings(r.stats.outs)}</td>
                            <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-ink-2 tabular-nums whitespace-nowrap">{r.stats.w}-{r.stats.l}</td>
                            <td className="py-2.5 px-1.5 sm:px-2 text-right font-mono text-amber-200 tabular-nums whitespace-nowrap">{r.stats.so}</td>
                            <td className="py-2.5 px-2.5 sm:px-3 text-right font-mono font-bold text-brand-soft tabular-nums whitespace-nowrap">
                              {r.stats.eraSafe == null ? '—' : r.stats.eraSafe.toFixed(2)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            {/* 전체 팀 순위 비교표 */}
            <section className="bg-card rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-card-2 border-b border-line/70 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">전체 팀 전력 비교표</h3>
                  <p className="text-[11px] text-ink-3">팀을 클릭하면 위 상세 전력과 로스터가 전환됩니다.</p>
                </div>
                <div className="inline-flex bg-canvas p-1 rounded-lg">
                  {([
                    ['ops', '팀 OPS 순'],
                    ['era', '팀 ERA 순'],
                    ['highTier', 'S+·S 보유 순']
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setTeamSort(key)}
                      className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                        teamSort === key ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto max-h-[420px]">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead className="sticky top-0 bg-card-2 border-b border-line text-[11px] text-ink-2 whitespace-nowrap">
                    <tr>
                      <th className="py-2 px-1.5 sm:px-3 w-7 sm:w-10">순위</th>
                      <th className="py-2 px-1 sm:px-3">팀</th>
                      <th className="py-2 px-2 hidden sm:table-cell">리그</th>
                      <th className="py-2 px-1 sm:px-2 text-right"><span className="hidden sm:inline">팀 </span>타율</th>
                      <th className="py-2 px-1 sm:px-2 text-right"><span className="hidden sm:inline">팀 </span>OPS</th>
                      <th className="py-2 px-2 text-right hidden sm:table-cell">wRC+</th>
                      <th className="py-2 px-1 sm:px-2 text-right">ERA<span className="hidden sm:inline">({eraBasis}회)</span></th>
                      <th className="py-2 px-1.5 sm:px-3 text-right">S+·S</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-canvas">
                    {teamBoard.map((row, idx) => (
                      <tr
                        key={row.team}
                        onClick={() => {
                          onSelectTeam(row.team);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className={`hover:bg-white/[0.04] cursor-pointer transition-colors ${
                          row.team === activeTeam ? 'bg-brand/10' : ''
                        }`}
                      >
                        <td className="py-2.5 px-1.5 sm:px-3 font-mono font-bold text-ink-2 tabular-nums whitespace-nowrap">{idx + 1}</td>
                        <td className="py-2.5 px-1 sm:px-3 font-semibold text-white">
                          <span className="block max-w-[78px] sm:max-w-none truncate" title={row.team}>{row.team}</span>
                        </td>
                        <td className="py-2.5 px-2 hidden sm:table-cell">
                          <DivisionChip league={row.league} groupCode={row.leagueGroupCode} />
                        </td>
                        <td className="py-2.5 px-1 sm:px-2 text-right font-mono text-white tabular-nums whitespace-nowrap">{formatRate(row.teamAvg)}</td>
                        <td className="py-2.5 px-1 sm:px-2 text-right font-mono font-bold text-amber-300 tabular-nums whitespace-nowrap">{row.teamOps.toFixed(3)}</td>
                        <td className="py-2.5 px-2 text-right font-mono text-brand-soft hidden sm:table-cell tabular-nums whitespace-nowrap">
                          {row.wrcPlus == null ? '—' : Math.round(row.wrcPlus)}
                        </td>
                        <td className="py-2.5 px-1 sm:px-2 text-right font-mono text-brand-soft tabular-nums whitespace-nowrap">
                          {row.teamEra == null ? '—' : row.teamEra.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-1.5 sm:px-3 text-right font-mono font-bold text-rose-300 tabular-nums whitespace-nowrap">{row.highTierCount}명</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </>
  );
}
