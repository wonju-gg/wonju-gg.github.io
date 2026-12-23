import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Award, Camera, Check, Flag, Link2, Search, Sparkles, Swords, TrendingUp, Trophy } from 'lucide-react';
import LEAGUE_RULES from '../../../../config/league-rules.json';
import type { GeneratedShareCard } from '../shareCard';
import { TIER_META, type TierGrade, computeArchetype, computePkmnStatBars, formatRate, getDexBarColor, getDexValueColor, type BatterBaselines, type PitcherBaselines } from '../domain';
import { getPlayerTitleAwards } from '../records';
import { computePlayerBadges, computePlayerMilestones } from '../milestones';
import { loadGameMlInsights, loadMathForecasts, loadPlayersMeta, type GameMlInsightsData, type MathForecastsData, type PlayerBoxMeta, type Wrapped2026RawData } from '../math/mathData';
import { decodeWrappedPlayer } from '../wrapped2026';
import { TopListCard } from './Chrome';
import { ArchetypeChip, DivisionChip, HelpTip, PlayerSearchSelect, TeamBadge, TierBadge } from './Shared';
import { ProfileMathLabCard } from './ProfileMathLabCard';
import { SprayChartCard } from './SprayChartCard';
import { ShareCardPreviewModal } from './ShareCardPreviewModal';
import { SavantPercentileCard } from './SavantPercentileCard';
import { PlayerBadgesBar } from './PlayerBadgesBar';
import { Wrapped2026Modal } from './Wrapped2026Modal';
import type { PlayerSplitsData } from '../playerSplits';
import { getPlayerSplits, getPlayerTraitsMap, getWrapped2026 } from '../dataClient';
import { BatterSplitsSection, PitcherSplitsSection } from './PlayerSplitsCards';

const POS_LABEL_MAP: Record<string, string> = {
  투: '투수',
  포: '포수',
  一: '1루수',
  일: '1루수',
  二: '2루수',
  이: '2루수',
  三: '3루수',
  삼: '3루수',
  유: '유격수',
  좌: '좌익수',
  중: '중견수',
  우: '우익수',
  지: '지명타자',
};

export type ProfileViewProps = {
  allPlayers: any[];
  selectedPlayer: any;
  profileData: any;
  profileType: 'BATTER' | 'PITCHER';
  setProfileType: (t: 'BATTER' | 'PITCHER') => void;
  hasBatterProfile: boolean;
  hasPitcherProfile: boolean;
  profilePeriod: string;
  setProfilePeriod: (p: string) => void;
  setSelectedPlayerId: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  eraBasis: number;
  setEraBasis: (b: number) => void;
  setActiveView: (v: 'leaderboard' | 'records' | 'team' | 'profile' | 'compare') => void;
  openCompareWithPlayer: (p: any) => void;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  openTeamView: (team: string, year?: string) => void;
  topHighlights: { topBatters: any[]; topPitchers: any[] };
  mlInsights: any;
  batters: any[];
  pitchers: any[];
  batterBaselines: BatterBaselines;
  pitcherBaselines: PitcherBaselines;
  selectedPlayerLoading?: boolean;
  isPlayerYearsComplete?: (id: string) => boolean;
  playerDirectoryInfo?: (id: string) => { name?: string; team?: string; latestYear?: number } | null;
};

