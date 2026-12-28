// ============================================================================
// 원주 태장동 야구장 하늘 분위기 — 실시간 일출·일몰 4단계(새벽·낮·노을·밤) + 비
//   · 기존 태장동 날씨(weather.ts)와 같은 Open-Meteo 무료 API · 같은 좌표(37.369, 127.943) · Asia/Seoul
//   · daily=sunrise,sunset + current=weather_code 만 조회 (숫자·문구 배지는 화면에 표시하지 않음)
//   · sessionStorage 30분 캐시로 중복 호출 최소화, 실패·오프라인·타임아웃 시 계절(월별) 원주 근사 일출·일몰로 폴백
//   · getSkyPhase: dawn(일출 -45분 ~ +35분) · day(+35분 ~ 일몰 -45분) · sunset(일몰 -45분 ~ +35분) · night(나머지)
//   · isRainingWeatherCode: 51~67 · 80~82 · 95~99 (이슬비·비·소나기·천둥번개)
//   · 미리보기 쿼리: ?sky=dawn|day|sunset|night · ?rain=1 (일반 접속은 100% 실제 현재 시각·날씨)
// ============================================================================
import { useEffect, useMemo, useState } from 'react';

export const SKY_PHASES = ['dawn', 'day', 'sunset', 'night'] as const;
export type SkyPhase = (typeof SKY_PHASES)[number];

/** 원주 태장동 좌표 — weather.ts(TAEJANG_WEATHER_URL)와 동일 · 일출·일몰 + 현재 날씨 코드만 */
export const SKY_OPEN_METEO_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=37.369&longitude=127.943&daily=sunrise,sunset&current=weather_code&timezone=Asia%2FSeoul&forecast_days=1';

export const SKY_CACHE_KEY = 'wonju-gg-sky-atmosphere-v1';
export const SKY_CACHE_TTL_MS = 30 * 60 * 1000;
export const SKY_TIMEOUT_MS = 2500;

/** 새벽: 일출 -45분 ~ 일출 +35분 */
export const SKY_DAWN_BEFORE_MS = 45 * 60 * 1000;
export const SKY_DAWN_AFTER_MS = 35 * 60 * 1000;
/** 노을: 일몰 -45분 ~ 일몰 +35분 */
export const SKY_SUNSET_BEFORE_MS = 45 * 60 * 1000;
export const SKY_SUNSET_AFTER_MS = 35 * 60 * 1000;

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface SkyAtmosphereData {
  fetchedAt: number;
  sunriseMs: number;
  sunsetMs: number;
  weatherCode: number;
}

export interface SkyAtmosphere {
  phase: SkyPhase;
  raining: boolean;
  /** ?sky= · ?rain= 미리보기 쿼리 사용 여부 */
  preview: boolean;
}

