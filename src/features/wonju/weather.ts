// ============================================================================
// 원주 태장동 날씨 — Open-Meteo 무료 API (키 불필요 · CORS 허용 · 최대 16일 예보)
//   · 좌표: 원주 태장동 (37.369, 127.943), 시간대 Asia/Seoul
//   · sessionStorage 30분 캐시로 중복 호출을 막고, 4초 타임아웃 · 실패 시 조용히 무시(콘솔 에러 0건)
//   · 경기 날짜·시작 시각(YYYY-MM-DD, HH:MM)에 가장 가까운 시간대 예보를 사용
//   · WMO weather_code → 한글/이모지, 강수 확률 60% 이상 또는 비/눈 코드면 '우천 주의' 강조
//   · 미리보기 모드(?view=schedule&demo=1)의 예시 경기에는 예시 날씨를 따로 붙인다
// ============================================================================

export const TAEJANG_WEATHER_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=37.369&longitude=127.943&hourly=temperature_2m,precipitation_probability,weather_code&timezone=Asia%2FSeoul&forecast_days=16';

export const TAEJANG_WEATHER_CACHE_KEY = 'wonju-gg-taejang-weather-v1';
export const TAEJANG_WEATHER_TTL_MS = 30 * 60 * 1000;
export const TAEJANG_WEATHER_TIMEOUT_MS = 4000;
export const TAEJANG_WEATHER_RAIN_PROB_THRESHOLD = 60;

export interface WeatherHourSample {
  /** 'YYYY-MM-DDTHH:00' (KST) */
  time: string;
  /** 기온(°C) */
  temp: number;
  /** 강수 확률(%) */
  precipProb: number;
  /** WMO weather_code */
  code: number;
}

export interface TaejangWeather {
  fetchedAt: number;
  /** 'YYYY-MM-DDTHH:00' → 시간대 예보 */
  hours: Record<string, WeatherHourSample>;
}

export interface WeatherSnapshot {
  temp: number;
  precipProb: number;
  code: number;
  emoji: string;
  label: string;
  rainRisk: boolean;
  riskKind: 'rain' | 'snow' | null;
  riskLabel: string | null;
}

export interface WeatherCodeInfo {
  emoji: string;
  label: string;
  /** 비/눈/이슬비/뇌우 등 강수 계열 코드 */
  precip: boolean;
  snow: boolean;
}

/** WMO weather_code → 이모지 · 한글 설명 */
export function describeWeatherCode(code: number): WeatherCodeInfo {
  if (code === 0) return { emoji: '☀️', label: '맑음', precip: false, snow: false };
  if (code === 1) return { emoji: '☀️', label: '대체로 맑음', precip: false, snow: false };
  if (code === 2) return { emoji: '⛅', label: '구름', precip: false, snow: false };
  if (code === 3) return { emoji: '☁️', label: '흐림', precip: false, snow: false };
  if (code === 45 || code === 48) return { emoji: '🌫️', label: '안개', precip: false, snow: false };
  if (code >= 51 && code <= 57) return { emoji: '🌦️', label: '이슬비', precip: true, snow: false };
  if (code >= 61 && code <= 67) return { emoji: '🌧️', label: '비', precip: true, snow: false };
  if (code >= 71 && code <= 77) return { emoji: '🌨️', label: '눈', precip: true, snow: true };
  if (code >= 80 && code <= 82) return { emoji: '🌧️', label: '소나기', precip: true, snow: false };
  if (code === 85 || code === 86) return { emoji: '🌨️', label: '눈', precip: true, snow: true };
  if (code >= 95) return { emoji: '⛈️', label: '천둥번개', precip: true, snow: false };
  return { emoji: '🌡️', label: '날씨', precip: false, snow: false };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** '2026-12-26T18:00' / '2026-12-26T18:00:00' → '2026-12-26T18:00' */
function normalizeHourKey(value: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})/.exec(value);
  if (!m) return null;
  return `${m[1]}T${m[2]}:00`;
}

/** 현재 시각의 KST 시(hour) 키 — 'YYYY-MM-DDTHH:00' */
export function currentHourKey(now: Date = new Date()): string {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return `${kst.getUTCFullYear()}-${pad2(kst.getUTCMonth() + 1)}-${pad2(kst.getUTCDate())}T${pad2(
    kst.getUTCHours()
  )}:00`;
}

