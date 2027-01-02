/**
 * 시즌 타이틀(1위·2위 배지) 데이터 타입과 헬퍼.
 *
 * 원천: `public/data/games/gym_leaders.json` (scripts/build_gym_leaders.py)
 *  - 최신 시즌 정규리그(현재 2026, 2027 데이터가 들어오면 자동 2027) 기준
 *  - 데이터(2027-01-02 SSOT 15부문)는 meta.totalGyms 28카드(북원 14 + 영서 14)지만,
 *    화면(홈 카드 · 16개 타이틀 모달 · 선수 프로필 1·2위 배너 · 랭킹 표 👑 마크)은
 *    `meta.gymDefs[].featuredGymLeader === true` 8부문 × 2리그 = 16개 타이틀만 노출한다.
 *    (타율 · 홈런 · 타점 · 도루 · OPS / 방어율 · 다승 · 탈삼진 — 제거된 장외/그라운드홈런 분리 대신 총홈런·타점)
 *  - `meta.gymDefs` 가 없는 구버전/합성 데이터는 예전처럼 두 리그 전부를 그대로 노출한다(안전 폴백).
 */
import { useEffect, useState } from 'react';
import { loadGymLeadersData } from './dataClient';

export type GymLeagueId = 'bukwon' | 'yeongseo';
export type GymLeagueFilter = GymLeagueId | 'all';
const GYM_LEAGUE_ORDER: GymLeagueId[] = ['bukwon', 'yeongseo'];
export type GymDangerLevel = 'tight' | 'close' | 'safe';
export type GymPlayerType = 'BATTER' | 'PITCHER';

export interface GymPlayer {
  playerId: string;
  name: string;
  team: string;
  value: number;
  displayValue: string;
  playerType: GymPlayerType;
  qualified?: boolean;
  games?: number;
  season?: string;
}

export interface GymRecord {
  gymId: string;
  league: GymLeagueId;
  leagueLabel: string;
  statKey: string;
  title: string;
  statLabel?: string;
  icon: string;
  champion: GymPlayer;
  coChampions: GymPlayer[];
  isTie: boolean;
  /** 2위 — 자격자 1명(단독 선두)·전원 동률(공동 선두)이면 null (2027 개막 소표본 대응) */
  challenger: GymPlayer | null;
  gap: number;
  gapDisplay: string;
  dangerLevel: GymDangerLevel;
  dangerLabel: string;
  historyLine: string;
  prevChampionName: string | null;
  prevChampionId: string | null;
  defended: boolean;
  streak: number;
}

export interface GymLeague {
  id: GymLeagueId;
  name: string;
  label: string;
  leagueLabel: string;
  gyms: GymRecord[];
}

export interface GymDef {
  id: string;
  statKey?: string;
  title?: string;
  statLabel?: string;
  playerType?: GymPlayerType;
  icon?: string;
  featuredGymLeader?: boolean;
}

export interface GymLeadersMeta {
  version?: number;
  generatedAt?: string;
  generatedBy?: string;
  title?: string;
  season: string;
  prevSeason: string | null;
  updatedAt?: string;
  totalGyms: number;
  rulesNote?: string;
  basisLabel?: string;
  previousSeasonBasisLabel?: string;
  excludedSeasons?: number[];
  forfeitExcluded?: boolean;
  gymDefs?: GymDef[];
}

export interface GymLeadersData {
  meta: GymLeadersMeta;
  leagues: Record<GymLeagueId, GymLeague>;
}

export interface GymCrownBadge {
  gymId: string;
  leagueName: string;
  title: string;
  statKey: string;
  icon: string;
  isTie: boolean;
  historyLine: string;
  defended: boolean;
  streak: number;
  displayValue: string;
}

export interface GymChallengeBadge {
  gymId: string;
  leagueName: string;
  title: string;
  statKey: string;
  gapDisplay: string;
  dangerLevel: GymDangerLevel;
  displayValue: string;
}