export interface SkyCacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LoadSkyOptions {
  /** undefined → window.sessionStorage · null → 저장소 미사용(테스트) */
  storage?: SkyCacheStorage | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// ── 계절(월별) 폴백 — 원주(37.37N, 127.94E) 각 달 15일 근사 일출·일몰 (KST, 분 단위) ─────────
const FALLBACK_SUN_TIMES: Record<number, { sunrise: number; sunset: number }> = {
  1: { sunrise: 7 * 60 + 41, sunset: 17 * 60 + 32 },
  2: { sunrise: 7 * 60 + 19, sunset: 18 * 60 + 6 },
  3: { sunrise: 6 * 60 + 41, sunset: 18 * 60 + 35 },
  4: { sunrise: 5 * 60 + 55, sunset: 19 * 60 + 2 },
  5: { sunrise: 5 * 60 + 20, sunset: 19 * 60 + 29 },
  6: { sunrise: 5 * 60 + 7, sunset: 19 * 60 + 50 },
  7: { sunrise: 5 * 60 + 19, sunset: 19 * 60 + 49 },
  8: { sunrise: 5 * 60 + 44, sunset: 19 * 60 + 22 },
  9: { sunrise: 6 * 60 + 9, sunset: 18 * 60 + 38 },
  10: { sunrise: 6 * 60 + 35, sunset: 17 * 60 + 53 },
  11: { sunrise: 7 * 60 + 7, sunset: 17 * 60 + 19 },
  12: { sunrise: 7 * 60 + 35, sunset: 17 * 60 + 12 }
};

/** KST 날짜의 자정 기준 ms (UTC + 9시간) */
function kstMidnightMs(nowMs: number): number {
  const kst = new Date(nowMs + KST_OFFSET_MS);
  return Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - KST_OFFSET_MS;
}

/** 그 날(KST)의 앞선 KST 시:분 ms */
function kstClockMs(nowMs: number, minutesOfDay: number): number {
  return kstMidnightMs(nowMs) + minutesOfDay * 60 * 1000;
}

/**
 * 계절·월별 원주 근사 일출·일몰 (KST). API 실패·오프라인·타임아웃 시 폴백으로 쓴다.
 */
export function getApproximateSunTimes(nowMs: number): { sunriseMs: number; sunsetMs: number } {
  const kst = new Date(nowMs + KST_OFFSET_MS);
  const month = kst.getUTCMonth() + 1;
  const sun = FALLBACK_SUN_TIMES[month] ?? FALLBACK_SUN_TIMES[1];
  return {
    sunriseMs: kstClockMs(nowMs, sun.sunrise),
    sunsetMs: kstClockMs(nowMs, sun.sunset)
  };
}

/**
 * 현재 시각이 어느 하늘 단계인지 판정한다.
 *   dawn   : sunrise - 45분 ~ sunrise + 35분
 *   day    : sunrise + 35분 ~ sunset - 45분
 *   sunset : sunset - 45분 ~ sunset + 35분
 *   night  : 나머지 (일몰 +35분 ~ 다음 날 일출 -45분)
 */
export function getSkyPhase(nowMs: number, sunriseMs: number, sunsetMs: number): SkyPhase {
  if (!Number.isFinite(nowMs) || !Number.isFinite(sunriseMs) || !Number.isFinite(sunsetMs)) return 'night';
  if (sunsetMs <= sunriseMs) return 'night';
  if (nowMs >= sunriseMs - SKY_DAWN_BEFORE_MS && nowMs < sunriseMs + SKY_DAWN_AFTER_MS) return 'dawn';
  if (nowMs >= sunriseMs + SKY_DAWN_AFTER_MS && nowMs < sunsetMs - SKY_SUNSET_BEFORE_MS) return 'day';
  if (nowMs >= sunsetMs - SKY_SUNSET_BEFORE_MS && nowMs < sunsetMs + SKY_SUNSET_AFTER_MS) return 'sunset';
  return 'night';
}

/** WMO weather_code → 비/소나기/천둥번개 여부 (51~67 · 80~82 · 95~99) */
export function isRainingWeatherCode(code: number | null | undefined): boolean {
  if (typeof code !== 'number' || !Number.isFinite(code)) return false;
  return (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || (code >= 95 && code <= 99);
}

function parseSunTimeMs(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v) return null;
  // Open-Meteo daily 일출·일몰은 시간대 오프셋이 없는 현지 시각('2026-12-28T07:38') → KST(+09:00)
  const hasOffset = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(v);
  const ms = Date.parse(hasOffset ? v : `${v}+09:00`);
  return Number.isFinite(ms) ? ms : null;
}

/** Open-Meteo 응답(JSON)을 하늘 분위기 데이터로 정규화한다. 실패 시 null */
export function parseOpenMeteoSky(raw: unknown, fetchedAt: number = Date.now()): SkyAtmosphereData | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { daily?: unknown; current?: unknown };
  const daily = r.daily && typeof r.daily === 'object' ? (r.daily as Record<string, unknown>) : null;
  const current = r.current && typeof r.current === 'object' ? (r.current as Record<string, unknown>) : null;
  if (!daily || !current) return null;

  const sunriseRaw = Array.isArray(daily.sunrise) ? daily.sunrise[0] : null;
  const sunsetRaw = Array.isArray(daily.sunset) ? daily.sunset[0] : null;
  const sunriseMs = parseSunTimeMs(sunriseRaw);
  const sunsetMs = parseSunTimeMs(sunsetRaw);
  if (sunriseMs === null || sunsetMs === null || sunsetMs <= sunriseMs) return null;

  const codeRaw = current.weather_code;
  const weatherCode =
    typeof codeRaw === 'number' && Number.isFinite(codeRaw) ? Math.round(codeRaw) : 0;

  return { fetchedAt, sunriseMs, sunsetMs, weatherCode };
}

function defaultStorage(): SkyCacheStorage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) return window.sessionStorage;
  } catch {
    // 시크릿 모드 등 저장소 접근 불가
  }
  return null;
}

function isSkyData(value: unknown): value is SkyAtmosphereData {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.fetchedAt === 'number' &&
    Number.isFinite(v.fetchedAt) &&
    typeof v.sunriseMs === 'number' &&
    Number.isFinite(v.sunriseMs) &&
    typeof v.sunsetMs === 'number' &&
    Number.isFinite(v.sunsetMs) &&
    (v.sunsetMs as number) > (v.sunriseMs as number) &&
    typeof v.weatherCode === 'number' &&
    Number.isFinite(v.weatherCode)
  );
}