/** Open-Meteo 응답(JSON)을 화면용 시간대 맵으로 정규화한다. */
export function parseOpenMeteoWeather(raw: unknown, fetchedAt: number = Date.now()): TaejangWeather | null {
  if (!raw || typeof raw !== 'object') return null;
  const hourly = (raw as { hourly?: unknown }).hourly;
  if (!hourly || typeof hourly !== 'object') return null;
  const h = hourly as Record<string, unknown>;
  const times = h.time;
  const temps = h.temperature_2m;
  const probs = h.precipitation_probability;
  const codes = h.weather_code;
  if (!Array.isArray(times) || !Array.isArray(temps)) return null;

  const hours: Record<string, WeatherHourSample> = {};
  for (let i = 0; i < times.length; i += 1) {
    const t = times[i];
    const temp = temps[i];
    if (typeof t !== 'string' || typeof temp !== 'number' || !Number.isFinite(temp)) continue;
    const key = normalizeHourKey(t);
    if (!key) continue;
    const p = Array.isArray(probs) ? probs[i] : null;
    const c = Array.isArray(codes) ? codes[i] : null;
    hours[key] = {
      time: key,
      temp,
      precipProb:
        typeof p === 'number' && Number.isFinite(p) ? Math.max(0, Math.min(100, Math.round(p))) : 0,
      code: typeof c === 'number' && Number.isFinite(c) ? c : 0
    };
  }
  if (Object.keys(hours).length === 0) return null;
  return { fetchedAt, hours };
}

function isWeatherHourSample(value: unknown): value is WeatherHourSample {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.time === 'string' &&
    typeof v.temp === 'number' &&
    Number.isFinite(v.temp) &&
    typeof v.precipProb === 'number' &&
    Number.isFinite(v.precipProb) &&
    typeof v.code === 'number'
  );
}

function readWeatherCache(now: number): TaejangWeather | null {
  try {
    const storage = window.sessionStorage;
    const raw = storage.getItem(TAEJANG_WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { fetchedAt?: unknown; hours?: unknown };
    if (typeof parsed?.fetchedAt !== 'number') return null;
    if (now - parsed.fetchedAt > TAEJANG_WEATHER_TTL_MS || parsed.fetchedAt > now + 60_000) return null;
    if (!parsed.hours || typeof parsed.hours !== 'object') return null;
    const hours: Record<string, WeatherHourSample> = {};
    for (const [key, value] of Object.entries(parsed.hours as Record<string, unknown>)) {
      if (isWeatherHourSample(value)) hours[key] = value;
    }
    if (Object.keys(hours).length === 0) return null;
    return { fetchedAt: parsed.fetchedAt, hours };
  } catch {
    return null;
  }
}

function writeWeatherCache(weather: TaejangWeather): void {
  try {
    window.sessionStorage.setItem(TAEJANG_WEATHER_CACHE_KEY, JSON.stringify(weather));
  } catch {
    // 시크릿 모드 등 저장이 막힌 환경에서는 조용히 무시
  }
}

/**
 * 태장동 16일 시간대 예보를 가져온다.
 * 30분 캐시가 있으면 그대로 쓰고, 실패·타임아웃(4초) 시에는 콘솔 에러 없이 null 을 돌려준다.
 */
export async function loadTaejangWeather(now: number = Date.now()): Promise<TaejangWeather | null> {
  const cached = readWeatherCache(now);
  if (cached) return cached;
  if (typeof fetch !== 'function') return null;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), TAEJANG_WEATHER_TIMEOUT_MS);
    const res = await fetch(TAEJANG_WEATHER_URL, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    const weather = parseOpenMeteoWeather(json, now);
    if (!weather) return null;
    writeWeatherCache(weather);
    return weather;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 경기 날짜·시작 시각에 가장 가까운 시간대 예보 (16일 범위 밖이면 null) */
export function findWeatherAt(
  weather: TaejangWeather | null,
  date: string,
  time: string
): WeatherHourSample | null {
  if (!weather) return null;
  const hm = /^(\d{2}):(\d{2})$/.exec(time);
  if (!hm) return null;
  const exactKey = `${date}T${hm[1]}:00`;
  if (weather.hours[exactKey]) return weather.hours[exactKey];

  const targetMin = Number(hm[1]) * 60 + Number(hm[2]);
  let best: WeatherHourSample | null = null;
  let bestDiff = Infinity;
  for (const sample of Object.values(weather.hours)) {
    if (!sample.time.startsWith(`${date}T`)) continue;
    const tm = /T(\d{2}):(\d{2})/.exec(sample.time);
    if (!tm) continue;
    const diff = Math.abs(Number(tm[1]) * 60 + Number(tm[2]) - targetMin);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = sample;
    }
  }
  return best && bestDiff <= 180 ? best : null;
}