export default function ProfileView({
  allPlayers,
  selectedPlayer,
  profileData,
  profileType,
  setProfileType,
  hasBatterProfile,
  hasPitcherProfile,
  profilePeriod,
  setProfilePeriod,
  setSelectedPlayerId,
  eraBasis,
  setEraBasis,
  setActiveView,
  openCompareWithPlayer,
  openPlayerProfile,
  openTeamView,
  topHighlights,
  mlInsights,
  batters,
  pitchers,
  batterBaselines,
  pitcherBaselines,
  selectedPlayerLoading = false,
  isPlayerYearsComplete,
  playerDirectoryInfo
}: ProfileViewProps) {
  const [copied, setCopied] = useState(false);
  const [previewCard, setPreviewCard] = useState<GeneratedShareCard | null>(null);
  const [playersMetaMap, setPlayersMetaMap] = useState<Record<string, PlayerBoxMeta> | null>(null);
  const [mathForecasts, setMathForecasts] = useState<MathForecastsData | null>(null);
  const [showAllBadges, setShowAllBadges] = useState(false);
  const [profileTab, setProfileTab] = useState<'summary' | 'scout' | 'records'>('summary');
  const [wrappedRaw, setWrappedRaw] = useState<Wrapped2026RawData | null>(null);
  const [wrappedOpen, setWrappedOpen] = useState(false);
  const [gameMlForPrediction, setGameMlForPrediction] = useState<GameMlInsightsData | null>(null);
  const [traitsMap, setTraitsMap] = useState<any | null>(null);
  const [playerSplitsData, setPlayerSplitsData] = useState<PlayerSplitsData | null>(null);
  const [predictionSourceChecked, setPredictionSourceChecked] = useState(false);

  useEffect(() => {
    let alive = true;
    getPlayerTraitsMap().then((d) => {
      if (alive && d) setTraitsMap(d);
    });
    // 선수 스플릿 경량 JSON — 도감 화면이 열릴 때만 lazy-load (홈 초기 로드 영향 0)
    getPlayerSplits().then((d) => {
      if (alive && d) setPlayerSplitsData(d);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    setShowAllBadges(false);
    setProfileTab('summary');
    setWrappedOpen(false);
    setGameMlForPrediction(null);
    setPredictionSourceChecked(false);
    if (!selectedPlayer) return;
    let alive = true;
    loadPlayersMeta().then((d) => alive && d && setPlayersMetaMap(d));
    loadMathForecasts().then((d) => alive && d && setMathForecasts(d));
    getWrapped2026().then((d) => alive && d && setWrappedRaw(d));
    return () => {
      alive = false;
    };
  }, [selectedPlayer?.id]);

  // 2027 AI 예상(conformal) 보유 여부는 스카우팅 탭에서만 확인해
  // 표본 보정 기대 성적과 같은 선수 페이지에 이중 노출되지 않게 한다.
  useEffect(() => {
    if (!selectedPlayer || profileTab !== 'scout') return;
    if (selectedPlayer.type !== 'BATTER') {
      setGameMlForPrediction(null);
      setPredictionSourceChecked(true);
      return;
    }
    let alive = true;
    setPredictionSourceChecked(false);
    loadGameMlInsights()
      .then((d) => {
        if (!alive) return;
        setGameMlForPrediction(d);
        setPredictionSourceChecked(true);
      })
      .catch(() => {
        if (alive) setPredictionSourceChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [selectedPlayer?.id, selectedPlayer?.type, profileTab]);

  const wrappedEntry = useMemo(() => {
    if (!selectedPlayer) return null;
    return decodeWrappedPlayer(
      wrappedRaw,
      selectedPlayer.id,
      selectedPlayer.type === 'PITCHER' ? 'PITCHER' : 'BATTER'
    );
  }, [wrappedRaw, selectedPlayer]);

  const boxMeta = useMemo(() => {
    if (!selectedPlayer || !playersMetaMap) return null;
    const pm = playersMetaMap[selectedPlayer.id];
    if (!pm) return null;
    const posEntries = Object.entries(pm.pos_starts || pm.pos_all || {}).sort((a, b) => b[1] - a[1]);
    const mainPos = posEntries[0] ? `${POS_LABEL_MAP[posEntries[0][0]] || posEntries[0][0]} (${posEntries[0][1]}선발)` : null;
    const subPos = posEntries[1] ? `${POS_LABEL_MAP[posEntries[1][0]] || posEntries[1][0]}(${posEntries[1][1]})` : null;
    const starterSlots = Object.entries(pm.slots || {})
      .filter(([s]) => Number(s) >= 1 && Number(s) <= 10)
      .sort((a, b) => b[1] - a[1]);
    const mainSlot = starterSlots[0] ? `주 ${starterSlots[0][0]}번타자` : null;
    return {
      mainPos,
      subPos,
      mainSlot,
      mvpCount: pm.mvp_count || 0,
      isTwoWay: pm.is_two_way,
    };
  }, [playersMetaMap, selectedPlayer]);

  const titleAwards = useMemo(() => {
    if (!selectedPlayer) return [];
    return getPlayerTitleAwards({
      playerId: selectedPlayer.id,
      type: selectedPlayer.type,
      batters,
      pitchers,
      batterBaselines,
      pitcherBaselines,
      eraBasis
    });
  }, [selectedPlayer, batters, pitchers, batterBaselines, pitcherBaselines, eraBasis]);

  const milestones = useMemo(() => {
    if (!selectedPlayer) return null;
    return computePlayerMilestones(selectedPlayer.type, selectedPlayer.seasons);
  }, [selectedPlayer]);

  const playerBadges = useMemo(() => {
    if (!selectedPlayer) return [];
    return computePlayerBadges({
      playerId: selectedPlayer.id,
      type: selectedPlayer.type,
      seasons: selectedPlayer.seasons,
      batters,
      pitchers,
      mvpCount: boxMeta?.mvpCount || 0,
      isTwoWayMeta: Boolean(boxMeta?.isTwoWay),
    });
  }, [selectedPlayer, batters, pitchers, boxMeta]);

  // 화면에 함께 보이는 숫자가 '리그 공식'인지 '전팀 합산'인지 '통산'인지 짧게 표기한다.
  const profileBasisLabel = useMemo(() => {
    if (!selectedPlayer) return '';
    if (profilePeriod === 'ALL') return '통산';
    const targetRecords = (selectedPlayer.seasons || []).filter(
      (season: any) => String(season.year) === String(profilePeriod)
    );
    if (targetRecords.length === 0) return `${profilePeriod} 기록`;
    const leagues = new Set(targetRecords.map((season: any) => String(season.league || '')).filter(Boolean));
    const teams = new Set(targetRecords.map((season: any) => String(season.team || '')).filter(Boolean));
    if (targetRecords.length > 1 || leagues.size > 1 || teams.size > 1) {
      return `${profilePeriod} 전체 합산`;
    }
    const league = String(targetRecords[0].league || '');
    const family = league.includes('북원')
      ? '북원'
      : league.includes('영서')
        ? '영서'
        : league.replace(/리그$/, '').trim() || '리그';
    return `${profilePeriod} ${family} 공식`;
  }, [selectedPlayer, profilePeriod]);

  // 티어·점수는 홈 랭킹과 동일하게 단일 시즌의 주 소속(primary) 리그 공식 기록을 기준으로 한다.
  const tierBasisLabel = useMemo(() => {
    if (!selectedPlayer) return '';
    if (profilePeriod === 'ALL') return '통산';
    const targetRecords = (selectedPlayer.seasons || []).filter(
      (season: any) => String(season.year) === String(profilePeriod)
    );
    if (targetRecords.length === 0) return `${profilePeriod} 기록`;
    const primary = targetRecords[0];
    const league = String(primary.league || '');
    const family = league.includes('북원')
      ? '북원'
      : league.includes('영서')
        ? '영서'
        : league.replace(/리그$/, '').trim() || '리그';
    return `${profilePeriod} ${family} 공식`;
  }, [selectedPlayer, profilePeriod]);

  const handleCopy = async () => {
    const { copyShareUrl } = await import('../shareCard');
    const ok = await copyShareUrl();
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };
  if (selectedPlayerLoading) {
    return (
      <div className="space-y-5">
        <section className="bg-card rounded-xl p-10 text-center">
          <h1 className="text-base font-black text-white">선수 시즌 기록 불러오는 중...</h1>
          <p className="mt-2 text-xs text-ink-2">해당 선수의 시즌별 기록을 불러오고 있습니다.</p>
        </section>
      </div>
    );
  }
  if (!selectedPlayer || !profileData) {
    return (
      <div className="space-y-5">
        <section className="bg-card rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-black text-white tracking-tight">선수 도감 검색</h1>
              <p className="mt-1 text-xs text-ink-2">
                원하는 선수 이름, 등번호, 팀명을 입력하거나 아래 TOP 5에서 선수를 선택해 상세 능력치를 확인하세요.
              </p>
            </div>
            <button
              onClick={() => setActiveView('leaderboard')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-card-2 hover:bg-white/[0.06] text-xs font-bold text-slate-300 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              티어 랭킹
            </button>
          </div>

          <div className="max-w-xl">
            <PlayerSearchSelect
              players={allPlayers}
              selectedId=""
              onSelect={(id, type) => openPlayerProfile(id, type)}
              placeholder="이름, 등번호, 팀명 검색..."
            />
          </div>
        </section>

        <section className={`grid grid-cols-1 gap-4 ${topHighlights.topPitchers.length > 0 ? 'lg:grid-cols-2' : ''}`}>
          <TopListCard
            title="타자 TOP 5"
            badge="OPS 기준"
            valueLabel="OPS"
            onOpen={openPlayerProfile}
            rows={topHighlights.topBatters.map((r: any) => ({
              player: r.player,
              team: r.team,
              value: r.stats.ops.toFixed(3),
              note: r.league
            }))}
          />
          {topHighlights.topPitchers.length > 0 && (
            <TopListCard
              title="투수 TOP 5"
              badge={`방어율 (${eraBasis}회)`}
              valueLabel="방어율"
              onOpen={openPlayerProfile}
              rows={topHighlights.topPitchers.map((r: any) => ({
                player: r.player,
                team: r.team,
                value: r.stats.era.toFixed(2),
                note: r.league
              }))}
            />
          )}
        </section>
      </div>
    );
  }

  return (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => setActiveView('leaderboard')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-card hover:bg-white/[0.04] border border-line text-xs font-bold text-slate-300 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  랭킹 목록
                </button>
                <button
                  onClick={() => setSelectedPlayerId('')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-card hover:bg-white/[0.04] border border-line text-xs font-bold text-ink-2 hover:text-white transition-colors"
                >
                  <Search className="w-3.5 h-3.5" />
                  도감 검색
                </button>
                {hasBatterProfile && hasPitcherProfile && (
                  <div className="inline-flex bg-canvas p-1 rounded-lg">
                    {(['BATTER', 'PITCHER'] as const).map((role) => (
                      <button
                        key={role}
                        onClick={() => setProfileType(role)}
                        className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                          (selectedPlayer.type || profileType) === role
                            ? role === 'BATTER'
                              ? 'bg-amber-400 text-canvas'
                              : 'bg-emerald-400 text-canvas'
                            : 'text-ink-2 hover:text-white'
                        }`}
                      >
                        {role === 'BATTER' ? '타자 기록' : '투수 기록'}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  onClick={() => openCompareWithPlayer(selectedPlayer)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand/15 hover:bg-brand/25 border border-brand/40 text-xs font-bold text-brand-soft transition-colors"
                >
                  <Swords className="w-3.5 h-3.5" />
                  1:1 비교
                </button>
                <button
                  onClick={async () => {
                    const { renderProfileShareCard } = await import('../shareCard');
                    const s = profileData.activeStats;
                    const arch = computeArchetype(selectedPlayer.type, s);
                    const card = renderProfileShareCard({
                      name: selectedPlayer.name,
                      backNumber: selectedPlayer.backNumber,
                      type: selectedPlayer.type,
                      periodLabel: profilePeriod === 'ALL' ? '역대 통산' : `${profilePeriod} 시즌`,
                      team: selectedPlayer.seasons[0]?.team || '소속 미상',
                      league: selectedPlayer.seasons[0]?.league || '원주 리그',
                      tier: profileData.tier,
                      wScore: profileData.tierScore,
                      scout2080: profileData.scout2080,
                      archetype: arch.label,
                      badges: playerBadges.map((b) => b.label),
                      milestonesSummary: milestones?.summaryText || null,
                      metrics:
                        selectedPlayer.type === 'BATTER'
                          ? [
                              { label: '타율 (AVG)', value: formatRate(s.avg) },
                              { label: '출루+장타 (OPS)', value: s.ops.toFixed(3) },
                              { label: '안타 / 타석', value: `${s.h}/${s.pa}` },
                              { label: '홈런 / 타점', value: `${s.hr}HR·${s.rbi}` }
                            ]
                          : [
                              { label: `평균자책(${eraBasis}회)`, value: s.era.toFixed(2) },
                              { label: 'WHIP', value: s.whip.toFixed(2) },
                              { label: '소화 이닝', value: `${s.ipDisplay}이닝` },
                              { label: '탈삼진 / 승', value: `${s.so}K·${s.w}승` }
                            ]
                    });
                    if (card) setPreviewCard(card);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-xs font-bold text-amber-200 transition-colors"
                >
                  <Camera className="w-3.5 h-3.5 text-amber-300" />
                  도감 카드 캡처
                </button>
                {wrappedEntry && (
                  <button
                    onClick={() => setWrappedOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-400/20 to-rose-400/20 hover:from-amber-400/30 hover:to-rose-400/30 border border-amber-400/50 text-xs font-bold text-amber-100 transition-colors"
                  >
                    <span className="text-sm leading-none" aria-hidden="true">🎁</span>
                    <span>2026 결산 보기</span>
                  </button>
                )}
                <button
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-card hover:bg-white/[0.04] border border-line text-xs font-bold text-slate-200 transition-colors"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Link2 className="w-3.5 h-3.5 text-brand-soft" />}
                  {copied ? '복사됨!' : '링크 복사'}
                </button>
              </div>

              <div className="w-full sm:w-72">
                <PlayerSearchSelect
                  players={allPlayers}
                  selectedId={selectedPlayer.id}
                  onSelect={(id, type) => {
                    setSelectedPlayerId(id, type);
                  }}
                  placeholder="다른 선수 검색 전환..."
                />
              </div>
            </div>

            {/* 세부 탭 바: 요약 / 타구·스카우팅 / 시즌 기록 + 공통 기간 선택 */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 bg-card border border-line/80 rounded-xl px-3 py-2.5">
              <div
                className="inline-flex bg-canvas p-1 rounded-lg self-start"
                role="tablist"
                aria-label="선수 도감 세부 탭"
              >
                {([
                  ['summary', '요약'],
                  ['scout', '타구·스카우팅'],
                  ['records', '시즌 기록']
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={profileTab === id}
                    onClick={() => setProfileTab(id)}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-extrabold whitespace-nowrap transition-colors ${
                      profileTab === id ? 'bg-coral text-white' : 'text-ink-2 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-ink-2 whitespace-nowrap">조회 기간</span>
                  <select
                    value={profilePeriod}
                    onChange={(e) => setProfilePeriod(e.target.value)}
                    aria-label="조회 기간 선택"
                    className="bg-canvas border border-line rounded-lg px-3 py-1.5 text-xs font-bold text-slate-200 outline-none focus:border-brand"
                  >
                    <option value="ALL">전체 시즌 합산 ({profileData.uniqueYears.length}시즌)</option>
                    {profileData.uniqueYears.map((y) => (
                      <option key={y} value={y}>
                        {y} 시즌만 보기
                      </option>
                    ))}
                  </select>
                </label>
                {selectedPlayer.type === 'PITCHER' && (
                  <div className="inline-flex items-center gap-1 bg-canvas p-1 rounded-lg">
                    <span className="text-[11px] text-ink-2 px-2 whitespace-nowrap">자책 기준</span>
                    {[7, 9].map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setEraBasis(b)}
                        className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold whitespace-nowrap ${
                          eraBasis === b ? 'bg-brand text-white' : 'text-ink-2'
                        }`}
                      >
                        {b}이닝
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {profileTab === 'summary' && (
              <>
            {/* 히어로 도감 카드 */}
            <section className={`dex-card-${profileData.tier} border rounded-xl p-4 sm:p-6`}>
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 sm:gap-6">
                <div className="flex items-start gap-3 sm:gap-4 min-w-0">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl bg-canvas/90 border border-line/80 flex flex-col items-center justify-center shrink-0 ring-1 ring-white/10">
                    <span className="text-xl sm:text-2xl font-black text-white">
                      {selectedPlayer.backNumber != null ? selectedPlayer.backNumber : selectedPlayer.name.slice(0, 1)}
                    </span>
                    <span className="text-[11px] font-extrabold text-brand-soft mt-0.5">
                      {selectedPlayer.type === 'BATTER' ? '타자' : '투수'}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
                        {selectedPlayer.name}
                      </h1>
                      <TierBadge tier={profileData.tier} size="lg" />
                      {profileData.tier !== 'UNRANKED' && (
                        <>
                          <span
                            className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono font-bold text-amber-200 bg-canvas/85 px-2.5 py-1 rounded-xl sm:rounded-full border border-amber-400/30"
                            title={`${TIER_META[profileData.tier as TierGrade]?.desc || ""} (표본 반영률 ${profileData.reliability}%, ${tierBasisLabel} 기준)`}
                          >
                            <span className="whitespace-nowrap">티어 점수 {profileData.tierScore}점</span>
                            <span className="text-ink-3">·</span>
                            <span className="text-brand-soft whitespace-nowrap">스카우팅 {profileData.scout2080}/80</span>
                            <span className="hidden sm:inline text-ink-3">·</span>
                            <span className="hidden sm:inline text-ink-2 font-sans whitespace-nowrap">신뢰도 {profileData.reliability}%</span>
                          </span>
                          <HelpTip
                            text={`${TIER_META[profileData.tier as TierGrade]?.desc || ''} · 티어 점수(W-Score)는 0~100점이며 표본 반영률 ${profileData.reliability}%를 반영합니다.`}
                            label="티어 점수 설명"
                            align="left"
                          />
                        </>
                      )}
                      <ArchetypeChip type={selectedPlayer.type} stats={profileData.activeStats} />
                      {(() => {
                        const tr = traitsMap?.players?.[selectedPlayer.id];
                        if (!tr) return null;
                        return (
                          <>
                            {tr.hand && (
                              <span
                                className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-700/70 border border-line text-[11px] font-bold text-slate-100 whitespace-nowrap"
                                title={`라커룸 등록 투타 유형 (우투우타 등) · ${tr.c ?? 0}개 구단 소속 이력`}
                              >
                                {tr.hand}
                              </span>
                            )}
                            {tr.c > 0 && (
                              <span className="text-[11px] text-ink-3 whitespace-nowrap" title="이 선수가 거쳐간 구단(club_id) 수">
                                소속팀 {tr.c}개
                              </span>
                            )}
                          </>
                        );
                      })()}
                      <span
                        className="inline-flex items-center px-2 py-0.5 rounded-md bg-brand/15 border border-brand/40 text-[11px] font-extrabold text-brand-soft whitespace-nowrap"
                        title="표시된 티어·티어 점수의 기준 기록입니다. 핵심 수치 타일에는 각 타일의 기록 기준이 따로 표시됩니다."
                      >
                        티어 기준 · {tierBasisLabel}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-ink-2">
                      <DivisionChip
                        league={selectedPlayer.seasons[0]?.league || '원주 리그'}
                        groupCode={selectedPlayer.seasons[0]?.leagueGroupCode}
                      />
                      <span className="text-slate-300 font-semibold">
                        활동 {profileData.uniqueYears.length}시즌 ({profileData.uniqueYears[profileData.uniqueYears.length - 1]}–{profileData.uniqueYears[0]})
                      </span>
                      {boxMeta?.mainPos && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[11px] font-bold text-emerald-300 whitespace-nowrap">
                          주포지션 {boxMeta.mainPos}{boxMeta.subPos ? ` · ${boxMeta.subPos}` : ''}
                        </span>
                      )}
                      {boxMeta?.mainSlot && (
                        <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/35 text-[11px] font-bold text-sky-200 whitespace-nowrap">
                          {boxMeta.mainSlot}
                        </span>
                      )}
                      {boxMeta?.isTwoWay && (
                        <span className="px-2 py-0.5 rounded-md bg-violet-500/15 border border-violet-400/35 text-[11px] font-bold text-violet-200 whitespace-nowrap">
                          투타 겸업
                        </span>
                      )}
                      {boxMeta && boxMeta.mvpCount > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-[11px] font-bold text-amber-200 whitespace-nowrap">
                          경기 MVP {boxMeta.mvpCount}회
                        </span>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-ink-3 mr-1">소속 이력:</span>
                      {profileData.uniqueTeams.map((t, i) => (
                        <button
                          key={t}
                          onClick={() => openTeamView(t)}
                          className="inline-flex items-center gap-1 max-w-full hover:opacity-85 transition-opacity"
                          title={`${t} 팀 전력·로스터 보기`}
                        >
                          <TeamBadge team={t} />
                          {i === 0 && <span className="text-[11px] text-emerald-400 font-bold shrink-0">(최근)</span>}
                        </button>
                      ))}
                    </div>

                    {titleAwards.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-amber-300 font-bold inline-flex items-center gap-1 mr-0.5 shrink-0">
                          <Trophy className="w-3.5 h-3.5" /> 타이틀:
                        </span>
                        {titleAwards.slice(0, 8).map((aw, idx) => (
                          <span
                            key={`${aw.year}-${aw.competition}-${aw.label}-${idx}`}
                            className={`${
                              !showAllBadges && idx >= 3 ? 'hidden sm:inline-flex' : 'inline-flex'
                            } flex-wrap items-center gap-x-1 px-2 py-0.5 rounded-lg sm:rounded-full bg-amber-400/15 border border-amber-400/35 text-[11px] font-bold text-amber-200 leading-snug`}
                          >
                            <span>{aw.year} {aw.competition}</span>
                            <span className="whitespace-nowrap">{aw.label} 1위</span>
                          </span>
                        ))}
                        {!showAllBadges && titleAwards.length > 3 && (
                          <button
                            type="button"
                            onClick={() => setShowAllBadges(true)}
                            className="sm:hidden px-2 py-0.5 rounded-lg bg-card-2 border border-line text-[11px] font-bold text-amber-200"
                          >
                            +{titleAwards.length - 3}개 더보기
                          </button>
                        )}
                        {titleAwards.length > 8 && (
                          <span className="hidden sm:inline text-[11px] text-ink-3 font-semibold">외 {titleAwards.length - 8}회</span>
                        )}
                      </div>
                    )}

                    {playerBadges.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-sky-300 font-bold inline-flex items-center gap-1 mr-0.5 shrink-0">
                          <Award className="w-3.5 h-3.5" /> 도감 업적:
                        </span>
                        {playerBadges.map((b, idx) => {
                          const toneCls =
                            b.tone === 'rose'
                              ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                              : b.tone === 'emerald'
                              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                              : b.tone === 'amber'
                              ? 'bg-amber-400/15 border-amber-400/35 text-amber-200'
                              : b.tone === 'violet'
                              ? 'bg-violet-500/15 border-violet-400/35 text-violet-200'
                              : b.tone === 'cyan'
                              ? 'bg-cyan-500/15 border-cyan-400/35 text-cyan-200'
                              : 'bg-sky-500/15 border-sky-400/35 text-sky-200';
                          return (
                            <span
                              key={b.id}
                              title={b.desc}
                              className={`${
                                !showAllBadges && idx >= 3 ? 'hidden sm:inline-flex' : 'inline-flex'
                              } items-center px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap ${toneCls}`}
                            >
                              {b.label}
                            </span>
                          );
                        })}
                        {!showAllBadges && playerBadges.length > 3 && (
                          <button
                            type="button"
                            onClick={() => setShowAllBadges(true)}
                            className="sm:hidden px-2 py-0.5 rounded-md bg-card-2 border border-line text-[11px] font-bold text-sky-200"
                          >
                            +{playerBadges.length - 3}개 더보기
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

              </div>

              {/* 4개 핵심 수치 타일 */}
              <div className="mt-5 sm:mt-6 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
                {selectedPlayer.type === 'BATTER' ? (
                  <>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">
                          출루+장타 <span className="text-slate-600 font-mono">OPS</span>
                        </p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-amber-300 mt-1 tabular-nums">
                        {profileData.activeStats.ops.toFixed(3)}
                      </p>
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">타율 (안타 확률)</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-white mt-1 tabular-nums">
                        {formatRate(profileData.activeStats.avg)}
                      </p>
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">홈런 / 타점 / 총루타</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-lg sm:text-2xl font-black font-mono text-emerald-300 mt-1 tabular-nums flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        <span className="whitespace-nowrap">
                          {profileData.activeStats.hr}
                          <span className="text-xs text-ink-3 font-normal mx-1">/</span>
                          {profileData.activeStats.rbi}
                        </span>
                        <span className="text-xs text-sky-300 font-semibold whitespace-nowrap">({profileData.activeStats.tb}루타)</span>
                      </p>
                      {(profileData.activeStats.hrOtf != null || profileData.activeStats.hrG != null) && profileData.activeStats.hr > 0 && (
                        <p className="text-[11px] font-mono text-ink-3 mt-1">
                          <span className="text-rose-300 font-semibold">장외 {profileData.activeStats.hrOtf ?? 0}</span>
                          {' · '}
                          <span className="text-teal-300 font-semibold">G홈 {profileData.activeStats.hrG ?? 0}</span>
                          {profileData.activeStats.hrUnclassified > 0 && (
                            <span> · 미분류 {profileData.activeStats.hrUnclassified}</span>
                          )}
                        </p>
                      )}
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">출루율 / 볼삼비</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-brand-soft mt-1 tabular-nums flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        <span>{formatRate(profileData.activeStats.obp)}</span>
                        <span className="text-xs text-ink-2 font-normal whitespace-nowrap">({profileData.activeStats.bbk.toFixed(2)})</span>
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">평균자책 ({eraBasis}이닝)</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-brand-soft mt-1 tabular-nums">
                        {profileData.activeStats.era.toFixed(2)}
                      </p>
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">
                          이닝당 주자 <span className="text-slate-600 font-mono">WHIP</span>
                        </p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-white mt-1 tabular-nums">
                        {profileData.activeStats.whip.toFixed(2)}
                      </p>
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">승 - 패 - 세이브</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-emerald-300 mt-1 tabular-nums whitespace-nowrap">
                        {profileData.activeStats.w}-{profileData.activeStats.l}-{profileData.activeStats.sv}
                      </p>
                    </div>
                    <div className="bg-canvas/80 border border-line/90 rounded-xl p-3 sm:p-4 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                        <p className="text-[11px] font-semibold text-ink-2">소화 이닝 / 탈삼진</p>
                        <span className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap">{profileBasisLabel}</span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black font-mono text-amber-300 mt-1 tabular-nums flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        <span>{profileData.activeStats.ipDisplay}</span>
                        <span className="text-xs text-ink-2 font-normal whitespace-nowrap">({profileData.activeStats.so}삼진)</span>
                      </p>
                    </div>
                  </>
                )}
              </div>
            </section>

            {/* 칭호·업적 배지 바 (요약 탭 상단, lazy 로드 · 대표 칩 한 줄 + 전체 모달) */}
            <PlayerBadgesBar playerId={selectedPlayer.id} playerName={selectedPlayer.name} />

            {/* 2026 Savant 백분위 + 공식 시즌 검증 지표 (요약 탭) */}
            {wrappedEntry && <SavantPercentileCard entry={wrappedEntry} />}

            {/* 통산 기록 요약 & 최근 폼 (요약 탭 핵심 카드) */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 bg-card rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-amber-400" />
                    통산 기록 요약
                    <span className="px-1.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/35 text-[10px] font-extrabold text-amber-200 whitespace-nowrap">
                      통산
                    </span>
                  </h2>
                  <span className="text-[11px] font-mono text-ink-3 tabular-nums">
                    {profileData.uniqueYears[profileData.uniqueYears.length - 1]}–{profileData.uniqueYears[0]} · {profileData.uniqueYears.length}시즌
                  </span>
                </div>

                {selectedPlayer.type === 'BATTER' ? (
                  <>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {[
                        { label: '경기', value: profileData.careerStats.g },
                        { label: '타석', value: profileData.careerStats.pa },
                        { label: '타율', value: formatRate(profileData.careerStats.avg) },
                        { label: 'OPS', value: profileData.careerStats.ops.toFixed(3), tone: 'text-amber-300' },
                        { label: '홈런', value: profileData.careerStats.hr, tone: 'text-emerald-300' },
                        { label: '타점', value: profileData.careerStats.rbi },
                        { label: '도루', value: profileData.careerStats.sb },
                        { label: '볼삼비', value: profileData.careerStats.bbk.toFixed(2), tone: 'text-brand-soft' }
                      ].map((item) => (
                        <div key={item.label} className="bg-canvas/80 border border-line/70 rounded-lg py-2 px-1">
                          <p className="text-[11px] text-ink-3">{item.label}</p>
                          <p className={`text-sm font-black font-mono tabular-nums mt-0.5 ${item.tone || 'text-white'}`}>
                            {item.value}
                          </p>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-ink-2 tabular-nums leading-relaxed">
                      안타 {profileData.careerStats.h} (2루타 {profileData.careerStats.d2} · 3루타 {profileData.careerStats.d3} · 홈런 {profileData.careerStats.hr}) · 볼넷 {profileData.careerStats.bb} · 사구 {profileData.careerStats.hbp} · 삼진 {profileData.careerStats.so}
                    </p>
                  </>
                ) : (
                  <>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {[
                        { label: '경기', value: profileData.careerStats.g },
                        { label: '이닝', value: profileData.careerStats.ipDisplay },
                        { label: `평균자책`, value: profileData.careerStats.eraSafe == null ? '—' : profileData.careerStats.eraSafe.toFixed(2), tone: 'text-brand-soft' },
                        { label: '이닝당 주자', value: profileData.careerStats.whipSafe == null ? '—' : profileData.careerStats.whipSafe.toFixed(2) },
                        { label: '탈삼진', value: profileData.careerStats.so, tone: 'text-amber-300' },
                        { label: '승-패-세', value: `${profileData.careerStats.w}-${profileData.careerStats.l}-${profileData.careerStats.sv}` },
                        { label: '볼넷', value: profileData.careerStats.bb },
                        { label: 'FIP', value: profileData.careerStats.fip == null ? '—' : profileData.careerStats.fip.toFixed(2) }
                      ].map((item) => (
                        <div key={item.label} className="bg-canvas/80 border border-line/70 rounded-lg py-2 px-1">
                          <p className="text-[11px] text-ink-3">{item.label}</p>
                          <p className={`text-sm font-black font-mono tabular-nums mt-0.5 ${item.tone || 'text-white'}`}>
                            {item.value}
                          </p>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-ink-2 tabular-nums leading-relaxed">
                      피안타 {profileData.careerStats.h} · 피홈런 {profileData.careerStats.hr} · 사구 {profileData.careerStats.hbp} · 홀드 {profileData.careerStats.hld} · 7이닝 삼진 {profileData.careerStats.k9Safe == null ? '—' : profileData.careerStats.k9Safe.toFixed(1)}
                    </p>
                  </>
                )}
                <p className="text-[11px] text-ink-3 leading-relaxed">
                  ※ 조회 기간 선택과 관계없이 전 시즌·전팀 기록을 모두 합산한 통산 누계입니다.
                </p>
              </div>

              <div className="lg:col-span-7 bg-card rounded-xl p-5 flex flex-col justify-between">
                <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-emerald-400" />
                      최근 폼 · 시즌별 {selectedPlayer.type === 'BATTER' ? '출루+장타(OPS)' : `평균자책 (${eraBasis}이닝)`} 추이
                    </h2>
                    <p className="text-[11px] text-ink-3 mt-1">최근 최대 6개 시즌 성적 변화</p>
                  </div>
                  {(() => {
                    const latest = profileData.trendRows[0];
                    if (!latest) return null;
                    const isBatter = selectedPlayer.type === 'BATTER';
                    const latestVal = isBatter ? latest.computed.ops : latest.computed.era;
                    const careerVal = isBatter ? profileData.careerStats.ops : profileData.careerStats.eraSafe;
                    const diff = careerVal != null ? latestVal - careerVal : null;
                    return (
                      <span className="text-[11px] px-2.5 py-1 rounded-lg bg-canvas border border-line font-mono tabular-nums whitespace-nowrap">
                        최근 {latest.year}년 {isBatter ? latestVal.toFixed(3) : latestVal.toFixed(2)}
                        {diff != null && (
                          <span
                            className={`ml-1.5 font-bold ${
                              isBatter
                                ? diff >= 0 ? 'text-emerald-300' : 'text-sky-300'
                                : diff <= 0 ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {diff >= 0 ? '+' : ''}{isBatter ? diff.toFixed(3) : diff.toFixed(2)} vs 통산
                          </span>
                        )}
                      </span>
                    );
                  })()}
                </div>

                <div className="flex items-end justify-around gap-2.5 h-48 pt-4 pb-2 px-3 bg-canvas/75 rounded-xl border border-line/80">
                  {[...profileData.trendRows].reverse().map((s) => {
                    const isBatter = selectedPlayer.type === 'BATTER';
                    const val = isBatter ? s.computed.ops : s.computed.era;
                    const maxRef = isBatter ? 1.4 : 6.5 * (eraBasis / 7);
                    const pct = isBatter
                      ? Math.min(100, Math.max(12, (val / maxRef) * 100))
                      : Math.min(100, Math.max(12, (1 - val / maxRef) * 100));

                    return (
                      <div key={s.year} className="flex flex-col items-center gap-1.5 flex-1 h-full justify-end">
                        <span className="text-[11px] font-mono font-bold text-slate-200 tabular-nums">
                          {isBatter ? val.toFixed(3) : val.toFixed(2)}
                        </span>
                        <div className="w-full max-w-[38px] bg-slate-800/60 rounded-t-lg overflow-hidden h-28 flex items-end">
                          <div
                            className={`w-full rounded-t-lg transition-all duration-500 ${
                              s.year === profileData.uniqueYears[0]
                                ? 'bg-gradient-to-t from-brand to-cyan-400'
                                : 'bg-slate-600/80'
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="text-[11px] font-bold text-ink-2">{s.year.slice(2)}년</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 구장·시간대·이닝·투타 상성 스플릿 + 투수 인생 등판·스타일 칩 (lazy JSON, 2011~2026 통산) */}
            {(() => {
              const entry = selectedPlayer ? playerSplitsData?.players?.[selectedPlayer.id] : null;
              if (!entry) return null;
              const periodNote = profilePeriod === 'ALL' ? '2011~2026 통산 기준' : `${profilePeriod} 조회 중 · 스플릿은 2011~2026 통산 기준`;
              if (selectedPlayer.type === 'BATTER' && entry.b) {
                return <BatterSplitsSection splits={entry.b} periodNote={periodNote} onOpenPlayer={openPlayerProfile} />;
              }
              if (selectedPlayer.type === 'PITCHER' && entry.p) {
                return <PitcherSplitsSection splits={entry.p} periodNote={periodNote} onOpenPlayer={openPlayerProfile} />;
              }
              return null;
            })()}

            {/* 능력치 종합(6스탯) — 통산표·핵심 타일과 겹치던 원시 수치(raw) 열은 제거해 슬림화 */}
            <section className="bg-card rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-brand" />
                  능력치 종합 분석 ({profileBasisLabel})
                </h2>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-canvas border border-line text-xs">
                  <span className="text-ink-2 font-semibold">종합 스탯</span>
                  <span className="font-mono font-black text-cyan-300 tabular-nums">{profileData.totalPower}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
                {profileData.statBars.map((bar) => (
                  <div key={bar.code} className="grid grid-cols-12 items-center gap-2.5">
                    <div className="col-span-4 flex items-center gap-1.5" title={bar.label}>
                      <span className="text-[11px] font-extrabold px-1.5 py-0.5 rounded bg-canvas text-slate-200 border border-line shrink-0">
                        {bar.code}
                      </span>
                      <span className="text-[11px] text-ink-2 truncate hidden sm:inline">
                        {bar.label.split(' ')[0]}
                      </span>
                    </div>
                    <div className="col-span-6 h-2.5 bg-canvas rounded-full overflow-hidden border border-line/80">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${getDexBarColor(bar.value)}`}
                        style={{ width: `${bar.value}%` }}
                      />
                    </div>
                    <div className="col-span-2 flex items-center justify-end">
                      <span className={`font-mono text-sm font-black w-7 text-right tabular-nums ${getDexValueColor(bar.value)}`}>
                        {bar.value}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>


              </>
            )}

            {profileTab === 'scout' && (
              <>
            {/* 박스스코어 타구 방향 스프레이 차트 & 수비 시프트 제안 */}
            <SprayChartCard
              playerId={selectedPlayer.id}
              playerName={selectedPlayer.name}
              playerType={selectedPlayer.type}
              period={profilePeriod}
            />

            {/* Math Lab 고급 카드: Kalman 추세 밴드 · GMM 성향 · BH-FDR MIP · DTW 레전드 */}
            <ProfileMathLabCard
              playerId={selectedPlayer.id}
              playerType={selectedPlayer.type}
              batters={batters}
              pitchers={pitchers}
              onOpenPlayer={openPlayerProfile}
              isPlayerYearsComplete={isPlayerYearsComplete}
              playerDirectoryInfo={playerDirectoryInfo}
            />

            {/* Python 경량 ML 인사이트: 기대 성적 & 닮은꼴 선수 TOP 3 */}
            {mlInsights && (() => {
              const isBatter = selectedPlayer.type === 'BATTER';
              const exp = isBatter
                ? mlInsights.batterExpected?.[selectedPlayer.id]
                : mlInsights.pitcherExpected?.[selectedPlayer.id];
              const sims = isBatter
                ? mlInsights.batterSimilar?.[selectedPlayer.id]
                : mlInsights.pitcherSimilar?.[selectedPlayer.id];
              const conv = isBatter ? mlInsights.divisionConversion?.batter : mlInsights.divisionConversion?.pitcher;
              const latestLeague = selectedPlayer.seasons[0]?.league || '';
              const isYeongseo = latestLeague.includes('영서');
              const has2027AiForecast =
                isBatter && Boolean(gameMlForPrediction?.conformalOps?.forecasts?.[selectedPlayer.id]);
              // 2027 AI 예상이 있는 선수는 그것만 메인으로 보여주고, 없는 선수만 표본 보정 기대를 대체 노출한다.
              const showFallbackExpected =
                Boolean(exp) && (!isBatter || (predictionSourceChecked && !has2027AiForecast));
              if (!showFallbackExpected && (!sims || sims.length === 0)) return null;
              return (
                <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {showFallbackExpected && (
                    <div className="lg:col-span-5 bg-card rounded-xl p-4 sm:p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-extrabold text-white">표본 보정 기대 성적 · 리그 환산</h2>
                        <span className="text-[11px] px-2 py-0.5 rounded bg-brand/20 text-brand-soft font-bold whitespace-nowrap shrink-0">Empirical Bayes</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        {isBatter ? (
                          <>
                            <div className="bg-card-2 rounded-lg p-3">
                              <p className="text-[11px] text-ink-3">기대 OPS (보정)</p>
                              <p className="text-lg font-black font-mono text-amber-300 tabular-nums">{exp.ops.toFixed(3)}</p>
                            </div>
                            <div className="bg-card-2 rounded-lg p-3">
                              <p className="text-[11px] text-ink-3">기대 타율 (보정)</p>
                              <p className="text-lg font-black font-mono text-white tabular-nums">{formatRate(exp.avg)}</p>
                            </div>
                          </>
                        ) : (
                          <div className="col-span-2 bg-card-2 rounded-lg p-3">
                            <p className="text-[11px] text-ink-3">기대 평균자책 (7이닝·보정)</p>
                            <p className="text-lg font-black font-mono text-brand-soft tabular-nums">{exp.era7.toFixed(2)}</p>
                          </div>
                        )}
                      </div>
                      {conv && (
                        <p className="text-[11px] text-ink-2 leading-relaxed">
                          {isBatter
                            ? isYeongseo
                              ? `북원(2부) 환산 참고 OPS: ${(profileData.activeStats.ops * conv.opsRatioBukwonOverYeongseo).toFixed(3)} (동일 선수 ${conv.pairCount}쌍 실측 비율 ×${conv.opsRatioBukwonOverYeongseo})`
                              : `동일 선수 ${conv.pairCount}쌍 실측 기준 북원(2부) OPS는 영서(3부)의 약 ${Math.round(conv.opsRatioBukwonOverYeongseo * 100)}% 수준입니다.`
                            : isYeongseo
                            ? `북원(2부) 환산 참고 ERA: ${(profileData.activeStats.era * conv.eraRatioBukwonOverYeongseo).toFixed(2)} (동일 선수 ${conv.pairCount}쌍 실측 ×${conv.eraRatioBukwonOverYeongseo})`
                            : `동일 선수 ${conv.pairCount}쌍 실측 기준 북원(2부) ERA는 영서(3부) 대비 약 ${conv.eraRatioBukwonOverYeongseo}배입니다.`}
                        </p>
                      )}
                    </div>
                  )}

                  {sims && sims.length > 0 && (
                    <div className={`${showFallbackExpected ? 'lg:col-span-7' : 'lg:col-span-12'} bg-card rounded-xl p-4 sm:p-5 space-y-3`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-extrabold text-white">플레이 스타일 닮은꼴 TOP 3</h2>
                        <span className="text-[11px] text-ink-3 whitespace-nowrap shrink-0">코사인 유사도 기반</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {sims.map((sim: any) => (
                          <button
                            key={sim.id}
                            onClick={() => openPlayerProfile(sim.id, selectedPlayer.type)}
                            className="bg-card-2 hover:bg-white/[0.06] rounded-xl p-3 text-left transition-colors"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-bold text-sm text-white truncate">{sim.name}</span>
                              <span className="text-xs font-mono font-black text-emerald-300">{sim.similarity}%</span>
                            </div>
                            <p className="mt-1 text-[11px] text-ink-2 truncate">{sim.team}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              );
            })()}

              </>
            )}

            {profileTab === 'records' && (
              <>
            {/* 시즌 규정 · 7강(PO) 출전 자격 체크 (단일 시즌 + 팀 정식경기 정보 존재 시) */}
            {profilePeriod !== 'ALL' && (() => {
              const yrRecs = (selectedPlayer.seasons || []).filter((s: any) => String(s.year) === String(profilePeriod));
              const gamesVals = yrRecs.map((s: any) => s.teamGames).filter((v: any): v is number => typeof v === 'number' && v > 0);
              if (gamesVals.length === 0) return null;
              const isMultiTeam = yrRecs.length > 1;
              const officialGames = Math.max(...gamesVals);
              const poDiv = LEAGUE_RULES.gameRules.playoffMinGameDivisor || 3;
              const poFloor = Math.floor(officialGames / poDiv);
              const poCeil = Math.ceil(officialGames / poDiv);
              const poHasGap = officialGames % poDiv !== 0;
              const curG = Number(profileData.activeStats.g || 0);
              const poRemain = Math.max(0, poCeil - curG);
              const poPct = Math.min(100, Math.round((curG / Math.max(1, poCeil)) * 100));

              const mult = LEAGUE_RULES.gameRules.qualifiedMultiplier || 2;
              const reqPa = profileData.activeStats.requiredPa != null ? Number(profileData.activeStats.requiredPa) : officialGames * mult;
              const curPa = Number(profileData.activeStats.pa || 0);
              const paRemain = Math.max(0, reqPa - curPa);
              const paPct = Math.min(100, Math.round((curPa / Math.max(1, reqPa)) * 100));

              const reqOuts = officialGames * mult * 3;
              const curOuts = Number(profileData.activeStats.outs || 0);
              const outsRemain = Math.max(0, reqOuts - curOuts);
              const ipPct = Math.min(100, Math.round((curOuts / Math.max(1, reqOuts)) * 100));
              const reqEraG = Math.floor(officialGames * (LEAGUE_RULES.gameRules.eraMinAppearanceRatio || 0.5));
              const eraGRemain = Math.max(0, reqEraG - curG);
              const eraGPct = Math.min(100, Math.round((curG / Math.max(1, reqEraG)) * 100));

              const fmtRemOuts = (o: number) => `${Math.floor(o / 3)}${o % 3 === 1 ? '.1' : o % 3 === 2 ? '.2' : '.0'}`;

              return (
                <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-white">
                      {profilePeriod} 시즌 규정 · 7강(PO) 출전 자격 체크
                    </h2>
                    <span className="text-[11px] font-mono text-ink-2 tabular-nums">
                      정식경기 {officialGames}경기 기준 · WBSA 요강({LEAGUE_RULES.gameRules.rulesRevision})
                    </span>
                  </div>
                  <div className={`grid grid-cols-1 gap-2.5 ${selectedPlayer.type === 'PITCHER' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                    <div className="bg-canvas/85 border border-line/70 rounded-xl p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-cyan-200">PO(7강) 최소 출전 (제9조)</span>
                        <span className={`font-mono font-bold tabular-nums ${poRemain === 0 ? 'text-emerald-300' : 'text-cyan-300'}`}>
                          {poRemain === 0 ? '안전 기준 충족' : `${poRemain}경기 더 필요`}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-card-2 overflow-hidden">
                        <div className={`h-full rounded-full ${poRemain === 0 ? 'bg-emerald-400' : 'bg-cyan-400'}`} style={{ width: `${poPct}%` }} />
                      </div>
                      <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                        현재 {curG}경기 / {poHasGap ? `${poFloor}~${poCeil}경기 (안전 ${poCeil})` : `${poCeil}경기`}
                      </p>
                    </div>

                    {selectedPlayer.type === 'BATTER' ? (
                      <div className="bg-canvas/85 border border-line/70 rounded-xl p-3 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-amber-200">타자 규정타석 (제10조)</span>
                          <span className={`font-mono font-bold tabular-nums ${paRemain === 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                            {paRemain === 0 ? '충족' : `${paRemain}타석 남음`}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-card-2 overflow-hidden">
                          <div className={`h-full rounded-full ${paRemain === 0 ? 'bg-emerald-400' : 'bg-amber-400'}`} style={{ width: `${paPct}%` }} />
                        </div>
                        <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                          현재 {curPa}타석 / {reqPa}타석
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="bg-canvas/85 border border-line/70 rounded-xl p-3 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-amber-200">투수 규정이닝 (제10조)</span>
                            <span className={`font-mono font-bold tabular-nums ${outsRemain === 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                              {outsRemain === 0 ? '충족' : `${fmtRemOuts(outsRemain)}이닝 남음`}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-card-2 overflow-hidden">
                            <div className={`h-full rounded-full ${outsRemain === 0 ? 'bg-emerald-400' : 'bg-amber-400'}`} style={{ width: `${ipPct}%` }} />
                          </div>
                          <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                            현재 {profileData.activeStats.ipDisplay}이닝 / {officialGames * mult}.0이닝
                          </p>
                        </div>
                        <div className="bg-canvas/85 border border-line/70 rounded-xl p-3 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-emerald-200">방어율상 등판 1/2+ (버림)</span>
                            <span className={`font-mono font-bold tabular-nums ${eraGRemain === 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                              {eraGRemain === 0 ? '충족' : `${eraGRemain}경기 더 등판`}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-card-2 overflow-hidden">
                            <div className={`h-full rounded-full ${eraGRemain === 0 ? 'bg-emerald-400' : 'bg-brand'}`} style={{ width: `${eraGPct}%` }} />
                          </div>
                          <p className="text-[11px] font-mono text-ink-3 tabular-nums">
                            현재 {curG}경기 / {reqEraG}경기 이상
                          </p>
                        </div>
                      </>
                    )}
                  </div>
                  {isMultiTeam && (
                    <p className="text-[11px] text-ink-3 leading-relaxed">
                      ※ 해당 시즌 복수 팀/리그 기록이 있어 소속 팀별 분리 확인이 필요합니다.
                    </p>
                  )}
                </section>
              );
            })()}

            {/* 통산 마일스톤 카운트다운 */}
            {milestones && milestones.upcoming.length > 0 && (() => {
              const msPred = mathForecasts?.milestoneForecasts?.[selectedPlayer.id];
              const kmSurv = mathForecasts?.careerDynamics?.kmSurvival;
              return (
                <section className="bg-card border border-line/80 rounded-xl p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Flag className="w-4 h-4 text-emerald-400 shrink-0" />
                      <h2 className="text-sm font-extrabold text-white">통산 마일스톤 카운트다운</h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {milestones.achievedCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/35 text-amber-200 font-bold tabular-nums">
                          달성 완료 {milestones.achievedCount}건
                        </span>
                      )}
                      {kmSurv?.['5'] != null && (
                        <span
                          title={
                            mathForecasts?.careerDynamics?.rulesNote ||
                            '19년 원주 리그 Kaplan-Meier 커리어 생존율 기준'
                          }
                          className="px-2 py-0.5 rounded-full bg-card-2 border border-line text-ink-2 font-mono tabular-nums"
                        >
                          원주 활동 유지율 5년차 {kmSurv['5']}% · 10년차 {kmSurv['10'] ?? '—'}%
                        </span>
                      )}
                      <span className="text-ink-3">2008~2026 통산 누적 기준</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {milestones.upcoming.slice(0, 4).map((m) => {
                      const hasPred = msPred && msPred.key === m.key;
                      return (
                        <div key={m.key} className="bg-canvas/80 border border-line/70 rounded-xl p-3 space-y-2">
                          <div className="flex items-center justify-between gap-1 text-xs">
                            <span className="font-bold text-slate-200 truncate">{m.label}</span>
                            <span className="font-mono font-black text-emerald-300 tabular-nums shrink-0">{m.pct}%</span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-card-2 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-brand to-emerald-400 transition-all duration-500"
                              style={{ width: `${m.pct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums">
                            <span className="text-ink-2">
                              현재 {m.currentDisplay}{m.unit} / {m.nextTarget}{m.unit}
                            </span>
                            <span className="font-bold text-amber-300 shrink-0">-{m.remainingDisplay}</span>
                          </div>
                          {hasPred && (
                            <div
                              title={`최근 3년 가중 페이스(연 ${msPred.pacePerYr}${msPred.unit}) × 19년 커리어 생존율 반영`}
                              className="pt-1 border-t border-line/50 flex items-center justify-between text-[11px] font-mono tabular-nums"
                            >
                              <span className="text-sky-300 font-bold">달성 예측 {msPred.probPct}%</span>
                              <span className="text-ink-3">약 {msPred.estYears}시즌</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })()}

            {/* 연도별 상세 한글 기록 테이블 */}
            <section className="bg-card rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-line flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-sm font-extrabold text-white">연도별 상세 기록 & 통산 합계</h2>
                <span className="text-[11px] text-ink-2">총 {profileData.seasonRows.length}개 리그 기록 · 좌우 스크롤 가능</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm whitespace-nowrap">
                  <thead>
                    <tr className="bg-card-2 border-b border-line text-[11px] text-slate-300">
                      <th className="py-2.5 px-4">시즌</th>
                      <th className="py-2.5 px-4">소속팀</th>
                      <th className="py-2.5 px-3">리그</th>
                      <th className="py-2.5 px-2.5 text-right">경기</th>
                      {selectedPlayer.type === 'BATTER' ? (
                        <>
                          <th className="py-2.5 px-2.5 text-right">타석</th>
                          <th className="py-2.5 px-2.5 text-right">타수</th>
                          <th className="py-2.5 px-2.5 text-right">안타</th>
                          <th className="py-2.5 px-2.5 text-right">2루타</th>
                          <th className="py-2.5 px-2.5 text-right">3루타</th>
                          <th className="py-2.5 px-2.5 text-right">홈런</th>
                          <th className="py-2.5 px-2.5 text-right">총루타</th>
                          <th className="py-2.5 px-2.5 text-right">타점</th>
                          <th className="py-2.5 px-2.5 text-right">득점</th>
                          <th className="py-2.5 px-2.5 text-right">볼넷</th>
                          <th className="py-2.5 px-2.5 text-right">사구</th>
                          <th className="py-2.5 px-2.5 text-right">삼진</th>
                          <th className="py-2.5 px-2.5 text-right">도루</th>
                          <th className="py-2.5 px-2.5 text-right">타율</th>
                          <th className="py-2.5 px-2.5 text-right">출루율</th>
                          <th className="py-2.5 px-2.5 text-right">장타율</th>
                          <th className="py-2.5 px-3 text-right">출루+장타</th>
                          <th className="py-2.5 px-2.5 text-right" title="장타율 − 타율">순장타율</th>
                          <th className="py-2.5 px-2.5 text-right" title="인플레이 타구의 안타 비율">인플레이 타율</th>
                          <th className="py-2.5 px-2.5 text-right" title="리그 기록 기반 추정치">가중출루율<span className="text-[11px] text-ink-3">(추정)</span></th>
                          <th className="py-2.5 px-4 text-right" title="100 = 연도·리그 평균 · 리그 기록 기반 추정치">조정득점창출력<span className="text-[11px] text-ink-3">(추정)</span></th>
                        </>
                      ) : (
                        <>
                          <th className="py-2.5 px-2.5 text-center">승-패-세</th>
                          <th className="py-2.5 px-2.5 text-right">홀드</th>
                          <th className="py-2.5 px-2.5 text-right">이닝</th>
                          <th className="py-2.5 px-2.5 text-right">피안타</th>
                          <th className="py-2.5 px-2.5 text-right">피홈런</th>
                          <th className="py-2.5 px-2.5 text-right">실점</th>
                          <th className="py-2.5 px-2.5 text-right">자책</th>
                          <th className="py-2.5 px-2.5 text-right">볼넷</th>
                          <th className="py-2.5 px-2.5 text-right">사구</th>
                          <th className="py-2.5 px-2.5 text-right">탈삼진</th>
                          <th className="py-2.5 px-3 text-right">평균자책({eraBasis}회)</th>
                          <th className="py-2.5 px-3 text-right">이닝당 주자</th>
                          <th className="py-2.5 px-3 text-right">7이닝 삼진</th>
                          <th className="py-2.5 px-2.5 text-right">투구수</th>
                          <th className="py-2.5 px-2.5 text-right">FIP<span className="text-[11px] text-ink-3">(참고)</span></th>
                          <th className="py-2.5 px-2.5 text-right">ERA−</th>
                          <th className="py-2.5 px-2.5 text-right">K%−BB%</th>
                          <th className="py-2.5 px-4 text-right">이닝당 투구</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/65 font-mono tabular-nums">
                    {profileData.seasonRows.map((s: any, idx: number) => (
                      <tr key={`${s.year}-${s.league}-${s.team}-${idx}`} className="hover:bg-white/[0.04]">
                        <td className="py-3 px-4 font-bold text-white font-sans">{s.year}년</td>
                        <td className="py-3 px-4 font-sans"><TeamBadge team={s.team} /></td>
                        <td className="py-3 px-3 font-sans"><DivisionChip league={s.league} groupCode={s.leagueGroupCode} /></td>
                        <td className="py-3 px-2.5 text-right text-slate-300">{s.g}</td>
                        {selectedPlayer.type === 'BATTER' ? (
                          <>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.pa}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.ab}</td>
                            <td className="py-3 px-2.5 text-right text-slate-100 font-semibold">{s.h}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.d2}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.d3}</td>
                            <td className="py-3 px-2.5 text-right text-amber-200 font-bold">
                              <span>{s.hr}</span>
                              {(s.computed.hrOtf != null || s.computed.hrG != null) && s.hr > 0 && (
                                <span className="block text-[11px] font-normal text-ink-3 whitespace-nowrap">
                                  장외{s.computed.hrOtf ?? 0}·G{s.computed.hrG ?? 0}
                                  {s.computed.hrUnclassified > 0 ? `·미분류${s.computed.hrUnclassified}` : ''}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-2.5 text-right text-sky-300 font-semibold">{s.computed.tb}</td>
                            <td className="py-3 px-2.5 text-right text-slate-200">{s.rbi}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.r}</td>
                            <td className="py-3 px-2.5 text-right text-emerald-300">{s.bb}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.hbp}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.so}</td>
                            <td className="py-3 px-2.5 text-right text-cyan-300">{s.sb}</td>
                            <td className="py-3 px-2.5 text-right text-white font-semibold">{formatRate(s.computed.avg)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{formatRate(s.computed.obp)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{formatRate(s.computed.slg)}</td>
                            <td className="py-3 px-3 text-right text-amber-300 font-bold">{s.computed.ops.toFixed(3)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.computed.isop == null ? '—' : formatRate(s.computed.isop)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.computed.babip == null ? '—' : formatRate(s.computed.babip)}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.computed.woba == null ? '—' : formatRate(s.computed.woba)}</td>
                            <td className="py-3 px-4 text-right text-brand-soft font-bold">{s.computed.wrcPlus == null ? '—' : Math.round(s.computed.wrcPlus)}</td>
                          </>
                        ) : (
                          <>
                            <td className="py-3 px-2.5 text-center text-slate-200">{s.w}-{s.l}-{s.sv}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.hld}</td>
                            <td className="py-3 px-2.5 text-right text-white font-semibold">{s.computed.ipDisplay}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.h}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.hr}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.r}</td>
                            <td className="py-3 px-2.5 text-right text-slate-200">{s.er}</td>
                            <td className="py-3 px-2.5 text-right text-slate-300">{s.bb}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.hbp}</td>
                            <td className="py-3 px-2.5 text-right text-amber-200 font-bold">{s.so}</td>
                            <td className="py-3 px-3 text-right text-brand-soft font-bold">{s.computed.eraSafe == null ? '—' : s.computed.eraSafe.toFixed(2)}</td>
                            <td className="py-3 px-3 text-right text-slate-300">{s.computed.whipSafe == null ? '—' : s.computed.whipSafe.toFixed(2)}</td>
                            <td className="py-3 px-3 text-right text-slate-300">{s.computed.k9Safe == null ? '—' : s.computed.k9Safe.toFixed(1)}</td>
                            <td className="py-3 px-2.5 text-right text-ink-2">{s.computed.npTotal == null ? '—' : s.computed.npTotal}</td>
                            <td className="py-3 px-2.5 text-right text-amber-300">{s.computed.fip == null ? '—' : s.computed.fip.toFixed(2)}</td>
                            <td className="py-3 px-2.5 text-right text-cyan-300">{s.computed.eraMinus == null ? '—' : Math.round(s.computed.eraMinus)}</td>
                            <td className="py-3 px-2.5 text-right text-emerald-300">{s.computed.kPctMinusBbPct == null ? '—' : `${s.computed.kPctMinusBbPct >= 0 ? '+' : ''}${s.computed.kPctMinusBbPct.toFixed(1)}%`}</td>
                            <td className="py-3 px-4 text-right text-slate-300">{s.computed.pPerIp == null ? '—' : s.computed.pPerIp.toFixed(1)}</td>
                          </>
                        )}
                      </tr>
                    ))}

                    <tr className="bg-brand/12 border-t-2 border-brand/55 font-bold">
                      <td colSpan={3} className="py-3.5 px-4 font-sans text-white">
                        통산 합계 ({profileData.uniqueYears.length}시즌)
                      </td>
                      <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.g}</td>
                      {selectedPlayer.type === 'BATTER' ? (
                        <>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.pa}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.ab}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.h}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.d2}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.d3}</td>
                          <td className="py-3.5 px-2.5 text-right text-amber-300">
                            <span>{profileData.careerStats.hr}</span>
                            {(profileData.careerStats.hrOtf != null || profileData.careerStats.hrG != null) && profileData.careerStats.hr > 0 && (
                              <span className="block text-[11px] font-normal text-ink-3 whitespace-nowrap">
                                장외{profileData.careerStats.hrOtf ?? 0}·G{profileData.careerStats.hrG ?? 0}
                                {profileData.careerStats.hrUnclassified > 0 ? `·미분류${profileData.careerStats.hrUnclassified}` : ''}
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-2.5 text-right text-sky-300">{profileData.careerStats.tb}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.rbi}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.r}</td>
                          <td className="py-3.5 px-2.5 text-right text-emerald-300">{profileData.careerStats.bb}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.hbp}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-300">{profileData.careerStats.so}</td>
                          <td className="py-3.5 px-2.5 text-right text-cyan-300">{profileData.careerStats.sb}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{formatRate(profileData.careerStats.avg)}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{formatRate(profileData.careerStats.obp)}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{formatRate(profileData.careerStats.slg)}</td>
                          <td className="py-3.5 px-3 text-right text-amber-300 font-black">{profileData.careerStats.ops.toFixed(3)}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-300">{profileData.careerStats.isop == null ? '—' : formatRate(profileData.careerStats.isop)}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-300">{profileData.careerStats.babip == null ? '—' : formatRate(profileData.careerStats.babip)}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-300">{profileData.careerStats.woba == null ? '—' : formatRate(profileData.careerStats.woba)}</td>
                          <td className="py-3.5 px-4 text-right text-brand-soft font-bold">{profileData.careerStats.wrcPlus == null ? '—' : Math.round(profileData.careerStats.wrcPlus)}</td>
                        </>
                      ) : (
                        <>
                          <td className="py-3.5 px-2.5 text-center text-white">
                            {profileData.careerStats.w}-{profileData.careerStats.l}-{profileData.careerStats.sv}
                          </td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.hld}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.ipDisplay}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.h}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.hr}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.r}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.er}</td>
                          <td className="py-3.5 px-2.5 text-right text-white">{profileData.careerStats.bb}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.hbp}</td>
                          <td className="py-3.5 px-2.5 text-right text-amber-300">{profileData.careerStats.so}</td>
                          <td className="py-3.5 px-3 text-right text-brand-soft font-black">{profileData.careerStats.eraSafe == null ? '—' : profileData.careerStats.eraSafe.toFixed(2)}</td>
                          <td className="py-3.5 px-3 text-right text-white">{profileData.careerStats.whipSafe == null ? '—' : profileData.careerStats.whipSafe.toFixed(2)}</td>
                          <td className="py-3.5 px-3 text-right text-white">{profileData.careerStats.k9Safe == null ? '—' : profileData.careerStats.k9Safe.toFixed(1)}</td>
                          <td className="py-3.5 px-2.5 text-right text-slate-200">{profileData.careerStats.npTotal == null ? '—' : profileData.careerStats.npTotal}</td>
                          <td className="py-3.5 px-2.5 text-right text-amber-300">{profileData.careerStats.fip == null ? '—' : profileData.careerStats.fip.toFixed(2)}</td>
                          <td className="py-3.5 px-2.5 text-right text-cyan-300">{profileData.careerStats.eraMinus == null ? '—' : Math.round(profileData.careerStats.eraMinus)}</td>
                          <td className="py-3.5 px-2.5 text-right text-emerald-300">{profileData.careerStats.kPctMinusBbPct == null ? '—' : `${profileData.careerStats.kPctMinusBbPct >= 0 ? '+' : ''}${profileData.careerStats.kPctMinusBbPct.toFixed(1)}%`}</td>
                          <td className="py-3.5 px-4 text-right text-white">{profileData.careerStats.pPerIp == null ? '—' : profileData.careerStats.pPerIp.toFixed(1)}</td>
                        </>
                      )}
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
              </>
            )}
            <ShareCardPreviewModal card={previewCard} onClose={() => setPreviewCard(null)} />
            {wrappedEntry && (
              <Wrapped2026Modal open={wrappedOpen} entry={wrappedEntry} onClose={() => setWrappedOpen(false)} />
            )}
          </div>
  );
}
