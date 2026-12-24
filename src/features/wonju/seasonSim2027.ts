// ============================================================================
// 2027 우승 확률 · 예상 순위 사전 시뮬레이터 로더·타입
//   public/data/games/sim_2027.json — 팀전력 탭의 '2027 우승 확률' 서브 탭 진입 시에만
//   지연 로드한다(홈 초기 로드 X).
//   2026 참가 팀 기준 사전 시뮬레이션(2027 편성 확정 전) · 고정 시드 10,000회.
// ============================================================================

export type Sim2027LeagueId = 'bukwon' | 'yeongseo';

export type Sim2027PythPart = {
  season: string;
  pyth: number;
  g: number;
};

export type Sim2027Team = {
  clubId: string;
  team: string;
  powerRank: number;
  rating: number;
  elo: number;
  recent3Elo: number;
  pyth3: number;
  pythParts: Sim2027PythPart[];
  expW: number;
  expL: number;
  expWinPct: number;
  poProb: number;
  champProb: number;
};

export type Sim2027League = {
  id: Sim2027LeagueId;
  name: string;
  division: string;
  teams: number;
  gamesPerTeam: number;
  playoffTeams: number;
  teamList: Sim2027Team[];
};

export type Sim2027Meta = {
  version: number;
  generatedAt: string;
  generatedBy?: string;
  title: string;
  targetSeason: number;
  baseSeason: number;
  basisLabel: string;
  note: string;
  simulations: number;
  seed: number;
  excludedSeasons: number[];
  forfeitExcluded: boolean;
  model: {
    ratingFormula: string;
    eloWeight: number;
    recentWeight: number;
    recentSeasonWeights: Record<string, number>;
    pythagoreanExponent: number;
    eloScale: number;
    regularSeason: string;
    winProbability: string;
    tieBreak: string;
    playoffFormat: string;
    playoffFormatSource: string;
  };
  sources: string[];
};

export type Sim2027Data = {
  meta: Sim2027Meta;
  leagues: Record<Sim2027LeagueId, Sim2027League>;
};

export const SIM_LEAGUE_TABS: { id: Sim2027LeagueId; name: string; division: string; emoji: string }[] = [
  { id: 'bukwon', name: '북원리그', division: '2부', emoji: '🏆' },
  { id: 'yeongseo', name: '영서리그', division: '3부', emoji: '🥈' }
];

let cache: Promise<Sim2027Data> | null = null;

export function loadSeasonSim2027(): Promise<Sim2027Data> {
  if (!cache) {
    const url = `${import.meta.env.BASE_URL}data/games/sim_2027.json?v=${__BUILD_CACHE_TAG__}`;
    cache = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`sim_2027.json request failed: ${res.status}`);
        return res.json() as Promise<Sim2027Data>;
      })
      .catch((err) => {
        cache = null;
        throw err;
      });
  }
  return cache;
}

/** 시즌별 피타고리안 표시용: '2026 79%' 처럼 */
export function formatPythPart(part: Sim2027PythPart): string {
  return `${part.season} ${Math.round(part.pyth * 100)}%`;
}
