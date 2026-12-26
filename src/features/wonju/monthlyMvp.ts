/**
 * 2027+ 월간 MVP 데이터 타입과 헬퍼.
 *
 * 원천: `public/data/games/monthly_mvp.json` (scripts/build_monthly_mvp.py)
 *  - 2027년 3월 개막부터 매월 자동 집계 — 2026 이하 과거 시즌은 넣지 않는다.
 *  - 리그별(북원 / 영서) 타자 MVP 1명(OPS 1위) · 투수 MVP 1명(7이닝 ERA 1위).
 *  - 최소 표본은 그 달·그 리그 평균 팀 경기 수(avgTeamGames) 기반 유동 공식:
 *      타자 minPa = max(3, round(avgTeamGames × 2.5)) / 투수 minOuts = max(6, round(avgTeamGames × 1.5) × 3)
 *  - 2027 데이터가 아직 없으면 `months: []` 대기 상태로 저장되어 UI는 깔끔한 안내만 보여준다.
 */
import { useEffect, useState } from 'react';
import { loadMonthlyMvpData } from './dataClient';

export type MonthlyMvpPlayerType = 'BATTER' | 'PITCHER';
export type MonthlyMvpLeagueId = 'bukwon' | 'yeongseo';

export interface MonthlyMvpBatterStats {
  pa: number;
  ab: number;
  h: number;
  d2: number;
  d3: number;
  hr: number;
  bb: number;
  hbp: number;
  sf: number;
  tb: number;
  rbi: number;
  r: number;
  sb: number;
  avg: number | null;
  obp: number | null;
  slg: number | null;
  ops: number | null;
}

export interface MonthlyMvpPitcherStats {
  outs: number;
  ip: string;
  er: number;
  r: number;
  h: number;
  hr: number;
  bb: number;
  hbp: number;
  so: number;
  bf: number;
  era7: number | null;
}

export interface MonthlyMvpPlayer {
  playerId: string;
  name: string;
  team: string;
  playerType: MonthlyMvpPlayerType;
  value: number;
  displayValue: string;
  games: number;
  month: string;
  stats: Partial<MonthlyMvpBatterStats & MonthlyMvpPitcherStats>;
}

export interface MonthlyMvpLeague {
  id: MonthlyMvpLeagueId;
  name: string;
  label: string;
  /** 그 달 그 리그에서 1경기 이상 치른 팀들의 평균 경기 수 (정규·몰수 제외) */
  avgTeamGames?: number;
  /** 그 달 그 리그에 실제 적용된 타자 최소 타석 */
  minPa?: number;
  /** 그 달 그 리그에 실제 적용된 투수 최소 아웃 */
  minOuts?: number;
  batter: MonthlyMvpPlayer | null;
  pitcher: MonthlyMvpPlayer | null;
}

export interface MonthlyMvpMonth {
  month: string;
  label: string;
  year: number;
  monthNumber: number;
  leagues: Partial<Record<MonthlyMvpLeagueId, MonthlyMvpLeague>>;
}

export interface MonthlyMvpCriteriaRule {
  playerType?: MonthlyMvpPlayerType;
  title?: string;
  detail?: string;
}

export interface MonthlyMvpCriteria {
  batter?: {
    minPaFormula?: string;
    minPaFloor?: number;
    label?: string;
  };
  pitcher?: {
    minOutsFormula?: string;
    minOutsFloor?: number;
    label?: string;
  };
  lines?: string[];
  rules?: MonthlyMvpCriteriaRule[];
  examples?: { avgTeamGames: number; minPa: number; minOuts: number }[];
  note?: string;
}

export interface MonthlyMvpData {
  schemaVersion: number;
  minSeason: number;
  generatedAt?: string;
  generatedBy?: string;
  criteria?: MonthlyMvpCriteria;
  months: MonthlyMvpMonth[];
}

export const MONTHLY_MVP_MIN_SEASON = 2027;
export const MONTHLY_MVP_DEFAULT_LINES: string[] = [
  '타자 · 월 평균 팀 경기×2.5타석+ (최소 3타석) OPS 1위',
  '투수 · 월 평균 팀 경기×1.5이닝+ (최소 2이닝) ERA(7이닝) 1위'
];
export const MONTHLY_MVP_DEFAULT_RULES: MonthlyMvpCriteriaRule[] = [
  { playerType: 'BATTER', title: '타자 · OPS 1위', detail: '월 평균 팀 경기×2.5타석+ (최소 3타석)' },
  { playerType: 'PITCHER', title: '투수 · ERA(7이닝) 1위', detail: '월 평균 팀 경기×1.5이닝+ (최소 2이닝)' }
];
export const MONTHLY_MVP_DEFAULT_NOTE =
  '예: 팀당 평균 3.0G → 타자 8타석+ · 투수 5.0이닝+ · 2027년 3월 개막 후 매월 자동 집계 · 몰수/기권 경기 제외';
export const MONTHLY_MVP_LEAGUE_ORDER: MonthlyMvpLeagueId[] = ['bukwon', 'yeongseo'];