/** 지금(KST 현재 시각)에 가장 가까운 예보 */
export function findCurrentWeather(
  weather: TaejangWeather | null,
  now: Date = new Date()
): WeatherHourSample | null {
  if (!weather) return null;
  const key = currentHourKey(now);
  if (weather.hours[key]) return weather.hours[key];
  const date = key.slice(0, 10);
  const hour = Number(key.slice(11, 13));
  let best: WeatherHourSample | null = null;
  let bestDiff = Infinity;
  for (const sample of Object.values(weather.hours)) {
    if (!sample.time.startsWith(`${date}T`)) continue;
    const diff = Math.abs(Number(sample.time.slice(11, 13)) - hour);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = sample;
    }
  }
  return best && bestDiff <= 3 ? best : null;
}

export function toWeatherSnapshot(sample: { temp: number; precipProb: number; code: number }): WeatherSnapshot {
  const info = describeWeatherCode(sample.code);
  const precipProb = Math.max(0, Math.min(100, Math.round(sample.precipProb)));
  const rainRisk = precipProb >= TAEJANG_WEATHER_RAIN_PROB_THRESHOLD || info.precip;
  const riskKind: 'rain' | 'snow' | null = rainRisk ? (info.snow ? 'snow' : 'rain') : null;
  const riskLabel = riskKind === 'snow' ? '눈 주의' : riskKind === 'rain' ? '우천 주의' : null;
  return {
    temp: sample.temp,
    precipProb,
    code: sample.code,
    emoji: info.emoji,
    label: info.label,
    rainRisk,
    riskKind,
    riskLabel
  };
}

export function formatTemp(temp: number): string {
  return `${Math.round(temp)}°C`;
}

/** 예: '☀️ 맑음 12°C · 10%' / '🌧️ 비 9°C · 70% 우천 주의' */
export function formatWeatherChip(w: WeatherSnapshot): string {
  const base = `${w.emoji} ${w.label} ${formatTemp(w.temp)} · ${w.precipProb}%`;
  return w.riskLabel ? `${base} ${w.riskLabel}` : base;
}

/** 예: '오늘 태장동 ☀️ 맑음 -10°C · 강수 0%' */
export function formatCurrentWeatherLine(w: WeatherSnapshot): string {
  return `오늘 태장동 ${w.emoji} ${w.label} ${formatTemp(w.temp)} · 강수 ${w.precipProb}%`;
}

// ── 미리보기 모드(?view=schedule&demo=1) 전용 예시 날씨 ────────────────────
// 2027년 3월 예시 경기는 Open-Meteo 16일 예보 범위 밖이므로 화면 확인용 예시 값을 붙인다.

export interface DemoWeatherValue {
  temp: number;
  precipProb: number;
  code: number;
}

export const DEMO_GAME_WEATHER: Record<string, DemoWeatherValue> = {
  'demo-2027-03-13-01': { temp: 12, precipProb: 10, code: 0 }, // ☀️ 맑음
  'demo-2027-03-13-02': { temp: 14, precipProb: 20, code: 2 }, // ⛅ 구름
  'demo-2027-03-13-03': { temp: 11, precipProb: 30, code: 3 }, // ☁️ 흐림
  'demo-2027-03-14-01': { temp: 12, precipProb: 10, code: 0 }, // ☀️ 맑음 (WOLVES)
  'demo-2027-03-14-02': { temp: 14, precipProb: 20, code: 2 }, // ⛅ 구름
  'demo-2027-03-14-03': { temp: 9, precipProb: 70, code: 61 }, // 🌧️ 비 · 우천 주의
  'demo-2027-03-20-01': { temp: 1, precipProb: 80, code: 71 }, // 🌨️ 눈 · 눈 주의
  'demo-2027-03-20-02': { temp: 15, precipProb: 0, code: 0 }, // ☀️ 맑음
  'demo-2027-03-21-01': { temp: 16, precipProb: 20, code: 2 }, // ⛅ 구름 (WOLVES)
  'demo-2027-03-21-02': { temp: 17, precipProb: 30, code: 2 } // ⛅ 구름
};

export function demoWeatherSnapshot(gameId: string): WeatherSnapshot | null {
  const value = DEMO_GAME_WEATHER[gameId];
  return value ? toWeatherSnapshot(value) : null;
}