/** sessionStorage 30분 캐시 읽기 (만료·미래·깨진 값은 null) */
export function readSkyCache(
  now: number = Date.now(),
  storage: SkyCacheStorage | null = defaultStorage()
): SkyAtmosphereData | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SKY_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isSkyData(parsed)) return null;
    if (now - parsed.fetchedAt > SKY_CACHE_TTL_MS || parsed.fetchedAt > now + 60_000) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeSkyCache(
  data: SkyAtmosphereData,
  storage: SkyCacheStorage | null = defaultStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(SKY_CACHE_KEY, JSON.stringify(data));
  } catch {
    // 저장 실패는 조용히 무시
  }
}

/**
 * 태장동 일출·일몰 + 현재 날씨 코드를 가져온다.
 * 30분 캐시가 있으면 그대로 쓰고, 실패·타임아웃 시 콘솔 에러 없이 null(→ 호출측 계절 폴백).
 */
export async function loadSkyAtmosphere(
  now: number = Date.now(),
  opts: LoadSkyOptions = {}
): Promise<SkyAtmosphereData | null> {
  const storage = opts.storage !== undefined ? opts.storage : defaultStorage();
  const cached = readSkyCache(now, storage);
  if (cached) return cached;

  const fetchImpl = opts.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) return null;

  const timeoutMs = opts.timeoutMs ?? SKY_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetchImpl(SKY_OPEN_METEO_URL, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    const data = parseOpenMeteoSky(json, now);
    if (!data) return null;
    writeSkyCache(data, storage);
    return data;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function isSkyPhase(value: string | null | undefined): value is SkyPhase {
  return !!value && (SKY_PHASES as readonly string[]).includes(value);
}

/**
 * 미리보기 쿼리 파싱 — ?sky=dawn|day|sunset|night · ?rain=1|0
 * 일반 접속(쿼리 없음)이면 둘 다 null → 실제 현재 시각·날씨 사용.
 */
export function parseSkyPreview(search: string | null | undefined): {
  phase: SkyPhase | null;
  rain: boolean | null;
} {
  if (!search) return { phase: null, rain: null };
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return { phase: null, rain: null };
  }
  const sky = params.get('sky');
  const rainRaw = params.get('rain');
  const rain =
    rainRaw === '1' || rainRaw === 'true' ? true : rainRaw === '0' || rainRaw === 'false' ? false : null;
  return { phase: isSkyPhase(sky) ? sky : null, rain };
}

/**
 * 최종 하늘 상태 결정 — 데이터(API/캐시)가 없으면 계절·월별 근사 테이블로 폴백하고,
 * 미리보기 쿼리가 있으면 그 값을 우선한다.
 */
export function resolveSkyAtmosphere(
  nowMs: number,
  data: SkyAtmosphereData | null,
  search: string | null | undefined = typeof window !== 'undefined' ? window.location.search : ''
): SkyAtmosphere {
  const preview = parseSkyPreview(search);
  const fallback = getApproximateSunTimes(nowMs);
  const sunriseMs = data?.sunriseMs ?? fallback.sunriseMs;
  const sunsetMs = data?.sunsetMs ?? fallback.sunsetMs;
  const phase = preview.phase ?? getSkyPhase(nowMs, sunriseMs, sunsetMs);
  const raining = preview.rain ?? (data ? isRainingWeatherCode(data.weatherCode) : false);
  return { phase, raining, preview: preview.phase !== null || preview.rain !== null };
}

/**
 * React 훅 — enabled=false 면 조회·타이머 없이 null.
 * 1분마다 현재 시각을 다시 평가해 일출·일몰 경계에서 단계가 자연스럽게 바뀐다.
 */
export function useSkyAtmosphere(enabled: boolean = true): SkyAtmosphere | null {
  const [data, setData] = useState<SkyAtmosphereData | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadSkyAtmosphere()
      .then((d) => {
        if (alive && d) setData(d);
      })
      .catch(() => undefined);
    const id = setInterval(() => {
      if (alive) setTick((t) => t + 1);
    }, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [enabled]);

  return useMemo(
    () => (enabled ? resolveSkyAtmosphere(Date.now(), data) : null),
    // tick 은 1분마다 현재 시각 기준 재평가를 위한 트리거
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, data, tick]
  );
}