const LEAGUE_NAMES: Record<GymLeagueId, string> = { bukwon: '북원', yeongseo: '영서' };

let cache: GymLeadersData | null = null;
let pending: Promise<GymLeadersData | null> | null = null;

function isValidGymData(d: any): d is GymLeadersData {
  return Boolean(
    d &&
      d.meta &&
      d.leagues &&
      Array.isArray(d.leagues?.bukwon?.gyms) &&
      d.leagues.bukwon.gyms.length > 0 &&
      Array.isArray(d.leagues?.yeongseo?.gyms) &&
      d.leagues.yeongseo.gyms.length > 0
  );
}

function ensureGymLeaders(): Promise<GymLeadersData | null> {
  if (cache) return Promise.resolve(cache);
  if (!pending) {
    pending = loadGymLeadersData<GymLeadersData>()
      .then((d) => {
        if (isValidGymData(d)) cache = d;
        return cache;
      })
      .catch(() => null)
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}

/** 시즌 타이틀 데이터를 지연 로드한다(모듈 캐시 공유 — 여러 컴포넌트가 불러도 요청 1회). */
export function useGymLeaders(): { data: GymLeadersData | null; loading: boolean } {
  const [data, setData] = useState<GymLeadersData | null>(cache);
  const [loading, setLoading] = useState(!cache);

  useEffect(() => {
    if (cache) {
      setData(cache);
      setLoading(false);
      return;
    }
    let alive = true;
    ensureGymLeaders().then((d) => {
      if (!alive) return;
      setData(d);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  return { data, loading };
}

function normalizeStatKeyForFeatured(statKey: string | undefined): string {
  return String(statKey || '')
    .replace(/[_\s-]/g, '')
    .toLowerCase();
}

/**
 * 히어로/홈 배너 노출 부문 집합 — `meta.gymDefs[].featuredGymLeader === true` 8부문.
 * gymDefs 가 없거나 featured 가 하나도 없으면 null(전체 노출 폴백).
 */
function featuredStatKeySet(data: GymLeadersData | null): Set<string> | null {
  const defs = data?.meta?.gymDefs;
  if (!Array.isArray(defs) || defs.length === 0) return null;
  const featured = new Set<string>();
  for (const d of defs) {
    if (!d || !d.featuredGymLeader) continue;
    const key = normalizeStatKeyForFeatured(d.statKey || d.id);
    if (key) featured.add(key);
  }
  return featured.size > 0 ? featured : null;
}

/** 리그의 featured 타이틀만 — gymDefs 없으면 전체 그대로. */
function getFeaturedLeagueGymsRaw(data: GymLeadersData | null, league: GymLeagueId): GymRecord[] {
  if (!data) return [];
  const gyms = data.leagues?.[league]?.gyms || [];
  const featured = featuredStatKeySet(data);
  if (!featured) return gyms;
  return gyms.filter((g) => featured.has(normalizeStatKeyForFeatured(g.statKey)));
}

/** 전체 타이틀 개수 — featured 필터 적용(8부문 × 2리그 = 16). gymDefs 없는 데이터는 meta.totalGyms 폴백. */
export function getTotalGyms(data: GymLeadersData | null): number {
  if (!data) return 0;
  if (featuredStatKeySet(data)) {
    return getLeagueGyms(data, 'bukwon').length + getLeagueGyms(data, 'yeongseo').length;
  }
  const metaTotal = Number(data.meta?.totalGyms || 0);
  if (metaTotal > 0) return metaTotal;
  return getLeagueGyms(data, 'bukwon').length + getLeagueGyms(data, 'yeongseo').length;
}

/** 리그 순서(북원 → 영서)대로 타이틀 목록 — 홈 카드·모달·히어로 배너가 함께 쓰는 featured 8부문 필터 경유 */
export function getLeagueGyms(data: GymLeadersData | null, league: GymLeagueId): GymRecord[] {
  return getFeaturedLeagueGymsRaw(data, league);
}

/** 가장 치열한 매치업 TOP N — 위협도(tight → close → safe) 순, 같은 단계면 종목 순.
 *  2위가 없는 카드(challenger: null · 단독/공동 선두)는 매치업이 아니므로 맨 뒤로 보낸다. */
export function getTopMatchups(gyms: GymRecord[], n = 4): GymRecord[] {
  const weight: Record<GymDangerLevel, number> = { tight: 0, close: 1, safe: 2 };
  return [...gyms]
    .sort((a, b) => {
      const solo = Number(!a.challenger) - Number(!b.challenger);
      if (solo !== 0) return solo;
      return weight[a.dangerLevel] - weight[b.dangerLevel];
    })
    .slice(0, n);
}

/**
 * 선수 ID → 현재 타이틀(1위 — 공동 1위 포함)을 가진 리그 목록(`['bukwon']` · `['yeongseo']` · 둘 다).
 * 리그별 왕관 색상(북원 = 로얄 골드 · 영서 = 아이스 블루)을 그리기 위한 기본 매핑이다.
 */
export function getCrownLeaguesByPlayer(data: GymLeadersData | null): Map<string, GymLeagueId[]> {
  const map = new Map<string, GymLeagueId[]>();
  if (!data) return map;
  for (const league of GYM_LEAGUE_ORDER) {
    for (const g of getFeaturedLeagueGymsRaw(data, league)) {
      const holders = [g.champion, ...(g.coChampions || [])];
      for (const holder of holders) {
        const playerId = holder?.playerId;
        if (!playerId) continue;
        const owned = map.get(playerId) || [];
        if (!owned.includes(league)) {
          owned.push(league);
          map.set(playerId, owned);
        }
      }
    }
  }
  return map;
}

/**
 * 현재 타이틀(1위 — 공동 1위 포함)을 하나 이상 보유한 선수 ID 집합.
 * `league` 를 주면 그 리그 타이틀만 센다(기본 `'all'` = 북원 + 영서).
 */
export function getCrownHolderIds(data: GymLeadersData | null, league: GymLeagueFilter = 'all'): Set<string> {
  const ids = new Set<string>();
  if (!data) return ids;
  for (const [playerId, leagues] of getCrownLeaguesByPlayer(data)) {
    if (league === 'all' || leagues.includes(league)) ids.add(playerId);
  }
  return ids;
}

/** 랭킹 표 리그 필터 문자열(북원리그/영서리그/전체 리그) → 타이틀 리그 필터. */
export function crownLeagueFromFilter(filter: string | null | undefined): GymLeagueFilter {
  const value = String(filter || '').trim();
  if (value === '북원리그' || value === '북원' || value === 'bukwon') return 'bukwon';
  if (value === '영서리그' || value === '영서' || value === 'yeongseo') return 'yeongseo';
  return 'all';
}

/** 왕관 툴팁 — 리그별 타이틀명 (예: `2026 북원 타이틀 홀더 (1위)`). */
export function crownTooltip(seasonLabel: string, league: GymLeagueFilter = 'all'): string {
  if (league === 'bukwon') return `${seasonLabel} 북원 타이틀 홀더 (1위)`;
  if (league === 'yeongseo') return `${seasonLabel} 영서 타이틀 홀더 (1위)`;
  return `${seasonLabel} 타이틀 홀더 (1위)`;
}

/** 선수 1명의 현재 타이틀 상태 — 1위 배지와 2위 칩. */
export function getPlayerGymStatus(
  data: GymLeadersData | null,
  playerId: string | undefined
): { crowns: GymCrownBadge[]; challenges: GymChallengeBadge[] } {
  const crowns: GymCrownBadge[] = [];
  const challenges: GymChallengeBadge[] = [];
  if (!data || !playerId) return { crowns, challenges };
  for (const league of ['bukwon', 'yeongseo'] as const) {
    for (const g of getFeaturedLeagueGymsRaw(data, league)) {
      const leagueName = LEAGUE_NAMES[league] || g.leagueLabel;
      const co = g.coChampions && g.coChampions.length > 0 ? g.coChampions : [g.champion];
      const mine = co.find((c) => c?.playerId === playerId);
      if (mine) {
        crowns.push({
          gymId: g.gymId,
          leagueName,
          title: g.title,
          statKey: g.statKey,
          icon: g.icon,
          isTie: Boolean(g.isTie),
          historyLine: g.historyLine,
          defended: Boolean(g.defended),
          streak: g.streak || 1,
          displayValue: mine.displayValue
        });
      }
      const challenger = g.challenger;
      if (challenger && challenger.playerId === playerId) {
        challenges.push({
          gymId: g.gymId,
          leagueName,
          title: g.title,
          statKey: g.statKey,
          gapDisplay: g.gapDisplay,
          dangerLevel: g.dangerLevel,
          displayValue: challenger.displayValue
        });
      }
    }
  }
  return { crowns, challenges };
}

/** 위협도 배지 색 (초접전 = 빨강/장밋빛, 접전 = 로얄 골드, 선두 유지 = 에메랄드). */
export function dangerPillClass(level: GymDangerLevel): string {
  if (level === 'tight') return 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/35';
  if (level === 'close') return 'bg-gold/15 text-gold-soft ring-1 ring-gold/35';
  return 'bg-emerald-500/10 text-emerald-300 ring-1 ring-emerald-400/25';
}

/** 1위 프로필 배지 문구 — "북원 OPS왕" (공동 1위면 "북원 그라운드홈런왕 (공동 1위)") */
export function crownBadgeText(badge: GymCrownBadge): string {
  const tie = badge.isTie ? ' (공동 1위)' : '';
  return `${badge.leagueName} ${badge.title}${tie}`;
}

// 시즌 타이틀 featured 8부문(×2리그=16)의 포지션 구분 — 타격 타이틀이 투수 프로필 배너에 뜨지 않도록 거른다.
// 2027-01-02 SSOT 15부문 전환: featured 타자 = 타율·홈런(총)·타점·도루·OPS / 투수 = 방어율(era7)·다승·탈삼진.
// (옛 데이터의 `hr_otf`/`hrg` 표기도 별칭으로 허용 · 구분자를 지우고 소문자로 맞춘다)
const BATTER_GYM_STATKEYS = new Set(['avg', 'hr', 'hrotf', 'hrg', 'rbi', 'ops', 'sb']);
const PITCHER_GYM_STATKEYS = new Set(['era7', 'so', 'w']);

function normalizeGymStatKey(statKey: string | undefined): string {
  return String(statKey || '')
    .replace(/[_\s-]/g, '')
    .toLowerCase();
}

/** 선수의 시즌 타이틀(1위·2위)을 현재 포지션(타자/투수) 부문만 남긴다.
 *  투수 프로필에서는 투수 부문(방어율·탈삼진·다승), 타자 프로필에서는 타격 부문만 표시한다. */
export function filterGymStatusByRole(
  status: { crowns: GymCrownBadge[]; challenges: GymChallengeBadge[] } | null | undefined,
  role: 'BATTER' | 'PITCHER'
): { crowns: GymCrownBadge[]; challenges: GymChallengeBadge[] } {
  if (!status) return { crowns: [], challenges: [] };
  const allowed = role === 'PITCHER' ? PITCHER_GYM_STATKEYS : BATTER_GYM_STATKEYS;
  return {
    crowns: status.crowns.filter((c) => allowed.has(normalizeGymStatKey(c.statKey))),
    challenges: status.challenges.filter((c) => allowed.has(normalizeGymStatKey(c.statKey)))
  };
}