let cache: MonthlyMvpData | null = null;
let pending: Promise<MonthlyMvpData | null> | null = null;

function isValidMonthlyMvp(d: any): d is MonthlyMvpData {
  return Boolean(
    d && typeof d === 'object' && typeof d.minSeason === 'number' && Array.isArray(d.months)
  );
}

function ensureMonthlyMvp(): Promise<MonthlyMvpData | null> {
  if (cache) return Promise.resolve(cache);
  if (!pending) {
    pending = loadMonthlyMvpData<MonthlyMvpData>()
      .then((d) => {
        if (isValidMonthlyMvp(d)) cache = d;
        return cache;
      })
      .catch(() => null)
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}

/** 월간 MVP 데이터를 지연 로드한다(모듈 캐시 공유 — 여러 컴포넌트가 불러도 요청 1회). */
export function useMonthlyMvp(): { data: MonthlyMvpData | null; loading: boolean } {
  const [data, setData] = useState<MonthlyMvpData | null>(cache);
  const [loading, setLoading] = useState(!cache);

  useEffect(() => {
    if (cache) {
      setData(cache);
      setLoading(false);
      return;
    }
    let alive = true;
    ensureMonthlyMvp().then((d) => {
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

/** 최신(가장 최근) 월 — months 는 오래된 월 → 최신 월 순으로 저장된다. */
export function getLatestMonthlyMvpMonth(data: MonthlyMvpData | null): MonthlyMvpMonth | null {
  const months = data?.months || [];
  return months.length > 0 ? months[months.length - 1] : null;
}

/** 선정 기준 2줄 — JSON criteria.lines 우선, 없으면 기본 공식 문구. */
export function getMonthlyMvpCriteriaLines(data: MonthlyMvpData | null): string[] {
  const lines = data?.criteria?.lines;
  if (Array.isArray(lines) && lines.length > 0) return lines.filter((l) => Boolean(l));
  return MONTHLY_MVP_DEFAULT_LINES;
}

/** 선정 기준 2줄 카드용(제목 + 공식 설명) — JSON criteria.rules 우선, 없으면 기본값. */
export function getMonthlyMvpCriteriaRules(data: MonthlyMvpData | null): MonthlyMvpCriteriaRule[] {
  const rules = data?.criteria?.rules;
  if (Array.isArray(rules) && rules.length > 0) {
    const safe = rules.filter((r) => r && (r.title || r.detail));
    if (safe.length > 0) return safe;
  }
  return MONTHLY_MVP_DEFAULT_RULES;
}

/** 아웃 수 → 야구 이닝 표기 (15 → 5.0, 16 → 5.1) */
export function formatMvpInnings(outs: number | undefined | null): string {
  const n = Math.max(0, Math.round(Number(outs) || 0));
  return `${Math.floor(n / 3)}.${n % 3}`;
}

/** 그 달·그 리그에 실제 적용된 선정 기준 1줄 — 예: "평균 3.0G · 타자 8타석+ · 투수 5.0이닝+" */
export function monthlyMvpLeagueCriteriaLine(league: MonthlyMvpLeague | null | undefined): string {
  if (!league) return '';
  const avg = Number(league.avgTeamGames || 0);
  const minPa = Number(league.minPa || 0);
  const minOuts = Number(league.minOuts || 0);
  return `평균 ${avg.toFixed(1)}G · 타자 ${minPa}타석+ · 투수 ${formatMvpInnings(minOuts)}이닝+`;
}

/** 타자 MVP 한 줄 보조 지표 — 예: "4경기 16타석 · 6안타 1홈런" */
export function batterMvpDetail(p: MonthlyMvpPlayer): string {
  const s = p.stats || {};
  const parts: string[] = [];
  parts.push(`${p.games}경기 ${s.pa ?? 0}타석`);
  const hits = `${s.h ?? 0}안타`;
  parts.push(s.hr ? `${hits} ${s.hr}홈런` : hits);
  return parts.join(' · ');
}

/** 투수 MVP 한 줄 보조 지표 — 예: "2경기 5.0이닝 · 7K" */
export function pitcherMvpDetail(p: MonthlyMvpPlayer): string {
  const s = p.stats || {};
  return `${p.games}경기 ${s.ip ?? '0.0'}이닝 · ${s.so ?? 0}K`;
}

/** 접힘 요약 한 줄 — 데이터가 있을 때: "2027년 3월 MVP · 북원 타자 이현우 · …" */
export function monthlyMvpSummaryText(month: MonthlyMvpMonth): string {
  const parts: string[] = [];
  for (const leagueId of MONTHLY_MVP_LEAGUE_ORDER) {
    const lg = month.leagues?.[leagueId];
    if (!lg) continue;
    if (lg.batter) parts.push(`${lg.name} 타자 ${lg.batter.name}`);
    if (lg.pitcher) parts.push(`${lg.name} 투수 ${lg.pitcher.name}`);
  }
  return `${month.label} MVP · ${parts.join(' · ') || '선정 대기'}`;
}
